import { BotMarginTypeEnum, ExchangeEnum } from '../../types'

/**
 * What a pooled-collateral account can commit, in the unit the caller's funds
 * check counts in.
 *
 * The connector reports the pool in USD (`/marginAvailableUsd`, `null` when
 * the account is not pooled). A USD-quoted linear contract is margined in USD,
 * so the pool is used as is (Kraken Futures flex). An inverse (COIN-M)
 * contract is counted in its base coin, so the pool is converted at the deal
 * price: that is how a Bitget Unified account in `multi_assets` mode margins
 * DOGEUSD from USDT alone (exchange-connector spec 028).
 *
 * Only ever widens `available` — a venue with no opinion, or a price that
 * cannot convert, leaves it unchanged.
 */
/**
 * Quote assets the USD pool can stand in for. The pool is a USD figure; a
 * USDC-quoted contract is margined in a dollar the venue counts at par, so it
 * draws on the same pool: OKX Europe X-Perps are USDC-quoted and an account in
 * Multi-currency margin funds them from EUR. Only venues that report a pool
 * (`/marginAvailableUsd` non-null) are ever widened.
 *
 * USDT is covered on Binance USDⓈ-M only: its pool is reported in Multi-Assets
 * mode, where every collateral coin margins every USDⓈ-M contract — an EEA
 * Credits-mode account holds USDC and trades USDT-quoted perpetuals from it.
 * Other venues' USDT-M behaviour in pooled mode is unverified, so they keep
 * the per-asset USDT balance.
 *
 * Bybit linear (spec 518): a unified account in cross margin backs USDT and
 * USDC contracts with every coin held as collateral. An `isolated` bot
 * switches the account to isolated margin, which needs the exact settlement
 * coin, so the pool never covers it — whatever mode the account is in now.
 */
export const poolCoversQuote = (
  quoteAsset: string,
  exchange?: ExchangeEnum,
  marginType?: BotMarginTypeEnum,
): boolean => {
  if (exchange === ExchangeEnum.bybitUsdm) {
    return (
      (quoteAsset === 'USDT' || quoteAsset === 'USDC') &&
      marginType !== BotMarginTypeEnum.isolated
    )
  }
  return (
    quoteAsset === 'USD' ||
    quoteAsset === 'USDC' ||
    (quoteAsset === 'USDT' && exchange === ExchangeEnum.binanceUsdm)
  )
}

/**
 * Whether percent-of-balance orders are sized from the pool. Not on Bybit
 * (spec 518 §3.4): a bot set to a percent of its USDT would start sizing from
 * the whole account, and spend it as borrowed USDT.
 */
export const poolSizesPercentOrders = (exchange?: ExchangeEnum): boolean =>
  exchange !== ExchangeEnum.bybitUsdm

/** Spec 518 §3.5: what a deal funded by other collateral means on Bybit. */
export const collateralFundedNotice = (quoteAsset: string): string =>
  `Your Bybit account does not have enough free ${quoteAsset} for this order, so its margin comes from the other coins you use as collateral. Fees and losses can become borrowed ${quoteAsset}, and Bybit charges interest on it. In cross margin a loss can liquidate the whole account.`

export const widenByPool = (
  available: number,
  poolUsd: number,
  coinm: boolean,
  price?: number,
): number => {
  if (!Number.isFinite(poolUsd) || poolUsd <= 0) {
    return available
  }
  if (!coinm) {
    return Math.max(available, poolUsd)
  }
  if (!price || !Number.isFinite(price) || price <= 0) {
    return available
  }
  return Math.max(available, poolUsd / price)
}
