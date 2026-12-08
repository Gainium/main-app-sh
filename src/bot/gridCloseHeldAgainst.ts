/**
 * Spec 394. Wait before re-trying a futures grid close that the venue refused
 * because it holds the symbol on the OTHER side (one-way account). The hold
 * lasts as long as the other bot or trade keeps it, so a fixed 10 s reposition
 * only re-asks the same refused question: start at a minute and double, up to
 * 15 minutes.
 */
export const HELD_AGAINST_CLOSE_MIN_MS = 60 * 1000
export const HELD_AGAINST_CLOSE_MAX_MS = 15 * 60 * 1000

/** `misses` counts from 1 (the first refusal). */
export const heldAgainstCloseDelay = (misses: number): number =>
  Math.min(
    HELD_AGAINST_CLOSE_MIN_MS * 2 ** Math.max(0, Math.floor(misses) - 1),
    HELD_AGAINST_CLOSE_MAX_MS,
  )
