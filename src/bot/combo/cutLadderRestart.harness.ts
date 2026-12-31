process.env.NODE_ENV = 'testing'

/**
 * Main-app spec 629: a service restart of a Combo bot from a Redis snapshot
 * whose exit lines were already cut to the position. Drives the REAL
 * `loadMinigrids` and then the REAL restart branch of `checkOrders`. Only the
 * venue, the stores and the level sizing are stubbed.
 *
 * Each minigrid is given by the exits its balances hold (`full`), the lines the
 * snapshot carries (`snapshot`) and the orders resting on the book.
 */
import { createRequire } from 'module'
import { MathHelper } from '../../utils/math'
import { OrderSideEnum, TypeOrderEnum } from '../../../types'

export type Line = [price: number, qty: number]

export type CutMinigrid = {
  id: string
  full: Line[]
  snapshot: Line[]
  /** Entry lines, the same in the row, the snapshot and the book. */
  entries?: Line[]
  /** The row's own exits when the last fill left less than the budget makes. */
  row?: Line[]
  status?: string
}

const DEAL_ID = '000000000000000000000d29'
const BOT_ID = '000000000000000000000b29'
const SYMBOL = 'BTCUSDT'

export const sumQty = (lines: Line[]) =>
  +lines.reduce((a, [, q]) => a + q, 0).toFixed(8)

