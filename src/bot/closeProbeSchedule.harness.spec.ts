process.env.NODE_ENV = 'testing'

/**
 * Spec 510: the 6-hourly retry of a refused closing order reaches the exchange.
 *
 * Fixture: a SHORT spot deal whose take profit BUY sits above the market. The
 * venue refuses that price on its band, and refuses the re-priced order for
 * balance. Drives the REAL `sendOrderToExchange`, give-up gate and missing
 * take-profit schedule over a Map-backed fake Redis. Synthetic ids.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before, beforeEach, after, afterEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import sinon from 'sinon'
import {
  BotStatusEnum,
  DCADealStatusEnum,
  ExchangeEnum,
  StatusEnum,
  TypeOrderEnum,
} from '../../types'
import MainBot from './main'
import RedisClient from '../db/redis'
import { MathHelper } from '../utils/math'
import { VenuePriceBand } from './outOfBandRetry'
import { StoppedPairs } from './tradingStopped'
import { RefusalGiveUp, refusalIdentity } from './refusalGiveUp'

type Row = Record<string, any>
const MIN = 60 * 1000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const NOW = Date.UTC(2026, 0, 20)
const BOT = 'bot-1'
const DEAL = 'deal-1'
const TP_PRICE = 1.578
const MARKET = 1.4823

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

let seq = 0
const takeProfit = (over: Row = {}): Row => ({
  clientOrderId: `D-TP-${seq++}`,
  symbol: 'AAAUSDT',
  side: 'BUY',
  type: 'LIMIT',
  status: 'NEW',
  orderId: '-1',
  origQty: '8.1',
  price: `${TP_PRICE}`,
  origPrice: `${TP_PRICE}`,
  exchange: ExchangeEnum.bybit,
  typeOrder: TypeOrderEnum.dealTP,
  dealId: DEAL,
  ...over,
})
const spellKey = `rg:sp:${refusalIdentity(BOT, takeProfit() as any)}`

/** A spell in the 6-hour stage, last refused `ago` before now. */
const seedSpell = (ago: number, age = 5 * DAY, over: Row = {}) =>
  store.set(
    spellKey,
    JSON.stringify({
      firstAt: Date.now() - age,
      lastAt: Date.now() - ago,
      attempts: 9,
      cls: 'balance',
      stage: 'probing',
      reason: 'Not enough balance',
      close: true,
      exchangeUUID: '',
      ...over,
    }),
  )

const bandThenBalance = async (req: any) => ({
  status: StatusEnum.notok,
  reason:
    +req.price > 1.53
      ? 'Buy order price cannot be higher than 1.53USDT.'
      : 'Not enough balance',
  data: null,
})
const accept = async (req: any) => ({
  status: StatusEnum.ok,
  reason: null,
  data: {
    clientOrderId: req.newClientOrderId,
    symbol: req.symbol,
    side: req.side,
    type: 'LIMIT',
    price: `${req.price}`,
    origQty: `${req.quantity}`,
    orderId: `v-${seq++}`,
    status: 'NEW',
    executedQty: '0',
    cummulativeQuoteQty: '0',
    fills: [],
  },
})

