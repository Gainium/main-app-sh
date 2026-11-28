process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec `316.cancelling-a-deal-drops-its-partial-take-profit-from-the-profit`.
 *
 * Drives the REAL `dcaHelper.closeDealById` cancel branch (and, for §4.4, the
 * real `closeDeal`) over the reported state: a spot LONG deal whose
 * take-profit filled 85.8940122 of 164.49228351 before the user cancelled it.
 *
 * Nothing here opens a connection. Harness shape from
 * `closeSweepProfitBooking.spec.ts` (spec 260).
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { CloseDCATypeEnum, ExchangeEnum, StatusEnum } from '../../types'
import { MathHelper } from '../utils/math'
import { createRequire } from 'module'

const DEAL_ID = 'aaaaaaaaaaaaaaaaaaaa0316'
const BOT_ID = 'bbbbbbbbbbbbbbbbbbbb0316'
const TP_ID = 'D-TP-cancel-0316'
const Q0 = 282.2318897621663

const row = (o: any) => ({
  botId: BOT_ID,
  dealId: DEAL_ID,
  symbol: 'XRPUSDT',
  baseAsset: 'XRP',
  quoteAsset: 'USDT',
  feeAsset: 'USDT',
  updateTime: 1795000000000,
  ...o,
})

const LONG = {
  isLong: true,
  bo: row({
    clientOrderId: 'D-BO-cancel-0316',
    side: 'BUY',
    type: 'MARKET',
    typeOrder: 'dealStart',
    status: 'FILLED',
    price: '0.93893',
    origQty: '164.49228351',
    executedQty: '164.49228351',
    cummulativeQuoteQty: '154.44673976',
    feePaid: '1.23557392',
  }),
  tp: row({
    clientOrderId: TP_ID,
    side: 'SELL',
    type: 'LIMIT',
    typeOrder: 'dealTP',
    status: 'FILLED',
    price: '0.93575',
    origQty: '85.8940122',
    executedQty: '85.8940122',
    cummulativeQuoteQty: '80.37532192',
    feePaid: '0.32150129',
  }),
  deal: () => ({
    avgPrice: 0.93893,
    lastPrice: 0.93575,
    size: 164.49228351,
    tpHistory: [{ qty: 85.8940122, price: 0.93575, id: TP_ID }],
    currentBalances: { base: 164.49228351, quote: 127.785150006122 },
    initialBalances: { base: 0, quote: Q0 },
  }),
}
const LONG_GROSS = 85.8940122 * (0.93575 - 0.93893)
const LONG_FEE = 0.32150129 + (1.23557392 * 85.8940122) / 164.49228351
const LONG_TOTAL = LONG_GROSS - LONG_FEE

const SHORT = {
  isLong: false,
  bo: row({
    clientOrderId: 'D-BO-short-0316',
    side: 'SELL',
    type: 'MARKET',
    typeOrder: 'dealStart',
    status: 'FILLED',
    price: '1',
    origQty: '100',
    executedQty: '100',
    cummulativeQuoteQty: '100',
    feePaid: '0.1',
  }),
  tp: row({
    clientOrderId: TP_ID,
    side: 'BUY',
    type: 'LIMIT',
    typeOrder: 'dealTP',
    status: 'FILLED',
    price: '0.9',
    origQty: '40',
    executedQty: '40',
    cummulativeQuoteQty: '36',
    feePaid: '0.036',
  }),
  deal: () => ({
    avgPrice: 1,
    lastPrice: 0.9,
    size: 100,
    tpHistory: [{ qty: 40, price: 0.9, id: TP_ID }],
    currentBalances: { base: 0, quote: 1100 },
    initialBalances: { base: 100, quote: 1000 },
  }),
}
const SHORT_TOTAL = 40 * (1 - 0.9) - (0.036 + 0.1 * 0.4)

let Helper: any

