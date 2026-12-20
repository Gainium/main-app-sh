process.env.NODE_ENV = 'testing'

/**
 * Rules every combo base order, DCA order and mini-grid order must obey,
 * checked over generated settings and markets.
 *
 * Drives the REAL `getBaseOrder` and `createInitialDealOrders` with the real
 * grid builders borrowed from MainBot, like `ladderRounding.harness.spec.ts`.
 * Nothing is placed or cancelled. How cases are drawn and searched wider:
 * `../orderMathRules.harness.ts`.
 */
import { describe, it, before } from 'mocha'
import { createRequire } from 'module'
import Big from 'big.js'
import { BotType, DCADealFlags, ExchangeEnum } from '../../../types'
import MainBot from '../main'
import { MathHelper } from '../../utils/math'
import {
  Market,
  Random,
  Simpler,
  checkRules,
  drawMarket,
  exchangeInfo,
  orderProblems,
  tickOf,
} from '../orderMathRules.harness'

let Combo: any
let TestBot: any

type ComboCase = {
  market: Market
  long: boolean
  futures: boolean
  profitCurrency: 'base' | 'quote'
  sizeType: 'base' | 'quote' | 'usd'
  fee: number
  /** order value in quote; converted for a base-sized bot */
  value: number
  count: number
  step: number
  stepScale: number
  volumeScale: number
  gridLevel: number
  /** value of one contract on a coin-margined pair; `value` counts contracts */
  contract?: number
  /** Bitget sizes in coins, with `contract` as the least value of an order */
  bitget?: boolean
}

const draw = (r: Random): ComboCase => {
  const futures = r.bool()
  const market = drawMarket(r, futures)
  const gridLevel = r.int(1, 10)
  // From a grid the venue minimum barely funds up to a few thousand.
  const floor = Math.max(
    market.minNotional,
    market.minQty * market.price,
    market.step * market.price,
  )
  return {
    market,
    long: r.bool(),
    futures,
    profitCurrency: futures ? 'quote' : r.pick(['quote', 'base'] as const),
    sizeType: r.pick(['quote', 'quote', 'base', 'usd'] as const),
    fee: r.pick([0, 0.0002, 0.00075, 0.001, 0.0026]),
    value: +(floor * gridLevel * r.pick([1.5, 3, 10, 100])).toFixed(2) || 1,
    count: r.int(1, 12),
    step: r.pick([r.dec(0.3, 1, 2), r.dec(0.5, 5, 2)]),
    stepScale: r.pick([1, 1, r.dec(0.8, 1.5, 2)]),
    volumeScale: r.pick([1, 1, r.dec(1, 1.8, 2)]),
    gridLevel,
  }
}

const SIMPLE_MARKET: Market = {
  tickDecimals: 2,
  step: 0.01,
  minQty: 0.01,
  minNotional: 5,
  price: 100,
}

const DEAL_ID = 'order-math-rules-deal'

const gridKey = (budget: number, price: number) => `${budget} at ${price}`

/** What the bot under test reads. One case runs at a time. */
let current: {
  c: ComboCase
  settings: any
  grids: Map<string, any[]>
  deal: any
}

