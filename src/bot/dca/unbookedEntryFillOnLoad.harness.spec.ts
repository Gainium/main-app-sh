process.env.NODE_ENV = 'testing'

/**
 * Tests for spec `367`. A DCA-order fill that the reconnect sweep wrote
 * FILLED, and that the process stopped before booking, is booked when the
 * bot loads the deal again.
 *
 * Production shape: a spot SHORT deal. Its first DCA order filled while
 * the user stream was down; the sweep wrote the row FILLED, then a deploy
 * restart stopped the process before the sweep booked it. A later DCA
 * order was booked normally, so average price and levels were re-derived
 * from rows and looked right, but the ledger never got the missing sale. The
 * take-profit bought back the whole position and the deal closed showing
 * coins the account no longer had.
 *
 * Drives the REAL `processFilledOrder` and `updateDeal` over the mixin with a
 * minimal base class (harness shape from `addFundsFillLostUpdate.harness.spec.ts`).
 * The load-time check is called as `loadOrders` calls it, while loading is
 * not complete, and the queue `runAfterLoading` drains is drained here.
 *
 * Fixture ids are synthetic: this file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { readFileSync } from 'fs'
import { join } from 'path'
import { MathHelper } from '../../utils/math'
import { ExchangeEnum } from '../../../types'

const DEAL_ID = '000000000000000000000d67'
const BOT_ID = '000000000000000000000b67'
const SYMBOL = 'BTCUSDT'

class FakeBase {
  math = new MathHelper()
  botId = BOT_ID
  userId = '000000000000000000000u67'
  isLong = false
  futures = false
  coinm = false
  combo = false
  botType = 'dca'
  data: any = {
    settings: {},
    status: 'open',
    exchange: ExchangeEnum.paperBinance,
    flags: [],
    paperContext: true,
    deals: { active: 1 },
  }
  constructor(..._a: any[]) {}
}

const loadModule = createRequire(__filename)
let Helper: any

const row = (
  clientOrderId: string,
  typeOrder: string,
  qty: string,
  price: string,
  updateTime: number,
  over: Record<string, unknown> = {},
) => ({
  clientOrderId,
  dealId: DEAL_ID,
  botId: BOT_ID,
  symbol: SYMBOL,
  side: 'SELL',
  type: 'LIMIT',
  typeOrder,
  price,
  origPrice: price,
  origQty: qty,
  executedQty: qty,
  status: 'FILLED',
  updateTime,
  ...over,
})

const BO = row('D-BO-367', 'dealStart', '0.00019', '52100.5', 1000)
/** Written FILLED by the sweep, never booked: the process stopped. */
const SO_1 = row('D-RO-367a', 'dealRegular', '0.00028', '53012.14', 2000)
/** Filled and booked normally after the restart. */
const SO_2 = row('D-RO-367b', 'dealRegular', '0.00041', '54000.1', 3000)

const INITIAL = { base: 0.00177, quote: 0 }
const LADDER = [
  [0.00028, 53012.14],
  [0.00041, 54000.1],
  [0.00061, 55100.2],
]
const initialOrders = LADDER.map(([qty, price]) => ({
  type: 'dealRegular',
  side: 'SELL',
  qty,
  price,
}))
const ledgerOf = (rows: any[]) =>
  rows.reduce(
    (a, o) => ({
      base: a.base - +o.executedQty,
      quote: a.quote + +o.executedQty * +o.price,
    }),
    { ...INITIAL },
  )

