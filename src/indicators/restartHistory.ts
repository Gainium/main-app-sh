import { IndicatorEnum, MAEnum, type IndicatorConfig } from '../../types'

/**
 * How many candles a live indicator replays when it is (re)built, e.g. after a
 * worker restart.
 *
 * `getWarmupCandles` says when an indicator first produces a value. For a
 * recursive average (EMA and its family) that first value is not yet the value
 * a continuous series would have: the seed decays by (1 - alpha) per bar, so a
 * rebuilt long EMA sits slightly off the backtest's for hours and a tight
 * condition band can fire live where the backtest does not. Replaying
 * `RECURSIVE_SETTLE_MULT` × the average's EMA-equivalent length lets the seed
 * decay to ~e^-14 (< 1e-6) of its starting error.
 *
 * A trend filter compares the value with itself `trendFilterLookback` bars back,
 * so that older value needs the same settled history: the lookback is added on
 * top, the way the backtester's indicator loader adds it.
 */
export const RECURSIVE_SETTLE_MULT = 7
export const MIN_RESTART_HISTORY = 500

const num = (v: unknown): number => {
  const n = Math.floor(+(v ?? 0))
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** EMA-equivalent length of a recursive average; 0 for a windowed one. */
export const recursiveLength = (type: MAEnum | undefined, length: unknown) => {
  const n = num(length)
  switch (type) {
    case MAEnum.ema:
    case MAEnum.dema:
    case MAEnum.tema:
      return n
    // alpha = 1/n, the same as an EMA of length 2n - 1
    case MAEnum.rma:
    case MAEnum.mcginley:
      return n > 0 ? 2 * n - 1 : 0
    default:
      return 0
  }
}

const trendLookback = (config: IndicatorConfig): number =>
  'trendFilter' in config && config.trendFilter
    ? num(config.trendFilterLookback)
    : 0

/**
 * Warm-up the backtester loads for the same config (its indicator loader,
 * minus its fixed 4-candle margin). Older @gainium/indicators builds leave the
 * MAR trend-filter lookback out of `getWarmupCandles`; this never returns less
 * than the backtester's count, whichever library build is installed.
 */
export function effectiveWarmup(
  config: IndicatorConfig,
  libraryWarmup: number,
): number {
  if (config.type === IndicatorEnum.mar) {
    const pct = config.percentile ? num(config.percentileLookback) : 0
    return Math.max(
      libraryWarmup,
      Math.max(num(config.mar1length), num(config.mar2length)) +
        pct +
        trendLookback(config),
    )
  }
  return libraryWarmup
}

/** Longest EMA-equivalent length among the recursive averages in a config. */
export function longestRecursiveLength(config: IndicatorConfig): number {
  if (config.type === IndicatorEnum.mar) {
    return Math.max(
      recursiveLength(config.mar1type, config.mar1length),
      recursiveLength(config.mar2type, config.mar2length),
    )
  }
  if (config.type === IndicatorEnum.ma) {
    return recursiveLength(config.maType, config.interval)
  }
  return 0
}

/** Candles to request when an indicator is (re)built. */
export function getRestartHistoryCandles(
  config: IndicatorConfig,
  libraryWarmup: number,
): number {
  const warm = effectiveWarmup(config, libraryWarmup)
  const recursive = longestRecursiveLength(config)
  return Math.max(
    Math.ceil(warm * 2),
    recursive > 0
      ? RECURSIVE_SETTLE_MULT * recursive + trendLookback(config)
      : 0,
    MIN_RESTART_HISTORY,
  )
}
