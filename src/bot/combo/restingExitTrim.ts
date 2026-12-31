/**
 * Main-app spec 048 §3.6: the resting exits of a Combo deal, held to its
 * position.
 *
 * The restart reconcile pairs a minigrid line with a resting order on price
 * alone, so an order resting at a larger quantity than its (capped) line is
 * kept as it is. A book that was over the position before a service restart
 * stays over it, and its last exit reverses a futures position or is refused
 * on spot. This decides which resting exits to replace with their capped
 * line so the book fits again.
 *
 * Pure: no I/O, no bot state.
 */

export type RestingExit = {
  id: string
  minigridId?: string
  price: number
  /** What is still to fill: original minus executed quantity. */
  remaining: number
  /** A part-filled order is counted but never pulled. */
  cancellable: boolean
}

export type ExitLine = {
  minigridId?: string
  price: number
  qty: number
}

export type RestingExitTrim<L extends ExitLine> = {
  /** Resting exits to cancel, each with the capped line that replaces it. */
  cancel: { id: string; line?: L }[]
  /** Resting plus pending exit base before and after the trim. */
  before: number
  after: number
}

const sum = (xs: number[]) => xs.reduce((a, x) => a + x, 0)

/**
 * `resting` are the exit orders on the book, `lines` the deal's (already
 * capped) exit lines, `pendingQty` the exit base about to be placed beside
 * the book. Nothing is cancelled while the total is within `position`; when
 * it is over, the resting orders that exceed their line most are replaced
 * first, until the total fits or nothing is left to replace.
 */
export function planRestingExitTrim<L extends ExitLine>(input: {
  resting: RestingExit[]
  lines: L[]
  pendingQty: number
  position: number
  tolerance: number
}): RestingExitTrim<L> {
  const { resting, lines, pendingQty, position, tolerance } = input
  const before = sum(resting.map((o) => o.remaining)) + pendingQty
  if (!(position >= 0) || before <= position + tolerance) {
    return { cancel: [], before, after: before }
  }
  const unused = [...lines]
  const matched = resting.map((o) => {
    const i = unused.findIndex(
      (l) => `${l.minigridId}` === `${o.minigridId}` && l.price === o.price,
    )
    const line = i >= 0 ? unused.splice(i, 1)[0] : undefined
    return { o, line, over: o.remaining - (line?.qty ?? 0) }
  })
  const candidates = matched
    .filter((m) => m.o.cancellable && m.over > tolerance)
    .sort((a, b) => b.over - a.over)
  const cancel: RestingExitTrim<L>['cancel'] = []
  let after = before
  for (const m of candidates) {
    if (after <= position + tolerance) {
      break
    }
    cancel.push({ id: m.o.id, line: m.line })
    after -= m.over
  }
  return { cancel, before, after }
}
