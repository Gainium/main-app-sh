process.env.NODE_ENV = 'testing'

/**
 * Rules every DCA order must obey, checked over generated settings and markets.
 *
 * Drives the REAL `createInitialDealOrders` and `getTPOrder` on a minimal base
 * class, like `ladderRounding.harness.spec.ts`. Nothing is placed or cancelled.
 * How cases are drawn and searched wider: `../orderMathRules.harness.ts`.
 */
import { describe, it, before } from 'mocha'
import { createRequire } from 'module'
import Big from 'big.js'
import MainBot from '../main'
import { MathHelper } from '../../utils/math'
import { ExchangeEnum } from '../../../types'
import { shouldRearmTpTargets } from './multiTpCompletion'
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

const DEAL_ID = 'order-math-rules-deal'

class FakeBase {
  math = new MathHelper()
  botId = '000000000000000000000001'
  userId = '000000000000000000000002'
  isLong = true
  futures = false
  coinm = false
  combo = false
  hedge = false
  kucoinSpot = false
  zeroFee = false
  isBitget = false
  tpAr = false
  slAr = false
  scaleAr = false
  botType = 'dca'
  data: any = {
    exchange: ExchangeEnum.binance,
    flags: [],
    paperContext: false,
  }
  constructor(..._a: any[]) {}
}

let Helper: any

