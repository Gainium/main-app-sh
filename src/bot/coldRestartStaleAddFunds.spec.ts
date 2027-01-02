process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec `644.a-restart-keeps-funds-added-to-a-deal`.
 *
 * A cold restart over a Redis snapshot written before funds were booked on a
 * deal, and a Mongo deal that holds them. The order row of the added funds is
 * in the snapshot (cancelled, part-filled) and missing from Mongo.
 *
 * Drives the REAL DCA `loadOrders`, `_loadOrders`, order builders,
 * `restoreWork` and `checkOrders`. Everything that reaches a venue is recorded.
 * Ids and amounts are synthetic: this file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../utils/math'
import { OrderSizeTypeEnum, StatusEnum, StrategyEnum } from '../../types'
import { computeDealUnrealizedNet } from './dealUnrealizedPnl'

const BOT_ID = '000000000000000000000b64'
const DEAL_ID = '000000000000000000000d64'
const USER_ID = '000000000000000000000a64'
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
  /** The amount first asked for, in quote, as the snapshot still holds it. */
  pending: '156',
  /** The resting take profit, sized before the funds were added. */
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
/** Cancelled with most of it bought. In the snapshot only. */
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
const tpRow = (quarantineReason?: string) =>
  row({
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
    ...(quarantineReason
      ? {
          quarantine: {
            strikes: 3,
            firstAt: T0 + 6000,
            lastAt: T0 + 7000,
            since: T0 + 7000,
            reason: quarantineReason,
            runId: 'r',
          },
        }
      : {}),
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

const withLedger = (base: number, quote: number, over: any) =>
  dealDoc({
    settings: { ...settings, avgPrice: round(quote / base), changed: false },
    avgPrice: round(quote / base),
    displayAvg: round(quote / base),
    size: base,
    cost: quote,
    initialBalances: { base: 0, quote },
    currentBalances: { base, quote: 0 },
    usage: {
      current: { base: 0, quote },
      max: { base: 0, quote },
    },
    levels: { all: F.buys.length, complete: F.buys.length },
    ...over,
  })

/** As saved before the funds were booked: still asking for them. */
const STALE = withLedger(OLD_BASE, OLD_QUOTE, {
  initialBalances: { base: 0, quote: round(OLD_QUOTE + +F.pending) },
  currentBalances: { base: OLD_BASE, quote: +F.pending },
  funds: [],
  pendingAddFunds: [
    {
      id: 'add-1',
      qty: F.pending,
      useLimitPrice: true,
      limitPrice: `${F.fund.price}`,
      asset: 'quote',
    },
  ],
})
/** As the database holds it. */
const STORED = withLedger(NEW_BASE, NEW_QUOTE, {
  funds: [FUND],
  pendingAddFunds: [],
  levels: { all: F.buys.length + 1, complete: F.buys.length + 1 },
})

const full = (d: any) => ({
  deal: d,
  initialOrders: [],
  currentOrders: [],
  previousOrders: [],
  closeBySl: false,
  closeByTp: false,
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

const restart = async (o: {
  snapshotDeals: any[]
  snapshotOrders: any[]
  dbDeals: any[]
  dbOrders: any[]
  hyperliquid?: boolean
}) => {
  const seen = {
    placed: [] as any[],
    sent: [] as any[],
    cancelled: [] as any[],
    addFunds: [] as any[],
    asked: [] as string[],
    saved: [] as any[],
    logs: [] as string[],
    dealSnapshot: undefined as any,
    orderSnapshot: undefined as any,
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
    secondRestart = false
    pairs = new Set([SYMBOL])
    data: any = {
      settings: { ...settings, name: 'bot', pair: [SYMBOL] },
      status: 'closed',
      exchange: o.hyperliquid ? 'hyperliquid' : 'binance',
      flags: [],
    }
    dealsDb = {
      ...reader(o.dbDeals),
      // The bot query of `loadOrders` reads deals as an array.
      readData: async (q: any) => ({
        status: StatusEnum.ok,
        data: { result: clone(o.dbDeals.filter((r) => matches(r, q))) },
      }),
    }
    ordersDb = reader(o.dbOrders)
    async getFromRedis(key: string) {
      if (key === 'deals') return clone(o.snapshotDeals)
      if (key === 'orders') return clone(o.snapshotOrders)
      return null
    }
    setOrdersToRedis() {
      seen.orderSnapshot = clone([...(this as any).allOrders])
    }
    setDealToRedis() {
      seen.dealSnapshot = clone([...(this as any).deals.values()])
    }
    async saveDeal(d: any, upd: any) {
      seen.saved.push({ id: d?.deal?._id, upd })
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
    async addDealFunds(...a: any[]) {
      seen.addFunds.push(a)
    }
    async getOrderForReconcile(r: any) {
      seen.asked.push(r.clientOrderId)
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
      return !!o.hyperliquid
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
  await bot.restoreWork()
  // The snapshots are written on a delay: what a later restart reads is the
  // state the process was left in.
  bot.setDealToRedis()
  bot.setOrdersToRedis()
  const errors = seen.logs.filter((l) => l.startsWith('ERROR'))
  expect(errors).to.deep.equal([])
  return { bot, seen, deal: bot.getDeal(DEAL_ID)?.deal }
}

const bookUntouched = (seen: any) => {
  expect(seen.placed, 'placed').to.deep.equal([])
  expect(seen.sent, 'sent').to.deep.equal([])
  expect(seen.cancelled, 'cancelled').to.deep.equal([])
  expect(seen.addFunds, 'funds re-sent').to.deep.equal([])
}

const holdsTheFunds = (deal: any) => {
  expect(deal.currentBalances).to.deep.equal({ base: NEW_BASE, quote: 0 })
  expect(deal.initialBalances).to.deep.equal({ base: 0, quote: NEW_QUOTE })
  // An entry saved without an order id gets it when its row is found.
  expect(
    deal.funds.map(({ price, qty }: any) => ({ price, qty })),
  ).to.deep.equal([FUND])
  expect(deal.pendingAddFunds).to.deep.equal([])
}

/** Name, row, on Hyperliquid, asked about at start. */
const TP_STATES: [string, any, boolean, boolean][] = [
  ['no longer polled', tpRow('Order not found'), false, false],
  ['polled and open on the venue', tpRow('unknownOid'), true, true],
  ['never quarantined', tpRow(), false, true],
]

describe('a restart keeps funds added to a deal (spec 644)', () => {
  before(function () {
    this.timeout(240000)
    Helper = createRequire(__filename)('./dcaHelper').default()
  })

  for (const [name, tp, hyperliquid, polled] of TP_STATES) {
    const world = () => ({
      snapshotDeals: [full(STALE)],
      snapshotOrders: [...ENTRIES, FUND_ROW, tp],
      dbDeals: [STORED],
      dbOrders: [...ENTRIES, tp],
      hyperliquid,
    })

    describe(`take profit ${name}`, () => {
      it('§1.1 the deal holds the added funds after the restart', async () => {
        const { deal, seen } = await restart(world())
        holdsTheFunds(deal)
        expect(seen.logs.join('\n')).to.contain(
          'funds were added after the snapshot',
        )
      })

      it('§1.2 no order is placed, cancelled or resized, and no funds are sent again', async () => {
        const { seen, bot } = await restart(world())
        bookUntouched(seen)
        // The start-up check did run: it asks about a take profit it still polls.
        expect(seen.asked.includes('D-TP-old')).to.equal(polled)
        const resting = bot.allOrders.filter((r: any) => r.status === 'NEW')
        expect(
          resting.map((r: any) => [r.clientOrderId, r.price, r.origQty]),
        ).to.deep.equal([['D-TP-old', `${F.tp.price}`, `${F.tp.qty}`]])
      })

      it('§1.3 a second restart neither drops nor books them again', async () => {
        const first = await restart(world())
        const second = await restart({
          ...world(),
          snapshotDeals: first.seen.dealSnapshot,
          snapshotOrders: first.seen.orderSnapshot,
        })
        holdsTheFunds(second.deal)
        bookUntouched(second.seen)
        expect(second.seen.logs.join('\n')).not.to.contain('is older than DB')
      })

      it('§1.5 balances rebuilt from the orders later still hold them', async () => {
        const first = await restart(world())
        const second = await restart({
          ...world(),
          snapshotDeals: first.seen.dealSnapshot,
          snapshotOrders: first.seen.orderSnapshot,
        })
        for (const { bot } of [first, second]) {
          const live = bot.getDeal(DEAL_ID)
          await bot.updateDealBalances(live, true)
          holdsTheFunds(live.deal)
        }
      })
    })
  }

  it('§1.5 a row the database has as well is loaded once', async () => {
    const { bot } = await restart({
      snapshotDeals: [full(STALE)],
      snapshotOrders: [...ENTRIES, FUND_ROW, tpRow('Order not found')],
      dbDeals: [STORED],
      dbOrders: [...ENTRIES, FUND_ROW, tpRow('Order not found')],
    })
    const live = bot.getDeal(DEAL_ID)
    await bot.updateDealBalances(live, true)
    holdsTheFunds(live.deal)
  })

  it('§1.2 control: the recorders see a placement and funds sent again', async () => {
    const tp = tpRow()
    const { bot, seen } = await restart({
      snapshotDeals: [full(STALE)],
      snapshotOrders: [...ENTRIES, FUND_ROW, tp],
      // No stored copy with the funds: the old request is still pending.
      dbDeals: [STALE],
      dbOrders: [...ENTRIES, tp],
    })
    bookUntouched(seen)
    await bot.resendPendingFunds(bot.getDeal(DEAL_ID))
    expect(seen.addFunds).to.have.length(1)
    bot.allOrders
      .filter((r: any) => r.clientOrderId === 'D-TP-old')
      .forEach((r: any) => bot.deleteOrder(r.clientOrderId))
    bot.getDeal(DEAL_ID).currentOrders = [
      { type: 'dealTP', side: 'SELL', price: F.tp.price, qty: F.tp.qty },
    ]
    await bot.placeMissingGridTps(BOT_ID, DEAL_ID, new Set())
    expect(seen.placed).to.have.length(1)
  })

  it('§1.1 the unrealized result is that of the whole position', async () => {
    const { deal } = await restart({
      snapshotDeals: [full(STALE)],
      snapshotOrders: [...ENTRIES, FUND_ROW, tpRow('Order not found')],
      dbDeals: [STORED],
      dbOrders: [...ENTRIES, tpRow('Order not found')],
    })
    const price = 0.3
    const net = computeDealUnrealizedNet(deal, price, 1, 0, false)
    expect(net?.unrealizedUsd).to.be.closeTo(NEW_BASE * price - NEW_QUOTE, 1e-6)
    expect(net?.valueUsd).to.be.closeTo(NEW_BASE * price, 1e-6)
  })

  it('§1.4 a snapshot with funds the database has not stored yet is kept', async () => {
    const { deal, seen } = await restart({
      snapshotDeals: [full(STORED)],
      snapshotOrders: [...ENTRIES, FUND_ROW, tpRow('Order not found')],
      dbDeals: [STALE],
      dbOrders: [...ENTRIES, FUND_ROW, tpRow('Order not found')],
    })
    holdsTheFunds(deal)
    bookUntouched(seen)
    expect(seen.logs.join('\n')).not.to.contain('is older than DB')
  })

  it('§1.4 a snapshot one fill ahead of the database is kept', async () => {
    const later = { price: 0.5, qty: 10, id: 'add-2' }
    const ahead = { ...STORED, funds: [FUND, later] }
    const { deal } = await restart({
      snapshotDeals: [full(ahead)],
      snapshotOrders: [...ENTRIES, FUND_ROW, tpRow('Order not found')],
      dbDeals: [STORED],
      dbOrders: [...ENTRIES, tpRow('Order not found')],
    })
    expect(deal.funds.map((f: any) => f.qty)).to.deep.equal([
      FUND.qty,
      later.qty,
    ])
  })
})
