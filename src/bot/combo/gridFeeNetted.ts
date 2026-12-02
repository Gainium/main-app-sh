/**
 * Spec `352`. The fee a combo deal's grid fills have already taken out of its
 * `profit.total`.
 *
 * `createTransaction` books every grid fill's profit net of that fill's fee
 * and writes one transaction row for it; this sums, per row, exactly the fee
 * it subtracted, in the deal's profit currency. A close that takes the deal's
 * fees has to leave these out, or they are taken twice.
 */
export type NettedFeeRow = {
  side: string
  feeBase?: number
  feeQuote?: number
  priceBuy?: number
  priceSell?: number
}

export const gridFeeNettedIntoProfit = (
  rows: NettedFeeRow[],
  profitBase: boolean,
): number =>
  rows.reduce((acc, r) => {
    const feeBase = +(r.feeBase ?? 0) || 0
    const feeQuote = +(r.feeQuote ?? 0) || 0
    // The fill's own price: what `createTransaction` converted with.
    const price = +((r.side === 'SELL' ? r.priceSell : r.priceBuy) ?? 0) || 0
    const fee = profitBase
      ? feeBase === 0
        ? price
          ? feeQuote / price
          : 0
        : feeBase
      : feeQuote === 0
        ? feeBase * price
        : feeQuote
    return acc + (Number.isFinite(fee) ? fee : 0)
  }, 0)
