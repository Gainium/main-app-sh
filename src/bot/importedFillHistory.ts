import type { Order } from '../../types'

/**
 * A deal moved to the terminal is booked there as ONE synthetic fill at the
 * deal's average price, stamped at the move (`orderId: '-1'`,
 * `importedFromDealId`). That fill is the position's accounting record and
 * travels with it through later merges and adoptions, but on a chart it is a
 * buy that never happened, at a time it never happened.
 *
 * For reads only, this swaps each such fill for the real fills of the deal it
 * came from — following the chain when that deal was itself imported —
 * relabelled to the deal being viewed so the caller shows them as its own.
 * Position math never reads through this.
 */

/** A source deal as far as this module needs it. */
export type ImportSourceDeal = { type?: string | null } | null | undefined

export type ImportedFillHistoryDeps = {
  /** The user's deal (DCA or combo) with this id, or null. */
  readDeal: (dealId: string) => Promise<ImportSourceDeal>
  /** The deal's FILLED orders, excluding `br`. */
  readFilledOrders: (dealId: string) => Promise<Order[]>
}

/** Deepest chain followed; a real one is bot → terminal → bot, a few hops. */
export const IMPORTED_FILL_HISTORY_MAX_DEPTH = 8

const expandable = (o: Order) => !!o.importedFromDealId && o.status === 'FILLED'

export async function withImportedFillHistory<T extends Order>(
  orders: T[],
  deps: ImportedFillHistoryDeps,
  view: { dealId: string; botId: string },
  depth = 0,
  seen: Set<string> = new Set(),
): Promise<T[]> {
  if (
    depth >= IMPORTED_FILL_HISTORY_MAX_DEPTH ||
    !orders.some((o) => expandable(o))
  ) {
    return orders
  }
  const result: T[] = []
  for (const order of orders) {
    const source = `${order.importedFromDealId ?? ''}`
    if (!expandable(order) || seen.has(source)) {
      result.push(order)
      continue
    }
    let replaced: T[] | null = null
    try {
      const deal = await deps.readDeal(source)
      // A split's pieces import shares of one terminal deal: giving each the
      // whole history would show every fill once per piece. Only a deal that
      // came from a bot is followed.
      if (deal && deal.type !== 'terminal') {
        const next = new Set(seen).add(source)
        const own = (await deps.readFilledOrders(source)) as T[]
        const expanded = await withImportedFillHistory(
          own,
          deps,
          view,
          depth + 1,
          next,
        )
        if (expanded.length) {
          replaced = expanded.map((o) => ({
            ...o,
            dealId: view.dealId,
            botId: view.botId,
          }))
        }
      }
    } catch {
      replaced = null
    }
    // Nothing to show instead (source gone, unreadable, no fills): keep the
    // synthetic fill rather than lose the entry altogether.
    if (replaced) {
      result.push(...replaced)
    } else {
      result.push(order)
    }
  }
  return result
}
