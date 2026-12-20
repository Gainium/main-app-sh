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
import { appendFileSync } from 'fs'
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
  /** Whole smaller cases to try, for input `simpler` cannot cut down. */
  smaller?: (c: C) => C[]
  /** Cases in the repeatable release run. */
  cases: number
}

/** A rule's complaint without its numbers: one kind of failure. */
export const ruleKind = (p: string) => p.replace(/[\d.e+-]+/g, '#')

/** The simplest case found that still breaks the same rule as `c`. */
async function simplest<C extends object>(
  run: RuleRun<C>,
  c: C,
  problems: string[],
): Promise<{ c: C; problems: string[] }> {
  const wanted = ruleKind(problems[0])
  let best = { c, problems }
  const breaks = async (next: C) => {
    const found = await run.problems(next)
    const same = found.some((p) => ruleKind(p) === wanted)
    if (same) {
      best = { c: next, problems: found }
    }
    return same
  }
  let improved = true
  while (improved) {
    improved = false
    for (const key of Object.keys(run.simpler ?? {}) as (keyof C)[]) {
      for (const value of run.simpler?.[key] ?? []) {
        if (JSON.stringify(best.c[key]) === JSON.stringify(value)) {
          break
        }
        if (await breaks({ ...best.c, [key]: value })) {
          improved = true
          break
        }
      }
    }
    for (const next of run.smaller?.(best.c) ?? []) {
      if (await breaks(next)) {
        improved = true
        break
      }
    }
  }
  return best
}

/**
 * Throws with the simplest failing case found, or returns the cases run.
 *
 * With `ORDER_MATH_REPORT` set to a file (the nightly run), every kind of
 * failure is simplified and appended to it as one JSON line before the throw.
 */
export async function checkRules<C extends object>(run: RuleRun<C>) {
  const total = +(process.env.ORDER_MATH_CASES || run.cases)
  const seed = +(process.env.ORDER_MATH_SEED || 1)
  const report = process.env.ORDER_MATH_REPORT
  const r = new Random(seed)
  let failed = 0
  const kinds = new Map<
    string,
    { c: C; problems: string[]; index: number; count: number }
  >()
  for (let index = 0; index < total; index++) {
    const c = run.draw(r)
    const problems = await run.problems(c)
    if (!problems.length) {
      continue
    }
    failed++
    const kind = ruleKind(problems[0])
    const seen = kinds.get(kind)
    if (seen) {
      seen.count++
    } else if (!kinds.size || report) {
      kinds.set(kind, { c, problems, index, count: 1 })
    }
  }
  if (!failed) {
    return total
  }
  const found = [...kinds.values()]
  for (const f of report ? found : []) {
    const best = await simplest(run, f.c, f.problems)
    appendFileSync(
      report as string,
      JSON.stringify({
        seed,
        total,
        index: f.index,
        count: f.count,
        kind: ruleKind(f.problems[0]),
        problems: best.problems.slice(0, 4),
        case: best.c,
      }) + '\n',
    )
  }
  const first = found[0]
  const best = await simplest(run, first.c, first.problems)
  throw new Error(
    `${failed} of ${total} cases break a rule (seed ${seed}, first at ${first.index}).\n` +
      `  ${best.problems.slice(0, 4).join('\n  ')}\n  case: ${JSON.stringify(best.c)}`,
  )
}
