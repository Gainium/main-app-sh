process.env.NODE_ENV = 'testing'

/**
 * Spec 640: an order the unknown-order lookup finds FILLED keeps the fee the
 * lookup answer states.
 *
 * Run: `npm test` (mocha) from core/. No network or DB: the real
 * `_runUnknownOrderLadder` and `convertExecutionReportToOrder` run off the
 * prototype, with the venue and Mongo stubbed.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import MainBot from './main'
import { ExchangeEnum, StatusEnum, TypeOrderEnum } from '../../types'
import { feeAfterFilledLookup } from './orderFee'

const ID = 'CMB-RO-test640'
const SYMBOL = 'TEST-USDT'
const AT = 1796178071082

function bot(
  exchange: ExchangeEnum,
  answer: Record<string, unknown>,
  row: Record<string, unknown> = {},
) {
  const rec = { dbWrites: [] as any[] }
  const b: any = Object.create((MainBot as any).prototype)
  b.botId = 'b640'
  b.userId = 'u640'
  b.data = {
    exchange,
    exchangeUUID: 'ex1',
    paperContext: false,
    settings: { futures: true },
  }
  b.orders = new Map()
  b.canceledMap = new Map()
  b.unknownOrderInFlight = new Map()
  b.math = { round: (v: number, p = 8) => +(+v).toFixed(p) }
  for (const m of ['handleLog', 'handleDebug', 'handleWarn', 'handleErrors']) {
    b[m] = () => undefined
  }
  b.emit = () => undefined
  b.setOrder = (o: any) => b.orders.set(o.clientOrderId, o)
  b.getOrderFromMap = (id: string) => b.orders.get(id)
  b.deleteOrder = (id: string) => b.orders.delete(id)
  b.convertOrderExecutedQty = async (o: any) => o.executedQty
  b.convertOrderQuoteQty = async (_s: string, q: string) => q
  b.convertCoinbaseOrder = (m: any) => m
  b.getOKXDenominator = async () => 1
  b.baseAssetPrecision = async () => 8
  b.getExchangeInfo = async () => ({
    pair: SYMBOL,
    priceAssetPrecision: 4,
    baseAsset: { name: 'TEST', minAmount: 0.01 },
    quoteAsset: { name: 'USDT', minAmount: 1 },
  })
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
    getOrder: async () => ({
      status: StatusEnum.ok,
      reason: null,
      data: {
        symbol: SYMBOL,
        clientOrderId: ID,
        orderId: '777',
        status: 'FILLED',
        executedQty: '0.1',
        origQty: '0.1',
        cummulativeQuoteQty: '1.4799',
        price: '14.799',
        updateTime: AT,
        ...answer,
      },
    }),
  }
  b.orders.set(ID, {
    symbol: SYMBOL,
    baseAsset: 'TEST',
    quoteAsset: 'USDT',
    exchange,
    clientOrderId: ID,
    orderId: '777',
    price: '14.799',
    origQty: '0.1',
    executedQty: '0',
    status: 'NEW',
    side: 'SELL',
    type: 'LIMIT',
    typeOrder: TypeOrderEnum.dealRegular,
    updateTime: 1,
    ...row,
  })
  return {
    b,
    rec,
    lookup: () => b._runUnknownOrderLadder(ID, SYMBOL, true),
    /** A FILLED user-stream report of the same order, arriving afterwards. */
    late: (over: Record<string, unknown>) =>
      b.convertExecutionReportToOrder(
        {
          eventType: 'ORDER_TRADE_UPDATE',
          eventTime: AT + 50,
          orderTime: AT + 50,
          symbol: SYMBOL,
          clientOrderId: ID,
          side: 'SELL',
          orderType: 'LIMIT',
          price: '14.799',
          averagePrice: '14.799',
          quantity: '0.1',
          totalTradeQuantity: '0.1',
          orderStatus: 'FILLED',
          orderId: 777,
          ...over,
        },
        true,
      ),
  }
}

const FEE = { feePaid: '0.00074', feeAsset: 'USDT' }
const trades = (...ids: (number | string)[]) => ({
  fills: ids.map((id) => ({
    price: '14.799',
    qty: '0.05',
    commission: '0.00037',
    commissionAsset: 'USDT',
    tradeId: `${id}`,
  })),
})

