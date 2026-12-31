/**
 * Main-app spec 632: what each minigrid of a Combo deal holds, by its own
 * filled orders.
 *
 * A minigrid's ladder is built from its last price, last side and budget, and
 * its stored balances are written from that ladder. Neither is a record of what
 * it bought and sold: the exits it lists can sum to more, or to less, than it
 * holds. The fills are that record. A minigrid whose fills do not reconcile is
 * left out: its holding is never guessed.
 *
 * Pure: no I/O, no bot state.
 */

export type HoldingMinigrid = {
  id: string
  /** The client id of the order that opened it. */
  openingOrderId?: string
  /** Base its exits held when it opened. */
  opening: number
  /** Its own count of booked fills. */
  transactions?: { buy: number; sell: number }
}

/** An order of the deal with an executed quantity. */
export type HoldingOrder = {
  clientOrderId: string
  minigridId?: string
  typeOrder: string
  side: string
  status: string
  executedQty: string | number
}

const GRID_ORDER = 'dealGrid'

/**
 * Base held per minigrid id. A minigrid is left out when its opening order is
 * missing or filled less than its opening balance (alone or with the other
 * minigrids the order opened), when its filled orders are not as many as it
 * booked, when one of its orders filled in part, or when it holds less than
 * one lot.
 */
export function minigridHoldings(input: {
  minigrids: HoldingMinigrid[]
  orders: HoldingOrder[]
  isLong: boolean
  step: number
}): Map<string, number> {
  const { minigrids, orders, isLong, step } = input
  const result = new Map<string, number>()
  const filled = new Map<string, number>()
  const own = new Map<string, HoldingOrder[]>()
  for (const o of orders) {
    filled.set(o.clientOrderId, +o.executedQty)
    if (o.typeOrder === GRID_ORDER && o.minigridId) {
      const id = `${o.minigridId}`
      own.set(id, [...(own.get(id) ?? []), o])
    }
  }
  const opened = new Map<string, number>()
  for (const m of minigrids) {
    const id = `${m.openingOrderId}`
    opened.set(id, (opened.get(id) ?? 0) + m.opening)
  }
  for (const m of minigrids) {
    const openingFill = filled.get(`${m.openingOrderId}`)
    const fills = own.get(m.id) ?? []
    const of = (side: string) => fills.filter((o) => o.side === side)
    const sum = (side: string) =>
      of(side).reduce((a, o) => a + +o.executedQty, 0)
    if (
      !m.openingOrderId ||
      !(m.opening > 0) ||
      !openingFill ||
      (opened.get(m.openingOrderId) ?? 0) > openingFill * (1 + 1e-9) ||
      !m.transactions ||
      fills.some((o) => o.status !== 'FILLED') ||
      of('BUY').length !== m.transactions.buy ||
      of('SELL').length !== m.transactions.sell
    ) {
      continue
    }
    const held = m.opening + (sum('BUY') - sum('SELL')) * (isLong ? 1 : -1)
    // Decimal sums: a whole lot can read a hair under one.
    if (held >= step * (1 - 1e-6)) {
      result.set(m.id, held)
    }
  }
  return result
}
