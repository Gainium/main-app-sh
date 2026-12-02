process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec `347.venue-cancel-put-back-loop-has-no-budget`.
 *
 * Drives the REAL `MainBot.noteVenueCancel` → `flushVenueCanceled` path
 * (spec 247) the way `processOrderQueue` does, over a stub bot whose
 * `replaceVenueCanceled` stands in for the Combo engine: it "places" the level
 * again under a fresh client order id. The venue then cancels that new order
 * after it rested a few seconds, as it did in production, where six take-profit
 * levels of one futures Combo deal rotated through cancel → place back every
 * two seconds for hours.
 *
 * The clock is virtual (`Date.now` is stubbed); the 2 s debounce of
 * `scheduleVenueCanceled` is skipped by calling `flushVenueCanceled` directly.
 * No Mongo, Redis, venue or bot stack is needed.
 *
 * Fixture ids are synthetic — this file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, afterEach } from 'mocha'
import { expect } from 'chai'
import { BotStatusEnum, TypeOrderEnum } from '../../types'
import MainBot from './main'
import {
  VENUE_PUT_BACK_LIMIT,
  VENUE_PUT_BACK_WINDOW_MS,
  venuePutBackDecision,
  venuePutBackLevelKey,
} from './venueCancelReplace'

const DEAL_ID = '000000000000000000000d32'
const MINIGRID_ID = '000000000000000000000f32'
const T0 = 1795000000000

const realNow = Date.now
let now = T0
const useClock = () => {
  now = T0
  Date.now = () => now
}

const sellOrder = (
  price: number,
  qty: number,
  id: string,
  placedAt: number,
  canceledAt: number,
) =>
  ({
    clientOrderId: id,
    dealId: DEAL_ID,
    minigridId: MINIGRID_ID,
    symbol: 'BTCUSDT',
    side: 'SELL',
    status: 'CANCELED',
    typeOrder: TypeOrderEnum.dealGrid,
    price: `${price}`,
    origPrice: `${price}`,
    origQty: `${qty}`,
    executedQty: '0',
    transactTime: placedAt,
    updateTime: canceledAt,
  }) as any

const buildBot = () => {
  const placed: any[] = []
  const notices: string[] = []
  const logs: string[] = []
  let seq = 0
  const bot: any = {
    botId: '000000000000000000000b32',
    data: { status: BotStatusEnum.open },
    shouldProceed: () => true,
    isOwnCancel: () => false,
    replacesVenueCancel: () => true,
    handleLog: (m: string) => logs.push(m),
    handleWarn: (m: string) => logs.push(m),
    postUserNotice: async (m: string) => {
      notices.push(m)
    },
    scheduleVenueCanceled: () => undefined,
    // The engine places the level back under a fresh id.
    replaceVenueCanceled: async (o: any) => {
      placed.push({ ...o, clientOrderId: `CMB-GR-new-${++seq}`, at: now })
      return true
    },
  }
  for (const m of [
    'noteVenueCancel',
    'takeVenuePutBack',
    'flushVenueCanceled',
    'mayPlaceBack',
    'replaceVenueCanceledBatch',
  ]) {
    bot[m] = (MainBot.prototype as any)[m].bind(bot)
  }
  return { bot, placed, notices, logs }
}

