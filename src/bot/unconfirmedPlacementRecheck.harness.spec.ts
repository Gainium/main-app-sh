process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec
 * `319.an-unconfirmed-placement-is-held-at-no-exchange-id-forever`.
 *
 * A placement whose response is lost is asked about by client order id. On
 * Hyperliquid the answer `unknownOid` means both "no such order" and "not
 * propagated yet", so for an order handed over seconds ago the lookup ladder
 * runs out of attempts and holds the row at `NEW` / `'-1'` rather than write
 * it off (an order the venue does have must never be deleted). Nothing asked
 * again: the grid level had no order on the book until a later reconcile, and
 * the placement path logged that the order "DID reach" the venue.
 *
 * Drives the REAL `sendOrderToExchange` ambiguous branch and the REAL
 * `recheckUnconfirmedPlacement` of MainBot, and the REAL venue-cancel re-place
 * queue (spec 247). Venue, DB and placement are stubbed on the instance.
 *
 * Fixture ids are synthetic — this file is public.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before, after } from 'mocha'
import { expect } from 'chai'
import MainBot from './main'
import RedisClient from '../db/redis'
import { ExchangeEnum, StatusEnum, TypeOrderEnum } from '../../types'

const CLIENT_ID = 'GRID-RO-000000000000000000000319'
const VENUE_ID = '319000000001'
const SYMBOL = 'BTC-USDC'
const PLACED_AT = Date.now() - 10 * 60 * 1000
const MIN = 60 * 1000

const held = (over: Record<string, unknown> = {}) =>
  ({
    symbol: SYMBOL,
    orderId: '-1',
    clientOrderId: CLIENT_ID,
    typeOrder: TypeOrderEnum.regular,
    type: 'LIMIT',
    side: 'SELL',
    price: '91000',
    origPrice: '91000',
    origQty: '0.0005',
    executedQty: '0',
    cummulativeQuoteQty: '0',
    status: 'NEW',
    exchange: ExchangeEnum.hyperliquidLinear,
    exchangeUUID: '',
    updateTime: PLACED_AT,
    transactTime: PLACED_AT,
    ...over,
  }) as any

const bad = (reason: string) => ({
  status: StatusEnum.notok,
  reason,
  data: null,
})
const good = (data: unknown) => ({ status: StatusEnum.ok, reason: null, data })

type Rec = {
  getOrder: string[]
  db: any[]
  logs: string[]
  scheduled: { id: string; pass: number }[]
  flushes: number
}

/**
 * @param answers what the venue says to each lookup, in order (the last one
 * repeats)
 */
function bot(answers: Array<() => any>, opts: { replaces?: boolean } = {}) {
  const rec: Rec = { getOrder: [], db: [], logs: [], scheduled: [], flushes: 0 }
  const b: any = Object.create((MainBot as any).prototype)
  b.botId = 'bot'
  b.userId = 'user'
  b.botType = 'grid'
  b.data = {
    exchange: ExchangeEnum.hyperliquidLinear,
    exchangeUUID: '',
    status: 'open',
    settings: { leverage: 1 },
    flags: [],
  }
  b.orders = new Map([[CLIENT_ID, held()]])
  b.canceledMap = new Map()
  b.unknownOrderInFlight = new Map()
  b.exchange = {
    returnBad: () => (e: Error) => bad(e.message),
    async getOrder(req: { newClientOrderId: string }) {
      rec.getOrder.push(req.newClientOrderId)
      const next =
        answers[Math.min(rec.getOrder.length - 1, answers.length - 1)]
      return next()
    },
  }
  b.getOrderFromMap = (id: string) => b.orders.get(id)
  b.deleteOrder = (id: string) => b.orders.delete(id)
  b.updateOrderOnDb = (o: any) => rec.db.push({ ...o })
  b.ordersDb = { readData: async () => ({ data: { result: null } }) }
  b.handleLog = (m: string) => rec.logs.push(m)
  b.handleWarn = (m: string) => rec.logs.push(m)
  b.handleDebug = () => undefined
  b.shouldProceed = () => true
  b.replacesVenueCancel = () => opts.replaces ?? true
  b.scheduleVenueCanceled = () => {
    rec.flushes++
  }
  b.scheduleUnconfirmedPlacementRecheck = (id: string, _s: string, pass = 1) =>
    rec.scheduled.push({ id, pass })
  // The adopt path is the hardened ladder; prove it is the one taken.
  b._handleUnknownOrder = async (id: string) => {
    rec.logs.push(`adopt ${id}`)
    const o = b.orders.get(id)
    if (o) {
      o.orderId = VENUE_ID
    }
    return o ?? null
  }
  return { b, rec }
}

