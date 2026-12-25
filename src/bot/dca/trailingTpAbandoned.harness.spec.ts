process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec `412.trailing-take-profit-that-does-not-close`.
 *
 * §2.1 drives the REAL `closeDealById` refusal branch (the harness shape of
 * `refusedCloseRestore.harness.spec.ts`): a trailing take profit the venue
 * refuses for good hands the deal to `resumeAfterTrailingTpAbandoned` instead
 * of leaving it marked as closing.
 *
 * §2.2 drives the REAL `checkTPOrder` and `placeCloseAgain` of a chasing
 * trailing take-profit close: below break-even it is given up, not re-priced
 * or sent to market.
 *
 * §2.3 drives the REAL `resumeAfterTrailingTpAbandoned`.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../../utils/math'
import RedisClient from '../../db/redis'
import { matchesNotEnoughBalance } from '../main'
import {
  CloseDCATypeEnum,
  DCACloseTriggerEnum,
  DCADealStatusEnum,
  ExchangeEnum,
  MessageTypeEnum,
  OrderSideEnum,
  TrailingModeEnum,
  TypeOrderEnum,
} from '../../../types'

const backoffStore = new Map<string, string>()
/**
 * Borrowed for the duration of this file's cases and handed straight back —
 * `RedisClient.getInstance` is one static, and sibling harnesses
 * (`tpDustClose`) install their own store on it at module load. Overwriting it
 * from here permanently is what silently breaks whichever file mocha happens to
 * run next.
 */
let previousGetInstance: unknown
const useBackoffStore = () => {
  previousGetInstance = (RedisClient as any).getInstance
  ;(RedisClient as any).getInstance = async () => ({
    get: async (k: string) => backoffStore.get(k) ?? null,
    set: async (k: string, v: string) => {
      backoffStore.set(k, v)
    },
    del: async (k: string) => {
      backoffStore.delete(k)
    },
  })
}
const releaseBackoffStore = () => {
  if (previousGetInstance) {
    ;(RedisClient as any).getInstance = previousGetInstance
  }
}

/** Synthetic ids — this file is public. */
const BOT_ID = '0000000000000000000b0412'
const DEAL_ID = '0000000000000000000d0412'
const PAIR = 'VTHOUSDT'

/** The production refusal (spec §2.1), verbatim from a venue. */
const REFUSAL = 'EOrder:Insufficient funds'

/** The position the deal holds, and the close that was pulled off the book. */
const SIZE = 1708.67
const TP_QTY = 1706.96
const TP_PRICE = 0.0007285

const EXCHANGE_INFO = {
  pair: PAIR,
  priceAssetPrecision: 7,
  baseAsset: { name: 'VTHO', minAmount: 1 },
  // Small enough that the §4.3 fixtures clear the notional floor — this pair
  // really is worth fractions of a cent per coin, and the branch under test is
  // the sizing, not the floor.
  quoteAsset: { name: 'USDT', minAmount: 0.1 },
}

class FakeBase {
  math = new MathHelper()
  botId = BOT_ID
  userId = '0000000000000000000u0412'
  botType = 'dca'
  loadingComplete = true
  closeAfterTpFilled = false
  isLong = true
  futures = false
  coinm = false
  combo = false
  hedge = false
  orders = new Map()
  exchange: any = {}
  allowToPlaceOrders = new Map()
  data: any = {
    settings: { type: 'regular', pair: [PAIR], adaptiveClose: false },
    status: 'open',
    exchange: ExchangeEnum.binance,
    exchangeUUID: 'uuid-53',
    flags: [],
    paperContext: false,
  }
  shouldProceed() {
    return true
  }
  /**
   * The real base's predicate (`main.ts`), delegating to the very same exported
   * venue-string list. Stubbing it `false` here would make spec `074` §4.1
   * untestable; stubbing it `true` would hide the gate entirely.
   */
  isErrorNotEnoughBalance(errorString: string) {
    return matchesNotEnoughBalance(errorString)
  }
  constructor(..._a: any[]) {}
}

const loadModule = createRequire(__filename)
let Helper: any

