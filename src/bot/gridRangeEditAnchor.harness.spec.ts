process.env.NODE_ENV = 'testing'

/**
 * Spec 620. A range edit makes the last fill an event of a grid that no longer
 * exists. When the edited ladder built around that fill would hold orders the
 * live price has already passed, it is built from the live price instead, and
 * every later rebuild starts from that same price until a newer fill.
 *
 * Driven over the real `reloadBot`, `loadOrders`, `generateGrids`,
 * `swapAssets`, `limitOrders`, `checkOrders` and `ladderForHeldLevels`; the
 * venue and the databases are fakes. Values are synthetic.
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
  type GridTrailingState,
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
const OLD: Range = { lowPrice: 120, topPrice: 220, levels: 10 }
/** Levels 100, 110 ... 200. */
const EDITED: Range = { lowPrice: 100, topPrice: 200, levels: 10 }
const LEVELS = [100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200]
const LAST_BUY = { price: 120, side: 'BUY', at: NOW - 3 * HOUR }

let Grid_: any

const makeBot = (
  fill: { price: number; side: string; at: number } | null,
  opts: { trail?: GridTrailingState; futures?: boolean; range?: Range } = {},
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
      exchange: opts.futures ? ExchangeEnum.binanceUsdm : ExchangeEnum.binance,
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
  const market = { price: 99.5 }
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
      exchange: opts.futures ? ExchangeEnum.binanceUsdm : ExchangeEnum.binance,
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
        futures: !!opts.futures,
        futuresStrategy: 'LONG',
      },
      gridTrailing: opts.trail,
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

/** Stopped, then edited: only the stored settings change. */
const editStopped = (t: ReturnType<typeof makeBot>, range: Range) => {
  for (const [id, o] of t.rows) if (o.status === 'NEW') t.rows.delete(id)
  t.bot.data.settings = { ...t.bot.data.settings, ...range }
}

const above = (p: number) => LEVELS.filter((l) => l > p)
const below = (p: number) => LEVELS.filter((l) => l < p)

