process.env.NODE_ENV = 'testing'

/**
 * Spec 511. A grid level that fills while a service restart is placing it.
 * Driven over the real `loadOrders`, `checkOrders`, `placeRegularOrder`,
 * `processFilledOrder`, `runAfterLoading` and `limitOrders`; the venue, the
 * databases and the ledger are fakes. Identifiers are synthetic.
 *
 * Run: `npm test` (mocha). No network / DB.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../utils/math'
import {
  ExchangeEnum,
  OrderSideEnum,
  StatusEnum,
  TypeOrderEnum,
  type Grid,
  type Order,
} from '../../types'

const PAIR = 'ABC-USDC'
const NOW = Date.now()
const HOUR = 3600 * 1000
/** Where the market is: below the whole grid. */
const MARKET = 0.066

const pairInfo = {
  pair: PAIR,
  baseAsset: { name: 'ABC', minAmount: 1, step: 1e-8, maxAmount: 1e9 },
  quoteAsset: { name: 'USDC', minAmount: 0.5 },
  priceAssetPrecision: 5,
}

const SETTINGS = {
  pair: PAIR,
  lowPrice: 0.07,
  topPrice: 0.09,
  levels: 10,
  gridType: 'geometric',
  sellDisplacement: 0,
  budget: 500,
  updatedBudget: true,
  newBalance: true,
  profitCurrency: 'quote',
  orderFixedIn: 'quote',
  useOrderInAdvance: false,
  ordersInAdvance: 6,
  futures: false,
  feeOrder: true,
}

const row = (over: Partial<Order>) =>
  ({
    symbol: PAIR,
    baseAsset: 'ABC',
    quoteAsset: 'USDC',
    orderId: `V-${over.clientOrderId}`,
    typeOrder: TypeOrderEnum.regular,
    type: 'LIMIT',
    side: 'BUY',
    price: over.origPrice,
    origQty: '500',
    executedQty: '500',
    cummulativeQuoteQty: '35',
    status: 'FILLED',
    updateTime: NOW - HOUR,
    exchange: ExchangeEnum.kraken,
    exchangeUUID: '',
    botId: 'b',
    userId: 'u',
    ...over,
  }) as unknown as Order

const loadModule = createRequire(__filename)
let Grid_: any

/** Everything that outlives a restart: the venue's book, the rows, the ledger. */
type World = {
  orders: Map<string, Order>
  ledger: string[]
  cached: Order | null
  sent: string[]
  ids: number
  /** How the fill of a marketable buy reaches the bot. */
  report: 'during' | 'answer' | 'both' | 'afterAnswer'
  ledgerDown?: boolean
  lastBalanceChange?: number
  logs: string[]
}

const RESTING_SELLS = [
  0.07548, 0.0774, 0.07937, 0.08139, 0.08346, 0.08559, 0.08777, 0.09,
]

const world = (over: Partial<World> = {}): World => {
  const anchor = row({
    clientOrderId: 'ANCHOR',
    origPrice: '0.07361',
    updateTime: NOW - 5 * HOUR,
  })
  const w: World = {
    orders: new Map([[anchor.clientOrderId, anchor]]),
    ledger: ['ANCHOR'],
    cached: anchor,
    sent: [],
    ids: 0,
    report: 'during',
    logs: [],
    ...over,
  }
  return w
}

const add = (w: World, o: Order) => w.orders.set(o.clientOrderId, o)

const matches = (o: any, q: any): boolean =>
  Object.entries(q).every(([k, v]: [string, any]) =>
    v && typeof v === 'object'
      ? (v.$in ? v.$in.includes(o[k]) : true) &&
        (v.$gte !== undefined ? o[k] >= v.$gte : true) &&
        (v.$ne !== undefined ? o[k] !== v.$ne : true)
      : o[k] === v,
  )

