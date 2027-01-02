/**
 * A cold restart of a real DCA helper: `loadOrders`, `_loadOrders`, the order
 * builders, `restoreWork` and `checkOrders` are the real ones. Everything that
 * reaches a venue or a database is recorded. Shared by the specs of 644 and
 * 646. Ids and amounts are synthetic: this file is public.
 */
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../utils/math'
import { OrderSizeTypeEnum, StatusEnum, StrategyEnum } from '../../types'

export const BOT_ID = '000000000000000000000b64'
export const DEAL_ID = '000000000000000000000d64'
const USER_ID = '000000000000000000000a64'
const SYMBOL = 'AAA-USDC'
const T0 = Date.now() - 60 * 24 * 60 * 60 * 1000

export const F = {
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
export const round = (n: number) => +n.toFixed(8)
const OLD_BASE = round(F.buys.reduce((a, [, q]) => a + q, 0))
const OLD_QUOTE = round(F.buys.reduce((a, [p, q]) => a + p * q, 0))
const FUND_QUOTE = round(F.fund.price * F.fund.qty)
export const NEW_BASE = round(OLD_BASE + F.fund.qty)
export const NEW_QUOTE = round(OLD_QUOTE + FUND_QUOTE)
export const FUND = { price: F.fund.price, qty: F.fund.qty }

export const settings: any = {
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

export const row = (over: any) => ({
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

export const ENTRIES = F.buys.map(([price, qty], i) =>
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
export const FUND_ROW = row({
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
export const tpRow = (quarantineReason?: string) =>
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

export const withLedger = (base: number, quote: number, over: any) =>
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
export const STALE = withLedger(OLD_BASE, OLD_QUOTE, {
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
export const STORED = withLedger(NEW_BASE, NEW_QUOTE, {
  funds: [FUND],
  pendingAddFunds: [],
  levels: { all: F.buys.length + 1, complete: F.buys.length + 1 },
})

export const full = (d: any) => ({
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
export const loadHelper = () => {
  Helper = createRequire(__filename)('./dcaHelper').default()
}

export const restart = async (o: {
  snapshotDeals: any[]
  snapshotOrders: any[]
  dbDeals: any[]
  dbOrders: any[]
  hyperliquid?: boolean
  /** Members put on the bot class before it loads. */
  over?: (proto: any) => void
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
    async getUsdRate() {
      return 1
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
  o.over?.(TestBot.prototype)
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

export const bookUntouched = (seen: any) => {
  expect(seen.placed, 'placed').to.deep.equal([])
  expect(seen.sent, 'sent').to.deep.equal([])
  expect(seen.cancelled, 'cancelled').to.deep.equal([])
  expect(seen.addFunds, 'funds re-sent').to.deep.equal([])
}

export const holdsTheFunds = (deal: any) => {
  expect(deal.currentBalances).to.deep.equal({ base: NEW_BASE, quote: 0 })
  expect(deal.initialBalances).to.deep.equal({ base: 0, quote: NEW_QUOTE })
  // An entry saved without an order id gets it when its row is found.
  expect(
    deal.funds.map(({ price, qty }: any) => ({ price, qty })),
  ).to.deep.equal([FUND])
  expect(deal.pendingAddFunds).to.deep.equal([])
}
