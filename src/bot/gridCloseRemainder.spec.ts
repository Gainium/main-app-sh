process.env.NODE_ENV = 'testing'

/**
 * Spec 624 — a spot grid close books only what is not booked yet.
 *
 * Drives the real `createTransaction`, `processFilledStop`, `closeBotByTp` and
 * `generateInitialBalances` off the mixin over an in-memory transactions
 * collection. No Mongo, Redis or venue.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import {
  BotType,
  ExchangeEnum,
  OrderSideEnum,
  PositionSide,
  StatusEnum,
  StrategyEnum,
  TypeOrderEnum,
} from '../../types'
import { MathHelper } from '../utils/math'
import { createRequire } from 'module'

const BOT_ID = 'spec624'
let Helper: any

/** The few operators the close's queries use. */
const matches = (doc: any, q: any): boolean =>
  Object.entries(q).every(([k, v]: [string, any]) => {
    if (k === '$or') return v.some((s: any) => matches(doc, s))
    if (v instanceof RegExp) return v.test(doc[k] ?? '')
    if (v && typeof v === 'object') {
      return Object.entries(v).every(([op, x]: [string, any]) => {
        if (op === '$gt') return doc[k] > x
        if (op === '$in') return x.includes(doc[k])
        throw new Error(`unsupported ${op}`)
      })
    }
    return doc[k] === v
  })

