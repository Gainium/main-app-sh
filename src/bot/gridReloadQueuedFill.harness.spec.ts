process.env.NODE_ENV = 'testing'

/**
 * A settings edit reloads a running grid bot in place. Until its levels are
 * generated again a fill cannot be booked, so it has to wait for the end of the
 * reload, as on a first load, and be booked there once, however the reload
 * ends.
 *
 * Driven over the real `reloadBot`, `start()`, `clearClassProperties`,
 * `loadOrders`, `swapAssets`, `limitOrders` and `processFilledOrder`; the venue
 * and the databases are fakes. Identifiers are synthetic.
 *
 * Run: `npm test` (mocha). No network / DB.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../utils/math'
import {
  BotType,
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
  maxOrders: 200,
}

/** Levels 100, 110 … 200. */
const LEVELS = [100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200]
const above = (p: number) => LEVELS.filter((l) => l > p)
const below = (p: number) => LEVELS.filter((l) => l < p)

type Side = 'BUY' | 'SELL'
type Market = { futures: boolean; strategy: string }
const LONG: Market = { futures: true, strategy: 'LONG' }
const NEUTRAL: Market = { futures: true, strategy: 'NEUTRAL' }
const SPOT: Market = { futures: false, strategy: 'LONG' }

/** A moment of the load at which something happens, once. */
type Moment = 'load' | 'orders' | 'fees' | 'place' | 'trades'
type Opts = {
  market?: Market
  hooks?: Partial<Record<Moment, (x: Ctx) => unknown>>
  /** The edit asks for a new start order. */
  buyType?: string
  /** Quantity of the start order it needs. */
  swapQty?: number
}
type Ctx = {
  bot: any
  /** The venue fills a resting order and the user stream reports it. */
  fill: (side: Side, price: number) => void
  wait: (ms: number) => Promise<void>
}

