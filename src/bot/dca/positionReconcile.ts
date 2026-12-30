/**
 * Is the deal still tracking a position the venue actually holds?
 *
 * Spec `specs/005.zombie-deal-venue-position-reconciliation.md` (issue #630).
 *
 * A multi-TP deal closes through `checkTPLevel`, which has no equivalent of the
 * "the position is already closed, book the deal closed" reconciliation that
 * `closeDealById` has had since the combo base-minigrid case
 * (`dcaHelper.ts:5993-6006`). So when a take-profit level is reached and the
 * close cannot be placed, the engine schedules another attempt and never asks
 * whether there is anything left to close. Deal `69f1b27faeba7a4880365abb` sat
 * `status: 'open'` from 2026-04-29 to 2026-09-04 that way — its paper position
 * had been CLOSED since the day it opened — re-arming roughly every 15 s, with
 * two sibling deals on the same bot in the same state.
 *
 * Pure on purpose, and for the same reason as `tpCloseOutcome`: the decision is
 * one piece of judgement — *absent* is not the same as *unknown* — reachable in
 * production only behind a live exchange round trip. The fail-safe direction
 * matters more than the happy path: booking a deal closed while the venue still
 * holds the position would abandon a live position with no take profit and no
 * stop loss, which is strictly worse than the bug being fixed.
 */

/** The fields of `PositionInfo` this decision reads. */
export type VenuePositionLike = {
  symbol: string
  positionAmt: string | number
  positionSide: string
}

/**
 * What `futures_getPositions` came back with. `unavailable` is deliberately
 * NOT an empty list: a venue that could not be reached and a venue that holds
 * nothing are the same array and opposite answers.
 */
export type VenuePositionProbe =
  | { kind: 'unavailable' }
  | { kind: 'positions'; positions: VenuePositionLike[] }

export type PositionReconcileVerdict = {
  /** Book the deal closed — there is nothing on the venue left to close. */
  closeDeal: boolean
  /** Short text for the log line; the venue's answer in one phrase. */
  verdict: string
  /**
   * The size of the position the venue holds for the deal, absolute, when it
   * holds one. Spec `266` compares it with what the deal records.
   */
  held?: number
}

/**
 * The position lookup `BotInstance.loadData` does at bot start
 * (`main.ts:3678-3690`), lifted verbatim so the two answers cannot drift.
 *
 * Note the side test applies only under `hedge`: one-way accounts hold a single
 * position per symbol, and a bot that reads it as the wrong side would decide a
 * position it owns is not there.
 */
export const findVenuePosition = (
  positions: VenuePositionLike[],
  symbol: string,
  requiredSide: 'LONG' | 'SHORT',
  hedge: boolean,
): VenuePositionLike | undefined =>
  positions.find(
    (p) =>
      p.symbol === symbol &&
      +p.positionAmt !== 0 &&
      (hedge
        ? requiredSide ===
          (p.positionSide === 'BOTH'
            ? +p.positionAmt > 0
              ? 'LONG'
              : 'SHORT'
            : p.positionSide)
        : true),
  )

/**
 * @param probe what the venue answered, or that it did not answer.
 */
export const reconcileDealAgainstVenue = (
  probe: VenuePositionProbe,
  symbol: string,
  requiredSide: 'LONG' | 'SHORT',
  hedge: boolean,
): PositionReconcileVerdict => {
  if (probe.kind === 'unavailable') {
    // No answer is not an answer. Fall through to whatever the caller would
    // have done without this check; the next probe may well succeed.
    return { closeDeal: false, verdict: 'venue position unknown' }
  }
  const held = findVenuePosition(probe.positions, symbol, requiredSide, hedge)
  return held
    ? {
        closeDeal: false,
        verdict: `venue still holds ${held.positionAmt} ${symbol}`,
        held: Math.abs(+held.positionAmt),
      }
    : {
        closeDeal: true,
        verdict: `venue holds no ${symbol} position`,
      }
}

/** The fields of a spot balance row this decision reads. */
export type VenueBalanceLike = {
  asset: string
  free: number
  locked: number
}

/**
 * What the spot balance call came back with. `unavailable` is deliberately NOT
 * an empty list, for the same reason {@link VenuePositionProbe} gives.
 */
export type VenueBalanceProbe =
  | { kind: 'unavailable' }
  | { kind: 'balances'; balances: VenueBalanceLike[] }

