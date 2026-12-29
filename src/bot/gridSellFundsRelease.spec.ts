process.env.NODE_ENV = 'testing'

/**
 * Spec 434 §2 (2026-12-23): a spot combo grid sell given up for lack of coins
 * goes back on the exchange as soon as the account has the coins.
 *
 * Before: the give-up gate released only closing orders when the balance
 * arrived, and a given-up level was dropped from the balance-change retry. The
 * sell stayed off the book for up to a week with the coins free, while a sell
 * farther from the price was taken off to make room for it.
 *
 * Drives the real `sendOrderToExchange`, `noteRefusalForGiveUp`,
 * `onAccountBalanceChanged` and `flushMarketClosed` off the prototype, with
 * Redis replaced by a map. Fixture ids are synthetic: this file is public.
 */
import { afterEach, beforeEach, describe, it } from 'mocha'
import { expect } from 'chai'
import {
  BotMarginTypeEnum,
  BotStatusEnum,
  ExchangeEnum,
  StatusEnum,
} from '../../types'
import MainBot from './main'
import RedisClient from '../db/redis'
import { MathHelper } from '../utils/math'
import { RefusalGiveUp } from './refusalGiveUp'

const H = 60 * 60 * 1000
const D = 24 * H
const REASON = 'Insufficient balance'

const store = new Map<string, string>()
let seq = 0
const makeOrder = (price: string, over: Record<string, unknown> = {}) => ({
  clientOrderId: `CMB-GR-${++seq}`,
  symbol: 'COINUSDT',
  baseAsset: 'COIN',
  quoteAsset: 'USDT',
  side: 'SELL',
  type: 'LIMIT',
  status: 'NEW',
  orderId: '-1',
  origQty: '1',
  price,
  origPrice: price,
  exchange: ExchangeEnum.bitget,
  typeOrder: 'dealGrid',
  dealId: '000000000000000000000d50',
  minigridId: 'mg1',
  botId: 'b',
  reduceOnly: false,
  ...over,
})

/** A level of a spot grid bot: no deal, no minigrid. */
const makeGridOrder = (price: string, over: Record<string, unknown> = {}) =>
  makeOrder(price, {
    clientOrderId: `GRID-RO-${++seq}`,
    typeOrder: 'regular',
    dealId: undefined,
    minigridId: undefined,
    ...over,
  })

