process.env.NODE_ENV = 'testing'

/**
 * Harness for spec `417` (and the path spec `402` addressed).
 *
 * Drives the REAL `restoreWork`, `checkOrders`, `processFilledOrder`,
 * `updateDeal`, `updateDealBalances`, `saveDeal`, `setDeal` and `getDeal` over
 * the entry rows of a binanceUsdm short DCA deal recorded in prod, through the
 * sequence of a keep-orders reload:
 *
 * - the reload's order check asks the venue about two resting DCA orders;
 * - order A (1051) filled on the venue with no stream message, so the check
 *   writes its row FILLED and queues its booking;
 * - order B (2096) fills through the stream while the check waits on the venue,
 *   and its `updateDeal` holds the deal's update lock for about 1 s;
 * - A's queued `updateDeal` runs once B releases the lock.
 *
 * Every other method is a no-op, so nothing reaches a venue or a DB. Real
 * timers: the lock hold is scaled down to keep the run short.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { ExchangeEnum } from '../../types'
import { MathHelper } from '../utils/math'
import { createRequire } from 'module'

const DEAL_ID = 'aaaaaaaaaaaaaaaaaaaa0417'
const BOT_ID = 'bbbbbbbbbbbbbbbbbbbb0417'

const row = (
  clientOrderId: string,
  typeOrder: string,
  price: string,
  qty: string,
  status = 'FILLED',
) => ({
  clientOrderId,
  botId: BOT_ID,
  dealId: DEAL_ID,
  symbol: 'WOOUSDT',
  side: 'SELL',
  type: 'LIMIT',
  typeOrder,
  status,
  price,
  origPrice: price,
  origQty: qty,
  executedQty: status === 'FILLED' ? qty : '0',
  updateTime: 1797000000000,
})

const BO = row('D-BO-K6Lz', 'dealStart', '0.01139', '526')
const A = 'D-RO-JdEM'
const B = 'D-RO-tdwy'
const ENTRIES = 526 + 1051 + 2096

const KEEP = new Set([
  'restoreWork',
  'checkOrders',
  'processFilledOrder',
  'updateDeal',
  'updateDealBalances',
  'saveDeal',
  'setDeal',
  'getDeal',
])

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

let Helper: any

type Variant = {
  /** Spec 402's skip of queued fills in `restoreWork`'s rebuild switched off. */
  pre402?: boolean
  /**
   * Candidate (a): while B holds the lock, a deal-order rebuild
   * (`rebuildDealOrdersBody`) recounts the ledger from the rows, as it does at
   * its `updateDealBalances(findDeal)` call.
   */
  rebuildWhileLocked?: boolean
  /** Spec 417's record of fills a rebuild already counted switched off. */
  pre417?: boolean
}

