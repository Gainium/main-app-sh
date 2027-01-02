/**
 * What a deal has spent, from its own balances (spec 646 §1.3).
 *
 * The balances hold what the deal started with and what it has now, so the
 * difference, less the profit already booked in that asset, is what the
 * position cost. The one formula for it: used when a deal's usage is updated
 * and when a restored deal's stored cost is checked.
 *
 * Pure: no database, no venue.
 */
export type DealCostInput = {
  initialBalances: { base: number; quote: number }
  currentBalances: { base: number; quote: number }
  /** Profit booked on the deal, in the asset `profitBase` names. */
  profitTotal: number
  profitBase: boolean
  long: boolean
  futures: boolean
  coinm: boolean
  leverage: number
}

export type DealCost = { base: number; quote: number }

/** Cost in the asset the position was paid with; the other side is 0. */
export const dealCostFromBalances = (d: DealCostInput): DealCost => {
  const spent = (asset: 'base' | 'quote') =>
    d.initialBalances[asset] -
    (d.currentBalances[asset] -
      (d.profitBase === (asset === 'base') ? d.profitTotal : 0))
  let base = 0
  let quote = 0
  if (!d.futures) {
    if (d.long) {
      quote = spent('quote')
    } else {
      base = spent('base')
    }
  } else if (d.coinm) {
    base = d.long ? d.currentBalances.base : spent('base')
  } else {
    quote = d.long ? spent('quote') : d.currentBalances.quote
  }
  return { base: base / d.leverage, quote: quote / d.leverage }
}

/** Stored and computed cost agree far closer than this when both are right. */
const TOLERANCE = 1e-6

/** Whether a stored cost is not the one the balances give. */
export const isDealCostStale = (stored: number, fromBalances: number) =>
  isFinite(fromBalances) &&
  fromBalances > 0 &&
  !(Math.abs(fromBalances - stored) <= TOLERANCE * fromBalances)
