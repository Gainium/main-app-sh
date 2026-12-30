process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec `260.close-sweep-books-against-the-close-mark`.
 *
 * Drives the REAL `dcaHelper.closeDeal`, `sellRemainder` and `getCommDeal`
 * over the state recorded in prod (spec §2): a Kraken ZEC-EUR LONG deal whose
 * resting take-profit had filled 1.8492 of 20.87151543 when stopping the bot
 * cancelled it. The cancel was promoted to `FILLED`, so `closeDeal` swept the
 * other 19.02231543 at market first (spec 157) and then booked the close.
 *
 * Nothing here opens a connection: the venue send is answered by the test.
 * Harness shape from `limitOnlyCloseRemainder.spec.ts` (spec 157).
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { ExchangeEnum, StatusEnum } from '../../types'
import { MathHelper } from '../utils/math'
import { createRequire } from 'module'

const DEAL_ID = 'aaaaaaaaaaaaaaaaaaaa0260'
const BOT_ID = 'bbbbbbbbbbbbbbbbbbbb0260'
const TP_ID = 'D-TP-close-sweep-0260'
const Q0 = 387626.29854888667
const EUR_USD = 1.093

const BO: any = {
  clientOrderId: 'D-BO-close-sweep-0260',
  botId: BOT_ID,
  dealId: DEAL_ID,
  symbol: 'ZEC-EUR',
  baseAsset: 'ZEC',
  quoteAsset: 'EUR',
  side: 'BUY',
  type: 'MARKET',
  typeOrder: 'dealStart',
  status: 'FILLED',
  price: '698.559',
  origQty: '20.89240784',
  executedQty: '20.89240784',
  cummulativeQuoteQty: '14594.57676',
  feeAsset: 'EUR',
  feePaid: '14.59457',
  updateTime: 1795260707810,
}

/**
 * The cancelled, partly filled take-profit as the cancel promoted it. Its
 * symbol is the venue's own spelling the stream wrote onto the row, which is
 * not a pair `getExchangeInfo` knows (spec §2.3).
 */
const PROMOTED_TP: any = {
  clientOrderId: TP_ID,
  botId: BOT_ID,
  dealId: DEAL_ID,
  symbol: 'ECEUR',
  baseAsset: 'ZEC',
  quoteAsset: 'EUR',
  side: 'SELL',
  type: 'LIMIT',
  typeOrder: 'dealTP',
  status: 'FILLED',
  price: '705.556',
  origQty: '20.87151543',
  executedQty: '1.8492',
  cummulativeQuoteQty: '1304.71415',
  feeAsset: 'EUR',
  feePaid: '0',
  updateTime: 1795261026668,
}

/**
 * Spec 263: the BO fee was charged in EUR, so the sweep sells the whole
 * 20.89240784 − 1.8492 the deal still holds. Prod (before 263) sold
 * 19.02231543 for 13200.34053 at 693.94 with a 0.1 % EUR fee; the fill here
 * keeps that price and fee rate.
 */
const SR_QTY = 19.04320784
const SR_PRICE = 693.94
const SR_QUOTE = SR_QTY * SR_PRICE
const SR_FEE = SR_QUOTE * 0.001

const makeDeal = (): any => ({
  _id: DEAL_ID,
  botId: BOT_ID,
  status: 'open',
  symbol: { symbol: 'ZEC-EUR', baseAsset: 'ZEC', quoteAsset: 'EUR' },
  size: 20.89240784,
  avgPrice: 698.559,
  lastPrice: 696.613,
  tpHistory: [{ qty: 1.8492, price: 705.556, id: TP_ID }],
  reduceFunds: [],
  funds: [],
  flags: ['newMultiTp', 'feeByAsset'],
  levels: { all: 13, complete: 1 },
  commission: 0,
  profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
  currentBalances: { base: 20.89240784, quote: Q0 - 14594.57676 },
  initialBalances: { base: 0, quote: Q0 },
  assets: { used: { base: 0, quote: 0 }, required: { base: 0, quote: 0 } },
  updateTime: 1795260707810,
})

let Helper: any

