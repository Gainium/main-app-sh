/**
 * Spec 347 — reading a Signal Bot payload.
 *
 * Pure helpers: placeholder / empty detection, TradingView ticker
 * normalisation, the stale-signal guard and number parsing. Nothing here
 * touches the DB or a bot, so the webhook path and the tests share them.
 */

/** Longest `signal_id` accepted. TradingView ids plus `{{timenow}}` fit easily. */
export const SIGNAL_ID_MAX_CHARS = 200

/** Default `maxSignalAgeSec` for a new Signal Bot. */
export const DEFAULT_MAX_SIGNAL_AGE_SEC = 120

export type SignalSide = 'long' | 'short'

export type StrategyMarketPosition = 'long' | 'short' | 'flat'

/**
 * A value TradingView left unrendered (`{{strategy.order.action}}` on an
 * alert type that does not fill it) or an empty one.
 */
export function isUnrendered(value: unknown): boolean {
  if (value === undefined || value === null) return true
  if (typeof value === 'number') return !Number.isFinite(value)
  if (typeof value !== 'string') return true
  const v = value.trim()
  return v === '' || /\{\{.*\}\}/.test(v)
}

/** A finite number from a number or numeric string, else undefined. */
export function parseSignalNumber(value: unknown): number | undefined {
  if (typeof value === 'number')
    return Number.isFinite(value) ? value : undefined
  if (typeof value !== 'string' || isUnrendered(value)) return undefined
  const n = Number(value.trim().replace(/,/g, ''))
  return Number.isFinite(n) ? n : undefined
}

const compact = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')

/**
 * The ticker as TradingView sends it, reduced to letters and digits:
 * `BINANCE:BTCUSDT.P` → `BTCUSDT`, `BYBIT:ETHUSDT.P` → `ETHUSDT`,
 * `BTCUSDTPERP` → candidates `BTCUSDTPERP` and `BTCUSDT`.
 */
export function tickerCandidates(raw: string): string[] {
  let t = `${raw}`.trim()
  if (t.includes(':')) t = t.slice(t.lastIndexOf(':') + 1)
  t = t.replace(/\.P$/i, '')
  const c = compact(t)
  const out = [c]
  if (c.endsWith('PERP') && c.length > 4) out.push(c.slice(0, -4))
  return out
}

/**
 * The bot pair a TradingView ticker means, or undefined. Matched against the
 * pair name and against base+quote, both compacted, so `BTC-USDT`, `BTC/USDT`
 * and `BTCUSDT` meet.
 */
export function matchSignalPair(
  raw: string | undefined,
  pairs: { symbol: string; baseAsset?: string; quoteAsset?: string }[],
): string | undefined {
  if (!raw || isUnrendered(raw)) return undefined
  const wanted = tickerCandidates(raw)
  for (const p of pairs) {
    const keys = [
      compact(p.symbol),
      compact(`${p.baseAsset ?? ''}${p.quoteAsset ?? ''}`),
    ].filter(Boolean)
    if (wanted.some((w) => keys.includes(w))) return p.symbol
  }
  return undefined
}

const lastOf = (a: string[]) => a[a.length - 1] ?? ''

/** Key for the per-pair mutex before the bot is read: the compacted ticker. */
export function signalPairKey(raw: unknown): string {
  return typeof raw === 'string' && raw ? lastOf(tickerCandidates(raw)) : ''
}

/**
 * Epoch ms from `{{timenow}}` (ISO `2024-01-01T12:00:00Z`) or a numeric
 * epoch in seconds or milliseconds. undefined when it does not parse.
 */
export function parseSignalTimestamp(value: unknown): number | undefined {
  if (value === undefined || value === null || isUnrendered(value)) {
    return undefined
  }
  const n = parseSignalNumber(value)
  if (n !== undefined) {
    if (n <= 0) return undefined
    return n < 1e12 ? n * 1000 : n
  }
  const ms = Date.parse(`${value}`)
  return Number.isFinite(ms) ? ms : undefined
}

/**
 * Why a signal is too old to act on, or undefined when it is fine. The lag is
 * arrival (`receivedAt`) minus the signal's own `timestamp`.
 */