const makeBot = (
  fx: typeof LONG,
  opts: { combo?: boolean; tpHistory?: any[]; duringClose?: (b: any) => any } = {},
) => {
  const deal: any = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: 'open',
    symbol: { symbol: 'XRPUSDT', baseAsset: 'XRP', quoteAsset: 'USDT' },
    reduceFunds: [],
    funds: [],
    flags: [],
    levels: { all: 3, complete: 1 },
    commission: 0,
    profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    assets: { used: { base: 0, quote: 0 }, required: { base: 0, quote: 0 } },
    updateTime: 1795000000000,
    ...fx.deal(),
  }
  if (opts.tpHistory) deal.tpHistory = opts.tpHistory
  const profitWrites: number[] = []
  const atClose: any[] = []
  const sent: any[] = []
  class TestBot extends Helper {
    public math = new MathHelper()
    public loadingComplete = true
    public pendingClose = new Set<string>()
    public orders = new Map()
    public deals = new Map()
    public allowToPlaceOrders = new Map()
    public isLong = fx.isLong
    public futures = false
    public coinm = false
    public hedge = false
    public combo = !!opts.combo
    public botId = BOT_ID
    public botType = 'dca'
    public data: any = {
      exchange: ExchangeEnum.binance,
      settings: { name: 'bot', pair: ['XRPUSDT'], type: 'regular' },
      flags: [],
      profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    }
    public rows: any[] = [fx.bo, fx.tp]
    dealsDb = {
      readData: async () => ({ status: StatusEnum.ok, data: { result: deal } }),
      updateData: async () => ({ status: StatusEnum.ok, data: null }),
    }
    ordersDb = {
      readData: async () => ({ status: StatusEnum.ok, data: { result: [fx.bo] } }),
    }
    public present = true
    getDeal(id: string) {
      return id === DEAL_ID && this.present
        ? { deal, initialOrders: [], currentOrders: [] }
        : undefined
    }
    setDeal() {}
    saveDeal() {
      return Promise.resolve()
    }
    async clearDealTimer() {}
    async holdForTokenRatioChange() {
      return false
    }
    async getAggregatedSettings() {
      return { terminalDealType: 'smart' }
    }
    async finishDealFunding() {}
    async profitBase() {
      return false
    }
    async getUserFee() {
      return { maker: 0.001, taker: 0.001 }
    }
    async getUsdRate() {
      return 1
    }
    async getExchangeInfo() {
      return {
        pair: 'XRPUSDT',
        priceAssetPrecision: 5,
        baseAsset: { minAmount: 0.1, step: 0.1, name: 'XRP' },
        quoteAsset: { minAmount: 5, step: 0.00000001, name: 'USDT' },
      }
    }
    async getLatestPrice() {
      return fx.deal().lastPrice
    }
    async baseAssetPrecision() {
      return 8
    }
    getOrderId(prefix: string) {
      return `${prefix}-${sent.length}`
    }
    async sendGridToExchange(grid: any) {
      sent.push(grid)
    }
    async handleOrderErrors() {}
    getOrdersByStatusAndDealId({ status, dealId }: any) {
      const wanted = [status].flat()
      return this.rows.filter(
        (o: any) => o.dealId === dealId && wanted.includes(o.status),
      )
    }
    handleUnknownOrder() {}
    getPendingReduceFunds() {
      return { base: 0, quote: 0 }
    }
    async processDealClose() {
      atClose.push({ ...deal.profit })
      // One-shot: closeDeal's own processDealClose must not re-enter it.
      const during = opts.duringClose
      opts.duringClose = undefined
      if (during) await during(this)
      this.present = false
      return false
    }
    async processDealCloseHoldingLock() {
      return this.processDealClose()
    }
    saveProfitToDb(usd: number) {
      profitWrites.push(usd)
    }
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
  const bot = new (TestBot as any)()
  return { bot, deal, profitWrites, atClose, sent }
}