const makeBot = (
  over: Record<string, any> = {},
  settings: Record<string, any> = {},
) => {
  class TestBot extends Helper {
    public rows: any[] = []
    public swaps: any[] = []
    public ledger: number[] = []
    public fiat: any[] = []
    public warned: string[] = []
    public updates: any[] = []
    public feeRate = 0
    public rate = 1
    public botId = BOT_ID
    public userId = 'user'
    public botType = BotType.grid
    public math = new MathHelper()
    public exchange: any = {}
    public initialGrid: any[] = [
      { price: { buy: 9, sell: 9 } },
      { price: { buy: 10, sell: 10 } },
      { price: { buy: 11, sell: 11 } },
      { price: { buy: 12, sell: 12 } },
    ]
    /** Two coins bought at 8, no quote: a starting value of 16. */
    public data: any = {
      _id: BOT_ID,
      userId: 'user',
      exchange: ExchangeEnum.binance,
      paperContext: true,
      haveStarted: true,
      symbol: { symbol: 'KOMAUSDT', baseAsset: 'KOMA', quoteAsset: 'USDT' },
      settings: {
        name: 'close',
        pair: 'KOMAUSDT',
        futures: false,
        coinm: false,
        strategy: StrategyEnum.long,
        profitCurrency: 'quote',
        newProfit: true,
        topPrice: 12,
        lowPrice: 9,
        levels: 4,
        ...settings,
      },
      transactionsCount: { buy: 0, sell: 0 },
      baselineAt: 1,
      initialPrice: 8,
      initialPriceStart: 8,
      initialBalances: { base: 2, quote: 0 },
      currentBalances: { base: 2, quote: 0 },
      position: { side: PositionSide.LONG, qty: 0, price: 0 },
      profit: { total: 0, totalUsd: 0, freeTotal: 0, freeTotalUsd: 0 },
      ...over,
    }
    public ordersDb: any = {
      readData: async (q: any) => ({
        status: StatusEnum.ok,
        data: { result: q.typeOrder === 'swap' ? this.swaps : [] },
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
      readData: async (q: any) => ({
        status: StatusEnum.ok,
        data: { result: this.rows.filter((r) => matches(r, q)) },
      }),
    }
    get futures() {
      return false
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
    /** The grid row one step below a sell at 11, or above a buy at 10. */
    async generateCurrentGrids() {
      return this.isShort
        ? // A base-profit grid keeps the quote of a level, not its coins.
          [{ price: 11, side: OrderSideEnum.sell, qty: 10 / 11 }]
        : [{ price: 10, side: OrderSideEnum.buy, qty: 1 }]
    }
    async getLatestPrice() {
      return 11
    }
    async getUserFee() {
      return { maker: this.feeRate, taker: this.feeRate }
    }
    async getUsdRate() {
      return this.rate
    }
    getOrdersByStatusAndDealId() {
      return []
    }
    updateUserProfitStep() {}
    saveProfitToDb(usd: number, _time: number, fiat: any) {
      this.ledger.push(usd)
      this.fiat.push(fiat)
    }
    limitOrders() {}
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
    async stop() {}
    updateProgress() {}
    deleteOrder() {}
    updateData(d: any) {
      this.updates.push(d)
    }
    async avgPrice() {}
    emit() {}
    handleLog() {}
    handleDebug() {}
    handleWarn(m: string) {
      this.warned.push(m)
    }
    handleErrors(m: string) {
      this.warned.push(m)
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  return new (TestBot as any)()
}

const order = (
  id: string,
  price: number,
  qty: number,
  updateTime: number,
  over: any = {},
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
  typeOrder: TypeOrderEnum.regular,
  price: `${price}`,
  origPrice: `${price}`,
  origQty: `${qty}`,
  executedQty: `${qty}`,
  cummulativeQuoteQty: `${qty * price}`,
  updateTime,
  transactTime: updateTime,
  ...over,
})

/** A starting-coin sell row: bought at `basis`, sold at `price`, one step 1. */
const startRow = (
  id: string,
  updateTime: number,
  basis: number,
  price = 11,
  over: any = {},
) => ({
  index: id,
  botId: BOT_ID,
  updateTime,
  side: 'SELL',
  idBuy: 'initial price',
  idSell: id,
  priceBuy: basis,
  priceSell: price,
  amountBaseSell: 1,
  amountQuoteSell: price,
  amountFreeBaseBuy: 1,
  amountFreeQuoteBuy: price - 1,
  amountFreeBaseSell: 0,
  amountFreeQuoteSell: 0,
  // The engine fills both units; `profitCurrency` is the one it booked.
  profitBase: (price - basis) / basis,
  profitQuote: price - basis,
  profitCurrency: 'USDT',
  baseAsset: 'KOMA',
  ...over,
})

const closeRow = (id: string, updateTime: number, profitQuote: number) => ({
  index: id,
  botId: BOT_ID,
  updateTime,
  side: 'SELL',
  idBuy: '',
  idSell: id,
  priceBuy: 0,
  priceSell: 11,
  amountFreeBaseBuy: 0,
  amountFreeQuoteBuy: 0,
  profitBase: 0,
  profitQuote,
  profitCurrency: 'USDT',
  baseAsset: 'KOMA',
})

const close = async (
  bot: any,
  path: 'stop' | 'tpSl',
  fill: any,
): Promise<void> => {
  if (path === 'stop') {
    return bot.processFilledStop(fill)
  }
  bot.placed = fill
  bot.data.settings.slAction = 'stopAndSell'
  return bot.closeBotByTp(
    BOT_ID,
    { symbol: 'KOMAUSDT', price: 11, time: 0, volume: 0 },
    { value: 'sl', text: 'stop loss' },
    true,
  )
}

const closing = (id = 'GRID-TP-1', price = 11, qty = 1, t = 100) =>
  order(id, price, qty, t, { type: 'MARKET', typeOrder: TypeOrderEnum.stop })

describe('spot grid close books only the remainder (spec 624)', () => {
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('./helper').default(
      class {
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  for (const path of ['stop', 'tpSl'] as const) {
    describe(`through ${path === 'stop' ? 'processFilledStop' : 'closeBotByTp'}`, () => {
      it('§1.1 a starting-coin sell, then the close: total is what the orders made', async () => {
        const bot = makeBot()
        // Sold at 11 what cost 8: 3 booked, of which 1 is the grid step.
        await bot.createTransaction(order('GRID-RO-1', 11, 1, 50))
        expect(bot.data.profit.total).to.be.closeTo(3, 1e-9)
        expect(bot.data.profit.freeTotal).to.be.closeTo(1, 1e-9)
        bot.data.currentBalances = { base: 1, quote: 10 }
        await close(bot, path, closing())
        // 11 + 11 received for coins that cost 16.
        expect(bot.data.profit.total).to.be.closeTo(6, 1e-9)
        expect(bot.data.profit.totalUsd).to.be.closeTo(6, 1e-9)
        expect(bot.data.profit.freeTotal).to.be.closeTo(1, 1e-9)
        expect(bot.rows[1].profitQuote).to.be.closeTo(3, 1e-9)
        expect(
          bot.ledger.reduce((a: number, b: number) => a + b, 0),
        ).to.be.closeTo(6, 1e-9)
      })

      it('§1.2 starting coins sold at a loss are not counted twice either', async () => {
        const bot = makeBot({
          initialPrice: 15,
          initialPriceStart: 15,
          currentBalances: { base: 1, quote: 10 },
          profit: { total: -4, totalUsd: -4, freeTotal: 1, freeTotalUsd: 1 },
        })
        bot.rows.push(startRow('GRID-RO-1', 50, 15))
        await close(bot, path, closing())
        expect(bot.data.profit.total).to.be.closeTo(22 - 30, 1e-9)
      })

      it('§1.3 a second close on the same baseline books nothing again', async () => {
        const bot = makeBot()
        await bot.createTransaction(order('GRID-RO-1', 11, 1, 50))
        bot.data.currentBalances = { base: 1, quote: 10 }
        await close(bot, path, closing('GRID-TP-1'))
        // The restart in between clears the latch on a booked close.
        bot.stopFilled = false
        bot.data.currentBalances = { base: 1, quote: 10 }
        await close(bot, path, closing('GRID-TP-2', 11, 1, 200))
        expect(bot.data.profit.total).to.be.closeTo(6, 1e-9)
        expect(bot.rows[2].profitQuote).to.be.closeTo(0, 1e-9)
      })

      it('§4.6 row, cumulative, total, USD and ledger agree on the fee', async () => {
        const bot = makeBot({
          currentBalances: { base: 1, quote: 10 },
          profit: { total: 3, totalUsd: 6, freeTotal: 1, freeTotalUsd: 2 },
        })
        bot.feeRate = 0.01
        bot.rate = 2
        bot.rows.push(startRow('GRID-RO-1', 50, 8))
        await close(bot, path, closing())
        const row = bot.rows[1]
        expect(row.feeQuote).to.be.closeTo(0.11, 1e-9)
        expect(row.profitQuote).to.be.closeTo(3, 1e-9)
        expect(bot.data.profit.total).to.be.closeTo(5.89, 1e-9)
        expect(row.cummulativeProfitQuote).to.be.closeTo(5.89, 1e-9)
        expect(bot.data.profit.totalUsd).to.be.closeTo(11.78, 1e-9)
        expect(row.cummulativeProfitUsdt).to.be.closeTo(11.78, 1e-9)
        expect(row.profitUsdt).to.be.closeTo(5.78, 1e-9)
        expect(bot.ledger[0]).to.be.closeTo(5.78, 1e-9)
        expect(bot.fiat[0]).to.deep.include({ asset: 'USDT' })
        expect(bot.fiat[0].amount).to.be.closeTo(2.89, 1e-9)
      })

      it('§2.3 control: without a starting-coin sell the close books its whole result', async () => {
        const bot = makeBot({
          profit: { total: 1, totalUsd: 1, freeTotal: 1, freeTotalUsd: 1 },
        })
        await close(bot, path, closing('GRID-TP-1', 11, 2))
        expect(bot.data.profit.total).to.be.closeTo(1 + 22 - 16, 1e-9)
      })
    })
  }

  it('§4.2 a short in base: the starting-quote buy is not counted twice', async () => {
    // Sold 2 coins at 16 for 32 quote. Bought back 1 step at 10.
    const bot = makeBot(
      {
        initialPrice: 16,
        initialPriceStart: 16,
        initialBalances: { base: 0, quote: 32 },
        currentBalances: { base: 0, quote: 32 },
      },
      { strategy: StrategyEnum.short, profitCurrency: 'base' },
    )
    await bot.createTransaction(
      order('GRID-RO-1', 10, 1, 50, { side: OrderSideEnum.buy }),
    )
    const { total, freeTotal } = bot.data.profit
    expect(total).to.be.greaterThan(freeTotal)
    expect(freeTotal).to.be.closeTo(1 - 10 / 11, 1e-9)
    bot.data.currentBalances = { base: 1, quote: 22 }
    await close(bot, 'stop', {
      ...closing('GRID-TP-1', 10, 2.2, 100),
      side: OrderSideEnum.buy,
    })
    // Lifetime 3.2 - 2 coins, plus the grid step.
    expect(bot.data.profit.total).to.be.closeTo(1.2 + freeTotal, 1e-9)
    expect(bot.data.profit.freeTotal).to.equal(freeTotal)
    expect(bot.rows[1].profitBase).to.be.closeTo(
      1.2 - (total - freeTotal),
      1e-9,
    )
  })

  it('§4.2 a long that books in base has no position part to take off', async () => {
    const bot = makeBot({}, { profitCurrency: 'base' })
    await bot.createTransaction(order('GRID-RO-1', 11, 1, 50))
    const { total, freeTotal } = bot.data.profit
    expect(total).to.be.closeTo(freeTotal, 1e-9)
    bot.data.currentBalances = { base: 1, quote: 10 }
    await close(bot, 'stop', closing())
    expect(bot.data.profit.total).to.be.closeTo(total + 21 / 11 - 2, 1e-9)
  })

  it('§4.2 a sell of carried coins is not counted twice', async () => {
    const bot = makeBot({
      carriedInventory: { qty: 2, price: 9, at: 10 },
      baselineScale: 1.2,
      initialBalances: { base: 2.4, quote: 0 },
    })
    await bot.createTransaction(order('GRID-RO-1', 11, 1, 50))
    expect(bot.rows[0].idBuy).to.equal('carried inventory')
    bot.data.currentBalances = { base: 1, quote: 10 }
    await close(bot, 'stop', closing())
    expect(bot.data.profit.total).to.be.closeTo(21 - 19.2 + 1, 1e-9)
  })

  it('§4.2 rows booked in the other profit unit are converted at their price', async () => {
    // The bot's figures were switched to base after the sell booked in quote.
    const bot = makeBot(
      {
        currentBalances: { base: 1, quote: 10 },
        profit: {
          total: 3 / 11,
          totalUsd: 3,
          freeTotal: 1 / 11,
          freeTotalUsd: 1,
        },
      },
      { profitCurrency: 'base' },
    )
    bot.rows.push(startRow('GRID-RO-1', 50, 8))
    await close(bot, 'stop', closing())
    expect(bot.rows[1].profitBase).to.be.closeTo(21 / 11 - 2 - 2 / 11, 1e-9)
  })

  describe('§4.3 the baseline time', () => {
    it('a start that sets a new baseline stores it; the earlier result stays', async () => {
      const bot = makeBot({
        profit: { total: 6, totalUsd: 6, freeTotal: 1, freeTotalUsd: 1 },
      })
      bot.rows.push(startRow('GRID-RO-1', 50, 8), closeRow('GRID-TP-1', 100, 3))
      const before = Date.now()
      await bot.generateInitialBalances(10)
      expect(bot.data.baselineAt).to.be.at.least(before)
      expect(bot.updates.some((u: any) => u.baselineAt === bot.data.baselineAt))
        .to.be.true
      bot.data.initialPrice = 10
      bot.data.initialBalances = { base: 2, quote: 0 }
      bot.data.currentBalances = { base: 2, quote: 0 }
      await close(
        bot,
        'stop',
        closing('GRID-TP-2', 11, 2, bot.data.baselineAt + 5),
      )
      expect(bot.data.profit.total).to.be.closeTo(6 + 2, 1e-9)
    })

    it('a restart or a typed initial price keeps it', async () => {
      const bot = makeBot({ baselineAt: 77 })
      await bot.generateInitialBalances(10, undefined, true)
      expect(bot.data.baselineAt).to.equal(77)
      await bot.generateInitialBalances(10, undefined, true, true)
      expect(bot.data.baselineAt).to.equal(77)
    })
  })

  describe('§4.4 a bot started before the fix', () => {
    const legacy = (over: any = {}) =>
      makeBot({
        baselineAt: undefined,
        initialPrice: 10,
        initialPriceStart: 10,
        currentBalances: { base: 2, quote: 0 },
        profit: { total: 6, totalUsd: 6, freeTotal: 1, freeTotalUsd: 1 },
        ...over,
      })
    // Baseline 2 coins at 10; both sold at 11: +2 on top of what earlier runs made.
    const last = () => closing('GRID-TP-2', 11, 2, 300)

    it('keeps results from before the last start swap', async () => {
      const bot = legacy()
      bot.rows.push(
        startRow('GRID-RO-1', 50, 10),
        closeRow('GRID-TP-1', 100, 3),
      )
      bot.swaps = [{ updateTime: 150 }, { updateTime: 5 }]
      await close(bot, 'stop', last())
      expect(bot.data.profit.total).to.be.closeTo(8, 1e-9)
    })

    it('keeps results booked against another start price', async () => {
      const bot = legacy()
      bot.rows.push(startRow('GRID-RO-1', 50, 8))
      await close(bot, 'stop', last())
      expect(bot.data.profit.total).to.be.closeTo(8, 1e-9)
    })

    it('counts every row when nothing shows a later baseline', async () => {
      const bot = legacy({
        currentBalances: { base: 1, quote: 10 },
        profit: { total: 1, totalUsd: 1, freeTotal: 1, freeTotalUsd: 1 },
      })
      bot.rows.push(
        startRow('GRID-RO-1', 50, 10),
        closeRow('GRID-TP-1', 100, 1),
      )
      bot.swaps = [{ updateTime: 5 }]
      await close(bot, 'stop', closing('GRID-TP-2', 11, 1, 300))
      // Lifetime 21 - 20; the earlier close already booked that 1.
      expect(bot.rows[2].profitQuote).to.be.closeTo(0, 1e-9)
    })

    it('an edited bot keeps the baseline from before the edit', async () => {
      const bot = legacy({
        baselineScale: 1.1,
        carriedInventory: { qty: 1, price: 9, at: 200 },
        currentBalances: { base: 1, quote: 10 },
      })
      bot.rows.push(
        startRow('GRID-RO-1', 50, 8),
        startRow('GRID-RO-2', 220, 9, 11, { idBuy: 'carried inventory' }),
      )
      bot.swaps = [{ updateTime: 5 }, { updateTime: 250 }]
      await close(bot, 'stop', closing('GRID-TP-2', 11, 1, 300))
      // Lifetime 1, less position parts 2 and 1.
      expect(bot.rows[2].profitQuote).to.be.closeTo(-2, 1e-9)
    })
  })

  describe('§4.5 the rows cannot be read', () => {
    const start = (profit: any) => {
      const bot = makeBot({ currentBalances: { base: 1, quote: 10 }, profit })
      bot.transactionDb.readData = async () => ({
        status: StatusEnum.notok,
        reason: 'timeout',
      })
      return bot
    }

    it('books against total minus grid step and warns', async () => {
      const bot = start({
        total: 3,
        totalUsd: 3,
        freeTotal: 1,
        freeTotalUsd: 1,
      })
      await close(bot, 'stop', closing())
      expect(bot.data.profit.total).to.be.closeTo(6, 1e-9)
      expect(bot.warned.join()).to.contain('timeout')
    })

    it('a grid step of exactly 0 is a real 0; a missing one is the total', async () => {
      const zero = start({ total: 2, totalUsd: 2, freeTotal: 0 })
      await close(zero, 'stop', closing())
      expect(zero.data.profit.total).to.be.closeTo(5, 1e-9)
      const missing = start({ total: 2, totalUsd: 2 })
      await close(missing, 'stop', closing())
      expect(missing.data.profit.total).to.be.closeTo(7, 1e-9)
    })
  })
})