const makeBot = (v: Variant) => {
  const initialOrders = [
    { side: 'SELL', type: 'dealRegular', qty: 1051, price: 0.01142 },
    { side: 'SELL', type: 'dealRegular', qty: 2096, price: 0.01145 },
  ]
  const sellInitial = 526 + 1051 + 2096
  const deal: any = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: 'open',
    strategy: 'SHORT',
    settings: {},
    symbol: { symbol: 'WOOUSDT', baseAsset: 'WOO', quoteAsset: 'USDT' },
    lastPrice: 0.01139,
    tpHistory: [],
    funds: [],
    reduceFunds: [],
    pendingAddFunds: [],
    levels: { all: 3, complete: 1 },
    profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    // Only the base order is booked before the reload.
    initialBalances: { base: sellInitial, quote: 0 },
    currentBalances: { base: sellInitial - 526, quote: 526 * 0.01139 },
  }
  const deals = new Map<string, any>([
    [DEAL_ID, { deal, initialOrders, currentOrders: [], previousOrders: [] }],
  ])
  const rows = new Map<string, any>([
    [BO.clientOrderId, BO],
    [A, row(A, 'dealRegular', '0.01142', '1051', 'NEW')],
    [B, row(B, 'dealRegular', '0.01145', '2096', 'NEW')],
  ])
  const events: string[] = []
  const tpSizes: { at: string; held: number }[] = []
  let lockHeld = false

  const bot: any = Object.create(Helper.prototype)
  let proto = Helper.prototype
  while (proto && proto !== Object.prototype) {
    for (const k of Object.getOwnPropertyNames(proto)) {
      if (
        k === 'constructor' ||
        KEEP.has(k) ||
        k in Object.getOwnPropertyDescriptors(bot)
      )
        continue
      const d = Object.getOwnPropertyDescriptor(proto, k)
      if (d && typeof d.value === 'function') bot[k] = () => undefined
    }
    proto = Object.getPrototypeOf(proto)
  }
  const live = () => deals.get(DEAL_ID)
  const heldNow = () => held(live())
  // The B stream fill: delivered while the order check waits on the venue.
  const streamFillB = () => {
    const filled = row(B, 'dealRegular', '0.01145', '2096')
    rows.set(B, filled)
    events.push(`stream ${B}`)
    bot.processFilledOrder(filled)
  }
  Object.assign(bot, {
    math: new MathHelper(),
    botId: BOT_ID,
    combo: false,
    futures: true,
    coinm: false,
    hedge: false,
    // Set by `reloadBot` on a keep-orders reload.
    serviceRestart: true,
    secondRestart: true,
    keepOrders: true,
    loadingComplete: true,
    blockCheck: false,
    deals,
    orders: rows,
    orderStatuses: ['NEW', 'PARTIALLY_FILLED'],
    pendingClose: new Set(),
    ordersInBetweenUpdates: new Set<string>(),
    // Not reset by a reload (`clearClassProperties`).
    dealUpdateOrders: new Map([[DEAL_ID, new Set([BO.clientOrderId])]]),
    processedFilled: new Map([[DEAL_ID, new Set([BO.clientOrderId])]]),
    ledgerCountedFills: v.pre417
      ? Object.assign(new Map(), { set: () => undefined })
      : new Map(),
    latestDealFillTime: new Map(),
    remainderSweeps: new Map(),
    limitRemainderSweeps: new Map(),
    allowToPlaceOrders: new Set(),
    dealsDb: { updateData: async () => ({ status: 'OK' }) },
    data: {
      exchange: ExchangeEnum.binanceUsdm,
      settings: {},
      flags: [],
      status: 'open',
    },
    shouldProceed: () => true,
    startMethod: () => '1',
    endMethod: () => undefined,
    handleLog: (m: string) => events.push(`log ${m}`),
    handleDebug: (m: string) => events.push(`debug ${m}`),
    handleWarn: (m: string) => events.push(`warn ${m}`),
    handleErrors: (m: string) => events.push(`error ${m}`),
    getAggregatedSettings: async () => ({ type: 'regular' }),
    getAvgPrice: async () => ({ avg: 0.01144, display: 0.01144 }),
    findDiff: () => ({ new: [], cancel: [] }),
    createCurrentDealOrders: async () => [],
    getDiffForCheckOrders: async () => ({ new: [], cancel: [] }),
    getSymbolsToOpenAsapDeals: async () => [],
    resumeCloseSweeps: async () => undefined,
    retireFinishedDealUnplacedOrders: async () => undefined,
    getOpenDeals: () => [live()],
    findBaseOrderByDeal: () => BO,
    getPendingAddFunds: () => ({ base: 0, quote: 0 }),
    fundsHeldOffset: () => ({ base: 0, quote: 0 }),
    queuedEntryFills: () => ({ orders: [], base: 0, quote: 0 }),
    isOrderQuarantined: () => false,
    restartProbeExhausted: () => false,
    isDealForTPLevelCheck: async () => false,
    dealBookRebuildInFlight: () => false,
    isOwnCancel: () => false,
    mergeCommonOrderWithOrder: async (data: any, o: any) => ({ ...o, ...data }),
    setOrder: (o: any) => rows.set(o.clientOrderId, o),
    getOrdersByStatusAndDealId: ({ status }: any) => {
      const wanted = [status ?? []].flat()
      return [...rows.values()].filter(
        (o) => !wanted.length || wanted.includes(o.status),
      )
    },
    // The venue: A filled with no stream message; B's answer comes after its
    // stream fill, the paced lookup having waited.
    getOrderForReconcile: async (o: any) => {
      if (o.clientOrderId === A) {
        return { status: 'OK', data: { status: 'FILLED', executedQty: '1051' } }
      }
      streamFillB()
      await sleep(30)
      return { status: 'OK', data: { status: 'FILLED', executedQty: '2096' } }
    },
    // Sizes the take profit from the live ledger. B's call holds the deal's
    // update lock for ~1 s (scaled down).
    placeOrders: async () => {
      tpSizes.push({ at: lockHeld ? 'after' : B, held: heldNow() })
      if (!lockHeld) {
        lockHeld = true
        if (v.rebuildWhileLocked) {
          await sleep(60)
          // `rebuildDealOrdersBody`: `this.updateDealBalances(findDeal)`.
          bot.updateDealBalances(live())
          events.push(`rebuild counted ${heldNow()}`)
        }
        await sleep(150)
      }
    },
  })
  // Base-class (`helper.ts`) methods the fake base lacks.
  for (const k of [
    'beginRestartProbeBudget',
    'endRestartProbeBudget',
    'beginOrderCheckRun',
    'endOrderCheckRun',
    'clearOrderStrikes',
    'emit',
    'updateOrderOnDb',
    'deleteOrder',
    'cancelOrderOnExchange',
    'adoptExchangeOrderId',
    'clearCancelBatch',
    'primeCancelBatch',
    'clearAllOrderQuarantine',
    'noteOrderNotFound',
    'getExchangeInfo',
    'baseAssetPrecision',
    'scheduleDcaIndicatorSync',
    'setDealByStatus',
    'setDealBySymbol',
    'setDealToRedis',
    'checkOrdersAfterReconnect',
  ]) {
    if (typeof bot[k] !== 'function') bot[k] = () => undefined
  }
  Object.defineProperty(bot, 'isLong', { get: () => false })
  Object.defineProperty(bot, 'allOrders', { get: () => [...rows.values()] })
  if (v.pre402) {
    const real = Helper.prototype.updateDealBalances
    bot.updateDealBalances = function (d: any) {
      return real.call(this, d, false)
    }
  }
  const settle = async () => {
    // Let A's queued booking run.
    for (let i = 0; i < 40 && !bot.dealUpdateOrders.get(DEAL_ID).has(A); i++) {
      await sleep(25)
    }
    await sleep(25)
  }
  return { bot, live, settle, tpSizes, events }
}