let Grid_: any
let Main_: any

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** A running bot, its last fill a BUY at 140, reloaded by a settings edit. */
const reload = async (o: Opts) => {
  const market = o.market ?? LONG
  const o_last = { side: 'BUY' as Side, price: 140 }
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
      updateTime: NOW - 5 * HOUR,
      exchange: ExchangeEnum.binanceUsdm,
      exchangeUUID: '',
      botId: 'b',
      userId: 'u',
      ...over,
    }) as unknown as Order
  const last = row({
    clientOrderId: 'LAST',
    origPrice: `${o_last.price}`,
    side: o_last.side as Order['side'],
    status: 'FILLED',
    executedQty: '1',
    updateTime: NOW - 4 * HOUR,
  })
  rows.set('LAST', last)
  for (const [side, levels] of [
    ['BUY', below(o_last.price)],
    ['SELL', above(o_last.price)],
  ] as [Side, number[]][]) {
    for (const l of levels) {
      const id = `R-${side}-${l}`
      rows.set(
        id,
        row({
          clientOrderId: id,
          origPrice: `${l}`,
          side: side as Order['side'],
        }),
      )
    }
  }
  const sent: string[] = []
  const logs: string[] = []
  const booked: string[] = []
  const position: string[] = []
  let ids = 0
  let stops = 0
  const bot: any = Object.create(Grid_.prototype)
  for (const m of [
    'handleLog',
    'handleDebug',
    'handleWarn',
    'handleErrors',
    'handleError',
  ]) {
    bot[m] = (...a: any[]) =>
      logs.push(`${m} ${a.map((x) => x?.stack ?? String(x)).join(' ')}`)
  }
  const fill = (side: Side, price: number) => {
    const r = [...rows.values()].find(
      (x) => x.status === 'NEW' && x.side === side && +x.origPrice === price,
    )
    if (!r) throw new Error(`no resting ${side} ${price}`)
    const f = {
      ...r,
      status: 'FILLED',
      executedQty: '1',
      updateTime: Date.now(),
    } as Order
    rows.set(f.clientOrderId, f)
    bot.orders.set(f.clientOrderId, f)
    bot.processFilledOrder(f, f.updateTime)
  }
  const ctx: Ctx = { bot, fill, wait }
  const fired = new Set<Moment>()
  const moment = async (m: Moment) => {
    if (fired.has(m)) return
    fired.add(m)
    await o.hooks?.[m]?.(ctx)
    // What the user stream reported is handled while the load goes on.
    await wait(2)
  }
  Object.assign(bot, {
    botId: 'b',
    userId: 'u',
    botType: BotType.grid,
    math: new MathHelper(),
    exchange: {},
    pairsNotFound: new Set(),
    data: {
      exchange: ExchangeEnum.binanceUsdm,
      exchangeUUID: '',
      status: 'open',
      haveStarted: true,
      symbol: { baseAsset: 'ABC', quoteAsset: 'USDT' },
      profit: { total: 0, freeTotal: 0 },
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
        futures: market.futures,
        futuresStrategy: market.strategy,
      },
      gridTrailing: null,
      created: new Date(NOW - 100 * HOUR),
      initialPriceStart: 150,
      initialPrice: 150,
      workingShift: [{ start: 1 }],
    },
    positionBooked: new Set(),
    seedBookedPosition: async () => undefined,
    ordersInProgress: new Set(),
    filledWhileLoading: new Map(),
    runAfterLoadingQueue: [],
    orders: new Map(),
    lastOrder: { time: 0, price: 0, side: OrderSideEnum.buy },
    // A running bot: an earlier load has finished.
    loadingComplete: true,
    restart: false,
    swapType: 'proceed',
    clearRedis: () => undefined,
    setStatsTimer: () => undefined,
    stopPriceTimer: () => undefined,
    loadData: () => moment('load'),
    onStartLoaded: () => undefined,
    onStartEnd: async () => undefined,
    startPriceTimer: () => undefined,
    startConsumerHeartbeat: () => undefined,
    checkPriceToStart: async () => true,
    fillExchangeInfo: async () => undefined,
    getUserFees: () => moment('fees'),
    avgPrice: () => undefined,
    confirmPairMissing: async () => false,
    confirmUserFeeMissing: async () => false,
    getActiveOrders: async () => 0,
    refuseStartBelowMinimumBudget: async () => false,
    trimWorkingShift: (w: any) => w,
    getWorkingTimeNumber: () => 0,
    reportUserRefusal: async (m: string) => logs.push(`REFUSED ${m}`),
    sendEndProcess: () => undefined,
    getFuturesTopUp: async () => ({ qty: 0 }),
    getQtyToSwap: async () => o.swapQty ?? 0,
    getExchangeInfo: async () => pairInfo,
    getUserFee: async () => ({ maker: 0.0002, taker: 0.0004 }),
    getLatestPrice: async () => 155,
    startMethod: () => 'm',
    endMethod: () => undefined,
    shouldProceed: () => true,
    isOrderQuarantined: () => false,
    isPromotedCancel: () => false,
    isLastOrder: Main_.prototype.isLastOrder,
    isGridClosing: () => false,
    closeLevelOverCovers: () => null,
    clearAllOrderQuarantine: async () => undefined,
    countBalances: async () => undefined,
    generateCurrentBalances: async () => undefined,
    generateInitialBalances: async () => undefined,
    calculatePositionForOrders: async () => ({}),
    readCanceledPartials: async () => [],
    startFunding: async () => undefined,
    primeCancelBatch: async () => undefined,
    clearCancelBatch: () => undefined,
    updateProgress: () => undefined,
    updateData: async () => undefined,
    emit: () => undefined,
    refreshTpSlEntry: () => undefined,
    processFeeBalance: () => undefined,
    // As the real one: nothing is written without the grid's levels.
    createTransaction: async (x: Order) => {
      if (bot.initialGrid && bot.exchange) booked.push(x.clientOrderId)
    },
    calculatePosition: async (x: Order) => {
      position.push(x.clientOrderId)
    },
    setOrdersToRedis: () => undefined,
    removeFromRedis: () => undefined,
    getFromRedis: async () => last,
    setToRedis: () => undefined,
    setOrder: (x: Order) => bot.orders.set(x.clientOrderId, x),
    getOrderFromMap: (id: string) => bot.orders.get(id),
    getOrdersByStatusAndDealId: ({ defaultStatuses, status }: any) =>
      [...bot.orders.values()].filter((x: any) =>
        defaultStatuses
          ? ['NEW', 'PARTIALLY_FILLED'].includes(x.status)
          : [status].flat().includes(x.status),
      ),
    getOrderId: () => `N-${ids++}`,
    _loadOrders: async (q: any) => {
      await moment('orders')
      const wanted = q?.status?.$in
      return [...rows.values()].filter(
        (x) => !wanted || wanted.includes(x.status),
      )
    },
    // Takes the resting orders down and ends the bot, as the real one does.
    stop: async () => {
      stops++
      for (const x of [...bot.orders.values()] as Order[]) {
        if (x.status === 'NEW') rows.delete(x.clientOrderId)
      }
      bot.clearClassProperties(true)
    },
    ordersDb: {
      readData: async (_q: any, _f?: any, _o?: any, isArray?: boolean) => ({
        status: StatusEnum.ok,
        data: { result: isArray ? [] : last },
      }),
    },
    transactionDb: {
      readData: async () => ({ status: StatusEnum.ok, data: { result: [] } }),
    },
    cancelOrderOnExchange: async (x: Order) => {
      bot.orders.delete(x.clientOrderId)
      if (rows.get(x.clientOrderId)?.status === 'FILLED') return
      rows.delete(x.clientOrderId)
      return { ...x, status: 'CANCELED' }
    },
    cancelGridOnExchange: async (g: Grid) => {
      const x: any = [...bot.orders.values()].find(
        (r: any) =>
          r.status === 'NEW' && r.side === g.side && +r.origPrice === g.price,
      )
      if (!x) return
      bot.orders.delete(x.clientOrderId)
      rows.delete(x.clientOrderId)
      sent.push(`CANCEL ${x.side} ${x.origPrice}`)
      return { ...x, status: 'CANCELED' }
    },
    sendGridToExchange: async (g: Grid) => {
      sent.push(`${g.side} ${g.price}`)
      const x = row({
        clientOrderId: g.newClientOrderId,
        side: g.side,
        origPrice: `${g.price}`,
        origQty: `${g.qty}`,
      } as Partial<Order>)
      rows.set(x.clientOrderId, x)
      bot.setOrder(x)
      return x
    },
  })
  const limitOrders = Grid_.prototype.limitOrders
  bot.limitOrders = async (...a: any[]) => {
    await moment('place')
    return limitOrders.apply(bot, a)
  }
  await bot.reloadBot('b', o.buyType)
  // The ladder and the queue behind it are not awaited by the reload.
  await wait(120)
  const resting = (side: Side) =>
    [...rows.values()]
      .filter((x) => x.status === 'NEW' && x.side === side)
      .map((x) => +x.origPrice)
      .sort((a, b) => a - b)
  return {
    bot,
    ctx,
    sent,
    logs,
    booked,
    position,
    stops,
    BUY: resting('BUY'),
    SELL: resting('SELL'),
    ladder: () => ({ BUY: resting('BUY'), SELL: resting('SELL') }),
  }
}
type Result = Awaited<ReturnType<typeof reload>>

