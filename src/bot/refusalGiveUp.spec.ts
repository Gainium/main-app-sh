process.env.NODE_ENV = 'testing'

/**
 * Spec 434: one give-up rule for orders the venue keeps refusing.
 */
import { afterEach, beforeEach, describe, it } from 'mocha'
import { expect } from 'chai'
import * as fs from 'fs'
import * as path from 'path'
import {
  CLOSE_PROBE_EVERY_MS,
  ENTRY_PROBE_EVERY_MS,
  REFUSAL_GIVE_UP_MS,
  RefusalGiveUp,
  REFUSAL_SPELL_GAP_MS,
  REFUSAL_STOP_AFTER_MS,
  RETRY_LOOP_ENDINGS,
  classifyRefusal,
  decideSend,
  isClosingOrder,
  isHeldByGiveUp,
  refusalGiveUpNotice,
  isGiveUpTracked,
  nextSpell,
  refusalIdentity,
  unwrapHeldReason,
  type RefusalSpell,
} from './refusalGiveUp'
import { TypeOrderEnum } from '../../types'
import RedisClient from '../db/redis'
import { unfundedShortStopLossMessage } from './dca/closeSweepShortfall'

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
    expect(decideSend(s, T0 + D + ENTRY_PROBE_EVERY_MS - H).send).to.equal(
      false,
    )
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
    expect(
      classifyRefusal({ ...base, transient: true, hardAuth: true }),
    ).to.equal(null)
    expect(
      classifyRefusal({ ...base, transient: false, hardAuth: true }),
    ).to.equal('auth')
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
    expect(
      isGiveUpTracked({ ...entry, typeOrder: TypeOrderEnum.swap }),
    ).to.equal(false)
  })
})

/**
 * Guard: every retry loop in core says how it ends, and the send path still
 * runs the gate. A new RetryBackoff namespace missing from RETRY_LOOP_ENDINGS
 * fails here, so a loop that never gives up cannot ship unnoticed.
 */
describe('a close held for balance is sent when the money arrives (spec 434 §2)', () => {
  const store = new Map<string, string>()
  let original: any
  const order = { ...close, side: 'BUY' }
  const refuse = (
    at: number,
    free?: number,
    o: any = order,
    cls: any = 'balance',
  ) =>
    RefusalGiveUp.record(
      'b',
      o,
      { cls, reason: 'no funds', exchangeUUID: 'u', free },
      at,
    )
  const ask = (at: number, free: number | null, o: any = order) =>
    RefusalGiveUp.decide('b', o, 'u', at, async () =>
      free === null ? null : { free, required: 75 },
    )
  beforeEach(async () => {
    store.clear()
    original = (RedisClient as any).getInstance
    ;(RedisClient as any).getInstance = async () => ({
      get: async (k: string) => store.get(k) ?? null,
      set: async (k: string, v: string) => void store.set(k, v),
      del: async (k: string) => void store.delete(k),
    })
    // Refused for two days with 2 free: past the 24 h limit, so held.
    await refuse(T0, 2)
    await refuse(T0 + 2 * D, 2)
  })
  afterEach(() => {
    ;(RedisClient as any).getInstance = original
  })

  it('still short, or the balance cannot be read: held', async () => {
    expect((await ask(T0 + 2 * D + H, 74)).send).to.equal(false)
    const d = await ask(T0 + 2 * D + H, null)
    expect(d.send).to.equal(false)
    expect(!d.send && isHeldByGiveUp(d.reason)).to.equal(true)
  })
  it('funded: sent at once, not at the 6 h probe', async () => {
    expect((await ask(T0 + 2 * D + H, 150)).send).to.equal(true)
  })
  it('refused again on that balance: held until it grows or the probe is due', async () => {
    const t = T0 + 2 * D + H
    await refuse(t, 150)
    expect((await ask(t + H, 150)).send).to.equal(false)
    expect((await ask(t + H, 120)).send).to.equal(false)
    expect((await ask(t + H, 200)).send).to.equal(true)
    await refuse(t + H, 200)
    expect((await ask(t + H + CLOSE_PROBE_EVERY_MS, 200)).send).to.equal(true)
  })
  it('a spell recorded before this rule has no balance: one send', async () => {
    store.clear()
    await refuse(T0)
    await refuse(T0 + 2 * D)
    expect((await ask(T0 + 2 * D + H, 150)).send).to.equal(true)
    await refuse(T0 + 2 * D + H, 150)
    expect((await ask(T0 + 2 * D + 2 * H, 150)).send).to.equal(false)
  })
  it('never after 30 days', async () => {
    for (let d = 3; d <= 30; d++) await refuse(T0 + d * D, 2)
    expect((await ask(T0 + 30 * D + H, 1e6)).send).to.equal(false)
  })
  it('opening orders and other refusal classes are unchanged', async () => {
    store.clear()
    for (const at of [T0, T0 + 2 * D]) {
      await refuse(at, 2, entry)
      await refuse(at, 2, order, 'auth')
    }
    expect((await ask(T0 + 2 * D + H, 1e6, entry)).send).to.equal(false)
    expect((await ask(T0 + 2 * D + H, 1e6)).send).to.equal(false)
  })
  it('the notices say when the close is sent again', () => {
    const base = {
      symbol: 'X',
      stage: 'probing' as const,
      close: true,
      sinceIso: 's',
      reason: 'r',
    }
    expect(refusalGiveUpNotice({ ...base, fundsRelease: true })).to.contain(
      'or sooner once',
    )
    expect(refusalGiveUpNotice(base)).not.to.contain('sooner')
    const sl = {
      dealId: 'd',
      symbol: 'X',
      baseAsset: 'A',
      quoteAsset: 'USDC',
      unbought: 1,
      need: 75,
      free: 2,
    }
    expect(unfundedShortStopLossMessage(sl)).to.contain(
      'retried every few minutes',
    )
    expect(unfundedShortStopLossMessage({ ...sl, held: true })).to.not.contain(
      'every few minutes',
    )
    expect(unfundedShortStopLossMessage({ ...sl, held: true })).to.contain(
      'once the account holds enough USDC and',
    )
  })
})

