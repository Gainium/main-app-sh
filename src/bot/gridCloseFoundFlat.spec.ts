process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec
 * `313.a-futures-grid-close-refused-on-a-flat-position-errors-the-bot`.
 *
 * A futures grid that closes through "stop and sell" chases its position with
 * a reduce-only `GRID-TP` close. When the venue refuses it because there is
 * no position left ("current position is zero, cannot fix reduce-only order
 * qty"), the refusal was reported with `setError` ("Futures position
 * restriction") and the chase kept placing closes. A second chase for the same
 * bot placed a close beside a filling one, which is what made it refused.
 *
 * The helper half drives the REAL `processSellAtStop` / `closeBotByTp` off the
 * mixin (harness from `gridCloseFlatFuturesPosition.spec.ts`, spec 240). The
 * fake `sendGridToExchange` reproduces what `sendOrderToExchange` does with a
 * refusal: ask the bot's hook, report through `handleOrderErrors` unless it
 * claims it, answer nothing. The gate half drives the REAL
 * `sendOrderToExchange` (harness from `gridReduceOnlyRefusal.spec.ts`).
 *
 * Run: `npm test` (mocha) from core/, or
 *   env NODE_NO_WARNINGS=1 NODE_ENV=testing TS_NODE_TRANSPILE_ONLY=true \
 *   npx mocha --timeout 200000 --exit -r ts-node/register \
 *   src/bot/gridCloseFoundFlat.spec.ts
 */
import { describe, it, before, beforeEach, after } from 'mocha'
import { expect } from 'chai'
import {
  BotMarginTypeEnum,
  BotType,
  CloseGRIDTypeEnum,
  ExchangeEnum,
  OrderSideEnum,
  PositionSide,
  StatusEnum,
  StrategyEnum,
  TypeOrderEnum,
} from '../../types'
import { MathHelper } from '../utils/math'
import { createRequire } from 'module'
import MainBot from './main'
import RedisClient from '../db/redis'

const USER_ID = '64c33715e3ee8daa34f19dbc'
const ZERO_POSITION =
  'current position is zero, cannot fix reduce-only order qty'

let Helper: any
let seq = 0
const nextBotId = () => `6b04baee00000000000000${`${seq++}`.padStart(2, '0')}`

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

type Answer = (bot: any, grid: any, additional: any) => Promise<any>

/** The venue refuses with `reason`: what `sendOrderToExchange` does with it. */
const refuse =
  (reason: string): Answer =>
  async (bot, grid, additional) => {
    const order = {
      clientOrderId: grid.newClientOrderId,
      symbol: bot.data.settings.pair,
      typeOrder: grid.type,
      reduceOnly: !!additional.reduceOnly,
    }
    const claimed =
      typeof bot.closeRefusedOnFlatPosition === 'function'
        ? await bot.closeRefusedOnFlatPosition(order, reason)
        : false
    if (!claimed) {
      bot.orderErrors.push(reason)
    }
    return undefined
  }

const resting = (side: OrderSideEnum, qty: number) => ({
  clientOrderId: 'GRID-TP',
  orderId: `${seq++}`,
  symbol: 'XUSDT',
  side,
  type: 'LIMIT',
  status: 'NEW',
  typeOrder: TypeOrderEnum.stop,
  price: '0.1',
  origQty: `${qty}`,
  executedQty: '0',
})

const makeBot = (opts: {
  botId?: string
  futures?: boolean
  position?: { side: PositionSide; qty: number; price: number }
  answer?: Answer
  /** What the venue's position endpoint answers (spec 262 probe). */
  venuePositions?: any[] | null
  /** The sweep of resting orders finds the previous close FILLED. */
  sweepFindsFilled?: boolean
}) => {
  const botId = opts.botId ?? nextBotId()
  class TestBot extends Helper {
    public stopped: any[] = []
    public cancelled = 0
    public sent: any[] = []
    public orderErrors: string[] = []
    public botId = botId
    public userId = USER_ID
    public botType = BotType.grid
    public log = false
    public data: any = {
      _id: botId,
      userId: USER_ID,
      exchange: ExchangeEnum.bybitUsdm,
      paperContext: false,
      status: 'open',
      symbol: { symbol: 'XUSDT', baseAsset: 'X', quoteAsset: 'USDT' },
      settings: {
        pair: 'XUSDT',
        futures: opts.futures ?? true,
        coinm: false,
        strategy: StrategyEnum.long,
        profitCurrency: 'quote',
        feeOrder: false,
        tpSlAction: 'stopAndSell',
        slAction: 'stopAndSell',
        tpSlLimit: true,
        slLimit: true,
      },
      feeBalance: 0,
      initialPrice: 0.1,
      initialBalances: { base: 0, quote: 300 },
      currentBalances: { base: 0, quote: 300 },
      position: opts.position ?? {
        side: PositionSide.LONG,
        qty: 76,
        price: 0.1,
      },
      profit: { total: 0, totalUsd: 0, freeTotal: 0, freeTotalUsd: 0 },
    }
    public exchange: any = {
      futures_getPositions: async () =>
        opts.venuePositions === null
          ? { status: StatusEnum.notok, reason: 'down', data: null }
          : {
              status: StatusEnum.ok,
              reason: null,
              data: opts.venuePositions ?? [],
            },
    }
    get futures() {
      return !!this.data?.settings.futures
    }
    get coinm() {
      return false
    }
    get isShort() {
      return this.data.position.side === PositionSide.SHORT
    }
    get allOrders() {
      return []
    }
    getOrdersByStatusAndDealId() {
      return []
    }
    async stop(...args: any[]) {
      this.stopped.push(args)
    }
    async cancelAllOrder() {
      this.cancelled += 1
      if (opts.sweepFindsFilled) {
        // What `processFilledOrder` latches when `settleRestingCloses`
        // (spec 273) finds the previous close FILLED.
        this.stopFilled = true
      }
      return []
    }
    async reportCloseCancelRefused() {}
    async getExchangeInfo() {
      return {
        pair: 'XUSDT',
        priceAssetPrecision: 5,
        baseAsset: { minAmount: 1, step: 1, name: 'X' },
        quoteAsset: { minAmount: 5, step: 0.00001, name: 'USDT' },
      }
    }
    async getLatestPrice() {
      return 0.1
    }
    async sellBaseAmount() {
      return 76
    }
    async sendGridToExchange(grid: any, additional: any) {
      this.sent.push({ grid, additional })
      return opts.answer ? opts.answer(this, grid, additional) : undefined
    }
    async processFilledStop() {}
    async profitAfterPositionClosed() {}
    saveProfitToDb() {}
    async getUserFee() {
      return { maker: 0, taker: 0 }
    }
    async getUsdRate() {
      return 1
    }
    updateProgress() {}
    getOrderId(prefix: string) {
      return `${prefix}-${seq++}`
    }
    updateData() {}
    emit() {}
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    handleErrors() {}
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  const bot = new (TestBot as any)()
  bot.limitRepositionTimeout = 60_000
  return bot
}

const sellAtStop = (bot: any, type = CloseGRIDTypeEnum.closeByLimit) =>
  bot.processSellAtStop(type)

const clearTimers = (bot: any) => {
  for (const t of ['closeOrderTimer', 'limitTimer', 'enterMarketTimer']) {
    if (bot[t]) clearTimeout(bot[t])
  }
}

describe('spec 313: a futures grid close refused on a flat position', () => {
  before(function () {
    // One ts-node compile of a 6k-line module over a 10k-line base.
    this.timeout(180000)
    Helper = createRequire(__filename)('./helper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  describe('§4.1 a previous close found FILLED ends the chase (§1.1.1)', () => {
    it('the sweep finds it FILLED: no new close, no reposition', async () => {
      const bot = makeBot({ sweepFindsFilled: true })
      await sellAtStop(bot)
      expect(bot.cancelled).to.equal(1)
      expect(bot.sent, 'a new close beside a filled one').to.have.length(0)
      expect(bot.closeOrderTimer ?? null).to.equal(null)
      clearTimers(bot)
    })
    it('it fills while the new close is on the way: no reposition', async () => {
      const bot = makeBot({
        answer: async (b) => {
          b.stopFilled = true
          return undefined
        },
      })
      await sellAtStop(bot)
      expect(bot.sent).to.have.length(1)
      expect(bot.closeOrderTimer ?? null).to.equal(null)
      expect(bot.stopped).to.have.length(0)
      clearTimers(bot)
    })
  })

  describe('§4.2 a refusal on a flat position is the close finishing (§1.1.2)', () => {
    for (const type of [
      CloseGRIDTypeEnum.closeByLimit,
      CloseGRIDTypeEnum.closeByMarket,
    ]) {
      it(`${type}: no error, position reset, stopped once, no reposition`, async () => {
        const bot = makeBot({ answer: refuse(ZERO_POSITION) })
        await sellAtStop(bot, type)
        expect(bot.sent).to.have.length(1)
        expect(bot.sent[0].additional).to.include({ reduceOnly: true })
        expect(bot.orderErrors, 'reported to the user').to.deep.equal([])
        expect(bot.closeOrderTimer ?? null, 'chase re-armed').to.equal(null)
        expect(bot.stopped).to.have.length(1)
        expect(bot.stopped[0][0]).to.equal(true)
        expect(bot.data.position.qty).to.equal(0)
        clearTimers(bot)
      })
    }
    it('an unreadable venue keeps the venue word: the close is done', async () => {
      const bot = makeBot({
        answer: refuse(ZERO_POSITION),
        venuePositions: null,
      })
      await sellAtStop(bot)
      expect(bot.orderErrors).to.deep.equal([])
      expect(bot.stopped).to.have.length(1)
      clearTimers(bot)
    })
    it('§1.2.2 held on the other side (one-way): still reported, not stopped', async () => {
      const bot = makeBot({
        answer: refuse('reduce-only order has same side with current position'),
        venuePositions: [
          { symbol: 'XUSDT', positionAmt: '-76', positionSide: 'BOTH' },
        ],
      })
      await sellAtStop(bot)
      expect(bot.orderErrors).to.have.length(1)
      expect(bot.stopped).to.have.length(0)
      expect(bot.data.position.qty).to.equal(76)
      expect(bot.closeOrderTimer ?? null).to.not.equal(null)
      clearTimers(bot)
    })
    it('closeBotByTp: the same refusal stops the bot once and arms nothing', async () => {
      const bot = makeBot({ answer: refuse(ZERO_POSITION) })
      bot.orderLimitRepositionTimeout = 60_000
      bot.enterMarketTimeout = 0
      await bot.closeBotByTp(
        bot.botId,
        { symbol: 'XUSDT', price: 0.1, time: 0, volume: 0 },
        { value: 'tp', text: 'tp trigger' },
      )
      expect(bot.sent).to.have.length(1)
      expect(bot.orderErrors).to.deep.equal([])
      expect(bot.limitTimer ?? null, 'close retried').to.equal(null)
      expect(bot.stopped).to.have.length(1)
      expect(bot.data.position.qty).to.equal(0)
      clearTimers(bot)
    })
    it('§1.2.3 the hook claims only a futures reduce-only stop with that reason', async () => {
      const bot = makeBot({})
      const claim = (o: any, reason = ZERO_POSITION) =>
        bot.closeRefusedOnFlatPosition?.(
          {
            clientOrderId: 'GRID-TP-x',
            typeOrder: TypeOrderEnum.stop,
            reduceOnly: true,
            ...o,
          },
          reason,
        ) ?? Promise.resolve(false)
      expect(await claim({ reduceOnly: false }), 'not reduce-only').to.equal(
        false,
      )
      expect(
        await claim({ typeOrder: TypeOrderEnum.regular }),
        'grid level',
      ).to.equal(false)
      expect(
        await claim({}, 'Insufficient balance'),
        'other reason',
      ).to.equal(false)
      const spot = makeBot({ futures: false })
      expect(
        (await spot.closeRefusedOnFlatPosition?.(
          {
            clientOrderId: 'GRID-TP-x',
            typeOrder: TypeOrderEnum.stop,
            reduceOnly: true,
          },
          ZERO_POSITION,
        )) ?? false,
        'spot',
      ).to.equal(false)
    })
  })

  describe('§4.3 one close chase per bot (§1.1.3)', () => {
    it('a chase taken over by another object for the same bot places nothing', async () => {
      const botId = nextBotId()
      const first = makeBot({
        botId,
        answer: async () => resting(OrderSideEnum.sell, 76),
      })
      first.limitRepositionTimeout = 20
      await sellAtStop(first)
      expect(first.sent).to.have.length(1)
      expect(first.closeOrderTimer ?? null).to.not.equal(null)
      const second = makeBot({
        botId,
        answer: async () => resting(OrderSideEnum.sell, 76),
      })
      await sellAtStop(second)
      // First's reposition timer fires now.
      await sleep(80)
      expect(first.sent, 'taken-over chain re-placed').to.have.length(1)
      expect(second.sent).to.have.length(1)
      clearTimers(first)
      clearTimers(second)
    })
    it('a request while a pass is running places nothing extra', async () => {
      let release: () => void = () => undefined
      const gate = new Promise<void>((r) => (release = r))
      const bot = makeBot({
        answer: async () => {
          await gate
          return resting(OrderSideEnum.sell, 76)
        },
      })
      const a = sellAtStop(bot, CloseGRIDTypeEnum.closeByLimit)
      await sleep(5)
      const b = sellAtStop(bot, CloseGRIDTypeEnum.closeByMarket)
      await sleep(5)
      release()
      await Promise.all([a, b])
      expect(bot.cancelled).to.equal(1)
      expect(bot.sent, 'two closes at once').to.have.length(1)
      expect(bot.closeOrderTimer ?? null).to.not.equal(null)
      clearTimers(bot)
    })
  })

  describe('§4.5 an open position is still chased as before (§1.2.1)', () => {
    it('a refusal for another reason re-arms the reposition', async () => {
      const bot = makeBot({ answer: refuse('Insufficient balance') })
      await sellAtStop(bot)
      expect(bot.orderErrors).to.deep.equal(['Insufficient balance'])
      expect(bot.closeOrderTimer ?? null).to.not.equal(null)
      expect(bot.stopped).to.have.length(0)
      clearTimers(bot)
    })
    it('a resting close re-arms the reposition', async () => {
      const bot = makeBot({
        answer: async () => resting(OrderSideEnum.sell, 76),
      })
      await sellAtStop(bot)
      expect(bot.sent).to.have.length(1)
      expect(bot.closeOrderTimer ?? null).to.not.equal(null)
      clearTimers(bot)
    })
  })
})

describe('spec 394: a grid close refused against an opposite net position', () => {
  const SAME_SIDE = 'reduce-only order has same side with current position'
  const shortHeld = [
    { symbol: 'XUSDT', positionAmt: '-76', positionSide: 'BOTH' },
  ]
  const spyBot = (venuePositions: any[], reason = SAME_SIDE) => {
    const bot = makeBot({ answer: refuse(reason), venuePositions })
    bot.warns = [] as string[]
    bot.handleWarn = (m: string) => bot.warns.push(m)
    bot.delays = [] as number[]
    bot.retrySellAtStop = (_type: unknown, d?: number) =>
      bot.delays.push(d ?? bot.limitRepositionTimeout)
    return bot
  }
  it('§4.2 the wait starts at 1 min, doubles, and stops at 15 min', () => {
    const { heldAgainstCloseDelay } = createRequire(__filename)(
      './gridCloseHeldAgainst',
    )
    expect([1, 2, 3, 4, 5, 6, 50].map(heldAgainstCloseDelay)).to.deep.equal([
      60_000, 120_000, 240_000, 480_000, 900_000, 900_000, 900_000,
    ])
  })
  it('§1.1.1/§1.1.2 re-tried with a growing wait, the user told once', async () => {
    const bot = spyBot(shortHeld)
    await sellAtStop(bot)
    await bot.sellAtStopPass(CloseGRIDTypeEnum.closeByLimit)
    await bot.sellAtStopPass(CloseGRIDTypeEnum.closeByLimit)
    expect(bot.sent).to.have.length(3)
    expect(bot.delays).to.deep.equal([60_000, 120_000, 240_000])
    expect(bot.warns).to.have.length(1)
    expect(bot.warns[0]).to.match(/net XUSDT position is SHORT/)
    // §1.2.1: still reported, not stopped, position kept.
    expect(bot.orderErrors).to.have.length(3)
    expect(bot.stopped).to.have.length(0)
    expect(bot.data.position.qty).to.equal(76)
    clearTimers(bot)
  })
  it('§1.1.3 a fresh close request is tried at once and starts over', async () => {
    const bot = spyBot(shortHeld)
    await sellAtStop(bot)
    await bot.sellAtStopPass(CloseGRIDTypeEnum.closeByLimit)
    await sellAtStop(bot)
    expect(bot.sent).to.have.length(3)
    expect(bot.delays).to.deep.equal([60_000, 120_000, 60_000])
    expect(bot.warns).to.have.length(2)
    clearTimers(bot)
  })
  it('§1.2.2 a refusal for another reason keeps the 10 s reposition', async () => {
    const bot = spyBot(shortHeld, 'Insufficient balance')
    await sellAtStop(bot)
    expect(bot.delays).to.deep.equal([bot.limitRepositionTimeout])
    expect(bot.warns).to.have.length(0)
    clearTimers(bot)
  })
  it('§1.2.2 the same reason on a flat venue still ends the close', async () => {
    const bot = spyBot([])
    await sellAtStop(bot)
    expect(bot.delays).to.deep.equal([])
    expect(bot.stopped).to.have.length(1)
    clearTimers(bot)
  })
})

// --- §4.4: the real `sendOrderToExchange` gate -----------------------------

const store = new Map<string, string>()
const fakeRedis = {
  get: async (k: string) => store.get(k) ?? null,
  set: async (k: string, v: string) => {
    store.set(k, v)
  },
  del: async (k: string) => {
    store.delete(k)
  },
}

const makeMainBot = (claims: boolean | null) => {
  const bot: any = Object.create(MainBot.prototype)
  const orderErrors: string[] = []
  const rows = new Map<string, any>()
  Object.assign(bot, {
    botId: '6b04baee0000000000000fff',
    userId: USER_ID,
    orders: new Map(),
    ordersKeys: new Set(),
    canceledMap: new Map(),
    unknownOrderInFlight: new Map(),
    math: new MathHelper(),
    orderErrors,
    ordersDb: {
      createData: async (doc: any) => {
        rows.set(doc.clientOrderId, { ...doc })
        return { status: StatusEnum.ok, reason: null, data: { result: doc } }
      },
      updateData: async () => ({
        status: StatusEnum.ok,
        reason: null,
        data: { result: null },
      }),
      deleteManyData: async () => ({
        status: StatusEnum.ok,
        reason: 'Deleted',
        data: null,
      }),
    },
    data: {
      exchange: ExchangeEnum.bybitUsdm,
      exchangeUUID: '',
      paperContext: false,
      settings: {
        leverage: 5,
        marginType: BotMarginTypeEnum.cross,
        futures: true,
      },
      flags: [],
      notEnoughBalance: undefined,
    },
    exchange: {
      openOrder: async () => ({
        status: StatusEnum.notok,
        reason: ZERO_POSITION,
        data: null,
      }),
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
    sharedStream: { addOrder: () => undefined, removeOrder: () => undefined },
    botEventDb: { createData: async () => ({ status: StatusEnum.ok }) },
    startMethod: () => 'id',
    endMethod: () => undefined,
    handleLog: () => undefined,
    handleWarn: () => undefined,
    handleDebug: () => undefined,
    handleErrors: () => undefined,
    handleOrderErrors: (reason: string) => {
      orderErrors.push(reason)
    },
    emit: () => undefined,
    setOrdersToRedis: () => undefined,
    setOrderByStatus: () => undefined,
    removeOrderByStatus: () => undefined,
    setOrderByDeal: () => undefined,
    removeOrderByDeal: () => undefined,
    markDealStartBlocked: async () => undefined,
    needToSendOrder: () => true,
    isComplianceGateable: () => false,
    isErrorNotEnoughBalance: () => false,
    getErrorSubType: () => null,
    getNotEnoughOrdersIdByOrder: () => 'XUSDT-SELL',
    convertOrderExecutedQty: async (o: any) => o.executedQty,
    getUserFee: async () => ({ maker: 0.0002, taker: 0.00055 }),
    getExchangeInfo: async () => ({
      priceAssetPrecision: 5,
      baseAsset: { maxMarketAmount: 1e12, precision: 0 },
      quoteAsset: { minAmount: 5, precision: 2 },
    }),
  })
  if (claims !== null) {
    bot.closeRefusedOnFlatPosition = async () => claims
  }
  for (const [name, value] of Object.entries({
    isBitget: false,
    futures: true,
    coinm: false,
    sizedInContracts: false,
    isRealBinanceFutures: false,
    kucoinFutures: false,
    kucoinFullFutures: false,
    currentLeverage: 5,
    serviceRestart: false,
    secondRestart: false,
    ignoreErrors: false,
  })) {
    Object.defineProperty(bot, name, { value, configurable: true })
  }
  return bot
}

const closeOrder = () => ({
  clientOrderId: `x-test${seq++}GRID-TP`,
  symbol: 'XUSDT',
  side: 'SELL',
  type: 'LIMIT',
  status: 'NEW',
  orderId: '-1',
  origQty: '76',
  price: '0.1',
  origPrice: '0.1',
  exchange: ExchangeEnum.bybitUsdm,
  typeOrder: TypeOrderEnum.stop,
  reduceOnly: true,
  positionSide: 'BOTH',
})

describe('spec 313 §4.4: sendOrderToExchange and the flat-close hook', () => {
  // `RedisClient.getInstance` is one static shared by every spec file in
  // this mocha process: borrow it for this file's cases and hand it back, or
  // the stub leaks into whichever file mocha runs next.
  let previousGetInstance: unknown
  before(() => {
    previousGetInstance = (RedisClient as any).getInstance
  })
  after(() => {
    ;(RedisClient as any).getInstance = previousGetInstance
  })
  beforeEach(() => {
    store.clear()
    ;(RedisClient as any).getInstance = async () => fakeRedis
  })
  it('a refusal the bot claims is not reported', async () => {
    const bot = makeMainBot(true)
    await bot.sendOrderToExchange(closeOrder())
    expect(bot.orderErrors).to.deep.equal([])
  })
  it('§1.2.3 MainBot default: the refusal is reported as before', async () => {
    const bot = makeMainBot(null)
    await bot.sendOrderToExchange(closeOrder())
    expect(bot.orderErrors).to.deep.equal([ZERO_POSITION])
  })
})
