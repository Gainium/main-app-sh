process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec
 * `449.tp-sold-part-filled-dca-order-is-booked`.
 *
 * A Bybit USDT-perp LONG deal held 95190 in its ledger; a resting DCA order
 * had executed 64100 of its size, still PARTIALLY_FILLED. The take profit was
 * re-sized on the venue and sold the whole position, 159290. The close booked
 * the ledger at -64100 (a profit short of the real one by the part fill's
 * cost) and the close's own cancel of the DCA order, answered with its 64100
 * executed, reached `updateDeal` on the closed deal and sent a reduce-only
 * sell of 64100 against a position that was already flat.
 *
 * Drives the REAL `closeDeal`, `updateDeal` and `sellRemainder`; the venue send
 * is recorded. Harness shape from `closeBooksCancelledPartFill.spec.ts`.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { ExchangeEnum, StatusEnum } from '../../types'
import { MathHelper } from '../utils/math'
import { createRequire } from 'module'

const DEAL_ID = 'aaaaaaaaaaaaaaaaaaaa0449'
const BOT_ID = 'bbbbbbbbbbbbbbbbbbbb0449'

type Row = Record<string, any>

const row = (
  clientOrderId: string,
  side: 'BUY' | 'SELL',
  typeOrder: string,
  status: string,
  price: string,
  qty: string,
  executedQty = qty,
): Row => ({
  clientOrderId,
  botId: BOT_ID,
  dealId: DEAL_ID,
  symbol: 'PAIR',
  side,
  type: 'LIMIT',
  typeOrder,
  status,
  price,
  origPrice: price,
  origQty: qty,
  executedQty,
  updateTime: 1797337996826,
})

const sum = (rows: Row[], f: (r: Row) => number) =>
  rows.reduce((a, r) => a + f(r), 0)
const cost = (rows: Row[]) => sum(rows, (r) => +r.executedQty * +r.price)
const qtyOf = (rows: Row[]) => sum(rows, (r) => +r.executedQty)

let Helper: any

type Setup = {
  rows: Row[]
  /** Rows `updateDeal` already booked into `currentBalances`. */
  booked: Row[]
  /** An earlier partial take-profit (`tpHistory`). */
  soldPartial?: { qty: number; price: number; id: string }
  quote: number
  precision: number
  exchange: ExchangeEnum
  futures: boolean
}

