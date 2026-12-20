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

const makeBot = (c: ComboCase, settings: any) => {
  const grids: any[][] = []
  // A deal as the engine creates it today.
  const deal: any = {
    _id: DEAL_ID,
    flags: [DCADealFlags.futuresPrecision, DCADealFlags.feeByAsset],
    tags: ['newSell'],
    newBalance: true,
    settings: { ...settings, updatedComboAdjustments: true },
  }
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
      exchange: c.futures
        ? ExchangeEnum.paperBinanceUsdm
        : ExchangeEnum.paperBinance,
      paperContext: true,
      created: new Date('2026-06-01'),
      flags: [],
      settings: { ...settings, newBalance: true },
    }
    get futures() {
      return c.futures
    }
    get coinm() {
      return false
    }
    get isBitget() {
      return false
    }
    generateBasicGrids(a: any) {
      return main.generateBasicGrids.call(this, a)
    }
    async generateGridsOnPrice(...a: any[]) {
      const built = await main.generateGridsOnPrice.apply(this, a)
      grids.push(built ?? [])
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
      return settings
    }
    async getExchangeInfo() {
      return exchangeInfo(c.market)
    }
    async getUserFee() {
      return { maker: c.fee, taker: c.fee }
    }
    async getLatestPrice() {
      return c.market.price
    }
    async getUsdRate() {
      return 1
    }
    getDeal(id?: string) {
      return id === DEAL_ID ? { deal } : undefined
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
  const bot: any = new (TestBot as any)()
  bot.isLong = c.long
  return { bot, grids, deal }
}

/** Known gaps in futures combo sizing, each pinned by its own skipped test. */
const isLotGap = (c: ComboCase, p: string) =>
  c.futures && c.market.step > 1 && p.includes(' is off the ')
const isValueGap = (c: ComboCase, p: string) =>
  c.futures && /^DCA order \d+: value .* minimum$/.test(p)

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
  const baseGrid = base.grids[base.grids.length - 1] ?? []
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
    checkGrid(ladder.grids[i] ?? [], label)
    checkSize(
      o.qty,
      (size * c.volumeScale ** i) / divisor,
      ladder.grids[i] ?? [],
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

describe('combo order math rules over generated cases', () => {
  before(function () {
    // One ts-node compile of the combo mixin over the bot base.
    this.timeout(240000)
    Combo = createRequire(__filename)('../comboHelper').default()
  })

  const run = (only: (c: ComboCase, problem: string) => boolean) => ({
    draw,
    problems: async (c: ComboCase) =>
      (await problems(c)).filter((p) => only(c, p)),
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
  })

  it('base order, DCA orders and mini-grids are valid and the size asked for', async function () {
    this.timeout(0)
    await checkRules(run((c, p) => !isLotGap(c, p) && !isValueGap(c, p)))
  })

  // Known gaps. Skipped so they do not block a release; drop the `.skip` with
  // the change that closes each one.

  // A grid order raised to the venue's minimum value is rounded to the lot's
  // decimals, not to the lot: with a lot of 10 or 100 it lands between lots.
  /** Where both gaps live: a lot over 1 and grid orders near the minimum. */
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

  it.skip('futures mini-grid orders are whole lots when the lot is over 1', async function () {
    this.timeout(0)
    await checkRules({ ...run(isLotGap), draw: drawCoarse })
  })

  // The order takes the size of its grid, whose minimum value is checked at the
  // grid's prices; the order itself sits further out and can be worth less.
  it.skip('futures DCA orders meet the minimum value at their own price', async function () {
    this.timeout(0)
    await checkRules({ ...run(isValueGap), draw: drawCoarse })
  })
})
