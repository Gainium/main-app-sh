/**
 * How a deal ended, in the words the user reads.
 *
 * A deal can stop being tracked in two very different ways, and for a long time
 * both were reported with the same sentence:
 *
 *  - **Closed.** A closing order went to the venue; the position is gone and
 *    the P&L is final.
 *  - **Cancelled while still holding volume.** No closing order was ever sent.
 *    The position stays on the exchange, unmanaged, with no take profit and no
 *    stop loss. This is the ordinary outcome of stopping a bot whose
 *    `stopType` is `leave`.
 *
 * The second case was written to the event log as `Deal closed, profit: 0$`. A
 * user who read that correctly concluded the deal was finished; it was not. A
 * 125 XRP Kraken futures short abandoned that way on 2026-08-18 went unwatched
 * for three days and was liquidated by the venue on 08-21.
 *
 * These are pure so the wording is pinned by `dealOutcome.spec.ts` — the whole
 * defect was a sentence, and a sentence is exactly the kind of thing that gets
 * "tidied" back into being wrong.
 */
import {
  DCACloseTriggerEnum,
  DCADealFlags,
  DCADealStatusEnum,
} from '../../../types'

export type DealOutcome = {
  _id: string
  status: DCADealStatusEnum
  size?: number
  profit: { totalUsd: number }
  symbol: { symbol: string; baseAsset: string }
  /** Set on a deal merged into another (spec 138 §2.1.4). */
  child?: boolean
  /** The deal it was merged into. */
  parentId?: string | null
  flags?: string[]
  /** Its entry filled during the cancel and the bot closed it (spec 515). */
  entryClosed?: boolean
}

/**
 * Spec `282`. A deal closed outside the bot whose closing fills the venue did
 * not report (spec `277`): the result of the close is not known, so nothing
 * but what it realised before the close is booked as its profit.
 */
export const isProfitUnknown = (deal: { flags?: string[] | null }): boolean =>
  !!deal.flags?.includes(DCADealFlags.profitUnknown)

/**
 * Volume the deal still holds on the exchange, or 0.
 *
 * The discriminator between "the deal finished" and "we walked away from an
 * open position" — deliberately keyed off what is actually left rather than off
 * the close type, so any future path that abandons a position is caught too.
 * Absent/NaN/negative all collapse to 0: only a real, positive size is a
 * position worth warning about.
 */
export const dealLeftOpenSize = (size?: number): number => {
  const abs = Math.abs(+(size ?? 0))
  return Number.isFinite(abs) && abs > 0 ? abs : 0
}

const unmanaged =
  'This bot no longer manages it - no take profit and no stop loss will be applied. Close it on the exchange if you do not want to keep it.'

/** Deal-event text: names the outcome, not the code path that produced it. */
export const dealCloseEventDescription = (deal: DealOutcome): string => {
  if (deal.status !== DCADealStatusEnum.canceled) {
    // Spec `282`. No number: the close's result is not known. Avoids the word
    // "open" — V2's event taxonomy reads any deal line holding it as an opening.
    if (isProfitUnknown(deal)) {
      const before = deal.profit.totalUsd
        ? ` (booked: ${deal.profit.totalUsd}$ realised before the close)`
        : ''
      return `Deal closed, id: ${deal._id}, profit: unknown - the exchange did not report the fills that closed the position${before}`
    }
    return `Deal closed, id: ${deal._id}, profit: ${deal.profit.totalUsd}$`
  }
  // A merge cancels its source deals, but their position is not abandoned: it
  // moved to the merged deal, which places the take profit for all of it.
  // Saying "no take profit will be applied" here told the user to close a
  // position the bot was about to manage.
  if (deal.child && deal.parentId) {
    return `Deal merged, id: ${deal._id}, into deal ${deal.parentId}. Its position is managed by that deal.`
  }
  const left = dealLeftOpenSize(deal.size)
  if (!left) {
    // Spec `515`. Avoids the word "open", see above.
    return deal.entryClosed
      ? `Deal cancelled, id: ${deal._id}. Its entry order filled while the deal was being cancelled, so the bot closed that position on the exchange.`
      : `Deal cancelled, id: ${deal._id}`
  }
  return `Deal cancelled, id: ${deal._id}, position left open on the exchange: ${left} ${deal.symbol.baseAsset}. ${unmanaged}`
}

