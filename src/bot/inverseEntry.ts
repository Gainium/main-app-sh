/**
 * Spec 414 — the entry price of an inverse (coin-margined) position.
 *
 * One inverse contract is a fixed amount of quote, and its profit is booked in
 * the base coin as `contracts · (1/entry − 1/exit)` (long). So the price that
 * splits profit from loss for a position built from fills `(Cᵢ, pᵢ)` is the
 * contract-weighted HARMONIC mean `ΣCᵢ / Σ(Cᵢ / pᵢ)` — what the venues report
 * as the entry. The arithmetic mean `Σ(Cᵢ · pᵢ) / ΣCᵢ` is never below it and
 * drifts further from it the wider the fills are spread, which priced the
 * take profit, stop loss and break-even floor off a wrong average.
 *
 * `posContracts` / `addContracts` are in contracts (quote ÷ contract size),
 * so the contract size cancels out. Answers NaN when there is nothing to
 * average, as the arithmetic form it replaces did (0 / 0).
 */
export const inverseAverageEntry = (
  posContracts: number,
  posPrice: number,
  addContracts: number,
  addPrice: number,
): number => {
  const coin = (c: number, p: number) => (c > 0 && p > 0 ? c / p : 0)
  const total = Math.max(posContracts, 0) + Math.max(addContracts, 0)
  const value = coin(posContracts, posPrice) + coin(addContracts, addPrice)
  return total > 0 && value > 0 ? total / value : NaN
}
