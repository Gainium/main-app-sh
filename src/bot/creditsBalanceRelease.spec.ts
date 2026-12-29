process.env.NODE_ENV = 'testing'

/**
 * Spec 513: a futures grid on a Binance credits account puts its refused
 * levels back once margin is free.
 *
 * The REAL `onAccountBalanceChanged`, `sendOrderToExchange` refusal path
 * (`noteBalanceRefusal`), `flushMarketClosed` and
 * `spendableForNotEnoughBalance` run off the prototype. Redis is an in-memory
 * map and the venue's margin figure is a stub. Fixture ids are synthetic: this
 * file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before, after, beforeEach } from 'mocha'
import { expect } from 'chai'
import {
  BotMarginTypeEnum,
  BotStatusEnum,
  ExchangeEnum,
  StatusEnum,
} from '../../types'
import MainBot from './main'
import RedisClient from '../db/redis'
import { MathHelper } from '../utils/math'
import { marketClosedLevelKey } from './marketClosedRetry'

const BOT_ID = '000000000000000000000b51'
const SYMBOL = 'ABCUSDC'
const KEY = `${SYMBOL}@BUY`
const CREDITS = 'BNFCR'
/** A credits row is a debt: its free balance is below zero. */
const DEBT = -33.1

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
const cooldown = (key: string) => `nb:cd:${BOT_ID}:${key}`
const arm = (key: string) =>
  store.set(
    cooldown(key),
    JSON.stringify({
      until: Date.now() + 3600_000,
      reason: 'Margin is insufficient.',
      interval: 3600_000,
      attempt: 4,
    }),
  )

let seq = 0
const gridOrder = (over: Record<string, unknown> = {}) => ({
  clientOrderId: `GRID-RO-t${++seq}`,
  symbol: SYMBOL,
  baseAsset: 'ABC',
  quoteAsset: 'USDC',
  side: 'BUY',
  type: 'LIMIT',
  status: 'NEW',
  orderId: '-1',
  origQty: '50',
  price: '0.12',
  origPrice: '0.12',
  executedQty: '0',
  exchange: ExchangeEnum.binanceUsdm,
  typeOrder: 'regular',
  botId: BOT_ID,
  reduceOnly: false,
  ...over,
})

type Opts = {
  /** The venue's free margin, USD. `null`: the venue gives no figure. */
  margin?: number | null
  key?: string
  quote?: string
  credits?: boolean
  futures?: boolean
  coinm?: boolean
  openOrder?: () => Promise<any>
}

