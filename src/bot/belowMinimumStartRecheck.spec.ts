process.env.NODE_ENV = 'testing'

/**
 * Spec 537: an ASAP bot whose next deal is refused because its size is below
 * the exchange minimum keeps checking, and opens the deal by itself once the
 * price makes the size large enough.
 *
 * Drives the REAL `openNewDeal` of the DCA and combo helpers with the REAL
 * refusals, order sizing, max-deals count and pending-deal count over a
 * minimal base class. Prices, balance and the venue are stubbed; timers and
 * the clock are faked.
 *
 * Fixture ids are synthetic — this file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before, after, afterEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import sinon from 'sinon'
import { MathHelper } from '../utils/math'
import RedisClient from '../db/redis'
import MainBot from './main'
import { ConditionLatch, STANDING_CONDITION_REARM_MS } from './conditionLatch'
import {
  BotStatusEnum,
  BotType,
  DCATypeEnum,
  ExchangeEnum,
  OrderSizeTypeEnum,
  OrderTypeEnum,
  StartConditionEnum,
  StrategyEnum,
} from '../../types'

const BOT_ID = '000000000000000000000537'
const USER_ID = '000000000000000000001537'
const PAIR = 'SOLUSDT'
const RECHECK_MS = 60_000
const KEEPS_CHECKING = 'keeps checking'

class FakeBase {
  math = new MathHelper()
  botId = BOT_ID
  userId = USER_ID
  botType: string = BotType.dca
  loadingComplete = true
  hedge = false
  coinm = false
  futures = false
  combo = false
  isLong = true
  isShort = false
  isBitget = false
  hyperliquid = false
  kucoinSpot = false
  zeroFee = false
  useCompountReduce = false
  scaleAr = false
  tpAr = false
  slAr = false
  closeAfterTpFilled = false
  exchange: any = {}
  orders = new Map()
  allowedMethods = new Set(['checkMaxDeals', 'checkMaxDealsPerPair'])
  standingConditionLatch = new ConditionLatch(STANDING_CONDITION_REARM_MS)
  shouldProceed() {
    return true
  }
  constructor(..._a: any[]) {}
}

/** The grid sizing a combo base order is built from: the engine's own. */
const GRID_SIZING = [
  'generateBasicGrids',
  'generateGridsOnPrice',
  'getSellBuyCount',
  'findClosestGrids',
  'baseAssetPrecision',
  'gridTrailingPin',
  'gridTrailingBasePin',
]

type Kind = {
  name: string
  helper: () => any
  futures: boolean
  settings: Record<string, unknown>
  minBase: number
  minQuote: number
  /** Refused here. */
  high: number
  /** Accepted here. */
  low: number
}

const loadModule = createRequire(__filename)
let DcaHelper: any
let ComboHelper: any

const KINDS: Kind[] = [
  {
    // 2 levels × 0.09 at 59.00 = 10.62 against 9.44: over the 10% allowance.
    // At 58.50 it is 10.53 against 9.945: within it.
    name: 'Combo futures, base grid budget',
    helper: () => ComboHelper,
    futures: true,
    settings: { allowRaiseToExchangeMin: true },
    minBase: 0.01,
    minQuote: 5,
    high: 59,
    low: 58.5,
  },
  {
    // 0.2 at 59.00 = 11.80 against a base order of 10; at 49 it is 9.80.
    name: 'DCA, base order below the exchange minimum',
    helper: () => DcaHelper,
    futures: false,
    settings: { allowRaiseToExchangeMin: false },
    minBase: 0.2,
    minQuote: 5,
    high: 59,
    low: 49,
  },
  {
    name: 'Combo spot, base order below the exchange minimum',
    helper: () => ComboHelper,
    futures: false,
    settings: {
      allowRaiseToExchangeMin: false,
      baseGridLevels: '1',
      gridLevel: '1',
    },
    minBase: 0.2,
    minQuote: 5,
    high: 59,
    low: 49,
  },
]

