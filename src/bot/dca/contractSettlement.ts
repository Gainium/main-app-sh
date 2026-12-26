import {
  ExchangeEnum,
  StatusEnum,
  type AccountFill,
  type BaseReturn,
} from '../../../types'
import type { ContractState } from '../settledContracts'
import {
  ClaimedClose,
  VenueCloseEvidence,
  venueCloseEvidence,
  withoutClaimedFills,
} from './venueCloseEvidence'

/**
 * How a deal ends when the exchange settles its delisted futures contract.
 * Pure rules, spec 501: what proves a settlement, at which price, and when to
 * give up on a price. Nothing here reads the venue or places an order.
 */

/**
 * Contracts settled before this moment are left to the one-off repair: closing
 * them from here would book old results without anyone reading them first.
 */
export const SETTLEMENT_CUTOFF_MS = Date.UTC(2026, 11, 26)

const HOUR_MS = 3_600_000
/** The settlement fill can be published after the contract is settled. */
export const SETTLEMENT_GRACE_MS = HOUR_MS
/** A venue that does publish it, but could not be read, gets longer. */
export const SETTLEMENT_UNREADABLE_GRACE_MS = 24 * HOUR_MS

/** The ids Binance and Aster give the orders that settle a contract. */
export const isSettlementOrderId = (clientOrderId?: string): boolean =>
  /^(settlement|delivery)_autoclose/.test(`${clientOrderId ?? ''}`)

const settlementFills = (fills: AccountFill[]) =>
  fills.filter((f) => `${f.fillType ?? ''}` === 'settlement')

/**
 * What the settlement closed of one deal, or `undefined` when the venue's
 * settlement fills, less what they closed of other deals, do not cover it.
 * Only the deal's own quantity is taken: the rest of the account's position is
 * nobody's here.
 */
export const settlementEvidence = (
  fills: AccountFill[],
  deal: {
    symbol: string
    long: boolean
    sinceMs: number
    qty: number
  },
  claims: ClaimedClose[] = [],
): VenueCloseEvidence | undefined => {
  const { symbol, sinceMs, qty: dealQty } = deal
  const closeSide = deal.long ? 'SELL' : 'BUY'
  return venueCloseEvidence(
    withoutClaimedFills(settlementFills(fills), { symbol, closeSide }, claims),
    { symbol, closeSide, sinceMs, dealQty },
  )
}

/**
 * `unmarked`: the fills were read through a connector that still drops Bybit's
 * settlements (it says `settlements` once it does not), so a missing settlement
 * fill means nothing yet.
 */
export type FillsRead = 'ok' | 'failed' | 'unmarked'

export const settlementFillsRead = (
  exchange: ExchangeEnum | undefined,
  answer: (BaseReturn<AccountFill[]> & { settlements?: boolean }) | undefined,
): FillsRead =>
  answer?.status !== StatusEnum.ok
    ? 'failed'
    : !answer.settlements &&
        (exchange === ExchangeEnum.bybitUsdm ||
          exchange === ExchangeEnum.bybitCoinm)
      ? 'unmarked'
      : 'ok'

export type SettlementDecision = 'price' | 'unknown' | 'wait'

/**
 * `price`: the venue's own settlement fills cover the deal.
 * `unknown`: the venue says the contract is settled and that it holds no
 * position, and no price is coming: close with the profit marked unknown.
 * `wait`: anything less. A failed read is never proof.
 */
export const decideSettlement = ({
  covered,
  contract,
  flat,
  fillsRead,
  firstSeenAt,
  now,
}: {
  covered: boolean
  contract: ContractState
  /** `true` only when a successful read showed no position. */
  flat: boolean | undefined
  fillsRead: FillsRead
  /** When this process first saw the contract settled. */
  firstSeenAt: number
  now: number
}): SettlementDecision => {
  if (covered) {
    return 'price'
  }
  if (
    contract.state !== 'settled' ||
    flat !== true ||
    fillsRead === 'unmarked'
  ) {
    return 'wait'
  }
  const since = contract.settledAt ?? firstSeenAt
  const grace =
    fillsRead === 'failed'
      ? SETTLEMENT_UNREADABLE_GRACE_MS
      : SETTLEMENT_GRACE_MS
  return now - since >= grace ? 'unknown' : 'wait'
}
