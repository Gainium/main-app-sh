import { VenuePositionLike, VenuePositionProbe } from './positionReconcile'

/**
 * Spec 262 — a one-way futures account holds ONE net position per symbol.
 *
 * Two bots of opposite direction on the same account and symbol do not each
 * hold a position: the second one's entry only shrinks (or flips) the first
 * one's. Its reduce-only close is then refused by the venue as "would not
 * reduce position", which `isPositionAlreadyClosedReason` reads as "already
 * flat" — and the deal is booked closed with only its fees as profit while the
 * venue still holds a position the other bot's deals no longer match.
 *
 * Pure on purpose: what the venue answered and what that means are decided
 * here; the bot only does the round trip.
 */

export type NetSide = 'LONG' | 'SHORT'

/**
 * The side of the net position on `symbol`, or `null` when there is none.
 * The side derivation is the one `MainBot.loadData` uses at bot start
 * ("check positions"), so the two answers cannot drift.
 */
export const netPositionSide = (
  positions: readonly VenuePositionLike[] | null | undefined,
  symbol: string,
): NetSide | null => {
  const held = (positions ?? []).find(
    (p) => p.symbol === symbol && +p.positionAmt !== 0,
  )
  if (!held) {
    return null
  }
  return held.positionSide === 'BOTH' || !held.positionSide
    ? +held.positionAmt > 0
      ? 'LONG'
      : 'SHORT'
    : held.positionSide === 'LONG'
      ? 'LONG'
      : 'SHORT'
}

/**
 * Whether the venue's answer shows `symbol` held on the side OPPOSITE to
 * `side`. Anything short of that — no answer, a flat symbol, a position on
 * `side` itself — is `false`, which leaves the caller's existing behaviour in
 * place.
 */
export const heldAgainst = (
  probe: VenuePositionProbe,
  symbol: string,
  side: NetSide,
): NetSide | null => {
  if (probe.kind === 'unavailable') {
    return null
  }
  const net = netPositionSide(probe.positions, symbol)
  return net && net !== side ? net : null
}

/** Retry interval for an ASAP bot whose open was refused (spec 262 §4.3). */
export const OPPOSING_POSITION_RETRY_MS = 60_000

type OpposingDealHolder = { dealId: string; botName?: string }

/**
 * Spec 354: names an opposite deal. A hold or refusal taken from a deal never
 * read the venue, so its message must not say which side the exchange holds.
 */
const dealLabel = (holder: OpposingDealHolder) =>
  `deal ${holder.dealId}${holder.botName ? ` on bot "${holder.botName}"` : ''}`

const openDealPhrase = (heldSide: NetSide, holder: OpposingDealHolder) =>
  `an open ${heldSide} deal on it (${dealLabel(holder)})`

/** The refusal reported when a new deal would trade against the net position. */
export const opposingNewDealRefusal = (params: {
  symbol: string
  side: NetSide
  heldSide: NetSide
  holder?: OpposingDealHolder | null
}): string => {
  const { symbol, side, heldSide, holder } = params
  if (holder) {
    return `Not opening a ${side} deal on ${symbol}: this one-way futures account has ${openDealPhrase(heldSide, holder)}, and both share one net position on the exchange, so a ${side} deal would only net against it. Close that deal first, or enable hedge mode on the exchange account.`
  }
  return `Not opening a ${side} deal on ${symbol}: this one-way futures account already holds a ${heldSide} position on it, and both share one net position on the exchange. Close that position on the exchange first, or enable hedge mode on the exchange account.`
}

/** The reason given to a manual open refused for the same cause (spec 354 §1.2). */
export const opposingNewDealReason = (params: {
  symbol: string
  side: NetSide
  heldSide: NetSide
  holder?: OpposingDealHolder | null
}): string => {
  const { symbol, side, heldSide, holder } = params
  return holder
    ? `this one-way account has an open ${heldSide} deal on ${symbol} (${dealLabel(holder)}), and a ${side} deal would only net against it in the account's one net position`
    : `the account already holds a ${heldSide} position on ${symbol}, which a ${side} deal would only reduce on a one-way account`
}

