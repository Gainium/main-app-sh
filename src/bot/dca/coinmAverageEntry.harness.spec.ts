process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec `414.coin-margined-average-entry-is-harmonic`.
 *
 * An inverse (coin-margined) contract books profit in the base coin as
 * `contracts · (1/entry − 1/exit)`, so a position's entry is the
 * contract-weighted HARMONIC mean of its fill prices. The shared position fold
 * (`MainBot.calculateAbstractPosition`) averaged it arithmetically, which sits
 * above the real entry. On a SHORT that let a trailing take profit pass the
 * spec 049 break-even floor while closing below the real entry, booking a loss.
 *
 * Drives the REAL fold, the REAL `dcaHelper.getAvgPrice` built on it, the REAL
 * `checkDealsStopLoss` floor, and the REAL start-time restore of a stored
 * average. `createDCABotHelper` is a mixin factory, so the helper is built on a
 * minimal base class: no stack, DB, Redis or exchange connection. Nothing here
 * places, cancels or saves anything.
 *
 * Fixture: the spec §3 deal's 53 entry fills (price, contracts of 1 USD).
 *
 * Run: `cd core && npm test`
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../../utils/math'
import { inverseAverageEntry } from '../inverseEntry'
import { closeIsAboveBreakEven } from './trailingCloseRetry'
import {
  CloseConditionEnum,
  DCACloseTriggerEnum,
  DCADealStatusEnum,
  ExchangeEnum,
  PositionSide,
  TypeOrderEnum,
} from '../../../types'

/** Synthetic ids — this file is public. */
const BOT_ID = '000000000000000000000b14'
const DEAL_ID = '000000000000000000000d14'
const SYMBOL = 'SOLUSD'

/** Spec §3: [fill price, contracts]. One contract = 1 USD. */
const FILLS: [number, number][] = [
  [53.8, 14],
  [53.9, 1],
  [54.01, 1],
  [54.11, 1],
  [54.22, 1],
  [54.33, 1],
  [54.44, 1],
  [54.56, 1],
  [54.68, 1],
  [54.8, 1],
  [54.92, 1],
  [55.04, 1],
  [55.17, 1],
  [55.3, 1],
  [55.43, 1],
  [55.57, 1],
  [55.71, 1],
  [55.85, 1],
  [55.99, 1],
  [56.13, 1],
  [56.28, 1],
  [56.44, 1],
  [56.59, 1],
  [56.75, 1],
  [56.91, 1],
  [57.07, 1],
  [57.24, 1],
  [57.41, 1],
  [57.59, 1],
  [57.77, 1],
  [57.95, 1],
  [58.13, 1],
  [58.32, 1],
  [58.51, 1],
  [58.71, 1],
  [58.91, 1],
  [59.11, 1],
  [59.32, 1],
  [59.54, 1],
  [59.75, 1],
  [59.97, 1],
  [60.2, 1],
  [60.43, 2],
  [60.67, 2],
  [60.9, 2],
  [61.15, 2],
  [61.4, 2],
  [61.65, 2],
  [61.91, 2],
  [62.18, 2],
  [62.45, 2],
  [62.72, 2],
  [63.0, 2],
]
const CONTRACTS = FILLS.reduce((a, [, c]) => a + c, 0)
const BASE = FILLS.reduce((a, [p, c]) => a + c / p, 0)
/** 77 / 1.341494 SOL = 57.3987 — the real entry. */
const HARMONIC = CONTRACTS / BASE
/** 57.568 — what the arithmetic fold stored (57.58 after the deal's rounding). */
const ARITHMETIC = FILLS.reduce((a, [p, c]) => a + c * p, 0) / CONTRACTS
const STORED_WRONG = 57.58
/** The fold rounds the price to the tick (0.01) at every fill; 53 fills drift up to ~2 ticks. */
const TICK_DRIFT = 0.02
/** Bybit inverse taker. */
const TAKER = 0.00055
/** The trailing take profit's armed level and the price it closed at. */
const ARMED_LEVEL = 57.34011
const CLOSE_PRICE = 57.43

