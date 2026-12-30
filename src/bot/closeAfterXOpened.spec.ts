process.env.NODE_ENV = 'testing'

/**
 * "Stop after X deals opened" stops the bot, live and when it is loaded with
 * the limit already reached.
 *
 * Spec: `specs/527.stop-after-x-opened-deals-never-stops.md`.
 *
 * No network / DB needed. Drives the real `checkAllowedMethods`,
 * `checkOpenedDeals`, `stop`, `start` and `restoreWork` of the DCA and Combo
 * helpers built over the real MainBot. `allowedMethods` is never set by hand:
 * that is how the inverted gate went unnoticed.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { InFlightWork } from './inFlightWork'
import MainBot from './main'
import { DealStats } from './worker/statsService'
import {
  BotStatusEnum,
  BotType,
  DCADealStatusEnum,
  ExchangeEnum,
  StartConditionEnum,
  StatusEnum,
} from '../../types'

const LOG = 'Close deal after X opened trigger'
const tick = () => new Promise((r) => setImmediate(r))

let seq = 0
const nextBotId = () => `eeeeeeeeeeeeeeeeeeee${String(++seq).padStart(4, '0')}`

type Opts = {
  /** Deals the database counts as opened. */
  opened?: number
  settings?: Record<string, unknown>
  start?: string[]
  open?: string[]
  /** Deals whose base order is stored as filled. */
  filled?: string[]
}

const dealOf = (id: string, symbol: string, status: DCADealStatusEnum) =>
  ({
    deal: {
      _id: id,
      status,
      symbol: { symbol, baseAsset: symbol.split('USDT')[0], quoteAsset: 'USDT' },
      settings: {},
      profit: { total: 0, totalUsd: 0 },
      levels: { complete: 0, all: 3 },
      lastPrice: 1,
      avgPrice: 1,
      createTime: 1,
      updateTime: 1,
      strategy: 'LONG',
    },
    closeBySl: false,
    closeByTp: false,
    currentOrders: [],
    previousOrders: [],
    initialOrders: [],
  }) as any

