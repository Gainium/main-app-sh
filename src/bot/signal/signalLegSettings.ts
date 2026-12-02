/**
 * Spec 347 — the two DCA legs of a Signal Bot, built from one settings block.
 *
 * The user edits one form; the server mirrors it into a long and a short leg
 * and forces everything a Signal Bot must not have (safety orders,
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
  type SignalBotSettings,
} from '../../../types'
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
}

/** GraphQL `signalBotInput`. */
export type SignalBotInput = {
  name: string
  exchange: ExchangeEnum
  exchangeUUID: string
  pair: string[]
  baseAsset?: string[]
  quoteAsset?: string[]
  vars?: BotVars | null
  settings: SignalBotLegInput
  signalSettings?: Partial<SignalBotSettings> | null
}

/** Why a Signal Bot form cannot be saved, or undefined. */
export function signalBotInputError(input: SignalBotInput): string | undefined {
  if (!input?.name?.trim()) return 'Name is required'
  const pairs = [input.pair].flat().filter(Boolean)
  if (!pairs.length) return 'Choose at least one pair'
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
  if (
    s.maxNumberOfOpenDeals !== undefined &&
    s.maxNumberOfOpenDeals !== '' &&
    !(+s.maxNumberOfOpenDeals >= 0)
  ) {
    return 'Max open deals must be a number'
  }
  return undefined
}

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
  }
}

/** One leg's full DCA settings: the form, mirrored, plus the forced ones. */
export function buildSignalLegSettings(
  input: SignalBotInput,
  strategy: StrategyEnum,
): CreateDCABotInput {
  const s = input.settings
  const pairs = [input.pair].flat().filter(Boolean)
  const useTp = !!s.useTp && +(s.tpPerc ?? '') > 0
  const useSl = !!s.useSl && Math.abs(+(s.slPerc ?? '')) > 0
  const futures = !!s.futures
  return {
    name: input.name.trim(),
    pair: pairs,
    exchange: input.exchange,
    exchangeUUID: input.exchangeUUID,
    ...(input.baseAsset ? { baseAsset: input.baseAsset } : {}),
    ...(input.quoteAsset ? { quoteAsset: input.quoteAsset } : {}),
    vars: input.vars ?? null,
    type: DCATypeEnum.signal,
    strategy,
    profitCurrency: s.profitCurrency ?? 'quote',
    orderFixedIn: 'quote',
    // Entry.
    baseOrderSize: `${s.baseOrderSize}`,
    orderSizeType: s.orderSizeType ?? OrderSizeTypeEnum.quote,
    startOrderType: s.startOrderType ?? OrderTypeEnum.market,
    startCondition: StartConditionEnum.tradingviewSignals,
    maxNumberOfOpenDeals:
      s.maxNumberOfOpenDeals !== undefined && s.maxNumberOfOpenDeals !== ''
        ? `${s.maxNumberOfOpenDeals}`
        : `${pairs.length}`,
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
    // No safety orders (out of scope v1): the ladder fields are inert.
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
