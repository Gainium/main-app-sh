process.env.NODE_ENV = 'testing'

/**
 * Spec `443`: a spot SHORT close sizes the buy-back from booked plus queued
 * entry fills. The quote that caps the buy-back counts the proceeds of entry
 * fills still queued for booking (spec `238`) as well as the booked ones.
 *
 * Shape (illustrative figures, synthetic ids): spot SHORT, profit in base,
 * trailing take profit closing at market 49000. The base order sold 0.001 for
 * 50; a DCA order sold 0.002 for 100 and is FILLED with its `updateDeal` still
 * queued. The close buys back at least 0.003.
 *
 * Drives the REAL `closeDealById` -> `prepareTpOrder` -> `getTPOrder` over a
 * minimal base class. The venue send and `closeDeal` are captured.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import {
  CloseDCATypeEnum,
  ExchangeEnum,
  OrderSizeTypeEnum,
  OrderTypeEnum,
  StrategyEnum,
} from '../../../types'
import { MathHelper } from '../../utils/math'
import { createRequire } from 'module'

const BOT_ID = '000000000000000000000443'
const PAIR = 'BTCUSDT'
const FEE = { maker: 0.001, taker: 0.001 }
const MARKET = 49000
const BO = { qty: 0.001, quote: 50 }
const SO = { qty: 0.002, quote: 100 }

const INFO: any = {
  pair: PAIR,
  baseAsset: { minAmount: 0.00001, step: 0.00001, name: 'BTC', maxAmount: 0 },
  quoteAsset: { minAmount: 5, step: 0.01, name: 'USDT', precision: 2 },
  priceAssetPrecision: 2,
  maxOrders: 200,
}

const settings: any = {
  useTp: true,
  useMultiTp: false,
  useMultiSl: false,
  trailingTp: true,
  trailingTpPerc: '0.5',
  dealCloseCondition: 'tp',
  dealCloseConditionSL: 'tp',
  multiTp: [],
  tpPerc: '1',
  slPerc: '0',
  baseOrderSize: '0.001',
  baseOrderPrice: '0',
  orderSizeType: OrderSizeTypeEnum.base,
  startOrderType: OrderTypeEnum.limit,
  useLimitPrice: false,
  strategy: StrategyEnum.short,
  profitCurrency: 'base',
  futures: false,
  coinm: false,
  useDca: true,
  useRiskReward: false,
  indicators: [],
  pair: [PAIR],
  closeDealType: CloseDCATypeEnum.closeByMarket,
}

const DEAL_ID = 'cccccccccccccccccccc0443'

/** Only the base order is booked; the DCA order's fill is still queued. */
const makeDeal = (): any => ({
  _id: DEAL_ID,
  botId: BOT_ID,
  status: 'open',
  strategy: 'SHORT',
  symbol: { symbol: PAIR, baseAsset: 'BTC', quoteAsset: 'USDT' },
  size: BO.qty,
  tpHistory: [],
  reduceFunds: [],
  funds: [],
  lastPrice: MARKET,
  avgPrice: BO.quote / BO.qty,
  initialPrice: BO.quote / BO.qty,
  levels: { all: 10, complete: 1 },
  profit: { total: 0, totalUsd: 0 },
  initialBalances: { base: 0.1, quote: 0 },
  currentBalances: { base: 0.1 - BO.qty, quote: BO.quote * 0.999 },
  updateTime: Date.now() - 3600000,
})

const sell = (id: string, typeOrder: string, f: typeof BO): any => ({
  dealId: DEAL_ID,
  typeOrder,
  type: 'LIMIT',
  status: 'FILLED',
  side: 'SELL',
  executedQty: `${f.qty}`,
  origQty: `${f.qty}`,
  price: `${f.quote / f.qty}`,
  cummulativeQuoteQty: `${f.quote}`,
  orderId: id,
  clientOrderId: `${DEAL_ID}-${id}`,
  newClientOrderId: `${DEAL_ID}-${id}`,
  updateTime: Date.now() - 3600000,
})

