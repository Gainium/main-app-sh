process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec `358.venue-cancel-reason-is-not-logged`.
 *
 * Drives the REAL `MainBot.noteVenueCancel` / `takeVenuePutBack` over a stub
 * bot, the way `processOrderQueue` calls them for a cancel report, and reads
 * the bot log. The reason the venue gave for the cancel (forwarded by
 * websocket-connector as `cancelReason`) must reach both log lines, and must
 * change nothing else: the same orders are put back, the same notice is sent.
 *
 * The clock is virtual (`Date.now` is stubbed). No Mongo, Redis, venue or bot
 * stack is needed. Fixture ids are synthetic — this file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, afterEach } from 'mocha'
import { expect } from 'chai'
import { BotStatusEnum, TypeOrderEnum } from '../../types'
import MainBot from './main'

const T0 = 1795000000000
const realNow = Date.now
let now = T0

const sellOrder = (id: string, placedAt: number, canceledAt: number) =>
  ({
    clientOrderId: id,
    dealId: '000000000000000000000d58',
    minigridId: '000000000000000000000f58',
    symbol: 'BTCUSDT',
    side: 'SELL',
    status: 'CANCELED',
    typeOrder: TypeOrderEnum.dealGrid,
    price: '61114.8',
    origPrice: '61114.8',
    origQty: '0.0002',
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
    botId: '000000000000000000000b58',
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

/** Cancel the same level every 10 s until the budget holds it. */
const loop = async (reason?: string) => {
  now = T0
  Date.now = () => now
  const b = buildBot()
  let id = 'CMB-GR-start'
  let placedAt = T0 - 60_000
  for (let i = 0; i < 6; i++) {
    b.bot.noteVenueCancel(sellOrder(id, placedAt, now), reason)
    now += 2_000
    await b.bot.flushVenueCanceled()
    const last = b.placed[b.placed.length - 1]
    if (last && last.clientOrderId !== id) {
      id = last.clientOrderId
      placedAt = last.at
    }
    now += 8_000
  }
  return b
}

describe('spec 358: the venue cancel reason reaches the bot log', () => {
  afterEach(() => {
    Date.now = realNow
  })

  it('§2.1 the "after resting" line names the venue reason', async () => {
    const { logs } = await loop('CancelByReduceOnly')
    const line = logs.find((l) => l.includes('after resting'))
    expect(line).to.be.a('string')
    expect(line).to.include('venue reason: CancelByReduceOnly')
  })

  it('§2.1 the "cancelled on the exchange again" line names the venue reason', async () => {
    const { logs } = await loop('stp_cancel')
    const line = logs.find((l) => l.includes('on the exchange again'))
    expect(line).to.be.a('string')
    expect(line).to.include('venue reason: stp_cancel')
  })

  it('§2.2 no reason from the venue: the lines read as before', async () => {
    const { logs } = await loop(undefined)
    expect(logs.some((l) => l.includes('after resting'))).to.equal(true)
    expect(logs.some((l) => l.includes('venue reason'))).to.equal(false)
  })

  it('§2.3 the reason changes nothing else: same put-backs, same notices', async () => {
    const withReason = await loop('CancelByReduceOnly')
    const without = await loop(undefined)
    expect(withReason.placed.length).to.equal(without.placed.length)
    expect(withReason.placed.length).to.be.greaterThan(0)
    expect(withReason.notices).to.deep.equal(without.notices)
    expect(withReason.notices).to.have.length(1)
  })
})
