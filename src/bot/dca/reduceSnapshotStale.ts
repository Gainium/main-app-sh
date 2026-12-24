/**
 * Spec 474 §1.2: a cold restart restored a deal from before its last reduce.
 *
 * A reduce fill is booked and saved to the database at once, and the deal's
 * targets are then re-sized. The Redis snapshot a cold restart prefers is
 * written on a delay, so a process stopped in between restarts on a deal that
 * never reduced: it sizes the targets for the position before the reduce and
 * replaces the ones already placed at the right size.
 *
 * A multi-target deal whose stored `reduceFunds` list is longer than its
 * snapshot's is loaded from the database instead (orders included), the way a
 * take-profit edit is (`tpSnapshotStale.ts`). The list only grows.
 */

export type ReduceRestartDeal = {
  _id?: unknown
  reduceFunds?: unknown[] | null
}

export type TargetSettings = {
  useMultiTp?: boolean
  multiTp?: unknown[] | null
}

/** The deal closes through several take-profit targets. */
export const isMultiTarget = (settings: TargetSettings): boolean =>
  !!settings.useMultiTp && (settings.multiTp?.length ?? 0) > 1

const booked = (d: ReduceRestartDeal) => d.reduceFunds?.length ?? 0

/**
 * Mongo conditions (ORed) for the restored multi-target deals (`restored`)
 * that hold a reduce the snapshot lacks: one entry past the snapshot's last.
 */
export const reduceRestartFilter = (
  restored: ReduceRestartDeal[],
): Record<string, unknown>[] =>
  restored.map((d) => ({
    _id: `${d._id}`,
    [`reduceFunds.${booked(d)}`]: { $exists: true },
  }))

/**
 * Why the stored deal must be loaded instead of its snapshot, or `null` when
 * the snapshot holds every booked reduce.
 */
export const reduceSnapshotStale = (
  snapshot: ReduceRestartDeal,
  stored: ReduceRestartDeal,
): string | null =>
  booked(stored) > booked(snapshot)
    ? 'a reduce was booked after the snapshot'
    : null
