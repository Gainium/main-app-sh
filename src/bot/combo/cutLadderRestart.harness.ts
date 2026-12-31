process.env.NODE_ENV = 'testing'

/**
 * Main-app spec 629: a service restart of a Combo bot from a Redis snapshot
 * whose exit lines were already cut to the position. Drives the REAL
 * `loadMinigrids` and then the REAL restart branch of `checkOrders`. Only the
 * venue, the stores and the level sizing are stubbed.
 *
 * Each minigrid is given by the exits its balances hold (`full`), the lines the
 * snapshot carries (`snapshot`) and the orders resting on the book. Spec 632
 * adds the ladder it opened with (`opening`) and its own filled orders
 * (`fills`), which the orders store then returns.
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
  /** Spec 632: its own orders with an executed quantity. */
  fills?: GridFill[]
  /** The exits it opened with. Default: `full`. */
  opening?: Line[]
  /** What its opening order filled. Default: the opening exits. */
  openingFill?: number
  /** Fills it booked. Default: as many as `fills`. */
  booked?: { buy: number; sell: number }
  /** Real fields of the row, over the made-up ones. */
  schema?: Record<string, unknown>
}

export type GridFill = {
  side: 'BUY' | 'SELL'
  qty: number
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
  /** Size the levels with the engine's own code, from the row's settings. */
  realLevels?: { pricePrecision: number; fee: number; tags?: string[] }
  /** No snapshot: the load reads the rows from the database. */
  fromMongo?: boolean
  /** The orders store cannot be read. */
  ordersFail?: boolean
  /** Fields of the deal, over the made-up ones. */
  deal?: Record<string, unknown>
  /** Default: every snapshot line of at least the venue minimum. */
  resting?: { id: string; line: Line }[]
  /** Send lines through the real venue-minimum check (spec 312) first. */
  venueMinimum?: boolean
  /**
   * What a cancel of this resting exit comes back with. Default: CANCELED.
   * `REPORTED`: the venue's own report came first and dropped the row.
   */
  onCancel?: (line: Line) => 'CANCELED' | 'FILLED' | 'NEW' | 'REPORTED'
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
      initialBalances: m.opening
        ? balances({ ...m, full: m.opening, row: undefined, entries: [] })
        : balances(m),
      currentBalances: balances(m),
      ...(m.fills
        ? {
            transactions: m.booked ?? {
              buy: m.fills.filter((f) => f.side === 'BUY').length,
              sell: m.fills.filter((f) => f.side === 'SELL').length,
            },
          }
        : {}),
      ...m.schema,
    },
  }))
  const filledOrders = opts.minigrids.flatMap((m) =>
    m.fills
      ? [
          {
            clientOrderId: `${m.schema?.dcaOrderId ?? `D-RO-${m.id}`}`,
            typeOrder: 'dealRegular',
            side: entry,
            status: 'FILLED',
            executedQty: `${m.openingFill ?? sumQty(m.opening ?? m.full)}`,
          },
          ...m.fills.map((f, i) => ({
            clientOrderId: `CMB-GR-${m.id}-${i}`,
            minigridId: m.id,
            typeOrder: TypeOrderEnum.dealGrid,
            side: f.side,
            status: f.status ?? 'FILLED',
            executedQty: `${f.qty}`,
          })),
        ]
      : [],
  )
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
      tags: opts.realLevels?.tags,
      ...opts.deal,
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
      settings: { name: 'bot', pair: [SYMBOL], futures: !!opts.futures },
      created: '2025-07-01T00:00:00.000Z',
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
      readData: async () => ({
        status: 'OK',
        data: { result: opts.fromMongo ? snapshot.map((m) => m.schema) : [] },
      }),
    }
    ordersDb = {
      readData: async () =>
        opts.ordersFail
          ? { status: 'NOTOK', reason: 'no store' }
          : { status: 'OK', data: { result: filledOrders } },
    }
    async getUserFee() {
      return { maker: opts.realLevels?.fee ?? 0 }
    }
    async getFromRedis(key: string) {
      return key === 'minigrids' && !opts.fromMongo
        ? structuredClone(snapshot)
        : undefined
    }
    async setToRedis() {}
    saveMinigridToRedis() {}
    async saveMinigrid(m: any, changed: any) {
      this.saved.push({ id: m.schema._id, changed })
    }
    async baseAssetPrecision() {
      return opts.precision
    }
    async generateBasicGrids(...args: any[]) {
      if (opts.realLevels) {
        return super.generateBasicGrids(...args)
      }
      return [{ number: 0, price: { buy: 1, sell: 2 } }]
    }
    async generateGridsOnPrice(...all: any[]) {
      const [args] = all
      if (opts.rebuildFails) {
        throw new Error('no levels')
      }
      if (opts.realLevels) {
        return super.generateGridsOnPrice(...all)
      }
      this.generated.push(args._budget)
      const m = opts.minigrids[args._budget - 1]
      // Asked for the ladder it opened with: spec 632, a short's opening base.
      if (m.opening && args._side === OrderSideEnum.buy && !isLong) {
        return m.opening.map((l) => grid(m.id, exit, l))
      }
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
    async placeOrders(_b: string, _s: string, d: string, orders: any) {
      const sent = opts.venueMinimum
        ? await this.fitGridLevelsToVenueMinimum(SYMBOL, d, orders)
        : orders
      for (const g of sent.cancel) {
        const o = this.orders.get(g.newClientOrderId)
        const status = opts.onCancel?.([+g.price, +g.qty]) ?? 'CANCELED'
        if (o && status === 'REPORTED') {
          this.noteSpentClientOrderId(o.clientOrderId)
          this.orders.delete(o.clientOrderId)
        } else if (o) {
          this.orders.set(o.clientOrderId, {
            ...o,
            status,
            executedQty: status === 'FILLED' ? o.origQty : o.executedQty,
          })
        }
        if (status === 'NEW') {
          continue
        }
        this.cancelled.push(g)
      }
      this.placed.push(...sent.new)
    }
    async getLatestPrice() {
      return 0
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
        priceAssetPrecision: opts.realLevels?.pricePrecision ?? 2,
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
    exit,
    dealId: DEAL_ID,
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