const makeBot = (o: Opts = {}) => {
  const bot: any = Object.create(MainBot.prototype)
  const key = o.key ?? KEY
  const logs: string[] = []
  const notices: string[] = []
  const passes: number[] = []
  const sentAgain: any[] = []
  const venueCalls: any[] = []
  const state = { margin: o.margin === undefined ? 5 : o.margin, asked: 0 }
  Object.assign(bot, {
    botId: BOT_ID,
    userId: '000000000000000000000a51',
    math: new MathHelper(),
    logs,
    notices,
    passes,
    sentAgain,
    venueCalls,
    state,
    orders: new Map(),
    ordersKeys: new Set(),
    canceledMap: new Map(),
    unknownOrderInFlight: new Map(),
    balanceChangeClearedAt: new Map(),
    balanceChangeUnresolved: new Set(),
    refusedSinceBalanceClear: new Set(),
    notEnoughBalanceThreshold: 10,
    notEnoughBalanceLogPrefix: 'NOB |',
    data: {
      status: BotStatusEnum.open,
      exchange: ExchangeEnum.binanceUsdm,
      exchangeUUID: '',
      paperContext: false,
      settings: { leverage: 20, marginType: BotMarginTypeEnum.cross },
      flags: [],
      notEnoughBalance: {
        keyVersion: 2,
        thresholdPassed: false,
        orders: { [key]: 3 },
        refusedRequired: { [key]: 0.33 },
        refusedRequiredMax: { [key]: 0.34 },
      },
    },
    exchange: {
      getMarginAvailableUsd: async () => {
        state.asked++
        return state.margin === null
          ? { status: StatusEnum.notok, reason: 'x', data: null }
          : { status: StatusEnum.ok, reason: null, data: state.margin }
      },
      openOrder: async (req: any) => {
        venueCalls.push(req)
        return o.openOrder
          ? o.openOrder()
          : {
              status: StatusEnum.notok,
              reason: 'Margin is insufficient.',
              data: null,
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
    botEventDb: { createData: async () => ({ status: StatusEnum.ok }) },
    startMethod: () => 'id',
    endMethod: () => undefined,
    handleLog: (m: string) => logs.push(m),
    handleWarn: (m: string) => logs.push(`WARN ${m}`),
    handleDebug: () => undefined,
    handleErrors: () => undefined,
    handleOrderErrors: () => undefined,
    updateData: () => undefined,
    emit: () => undefined,
    setOrdersToRedis: () => undefined,
    setOrderByStatus: () => undefined,
    removeOrderByStatus: () => undefined,
    setOrderByDeal: () => undefined,
    removeOrderByDeal: () => undefined,
    markDealStartBlocked: async () => undefined,
    markDealOrderBlocked: async () => undefined,
    needToSendOrder: () => true,
    isComplianceGateable: () => false,
    getErrorSubType: () => null,
    postUserNotice: async (m: string) => {
      notices.push(m)
    },
    isBNFCR: async () => o.credits ?? true,
    // The grid engine places its own levels back (helper.ts).
    replacesVenueCancel: (order: any) =>
      order.typeOrder === 'regular' || order.typeOrder === 'dealRegular',
    shouldProceed: () => true,
    mayPlaceBack: () => true,
    replaceVenueCanceledBatch: async (_id: string, orders: any[]) => {
      sentAgain.push(...orders)
      return orders.length
    },
    scheduleMarketClosedRetry: (_id: string, delay: number) =>
      passes.push(delay),
    convertOrderExecutedQty: async (x: any) => x.executedQty,
    getUserFee: async () => ({ maker: 0.0002, taker: 0.0005 }),
    // What a credits account's stored rows say about its margin.
    checkAssets: async () => new Map([['USDC', { free: 0, locked: 0 }]]),
    getExchangeInfo: async () => ({
      priceAssetPrecision: 5,
      baseAsset: { name: 'ABC', maxMarketAmount: 1e12, precision: 0 },
      quoteAsset: { name: o.quote ?? 'USDC', minAmount: 5, precision: 5 },
    }),
  })
  for (const [name, value] of Object.entries({
    isBitget: false,
    futures: o.futures ?? true,
    coinm: o.coinm ?? false,
    sizedInContracts: false,
    isRealBinanceFutures: true,
    kucoinFutures: false,
    kucoinFullFutures: false,
    currentLeverage: 20,
    serviceRestart: false,
    secondRestart: false,
    ignoreErrors: false,
  })) {
    Object.defineProperty(bot, name, { value, configurable: true })
  }
  return bot
}

const held = (bot: any) => [...(bot.marketClosedOrders?.keys() ?? [])]
const HOUR = 3600_000
const originalGetInstance = RedisClient.getInstance

describe('credits account: refused grid levels come back (spec 513)', () => {
  before(() => {
    ;(RedisClient as any).getInstance = async () => fakeRedis
  })
  after(() => {
    ;(RedisClient as any).getInstance = originalGetInstance
  })
  beforeEach(() => store.clear())

  describe('a credits balance change clears the cooldown (§4.1)', () => {
    for (const quote of ['USDC', 'USDT']) {
      it(`of a refused ${quote}-quoted key the margin covers`, async () => {
        const key = `ABC${quote}@BUY`
        const bot = makeBot({ key, quote })
        arm(key)
        await bot.onAccountBalanceChanged(CREDITS, DEBT)
        expect(store.has(cooldown(key))).to.equal(false)
        expect(bot.data.notEnoughBalance.clearedOnBalanceAt).to.have.property(
          key,
        )
      })
    }

    it('not while the margin is short of the largest refused order', async () => {
      const bot = makeBot({ margin: 0.2 })
      arm(KEY)
      await bot.onAccountBalanceChanged(CREDITS, DEBT)
      expect(store.has(cooldown(KEY))).to.equal(true)
    })

    it('not when the venue gives no margin figure', async () => {
      const bot = makeBot({ margin: null })
      arm(KEY)
      await bot.onAccountBalanceChanged(CREDITS, DEBT)
      expect(store.has(cooldown(KEY))).to.equal(true)
    })

    it('asks the venue nothing when nothing was refused', async () => {
      const bot = makeBot()
      bot.data.notEnoughBalance.orders = {}
      await bot.onAccountBalanceChanged(CREDITS, DEBT)
      expect(bot.state.asked).to.equal(0)
    })

    it('not on a COIN-M or a spot bot', async () => {
      for (const o of [{ coinm: true }, { futures: false }]) {
        const bot = makeBot(o)
        arm(KEY)
        await bot.onAccountBalanceChanged(CREDITS, 100)
        expect(store.has(cooldown(KEY))).to.equal(true)
      }
    })
  })

  describe('a refused grid level is held (§4.2)', () => {
    it('when the venue refuses it, and when the cooldown answers for it', async () => {
      const bot = makeBot({ margin: 0.1 })
      bot.data.notEnoughBalance.orders = {}
      bot.data.notEnoughBalance.refusedRequired = {}
      bot.data.notEnoughBalance.refusedRequiredMax = {}
      const first = gridOrder()
      await bot.sendOrderToExchange(first)
      expect(bot.venueCalls).to.have.length(1)
      expect(held(bot)).to.deep.equal([marketClosedLevelKey(first)])

      const second = gridOrder({ price: '0.121', origPrice: '0.121' })
      bot.data.notEnoughBalance = {
        keyVersion: 2,
        thresholdPassed: true,
        orders: { [KEY]: 10 },
        refusedRequired: { [KEY]: 0.3 },
        refusedRequiredMax: { [KEY]: 0.3 },
      }
      arm(KEY)
      await bot.sendOrderToExchange(second)
      expect(bot.venueCalls, 'answered locally').to.have.length(1)
      expect(held(bot)).to.include(marketClosedLevelKey(second))
      expect(bot.notices, 'told once').to.have.length(1)
    })

    it('not without credits, on COIN-M, on spot, or as a reduce-only close', async () => {
      for (const [o, over] of [
        [{ credits: false }, {}],
        [{ coinm: true }, {}],
        [{ futures: false }, {}],
        [{}, { reduceOnly: true }],
        [{}, { type: 'MARKET' }],
      ] as [Opts, Record<string, unknown>][]) {
        const bot = makeBot({ margin: 0.1, ...o })
        await bot.holdCreditsGridLevel(gridOrder(over))
        expect(held(bot), JSON.stringify([o, over])).to.deep.equal([])
      }
    })

    it('and is sent at once on a credits balance change that covers it', async () => {
      const bot = makeBot({ margin: 0.1 })
      const order = gridOrder()
      await bot.holdCreditsGridLevel(order)
      arm(KEY)
      await bot.onAccountBalanceChanged(CREDITS, DEBT)
      expect(bot.sentAgain, 'margin still short').to.deep.equal([])
      expect(bot.passes).to.not.include(0)

      bot.state.margin = 6.84
      bot.pooledMarginMemo = undefined
      await bot.onAccountBalanceChanged(CREDITS, DEBT)
      expect(bot.passes).to.include(0)
      expect(store.has(cooldown(KEY))).to.equal(false)
      await bot.flushMarketClosed()
      expect(bot.sentAgain).to.deep.equal([order])
      expect(held(bot)).to.deep.equal([])
    })
  })

  describe('the timed pass (§4.3)', () => {
    it('keeps a level the margin cannot pay for, without sending it', async () => {
      const bot = makeBot({ margin: 0.1 })
      const order = gridOrder()
      await bot.holdCreditsGridLevel(order)
      const key = marketClosedLevelKey(order)
      const now = Date.now() + 48 * HOUR
      await bot.flushMarketClosed(now)
      expect(bot.sentAgain).to.deep.equal([])
      expect(held(bot)).to.deep.equal([key])
      expect(bot.marketClosedDueAt.get(key)).to.be.greaterThan(now)
      expect(bot.balanceHeldLevels.has(key)).to.equal(true)
      expect(bot.passes[bot.passes.length - 1]).to.be.greaterThan(0)
    })

    it('sends it once the margin covers it, or the venue has no figure', async () => {
      for (const margin of [5, null]) {
        const bot = makeBot({ margin })
        const order = gridOrder()
        await bot.holdCreditsGridLevel(order)
        await bot.flushMarketClosed(Date.now() + 2 * HOUR)
        expect(bot.sentAgain, `${margin}`).to.deep.equal([order])
      }
    })

    it('leaves DCA orders and closed-market levels on their own back-off', async () => {
      const bot = makeBot({ margin: 0.1 })
      const dca = gridOrder({ typeOrder: 'dealRegular', dealId: 'd1' })
      bot.noteBalanceRefusal(dca)
      const closed = gridOrder({ price: '0.119', origPrice: '0.119' })
      bot.holdRefusedForRetry(closed, 'market is closed')
      await bot.flushMarketClosed(Date.now() + 2 * HOUR)
      expect(bot.sentAgain).to.deep.equal([dca, closed])
      expect(bot.state.asked).to.equal(0)
    })
  })
})
