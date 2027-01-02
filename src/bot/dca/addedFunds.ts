/**
 * Which of a deal's added-funds orders are in `deal.funds`, and which entries
 * of `deal.funds` are there more than once. Main-app spec `589`.
 *
 * `updateDeal` books each added-funds order that ended with a fill as one
 * entry. Entries written before that spec carry no id, so they are told apart
 * by price and quantity, one entry to one order.
 */

/** Largest gap between an entry and the row it came from. */
const TOLERANCE = 0.03

export type FundsEntry = {
  price: number
  qty: number
  id?: string
  baseRemainder?: boolean
}

export type AddedRow = {
  clientOrderId: string
  addFundsId?: string
  status: string
  price: string
  executedQty: string
}

export type AddedFundsMatch<R> = {
  /** Each entry once, with the id of its order where that is known. */
  funds: FundsEntry[]
  /** Rows that ended with a fill and have no entry. */
  unbooked: R[]
  /** The row of every entry that is there again. */
  repeats: R[]
  /** Entries with no id and no row they could have come from. */
  unknown: FundsEntry[]
  /** Entries with an id and no order of that id left to pair with. */
  missing: FundsEntry[]
}

const apart = (a: number, b: number) =>
  a === b ? 0 : Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b))

const gap = (e: FundsEntry, r: AddedRow) =>
  Math.max(apart(+e.price, +r.price), apart(+e.qty, +r.executedQty))

export function matchAddedFunds<R extends AddedRow>(
  funds: FundsEntry[],
  rows: R[],
): AddedFundsMatch<R> {
  const settled = rows.filter(
    (r) =>
      (r.status === 'FILLED' || r.status === 'CANCELED') && +r.executedQty > 0,
  )
  // Closest first, so that two orders of about the same price and size do not
  // take each other's entry. An id can belong to several orders (the ones a
  // position adopted from one deal), hence by distance there too.
  const pair = (
    entries: FundsEntry[],
    to: R[],
    fits: (e: FundsEntry, r: R) => boolean,
  ) => {
    const rowOf = new Map<FundsEntry, R>()
    const taken = new Set<R>()
    const pairs = entries
      .flatMap((e) =>
        to.filter((r) => fits(e, r)).map((r) => ({ e, r, gap: gap(e, r) })),
      )
      .sort((a, b) => a.gap - b.gap)
    for (const { e, r } of pairs) {
      if (!rowOf.has(e) && !taken.has(r)) {
        rowOf.set(e, r)
        taken.add(r)
      }
    }
    return rowOf
  }
  const near = (e: FundsEntry, r: R) => gap(e, r) <= TOLERANCE
  const byId = pair(
    funds.filter((e) => e.id),
    settled,
    (e, r) => e.id === r.addFundsId,
  )
  const withId = new Set(byId.values())
  let left = funds.filter((e) => !e.id)
  const byValue = pair(
    left,
    settled.filter((r) => !withId.has(r)),
    near,
  )
  const booked = new Set([...withId, ...byValue.values()])
  left = left.filter((e) => !byValue.has(e))
  // Each start booked every order once more, so the rest is paired in rounds
  // of one entry per order.
  const repeats = new Map<FundsEntry, R>()
  for (;;) {
    const round = pair(left, [...booked], near)
    if (!round.size) {
      break
    }
    round.forEach((r, e) => repeats.set(e, r))
    left = left.filter((e) => !round.has(e))
  }
  return {
    funds: funds
      .filter((e) => !repeats.has(e))
      .map((e) => {
        const row = byValue.get(e)
        return row ? { ...e, id: row.addFundsId } : e
      }),
    unbooked: settled.filter((r) => !booked.has(r)),
    repeats: [...repeats.values()],
    unknown: left,
    missing: funds.filter((e) => e.id && !byId.has(e)),
  }
}
