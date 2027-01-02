process.env.NODE_ENV = 'testing'

/**
 * Spec `441` §6 — a closed futures deal's funding is folded into its profit
 * before the close is processed.
 *
 * `closeDeal` booked the trade result, ran `processDealClose`, and folded the
 * funding last. The close event, the alert, the bot statistics, the
 * close-after-X limits and the hourly account profit therefore all took the
 * profit without funding, while the stored deal profit and the bot total held
 * it with funding.
 *
 * Drives the REAL `closeDeal`, `saveDeal`, `foldClosedDealFunding`,
 * `processDealClose`, `botUpdateStats` and `checkClosedDeals`; only I/O is
 * stubbed. The fake collection answers a write late, as Mongo does. Synthetic
 * ids and numbers.
 *
 * Run: npx mocha -r ts-node/register src/bot/dca/closedDealFundingBeforeClose.spec.ts
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../../utils/math'
import {
  BotType,
  DCADealFlags,
  DCADealStatusEnum,
  ExchangeEnum,
  IndicatorStartConditionEnum,
} from '../../../types'

const BOT_ID = '000000000000000000000b61'
const DEAL_ID = '000000000000000000000d61'
const SYMBOL = 'ETHUSDT'
const T0 = 1_790_000_000_000
const CLOSED_AT = T0 + 9 * 3600 * 1000
const QTY = 10
const ENTRY = 2.5

class FakeBase {
  math = new MathHelper()
  botId = BOT_ID
  userId = '000000000000000000000661'
  isLong = true
  futures = true
  coinm = false
  hedge = false
  combo = false
  botType = BotType.dca
  loadingComplete = true
  orders = new Map()
  indicators = new Map()
  pairs = new Set()
  allowedMethods = new Set(['checkClosedDeals', 'sendDealClosedAlert'])
  data: any
  constructor(..._a: any[]) {}
}

const loadModule = createRequire(__filename)
let Dca: any
let Combo: any

const get = (doc: any, path: string) =>
  path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), doc)
const put = (doc: any, path: string, v: unknown) => {
  const keys = path.split('.')
  const last = keys.pop() as string
  let o = doc
  for (const k of keys) {
    o = o[k] = o[k] ?? {}
  }
  o[last] = v
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const tests: Record<string, (have: any, want: any) => boolean> = {
  $exists: (have, want) => (have !== undefined) === want,
  $lte: (have, want) => have <= want,
  $gt: (have, want) => have > want,
}

/** `MongoCrud` over an array. `delay(update)` is when a write is applied. */
const collection = (docs: any[], delay: (u: any) => number = () => 1) => {
  const match = (d: any, f: any) =>
    Object.entries(f).every(([k, want]: [string, any]) =>
      want && typeof want === 'object'
        ? Object.entries(want).every(([op, v]) => tests[op](get(d, k), v))
        : `${get(d, k)}` === `${want}`,
    )
  return {
    docs,
    async updateData(f: any, u: any, returnDoc = false) {
      const sent = structuredClone(u)
      await sleep(delay(sent))
      const doc = docs.find((d) => match(d, f))
      if (doc) {
        Object.entries(sent.$set ?? {}).forEach(([k, v]) => put(doc, k, v))
        Object.keys(sent.$unset ?? {}).forEach((k) => put(doc, k, undefined))
      }
      return {
        status: 'OK',
        reason: '',
        data: returnDoc && doc ? structuredClone(doc) : null,
      }
    },
    async readData(f: any, _p?: any, opts: any = {}, many = false) {
      await sleep(1)
      const found = docs.filter((d) => match(d, f))
      if (many) {
        found.sort((a, b) => (b.closeTime ?? 0) - (a.closeTime ?? 0))
      }
      return {
        status: 'OK',
        reason: null,
        data: {
          result: structuredClone(many ? found.slice(0, opts.limit) : found[0]),
        },
      }
    },
    async countData(f: any) {
      return {
        status: 'OK',
        reason: null,
        data: { result: docs.filter((d) => match(d, f)).length },
      }
    },
    async createData(d: any) {
      docs.push(d)
      return { status: 'OK', reason: null, data: d }
    },
  }
}

type Branch = 'takeProfit' | 'liquidation' | 'noOrder'
type Opts = {
  branch?: Branch
  combo?: boolean
  /** Trade result before funding. */
  trade: number
  funding: number
  futures?: boolean
  settings?: Record<string, unknown>
  /** Bot total before this close. */
  botTotal?: number
  delay?: (u: any) => number
}