const makeBot = (rows?: any[]) => {
  const deal = makeDeal()
  const sent: any[] = []
  const profitWrites: number[] = []
  class TestBot extends Helper {
    public math = new MathHelper()
    public pendingClose = new Set<string>()
    public orders = new Map()
    public deals = new Map()
    public allowToPlaceOrders = new Map()
    public isLong = true
    public futures = false
    public coinm = false
    public hedge = false
    public combo = false
    public botId = BOT_ID
    public botType = 'dca'
    public data: any = {
      exchange: ExchangeEnum.kraken,
      settings: { name: 'bot', pair: ['ZEC-EUR'], type: 'regular' },
      flags: [],
      profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    }
    /** The deal's rows as the in-memory order map holds them. */
    public rows: any[] = rows ?? [BO, { ...PROMOTED_TP, status: 'CANCELED' }]
    dealsDb = {
      readData: async () => ({ status: StatusEnum.ok, data: { result: deal } }),
      updateData: async () => ({ status: StatusEnum.ok, data: null }),
    }
    ordersDb = {
      // `sellRemainder`'s sellNotByOrder read: the deal's FILLED entries.
      readData: async () => ({ status: StatusEnum.ok, data: { result: [BO] } }),
    }
    getDeal(id: string) {
      return id === DEAL_ID
        ? { deal, initialOrders: [], currentOrders: [] }
        : undefined
    }
    setDeal() {}
    saveDeal() {
      return Promise.resolve()
    }
    async finishDealFunding() {}
    async profitBase() {
      return false
    }
    async getUserFee() {
      return { maker: 0.0008, taker: 0.001 }
    }
    /** Resolves only the pair the deal trades, like the real exchange-info miss. */
    async getUsdRate(symbol: string) {
      return symbol === 'ZEC-EUR' ? EUR_USD : 1
    }
    async getExchangeInfo() {
      return {
        pair: 'ZEC-EUR',
        priceAssetPrecision: 3,
        baseAsset: { minAmount: 0.001, step: 0.00000001, name: 'ZEC' },
        quoteAsset: { minAmount: 0.5, step: 0.00001, name: 'EUR' },
      }
    }
    async getLatestPrice() {
      return 696.613
    }
    async baseAssetPrecision() {
      return 8
    }
    getOrderId(prefix: string) {
      return `${prefix}-${sent.length}`
    }
    convertGridToOrder(grid: any, additional: any) {
      return { ...grid, ...additional, clientOrderId: grid.newClientOrderId }
    }
    /** The market sweep fills at once and lands in the order map. */
    async sendGridToExchange(grid: any, additional: any) {
      sent.push({ ...grid, orderType: additional.type })
      const filled = {
        clientOrderId: grid.newClientOrderId,
        botId: BOT_ID,
        dealId: DEAL_ID,
        symbol: 'ZEC-EUR',
        baseAsset: 'ZEC',
        quoteAsset: 'EUR',
        side: 'SELL',
        type: 'MARKET',
        typeOrder: 'dealTP',
        status: 'FILLED',
        price: `${SR_PRICE}`,
        origQty: `${grid.qty}`,
        executedQty: `${grid.qty}`,
        cummulativeQuoteQty: `${+grid.qty * SR_PRICE}`,
        feeAsset: 'EUR',
        feePaid: `${+grid.qty * SR_PRICE * 0.001}`,
        updateTime: 1795261026720,
      }
      this.rows.push(filled)
      return filled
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
      return false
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
  return { bot, deal, sent, profitWrites }
}

const drive = async () => {
  const t = makeBot()
  await t.bot.closeDeal(BOT_ID, DEAL_ID, { ...PROMOTED_TP })
  return t
}

// What the deal's own rows say (spec §3.1): what was sold, less what those
// coins cost, less every fee the venue charged.
const SOLD_QTY = 1.8492 + SR_QTY
const SOLD_QUOTE = 1304.71415 + SR_QUOTE
// The take-profit row reports `feePaid: '0'`, which `observedFeeSplit` reads
// as "not reported" (never as free), so its fee is the maker estimate.
const TP_FEE_ESTIMATE = 1304.71415 * 0.0008
const FEES = 14.59457 + TP_FEE_ESTIMATE + SR_FEE
// The cost of what was sold is its share of what the entry actually paid.
const EXPECTED_TOTAL =
  SOLD_QUOTE - (14594.57676 * SOLD_QTY) / 20.89240784 - FEES

describe('a close that sweeps the remainder books what its orders did (spec 260)', () => {
  before(function () {
    // One ts-node compile of a 37k-line module.
    this.timeout(180000)
    Helper = createRequire(__filename)('./dcaHelper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  it('§2 the fixture is the reported close: one market sweep of the whole remainder (spec 263)', async () => {
    const { sent, deal } = await drive()
    expect(sent.map((g) => [g.side, g.qty, g.orderType])).to.deep.equal([
      ['SELL', SR_QTY, 'MARKET'],
    ])
    expect(deal.status).to.equal('closed')
  })

  it('§3.1 profit.total is sold minus cost of sold minus fees (a loss)', async () => {
    const { deal } = await drive()
    // Prod's sweep left 0.0209 ZEC unsold (−102.72 from its rows); selling it
    // at 693.94 less its fee, plus the TP fee estimate, gives ~−103.87.
    expect(EXPECTED_TOTAL).to.be.closeTo(-103.87, 0.05)
    expect(deal.profit.total).to.be.closeTo(EXPECTED_TOTAL, 1e-4)
  })

  it('§3.2 the sweep fee is booked once', async () => {
    const { deal } = await drive()
    expect(deal.commission).to.be.closeTo(FEES, 1e-6)
  })

  it('§3.3 profit.totalUsd is profit.total at the deal pair rate', async () => {
    const { deal, bot, profitWrites } = await drive()
    expect(deal.profit.totalUsd).to.be.closeTo(EXPECTED_TOTAL * EUR_USD, 1e-4)
    expect(bot.data.profit.totalUsd).to.be.closeTo(
      EXPECTED_TOTAL * EUR_USD,
      1e-4,
    )
    expect(profitWrites.reduce((a, b) => a + b, 0)).to.be.closeTo(
      EXPECTED_TOTAL * EUR_USD,
      1e-4,
    )
  })

  it('§3.4 profit.pureQuote is the quote the deal moved, less quote fees', async () => {
    const { deal } = await drive()
    // The ledger books a fill at executedQty × price (spec 024).
    const moved = -14594.57676 + 1.8492 * 705.556 + SR_QUOTE
    expect(deal.profit.pureQuote).to.be.closeTo(
      moved - deal.feePaid.quote,
      1e-6,
    )
  })

  it('§3.5 the base ledger is flat once the sweep sold the remainder (spec 263)', async () => {
    const { deal } = await drive()
    expect(deal.currentBalances.base).to.be.closeTo(0, 1e-9)
  })

  /**
   * §3.3 for closes with no sweep: the row still carries the venue spelling,
   * so only the deal pair can resolve the rate.
   */
  const FULL_QTY = 20.89240784
  const FULL_PRICE = 705.556
  const fullClose = (type: 'LIMIT' | 'MARKET') => ({
    ...PROMOTED_TP,
    clientOrderId: `D-TP-full-${type}-0260`,
    type,
    origQty: `${FULL_QTY}`,
    executedQty: `${FULL_QTY}`,
    cummulativeQuoteQty: `${FULL_QTY * FULL_PRICE}`,
    feePaid: `${FULL_QTY * FULL_PRICE * 0.001}`,
  })
  for (const [name, type] of [
    ['a take-profit that filled whole', 'LIMIT'],
    ['a manual market close', 'MARKET'],
  ] as const) {
    it(`§3.3 ${name} on an ECEUR row books totalUsd at the deal pair rate`, async () => {
      const row = fullClose(type)
      const t = makeBot([BO, row])
      await t.bot.closeDeal(BOT_ID, DEAL_ID, { ...row })
      expect(t.sent).to.have.length(0)
      expect(t.deal.status).to.equal('closed')
      const expected =
        FULL_QTY * FULL_PRICE -
        14594.57676 -
        14.59457 -
        FULL_QTY * FULL_PRICE * 0.001
      expect(t.deal.profit.total).to.be.closeTo(expected, 1e-4)
      expect(t.deal.profit.totalUsd).to.be.closeTo(expected * EUR_USD, 1e-4)
    })
  }
})

/**
 * Spec 260 §1.5/§4.1: the same double count on a SHORT, and on any deal whose
 * average moves while the close is under way. Own harness: a deal of 7 opened
 * at 100, a take-profit of 3 at 99, the rest swept at 98. Every booked figure
 * is compared with what the deal's order rows moved.
 */
describe('a close books its sweep once whatever the average does (spec 260)', () => {
  const S_DEAL = 'cccccccccccccccccccc0260'
  const S_BOT = 'dddddddddddddddddddd0260'
  const T0 = 1_790_000_000_000
  const ENTRY = 100
  const ALL = 7
  const TP_QTY = 3
  const TP_AT = 99
  const SWEEP_AT = 98
  const FUNDS = 100_000
  const FEE = 0.001

  type Case = {
    futures: boolean
    isLong: boolean
    combo?: boolean
    /** When something sets the deal's average to 0. */
    zeroed?: 'before the mark' | 'after the mark'
    /** A ledger lost before the close: nothing is swept ahead of it. */
    lostLedger?: boolean
    /** An entry fill whose booking runs once the sweep has filled. */
    lateEntry?: boolean
  }

  const build = (o: Case) => {
    const dir = o.isLong ? 1 : -1
    const entrySide = o.isLong ? 'BUY' : 'SELL'
    const exitSide = o.isLong ? 'SELL' : 'BUY'
    const row = (
      id: string,
      side: string,
      typeOrder: string,
      qty: number,
      price: number,
      t: number,
    ): any => ({
      clientOrderId: id,
      botId: S_BOT,
      dealId: S_DEAL,
      symbol: 'AAA-USD',
      baseAsset: 'AAA',
      quoteAsset: 'USD',
      side,
      type: 'MARKET',
      typeOrder,
      status: 'FILLED',
      price: `${price}`,
      origPrice: `${price}`,
      origQty: `${qty}`,
      executedQty: `${qty}`,
      cummulativeQuoteQty: `${qty * price}`,
      feeAsset: 'USD',
      feePaid: `${qty * price * FEE}`,
      updateTime: T0 + t,
    })
    const first = o.lateEntry ? 4 : ALL
    const entry = row('D-BO-s', entrySide, 'dealStart', first, ENTRY, 0)
    const late = row('D-RO-s', entrySide, 'dealRegular', ALL - first, ENTRY, 1)
    const tp = row('D-TP-s', exitSide, 'dealTP', TP_QTY, TP_AT, 1000)
    const rows: any[] = o.lateEntry ? [entry, late, tp] : [entry, tp]
    const initial = { base: o.isLong ? 0 : FUNDS, quote: o.isLong ? FUNDS : 0 }
    const deal: any = {
      _id: S_DEAL,
      botId: S_BOT,
      status: 'open',
      strategy: o.isLong ? 'LONG' : 'SHORT',
      symbol: { symbol: 'AAA-USD', baseAsset: 'AAA', quoteAsset: 'USD' },
      size: ALL,
      initialPrice: ENTRY,
      avgPrice: ENTRY,
      displayAvg: ENTRY,
      settings: { avgPrice: ENTRY },
      lastPrice: TP_AT,
      tpHistory: [],
      reduceFunds: [],
      funds: [],
      flags: ['newMultiTp', 'feeByAsset'],
      levels: { all: 3, complete: 1 },
      commission: 0,
      profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
      funding: { total: 0, totalUsd: 0 },
      currentBalances: o.lostLedger
        ? { base: 0, quote: 0 }
        : {
            base: initial.base + dir * first,
            quote: initial.quote - dir * first * ENTRY,
          },
      initialBalances: { ...initial },
      assets: { used: { base: 0, quote: 0 }, required: { base: 0, quote: 0 } },
      updateTime: T0,
    }
    const sent: { side: string; qty: number }[] = []
    const plannedFrom: number[] = []
    const averages: number[] = []
    const zero = (when: Case['zeroed']) => {
      if (o.zeroed === when) deal.avgPrice = 0
    }
    const ok = (result: any) => ({
      status: StatusEnum.ok,
      data: { result },
    })
    class TestBot extends Helper {
      public math = new MathHelper()
      public pendingClose = new Set<string>()
      public orders = new Map()
      public deals = new Map()
      public allowToPlaceOrders = new Map()
      public ordersInBetweenUpdates = new Set<string>(
        o.lateEntry ? [late.clientOrderId] : [],
      )
      public isLong = o.isLong
      public futures = o.futures
      public coinm = false
      public hedge = false
      public combo = !!o.combo
      public botId = S_BOT
      public botType = o.combo ? 'combo' : 'dca'
      public data: any = {
        exchange: o.futures ? ExchangeEnum.bybitUsdm : ExchangeEnum.kraken,
        settings: { name: 'bot', pair: ['AAA-USD'], type: 'regular' },
        flags: [],
        profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
      }
      dealsDb = {
        readData: async () => ok(deal),
        updateData: async () => ({ status: StatusEnum.ok, data: null }),
      }
      ordersDb = { readData: async () => ok([entry]) }
      private full = {
        deal,
        initialOrders: [],
        currentOrders: [],
        previousOrders: [],
      }
      getDeal(id: string) {
        return id === S_DEAL ? this.full : undefined
      }
      setDeal() {}
      saveDeal() {
        return Promise.resolve()
      }
      async finishDealFunding() {}
      async profitBase() {
        return false
      }
      async getUserFee() {
        return { maker: FEE, taker: FEE }
      }
      async getUsdRate() {
        // Read by the close after its total is made, before the sweep is booked.
        zero('after the mark')
        return 1
      }
      async getExchangeInfo() {
        return {
          pair: 'AAA-USD',
          priceAssetPrecision: 2,
          baseAsset: { minAmount: 0.1, step: 0.1, name: 'AAA' },
          quoteAsset: { minAmount: 1, step: 0.01, name: 'USD' },
        }
      }
      async getLatestPrice() {
        return SWEEP_AT
      }
      async baseAssetPrecision() {
        return 1
      }
      getOrderId(prefix: string) {
        return `${prefix}-${sent.length}`
      }
      convertGridToOrder(grid: any, additional: any) {
        return { ...grid, ...additional, clientOrderId: grid.newClientOrderId }
      }
      async sendGridToExchange(grid: any) {
        sent.push({ side: grid.side, qty: +grid.qty })
        const id = grid.newClientOrderId
        const filled = row(id, exitSide, 'dealTP', +grid.qty, SWEEP_AT, 3000)
        rows.push(filled)
        zero('before the mark')
        if (o.lateEntry) {
          await this.updateDeal(S_BOT, { ...late })
          averages.push(deal.avgPrice, deal.settings.avgPrice, deal.displayAvg)
        }
        return filled
      }
      /** The venue-side fold, one-way: what is left and at what price. */
      async calculateAbstractPosition(f: any, pos: any) {
        const was = pos.side === 'SHORT' ? -pos.qty : pos.qty
        const add = f.side === 'BUY' ? f.qty : -f.qty
        const now = Math.round((was + add) * 1e9) / 1e9
        const price =
          now === 0
            ? 0
            : was * add >= 0
              ? (Math.abs(was) * pos.price + Math.abs(add) * f.price) /
                Math.abs(now)
              : pos.price
        return { price, qty: Math.abs(now), side: now < 0 ? 'SHORT' : 'LONG' }
      }
      async createCurrentDealOrders(..._a: any[]) {
        plannedFrom.push(_a[3])
        return []
      }
      async createInitialDealOrders() {
        return []
      }
      async computeObservedFeeLedger() {
        return null
      }
      async checkDealSlMethods() {}
      checkDealsPriceExtremum() {}
      carryStopLossLatches() {}
      countsAsLevelFill() {
        return true
      }
      diffWithTp() {
        return { new: [], cancel: [] }
      }
      async placeOrders() {}
      updateUsage() {}
      updateDealLastPrices() {}
      updateAssets() {}
      sendDcaOrderFilledAlert() {}
      async handleOrderErrors() {}
      getOrdersByStatusAndDealId({ status, dealId }: any) {
        const wanted = [status].flat()
        return rows.filter(
          (r) => r.dealId === dealId && wanted.includes(r.status),
        )
      }
      handleUnknownOrder() {}
      getPendingReduceFunds() {
        return { base: 0, quote: 0 }
      }
      async processDealClose() {
        return false
      }
      saveProfitToDb() {}
      shouldProceed() {
        return true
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
    const close = () => bot.closeDeal(S_BOT, S_DEAL, { ...tp })
    /** What the rows moved, less fees; coins left over stay at the entry. */
    const truth = () => {
      let quote = 0
      let base = 0
      let fees = 0
      for (const r of rows) {
        const s = r.side === 'SELL' ? 1 : -1
        quote += s * +r.cummulativeQuoteQty
        base -= s * +r.executedQty
        fees += +r.feePaid
      }
      return quote + base * ENTRY - fees
    }
    return {
      bot,
      deal,
      late,
      sent,
      close,
      truth,
      exitSide,
      plannedFrom,
      averages,
    }
  }

  before(function () {
    this.timeout(240000)
    Helper ??= createRequire(__filename)('./dcaHelper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  const KINDS: (Case & { name: string })[] = [
    { name: 'futures short', futures: true, isLong: false },
    { name: 'futures long', futures: true, isLong: true },
    { name: 'spot short', futures: false, isLong: false },
    { name: 'spot long', futures: false, isLong: true },
    { name: 'combo futures short', futures: true, isLong: false, combo: true },
  ]
  const WAYS: (Partial<Case> & { when: string })[] = [
    { when: 'the average holds' },
    { when: 'the average is lost before the mark', zeroed: 'before the mark' },
    { when: 'the average is lost after the mark', zeroed: 'after the mark' },
  ]

  for (const { name, ...kind } of KINDS) {
    for (const { when, ...way } of WAYS) {
      it(`§1.5 ${name}: ${when}`, async () => {
        const t = build({ ...kind, ...way })
        await t.close()
        expect(t.sent.map((s) => s.side)).to.deep.equal([t.exitSide])
        // A spot short's sweep is one step less, for the fee.
        expect(t.sent[0].qty).to.be.closeTo(ALL - TP_QTY, 0.1 + 1e-9)
        expect(t.deal.status).to.equal('closed')
        // One step left over is worth 0.2 between its entry and the sweep.
        const slack = !kind.futures && !kind.isLong ? 0.25 : 1e-6
        expect(t.deal.profit.total).to.be.closeTo(t.truth(), slack)
        expect(t.bot.data.profit.total).to.be.closeTo(t.deal.profit.total, 1e-9)
      })
    }
  }

  it('§4.5 a lost ledger: a long and a short book the later sweep once', async () => {
    for (const isLong of [true, false]) {
      const t = build({ futures: false, isLong, lostLedger: true })
      await t.close()
      expect(t.sent.map((s) => s.side)).to.deep.equal([t.exitSide])
      expect(t.deal.profit.total).to.be.closeTo(t.truth(), 0.25)
    }
  })

  it('§4.6 an entry fill booked once the sweep flattened a futures deal keeps its average', async () => {
    for (const isLong of [true, false]) {
      const t = build({ futures: true, isLong, lateEntry: true })
      await t.close()
      expect(t.averages).to.deep.equal([ENTRY, ENTRY, ENTRY])
      // The orders planned by that fill are the ones planned before.
      expect(t.plannedFrom).to.deep.equal([0])
    }
  })

  it('§4.6 an open deal still takes the average its fills fold to', async () => {
    const t = build({ futures: true, isLong: false, lateEntry: true })
    t.deal.avgPrice = 1
    await t.bot.updateDeal(S_BOT, { ...t.late })
    expect(t.plannedFrom).to.deep.equal([ENTRY])
    expect(t.deal.avgPrice).to.equal(ENTRY)
  })
})
