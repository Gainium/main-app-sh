process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec
 * `311.a-close-misses-the-part-fill-of-a-safety-order-it-cancelled`.
 *
 * A Bybit USDT-perp LONG deal (spec §2.1): base 11600 and one safety order
 * 11700 FILLED, a resting safety order 14200 had executed 10300 when the
 * trailing close swept it. The cancel answer was not promoted to FILLED, so the
 * row stayed CANCELED with 10300 executed. The close order — sized by
 * `getTPOrder`, which counts a CANCELED safety order's executed part — sold
 * 33600; the ledger it was booked against had only 23300.
 *
 * Also replays the spec 238 shape with a real paper deal's rows (§2.3): four
 * safety-order fills still queued for `updateDeal` when the take-profit closed.
 *
 * Drives the REAL `closeDeal`, `updateDeal` and `sellRemainder`; the venue send
 * is recorded. Harness shape from `closeCountsQueuedEntryFills.spec.ts`.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { ExchangeEnum, StatusEnum } from '../../types'
import { MathHelper } from '../utils/math'
import { createRequire } from 'module'

const DEAL_ID = 'aaaaaaaaaaaaaaaaaaaa0271'
const BOT_ID = 'bbbbbbbbbbbbbbbbbbbb0271'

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
  updateTime: 1795058924657,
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

// §2.1 — the Bybit USDT-perp deal.
const PERP_BOOKED = [
  row('D-BO-base', 'BUY', 'dealStart', 'FILLED', '0.002619', '11600'),
  row('D-RO-so1', 'BUY', 'dealRegular', 'FILLED', '0.00258', '11700'),
]
const PERP_PART = row(
  'D-RO-so2',
  'BUY',
  'dealRegular',
  'CANCELED',
  '0.002542',
  '14200',
  '10300',
)
const PERP_UNFILLED = row(
  'D-RO-so3',
  'BUY',
  'dealRegular',
  'CANCELED',
  '0.002507',
  '17300',
  '0',
)
const PERP_TP = {
  ...row('D-TP-close', 'SELL', 'dealTP', 'FILLED', '0.002607', '33600'),
  type: 'MARKET',
}
const perp = (booked = PERP_BOOKED) =>
  makeBot({
    rows: [...PERP_BOOKED, PERP_PART, PERP_UNFILLED],
    booked,
    quote: 5633.3334,
    precision: 0,
    exchange: ExchangeEnum.bybitUsdm,
    futures: true,
  })

// §2.3 — the paper spot deal: four safety-order fills still queued.
const SPOT_BOOKED = [
  row('D-BO-base', 'BUY', 'dealStart', 'FILLED', '0.00392', '25535.71428'),
  row('D-RO-a', 'BUY', 'dealRegular', 'FILLED', '0.00388', '8418.36735'),
  row('D-RO-b', 'BUY', 'dealRegular', 'FILLED', '0.00384', '8839.28571'),
  row('D-RO-e', 'BUY', 'dealRegular', 'FILLED', '0.00368', '10744.20703'),
]
const SPOT_QUEUED = [
  row('D-RO-c', 'BUY', 'dealRegular', 'FILLED', '0.0038', '9281.25'),
  row('D-RO-d', 'BUY', 'dealRegular', 'FILLED', '0.00376', '9745.3125'),
  row('D-RO-f', 'BUY', 'dealRegular', 'FILLED', '0.00372', '10232.57813'),
  row('D-RO-g', 'BUY', 'dealRegular', 'FILLED', '0.00363', '11281.41738'),
]
const SPOT_PARTIAL = { qty: 231.71147, price: 0.00396, id: 'D-TP-partial' }
const SPOT_TP = {
  ...row('D-TP-close', 'SELL', 'dealTP', 'FILLED', '0.0039', '93752.34277'),
  type: 'MARKET',
}