const makeBot = (opts: {
  book: any[]
  deal?: Record<string, unknown>
  ledger: { base: number; quote: number }
}) => {
  const deal: any = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: 'open',
    symbol: { symbol: SYMBOL, baseAsset: 'BTC', quoteAsset: 'USDT' },
    initialBalances: { ...INITIAL },
    currentBalances: { ...opts.ledger },
    pendingAddFunds: [],
    funds: [],
    reduceFunds: [],
    levels: { complete: 2, all: 4 },
    avgPrice: 53000,
    displayAvg: 53000,
    initialPrice: 52100.5,
    lastPrice: 54000.1,
    profit: { total: 0, totalUsd: 0 },
    settings: { avgPrice: 53000 },
    usage: {},
    createTime: 1,
    ...opts.deal,
  }
  const book = opts.book.map((o) => ({ ...o }))
  const warnings: string[] = []
  const logs: string[] = []
  class TestBot extends Helper {
    allowedMethods = new Set(['updateDeal'])
    // The mixin declares its own `isLong = true`, over the base's.
    isLong = false
    ordersInBetweenUpdates = new Set<string>()
    dealUpdateOrders = new Map<string, Set<string>>()
    orders = new Map([['any', {}]])
    loadingComplete = false
    runAfterLoadingQueue: (() => Promise<void>)[] = []
    deals = new Map<string, any>([
      [
        DEAL_ID,
        {
          deal,
          initialOrders,
          currentOrders: [],
          previousOrders: [],
          closeBySl: false,
          notCheckSl: false,
        },
      ],
    ])
    dealsDb = { updateData: async () => ({ status: 'OK' }) }
    getDeal(id: string) {
      return this.deals.get(id)
    }
    setDeal(d: any) {
      this.deals.set(`${d.deal._id}`, d)
    }
    getOpenDeals() {
      return [...this.deals.values()].filter((d) =>
        ['open', 'start'].includes(d.deal.status),
      )
    }
    setDealToRedis() {}
    getOrdersByStatusAndDealId({ status, dealId }: any = {}) {
      const statuses: string[] | null = status ? [].concat(status) : null
      return book.filter(
        (o) =>
          (!statuses || statuses.includes(o.status)) &&
          (!dealId || o.dealId === dealId),
      )
    }
    startMethod() {
      return 'm'
    }
    endMethod() {}
    async bookRemainderSweepReport() {
      return false
    }
    async bookLimitRemainderSweep() {
      return false
    }
    async computeObservedFeeLedger() {
      return { feeByAsset: [], feePaid: { base: 0, quote: 0 } }
    }
    async createCurrentDealOrders() {
      return []
    }
    async createInitialDealOrders() {
      return initialOrders
    }
    async aggregateBreakpoint() {
      return []
    }
    async checkDealSlMethods() {}
    checkDealsPriceExtremum() {}
    carryStopLossLatches() {}
    async placeOrders() {}
    findDiff() {
      return []
    }
    async updateAssets(id: string, d?: any) {
      const f = d ?? this.getDeal(id)
      this.saveDeal(f, { assets: {} })
    }
    updateDealLastPrices() {}
    sendDcaOrderFilledAlert() {}
    async getLeverageMultipler() {
      return 1
    }
    async profitBase() {
      return false
    }
    async getUsdRate() {
      return 1
    }
    async getAggregatedSettings() {
      return { useDca: true, ordersCount: LADDER.length }
    }
    dcaLadderSize() {
      return LADDER.length
    }
    sendEightyAlert() {}
    async sendHundredAlert() {}
    calculateBotUsage() {}
    async getUserFee() {
      return { maker: 0 }
    }
    shouldProceed() {
      return true
    }
    emit() {}
    handleLog(m: string) {
      logs.push(m)
    }
    handleDebug() {}
    handleWarn(m: string) {
      warnings.push(m)
    }
    handleErrors() {}
  }
  const bot = new TestBot() as any
  bot.live = () => bot.getDeal(DEAL_ID).deal
  /** What `loadOrders` does at its end (spec `367` §4.1). */
  bot.load = async () => {
    await bot.queueUnbookedEntryFills?.()
  }
  /** What `runAfterLoading` does once loading completes. */
  bot.drain = async () => {
    bot.loadingComplete = true
    const queue = bot.runAfterLoadingQueue
    bot.runAfterLoadingQueue = []
    for (const q of queue) {
      await q()
    }
    await settle()
  }
  return { bot, book, warnings, logs }
}

const settle = async () => {
  for (let i = 0; i < 100; i++) {
    await new Promise((r) => setImmediate(r))
  }
}

const expectLedger = (bot: any, want: { base: number; quote: number }) => {
  const { currentBalances } = bot.live()
  expect(currentBalances.base, 'base held').to.be.closeTo(want.base, 1e-12)
  expect(currentBalances.quote, 'quote received').to.be.closeTo(
    want.quote,
    1e-9,
  )
}

