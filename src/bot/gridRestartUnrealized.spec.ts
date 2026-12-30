process.env.NODE_ENV = 'testing'

/**
 * Spec 625 — a restarted spot grid's Unrealized leaves out earlier runs.
 *
 * Drives the real `calculateGridLiveStats`, `updateLiveStats`,
 * `createTransaction`, `processFilledStop`, `closeBotByTp` and
 * `keepBaselineThroughEdit`; prices and the database are in memory.
 * Run: npx mocha -r ts-node/register src/bot/gridRestartUnrealized.spec.ts
 */
import { describe, it, before, after, beforeEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import {
  BotMarginTypeEnum,
  BotType,
  ExchangeEnum,
  OrderSideEnum,
  PositionSide,
  StatusEnum,
  StrategyEnum,
  TypeOrderEnum,
} from '../../types'
import { MathHelper } from '../utils/math'
import { botMonitor } from './botMonitor'
import { closedSpotGridValue } from './gridClosedValue'
import { botDb } from '../db/dbInit'

const BOT_ID = 'spec625'
const RESTART = 1000
let Helper: any

const monitor = botMonitor as any
const realPrices = monitor.getLatestPrices
const realUpdate = botDb.updateData
let price = 12
let stats: any[] = []

const matches = (doc: any, q: any): boolean =>
  Object.entries(q).every(([k, v]: [string, any]) => {
    if (k === '$or') return v.some((s: any) => matches(doc, s))
    if (v instanceof RegExp) return v.test(doc[k] ?? '')
    if (v && typeof v === 'object') {
      return Object.entries(v).every(([op, x]: [string, any]) =>
        op === '$gt' ? doc[k] > x : x.includes(doc[k]),
      )
    }
    return doc[k] === v
  })

const row = (index: string, updateTime: number, over: any = {}) => ({
  index,
  botId: BOT_ID,
  updateTime,
  side: 'SELL',
  idBuy: '',
  idSell: index,
  priceBuy: 0,
  priceSell: 10,
  amountBaseSell: 1,
  amountQuoteSell: 10,
  amountFreeBaseBuy: 0,
  amountFreeQuoteBuy: 0,
  profitBase: 0,
  profitQuote: 0,
  feeBase: 0,
  feeQuote: 0,
  profitCurrency: 'USDT',
  baseAsset: 'KOMA',
  ...over,
})
/** A starting coin bought at `basis`, sold at 11: one of the gain is the step. */
const startRow = (index: string, updateTime: number, basis: number) =>
  row(index, updateTime, {
    idBuy: 'initial price',
    priceBuy: basis,
    priceSell: 11,
    amountQuoteSell: 11,
    amountFreeBaseBuy: 1,
    amountFreeQuoteBuy: 10,
    profitQuote: 11 - basis,
  })

/**
 * The first run made 5 of grid profit and closed with 40. It restarted at 10 with
 * 10 coins and 100: a baseline of 200.
 */
const restarted = (over: any = {}) => ({
  baselineAt: RESTART,
  initialPrice: 10,
  initialPriceStart: 10,
  initialBalances: { base: 10, quote: 100 },
  currentBalances: { base: 10, quote: 100 },
  profit: { total: 45, totalUsd: 45, freeTotal: 5, freeTotalUsd: 5 },
  ...over,
})

const makeBot = (
  over: Record<string, any> = {},
  settings: Record<string, any> = {},
  rows: any[] = [row('GRID-TP-1', 500, { profitQuote: 40 })],
) => {
  class TestBot extends Helper {
    public rows: any[] = [...rows]
    public swaps: any[] = []
    public reads = 0
    public readFails = false
    public duringRead?: () => Promise<void> | void
    public updates: any[] = []
    public emitted: any[] = []
    public warned: string[] = []
    public feeRate = 0
    public botId = BOT_ID
    public userId = 'user'
    public botType = BotType.grid
    public math = new MathHelper()
    public exchange: any = {}
    public initialGrid: any[] = [9, 10, 11, 12].map((p) => ({
      price: { buy: p, sell: p },
    }))
    public data: any = {
      _id: BOT_ID,
      userId: 'user',
      status: 'open',
      exchange: ExchangeEnum.binance,
      paperContext: true,
      haveStarted: true,
      usdRate: 1,
      symbol: { symbol: 'KOMAUSDT', baseAsset: 'KOMA', quoteAsset: 'USDT' },
      workingShift: [{ start: Date.now() - 86400000 }],
      settings: {
        name: 'restarted',
        pair: 'KOMAUSDT',
        futures: false,
        coinm: false,
        strategy: StrategyEnum.long,
        marginType: BotMarginTypeEnum.inherit,
        leverage: 1,
        budget: 200,
        profitCurrency: 'quote',
        newProfit: true,
        topPrice: 12,
        lowPrice: 9,
        levels: 4,
        ...settings,
      },
      transactionsCount: { buy: 0, sell: 0 },
      position: { side: PositionSide.LONG, qty: 0, price: 0 },
      ...restarted(),
      ...over,
    }
    public ordersDb: any = {
      readData: async () => ({
        status: StatusEnum.ok,
        data: { result: this.swaps },
      }),
    }
    public transactionDb: any = {
      countData: async (q: any) => ({
        status: StatusEnum.ok,
        data: { result: this.rows.filter((r) => r.index === q.index).length },
      }),
      createData: async (doc: any) => {
        if (this.rows.some((r) => r.index === doc.index)) {
          return { status: StatusEnum.notok, reason: 'E11000' }
        }
        this.rows.push(doc)
        return { status: StatusEnum.ok, data: { ...doc, _id: doc.index } }
      },
      readData: async (q: any) => {
        this.reads++
        if (this.readFails) {
          return { status: StatusEnum.notok, reason: 'down' }
        }
        const result = this.rows.filter((r) => matches(r, q))
        const during = this.duringRead
        this.duringRead = undefined
        await during?.()
        return { status: StatusEnum.ok, data: { result } }
      },
    }
    get futures() {
      return !!this.data.settings.futures
    }
    get coinm() {
      return false
    }
    get allOrders() {
      return []
    }
    async getExchangeInfo() {
      return {
        pair: 'KOMAUSDT',
        priceAssetPrecision: 9,
        baseAsset: { minAmount: 0.1, step: 0.00001, name: 'KOMA' },
        quoteAsset: { minAmount: 1, step: 0.000001, name: 'USDT' },
      }
    }
    async generateCurrentGrids() {
      return [{ price: 10, side: OrderSideEnum.buy, qty: 1 }]
    }
    async getLatestPrice() {
      return 11
    }
    async getUserFee() {
      return { maker: this.feeRate, taker: this.feeRate }
    }
    async getUsdRate() {
      return 1
    }
    getOrdersByStatusAndDealId() {
      return []
    }
    shouldProceed() {
      return true
    }
    async cancelAllOrder() {}
    async sellBaseAmount() {
      return 1
    }
    getOrderId(prefix: string) {
      return prefix
    }
    public placed: any = null
    async sendGridToExchange() {
      return this.placed
    }
    updateData(d: any) {
      this.updates.push(d)
    }
    emit(_event: string, d: any) {
      this.emitted.push(d)
    }
    handleWarn(m: string) {
      this.warned.push(m)
    }
    handleErrors(m: string) {
      this.warned.push(m)
    }
    startMethod() {
      return '1'
    }
    updateUserProfitStep() {}
    saveProfitToDb() {}
    limitOrders() {}
    async stop() {}
    updateProgress() {}
    deleteOrder() {}
    async avgPrice() {}
    setStatsTimer() {}
    handleLog() {}
    handleDebug() {}
    endMethod() {}
  }
  return new (TestBot as any)()
}

const order = (
  id: string,
  updateTime: number,
  typeOrder = TypeOrderEnum.regular,
) => ({
  clientOrderId: id,
  orderId: id,
  botId: BOT_ID,
  symbol: 'KOMAUSDT',
  baseAsset: 'KOMA',
  quoteAsset: 'USDT',
  side: OrderSideEnum.sell,
  type: 'LIMIT',
  status: 'FILLED',
  typeOrder,
  price: '11',
  origPrice: '11',
  origQty: '1',
  executedQty: '1',
  cummulativeQuoteQty: '11',
  updateTime,
  transactTime: updateTime,
})

let tick = 0
/** The live stats a running grid stores at the current price. */
const live = async (bot: any) => {
  stats = []
  await bot.updateLiveStats(BOT_ID, ++tick)
  expect(stats, 'one live-stats write').to.have.length(1)
  return stats[0]
}

describe('a restarted spot grid leaves earlier runs out of Unrealized (spec 625)', () => {
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('./helper').default(
      class {
        constructor(..._a: any[]) {}
      } as any,
    )
    monitor.getLatestPrices = async () => [
      { pair: 'KOMAUSDT', price, exchange: ExchangeEnum.binance },
    ]
    ;(botDb as any).updateData = async (_f: any, data: any) => {
      stats.push(data.liveStats)
      return { status: 'OK' }
    }
  })
  after(() => {
    monitor.getLatestPrices = realPrices
    ;(botDb as any).updateData = realUpdate
  })
  beforeEach(() => {
    price = 12
  })

  it('§1.2 Unrealized is the gain on the coins held, Net is Realized plus it', async () => {
    const s = await live(makeBot())
    // Ten coins, bought at 10, now at 12.
    expect(s.unrealizedPnl).to.equal(20)
    expect(s.valueChange).to.equal(65)
    // §5.1 the value and Net % follow Net.
    expect(s.value).to.equal(265)
    expect(s.valueChangePerc).to.equal(32.5)
  })

  it('§2.2 a grid sold out twice, then restarted: Unrealized fits the balances', async () => {
    price = 69
    const swapAt = Date.UTC(2026, 0, 10, 12)
    const before = 1800
    const bot = makeBot(
      {
        baselineAt: undefined,
        initialPrice: 70,
        initialPriceStart: 70,
        initialBalances: { base: 200, quote: 30000 },
        currentBalances: { base: 290, quote: 24000 },
        profit: {
          total: 2056.5,
          totalUsd: 2250,
          freeTotal: 250,
          freeTotalUsd: 275,
        },
      },
      {},
      [
        row('GRID-TP-1', swapAt - 300000, { profitQuote: before - 15 }),
        row('GRID-TP-2', swapAt - 80000, { profitQuote: 15 }),
        startRow('GRID-RO-1', swapAt + 600000, 70),
      ],
    )
    bot.rows[2].profitQuote = 7.5
    bot.rows[2].amountFreeQuoteBuy = 10
    bot.swaps = [{ updateTime: swapAt }]
    const s = await live(bot)
    expect(bot.data.bookedSinceBaseline).to.be.closeTo(6.5, 1e-6)
    // Balances now less the starting ones, less the 6.5 booked since: the fills
    // moved +90 coins and -6,000 of quote.
    const quote = 290 * price + 24000 - (200 * 70 + 30000) - 6.5
    const usd = quote + 2056.5 - 2250
    expect(s.unrealizedPnl).to.be.closeTo(usd, 0.02)
  })

  describe('§4.8 grids without a position result before the baseline are unchanged', () => {
    it('never sold a starting coin: nothing is read or stored', async () => {
      const bot = makeBot(
        { profit: { total: 5, totalUsd: 5, freeTotal: 5, freeTotalUsd: 5 } },
        {},
        [],
      )
      const s = await live(bot)
      expect(s.unrealizedPnl).to.equal(20)
      expect(bot.reads).to.equal(0)
      expect(bot.data).to.not.have.property('bookedSinceBaseline')
    })

    it('starting coins sold since the baseline: read once, not stored', async () => {
      const bot = makeBot(
        {
          currentBalances: { base: 9, quote: 110 },
          profit: { total: 1, totalUsd: 1, freeTotal: 1.5, freeTotalUsd: 1.5 },
        },
        {},
        [startRow('GRID-RO-1', 2000, 10.5)],
      )
      const s = await live(bot)
      await live(bot)
      // 9 * 12 + 110 + freeTotal - 200
      expect(s.valueChange).to.equal(19.5)
      expect(bot.reads).to.equal(1)
      expect(bot.data).to.not.have.property('bookedSinceBaseline')
      expect(bot.updates).to.deep.equal([])
    })

    it('a futures grid reads nothing', async () => {
      const bot = makeBot({}, { futures: true })
      await live(bot)
      expect(bot.reads).to.equal(0)
    })
  })

  describe('§4.3 a new baseline', () => {
    const rebase = (bot: any) =>
      bot.keepBaselineThroughEdit({ base: 10, quote: 100 }, false, true)
    it('starts at 0 when the grid has position results', async () => {
      const bot = makeBot({ bookedSinceBaseline: 7 })
      await rebase(bot)
      expect(bot.data.bookedSinceBaseline).to.equal(0)
      expect(bot.updates[0]).to.deep.equal({
        baselineAt: bot.data.baselineAt,
        bookedSinceBaseline: 0,
      })
      const fresh = makeBot()
      await rebase(fresh)
      expect(fresh.data.bookedSinceBaseline).to.equal(0)
    })

    it('stores nothing on a first start', async () => {
      const bot = makeBot({
        profit: { total: 0, totalUsd: 0, freeTotal: 0, freeTotalUsd: 0 },
      })
      await rebase(bot)
      expect(bot.data).to.not.have.property('bookedSinceBaseline')
      expect(bot.updates).to.deep.equal([{ baselineAt: bot.data.baselineAt }])
    })
  })

  describe('§4.4 later bookings', () => {
    it('a starting-coin sell moves its gain from Unrealized to Realized', async () => {
      const bot = makeBot({ initialPrice: 8, initialPriceStart: 8 })
      const before = await live(bot)
      await bot.createTransaction(order('GRID-RO-1', 2000))
      // Bought at 8, sold at 11, one step of 1.
      expect(bot.data.bookedSinceBaseline).to.be.closeTo(2, 1e-9)
      expect(bot.updates.at(-1).bookedSinceBaseline).to.be.closeTo(2, 1e-9)
      bot.data.currentBalances = { base: 9, quote: 110 }
      const s = await live(bot)
      // The coin was sold at 11 and is now worth 12.
      expect(s.valueChange).to.be.closeTo(before.valueChange - 1, 1e-9)
      expect(s.unrealizedPnl).to.be.closeTo(before.unrealizedPnl - 4, 1e-9)
    })

    it('a grid that never needed the field does not get it from a booking', async () => {
      const bot = makeBot({ initialPrice: 8, initialPriceStart: 8 }, {}, [])
      await bot.createTransaction(order('GRID-RO-1', 2000))
      expect(bot.updates.at(-1)).to.not.have.property('bookedSinceBaseline')
    })

    for (const path of ['stop', 'tpSl'] as const) {
      it(`a close through ${path} counts once, less its fee`, async () => {
        const bot = makeBot({
          bookedSinceBaseline: 0,
          initialBalances: { base: 1, quote: 0 },
          currentBalances: { base: 1, quote: 0 },
        })
        bot.feeRate = 0.01
        const fill = order('GRID-TP-2', 2000, TypeOrderEnum.stop)
        const close = () => {
          if (path === 'stop') return bot.processFilledStop(fill)
          bot.placed = fill
          bot.data.settings.slAction = 'stopAndSell'
          return bot.closeBotByTp(
            BOT_ID,
            { symbol: 'KOMAUSDT', price: 11, time: 0, volume: 0 },
            { value: 'sl', text: 'stop loss' },
            true,
          )
        }
        await close()
        // 11 received for a coin of 10, less 0.11.
        expect(bot.data.profit.total).to.be.closeTo(45.89, 1e-9)
        expect(bot.data.bookedSinceBaseline).to.be.closeTo(0.89, 1e-9)
        expect(bot.updates.at(-1).bookedSinceBaseline).to.be.closeTo(0.89, 1e-9)
        // The other delivery of the same fill is refused.
        await bot.processFilledStop(fill)
        expect(bot.data.bookedSinceBaseline).to.be.closeTo(0.89, 1e-9)
      })
    }
  })

  describe('§4.5 a running grid gets the field from its rows', () => {
    it('stores and sends it, less the fee of a later close', async () => {
      const bot = makeBot(
        { profit: { total: 47, totalUsd: 47, freeTotal: 5, freeTotalUsd: 5 } },
        {},
        [
          row('GRID-TP-1', 500, { profitQuote: 40 }),
          row('GRID-TP-2', 2000, { profitQuote: 2.5, feeQuote: 0.5 }),
        ],
      )
      await live(bot)
      expect(bot.data.bookedSinceBaseline).to.equal(2)
      expect(bot.updates).to.deep.equal([{ bookedSinceBaseline: 2 }])
      expect(bot.emitted).to.deep.equal([{ bookedSinceBaseline: 2 }])
      await live(bot)
      expect(bot.reads).to.equal(1)
    })

    it('a booking that lands during the read is counted once', async () => {
      const bot = makeBot({ initialPrice: 8, initialPriceStart: 8 })
      bot.duringRead = () => bot.createTransaction(order('GRID-RO-1', 2000))
      await live(bot)
      await live(bot)
      expect(bot.data.bookedSinceBaseline).to.be.closeTo(2, 1e-9)
    })

    it('a row that was read before its booking ended is counted once', async () => {
      const bot = makeBot({ initialPrice: 8, initialPriceStart: 8 })
      const insert = bot.transactionDb.createData
      bot.transactionDb.createData = async (doc: any) => {
        const res = await insert(doc)
        await live(bot)
        return res
      }
      await bot.createTransaction(order('GRID-RO-1', 2000))
      expect(bot.data.bookedSinceBaseline).to.be.closeTo(2, 1e-9)
    })

    it('a failed read keeps the old figure and is tried again', async () => {
      const bot = makeBot()
      bot.readFails = true
      expect((await live(bot)).unrealizedPnl).to.equal(-20)
      bot.readFails = false
      expect((await live(bot)).unrealizedPnl).to.equal(20)
    })
  })

  it('§4.7 a restarted grid that closed has nothing unrealized', () => {
    const closed: any = {
      ...restarted({
        currentBalances: { base: 0, quote: 210 },
        profit: { total: 55, totalUsd: 55, freeTotal: 5, freeTotalUsd: 5 },
        bookedSinceBaseline: 10,
      }),
      usdRate: 1,
      lastPrice: 11,
      lastUsdRate: 1,
      settings: { profitCurrency: 'quote', strategy: StrategyEnum.long },
    }
    expect(closedSpotGridValue(closed).valueUsd).to.equal(255)
    // Booked without a separate grid profit: still not mistaken for the close.
    closed.profit = { total: 50, totalUsd: 50, freeTotal: 0, freeTotalUsd: 0 }
    expect(closedSpotGridValue(closed).valueUsd).to.equal(250)
  })
})
