import Big from 'big.js'

/**
 * One slice of a close split over several take-profit or stop-loss targets.
 *
 * `qty` is the slice after the venue-minimum raises, `restQty` what the deal
 * still had to close before it. The slices of a ladder must add up to the
 * close they were cut from: more sells coins that are not the deal's, less
 * leaves a part of the position with no order on it.
 */
export type TargetSlice = {
  /** What this slice closes, never more than was left. */
  qty: number
  /** `false` when the minimum asks for more than is left to close. */
  fits: boolean
  restQty: number
  /** No further target gets an order. */
  end: boolean
}

export const settleTargetSlice = ({
  qty,
  restQty,
  price,
  minQty,
  minQuote,
  step,
  last,
}: {
  qty: number
  restQty: number
  price: number
  minQty: number
  minQuote: number
  step: number
  /** The last target, and the targets together close the whole position. */
  last: boolean
}): TargetSlice => {
  if (![qty, restQty].every(Number.isFinite)) {
    return { qty, fits: true, restQty: restQty - qty, end: true }
  }
  // Half a step: below it the difference is float noise, not a lot.
  const half = step > 0 ? step / 2 : 0
  if (qty > restQty + half) {
    return { qty: restQty, fits: false, restQty: 0, end: true }
  }
  const rest = +new Big(restQty).minus(qty)
  if (last || rest < minQty || rest * price < minQuote) {
    return {
      qty: rest > half ? +new Big(qty).plus(rest) : qty,
      fits: true,
      restQty: 0,
      end: true,
    }
  }
  return { qty, fits: true, restQty: rest, end: false }
}

/** Do the configured targets together close the whole position? */
export const targetsCloseAll = (targets: { amount: string | number }[]) =>
  // 99: three targets of 33.33 % are meant to close everything.
  targets.reduce((acc, t) => acc + (+t.amount || 0), 0) >= 99