/** The refusal reported when a close is refused against an opposite position. */
export const closeHeldAgainstMessage = (params: {
  dealId: string
  symbol: string
  side: NetSide
  heldSide: NetSide
  reason: string
}): string => {
  const { dealId, symbol, side, heldSide, reason } = params
  return `Close of ${side} deal ${dealId} refused by the exchange (${reason}): the account's net position on ${symbol} is ${heldSide}, not flat, so the deal was not booked closed. On a one-way account opposite-direction bots share one net position; close the ${heldSide} side or settle this deal manually.`
}

/**
 * Spec 285 §4.0 — whether an order that ADDS to `side` on `symbol` must be
 * held on a one-way account, and why.
 *
 * In order: an open deal of the opposite strategy holds (even on a flat
 * venue — the deal still records a position the entry would trade against);
 * a venue net position on the other side holds; an unreadable venue holds only
 * when the user runs an opposite-direction bot there, because only then is an
 * unknown answer a risk worth stopping for. Anything else allows.
 *
 * `probe: null` means the venue was not asked.
 */
export type OpposingHold =
  | { hold: false }
  | {
      hold: true
      why: 'deal' | 'venue' | 'unreadable'
      heldSide: NetSide | null
    }

export const opposingHold = (input: {
  symbol: string
  side: NetSide
  dealHolder: boolean
  oppositeBot: boolean
  probe: VenuePositionProbe | null
}): OpposingHold => {
  const { symbol, side, dealHolder, oppositeBot, probe } = input
  if (dealHolder) {
    return {
      hold: true,
      why: 'deal',
      heldSide: side === 'LONG' ? 'SHORT' : 'LONG',
    }
  }
  if (probe) {
    const held = heldAgainst(probe, symbol, side)
    if (held) {
      return { hold: true, why: 'venue', heldSide: held }
    }
    if (probe.kind === 'unavailable' && oppositeBot) {
      return { hold: true, why: 'unreadable', heldSide: null }
    }
  }
  return { hold: false }
}

/** Spec 285 §4.4: a new deal refused because the venue could not be read. */
export const opposingUnreadableRefusal = (params: {
  symbol: string
  side: NetSide
}): string => {
  const { symbol, side } = params
  const other = side === 'LONG' ? 'SHORT' : 'LONG'
  return `Not opening a ${side} deal on ${symbol} yet: the exchange position could not be read, and this one-way futures account also runs a ${other} bot on it, so the deal could trade against that bot's position. Trying again in ${OPPOSING_POSITION_RETRY_MS / 1000} s.`
}

/** Spec 285 §4.1.2: the warning for held safety orders. */
export const safetyOrderHeldMessage = (params: {
  symbol: string
  side: NetSide
  hold: Extract<OpposingHold, { hold: true }>
  holder?: OpposingDealHolder | null
}): string => {
  const { symbol, side, hold, holder } = params
  const retry = `Safety orders are held and retried every ${OPPOSING_POSITION_RETRY_MS / 1000} s.`
  if (hold.why === 'unreadable') {
    return `${side} safety order on ${symbol} not placed: the exchange position could not be read, and this one-way futures account also runs a ${side === 'LONG' ? 'SHORT' : 'LONG'} bot on it. ${retry}`
  }
  if (hold.why === 'deal') {
    const deal = holder
      ? openDealPhrase(
          hold.heldSide ?? (side === 'LONG' ? 'SHORT' : 'LONG'),
          holder,
        )
      : `an open ${hold.heldSide} deal on it`
    return `${side} safety order on ${symbol} not placed: this one-way futures account has ${deal}, and both share one net position on the exchange, so adding to the ${side} side would only net against it. ${retry} Close one of the two directions, or enable hedge mode on the exchange account.`
  }
  const owner = holder
    ? ` It belongs to open deal ${holder.dealId}${holder.botName ? ` on bot "${holder.botName}"` : ''}.`
    : ''
  return `${side} safety order on ${symbol} not placed: this one-way futures account holds a ${hold.heldSide} position on it, and both share one net position on the exchange, so the order would only reduce that position.${owner} ${retry} Close one of the two directions, or enable hedge mode on the exchange account.`
}