type Opts = {
  /** Orders the bot's own map reports for this deal AFTER the cancel. */
  restingAfterCancel?: any[]
  /** Deal status the second `getDeal` sees — the close may have landed. */
  statusAfterCancel?: DCADealStatusEnum
  /** Does the restore's `placeOrders` succeed in resting something? */
  restorePlaces?: boolean
  /** What `getTPOrder` offers to re-arm with. */
  rearm?: { qty: number; price: number }[] | null
  adaptiveClose?: boolean
  /** Wallet-wide free base `checkAssets` reports — siblings' coins included. */
  walletFree?: number
  /** What `prepareTpOrder` sizes the close at. */
  tpQty?: number
  /** Base this deal has already sold, so its own position is smaller. */
  tpHistory?: { id?: string; qty: number }[]
  /** What the venue answered the close with. Defaults to the funding refusal. */
  refusal?: string
  /** Spec 074 §4.2 — the window is keyed per deal, so fixtures need ids. */
  dealId?: string
  botId?: string
  /** Spec 412 — the armed trail at the time of the close. */
  trailingMode?: TrailingModeEnum
  /** What `handleTrailingCloseRefusal` answers (true = spec 050 retry). */
  retrying?: boolean
}

const buildBot = (o: Opts = {}) => {
  const DEAL = o.dealId ?? DEAL_ID
  const BOT = o.botId ?? BOT_ID
  const deal: any = {
    _id: DEAL,
    botId: BOT,
    status: DCADealStatusEnum.open,
    symbol: { symbol: PAIR, baseAsset: 'VTHO', quoteAsset: 'USDT' },
    size: SIZE,
    avgPrice: 0.0007,
    initialPrice: 0.0007,
    lastPrice: TP_PRICE,
    tpHistory: o.tpHistory ?? [],
    reduceFunds: [],
    settings: {},
    tpSlTargetFilled: [],
    levels: { complete: 1 },
    trailingMode: o.trailingMode,
    trailingLevel: o.trailingMode ? TP_PRICE : 0,
  }

  class TestBot extends Helper {
    public placed: any[] = []
    public sent: any[] = []
    public cancels: any[] = []
    public logs: string[] = []
    public warns: string[] = []
    public reported: any[][] = []
    public orderErrors: any[][] = []
    /** The bot's live order map, keyed the way the engine reads it. */
    public liveOrders: any[] = []
    private cancelled = false

    data: any = {
      ...new FakeBase().data,
      settings: {
        type: 'regular',
        pair: [PAIR],
        adaptiveClose: o.adaptiveClose ?? false,
      },
    }

    botId = BOT
    getDeal(id: string) {
      if (id !== DEAL) return undefined
      const status = this.cancelled
        ? (o.statusAfterCancel ?? DCADealStatusEnum.open)
        : DCADealStatusEnum.open
      return {
        deal: { ...deal, status },
        initialOrders: [],
        currentOrders: [],
      }
    }
    getOpenDeals() {
      return [{ deal }]
    }
    /**
     * The engine's own view of what the venue is still holding for this deal.
     * Empty after the cancel unless the fixture says otherwise — which is the
     * whole production shape.
     */
    getOrdersByStatusAndDealId({ status }: any) {
      const wanted = Array.isArray(status) ? status : [status]
      return this.liveOrders.filter((x) => wanted.includes(x.status))
    }
    async cancelAllOrder(...args: any[]) {
      this.cancels.push(args)
      this.cancelled = true
      this.liveOrders = o.restingAfterCancel ?? []
    }
    async prepareTpOrder() {
      return {
        qty: o.tpQty ?? TP_QTY,
        price: TP_PRICE,
        side: OrderSideEnum.sell,
        type: TypeOrderEnum.dealTP,
        newClientOrderId: 'D-TP-fixture53',
      }
    }
    async getExchangeInfo() {
      return EXCHANGE_INFO
    }
    currentDealFeeIsThirdAssetOnly() {
      return false
    }
    async sendGridToExchange(order: any, options: any) {
      this.sent.push({ ...order, acAfter: options?.acAfter })
      return o.refusal ?? REFUSAL
    }
    async checkAssets() {
      return new Map([['VTHO', { free: o.walletFree ?? 1141.9, locked: 0 }]])
    }
    async baseAssetPrecision() {
      return 2
    }
    async getUserFee() {
      return { maker: 0.001, taker: 0.001 }
    }
    getPendingReduceFunds() {
      return { base: 0, quote: 0 }
    }
    async getTPOrder() {
      return o.rearm === null
        ? []
        : (o.rearm ?? [{ qty: TP_QTY, price: TP_PRICE }])
    }
    /**
     * The restore's seam is `placeOrdersHoldingDealLock`, not `placeOrders` —
     * the caller already holds the deal's `IdMutex` key and the guarded
     * wrapper would deadlock on it (spec `055`). Stubbing here leaves that
     * wrapper on the prototype where every other caller still meets it;
     * `refusedCloseDeadlock.harness.spec.ts` is what exercises it.
     */
    async placeOrdersHoldingDealLock(
      _b: string,
      _s: string,
      _d: string,
      orders: any,
    ) {
      this.placed.push(orders)
      if (o.restorePlaces ?? true) {
        this.liveOrders = (orders.new ?? []).map((x: any, i: number) => ({
          clientOrderId: `restored-${i}`,
          status: 'NEW',
          typeOrder: TypeOrderEnum.dealTP,
          side: OrderSideEnum.sell,
          origQty: `${x.qty}`,
          executedQty: '0',
        }))
      }
    }
    async handleOrderErrors(...args: any[]) {
      this.orderErrors.push(args)
    }
    async processError(...args: any[]) {
      this.reported.push(args)
    }
    getErrorSubType() {
      return 'Not enough balance'
    }
    async handleTrailingCloseRefusal() {
      return o.retrying ?? false
    }
    public resumed: any[][] = []
    async resumeAfterTrailingTpAbandoned(...args: any[]) {
      this.resumed.push(args)
    }
    async disarmTrailing() {}
    async closeDeal() {}
    saveDeal() {}
    async clearDealTimer() {}
    startMethod() {
      return '1'
    }
    endMethod() {}
    handleLog(m: string) {
      this.logs.push(m)
      return m
    }
    handleWarn(m: string) {
      this.warns.push(m)
      return m
    }
    handleDebug() {}
    /**
     * No price stream in this harness: the spec 296 token-ratio guard falls
     * back to `deal.lastPrice`, as it does in the engine before a first tick.
     */
    getLastStreamData() {
      return undefined
    }
    stop() {}
  }
  return new TestBot()
}

