process.env.NODE_ENV = 'testing'

/**
 * Spec 498: a pair the exchange stopped trading is reported as stopped, not as
 * an order that will be placed when the price comes near.
 *
 * Drives the REAL `sendOrderToExchange` hold, `noticeHeldOutOfBand`,
 * `postUserNotice`, `updateExchangeInfo`, the DCA engine's `afterPairsRemoved`
 * and `start()`, and `BotSharedData`'s relay, over a Map-backed fake Redis and
 * fake exchange status endpoints. Synthetic ids.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before, beforeEach, after } from 'mocha'
import { expect } from 'chai'
import axios from 'axios'
import { createRequire } from 'module'
import {
  BotStatusEnum,
  BotType,
  BybitHost,
  ExchangeEnum,
  MessageTypeEnum,
  OKXSource,
  StatusEnum,
  TypeOrderEnum,
} from '../../types'
import MainBot from './main'
import BotSharedData from './shared'
import RedisClient from '../db/redis'
import { MathHelper } from '../utils/math'
import { positionLeftOpen } from './utils'
import { VenuePriceBand } from './outOfBandRetry'
import { publishesStatus } from './tradingStopped'

type Row = Record<string, any>
const loadModule = createRequire(__filename)
const HALTED = 'HALTUSDT'
const TRADING = 'LIVEUSDT'
const PROMISE = /will be placed when the price is within range/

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
const settleAll = async () => {
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 0))
  }
}

/** What the exchange says of each pair; `null` makes the request fail. */
let venueStatus: Record<string, string> | null
let statusCalls: string[]
/** The connector's list of tradable pairs. It can be short; nothing may trust it. */
let connectorList: string[]
/** What each Bybit host answers for a spot pair; a host not named here has it gone. */
type SpotAnswer = { instruments?: unknown; ticker?: unknown }
let bybitSpot: Record<string, SpotAnswer>
const LISTED = { retCode: 0, result: { list: [{ status: 'Trading' }] } }
const UNLISTED = { retCode: 0, result: { category: 'spot', list: [] } }
const NO_TICKER = { retCode: 10001, retMsg: 'Not supported symbols' }
const TICKER = { retCode: 0, result: { list: [{ lastPrice: '1' }] } }
const symbols = (field = 'status') =>
  Object.entries(venueStatus ?? {}).map(([symbol, status]) => ({
    symbol,
    [field]: status,
  }))
const fakeGet = async (url: string) => {
  statusCalls.push(url)
  if (!venueStatus) {
    throw new Error('down')
  }
  const { hostname, pathname, searchParams } = new URL(url)
  if (hostname === 'api.exchange.coinbase.com') {
    return { data: symbols().map((r) => ({ id: r.symbol, status: r.status })) }
  }
  if (searchParams.get('category') === 'spot') {
    const host = bybitSpot[hostname] ?? {}
    const data = pathname.endsWith('/tickers')
      ? (host.ticker ?? NO_TICKER)
      : (host.instruments ?? UNLISTED)
    if (data === 'down') {
      throw new Error('down')
    }
    return { data }
  }
  if (hostname === 'api.bybit.com') {
    const asked = searchParams.get('symbol')
    return {
      data: { result: { list: symbols().filter((r) => r.symbol === asked) } },
    }
  }
  if (hostname === 'dapi.binance.com') {
    return { data: { symbols: symbols('contractStatus') } }
  }
  const only = searchParams.get('symbolStatus')
  return {
    data: { symbols: symbols().filter((r) => !only || r.status === only) },
  }
}
/** Pairs that still have a row, with the row's source. */
let pairRows: Map<string, string | undefined>
const chooser = {
  chooseExchangeFactory: () => () => ({
    getAllExchangeInfo: async () => ({
      status: StatusEnum.ok,
      reason: null,
      data: connectorList.map((pair) => ({ pair })),
    }),
  }),
}

let seq = 0
const tp = (symbol: string, dealId: string | undefined): Row => ({
  clientOrderId: `x-TP-${seq++}`,
  symbol,
  side: 'SELL',
  type: 'LIMIT',
  status: 'NEW',
  orderId: '-1',
  origQty: '10',
  price: '5',
  origPrice: '5',
  exchange: ExchangeEnum.binance,
  typeOrder: TypeOrderEnum.dealTP,
  dealId,
})

