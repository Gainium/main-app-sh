process.env.NODE_ENV = 'testing'

/**
 * Spec 434: one give-up rule for orders the venue keeps refusing.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import * as fs from 'fs'
import * as path from 'path'
import {
  CLOSE_PROBE_EVERY_MS,
  ENTRY_PROBE_EVERY_MS,
  REFUSAL_GIVE_UP_MS,
  REFUSAL_SPELL_GAP_MS,
  REFUSAL_STOP_AFTER_MS,
  RETRY_LOOP_ENDINGS,
  classifyRefusal,
  decideSend,
  isClosingOrder,
  isGiveUpTracked,
  nextSpell,
  refusalIdentity,
  type RefusalSpell,
} from './refusalGiveUp'
import { TypeOrderEnum } from '../../types'

const H = 60 * 60 * 1000
const D = 24 * H
const T0 = Date.UTC(2026, 11, 1)

const entry = {
  symbol: 'BTCUSDT',
  side: 'BUY',
  typeOrder: TypeOrderEnum.dealRegular,
  dealId: 'd1',
  ladderLevel: 3,
  origPrice: '100',
}
const close = {
  symbol: 'BTCUSDT',
  side: 'SELL',
  typeOrder: TypeOrderEnum.dealTP,
  dealId: 'd1',
  price: '120',
}

/** Refuse every hour from T0 to `until`, as the hourly back-off does. */
const refuseHourly = (
  close: boolean,
  until: number,
  cls: keyof typeof REFUSAL_GIVE_UP_MS = 'auth',
) => {
  let s: RefusalSpell | null = null
  for (let t = T0; t <= until; t += H) {
    s = nextSpell(s, { now: t, cls, reason: 'r', close, exchangeUUID: 'u' })
  }
  return s as RefusalSpell
}

describe('refusalGiveUp (spec 434)', () => {
  it('classes have their own limits; closed markets wait longest', () => {
    expect(REFUSAL_GIVE_UP_MS.auth).to.equal(D)
    expect(REFUSAL_GIVE_UP_MS.marketClosed).to.equal(7 * D)
    expect(REFUSAL_STOP_AFTER_MS).to.equal(30 * D)
    expect(REFUSAL_SPELL_GAP_MS).to.be.greaterThan(ENTRY_PROBE_EVERY_MS)
  })

  it('an opening order is retried for its limit, then given up', () => {
    expect(refuseHourly(false, T0 + D - H).stage).to.equal('retrying')
    const s = refuseHourly(false, T0 + D)
    expect(s.stage).to.equal('givenUp')
    expect(decideSend(s, T0 + D + H).send).to.equal(false)
  })

  it('a given-up opening order is probed once a week, never after 30 days', () => {
    const s = refuseHourly(false, T0 + D)
    expect(decideSend(s, T0 + D + ENTRY_PROBE_EVERY_MS - H).send).to.equal(false)
    expect(decideSend(s, T0 + D + ENTRY_PROBE_EVERY_MS).send).to.equal(true)
    const late = { ...s, lastAt: T0 + 30 * D - H }
    expect(decideSend(late, T0 + 30 * D + ENTRY_PROBE_EVERY_MS).send).to.equal(
      false,
    )
  })

  it('a closing order drops to a 6 h probe, then stops at 30 days', () => {
    const s = refuseHourly(true, T0 + D)
    expect(s.stage).to.equal('probing')
    expect(decideSend(s, T0 + D + H).send).to.equal(false)
    expect(decideSend(s, T0 + D + CLOSE_PROBE_EVERY_MS).send).to.equal(true)
    let p = s
    for (let t = T0 + D; t <= T0 + 30 * D; t += CLOSE_PROBE_EVERY_MS) {
      p = nextSpell(p, {
        now: t,
        cls: 'auth',
        reason: 'r',
        close: true,
        exchangeUUID: 'u',
      })
    }
    expect(p.stage).to.equal('givenUp')
    expect(decideSend(p, T0 + 31 * D).send).to.equal(false)
  })

  it('a closed market is retried for 7 days', () => {
    expect(refuseHourly(false, T0 + 6 * D, 'marketClosed').stage).to.equal(
      'retrying',
    )
    expect(refuseHourly(false, T0 + 7 * D, 'marketClosed').stage).to.equal(
      'givenUp',
    )
  })

  it('a gap longer than the spell gap starts a new clock', () => {
    const s = refuseHourly(false, T0 + D)
    const n = nextSpell(s, {
      now: s.lastAt + REFUSAL_SPELL_GAP_MS,
      cls: 'auth',
      reason: 'r',
      close: false,
      exchangeUUID: 'u',
    })
    expect(n.stage).to.equal('retrying')
    expect(n.firstAt).to.equal(s.lastAt + REFUSAL_SPELL_GAP_MS)
  })

  it('the longer class limit wins inside one spell', () => {
    let s = nextSpell(null, {
      now: T0,
      cls: 'marketClosed',
      reason: 'closed',
      close: false,
      exchangeUUID: 'u',
    })
    s = nextSpell(s, {
      now: T0 + 2 * D,
      cls: 'balance',
      reason: 'no money',
      close: false,
      exchangeUUID: 'u',
    })
    expect(s.cls).to.equal('marketClosed')
    expect(s.stage).to.equal('retrying')
  })

  it('fixing the account releases every spell recorded before it', () => {
    const s = refuseHourly(false, T0 + D)
    expect(decideSend(s, T0 + D + H, T0 + D + 30 * 60 * 1000).send).to.equal(
      true,
    )
    expect(decideSend(s, T0 + D + H, T0 + D - H).send).to.equal(false)
  })

  it('rate limits and connectivity never count', () => {
    const base = {
      reason: 'x',
      subType: 's',
      balance: false,
      hardAuth: false,
      compliance: false,
      riskTier: false,
      marketClosed: false,
    }
    expect(classifyRefusal({ ...base, transient: true, hardAuth: true })).to.equal(
      null,
    )
    expect(classifyRefusal({ ...base, transient: false, hardAuth: true })).to.equal(
      'auth',
    )
    expect(classifyRefusal({ ...base, transient: false })).to.equal('other')
  })

  it('identity: re-priced closes and re-sent levels keep one clock', () => {
    expect(refusalIdentity('b', close)).to.equal(
      refusalIdentity('b', { ...close, price: '121', clientOrderId: 'x' }),
    )
    expect(refusalIdentity('b', entry)).to.equal(
      refusalIdentity('b', { ...entry, clientOrderId: 'y' }),
    )
    expect(refusalIdentity('b', entry)).to.not.equal(
      refusalIdentity('b', { ...entry, ladderLevel: 4 }),
    )
    expect(isClosingOrder(close)).to.equal(true)
    expect(isClosingOrder({ ...entry, reduceOnly: true })).to.equal(true)
    expect(isClosingOrder(entry)).to.equal(false)
    expect(isGiveUpTracked({ ...entry, typeOrder: TypeOrderEnum.swap })).to.equal(
      false,
    )
  })
})

