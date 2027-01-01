import type { Document } from 'mongoose'
import {
  BandsResult,
  IchimokuCloudResult,
  MACDResult,
  StochasticResult,
  PivotResult,
  DIVResult,
  SuperTrendResult,
  PCResult,
  PriorPivotResult,
  QFLResult,
  DCResult,
  PercentileResult,
  OBFVGResult,
  LongWickResult,
  OTEResult,
  SessionLevelsResult,
  ADXResult,
  KDJResult,
  VWAPResult,
  CandleResult,
  OrderBlockResult,
  SqueezeResult,
  OBVResult,
} from '@gainium/indicators'
import {
  DCABacktestingInput,
  GRIDBacktestingInput,
} from '@gainium/backtester/dist/types'

/**
 * Price in initial grids
 */
export type PriceInGrid = {
  /**
   * Price for buy case
   */
  buy: number
  /**
   * Price for sell case
   */
  sell: number
}

/**
 * Return from getSellBuyCount function
 */
export type getSellBuyCountReturn = {
  /**
   * Prices for sell orders from current price
   */
  sells: PriceInGrid[]
  /**
   * Prices for buy orders from current price
   */
  buys: PriceInGrid[]
  /**
   * Count sell orders
   */
  sellCount: number
  /**
   * Count buy orders
   */
  buyCount: number
}

export const pairsLimit = 500

export const freePairsLimit = 50

export const indicatorsLimit = 20

export const DEFAULT_DB_LIMIT = 100
export const BOT_STATUS_EVENT = 'Status'
export const BOT_CHANGE_EVENT = 'Change'

export type PositionInfo = {
  symbol: string
  initialMargin: string
  maintMargin: string
  unrealizedProfit: string
  positionInitialMargin: string
  openOrderInitialMargin: string
  leverage: string
  isolated: boolean
  entryPrice: string
  maxNotional: string
  positionSide: PositionSide_LT
  positionAmt: string
  notional: string
  isolatedWallet: string
  updateTime: number
  bidNotional: string
  askNotional: string
}

export enum ExchangeEnum {
  binance = 'binance',
  kucoin = 'kucoin',
  kucoinLinear = 'kucoinLinear',
  kucoinInverse = 'kucoinInverse',
  paperKucoinLinear = 'paperKucoinLinear',
  paperKucoinInverse = 'paperKucoinInverse',
  ftx = 'ftx',
  bybit = 'bybit',
  binanceUS = 'binanceUS',
  ftxUS = 'ftxUS',
  paperBinance = 'paperBinance',
  paperFtx = 'paperFtx',
  paperBybit = 'paperBybit',
  paperKucoin = 'paperKucoin',
  binanceCoinm = 'binanceCoinm',
  binanceUsdm = 'binanceUsdm',
  paperBinanceCoinm = 'paperBinanceCoinm',
  paperBinanceUsdm = 'paperBinanceUsdm',
  bybitCoinm = 'bybitInverse',
  bybitUsdm = 'bybitLinear',
  paperBybitCoinm = 'paperBybitInverse',
  paperBybitUsdm = 'paperBybitLinear',
  okx = 'okx',
  okxLinear = 'okxLinear',
  okxInverse = 'okxInverse',
  paperOkx = 'paperOkx',
  paperOkxLinear = 'paperOkxLinear',
  paperOkxInverse = 'paperOkxInverse',
  coinbase = 'coinbase',
  paperCoinbase = 'paperCoinbase',
  bitget = 'bitget',
  paperBitget = 'paperBitget',
  bitgetUsdm = 'bitgetUsdm',
  bitgetCoinm = 'bitgetCoinm',
  paperBitgetUsdm = 'paperBitgetUsdm',
  paperBitgetCoinm = 'paperBitgetCoinm',
  mexc = 'mexc',
  paperMexc = 'paperMexc',
  hyperliquid = 'hyperliquid',
  hyperliquidLinear = 'hyperliquidLinear',
  paperHyperliquid = 'paperHyperliquid',
  paperHyperliquidLinear = 'paperHyperliquidLinear',
  kraken = 'kraken',
  krakenUsdm = 'krakenUsdm',
  krakenCoinm = 'krakenCoinm',
  paperKraken = 'paperKraken',
  paperKrakenUsdm = 'paperKrakenUsdm',
  paperKrakenCoinm = 'paperKrakenCoinm',
  asterUsdm = 'asterUsdm',
  paperAsterUsdm = 'paperAsterUsdm',
  aster = 'aster',
  paperAster = 'paperAster',
}

export enum BinanceFutures {
  usdm = 'usdm',
  coinm = 'coinm',
  null = 'null',
}

export enum TradeTypeEnum {
  all = 'all',
  margin = 'margin',
  spot = 'spot',
  futures = 'futures',
}

export enum ExchangeDomain {
  us = 'us',
  com = 'com',
}

export enum TypeOrderEnum {
  swap = 'swap',
  regular = 'regular',
  stop = 'stop',
  dealStart = 'dealStart',
  dealRegular = 'dealRegular',
  dealTP = 'dealTP',
  stab = 'stab',
  dealGrid = 'dealGrid',
  split = 'split',
  fee = 'fee',
  liquidation = 'liquidation',
  br = 'br',
  rebalance = 'rebalance',
  hedge = 'hedge',
  /**
   * A market order the bot places to acquire an asset its committed orders
   * consume (main-app spec 044). Carries the deal id for the funding lot, but
   * is not one of the deal's orders: it starts nothing and stays out of the
   * deal's ledger and fee ledger.
   */
  funding = 'funding',
}

/**
 * What a short spot DCA / combo deal does when the free base does not cover
 * its orders (main-app spec 044 §3.4). Missing means `require`.
 */
export enum BaseFundingEnum {
  /** Refuse (or reduce, with reduceToAvailableBalance) — as before. */
  require = 'require',
  /** Use the free base, buy only the shortfall. */
  auto = 'auto',
  /** Never use the free base; the bot buys all it needs. */
  botOnly = 'botOnly',
}

/**
 * Account funds a deal's own orders need that are not on the book yet (spec
 * 044 §8.4): free balance the reservation must hold for the deal until each
 * order is placed. `committed` is the need of every order counted (in
 * `asset`); `remaining` is what is not placed yet. Released as orders are
 * placed, and with the deal (only open / start / error deals are counted).
 */
export type DealFundingHold = {
  asset: 'base' | 'quote'
  committed: number
  remaining: number
}

/**
 * How a deal was funded by the bot (main-app spec 044). Absent on a deal that
 * ran on the account's own balance.
 */
export type DealFunding = {
  mode: BaseFundingEnum
  /**
   * The base order recorded filled at this price with no trade.
   *
   * Short: its quote is the account's own and stays reserved
   * (`quoteReserved`) until the deal closes, because the take profit spends
   * it to buy the base back.
   *
   * Long (hedge leg, spec 044 phase 3): the entry is backed by base the
   * account already holds, which the take profit sells — `baseReserved`
   * keeps it from other deals until the deal closes; `quoteReserved` is 0.
   */
  virtualEntry?: {
    qty: number
    price: number
    quoteReserved: number
    baseReserved?: number
  }
  /**
   * A funding trade about to be (or being) sent (phase 3, restart safety):
   * written before the order goes out, cleared when the funding is recorded.
   * A deal in `start` that carries it must never get a real base order — a
   * restore looks the order up and resumes or retires the deal.
   */
  pendingTrade?: {
    clientOrderId: string
    side: OrderSideEnum
    qty: number
    at: number
  }
  /** `fundinglots` rows this deal's funding trades wrote. */
  lotIds: string[]
  /** Every base unit the deal sells came from a lot or the virtual entry. */
  sourcedByBot: boolean
}

export enum BalancesAction {
  add = 'add',
  reduce = 'reduce',
  none = 'none',
}

export type CompareBalancesResponse = {
  currentBase: number
  currentQuote: number
  realBase: number
  realQuote: number
  filledBase: number
  filledQuote: number
  feeBase: number
  feeQuote: number
  suggestedAction: BalancesAction
  diffBase: number
  diffQuote: number
}

export type TypeOrder =
  | typeof TypeOrderEnum.swap
  | typeof TypeOrderEnum.regular
  | typeof TypeOrderEnum.stop
  | typeof TypeOrderEnum.dealStart
  | typeof TypeOrderEnum.dealRegular
  | typeof TypeOrderEnum.dealTP
  | typeof TypeOrderEnum.stab
  | typeof TypeOrderEnum.dealGrid
  | typeof TypeOrderEnum.split
  | typeof TypeOrderEnum.fee
  | typeof TypeOrderEnum.liquidation
  | typeof TypeOrderEnum.br
  | typeof TypeOrderEnum.rebalance
  | typeof TypeOrderEnum.hedge
  | typeof TypeOrderEnum.funding
export const BUY = 'BUY'
export const SELL = 'SELL'
export const OK = 'OK'
export const NOTOK = 'NOTOK'

/**
 * General statuses of all requests or responses
 * @enum {OK | NOTOK}
 */
export enum StatusEnum {
  ok = 'OK',
  notok = 'NOTOK',
}

export type Currency = 'quote' | 'base'
export type OrderTypes = typeof BUY | typeof SELL

/**
 * Order side
 * @enum {BUY | SELL}
 */
export enum OrderSideEnum {
  buy = 'BUY',
  sell = 'SELL',
}

/**
 * Normalized asset class of a tradable instrument. Exchanges now list real-world
 * assets (stocks/ETFs/commodities/metals/forex/indices) alongside crypto.
 * FROZEN CONTRACT — other repos (exchange-connector, dashboards) depend on these
 * exact string values. Keep in sync with exchange-connector's `AssetClass`.
 */
export type AssetClass =
  | 'crypto'
  | 'stock'
  | 'etf'
  | 'commodity'
  | 'metal'
  | 'forex'
  | 'index'

export type ExchangeInfo = {
  wsCode?: string
  code?: string
  // Coarse asset-class signal from the connector where the exchange exposes an
  // authoritative flag (e.g. Bitget `isRwa` => 'stock'). Absent => treat as
  // 'crypto'. main-app refines/normalizes this into `assetCategory`. Danger List #1.
  assetClass?: AssetClass
  baseAsset: {
    minAmount: number
    maxAmount: number
    step: number
    name: string
    maxMarketAmount: number
    multiplier?: number
  }
  quoteAsset: {
    minAmount: number
    name: string
    precision?: number
  }
  maxOrders: number
  priceAssetPrecision: number
  priceMultiplier?: {
    up: number
    down: number
    decimals: number
  }
  type?: string
  crossAvailable?: boolean
  // Whether the market is a canonical / officially-curated listing (currently
  // only Hyperliquid spot sets it: HL-canonical or Unit-bridged). Undefined for
  // every other exchange => treated as canonical. Drives the pair-picker
  // "Canonical only" toggle. Danger List #1.
  isCanonical?: boolean
  // Clean equity ticker behind a tokenized-stock market (`AAPL` for Bitget's
  // `rAAPL`), set by the connector only where the exchange itself flags the
  // market as a wrapper (Bitget v3 `isReality`). Absent => base name is the
  // ticker. Danger List #1.
  underlying?: string
  // Leverage limits from the instrument info, where the venue publishes them
  // (raw: strings on Bybit / Bitget / Hyperliquid / OKX). Danger List #1.
  minLeverage?: number | string
  maxLeverage?: number | string
  // Delivery time (ms epoch) of a dated futures contract, from the venue's
  // instrument info; absent for perpetuals and spot. Danger List #1.
  deliveryTime?: number
}

export type TpSlCondition = 'valueChanged' | 'priceReached'

export type TpSlAction = 'stop' | 'stopAndSell'

export type Prioritze = 'gridStep' | 'level'
export type BotStatus =
  | 'open'
  | 'closed'
  | 'range'
  | 'error'
  | 'archive'
  | 'monitoring'

/**
 * Bot statuses. Range cannot be set to bot outside, it's only seted by the bot itself
 * @enum {open | closed | range}
 */
export enum BotStatusEnum {
  open = 'open',
  closed = 'closed',
  range = 'range',
  error = 'error',
  archive = 'archive',
  monitoring = 'monitoring',
}

export type GridType = 'geometric' | 'arithmetic'

export interface BaseSettings {
  name: string
  profitCurrency: Currency
  orderFixedIn: Currency
  pair: string | string[]
  futures?: boolean
  coinm?: boolean
  marginType?: BotMarginTypeEnum
  leverage?: number
  strategy?: StrategyEnum
}

export interface BotSettings extends BaseSettings {
  pair: string
  topPrice: number
  lowPrice: number
  levels: number
  gridStep: number
  budget: number
  ordersInAdvance?: number
  useOrderInAdvance: boolean
  prioritize: Prioritze
  sellDisplacement: number
  gridType: GridType
  tpSl?: boolean
  tpSlCondition?: TpSlCondition
  tpSlAction?: TpSlAction
  sl?: boolean
  slCondition?: TpSlCondition
  slAction?: TpSlAction
  tpPerc?: number
  slPerc?: number
  tpTopPrice?: number
  slLowPrice?: number
  updatedBudget?: boolean
  useStartPrice?: boolean
  startPrice?: string
  futures?: boolean
  newProfit?: boolean
  newBalance?: boolean
  coinm?: boolean
  strategy?: StrategyEnum
  futuresStrategy?: FuturesStrategyEnum
  slLimit?: boolean
  tpSlLimit?: boolean
  feeOrder?: boolean
  lastPriceRangeAlert?: number
  skipBalanceCheck?: boolean
  /** Spec 430: move the grid up one step when price breaks above it. */
  trailingUp?: boolean
  trailingUpLimit?: number | null
  /** Spec 430: add buy levels below the grid with extra funds, down to the limit. */
  trailingDown?: boolean
  trailingDownLimit?: number | null
}

/**
 * Spec 620: a spot or neutral futures ladder placed from the live price, not
 * from a fill.
 */
export type GridLiveAnchor = {
  /** 0: the orders were taken down and no ladder has replaced them yet. */
  price: number
  at: number
  low: number
  top: number
  levels: number
}

export type GridTrailingState = {
  originLow: number
  originTop: number
  originLevels: number
  originBudget: number
  levelQuote: number
  /** Spec 433: futures levels keep this base quantity while trailing. */
  levelBase?: number
  movesUp: number
  /** Spec 433: futures down shifts (spot trailing down extends instead). */
  movesDown?: number
  levelsAddedDown: number
  extraQuote: number
  lastMoveAt: number
  stopped: null | {
    dir: 'up' | 'down'
    reason: 'limit' | 'minOrder' | 'balance' | 'leverage'
    at: number
  }
  history: {
    at: number
    dir: 'up' | 'down'
    low: number
    top: number
    levels: number
  }[]
}

export enum FuturesStrategyEnum {
  long = 'LONG',
  short = 'SHORT',
  neutral = 'NEUTRAL',
}

export enum StrategyEnum {
  long = 'LONG',
  short = 'SHORT',
}

export enum ActionsEnum {
  useBalance = 'useBalance',
  buyForAll = 'buyForAll',
  buyDiff = 'buyDiff',
  sellForAll = 'sellForAll',
  sellDiff = 'sellDiff',
  noAction = 'noAction',
  useOppositeBalance = 'useOppositeBalance',
}

export enum OrderTypeEnum {
  limit = 'LIMIT',
  market = 'MARKET',
}

/**
 * How an order is executed — one shape for the base order, DCA orders and every
 * exit (take profit, stop loss). Mirrors `OrderExecution` in the dashboard's
 * `core/src/types/orderExecution.ts`; keep the two identical.
 *
 * Absent on a bot means "derive from the legacy fields" (startOrderType,
 * notUseLimitReposition, useLimitTimeout/limitTimeout, dcaByMarket,
 * closeOrderType, closeDealType, comboTpLimit, comboSlLimit).
 */
export type OrderExecutionMode = 'market' | 'limit' | 'chase' | 'split'
export interface OrderExecution {
  mode: OrderExecutionMode
  /** chase: seconds between re-prices. */
  repriceSec?: number
  /** chase: never re-price further than this % from the trigger price. 0 = no cap. */
  maxChasePerc?: number
  /** limit / chase ("Enter market timeout"): seconds unfilled before the rest is executed at market. 0 = never. */
  timeoutSec?: number
  /** split: number of slices. */
  slices?: number
  /** split: iceberg = next slice after the previous fills; twap = on a timer. */
  pace?: 'iceberg' | 'twap'
  /** split: seconds between slices. */
  sliceIntervalSec?: number
  /** split: limit = rests at the trigger price (price-level triggers only). */
  sliceMode?: 'market' | 'chase' | 'limit'
  /** split: stop placing slices when price moves this % against the trigger. 0 = no floor. */
  floorPerc?: number
  onFloor?: 'pause' | 'market'
  /**
   * Spec 408 — trailing. From its start point the bot tracks the best price
   * and sends the order (with `mode`) once price turns back by `trailPerc`.
   * Base order and DCA orders store it here; take profit / stop loss keep the
   * legacy `trailingTp` / `trailingTpPerc` / `trailingSl` and never store it.
   */
  trail?: boolean
  /** trailing distance %, 0.1–10. Absent = 1. */
  trailPerc?: number
  /** base order / add / reduce funds: minutes before giving up. 0 = no limit. */
  trailExpireMin?: number
  trailOnExpire?: TrailOnExpire
}

/** Spec 408 — what a trailing entry / add / reduce does when its time runs out. */
export type TrailOnExpire = 'cancel' | 'market'

/** Spec 408 §4.1 — a base order trailing before its deal starts (bot `trailEntries`). */
export type TrailEntry = {
  symbol: string
  startedAt: number
  startPrice: number
  best: number
  trigger: number
  /** ms; 0 = no limit */
  expiresAt: number
  /**
   * Engine-only: what the held start was, so the fire re-runs the same start
   * (a manual start keeps skipping the price filters; a webhook keeps its
   * signal's TP / SL / size). Optional, additive.
   */
  startTrigger?: string
  skip?: boolean
  dynamic?: boolean
  signalOverrides?: SignalDealOverrides | null
}

/** Spec 408 §4.2 — DCA levels reached and waiting for price to turn (deal `dcaTrail`). */
export type DcaTrail = {
  startedAt: number
  best: number
  trigger: number
  /** DCA level indexes waiting, ascending */
  levels: number[]
}

/**
 * Spec 408 §4.2 — one DCA level a trailing fire is sending as a chasing limit
 * (`dcaExecution.mode: 'chase'`).
 */
export type DcaChaseLevel = {
  /** ladder level number (1-based) */
  level: number
  /** planned size of the level, base */
  qty: number
  /** still to buy, base; 0 = done */
  remaining: number
  /** the level's ladder row; each placement gets a fresh client order id */
  grid: Grid
  /** client order id of the chase order resting now */
  orderId?: string
}

/** Spec 408 §4.2 — a running chase of the levels a trailing DCA fire sent. */
export type DcaChase = {
  /** price at the fire: the max-chase cap is measured from it */
  firePrice: number
  /** ms; the remainder goes at market `timeoutSec` after it */
  startedAt: number
  repriceSec: number
  timeoutSec: number
  maxChasePerc: number
  levels: DcaChaseLevel[]
}

/**
 * Spec 408 §5 — a trailing reduce funds sent as a chasing limit
 * (`execution.mode: 'chase'`): one `D-TPR` order at a time, re-priced until
 * `timeoutSec`, then the rest at market.
 */
export type ReduceChase = {
  /** price at the fire: the max-chase cap is measured from it */
  firePrice: number
  /** ms; the rest goes at market `timeoutSec` after it */
  startedAt: number
  repriceSec: number
  timeoutSec: number
  maxChasePerc: number
  /** requested, base */
  qty: number
  /** still to reduce, base */
  remaining: number
  /** client order id of the reduce order resting now */
  orderId?: string
  /** its `reduceFundsId` (= its `pendingReduceFunds` entry id) */
  fundsId?: string
}

/** Spec 408 §6.3 — combo trailing take profit state, in net profit %. */
export type ComboTrail = {
  /** highest net profit % since arming */
  peak: number
  /** fire level: peak − trailingTpPerc (percentage points) */
  fireAt: number
  /** ms */
  armedAt: number
  /** price the trail closes at on the deal as it stands (chart only) */
  firePrice?: number
}

/** Spec 408 §5 — trail state of a trailing add / reduce funds. */
export type FundsTriggerTrail = {
  perc: number
  /** 0 = no limit */
  expireMin: number
  onExpire: TrailOnExpire
  /** 0 until the trigger price (if any) is reached */
  startedAt: number
  best: number
  trigger: number
}

export enum StartConditionEnum {
  asap = 'ASAP',
  manual = 'Manual',
  tradingviewSignals = 'TradingviewSignals',
  timer = 'Timer',
  ti = 'TechnicalIndicators',
}

export enum IndicatorStartConditionEnum {
  cd = 'cd',
  cu = 'cu',
  gt = 'gt',
  lt = 'lt',
  /** value-type indicators only: indicatorValue < value < indicatorValue2 */
  bw = 'bw',
}

/**
 * What a smoothed oscillator condition compares (only when `smoothing` is on):
 * - `value` (default): the condition reads the smoothed line S = MA(R) instead
 *   of the indicator's line R, against indicatorValue / percentile as usual.
 * - `line`: R against S (gt / lt / cu / cd; the value fields are ignored,
 *   `bw` never fires). Percentile mode overrides it.
 */
export enum SmoothingCompareEnum {
  value = 'value',
  line = 'line',
}

/** Moving averages allowed as oscillator smoothing (`none` = off). */
export const SMOOTHING_VALUES = [
  'none',
  'sma',
  'ema',
  'wma',
  'dema',
  'tema',
  'hma',
  'rma',
] as const

export enum BBCrossingEnum {
  middle = 'middle',
  upper = 'upper',
  lower = 'lower',
}

export enum SRCrossingEnum {
  support = 'support',
  resistance = 'resistance',
}
export enum rsiValueEnum {
  k = 'k',
  d = 'd',
}
export enum rsiValue2Enum {
  k = 'k',
  d = 'd',
  custom = 'custom',
}
export enum StochRangeEnum {
  upper = 'upper',
  lower = 'lower',
  both = 'both',
  none = 'none',
}
export enum IndicatorAction {
  startDeal = 'startDeal',
  closeDeal = 'closeDeal',
  startDca = 'startDca',
  stopBot = 'stopBot',
  riskReward = 'riskReward',
  startBot = 'startBot',
}
export enum IndicatorSection {
  tp = 'tp',
  sl = 'sl',
  dca = 'dca',
  controller = 'controller',
}
export type SettingsIndicators = {
  type: IndicatorEnum
  indicatorLength: number
  indicatorValue: string
  /** upper bound for IndicatorStartConditionEnum.bw */
  indicatorValue2?: string
  indicatorCondition: IndicatorStartConditionEnum
  indicatorInterval: ExchangeIntervals
  groupId: string
  uuid: string
  /**
   * DCA by indicators: the ladder level this `startDca` condition belongs to.
   * Unset = the indicator is a level of its own (see bot/dca/indicatorLevels).
   */
  dcaLevel?: string
  /** Keep the indicator off the dashboard chart. Display only. */
  hideOnChart?: boolean
  /**
   * Spec 419: the pair the indicator is computed from, in the source
   * exchange's own symbol. Unset = the pair the bot trades. Refused where the
   * indicator's value is used as a price or distance on the traded pair
   * (`indicatorSourceAllowed`).
   */
  sourceSymbol?: string
  /**
   * Spec 419: the real (non-paper) exchange the indicator is computed from.
   * Unset = the bot's exchange. Never set without `sourceSymbol`.
   */
  sourceExchange?: ExchangeEnum
  signal?: TradingviewAnalysisSignalEnum
  condition?: TradingviewAnalysisConditionEnum
  checkLevel?: number
  maType?: MAEnum
  maCrossingValue?: MAEnum
  maCrossingLength?: number
  maCrossingInterval?: ExchangeIntervals
  maUUID?: string
  bbCrossingValue?: BBCrossingEnum
  stochSmoothK?: number
  stochSmoothD?: number
  stochUpper?: string
  stochLower?: string
  stochRSI?: number
  rsiValue?: rsiValueEnum
  rsiValue2?: rsiValue2Enum
  valueInsteadof?: number
  leftBars?: number
  rightBars?: number
  srCrossingValue?: SRCrossingEnum
  basePeriods?: number
  pumpPeriods?: number
  pump?: number
  interval?: number
  baseCrack?: number
  indicatorAction: IndicatorAction
  section?: IndicatorSection
  psarStart?: number
  psarInc?: number
  psarMax?: number
  stochRange?: StochRangeEnum
  minPercFromLast?: string
  orderSize?: string
  keepConditionBars?: string
  voShort?: number
  voLong?: number
  uoFast?: number
  uoMiddle?: number
  uoSlow?: number
  momSource?: string
  bbwpLookback?: number
  ecdTrigger?: ECDTriggerEnum
  xOscillator1?:
    | IndicatorEnum.rsi
    | IndicatorEnum.cci
    | IndicatorEnum.mfi
    | IndicatorEnum.vo
  xOscillator2?:
    | IndicatorEnum.rsi
    | IndicatorEnum.cci
    | IndicatorEnum.mfi
    | IndicatorEnum.vo
  xOscillator2length?: number
  xOscillator2Interval?: ExchangeIntervals
  xOscillator2voLong?: number
  xOscillator2voShort?: number
  xoUUID?: string
  mar1length?: number
  mar1type?: MAEnum
  mar2length?: number
  mar2type?: MAEnum
  bbwMult?: number
  bbwMa?: MAEnum
  bbwMaLength?: number
  macdFast?: number
  macdSlow?: number
  macdMaSource?: MAEnum
  macdMaSignal?: MAEnum
  divOscillators?: DivergenceOscillators[]
  divType?: DivTypeEnum
  divMinCount?: number
  factor?: number
  atrLength?: number
  stCondition?: STConditionEnum
  /**
   * Smoothable oscillators only (SMOOTHABLE_INDICATORS). Moving average over
   * the indicator's main line: 'sma' | 'ema' | 'wma' | 'dema' | 'tema' |
   * 'hma' | 'rma' (case-insensitive). Missing, null, 'none' or unknown = off
   * (unchanged behaviour).
   */
  smoothing?: string | null
  /** Smoothing length (1..1000); missing, null or 0 = off. */
  smoothingLength?: number | null
  /** Missing / null = 'value'. See SmoothingCompareEnum. */
  smoothingCompare?: SmoothingCompareEnum | null
  pcUp?: string
  pcDown?: string
  pcCondition?: PCConditionEnum
  pcValue?: string
  /**
   * Price Change: the move greater than (missing = as before) / lower than
   * |pcValue|, or between |pcValue| and |pcValue2| (bw).
   */
  pcCompare?: PCCompareEnum
  /** Price Change: the second bound for bw, same sign as pcValue. */
  pcValue2?: string
  ppHighLeft?: number
  ppHighRight?: number
  ppLowLeft?: number
  ppLowRight?: number
  ppMult?: number
  ppValue?: ppValueEnum
  ppType?: ppValueTypeEnum
  riskAtrMult?: string
  dynamicArFactor?: string
  athLookback?: number
  kcMa?: MAEnum
  kcRange?: RangeType
  kcRangeLength?: number
  unpnlValue?: number
  unpnlCondition?: IndicatorStartConditionEnum
  dcValue?: DCValueEnum
  obfvgValue?: OBFVGValueEnum
  obfvgRef?: OBFVGRefEnum
  sessionDays?: number[]
  sessionRule?: SessionRuleEnum
  /** Local HH:MM in sessionTimezone; with sessionEnd, limits the session to those hours. */
  sessionStart?: string
  sessionEnd?: string
  /** IANA time zone the session hours and days are read in (default UTC). */
  sessionTimezone?: string
  /** Session rule `levels`: left operand of indicatorCondition (default price). */
  sessionLevelA?: SessionLevelEnum
  /** Session rule `levels`: right operand of indicatorCondition (default prevHigh). */
  sessionLevelB?: SessionLevelEnum
  lwThreshold?: string
  lwMaxDuration?: string
  lwValue?: LWValueEnum
  lwCondition?: LWConditionEnum
  /** OTE Levels: bars to the left a swing must dominate. */
  oteLeftBars?: string
  /** OTE Levels: minimum leg size, % of the leg's low. */
  oteMinLegSize?: string
  /** OTE Levels: retracement level price is compared with (0 = leg end, 1 = origin). */
  oteLevel?: string
  oteLeg?: OTELegEnum
  /**
   * ADX: missing / 'adx' = the ADX line, exactly as before; 'dmi' = DMI mode,
   * indicatorCondition reads +DI against −DI and indicatorValue is ignored.
   */
  adxMode?: ADXModeEnum
  /** KDJ: RSV window (default 9). */
  kdjLength?: number
  /** KDJ: K smoothing (default 3). */
  kdjKSmooth?: number
  /** KDJ: D smoothing (default 3). */
  kdjDSmooth?: number
  /** KDJ: line the condition reads (default k). */
  kdjLine?: KDJLineEnum
  /**
   * KDJ: what that line is compared with (default d); 'custom' = the fixed
   * level indicatorValue. The zone filter is stochRange / stochUpper /
   * stochLower, read as the Stochastic condition reads them.
   */
  kdjCompareTo?: KDJCompareToEnum
  /** VWAP: where the anchored VWAP restarts, UTC (default day). */
  vwapAnchor?: VWAPAnchorEnum
  /** VWAP: line the close is compared with (default vwap). */
  vwapLine?: VWAPLineEnum
  /** VWAP: band width in standard deviations (default 1; condition only). */
  vwapBandMultiplier?: number
  /** Candle colour: the candle the colour is read from (default heikinAshi). */
  candleSource?: CandleSourceEnum
  /** Candle colour: the colour required (default green). */
  candleColor?: CandleColorEnum
  /** Candle colour: N candles in a row, 1..50 (default 1). */
  candleCount?: number
  /**
   * Candle colour: `streak` (default) = true while the last N closed candles
   * are that colour; `start` = only on the N-th candle of the run.
   */
  candleTrigger?: CandleTriggerEnum
  /** Order Blocks: pivot bars on each side of a swing, 2..50 (default 5). */
  obSwingLength?: number
  /** Order Blocks: the block the close is compared with (default bullish). */
  obSide?: OBSideEnum
  /** Order Blocks: the level of that block (default top). */
  obLevel?: OBLevelEnum
  /** Squeeze Momentum: Bollinger length (default 20). */
  sqzLength?: number
  /** Squeeze Momentum: Bollinger multiplier (default 2, decimals allowed). */
  sqzBBMult?: number
  /** Squeeze Momentum: Keltner length (default 20). */
  sqzKCLength?: number
  /** Squeeze Momentum: Keltner multiplier (default 1.5, decimals allowed). */
  sqzKCMult?: number
  /** Squeeze Momentum: the squeeze state required (default fired). */
  sqzSignal?: SqzSignalEnum
  /** Squeeze Momentum: the momentum required (default positive). */
  sqzMomentum?: SqzMomentumEnum
  /**
   * On-Balance Volume: the moving average the OBV line is compared with
   * (default sma). One of `@gainium/indicators` OBV_MA_TYPES — not vwma,
   * price or mcginley.
   */
  obvMaType?: MAEnum
  /** On-Balance Volume: length of that moving average, 1…1000 (default 20). */
  obvMaLength?: number
  /** Chaikin Money Flow: length, 1…1000 (default 20). */
  cmfLength?: number
  /** Choppiness Index: length, 2…1000 (default 14). */
  chopLength?: number
  /**
   * Divergence: pivot bars left / right and the bars range between two
   * pivots. Missing = the DIV defaults (3 / 1 / 1 / 60) and the room the
   * condition always had; each one joins the room only when it is set.
   */
  divPivotLeft?: number
  divPivotRight?: number
  divRangeLower?: number
  divRangeUpper?: number
  /**
   * Session Price levels: where the condition is evaluated — `session`
   * (missing, the behaviour before), `outside` the session, or `always`.
   */
  sessionLevelsActive?: SessionLevelsActiveEnum
} & Percentile &
  TrendFilter

