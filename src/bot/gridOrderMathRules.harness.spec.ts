process.env.NODE_ENV = 'testing'

/**
 * Rules every grid bot order must obey, checked over generated settings and
 * markets.
 *
 * Drives the REAL helper mixin with the real grid builders borrowed from
 * MainBot, like `gridQuoteSellReserve.spec.ts`. Nothing is placed or cancelled.
 * How cases are drawn and searched wider: `orderMathRules.harness.ts`.
 */
import { describe, it, before } from 'mocha'
import { createRequire } from 'module'
import Big from 'big.js'
import {
  BotType,
  ExchangeEnum,
  OrderSideEnum,
  PositionSide,
  StrategyEnum,
} from '../../types'
import MainBot from './main'
import { MathHelper } from '../utils/math'
import {
  Market,
  Random,
  Simpler,
  checkRules,
  drawMarket,
  exchangeInfo,
  orderProblems,
  tickOf,
} from './orderMathRules.harness'

type GridCase = {
  market: Market
  futures: boolean
  /** value of one contract on a coin-margined pair; its budget is in coins */
  contract?: number
  /** what the bot holds at the start: LONG coin, SHORT quote or a short */
  long: boolean
  neutral: boolean
  profitCurrency: 'base' | 'quote'
  orderFixedIn: 'base' | 'quote'
  gridType: 'arithmetic' | 'geometric'
  levels: number
  /** range below and above the start price, in percent */
  below: number
  above: number
  fee: number
  feeOrder: boolean
  budget: number
}

const draw = (r: Random): GridCase => {
  const futures = r.bool()
  const market = drawMarket(r, futures)
  const levels = r.pick([r.int(2, 10), r.int(5, 30), r.int(20, 120)])
  const least = Math.max(market.minNotional, market.minQty * market.price)
  const [profitCurrency, orderFixedIn] = futures
    ? (['quote', 'base'] as const)
    : r.pick([
        ['quote', 'quote'],
        ['quote', 'base'],
        ['base', 'quote'],
        ['base', 'base'],
      ] as const)
  return {
    market,
    futures,
    long: r.bool(0.7),
    neutral: futures && r.bool(0.4),
    profitCurrency,
    orderFixedIn,
    gridType: r.pick(['arithmetic', 'geometric'] as const),
    levels,
    below: r.dec(1, 45, 1),
    above: r.dec(1, 80, 1),
    fee: r.pick([0, 0.0002, 0.00075, 0.001, 0.0026]),
    feeOrder: !futures && r.bool(0.7),
    budget: +(least * levels * r.pick([1.1, 1.5, 3, 10, 100])).toFixed(2) || 1,
  }
}

let Helper: any
let TestBot: any
let current: { c: GridCase; price: number }

