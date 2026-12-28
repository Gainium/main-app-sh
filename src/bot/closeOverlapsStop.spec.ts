process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec
 * `503.a-bot-stop-during-a-deal-close-leaves-its-orders-live`.
 *
 * A closed bot that still has an open deal is loaded as `start`, then
 * `stop(leave)`. A take profit that filled while the worker was reloading
 * closes the deal in between: the stop finds no open deal and empties the
 * order map while that close is still running, before it cancelled anything.
 *
 * Drives the REAL `processDealClose`, `stop`, `clearClassProperties`,
 * `cancelAllOrder` and `cancelOrderOnExchange` of both helpers. Redis, Mongo
 * and the venue are recorded stubs.
 *
 * Fixture ids are synthetic — this file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before, after } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { DealStats } from './worker/statsService'
import { InFlightWork } from './inFlightWork'
import {
  BotStatusEnum,
  CloseDCATypeEnum,
  DCADealStatusEnum,
  ExchangeEnum,
  StatusEnum,
  TypeOrderEnum,
} from '../../types'

const BOT_ID = '000000000000000000000b03'
const OTHER_BOT_ID = '000000000000000000000b04'
const DEAL_ID = '000000000000000000000d03'
const OTHER_DEAL_ID = '000000000000000000000d04'
const SYMBOL = 'QQQUSDT'

const row = (id: string, over: Record<string, unknown> = {}) =>
  ({
    _id: `row-${id}`,
    symbol: SYMBOL,
    clientOrderId: id,
    orderId: `9${id.replace(/\D/g, '')}`,
    botId: BOT_ID,
    dealId: DEAL_ID,
    typeOrder: TypeOrderEnum.dealRegular,
    side: 'SELL',
    price: '0.03',
    origPrice: '0.03',
    origQty: '10',
    executedQty: '0',
    status: 'NEW',
    updateTime: 1,
    transactTime: 1,
    ...over,
  }) as any

const LADDER = ['D-RO-1', 'D-RO-2', 'D-RO-3', 'D-RO-4']
const TP = row('D-TP-9', {
  typeOrder: TypeOrderEnum.dealTP,
  side: 'BUY',
  status: 'FILLED',
  executedQty: '10',
})