/**
 * Bot-message text for the explicit `leave` path, which returns before the deal
 * event is written and so otherwise records nothing at all.
 *
 * Carries "was left open on the exchange", which `errorDict` maps to the
 * `Position left open` subType — keep the phrase if you reword this.
 */
export const leftOpenPositionMessage = (deal: DealOutcome): string =>
  `Deal ${deal._id} was left open on the exchange: ${dealLeftOpenSize(
    deal.size,
  )} ${deal.symbol.baseAsset} on ${deal.symbol.symbol}. ${unmanaged}`

/**
 * What to do about a close request that found no deal in the worker's map.
 *
 * The dispatch path answers the caller `ok` before the engine has looked at
 * anything, so by the time we get here the user has already been told the close
 * succeeded. Two very different situations arrive at the same branch:
 *
 *  - the deal really is finished, and this is a duplicate request — the common
 *    case, and nothing worth telling anyone about;
 *  - the database still holds the deal as live, so the request was accepted,
 *    dropped, and never actioned. That is the one the user has to hear about:
 *    they will otherwise act on a position they believe is closed.
 *
 * The live set is the COMPLEMENT of `{closed, canceled}` rather than a list of
 * live statuses on purpose — it is the same predicate the dispatcher itself uses
 * to admit the request (`status: {$nin: [closed, canceled]}`), so the two cannot
 * drift apart, and a status added later is treated as live rather than silently
 * unreportable.
 *
 * Gated on the trigger because only `manual` and `api` have a caller who was
 * answered `ok`. Every other trigger is the engine calling itself, where there
 * is nobody to inform and a report would be pure noise — one deal stuck in a
 * retry loop accounts for the overwhelming majority of these warnings.
 */
export type MissingDealCloseVerdict = 'silent' | 'report'

/** Triggers that come from a caller who was answered `ok`. */
const dispatchedTriggers: readonly string[] = ['manual', 'api']

export const verdictForMissingDealOnClose = (
  status: DCADealStatusEnum | undefined | null,
  closeTrigger?: string,
): MissingDealCloseVerdict => {
  if (!status) {
    return 'silent'
  }
  const terminal =
    status === DCADealStatusEnum.closed || status === DCADealStatusEnum.canceled
  if (terminal) {
    return 'silent'
  }
  return closeTrigger && dispatchedTriggers.includes(closeTrigger)
    ? 'report'
    : 'silent'
}

/**
 * Bot-message text for a close request the engine never actioned.
 *
 * Deliberately tells the user the deal is STILL OPEN and what to do about it:
 * the whole harm of this defect is someone treating an open position as closed.
 * Avoids the phrase "was left open on the exchange" — `errorDict` maps that to
 * the `Position left open` subType, and this is a different condition.
 */
export const unactionedCloseMessage = (
  dealId: string,
  symbol: string,
): string =>
  `Close request for deal ${dealId} on ${symbol} could not be applied - the deal is still open and the bot is no longer tracking it. Please retry closing it, and check the position on the exchange.`

/**
 * Bot-message text for a `start` deal retired because nothing it holds ever
 * reached an exchange (spec `046`).
 *
 * The opposite outcome to {@link unactionedCloseMessage} and worded so the two
 * can never be mistaken for each other: this one says the deal is FINISHED and
 * that there is nothing on the exchange to check. Avoids "was left open on the
 * exchange" and "still open" — `errorDict` keys off those phrases.
 */
export const strandedStartCancelMessage = (
  dealId: string,
  symbol: string,
): string =>
  `Deal ${dealId} on ${symbol} never opened - its entry order was never accepted by the exchange, so the deal has been cancelled. No position was taken and there is nothing to close on the exchange.`

/** The fields of an order row {@link unbookedEntryOutcome} reads. */
export type EntryOrderRow = {
  typeOrder?: string
  orderId?: string | number
  executedQty?: string | number
  side?: string
  status?: string
  price?: string | number
}

const acknowledged = (o: EntryOrderRow): boolean =>
  `${o.orderId ?? ''}` !== '' && `${o.orderId}` !== '-1'

