process.env.NODE_ENV = 'testing'

/**
 * Spec 478 — the exchange's cancel report of a take profit a rebuild already
 * booked as filled.
 *
 * Run: `npm test` (mocha). No network or DB: the real `processOrderQueue` and
 * `updateOrderOnDb` run off the prototype over an in-memory `orders` row.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import MainBot from './main'
import { ExchangeEnum, StatusEnum } from '../../types'

type Row = Record<string, any>

const ID = 'tp-1'
const AT = 1795719601707

const row = (over: Row = {}): Row => ({
  symbol: 'BTCUSDT',
  orderId: '77',
  clientOrderId: ID,
  botId: 'bot',
  userId: 'user',
  price: '101.5',
  origPrice: '101.5',
  origQty: '0.12',
  executedQty: '0.072',
  cummulativeQuoteQty: '7.308',
  status: 'FILLED',
  side: 'SELL',
  type: 'LIMIT',
  typeOrder: 'dealTP',
  dealId: 'deal',
  exchange: ExchangeEnum.binance,
  exchangeUUID: 'acc',
  updateTime: AT,
  transactTime: AT,
  ...over,
})

const cancelReport = (executed: string, at = AT + 3): any => ({
  eventType: 'executionReport',
  eventTime: at,
  transactionTime: at,
  orderTime: at,
  symbol: 'BTCUSDT',
  clientOrderId: ID,
  newClientOrderId: ID,
  originalClientOrderId: ID,
  side: 'SELL',
  orderType: 'LIMIT',
  quantity: '0.12',
  price: '101.5',
  orderStatus: 'CANCELED',
  orderId: '77',
  totalTradeQuantity: executed,
  totalQuoteTradeQuantity: `${+executed * 101.5}`,
})

/** `booked`: the rebuild booked this row as filled. */
function setup(booked: boolean) {
  const seen = { filled: 0, canceled: 0, grew: [] as string[], noted: 0 }
  const stored = row(booked ? {} : { status: 'PARTIALLY_FILLED' })
  const b: any = Object.create((MainBot as any).prototype)
  const nothing = () => undefined
  Object.assign(b, {
    botId: 'bot',
    userId: 'user',
    botType: 'dca',
    data: {
      exchange: ExchangeEnum.binance,
      exchangeUUID: 'acc',
      settings: { pair: ['BTCUSDT'] },
      flags: [],
    },
    orders: new Map(),
    ordersKeys: new Set(),
    orderQueue: [],
    processedOrders: new Map(),
    lockProcessQueueMethod: false,
    partiallyFilledFilledSet: new Set(),
    math: { round: (v: number, p = 8) => +(+v).toFixed(p), remainder: () => 0 },
    handleLog: nothing,
    handleDebug: nothing,
    handleWarn: nothing,
    handleErrors: nothing,
    emit: nothing,
    setOrdersToRedis: nothing,
    setOrderByDeal: nothing,
    setOrderByStatus: nothing,
    removeOrderByDeal: nothing,
    removeOrderByStatus: nothing,
    needToSendOrder: () => true,
    noteVenueCancel: () => seen.noted++,
    onRebuildBookingGrew: (o: Row) => seen.grew.push(o.executedQty),
    // Like the real one, it puts the reported row in memory on its way out.
    fillPartiallyFilledOrder: async (o: Row) => {
      b.orders.set(o.clientOrderId, o)
      return o
    },
    convertOrderQuoteQty: async (_s: string, q: string) => q,
    getExchangeInfo: async () => ({
      pair: 'BTCUSDT',
      priceAssetPrecision: 2,
      baseAsset: { minAmount: 0.001, step: 0.001, name: 'BTC' },
      quoteAsset: { minAmount: 5, name: 'USDT', precision: 8 },
    }),
    botEventDb: { createData: nothing },
    sharedStream: { addOrder: nothing, removeOrder: nothing },
    ordersDb: {
      updateData: async (filter: Row, update: Row) => {
        // `$and` is the unforced filter: never over a FILLED or CANCELED row.
        const settled = ['FILLED', 'CANCELED'].includes(stored.status)
        if (!(filter.$and || filter.$or) || !settled) {
          Object.assign(stored, update.$set ?? update)
        }
        return { status: StatusEnum.ok, data: stored }
      },
      readData: async () => ({
        status: StatusEnum.ok,
        data: { result: stored },
      }),
    },
  })
  const held: any = row({ status: stored.status })
  b.orders.set(ID, held)
  if (booked) {
    b.rebuildBookings = new Map([[ID, held]])
  }
  const report = async (msg: any) => {
    b.orderQueue.push(msg)
    await b.processOrderQueue(
      'bot',
      async () => {
        seen.filled++
      },
      async () => undefined,
      async () => {
        seen.canceled++
      },
      async () => undefined,
      async () => undefined,
    )
    await new Promise((r) => setTimeout(r, 5))
  }
  return { b, stored, seen, report }
}

describe('cancel report of a take profit booked by a rebuild (spec 478)', () => {
  it('§1.1 stays filled in memory and in the database, booked once', async () => {
    const { b, stored, seen, report } = setup(true)
    await report(cancelReport('0.072'))
    expect(b.orders.get(ID).status).to.equal('FILLED')
    expect(+b.orders.get(ID).executedQty).to.equal(0.072)
    expect(stored.status).to.equal('FILLED')
    expect(+stored.executedQty).to.equal(0.072)
    expect(seen).to.deep.equal({ filled: 0, canceled: 0, grew: [], noted: 0 })
  })

  it('§1.2 more executed than was booked is counted, once', async () => {
    const { b, stored, seen, report } = setup(true)
    await report(cancelReport('0.08'))
    await report(cancelReport('0.08', AT + 9))
    expect(b.orders.get(ID).status).to.equal('FILLED')
    expect(+b.orders.get(ID).executedQty).to.equal(0.08)
    expect(stored.status).to.equal('FILLED')
    expect(+stored.executedQty).to.equal(0.08)
    expect(seen.grew.map(Number)).to.deep.equal([0.08])
    expect(seen.filled).to.equal(0)
    expect(seen.canceled).to.equal(0)
  })

  it('§1.3 a part filled order the rebuild did not book stays cancelled', async () => {
    const { b, stored, seen, report } = setup(false)
    await report(cancelReport('0.072'))
    expect(b.orders.get(ID).status).to.equal('CANCELED')
    expect(stored.status).to.equal('CANCELED')
    expect(seen).to.deep.equal({ filled: 0, canceled: 1, grew: [], noted: 1 })
  })
})