export enum LWConditionEnum {
  onStart = 'onStart',
  during = 'during',
}

export enum SessionRuleEnum {
  in = 'in',
  out = 'out',
  /** Price levels: compare two session levels, evaluated from candles */
  levels = 'levels',
}

/** A value a Session "Price levels" condition compares (same values as `@gainium/indicators`). */
export enum SessionLevelEnum {
  prevOpen = 'prevOpen',
  prevHigh = 'prevHigh',
  prevMid = 'prevMid',
  prevLow = 'prevLow',
  prevClose = 'prevClose',
  curOpen = 'curOpen',
  curMid = 'curMid',
  price = 'price',
}

export enum LWValueEnum {
  top = 'top',
  bottom = 'bottom',
  any = 'any',
}

/** ADX: what the condition reads — the ADX line (default) or +DI vs −DI. */
export enum ADXModeEnum {
  adx = 'adx',
  dmi = 'dmi',
}

/** KDJ: a line a condition reads (same values as `@gainium/indicators` KDJLineEnum). */
export enum KDJLineEnum {
  k = 'k',
  d = 'd',
  j = 'j',
}

/** KDJ: what the chosen line is compared with — another line, or the fixed level. */
export enum KDJCompareToEnum {
  k = 'k',
  d = 'd',
  j = 'j',
  custom = 'custom',
}

/** VWAP: where the anchored VWAP restarts, UTC (same values as `@gainium/indicators` VWAPAnchorEnum). */
export enum VWAPAnchorEnum {
  day = 'day',
  week = 'week',
  month = 'month',
}

/** VWAP: the line the close is compared with (same values as `@gainium/indicators` VWAPLineEnum). */
export enum VWAPLineEnum {
  vwap = 'vwap',
  upper = 'upper',
  lower = 'lower',
}

/** Candle colour: the candle the colour is read from (same values as `@gainium/indicators`). */
export enum CandleSourceEnum {
  regular = 'regular',
  heikinAshi = 'heikinAshi',
}

/** Candle colour: the colour a condition requires (same values as `@gainium/indicators`). */
export enum CandleColorEnum {
  green = 'green',
  red = 'red',
}

/** Candle colour: when a condition is true (same values as `@gainium/indicators`). */
export enum CandleTriggerEnum {
  streak = 'streak',
  start = 'start',
}

/** Order Blocks: which block a condition reads (same values as `@gainium/indicators`). */
export enum OBSideEnum {
  bullish = 'bullish',
  bearish = 'bearish',
}

/** Order Blocks: the level of the block a condition reads (same values as `@gainium/indicators`). */
export enum OBLevelEnum {
  top = 'top',
  middle = 'middle',
  bottom = 'bottom',
}

/** Squeeze Momentum: the squeeze state a condition requires (same values as `@gainium/indicators`). */
export enum SqzSignalEnum {
  fired = 'fired',
  on = 'on',
  off = 'off',
  any = 'any',
}

/** Squeeze Momentum: the momentum a condition requires (same values as `@gainium/indicators`). */
export enum SqzMomentumEnum {
  positive = 'positive',
  negative = 'negative',
  rising = 'rising',
  falling = 'falling',
  crossUp = 'crossUp',
  crossDown = 'crossDown',
  any = 'any',
}

/** Price Change: how the candle's move is compared with pcValue / pcValue2 (same values as `@gainium/indicators`). */
export enum PCCompareEnum {
  gt = 'gt',
  lt = 'lt',
  bw = 'bw',
}

/** Session Price levels: on which candles the condition is evaluated (same values as `@gainium/indicators`). */
export enum SessionLevelsActiveEnum {
  session = 'session',
  outside = 'outside',
  always = 'always',
}

/** Which leg direction an OTE Levels condition reads. */
export enum OTELegEnum {
  bullish = 'bullish',
  bearish = 'bearish',
  any = 'any',
}

export enum OBFVGValueEnum {
  bullish = 'bullish',
  bearish = 'bearish',
  any = 'any',
}

export enum OBFVGRefEnum {
  high = 'high',
  low = 'low',
  middle = 'middle',
}

export enum DCValueEnum {
  basis = 'basis',
  lower = 'lower',
  upper = 'upper',
}

export enum ppValueTypeEnum {
  price = 'Price Based',
  event = 'Event Based',
  market = 'Market Based',
}

export enum ppValueEnum {
  hh = 'HH',
  hl = 'HL',
  lh = 'LH',
  ll = 'LL',
  anyH = 'Any High',
  anyL = 'Any Low',
  sl = 'SL',
  wl = 'WL',
  sh = 'SH',
  wh = 'WH',
  anySWL = 'anyL',
  anySWH = 'anyH',
  bullMarket = 'BullM',
  bearMarket = 'BearM',
  sBullBoS = 'SBullBoS',
  sBearBoS = 'SBearBoS',
  sBullCHoCH = 'SBullCHoCH',
  sBearCHoCH = 'SBearCHoCH',
  iBullBoS = 'IBullBoS',
  iBearBoS = 'IBearBoS',
  iBullCHoCH = 'IBullCHoCH',
  iBearCHoCH = 'IBearCHoCH',
  IanyBull = 'IAnyBull',
  IanyBear = 'IAnyBear',
  SanyBull = 'SAnyBull',
  SanyBear = 'SAnyBear',
  bullAnyBoS = 'BullAnyBoS',
  bearAnyBoS = 'BearAnyBoS',
  bullAnyCHoCH = 'BullAnyCHoCH',
  bearAnyCHoCH = 'BearAnyCHoCH',
}

export enum PCConditionEnum {
  up = 'UP',
  down = 'DOWN',
}

export enum STConditionEnum {
  up = 'up',
  down = 'down',
  upToDown = 'upToDown',
  downToUp = 'downToUp',
}

export enum DivTypeEnum {
  bull = 'Bullish',
  bear = 'Bearish',
  hbull = 'Hidden Bullish',
  hbear = 'Hidden Bearish',
  abull = 'Any Bullish',
  abear = 'Any Bearish',
}

export enum ECDTriggerEnum {
  bearish = 'bearish',
  bullish = 'bullish',
  both = 'both',
}

export enum TradingviewAnalysisSignalEnum {
  strongBuy = 'strongBuy',
  strongSell = 'strongSell',
  buy = 'buy',
  sell = 'sell',
  bothBuy = 'bothBuy',
  bothSell = 'bothSell',
}

export enum TradingviewAnalysisConditionEnum {
  every = 'every',
  entry = 'entry',
}

export enum OrderSizeTypeEnum {
  base = 'base',
  quote = 'quote',
  percTotal = 'percTotal',
  percFree = 'percFree',
  usd = 'usd',
}

export enum BotStartTypeEnum {
  manual = 'manual',
  webhook = 'webhook',
  indicators = 'indicators',
  price = 'price',
}

export enum CloseConditionEnum {
  tp = 'tp',
  techInd = 'techInd',
  manual = 'manual',
  webhook = 'webhook',
  dynamicAr = 'dynamicAr',
}

export type MultiTP = {
  target: string
  amount: string
  uuid: string
  fixed?: string
}

export enum DCAConditionEnum {
  percentage = 'percentage',
  indicators = 'indicators',
  custom = 'custom',
  dynamicAr = 'dynamicAr',
}

export enum BaseSlOnEnum {
  start = 'start',
  avg = 'avg',
}

export type DCACustom = {
  step: string
  size: string
  uuid: string
}

/**
 * One indicator-DCA ladder level as it stood when the deal opened. Level N is
 * the N-th `startDca` level (bot/dca/indicatorLevels). Frozen per deal so a bot-settings save cannot
 * resize or move the DCA orders of a deal that is already running.
 */
export type DCAIndicatorLevel = {
  orderSize?: string
  minPercFromLast?: string
}

export enum CooldownOptionsEnum {
  symbol = 'symbol',
  bot = 'bot',
}

/** Which closed deals start the cooldown after deal stop. */
export enum CooldownStopTriggerEnum {
  /** Every closed deal (default; also when missing). */
  any = 'any',
  /** Deals closed by a stop loss or a liquidation. */
  sl = 'sl',
  /** Deals closed with a negative net profit. */
  loss = 'loss',
}

export enum DCAVolumeType {
  scale = 'scale',
  change = 'change',
}

export enum DcaVolumeRequiredChangeRef {
  tp = 'tp',
  avg = 'avg',
}

export type SettingsIndicatorGroup = {
  id: string
  logic: IndicatorsLogicEnum
  action: IndicatorAction
  section?: IndicatorSection
  /**
   * How this group attaches to the previous group of the same action and
   * section (ignored on the first). AND binds tighter than OR. Unset means
   * the bot-level logic (startDealLogic, stopDealLogic, ...).
   */
  join?: IndicatorsLogicEnum
  /** `startDca` groups only: the DCA ladder level whose conditions it holds. */
  dcaLevel?: string
}

export enum RRSlTypeEnum {
  fixed = 'fixed',
  indicator = 'indicator',
}

export interface DCABotSettings extends BaseSettings {
  skipBalanceCheck?: boolean
  dcaCondition?: DCAConditionEnum
  dcaVolumeBaseOn?: DCAVolumeType
  dcaVolumeRequiredChange?: string
  dcaVolumeMaxValue?: string
  dcaVolumeRequiredChangeRef?: DcaVolumeRequiredChangeRef
  baseSlOn?: BaseSlOnEnum
  dcaCustom?: DCACustom[]
  strategy: StrategyEnum
  /**
   * Percent of the net profit kept in base, the rest in quote (main-app spec
   * 575). '0', null or unset: all of it in `profitCurrency`. Spot DCA only.
   */
  profitSplitBase?: string | null
  baseOrderSize: string
  baseOrderPrice?: string
  useLimitPrice?: boolean
  startOrderType: OrderTypeEnum
  startCondition: StartConditionEnum
  tpPerc: string
  slPerc: string
  orderSize: string
  step: string
  ordersCount: number
  activeOrdersCount: number
  volumeScale: string
  stepScale: string
  minimumDeviation?: string
  useTp: boolean
  useSl: boolean
  useSmartOrders: boolean
  minOpenDeal?: string
  maxOpenDeal?: string
  useDca: boolean
  hodlDay: string
  hodlAt: string
  hodlHourly?: boolean
  /** Timer weekdays, 0 = Sunday … 6 = Saturday in the user's timezone; empty = every day */
  hodlWeekdays?: number[]
  hodlNextBuy: number
  maxNumberOfOpenDeals?: string
  indicators: SettingsIndicators[]
  indicatorGroups: SettingsIndicatorGroup[]
  type?: DCATypeEnum
  orderSizeType: OrderSizeTypeEnum
  limitTimeout?: string
  useLimitTimeout?: boolean
  notUseLimitReposition?: boolean
  cooldownAfterDealStart?: boolean
  cooldownAfterDealStartUnits?: CooldownUnits
  cooldownAfterDealStartInterval?: number
  cooldownAfterDealStartOption?: CooldownOptionsEnum
  cooldownAfterDealStop?: boolean
  cooldownAfterDealStopUnits?: CooldownUnits
  cooldownAfterDealStopInterval?: number
  cooldownAfterDealStopOption?: CooldownOptionsEnum
  cooldownAfterDealStopTrigger?: CooldownStopTriggerEnum
  moveSL?: boolean
  moveSLTrigger?: string
  moveSLValue?: string
  moveSLForAll?: boolean
  trailingSl?: boolean
  trailingTp?: boolean
  trailingTpPerc?: string
  useCloseAfterX?: boolean
  useCloseAfterXwin?: boolean
  closeAfterXwin?: string
  useCloseAfterXloss?: boolean
  closeAfterXloss?: string
  useCloseAfterXconsecutiveWin?: boolean
  closeAfterXconsecutiveWin?: string
  useCloseAfterXconsecutiveLoss?: boolean
  closeAfterXconsecutiveLoss?: string
  useCloseAfterXprofit?: boolean
  closeAfterXprofitValue?: string
  closeAfterXprofitCond?: IndicatorStartConditionEnum
  closeAfterX?: string
  useCloseAfterXopen?: boolean
  closeAfterXopen?: string
  pair: string[]
  useMulti?: boolean
  maxDealsPerPair?: string
  ignoreStartDeals?: boolean
  comboTpBase?: ComboTpBase
  botStart?: BotStartTypeEnum
  useBotController?: boolean
  stopType?: CloseDCATypeEnum
  stopStatus?: 'closed' | 'monitoring'
  dealCloseCondition?: CloseConditionEnum
  dealCloseConditionSL?: CloseConditionEnum
  useMinTP?: boolean
  minTp?: string
  closeDealType?: CloseDCATypeEnum
  closeOrderType?: OrderTypeEnum
  /** How the base order executes. Absent = derived from the legacy fields. */
  entryExecution?: OrderExecution | null
  /** How DCA orders execute. Absent = derived from the legacy fields. */
  dcaExecution?: OrderExecution | null
  /** How the take profit executes. Absent = derived from the legacy fields. */
  tpExecution?: OrderExecution | null
  /** How the stop loss executes. Absent = derived from the legacy fields. */
  slExecution?: OrderExecution | null
  terminalDealType?: TerminalDealTypeEnum
  useMultiTp?: boolean
  multiTp?: MultiTP[]
  useMultiSl?: boolean
  pairPrioritization?: PairPrioritizationEnum
  multiSl?: MultiTP[]
  marginType?: BotMarginTypeEnum
  leverage?: number
  futures?: boolean
  importFrom?: string
  gridLevel?: string
  useVolumeFilter?: boolean
  useRelativeVolumeFilter?: boolean
  volumeTop?: string
  relativeVolumeTop?: string
  volumeValue?: VolumeValueEnum
  relativeVolumeValue?: VolumeValueEnum
  useFixedTPPrices?: boolean
  useFixedSLPrices?: boolean
  fixedTpPrice?: string
  fixedSlPrice?: string
  baseStep?: string
  baseGridLevels?: string
  useActiveMinigrids?: boolean
  comboActiveMinigrids?: string
  comboSlLimit?: boolean
  comboTpLimit?: boolean
  closeByTimer?: boolean
  closeByTimerValue?: number
  closeByTimerUnits?: CooldownUnits
  feeOrder?: boolean
  maxDealsPerHigherTimeframe?: string
  useMaxDealsPerHigherTimeframe?: boolean
  remainderFullAmount?: boolean
  autoRebalancing?: boolean
  adaptiveClose?: boolean
  useStaticPriceFilter?: boolean
  useCooldown?: boolean
  useVolumeFilterAll?: boolean
  useDynamicPriceFilter?: boolean
  dynamicPriceFilterDeviation?: string
  dynamicPriceFilterOverValue?: string
  dynamicPriceFilterUnderValue?: string
  dynamicPriceFilterPriceType?: DynamicPriceFilterPriceTypeEnum
  dynamicPriceFilterDirection?: DynamicPriceFilterDirectionEnum
  useRiskReward?: boolean
  rrSlType?: RRSlTypeEnum
  rrSlFixedValue?: string
  riskSlType?: RiskSlTypeEnum
  riskSlAmountPerc?: string
  riskSlAmountValue?: string
  riskUseTpRatio?: boolean
  riskTpRatio?: string
  riskMinPositionSize?: string
  riskMaxPositionSize?: string
  dynamicArLockValue?: boolean
  comboUseSmartGrids?: boolean
  comboSmartGridsCount?: string
  riskMaxSl?: string
  riskMinSl?: string
  scaleDcaType?: ScaleDcaTypeEnum
  startDealLogic?: IndicatorsLogicEnum
  stopDealLogic?: IndicatorsLogicEnum
  stopDealSlLogic?: IndicatorsLogicEnum
  stopBotLogic?: IndicatorsLogicEnum
  useRiskReduction?: boolean
  riskReductionValue?: string
  useReinvest?: boolean
  reinvestValue?: string
  startBotPriceCondition?: IndicatorStartConditionEnum
  startBotPriceValue?: string
  stopBotPriceCondition?: IndicatorStartConditionEnum
  stopBotPriceValue?: string
  startBotLogic?: IndicatorsLogicEnum
  botActualStart?: BotStartTypeEnum
  useNoOverlapDeals?: boolean
  useSeparateMaxDealsOverAndUnder?: boolean
  maxDealsOver?: string
  maxDealsUnder?: string
  useSeparateMaxDealsOverAndUnderPerSymbol?: boolean
  maxDealsOverPerSymbol?: string
  maxDealsUnderPerSymbol?: string
  /**
   * Let the bot raise a Base/DCA Order to the exchange minimum when the
   * configured size is below it. Off or missing: the deal is not opened on that
   * pair and the user is notified. Bots that existed before this default were
   * backfilled `true`. Regular DCA bots only.
   */
  allowRaiseToExchangeMin?: boolean
  /**
   * When the free balance cannot fund the whole deal (base order plus every
   * DCA order), open it anyway, scaled down to what is available: the base
   * order and each DCA order shrink by the same ratio, so the ladder keeps
   * its shape. Off or missing: the deal is skipped, as before. Regular DCA bots
   * with a fixed order size (base / quote / usd) only.
   */
  reduceToAvailableBalance?: boolean
  /**
   * Smallest base order a reduced deal may open with, in the base order size's
   * unit. Below it the deal is skipped. Empty or 0: no floor beyond the
   * exchange minimum.
   */
  reduceToAvailableMinSize?: string
  /**
   * Short spot DCA / combo: what to do when the free base does not cover the
   * deal (main-app spec 044). Missing means `require`.
   */
  baseFunding?: BaseFundingEnum
  dcaByMarket?: boolean
  /**
   * At most one open deal per pair (spec 139). A start signal on a pair that
   * already holds an open deal adds an entry to it instead of opening a
   * second deal; DCA orders are off while it is on. DCA bots only.
   * Missing means off.
   */
  singlePosition?: boolean
  /**
   * The most entries a single-position deal may hold, counting its base
   * order. '' / '0' / missing: no limit. A string, like `maxDealsPerPair`.
   */
  maxPositionEntries?: string
}

export enum IndicatorsLogicEnum {
  and = 'and',
  or = 'or',
}

export enum ScaleDcaTypeEnum {
  percentage = 'percentage',
  atr = 'atr',
  adr = 'adr',
}

export enum RiskSlTypeEnum {
  perc = 'perc',
  fixed = 'fixed',
}

export enum DynamicPriceFilterDirectionEnum {
  over = 'over',
  under = 'under',
  overAndUnder = 'overAndUnder',
}

export enum PairPrioritizationEnum {
  alphabetical = 'alphabetical',
  random = 'random',
}

export enum DynamicPriceFilterPriceTypeEnum {
  avg = 'avg',
  entry = 'entry',
}

export enum ComboTpBase {
  full = 'full',
  filled = 'filled',
}

export enum VolumeValueEnum {
  top25 = 'top25',
  top100 = 'top100',
  top200 = 'top200',
  custom = 'custom',
}

export interface ComboBotSettings extends DCABotSettings {
  gridLevel: string
  /**
   * Spec 408 §12.1: the owner opted in to the trailing take profit. Set by
   * the server on create / edit; the engine trails only when it is true.
   */
  comboTrailOptIn?: boolean
  newBalance?: boolean
  feeOrder?: boolean
}

export enum TerminalDealTypeEnum {
  simple = 'simple',
  smart = 'smart',
  import = 'import',
}

export enum CooldownUnits {
  seconds = 'seconds',
  minutes = 'minutes',
  hours = 'hours',
  days = 'days',
}

export enum DCATypeEnum {
  regular = 'regular',
  terminal = 'terminal',
  /** A leg of a Signal Bot (spec 347). Created only through the container. */
  signal = 'signal',
}

export type WorkingShift = {
  start: number
  end?: number
}

/**
 * Initial price from swap, user or swap
 * @enum {start | swap | user}
 */
export enum InitialPriceFromEnum {
  start = 'start',
  swap = 'swap',
  user = 'user',
}

export enum ThemeModeEnum {
  Dark = 'dark',
  Light = 'light',
}

export type Symbols = {
  symbol: string
  baseAsset: string
  quoteAsset: string
}
export type BotData = {
  _id: string
  userId: string
  status: BotStatusEnum
  previousStatus: BotStatusEnum
  settings: BotSettings
  exchange: ExchangeEnum
  exchangeUUID: string
  initialPrice: number
  initialPriceFrom?: InitialPriceFromEnum
  initialPriceStart?: number
  initialPriceStartFrom?: InitialPriceFromEnum
  workingShift: WorkingShift[]
  workingTimeNumber: number
  initialBalances: Asset
  currentBalances: Asset
  levels: {
    active: Level
    all: Level
  }
  usdRate: number
  lastPrice: number
  lastUsdRate: number
  transactionsCount: Level
  profit: {
    total: number
    totalUsd: number
    freeTotal: number
    freeTotalUsd: number
    pureBase?: number
    pureQuote?: number
  }
  profitToday: {
    start: number
    end: number
    totalToday: number
    totalTodayUsd: number
  }
  symbol: Symbols
  created?: Date
  public?: boolean
  avgPrice?: number
  flags?: string[]
  feeByAsset?: { asset: string; total: number; totalUsd: number }[]
  feePaid?: { base: number; quote: number }
  feeSizingFallback?: FeeSizingFallback
}
export type DCABotData = {
  _id: string
  userId: string
  status: BotStatus
  settings: DCABotSettings
  exchange: ExchangeEnum
  exchangeUUID: string
  workingShift: WorkingShift[]
  workingTimeNumber: number
  initialBalances: Asset
  currentBalances: Asset
  usdRate: number
  lastPrice: number
  lastUsdRate: number
  profit: {
    total: number
    totalUsd: number
  }
  profitToday: {
    start: number
    end: number
    totalToday: number
    totalTodayUsd: number
  }
  symbol: {
    symbol: string
    baseAsset: string
    quoteAsset: string
  }
  created?: Date
  public?: boolean
}

export enum DCADealStatusEnum {
  /** take profit is filled */
  closed = 'closed',
  /** base order is filled */
  open = 'open',
  /** send base order */
  start = 'start',
  /** error from base order */
  error = 'error',
  /** canceled by user */
  canceled = 'canceled',
}

export type GridFilterItem = {
  field?: string
  operator?: string
  value: string
  id?: number
}

export type LegacyGridFilterItem = {
  columnField?: string
  operatorValue?: string
  value: string
  id?: number
}

export type GridSortModel = {
  field?: string
  sort?: string
}

export type DataGridFilterInput = {
  page?: number
  pageSize?: number
  sortModel?: GridSortModel[]
  filterModel?: { items: GridFilterItem[]; linkOperator?: string }
}

export type DCADealsSettings = Pick<
  DCABotSettings,
  | 'ordersCount'
  | 'baseOrderSize'
  | 'baseOrderPrice'
  | 'useLimitPrice'
  | 'startOrderType'
  | 'tpPerc'
  | 'profitCurrency'
  | 'profitSplitBase'
  | 'baseOrderSize'
  | 'orderSize'
  | 'useTp'
  | 'useDca'
  | 'useSmartOrders'
  | 'activeOrdersCount'
  | 'volumeScale'
  | 'stepScale'
  | 'minimumDeviation'
  | 'step'
  | 'useSl'
  | 'slPerc'
  | 'trailingSl'
  | 'moveSL'
  | 'moveSLTrigger'
  | 'moveSLValue'
  | 'moveSLForAll'
  | 'trailingTp'
  | 'trailingTpPerc'
  | 'useMinTP'
  | 'minTp'
  | 'orderSizeType'
  | 'useMultiSl'
  | 'multiSl'
  | 'useMultiTp'
  | 'multiTp'
  | 'dealCloseCondition'
  | 'dealCloseConditionSL'
  | 'closeDealType'
  | 'futures'
  | 'coinm'
  | 'marginType'
  | 'leverage'
  | 'gridLevel'
  | 'useFixedTPPrices'
  | 'useFixedSLPrices'
  | 'fixedTpPrice'
  | 'fixedSlPrice'
  | 'dcaCondition'
  | 'dcaCustom'
  | 'closeByTimer'
  | 'closeByTimerUnits'
  | 'closeByTimerValue'
  | 'feeOrder'
  | 'comboTpBase'
  | 'comboSmartGridsCount'
  | 'comboUseSmartGrids'
  | 'comboActiveMinigrids'
  | 'useActiveMinigrids'
  | 'baseSlOn'
  | 'dcaVolumeBaseOn'
  | 'dcaVolumeMaxValue'
  | 'dcaVolumeRequiredChange'
  | 'closeOrderType'
  | 'dcaByMarket'
  | 'dcaExecution'
  | 'tpExecution'
  | 'slExecution'
