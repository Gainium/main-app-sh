/**
 * Grid trailing up / trailing down (spec 430): the engine's side of the
 * shared planner in `@gainium/backtester`. The planner decides a move; the
 * grid helper applies it.
 */
import {
  gridTrailingOriginStale,
  type GridTrailingSettings,
} from '@gainium/backtester/dist/helper/gridTrailing'

import type { GridTrailingState } from '../../types'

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
