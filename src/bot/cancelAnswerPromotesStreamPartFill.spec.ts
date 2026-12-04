process.env.NODE_ENV = 'testing'

/**
 * Pins the order-map shape spec
 * `364.an-own-cancel-promoted-to-filled-is-missed-at-close` starts from.
 *
 * A Bybit USDT-perp safety order rests part filled when the trailing take
 * profit cancels it. The venue's user stream reports it CANCELED with the part
 * executed, and `processOrderQueue` puts that report in the map. The cancel
 * answer is a read-back taken after the cancel (`sleep` + `getOrder`), so it
 * arrives later and says CANCELED with the same part executed. Spec 156's
 * promotion then holds the row FILLED in memory, while the DB row stays
 * CANCELED (`updateOrderOnDb` does not touch a terminal row). This is the row
 * `closeDeal`'s `queuedEntryFills` has to count (spec 364 §4).
 *
 * The real `cancelOrderOnExchange` off the prototype, as in
 * `cancelAnswerKeepsStreamFill.spec.ts`. Fixture ids are synthetic.
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import MainBot from './main'
import { ExchangeEnum, StatusEnum } from '../../types'

const CLIENT_ID = 'D-RO-spec364'

const safetyOrder = (over: Record<string, unknown> = {}) =>
  ({
    symbol: 'PAIRUSDT',
    orderId: '00000000-0000-0000-0000-000000000364',
    clientOrderId: CLIENT_ID,
    dealId: '000000000000000000000364',
    typeOrder: 'dealRegular',
    price: '0.2621',
    origPrice: '0.2621',
    origQty: '137',
    executedQty: '62',
    cummulativeQuoteQty: '16.2502',
    status: 'PARTIALLY_FILLED',
    side: 'BUY',
    updateTime: 1795000000000,
    transactTime: 1795000000000,
    ...over,
  }) as any

describe('a late cancel answer promotes the stream-cancelled part fill (spec 364 §2)', () => {
  it('holds the row FILLED in the map; the bot remembers it cancelled it', async () => {
    const b: any = Object.create((MainBot as any).prototype)
    b.data = { exchange: ExchangeEnum.bybitUsdm, exchangeUUID: '', paperContext: false }
    b.orders = new Map()
    b.canceledMap = new Map()
    b.unknownOrderInFlight = new Map()
    const streamed = safetyOrder({ status: 'CANCELED', updateTime: 1795000001000 })
    b.exchange = {
      returnBad: () => (e: Error) => ({ status: StatusEnum.notok, reason: e.message, data: null }),
      async cancelOrder() {
        // processOrderQueue: deleteOrder + setOrder with the report's object.
        b.orders.set(CLIENT_ID, { ...streamed })
        return { status: StatusEnum.ok, reason: '', data: { ...streamed } }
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
    b.updateOrderOnDb = () => undefined
    b.convertOrderExecutedQty = async (o: any) => o.executedQty
    // DCA's override answers true for every safety order (dcaHelper).
    b.setFilledInsteadOfCanceled = async () => true
    const snapshot = safetyOrder()
    b.orders.set(CLIENT_ID, snapshot)

    await b.cancelOrderOnExchange(snapshot)

    const held = b.orders.get(CLIENT_ID)
    expect(held.status).to.equal('FILLED')
    expect(+held.executedQty).to.equal(62)
    expect(b.isOwnCancel(CLIENT_ID)).to.equal(true)
  })
})
