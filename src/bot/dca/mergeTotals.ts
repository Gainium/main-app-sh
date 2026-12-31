/**
 * What a deal merged from `orders` holds and paid (spec 530).
 *
 * Pure: read once when the merge starts, and again after the sources' resting
 * orders are cancelled, because one of them can fill while it is cancelled.
 */

/** The order fields read here. */
export type MergeOrderRow = {
  clientOrderId: string
  typeOrder: string
  status: string
  side: string
  price: string | number
  executedQty: string | number
}

const LIVE_STATUSES = ['NEW', 'PARTIALLY_FILLED']

const executed = (o: MergeOrderRow) => +o.executedQty || 0

/** Whether the order can still trade. */
export const isLiveOrderRow = (o: { status: string }) =>
  LIVE_STATUSES.includes(o.status)

export function mergeTotals(
  orders: MergeOrderRow[],
  isLong: boolean,
): {
  initialBase: number
  initialQuote: number
  currentBase: number
  currentQuote: number
  avgPrice: number
} {
  const entries = orders.filter((o) => o.typeOrder !== 'dealTP')
  const initialQuote = entries.reduce(
    (acc, o) => acc + +o.price * +o.executedQty,
    0,
  )
  const initialBase = entries.reduce((acc, o) => acc + +o.executedQty, 0)
  return {
    initialBase,
    initialQuote,
    currentQuote:
      (isLong ? initialQuote : 0) +
      orders.reduce(
        (acc, o) =>
          acc + +o.price * +o.executedQty * (o.side === 'BUY' ? -1 : 1),
        0,
      ),
    currentBase:
      (isLong ? 0 : initialBase) +
      orders.reduce(
        (acc, o) => acc + +o.executedQty * (o.side === 'BUY' ? 1 : -1),
        0,
      ),
    avgPrice: initialQuote / initialBase,
  }
}

/**
 * One order as two readers saw it (memory and database). The one that traded
 * more is newer; at the same quantity, the one that no longer rests.
 */
export function newerOrderRow<T extends MergeOrderRow>(
  a: T | undefined,
  b: T | undefined,
): T | undefined {
  if (!a || !b) {
    return a ?? b
  }
  if (executed(a) !== executed(b)) {
    return executed(a) > executed(b) ? a : b
  }
  return isLiveOrderRow(a) ? b : a
}

/**
 * `orders` with the rows of `settled` that traded: the ones already there
 * replaced, the others added. `changed` says a traded quantity moved.
 */
export function withSettledOrders<T extends MergeOrderRow>(
  orders: T[],
  settled: T[],
): { orders: T[]; changed: boolean } {
  const traded = new Map(
    settled.filter((o) => executed(o) > 0).map((o) => [o.clientOrderId, o]),
  )
  let changed = false
  const result = orders.map((o) => {
    const now = traded.get(o.clientOrderId)
    traded.delete(o.clientOrderId)
    if (!now) {
      return o
    }
    const row = newerOrderRow(now, o) as T
    changed ||= executed(row) !== executed(o)
    return row
  })
  return {
    orders: [...result, ...traded.values()],
    changed: changed || traded.size > 0,
  }
}

/**
 * The source rows a merge carries over: every one still live or filled, and a
 * cancelled one that traded first, as the engine counts them in a deal's
 * average and balances. An undated cancelled DCA row was never booked.
 */
export function tradedMergeRows<
  T extends MergeOrderRow & {
    updateTime?: number | string | null
    reduceFundsId?: string | null
  },
>(rows: T[]): T[] {
  return rows.filter((o) => {
    if (o.status !== 'CANCELED') {
      return true
    }
    if (executed(o) <= 0) {
      return false
    }
    return o.typeOrder !== 'dealRegular' || Number(o.updateTime) > 0
  })
}

/**
 * The sources' partial take profits, plus what their take profit orders sold
 * that no source has booked yet (one pulled for the merge can fill in part).
 * A reduce-funds order is a `dealTP` row too, and is counted in `reduceFunds`.
 */
export function mergedTpHistory<
  H extends { id: string; qty: number; price: number },
>(
  deals: { tpHistory?: H[] | null }[],
  orders: (MergeOrderRow & { reduceFundsId?: string | null })[],
): H[] {
  const history = deals.flatMap((d) => d.tpHistory ?? [])
  for (const o of orders) {
    if (o.typeOrder !== 'dealTP' || o.reduceFundsId || executed(o) <= 0) {
      continue
    }
    const sold = {
      id: o.clientOrderId,
      qty: executed(o),
      price: +o.price,
    } as H
    const at = history.findIndex((h) => h.id === o.clientOrderId)
    if (at === -1) {
      history.push(sold)
    } else if (history[at].qty < sold.qty) {
      history[at] = sold
    }
  }
  return history
}

/**
 * Add and reduce requests still waiting on the sources. A reduce whose order
 * filled is in `reduceFunds`. An add that traded in part is not sent again:
 * its order was cancelled with the source, and a second full one would buy
 * more than was asked for.
 */
export function mergedPendingFunds<
  A extends { id: string },
  R extends { id: string },
>(
  deals: {
    pendingAddFunds?: A[] | null
    pendingReduceFunds?: R[] | null
  }[],
  orders: (MergeOrderRow & {
    addFundsId?: string | null
    reduceFundsId?: string | null
  })[],
): { pendingAddFunds: A[]; pendingReduceFunds: R[] } {
  return {
    pendingAddFunds: deals
      .flatMap((d) => d.pendingAddFunds ?? [])
      .filter(
        (p) => !orders.some((o) => o.addFundsId === p.id && executed(o) > 0),
      ),
    pendingReduceFunds: deals
      .flatMap((d) => d.pendingReduceFunds ?? [])
      .filter(
        (p) => !orders.some((o) => o.reduceFundsId === p.id && executed(o) > 0),
      ),
  }
}
