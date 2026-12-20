/**
 * Generated-input checks for order math: draw many random but valid cases from
 * a fixed seed, run the real code, and report the simplest case that breaks a
 * rule.
 *
 * No library on purpose: the production build type-checks every spec, so a
 * test-only dependency missing there would fail that build.
 *
 * The seed is fixed, so a run is repeatable. Search wider by hand with
 *   ORDER_MATH_CASES=100000 ORDER_MATH_SEED=7 npx mocha … orderMathRules
 */
import Big from 'big.js'

export class Random {
  constructor(private state: number) {}
  /** mulberry32: uniform in [0, 1). */
  next() {
    this.state = (this.state + 0x6d2b79f5) | 0
    let t = this.state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  int(min: number, max: number) {
    return min + Math.floor(this.next() * (max - min + 1))
  }
  pick<T>(values: readonly T[]): T {
    return values[this.int(0, values.length - 1)]
  }
  bool(chance = 0.5) {
    return this.next() < chance
  }
  /** A number with `decimals` decimals, as a user would type it. */
  dec(min: number, max: number, decimals: number) {
    return +(min + this.next() * (max - min)).toFixed(decimals)
  }
}

export type Market = {
  /** decimals of the price tick */
  tickDecimals: number
  step: number
  minQty: number
  minNotional: number
  price: number
}

const STEPS = [1e-5, 1e-4, 0.001, 0.01, 0.1, 1, 10, 100] as const

/**
 * A pair shaped like a listed one: 3 to 6 significant digits of price, and a
 * quantity step worth between a ten-thousandth of a quote unit and a few units.
 * Spot venues list no step above one coin; futures ones do.
 */
export function drawMarket(r: Random, futures: boolean): Market {
  const magnitude = r.int(-5, 4)
  const tickDecimals = Math.max(0, r.int(2, 5) - magnitude)
  const price = Math.max(
    +(r.dec(1, 9.99, 5) * 10 ** magnitude).toFixed(tickDecimals),
    +`1e-${tickDecimals}`,
  )
  const steps = STEPS.filter(
    (s) => s * price >= 1e-4 && s * price <= 5 && (futures || s <= 1),
  )
  const step = steps.length ? r.pick(steps) : 1
  return {
    tickDecimals,
    step,
    minQty: +new Big(step).times(r.pick([1, 1, 1, 5, 10])),
    minNotional: r.pick([0, 1, 5, 5, 10]),
    price,
  }
}

export const exchangeInfo = (m: Market): any => ({
  pair: 'AAA-USDT',
  baseAsset: { minAmount: m.minQty, maxAmount: 0, step: m.step, name: 'AAA' },
  quoteAsset: {
    minAmount: m.minNotional,
    step: 0.01,
    precision: 2,
    name: 'USDT',
  },
  priceAssetPrecision: m.tickDecimals,
  maxOrders: 500,
})

/** Exact: is `value` a whole number of `step`s? */
export const onStep = (value: number, step: number) =>
  new Big(value).mod(step).eq(0)

export const tickOf = (m: Market) => +`1e-${m.tickDecimals}`

/** The checks every order must pass whatever produced it. */
export function orderProblems(
  o: { qty: number; price: number },
  m: Market,
  label: string,
  { minNotional = true } = {},
): string[] {
  if (!Number.isFinite(o.qty) || !Number.isFinite(o.price)) {
    return [`${label}: not a number (qty ${o.qty}, price ${o.price})`]
  }
  const out: string[] = []
  if (o.qty <= 0 || o.price <= 0) {
    out.push(`${label}: not positive (qty ${o.qty}, price ${o.price})`)
  }
  if (!onStep(o.qty, m.step)) {
    out.push(`${label}: qty ${o.qty} is off the ${m.step} step`)
  }
  if (!onStep(o.price, tickOf(m))) {
    out.push(`${label}: price ${o.price} is off the ${tickOf(m)} tick`)
  }
  if (o.qty < m.minQty) {
    out.push(`${label}: qty ${o.qty} is under the ${m.minQty} minimum`)
  }
  if (minNotional && new Big(o.qty).times(o.price).lt(m.minNotional)) {
    out.push(
      `${label}: value ${o.qty * o.price} is under the ${m.minNotional} minimum`,
    )
  }
  return out
}

/** Values to try in place of each field, simplest first. */
export type Simpler<C> = { [K in keyof C]?: readonly C[K][] }

export type RuleRun<C> = {
  draw: (r: Random) => C
  /** Broken rules, one line each; empty when the case is fine. */
  problems: (c: C) => Promise<string[]>
  simpler?: Simpler<C>
  /** Cases in the repeatable release run. */
  cases: number
}

/** Throws with the simplest failing case found, or returns the cases run. */
export async function checkRules<C extends object>(run: RuleRun<C>) {
  const total = +(process.env.ORDER_MATH_CASES || run.cases)
  const seed = +(process.env.ORDER_MATH_SEED || 1)
  const r = new Random(seed)
  let failed = 0
  let first: { c: C; problems: string[]; index: number } | undefined
  for (let index = 0; index < total; index++) {
    const c = run.draw(r)
    const problems = await run.problems(c)
    if (problems.length) {
      failed++
      first ??= { c, problems, index }
    }
  }
  if (!first) {
    return total
  }
  // Same complaint, simpler case: compare the rule text without its numbers.
  const kind = (p: string) => p.replace(/[\d.e+-]+/g, '#')
  const wanted = kind(first.problems[0])
  let best = first
  let improved = true
  while (improved) {
    improved = false
    for (const key of Object.keys(run.simpler ?? {}) as (keyof C)[]) {
      for (const value of run.simpler?.[key] ?? []) {
        if (JSON.stringify(best.c[key]) === JSON.stringify(value)) {
          break
        }
        const c = { ...best.c, [key]: value }
        const problems = await run.problems(c)
        if (problems.some((p) => kind(p) === wanted)) {
          best = { ...best, c, problems }
          improved = true
          break
        }
      }
    }
  }
  throw new Error(
    `${failed} of ${total} cases break a rule (seed ${seed}, first at ${first.index}).\n` +
      `  ${best.problems.slice(0, 4).join('\n  ')}\n  case: ${JSON.stringify(best.c)}`,
  )
}
