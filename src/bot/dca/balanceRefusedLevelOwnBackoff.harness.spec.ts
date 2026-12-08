process.env.NODE_ENV = 'testing'

/**
 * Spec 317: a level held after a balance refusal is retried off its own
 * back-off, not whenever another level's refusal re-arms the bot's retry
 * timer, and its 24 h give-up survives a worker restart or bot reload.
 *
 * The fixture is a spot DCA bot with many open deals short of quote funds.
 * Level A has been refused five times (on 60 min); level B, a new deal's
 * DCA order, is refused for the first time (5 min). Before the fix the
 * 5 min pass re-sent A as well. Ids are synthetic.
 *
 * The `MainBot` queue methods are borrowed off its prototype onto a stub, as
 * in the spec 271 harness; Redis is a fake in-memory store behind
 * `RedisClient.getInstance`.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import { BotStatusEnum, TypeOrderEnum } from '../../../types'
import MainBot from '../main'
import RedisClient from '../../db/redis'
import {
  BALANCE_REFUSAL_GIVE_UP_MS,
  MARKET_CLOSED_RETRY_MAX_MS,
  MARKET_CLOSED_RETRY_MIN_MS,
  MARKET_CLOSED_SPELL_GAP_MS,
  marketClosedLevelKey,
} from '../marketClosedRetry'

const SYMBOL = 'PONDUSDC'

const refused = (over: Record<string, unknown> = {}): any => ({
  clientOrderId: 'D-RO-a',
  orderId: '-1',
  symbol: SYMBOL,
  dealId: 'deal-a',
  botId: 'bot',
  typeOrder: TypeOrderEnum.dealRegular,
  ladderLevel: 3,
  status: 'NEW',
  type: 'LIMIT',
  side: 'BUY',
  origQty: '1000',
  executedQty: '0',
  price: '0.0041',
  origPrice: '0.0041',
  ...over,
})
const levelB = (over: Record<string, unknown> = {}) =>
  refused({
    clientOrderId: 'D-RO-b',
    dealId: 'deal-b',
    ladderLevel: 1,
    price: '0.0045',
    origPrice: '0.0045',
    ...over,
  })

const proto = MainBot.prototype as any
/** Present only once spec 317 is in; absent, a reload remembers nothing. */
const resume = (bot: any, o: any) =>
  proto.resumeBalanceRefusalSpell?.call(bot, o) ?? Promise.resolve()
const persist = (bot: any, o: any) =>
  proto.persistBalanceRefusalSpell?.call(bot, o) ?? Promise.resolve()

const queueBot = () => {
  const handed: any[] = []
  const delays: number[] = []
  const gaveUp: any[] = []
  const blocked: { order: any; reason: string | null }[] = []
  const bot: any = {
    botId: 'bot',
    data: { status: BotStatusEnum.open },
    logs: [] as string[],
    handleLog(m: string) {
      this.logs.push(m)
    },
    handleWarn() {},
    shouldProceed: () => true,
    replacesVenueCancel: () => true,
    async replaceVenueCanceled(o: any) {
      handed.push(o)
      return true
    },
    async postUserNotice() {},
    scheduleMarketClosedRetry(_b: string, delay: number) {
      delays.push(delay)
    },
    async giveUpBalanceRefusedLevel(o: any) {
      gaveUp.push(o)
    },
    async markDealOrderBlocked(order: any, reason: string | null) {
      blocked.push({ order, reason })
    },
  }
  for (const m of [
    'holdRefusedForRetry',
    'noticeOncePerSpell',
    'noteBalanceRefusal',
    'flushMarketClosed',
    'flushVenueCanceled',
    'replaceVenueCanceledBatch',
    'mayPlaceBack',
  ]) {
    bot[m] = proto[m].bind(bot)
  }
  return { bot, handed, delays, gaveUp, blocked }
}

