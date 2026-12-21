process.env.NODE_ENV = 'testing'

/**
 * Spec `458`: a spot SHORT take profit covers the executed part of a DCA order
 * that is still working, so a deal closes flat.
 *
 * Recorded shape (synthetic ids): binance spot, 1 base step, 5 USDT minimum,
 * 0.1 % fee. The base order sold 185 at 0.0285; a DCA order of 185 at 0.02907
 * executed 176 and stayed PARTIALLY_FILLED. The take profit was sized from the
 * base order alone (185) and filled. The 176 sold by the part fill were left
 * for the order's cancel answer to buy back, which at about 4.96 USDT was under
 * the 5 USDT minimum and was dropped with only a log line: the account ended
 * 176 short of what the deal started with, and the user saw nothing.
 *
 * Drives the REAL `getTPOrder`, `closeDeal`, `updateDeal`, `sellRemainder`,
 * `processPartiallyFilledOrder` and `resizeTpForPartFillNow` over a minimal base
 * class; the venue send is recorded. Harness shapes from
 * `tpSoldPartFilledDcaOrder.spec.ts` (spec 449) and
 * `shortDcaCloseBelowMinimum.harness.spec.ts` (spec 349).
 *
 * Run: `TS_NODE_TRANSPILE_ONLY=true npx mocha -r ts-node/register <this file>`
 * from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import {
  CloseDCATypeEnum,
  ExchangeEnum,
  OrderSizeTypeEnum,
  OrderTypeEnum,
  StatusEnum,
  StrategyEnum,
} from '../../../types'
import { MathHelper } from '../../utils/math'
import { createRequire } from 'module'

const DEAL_ID = 'aaaaaaaaaaaaaaaaaaaa0458'
const BOT_ID = 'bbbbbbbbbbbbbbbbbbbb0458'
const PAIR = 'XYZUSDT'
const FEE = { maker: 0.001, taker: 0.001 }
const START_BASE = 6137
const BO_QTY = 185
const BO_PRICE = 0.0285
const SO_PRICE = 0.02907
const TP_PRICE = 0.0282

type Row = Record<string, any>

const row = (
  clientOrderId: string,
  side: 'BUY' | 'SELL',
  typeOrder: string,
  status: string,
  price: number,
  qty: number,
  executedQty = qty,
): Row => ({
  clientOrderId,
  botId: BOT_ID,
  dealId: DEAL_ID,
  symbol: PAIR,
  side,
  type: typeOrder === 'dealStart' ? 'MARKET' : 'LIMIT',
  typeOrder,
  status,
  price: `${price}`,
  origPrice: `${price}`,
  origQty: `${qty}`,
  executedQty: `${executedQty}`,
  cummulativeQuoteQty: `${executedQty * price}`,
  updateTime: 1797337996826,
})

const BO = row('D-BO-base', 'SELL', 'dealStart', 'FILLED', BO_PRICE, BO_QTY)
const part = (executed: number) =>
  row(
    'D-RO-so1',
    'SELL',
    'dealRegular',
    'PARTIALLY_FILLED',
    SO_PRICE,
    185,
    executed,
  )
const tp = (executed: number) =>
  row('D-TP-close', 'BUY', 'dealTP', 'FILLED', TP_PRICE, executed)
/** The close's cancel of the DCA order, answered with what it executed. */
const cancelAnswer = (executed: number): Row => ({
  ...part(executed),
  status: 'CANCELED',
})

const INFO: any = {
  pair: PAIR,
  baseAsset: { minAmount: 1, step: 1, name: 'XYZ', maxAmount: 0 },
  quoteAsset: { minAmount: 5, step: 0.00000001, name: 'USDT', precision: 8 },
  priceAssetPrecision: 5,
  maxOrders: 200,
}

