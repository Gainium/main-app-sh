process.env.NODE_ENV = 'testing'

/**
 * Spec 535. A grid order that fills while its bot is restarting is found by
 * the sweep that takes the old ladder down. The new ladder has to be placed
 * from that fill: placed from the fill before it, the same order goes out and
 * fills a second time.
 *
 * Driven over the real `start()`, `loadOrders`, `cancelAllOrder`,
 * `swapAssets`, `limitOrders` and `processFilledOrder`; the venue and the
 * databases are fakes. Identifiers are synthetic.
 *
 * Run: `npm test` (mocha). No network / DB.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../utils/math'
import { sweptAnchorFill } from './gridAnchorFill'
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
const SHORT: Market = { futures: true, strategy: 'SHORT' }
const SPOT: Market = { futures: false, strategy: 'LONG' }

type Swept = {
  side: Side
  price: number
  /** When the venue filled it; default: a minute ago. */
  at?: number
  executed?: 'part'
  /** `getOrder` found it CANCELED with a partial execution (spec 445). */
  promoted?: boolean
  /** Average price of the execution, when better than the order's. */
  avg?: number
  /** The user stream reports it while the sweep runs. */
  streamed?: 'only' | 'too'
}

/**
 * Spec 231 §4.3. An order whose accepted cancel is answered as still open.
 * With one set, the order book, the cancel path and the user stream are the
 * bot's own; only the venue and the database are fakes.
 */
type Late = {
  side: Side
  price: number
  /** The venue's answers to the cancels of this order, in turn. */
  cancels: ('NEW' | 'gone' | 'denied')[]
  /** What an order lookup says. Default: CANCELED. */
  lookup?: 'NEW' | 'CANCELED' | 'FILLED'
  /** When the user stream reports it cancelled. Default: never. */
  report?: 'during the sweep' | 'after the confirm' | 'after the start'
}

type Opts = {
  late?: Late
  market: Market
  /** The last fill the bot knows of. Its level is the empty one. */
  last: { side: Side; price: number }
  swept: Swept[]
  /** The bot opened with a start-up swap. */
  swap?: boolean
  /** A trailing move, newer or older than the swept fills. */
  movedAt?: number
  /** The bot object is reloaded in place instead of built anew. */
  reload?: boolean
  /** A stopped bot started again by the user. */
  userStart?: boolean
  sweepThrows?: boolean
}

let Grid_: any
let Main_: any

