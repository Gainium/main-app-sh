process.env.NODE_ENV = 'testing'

/**
 * Spec 465 — an add-funds or reduce-funds order records the amount, asset and
 * type it was asked for, also when the venue refuses it.
 *
 * Drives the REAL `addDealFunds` / `reduceDealFunds`, `sendOrderToExchange`
 * and `saveOrderToDb` on an `Object.create`-d DCA helper. The venue refuses
 * every order. Rows pass through the REAL mongoose order model, so a field the
 * strict schema does not declare is lost here as it is in the database.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  AddFundsTypeEnum,
  BotMarginTypeEnum,
  BotType,
  ExchangeEnum,
  OrderSizeTypeEnum,
  StatusEnum,
} from '../../types'
import models from '../db/model'
import { MathHelper } from '../utils/math'
import MainBot from './main'
import createDCABotHelper from './dcaHelper'

const Helper: any = createDCABotHelper(MainBot as any)

type Row = Record<string, any>

const SYMBOL = 'BTCUSDT'
const REFUSAL = 'The order value is above the maximum'

const throughSchema = (doc: Row): Row =>
  new (models.order as any)(doc).toObject()

const makeBot = () => {
  const rows = new Map<string, Row>()
  const info: string[] = []
  const bot: any = Object.create(Helper.prototype)
  const deal = {
    deal: {
      _id: 'd',
      status: 'open',
      avgPrice: 100,
      initialPrice: 100,
      symbol: { symbol: SYMBOL, baseAsset: 'BTC', quoteAsset: 'USDT' },
      currentBalances: { base: 10, quote: 100000 },
      initialBalances: { base: 0, quote: 101000 },
      levels: { all: 1, complete: 1 },
    } as Row,
    initialOrders: [],
    currentOrders: [],
    previousOrders: [],
  }
  Object.assign(bot, {
    botId: '000000000000000000000465',
    userId: '000000000000000000000001',
    botType: BotType.dca,
    math: new MathHelper(),
    orders: new Map(),
    orderStatuses: ['NEW', 'PARTIALLY_FILLED'],
    ordersKeys: new Set(),
    canceledMap: new Map(),
    unknownOrderInFlight: new Map(),
    data: {
      exchange: ExchangeEnum.binance,
      exchangeUUID: '',
      paperContext: false,
      settings: { leverage: 1, marginType: BotMarginTypeEnum.cross },
      flags: [],
    },
    ordersDb: {
      createData: async (doc: Row) => {
        rows.set(doc.clientOrderId, throughSchema(doc))
        return { status: StatusEnum.ok, reason: null, data: { result: doc } }
      },
      updateData: async (filter: Row, update: Row) => {
        const { $unset: _unset, $set, ...rest } = update
        const row = rows.get(filter.clientOrderId)
        if (row) {
          rows.set(
            filter.clientOrderId,
            throughSchema({ ...row, ...rest, ...$set }),
          )
        }
        return { status: StatusEnum.ok, reason: null, data: { result: null } }
      },
      deleteManyData: async () => ({ status: StatusEnum.ok, reason: '' }),
    },
    exchange: {
      openOrder: async () => ({
        status: StatusEnum.notok,
        reason: REFUSAL,
        data: null,
      }),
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
    botEventDb: { createData: async () => ({ status: StatusEnum.ok }) },
    startMethod: () => 'id',
    endMethod: () => undefined,
    handleLog: (m: string) => {
      info.push(m)
    },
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
    getErrorSubType: () => 'Uncategorized',
    getNotEnoughOrdersIdByOrder: () => 'x',
    convertOrderExecutedQty: async (o: Row) => o.executedQty,
    getUserFee: async () => ({ maker: 0, taker: 0 }),
    getOrderId: (p: string) => `${p}-1`,
    getDeal: () => deal,
    getOrdersByStatusAndDealId: () => [],
    primeCancelBatch: async () => undefined,
    clearCancelBatch: () => undefined,
    rebuildFoundTpFilled: () => false,
    placeTpAgain: async () => undefined,
    getLatestPrice: async () => 100,
    getTPOrder: async () => [{ qty: 10 }],
    getExchangeInfo: async () => ({
      pair: SYMBOL,
      priceAssetPrecision: 2,
      baseAsset: {
        name: 'BTC',
        maxMarketAmount: 1e12,
        step: 0.001,
        minAmount: 0.001,
      },
      quoteAsset: { name: 'USDT', minAmount: 5 },
    }),
  })
  for (const [name, value] of Object.entries({
    isBitget: false,
    futures: false,
    coinm: false,
    isLong: true,
    hedge: false,
    sizedInContracts: false,
    isRealBinanceFutures: false,
    kucoinFutures: false,
    kucoinFullFutures: false,
    currentLeverage: 1,
    serviceRestart: false,
    secondRestart: false,
    ignoreErrors: false,
  })) {
    Object.defineProperty(bot, name, { value, configurable: true })
  }
  return { bot, rows, info }
}

const request = {
  qty: '250',
  asset: OrderSizeTypeEnum.quote,
  type: AddFundsTypeEnum.fixed,
}

for (const [method, field, label] of [
  ['addDealFunds', 'addFundsRequest', 'Add funds | Received'],
  ['reduceDealFunds', 'reduceFundsRequest', 'Reduce funds | Received'],
] as const) {
  describe(`${method} records the request on its order (spec 465)`, () => {
    it('§1.1.1 §1.1.2 a refused order keeps the amount asked for', async () => {
      const { bot, rows } = makeBot()
      await bot[method](bot.botId, 'd', { ...request, useLimitPrice: false })
      const [row] = [...rows.values()]
      expect(row.status).to.equal('CANCELED')
      expect(row.refusal?.reason).to.equal(REFUSAL)
      expect(row.origQty).to.equal('2.5')
      expect(row[field]).to.deep.equal(request)
    })

    it('§1.1.4 the received request is logged at info level', async () => {
      const { bot, info } = makeBot()
      await bot[method](bot.botId, 'd', { ...request, useLimitPrice: false })
      const line = info.find((m) => m.startsWith(label))
      expect(line).to.include('size: 250, asset: quote, type: fixed')
    })

    it('§1.1.3 a venue answer does not drop it', async () => {
      const { bot } = makeBot()
      const merged = await bot.mergeCommonOrderWithOrder(
        { clientOrderId: 'o', status: 'FILLED' },
        { clientOrderId: 'o', status: 'NEW', [field]: request },
      )
      expect(merged[field]).to.deep.equal(request)
    })
  })
}

describe('orders without a funds request (spec 465)', () => {
  it('get no empty record from the schema', () => {
    const row = throughSchema({ clientOrderId: 'o' })
    expect(row).to.not.have.any.keys('addFundsRequest', 'reduceFundsRequest')
  })
})
