/**
 * The numbers a "Deal closed" alert carries, as pure functions. No I/O.
 */

export type ClosedPercInput = {
  /** `deal.profit.total` (the deal's own books, root rule 7) */
  profitTotal: number
  futures: boolean
  coinm: boolean
  combo: boolean
  long: boolean
  /** the engine's `comboBasedOn(deal) === ComboTpBase.full` */
  comboFull: boolean
  /** the engine's `profitBase(deal)` */
  profitBase: boolean
  usage: {
    current: { base: number; quote: number }
    max: { base: number; quote: number }
  }
  /** reduce-funds quantity / quote (0 for a partial close) */
  reduceFundsBase: number
  reduceFundsQuote: number
  /** `deal.lastPrice || deal.avgPrice` */
  priceMult: number
}

/**
 * The closed deal's profit %, unrounded (the alert rounds it to 2 places).
 * May be NaN / ±Infinity when the deal has no usage; callers check.
 */
export function closedDealProfitPerc(i: ClosedPercInput): number {
  const usageBase = i.comboFull ? i.usage.max.base : i.usage.current.base
  const usageQuote = i.comboFull ? i.usage.max.quote : i.usage.current.quote
  const onBase = () =>
    (i.profitTotal /
      ((i.combo ? usageBase : i.usage.current.base + i.reduceFundsBase) *
        (!i.profitBase ? i.priceMult : 1))) *
    100
  const onQuote = () =>
    (i.profitTotal /
      ((i.combo ? usageQuote : i.usage.current.quote + i.reduceFundsQuote) /
        (i.profitBase ? i.priceMult : 1))) *
    100
  if (i.futures) return i.coinm ? onBase() : onQuote()
  return i.long ? onQuote() : onBase()
}

/**
 * The exit average the alert reports as `%price%`: the closing order's fill
 * plus any reduce-funds fills. 0 when there is nothing to average.
 */
export function closedExitAverage(
  order: { executedQty?: number | string; price?: number | string } | null,
  reduceFundsBase: number,
  reduceFundsQuote: number,
): number {
  const qty = +(order?.executedQty ?? 0) + reduceFundsBase
  const quote =
    +(order?.executedQty ?? 0) * +(order?.price ?? 0) + reduceFundsQuote
  const avg = quote / qty
  return Number.isFinite(avg) && !isNaN(avg) ? avg : 0
}

/** Sum of a deal's reduce-funds fills (base, quote). */
export function reduceFundsTotals(
  rows: { qty: number; price: number }[] | null | undefined,
): { base: number; quote: number } {
  let base = 0
  let quote = 0
  for (const r of rows ?? []) {
    const q = Number(r?.qty)
    const p = Number(r?.price)
    if (!Number.isFinite(q)) continue
    base += q
    if (Number.isFinite(p)) quote += q * p
  }
  return { base, quote }
}