/**
 * Guard: every retry loop in core says how it ends, and the send path still
 * runs the gate. A new RetryBackoff namespace missing from RETRY_LOOP_ENDINGS
 * fails here, so a loop that never gives up cannot ship unnoticed.
 */
describe('refusalGiveUp guard: no retry loop without an ending', () => {
  const root = path.resolve(__dirname, '..')
  const files: string[] = []
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) {
        if (e.name !== 'node_modules') walk(p)
      } else if (p.endsWith('.ts') && !p.endsWith('.spec.ts')) {
        files.push(p)
      }
    }
  }
  walk(root)

  it('every RetryBackoff namespace is in RETRY_LOOP_ENDINGS', () => {
    const missing: string[] = []
    const found = new Set<string>()
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8')
      const re = /new RetryBackoff\(\{[\s\S]*?namespace:\s*['"`]([^'"`]+)['"`]/g
      let m: RegExpExecArray | null
      while ((m = re.exec(src))) {
        found.add(m[1])
        if (!RETRY_LOOP_ENDINGS[m[1]]) {
          missing.push(`${m[1]} (${path.relative(root, f)})`)
        }
      }
    }
    // The scan must see the loops it guards, or it proves nothing.
    expect(found.size).to.be.greaterThan(15)
    expect(missing, 'retry loops with no declared ending').to.deep.equal([])
  })

  it('the send path asks the gate and records refusals', () => {
    const main = fs.readFileSync(path.join(root, 'bot', 'main.ts'), 'utf8')
    const gate = main.indexOf('RefusalGiveUp.decide(')
    const seam = main.indexOf('// The batch seam (spec `082`')
    expect(gate).to.be.greaterThan(0)
    expect(gate).to.be.lessThan(seam)
    expect(main).to.include('refusalGaveUp = await this.noteRefusalForGiveUp(')
    expect(main).to.include('marketClosedShortCircuit ||\n            givenUpShortCircuit')
  })
})