> & {
  avgPrice: number
  changed: boolean
  /** Spec 250 — settings a person's edit left different from the bot's. */
  changedKeys?: string[]
  dcaIndicatorLevels?: DCAIndicatorLevel[]
  /**
   * Deal-only limit on an indicator / custom ladder, set by the deal's
   * "Change DCA levels" action. Unset = the full ladder. Spec `118`.
   */
  dcaLevelsCap?: number
  orderSizePercQty?: number
  slChangedByUser?: boolean
  updatedComboAdjustments?: boolean
}

export type ComboDealsSettings = DCADealsSettings &
  Pick<ComboBotSettings, 'gridLevel'> & { updatedComboAdjustments?: boolean }

export enum TrailingModeEnum {
  ttp = 'ttp',
  tsl = 'tsl',
}

export type ProfitLossStats = {
  drawdownPercent: number
  runUpPercent: number
  timeInProfit: number
  timeInLoss: number
  trackTime: number
  timeCountStart: number
  currentCount?: 'loss' | 'profit'
  unrealizedProfit: number
  usage: number
  maxUsage: number
  /** Fee-inclusive uPnL in USD (main-app spec 019 §5). */
  unrealizedProfitNet?: number
  /** Fee-inclusive P&L in percent (9.8 = 9.8 %). */
  unrealizedPercentNet?: number
  /** usage in USD + fee-inclusive uPnL. */
  valueUsd?: number
  /** When the stats worker last persisted these stats. */
  updatedAt?: Date
}

export type BlockOrder = { price: number; qty: number; side: OrderSideEnum }

export type Sizes = {
  base: number
  dca: number[]
  origBase: number
  origDca: number[]
  /**
   * The deal was opened reduced to the available balance
   * (`reduceToAvailableBalance`). While such a deal is open the bot opens no
   * other reduced deal: the available balance goes to one deal, not split.
   */
  reducedToAvailable?: boolean
  /**
   * The size multiplier an approval extension applied when the deal opened
   * (absent = 1). `base` / `dca` already hold the scaled deltas.
   */
  multiplier?: number
  /** what `multiplier` scaled: the base order only, or the whole deal */
  multiplierScope?: 'base' | 'whole'
  /**
   * Combo add / reduce funds (main-app spec 047): base added to (or, negative,
   * taken from) each DCA level, indexed like `dca`. Kept apart from `dca` so
   * it applies to every order-size type, including percent sizing, which
   * never read `dca`.
   */
  fundsDca?: number[]
  /**
   * Combo add / reduce funds: the same offsets for levels that had already
   * filled when the deal was scaled. They resize the level only when it is
   * placed again; the funds order already moved their share, so they are not
   * counted in the deal's balances or usage.
   */
  fundsDcaHeld?: number[]
}

export enum DCADealFlags {
  newMultiTp = 'newMultiTp',
  futuresPrecision = 'futuresPrecision',
  externalTp = 'externalTp',
  externalSl = 'externalSl',
  feeByAsset = 'feeByAsset',
  /**
   * Spec `277`. The deal's position was closed on the exchange without the bot
   * (a liquidation, a hand close, another tool); the close was booked from the
   * venue's own fills when they covered it.
   */
  closedExternally = 'closedExternally',
  /**
   * Spec `277`. Set with `closedExternally` when the venue's fills could not be
   * read or did not cover the deal: the deal's booked profit is NOT its real
   * result, which is unknown.
   */
  profitUnknown = 'profitUnknown',
}

export enum DCACloseTriggerEnum {
  combined = 'combined',
  manual = 'manual',
  tp = 'tp',
  sl = 'sl',
  webhook = 'webhook',
  api = 'api',
  trailing = 'trailing',
  liquidation = 'liquidation',
  auto = 'auto',
  bot = 'bot',
  timer = 'timer',
  indicator = 'indicator',
  base = 'base',
  /** Spec `501`: the exchange settled the delisted futures contract. */
  settlement = 'settlement',
}

export interface FundingHistoryEntry {
  time: number
  rate: number
  markPrice?: number
  /** Signed position held at the settlement */
  qty: number
  feeQuote: number
  feeUsd: number
}

export interface Funding {
  /** Cumulative funding in quote asset (signed; negative = paid by us) */
  total: number
  totalUsd: number
  /** Last processed fundingTime (ms) — dedup cursor */
  offset: number
  /** Last applied settlement time (ms) — UI "last funding" */
  lastTime: number
  /** Last 25 applied settlements (debug). */
  history?: FundingHistoryEntry[]
}

/**
 * Per-deal settings a `startDeal` webhook may carry, replacing the bot's own
 * value for that one deal. See `src/bot/signalDealOverrides.ts`.
 */
export type SignalDealOverrides = {
  /** Base order size, in the bot's own base-order unit. */
  baseOrderSize?: string
  /** Take profit, % from the deal's average price. */
  tpPerc?: string
  /** Stop loss distance, % from the deal's reference price (stored negative). */
  slPerc?: string
  /** Take profit at this price. DCA bots only. */
  tpPrice?: string
  /** Stop loss at this price. DCA bots only. */
  slPrice?: string
}

export interface DCADealsSchema extends SchemaI {
  action?: ActionsEnum
  /** Spec 408 §4.2: DCA levels trailing; nothing for them is on the exchange. */
  dcaTrail?: DcaTrail | null
  /** Spec 408 §4.2: trailing DCA levels being sent as chasing limits. */
  dcaChase?: DcaChase | null
  /**
   * Spec 408 §4.2: client order ids of chase orders cancelled for a re-price
   * after a part filled. A part is booked but is not a DCA level of its own:
   * the level counts once, on its last piece.
   */
  dcaChaseParts?: string[]
  /** Spec 408 §5: a trailing reduce funds being sent as a chasing limit. */
  reduceChase?: ReduceChase | null
  closeTrigger?: DCACloseTriggerEnum
  /**
   * Spec `267`. Base the close could not sell: the take profit ran short and
   * the venue refused the sweep of the rest for insufficient balance. Unset on
   * every close that sold everything.
   */
  unsoldBase?: number
  flags?: DCADealFlags[]
  balanceStart?: number
  cost?: number
  value?: number
  size?: number
  note?: string
  botId: string
  userId: string
  status: DCADealStatusEnum
  initialBalances: Asset
  currentBalances: Asset
  initialPrice: number
  lastPrice: number
  profit: {
    total: number
    totalUsd: number
    pureBase?: number
    pureQuote?: number
    gridProfit?: number
    gridProfitUsd?: number
  }
  feePaid?: {
    base?: number
    quote?: number
  }
  /** Per-asset fee ledger (spec 014 §2.1), gated behind
   *  `DCADealFlags.feeByAsset`. Inherited by `ComboDealsSchema`. */
  feeByAsset?: { asset: string; total: number; totalUsd: number }[]
  funding?: Funding
  avgPrice: number
  displayAvg: number
  commission: number
  createTime: number
  updateTime: number
  closeTime?: number
  levels: {
    all: number
    complete: number
  }
  usage: Usage
  assets: { used: Asset; required: Asset }
  settings: DCADealsSettings
  parentId: string | null
  childIds: string[]
  parent: boolean
  child: boolean
  gridBreakpoints: GridBreakpoint[]
  paperContext?: boolean
  type?: DCATypeEnum
  strategy: StrategyEnum
  exchange: string
  exchangeUUID: string
  symbol: {
    symbol: string
    baseAsset: string
    quoteAsset: string
  }
  bestPrice?: number
  trailingLevel?: number
  trailingMode?: TrailingModeEnum
  stats: ProfitLossStats
  tpSlTargetFilled?: string[]
  blockSl?: boolean
  tpHistory?: { id: string; qty: number; price: number }[]
  tpFilledHistory?: { id: string; qty: number; price: number }[]
  dynamicAr?: DynamicArPrices[]
  allowBaseProcess?: boolean
  pendingAddFunds?: (AddFundsSettings & { id: string })[]
  pendingReduceFunds?: (AddFundsSettings & { id: string })[]
  /** Add / reduce funds waiting for a price; nothing is on the exchange. */
  fundsTriggers?: FundsTrigger[]
  /**
   * Single position (spec 139): entries the deal holds, counting the base
   * order and one per adopted deal. Missing means 1.
   */
  positionEntries?: number
  /** Single position (spec 139 §4.3): ids of the deals adopted into this one. */
  adoptedIds?: string[]
  blockOrders?: BlockOrder[]
  funds?: {
    price: number
    qty: number
    /** The `addFundsId` of the order; not on entries of older engines. */
    id?: string
    /** Spec 165: this fill is the rest of a part-filled base order. */
    baseRemainder?: boolean
  }[]
  reduceFunds?: {
    price: number
    qty: number
  }[]
  ignoreLevels?: number[]
  /**
   * Spec 233: ladder levels the market ran past while they were not resting,
   * which the engine will not place (they lie on the near side of the last
   * fill). Recorded so the user is told and can execute one by hand
   * (`executeNextDcaLevel` with `missedLevel`). Absent or empty = none.
   */
  missedLevels?: { level: number; price: number; qty: number }[]
  /**
   * Spec 264: orders the venue refuses for sitting too far from the price
   * (its band, spec 258), held by the engine until the price comes within
   * range. Shown on the chart as where they will rest. Absent or empty = none.
   */
  heldOrders?: {
    side: string
    price: number
    qty: number
    typeOrder: string
    minigridId?: string | null
    dcaLevel?: number | null
    band: number
    since: number
  }[]
  /**
   * Spec 242 §4.5/§6.5: a split order in progress on this deal — the base
   * order (`entry`) or a take-profit / stop-loss close (`tp` / `sl`). Lets a
   * restarted bot resume it and lets the invariant sentinel see a stalled one.
   * Null or absent = none.
   */
  executionSplit?: {
    stage: 'entry' | 'tp' | 'sl'
    execution: OrderExecution
    sizes: number[]
    index: number
    triggerPrice: number
    startedAt: number
    updatedAt: number
    /** Quantity of the current slice still to execute. */
    remaining?: number
    /** The current slice's order, so a restart never sends it twice. */
    orderId?: string
    /** A manual add funds, not the base order's split. */
    funds?: boolean
    /**
     * Spec 543 — a take-profit split that sells nothing below the deal's
     * minimum profit. Absent on a split saved before this was recorded.
     */
    minProfit?: boolean
  } | null
  /**
   * Spec 242 §4.3: a bot-driven limit / chasing close in progress — when it was
   * first placed and its timeout. Null or absent = none.
   */
  closeExecution?: {
    mode: 'limit' | 'chase'
    triggerPrice: number
    startedAt: number
    timeoutSec: number
    repriceSec: number
    maxChasePerc?: number
    /** Spec 242 §4.3.1 — re-placements price from the top of the book. */
    book?: boolean
    /** Spec 249 — a manual limit close at the person's own price. */
    limitPrice?: number
    /** The close order on the book. */
    orderId?: string
    /** Spec 412 — the close of a trailing take profit. */
    trailTp?: boolean
    /** Spec 542 — has a minimum profit; absent when saved before it was kept. */
    minProfit?: boolean
  } | null
  isDeleted?: boolean
  feeBalance?: number
  moveSlActivated?: boolean
  /**
   * A moved stop loss only closes on a real crossing, so the engine has to
   * remember where the price was last seen relative to the moved level. True
   * once a tick has been observed on the profit side of it; the close fires on
   * the tick that crosses back. Persisted so a bot worker restart cannot turn a
   * profit lock into a market close at an arbitrary price.
   */
  moveSlArmed?: boolean
  /** Spec 272 §1.6: a stop loss armed only by the missing-condition default has seen a tick on its safe side. */
  defaultSlArmed?: boolean
  newBalance?: boolean
  sizes?: Sizes
  /** main-app spec 044 — absent unless the bot funded the deal itself. */
  botFunding?: DealFunding
  fundingHold?: DealFundingHold
  /**
   * Spec 044 beta gate: base funding (phases 2–3) was available to the user
   * when this deal was created. Everything the engine does for the deal
   * follows this stamp, never a later role read.
   */
  baseFundingBeta?: boolean
  fullFee?: number
  /**
   * Slippage of the deal's executed MARKET trades, written once when the deal
   * closes (`bot/orderSlippage.ts` `dealSlippage`). Absent on deals closed
   * before it was recorded and on deals where no MARKET trade counted; the
   * API computes those at read time.
   */
  slippage?: {
    quote: number
    bps: number | null
    orders: number
    reconstructed: boolean
    notional: number
  }
  /**
   * Written with `slippage` at close (present = the close-time cost facts are
   * recorded): true when at least one executed trade had no venue-reported
   * fee, so the books' fee figure includes the stored-rate estimate.
   */
  feesEstimated?: boolean
  fixSize?: number
  /**
   * What the `startDeal` webhook that opened this deal overrode (already
   * written into `settings`). Kept as the record of it, and because it is what
   * lets a non-terminal DCA deal use the fixed TP / SL prices in `settings`.
   */
  signalOverrides?: SignalDealOverrides
  orderSizeType?: OrderSizeTypeEnum
  tags?: string[]
  ac?: {
    before: number
    after: number
  }
  enterMarketPrice?: boolean
  eightySent?: number
  hundredSent?: number
  sellRemainder?: boolean
  /**
   * Spec 477. Executed quantity of each part-filled DCA order that the close
   * booked, because its take profit covered it. A later report of the order
   * sweeps only what it executed beyond this.
   */
  closeBookedParts?: { id: string; qty: number }[]
  parentBotId?: string
  /**
   * Why a deal that exists has never been opened.
   *
   * A deal row is created BEFORE its opening (base) order reaches the venue, so
   * a venue refusal leaves the deal sitting in `start` with no orders and
   * nothing at all on it saying why. The only trace was a
   * bot-level warning in the notification bell, which names neither the deal nor
   * the symbol and is coalesced across hours, so a user looking at the stuck
   * deal could not connect the two. See `markDealStartBlocked` in `dcaHelper`.
   *
   * Set whenever the venue (or one of our own pre-send guards standing in for
   * it) refuses the opening order; cleared the moment one is accepted. Purely
   * descriptive — it never changes deal status, and must not: the Binance
   * Quantitative Rules (-4400) path is deliberately non-erroring because
   * re-hitting the venue during a restriction escalates the penalty.
   */
  startBlocked?: DealStartBlock
  /**
   * An order of this OPEN deal the exchange keeps refusing, and that the bot
   * keeps trying to place (spec 396). The deal-level counterpart of the bot's
   * `error` status: a multi-pair bot's error otherwise did not say which deal
   * it was about, and the deal itself read as healthy. Set by
   * `markDealOrderBlocked`; cleared level by level as each refused level is
   * accepted, given up or no longer wanted. Descriptive only: it never
   * changes deal status.
   */
  orderBlocked?: DealOrderBlock
  /**
   * A trailing TAKE PROFIT close the exchange refused, and what the engine is
   * doing about it. Spec `050`.
   *
   * When the trail fires the deal is in profit, and that profit lasts only as
   * long as the price does — so a refusal the venue owns (a lockout, a
   * rate-limit ban, a 5xx) is retried on a progressive backoff rather than
   * abandoned. This field is what makes that retry real rather than a timer in
   * one worker's memory: it carries the deadline across a restart, and it is
   * also the only "a trailing close is in flight" statement that survives one
   * (`closeBySl` does not — it lives on the `FullDeal` wrapper, not here).
   *
   * `retrying` suppresses every other close path for this deal, so it is
   * deliberately self-releasing: see `isTrailingRetryPending`. `paused` means
   * the budget is spent, the trail is disarmed and the user has been told; it
   * suppresses nothing, and it is cleared the moment the trail re-arms.
   *
   * Descriptive only — it never changes deal status.
   */
  trailingClose?: TrailingCloseRetry
  /**
   * Spec 375 §1.5 — a spot SHORT stop-loss buy-back the venue refused for
   * balance and the retry it is waiting on: `at` when the latest refusal was
   * seen, `next` when the stop loss may fire again, `attempt` the count in the
   * current backoff run. Cleared when a stop-loss close is accepted or the
   * deal closes. Descriptive only — the retry itself is driven by the backoff.
   */
  slRefusedAt?: { at: number; next: number; attempt: number }
  /**
   * Spec 015 §7 — set only for a deal that zeroed its TP quantity gross-up
   * (spec §2, `quantityFeeIsThirdAssetOnly`) and had that real-fee-sized TP
   * rejected by the venue in a way that looks size-shaped. `pending` is
   * diagnostic only (does not change any TP's size yet); `confirmed` — set
   * only once the SAME TP resent at the account-rate size then succeeds —
   * is the one piece of evidence the real-fee assumption, not something
   * else, was the problem, and gates every subsequent TP build for this
   * deal straight to the account-rate size.
   */
  feeSizingFallback?: FeeSizingFallback
}

/**
 * Spec 015 §7.3. Sibling to `DealStartBlock`, not a reuse of it — that field
 * is hard-scoped to the opening order by its own comment.
 */
export type FeeSizingFallback = {
  status: 'pending' | 'confirmed'
  /** ms epoch when the real-fee attempt was first rejected and classified. */
  since: number
  /** ms epoch when the estimated-fee resend then succeeded. */
  confirmedAt?: number
  /** The classified rejection reason, verbatim. */
  reason: string
  /** clientOrderId of the real-fee attempt that got rejected. */
  triggeredByOrderId: string
}

/**
 * A refused trailing take-profit close and the retry the engine scheduled for
 * it — see `DCADealsSchema['trailingClose']` and `bot/dca/trailingCloseRetry`.
 */
export type TrailingCloseRetry = {
  /**
   * `retrying` — an attempt is due at `nextAttempt`; nothing else may close
   * this deal. `paused` — the budget is spent, the trail is disarmed, and it
   * will not arm again until price crosses back over the arming line.
   */
  status: 'retrying' | 'paused'
  /** Failed close attempts in this run, the initial one included. */
  attempts: number
  /** ms epoch of the first refusal in this run. */
  since: number
  /** ms epoch of the most recent refusal. */
  lastAttempt: number
  /** ms epoch the next attempt is due. `retrying` only. */
  nextAttempt?: number
  /** The venue's own rejection text, verbatim. */
  reason: string
  /**
   * `paused` only: a tick has been observed on the far side of the arming
   * line, so the tick that crosses back re-arms the trail. Persisted because
   * a crossing is an event, and a restart must not forget one was earned.
   */
  rearmReady?: boolean
}

/**
 * The reason a created deal's opening order has not been accepted by the venue.
 * Descriptive only — see `DCADealsSchema['startBlocked']`.
 */
export type DealStartBlock = {
  /**
   * User-facing reason. The venue's own text, replaced by the subType's
   * `userMessage` when an operator has configured a clearer one
   * (`boterrorsubtypes`, admin-managed) so this reads the same as the
   * notification for the same condition.
   */
  reason: string
  /** Bot-error subType the reason classified as, e.g. `Exchange rules`. */
  subType?: string
  /** ms epoch of the first refusal in this run of refusals. */
  since: number
  /** ms epoch of the most recent refusal. */
  lastAttempt: number
  /** How many opening attempts have been refused since `since`. */
  attempts: number
  /**
   * ms epoch when the restriction is expected to lift, where the venue grades
   * it and we can compute it (Binance Quantitative Rules cooldowns). Absent for
   * refusals with no known end.
   */
  retryAfter?: number
  /** Restriction scope where the venue distinguishes one, e.g. `account`. */
  scope?: string
  /** Restriction level where the venue grades one (Binance QR 1 | 2 | 3). */
  level?: number
}

/**
 * An order of an open deal the exchange refuses (spec 396). Descriptive only —
 * see `DCADealsSchema['orderBlocked']`.
 */
export type DealOrderBlock = {
  /** User-facing reason (the bot message for the most recent refusal). */
  reason: string
  /** Bot-error subType, e.g. `Not enough balance`. */
  subType?: string
  /** The refused order's role: `DCA`, `grid`, `take profit`, … */
  orderType?: string
  /** BUY | SELL of the most recent refusal. */
  side?: string
  /** Limit price of the most recent refusal, when it has one. */
  price?: number
  /** ms epoch of the first refusal while any level stayed refused. */
  since: number
  /** ms epoch of the most recent refusal. */
  lastAttempt: number
  /** Refusals counted since `since`. */
  attempts: number
  /** The refused levels still outstanding (internal keys). */
  levels: string[]
}

export enum AddFundsTypeEnum {
  fixed = 'fixed',
  perc = 'perc',
}

export type AddFundsSettings = {
  qty: string
  useLimitPrice: boolean
  limitPrice?: string
  asset: OrderSizeTypeEnum
  type?: AddFundsTypeEnum
  /**
   * The rest of a base order that opened its deal part-filled, resting as a
   * LIMIT on a bot that may not enter at market. Spec `111`.
   */
  baseRemainder?: boolean
  /** That base order's requested quantity, for "filled of total". */
  baseTotal?: string
  /** A single-position entry (spec 139 §3.3), not a user's add-funds. */
  positionEntry?: boolean
  /**
   * Combo: the deal's position in base when the add/reduce order was sent. The
   * fill scales the deal by `1 ± executed / positionBase`.
   */
  positionBase?: number
  /**
   * How a manual add is placed (Add funds dialog). `chase` and `split` run
   * through the deal's slice runner; `limit` / `market` / absent keep the
   * plain `useLimitPrice` order. Add funds on DCA deals only.
   */
  execution?: OrderExecution | null
  /** Set by the slice runner on the orders it sends. Never stored. */
  slice?: boolean
  /**
   * Spec 408 §5: the `reduceFundsId` the reduce chase chose for this order,
   * saved before the send so a restart knows its pending entry. Never stored.
   */
  fundsId?: string
  /**
   * Add / reduce funds that waits for a price instead of resting on the
   * exchange: nothing is reserved until price reaches it, then the funds are
   * added with `execution` (market, chasing limit or split). Not with a limit.
   */
  triggerPrice?: string
}

/**
 * An add / reduce funds held by the bot until price reaches `triggerPrice`.
 * `direction` is fixed when it is armed: `down` fires at or below the price,
 * `up` at or above it, so a dip buy and a breakout buy are told apart.
 */
export type FundsTrigger = {
  id: string
  kind: 'add' | 'reduce'
  /** 0 = no price to wait for (spec 408: trailing starts at once) */
  triggerPrice: number
  direction: 'down' | 'up'
  createdAt: number
  settings: AddFundsSettings
  /** Spec 408: trailing add / reduce funds */
  trail?: FundsTriggerTrail
}

export interface ComboDealsSchema extends DCADealsSchema {
  /**
   * Spec 408 §6.3: an armed combo trailing take profit, in NET PROFIT %
   * (not a price, so it is kept apart from `trailingLevel` / `bestPrice`,
   * which readers draw as prices). Absent / null = not armed.
   */
  comboTrail?: ComboTrail | null
  /**
   * Spec 578: the nearest closing grid price kept off the exchange because the
   * take profit closes the deal before it. 0 / absent = nothing held.
   */
  gridTpHold?: number
  botId: string
  userId: string
  status: DCADealStatusEnum
  initialBalances: Asset
  currentBalances: Asset
  feeBalance?: number
  moveSlActivated?: boolean
  initialPrice: number
  lastPrice: number
  profit: {
    total: number
    totalUsd: number
    pureBase?: number
    pureQuote?: number
    gridProfit?: number
    gridProfitUsd?: number
  }
  feePaid?: {
    base?: number
    quote?: number
  }
  /** Per-asset fee ledger (spec 014 §2.1), gated behind
   *  `DCADealFlags.feeByAsset`. */
  feeByAsset?: { asset: string; total: number; totalUsd: number }[]
  funding?: Funding
  avgPrice: number
  displayAvg: number
  commission: number
  createTime: number
  updateTime: number
  closeTime?: number
  levels: {
    all: number
    complete: number
  }
  usage: Usage
  assets: { used: Asset; required: Asset }
  settings: ComboDealsSettings
  paperContext?: boolean
  strategy: StrategyEnum
  exchange: string
  exchangeUUID: string
  symbol: {
    symbol: string
    baseAsset: string
    quoteAsset: string
  }
  stats: ProfitLossStats
  lastFilledLevel?: number
  totalAssetAmount?: number
  pendingAddFunds?: (AddFundsSettings & { id: string })[]
  funds?: {
    price: number
    qty: number
    /** Combo add funds: the funds id of the fill (main-app spec 047). */
    id?: string
  }[]
  /** Combo add / reduce funds: the scale factor of each executed change. */
  fundsScale?: { id: string; k: number; time: number }[]
  /**
   * Combo add / reduce funds: the id of a change that is booked but whose
   * book rebuild has not finished. Written with the booking, cleared once the
   * rebuilt book is in the restart snapshots; a restart that finds it loads
   * the deal from the database and rebuilds the book (main-app spec 047).
   */
  comboFundsRebuild?: string | null
  /**
   * Combo add / reduce funds: the change's order as sent — its client id and
   * the position it was sized on — written before the send and cleared with
   * `comboFundsRebuild`. The fill is booked against this position whichever
   * path reports it first, a restart included (main-app spec 047).
   */
  comboFundsRequest?: {
    id: string
    clientOrderId: string
    direction: 'add' | 'reduce'
    positionBase: number
    k: number
  } | null
  transactions?: {
    buy: number
    sell: number
  }
}

export interface ComboProfitSchema extends SchemaI {
  profit: {
    total: number
    totalUsd: number
  }
  userId: string
  botId: string
  updateTime: number
  paperContext: boolean
  isDeleted?: boolean
}

export type CleanComboProfitSchema = ExcludeDoc<ComboProfitSchema>

export enum ComboMinigridStatusEnum {
  active = 'active',
  range = 'range',
  closed = 'closed',
}

export interface ComboMinigridSchema extends SchemaI {
  botId: string
  userId: string
  dealId: string
  dcaOrderId: string
  grids: { buy: number; sell: number }
  status: ComboMinigridStatusEnum
  initialBalances: Asset
  currentBalances: Asset
  initialPrice: number
  realInitialPrice: number
  lastPrice: number
  lastSide: OrderSideEnum
  profit: {
    total: number
    totalUsd: number
    pureBase?: number
    pureQuote?: number
  }
  /** Per-asset fee ledger (spec 014 §2.1), gated behind
   *  `DCADealFlags.feeByAsset` (read off the owning deal). */
  feeByAsset?: { asset: string; total: number; totalUsd: number }[]
  feePaid?: {
    base?: number
    quote?: number
  }
  avgPrice: number
  createTime: number
  updateTime: number
  closeTime?: number
  assets: { used: Asset; required: Asset }
  paperContext?: boolean
  exchange: string
  exchangeUUID: string
  symbol: {
    symbol: string
    baseAsset: string
    quoteAsset: string
  }
  settings: {
    topPrice: number
    lowPrice: number
    levels: number
    budget: number
    sellDisplacement: number
    profitCurrency: Currency
    orderFixedIn: Currency
  }
  transactions: {
    buy: number
    sell: number
  }
  lockClose: boolean
  /**
   * Combo add / reduce funds (main-app spec 047): the deal's `fundsScale` ids
   * this minigrid's budget has been scaled by.
   */
  appliedFundsScale?: string[]
  /**
   * Why the engine closed it when that is not a trade: `duplicate` — a
   * second open minigrid of the same rung, closed on load (main-app spec 047
   * §2.3.9). Such a minigrid never stands for its rung being closed.
   */
  closeReason?: string
}

export type CleanComboMinigridSchema = ExcludeDoc<ComboMinigridSchema>

export type GridBreakpoint = {
  price: number
  displacedPrice: number
}
export type CleanDCADealsSchema = ExcludeDoc<DCADealsSchema>

