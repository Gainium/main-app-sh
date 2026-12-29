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

    describe(`${kind}, spec 512 §1 — a close interrupted before its turn`, () => {
      const settle = (work: Promise<unknown>[], ms = 1500) =>
        Promise.race([
          Promise.all(work).then(() => 'done'),
          new Promise((r) => setTimeout(() => r('hung'), ms)),
        ])
      const tick = () => new Promise((r) => setTimeout(r, 20))

      /** The close got to the held step; its own failure is shown instead. */
      const reached = (
        held: { at: Promise<void> },
        running: Promise<unknown>,
      ) =>
        Promise.race([
          held.at,
          running.then(() => {
            throw new Error('never reached the held step')
          }),
        ])

      /** An open deal on a running bot, about to close. */
      const openDealBot = () => {
        const { b, rec } = closingBot(kind, {
          stored: LADDER.map((id) => row(id)),
        })
        const done = {
          closeTime: [] as string[],
          stats: [] as string[],
          alerts: [] as string[],
          stops: 0,
        }
        const doc: any = dealDoc(DEAL_ID, DCADealStatusEnum.open)
        Object.assign(doc.deal, {
          profit: { total: 0, totalUsd: 0 },
          commission: 0,
          usage: { current: { base: 0, quote: 0 }, max: { base: 0, quote: 0 } },
          initialBalances: { base: 0, quote: 0 },
          currentBalances: { base: 0, quote: 0 },
          levels: { all: 1, complete: 1 },
          settings: {},
          symbol: { symbol: SYMBOL, baseAsset: 'QQQ', quoteAsset: 'USDT' },
        })
        Object.assign(doc, {
          initialOrders: [],
          currentOrders: [],
          previousOrders: [],
        })
        b.setDeal(doc)
        b.data.status = BotStatusEnum.open
        b.data.profit = { total: 0, totalUsd: 0 }
        b.closeAfterTpFilled = false
        b.saveDeal = (d: any, upd: any) => {
          Object.assign(d.deal, upd)
          if (b.getDeal(d.deal._id)) b.setDeal(d)
          if (upd.closeTime) done.closeTime.push(d.deal._id)
        }
        b.botUpdateStats = (_: string, d: any) => done.stats.push(d.deal._id)
        b.sendDealClosedAlert = (d: any) => done.alerts.push(d._id)
        b.sendBotClosed = () => (done.stops += 1)
        b.openNewDeal = async () => undefined
        b.setRangeOrError = () => undefined
        b.settleRemainderSweeps = async () => undefined
        b.filterCoinsByVolume = async (_: string, l: string[]) => l
        b.saveProfitToDb = () => undefined
        b.precisionsMap = new Map()
        b.allowToPlaceOrders = new Map()
        b.closesRunning = new Map()
        b.closeRequested = new Set()
        b.allowedMethods = new Set()
        b.profitBaseDealMap = new Map()
        b.loadingComplete = true
        b.dealUpdateOrders = new Map()
        b.settleShortCloseCarry = () => undefined
        b.dealClosesRunning = new Set()
        b.runAfterLoadingQueue = []
        b.getExchangeInfo = async () => undefined
        b.getUserFee = async () => ({ maker: 0, taker: 0 })
        b.updateUserProfitStep = () => undefined
        b.getFeeNettedIntoProfit = async () => 0
        b.getUsdRate = async () => 1
        b.persistExecutionState = () => undefined
        b.settleClosedDealFunding = async () => undefined
        return { b, rec, done }
      }

      const recorded = (rec: any, done: any) => {
        expect(errors(rec)).to.deep.equal([])
        expect(done.closeTime).to.deep.equal([DEAL_ID])
        expect(done.stats).to.deep.equal([DEAL_ID])
        expect(done.alerts).to.deep.equal([DEAL_ID])
        expect(rec.cancels.slice().sort()).to.deep.equal(LADDER)
      }

      const byTakeProfit = (b: any) => b.closeDeal(BOT_ID, DEAL_ID, { ...TP })
      const byLiquidation = (b: any) =>
        b.closeDeal(BOT_ID, DEAL_ID, undefined, 0.05)
      const withoutOrder = (b: any) => b.closeDeal(BOT_ID, DEAL_ID)

      for (const [name, closing, step] of [
        [
          'the funding of a take profit',
          byTakeProfit,
          'settleClosedDealFunding',
        ],
        ['the remainder sale', byTakeProfit, 'sellRemainder'],
        [
          'the funding of a liquidation',
          byLiquidation,
          'settleClosedDealFunding',
        ],
        [
          'the funding of a close without an order',
          withoutOrder,
          'settleClosedDealFunding',
        ],
      ] as const) {
        const prepared = () => {
          const ctx = openDealBot()
          const { b } = ctx
          const held = holdAt(b, step)
          if (step === 'sellRemainder') {
            // More was sold than the take profit bought back.
            const { deal } = b.getDeal(DEAL_ID)
            deal.initialBalances.base = 25
            b.getExchangeInfo = async () => ({
              baseAsset: { minAmount: 1, step: 1 },
              quoteAsset: { minAmount: 0 },
            })
            const sale = b.sellRemainder
            b.sellRemainder = async () =>
              deal.status === DCADealStatusEnum.closed ? sale() : undefined
          }
          return { ...ctx, held }
        }

        it(`§1.1 a stop during ${name} leaves the close to finish`, async () => {
          const { b, rec, done, held } = prepared()
          const running = closing(b)
          await reached(held, running)
          const stopping = b.stop(CloseDCATypeEnum.leave)
          await tick()
          held.release()
          expect(await settle([running, stopping])).to.equal('done')
          recorded(rec, done)
          expect(done.stops).to.equal(1)
          expect(b.deals.size).to.equal(0)
          expect(b.dealClosesRunning.size).to.equal(0)
        })
      }

      it('§1.1 a start during the funding waits for the close', async () => {
        const { b, rec, done } = openDealBot()
        const later = async () => undefined
        const loads: number[] = []
        b.db = { updateData: later }
        b.loadData = async () => {
          loads.push(done.closeTime.length)
          throw new Error('end of the part under test')
        }
        b.onStartEnd = later
        b.serviceRestart = true
        const held = holdAt(b, 'settleClosedDealFunding')
        const running = byTakeProfit(b)
        await reached(held, running)
        const starting = b.start(true)
        await tick()
        held.release()
        expect(await settle([running, starting])).to.equal('done')
        rec.logs = rec.logs.filter((l) => !l.includes('end of the part'))
        recorded(rec, done)
        expect(loads).to.deep.equal([1])
      })

      it('§1.1 a stop while a deal is being cancelled leaves it to finish', async () => {
        const { b, rec, done } = openDealBot()
        // What its partial exits earned is booked before the close's turn.
        b.getDeal(DEAL_ID).deal.profit = { total: 1, totalUsd: 1 }
        b.cancelledTpBooking = async () => undefined
        b.profitBase = async () => false
        b.getCommDeal = async () => 0
        b.executedRows = () => []
        const held = holdAt(b, 'getUsdRate')
        const running = b.closeDealById(
          BOT_ID,
          DEAL_ID,
          CloseDCATypeEnum.cancel,
        )
        await reached(held, running)
        const stopping = b.stop(CloseDCATypeEnum.leave)
        await tick()
        held.release()
        expect(await settle([running, stopping])).to.equal('done')
        expect(errors(rec)).to.deep.equal([])
        expect(done.closeTime).to.deep.equal([DEAL_ID])
        expect(b.dealClosesRunning.size).to.equal(0)
      })

      it('§1.2 a stop that runs inside a close does not wait for one still settling', async () => {
        const { b } = openDealBot()
        const held = holdAt(b, 'settleClosedDealFunding')
        const running = byTakeProfit(b)
        await reached(held, running)
        const inside = b.stop(CloseDCATypeEnum.leave, false, false, true)
        expect(await settle([inside], 500)).to.equal('done')
        held.release()
        expect(await settle([running])).to.equal('done')
      })

      it('§1.3 a close that fails before its turn blocks no later stop', async () => {
        const { b } = openDealBot()
        b.settleClosedDealFunding = async () => {
          throw new Error('funding failed')
        }
        const failure = await byTakeProfit(b).catch((e: Error) => e.message)
        expect(failure).to.equal('funding failed')
        expect(b.dealClosesRunning.size).to.equal(0)
        expect(b.dealCloseWork.size).to.equal(0)
        const stopping = b.stop(CloseDCATypeEnum.leave)
        expect(await settle([stopping], 500)).to.equal('done')
      })
    })

    describe(`${kind}, spec 512 §2 — a close the process died in`, () => {
      const AGO = 20_000
      const matches = (doc: any, q: any) =>
        Object.entries(q).every(([k, want]: [string, any]) => {
          const have = doc[k] ?? null
          if (want && typeof want === 'object') {
            return (
              (!('$gte' in want) || have >= want.$gte) &&
              (!('$in' in want) || want.$in.includes(have)) &&
              (!('$nin' in want) || !want.$nin.includes(have)) &&
              (!('$ne' in want) || have !== want.$ne)
            )
          }
          return have === want
        })

      /** What Mongo holds of a deal whose close never got its turn. */
      const cutDeal = (over: Record<string, unknown> = {}) => ({
        _id: DEAL_ID,
        botId: BOT_ID,
        status: DCADealStatusEnum.closed,
        closeTime: null as number | null,
        updateTime: Date.now() - AGO,
        createTime: 1,
        symbol: { symbol: SYMBOL, baseAsset: 'QQQ', quoteAsset: 'USDT' },
        profit: { total: 3, totalUsd: 3 },
        lastPrice: 0.03,
        avgPrice: 0.03,
        strategy: 'SHORT',
        settings: {},
        stats: { trackTime: 0 },
        ...over,
      })

      /** A process that starts with that deal; `mongo` outlives it. */
      const startedBot = (mongo: {
        deals: any[]
        orders: any[]
        stats: any[]
      }) => {
        const { b, rec } = closingBot(kind, { stored: mongo.orders, held: [] })
        const done = {
          stats: [] as string[],
          alerts: [] as { id: string; order?: string }[],
          reopened: 0,
          booked: [] as string[],
          stops: 0,
          reconciled: 0,
          facts: [] as any[],
        }
        b.deals = new Map()
        b.dealStatusMap = new Map()
        b.dealSymbolMap = new Map()
        b.closeAfterTpFilled = false
        b.data.status = BotStatusEnum.open
        b.data.profit = { total: 3, totalUsd: 3 }
        b.profitBaseDealMap = new Map()
        b.minigridDb = {
          updateManyData: async () => ({ status: StatusEnum.ok, reason: '' }),
        }
        b.dealsDb = {
          readData: async (q: any, _f: any, _o: any, many: boolean) => {
            const found = mongo.deals.filter((d) => matches(d, q))
            return {
              status: StatusEnum.ok,
              data: {
                result: many ? found.map((d) => ({ ...d })) : found[0],
              },
            }
          },
          updateData: async (q: any, upd: any) => {
            const doc = mongo.deals.find((d) => matches(d, q))
            if (!doc) {
              return {
                status: StatusEnum.ok,
                reason: 'Data updated',
                data: null,
              }
            }
            Object.assign(doc, upd.$set ?? upd)
            return { status: StatusEnum.ok, data: { ...doc } }
          },
        }
        b.ordersDb = {
          ...b.ordersDb,
          readData: async (q: any) => ({
            status: StatusEnum.ok,
            data: {
              result: mongo.orders
                .filter((o) => matches(o, q))
                .map((o) => ({ ...o })),
            },
          }),
        }
        b.botProfitDb = {
          readData: async (q: any) => ({
            status: StatusEnum.ok,
            data: { result: mongo.stats.find((s) => matches(s, q)) ?? null },
          }),
        }
        delete b.recordDealCostFacts
        b.saveDeal = (d: any, upd: any) => {
          Object.assign(d.deal, upd)
          Object.assign(
            mongo.deals.find((m) => m._id === d.deal._id),
            upd,
          )
          if ('feesEstimated' in upd) done.facts.push(upd)
        }
        b.botUpdateStats = (_: string, d: any) => done.stats.push(d.deal._id)
        b.sendDealClosedAlert = (d: any, order: any) =>
          done.alerts.push({ id: d._id, order: order?.clientOrderId })
        b.openNewDeal = async () => (done.reopened += 1)
        b.settleRemainderSweeps = async () => undefined
        b.reconcileBotDeals = async () => (done.reconciled += 1)
        b.stop = async () => (done.stops += 1)
        for (const m of [
          'saveProfitToDb',
          'updateUserProfitStep',
          'settleClosedDealFunding',
          'settleShortCloseCarry',
        ]) {
          b[m] = () => done.booked.push(m)
        }
        b.serviceRestart = true
        b.getAggregatedSettings = async () => ({
          startCondition: 'ASAP',
          type: mongo.deals[0]?.terminal ? 'terminal' : 'regular',
        })
        b.checkInRange = async () => true
        b.getSymbolsToOpenAsapDeals = async () => []
        b.resumeComboFundsChanges = async () => undefined
        let past = false
        b.retireFinishedDealUnplacedOrders = () => {
          past = true
          throw new Error('end of the part under test')
        }
        /** The real `restoreWork`, up to the step after the closes. */
        const restore = async () => {
          await b.restoreWork().catch((e: Error) => {
            if (!e.message.startsWith('end of the part')) throw e
          })
          return past
        }
        return { b, rec, done, restore }
      }

      const world = (over: Record<string, unknown> = {}) => {
        const deal = cutDeal(over)
        return {
          deals: [deal],
          orders: [
            ...LADDER.map((id) => row(id)),
            { ...TP, updateTime: deal.updateTime },
          ],
          stats: [] as any[],
        }
      }

      for (const inSnapshot of [true, false]) {
        it(`§2.1 finishes the close once, the deal ${inSnapshot ? 'in' : 'absent from'} the Redis snapshot`, async () => {
          const mongo = world()
          const closedAt = mongo.deals[0].updateTime
          const { b, rec, done, restore } = startedBot(mongo)
          if (inSnapshot) {
            // What the load does with a held deal it finds closed.
            b.closeSweeps.set(DEAL_ID, Date.now())
          }
          expect(await restore()).to.equal(true)
          expect(errors(rec)).to.deep.equal([])
          expect(mongo.deals[0].closeTime).to.equal(closedAt)
          expect(done.stats).to.deep.equal([DEAL_ID])
          expect(done.alerts).to.deep.equal([{ id: DEAL_ID, order: 'D-TP-9' }])
          expect([...new Set(rec.cancels)].sort()).to.deep.equal(LADDER)
          expect(done.reconciled).to.equal(1)
          expect(b.deals.size).to.equal(0)
          expect(b.dealClosesRunning.size).to.equal(0)
          // §2.3 the start itself opens the next deal.
          expect(done.reopened).to.equal(0)
        })
      }

      it('§2.8 what a half filled order bought is handed on to be sold, once', async () => {
        const mongo = world()
        const { b, done, restore } = startedBot(mongo)
        const sold: string[] = []
        b.sellSweptEntryParts = async (id: string) => {
          // Before the statistics, so before a stop the close itself makes.
          expect(done.stats).to.deep.equal([])
          sold.push(id)
        }
        await restore()
        await startedBot(mongo).restore()
        expect(sold).to.deep.equal([DEAL_ID])
        expect(done.stats).to.deep.equal([DEAL_ID])
      })

      it('§2.2 books no profit, funding or user profit again', async () => {
        const mongo = world()
        const { b, done, restore } = startedBot(mongo)
        await restore()
        expect(done.stats).to.deep.equal([DEAL_ID])
        expect(done.booked).to.deep.equal([])
        expect(b.data.profit).to.deep.equal({ total: 3, totalUsd: 3 })
        expect(mongo.deals[0].profit).to.deep.equal({ total: 3, totalUsd: 3 })
      })

      it('§2.2 leaves statistics the cut close had already counted', async () => {
        const mongo = world()
        mongo.stats.push({
          botId: BOT_ID,
          time: mongo.deals[0].updateTime,
          value: 0.1,
        })
        const { done, restore } = startedBot(mongo)
        await restore()
        expect(done.stats).to.deep.equal([])
        expect(done.alerts.length).to.equal(1)
        expect(mongo.deals[0].closeTime).to.be.a('number')
      })

      it('§2.2 takes the cost facts from the stored orders', async () => {
        const mongo = world()
        const { b, done, restore } = startedBot(mongo)
        await restore()
        expect(done.facts.length).to.equal(1)
        expect(b.getOrdersByStatusAndDealId({ dealId: DEAL_ID })).to.deep.equal(
          [],
        )
      })

      it('§2.4 a second start does nothing', async () => {
        const mongo = world()
        await startedBot(mongo).restore()
        const closeTime = mongo.deals[0].closeTime
        const { done, restore } = startedBot(mongo)
        await restore()
        expect(mongo.deals[0].closeTime).to.equal(closeTime)
        expect(done.stats).to.deep.equal([])
        expect(done.alerts).to.deep.equal([])
        expect(done.reconciled).to.equal(0)
      })

      it('§2.4 a restart that finds the claim taken does nothing', async () => {
        const mongo = world()
        const { b, done, restore } = startedBot(mongo)
        b.dealsDb.updateData = async () => ({
          status: StatusEnum.ok,
          reason: 'Data updated',
          data: null,
        })
        await restore()
        expect(done.stats).to.deep.equal([])
        expect(done.alerts).to.deep.equal([])
      })

      for (const [name, over] of [
        ['an old deal', { updateTime: Date.now() - 3 * 3_600_000 }],
        ['a deal merged into another', { child: true }],
        ['a deal that has its close time', { closeTime: 5 }],
        ['a cancelled deal', { status: DCADealStatusEnum.canceled }],
      ] as const) {
        it(`§2.5 leaves ${name} alone`, async () => {
          const mongo = world(over)
          const before = { ...mongo.deals[0] }
          const { rec, done, restore } = startedBot(mongo)
          await restore()
          expect(mongo.deals[0]).to.deep.equal(before)
          expect(done.stats).to.deep.equal([])
          expect(done.alerts).to.deep.equal([])
          expect(rec.cancels).to.deep.equal([])
        })
      }

      it('§2.5 leaves a close this process is still running alone', async () => {
        const mongo = world()
        const { b, done, restore } = startedBot(mongo)
        b.dealClosesRunning = new Set([{ dealId: DEAL_ID, cleared: false }])
        await restore()
        expect(mongo.deals[0].closeTime).to.equal(null)
        expect(done.alerts).to.deep.equal([])
      })

      it('§2.6 a deal that cannot be finished does not stop the start', async () => {
        const mongo = world()
        const { b, rec, restore } = startedBot(mongo)
        b.updateBotDeals = async () => {
          throw new Error('no counter')
        }
        expect(await restore()).to.equal(true)
        expect(rec.logs.join('\n')).to.include('no counter')
      })

      it('§2.6 a failed read does not stop the start', async () => {
        const mongo = world()
        const { b, done, restore } = startedBot(mongo)
        b.dealsDb.readData = async () => ({
          status: StatusEnum.notok,
          reason: 'db down',
          data: null,
        })
        expect(await restore()).to.equal(true)
        expect(done.alerts).to.deep.equal([])
      })

      if (kind === 'dca') {
        it('§2.7 a terminal bot whose only deal it was is stopped', async () => {
          const mongo = world({ terminal: true })
          const { done, restore } = startedBot(mongo)
          expect(await restore()).to.equal(false)
          expect(done.stops).to.equal(1)
          expect(done.alerts.length).to.equal(1)
        })
      }
    })
  }
})
