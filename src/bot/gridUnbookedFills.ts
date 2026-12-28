import { TypeOrderEnum } from '../../types'

/**
 * Spec 511. Which filled rows of a grid bot no transaction was written for, and
 * which of them may still move the grid.
 *
 * A fill can be stored and never booked (it landed while its order was being
 * placed, or the process ended between the two writes). The next restart then
 * finds its level missing and would place it a second time.
 */

/** How far back a restart looks. */
export const UNBOOKED_FILL_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

export type FilledRow = {
  clientOrderId: string
  updateTime: number
  typeOrder: TypeOrderEnum
}

/**
 * The regular fills of the current run. A start swap or a stop ends the run
 * before it, whose levels are no concern of this one.
 */
export const fillsOfCurrentRun = <T extends FilledRow>(rows: T[]): T[] => {
  const runStart = Math.max(
    0,
    ...rows
      .filter((r) => r.typeOrder !== TypeOrderEnum.regular)
      .map((r) => r.updateTime),
  )
  return rows.filter(
    (r) => r.typeOrder === TypeOrderEnum.regular && r.updateTime > runStart,
  )
}

/**
 * Split the unbooked fills, oldest first. `anchor`: newer than every booked
 * fill and than the last settings change, so the grid must still react to it.
 * `book`: the grid has moved on since, it only has to be recorded.
 */
export const splitUnbookedFills = <T extends FilledRow>(
  fills: T[],
  booked: Set<string>,
  settingsChangedAt = 0,
): { anchor: T[]; book: T[] } => {
  const movedOnAt = Math.max(
    settingsChangedAt,
    ...fills
      .filter((f) => booked.has(f.clientOrderId))
      .map((f) => f.updateTime),
  )
  const unbooked = fills
    .filter((f) => !booked.has(f.clientOrderId))
    .sort((a, b) => a.updateTime - b.updateTime)
  return {
    anchor: unbooked.filter((f) => f.updateTime > movedOnAt),
    book: unbooked.filter((f) => f.updateTime <= movedOnAt),
  }
}
