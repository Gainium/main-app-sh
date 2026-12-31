/**
 * Spec `529`. Whether the market sell that would close a spot LONG deal is
 * worth less than the exchange accepts, and what to tell the user about it.
 * Pure: numbers and text in, a verdict or a message out.
 */
import { isBelowMinNotionalRefusal } from './priceBandReprice'

/**
 * Venue wordings for "worth less than the order minimum" that must NOT be in
 * `notionalReasons`: a reason listed there is re-sent five times, and the last
 * step of that ladder closes a combo deal without selling its coins.
 */
const spotMinimumValueReasons = [
  // Bybit
  'Order value exceeded lower limit',
  // Bitget
  'less than the minimum amount',
]

/** A combo whose coins cost less than this share of the minimum is a residue. */
const COMBO_ENTRY_VALUE_SHARE = 0.9

export type CloseBelowMinimumInput = {
  qty: number
  /** Market price. Unknown (0 / NaN) fails open: the close goes ahead. */
  price: number
  baseMin: number
  quoteMin: number
  /** How far above the market a resting take profit may be raised. */
  maxPriceDeviation: number
  /** Combo only: what the coins cost per unit. */
  comboEntryPrice?: number
}

/**
 * Should the close be held, leaving the deal's own orders on the book?
 *
 * False for a residue no sell order can ever carry (under the base minimum, or
 * a take profit at the minimum value would sit out of reach): such a deal ends
 * without an order, as before. A combo has no price-raised take profit, so its
 * residue is told apart by cost: coins that cost less than an order never were
 * a sellable position, only what its grids left over.
 */
export function shouldHoldCloseBelowMinimum(
  input: CloseBelowMinimumInput,
): boolean {
  const { qty, price, baseMin, quoteMin, maxPriceDeviation, comboEntryPrice } =
    input
  if (
    ![qty, price, quoteMin].every((v) => Number.isFinite(v) && v > 0) ||
    qty * price >= quoteMin ||
    qty < baseMin ||
    quoteMin / qty > price * maxPriceDeviation
  ) {
    return false
  }
  return (
    comboEntryPrice === undefined ||
    qty * comboEntryPrice >= quoteMin * COMBO_ENTRY_VALUE_SHARE
  )
}

/** Did the venue refuse a spot order as worth less than its minimum? */
export function isSpotMinimumValueRefusal(reason: unknown): boolean {
  const text = `${reason ?? ''}`.toLowerCase()
  return (
    isBelowMinNotionalRefusal(reason) ||
    spotMinimumValueReasons.some((r) => text.includes(r.toLowerCase()))
  )
}

export function closeBelowMinimumMessage(input: {
  dealId: string
  symbol: string
  qty: number
  baseAsset: string
  quoteAsset: string
  quoteMin: number
  /** Value of the coins at the market. Left out when it is not known. */
  value?: number
  /** The close had already cancelled the deal's orders. */
  restoring: boolean
}): string {
  const { dealId, symbol, qty, baseAsset, quoteAsset, quoteMin, value } = input
  const worth =
    value && Number.isFinite(value)
      ? `, worth about ${+value.toPrecision(3)} ${quoteAsset}`
      : ''
  return (
    `Deal ${dealId} (${symbol}) was not closed at market: it holds ${qty} ${baseAsset}${worth}, ` +
    `and the exchange does not accept orders below ${quoteMin} ${quoteAsset}. ` +
    `The deal stays open and ${
      input.restoring
        ? 'its orders are being placed again'
        : 'its orders are still in place'
    }.`
  )
}