const settings: any = {
  name: 'bot',
  type: 'regular',
  useTp: true,
  useMultiTp: false,
  useMultiSl: false,
  trailingTp: false,
  dealCloseCondition: 'tp',
  dealCloseConditionSL: 'tp',
  multiTp: [],
  tpPerc: '1',
  slPerc: '0',
  baseOrderSize: '185',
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

let Helper: any

const makeBot = (partExecuted: number) => {
  const rows: Row[] = [{ ...BO }, part(partExecuted)]
  const boQuote = BO_QTY * BO_PRICE
  const deal: Row = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: 'open',
    strategy: 'SHORT',
    symbol: { symbol: PAIR, baseAsset: 'XYZ', quoteAsset: 'USDT' },
    size: BO_QTY,
    avgPrice: BO_PRICE,
    initialPrice: BO_PRICE,
    lastPrice: BO_PRICE,
    tpHistory: [],
    reduceFunds: [],
    funds: [],
    pendingAddFunds: [],
    levels: { all: 2, complete: 1 },
    commission: 0,
    settings: { avgPrice: BO_PRICE },
    profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    initialBalances: { base: START_BASE, quote: 0 },
    currentBalances: { base: START_BASE - BO_QTY, quote: boQuote * 0.999 },
    assets: { used: { base: 0, quote: 0 }, required: { base: 0, quote: 0 } },
    updateTime: 1795058924657,
  }
  const sent: Row[] = []
  const events: Row[] = []
  const errors: any[][] = []
  const placed: any[] = []
  class TestBot extends Helper {
    public math = new MathHelper()
    public pendingClose = new Set<string>()
    public orders = new Map()
    public deals = new Map()
    public allowToPlaceOrders = new Map()
    public ordersInBetweenUpdates = new Set<string>()
    public dealUpdateOrders = new Map<string, Set<string>>([
      [DEAL_ID, new Set([BO.clientOrderId])],
    ])
    public ownCancels = new Map<string, number>()
    isOwnCancel(id: string | undefined) {
      const at = id ? this.ownCancels.get(id) : undefined
      return at !== undefined && Date.now() - at <= 60 * 60_000
    }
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
    public botId = BOT_ID
    public userId = '000000000000000000000002'
    public botType = 'dca'
    public rows = rows
    public botEventDb: any = { createData: (e: Row) => events.push(e) }
    public data: any = {
      exchange: ExchangeEnum.binance,
      exchangeUUID: '00000000-0000-0000-0000-000000000458',
      settings,
      flags: [],
      paperContext: false,
      profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    }
    dealsDb = {
      readData: async () => ({ status: StatusEnum.ok, data: { result: deal } }),
      updateData: async () => ({ status: StatusEnum.ok, data: null }),
    }
    ordersDb = {
      readData: async () => ({ status: StatusEnum.ok, data: { result: [] } }),
    }
    public full: Row = { deal, initialOrders: [], currentOrders: [] }
    getDeal(id: string) {
      return id === DEAL_ID ? this.full : undefined
    }
    setDeal() {}
    saveDeal() {
      return Promise.resolve()
    }
    getOrdersByStatusAndDealId({ status, dealId }: any = {}) {
      const wanted = status ? [status].flat() : ['NEW', 'PARTIALLY_FILLED']
      return rows.filter(
        (o) => (!dealId || o.dealId === dealId) && wanted.includes(o.status),
      )
    }
    findBaseOrderByDeal() {
      return rows.find((o) => o.typeOrder === 'dealStart')
    }
    async getAggregatedSettings() {
      return settings
    }
    settleShortCloseCarry() {}
    async finishDealFunding() {}
    async profitBase() {
      return false
    }
    async getUserFee() {
      return FEE
    }
    async getCommDeal() {
      return 0
    }
    async getUsdRate() {
      return 1
    }
    async getExchangeInfo() {
      return INFO
    }
    async getLatestPrice() {
      return SO_PRICE
    }
    async getFreshPrice() {
      return SO_PRICE
    }
    async baseAssetPrecision() {
      return 0
    }
    getOrderId(prefix: string) {
      return `${prefix}-${sent.length}`
    }
    convertGridToOrder(grid: any, additional: any) {
      return { ...grid, ...additional, clientOrderId: grid.newClientOrderId }
    }
    async sendGridToExchange(grid: any, additional: any) {
      sent.push({ ...grid, orderType: additional?.type })
      return {
        ...grid,
        clientOrderId: grid.newClientOrderId,
        status: 'FILLED',
        type: additional?.type,
        executedQty: `${grid.qty}`,
        origQty: `${grid.qty}`,
        price: `${SO_PRICE}`,
        updateTime: 1795058934000,
      }
    }
    async getBalancesFromExchange() {
      return { status: 'OK', data: [] }
    }
    async checkAssets() {
      return new Map([
        ['USDT', { free: 1000, locked: 0 }],
        ['XYZ', { free: 6000, locked: 0 }],
      ])
    }
    async handleOrderErrors() {}
    isErrorNotEnoughBalance() {
      return false
    }
    closeDealById() {}
    closeRemainderByLimit() {}
    async cancelOrderOnExchange(o: any) {
      return { ...o, status: 'CANCELED' }
    }
    handleUnknownOrder() {}
    async restoreOrReportRefusedClose() {}
    getPendingReduceFunds() {
      return { base: 0, quote: 0 }
    }
    currentDealFeeIsThirdAssetOnly() {
      return false
    }
    async processDealClose() {
      return false
    }
    async computeObservedFeeLedger() {
      return null
    }
    async createCurrentDealOrders(...args: any[]) {
      placed.push({ createCurrentDealOrders: args })
      return [{ type: 'dealTP', qty: 361, price: TP_PRICE }]
    }
    async placeOrders(...args: any[]) {
      placed.push({ placeOrders: args })
    }
    diffWithTp(findDeal: Row) {
      return { new: findDeal.currentOrders, cancel: [] }
    }
    async processError(...args: any[]) {
      errors.push(args)
    }
    getErrorSubType() {
      return 'x'
    }
    saveProfitToDb() {}
    shouldProceed() {
      return false
    }
    updateUserProfitStep() {}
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
  return { bot, deal, rows, sent, events, errors, placed }
}

const tpQty = async (bot: any, deal: Row) => {
  const tps = await bot.getTPOrder(
    PAIR,
    SO_PRICE,
    [],
    deal.avgPrice,
    deal.initialPrice,
    DEAL_ID,
    deal,
  )
  return (tps as { qty: number }[])[0]?.qty
}

const sweeps = (sent: Row[]) =>
  sent.filter((g) => `${g.newClientOrderId}`.startsWith('D-SR'))

describe('a spot SHORT take profit covers a part-filled DCA order (spec 458)', () => {
  before(function () {
    // One ts-node compile of a 48k-line module.
    this.timeout(180000)
    Helper = createRequire(__filename)('../dcaHelper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  it('§1.1 the recorded deal: the take profit buys back the base order AND the 176 part', async () => {
    const { bot, deal } = makeBot(176)
    const qty = await tpQty(bot, deal)
    // 361 / (1 - 0.001) = 361.36, floored onto the 1-unit grid.
    expect(qty, 'covers 185 + 176').to.equal(361)
  })

  it('§1.1 unchanged: with nothing part-filled it is sized from the base order alone', async () => {
    const { bot, deal, rows } = makeBot(176)
    rows.splice(1, 1)
    expect(await tpQty(bot, deal)).to.equal(185)
  })

  it('§1.2 the recorded deal closes flat and its cancel answer buys back nothing', async () => {
    const { bot, deal, sent } = makeBot(176)
    await bot.closeDeal(BOT_ID, DEAL_ID, tp(361))
    expect(deal.status).to.equal('closed')
    // The venue account: -185 (base order) -176 (part) +361 (take profit).
    expect(START_BASE - BO_QTY - 176 + 361).to.equal(START_BASE)
    expect(
      Math.abs(deal.currentBalances.base - START_BASE),
      `ledger ${deal.currentBalances.base}`,
    ).to.be.below(1)
    expect(bot.dealUpdateOrders.get(DEAL_ID).has('D-RO-so1')).to.equal(true)
    await bot.updateDeal(BOT_ID, cancelAnswer(176))
    expect(sweeps(sent)).to.deep.equal([])
  })

  it('§1.3 a part that grew after the take profit was sized: books what it covered, the rest goes to the late-fill path', async () => {
    const { bot, deal, rows, sent, events, errors } = makeBot(176)
    // The take profit rests at 361; the DCA order executes 4 more before it fills.
    rows[1] = part(180)
    await bot.closeDeal(BOT_ID, DEAL_ID, tp(361))
    expect(deal.status).to.equal('closed')
    expect(
      Math.abs(deal.currentBalances.base - START_BASE),
      `ledger ${deal.currentBalances.base}`,
    ).to.be.below(1)
    expect(bot.dealUpdateOrders.get(DEAL_ID).has('D-RO-so1')).to.equal(true)
    await bot.updateDeal(BOT_ID, cancelAnswer(180))
    // 4 x 0.02907 is far below the 5 USDT minimum: not sent, and said so.
    expect(sweeps(sent)).to.deep.equal([])
    const warning = events.find((e) => e.type === 'warning')
    expect(warning, 'a warning in the bot event log').to.not.equal(undefined)
    expect(warning!.description).to.include('4 XYZ')
    expect(warning!.description).to.include('minimum')
    expect(errors.length, 'reported through processError').to.equal(1)
  })

  it('§1.4 a part fill report re-sizes the take profit, once per burst', async () => {
    const { bot } = makeBot(176)
    const calls: any[] = []
    bot.resizeTpForPartFill = (...a: any[]) => calls.push(a)
    await bot.processPartiallyFilledOrder(part(176))
    expect(calls).to.deep.equal([[BOT_ID, DEAL_ID]])
    // Not for a take profit's own part fill.
    await bot.processPartiallyFilledOrder({
      ...tp(100),
      status: 'PARTIALLY_FILLED',
    })
    expect(calls).to.have.length(1)
  })

  it('§1.4 the re-size rebuilds the book and places the new take profit', async () => {
    const { bot, placed } = makeBot(176)
    await bot.resizeTpForPartFillNow(BOT_ID, DEAL_ID)
    expect(placed.map((p) => Object.keys(p)[0])).to.deep.equal([
      'createCurrentDealOrders',
      'placeOrders',
    ])
    expect(placed[1].placeOrders[2]).to.equal(DEAL_ID)
  })

  it('§1.4 no re-size for a deal that is closing, closed or holds no part fill', async () => {
    const closing = makeBot(176)
    closing.bot.pendingClose.add(DEAL_ID)
    await closing.bot.resizeTpForPartFillNow(BOT_ID, DEAL_ID)
    expect(closing.placed).to.deep.equal([])
    const closed = makeBot(176)
    closed.deal.status = 'closed'
    await closed.bot.resizeTpForPartFillNow(BOT_ID, DEAL_ID)
    expect(closed.placed).to.deep.equal([])
    const none = makeBot(176)
    none.rows.splice(1, 1)
    await none.bot.resizeTpForPartFillNow(BOT_ID, DEAL_ID)
    expect(none.placed).to.deep.equal([])
  })

  it('§2 unchanged: a spot LONG deal does not add the part (out of scope)', async () => {
    const { bot } = makeBot(176)
    bot.isLong = true
    expect(bot.livePartFills(DEAL_ID).base).to.equal(0)
  })
})
