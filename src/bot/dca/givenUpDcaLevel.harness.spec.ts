process.env.NODE_ENV = 'testing'

/**
 * Spec `623`: a DCA level the bot stops retrying after 24 h of balance
 * refusals is listed under the deal's skipped levels and the user is told,
 * whichever of the two give-up rules (spec 271, spec 434) gets there first.
 *
 * Before: spec 434 stopped the order and left the record and the notice to
 * spec 271, which the caller no longer runs for an order spec 434 gave up.
 *
 * Drives the REAL DCA engine over the REAL `MainBot`: `sendOrderToExchange`,
 * both give-up rules, both stored clocks and `giveUpBalanceRefusedLevel`.
 * Redis is a map; the venue, the DB and the outbox are recorders. Fixture ids
 * are synthetic: this file is public.
 */
import { afterEach, before, beforeEach, describe, it } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import {
  BotMarginTypeEnum,
  BotStatusEnum,
  DCAConditionEnum,
  ExchangeEnum,
  StatusEnum,
  TypeOrderEnum,
} from '../../../types'
import MainBot from '../main'
import RedisClient from '../../db/redis'
import fixtures from './missedLevels.fixture.json'
import { MathHelper } from '../../utils/math'
import { RefusalGiveUp } from '../refusalGiveUp'
import { BalanceRefusalSpells } from '../balanceRefusalSpell'
import { RetryBackoff } from '../retryBackoff'
import { marketClosedLevelKey } from '../marketClosedRetry'

const H = 60 * 60 * 1000
const D = 24 * H
const REASON = 'Insufficient balance.'
const DEAL_ID = '000000000000000000000623'

const loadModule = createRequire(__filename)
let Helper: any
const store = new Map<string, string>()
let seq = 0

type Level = { level: number; price: string; qty: string }
const L5: Level = { level: 5, price: '5.5', qty: '6' }
const L6: Level = { level: 6, price: '5.4', qty: '5' }

const makeOrder = (l: Level, over: Record<string, unknown> = {}): any => ({
  clientOrderId: `D-RO-${++seq}`,
  symbol: 'COINUSDC',
  baseAsset: 'COIN',
  quoteAsset: 'USDC',
  side: 'BUY',
  type: 'LIMIT',
  status: 'NEW',
  orderId: '-1',
  origQty: l.qty,
  executedQty: '0',
  price: l.price,
  origPrice: l.price,
  exchange: ExchangeEnum.bitget,
  typeOrder: TypeOrderEnum.dealRegular,
  dealId: DEAL_ID,
  ladderLevel: l.level,
  botId: 'b',
  reduceOnly: false,
  ...over,
})

