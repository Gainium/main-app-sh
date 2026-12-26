/** An absent pair is removed only when both are reached. Spec 500 §1.2. */
const MIN_ABSENT_MS = 24 * 60 * 60 * 1000
const MIN_ABSENT_SYNCS = 12

/** Since when, and in how many successful syncs in a row, a pair was absent. */
export type PairMiss = { since: number; syncs: number }

/** The record after one more successful sync without the pair. */
export const nextMiss = (
  miss: PairMiss | undefined,
  now: number,
): PairMiss => ({
  since: miss?.since ?? now,
  syncs: (miss?.syncs ?? 0) + 1,
})

/**
 * One answer without the pair proves nothing: a list can come back short, also
 * several times in a row. The number of syncs is there because the sync itself
 * may not have run for a day.
 */
export const missDue = (miss: PairMiss, now: number): boolean =>
  miss.syncs >= MIN_ABSENT_SYNCS && now - miss.since >= MIN_ABSENT_MS
