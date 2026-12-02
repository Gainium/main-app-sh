import { VenuePositionLike } from './positionReconcile'
import { NetSide } from './opposingNetPosition'

/**
 * A futures account in one-way mode holds ONE net position per symbol. Two
 * bots trading the SAME direction on that symbol do not each hold a position
 * of their own: their entries add up to one, and any close, by either bot or
 * by hand, takes from that one position. A deal can then find less on the
 * exchange than it has on its books. The venue refuses the rest of its close
 * as "no position to close", which `isPositionAlreadyClosedReason` reads as
 * "already flat", and the deal used to close with nothing reported.
 *
 * Spec 262 covers the OPPOSITE direction (`opposingNetPosition.ts`). This file
 * covers the same direction: a warning when the second deal opens, and an
 * alarm when a close finds less position than the books hold.
 *
 * Pure on purpose: the bot does the reads, and this file decides the wording.
 */

/**
 * The absolute size of the net position on `symbol`, or 0 when there is none.
 * A one-way account has a single row per symbol; summing covers the venues
 * that also return an empty row for the other side.
 */
export const netPositionSize = (
  positions: readonly VenuePositionLike[] | null | undefined,
  symbol: string,
): number =>
  (positions ?? [])
    .filter((p) => p.symbol === symbol)
    .reduce((acc, p) => acc + Math.abs(+p.positionAmt || 0), 0)

/** Bot warning when a deal opens on a symbol another bot already holds. */
export const sharedOneWayPositionWarning = (params: {
  symbol: string
  side: NetSide
  holder: { dealId: string; botName?: string }
}): string => {
  const { symbol, side, holder } = params
  const named = holder.botName ? ` "${holder.botName}"` : ''
  return `Another bot${named} also holds a ${side} deal on ${symbol} (deal ${holder.dealId}) on this one-way futures account. On a one-way account both deals share one position on the exchange, so a close by one bot, or by hand, can leave the other with less than its books show. Use a separate exchange account for each bot on the same pair, or enable hedge mode.`
}

/**
 * The reconciliation alarm raised when a futures close finds less position on
 * the exchange than the deal holds on its books.
 */
export const closeFoundLessPositionMessage = (params: {
  dealId: string
  symbol: string
  baseAsset: string
  /** What the deal held on its books when the close started. */
  booked: number
  /** What the take-profit actually closed. */
  sold: number
  /** What the venue refused to close as "no position". */
  missing: number
  /** The venue's net position after the refusal; null when not read. */
  venue: number | null
}): string => {
  const { dealId, symbol, baseAsset, booked, sold, missing, venue } = params
  const venuePart =
    venue === null
      ? ''
      : ` The exchange position on ${symbol} after the close was ${venue} ${baseAsset}.`
  return `Deal ${dealId} closed with less position on the exchange than on its books: it held ${booked} ${baseAsset}, the take profit closed ${sold}, and the exchange refused the remaining ${missing} ${baseAsset} because there was no position left to close.${venuePart} Something else closed part of this position: another bot trading ${symbol} on the same one-way account, or a manual close. Check the position on the exchange.`
}
