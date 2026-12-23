/**
 * A spot combo deal's grid sell levels, kept within what the deal holds.
 *
 * The exit lines are trimmed to the deal's position when the ladder is built,
 * but never below the exchange's minimum order. On a pair whose quantity step
 * is coarse (whole shares of a stock token, for example) every level is
 * raised to at least one lot, and the levels together can ask for more base
 * than the deal holds. The exchange then accepts the first ones it is sent
 * and refuses the rest for insufficient balance, on every retry. Which ones
 * rest depends on the order they were sent in, so a level far from the price
 * can hold the coin a nearer one needs.
 *
 * This decides, nearest the price first, which levels fit: the ones that do
 * not fit are not sent, and a resting level that does not fit is taken off
 * the book when a nearer level that does fit is waiting for its coin.
 *
 * Pure: no I/O, no bot state.
 */

export type ExitHoldingsCandidate = {
  /** The ladder level (`gridLevelKey`). */
  key: string
  price: number
  /** Base still to sell: the line's size, or what a resting order has left. */
  qty: number
  /** On the exchange now. */
  resting: boolean
  /** A part-filled resting order is counted but never taken off the book. */
  cancellable: boolean
}

export type ExitHoldingsPlan = {
  /** Levels about to be sent that do not fit: not sent. */
  hold: string[]
  /** Resting levels to take off the book so nearer ones fit. */
  pull: string[]
  /** Base asked for by every candidate, and what the deal holds. */
  asked: number
  capacity: number
}

const EPS = 1e-9

/**
 * `capacity` is the base the deal holds less what its other resting sells
 * take. Nothing changes while the candidates ask for no more than
 * `capacity + tolerance`. Otherwise levels are kept nearest the price first
 * (a long closes upward: the lowest sell first) while they fit; a part-filled
 * resting order is always kept, and takes its share first.
 */
export function planExitsWithinHoldings(input: {
  candidates: ExitHoldingsCandidate[]
  capacity: number
  tolerance: number
  isLong: boolean
}): ExitHoldingsPlan {
  const { candidates, isLong } = input
  const capacity = Math.max(0, input.capacity)
  const asked = candidates.reduce((a, c) => a + Math.max(0, c.qty), 0)
  const plan: ExitHoldingsPlan = { hold: [], pull: [], asked, capacity }
  if (!candidates.length || asked <= capacity + Math.max(0, input.tolerance)) {
    return plan
  }
  const fixed = candidates.filter((c) => c.resting && !c.cancellable)
  let used = fixed.reduce((a, c) => a + Math.max(0, c.qty), 0)
  const ordered = candidates
    .filter((c) => !(c.resting && !c.cancellable))
    .sort((a, b) => (isLong ? a.price - b.price : b.price - a.price))
  const over: ExitHoldingsCandidate[] = []
  let sendsSomething = false
  for (const c of ordered) {
    const qty = Math.max(0, c.qty)
    if (used + qty > capacity + capacity * EPS + EPS) {
      over.push(c)
      continue
    }
    used += qty
    if (!c.resting) {
      sendsSomething = true
    }
  }
  for (const c of over) {
    if (!c.resting) {
      plan.hold.push(c.key)
    } else if (sendsSomething) {
      // Only to make room for a nearer level that is sent in its place: a
      // book that is over the deal's records with nothing waiting is left
      // as the exchange accepted it.
      plan.pull.push(c.key)
    }
  }
  return plan
}

/** What the user reads, once per pair while levels are held. */
export const exitsOverHoldingsMessage = (input: {
  pair: string
  dealId: string
  /** Prices of the levels not placed. */
  held: number[]
  asked: number
  capacity: number
  step: number
}): string =>
  `${input.held.length} grid sell level${input.held.length === 1 ? '' : 's'} (${[...input.held].sort((a, b) => a - b).join(', ')}) of deal ${input.dealId} on ${input.pair} not placed: ` +
  `at the exchange's smallest order size${input.step > 0 ? ` (${input.step})` : ''} the grid's sell levels need ${+input.asked.toFixed(8)} and the deal holds ${+input.capacity.toFixed(8)}. ` +
  `The deal's coins go to the levels nearest the price first; the others are placed when the deal holds enough for them.`
