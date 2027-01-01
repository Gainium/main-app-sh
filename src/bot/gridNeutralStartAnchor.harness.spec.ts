process.env.NODE_ENV = 'testing'

/**
 * A neutral futures grid keeps the split it was started with. Its ladder is
 * placed from the price at the start, so until it has a fill of its own that
 * price anchors every rebuild, and a fill of an earlier run does not. A long or
 * short ladder is reduce-only on one side and stays on the last fill.
 *
 * Driven over the real `reloadBot`, `loadOrders`, `generateGrids`,
 * `swapAssets`, `limitOrders`, `checkOrders` and `userStartAnchor`; the venue
 * and the databases are fakes. Values are synthetic.
 *
 * Run: `npm test` (mocha). No network / DB.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../utils/math'
import {
  BotType,
  BuyTypeEnum,
  ExchangeEnum,
  OrderSideEnum,
  StatusEnum,
  TypeOrderEnum,
  type Grid,
  type Order,
} from '../../types'

const PAIR = 'ABCUSDT'
const NOW = Date.now()
const HOUR = 3600 * 1000

const pairInfo = {
  pair: PAIR,
  baseAsset: { name: 'ABC', minAmount: 0.001, step: 0.001, maxAmount: 1e9 },
  quoteAsset: { name: 'USDT', minAmount: 0.5 },
  priceAssetPrecision: 2,
}

type Range = { lowPrice: number; topPrice: number; levels: number }
/** The range of the run before. */
const OLD: Range = { lowPrice: 50, topPrice: 100, levels: 5 }
/** Levels 100, 110 ... 200. */
const RANGE: Range = { lowPrice: 100, topPrice: 200, levels: 10 }
const LEVELS = [100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200]
/** The top of the old range, which is the bottom of the new one. */
const OLD_RUN_SELL = { price: 100, side: 'SELL', at: NOW - 3 * HOUR }

let Grid_: any

const makeBot = (
  fill: { price: number; side: string; at: number } | null,
  opts: { strategy?: 'NEUTRAL' | 'LONG' | 'SHORT'; range?: Range } = {},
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
      updateTime: Date.now(),
      exchange: ExchangeEnum.binanceUsdm,
      exchangeUUID: '',
      botId: 'b',
      userId: 'u',
      ...over,
    }) as unknown as Order
  let cached: Order | null =
    fill === null
      ? null
      : row({
          clientOrderId: 'FILL',
          origPrice: `${fill.price}`,
          side: fill.side as Order['side'],
          status: 'FILLED',
          executedQty: '1',
          updateTime: fill.at,
        })
  if (cached) rows.set('FILL', cached)
  const market = { price: 143 }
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
      haveStarted: true,
      settings: {
        pair: PAIR,
        ...(opts.range ?? OLD),
        gridType: 'arithmetic',
        sellDisplacement: 0,
        budget: 1000,
        updatedBudget: true,
        newBalance: true,
        profitCurrency: 'quote',
        orderFixedIn: 'base',
        useOrderInAdvance: false,
        ordersInAdvance: 6,
        futures: true,
        futuresStrategy: opts.strategy ?? 'NEUTRAL',
      },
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
    getLatestPrice: async () => market.price,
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
    updateData: async (d: any) => Object.assign(bot.data, d),
    emit: () => undefined,
    refreshTpSlEntry: () => undefined,
    processFeeBalance: () => undefined,
    setOrdersToRedis: () => undefined,
    removeFromRedis: () => undefined,
    getFromRedis: async () => null,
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
  const setFill = (f: { price: number; side: string; at: number }) => {
    cached = row({
      clientOrderId: `FILL-${f.at}`,
      origPrice: `${f.price}`,
      side: f.side as Order['side'],
      status: 'FILLED',
      executedQty: '1',
      updateTime: f.at,
    })
  }
  return { bot, sent, logs, resting, rows, market, setFill }
}

