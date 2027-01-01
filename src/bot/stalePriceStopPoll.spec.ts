process.env.NODE_ENV = 'testing'

/**
 * Spec 374: a stop-loss must not wait minutes for a silent price stream, and a
 * deal must not be closed (or have its profit judged) on a price older than
 * the stale threshold.
 *
 * Runs the real `stopPricePollFn`, `getFreshPrice`,
 * `prepareComboCloseAfterSweep` and `Exchange#getAllPricesFresh` off their
 * prototypes. No stack, DB, network; Redis is an in-memory hash.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import { BotType, DCADealStatusEnum, ExchangeEnum, StatusEnum } from '../../types'
import MainBot from './main'
import createDCABotHelper from './dcaHelper'
import Exchange from '../exchange/exchange'
import RedisClient from '../db/redis'

const DcaHelper: any = createDCABotHelper(MainBot as any)

const SEC = 1000

const deal = (id: string, symbol: string) => ({
  deal: { _id: id, symbol: { symbol }, status: DCADealStatusEnum.open },
})

type Held = Record<string, { price: number; time: number }>

function makeBot(
  deals: ReturnType<typeof deal>[],
  held: Held,
  slArmed: string[],
  table: { pair: string; price: number }[],
) {
  const bot: any = Object.create(DcaHelper.prototype)
  const injected: { symbol: string; price: number; time: number }[] = []
  const health: { symbol: string; stale: boolean }[] = []
  const tableReads: number[] = []
  bot.botId = 'bot-374'
  bot.combo = false
  bot.botType = BotType.dca
  bot.priceTimeout = 150 * SEC
  bot.stopPriceStaleMs = 10 * SEC
  bot.stopPollGaps = new Map()
  bot.data = { exchange: ExchangeEnum.bitget, settings: {} }
  bot.lastStreamData = new Map(Object.entries(held))
  bot.dealsForStopLoss = new Map(slArmed.map((id) => [id, 1]))
  bot.dealsForStopLossCombo = new Map()
  bot.getDealsByStatusAndSymbol = () => deals
  bot.handleDebug = () => undefined
  bot.checkOutOfBandOrders = () => undefined
  bot.priceUpdateCallback = async (_id: string, msg: any) => {
    injected.push(msg)
    bot.lastStreamData.set(msg.symbol, { price: msg.price, time: msg.time })
  }
  bot.trackPriceStreamHealth = (symbol: string, stale: boolean) =>
    health.push({ symbol, stale })
  bot.exchange = {
    getAllPricesFresh: async (maxAgeMs: number) => {
      tableReads.push(maxAgeMs)
      return {
        status: StatusEnum.ok,
        data: table,
        timeProfile: { exchangeRequestEndTime: Date.now() },
      }
    },
  }
  return { bot, injected, health, tableReads }
}

describe('stop-loss price poll for stale symbols (spec 374 §2.1)', () => {
  it('§2.1.1 polls only a stale symbol with an armed stop and injects the table price', async () => {
    const now = Date.now()
    const { bot, injected, tableReads } = makeBot(
      [
        deal('sl-stale', 'BTCUSDT'),
        deal('sl-fresh', 'ETHUSDT'),
        deal('no-sl', 'XRPUSDT'),
      ],
      {
        // The incident: the bot held a ~2-minute-old price, inside priceTimeout.
        BTCUSDT: { price: 42654.81, time: now - 120 * SEC },
        ETHUSDT: { price: 2000, time: now - 2 * SEC },
        XRPUSDT: { price: 0.5, time: now - 120 * SEC },
      },
      ['sl-stale', 'sl-fresh'],
      [
        { pair: 'BTCUSDT', price: 44016.51 },
        { pair: 'ETHUSDT', price: 2001 },
        { pair: 'XRPUSDT', price: 0.51 },
      ],
    )

    await bot.stopPricePollFn(bot.botId)

    expect(tableReads).to.deep.equal([10 * SEC])
    expect(injected.map((m) => [m.symbol, m.price])).to.deep.equal([
      ['BTCUSDT', 44016.51],
    ])
  })

  it('§2.1.2 makes no exchange request when no armed-stop symbol is stale', async () => {
    const now = Date.now()
    const { bot, tableReads, injected } = makeBot(
      [deal('sl-fresh', 'ETHUSDT'), deal('no-sl', 'XRPUSDT')],
      {
        ETHUSDT: { price: 2000, time: now - 2 * SEC },
        XRPUSDT: { price: 0.5, time: now - 600 * SEC },
      },
      ['sl-fresh'],
      [],
    )

    await bot.stopPricePollFn(bot.botId)

    expect(tableReads).to.have.length(0)
    expect(injected).to.have.length(0)
  })

  it('§2.1.3 reports the gap only once the stream has been silent for priceTimeout', async () => {
    const now = Date.now()
    const { bot, health } = makeBot(
      [deal('sl', 'BTCUSDT')],
      { BTCUSDT: { price: 1, time: now - 30 * SEC } },
      ['sl'],
      [{ pair: 'BTCUSDT', price: 2 }],
    )
    await bot.stopPricePollFn(bot.botId)
    expect(health).to.have.length(0)

    // Same gap, now past priceTimeout since the last genuine tick.
    bot.stopPollGaps.get('BTCUSDT').since = now - 200 * SEC
    bot.lastStreamData.set('BTCUSDT', { price: 2, time: now - 20 * SEC })
    bot.stopPollGaps.get('BTCUSDT').lastStamp = now - 20 * SEC
    await bot.stopPricePollFn(bot.botId)
    expect(health).to.deep.equal([{ symbol: 'BTCUSDT', stale: true }])
  })

  it('§2.1.3 a genuine tick after an injection ends the gap', async () => {
    const now = Date.now()
    const { bot } = makeBot(
      [deal('sl', 'BTCUSDT')],
      { BTCUSDT: { price: 1, time: now - 30 * SEC } },
      ['sl'],
      [{ pair: 'BTCUSDT', price: 2 }],
    )
    await bot.stopPricePollFn(bot.botId)
    expect(bot.stopPollGaps.has('BTCUSDT')).to.equal(true)

    bot.lastStreamData.set('BTCUSDT', { price: 3, time: Date.now() + 1 })
    await bot.stopPricePollFn(bot.botId)
    expect(bot.stopPollGaps.has('BTCUSDT')).to.equal(false)
  })
})

describe('closing a deal prices it fresh (spec 374 §2.2)', () => {
  function priced(held: Held, venue: number) {
    const bot: any = Object.create(DcaHelper.prototype)
    const venueReads: [string, number][] = []
    bot.stopPriceStaleMs = 10 * SEC
    bot.priceTimeout = 150 * SEC
    bot.lastStreamData = new Map(Object.entries(held))
    bot.handleDebug = () => undefined
    bot.exchange = {
      latestPriceFresh: async (symbol: string, maxAgeMs: number) => {
        venueReads.push([symbol, maxAgeMs])
        return { status: StatusEnum.ok, data: venue }
      },
    }
    return { bot, venueReads }
  }

  it('§2.2.1 a held price older than the stale threshold is replaced by a venue price inside the threshold', async () => {
    const { bot, venueReads } = priced(
      { BTCUSDT: { price: 42654.81, time: Date.now() - 120 * SEC } },
      44016.51,
    )
    expect(await bot.getFreshPrice('BTCUSDT')).to.equal(44016.51)
    expect(venueReads).to.deep.equal([['BTCUSDT', 10 * SEC]])
    // The stream cache is left alone, so stream health still sees the gap.
    expect(bot.lastStreamData.get('BTCUSDT').price).to.equal(42654.81)
  })

  it('§2.2.1 a held price inside the threshold is used with no venue read', async () => {
    const { bot, venueReads } = priced(
      { BTCUSDT: { price: 44000, time: Date.now() - 3 * SEC } },
      1,
    )
    expect(await bot.getFreshPrice('BTCUSDT')).to.equal(44000)
    expect(venueReads).to.have.length(0)
  })

  it('§2.2.2 the deal-close path asks prepareTpOrder for a fresh price', async () => {
    const bot: any = Object.create(DcaHelper.prototype)
    bot.combo = false
    const args: unknown[][] = []
    bot.prepareTpOrder = async (...a: unknown[]) => {
      args.push(a)
      return undefined
    }
    await bot.prepareComboCloseAfterSweep({ deal: { _id: 'd' } }, false, true, true)
    expect(args).to.have.length(1)
    expect(args[0][6]).to.equal(true)
  })
})

describe('Exchange#getAllPricesFresh (spec 374 §2.3)', () => {
  let saved: unknown
  let hash: Map<string, string>
  beforeEach(() => {
    hash = new Map()
    saved = (RedisClient as any).getInstance
    ;(RedisClient as any).getInstance = async () => ({
      isReady: true,
      hGet: async (_k: string, f: string) => hash.get(f),
      hSet: async (_k: string, f: string, v: string) => {
        hash.set(f, v)
        return 1
      },
      hDel: async (_k: string, f: string) => {
        hash.delete(f)
        return 1
      },
      hExpire: async () => [1],
    })
  })
  afterEach(() => {
    ;(RedisClient as any).getInstance = saved
  })

  const tableJson = (price: number, end: number) =>
    JSON.stringify({
      status: StatusEnum.ok,
      reason: null,
      data: [{ pair: 'BTCUSDT', price }],
      timeProfile: { exchangeRequestEndTime: end },
    })

  function exchange(price: number) {
    const calls: unknown[] = []
    const ex: any = Object.create((Exchange as any).prototype)
    ex.exchange = ExchangeEnum.bitget
    ex.allPricesCachePeriod = 60 * SEC
    ex.getEmptyTimeProfile = () => ({})
    ex.saveTimeProfile = () => undefined
    ex.apiCall = async (call: unknown) => {
      calls.push(call)
      return { data: JSON.parse(tableJson(price, Date.now())), timeProfile: {} }
    }
    return { ex, calls }
  }

  it('§2.3.1 a cached table older than maxAge (but inside the minute) is refetched', async () => {
    hash.set(ExchangeEnum.bitget, tableJson(42654.81, Date.now() - 40 * SEC))
    const { ex, calls } = exchange(44016.51)
    const res = await ex.getAllPricesFresh(10 * SEC)
    expect(calls).to.have.length(1)
    expect(res.data[0].price).to.equal(44016.51)
  })

  it('§2.3.2 a cached table inside maxAge is reused with no connector call', async () => {
    hash.set(ExchangeEnum.bitget, tableJson(44000, Date.now() - 2 * SEC))
    const { ex, calls } = exchange(1)
    const res = await ex.getAllPricesFresh(10 * SEC)
    expect(calls).to.have.length(0)
    expect(res.data[0].price).to.equal(44000)
  })
})

describe('Exchange#latestPriceFresh (spec 374 §2.4)', () => {
  let saved: unknown
  let hash: Map<string, string>
  beforeEach(() => {
    hash = new Map()
    saved = (RedisClient as any).getInstance
    ;(RedisClient as any).getInstance = async () => ({
      isReady: true,
      hGet: async (_k: string, f: string) => hash.get(f),
      hSet: async (_k: string, f: string, v: string) => {
        hash.set(f, v)
        return 1
      },
      hDel: async (_k: string, f: string) => {
        hash.delete(f)
        return 1
      },
      hExpire: async () => [1],
    })
  })
  afterEach(() => {
    ;(RedisClient as any).getInstance = saved
  })

  const KEY = `${ExchangeEnum.binance}BTCUSDT`
  const priceJson = (price: number, end: number) =>
    JSON.stringify({
      status: StatusEnum.ok,
      reason: null,
      data: price,
      timeProfile: { exchangeRequestEndTime: end },
    })

  function exchange(answer: (symbol: string) => unknown) {
    const calls: string[] = []
    const ex: any = Object.create((Exchange as any).prototype)
    ex.exchange = ExchangeEnum.binance
    ex.getEmptyTimeProfile = () => ({ appAttempts: 0 })
    ex.saveTimeProfile = () => undefined
    ex.apiCall = async (call: any) => {
      calls.push(call.params.symbol)
      await new Promise((r) => setTimeout(r, 5))
      return { data: answer(call.params.symbol), timeProfile: {} }
    }
    return { ex, calls }
  }
  const good = (price: number) => () => JSON.parse(priceJson(price, Date.now()))

  it('§2.4.1 deals asking for one quiet symbol together cost one venue read', async () => {
    const { ex, calls } = exchange(good(44016.51))
    const res = await Promise.all(
      Array.from({ length: 50 }, () => ex.latestPriceFresh('BTCUSDT', 10 * SEC)),
    )
    expect(calls).to.deep.equal(['BTCUSDT'])
    expect(res.every((r: any) => r.data === 44016.51)).to.equal(true)
  })

  it('§2.4.1 deals asking one after another inside the threshold cost one venue read', async () => {
    const { ex, calls } = exchange(good(44016.51))
    for (let i = 0; i < 20; i++) await ex.latestPriceFresh('BTCUSDT', 10 * SEC)
    expect(calls).to.deep.equal(['BTCUSDT'])
  })

  it('§2.4.1 different symbols are read separately', async () => {
    const { ex, calls } = exchange(good(1))
    await Promise.all([
      ex.latestPriceFresh('BTCUSDT', 10 * SEC),
      ex.latestPriceFresh('ETHUSDT', 10 * SEC),
    ])
    expect(calls.sort()).to.deep.equal(['BTCUSDT', 'ETHUSDT'])
  })

  it('§2.4.2 a shared price older than the threshold is never served', async () => {
    hash.set(KEY, priceJson(42654.81, Date.now() - 11 * SEC))
    const { ex, calls } = exchange(good(44016.51))
    const res = await ex.latestPriceFresh('BTCUSDT', 10 * SEC)
    expect(calls).to.have.length(1)
    expect(res.data).to.equal(44016.51)
  })

  it('§2.4.2 a shared price with no time is never served', async () => {
    hash.set(KEY, JSON.stringify({ status: StatusEnum.ok, data: 1 }))
    const { ex, calls } = exchange(good(44016.51))
    const res = await ex.latestPriceFresh('BTCUSDT', 10 * SEC)
    expect(calls).to.have.length(1)
    expect(res.data).to.equal(44016.51)
  })

  it('§2.4.3 a failed read is not shared with later callers', async () => {
    let ok = false
    const { ex, calls } = exchange(() =>
      ok
        ? JSON.parse(priceJson(44016.51, Date.now()))
        : { status: StatusEnum.notok, reason: 'Response timeout', data: null },
    )
    const bad = await ex.latestPriceFresh('BTCUSDT', 10 * SEC)
    expect(bad.status).to.equal(StatusEnum.notok)
    ok = true
    const res = await ex.latestPriceFresh('BTCUSDT', 10 * SEC)
    expect(calls).to.have.length(2)
    expect(res.data).to.equal(44016.51)
  })

  it('§2.4.4 a retried read asks for the same symbol', async () => {
    const { ex } = exchange(good(1))
    const replays: unknown[][] = []
    ex.handleError = (_cb: unknown, ...args: unknown[]) => {
      replays.push(args)
      return async () => ({
        data: { status: StatusEnum.notok, data: null },
        timeProfile: {},
      })
    }
    await ex.latestPrice('BTCUSDT', true)
    expect(replays[0].slice(0, 2)).to.deep.equal(['BTCUSDT', true])
  })
})