const makeBot = (o: {
  market: Market
  settings: any
  futures: boolean
  fee: number
  deal?: any
  orders?: any[]
}): any => {
  const info = exchangeInfo(o.market)
  const rows = o.orders ?? []
  class TestBot extends Helper {
    errors: string[] = []
    getDeal(id: string) {
      return o.deal && id === DEAL_ID ? { deal: o.deal } : undefined
    }
    getOrdersByStatusAndDealId({ status }: any) {
      const wanted = status ? [status].flat() : undefined
      return rows.filter((r) => !wanted || wanted.includes(r.status))
    }
    findBaseOrderByDeal() {
      return rows.find((r) => r.typeOrder === 'dealStart')
    }
    async getAggregatedSettings() {
      return o.settings
    }
    async getExchangeInfo() {
      return info
    }
    async getUserFee() {
      return { maker: o.fee, taker: o.fee }
    }
    baseAssetPrecision(s: string) {
      return (MainBot.prototype as any).baseAssetPrecision.call(this, s)
    }
    async getUsdRate() {
      return 1
    }
    async profitBase() {
      return false
    }
    getPendingReduceFunds() {
      return { base: 0, quote: 0 }
    }
    currentDealFeeIsThirdAssetOnly() {
      return false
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
  bot.isLong = o.settings.strategy === 'LONG'
  bot.futures = o.futures
  bot.data.settings = o.settings
  return bot
}

const baseSettings: any = {
  useDca: true,
  useTp: true,
  useSl: false,
  useMultiTp: false,
  useMultiSl: false,
  trailingTp: false,
  dcaVolumeBaseOn: 'scale',
  scaleDcaType: 'percentage',
  dealCloseCondition: 'tp',
  dealCloseConditionSL: 'tp',
  indicators: [],
  indicatorGroups: [],
}

const SIMPLE_MARKET: Market = {
  tickDecimals: 2,
  step: 0.01,
  minQty: 0.01,
  minNotional: 5,
  price: 100,
}

type LadderCase = {
  market: Market
  long: boolean
  futures: boolean
  condition: 'percentage' | 'custom'
  sizeType: 'base' | 'quote' | 'usd'
  /** order value in quote; converted for a base-sized bot */
  value: number
  count: number
  step: number
  stepScale: number
  volumeScale: number
  tp: number
}

const drawLadder = (r: Random, futures = r.bool()): LadderCase => ({
  market: drawMarket(r, futures),
  long: r.bool(),
  futures,
  condition: r.pick(['percentage', 'percentage', 'custom'] as const),
  sizeType: r.pick(['quote', 'quote', 'base', 'usd'] as const),
  value: r.pick([r.dec(1, 20, 2), r.dec(5, 500, 2), r.dec(100, 20000, 0)]),
  count: r.int(1, 30),
  step: r.pick([r.dec(0.1, 1, 2), r.dec(0.5, 5, 2), r.dec(2, 20, 1)]),
  stepScale: r.pick([1, 1, r.dec(0.5, 2, 2)]),
  volumeScale: r.pick([1, 1, r.dec(0.5, 2, 2)]),
  tp: r.pick([r.dec(0.1, 1, 2), r.dec(0.5, 10, 2)]),
})

const ladderProblems = async (c: LadderCase) => {
  const { market: m } = c
  const size =
    c.sizeType === 'base' ? +(c.value / m.price).toPrecision(6) : c.value
  const settings = {
    ...baseSettings,
    strategy: c.long ? 'LONG' : 'SHORT',
    dcaCondition: c.condition,
    orderSizeType: c.sizeType,
    orderSize: `${size}`,
    baseOrderSize: `${size}`,
    ordersCount: c.count,
    activeOrdersCount: c.count,
    step: `${c.step}`,
    stepScale: `${c.stepScale}`,
    volumeScale: `${c.volumeScale}`,
    tpPerc: `${c.tp}`,
    futures: c.futures,
    dcaCustom: Array.from({ length: c.count }, (_, i) => ({
      step: `${c.step}`,
      size: `${size}`,
      uuid: `${i}`,
    })),
  }
  const bot = makeBot({ market: m, settings, futures: c.futures, fee: 0.001 })
  const all: any[] = await bot.createInitialDealOrders(
    'AAA-USDT',
    m.price,
    DEAL_ID,
  )
  const levels = all.filter((o) => o.type === 'dealRegular')
  const tp = all.find((o) => o.type === 'dealTP')
  const out: string[] = bot.errors.map((e: string) => `error raised: ${e}`)
  const dir = c.long ? -1 : 1
  const tick = tickOf(m)
  let prev = m.price
  let exact = m.price
  levels.forEach((o, i) => {
    const label = `DCA order ${i + 1}`
    out.push(...orderProblems(o, m, label))
    if (dir * (o.price - prev) <= 0) {
      out.push(`${label}: price ${o.price} is not beyond ${prev}`)
    }
    const stepPrice = (c.step / 100) * c.stepScale ** i
    exact += dir * m.price * stepPrice
    // Under one tick apart, levels are pushed a tick each and leave the curve.
    if (
      c.condition === 'percentage' &&
      (m.price * c.step * Math.min(1, c.stepScale ** i)) / 100 >= tick &&
      Math.abs(o.price - exact) > tick * 1.001
    ) {
      out.push(`${label}: price ${o.price} is over a tick from ${exact}`)
    }
    const volume = c.condition === 'custom' ? 1 : c.volumeScale ** i
    const divisor =
      c.sizeType === 'base' ? 1 : c.sizeType === 'usd' ? m.price : o.price
    const want = Math.max(
      (size * volume) / divisor,
      m.minQty,
      m.minNotional / o.price,
    )
    // The last term is float precision, felt only on absurdly large orders.
    if (Math.abs(o.qty - want) > m.step * 1.001 + want * 1e-14) {
      out.push(`${label}: qty ${o.qty} is over a step from ${want}`)
    }
    prev = o.price
  })
  if (levels.length !== c.count && (!c.long || prev > 2 * tick)) {
    // A long ladder legitimately stops when the next level is at or below 0.
    const next =
      c.condition === 'custom'
        ? prev * (1 - c.step / 100)
        : exact - m.price * (c.step / 100) * c.stepScale ** levels.length
    if (!c.long || next > tick) {
      out.push(`ladder has ${levels.length} levels, ${c.count} configured`)
    }
  }
  if (!tp) {
    out.push('no take profit')
  } else {
    out.push(...orderProblems(tp, m, 'take profit'))
    if (-dir * (tp.price - m.price) <= 0 && tp.price > tick) {
      out.push(`take profit: price ${tp.price} is not past ${m.price}`)
    }
  }
  return out
}

type CloseCase = {
  market: Market
  long: boolean
  futures: boolean
  fee: number
  /** entry fills in quantity steps; the first one is the base order */
  fills: number[]
  /** the last fill was cancelled part-filled instead of filled */
  lastCanceled: boolean
  /** share of the position already closed, 0 for none */
  closed: number
  tp: number
  /** take-profit ladder shares in percent; empty for a single target */
  targets: number[]
  /** the targets are stop losses instead */
  sl?: boolean
}

const drawClose = (r: Random): CloseCase => {
  const futures = r.bool()
  const market = drawMarket(r, futures)
  // A position worth from around the venue minimum up to a few thousand.
  const value = r.pick([r.dec(5, 40, 2), r.dec(20, 400, 1), r.dec(100, 5e3, 0)])
  const steps = Math.max(
    1,
    Math.ceil(market.minQty / market.step),
    Math.ceil(value / market.price / market.step),
  )
  const fills = Array.from({ length: r.int(1, 6) }, () =>
    Math.max(1, Math.round(steps * r.dec(0.5, 2, 2))),
  )
  let left = 100
  const targets: number[] = []
  if (r.bool()) {
    const n = r.int(2, 5)
    for (let i = 0; i < n - 1; i++) {
      const share = r.int(1, left - (n - 1 - i))
      targets.push(share)
      left -= share
    }
    targets.push(left)
  }
  return {
    market,
    long: r.bool(),
    futures,
    fee: r.pick([0, 0.0002, 0.00075, 0.001, 0.0026]),
    fills,
    lastCanceled: r.bool(0.2),
    closed: r.bool(0.3) ? r.dec(0.1, 0.8, 2) : 0,
    tp: r.pick([r.dec(0.2, 1, 2), r.dec(0.5, 10, 2)]),
    targets,
  }
}

/** The close orders the engine builds for a deal in this state. */
const closeOrders = async (
  c: CloseCase,
  closes: { qty: number; price: number; target?: string }[],
) => {
  const { market: m } = c
  const qtyOf = (steps: number) => +new Big(m.step).times(steps)
  const entry = qtyOf(c.fills.reduce((a, b) => a + b, 0))
  const closed = +closes.reduce((acc, o) => acc.plus(o.qty), new Big(0))
  const held = +new Big(entry).minus(closed)
  const row = (o: any) => ({ dealId: DEAL_ID, status: 'FILLED', ...o })
  const rows: any[] = [
    ...c.fills.map((steps, i) => {
      const canceled = c.lastCanceled && i > 0 && i === c.fills.length - 1
      return row({
        typeOrder: i === 0 ? 'dealStart' : 'dealRegular',
        status: canceled ? 'CANCELED' : 'FILLED',
        side: c.long ? 'BUY' : 'SELL',
        executedQty: `${qtyOf(steps)}`,
        origQty: `${qtyOf(canceled ? steps * 2 : steps)}`,
        price: `${m.price}`,
        clientOrderId: `entry-${i}`,
      })
    }),
    ...closes.map((o, i) =>
      row({
        typeOrder: 'dealTP',
        side: c.long ? 'SELL' : 'BUY',
        executedQty: `${o.qty}`,
        origQty: `${o.qty}`,
        price: `${o.price}`,
        clientOrderId: `close-${i}`,
        tpSlTarget: o.target,
      }),
    ),
  ]
  const deal: any = {
    _id: DEAL_ID,
    symbol: { symbol: 'AAA-USDT', baseAsset: 'AAA', quoteAsset: 'USDT' },
    status: 'open',
    // Gross of what the deal has closed, as the engine keeps it.
    size: entry * (c.long ? 1 : -1),
    tpHistory: closes.map((o, i) => ({ ...o, id: `close-${i}` })),
    tpSlTargetFilled: closes.flatMap((o) => (o.target ? [o.target] : [])),
    reduceFunds: [],
    funds: [],
    avgPrice: m.price,
    lastPrice: m.price,
    initialPrice: m.price,
    currentBalances: c.long
      ? { base: held, quote: 0 }
      : { base: 0, quote: held * m.price },
    initialBalances: { base: 0, quote: 0 },
  }
  const settings = {
    ...baseSettings,
    strategy: c.long ? 'LONG' : 'SHORT',
    orderSizeType: 'quote',
    baseOrderSize: '10',
    tpPerc: `${c.tp}`,
    futures: c.futures,
    useMultiTp: !c.sl && c.targets.length > 0,
    useSl: !!c.sl,
    useMultiSl: !!c.sl,
    slPerc: `${-c.tp}`,
    multiSl: c.targets.map((amount, i) => ({
      uuid: `tp-${i}`,
      target: `${-(c.tp * (i + 1)).toFixed(2)}`,
      amount: `${amount}`,
    })),
    multiTp: c.targets.map((amount, i) => ({
      uuid: `tp-${i}`,
      target: `${+(c.tp * (i + 1)).toFixed(2)}`,
      amount: `${amount}`,
    })),
  }
  const bot = makeBot({
    market: m,
    settings,
    futures: c.futures,
    fee: c.fee,
    deal,
    orders: rows,
  })
  const orders: any[] =
    (await bot.getTPOrder(
      'AAA-USDT',
      m.price,
      [],
      m.price,
      m.price,
      DEAL_ID,
      deal,
      false,
      !!c.sl,
    )) ?? []
  // Asked the way `processFilledOrder` asks it, about the last fill.
  const filled = deal.tpSlTargetFilled.length
  const goesOn =
    !filled ||
    shouldRearmTpTargets({
      configuredTargets: c.targets.length,
      filledTargets: filled,
      remainingQty: await bot.remainingCloseQty(
        { deal, initialOrders: [], currentOrders: [] },
        rows[rows.length - 1],
      ),
    })
  return { orders, entry, held, goesOn, errors: bot.errors as string[] }
}

/**
 * Close a deal the way the engine does: build the orders, fill the nearest
 * one, rebuild the rest, until nothing is left to place.
 *
 * `rule` picks what is judged:
 * - `orders`: every close order is valid and the ladder closes what it should;
 * - `tiny`: a spot position too small to close never trades more than it has;
 * - `cover`: the orders first placed cover a whole futures position.
 */
const closeProblems = async (
  c: CloseCase,
  rule: 'orders' | 'tiny' | 'cover',
) => {
  const { market: m } = c
  const closes: { qty: number; price: number; target?: string }[] = []
  const entrySteps = c.fills.reduce((a, b) => a + b, 0)
  const before = Math.floor(entrySteps * c.closed)
  if (before) {
    closes.push({ qty: +new Big(m.step).times(before), price: m.price })
  }
  for (let round = 0; ; round++) {
    const at = `round ${round + 1}`
    const { orders, entry, held, goesOn, errors } = await closeOrders(c, closes)
    if (
      rule === 'tiny' &&
      goesOn &&
      round > 0 &&
      c.long &&
      !c.futures &&
      held - entry * c.fee < m.step * (1 - 1e-9)
    ) {
      // Less than a lot once the entry fee is paid: nothing can be sold, so
      // the deal is finished and must not wait for its next target.
      return [`${at}: ${held} held cannot be sold, yet the deal stays open`]
    }
    if (!goesOn) {
      // The engine closes the deal here and sells what is left over, as long
      // as that is more than the venue's minimum quantity.
      return c.futures && held > 0 && held <= m.minQty
        ? [`${at}: deal ends with ${held} of the futures position still open`]
        : []
    }
    // The worst price the deal may close at decides what the venue accepts.
    const up = c.long !== !!c.sl
    const last = 1 + ((up ? 1 : -1) * c.tp * (c.targets.length || 1)) / 100
    const closable =
      held >= m.minQty + m.step &&
      (c.futures ||
        (held - entry * c.fee - m.step) * m.price * Math.min(1, last) >=
          m.minNotional)
    if (held <= 0) {
      return []
    }
    const sum = orders.reduce((acc, o) => acc.plus(o.qty), new Big(0))
    // A short pays for its buy-back out of what its own sells raised. A close
    // raised to the venue minimum may use the profit, never more.
    const funded = orders.length
      ? (held * m.price) / Math.min(...orders.map((o) => o.price))
      : held
    if (!closable) {
      // Too small to close normally. It may be refused or wait for a better
      // price, but must still not trade more than the deal has.
      // A short also owes the base its buys lose to the fee.
      const owed = entry / (1 - c.fee) - (entry - held) + m.step
      return rule === 'tiny' &&
        !c.futures &&
        sum.gt((c.long ? held : Math.max(funded, owed)) * (1 + 1e-9))
        ? [`${at}: too small to close, yet closes ${sum} of ${held}`]
        : []
    }
    if (rule === 'cover') {
      // Orders already resting are not resized when another one fills, so what
      // the first ladder leaves out stays open. The close sells it only when it
      // is more than the venue's minimum quantity.
      const left = new Big(held).minus(sum)
      return c.futures && left.gt(0) && left.lte(m.minQty)
        ? [`${at}: orders for ${sum} leave ${left} of ${held} with no close`]
        : []
    }
    if (!orders.length) {
      return [`${at}: no close order for ${held} held (${errors.join('; ')})`]
    }
    const out: string[] = []
    orders.forEach((o, i) => {
      const label = `${at} close ${i + 1}`
      // A reduce-only futures close may rest under the value minimum.
      out.push(...orderProblems(o, m, label, { minNotional: !c.futures }))
      // A stop's percentage is net of fees, so a tight one may sit a round trip
      // of fees on the other side of the entry.
      const edge =
        m.price * (1 + (c.sl ? (up ? -1 : 1) * (c.fee * 2.02) : 0)) +
        (c.sl ? (up ? -1 : 1) * tickOf(m) : 0)
      if (up ? o.price <= edge : o.price >= edge) {
        out.push(
          `${label}: price ${o.price} is on the wrong side of ${m.price}`,
        )
      }
    })
    if (out.length) {
      return out
    }
    const closed = new Big(entry).minus(held)
    // What the deal can close. On spot the fee is charged in base: a long owns
    // that much less, a short must buy that much more.
    const exact = c.futures
      ? held
      : c.long
        ? +new Big(entry).times(1 - c.fee).minus(closed)
        : +new Big(entry).div(1 - c.fee).minus(closed)
    // A buy-back of a part lot rounds up to a whole one.
    const most =
      c.long || c.futures
        ? exact * (1 + 1e-9)
        : Math.max(exact + m.step * 1.001, funded + m.step * 1.001)
    if (sum.gt(most)) {
      return [`${at}: closes ${sum} in total, the deal can close ${exact}`]
    }
    // Up to two lot steps per target are lost to rounding; the next round
    // sizes from what is left and picks them up.
    if (sum.lt(new Big(exact).minus(m.step * 2 * (c.targets.length + 1)))) {
      return [`${at}: closes only ${sum} in total of ${exact}`]
    }
    // Each target but the last takes its share and no more, unless a share is
    // so small that the venue minimum sets the size.
    const shares = c.targets.map((t) => (exact * t) / 100)
    if (
      round === 0 &&
      m.step <= 1 &&
      orders.length === c.targets.length &&
      shares.every(
        (q) =>
          q >= m.minQty + m.step &&
          (q - m.step) * m.price * Math.min(1, last) >= m.minNotional,
      )
    ) {
      const over = orders.findIndex(
        (o, i) => i < orders.length - 1 && o.qty > shares[i] * (1 + 1e-9),
      )
      if (over >= 0) {
        return [
          `${at} close ${over + 1}: takes ${orders[over].qty}, its share is ${shares[over]}`,
        ]
      }
    }
    const final = !c.targets.length || round === c.targets.length - 1
    if (final) {
      return c.futures && !sum.eq(held)
        ? [`${at}: final close ${sum} leaves part of ${held} open`]
        : []
    }
    closes.push({
      qty: orders[0].qty,
      price: orders[0].price,
      target: orders[0].tpSlTarget,
    })
  }
}

describe('DCA order math rules over generated cases', () => {
  before(function () {
    // One ts-node compile of the DCA module.
    this.timeout(240000)
    Helper = createRequire(__filename)('../dcaHelper').default(FakeBase as any)
  })

  it('DCA ladder: every order is valid, in order and the size asked for', async function () {
    this.timeout(0)
    await checkRules<LadderCase>({
      draw: drawLadder,
      problems: ladderProblems,
      cases: 3000,
      simpler: {
        market: [SIMPLE_MARKET],
        long: [true],
        futures: [false],
        condition: ['percentage'],
        sizeType: ['quote'],
        value: [10, 100],
        count: [1, 2, 3, 5],
        step: [1],
        stepScale: [1],
        volumeScale: [1],
        tp: [1],
      },
    })
  })

  const closeRun = (rule: Parameters<typeof closeProblems>[1]) => ({
    draw: drawClose,
    problems: (c: CloseCase) => closeProblems(c, rule),
    cases: 5000,
    simpler: {
      market: [SIMPLE_MARKET],
      long: [true],
      futures: [false],
      fee: [0, 0.001],
      fills: [[10], [100], [101], [10, 10]],
      lastCanceled: [false],
      closed: [0, 0.5],
      tp: [1],
      targets: [[], [50, 50], [25, 25, 50]],
    } as Simpler<CloseCase>,
  })

  it('take profit: valid orders that close the position and no more', async function () {
    this.timeout(0)
    await checkRules(closeRun('orders'))
  })

  /** The same rules on a stop loss split over several levels. */
  const slRun = (rule: Parameters<typeof closeProblems>[1]) => ({
    ...closeRun(rule),
    draw: (r: Random) => {
      let c = drawClose(r)
      while (!c.targets.length || (c.tp + 1) * c.targets.length > 60) {
        c = drawClose(r)
      }
      return { ...c, sl: true }
    },
    cases: 3000,
  })

  it('stop loss: split levels are valid and close the position, no more', async function () {
    this.timeout(0)
    await checkRules(slRun('orders'))
  })

  it('stop loss: split levels cover the whole futures position', async function () {
    this.timeout(0)
    await checkRules(slRun('cover'))
  })

  // Rounding each target down to a lot must not leave a lot without an order.
  it('take profit: split targets cover the whole futures position', async function () {
    this.timeout(0)
    await checkRules(closeRun('cover'))
  })

  // Raising an order to the venue's minimum stops at what the deal still holds.
  it('take profit: a spot remainder under the minimum is never oversold', async function () {
    this.timeout(0)
    await checkRules(closeRun('tiny'))
  })
})
