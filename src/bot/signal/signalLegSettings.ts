/**
 * Spec 347 — the two DCA legs of a Signal Bot, built from one settings block.
 *
 * The user edits one form; the server mirrors it into a long and a short leg
 * and forces everything a Signal Bot must not have (DCA orders,
 * indicators, timers, cooldowns, several deals per pair). Pure.
 */
import {
  BotMarginTypeEnum,
  CloseConditionEnum,
  DCATypeEnum,
  OrderSizeTypeEnum,
  OrderTypeEnum,
  StartConditionEnum,
  StrategyEnum,
  type BotVars,
  type CreateDCABotInput,
  type Currency,
  type ExchangeEnum,
  type OrderExecution,
  type SignalBotSettings,
} from '../../../types'
import {
  validateOrderExecution,
  type ExecutionStage,
} from '../dca/orderExecution'
import { DEFAULT_MAX_SIGNAL_AGE_SEC } from './signalPayload'

/** The Signal Bot form (GraphQL `signalBotSettingsInput`). */
export type SignalBotLegInput = {
  baseOrderSize: string
  orderSizeType?: OrderSizeTypeEnum
  startOrderType?: OrderTypeEnum
  maxNumberOfOpenDeals?: string
  useTp?: boolean
  tpPerc?: string
  useSl?: boolean
  /** Stop loss %, below the entry for a long. Sign is ignored. */
  slPerc?: string
  futures?: boolean
  coinm?: boolean
  leverage?: number
  marginType?: BotMarginTypeEnum
  profitCurrency?: Currency
  /** Spec 242: how the entry is executed. Overrides `startOrderType`. */
  entryExecution?: OrderExecution | null
  /** Spec 242: how the bot's own take profit closes the deal. */
  tpExecution?: OrderExecution | null
  /** Spec 242: how the bot's own stop loss closes the deal. */
  slExecution?: OrderExecution | null
}

/**
 * An execution from GraphQL with its unset (null) fields dropped, so the
 * stored object holds only what the mode uses. null / undefined pass through.
 */
export function cleanExecution(value: unknown): OrderExecution | null | undefined {
  if (value === undefined || value === null) return value as null | undefined
  if (typeof value !== 'object' || Array.isArray(value)) {
    return value as OrderExecution
  }
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v !== null && v !== undefined && k !== '__typename') out[k] = v
  }
  return out as unknown as OrderExecution
}

/**
 * Modes a Signal Bot stage accepts. The entry and the signal close start on
 * a signal (nothing rests beforehand): every mode. The bot's take profit is
 * a price level (no chase: a resting limit already gets that price); a stop
 * loss never rests (no limit). Mirrors the dashboard's execution block.
 */
const SIGNAL_STAGE_MODES: Record<
  'entry' | 'tp' | 'sl' | 'close',
  OrderExecution['mode'][]
> = {
  entry: ['market', 'limit', 'chase', 'split'],
  tp: ['market', 'limit', 'split'],
  sl: ['market', 'chase', 'split'],
  close: ['market', 'limit', 'chase', 'split'],
}

const STAGE_NAMES = {
  entry: 'Entry execution',
  tp: 'Take profit execution',
  sl: 'Stop loss execution',
  close: 'Signal close execution',
} as const

/** Why a Signal Bot stage's execution cannot be saved, or undefined. */
export function signalExecutionError(
  stage: 'entry' | 'tp' | 'sl' | 'close',
  value: unknown,
): string | undefined {
  const clean = cleanExecution(value)
  if (clean === undefined || clean === null) return undefined
  // Spec 408 §11: no trailing on Signal Bots, in any stage.
  if (
    typeof clean === 'object' &&
    ['trail', 'trailPerc', 'trailExpireMin', 'trailOnExpire'].some(
      (k) =>
        k in clean &&
        !(k === "trail" && (clean as unknown as Record<string, unknown>)[k] === false),
    )
  ) {
    return `${STAGE_NAMES[stage]}: Signal Bots follow their strategy's entries; trailing is not available`
  }
  const error = validateOrderExecution(clean, stage as ExecutionStage)
  if (error) return `${STAGE_NAMES[stage]}: ${error}`
  if (!SIGNAL_STAGE_MODES[stage].includes(clean.mode)) {
    return `${STAGE_NAMES[stage]}: ${clean.mode} is not available (use ${SIGNAL_STAGE_MODES[stage].join(', ')})`
  }
  return undefined
}