describe('spec 527 — stop after X opened deals', function () {
  this.timeout(60000)
  let DCA: any
  let Combo: any

  before(function () {
    // ts-node compiles both mixins.
    this.timeout(300000)
    const load = createRequire(__filename)
    DCA = load('./dcaHelper').default(MainBot)
    Combo = load('./comboHelper').default(DCA)
    ;(DealStats as any).instance = { removeStats: async () => undefined }
  })

  function make(combo: boolean, o: Opts = {}) {
    const { opened = 0, settings = {}, start = [], open = [], filled = [] } = o
    const rec = {
      statusWrites: [] as string[],
      logs: [] as string[],
      seen: [] as string[],
      ends: [] as string[],
      started: [] as string[],
      placed: [] as string[],
      queued: [] as string[],
      count: opened,
    }
    const symbols = [...start, ...open].map((_, i) => `P${i}USDT`)
    const all: any = {
      useBotController: true,
      useCloseAfterXopen: true,
      closeAfterXopen: '1',
      startCondition: StartConditionEnum.asap,
      type: 'regular',
      pair: symbols.length ? symbols : ['P0USDT'],
      indicators: [],
      indicatorGroups: [],
      ...settings,
    }
    const b: any = Object.create((combo ? Combo : DCA).prototype)
    b.botId = nextBotId()
    b.userId = 'u'
    b.combo = combo
    b.botType = combo ? BotType.combo : BotType.dca
    b.allowedMethods = new Set()
    b.data = {
      _id: b.botId,
      status: BotStatusEnum.open,
      haveStarted: true,
      exchange: ExchangeEnum.binanceUsdm,
      paperContext: false,
      settings: all,
      profit: { total: 0, totalUsd: 0 },
      workingShift: [{ start: 1 }],
      dealsReduceForBot: [],
      currentBalances: { base: {}, quote: {} },
      initialBalances: { base: {}, quote: {} },
      assets: {
        used: { base: {}, quote: {} },
        required: { base: {}, quote: {} },
      },
      lastPrice: {},
      lastUsdRate: {},
      symbol: {},
    }
    for (const k of [
      'deals',
      'dealStatusMap',
      'dealSymbolMap',
      'dealTimersMap',
      'startTimeoutTime',
      'openNewDealTimer',
      'closeDealTimer',
      'pendingClose',
      'indicators',
      'minigrids',
      'minigridDealMap',
    ]) {
      b[k] = new Map()
    }
    for (const k of [
      'processedFilled',
      'feeProcessed',
      'partiallyFilledFilledSet',
      'pairs',
      'pairsNotFound',
    ]) {
      b[k] = new Set()
    }
    b.indicatorConfigIdMap = new Map()
    b.stopsInFlight = 0
    b.dealStartWork = new InFlightWork()
    b.closeAfterTpFilled = false
    b.loadingComplete = true

    // ── venue, database, Redis and bookkeeping ──
    const noop = () => undefined
    const anoop = async () => undefined
    for (const k of [
      'endMethod',
      'handleDebug',
      'emit',
      'scheduleDcaIndicatorSync',
      'setDealToRedis',
      'removeDealFromStopLossMethods',
      'clearTrailingRetryTimer',
      'recordDealCostFacts',
      'botUpdateStats',
      'resetAssets',
      'updateUsage',
      'removeOrdersByDeal',
      'updateDealLastTime',
      'updateDealLastPrices',
      'closeUserStream',
      'clearClassProperties',
      'setStatsTimer',
      'startTimeBasedTrigger',
      'calculateBotBalances',
      'updateDealBalances',
      'resumeBaseEntryRemainder',
      'republishStoredHeldOrders',
      'onStartLoaded',
      'setOrder',
    ]) {
      b[k] = noop
    }
    for (const k of [
      'updateBotDeals',
      'checkDealsAllowedMethods',
      'noteCloseSweep',
      'finishCloseSweep',
      'cancelAllOrder',
      'afterDealClose',
      'reportUserRefusal',
      'reportUnactionedClose',
      'unsubscribeFromExchangeInfo',
      'unsubscribeFromUserFee',
      'unsubscribeFromUser',
      'unsubscribeFromLastUsdData',
      'unsubscribeFromLastStreamData',
      'afterBotStop',
      'setClassProperties',
      'loadOrders',
      'checkSettingsPairs',
      'warnOpposingSpotBots',
      'resumeExecutionState',
      'resumeCloseSweeps',
      'resumeComboFundsChanges',
      'retireFinishedDealUnplacedOrders',
      'checkOrders',
      'checkOrdersAfterReconnect',
      'clearAllOrderQuarantine',
      'setCloseByTimer',
      'resumeTrailingCloseRetry',
      'restoreSettledBaseEntryAverage',
      'checkPlaceOrders',
      'placeOrders',
      'startIndicatorInit',
      'calculateUsage',
      'calculateBotUsage',
      'restoreTrailState',
      'fillExchangeInfo',
      'getUserFees',
      'setPriorityByAsset',
    ]) {
      b[k] = anoop
    }
    b.startMethod = () => '1'
    b.shouldProceed = () => true
    b.handleLog = (m: string) => rec.logs.push(m)
    b.handleWarn = (m: string) => rec.logs.push(m)
    b.handleErrors = (m: string) => rec.logs.push(`ERROR ${m}`)
    b.trimWorkingShift = (w: unknown) => w
    b.getWorkingTimeNumber = () => 0
    b.sendBotClosed = () => rec.seen.push('botClosed')
    b.retireStrandedStartDeal = async () => false
    b.finishInterruptedCloses = async () => false
    b.loadData = async () => false
    b.confirmPairMissing = async () => false
    b.confirmUserFeeMissing = async () => false
    b.getExchangeInfo = async () => ({ maxOrders: 100 })
    b.getUserFee = async () => ({ maker: 0, taker: 0 })
    b.getActiveOrders = async () => 0
    b.getOrdersByStatusAndDealId = () => []
    b.getOrderFromMap = () => undefined
    b.onStartEnd = async (_c: unknown, r: string) => rec.ends.push(r)
    b.startConsumerHeartbeat = () => rec.seen.push('heartbeat')
    b.stopConsumerHeartbeat = () => rec.seen.push('heartbeatStopped')
    b.startPriceTimer = () => rec.seen.push('priceTimer')
    b.runAfterLoading = async () => {
      rec.seen.push('runAfterLoading')
      rec.queued.push(b.data.status)
    }
    b.db = { updateData: anoop }
    b.updateData = async (d: any) => {
      if (d?.status) rec.statusWrites.push(d.status)
    }
    b.saveDeal = (d: any, upd: any) => {
      Object.assign(d.deal, upd)
      if (b.getDeal(d.deal._id)) b.setDeal(d, false)
    }
    b.getAggregatedSettings = async () => all
    b.dealsDb = {
      countData: async () => {
        await tick()
        return { status: StatusEnum.ok, data: { result: rec.count } }
      },
      readData: async () => ({ status: StatusEnum.ok, data: { result: null } }),
    }
    const entry = (dealId: string) => ({
      _id: `BO-${dealId}`,
      clientOrderId: `BO-${dealId}`,
      orderId: '1',
      dealId,
      symbol: 'P0USDT',
      typeOrder: 'dealStart',
      status: 'FILLED',
      executedQty: '1',
      origQty: '1',
      price: '1',
    })
    b.ordersDb = {
      readData: async (q: any, _f?: any, _o?: any, isArray?: boolean) => {
        const rows = filled
          .map(entry)
          .filter(
            (r) =>
              (q.dealId === undefined || q.dealId === r.dealId) &&
              (q.clientOrderId === undefined ||
                q.clientOrderId === r.clientOrderId) &&
              (q._id === undefined || q._id === r._id),
          )
        return {
          status: StatusEnum.ok,
          data: { result: isArray ? rows : rows[0] },
        }
      },
    }
    b.botEventDb = { createData: anoop }

    // ── what puts money on the venue ──
    b.getSymbolsToOpenAsapDeals = async () => all.pair
    b.openNewDeal = async (_b: string, s: string) => rec.placed.push(`new ${s}`)
    b.openStartAsapDeals = async (s: string[]) =>
      s.forEach((x) => rec.placed.push(`new ${x}`))
    b.placeBaseOrder = async (_b: string, _s: string, id: string) =>
      rec.placed.push(`base ${id}`)
    // The entry filled: the deal opens, is stored, and the limit is checked.
    b.startDeal = async (order: any) => {
      rec.started.push(order.dealId)
      const d = b.getDeal(order.dealId)
      d.deal.status = DCADealStatusEnum.open
      b.setDeal(d, false)
      rec.count++
      await b.checkOpenedDeals()
    }

    start.forEach((id, i) =>
      b.setDeal(dealOf(id, symbols[i], DCADealStatusEnum.start), false),
    )
    open.forEach((id, i) =>
      b.setDeal(
        dealOf(id, symbols[start.length + i], DCADealStatusEnum.open),
        false,
      ),
    )
    return { b, rec }
  }

  const ids = (b: any) => b.getOpenDeals(false).map((d: any) => d.deal._id)
  const stops = (rec: any) =>
    rec.logs.filter((l: string) => l.startsWith(LOG)).length

  for (const combo of [false, true]) {
    describe(combo ? 'Combo' : 'DCA', () => {
      const bot = (o?: Opts) => make(combo, o)
      const restart = (b: any) => b.start(true, undefined, BotStatusEnum.open)

      it('§1.1.1 stops with "leave" at the limit and keeps the open deal', async () => {
        const { b, rec } = bot({ opened: 1, open: ['o1'] })
        const types: unknown[] = []
        const stop = b.stop
        b.stop = function (...a: any[]) {
          types.push(a[0])
          return stop.apply(this, a)
        }
        await b.checkAllowedMethods()
        await b.checkOpenedDeals()
        expect(types).to.deep.equal(['leave'])
        expect(b.data.status).to.equal(BotStatusEnum.closed)
        expect(rec.statusWrites).to.deep.equal([BotStatusEnum.closed])
        expect(ids(b)).to.deep.equal(['o1'])
      })

      it('§1.1.2 keeps running below the limit', async () => {
        const { b, rec } = bot({
          opened: 1,
          open: ['o1'],
          settings: { closeAfterXopen: '2' },
        })
        await b.checkAllowedMethods()
        expect(b.allowedMethods.has('checkOpenedDeals')).to.equal(true)
        await b.checkOpenedDeals()
        expect(b.data.status).to.equal(BotStatusEnum.open)
        expect(rec.statusWrites).to.deep.equal([])
      })

      for (const [name, settings] of [
        ['controller off', { useBotController: false }],
        ['limit off', { useCloseAfterXopen: false }],
        ['limit empty', { closeAfterXopen: '' }],
        ['limit missing', { closeAfterXopen: undefined }],
        ['limit not a number', { closeAfterXopen: 'abc' }],
        ['limit zero', { closeAfterXopen: '0' }],
        ['limit negative', { closeAfterXopen: '-1' }],
      ] as [string, Record<string, unknown>][]) {
        it(`§1.1.3 does nothing: ${name}`, async () => {
          const { b } = bot({ opened: 9, open: ['o1'], settings })
          await b.checkAllowedMethods()
          await b.checkOpenedDeals()
          expect(b.data.status).to.equal(BotStatusEnum.open)
        })
      }

      it('§1.1.4 two overlapping checks start one stop', async () => {
        const { b, rec } = bot({ opened: 1, start: ['s1'], open: ['o1'] })
        await b.checkAllowedMethods()
        await Promise.all([b.checkOpenedDeals(), b.checkOpenedDeals()])
        expect(stops(rec)).to.equal(1)
        expect(rec.statusWrites).to.deep.equal([BotStatusEnum.closed])
        expect(ids(b)).to.deep.equal(['o1'])
      })

      it('§1.2.1 a service restart at the limit stops and opens nothing', async () => {
        const { b, rec } = bot({ opened: 1 })
        await restart(b)
        expect(rec.logs.filter((l) => l.startsWith('ERROR'))).to.deep.equal([])
        expect(b.data.status).to.equal(BotStatusEnum.closed)
        expect(rec.placed).to.deep.equal([])
        // Queued signals and the timers belong to a running bot.
        expect(rec.seen).to.not.include('runAfterLoading')
        expect(rec.seen).to.not.include('heartbeat')
        expect(rec.seen).to.not.include('priceTimer')
        expect(rec.ends).to.deep.equal(['notStarted'])
        expect(b.loadingComplete).to.equal(false)
      })

      it('§1.2.1 a user start at the limit stops and opens nothing', async () => {
        const { b, rec } = bot({ opened: 1 })
        await b.start()
        await tick()
        expect(b.data.status).to.equal(BotStatusEnum.closed)
        expect(rec.placed).to.deep.equal([])
      })

      it('§1.1.2 a service restart below the limit runs and opens', async () => {
        const { b, rec } = bot({ settings: { closeAfterXopen: '2' } })
        await restart(b)
        expect(rec.logs.filter((l) => l.startsWith('ERROR'))).to.deep.equal([])
        expect(b.data.status).to.equal(BotStatusEnum.open)
        expect(rec.placed).to.deep.equal(['new P0USDT'])
        expect(rec.ends).to.deep.equal(['started'])
      })

      it('§1.2.2 a restart at the limit keeps managing the open deals', async () => {
        const { b, rec } = bot({ opened: 1, open: ['o1'] })
        await restart(b)
        expect(b.data.status).to.equal(BotStatusEnum.closed)
        // Stopped before a queued signal could run.
        expect(rec.queued).to.deep.equal([BotStatusEnum.closed])
        expect(ids(b)).to.deep.equal(['o1'])
        expect(rec.placed.filter((p) => p.startsWith('new'))).to.deep.equal([])
        expect(rec.seen).to.include('priceTimer')
        expect(rec.ends).to.deep.equal(['started'])
      })

      it('§1.2.3 a filled entry found by the restart is kept, then the bot stops', async () => {
        const { b, rec } = bot({ opened: 1, start: ['s1'], filled: ['s1'] })
        await restart(b)
        expect(rec.started).to.deep.equal(['s1'])
        expect(ids(b)).to.deep.equal(['s1'])
        expect(b.data.status).to.equal(BotStatusEnum.closed)
        expect(rec.placed).to.deep.equal([])
        expect(stops(rec)).to.equal(1)
      })

      it('§1.2.3 the entry that reaches the limit does not cancel a filled one after it', async () => {
        const { b, rec } = bot({ start: ['s1', 's2'], filled: ['s1', 's2'] })
        await restart(b)
        expect(rec.started).to.deep.equal(['s1', 's2'])
        expect(ids(b)).to.deep.equal(['s1', 's2'])
        expect(b.data.status).to.equal(BotStatusEnum.closed)
      })

      it('§1.2.3 an entry that was never sent is cancelled at the limit', async () => {
        const { b, rec } = bot({ opened: 1, start: ['s1'] })
        await restart(b)
        expect(rec.placed).to.deep.equal([])
        expect(ids(b)).to.deep.equal([])
        expect(b.data.status).to.equal(BotStatusEnum.closed)
        expect(rec.seen).to.include('heartbeatStopped')
        expect(rec.seen).to.not.include('priceTimer')
        expect(rec.ends).to.deep.equal(['notStarted'])
      })

      it('§1.2.3 below the limit an entry that was never sent is sent again', async () => {
        const { b, rec } = bot({
          start: ['s1'],
          settings: { closeAfterXopen: '2' },
        })
        await restart(b)
        expect(rec.placed).to.include('base s1')
        expect(b.data.status).to.equal(BotStatusEnum.open)
      })

      it('§1.2.3 a restore that ends early still applies the limit', async () => {
        const { b, rec } = bot({ opened: 1, start: ['s1'] })
        b.finishInterruptedCloses = async () => true
        await restart(b)
        expect(b.data.status).to.equal(BotStatusEnum.closed)
        expect(rec.placed).to.deep.equal([])
        await b.checkAllowedMethods()
      })
    })
  }
})