describe('balance-refused level retried off its own back-off (spec 317)', () => {
  const store = new Map<string, string>()
  const ttls = new Map<string, number | undefined>()
  let failing = false
  const original = RedisClient.getInstance
  beforeEach(() => {
    store.clear()
    ttls.clear()
    failing = false
    ;(RedisClient as any).getInstance = async () => {
      if (failing) {
        throw new Error('redis down')
      }
      return {
        get: async (k: string) => store.get(k) ?? null,
        set: async (k: string, v: string, ttl?: number) => {
          store.set(k, v)
          ttls.set(k, ttl)
        },
        del: async (k: string) => {
          store.delete(k)
        },
      }
    }
  })
  afterEach(() => {
    ;(RedisClient as any).getInstance = original
  })

  /** Level A refused five times: its next retry is 60 min out. */
  const aOnSixtyMin = (bot: any) => {
    for (let i = 0; i < 5; i++) {
      bot.noteBalanceRefusal(refused({ clientOrderId: `D-RO-a-${i}` }))
    }
  }

  describe('§3.1 / §3.2 per-level due times', () => {
    it('a 5 min refusal of level B does not re-send level A, which is on 60 min', async () => {
      const { bot, handed, delays } = queueBot()
      aOnSixtyMin(bot)
      expect(delays[delays.length - 1]).to.equal(MARKET_CLOSED_RETRY_MAX_MS)
      bot.noteBalanceRefusal(levelB())
      // the bot's timer is armed to the earliest due level: B, 5 min out
      expect(delays[delays.length - 1]).to.equal(MARKET_CLOSED_RETRY_MIN_MS)
      await bot.flushMarketClosed(Date.now() + MARKET_CLOSED_RETRY_MIN_MS)
      expect(handed.map((o) => o.clientOrderId)).to.deep.equal(['D-RO-b'])
      // A is still held, and the timer is re-armed to A's own due time
      expect(bot.marketClosedOrders.has(marketClosedLevelKey(refused()))).to.equal(
        true,
      )
      const rearm = delays[delays.length - 1]
      expect(rearm).to.be.greaterThan(
        MARKET_CLOSED_RETRY_MAX_MS - MARKET_CLOSED_RETRY_MIN_MS - 5_000,
      )
      expect(rearm).to.be.at.most(
        MARKET_CLOSED_RETRY_MAX_MS - MARKET_CLOSED_RETRY_MIN_MS,
      )
    })

    it('§3.5 a level that is due is sent again, as itself, at its own price', async () => {
      const { bot, handed, delays } = queueBot()
      aOnSixtyMin(bot)
      bot.noteBalanceRefusal(levelB())
      await bot.flushMarketClosed(Date.now() + MARKET_CLOSED_RETRY_MAX_MS)
      expect(handed.map((o) => o.origPrice).sort()).to.deep.equal([
        '0.0041',
        '0.0045',
      ])
      expect(bot.marketClosedOrders.size).to.equal(0)
      // nothing left: the pass arms no further timer
      const before = delays.length
      await bot.flushMarketClosed(Date.now() + MARKET_CLOSED_RETRY_MAX_MS)
      expect(delays.length).to.equal(before)
    })
  })

  describe('§3.3 the spell survives a reload', () => {
    it('a restarted bot still gives up once the level has been refused for 24 h', async () => {
      const first = queueBot()
      const a = refused()
      await resume(first.bot, a)
      first.bot.noteBalanceRefusal(a)
      await persist(first.bot, a)
      // the spell began 24 h ago; the last refusal came 30 min ago
      const spell = first.bot.marketClosedAttempts.get(marketClosedLevelKey(a))
      spell.firstAt = Date.now() - BALANCE_REFUSAL_GIVE_UP_MS
      spell.at = Date.now() - 30 * 60_000
      await persist(first.bot, a)

      // the worker restarts: a new bot with an empty memory
      const second = queueBot()
      const again = refused({ clientOrderId: 'D-RO-after-reload' })
      await resume(second.bot, again)
      second.bot.noteBalanceRefusal(again)
      await persist(second.bot, again)
      expect(second.gaveUp.map((o) => o.clientOrderId)).to.deep.equal([
        'D-RO-after-reload',
      ])
      // giving up clears the deal's refused-order block (spec 396)
      expect(
        second.blocked.map((b) => [b.order.clientOrderId, b.reason]),
      ).to.deep.equal([['D-RO-after-reload', null]])
      expect(second.bot.marketClosedOrders?.size ?? 0).to.equal(0)
      expect(store.size).to.equal(0)
    })

    it('a reload continues the back-off instead of starting at 5 min', async () => {
      const first = queueBot()
      for (let i = 0; i < 5; i++) {
        const o = refused({ clientOrderId: `D-RO-a-${i}` })
        await resume(first.bot, o)
        first.bot.noteBalanceRefusal(o)
        await persist(first.bot, o)
      }
      expect([...ttls.values()]).to.deep.equal([
        MARKET_CLOSED_SPELL_GAP_MS / 1000,
      ])
      const second = queueBot()
      const o = refused({ clientOrderId: 'D-RO-after-reload' })
      await resume(second.bot, o)
      second.bot.noteBalanceRefusal(o)
      expect(second.delays).to.deep.equal([MARKET_CLOSED_RETRY_MAX_MS])
    })

    it('fail-open: with Redis down a refusal is still held in memory', async () => {
      failing = true
      const { bot, delays } = queueBot()
      const o = refused()
      await resume(bot, o)
      bot.noteBalanceRefusal(o)
      await persist(bot, o)
      expect(delays).to.deep.equal([MARKET_CLOSED_RETRY_MIN_MS])
      expect(bot.marketClosedOrders.size).to.equal(1)
    })
  })

  describe('§3.4 the venue-cancel pass leaves held levels to the retry pass', () => {
    it('does not send a level that is held, sends one that is not', async () => {
      const { bot, handed } = queueBot()
      aOnSixtyMin(bot)
      bot.venueCanceledOrders = new Map([
        ['D-RO-a-venue', refused({ clientOrderId: 'D-RO-a-venue' })],
        ['D-RO-c-venue', levelB({ clientOrderId: 'D-RO-c-venue', dealId: 'deal-c' })],
      ])
      await bot.flushVenueCanceled()
      expect(handed.map((o) => o.clientOrderId)).to.deep.equal(['D-RO-c-venue'])
    })
  })
})
