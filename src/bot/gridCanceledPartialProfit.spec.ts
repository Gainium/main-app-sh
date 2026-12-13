process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec
 * `425.a-cancelled-partial-fill-books-its-profit-and-transaction`.
 *
 * Spec 420 books the executed part of a futures grid level the venue
 * cancelled into the position only. The leg also realized profit and paid a
 * fee, and a FILLED level of the same size writes a transaction for both. The
 * fixture is the reported NEAR bot: a LONG grid whose 67 SELL at 2.6741
 * executed 64 and was then cancelled by the venue.
 *
 * The mixin is driven with a fake base class, borrowing the real
 * `calculateAbstractPosition` from `MainBot`, as in
 * `gridCanceledPartialPosition.spec.ts`; the ledger is an in-memory fake of
 * `transactionDb` with the same `index` lookup. No Mongo, Redis or venue.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import {
  BotMarginTypeEnum,
  ExchangeEnum,
  FuturesStrategyEnum,
  PositionSide,
  StatusEnum,
  TypeOrderEnum,
} from '../../types'
import { MathHelper } from '../utils/math'
import MainBot from './main'

const BOOKED_QTY = 1742
const VENUE_QTY = 1678
const ENTRY = 2.5683
const PRICE = 2.6741
const MAKER = 0.0002

const canceledPartial = (over: Record<string, unknown> = {}): any => ({
  clientOrderId: 'GRID-RO-pOsg1y91HJbQmwAh0HTiFLtU903',
  botId: '6b1a5303a4759c14a557d70c',
  symbol: 'NEARUSDT',
  side: 'SELL',
  status: 'CANCELED',
  typeOrder: TypeOrderEnum.regular,
  price: `${PRICE}`,
  origPrice: `${PRICE}`,
  origQty: '67',
  executedQty: '64',
  updateTime: 1796993753768,
  ...over,
})

let Helper: any