/** What `start()` does with the ladder, on whatever settings are stored. */
const boot = async (t: ReturnType<typeof makeBot>, service: boolean) => {
  const { bot } = t
  bot.serviceRestart = service
  bot.swapAssetsStarted = false
  bot.grids = null
  bot.prevGrids = null
  bot.orders.clear()
  bot._lastFilled = null
  await bot.loadOrders()
  await bot.generateGrids()
  const done = new Promise<void>((r) => {
    bot.runAfterLoading = async () => r()
  })
  await bot.swapAssets()
  await done
}

/** A settings edit: the new settings are stored, then the bot reloads. */
const edit = async (
  t: ReturnType<typeof makeBot>,
  settings: Record<string, unknown>,
  buyType?: BuyTypeEnum,
) => {
  const { bot } = t
  bot.restartProcess = false
  bot.start = async () => {
    bot.data = { ...bot.data, settings: { ...bot.data.settings, ...settings } }
    // `start()` cancels the resting book before the new ladder is placed.
    for (const [id, o] of t.rows) if (o.status === 'NEW') t.rows.delete(id)
    await boot(t, false)
  }
  bot.getFuturesTopUp = async () => ({ qty: 0 })
  t.sent.length = 0
  await bot.reloadBot('b', buyType)
}

const processRestart = async (t: ReturnType<typeof makeBot>) => {
  t.sent.length = 0
  t.bot.restart = true
  await boot(t, true)
}

/**
 * The user starts a stopped grid. `start()` sweeps the book and notes that no
 * ladder stands before it reaches `swapAssets`; the note itself is pinned over
 * the real `start()` in gridBudgetRefusal.spec.ts.
 */
const userStart = async (
  t: ReturnType<typeof makeBot>,
  buyType: BuyTypeEnum | undefined,
  swap: 'refused' | 'filled' = 'refused',
) => {
  const { bot } = t
  t.sent.length = 0
  bot.restart = false
  bot.serviceRestart = false
  bot.swapAssetsStarted = false
  bot.swapLock = false
  bot.data = { ...bot.data, status: 'closed', symbol: {} }
  bot.getUserFee = async () => ({ maker: 0.0002, taker: 0.0004 })
  bot.checkAssets = async () =>
    new Map([['USDT', { free: swap === 'filled' ? 1e9 : 1, locked: 0 }]])
  bot.sendEndProcess = () => undefined
  bot.botEventDb = { createData: () => undefined }
  bot.calculatePosition = async () => undefined
  bot.sendOrderToExchange = async (o: Order) => {
    t.sent.push(`SWAP ${o.side}`)
    return { ...o, status: 'FILLED', price: `${t.market.price}` }
  }
  bot.start = async () => {
    bot.data.status = 'open'
    for (const [id, o] of t.rows) if (o.status === 'NEW') t.rows.delete(id)
    bot.grids = null
    bot.prevGrids = null
    bot.orders.clear()
    bot._lastFilled = null
    await bot.loadOrders()
    await bot.generateGrids()
    await bot.noteLadderUnplaced()
    const placed = new Promise<void>((r) => {
      const real = Grid_.prototype.limitOrders
      bot.limitOrders = async (...a: unknown[]) => {
        await real.apply(bot, a)
        r()
      }
    })
    bot.runAfterLoading = async () => undefined
    await bot.swapAssets()
    if (buyType !== BuyTypeEnum.all || swap === 'filled') await placed
    delete bot.limitOrders
  }
  await bot.setStatus('open', false, buyType)
}

/** The grid was moved to `RANGE` while stopped, then started at 143. */
const started = async () => {
  const t = makeBot(OLD_RUN_SELL)
  t.bot.data.settings = { ...t.bot.data.settings, ...RANGE }
  await userStart(t, undefined)
  return t
}

const above = (p: number) => LEVELS.filter((l) => l > p)
const below = (p: number) => LEVELS.filter((l) => l < p)

