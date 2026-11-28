process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec
 * `312.combo-grid-levels-below-a-raised-venue-minimum`.
 *
 * Same harness as spec 266's `comboGridShortfallHold.spec.ts`: the REAL combo
 * `placeOrdersHoldingDealLock` override over a minimal base class. The
 * parent's placement pass is replaced by a recorder, so the test sees what
 * the combo override hands it. Exchange info, the deal and its minigrid are
 * fixtures; the user-facing report is recorded.
 *
 * Fixture: a spot combo deal whose minigrid lines were stored at 0.00005 base
 * before the venue's minimum rose to 0.00006.
 *
 * Fixture ids are synthetic — this file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../utils/math'
import RedisClient from '../db/redis'
import { ConditionLatch } from './conditionLatch'
import {
  DCADealStatusEnum,
  ExchangeEnum,
  OrderSideEnum,
  TypeOrderEnum,
} from '../../types'

const BOT_ID = '000000000000000000000b12'
const DEAL_ID = '000000000000000000000d12'
const MINIGRID = '000000000000000000000a12'
const PAIR = 'SYN-USD'

const store = new Map<string, string>()
let previousGetInstance: unknown
const useStore = () => {
  store.clear()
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
}
const releaseStore = () => {
  if (previousGetInstance) {
    ;(RedisClient as any).getInstance = previousGetInstance
  }
}

class FakeBase {
  math = new MathHelper()
  botId = BOT_ID
  userId = '000000000000000000000412'
  loadingComplete = true
  futures = false
  coinm = false
  hedge = false
  orders = new Map()
  /** The real latch `MainBot` owns, without its periodic re-arm. */
  standingConditionLatch = new ConditionLatch()
  data: any = {
    settings: { type: 'regular', pair: [PAIR] },
    status: 'open',
    exchange: ExchangeEnum.kraken,
    exchangeUUID: 'uuid-312',
    flags: [],
    paperContext: false,
  }
  shouldProceed() {
    return true
  }
  constructor(..._a: any[]) {}
}

let Combo: any
let placed: { new: any[]; cancel: any[] }[] = []

const line = (price: number, qty: number, side = OrderSideEnum.buy) =>
  ({
    newClientOrderId: `CMB-GR-line${price}`,
    dealId: DEAL_ID,
    minigridId: MINIGRID,
    number: 0,
    price,
    qty,
    side,
    type: TypeOrderEnum.dealGrid,
  }) as any

/** The same level as a freshly copied order: new id, same key. */
const copy = (g: any) => ({
  ...g,
  newClientOrderId: `CMB-GR-new${Math.random().toString(36).slice(2, 8)}`,
})

const buildBot = (opts: {
  lines: any[]
  freeQuote: number
  futures?: boolean
  exchangeInfo?: any
}) => {
  const linesQuote = opts.lines
    .filter((l) => l.side === OrderSideEnum.buy)
    .reduce((a, l) => a + l.qty * l.price, 0)
  const deal: any = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: DCADealStatusEnum.open,
    symbol: { symbol: PAIR, baseAsset: 'SYN', quoteAsset: 'USD' },
    currentBalances: { base: 0, quote: linesQuote + opts.freeQuote },
    levels: { complete: 1, all: 6 },
  }
  const full: any = { deal, initialOrders: [], currentOrders: [] }
  const minigrid: any = {
    initialGrids: [],
    currentOrders: opts.lines,
    schema: {
      _id: MINIGRID,
      dealId: DEAL_ID,
      botId: BOT_ID,
      status: 'active',
      symbol: { symbol: PAIR },
      currentBalances: { base: 0, quote: linesQuote },
    },
  }
  class TestBot extends Combo {
    reports: any[] = []
    saved: any[] = []
    isLong = true
    getDeal(id: string) {
      return id === DEAL_ID ? full : undefined
    }
    getOrdersByStatusAndDealId() {
      return []
    }
    getMinigridByDealId() {
      return [minigrid]
    }
    setMinigrid() {}
    async saveMinigrid(m: any, patch: any) {
      this.saved.push({ id: m.schema._id, patch })
    }
    async getExchangeInfo() {
      return opts.exchangeInfo === undefined
        ? {
            baseAsset: { minAmount: 0.00006, step: 0.00000001, name: 'SYN' },
            quoteAsset: { minAmount: 0.5, name: 'USD' },
          }
        : opts.exchangeInfo
    }
    async baseAssetPrecision() {
      return 8
    }
    handleErrors(...args: any[]) {
      this.reports.push(args)
    }
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
  }
  const bot = new (TestBot as any)(BOT_ID, ExchangeEnum.kraken, false)
  bot.futures = !!opts.futures
  return { bot, minigrid }
}