describe('spec 347: venue cancel put-back has a per-level budget', () => {
  afterEach(() => {
    Date.now = realNow
  })

  it('§2.1 a one-off cancel of a resting level is still put back once, right away', async () => {
    useClock()
    const { bot, placed, notices } = buildBot()
    now = T0 + 3600_000
    bot.noteVenueCancel(sellOrder(61114.8, 0.0002, 'CMB-GR-a', T0, now))
    await bot.flushVenueCanceled()
    expect(placed).to.have.length(1)
    expect(placed[0].origPrice).to.equal('61114.8')
    expect(notices).to.have.length(0)
  })

  it('§2.1 a daily cancel-all of the same level is put back every day', async () => {
    useClock()
    const { bot, placed } = buildBot()
    for (let day = 1; day <= 5; day++) {
      now = T0 + day * 86400_000
      bot.noteVenueCancel(
        sellOrder(61114.8, 0.0002, `CMB-GR-d${day}`, now - 3600_000, now),
      )
      await bot.flushVenueCanceled()
    }
    expect(placed).to.have.length(5)
  })

  it('§2.2 a venue that cancels every new sell after it rests a few seconds gets a bounded number of put-backs, and the user is told once', async () => {
    useClock()
    const { bot, placed, notices } = buildBot()
    // Six levels resting, as in production.
    const levels = [
      [60650.4, 0.0003],
      [61347.1, 0.0003],
      [61811.6, 0.0003],
      [59953.7, 0.0004],
      [61114.8, 0.0002],
      [61579.4, 0.0004],
    ]
    let queue = levels.map(([p, q], i) =>
      sellOrder(p, q, `CMB-GR-start-${i}`, T0 - 60_000, T0),
    )
    // Two hours of the venue cancelling each new order 8 s after it is placed.
    const end = T0 + 2 * 3600_000
    while (queue.length && now < end) {
      for (const o of queue) {
        bot.noteVenueCancel(o)
      }
      const before = placed.length
      now += 2_000 // the debounce
      await bot.flushVenueCanceled()
      const fresh = placed.slice(before)
      now += 8_000 // they rest, then the venue cancels them
      queue = fresh.map((p) =>
        sellOrder(+p.origPrice, +p.origQty, p.clientOrderId, p.at, now),
      )
    }
    // Without a budget this is ~700 put-backs per level over two hours.
    const perLevel = new Map<string, number>()
    for (const p of placed) {
      const k = `${p.origPrice}`
      perLevel.set(k, (perLevel.get(k) ?? 0) + 1)
    }
    expect(perLevel.size).to.equal(levels.length)
    for (const n of perLevel.values()) {
      expect(n).to.be.at.most(VENUE_PUT_BACK_LIMIT)
    }
    // One warning per level, not one per cancel.
    expect(notices.length).to.equal(levels.length)
  })

  it('§2.2 the brief case: a venue that cancels every new sell within 1 s never qualifies as a put-back', async () => {
    useClock()
    const { bot, placed } = buildBot()
    for (let i = 0; i < 50; i++) {
      now += 1_000
      bot.noteVenueCancel(
        sellOrder(61114.8, 0.0002, `CMB-GR-f${i}`, now - 900, now),
      )
      await bot.flushVenueCanceled()
    }
    expect(placed).to.have.length(0)
  })
})

describe('spec 347: venuePutBackDecision', () => {
  it('§3.1 allows LIMIT put-backs in a window, then holds with exponential back-off', () => {
    let b: any
    const t = T0
    for (let i = 0; i < VENUE_PUT_BACK_LIMIT; i++) {
      const d = venuePutBackDecision(b, t + i * 1000)
      expect(d.allowed).to.equal(true)
      b = d.budget
    }
    const first = venuePutBackDecision(b, t + 10_000)
    expect(first.allowed).to.equal(false)
    expect(first.exhausted).to.equal(true)
    expect(first.budget.holds).to.equal(1)
    const hold1 = first.budget.heldUntil - (t + 10_000)
    expect(hold1).to.equal(VENUE_PUT_BACK_WINDOW_MS)
    // Still held: denied, not a new exhaustion.
    const during = venuePutBackDecision(first.budget, t + 20_000)
    expect(during.allowed).to.equal(false)
    expect(during.exhausted).to.equal(false)
    // After the hold, a fresh window, then a longer hold.
    let b2 = during.budget
    const at = first.budget.heldUntil + 1
    for (let i = 0; i < VENUE_PUT_BACK_LIMIT; i++) {
      const d = venuePutBackDecision(b2, at + i)
      expect(d.allowed).to.equal(true)
      b2 = d.budget
    }
    const second = venuePutBackDecision(b2, at + 100)
    expect(second.exhausted).to.equal(true)
    expect(second.budget.holds).to.equal(2)
    expect(second.budget.heldUntil - (at + 100)).to.equal(
      2 * VENUE_PUT_BACK_WINDOW_MS,
    )
  })

  it('§3.1 keys a level by deal, minigrid, side, price and quantity', () => {
    const a = sellOrder(61114.8, 0.0002, 'x', 0, 0)
    const b = { ...a, clientOrderId: 'y', price: '61114.80' }
    expect(venuePutBackLevelKey(a)).to.equal(venuePutBackLevelKey(b))
    expect(venuePutBackLevelKey(a)).to.not.equal(
      venuePutBackLevelKey({ ...a, origQty: '0.0003' }),
    )
  })
})