describe('close books every entry fill the take-profit sold (spec 311)', () => {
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

  describe('§1.1 a safety order the close cancelled part filled', () => {
    it('books its executed part: flat ledger, profit at its own price', async () => {
      const { bot, deal, sent } = perp()
      bot.ownCancels.set(PERP_PART.clientOrderId, Date.now())
      bot.ownCancels.set(PERP_UNFILLED.clientOrderId, Date.now())
      await bot.closeDeal(BOT_ID, DEAL_ID, PERP_TP)
      expect(deal.status).to.equal('closed')
      expect(round(deal.currentBalances.base)).to.equal(0)
      expect(round(deal.profit.pureBase)).to.equal(0)
      const bought = cost([...PERP_BOOKED, PERP_PART])
      expect(round(deal.profit.pureQuote)).to.equal(
        round(33600 * 0.002607 - bought),
      )
      expect(sent).to.deep.equal([])
      expect(
        bot.dealUpdateOrders.get(DEAL_ID).has(PERP_PART.clientOrderId),
      ).to.equal(true)
    })
  })

  describe('§1.2 unchanged: part fills this path must not count again', () => {
    it('a part fill `updateDeal` already booked (venue cancel, spec 216)', async () => {
      const { bot, deal } = perp([...PERP_BOOKED, PERP_PART])
      bot.ownCancels.set(PERP_PART.clientOrderId, Date.now())
      await bot.closeDeal(BOT_ID, DEAL_ID, PERP_TP)
      expect(round(deal.currentBalances.base)).to.equal(0)
    })

    it('a part-filled cancel this process did not ask for', async () => {
      // A restarted bot holds no `dealUpdateOrders`; a venue cancel already
      // booked before the restart must not be counted a second time.
      const { bot, deal } = perp([...PERP_BOOKED, PERP_PART])
      bot.dealUpdateOrders = new Map()
      await bot.closeDeal(BOT_ID, DEAL_ID, PERP_TP)
      expect(round(deal.currentBalances.base)).to.equal(0)
    })
  })

  // Spec 364: the cancel answer of a re-read venue arrives after the user
  // stream's CANCELED report, still carries the executed part, and
  // `cancelOrderOnExchange` promotes the row to FILLED in memory (spec 156).
  // The trailing caller drops that answer, so no `updateDeal` books it, and
  // the row is FILLED but not queued: spec 311's CANCELED-only clause misses it.
  describe('spec 364 §1.1 an own cancel the answer promoted to FILLED', () => {
    const PROMOTED: any = { ...PERP_PART, status: 'FILLED' }
    const promoted = (booked = PERP_BOOKED) =>
      makeBot({
        rows: [...PERP_BOOKED, PROMOTED, PERP_UNFILLED],
        booked,
        quote: 5633.3334,
        precision: 0,
        exchange: ExchangeEnum.bybitUsdm,
        futures: true,
      })

    it('books its executed part once: flat ledger, profit at its own price', async () => {
      const { bot, deal, sent } = promoted()
      bot.ownCancels.set(PROMOTED.clientOrderId, Date.now())
      await bot.closeDeal(BOT_ID, DEAL_ID, PERP_TP)
      expect(deal.status).to.equal('closed')
      expect(round(deal.currentBalances.base)).to.equal(0)
      expect(round(deal.profit.pureBase)).to.equal(0)
      const bought = cost([...PERP_BOOKED, PERP_PART])
      expect(round(deal.profit.pureQuote)).to.equal(
        round(33600 * 0.002607 - bought),
      )
      expect(sent).to.deep.equal([])
      expect(
        bot.dealUpdateOrders.get(DEAL_ID).has(PROMOTED.clientOrderId),
      ).to.equal(true)
    })

    it('§1.2.1 not again when `updateDeal` already booked it', async () => {
      const { bot, deal } = promoted([...PERP_BOOKED, PROMOTED])
      bot.ownCancels.set(PROMOTED.clientOrderId, Date.now())
      await bot.closeDeal(BOT_ID, DEAL_ID, PERP_TP)
      expect(round(deal.currentBalances.base)).to.equal(0)
    })

    it('§1.2.2 not when this process did not cancel it (booked before a restart)', async () => {
      const { bot, deal } = promoted([...PERP_BOOKED, PROMOTED])
      bot.dealUpdateOrders = new Map()
      await bot.closeDeal(BOT_ID, DEAL_ID, PERP_TP)
      expect(round(deal.currentBalances.base)).to.equal(0)
    })

    it('§1.2.3 a FILLED safety order this bot did not cancel is not counted', async () => {
      // Fully filled on its own and booked: no own cancel, nothing queued.
      const { bot, deal } = promoted([...PERP_BOOKED, PROMOTED])
      await bot.closeDeal(BOT_ID, DEAL_ID, PERP_TP)
      expect(round(deal.currentBalances.base)).to.equal(0)
    })
  })

  describe('§1.3 the spec 238 shape, replayed with a paper deal', () => {
    it('books the queued fills: pureBase is the dust the close left, no sweep', async () => {
      const { bot, deal, sent } = makeBot({
        rows: [...SPOT_BOOKED, ...SPOT_QUEUED],
        booked: SPOT_BOOKED,
        soldPartial: SPOT_PARTIAL,
        quote: 12389.751544162098,
        precision: 5,
        exchange: ExchangeEnum.kraken,
        futures: false,
      })
      for (const q of SPOT_QUEUED) bot.ordersInBetweenUpdates.add(q.clientOrderId)
      await bot.closeDeal(BOT_ID, DEAL_ID, SPOT_TP)
      // The queued `updateDeal`s run after the close.
      for (const q of SPOT_QUEUED) {
        bot.ordersInBetweenUpdates.add(q.clientOrderId)
        await bot.updateDeal(BOT_ID, { ...q })
      }
      const held =
        qtyOf([...SPOT_BOOKED, ...SPOT_QUEUED]) - SPOT_PARTIAL.qty - 93752.34277
      expect(round(held)).to.equal(94.07814)
      expect(round(deal.currentBalances.base)).to.equal(round(held))
      expect(sent.filter((g) => `${g.newClientOrderId}`.startsWith('D-SR'))).to
        .be.empty
      expect(sent).to.deep.equal([])
    })
  })
})