const makeBot = (
  opts: { combo?: boolean; indicators?: boolean; missed?: any[] } = {},
) => {
  const bot: any = Object.create(Helper.prototype)
  const venue: string[] = []
  const notices: { text: string; subType?: string }[] = []
  const saved: any[] = []
  const warnings: string[] = []
  const deal: any = {
    deal: {
      _id: DEAL_ID,
      status: 'open',
      symbol: { symbol: 'COINUSDC' },
      ...(opts.missed ? { missedLevels: opts.missed } : {}),
    },
    initialOrders: [],
    currentOrders: [L5, L6].map((l) => ({
      type: TypeOrderEnum.dealRegular,
      side: 'BUY',
      price: +l.price,
      qty: +l.qty,
      levelNumber: l.level,
    })),
  }
  Object.assign(bot, {
    botId: 'b',
    userId: 'u1',
    deal,
    venue,
    notices,
    saved,
    warnings,
    combo: !!opts.combo,
    orders: new Map(),
    ordersKeys: new Set(),
    canceledMap: new Map(),
    unknownOrderInFlight: new Map(),
    math: new MathHelper(),
    balanceChangeClearedAt: new Map(),
    balanceChangeUnresolved: new Set(),
    refusedSinceBalanceClear: new Set(),
    notEnoughBalanceThreshold: 10,
    notEnoughBalanceLogPrefix: 'NOB |',
    data: {
      status: BotStatusEnum.open,
      exchange: ExchangeEnum.bitget,
      exchangeUUID: 'u',
      paperContext: false,
      settings: {
        leverage: 1,
        marginType: BotMarginTypeEnum.cross,
        dcaCondition: opts.indicators
          ? DCAConditionEnum.indicators
          : DCAConditionEnum.percentage,
      },
      flags: [],
    },
    exchange: {
      openOrder: async (req: any) => {
        venue.push(`${req.price}`)
        return { status: StatusEnum.notok, reason: REASON, data: null }
      },
      getOrder: async () => ({
        status: StatusEnum.notok,
        reason: 'Order not found',
        data: null,
      }),
      returnBad: () => (e: Error) => ({
        status: StatusEnum.notok,
        reason: e.message,
        data: null,
      }),
    },
    ordersDb: {
      createData: async () => ({ status: StatusEnum.ok }),
      updateData: async () => ({ status: StatusEnum.ok }),
      deleteManyData: async () => ({ status: StatusEnum.ok }),
    },
    sharedStream: { addOrder: () => undefined, removeOrder: () => undefined },
    botEventDb: { createData: async () => ({ status: StatusEnum.ok }) },
    startMethod: () => 'id',
    endMethod: () => undefined,
    handleLog: () => undefined,
    handleWarn: (m: string) => void warnings.push(m),
    handleDebug: () => undefined,
    handleErrors: () => undefined,
    handleOrderErrors: () => undefined,
    emit: () => undefined,
    updateData: () => undefined,
    setOrdersToRedis: () => undefined,
    setOrderByStatus: () => undefined,
    removeOrderByStatus: () => undefined,
    setOrderByDeal: () => undefined,
    removeOrderByDeal: () => undefined,
    markDealStartBlocked: async () => undefined,
    markDealOrderBlocked: async () => undefined,
    clearGridOrderStuck: () => undefined,
    dropHeldTakeProfits: () => undefined,
    needToSendOrder: () => true,
    isComplianceGateable: () => false,
    isErrorNotEnoughBalance: (r: string) => /balance/i.test(`${r}`),
    getErrorSubType: () => 'Not enough balance',
    refuseSpendingHeldFunds: async () => undefined,
    checkAssets: async () => new Map([['USDC', { free: 1, locked: 0 }]]),
    spendableForNotEnoughBalance: async (_a: string, free: number) => free,
    convertOrderExecutedQty: async (o: any) => o.executedQty,
    getUserFee: async () => ({ maker: 0.001, taker: 0.001 }),
    getExchangeInfo: async () => ({
      priceAssetPrecision: 3,
      baseAsset: { name: 'COIN', maxMarketAmount: 1e12, precision: 2 },
      quoteAsset: { name: 'USDC', minAmount: 1, precision: 2 },
    }),
    postUserNotice: async (
      text: string,
      _symbol: string,
      _type: unknown,
      _event: string,
      subType?: string,
    ) => void notices.push({ text, subType }),
    getDeal: (id: string) => (id === DEAL_ID ? deal : undefined),
    saveDeal: (_d: unknown, update: any) => void saved.push(update),
    getOrdersByStatusAndDealId: () =>
      [...bot.orders.values()].filter((o: any) => o.status === 'NEW'),
    replacesVenueCancel: () => true,
    shouldProceed: () => true,
    replaceVenueCanceled: async () => true,
    scheduleMarketClosedRetry: () => undefined,
  })
  for (const [name, value] of Object.entries({
    isBitget: true,
    futures: false,
    coinm: false,
    sizedInContracts: false,
    isRealBinanceFutures: false,
    kucoinFutures: false,
    kucoinFullFutures: false,
    currentLeverage: 1,
    serviceRestart: false,
    secondRestart: false,
    ignoreErrors: false,
  })) {
    Object.defineProperty(bot, name, { value, configurable: true })
  }
  return bot
}

/** Spec 434's clock: first refused `firstAgo` ago, last one 30 min ago. */
const refusedFor = async (order: any, firstAgo: number) => {
  for (const at of [Date.now() - firstAgo, Date.now() - H / 2]) {
    await RefusalGiveUp.record(
      'b',
      order,
      { cls: 'balance', reason: REASON, exchangeUUID: 'u' },
      at,
    )
  }
}

/** Spec 271's clock for the same level. */
const heldFor = (order: any, firstAgo: number) =>
  BalanceRefusalSpells.set('b', marketClosedLevelKey(order), {
    attempts: 20,
    at: Date.now() - H / 2,
    firstAt: Date.now() - firstAgo,
  })