const closeRefused = async (
  o: Opts = {},
  closeTrigger?: DCACloseTriggerEnum,
) => {
  const bot: any = buildBot(o)
  await bot.closeDealById(
    o.botId ?? BOT_ID,
    o.dealId ?? DEAL_ID,
    CloseDCATypeEnum.closeByMarket,
    false,
    false,
    false,
    false,
    undefined,
    undefined,
    false,
    closeTrigger,
  )
  return bot
}

/** A deal whose average is 100, for the §2.2 / §2.3 bots. */
const AVG = 100
const ORDER_ID = 'D-TP-chase412'

const makeChaseBot = (o: {
  price?: number
  trailTp?: boolean
  dealStatus?: DCADealStatusEnum
  pendingClose?: boolean
}) => {
  const deal: any = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: o.dealStatus ?? DCADealStatusEnum.open,
    symbol: { symbol: PAIR, baseAsset: 'VTHO', quoteAsset: 'USDT' },
    avgPrice: AVG,
    initialPrice: AVG,
    lastPrice: AVG,
    trailingMode: TrailingModeEnum.ttp,
    trailingLevel: 101,
    bestPrice: 102,
    settings: {},
  }
  const find = {
    clientOrderId: ORDER_ID,
    dealId: DEAL_ID,
    status: 'NEW',
    executedQty: '0',
    origQty: '10',
    typeOrder: TypeOrderEnum.dealTP,
    side: OrderSideEnum.sell,
    price: '101',
  }
  class ChaseBot extends Helper {
    public closes: any[][] = []
    public cancels: any[] = []
    public resumed: any[][] = []
    public rebuilt: string[] = []
    public disarmed = 0
    public registered = 0
    public events: any[] = []
    public logs: string[] = []
    public steps: string[] = []
    full: any = { deal, closeBySl: true, notCheckSl: true }
    dealsForStopLoss = new Map([[DEAL_ID, 101]])
    getDeal(id: string) {
      return id === DEAL_ID ? this.full : undefined
    }
    getOrderFromMap(id: string) {
      return id === ORDER_ID ? find : undefined
    }
    getOrdersByStatusAndDealId() {
      return []
    }
    getLastStreamData() {
      return o.price === undefined ? undefined : { price: o.price }
    }
    async getAggregatedSettings() {
      return { avgPrice: AVG }
    }
    async getUserFee() {
      return { maker: 0.001, taker: 0.001 }
    }
    async cancelOrderOnExchange(order: any) {
      this.cancels.push(order)
      return { ...order, status: 'CANCELED' }
    }
    async closeDealById(...args: any[]) {
      this.closes.push(args)
    }
    async disarmTrailing(d: any) {
      this.disarmed++
      this.steps.push('disarm')
      d.deal.trailingMode = undefined
      d.deal.trailingLevel = 0
    }
    async setDealForStopLoss() {
      this.registered++
      this.steps.push('register')
    }
    async rebuildDealOrders(_d: any, dealId: string) {
      this.rebuilt.push(dealId)
      this.steps.push('rebuild')
    }
    saveDeal() {}
    shouldProceed() {
      return true
    }
    botEventDb = {
      createData: (e: any) => {
        this.events.push(e)
        return Promise.resolve({ status: 'OK' })
      },
    }
    handleLog(m: string) {
      this.logs.push(m)
    }
    handleDebug() {}
    handleWarn(m: string) {
      this.logs.push(`WARN ${m}`)
    }
  }
  const bot: any = new ChaseBot()
  bot.orders = new Map([[ORDER_ID, find]])
  bot.closeExecutionContext = new Map([
    [
      DEAL_ID,
      {
        execution: { mode: 'chase', timeoutSec: 35, repriceSec: 10 },
        triggerPrice: 101,
        startedAt: Date.now() - 60_000,
        ...(o.trailTp === false ? {} : { trailTp: true }),
      },
    ],
  ])
  if (o.pendingClose) {
    bot.pendingClose.add(DEAL_ID)
  }
  return bot
}