/** One service restart over the world. Resolves once the queue has drained. */
const restart = async (w: World) => {
  const bot: any = Object.create(Grid_.prototype)
  const log = (...m: any[]) => {
    w.logs.push(m.map((x) => x?.stack ?? String(x)).join(' '))
  }
  for (const m of [
    'handleLog',
    'handleDebug',
    'handleWarn',
    'handleErrors',
    'handleError',
  ]) {
    bot[m] = log
  }
  const calls = { limit: [] as string[], position: [] as string[] }
  Object.assign(bot, {
    botId: 'b',
    userId: 'u',
    math: new MathHelper(),
    exchange: {},
    data: {
      exchange: ExchangeEnum.kraken,
      exchangeUUID: '',
      status: 'open',
      settings: SETTINGS,
      created: new Date(NOW - 100 * HOUR),
      initialPriceStart: 0.08,
      lastBalanceChange: w.lastBalanceChange,
    },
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
    getUserFee: async () => ({ maker: 0.002, taker: 0.004 }),
    getLatestPrice: async () => MARKET,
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
    countBalances: async () => undefined,
    generateCurrentBalances: async () => undefined,
    primeCancelBatch: async () => undefined,
    clearCancelBatch: () => undefined,
    updateProgress: () => undefined,
    updateData: () => undefined,
    emit: () => undefined,
    refreshTpSlEntry: () => undefined,
    processFeeBalance: () => undefined,
    setOrdersToRedis: () => undefined,
    removeFromRedis: () => undefined,
    getFromRedis: async () => w.cached,
    setToRedis: (k: string, v: any) => {
      if (k === 'lastFilled') w.cached = v
    },
    setOrder: (o: Order) => bot.orders.set(o.clientOrderId, o),
    getOrderFromMap: (id: string) => bot.orders.get(id),
    getOrdersByStatusAndDealId: ({ defaultStatuses, status }: any) =>
      [...bot.orders.values()].filter((o: any) =>
        defaultStatuses
          ? ['NEW', 'PARTIALLY_FILLED'].includes(o.status)
          : o.status === status,
      ),
    getOrderId: () => `N-${w.ids++}`,
    _loadOrders: async () => [...w.orders.values()],
    ordersDb: {
      readData: async (q: any, _f?: any, _o?: any, isArray?: boolean) => {
        const found = [...w.orders.values()]
          .filter((r) => matches(r, q))
          .sort((a, b) => b.updateTime - a.updateTime)
        return {
          status: StatusEnum.ok,
          data: { result: isArray ? found : found[0] },
        }
      },
    },
    transactionDb: {
      readData: async (q: any) => {
        if (q.index && w.ledgerDown) {
          return { status: StatusEnum.notok, reason: 'down', data: null }
        }
        return {
          status: StatusEnum.ok,
          data: {
            result: q.index
              ? w.ledger
                  .filter((i) => q.index.$in.includes(i))
                  .map((index) => ({ index }))
              : [],
          },
        }
      },
    },
    createTransaction: async (o: Order) => {
      if (!w.ledger.includes(o.clientOrderId)) w.ledger.push(o.clientOrderId)
    },
    calculatePosition: async (o: Order) => {
      calls.position.push(o.clientOrderId)
    },
    cancelGridOnExchange: async (g: Grid) => {
      const o = [...w.orders.values()].find(
        (r) =>
          r.status === 'NEW' && r.side === g.side && +r.origPrice === g.price,
      )
      if (!o) return
      const canceled = { ...o, status: 'CANCELED' } as Order
      add(w, canceled)
      bot.orders.delete(o.clientOrderId)
      w.sent.push(`CANCEL ${o.side} ${o.origPrice}`)
      return canceled
    },
    sendGridToExchange: async (g: Grid) => {
      w.sent.push(`${g.side} ${g.price}`)
      const crosses = g.side === 'BUY' && g.price > MARKET
      const o = row({
        clientOrderId: g.newClientOrderId,
        side: g.side,
        origPrice: `${g.price}`,
        price: crosses ? `${MARKET}` : `${g.price}`,
        origQty: `${g.qty}`,
        status: crosses ? 'FILLED' : 'NEW',
        updateTime: NOW + w.ids,
      } as Partial<Order>)
      add(w, o)
      bot.setOrder(o)
      if (!crosses) return o
      if (w.report === 'during' || w.report === 'both') {
        await bot.processFilledOrder(o, o.updateTime)
      }
      if (w.report === 'afterAnswer') {
        // The placement answer was read before the fill landed.
        return { ...o, status: 'NEW' }
      }
      return o
    },
  })
  Object.defineProperty(bot, 'positionBooked', { value: new Set() })
  const real = bot.limitOrders
  const pending: Promise<void>[] = []
  bot.limitOrders = (...a: any[]) => {
    calls.limit.push(`${a[1]} ${a[2]}`)
    const p = real.apply(bot, a)
    pending.push(p)
    return p
  }
  await bot.loadOrders()
  await bot.generateGrids()
  const before = w.sent.length
  await bot.checkOrders(+bot.lastFilled.price)
  const placedByCheck = w.sent.slice(before)
  bot.loadingComplete = true
  await bot.runAfterLoading()
  while (pending.length) await pending.shift()
  expect(
    w.logs.filter((l) => l.includes('Check orders failed')),
    'checkOrders threw',
  ).to.deep.equal([])
  return { bot, calls, placedByCheck }
}