/** GraphQL `signalBotInput`. */
export type SignalBotInput = {
  name: string
  exchange: ExchangeEnum
  exchangeUUID: string
  /**
   * The pairs the legs hold. Pairs come from the signal (added on first use),
   * so a new bot starts with none; the server keeps a saved bot's pairs.
   */
  pair?: string[]
  baseAsset?: string[]
  quoteAsset?: string[]
  vars?: BotVars | null
  settings: SignalBotLegInput
  signalSettings?: Partial<SignalBotSettings> | null
}

/** Why a Signal Bot form cannot be saved, or undefined. */
export function signalBotInputError(
  input: SignalBotInput,
  opts: {
    /**
     * The quote currency must be given (one asset). Off only for saving a bot
     * created before the quote was a form field and still without one.
     */
    requireQuote?: boolean
  } = {},
): string | undefined {
  if (!input?.name?.trim()) return 'Name is required'
  const quoteError = signalQuoteError(
    input.signalSettings?.quoteFilter,
    opts.requireQuote ?? true,
  )
  if (quoteError) return quoteError
  const s = input.settings
  if (!s || !(+s.baseOrderSize > 0)) {
    return 'Order size must be a positive number'
  }
  if (s.useTp && !(+(s.tpPerc ?? '') > 0)) {
    return 'Take profit must be a positive percent'
  }
  if (s.useSl && !(Math.abs(+(s.slPerc ?? '')) > 0)) {
    return 'Stop loss must be a non-zero percent'
  }
  const age = input.signalSettings?.maxSignalAgeSec
  if (
    age !== undefined &&
    age !== null &&
    !(Number.isFinite(age) && age >= 0)
  ) {
    return 'Max signal age must be 0 or more seconds'
  }
  const maxError = maxOpenDealsError(s.maxNumberOfOpenDeals)
  if (maxError) return maxError
  const executionError =
    signalExecutionError('entry', s.entryExecution) ??
    signalExecutionError('tp', s.tpExecution) ??
    signalExecutionError('sl', s.slExecution) ??
    signalExecutionError('close', input.signalSettings?.closeExecution)
  if (executionError) return executionError
  for (const k of ['quoteFilter', 'allowPairs', 'blockPairs'] as const) {
    const v = input.signalSettings?.[k]
    if (v !== undefined && v !== null && !Array.isArray(v)) {
      return `${k} must be a list`
    }
  }
  return undefined
}

/**
 * A Signal Bot trades one quote currency (its order size and profit are in
 * it): the quote filter is that one asset. Several assets are refused; none
 * is refused unless allowed (a bot saved before it was asked for).
 */
export function signalQuoteError(
  quoteFilter: unknown,
  required: boolean,
): string | undefined {
  if (quoteFilter !== undefined && quoteFilter !== null && !Array.isArray(quoteFilter)) {
    return 'quoteFilter must be a list'
  }
  const list = ((quoteFilter as unknown[] | null | undefined) ?? [])
    .map((q) => `${q ?? ''}`.trim())
    .filter(Boolean)
  if (new Set(list.map((q) => q.toUpperCase())).size > 1) {
    return 'A Signal Bot trades one quote currency: pick one'
  }
  if (required && !list.length) {
    return 'Pick the quote currency the bot trades in'
  }
  return undefined
}

/** Default Max open deals of a new Signal Bot. */
export const DEFAULT_SIGNAL_MAX_OPEN_DEALS = 1

/** The highest Max open deals a Signal Bot takes (the bot form's limit). */
export const MAX_SIGNAL_OPEN_DEALS = 200

/**
 * The paths of a Signal Bot's settings that a global variable can drive, as
 * in the bot form: the legs resolve them like any DCA bot, the container
 * reads the two it acts on itself (max open deals, entry size).
 */
export const SIGNAL_BINDABLE_PATHS = [
  'name',
  'maxNumberOfOpenDeals',
  'baseOrderSize',
  'tpPerc',
  'slPerc',
] as const

/** The variable a settings path is bound to, if any. */
export function boundVariableId(
  vars: BotVars | null | undefined,
  path: string,
): string | undefined {
  return vars?.paths?.find((p) => p?.path === path)?.variable || undefined
}

/**
 * The value the container acts on for a path: the bound variable's value
 * when it reads as a number of the right kind, else the stored one (as
 * `replaceInputVars` does on the legs).
 */