/**
 * The spot half of the same question. Spec
 * `specs/047.a-standing-dust-refusal-is-still-silent-and-never-settles.md`
 * (issue #763), extending `005` past the futures-only gate it shipped with.
 *
 * Spot has no position endpoint — a deal's "position" is base sitting in the
 * account — so the reading is the account balance, and that balance is NOT
 * per-deal: other bots and the user's own trades share it. So this is
 * deliberately one-directional. It can prove a position GONE, never present:
 * the only thing an account-wide number can settle is that there is no close
 * order this account could build for this pair AT ALL, which is true exactly
 * when it holds less base than the pair's minimum order quantity. Whoever the
 * remaining units belong to, below that floor none of them are sellable.
 *
 * Anything above the floor vetoes, whether or not those units are this deal's.
 * Over-vetoing leaves a deal stuck, which is the bug; under-vetoing books a
 * deal closed while base it owns is still sitting there, which is worse.
 *
 * @param minTradeableQty the pair's minimum order quantity
 *   (`exchangeInfo.baseAsset.minAmount`). A missing or non-positive one never
 *   settles a deal — `0` would read every account as empty.
 */
export const reconcileSpotDealAgainstVenue = (
  probe: VenueBalanceProbe,
  baseAsset: string,
  minTradeableQty: number,
): PositionReconcileVerdict => {
  if (probe.kind === 'unavailable') {
    return { closeDeal: false, verdict: 'venue balance unknown' }
  }
  if (!Number.isFinite(minTradeableQty) || minTradeableQty <= 0) {
    return { closeDeal: false, verdict: 'pair minimum order size unknown' }
  }
  const row = probe.balances.find((b) => b.asset === baseAsset)
  // Locked counts: base reserved by a resting order is still held.
  const held = (Number(row?.free) || 0) + (Number(row?.locked) || 0)
  return held >= minTradeableQty
    ? {
        closeDeal: false,
        verdict: `account still holds ${held} ${baseAsset}`,
      }
    : {
        closeDeal: true,
        verdict:
          `account holds ${held} ${baseAsset}, under the ${minTradeableQty} ` +
          `minimum this pair can trade`,
      }
}

/**
 * What the user reads when a deal is settled because its position is gone.
 *
 * The deal has to be named: `Futures position` is `showUser: false`, so until
 * now nothing about this reached the user at all, and a deal that closes on its
 * own with no closing order is exactly the event a user needs an explanation
 * for rather than a silent status change.
 *
 * @param trigger what the deal was doing when the probe ran. Defaults to the
 *   `checkTPLevel` caller `005` was written for; spec `047` §4.4 asks the same
 *   question from a close the engine could not even build, where "reached its
 *   take profit" would not be true.
 */
export const dealPositionGoneMessage = ({
  dealId,
  symbol,
  exchange,
  trigger = 'reached its take profit',
}: {
  dealId: string
  symbol: string
  exchange: string
  trigger?: string
}): string =>
  `Deal ${dealId} (${symbol}) ${trigger}, but ${exchange} reports no open position for it — ` +
  `the position this deal was tracking is no longer on the exchange. ` +
  `The deal has been closed with the profit it had already realised, instead of being left open to retry a close that cannot succeed.`

/**
 * What the user reads when a deal's RESTING take-profit is refused because the
 * venue holds no position for it. Spec `143`.
 *
 * Not {@link dealPositionGoneMessage}: that one reports a deal the engine has
 * just CLOSED. This path leaves the deal open on the first readings; spec
 * `277` §1.3 closes it once the venue has said "no position" for an hour, so
 * the message says that instead of asking the user to close it by hand.
 */
export const restingTpPositionGoneMessage = ({
  dealId,
  symbol,
  exchange,
  reason,
}: {
  dealId: string
  symbol: string
  exchange: string
  reason: string
}): string =>
  `${exchange} refused the take-profit order for deal ${dealId} (${symbol}): "${reason}". ` +
  `${exchange} reports no open position for this deal, so the take profit cannot be placed. ` +
  `The deal has been left open for now and the bot will only retry the take profit occasionally. ` +
  `If ${exchange} still reports no position for it an hour from now, the bot closes the deal itself, ` +
  `at the price of the exchange's own fills that closed the position where the exchange reports them, otherwise with its profit marked unknown.`

/** What the bot does about it when it holds the deal's DCA orders. */
const entriesHeldPositionGone = (exchange: string): string =>
  `The bot takes the deal's remaining DCA orders off the exchange and does not send new ones, so the position is not opened again. ` +
  `If ${exchange} still reports no position for it an hour from now, the bot closes the deal itself, ` +
  `at the price of the exchange's own fills that closed the position where the exchange reports them, otherwise with its profit marked unknown.`

/**
 * As {@link restingTpPositionGoneMessage}, when the take-profit was cancelled
 * on the exchange instead of refused. Spec `505`.
 */
export const takeProfitCanceledPositionGoneMessage = ({
  dealId,
  symbol,
  exchange,
}: {
  dealId: string
  symbol: string
  exchange: string
}): string =>
  `The take-profit order for deal ${dealId} (${symbol}) was canceled on ${exchange}, and ${exchange} reports no open position for this deal. ` +
  entriesHeldPositionGone(exchange)