describe('the 6-hourly retry of a refused close (spec 510)', () => {
  let previousGetInstance: unknown
  let DCA: any
  let clock: sinon.SinonFakeTimers

  before(function () {
    this.timeout(180000)
    previousGetInstance = (RedisClient as any).getInstance
    DCA = createRequire(__filename)('./dcaHelper').default(MainBot)
  })
  after(() => {
    ;(RedisClient as any).getInstance = previousGetInstance
  })
  beforeEach(() => {
    store.clear()
    VenuePriceBand.resetCache()
    ;(RedisClient as any).getInstance = async () => fakeRedis
    ;(StoppedPairs.getInstance() as any).has = async () => false
    clock = sinon.useFakeTimers({
      now: NOW,
      toFake: ['setTimeout', 'clearTimeout', 'Date'],
    })
  })
  afterEach(() => {
    clock.restore()
    delete (StoppedPairs.getInstance() as any).has
  })

  const build = (ledger = new Map<string, string>()) => {
    const bot: any = Object.create(DCA.prototype)
    const rows = new Map<string, Row>()
    const ok = async () => ({
      status: StatusEnum.ok,
      reason: null,
      data: { result: null },
    })
    const deal: Row = {
      _id: DEAL,
      status: DCADealStatusEnum.open,
      strategy: 'SHORT',
      symbol: { symbol: 'AAAUSDT' },
      lastPrice: MARKET,
      avgPrice: 1.6,
      initialPrice: 1.6,
    }
    const live: Row = { deal, initialOrders: [] }
    Object.assign(bot, {
      botId: BOT,
      userId: 'user-1',
      botType: 'dca',
      orders: new Map(),
      ordersKeys: new Set(),
      canceledMap: new Map(),
      unknownOrderInFlight: new Map(),
      math: new MathHelper(),
      missingTpRearm: new Map(),
      live,
      venueCalls: [] as Row[],
      warns: [] as string[],
      venue: bandThenBalance,
      ordersDb: {
        readData: ok,
        createData: async (d: Row) => {
          rows.set(d.clientOrderId, { ...d })
          return { status: StatusEnum.ok, reason: null, data: { result: d } }
        },
        updateData: ok,
        deleteManyData: ok,
      },
      data: {
        exchange: ExchangeEnum.bybit,
        exchangeUUID: '',
        status: BotStatusEnum.open,
        paperContext: false,
        settings: { futures: false },
        flags: [],
      },
      exchange: {
        openOrder: async (req: any) => {
          bot.venueCalls.push({ price: +req.price, at: Date.now() })
          return bot.venue(req)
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
      sharedStream: { addOrder: () => undefined, removeOrder: () => undefined },
      botEventDb: { createData: ok },
      startMethod: () => 'id',
      endMethod: () => undefined,
      handleLog: () => undefined,
      handleWarn: (m: string) => {
        bot.warns.push(m)
      },
      handleDebug: () => undefined,
      handleErrors: () => undefined,
      handleOrderErrors: () => undefined,
      processError: async () => undefined,
      postUserNotice: async () => undefined,
      updateData: () => undefined,
      emit: () => undefined,
      setOrdersToRedis: () => undefined,
      setOrderByStatus: () => undefined,
      removeOrderByStatus: () => undefined,
      setOrderByDeal: () => undefined,
      removeOrderByDeal: () => undefined,
      markDealStartBlocked: async () => undefined,
      needToSendOrder: () => true,
      isComplianceGateable: () => false,
      isErrorNotEnoughBalance: (r: string) => /balance/i.test(r),
      getErrorSubType: (r: string) =>
        /order price cannot be/i.test(r) ? 'Order price' : null,
      getNotEnoughOrdersIdByOrder: () => 'k',
      convertOrderExecutedQty: async (o: any) => o.executedQty,
      getUserFee: async () => ({ maker: 0.001, taker: 0.001 }),
      getExchangeInfo: async () => ({
        priceAssetPrecision: 4,
        baseAsset: { maxMarketAmount: 1e12, precision: 2, step: 0.01 },
        quoteAsset: { minAmount: 1, precision: 8 },
      }),
      getLatestPrice: async () => MARKET,
      spotCloseFunds: async () => null,
      shouldProceed: () => true,
      checkGivenUpTpShortfall: () => undefined,
      holdForTokenRatioChange: async () => false,
      holdForSpotShortfall: async () => false,
      isDealForTPLevelCheck: async () => false,
      dealBookRebuildInFlight: () => false,
      getDeal: (id: string) => (id === DEAL ? bot.live : undefined),
      getOrdersByStatusAndDealId: ({ status }: { status: string[] }) =>
        [...bot.orders.values()].filter((o: Row) =>
          [status].flat().includes(o.status),
        ),
      getTPOrder: async () => [takeProfit()],
      placeOrders: async (_b: string, _s: string, id: string, o: any) => {
        for (const n of o.new) {
          await bot.sendOrderToExchange({ ...n }, true)
        }
        await bot.noteTpCoverageAfterPlacement(id)
      },
      missingTpGiveUpLedger: () => ({
        record: async (p: string[], reason: string) => {
          ledger.set(p.join(':'), reason)
          return { until: 0, reason, interval: 0, attempt: 1 }
        },
        peek: async (p: string[]) =>
          ledger.has(p.join(':'))
            ? { until: 0, reason: '', interval: 0, attempt: 1 }
            : null,
        clear: async (p: string[]) => {
          ledger.delete(p.join(':'))
        },
      }),
    })
    for (const [name, value] of Object.entries({
      isBitget: false,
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

  const place = async (bot: any) => {
    const done = bot.placeOrders(BOT, 'AAAUSDT', DEAL, { new: [takeProfit()] })
    await clock.tickAsync(3000)
    await done
  }
  const used = new Map([[`${BOT}:${DEAL}`, 'missing take profit']])
  const prices = (bot: any) => bot.venueCalls.map((c: Row) => c.price)

  describe('one attempt covers its re-pricing', () => {
    it('§4.1 a band refusal inside a probe is re-priced and reaches the venue once', async () => {
      seedSpell(7 * HOUR)
      const bot = build()
      const done = bot.sendOrderToExchange(takeProfit(), true)
      await clock.tickAsync(5000)
      await done
      expect(prices(bot)).to.have.length(2)
      expect(prices(bot)[0]).to.equal(TP_PRICE)
      expect(prices(bot)[1]).to.be.within(MARKET, 1.53)
      expect(JSON.parse(`${store.get(spellKey)}`).attempts).to.equal(10)
    })

    const ask = (o: Row, now: number) =>
      RefusalGiveUp.decide(BOT, o as any, '', now).then((d) => d.send)

    it('§4.2 the same price, a second re-pricing, another id and a late one are held', async () => {
      const first = takeProfit()
      const moved = { ...first, price: '1.5' }
      seedSpell(7 * HOUR)
      expect(await ask(first, NOW)).to.equal(true)
      expect(await ask(first, NOW + 1)).to.equal(false)
      expect(await ask(takeProfit({ price: '1.5' }), NOW + 2)).to.equal(false)
      expect(await ask(moved, NOW + 3)).to.equal(true)
      expect(await ask({ ...first, price: '1.49' }, NOW + 4)).to.equal(false)
      expect(await ask(moved, NOW + 5)).to.equal(false)

      seedSpell(7 * HOUR)
      expect(await ask(first, NOW)).to.equal(true)
      expect(await ask(moved, NOW + 5 * MIN + 1)).to.equal(false)
    })

    it('§4.3 the re-pricing leaves the 6-hour clock where it was', async () => {
      const first = takeProfit()
      seedSpell(7 * HOUR)
      await ask(first, NOW)
      await ask({ ...first, price: '1.5' }, NOW + MIN)
      expect(await ask(takeProfit(), NOW + 6 * HOUR - 1)).to.equal(false)
      expect(await ask(takeProfit(), NOW + 6 * HOUR)).to.equal(true)
    })
  })

  describe('the attempts are scheduled', () => {
    it('§4.4 §4.7 after five re-sends one goes out every 6 h, and not before', async () => {
      seedSpell(0)
      const bot = build()
      await place(bot)
      await clock.tickAsync(30 * MIN)
      expect(bot.missingTpRearm.get(DEAL).attempt).to.equal(5)
      expect(bot.venueCalls).to.have.length(0)

      await clock.tickAsync(NOW + 6 * HOUR - 1000 - Date.now())
      expect(bot.venueCalls).to.have.length(0)
      await clock.tickAsync(5 * MIN)
      expect(prices(bot)).to.have.length(2)
      const firstAt = bot.venueCalls[0].at
      expect(firstAt).to.be.at.least(NOW + 6 * HOUR)

      await clock.tickAsync(6 * HOUR - 6 * MIN)
      expect(bot.venueCalls).to.have.length(2)
      await clock.tickAsync(10 * MIN)
      expect(bot.venueCalls).to.have.length(4)
      expect(bot.venueCalls[2].at - firstAt).to.be.at.least(6 * HOUR)

      expect(bot.missingTpRearm.get(DEAL).attempt).to.equal(5)
      expect(
        bot.warns.filter((w: string) => /not re-sending again/.test(w)),
      ).to.have.length(1)
    })

    it('§4.5 a restarted worker that finds the give-up record sends it when due', async () => {
      seedSpell(2 * HOUR)
      const bot = build(new Map(used))
      await place(bot)
      expect(bot.venueCalls).to.have.length(0)
      await clock.tickAsync(4 * HOUR - 1 * MIN)
      expect(bot.venueCalls).to.have.length(0)
      await clock.tickAsync(5 * MIN)
      expect(prices(bot)).to.have.length(2)
    })

    it('§4.6 a take profit the venue takes ends the attempts', async () => {
      seedSpell(5 * HOUR)
      const ledger = new Map(used)
      const bot = build(ledger)
      await place(bot)
      bot.venue = accept
      await clock.tickAsync(2 * HOUR)
      expect(bot.venueCalls).to.have.length(1)
      expect(bot.missingTpRearm.size).to.equal(0)
      expect(ledger.size).to.equal(0)
      await clock.tickAsync(2 * DAY)
      expect(bot.venueCalls).to.have.length(1)
    })

    it('§4.6 a deal that closed gets no attempt', async () => {
      seedSpell(5 * HOUR)
      const bot = build(new Map(used))
      await place(bot)
      bot.live.deal.status = DCADealStatusEnum.closed
      await clock.tickAsync(DAY)
      expect(bot.venueCalls).to.have.length(0)
      expect(bot.missingTpRearm.size).to.equal(0)
    })

    it('§4.6 no attempt past 30 days from the first refusal', async () => {
      seedSpell(5 * HOUR, 30 * DAY - 8 * HOUR)
      const bot = build(new Map(used))
      await place(bot)
      await clock.tickAsync(2 * DAY)
      // Due in 1 h and in 7 h; the third would be past the 30 days.
      expect(bot.venueCalls).to.have.length(4)
      expect(bot.venueCalls[3].at).to.be.below(NOW + 8 * HOUR)
    })

    it('§4.6 no refusal spell, no attempt', async () => {
      const bot = build(new Map(used))
      await bot.noteTpCoverageAfterPlacement(DEAL)
      await clock.tickAsync(2 * DAY)
      expect(bot.venueCalls).to.have.length(0)
    })

    it('§4.8 a deal closing another way puts the attempt off', async () => {
      seedSpell(5 * HOUR)
      const bot = build(new Map(used))
      await place(bot)
      bot.live.closeBySl = true
      await clock.tickAsync(2 * HOUR)
      expect(bot.venueCalls).to.have.length(0)
      bot.live.closeBySl = false
      await clock.tickAsync(HOUR)
      expect(bot.venueCalls).to.have.length(2)
    })
  })
})