export type CleanComboDealsSchema = ExcludeDoc<ComboDealsSchema>
export type UserToken = {
  // The session token itself. Absent on rows written with
  // SESSION_TOKEN_WRITE_PLAINTEXT off; match rows through sessionTokenHash.ts.
  token?: string
  // Hex SHA-256 of the session token. Absent on rows written before it existed.
  tokenHash?: string
  expiredAt: number
  createdAt: number
  // Login method that minted this token ('web' | 'email' | OAuth type | 'admin'
  // for admin impersonation | 'demo'). Absent on very old rows.
  source?: string
  // Device context captured at login, for the user's session list.
  ip?: string
  userAgent?: string
  // Session version stamped on a row that survived a "sign out the others"
  // write; overrides the token's own `tv` claim (see sessionVersion.ts).
  tv?: number
  // Mongoose stamps an ObjectId on each array sub-document at runtime; used as
  // the stable id when listing / revoking an individual session.
  _id?: { toString(): string }
}
export type UserData = {
  id: string
  username: string
  passwordHash: string
  tokens: UserToken[]
  exchange: ExchangeInUser[]
  timezone: string
  demo?: boolean
}
export type OrderData = {
  userId: string
  botId: string
  id: string
  clientOrderId: string
  cummulativeQuoteQty: string
  executedQty: string
  icebergQty: string
  isWorking: boolean
  orderId?: number
  origQty: string
  price: string
  side: string
  status: string
  stopPrice: string
  symbol: string
  time: number
  timeInForce: string
  type: string
  updateTime: number
  exchange: ExchangeEnum
  exchangeUUID: string
  typeOrder: TypeOrder
}

export interface BaseSchema {
  created?: Date
  updated?: Date
  _id: any
  __v?: number
}

export type ExcludeDoc<T> = Omit<T, keyof Omit<Document, 'id'>> & BaseSchema

export interface SchemaI extends Document, BaseSchema {
  created?: Date
  updated?: Date
  _id: any
  __v?: number
}

export enum CoinbaseKeysType {
  legacy = 'legacy',
  cloud = 'cloud',
}

export enum OKXSource {
  my = 'my',
  app = 'app',
  com = 'com',
}

/** Tri-state: "we could not find out" must never be read as "no". */
export type KeyPermissionState = 'yes' | 'no' | 'unknown'

/**
 * What the exchange says a connection's API key is allowed to do, as last
 * observed. Mirrors `KeyPermissions` in exchange-connector's core — the
 * connector reports, main-app decides and stores.
 *
 * Recorded because Gainium only ever needs read + trade and never withdrawal,
 * yet nothing used to verify that a stored key was actually limited that way.
 * This is the record that turns that assumption into something we can report
 * on and act on.
 */
export type ExchangeKeyPermissions = {
  /** Can this key move funds off the exchange? Gainium never needs this. */
  withdraw: KeyPermissionState
  /** Internal (same-exchange) transfers. Gainium never calls one. */
  transfer: KeyPermissionState
  /** Whether the key is pinned to an IP allowlist. */
  ipRestricted: KeyPermissionState
  ips?: string[]
  /** Raw permission text for admin forensics. Never contains the key. */
  detail?: string
  /**
   * ms epoch of the observation. Load-bearing, not decorative: a user can
   * enable withdrawal on a key that already passed verification, so a reading
   * is only meaningful together with its age.
   */
  checkedAt: number
}

/**
 * Marks a credential the operator has asked the user to replace, and tracks the
 * in-app notice that asks for it. Set once by an out-of-band backfill, cleared
 * the moment the stored key/secret actually changes.
 *
 * Deliberately NOT derived at read time: the flag records an operator decision
 * plus the fact that the user has (or has not) acted on it, and neither is
 * recoverable from the connection itself. `lastUpdated` cannot stand in for the
 * latter — `updateStatus` and `setHedge` bump it without touching the
 * credential.
 */
export type ExchangeRotationFlag = {
  /** ms epoch the backfill flagged this connection. Written once, never again. */
  flaggedAt: number
  /**
   * ms epoch the stored credential actually changed. Absent = still on the
   * exposed key. Presence, not truthiness of any other field, is what stops
   * the nudge.
   */
  clearedAt?: number
  /**
   * How many nudges this user has been shown, 0..5. Kept in lockstep across
   * every still-flagged connection of the user (the nudge is per USER, not per
   * connection — one key is commonly stored as up to 6 per-market legs), so the
   * per-user value is the MAX over them. Writing all of them keeps a partial
   * write safe.
   */
  noticesSent?: number
  /** ms epoch of the last nudge. Same per-user lockstep as `noticesSent`. */
  lastNoticeAt?: number
}

export type ExchangeInUser = {
  provider: ExchangeEnum
  name: string
  key: string
  secret: string
  passphrase?: string
  uuid: string
  hedge?: boolean
  notAllowedToDelete?: boolean
  linkedTo?: string
  status?: boolean
  lastUpdated?: number
  keysType?: CoinbaseKeysType
  okxSource?: OKXSource
  zeroFee?: boolean
  subaccount?: boolean
  bybitHost?: BybitHost
  affiliate?: boolean
  /**
   * Last observed key permissions. Absent on connections added before this
   * existed and on any key we could not read — absence means "never checked",
   * which is NOT the same as "safe".
   */
  keyPermissions?: ExchangeKeyPermissions
  /**
   * Set only on credentials an operator has flagged for replacement and which
   * have not been replaced since. Absent unless a backfill set it — no
   * self-hosted install has one.
   */
  rotationFlag?: ExchangeRotationFlag
  /**
   * Hyperliquid only: where the connection's API (agent) wallet stands —
   * address, expiry and the state of the expiry notices. Absent until the
   * cloud expiry sync or a credential change reads it.
   */
  hlAgent?: ExchangeHlAgent
  /**
   * Agent-wallet venues other than Hyperliquid (Aster): the same reading as
   * `hlAgent`, kept venue-agnostic. Absent until the cloud expiry sync or a
   * credential change reads it.
   */
  agent?: ExchangeHlAgent
  /**
   * Builder-fee venues only (`unlimitedTradingExchanges` = 'builderFee'):
   * whether the wallet's approval still covers our builder fee. Absent until
   * the cloud re-check reads it.
   */
  builderFee?: ExchangeBuilderFee
}

/**
 * The periodic re-read of a wallet's builder-fee approval. Fees are in the
 * venue's own unit (Hyperliquid: tenths of a basis point, 70 = 0.07%).
 */
export type ExchangeBuilderFee = {
  /** What the wallet approves for our builder now; null = could not read. */
  approved?: number | null
  /** What this connection's orders carry. */
  required?: number
  state?: 'ok' | 'low' | 'unknown'
  checkedAt?: number
  /** First reading below `required` in the current episode; null when ok. */
  lowSince?: number | null
  /** Notices sent in the current episode (0 = none). */
  noticesSent?: number
  lastNoticeAt?: number
}

export type ExchangeHlAgent = {
  address?: string
  walletHash?: string
  /**
   * Hash of the account that approves this connection's agents: the wallet,
   * or its master when the wallet is a sub-account. Connections sharing it
   * share one Gainium agent, so a renewal must update all of them.
   */
  ownerHash?: string
  state?: 'active' | 'expired' | 'missing' | 'gone' | 'master' | 'unknown'
  expiresAt?: number | null
  checkedAt?: number
  /** The `expiresAt` the notice ladder below belongs to. */
  noticeFor?: number | null
  /** Last ladder rung sent, in days before expiry (negative = after). */
  noticeStage?: number | null
  lastNoticeAt?: number
  /**
   * Why an `unknown` reading could not be read, when that is not about the
   * account: `route-missing` = the exchange connector has no agent route yet.
   * Absent on every other reading.
   */
  unknownReason?: 'route-missing' | null
}

export interface FavoritePairsSchema extends SchemaI {
  provider: ExchangeEnum
  userId: string
  pairs: string[]
}

export interface FavoriteIndicatorPreset {
  indicator: IndicatorEnum
  /** JSON object of the indicator's own settings, as the user saved them */
  params: string
}

export interface FavoriteIndicatorsSchema extends SchemaI {
  userId: string
  indicators: IndicatorEnum[]
  presets?: FavoriteIndicatorPreset[]
}

export enum APIPermission {
  read = 'read',
  write = 'write',
}

export type LargeAccountContextStatsDoc = {
  activeBots: number
  openDeals: number
  terminalBots: number
  autoActive: boolean
  computedAt: Date
}

export interface UserSchema extends SchemaI {
  username: string
  password: string
  bigAccount?: boolean
  largeAccountOverride?: 'auto' | 'on' | 'off'
  largeAccountOverrideBy?: 'user' | 'admin' | null
  largeAccountOverrideAt?: Date
  largeAccountStats?: {
    live?: LargeAccountContextStatsDoc
    paper?: LargeAccountContextStatsDoc
  }
  tokens: UserToken[]
  // Per-user session version; absent = 0 (see sessionVersion.ts).
  tokenVersion?: number
  exchanges: ExchangeInUser[]
  timezone: string
  weekStart?: string
  theme?: ThemeModeEnum
  /** Dashboard reporting fiat; USD when unset. */
  reportingCurrency?: string
  picture?: string
  name?: string
  lastName?: string
  paperContext?: boolean
  apiKeys?: {
    _id?: string
    secret: string
    created: Date
    expired: Date
    permission: APIPermission
    paperContext?: boolean
    botId?: string
    /** Set when this key was minted for an OAuth grant (a "connected app").
     *  Such keys are managed under Settings → Connected apps, not the regular
     *  API Keys list, so the UI filters them out there. */
    oauthClientId?: string
  }[]
  shouldOnBoard?: boolean
  shouldOnBoardExchange?: boolean
  onboardingSteps: {
    signup: boolean
    liveExchange: boolean
    deployLiveBot: boolean
    earnProfit: boolean
  }
  last_active?: Date
  displayName?: string | null
  ips?: {
    ip?: string
    userAgent?: string
    location?: { country?: string; city?: string }
    created?: Date
    updated?: Date
  }[]
  videos?: { id: string; watch80?: boolean; closed?: boolean }[]
  licenseKey?: string
}

export interface BotEventSchema extends SchemaI {
  botId: string
  botType: BotType
  userId: string
  event: string
  description?: string
  metadata?: any
  paperContext: boolean
  type?: MessageTypeEnum
  deal?: string
  symbol?: string
}

/** Who made a bot/deal settings change (change trail). */
export type ChangeTrailActorType =
  | 'user'
  | 'ai'
  | 'api'
  | 'webhook'
  | 'system'
  /** the owner, from a linked Telegram chat */
  | 'telegram'

export type ChangeTrailActor = {
  type: ChangeTrailActorType
  runId?: string
  messageId?: string
  decisionId?: string
}

export type ChangeTrailAction =
  | 'update_settings'
  | 'reset_settings'
  | 'close_deal'
  | 'add_funds'
  | 'reduce_funds'
  | 'revert'
  /** a deal opened with a size multiple set by an extension */
  | 'open_deal'
  /** a bot start / stop request */
  | 'start_bot'
  | 'stop_bot'
  /** a bot reload (the dashboard's Restart) */
  | 'restart_bot'
  /** a terminal deal split into several deals (spec 447) */
  | 'split_deal'

/**
 * Per-call overrides for the change-trail entry an API-layer entry point
 * writes. `action` replaces the default (`update_settings`) — e.g. `revert`
 * when the change restores earlier values; `reason` is stored as given.
 */
export type ChangeTrailOptions = {
  action?: ChangeTrailAction
  reason?: string
  /**
   * How the bot's own settings-change event is written (main-app spec 638):
   * its title, a change made outside the bot's settings, or not at all. Not
   * part of the change trail.
   */
  event?: { title?: string; extra?: string; skip?: boolean }
}

export type ChangeTrailChange = {
  path: string
  before?: unknown
  after?: unknown
}

/**
 * One bot or deal settings change, by any actor. Append-only audit record,
 * kept 365 days (TTL). Written best-effort: a failed write never blocks the
 * change it describes.
 */
export interface ChangeTrailSchema extends SchemaI {
  userId: string
  botId: string
  botType: BotType
  dealId?: string
  scope: 'bot' | 'deal'
  action: ChangeTrailAction
  actor: ChangeTrailActor
  changes: ChangeTrailChange[]
  reason?: string
  paperContext: boolean
}

export interface ReconcileSweepSchema extends SchemaI {
  botId: string
  botType: BotType
  userId: string
  exchange: string
  exchangeUUID: string
  paperContext: boolean
  pair?: string
  /** Number of fills the sweep recovered in this catch (the log's "caught N"). */
  missedFills: number
}

/**
 * One action of the DCA over-close bound (spec `384` §6): a closing order cut
 * to what the deal has left (`trim`) or not sent because nothing is left
 * (`refuse`). Sizes are in `unit`; quantities are in base.
 */
export interface OverCloseGuardSchema extends SchemaI {
  action: 'trim' | 'refuse'
  userId: string
  botId: string
  botType: BotType
  dealId: string
  exchange: string
  exchangeUUID: string
  paperContext: boolean
  symbol: string
  clientOrderId: string
  side: string
  typeOrder?: string
  unit: 'base' | 'quote'
  /** The order's quantity as asked. */
  requestedQty: number
  /** The quantity sent: the cut quantity, or 0 when refused. */
  allowedQty: number
  /** The order's size in `unit`. */
  size: number
  /** What the entries opened, in `unit`. */
  position: number
  /** What closing rows already moved or are committed to move, in `unit`. */
  closed: number
  /** `position - closed`, in `unit`. */
  cap: number
  entryOrderIds: string[]
  closeOrderIds: string[]
}

/**
 * One funding trade the bot placed itself to acquire an asset its orders
 * consume (main-app spec 044 §3.2): the cost basis of base the bot bought, so
 * a deal whose base is all bot-sourced can report an honest account result.
 * `consumed` records each order that later sold out of the lot.
 */
export interface FundingLotSchema extends SchemaI {
  userId: string
  exchange: ExchangeEnum
  exchangeUUID: string
  botId: string
  botType: BotType
  dealId?: string
  symbol: string
  /** The asset acquired. */
  asset: string
  side: OrderSideEnum
  qty: number
  price: number
  fee?: number
  feeAsset?: string
  orderId: string
  clientOrderId: string
  /** `qty` not yet consumed by a later sell. */
  remaining: number
  consumed: { orderId: string; qty: number; price: number; time: number }[]
  paperContext: boolean
}

// One Binance Futures Quantitative Rules (-4400) cooldown event. Written by the
// bot engine's QuantRulesGuard when a NEW cooldown (or escalation) is detected;
// read by the getQuantRulesStatus GraphQL query, admin-app, and the dashboard.
// Collection name is pinned all-lowercase ('quantrulesevents') — external
// readers depend on exactly this literal (mongoose lowercasing gotcha).
export interface QuantRulesEventSchema extends SchemaI {
  userId: string
  exchangeUUID: string
  exchange?: string
  /** null/absent for account-scope (level 3) events. */
  symbol?: string
  scope: 'symbol' | 'account'
  level: 1 | 2 | 3
  until: Date
  violationCount24h?: number
  botId?: string
  botType?: string
  dealId?: string
  reason?: string
}

export type CleanBotEventSchema = ExcludeDoc<BotEventSchema>

export type ClearUserSchema = ExcludeDoc<UserSchema>

export interface TransactionSchema extends SchemaI {
  updateTime: number
  side: typeof BUY | typeof SELL
  amountBaseBuy: number
  amountQuoteBuy: number
  amountBaseSell: number
  amountQuoteSell: number
  amountFreeBaseBuy: number
  amountFreeQuoteBuy: number
  amountFreeBaseSell: number
  amountFreeQuoteSell: number
  priceBuy: number
  priceSell: number
  idBuy: string
  idSell: string
  feeBase: number
  feeQuote: number
  profitBase: number
  profitQuote: number
  botId: string
  userId: string
  symbol: string
  baseAsset: string
  quoteAsset: string
  profitCurrency: string
  profitUsdt: number
  freeProfitUsd: number
  paperContext?: boolean
  cummulativeProfitBase?: number
  cummulativeProfitQuote?: number
  cummulativeProfitUsdt?: number
  executor?: string
  index?: string
  isDeleted?: boolean
  pureBase?: number
  pureQuote?: number
  pureFeeBase?: number
  pureFeeQuote?: number
}

export interface ComboTransactionSchema extends TransactionSchema {
  dealId?: string
  minigridId?: string
}

export type ClearComboTransactionSchema = ExcludeDoc<ComboTransactionSchema>
export type ClearTransactionSchema = ExcludeDoc<TransactionSchema>
type Level = {
  buy: number
  sell: number
}
export type Asset = {
  base: number
  quote: number
}

export type MultiAssets = {
  base: Map<string, number>
  quote: Map<string, number>
}

export enum BotProgressCodeEnum {
  placeSwap = 'Place swap order',
  placeOrder = 'Place order',
  cancelOrder = 'Cancel order',
  placeStop = 'Waiting stop order to fill',
}

export interface MainBot<T = BaseSettings> extends SchemaI {
  locked?: boolean
  unrealizedProfit?: number
  pendingClose?: boolean
  pendingCloseTime?: number
  userId: string
  status: BotStatusEnum
  previousStatus?: BotStatusEnum
  statusReason?: string
  /** Cold-store flag (design phase 3). True once the bot's orders/transactions
   *  have been copy-verify-deleted to ClickHouse: the bot is then READ-ONLY /
   *  one-way and its history reads route to CH. Absent/false = grandfathered. */
  coldArchived?: boolean
  showErrorWarning?: 'error' | 'warning' | 'none'
  exchange: ExchangeEnum
  exchangeUUID: string
  settings: T
  workingShift: WorkingShift[]
  workingTimeNumber: number
  profit: {
    total: number
    totalUsd: number
    freeTotal: number
    freeTotalUsd: number
    pureBase?: number
    pureQuote?: number
  }
  funding?: Funding
  profitByAssets?: { asset: string; total: number; totalUsd: number }[]
  profitToday: {
    start: number
    end: number
    totalToday: number
    totalTodayUsd: number
  }
  uuid: string
  progress?: {
    stage: number
    total: number
    text: BotProgressCodeEnum
    isAllowedToCancel: boolean
  } | null
  paperContext?: boolean
  isDeleted?: boolean
  deleteTime?: Date
  exchangeUnassigned?: boolean
  parentBotId?: string
  vars?: BotVars | null
  /** Spec 406: the coin list a multi-pair DCA/Combo bot follows. */
  pairSource?: BotPairSource | null
  notEnoughBalance?: {
    orders?: Record<string, number>
    thresholdPassed?: boolean
    thresholdPassedTime?: number
    /** Key-scheme version of `orders`. Bumped when
     *  `getNotEnoughOrdersIdByOrder` changes shape so stale counters keyed by
     *  the old scheme are discarded instead of lingering forever. */
    keyVersion?: number
    /** Smallest order size (in the same `required` units the guard compares)
     *  the VENUE has actually refused for funds on each counter key. The key
     *  is `symbol@side`, which deliberately collapses orders of very different
     *  notionals onto one counter, so affordability has to be carried
     *  separately: a 5 USD grid order succeeding says nothing about the 35 USD
     *  DCA order the venue keeps refusing. */
    refusedRequired?: Record<string, number>
    /** LARGEST order size the VENUE has refused for funds on each counter key.
     *  `refusedRequired` (the smallest) is the right floor for deciding what to
     *  SUPPRESS — anything at least that big is suspect. It is the wrong floor
     *  for deciding what may CLEAR the guard, because the smallest refusal is
     *  itself just a transient dip: once a ~37 USD grid order has been refused
     *  once, every ordinary ~37 USD grid fill on that key clears a counter that
     *  only the 262 USD DCA order can raise. Retiring the guard takes proof
     *  at the size that is actually being refused, so that decision reads this
     *  one. Additive-only field. */
    refusedRequiredMax?: Record<string, number>
    /** When this bot last dropped a key's cooldown because the account's
     *  free balance came to cover it (spec 418), epoch ms per counter key.
     *  Read by the 418 invariant. Additive-only field. */
    clearedOnBalanceAt?: Record<string, number>
  }
  share?: boolean
  shareId?: string
  cost?: number
}

export type BotVars = {
  list: string[]
  paths: { path: string; variable: string }[]
}

export type CleanMainBot = ExcludeDoc<MainBot>
export type PositionInBot = {
  side: PositionSide
  qty: number
  price: number
}
export interface BotSchema extends MainBot<BotSettings> {
  /** Grid bots have no dcaBot/comboBot-style `flags` field today (spec 014 §3). */
  flags?: string[]
  /** Ids of the out-of-band corrections already applied (grid
   * `applyProfitCorrection`, core spec 284, and `correctBookedSinceBaseline`);
   * a repeat is a no-op. */
  profitCorrections?: string[]
  /** Per-asset fee ledger (spec 014 §2.1) — one entry per asset a fee was ever
   *  observed to be paid in, gated behind `BotFlags.feeByAsset`. */
  feeByAsset?: { asset: string; total: number; totalUsd: number }[]
  /** Running base/quote fee total, updated on every transaction (spec 014
   *  §2.5) — grid has no "close" to finalize a total at the way DCA/combo
   *  deals do, so this stays live for as long as the bot runs. */
  feePaid?: { base: number; quote: number }
  /** Spec 015 §7.3 — bot-level (grid has no deal to hang this on). */
  feeSizingFallback?: FeeSizingFallback
  initialPrice: number
  initialPriceFrom?: InitialPriceFromEnum
  initialPriceStart?: number
  initialPriceStartFrom?: InitialPriceFromEnum
  levels: {
    active: Level
    all: Level
  }
  transactionsCount: Level
  avgPrice?: number
  swapType?: BuyTypeEnum
  swapSellCount?: number
  initPriceForStartPrice?: number
  haveStarted?: boolean
  lastBalanceChange?: number | null
  realInitialBalances: Asset | null
  /**
   * Spec 421 §2.1: factor on the levels' baseline that keeps a spot grid's
   * P&L unchanged across settings edits. Absent = 1.
   */
  baselineScale?: number
  /**
   * Spec 624 §4.3: when the P&L baseline (initial balances and price) was last
   * set anew. A spot close counts booked results from here.
   */
  baselineAt?: number
  /**
   * Spec 625: position results a spot grid booked since the baseline, in its
   * profit unit. Absent = none was booked before it, so `profit.freeTotal` is
   * the profit outside the balances.
   */
  bookedSinceBaseline?: number
  /**
   * Spec 421 §2.2: inventory a spot grid carried into edited levels and its
   * average entry price; unpaired exits are booked against it.
   */
  carriedInventory?: { qty: number; price: number; at: number } | null
  symbol: Symbols
  initialBalances: Asset
  currentBalances: Asset
  feeBalance?: number
  usdRate: number
  lastPrice: number
  lastUsdRate: number
  assets: {
    used: Asset
    required: Asset
  }
  position: PositionInBot
  /**
   * The entry a NEUTRAL futures grid's value-changed TP/SL values `position`
   * against (spec 117), keyed to the position it was computed for. Valid only
   * while side, qty and price still match `position` (spec 124 §4.2).
   */
  closeEntry?: GridCloseEntry
  /** Signed-position breakpoints {time, qty}, newest last (funding rewind). */
  positionHistory?: { time: number; qty: number }[]
  stats: ProfitLossStats
  lastPositionChange?: number
  lastPriceRangeAlert?: number
  liveStats?: GridLiveStats
  /** Spec 430: grid trailing state. */
  gridTrailing?: GridTrailingState
  /** Spec 620: the live price the current ladder was placed from. */
  gridLiveAnchor?: GridLiveAnchor | null
}

export type GridCloseEntry = PositionInBot & { entry: number }

export type GridLiveStats = {
  budget: number
  value: number
  valueChange: number
  valueChangePerc: number
  /** Spec 327: valueChange − profit.totalUsd (USD). */
  unrealizedPnl?: number
  avgDaily: number
  avgDailyPerc: number
  annualizedReturn: number
  freePorfit: number
  freeProfitUsd: number
  totalProfit: number
  totalProfitUsd: number
  tradingTime: number
  tradingTimeString: string
}

export type ClearBotSchema = ExcludeDoc<BotSchema>
export type Usage = {
  current: Asset
  max: Asset
  currentUsd?: number
  maxUsd?: number
  relative?: number
}

type LastEventPerSymbols = { symbol: string; time: number }

export type LastClosesByTrigger = Partial<
  Record<Exclude<CooldownStopTriggerEnum, CooldownStopTriggerEnum.any>, number>
>

export type LastPricesPerSymbols = {
  symbol: string
  avg: number
  entry: number
  time?: number
}

export type IndicatorsData = {
  signature: string
  uuid: string
  symbol: string
  status: boolean
  statusTo?: number
  statusSince?: number
  numberOfSignals?: number
}

export type UsdAssetNumber = {
  usd: number
  asset: number
}

export interface BotProfitChartSchema extends SchemaI {
  userId: string
  botId: string
  value: number
  time: number
  type: BotType
}

export type BotStatsSeries = {
  count: number
  value: UsdAssetNumber
  minValue: UsdAssetNumber
  maxValue: UsdAssetNumber
  perc: number
}

export type BotStatsBestDay = {
  time: number
  value: number
  percentage: number
}

export type BotStats = {
  numerical: {
    profit: {
      grossProfit: UsdAssetNumber
      grossProfitPerc: number
      maxDealProfit: UsdAssetNumber
      maxDealProfitPerc: number
      avgDealProfit: UsdAssetNumber
      avgDealProfitPerc: number
      maxRunUp: UsdAssetNumber
      maxRunUpPerc: number
      maxConsecutiveWins: number
      standardDeviationOfPositiveReturns: number
      series: BotStatsSeries
    }
    loss: {
      grossLoss: UsdAssetNumber
      grossLossPerc: number
      maxDealLoss: UsdAssetNumber
      maxDealLossPerc: number
      avgDealLoss: UsdAssetNumber
      avgDealLossPerc: number
      maxDrawdown: UsdAssetNumber
      maxDrawdownPerc: number
      maxEquityDrawdown: UsdAssetNumber
      maxEquityDrawdownPerc: number
      maxConsecutiveLosses: number
      standardDeviationOfNegativeReturns: number
      standardDeviationOfDownside: number
      series: BotStatsSeries
      seriesEquity: { value: number; min: number; max: number; perc: number }
    }
    general: {
      bestDay?: BotStatsBestDay
      worstDay?: BotStatsBestDay
      netProfitPerc: number
      avgDaily: UsdAssetNumber
      avgDailyPerc: number
      annualizedReturn?: number
      startBalance: UsdAssetNumber
      /**
       * Set once the profit currency has changed: how the capital was valued in
       * the equity series before, in the coins it is held in or as a fixed USD
       * amount. From then on `profit.total` adds up two currencies.
       */
      capitalBasis?: 'coin' | 'usd'
      maxDCAOrdersTriggered: number
      avgDCAOrdersTriggered: number
      coveredPriceDeviation: number
      actualPriceDeviation: number
      confidenceGrade: string
    }
    ratios: {
      profitFactor: number
      sharpeRatio: number
      sortinoRatio: number
      cwr: number
      buyAndHold: {
        symbol: string
        startPrice: number
        result: number
        perc: number
        /** The series no longer holds points that count the price twice. */
        corrected?: boolean
      }
    }
    usage: {
      maxTheoreticalUsage: number
      maxActualUsage: number
      avgDealUsage: number
    }
    deals: {
      profit: number
      loss: number
    }
  }
  duration: {
    profit: {
      avgWinningTradeDuration: number
      maxWinningTradeDuration: number
      totalTime: number
    }
    loss: {
      avgLosingTradeDuration: number
      maxLosingTradeDuration: number
      totalTime: number
    }
    general: {
      maxDealDuration: number
      avgDealDuration: number
      dealsPerDay: number
      workingTime: number
      totalTime: number
    }
  }
  chart: {
    realizedProfit: number
    buyAndHold: number
    equity: number
    time: number
  }[]
}

export type BotSymbolsStats = {
  numerical: {
    deals: {
      profit: number
      loss: number
    }
    general: {
      startBalance: UsdAssetNumber
      netProfit: UsdAssetNumber
      netProfitPerc: number
      dailyProfit: UsdAssetNumber
      dailyProfitPerc: number
      winRate: number
      /** Gross profit / gross loss; see `profitFactorOf` for the encoding. */
      profitFactor: number
      /**
       * Sum of the winning / losing deals' profit (loss is negative). Optional:
       * a record written before they existed carries neither until its pair's
       * next close, which seeds both from the pair's deals (dcaHelper
       * `botUpdateStats`).
       */
      grossProfit?: UsdAssetNumber
      grossLoss?: UsdAssetNumber
    }
  }
  duration: {
    maxDealDuration: number
    avgDealDuration: number
    /**
     * Sum of `close - create` over the deals counted in {@link measuredDeals},
     * the numerator of `avgDealDuration`. Optional: bots that traded before it
     * existed have no history, and their averages start from the next close.
     */
    totalTime?: number
    /**
     * How many closed deals `totalTime` was accumulated from. Deliberately NOT
     * `numerical.deals.profit + loss` — that count predates `totalTime` on
     * every existing bot, so dividing by it would report a fraction of the
     * real average rather than an average of the deals actually measured.
     */
    measuredDeals?: number
  }
  symbol: string
}