describe('spec 640 — a lookup that finds the order FILLED keeps its fee', () => {
  for (const exchange of [ExchangeEnum.okxLinear, ExchangeEnum.bybitUsdm]) {
    it(`§4.1 ${exchange}: the row and the stored row take the answer's fee`, async () => {
      const { lookup, rec, b } = bot(exchange, FEE)
      const out = await lookup()
      expect(out).to.include({ status: 'FILLED', ...FEE })
      expect(b.orders.get(ID)).to.include(FEE)
      expect(rec.dbWrites).to.have.length(1)
      expect(rec.dbWrites[0]).to.include({ status: 'FILLED', ...FEE })
    })

    it(`§4.5 ${exchange}: a late stream total lands on the same fee`, async () => {
      const { lookup, late } = bot(exchange, FEE)
      await lookup()
      expect(await late(FEE)).to.include({ status: 'FILLED', ...FEE })
    })
  }

  it('§4.1 a fee split over several assets is kept as a breakdown', async () => {
    const feeBreakdown = [
      { asset: 'USDT', amount: '0.0005' },
      { asset: 'TEST', amount: '0.00001' },
    ]
    const { lookup, rec } = bot(ExchangeEnum.bybitUsdm, { feeBreakdown })
    await lookup()
    expect(rec.dbWrites[0].feeBreakdown).to.deep.equal(feeBreakdown)
  })

  it('§4.2 an answer without a fee adds no fee and keeps a held one', async () => {
    const bare = bot(ExchangeEnum.okxLinear, {})
    const out = await bare.lookup()
    expect(out.status).to.equal('FILLED')
    expect(out).to.not.have.any.keys('feePaid', 'feeAsset', 'feeBreakdown')

    const held = bot(ExchangeEnum.okxLinear, {}, FEE)
    expect(await held.lookup()).to.include({ status: 'FILLED', ...FEE })
  })

  it("§4.3 the placement message's leftover 0 is replaced", async () => {
    const { lookup, rec } = bot(ExchangeEnum.okxLinear, FEE, { feePaid: '0' })
    await lookup()
    expect(rec.dbWrites[0]).to.include(FEE)
  })

  it('§4.4 the whole-order fee replaces a partial one, as a set', async () => {
    const { lookup, rec } = bot(ExchangeEnum.okxLinear, FEE, {
      status: 'PARTIALLY_FILLED',
      executedQty: '0.05',
      feeBreakdown: [{ asset: 'USDT', amount: '0.00037' }],
    })
    await lookup()
    expect(rec.dbWrites[0]).to.include(FEE)
    expect(rec.dbWrites[0].feeBreakdown).to.deep.equal([])
  })

  it('§4.4 an answer of 0 does not erase an observed fee', async () => {
    const { lookup, rec } = bot(
      ExchangeEnum.okxLinear,
      { feePaid: '0', feeAsset: 'USDT' },
      { status: 'PARTIALLY_FILLED', executedQty: '0.05', ...FEE },
    )
    await lookup()
    expect(rec.dbWrites[0]).to.include(FEE)
  })

  it('§4.5 aster: reports of trades the lookup listed add nothing', async () => {
    const { lookup, late, rec } = bot(ExchangeEnum.asterUsdm, {
      ...FEE,
      ...trades(501, 502),
    })
    await lookup()
    expect(rec.dbWrites[0]).to.include({ ...FEE, feeTradeId: 502 })
    for (const tradeId of [501, 502]) {
      const out = await late({
        commission: '0.00037',
        commissionAsset: 'USDT',
        tradeId,
      })
      expect(out).to.include({ ...FEE, feeTradeId: 502 })
    }
  })

  it('§4.5 aster: a held fee that counts a later trade stands', async () => {
    const held = { feePaid: '0.00111', feeAsset: 'USDT', feeTradeId: 503 }
    const { lookup, rec } = bot(
      ExchangeEnum.asterUsdm,
      { ...FEE, ...trades(501, 502) },
      { status: 'PARTIALLY_FILLED', executedQty: '0.05', ...held },
    )
    await lookup()
    expect(rec.dbWrites[0]).to.include(held)
  })

  it('§4.5 a per-trade venue without real trade ids keeps the row as it was', () => {
    for (const exchange of [ExchangeEnum.binance, ExchangeEnum.aster]) {
      expect(feeAfterFilledLookup(exchange, {}, FEE as never)).to.equal(null)
      expect(
        feeAfterFilledLookup(exchange, {}, {
          ...FEE,
          ...trades('777-0'),
        } as never),
      ).to.equal(null)
    }
  })

  it('§4.6 a CANCELED answer leaves the fee fields alone', async () => {
    const { lookup, rec } = bot(ExchangeEnum.okxLinear, {
      ...FEE,
      status: 'CANCELED',
      executedQty: '0',
    })
    await lookup()
    for (const w of rec.dbWrites) expect(w).to.not.have.property('feePaid')
  })
})