const SOLD = 'R-SELL-150'
const bookedOnce = (r: Result, ...ids: string[]) => {
  expect(r.booked, 'ledger').to.deep.equal(ids)
  expect(r.position, 'position').to.deep.equal(ids)
}
const ladderAround = (r: Result, gap: number) => {
  expect(r.ladder(), 'ladder').to.deep.equal({
    BUY: below(gap),
    SELL: above(gap),
  })
}
/** The bot answers the next fill at once: nothing is queued forever. */
const stillBooksFills = async (r: Result) => {
  expect(r.bot.loadingComplete, 'loading finished').to.equal(true)
  expect(r.bot.runAfterLoadingQueue, 'queue').to.deep.equal([])
}

describe('grid reloaded by a settings edit: a fill meanwhile', function () {
  this.timeout(240000)
  before(() => {
    const load = createRequire(__filename)
    Grid_ = load('./helper').default()
    Main_ = load('./main').default
  })

  const SELL_150 = ({ fill }: Ctx) => fill('SELL', 150)

  for (const [name, market] of [
    ['LONG', LONG],
    ['NEUTRAL', NEUTRAL],
    ['spot', SPOT],
  ] as [string, Market][]) {
    for (const when of ['orders', 'fees'] as Moment[]) {
      it(`${name}, filled at '${when}': booked once, the next level placed once`, async () => {
        const r = await reload({ market, hooks: { [when]: SELL_150 } })
        bookedOnce(r, SOLD)
        ladderAround(r, 150)
        expect(r.sent.filter((x) => x === 'BUY 140')).to.have.length(1)
        expect(r.sent).to.not.include('SELL 150')
        await stillBooksFills(r)
      })
    }
  }

  it('no fill: the ladder is placed where it was and fills are booked again', async () => {
    const r = await reload({})
    bookedOnce(r)
    ladderAround(r, 140)
    await stillBooksFills(r)
    r.ctx.fill('SELL', 150)
    await wait(60)
    expect(r.booked).to.have.length(1)
    ladderAround(r, 150)
  })

  it('fills are held until the new ladder is out', async () => {
    let held = false
    const r = await reload({
      hooks: { place: ({ bot }) => (held = !bot.loadingComplete) },
    })
    expect(held).to.equal(true)
    await stillBooksFills(r)
  })

  it('the load throws: the fill is booked before the bot is closed', async () => {
    const r = await reload({
      hooks: {
        load: async ({ fill, wait }) => {
          fill('SELL', 150)
          await wait(2)
          throw new Error('no connection')
        },
      },
    })
    expect(r.stops).to.equal(1)
    bookedOnce(r, SOLD)
    expect(r.ladder()).to.deep.equal({ BUY: [], SELL: [] })
    await stillBooksFills(r)
  })

  it('it throws after the fill, before the sweep: booked, then closed', async () => {
    const r = await reload({
      hooks: {
        fees: async ({ fill, wait }) => {
          fill('SELL', 150)
          await wait(2)
          throw new Error('no fees')
        },
      },
    })
    expect(r.stops).to.equal(1)
    bookedOnce(r, SOLD)
    expect(r.ladder()).to.deep.equal({ BUY: [], SELL: [] })
    await stillBooksFills(r)
  })

  it('it is refused: the fill is booked before the bot is closed', async () => {
    const r = await reload({
      hooks: {
        load: ({ bot, fill }) => {
          fill('SELL', 150)
          bot.approveStart = async () => false
        },
      },
    })
    expect(r.stops).to.equal(1)
    bookedOnce(r, SOLD)
    await stillBooksFills(r)
  })

  it('it ends early without a ladder: the fill is booked, none is placed for it', async () => {
    const r = await reload({
      hooks: {
        fees: ({ bot, fill }) => {
          fill('SELL', 150)
          bot.getActiveOrders = async () => 1000
        },
      },
    })
    bookedOnce(r, SOLD)
    expect(r.sent).to.deep.equal([])
    await stillBooksFills(r)
  })

  it('no price for the new ladder: the fill is still booked', async () => {
    const r = await reload({
      hooks: {
        fees: ({ bot, fill }) => {
          fill('SELL', 150)
          bot.swapAssets = async () => undefined
        },
      },
    })
    bookedOnce(r, SOLD)
    await stillBooksFills(r)
  })

  it('placing the ladder fails: the fill is still booked', async () => {
    const r = await reload({
      hooks: {
        fees: SELL_150,
        place: () => {
          throw new Error('venue down')
        },
      },
    })
    bookedOnce(r, SOLD)
    await stillBooksFills(r)
  })

  it('one queued fill fails: the ones behind it are booked', async () => {
    const r = await reload({
      hooks: {
        fees: ({ bot, fill }) => {
          bot.runAfterLoadingQueue.push(async () => {
            throw new Error('first in the queue')
          })
          fill('SELL', 150)
        },
      },
    })
    bookedOnce(r, SOLD)
    await stillBooksFills(r)
  })

  it('a second edit while the first ladder is going out: booked once, one ladder', async () => {
    let second: Promise<void> | undefined
    const r = await reload({
      hooks: {
        fees: SELL_150,
        place: async ({ bot, wait }) => {
          second = bot.reloadBot('b')
          await wait(20)
        },
      },
    })
    await second
    await wait(120)
    bookedOnce(r, SOLD)
    ladderAround(r, 150)
    await stillBooksFills(r)
  })

  it('the edit asks for a new start order: the old fill is booked, the ladder stays at the live price', async () => {
    const r = await reload({
      buyType: 'proceed',
      hooks: { fees: SELL_150 },
    })
    bookedOnce(r, SOLD)
    // Live price 155.
    expect(r.ladder()).to.deep.equal({ BUY: below(150), SELL: above(150) })
    await stillBooksFills(r)
  })
})