const place = (bot: any, news: any[]) =>
  bot.placeOrdersHoldingDealLock(BOT_ID, PAIR, DEAL_ID, { new: news, cancel: [] })

const sent = () => placed[placed.length - 1].new

const STORED = () => [
  line(73367.56, 0.0000507),
  line(74912.14, 0.0000507),
  line(76456.72, 0.0000507),
  line(78001.3, 0.00005),
  line(79545.88, 0.00005),
]

describe('combo grid levels below a raised venue minimum (spec 312)', () => {
  before(function () {
    this.timeout(240000)
    const req = createRequire(__filename)
    const Dca = req('./dcaHelper').default(FakeBase)
    Dca.prototype.placeOrdersHoldingDealLock = async function (
      _b: string,
      _s: string,
      _d: string,
      orders: any,
    ) {
      placed.push({ new: [...orders.new], cancel: [...orders.cancel] })
    }
    Combo = req('./comboHelper').default(Dca)
  })
  beforeEach(() => {
    useStore()
    placed = []
  })
  afterEach(releaseStore)

  it('§1.1.2 a stored 0.00005 level is raised to 0.00006 when the deal can pay', async () => {
    const stored = line(78001.3, 0.00005)
    const { bot, minigrid } = buildBot({ lines: [stored], freeQuote: 5 })
    await place(bot, [copy(stored)])
    expect(sent().map((g) => g.qty)).to.deep.equal([0.00006])
    expect(minigrid.currentOrders[0].qty).to.equal(0.00006)
    expect(bot.saved).to.have.length(1)
    expect(bot.saved[0].patch.currentBalances.quote).to.be.closeTo(
      0.00006 * 78001.3,
      1e-9,
    )
    expect(bot.reports).to.have.length(0)
  })

  it('§1.1.3 levels the free funds cannot raise are not sent; the user is told once', async () => {
    const lines = STORED()
    const { bot } = buildBot({ lines, freeQuote: 0.94 })
    await place(bot, lines.map(copy))
    expect(sent().map((g) => g.price)).to.deep.equal([73367.56])
    expect(sent()[0].qty).to.equal(0.00006)
    expect(bot.reports).to.have.length(1)
    const [msg, , , setError, sendError] = bot.reports[0]
    expect(msg).to.contain('order size is below the exchange minimum')
    expect(msg).to.contain(PAIR)
    expect(msg).to.contain('0.00006')
    expect(setError).to.equal(false)
    expect(sendError).to.equal(true)
    // The next pass (another restart) does not repeat the message.
    await place(bot, lines.slice(1).map(copy))
    expect(sent()).to.deep.equal([])
    expect(bot.reports).to.have.length(1)
  })

  it('§1.1.3 a futures level is refused, never raised', async () => {
    const stored = line(78001.3, 0.00005)
    const { bot, minigrid } = buildBot({
      lines: [stored],
      freeQuote: 1000,
      futures: true,
    })
    await place(bot, [copy(stored)])
    expect(sent()).to.deep.equal([])
    expect(minigrid.currentOrders[0].qty).to.equal(0.00005)
    expect(bot.reports).to.have.length(1)
  })

  it('§1.1.1/§1.2.1 compliant levels and non-grid orders go out unchanged', async () => {
    const ok = line(78001.3, 0.0001)
    const { bot } = buildBot({ lines: [ok], freeQuote: 0 })
    const tp = { ...line(80000, 0.00001, OrderSideEnum.sell), type: TypeOrderEnum.dealTP }
    await place(bot, [copy(ok), tp])
    expect(sent().map((g) => g.qty)).to.deep.equal([0.0001, 0.00001])
    expect(bot.reports).to.have.length(0)
    expect(bot.saved).to.have.length(0)
  })

  it('§1.1.4 fails open when the venue minimum is unknown', async () => {
    const stored = line(78001.3, 0.00005)
    const { bot } = buildBot({ lines: [stored], freeQuote: 0, exchangeInfo: null })
    await place(bot, [copy(stored)])
    expect(sent().map((g) => g.qty)).to.deep.equal([0.00005])
  })

  it('§1.1.4 coin-M lines are not checked', async () => {
    const stored = line(78001.3, 0.00005)
    const { bot } = buildBot({ lines: [stored], freeQuote: 0, futures: true })
    bot.coinm = true
    await place(bot, [copy(stored)])
    expect(sent().map((g) => g.qty)).to.deep.equal([0.00005])
    expect(bot.reports).to.have.length(0)
  })
})