const buildBot = (kind: Kind, over: Record<string, unknown> = {}) => {
  const seen = { placed: 0, warnings: [] as string[], attempts: 0, stops: 0 }
  class TestBot extends kind.helper() {
    seen = seen
    price = kind.high
    openDeals: any[] = []
    inRange = true
    futures = kind.futures
    combo = kind.helper() === ComboHelper
    botType = kind.helper() === ComboHelper ? BotType.combo : BotType.dca
    data: any = {
      settings: {
        type: DCATypeEnum.regular,
        pair: [PAIR],
        startCondition: StartConditionEnum.asap,
        maxNumberOfOpenDeals: '1',
        futures: kind.futures,
        coinm: false,
        strategy: StrategyEnum.long,
        futuresStrategy: 'LONG',
        profitCurrency: 'quote',
        orderSizeType: OrderSizeTypeEnum.quote,
        startOrderType: OrderTypeEnum.market,
        baseOrderSize: '10',
        baseOrderPrice: '0',
        orderSize: '10',
        ordersCount: 1,
        useDca: false,
        baseGridLevels: '2',
        gridLevel: '2',
        baseStep: '1',
        step: '1',
        stepScale: '1',
        volumeScale: '1',
        useTp: true,
        tpPerc: '1',
        dealCloseCondition: 'tp',
        ...kind.settings,
        ...over,
      },
      created: new Date('2025-06-01'),
      status: BotStatusEnum.open,
      exchange: ExchangeEnum.binance,
      exchangeUUID: 'uuid-537',
      profit: { total: 0 },
      flags: [],
      paperContext: false,
    }
    pairs = new Set([PAIR])
    botEventDb = { createData: async (d: any) => ({ status: 'OK', data: d }) }
    db = { readData: async () => ({ status: 'NOTOK', reason: 'none' }) }
    async getAggregatedSettings() {
      return { ...this.data.settings }
    }
    async getExchangeInfo() {
      return {
        pair: PAIR,
        priceAssetPrecision: 2,
        maxOrders: 500,
        baseAsset: { name: 'SOL', minAmount: kind.minBase, step: 0.01 },
        quoteAsset: { name: 'USDT', minAmount: kind.minQuote, step: 0.01 },
      }
    }
    async getUserFee() {
      return { maker: 0.0002, taker: 0.00055 }
    }
    async getLatestPrice() {
      return this.price
    }
    async profitBase() {
      return false
    }
    currentDealFeeIsThirdAssetOnly() {
      return false
    }
    getOrderId(prefix: string) {
      return prefix
    }
    getDeal() {
      return undefined
    }
    findBaseOrderByDeal() {
      return undefined
    }
    async checkBalance() {
      return { status: true, required: 10, available: 300, price: this.price }
    }
    async approveNewDeal() {
      return true
    }
    async blacklistRefusesNewDeal() {
      return false
    }
    async checkInRange() {
      return this.inRange
    }
    async getActiveOrders() {
      return 0
    }
    async checkCooldownStart() {
      return { status: true, time: 0, last: 0, diff: 0, cooldown: 0 }
    }
    async checkCooldownStop() {
      return { status: true, time: 0, last: 0, diff: 0, cooldown: 0 }
    }
    async findOpposingDealHolder() {
      return undefined
    }
    updateDealLastTime() {}
    releaseReduceToAvailableClaim() {}
    async onNewDealSize() {}
    getOpenDeals() {
      return this.openDeals
    }
    /** The deal exists a moment after its order goes out, as on a venue. */
    async placeBaseOrder() {
      seen.placed++
      await new Promise((r) => setTimeout(r, 200))
      this.openDeals = [...this.openDeals, { deal: { _id: `${seen.placed}` } }]
      this.resetPending(this.botId, PAIR)
    }
    handleErrors(m: string) {
      seen.warnings.push(m)
    }
    async processError(...a: any[]) {
      seen.warnings.push(a[5])
    }
    async reportUserRefusal() {}
    startMethod(m: string) {
      if (m === 'openNewDeal') {
        seen.attempts++
      }
      return '1'
    }
    endMethod() {}
    handleLog(m: string) {
      return m
    }
    handleWarn(m: string) {
      return m
    }
    handleDebug(m: string) {
      return m
    }
  }
  for (const m of GRID_SIZING) {
    ;(TestBot.prototype as any)[m] = (MainBot.prototype as any)[m]
  }
  return new (TestBot as any)()
}

