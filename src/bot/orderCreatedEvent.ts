/**
 * Text of the "Order created" bot event.
 *
 * `quantity` is the order's size in the base asset (`origQty`), never the
 * number sent to the venue: contract venues (OKX linear/inverse, KuCoin
 * futures) and coin-margined base orders are sent in contracts, and market
 * buys on some spot venues in the quote asset. The dashboard reads this
 * quantity as base units and multiplies it by the price, so the sent number
 * showed a 0.1 coin order as 10 coins.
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
}): string =>
  `Order created, orderId: ${o.clientOrderId}, symbol: ${o.symbol}, side: ${
    o.side
  }, quantity: ${o.origQty}, price: ${o.price}, type: ${o.type}${
    o.futures
      ? `, reduce: ${o.futures.reduceOnly ? 'true' : 'false'}, position side: ${
          o.futures.positionSide
        }`
      : ''
  }`
