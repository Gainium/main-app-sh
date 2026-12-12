/**
 * Spec 420. What a futures grid books into its position, and whether placing a
 * reduce-only grid level back would leave more closing orders resting than the
 * position they close.
 *
 * A grid level the venue cancelled after it executed part of its quantity
 * moved the venue position by that part. The grid booked only FILLED orders,
 * live and on the restart rebuild, so the executed part of such a cancel never
 * reached `data.position`. The bot then kept one closing level more resting
 * than the position held, and venues that cancel reduce-only orders exceeding
 * the position (Bitget hedge mode, Hyperliquid) evicted one level each time
 * the bot placed another back.
 */

export type PositionFillRow = {
  status?: string
  executedQty?: string | number | null
  updateTime?: number
  typeOrder?: string
}

/**
 * Does this order row move the position? A FILLED order does, and so does a
 * CANCELED or EXPIRED one that executed part of its quantity: the executed
 * part stays on the venue. One with nothing executed does not.
 */
export const isPositionFill = (o: PositionFillRow): boolean => {
  if (o.status === 'FILLED') {
    return true
  }
  if (o.status !== 'CANCELED' && o.status !== 'EXPIRED') {
    return false
  }
  const executed = Number(o.executedQty ?? 0)
  return Number.isFinite(executed) && executed > 0
}

/**
 * The order rows the restart rebuild folds into the position: every position
 * fill after the last close (`lastTP`) and after `lastPositionChange`, minus
 * the stability orders. Same window as before spec 420; only cancelled
 * partials are added.
 */
export const positionRebuildSlice = <T extends PositionFillRow>(
  orders: T[],
  lastTP: number,
  lastPositionChange: number | undefined,
  stabType: string,
): T[] =>
  orders.filter(
    (o) =>
      isPositionFill(o) &&
      (o.updateTime ?? 0) > lastTP &&
      (lastPositionChange ? (o.updateTime ?? 0) > lastPositionChange : true) &&
      o.typeOrder !== stabType,
  )

export type RestingLevel = {
  side?: string
  origQty?: string | number
  executedQty?: string | number | null
}

/**
 * Would placing a reduce-only level of `levelQty` leave more closing quantity
 * resting than the position holds? `resting` are the bot's own resting orders
 * on the closing side; each still closes `origQty - executedQty`.
 * `positionQty` is the quantity held on the side those orders close (0 when
 * the position is on the other side or flat).
 *
 * The venue cancels the excess (Bitget hedge mode cancels its oldest close,
 * Hyperliquid cancels a reduce-only order that would flip the position), so
 * placing such a level back only evicts another one.
 */
export const reduceLevelOverCovers = (input: {
  levelQty: number
  resting: RestingLevel[]
  positionQty: number
}): { over: boolean; restingQty: number } => {
  const restingQty = input.resting.reduce((acc, o) => {
    const left = Number(o.origQty ?? 0) - Number(o.executedQty ?? 0)
    return acc + (Number.isFinite(left) && left > 0 ? left : 0)
  }, 0)
  const total = restingQty + input.levelQty
  const cap = Math.max(0, input.positionQty)
  // Relative tolerance: quantities are decimal strings summed in floating point.
  const over = total > cap + 1e-9 * Math.max(1, cap)
  return { over, restingQty }
}
