process.env.NODE_ENV = 'testing'

/**
 * A grid order the venue cancelled after a partial fill is booked, but never
 * becomes the price the grid is rebuilt around.
 * Spec: `specs/445.promoted-cancel-never-anchors-grid.md`.
 *
 * Shape: a SELL level part-filled months ago and later cancelled by the user
 * on the venue's own UI. `getOrder` reports it FILLED (the CANCELED-with-fills
 * promotion). After a restart it was the only "fill" the reconcile pass found,
 * so the grid was rebuilt around its stale price: the working sell ladder was
 * cancelled and buy limits went out far above the market.
 *
 * Fixture ids are synthetic — this file is public.
 * No network / DB. Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import MainBot from './main'
import { newestAnchorFill } from './gridAnchorFill'
import { ExchangeEnum, StatusEnum } from '../../types'

const STALE_ID = 'GRID-RO-TEST0000000000000000000445'
const REAL_ID = 'GRID-RO-TEST0000000000000000000446'

function venueAnswer(over: Record<string, unknown> = {}) {
  return {
    symbol: 'TKNUSD',
    orderId: '445',
    clientOrderId: STALE_ID,
    price: '1232',
    origPrice: '1232',
    origQty: '0.011',
    executedQty: '0.009',
    cummulativeQuoteQty: '11.088',
    status: 'CANCELED',
    side: 'SELL',
    type: 'LIMIT',
    updateTime: 1790000000000,
    ...over,
  }
}

function mainBot(answer: Record<string, unknown>) {
  const b: any = Object.create((MainBot as any).prototype)
  b.data = { exchange: ExchangeEnum.binanceUS, exchangeUUID: '', paperContext: false }
  b.orders = new Map()
  b.canceledMap = new Map()
  b.unknownOrderInFlight = new Map()
  b.promotedCancelIds = new Set()
  b.exchange = {
    returnBad: () => (e: Error) => ({ status: StatusEnum.notok, reason: e.message, data: null }),
    async getOrder() {
      return { status: StatusEnum.ok, reason: null, data: { ...answer } }
    },
  }
  b.venueOrderId = (id: string) => id
  b.startMethod = () => 1
  b.endMethod = () => undefined
  b.handleLog = () => undefined
  b.handleDebug = () => undefined
  b.handleWarn = () => undefined
  b.handleErrors = () => undefined
  b.convertOrderExecutedQty = async (o: any) => o.executedQty
  b.convertOrderQuoteQty = async (_s: string, q: string) => q
  return b
}

describe('a promoted cancel never anchors the grid (spec 445)', () => {
  describe('§3.1 getOrder remembers the promotion', () => {
    it('a CANCELED answer with fills is reported FILLED and marked promoted', async () => {
      const b = mainBot(venueAnswer())
      const res = await b.getOrder(STALE_ID, 'TKNUSD', false)
      expect(res.data.status).to.equal('FILLED')
      expect(b.isPromotedCancel({ clientOrderId: STALE_ID })).to.equal(true)
    })

    it('a genuine FILLED answer is not marked', async () => {
      const b = mainBot(
        venueAnswer({ clientOrderId: REAL_ID, status: 'FILLED', executedQty: '0.011' }),
      )
      const res = await b.getOrder(REAL_ID, 'TKNUSD', false)
      expect(res.data.status).to.equal('FILLED')
      expect(b.isPromotedCancel({ clientOrderId: REAL_ID })).to.equal(false)
    })

    it('a CANCELED answer with nothing executed stays CANCELED and unmarked', async () => {
      const b = mainBot(venueAnswer({ executedQty: '0' }))
      const res = await b.getOrder(STALE_ID, 'TKNUSD', false)
      expect(res.data.status).to.equal('CANCELED')
      expect(b.isPromotedCancel({ clientOrderId: STALE_ID })).to.equal(false)
    })
  })

  describe('§3.2 the reconcile pass picks its anchor among real fills only', () => {
    const fills = [
      { clientOrderId: REAL_ID, updateTime: 1000 },
      { clientOrderId: STALE_ID, updateTime: 2000 },
    ]

    it('skips a newer promoted cancel and anchors on the newest real fill', () => {
      const pick = newestAnchorFill(fills, (o) => o.clientOrderId === STALE_ID)
      expect(pick?.clientOrderId).to.equal(REAL_ID)
    })

    it('has no anchor when the only fill is a promoted cancel', () => {
      const pick = newestAnchorFill([fills[1]], (o) => o.clientOrderId === STALE_ID)
      expect(pick).to.equal(undefined)
    })

    it('still picks the newest when nothing is promoted, without reordering the input', () => {
      const input = [...fills]
      const pick = newestAnchorFill(input, () => false)
      expect(pick?.clientOrderId).to.equal(STALE_ID)
      expect(input.map((o) => o.clientOrderId)).to.deep.equal([REAL_ID, STALE_ID])
    })
  })

  describe('§3.3 processFilledOrder books a promoted cancel without rebuilding the grid', () => {
    let Helper: any
    before(function () {
      this.timeout(180000)
      Helper = createRequire(__filename)('./helper').default(
        class {
          constructor(..._a: any[]) {}
        } as any,
      )
    })

    function gridBot(promoted: Set<string>) {
      const calls = { booked: [] as string[], positioned: [] as string[], limit: [] as any[] }
      class TestBot extends Helper {
        public data: any = { settings: {} }
      }
      const b: any = new (TestBot as any)()
      b.botId = 'bot-test-445'
      b.setToRedis = () => undefined
      b.removeFromRedis = () => undefined
      b.lastOrder = { price: 0, time: 0, side: 'BUY' }
      b.loadingComplete = true
      b.ordersInProgress = new Set()
      b.shouldProceed = () => true
      b.startMethod = () => 1
      b.endMethod = () => undefined
      b.handleLog = () => undefined
      b.handleDebug = () => undefined
      b.processFeeBalance = async () => undefined
      b.createTransaction = (o: any) => {
        calls.booked.push(o.clientOrderId)
        return Promise.resolve()
      }
      b.calculatePosition = async (o: any) => {
        calls.positioned.push(o.clientOrderId)
      }
      b.refreshTpSlEntry = () => undefined
      b.limitOrders = (...args: any[]) => {
        calls.limit.push(args)
      }
      b.isPromotedCancel = (o: any) => promoted.has(o.clientOrderId)
      b.isLastOrder = (MainBot as any).prototype.isLastOrder
      return { b, calls }
    }

    const order = (id: string) =>
      ({ ...venueAnswer({ clientOrderId: id, status: 'FILLED' }), typeOrder: 'regular', botId: 'bot-test-445' }) as any

    it('a promoted cancel is booked, but no limitOrders and lastFilled unchanged', async () => {
      const { b, calls } = gridBot(new Set([STALE_ID]))
      await b.processFilledOrder(order(STALE_ID), 1790000000000, false)
      expect(calls.booked).to.deep.equal([STALE_ID])
      expect(calls.positioned).to.deep.equal([STALE_ID])
      expect(calls.limit).to.have.length(0)
      expect(b.lastFilled ?? null).to.equal(null)
      expect(b.lastOrder.price).to.equal(0)
    })

    it('a real fill still re-anchors the grid on its price', async () => {
      const { b, calls } = gridBot(new Set())
      const o = order(REAL_ID)
      await b.processFilledOrder(o, 1790000000000, false)
      expect(calls.booked).to.deep.equal([REAL_ID])
      expect(calls.limit).to.have.length(1)
      expect(calls.limit[0][2]).to.equal(1232)
      expect(b.lastFilled).to.equal(o)
    })
  })
})
