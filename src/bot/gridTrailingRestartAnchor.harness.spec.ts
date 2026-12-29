process.env.NODE_ENV = 'testing'

/**
 * Spec 619. A trailing move leaves the grid's empty level where the move put
 * it. Every later rebuild of the ladder (service restart, full restart, held
 * levels) has to start from there until a newer fill moves it again; starting
 * from the older fill swaps the sides of the levels the moves placed.
 *
 * Driven over the real `loadOrders`, `generateGrids`, `limitOrders`,
 * `checkOrders`, `swapAssets` and `ladderForHeldLevels`; the venue and the
 * databases are fakes. Identifiers are synthetic.
 *
 * Run: `npm test` (mocha). No network / DB.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../utils/math'
import { gridTrailingMoveAnchor } from './gridTrailing'
import {
  BotType,
  ExchangeEnum,
  OrderSideEnum,
  StatusEnum,
  TypeOrderEnum,
  type Grid,
  type GridTrailingState,
  type Order,
} from '../../types'

const PAIR = 'ABCUSDT'
const NOW = Date.now()
const HOUR = 3600 * 1000
const MOVED_AT = NOW - 2 * HOUR
const BEFORE_MOVE = NOW - 5 * HOUR
const AFTER_MOVE = NOW - HOUR

const pairInfo = {
  pair: PAIR,
  baseAsset: { name: 'ABC', minAmount: 0.001, step: 0.001, maxAmount: 1e9 },
  quoteAsset: { name: 'USDT', minAmount: 0.5 },
  priceAssetPrecision: 2,
}

/** Levels 100, 110 … 200. */
const LEVELS = [100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200]

type Case = {
  dir: 'up' | 'down'
  futures: boolean
  strategy: string
  /** The gap and side the move placed its orders with. */
  gap: number
  side: OrderSideEnum
  /** A level inside the range that filled before the move. */
  fill: { price: number; side: string }
}

const UP_LONG: Case = {
  dir: 'up',
  futures: true,
  strategy: 'LONG',
  gap: 200,
  side: OrderSideEnum.buy,
  fill: { price: 160, side: 'SELL' },
}
const DOWN_SHORT: Case = {
  dir: 'down',
  futures: true,
  strategy: 'SHORT',
  gap: 100,
  side: OrderSideEnum.sell,
  fill: { price: 150, side: 'BUY' },
}
const DOWN_SPOT: Case = {
  dir: 'down',
  futures: false,
  strategy: 'LONG',
  gap: 110,
  side: OrderSideEnum.buy,
  fill: { price: 140, side: 'BUY' },
}

const trailing = (c: Case): GridTrailingState =>
  ({
    originLow: c.dir === 'up' ? 90 : 110,
    originTop: c.dir === 'up' ? 190 : c.futures ? 210 : 200,
    originLevels: c.futures || c.dir === 'up' ? 10 : 9,
    originBudget: 1000,
    levelQuote: 100,
    movesUp: c.dir === 'up' ? 1 : 0,
    movesDown: c.dir === 'down' && c.futures ? 1 : 0,
    levelsAddedDown: c.dir === 'down' && !c.futures ? 1 : 0,
    extraQuote: 0,
    lastMoveAt: MOVED_AT,
    stopped: null,
    history: [{ at: MOVED_AT, dir: c.dir, low: 100, top: 200, levels: 10 }],
  }) as unknown as GridTrailingState

let Grid_: any

