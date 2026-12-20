process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec `457.order-created-event-quantity-in-base`.
 *
 * The "Order created" bot event stated `requestData.quantity`, the number SENT
 * to the venue. On contract venues (OKX linear/inverse, KuCoin futures), on a
 * coin-margined base order and on a quote-sized market buy that number is not
 * the order's base size, while the dashboard reads the event's `quantity` as
 * base units: an okxLinear ZEC order of 0.1 coin (10 contracts of 0.01) was
 * shown as 10 ZEC.
 *
 * Drives the REAL `sendOrderToExchange` off the prototype (harness shape from
 * `okxLinearQuoteQty.spec.ts`), with the real `sizedInContracts`, `coinm` and
 * `getOKXDenominator`, and reads the event text it writes.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { StatusEnum, ExchangeEnum, BotMarginTypeEnum } from '../../types'
import MainBot from './main'
import { MathHelper } from '../utils/math'

type Row = Record<string, any>

const CLIENT_ID = 'D-BO-orderCreatedEventQty000000001'

/** `pairs` rows as the exchange-info loaders store them. */
const pairs: Record<string, Row> = {
  // OKX ZEC-USDT swap: one contract is 0.01 ZEC.
  'ZEC-USDT': {
    pair: 'ZEC-USDT',
    priceAssetPrecision: 2,
    baseAsset: {
      name: 'ZEC',
      minAmount: 0.01,
      step: 0.01,
      multiplier: 0.01,
      maxMarketAmount: 1e9,
    },
    quoteAsset: { name: 'USDT', minAmount: 1, precision: 6 },
  },
  // KuCoin XBTUSDTM: lot of 0.001 BTC.
  XBTUSDTM: {
    pair: 'XBTUSDTM',
    priceAssetPrecision: 1,
    baseAsset: {
      name: 'XBT',
      minAmount: 0.001,
      step: 0.001,
      maxMarketAmount: 1e9,
    },
    quoteAsset: { name: 'USDT', minAmount: 1, precision: 6 },
  },
  // Binance COIN-M: one contract is 100 USD.
  BTCUSD_PERP: {
    pair: 'BTCUSD_PERP',
    priceAssetPrecision: 1,
    baseAsset: {
      name: 'BTC',
      minAmount: 0.001,
      step: 0.001,
      maxMarketAmount: 1e9,
    },
    quoteAsset: { name: 'USD', minAmount: 100, precision: 1 },
  },
  // Spot, sized in base.
  ZECUSDT: {
    pair: 'ZECUSDT',
    priceAssetPrecision: 2,
    baseAsset: {
      name: 'ZEC',
      minAmount: 0.001,
      step: 0.001,
      maxMarketAmount: 1e9,
    },
    quoteAsset: { name: 'USDT', minAmount: 1, precision: 2 },
  },
}

const makeOrder = (over: Row = {}) => ({
  clientOrderId: CLIENT_ID,
  symbol: 'ZEC-USDT',
  side: 'SELL',
  type: 'LIMIT',
  status: 'NEW',
  orderId: '-1',
  origQty: '0.1',
  executedQty: '0',
  price: '706.32',
  origPrice: '706.32',
  exchange: ExchangeEnum.okxLinear,
  typeOrder: 'dealRegular',
  dealId: '69f0000000000000000000d1',
  reduceOnly: false,
  positionSide: 'SHORT',
  updateTime: 1797775212000,
  transactTime: 1797775212000,
  ...over,
})

