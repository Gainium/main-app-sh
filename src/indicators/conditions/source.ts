/**
 * Spec 419 — an indicator condition can read another pair or exchange.
 *
 * `sourceSymbol` / `sourceExchange` on a `SettingsIndicators` name the series
 * the condition is computed from. Unset means the pair the bot trades, on the
 * bot's exchange. This module is the one place that decides where a source is
 * allowed (§4), how an identity source is normalised away (§2 rule 2), which
 * series a subscription reads (§3) and what the validators refuse (§5). The
 * dashboard mirrors `indicatorSourceAllowed`.
 */
import {
  ExchangeEnum,
  ExchangeIntervals,
  IndicatorAction,
  IndicatorSection,
  MAEnum,
  IndicatorEnum,
} from '../../../types'
import type { DCABotSettings, SettingsIndicators } from '../../../types'
import { INDICATOR_CONDITION_KINDS } from './catalog'
import { dynamicArFlags } from '../../utils/dynamicArIndicator'
import {
  isPaper,
  mapPaperToReal,
  type PaperExchangeType,
} from '../../exchange/paper/utils'

export type DynamicArFlags = { scaleAr: boolean; tpAr: boolean; slAr: boolean }

type SourceFields = Pick<SettingsIndicators, 'sourceSymbol' | 'sourceExchange'>

/** Longest `sourceSymbol` accepted (exchange-native symbols are far shorter). */
export const SOURCE_SYMBOL_MAX_LENGTH = 50

/** Exchanges a source may name: every real (non-paper) exchange. */
export const SOURCE_EXCHANGES: ExchangeEnum[] = Object.values(
  ExchangeEnum,
).filter((e) => !isPaper(e))

/** The real exchange behind a bot's exchange (paper is mapped to real). */
export const realExchangeOf = (exchange: ExchangeEnum): ExchangeEnum =>
  isPaper(exchange) ? mapPaperToReal(exchange as PaperExchangeType) : exchange

/** The indicator names a source (either field set). */
export const hasIndicatorSource = (i: Partial<SourceFields>): boolean =>
  !!i.sourceSymbol || !!i.sourceExchange

/**
 * The indicator's value is used as a price or a distance on the traded pair:
 * risk-reward levels, and the ATR/ADR indicator behind a dynamic DCA ladder,
 * TP or SL. This is the engine's own `rrOrAr` predicate
 * (`dcaHelper.connectSettingsIndicator`), which now calls it.
 */
export const readsDynamicLevels = (
  i: Pick<SettingsIndicators, 'indicatorAction' | 'section'>,
  flags: DynamicArFlags,
): boolean =>
  i.indicatorAction === IndicatorAction.riskReward ||
  (i.indicatorAction === IndicatorAction.startDca && flags.scaleAr) ||
  (i.indicatorAction === IndicatorAction.closeDeal &&
    i.section !== IndicatorSection.sl &&
    flags.tpAr) ||
  (i.indicatorAction === IndicatorAction.closeDeal &&
    i.section === IndicatorSection.sl &&
    flags.slAr)

/**
 * Why this indicator may not read another series (spec 419 §4), or null.
 * `flags` are the bot's dynamic ATR/ADR flags (`dynamicArFlags(settings)`).
 */
export const indicatorSourceRefusal = (
  i: Pick<SettingsIndicators, 'type' | 'indicatorAction' | 'section'>,
  flags: DynamicArFlags,
): string | null => {
  // By type, not by rule: every Session is refused (Price levels included),
  // the same set as `@gainium/backtester`'s `indicatorSourceAllowed`
  // (unpnl, session, bullBear, ic). `source.spec.ts` checks the two agree.
  if (INDICATOR_CONDITION_KINDS[i.type]?.source !== 'room') {
    return `indicator "${i.type}" is not computed from candles, so it cannot read another pair`
  }
  if (i.indicatorAction === IndicatorAction.riskReward) {
    return 'a risk-reward indicator sets prices on the traded pair, so it cannot read another pair'
  }
  if (readsDynamicLevels(i, flags)) {
    return 'an ATR/ADR indicator that prices dynamic DCA, TP or SL levels sets distances on the traded pair, so it cannot read another pair'
  }
  return null
}

/**
 * Spec 419 §4: may this indicator read another pair or exchange on a bot with
 * these settings? The validators and the engine use it; the dashboard mirrors
 * it.
 */
export const indicatorSourceAllowed = (
  i: Pick<SettingsIndicators, 'type' | 'indicatorAction' | 'section'>,
  settings: Partial<DCABotSettings>,
): boolean => indicatorSourceRefusal(i, dynamicArFlags(settings)) === null