describe('spec 503 — a bot stop during a deal close', () => {
  const helpers: Record<string, any> = {}
  let originalRemoveStats: any

  before(function () {
    this.timeout(240000)
    const load = createRequire(__filename)
    helpers.dca = load('./dcaHelper').default()
    helpers.combo = load('./comboHelper').default()
    originalRemoveStats = (DealStats.getInstance() as any).removeStats
    ;(DealStats.getInstance() as any).removeStats = async () => undefined
  })
  after(() => {
    ;(DealStats.getInstance() as any).removeStats = originalRemoveStats
  })

  const dealDoc = (id: string, status: DCADealStatusEnum) => ({
    deal: {
      _id: id,
      status,
      symbol: { symbol: SYMBOL },
      lastPrice: 0.03,
      avgPrice: 0.03,
      strategy: 'SHORT',
    },
  })

  /** A loaded bot whose deal just closed by its take profit. */
  const closingBot = (
    kind: 'dca' | 'combo',
    opts: { stored: any[]; held?: any[]; dbFails?: boolean },
  ) => {
    const rec = {
      cancels: [] as string[],
      reads: [] as any[],
      logs: [] as string[],
      filled: [] as string[],
      sweeps: [] as string[],
    }
    const b: any = Object.create(helpers[kind].prototype)
    const noop = () => undefined
    const later = async () => undefined
    Object.assign(b, {
      botId: BOT_ID,
      botType: kind,
      combo: kind === 'combo',
      data: {
        exchange: ExchangeEnum.binance,
        exchangeUUID: '',
        paperContext: false,
        status: BotStatusEnum.closed,
        settings: { pair: [SYMBOL] },
        workingShift: [],
        dealsReduceForBot: [],
      },
      orderStatuses: ['NEW', 'PARTIALLY_FILLED'],
      pairs: new Set([SYMBOL]),
      closeSweepsInFlight: new Set(),
      dealCloseWork: new InFlightWork(),
      dealCloseSettleMs: 60_000,
      partiallyFilledFilledSet: new Set(),
      stopsInFlight: 0,
      indicatorCheckTimers: {},
      sharedStream: { addOrder: noop, removeOrder: noop },
    })
    for (const m of [
      'orders',
      'orderStatusMap',
      'orderDealMap',
      'canceledMap',
      'unknownOrderInFlight',
      'deals',
      'dealStatusMap',
      'dealSymbolMap',
      'minigrids',
      'minigridDealMap',
      'closeSweeps',
      'closeDealTimer',
      'openNewDealTimer',
      'canceledTpRestoreTimers',
      'dealTimersMap',
      'indicators',
      'processedFilled',
      'feeProcessed',
    ]) {
      b[m] = new Map()
    }
    b.ordersKeys = new Set()
    b.pendingClose = new Set()
    for (const m of [
      'scheduleDcaIndicatorSync',
      'scheduleCancelRetry',
      'clearCancelBatch',
      'noteOwnCancel',
      'setOrdersToRedis',
      'saveMinigridToRedis',
      'endMethod',
      'handleDebug',
      'emit',
      'updateOrderOnDb',
      'removeDealFromStopLossMethods',
      'clearTrailingRetryTimer',
      'clearTrailingRetryTimers',
      'botUpdateStats',
      'resetAssets',
      'updateUsage',
      'updateDealLastTime',
      'saveDeal',
      'sendDealClosedAlert',
      'updateDealLastPrices',
      'updateData',
      'dropAllTrailEntries',
      'closeUserStream',
      'sendBotClosed',
      'clearRedis',
      'setEquityTimer',
      'stopSessionCheckTimer',
      'stopPriceTimer',
      'recordDealCostFacts',
    ]) {
      b[m] = noop
    }
    for (const m of [
      'sleepBeforeCancelRetry',
      'primeCancelBatch',
      'awaitPlacementInFlight',
      'updateBotDeals',
      'checkDealsAllowedMethods',
      'checkClosedDeals',
      'afterDealClose',
      'clearDealTimer',
      'reportUserRefusal',
      'unsubscribeFromExchangeInfo',
      'unsubscribeFromUserFee',
      'unsubscribeFromUser',
      'unsubscribeFromLastUsdData',
      'unsubscribeFromLastStreamData',
      'unsubscribeFromGlobalVars',
      'getUserFee',
    ]) {
      b[m] = later
    }
    b.cancelRetryJitter = () => 1
    b.refusedCancelRetryDelay = () => 0
    b.resolveNeverPlacedOrder = async () => null
    b.shouldProceed = () => true
    b.startMethod = () => 1
    b.trimWorkingShift = (w: any) => w
    b.getWorkingTimeNumber = () => 0
    b.dealCloseEventDescription = async () => ''
    b.checkInRange = async () => false
    b.getAggregatedSettings = async () => ({})
    b.handleLog = (m: string) => rec.logs.push(m)
    b.handleWarn = (m: string) => rec.logs.push(m)
    b.handleErrors = (m: string) => rec.logs.push(`ERR ${m}`)
    b.handleUnknownOrder = async (o: any) => {
      rec.filled.push(o.clientOrderId)
    }
    b.setToRedis = async (key: string, data: any) => {
      if (key === 'closeSweeps') {
        rec.sweeps = data.map((e: any) => e.dealId)
      }
    }
    b.botEventDb = { createData: later }
    b.dealsDb = {
      readData: async () => ({ status: StatusEnum.notok, data: null }),
    }
    b.ordersDb = {
      readData: async (q: any) => {
        rec.reads.push(q)
        if (opts.dbFails) {
          return { status: StatusEnum.notok, reason: 'db down', data: null }
        }
        const result = opts.stored
          .filter(
            (r) =>
              r.botId === q.botId &&
              r.dealId === q.dealId &&
              q.status.$in.includes(r.status) &&
              !q.typeOrder.$nin.includes(r.typeOrder),
          )
          .map((r) => ({ ...r }))
        return { status: StatusEnum.ok, data: { result, count: result.length } }
      },
      updateData: async () => ({ status: StatusEnum.ok }),
    }
    b.exchange = {
      returnBad: () => (e: Error) => ({
        status: StatusEnum.notok,
        reason: e.message,
        data: null,
      }),
      returnGood: () => (d: unknown) => ({
        status: StatusEnum.ok,
        reason: null,
        data: d,
      }),
      cancelOrder: async (q: { newClientOrderId: string }) => {
        rec.cancels.push(q.newClientOrderId)
        const r = opts.stored.find(
          (o) => o.clientOrderId === q.newClientOrderId,
        )
        return {
          status: StatusEnum.ok,
          reason: null,
          data: { ...r, status: 'CANCELED' },
        }
      },
      getOrder: async () => ({
        status: StatusEnum.notok,
        reason: 'unused',
        data: null,
      }),
    }
    b.closeAfterTpFilled = true
    b.setDeal(dealDoc(DEAL_ID, DCADealStatusEnum.closed))
    for (const o of opts.held ?? opts.stored) {
      b.setOrder({ ...o }, false)
    }
    return { b, rec }
  }

  /** Holds a step of the close until `release`, as a slow write would. */
  const holdAt = (b: any, method: string) => {
    let release!: () => void
    let reached!: () => void
    const at = new Promise<void>((r) => (reached = r))
    const gate = new Promise<void>((r) => (release = r))
    b[method] = async () => {
      reached()
      await gate
    }
    return { at, release }
  }

  const close = (b: any, id = DEAL_ID) =>
    b.processDealClose(BOT_ID, id, { total: 0, totalUsd: 0 }, true, true, TP)

  const errors = (rec: { logs: string[] }) =>
    rec.logs.filter((l) => l.startsWith('ERR'))

  for (const kind of ['dca', 'combo'] as const) {
    describe(kind, () => {
      it('§1.1 cancels the deal’s resting orders when the stop emptied the order map first', async () => {
        const { b, rec } = closingBot(kind, {
          stored: [...LADDER.map((id) => row(id)), TP],
        })
        const step = holdAt(b, 'updateBotDeals')
        const closing = close(b)
        await step.at
        await b.stop(CloseDCATypeEnum.leave)
        // The reported state: stopped, and nothing left in memory.
        expect(errors(rec)).to.deep.equal([])
        expect(rec.logs).to.include('Close by leave')
        expect(b.orders.size).to.equal(0)
        expect(rec.cancels).to.deep.equal([])
        step.release()
        await closing
        expect(rec.cancels.sort()).to.deep.equal(LADDER)
        expect(rec.sweeps).to.deep.equal([])
        // Only what this bot stored for this deal.
        expect(rec.reads.length).to.equal(1)
        expect(rec.reads[0].botId).to.equal(BOT_ID)
        expect(rec.reads[0].dealId).to.equal(DEAL_ID)
      })

      it('§1.2 cancels them when a worker start emptied the order map', async () => {
        const { b, rec } = closingBot(kind, {
          stored: [...LADDER.map((id) => row(id)), TP],
        })
        const step = holdAt(b, 'checkDealsAllowedMethods')
        const closing = close(b)
        await step.at
        // What `start` does first.
        b.clearClassProperties(undefined, true)
        step.release()
        await closing
        expect(rec.cancels.sort()).to.deep.equal(LADDER)
        expect(rec.sweeps).to.deep.equal([])
      })

      it('§1.3 cancels them when the stop dropped the deal itself before the close reached it', async () => {
        const { b, rec } = closingBot(kind, {
          stored: [...LADDER.map((id) => row(id)), TP],
        })
        // `closeDeal` marks the deal closed, then waits on other work.
        await b.stop(CloseDCATypeEnum.leave)
        expect(errors(rec)).to.deep.equal([])
        expect(b.getDeal(DEAL_ID)).to.equal(undefined)
        await close(b)
        expect(rec.cancels.sort()).to.deep.equal(LADDER)
        expect(rec.sweeps).to.deep.equal([])
        expect(b.closeSweepsInFlight.has(DEAL_ID)).to.equal(false)
      })

      it('§1.4 cancels them when the order map was emptied before the close read the deal', async () => {
        const { b, rec } = closingBot(kind, {
          stored: [...LADDER.map((id) => row(id)), TP],
        })
        b.clearClassProperties(undefined, true)
        b.setDeal(dealDoc(DEAL_ID, DCADealStatusEnum.closed))
        await close(b)
        expect(rec.cancels.sort()).to.deep.equal(LADDER)
        expect(rec.sweeps).to.deep.equal([])
      })

      it('§2.4 a close that must leave the orders resting still does', async () => {
        const { b, rec } = closingBot(kind, {
          stored: LADDER.map((id) => row(id)),
        })
        await b.stop(CloseDCATypeEnum.leave)
        await b.processDealClose(
          BOT_ID,
          DEAL_ID,
          { total: 0, totalUsd: 0 },
          true,
          false,
        )
        expect(rec.cancels).to.deep.equal([])
        expect(rec.reads).to.deep.equal([])
      })

      it('§2.1 leaves the orders of another deal and of another bot alone', async () => {
        const { b, rec } = closingBot(kind, {
          stored: [
            ...LADDER.map((id) => row(id)),
            row('D-RO-71', { dealId: OTHER_DEAL_ID }),
            row('D-RO-72', { botId: OTHER_BOT_ID }),
            row('D-LQ-73', { typeOrder: TypeOrderEnum.liquidation }),
          ],
        })
        const step = holdAt(b, 'updateBotDeals')
        const closing = close(b)
        await step.at
        await b.stop(CloseDCATypeEnum.leave)
        step.release()
        await closing
        expect(rec.cancels.sort()).to.deep.equal(LADDER)
      })

      it('§2.2 a normal close cancels from memory and reads no stored rows', async () => {
        const { b, rec } = closingBot(kind, {
          stored: [...LADDER.map((id) => row(id)), TP],
        })
        await close(b)
        expect(rec.cancels.sort()).to.deep.equal(LADDER)
        expect(rec.reads).to.deep.equal([])
        expect(rec.sweeps).to.deep.equal([])
      })

      it('§2.3 with two deals on the pair, only the closed deal’s orders are cancelled', async () => {
        const other = row('D-RO-71', { dealId: OTHER_DEAL_ID })
        const { b, rec } = closingBot(kind, {
          stored: [...LADDER.map((id) => row(id)), other],
        })
        b.setDeal(dealDoc(OTHER_DEAL_ID, DCADealStatusEnum.open))
        const step = holdAt(b, 'updateBotDeals')
        const closing = close(b)
        await step.at
        // The bot still has a deal open, so this stop empties nothing.
        await b.stop(CloseDCATypeEnum.leave)
        step.release()
        await closing
        expect(errors(rec)).to.deep.equal([])
        expect(rec.cancels.sort()).to.deep.equal(LADDER)
        expect(b.getOrderFromMap(other.clientOrderId)?.status).to.equal('NEW')
      })

      it('§3.1 keeps the sweep for the next start when the stored rows cannot be read', async () => {
        const { b, rec } = closingBot(kind, {
          stored: LADDER.map((id) => row(id)),
          dbFails: true,
        })
        const step = holdAt(b, 'updateBotDeals')
        const closing = close(b)
        await step.at
        await b.stop(CloseDCATypeEnum.leave)
        step.release()
        await closing
        expect(rec.cancels).to.deep.equal([])
        expect(rec.sweeps).to.deep.equal([DEAL_ID])
        expect(b.closeSweepsInFlight.has(DEAL_ID)).to.equal(false)
      })
    })

    describe(`${kind}, spec 504 — a close waiting behind another one`, () => {
      const OTHER_ORDER = 'D-RO-71'
      const settle = (work: Promise<unknown>[], ms = 1500) =>
        Promise.race([
          Promise.all(work).then(() => 'done'),
          new Promise((r) => setTimeout(() => r('hung'), ms)),
        ])
      const tick = () => new Promise((r) => setTimeout(r, 20))

      /** Two deals of one bot closed at the same moment, each with orders. */
      const twoCloses = () => {
        const { b, rec } = closingBot(kind, {
          stored: [
            ...LADDER.map((id) => row(id)),
            row(OTHER_ORDER, { dealId: OTHER_DEAL_ID }),
          ],
        })
        b.setDeal(dealDoc(OTHER_DEAL_ID, DCADealStatusEnum.closed))
        const done = {
          closeTime: [] as string[],
          stats: [] as string[],
          alerts: [] as string[],
          opened: [] as string[],
          ranges: 0,
          stops: 0,
        }
        b.saveDeal = (d: any, upd: any) => {
          if (upd.closeTime) done.closeTime.push(d.deal._id)
        }
        b.botUpdateStats = (_: string, d: any) => done.stats.push(d.deal._id)
        b.sendDealClosedAlert = (d: any) => done.alerts.push(d._id)
        b.openNewDeal = async (_: string, s: string) => done.opened.push(s)
        b.setRangeOrError = () => (done.ranges += 1)
        b.sendBotClosed = () => (done.stops += 1)
        b.getAggregatedSettings = async () => ({ startCondition: 'ASAP' })
        b.checkInRange = async () => true
        b.settleRemainderSweeps = async () => undefined
        b.filterCoinsByVolume = async (_: string, l: string[]) => l
        return { b, rec, done }
      }

      /** Both closes finished: orders gone, each result recorded once. */
      const bothRecorded = (rec: any, done: any) => {
        const both = [DEAL_ID, OTHER_DEAL_ID]
        expect(errors(rec)).to.deep.equal([])
        expect(rec.cancels.slice().sort()).to.deep.equal(
          [...LADDER, OTHER_ORDER].sort(),
        )
        expect(done.closeTime).to.deep.equal(both)
        expect(done.stats).to.deep.equal(both)
        expect(done.alerts).to.deep.equal(both)
        expect(rec.sweeps).to.deep.equal([])
      }

      it('§1.0 control: both closes finish when nothing stops the bot', async () => {
        const { b, rec, done } = twoCloses()
        const step = holdAt(b, 'updateBotDeals')
        const first = close(b)
        await step.at
        const second = close(b, OTHER_DEAL_ID)
        step.release()
        expect(await settle([first, second])).to.equal('done')
        bothRecorded(rec, done)
      })

      it('§1.1 both finish when the bot is stopped meanwhile', async () => {
        const { b, rec, done } = twoCloses()
        const step = holdAt(b, 'updateBotDeals')
        const first = close(b)
        await step.at
        const second = close(b, OTHER_DEAL_ID)
        const stopping = b.stop(CloseDCATypeEnum.leave)
        await tick()
        step.release()
        expect(await settle([first, second, stopping])).to.equal('done')
        bothRecorded(rec, done)
        // The stop itself is complete, and nobody is asked to stop again.
        expect(done.stops).to.equal(1)
        expect(await first).to.equal(false)
        expect(await second).to.equal(false)
        expect(b.data.status).to.equal(BotStatusEnum.closed)
        expect(b.deals.size).to.equal(0)
        expect(b.orders.size).to.equal(0)
        expect(done.opened).to.deep.equal([])
      })

      it('§1.2 both finish when the worker starts the bot meanwhile', async () => {
        const { b, rec, done } = twoCloses()
        const later = async () => undefined
        b.data.status = BotStatusEnum.open
        b.closeAfterTpFilled = false
        const loads: number[] = []
        b.db = { updateData: later }
        b.loadData = async () => {
          loads.push(done.closeTime.length)
          throw new Error('end of the part under test')
        }
        b.onStartEnd = later
        b.serviceRestart = true
        const step = holdAt(b, 'updateBotDeals')
        const first = close(b)
        await step.at
        const second = close(b, OTHER_DEAL_ID)
        const starting = b.start(true)
        await tick()
        step.release()
        expect(await settle([first, second, starting])).to.equal('done')
        rec.logs = rec.logs.filter((l) => !l.includes('end of the part'))
        bothRecorded(rec, done)
        // Recorded before the deals are read back, and the start itself is
        // what opens the next deal.
        expect(loads).to.deep.equal([2])
        expect(done.opened).to.deep.equal([])
      })

      it('§2.1 the auto-stop inside the first close returns, and the second still finishes', async () => {
        const { b, rec, done } = twoCloses()
        delete b.checkClosedDeals
        b.data.status = BotStatusEnum.open
        b.data.profit = { totalUsd: 10 }
        b.closeAfterTpFilled = false
        b.allowedMethods = new Set(['checkClosedDeals'])
        b.getAggregatedSettings = async () => ({
          startCondition: 'ASAP',
          useBotController: true,
          useCloseAfterX: true,
          closeAfterX: '1',
          useCloseAfterXprofit: true,
          closeAfterXprofitCond: 'gt',
          closeAfterXprofitValue: '5',
        })
        b.dealsDb.countData = async () => ({
          status: StatusEnum.ok,
          data: { result: 2 },
        })
        const step = holdAt(b, 'updateBotDeals')
        const first = close(b)
        await step.at
        const second = close(b, OTHER_DEAL_ID)
        step.release()
        expect(await settle([first, second])).to.equal('done')
        bothRecorded(rec, done)
        expect(done.stops).to.equal(1)
        expect(b.data.status).to.equal(BotStatusEnum.closed)
        expect(b.deals.size).to.equal(0)
        expect(done.opened.length + done.ranges).to.equal(0)
      })

      it('§2.2 a close that never returns does not block the stop, and what waited still finishes', async () => {
        const { b, rec, done } = twoCloses()
        b.dealCloseSettleMs = 50
        const step = holdAt(b, 'updateBotDeals')
        const first = close(b)
        await step.at
        const second = close(b, OTHER_DEAL_ID)
        expect(await settle([b.stop(CloseDCATypeEnum.leave)])).to.equal('done')
        expect(done.closeTime).to.deep.equal([])
        step.release()
        expect(await settle([first, second])).to.equal('done')
        bothRecorded(rec, done)
      })

      it('§2.4 a bot auto-stopped out of its price range stays closed', async () => {
        const { b, rec, done } = twoCloses()
        delete b.checkClosedDeals
        delete b.setRangeOrError
        delete b.checkInRange
        const settings = {
          startCondition: 'ASAP',
          useBotController: true,
          useCloseAfterX: true,
          closeAfterX: '1',
          useStaticPriceFilter: true,
          minOpenDeal: '100',
        }
        b.data = {
          ...b.data,
          status: BotStatusEnum.open,
          workingShift: [],
          settings: { ...b.data.settings, ...settings, pair: [SYMBOL] },
        }
        b.closeAfterTpFilled = false
        b.allowedMethods = new Set(['checkClosedDeals', 'checkInRange'])
        b.getAggregatedSettings = async () => settings
        b.checkInDynamicRange = async () => true
        b.getLatestPrice = async () => 1
        b.getWorkingTimeNumber = () => 0
        b.dealsDb.countData = async () => ({
          status: StatusEnum.ok,
          data: { result: 1 },
        })
        expect(await settle([close(b)])).to.equal('done')
        expect(errors(rec)).to.deep.equal([])
        expect(done.stops).to.equal(1)
        expect(b.data.status).to.equal(BotStatusEnum.closed)
      })

      it('§3.1 a queued order placement is still dropped by the stop', async () => {
        const { b } = twoCloses()
        const ran: string[] = []
        const placing = holdAt(b, 'placed')
        b.placeOrdersHoldingDealLock = async (...[, , , orders]: any[]) => {
          ran.push(orders)
          await b.placed()
        }
        b.data.status = BotStatusEnum.open
        const running = b.placeOrders(BOT_ID, SYMBOL, DEAL_ID, 'first')
        await placing.at
        const queued = b.placeOrders(BOT_ID, SYMBOL, DEAL_ID, 'second')
        await b.stop(CloseDCATypeEnum.leave)
        placing.release()
        expect(await settle([running])).to.equal('done')
        expect(await settle([queued], 200)).to.equal('hung')
        expect(ran).to.deep.equal(['first'])
      })
    })
  }
})