const makeBot = (
  exchange: ExchangeEnum,
  settings: Row = { futures: true },
) => {
  const bot: any = Object.create(MainBot.prototype)
  const venueCalls: any[] = []
  const events: Row[] = []
  Object.assign(bot, {
    botId: '69f0000000000000000000b1',
    userId: '000000000000000000000000',
    orders: new Map(),
    ordersKeys: new Set(),
    canceledMap: new Map(),
    unknownOrderInFlight: new Map(),
    reconcileBatch: null,
    math: new MathHelper(),
    ordersDb: {
      createData: async (doc: Row) => ({
        status: StatusEnum.ok,
        reason: null,
        data: { result: doc },
      }),
      updateData: async () => ({
        status: StatusEnum.ok,
        reason: null,
        data: { result: null },
      }),
      readData: async () => ({
        status: StatusEnum.ok,
        reason: null,
        data: { result: null },
      }),
      deleteManyData: async () => ({
        status: StatusEnum.ok,
        reason: 'Deleted: 0 records',
        data: null,
      }),
    },
    venueCalls,
    events,
    data: {
      exchange,
      exchangeUUID: '',
      paperContext: false,
      settings: {
        leverage: 1,
        marginType: BotMarginTypeEnum.cross,
        ...settings,
      },
      flags: [],
      notEnoughBalance: undefined,
    },
    exchange: {
      // The venue accepts the order and echoes the size it was sent.
      openOrder: async (req: any) => {
        venueCalls.push(req)
        return {
          status: StatusEnum.ok,
          reason: null,
          data: {
            symbol: req.symbol,
            orderId: '3170000000000000001',
            clientOrderId: req.newClientOrderId,
            transactTime: 1797775212473,
            updateTime: 1797775212473,
            price: `${req.price}`,
            origQty: `${req.quantity}`,
            executedQty: '0',
            cummulativeQuoteQty: '0',
            status: 'NEW',
            type: req.type,
            side: req.side,
            fills: [],
          },
        }
      },
      getOrder: async () => ({
        status: StatusEnum.notok,
        reason: 'Order not found',
        data: null,
      }),
      returnBad: () => (e: Error) => ({
        status: StatusEnum.notok,
        reason: e.message,
        data: null,
      }),
    },
    sharedStream: { addOrder: () => undefined, removeOrder: () => undefined },
    botEventDb: {
      createData: async (doc: Row) => {
        events.push(doc)
        return { status: StatusEnum.ok }
      },
    },
    startMethod: () => 'id',
    endMethod: () => undefined,
    handleLog: () => undefined,
    handleWarn: () => undefined,
    handleDebug: () => undefined,
    handleErrors: () => undefined,
    handleOrderErrors: () => undefined,
    emit: () => undefined,
    setOrdersToRedis: () => undefined,
    setOrderByStatus: () => undefined,
    removeOrderByStatus: () => undefined,
    setOrderByDeal: () => undefined,
    removeOrderByDeal: () => undefined,
    markDealStartBlocked: async () => undefined,
    needToSendOrder: () => true,
    isComplianceGateable: () => false,
    isErrorNotEnoughBalance: () => false,
    getErrorSubType: () => null,
    getNotEnoughOrdersIdByOrder: () => 'x',
    getUserFee: async () => ({ maker: 0.0002, taker: 0.0005 }),
    getExchangeInfo: async (symbol: string) => pairs[symbol] ?? null,
  })
  for (const [name, value] of Object.entries({
    hedge: false,
    isRealBinanceFutures: false,
    serviceRestart: false,
    secondRestart: false,
    ignoreErrors: false,
  })) {
    Object.defineProperty(bot, name, { value, configurable: true })
  }
  return bot
}

/** Send one order and return [sent quantity, event quantity]. */
const sendAndRead = async (bot: any, order: Row) => {
  await bot.sendOrderToExchange(makeOrder(order))
  expect(bot.venueCalls, 'the order must reach the venue').to.have.length(1)
  const created = bot.events.filter((e: Row) =>
    `${e.description}`.startsWith('Order created'),
  )
  expect(created, 'one "Order created" event').to.have.length(1)
  const m = /quantity: ([^,]+),/.exec(created[0].description)
  return [bot.venueCalls[0].quantity, m?.[1]] as const
}

describe('the "Order created" event states the base size (spec 457)', function () {
  // One ts-node compile of a large module.
  this.timeout(180000)

  it('§4.1 okxLinear: 0.1 ZEC sent as 10 contracts is reported as 0.1', async () => {
    const [sent, stated] = await sendAndRead(makeBot(ExchangeEnum.okxLinear), {})
    expect(sent, 'venue still gets contracts').to.equal(10)
    expect(stated).to.equal('0.1')
  })

  it('§4.1 KuCoin futures: 0.005 BTC sent as 5 lots is reported as 0.005', async () => {
    const [sent, stated] = await sendAndRead(
      makeBot(ExchangeEnum.kucoinLinear),
      {
        symbol: 'XBTUSDTM',
        exchange: ExchangeEnum.kucoinLinear,
        origQty: '0.005',
        price: '60000',
        origPrice: '60000',
      },
    )
    expect(sent, 'venue still gets lots').to.equal(5)
    expect(stated).to.equal('0.005')
  })

  it('§4.1 coin-margined: a 0.01 BTC base order sent as 6 contracts is reported as 0.01', async () => {
    const [sent, stated] = await sendAndRead(
      makeBot(ExchangeEnum.binanceCoinm, { futures: true, coinm: true }),
      {
        symbol: 'BTCUSD_PERP',
        exchange: ExchangeEnum.binanceCoinm,
        origQty: '0.01',
        price: '60000',
        origPrice: '60000',
      },
    )
    expect(sent, 'venue still gets contracts').to.equal(6)
    expect(stated).to.equal('0.01')
  })

  it('§4.1 a Bybit market buy sent as a quote amount is reported in base', async () => {
    const [sent, stated] = await sendAndRead(
      makeBot(ExchangeEnum.bybit, { futures: false }),
      {
        symbol: 'ZECUSDT',
        exchange: ExchangeEnum.bybit,
        side: 'BUY',
        type: 'MARKET',
        origQty: '0.1',
        price: '706.32',
        origPrice: '706.32',
        positionSide: undefined,
      },
    )
    expect(sent, 'venue still gets the quote amount').to.equal(70.63)
    expect(stated).to.equal('0.1')
  })

  it('§4.2 a venue sized in base states the same number as before', async () => {
    const [sent, stated] = await sendAndRead(
      makeBot(ExchangeEnum.binance, { futures: false }),
      {
        symbol: 'ZECUSDT',
        exchange: ExchangeEnum.binance,
        origQty: '0.25',
        positionSide: undefined,
      },
    )
    expect(`${sent}`).to.equal('0.25')
    expect(stated).to.equal('0.25')
  })
})