const exchangeInfo = {
  pair: SYMBOL,
  priceAssetPrecision: 2,
  baseAsset: { minAmount: 0.00000001, step: 0.00000001, name: 'SOL' },
  quoteAsset: { minAmount: 1, step: 1, name: 'USD' },
}

const entryOrders = (side: 'BUY' | 'SELL') =>
  FILLS.map(([price, contracts], i) => ({
    clientOrderId: `D-${i === 0 ? 'BO' : 'RO'}-${i}`,
    dealId: DEAL_ID,
    botId: BOT_ID,
    symbol: SYMBOL,
    side,
    status: 'FILLED',
    type: i === 0 ? 'MARKET' : 'LIMIT',
    typeOrder: i === 0 ? TypeOrderEnum.dealStart : TypeOrderEnum.dealRegular,
    price: `${price}`,
    origQty: `${contracts / price}`,
    executedQty: `${(contracts / price).toFixed(8)}`,
    cummulativeQuoteQty: `${contracts}`,
    updateTime: 1_000 + i,
  }))

const loadModule = createRequire(__filename)
let MainBot: any
let Helper: any

/** A bare object carrying the real fold, for the fold-only cases. */
const folder = (coinm: boolean, isBitget = false) => ({
  math: new MathHelper(),
  coinm,
  isBitget,
  calculateAbstractPosition: MainBot.prototype.calculateAbstractPosition,
  async getExchangeInfo() {
    return coinm && !isBitget
      ? exchangeInfo
      : {
          ...exchangeInfo,
          quoteAsset: { ...exchangeInfo.quoteAsset, minAmount: 0.01 },
        }
  },
  async baseAssetPrecision() {
    return 8
  },
  handleErrors() {},
})

const fold = async (
  bot: any,
  rows: { qty: number; price: number; side: 'BUY' | 'SELL' }[],
) => {
  let pos: any = { side: PositionSide.LONG, qty: 0, price: 0 }
  for (const r of rows) {
    pos = await bot.calculateAbstractPosition({ ...r, symbol: SYMBOL }, pos)
  }
  return pos
}

class FakeBase {
  math = new MathHelper()
  botId = BOT_ID
  userId = '000000000000000000000u14'
  isLong = false
  futures = true
  coinm = true
  isBitget = false
  combo = false
  botType = 'dca'
  orders = new Map()
  data: any = {
    settings: { futures: true, coinm: true },
    exchange: ExchangeEnum.bybitCoinm,
    flags: [],
    paperContext: false,
  }
  constructor(..._a: any[]) {}
}

const makeDeal = (avgPrice: number): any => ({
  _id: DEAL_ID,
  botId: BOT_ID,
  symbol: { symbol: SYMBOL, baseAsset: 'SOL', quoteAsset: 'USD' },
  status: DCADealStatusEnum.open,
  strategy: 'SHORT',
  trailingMode: 'ttp',
  trailingLevel: ARMED_LEVEL,
  bestPrice: 57.3,
  avgPrice,
  displayAvg: avgPrice,
  initialPrice: 53.8,
  lastPrice: 63,
  parent: false,
  funds: [],
  // A short's booked position: the base its entries sold.
  initialBalances: { base: 4, quote: 0 },
  currentBalances: { base: 4 - BASE, quote: 0 },
  settings: { avgPrice, futures: true, coinm: true },
  tpSlTargetFilled: [],
})

