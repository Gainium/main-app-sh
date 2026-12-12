process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec
 * `420.a-cancelled-partial-fill-is-never-booked-into-the-grid-position`.
 *
 * A futures grid level the venue cancelled after executing part of it moved
 * the venue position by the executed part, but the grid booked only FILLED
 * orders, live and on the restart rebuild. The fixture is the reported NEAR
 * bot: a LONG grid of 67-unit levels whose order rows net 1742 FILLED, plus
 * one SELL of 67 cancelled after executing 64. The venue holds 1678.
 *
 * With the books one level too high, the bot keeps one close more resting
 * than the position; the venue cancels the excess and the put-back places it
 * again, forever. The second half covers the guard that refuses that put-back.
 *
 * The mixin is driven with a fake base class, borrowing the real
 * `calculateAbstractPosition` from `MainBot`, as in
 * `gridPositionDoubleBook.spec.ts`. No Mongo, Redis or venue is needed.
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
  OrderSideEnum,
  PositionSide,
  TypeOrderEnum,
} from '../../types'
import { MathHelper } from '../utils/math'
import MainBot from './main'
import {
  isPositionFill,
  positionRebuildSlice,
  reduceLevelOverCovers,
} from './gridPositionFills'

/** What the order rows booked: BUY FILLED 6499 − SELL FILLED 4757. */
const BOOKED_QTY = 1742
/** What the venue holds: 1742 − the 64 the cancelled SELL executed. */
const VENUE_QTY = 1678
const LEVEL_QTY = 67

const canceledPartial = (over: Record<string, unknown> = {}): any => ({
  clientOrderId: 'GRID-RO-pOsg1y91HJbQmwAh0HTiFLtU903',
  symbol: 'NEARUSDT',
  side: 'SELL',
  status: 'CANCELED',
  typeOrder: TypeOrderEnum.regular,
  price: '2.7',
  origPrice: '2.7',
  origQty: `${LEVEL_QTY}`,
  executedQty: '64',
  updateTime: 1796993753768,
  ...over,
})

const filled = (
  id: string,
  side: 'BUY' | 'SELL',
  qty: number,
  updateTime: number,
): any => ({
  clientOrderId: id,
  symbol: 'NEARUSDT',
  side,
  status: 'FILLED',
  typeOrder: TypeOrderEnum.regular,
  price: '2.5',
  origQty: `${qty}`,
  executedQty: `${qty}`,
  updateTime,
})

/** Order rows that net 1742 FILLED: BUY 6499, SELL 4757. */
const FILLED_ROWS = [
  filled('GRID-RO-buy-a', 'BUY', 6499, 1796000000000),
  filled('GRID-RO-sell-a', 'SELL', 4757, 1796500000000),
]

let Helper: any

const makeBot = (
  positionQty = BOOKED_QTY,
  strategy: FuturesStrategyEnum = FuturesStrategyEnum.long,
) => {
  class TestBot extends (Helper as any) {
    public botId = '6b1a5303a4759c14a557d70c'
    public math = new MathHelper()
    public loadingComplete = true
    public runAfterLoadingQueue: (() => Promise<void>)[] = []
    public resting: any[] = []
    public logs: string[] = []
    public data: any = {
      _id: '6b1a5303a4759c14a557d70c',
      exchange: ExchangeEnum.bitgetUsdm,
      symbol: { symbol: 'NEARUSDT', baseAsset: 'NEAR', quoteAsset: 'USDT' },
      settings: {
        pair: 'NEARUSDT',
        futures: true,
        coinm: false,
        futuresStrategy: strategy,
        marginType: BotMarginTypeEnum.cross,
        leverage: 1,
        profitCurrency: 'quote',
      },
      position: { side: PositionSide.LONG, qty: positionQty, price: 2.5683 },
      positionHistory: [],
      profit: { total: 0, totalUsd: 0 },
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
    async baseAssetPrecision() {
      return 0
    }
    getOrdersByStatusAndDealId() {
      return this.resting
    }
    updateData() {}
    emit() {}
    handleLog(m: string) {
      this.logs.push(m)
    }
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

const restingSells = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    clientOrderId: `GRID-RO-rest-${i}`,
    side: 'SELL',
    status: 'NEW',
    typeOrder: TypeOrderEnum.regular,
    origQty: `${LEVEL_QTY}`,
    executedQty: '0',
  }))

const settle = () => new Promise((r) => setTimeout(r, 20))

