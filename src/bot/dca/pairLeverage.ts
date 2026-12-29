import { BotMarginTypeEnum, ExchangeEnum } from '../../../types'
import { VenuePositionProbe } from './positionReconcile'
import type { NetSide } from './opposingNetPosition'

/**
 * Spec 521 — which leverage a new futures deal opens at.
 *
 * An exchange keeps one leverage per contract and account (one per side on
 * some venues in hedge mode with isolated margin), while every bot has its own
 * setting. A bot that is about to open a deal therefore either sets its own
 * leverage, when nothing is open on the pair, or has to live with the one
 * another bot's open deal runs at.
 *
 * Pure on purpose: what the venue and the database answered comes in as plain
 * data; the bot does the round trips.
 */

/** Another bot of the same user with something open on the pair. */
export type LeverageHolder = {
  botId: string
  botName?: string
  /** `grid`: a grid bot holding a position. */
  kind: 'deal' | 'grid'
  /** From the holder's settings; the exchange's own figure is preferred. */
  leverage: number
}

type VenueRow = VenuePositionProbe extends infer P
  ? P extends { positions: (infer R)[] }
    ? R & { leverage?: string | number; isolated?: boolean }
    : never
  : never

/** What the exchange says about the pair, for the leverage this bot shares. */
export type VenueLeverage = {
  /** False when the position read failed: nothing below is known. */
  readable: boolean
  /** Something is open on the part of the pair that shares our leverage. */
  held: boolean
  /** The leverage in force; undefined when the exchange does not state one. */
  leverage?: number
  /** The margin mode in force; undefined when unknown. */
  isolated?: boolean
}

export type PairLeverageDecision =
  /** Nothing to do: the pair already runs at this bot's leverage. */
  | { kind: 'open' }
  /** The pair is free: set this bot's leverage first. */
  | { kind: 'set' }
  /** Kraken cross margin: restore the cross setting, never send a leverage. */
  | { kind: 'setCross' }
  | { kind: 'refuse'; holder: LeverageHolder; leverage: number }
  | { kind: 'warnHolder'; holder: LeverageHolder; leverage: number }
  | { kind: 'warnPosition'; leverage: number }
  | { kind: 'warnUnreadable' }

const PER_SIDE_VENUES: readonly string[] = [
  ExchangeEnum.bybitUsdm,
  ExchangeEnum.bybitCoinm,
  ExchangeEnum.okxLinear,
  ExchangeEnum.okxInverse,
  ExchangeEnum.bitgetUsdm,
  ExchangeEnum.bitgetCoinm,
]

/**
 * Does each side of the pair have its own leverage? Then a deal on the other
 * side neither blocks this bot nor is touched by it. Paper trading keeps one
 * per side whenever the account is in hedge mode.
 */
export const leverageIsPerSide = (p: {
  exchange?: string
  hedge: boolean
  marginType?: string | null
  paper: boolean
}): boolean =>
  p.hedge &&
  (p.paper ||
    (p.marginType === BotMarginTypeEnum.isolated &&
      PER_SIDE_VENUES.includes(`${p.exchange}`)))

const rowSide = (p: VenueRow): NetSide =>
  p.positionSide === 'LONG' || p.positionSide === 'SHORT'
    ? p.positionSide
    : +p.positionAmt < 0
      ? 'SHORT'
      : 'LONG'

/** Reads the leverage in force on `symbol` out of a position answer. */
export const venueLeverage = (
  probe: VenuePositionProbe,
  symbol: string,
  side: NetSide,
  perSide: boolean,
): VenueLeverage => {
  if (probe.kind === 'unavailable') {
    return { readable: false, held: false }
  }
  const rows = (probe.positions as VenueRow[]).filter(
    (p) => p.symbol === symbol && (!perSide || rowSide(p) === side),
  )
  const held = rows.filter((p) => +p.positionAmt !== 0)
  // An open position's figure first, then this side's empty row, then any.
  const ordered = [...held, ...rows.filter((p) => rowSide(p) === side), ...rows]
  const stated = ordered.find((p) => Number(p.leverage) > 0)
  return {
    readable: true,
    held: held.length > 0,
    ...(stated ? { leverage: Number(stated.leverage) } : {}),
    ...(typeof ordered[0]?.isolated === 'boolean'
      ? { isolated: ordered[0].isolated }
      : {}),
  }
}

/**
 * The leverage a busy pair runs at. The exchange's figure wins; without one,
 * the setting of a bot that has something open there. Kraken states none for a
 * pair on cross margin, where leverage is not a setting at all: unknown.
 */
export const leverageInForce = (p: {
  venue: VenueLeverage
  holders: readonly LeverageHolder[]
  kraken: boolean
  marginType?: string | null
}): number | undefined => {
  if (p.venue.leverage) {
    return p.venue.leverage
  }
  if (p.kraken && (p.venue.held || p.marginType === BotMarginTypeEnum.cross)) {
    return undefined
  }
  return p.holders[0]?.leverage
}

