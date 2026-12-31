/**
 * Main-app spec 633: a minigrid's lines settled with the orders already
 * resting for it, before the restart reconcile compares the two.
 *
 * The reconcile pairs a line with an order on exact price. When a venue changes
 * a pair's price precision or order minimum, a rebuilt ladder names the same
 * levels at slightly different prices and sizes, and every order on the book
 * looks like it belongs to no line.
 *
 * Pure: no I/O, no bot state.
 */

export type SettleLine = { price: number; qty: number }
export type SettleOrder = { price: number; remaining: number }

const EPS = 1e-6

const decimals = (x: number) => {
  const [mantissa, exponent] = `${x}`.split('e')
  return Math.max(0, (mantissa.split('.')[1] ?? '').length - +(exponent ?? 0))
}

/** Is it one level, written with two price precisions? */
const samePrice = (a: number, b: number) => {
  const d = Math.min(decimals(a), decimals(b), 100)
  return a.toFixed(d) === b.toFixed(d)
}

const floorToStep = (qty: number, step: number) =>
  +(Math.floor(qty / step + EPS) * step).toFixed(Math.min(decimals(step), 100))

/**
 * The price each line of one side of one minigrid should have: that of the
 * resting order it is the same level as, once the finer of the two prices is
 * rounded to the coarser one's decimals. Exact pairs are taken first, then the
 * nearest. An order nearer to another line's level than to this one's is not a
 * match.
 */
export function pricesOnTheBook(lines: number[], resting: number[]): number[] {
  const out = [...lines]
  const freeOrders = [...resting]
  const freeLines = new Set(lines.map((_, i) => i))
  lines.forEach((p, i) => {
    const at = freeOrders.indexOf(p)
    if (at >= 0) {
      freeOrders.splice(at, 1)
      freeLines.delete(i)
    }
  })
  const pairs = [...freeLines]
    .flatMap((i) =>
      freeOrders.map((price, o) => ({
        i,
        o,
        price,
        gap: Math.abs(price - lines[i]),
      })),
    )
    .filter(
      ({ i, price, gap }) =>
        samePrice(lines[i], price) &&
        lines.every(
          (l, j) => j === i || gap < (Math.abs(l - lines[i]) / 2) * (1 - EPS),
        ),
    )
    .sort((a, b) => a.gap - b.gap)
  const used = new Set<number>()
  for (const { i, o, price } of pairs) {
    if (freeLines.has(i) && !used.has(o)) {
      out[i] = price
      freeLines.delete(i)
      used.add(o)
    }
  }
  return out
}

/**
 * The quantity of each exit line of a minigrid that holds `held`.
 *
 * - Its book sells no more than it holds, and what is missing is too small for
 *   an order: the book stays. Each line takes the size of its order, and a line
 *   with no order gets what is left.
 * - Otherwise a line under the venue's minimum hands its quantity to the next
 *   one farther from the price, as the venue would refuse it. What is still too
 *   small at the farthest line takes the line before it along. A line resting
 *   at its own size stays. `folded` says this happened; a holding too small for
 *   one order leaves the lines as they were.
 */
export function settleExitLines(input: {
  lines: SettleLine[]
  resting: SettleOrder[]
  held: number
  step: number
  /** The venue's smallest quantity at a price. 0: none. */
  minimum: (price: number) => number
  isLong: boolean
}): { qty: number[]; folded: boolean } {
  const { lines, resting, held, step, minimum, isLong } = input
  const qty = lines.map((l) => l.qty)
  const unused = [...resting]
  const own = lines.map((l) => {
    const at = unused.findIndex((o) => o.price === l.price)
    return at >= 0 ? unused.splice(at, 1)[0].remaining : undefined
  })
  // An exit of a long sells above the price, one of a short buys below it.
  const nearest = lines
    .map((_, i) => i)
    .sort((a, b) => (lines[a].price - lines[b].price) * (isLong ? 1 : -1))
  const rests = resting.reduce((a, o) => a + o.remaining, 0)
  // Rounding moves an order by up to half a lot.
  const rounding = step * (resting.length / 2 + EPS)
  const smallest = Math.min(
    ...[...lines, ...resting].map((l) => minimum(l.price)),
  )
  if (
    rests > 0 &&
    rests <= held + rounding &&
    held - rests < Math.max(smallest, rounding)
  ) {
    let left = Math.max(0, held - rests)
    for (const i of nearest) {
      const q = own[i] ?? floorToStep(Math.min(qty[i], left), step)
      left -= own[i] === undefined ? q : 0
      qty[i] = q
    }
    return { qty, folded: false }
  }
  const tooSmall = (i: number, q: number) =>
    q < minimum(lines[i].price) * (1 - 1e-9)
  let carry = 0
  let folded = false
  const kept: number[] = []
  for (const i of nearest) {
    const restsSo =
      own[i] !== undefined && Math.abs(own[i]! - qty[i]) <= step * EPS
    if (!carry && (restsSo || !tooSmall(i, qty[i]))) {
      kept.push(i)
      continue
    }
    folded = true
    const q = qty[i] + carry
    qty[i] = tooSmall(i, q) ? 0 : q
    carry = qty[i] ? 0 : q
    if (qty[i]) {
      kept.push(i)
    }
  }
  if (carry) {
    const far = nearest[nearest.length - 1]
    while (kept.length && tooSmall(far, carry)) {
      const i = kept.pop()!
      carry += qty[i]
      qty[i] = 0
    }
    if (tooSmall(far, carry)) {
      return { qty: lines.map((l) => l.qty), folded: false }
    }
    qty[far] = carry
  }
  const digits = Math.min(decimals(step), 100)
  return { qty: qty.map((q) => +q.toFixed(digits)), folded }
}
