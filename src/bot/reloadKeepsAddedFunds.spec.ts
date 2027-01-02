process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec `645.a-reload-keeps-funds-without-an-order-row`.
 *
 * A reload of a running bot, or a settings save, restores its deals and orders
 * from Mongo alone. The deal lists added funds whose order row Mongo does not
 * have.
 *
 * Drives the REAL DCA `loadOrders`, `_loadOrders`, order builders and
 * `restoreWork`. Everything that reaches a venue is recorded.
 * Ids and amounts are synthetic: this file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../utils/math'
import { OrderSizeTypeEnum, StatusEnum, StrategyEnum } from '../../types'

const BOT_ID = '000000000000000000000b65'
const DEAL_ID = '000000000000000000000d65'
const USER_ID = '000000000000000000000a65'
const SYMBOL = 'AAA-USDC'
const T0 = Date.now() - 60 * 24 * 60 * 60 * 1000

const F = {
  /** [price, qty] of the base order and the three filled DCA orders. */
  buys: [
    [1, 12],
    [0.98, 24.5],
    [0.94, 51.1],
    [0.86, 111.6],
  ],
  fund: { price: 0.6, qty: 250, asked: 260 },
  /** The take profit that rests on the venue. */
  tp: { price: 0.9308, qty: 193 },
}
const round = (n: number) => +n.toFixed(8)
const OLD_BASE = round(F.buys.reduce((a, [, q]) => a + q, 0))
const OLD_QUOTE = round(F.buys.reduce((a, [p, q]) => a + p * q, 0))
const FUND_QUOTE = round(F.fund.price * F.fund.qty)
const NEW_BASE = round(OLD_BASE + F.fund.qty)
const NEW_QUOTE = round(OLD_QUOTE + FUND_QUOTE)
const FUND = { price: F.fund.price, qty: F.fund.qty }

const settings: any = {
  useDca: true,
  futures: false,
  coinm: false,
  orderSizeType: OrderSizeTypeEnum.quote,
  orderSize: '24',
  baseOrderSize: '12',
  ordersCount: F.buys.length - 1,
  step: '2',
  stepScale: '2',
  volumeScale: '2',
  tpPerc: '3',
  useTp: true,
  dealCloseCondition: 'tp',
  strategy: StrategyEnum.long,
  profitCurrency: 'quote',
}

const row = (over: any) => ({
  botId: BOT_ID,
  userId: USER_ID,
  dealId: DEAL_ID,
  symbol: SYMBOL,
  baseAsset: 'AAA',
  quoteAsset: 'USDC',
  side: 'BUY',
  type: 'LIMIT',
  status: 'FILLED',
  ...over,
})

const ENTRIES = F.buys.map(([price, qty], i) =>
  row({
    clientOrderId: i ? `D-RO-${i}` : 'D-BO-0',
    orderId: `10${i}`,
    typeOrder: i ? 'dealRegular' : 'dealStart',
    price: `${price}`,
    origPrice: `${price}`,
    origQty: `${qty}`,
    executedQty: `${qty}`,
    cummulativeQuoteQty: `${round(price * qty)}`,
    transactTime: T0 + i * 1000,
    updateTime: T0 + i * 1000,
  }),
)
/** The order the funds were bought with. */
const FUND_ROW = row({
  clientOrderId: 'D-RO-fund',
  orderId: '105',
  typeOrder: 'dealRegular',
  addFundsId: 'add-1',
  status: 'CANCELED',
  price: `${F.fund.price}`,
  origPrice: `${F.fund.price}`,
  origQty: `${F.fund.asked}`,
  executedQty: `${F.fund.qty}`,
  cummulativeQuoteQty: `${FUND_QUOTE}`,
  transactTime: T0 + 5000,
  updateTime: T0 + 5000,
})
const TP_ROW = row({
  clientOrderId: 'D-TP-old',
  orderId: '106',
  typeOrder: 'dealTP',
  side: 'SELL',
  status: 'NEW',
  price: `${F.tp.price}`,
  origPrice: `${F.tp.price}`,
  origQty: `${F.tp.qty}`,
  executedQty: '0',
  transactTime: T0 + 4000,
  updateTime: T0 + 4000,
})

const dealDoc = (over: any) =>
  ({
    _id: DEAL_ID,
    botId: BOT_ID,
    userId: USER_ID,
    status: 'open',
    strategy: StrategyEnum.long,
    symbol: { symbol: SYMBOL, baseAsset: 'AAA', quoteAsset: 'USDC' },
    initialPrice: F.buys[0][0],
    lastPrice: F.buys[F.buys.length - 1][0],
    profit: { total: 0, totalUsd: 0 },
    createTime: T0,
    updateTime: T0 + 4000,
    tpHistory: [],
    reduceFunds: [],
    ...over,
  }) as any