const restart = async (o: Opts) => {
  const rows = new Map<string, Order>()
  // The real user-stream handler takes grid ids only.
  const rowId = (side: Side, level: number) =>
    `${o.late ? 'GRID-RO' : 'R'}-${side}-${level}`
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
    origPrice: `${o.last.price}`,
    side: o.last.side as Order['side'],
    status: 'FILLED',
    executedQty: '1',
    updateTime: NOW - 4 * HOUR,
  })
  rows.set('LAST', last)
  if (o.swap !== false) {
    rows.set(
      'SWAP',
      row({
        clientOrderId: 'SWAP',
        origPrice: '150',
        side: 'BUY' as Order['side'],
        status: 'FILLED',
        executedQty: '5',
        typeOrder: TypeOrderEnum.swap,
        updateTime: NOW - 90 * HOUR,
      }),
    )
  }
  for (const [side, levels] of [
    ['BUY', below(o.last.price)],
    ['SELL', above(o.last.price)],
  ] as [Side, number[]][]) {
    for (const l of levels) {
      const id = rowId(side, l)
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
  const feeCharged: string[] = []
  const promoted = new Set<string>()
  let sweeping = false
  let sentDuringSweep = 0
  let rebuilds = 0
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
      logs.push(`${m} ${a.map((x) => x?.stack ?? String(x)).join(' ')}`)
  }
  const fill = (s: Swept) => {
    const id = `R-${s.side}-${s.price}`
    const r = rows.get(id)
    if (!r) throw new Error(`no resting ${id}`)
    const f = {
      ...r,
      status: 'FILLED',
      price: `${s.avg ?? s.price}`,
      executedQty: s.executed === 'part' ? '0.4' : '1',
      updateTime: s.at ?? NOW - 60 * 1000,
    } as Order
    if (s.promoted) promoted.add(id)
    return f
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
        futures: o.market.futures,
        futuresStrategy: o.market.strategy,
      },
      gridTrailing: o.movedAt
        ? {
            originLow: 90,
            originTop: 190,
            originLevels: 10,
            originBudget: 1000,
            levelQuote: 100,
            movesUp: 1,
            movesDown: 0,
            levelsAddedDown: 0,
            extraQuote: 0,
            lastMoveAt: o.movedAt,
            stopped: null,
            history: [
              { at: o.movedAt, dir: 'up', low: 100, top: 200, levels: 10 },
            ],
          }
        : null,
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
    loadingComplete: !!o.reload,
    // The real one also clears what every case here starts without.
    clearClassProperties: () => undefined,
    loadData: async () => {
      bot.restart = !o.userStart
      // Downgraded by start(): no balance change was ever stored.
      bot.serviceRestart = !o.reload && !o.userStart
    },
    onStartLoaded: () => undefined,
    onStartEnd: async () => undefined,
    startPriceTimer: () => undefined,
    startConsumerHeartbeat: () => undefined,
    checkPriceToStart: async () => true,
    fillExchangeInfo: async () => undefined,
    getUserFees: async () => undefined,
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
    getQtyToSwap: async () => 0,
    swapType: 'proceed',
    getExchangeInfo: async () => pairInfo,
    getUserFee: async () => ({ maker: 0.0002, taker: 0.0004 }),
    getLatestPrice: async () => 155,
    startMethod: () => 'm',
    endMethod: () => undefined,
    shouldProceed: () => true,
    isOrderQuarantined: () => false,
    isPromotedCancel: (x: Order) => promoted.has(x.clientOrderId),
    isLastOrder: Main_.prototype.isLastOrder,
    runAfterLoading: Main_.prototype.runAfterLoading,
    isGridClosing: () => false,
    closeLevelOverCovers: () => null,
    clearAllOrderQuarantine: async () => undefined,
    countBalances: async () => undefined,
    generateCurrentBalances: async () => undefined,
    generateInitialBalances: async () => undefined,
    calculatePositionForOrders: async () => ({}),
    readCanceledPartials: async () => [],
    startFunding: async () => undefined,
    primeCancelBatch: async () => {
      sweeping = true
      for (const s of o.swept.filter((x) => x.streamed)) {
        const f = fill(s)
        rows.set(f.clientOrderId, f)
        bot.processFilledOrder(f, f.updateTime)
      }
    },
    clearCancelBatch: () => {
      sweeping = false
    },
    updateProgress: () => undefined,
    updateData: async () => undefined,
    emit: () => undefined,
    refreshTpSlEntry: () => undefined,
    processFeeBalance: (x: Order) => feeCharged.push(x.clientOrderId),
    createTransaction: async (x: Order) => {
      booked.push(x.clientOrderId)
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
    _loadOrders: async () => [...rows.values()],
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
      const s = o.swept.find(
        (f) =>
          `R-${f.side}-${f.price}` === x.clientOrderId && f.streamed !== 'only',
      )
      bot.orders.delete(x.clientOrderId)
      if (s) {
        const f = fill(s)
        rows.set(x.clientOrderId, f)
        bot.setOrder(f)
        return f
      }
      if (rows.get(x.clientOrderId)?.status === 'FILLED') return
      rows.delete(x.clientOrderId)
      if (o.sweepThrows && x.clientOrderId === 'R-SELL-200') {
        throw new Error('sweep failed')
      }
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
      if (sweeping) sentDuringSweep++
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
  const cancelAnswers: string[] = []
  const pauses: number[] = []
  const late = o.late
  if (late) {
    const lateId = rowId(late.side, late.price)
    for (const own of [
      'setOrder',
      'getOrderFromMap',
      'getOrdersByStatusAndDealId',
      'cancelOrderOnExchange',
    ]) {
      delete bot[own]
    }
    const report = () =>
      bot.accountCallback({
        eventType: 'executionReport',
        eventTime: NOW,
        orderTime: NOW,
        symbol: PAIR,
        newClientOrderId: lateId,
        originalClientOrderId: lateId,
        orderStatus: 'CANCELED',
        totalTradeQuantity: '0',
        totalQuoteTradeQuantity: '0',
        quantity: '1',
        price: `${late.price}`,
        orderId: `V-${lateId}`,
        side: late.side,
        orderType: 'LIMIT',
      })
    bot.reportLate = report
    const answers = [...late.cancels]
    Object.assign(bot, {
      orderStatuses: ['NEW', 'PARTIALLY_FILLED'],
      ordersKeys: new Set(),
      orderStatusMap: new Map(),
      orderDealMap: new Map(),
      canceledMap: new Map(),
      unknownOrderInFlight: new Map(),
      processedOrders: new Map(),
      partiallyFilledFilledSet: new Set(),
      orderQueue: [],
      lockProcessQueueMethod: false,
      sharedStream: { addOrder: () => undefined, removeOrder: () => undefined },
      botEventDb: { createData: async () => undefined },
      cbFunctions: { sort: () => 0 },
      sleepBeforeCancelRetry: async (ms: number) => {
        pauses.push(ms)
        if (late.report === 'after the confirm') {
          if (pauses.length === 1) await report()
          // The order queue works through it on its own time.
          await new Promise((done) => setTimeout(done, 20))
        }
      },
      exchange: {
        returnBad: () => (e: Error) => ({
          status: StatusEnum.notok,
          reason: e.message,
          data: null,
        }),
        cancelOrder: async ({ newClientOrderId: id }: any) => {
          const x = rows.get(id)
          if (id !== lateId) {
            // The venue's report of the order cancelled before this one.
            if (late.report === 'during the sweep' && cancelAnswers.length) {
              await report()
            }
            return {
              status: StatusEnum.ok,
              data: { ...x, status: 'CANCELED' },
            }
          }
          const answer = answers.shift()
          cancelAnswers.push(`${answer}`)
          if (answer === 'gone' || answer === 'denied') {
            return {
              status: StatusEnum.notok,
              reason:
                answer === 'gone'
                  ? 'Order was never placed, already canceled, or filled.'
                  : 'Invalid API-key, IP, or permissions for action.',
              data: null,
            }
          }
          return { status: StatusEnum.ok, data: { ...x, status: answer } }
        },
        getOrder: async ({ newClientOrderId: id }: any) => ({
          status: StatusEnum.ok,
          data: {
            ...rows.get(id),
            status: late.lookup ?? 'CANCELED',
            executedQty: late.lookup === 'FILLED' ? '1' : '0',
            updateTime: NOW - 60 * 1000,
          },
        }),
      },
    })
    bot.ordersDb.updateData = async ({ clientOrderId: id }: any, u: any) => {
      const was = rows.get(id)
      // `orderWriteFilter`: a finished row is not written over.
      if (was && !['FILLED', 'CANCELED'].includes(was.status)) {
        rows.set(id, { ...was, ...u })
      }
      return { status: StatusEnum.ok }
    }
  }
  const limitOrders = Grid_.prototype.limitOrders
  bot.limitOrders = (...a: any[]) => {
    rebuilds++
    return limitOrders.apply(bot, a)
  }
  await bot.start()
  // The ladder and the queue behind it are not awaited by start().
  for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 2))
  if (late?.report === 'after the start') await bot.reportLate()
  const resting = (side: Side) =>
    [...rows.values()]
      .filter((x) => x.status === 'NEW' && x.side === side)
      .map((x) => +x.origPrice)
      .sort((a, b) => a - b)
  return {
    bot,
    sent,
    logs,
    booked: booked.sort(),
    position: position.sort(),
    feeCharged,
    rebuilds,
    sentDuringSweep,
    cancelAnswers,
    pauses,
    lateRow: late ? rows.get(rowId(late.side, late.price))?.status : undefined,
    heldOld: late ? [...bot.orders.keys()].filter((k) => !/^N-/.test(k)) : [],
    BUY: resting('BUY'),
    SELL: resting('SELL'),
  }
}