const cancel = async (fx: typeof LONG, opts: Parameters<typeof makeBot>[1] = {}) => {
  const t = makeBot(fx, opts)
  await t.bot.closeDealById(BOT_ID, DEAL_ID, CloseDCATypeEnum.cancel, false)
  return t
}

describe('cancelling a deal books its partial take-profit (spec 316)', () => {
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('./dcaHelper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  it('§4.1 LONG: the deal books sold qty × (price − avg) less the sold-part fee', async () => {
    const { deal } = await cancel(LONG)
    expect(deal.status).to.equal('canceled')
    expect(LONG_TOTAL).to.be.closeTo(-1.2398, 0.001)
    expect(deal.profit.total).to.be.closeTo(LONG_TOTAL, 1e-9)
    expect(deal.profit.totalUsd).to.be.closeTo(LONG_TOTAL, 1e-9)
    expect(deal.commission).to.be.closeTo(LONG_FEE, 1e-9)
  })

  it('§4.1 the bot and the profit history are credited once, before the close stats run', async () => {
    const { bot, profitWrites, atClose } = await cancel(LONG)
    expect(bot.data.profit.total).to.be.closeTo(LONG_TOTAL, 1e-9)
    expect(bot.data.profit.totalUsd).to.be.closeTo(LONG_TOTAL, 1e-9)
    expect(profitWrites).to.have.length(1)
    expect(profitWrites[0]).to.be.closeTo(LONG_TOTAL, 1e-9)
    expect(atClose[0].total).to.be.closeTo(LONG_TOTAL, 1e-9)
  })

  it('§4.1 SHORT is mirrored: avg − price', async () => {
    const { deal, bot } = await cancel(SHORT as any)
    expect(deal.profit.total).to.be.closeTo(SHORT_TOTAL, 1e-9)
    expect(bot.data.profit.total).to.be.closeTo(SHORT_TOTAL, 1e-9)
  })

  it('§4.3 an empty tpHistory books nothing', async () => {
    const { deal, bot, profitWrites } = await cancel(LONG, { tpHistory: [] })
    expect(deal.profit.total).to.equal(0)
    expect(deal.commission).to.equal(0)
    expect(bot.data.profit.total).to.equal(0)
    expect(profitWrites).to.have.length(0)
  })

  it('§1.3 a combo deal keeps the old path', async () => {
    const { deal, profitWrites } = await cancel(LONG, { combo: true })
    expect(deal.profit.total).to.equal(0)
    expect(profitWrites).to.have.length(0)
  })

  it('§4.5 no order is sent', async () => {
    const { sent } = await cancel(LONG)
    expect(sent).to.have.length(0)
  })

  it('§4.4 a take-profit filling during the cancel is booked once, not on top of the credit', async () => {
    // The resting take-profit for the rest fills while the cancel is still in
    // memory; the real `closeDeal` runs its cancelled-deal path.
    const late = {
      ...LONG.tp,
      clientOrderId: 'D-TP-late-0316',
      origQty: '78.59827131',
      executedQty: '78.59827131',
      cummulativeQuoteQty: `${78.59827131 * 0.94}`,
      price: '0.94',
      feePaid: '0.07388',
    }
    const t = await cancel(LONG, {
      duringClose: async (b) => {
        b.rows.push(late)
        await b.closeDeal(BOT_ID, DEAL_ID, { ...late })
      },
    })
    // closeDeal books the whole deal; the bot carries exactly that, once.
    expect(t.deal.profit.total).to.not.be.closeTo(LONG_TOTAL, 1e-6)
    expect(t.bot.data.profit.total).to.be.closeTo(t.deal.profit.total, 1e-9)
    expect(t.bot.data.profit.totalUsd).to.be.closeTo(t.deal.profit.totalUsd, 1e-9)
    expect(t.profitWrites.reduce((a, b) => a + b, 0)).to.be.closeTo(
      t.deal.profit.totalUsd,
      1e-9,
    )
  })
})