export const cutLadderRestart = async (opts: {
  isLong?: boolean
  futures?: boolean
  coinm?: boolean
  position: number
  noDeal?: boolean
  /** The level sizing throws. */
  rebuildFails?: boolean
  precision: number
  minAmount: number
  minigrids: CutMinigrid[]
  /** Default: every snapshot line of at least the venue minimum. */
  resting?: { id: string; line: Line }[]
}) => {
  const Helper = createRequire(__filename)('../comboHelper').default() as any
  const isLong = opts.isLong ?? true
  const step = +(10 ** -opts.precision).toFixed(opts.precision)
  const exit = isLong ? OrderSideEnum.sell : OrderSideEnum.buy
  const entry = isLong ? OrderSideEnum.buy : OrderSideEnum.sell
  const symbol = { symbol: SYMBOL, baseAsset: 'BTC', quoteAsset: 'USDT' }
  const grid = (id: string, side: OrderSideEnum, [price, qty]: Line) => ({
    number: 0,
    price,
    qty,
    side,
    newClientOrderId: `CMB-GR-old-${id}-${price}`,
    type: TypeOrderEnum.dealGrid,
    dealId: DEAL_ID,
    minigridId: id,
  })
  const balances = (m: CutMinigrid) => {
    const exits = m.row ?? m.full
    const value = (l: Line[]) => l.reduce((a, [p, q]) => a + p * q, 0)
    return isLong
      ? { base: sumQty(exits), quote: value(m.entries ?? []) }
      : { base: sumQty(m.entries ?? []), quote: value(exits) }
  }
  const snapshot = opts.minigrids.map((m, i) => ({
    initialGrids: [{ number: 0, price: { buy: 1, sell: 2 } }],
    currentOrders: [
      ...(m.entries ?? []).map((l) => grid(m.id, entry, l)),
      ...m.snapshot.map((l) => grid(m.id, exit, l)),
    ],
    schema: {
      _id: m.id,
      botId: BOT_ID,
      dealId: DEAL_ID,
      dcaOrderId: `D-RO-${m.id}`,
      status: m.status ?? 'active',
      symbol,
      createTime: 1,
      initialPrice: 100,
      lastPrice: 100,
      lastSide: entry,
      // The budget names the minigrid to the stubbed level sizing.
      settings: { lowPrice: 1, topPrice: 2, levels: 5, budget: i + 1 },
      grids: { buy: 0, sell: 0 },
      initialBalances: balances(m),
      currentBalances: balances(m),
    },
  }))
  const deal = {
    deal: {
      _id: DEAL_ID,
      botId: BOT_ID,
      status: 'open',
      symbol,
      settings: {},
      lastPrice: 100,
      createTime: 1,
      initialBalances: { base: isLong ? 0 : opts.position, quote: 100 },
      currentBalances: { base: isLong ? opts.position : 0, quote: 100 },
      fundsScale: [],
    },
    initialOrders: [],
    currentOrders: [],
    previousOrders: [],
  }
  let n = 0
  const resting = (
    opts.resting ??
    opts.minigrids.flatMap((m) =>
      m.snapshot
        .filter(([, q]) => q >= opts.minAmount)
        .map((l) => ({ id: m.id, line: l })),
    )
  )
    .map((r) => ({ ...r, side: exit }))
    .concat(
      opts.minigrids.flatMap((m) =>
        (m.entries ?? []).map((l) => ({ id: m.id, line: l, side: entry })),
      ),
    )
    .map(({ id, line, side }) => ({
      symbol: SYMBOL,
      clientOrderId: `CMB-GR-resting-${++n}`,
      orderId: `${n}`,
      botId: BOT_ID,
      dealId: DEAL_ID,
      minigridId: id,
      typeOrder: TypeOrderEnum.dealGrid,
      side,
      price: `${line[0]}`,
      origPrice: `${line[0]}`,
      origQty: line[1].toFixed(opts.precision),
      executedQty: '0',
      status: 'NEW',
      updateTime: 1790171253829,
    }))

  class TestBot extends Helper {
    botId = BOT_ID
    botType = 'combo'
    combo = true
    math = new MathHelper()
    data: any = {
      settings: { name: 'bot', pair: [SYMBOL] },
      status: 'open',
      exchange: 'okx',
      flags: [],
      paperContext: false,
    }
    deals = new Map([[DEAL_ID, deal]])
    orders = new Map<string, any>(resting.map((r) => [r.clientOrderId, r]))
    minigridDealMap = new Map<string, Set<string>>()
    placed: any[] = []
    cancelled: any[] = []
    saved: any[] = []
    logs: string[] = []
    warns: string[] = []
    generated: number[] = []
    loadingComplete = true
    serviceRestart = true
    secondRestart = false
    blockCheck = false
    ids = 0
    minigridDb = {
      readData: async () => ({ status: 'OK', data: { result: [] } }),
    }
    async getFromRedis(key: string) {
      return key === 'minigrids' ? structuredClone(snapshot) : undefined
    }
    async setToRedis() {}
    saveMinigridToRedis() {}
    async saveMinigrid(m: any, changed: any) {
      this.saved.push({ id: m.schema._id, changed })
    }
    async baseAssetPrecision() {
      return opts.precision
    }
    async generateBasicGrids() {
      return [{ number: 0, price: { buy: 1, sell: 2 } }]
    }
    async generateGridsOnPrice(args: any) {
      if (opts.rebuildFails) {
        throw new Error('no levels')
      }
      this.generated.push(args._budget)
      const m = opts.minigrids[args._budget - 1]
      return [
        ...(m.entries ?? []).map((l) => grid(m.id, entry, l)),
        ...m.full.map((l) => grid(m.id, exit, l)),
      ]
    }
    shouldProceed() {
      return true
    }
    async isDealForTPLevelCheck() {
      return false
    }
    isOrderQuarantined() {
      return false
    }
    clearOrderStrikes() {}
    async getOrderForReconcile(o: any) {
      return { status: 'OK', data: { ...o } }
    }
    async mergeCommonOrderWithOrder(d: any) {
      return d
    }
    updateOrderOnDb() {}
    processFilledOrder() {}
    getOrderId(prefix: string) {
      return `${prefix}-fresh-${++this.ids}`
    }
    async placeOrders(_b: string, _s: string, _d: string, orders: any) {
      this.placed.push(...orders.new)
      this.cancelled.push(...orders.cancel)
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
    get futures() {
      return !!opts.futures
    }
    get coinm() {
      return !!opts.coinm
    }
    getDeal(id?: string) {
      return id === DEAL_ID && !opts.noDeal ? deal : undefined
    }
    getOrdersByStatusAndDealId({ status }: { status?: string | string[] }) {
      const statuses = status ? [status].flat() : undefined
      return [...this.orders.values()].filter(
        (o) => !statuses || statuses.includes(o.status),
      )
    }
    async getExchangeInfo() {
      return {
        baseAsset: { step, minAmount: opts.minAmount },
        quoteAsset: { minAmount: 0 },
      }
    }
    async getAggregatedSettings() {
      return {}
    }
    async postUserNotice() {}
    handleLog(m: string) {
      this.logs.push(m)
    }
    handleDebug() {}
    handleWarn(m: string) {
      this.warns.push(m)
    }
    handleErrors(m: string) {
      this.warns.push(m)
    }
  }
  const bot = new (TestBot as any)()
  bot.isLong = isLong
  await bot.loadMinigrids()

  const pick = (grids: any[], side: OrderSideEnum): Line[] =>
    grids
      .filter((g) => g.side === side)
      .map((g): Line => [+g.price, +g.qty])
      .sort((a, b) => a[0] - b[0])
  const ladder = (id: string, side = exit) =>
    pick(bot.getMinigrid(id).currentOrders, side)
  return {
    bot,
    ladder,
    entry,
    loaded: opts.minigrids.map((m) => ladder(m.id)),
    /** The restart's reconcile; returns the exits on the book after it. */
    async reconcile() {
      bot.secondRestart = true
      await bot.checkOrders(BOT_ID)
      const gone = new Set(bot.cancelled.map((g: any) => g.newClientOrderId))
      const kept = resting.filter((o) => !gone.has(o.clientOrderId))
      return {
        placed: pick(bot.placed, exit),
        cancelled: pick(bot.cancelled, exit),
        entriesTouched: [...bot.placed, ...bot.cancelled].filter(
          (g: any) => g.side === entry,
        ).length,
        book: pick(
          [
            ...kept.map((o) => ({
              side: o.side,
              price: o.price,
              qty: o.origQty,
            })),
            ...bot.placed,
          ],
          exit,
        ),
      }
    },
  }
}