/** Spy on the hand-over, so §2.2 sees what it asked for and nothing runs. */
const spyResume = (bot: any) => {
  bot.resumeAfterTrailingTpAbandoned = async (...args: any[]) => {
    bot.resumed.push(args)
  }
  return bot
}

/** Above break-even: 100 × (1 + 2 × 0.001) = 100.2. */
const ABOVE = 101
const BELOW = 99.5

describe('a trailing take profit that does not close (spec 412)', () => {
  before(function () {
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })
  beforeEach(() => {
    useBackoffStore()
    backoffStore.clear()
  })
  afterEach(() => releaseBackoffStore())

  describe('§2.1 a refused trailing take profit hands the deal back', () => {
    it('a trailing take profit refused for good resumes the deal', async () => {
      const bot = await closeRefused(
        { trailingMode: TrailingModeEnum.ttp },
        DCACloseTriggerEnum.trailing,
      )
      expect(bot.resumed.length).to.equal(1)
      const [botId, dealId, why, type] = bot.resumed[0]
      expect(botId).to.equal(BOT_ID)
      expect(dealId).to.equal(DEAL_ID)
      expect(why).to.contain(REFUSAL)
      expect(type).to.equal(MessageTypeEnum.warning)
    })
    it('does not also restore a lone take profit (the rebuild places it)', async () => {
      const bot = await closeRefused(
        { trailingMode: TrailingModeEnum.ttp },
        DCACloseTriggerEnum.trailing,
      )
      expect(bot.placed.length).to.equal(0)
    })
    it('leaves a refusal spec 050 is retrying alone', async () => {
      const bot = await closeRefused(
        { trailingMode: TrailingModeEnum.ttp, retrying: true },
        DCACloseTriggerEnum.trailing,
      )
      expect(bot.resumed.length).to.equal(0)
    })
    it('leaves a trailing STOP LOSS refusal to spec 053', async () => {
      const bot = await closeRefused(
        { trailingMode: TrailingModeEnum.tsl },
        DCACloseTriggerEnum.trailing,
      )
      expect(bot.resumed.length).to.equal(0)
      expect(bot.placed.length, 'spec 053 restore still runs').to.equal(1)
    })
    it('leaves any other close refusal to spec 053', async () => {
      const bot = await closeRefused({ trailingMode: TrailingModeEnum.ttp })
      expect(bot.resumed.length).to.equal(0)
      expect(bot.placed.length).to.equal(1)
    })
  })

  describe('spec 595 §1.4 a close our own give-up gate held', () => {
    const HELD =
      'Not sent: the exchange has refused this order since 2026-12-01T11:00:00.000Z. Insufficient balance.'
    it('puts the deal back without reporting a refusal', async () => {
      const bot = await closeRefused(
        { trailingMode: TrailingModeEnum.ttp, refusal: HELD },
        DCACloseTriggerEnum.trailing,
      )
      expect(bot.orderErrors.length, 'no refusal is reported').to.equal(0)
      expect(bot.resumed.length).to.equal(1)
      expect(bot.resumed[0][2]).to.not.contain('refused the closing order')
      expect(bot.resumed[0][4], 'no message to the user').to.equal(false)
    })
    it('still answers a held close that is not a trailing take profit', async () => {
      const bot = await closeRefused({ refusal: HELD })
      expect(bot.orderErrors.length).to.equal(1)
    })
    it('restores the deal without an event when told not to notify', async () => {
      const bot = makeChaseBot({ price: BELOW })
      await bot.resumeAfterTrailingTpAbandoned(
        BOT_ID,
        DEAL_ID,
        'held',
        MessageTypeEnum.info,
        false,
      )
      expect(bot.steps).to.deep.equal(['disarm', 'register', 'rebuild'])
      expect(bot.events.length).to.equal(0)
    })
  })

  describe('§2.2 a chasing trailing take profit re-checks break-even', () => {
    it('below break-even: given up, not re-priced', async () => {
      const bot = spyResume(makeChaseBot({ price: BELOW }))
      await bot.checkTPOrder(BOT_ID, ORDER_ID, DEAL_ID, CloseDCATypeEnum.closeByLimit)
      expect(bot.resumed.length).to.equal(1)
      expect(bot.resumed[0][3]).to.equal(MessageTypeEnum.info)
      expect(bot.closes.length, 'no re-placement').to.equal(0)
      expect(bot.cancels.length, 'the rebuild cancels it').to.equal(0)
    })
    it('below break-even at the timeout: not sent to market', async () => {
      const bot = spyResume(makeChaseBot({ price: BELOW }))
      await bot.checkTPOrder(
        BOT_ID,
        ORDER_ID,
        DEAL_ID,
        CloseDCATypeEnum.closeByLimit,
        true,
        true,
      )
      expect(bot.resumed.length).to.equal(1)
      expect(bot.closes.length).to.equal(0)
    })
    it('above break-even: re-priced as before', async () => {
      const bot = spyResume(makeChaseBot({ price: ABOVE }))
      await bot.checkTPOrder(BOT_ID, ORDER_ID, DEAL_ID, CloseDCATypeEnum.closeByLimit)
      expect(bot.resumed.length).to.equal(0)
      expect(bot.cancels.length).to.equal(1)
      expect(bot.closes.length).to.equal(1)
    })
    it('no price: goes on as before (no evidence to give up on)', async () => {
      const bot = spyResume(makeChaseBot({}))
      await bot.checkTPOrder(BOT_ID, ORDER_ID, DEAL_ID, CloseDCATypeEnum.closeByLimit)
      expect(bot.resumed.length).to.equal(0)
      expect(bot.closes.length).to.equal(1)
    })
    it('a close that is not a trailing take profit is unchanged', async () => {
      const bot = spyResume(makeChaseBot({ price: BELOW, trailTp: false }))
      await bot.checkTPOrder(BOT_ID, ORDER_ID, DEAL_ID, CloseDCATypeEnum.closeByLimit)
      expect(bot.resumed.length).to.equal(0)
      expect(bot.closes.length).to.equal(1)
    })
    it('the restart path (placeCloseAgain) checks too', async () => {
      const bot = spyResume(makeChaseBot({ price: BELOW }))
      await bot.placeCloseAgain(DEAL_ID)
      expect(bot.resumed.length).to.equal(1)
      expect(bot.closes.length).to.equal(0)
    })
    it('the trailing take profit mark is persisted for a restart', () => {
      const bot = makeChaseBot({ price: ABOVE })
      let written: any
      bot.saveDeal = (_d: any, fields: any) => {
        written = fields
      }
      bot.persistExecutionState(DEAL_ID)
      expect(written.closeExecution.trailTp).to.equal(true)
    })
  })

  describe('§2.3 the deal is put back to waiting for the take profit', () => {
    it('releases the deal, disarms, re-registers, then rebuilds its orders', async () => {
      const bot = makeChaseBot({ price: BELOW })
      await bot.resumeAfterTrailingTpAbandoned(
        BOT_ID,
        DEAL_ID,
        'the exchange refused the closing order (x)',
        MessageTypeEnum.warning,
      )
      expect(bot.full.closeBySl).to.equal(false)
      expect(bot.full.notCheckSl).to.equal(false)
      expect(bot.closeExecutionContext.has(DEAL_ID)).to.equal(false)
      expect(bot.steps).to.deep.equal(['disarm', 'register', 'rebuild'])
      expect(bot.events.length).to.equal(1)
      expect(bot.events[0].type).to.equal(MessageTypeEnum.warning)
      expect(bot.events[0].description).to.contain('waits for the take profit')
    })
    it('does nothing to a deal that closed meanwhile', async () => {
      const bot = makeChaseBot({ dealStatus: DCADealStatusEnum.closed })
      await bot.resumeAfterTrailingTpAbandoned(BOT_ID, DEAL_ID, 'x', MessageTypeEnum.info)
      expect(bot.rebuilt.length).to.equal(0)
      expect(bot.full.closeBySl).to.equal(true)
    })
    it('does nothing to a deal another close is taking', async () => {
      const bot = makeChaseBot({ pendingClose: true })
      await bot.resumeAfterTrailingTpAbandoned(BOT_ID, DEAL_ID, 'x', MessageTypeEnum.info)
      expect(bot.rebuilt.length).to.equal(0)
    })
  })
})