const buildTestBot = () => {
  const main = MainBot.prototype as any
  class GridTestBot extends Helper {
    errors: string[] = []
    botId = '000000000000000000000001'
    userId = '000000000000000000000002'
    botType = BotType.grid
    log = false
    data: any
    get futures() {
      return current.c.futures
    }
    get coinm() {
      return !!current.c.contract
    }
    get isBitget() {
      return false
    }
    get currentLeverage() {
      return 1
    }
    generateBasicGrids(a: any) {
      return main.generateBasicGrids.call(this, a)
    }
    generateGridsOnPrice(...a: any[]) {
      return main.generateGridsOnPrice.apply(this, a)
    }
    getSellBuyCount(...a: any[]) {
      return main.getSellBuyCount.apply(this, a)
    }
    findClosestGrids(...a: any[]) {
      return main.findClosestGrids.apply(this, a)
    }
    baseAssetPrecision(s: string) {
      return main.baseAssetPrecision.call(this, s)
    }
    async getExchangeInfo() {
      const { market, contract } = current.c
      return exchangeInfo(
        contract ? { ...market, minNotional: contract } : market,
      )
    }
    async getUserFee() {
      return { maker: current.c.fee, taker: current.c.fee }
    }
    async getLatestPrice() {
      return current.price
    }
    getOrderId(prefix: string) {
      return prefix
    }
    async stop() {}
    handleErrors(m: string) {
      this.errors.push(m)
    }
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  return GridTestBot as any
}

const makeBot = (c: GridCase) => {
  const { market: m } = c
  const tick = tickOf(m)
  const round = (p: number) => +Math.max(p, tick).toFixed(m.tickDecimals)
  const strategy = c.long ? StrategyEnum.long : StrategyEnum.short
  current = { c, price: m.price }
  const bot: any = new TestBot()
  bot.data = {
    _id: '000000000000000000000001',
    exchange: ExchangeEnum.paperBinance,
    paperContext: true,
    created: new Date('2026-12-01'),
    initialPriceStart: m.price,
    symbol: { symbol: 'AAA-USDT', baseAsset: 'AAA', quoteAsset: 'USDT' },
    settings: {
      pair: 'AAA-USDT',
      futures: c.futures,
      coinm: !!c.contract,
      leverage: 1,
      strategy,
      futuresStrategy: c.futures && !c.neutral ? strategy : 'NEUTRAL',
      profitCurrency: c.profitCurrency,
      orderFixedIn: c.orderFixedIn,
      gridType: c.gridType,
      lowPrice: round(m.price * (1 - c.below / 100)),
      topPrice: round(m.price * (1 + c.above / 100)),
      levels: c.levels,
      sellDisplacement: 0,
      budget: c.budget,
      updatedBudget: true,
      newBalance: true,
      feeOrder: c.feeOrder,
    },
    position: { side: PositionSide.LONG, qty: 0, price: 0 },
  }
  return bot
}

type Order = { price: number; qty: number; side: OrderSideEnum }

const problems = async (c: GridCase): Promise<string[]> => {
  const { market: m } = c
  const tick = tickOf(m)
  const bot = makeBot(c)
  const { lowPrice, topPrice } = bot.data.settings
  // Levels closer than a few ticks land on the same price.
  if ((topPrice - lowPrice) / c.levels < tick * 4) {
    return []
  }
  await bot.generateGrids()
  if (await bot.refuseStartBelowMinimumBudget()) {
    return []
  }
  const ladder = async (price: number, side: OrderSideEnum) =>
    (await bot.generateCurrentGrids(price, side, true, false, true)) as Order[]
  const first = c.long ? OrderSideEnum.buy : OrderSideEnum.sell
  const grid = await ladder(m.price, first)
  const out: string[] = []
  if (grid.length !== c.levels) {
    out.push(`${grid.length} orders, want ${c.levels}`)
  }
  grid.forEach((o, i) => {
    const label = `${o.side} ${i + 1}`
    out.push(...orderProblems(o, m, label))
    if (i && o.price <= grid[i - 1].price) {
      out.push(`${label}: price is not above the last`)
    }
  })
  if (out.length) {
    return out
  }

  // --- what the whole grid commits ---
  const buys = grid.filter((o) => o.side === OrderSideEnum.buy)
  const sells = grid.filter((o) => o.side === OrderSideEnum.sell)
  const sumOf = (list: Order[], f: (o: Order) => number) =>
    list.reduce((a, o) => a + f(o), 0)
  const spend =
    sumOf(buys, (o) => o.qty * o.price) +
    sumOf(sells, (o) => o.qty * (c.futures ? o.price : m.price))
  const lots = grid.length * m.step * topPrice
  // A level is raised to the venue minimum by at most a tenth, or the start is
  // refused; fees and one grid step are part of the sizing. Fixed in base with
  // profit in base, the minimum itself carries another tenth.
  const gap = (topPrice / lowPrice) ** (1 / c.levels) - 1
  const raise =
    c.profitCurrency === 'base' && c.orderFixedIn === 'base' ? 1.21 : 1.1
  if (spend > c.budget * (raise + c.fee * 2 + gap) + lots * 2) {
    out.push(`commits ${spend} of a ${c.budget} budget`)
  }
  if (spend < c.budget * (1 - c.fee * 2 - gap * 2) - lots * 2) {
    out.push(`commits only ${spend} of a ${c.budget} budget`)
  }

  // --- the opening order covers the side it has to ---
  if (!c.futures && c.long && c.profitCurrency === 'quote') {
    const need = +sells.reduce((a, o) => a.plus(o.qty), new Big(0))
    const swap = await bot.getQtyToSwap()
    if (swap < need * (1 - 1e-12)) {
      out.push(`opening buys ${swap}, its sells need ${need}`)
    }
  }

  // --- walk the grid: a buy fills, then the sell one level up ---
  const prices: number[] = bot.initialGrid.map((g: any) => g.price.buy)
  for (let i = 0; i < prices.length - 1; i++) {
    const high = await ladder(prices[i + 1], OrderSideEnum.sell)
    const low = await ladder(prices[i], OrderSideEnum.buy)
    const buy = high.find((o) => o.price === prices[i])
    const sell = low.find((o) => o.price === prices[i + 1])
    const at = `level ${i + 1}`
    if (buy?.side !== OrderSideEnum.buy || sell?.side !== OrderSideEnum.sell) {
      out.push(`${at}: no buy below or no sell above it`)
      break
    }
    out.push(...orderProblems(buy, m, `${at} buy`))
    out.push(...orderProblems(sell, m, `${at} sell`))
    // Only the pair that traded changes; anything else would be re-placed.
    const moved = high.filter(
      (o) =>
        o !== buy &&
        !low.some(
          (l) => l.price === o.price && l.side === o.side && l.qty === o.qty,
        ),
    )
    if (moved.length) {
      out.push(`${at}: a fill also changes ${JSON.stringify(moved[0])}`)
    }
    // With no separate fee order the buy is raised by the fee, which falls
    // short of covering it by the fee on that fee.
    const net =
      c.futures || c.feeOrder ? buy.qty : buy.qty * (1 - c.fee + c.fee ** 2)
    // A sell raised to the venue minimum may not shrink to what is left after
    // the fee.
    const raised =
      sell.qty <= m.minQty || (sell.qty - m.step) * sell.price < m.minNotional
    if (
      c.profitCurrency === 'quote' &&
      sell.qty > net * (1 + 1e-9) &&
      !(raised && sell.qty <= buy.qty)
    ) {
      out.push(`${at}: sells ${sell.qty} of the ${net} it bought`)
    }
    // Profit in base spends what the sell brings on the buy below it. Both are
    // whole lots. With the size fixed in base every level uses the average
    // gap, so an arithmetic grid is out by its own gap's distance from it.
    const average =
      c.orderFixedIn === 'base'
        ? Math.max(1, (1 + gap) / (sell.price / buy.price))
        : 1
    if (
      c.profitCurrency === 'base' &&
      (buy.qty - m.step) * buy.price >
        (sell.qty + m.step * 1.001) * sell.price * average * (1 + c.fee)
    ) {
      out.push(
        `${at}: sells ${sell.qty} at ${sell.price} to pay for ${buy.qty} at ${buy.price}`,
      )
    }
    if (out.length) {
      break
    }
  }
  return out
}

/** Coin-margined pairs trade whole contracts of a fixed quote value. */
const COINM_PAIRS = [
  { price: 101234.5, tickDecimals: 1, contract: 100, step: 1e-8 },
  { price: 101234.5, tickDecimals: 1, contract: 1, step: 1e-8 },
  { price: 3456.78, tickDecimals: 2, contract: 10, step: 0.0001 },
  { price: 2.3456, tickDecimals: 4, contract: 10, step: 0.0001 },
  { price: 0.18765, tickDecimals: 5, contract: 1, step: 1e-8 },
] as const

const drawCoinm = (r: Random): GridCase => {
  const { contract, ...pair } = r.pick(COINM_PAIRS)
  const c = draw(r)
  // Contracts per level, kept in coins like the bot's budget.
  const perLevel = r.pick([r.dec(1, 5, 2), r.dec(5, 400, 2)])
  return {
    ...c,
    market: { ...pair, minQty: 0, minNotional: 0 },
    contract,
    futures: true,
    neutral: r.bool(0.4),
    profitCurrency: 'quote',
    orderFixedIn: 'base',
    feeOrder: false,
    budget: +((perLevel * contract * c.levels) / pair.price).toFixed(8),
  }
}

const coinmProblems = async (c: GridCase): Promise<string[]> => {
  const { market: m } = c
  const contract = c.contract as number
  const bot = makeBot(c)
  const { lowPrice, topPrice } = bot.data.settings
  if ((topPrice - lowPrice) / c.levels < tickOf(m) * 4) {
    return []
  }
  await bot.generateGrids()
  const first = c.long ? OrderSideEnum.buy : OrderSideEnum.sell
  const grid = (await bot.generateCurrentGrids(
    m.price,
    first,
    true,
    false,
    true,
  )) as Order[]
  const out: string[] = []
  if (grid.length !== c.levels) {
    out.push(`${grid.length} orders, want ${c.levels}`)
  }
  grid.forEach((o, i) => {
    const at = `${o.side} ${i + 1}`
    out.push(...orderProblems(o, m, at))
    const contracts = (o.qty * o.price) / contract
    // One coin lot is all the rounding may cost.
    const lot = (m.step * 1.5 * o.price) / contract + 1e-6
    if (Math.abs(contracts - Math.round(contracts)) > lot) {
      out.push(`${at}: ${contracts} is not whole contracts`)
    }
    const want = ((c.budget / c.levels) * o.price) / contract
    if (
      Math.round(contracts) < 1 ||
      Math.abs(contracts - Math.max(1, want)) > 1 + lot
    ) {
      out.push(`${at}: ${contracts} contracts, its share is ${want}`)
    }
  })
  return out
}

describe('grid order math rules over generated cases', () => {
  before(function () {
    this.timeout(240000)
    Helper = createRequire(__filename)('./helper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
    TestBot = buildTestBot()
  })

  it('levels are valid, fit the budget and trade what they hold', async function () {
    this.timeout(0)
    await checkRules<GridCase>({
      draw,
      problems,
      cases: 1500,
      simpler: {
        market: [
          {
            tickDecimals: 2,
            step: 0.01,
            minQty: 0.01,
            minNotional: 5,
            price: 100,
          },
        ],
        futures: [false],
        long: [true],
        neutral: [false],
        gridType: ['arithmetic'],
        levels: [2, 4, 10],
        below: [10],
        above: [10],
        fee: [0, 0.001],
        feeOrder: [true],
        budget: [100, 1000],
      } as Simpler<GridCase>,
    })
  })

  it('coin-margined levels are whole contracts of their share of the budget', async function () {
    this.timeout(0)
    await checkRules<GridCase>({
      draw: drawCoinm,
      problems: coinmProblems,
      cases: 1000,
      simpler: { long: [true], neutral: [false], levels: [2, 4, 10] },
    })
  })
})