const makeBot = (
  c: Case,
  fillAt: number | null,
  opts: { trail?: GridTrailingState | null; market?: number } = {},
) => {
  const rows = new Map<string, Order>()
  const row = (over: Partial<Order>) =>
    ({
      symbol: PAIR,
      baseAsset: 'ABC',
      quoteAsset: 'USDT',
      orderId: `V-${over.clientOrderId}`,
      typeOrder: TypeOrderEnum.regular,
      type: 'LIMIT',
      price: over.origPrice,
      origQty: '1',
      executedQty: '0',
      status: 'NEW',
      updateTime: MOVED_AT + 1,
      exchange: ExchangeEnum.binanceUsdm,
      exchangeUUID: '',
      botId: 'b',
      userId: 'u',
      ...over,
    }) as unknown as Order
  const cached =
    fillAt === null
      ? null
      : row({
          clientOrderId: 'FILL',
          origPrice: `${c.fill.price}`,
          side: c.fill.side as Order['side'],
          status: 'FILLED',
          executedQty: '1',
          updateTime: fillAt,
        })
  if (cached) rows.set('FILL', cached)
  const sent: string[] = []
  const logs: string[] = []
  let ids = 0
  const bot: any = Object.create(Grid_.prototype)
  for (const m of [
    'handleLog',
    'handleDebug',
    'handleWarn',
    'handleErrors',
    'handleError',
  ]) {
    bot[m] = (...a: any[]) =>
      logs.push(a.map((x) => x?.stack ?? String(x)).join(' '))
  }
  Object.assign(bot, {
    botId: 'b',
    userId: 'u',
    botType: BotType.grid,
    math: new MathHelper(),
    exchange: {},
    data: {
      exchange: ExchangeEnum.binanceUsdm,
      exchangeUUID: '',
      status: 'open',
      settings: {
        pair: PAIR,
        lowPrice: 100,
        topPrice: 200,
        levels: 10,
        gridType: 'arithmetic',
        sellDisplacement: 0,
        budget: 1000,
        updatedBudget: true,
        newBalance: true,
        profitCurrency: 'quote',
        orderFixedIn: 'base',
        useOrderInAdvance: false,
        ordersInAdvance: 6,
        futures: c.futures,
        futuresStrategy: c.strategy,
      },
      gridTrailing: opts.trail === undefined ? trailing(c) : opts.trail,
      created: new Date(NOW - 100 * HOUR),
      initialPriceStart: 150,
      initialPrice: 150,
      workingShift: [{}],
    },
    positionBooked: new Set(),
    seedBookedPosition: async () => undefined,
    restart: true,
    serviceRestart: true,
    loadingComplete: false,
    blockCheck: false,
    orders: new Map(),
    ordersInProgress: new Set(),
    filledWhileLoading: new Map(),
    runAfterLoadingQueue: [],
    lastOrder: { time: 0, price: 0, side: OrderSideEnum.buy },
    getExchangeInfo: async () => pairInfo,
    getUserFee: async () => ({ maker: 0.0002, taker: 0.0004 }),
    getLatestPrice: async () => opts.market ?? 155,
    startMethod: () => 'm',
    endMethod: () => undefined,
    shouldProceed: () => true,
    beginOrderCheckRun: () => undefined,
    endOrderCheckRun: () => undefined,
    beginRestartProbeBudget: () => undefined,
    endRestartProbeBudget: () => undefined,
    restartProbeExhausted: () => true,
    isOrderQuarantined: () => false,
    isPromotedCancel: () => false,
    isGridClosing: () => false,
    closeLevelOverCovers: () => null,
    clearAllOrderQuarantine: async () => undefined,
    countBalances: async () => undefined,
    generateCurrentBalances: async () => undefined,
    generateInitialBalances: async () => undefined,
    primeCancelBatch: async () => undefined,
    clearCancelBatch: () => undefined,
    updateProgress: () => undefined,
    updateData: () => undefined,
    emit: () => undefined,
    refreshTpSlEntry: () => undefined,
    processFeeBalance: () => undefined,
    setOrdersToRedis: () => undefined,
    removeFromRedis: () => undefined,
    getFromRedis: async () => cached,
    setToRedis: () => undefined,
    setOrder: (o: Order) => bot.orders.set(o.clientOrderId, o),
    getOrderFromMap: (id: string) => bot.orders.get(id),
    getOrdersByStatusAndDealId: ({ defaultStatuses, status }: any) =>
      [...bot.orders.values()].filter((o: any) =>
        defaultStatuses
          ? ['NEW', 'PARTIALLY_FILLED'].includes(o.status)
          : o.status === status,
      ),
    getOrderId: () => `N-${ids++}`,
    _loadOrders: async () => [...rows.values()],
    ordersDb: {
      readData: async (_q: any, _f?: any, _o?: any, isArray?: boolean) => ({
        status: StatusEnum.ok,
        data: { result: isArray ? [] : (cached ?? undefined) },
      }),
    },
    transactionDb: {
      readData: async (q: any) => ({
        status: StatusEnum.ok,
        data: {
          result: (q.index?.$in ?? []).map((index: string) => ({ index })),
        },
      }),
    },
    cancelGridOnExchange: async (g: Grid) => {
      const o: any = [...bot.orders.values()].find(
        (r: any) =>
          r.status === 'NEW' && r.side === g.side && +r.origPrice === g.price,
      )
      if (!o) return
      bot.orders.delete(o.clientOrderId)
      rows.delete(o.clientOrderId)
      sent.push(`CANCEL ${o.side} ${o.origPrice}`)
      return { ...o, status: 'CANCELED' }
    },
    sendGridToExchange: async (g: Grid) => {
      sent.push(`${g.side} ${g.price}`)
      const o = row({
        clientOrderId: g.newClientOrderId,
        side: g.side,
        origPrice: `${g.price}`,
        origQty: `${g.qty}`,
      } as Partial<Order>)
      rows.set(o.clientOrderId, o)
      bot.setOrder(o)
      return o
    },
  })
  const resting = (side: string) =>
    [...rows.values()]
      .filter((o) => o.status === 'NEW' && o.side === side)
      .map((o) => +o.origPrice)
      .sort((a, b) => a - b)
  return { bot, sent, logs, resting }
}