export interface DCABotSchema<
  Settings = DCABotSettings,
> extends MainBot<Settings> {
  deals: {
    all: number
    active: number
  }
  usage: Usage
  /** Spec 408 §4.1: base orders trailing before their deal starts, one per symbol. */
  trailEntries?: TrailEntry[]
  lastOpenedDeal?: number
  lastClosedDeal?: number
  lastOpenedDealPerSymbol?: LastEventPerSymbols[]
  lastClosedDealPerSymbol?: LastEventPerSymbols[]
  /** Last close that matched each conditional cooldown-after-stop trigger. */
  lastClosedDealByTrigger?: LastClosesByTrigger
  lastClosedDealByTriggerPerSymbol?: (LastClosesByTrigger & {
    symbol: string
  })[]
  lastPricesPerSymbol?: LastPricesPerSymbols[]
  symbol: Map<string, Symbols>
  initialBalances: MultiAssets
  currentBalances: MultiAssets
  usdRate: Map<string, number>
  lastPrice: Map<string, number>
  lastUsdRate: Map<string, number>
  assets: {
    used: MultiAssets
    required: MultiAssets
  }
  hodlIgnoreAt?: boolean
  indicatorsData?: IndicatorsData[]
  feeBalance?: number
  /**
   * SHORT spot only (combo: spec 222, DCA: spec 349): base, per symbol, that earlier closes
   * skipped below the venue minimum and the next close buys back.
   */
  shortCloseCarry?: { symbol: string; base: number }[]
  stats?: BotStats
  symbolStats?: BotSymbolsStats[]
  ignoreStats?: boolean
  flags?: string[]
  /** Ids of the out-of-band profit corrections already added to `profit`
   * (`applyProfitCorrection`, core spec 239); a repeat is a no-op. */
  profitCorrections?: string[]
  resetStatsAfter?: number
  dealsReduceForBot?: {
    id: string
    profit: number
    profitUsd: number
    base: number
    quote: number
  }[]
  action?: ActionsEnum
  liveStats?: BotLiveStats
}

export type BotLiveStats = {
  currentCost: number
  maxCost: number
  relativeCost: number
  relativeCostString: string
  totalProfit: number
  relativeProfit: number
  value: number
  relativeValue: number
  avgDaily: number
  avgDailyRelative: number
  annualizedReturn: number
  tradingTimeString: string
  tradingTimeNumber: number
  dealsTotal: number
}

export enum BotFlags {
  kucoinNewFee = 'kucoinNewFee',
  newMinTp = 'newMinTp',
  newBaseProfit = 'newBaseProfit',
  externalTp = 'externalTp',
  externalSl = 'externalSl',
  feeByAsset = 'feeByAsset',
}

export type DealStatsForBot = {
  dealId: string
  avgPrice: number
  usage: Usage
  profit: {
    total: number
    totalUsd: number
    pureBase?: number
    pureQuote?: number
  }
  feePaid?: {
    base?: number
    quote?: number
  }
  symbol: string
  currentBalances: Asset
  initialBalances: Asset
  comboTpBase?: ComboTpBase
}

export type ComboBotSchema = DCABotSchema<ComboBotSettings> & {
  dealsStatsForBot: DealStatsForBot[]
  useAssets?: boolean
}

export type ClearDCABotSchema = ExcludeDoc<DCABotSchema>
export type ClearComboBotSchema = ExcludeDoc<ComboBotSchema>

/**
 * Bot types
 *
 * @enum {grid | dca}
 */
export enum BotType {
  grid = 'grid',
  dca = 'dca',
  combo = 'combo',
  hedgeCombo = 'hedgeCombo',
  hedgeDca = 'hedgeDca',
}

export type OrderSchema = SchemaI &
  Order & {
    exchange: ExchangeEnum
    exchangeUUID: string
    botId: string
    userId: string
    typeOrder: TypeOrder
    updateTime: number
    baseAsset: string
    quoteAsset: string
    paperContext?: boolean
    tpSlTarget?: string
    dcaLevel?: number
    minigridId?: string
    sl?: boolean
  }
export type ClearOrderSchema = ExcludeDoc<OrderSchema>

/**
 * Return good result
 */
export type ReturnGood<T> = {
  status: StatusEnum.ok
  data: T
  reason?: null
  timeProfile?: BalancerTimeProfile
  /** a part of the account that was asked for did not answer */
  incomplete?: boolean
  /** Hyperliquid builder dexes this answer does not cover; `*` = all of them */
  skippedDexes?: string[]
}
/**
 * Return bad result
 */
export type ReturnBad = {
  status: StatusEnum.notok
  data: null
  reason: string
  timeProfile?: BalancerTimeProfile
}
/**
 * Base return type
 */
export type BaseReturn<T = any> = ReturnGood<T> | ReturnBad

/**
 * One asset's balance as the venue reported it, before the connector reduced
 * it to free/locked (exchange-connector `GET /balanceRaw`). Kraken spot
 * `BalanceEx` only; every field is the venue's decimal string.
 */
export type RawBalanceRow = {
  asset: string
  balance: string
  credit: string
  credit_used: string
  hold_trade: string
}

/** One open linear position as the venue reported it. */
export type VenueAccountPosition = {
  symbol: string
  settleCoin: string
  side: string | null
  size: string | null
  positionIdx: number
  positionStatus: string | null
  avgPrice: string | null
  positionValue: string | null
  markPrice: string | null
  liqPrice: string | null
  leverage: string | null
  unrealisedPnl: string | null
  createdTime: string | null
  updatedTime: string | null
}

/**
 * A unified account as the venue reported it: read-only, stored nowhere. Only
 * Bybit answers. Figures are the venue's decimal strings; null = not given,
 * which is not zero. Mirrors `VenueAccount` in exchange-connector-sh; keep the
 * two in step. It never carries a credential.
 */
export type VenueAccount = {
  /** When the read finished, ms. */
  time: number
  marginMode: string | null
  unifiedMarginStatus: number | null
  totalAvailableBalance: string | null
  usdt: {
    walletBalance: string | null
    equity: string | null
    unrealisedPnl: string | null
    spotBorrow: string | null
    locked: string | null
  } | null
  /** What the venue would accept as a spot order for this symbol and side. */
  spotLimit: {
    symbol: string | null
    side: string | null
    /** Excludes anything that could be borrowed. */
    spotMaxTradeAmount: string | null
    /** Includes it when spot margin is on. */
    maxTradeAmount: string | null
  }
  positions: VenueAccountPosition[]
}

/**
 * One venue account-log entry (exchange-connector `GET /accountLog`) — what
 * the venue booked per fill, liquidation, funding or transfer. Kraken Futures
 * only. Mirrors `AccountLogEntry` in exchange-connector-sh; keep the two in
 * step. The venue reports no quantity here: join `execution` to
 * `AccountFill.fillId` for the size. Numbers are the venue's; absent = null.
 */
export type AccountLogEntry = {
  id: number
  date: string
  timestamp: number | null
  /** The venue's entry type, e.g. `futures trade`, `liquidation fee`. */
  info: string
  asset: string
  contract: string | null
  /** The fill / execution id this entry books, when it books one. */
  execution: string | null
  fee: number | null
  realizedPnl: number | null
  realizedFunding: number | null
  tradePrice: number | null
  markPrice: number | null
  liquidationFee: number | null
  oldBalance: number | null
  newBalance: number | null
  marginAccount: string | null
  bookingUid: string | null
}

/**
 * Free asset type
 */
export type FreeAsset = {
  /**
   * Asset name
   */
  asset: string
  /** Free amount */
  free: number
  /** Locked amount */
  locked: number
  /** See {@link WalletBalance}. Absent when the money is one pool. */
  wallets?: WalletBalance[]
}[]

/**
 * One margin wallet's part of a futures balance (spec 520). Sent only by a
 * venue that keeps the money of its perps markets in separate wallets
 * (Hyperliquid: main plus one per market builder).
 *
 * `''` is the main wallet, a wallet that is not listed is empty, `null` means
 * it could not be read. Mirrors `WalletBalance` in exchange-connector's
 * `core/src/exchange/types.ts`; there is no compile-time link between the two.
 */
export type WalletBalance = {
  wallet: string
  free: number | null
  locked: number | null
}

export type MessageSocket = {
  type: 'error' | 'info'
  message: string
  time: number
  botId: string
  botName?: string
}

export enum MessageTypeEnum {
  error = 'error',
  info = 'info',
  warning = 'warning',
}

export interface BotMessageSchema extends SchemaI {
  userId: string
  botId: string
  botName?: string
  botType?: BotType
  message: string
  type: MessageTypeEnum
  time: number
  isDeleted?: boolean
  subType: string
  /** Occurrences folded into this row by the log policy (see `bucket`). */
  count?: number
  terminal?: boolean
  paperContext?: boolean
  showUser?: boolean
  fullMessage?: string
  symbol?: string
  exchange?: string
  /** First occurrence in this row's window; `time` tracks the latest. */
  firstTime?: number
  /**
   * Coalescing window index. Absent on `always`-mode rows, on rows written
   * before the log policy shipped, and on rows the user has dismissed — all of
   * which are thereby outside `botMessageCoalesceKey`.
   */
  bucket?: number
  /** Acknowledged by the user; kept in the history views (spec 137). */
  isRead?: boolean
  /** When it was read — the clock for `botMessageReadHistoryTtl`. */
  readAt?: Date
}

export type ClearBotErrorSchema = ExcludeDoc<BotMessageSchema>

export interface RateSchema extends SchemaI {
  usdRate: number
  /**
   * Fiat collateral → USD rates (1 unit of `asset` = `usdRate` USD), normalized
   * so the caller never has to care which way Kraken quotes the pair. Fiat is
   * held as collateral on multi-collateral venues (e.g. Kraken Futures) but is
   * absent from every exchange's `getAllPrices` table, so without this the
   * holding values at $0. See `priceBalancesUsd` / `userSnapshots`.
   */
  fiatRates?: {
    asset: string
    usdRate: number
    /** Where the rate came from on its last successful fetch. */
    source?: FiatRateSource
    /** When the rate was last fetched; carried-forward entries keep the old one. */
    updated?: Date
  }[]
}

/**
 * kraken = live spot ticker; ecb = Frankfurter (ECB reference, daily);
 * erApi = open.er-api.com (daily).
 */
export type FiatRateSource = 'kraken' | 'ecb' | 'erApi'

export type ClearRateSchema = ExcludeDoc<RateSchema>

export interface PairsSchema extends SchemaI {
  wsCode?: string
  code?: string
  pair: string
  exchange: ExchangeEnum
  /**
   * OKX account-origin that owns this pair. Set to `my` for the OKX Europe
   * (eea.okx.com) authoritative universe (USDC/EUR spot), which differs from the
   * global public feed. Unset for the global list and every other exchange. The
   * bot form serves an account its pairs by matching (exchange, source=okxSource).
   */
  source?: OKXSource
  /**
   * True when this `source: 'my'` row came from the keyless spot approximation
   * (`updateOkxEuSpotApproxPairs`: public global instruments filtered to
   * quoteCcy ∈ {EUR, USDC} and baseCcy ≠ USDT — verified 2026-07 to match the
   * real, authenticated `/account/instruments` list exactly) rather than a
   * real connected my.okx.com account. Lets the approximation cron detect
   * genuine authoritative data (any row with `approx` absent/false) and skip
   * itself so it never overwrites a real account's data. Absent/false for
   * every non-approximated row (including every non-OKX-EU pair).
   */
  approx?: boolean
  baseAsset: {
    minAmount: number
    maxAmount: number
    step: number
    name: string
    /**
     * Human-readable asset name (e.g. "Apple Inc.", "Bitcoin"), resolved from a
     * reference source by the `saveAssetNames` cron — exchanges don't return
     * names. Optional/additive: absent until resolved; the UI falls back to the
     * ticker (`name`) when unset.
     */
    displayName?: string
    maxMarketAmount: number
    multiplier?: number
  }
  quoteAsset: {
    minAmount: number
    name: string
    precision?: number
  }
  maxOrders: number
  priceAssetPrecision: number
  priceMultiplier?: {
    up: number
    down: number
    decimals: number
  }
  type?: string
  crossAvailable?: boolean
  /**
   * Normalized asset class persisted on every pair (default 'crypto'). Computed
   * by `classifyAssetClass` in the pairs cron from curated lists + the connector
   * signal. FROZEN GraphQL/DB field name — dashboards depend on it. Danger List #12.
   */
  assetCategory: AssetClass
  /**
   * Whether the market is a canonical / officially-curated listing. Currently
   * only Hyperliquid spot sets it (HL-canonical or Unit-bridged = true;
   * permissionless HIP-1 = false). Absent for every other exchange => treated as
   * canonical. Drives the pair-picker "Canonical only" toggle.
   */
  isCanonical?: boolean
  /**
   * Clean equity ticker behind a tokenized-stock market, for logo/name lookup.
   * From the connector where the exchange flags the wrapper (Bitget
   * `isReality`), else from the curated `CURATED_UNDERLYING` map; resolved by
   * `resolveUnderlying` in the pairs cron. Absent => the base name is the ticker.
   */
  underlying?: string
  /**
   * Leverage limits from the instrument info, normalised by
   * `normalizePairLeverage` (positive numbers or absent). Paper pairs mirror
   * their real exchange's. Display/filter data — the bot engine doesn't read it.
   */
  minLeverage?: number
  maxLeverage?: number
  /**
   * Delivery (expiry) time, ms epoch, of a dated futures contract, from the
   * connector (the exchange's own instrument field). Absent = perpetual / spot
   * / not published. Paper pairs mirror their real exchange's. The bot engine
   * stops opening new deals on the pair near it (`deliveryCutoff.ts`); the
   * dashboard keeps such pairs out of bulk selection.
   */
  deliveryTime?: number
  /**
   * Set while the exchange's list leaves the pair out: ms epoch of the first
   * sync without it, and the number of successful syncs without it. The pair
   * still counts as listed. Written by the pairs cron (`pairMisses.ts`).
   */
  missing?: { since: number; syncs: number }
}

export interface StoreFilesSchema extends SchemaI {
  userId: string
  size: number
  fileName: string
  path: string
  meta?: Record<string, unknown>
}

export type CleanStoreFilesSchema = ExcludeDoc<StoreFilesSchema>

export type ClearPairsSchema = ExcludeDoc<PairsSchema>

export interface FeesSchema extends SchemaI {
  userId: string
  exchange: ExchangeEnum
  exchangeUUID: string
  pair: string
  maker: number
  taker: number
  /** See `UserFee.source`. Persisted so a fallback cannot overwrite a real
   *  rate; absent on rows written before this existed. */
  source?: 'venue' | 'ladder'
}

export type UserFee = {
  maker: number
  taker: number
  /**
   * Where this rate came from, as reported by the connector. `venue` = the
   * exchange told us what THIS account pays; `ladder` = it could not, so the
   * rate is the published schedule's entry rung — a guess that is wrong for
   * anyone off the bottom tier. Absent means "not reported", never "venue".
   *
   * Mirrors `UserFee` in exchange-connector's `core/src/exchange/types.ts`.
   * The two have no compile-time link (Danger List #1) — keep them identical.
   * Only `updateUserFee` reads it, to name the user whose lookup degraded:
   * the connector sees credentials, never a userId, so it cannot say whose.
   */
  source?: 'venue' | 'ladder'
}

export type ClearFeesSchema = ExcludeDoc<FeesSchema>

export interface BalancesSchema extends SchemaI {
  userId: string
  exchange: ExchangeEnum
  exchangeUUID: string
  asset: string
  free: number
  locked: number
  /**
   * The venue's OWN figure for how much of this asset is spendable, when it
   * publishes one. Absent for every venue that reports no such figure — read it
   * as "unknown", never as zero.
   *
   * `free`/`locked` cannot describe a pooled cross-collateral account: on Kraken
   * Futures' flex account every currency margins every contract, so `free`
   * carries the wallet quantity and `locked` stays 0. `free - venueAvailable` is
   * then the margin the venue has actually committed, which is the only
   * continuously-available signal that the account holds a position the engine
   * is not tracking — otherwise invisible until an order is rejected.
   */
  venueAvailable?: number
  /** Spec 520: the split of `free` / `locked` per margin wallet. */
  wallets?: WalletBalance[]
  paperContext?: boolean
}

export type ClearBalancesSchema = ExcludeDoc<BalancesSchema>

export type CoingeckoLockalization =
  | 'ar'
  | 'bg'
  | 'cs'
  | 'da'
  | 'de'
  | 'el'
  | 'en'
  | 'es'
  | 'fi'
  | 'fr'
  | 'he'
  | 'hi'
  | 'hr'
  | 'hu'
  | 'id'
  | 'it'
  | 'ja'
  | 'ko'
  | 'lt'
  | 'nl'
  | 'no'
  | 'pl'
  | 'ru'
  | 'pt'
  | 'ro'
  | 'sk'
  | 'sl'
  | 'sv'
  | 'th'
  | 'tr'
  | 'uk'
  | 'vi'
  | 'zh'
  | 'zh-tw'

export type CoingeckoMarketDataCurrency =
  | 'aed'
  | 'ars'
  | 'aud'
  | 'bch'
  | 'bdt'
  | 'bhd'
  | 'bits'
  | 'bmd'
  | 'bnb'
  | 'brl'
  | 'btc'
  | 'cad'
  | 'chf'
  | 'clp'
  | 'cny'
  | 'czk'
  | 'dkk'
  | 'dot'
  | 'eos'
  | 'eth'
  | 'eur'
  | 'gbp'
  | 'hkd'
  | 'huf'
  | 'idr'
  | 'ils'
  | 'inr'
  | 'jpy'
  | 'krw'
  | 'kwd'
  | 'link'
  | 'lkr'
  | 'ltc'
  | 'mmk'
  | 'mxn'
  | 'myr'
  | 'ngn'
  | 'nok'
  | 'nzd'
  | 'php'
  | 'pkr'
  | 'pln'
  | 'rub'
  | 'sar'
  | 'sats'
  | 'sek'
  | 'sgd'
  | 'thb'
  | 'try'
  | 'twd'
  | 'uah'
  | 'usd'
  | 'vef'
  | 'vnd'
  | 'xag'
  | 'xau'
  | 'xdr'
  | 'xlm'
  | 'xrp'
  | 'yfi'
  | 'zar'

export type CoingeckoCommunityData = {
  facebook_likes: number | null
  reddit_accounts_active_48h: number | null
  reddit_average_comments_48h: number | null
  reddit_average_posts_48h: number | null
  reddit_subscribers: number | null
  telegram_channel_user_count: number | null
  twitter_followers: number | null
}
export type CoingeckDeveloperData = {
  closed_issues: number | null
  code_additions_deletions_4_weeks: {
    additions: number | null
    deletions: number | null
  }
  commit_count_4_weeks: number | null
  forks: number | null
  last_4_weeks_commit_activity_series: string[]
  pull_request_contributors: number | null
  pull_requests_merged: number | null
  stars: number | null
  subscribers: number | null
  total_issues: number | null
}
export type CoingeckoLinks = {
  announcement_url: string[]
  bitcointalk_thread_identifier: number | null
  blockchain_site: string[]
  chat_url: string[]
  facebook_username: string | null
  homepage: string[]
  official_forum_url: string[]
  repos_url: {
    bitbucket: string[]
    github: string[]
  }
  subreddit_url: string | null
  telegram_channel_identifier: string | null
  twitter_screen_name: string | null
}
export type CoingeckoMarketData = {
  volatility: {
    '1d': number | null
    '3d': number | null
    '7d': number | null
  } | null
  ath: {
    [x in CoingeckoMarketDataCurrency]: number | null
  }
  ath_change_percentage: {
    [x in CoingeckoMarketDataCurrency]: number | null
  }
  ath_date: {
    [x in CoingeckoMarketDataCurrency]: string | null
  }
  atl: {
    [x in CoingeckoMarketDataCurrency]: number | null
  }
  atl_change_percentage: {
    [x in CoingeckoMarketDataCurrency]: number | null
  }
  atl_date: {
    [x in CoingeckoMarketDataCurrency]: string | null
  }
  circulating_supply: number | null
  sparkline_7d: { price: number[] | null } | null
  current_price: {
    [x in CoingeckoMarketDataCurrency]: number | null
  }
  fdv_to_tvl_ratio: string | null
  high_24h: {
    [x in CoingeckoMarketDataCurrency]: number | null
  }
  last_updated: string | null
  low_24h: {
    [x in CoingeckoMarketDataCurrency]: number | null
  }
  market_cap: {
    [x in CoingeckoMarketDataCurrency]: number | null
  }
  market_cap_change_24h: number | null
  market_cap_change_24h_in_currency: {
    [x in CoingeckoMarketDataCurrency]: number | null
  }
  market_cap_change_percentage_24h: number | null
  market_cap_change_percentage_24h_in_currency: {
    [x in CoingeckoMarketDataCurrency]: number | null
  }
  market_cap_rank: number | null
  max_supply: number | null
  mcap_to_tvl_ratio: number | null
  price_change_24h: number | null
  price_change_24h_in_currency: {
    [x in CoingeckoMarketDataCurrency]: number | null
  }
  price_change_percentage_1h_in_currency: {
    [x in CoingeckoMarketDataCurrency]: number | null
  }
  price_change_percentage_1y: number | null
  price_change_percentage_1y_in_currency: {
    [x in CoingeckoMarketDataCurrency]: number | null
  }
  price_change_percentage_7d: number | null
  price_change_percentage_7d_in_currency: {
    [x in CoingeckoMarketDataCurrency]: number | null
  }
  price_change_percentage_14d: number | null
  price_change_percentage_14d_in_currency: {
    [x in CoingeckoMarketDataCurrency]: number | null
  }
  price_change_percentage_24h: number | null
  price_change_percentage_24h_in_currency: {
    [x in CoingeckoMarketDataCurrency]: number | null
  }
  price_change_percentage_30d: number | null
  price_change_percentage_30d_in_currency: {
    [x in CoingeckoMarketDataCurrency]: number | null
  }
  price_change_percentage_60d: number | null
  price_change_percentage_60d_in_currency: {
    [x in CoingeckoMarketDataCurrency]: number | null
  }
  price_change_percentage_200d: number | null
  price_change_percentage_200d_in_currency: {
    [x in CoingeckoMarketDataCurrency]: number | null
  }
  roi: {
    times: number
    currency: string
    percentage: number
  }
  total_supply: number | null
  total_value_locked: { btc: number; usd: number }
  total_volume: {
    [x in CoingeckoMarketDataCurrency]: number | null
  }
}
export type CoingeckoTickerConverted = 'btc' | 'eth' | 'usd'
export type CoingeckoTicker = {
  base: string
  bid_ask_spread_percentage: number
  coin_id: string
  converted_last: {
    [x in CoingeckoTickerConverted]: number
  }
  converted_volume: {
    [x in CoingeckoTickerConverted]: number
  }
  is_anomaly: boolean
  is_stale: boolean
  last: number
  last_fetch_at: string
  last_traded_at: string
  market: {
    has_trading_incentive: boolean
    identifier: string
    name: string
  }
  target: string
  timestamp: string
  token_info_url: string | null
  trade_url: string
  trust_score: string
  volume: string
}

export type CoingeckoStatusUpdate = {
  description: string
  category: string
  created_at: string
  user: string
  user_title: string
  pin: boolean
}

export type CoingeckoCoinInfo = {
  additional_notices: string[]
  asset_platform_id: string | null
  block_time_in_minutes: number | null
  categories: string[]
  coingecko_rank: number | null
  coingecko_score: number | null
  community_data: CoingeckoCommunityData
  community_score: number | null
  contract_address: string | null
  country_origin: string | null
  description: {
    [x in CoingeckoLockalization]: string | null
  }
  developer_data: CoingeckDeveloperData
  developer_score: number | null
  genesis_date: string | null
  hashing_algorithm: string | null
  id: string | null
  image: CoingeckoImage
  last_updated: string | null
  links: CoingeckoLinks
  liquidity_score: number | null
  localization: {
    [x in CoingeckoLockalization]: string | null
  }
  market_cap_rank: number | null
  market_data: CoingeckoMarketData
  name: string
  platforms: {
    [x: string]: string | null
  }
  public_interest_score: number | null
  public_interest_stats: {
    alexa_rank: number | null
    bing_matches: number | null
  }
  public_notice: string | null
  sentiment_votes_down_percentage: number | null
  sentiment_votes_up_percentage: number | null
  status_updates: CoingeckoStatusUpdate[]
  symbol: string | null
  tickers: CoingeckoTicker[]
}

export type CoingeckCoinHistoryInfo = {
  id: string
  symbol: string
  name: string
  localization?:
    | {
        [x in CoingeckoLockalization]: string | null
      }
    | null
  image?: {
    thumb: string | null
    small: string | null
  } | null
  market_data?: {
    current_price?: { [x in CoingeckoMarketDataCurrency]: number | null } | null
    market_cap?: { [x in CoingeckoMarketDataCurrency]: number | null } | null
    total_volume?: { [x in CoingeckoMarketDataCurrency]: number | null } | null
  } | null
  community_data?: {
    facebook_likes: number | null
    twitter_followers: number | null
    reddit_average_posts_48h: number | null
    reddit_average_comments_48h: number | null
    reddit_subscribers: number | null
    reddit_accounts_active_48h: number | null
  } | null
  developer_data?: {
    forks: number | null
    stars: number | null
    subscribers: number | null
    total_issues: number | null
    closed_issues: number | null
    pull_requests_merged: number | null
    pull_request_contributors: number | null
    code_additions_deletions_4_weeks?: {
      additions: number | null
      deletions: number | null
    } | null
    commit_count_4_weeks: number | null
  } | null
  public_interest_stats?: {
    alexa_rank: number | null
    bing_matches: number | null
  } | null
}

export type CoingeckCoinMarketHistoryInfo = {
  prices?: [number, number][] | null
  market_caps?: [number, number][] | null
  total_volumes?: [number, number][] | null
}

export type CoingeckoImage = {
  large: string | null
  small: string | null
  thumb: string | null
}

export type SentimentPeriod = '30d' | '7d' | '24h'

export type SentimentData = {
  positiveNews: number
  negativeNews: number
  neutralNews: number
  sentiment: number
  updateTime: Date
}

export interface CoinsSchema extends SchemaI {
  additional_notices: string[]
  asset_platform_id: string | null
  block_time_in_minutes: number | null
  categories: string[]
  coingecko_rank: number | null
  coingecko_score: number | null
  community_data: CoingeckoCommunityData
  community_score: number | null
  contract_address: string | null
  country_origin: string | null
  description: {
    [x in CoingeckoLockalization]: string | null
  }
  developer_data: CoingeckDeveloperData
  developer_score: number | null
  genesis_date: string | null
  hashing_algorithm: string | null
  id: string | null
  image: CoingeckoImage
  last_updated: string | null
  links: CoingeckoLinks
  liquidity_score: number | null
  localization: {
    [x in CoingeckoLockalization]: string | null
  }
  market_cap_rank: number | null
  market_data?: CoingeckoMarketData
  name: string
  platforms: { name: string; text: string }[]
  public_interest_score: number | null
  public_interest_stats: {
    alexa_rank: number | null
    bing_matches: number | null
  }
  public_notice: string | null
  sentiment_votes_down_percentage: number | null
  sentiment_votes_up_percentage: number | null
  status_updates: CoingeckoStatusUpdate[]
  symbol: string | null
  tickers: CoingeckoTicker[]
  sentimentData?: {
    [key in SentimentPeriod]: SentimentData
  }
  volume_change_24h?: number
  exchanges?: ExchangeEnum[]
}

export type CleanCoinsSchema = ExcludeDoc<CoinsSchema>

