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
 * The entry price that sizes a deal in contracts, where the venue settles
 * 1-USD contracts and the deal is kept in coins: the coins of one contract
 * change with the price. `undefined` elsewhere, where coins compare as they are.
 */
export const contractEntry = (
  exchange: ExchangeEnum | undefined,
  avgPrice: unknown,
): number | undefined =>
  exchange === ExchangeEnum.bitgetCoinm ? Number(avgPrice) : undefined

/**
 * What the settlement closed of one deal, or `undefined` when the venue's
 * settlement fills, less what they closed of other deals, do not cover it.
 * Only the deal's own quantity is taken: the rest of the account's position is
 * nobody's here. With an `entry` (see `contractEntry`) quantities are compared
 * in contracts, and the answer is still in the deal's own coins.
 */
export const settlementEvidence = (
  fills: AccountFill[],
  deal: {
    symbol: string
    long: boolean
    sinceMs: number
    qty: number
    entry?: number
  },
  claims: (ClaimedClose & { entry?: number })[] = [],
): VenueCloseEvidence | undefined => {
  const { symbol, sinceMs, qty, entry } = deal
  const inContracts = entry !== undefined
  const closeSide = deal.long ? 'SELL' : 'BUY'
  const evidence = venueCloseEvidence(
    withoutClaimedFills(
      settlementFills(fills).map((f) =>
        inContracts ? { ...f, quantity: `${+f.quantity * +f.price}` } : f,
      ),
      { symbol, closeSide },
      claims.map((c) =>
        inContracts ? { ...c, qty: c.qty * (c.entry ?? NaN) } : c,
      ),
    ),
    { symbol, closeSide, sinceMs, dealQty: inContracts ? qty * entry : qty },
  )
  return evidence && inContracts
    ? { ...evidence, qty: evidence.qty / entry }
    : evidence
}

/**
 * `unmarked`: the fills were read through a connector that still drops this
 * venue's settlements, or for an account it cannot list them for (it says `settlements` once it does not), so a missing settlement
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
          exchange === ExchangeEnum.bybitCoinm ||
          exchange === ExchangeEnum.bitgetCoinm)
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
