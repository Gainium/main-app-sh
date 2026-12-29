/**
 * Grid trailing up / trailing down (spec 430): the engine's side of the
 * shared planner in `@gainium/backtester`. The planner decides a move; the
 * grid helper applies it.
 */
import {
  gridTrailingOriginStale,
  type GridTrailingSettings,
} from '@gainium/backtester/dist/helper/gridTrailing'

import { OrderSideEnum, type GridTrailingState } from '../../types'

export {
  applyGridTrailingPlan,
  gridTrailingDownMaxExtra,
  gridTrailingIneligible,
  gridTrailingIsShort,
  gridTrailingStopLossAfter,
  gridTrailingOn,
  initGridTrailingState,
  planGridTrailing,
  type GridTrailingPlan,
} from '@gainium/backtester/dist/helper/gridTrailing'

/** A move waits this long after its trigger and after the last order report. */
export const GRID_TRAILING_SETTLE_MS = 5_000

/** The botevents `event` of every trailing move or stop. */
export const GRID_TRAILING_EVENT = 'Grid trailing'

/**
 * Whether the stored state still describes the bot's range and budget. A user
 * edit of the range, levels or budget makes it stale: the next tick starts a
 * new origin and the levels are sized from the budget again.
 */
export function gridTrailingStateValid(
  settings: GridTrailingSettings,
  state: GridTrailingState,
): boolean {
  if (!(state.levelQuote > 0)) {
    return false
  }
  if (gridTrailingOriginStale(settings, state)) {
    return false
  }
  const want = state.originBudget + (state.extraQuote || 0)
  const have = +settings.budget
  return Math.abs(have - want) <= 1e-6 * Math.max(Math.abs(have), 1)
}

/**
 * Where a trailing move left the grid's empty level, while no fill has
 * happened since: the anchor `applyGridTrailing` placed the ladder from. A
 * ladder rebuilt from the older fill instead would swap the sides of every
 * level the moves placed. Null when the last fill is the newer event, or the
 * grid never moved. `state` must be valid for the range `levels` describes.
 */
export function gridTrailingMoveAnchor(
  state: GridTrailingState | null,
  levels: { price: { buy: number } }[] | null | undefined,
  futures: boolean,
  lastFillAt: number | undefined,
): { price: number; side: OrderSideEnum } | null {
  const last = state?.history?.[state.history.length - 1]
  if (!last || !state?.lastMoveAt || !levels || levels.length < 2) {
    return null
  }
  if (lastFillAt && lastFillAt >= state.lastMoveAt) {
    return null
  }
  if (last.dir === 'up') {
    return {
      price: levels[levels.length - 1].price.buy,
      side: OrderSideEnum.buy,
    }
  }
  // Down shifts a futures grid (the new low is the gap, all sells above it)
  // and extends a spot grid by one buy level under the gap.
  return futures
    ? { price: levels[0].price.buy, side: OrderSideEnum.sell }
    : { price: levels[1].price.buy, side: OrderSideEnum.buy }
}