/**
 * Base quantity a deal's entry orders executed that its books never took in.
 *
 * A deal leaves `start` (and gets a size) only once its base order is booked
 * as filled. Until then `deal.size` is 0 even when the venue already executed
 * the base order, in part or in full — exactly what happens when the fill was
 * missed (user stream down, a read-back that saw only the placement slice, a
 * replaced base order that had in fact filled). Cancelling such a deal walks
 * away from a real position, and keying the "left open" warning off `size`
 * alone reported it as a bare `Deal cancelled`.
 *
 * Counts only rows the venue acknowledged (a real order id): a `'-1'` row
 * never reached the exchange, so whatever quantity it carries is not a
 * position. Only for a deal with no booked level; once a level is booked
 * `size` is authoritative. Pure.
 */
export const unbookedEntryQty = (
  levelsComplete: number | undefined,
  orders: EntryOrderRow[],
): number => {
  if ((levelsComplete ?? 0) > 0) {
    return 0
  }
  const total = orders
    .filter((o) => o.typeOrder === 'dealStart' && acknowledged(o))
    .reduce((sum, o) => sum + dealLeftOpenSize(+(o.executedQty ?? 0)), 0)
  return +total.toFixed(10)
}

/** What is left of an entry the books never took in. Spec `515`. */
export type UnbookedEntryOutcome = {
  /** Base still on the exchange. */
  left: number
  /** The bot's own closing orders closed all of it. */
  closed: boolean
  /** A closing order of the deal has not settled yet. */
  closing: boolean
}

/**
 * {@link unbookedEntryQty} less what the deal's closing orders took back.
 *
 * An entry that fills once its deal is cancelled is closed by the bot itself,
 * and that close is not on the deal the event describes either.
 *
 * `spotLot` (spot only) is the fee rate and the lot step: a spot close sells
 * the entry less its fee, rounded down, and what that leaves is not a position.
 * It only counts once something was closed. Pure.
 */
export const unbookedEntryOutcome = (
  levelsComplete: number | undefined,
  orders: EntryOrderRow[],
  opts: { coinm?: boolean; spotLot?: { fee: number; step: number } } = {},
): UnbookedEntryOutcome => {
  const entered = unbookedEntryQty(levelsComplete, orders)
  if (!entered) {
    return { left: 0, closed: false, closing: false }
  }
  const entries = orders.filter(
    (o) => o.typeOrder === 'dealStart' && acknowledged(o),
  )
  const exits = orders.filter(
    (o) => o.typeOrder === 'dealTP' && o.side && o.side !== entries[0].side,
  )
  const closing = exits.some((o) =>
    ['NEW', 'PARTIALLY_FILLED'].includes(`${o.status}`),
  )
  // Coin-margined orders match in contracts: the same base at another price is
  // another number of them.
  const sum = (list: EntryOrderRow[]) =>
    list.reduce(
      (acc, o) =>
        acc +
        dealLeftOpenSize(+(o.executedQty ?? 0)) *
          (opts.coinm ? +(o.price ?? 0) : 1),
      0,
    )
  const opened = sum(entries)
  const share = opened > 0 ? sum(exits.filter(acknowledged)) / opened : 0
  if (!(share > 0)) {
    return { left: entered, closed: false, closing }
  }
  const left = +(entered * (1 - share)).toFixed(10)
  // Float noise only on a futures order; a coin-margined one's base is rounded.
  const residue = opts.spotLot
    ? opts.spotLot.fee * entered + opts.spotLot.step
    : entered * (opts.coinm ? 1e-4 : 1e-9)
  return left < residue
    ? { left: 0, closed: true, closing }
    : { left, closed: false, closing }
}

/**
 * The `closeTrigger` a deal ends with when its closing order fills (spec 219).
 *
 * A trigger the close already recorded — `base` for a combo deal whose base
 * minigrid completed, `timer`, `webhook`, … — is what the user is told; only a
 * deal closed by its own take-profit or stop-loss order, with nothing recorded,
 * is labelled from that order. `base` used to be overwritten with `tp` (or
 * `sl`) here, so the same close read "Base Minigrid" when nothing was left to
 * sell and "take profit" when a closing order was needed, whatever its result.
 */
export const closeTriggerForFilledClose = (
  recorded: DCACloseTriggerEnum | undefined,
  slOrder: boolean,
): DCACloseTriggerEnum =>
  recorded || (slOrder ? DCACloseTriggerEnum.sl : DCACloseTriggerEnum.tp)
