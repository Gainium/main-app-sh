process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec
 * `488.order-events-say-when-a-close-is-a-stop-loss`.
 *
 * A stop-loss close and a take profit share the `D-TP` id prefix, and the
 * order events stated nothing else about the purpose of the order. Drives the
 * REAL `sendOrderToExchange` and `processOrderQueue` off the prototype and
 * reads the event text they write.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { StatusEnum, ExchangeEnum, BotMarginTypeEnum } from '../../types'
import MainBot from './main'
import { MathHelper } from '../utils/math'

type Row = Record<string, any>

const CLIENT_ID = 'D-TP-orderEventStopLossFlag00001'
const pair: Row = {
  pair: 'BTCUSDT',
  priceAssetPrecision: 2,
  baseAsset: {
    name: 'BTC',
    minAmount: 0.000001,
    step: 0.000001,
    maxMarketAmount: 1e9,
  },
  quoteAsset: { name: 'USDT', minAmount: 1, precision: 2 },
}

const makeOrder = (over: Row = {}) => ({
  clientOrderId: CLIENT_ID,
  symbol: 'BTCUSDT',
  side: 'BUY',
  type: 'LIMIT',
  status: 'NEW',
  orderId: '-1',
  origQty: '0.007857',
  executedQty: '0',
  price: '46200',
  origPrice: '46200',
  exchange: ExchangeEnum.binance,
  typeOrder: 'dealTP',
  dealId: '69f0000000000000000000d1',
  reduceOnly: false,
  positionSide: 'BOTH',
  updateTime: 1797775212000,
  transactTime: 1797775212000,
  ...over,
})

const ok = (result: unknown = null) => ({
  status: StatusEnum.ok,
  reason: null,
  data: { result },
})

const makeBot = (futures = false) => {
  const bot: any = Object.create(MainBot.prototype)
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
      createData: async (doc: Row) => ok(doc),
      updateData: async () => ok(),
      readData: async () => ok(),
      deleteManyData: async () => ({ ...ok(), reason: 'Deleted: 0 records' }),
    },
    events,
    data: {
      exchange: ExchangeEnum.binance,
      exchangeUUID: '',
      paperContext: false,
      settings: { leverage: 1, marginType: BotMarginTypeEnum.cross, futures },
      flags: [],
      notEnoughBalance: undefined,
    },
    exchange: {
      openOrder: async (req: any) => ({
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
    getExchangeInfo: async () => pair,
  })
  for (const name of [
    'hedge',
    'isRealBinanceFutures',
    'serviceRestart',
    'secondRestart',
    'ignoreErrors',
  ]) {
    Object.defineProperty(bot, name, { value: false, configurable: true })
  }
  return bot
}

const createdText = async (order: Row, futures = false): Promise<string> => {
  const bot = makeBot(futures)
  await bot.sendOrderToExchange(makeOrder(order))
  const texts = bot.events
    .map((e: Row) => `${e.description}`)
    .filter((d: string) => d.startsWith('Order created'))
  expect(texts, 'one "Order created" event').to.have.length(1)
  return texts[0]
}

const filledText = async (order: Row): Promise<string> => {
  const bot = makeBot()
  const row = makeOrder({
    status: 'FILLED',
    orderId: '3170000000000000001',
    executedQty: '0.007836',
    ...order,
  })
  Object.assign(bot, {
    lockProcessQueueMethod: false,
    processedOrders: new Map(),
    getOrderStatus: () => row.clientOrderId,
    convertExecutionReportToOrder: async () => row,
    saveOrderToDb: async () => undefined,
    updateOrderOnDb: async () => undefined,
    fillPartiallyFilledOrder: async (o: Row) => o,
    orderQueue: [
      {
        symbol: row.symbol,
        orderStatus: 'FILLED',
        totalTradeQuantity: '0.007836',
        orderId: row.orderId,
        side: row.side,
      },
    ],
  })
  let filled = 0
  await bot.processOrderQueue(bot.botId, async () => {
    filled++
  })
  expect(filled, 'the fill is still handled').to.equal(1)
  const texts = bot.events
    .map((e: Row) => `${e.description}`)
    .filter((d: string) => d.startsWith('Order filled'))
  expect(texts, 'one "Order filled" event').to.have.length(1)
  return texts[0]
}

const CREATED = `Order created, orderId: ${CLIENT_ID}, symbol: BTCUSDT, side: BUY, quantity: 0.007857, price: 46200, type: LIMIT`

describe('order events say when a close is a stop loss (spec 488)', function () {
  this.timeout(180000)

  it('§4.1 §4.3 "Order created" ends with the flag, the rest unchanged', async () => {
    expect(await createdText({ sl: true })).to.equal(`${CREATED}, sl: true`)
    expect(await createdText({ sl: false })).to.equal(`${CREATED}, sl: false`)
  })

  it('§4.1 on futures the flag follows the position side', async () => {
    expect(await createdText({ sl: true }, true)).to.match(
      /, reduce: false, position side: BOTH, sl: true$/,
    )
  })

  it('§4.2 "Order filled" carries the flag after the id', async () => {
    expect(await filledText({ sl: true })).to.equal(
      `Order filled: ${CLIENT_ID} (sl: true)`,
    )
    expect(await filledText({ sl: false })).to.equal(
      `Order filled: ${CLIENT_ID} (sl: false)`,
    )
  })

  it('§4.4 a close that does not state sl gets no flag', async () => {
    expect(await createdText({})).to.equal(CREATED)
    expect(await filledText({})).to.equal(`Order filled: ${CLIENT_ID}`)
  })

  it('§4.4 an entry and a reduce of the deal get no flag', async () => {
    for (const over of [
      { typeOrder: 'dealRegular', sl: false },
      { reduceFundsId: 'r1', sl: false },
    ]) {
      expect(await createdText(over)).to.equal(CREATED)
      expect(await filledText(over)).to.equal(`Order filled: ${CLIENT_ID}`)
    }
  })
})