/**
 * As {@link takeProfitCanceledPositionGoneMessage}, when it was a DCA order
 * that is off the book, cancelled or refused. Spec `523`.
 */
export const dcaOrderCanceledPositionGoneMessage = ({
  dealId,
  symbol,
  exchange,
}: {
  dealId: string
  symbol: string
  exchange: string
}): string =>
  `A DCA order for deal ${dealId} (${symbol}) is no longer on ${exchange}, and ${exchange} reports no open position for this deal. ` +
  entriesHeldPositionGone(exchange)

/**
 * What showed that a deal's position is gone: its take-profit refused, its
 * take-profit cancelled on the exchange, or a DCA order no longer there.
 */
export type PositionGoneCause = 'refused' | 'canceled' | 'entryCanceled'

/** How each cause reads: in the log, in the reconciler, to the user. */
export const positionGoneTexts: Record<
  PositionGoneCause,
  {
    what: (reason: string) => string
    trigger: string
    message: (p: {
      dealId: string
      symbol: string
      exchange: string
      reason: string
    }) => string
  }
> = {
  refused: {
    what: (reason) => `TP refused (${reason})`,
    trigger: 'had its take profit refused',
    message: restingTpPositionGoneMessage,
  },
  canceled: {
    what: () => 'TP canceled on the exchange',
    trigger: 'had its take profit canceled on the exchange',
    message: takeProfitCanceledPositionGoneMessage,
  },
  entryCanceled: {
    what: () => 'DCA order no longer on the exchange',
    trigger: 'had a DCA order canceled on the exchange',
    message: dcaOrderCanceledPositionGoneMessage,
  },
}

/**
 * What the user reads when a deal is closed from the venue's own record of the
 * fills that closed its position — its liquidation engine, or the user by hand
 * on the exchange. Unlike {@link dealPositionGoneMessage} the profit here is
 * real: it is booked at the price of those fills.
 */
export const dealClosedFromVenueFillsMessage = ({
  dealId,
  symbol,
  exchange,
  evidence,
}: {
  dealId: string
  symbol: string
  exchange: string
  evidence: { price: number; qty: number; liquidation: boolean }
}): string =>
  `Deal ${dealId} (${symbol}): ${exchange} no longer holds its position — ` +
  (evidence.liquidation
    ? `it was liquidated by the exchange`
    : `it was closed on the exchange outside the bot`) +
  ` (${evidence.qty} at an average ${evidence.price}). ` +
  `The deal has been closed at that price, so its profit includes that close.`

/**
 * Spec `277`. What the user reads when a deal's position was closed on the
 * exchange without the bot and the venue's fills could not price that close
 * (not published, not readable, or not covering the deal). Says plainly that
 * the profit shown is not the deal's real result — never a made-up exit price.
 */
export const dealClosedOutsideProfitUnknownMessage = ({
  dealId,
  symbol,
  exchange,
}: {
  dealId: string
  symbol: string
  exchange: string
}): string =>
  `Deal ${dealId} (${symbol}): ${exchange} no longer holds its position — it was closed on the exchange outside Gainium ` +
  `(for example by hand, by a liquidation or by another tool). ` +
  `The deal has been closed, but ${exchange} did not report the fills that closed it, so its profit is unknown: ` +
  `the profit shown for this deal does not include that close. Check the position history on the exchange for the real result.`

/**
 * Spec `501`. What the user reads when the exchange settled a delisted futures
 * contract under a deal. With a price the result is real; without one the
 * profit shown is not the deal's result, and the text says so.
 */
export const dealSettledByExchangeMessage = ({
  dealId,
  symbol,
  exchange,
  evidence,
}: {
  dealId: string
  symbol: string
  exchange: string
  evidence?: { price: number; qty: number }
}): string =>
  `Deal ${dealId} (${symbol}): ${exchange} delisted this contract and settled its position` +
  (evidence
    ? ` at ${evidence.price}. The deal has been closed at that settlement price (${evidence.qty}), so its profit includes the settlement.`
    : `. The deal has been closed, but ${exchange} did not report the settlement price, so its profit is unknown: ` +
      `the profit shown for this deal does not include the settlement. Check the position history on the exchange for the real result.`)

/** {@link dealSettledByExchangeMessage} for the position of a grid bot. */
export const gridSettledByExchangeMessage = ({
  symbol,
  exchange,
  evidence,
}: {
  symbol: string
  exchange: string
  evidence?: { price: number; qty: number }
}): string =>
  `${exchange} delisted ${symbol} and settled this grid's position` +
  (evidence
    ? ` at ${evidence.price}. The bot has booked the position at that settlement price (${evidence.qty}) and stopped.`
    : `. The bot has cleared the position and stopped, but ${exchange} did not report the settlement price, so the result of the settlement is not included in the bot's profit. ` +
      `Check the position history on the exchange for the real result.`)
