process.env.NODE_ENV = 'testing'

/**
 * A part-filled order the cancel promotes to FILLED keeps a positive
 * `updateTime`. Spec: `specs/439.promoted-cancel-keeps-the-fills-update-time.md`.
 *
 * Shape: a Binance spot base order part-filled on the user stream; the bot
 * cancels the remainder and the venue's cancel answer says `updateTime: -1`.
 *
 * Fixture ids are synthetic — this file is public.
 * No network / DB: the real method runs off the prototype, the same harness as
 * `cancelAnswerKeepsStreamFill.spec.ts`. Run: `npm test` (mocha) from core/.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import MainBot from './main'
import { ExchangeEnum, StatusEnum } from '../../types'

const CLIENT_ID = 'x-TEST-BO-0000000000000439'
const STREAM_TIME = 1790000000000
const CANCEL_TIME = 1790000088000

function baseOrder(over: Record<string, unknown> = {}) {
  return {
    symbol: 'TKNUSDT',
    orderId: '439',
    clientOrderId: CLIENT_ID,
    dealId: '000000000000000000000439',
    typeOrder: 'dealStart',
    price: '0.517',
    origPrice: '0.517',
    origQty: '219.22',
    executedQty: '100.57',
    cummulativeQuoteQty: '51.99469',
    status: 'PARTIALLY_FILLED',
    side: 'BUY',
    updateTime: STREAM_TIME,
    transactTime: 1789999000000,
    ...over,
  } as any
}

/** Binance spot's cancel answer, as exchange-connector returns it. */
function answer(over: Record<string, unknown> = {}) {
  return {
    symbol: 'TKNUSDT',
    orderId: '439',
    clientOrderId: CLIENT_ID,
    price: '0.517',
    origQty: '219.22',
    executedQty: '100.57',
    cummulativeQuoteQty: '51.99469',
    status: 'CANCELED',
    side: 'BUY',
    updateTime: -1,
    transactTime: CANCEL_TIME,
    ...over,
  }
}

function bot(ans: Record<string, unknown>, promote = true) {
  const saved: any[] = []
  const b: any = Object.create((MainBot as any).prototype)
  b.data = { exchange: ExchangeEnum.binance, exchangeUUID: '', paperContext: false }
  b.orders = new Map()
  b.canceledMap = new Map()
  b.unknownOrderInFlight = new Map()
  b.exchange = {
    returnBad: () => (e: Error) => ({ status: StatusEnum.notok, reason: e.message, data: null }),
    async cancelOrder() {
      return { status: StatusEnum.ok, reason: '', data: { ...ans } }
    },
  }
  b.startMethod = () => 1
  b.endMethod = () => undefined
  b.handleLog = () => undefined
  b.handleDebug = () => undefined
  b.handleWarn = () => undefined
  b.handleErrors = () => undefined
  b.emit = () => undefined
  b.setOrder = (o: any) => b.orders.set(o.clientOrderId, o)
  b.deleteOrder = (id: string) => b.orders.delete(id)
  b.updateOrderOnDb = (o: any) => saved.push({ ...o })
  b.convertOrderExecutedQty = async (o: any) => o.executedQty
  b.setFilledInsteadOfCanceled = async () => promote
  b.ordersDb = { readData: async () => ({ data: { result: undefined } }) }
  return { b, saved }
}

describe('cancelOrderOnExchange dates a promoted fill (spec 439)', () => {
  it('§1.1.1 keeps the stream updateTime when the answer says -1', async () => {
    const row = baseOrder()
    const { b, saved } = bot(answer())
    b.orders.set(CLIENT_ID, row)
    const result = await b.cancelOrderOnExchange(row, true, true)
    expect(result.status).to.equal('FILLED')
    expect(result.updateTime).to.equal(STREAM_TIME)
    expect(saved[saved.length - 1].updateTime).to.equal(STREAM_TIME)
  })

  it('§1.1.1 takes the report that landed in the map mid-cancel', async () => {
    const row = baseOrder({ status: 'NEW', executedQty: '0', cummulativeQuoteQty: '0', updateTime: -1 })
    const { b } = bot(answer())
    b.orders.set(CLIENT_ID, baseOrder())
    const result = await b.cancelOrderOnExchange(row, true, true)
    expect(result.status).to.equal('FILLED')
    expect(result.updateTime).to.equal(STREAM_TIME)
  })

  it('§1.1.2 falls back to the answer transactTime when nothing was dated', async () => {
    const row = baseOrder({ updateTime: -1 })
    const { b } = bot(answer())
    b.orders.set(CLIENT_ID, row)
    const result = await b.cancelOrderOnExchange(row, true, true)
    expect(result.status).to.equal('FILLED')
    expect(result.updateTime).to.equal(CANCEL_TIME)
  })

  it('§1.1.3 an answer with its own updateTime keeps it', async () => {
    const row = baseOrder()
    const { b } = bot(answer({ updateTime: CANCEL_TIME + 5 }))
    b.orders.set(CLIENT_ID, row)
    const result = await b.cancelOrderOnExchange(row, true, true)
    expect(result.updateTime).to.equal(CANCEL_TIME + 5)
  })

  it('§1.2 a row that stays CANCELED keeps the answer’s -1', async () => {
    const row = baseOrder()
    const { b } = bot(answer(), false)
    b.orders.set(CLIENT_ID, row)
    const result = await b.cancelOrderOnExchange(row, true, true)
    expect(result.status).to.equal('CANCELED')
    expect(result.updateTime).to.equal(-1)
  })
})