export type IndicatorSubscriptionSource = {
  /** the symbol the indicator room is computed from */
  symbol: string
  /** the exchange the indicator room is computed from */
  exchange: ExchangeEnum
  /** reads a series other than the bot's own pair and exchange */
  sourced: boolean
  /** a stored source was ignored, and why (the engine logs a warning) */
  ignored?: string
}

/**
 * Spec 419 §3: the series one subscription of this indicator reads, for the
 * traded pair `botSymbol`. Only the subscription's `data.symbol` /
 * `data.exchange` take it; every routing key stays the traded pair.
 *
 * A stored source the rules refuse is ignored (the bot's own series is read),
 * never half-applied: a `sourceExchange` without `sourceSymbol`, or a source
 * on a §4 use.
 */
export const indicatorSubscriptionSource = (
  i: Pick<
    SettingsIndicators,
    'type' | 'indicatorAction' | 'section' | 'sourceSymbol' | 'sourceExchange'
  >,
  botSymbol: string,
  botExchange: ExchangeEnum,
  flags: DynamicArFlags,
): IndicatorSubscriptionSource => {
  const own = { symbol: botSymbol, exchange: botExchange, sourced: false }
  if (!hasIndicatorSource(i)) {
    return own
  }
  if (!i.sourceSymbol) {
    return { ...own, ignored: 'sourceExchange is set without sourceSymbol' }
  }
  if (
    i.sourceExchange &&
    !Object.values(ExchangeEnum).includes(i.sourceExchange)
  ) {
    return { ...own, ignored: `unknown source exchange ${i.sourceExchange}` }
  }
  const refusal = indicatorSourceRefusal(i, flags)
  if (refusal) {
    return { ...own, ignored: refusal }
  }
  const exchange = i.sourceExchange ?? botExchange
  const symbol = i.sourceSymbol
  return {
    symbol,
    exchange,
    sourced:
      symbol !== botSymbol ||
      realExchangeOf(exchange) !== realExchangeOf(botExchange),
  }
}

/**
 * Spec 419 §2: tidy one indicator's source for storage. Blank / null fields
 * are removed; a `sourceExchange` equal to the bot's (real) exchange is
 * removed; a source equal to a single-pair bot's own pair on its own exchange
 * is removed entirely, so the identity case has one representation. A
 * multi-pair bot keeps a source equal to one of its pairs: the other pairs
 * read it too (rule 3). Returns the same object when nothing changes.
 */
export const normalizeIndicatorSource = <T extends Partial<SettingsIndicators>>(
  i: T,
  botExchange: ExchangeEnum | undefined,
  botPairs: string[] | undefined,
): T => {
  const hasKey = (k: keyof SourceFields) =>
    Object.prototype.hasOwnProperty.call(i, k)
  if (!hasKey('sourceSymbol') && !hasKey('sourceExchange')) {
    return i
  }
  const out = { ...i }
  const symbol =
    typeof out.sourceSymbol === 'string' ? out.sourceSymbol.trim() : ''
  if (symbol) {
    out.sourceSymbol = symbol
  } else {
    delete out.sourceSymbol
  }
  if (!out.sourceExchange) {
    delete out.sourceExchange
  } else if (
    botExchange &&
    out.sourceExchange === realExchangeOf(botExchange)
  ) {
    delete out.sourceExchange
  }
  if (
    out.sourceSymbol &&
    !out.sourceExchange &&
    botPairs?.length === 1 &&
    botPairs[0] === out.sourceSymbol
  ) {
    delete out.sourceSymbol
  }
  return out
}

/** `normalizeIndicatorSource` over a settings object's indicators. */
export const normalizeIndicatorSources = <
  T extends Partial<Pick<DCABotSettings, 'indicators' | 'pair'>>,
>(
  settings: T,
  botExchange: ExchangeEnum | undefined,
  botPairs: string[] | undefined = settings.pair,
): T => {
  if (!settings.indicators?.some((i) => i && typeof i === 'object')) {
    return settings
  }
  return {
    ...settings,
    indicators: settings.indicators.map((i) =>
      i && typeof i === 'object'
        ? normalizeIndicatorSource(i, botExchange, botPairs)
        : i,
    ),
  }
}

/** Every interval an indicator subscribes (its own, the MA / XO child's). */
const subscribedIntervals = (i: SettingsIndicators): ExchangeIntervals[] => {
  const out = [i.indicatorInterval]
  if (
    i.type === IndicatorEnum.ma &&
    i.maCrossingValue &&
    i.maCrossingValue !== MAEnum.price &&
    i.maCrossingInterval
  ) {
    out.push(i.maCrossingInterval)
  }
  if (i.type === IndicatorEnum.xo && i.xOscillator2Interval) {
    out.push(i.xOscillator2Interval)
  }
  return [...new Set(out.filter(Boolean))]
}

