import { parentPort } from 'worker_threads'

/**
 * The extension points of a bot's `start()`.
 *
 * An edition that needs its own bookkeeping around a start overrides the three
 * hooks on the helper (`approveStart`, `onStartLoaded`, `onStartEnd`) and never
 * `start()` itself: a copied `start()` silently misses every later change here.
 */
export type StartContext = {
  /** The caller passed `restart`, or the bot is reloading after a save. */
  restart: boolean
  skipAvailable: boolean
  /** `serviceRestart` as it was when the start began. */
  serviceRestart: boolean
  /**
   * The bot service asked for this start to bring the bot back. Unlike
   * `serviceRestart`, also true for a full restart (`FULL_RESTART`), and false
   * when the user starts the same bot again later.
   */
  byService: boolean
  /** The start is a settings reload that must not count as a restart. */
  ignoreRestartStats: boolean
  /** When the start began. */
  startedAt: number
  /** How long loading has taken so far. */
  loadMs: number
}

/**
 * How a start ended.
 *
 * - `loadError`: `loadData` threw. The bot is half-loaded and stays inert.
 * - `notStarted`: `loadData` refused, the bot is archived, or it cannot run in
 *   the account's position mode.
 * - `exchangeUnassigned`: the bot has no exchange connection.
 * - `refused`: `approveStart` said no.
 * - `limitsExceeded`: the symbol or the budget does not allow the bot's orders.
 * - `pairsMissing`: the exchange gave no trading rules for the bot's pairs.
 * - `failed`: it threw after loading.
 * - `started`: it runs.
 */
export type StartOutcome =
  | 'loadError'
  | 'notStarted'
  | 'exchangeUnassigned'
  | 'refused'
  | 'limitsExceeded'
  | 'pairsMissing'
  | 'failed'
  | 'started'

/**
 * Tell the bot service that a bot is back after a restart. Until then webhook
 * signals for the bot wait for it (spec 469).
 */
export const reportRestartFinished = (botId: string) =>
  parentPort?.postMessage({ event: 'restartFinished', botId })