export function staleSignalReason(
  timestamp: unknown,
  maxSignalAgeSec: number | undefined,
  receivedAt: number,
): string | undefined {
  const max = maxSignalAgeSec ?? DEFAULT_MAX_SIGNAL_AGE_SEC
  if (!max || max <= 0) return undefined
  const at = parseSignalTimestamp(timestamp)
  if (at === undefined) return undefined
  const lagMs = receivedAt - at
  if (lagMs > max * 1000) {
    return `Signal reached Gainium ${Math.round(lagMs / 1000)}s after its timestamp (${new Date(at).toISOString()}); lag ${lagMs} ms is over this bot's limit of ${max}s, so it was not executed.`
  }
  return undefined
}

/** `signalAt` / `lagMs` for the log: the parsed `timestamp` and arrival lag. */
export function signalLag(
  timestamp: unknown,
  receivedAt: number,
): { signalAt?: number; lagMs?: number } {
  const at = parseSignalTimestamp(timestamp)
  return at === undefined ? {} : { signalAt: at, lagMs: receivedAt - at }
}

/** Longest raw payload kept in the log. */
export const RAW_PAYLOAD_MAX_CHARS = 4096

/** Fields the API stamps on a signal; not part of what the sender sent. */
const stampedFields = new Set(['receivedAt', 'signalId', 'replayed'])

/** What the log keeps instead of a Signal Bot secret. */
export const REDACTED = '[redacted]'

/**
 * The body as the sender sent it, JSON, capped at 4 KB (`…` when cut). The
 * Signal Bot `secret` is never kept: its value reads `[redacted]`.
 */
export function rawPayloadOf(data: unknown): string {
  let text: string
  try {
    text =
      data && typeof data === 'object' && !Array.isArray(data)
        ? JSON.stringify(
            Object.fromEntries(
              Object.entries(data as Record<string, unknown>)
                .filter(([k]) => !stampedFields.has(k))
                .map(([k, v]) =>
                  k === 'secret' && v !== undefined ? [k, REDACTED] : [k, v],
                ),
            ),
          )
        : (JSON.stringify(data) ?? String(data))
    text = text.replace(
      /("secret"\s*:\s*)"(?:[^"\\]|\\.)*"/g,
      `$1"${REDACTED}"`,
    )
  } catch {
    text = String(data)
  }
  return text.length > RAW_PAYLOAD_MAX_CHARS
    ? `${text.slice(0, RAW_PAYLOAD_MAX_CHARS - 1)}…`
    : text
}

/** `"test": true` (or the string "true"): validate and plan, trade nothing. */
export const isTestSignal = (data: unknown): boolean => {
  const t = (data as { test?: unknown } | undefined)?.test
  return t === true || t === 'true'
}

/** `{{strategy.market_position}}` → long / short / flat. */
export function parseMarketPosition(
  value: unknown,
): StrategyMarketPosition | undefined {
  if (typeof value !== 'string' || isUnrendered(value)) return undefined
  const v = value.trim().toLowerCase()
  return v === 'long' || v === 'short' || v === 'flat' ? v : undefined
}

/** The `signal_id` as text, or undefined when absent / unrendered / too long. */
export function readSignalId(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return `${value}`
  if (typeof value !== 'string' || isUnrendered(value)) return undefined
  const v = value.trim()
  return v.length > SIGNAL_ID_MAX_CHARS ? undefined : v
}

/**
 * True when the TradingView `exchange` names a different venue than the bot's.
 * Only a warning: `BINANCE` vs `binanceUsdm` is the same venue, and so is
 * `BINANCE` vs the paper account `paperBinanceUsdm`.
 */
export function exchangeMismatch(
  tvExchange: unknown,
  botExchange: string,
): boolean {
  if (typeof tvExchange !== 'string' || isUnrendered(tvExchange)) return false
  const tv = compact(tvExchange).replace(/^PAPER/, '')
  const bot = compact(botExchange).replace(/^PAPER/, '')
  if (!tv || !bot) return false
  return !(bot.startsWith(tv) || tv.startsWith(bot))
}