describe('the stored reason is the one the exchange gave (spec 595 §1.3)', () => {
  const PREFIX =
    'Not sent: the exchange has refused this order since 2026-12-01T00:00:00.000Z. '
  const VENUE = 'Insufficient balance.'
  const refuse = (prev: RefusalSpell | null, now: number, reason: string) =>
    nextSpell(prev, {
      now,
      cls: 'balance',
      reason,
      close: true,
      exchangeUUID: 'u',
    })
  const held = (s: RefusalSpell) => {
    const d = decideSend(s, s.lastAt + 1)
    if (d.send) throw new Error('expected a hold')
    return d.reason
  }

  it('does not nest when its own answer comes back, over eight rounds', () => {
    let s = refuse(refuse(null, T0, VENUE), T0 + D, VENUE)
    const first = held(s)
    for (let i = 1; i <= 8; i++) {
      s = refuse(s, T0 + D + i * H, held(s))
      expect(s.reason).to.equal(VENUE)
      expect(held(s)).to.equal(first)
    }
  })

  it('unwraps nested and cut-off reasons', () => {
    expect(unwrapHeldReason(VENUE)).to.equal(VENUE)
    expect(unwrapHeldReason(PREFIX.repeat(3) + VENUE)).to.equal(VENUE)
    const cut = (PREFIX.repeat(4) + VENUE).slice(0, 300)
    expect(cut).to.not.contain('nsufficient')
    expect(unwrapHeldReason(cut)).to.equal('')
    expect(unwrapHeldReason(PREFIX.repeat(2).slice(0, 110))).to.equal('')
    // A reason that only mentions the text later is left alone.
    expect(unwrapHeldReason(`x ${PREFIX}`)).to.equal(`x ${PREFIX}`)
  })

  it('a nested, cut-off spell read from storage still says it is about balance', async () => {
    const stored = {
      ...refuse(refuse(null, T0, VENUE), T0 + D, VENUE),
      reason: (PREFIX.repeat(4) + VENUE).slice(0, 300),
    }
    const original = RedisClient.getInstance
    ;(RedisClient as any).getInstance = async () => ({
      get: async (k: string) =>
        k.startsWith('rg:sp:') ? JSON.stringify(stored) : null,
      set: async () => 'OK',
      setEx: async () => 'OK',
      expire: async () => 1,
    })
    try {
      const d = await RefusalGiveUp.decide(
        'b',
        { ...close, side: 'BUY' },
        'u',
        T0 + D + 1,
      )
      expect(d.send).to.equal(false)
      expect((d as any).reason).to.equal(`${PREFIX}${VENUE}`)
    } finally {
      ;(RedisClient as any).getInstance = original
    }
  })
})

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
    expect(main).to.include(
      'marketClosedShortCircuit ||\n            givenUpShortCircuit',
    )
  })
})
