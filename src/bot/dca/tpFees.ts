/**
 * Fee inputs for TP/SL *pricing*.
 *
 * Fees enter `getTPOrder` twice and the two uses are NOT interchangeable:
 *
 *  - **Quantity.** Spot pays the fee out of the asset received, so the TP
 *    quantity must be shaved on a long (or grossed up on a short). Futures
 *    charge margin in quote and never touch the position, so the quantity leg
 *    deliberately zeroes the fee.
 *  - **Price.** Both venue types need the TP (and the percentage SL) pushed out
 *    far enough to cover the round trip, futures included. This leg must read
 *    the venue's real fee, never the quantity leg's zeroed one.
 *
 * These live here as pure functions so the invariant is pinned by
 * `tpFees.spec.ts` rather than by a comment. Deriving the price displacement
 * from the zeroed quantity fee silently drops fee compensation on every
 * futures TP/SL, which is what happened between v1.14.17 and this file
 * (see `tpFees.spec.ts` for both regression cases).
 */
import type { Order, UserFee } from '../../../types'
import { observedFeeLegs } from '../feeLedger'
import { observedFeeSplit } from '../orderFee'

type MaybeFee = Partial<UserFee> | null | undefined

/**
 * The worse of the two sides. A close can go out as either a maker or a taker
 * order (percentage SL and "close by market" are taker), and maker is not
 * always the cheaper side — promotional pricing can invert them — so neither
 * side may be assumed. Widened from `maker` for exactly that case.
 */
export function worstFee(fee: MaybeFee): number {
  return Math.max(fee?.maker ?? 0, fee?.taker ?? 0)
}

/**
 * Multiplier applied to an avg-entry-derived TP/SL price so the fill clears the
 * round trip: two legs at the worst fee, pushed away from entry for a long and
 * toward it for a short.
 *
 * `fee` must be the venue's real fee — see the file header.
 */
export function tpPriceDisplacement(fee: MaybeFee, long: boolean): number {
  return 1 + (long ? 1 : -1) * worstFee(fee) * 2
}

/**
 * Whether a deal's fees so far were ALL paid in a third asset — meaning
 * nothing base/quote-denominated has been taken out of the quantity, the
 * same precondition that already zeroes the fee for futures (see file
 * header). Only true once at least one fee has actually been observed;
 * a deal with no fills yet is not "all third-asset," it's "unknown."
 */
export function quantityFeeIsThirdAssetOnly(
  feeByAsset: { asset: string; total: number; totalUsd?: number }[] | undefined,
  commission: number,
  feePaid: { base?: number; quote?: number } | undefined,
): boolean {
  // `feeByAsset` is NOT third-asset-exclusive (spec 014 §2.1 — it records
  // every observed fee, on-pair legs included), so this alone only means
  // "some fee was observed," not "a third-asset one was." It's still the
  // right check IN COMBINATION with `hasOnPairFee` below: `closeDeal`
  // (014 §2.2) adds an on-pair leg to `feeByAsset` in the exact same pass
  // where it adds to `commission`/`feePaid` — an on-pair fee can never be
  // in `feeByAsset` without also showing up there. So a non-empty
  // `feeByAsset` with `hasOnPairFee` false can only mean every entry in it
  // was off-pair.
  const hasAnyObservedFee = (feeByAsset?.length ?? 0) > 0
  const hasOnPairFee =
    commission !== 0 ||
    (feePaid?.base ?? 0) !== 0 ||
    (feePaid?.quote ?? 0) !== 0
  return hasAnyObservedFee && !hasOnPairFee
}

/**
 * The same question as `quantityFeeIsThirdAssetOnly`, answered from every
 * order filled so far instead of the deal's persisted `feeByAsset`/
 * `commission`/`feePaid` fields.
 *
 * Those fields are only written when `closeDeal` runs (spec 014 §2.2) —
 * which happens when a TP fills, i.e. AFTER the TP this predicate is
 * gating has already been sized and sent. For a deal's first (and for a
 * non-multi-TP deal, only) TP, the persisted fields are always empty
 * regardless of what the base order actually paid — the zeroing this spec
 * exists for would never fire for the common case. This is the live
 * equivalent, evaluated directly against the orders instead.
 */
