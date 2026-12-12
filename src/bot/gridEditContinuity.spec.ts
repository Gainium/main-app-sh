process.env.NODE_ENV = 'testing'

/**
 * Spec 421 — a grid settings edit keeps the bot's P&L baseline and the cost of
 * the coins it holds.
 *
 * The pure math (`gridEditContinuity.ts`) is tested directly. The wiring is
 * driven over the REAL grid helper (`createTransaction`,
 * `generateInitialBalances`, `reloadBot`) with a fake base class, the harness
 * shape of `gridTransactionProfitRace.spec.ts`. No Mongo, Redis or venue.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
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
import {
  baselineScale,
  consumeCarried,
  continuityTarget,
  excludeFoldedEntries,
  foldCarriedInventory,
  geometryChanged,
  valueOf,
} from './gridEditContinuity'

const BOT_ID = '6aad003076fb82dc7f706cae'
const USER_ID = '64c33715e3ee8daa34f19dbc'

let Helper: any

describe('grid edit keeps baseline and cost basis (spec 421)', () => {
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('./helper').default(
      class {
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  describe('§2.1 baseline continuity — math', () => {
    // Old grid: started with 100 quote at 10; price fell to 9 and the grid now
    // holds 5 base + 45 quote = 90 → P&L −10. The edit widens the grid so it
    // implies 10 base + 110 quote at 9 (= 200): 110 of new money came in.
    const input = {
      initialBalances: { base: 0, quote: 100 },
      initialPrice: 10,
      currentBefore: { base: 5, quote: 45 },
      currentAfter: { base: 10, quote: 110 },
      price: 9,
      profitBase: false,
    }

    it('the target moves the baseline by exactly the money the edit moved', () => {
      expect(continuityTarget(input)).to.be.closeTo(210, 1e-9)
    })

    it('the P&L at the edit price is unchanged', () => {
      const target = continuityTarget(input) as number
      const before =
        valueOf(input.currentBefore, 9, false) -
        valueOf(input.initialBalances, 10, false)
      const after = valueOf(input.currentAfter, 9, false) - target
      expect(after).to.be.closeTo(before, 1e-9)
    })

    it('base-profit bots keep continuity in base units', () => {
      const target = continuityTarget({
        ...input,
        profitBase: true,
      }) as number
      const before =
        valueOf(input.currentBefore, 9, true) -
        valueOf(input.initialBalances, 10, true)
      const after = valueOf(input.currentAfter, 9, true) - target
      expect(after).to.be.closeTo(before, 1e-9)
    })

    it('the scale keeps the geometry shape and hits the target', () => {
      const geometry = { base: 4, quote: 60 } // 100 at 10
      const k = baselineScale(geometry, 10, 210, false) as number
      expect(k).to.be.closeTo(2.1, 1e-12)
    })

    it('refuses a non-positive target or geometry (keeps the old behaviour)', () => {
      expect(baselineScale({ base: 1, quote: 1 }, 10, -5, false)).to.equal(null)
      expect(baselineScale({ base: 0, quote: 0 }, 10, 5, false)).to.equal(null)
      expect(baselineScale({ base: 1, quote: 1 }, 0, 5, false)).to.equal(null)
      expect(continuityTarget({ ...input, price: 0 })).to.equal(null)
    })

    it('only level-changing settings count as a geometry change', () => {
      const s = { topPrice: 20, lowPrice: 10, levels: 10, tpPerc: 5 }
      expect(geometryChanged(s, { ...s, tpPerc: 8 })).to.equal(false)
      expect(geometryChanged(s, { ...s, topPrice: 25 })).to.equal(true)
      expect(geometryChanged(s, { ...s, levels: '12' })).to.equal(true)
      expect(geometryChanged(s, { ...s, levels: '10' })).to.equal(false)
    })
  })

  describe('§2.2 carried cost — math', () => {
    it('long: unpaired buys + previous carry + start inventory, qty-weighted', () => {
      const pool = foldCarriedInventory({
        isShort: false,
        heldBefore: 4,
        heldAfter: 4,
        entries: [
          { qty: 1, price: 12 },
          { qty: 1, price: 11 },
        ],
        previous: { qty: 1, price: 14, at: 1 },
        initialPriceStart: 15,
        price: 9,
        at: 2,
      })
      // 1@14 + 1@12 + 1@11 + rest 1@15 = 52 / 4
      expect(pool).to.deep.equal({ qty: 4, price: 13, at: 2 })
    })

    it('long: base the new grid holds beyond the old enters at the edit price', () => {
      const pool = foldCarriedInventory({
        isShort: false,
        heldBefore: 2,
        heldAfter: 4,
        entries: [{ qty: 2, price: 12 }],
        initialPriceStart: 15,
        price: 9,
        at: 2,
      }) as any
      expect(pool.qty).to.equal(4)
      expect(pool.price).to.be.closeTo((2 * 12 + 2 * 9) / 4, 1e-12)
    })

    it('long: base the new grid no longer holds leaves at the average', () => {
      const pool = foldCarriedInventory({
        isShort: false,
        heldBefore: 4,
        heldAfter: 1,
        entries: [{ qty: 4, price: 12 }],
        price: 9,
        at: 2,
      })
      expect(pool).to.deep.equal({ qty: 1, price: 12, at: 2 })
    })

    it('short: units are quote and the price is the average sell price', () => {
      const pool = foldCarriedInventory({
        isShort: true,
        heldBefore: 22 + 26,
        heldAfter: 48,
        entries: [
          { qty: 2, price: 11 },
          { qty: 2, price: 13 },
        ],
        price: 9,
        at: 2,
      }) as any
      expect(pool.qty).to.be.closeTo(48, 1e-12)
      expect(pool.price).to.be.closeTo(48 / 4, 1e-12)
    })

    it('nothing held after the edit carries nothing', () => {
      expect(
        foldCarriedInventory({
          isShort: false,
          heldBefore: 3,
          heldAfter: 0,
          entries: [],
          price: 9,
          at: 2,
        }),
      ).to.equal(null)
    })

    it('consumption: long by base qty, short by quote, cleared at zero', () => {
      const long = consumeCarried({ qty: 2, price: 12, at: 1 }, false, 1, 11)
      expect(long).to.deep.equal({
        price: 12,
        left: { qty: 1, price: 12, at: 1 },
      })
      expect(
        consumeCarried({ qty: 1, price: 12, at: 1 }, false, 1, 11).left,
      ).to.equal(null)
      const short = consumeCarried({ qty: 30, price: 12, at: 1 }, true, 2, 10)
      expect(short.left?.qty).to.be.closeTo(10, 1e-12)
    })

    it('folded entry-side fills are never pairing candidates again', () => {
      const filled = [
        { side: 'BUY', updateTime: 5, clientOrderId: 'a' },
        { side: 'BUY', updateTime: 15, clientOrderId: 'b' },
        { side: 'SELL', updateTime: 5, clientOrderId: 'c' },
      ]
      const kept = excludeFoldedEntries(
        filled as any,
        { qty: 1, price: 1, at: 10 },
        false,
      ).map((o: any) => o.clientOrderId)
      expect(kept).to.deep.equal(['b', 'c'])
      expect(excludeFoldedEntries(filled as any, null, false)).to.have.length(3)
    })
  })

  // ---------------------------------------------------------------------
  // Wiring over the real helper
  // ---------------------------------------------------------------------

  const makeBot = (over: Record<string, any> = {}) => {
    const transactions: any[] = []
    class TestBot extends Helper {
      public transactions = transactions
      public updates: any[] = []
      public botId = BOT_ID
      public userId = USER_ID
      public botType = BotType.grid
      public math = new MathHelper()
      public data: any = {
        _id: BOT_ID,
        userId: USER_ID,
        exchange: ExchangeEnum.binance,
        paperContext: true,
        haveStarted: true,
        symbol: { symbol: 'KOMAUSDT', baseAsset: 'KOMA', quoteAsset: 'USDT' },
        settings: {
          name: 'edit',
          pair: 'KOMAUSDT',
          futures: false,
          coinm: false,
          strategy: StrategyEnum.long,
          profitCurrency: 'quote',
          newProfit: true,
          topPrice: 12,
          lowPrice: 9,
          levels: 4,
        },
        transactionsCount: { buy: 0, sell: 0 },
        initialPrice: 10,
        initialPriceStart: 15,
        initialBalances: { base: 0, quote: 100 },
        currentBalances: { base: 5, quote: 45 },
        position: { side: PositionSide.LONG, qty: 0, price: 0 },
        profit: { total: 0, totalUsd: 0, freeTotal: 0, freeTotalUsd: 0 },
        ...over,
      }
      public initialGrid: any[] = [
        { price: { buy: 9, sell: 10 } },
        { price: { buy: 10, sell: 11 } },
        { price: { buy: 11, sell: 12 } },
      ]
      public exchange: any = {}
      public filled: any[] = []
      public deleted: string[] = []
      public geometry: Record<number, { base: number; quote: number }> = {}
      public latest = 9
      public ordersDb: any = {
        readData: async () => ({
          status: StatusEnum.ok,
          data: { result: [] },
        }),
      }
      public transactionDb: any = {
        countData: async () => ({
          status: StatusEnum.ok,
          data: { result: 0 },
        }),
        createData: async (doc: any) => {
          transactions.push(doc)
          return {
            status: StatusEnum.ok,
            data: { ...doc, _id: `t${transactions.length}`, updateTime: 0 },
          }
        },
      }
      get futures() {
        return false
      }
      get coinm() {
        return false
      }
      async getExchangeInfo() {
        return {
          pair: 'KOMAUSDT',
          priceAssetPrecision: 9,
          baseAsset: { minAmount: 0.1, step: 0.00001, name: 'KOMA' },
          quoteAsset: { minAmount: 1, step: 0.000001, name: 'USDT' },
        }
      }
      /**
       * At a price in `geometry`: the levels as one sell (base) and one buy
       * (quote) row. Otherwise the grid row one step below the sell at 11.
       */
      async generateCurrentGrids(price: number) {
        const g = this.geometry[price]
        if (g) {
          return [
            { price: price * 1.1, side: OrderSideEnum.sell, qty: g.base },
            { price: 1, side: OrderSideEnum.buy, qty: g.quote },
          ]
        }
        return [{ price: 10, side: OrderSideEnum.buy, qty: 1 }]
      }
      async getLatestPrice() {
        return this.latest
      }
      async getUserFee() {
        return { maker: 0, taker: 0 }
      }
      async getUsdRate() {
        return 1
      }
      getOrdersByStatusAndDealId(q: any) {
        return q?.status === 'FILLED' ? this.filled : []
      }
      updateUserProfitStep() {}
      saveProfitToDb() {}
      limitOrders() {}
      shouldProceed() {
        return true
      }
      updateProgress() {}
      deleteOrder(id: string) {
        this.deleted.push(id)
        this.filled = this.filled.filter((o: any) => o.clientOrderId !== id)
      }
      updateData(data: any) {
        this.updates.push(data)
      }
      async avgPrice() {}
      emit() {}
      handleLog() {}
      handleDebug() {}
      handleWarn() {}
      handleErrors() {}
      startMethod() {
        return '1'
      }
      endMethod() {}
    }
    return new (TestBot as any)()
  }

  const fill = (
    id: string,
    side: OrderSideEnum,
    price: number,
    qty = 1,
    updateTime = Date.UTC(2026, 11, 12, 12),
  ) => ({
    clientOrderId: id,
    orderId: id,
    botId: BOT_ID,
    symbol: 'KOMAUSDT',
    baseAsset: 'KOMA',
    quoteAsset: 'USDT',
    side,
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
  })

  describe('§2.2 wiring — an unpaired sell books against the carried cost', () => {
    it('below the start price: books the loss instead of nothing', async () => {
      const bot = makeBot({ carriedInventory: { qty: 2, price: 12, at: 1 } })
      await bot.createTransaction(fill('GRID-RO-s1', OrderSideEnum.sell, 11))
      expect(bot.transactions).to.have.length(1)
      expect(bot.transactions[0].profitQuote).to.be.closeTo(-1, 1e-9)
      expect(bot.transactions[0].idBuy).to.equal('carried inventory')
      expect(bot.data.carriedInventory).to.deep.equal({
        qty: 1,
        price: 12,
        at: 1,
      })
    })

    it('above the start price: books against the carried cost, not the start price', async () => {
      const bot = makeBot({
        initialPriceStart: 10,
        carriedInventory: { qty: 1, price: 12, at: 1 },
      })
      await bot.createTransaction(fill('GRID-RO-s2', OrderSideEnum.sell, 11))
      expect(bot.transactions[0].profitQuote).to.be.closeTo(-1, 1e-9)
      expect(bot.data.carriedInventory).to.equal(null)
      const persisted = bot.updates.find((u: any) => 'carriedInventory' in u)
      expect(persisted.carriedInventory).to.equal(null)
    })

    it('without a carry the start-price booking is unchanged', async () => {
      const bot = makeBot({ initialPriceStart: 10 })
      await bot.createTransaction(fill('GRID-RO-s3', OrderSideEnum.sell, 11))
      expect(bot.transactions[0].profitQuote).to.be.closeTo(1, 1e-9)
      expect(bot.transactions[0].idBuy).to.equal('initial price')
    })

    it('short base-profit grid: an unpaired buy books against the carried sell price', async () => {
      const bot = makeBot({
        carriedInventory: { qty: 24, price: 12, at: 1 },
        initialPriceStart: 8,
      })
      bot.data.settings = {
        ...bot.data.settings,
        strategy: StrategyEnum.short,
        profitCurrency: 'base',
      }
      await bot.createTransaction(fill('GRID-RO-b7', OrderSideEnum.buy, 10))
      expect(bot.transactions).to.have.length(1)
      expect(bot.transactions[0].idSell).to.equal('carried inventory')
      // 1 base bought back at 10 with quote sold at 12: 1 − 10/12 base kept.
      expect(bot.transactions[0].profitBase).to.be.closeTo(1 - 10 / 12, 1e-9)
      expect(bot.data.carriedInventory.qty).to.be.closeTo(14, 1e-9)
    })

    it('base-profit long grids keep the adjacent-level booking (no carry used)', async () => {
      const bot = makeBot({ carriedInventory: { qty: 2, price: 12, at: 1 } })
      bot.data.settings = { ...bot.data.settings, profitCurrency: 'base' }
      await bot.createTransaction(fill('GRID-RO-s8', OrderSideEnum.sell, 11))
      expect(bot.data.carriedInventory.qty).to.equal(2)
    })

    it('a sell that pairs with a real buy is booked against that buy', async () => {
      const bot = makeBot({ carriedInventory: { qty: 2, price: 12, at: 1 } })
      bot.filled = [
        {
          // The sell at 11 pairs with the buy one row below (`prices[i-1].buy`).
          ...fill('GRID-RO-b1', OrderSideEnum.buy, 9, 1, 5),
          origPrice: '9',
        },
      ]
      await bot.createTransaction(fill('GRID-RO-s4', OrderSideEnum.sell, 11))
      expect(bot.transactions[0].profitQuote).to.be.closeTo(2, 1e-9)
      expect(bot.data.carriedInventory.qty).to.equal(2)
    })
  })

  describe('§2.1 wiring — the reload keeps the baseline', () => {
    const editBot = () => {
      const bot = makeBot()
      // Old grid at 10 implied 100 quote; the new settings imply 4 base + 60
      // quote at 10 (= 100) and 10 base + 110 quote at the edit price 9.
      bot.geometry = {
        10: { base: 4, quote: 60 },
        9: { base: 10, quote: 110 },
      }
      bot.restart = false
      bot.restartProcess = false
      bot.reloadTimer = null
      bot.start = async () => undefined
      return bot
    }

    it('a level-changing edit scales the new baseline to keep the P&L', async () => {
      const bot = editBot()
      await bot.reloadBot(BOT_ID, undefined, undefined, undefined, false, true)
      bot.data.settings = { ...bot.data.settings, topPrice: 14 }
      await bot.generateInitialBalances(10, undefined, true)
      // target 210 = 100 + (10*9+110) − (5*9+45); geometry 100 at 10 → k 2.1
      expect(bot.data.baselineScale).to.be.closeTo(2.1, 1e-12)
      expect(bot.data.initialBalances.base).to.be.closeTo(8.4, 1e-9)
      expect(bot.data.initialBalances.quote).to.be.closeTo(126, 1e-9)
    })

    it('a later service restart re-applies the stored scale', async () => {
      const bot = editBot()
      bot.data.baselineScale = 2.1
      await bot.generateInitialBalances(10, undefined, true)
      expect(bot.data.initialBalances.quote).to.be.closeTo(126, 1e-9)
    })

    it('an edit that does not change the levels leaves the baseline alone', async () => {
      const bot = editBot()
      await bot.reloadBot(BOT_ID, undefined, undefined, undefined, false, true)
      bot.data.settings = { ...bot.data.settings, tpPerc: 3 }
      await bot.generateInitialBalances(10, undefined, true)
      expect(bot.data.baselineScale ?? 1).to.equal(1)
      expect(bot.data.initialBalances).to.deep.equal({ base: 4, quote: 60 })
    })

    it('a user-typed initial price re-bases (scale back to 1)', async () => {
      const bot = editBot()
      await bot.reloadBot(BOT_ID, undefined, undefined, undefined, false, false)
      bot.data.settings = { ...bot.data.settings, topPrice: 14 }
      await bot.generateInitialBalances(10, undefined, true)
      expect(bot.data.baselineScale ?? 1).to.equal(1)
      expect(bot.data.initialBalances).to.deep.equal({ base: 4, quote: 60 })
    })

    it('the edit folds unpaired buys into the carried inventory', async () => {
      const bot = editBot()
      bot.filled = [
        fill('GRID-RO-b1', OrderSideEnum.buy, 11, 2, 5),
        fill('GRID-RO-s9', OrderSideEnum.sell, 12, 1, 5),
      ]
      await bot.reloadBot(BOT_ID, undefined, undefined, undefined, false, true)
      bot.data.settings = { ...bot.data.settings, topPrice: 14 }
      await bot.generateInitialBalances(10, undefined, true)
      const pool = bot.data.carriedInventory
      // held 5 before: 2@11 + rest 3@15 = 67/5 = 13.4; new grid holds 10:
      // 5 more at 9 → (67 + 45) / 10 = 11.2
      expect(pool.qty).to.be.closeTo(10, 1e-9)
      expect(pool.price).to.be.closeTo(11.2, 1e-9)
      expect(bot.deleted).to.deep.equal(['GRID-RO-b1'])
    })

    it('the start inventory is costed at the start price from before the edit', async () => {
      const bot = editBot()
      await bot.reloadBot(BOT_ID, undefined, undefined, undefined, false, true)
      bot.data.settings = { ...bot.data.settings, topPrice: 14 }
      // A buy-type edit's swap re-sets the start price before the baseline.
      bot.data.initialPriceStart = 9
      await bot.generateInitialBalances(10, undefined, true)
      // held 5 @15 (the old start price); 5 more at 9 → (75 + 45) / 10
      expect(bot.data.carriedInventory.price).to.be.closeTo(12, 1e-9)
    })

    it('a user re-base wins over a pending edit snapshot', async () => {
      const bot = editBot()
      bot.data.baselineScale = 2
      await bot.reloadBot(BOT_ID, undefined, undefined, undefined, false, true)
      bot.data.settings = { ...bot.data.settings, topPrice: 14 }
      await bot.generateInitialBalances(10, undefined, true, true)
      expect(bot.data.baselineScale).to.equal(1)
      expect(bot.data.initialBalances).to.deep.equal({ base: 4, quote: 60 })
    })

    it('a grid that has not started arms nothing', async () => {
      const bot = editBot()
      bot.data.haveStarted = false
      await bot.reloadBot(BOT_ID, undefined, undefined, undefined, false, true)
      bot.data.settings = { ...bot.data.settings, topPrice: 14 }
      await bot.generateInitialBalances(10, undefined, true)
      expect(bot.data.baselineScale ?? 1).to.equal(1)
      expect(bot.data.carriedInventory ?? null).to.equal(null)
    })
  })
})