const build = (o: Opts) => {
  const branch = o.branch ?? 'takeProfit'
  const combo = !!o.combo
  // `noOrder` takes the profit already on the deal. A combo realises part of
  // it through its grid levels, and books the whole at its take profit.
  const booked =
    branch === 'noOrder'
      ? o.trade
      : combo && branch === 'takeProfit'
        ? o.trade / 2
        : 0
  const price = ENTRY + (o.trade - booked) / QTY
  const deal: any = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: DCADealStatusEnum.open,
    strategy: 'LONG',
    flags: [DCADealFlags.newMultiTp],
    createTime: T0,
    updateTime: T0,
    symbol: { symbol: SYMBOL, baseAsset: 'ETH', quoteAsset: 'USDT' },
    initialBalances: { base: 0, quote: QTY * ENTRY },
    currentBalances:
      branch === 'noOrder'
        ? { base: 0, quote: QTY * ENTRY }
        : { base: QTY, quote: booked },
    profit: { total: booked, totalUsd: booked, pureBase: 0, pureQuote: 0 },
    funding: { total: 0, totalUsd: 0, offset: T0, lastTime: 0 },
    usage: { current: { base: QTY, quote: 25 }, max: { base: QTY, quote: 25 } },
    levels: { all: 1, complete: 1 },
    assets: { used: { base: 0, quote: 0 }, required: { base: 0, quote: 0 } },
    stats: { trackTime: 0, drawdownPercent: 0, runUpPercent: 0 },
    tpHistory: [],
    funds: [],
    reduceFunds: [],
    commission: 0,
    initialPrice: ENTRY,
    lastPrice: price,
    avgPrice: ENTRY,
    size: QTY,
    settings: {},
  }
  const row = structuredClone(deal)
  const seen = {
    events: [] as any[],
    alerts: [] as any[],
    hourly: [] as { usd: number; time: number; fiat: any }[],
    stops: 0,
    warns: [] as string[],
    order: [] as string[],
  }
  const start = o.botTotal ?? 0
  class TestBot extends (combo ? Combo : Dca) {
    math = new MathHelper()
    combo = combo
    futures = o.futures ?? true
    coinm = false
    hedge = false
    isLong = true
    botType = combo ? BotType.combo : BotType.dca
    // Skips the reopen section.
    closeAfterTpFilled = true
    allowedMethods = new Set(['checkClosedDeals', 'sendDealClosedAlert'])
    partiallyFilledFilledSet = new Set<string>()
    data: any = {
      exchange: ExchangeEnum.binanceUsdm,
      status: 'open',
      paperContext: false,
      flags: [],
      workingShift: [{ start: T0 }],
      settings: { name: 'b', pair: [SYMBOL], type: 'regular' },
      profit: {
        total: start,
        totalUsd: start,
        freeTotal: 0,
        freeTotalUsd: 0,
      },
    }
    map = new Map<string, any>([
      [
        DEAL_ID,
        { deal, initialOrders: [], currentOrders: [], previousOrders: [] },
      ],
    ])
    dealsDb = collection([row], o.delay)
    db = collection([{ _id: BOT_ID }])
    botProfitDb = collection([])
    botEventDb = {
      createData: async (e: any) => {
        seen.events.push(e)
        return { status: 'OK' }
      },
    }
    getDeal(id: string) {
      return this.map.get(id)
    }
    setDeal(d: any) {
      this.map.set(d.deal._id, d)
    }
    deleteDeal(id: string) {
      this.map.delete(id)
    }
    getOpenDeals() {
      return []
    }
    /** The settle's result: Mongo and memory both hold the funding line. */
    async finishDealFunding() {
      const line = {
        total: o.funding,
        totalUsd: o.funding,
        offset: CLOSED_AT,
        lastTime: CLOSED_AT,
      }
      row.funding = structuredClone(line)
      this.map.get(DEAL_ID).deal.funding = line
    }
    async getAggregatedSettings() {
      return { ...this.data.settings, ...o.settings }
    }
    shouldProceed() {
      return true
    }
    async sendDealClosedAlert(d: any) {
      seen.alerts.push({ ...d.profit })
    }
    saveProfitToDb(usd: number, time: number, fiat: any) {
      seen.hourly.push({ usd, time, fiat })
    }
    async stop() {}
    async stopFromDealClose() {
      seen.stops++
    }
    async getUserFee() {
      return { maker: 0, taker: 0 }
    }
    async getUsdRate() {
      return 1
    }
    async profitBase() {
      return false
    }
    async getCommDeal() {
      return 0
    }
    async getFeeNettedIntoProfit() {
      return 0
    }
    async getLatestPrice() {
      return price
    }
    async getExchangeInfo() {
      return {
        pair: SYMBOL,
        priceAssetPrecision: 4,
        baseAsset: { minAmount: 0.001, step: 0.001, name: 'ETH' },
        quoteAsset: { minAmount: 1, name: 'USDT' },
      }
    }
    /** The buy that opened the deal: its balances hold what this bought. */
    getOrdersByStatusAndDealId() {
      return [
        {
          clientOrderId: 'D-BO-entry',
          dealId: DEAL_ID,
          typeOrder: 'dealStart',
          status: 'FILLED',
          side: 'BUY',
          origQty: `${QTY}`,
          executedQty: `${QTY}`,
          price: `${ENTRY}`,
          updateTime: T0,
        },
      ]
    }
    async getPendingReduceFunds() {
      return { base: 0, quote: 0 }
    }
    ordersDb = {
      readData: async () => ({ status: 'OK', data: { result: [] } }),
    }
    transactionsDb = {
      readData: async () => ({ status: 'OK', data: { result: [] } }),
    }
    async holdForTokenRatioChange() {
      return false
    }
    async linkLiquidationOrderToDeals() {}
    recordLiquidationChunk() {}
    async clearDealTimer() {}
    async cancelAllOrder() {
      return []
    }
    async clearNotEnoughBalanceForClose() {}
    async noteCloseSweep() {}
    async finishCloseSweep() {}
    async sellRemainder() {}
    async afterDealClose() {}
    async checkDealsAllowedMethods() {}
    recordDealCostFacts() {}
    removeDealFromStopLossMethods() {}
    updateDealLastTime() {}
    updateDealLastPrices() {}
    removeOrdersByDeal() {}
    async updateBotDeals() {}
    updateUsage() {}
    resetAssets() {}
    updateData() {}
    emit() {}
    updateUserProfitStep() {}
    persistExecutionState() {}
    clearSplitClose() {}
    clearEntrySplit() {}
    startMethod() {
      return '1'
    }
    endMethod() {}
    handleLog() {}
    handleDebug() {}
    handleWarn(m: string) {
      seen.warns.push(m)
    }
    handleErrors(m: string) {
      seen.warns.push(m)
    }
  }
  const bot = new TestBot() as any
  const tp = {
    clientOrderId: 'tp',
    botId: BOT_ID,
    dealId: DEAL_ID,
    symbol: SYMBOL,
    side: 'SELL',
    type: 'LIMIT',
    typeOrder: 'dealTP',
    status: 'FILLED',
    price: `${price}`,
    origQty: `${QTY}`,
    executedQty: `${QTY}`,
    updateTime: CLOSED_AT,
  }
  const close = async () => {
    await (branch === 'takeProfit'
      ? bot.closeDeal(BOT_ID, DEAL_ID, tp)
      : branch === 'liquidation'
        ? bot.closeDeal(BOT_ID, DEAL_ID, undefined, price)
        : bot.closeDeal(BOT_ID, DEAL_ID))
    // Un-awaited statistics and writes.
    await sleep(60)
  }
  return { bot, row, seen, start, close }
}