export type RestartProgress = {
  id: string
  loadedData: boolean
  finishLoad: boolean
  loadTime: number
  finishTime: number
}

export type amountUsdAsset = {
  name: string
  amount: number
  amountUsd: number
  exchanges?: {
    uuid: string
    amount: number
    amountUsd: number
  }[]
}

export interface SnapshotSchema extends SchemaI {
  userId: string
  updateTime: number
  totalUsd: number
  assets: amountUsdAsset[]
  exchangesTotal: {
    uuid: string
    totalUsd: number
  }[]
  paperContext?: boolean
}

export interface SnapshotPerExchangeSchema extends SchemaI {
  userId: string
  updateTime: number
  totalUsd: number
  uuid: string
  paperContext?: boolean
}

export type CleanSnapshotSchema = ExcludeDoc<SnapshotSchema>

export type PriceMessage = {
  symbol: string
  price: number
  time: number
  volume: number
  eventTime?: number
}

export type TradeMessage = {
  start: number
  open: string
  high: string
  low: string
  close: string
  volume: string
}

export type OrderAdditionalParams = {
  dealId?: string
  type: OrderTypeT
  reduceOnly?: boolean
  positionSide?: PositionSide
  acBefore?: number
  acAfter?: number
}

/**
 * Grid type
 */
export type Grid = {
  /**
   * Number of the grid
   */
  number: number
  /**
   * Price of the grid
   */
  price: number
  /**
   * Side of the grid
   */
  side: OrderSideEnum
  /**
   * Id for future order request
   */
  newClientOrderId: string
  /**
   * Qty of the grid
   */
  qty: number
  /**
   * Type of the grid
   */
  type: TypeOrderEnum
  /**
   * Target uuid for multiple TP/SL
   */
  tpSlTarget?: string
  /**
   * Deal id
   */
  dealId?: string
  dcaLevel?: number
  minigridId?: string
  market?: boolean
  minigridBudget?: number
  hide?: boolean
  levelNumber?: number
  sl?: boolean
}

export type OrderStatusType =
  | 'CANCELED'
  | 'FILLED'
  | 'NEW'
  | 'PARTIALLY_FILLED'
  | 'EXPIRED'

export type OrderTypeT = 'LIMIT' | 'MARKET'

export type OrderSideType = 'BUY' | 'SELL'

export type PositionSide_LT = 'BOTH' | 'SHORT' | 'LONG'

export type TimeInForce_LT = 'GTC' | 'IOC' | 'FOK'

export enum MarginType {
  ISOLATED = 'ISOLATED',
  CROSSED = 'CROSSED',
}

export enum BotMarginTypeEnum {
  inherit = 'inherit',
  cross = 'cross',
  isolated = 'isolated',
}

export type LeverageBracket = {
  symbol: string
  leverage: number
  step: number
  min: number
}

export type CommonOrder = {
  /**futures */
  positionSide?: PositionSide_LT
  reduceOnly?: boolean
  closePosition?: boolean
  timeInForce?: TimeInForce_LT
  cumQuote?: string
  cumBase?: string
  cumQty?: string
  avgPrice?: string
  /**spot */
  symbol: string
  orderId: string | number
  clientOrderId: string
  transactTime?: number
  updateTime: number
  price: string
  origQty: string
  executedQty: string
  cummulativeQuoteQty?: string
  status: OrderStatusType
  type: OrderTypeT
  side: OrderSideType
  /**
   * Something the user should know about an order the venue ACCEPTED, from the
   * exchange connector — e.g. a Bitget Reality token whose book has nobody on
   * the other side, so the order will wait. Never a refusal.
   */
  notice?: string
  fills?: {
    price: string
    qty: string
    commission: string
    commissionAsset: string
    tradeId: string
  }[]
  /**
   * The fee the VENUE actually charged for this order, as the venue reported
   * it — never a rate we applied ourselves. Mirrors `CommonOrder` in
   * exchange-connector core and paper-trading field for field.
   *
   * This is the observation that `deal.commission` never was.
   * `commission` is `qty * price * storedFeeRate` — an estimate, and only ever
   * as good as the stored rate, which can silently stop matching what the
   * venue charges. An observed fee cannot go stale that way.
   *
   * ABSENT MEANS "NOT OBSERVED", NEVER "FREE". Every producer omits the field
   * rather than sending a `0`, and every consumer here must fall back to the
   * estimate when it is missing — a fee we could not observe must never book
   * as zero cost.
   */
  feePaid?: string
  /**
   * WHICH side of the pair the fee came out of, for the venues that answer the
   * currency question by naming a side: Kraken (via `oflags`), Coinbase (which
   * settles every fee in quote), Bybit derivatives (settle coin) and Bybit
   * spot (the asset received). Maps straight onto `deal.feePaid.{base,quote}`.
   */
  feeSide?: 'base' | 'quote'
  /**
   * The fee asset's TICKER, for the venues that name a currency instead of a
   * side. It may be NEITHER side of the pair: an account paying fees in BNB,
   * BGB or KCS is charged in an asset it did not trade. Resolving it is this
   * side's job, because this is the side that knows the order's
   * `baseAsset`/`quoteAsset`.
   */
  feeAsset?: string
  /**
   * Set INSTEAD of `feePaid`/`feeAsset` when one order was charged in more
   * than one currency — a partial BNB/BGB deduction covering part of the fee
   * with the rest taken in the quote asset. The legs are not summed by the
   * producer because they are different currencies and adding them would mean
   * inventing an FX rate.
   */
  feeBreakdown?: { asset: string; amount: string }[]
  /**
   * The fee's USD value, when the VENUE itself computed and reported it —
   * today, only Kraken spot's `fee_usd_equiv` (`websocket-connector-sh`
   * spec 003 §2). Preferred over any rate-lookup for that leg (spec 014
   * §1.4/§2.3): at least as accurate as anything derived from a
   * separately-fetched price table, and skips a lookup entirely.
   */
  feePaidUsd?: string
}

/**
 * Polling quarantine for an order the venue keeps saying does not exist.
 *
 * This is a statement about **our polling policy**, not about the order. It
 * deliberately does not mark the order CANCELED: that would assert something
 * about venue state we do not know. Quarantine asserts only "stop asking", and
 * it is reversible.
 *
 * The invariant that makes it safe: **quarantine suppresses the poll, never the
 * push.** A quarantined order stays subscribed on the user stream, stays in the
 * order map, and stays in `cancelAllOrder()`. If the venue ever mentions it
 * again — a fill, a cancel, a successful lookup — the order is rebuilt from
 * that truth and the quarantine goes with it.
 */
/** @see Order.refusal */
export type OrderRefusal = {
  /** The venue's (or connector's) own words, truncated. */
  reason: string
  /** `getErrorSubType(reason)`, e.g. `Not enough balance`, `Uncategorized`. */
  subType: string
  /** ms epoch the write-off was made. */
  at: number
}

export type OrderQuarantine = {
  /** Definitive not-founds seen, at most one per order-check run. */
  strikes: number
  firstAt: number
  lastAt: number
  /** The venue's own words, kept for triage. */
  reason: string
  /** Run id of the most recent strike, so repeats within one run count once. */
  runId: string
  /** Set once `strikes` reaches the threshold. Absent = counting, not yet quarantined. */
  since?: number
}

export type Order = CommonOrder & {
  _id?: string
  /**
   * Highest venue trade id already folded into `feePaid`.
   *
   * The user stream reports a fee PER TRADE, so a partially filled order's fee
   * has to be accumulated across several events. Venue trade ids increase
   * monotonically per symbol, so keeping the high-water mark makes that
   * accumulation idempotent: a replayed or duplicated report — after a stream
   * reconnect, or a bot restart that refills the queue — cannot be counted
   * twice, and a genuinely new trade always is.
   */
  feeTradeId?: number
  exchange: ExchangeEnum
  exchangeUUID: string
  typeOrder: TypeOrder
  /** @see OrderQuarantine — absent for every order that behaves normally. */
  quarantine?: OrderQuarantine
  /**
   * Why a placement was written off (status CANCELED, orderId -1). Absent on
   * every order the venue accepted, and on write-offs made before this was
   * recorded. `subType` is the bot-error class (`getErrorSubType`), so a
   * reader can tell a user-owned refusal (balance, keys) from a platform one
   * by its owner in `boterrorsubtypes`.
   */
  refusal?: OrderRefusal
  /**
   * On the one synthetic fill a terminal import books (`orderId: '-1'`): the
   * deal the position was imported from. Order reads show that deal's real
   * fills in its place, so moving a deal to the terminal and on to another
   * bot keeps its fill history. Never read by any position math.
   */
  importedFromDealId?: string
  botId: string
  userId: string
  dealId?: string
  baseAsset: string
  quoteAsset: string
  origPrice: string
  /**
   * The market price the engine held when it sent this MARKET order — the
   * reference its slippage is measured against (`bot/orderSlippage.ts`).
   * Never the protective, slippage-shifted `price`/`origPrice` a base order
   * may be sent at. NO default: absent means "not observed" (orders sent
   * before this was recorded, LIMIT orders, no fresh price held), and readers
   * fall back to reconstruction rather than to a zero.
   */
  refPrice?: string
  /** ms epoch of the price observation behind `refPrice` (its stream tick's own time). */
  refPriceAt?: number
  /** ms epoch on our clock immediately before the placement request left this process. */
  sentAt?: number
  /**
   * Sent as LIMIT and traded at once on placement, because the book had
   * already crossed its price: it took liquidity (taker) and is priced from
   * its fills. `type` stays LIMIT, the type we sent. Spec 243.
   */
  filledOnArrival?: boolean
  /** ms epoch on our clock when the placement answer came back to this process. */
  ackAt?: number
  tpSlTarget?: string
  dcaLevel?: number
  /**
   * Spec 233: the DCA ladder level (1-based `levelNumber`) a `dealRegular`
   * order was sent for, so its fill names its level even when it filled away
   * from that level's price. Absent on orders sent before it was recorded and
   * on every non-ladder order.
   */
  ladderLevel?: number
  minigridId?: string
  addFundsId?: string
  reduceFundsId?: string
  /**
   * Spec 465: what this add-funds / reduce-funds order was asked for, kept on
   * the row so a refused order can be traced to its request. An order that is
   * one slice of a larger request records the size of the slice.
   */
  addFundsRequest?: FundsRequest
  reduceFundsRequest?: FundsRequest
  /**
   * A single-position entry (spec 139 §3.3): placed for a start signal, or a
   * fill of a deal adopted into the position (§4.2.3).
   */
  positionEntry?: boolean
  /**
   * `virtual`: recorded FILLED without a venue trade — a funded deal's base
   * order (main-app spec 044 §3.3). Anything comparing a deal with the venue
   * must read this row as "no venue trade". Absent on every real order.
   */
  fundingSource?: 'virtual'
  minigridBudget?: number
  liquidation?: boolean
  sl?: boolean
  acBefore?: number
  acAfter?: number
  leverage?: number
}

/** @see Order.addFundsRequest */
export type FundsRequest = Pick<AddFundsSettings, 'qty' | 'asset' | 'type'>

export enum CloseDCATypeEnum {
  /** Do nothing */
  leave = 'leave',
  /** Cancel orders */
  cancel = 'cancel',
  /** Close deals by LIMIT */
  closeByLimit = 'closeByLimit',
  /** Close deals by Market */
  closeByMarket = 'closeByMarket',
}

export enum CloseGRIDTypeEnum {
  /** Cancel orders */
  cancel = 'cancel',
  /** Close deals by LIMIT */
  closeByLimit = 'closeByLimit',
  /** Close deals by Market */
  closeByMarket = 'closeByMarket',
}

export enum WebhookActionEnum {
  /** Start deal */
  start = 'startDeal',
  /** Close deal */
  close = 'closeDeal',
  /** Close deal */
  closeSl = 'closeDealSl',
  /** Start bot */
  startBot = 'startBot',
  /** Stop bot */
  stopBot = 'stopBot',
  /** Add funds */
  addFunds = 'addFunds',
  /** Reduce funds */
  reduceFunds = 'reduceFunds',
  /** Change pairs */
  changePairs = 'changePairs',
  /** Signal Bot: TradingView strategy alert, read as the target position */
  strategy = 'strategy',
  /** Signal Bot: open / add to a long position */
  enterLong = 'enterLong',
  /** Signal Bot: close / reduce the long position */
  exitLong = 'exitLong',
  /** Signal Bot: open / add to a short position */
  enterShort = 'enterShort',
  /** Signal Bot: close / reduce the short position */
  exitShort = 'exitShort',
}

/** Webhook actions accepted only by a Signal Bot container (spec 347). */
export const signalWebhookActions: WebhookActionEnum[] = [
  WebhookActionEnum.strategy,
  WebhookActionEnum.enterLong,
  WebhookActionEnum.exitLong,
  WebhookActionEnum.enterShort,
  WebhookActionEnum.exitShort,
]

export enum PairsToSetMode {
  add = 'add',
  remove = 'remove',
  replace = 'replace',
}

export type UnPromise<T> = T extends Promise<infer U> ? U : T

export interface AssetBalance {
  asset: string
  free: string
  /**
   * Absent when the producing stream reports no hold figure (Kraken spot v2,
   * websocket-connector-sh ≥ 1.14.11). Consumers must then leave the stored
   * `locked` untouched — see `core/src/utils/balanceWrite.ts`.
   */
  locked?: string
  /**
   * The venue's own spendable figure for this asset, when the producing stream
   * publishes one. Mirrors `AssetBalance.venueAvailable` in
   * websocket-connector-sh — optional on both sides, so a producer that omits it
   * and a consumer that ignores it both keep working. Persisted to
   * {@link BalancesSchema.venueAvailable}.
   */
  venueAvailable?: string
}

export interface OutboundAccountPosition {
  balances: AssetBalance[]
  eventTime: number
  eventType: 'outboundAccountPosition'
  lastAccountUpdate: number
}

export interface BalanceUpdate {
  asset: string
  balanceDelta: string
  clearTime: number
  eventTime: number
  eventType: 'balanceUpdate'
}

export type OrderStatus_LT =
  | 'CANCELED'
  | 'FILLED'
  | 'NEW'
  | 'PARTIALLY_FILLED'
  | 'EXPIRED'
  | 'PENDING_CANCEL'
  | 'REJECTED'

export type FuturesOrderType_LT =
  | 'LIMIT'
  | 'MARKET'
  | 'STOP'
  | 'TAKE_PROFIT'
  | 'STOP_MARKET'
  | 'TAKE_PROFIT_MARKET'
  | 'TRAILING_STOP_MARKET'
  | 'LIQUIDATION'

export type OrderSide_LT = 'BUY' | 'SELL'

export enum OrderSide {
  BUY = 'BUY',
  SELL = 'SELL',
}
export enum TimeInForce {
  GTC = 'GTC',
  IOC = 'IOC',
  FOK = 'FOK',
}
export enum ExecutionType {
  NEW = 'NEW',
  CANCELED = 'CANCELED',
  REPLACED = 'REPLACED',
  REJECTED = 'REJECTED',
  TRADE = 'TRADE',
  EXPIRED = 'EXPIRED',
}
export enum OrderStatus {
  CANCELED = 'CANCELED',
  EXPIRED = 'EXPIRED',
  FILLED = 'FILLED',
  NEW = 'NEW',
  PARTIALLY_FILLED = 'PARTIALLY_FILLED',
  PENDING_CANCEL = 'PENDING_CANCEL',
  REJECTED = 'REJECTED',
}
export enum WorkingType {
  MARK_PRICE = 'MARK_PRICE',
  CONTRACT_PRICE = 'CONTRACT_PRICE',
}

export enum PositionSide {
  BOTH = 'BOTH',
  SHORT = 'SHORT',
  LONG = 'LONG',
}

export interface OrderUpdate {
  eventType: 'ORDER_TRADE_UPDATE'
  eventTime: number
  transactionTime: number
  symbol: string
  clientOrderId: string
  side: OrderSide
  orderType: FuturesOrderType_LT
  timeInForce: TimeInForce
  quantity: string
  price: string
  averagePrice: string
  stopPrice: string
  executionType: ExecutionType
  orderStatus: OrderStatus
  orderId: number
  lastTradeQuantity: string
  totalTradeQuantity: string
  priceLastTrade: string
  commissionAsset: string | null
  commission: string
  orderTime: number
  tradeId: number
  bidsNotional: string
  asksNotional: string
  isMaker: boolean
  isReduceOnly: boolean
  workingType: WorkingType
  originalOrderType: FuturesOrderType_LT
  positionSide: PositionSide
  closePosition: boolean
  activationPrice: string
  callbackRate: string
  realizedProfit: string
}

export interface SpotUpdate {
  creationTime: number // Order creation time
  eventTime: number
  eventType: 'executionReport'
  newClientOrderId: string // Client order ID
  orderId: number | string // Order ID
  orderStatus: OrderStatus_LT // Current order status
  orderTime: number // Transaction time
  orderType: FuturesOrderType_LT // Order type
  originalClientOrderId: string | null // Original client order ID; This is the ID of the order being canceled
  price: string // Order price
  quantity: string // Order quantity
  side: OrderSide_LT // Side
  symbol: string // Symbol
  totalQuoteTradeQuantity: string // Cumulative quote asset transacted quantity
  totalTradeQuantity: string // Cumulative filled quantity
  /**
   * The fee charged for THIS trade (Binance `n`) and the asset it was taken in
   * (`N`), which may be neither side of the pair on a BNB-discount account.
   *
   * websocket-connector has always forwarded both — they are simply not
   * per-order but per-TRADE, so a partially filled order emits several reports
   * each carrying its own slice. That is why the consumer accumulates rather
   * than overwrites, and why `tradeId` matters: it is what makes the
   * accumulation safe against a replayed report.
   *
   * This is the ONLY fee source Binance has for an order that rests and fills
   * later: neither `GET /api/v3/order` nor the futures order endpoint returns
   * a commission at all.
   */
  commission?: string
  commissionAsset?: string | null
  tradeId?: number
  /**
   * The fee the venue reported, forwarded by `websocket-connector-sh` spec
   * 003 for every venue but Binance (which uses `commission`/
   * `commissionAsset`/`tradeId` above instead — its own per-trade shape,
   * unchanged by that spec). Already an order-level running total by the
   * time it reaches here — see spec 003 §2.1 for the per-venue
   * cumulative-vs-per-fill resolution; this repo never accumulates these.
   */
  feePaid?: string
  feeAsset?: string
  /**
   * WHICH side of the pair the fee came out of. Only paper-trading sets
   * this — it always knows the side deterministically and never sets
   * `feeAsset` (paper-trading spec 003) — real venues report `feeAsset`
   * instead.
   */
  feeSide?: 'base' | 'quote'
  feeBreakdown?: { asset: string; amount: string }[]
  /** Venue-computed USD value of the fee — only Kraken spot today. */
  feePaidUsd?: string
  /**
   * The venue's own reason for a cancel, raw (Bitget futures `cancelReason`,
   * Bybit `cancelType`). Forwarded by websocket-connector; only logged here.
   */
  cancelReason?: string
}
export type ExecutionReport = (SpotUpdate | OrderUpdate) & {
  liquidation?: boolean
}

export type EventReasonType =
  | 'DEPOSIT'
  | 'WITHDRAW'
  | 'ORDER'
  | 'FUNDING_FEE'
  | 'WITHDRAW_REJECT'
  | 'ADJUSTMENT'
  | 'INSURANCE_CLEAR'
  | 'ADMIN_DEPOSIT'
  | 'ADMIN_WITHDRAW'
  | 'MARGIN_TRANSFER'
  | 'MARGIN_TYPE_CHANGE'
  | 'ASSET_TRANSFER'
  | 'OPTIONS_PREMIUM_FEE'
  | 'OPTIONS_SETTLE_PROFIT'
  | 'AUTO_EXCHANGE'

export interface Balance {
  asset: string
  walletBalance: string
  crossWalletBalance: string
  balanceChange: string
}

export interface Position {
  symbol: string
  positionAmount: string
  entryPrice: string
  accumulatedRealized: string
  unrealizedPnL: string
  marginType: 'isolated' | 'cross'
  isolatedWallet: string
  positionSide: PositionSide_LT
}

export type UserDataStreamEvent = (
  | OutboundAccountPosition
  | ExecutionReport
  | BalanceUpdate
  | AccountUpdate
) & { liquidation?: boolean }

export interface AccountUpdate {
  eventTime: number
  eventType: 'ACCOUNT_UPDATE'
  transactionTime: number
  eventReasonType: EventReasonType
  balances: Balance[]
  positions: Position[]
}

export type CandleResponse = {
  open: string
  high: string
  low: string
  close: string
  time: number
  volume: string
  symbol: string
}

export type TradeResponse = {
  aggId: string
  symbol: string
  price: string
  quantity: string
  firstId: number
  lastId: number
  timestamp: number
}

/**
 * One execution on the ACCOUNT — not a public market trade (`TradeResponse`).
 * Mirrors `AccountFill` in exchange-connector-sh; keep the two in step.
 *
 * `clientOrderId` is the id WE supplied when placing the order, which is what
 * makes this reconcilable: a fill the venue reports against one of our ids, for
 * an order we recorded as cancelled-and-unfilled, is a fill we lost — provable
 * per fill, with no inference about margin or position size. A trade the user
 * placed by hand carries no id of ours and drops out by construction.
 */
export type AccountFill = {
  fillId: string
  orderId: string
  clientOrderId: string
  symbol: string
  side: 'BUY' | 'SELL'
  price: string
  quantity: string
  timestamp: number
  fillType?: string
  /**
   * Who placed the order, where the venue says (Bitget `enterPointSource`:
   * `API`, `WEB`, `IOS`, `ANDROID`, `SYS`). Bitget fills carry no client order
   * id, so this is what tells a bot's API order from a hand trade there.
   */
  source?: string
  /** Fee paid on the fill in the quote coin, positive, where the venue says. */
  fee?: string
  /**
   * Fee as the venue charged it, positive, in `feeAsset`, where that is not
   * the quote coin and so `fee` is absent (Aster charges in ASTER when the
   * account pays fees with it). A caller pricing it converts it itself.
   */
  feeCharged?: string
  feeAsset?: string
  /** Profit the venue booked on this fill, in the margin coin (Binance futures). */
  realizedPnl?: string
}

export type FundingRateResponse = {
  symbol: string
  /** Settled funding rate as a fraction, e.g. -0.000123 */
  fundingRate: number
  /** Settlement time in milliseconds */
  fundingTime: number
  /** Mark price associated with the funding charge, when supplied */
  markPrice?: number
}

export type AllPricesResponse = {
  pair: string
  price: number
}

export enum ExchangeIntervals {
  oneM = '1m',
  threeM = '3m',
  fiveM = '5m',
  fifteenM = '15m',
  thirtyM = '30m',
  oneH = '1h',
  twoH = '2h',
  fourH = '4h',
  eightH = '8h',
  oneD = '1d',
  oneW = '1w',
}

export const intervalMap: { [x in ExchangeIntervals]: number } = {
  '1m': 60 * 1000,
  '3m': 3 * 60 * 1000,
  '5m': 5 * 60 * 1000,
  '15m': 15 * 60 * 1000,
  '30m': 30 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '2h': 2 * 60 * 60 * 1000,
  '4h': 4 * 60 * 60 * 1000,
  '8h': 8 * 60 * 60 * 1000,
  '1d': 24 * 60 * 60 * 1000,
  '1w': 7 * 24 * 60 * 60 * 1000,
}

export enum IndicatorEnum {
  rsi = 'RSI',
  adx = 'ADX',
  bbw = 'BBW',
  bb = 'BB',
  macd = 'MACD',
  stoch = 'Stoch',
  cci = 'CCI',
  ao = 'AO',
  stochRSI = 'StochRSI',
  wr = 'WR',
  bullBear = 'BullBear',
  uo = 'UO',
  ic = 'IC',
  tv = 'TV',
  ma = 'MA',
  sr = 'SR',
  qfl = 'QFL',
  mfi = 'MFI',
  psar = 'PSAR',
  vo = 'VO',
  mom = 'MOM',
  bbwp = 'BBWP',
  ecd = 'ECD',
  xo = 'XO',
  mar = 'MAR',
  bbpb = 'BBPB',
  div = 'DIV',
  st = 'ST',
  pc = 'PC',
  atr = 'ATR',
  pp = 'PP',
  adr = 'ADR',
  ath = 'ATH',
  kc = 'KC',
  kcpb = 'KCPB',
  unpnl = 'UNPNL',
  dc = 'DC',
  obfvg = 'OBFVG',
  session = 'SESSION',
  lw = 'LW',
  ote = 'OTE',
  kdj = 'KDJ',
  vwap = 'VWAP',
  candle = 'CANDLE',
  ob = 'OB',
  sqz = 'SQZ',
  obv = 'OBV',
  cmf = 'CMF',
  chop = 'CHOP',
}

/**
 * Indicators whose single main line can be smoothed: the value oscillators
 * that the value / percentile conditions read as `value`.
 */
export const SMOOTHABLE_INDICATORS = [
  IndicatorEnum.rsi,
  IndicatorEnum.cci,
  IndicatorEnum.mfi,
  IndicatorEnum.wr,
  IndicatorEnum.uo,
  IndicatorEnum.mom,
  IndicatorEnum.ao,
  IndicatorEnum.adx,
  IndicatorEnum.bbpb,
  IndicatorEnum.kcpb,
  IndicatorEnum.bbw,
  IndicatorEnum.vo,
  IndicatorEnum.mar,
] as const

export enum MAEnum {
  ema = 'ema',
  sma = 'sma',
  wma = 'wma',
  price = 'price',
  dema = 'dema',
  tema = 'tema',
  vwma = 'vwma',
  hma = 'hma',
  rma = 'rma',
  mcginley = 'mcginley',
  kama = 'kama',
  alma = 'alma',
  lsma = 'lsma',
}

export enum RangeType {
  atr = 'ATR',
  tr = 'TR',
  r = 'R',
}

export type MAResult = {
  ma: number
  maType: string
  price: number
  /**
   * Trend filter on only: MAR's trend code of the MA against itself
   * `trendFilterLookback` bars ago (see `MATrendResult`); absent otherwise.
   */
  trend?: number
}

export type IndicatorHistory = { time: number } & (
  | { type: IndicatorEnum.obfvg; value: OBFVGResult }
  | { type: IndicatorEnum.dc; value: DCResult }
  | { type: IndicatorEnum.pp; value: PriorPivotResult }
  | { type: IndicatorEnum.st; value: SuperTrendResult }
  | {
      type:
        | IndicatorEnum.rsi
        | IndicatorEnum.cci
        | IndicatorEnum.ao
        | IndicatorEnum.uo
        | IndicatorEnum.wr
        | IndicatorEnum.adx
        | IndicatorEnum.bbw
        | IndicatorEnum.mfi
        | IndicatorEnum.vo
        | IndicatorEnum.mom
        | IndicatorEnum.mar
        | IndicatorEnum.bbpb
        | IndicatorEnum.kcpb
        | IndicatorEnum.unpnl
        | IndicatorEnum.cmf
        | IndicatorEnum.chop
      value: PercentileResult
    }
  | {
      type:
        | IndicatorEnum.bullBear
        | IndicatorEnum.bbwp
        | IndicatorEnum.ecd
        | IndicatorEnum.xo
        | IndicatorEnum.atr
        | IndicatorEnum.adr
        | IndicatorEnum.ath
      value: number
    }
  | { type: IndicatorEnum.pc; value: PCResult }
  | {
      type: IndicatorEnum.bb | IndicatorEnum.kc
      value: { result: BandsResult; price: number }
    }
  | {
      type: IndicatorEnum.macd
      value: MACDResult
    }
  | {
      type: IndicatorEnum.ma
      value: MAResult
    }
  | {
      type: IndicatorEnum.stoch | IndicatorEnum.stochRSI
      value: StochasticResult
    }
  | {
      type: IndicatorEnum.ic
      value: IchimokuCloudResult
    }
  | { type: IndicatorEnum.tv; value: number }
  | { type: IndicatorEnum.div; value: DIVResult }
  | { type: IndicatorEnum.sr; value: PivotResult }
  | { type: IndicatorEnum.qfl; value: QFLResult }
  | { type: IndicatorEnum.psar; value: { psar: number; price: number } }
  | { type: IndicatorEnum.lw; value: LongWickResult }
  | { type: IndicatorEnum.ote; value: OTEResult }
  /** ADX in DMI mode (`adxMode: 'dmi'`): the ADX result plus +DI / −DI */
  | { type: IndicatorEnum.adx; value: ADXResult }
  | { type: IndicatorEnum.kdj; value: KDJResult }
  | { type: IndicatorEnum.vwap; value: VWAPResult }
  | { type: IndicatorEnum.candle; value: CandleResult }
  | { type: IndicatorEnum.ob; value: OrderBlockResult }
  | { type: IndicatorEnum.sqz; value: SqueezeResult }
  | { type: IndicatorEnum.obv; value: OBVResult }
  | { type: IndicatorEnum.session; value: boolean }
  | { type: IndicatorEnum.session; value: SessionLevelsResult }
)