export function resolveBoundNumber(
  stored: string | number | undefined | null,
  variableValue: string | number | undefined | null,
  opts: { integer?: boolean; min?: number; max?: number } = {},
): string | undefined {
  const v = variableValue
  if (v !== undefined && v !== null && `${v}`.trim() !== '') {
    const n = +v
    if (
      Number.isFinite(n) &&
      (!opts.integer || Number.isInteger(n)) &&
      (opts.min === undefined || n >= opts.min) &&
      (opts.max === undefined || n <= opts.max)
    ) {
      return `${n}`
    }
  }
  return stored === undefined || stored === null ? undefined : `${stored}`
}

/**
 * Max open deals is the bot's hard limit (both sides together): a whole
 * number of 1 or more. Absent (undefined / null) = the default, 1. An empty
 * field is an error, not "the number of pairs" (it used to store that).
 */
export function maxOpenDealsError(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  const text = `${value}`.trim()
  if (!/^\d+$/.test(text) || !(+text >= 1)) {
    return 'Max open deals must be a whole number of 1 or more'
  }
  if (+text > MAX_SIGNAL_OPEN_DEALS) {
    return `Max open deals can be at most ${MAX_SIGNAL_OPEN_DEALS}`
  }
  return undefined
}

/** The stored Max open deals: the input, or 1 when absent. */
export function resolveMaxOpenDeals(value: unknown): string {
  return value === undefined || value === null
    ? `${DEFAULT_SIGNAL_MAX_OPEN_DEALS}`
    : `${Math.floor(+`${value}`.trim())}`
}

const cleanList = (v: unknown): string[] =>
  Array.isArray(v)
    ? [
        ...new Set(
          v.map((x) => `${x ?? ''}`.trim()).filter((x) => x && x.length <= 40),
        ),
      ].slice(0, 500)
    : []

/** The container's behaviour settings, defaults filled in. */
export function resolveSignalSettings(
  input: Partial<SignalBotSettings> | null | undefined,
  futures: boolean,
  current?: Partial<SignalBotSettings>,
): SignalBotSettings {
  const pick = <K extends keyof SignalBotSettings>(
    k: K,
    fallback: SignalBotSettings[K],
  ): SignalBotSettings[K] => {
    const v = input?.[k] ?? current?.[k]
    return (
      v === undefined || v === null ? fallback : v
    ) as SignalBotSettings[K]
  }
  return {
    allowShort: !!pick('allowShort', futures),
    openOnReconcile: !!pick('openOnReconcile', false),
    reverseOnOpposite: !!pick('reverseOnOpposite', true),
    maxSignalAgeSec: Math.max(
      0,
      Math.floor(+pick('maxSignalAgeSec', DEFAULT_MAX_SIGNAL_AGE_SEC)) || 0,
    ),
    sizeFromSignal: !!pick('sizeFromSignal', false),
    // Every bot created or saved since 2026-12-02 takes its pairs from the
    // signal; the filters replace the old pair list.
    pairsFromSignal: true,
    quoteFilter: cleanList(pick('quoteFilter', [])).map((q) => q.toUpperCase()),
    allowPairs: cleanList(pick('allowPairs', [])),
    blockPairs: cleanList(pick('blockPairs', [])),
    // Absent = market (what every signal close did before it was settable).
    closeExecution: cleanExecution(pick('closeExecution', null)) ?? null,
  }
}

/**
 * The bindings mirrored into both legs: the bindable paths only, the list
 * rebuilt from them. Null when nothing is bound.
 */
export function signalVars(vars: BotVars | null | undefined): BotVars | null {
  const allowed = new Set<string>(SIGNAL_BINDABLE_PATHS)
  const paths = (vars?.paths ?? [])
    .filter((p) => p?.path && p?.variable && allowed.has(p.path))
    .map((p) => ({ path: p.path, variable: p.variable }))
  if (!paths.length) return null
  return { list: [...new Set(paths.map((p) => p.variable))], paths }
}

/**
 * The legacy entry fields that stand for an entry execution, so the engine's
 * order-type and re-pricing reads agree with it (as the bot form writes them).
 */
