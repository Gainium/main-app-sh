/**
 * Spec `373` — a deal's orders being rebuilt (Restart deal, a deal settings
 * save, a merge or adoption, a Combo funds change) are cancelled to be
 * RE-SIZED. None of those actions closes the deal.
 *
 * Plain predicates over plain rows, so the rules can be pinned without an
 * engine. The engine side is `cancelOrdersForRebuild` / `recordRebuildTpFill`
 * and the guard in `processFilledOrder` (`dcaHelper.ts`).
 */
import { TypeOrderEnum } from '../../../types'
import { isComboFundsOrderRow } from '../combo/comboDealFunds'
import { underfilledTpQty } from './partialTp'

type Row = {
  typeOrder?: TypeOrderEnum
  clientOrderId?: string
  addFundsId?: string
  reduceFundsId?: string
}

/**
 * Is this row a take profit of the deal: the single take profit or one
 * multi take-profit target. A reduce-funds order is typed `dealTP` too but
 * is not a close; its executed part is booked as a reduction.
 */
export const isRebuildCloseOrder = (o: Row): boolean =>
  o.typeOrder === TypeOrderEnum.dealTP &&
  !o.reduceFundsId &&
  !isComboFundsOrderRow(o)

/**
 * Is a take-profit fill report, arriving while its deal is being rebuilt, a
 * re-size cancel the engine must not close the deal on: it sold less than it
 * was placed for by more than venue rounding dust (`PARTIAL_TP_TOLERANCE`, the
 * same line `underfilledTpQty` draws). A take profit the venue filled in full,
 * or short by lot rounding only, is a real exit and is not matched.
 */
export const isUnderfilledRebuildTp = (o: {
  executedQty?: string | number
  origQty?: string | number
}): boolean =>
  +(o.executedQty ?? NaN) > 0 &&
  underfilledTpQty({
    typeOrder: TypeOrderEnum.dealTP,
    status: 'FILLED',
    origQty: o.origQty,
    executedQty: o.executedQty,
  }) > 0

type BookedFill = {
  status: string
  executedQty: string
  cummulativeQuoteQty?: string
  price: string
}

/**
 * Spec `478`. The row to keep when the exchange reports CANCELED for a take
 * profit a rebuild booked as filled: still FILLED, with whichever quantity is
 * larger. `null` when the report is not about such an order.
 */
export const keepRebuildBooking = <T extends BookedFill>(
  booked: BookedFill | undefined,
  report: T,
): T | null => {
  if (!booked || report.status !== 'CANCELED') {
    return null
  }
  const { executedQty, cummulativeQuoteQty, price } =
    +report.executedQty > +booked.executedQty ? report : booked
  return {
    ...report,
    status: 'FILLED',
    executedQty,
    cummulativeQuoteQty,
    price,
  }
}

/**
 * Is what a take profit cancelled for a rebuild left unsold too small to be
 * placed again on its own: at or below the venue's minimum base amount, or
 * worth less than its minimum close value. Such a take profit has done its
 * job; keeping the deal open for the rest would wedge it.
 */
export const isDustRemainder = ({
  origQty,
  executedQty,
  price,
  minBase,
  minQuote,
}: {
  origQty: number
  executedQty: number
  price: number
  minBase: number
  minQuote: number
}): boolean => {
  const remainder = origQty - executedQty
  if (!Number.isFinite(remainder) || remainder <= 0) {
    return true
  }
  return (
    (Number.isFinite(minBase) && remainder <= minBase) ||
    (Number.isFinite(minQuote) &&
      Number.isFinite(price) &&
      remainder * price < minQuote)
  )
}

/**
 * Base a deal's partial take profits have sold that its balance ledger does
 * not hold yet: `closeDeal` applies `tpHistory` only when the deal closes.
 */
export const partialTpSold = (
  tpHistory: { qty: number }[] | undefined,
): number =>
  (tpHistory ?? []).reduce(
    (acc, h) => acc + (Number.isFinite(+h.qty) && +h.qty > 0 ? +h.qty : 0),
    0,
  )
