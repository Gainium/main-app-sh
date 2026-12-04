process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec
 * `361.entry-fill-booked-mid-close-is-left-in-the-account`.
 *
 * §1.1: a spot LONG close sizes its remainder sweep from the ledger, sends it,
 * and only then commits. A safety-order fill booked by `updateDeal` while that
 * sweep was in flight is in the committed ledger, but the post-commit re-read
 * only BOOKS the sweep that was already sent, so the fill's coins stay in the
 * account while the deal reports them as kept.
 *
 * §1.2: a late fill's sweep (`lateEntryFill`) booked the fill's cost into
 * quote with the wrong sign, and — unlike the close-path sweep — was not
 * tracked, so a sale the venue reported after its first answer was never
 * booked onto the closed deal.
 *
 * Drives the REAL `closeDeal`, `sellRemainder`, `updateDeal` and
 * `bookRemainderSweepReport`; the venue send is recorded. Harness shapes from
 * `closeCountsQueuedEntryFills.spec.ts` (spec 238) and
 * `lateEntryFillAfterClose.spec.ts` (spec 112).
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { ExchangeEnum, StatusEnum } from '../../types'
import { MathHelper } from '../utils/math'
import { createRequire } from 'module'

const DEAL_ID = 'aaaaaaaaaaaaaaaaaaaa0361'
const BOT_ID = 'bbbbbbbbbbbbbbbbbbbb0361'
const TAKER = 0.001

type Row = Record<string, any>

const row = (
  clientOrderId: string,
  side: 'BUY' | 'SELL',
  typeOrder: string,
  status: string,
  price: string,
  qty: string,
): Row => ({
  clientOrderId,
  botId: BOT_ID,
  dealId: DEAL_ID,
  symbol: 'ZIGUSDT',
  side,
  type: 'LIMIT',
  typeOrder,
  status,
  price,
  origPrice: price,
  origQty: qty,
  executedQty: qty,
  updateTime: 1794487325043,
})

const INFO = {
  pair: 'ZIGUSDT',
  priceAssetPrecision: 5,
  baseAsset: { minAmount: 0.01, step: 0.01, name: 'ZIG' },
  quoteAsset: { minAmount: 1, step: 0.00000001, name: 'USDT' },
}

/** Booked before the close: base order + one safety order, 1000 ZIG at 0.1. */
const BOOKED = [
  row('D-BO-base', 'BUY', 'dealStart', 'FILLED', '0.1', '400'),
  row('D-RO-so1', 'BUY', 'dealRegular', 'FILLED', '0.1', '600'),
]
/** The safety order that fills on the same millisecond as the close. */
const MID = row('D-RO-mid', 'BUY', 'dealRegular', 'FILLED', '0.09', '300')
const tp = (qty: string) =>
  row('D-TP-close', 'SELL', 'dealTP', 'FILLED', '0.11', qty)

let Helper: any

const loadHelper = function (this: Mocha.Context) {
  // One ts-node compile of a 34k-line module.
  this.timeout(180000)
  Helper ??= createRequire(__filename)('./dcaHelper').default(
    class {
      math = new MathHelper()
      constructor(..._a: any[]) {}
    } as any,
  )
}