/**
 * Spec 419 §5: the source errors of a settings object, as `[field, message]`
 * pairs. `intervalSupported(intervals, exchange)` returns the supported subset
 * (`filterIndicatorIntervalsByExchange`); it is injected so this module stays
 * free of the indicator service's imports.
 */
export const indicatorSourceErrors = (
  settings: Partial<DCABotSettings>,
  intervalSupported?: (
    intervals: ExchangeIntervals[],
    exchange: ExchangeEnum,
  ) => ExchangeIntervals[],
): [string, string][] => {
  const errors: [string, string][] = []
  const flags = dynamicArFlags(settings)
  for (const i of settings.indicators ?? []) {
    if (!i || typeof i !== 'object' || !hasIndicatorSource(i)) continue
    const at = `indicator ${i.uuid ?? ''}`.trim()
    if (i.sourceSymbol !== undefined && i.sourceSymbol !== null) {
      if (
        typeof i.sourceSymbol !== 'string' ||
        !i.sourceSymbol.trim() ||
        i.sourceSymbol.length > SOURCE_SYMBOL_MAX_LENGTH ||
        /\s/.test(i.sourceSymbol)
      ) {
        errors.push([
          'indicators',
          `${at}: sourceSymbol must be an exchange symbol (no spaces, at most ${SOURCE_SYMBOL_MAX_LENGTH} characters)`,
        ])
        continue
      }
    }
    if (i.sourceExchange && !i.sourceSymbol) {
      errors.push([
        'indicators',
        `${at}: sourceExchange needs sourceSymbol (the pair, in that exchange's own symbol)`,
      ])
      continue
    }
    if (i.sourceExchange && !SOURCE_EXCHANGES.includes(i.sourceExchange)) {
      errors.push([
        'indicators',
        `${at}: sourceExchange must be a real (non-paper) exchange`,
      ])
      continue
    }
    const refusal = indicatorSourceRefusal(i, flags)
    if (refusal) {
      errors.push(['indicators', `${at}: ${refusal}`])
      continue
    }
    if (i.sourceExchange && intervalSupported) {
      const wanted = subscribedIntervals(i)
      const ok = intervalSupported(wanted, i.sourceExchange)
      const missing = wanted.filter((w) => !ok.includes(w))
      if (missing.length) {
        errors.push([
          'indicators',
          `${at}: interval ${missing.join(', ')} is not supported by ${i.sourceExchange}`,
        ])
      }
    }
  }
  return errors
}

/**
 * The save path of every bot write (create, change, clone, import — GraphQL,
 * internal API and `/api/v2` all meet in `bot/index.ts`): normalise the
 * sources for storage, then refuse what §4 / §5 refuse. `reason` is null when
 * the settings may be stored.
 */
export const prepareIndicatorSources = <T extends Partial<DCABotSettings>>(
  settings: T,
  botExchange: ExchangeEnum | undefined,
  intervalSupported?: (
    intervals: ExchangeIntervals[],
    exchange: ExchangeEnum,
  ) => ExchangeIntervals[],
): { settings: T; reason: string | null } => {
  const normalized = normalizeIndicatorSources(settings, botExchange)
  const errors = indicatorSourceErrors(normalized, intervalSupported)
  return {
    settings: normalized,
    reason: errors.length
      ? `Indicator data source: ${errors.map(([, m]) => m).join('; ')}`
      : null,
  }
}

export type IndicatorSourceSeries = {
  symbol: string
  exchange: ExchangeEnum
  interval: ExchangeIntervals
}

/**
 * Spec 419 §6: the distinct source series a bot's indicators read, one per
 * (source symbol, real source exchange, interval). Indicators without an
 * effective source (none set, refused, identity on a single-pair bot) read
 * the bot's own candles and are not listed. A series is shared by every pair
 * of a multi-pair bot (§2 rule 3), so it is listed once.
 */
export const distinctSourceSeries = (
  settings: Partial<DCABotSettings>,
  botExchange: ExchangeEnum,
): IndicatorSourceSeries[] => {
  const flags = dynamicArFlags(settings)
  const pairs = settings.pair ?? []
  const out = new Map<string, IndicatorSourceSeries>()
  for (const raw of settings.indicators ?? []) {
    if (!raw || typeof raw !== 'object' || !hasIndicatorSource(raw)) continue
    const i = normalizeIndicatorSource(raw, botExchange, pairs)
    const src = indicatorSubscriptionSource(i, '', botExchange, flags)
    if (src.ignored || !src.sourced || !src.symbol) continue
    // a source equal to one of the bot's own pairs on its own exchange is
    // that pair's series for that pair, but a separate series for the others
    const exchange = realExchangeOf(src.exchange)
    for (const interval of subscribedIntervals(i)) {
      out.set(`${exchange}|${src.symbol}|${interval}`, {
        symbol: src.symbol,
        exchange,
        interval,
      })
    }
  }
  return [...out.values()]
}
