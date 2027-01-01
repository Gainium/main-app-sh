/**
 * Spec 620: the price a grid's ladder is built around after its range is
 * edited. Spot grids, and neutral futures grids from their start on. Pure: no I/O. The grid helper calls these when it places the ladder
 * and whenever it rebuilds it.
 */
import { OrderSideEnum, type GridLiveAnchor } from '../../types'

/** Settings that decide which prices the grid's levels sit at. */
const RANGE_KEYS = [
  'lowPrice',
  'topPrice',
  'levels',
  'gridStep',
  'gridType',
  'sellDisplacement',
] as const

export function gridRangeChanged(before: object, after: object): boolean {
  const b = before as Record<string, unknown>
  const a = after as Record<string, unknown>
  return RANGE_KEYS.some((k) => `${b[k] ?? ''}` !== `${a[k] ?? ''}`)
}

/**
 * Whether the market has already passed one of the ladder's orders: a BUY at
 * or above the price, or a SELL at or below it, fills the moment it is placed.
 */
export function ladderCrossesPrice(
  ladder: { side: string; price: number }[],
  price: number,
): boolean {
  return ladder.some((g) =>
    g.side === 'BUY' ? g.price >= price : g.price <= price,
  )
}

/**
 * The live price the current ladder was placed from, while it still describes
 * the grid: same range, and no fill or trailing move since.
 */
export function gridLiveAnchorPoint(
  anchor: GridLiveAnchor | null | undefined,
  settings: {
    lowPrice: number | string
    topPrice: number | string
    levels: number | string
  },
  lastEventAt: number,
): { price: number; side: OrderSideEnum } | null {
  if (
    !anchor ||
    !(anchor.price > 0) ||
    lastEventAt >= anchor.at ||
    +settings.lowPrice !== anchor.low ||
    +settings.topPrice !== anchor.top ||
    +settings.levels !== anchor.levels
  ) {
    return null
  }
  return { price: anchor.price, side: OrderSideEnum.buy }
}

/**
 * Whether the grid's orders were taken down for a start whose ladder was never
 * placed: noted as an anchor without a price. The last fill then belongs to a
 * ladder that is gone, whatever the range is now. A newer fill ends the note.
 */
export function gridLadderUnplaced(
  anchor: GridLiveAnchor | null | undefined,
  lastEventAt: number,
): boolean {
  return !!anchor && anchor.price === 0 && anchor.at > lastEventAt
}