const eventProfit = (seen: any) =>
  Number(/profit: (.+)\$$/.exec(seen.events[0].description)?.[1])
const near = (have: number, want: number, what: string) =>
  expect(have, what).to.be.closeTo(want, 1e-9)

/** All five consumers, plus the two figures that were already right. */
const expectAll = (b: ReturnType<typeof build>, final: number) => {
  const { bot, row, seen, start } = b
  expect(seen.warns).to.deep.equal([])
  expect(row.status).to.equal(DCADealStatusEnum.closed)
  near(row.profit.total, final, 'stored deal profit')
  near(row.profit.totalUsd, final, 'stored deal profit, USD')
  near(bot.data.profit.total, start + final, 'bot total')
  near(bot.data.profit.totalUsd, start + final, 'bot total, USD')

  expect(seen.events).to.have.length(1)
  near(eventProfit(seen), final, 'event')
  expect(seen.alerts).to.have.length(1)
  near(seen.alerts[0].total, final, 'alert')
  near(seen.alerts[0].totalUsd, final, 'alert, USD')
  near(
    seen.hourly.reduce((a, h) => a + h.usd, 0),
    final,
    'hourly account profit',
  )
  const n = bot.data.stats.numerical
  expect([n.deals.profit, n.deals.loss], 'win/loss').to.deep.equal([
    final > 0 ? 1 : 0,
    final < 0 ? 1 : 0,
  ])
  near(n.profit.grossProfit.usd, Math.max(final, 0), 'gross profit')
  near(n.loss.grossLoss.usd, Math.min(final, 0), 'gross loss')
  expect(bot.map.size, 'the deal is gone from memory').to.equal(0)
}

const CASES = [
  { name: 'negative funding', trade: 5, funding: -0.75 },
  { name: 'positive funding', trade: 5, funding: 0.25 },
  { name: 'zero funding', trade: 5, funding: 0 },
  { name: 'funding turns a win into a loss', trade: 0.1, funding: -0.19 },
  { name: 'funding turns a loss into a win', trade: -0.1, funding: 0.19 },
]

