import type { CommonOrder } from '../../types'

/**
 * Hyperliquid's `orderStatus` answers `unknownOid` for an order it has never
 * seen, for one it was handed seconds ago, and for old orders that are still
 * resting. The account's open orders tell the last case from the first. Spec 528.
 */
export const hyperliquidUnknownOid = 'unknownOid'

/** Definitive, and still carries the token the age floors are keyed on. */
export const hyperliquidConfirmedAbsent = `Order not found: ${hyperliquidUnknownOid}, and not among the open orders`

/** Must not read as a definitive not-found, nor as a deferral. */
export const hyperliquidInconclusive = (why: string) =>
  `Hyperliquid could not say whether the order is open (${why})`

/** The account's open orders as read; `null` when they could not be read. */
export type OpenOrdersRead = {
  orders: CommonOrder[] | null
  incomplete: boolean
  /** Taken before the request, epoch ms. */
  readAt: number
}

export type UnknownOidVerdict =
  | { kind: 'open'; order: CommonOrder }
  | { kind: 'absent' }
  | { kind: 'unknown'; why: string }
  /** Nothing learned; keep the venue's own answer. */
  | { kind: 'keep' }

export function judgeUnknownOid(
  order: { clientOrderId: string; orderId?: string | number },
  symbol: string,
  read: OpenOrdersRead,
): UnknownOidVerdict {
  const orderId = `${order.orderId ?? ''}`
  const hasExchangeId = !!orderId && orderId !== '-1'
  const listed = read.orders?.find(
    (l) =>
      l.clientOrderId === order.clientOrderId ||
      (hasExchangeId && `${l.orderId}` === orderId),
  )
  if (listed) return { kind: 'open', order: listed }
  if (!read.orders) return { kind: 'unknown', why: 'open orders not read' }
  if (read.incomplete) {
    return { kind: 'unknown', why: 'open orders incomplete' }
  }
  // Builder-dex pairs are `dex:BASE-QUOTE`. The connector reads only the
  // recently used dexes, so absence there proves nothing.
  if (`${symbol ?? ''}`.includes(':')) {
    return orderId === '-1'
      ? { kind: 'keep' }
      : { kind: 'unknown', why: 'builder dex may not have been read' }
  }
  return { kind: 'absent' }
}