const makeBot = () => {
  class TestBot extends (Helper as any) {
    public botId = '6b1a5303a4759c14a557d70c'
    public userId = 'u'
    public math = new MathHelper()
    public loadingComplete = true
    public runAfterLoadingQueue: (() => Promise<void>)[] = []
    public orderQueue: unknown[] = []
    public ledger: any[] = []
    public initialGrid = [{ price: { buy: 2.5, sell: 2.7 } }]
    public exchange = {}
    public tpSlRefreshes: unknown[] = []
    public transactionDb = {
      countData: async (q: { index: string }) => ({
        status: StatusEnum.ok,
        data: { result: this.ledger.filter((t) => t.index === q.index).length },
      }),
      createData: async (t: any) => {
        await new Promise((r) => setTimeout(r, 1))
        const row = { ...t, _id: `${this.ledger.length}` }
        this.ledger.push(row)
        return { status: StatusEnum.ok, data: row }
      },
    }
    public data: any = {
      _id: '6b1a5303a4759c14a557d70c',
      exchange: ExchangeEnum.bitgetUsdm,
      symbol: { symbol: 'NEARUSDT', baseAsset: 'NEAR', quoteAsset: 'USDT' },
      settings: {
        pair: 'NEARUSDT',
        futures: true,
        coinm: false,
        futuresStrategy: FuturesStrategyEnum.long,
        marginType: BotMarginTypeEnum.cross,
        leverage: 1,
        profitCurrency: 'quote',
        topPrice: 3,
      },
      position: { side: PositionSide.LONG, qty: BOOKED_QTY, price: ENTRY },
      positionHistory: [],
      profit: { total: 0, totalUsd: 0 },
      transactionsCount: { buy: 0, sell: 0 },
    }
    get futures() {
      return true
    }
    get coinm() {
      return false
    }
    get isBitget() {
      return true
    }
    calculateAbstractPosition = MainBot.prototype.calculateAbstractPosition
    async getExchangeInfo() {
      return {
        pair: 'NEARUSDT',
        priceAssetPrecision: 4,
        baseAsset: { minAmount: 1, step: 1, name: 'NEAR' },
        quoteAsset: { minAmount: 1, step: 0.0001, name: 'USDT' },
      }
    }
    async getUserFee() {
      return { maker: MAKER, taker: MAKER }
    }
    async getUsdRate() {
      return 1
    }
    async generateCurrentGrids() {
      return []
    }
    async baseAssetPrecision() {
      return 0
    }
    getOrdersByStatusAndDealId() {
      return []
    }
    refreshTpSlEntry(fill?: unknown) {
      this.tpSlRefreshes.push(fill)
      return Promise.resolve()
    }
    updateUserProfitStep() {}
    saveProfitToDb() {}
    deleteOrder() {}
    updateData() {}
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

const settle = () => new Promise((r) => setTimeout(r, 30))

describe('a cancelled partial fill books its profit and transaction (spec 425)', () => {
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('./helper').default(
      class {
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  describe('§4.1 the executed part is booked as a fill of executedQty', () => {
    it('writes one transaction for the 64 at 2.6741, with its profit and fee', async () => {
      const bot = makeBot()
      await bot.cbFunctions.onCanceled(canceledPartial(), 0, false)
      await settle()
      expect(bot.ledger).to.have.length(1)
      const t = bot.ledger[0]
      expect(t.index).to.equal('GRID-RO-pOsg1y91HJbQmwAh0HTiFLtU903')
      expect(t.idSell).to.equal('GRID-RO-pOsg1y91HJbQmwAh0HTiFLtU903')
      expect(t.priceSell).to.equal(PRICE)
      expect(t.amountBaseSell).to.equal(64)
      expect(t.amountQuoteSell).to.be.closeTo(64 * PRICE, 1e-9)
      expect(t.priceBuy).to.equal(ENTRY)
      expect(t.amountBaseBuy).to.equal(64)
      expect(t.profitQuote).to.be.closeTo(64 * (PRICE - ENTRY), 1e-9)
      expect(t.feeQuote).to.be.closeTo(64 * PRICE * MAKER, 1e-12)
      expect(bot.data.profit.total).to.be.closeTo(
        64 * (PRICE - ENTRY) - 64 * PRICE * MAKER,
        1e-9,
      )
      expect(bot.data.transactionsCount.sell).to.equal(1)
    })

    it('moves the position as before (1742 → 1678)', async () => {
      const bot = makeBot()
      await bot.processCanceledOrder(canceledPartial(), 0, false)
      await settle()
      expect(bot.data.position.qty).to.be.closeTo(VENUE_QTY, 1e-9)
    })

    it('refreshes the TP/SL entry after the leg is in the ledger', async () => {
      const bot = makeBot()
      await bot.processCanceledOrder(canceledPartial(), 0, false)
      await settle()
      expect(bot.tpSlRefreshes).to.have.length(1)
      expect(bot.tpSlRefreshes[0]).to.include({
        clientOrderId: 'GRID-RO-pOsg1y91HJbQmwAh0HTiFLtU903',
      })
    })

    it('waits for loading to finish before booking', async () => {
      const bot = makeBot()
      bot.loadingComplete = false
      await bot.processCanceledOrder(canceledPartial(), 0, false)
      await settle()
      expect(bot.ledger).to.have.length(0)
      bot.loadingComplete = true
      for (const q of bot.runAfterLoadingQueue) await q()
      await settle()
      expect(bot.ledger).to.have.length(1)
    })

    it('books nothing when nothing executed', async () => {
      const bot = makeBot()
      await bot.processCanceledOrder(
        canceledPartial({ executedQty: '0' }),
        0,
        false,
      )
      await settle()
      expect(bot.ledger).to.have.length(0)
      expect(bot.data.profit.total).to.equal(0)
    })
  })

  describe('§4.2 once', () => {
    it('a re-delivered cancel writes no second row', async () => {
      const bot = makeBot()
      await bot.processCanceledOrder(canceledPartial(), 0, false)
      await settle()
      await bot.processCanceledOrder(canceledPartial(), 0, false)
      await settle()
      expect(bot.ledger).to.have.length(1)
      expect(bot.data.position.qty).to.be.closeTo(VENUE_QTY, 1e-9)
    })

    it('the reconciliation finding the same cancel writes no second row', async () => {
      const bot = makeBot()
      await bot.processCanceledOrder(canceledPartial(), 0, false)
      await settle()
      await bot.bookPartialFill(canceledPartial())
      await settle()
      expect(bot.ledger).to.have.length(1)
      expect(bot.data.position.qty).to.be.closeTo(VENUE_QTY, 1e-9)
    })

    it('a cancel of a partial already booked as FILLED writes no second row', async () => {
      const bot = makeBot()
      const asFilled = { ...canceledPartial(), status: 'FILLED' }
      await bot.createTransaction(asFilled)
      await bot.calculatePosition(asFilled)
      await bot.processCanceledOrder(canceledPartial(), 0, false)
      await settle()
      expect(bot.ledger).to.have.length(1)
      expect(bot.data.position.qty).to.be.closeTo(VENUE_QTY, 1e-9)
    })
  })
})