const makeBot = (s: Setup) => {
  const rows = s.rows.map((r) => ({ ...r }))
  const partial = s.soldPartial
  const deal: Row = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: 'open',
    strategy: 'LONG',
    symbol: { symbol: 'PAIR', baseAsset: 'B', quoteAsset: 'Q' },
    size: qtyOf(s.booked),
    avgPrice: cost(s.booked) / qtyOf(s.booked),
    lastPrice: +s.booked[s.booked.length - 1].price,
    tpHistory: partial ? [partial] : [],
    reduceFunds: [],
    funds: [],
    pendingAddFunds: [],
    levels: { all: 21, complete: s.booked.length },
    commission: 0,
    profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    initialBalances: { base: 0, quote: s.quote },
    // A partial take-profit stays in the ledger until the close, which counts
    // it from `tpHistory`.
    currentBalances: { base: qtyOf(s.booked), quote: s.quote - cost(s.booked) },
    assets: { used: { base: 0, quote: 0 }, required: { base: 0, quote: 0 } },
    updateTime: 1795058924657,
  }
  const sent: Row[] = []
  class TestBot extends Helper {
    public math = new MathHelper()
    public pendingClose = new Set<string>()
    public orders = new Map()
    public deals = new Map()
    public allowToPlaceOrders = new Map()
    public ordersInBetweenUpdates = new Set<string>()
    public dealUpdateOrders = new Map<string, Set<string>>([
      [DEAL_ID, new Set(s.booked.map((r) => r.clientOrderId))],
    ])
    public ownCancels = new Map<string, number>()
    // MainBot's, verbatim (the harness base class is not MainBot).
    isOwnCancel(id: string | undefined) {
      const at = id ? this.ownCancels.get(id) : undefined
      return at !== undefined && Date.now() - at <= 60 * 60_000
    }
    public isLong = true
    public futures = s.futures
    public coinm = false
    public hedge = false
    public combo = false
    public botId = BOT_ID
    public botType = 'dca'
    public rows = rows
    public data: any = {
      exchange: s.exchange,
      settings: { name: 'bot', pair: ['PAIR'], type: 'regular' },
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
      return { maker: 0, taker: 0 }
    }
    async getCommDeal() {
      return 0
    }
    async getUsdRate() {
      return 1
    }
    async getExchangeInfo() {
      return {
        pair: 'PAIR',
        priceAssetPrecision: 6,
        baseAsset: {
          minAmount: 10 ** -s.precision,
          step: 10 ** -s.precision,
          name: 'B',
        },
        quoteAsset: { minAmount: 0.5, step: 0.00000001, name: 'Q' },
      }
    }
    async getLatestPrice() {
      return 0.0039
    }
    async baseAssetPrecision() {
      return s.precision
    }
    getOrderId(prefix: string) {
      return `${prefix}-${sent.length}`
    }
    convertGridToOrder(grid: any, additional: any) {
      return { ...grid, ...additional, clientOrderId: grid.newClientOrderId }
    }
    async sendGridToExchange(grid: any, additional: any) {
      sent.push({ ...grid, orderType: additional.type })
      return {
        ...grid,
        clientOrderId: grid.newClientOrderId,
        status: 'FILLED',
        type: additional.type,
        executedQty: `${grid.qty}`,
        origQty: `${grid.qty}`,
        price: '0.0039',
        updateTime: 1795058934000,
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

// §2.1 — the deal's booked entries (95190 in the ledger).
const BOOKED = [
  row('D-BO-base', 'BUY', 'dealStart', 'FILLED', '0.0231', '31000'),
  row('D-RO-so1', 'BUY', 'dealRegular', 'FILLED', '0.02214', '64190'),
]
// The resting DCA order: 64100 executed, still working when the TP filled.
const PART = row(
  'D-RO-so2',
  'BUY',
  'dealRegular',
  'PARTIALLY_FILLED',
  '0.02127',
  '64190',
  '64100',
)
const tp = (executed: string): Row => ({
  ...row(
    'D-TP-close',
    'SELL',
    'dealTP',
    'FILLED',
    '0.02206',
    '95190',
    executed,
  ),
})
const QUOTE = 5000
const make = () =>
  makeBot({
    rows: [...BOOKED, { ...PART }],
    booked: BOOKED,
    quote: QUOTE,
    precision: 0,
    exchange: ExchangeEnum.bybitUsdm,
    futures: true,
  })
/** What the close's cancel of the DCA order answers (promoted, spec 156). */
const cancelAnswer = (executed = '64100'): Row => ({
  ...PART,
  status: 'FILLED',
  executedQty: executed,
})
const sweeps = (sent: Row[]) =>
  sent.filter((g) => `${g.newClientOrderId}`.startsWith('D-SR'))

describe('a take profit that sold a part-filled DCA order books it (spec 449)', () => {
  before(function () {
    // One ts-node compile of a 40k-line module.
    this.timeout(180000)
    Helper = createRequire(__filename)('./dcaHelper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  describe('§1.1 the take profit sold the part fill too', () => {
    it('books the part: flat ledger, gross profit, no remainder sell', async () => {
      const { bot, deal, sent } = make()
      await bot.closeDeal(BOT_ID, DEAL_ID, tp('159290'))
      expect(deal.status).to.equal('closed')
      expect(round(deal.currentBalances.base)).to.equal(0)
      expect(round(deal.profit.pureBase)).to.equal(0)
      const bought = cost([...BOOKED, PART])
      expect(round(deal.profit.pureQuote)).to.equal(
        round(159290 * 0.02206 - bought),
      )
      expect(
        bot.dealUpdateOrders.get(DEAL_ID).has(PART.clientOrderId),
      ).to.equal(true)
      // §1.2: the order's later report (the close's cancel answer, promoted
      // to FILLED) sells nothing.
      await bot.updateDeal(BOT_ID, cancelAnswer())
      expect(sweeps(sent)).to.deep.equal([])
      expect(sent).to.deep.equal([])
    })

    it('§1.3 a later report with more executed sells only the extra', async () => {
      const { bot, sent } = make()
      await bot.closeDeal(BOT_ID, DEAL_ID, tp('159290'))
      await bot.updateDeal(BOT_ID, cancelAnswer('64190'))
      expect(sweeps(sent)).to.have.length(1)
      expect(+sweeps(sent)[0].qty).to.equal(90)
      // And the same report again sells nothing more.
      await bot.updateDeal(BOT_ID, cancelAnswer('64190'))
      expect(sweeps(sent)).to.have.length(1)
    })
  })

  describe('§1.4 unchanged: the take profit did not sell the part fill', () => {
    it('leaves the part to its own report, swept once', async () => {
      const { bot, deal, sent } = make()
      await bot.closeDeal(BOT_ID, DEAL_ID, tp('95190'))
      expect(round(deal.currentBalances.base)).to.equal(0)
      expect(sent).to.deep.equal([])
      expect(
        bot.dealUpdateOrders.get(DEAL_ID)?.has(PART.clientOrderId),
      ).to.not.equal(true)
      await bot.updateDeal(BOT_ID, cancelAnswer())
      expect(sweeps(sent)).to.have.length(1)
      expect(+sweeps(sent)[0].qty).to.equal(64100)
      await bot.updateDeal(BOT_ID, cancelAnswer())
      expect(sweeps(sent)).to.have.length(1)
    })

    it('an oversell far smaller than the part fill does not book it', async () => {
      const { bot, deal } = make()
      await bot.closeDeal(BOT_ID, DEAL_ID, tp('95200'))
      expect(round(deal.currentBalances.base)).to.equal(-10)
      expect(
        bot.dealUpdateOrders.get(DEAL_ID)?.has(PART.clientOrderId),
      ).to.not.equal(true)
    })
  })
})
