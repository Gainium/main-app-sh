process.env.NODE_ENV = 'testing'

/**
 * Spec 627 — a spot grid whose settings edit reset its starting balances before
 * the baseline time was stored: one figure for Unrealized and for the close, and
 * the correction of that figure through the worker.
 *
 * Drives the real `calculateGridLiveStats`, `updateLiveStats`,
 * `spotCloseRemainder`, `processFilledStop`, `createTransaction`,
 * `keepBaselineThroughEdit` and `correctBookedSinceBaseline`; prices and the
 * database are in memory.
 * Run: npx mocha -r ts-node/register src/bot/gridLegacyBookedSince.spec.ts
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
import { bookedFromHoldings } from './gridCloseRemainder'
import { botDb } from '../db/dbInit'

const BOT_ID = 'spec627'
const CORRECTION = 'correction-1'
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
/** A coin of a pool that cost `basis`, sold at 12: one of the gain is the step. */
const poolRow = (
  index: string,
  updateTime: number,
  idBuy: string,
  basis: number,
  qty = 1,
) =>
  row(index, updateTime, {
    idBuy,
    priceBuy: basis,
    priceSell: 12,
    amountBaseSell: qty,
    amountQuoteSell: 12 * qty,
    amountFreeBaseBuy: qty,
    amountFreeQuoteBuy: 11 * qty,
    profitQuote: (12 - basis) * qty,
  })

/**
 * Started at 5 (swap at 500). Ten starting coins sold at 12: 60 of position
 * result. An edit then reset the starting balances to 10 coins at 10 and 100,
 * without storing when. A later one kept that baseline and carried 12 coins at
 * 14; two of those were sold at 12, less 3 each.
 */
const SWAP = 500
const history = () => [
  poolRow('GRID-RO-1', 600, 'initial price', 5, 10),
  poolRow('GRID-RO-2', 3000, 'carried inventory', 14),
  poolRow('GRID-RO-3', 3100, 'carried inventory', 14),
]
/** What the rows since the swap give: 60 - 6. The coins held support 0. */
const WRONG = 54
const legacy = (over: any = {}) => ({
  initialPrice: 10,
  initialPriceStart: 10,
  initialBalances: { base: 10, quote: 100 },
  currentBalances: { base: 10, quote: 60 },
  carriedInventory: { qty: 10, price: 14, at: 2500 },
  bookedSinceBaseline: WRONG,
  profit: { total: 59, totalUsd: 59, freeTotal: 5, freeTotalUsd: 5 },
  ...over,
})

const makeBot = (
  over: Record<string, any> = {},
  settings: Record<string, any> = {},
  rows: any[] = history(),
) => {
  class TestBot extends Helper {
    public rows: any[] = [...rows]
    public swaps: any[] = [{ updateTime: SWAP }]
    public recentFills = 0
    public filled: any[] = []
    public redis: any[] = []
    public persistFails = false
    public loadingComplete = true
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
        name: 'legacy',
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
      ...legacy(),
      ...over,
    }
    public ordersDb: any = {
      countData: async () => ({
        status: StatusEnum.ok,
        data: { result: this.recentFills },
      }),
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
      return [{ price: 11, side: OrderSideEnum.buy, qty: 1 }]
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
      return this.filled
    }
    async setToRedis(key: string, d: any) {
      if (this.persistFails) throw new Error('redis down')
      this.redis.push([key, structuredClone(d)])
    }
    shouldProceed() {
      return true
    }
    async cancelAllOrder() {}
    getOrderId(prefix: string) {
      return prefix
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
    deleteOrder(id: string) {
      this.filled = this.filled.filter((o) => o.clientOrderId !== id)
    }
    async avgPrice() {}
    setStatsTimer() {}
    handleLog() {}
    handleDebug() {}
    endMethod() {}
  }
  return new (TestBot as any)()
}

const order = (id: string, updateTime: number, over: any = {}) => ({
  clientOrderId: id,
  orderId: id,
  botId: BOT_ID,
  symbol: 'KOMAUSDT',
  baseAsset: 'KOMA',
  quoteAsset: 'USDT',
  side: OrderSideEnum.sell,
  type: 'LIMIT',
  status: 'FILLED',
  typeOrder: TypeOrderEnum.regular,
  price: '12',
  origPrice: '12',
  origQty: '1',
  executedQty: '1',
  cummulativeQuoteQty: '12',
  updateTime,
  transactTime: updateTime,
  ...over,
})

let tick = 0
/** The live stats a running grid stores at the current price. */
const live = async (bot: any) => {
  stats = []
  await bot.updateLiveStats(BOT_ID, ++tick)
  expect(stats, 'one live-stats write').to.have.length(1)
  return stats[0]
}
const buy = (id: string, qty: number, price: number) =>
  order(id, 4000, {
    side: OrderSideEnum.buy,
    price: `${price}`,
    origQty: `${qty}`,
    executedQty: `${qty}`,
  })