const restingSells = async (w: World, prices = RESTING_SELLS) => {
  // Quantities come from the grid itself, so `isOrderExist` matches them.
  const probe = world({ cached: w.cached, orders: new Map(w.orders) })
  probe.ledger = [...probe.orders.keys()]
  await restart(probe)
  for (const o of probe.orders.values()) {
    if (o.side === 'SELL' && prices.includes(+o.origPrice)) {
      add(w, { ...o, status: 'NEW' } as Order)
    }
  }
}

const open = (w: World, side: string) =>
  [...w.orders.values()]
    .filter((o) => o.status === 'NEW' && o.side === side)
    .map((o) => +o.origPrice)
    .sort()

const buysSent = (w: World) => w.sent.filter((s) => s.startsWith('BUY'))
const filledBuys = (w: World) =>
  [...w.orders.values()]
    .filter((o) => o.status === 'FILLED' && o.side === 'BUY')
    .map((o) => o.clientOrderId)
    .sort()

/** The state the defect left: both buys filled, neither booked. */
const damagedWorld = async (over: Partial<World> = {}) => {
  const w = world()
  await restingSells(w)
  for (const [i, p] of ['0.07', '0.07178'].entries()) {
    add(
      w,
      row({
        clientOrderId: `LOST-${i}`,
        origPrice: p,
        price: `${MARKET}`,
        updateTime: NOW - HOUR + i * 2000,
      }),
    )
  }
  return Object.assign(w, over)
}

const ALL_SELLS = [0.07178, 0.07361, ...RESTING_SELLS].sort()

describe('a grid fill during restart placement (spec 511)', () => {
  before(function () {
    this.timeout(180000)
    Grid_ = loadModule('./helper').default()
  })

  for (const report of ['during', 'answer', 'both', 'afterAnswer'] as const) {
    it(`§4.1 §4.2 books each fill once and sells it on (${report})`, async () => {
      const w = world({ report })
      await restingSells(w)
      const { calls } = await restart(w)
      expect(buysSent(w)).to.deep.equal(['BUY 0.07', 'BUY 0.07178'])
      expect([...w.ledger].sort()).to.deep.equal(filledBuys(w))
      expect(calls.position.length).to.equal(2)
      expect(w.cached?.origPrice).to.equal('0.07')
      expect(open(w, 'SELL')).to.deep.equal(ALL_SELLS)
    })
  }

  it('§4.2 a second and a third restart buy nothing again', async () => {
    const w = world()
    await restingSells(w)
    await restart(w)
    w.sent = []
    await restart(w)
    await restart(w)
    expect(buysSent(w)).to.deep.equal([])
    expect(open(w, 'SELL')).to.deep.equal(ALL_SELLS)
  })

  for (const cache of [true, false]) {
    it(`§4.3 §4.4 fills lost earlier are booked and not bought again, last fill from the ${cache ? 'cache' : 'database'}`, async () => {
      const w = await damagedWorld(cache ? {} : { cached: null })
      await restart(w)
      expect(buysSent(w)).to.deep.equal([])
      expect(w.ledger).to.include.members(['LOST-0', 'LOST-1'])
      expect(w.cached?.origPrice).to.equal('0.07')
      expect(open(w, 'SELL')).to.deep.equal(ALL_SELLS)
      w.sent = []
      await restart(w)
      expect(w.sent).to.deep.equal([])
    })
  }

  it('§4.5 a fill older than the newest booked one is only recorded', async () => {
    const w = world()
    await restingSells(w)
    add(
      w,
      row({
        clientOrderId: 'OLD',
        origPrice: '0.07178',
        updateTime: NOW - 9 * HOUR,
      }),
    )
    const { calls } = await restart(w)
    expect(w.ledger).to.include('OLD')
    // The grid is rebuilt around the live fills only, and the level is placed.
    expect(calls.limit).to.deep.equal(['BUY 0.07'])
    expect(buysSent(w)).to.deep.equal(['BUY 0.07', 'BUY 0.07178'])
  })

  it('§4.6 places the levels as before when the ledger cannot be read', async () => {
    const w = await damagedWorld({ ledgerDown: true })
    await restart(w)
    expect(buysSent(w)).to.deep.equal(['BUY 0.07', 'BUY 0.07178'])
    expect(w.logs.join('\n')).to.match(/fills without a transaction/i)
  })

  it('§4.7 a restart with nothing missing sends and books nothing', async () => {
    const w = await damagedWorld()
    await restart(w)
    const ledger = [...w.ledger]
    w.sent = []
    const { calls } = await restart(w)
    expect(w.sent).to.deep.equal([])
    expect(w.ledger).to.deep.equal(ledger)
    expect(calls.limit).to.deep.equal([])
  })
})