type Percentile = {
  percentile?: boolean
  percentileLookback?: number
  percentilePercentage?: number
}

type TrendFilter = {
  trendFilter?: boolean
  trendFilterLookback?: number
  trendFilterType?: TrendFilterOperatorEnum
  trendFilterValue?: number
}

export enum TrendFilterOperatorEnum {
  lower = 'lower',
  higher = 'higher',
  between = 'between',
}

export type DivergenceOscillators =
  | IndicatorEnum.adx
  | IndicatorEnum.cci
  | IndicatorEnum.mfi
  | IndicatorEnum.rsi
  | IndicatorEnum.wr
  | IndicatorEnum.macd
  | IndicatorEnum.uo
  | IndicatorEnum.ao
  | IndicatorEnum.mom
  | IndicatorEnum.bbw
  | IndicatorEnum.vo
  | IndicatorEnum.bbpb
  | IndicatorEnum.stoch
  | IndicatorEnum.obv
  | IndicatorEnum.cmf

/** Smoothing of a smoothable oscillator's config; absent = off. */
type Smoothing = {
  /** normalised MA type */
  smoothing?: string
  smoothingLength?: number
}

export type IndicatorConfig =
  | {
      // the MA of the OBV line; the condition reads only OBV vs that MA
      type: IndicatorEnum.obv
      obvMaType: MAEnum | string
      obvMaLength: number
    }
  | { type: IndicatorEnum.cmf; cmfLength: number }
  | { type: IndicatorEnum.chop; chopLength: number }
  | { type: IndicatorEnum.lw; lwThreshold: number; lwMaxDuration: number }
  | { type: IndicatorEnum.ote; oteLeftBars: number; oteMinLegSize: number }
  | {
      type: IndicatorEnum.kdj
      kdjLength: number
      kdjKSmooth: number
      kdjDSmooth: number
    }
  | {
      // the band multiplier is a condition setting, not part of the room
      type: IndicatorEnum.vwap
      vwapAnchor: VWAPAnchorEnum
    }
  | {
      // colour, count and trigger are condition settings, not part of the room
      type: IndicatorEnum.candle
      source: CandleSourceEnum
    }
  | {
      // side and level are condition settings, not part of the room
      type: IndicatorEnum.ob
      swingLength: number
    }
  | {
      // signal and momentum are condition settings, not part of the room
      type: IndicatorEnum.sqz
      length: number
      bbMult: number
      kcLength: number
      kcMult: number
    }
  | ({
      // ADX in DMI mode: the result also carries +DI / −DI
      type: IndicatorEnum.adx
      interval: number
      dmi: true
    } & Percentile &
      Smoothing)
  | {
      type: IndicatorEnum.session
      sessionRule: SessionRuleEnum.levels
      sessionDays: number[]
      sessionStart?: string
      sessionEnd?: string
      sessionTimezone?: string
    }
  | { type: IndicatorEnum.obfvg }
  | { type: IndicatorEnum.dc; length: number }
  | {
      type: IndicatorEnum.pc
      pcUp: number
      pcDown: number
    }
  | {
      type: IndicatorEnum.ath
      lookback: number
    }
  | {
      type: IndicatorEnum.pp
      ppHighLeft: number
      ppHighRight: number
      ppLowLeft: number
      ppLowRight: number
      ppMult: number
    }
  | { type: IndicatorEnum.st; factor: number; atrLength: number }
  | {
      type: IndicatorEnum.div
      oscillators: DivergenceOscillators[]
      leftBars?: number
      rightBars?: number
      rangeLower?: number
      rangeUpper?: number
    }
  | {
      type: IndicatorEnum.tv
      checkLevel?: number
      useAsEntryExitPoints?: boolean
    }
  | ({
      type: IndicatorEnum.mar
      mar1type: MAEnum
      mar1length: number
      mar2type: MAEnum
      mar2length: number
    } & Percentile &
      TrendFilter &
      Smoothing)
  | ({
      type: IndicatorEnum.mom
      interval: number
      source: string
    } & Percentile &
      Smoothing)
  | {
      type: IndicatorEnum.bbwp
      interval: number
      lookback: number
      source: string
    }
  | ({
      type:
        | IndicatorEnum.rsi
        | IndicatorEnum.adx
        | IndicatorEnum.cci
        | IndicatorEnum.wr
        | IndicatorEnum.bullBear
        | IndicatorEnum.mfi
        | IndicatorEnum.atr
        | IndicatorEnum.adr
      interval: number
    } & Percentile &
      Smoothing)
  | ({
      type: IndicatorEnum.bbw | IndicatorEnum.bb | IndicatorEnum.bbpb
      interval: number
      bbwMult?: number
      bbwMa?: MAEnum
      bbwMaLength?: number
    } & Percentile &
      Smoothing)
  | ({
      type: IndicatorEnum.kc | IndicatorEnum.kcpb
      interval: number
      multiplier?: number
      ma?: MAEnum
      range?: RangeType
      rangeLength?: number
    } & Percentile &
      Smoothing)
  | ({
      type: IndicatorEnum.macd
      longInterval: number
      shortInterval: number
      signalInterval: number
      maSource?: MAEnum
      maSignal?: MAEnum
    } & Percentile)
  | {
      type: IndicatorEnum.stoch
      k: number
      ksmooth: number
      dsmooth: number
    }
  | ({
      type: IndicatorEnum.ao
    } & Percentile &
      Smoothing)
  | {
      type: IndicatorEnum.stochRSI
      interval: number
      k: number
      ksmooth: number
      dsmooth: number
    }
  | ({
      type: IndicatorEnum.uo
      fast: number
      middle: number
      slow: number
    } & Percentile &
      Smoothing)
  | {
      type: IndicatorEnum.ic
      conversionPeriods: number
      basePeriods: number
      laggingSpan2Periods: number
      laggingSpan: number
    }
  | ({
      // with trendFilter on, the indicator is MATrendFilter ({ value, trend })
      type: IndicatorEnum.ma
      maType: MAEnum
      interval: number
    } & TrendFilter)
  | {
      type: IndicatorEnum.sr
      leftBars: number
      rightBars: number
    }
  | {
      type: IndicatorEnum.qfl
      basePeriods: number
      pumpPeriods: number
      pump: number
      baseCrack: number
    }
  | {
      type: IndicatorEnum.psar
      start: number
      inc: number
      max: number
    }
  | ({ type: IndicatorEnum.vo; voShort: number; voLong: number } & Percentile &
      Smoothing)
  | { type: IndicatorEnum.ecd }
  | {
      type: IndicatorEnum.lw
      lwThreshold: number
      lwMaxDuration: number
    }
  | {
      type: IndicatorEnum.ote
      oteLeftBars: number
      oteMinLegSize: number
    }

export type Prices = {
  pair: string
  price: number
  exchange: string
}[]

export type SplitTime = {
  d: string
  h: string
  min: string
  s: string
}

export type SymbolStatsProfit = {
  total: number
  totalUsd: number
  perc: number
}

export type SymbolStats = {
  pair: string
  deals: {
    profit: number
    loss: number
    open: number
  }
  netProfit: SymbolStatsProfit
  dailyReturn: SymbolStatsProfit
  profitAsset: string
  winRate: number
  profitFactor: string
  maxDealDuration: SplitTime
  avgDealDuration: SplitTime
}

export enum BacktestRequestStatus {
  pending = 'pending',
  loadingData = 'loadingData',
  processing = 'processing',
  success = 'success',
  failed = 'failed',
}

export interface BacktestRequestSchema extends SchemaI {
  cost: number
  symbols: {
    pair: string
    baseAsset: string
    quoteAsset: string
  }[]
  exchange: ExchangeEnum
  exchangeUUID: string
  userId: string
  status: BacktestRequestStatus
  statusReason?: string
  backtestId?: string
  type: BotType
  payload: ServerSideBacktestPayload
  statusHistory?: {
    status: BacktestRequestStatus
    time: number
  }[]
  restarts?: number
}

export interface ExchangeStatsSchema extends SchemaI {
  exchange: ExchangeEnum
  type: 'paid' | 'free' | 'total'
  time: number
  amount: number
  fee: number
  users: number
  market: string
  effectiveVolume?: number
}

export interface RebateStatsSchema extends SchemaI {
  userId: string
  username: string
  time: number
  tradeAmount: number
  feeAmount: number
  rebateAmount: number
  exchange: ExchangeEnum
  type: 'futures' | 'spot'
}

export type CleanExchangeStatsSchema = ExcludeDoc<ExchangeStatsSchema>

export interface SSBCreditSchema extends SchemaI {
  candleFactor: number
  gridThreshold: number
  multiply: number
}

/**
 * The process that produced a stored backtest result, when it is not a plain
 * backtest (e.g. a run that compares variants of the bot). `id` refers to the
 * producer's own record; `status` / `progress` follow it while it runs, and
 * the result fields stay empty until it completes.
 */
export type BacktestResultSource = {
  kind: string
  id: string
  variant?: string | null
  status?: string | null
  /** 0 … 100 */
  progress?: number | null
}

export interface DCABacktestingResult extends SchemaI {
  serverSide?: boolean
  source?: BacktestResultSource
  noData?: boolean
  maxLeverage?: number
  financial: {
    netProfitTotal: number
    netProfitTotalUsd: number
    grossProfit: number
    grossProfitUsd: number
    grossLoss: number
    grossLossUsd: number
    avgGrossProfit: number
    avgGrossProfitUsd: number
    avgGrossLoss: number
    avgGrossLossUsd: number
    avgNetProfit: number
    avgNetProfitUsd: number
    avgNetDaily: number
    avgNetDailyUsd: number
    unrealizedPnL: number
    unrealizedPnLUsd: number
    unrealizedPnLPerc: number
    maxDealProfit: number
    maxDealLoss: number
    maxDealProfitUsd: number
    maxDealLossUsd: number
    maxRunUp: number
    maxRunUpUsd: number
    maxDrawDown: number
    maxDrawDownUsd: number
    maxDrawDownEquityUsd?: number
    maxDrawDownEquityPerc?: number
    netProfitTotalPerc: number
    grossProfitPerc: number
    grossLossPerc: number
    avgGrossProfitPerc: number
    avgGrossLossPerc: number
    avgNetProfitPerc: number
    avgNetDailyPerc: number
    annualizedReturn?: number
    maxDealProfitPerc: number
    maxDealLossPerc: number
    maxRunUpPerc: number
    maxDrawDownPerc: number
    initialBalanceUsd: number
    stDevWinningTrade?: number
    stDevLosingTrade?: number
  }
  duration: {
    avgDealDuration: number
    avgSplitDealDuration: SplitTime
    firstDataTime: number
    lastDataTime: number
    loadingDataTime: number
    processingDataTime: number
    botWorkingTime: SplitTime
    botWorkingTimeNumber: number
    maxDealDuration: SplitTime
    maxDealDurationTime: number
    periodName?: string
    avgWinningTrade?: number
    maxWinningTrade?: number
    avgLosingTrade?: number
    maxLosingTrade?: number
  }
  usage: {
    maxTheoreticalUsage: number
    maxRealUsage: number
    avgRealUsage: number
  }
  numerical: {
    all: number
    profit: number
    loss: number
    open: number
    closed: number
    maxConsecutiveWins: number
    maxConsecutiveLosses: number
    maxDCATriggered: number
    avgDCATriggered: number
    dealsPerDay: number
    coveredPriceDeviation: number
    actualPriceDeviation: number
    liquidationEvents?: number
    confidenceGrade?: string
    dealsForConfidenceGrade?: number
    priceDeviation?: number
  }
  ratios: {
    profitFactor: number
    profitByPeriod: number[]
    buyAndHold: {
      value: number
      valueUsd: number
      perc: number
    }
    periodRatio: number
    sharpe: number
    sortino: number
    cwr: number
  }
  interval: ExchangeIntervals
  quoteRate: number
  symbol: string
  baseAsset: string
  quoteAsset: string
  userId: string
  time: number
  settings: DCABotSettings
  exchange: ExchangeEnum
  exchangeUUID: string
  savePermanent: boolean
  shareId?: string
  value?: number
  archive?: boolean
  author?: string
  sent?: boolean
  config?: BacktestingSettings
  note?: string
  multi?: boolean
  multiPairs?: number
  symbolStats?: SymbolStats[]
  periodicStats?: PeriodicStats[]
  dealStats?: DealStats
  randomEdge?: RandomEdge
  messages?: string[]
}
/**
 * Fixed-size summary of a backtest's closed deals (@gainium/backtester
 * 1.29.0, helper/dealStats). Kept in place of the deal list, which has no
 * upper bound. Returns are each deal's profit %; durations are ms.
 */
export type DealStats = {
  closed: number
  winners: number
  mean: number
  sd: number
  min: number
  max: number
  p5: number
  p25: number
  p50: number
  p75: number
  p95: number
  histogram: { from: number; step: number; counts: number[] }
  duration: { mean: number; p50: number; p95: number; max: number }
}
/**
 * Strategy vs random entries, run server-side on request: the same settings
 * and period with random entries (the engine's `edge: random`). Only these
 * summaries are kept; neither run's deals are.
 */
export type RandomEdge = {
  time: number
  strategy: { n: number; mean: number; sd: number }
  random: { n: number; mean: number; sd: number }
  /** Welch's t of strategy − random; absent under two deals a side. */
  t?: number
  verdict?: 'beats' | 'worse' | 'same'
}
export type PeriodicStats = {
  period: string
  startTime: number
  netResult: number
  drawdown: number
  runup: number
  deals: {
    profit: number
    loss: number
  }
}
export interface ComboBacktestingResult extends SchemaI {
  source?: BacktestResultSource
  serverSide: boolean
  noData?: boolean
  maxLeverage?: number
  financial: {
    netProfitTotal: number
    netProfitTotalUsd: number
    grossProfit: number
    grossProfitUsd: number
    grossLoss: number
    grossLossUsd: number
    avgGrossProfit: number
    avgGrossProfitUsd: number
    avgGrossLoss: number
    avgGrossLossUsd: number
    avgNetProfit: number
    avgNetProfitUsd: number
    avgNetDaily: number
    avgNetDailyUsd: number
    unrealizedPnL: number
    unrealizedPnLUsd: number
    unrealizedPnLPerc: number
    unrealizedUsage: number
    maxDealProfit: number
    maxDealLoss: number
    maxDealProfitUsd: number
    maxDealLossUsd: number
    maxRunUp: number
    maxRunUpUsd: number
    maxDrawDown: number
    maxDrawDownUsd: number
    maxDrawDownEquityUsd?: number
    maxDrawDownEquityPerc?: number
    netProfitTotalPerc: number
    grossProfitPerc: number
    grossLossPerc: number
    avgGrossProfitPerc: number
    avgGrossLossPerc: number
    avgNetProfitPerc: number
    avgNetDailyPerc: number
    annualizedReturn?: number
    maxDealProfitPerc: number
    maxDealLossPerc: number
    maxRunUpPerc: number
    maxDrawDownPerc: number
    initialBalanceUsd: number
    stDevWinningTrade?: number
    stDevLosingTrade?: number
  }
  duration: {
    avgDealDuration: number
    avgSplitDealDuration: SplitTime
    firstDataTime: number
    lastDataTime: number
    loadingDataTime: number
    processingDataTime: number
    botWorkingTime: SplitTime
    botWorkingTimeNumber: number
    maxDealDuration: SplitTime
    maxDealDurationTime: number
    periodName?: string
    avgWinningTrade?: number
    maxWinningTrade?: number
    avgLosingTrade?: number
    maxLosingTrade?: number
  }
  usage: {
    maxTheoreticalUsage: number
    maxRealUsage: number
    avgRealUsage: number
    maxTheoreticalUsageWithRate: number
  }
  numerical: {
    all: number
    profit: number
    loss: number
    open: number
    closed: number
    maxConsecutiveWins: number
    maxConsecutiveLosses: number
    maxDCATriggered: number
    avgDCATriggered: number
    dealsPerDay: number
    coveredPriceDeviation: number
    actualPriceDeviation: number
    confidenceGrade: string
    dealsForConfidenceGrade?: number
    priceDeviation?: number
  }
  ratios: {
    profitFactor: number
    profitByPeriod: number[]
    buyAndHold: {
      value: number
      valueUsd: number
      perc: number
    }
    periodRatio: number
    sharpe: number
    sortino: number
    cwr: number
  }
  interval: ExchangeIntervals
  quoteRate: number
  symbol: string
  baseAsset: string
  quoteAsset: string
  userId: string
  time: number
  settings: ComboBotSettings
  exchange: ExchangeEnum
  exchangeUUID: string
  savePermanent: boolean
  shareId?: string
  value?: number
  archive?: boolean
  author?: string
  sent?: boolean
  config?: BacktestingSettings
  note?: string
  multi?: boolean
  multiPairs?: number
  symbolStats?: SymbolStats[]
  periodicStats?: PeriodicStats[]
  dealStats?: DealStats
  randomEdge?: RandomEdge
  messages?: string[]
}

export type DCABacktestingResultShort = {
  noData?: boolean
  maxLeverage?: number
  financial: {
    netProfitTotal: number
    netProfitTotalUsd: number
    netProfitTotalPerc: number
    grossProfit: number
    grossProfitUsd: number
    grossProfitPerc: number
    grossLoss: number
    grossLossUsd: number
    grossLossPerc: number
    avgGrossProfit: number
    avgGrossProfitUsd: number
    avgGrossProfitPerc: number
    avgGrossLoss: number
    avgGrossLossUsd: number
    avgGrossLossPerc: number
    avgNetProfit: number
    avgNetProfitUsd: number
    avgNetProfitPerc: number
    avgNetDaily: number
    avgNetDailyUsd: number
    avgNetDailyPerc: number
    unrealizedPnL: number
    unrealizedPnLUsd: number
    unrealizedPnLPerc: number
    unrealizedUsage: number
    maxDealProfit: number
    maxDealLoss: number
    maxDealProfitUsd: number
    maxDealProfitPerc: number
    maxDealLossUsd: number
    maxDealLossPerc: number
    maxRunUp: number
    maxRunUpUsd: number
    maxRunUpPerc: number
    maxDrawDown: number
    maxDrawDownUsd: number
    maxDrawDownPerc: number
    maxDrawDownEquityUsd?: number
    maxDrawDownEquityPerc?: number
    initialBalanceUsd: number
    stDevWinningTrade?: number
    stDevLosingTrade?: number
    stDownDevLosingTrade?: number
    annualizedReturn?: number
  }
  duration: {
    avgDealDuration: number
    avgSplitDealDuration: SplitTime
    firstDataTime: number
    lastDataTime: number
    loadingDataTime: number
    processingDataTime: number
    botWorkingTime: SplitTime
    maxDealDuration: SplitTime
    maxDealDurationTime: number
    periodName?: string
    botWorkingTimeNumber: number
    avgWinningTrade?: number
    maxWinningTrade?: number
    avgLosingTrade?: number
    maxLosingTrade?: number
  }
  usage: {
    maxTheoreticalUsageWithRate: number
    maxTheoreticalUsage: number
    maxRealUsage: number
    avgRealUsage: number
  }
  numerical: {
    all: number
    profit: number
    loss: number
    open: number
    closed: number
    maxConsecutiveWins: number
    maxConsecutiveLosses: number
    maxDCATriggered: number
    avgDCATriggered: number
    dealsPerDay: number
    coveredPriceDeviation: number
    actualPriceDeviation: number
    liquidationEvents?: number
    confidenceGrade?: string
    dealsForConfidenceGrade?: number
    priceDeviation?: number
  }
  ratios: {
    profitFactor: number
    profitByPeriod: number[]
    buyAndHold: {
      value: number
      valueUsd: number
      perc: number
    }
    periodRatio: number
    sharpe: number
    sortino: number
    cwr: number
  }
  interval: ExchangeIntervals
  quoteRate: number
  precision?: number
  _id?: string
  shared?: boolean
  multi?: boolean
  multiPairs?: number
  symbolStats?: SymbolStats[]
  periodicStats?: PeriodicStats[]
  dealStats?: DealStats
  randomEdge?: RandomEdge
  messages?: string[]
}

export interface _HedgeBacktestingResult {
  longResult: DCABacktestingResultShort
  shortResult: DCABacktestingResultShort
  hedgeResult: Pick<
    DCABacktestingResult,
    'financial' | 'duration' | 'usage' | 'numerical' | 'ratios'
  >
}

export type HedgeDCABacktestSideConfig = {
  symbol: string
  baseAsset: string
  quoteAsset: string
  exchange: ExchangeEnum
  exchangeUUID: string
  settings: DCABotSettings
  duration: _HedgeBacktestingResult['longResult']['duration'] & {
    periodName?: string
  }
}

export type HedgeComboBacktestSideConfig = Omit<
  HedgeDCABacktestSideConfig,
  'settings'
> & {
  settings: ComboBotSettings
}

export type HedgeComboBacktestingResult = Omit<
  HedgeDCABacktestingResult,
  'long' | 'short'
> & { long: HedgeComboBacktestSideConfig; short: HedgeComboBacktestSideConfig }

export type HedgeDCABacktestingResult = {
  serverSide?: boolean
  hedgeResult: _HedgeBacktestingResult['hedgeResult']
  longResult: _HedgeBacktestingResult['longResult']
  shortResult: _HedgeBacktestingResult['shortResult']
  long: HedgeDCABacktestSideConfig
  short: HedgeDCABacktestSideConfig
  userId: string
  time: number
  savePermanent: boolean
  config: BacktestingSettings
  archive?: boolean
  author?: string
  sent?: boolean
  note?: string
  shareId?: string
}

export interface GRIDBacktestingResult extends SchemaI {
  serverSide?: boolean
  noData?: boolean
  firstUsdRate: number
  lastUsdRate: number
  financial: {
    profitTotal: string
    profitTotalUsd: number
    budgetUsd: number
    avgNetDaily: string
    avgNetDailyUsd: number
    avgTransactionProfit: string
    avgTransactionProfitUsd: number
    initialBalances: string
    initialBalancesUsd: number
    currentBalances: string
    currentBalancesUsd: number
    valueChange: string
    valueChangeUsd: number
    startPrice: string
    lastPrice: string
    breakevenPrice: number
    initialBalancesByAsset: {
      base: string
      quote: string
    }
    currentBalancesByAsset: {
      base: string
      quote: string
    }
    profitTotalPerc: number
    avgNetDailyPerc: number
    annualizedReturn?: number
    valueChangePerc: number
    avgTransactionProfitPerc: number
  }
  duration: {
    firstDataTime: number
    lastDataTime: number
    loadingDataTime: number
    processingDataTime: number
    botWorkingTime: SplitTime
    botWorkingTimeNumber: number
    periodName?: string
  }
  numerical: {
    all: number
    transactionsPerDay: number
    buy: number
    sell: number
  }
  ratios: {
    profitByPeriod: number[]
    buyAndHold: {
      value: number
      valueUsd: number
      perc: number
    }
    periodRatio: number
    sharep?: number
    sortino: number
    cwr?: number
  }
  interval?: ExchangeIntervals
  quoteRate: number
  symbol: string
  baseAsset: string
  quoteAsset: string
  userId: string
  time: number
  settings: BotSettings
  exchange: ExchangeEnum
  exchangeUUID: string
  savePermanent: boolean
  shareId?: string
  position: {
    count: number
    qty: number
    price: number
    side: string
    pnl: {
      value: number
      perc: number
    }
  }
  value?: number
  archive?: boolean
  author?: string
  sent?: boolean
  config?: BacktestingSettings
  note?: string
}

export type CleanGRIDBacktestingResult = ExcludeDoc<GRIDBacktestingResult>

export type CleanDCABacktestingResult = ExcludeDoc<DCABacktestingResult>

export interface UserNotificationHistorySchema extends SchemaI {
  type: 'email'
  to: string
  subject: string
  html: string
  text: string
  sent: boolean
  reason?: string
}

export interface StripeWebhook extends SchemaI {
  secret: string
}

export interface UserPeriod extends SchemaI {
  name: string
  from: number
  to: number
  userId: string
  uuid: string
}

export type CleanUserPeriod = ExcludeDoc<UserPeriod>

export enum BuyTypeEnum {
  X = 'X',
  all = 'all',
  proceed = 'proceed',
  diff = 'diff',
  sellDiff = 'sellDiff',
}

export type CryptoNewsTickerStat = {
  'Total Positive': number
  'Total Negative': number
  'Total Neutral': number
  'Sentiment Score': number
}

export type GeneralOpenOrder = {
  symbol: string
  botId?: string
  botName?: string
  side: OrderSideType
  type: OrderTypeT
  created: Date
  exchange: ExchangeEnum
  exchangeUUID: string
  exchangeName: string
  status: OrderStatusType
  botType?: 'dca' | 'grid' | 'terminal' | 'combo' | 'hedgeDca' | 'hedgeCombo'
  dealId?: string
  price: string
  quantity: string
  baseAssetName?: string
  quoteAssetName?: string
  orderId: string
  executedQty: string
  clientOrderId: string
}

export type GeneralFuture = {
  symbol: string
  created: Date
  exchange: ExchangeEnum
  exchangeUUID: string
  exchangeName: string
  leverage: string
  side: PositionSide_LT
  price: string
  quantity: string
  baseAssetName?: string
  quoteAssetName?: string
  positionId: string
  botId?: string
  botName?: string
  botType?: 'dca' | 'grid' | 'terminal' | 'combo' | 'hedgeDca' | 'hedgeCombo'
  marginType: BotMarginTypeEnum
}

export type CSV = {
  a: string
  p: string
  q: string
  f: string
  l: string
  T: string
  m: string
  M: string
}

export type CSVCandle = {
  o: string
  h: string
  l: string
  c: string
  v: string
  t: string
}

export type BacktestingSettings = {
  userFee: number
  slippage: string
  firstDataTime?: number
  lastDataTime?: number
  RFR?: string
  MAR?: string
  usage?: 'maxRealUsage' | 'maxTheoreticalUsage'
  pair?: string
  multiIdependent?: boolean
  multiCombined?: boolean
}

export enum MaintenanceServicesEnum {
  dca = 'dca',
  combo = 'combo',
  grid = 'grid',
  hedgeCombo = 'hedgeCombo',
  hedgeDca = 'hedgeDca',
}

export interface MaintenanceSchema extends SchemaI {
  text: string
  title: string
  scheduledDate: Date
  duration: number
  active: boolean
  services?: MaintenanceServicesEnum[]
  textShort: string
  titleShort: string
}

export type CreateBotDto = {
  do: 'create'
  botType: BotType
  botId: string
  args: unknown[]
  userId: string
  exchange: ExchangeEnum
}

export type MethodBotDto = {
  do: 'method'
  botType: BotType
  botId: string
  method: string
  args: unknown[]
  responseId?: string
  ping?: string
}

export type UpdateBotExchangeDto = {
  do: 'update'
  exchangeUUID: string
  key: string
  secret: string
  passphrase?: string
  userId: string
  keysType?: CoinbaseKeysType
  okxSource?: OKXSource
  bybitHost?: BybitHost
}

export type UpdateBotExchangeInfoDto = {
  do: 'exchangeInfo'
  info: ClearPairsSchema[]
  exchange: ExchangeEnum
}

export type DeleteBotDto = {
  do: 'delete'
  botId: string
  botType: BotType
}

export type BotWorkerDto =
  | CreateBotDto
  | MethodBotDto
  | UpdateBotExchangeDto
  | UpdateBotExchangeInfoDto
  | DeleteBotDto
  | RAMDump
  | UpdateLogLevel