/** The deal as the database holds it. */
const stored = (funds: any[], base = NEW_BASE, quote = NEW_QUOTE) =>
  dealDoc({
    settings: { ...settings, avgPrice: round(quote / base), changed: false },
    avgPrice: round(quote / base),
    displayAvg: round(quote / base),
    size: base,
    cost: quote,
    initialBalances: { base: 0, quote },
    currentBalances: { base, quote: 0 },
    usage: { current: { base: 0, quote }, max: { base: 0, quote } },
    levels: { all: F.buys.length + 1, complete: F.buys.length + 1 },
    funds,
    pendingAddFunds: [],
  })

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))

/** Just enough of a Mongo matcher; an operator it lacks is an error. */
const get = (r: any, path: string) =>
  path.split('.').reduce((a: any, k) => a?.[k], r)
const matches = (r: any, q: any): boolean =>
  Object.entries(q ?? {}).every(([k, c]: [string, any]) => {
    if (k === '$or') return c.some((x: any) => matches(r, x))
    if (k === '$and') return c.every((x: any) => matches(r, x))
    // The one expression `loadOrders` uses: the venue executed a part.
    if (k === '$expr') return +r.executedQty > 0
    const v = get(r, k)
    if (c === null || typeof c !== 'object') return `${v}` === `${c}`
    return Object.entries(c).every(([op, a]: [string, any]) => {
      if (op === '$in') return a.map(String).includes(`${v}`)
      if (op === '$nin') return !a.map(String).includes(`${v}`)
      if (op === '$exists') return (v !== undefined) === a
      if (op === '$ne') return `${v}` !== `${a}`
      if (op === '$gte') return v >= a
      if (op === '$gt') return +v > +a
      throw new Error(`matcher: ${op} on ${k}`)
    })
  })

let Helper: any

