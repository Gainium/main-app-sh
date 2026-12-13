process.env.NODE_ENV = 'testing'

/**
 * Orders refused because the venue's market for the pair is closed: one probe
 * per pair, no bot event per held refusal, and the pair on the event row.
 *
 * Before: a reload or a retry pass sent every held order of a closed pair, one
 * after another, and each refusal wrote its own `Bot warning` event (no pair)
 * on top of the once-per-spell notice. Now the first refusal holds the pair's
 * other orders for {@link MARKET_CLOSED_PROBE_WINDOW_MS} without asking the
 * venue, and a refusal held for a retry writes no event of its own.
 *
 * Drives the REAL `sendOrderToExchange` off the MainBot prototype (harness
 * shape from `postOnlyRefusalRetry.harness.spec.ts`). Ids and pairs are
 * synthetic.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before, after } from 'mocha'
import { expect } from 'chai'
import {
  BotMarginTypeEnum,
  BotStatusEnum,
  ExchangeEnum,
  StatusEnum,
  TypeOrderEnum,
} from '../../../types'
import MainBot from '../main'
import RedisClient from '../../db/redis'
import { MathHelper } from '../../utils/math'
import { marketClosed } from '../utils'
import {
  MARKET_CLOSED_PROBE_WINDOW_MS,
  closedPairReason,
} from '../marketClosedRetry'

const CLOSED =
  'Bitget is not accepting orders on RXYZUSDT right now: the market is closed for this stock token.'

const level = (n: number, over: Record<string, unknown> = {}): any => ({
  clientOrderId: `CMB-CP-level-${n}`,
  symbol: 'RXYZUSDT',
  dealId: 'deal-a',
  botId: 'bot',
  typeOrder: TypeOrderEnum.dealRegular,
  dcaLevel: n,
  status: 'NEW',
  type: 'LIMIT',
  side: 'BUY',
  origQty: '0.3',
  executedQty: '0',
  price: `${150 - n}`,
  origPrice: `${150 - n}`,
  baseAsset: 'RXYZ',
  quoteAsset: 'USDT',
  orderId: '-1',
  exchange: ExchangeEnum.bitget,
  reduceOnly: false,
  ...over,
})

const settle = () => new Promise((r) => setImmediate(r))

describe('closed-market probe window', () => {
  it('names the refusal inside the window and forgets it after', () => {
    const refusals = new Map([['RXYZUSDT', { at: 1_000, reason: CLOSED }]])
    expect(closedPairReason(refusals, 'RXYZUSDT', 1_000 + 10)).to.equal(CLOSED)
    expect(closedPairReason(refusals, 'RABCUSDT', 1_000 + 10)).to.equal(null)
    expect(
      closedPairReason(
        refusals,
        'RXYZUSDT',
        1_000 + MARKET_CLOSED_PROBE_WINDOW_MS,
      ),
    ).to.equal(null)
    expect(refusals.size).to.equal(0)
  })
})

describe('closed market: one probe per pair, no event per held refusal', () => {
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
  const originalGetInstance = RedisClient.getInstance
  before(() => {
    ;(RedisClient as any).getInstance = async () => fakeRedis
  })
  after(() => {
    ;(RedisClient as any).getInstance = originalGetInstance
  })

  const makeMainBot = (
    answer: (o: any) => { reason: string; subType: string | null } | null,
    opts: { replaces?: boolean } = {},
  ) => {
    const bot: any = Object.create(MainBot.prototype)
    const venueCalls: string[] = []
    const orderErrors: { id: string; setEvent: boolean | undefined }[] = []
    const notices: string[] = []
    const marks = new Set<string>()
    Object.assign(bot, {
      botId: 'bot',
      userId: 'user',
      orders: new Map(),
      ordersKeys: new Set(),
      canceledMap: new Map(),
      unknownOrderInFlight: new Map(),
      math: new MathHelper(),
      venueCalls,
      orderErrors,
      notices,
      notEnoughBalanceThreshold: 10,
      notEnoughBalanceLogPrefix: 'NOB |',
      data: {
        exchange: ExchangeEnum.bitget,
        exchangeUUID: '',
        paperContext: false,
        status: BotStatusEnum.open,
        settings: { leverage: 1, marginType: BotMarginTypeEnum.cross },
        flags: [],
        notEnoughBalance: { orders: {} },
      },
      exchange: {
        openOrder: async (o: any) => {
          venueCalls.push(o.newClientOrderId ?? o.clientOrderId)
          const refused = answer(o)
          return refused
            ? { status: StatusEnum.notok, reason: refused.reason, data: null }
            : {
                status: StatusEnum.ok,
                reason: null,
                data: {
                  ...o,
                  orderId: `ex-${venueCalls.length}`,
                  status: 'NEW',
                  executedQty: '0',
                },
              }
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
      noticeSpells: {
        async touch(botId: string, key: string) {
          const had = marks.has(`${botId}:${key}`)
          marks.add(`${botId}:${key}`)
          return had
        },
      },
      startMethod: () => 'id',
      endMethod: () => undefined,
      handleLog: () => undefined,
      handleWarn: () => undefined,
      handleDebug: () => undefined,
      handleErrors: () => undefined,
      handleOrderErrors: (
        _e: unknown,
        o: any,
        _m: string,
        _s: string,
        _se: boolean,
        _sd: boolean,
        setEvent?: boolean,
      ) => {
        orderErrors.push({ id: o.clientOrderId, setEvent })
      },
      postUserNotice: async (m: string) => {
        notices.push(m)
      },
      scheduleMarketClosedRetry: () => undefined,
      replacesVenueCancel: () => opts.replaces ?? true,
      updateData: () => undefined,
      updateNotEnoughBalanceErrors: async () => undefined,
      emit: () => undefined,
      setOrdersToRedis: () => undefined,
      setOrderByStatus: () => undefined,
      removeOrderByStatus: () => undefined,
      setOrderByDeal: () => undefined,
      removeOrderByDeal: () => undefined,
      markDealStartBlocked: async () => undefined,
      markDealOrderBlocked: async () => undefined,
      needToSendOrder: () => true,
      isComplianceGateable: () => false,
      getErrorSubType: (r: string) =>
        r === CLOSED ? marketClosed : r ? 'Order params' : null,
      convertOrderExecutedQty: async (o: any) => o.executedQty,
      getUserFee: async () => ({ maker: 0.001, taker: 0.001 }),
      getExchangeInfo: async () => ({
        priceAssetPrecision: 2,
        baseAsset: { maxMarketAmount: 1e12, precision: 4 },
        quoteAsset: { minAmount: 1, precision: 2 },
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

  const closedAll = () => ({ reason: CLOSED, subType: marketClosed })

  it('sends one probe per pair and holds the rest without asking the venue', async () => {
    store.clear()
    const bot = makeMainBot(closedAll)
    for (const n of [2, 3, 4, 5]) {
      await bot.sendOrderToExchange(level(n))
    }
    await bot.sendOrderToExchange(
      level(2, {
        symbol: 'RABCUSDT',
        dealId: 'deal-b',
        clientOrderId: 'CMB-CP-abc-2',
      }),
    )
    await settle()
    expect(bot.venueCalls).to.have.length(2)
    // Every level is held for the retry pass, sent or not.
    expect(bot.marketClosedOrders.size).to.equal(5)
    // One notice per pair.
    expect(bot.notices).to.have.length(2)
  })

  it('writes no bot event for a refusal held for retry', async () => {
    store.clear()
    const bot = makeMainBot(closedAll)
    for (const n of [2, 3, 4]) {
      await bot.sendOrderToExchange(level(n))
    }
    // Only the probe reaches the error path, and without an event.
    expect(bot.orderErrors).to.deep.equal([
      { id: 'CMB-CP-level-2', setEvent: false },
    ])
  })

  it('probes again once the window after the last refusal is over', async () => {
    store.clear()
    const bot = makeMainBot(closedAll)
    await bot.sendOrderToExchange(level(2))
    bot.marketClosedPairs.get('RXYZUSDT').at -= MARKET_CLOSED_PROBE_WINDOW_MS
    await bot.sendOrderToExchange(level(3))
    expect(bot.venueCalls).to.have.length(2)
  })

  it('sends the rest when the probe is accepted', async () => {
    store.clear()
    const bot = makeMainBot(() => null)
    for (const n of [2, 3, 4]) {
      await bot.sendOrderToExchange(level(n))
    }
    expect(bot.venueCalls).to.have.length(3)
    expect(bot.marketClosedOrders?.size ?? 0).to.equal(0)
  })

  it('does not gate an order type the engine does not place back', async () => {
    store.clear()
    const bot = makeMainBot(closedAll, { replaces: false })
    for (const n of [2, 3]) {
      await bot.sendOrderToExchange(level(n))
    }
    expect(bot.venueCalls).to.have.length(2)
    // Not held, so the refusal keeps its own event.
    expect(bot.orderErrors.map((e: any) => e.setEvent)).to.deep.equal([
      true,
      true,
    ])
  })
})

describe('handleErrors event names the pair', () => {
  it('stamps symbol on the bot event row', async () => {
    const rows: any[] = []
    const bot: any = Object.create(MainBot.prototype)
    Object.assign(bot, {
      botId: 'bot',
      userId: 'user',
      botType: 'combo',
      data: { paperContext: false, settings: {} },
      botEventDb: {
        createData: async (r: any) => {
          rows.push(r)
          return { status: StatusEnum.ok }
        },
      },
      getErrorSubType: () => 'Order params',
      processError: () => undefined,
      updateData: () => undefined,
      emit: () => undefined,
    })
    Object.defineProperty(bot, 'ignoreErrors', {
      value: false,
      configurable: true,
    })
    await bot.handleErrors(
      'some refusal',
      'limitOrders()',
      'step',
      false,
      true,
      true,
      false,
      'RXYZUSDT',
    )
    expect(rows).to.have.length(1)
    expect(rows[0].symbol).to.equal('RXYZUSDT')
  })
})