describe('neutral futures grid: start price anchor', () => {
  before(function () {
    this.timeout(180000)
    Grid_ = createRequire(__filename)('./helper').default()
  })

  it('a restart before the first fill of the run leaves the orders alone', async () => {
    const t = await started()
    expect(t.resting('BUY')).to.deep.equal(below(140))
    expect(t.resting('SELL')).to.deep.equal(above(140))
    t.market.price = 149
    await processRestart(t)
    expect(t.sent).to.deep.equal([])
  })

  it('so does every later restart', async () => {
    const t = await started()
    await processRestart(t)
    t.market.price = 171
    await processRestart(t)
    expect(t.sent).to.deep.equal([])
    expect(t.resting('BUY')).to.deep.equal(below(140))
  })

  it('a fill of the current run is the anchor again', async () => {
    const t = await started()
    t.setFill({ price: 150, side: 'SELL', at: Date.now() + 1000 })
    await processRestart(t)
    expect(t.resting('BUY')).to.deep.equal(below(150))
    expect(t.resting('SELL')).to.deep.equal(above(150))
  })

  it('a grid that never had a fill keeps its split too', async () => {
    const t = makeBot(null, { range: RANGE })
    await userStart(t, undefined)
    t.market.price = 171
    await processRestart(t)
    expect(t.sent).to.deep.equal([])
  })

  it('a grid without a stored start price restarts from the last fill', async () => {
    const t = await started()
    t.bot.data.gridLiveAnchor = undefined
    await processRestart(t)
    expect(t.resting('BUY')).to.deep.equal([])
    expect(t.resting('SELL')).to.deep.equal(above(100))
  })

  it('a settings edit is not a new run: the start price stays', async () => {
    const t = await started()
    const before = { ...t.bot.data.gridLiveAnchor }
    expect(before.price).to.equal(143)
    t.market.price = 171
    await edit(t, { budget: 1200 })
    expect(t.resting('BUY')).to.deep.equal(below(140))
    expect(t.resting('SELL')).to.deep.equal(above(140))
    expect(t.bot.data.gridLiveAnchor).to.deep.equal(before)
    await processRestart(t)
    expect(t.sent).to.deep.equal([])
  })

  it('a settings edit after a fill of the run keeps that fill', async () => {
    const t = await started()
    t.setFill({ price: 150, side: 'SELL', at: Date.now() + 1000 })
    t.market.price = 171
    await edit(t, { budget: 1200 })
    expect(t.resting('BUY')).to.deep.equal(below(150))
    expect(t.resting('SELL')).to.deep.equal(above(150))
  })

  it('a range edit before the first fill is placed from the price', async () => {
    const t = await started()
    t.market.price = 126
    await edit(t, { lowPrice: 90, topPrice: 190 })
    expect(t.resting('BUY')).to.deep.equal([90, 100, 110, 120])
    expect(t.resting('SELL')).to.deep.equal([140, 150, 160, 170, 180, 190])
    t.market.price = 149
    await processRestart(t)
    expect(t.sent).to.deep.equal([])
  })

  it('a range edit after a fill of the run stays on that fill', async () => {
    const t = await started()
    t.setFill({ price: 150, side: 'SELL', at: Date.now() + 1000 })
    t.market.price = 126
    await edit(t, { lowPrice: 90, topPrice: 190 })
    expect(t.resting('BUY')).to.deep.equal([90, 100, 110, 120, 130, 140])
    expect(t.resting('SELL')).to.deep.equal([160, 170, 180, 190])
  })

  for (const strategy of ['LONG', 'SHORT'] as const) {
    it(`a ${strategy} grid stays on the last fill`, async () => {
      const t = makeBot(OLD_RUN_SELL, { strategy })
      await t.bot.noteLadderUnplaced()
      await edit(t, RANGE)
      expect(t.resting('BUY')).to.deep.equal([])
      expect(t.resting('SELL')).to.deep.equal(above(100))
      expect(t.bot.data.gridLiveAnchor ?? null).to.equal(null)
      await processRestart(t)
      expect(t.sent).to.deep.equal([])
    })
  }
})