const close = (bot: any, at = 12) =>
  bot.spotCloseRemainder({ ...bot.data.currentBalances }, at)
const correct = (bot: any, expected = WRONG, opts: any = {}, id = CORRECTION) =>
  bot.correctBookedSinceBaseline(BOT_ID, expected, id, opts)

describe('a spot grid with a baseline older than its stored time (spec 627)', () => {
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

  describe('§1 after the correction', () => {
    it('Unrealized matches what the coins cost', async () => {
      const bot = makeBot()
      expect((await live(bot)).unrealizedPnl).to.be.closeTo(-74, 1e-9)
      expect(await correct(bot)).to.deep.equal({
        status: 'applied',
        before: WRONG,
        after: 0,
      })
      // Ten coins that cost 14, now at 12.
      expect((await live(bot)).unrealizedPnl).to.be.closeTo(-20, 1e-9)
    })

    it('a close books the same result', async () => {
      const bot = makeBot()
      await correct(bot)
      const { unrealizedPnl } = await live(bot)
      expect(await close(bot)).to.be.closeTo(unrealizedPnl, 1e-9)
    })

    it('a stop order books it, less its fee', async () => {
      const bot = makeBot()
      await correct(bot)
      bot.feeRate = 0.01
      await bot.processFilledStop(
        order('GRID-TP-1', 5000, {
          typeOrder: TypeOrderEnum.stop,
          origQty: '10',
          executedQty: '10',
          cummulativeQuoteQty: '120',
        }),
      )
      expect(bot.data.profit.total).to.be.closeTo(59 - 20 - 1.2, 1e-9)
      expect(bot.rows.at(-1)).to.include({ profitQuote: -20, feeQuote: 1.2 })
      expect(bot.data.bookedSinceBaseline).to.be.closeTo(-21.2, 1e-9)
    })

    it('a carried sell moves its result from Unrealized to Realized', async () => {
      const bot = makeBot()
      await correct(bot)
      const before = await live(bot)
      await bot.createTransaction(order('GRID-RO-4', 5000))
      // Cost 14, sold at 12, one step of 1.
      expect(bot.data.bookedSinceBaseline).to.be.closeTo(-3, 1e-9)
      bot.data.currentBalances = { base: 9, quote: 71 }
      const s = await live(bot)
      expect(s.unrealizedPnl).to.be.closeTo(-18, 1e-9)
      expect(s.valueChange).to.be.closeTo(before.valueChange, 1e-9)
      expect(await close(bot)).to.be.closeTo(-18, 1e-9)
    })

    it('an edit that keeps the baseline keeps the figure', async () => {
      const bot = makeBot()
      await correct(bot)
      const before = await live(bot)
      bot.getLatestPrice = async () => 12
      // The new levels imply 5 coins more, bought at 12.
      bot.impliedBalances = async () => ({
        balances: { base: 15, quote: 30 },
      })
      bot.data.settings.newProfit = true
      bot.editContinuity = {
        settings: { ...bot.data.settings, levels: 8 },
        initialBalances: bot.data.initialBalances,
        initialPrice: 10,
        initialPriceStart: 10,
        currentBalances: bot.data.currentBalances,
        profitBase: false,
        carried: bot.data.carriedInventory,
      }
      bot.data.initialBalances = await bot.keepBaselineThroughEdit(
        { base: 15, quote: 60 },
        false,
        false,
      )
      bot.data.currentBalances = { base: 15, quote: 30 }
      expect(bot.data).to.not.have.property('baselineAt')
      expect(bot.data.bookedSinceBaseline).to.equal(0)
      const after = await live(bot)
      expect(after.unrealizedPnl).to.be.closeTo(before.unrealizedPnl, 1e-6)
      expect(await close(bot)).to.be.closeTo(-20, 1e-6)
    })
  })

  describe('§4.2 the close uses the stored figure', () => {
    it('without a stored baseline time', async () => {
      expect(await close(makeBot({ bookedSinceBaseline: 7 }))).to.be.closeTo(
        -27,
        1e-9,
      )
    })

    it('an earlier close in the same run: its fee counts as before', async () => {
      const rows = [
        ...history(),
        row('GRID-TP-1', 3200, { profitQuote: 8, feeQuote: 2 }),
      ]
      // The stored figure is less the fee, the rows hold it apart.
      const byRows = await close(
        makeBot({ bookedSinceBaseline: undefined }, {}, rows),
      )
      const kept = await close(
        makeBot({ bookedSinceBaseline: WRONG + 6 }, {}, rows),
      )
      expect(kept).to.be.closeTo(byRows, 1e-9)
    })

    it('also when the rows cannot be read', async () => {
      const bot = makeBot({ bookedSinceBaseline: 0 })
      bot.readFails = true
      expect(await close(bot)).to.be.closeTo(-20, 1e-9)
    })

    it('a grid with a baseline time still closes from its rows', async () => {
      const over = { baselineAt: 2000, bookedSinceBaseline: 1000 }
      expect(await close(makeBot(over))).to.be.closeTo(-14, 1e-9)
    })

    it('a grid without the figure still closes from its rows', async () => {
      const bot = makeBot({ bookedSinceBaseline: undefined })
      expect(await close(bot)).to.be.closeTo(-20 - WRONG, 1e-9)
    })
  })

  describe('§4.3 the correction', () => {
    it('changes only the figure, and stores it everywhere', async () => {
      const bot = makeBot()
      const was = structuredClone(bot.data)
      await correct(bot)
      const update = { bookedSinceBaseline: 0, profitCorrections: [CORRECTION] }
      expect(bot.data).to.deep.equal({ ...was, ...update })
      expect(bot.updates).to.deep.equal([update])
      expect(bot.redis).to.deep.equal([['botData', bot.data]])
      expect(bot.emitted).to.deep.equal([{ bookedSinceBaseline: 0 }])
    })

    it('runs once per id', async () => {
      const bot = makeBot()
      await correct(bot)
      expect((await correct(bot, 0)).status).to.equal('duplicate')
      expect(bot.updates).to.have.length(1)
    })

    it('a dry run writes nothing', async () => {
      const bot = makeBot()
      const was = structuredClone(bot.data)
      expect(await correct(bot, WRONG, { dryRun: true })).to.deep.equal({
        status: 'dry-run',
        before: WRONG,
        after: 0,
      })
      expect(bot.data).to.deep.equal(was)
      expect(bot.updates).to.have.length(0)
    })

    it('counts open grid buys at their own price', async () => {
      const bot = makeBot({ currentBalances: { base: 12, quote: 38 } })
      bot.filled = [
        buy('GRID-RO-8', 2, 11),
        order('GRID-RO-9', 4000),
        { ...buy('GRID-ST-1', 5, 11), typeOrder: TypeOrderEnum.swap },
      ]
      expect((await correct(bot)).after).to.be.closeTo(0, 1e-9)
    })

    it('can be taken back under its own id', async () => {
      const bot = makeBot()
      await correct(bot)
      const undo = await correct(bot, 0, { to: WRONG }, `${CORRECTION}-undo`)
      expect(undo.status).to.equal('applied')
      expect(bot.data.bookedSinceBaseline).to.equal(WRONG)
    })

    it('a failed store after the change reports it as applied', async () => {
      const bot = makeBot()
      bot.persistFails = true
      const r = await correct(bot)
      expect(r.status).to.equal('applied')
      expect(r.reason).to.equal('redis down')
    })

    const refusals: [string, (bot: any) => void, RegExp][] = [
      ['another stored value', (b) => (b.data.bookedSinceBaseline = 53), /53/],
      ['a new baseline', (b) => (b.data.baselineAt = 9), /baseline/],
      ['a recent fill', (b) => (b.recentFills = 1), /fill/],
      [
        'more coins than were carried or bought',
        (b) => (b.data.currentBalances.base = 11),
        /not explained/,
      ],
      [
        'no carried coins',
        (b) => (b.data.carriedInventory = null),
        /explained/,
      ],
      [
        'orders that cannot be read',
        (b) =>
          (b.ordersDb.countData = async () => ({
            status: StatusEnum.notok,
            reason: 'down',
          })),
        /down/,
      ],
      ['a grid still loading', (b) => (b.loadingComplete = false), /loaded/],
      ['futures', (b) => (b.data.settings.futures = true), /spot/],
      [
        'profit in base',
        (b) => (b.data.settings.profitCurrency = 'base'),
        /quote/,
      ],
      [
        'a short grid',
        (b) => (b.data.settings.strategy = StrategyEnum.short),
        /long/,
      ],
    ]
    for (const [name, change, reason] of refusals) {
      it(`refuses ${name}`, async () => {
        const bot = makeBot()
        change(bot)
        const was = structuredClone(bot.data)
        const r = await correct(bot)
        expect(r.status).to.equal('refused')
        expect(r.reason).to.match(reason)
        expect(bot.data).to.deep.equal(was)
        expect(bot.updates).to.have.length(0)
      })
    }

    it('needs a start price', () => {
      const { initialBalances, currentBalances, carriedInventory } = legacy()
      expect(
        bookedFromHoldings({
          initialBalances,
          currentBalances,
          carriedInventory,
          initialPrice: 0,
          entries: [],
        }),
      ).to.equal(null)
    })
  })
})