let Helper: any

const makeBot = (market = MARKET, info = INFO) => {
  const deal = makeDeal()
  const orders = [sell('BO', 'dealStart', BO), sell('RO', 'dealRegular', SO)]
  const sent: any[] = []
  class TestBot extends Helper {
    public math = new MathHelper()
    public pendingClose = new Set<string>()
    public orders = new Map()
    public exchange = {}
    public allowToPlaceOrders = new Map()
    public closeDealTimer = new Map()
    public dealTimersMap = new Map()
    public startTimeoutTime = new Map()
    public loadingComplete = true
    public isLong = false
    public futures = false
    public coinm = false
    public hedge = false
    public combo = false
    public kucoinSpot = false
    public zeroFee = false
    public isBitget = false
    public hyperliquid = false
    public useCompountReduce = false
    public tpAr = false
    public slAr = false
    public scaleAr = false
    public botId = BOT_ID
    public userId = '000000000000000000000002'
    public botType = 'dca'
    public orderStatuses = ['NEW', 'PARTIALLY_FILLED']
    public botEventDb: any = { createData: () => undefined }
    public data: any = {
      exchange: ExchangeEnum.binance,
      exchangeUUID: '00000000-0000-0000-0000-000000000443',
      settings,
      flags: [],
      paperContext: false,
    }
    shouldProceed() {
      return true
    }
    async getBalancesFromExchange() {
      return { status: 'OK', data: [] }
    }
    getDeal(id: string) {
      return id === DEAL_ID
        ? { deal, initialOrders: [], currentOrders: [] }
        : undefined
    }
    getOrdersByStatusAndDealId({ status, dealId }: any = {}) {
      const wanted = status ? [status].flat() : undefined
      return orders.filter(
        (o: any) =>
          (!dealId || o.dealId === dealId) &&
          (!wanted || wanted.includes(o.status)),
      )
    }
    findBaseOrderByDeal() {
      return orders[0]
    }
    async getAggregatedSettings() {
      return settings
    }
    async getExchangeInfo() {
      return info
    }
    async getUserFee() {
      return FEE
    }
    async baseAssetPrecision() {
      return 5
    }
    async getLatestPrice() {
      return market
    }
    async getFreshPrice() {
      return market
    }
    async getUsdRate() {
      return 1
    }
    async profitBase() {
      return true
    }
    getPendingReduceFunds() {
      return { base: 0, quote: 0 }
    }
    currentDealFeeIsThirdAssetOnly() {
      return false
    }
    updateDealBalances() {}
    getOrderId(prefix: string) {
      return `${prefix}-443`
    }
    async clearDealTimer() {}
    saveDeal() {
      return Promise.resolve()
    }
    async cancelAllOrder() {
      return []
    }
    async closeSupersededByFill() {
      return false
    }
    async reconcileDealPosition() {
      return false
    }
    async sendGridToExchange(grid: any) {
      sent.push({ ...grid })
      return { ...grid, clientOrderId: grid.newClientOrderId, status: 'NEW' }
    }
    async closeDeal() {}
    updateData() {}
    emit() {}
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    handleErrors() {}
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  const bot: any = new (TestBot as any)()
  return { bot, deal, orders, sent }
}

const close = (bot: any) =>
  bot.closeDealById(
    BOT_ID,
    DEAL_ID,
    CloseDCATypeEnum.closeByMarket,
    true,
    false,
    false,
    false,
    '',
    undefined,
    false,
  )

describe('a spot SHORT close counts queued entry fills in its quote cap (spec 443)', () => {
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('../dcaHelper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  it('§1.1 a queued DCA order fill is bought back too', async () => {
    const { bot, sent, orders } = makeBot()
    bot.ordersInBetweenUpdates.add(orders[1].clientOrderId)
    await close(bot)
    expect(sent).to.have.length(1)
    expect(sent[0].side).to.equal('BUY')
    expect(
      +sent[0].qty,
      'buys back the DCA order fill as well as the base order',
    ).to.be.at.least(BO.qty + SO.qty)
    expect(
      sent[0].qty * MARKET,
      'never spends more than the deal raised',
    ).to.be.at.most((BO.quote + SO.quote) * 0.999 + 1e-9)
  })

  it('§1.3 unchanged: a fill already booked is not counted twice', async () => {
    const { bot, sent, deal, orders } = makeBot()
    deal.currentBalances = {
      base: 0.1 - BO.qty - SO.qty,
      quote: (BO.quote + SO.quote) * 0.999,
    }
    bot.dealUpdateOrders.set(DEAL_ID, new Set([orders[1].clientOrderId]))
    bot.ordersInBetweenUpdates.add(orders[1].clientOrderId)
    await close(bot)
    expect(sent).to.have.length(1)
    expect(sent[0].qty * MARKET).to.be.at.most(
      (BO.quote + SO.quote) * 0.999 + 1e-9,
    )
  })

  it('§1.3 unchanged: with nothing queued the cap is the booked quote', async () => {
    const { bot, sent } = makeBot()
    await close(bot)
    expect(sent).to.have.length(1)
    expect(+sent[0].qty).to.be.at.most(0.00102)
  })
})