const build = (
  DCA: any,
  o: { futures?: boolean; exchange?: ExchangeEnum } = {},
) => {
  const bot: any = Object.create(DCA.prototype)
  const rows: Row[] = []
  const venueCalls: any[] = []
  Object.assign(bot, {
    botId: 'bot-halt-1',
    userId: 'user-1',
    botType: 'dca',
    exchangeChooser: chooser,
    pairs: new Set([HALTED, TRADING]),
    orders: new Map(),
    ordersKeys: new Set(),
    canceledMap: new Map(),
    unknownOrderInFlight: new Map(),
    math: new MathHelper(),
    lastLogs: [],
    rows,
    venueCalls,
    messagesDb: {
      createData: async (d: Row) => {
        rows.push(d)
        return { status: StatusEnum.ok, data: { ...d, _id: `m${rows.length}` } }
      },
    },
    botEventDb: { createData: async () => ({ status: StatusEnum.ok }) },
    data: {
      exchange: o.exchange ?? ExchangeEnum.binance,
      exchangeUUID: '',
      status: BotStatusEnum.open,
      paperContext: false,
      settings: { futures: !!o.futures, name: 'halt' },
      flags: [],
    },
    exchange: {
      openOrder: async (req: any) => {
        venueCalls.push(req)
        return { status: StatusEnum.notok, reason: 'unexpected', data: null }
      },
    },
    startMethod: () => 'id',
    endMethod: () => undefined,
    handleLog: () => undefined,
    handleWarn: () => undefined,
    handleDebug: () => undefined,
    pushLogs: () => undefined,
    processError: async () => undefined,
    emit: () => undefined,
    setOrdersToRedis: () => undefined,
    setOrderByStatus: () => undefined,
    removeOrderByStatus: () => undefined,
    setOrderByDeal: () => undefined,
    removeOrderByDeal: () => undefined,
    ordersDb: {
      readData: async () => ({ status: StatusEnum.ok, data: { result: null } }),
      createData: async (d: Row) => ({
        status: StatusEnum.ok,
        reason: null,
        data: { result: d },
      }),
      updateData: async () => ({ status: StatusEnum.ok, data: null }),
      deleteManyData: async () => ({ status: StatusEnum.ok, data: null }),
    },
    sharedStream: { addOrder: () => undefined, removeOrder: () => undefined },
    needToSendOrder: () => true,
    isComplianceGateable: () => false,
    getUserFee: async () => ({ maker: 0.001, taker: 0.001 }),
    getExchangeInfo: async (p: string) =>
      pairRows.has(p)
        ? {
            source: pairRows.get(p),
            priceAssetPrecision: 4,
            baseAsset: { maxMarketAmount: 1e12, precision: 3, step: 0.001 },
            quoteAsset: { minAmount: 1, precision: 8 },
          }
        : undefined,
    getLatestPrice: async () => 1,
    replacesVenueCancel: () => false,
    shouldProceed: () => true,
    scheduleHeldOutOfBandPublish: () => undefined,
    publishHeldOutOfBand: () => undefined,
  })
  for (const [name, value] of Object.entries({
    isBitget: false,
    futures: !!o.futures,
    coinm: false,
    sizedInContracts: false,
    isRealBinanceFutures: false,
    kucoinFutures: false,
    kucoinFullFutures: false,
    currentLeverage: 1,
    serviceRestart: false,
    secondRestart: false,
  })) {
    Object.defineProperty(bot, name, {
      value,
      configurable: true,
      writable: true,
    })
  }
  bot.ignoreErrors = false
  return bot
}

