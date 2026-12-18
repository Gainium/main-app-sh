import { ExchangeEnum } from '../../types'

/**
 * Venues whose stored balances are kept by a REST poll rather than a user
 * stream (spec 446). A successful poll re-stamps `updated` on every stored row
 * of the connection, so the newest `updated` says when the venue last answered.
 * A failing poll (a revoked key, an IP-whitelist refusal) stamps nothing and
 * the rows freeze at their last figures.
 */
export const COINBASE_BALANCE_POLL_MS = 10 * 60 * 1000
export const HYPERLIQUID_BALANCE_POLL_MS = 10 * 60 * 1000
export const BITGET_BALANCE_POLL_MS = 2 * 60 * 1000

/** Polls a row may miss before its figure stops counting as the balance. */
const MISSED_POLLS = 3

const pollMs = (exchange?: string): number | undefined => {
  switch (exchange) {
    case ExchangeEnum.bitget:
    case ExchangeEnum.bitgetUsdm:
    case ExchangeEnum.bitgetCoinm:
      return BITGET_BALANCE_POLL_MS
    case ExchangeEnum.hyperliquid:
    case ExchangeEnum.hyperliquidLinear:
      return HYPERLIQUID_BALANCE_POLL_MS
    default:
      return undefined
  }
}

/**
 * Whether a REST-polled connection's stored balance rows are too old to be
 * read as its balance. Stream-maintained venues re-stamp only the rows that
 * change, so row age says nothing there and this is always false for them.
 */
export const isStoredBalanceStale = (
  exchange: string | undefined,
  rows: { updated?: Date | string | number | null }[],
  now = Date.now(),
): boolean => {
  const poll = pollMs(exchange)
  if (!poll || !rows.length) {
    return false
  }
  let newest = 0
  for (const r of rows) {
    const t = r.updated ? new Date(r.updated).getTime() : 0
    if (Number.isFinite(t) && t > newest) {
      newest = t
    }
  }
  return now - newest > poll * MISSED_POLLS
}
