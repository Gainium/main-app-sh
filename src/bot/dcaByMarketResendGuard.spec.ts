process.env.NODE_ENV = 'testing'

/**
 * Spec 331: a DCA-by-market safety order is sent once, and the unknown-order
 * ladder records the venue order id it is handed.
 *
 * Run: `npm test` (mocha) from core/. No network or DB: the real
 * `checkDCAByMarketLevel` (dcaHelper) and `_runUnknownOrderLadder` (MainBot)
 * are driven off their prototypes, with the venue and the deal update stubbed.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import MainBot from './main'
import {
  BotStatusEnum,
  DCADealStatusEnum,
  ExchangeEnum,
  StatusEnum,
  TypeOrderEnum,
} from '../../types'

const LEVEL = 0.025859
const RO_ID = 'D-RO-test331'

describe('spec 331 — DCA-by-market level resent before its fill is booked', () => {
  let DCA: any

  before(function () {
    this.timeout(240000)
    const req = createRequire(__filename)
    DCA = req('./dcaHelper').default(MainBot)
  })

  /**
   * A SHORT bybitLinear deal at its first safety level. `sendOrderToExchange`
   * behaves as the real one does on a market fill: the row is held in the
   * order map as FILLED and returned. `processFilledOrder` records only: the
   * deal update it would start runs in the background in production and has
   * not moved the deal on when the next tick arrives.
   */
  function bot(answer: 'FILLED' | 'refused' = 'FILLED') {
    const rec = { sends: [] as string[], booked: [] as string[] }
    const b: any = Object.create(DCA.prototype)
    b.botId = 'b331'
    b.userId = 'u331'
    b.combo = false
    b.loadingComplete = true
    b.allowedMethods = new Set(['checkDCAByMarketLevel'])
    b.data = {
      _id: b.botId,
      status: BotStatusEnum.open,
      exchange: ExchangeEnum.bybitUsdm,
      exchangeUUID: 'ex1',
      paperContext: false,
      settings: { pair: ['FIGHTUSDT'], futures: true, strategy: 'SHORT' },
    }
    b.orders = new Map()
    b.dealsDCAByMarket = new Map([['d1', LEVEL]])
    b.dealsByMarketProcessing = new Set()
    const grid = {
      newClientOrderId: RO_ID,
      price: LEVEL,
      qty: 20,
      side: 'SELL',
      type: TypeOrderEnum.dealRegular,
      levelNumber: 1,
    }
    b.getDeal = () => ({
      deal: {
        _id: 'd1',
        status: DCADealStatusEnum.open,
        symbol: {
          symbol: 'FIGHTUSDT',
          baseAsset: 'FIGHT',
          quoteAsset: 'USDT',
        },
      },
      currentOrders: [grid],
    })
    b.handleErrors = () => undefined
    b.handleLog = () => undefined
    b.handleDebug = () => undefined
    b.handleWarn = () => undefined
    b.handleOrderErrors = () => undefined
    b.needToSendOrder = () => false
    b.holdSafetyOrderAgainstOpposingPosition = async () => false
    b.holdForTokenRatioChange = async () => false
    b.holdForSpotShortfall = async () => false
    b.getExchangeInfo = async () => ({
      pair: 'FIGHTUSDT',
      baseAsset: { name: 'FIGHT' },
      quoteAsset: { name: 'USDT' },
    })
    b.sendOrderToExchange = async (o: any) => {
      rec.sends.push(o.clientOrderId)
      if (answer === 'refused') {
        return 'Insufficient balance'
      }
      const filled = {
        ...o,
        status: 'FILLED',
        orderId: `venue-${rec.sends.length}`,
        executedQty: o.origQty,
      }
      b.orders.set(o.clientOrderId, filled)
      return filled
    }
    b.processFilledOrder = (o: any) => {
      rec.booked.push(o.clientOrderId)
    }
    return { b, rec }
  }

  it('§1.1.1 a second tick past a filled level sends nothing', async () => {
    const { b, rec } = bot()
    await b.checkDCAByMarketLevel('b331', 0.02587, 'FIGHTUSDT')
    await b.checkDCAByMarketLevel('b331', 0.02588, 'FIGHTUSDT')
    expect(rec.sends).to.deep.equal([RO_ID])
  })

  it('§1.1.2 the fill is booked once', async () => {
    const { b, rec } = bot()
    await b.checkDCAByMarketLevel('b331', 0.02587, 'FIGHTUSDT')
    await b.checkDCAByMarketLevel('b331', 0.02588, 'FIGHTUSDT')
    expect(rec.booked).to.deep.equal([RO_ID])
    expect(b.orders.get(RO_ID).status).to.equal('FILLED')
    expect(b.orders.get(RO_ID).orderId).to.equal('venue-1')
  })

  it('§1.1.4 the first send of a level still goes out', async () => {
    const { b, rec } = bot()
    await b.checkDCAByMarketLevel('b331', 0.02587, 'FIGHTUSDT')
    expect(rec.sends).to.deep.equal([RO_ID])
  })

  it('§1.1.4 a refused send keeps its claim, as before', async () => {
    const { b, rec } = bot('refused')
    await b.checkDCAByMarketLevel('b331', 0.02587, 'FIGHTUSDT')
    await b.checkDCAByMarketLevel('b331', 0.02588, 'FIGHTUSDT')
    expect(rec.sends).to.deep.equal([RO_ID])
    expect(b.dealsByMarketProcessing.has(`${LEVEL}@d1`)).to.equal(true)
  })

  /** The unknown-order ladder on bybitLinear, venue answering `ok`. */
  function ladder(row: Record<string, unknown>) {
    const rec = { dbWrites: [] as any[] }
    const b: any = Object.create((MainBot as any).prototype)
    b.data = {
      exchange: ExchangeEnum.bybitUsdm,
      exchangeUUID: 'ex1',
      paperContext: false,
    }
    b.orders = new Map()
    b.canceledMap = new Map()
    b.unknownOrderInFlight = new Map()
    b.handleLog = () => undefined
    b.handleDebug = () => undefined
    b.handleWarn = () => undefined
    b.handleErrors = () => undefined
    b.emit = () => undefined
    b.setOrder = (o: any) => b.orders.set(o.clientOrderId, o)
    b.deleteOrder = (id: string) => b.orders.delete(id)
    b.convertOrderExecutedQty = async (o: any) => o.executedQty
    b.convertOrderQuoteQty = async (_s: string, q: string) => q
    b.updateOrderOnDb = async (o: any) => {
      rec.dbWrites.push({ ...o })
    }
    b.ordersDb = {
      readData: async () => ({ data: { result: undefined } }),
      updateData: async (_f: unknown, o: any) => {
        rec.dbWrites.push({ ...o })
        return { status: StatusEnum.ok }
      },
    }
    b.exchange = {
      returnBad: () => (e: Error) => ({
        status: StatusEnum.notok,
        reason: e.message,
        data: null,
      }),
      async getOrder() {
        return {
          status: StatusEnum.ok,
          reason: null,
          data: {
            symbol: 'FIGHTUSDT',
            clientOrderId: RO_ID,
            orderId: 'bybit-777',
            status: 'FILLED',
            executedQty: '20',
            origQty: '20',
            cummulativeQuoteQty: '0.51736',
            price: '0.025868',
            updateTime: 1796178071082,
          },
        }
      },
    }
    const held = {
      symbol: 'FIGHTUSDT',
      clientOrderId: RO_ID,
      orderId: '-1',
      price: '0.025859',
      origQty: '20',
      executedQty: '0',
      status: 'NEW',
      side: 'SELL',
      typeOrder: TypeOrderEnum.dealRegular,
      updateTime: 1,
      ...row,
    }
    b.orders.set(RO_ID, held)
    return { b, rec }
  }

  it('§1.1.3 the ladder records the venue id when the status changes', async () => {
    const { b, rec } = ladder({ status: 'NEW' })
    const out = await b._runUnknownOrderLadder(RO_ID, 'FIGHTUSDT', true)
    expect(out?.status).to.equal('FILLED')
    expect(b.orders.get(RO_ID).orderId).to.equal('bybit-777')
    expect(rec.dbWrites.at(-1).orderId).to.equal('bybit-777')
  })

  it('§1.1.3 the ladder records the venue id on a row already FILLED', async () => {
    const { b, rec } = ladder({ status: 'FILLED', executedQty: '20' })
    const out = await b._runUnknownOrderLadder(RO_ID, 'FIGHTUSDT', true)
    expect(out?.status).to.equal('FILLED')
    expect(b.orders.get(RO_ID).orderId).to.equal('bybit-777')
    expect(rec.dbWrites.at(-1).orderId).to.equal('bybit-777')
  })

  it('§1.1.3 a row that already holds a venue id is left alone', async () => {
    const { b, rec } = ladder({ status: 'FILLED', orderId: 'bybit-1' })
    await b._runUnknownOrderLadder(RO_ID, 'FIGHTUSDT', true)
    expect(b.orders.get(RO_ID).orderId).to.equal('bybit-1')
    expect(rec.dbWrites).to.have.length(0)
  })
})