export type RAMDump = {
  do: 'ramDump'
}

export type UpdateLogLevel = {
  do: 'updateLogLevel'
  logLevel: LogLevel
}

export type BacktestOnboardingWorkerDto = {
  do: 'onboarding'
  data: {
    presets: {
      id: string
      exchange: ExchangeEnum
      type: BotType
      from?: number
      to?: number
      interval?: ExchangeIntervals
      fromBacktest?: boolean
    }[]
    userId: string
    encryptedToken: string
  }
}

export type BacktestServerSideWorkerDto = {
  do: 'serverSide'
  data: {
    payload: ServerSideBacktestPayload
    userId: string
    requestId: string
    encryptedToken: string
  }
}

export type BacktestWorkerDto =
  | BacktestOnboardingWorkerDto
  | BacktestServerSideWorkerDto

export type BotParentCreateEventDto = {
  event: 'createBot'
  botId: string
  create: boolean
}

export type BotParentReponseEventDto = {
  event: 'response'
  botId: string
  responseId: string
  response: unknown
}

export type BotParentIndicatorEventDto = {
  event: 'subscribeIndicator'
  botId: string
  data: {
    indicatorConfig: IndicatorConfig
    interval: ExchangeIntervals
    symbol: string
    exchange: ExchangeEnum
    test: boolean
    limitMultiplier?: number
    load1d?: boolean
  }
  responseId: string
  responseParams: {
    uuid: string
    symbol: string
  }
  type: BotType
  /**
   * Restart beacon of the sending process (`botService${BotServiceType}`), so
   * the indicator service can drop exactly that process's subscriptions when
   * it restarts. Absent from older senders.
   */
  service?: string
}

export type BotParentUnsubscribeIndicatorEventDto = {
  event: 'unsubscribeIndicator'
  id: string
  botId: string
  responseId: string
  type: BotType
}

export type InputDeal = {
  _id: string
  settings: {
    futures: CleanDCADealsSchema['settings']['futures']
    marginType: CleanDCADealsSchema['settings']['marginType']
    leverage: CleanDCADealsSchema['settings']['leverage']
    comboTpBase: CleanDCADealsSchema['settings']['comboTpBase']
    coinm: CleanDCADealsSchema['settings']['coinm']
    profitCurrency: CleanDCADealsSchema['settings']['profitCurrency']
  }
  currentBalances: CleanDCADealsSchema['currentBalances']
  initialBalances: CleanDCADealsSchema['initialBalances']
  feePaid: CleanDCADealsSchema['feePaid']
  profit: {
    total: CleanDCADealsSchema['profit']['total']
    pureBase: CleanDCADealsSchema['profit']['pureBase']
    pureQuote: CleanDCADealsSchema['profit']['pureQuote']
  }
  avgPrice: CleanDCADealsSchema['avgPrice']
  strategy: CleanDCADealsSchema['strategy']
  usage: CleanDCADealsSchema['usage']
  stats: CleanDCADealsSchema['stats']
  reduceFunds: CleanDCADealsSchema['reduceFunds']
  flags: CleanDCADealsSchema['flags']
  tpFilledHistory: CleanDCADealsSchema['tpFilledHistory']
  tpHistory?: CleanDCADealsSchema['tpHistory']
  botId: string
}

export type InputGrid = {
  _id: string
  exchange: ClearBotSchema['exchange']
  initialBalances: ClearBotSchema['initialBalances']
  initialPrice: ClearBotSchema['initialPrice']
  currentBalances: ClearBotSchema['currentBalances']
  realInitialBalances: ClearBotSchema['realInitialBalances']
  settings: {
    marginType: ClearBotSchema['settings']['marginType']
    leverage: ClearBotSchema['settings']['leverage']
    profitCurrency: ClearBotSchema['settings']['profitCurrency']
  }
  position: ClearBotSchema['position']
  closeEntry?: ClearBotSchema['closeEntry']
  profit: {
    total: ClearBotSchema['profit']['total']
    freeTotal?: ClearBotSchema['profit']['freeTotal']
  }
  bookedSinceBaseline?: ClearBotSchema['bookedSinceBaseline']
  stats: ClearBotSchema['stats']
}

export type BotParentProcessStatsEventDtoDcaCombo = {
  event: 'processStats'
  botId: string
  botType: BotType.combo | BotType.dca
  payload: {
    combo: boolean
    data: PriceMessage
    deal: InputDeal
    fee: number
    usdRate: number
  }
}

export type BotParentRemoveStatsEventDtoDcaCombo = {
  event: 'removeStats'
  botType: BotType.combo | BotType.dca
  dealId: string
}

/**
 * A grid bot is tracked per BOT, not per deal, and its stats are sampled at
 * most once a minute — so the window it stops in is never sampled and never
 * written. The removal therefore carries the price the bot is stopping on, so
 * the monitor can take one final measurement before it flushes and drops the
 * entry (spec 064).
 */
export type BotParentRemoveStatsEventDtoGrid = {
  event: 'removeStats'
  botType: BotType.grid
  payload: {
    data: PriceMessage
    bot: InputGrid
  }
}

export type BotParentRemoveStatsEventDto =
  | BotParentRemoveStatsEventDtoDcaCombo
  | BotParentRemoveStatsEventDtoGrid

export type BotParentProcessStatsEventDtoGrid = {
  event: 'processStats'
  botId: string
  botType: BotType.grid
  payload: {
    data: PriceMessage
    bot: InputGrid
  }
}

export type BotParentProcessStatsEventDto =
  | BotParentProcessStatsEventDtoDcaCombo
  | BotParentProcessStatsEventDtoGrid

export type BotParentBotClosed = {
  event: 'botClosed'
  botId: string
  botType: BotType
}

export type BotParentEventsDto =
  | BotParentCreateEventDto
  | BotParentReponseEventDto
  | BotParentIndicatorEventDto
  | BotParentUnsubscribeIndicatorEventDto
  | BotParentProcessStatsEventDto
  | BotParentBotClosed
  | BotParentRestartFinishedEventDto

/**
 * A bot has finished re-hydrating after a service restart.
 *
 * The restart-stats writer runs inside the worker thread, so the parent — which
 * owns the restart window and knows which bots were expected — otherwise has no
 * way to learn which of them actually came back. This carries that one fact
 * across the boundary.
 */
export type BotParentRestartFinishedEventDto = {
  event: 'restartFinished'
  botId: string
}

export type ParentIndicatorMessage = {
  event: 'indicatorData'
  data: IndicatorHistory[]
  id: string
  price: number
}

export type ServerSideBacktestPayload =
  | {
      type: BotType.dca | BotType.combo
      data: Omit<DCABacktestingInput, 'prices' | 'symbols' | 'exchange'> & {
        exchange: ExchangeEnum
        exchangeUUID: string
      }
      config: BacktestingSettings & { periodName?: string }
      /**
       * Strategy vs random for a saved backtest of this user: the run uses
       * random entries (`edge: random`) and writes only `randomEdge` (and
       * `dealStats` when the backtest has none) onto that backtest. No new
       * backtest is saved and no deals are kept.
       */
      edge?: { type: 'random'; backtestId: string }
    }
  | {
      type: BotType.grid
      data: Omit<GRIDBacktestingInput, 'prices' | 'symbols' | 'exchange'> & {
        exchange: ExchangeEnum
        exchangeUUID: string
      }
      config: BacktestingSettings & { periodName?: string }
    }

export const timeIntervalMap = {
  [ExchangeIntervals.oneM]: 60 * 1000,
  [ExchangeIntervals.threeM]: 3 * 60 * 1000,
  [ExchangeIntervals.fiveM]: 5 * 60 * 1000,
  [ExchangeIntervals.fifteenM]: 15 * 60 * 1000,
  [ExchangeIntervals.thirtyM]: 30 * 60 * 1000,
  [ExchangeIntervals.oneH]: 60 * 60 * 1000,
  [ExchangeIntervals.twoH]: 2 * 60 * 60 * 1000,
  [ExchangeIntervals.fourH]: 4 * 60 * 60 * 1000,
  [ExchangeIntervals.eightH]: 8 * 60 * 60 * 1000,
  [ExchangeIntervals.oneD]: 24 * 60 * 60 * 1000,
  [ExchangeIntervals.oneW]: 7 * 24 * 60 * 60 * 1000,
}

export type WorkerUpdateDto =
  | {
      event: 'end'
    }
  | { event: 'queueCandle'; key: string; responseId: string }
  | { event: 'unQueueCandle'; key: string }

export type DynamicArPrices = { id: string; value: number }

export type ExchangeTimeProfile = {
  attempts: number
  incomingTime: number
  outcomingTime: number
  inQueueStartTime: number
  inQueueEndTime: number
  exchangeRequestStartTime: number
  exchangeRequestEndTime: number
}

export type BalancerTimeProfile = Partial<ExchangeTimeProfile> & {
  balancerIncomingTime: number
  balancerOutcomingTime: number
  balancerRequestStartTime: number
  balancerRequestEndTime: number
}

export type ExchangeRequestTimeProfile = Partial<BalancerTimeProfile> & {
  /**
   * Time spent resolving this request's credentials before it could be sent,
   * and whether that was served from memory.
   *
   * Optional because most builds never populate it.
   *
   * Recorded per request as a duration rather than as a hit/miss flag: the flag
   * would have to come from a process-wide resolver, and under concurrency one
   * request could read another's result. The duration is unambiguous and the
   * distribution is sharply bimodal anyway — a cached resolve is sub-millisecond
   * and an uncached one is a network round trip — so the hit rate falls out of
   * the data without anything having to assert it.
   */
  credentialResolveMs?: number
  appIncomingTime: number
  appOutcomingTime: number
  appRequestStartTime: number
  appRequestEndTime: number
  appAttempts: number
  exchange: ExchangeEnum
  requestName: string
  exchangeBalancerDiff?: number
  balanacerAppDiff?: number
  /**
   * Connector instance that served the request — its `SERVER_ALIAS`
   * (e.g. `http://10.0.0.1:7507`). Set by the balancer, which is the only
   * component that knows the routing decision; the connector never sets it.
   *
   * Optional because responses that never went through the balancer (paper
   * trading, cached paths) have no serving instance.
   *
   * Exists so request timing can be grouped per instance. Without it every
   * instance blends into one average, which hides a per-instance difference
   * entirely — the fleet runs one instance per egress IP, and they need not
   * be equivalent.
   */
  server?: string
  /**
   * Who the request was made for and from which code path — what turns "the
   * venue budget is full" into "this account, from this caller, is filling
   * it". Each is optional: a client is not always built with a user or bot in
   * hand, and `accountRef` alone (a fingerprint of the stored key) still
   * groups requests per exchange account.
   */
  userId?: string
  botId?: string
  exchangeUUID?: string
  accountRef?: string
  caller?: string
  /**
   * Balance reads only: what the per-account balance limiter would have done
   * with this read (`merge` / `reuse` / `budget` / `live`). Recorded, not
   * enforced — see `core/src/exchange/balanceLimiter.ts`.
   */
  limiter?: string
}

export interface ExchangeRequestTimeProfileSchema
  extends SchemaI, ExchangeRequestTimeProfile {
  exchangeTotal: number
  exchangeQueueTotal: number
  exchangeRequestTotal: number
  balancerTotal: number
  balancerRequestTotal: number
  appTotal: number
  appRequestTotal: number
}

export type DealHistory = {
  time: number
  perc: number
  total: number
  totalUsd: number
  usage: number
  duration: number
  dcaOrders: number
  symbol: string
  id: string
}

export type DealStopLossCombo = { sl: number; tp: number }

export interface UserProfitByHour extends SchemaI {
  userId: string
  time: number
  profitUsd: number
  botType: BotType
  terminal?: boolean
  paperContext: boolean
  /** Exchange connection the profit was made on. Missing on rows written before 1.101.0. */
  exchangeUUID?: string
  /**
   * The part of `profitUsd` that was made in a reporting fiat (EUR on LINK-EUR),
   * in that fiat, keyed by currency code. A user reporting in that currency is
   * shown this amount at face value instead of a USD → fiat round trip.
   * `profitFiatUsd` holds the same part's USD value (already inside
   * `profitUsd`), so the remainder is `profitUsd - profitFiatUsd[code]`.
   * Missing on rows written before the field existed.
   */
  profitFiat?: Record<string, number>
  profitFiatUsd?: Record<string, number>
}

/**
 * One UTC day's fiat rates (1 unit of currency = `rates[code]` USD), used to
 * value realized profit at the rate of the day it was made. `day` is the UTC
 * midnight in ms. Days without a published rate (weekends, holidays) are
 * stored with the last known one carried forward.
 */
export interface FxRateDaySchema extends SchemaI {
  day: number
  rates: Record<string, number>
  source?: string
}

export const rabbitIndicatorsKey = 'indicatorsActions'
export const serviceLogRedis = 'serviceLog'
export const rabbitExchange = 'gainium'
export const liveupdate = 'liveupdate'
export const rabbitUsersStreamKey = 'usersStreamAction'
export const setToRedisDelay = 750

export type IndicatorCb = (
  data: IndicatorHistory[],
  price: number,
  is1d?: boolean,
) => any

export type IndicatorSubscribers = {
  id: string
  is1d?: boolean
}

export type IndicatorWorkerResponsePayload = {
  event: 'indicatorUpdate'
  payload: { id: string; data: IndicatorHistory[]; price: number }
}

export type IndicatorCreationConfig = {
  indicatorConfig: IndicatorConfig
  interval: ExchangeIntervals
  symbol: string
  symbolCode?: string
  exchange: ExchangeEnum
  test?: boolean
  limitMultiplier?: number
  load1d?: boolean
  /** When the pair was found missing from `pairs`; unset for a listed pair. */
  pairMissingSince?: number
}

export type SubscribeInternalIndicatorReponse = {
  id: string
  data?: IndicatorHistory[]
  lastPrice?: number
}

export type IndicatorServiceParentMessageCreateIndicator = {
  event: 'createIndicator'
  payload: IndicatorCreationConfig
  response: string
  id: string
}

export type IndicatorServiceParentMessageDeleteIndicator = {
  event: 'deleteIndicator'
  response: string
  id: string
}

export type IndicatorUpdateLogLevelIndicator = {
  event: 'updateLogLevel'
  logLevel: LogLevel
}

export type IndicatorServiceChildMessageCreateIndicator = {
  response: string
}

export type IndicatorServiceChildMessageDeleteIndicator = {
  response: string
}

export type IndicatorServiceChildMessageSubscribeIndicator = {
  response: string
  data: SubscribeInternalIndicatorReponse
}

export type IndicatorServiceParentMessageSubscribeIndicator = {
  event: 'subscribe'
  payload: [string | undefined, boolean | undefined]
  id: string
  response: string
}

export type IdicatorServiceChildMessageUnsubscribeIndicator = {
  response: string
  data: number
}

export type IndicatorServiceParentMessageUnsubscribeIndicator = {
  event: 'unsubscribe'
  payload: [string]
  id: string
  response: string
}

export type IndicatorServiceChildMessageRemoveCallback = {
  response: string
}

export type IndicatorServiceParentMessageRemoveCallback = {
  event: 'removeCallback'
  /** [room] drops every subscriber; [room, subscriberId] drops only that one */
  payload: [string] | [string, string]
  id: string
  response: string
}

export type IndicatorServiceParentMessageSetPairMissing = {
  event: 'setPairMissing'
  /** When the pair was found missing, or null when it is listed again */
  payload: [number | null]
  id: string
  response: string
}

export type IndicatorState = {
  id: string
  type: IndicatorEnum
  indicatorName: string
  exchange: ExchangeEnum
  symbol: string
  symbolCode?: string
  interval: ExchangeIntervals
  period: number
  loaded: boolean
  closed: boolean
  is1d: boolean
  test: boolean
  limitMultiplier: number
  warmupCandles: number
  allowedToProcessPriceUpdate: boolean
  subscribers: number
  data: IndicatorHistory[]
  lastPrice: number
  lastCandle: {
    open: string
    high: string
    low: string
    close: string
    volume: string
  }
  current: { o: number; h: number; l: number; c: number; v: number }
  start: number
  to: number
  lastCandleTime: number
  lastCandleTimestamp: number
  lastSentUpdateAt: number
  recentCandleStarts: number[]
}

export type IndicatorServiceChildMessageGetState = {
  response: string
  data: IndicatorState | null
}

export type IndicatorServiceParentMessageGetState = {
  event: 'getState'
  payload: []
  id: string
  response: string
}

export type IndicatorServiceChildMessage =
  | IndicatorServiceChildMessageCreateIndicator
  | IndicatorServiceChildMessageSubscribeIndicator
  | IdicatorServiceChildMessageUnsubscribeIndicator
  | IndicatorServiceChildMessageRemoveCallback
  | IndicatorServiceChildMessageGetState

export type IndicatorServiceParentMessage =
  | IndicatorServiceParentMessageCreateIndicator
  | IndicatorServiceParentMessageSubscribeIndicator
  | IndicatorServiceParentMessageUnsubscribeIndicator
  | IndicatorServiceParentMessageRemoveCallback
  | IndicatorServiceParentMessageSetPairMissing
  | IndicatorServiceParentMessageDeleteIndicator
  | IndicatorServiceParentMessageGetState
  | IndicatorUpdateLogLevelIndicator

export type IndicatorServiceParentMessageMethods =
  | IndicatorServiceParentMessageSubscribeIndicator
  | IndicatorServiceParentMessageUnsubscribeIndicator
  | IndicatorServiceParentMessageRemoveCallback
  | IndicatorServiceParentMessageSetPairMissing
  | IndicatorServiceParentMessageGetState

export interface MigrationSchema extends SchemaI {
  version: number
}

export type MigrationJob = {
  version: number
  job: () => Promise<void>
  /**
   * Optional read-only preview of {@link job}: counts the documents `job()`
   * would touch, using the same filter, and writes nothing. Lets an operator
   * size a bulk data migration before running it. A migration that has no
   * cheap count, or nothing countable to preview, simply omits this.
   */
  dryRun?: () => Promise<number>
}

export enum BotServiceQueues {
  gridQueue = 'gridQueue',
  dcaQueue = 'dcaQueue',
  comboQueue = 'comboQueue',
  hedgeComboQueue = 'hedgeComboQueue',
  hedgeDcaQueue = 'hedgeDcaQueue',
}

export enum OrderCurrencyEnum {
  base = 'base',
  quote = 'quote',
  perc = 'perc',
}

export enum GlobalVariablesTypeEnum {
  text = 'text',
  int = 'int',
  float = 'float',
}

export type RelatedBot = {
  id: string
  name: string
}

export interface GlobalVariablesSchema extends SchemaI {
  name: string
  value: string | number
  type: GlobalVariablesTypeEnum
  botAmount: number
  userId: string
}

export type CleanGlobalVariablesSchema = ExcludeDoc<GlobalVariablesSchema>

/** Spec 404: a coin (base asset) in a coin list, with when it was added. */
export type CoinListCoin = {
  asset: string
  addedAt: Date
}

export type CoinListRole = 'blacklist'

export type CoinListSource = 'manual' | 'screener' | 'builtin'

/** Spec 404: a user's named list of coins; one may be the blacklist. */
/** Spec 406: a bot whose pairs follow a coin list. */
export interface BotPairSource {
  /** A coinlists _id of the bot's owner, or `builtin:<key>`. */
  listId: string
  /** The list version the bot's pairs were last built from. */
  syncedVersion: number
  /** Coins (coinKey) already reported as skipped; never reported twice. */
  skipped: string[]
}

/** Spec 406: a list edit staged until "Save changes" (lists bots follow). */
export interface CoinListPending {
  coins: string[]
  quote: string | null
  at: Date
}

export interface CoinListSchema extends SchemaI {
  userId: string
  name: string
  role?: CoinListRole | null
  source?: CoinListSource
  /** Quote "Add from list" pairs the coins with; null = decided by the bot. */
  quote?: string | null
  coins: CoinListCoin[]
  /** Spec 406: +1 on every committed change of coins or quote. */
  version?: number
  /** Spec 406: staged edit of a list that bots follow. */
  pending?: CoinListPending | null
}

/**
 * Spec 424: one persisted dashboard store of a user, kept server-side so the
 * user's dashboards follow them across browsers and devices. `value` is the
 * store's JSON text (the dashboard's own shape, opaque to the server); null
 * after the inactive-account cleanup cleared it (`clearedAt` set).
 */
export interface UserDashboardSchema extends SchemaI {
  userId: string
  key: string
  value: string | null
  /** +1 on every write; a save must name the version it was based on. */
  version: number
  clearedAt?: Date | null
}

export type CreateComboBotInput = ComboBotSettings & {
  baseAsset?: string[]
  quoteAsset?: string[]
  exchange: ExchangeEnum
  exchangeUUID: string
  vars?: BotVars | null
  pairSource?: BotPairSource | null
}

export type CreateGridBotInput = BotSettings & {
  exchange: ExchangeEnum
  exchangeUUID: string
  vars?: BotVars | null
}

export type HedgeBotSettings = Pick<
  ComboBotSettings,
  | 'useTp'
  | 'tpPerc'
  | 'useSl'
  | 'slPerc'
  | 'comboTpBase'
  | 'comboTpLimit'
  | 'comboSlLimit'
  | 'dealCloseConditionSL'
  | 'dealCloseCondition'
>
/** Main-app spec 580: a bot's webhook secret (sealed) and whether it is required. */
export interface BotWebhookSecretFields {
  webhookSecret?: string
  webhookSecretRequired?: boolean
}

export interface HedgeBotSchema
  extends
    SchemaI,
    BotWebhookSecretFields,
    Pick<
      MainBot,
      | 'paperContext'
      | 'profitByAssets'
      | 'showErrorWarning'
      | 'status'
      | 'statusReason'
      | 'userId'
      | 'uuid'
      | 'workingShift'
      | 'isDeleted'
      | 'deleteTime'
      | 'share'
      | 'shareId'
      | 'cost'
    >,
    Pick<
      DCABotSchema,
      'profit' | 'symbol' | 'stats' | 'symbolStats' | 'flags'
    > {
  bots: ComboBotSchema[]
  initialBalances: {
    long: DCABotSchema['initialBalances']
    short: DCABotSchema['initialBalances']
  }
  currentBalances: {
    long: DCABotSchema['currentBalances']
    short: DCABotSchema['currentBalances']
  }
  assets: {
    long: DCABotSchema['assets']
    short: DCABotSchema['assets']
  }
  sharedSettings?: HedgeBotSettings
  /**
   * `signal`: a Signal Bot (spec 347) — two DCA legs driven only by signals
   * sent to this container's uuid. Missing = an ordinary hedge bot.
   */
  kind?: HedgeBotKind
  signalSettings?: SignalBotSettings
  /** Signal Bot: the last signal it received (test signals excluded). */
  lastSignal?: SignalBotLastSignal
  /** Signal Bot: refused / failed / partial signals since the log was last seen. */
  unreadProblems?: number
  /** Signal Bot: the webhook secret, encrypted (`select: false`). */
  signalSecret?: string
  /** When `status` last changed (ms). Signal Bot: dates a leg's failed start. */
  statusAt?: number
}

/**
 * Signal Bot: one side is not running while the bot is (spec 347). Derived on
 * read, never stored. `side` is `both` when neither side runs.
 */
export type SignalLegProblem = {
  side: 'long' | 'short' | 'both'
  status: string
  reason: string
  at?: number
}

export type SignalBotLastSignal = {
  at: number
  outcome: SignalLogOutcome
  reason?: string
  symbol?: string
}

export type HedgeBotKind = 'hedge' | 'signal'

/** Signal Bot behaviour (spec 347). */
export type SignalBotSettings = {
  /** Trade the short side. Futures default on, spot default off. */
  allowShort: boolean
  /** Strategy mode: open a position the bot missed (strategy already in it). */
  openOnReconcile: boolean
  /** Manual mode: an enter on the opposite side closes, then opens. */
  reverseOnOpposite: boolean
  /** Refuse a signal whose `timestamp` is older than this. 0 = off. */
  maxSignalAgeSec: number
  /** Manual mode: an enter's `size` sets the new deal's quote amount. */
  sizeFromSignal: boolean
  /**
   * Spec 347 (2026-12-02): pairs come from the signal and are added on first
   * use. Set on every bot created or saved since; a bot without it keeps its
   * stored pairs as its allow-list (the behaviour before).
   */
  pairsFromSignal?: boolean
  /** Only pairs quoted in one of these assets (e.g. USDT). Empty = any. */
  quoteFilter?: string[]
  /** Only these pairs (exchange symbols). Empty = any. */
  allowPairs?: string[]
  /** Never these pairs (exchange symbols). */
  blockPairs?: string[]
  /**
   * How a close the signal asks for is executed (a strategy going flat, the
   * close half of a reversal, a full exit action). Absent = market, as before.
   * The bot's own take profit and stop loss use the legs' tpExecution /
   * slExecution.
   */
  closeExecution?: OrderExecution | null
}

export type SignalLogOutcome =
  | 'executed'
  | 'partial'
  | 'noop'
  | 'duplicate'
  | 'refused'
  | 'failed'
  /** `"test": true` — guards and plan only, nothing traded. */
  | 'test'

/** One received Signal Bot signal (collection `signallogs`, spec 347). */
export interface SignalLogSchema extends SchemaI {
  botId: string
  userId: string
  paperContext: boolean
  symbol: string
  mode: 'strategy' | 'manual'
  action: string
  signalId?: string
  payloadSummary?: string
  plan: string[]
  outcome?: SignalLogOutcome
  reason?: string
  receivedAt: number
  finishedAt?: number
  /** The body as received (JSON, ≤ 4 KB, `…` when cut). */
  rawPayload?: string
  /** The signal's own `timestamp`, parsed (epoch ms). */
  signalAt?: number
  /** receivedAt − signalAt. */
  lagMs?: number
  /** Deals the signal opened, changed or closed. */
  dealIds?: string[]
  /** A `"test": true` signal: nothing was traded. */
  test?: boolean
  /** TTL anchor (30 days). */
  expireAt: Date
}

export type CleanHedgeBotSchema = ExcludeDoc<HedgeBotSchema>

export enum ResetAccountTypeEnum {
  whole = 'whole',
  paper = 'paper',
  live = 'live',
  softLive = 'softLive',
}

export type ResetLogStatus = 'ok' | 'error' | 'skipped'

export interface ResetLogEntry {
  step: string
  collection?: string
  deletedCount?: number
  status: ResetLogStatus
  reason?: string
  at: Date
}

export interface BrokerCodesSchema extends SchemaI {
  exchange: ExchangeEnum
  zone?: string
  code: string
}

export type CleanBrokerCodesSchema = ExcludeDoc<BrokerCodesSchema>
export type InputRequest = {
  token: string
  userAgent?: string
  req: {
    user?: { username: string; authorized: boolean }
    cookies: { a?: string; aid?: string; gdid?: string }
  }
  // Express response — present in the GraphQL context so auth resolvers can set
  // the device cookie (gdid) on a successful login. Typed loosely (only the
  // `cookie` method is used) to avoid pulling express types into core.
  res?: { cookie: (name: string, value: string, options?: unknown) => unknown }
  paperContext: boolean
  ip?: string
  // Opaque device id resolved from the gdid cookie (or freshly minted on this
  // request). Used to record loginHistory and detect new devices.
  deviceId?: string
}

export enum BybitHost {
  eu = 'eu',
  com = 'com',
  nl = 'nl',
  tr = 'tr',
  kz = 'kz',
  ge = 'ge',
}

export type LogLevel = 'error' | 'info' | 'warn' | 'debug'

export type CreateDCABotInput = DCABotSettings & {
  baseAsset?: string[]
  quoteAsset?: string[]
  exchange: ExchangeEnum
  exchangeUUID: string
  uuid?: string
  vars?: BotVars | null
}

export enum StreamWatchdogConfigStatusEnum {
  on = 'on',
  off = 'off',
}

export enum StreamWatchdogConfigTypeEnum {
  user = 'user',
  auto = 'auto',
}

export interface StreamWatchdogConfigSchema extends SchemaI {
  status: StreamWatchdogConfigStatusEnum
  type: StreamWatchdogConfigTypeEnum
}
