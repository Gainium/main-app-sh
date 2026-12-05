process.env.NODE_ENV = 'testing'

/**
 * Spec `349`: a plain DCA spot SHORT close below the venue minimum was booked
 * flat and the base it sold was never bought back; and the entry, meant to be
 * sized so its take-profit clears the minimum (spec `309` §4.1), was raised by
 * one base step, which on a cheap coin is worth a fraction of a cent.
 *
 * Recorded shape (synthetic ids): binance spot, 0.01 base step, 5 USDT
 * minimum, 0.0001 tick, 0.1 % fee, 2 % take-profit, a 52.98 base-sized MARKET
 * entry. The entry sold 53.32 at 0.0937 for 4.996 USDT; at the take-profit
 * level (0.0916) the 53.32 buy-back is worth 4.88 and was refused.
 *
 * Drives the REAL `getBaseOrder`, and `closeDealById` -> `prepareTpOrder` ->
 * `getTPOrder` with the real carry bookkeeping, over a minimal base class. The
 * venue send and `closeDeal` are recorded, not executed.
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

const BOT_ID = '000000000000000000000349'
const PAIR = 'XYZUSDT'
const FEE = { maker: 0.001, taker: 0.001 }
const SOLD_AT = 0.0937
const TP_LEVEL = 0.0916

const INFO: any = {
  pair: PAIR,
  baseAsset: { minAmount: 0.01, step: 0.01, name: 'XYZ', maxAmount: 0 },
  quoteAsset: { minAmount: 5, step: 0.01, name: 'USDT', precision: 2 },
  priceAssetPrecision: 4,
  maxOrders: 200,
}

const settings: any = {
  useTp: true,
  useMultiTp: false,
  useMultiSl: false,
  trailingTp: false,
  dealCloseCondition: 'tp',
  dealCloseConditionSL: 'tp',
  multiTp: [],
  tpPerc: '2',
  slPerc: '0',
  baseOrderSize: '52.98',
  baseOrderPrice: '0',
  orderSizeType: OrderSizeTypeEnum.base,
  startOrderType: OrderTypeEnum.market,
  useLimitPrice: false,
  strategy: StrategyEnum.short,
  futures: false,
  coinm: false,
  useDca: true,
  useRiskReward: false,
  indicators: [],
  pair: [PAIR],
  closeDealType: CloseDCATypeEnum.closeByMarket,
}

/** A SHORT deal that sold `sold` at {@link SOLD_AT}, keeping its proceeds. */
const makeDeal = (n: number, sold: number): any => ({
  _id: `bbbbbbbbbbbbbbbbbbbb${String(n).padStart(4, '0')}`,
  botId: BOT_ID,
  status: 'open',
  strategy: 'SHORT',
  symbol: { symbol: PAIR, baseAsset: 'XYZ', quoteAsset: 'USDT' },
  size: sold,
  tpHistory: [],
  reduceFunds: [],
  funds: [],
  lastPrice: SOLD_AT,
  avgPrice: SOLD_AT,
  initialPrice: SOLD_AT,
  levels: { all: 1, complete: 1 },
  profit: { total: 0, totalUsd: 0 },
  initialBalances: { base: 700, quote: 0 },
  currentBalances: { base: 700 - sold, quote: sold * SOLD_AT * 0.999 },
  updateTime: Date.now() - 3600000,
})

const sellFor = (deal: any, sold: number): any => ({
  dealId: deal._id,
  typeOrder: 'dealStart',
  type: 'MARKET',
  status: 'FILLED',
  side: 'SELL',
  executedQty: `${sold}`,
  origQty: `${sold}`,
  price: `${SOLD_AT}`,
  cummulativeQuoteQty: `${sold * SOLD_AT}`,
  orderId: '1',
  clientOrderId: `${deal._id}-BO`,
  newClientOrderId: `${deal._id}-BO`,
  updateTime: Date.now() - 3600000,
})

let Helper: any

const makeBot = (market = TP_LEVEL) => {
  let current: { deal: any; orders: any[] } | undefined
  const sent: any[] = []
  const closedWithoutOrder: string[] = []
  const writes: any[] = []
  const logs: string[] = []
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
      exchangeUUID: '00000000-0000-0000-0000-000000000349',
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
    setDeal(deal: any, orders: any[]) {
      current = { deal, orders }
    }
    getDeal(id: string) {
      return current && id === current.deal._id
        ? { deal: current.deal, initialOrders: [], currentOrders: [] }
        : undefined
    }
    getOrdersByStatusAndDealId({ status, dealId }: any = {}) {
      const wanted = status ? [status].flat() : undefined
      return (current?.orders ?? []).filter(
        (o: any) =>
          (!dealId || o.dealId === dealId) &&
          (!wanted || wanted.includes(o.status)),
      )
    }
    findBaseOrderByDeal(id: string) {
      return (current?.orders ?? []).find(
        (o: any) => o.dealId === id && o.typeOrder === 'dealStart',
      )
    }
    async getAggregatedSettings() {
      return settings
    }
    async getExchangeInfo() {
      return INFO
    }
    async getUserFee() {
      return FEE
    }
    async baseAssetPrecision() {
      return 2
    }
    async getLatestPrice() {
      return market
    }
    // spec 374: the close path prices through getFreshPrice
    async getFreshPrice() {
      return market
    }
    async getUsdRate() {
      return 1
    }
    async profitBase() {
      return false
    }
    getPendingReduceFunds() {
      return { base: 0, quote: 0 }
    }
    currentDealFeeIsThirdAssetOnly() {
      return false
    }
    updateDealBalances() {}
    getOrderId(prefix: string) {
      return `${prefix}-349`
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
      sent.push(grid)
      return { ...grid, clientOrderId: grid.newClientOrderId, status: 'NEW' }
    }
    async closeDeal(_botId: string, dealId: string, order?: any) {
      if (!order) {
        closedWithoutOrder.push(dealId)
      }
    }
    updateData(d: any) {
      writes.push(d)
    }
    emit() {}
    handleLog(m: string) {
      logs.push(m)
    }
    handleDebug() {}
    handleWarn() {}
    handleErrors() {}
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  const bot: any = new (TestBot as any)()
  return { bot, sent, closedWithoutOrder, writes, logs }
}