/**
 * Spec `475`. The deal sold 0.001 for 50 and the market is at 52000, where 50
 * buys back less than 0.001.
 */
describe('a spot SHORT limit close is capped at the price it is sent at (spec 475)', () => {
  const RISEN = 52000
  const booked = BO.quote * 0.999 * 0.999
  const closeAt = (bot: any, closeType: CloseDCATypeEnum, price: number) =>
    bot.closeDealById(
      BOT_ID,
      DEAL_ID,
      closeType,
      true,
      false,
      false,
      false,
      `${price}`,
      undefined,
      false,
    )

  before(function () {
    this.timeout(180000)
    Helper ??= createRequire(__filename)('../dcaHelper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  it('§1.2 a limit below the market buys back all that was sold', async () => {
    const { bot, sent } = makeBot(RISEN)
    await closeAt(bot, CloseDCATypeEnum.closeByLimit, 49000)
    expect(sent).to.have.length(1)
    expect(sent[0].price).to.equal(49000)
    expect(+sent[0].qty).to.be.at.least(BO.qty)
    expect(sent[0].qty * 49000).to.be.at.most(booked)
  })

  it('§1.2 a limit above the market is capped at the market', async () => {
    const { bot, sent } = makeBot(RISEN)
    await closeAt(bot, CloseDCATypeEnum.closeByLimit, 53000)
    expect(sent).to.have.length(1)
    expect(+sent[0].qty).to.equal(0.00095)
  })

  it('§1.3 unchanged: a market close with a nominal price is capped at the market', async () => {
    const { bot, sent } = makeBot(RISEN)
    await closeAt(bot, CloseDCATypeEnum.closeByMarket, 49000)
    expect(sent).to.have.length(1)
    expect(+sent[0].qty).to.equal(0.00095)
  })

  it('§1.2 the exchange minimum is checked at the price that is sent', async () => {
    const { bot, sent } = makeBot(RISEN, {
      ...INFO,
      // 0.00101 is worth 49.49 at the limit and 52.52 at the market
      quoteAsset: { ...INFO.quoteAsset, minAmount: 49.7 },
    })
    await closeAt(bot, CloseDCATypeEnum.closeByLimit, 49000)
    expect(sent).to.have.length(0)
  })

  it('§1.2 a combo limit close is capped at its price too', async () => {
    const { bot, sent } = makeBot(RISEN)
    bot.combo = true
    bot.getTPOrder = async () => [
      { qty: BO.qty, price: RISEN, side: 'BUY', type: 'LIMIT' },
    ]
    await closeAt(bot, CloseDCATypeEnum.closeByLimit, 49000)
    expect(sent).to.have.length(1)
    expect(+sent[0].qty).to.equal(BO.qty)
  })
})