describe('a start refused below the exchange minimum is tried again (spec 537)', () => {
  let clock: sinon.SinonFakeTimers
  let previousGetInstance: unknown
  const store = new Map<string, string>()

  before(function () {
    // Two ts-node compiles of the mixins over the bot engine.
    this.timeout(240000)
    previousGetInstance = (RedisClient as any).getInstance
    ;(RedisClient as any).getInstance = async () => ({
      get: async (k: string) => store.get(k) ?? null,
      set: async (k: string, v: string) => {
        store.set(k, v)
      },
      del: async (k: string) => {
        store.delete(k)
      },
    })
    DcaHelper = loadModule('./dcaHelper').default(FakeBase as any)
    ComboHelper = loadModule('./comboHelper').default(
      loadModule('./dcaHelper').default(FakeBase as any),
    )
  })
  after(() => {
    ;(RedisClient as any).getInstance = previousGetInstance
  })
  afterEach(() => {
    clock?.restore()
    store.clear()
  })

  const fake = () => {
    clock = sinon.useFakeTimers({
      now: Date.UTC(2026, 0, 1),
      toFake: ['setTimeout', 'clearTimeout', 'Date'],
    })
  }
  /** One attempt, run to its end. */
  const attempt = async (bot: any, ...args: unknown[]) => {
    const p = bot.openNewDeal(BOT_ID, PAIR, ...args)
    await clock.tickAsync(1_000)
    await p
  }
  const click = (bot: any) => attempt(bot, true, false, 0, undefined, 'manual')

  for (const kind of KINDS) {
    describe(kind.name, () => {
      it('§1.1.1 opens exactly once when the price makes the size large enough', async () => {
        fake()
        const bot = buildBot(kind)
        await attempt(bot)
        expect(bot.seen.placed, 'refused at the high price').to.equal(0)
        expect(bot.seen.warnings).to.have.length(1)

        await clock.tickAsync(3 * RECHECK_MS)
        expect(bot.seen.placed, 'still refused').to.equal(0)

        bot.price = kind.low
        await clock.tickAsync(RECHECK_MS)
        expect(bot.seen.placed).to.equal(1)

        await clock.tickAsync(60 * RECHECK_MS)
        expect(bot.seen.placed, 'and not a second time').to.equal(1)
        expect(bot.openNewDealTimer.size).to.equal(0)
        expect(bot.pendingDeals).to.equal(0)
      })

      it('§1.1.5 / §4.1 keeps checking for hours and warns once', async () => {
        fake()
        const bot = buildBot(kind)
        await attempt(bot)
        await clock.tickAsync(6 * 60 * RECHECK_MS)
        expect(bot.seen.attempts, 'about one a minute').to.be.within(355, 362)
        expect(bot.seen.warnings).to.have.length(1)
        expect(bot.seen.warnings[0]).to.contain(KEEPS_CHECKING)
        expect(bot.seen.warnings[0]).to.not.contain('No deal will start')
      })

      it('§1.1.2 a re-check runs the ordinary gates', async () => {
        fake()
        const bot = buildBot(kind)
        await attempt(bot)
        bot.price = kind.low
        bot.inRange = false
        await clock.tickAsync(RECHECK_MS)
        expect(bot.seen.attempts).to.equal(2)
        expect(bot.seen.placed, 'outside the price range').to.equal(0)
      })

      it('§1.1.3 a re-check that meets a deal close opens one deal', async () => {
        fake()
        const bot = buildBot(kind)
        await attempt(bot)
        bot.price = kind.low
        // The re-check fires (the first attempt used 1 s of the minute)…
        await clock.tickAsync(RECHECK_MS - 1_000)
        // …and while its order is going out, a deal close asks for the slot.
        const afterClose = bot.openNewDeal(BOT_ID, PAIR)
        await clock.tickAsync(10 * RECHECK_MS)
        await afterClose
        expect(bot.seen.placed).to.equal(1)
        expect(bot.openDeals).to.have.length(1)
      })

      it('§1.1.3 a deal opened by another trigger cancels the re-check', async () => {
        fake()
        const bot = buildBot(kind)
        await attempt(bot)
        bot.price = kind.low
        await attempt(bot)
        expect(bot.openNewDealTimer.size).to.equal(0)
        await clock.tickAsync(10 * RECHECK_MS)
        expect(bot.seen.placed).to.equal(1)
      })

      it('§1.1.4 a stopped bot opens nothing', async () => {
        fake()
        const bot = buildBot(kind)
        await attempt(bot)
        expect(bot.openNewDealTimer.size, 'a re-check is armed').to.equal(1)
        bot.price = kind.low
        // The first thing the real `stop()` does; the rest of it needs a
        // database, so it is let fail.
        void bot.stop().catch(() => undefined)
        expect(bot.openNewDealTimer.size).to.equal(0)
        bot.data.status = BotStatusEnum.closed
        await clock.tickAsync(10 * RECHECK_MS)
        expect(bot.seen.placed).to.equal(0)
      })

      it('§4.4 an attempt refused while the bot is stopping arms nothing', async () => {
        fake()
        const bot = buildBot(kind)
        bot.checkInRange = async () => {
          bot.stopsInFlight = 1
          return true
        }
        await attempt(bot)
        expect(bot.seen.warnings).to.have.length(1)
        expect(bot.openNewDealTimer.size).to.equal(0)
      })

      it('§1.1.4 a bot edited to another start condition opens nothing', async () => {
        fake()
        const bot = buildBot(kind)
        await attempt(bot)
        bot.price = kind.low
        bot.data.settings.startCondition = StartConditionEnum.manual
        await clock.tickAsync(10 * RECHECK_MS)
        expect(bot.seen.placed).to.equal(0)
        expect(bot.openNewDealTimer.size).to.equal(0)
      })

      it('§1.1.6 a non-ASAP bot arms nothing and is not told it will', async () => {
        for (const startCondition of [
          StartConditionEnum.ti,
          StartConditionEnum.manual,
          StartConditionEnum.timer,
          StartConditionEnum.tradingviewSignals,
        ]) {
          fake()
          const bot = buildBot(kind, { startCondition })
          await attempt(bot)
          expect(bot.openNewDealTimer.size, startCondition).to.equal(0)
          expect(bot.seen.warnings[0]).to.contain('No deal will start')
          clock.restore()
        }
      })

      it('§1.1.6 / §4.3 a manual start arms nothing of its own', async () => {
        fake()
        const bot = buildBot(kind)
        await click(bot)
        expect(bot.openNewDealTimer.size).to.equal(0)
        expect(bot.seen.warnings[0]).to.contain('No deal will start')
      })

      it('§4.3 a refused click does not end a pending re-check', async () => {
        fake()
        const bot = buildBot(kind)
        await attempt(bot)
        await click(bot)
        expect(bot.openNewDealTimer.size).to.equal(1)
        bot.price = kind.low
        await clock.tickAsync(RECHECK_MS)
        expect(bot.seen.placed).to.equal(1)
      })
    })
  }

  it('§1.1.6 a refused terminal deal still stops the bot and arms nothing', async () => {
    fake()
    const bot = buildBot(KINDS[1], { type: DCATypeEnum.terminal })
    bot.stop = () => {
      bot.seen.stops++
    }
    await attempt(bot)
    expect(bot.seen.stops).to.equal(1)
    expect(bot.openNewDealTimer.size).to.equal(0)
  })
})
