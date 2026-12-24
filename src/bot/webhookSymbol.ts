import { normalizeDeliveryTime } from './deliveryCutoff'

/** Separator- and case-insensitive form used to compare pair names. */
export const compactSymbol = (s: string) =>
  s.replace(/[-_/]/g, '').toUpperCase()

/**
 * TradingView names a perpetual `BTCUSDT.P`, and `{{ticker}}` renders exactly
 * that into an alert. On a futures bot the suffix is dropped and `perpetual`
 * is set, so the caller does not resolve it to a dated contract. Spot symbols
 * are returned untouched: `.P` names an instrument a spot bot cannot trade.
 */
export const parseWebhookSymbol = (symbol: string, futures: boolean) => {
  const perpetual = futures && /\.P$/i.test(symbol)
  return { name: perpetual ? symbol.slice(0, -2) : symbol, perpetual }
}

/**
 * Does a parsed webhook symbol name this pair? `exact` is the documented
 * `BASE_QUOTE`; `loose` is the pair's own name or its assets, separators and
 * case ignored.
 */
export const matchWebhookPair = (
  { name, perpetual }: ReturnType<typeof parseWebhookSymbol>,
  row: {
    pair: string
    baseAsset: { name: string }
    quoteAsset: { name: string }
    deliveryTime?: unknown
  },
): 'exact' | 'loose' | undefined => {
  const wanted = compactSymbol(name)
  const [base, quote] = [row.baseAsset.name, row.quoteAsset.name]
  if (
    !wanted ||
    (perpetual && isDatedContract(row.pair, base, quote, row.deliveryTime))
  ) {
    return undefined
  }
  const [wantedBase, wantedQuote] = name.split('_')
  if (base === wantedBase && quote === wantedQuote) return 'exact'
  return wanted === compactSymbol(row.pair) ||
    wanted === compactSymbol(`${base}${quote}`)
    ? 'loose'
    : undefined
}

/**
 * Is this pair a dated contract rather than the perpetual on the same assets?
 *
 * A delivery time alone does not say so: a perpetual being delisted carries one
 * too, and its close signals must still land. A perpetual is named after its
 * assets (or `…PERP`); a dated contract never is.
 */
export const isDatedContract = (
  pair: string,
  base: string,
  quote: string,
  deliveryTime: unknown,
) =>
  normalizeDeliveryTime(deliveryTime) !== undefined &&
  compactSymbol(pair) !== compactSymbol(`${base}${quote}`) &&
  !/PERP$/i.test(pair)
