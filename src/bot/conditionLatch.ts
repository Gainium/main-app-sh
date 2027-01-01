/**
 * A latch for reporting a STANDING condition once instead of once per check.
 *
 * The bot engine re-evaluates some conditions on a loop — "can this account
 * fund a base order?" runs about once a minute per (bot, pair). When the answer
 * is no for a reason only the user can fix, nothing about that is news after the
 * first time, but every reporting path in `MainBot` is built for *events*:
 * `handleErrors` inserts a `botevents` document per call and `processError`'s
 * only repeat gate keys on `BotStatusEnum.error`, which a warning never sets. So
 * a condition that simply persists was reported forever — 8.3 M log lines and
 * 56 % of all `botevents` written in a day (spec 008 §2).
 *
 * Deduplicating on the rendered message does not work and must not be
 * attempted: those messages embed live numbers (`required`, `price`) that drift
 * every cycle while the condition itself is unchanged. The key has to name the
 * condition — a stable reason plus the pair it holds for.
 *
 * Deliberately in-memory, unlike {@link RetryBackoff}, which is Redis-backed
 * because it gates whether an ORDER reaches a venue and so must hold across
 * workers. This gates only whether a REPORT is written, and a bot lives in one
 * worker at a time, so a per-instance map is already per-(bot, condition). A
 * worker restart re-arms it and re-reports once, which is correct: the restarted
 * worker has no record that the user was ever told.
 */
export class ConditionLatch {
  /** key → when it was last reported (ms epoch). */
  private readonly reportedAt = new Map<string, number>()

  /**
   * @param reArmAfterMs Report again after the condition has held this long
   *   without clearing, so a persistent condition keeps whatever periodic
   *   reminder the user already gets. `0` disables the periodic re-arm, leaving
   *   a pure transition latch.
   */
  constructor(private readonly reArmAfterMs = 0) {}

  /**
   * True when this occurrence should be reported: the first time the condition
   * holds, and again once `reArmAfterMs` has elapsed while it kept holding.
   * False for every occurrence in between.
   */
  shouldReport(key: string, now: number): boolean {
    const last = this.reportedAt.get(key)
    if (last !== undefined) {
      if (this.reArmAfterMs <= 0 || now - last < this.reArmAfterMs) {
        return false
      }
    }
    this.reportedAt.set(key, now)
    return true
  }

  /**
   * The condition ended. The next occurrence is a new one and reports again.
   * Safe to call for a key that never fired — the common case, since callers
   * clear on the success path without knowing whether it ever failed.
   */
  clear(key: string): void {
    this.reportedAt.delete(key)
  }

  /** Number of conditions currently latched. For tests and diagnostics. */
  get size(): number {
    return this.reportedAt.size
  }
}

/**
 * Key a standing condition by what it IS — a stable internal reason and the
 * pair it holds for — never by the message rendered for it. Bot-level
 * conditions pass no symbol.
 */
export function standingConditionKey(reason: string, symbol?: string): string {
  return `${reason}|${symbol ?? ''}`
}

/** `openNewDeal` refused because the account cannot fund the base order. */
export const notEnoughBalanceNewDeal = 'notEnoughBalanceNewDeal'

/**
 * A combo `openNewDeal` refused because the base order's budget cannot fund
 * every base-grid level at the venue's per-order minimum (issue #912, spec
 * 087).
 *
 * Standing by nature, and for a reason only the user can act on: the level count
 * and the base order size are settings. A price fall also clears it, because the
 * minimum quantity is then worth less; an ASAP bot re-checks for that (spec
 * 537). Keyed by PAIR
 * like {@link notEnoughBalanceNewDeal}: the budget a level count needs is
 * `≈ levels × max(minQty × price, minNotional)`, which is per-pair, so one pair
 * of a combo bot can be unfundable while the rest trade.
 */
export const baseGridBelowMinimumBudget = 'baseGridBelowMinimumBudget'

/**
 * The venue keeps cancelling a pair's base orders with nothing filled, and new
 * deals on it are paused (spec `228`). Standing until a base order on the pair
 * fills. Keyed by PAIR: the book of one pair can be empty while the rest trade.
 */
export const refusedBaseEntry = 'refusedBaseEntry'

/**
 * A DCA `openNewDeal` refused because the exchange minimum would raise the base
 * order or a DCA order past what the user configured, on a bot set to
 * refuse such orders (the default; `allowRaiseToExchangeMin` off).
 *
 * Standing by nature: order sizes are settings and venue minimums rarely move.
 * An edit clears it, and so does a price move, which changes what the minimum
 * is worth; an ASAP bot re-checks for that (spec 537). Keyed by
 * PAIR like {@link notEnoughBalanceNewDeal}: the minimum is per pair, so one
 * pair of a multi-pair bot can be refused while the rest trade.
 */
export const orderBelowExchangeMin = 'orderBelowExchangeMin'

