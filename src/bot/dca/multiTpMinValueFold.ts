/**
 * Fold take-profit ladder orders worth less than the venue's close minimum
 * into a neighbour. Spec `381`.
 *
 * On a futures venue that holds a reduce-only close to the minimum order value
 * (`closeOrderQuoteMinimum` > 0, e.g. Hyperliquid's $10) a ladder slice under
 * it is refused, and that part of the position is left with no take-profit.
 * A too-small order is added to the NEXT order, which keeps its own price and
 * target; the last order, if too small, is added to the previous one kept.
 * The total quantity is unchanged. A ladder of one order is returned as is.
 *
 * `round` rounds a summed quantity to the pair's precision.
 */
export const foldUnderMinimumTpOrders = <
  T extends { qty: number; price: number },
>(
  orders: T[],
  minQuote: number,
  round: (qty: number) => number,
): T[] => {
  if (!(minQuote > 0) || orders.length < 2) {
    return orders
  }
  const under = (o: { qty: number; price: number }) =>
    o.qty * o.price < minQuote
  const kept: T[] = []
  let carry = 0
  orders.forEach((o, i) => {
    const merged = carry > 0 ? { ...o, qty: round(o.qty + carry) } : o
    carry = 0
    if (i < orders.length - 1 && under(merged)) {
      carry = merged.qty
      return
    }
    kept.push(merged)
  })
  const last = kept[kept.length - 1]
  if (kept.length > 1 && under(last)) {
    kept.pop()
    const prev = kept[kept.length - 1]
    kept[kept.length - 1] = { ...prev, qty: round(prev.qty + last.qty) }
  }
  return kept
}
