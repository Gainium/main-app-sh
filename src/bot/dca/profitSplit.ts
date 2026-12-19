/**
 * Take profit in both currencies (main-app spec 575).
 *
 * A spot DCA deal closes with one order. `profitSplitBase` is the percentage of
 * the deal's NET profit that is kept in the base asset; the rest is taken in
 * the quote asset. The capital always comes back first, in the currency the
 * deal was opened from: quote for a long, base for a short.
 *
 * Pure on purpose: `getTPOrder` sizes the close with it, `closeDeal` tells the
 * coins kept on purpose from a remainder with it, and both must agree.
 */

export const PROFIT_SPLIT_MIN = 1
export const PROFIT_SPLIT_MAX = 99

type SplitSettings = {
  profitSplitBase?: string | number | null
  profitCurrency?: string | null
  strategy?: string | null
  futures?: boolean | null
  type?: string | null
  useMultiTp?: boolean | null
  multiTp?: unknown[] | null
}

/** The stored percentage, or undefined when it is unset or out of range. */
export const parseProfitSplit = (
  value: string | number | null | undefined,
): number | undefined => {
  if (value === null || value === undefined || value === '') return
  const v = +value
  return Number.isFinite(v) && v >= PROFIT_SPLIT_MIN && v <= PROFIT_SPLIT_MAX
    ? v
    : undefined
}

/**
 * The share in force for a deal with these settings. The profit currency must
 * be the one the deal was opened from (quote for a long, base for a short): it
 * stays the currency the deal's total is counted in.
 */
export const activeProfitSplit = (
  settings: SplitSettings,
): number | undefined => {
  const share = parseProfitSplit(settings.profitSplitBase)
  if (
    share === undefined ||
    settings.futures ||
    settings.type === 'terminal' ||
    (settings.useMultiTp && (settings.multiTp?.length ?? 0) > 1)
  ) {
    return
  }
  const own = settings.strategy === 'SHORT' ? 'base' : 'quote'
  return (settings.profitCurrency ?? 'quote') === own ? share : undefined
}

/**
 * Why these settings cannot be saved, or undefined. Settings without a split
 * are always fine.
 */
export const profitSplitError = (
  settings: SplitSettings,
  combo = false,
): string | undefined => {
  const raw = settings.profitSplitBase
  if (raw === null || raw === undefined || raw === '' || +raw === 0) return
  if (parseProfitSplit(raw) === undefined) {
    return `profitSplitBase must be between ${PROFIT_SPLIT_MIN} and ${PROFIT_SPLIT_MAX}`
  }
  if (combo || settings.type === 'terminal') {
    return 'Profit in both currencies is available on DCA bots only'
  }
  if (settings.futures) {
    return 'Profit in both currencies is available on spot only'
  }
  if (settings.useMultiTp && (settings.multiTp?.length ?? 0) > 1) {
    return 'Use a single take profit target to take profit in both currencies'
  }
  const own = settings.strategy === 'SHORT' ? 'base' : 'quote'
  if ((settings.profitCurrency ?? 'quote') !== own) {
    return `profitSplitBase needs profitCurrency ${own} on a ${
      settings.strategy === 'SHORT' ? 'short' : 'long'
    } bot`
  }
  return
}

/**
 * A client that does not know the split and moves the bot to the other profit
 * currency or direction asked for all of the profit there: turn the split off
 * instead of refusing its save. Changes `patch` in place.
 */
export const dropStaleProfitSplit = (
  current: SplitSettings,
  patch: SplitSettings,
) => {
  if (
    patch.profitSplitBase !== undefined ||
    parseProfitSplit(current.profitSplitBase) === undefined
  ) {
    return
  }
  const changed = (a: unknown, b: unknown) => b != null && a !== b
  if (
    changed(current.profitCurrency, patch.profitCurrency) ||
    changed(current.strategy, patch.strategy)
  ) {
    patch.profitSplitBase = '0'
  }
}

const positive = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0)

export type ProfitSplitInput = {
  long: boolean
  /** Percent of the net profit kept in base, 1-99. */
  share: number
  /** Coins the deal bought (long) or sold (short), gross. */
  entryQty: number
  avgPrice: number
  /** Parts of the deal already closed: take profits, reduce funds. */
  closes?: { qty: number; price: number }[]
  /** Price of the close being sized, or of the one that just filled. */
  price: number
  /** Worst fee rate of the pair. */
  fee: number
  /** Lot step of the base asset. */
  step: number
}

/**
 * Coins of profit to keep in base at this price, a whole number of lot steps.
 *
 * The gain is what is left in base once the capital and both fees are covered:
 * a losing close has none, and a gain below one step cannot be split. Earlier
 * partial closes count at their own price, so re-sizing a partly filled take
 * profit asks for the same coins again instead of splitting the rest twice.
 */
export const profitSplitKeep = ({
  long,
  share,
  entryQty,
  avgPrice,
  closes = [],
  price,
  fee,
  step,
}: ProfitSplitInput): number => {
  if (
    !(entryQty > 0) ||
    !(avgPrice > 0) ||
    !(price > 0) ||
    !(step > 0) ||
    !(share > 0)
  ) {
    return 0
  }
  const f = fee > 0 && fee < 1 ? fee : 0
  const closedQty = closes.reduce((a, c) => a + positive(+c.qty), 0)
  const closedValue = closes.reduce(
    (a, c) => a + positive(+c.qty) * positive(+c.price),
    0,
  )
  const cost = entryQty * avgPrice
  const gain = long
    ? // coins held, less what must still be sold to bring the cost back
      entryQty * (1 - f) -
      closedQty -
      (cost - closedValue * (1 - f)) / (price * (1 - f))
    : // coins the sale proceeds buy back, less what the deal sold
      ((cost * (1 - f) - closedValue) / price + closedQty) * (1 - f) - entryQty
  if (!(gain > 0)) return 0
  const max = Math.floor(gain / step + 1e-9)
  const steps = Math.min(Math.round((gain * share) / 100 / step), max)
  return steps > 0 ? +(steps * step).toPrecision(15) : 0
}

/**
 * The part of a bot's profit its next deals may reinvest. The share kept in the
 * other currency is not money the bot trades with. Losses are returned whole:
 * risk reduction reads the total, as it always has.
 */
export const reinvestableProfit = (
  profit: { total?: number; pureBase?: number; pureQuote?: number } | undefined,
  long: boolean,
  split: boolean,
): number => {
  const total = profit?.total ?? 0
  if (!split || !(total > 0)) return total
  const own = (long ? profit?.pureQuote : profit?.pureBase) ?? 0
  return Math.max(0, Math.min(total, own))
}
