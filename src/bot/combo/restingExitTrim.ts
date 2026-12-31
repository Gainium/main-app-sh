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
 * Main-app spec 632: where a minigrid's own fills say what it holds, its
 * resting exits are held to that too, and one resting short of its line is
 * replaced at the line's size.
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
 *
 * `own.holdings` is the base each minigrid holds by its own fills. A minigrid
 * resting more than that has its oversized exits replaced whatever the total,
 * and its exits resting short of their line are replaced, nearest the price
 * first, as far as the position allows.
 */
export function planRestingExitTrim<L extends ExitLine>(input: {
  resting: RestingExit[]
  lines: L[]
  pendingQty: number
  position: number
  tolerance: number
  own?: { holdings: Map<string, number>; step: number; isLong: boolean }
}): RestingExitTrim<L> {
  const { resting, lines, pendingQty, position, tolerance, own } = input
  const before = sum(resting.map((o) => o.remaining)) + pendingQty
  if (
    !(position >= 0) ||
    (before <= position + tolerance && !own?.holdings.size)
  ) {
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
  const replace = (m: (typeof matched)[number]) => {
    cancel.push({ id: m.o.id, line: m.line })
    after -= m.over
  }
  const pulled = new Set<(typeof matched)[number]>()
  for (const [id, held] of own?.holdings ?? []) {
    const mine = matched.filter((m) => `${m.o.minigridId}` === id)
    let rests = sum(mine.map((m) => m.o.remaining))
    // Rounding moves an order by up to half a lot.
    const limit = held + tolerance + (own!.step * mine.length) / 2
    for (const m of candidates) {
      if (rests <= limit) {
        break
      }
      if (mine.includes(m)) {
        replace(m)
        pulled.add(m)
        rests -= m.over
      }
    }
  }
  for (const m of candidates) {
    if (after <= position + tolerance) {
      break
    }
    if (!pulled.has(m)) {
      replace(m)
    }
  }
  const short = matched
    .filter(
      (m) =>
        m.o.cancellable &&
        m.line &&
        own?.holdings.has(`${m.o.minigridId}`) &&
        // Under this it is rounding, not a cut.
        -m.over > Math.max(own.step, m.line.qty * 0.01) + tolerance,
    )
    .sort((a, b) => (a.o.price - b.o.price) * (own?.isLong ? 1 : -1))
  for (const m of short) {
    if (after - m.over <= position + tolerance) {
      replace(m)
    }
  }
  return { cancel, before, after }
}