const closeDeal = async (bot: any, deal: any, sold: number) => {
  bot.setDeal(deal, [sellFor(deal, sold)])
  await bot.closeDealById(
    BOT_ID,
    deal._id,
    CloseDCATypeEnum.closeByMarket,
    true,
    false,
    false,
    false,
    '',
    undefined,
    false,
  )
}

const carried = (bot: any) =>
  (bot.data.shortCloseCarry ?? []).find((c: any) => c.symbol === PAIR)?.base ??
  0

describe('a plain DCA spot SHORT close below the venue minimum (spec 349)', () => {
  before(function () {
    // One ts-node compile of a 35k-line module.
    this.timeout(180000)
    Helper = createRequire(__filename)('../dcaHelper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  it('§1.4 the recorded deal: closed without an order, its 53.32 carried and logged', async () => {
    const { bot, sent, closedWithoutOrder, writes, logs } = makeBot()
    const deal = makeDeal(1, 53.32)
    await closeDeal(bot, deal, 53.32)
    expect(sent, 'no close the venue would refuse').to.have.length(0)
    expect(closedWithoutOrder).to.include(deal._id)
    expect(carried(bot), 'the unbought base is carried').to.be.closeTo(
      53.32,
      1e-9,
    )
    expect(writes.at(-1)).to.have.property('shortCloseCarry')
    expect(logs.join('\n')).to.include('Carried to the next close: 53.32')
  })

  it('§1.5 the next close buys back part of the carry, within its own proceeds', async () => {
    const { bot, sent } = makeBot()
    bot.data.shortCloseCarry = [{ symbol: PAIR, base: 53.32 }]
    const deal = makeDeal(2, 60)
    await closeDeal(bot, deal, 60)
    expect(sent).to.have.length(1)
    const close = sent[0]
    expect(close.side).to.equal('BUY')
    const ownBuy = 60 / 0.999
    expect(close.qty, 'buys more than its own part').to.be.greaterThan(
      ownBuy + 0.5,
    )
    expect(
      close.qty * close.price,
      'never spends more than the deal raised',
    ).to.be.at.most(deal.currentBalances.quote * 0.999 + 1e-9)
    const before = carried(bot)
    bot.settleShortCloseCarry(
      { deal },
      { executedQty: `${close.qty}`, origQty: `${close.qty}` },
    )
    const repaid = before - carried(bot)
    expect(repaid, 'the fill repays the carry').to.be.greaterThan(0.5)
    expect(carried(bot), 'what did not fit stays carried').to.be.greaterThan(0)
  })

  it('§1.6 unchanged: a close that clears the minimum with no carry buys its own part', async () => {
    const { bot, sent } = makeBot()
    const deal = makeDeal(3, 60)
    await closeDeal(bot, deal, 60)
    expect(sent).to.have.length(1)
    expect(sent[0].qty).to.be.closeTo(60 / 0.999, 0.011)
    expect(bot.data.shortCloseCarry ?? []).to.deep.equal([])
  })
})

describe('a spot SHORT entry is sized so its take-profit clears the minimum (spec 349)', () => {
  before(function () {
    this.timeout(180000)
    if (!Helper) {
      Helper = createRequire(__filename)('../dcaHelper').default(
        class {
          math = new MathHelper()
          constructor(..._a: any[]) {}
        } as any,
      )
    }
  })

  it('§1.3 the recorded entry: raised until the take-profit getTPOrder prices clears 5 USDT', async () => {
    const { bot } = makeBot(SOLD_AT)
    const order = await bot.getBaseOrder(PAIR)
    expect(order, 'an entry was built').to.not.equal(undefined)
    const qty = +order.origQty
    // getTPOrder: round(avg x (1 - tp) x (1 - 2 x fee), tick)
    const tpPrice = +(SOLD_AT * 0.98 * 0.998).toFixed(4)
    expect(tpPrice).to.equal(TP_LEVEL)
    expect(
      qty * tpPrice,
      `entry ${qty} leaves a ${qty * tpPrice} take-profit`,
    ).to.be.at.least(5)
    // Not raised past what the minimum needs (plus the 0.5 % headroom).
    expect(qty * tpPrice).to.be.below(5 * 1.005 + 0.01 * tpPrice + 1e-9)
  })
})
