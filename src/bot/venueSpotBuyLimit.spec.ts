process.env.NODE_ENV = 'testing'

/**
 * Spec 489: a refused live Bybit spot buy is judged by the amount the venue
 * lets the account spend, not by the stored free balance.
 *
 * Drives the REAL `handleOrderErrors`, `sendOrderToExchange` and
 * `onAccountBalanceChanged` off the prototype, with the cooldown's Redis
 * replaced by an in-memory map. Fixture ids and figures are synthetic: this
 * file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before, after, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import { StatusEnum, ExchangeEnum, BotMarginTypeEnum } from '../../types'
import MainBot from './main'
import RedisClient from '../db/redis'
import { MathHelper } from '../utils/math'
import { marketClosedLevelKey } from './marketClosedRetry'
import { VenueSpotBuyLimit } from './venueSpotBuyLimit'

const BOT_ID = '000000000000000000000c89'
const SYMBOL = 'BLURUSDT'
const KEY = `${SYMBOL}@BUY`
const COOLDOWN_KEY = `nb:cd:${BOT_ID}:${KEY}`
const STORED_FREE = 500
const REQUIRED = 20

const store = new Map<string, string>()
const fakeRedis = {
  get: async (k: string) => store.get(k) ?? null,
  set: async (k: string, v: string) => {
    store.set(k, v)
  },
  del: async (k: string) => {
    store.delete(k)
  },
}
const originalGetInstance = RedisClient.getInstance
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const limits = VenueSpotBuyLimit.getInstance()
const defaults = { ttlMs: limits.ttlMs, timeoutMs: limits.timeoutMs }

const venueAnswer = (spotMaxTradeAmount: unknown) => ({
  status: StatusEnum.ok,
  reason: null,
  data: {
    // The figure WITH borrowing must never be the one used.
    spotLimit: { spotMaxTradeAmount, maxTradeAmount: '99999' },
  },
})

let seq = 0
const makeOrder = (over: any = {}) => ({
  clientOrderId: `D-RO-t${++seq}`,
  symbol: SYMBOL,
  baseAsset: 'BLUR',
  quoteAsset: 'USDT',
  side: 'BUY',
  type: 'LIMIT',
  status: 'NEW',
  orderId: '-1',
  origQty: '1000',
  price: '0.02',
  origPrice: '0.02',
  exchange: ExchangeEnum.bybit,
  typeOrder: 'dealRegular',
  dealId: '000000000000000000000d89',
  botId: BOT_ID,
  reduceOnly: false,
  ...over,
})

const makeBot = (limit: () => any) => {
  const bot: any = Object.create(MainBot.prototype)
  const placed: any[] = []
  const asked: any[] = []
  const counted: number[] = []
  const events: any[] = []
  Object.assign(bot, {
    botId: BOT_ID,
    userId: '000000000000000000000a89',
    orders: new Map(),
    ordersKeys: new Set(),
    canceledMap: new Map(),
    unknownOrderInFlight: new Map(),
    math: new MathHelper(),
    placed,
    asked,
    counted,
    events,
    balanceChangeClearedAt: new Map(),
    balanceChangeUnresolved: new Set(),
    refusedSinceBalanceClear: new Set(),
    notEnoughBalanceThreshold: 10,
    notEnoughBalanceLogPrefix: 'NOB |',
    data: {
      exchange: ExchangeEnum.bybit,
      exchangeUUID: 'acc-1',
      paperContext: false,
      settings: { leverage: 1, marginType: BotMarginTypeEnum.cross },
      flags: [],
      notEnoughBalance: {
        keyVersion: 2,
        thresholdPassed: true,
        thresholdPassedTime: Date.now() - 60_000,
        orders: { [KEY]: 11 },
        refusedRequired: { [KEY]: REQUIRED },
        refusedRequiredMax: { [KEY]: REQUIRED },
      },
    },
    exchange: {
      getVenueAccount: async (symbol: string, side: string) => {
        asked.push([symbol, side])
        return limit()
      },
      openOrder: async (req: any) => {
        placed.push(req)
        return {
          status: StatusEnum.ok,
          reason: null,
          data: {
            ...makeOrder(),
            orderId: 'venue-1',
            executedQty: '0',
            cummulativeQuoteQty: '0',
            fills: [],
          },
        }
      },
      getOrder: async () => ({
        status: StatusEnum.notok,
        reason: 'Order not found',
        data: null,
      }),
      returnBad: () => (e: Error) => ({
        status: StatusEnum.notok,
        reason: e.message,
        data: null,
      }),
    },
    ordersDb: {
      createData: async () => ({ status: StatusEnum.ok }),
      updateData: async () => ({ status: StatusEnum.ok }),
      deleteManyData: async () => ({ status: StatusEnum.ok }),
    },
    sharedStream: { addOrder: () => undefined, removeOrder: () => undefined },
    botEventDb: {
      createData: async (d: any) => {
        events.push(d)
        return { status: StatusEnum.notok }
      },
    },
    startMethod: () => 'id',
    endMethod: () => undefined,
    handleLog: () => undefined,
    handleWarn: () => undefined,
    handleDebug: () => undefined,
    handleErrors: () => undefined,
    processError: () => undefined,
    markGridOrderStuck: () => undefined,
    markDealOrderBlocked: async () => undefined,
    updateNotEnoughBalanceErrors: (_o: any, inc = 1) => counted.push(inc),
    updateData: () => undefined,
    emit: () => undefined,
    setOrdersToRedis: () => undefined,
    setOrderByStatus: () => undefined,
    removeOrderByStatus: () => undefined,
    setOrderByDeal: () => undefined,
    removeOrderByDeal: () => undefined,
    markDealStartBlocked: async () => undefined,
    needToSendOrder: () => true,
    isComplianceGateable: () => false,
    getErrorSubType: () => null,
    getAssetBalanceAndRequiredByOrder: async () => ({
      asset: 'USDT',
      balance: { free: STORED_FREE, locked: 0 },
      required: REQUIRED,
    }),
    convertOrderExecutedQty: async (o: any) => o.executedQty,
    getUserFee: async () => ({ maker: 0.001, taker: 0.001 }),
    getExchangeInfo: async () => ({
      priceAssetPrecision: 6,
      baseAsset: { name: 'BLUR', maxMarketAmount: 1e12, precision: 0 },
      quoteAsset: { name: 'USDT', minAmount: 1, precision: 2 },
    }),
  })
  for (const [name, value] of Object.entries({
    isBitget: false,
    futures: false,
    coinm: false,
    sizedInContracts: false,
    isRealBinanceFutures: false,
    kucoinFutures: false,
    kucoinFullFutures: false,
    currentLeverage: 1,
    serviceRestart: false,
    secondRestart: false,
    ignoreErrors: false,
  })) {
    Object.defineProperty(bot, name, { value, configurable: true })
  }
  return bot
}

const arm = () =>
  store.set(
    COOLDOWN_KEY,
    JSON.stringify({
      until: Date.now() + 60 * 60 * 1000,
      reason: 'Insufficient balance.',
      interval: 60 * 60 * 1000,
      attempt: 4,
    }),
  )

describe('live Bybit spot buys use the venue limit (spec 489)', () => {
  before(() => {
    ;(RedisClient as any).getInstance = async () => fakeRedis
  })
  after(() => {
    ;(RedisClient as any).getInstance = originalGetInstance
  })
  beforeEach(() => {
    store.clear()
    limits.reset()
  })
  afterEach(() => {
    Object.assign(limits, defaults)
    limits.reset()
  })

  describe('message (§4.2)', () => {
    const report = async (bot: any, over: any = {}) => {
      await bot.handleOrderErrors(
        'Insufficient balance.',
        makeOrder(over),
        'placeOrder',
      )
      return bot.events[0].description as string
    }

    it('states the amount the venue allows, zero included', async () => {
      const bot = makeBot(() => venueAnswer('0'))
      expect(await report(bot)).to.contain(
        'free - 0 USDT, required - 20 USDT, exchange reply - Insufficient balance.',
      )
      expect(bot.asked).to.deep.equal([[SYMBOL, 'BUY']])
    })
    it('§4.6 keeps the stored figure when the venue does not answer', async () => {
      const bot = makeBot(() => ({
        status: StatusEnum.notok,
        reason: 'x',
        data: null,
      }))
      expect(await report(bot)).to.contain('free - 500 USDT')
    })
    it('§4.1 asks only for a live Bybit spot buy', async () => {
      const cases: [string, (b: any) => any][] = [
        ['sell', () => ({ side: 'SELL' })],
        ['other venue', (b) => void (b.data.exchange = ExchangeEnum.coinbase)],
        ['paper', (b) => void (b.data.paperContext = true)],
        [
          'futures',
          (b) =>
            void Object.defineProperty(b, 'futures', {
              value: true,
              configurable: true,
            }),
        ],
        ['no such read', (b) => void delete b.exchange.getVenueAccount],
        ['no exchange', (b) => void (b.exchange = null)],
      ]
      for (const [name, change] of cases) {
        const bot = makeBot(() => venueAnswer('0'))
        const over = change(bot)
        expect(await report(bot, over ?? {}), name).to.contain('free - 500')
        expect(bot.asked, name).to.have.length(0)
      }
    })
  })

  describe('guard (§4.3)', () => {
    it('does not lower the counter when the venue allows less than the order', async () => {
      const bot = makeBot(() => venueAnswer('0'))
      await bot.sendOrderToExchange(makeOrder())
      expect(bot.asked).to.have.length(1)
      expect(bot.counted).to.not.include(-1)
      expect(bot.placed, 'still probes the venue').to.have.length(1)
    })
    it('lowers the counter when the venue allows the order', async () => {
      const bot = makeBot(() => venueAnswer('20'))
      await bot.sendOrderToExchange(makeOrder())
      expect(bot.counted).to.include(-1)
    })
    it('§4.6 a failed read keeps the stored figure', async () => {
      const bot = makeBot(() => {
        throw new Error('down')
      })
      await bot.sendOrderToExchange(makeOrder())
      expect(bot.counted).to.include(-1)
      expect(bot.placed).to.have.length(1)
    })
    it('§4.5 is not read during a cooldown', async () => {
      arm()
      const bot = makeBot(() => venueAnswer('0'))
      // The message about this order reads the limit itself (§4.2).
      bot.handleOrderErrors = async () => undefined
      await bot.sendOrderToExchange(makeOrder())
      expect(bot.placed).to.have.length(0)
      expect(bot.asked).to.have.length(0)
    })
    it('§4.5 is not read before an ordinary order', async () => {
      const bot = makeBot(() => venueAnswer('0'))
      bot.data.notEnoughBalance = {
        keyVersion: 2,
        thresholdPassed: false,
        orders: {},
      }
      await bot.sendOrderToExchange(makeOrder())
      expect(bot.placed).to.have.length(1)
      expect(bot.asked).to.have.length(0)
    })
  })

  describe('balance change (§4.4)', () => {
    const hold = (bot: any) => {
      const order = makeOrder()
      const key = marketClosedLevelKey(order as any)
      bot.marketClosedOrders = new Map([[key, order]])
      bot.marketClosedDueAt = new Map([[key, Date.now() + 3_600_000]])
      bot.balanceHeldLevels = new Set([key])
      bot.scheduled = []
      bot.scheduleMarketClosedRetry = (_: string, d: number) =>
        bot.scheduled.push(d)
      return key
    }

    it('keeps the cooldown while the venue allows less', async () => {
      arm()
      const bot = makeBot(() => venueAnswer('0'))
      await bot.onAccountBalanceChanged('USDT', STORED_FREE)
      expect(store.has(COOLDOWN_KEY)).to.equal(true)
      expect(bot.data.notEnoughBalance.clearedOnBalanceAt).to.equal(undefined)
    })
    it('clears it when the venue allows the order', async () => {
      arm()
      const bot = makeBot(() => venueAnswer('20'))
      await bot.onAccountBalanceChanged('USDT', STORED_FREE)
      expect(store.has(COOLDOWN_KEY)).to.equal(false)
    })
    it('§4.6 clears it on the stored figure when the read fails', async () => {
      arm()
      const bot = makeBot(() => venueAnswer(null))
      await bot.onAccountBalanceChanged('USDT', STORED_FREE)
      expect(store.has(COOLDOWN_KEY)).to.equal(false)
    })
    it('does not ask when the stored balance is short or another asset moved', async () => {
      arm()
      const bot = makeBot(() => venueAnswer('20'))
      await bot.onAccountBalanceChanged('USDT', REQUIRED - 1)
      await bot.onAccountBalanceChanged('BLUR', 1e9)
      expect(bot.asked).to.have.length(0)
    })
    it('a held level the venue will not fund keeps its back-off and cooldown', async () => {
      arm()
      const bot = makeBot(() => venueAnswer('0'))
      const key = hold(bot)
      const due = bot.marketClosedDueAt.get(key)
      await bot.onAccountBalanceChanged('USDT', STORED_FREE)
      expect(bot.marketClosedDueAt.get(key)).to.equal(due)
      expect(bot.scheduled).to.deep.equal([])
      expect(store.has(COOLDOWN_KEY)).to.equal(true)
      expect(bot.asked, 'one read for the key and its level').to.have.length(1)
    })
    it('a held level the venue will fund is sent now', async () => {
      const bot = makeBot(() => venueAnswer('20'))
      hold(bot)
      await bot.onAccountBalanceChanged('USDT', STORED_FREE)
      expect(bot.scheduled).to.deep.equal([0])
    })
    it('does not trust an answer older than the change', async () => {
      limits.ttlMs = 60
      arm()
      let allowed = '0'
      const bot = makeBot(() => venueAnswer(allowed))
      await bot.venueSpotBuyLimit(SYMBOL, 'BUY') // the refusal's own read
      allowed = '500'
      await sleep(5)
      await bot.onAccountBalanceChanged('USDT', STORED_FREE)
      expect(bot.asked).to.have.length(2)
      expect(store.has(COOLDOWN_KEY)).to.equal(false)
    })
    it('drops what went away while it waited for the venue', async () => {
      const bot = makeBot(() => {
        // The order went through meanwhile: key retired, level released.
        bot.data.notEnoughBalance.orders = {}
        bot.marketClosedOrders.clear()
        return venueAnswer('500')
      })
      const key = hold(bot)
      const due = bot.marketClosedDueAt.get(key)
      await bot.onAccountBalanceChanged('USDT', STORED_FREE)
      expect(bot.data.notEnoughBalance.clearedOnBalanceAt).to.equal(undefined)
      expect(bot.marketClosedDueAt.get(key)).to.equal(due)
      expect(bot.scheduled).to.deep.equal([])
    })
  })

  describe('shared answer (§4.5, §4.6)', () => {
    const asker = (answer: () => any, delay = 0) => {
      const a = {
        calls: 0,
        getVenueAccount: async () => {
          a.calls++
          if (delay) await sleep(delay)
          return answer()
        },
      }
      return a as any
    }

    it('one read per account and pair, shared by simultaneous askers', async () => {
      const a = asker(() => venueAnswer('7.5'), 10)
      expect(
        await Promise.all([
          limits.read(a, 'u1', SYMBOL),
          limits.read(a, 'u1', SYMBOL),
        ]),
      ).to.deep.equal([7.5, 7.5])
      expect(await limits.read(a, 'u1', SYMBOL)).to.equal(7.5)
      expect(a.calls).to.equal(1)
      await limits.read(a, 'u1', 'OTHERUSDT')
      await limits.read(a, 'u2', SYMBOL)
      expect(a.calls).to.equal(3)
    })
    it('reads again once the answer has expired', async () => {
      limits.ttlMs = 10
      const a = asker(() => venueAnswer('1'))
      await limits.read(a, 'u1', SYMBOL)
      await sleep(20)
      await limits.read(a, 'u1', SYMBOL)
      expect(a.calls).to.equal(2)
    })
    it('several changes waiting on one old answer share the next read', async () => {
      limits.ttlMs = 40
      const a = asker(() => venueAnswer('1'))
      await limits.read(a, 'u1', SYMBOL)
      await sleep(5)
      const since = Date.now()
      await Promise.all([
        limits.read(a, 'u1', SYMBOL, since),
        limits.read(a, 'u1', SYMBOL, since),
        limits.read(a, 'u1', SYMBOL, since),
      ])
      expect(a.calls).to.equal(2)
    })
    it('zero is an answer; anything unusable is unknown', async () => {
      const cases: [unknown, number | null][] = [
        ['0', 0],
        ['12.5', 12.5],
        [null, null],
        [undefined, null],
        ['', null],
        [' ', null],
        ['abc', null],
        ['-1', null],
        ['Infinity', null],
      ]
      for (const [raw, expected] of cases) {
        limits.reset()
        expect(
          await limits.read(
            asker(() => venueAnswer(raw)),
            'u1',
            SYMBOL,
          ),
          String(raw),
        ).to.equal(expected)
      }
    })
    it('a slow venue is unknown', async () => {
      limits.timeoutMs = 10
      const a = asker(() => venueAnswer('5'), 100)
      expect(await limits.read(a, 'u1', SYMBOL)).to.equal(null)
    })
  })
})
