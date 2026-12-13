process.env.NODE_ENV = 'testing'

/**
 * Spec 418: an order refused for funds is retried as soon as the account's
 * balance can pay for it, instead of after the cooldown window.
 *
 * Bot cases drive the REAL `onAccountBalanceChanged`, `userStreamInfoCb` and
 * `sendOrderToExchange` off the prototype, with the cooldown's Redis replaced
 * by an in-memory map (same harness as restartDealBalanceCooldown.spec.ts).
 * Fixture ids are synthetic — this file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before, after, beforeEach } from 'mocha'
import { expect } from 'chai'
import { StatusEnum, ExchangeEnum, BotMarginTypeEnum } from '../../types'
import MainBot from './main'
import RedisClient from '../db/redis'
import { MathHelper } from '../utils/math'
import { marketClosedLevelKey } from './marketClosedRetry'
import {
  BalanceChangeAnnouncer,
  balanceAccountUuids,
  formatBalanceChange,
  parseBalanceChange,
} from '../utils/balanceChangeAnnouncer'

const BOT_ID = '000000000000000000000b18'
const SYMBOL = 'BLUR-USDC'
const KEY = `${SYMBOL}@BUY`
const COOLDOWN_KEY = `nb:cd:${BOT_ID}:${KEY}`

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

let clientSeq = 0
const makeOrder = () => ({
  clientOrderId: `D-RO-test${++clientSeq}`,
  symbol: SYMBOL,
  baseAsset: 'BLUR',
  quoteAsset: 'USDC',
  side: 'BUY',
  type: 'LIMIT',
  status: 'NEW',
  orderId: '-1',
  origQty: '9587',
  price: '0.014877',
  origPrice: '0.014877',
  exchange: ExchangeEnum.coinbase,
  typeOrder: 'dealRegular',
  dealId: '000000000000000000000d50',
  botId: BOT_ID,
  reduceOnly: false,
})

/** A bot whose guard for BLUR-USDC@BUY is armed and inside its cooldown. */
const makeBot = (openOrder: () => Promise<any>) => {
  const bot: any = Object.create(MainBot.prototype)
  const venueCalls: any[] = []
  const logs: string[] = []
  const updates: any[] = []
  Object.assign(bot, {
    botId: BOT_ID,
    userId: '000000000000000000000a50',
    orders: new Map(),
    ordersKeys: new Set(),
    canceledMap: new Map(),
    unknownOrderInFlight: new Map(),
    math: new MathHelper(),
    venueCalls,
    logs,
    updates,
    balanceChangeClearedAt: new Map(),
    balanceChangeUnresolved: new Set(),
    refusedSinceBalanceClear: new Set(),
    lastUserStreamInfoAt: 0,
    userStreamRepairPending: false,
    ackUserStreamInfo: () => undefined,
    notEnoughBalanceThreshold: 10,
    notEnoughBalanceLogPrefix: 'NOB |',
    data: {
      exchange: ExchangeEnum.coinbase,
      exchangeUUID: '',
      paperContext: false,
      settings: { leverage: 1, marginType: BotMarginTypeEnum.cross },
      flags: [],
      notEnoughBalance: {
        keyVersion: 2,
        thresholdPassed: true,
        thresholdPassedTime: Date.now() - 60_000,
        orders: { [KEY]: 11 },
        refusedRequired: { [KEY]: 140 },
        refusedRequiredMax: { [KEY]: 145 },
      },
    },
    exchange: {
      openOrder: async (req: any) => {
        venueCalls.push(req)
        return openOrder()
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
    handleLog: (m: string) => logs.push(m),
    handleWarn: (m: string) => logs.push(`WARN ${m}`),
    handleDebug: () => undefined,
    handleErrors: () => undefined,
    handleOrderErrors: () => undefined,
    updateData: (d: any) => updates.push(d),
    emit: () => undefined,
    setOrdersToRedis: () => undefined,
    setOrderByStatus: () => undefined,
    removeOrderByStatus: () => undefined,
    setOrderByDeal: () => undefined,
    removeOrderByDeal: () => undefined,
    markDealStartBlocked: async () => undefined,
    needToSendOrder: () => true,
    isComplianceGateable: () => false,
    getErrorSubType: () => null,
    // The user has added funds: the cached balance covers the order.
    getAssetBalanceAndRequiredByOrder: async () => ({
      asset: 'USDC',
      balance: { free: 9826.24, locked: 0 },
      required: 142.62,
    }),
    spendableForNotEnoughBalance: async (_a: string, free: number) => free,
    convertOrderExecutedQty: async (o: any) => o.executedQty,
    getUserFee: async () => ({ maker: 0.001, taker: 0.001 }),
    getExchangeInfo: async () => ({
      priceAssetPrecision: 6,
      baseAsset: { name: 'BLUR', maxMarketAmount: 1e12, precision: 0 },
      quoteAsset: { name: 'USDC', minAmount: 1, precision: 2 },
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

const accepted = async () => ({
  status: StatusEnum.ok,
  reason: null,
  data: {
    ...makeOrder(),
    orderId: 'venue-1',
    status: 'NEW',
    executedQty: '0',
    cummulativeQuoteQty: '0',
    fills: [],
  },
})

const originalGetInstance = RedisClient.getInstance

const cooldownFor = (key: string) => `nb:cd:${BOT_ID}:${key}`
const armFor = (key: string) =>
  store.set(
    cooldownFor(key),
    JSON.stringify({
      until: Date.now() + 60 * 60 * 1000,
      reason: 'Insufficient balance in source account',
      interval: 60 * 60 * 1000,
      attempt: 4,
    }),
  )
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('balance change message (spec 418 §2.1)', () => {
  it('round-trips asset and free', () => {
    expect(
      parseBalanceChange(formatBalanceChange('USDT', 33.13)),
    ).to.deep.equal({ asset: 'USDT', free: 33.13 })
  })
  it('rejects anything else on the channel', () => {
    for (const m of [
      'PING 1700000000000',
      'Subscribed to user stream',
      'BALANCE USDT',
      'BALANCE USDT abc',
      'BALANCE USDT 1 2',
      'BALANCE  1',
      null,
      undefined,
    ]) {
      expect(parseBalanceChange(m as any), String(m)).to.equal(null)
    }
  })
  it('announces to the account and its linked legs only', () => {
    expect(
      balanceAccountUuids('src', [
        { uuid: 'src' },
        { uuid: 'leg', linkedTo: 'src' },
        { uuid: 'other', linkedTo: 'elsewhere' },
      ]),
    ).to.deep.equal(['src', 'leg'])
  })
  it('throttles a burst per (account, asset) and publishes the latest value', async () => {
    const sent: [string, string][] = []
    const a = new BalanceChangeAnnouncer(async (c, m) => {
      sent.push([c, m])
    }, 30)
    a.announce(['u1'], 'USDT', 1)
    a.announce(['u1'], 'USDT', 2)
    a.announce(['u1', 'leg'], 'USDT', 3)
    a.announce(['u1'], 'BTC', 0.5)
    await sleep(60)
    expect(sent).to.have.deep.members([
      ['userStreamInfou1', 'BALANCE USDT 3'],
      ['userStreamInfoleg', 'BALANCE USDT 3'],
      ['userStreamInfou1', 'BALANCE BTC 0.5'],
    ])
  })
  it('a continuous stream still publishes once per window', async () => {
    const sent: string[] = []
    const a = new BalanceChangeAnnouncer(async (_c, m) => {
      sent.push(m)
    }, 30)
    for (let i = 0; i < 8; i++) {
      a.announce(['u1'], 'USDT', i)
      await sleep(10)
    }
    await sleep(50)
    expect(sent.length).to.be.at.least(2)
    expect(sent[sent.length - 1]).to.equal('BALANCE USDT 7')
  })
})

describe('bot clears a funded refusal on a balance change (spec 418 §2.2)', () => {
  before(() => {
    ;(RedisClient as any).getInstance = async () => fakeRedis
  })
  after(() => {
    ;(RedisClient as any).getInstance = originalGetInstance
  })
  beforeEach(() => store.clear())

  it('clears and stamps a key the new balance can pay for, then the next attempt reaches the venue', async () => {
    armFor(KEY)
    const bot = makeBot(accepted)
    await bot.sendOrderToExchange(makeOrder())
    expect(bot.venueCalls, 'cooldown answers first').to.have.length(0)

    await bot.onAccountBalanceChanged('USDC', 9826.24)
    expect(store.has(COOLDOWN_KEY)).to.equal(false)
    expect(bot.data.notEnoughBalance.clearedOnBalanceAt[KEY]).to.be.a('number')
    expect(bot.updates).to.have.length(1)
    expect(
      bot.logs.some((l: string) =>
        l.includes(
          'Balance of USDC is now 9826.24; retrying refused orders for BLUR-USDC@BUY',
        ),
      ),
    ).to.equal(true)
    // Counter, sizes and latch stay until a real success.
    expect(bot.data.notEnoughBalance.orders[KEY]).to.equal(11)
    expect(bot.data.notEnoughBalance.refusedRequiredMax[KEY]).to.equal(145)
    expect(bot.data.notEnoughBalance.thresholdPassed).to.equal(true)

    await bot.sendOrderToExchange(makeOrder())
    expect(bot.venueCalls).to.have.length(1)
  })

  it('asks the venue for margin only when a refused key spends the asset', async () => {
    // A funding settlement writes every futures account's balance at once;
    // an eager margin call per bot drained the connector's weight budget.
    const bot = makeBot(accepted)
    let asked = 0
    bot.spendableForNotEnoughBalance = async (_a: string, free: number) => {
      asked++
      return free
    }
    await bot.onAccountBalanceChanged('BLUR', 1e9)
    expect(asked, 'no key spends BLUR').to.equal(0)
    bot.data.notEnoughBalance.orders = {}
    await bot.onAccountBalanceChanged('USDC', 1e9)
    expect(asked, 'nothing refused').to.equal(0)
    bot.data.notEnoughBalance.orders = { [KEY]: 11 }
    await bot.onAccountBalanceChanged('USDC', 9826.24)
    expect(asked).to.equal(1)
  })

  it('leaves a key that spends another asset alone', async () => {
    armFor(KEY)
    const bot = makeBot(accepted)
    await bot.onAccountBalanceChanged('BLUR', 1e9)
    expect(store.has(COOLDOWN_KEY)).to.equal(true)
    expect(bot.data.notEnoughBalance.clearedOnBalanceAt).to.equal(undefined)
  })

  it('a sell key spends the base asset', async () => {
    const SELL = `${SYMBOL}@SELL`
    armFor(SELL)
    const bot = makeBot(accepted)
    bot.data.notEnoughBalance.orders = { [SELL]: 11 }
    bot.data.notEnoughBalance.refusedRequiredMax = { [SELL]: 9000 }
    await bot.onAccountBalanceChanged('USDC', 1e9)
    expect(store.has(cooldownFor(SELL))).to.equal(true)
    await bot.onAccountBalanceChanged('BLUR', 9587)
    expect(store.has(cooldownFor(SELL))).to.equal(false)
  })

  it('drops a v1 grid level key on a balance change instead of warning about it', async () => {
    // Before the v2 scheme a grid keyed refusals by level price without its
    // dot (`9072@SELL` = 90.72). A bot not refused since kept those forever,
    // and every balance change logged "cannot resolve the assets of 9072".
    const bot = makeBot(accepted)
    let resolved = 0
    bot.getExchangeInfo = async () => {
      resolved++
      return null
    }
    bot.data.notEnoughBalance = {
      thresholdPassed: true,
      thresholdPassedTime: Date.now() - 90 * 86_400_000,
      orders: { '9072@SELL': 11 },
    }
    await bot.onAccountBalanceChanged('USDC', 1e9)
    expect(resolved).to.equal(0)
    expect(bot.logs.some((l: string) => l.includes('cannot resolve'))).to.equal(
      false,
    )
    expect(bot.data.notEnoughBalance).to.include({
      keyVersion: 2,
      thresholdPassed: false,
      thresholdPassedTime: 0,
    })
    expect(bot.data.notEnoughBalance.orders).to.deep.equal({})
    expect(bot.updates).to.have.length(1)
    // A current-scheme doc is left alone.
    await bot.onAccountBalanceChanged('USDC', 1e9)
    expect(bot.updates).to.have.length(1)
  })

  it('drops v1 keys and their stale latch when the threshold check runs', async () => {
    const bot = makeBot(accepted)
    bot.data.notEnoughBalance = {
      thresholdPassed: true,
      thresholdPassedTime: Date.now() - 60_000,
      orders: { '9072@SELL': 11 },
    }
    await bot.checkNotEnoughBalanceErrors(BOT_ID)
    expect(bot.data.notEnoughBalance.thresholdPassed).to.equal(false)
    expect(bot.data.notEnoughBalance.orders).to.deep.equal({})
    expect(bot.updates).to.have.length(1)
  })

  it('a close key is cleared like any other', async () => {
    const CLOSE = `${KEY}@close`
    armFor(CLOSE)
    const bot = makeBot(accepted)
    bot.data.notEnoughBalance.orders = { [CLOSE]: 2 }
    bot.data.notEnoughBalance.refusedRequiredMax = { [CLOSE]: 32.93 }
    await bot.onAccountBalanceChanged('USDC', 33.13)
    expect(store.has(cooldownFor(CLOSE))).to.equal(false)
  })

  it('does not clear a key held by a bigger refused order', async () => {
    armFor(KEY)
    const bot = makeBot(accepted)
    await bot.onAccountBalanceChanged('USDC', 144.99)
    expect(store.has(COOLDOWN_KEY)).to.equal(true)
    await bot.onAccountBalanceChanged('USDC', 145)
    expect(store.has(COOLDOWN_KEY)).to.equal(false)
  })

  it('clears a key at most once a minute', async () => {
    armFor(KEY)
    const bot = makeBot(accepted)
    await bot.onAccountBalanceChanged('USDC', 9826.24)
    armFor(KEY) // refused again right away
    await bot.onAccountBalanceChanged('USDC', 9900)
    expect(store.has(COOLDOWN_KEY)).to.equal(true)
    expect(bot.updates).to.have.length(1)
  })

  it('the same balance reported every minute clears a key once, until the venue refuses it again', async () => {
    armFor(KEY)
    const bot = makeBot(accepted)
    await bot.onAccountBalanceChanged('USDC', 1926.76)
    expect(store.has(COOLDOWN_KEY)).to.equal(false)
    armFor(KEY) // the refusal was not about this balance; cooldown back on
    bot.balanceChangeClearedAt.set(KEY, Date.now() - 61_000) // a minute on
    await bot.onAccountBalanceChanged('USDC', 1926.76)
    expect(store.has(COOLDOWN_KEY), 'no new refusal, no second clear').to.equal(
      true,
    )
    expect(bot.updates).to.have.length(1)

    await bot.updateNotEnoughBalanceErrors(makeOrder()) // refused again
    await bot.onAccountBalanceChanged('USDC', 1926.76)
    expect(store.has(COOLDOWN_KEY), 'a new refusal re-opens it').to.equal(false)
  })

  it('a pair it cannot resolve keeps its cooldown and warns once', async () => {
    armFor(KEY)
    const bot = makeBot(accepted)
    bot.getExchangeInfo = async () => null
    await bot.onAccountBalanceChanged('USDC', 9826.24)
    await bot.onAccountBalanceChanged('USDC', 9826.24)
    expect(store.has(COOLDOWN_KEY)).to.equal(true)
    expect(bot.logs.filter((l: string) => l.startsWith('WARN'))).to.have.length(
      1,
    )
  })

  it('the user-stream channel routes BALANCE messages without logging them', async () => {
    armFor(KEY)
    const bot = makeBot(accepted)
    bot.userStreamInfoCb('BALANCE USDC 9826.24')
    await sleep(20)
    expect(store.has(COOLDOWN_KEY)).to.equal(false)
    expect(bot.logs.some((l: string) => l === 'BALANCE USDC 9826.24')).to.equal(
      false,
    )
    expect(bot.lastUserStreamInfoAt).to.be.greaterThan(0)
  })

  it('a successful order drops the stamp with the rest of the key', async () => {
    armFor(KEY)
    const bot = makeBot(accepted)
    await bot.onAccountBalanceChanged('USDC', 9826.24)
    await bot.updateNotEnoughBalanceErrors(makeOrder(), 0, true)
    expect(bot.data.notEnoughBalance.clearedOnBalanceAt[KEY]).to.equal(
      undefined,
    )
  })
})

describe('bot brings a balance-held level forward on a balance change (spec 418 §2.2)', () => {
  before(() => {
    ;(RedisClient as any).getInstance = async () => fakeRedis
  })
  after(() => {
    ;(RedisClient as any).getInstance = originalGetInstance
  })
  beforeEach(() => store.clear())

  const holdLevel = (bot: any, order: any, balance = true) => {
    const key = marketClosedLevelKey(order)
    bot.marketClosedOrders = new Map([[key, order]])
    bot.marketClosedDueAt = new Map([[key, Date.now() + 60 * 60 * 1000]])
    bot.balanceHeldLevels = new Set(balance ? [key] : [])
    bot.scheduled = []
    bot.scheduleMarketClosedRetry = (_id: string, delay: number) =>
      bot.scheduled.push(delay)
    return key
  }

  it('makes a funded level due now and runs the retry pass at once', async () => {
    armFor(KEY)
    const bot = makeBot(accepted)
    const key = holdLevel(bot, makeOrder())
    const before = Date.now()
    await bot.onAccountBalanceChanged('USDC', 9826.24)
    expect(bot.marketClosedDueAt.get(key)).to.be.within(before, Date.now())
    expect(bot.scheduled).to.deep.equal([0])
    // Its cooldown went too, or the retry would be answered from it.
    expect(store.has(COOLDOWN_KEY)).to.equal(false)
  })

  it('leaves a level the balance still cannot pay for', async () => {
    const bot = makeBot(accepted)
    bot.data.notEnoughBalance.orders = {}
    bot.data.notEnoughBalance.refusedRequiredMax = {}
    const key = holdLevel(bot, makeOrder())
    const due = bot.marketClosedDueAt.get(key)
    await bot.onAccountBalanceChanged('USDC', 100)
    expect(bot.marketClosedDueAt.get(key)).to.equal(due)
    expect(bot.scheduled).to.deep.equal([])
  })

  it('never brings forward a level held for a closed market', async () => {
    const bot = makeBot(accepted)
    const key = holdLevel(bot, makeOrder(), false)
    const due = bot.marketClosedDueAt.get(key)
    await bot.onAccountBalanceChanged('USDC', 9826.24)
    expect(bot.marketClosedDueAt.get(key)).to.equal(due)
    expect(bot.scheduled).to.deep.equal([])
  })

  it('a level whose cooldown is held by a bigger refusal stays on its back-off', async () => {
    armFor(KEY)
    const bot = makeBot(accepted)
    bot.data.notEnoughBalance.refusedRequiredMax = { [KEY]: 500 }
    const key = holdLevel(bot, makeOrder())
    const due = bot.marketClosedDueAt.get(key)
    await bot.onAccountBalanceChanged('USDC', 300)
    expect(bot.marketClosedDueAt.get(key)).to.equal(due)
    expect(store.has(COOLDOWN_KEY)).to.equal(true)
  })
})

describe('a complete re-send of held orders restores the bot from error (spec 418 §3)', () => {
  const run = async (placed: number, alsoHeld = false) => {
    const bot: any = Object.create(MainBot.prototype)
    const order = makeOrder()
    const key = marketClosedLevelKey(order)
    const restored: number[] = []
    Object.assign(bot, {
      botId: BOT_ID,
      data: { status: 'error' },
      marketClosedOrders: new Map([[key, order]]),
      marketClosedDueAt: new Map([[key, Date.now() - 1]]),
      shouldProceed: () => true,
      mayPlaceBack: () => true,
      handleLog: () => undefined,
      scheduleMarketClosedRetry: () => undefined,
      replaceVenueCanceledBatch: async () => placed,
      restoreFromErrorUnlessAuthDead: async () => {
        restored.push(1)
        return true
      },
    })
    if (alsoHeld) {
      const other = {
        ...order,
        clientOrderId: 'other',
        price: '1',
        origPrice: '1',
      }
      bot.marketClosedOrders.set(marketClosedLevelKey(other), other)
      bot.marketClosedDueAt.set(
        marketClosedLevelKey(other),
        Date.now() + 60 * 60 * 1000,
      )
    }
    await bot.flushMarketClosed()
    return restored.length
  }

  it('restores when every held order went back', async () => {
    expect(await run(1)).to.equal(1)
  })
  it('keeps the error when an order was refused again', async () => {
    expect(await run(0)).to.equal(0)
  })
  it('keeps the error while another level is still held', async () => {
    expect(await run(1, true)).to.equal(0)
  })
})