const now = () => PLACED_AT + 10 * MIN

describe('an unconfirmed placement is asked about again (spec 319)', () => {
  it('§1 still unknownOid minutes later: retired as never placed and the level is given back', async () => {
    const { b, rec } = bot([() => bad('unknownOid')])
    await b.recheckUnconfirmedPlacement(CLIENT_ID, SYMBOL, 1, now())
    expect(rec.getOrder).to.deep.equal([CLIENT_ID])
    expect(b.orders.has(CLIENT_ID)).to.equal(false)
    expect(rec.db).to.have.length(1)
    expect(rec.db[0]).to.include({
      clientOrderId: CLIENT_ID,
      status: 'CANCELED',
    })
    expect(b.isWrittenOffClientOrderId(CLIENT_ID)).to.equal(true)
    expect([...b.venueCanceledOrders.keys()]).to.deep.equal([CLIENT_ID])
    expect(rec.flushes).to.equal(1)
  })

  it('§2 the venue now describes the order: adopted through the lookup ladder, never written off', async () => {
    const { b, rec } = bot([
      () => good({ ...held(), orderId: VENUE_ID, status: 'NEW' }),
    ])
    await b.recheckUnconfirmedPlacement(CLIENT_ID, SYMBOL, 1, now())
    expect(rec.logs).to.include(`adopt ${CLIENT_ID}`)
    expect(b.orders.get(CLIENT_ID).orderId).to.equal(VENUE_ID)
    expect(rec.db).to.have.length(0)
    expect(b.isWrittenOffClientOrderId(CLIENT_ID)).to.equal(false)
    expect(b.venueCanceledOrders?.size ?? 0).to.equal(0)
  })

  it('§2 a fill under the client id is adopted, never written off', async () => {
    const { b, rec } = bot([
      () =>
        good({
          ...held(),
          orderId: VENUE_ID,
          status: 'FILLED',
          executedQty: '0.0005',
        }),
    ])
    await b.recheckUnconfirmedPlacement(CLIENT_ID, SYMBOL, 1, now())
    expect(rec.logs).to.include(`adopt ${CLIENT_ID}`)
    expect(rec.db).to.have.length(0)
    expect(b.isWrittenOffClientOrderId(CLIENT_ID)).to.equal(false)
  })

  it('§2 an order the stream acknowledged meanwhile is not asked about', async () => {
    const { b, rec } = bot([() => bad('unknownOid')])
    b.orders.get(CLIENT_ID).orderId = VENUE_ID
    await b.recheckUnconfirmedPlacement(CLIENT_ID, SYMBOL, 1, now())
    expect(rec.getOrder).to.have.length(0)
    expect(b.orders.has(CLIENT_ID)).to.equal(true)
  })

  it('§2 an acknowledgement that lands while the lookup is out wins over the not-found', async () => {
    const { b, rec } = bot([
      () => {
        b.orders.get(CLIENT_ID).orderId = VENUE_ID
        return bad('unknownOid')
      },
    ])
    await b.recheckUnconfirmedPlacement(CLIENT_ID, SYMBOL, 1, now())
    expect(b.orders.has(CLIENT_ID)).to.equal(true)
    expect(rec.db).to.have.length(0)
  })

  it('§3 a failed lookup is not an answer: asked again later, not retired', async () => {
    const { b, rec } = bot([
      () => bad('Exchange connector | Internal Server Error'),
    ])
    await b.recheckUnconfirmedPlacement(CLIENT_ID, SYMBOL, 1, now())
    expect(b.orders.has(CLIENT_ID)).to.equal(true)
    expect(rec.db).to.have.length(0)
    expect(rec.scheduled).to.deep.equal([{ id: CLIENT_ID, pass: 2 }])
  })

  it('§3 the last pass leaves the order to the reconcile path', async () => {
    const { b, rec } = bot([
      () => bad('Exchange connector | Internal Server Error'),
    ])
    await b.recheckUnconfirmedPlacement(CLIENT_ID, SYMBOL, 99, now())
    expect(b.orders.has(CLIENT_ID)).to.equal(true)
    expect(rec.scheduled).to.have.length(0)
  })

  it('§3 an order the engine does not place back is left for the reconcile path', async () => {
    const { b, rec } = bot([() => bad('unknownOid')], { replaces: false })
    await b.recheckUnconfirmedPlacement(CLIENT_ID, SYMBOL, 1, now())
    expect(b.orders.has(CLIENT_ID)).to.equal(true)
    expect(rec.db).to.have.length(0)
  })

  it('§3 a stopped bot does nothing', async () => {
    const { b, rec } = bot([() => bad('unknownOid')])
    b.data.status = 'closed'
    await b.recheckUnconfirmedPlacement(CLIENT_ID, SYMBOL, 1, now())
    expect(rec.getOrder).to.have.length(0)
    expect(b.orders.has(CLIENT_ID)).to.equal(true)
  })
})