type Result = Awaited<ReturnType<typeof restart>>

const ladderAround = (r: Result, gap: number) => {
  expect(
    r.logs.filter((l) => /handleErrors|handleWarn/.test(l)),
    'errors',
  ).to.deep.equal([])
  expect(r.BUY, 'buys').to.deep.equal(below(gap))
  expect(r.SELL, 'sells').to.deep.equal(above(gap))
}
const bookedOnce = (r: Result, ids: string[]) => {
  expect(r.booked, 'ledger').to.deep.equal([...ids].sort())
  expect(r.position, 'position').to.deep.equal([...ids].sort())
}

describe('grid full restart: a fill found by the sweep (spec 535)', function () {
  this.timeout(240000)
  before(() => {
    const load = createRequire(__filename)
    Grid_ = load('./helper').default()
    Main_ = load('./main').default
  })

  // §4.1
  const cases: [string, Market, Side, number, number][] = [
    ['futures LONG, a SELL', LONG, 'SELL', 140, 150],
    ['futures SHORT, a BUY', SHORT, 'BUY', 160, 150],
    ['spot, a SELL', SPOT, 'SELL', 140, 150],
    ['spot, a BUY', SPOT, 'BUY', 160, 150],
  ]
  for (const swap of [true, false]) {
    for (const [name, market, side, lastAt, price] of cases) {
      it(`§4.1 ${name}, ${swap ? 'opened with a swap' : 'no swap'}: not sent again`, async () => {
        const r = await restart({
          market,
          swap,
          last: { side: side === 'SELL' ? 'BUY' : 'SELL', price: lastAt },
          swept: [{ side, price }],
        })
        expect(r.sent).to.not.include(`${side} ${price}`)
        ladderAround(r, price)
        bookedOnce(r, [`R-${side}-${price}`])
      })
    }
  }

  const lastBuy = { side: 'BUY' as Side, price: 140 }
  const at = (min: number) => NOW - min * 60 * 1000

  it('§4.2 several fills of one sweep: placed from the newest, each booked once', async () => {
    const r = await restart({
      market: LONG,
      last: lastBuy,
      swept: [
        { side: 'SELL', price: 150, at: at(3) },
        { side: 'SELL', price: 160, at: at(2) },
      ],
    })
    ladderAround(r, 160)
    bookedOnce(r, ['R-SELL-150', 'R-SELL-160'])
    expect(r.rebuilds).to.equal(1)
  })

  it('§4.2 filled at the same time: placed from the farther one', async () => {
    const r = await restart({
      market: LONG,
      last: lastBuy,
      swept: [
        { side: 'SELL', price: 160, at: at(2) },
        { side: 'SELL', price: 150, at: at(2) },
      ],
    })
    ladderAround(r, 160)
  })

  for (const streamed of ['only', 'too'] as const) {
    for (const reload of [false, true]) {
      it(`§4.3 reported by the user stream ${streamed === 'only' ? 'instead of' : 'and by'} the sweep${reload ? ', reloaded in place' : ''}`, async () => {
        const r = await restart({
          market: LONG,
          last: lastBuy,
          reload,
          swept: [{ side: 'SELL', price: 150, streamed }],
        })
        expect(r.sent).to.not.include('SELL 150')
        ladderAround(r, 150)
        expect(new Set(r.booked)).to.deep.equal(new Set(['R-SELL-150']))
        expect(r.feeCharged).to.deep.equal(['R-SELL-150'])
        expect(r.sentDuringSweep).to.equal(0)
        expect(r.rebuilds).to.equal(1)
      })
    }
  }

  it('§4.4 a trailing move newer than the fill keeps its anchor, the fill is booked', async () => {
    const r = await restart({
      market: LONG,
      last: lastBuy,
      movedAt: at(1),
      swept: [{ side: 'SELL', price: 150, at: at(5) }],
    })
    bookedOnce(r, ['R-SELL-150'])
    expect(r.rebuilds).to.equal(1)
    // Moved up: the ladder stands from the new top.
    ladderAround(r, 200)
  })

  it('§4.4 a trailing move older than the fill does not hold it back', async () => {
    const r = await restart({
      market: LONG,
      last: lastBuy,
      movedAt: at(60),
      swept: [{ side: 'SELL', price: 150, at: at(5) }],
    })
    ladderAround(r, 150)
    bookedOnce(r, ['R-SELL-150'])
  })

  it('§4.5 a row the venue cancelled after a part is booked and anchors nothing', async () => {
    const r = await restart({
      market: LONG,
      last: lastBuy,
      swept: [{ side: 'SELL', price: 180, executed: 'part', promoted: true }],
    })
    ladderAround(r, 140)
    bookedOnce(r, ['R-SELL-180'])
  })

  it('§4.6 executed at a better price: placed from the level', async () => {
    const r = await restart({
      market: LONG,
      last: lastBuy,
      swept: [{ side: 'SELL', price: 150, avg: 163 }],
    })
    ladderAround(r, 150)
  })

  it('§4.7 a start by the user is placed from the price, as before', async () => {
    const r = await restart({
      market: SPOT,
      last: lastBuy,
      userStart: true,
      swept: [{ side: 'SELL', price: 170 }],
    })
    expect(r.logs.join()).to.not.include('place grid from')
    expect(r.booked).to.deep.equal(['R-SELL-170'])
  })

  it('§4.8 a sweep that fails still books the fill it found', async () => {
    const r = await restart({
      market: LONG,
      last: lastBuy,
      reload: true,
      sweepThrows: true,
      swept: [{ side: 'SELL', price: 150 }],
    })
    expect(r.logs.join()).to.include('sweep failed')
    bookedOnce(r, ['R-SELL-150'])
  })

  it('§4.9 nothing filled: the same ladder, from the fill the bot knew', async () => {
    const r = await restart({ market: LONG, last: lastBuy, swept: [] })
    ladderAround(r, 140)
    bookedOnce(r, [])
  })

  // Specs/231 §4.3: a restart or start sweep and a cancel answered as open.
  describe('a cancel the venue answers as still open (spec 231 §4.3)', () => {
    const order = { side: 'BUY' as Side, price: 120 }
    const run = (late: Omit<Late, 'side' | 'price'>, over = {}) =>
      restart({
        market: LONG,
        last: lastBuy,
        swept: [],
        late: { ...order, ...late },
        ...over,
      })
    const sameLadder = async (r: Result) => {
      const plain = await restart({ market: LONG, last: lastBuy, swept: [] })
      expect(r.sent, 'ladder sent').to.deep.equal(plain.sent)
      expect(r.heldOld, 'old orders still tracked').to.deep.equal([])
      expect(r.sentDuringSweep).to.equal(0)
      expect(r.rebuilds).to.equal(1)
      bookedOnce(r, [])
    }

    it('reported cancelled while the sweep runs: the row ends CANCELED, no second cancel', async () => {
      const r = await run({ cancels: ['NEW'], report: 'during the sweep' })
      expect(r.cancelAnswers).to.deep.equal(['NEW'])
      expect(r.lateRow).to.equal('CANCELED')
      await sameLadder(r)
    })

    it('reported after the sweep: the second cancel has the row CANCELED already', async () => {
      const r = await run({
        cancels: ['NEW', 'gone'],
        report: 'after the start',
      })
      expect(r.cancelAnswers).to.deep.equal(['NEW', 'gone'])
      expect(r.lateRow).to.equal('CANCELED')
      expect(r.pauses).to.deep.equal([])
      await sameLadder(r)
    })

    it('answered as open twice: waits for the report before the ladder', async () => {
      const r = await run({
        cancels: ['NEW', 'NEW'],
        lookup: 'NEW',
        report: 'after the confirm',
      })
      expect(r.cancelAnswers).to.deep.equal(['NEW', 'NEW'])
      expect(r.pauses.length).to.be.within(1, 11)
      expect(r.lateRow).to.equal('CANCELED')
      await sameLadder(r)
    })

    it('no report in time: the venue is asked once more', async () => {
      const r = await run({ cancels: ['NEW', 'NEW'] })
      expect(r.lateRow).to.equal('CANCELED')
      await sameLadder(r)
    })

    it('never confirmed: the wait is bounded and the ladder does not count it', async () => {
      const r = await run({ cancels: ['NEW', 'NEW'], lookup: 'NEW' })
      expect(r.pauses.reduce((a, b) => a + b, 0)).to.equal(3000)
      await sameLadder(r)
    })

    it('the second cancel refused: no error on the bot, the ladder does not count it', async () => {
      const r = await run({ cancels: ['NEW', 'denied'], lookup: 'NEW' })
      expect(r.cancelAnswers).to.deep.equal(['NEW', 'denied'])
      await sameLadder(r)
    })

    it('found filled by the second cancel: the ladder is placed from it, booked once', async () => {
      const r = await run({
        side: 'SELL',
        price: 150,
        cancels: ['NEW', 'gone'],
        lookup: 'FILLED',
      } as Late)
      expect(r.lateRow).to.equal('FILLED')
      expect(r.sent).to.not.include('SELL 150')
      ladderAround(r, 150)
      bookedOnce(r, ['GRID-RO-SELL-150'])
    })

    it('a start by the user: the row ends CANCELED, the same ladder', async () => {
      const r = await run(
        { cancels: ['NEW', 'gone'], report: 'after the start' },
        { userStart: true },
      )
      const plain = await restart({
        market: LONG,
        last: lastBuy,
        swept: [],
        userStart: true,
      })
      expect(r.lateRow).to.equal('CANCELED')
      expect(r.sent).to.deep.equal(plain.sent)
    })
  })

  describe('§3 the fill the ladder is placed from', () => {
    const f = (side: Side, price: number, updateTime: number, exec = 1) => ({
      clientOrderId: `${side}-${price}`,
      side,
      origPrice: `${price}`,
      origQty: '1',
      executedQty: `${exec}`,
      updateTime,
    })
    const pick = (fills: any[], current: any = f('BUY', 140, 10)) =>
      sweptAnchorFill(fills, current, () => false)?.clientOrderId
    it('older than the known one: stays', () =>
      expect(pick([f('SELL', 150, 9)])).to.equal(undefined))
    it('no known one: the newest', () =>
      expect(pick([f('SELL', 150, 9), f('BUY', 130, 8)], null)).to.equal(
        'SELL-150',
      ))
    it('a part cancelled by the sweep does not outrank a whole fill behind it', () =>
      expect(pick([f('SELL', 150, 20), f('BUY', 130, 30, 0.4)])).to.equal(
        'SELL-150',
      ))
    it('a part past the whole fill does', () =>
      expect(pick([f('SELL', 150, 20), f('SELL', 160, 30, 0.4)])).to.equal(
        'SELL-160',
      ))
    it('only a part: that one', () =>
      expect(pick([f('SELL', 150, 20, 0.4)])).to.equal('SELL-150'))
  })
})
