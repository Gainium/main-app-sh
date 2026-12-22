process.env.NODE_ENV = 'testing'

/**
 * Spec 298 §5 — the automatic take-profit sells of a long spot deal whose
 * coins are not in the account, each driven from its own trigger: the refused
 * market close, the trailing take profit, the indicator-PnL close, a
 * multi-target take profit sent at market, the zero-balance close, and the
 * resting take profit.
 *
 * Real dcaHelper over the real MainBot: `closeDealById`, `handleOrderErrors`
 * and the shortfall check all run. Only the venue, Redis, the DB and the sinks
 * are stubbed. Synthetic ids: this file is public.
 */
import { describe, it, before, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import MainBot from '../main'
import RedisClient from '../../db/redis'
import { MathHelper } from '../../utils/math'
import { FundingLock, MemoryFundingLockStore } from '../fundingLock'
import {
  BotStatusEnum,
  CloseDCATypeEnum,
  DCACloseTriggerEnum,
  DCADealStatusEnum,
  ExchangeEnum,
  OrderSideEnum,
  StatusEnum,
  TrailingModeEnum,
  TypeOrderEnum,
} from '../../../types'

const CREATE = Date.UTC(2026, 10, 20)
const BOT = 'b298'
const DEAL = 'd1'
const REFUSAL = 'Account has insufficient balance for requested action.'

/** In-memory stand-in for a RetryBackoff. */
const store = () => {
  const m = new Map<string, { attempt: number; until: number }>()
  return {
    m,
    async record(parts: string[], reason: string) {
      const k = parts.join(':')
      const attempt = (m.get(k)?.attempt ?? 0) + 1
      const s = { attempt, until: Date.now() + 300000 }
      m.set(k, s)
      return { ...s, reason, interval: 300000 }
    },
    async check(parts: string[]) {
      const s = m.get(parts.join(':'))
      return s && s.until > Date.now()
        ? { suppressed: true, attempt: s.attempt }
        : { suppressed: false, attempt: 0 }
    },
    async peek(parts: string[]) {
      return m.get(parts.join(':')) ?? null
    },
    async clear(parts: string[]) {
      m.delete(parts.join(':'))
    },
  }
}

const redis = new Map<string, string>()
let previousGetInstance: any

/** Let the detached checks and closes settle. */
const settle = async () => {
  await new Promise((r) => setTimeout(r, 350))
}

type Opts = {
  /** Free base in the account. */
  free: number
  /** What the deal still has to sell. */
  remaining?: number
  fills?: any[]
  short?: boolean
  futures?: boolean
  settings?: Record<string, unknown>
  deal?: Record<string, unknown>
  currentOrders?: any[]
}

let DCA: any

const build = (o: Opts) => {
  const rec = {
    /** Orders that reached the venue. */
    sent: [] as any[],
    settled: [] as any[],
    /** `closeDeal`: booked closed without an order. */
    bookedClosed: 0,
    events: [] as any[],
    errors: [] as any[],
    logs: [] as string[],
    closes: [] as any[][],
    resting: 0,
  }
  const b: any = Object.create(DCA.prototype)
  Object.assign(b, {
    math: new MathHelper(),
    botId: BOT,
    userId: 'u298',
    botType: 'dca',
    combo: false,
    hedge: false,
    isLong: !o.short,
    loadingComplete: true,
    slippageRetry: 0,
    deals: new Map(),
    dealStatusMap: new Map(),
    dealTimersMap: new Map(),
    allowToPlaceOrders: new Map(),
    tokenRatioHolds: new Map(),
    orders: new Map(),
    closesRunning: new Map(),
    dealsForStopLoss: new Map(),
    dealsForTPLevelCheck: new Map(),
    dealsForIndicatorUnpnl: new Map(),
    processedFilled: new Map(),
    dealsForTrailing: new Map(),
    dealsForStopLossCombo: new Map(),
    fundsTriggerWatch: new Map(),
    dealsDCALevelCheck: new Map(),
    dealsDCAByMarket: new Map(),
    dealUpdateOrders: new Map(),
    dealsForMoveSl: new Map(),
    shortCloseBelowMinimum: new Map(),
    shortCloseCarryInOrder: new Map(),
    limitRemainderSweeps: new Map(),
    remainderSweeps: new Map(),
    closeDealTimer: new Map(),
    closeSweeps: new Map(),
    closeSweepsInFlight: new Set(),
    closingByTpLogged: new Set(),
    pendingClose: new Set(),
    pendingOrdersList: new Map(),
    positionReprobes: new Map(),
    trailingRetryTimers: new Map(),
    trailingGuardReported: new Map(),
    highestLow: new Map(),
    lowestHigh: new Map(),
    allowedMethods: new Set([
      'checkTPLevel',
      'checkIndicatorUnpnl',
      'checkDealsStopLoss',
    ]),
    data: {
      _id: BOT,
      status: BotStatusEnum.open,
      exchange: ExchangeEnum.binance,
      exchangeUUID: 'ex1',
      paperContext: false,
      flags: [],
      settings: {
        type: 'regular',
        pair: ['DOTUSDT'],
        indicators: [],
        indicatorGroups: [],
        futures: !!o.futures,
        ...o.settings,
      },
    },
  })
  const deal: any = {
    _id: DEAL,
    botId: BOT,
    status: DCADealStatusEnum.open,
    symbol: { symbol: 'DOTUSDT', baseAsset: 'DOT', quoteAsset: 'USDT' },
    size: o.remaining ?? 44.35,
    avgPrice: 4,
    initialPrice: 4,
    lastPrice: 5,
    createTime: CREATE,
    tpHistory: [],
    reduceFunds: [],
    settings: {},
    flags: [],
    tpSlTargetFilled: [],
    levels: { complete: 1, all: 1 },
    ...o.deal,
  }
  const full: any = {
    deal,
    initialOrders: [],
    currentOrders: o.currentOrders ?? [],
    previousOrders: [],
    closeBySl: false,
    notCheckSl: false,
  }
  b.deals.set(DEAL, full)
  b.getDeal = (id: string) => (id === DEAL ? full : undefined)
  b.getOpenDeals = () => [full]

  // Venue.
  const ed = {
    pair: 'DOTUSDT',
    priceAssetPrecision: 4,
    baseAsset: { name: 'DOT', minAmount: 0.01, step: 0.01 },
    quoteAsset: { name: 'USDT', minAmount: 1 },
  }
  b.exchange = {
    getAccountFills: async () => ({
      status: StatusEnum.ok,
      data: o.fills ?? [],
    }),
  }
  b.getExchangeInfo = async () => ed
  b.getBalancesFromExchange = async () => ({
    status: StatusEnum.ok,
    data: [{ asset: 'DOT', free: o.free, locked: 0 }],
  })
  b.checkAssets = async () => new Map([['DOT', { free: o.free, locked: 0 }]])
  b.sendGridToExchange = async (order: any) => {
    rec.sent.push(order)
    return o.free < (o.remaining ?? 44.35)
      ? REFUSAL
      : { ...order, clientOrderId: order.newClientOrderId, status: 'NEW' }
  }
  b.sendOrderToExchange = async (order: any) => b.sendGridToExchange(order)
  b.convertGridToOrder = (g: any, opt: any) => ({
    clientOrderId: g.newClientOrderId,
    dealId: opt.dealId,
    symbol: 'DOTUSDT',
    side: g.side,
    typeOrder: g.type,
    origQty: `${g.qty}`,
    price: `${g.price}`,
    type: 'MARKET',
  })
  b.getUserFee = async () => ({ maker: 0.001, taker: 0.001 })
  b.getLastStreamData = () => ({ price: 5 })

  // Sizing and order book.
  b.dealOwnBasePosition = () => o.remaining ?? 44.35
  b.prepareTpOrder = async () => ({
    qty: o.remaining ?? 44.35,
    price: 5,
    side: o.short ? OrderSideEnum.buy : OrderSideEnum.sell,
    type: TypeOrderEnum.dealTP,
    newClientOrderId: 'D-TP-1',
  })
  b.getTPOrder = async () => []
  b.getOrdersByStatusAndDealId = () => []
  b.cancelAllOrder = async () => undefined
  b.restingTakeProfits = () => []
  b.hasHeldTakeProfit = () => false
  b.getPendingReduceFunds = () => ({ base: 0, quote: 0 })
  b.currentDealFeeIsThirdAssetOnly = () => false
  b.baseAssetPrecision = async () => 2
  b.getAggregatedSettings = async () => ({ ...b.data.settings })
  b.placeOrdersHoldingDealLock = async () => undefined
  b.placeOrders = async () => undefined
  b.rebuildDealOrders = async () => undefined
  b.rearmMissingTp = async () => undefined
  b.holdForTokenRatioChange = async () => false
  b.clearNotEnoughBalanceForClose = async () => undefined
  b.maybeStartSplitClose = async () => false
  b.setDealForStopLoss = async () => {
    b.dealsForStopLoss.set(DEAL, {})
  }

  // Shortfall stores and sinks.
  const stores = { readings: store(), held: store() }
  b.spotShortfallStores = () => stores
  b.armSpotShortfallRecheck = () => undefined
  b.armPositionReprobe = () => undefined
  const rows = new Map<string, any>()
  b.dealsDb = {
    readData: async () => ({ status: StatusEnum.ok, data: { result: [] } }),
    updateData: async (f: any, u: any) => {
      rows.set(f._id, u)
      return { status: StatusEnum.ok }
    },
  }
  b.settleExternallyClosedDeal = async (id: string, ev: any) => {
    rec.settled.push({ id, ev })
    deal.status = DCADealStatusEnum.closed
  }
  b.closeDeal = async () => {
    rec.bookedClosed++
    deal.status = DCADealStatusEnum.closed
  }
  b.botEventDb = {
    createData: async (e: any) => {
      rec.events.push(e)
      return { status: StatusEnum.notok }
    },
  }
  b.updateNotEnoughBalanceErrors = () => undefined
  b.markGridOrderStuck = () => undefined
  b.markDealOrderBlocked = async () => undefined
  b.getAssetBalanceAndRequiredByOrder = async () => ({
    asset: 'DOT',
    balance: { free: o.free, locked: 0 },
    required: o.remaining ?? 44.35,
  })
  b.spendableForNotEnoughBalance = async (_a: string, f: number) => f
  b.processError = async (...a: any[]) => {
    rec.errors.push(a)
  }
  b.handleErrors = async (...a: any[]) => {
    rec.errors.push(a)
  }
  b.getErrorSubType = () => 'Not enough balance'
  b.saveDeal = () => undefined
  b.setDeal = () => undefined
  b.emit = () => undefined
  b.updateData = () => undefined
  b.clearDealTimer = async () => undefined
  b.shouldProceed = () => true
  b.startMethod = () => 'm'
  b.endMethod = () => undefined
  b.handleLog = (m: string) => {
    rec.logs.push(m)
  }
  b.handleWarn = (m: string) => {
    rec.logs.push(m)
  }
  b.handleDebug = () => undefined

  const close = (
    trigger: DCACloseTriggerEnum | undefined,
    { sl = false } = {},
  ) =>
    b.closeDealById(
      BOT,
      DEAL,
      CloseDCATypeEnum.closeByMarket,
      false,
      false,
      false,
      false,
      undefined,
      undefined,
      sl,
      trigger,
    )
  /** Hold the deal the way two agreeing readings do. */
  const hold = async () => {
    await b.checkSpotBaseShortfall(DEAL, 'refusal')
    for (const s of stores.readings.m.values()) s.until = 0
    expect(await b.checkSpotBaseShortfall(DEAL, 'recheck')).to.equal('held')
  }
  return { b, rec, stores, full, deal, close, hold }
}

const outsideSell = (quantity: number, price: number) => ({
  symbol: 'DOTUSDT',
  side: 'SELL',
  timestamp: CREATE + 60000,
  quantity: `${quantity}`,
  price: `${price}`,
  clientOrderId: '',
})

const warnings = (rec: any) =>
  rec.events.filter((e: any) => e.event === 'Deal' && e.type === 'warning')

describe('spec 298 §5 — automatic take-profit sells with the coins gone', () => {
  before(function () {
    this.timeout(240000)
    DCA = createRequire(__filename)('../dcaHelper').default(MainBot)
  })
  beforeEach(() => {
    FundingLock.getInstance().setStore(new MemoryFundingLockStore())
    redis.clear()
    previousGetInstance = (RedisClient as any).getInstance
    ;(RedisClient as any).getInstance = async () => ({
      get: async (k: string) => redis.get(k) ?? null,
      set: async (k: string, v: string) => {
        redis.set(k, v)
      },
      del: async (k: string) => {
        redis.delete(k)
      },
    })
  })
  afterEach(() => {
    FundingLock.getInstance().setStore(null)
    ;(RedisClient as any).getInstance = previousGetInstance
  })

  describe('§5.1 a refused market close', () => {
    it('no coins, outside sales cover them: closed at their price', async () => {
      const { rec, close } = build({ free: 0, fills: [outsideSell(44.35, 6)] })
      await close(DCACloseTriggerEnum.tp)
      await settle()
      expect(rec.sent).to.have.length(1)
      expect(rec.settled).to.have.length(1)
      expect(rec.settled[0].ev.price).to.be.closeTo(6, 1e-9)
      expect(rec.bookedClosed).to.equal(0)
    })

    for (const free of [0, 10]) {
      it(`account holds ${free} and no outside sales: held, warned once, no more automatic sells`, async () => {
        const { rec, stores, close } = build({ free })
        await close(DCACloseTriggerEnum.tp)
        await settle()
        for (const s of stores.readings.m.values()) s.until = 0
        await close(DCACloseTriggerEnum.tp)
        await settle()
        expect(rec.sent).to.have.length(2)
        expect(stores.held.m.size).to.equal(1)
        expect(warnings(rec).map((e: any) => e.deal)).to.deep.equal([DEAL])
        await close(DCACloseTriggerEnum.tp)
        await close(DCACloseTriggerEnum.tp)
        await settle()
        expect(rec.sent).to.have.length(2)
        expect(warnings(rec)).to.have.length(1)
        expect(rec.settled).to.have.length(0)
        expect(rec.bookedClosed).to.equal(0)
      })
    }

    it('the refusal event names the deal', async () => {
      const { rec, close } = build({ free: 0 })
      await close(DCACloseTriggerEnum.tp)
      await settle()
      const refusals = rec.events.filter((e) => e.event === 'Order error')
      expect(refusals.map((e) => e.deal)).to.deep.equal([DEAL])
    })

    it('a stop loss and a manual close of a held deal still go out', async () => {
      const { rec, close, hold } = build({ free: 0 })
      await hold()
      await close(DCACloseTriggerEnum.sl, { sl: true })
      await close(DCACloseTriggerEnum.manual)
      await settle()
      expect(rec.sent).to.have.length(2)
    })

    it('coins in the account: closes as before, with no check', async () => {
      const { rec, stores, close } = build({ free: 44.35 })
      await close(DCACloseTriggerEnum.tp)
      await settle()
      expect(rec.sent).to.have.length(1)
      expect(stores.readings.m.size + stores.held.m.size).to.equal(0)
    })

    for (const kind of ['short', 'futures'] as const) {
      it(`a ${kind} deal's refusal is reported as before, with no check`, async () => {
        const { rec, stores, close } = build({ free: 0, [kind]: true })
        await close(DCACloseTriggerEnum.tp)
        await settle()
        expect(stores.readings.m.size + stores.held.m.size).to.equal(0)
        const refusals = rec.events.filter((e) => e.event === 'Order error')
        expect(refusals.map((e) => e.deal)).to.deep.equal([undefined])
      })
    }
  })

  describe('§5.2 a trailing take profit', () => {
    const trailing = (free: number, mode: TrailingModeEnum) =>
      build({
        free,
        deal: { trailingMode: mode, trailingLevel: 5, bestPrice: 6 },
      })
    const fire = async (b: any) => {
      b.triggerStopLoss(DEAL, true, true, false, DCACloseTriggerEnum.trailing)
      await settle()
    }

    it('held: not sent, trail disarmed, stop loss still watched', async () => {
      const { b, rec, full, hold } = trailing(0, TrailingModeEnum.ttp)
      await hold()
      await fire(b)
      expect(rec.sent).to.have.length(0)
      expect(full.closeBySl).to.equal(false)
      expect(full.notCheckSl).to.equal(false)
      expect(full.deal.trailingMode).to.equal(undefined)
      expect(b.dealsForStopLoss.has(DEAL)).to.equal(true)
      expect(warnings(rec)).to.have.length(1)
    })

    it('a trailing stop loss of a held deal still goes out', async () => {
      const { b, rec, hold } = trailing(0, TrailingModeEnum.tsl)
      await hold()
      await fire(b)
      expect(rec.sent).to.have.length(1)
    })

    it('not held: the trailing take profit goes out as before', async () => {
      const { b, rec } = trailing(44.35, TrailingModeEnum.ttp)
      await fire(b)
      expect(rec.sent).to.have.length(1)
    })
  })

  describe('§5.3 an indicator-PnL close', () => {
    /** Take profit above `max`, stop loss below `min`, unless told otherwise. */
    const pnl = (
      o: { free: number; min?: number; max?: number },
      found: Record<string, unknown> = {},
    ) => {
      const r = build({ free: o.free })
      r.b.dealsForIndicatorUnpnl.set(DEAL, {
        min: o.min ?? -Infinity,
        max: o.max ?? 4.5,
      })
      r.b.getIndicatorUnpnlValues = () => ({
        foundInTp: { unpnlValue: 1 },
        tpConditionGt: true,
        foundInSl: undefined,
        slConditionGt: false,
        ...found,
      })
      const tick = async () => {
        await r.b.checkDealsIndicatorUnpnl(BOT, 'DOTUSDT')
        await settle()
      }
      return { ...r, tick }
    }

    it('held, take-profit side: not sent, and the deal stays watched', async () => {
      const { rec, full, tick, hold } = pnl({ free: 0 })
      await hold()
      await tick()
      await tick()
      expect(rec.sent).to.have.length(0)
      expect(full.closeBySl).to.equal(false)
      expect(full.notCheckSl).to.equal(false)
    })

    it('held, stop-loss side: still goes out', async () => {
      const { rec, tick, hold } = pnl(
        { free: 0, min: 5.5, max: Infinity },
        { foundInTp: undefined, foundInSl: { unpnlValue: -1 } },
      )
      await hold()
      await tick()
      expect(rec.sent).to.have.length(1)
    })

    it('held, one level serving both sides: treated as a stop loss', async () => {
      const { rec, tick, hold } = pnl(
        { free: 0 },
        { foundInSl: { unpnlValue: 1 }, slConditionGt: true },
      )
      await hold()
      await tick()
      expect(rec.sent).to.have.length(1)
    })

    it('not held: goes out as before', async () => {
      const { rec, tick } = pnl({ free: 44.35 })
      await tick()
      expect(rec.sent).to.have.length(1)
    })
  })

  describe('§5.4 a multi-target take profit sent at market', () => {
    const multi = (free: number) => {
      const r = build({
        free,
        settings: { useMultiTp: true },
        currentOrders: [
          {
            price: 4.5,
            qty: 20,
            side: OrderSideEnum.sell,
            type: TypeOrderEnum.dealTP,
            newClientOrderId: 'D-TP-t1',
          },
        ],
      })
      r.b.dealsForTPLevelCheck.set(DEAL, 4.5)
      r.b.processFilledOrder = () => undefined
      const tick = async () => {
        await r.b.checkTPLevel(BOT, 5, 'DOTUSDT')
        await settle()
      }
      return { ...r, tick }
    }

    it('held: the target is not sent, and the deal is not left closing', async () => {
      const { rec, full, tick, hold } = multi(0)
      await hold()
      await tick()
      await tick()
      expect(rec.sent).to.have.length(0)
      expect(full.closeByTp).to.not.equal(true)
      expect(rec.bookedClosed).to.equal(0)
    })

    it('not held: the target is sent as before', async () => {
      const { rec, tick } = multi(44.35)
      await tick()
      expect(rec.sent).to.have.length(1)
    })
  })

  describe('§5.5 the zero-balance close', () => {
    /** Two agreeing zero-balance readings, five minutes apart. */
    const twice = async (r: any) => {
      for (let i = 0; i < 2; i++) {
        await r.b.reconcileDealPosition(r.full, 'not placed')
        await settle()
        for (const [k, v] of redis) {
          redis.set(k, JSON.stringify({ ...JSON.parse(v), until: 0 }))
        }
        for (const s of r.stores.readings.m.values()) s.until = 0
      }
    }

    it('the deal still has coins to sell: held, never closed without a price', async () => {
      const r = build({ free: 0 })
      await twice(r)
      expect(r.rec.bookedClosed).to.equal(0)
      expect(r.deal.status).to.equal(DCADealStatusEnum.open)
      expect(r.stores.held.m.size).to.equal(1)
      expect(warnings(r.rec)).to.have.length(1)
    })

    it('outside sales cover it: closed at their price', async () => {
      const r = build({ free: 0, fills: [outsideSell(44.35, 6)] })
      await twice(r)
      expect(r.rec.bookedClosed).to.equal(0)
      expect(r.rec.settled).to.have.length(1)
      expect(r.rec.settled[0].ev.price).to.be.closeTo(6, 1e-9)
    })

    it('the deal has nothing left to sell: booked closed as before', async () => {
      const r = build({ free: 0, remaining: 0 })
      await twice(r)
      expect(r.rec.bookedClosed).to.equal(1)
    })
  })

  describe('§5.6 a refused resting take profit', () => {
    const place = async (o: { free: number; feeInThirdAsset?: boolean }) => {
      const r = build({
        free: o.free,
        settings: { adaptiveClose: !o.feeInThirdAsset },
      })
      Object.assign(r.b, {
        stopList: new Set(),
        ordersInBetweenUpdates: new Set(),
        batchablePlacements: () => [],
        getOrderFromMap: () => undefined,
        primeCancelBatch: async () => undefined,
        clearCancelBatch: () => undefined,
        currentDealFeeIsThirdAssetOnly: () => !!o.feeInThirdAsset,
        runFeeSizingFallback: async () => ({}),
      })
      await DCA.prototype.placeOrdersHoldingDealLock.call(
        r.b,
        BOT,
        'DOTUSDT',
        DEAL,
        {
          new: [
            {
              number: 0,
              price: 5,
              qty: 44.35,
              side: OrderSideEnum.sell,
              type: TypeOrderEnum.dealTP,
              newClientOrderId: 'D-TP-rest1',
              dealId: DEAL,
            },
          ],
          cancel: [],
        },
      )
      await settle()
      return r
    }

    for (const feeInThirdAsset of [false, true]) {
      const kind = feeInThirdAsset ? 'fee paid in a third coin' : 'adaptive'
      it(`${kind}, no coins: the refusal names the deal and is read as a shortfall`, async () => {
        const { rec, stores } = await place({ free: 0, feeInThirdAsset })
        expect(rec.sent).to.have.length(1)
        const refusals = rec.events.filter((e) => e.event === 'Order error')
        expect(refusals.map((e) => e.deal)).to.deep.equal([DEAL])
        expect(stores.readings.m.size).to.equal(1)
      })
    }

    it('coins in the account: rests as before, with no check', async () => {
      const { rec, stores } = await place({ free: 44.35 })
      expect(rec.sent).to.have.length(1)
      expect(rec.events).to.have.length(0)
      expect(stores.readings.m.size).to.equal(0)
    })
  })
})
