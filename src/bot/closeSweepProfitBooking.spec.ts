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
