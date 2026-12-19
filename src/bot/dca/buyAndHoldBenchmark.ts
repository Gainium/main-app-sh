import type { BotStats } from '../../../types'

/**
 * Buy & hold benchmark arithmetic, separated from the I/O that feeds it.
 *
 * The benchmark answers "what if I had just held the start asset instead of
 * trading?", against a reference pair that is pinned once when the bot's stats
 * are first seeded and never revisited. That pin outlives everything that can
 * take the pair away from the bot — a delisting prunes it out of
 * `settings.pair`, but the reference keeps pointing at it.
 *
 * `MainBot#getLatestPrice` is documented to return **0 when the exchange call
 * fails**. Both benchmark call sites used to feed that 0 straight into the
 * arithmetic, which is how bot 6926c265aeee0f2e5dac9aa4 came to report a Buy &
 * Hold of `-114330.7353` / `-100.05 %` — exactly `-startBalance.asset`, the
 * signature of a zero rate — with a chart benchmark line flat at zero, while
 * every stats tick asked Bybit for a price for the delisted `XIONUSDT` and
 * logged the rejection against the bot (spec 006, community #637).
 *
 * A failed lookup is not a price. These functions make that distinction the
 * caller's first decision instead of something the arithmetic silently absorbs.
 */

/**
 * Whether a price can serve as a benchmark rate.
 *
 * Positive, finite and real. `> 0` rather than `>= 0` on purpose: an asset that
 * genuinely collapsed still quotes a tiny positive price, and that reading is
 * true and belongs on the bot — only a *failed* lookup yields exactly 0.
 */
export function isBenchmarkRate(rate: unknown): rate is number {
  return typeof rate === 'number' && Number.isFinite(rate) && rate > 0
}

export type BuyAndHoldOutcome = {
  /** USD value of the held reference asset now. */
  valueUsd: number
  /** Benchmark P&L in USD. */
  result: number
  /** Benchmark P&L as a fraction of the USD start balance. */
  perc: number
}

/**
 * The start balance in the reference pair's quote asset.
 *
 * `startBalance.asset` is in the bot's profit asset: coins when it takes profit
 * in base (and on coin-margined futures), quote otherwise.
 */
const startBalanceQuote = (
  startBalanceAsset: number,
  startPrice: number,
  profitBase: boolean,
): number => startBalanceAsset * (profitBase ? startPrice : 1)

/**
 * The benchmark, or `null` when it cannot be computed.
 *
 * Everything is worked out in quote and converted with the quote's USD rate.
 * Multiplying an amount of coins by the price ratio AND by the coin's USD rate
 * counts the price move twice. The backtester does the same.
 *
 * `null` means "no answer" — the caller must keep whatever it already had.
 * Writing a value derived from a missing price is what produced the −100 %
 * readings this module exists to prevent.
 */
export function buyAndHoldOutcome(args: {
  startBalanceAsset: number
  startBalanceUsd: number
  startPrice: number
  rate: number
  quoteUsdRate: number
  profitBase: boolean
}): BuyAndHoldOutcome | null {
  const { startBalanceAsset, startBalanceUsd, startPrice, rate, quoteUsdRate } =
    args
  // `startPrice` goes through the same gate as `rate`: a reference pinned at 0
  // by an earlier priceless deal makes `startBalanceAsset / startPrice`
  // Infinity, and Infinity times a zero rate is the NaN that used to block
  // every later stats write.
  if (
    !isBenchmarkRate(rate) ||
    !isBenchmarkRate(startPrice) ||
    !isBenchmarkRate(quoteUsdRate)
  ) {
    return null
  }
  if (!Number.isFinite(startBalanceUsd) || startBalanceUsd === 0) {
    return null
  }
  if (!Number.isFinite(startBalanceAsset)) {
    return null
  }
  const start = startBalanceQuote(
    startBalanceAsset,
    startPrice,
    args.profitBase,
  )
  const now = (start / startPrice) * rate
  const result = (now - start) * quoteUsdRate
  return {
    valueUsd: now * quoteUsdRate,
    result,
    perc: result / startBalanceUsd,
  }
}

const DAY = 24 * 60 * 60 * 1000

/**
 * Correct, once, the benchmark points of a series written before the price move
 * stopped being counted twice for profit in base. Returns the series.
 *
 * Such a point holds `start × (price / startPrice)²` in USD, so the right value
 * is `√(point × start)`: exact on a USD quote, and off only by the quote's own
 * drift on others. Points at the start balance stay where they are.
 *
 * The point of day D is written at the midnight that ends it. `switchedAt` is
 * when the profit currency last changed and `profitBaseBefore` what it was.
 */
export function correctBenchmarkSeries(
  chart: BotStats['chart'],
  args: {
    startBalanceAsset: number
    startPrice: number
    quoteUsdRate: number
    profitBase: boolean
    profitBaseBefore: boolean
    switchedAt: number
  },
): BotStats['chart'] {
  const { profitBase, profitBaseBefore, switchedAt } = args
  const startUsd =
    startBalanceQuote(args.startBalanceAsset, args.startPrice, profitBase) *
    args.quoteUsdRate
  return chart.map((point) => {
    const wasBase =
      point.time + DAY <= switchedAt ? profitBaseBefore : profitBase
    const value = Math.sqrt(point.buyAndHold * startUsd)
    return wasBase && Number.isFinite(value)
      ? {
          time: point.time,
          equity: point.equity,
          realizedProfit: point.realizedProfit,
          buyAndHold: value,
        }
      : point
  })
}

/**
 * The benchmark value to write on a chart point when there is no rate to
 * compute one from: today's point, else the previous one, else the start
 * balance. Same self-healing carry-forward the neighbouring `realizedProfit`
 * line applies, so a non-finite value already on the chart cannot propagate.
 */
export function carryForwardBenchmark(
  today: number | undefined,
  previous: number | undefined,
  startBalanceUsd: number,
): number {
  return [today, previous, startBalanceUsd].find((v) => Number.isFinite(v)) ?? 0
}