export function ordersFeeIsThirdAssetOnly(
  orders: Partial<Order>[],
  baseAsset?: string,
  quoteAsset?: string,
): boolean {
  let hasThirdAssetFee = false
  let hasOnPairFee = false
  for (const o of orders) {
    if (observedFeeSplit(o, baseAsset, quoteAsset)) {
      hasOnPairFee = true
      continue
    }
    if (observedFeeLegs(o, baseAsset, quoteAsset).length) {
      hasThirdAssetFee = true
    }
  }
  return hasThirdAssetFee && !hasOnPairFee
}

/**
 * Base a combo close must leave behind for the fees its entry fills paid in
 * base (spec 097).
 *
 * Per filled entry-side row, the LARGER of the account-rate estimate
 * (`executedQty × maxFee`) and the base leg the row itself reports. The
 * estimate alone is blind whenever the configured rate is 0 — an account
 * flagged `zeroFee` on a venue that still charged the entry in base — and the
 * close then asks for base the deal does not hold. Taking the max means the
 * observed fee can only ever LOWER a close, never raise it: a row with no fee
 * data, a quote-denominated fee or a short's SELL entry keeps the estimate
 * exactly as before.
 */
export function comboEntryBaseFee(
  filled: Partial<Order>[],
  maxFee: number,
  baseAsset?: string,
  quoteAsset?: string,
): number {
  return filled.reduce(
    (acc, o) =>
      acc +
      Math.max(
        +(o.executedQty ?? 0) * maxFee,
        observedFeeSplit(o, baseAsset, quoteAsset)?.base ?? 0,
      ),
    0,
  )
}

/**
 * The rate a deal's buys pay their fee in base at, judged by the newest buy
 * that reported a fee: 0 when it was paid in anything else, or none reported.
 * The close trades as taker, so the account's worst rate is used where known.
 * Spec 337.
 */
export function observedBuyBaseFeeRate(
  orders: Partial<Order>[],
  maxFee: number,
  baseAsset?: string,
  quoteAsset?: string,
): number {
  const last = orders
    .filter((o) => o.side === 'BUY' && +(o.executedQty ?? 0) > 0 && o.feeAsset)
    .sort((a, b) => +(b.updateTime ?? 0) - +(a.updateTime ?? 0))[0]
  const base = last
    ? (observedFeeSplit(last, baseAsset, quoteAsset)?.base ?? 0)
    : 0
  if (!last || !(base > 0)) {
    return 0
  }
  const rate = maxFee > 0 ? maxFee : base / +(last.executedQty ?? 0)
  return Number.isFinite(rate) && rate > 0 && rate < 0.02 ? rate : 0
}

/**
 * The fee rate a spot short's entry SELLs paid out of their quote proceeds
 * (spec 462). A short that keeps its profit in the coin buys base back with
 * the quote it holds, which is the gross proceeds less this fee — and the
 * buy-back pays a fee of its own on top.
 *
 * Per filled row, the LARGER of the account-rate estimate (`gross × maxFee`)
 * and the quote leg the row itself reports, so an account rate that
 * understates what the venue took cannot oversize the buy-back. A row with no
 * fee data, or a fee taken in base, keeps the estimate. Never below `maxFee`.
 */
export function shortEntryQuoteFeeRate(
  filled: Partial<Order>[],
  maxFee: number,
  baseAsset?: string,
  quoteAsset?: string,
): number {
  let gross = 0
  let fee = 0
  for (const o of filled) {
    const g =
      +(o.cummulativeQuoteQty ?? 0) || +(o.executedQty ?? 0) * +(o.price ?? 0)
    if (!(g > 0) || !Number.isFinite(g)) {
      continue
    }
    gross += g
    fee += Math.max(
      g * maxFee,
      observedFeeSplit(o, baseAsset, quoteAsset)?.quote ?? 0,
    )
  }
  const rate = gross > 0 ? fee / gross : maxFee
  return Number.isFinite(rate) && rate >= maxFee && rate < 0.5 ? rate : maxFee
}