/** The book exactly as `applyGridTrailing` leaves it, then a service restart. */
const serviceRestart = async (
  c: Case,
  fillAt: number | null,
  opts?: Parameters<typeof makeBot>[2],
) => {
  const t = makeBot(c, fillAt, opts)
  await t.bot.loadOrders()
  await t.bot.generateGrids()
  await t.bot.limitOrders('b', c.side, c.gap)
  const placed = { BUY: t.resting('BUY'), SELL: t.resting('SELL') }
  t.sent.length = 0
  t.bot.grids = []
  t.bot.orders.clear()
  await t.bot.loadOrders()
  await t.bot.generateGrids()
  await t.bot.checkOrders(t.bot.lastFilled && +t.bot.lastFilled.price)
  expect(t.logs.filter((l) => l.includes('Check orders failed'))).to.deep.equal(
    [],
  )
  return { ...t, placed }
}

/** The anchor a full restart hands to `limitOrders`. */
const fullRestart = async (
  c: Case,
  fillAt: number | null,
  opts: Parameters<typeof makeBot>[2] & { restart?: boolean } = {},
) => {
  const { bot } = makeBot(c, fillAt, opts)
  bot.serviceRestart = false
  bot.restart = opts.restart ?? true
  await bot.loadOrders()
  await bot.generateGrids()
  // A first start skips the opening swap: not what is under test.
  bot.getFuturesTopUp = async () => ({ qty: 0 })
  bot.getQtyToSwap = async () => 0
  bot.runAfterLoading = async () => undefined
  const calls: unknown[][] = []
  bot.limitOrders = async (_: string, side: string, price?: number) => {
    calls.push([side, price])
  }
  await bot.swapAssets()
  return calls
}

const above = (p: number) => LEVELS.filter((l) => l > p)
const below = (p: number) => LEVELS.filter((l) => l < p)