describe('grid range edit: ladder anchor (spec 620)', () => {
  before(function () {
    this.timeout(180000)
    Grid_ = createRequire(__filename)('./helper').default()
  })

  it('§1.1 a range moved down with the price under it places only sells', async () => {
    const t = makeBot(LAST_BUY)
    await edit(t, EDITED)
    expect(t.resting('BUY')).to.deep.equal([])
    expect(t.resting('SELL')).to.deep.equal(above(100))
  })

  it('§1.2 a range moved up with the price over it places only buys', async () => {
    const t = makeBot(
      { price: 180, side: 'SELL', at: NOW - HOUR },
      { range: { lowPrice: 80, topPrice: 180, levels: 10 } },
    )
    t.market.price = 200.5
    await edit(t, EDITED)
    expect(t.resting('SELL')).to.deep.equal([])
    expect(t.resting('BUY')).to.deep.equal(below(200))
  })

  it('§1.3 a price inside the edited range splits it at the price', async () => {
    const t = makeBot({ price: 160, side: 'BUY', at: NOW - HOUR })
    t.market.price = 131
    await edit(t, EDITED)
    expect(t.resting('BUY')).to.deep.equal(below(130))
    expect(t.resting('SELL')).to.deep.equal(above(130))
  })

  it('§2.1 a process restart after the edit leaves its orders alone', async () => {
    const t = makeBot(LAST_BUY)
    await edit(t, EDITED)
    t.market.price = 104
    await processRestart(t)
    expect(t.sent).to.deep.equal([])
  })

  it('§2.1 also when the edit named how to fund it', async () => {
    const t = makeBot(LAST_BUY)
    await edit(t, EDITED, BuyTypeEnum.proceed)
    expect(t.resting('BUY')).to.deep.equal([])
    await processRestart(t)
    expect(t.sent).to.deep.equal([])
  })

  it('§2.2 a later reload without a range change keeps the ladder', async () => {
    const t = makeBot(LAST_BUY)
    await edit(t, EDITED)
    await edit(t, { name: 'other' })
    expect(t.resting('BUY')).to.deep.equal([])
    expect(t.resting('SELL')).to.deep.equal(above(100))
  })

  it('§2.3 held levels are rebuilt from the edit', async () => {
    const t = makeBot(LAST_BUY)
    await edit(t, EDITED)
    const ladder: Grid[] = await t.bot.ladderForHeldLevels()
    expect(ladder.filter((g) => g.side === 'BUY')).to.deep.equal([])
  })

  it('§2.4 a fill newer than the edit is the anchor again', async () => {
    const t = makeBot(LAST_BUY)
    await edit(t, EDITED)
    t.setFill({ price: 110, side: 'SELL', at: Date.now() + 1000 })
    await processRestart(t)
    expect(t.resting('BUY')).to.deep.equal(below(110))
    expect(t.resting('SELL')).to.deep.equal(above(110))
  })

  it('§3.1 a last fill the price has not left stays the anchor', async () => {
    const t = makeBot({ price: 130, side: 'BUY', at: NOW - HOUR })
    t.market.price = 137
    await edit(t, EDITED)
    expect(t.resting('BUY')).to.deep.equal(below(130))
    expect(t.resting('SELL')).to.deep.equal(above(130))
  })

  it('§3.2 a reload that did not change the range keeps the last fill', async () => {
    const t = makeBot(LAST_BUY, { range: EDITED })
    await edit(t, { name: 'other' })
    expect(t.resting('BUY')).to.deep.equal(below(120))
    expect(t.resting('SELL')).to.deep.equal(above(120))
  })

  it('§3.3 no live price keeps the last fill', async () => {
    const t = makeBot(LAST_BUY)
    t.market.price = 0
    await edit(t, EDITED)
    expect(t.resting('BUY')).to.deep.equal(below(120))
  })

  it('§3.4 a futures grid keeps the last fill', async () => {
    const t = makeBot(LAST_BUY, { futures: true })
    await edit(t, EDITED)
    expect(t.resting('BUY')).to.deep.equal(below(120))
    expect(t.bot.data.gridLiveAnchor).to.equal(undefined)
  })

  // Range 66.08-78.08 moved to 64.08-76.08 while stopped, last fill BUY 66.08.
  const RAN: Range = { lowPrice: 66.08, topPrice: 78.08, levels: 30 }
  const MOVED: Range = { lowPrice: 64.08, topPrice: 76.08, levels: 30 }
  const refusedStart = async () => {
    const t = makeBot(
      { price: 66.08, side: 'BUY', at: NOW - 4 * HOUR },
      { range: RAN },
    )
    t.market.price = 64.38
    editStopped(t, MOVED)
    await userStart(t, BuyTypeEnum.all)
    expect(t.resting('BUY')).to.deep.equal([])
    expect(t.resting('SELL')).to.deep.equal([])
    return t
  }

  it('§5.1 a restart after a refused start buys nothing above the market', async () => {
    const t = await refusedStart()
    await edit(t, {})
    expect(t.resting('BUY').filter((p) => p >= 64.38)).to.deep.equal([])
    expect(t.resting('SELL').length).to.be.greaterThan(25)
  })

  it('§5.1 also when the process restarts instead', async () => {
    const t = await refusedStart()
    await processRestart(t)
    expect(t.resting('BUY').filter((p) => p >= 64.38)).to.deep.equal([])
    expect(t.resting('SELL').length).to.be.greaterThan(25)
  })

  it('§5.1 also when the range is edited once more in between', async () => {
    const t = await refusedStart()
    await edit(t, { lowPrice: 63.68, topPrice: 75.68 })
    expect(t.resting('BUY').filter((p) => p >= 64.38)).to.deep.equal([])
  })

  it('§5.2 the ladder placed by that restart stays in place', async () => {
    const t = await refusedStart()
    await edit(t, {})
    t.market.price = 65.1
    await processRestart(t)
    expect(t.sent).to.deep.equal([])
  })

  it('§5.2 also when a process restart placed it', async () => {
    const t = await refusedStart()
    await processRestart(t)
    t.market.price = 65.1
    await processRestart(t)
    expect(t.sent).to.deep.equal([])
  })

  it('§5.3 a filled start swap leaves no note behind', async function () {
    this.timeout(20000)
    const t = makeBot(LAST_BUY, { range: EDITED })
    t.market.price = 151
    await userStart(t, BuyTypeEnum.all, 'filled')
    expect(t.sent[0]).to.equal('SWAP BUY')
    expect(t.resting('BUY').length).to.be.greaterThan(0)
    expect(t.bot.data.gridLiveAnchor).to.equal(null)
  })

  it('§5.4 a futures grid is not noted', async () => {
    const t = makeBot(LAST_BUY, { futures: true })
    await t.bot.noteLadderUnplaced()
    expect(t.bot.data.gridLiveAnchor).to.equal(undefined)
  })

  it('§6.1 a start that names no funding choice buys nothing up front', async () => {
    const t = makeBot(LAST_BUY, { range: EDITED })
    t.market.price = 151
    // The same instance was started with "buy all" before it was stopped.
    t.bot.swapType = BuyTypeEnum.all
    await userStart(t, undefined)
    expect(t.sent.filter((s) => s.startsWith('SWAP'))).to.deep.equal([])
    expect(t.resting('BUY')).to.deep.equal(below(150))
    expect(t.resting('SELL')).to.deep.equal(above(150))
  })
})