/**
 * An automatic new deal refused because the pair is a dated futures contract
 * that delivers within the cutoff (`deliveryCutoff.ts`). Standing by nature:
 * every start cycle asks again and only the calendar (or the contract leaving
 * the pair list) changes the answer. Keyed by PAIR.
 */
export const newDealNearDelivery = 'newDealNearDelivery'

/**
 * Spec 262: an automatic new deal refused because this one-way futures
 * account already holds the opposite direction on the pair. Standing until
 * that position or deal closes. Keyed by PAIR.
 */
export const newDealAgainstOpposingPosition = 'newDealAgainstOpposingPosition'

/**
 * A new deal opened on a pair where another bot of this user already holds a
 * deal of the SAME direction on the same one-way futures account. A warning,
 * never a refusal: both deals share one net position on the exchange. Standing
 * until the other deal closes. Keyed by PAIR.
 */
export const newDealSharesOneWayPosition = 'newDealSharesOneWayPosition'

/**
 * Spec 521: an automatic new deal refused because another bot has the pair open
 * at a different leverage with isolated margin. Standing until that bot closes
 * or both use the same leverage. Keyed by PAIR.
 */
export const newDealLeverageConflict = 'newDealLeverageConflict'

/**
 * Spec 521: a new deal opened at a leverage that is not, or may not be, this
 * bot's. A warning, never a refusal. Standing until a deal on the pair opens at
 * the bot's own leverage. Keyed by PAIR.
 */
export const newDealLeverageWarning = 'newDealLeverageWarning'

/**
 * Spec 285: a DCA order held because this one-way futures account holds
 * (or may hold) the opposite direction on the pair. Standing until that
 * position or deal closes. Keyed by PAIR.
 */
export const dcaOrderAgainstOpposingPosition =
  'dcaOrderAgainstOpposingPosition'

/**
 * Spec 296: a pair's deals held because the venue looks to have changed the
 * token's ratio (price and balance jumped together). Standing until the deals
 * are rescaled. Keyed by PAIR.
 */
export const tokenRatioChangeHold = 'tokenRatioChangeHold'

/**
 * A deal's resting take-profit no longer covers the position it tracks
 * (issue #696, spec `013.tp-coverage-drift-after-partial-tp`).
 *
 * Standing by nature: the drift does not change between reconcile passes and
 * nothing but this check or a DCA-order fill will clear it, so reporting it
 * per pass would put a warning per drifted deal per pass into the fleet log —
 * the shape spec 008 exists to prevent. Keyed by DEAL rather than by pair: two
 * deals on the same pair drift independently.
 */
export const tpCoverageDrift = 'tpCoverageDrift'

/**
 * A market base order the venue refused for limit-only mode, re-placed as a
 * LIMIT one (issue #789, spec `052`).
 *
 * Standing by nature: while the book stays in limit-only mode the reposition
 * timer re-sends the market entry, the venue refuses it again and the fallback
 * runs again, once per tick. Only the first of those is news.
 *
 * Keyed by DEAL rather than by pair, like {@link tpCoverageDrift}: the report
 * names the deal whose entry was substituted, and two deals have their entries
 * substituted independently.
 */
export const limitOnlyEntryFallback = 'limitOnlyEntryFallback'

/**
 * `openNewDeal` refused because the bot is at its max open deals (or its
 * over/under split of it). Reported to the user as a notification, not as a
 * bot event: hitting the limit is the bot working as configured, and the check
 * runs on every start attempt — per candle per pair for indicator starts — so
 * only the first refusal in a re-arm window is news. Bot-level: no symbol.
 */
export const maxDealsReached = 'maxDealsReached'

/**
 * As {@link maxDealsReached}, for the per-pair limit of a multi-pair bot.
 * Keyed by PAIR: one pair can sit at its limit while the others still open.
 */
export const maxDealsPerPairReached = 'maxDealsPerPairReached'

/**
 * As {@link maxDealsReached}, for a single-position deal that holds its
 * `maxPositionEntries` (spec 139 §3.2.2). Keyed by PAIR.
 */
export const positionEntriesReached = 'positionEntriesReached'

/**
 * How long a standing condition may hold before it is reported again. Matches
 * the `logWindowSec: 86400` the `Cannot start deal` subType is already
 * configured with, so the user's existing daily reminder is unchanged while the
 * per-cycle repeats are gone.
 */
export const STANDING_CONDITION_REARM_MS = 24 * 60 * 60 * 1000

/**
 * A combo deal's minigrid lines are below the venue's current per-order minimum
 * and the deal cannot pay to raise them, so they are not sent (spec `312`).
 * Standing until the lines are resized, the deal gets funds, or the venue's
 * minimum falls. Keyed by PAIR like {@link baseGridBelowMinimumBudget}.
 */
export const gridLevelBelowExchangeMin = 'gridLevelBelowExchangeMin'

/**
 * A spot combo deal's grid sell levels, each at least the venue's smallest
 * order, ask for more base than the deal holds; the farthest are not sent.
 * Standing until the deal holds enough for them. Keyed by PAIR.
 */
export const gridExitsOverHoldings = 'gridExitsOverHoldings'
