import type { Order } from '../../types'
import { MathHelper } from '../utils/math'

const math = new MathHelper()

/** Digits kept when the pair's precision is unknown: drops float noise only. */
const UNKNOWN_PRECISION_DIGITS = 12

/**
 * Average price of a fill. `math.round` reads a missing precision as two
 * decimals, which moves the price of a cheap coin by several percent, so an
 * average on an unknown pair is kept as it is (spec 509 §4.2).
 */
export const averageFillPrice = (
  quote: number,
  base: number,
  precision?: number,
): number =>
  typeof precision === 'number'
    ? math.round(quote / base, precision)
    : +(quote / base).toPrecision(UNKNOWN_PRECISION_DIGITS)

/**
 * The price a filled order had before it was stored at two decimals, or
 * `undefined` when its stored price is not that (spec 509 §4.4, §4.5).
 */
export const priceBeforeTwoDecimalRounding = (
  order: Pick<Order, 'price' | 'executedQty' | 'cummulativeQuoteQty'>,
  precision?: number,
): number | undefined => {
  const base = +order.executedQty
  const quote = +(order.cummulativeQuoteQty ?? 0)
  if (typeof precision !== 'number' || !(base > 0) || !(quote > 0)) {
    return undefined
  }
  const price = averageFillPrice(quote, base, precision)
  return price !== +order.price && math.round(quote / base, 2) === +order.price
    ? price
    : undefined
}