// Built once: a class per case would never be freed.
const buildTestBot = () => {
  const main = MainBot.prototype as any
  class TestBot extends Combo {
    math = new MathHelper()
    botId = '000000000000000000000001'
    userId = '000000000000000000000002'
    botType = BotType.combo
    exchange = {} as any
    orders = new Map()
    log = false
    hedge = false
    feeOrder = false
    errors: string[] = []
    data: any = {
      _id: '000000000000000000000001',
      userId: '000000000000000000000002',
      exchange: current.c.futures
        ? ExchangeEnum.paperBinanceUsdm
        : ExchangeEnum.paperBinance,
      paperContext: true,
      created: new Date('2026-06-01'),
      flags: [],
      settings: { ...current.settings, newBalance: true },
    }
    get futures() {
      return current.c.futures
    }
    get coinm() {
      return !!current.c.contract
    }
    get isBitget() {
      return !!current.c.bitget
    }
    generateBasicGrids(a: any) {
      return main.generateBasicGrids.call(this, a)
    }
    async generateGridsOnPrice(...a: any[]) {
      const built = await main.generateGridsOnPrice.apply(this, a)
      const { _budget, lowPrice, topPrice } = a[0]
      current.grids.set(
        gridKey(_budget, current.c.long ? lowPrice : topPrice),
        built ?? [],
      )
      return built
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
    async getAggregatedSettings() {
      return current.settings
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
      return current.c.market.price
    }
    async getUsdRate() {
      return 1
    }
    getDeal(id?: string) {
      return id === DEAL_ID ? { deal: current.deal } : undefined
    }
    getOrderId(prefix: string) {
      return prefix
    }
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    handleErrors(m: string) {
      this.errors.push(m)
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  return TestBot as any
}

const makeBot = (c: ComboCase, settings: any) => {
  /** by budget and price: a level's grid can be built more than once */
  const grids = new Map<string, any[]>()
  // A deal as the engine creates it today.
  const deal: any = {
    _id: DEAL_ID,
    flags: [DCADealFlags.futuresPrecision, DCADealFlags.feeByAsset],
    tags: ['newSell'],
    newBalance: true,
    settings: { ...settings, updatedComboAdjustments: true },
  }
  current = { c, settings, grids, deal }
  const bot: any = new TestBot()
  bot.isLong = c.long
  return { bot, grids, deal }
}

const problems = async (c: ComboCase) => {
  const { market: m } = c
  const size =
    c.sizeType === 'base' ? +(c.value / m.price).toPrecision(6) : c.value
  const settings = {
    useDca: true,
    futures: c.futures,
    coinm: false,
    profitCurrency: c.profitCurrency,
    orderSizeType: c.sizeType,
    orderSize: `${size}`,
    baseOrderSize: `${size}`,
    ordersCount: c.count,
    step: `${c.step}`,
    baseStep: `${c.step}`,
    stepScale: `${c.stepScale}`,
    volumeScale: `${c.volumeScale}`,
    gridLevel: `${c.gridLevel}`,
    baseGridLevels: `${c.gridLevel}`,
    strategy: c.long ? 'LONG' : 'SHORT',
  }
  const out: string[] = []
  const tick = tickOf(m)

  const checkGrid = (grid: any[], label: string) => {
    if (grid.length !== c.gridLevel) {
      out.push(`${label}: ${grid.length} grid orders, want ${c.gridLevel}`)
    }
    grid.forEach((g, i) => {
      out.push(...orderProblems(g, m, `${label} grid order ${i + 1}`))
      // Levels closer than a few ticks legitimately land on the same price.
      const wide = (m.price * c.step) / 100 / c.gridLevel > tick * 4
      if (i && wide && c.stepScale >= 1 && g.price <= grid[i - 1].price) {
        out.push(`${label} grid order ${i + 1}: price is not above the last`)
      }
    })
  }
  /** On futures the order opens exactly the position its grid unwinds. */
  const checkSize = (
    qty: number,
    want: number,
    grid: any[],
    /** the order's grid height as a share of its price */
    width: number,
    budget: number,
    label: string,
  ) => {
    const sum = +grid.reduce((acc, g) => acc.plus(g.qty), new Big(0))
    if (c.futures && qty !== sum) {
      out.push(`${label}: opens ${qty}, its grid closes ${sum}`)
    }
    const low = Math.min(...grid.map((g) => g.price))
    // Rounding each grid order down on its own would lose a lot per order, so
    // the grid carries the rest over and lands within two lots of its budget,
    // give or take which side of its grid gap each order is priced on.
    const paid = (budget * grid.length) / grid.reduce((a, g) => a + g.price, 0)
    const floor = Math.max(m.minQty, m.minNotional / low) + m.step
    if (
      c.futures &&
      m.step <= 1 &&
      paid / grid.length >= floor &&
      Math.abs(sum - paid) >
        m.step * 2 + paid * ((width * 2) / grid.length + c.fee * 2 + tick / low)
    ) {
      out.push(`${label}: its grid holds ${sum}, its budget pays for ${paid}`)
    }
    const least = Math.max(m.minQty, m.minNotional / low)
    if (want / grid.length < least + m.step) {
      return // the venue minimum decides the size, not the settings
    }
    // Fees on both sides, twice the grid's width, quote sums rounded up to a
    // price tick, and lots: one per grid order, plus two because a spot order
    // is rounded up again each time a fee is added.
    const slack =
      want * (width * 2 + c.fee * 4) + m.step * (grid.length + 2) + tick / low
    if (Math.abs(qty - want) > slack) {
      out.push(`${label}: qty ${qty} is far from the ${want} asked for`)
    }
  }

  const base = makeBot(c, settings)
  if (await base.bot.refuseDealBelowMinimumBudget('AAA-USDT')) {
    return [] // no deal starts on these settings
  }
  const order = await base.bot.getBaseOrder('AAA-USDT', DEAL_ID)
  out.push(...base.bot.errors.map((e: string) => `error raised: ${e}`))
  if (!order) {
    return [...out, 'no base order']
  }
  const baseGrid = base.grids.get(gridKey(order.minigridBudget, m.price)) ?? []
  out.push(
    ...orderProblems({ qty: +order.origQty, price: m.price }, m, 'base order'),
  )
  checkGrid(baseGrid, 'base order')
  checkSize(
    +order.origQty,
    c.sizeType === 'base' ? size : size / m.price,
    baseGrid,
    c.step / 100,
    +(order.minigridBudget ?? 0),
    'base order',
  )

  const ladder = makeBot(c, settings)
  const levels: any[] = await ladder.bot.createInitialDealOrders(
    'AAA-USDT',
    m.price,
    DEAL_ID,
    ladder.deal,
  )
  out.push(...ladder.bot.errors.map((e: string) => `error raised: ${e}`))
  const dir = c.long ? -1 : 1
  let prev = m.price
  let exact = m.price
  levels.forEach((o, i) => {
    const label = `DCA order ${i + 1}`
    out.push(...orderProblems(o, m, label))
    if (dir * (o.price - prev) <= 0) {
      out.push(`${label}: price ${o.price} is not beyond ${prev}`)
    }
    exact += dir * m.price * (c.step / 100) * c.stepScale ** i
    if (
      (m.price * c.step * Math.min(1, c.stepScale ** i)) / 100 >= tick &&
      Math.abs(o.price - exact) > tick * 1.001
    ) {
      out.push(`${label}: price ${o.price} is over a tick from ${exact}`)
    }
    const divisor =
      c.sizeType === 'base' ? 1 : c.sizeType === 'usd' ? m.price : o.price
    checkGrid(ladder.grids.get(gridKey(o.minigridBudget, o.price)) ?? [], label)
    checkSize(
      o.qty,
      (size * c.volumeScale ** i) / divisor,
      ladder.grids.get(gridKey(o.minigridBudget, o.price)) ?? [],
      (m.price * (c.step / 100) * c.stepScale ** i) / o.price,
      +(o.minigridBudget ?? 0),
      label,
    )
    prev = o.price
  })
  const next =
    exact + dir * m.price * (c.step / 100) * c.stepScale ** levels.length
  if (levels.length !== c.count && next > tick) {
    out.push(`ladder has ${levels.length} levels, ${c.count} configured`)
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

const drawCoinm = (r: Random): ComboCase => {
  const { contract, ...pair } = r.pick(COINM_PAIRS)
  const c = draw(r)
  return {
    ...c,
    market: { ...pair, minQty: 0, minNotional: 0 },
    contract,
    bitget: r.bool(0.2),
    futures: true,
    profitCurrency: 'base',
    sizeType: 'quote',
    fee: r.pick([0, 0.0002, 0.00055]),
    value: c.gridLevel * r.pick([r.int(1, 5), r.int(5, 400)]),
  }
}

/** An order opens whole contracts: exactly those its mini-grid unwinds. */
const coinmProblems = async (c: ComboCase): Promise<string[]> => {
  const { market: m } = c
  const contract = c.contract as number
  const settings = {
    useDca: true,
    futures: true,
    coinm: true,
    profitCurrency: c.profitCurrency,
    orderSizeType: c.sizeType,
    orderSize: `${c.value}`,
    baseOrderSize: `${c.value}`,
    ordersCount: c.count,
    step: `${c.step}`,
    baseStep: `${c.step}`,
    stepScale: `${c.stepScale}`,
    volumeScale: `${c.volumeScale}`,
    gridLevel: `${c.gridLevel}`,
    baseGridLevels: `${c.gridLevel}`,
    strategy: c.long ? 'LONG' : 'SHORT',
  }
  const out: string[] = []
  const whole = (o: { qty: number; price: number }, label: string) => {
    const contracts = (o.qty * o.price) / contract
    const near = Math.round(contracts)
    // One coin lot is all the rounding may cost.
    const lot = (m.step * 1.5 * o.price) / contract + 1e-6
    if (near < 1 || Math.abs(contracts - near) > lot) {
      out.push(`${label}: ${contracts} is not whole contracts`)
    }
    return near
  }
  const check = (
    o: { qty: number; price: number },
    grid: any[],
    want: number,
    /** the order's grid height as a share of its price */
    width: number,
    label: string,
  ) => {
    if (grid.length !== c.gridLevel) {
      out.push(`${label}: ${grid.length} grid orders, want ${c.gridLevel}`)
    }
    if (c.bitget) {
      const sum = +grid.reduce((acc, g) => acc.plus(g.qty), new Big(0))
      if (Math.abs(o.qty - sum) > m.step * 1.001) {
        out.push(`${label}: opens ${o.qty}, its grid closes ${sum}`)
      }
      return
    }
    const opens = whole(o, label)
    const closes = grid.reduce(
      (acc, g, i) => acc + whole(g, `${label} grid order ${i + 1}`),
      0,
    )
    if (opens !== closes) {
      out.push(`${label}: opens ${opens} contracts, its grid closes ${closes}`)
    }
    // Each grid order is rounded to a whole contract on its own.
    if (
      Math.abs(opens - want) >
      grid.length * 0.51 + 1 + want * ((1 + width * 1.05) * (1 + c.fee * 2) - 1)
    ) {
      out.push(`${label}: opens ${opens} contracts, ${want} asked for`)
    }
  }
  const base = makeBot(c, settings)
  if (await base.bot.refuseDealBelowMinimumBudget('AAA-USD')) {
    return []
  }
  const order = await base.bot.getBaseOrder('AAA-USD', DEAL_ID)
  if (!order) {
    return ['no base order']
  }
  check(
    { qty: +order.origQty, price: m.price },
    base.grids.get(gridKey(order.minigridBudget, m.price)) ?? [],
    c.value,
    c.step / 100,
    'base order',
  )
  const ladder = makeBot(c, settings)
  const levels: any[] = await ladder.bot.createInitialDealOrders(
    'AAA-USD',
    m.price,
    DEAL_ID,
    ladder.deal,
  )
  levels.forEach((o, i) =>
    check(
      o,
      ladder.grids.get(gridKey(o.minigridBudget, o.price)) ?? [],
      c.value * c.volumeScale ** i,
      (m.price * (c.step / 100) * c.stepScale ** i) / o.price,
      `DCA order ${i + 1}`,
    ),
  )
  out.push(
    ...[...base.bot.errors, ...ladder.bot.errors].map(
      (e: string) => `error raised: ${e}`,
    ),
  )
  return out
}

describe('combo order math rules over generated cases', () => {
  before(function () {
    // One ts-node compile of the combo mixin over the bot base.
    this.timeout(240000)
    Combo = createRequire(__filename)('../comboHelper').default()
    TestBot = buildTestBot()
  })

  const run = {
    draw,
    problems,
    cases: 2000,
    simpler: {
      market: [SIMPLE_MARKET],
      long: [true],
      futures: [false],
      profitCurrency: ['quote'],
      sizeType: ['quote'],
      fee: [0, 0.001],
      value: [100, 1000],
      count: [1, 2, 3],
      step: [1],
      stepScale: [1],
      volumeScale: [1],
      gridLevel: [1, 2, 5],
    } as Simpler<ComboCase>,
  }

  it('base order, DCA orders and mini-grids are valid and the size asked for', async function () {
    this.timeout(0)
    await checkRules(run)
  })

  /** A lot over 1 and grid orders near the venue minimum: rare in the draw. */
  const drawCoarse = (r: Random) => {
    let c = draw(r)
    while (
      !c.futures ||
      c.market.step <= 1 ||
      !c.market.minNotional ||
      c.value > c.market.minNotional * c.gridLevel * 2
    ) {
      c = draw(r)
    }
    return c
  }

  it('futures orders near the minimum are whole lots and worth enough', async function () {
    this.timeout(0)
    await checkRules({ ...run, draw: drawCoarse })
  })

  it('coin-margined orders open the whole contracts their grid closes', async function () {
    this.timeout(0)
    await checkRules<ComboCase>({
      draw: drawCoinm,
      problems: coinmProblems,
      cases: 10000,
      simpler: {
        long: [true],
        fee: [0],
        count: [1, 2],
        step: [1],
        stepScale: [1],
        volumeScale: [1],
      },
    })
  })
})