/** The holder to name: the one whose own setting is the odd one out. */
const blame = (holders: readonly LeverageHolder[], required: number) =>
  holders.find((h) => h.leverage !== required) ?? holders[0]

export const decidePairLeverage = (p: {
  /** This bot's leverage. */
  required: number
  marginType?: string | null
  venue: VenueLeverage
  /** Other bots only; this bot's own deals show up as `venue.held`. */
  holders: readonly LeverageHolder[]
  kraken: boolean
  paper: boolean
}): PairLeverageDecision => {
  const { required, marginType, venue, holders, kraken, paper } = p
  if (holders.length) {
    // Without the exchange's figure any holder that differs is a conflict.
    const inForce = leverageInForce({
      ...p,
      holders: [blame(holders, required)],
    })
    if (inForce === undefined || inForce === required) {
      return { kind: 'open' }
    }
    const holder = blame(holders, required)
    // `inherit` follows the account's own mode. Paper trading reports isolated
    // for everything, so its answer says nothing about the mode.
    const isolated =
      marginType === BotMarginTypeEnum.isolated ||
      (marginType !== BotMarginTypeEnum.cross && !paper && !!venue.isolated)
    return {
      kind: isolated ? 'refuse' : 'warnHolder',
      holder,
      leverage: inForce,
    }
  }
  if (!venue.readable) {
    return { kind: 'warnUnreadable' }
  }
  if (venue.held) {
    return venue.leverage && venue.leverage !== required
      ? { kind: 'warnPosition', leverage: venue.leverage }
      : { kind: 'open' }
  }
  if (kraken && marginType === BotMarginTypeEnum.cross) {
    return venue.isolated === false && !venue.leverage
      ? { kind: 'open' }
      : { kind: 'setCross' }
  }
  return venue.leverage === required ? { kind: 'open' } : { kind: 'set' }
}

const named = (holder: LeverageHolder): string =>
  holder.botName ? `bot "${holder.botName}"` : `another bot (${holder.botId})`

/** Why a deal is refused, as a clause: "New deal on X was not opened: …". */
export const pairLeverageRefusalReason = (p: {
  symbol: string
  required: number
  leverage: number
  holder: LeverageHolder
}): string =>
  `this bot uses ${p.required}x, but ${named(p.holder)} has ${p.symbol} open at ${p.leverage}x on the same exchange account, and with isolated margin the exchange keeps one leverage for both. Use the same leverage in both bots, wait until the other bot closes, or use a separate exchange account`

export const pairLeverageRefusal = (
  p: Parameters<typeof pairLeverageRefusalReason>[0],
): string =>
  `New deal on ${p.symbol} was not opened: ${pairLeverageRefusalReason(p)}.`

/** The warning for a deal that opens at a leverage we did not set. */
export const pairLeverageWarning = (p: {
  symbol: string
  required: number
  decision: PairLeverageDecision
}): string | null => {
  const { symbol, required, decision } = p
  switch (decision.kind) {
    case 'warnHolder':
      return `The new deal on ${symbol} opens at ${decision.leverage}x, not at this bot's ${required}x: ${named(decision.holder)} has ${symbol} open at ${decision.leverage}x on the same exchange account, and the exchange keeps one leverage for both.`
    case 'warnPosition':
      return `The new deal on ${symbol} opens at ${decision.leverage}x, not at this bot's ${required}x: a position is already open on ${symbol} at ${decision.leverage}x, and its leverage is left as it is.`
    case 'warnUnreadable':
      return `The exchange position on ${symbol} could not be read, so the leverage was not set before the new deal. The deal opens at the leverage the exchange has, which may differ from this bot's ${required}x.`
    default:
      return null
  }
}

export const pairLeverageNotSetWarning = (p: {
  symbol: string
  required: number
  reason?: string | null
}): string =>
  `Leverage ${p.required}x could not be set on ${p.symbol} before the new deal: ${p.reason || 'the exchange did not answer'}. The deal opens at the leverage the exchange has.`

/** Pairs named in one start/save warning; the rest are counted. */
const KEPT_PAIRS_NAMED = 5

/** A bot started or saved while other bots have some of its pairs open. */
export const pairLeverageKeptWarning = (p: {
  required: number
  kept: readonly { symbol: string; leverage: number; holder: LeverageHolder }[]
  grid: boolean
}): string => {
  const pairs = p.kept
    .slice(0, KEPT_PAIRS_NAMED)
    .map((k) => `${k.symbol} ${k.leverage}x (${named(k.holder)})`)
    .join(', ')
  const more = p.kept.length - KEPT_PAIRS_NAMED
  return `The leverage of ${pairs}${more > 0 ? ` and ${more} more` : ''} was left as it is, because another bot has the pair open on the same exchange account. This bot's ${p.required}x is saved, and ${
    p.grid
      ? 'is set when the bot is started or saved again after the pair is free'
      : 'is set before its next deal once the pair is free'
  }.`
}