describe('the placement path says what the venue confirmed (spec 319 §4)', () => {
  // The Hyperliquid pre-send guards read Redis. Captured when the block runs:
  // other spec files install their own stub at module load.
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
  let previousGetInstance: typeof RedisClient.getInstance
  before(() => {
    previousGetInstance = RedisClient.getInstance
    ;(RedisClient as any).getInstance = async () => fakeRedis
  })
  after(() => {
    ;(RedisClient as any).getInstance = previousGetInstance
  })

  /** The ambiguous branch of `sendOrderToExchange` with the ladder's verdict stubbed. */
  async function place(verdict: 'held' | 'acked' | 'adopted') {
    const { b, rec } = bot([() => bad('unknownOid')])
    b.orders = new Map()
    b.ordersKeys = new Set()
    b.math = {
      round: (v: number, p = 8) => +(+v).toFixed(p),
      remainder: () => 0,
    }
    b.exchange.openOrder = async () =>
      bad('Exchange connector | Internal Server Error')
    b._handleUnknownOrder = async (id: string) => {
      const o = b.orders.get(id)
      if (verdict === 'acked' && o) o.orderId = VENUE_ID
      if (verdict === 'adopted' && o) return { ...o, orderId: VENUE_ID }
      return null
    }
    b.getOrderFromMap = (id: string) => b.orders.get(id)
    b.startMethod = () => 1
    b.endMethod = () => undefined
    b.handleError = (m: string) => rec.logs.push(m)
    b.handleErrors = (m: string) => rec.logs.push(m)
    b.handleOrderErrors = async () => undefined
    b.emit = () => undefined
    b.sharedStream = { addOrder: () => undefined, removeOrder: () => undefined }
    b.setOrdersToRedis = () => undefined
    b.setOrderByDeal = () => undefined
    b.setOrderByStatus = () => undefined
    b.removeOrderByDeal = () => undefined
    b.removeOrderByStatus = () => undefined
    b.deleteOrder = (id: string) => b.orders.delete(id)
    b.getExchangeInfo = async () => ({
      pair: SYMBOL,
      priceAssetPrecision: 0,
      baseAsset: { minAmount: 0.0001, step: 0.0001, name: 'BTC' },
      quoteAsset: { minAmount: 1, name: 'USDC', precision: 6 },
    })
    b.getUserFee = async () => ({ maker: 0.001, taker: 0.001 })
    b.saveOrderToDb = async () => undefined
    b.deleteOrderFromDb = async () => undefined
    b.getNotEnoughOrdersIdByOrder = () => 'nb'
    b.isComplianceGateable = () => false
    b.needToSendOrder = () => true
    b.markDealStartBlocked = async () => undefined
    b.isErrorNotEnoughBalance = () => false
    b.convertOrderExecutedQty = async (o: any) => o.executedQty
    b.convertOrderQuoteQty = async (_s: string, q: string) => q
    b.botEventDb = { createData: () => undefined }
    const result = await b.sendOrderToExchange(
      held({ updateTime: Date.now(), transactTime: Date.now() }),
    )
    return { b, rec, result }
  }

  it('§4 held with no venue answer: says unconfirmed and schedules the re-check', async () => {
    const { rec, result } = await place('held')
    expect(result?.clientOrderId).to.equal(CLIENT_ID)
    expect(rec.logs.some((l) => /DID reach/.test(l))).to.equal(false)
    expect(rec.logs.some((l) => /held unconfirmed/.test(l))).to.equal(true)
    expect(rec.scheduled).to.deep.equal([{ id: CLIENT_ID, pass: 1 }])
  })

  it('§4 acknowledged by the venue: says it reached the venue, no re-check', async () => {
    for (const verdict of ['acked', 'adopted'] as const) {
      const { rec, result } = await place(verdict)
      expect(result?.orderId).to.equal(VENUE_ID)
      expect(rec.logs.some((l) => /DID reach/.test(l))).to.equal(true)
      expect(rec.scheduled).to.have.length(0)
    }
  })
})