describe('spec 367: a FILLED DCA order the ledger lacks is booked on load', () => {
  before(function () {
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })

  it('§1.1.2 the missing DCA order is booked once, after loading', async () => {
    const { bot, logs } = makeBot({
      book: [BO, SO_1, SO_2],
      ledger: ledgerOf([BO, SO_2]),
    })
    await bot.load()
    await bot.drain()
    expectLedger(bot, ledgerOf([BO, SO_1, SO_2]))
    expect(
      logs.some((m) => /never booked/.test(m) && m.includes('D-RO-367a')),
    ).to.equal(true)
  })

  it('§1.1.3 average price and levels follow the rows', async () => {
    const { bot } = makeBot({
      book: [BO, SO_1, SO_2],
      ledger: ledgerOf([BO, SO_2]),
    })
    await bot.load()
    await bot.drain()
    const rows = [BO, SO_1, SO_2]
    const avg =
      rows.reduce((a, o) => a + +o.executedQty * +o.price, 0) /
      rows.reduce((a, o) => a + +o.executedQty, 0)
    expect(bot.live().avgPrice).to.be.closeTo(avg, 1e-6)
    expect(bot.live().levels.complete).to.equal(3)
  })

  it('§1.1.1 a stream report of the same fill queued during loading is not booked twice', async () => {
    const { bot } = makeBot({
      book: [BO, SO_1, SO_2],
      ledger: ledgerOf([BO, SO_2]),
    })
    // The user stream replays the fill while the bot is still loading.
    await bot.processFilledOrder({ ...SO_1 })
    await bot.load()
    await bot.drain()
    expectLedger(bot, ledgerOf([BO, SO_1, SO_2]))
  })

  it('§1.1.4 control: a ledger that agrees with its rows loads unchanged', async () => {
    const want = ledgerOf([BO, SO_1, SO_2])
    const { bot, warnings } = makeBot({ book: [BO, SO_1, SO_2], ledger: want })
    await bot.load()
    expect(bot.runAfterLoadingQueue).to.have.length(0)
    await bot.drain()
    expect(bot.live().currentBalances).to.deep.equal(want)
    expect(warnings).to.deep.equal([])
  })

  it('§1.1.4 a one-sided gap is reported and left alone', async () => {
    const ledger = ledgerOf([BO, SO_1, SO_2])
    ledger.base -= 0.001
    const { bot, warnings } = makeBot({ book: [BO, SO_1, SO_2], ledger })
    await bot.load()
    await bot.drain()
    expect(bot.live().currentBalances).to.deep.equal(ledger)
    expect(warnings.filter((m) => m.includes(DEAL_ID))).to.have.length(1)
  })

  describe('spec 589 §4: with repeats of added funds taken out at the same start', () => {
    const add = (id: string, qty: string, price: string, time: number) =>
      row(`D-ROA-${id}`, 'dealRegular', qty, price, time, { addFundsId: id })
    const ADD = add('589', '0.0005', '53500.5', 2500)
    const entry = (o: any) => ({ qty: +o.executedQty, price: +o.price })
    const sum = (rows: any[]) => ({
      base: rows.reduce((a, o) => a - +o.executedQty, 0),
      quote: rows.reduce((a, o) => a + +o.executedQty * +o.price, 0),
    })
    const movedBy = ({ currentBalances: c, initialBalances: i }: any) => ({
      base: c.base - i.base,
      quote: c.quote - i.quote,
    })
    const expectMoved = (bot: any, rows: any[]) => {
      const got = movedBy(bot.live())
      expect(got.base).to.be.closeTo(sum(rows).base, 1e-12)
      expect(got.quote).to.be.closeTo(sum(rows).quote, 1e-6)
    }

    it('§4.4 a DCA order that was never booked is still booked, once', async () => {
      const rows = [BO, SO_1, ADD, SO_2]
      const { bot, logs } = makeBot({
        book: rows,
        ledger: ledgerOf([BO, ADD, SO_2]),
        deal: {
          funds: [entry(ADD), entry(ADD), entry(ADD)],
          levels: { complete: 5, all: 7 },
        },
      })
      await bot.load()
      await bot.drain()
      expect(
        logs.some((m) => /never booked/.test(m) && m.includes('D-RO-367a')),
      ).to.equal(true)
      expectMoved(bot, rows)
      const avg =
        rows.reduce((a, o) => a + +o.executedQty * +o.price, 0) /
        rows.reduce((a, o) => a + +o.executedQty, 0)
      expect(bot.live().avgPrice).to.be.closeTo(avg, 1e-6)
      expect(bot.live().levels.complete).to.equal(4)
      expect(bot.live().funds).to.deep.equal([{ ...entry(ADD), id: '589' }])
    })

    it('§4.6 one log line has every old value', async () => {
      const deal = {
        funds: [entry(ADD), entry(ADD)],
        levels: { complete: 4, all: 6 },
        usage: { relative: 0.25 },
        size: 0.0012,
        cost: 63,
        value: 64,
      }
      const ledger = ledgerOf([BO])
      const { bot, logs } = makeBot({
        book: [BO, ADD],
        ledger,
        deal: structuredClone(deal),
      })
      await bot.load()
      const line = logs.find((m) => m.includes('booked again, taken out'))!
      const old = JSON.parse(line.split('Before ')[1].split(', now ')[0])
      expect(old).to.deep.equal({
        ...deal,
        initialBalances: INITIAL,
        currentBalances: ledger,
      })
      await bot.drain()
      expectMoved(bot, [BO, ADD])
      const first = structuredClone(bot.live())
      const lines = logs.length
      bot.loadingComplete = false
      await bot.load()
      await bot.drain()
      expect(bot.live()).to.deep.equal(first)
      expect(logs).to.have.length(lines)
    })

    it('§4.5 entries that match no order: the balances stay, and the log says so', async () => {
      const ledger = ledgerOf([BO])
      const { bot, logs } = makeBot({
        book: [BO, ADD],
        ledger,
        deal: {
          funds: [entry(ADD), entry(ADD), { qty: 0.002, price: 41000 }],
          levels: { complete: 4, all: 7 },
        },
      })
      await bot.load()
      await bot.drain()
      expect(bot.live().funds).to.have.length(2)
      expect(bot.live().currentBalances).to.deep.equal(ledger)
      expect(logs.some((m) => m.includes('balances not rebuilt'))).to.equal(
        true,
      )
    })

    it('§4.3 a merged deal keeps the entry of the deals it was made of', async () => {
      const BO_2 = row('D-BO-589', 'dealStart', '0.00031', '52900.5', 1100)
      const price = 52600.25
      // Its base order is all of theirs, at the price of the merge.
      const merged = [
        { executedQty: +BO.executedQty + +BO_2.executedQty, price },
        ADD,
      ]
      const { bot } = makeBot({
        book: [BO, BO_2, ADD],
        ledger: ledgerOf([merged[0]]),
        deal: {
          parent: true,
          initialPrice: price,
          funds: [entry(ADD), entry(ADD)],
          levels: { complete: 3, all: 6 },
        },
      })
      await bot.load()
      await bot.drain()
      expectMoved(bot, merged)
      expect(bot.live().size).to.be.closeTo(0.001, 1e-12)
      expect(bot.live().levels.complete).to.equal(2)
    })
  })

  it('§5.3 a combo bot is not touched', async () => {
    const ledger = ledgerOf([BO, SO_2])
    const { bot } = makeBot({ book: [BO, SO_1, SO_2], ledger })
    bot.combo = true
    await bot.load()
    expect(bot.runAfterLoadingQueue).to.have.length(0)
  })

  it('§4.1 loadOrders runs the check once every deal and row is loaded', () => {
    const src = readFileSync(join(__dirname, '..', 'dcaHelper.ts'), 'utf8')
    const body = src.slice(src.indexOf('async loadOrders('))
    const call = body.indexOf('this.queueUnbookedEntryFills()')
    const count = body.indexOf('this.dealsDb.countData(')
    expect(call, 'loadOrders calls the check').to.be.greaterThan(-1)
    expect(call, 'before the deal count').to.be.lessThan(count)
  })
})