const makeHelperBot = (
  deal: any,
  opts: { coinm?: boolean; isBitget?: boolean; dropLast?: boolean } = {},
) => {
  const all = entryOrders('SELL')
  const orders = opts.dropLast ? all.slice(0, -1) : all
  class TestBot extends Helper {
    public captured: (DCACloseTriggerEnum | undefined)[] = []
    public saved: Record<string, unknown>[] = []
    public logs: string[] = []
    public rebuilt = 0
    allowedMethods = new Set(['checkDealsStopLoss'])
    dealsForStopLoss = new Map([[DEAL_ID, ARMED_LEVEL]])
    isLong = false
    coinm = opts.coinm ?? true
    isBitget = opts.isBitget ?? false
    calculateAbstractPosition = MainBot.prototype.calculateAbstractPosition
    getOrdersByStatusAndDealId() {
      return orders
    }
    async getExchangeInfo() {
      return exchangeInfo
    }
    async baseAssetPrecision() {
      return 8
    }
    getDeal(id: string) {
      return id === DEAL_ID
        ? { deal, closeBySl: false, initialOrders: [] }
        : undefined
    }
    getLastStreamData() {
      return { price: CLOSE_PRICE }
    }
    async getAggregatedSettings() {
      return {
        useSl: false,
        trailingSl: false,
        slPerc: '-10',
        useTp: true,
        trailingTp: true,
        trailingTpPerc: '0.070',
        tpPerc: '0.310',
        dealCloseCondition: CloseConditionEnum.tp,
        dealCloseConditionSL: CloseConditionEnum.tp,
        useMultiTp: false,
        multiTp: [],
        useMultiSl: false,
        multiSl: [],
        useMinTP: false,
        moveSL: false,
        avgPrice: deal.avgPrice,
      }
    }
    async getUserFee() {
      return { maker: 0.0002, taker: TAKER }
    }
    async closeDealById(...args: unknown[]) {
      this.captured.push(args[10] as DCACloseTriggerEnum)
    }
    async saveDeal(_d: unknown, fields?: Record<string, unknown>) {
      if (fields) this.saved.push(fields)
    }
    async updateUsage() {}
    async createCurrentDealOrders() {
      this.rebuilt++
      return []
    }
    async disarmTrailing(d: any) {
      d.deal.trailingMode = undefined
      d.deal.trailingLevel = undefined
    }
    async setDealForStopLoss() {}
    handleLog(m: string) {
      this.logs.push(m)
    }
    handleDebug() {}
    handleWarn() {}
    handleErrors(m: string) {
      this.logs.push(`ERROR ${m}`)
    }
  }
  return new (TestBot as any)()
}