/** One reload. `keep`: the resting orders are left standing. */
const reload = async (o: {
  deal: any
  orders: any[]
  keep?: boolean
  /** Filled, and still waiting for its own `updateDeal`. */
  queued?: string
}) => {
  const seen = {
    placed: [] as any[],
    sent: [] as any[],
    cancelled: [] as any[],
    saved: [] as any[],
    logs: [] as string[],
  }
  const reader = (rows: any[]) => ({
    readData: async (q: any, _f?: any, _o?: any, isArray?: boolean) => {
      const result = clone(rows.filter((r) => matches(r, q)))
      return {
        status: StatusEnum.ok,
        data: {
          result: isArray ? result : (result[0] ?? null),
          count: result.length,
        },
      }
    },
    countData: async () => ({
      status: StatusEnum.ok,
      data: { result: rows.length },
    }),
    updateData: async () => ({ status: StatusEnum.ok, data: {} }),
  })
  class TestBot extends (Helper as any) {
    math = new MathHelper()
    botId = BOT_ID
    userId = USER_ID
    combo = false
    botType = 'dca'
    loadingComplete = true
    serviceRestart = true
    secondRestart = true
    keepOrders = o.keep ?? true
    pairs = new Set([SYMBOL])
    data: any = {
      settings: { ...settings, name: 'bot', pair: [SYMBOL] },
      status: 'closed',
      exchange: 'binance',
      flags: [],
    }
    dealsDb = {
      ...reader([o.deal]),
      // The bot query of `loadOrders` reads deals as an array.
      readData: async (q: any) => ({
        status: StatusEnum.ok,
        data: { result: clone([o.deal].filter((r) => matches(r, q))) },
      }),
    }
    ordersDb = reader(o.orders)
    async getFromRedis() {
      return null
    }
    setOrdersToRedis() {}
    setDealToRedis() {}
    async saveDeal(_d: any, upd: any) {
      seen.saved.push(clone(upd))
    }
    // Everything that can change the book on the venue.
    async placeOrders(_b: string, _s: string, _d: string, diff: any) {
      if (diff?.new?.length || diff?.cancel?.length) seen.placed.push(diff)
    }
    async placeOrdersHoldingDealLock(
      _b: string,
      _s: string,
      _d: string,
      diff: any,
    ) {
      if (diff?.new?.length || diff?.cancel?.length) seen.placed.push(diff)
    }
    async sendGridToExchange(g: any) {
      seen.sent.push(g)
    }
    async cancelOrderOnExchange(c: any) {
      seen.cancelled.push(c)
    }
    async addDealFunds() {}
    async getOrderForReconcile(r: any) {
      return { status: StatusEnum.ok, data: { ...r } }
    }
    async mergeCommonOrderWithOrder(_c: any, r: any) {
      return { ...r }
    }
    async getExchangeInfo() {
      return {
        pair: SYMBOL,
        priceAssetPrecision: 4,
        maxOrders: 500,
        baseAsset: { minAmount: 0.1, step: 0.1, name: 'AAA' },
        quoteAsset: { minAmount: 5, step: 0.01, name: 'USDC' },
      }
    }
    async baseAssetPrecision() {
      return 1
    }
    async getAggregatedSettings(d?: any) {
      return { ...settings, ...(d?.settings ?? {}) }
    }
    get isLong() {
      return true
    }
    get futures() {
      return false
    }
    get coinm() {
      return false
    }
    get hyperliquid() {
      return false
    }
    async profitBase() {
      return false
    }
    async getCommDeal() {
      return 0
    }
    async getUserFee() {
      return { maker: 0, taker: 0 }
    }
    async getLatestPrice() {
      return F.fund.price
    }
    async getSymbolsToOpenAsapDeals() {
      return []
    }
    async resumeCloseSweeps() {}
    async finishInterruptedCloses() {
      return false
    }
    async retireFinishedDealUnplacedOrders() {}
    async reconcileBotDeals() {}
    async startIndicatorInit() {}
    scheduleDcaIndicatorSync() {}
    updateOrderOnDb() {}
    shouldProceed() {
      return true
    }
    emit() {
      return true
    }
    handleLog(m: string) {
      seen.logs.push(m)
    }
    handleWarn(m: string) {
      seen.logs.push(`WARN ${m}`)
    }
    handleDebug(m: string) {
      seen.logs.push(`DEBUG ${m}`)
    }
    handleErrors(m: string) {
      seen.logs.push(`ERROR ${m}`)
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  const bot: any = new (TestBot as any)()
  await bot.loadOrders()
  if (o.queued) bot.ordersInBetweenUpdates.add(o.queued)
  await bot.restoreWork()
  expect(seen.logs.filter((l) => l.startsWith('ERROR'))).to.deep.equal([])
  return { bot, seen, deal: bot.getDeal(DEAL_ID).deal }
}

const near = (got: any, want: { base: number; quote: number }) => {
  expect(got.base).to.be.closeTo(want.base, 1e-6)
  expect(got.quote).to.be.closeTo(want.quote, 1e-6)
}
const holdsFunds = (r: { seen: any; deal: any }) => {
  near(r.deal.currentBalances, { base: NEW_BASE, quote: 0 })
  near(r.deal.initialBalances, { base: 0, quote: NEW_QUOTE })
  expect(r.deal.usage.current.quote).to.be.closeTo(NEW_QUOTE, 1e-6)
  // Nothing saved says otherwise.
  for (const upd of r.seen.saved) {
    if (upd?.currentBalances) {
      near(upd.currentBalances, { base: NEW_BASE, quote: 0 })
    }
    if (upd?.initialBalances) {
      near(upd.initialBalances, { base: 0, quote: NEW_QUOTE })
    }
  }
}
/** What reached the venue, without the random ids. */
const book = (seen: any) =>
  [seen.placed, seen.sent, seen.cancelled].map((list: any[]) =>
    list.map((d) =>
      [...(d.new ?? []), ...(d.cancel ?? [])].map((g: any) => [
        g.type,
        g.side,
        g.price,
        g.qty,
      ]),
    ),
  )

const SHAPES: [string, any][] = [
  ['without an id', FUND],
  ['with an id', { ...FUND, id: 'add-1' }],
]

describe('a reload keeps added funds that have no order row (spec 645)', () => {
  before(function () {
    this.timeout(240000)
    Helper = createRequire(__filename)('./dcaHelper').default()
  })

  for (const [name, entry] of SHAPES) {
    for (const keep of [true, false]) {
      for (const resting of [[], [TP_ROW]]) {
        it(`§1 an entry ${name}, ${keep ? 'orders kept' : 'plain'}, ${resting.length ? 'take profit resting' : 'nothing resting'}`, async () => {
          const r = await reload({
            deal: stored([entry]),
            orders: [...ENTRIES, ...resting],
            keep,
          })
          holdsFunds(r)
          // §4: the book is what a deal with its order row gets.
          const control = await reload({
            deal: stored([{ ...FUND, id: 'add-1' }]),
            orders: [...ENTRIES, FUND_ROW, ...resting],
            keep,
          })
          expect(book(r.seen)).to.deep.equal(book(control.seen))
          if (!resting.length) expect(r.seen.placed).to.not.have.length(0)
          expect(r.deal.levels).to.deep.equal(control.deal.levels)
        })
      }
    }

    it(`§1 an entry ${name}: a second reload changes nothing`, async () => {
      const orders = [...ENTRIES, TP_ROW]
      const first = await reload({ deal: stored([entry]), orders })
      const second = await reload({ deal: clone(first.deal), orders })
      holdsFunds(second)
    })
  }

  it('§1.3 the rebuild is skipped for one missing row among several', async () => {
    const other = { price: 0.5, qty: 40, id: 'add-2' }
    const r = await reload({
      deal: stored(
        [{ ...FUND, id: 'add-1' }, other],
        round(NEW_BASE + 40),
        round(NEW_QUOTE + 20),
      ),
      orders: [...ENTRIES, FUND_ROW, TP_ROW],
    })
    near(r.deal.currentBalances, { base: NEW_BASE + 40, quote: 0 })
    near(r.deal.initialBalances, { base: 0, quote: NEW_QUOTE + 20 })
  })

  it('§1.4 an entry that repeats a DCA order is not added on top', async () => {
    const [price, qty] = F.buys[3]
    const r = await reload({
      deal: stored([{ price, qty }], OLD_BASE, OLD_QUOTE),
      orders: [...ENTRIES, TP_ROW],
    })
    near(r.deal.currentBalances, { base: OLD_BASE, quote: 0 })
    near(r.deal.initialBalances, { base: 0, quote: OLD_QUOTE })
  })

  it('§1.5 a fill still waiting to be booked is left to its own booking', async () => {
    const [price, qty] = F.buys[3]
    const r = await reload({
      deal: {
        ...stored([FUND]),
        currentBalances: { base: NEW_BASE - qty, quote: price * qty },
      },
      orders: [...ENTRIES, TP_ROW],
      queued: 'D-RO-3',
    })
    near(r.deal.currentBalances, {
      base: NEW_BASE - qty,
      quote: price * qty,
    })
    // `updateDeal` leaves out only what this record says is counted.
    expect([...(r.bot.ledgerCountedFills.get(DEAL_ID) ?? [])]).to.deep.equal([])
  })

  it('§1.6 with every order there the balances are still rebuilt', async () => {
    const r = await reload({
      deal: {
        ...stored([{ ...FUND, id: 'add-1' }]),
        currentBalances: { base: OLD_BASE, quote: FUND_QUOTE },
      },
      orders: [...ENTRIES, FUND_ROW, TP_ROW],
    })
    near(r.deal.currentBalances, { base: NEW_BASE, quote: 0 })
  })

  it('§1.6 a lost ledger is rebuilt from the orders there are', async () => {
    const r = await reload({
      deal: { ...stored([FUND]), currentBalances: { base: 0, quote: 0 } },
      orders: [...ENTRIES, TP_ROW],
    })
    expect(r.deal.currentBalances.base).to.be.closeTo(OLD_BASE, 1e-6)
  })

  it('§4 a Combo deal is rebuilt as before', async () => {
    const { bot } = await reload({
      deal: stored([FUND]),
      orders: [...ENTRIES, TP_ROW],
    })
    const deal = bot.getDeal(DEAL_ID)
    expect(bot.keepsStoredLedger(deal)).to.equal(true)
    bot.combo = true
    expect(bot.keepsStoredLedger(deal)).to.equal(false)
  })

  it('§1.2 taking out a repeat does not rebuild over a missing row', async () => {
    const other = { price: 0.5, qty: 40, id: 'add-2' }
    const r = await reload({
      // `add-1` booked twice, by an engine that wrote no ids.
      deal: stored(
        [FUND, FUND, other],
        round(NEW_BASE + 40),
        round(NEW_QUOTE + 20),
      ),
      orders: [...ENTRIES, FUND_ROW, TP_ROW],
    })
    expect(r.deal.funds.map((f: any) => f.id)).to.deep.equal(['add-1', 'add-2'])
    near(r.deal.currentBalances, { base: NEW_BASE + 40, quote: 0 })
    for (const upd of r.seen.saved) {
      if (upd?.currentBalances) {
        near(upd.currentBalances, { base: NEW_BASE + 40, quote: 0 })
      }
    }
  })
})