const makeCloseBot = (opts: { midBeforeSweep?: boolean } = {}) => {
  const rows: Row[] = BOOKED.map((r) => ({ ...r }))
  const deal: Row = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: 'open',
    strategy: 'LONG',
    symbol: { symbol: 'ZIGUSDT', baseAsset: 'ZIG', quoteAsset: 'USDT' },
    size: 1000,
    avgPrice: 0.1,
    lastPrice: 0.1,
    tpHistory: [],
    reduceFunds: [],
    funds: [],
    pendingAddFunds: [],
    levels: { all: 5, complete: 2 },
    commission: 0,
    profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    initialBalances: { base: 0, quote: 1000 },
    currentBalances: { base: 1000, quote: 900 },
    assets: { used: { base: 0, quote: 0 }, required: { base: 0, quote: 0 } },
    updateTime: 1794487325043,
  }
  const sent: Row[] = []
  const dealUpdateOrders = new Map<string, Set<string>>([
    [DEAL_ID, new Set(BOOKED.map((r) => r.clientOrderId))],
  ])
  /** What `updateDeal` does for the open deal's regular fill (ledger part). */
  const bookMid = () => {
    rows.push({ ...MID })
    dealUpdateOrders.get(DEAL_ID)!.add(MID.clientOrderId)
    deal.currentBalances = {
      base: deal.currentBalances.base + +MID.executedQty,
      quote: deal.currentBalances.quote - +MID.executedQty * +MID.price,
    }
  }
  if (opts.midBeforeSweep) {
    bookMid()
  }
  class TestBot extends Helper {
    public math = new MathHelper()
    public pendingClose = new Set<string>()
    public orders = new Map()
    public deals = new Map()
    public allowToPlaceOrders = new Map()
    public ordersInBetweenUpdates = new Set<string>()
    public dealUpdateOrders = dealUpdateOrders
    public isLong = true
    public futures = false
    public coinm = false
    public hedge = false
    public combo = false
    public botId = BOT_ID
    public botType = 'dca'
    public data: any = {
      exchange: ExchangeEnum.bybit,
      settings: { name: 'bot', pair: ['ZIGUSDT'], type: 'regular' },
      flags: [],
      profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    }
    dealsDb = {
      readData: async () => ({ status: StatusEnum.ok, data: { result: deal } }),
      updateData: async () => ({ status: StatusEnum.ok, data: null }),
    }
    ordersDb = {
      readData: async () => ({ status: StatusEnum.ok, data: { result: [] } }),
    }
    private full = { deal, initialOrders: [], currentOrders: [] }
    getDeal(id: string) {
      return id === DEAL_ID ? this.full : undefined
    }
    setDeal() {}
    saveDeal() {
      return Promise.resolve()
    }
    getOrdersByStatusAndDealId({ status }: any) {
      const wanted = status ? [status].flat() : ['NEW', 'PARTIALLY_FILLED']
      return rows.filter((o) => wanted.includes(o.status))
    }
    settleShortCloseCarry() {}
    async finishDealFunding() {}
    async profitBase() {
      return false
    }
    async getUserFee() {
      return { maker: 0, taker: TAKER }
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
      return 0.105
    }
    async baseAssetPrecision() {
      return 2
    }
    getOrderId(prefix: string) {
      return `${prefix}-${sent.length}`
    }
    convertGridToOrder(grid: any, additional: any) {
      return { ...grid, ...additional, clientOrderId: grid.newClientOrderId }
    }
    async sendGridToExchange(grid: any, additional: any) {
      sent.push({ ...grid, orderType: additional.type })
      // §2.1: the safety order's fill is booked while the sweep is in flight.
      if (sent.length === 1 && !opts.midBeforeSweep) {
        bookMid()
      }
      return {
        ...grid,
        clientOrderId: grid.newClientOrderId,
        status: 'FILLED',
        type: additional.type,
        executedQty: `${grid.qty}`,
        origQty: `${grid.qty}`,
        price: '0.105',
        updateTime: 1794487326579,
      }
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
    async processDealClose() {
      return false
    }
    async computeObservedFeeLedger() {
      return null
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
  const bot = new (TestBot as any)()
  return { bot, deal, sent }
}

const round = (n: number) => Math.round(n * 1e6) / 1e6
const swept = (sent: Row[]) => sent.map((g) => [g.side, g.qty])

describe('entry fill booked while the close sweep is in flight (spec 361 §1.1)', () => {
  before(loadHelper)

  it('§1.1.1 sells the fill booked after the sweep was sized', async () => {
    const { bot, deal, sent } = makeCloseBot()
    await bot.closeDeal(BOT_ID, DEAL_ID, tp('100'))
    expect(deal.status).to.equal('closed')
    // The sweep sized at 900, then the 300 booked mid-close, net of its fee.
    expect(swept(sent)).to.deep.equal([
      ['SELL', 900],
      ['SELL', 299.7],
    ])
    // Only the fee's worth of base is left on the closed deal.
    expect(round(deal.currentBalances.base)).to.equal(0.3)
    expect(round(deal.profit.pureBase)).to.be.lessThan(0.31)
  })

  it('§1.1.2 a fill booked before the sweep was sized is swept once, not twice', async () => {
    const { bot, deal, sent } = makeCloseBot({ midBeforeSweep: true })
    await bot.closeDeal(BOT_ID, DEAL_ID, tp('100'))
    expect(deal.status).to.equal('closed')
    expect(swept(sent)).to.deep.equal([['SELL', 1200]])
  })
})

/** The closed deal of §1.2, as the database holds it (spec 112 harness). */
const makeLateBot = () => {
  const deal: Row = {
    _id: DEAL_ID,
    status: 'closed',
    sellRemainder: true,
    symbol: { symbol: 'POND-USDC', baseAsset: 'POND', quoteAsset: 'USDC' },
    avgPrice: 0.0011297,
    closeTime: 1794487325043,
    levels: { complete: 2 },
    currentBalances: { base: 27, quote: 10 },
    initialBalances: { base: 0, quote: 10 },
    assets: { used: { base: 0, quote: 0 }, required: { base: 0, quote: 0 } },
    profit: { total: 0, totalUsd: 0, pureBase: 27, pureQuote: 0 },
    commission: 0,
  }
  const sent: Row[] = []
  const incs: Row[] = []
  class TestBot extends (Helper as any) {
    math = new MathHelper()
    futures = false
    coinm = false
    hedge = false
    combo = false
    isLong = true
    botId = BOT_ID
    sent = sent
    deals = new Map()
    orders = new Map()
    data = {
      exchange: ExchangeEnum.coinbase,
      settings: { type: 'regular' },
      profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    }
    dealsDb = {
      readData: async () => ({ status: StatusEnum.ok, data: { result: deal } }),
      updateData: async (_q: Row, u: Row) => {
        if (u.$inc) incs.push(u.$inc)
        return { status: StatusEnum.ok, data: null }
      },
    }
    ordersDb = {
      readData: async () => ({ status: StatusEnum.ok, data: { result: [] } }),
    }
    async profitBase() {
      return false
    }
    async getExchangeInfo() {
      return {
        pair: 'POND-USDC',
        priceAssetPrecision: 7,
        baseAsset: { minAmount: 1, step: 1, name: 'POND' },
        quoteAsset: { minAmount: 1, precision: 8, name: 'USDC' },
      }
    }
    async getUserFee() {
      return { maker: 0, taker: 0.003 }
    }
    async getUsdRate() {
      return 1
    }
    async getLatestPrice() {
      return 0.00115
    }
    async baseAssetPrecision() {
      return 0
    }
    getOrderId(prefix: string) {
      return `${prefix}-late`
    }
    async sendGridToExchange(grid: Row) {
      sent.push(grid)
      // §2.2: the venue's first answer to the market sweep is unfilled.
      return {
        ...grid,
        clientOrderId: grid.newClientOrderId,
        status: 'NEW',
        executedQty: '0',
        cummulativeQuoteQty: '0',
        origQty: `${grid.qty}`,
        price: '0.00115',
        updateTime: 1794487326000,
      }
    }
    shouldProceed() {
      return true
    }
    getDeal() {
      return undefined
    }
    setDeal() {}
    saveProfitToDb() {}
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
  return { bot: new (TestBot as any)(), deal, sent, incs }
}

const LATE = {
  clientOrderId: 'D-RO-late',
  botId: BOT_ID,
  dealId: DEAL_ID,
  symbol: 'POND-USDC',
  side: 'BUY',
  type: 'LIMIT',
  status: 'FILLED',
  typeOrder: 'dealRegular',
  executedQty: '13549',
  origQty: '13549',
  price: '0.0011',
}

describe('late entry fill sweep on a closed deal (spec 361 §1.2)', () => {
  before(loadHelper)

  it('§1.2.1 books the late fill as a purchase: quote goes down by its cost', async () => {
    const { bot, deal, sent } = makeLateBot()
    await bot.updateDeal(BOT_ID, { ...LATE })
    expect(sent.map((g) => [g.side, g.qty])).to.deep.equal([['SELL', 13508]])
    // 13508.353 coins net of the 0.3 % fee, at 0.0011 each.
    expect(round(deal.currentBalances.base)).to.equal(round(27 + 13549 * 0.997))
    expect(round(deal.currentBalances.quote)).to.equal(
      round(10 - 13549 * 0.997 * 0.0011),
    )
  })

  it('§1.2.2 books the sale the venue reports after its first answer', async () => {
    const { bot, incs } = makeLateBot()
    await bot.updateDeal(BOT_ID, { ...LATE })
    const booked = await bot.bookRemainderSweepReport({
      clientOrderId: 'D-SR-late',
      status: 'FILLED',
      executedQty: '13508',
      cummulativeQuoteQty: '15.5078',
      price: '0.001148',
      updateTime: 1794487328000,
    })
    expect(booked).to.equal(true)
    expect(incs).to.have.length(1)
    const inc = incs[0]
    expect(inc['profit.pureBase']).to.equal(-13508)
    expect(inc['currentBalances.base']).to.equal(-13508)
    // Measured against the late fill's own price, not the closed deal's avg.
    const fee = 15.5078 * 0.003
    expect(round(inc['profit.total'])).to.equal(
      round(15.5078 - 13508 * 0.0011 - fee),
    )
  })
})