export function legacyEntryFields(e: OrderExecution) {
  const isMarket =
    e.mode === 'market' || (e.mode === 'split' && e.sliceMode === 'market')
  const timeout = e.mode === 'market' ? 0 : (e.timeoutSec ?? 0)
  return {
    startOrderType: isMarket ? OrderTypeEnum.market : OrderTypeEnum.limit,
    notUseLimitReposition: e.mode === 'limit',
    useLimitTimeout: timeout > 0,
    limitTimeout: timeout > 0 ? `${timeout}` : '0',
  }
}

/** One leg's full DCA settings: the form, mirrored, plus the forced ones. */
export function buildSignalLegSettings(
  input: SignalBotInput,
  strategy: StrategyEnum,
): CreateDCABotInput {
  const s = input.settings
  const pairs = (input.pair ?? []).filter(Boolean)
  const useTp = !!s.useTp && +(s.tpPerc ?? '') > 0
  const useSl = !!s.useSl && Math.abs(+(s.slPerc ?? '')) > 0
  const futures = !!s.futures
  const entryExecution = cleanExecution(s.entryExecution)
  const tpExecution = cleanExecution(s.tpExecution)
  const slExecution = cleanExecution(s.slExecution)
  return {
    name: input.name.trim(),
    pair: pairs,
    exchange: input.exchange,
    exchangeUUID: input.exchangeUUID,
    ...(input.baseAsset ? { baseAsset: input.baseAsset } : {}),
    ...(input.quoteAsset ? { quoteAsset: input.quoteAsset } : {}),
    vars: signalVars(input.vars),
    type: DCATypeEnum.signal,
    strategy,
    profitCurrency: s.profitCurrency ?? 'quote',
    orderFixedIn: 'quote',
    // Entry.
    baseOrderSize: `${s.baseOrderSize}`,
    orderSizeType: s.orderSizeType ?? OrderSizeTypeEnum.quote,
    startOrderType: s.startOrderType ?? OrderTypeEnum.market,
    // Spec 242 execution blocks, with the legacy fields that stand for them.
    ...(entryExecution
      ? { entryExecution, ...legacyEntryFields(entryExecution) }
      : {}),
    ...(tpExecution
      ? {
          tpExecution,
          // A percentage take profit: market, else a resting limit.
          closeOrderType:
            tpExecution.mode === 'market'
              ? OrderTypeEnum.market
              : OrderTypeEnum.limit,
        }
      : {}),
    ...(slExecution ? { slExecution } : {}),
    startCondition: StartConditionEnum.tradingviewSignals,
    maxNumberOfOpenDeals: resolveMaxOpenDeals(s.maxNumberOfOpenDeals),
    // The engine enforces max deals per pair only with useMulti on.
    useMulti: true,
    maxDealsPerPair: '1',
    // Exits: optional engine TP / SL; otherwise signals close.
    useTp,
    tpPerc: useTp ? `${Math.abs(+(s.tpPerc ?? 0))}` : '1',
    useSl,
    slPerc: useSl ? `${-Math.abs(+(s.slPerc ?? 0))}` : '-1',
    dealCloseCondition: useTp
      ? CloseConditionEnum.tp
      : CloseConditionEnum.webhook,
    dealCloseConditionSL: CloseConditionEnum.tp,
    // No DCA orders (out of scope v1): the ladder fields are inert.
    useDca: false,
    orderSize: `${s.baseOrderSize}`,
    step: '1',
    ordersCount: 1,
    activeOrdersCount: 1,
    volumeScale: '1',
    stepScale: '1',
    useSmartOrders: false,
    // No indicators, timers or cooldowns.
    indicators: [],
    indicatorGroups: [],
    hodlDay: '7',
    hodlAt: '15:00',
    hodlNextBuy: 0,
    cooldownAfterDealStart: false,
    cooldownAfterDealStop: false,
    useCooldown: false,
    useCloseAfterX: false,
    closeByTimer: false,
    useBotController: false,
    useVolumeFilter: false,
    useRelativeVolumeFilter: false,
    useStaticPriceFilter: false,
    useDynamicPriceFilter: false,
    useRiskReward: false,
    moveSL: false,
    trailingSl: false,
    trailingTp: false,
    useMultiTp: false,
    useMultiSl: false,
    // Futures.
    futures,
    ...(futures
      ? {
          coinm: !!s.coinm,
          leverage: s.leverage && s.leverage > 0 ? s.leverage : 1,
          marginType: s.marginType ?? BotMarginTypeEnum.isolated,
        }
      : {}),
  }
}
