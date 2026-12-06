process.env.NODE_ENV = 'testing'

/**
 * Spec `384` §3.1: an unknown-order lookup does not end a take profit as
 * CANCELED while its remainder sweep is running. KuCoin answers the book
 * order's own end state (CANCELED with the part fill); the stream already
 * reported it FILLED and the sweep is buying the rest. The REAL
 * `MainBot._handleUnknownOrder` runs off the prototype against a fake venue.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import MainBot from './main'
import { ExchangeEnum, StatusEnum } from '../../types'

const TP_ID = 'D-TP-H9BF-0384'

const row = (): any => ({
  clientOrderId: TP_ID,
  orderId: '5100000000000000000384',
  botId: 'bbbbbbbbbbbbbbbbbbbb0384',
  dealId: 'aaaaaaaaaaaaaaaaaaaa0384',
  symbol: 'STX-USDT',
  side: 'BUY',
  type: 'LIMIT',
  typeOrder: 'dealTP',
  status: 'NEW',
  price: '0.1991',
  origQty: '161670.5934',
  executedQty: '0',
  updateTime: 1796000000000,
})

const lookup = async (sweeping: boolean) => {
  const bot: any = Object.create((MainBot as any).prototype)
  bot.data = { exchange: ExchangeEnum.kucoin, paperContext: false }
  bot.orders = new Map([[TP_ID, row()]])
  bot.partiallyFilledFilledSet = new Set(sweeping ? [TP_ID] : [])
  bot.remainderSweepsRunning = new Set(sweeping ? [TP_ID] : [])
  bot.canceledMap = new Map()
  bot.unknownOrderInFlight = new Map()
  const db: any[] = []
  bot.exchange = {
    returnBad: () => (e: Error) => ({
      status: StatusEnum.notok,
      reason: e.message,
      data: null,
    }),
    getOrder: async () => ({
      status: StatusEnum.ok,
      reason: null,
      data: {
        ...row(),
        status: 'CANCELED',
        executedQty: '72533',
        cummulativeQuoteQty: '14441.32',
      },
    }),
  }
  bot.handleLog = () => undefined
  bot.handleWarn = () => undefined
  bot.handleErrors = () => undefined
  bot.emit = () => undefined
  bot.setOrder = (o: any) => bot.orders.set(o.clientOrderId, o)
  bot.deleteOrder = (id: string) => bot.orders.delete(id)
  bot.getOrderFromMap = (id: string) => bot.orders.get(id)
  bot.convertOrderExecutedQty = async (o: any) => o.executedQty
  bot.convertOrderQuoteQty = async (_s: string, q: any) => q
  bot.ordersDb = {
    readData: async () => ({ data: { result: undefined } }),
    updateData: async (_f: any, o: any) => {
      db.push({ ...o })
      return { status: StatusEnum.ok }
    },
  }
  const order = await bot._handleUnknownOrder(TP_ID, 'STX-USDT')
  return { order, db, row: bot.orders.get(TP_ID) }
}

describe('an unknown-order lookup keeps a row being swept (spec 384 §3.1)', () => {
  it('venue CANCELED while the remainder sweep runs: row kept, no CANCELED write', async () => {
    const { order, db, row: r } = await lookup(true)
    expect(order).to.equal(null)
    expect(r, 'stays in the order map').to.not.equal(undefined)
    expect(r.status).to.equal('NEW')
    expect(db.filter((w) => w.status === 'CANCELED')).to.have.length(0)
  })

  it('no sweep: the venue CANCELED is written as before', async () => {
    const { db, row: r } = await lookup(false)
    expect(r).to.equal(undefined)
    expect(db[0]?.status).to.equal('CANCELED')
  })
})