/** The local not-enough-balance cooldown answers, not the venue. */
const cooldownAnswers = (bot: any) => {
  bot.discardStaleNotEnoughBalanceKeys = () => false
  bot.getNotEnoughOrdersIdByOrder = () => 'k'
  bot.data.notEnoughBalance = { thresholdPassed: true, orders: { k: 10 } }
}

const settle = () => new Promise((r) => setTimeout(r, 10))

const send = async (bot: any, l: Level, over = {}) => {
  await bot.sendOrderToExchange(makeOrder(l, over))
  await settle()
}

const levels = (bot: any) =>
  (bot.deal.deal.missedLevels ?? []).map((m: any) => m.level)

describe('spec 623: a DCA level given up for balance', () => {
  let original: any
  before(function () {
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default(MainBot as any)
  })
  beforeEach(() => {
    store.clear()
    original = (RedisClient as any).getInstance
    ;(RedisClient as any).getInstance = async () => ({
      get: async (k: string) => store.get(k) ?? null,
      set: async (k: string, v: string) => void store.set(k, v),
      del: async (k: string) => void store.delete(k),
    })
  })
  afterEach(() => {
    ;(RedisClient as any).getInstance = original
  })

  describe('§1 the give-up is recorded and told', () => {
    it('spec 434 gets there first: listed as skipped, told once', async () => {
      const bot = makeBot()
      await refusedFor(makeOrder(L5), 24.3 * H)
      await heldFor(makeOrder(L5), 20 * H)
      await send(bot, L5)
      expect(bot.venue).to.deep.equal(['5.5'])
      expect(bot.deal.deal.missedLevels).to.deep.equal([
        { level: 5, price: 5.5, qty: 6 },
      ])
      expect(bot.saved).to.have.length(1)
      expect(bot.notices).to.have.length(1)
      expect(bot.notices[0].text).to.contain('DCA level 5 at 5.5')
      expect(bot.notices[0].text).to.contain('skipped DCA levels')
    })

    it('both rules expire on the same refusal: one record, one notice', async () => {
      const bot = makeBot()
      await refusedFor(makeOrder(L5), 25 * H)
      await heldFor(makeOrder(L5), 25 * H)
      await send(bot, L5)
      expect(levels(bot)).to.deep.equal([5])
      expect(bot.notices).to.have.length(1)
    })

    it('spec 271 recorded the level first: spec 434 says nothing more', async () => {
      const bot = makeBot()
      await heldFor(makeOrder(L5), 25 * H)
      await send(bot, L5)
      expect(levels(bot)).to.deep.equal([5])
      expect(bot.notices).to.have.length(1)
      // A send already under way, on spec 434's clock alone.
      store.clear()
      await refusedFor(makeOrder(L5), 25 * H)
      await send(bot, L5)
      expect(levels(bot)).to.deep.equal([5])
      expect(bot.notices).to.have.length(1)
    })

    it('two levels given up together are both listed', async () => {
      const bot = makeBot()
      for (const l of [L5, L6]) {
        await refusedFor(makeOrder(l), 24.3 * H)
        await send(bot, l)
      }
      expect(levels(bot)).to.deep.equal([5, 6])
      expect(bot.notices).to.have.length(2)
    })

    it('the answer came from the local balance cooldown: same outcome', async () => {
      const bot = makeBot()
      cooldownAnswers(bot)
      const check = RetryBackoff.prototype.check
      RetryBackoff.prototype.check = async () => ({
        suppressed: true,
        reason: 'Insufficient balance.',
        until: Date.now() + H,
        attempt: 3,
      })
      try {
        await refusedFor(makeOrder(L6), 24.3 * H)
        await send(bot, L6)
      } finally {
        RetryBackoff.prototype.check = check
      }
      expect(bot.venue).to.deep.equal([])
      expect(levels(bot)).to.deep.equal([6])
      expect(bot.notices).to.have.length(1)
    })

    it('the spec 271 clock of the level is dropped, in memory and stored', async () => {
      const bot = makeBot()
      const o = makeOrder(L5)
      await refusedFor(o, 24.3 * H)
      await heldFor(o, 20 * H)
      await send(bot, L5)
      const key = marketClosedLevelKey(o)
      expect(bot.marketClosedAttempts?.has(key) ?? false).to.equal(false)
      expect(await BalanceRefusalSpells.get('b', key)).to.equal(null)
    })

    it('younger than 24 h: still retried, nothing listed', async () => {
      const bot = makeBot()
      await refusedFor(makeOrder(L5), 20 * H)
      await send(bot, L5)
      expect(levels(bot)).to.deep.equal([])
      expect(bot.marketClosedOrders?.size).to.equal(1)
    })
  })

  describe('§2 engines that list no skipped levels', () => {
    for (const kind of ['combo', 'indicators']) {
      it(`${kind}: told once for the deal, not told it will be placed again`, async () => {
        const bot = makeBot({ [kind]: true })
        for (const l of [L5, L6]) {
          await refusedFor(makeOrder(l), 24.3 * H)
          await send(bot, l)
        }
        expect(levels(bot)).to.deep.equal([])
        expect(bot.notices).to.have.length(1)
        expect(bot.notices[0].text).to.not.contain('placed again the next')
        // Held by the gate from here on: no more notices.
        await send(bot, L5)
        expect(bot.notices).to.have.length(1)
      })
    }
  })

  describe('§3 a level dropped before this change', () => {
    it('is listed and told once when the gate holds it', async () => {
      const bot = makeBot()
      await refusedFor(makeOrder(L5), 3 * D)
      await send(bot, L5)
      expect(bot.venue, 'held, not sent').to.deep.equal([])
      expect(levels(bot)).to.deep.equal([5])
      expect(bot.notices).to.have.length(1)
      await send(bot, L5)
      expect(bot.notices).to.have.length(1)
      expect(bot.saved).to.have.length(1)
    })

    it('a closed deal is left alone', async () => {
      const bot = makeBot()
      bot.deal.deal.status = 'closed'
      await refusedFor(makeOrder(L5), 3 * D)
      await send(bot, L5)
      expect(levels(bot)).to.deep.equal([])
      expect(bot.notices).to.deep.equal([])
    })

    it('a market DCA order is not listed: it is not a resting level', async () => {
      const bot = makeBot()
      await refusedFor(makeOrder(L5), 3 * D)
      await send(bot, L5, { type: 'MARKET' })
      expect(bot.venue).to.deep.equal([])
      expect(levels(bot)).to.deep.equal([])
    })
  })

  describe('§4 the user executes a skipped level', () => {
    it('is not held by the give-up of the resting order', async () => {
      const f = fixtures['long-gap-then-deeper']
      const settings: any = { ...f.settings, strategy: f.strategy }
      const deal: any = {
        _id: DEAL_ID,
        status: 'open',
        initialPrice: f.initialPrice,
        lastPrice: f.lastPrice,
        avgPrice: f.avgPrice,
        gridBreakpoints: f.gridBreakpoints.map((b) => ({ ...b })),
        symbol: { symbol: f.symbol, baseAsset: 'BASE', quoteAsset: 'QUOTE' },
        settings: {},
        levels: { all: +settings.ordersCount + 1, complete: 14 },
        funds: [],
        strategy: f.strategy,
        missedLevels: [{ level: 15, price: 1, qty: 1 }],
      }
      const ed = {
        pair: f.symbol,
        baseAsset: { ...f.pair.baseAsset, name: 'BASE' },
        quoteAsset: { ...f.pair.quoteAsset, name: 'QUOTE' },
        priceAssetPrecision: f.pair.priceAssetPrecision,
      }
      const bot = makeBot()
      Object.assign(bot, {
        isLong: true,
        dealsByMarketProcessing: new Set(),
        getDeal: () => ({ deal, initialOrders: [], currentOrders: [] }),
        setDeal: () => undefined,
        getAggregatedSettings: async () => settings,
        getExchangeInfo: async () => ed,
        baseAssetPrecision: async () => 8,
        getUsdRate: async () => 1,
        profitBase: async () => false,
        getLatestPrice: async () => f.market,
        getTPOrder: async () => [],
        getOrdersByStatusAndDealId: () => [],
        findBaseOrderByDeal: () => undefined,
      })
      bot.data.settings = { ...bot.data.settings, ...settings }
      const level = makeOrder(L5, { symbol: f.symbol, ladderLevel: 15 })
      await refusedFor(level, 3 * D)
      expect((await RefusalGiveUp.decide('b', level, 'u')).send).to.equal(false)
      await bot.executeNextDcaLevel('b', DEAL_ID, { missedLevel: 15 })
      expect(bot.venue, 'the order reached the exchange').to.have.length(1)
    })
  })
})
