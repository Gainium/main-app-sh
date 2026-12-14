import { ExchangeEnum } from '../../types'

/**
 * Venues where a free connection pays us per order through the venue's own
 * builder fee instead of credits ("unlimited trading" by builder fee).
 *
 * Everything that differs between such venues and the rest lives in one
 * entry here:
 *  - which LIVE exchange ids are its legs, and the fee each leg's orders carry;
 *  - which broker-code row holds our builder address (one row for all legs);
 *  - the name users see in messages about it.
 *
 * What it means to be listed:
 *  - an order (and fee / referral read) from a connection that approved the
 *    fee (`exchanges.affiliate`) carries the builder code; from any other
 *    connection of the venue it carries none (other venues always carry their
 *    broker code);
 *  - add-exchange checks the approval by asking the venue, with the user's
 *    connection, whether it approved that builder code (`getAffiliate(code)`),
 *    and refuses a free connection that has not.
 *
 * Paper twins are deliberately NOT legs: a paper connection pays nothing and
 * is looked up under its own id like any other venue.
 */
export type BuilderFeeMarket = 'spot' | 'perps'

export type BuilderFeeVenue = {
  /** Shown to users, e.g. "Hyperliquid builder fee not approved…". */
  name: string
  /** The `brokercodes` row (`exchange`) whose `code` is our builder address. */
  brokerCodeExchange: ExchangeEnum
  /**
   * Live legs and the builder fee their orders carry, in tenths of a basis
   * point (70 = 0.07%). The connector sets the fee on the order; these must
   * match it.
   */
  legs: Partial<
    Record<ExchangeEnum, { market: BuilderFeeMarket; feeTenthBp: number }>
  >
  /**
   * How the wallet grants the approval, as the tail of the add-exchange
   * refusal. Defaults to the two-prompt flow (agent wallet, then builder fee).
   */
  howToApprove?: string
  /**
   * The wallet approves each market's builder fee on its own (Aster), so a
   * free connection needs only the approvals of the legs it adds, and the
   * add-exchange refusal names only those legs' fees. Absent: one approval
   * covers every leg and the refusal names all of them (Hyperliquid).
   */
  approvalPerMarket?: boolean
}

/**
 * Aster spot's builder fee, in tenths of a basis point: 0.07% on mainnet,
 * 0.01% on testnet (`ASTERENV=demo`, the connector's switch), whose spot
 * builder approvals are capped at 0.0001. Read at call time, as the
 * connector reads it, so both sides always agree.
 */
export const asterSpotFeeTenthBp = (): number =>
  process.env.ASTERENV === 'demo' ? 10 : 70

const TWO_PROMPT_APPROVAL =
  `Reconnect with "Free (approve builder fees)" and ` +
  `confirm BOTH wallet prompts — the agent wallet and the ` +
  `builder fee. If your wallet only prompted once, the ` +
  `builder-fee approval did not go through.`

export const builderFeeVenues: readonly BuilderFeeVenue[] = [
  {
    name: 'Hyperliquid',
    brokerCodeExchange: ExchangeEnum.hyperliquid,
    legs: {
      [ExchangeEnum.hyperliquid]: { market: 'spot', feeTenthBp: 70 },
      [ExchangeEnum.hyperliquidLinear]: { market: 'perps', feeTenthBp: 45 },
    },
  },
  {
    name: 'Aster',
    brokerCodeExchange: ExchangeEnum.asterUsdm,
    // One builder address for both legs, but Aster keeps a separate
    // approval (and cap) per market: each leg's approval is read on its own.
    legs: {
      get [ExchangeEnum.aster]() {
        return { market: 'spot' as const, feeTenthBp: asterSpotFeeTenthBp() }
      },
      [ExchangeEnum.asterUsdm]: { market: 'perps', feeTenthBp: 45 },
    },
    approvalPerMarket: true,
    howToApprove:
      `Reconnect with "Free (approve builder fees)" and confirm every ` +
      `wallet prompt: on Aster the builder fee is approved apart from ` +
      `the API wallet, so check that each builder approval shows ` +
      `Gainium as the builder with a fee of at least the one above.`,
  },
]

/** Every live builder-fee leg, in registry order. */
export const builderFeeExchangeList: ExchangeEnum[] = builderFeeVenues.flatMap(
  (v) => Object.keys(v.legs) as ExchangeEnum[],
)

/** The venue an exchange id is a live leg of; null for any other id. */
export const builderFeeVenueOf = (
  exchange: ExchangeEnum | string | undefined | null,
): BuilderFeeVenue | null =>
  builderFeeVenues.find(
    (v) => !!exchange && Object.prototype.hasOwnProperty.call(v.legs, exchange),
  ) ?? null

export const isBuilderFeeExchange = (
  exchange: ExchangeEnum | string | undefined | null,
): boolean => builderFeeVenueOf(exchange) !== null

/**
 * Does a client built for this connection have to carry our builder code?
 * Only a live builder-fee leg the user connected for unlimited trading
 * (`affiliate`); paper twins are never legs. Every place that builds an
 * exchange client to place an order passes this as `shouldCheckAffiliate`,
 * or that order goes out without the fee the connection pays us with.
 */
export const carriesBuilderCode = (e: {
  provider?: ExchangeEnum | string | null
  affiliate?: boolean | null
}): boolean => !!e.affiliate && isBuilderFeeExchange(e.provider)

/**
 * The `brokercodes` row an exchange's code is read from: the venue's shared
 * row for a builder-fee leg, the exchange's own id for everything else.
 */
export const brokerCodeExchangeOf = (exchange: ExchangeEnum): ExchangeEnum =>
  builderFeeVenueOf(exchange)?.brokerCodeExchange ?? exchange

/** 70 → "0.07%". */
export const tenthBpToPercent = (fee: number): string =>
  `${+(fee / 1000).toFixed(4)}%`

/** "0.07% spot / 0.045% perps": spot legs first, as users read it. */
export const builderFeeSummary = (
  venue: BuilderFeeVenue,
  only?: readonly (ExchangeEnum | string)[],
): string =>
  Object.entries(venue.legs)
    .filter(([e]) => !only || only.includes(e))
    .map(([, l]) => l)
    .filter((l): l is NonNullable<typeof l> => !!l)
    .sort((a, b) => (a.market === b.market ? 0 : a.market === 'spot' ? -1 : 1))
    .map((l) => `${tenthBpToPercent(l.feeTenthBp)} ${l.market}`)
    .join(' / ')

/**
 * Add-exchange refusal for a free connection whose wallet has not approved
 * our builder fee. Says which approval is missing and how to grant it.
 * `adding` = the legs this add creates; on a per-market venue only their
 * fees are named (ignored elsewhere, whose one approval covers every leg).
 */
export const builderFeeNotApprovedReason = (
  venue: BuilderFeeVenue,
  adding?: readonly (ExchangeEnum | string)[],
): string =>
  `${venue.name} builder fee not approved for this wallet. ` +
  `On the free plan Gainium is paid through ${venue.name} ` +
  `builder fees (${builderFeeSummary(
    venue,
    venue.approvalPerMarket && adding?.length ? adding : undefined,
  )}) instead of ` +
  `credits, so your main wallet has to approve Gainium as ` +
  `a builder before the account can be connected. ` +
  `${venue.howToApprove ?? TWO_PROMPT_APPROVAL} On a paid ` +
  `plan you can connect with "Regular" instead.`
