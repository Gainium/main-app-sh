import { TypeOrderEnum } from '../../types'

/**
 * Whether an order that closes a deal is a stop loss. Both kinds of close share
 * one client order id prefix, so only this flag tells them apart. `undefined`
 * when the order is not a deal close, or does not say: never a guess.
 */
export const closingOrderSl = (o: {
  typeOrder?: string
  reduceFundsId?: string
  sl?: boolean
}): boolean | undefined =>
  o.typeOrder === TypeOrderEnum.dealTP &&
  !o.reduceFundsId &&
  typeof o.sl === 'boolean'
    ? o.sl
    : undefined

/**
 * Text of the "Order created" bot event.
 *
 * `quantity` is the order's size in the base asset (`origQty`), never the
 * number sent to the venue: contract venues (OKX linear/inverse, KuCoin
 * futures) and coin-margined base orders are sent in contracts, and market
 * buys on some spot venues in the quote asset. The dashboard reads this
 * quantity as base units and multiplies it by the price, so the sent number
 * showed a 0.1 coin order as 10 coins.
 *
 * `sl` (from `closingOrderSl`) goes last, so a reader that does not know it
 * still reads the rest.
 */
export const orderCreatedEventDescription = (o: {
  clientOrderId: string
  symbol: string
  side: string
  /** Base-asset size of the order (`order.origQty`). */
  origQty: string | number
  price: string | number | undefined
  type: string
  futures?: { reduceOnly?: boolean; positionSide?: string }
  sl?: boolean
}): string =>
  `Order created, orderId: ${o.clientOrderId}, symbol: ${o.symbol}, side: ${
    o.side
  }, quantity: ${o.origQty}, price: ${o.price}, type: ${o.type}${
    o.futures
      ? `, reduce: ${o.futures.reduceOnly ? 'true' : 'false'}, position side: ${
          o.futures.positionSide
        }`
      : ''
  }${o.sl === undefined ? '' : `, sl: ${o.sl}`}`

/**
 * Text of the "Order filled" bot event. The flag follows a space: readers take
 * the order id up to the first one.
 */
export const orderFilledEventDescription = (
  clientOrderId: string,
  sl?: boolean,
): string =>
  `Order filled: ${clientOrderId}${sl === undefined ? '' : ` (sl: ${sl})`}`