describe('grid trailing: rebuild after a move (spec 619)', () => {
  before(function () {
    this.timeout(180000)
    Grid_ = createRequire(__filename)('./helper').default()
  })

  for (const [name, c] of [
    ['up, long', UP_LONG],
    ['down, short', DOWN_SHORT],
    ['down, spot', DOWN_SPOT],
  ] as const) {
    it(`§1.1 a service restart leaves the moved grid's orders alone (${name})`, async () => {
      const r = await serviceRestart(c, BEFORE_MOVE)
      expect(r.placed).to.deep.equal({ BUY: below(c.gap), SELL: above(c.gap) })
      expect(r.sent).to.deep.equal([])
    })

    it(`§1.2 a full restart places from the move (${name})`, async () => {
      expect(await fullRestart(c, BEFORE_MOVE)).to.deep.equal([[c.side, c.gap]])
    })

    it(`§1.3 held levels are rebuilt from the move (${name})`, async () => {
      const { bot } = makeBot(c, BEFORE_MOVE)
      await bot.loadOrders()
      await bot.generateGrids()
      const ladder: Grid[] = await bot.ladderForHeldLevels()
      const at = (side: string) =>
        ladder
          .filter((g) => g.side === side)
          .map((g) => g.price)
          .sort((a, b) => a - b)
      expect(at('BUY')).to.deep.equal(below(c.gap))
      expect(at('SELL')).to.deep.equal(above(c.gap))
    })
  }

  it('§1.1 a moved grid that never filled keeps its orders', async () => {
    expect((await serviceRestart(UP_LONG, null)).sent).to.deep.equal([])
  })

  it('§1.1 levels lost to an earlier restart come back', async () => {
    const t = makeBot(UP_LONG, BEFORE_MOVE)
    await t.bot.loadOrders()
    await t.bot.generateGrids()
    await t.bot.checkOrders(160)
    expect(t.resting('BUY')).to.deep.equal(below(200))
    expect(t.resting('SELL')).to.deep.equal([])
  })

  it('§2.1 a fill newer than the move is still the anchor', async () => {
    const r = await serviceRestart(UP_LONG, AFTER_MOVE)
    expect(r.resting('BUY')).to.deep.equal(below(160))
    expect(r.resting('SELL')).to.deep.equal(above(160))
    expect(await fullRestart(UP_LONG, AFTER_MOVE)).to.deep.equal([
      [OrderSideEnum.sell, 160],
    ])
  })

  it('§2.2 a grid without trailing still anchors on its last fill', async () => {
    const r = await serviceRestart(UP_LONG, BEFORE_MOVE, { trail: null })
    expect(r.resting('SELL')).to.deep.equal(above(160))
    expect(
      await fullRestart(UP_LONG, BEFORE_MOVE, { trail: null }),
    ).to.deep.equal([[OrderSideEnum.sell, 160]])
  })

  it('§2.3 a range or budget the user edited drops the move', async () => {
    const trail = { ...trailing(UP_LONG), originBudget: 700 }
    expect(await fullRestart(UP_LONG, BEFORE_MOVE, { trail })).to.deep.equal([
      [OrderSideEnum.sell, 160],
    ])
  })

  it('§2.4 a first start places from the latest price', async () => {
    expect(
      await fullRestart(UP_LONG, BEFORE_MOVE, { restart: false }),
    ).to.deep.equal([[OrderSideEnum.buy, undefined]])
  })

  it('§2.5 a stop without a move, or no levels, gives no anchor', () => {
    const levels = LEVELS.map((buy) => ({ price: { buy } }))
    const never = { ...trailing(UP_LONG), lastMoveAt: 0, history: [] }
    expect(gridTrailingMoveAnchor(never, levels, true, 1)).to.equal(null)
    expect(gridTrailingMoveAnchor(null, levels, true, 1)).to.equal(null)
    expect(gridTrailingMoveAnchor(trailing(UP_LONG), null, true, 1)).to.equal(
      null,
    )
    expect(
      gridTrailingMoveAnchor(trailing(UP_LONG), levels, true, MOVED_AT),
    ).to.equal(null)
  })
})
