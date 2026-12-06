/**
 * Which stored order row a write of `order` may land on. Spec `383`.
 *
 * A terminal row (FILLED or CANCELED) refuses every write that is not forced,
 * so a late or duplicate report cannot undo a final state. There is one
 * exception: a row CANCELED with nothing filled takes the report of a
 * DIFFERENT, NEWER venue order carrying the same client id. Some venues accept
 * a client id again after cancelling it, and the stored row then has to show
 * that second order, not the cancelled first one. A FILLED row is never
 * matched, and neither is a CANCELED row that carries a fill.
 *
 * Pure: plain data in, a Mongo filter out.
 */

/** Statuses whose report can supersede a cancelled, unfilled row. */
const supersedingStatuses = new Set(['NEW', 'PARTIALLY_FILLED', 'FILLED'])

/** A quantity string that says nothing executed: '0', '0.000', '.0', '' … */
export const zeroQtyPattern = /^0*\.?0*$/

/** The venue order id the bot stores before the venue has assigned one. */
const noVenueOrderId = '-1'

export type OrderWriteFields = {
  clientOrderId?: string
  status?: string
  orderId?: string | number | null
  updateTime?: number | string | null
}

export function orderWriteFilter(
  order: OrderWriteFields,
  force?: boolean,
): Record<string, unknown> {
  if (force) {
    return { clientOrderId: order.clientOrderId }
  }
  const venueOrderId =
    order.orderId === undefined || order.orderId === null
      ? ''
      : `${order.orderId}`
  const updateTime =
    order.updateTime === undefined || order.updateTime === null
      ? NaN
      : +order.updateTime
  const supersedes =
    supersedingStatuses.has(`${order.status}`) &&
    venueOrderId !== '' &&
    venueOrderId !== noVenueOrderId &&
    Number.isFinite(updateTime)
  if (!supersedes) {
    return {
      clientOrderId: order.clientOrderId,
      $and: [{ status: { $ne: 'FILLED' } }, { status: { $ne: 'CANCELED' } }],
    }
  }
  return {
    clientOrderId: order.clientOrderId,
    $or: [
      { status: { $nin: ['FILLED', 'CANCELED'] } },
      {
        status: 'CANCELED',
        executedQty: { $regex: zeroQtyPattern },
        orderId: { $ne: venueOrderId },
        updateTime: { $lt: updateTime },
      },
    ],
  }
}
