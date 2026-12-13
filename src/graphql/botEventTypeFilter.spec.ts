process.env.NODE_ENV = 'testing'

/**
 * Bot Events "Type" filter: a selection of several types is the UNION of
 * them (one `$or` group), so it can be AND-ed with the time / pair / search
 * filters the DataGrid mapping produces. Each type must keep meaning exactly
 * what the single-type filter meant before.
 */
import { expect } from 'chai'
import {
  BOT_EVENT_ORDER_NAMES,
  botEventAlertsCond,
  botEventDealsCond,
  botEventTypesCond,
  botEventDealCond,
} from './botEventTypeFilter'

describe('botEventTypesCond', () => {
  it('no or only unknown types → no condition (all types)', () => {
    expect(botEventTypesCond(undefined)).to.equal(null)
    expect(botEventTypesCond([])).to.equal(null)
    expect(botEventTypesCond(['nope', ''])).to.equal(null)
  })

  it('maps each type to the same match the single-type filter used', () => {
    expect(botEventTypesCond(['orders'])).to.deep.equal({
      $or: [{ event: { $in: BOT_EVENT_ORDER_NAMES } }],
    })
    expect(botEventTypesCond(['errors'])).to.deep.equal({
      $or: [{ type: 'error' }],
    })
    expect(botEventTypesCond(['warnings'])).to.deep.equal({
      $or: [{ type: 'warning' }],
    })
    expect(botEventTypesCond(['deals'])).to.deep.equal({
      $or: [botEventDealsCond()],
    })
  })

  it('a mixed selection is one $or group, deduplicated, in a stable order', () => {
    expect(
      botEventTypesCond(['errors', 'orders', 'errors', 'bogus']),
    ).to.deep.equal({
      $or: [{ event: { $in: BOT_EVENT_ORDER_NAMES } }, { type: 'error' }],
    })
  })

  it('deals bucket excludes alerts, same as category "deals"', () => {
    expect(botEventDealsCond()).to.deep.equal({
      $and: [
        { deal: { $exists: true, $nin: [null, ''] } },
        { $nor: [{ type: { $in: ['error', 'warning'] } }] },
      ],
    })
    expect(botEventAlertsCond()).to.deep.equal({
      type: { $in: ['error', 'warning'] },
    })
  })

  it('hands out a fresh condition each call (no shared mutable state)', () => {
    const a = botEventTypesCond(['orders', 'deals']) as any
    a.$or[0].event.$in.push('X')
    a.$or[1].$and[0].deal = 'mutated'
    expect(botEventTypesCond(['orders', 'deals'])).to.deep.equal({
      $or: [{ event: { $in: BOT_EVENT_ORDER_NAMES } }, botEventDealsCond()],
    })
    expect(BOT_EVENT_ORDER_NAMES).to.have.length(4)
  })

  it('matches events the way Mongo would (union semantics)', () => {
    // Tiny evaluator for the shapes this module emits.
    const match = (doc: Record<string, unknown>, q: any): boolean => {
      if (q.$or) return q.$or.some((c: any) => match(doc, c))
      if (q.$and) return q.$and.every((c: any) => match(doc, c))
      if (q.$nor) return !q.$nor.some((c: any) => match(doc, c))
      return Object.entries(q).every(([k, v]: [string, any]) => {
        const val = doc[k]
        if (v && typeof v === 'object') {
          if ('$in' in v && !v.$in.includes(val)) return false
          if ('$exists' in v && (val !== undefined) !== v.$exists) return false
          if ('$nin' in v && v.$nin.includes(val ?? null)) return false
          return true
        }
        return val === v
      })
    }
    const events = [
      { id: 'fill', event: 'Order', type: 'info', deal: 'd1' },
      { id: 'orderErr', event: 'Order error', type: 'error', deal: 'd1' },
      { id: 'warn', event: 'Balance', type: 'warning' },
      { id: 'dealOpen', event: 'Deal open', type: 'info', deal: 'd2' },
      { id: 'started', event: 'Bot started', type: 'info' },
    ]
    const pick = (types: string[]) =>
      events.filter((e) => match(e, botEventTypesCond(types))).map((e) => e.id)

    expect(pick(['orders', 'errors'])).to.deep.equal(['fill', 'orderErr'])
    expect(pick(['warnings', 'errors'])).to.deep.equal(['orderErr', 'warn'])
    expect(pick(['deals', 'warnings'])).to.deep.equal([
      'fill',
      'warn',
      'dealOpen',
    ])
  })
})

describe('botEventDealCond', () => {
  const match = (doc: Record<string, unknown>, q: any): boolean => {
    if (q.$or) return q.$or.some((c: any) => match(doc, c))
    if (q.$and) return q.$and.every((c: any) => match(doc, c))
    return Object.entries(q).every(([k, v]: [string, any]) => {
      const val = doc[k] as any
      if (v instanceof Date) return val === v
      if (v && typeof v === 'object') {
        if ('$in' in v && !v.$in.includes(val ?? null)) return false
        if ('$exists' in v && (val !== undefined) !== v.$exists) return false
        if ('$regex' in v && !(typeof val === 'string' && v.$regex.test(val)))
          return false
        if ('$gte' in v && !(val instanceof Date && val >= v.$gte)) return false
        return true
      }
      return val === v
    })
  }
  const opened = Date.parse('2026-12-10T00:00:00Z')
  const events = [
    { id: 'own', deal: 'd1', description: 'Order filled', created: new Date(opened + 1) },
    { id: 'other', deal: 'd2', description: 'symbol: RGOOGUSDT', created: new Date(opened + 1) },
    { id: 'pairWarn', type: 'warning', description: 'not accepting orders on RGOOGUSDT', created: new Date(opened + 5) },
    { id: 'otherPair', type: 'warning', description: 'not accepting orders on RMRNAUSDT', created: new Date(opened + 5) },
    { id: 'beforeOpen', type: 'warning', description: 'on RGOOGUSDT', created: new Date(opened - 5) },
    { id: 'symbolField', symbol: 'RGOOGUSDT', deal: '', description: 'x', created: new Date(opened + 9) },
  ]
  const pick = (q: object) => events.filter((e) => match(e, q)).map((e) => e.id)

  it('keeps only the deal-tagged events without a symbol', () => {
    expect(pick(botEventDealCond('d1'))).to.deep.equal(['own'])
    expect(botEventDealCond('d1', '  ')).to.deep.equal({ deal: 'd1' })
  })

  it('adds untagged events naming the pair since the deal opened', () => {
    expect(pick(botEventDealCond('d1', 'RGOOGUSDT', opened))).to.deep.equal([
      'own',
      'pairWarn',
      'symbolField',
    ])
  })

  it('escapes the symbol before using it in a regex', () => {
    const q: any = botEventDealCond('d1', 'A.B')
    const re: RegExp = q.$or[1].$and[1].$or[1].description.$regex
    expect(re.test('AXB')).to.equal(false)
    expect(re.test('A.B')).to.equal(true)
  })
})
