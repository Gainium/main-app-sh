/**
 * Head-room for a market order sized at the venue's minimum order value.
 *
 * Binance spot (`NOTIONAL` filter, `applyMinToMarket`) checks a MARKET
 * order's value against the average price of the last few minutes, not
 * against the price the order was sized at. A DCA order sized to exactly
 * the minimum at its level price is refused whenever that average sits on
 * the wrong side of the level. For a short's sell into a rising market it
 * usually does. Sizing it a little above the minimum lets it through.
 * Orders already that far above the minimum are left exactly as they are.
 *
 * Kept well inside `MIN_ORDER_FLOOR_TOLERANCE` (10%). This head-room is
 * applied after the floor is recorded, so it never changes whether a deal
 * is refused for its exchange minimum.
 *
 * Pure: no I/O.
 */
import Big from 'big.js'
import { ExchangeEnum } from '../../types'

/** 2% above the minimum. Prod refusals needed up to ~0.65%. */
export const MARKET_MIN_NOTIONAL_BUFFER = 0.02

/**
 * 5%, for the one retry of an order refused with the head-room above: the
 * average can trail a moving price by a little more than 2% (spec 506 §4.3).
 */
export const MARKET_MIN_NOTIONAL_RETRY_BUFFER = 0.05

/**
 * Venues that check a market order's minimum value against a trailing
 * average price. Paper Binance is sized like live Binance so the two match.
 */
const averagePriceMinNotionalVenues = new Set<string>([
  ExchangeEnum.binance,
  ExchangeEnum.binanceUS,
  ExchangeEnum.paperBinance,
])

export function checksMinNotionalOnAveragePrice(
  exchange: string | undefined | null,
): boolean {
  return !!exchange && averagePriceMinNotionalVenues.has(exchange)
}

/**
 * The quantity a market order at `price` needs so that its value clears
 * `minNotional × (1 + buffer)`, rounded up to `step`.
 * Returns null when `qty` already clears it (the order keeps its size) or
 * when the inputs cannot size an order.
 */
export function marketMinNotionalQty(input: {
  qty: number
  price: number
  minNotional: number
  step: number
  /** Head-room over the minimum; `MARKET_MIN_NOTIONAL_BUFFER` unless given. */
  buffer?: number
}): number | null {
  const { qty, price, minNotional, step } = input
  const buffer = input.buffer ?? MARKET_MIN_NOTIONAL_BUFFER
  if (
    !Number.isFinite(qty) ||
    !Number.isFinite(price) ||
    price <= 0 ||
    !Number.isFinite(minNotional) ||
    minNotional <= 0
  ) {
    return null
  }
  const target = new Big(minNotional).times(1 + buffer)
  if (new Big(qty).times(price).gte(target)) {
    return null
  }
  const raw = target.div(price)
  if (!Number.isFinite(step) || step <= 0) {
    return +raw.toFixed(20)
  }
  const steps = raw.div(step).round(0, Big.roundUp)
  const raised = +steps.times(step).toFixed(20)
  return raised > qty ? raised : null
}