describe('coin-margined average entry is the harmonic mean (spec 414)', () => {
  before(function () {
    // One ts-node compile of the bot modules.
    this.timeout(180000)
    MainBot = loadModule('../main').default
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })

  it('§3 the fixture: real entry 57.40, arithmetic 57.57', () => {
    expect(CONTRACTS).to.equal(77)
    expect(HARMONIC).to.be.closeTo(57.3987, 1e-4)
    expect(ARITHMETIC).to.be.closeTo(57.568, 1e-3)
  })

  it('§2.1 inverseAverageEntry is ΣC / Σ(C/p)', () => {
    expect(inverseAverageEntry(100, 100, 100, 200)).to.be.closeTo(
      133.3333,
      1e-4,
    )
    expect(inverseAverageEntry(0, 0, 14, 53.8)).to.equal(53.8)
    // An add too small to be a contract leaves the price where it was.
    expect(inverseAverageEntry(14, 53.8, 0, 60)).to.equal(53.8)
    expect(Number.isNaN(inverseAverageEntry(0, 0, 0, 60))).to.equal(true)
  })

  it('§2.1/§2.2 the coin-margined fold lands on the real entry and the base actually traded', async () => {
    const pos = await fold(
      folder(true),
      FILLS.map(([p, c]) => ({ qty: c / p, price: p, side: 'SELL' as const })),
    )
    expect(pos.side).to.equal(PositionSide.SHORT)
    expect(pos.price).to.be.closeTo(HARMONIC, TICK_DRIFT)
    expect(pos.price).to.be.below(ARITHMETIC - 0.1)
    expect(pos.qty).to.be.closeTo(BASE, 5e-4)
  })

  it('§2.1 a long is averaged the same way (2 × 100 contracts at 100 and 200 → 133.33)', async () => {
    const pos = await fold(folder(true), [
      { qty: 1, price: 100, side: 'BUY' },
      { qty: 0.5, price: 200, side: 'BUY' },
    ])
    expect(pos.side).to.equal(PositionSide.LONG)
    expect(pos.price).to.equal(133.33)
    expect(pos.qty).to.be.closeTo(1.5, 1e-4)
  })

  it('§2.3 a reduction keeps the entry; a full close empties it', async () => {
    const bot = folder(true)
    const open = [
      { qty: 1, price: 100, side: 'BUY' as const },
      { qty: 0.5, price: 200, side: 'BUY' as const },
    ]
    const reduced = await fold(bot, [
      ...open,
      { qty: 0.5, price: 150, side: 'SELL' as const },
    ])
    expect(reduced.price).to.equal(133.33)
    expect(reduced.side).to.equal(PositionSide.LONG)
    const closed = await fold(bot, [
      ...open,
      { qty: 200 / 150, price: 150, side: 'SELL' as const },
    ])
    expect(closed.qty).to.equal(0)
    expect(closed.price).to.equal(0)
  })

  it('§2.4 linear and Bitget coin-margined positions keep the base-weighted mean', async () => {
    const rows = [
      { qty: 1, price: 100, side: 'BUY' as const },
      { qty: 1, price: 200, side: 'BUY' as const },
    ]
    expect((await fold(folder(false), rows)).price).to.equal(150)
    expect((await fold(folder(true, true), rows)).price).to.equal(150)
  })

  it('§1 getAvgPrice of the deal answers the real entry, not 57.58', async () => {
    const bot = makeHelperBot(makeDeal(STORED_WRONG))
    const { avg } = await bot.getAvgPrice(DEAL_ID)
    expect(avg).to.be.closeTo(HARMONIC, TICK_DRIFT)
  })

  it('§3 against the real entry the floor refuses the reported close at 57.43', async () => {
    expect(
      closeIsAboveBreakEven({
        last: CLOSE_PRICE,
        avg: STORED_WRONG,
        taker: TAKER,
        isLong: false,
      }),
    ).to.equal(true) // what happened
    expect(
      closeIsAboveBreakEven({
        last: CLOSE_PRICE,
        avg: HARMONIC,
        taker: TAKER,
        isLong: false,
      }),
    ).to.equal(false)

    const deal = makeDeal(0)
    const bot = makeHelperBot(deal)
    const { avg } = await bot.getAvgPrice(DEAL_ID)
    deal.avgPrice = avg
    deal.settings.avgPrice = avg
    await bot.checkDealsStopLoss(BOT_ID, SYMBOL)
    expect(bot.captured).to.have.length(0)
    expect(bot.logs.join('\n')).to.match(/refused below break even/)
  })

  it('§2.6 a stored arithmetic average is restored to the real entry on start, placing nothing', async () => {
    const deal = makeDeal(STORED_WRONG)
    const bot = makeHelperBot(deal)
    await bot.restoreCoinmAverage({ deal, initialOrders: [] })
    expect(deal.avgPrice).to.be.closeTo(HARMONIC, TICK_DRIFT)
    expect(deal.settings.avgPrice).to.equal(deal.avgPrice)
    expect(bot.saved).to.have.length(1)
    expect(bot.rebuilt).to.equal(1)
    expect(bot.captured).to.have.length(0)

    // Already right: no write.
    const again = makeHelperBot(deal)
    await again.restoreCoinmAverage({ deal, initialOrders: [] })
    expect(again.saved).to.have.length(0)
  })

  it('§2.6 the restore leaves linear and Bitget coin-margined deals alone', async () => {
    for (const opts of [{ coinm: false }, { isBitget: true }]) {
      const deal = makeDeal(STORED_WRONG)
      const bot = makeHelperBot(deal, opts)
      await bot.restoreCoinmAverage({ deal, initialOrders: [] })
      expect(deal.avgPrice).to.equal(STORED_WRONG)
      expect(bot.saved).to.have.length(0)
    }
  })

  it('§2.6 the restore writes nothing when the order map misses a fill the deal booked', async () => {
    const deal = makeDeal(STORED_WRONG)
    const bot = makeHelperBot(deal, { dropLast: true })
    await bot.restoreCoinmAverage({ deal, initialOrders: [] })
    expect(deal.avgPrice).to.equal(STORED_WRONG)
    expect(bot.saved).to.have.length(0)
  })
})