describe('spec 441 §6 — funding is in the profit before the close is processed', () => {
  before(function () {
    this.timeout(240000)
    Dca = loadModule('../dcaHelper').default(FakeBase as any)
    Combo = loadModule('../comboHelper').default(Dca)
  })

  for (const combo of [false, true]) {
    for (const branch of ['takeProfit', 'liquidation', 'noOrder'] as Branch[]) {
      for (const c of CASES) {
        it(`${combo ? 'combo' : 'dca'}, ${branch}: ${c.name}`, async () => {
          const b = build({ ...c, combo, branch })
          await b.close()
          expectAll(b, c.trade + c.funding)
        })
      }
    }
  }

  describe('close-after-X limits judge the final profit', () => {
    const on = { useBotController: true }
    const flips = { trade: 0.1, funding: -0.19 }
    const stops = async (settings: any, o: Partial<Opts> = {}) => {
      const b = build({ ...flips, ...o, settings: { ...on, ...settings } })
      await b.close()
      return b.seen.stops
    }
    it('losses: a win turned into a loss counts as a loss', async () => {
      expect(
        await stops({ useCloseAfterXloss: true, closeAfterXloss: '1' }),
      ).to.equal(1)
    })
    it('wins: it no longer counts as a win', async () => {
      expect(
        await stops({ useCloseAfterXwin: true, closeAfterXwin: '1' }),
      ).to.equal(0)
    })
    it('consecutive losses', async () => {
      expect(
        await stops({
          useCloseAfterXconsecutiveLoss: true,
          closeAfterXconsecutiveLoss: '1',
        }),
      ).to.equal(1)
    })
    it('consecutive wins', async () => {
      expect(
        await stops({
          useCloseAfterXconsecutiveWin: true,
          closeAfterXconsecutiveWin: '1',
        }),
      ).to.equal(0)
    })
    it('accumulated profit: the bot total already holds the funding', async () => {
      const limit = {
        useCloseAfterXprofit: true,
        closeAfterXprofitCond: IndicatorStartConditionEnum.gt,
        closeAfterXprofitValue: '100',
      }
      const at = { trade: 5, botTotal: 95.5 }
      expect(await stops(limit, { ...at, funding: -0.75 })).to.equal(0)
      expect(await stops(limit, { ...at, funding: -0.25 })).to.equal(1)
    })
  })

  describe('funding is counted once, and never holds a close up', () => {
    it('the close write landing late does not put the old profit back', async () => {
      const b = build({
        trade: 5,
        funding: -0.75,
        delay: (u) => (u.$set?.status ? 40 : 1),
      })
      await b.close()
      expectAll(b, 4.25)
    })

    it('a repeated close adds nothing', async () => {
      const b = build({ trade: 5, funding: -0.75 })
      await b.close()
      await b.close()
      expectAll(b, 4.25)
    })

    it('hourly profit: the trade result and the funding, both at the close', async () => {
      const b = build({ trade: 5, funding: -0.75 })
      await b.close()
      expect(b.seen.hourly).to.have.length(2)
      near(b.seen.hourly[0].usd, 5, 'trade')
      near(b.seen.hourly[1].usd, -0.75, 'funding')
      expect(b.seen.hourly[1].fiat).to.deep.equal({
        asset: 'USDT',
        amount: -0.75,
      })
      expect(b.seen.hourly[1].time - b.seen.hourly[0].time).to.be.below(1000)
    })

    const failing = (name: string, breakIt: (bot: any) => void) =>
      it(`${name}: the close completes with the trade result`, async () => {
        const b = build({ trade: 5, funding: -0.75 })
        breakIt(b.bot)
        await b.close()
        expect(b.seen.warns.some((m) => /funding fold/i.test(m))).to.equal(true)
        b.seen.warns.length = 0
        expectAll(b, 5)
      })
    const onFold = (bot: any, act: () => unknown) => {
      const real = bot.dealsDb.updateData
      bot.dealsDb.updateData = (f: any, u: any, r: any) =>
        u.$set?.['profit.total'] !== undefined ? act() : real(f, u, r)
    }
    failing('the fold write is refused', (bot) =>
      onFold(bot, async () => ({ status: 'NOTOK', reason: 'x', data: null })),
    )
    failing('the fold write throws', (bot) =>
      onFold(bot, () => Promise.reject(new Error('x'))),
    )

    it('a spot deal is closed exactly as before', async () => {
      const b = build({ trade: 5, funding: 0, futures: false })
      let waited = 0
      const real = b.bot.foldClosedDealFunding
      b.bot.foldClosedDealFunding = (...a: any[]) => {
        waited++
        return real.apply(b.bot, a)
      }
      await b.close()
      expectAll(b, 5)
      expect(waited).to.equal(0)
      expect(b.seen.hourly).to.have.length(1)
    })
  })
})