const held = ({ deal }: any) =>
  Math.round((deal.initialBalances.base - deal.currentBalances.base) * 1e6) /
  1e6

describe('keep-orders reload: venue-only fill + stream fill holding the lock (spec 417)', () => {
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('./dcaHelper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  it('reproduces the prod booking with specs 402 and 417 off: TP 3673, ledger 4724', async () => {
    const { bot, live, settle, tpSizes, events } = makeBot({
      pre402: true,
      pre417: true,
    })
    await bot.restoreWork()
    await settle()
    // eslint-disable-next-line no-console
    if (process.env.HARNESS_TRACE) console.log(events.join('\n'), tpSizes)
    // The reload's rebuild sized the take profit at every entry fill...
    expect(tpSizes.map((t) => t.held)).to.include(ENTRIES)
    // ...and the queued booking of the venue-only fill added it again.
    expect(held(live())).to.equal(ENTRIES + 1051)
    expect(events.some((e) => e.includes(`Order ${A} is FILLED`))).to.equal(
      true,
    )
  })

  it('§4.3 with spec 402 off, the queued booking does not add a fill the reload counted', async () => {
    const { bot, live, settle, events } = makeBot({ pre402: true })
    await bot.restoreWork()
    await settle()
    expect(held(live())).to.equal(ENTRIES)
    expect(events).to.include(
      `log Order ${A} already counted in deal ${DEAL_ID} balances`,
    )
  })

  it('§4.1 the reload path counts each entry once', async () => {
    const { bot, live, settle, events, tpSizes } = makeBot({})
    await bot.restoreWork()
    await settle()
    // eslint-disable-next-line no-console
    if (process.env.HARNESS_TRACE) console.log(events.join('\n'), tpSizes)
    expect(held(live())).to.equal(ENTRIES)
  })

  it('§4.2 without spec 417 a deal-order rebuild while the booking is queued counts the fill twice', async () => {
    const { bot, live, settle } = makeBot({
      rebuildWhileLocked: true,
      pre417: true,
    })
    await bot.restoreWork()
    await settle()
    expect(held(live())).to.equal(ENTRIES + 1051)
  })

  it('§4.2 a deal-order rebuild while the booking is queued counts each entry once', async () => {
    const { bot, live, settle, events, tpSizes } = makeBot({
      rebuildWhileLocked: true,
    })
    await bot.restoreWork()
    await settle()
    // eslint-disable-next-line no-console
    if (process.env.HARNESS_TRACE) console.log(events.join('\n'), tpSizes)
    expect(held(live())).to.equal(ENTRIES)
  })
})
