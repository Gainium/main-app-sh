/**
 * Spec 347 — which pair a Signal Bot signal is for, and whether the bot may
 * trade it.
 *
 * Pairs come from the signal (decided 2026-12-02): the ticker is matched
 * against the exchange's market list and a pair the bot does not hold yet is
 * added on first use. Optional filters on the bot narrow that down: quote
 * assets, an allow-list and a block-list. Pure, so the webhook path and the
 * tests share it.
 */
import type { SignalBotSettings } from '../../../types'
import {
  isUnrendered,
  matchSignalPair,
  tickerCandidates,
} from './signalPayload'

/** One market of the exchange (from the pairs collection). */
export type SignalMarket = {
  symbol: string
  baseAsset: string
  quoteAsset: string
}

export type SignalPairFilters = Pick<
  SignalBotSettings,
  'quoteFilter' | 'allowPairs' | 'blockPairs'
>

export type SignalPairResolution =
  /** The bot already trades this pair. `filtered`: the filters now exclude it. */
  | { kind: 'held'; pair: string; filtered?: string }
  /** A market the bot does not trade yet; added before its first open. */
  | { kind: 'new'; market: SignalMarket }
  | { kind: 'refused'; reason: string }

const compact = (s: string) => `${s}`.toUpperCase().replace(/[^A-Z0-9]/g, '')

const list = (v: string[] | null | undefined) =>
  [v ?? []]
    .flat()
    .map((x) => `${x}`.trim())
    .filter(Boolean)

/** True when `entries` names the market (any spelling: BTCUSDT, BTC/USDT, BTC_USDT). */
export function pairListed(entries: string[], market: SignalMarket): boolean {
  const keys = new Set(
    [
      compact(market.symbol),
      compact(`${market.baseAsset}${market.quoteAsset}`),
    ].filter(Boolean),
  )
  return entries.some((e) => tickerCandidates(e).some((c) => keys.has(c)))
}

/** Why the filters exclude a market, or undefined when it may be traded. */
export function filterRefusal(
  market: SignalMarket,
  filters: SignalPairFilters,
): string | undefined {
  const name = market.symbol
  const block = list(filters.blockPairs)
  if (block.length && pairListed(block, market)) {
    return `Pair ${name} is on this bot's block list.`
  }
  const allow = list(filters.allowPairs)
  if (allow.length && !pairListed(allow, market)) {
    return `Pair ${name} is not on this bot's allow list (${allow.join(', ')}).`
  }
  const quotes = list(filters.quoteFilter).map((q) => q.toUpperCase())
  if (quotes.length && !quotes.includes(market.quoteAsset.toUpperCase())) {
    return `Pair ${name} is quoted in ${market.quoteAsset}; this bot only trades pairs quoted in ${quotes.join(', ')}.`
  }
  return undefined
}

/**
 * The filters a bot runs with. A bot saved before pairs came from the signal
 * (`pairsFromSignal` unset) keeps its stored pairs as its allow-list, so it
 * behaves exactly as before until it is saved in the new form.
 */
export function effectivePairFilters(
  settings: Partial<SignalBotSettings> | null | undefined,
  storedPairs: string[],
): SignalPairFilters {
  if (settings?.pairsFromSignal) {
    return {
      quoteFilter: list(settings.quoteFilter),
      allowPairs: list(settings.allowPairs),
      blockPairs: list(settings.blockPairs),
    }
  }
  return {
    quoteFilter: [],
    allowPairs: list(storedPairs),
    blockPairs: [],
  }
}

/**
 * Resolve a signal's ticker for a bot.
 *
 * - A pair the bot holds is used as is; the filters are reported (not
 *   refused) so a deal the bot already holds can still be closed.
 * - Otherwise the ticker must be a market of the exchange, pass the filters,
 *   and share the quote asset of the bot's pairs (COIN-M: the base asset). A
 *   bot's entry size and profit are in one quote asset, so a pair quoted in
 *   another asset would be sized in the wrong currency.
 */
export function resolveSignalPair(
  raw: unknown,
  botPairs: { symbol: string; baseAsset?: string; quoteAsset?: string }[],
  markets: SignalMarket[] | undefined,
  filters: SignalPairFilters,
  opts: { exchange: string; coinm?: boolean },
): SignalPairResolution {
  if (typeof raw !== 'string' || isUnrendered(raw)) {
    return {
      kind: 'refused',
      reason:
        'Field "symbol" is empty or was not filled ("{{ticker}}" left as text).',
    }
  }
  const shown = raw.slice(0, 64)
  const held = matchSignalPair(raw, botPairs)
  if (held) {
    const known = botPairs.find((p) => p.symbol === held)
    const market =
      markets?.find((m) => m.symbol === held) ??
      (known?.baseAsset && known.quoteAsset
        ? {
            symbol: held,
            baseAsset: known.baseAsset,
            quoteAsset: known.quoteAsset,
          }
        : undefined)
    const filtered = market ? filterRefusal(market, filters) : undefined
    return { kind: 'held', pair: held, ...(filtered ? { filtered } : {}) }
  }
  if (!markets) {
    return {
      kind: 'refused',
      reason: `Could not read the markets of ${opts.exchange}; pair "${shown}" was not added. Please retry.`,
    }
  }
  const symbol = matchSignalPair(raw, markets)
  const market = symbol ? markets.find((m) => m.symbol === symbol) : undefined
  if (!market) {
    return {
      kind: 'refused',
      reason: `"${shown}" is not a market on ${opts.exchange}. Check the alert's ticker and the bot's exchange.`,
    }
  }
  const filtered = filterRefusal(market, filters)
  if (filtered) return { kind: 'refused', reason: filtered }
  const first = botPairs.find((p) => p.quoteAsset && p.baseAsset)
  if (first) {
    if (opts.coinm) {
      if (compact(first.baseAsset!) !== compact(market.baseAsset)) {
        return {
          kind: 'refused',
          reason: `This bot trades ${first.baseAsset}-margined pairs; ${market.symbol} is ${market.baseAsset}. Use another Signal Bot for it.`,
        }
      }
    } else if (compact(first.quoteAsset!) !== compact(market.quoteAsset)) {
      return {
        kind: 'refused',
        reason: `This bot trades pairs quoted in ${first.quoteAsset}; ${market.symbol} is quoted in ${market.quoteAsset}. Use another Signal Bot for ${market.quoteAsset} pairs.`,
      }
    }
  }
  return { kind: 'new', market }
}