describe('a pair the exchange stopped trading (spec 498)', function () {
  this.timeout(180000)
  let previousGetInstance: unknown
  let DCA: any
  let resetAnswers: () => void = () => undefined
  const realGet = axios.get
  before(() => {
    previousGetInstance = (RedisClient as any).getInstance
    DCA = loadModule('./dcaHelper').default(MainBot)
    try {
      const { StoppedPairs } = loadModule('./tradingStopped')
      resetAnswers = () => StoppedPairs.getInstance().reset()
    } catch {
      // the code before the fix has no answers to reset
    }
    axios.get = fakeGet as any
  })
  after(() => {
    ;(RedisClient as any).getInstance = previousGetInstance
    axios.get = realGet
    resetAnswers()
  })
  beforeEach(() => {
    store.clear()
    for (const p of [HALTED, TRADING]) {
      // a band learned before the halt: the hold never asks the exchange
      for (const e of [ExchangeEnum.binance, ExchangeEnum.okx]) {
        store.set(`outOfBandBandBySide:${e}:${p}:SELL`, '0.2')
      }
    }
    VenuePriceBand.resetCache()
    resetAnswers()
    bybitSpot = {}
    statusCalls = []
    venueStatus = {
      [HALTED]: 'BREAK',
      [TRADING]: 'TRADING',
      BTCUSDT: 'TRADING',
    }
    connectorList = [TRADING, 'BTCUSDT']
    pairRows = new Map([
      [HALTED, undefined],
      [TRADING, undefined],
    ])
    ;(RedisClient as any).getInstance = async () => fakeRedis
  })
  const DELISTED = 'GONE-USD'
  /** 905 pairs trade; our rows and the connector's list keep only `left`. */
  const massDisappearance = (left: number) => {
    const all = Array.from({ length: 903 }, (_, i) => `P${i}-USD`)
    all.push('ETH-USD', 'SOL-USD')
    venueStatus = Object.fromEntries(all.map((p) => [p, 'online']))
    venueStatus[DELISTED] = 'delisted'
    connectorList = all.slice(0, left)
    pairRows = new Map(connectorList.map((p) => [p, undefined]))
    return { all, gone: all.slice(left) }
  }
  const hold = async (bot: any, ...orders: Row[]) => {
    bot.holdsTakeProfitOutOfBand = (o: Row) =>
      o.typeOrder === TypeOrderEnum.dealTP
    const res = await Promise.all(
      orders.map((o) => bot.sendOrderToExchange({ ...o }, true)),
    )
    for (const r of res) {
      expect(r).to.match(/^Held: /)
    }
    await settleAll()
    expect(bot.venueCalls).to.have.length(0)
  }

  describe('held take profit', () => {
    it('§1.1 §1.2 says that trading stopped and makes no promise', async () => {
      const bot = build(DCA)
      await hold(bot, tp(HALTED, 'deal-1'))
      expect(bot.rows).to.have.length(1)
      const [row] = bot.rows
      expect(row.message).to.include(
        `The exchange stopped trading ${HALTED}, so the bot cannot close the position there.`,
      )
      expect(row.message).to.not.match(PROMISE)
      expect(row.symbol).to.equal(HALTED)
      expect(row.subType).to.equal(positionLeftOpen)
      expect(row.type).to.equal(MessageTypeEnum.warning)
      expect(row.showUser).to.equal(true)
      expect(bot.data.status).to.equal(BotStatusEnum.open)
    })

    it('§1.7 a pair that still trades keeps its notice', async () => {
      const bot = build(DCA)
      await hold(bot, tp(TRADING, 'deal-1'))
      expect(bot.rows).to.have.length(1)
      expect(bot.rows[0].message).to.match(PROMISE)
    })

    it('§1.4 one notice for several held deals, and none after a reload', async () => {
      const bot = build(DCA)
      const orders = ['a', 'b', 'c'].map((d) => tp(HALTED, d))
      await hold(bot, ...orders)
      const reloaded = build(DCA)
      await hold(reloaded, ...orders, tp(HALTED, 'd'))
      expect(bot.rows).to.have.length(1)
      expect(bot.rows[0].message).to.include('stopped trading')
      expect(reloaded.rows).to.have.length(0)
      expect(statusCalls).to.have.length(1)
    })

    for (const [name, status] of [
      ['a failed request', null],
      ['an answer without the pair', { [TRADING]: 'TRADING' }],
      ['an empty answer', {}],
      ['a pair that is not open yet', { [HALTED]: 'PENDING_TRADING' }],
    ] as [string, Record<string, string> | null][]) {
      it(`§1.5 ${name} proves nothing, also with no pair row`, async () => {
        venueStatus = status
        pairRows.delete(HALTED)
        const bot = build(DCA)
        await hold(bot, tp(HALTED, 'deal-1'))
        expect(bot.rows).to.have.length(1)
        expect(bot.rows[0].message).to.match(PROMISE)
      })
    }

    it('§1.6 an OKX Europe pair is not in the global list and is not reported', async () => {
      pairRows.set(HALTED, OKXSource.my)
      const bot = build(DCA, { exchange: ExchangeEnum.okx })
      await hold(bot, tp(HALTED, 'deal-1'))
      expect(bot.rows).to.have.length(1)
      expect(bot.rows[0].message).to.match(PROMISE)
    })

    it('a paper bot asks the real exchange', async () => {
      const bot = build(DCA, { exchange: ExchangeEnum.paperBinance })
      expect(await bot.exchangeStoppedTrading(HALTED)).to.equal(true)
      expect(statusCalls).to.have.length(1)
      expect(new URL(statusCalls[0]).hostname).to.equal('api.binance.com')
    })
  })

  describe("each exchange's own status (§1.5)", () => {
    const cases: [ExchangeEnum, string, string, boolean][] = [
      [ExchangeEnum.binance, 'AUSDT', 'BREAK', true],
      [ExchangeEnum.binanceUS, 'AUSD', 'BREAK', true],
      [ExchangeEnum.binanceUsdm, 'AUSDT', 'SETTLING', true],
      [ExchangeEnum.binanceUsdm, 'AUSDT', 'TRADING', false],
      [ExchangeEnum.binanceCoinm, 'AUSD_PERP', 'SETTLING', true],
      [ExchangeEnum.asterUsdm, 'AUSDT', 'SETTLING', true],
      [ExchangeEnum.asterUsdm, 'AUSDT', 'PENDING_TRADING', false],
      [ExchangeEnum.bybitUsdm, 'AUSDT', 'Closed', true],
      [ExchangeEnum.bybitUsdm, 'AUSDT', 'PreLaunch', false],
      [ExchangeEnum.bybitCoinm, 'AUSD', 'Closed', true],
      [ExchangeEnum.coinbase, 'A-USD', 'delisted', true],
      [ExchangeEnum.coinbase, 'A-USD', 'online', false],
      // delisted on one Coinbase book, traded on the one the bots use
      [ExchangeEnum.coinbase, 'A-USDC', 'delisted', false],
      // not mapped: never evidence
      [ExchangeEnum.kucoin, 'A-USDT', 'BREAK', false],
    ]
    for (const [exchange, pair, status, stopped] of cases) {
      it(`${exchange} ${pair} ${status}: ${stopped}`, async () => {
        venueStatus = { [pair]: status }
        const bot = build(DCA, { exchange })
        expect(await bot.exchangeStoppedTrading(pair)).to.equal(stopped)
      })
    }
  })

  describe('Bybit spot, which forgets a pair it ends (§1.9)', () => {
    const PAIR = 'GONEUSDT'
    const COM = 'api.bybit.com'
    const gone = (exchange = ExchangeEnum.bybit, host?: BybitHost) => {
      const bot = build(DCA, { exchange })
      bot.exchange.bybitHost = host
      return bot.exchangeStoppedTrading(PAIR)
    }

    it('no instrument and an unsupported ticker on every host: stopped, live and paper', async () => {
      expect(await gone()).to.equal(true)
      const hosts = new Set(statusCalls.map((u) => new URL(u).hostname))
      expect([...hosts].sort()).to.deep.equal([
        'api.bybit.com',
        'api.bybit.eu',
        'api.bybit.kz',
        'api.bybitgeorgia.ge',
      ])
      for (const u of statusCalls) {
        expect(new URL(u).searchParams.get('symbol')).to.equal(PAIR)
      }
      const asked = statusCalls.length
      expect(await gone(ExchangeEnum.paperBybit)).to.equal(true)
      expect(statusCalls).to.have.length(asked)
    })

    const unknown: [string, Record<string, SpotAnswer>][] = [
      ['still listed', { [COM]: { instruments: LISTED, ticker: TICKER } }],
      ['only the instrument is missing', { [COM]: { ticker: TICKER } }],
      ['only the ticker is missing', { [COM]: { instruments: LISTED } }],
      [
        'the same code with another reason',
        { [COM]: { ticker: { retCode: 10001, retMsg: 'Illegal category' } } },
      ],
      [
        'the reason with another code',
        {
          [COM]: {
            ticker: { retCode: 10002, retMsg: 'Not supported symbols' },
          },
        },
      ],
      [
        'an instrument error with an empty list',
        { [COM]: { instruments: { retCode: 10016, result: { list: [] } } } },
      ],
      ['an instrument answer without a list', { [COM]: { instruments: {} } }],
      ['the instrument request fails', { [COM]: { instruments: 'down' } }],
      ['the ticker request fails', { [COM]: { ticker: 'down' } }],
      [
        'listed on the EU host only',
        { 'api.bybit.eu': { instruments: LISTED, ticker: TICKER } },
      ],
      [
        'the EU host has a ticker but no instrument',
        { 'api.bybit.eu': { ticker: TICKER } },
      ],
      [
        'listed on the KZ host only',
        { 'api.bybit.kz': { instruments: LISTED, ticker: TICKER } },
      ],
      [
        'a regional host does not answer',
        { 'api.bybitgeorgia.ge': { ticker: 'down' } },
      ],
    ]
    for (const [name, answers] of unknown) {
      it(`${name}: not known`, async () => {
        bybitSpot = answers
        expect(await gone()).to.equal(false)
      })
    }

    it('a Turkish account asks its own host too, and only such an account', async () => {
      bybitSpot = {
        'api.bybit-tr.com': { instruments: LISTED, ticker: TICKER },
      }
      expect(await gone(ExchangeEnum.bybit, BybitHost.eu)).to.equal(true)
      expect(await gone(ExchangeEnum.bybit, BybitHost.tr)).to.equal(false)
    })

    it('a pair that still trades costs the main host only', async () => {
      bybitSpot = { [COM]: { instruments: LISTED, ticker: TICKER } }
      expect(await gone()).to.equal(false)
      expect(statusCalls.every((u) => new URL(u).hostname === COM)).to.equal(
        true,
      )
    })

    it('the sync is told that this is not a status of the exchange', () => {
      expect(publishesStatus(ExchangeEnum.bybit)).to.equal(false)
      expect(publishesStatus(ExchangeEnum.bybitUsdm)).to.equal(true)
      expect(publishesStatus(ExchangeEnum.binance)).to.equal(true)
    })

    it('a held take profit there gets the notice, not the promise', async () => {
      store.set(`outOfBandBandBySide:${ExchangeEnum.bybit}:${PAIR}:SELL`, '0.2')
      pairRows.set(PAIR, undefined)
      const bot = build(DCA, { exchange: ExchangeEnum.bybit })
      await hold(bot, tp(PAIR, 'deal-1'))
      expect(bot.rows).to.have.length(1)
      expect(bot.rows[0].message).to.include(`stopped trading ${PAIR}`)
    })
  })

  describe('wording', () => {
    it('§1.2 futures: no claim about a position that may be settled', async () => {
      const bot = build(DCA, { futures: true })
      await bot.noticeTradingStopped(HALTED, true)
      expect(bot.rows).to.have.length(1)
      const [row] = bot.rows
      expect(row.message).to.include(`stopped trading ${HALTED}`)
      expect(row.message).to.include('check the position on the exchange')
      expect(row.message).to.not.include('cannot close the position')
      expect(row.subType).to.not.equal(positionLeftOpen)
    })

    it('without a deal no position is mentioned', async () => {
      const bot = build(DCA)
      await bot.noticeTradingStopped(HALTED, false)
      expect(bot.rows).to.have.length(1)
      expect(bot.rows[0].message).to.not.include('position')
      expect(bot.rows[0].subType).to.not.equal(positionLeftOpen)
    })

    it('a suppressed bot does not use up the notice', async () => {
      const bot = build(DCA)
      bot.ignoreErrors = true
      await bot.noticeTradingStopped(HALTED, true)
      expect(bot.rows).to.have.length(0)
      bot.ignoreErrors = false
      await bot.noticeTradingStopped(HALTED, true)
      expect(bot.rows).to.have.length(1)
    })
  })

  describe('removed pairs (§1.3)', () => {
    let dealsOn: ExchangeEnum
    beforeEach(() => {
      dealsOn = ExchangeEnum.binance
    })
    const removed = (exchange: ExchangeEnum, removedPairs: string[]) =>
      JSON.stringify({ exchange, removedPairs })
    const withDeals = (...pairs: string[]) => {
      const bot = build(DCA, { exchange: dealsOn })
      bot.getOpenDeals = (_all: boolean, p: string) =>
        pairs.includes(p) ? [{}] : []
      return bot
    }

    it('a bot with an open deal there is told once', async () => {
      pairRows.delete(HALTED)
      const bot = withDeals(HALTED)
      bot.updateExchangeInfo(removed(ExchangeEnum.binance, [HALTED]))
      await settleAll()
      bot.updateExchangeInfo(removed(ExchangeEnum.binance, [HALTED]))
      await settleAll()
      expect(bot.rows).to.have.length(1)
      expect(bot.rows[0].message).to.include(`stopped trading ${HALTED}`)
    })

    it('not a bot without a deal there, on another exchange, or while the pair trades', async () => {
      pairRows.delete(HALTED)
      const noDeal = withDeals(TRADING)
      noDeal.updateExchangeInfo(removed(ExchangeEnum.binance, [HALTED]))
      const elsewhere = withDeals(HALTED)
      elsewhere.updateExchangeInfo(removed(ExchangeEnum.bybit, [HALTED]))
      const listed = withDeals(TRADING)
      listed.updateExchangeInfo(removed(ExchangeEnum.binance, [TRADING]))
      await settleAll()
      for (const b of [noDeal, elsewhere, listed]) {
        expect(b.rows).to.have.length(0)
      }
    })

    it('§1.9 Bybit spot: one notice per pair, also after a restart; nothing else changes', async () => {
      dealsOn = ExchangeEnum.bybit
      const bot = withDeals('AGONEUSDT', 'BGONEUSDT')
      const settings = structuredClone(bot.data.settings)
      for (let i = 0; i < 2; i++) {
        bot.updateExchangeInfo(
          removed(ExchangeEnum.bybit, ['AGONEUSDT', 'BGONEUSDT', 'NODEAL']),
        )
        await settleAll()
      }
      expect(bot.rows.map((r: Row) => r.symbol).sort()).to.deep.equal([
        'AGONEUSDT',
        'BGONEUSDT',
      ])
      expect(bot.rows[0].message).to.include('cannot close the position')
      expect(bot.rows[0].showUser).to.not.equal(false)
      expect(bot.venueCalls).to.have.length(0)
      expect(bot.data.settings).to.deep.equal(settings)
      const restarted = withDeals('AGONEUSDT')
      restarted.updateExchangeInfo(removed(ExchangeEnum.bybit, ['AGONEUSDT']))
      await settleAll()
      expect(restarted.rows).to.have.length(0)
    })

    for (const left of [135, 800, 904]) {
      it(`§1.8 ${left} of 905 pairs left, back later: no notice; a real delisting among them gets one`, async () => {
        const { all, gone } = massDisappearance(left)
        dealsOn = ExchangeEnum.coinbase
        const bot = withDeals(...gone, DELISTED)
        const rerun = () =>
          bot.updateExchangeInfo(
            removed(ExchangeEnum.coinbase, [...gone, DELISTED]),
          )
        rerun()
        await settleAll()
        await settleAll()
        for (const p of all) {
          pairRows.set(p, undefined)
        }
        rerun()
        await settleAll()
        expect(bot.rows.map((r: Row) => r.symbol)).to.deep.equal([DELISTED])
        // the venue is asked once, however many pairs vanish
        expect(statusCalls).to.have.length(1)
      })
    }

    it('§1.8 a held take profit in that window keeps its notice', async () => {
      massDisappearance(135)
      store.set(
        `outOfBandBandBySide:${ExchangeEnum.coinbase}:ETH-USD:SELL`,
        '0.2',
      )
      const bot = build(DCA, { exchange: ExchangeEnum.coinbase })
      await hold(bot, tp('ETH-USD', 'deal-1'))
      expect(bot.rows).to.have.length(1)
      expect(bot.rows[0].message).to.match(PROMISE)
    })

    it('the shared data passes the names on to the bots', async () => {
      const published: { channel: string; msg: any }[] = []
      const deletedKeys: string[] = []
      const shared: any = Object.create(BotSharedData.prototype)
      shared.redis = {
        publish: (channel: string, msg: string) =>
          published.push({ channel, msg: JSON.parse(msg) }),
      }
      shared.exchangeInfo = {
        deleteData: async (k: string) => deletedKeys.push(k),
      }
      await shared.updateExchangeInfoUpdate(
        JSON.stringify({
          exchange: ExchangeEnum.binance,
          deletePairs: ['id-1'],
          deletePairNames: [HALTED],
        }),
      )
      // a message from a sender without names, as before
      await shared.updateExchangeInfoUpdate(
        JSON.stringify({
          exchange: ExchangeEnum.binance,
          deletePairs: ['id-2'],
        }),
      )
      expect(deletedKeys).to.have.length(2)
      expect(published).to.have.length(1)
      expect(published[0].channel).to.match(/^botUpdateExchangeInfo/)
      expect(published[0].msg).to.deep.equal({
        exchange: ExchangeEnum.binance,
        removedPairs: [HALTED],
      })
    })
  })

  describe('bot start (§1.3)', () => {
    const start = async (pair: string, exchange = ExchangeEnum.binance) => {
      const bot = build(DCA, { exchange })
      const noop = async () => undefined
      const balances = () => ({ base: {}, quote: {} })
      Object.assign(bot, {
        botType: BotType.dca,
        db: { updateData: noop },
        pairsNotFound: new Set([pair]),
        getOpenDeals: (_all: boolean, p: string) => (p === pair ? [{}] : []),
        stop: async () => {
          bot.stopped = true
        },
      })
      Object.assign(bot.data, {
        haveStarted: true,
        workingShift: [],
        currentBalances: balances(),
        initialBalances: balances(),
        assets: { used: balances(), required: balances() },
        lastPrice: {},
        lastUsdRate: {},
        symbol: {},
      })
      bot.data.settings.pair = [pair]
      for (const m of [
        'loadData',
        'clearClassProperties',
        'setStatsTimer',
        'setClassProperties',
        'fillExchangeInfo',
        'getUserFees',
        'loadOrders',
        'checkAllowedMethods',
        'checkSettingsPairs',
        'warnOpposingSpotBots',
        'startConsumerHeartbeat',
        'runAfterLoading',
        'restoreWork',
        'resumeExecutionState',
        'updateData',
        'startPriceTimer',
        'onStartLoaded',
        'onStartEnd',
      ]) {
        bot[m] = noop
      }
      bot.approveStart = async () => true
      bot.checkPriceToStart = async () => true
      bot.trimWorkingShift = (w: any) => w
      bot.getWorkingTimeNumber = () => 0
      await bot.start()
      await settleAll()
      expect(bot.stopped).to.equal(undefined)
      expect(bot.data.settings.pair).to.deep.equal([pair])
      return bot
    }

    it('a pair that is gone is reported; the pair and the deal stay', async () => {
      pairRows.delete(HALTED)
      const bot = await start(HALTED)
      expect(bot.rows).to.have.length(1)
      expect(bot.rows[0].message).to.include(`stopped trading ${HALTED}`)
    })

    it('§1.9 a Bybit spot pair whose row is gone is reported once over restarts', async () => {
      const first = await start('GONEUSDT', ExchangeEnum.bybit)
      expect(first.rows).to.have.length(1)
      expect(first.rows[0].message).to.include('stopped trading GONEUSDT')
      expect(first.venueCalls).to.have.length(0)
      const again = await start('GONEUSDT', ExchangeEnum.bybit)
      expect(again.rows).to.have.length(0)
    })

    it('§1.9 a Bybit spot pair without a row that still trades is not', async () => {
      bybitSpot = {
        'api.bybit.com': { instruments: LISTED, ticker: TICKER },
      }
      const bot = await start('GONEUSDT', ExchangeEnum.bybit)
      expect(bot.rows).to.have.length(0)
    })

    it('§1.8 pairs lost in a mass disappearance are not', async () => {
      massDisappearance(135)
      for (const p of ['ETH-USD', 'SOL-USD']) {
        const bot = await start(p, ExchangeEnum.coinbase)
        expect(bot.rows).to.have.length(0)
      }
      const real = await start(DELISTED, ExchangeEnum.coinbase)
      expect(real.rows).to.have.length(1)
      expect(real.rows[0].message).to.include(`stopped trading ${DELISTED}`)
    })

    it('a pair that trades but misses its rules for now is not', async () => {
      const bot = await start(TRADING)
      expect(bot.rows).to.have.length(0)
    })
  })
})