const makeBot = (opts: { free: number; futures?: boolean }) => {
  const bot: any = Object.create(MainBot.prototype)
  const wallet = { free: opts.free }
  const venue: string[] = []
  const notices: string[] = []
  Object.assign(bot, {
    botId: 'b',
    userId: 'u1',
    wallet,
    venue,
    notices,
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
      settings: { leverage: 1, marginType: BotMarginTypeEnum.cross },
      flags: [],
    },
    exchange: {
      openOrder: async (req: any) => {
        venue.push(`${req.price}`)
        if (wallet.free < 1) {
          return { status: StatusEnum.notok, reason: REASON, data: null }
        }
        wallet.free -= 1
        return {
          status: StatusEnum.ok,
          reason: null,
          data: { ...req, clientOrderId: req.newClientOrderId, status: 'NEW' },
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
    startMethod: () => 'id',
    endMethod: () => undefined,
    handleLog: () => undefined,
    handleWarn: () => undefined,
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
    checkAssets: async () =>
      new Map([['COIN', { free: wallet.free, locked: 0 }]]),
    spendableForNotEnoughBalance: async (_a: string, free: number) => free,
    convertOrderExecutedQty: async (o: any) => o.executedQty,
    getUserFee: async () => ({ maker: 0.001, taker: 0.001 }),
    getExchangeInfo: async () => ({
      priceAssetPrecision: 2,
      baseAsset: { name: 'COIN', maxMarketAmount: 1e12, precision: 0 },
      quoteAsset: { name: 'USDT', minAmount: 1, precision: 2 },
    }),
    postUserNotice: async (m: string) => void notices.push(m),
    replacesVenueCancel: () => true,
    shouldProceed: () => true,
    resumeBalanceRefusalSpell: async () => undefined,
    persistBalanceRefusalSpell: async () => undefined,
    // The combo engine places the level again under a new client id.
    replaceVenueCanceled: async (o: any) => {
      await bot.sendOrderToExchange(
        makeOrder(o.origPrice, {
          side: o.side,
          typeOrder: o.typeOrder,
          dealId: o.dealId,
          minigridId: o.minigridId,
        }),
      )
      return true
    },
    scheduleMarketClosedRetry: (_b: string, delay: number) => {
      bot.retryDelay = delay
      if (delay === 0) {
        bot.pass = bot.flushMarketClosed()
      }
    },
  })
  for (const [name, value] of Object.entries({
    isBitget: true,
    futures: !!opts.futures,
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

/** Refused for balance for two days, last an hour ago: past the 24 h limit. */
const giveUp = async (order: any, free?: number) => {
  for (const at of [Date.now() - 2 * D, Date.now() - H]) {
    await RefusalGiveUp.record(
      'b',
      order,
      { cls: 'balance', reason: REASON, exchangeUUID: 'u', free },
      at,
    )
  }
}

const balanceIs = async (bot: any, free: number) => {
  bot.wallet.free = free
  await bot.onAccountBalanceChanged('COIN', free)
  await bot.pass
}

describe('a spot grid sell given up for lack of coins (spec 434 §2)', () => {
  let original: any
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

  it('is sent by the next placement pass once the coins are free', async () => {
    const bot = makeBot({ free: 1.46 })
    const o = makeOrder('55.19')
    await giveUp(o)
    await bot.sendOrderToExchange(o)
    expect(bot.venue).to.deep.equal(['55.19'])
  })

  it('is sent when the balance arrives, with no placement pass', async () => {
    const bot = makeBot({ free: 0.28 })
    const o = makeOrder('55.19')
    await giveUp(o, 0.28)
    await bot.sendOrderToExchange(o)
    expect(bot.venue, 'still short: not sent').to.deep.equal([])
    await balanceIs(bot, 0.5)
    expect(bot.venue, 'still short: not sent').to.deep.equal([])
    await balanceIs(bot, 1.28)
    expect(bot.venue).to.deep.equal(['55.19'])
    expect(bot.fundsWaitingLevels?.size ?? 0).to.equal(0)
  })

  it('the coins go to the sells nearest the price first', async () => {
    const bot = makeBot({ free: 0.28 })
    for (const p of ['58.81', '55.19', '55.87']) {
      const o = makeOrder(p)
      await giveUp(o, 0.28)
      await bot.sendOrderToExchange(o)
    }
    await balanceIs(bot, 2.28)
    expect(bot.venue).to.deep.equal(['55.19', '55.87'])
    expect(bot.fundsWaitingLevels?.size).to.equal(1)
  })

  it('giving a level up keeps it reachable, with no timed retry', async () => {
    const bot = makeBot({ free: 0.28 })
    const o = makeOrder('55.19')
    await RefusalGiveUp.record(
      'b',
      o,
      { cls: 'balance', reason: REASON, exchangeUUID: 'u', free: 0.28 },
      Date.now() - 25 * H,
    )
    await bot.sendOrderToExchange(o)
    expect(bot.venue).to.deep.equal(['55.19'])
    expect(bot.marketClosedOrders?.size ?? 0, 'not retried').to.equal(0)
    expect(bot.retryDelay).to.equal(undefined)
    expect(bot.notices).to.have.length(1)
    expect(bot.notices[0]).to.contain('55.19')
    expect(bot.notices[0]).to.contain('sent again as soon as')
    await balanceIs(bot, 1.28)
    expect(bot.venue).to.deep.equal(['55.19', '55.19'])
  })

  it('one notice names every sell of the deal still waiting for coins', async () => {
    const bot = makeBot({ free: 0.28 })
    const near = makeOrder('55.19')
    const next = makeOrder('55.87')
    for (const o of [near, next]) {
      await RefusalGiveUp.record(
        'b',
        o,
        { cls: 'balance', reason: REASON, exchangeUUID: 'u', free: 0.28 },
        Date.now() - 25 * H,
      )
      bot.noteBalanceRefusal(o)
    }
    bot.notices.length = 0
    await bot.noteRefusalForGiveUp(near, REASON, 'Not enough balance')
    await bot.noteRefusalForGiveUp(next, REASON, 'Not enough balance')
    await new Promise((r) => setTimeout(r, 0))
    expect(bot.notices).to.have.length(1)
    expect(bot.notices[0]).to.contain('55.19, 55.87')
  })

  it('refused again on a stale balance: sent when the coins really arrive', async () => {
    const bot = makeBot({ free: 0.28 })
    const o = makeOrder('55.19')
    // The refusal was stored next to a balance that no longer was there.
    await giveUp(o, 1.46)
    await bot.sendOrderToExchange(o)
    await balanceIs(bot, 1.28)
    expect(bot.venue).to.deep.equal(['55.19'])
  })

  it('coins arriving right after a send are not missed: the level waits out the gap', async () => {
    const bot = makeBot({ free: 0.28 })
    const o = makeOrder('55.19')
    await giveUp(o, 0.28)
    await bot.sendOrderToExchange(o)
    const [levelKey] = [...bot.fundsWaitingLevels.keys()]
    bot.balanceChangeClearedAt.set(`level:${levelKey}`, Date.now() - 1000)
    await balanceIs(bot, 1.28)
    expect(bot.venue, 'inside the gap').to.deep.equal([])
    const dueIn = bot.marketClosedDueAt.get(levelKey) - Date.now()
    expect(dueIn).to.be.within(50_000, 60_000)
    await bot.flushMarketClosed(Date.now() + 60_000)
    expect(bot.venue).to.deep.equal(['55.19'])
  })

  it('the same balance never re-sends a refusal it does not explain', async () => {
    const bot = makeBot({ free: 1.46 })
    const o = makeOrder('55.19')
    await giveUp(o, 1.46)
    await bot.sendOrderToExchange(o)
    await balanceIs(bot, 1.46)
    expect(bot.venue).to.deep.equal([])
  })

  it('grid buys, DCA orders, futures and other refusals stay given up', async () => {
    const cases: [any, any][] = [
      [
        makeBot({ free: 100 }),
        makeOrder('55', { side: 'BUY', baseAsset: 'X', quoteAsset: 'COIN' }),
      ],
      [makeBot({ free: 100 }), makeOrder('55', { typeOrder: 'dealRegular' })],
      [makeBot({ free: 100, futures: true }), makeOrder('55')],
      [
        makeBot({ free: 100 }),
        makeGridOrder('55', {
          side: 'BUY',
          baseAsset: 'X',
          quoteAsset: 'COIN',
        }),
      ],
      [makeBot({ free: 100, futures: true }), makeGridOrder('55')],
    ]
    for (const [bot, o] of cases) {
      store.clear()
      await giveUp(o, 0.28)
      await bot.sendOrderToExchange(o)
      await balanceIs(bot, 200)
      expect(bot.venue, `${o.typeOrder} ${o.side}`).to.deep.equal([])
      expect(bot.fundsWaitingLevels?.size ?? 0).to.equal(0)
    }
    store.clear()
    const bot = makeBot({ free: 100 })
    const o = makeOrder('55')
    for (const at of [Date.now() - 2 * D, Date.now() - H]) {
      await RefusalGiveUp.record(
        'b',
        o,
        { cls: 'auth', reason: 'dead key', exchangeUUID: 'u' },
        at,
      )
    }
    await bot.sendOrderToExchange(o)
    await balanceIs(bot, 200)
    expect(bot.venue).to.deep.equal([])
  })

  describe('of a spot grid bot, which has no deal', () => {
    it('is sent by the next placement pass once the coins are free', async () => {
      const bot = makeBot({ free: 3.1 })
      // Stored before the balance was kept with the refusal.
      for (const p of ['51.08', '52.18', '53.31']) {
        const o = makeGridOrder(p)
        await giveUp(o)
        await bot.sendOrderToExchange(o)
      }
      expect(bot.venue).to.deep.equal(['51.08', '52.18', '53.31'])
    })

    it('is sent when the balance arrives, nearest the price first, as far as the coins reach', async () => {
      const bot = makeBot({ free: 0.1 })
      for (const p of ['53.31', '51.08', '52.18']) {
        const o = makeGridOrder(p)
        await giveUp(o, 0.1)
        await bot.sendOrderToExchange(o)
      }
      await balanceIs(bot, 0.5)
      expect(bot.venue, 'still short: not sent').to.deep.equal([])
      await balanceIs(bot, 2.1)
      expect(bot.venue).to.deep.equal(['51.08', '52.18'])
      expect(bot.fundsWaitingLevels?.size).to.equal(1)
    })

    it('the same balance never re-sends the refusal', async () => {
      const bot = makeBot({ free: 1.46 })
      const o = makeGridOrder('51.08')
      await giveUp(o, 1.46)
      await bot.sendOrderToExchange(o)
      await balanceIs(bot, 1.46)
      expect(bot.venue).to.deep.equal([])
    })

    it('giving levels up says they return with the coins, and arms no retry', async () => {
      const bot = makeBot({ free: 0.1 })
      const o = makeGridOrder('51.08')
      await RefusalGiveUp.record(
        'b',
        o,
        { cls: 'balance', reason: REASON, exchangeUUID: 'u', free: 0.1 },
        Date.now() - 25 * H,
      )
      await bot.sendOrderToExchange(o)
      expect(bot.venue).to.deep.equal(['51.08'])
      expect(bot.marketClosedOrders?.size ?? 0, 'not retried').to.equal(0)
      expect(bot.retryDelay).to.equal(undefined)
      expect(bot.notices).to.have.length(1)
      expect(bot.notices[0]).to.contain('51.08')
      expect(bot.notices[0]).to.contain('sent again as soon as')
      await balanceIs(bot, 1.1)
      expect(bot.venue).to.deep.equal(['51.08', '51.08'])
    })
  })
})