describe('a cancelled partial fill booked into the grid position (spec 420)', () => {
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('./helper').default(
      class {
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  describe('§4.1 live: the venue cancel of a partly filled level', () => {
    it('is registered as the grid onCanceled callback', () => {
      const bot = makeBot()
      expect(bot.cbFunctions.onCanceled).to.be.a('function')
    })

    it('books the 64 executed, taking the books from 1742 to the venue 1678', async () => {
      const bot = makeBot()
      await bot.cbFunctions.onCanceled(canceledPartial(), 0, false)
      await settle()
      expect(bot.data.position.side).to.equal(PositionSide.LONG)
      expect(bot.data.position.qty).to.be.closeTo(VENUE_QTY, 1e-9)
    })

    it('is a no-op when the same cancel is delivered again', async () => {
      const bot = makeBot()
      await bot.processCanceledOrder(canceledPartial(), 0, false)
      await settle()
      await bot.processCanceledOrder(canceledPartial(), 0, false)
      await settle()
      expect(bot.data.position.qty).to.be.closeTo(VENUE_QTY, 1e-9)
    })

    it('is a no-op when the bot already booked its own cancel as a fill', async () => {
      // `cancelOrderOnExchange` promotes a cancelled partial to FILLED and
      // books it through `handleUnknownOrder`; the stream cancel follows.
      const bot = makeBot()
      await bot.calculatePosition({ ...canceledPartial(), status: 'FILLED' })
      await bot.processCanceledOrder(canceledPartial(), 0, false)
      await settle()
      expect(bot.data.position.qty).to.be.closeTo(VENUE_QTY, 1e-9)
    })

    it('leaves the position alone when nothing executed', async () => {
      const bot = makeBot()
      await bot.processCanceledOrder(
        canceledPartial({ executedQty: '0' }),
        0,
        false,
      )
      await settle()
      expect(bot.data.position.qty).to.equal(BOOKED_QTY)
    })

    it('leaves a cancelled stop to the close path (spec 273)', async () => {
      const bot = makeBot()
      await bot.processCanceledOrder(
        canceledPartial({ typeOrder: TypeOrderEnum.stop }),
        0,
        false,
      )
      await settle()
      expect(bot.data.position.qty).to.equal(BOOKED_QTY)
    })

    it('waits for loading to finish before booking', async () => {
      const bot = makeBot()
      bot.loadingComplete = false
      await bot.processCanceledOrder(canceledPartial(), 0, false)
      await settle()
      expect(bot.data.position.qty).to.equal(BOOKED_QTY)
      bot.loadingComplete = true
      for (const q of bot.runAfterLoadingQueue) await q()
      expect(bot.data.position.qty).to.be.closeTo(VENUE_QTY, 1e-9)
    })
  })

  describe('§4.2 restart: the rebuild counts a cancelled partial', () => {
    it('classifies rows', () => {
      expect(isPositionFill(canceledPartial())).to.equal(true)
      expect(isPositionFill({ ...canceledPartial(), status: 'EXPIRED' })).to.equal(true)
      expect(isPositionFill(canceledPartial({ executedQty: '0' }))).to.equal(false)
      expect(isPositionFill(canceledPartial({ executedQty: '0.0' }))).to.equal(false)
      expect(isPositionFill(canceledPartial({ status: 'NEW' }))).to.equal(false)
      expect(isPositionFill(FILLED_ROWS[0])).to.equal(true)
    })

    it('FILLED rows alone rebuild the wrong 1742', async () => {
      const bot = makeBot(0)
      const slice = positionRebuildSlice(FILLED_ROWS, 0, undefined, TypeOrderEnum.stab)
      const pos = await bot.calculatePositionForOrders(slice)
      expect(pos.qty).to.be.closeTo(BOOKED_QTY, 1e-9)
    })

    it('with the cancelled partial the rebuild reaches the venue 1678', async () => {
      const bot = makeBot(0)
      const slice = positionRebuildSlice(
        [...FILLED_ROWS, canceledPartial(), canceledPartial({ clientOrderId: 'x', executedQty: '0' })],
        0,
        undefined,
        TypeOrderEnum.stab,
      )
      const pos = await bot.calculatePositionForOrders(slice)
      expect(pos.side).to.equal(PositionSide.LONG)
      expect(pos.qty).to.be.closeTo(VENUE_QTY, 1e-9)
    })

    it('respects the lastTP / lastPositionChange window', () => {
      const slice = positionRebuildSlice(
        [...FILLED_ROWS, canceledPartial()],
        1796993753768,
        undefined,
        TypeOrderEnum.stab,
      )
      expect(slice).to.have.length(0)
    })

    it('reads the cancelled partials by botId', async () => {
      const bot = makeBot()
      let query: any
      bot.ordersDb = {
        readData: async (q: any) => {
          query = q
          return {
            status: 'OK',
            data: {
              result: [canceledPartial(), canceledPartial({ clientOrderId: 'y', executedQty: '0.000' })],
            },
          }
        },
      }
      const rows = await bot.readCanceledPartials()
      expect(query.botId).to.equal(bot.botId)
      expect(rows.map((r: any) => r.clientOrderId)).to.deep.equal([
        'GRID-RO-pOsg1y91HJbQmwAh0HTiFLtU903',
      ])
    })
  })

  describe('§4.3 put-back never pushes resting closes over the position', () => {
    it('pure: 25 resting closes of 67 + one more exceed 1678', () => {
      const r = reduceLevelOverCovers({
        levelQty: LEVEL_QTY,
        resting: restingSells(25),
        positionQty: VENUE_QTY,
      })
      expect(r.restingQty).to.equal(1675)
      expect(r.over).to.equal(true)
    })

    it('pure: a close that fits is placed', () => {
      expect(
        reduceLevelOverCovers({
          levelQty: LEVEL_QTY,
          resting: restingSells(24),
          positionQty: VENUE_QTY,
        }).over,
      ).to.equal(false)
    })

    it('pure: the unexecuted part of a partly filled close counts', () => {
      const resting = [{ origQty: '67', executedQty: '60' }]
      expect(
        reduceLevelOverCovers({ levelQty: 67, resting, positionQty: 74 }).over,
      ).to.equal(false)
      expect(
        reduceLevelOverCovers({ levelQty: 67, resting, positionQty: 73 }).over,
      ).to.equal(true)
    })

    it('with the old books (1742) the 26th close slips through', () => {
      const bot = makeBot(BOOKED_QTY)
      bot.resting = restingSells(25)
      expect(
        bot.closeLevelOverCovers({ side: OrderSideEnum.sell, price: 2.8, qty: LEVEL_QTY }),
      ).to.equal(null)
    })

    it('with the venue books (1678) the 26th close is refused', () => {
      const bot = makeBot(VENUE_QTY)
      bot.resting = restingSells(25)
      expect(
        bot.closeLevelOverCovers({ side: OrderSideEnum.sell, price: 2.8, qty: LEVEL_QTY }),
      ).to.match(/would exceed the position 1678/)
    })

    it('never refuses an opening level', () => {
      const bot = makeBot(VENUE_QTY)
      bot.resting = restingSells(40)
      expect(
        bot.closeLevelOverCovers({ side: OrderSideEnum.buy, price: 2.4, qty: LEVEL_QTY }),
      ).to.equal(null)
    })

    it('never refuses on a neutral grid (no reduce-only orders)', () => {
      const bot = makeBot(VENUE_QTY, FuturesStrategyEnum.neutral)
      bot.resting = restingSells(40)
      expect(
        bot.closeLevelOverCovers({ side: OrderSideEnum.sell, price: 2.8, qty: LEVEL_QTY }),
      ).to.equal(null)
    })

    it('a SHORT grid guards its BUY closes against a SHORT position', () => {
      const bot = makeBot(VENUE_QTY, FuturesStrategyEnum.short)
      bot.data.position.side = PositionSide.SHORT
      bot.resting = restingSells(25).map((o) => ({ ...o, side: 'BUY' }))
      expect(
        bot.closeLevelOverCovers({ side: OrderSideEnum.buy, price: 2.4, qty: LEVEL_QTY }),
      ).to.match(/would exceed/)
      expect(
        bot.closeLevelOverCovers({ side: OrderSideEnum.sell, price: 2.8, qty: LEVEL_QTY }),
      ).to.equal(null)
    })

    it('refuses every close when the position is on the other side', () => {
      const bot = makeBot(VENUE_QTY)
      bot.data.position.side = PositionSide.SHORT
      expect(
        bot.closeLevelOverCovers({ side: OrderSideEnum.sell, price: 2.8, qty: LEVEL_QTY }),
      ).to.match(/would exceed the position 0/)
    })
  })
})
