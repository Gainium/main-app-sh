import { isMainThread, parentPort, threadId } from 'worker_threads'
import { profitByHourInc, type FiatProfitPart } from '../utils/fiatProfit'
import { inverseAverageEntry } from './inverseEntry'
import { v4 } from 'uuid'
import type DB from '../db'
import type {
  CleanMainBot as IMainBot,
  ClearOrderSchema,
  ExcludeDoc,
  FreeAsset,
  WalletBalance,
  Grid,
  Order,
  OrderQuarantine,
  OrderTypeT,
  UserDataStreamEvent,
  CommonOrder,
  ExecutionReport,
  ClearPairsSchema,
  GridType,
  DCABotSettings,
  Currency,
  PositionInBot,
  WorkingShift,
  CoinbaseKeysType,
  SpotUpdate,
  OrderAdditionalParams,
  OrderStatusType,
  OKXSource,
  BotVars,
  ClearDCABotSchema,
  BaseReturn,
  PriceMessage,
  BybitHost,
  AccountFill,
} from '../../types'
import {
  PositionSide,
  MarginType,
  BotMarginTypeEnum,
  StrategyEnum,
  FuturesStrategyEnum,
  serviceLogRedis,
  setToRedisDelay,
  liveupdate,
  rabbitUsersStreamKey,
} from '../../types'
import {
  BotStatusEnum,
  BotType,
  DCADealStatusEnum,
  ExchangeEnum,
  MessageTypeEnum,
  OrderSideEnum,
  OrderTypeEnum,
  StatusEnum,
  TypeOrderEnum,
  DCATypeEnum,
  TerminalDealTypeEnum,
  getSellBuyCountReturn,
} from '../../types'
import {
  accrueStreamFee,
  feeAfterAnswerFills,
  feeAfterFilledLookup,
  hasObservedFee,
  lateFillFeeFields,
  observedFeeOf,
  streamFeeFields,
  streamBuilderFee,
} from './orderFee'
import { isFillEvidenceFree, statesQuantity } from './fillEvidence'
import { marketReference, placementStampsOf } from './orderSlippage'
import {
  acknowledgementPredatesCancel,
  confirmedCancelTime,
  executionReportRewindsOrder,
  executionReportUnfillsOrder,
  heldExecutionAheadOfAnswer,
} from './staleExecutionReport'
import {
  canRecoverReduceOnlyRemainder,
  isKrakenUsdmUnderfilledReduceOnlyClose,
} from './reduceOnlyRemainder'
import { isFullyExecutedMarketPartial } from './marketEntryFill'
import {
  isBelowVenueMinOrderValue,
  isCancelledLimitDcaOrder,
  isVenueCanceledRemainderFill,
} from './remainderFill'
import { bitgetSpotMarketBuyQty } from './bitgetMarketBuyAmount'
import { statsAfterReset } from './dca/botStatsReset'
import { isBuilderFeeExchange } from '../exchange/builderFeeVenues'
import {
  asterBuilderFeeRate,
  asterFeeAssetOf,
} from '../exchange/asterBuilderFee'
import ExchangeChooser from '../exchange/exchangeChooser'
import { withExchangeCaller } from '../exchange/requestContext'
import Exchange from '../exchange'
import { MathHelper } from '../utils/math'
import { isStoredBalanceStale } from '../utils/restPolledBalance'
import { placedOrderRecord, tradedAsTaker } from './placedOrderType'
import utils, { isPaper } from '../utils'
import { resolveConnection } from '../utils/credentials'
import {
  isAmbiguousOrderFailure,
  isPlacementReadBackMiss,
  isBatchRouteUnavailable,
  isTransportRetryExhausted,
} from '../utils/exchange'
import { batchCancelEnabled, batchPlaceEnabled } from './batchFlags'
import OpenOrderBatcher from './openOrderBatcher'
import logger from '../utils/logger'
import { IdMute, IdMutex } from '../utils/mutex'
import * as crypto from 'crypto'
import {
  complianceRestriction,
  convertComboBotToObject,
  exchangeProblems,
  exchangeRateLimit,
  convertDCABotToObject,
  exchangeRules,
  futuresPosition,
  getErrorSubType,
  indicatorsError,
  marketClosed,
  orderPrice,
  orderProcessing,
  orderWaitingForPrice,
  positionLeftOpen,
  unplaceableGridOrderSubType,
  orderBelowExchangeMinSubType,
  webhookSignalIgnored,
} from './utils'
import {
  isBelowMinNotionalRefusal,
  isPriceBandRefusal,
  priceBandRepriceTarget,
  repricesOnPriceBand,
} from './priceBandReprice'
import { isSettlementOrderId } from './dca/contractSettlement'
import { isMarketBeyondLadder } from './dca/gridBreakpoints'
import { runningRemainderReason } from './dca/overCloseCap'
import { keepRebuildBooking } from './dca/rebuildCancel'
import {
  MARKET_CLOSED_SPELL_GAP_MS,
  balanceRefusalExpired,
  balanceRefusalGaveUpNotice,
  balanceRefusalNotice,
  gridBalanceRefusalNotice,
  isBalanceRetriedOrder,
  isBalanceGivenUpDcaLevel,
  type LevelGiveUpReason,
  closedPairReason,
  marketClosedLevelKey,
  marketClosedNotice,
  isVenuePostOnlyRefusal,
  postOnlyRefusalNotice,
  isReduceOnlyRoomRefusal,
  reduceOnlyRoomRefusalNotice,
  marketClosedRetryDelay,
  takeDueLevels,
} from './marketClosedRetry'
import { NoticeSpells } from './noticeSpell'
import {
  BalanceRefusalSpells,
  balanceRefusalLevelKey,
} from './balanceRefusalSpell'
import {
  HeldOutOfBandOrder,
  OutOfBandNotice,
  VenuePriceBand,
  bandForUnnamedRefusal,
  bandFromPairFilter,
  bandFractionFromReason,
  holdOutsideKnownBand,
  heldOutOfBandReason,
  heldPastLadderReason,
  isHeldOutOfBandReason,
  isAheadOfMarket,
  isWithinBand,
} from './outOfBandRetry'
import {
  UserNotice,
  tradingStoppedMessage,
  userNoticePayload,
  userNoticeRow,
} from './userNotice'
import { StoppedPairs } from './tradingStopped'
import {
  getSubTypeBehavior,
  getSubTypeLogPolicy,
  isPerSymbolSubType,
  logPolicyBucket,
  noteErrorRuleHit,
} from './errorRulesCache'
import QuantRulesGuard, { LEVEL2_VIOLATIONS } from './quantRulesGuard'
import { poisonedSnapshotProfitField } from './redisSnapshotGuard'
import {
  dropOrdersEndedUnfilled,
  mergeOpenOrdersIntoSnapshot,
  newestUpdateTime,
  takeFilledRows,
  unconfirmedOpenSnapshotIds,
} from './orderSnapshotMerge'
import { venueAnswerRegressesRow } from './venueAnswerRegression'
import {
  hyperliquidConfirmedAbsent,
  hyperliquidInconclusive,
  hyperliquidUnknownOid,
  judgeUnknownOid,
  type OpenOrdersRead,
} from './hyperliquidUnknownOid'
import {
  fillsAnswerIsPartialCancel,
  fillsRefusalIsPermanent,
  settleFromVenueFills,
  venuePartialIsFullFill,
  writeOffFillPages,
} from './venueFillsWriteOff'
import { isSpentStatus, siblingClientOrderIds } from './clientOrderIdReissue'
import { orderWriteFilter } from './orderWriteFilter'
import QtyStepGuard, {
  decimalsToStep,
  deriveAcceptedDecimals,
  isQtyDecimalsRefusal,
  venueQtyScaleFromRefusal,
} from './qtyStepGuard'
import {
  HEDGE_REFUSAL_MAX_AGE_MS,
  hedgeLegForSettings,
  isPositionSideRefusal,
  leverageLegForSettings,
  readHedgeMode,
} from './hedgeModeGuard'

/**
 * Retry budget for a deal whose start carries no timing of its own (ASAP): the
 * bot is meant to hold a position continuously, so abandoning the open would
 * strand it. Bounded anyway — a symbol that refuses this many times is not
 * going to accept the next one either.
 */
export const QUANT_RULES_RETRY_BUDGET_ASAP = 5
/** Budget for everything that is not a deal opening (a deferred re-send). */
const QUANT_RULES_RETRY_BUDGET_DEFAULT = 5
/**
 * Grid bots created after this instant reserve a quote-profit sell level at
 * the buy price one level below it (see `generateGridsOnPrice`). Must not
 * precede the deploy: a bot created between it and the deploy would have its
 * running ladder re-sized, and every order replaced, on the next fill.
 */
const gridSellReserveFixTime = Date.UTC(2026, 10, 2)
/** First backoff step; doubles per attempt, capped below. */
const QUANT_RULES_RETRY_BACKOFF_MS = 60_000
const QUANT_RULES_RETRY_BACKOFF_CAP_MS = 30 * 60_000
/**
 * Retries are spread randomly across this window instead of all firing at the
 * cooldown's expiry.
 *
 * Every order refused during one restriction shares that restriction's expiry,
 * so scheduling on it alone fires them in the same instant: a production
 * account had 39 opening orders retry, fill and place 39 take-profits inside a
 * single minute the moment an account-wide window lifted. Binance measures the
 * unfilled ratio per symbol in 10-minute buckets, so a burst like that lands
 * placed quantity on dozens of symbols at once with nothing executed against
 * it, records a violation on each, and 10 symbols at once re-opens the
 * account-wide restriction the burst was waiting out — 69 seconds after the
 * previous one expired, in that account's case. Spreading the herd is what
 * breaks the loop.
 */
const QUANT_RULES_RETRY_JITTER_MS = 5 * 60_000
/**
 * Stop retrying a symbol once it is within this many violations of the L2
 * threshold. Our own refused retry counts as a violation, so a retry made too
 * close to the line is the thing that trips it.
 */
const QUANT_RULES_VIOLATION_HEADROOM = 3
import ComplianceGuard from './complianceGuard'
import RiskTierGuard, {
  isRiskTierRefusal,
  type RiskTierLevel,
} from './riskTierGuard'
import GridReduceOnlyGuard, {
  type GridReduceOnlyLevel,
} from './gridReduceOnlyGuard'
import { isPositionAlreadyClosedReason } from './positionAlreadyClosed'
import { ReduceOnlyCap, reduceOnlyCapFromReason } from './combo/reduceOnlyCap'
import AuthFailureGuard, {
  isHardAuthFailure,
  isBuilderWalletUnfunded,
  BUILDER_WALLET_UNFUNDED_USER_MESSAGE,
  isKeyPermissionRefusal,
  isVenueLockout,
} from './authGuard'
import RetryBackoff from './retryBackoff'
import {
  RefusalGiveUp,
  type CloseFunds,
  type RefusalSpell,
  isClosingOrder,
  sellsDealCoins,
  waitsForFunds,
  classifyRefusal,
  isGiveUpTracked,
  refusalGiveUpNotice,
  refusalGivenUpSubType,
} from './refusalGiveUp'
import { wantsUserStreamOpen } from './userStreamReopen'
import { ConditionLatch, STANDING_CONDITION_REARM_MS } from './conditionLatch'
import {
  decidePairLeverage,
  leverageIsPerSide,
  LeverageHolder,
  PairLeverageDecision,
  pairLeverageKeptWarning,
  venueLeverage as readVenueLeverage,
} from './dca/pairLeverage'
import type { VenuePositionProbe } from './dca/positionReconcile'
import { PairLeverageLock } from './pairLeverageLock'
import { PriceStreamGapTracker } from './priceStreamGap'
import { awaitPositionFlat } from './opposingPositionSettle'
import { alertsEnabled, publishAlert } from '../notifications/publisher'
import type { AlertKind } from '../notifications/events'
import {
  opposingPositionRefusal,
  settleWindowFor,
  type OpposingHolder,
} from './opposingPositionOwner'
import { paperExchanges } from '../exchange/paper/utils'
import type { InitialGrid } from './helper'
import { gridLevelMinimum, type GridSizingReport } from './gridBudgetGuard'
import { ceilToStep } from './combo/gridVenueMinimum'
import { updateUserSteps } from '../utils/user'
import { QueryFilter, Types } from 'mongoose'
import { removePaperFormExchangeName } from '../exchange/helpers'
import { getIntersection } from '../utils/set'
import RedisClient, { RedisWrapper } from '../db/redis'
import {
  balanceDb,
  botDb,
  botEventDb,
  reconcileSweepDb,
  overCloseGuardDb,
  botMessageDb,
  brokerCodesDb,
  comboBotDb,
  comboDealsDb,
  dcaBotDb,
  dcaDealsDb,
  orderDb,
  rateDb,
  userDb,
  userProfitByHourDb,
} from '../db/dbInit'
import Rabbit from '../db/rabbit'
import { RunWithDelay } from '../utils/delay'
import {
  VENUE_CANCEL_REPLACE_DELAY_MS,
  type VenuePutBackBudget,
  isVenueCancelToReplace,
  isVenuePutBackStale,
  venueCancelReason,
  venueCancelReasonNote,
  venuePutBackDecision,
  venuePutBackLevelKey,
} from './venueCancelReplace'
import BotSharedData, { type StreamData } from './shared'
import SharedStream from './sharedStream'
import {
  assessUserStreamLiveness,
  FAILSAFE_HEARTBEAT_KEY,
  isPingMessage,
  parseProberHeartbeat,
  userStreamAckKey,
  USER_STREAM_ACK_TTL_SEC,
} from './userStreamLiveness'
import { parseBalanceChange } from '../utils/balanceChangeAnnouncer'
import FundingStream, { fundingChannel } from './fundingStream'
import FundingStore from './fundingStore'
import {
  collateralFundedNotice,
  poolCoversQuote,
  poolSizesPercentOrders,
  widenByPool,
} from './pooledMargin'
import { balanceForSymbol, walletNote, walletOfSymbol } from './walletBalance'
import { VenueSpotBuyLimit, type VenueAccountReader } from './venueSpotBuyLimit'
import {
  computeFunding,
  type SignedFill,
  type FundingComputeResult,
} from './fundingProcessor'
import { zeroFeeApplies } from './zeroFee'
import { isComboFundsOrderRow } from './combo/comboDealFunds'
import Bot from '.'
import { SKIP_REDIS } from '../config'
import { paceAccountLookup } from './reconcilePacing'
import { averageFillPrice } from './fillPrice'
import {
  closingOrderSl,
  orderCreatedEventDescription,
  orderFilledEventDescription,
} from './orderCreatedEvent'

type AccountCBFunctions = {
  sort: (a: ExecutionReport, b: ExecutionReport) => number
  onFilled?: (order: Order, updateTime: number) => Promise<void>
  onPartiallyFilled?: (order: Order, updateTime: number) => Promise<void>
  onCanceled?: (
    order: Order,
    updateTime: number,
    expired: boolean,
  ) => Promise<void>
  onNew?: (order: Order, updateTime: number) => Promise<void>
  onLiquidation?: (
    order: Order,
    updateTime: number,
    venueQty?: number,
  ) => Promise<void>
}

const { findUSDRate, sleep, id } = utils

/**
 * Kraken's ceiling on a free-text `cl_ord_id`, in characters.
 *
 * Kraken accepts a client order id in exactly three forms: long UUID
 * (8-4-4-4-12 hex), short UUID (32 hex, no dashes), or free ASCII text of at
 * most 18 characters. Only the last one can carry an id we chose, so it is the
 * budget {@link MainBot#getOrderId} generates a Kraken spot id inside.
 * `specs/010.kraken-spot-client-order-id-length.md`.
 */
export const KRAKEN_CL_ORD_ID_MAX_LENGTH = 18

/**
 * The most decimals Bitget's spot order-entry validator accepts on the amount
 * a MARKET BUY is sized in.
 *
 * This is deliberately NOT read from the symbol: Bitget's own `quotePrecision`
 * is the number that is wrong. `ICPUSDT` publishes 7 and then refuses the
 * order — `checkbdscale error value=4.9999286 checkscale=6`.
 * `specs/084.a-zero-remainder-and-an-over-scaled-market-buy-amount.md` §4.2.
 */
const BITGET_SPOT_QUOTE_MAX_SCALE = 6

/**
 * Return from findDiff function
 */
type findDiffReturn = {
  /**
   * Grids needed to cancel
   */
  cancel: Grid[]
  /**
   * Grids needed to place
   */
  new: Grid[]
}

const unknownOrderMessages = [
  'Unknown order',
  'order_not_exist_or_not_allow_to_cancel',
  'order_status_not_allow_to_cancel',
  'Order does not exist',
  'Order not found',
  'Order already closed',
  'Order cannot be canceled',
  'Order has been filled',
  'Order has been canceled',
  'Order being cancelled. Operation not supported',
  "Data sent for paramter 'qty' is not valid",
  'order not exists or too late to cancel',
  'Order cancellation failed as the order has been filled, canceled or does not exist',
  'validation.queryOrder.orderNotExist',
  'error.getOrder.orderNotExist',
  'Cannot find order to cancel',
  'UNKNOWN_CANCEL_ORDER',
  'UNKNOWN_CANCEL_FAILURE_REASON',
  'ORDER_IS_FULLY_FILLED',
  'Cannot cancel processing order',
  '订单不存在',
  'The order does not exist',
  'Order does not exist',
  'Order filled.',
  'Order cancelled.',
  'unknownOid',
  'order was never placed, already canceled, or filled',
  'EOrder:Unknown order',
  'EOrder:Order not found',
  'EOrder:Order already canceled',
  'EOrder:Order already closed',
  'EOrder:Cannot cancel order',
]

/**
 * The venue refused the request for RATE, not for anything about the order —
 * the same request can succeed later. Bybit: `Too many visits. Exceeded the API
 * Rate Limit.`
 */
const rateLimitMessages = ['too many visits', 'rate limit', 'too many requests']
const isRateLimitReason = (reason: string | undefined) => {
  const r = `${reason ?? ''}`.toLowerCase()
  return rateLimitMessages.some((m) => r.indexOf(m) !== -1)
}

const isUnknownOrderReason = (reason: string | null | undefined) => {
  const r = `${reason ?? ''}`.toLowerCase()
  return unknownOrderMessages.some((m) => r.indexOf(m.toLowerCase()) !== -1)
}

/**
 * The venue accepted an earlier cancel of this order and is still finishing
 * it. Kraken spot: `WOrder:Cancel pending` is a warning, not a refusal.
 */
const isCancelInProgressReason = (reason: string | null | undefined) => {
  const r = `${reason ?? ''}`
  return (
    r.indexOf('Order cancellation in progress') !== -1 ||
    r.indexOf(
      'Cancellation failed as the order is already under cancelling status',
    ) !== -1 ||
    r.indexOf('DUPLICATE_CANCEL_REQUEST') !== -1 ||
    r.indexOf('Cancel pending') !== -1
  )
}

/**
 * The venue will never cancel this order, so sending the cancel again cannot
 * help. Coinbase: an order it is filling as an RFQ.
 */
const uncancellableMessages = ['RFQ_ORDERS_CANNOT_BE_CANCELLED']
const isUncancellableReason = (reason: string | null | undefined) =>
  uncancellableMessages.some((m) => `${reason ?? ''}`.indexOf(m) !== -1)

/**
 * Back-off before each deferred re-send of a cancel refused as transient
 * (spec `178`), used when the refusal states no hold of its own.
 */
const CANCEL_RETRY_DELAYS_MS = [30_000, 120_000, 600_000, 1_800_000]

/** No further lookup of a gone order starts after this long. Spec 526 §1.2. */
const GONE_ORDER_WAIT_MS = 10_000

/**
 * The hold the exchange balancer states for a Kraken key it is keeping off the
 * venue: `… held this key off for another 405s …`. Milliseconds, or 0.
 */
const statedHoldMs = (reason: string | undefined) => {
  const m = /for another (\d+)s/.exec(`${reason ?? ''}`)
  return m ? +m[1] * 1000 : 0
}

const mutex = new IdMutex()

const mutexEmit = new IdMutex(30)

/**
 * How often to repeat the "still no live price stream" line for one symbol.
 * The condition it reports usually lasts for the life of the process, so the
 * first line carries the information and the repeats only prove it persists.
 */
const PRICE_STREAM_GAP_LOG_EVERY_MS = 60 * 60 * 1000

const loggerPrefix = `${isMainThread ? 'Main thread' : `Worker ${threadId}`} |`

/**
 * How long the account's `userStreamInfo` channel may stay silent — while the
 * fill-failsafe prober is alive — before a bot holding resting orders treats
 * itself as deaf and re-subscribes (core spec 002 §4.6). Default 6 min = three
 * probe periods.
 */
const userStreamSilenceMs =
  Number(process.env.USER_STREAM_SILENCE_MS) > 0
    ? Number(process.env.USER_STREAM_SILENCE_MS)
    : 6 * 60_000
const proberStaleMs = 3 * 60_000
/**
 * How long a cancel this bot issued is remembered as its own. The venue's
 * CANCELED arrives within seconds; an hour only bounds the map. Spec 095 §4.1.
 */
const ownCancelTtlMs = 60 * 60_000
/**
 * How many written-off client order ids a bot remembers (spec 221). A level
 * keeps its id only until the ladder is rebuilt, so the oldest entries are
 * the ones no level can still carry.
 */
const writtenOffIdsCap = 2048

type AllowedMethods =
  | 'checkClosedDeals'
  | 'sendDealClosedAlert'
  | 'sendDealOpenedAlert'
  | 'sendDcaOrderFilledAlert'
  | 'sendMaxDealsReachedAlert'
  | 'checkInDynamicRange'
  | 'checkInRange'
  | 'checkMaxDealsPerPair'
  | 'checkMaxDeals'
  | 'checkMinTp'
  | 'checkOpenedDeals'
  | 'filterCoinsByVolume'
  | 'checkDealsStopLoss'
  | 'checkDealsMoveSL'
  | 'checkTrailing'
  | 'checkDynamic'
  | 'checkIndicatorUnpnl'
  | 'sendEightyAlert'
  | 'sendHundredAlert'
  | 'checkDCALevel'
  | 'checkTPLevel'
  | 'checkDCAByMarketLevel'

export type RedisKeys =
  | 'usedOrderId'
  | 'minigrids'
  | 'deals'
  | 'dealsHistory'
  | 'orders'
  | 'lastFilled'
  | 'botData'
  | 'exchangeInfo'
  | 'userFee'
  | 'closeSweeps'
export const notEnoughErrors = [
  'The purchase amount of each order exceeds the estimated maximum purchase amount',
  'The sell quantity per order exceeds the estimated maximum sell quantity',
  'balance',
  'Margin is insufficient.',
  'Order quantity exceeded upper limit',
  'Order quantity exceeded lower limit',
  'ab not enough for new order',
  'InsufficientAB',
  'Order failed. Insufficient',
  'Insufficient balance',
  'Insufficient position',
  'insufficientAvailableFunds',
  // Kraken (spot) and Hyperliquid (perps) word their balance rejections in a
  // way none of the patterns above match, so every not-enough-balance
  // behaviour skipped both venues silently: the coalesced "Not enough balance"
  // message (handleOrderErrors), the refused-order backoff and size memory
  // (sendGridToExchange), the fee-sizing fallback and adaptive close. A
  // rejection instead surfaced as a hard bot error and the same doomed order
  // was re-sent on the next tick.
  //
  // Matched on the venue's own wording rather than a generic 'insufficient':
  // a broad token would also catch coin-m margin rejections, and adaptive
  // close cannot size those (see its `!this.futures` gate in dcaHelper).
  'EOrder:Insufficient funds',
  'insufficient margin to place order',
]

/**
 * Whether a venue rejected an order because the account could not fund it.
 *
 * Pure and exported so the venue-string list can be regression-tested without
 * standing up a bot — the list is the whole behaviour here, and a venue
 * rewording its rejection is exactly the failure this needs to catch.
 * `Bot.isErrorNotEnoughBalance` is the in-class caller.
 */
export const matchesNotEnoughBalance = (errorString: string): boolean =>
  // A venue lockout is never a funding problem, whatever else its text says.
  // The balancer answers a held-off Kraken key with "EGeneral:Temporary lockout
  // (balancer held this key off …)", and the bare 'balance' pattern above
  // matched inside "balancer": the lockout was reported as "Not enough balance"
  // and fed into the funds backoff instead of the lockout handling.
  !isVenueLockout(errorString) &&
  notEnoughErrors.some(
    (e) => errorString.toLowerCase().indexOf(e.toLowerCase()) !== -1,
  )

export const eventMap: { [x: string]: string } = {
  'bot update': 'data update',
  'bot message': 'bot sends message',
  'bot settings update': 'bot sends settings',
}
const maxLogs = 30
const maxMethods = 30
/**
 * How long a pooled-margin read stays good for. Long enough to cover one order
 * attempt (the latch check plus the error message it produces), short enough
 * that the next attempt re-asks the venue.
 */
const pooledMarginMemoTtl = 5_000
/**
 * Wall-clock a single bot may spend probing the exchange inside the
 * restart-time order check before it stops asking and lets the normal
 * reconcile path finish the job. `0` disables the budget entirely.
 *
 * Why this exists: `checkOrders` walks a bot's open orders and does one
 * serial `getOrder()` per order, so its cost is unbounded in the number of
 * orders the exchange will not resolve. Re-hydration is the one moment where
 * that cost is paid by everybody, because a restart's wall-clock is set by
 * its slowest bot — one bot holding a long tail of orders that no longer
 * exist on the venue can stretch a restart by minutes on its own.
 *
 * Two things make the tail expensive. Orders can sit in a local `NEW` state
 * indefinitely once their venue-side counterpart is gone, and some venue
 * clients deliberately sleep-and-retry on "order not found" — correct when
 * confirming an order that was just placed, very wrong when reconciling a
 * months-old one. The budget does not fix either; it is the guarantee that
 * no single bot, for any reason, can set the restart's wall-clock.
 */
const restartProbeBudgetMs = Number(
  process.env.BOT_RESTART_PROBE_BUDGET_MS ?? 60_000,
)

/**
 * Consecutive order-check runs that must each produce a *definitive* not-found
 * before an order is quarantined. `0` disables quarantine entirely.
 *
 * Strikes are counted per run, not per lookup, deliberately: an order probed
 * three times inside one loop has told us one thing once. Requiring distinct
 * runs means a venue outage — however long it lasts — contributes at most one
 * strike per restart, and a real order that the venue is merely being slow
 * about is never quarantined by a single bad afternoon.
 */
const orderQuarantineStrikes = Number(
  process.env.BOT_ORDER_QUARANTINE_STRIKES ?? 3,
)

/**
 * How old an order must be before a not-found is allowed to count against it.
 *
 * This is the guard against the case that matters most: **an exchange that has
 * just been handed an order does not always know about it yet.** Ask for it a
 * second later and some venues answer "unknown order id" — that is the venue
 * describing its own propagation lag, not the order. Hyperliquid is explicit
 * about this: its client retries `unknownOid` up to four times with a sleep
 * when it knows an order was just placed. The reconcile path does not get that
 * retry, so without an age floor a freshly-placed, entirely real order could
 * take a strike.
 *
 * Age alone does not make every answer safe. Hyperliquid also says `unknownOid`
 * about old orders that still rest, so there the open orders are read before the
 * answer counts. Spec 528.
 */
const orderQuarantineMinAgeMs = Number(
  process.env.BOT_ORDER_QUARANTINE_MIN_AGE_MS ?? 24 * 60 * 60 * 1000,
)

/** How long a bulk pass reuses one read of the open orders. Spec 528 §1.1.6. */
const openOrdersReadReuseMs = 10_000

/**
 * The age floor for {@link MainBot.retireUnsentOrder}. It does not need the day
 * above: that order has no write-ahead row, so it was never sent and there is
 * no propagation lag to wait out. The floor only keeps out an order whose
 * write-ahead insert is still in flight in this process. Spec 172.
 */
const unsentOrderMinAgeMs = Number(
  process.env.BOT_UNSENT_ORDER_MIN_AGE_MS ?? 2 * 60 * 1000,
)

/**
 * The age floor for retiring an order still at the `'-1'` placeholder that the
 * venue definitively reports as absent. It has a write-ahead row, so it may
 * have been sent, but no exchange id ever came back: the process stopped
 * before the venue's answer was recorded, or the venue never took it. A
 * Binance or Bybit "does not exist" minutes after that is an answer, not
 * propagation lag, and holding it to the day below left a deal with no
 * take-profit for a day. The not-found wordings a venue gives about an order
 * it took seconds ago ({@link isNotFoundUnreliableJustAfterPlacement}) keep the
 * day. Spec 177 §1.2.
 */
const neverPlacedOrderMinAgeMs = Number(
  process.env.BOT_NEVER_PLACED_ORDER_MIN_AGE_MS ?? 5 * 60 * 1000,
)

/**
 * When the placement's response is lost and the venue cannot yet describe the
 * order, the row is held at `'-1'`. Hyperliquid answers `unknownOid` both for
 * "no such order" and for "not propagated yet", and that lag is seconds. Asked
 * again this much later, the same answer is about the order. Spec 319.
 */
const unconfirmedPlacementRecheckMs = Number(
  process.env.BOT_UNCONFIRMED_PLACEMENT_RECHECK_MS ?? 3 * 60 * 1000,
)

/** Re-checks after a failed lookup before the reconcile path owns it. Spec 319. */
const unconfirmedPlacementRecheckPasses = Number(
  process.env.BOT_UNCONFIRMED_PLACEMENT_RECHECK_PASSES ?? 3,
)

/**
 * How old a `'-1'` order must be before a definitive not-found retires it.
 * Spec 177 §1.2.
 */
export function neverPlacedOrderRetireMinAgeMs(reason?: string | null) {
  return isNotFoundUnreliableJustAfterPlacement(reason)
    ? orderQuarantineMinAgeMs
    : neverPlacedOrderMinAgeMs
}

/**
 * Reconcile-pass tunables. See {@link MainBot.getOrderForReconcile} and
 * {@link MainBot.spreadReconcileStart} for why each exists.
 *
 * `SPREAD` is the width of the random start delay, not a fixed wait: the mean
 * cost is half of it, and it only ever delays a backstop.
 */
export const reconcileLookupAttempts = Number(
  process.env.BOT_RECONCILE_LOOKUP_ATTEMPTS ?? 3,
)
const reconcileLookupBackoffMs = Number(
  process.env.BOT_RECONCILE_LOOKUP_BACKOFF_MS ?? 750,
)
const reconcileSpreadMs = Number(process.env.BOT_RECONCILE_SPREAD_MS ?? 15_000)
/**
 * First backoff step after a RATE-LIMITED reconcile lookup. Longer than the
 * ordinary step: the answer arrives after the connector has already retried
 * the call in one-second steps, so the account's window needs real room.
 */
/**
 * The reason a paced reconcile lookup carries when it was not made: the
 * account's lookup budget had no room before the caller's deadline. The order
 * is left for a later pass — it is neither a venue answer nor a failure.
 */
export const reconcileDeferredReason =
  'Reconcile lookup deferred: exchange account lookup budget in use'

export function isReconcileDeferred(res?: { reason?: string | null }) {
  return res?.reason === reconcileDeferredReason
}

/** Longest a paced reconcile-sweep lookup waits for its account's budget. */
const reconcileSweepPaceMaxWaitMs = Number(
  process.env.BOT_RECONCILE_PACE_MAX_WAIT_MS ?? 15 * 60_000,
)

/** Pace paper accounts too (local testing against a simulated limit). */
const reconcilePacePaper = process.env.BOT_RECONCILE_PACE_PAPER === 'true'
const reconcileRateLimitBackoffMs = Number(
  process.env.BOT_RECONCILE_RATE_LIMIT_BACKOFF_MS ?? 1500,
)

/** paper-trading's reason for a lookup of an order it does not hold. Spec 241. */
const paperUnknownOrderReason = 'Unknown order'

/**
 * Does this failed lookup mean "the venue says this order does not exist", as
 * opposed to "the call did not succeed"?
 *
 * This distinction is the whole safety argument for quarantine, and it was
 * being thrown away: every venue reports a missing order as
 * `{status: notok, reason: '<venue> order not found…', data: null}`, but every
 * call site tested `!res.data` first and `returnBad` always nulls `data`, so
 * the `status === notok` branch that reads `reason` was unreachable. A timeout,
 * a rate-limit and a genuinely absent order all arrived as the same
 * "Not enough data" warning.
 *
 * Matching is deliberately narrow. `Symbol not found`, `Fee not found`,
 * `Account not found` and `Balances not found` are all real reason strings on
 * these paths and none of them says anything about the order — quarantining on
 * those would be exactly the "transient failure rendered as a definitive
 * negative" mistake, with money attached.
 */
export function isDefinitiveOrderNotFound(
  res?: {
    status: StatusEnum
    reason?: string | null
    data?: unknown
  },
  exchange?: ExchangeEnum,
) {
  if (!res || res.status !== StatusEnum.notok) return false
  // Paper-trading answers a lookup of an order it does not hold with exactly
  // `Unknown order`, and writes every order before it answers the placement,
  // so for an order minutes old that is an answer, not propagation lag.
  // Without it a paper `'-1'` order cut off by a restart was never retired.
  // Paper venues only, exact match only: Kraken spot's `EOrder:Unknown order`
  // and every live venue keep the handling below. Spec 241.
  if (exchange && isPaper(exchange) && res.reason === paperUnknownOrderReason) {
    return true
  }
  const reason = `${res.reason ?? ''}`.toLowerCase()
  if (!reason) return false
  // Coinbase: "Coinbase order not found after execution."
  // OKX / Bitget: "Order not found"   Bybit: "Order not found after execution"
  // Kraken futures: "Order not found in active orders" / "in history"
  // Kraken spot: "Order not found in open orders" is deliberately NOT matched —
  // see below.
  // Binance passes through -2013 "Order does not exist".
  // Hyperliquid: the raw `unknownOid` status, via `HyperliquidError`.
  //
  // `unknownOid` is the ambiguous one: Hyperliquid returns it for an order that
  // never existed, for one placed moments ago that has not propagated yet, and
  // for old orders that are still resting. The age floor covers the second case
  // only. For the third, `getOrderForReconcile` reads the account's open orders
  // before it hands this answer to a caller. Spec 528.
  // Matched exactly rather than as a substring — it is a bare status token.
  //
  // Kraken spot's "Order not found in open orders" is ambiguous, and it is the
  // worst kind of ambiguous: it LOOKS definitive. The connector resolves a spot
  // order by its txid through QueryOrders — the one exact lookup, and the only
  // one that can see a closed order — and emits this string only after that
  // lookup failed for ANY reason and it fell through to a userref scan of the
  // open-orders list, which cannot resolve a txid at all. So the string means
  // "QueryOrders did not answer", and absence from the open list is exactly
  // where a FILLED order lives. On a bot-worker restart the single-shot probe
  // in `checkOrders` took a transient miss on three filled DCA orders, read
  // it as a venue denial, and left the deal one level deep — the position on
  // the venue was ~12x what the deal said until the next reconnect pass
  // re-asked seven minutes later and booked them. Treated as "the call did not
  // succeed": the caller retries and the quarantine takes no strike.
  if (/\border not found in open orders\b/.test(reason)) return false
  return (
    /\border not found\b/.test(reason) ||
    /\border does not exist\b/.test(reason) ||
    reason === 'unknownoid' ||
    isKucoinOrderNotExist(reason)
  )
}

/**
 * KuCoin's "no such order" on a lookup: `validation.queryOrder.orderNotExist |
 * 400100`. Before Spec 109 it matched none of the wordings above, so a KuCoin
 * order the venue had never seen — a refused placement left NEW with orderId
 * -1 — was asked about on every reconcile forever and never retired.
 */
export function isKucoinOrderNotExist(reason?: string | null) {
  return /queryorder\.ordernotexist/.test(`${reason ?? ''}`.toLowerCase())
}

/**
 * A "no such order" that is NOT an answer about an order handed to the venue
 * seconds ago. Hyperliquid's `unknownOid` (also an ambiguous failure) and
 * KuCoin's `orderNotExist` both describe propagation lag as readily as
 * absence, so a just-placed order keeps the full ladder and is held for the
 * reconcile path (whose 24h age floor makes the same answer trustworthy).
 * Spec 109.
 */
export function isNotFoundUnreliableJustAfterPlacement(reason?: string | null) {
  return isAmbiguousOrderFailure(reason) || isKucoinOrderNotExist(reason)
}

/**
 * Should a reconcile RETIRE an order the venue definitively reports as absent,
 * rather than merely quarantine it? Only when the order never received an
 * exchange id (the `-1` placeholder: the placement never landed) and it is
 * past the quarantine age floor. Quarantine stops the lookups but leaves the
 * order in memory as resting — for a never-placed take-profit that is a deal
 * that believes it has an exit it does not have. Spec 109.
 */
export function isRetirableNeverPlacedOrder(
  order: { orderId?: string | number; transactTime?: number; updateTime?: number },
  now: number,
  minAgeMs: number,
) {
  if (`${order.orderId ?? ''}` !== noExchangeOrderId) return false
  const lastKnownAt = Math.max(order.transactTime ?? 0, order.updateTime ?? 0)
  return !!lastKnownAt && now - lastKnownAt >= minAgeMs
}

/**
 * Retry policy for a reconcile-path order lookup. Pure but for the injected
 * `fetch`/`sleep`, so the policy itself is testable without a live bot.
 *
 * Stops on the first of: a result carrying data (success), a definitive
 * "no such order" from the venue (a retry asks the same question, and
 * {@link isDefinitiveOrderNotFound} is what makes that safe to trust), a
 * failure `Exchange.apiCall` has ALREADY spent its own transport ladder on
 * ({@link isTransportRetryExhausted}), or the attempt budget. Backoff is
 * exponential with ±50% jitter — without the jitter a fleet-wide burst would
 * retry in lockstep and re-create the congestion that caused the first failure.
 *
 * That third stop is what keeps this budget a budget. `fetch` here is
 * `MainBot.getOrder` -> `Exchange.getOrder` -> `apiCall`, and `apiCall` retries
 * a connector 5xx/timeout SIX times at 500ms before it gives up — so every
 * attempt spent here is really six connector round trips over ~3s, and the
 * ceiling multiplies out to `attempts x 6` instead of `attempts`. Bug #599,
 * 2026-09-02 01:21-01:23Z: one Kraken combo bot reconciling five resting orders
 * against a connector answering HTTP 500 cost 96 round trips (5 orders x 18,
 * plus 6 for the `primeReconcileBatch` prefetch) in ~100s, and paged the
 * operator as "86 transport failures ... likely wedged" — 6 logical questions
 * rendered as 86 failures. Re-asking after the transport layer has just been
 * refused six times in a row inside 3s cannot learn anything new; an unresolved
 * order is a no-op that the next reconcile sweep picks up (it takes no
 * quarantine strike — that needs a DEFINITIVE not-found), so stopping early
 * costs nothing and the amplifier goes with it.
 *
 * Returns the LAST result, so callers keep today's `!res?.data` handling.
 *
 * `opts.onAttempts` reports how many `fetch` calls were actually spent — an
 * OPTIONAL, additive channel precisely because the return type is a shared
 * `*-sh` export (Danger List #11) that must not change. It exists because the
 * three early stops above make the budget a poor proxy for the spend, and the
 * callers were logging the budget as though it were the spend: bug #676, where
 * 853 prod warns all read "after 3 attempts" on passes far too fast to have
 * slept even once. See `reconcileUnresolvedWarn`.
 */
/**
 * What a reconcile lookup should do after an answer: `done` (the order was
 * read), `stop` (asking again cannot help) or `retry`.
 *
 * Only an OK answer that carries the order is `done`. A venue refusal can
 * arrive as NOTOK *with* data — Bybit's per-account rate limit does — and was
 * read as done: the pass logged "Cannot get order … Too many visits" and
 * skipped the order. A rate limit is retried even though it carries the
 * transport marker: the window it is waiting on is the account's, and it does
 * open again within seconds, which is not true of a connector that has just
 * failed six transport attempts in a row. *
 * A refusal of the key itself ({@link isKeyPermissionRefusal}) is `stop`: it
 * is a property of the account, not of the request, so no re-ask can succeed.
 */
export function reconcileRetryDecision(res?: {
  status: StatusEnum
  reason?: string | null
  data?: unknown
}): 'done' | 'stop' | 'retry' {
  if (res?.status === StatusEnum.ok && res.data) return 'done'
  if (isDefinitiveOrderNotFound(res)) return 'stop'
  if (isReconcileDeferred(res ?? undefined)) return 'stop'
  // The KEY may not make this call (spec 237): every re-ask with it is refused
  // the same way, and on Kraken each refusal counts toward the account lockout.
  if (isKeyPermissionRefusal(res?.reason)) return 'stop'
  if (isRateLimitReason(res?.reason ?? undefined)) return 'retry'
  if (isTransportRetryExhausted(res?.reason)) return 'stop'
  return 'retry'
}

export async function reconcileLookup<
  T extends { status: StatusEnum; reason?: string | null; data?: unknown },
>(
  fetch: () => Promise<T | undefined>,
  opts: {
    attempts: number
    backoffMs: number
    sleep: (ms: number) => Promise<void>
    random?: () => number
    onAttempts?: (spent: number) => void
    /** First backoff step after a rate-limited answer. */
    rateLimitBackoffMs?: number
  },
): Promise<T | undefined> {
  const attempts = Math.max(1, opts.attempts)
  const random = opts.random ?? Math.random
  let spent = 1
  let last = await fetch()
  for (let attempt = 1; attempt < attempts; attempt++) {
    if (reconcileRetryDecision(last ?? undefined) !== 'retry') break
    const step = isRateLimitReason(last?.reason ?? undefined)
      ? Math.max(opts.backoffMs, opts.rateLimitBackoffMs ?? 0)
      : opts.backoffMs
    const base = step * 2 ** (attempt - 1)
    await opts.sleep(Math.round(base * (0.5 + random())))
    last = await fetch()
    spent++
  }
  opts.onAttempts?.(spent)
  return last
}

/**
 * The reconcile pass's aggregate "could not read these orders" warn.
 *
 * One function for both `checkOrdersAfterReconnect` copies (grid in
 * `helper.ts`, DCA/combo in `dcaHelper.ts`) — they carried the same template
 * literal verbatim, which is how they came to print the same wrong number in
 * two places (#676).
 *
 * `attemptsSpent` is the total actually spent on the UNRESOLVED orders, not on
 * the whole pass: the message is about those orders, and summing the resolved
 * ones in would re-create the ambiguity this wording exists to remove. The
 * budget is printed too, labelled, so a reader can tell at a glance whether
 * the ladder ran (`N orders / N attempts` = one look each, it stopped early)
 * or was exhausted (`N orders / 3N attempts`).
 */
export function reconcileUnresolvedWarn(
  unresolved: string[],
  attemptsSpent: number,
  budget: number = reconcileLookupAttempts,
): string {
  return `Reconcile could not read ${unresolved.length} order(s) after ${attemptsSpent} lookup attempt(s) (budget ${budget}/order): ${unresolved
    .slice(0, 10)
    .join(', ')}${unresolved.length > 10 ? ' …' : ''}`
}
/**
 * The placeholder an {@link Order} carries in `orderId` from the moment it is
 * constructed until the venue hands back a real exchange order id. Already
 * guarded on the duplicate / not-found branches of `sendOrderToExchange`; the
 * `byId` lookup branches did not, which is what this constant names.
 *
 * Module-level rather than a static member — see `notEnoughBalanceKeyVersion`.
 */
/**
 * Binance's own Quantitative Rules (-4400) rejection text, verbatim.
 *
 * Used as the reason when the PRE-SEND gate holds an order back: the venue
 * never saw that attempt, but the cooldown it is honouring was opened by a real
 * rejection carrying exactly this message. Keeping the text identical matters —
 * it is the `errorDict` key that classifies to the `Exchange rules` subType, so
 * the deal's block reads with whatever `userMessage` an operator has configured
 * for it rather than with a second, drifting wording.
 */
const quantRulesRejection =
  'Futures Trading Quantitative Rules violated, only reduceOnly order is allowed, please try again later.'

const noExchangeOrderId = '-1'

/**
 * When a never-acknowledged (`'-1'`) order was attempted, for the venue lookup.
 *
 * Venues whose order history is time-windowed (Bybit: 7 days unless a range
 * is given) can only say "this order does not exist" if they are told how far
 * back to look; without it an empty answer is not definitive and the row is
 * asked about forever. Only `'-1'` rows carry the hint: they are the ones the
 * not-found answer retires, and their `transactTime` is stamped at the
 * placement attempt. Pure.
 */
export function placementTimeHint(order?: {
  orderId?: string | number
  transactTime?: number | string
  updateTime?: number | string
}) {
  if (!order || `${order.orderId}` !== noExchangeOrderId) return undefined
  const at = +(order.transactTime ?? 0) || +(order.updateTime ?? 0)
  return isFinite(at) && at > 0 ? at : undefined
}

/**
 * The status to write off an order the venue would no longer describe.
 *
 * Giving up on a lookup used to stamp the row CANCELED whatever it already
 * said. A row that recorded its full size as executed, on an order the venue
 * acknowledged, did trade: stamping it CANCELED told every later reader that
 * nothing happened, and the position it opened was walked away from. A FILLED
 * row is never downgraded. Anything else — part-filled, unfilled, or never
 * acknowledged (`'-1'`, whose quantities are not evidence) — is written off as
 * before, keeping whatever `executedQty` it carries. Pure.
 */
export const writeOffStatus = (order: {
  status?: string
  orderId?: string | number
  executedQty?: string | number
  origQty?: string | number
}): 'FILLED' | 'CANCELED' => {
  if (order.status === 'FILLED') {
    return 'FILLED'
  }
  const acknowledged =
    `${order.orderId ?? ''}` !== '' && `${order.orderId}` !== noExchangeOrderId
  const executed = +(order.executedQty ?? 0)
  const size = +(order.origQty ?? 0)
  return acknowledged && size > 0 && executed >= size ? 'FILLED' : 'CANCELED'
}

/**
 * Exchanges that have answered "no batch order lookup" once. Process-wide
 * because the answer is a property of the venue's API, not of a bot: asking
 * again per bot per pass would spend a round trip to learn the same thing.
 * Reset only by a restart, which is also when a newly-deployed connector would
 * start supporting it.
 */
const unsupportedOrderBatch = new Set<ExchangeEnum>()
/**
 * Exchanges whose connector has answered "no batch order cancel" once —
 * process-wide, for the same reason as {@link unsupportedOrderBatch}.
 *
 * Unlike that set, this one is populated ONLY from an answer that cannot be a
 * transient ({@link isBatchRouteUnavailable}: a decline, or the 404 of a
 * connector deployed before the route existed). An empty result, a timeout or
 * a 5xx leaves the batch path armed. The difference matters because this latch
 * has no expiry: a batch cancel that failed for a minute is a minute's worth of
 * slower cancels, while a latch set on that minute is a process-lifetime
 * regression nothing will ever report.
 */
const unsupportedCancelBatch = new Set<ExchangeEnum>()
/**
 * Kraken's published ceiling for `CancelOrderBatch` — 50 unique ids per call.
 * A bulk loop longer than that is split rather than sent whole, because the
 * venue refuses an over-long batch outright instead of trimming it, and the
 * loops that prime this can and do exceed it.
 */
const maxCancelBatchIds = 50
/**
 * How many times `_handleUnknownOrder` re-asks the venue about an order it
 * cannot resolve before it gives up and marks the local order CANCELED.
 * Named so the early-exit below can hand control to that terminal branch by
 * saturating the counter instead of duplicating its map/DB resolution.
 */
const unknownOrderMaxAttempts = 5
/**
 * The answer for an order on a venue that can only be queried BY exchange
 * order id (coinbase / kraken / kucoin full futures) when we never received
 * one. Asking is guaranteed to fail — `'-1'` is not an id, so kraken burns a
 * `getOpenOrders` + a `getClosedOrders` (userref `parseInt('-1', 16)` = NaN)
 * and logs an ERROR, per order, per poll. A grid bot re-probing 17 such orders
 * on every user-stream reconnect produced 39 connector errors in 63s.
 *
 * The reason is worded so {@link isDefinitiveOrderNotFound} still matches it:
 * every venue in that branch answers an unresolvable id with a definitive
 * not-found today, so callers see exactly what they saw before — minus the
 * round trip.
 */
const orderNeverReachedExchange = 'Order not found: no exchange order id'
/**
 * The not-found for a `'-1'` order the venue was ASKED about by client order id
 * and does not hold — unlike {@link orderNeverReachedExchange}, which is the
 * bot's own answer given without asking. Worded so
 * {@link isDefinitiveOrderNotFound} matches it. Spec 184 §4.3.
 */
const orderAbsentOnVenue =
  'Order not found: no order under this client order id on the exchange'
/**
 * Rows one bot load asks the venue about in
 * {@link MainBot.retireFinishedDealUnplacedOrders}. The rest wait for the next
 * load: the sweep is a backstop, not a bulk job. Spec 308.
 */
const finishedDealUnplacedSweepLimit = Number(
  process.env.BOT_FINISHED_DEAL_UNPLACED_SWEEP_LIMIT ?? 20,
)
/** Key-scheme version for `MainBot.getNotEnoughOrdersIdByOrder`. Bump when the
 *  key shape changes so counters written under the old scheme are discarded.
 *  Module-level rather than a static member: adding statics to `MainBot`
 *  changes `typeof MainBot` and breaks the mixin casts in helper.ts/dcaHelper.ts. */
const notEnoughBalanceKeyVersion = 2
/**
 * An adaptive-close resend: an order the engine just re-sized to the free
 * balance it read DIRECTLY from the venue (`acAfter` is set only there). The
 * not-enough-balance cooldown exists because our cached balance can disagree
 * with the venue; this order was sized from the venue's own figure, so it must
 * reach the venue. Without this the cooldown — keyed per (symbol, side) and
 * screening at the SMALLEST size ever refused — answered the shrunk
 * take-profit itself, and adaptive close could never place anything.
 */
export const isFreshlySizedResend = (order: { acAfter?: number }) =>
  typeof order.acAfter === 'number' && order.acAfter > 0

/**
 * Cooldown for orders the account cannot fund. Shares its mechanism with
 * {@link ComplianceGuard} — same shape of problem: the venue keeps rejecting
 * for a reason that will not change in the next few seconds, and nothing in the
 * engine gates the next attempt.
 *
 * A transient shortfall recovers within `minMs`; a chronically unfundable order
 * (the common case — a deal whose base left the account months ago) settles at
 * one attempt per `maxMs` instead of ~15/min.
 */
const notEnoughBalanceBackoff = new RetryBackoff({
  namespace: 'nb',
  minMs: 5 * 60 * 1000,
  maxMs: 60 * 60 * 1000,
})
/** Spec 418: one balance-driven clear per counter key per minute at most, so
 *  a balance that keeps crossing an order's size cannot turn into a loop. */
const balanceChangeClearMinGapMs = 60 * 1000
/**
 * How often the SAME (bot, subType) condition may be raised to the user again.
 *
 * The two guards above stop the engine re-asking the venue; this one stops the
 * engine re-telling the user. They are separate problems: a condition can keep
 * being detected locally (a tick that re-reads state, a leg that re-checks its
 * position) without any suppressed exchange call, and every detection is a fresh
 * visible bot message once the recovery clear has dropped the previous row out
 * of the coalescing index — see the long note in `processError`.
 *
 * Same shape as the sibling cooldowns, and the same ceiling: a condition the
 * user resolves is re-checked within `minMs`, one that is never resolved settles
 * at one notification per `maxMs` instead of one per bot cycle.
 */
const errorRaiseBackoff = new RetryBackoff({
  namespace: 'er',
  minMs: 5 * 60 * 1000,
  maxMs: 60 * 60 * 1000,
})
type LastLog = {
  time: number
  message: string
  type: 'info' | 'warning' | 'error'
}
type LastMethod = {
  name: string
  start: number
  end: number
}
/**
 * One placement's in-flight handle. See {@link MainBot#beginPlacement}.
 */
type PlacementInFlight = {
  send: (
    send: () => Promise<BaseReturn<CommonOrder>>,
  ) => Promise<BaseReturn<CommonOrder>>
  settle: () => void
}

/**
 * Common functions for bot
 */
class MainBot<T extends IMainBot> {
  exchangeChooser = ExchangeChooser
  brokerCode = ''
  notEnoughBalanceLogPrefix = 'NOB |'
  notEnoughBalanceThreshold = 10
  /**
   * Last pooled-margin answer, memoised for one order attempt so the latch
   * check and the error message it goes on to build cost one venue call, not
   * two. `null` records "the venue has no opinion" — see
   * {@link MainBot#spendableForNotEnoughBalance}.
   */
  private pooledMarginMemo?: { value: number | null; at: number }
  /** Spec 518 §3.5: UTC day the collateral-funded notice was last posted. */
  private collateralNoticeDay?: string
  botService = new Bot()
  sharedStream = SharedStream.getInstance()
  finishLoad = false
  sharedData = BotSharedData.getInstance()
  startTime = 0
  /** Bot id */
  botId: string
  /** User id */
  userId: string
  /** Marker to show if logging is enabled */
  log: boolean
  /** Bot data */
  data: ExcludeDoc<T> | null
  /** DB instance to work with bot collection */
  db: DB | null
  balancesDb = balanceDb
  ratesDb = rateDb
  ordersDb = orderDb
  /** DB instance to work with bot messages */
  messagesDb = botMessageDb
  /** DB instance to work with bot events */
  botEventDb = botEventDb
  /** DB instance recording reconciliation-sweep catches (user-stream health) */
  reconcileSweepDb = reconcileSweepDb
  /** DB instance recording over-close bound cuts and refusals (spec 384 §6) */
  overCloseGuardDb = overCloseGuardDb
  /** Exchange instance */
  exchange: Exchange | null
  lastCheckPerSymbol: Map<string, number> = new Map()
  blockPriceCheck = false
  priceTimeout = 2.5 * 60 * 1000
  priceTimer: NodeJS.Timeout | null = null
  /**
   * A symbol whose last price is older than this is not trusted to judge a
   * stop or to price a close. `priceTimeout` is how long the slow fallback
   * waits; a stop crossed inside that gap used to go unseen for minutes.
   */
  stopPriceStaleMs = 10 * 1000
  /** Cadence of the stop-loss price poll for stale symbols. */
  stopPricePollMs = 15 * 1000
  stopPricePollTimer: NodeJS.Timeout | null = null
  /** Periodic reconciliation-sweep timer (opt-in). See startReconcileSweep. */
  consumerHeartbeatTimer: NodeJS.Timeout | null = null
  /**
   * Deferred re-sends of orders soft-skipped by a Binance Quantitative Rules
   * (-4400) cooldown, keyed by clientOrderId so a given order has at most one
   * pending retry (clear-and-replace on reschedule). See the pre-send gate in
   * sendOrderToExchange.
   */
  quantRulesRetryTimers: Map<string, NodeJS.Timeout> = new Map()
  /**
   * Attempts already made per retry key, so the backoff below can grow and the
   * budget can run out. Cleared when the work stops being wanted or succeeds.
   */
  quantRulesRetryAttempts: Map<string, number> = new Map()
  /** True while a reconcile is running because the sweep timer fired it
   *  (vs a real user-stream reconnect), for distinct logging. */
  reconcileViaSweep = false
  /** Math helper instance */
  math: MathHelper
  /** Service restart flag */
  serviceRestart = false
  /**
   * The last `loadData` took `data` from the Redis `botData` snapshot, so
   * `data` can disagree with the bot's Mongo document. Spec 253.
   */
  dataFromRedis = false
  /**
   * What the last {@link MainBot.generateGridsOnPrice} call wanted for one
   * level and the least that level may be. Recorded, never acted on, by the
   * sizing routine — see `./gridBudgetGuard`. `null` when nothing was derived.
   */
  lastGridSizing: GridSizingReport | null = null

  /** Spec 430: quote amount of one level from the last grid sizing. */
  lastGridQuoteAmount = 0

  /** Spec 430: the pinned per-level quote of a trailing grid, or 0. */
  protected gridTrailingPin(): number {
    return 0
  }

  /** Spec 433: base quantity of one level from the last futures sizing. */
  lastGridBaseAmount = 0

  /** Spec 433: the pinned per-level base of a trailing futures grid, or 0. */
  protected gridTrailingBasePin(): number {
    return 0
  }
  /** When the current restart-time order check started probing the exchange.
   *  `0` = no budget running, so every non-restart path is unaffected. */
  private restartProbeStartedAt = 0
  /** Orders skipped because the budget ran out, reported once at the end. */
  private restartProbeSkipped = 0
  /** Identifies the current order-check run so repeat strikes within it count once. */
  private orderCheckRunId = ''
  /** Orders newly quarantined in this run — coalesced into one user message. */
  private newlyQuarantined: string[] = []
  /** Quarantined orders skipped in this run, reported once at the end. */
  private quarantineSkipped = 0
  secondRestart = false
  reload = false
  /**
   * This reload must NOT tear the order book down.
   *
   * A settings save, or a deal restore, reloads the bot so it picks the new
   * settings up for the NEXT deal — the deals already running keep their
   * settings and their resting orders. That is a third state: it is not a cold
   * service restart (`serviceRestart && !secondRestart`) and it is not the user
   * starting the bot, and `restoreWork` cancels the whole book for anything it
   * classifies as the latter. Cleared at the end of `start()`.
   */
  keepOrders = false
  /** Array to store list of orders that in work */
  orders: Map<string, Order> = new Map()
  ordersKeys: Set<string> = new Set()
  /** Map status to order */
  orderStatusMap: Map<OrderStatusType, Set<string>> = new Map()
  /** Map deal to order */
  orderDealMap: Map<string, Set<string>> = new Map()
  /** Order statuses used for filter orders */
  orderStatuses: OrderStatusType[] = ['NEW', 'PARTIALLY_FILLED']
  /** Marker to show if queue processing method is already running, to prevent multiple methods run at the same time */
  lockProcessQueueMethod: boolean
  /** Order queue to process */
  orderQueue: ExecutionReport[] = []
  /** When the order queue last took a report (spec 433: trailing waits). */
  lastOrderQueueAt = 0
  /** Timeout for limit reposition */
  orderLimitRepositionTimeout = 10000
  /** Timeout for enter Market */
  enterMarketTimeout = 35000
  /** Array of processed orders */
  processedOrders: Map<string, { id: string; status: string; qty: number }> =
    new Map()
  /** Store last order time, side and price */
  lastOrder: {
    time: number
    side: OrderSideEnum.buy | OrderSideEnum.sell
    price: number
  }
  botType: BotType
  /**
   * Orders the last cold load took from Mongo as FILLED while the redis
   * snapshot still held them open. Read once, by the check of which of them
   * the restored deals already count. Spec 482.
   */
  protected filledSinceSnapshot?: Set<string>
  /** Canceled orders queue */
  private canceledMap: Map<string, number> = new Map()
  /**
   * The unknown-order ladder currently running for each client order id, so a
   * second entry joins it instead of starting a competing one. See
   * {@link MainBot#_handleUnknownOrder}.
   */
  private unknownOrderInFlight: Map<string, Promise<null | Order>> = new Map()
  /**
   * Client order ids `getOrder` reported FILLED only because the venue said
   * CANCELED after a partial execution. The row is booked like a fill, but it
   * is not a level the market crossed: its price says nothing about where the
   * market is now. Spec 445.
   */
  private promotedCancelIds: Set<string> = new Set()
  /**
   * Take profits a rebuild cancelled and booked as filled, by client order id.
   * The exchange's own CANCELED report of the order comes after that and must
   * not undo it. Created on first use. Spec 478.
   */
  protected rebuildBookings?: Map<string, Order>
  /**
   * A client order id the venue has already seen → the id its order was re-sent
   * under. Lets a ladder level that still carries the spent id find the order
   * that replaced it. See `resolveLevelClientOrderId`. Spec 161.
   */
  protected reissuedClientOrderIds: Map<string, string> = new Map()
  /**
   * The venue call of each placement still waiting for its answer, by client
   * order id, resolving to the venue's order id (null on refusal / failure).
   * See {@link MainBot#awaitPlacementInFlight}. Spec 155 §4.1.
   */
  private placementsInFlight: Map<string, Promise<string | null>> = new Map()
  /**
   * Venue-side order rows prefetched for the reconcile pass currently running,
   * keyed by the id {@link MainBot#getOrder} actually asks the venue for (the
   * translated exchange order id, not our client id). Populated by
   * {@link MainBot#primeReconcileBatch}, consumed once per entry, and dropped
   * when the pass ends — see that method for why single-use matters.
   */
  protected reconcileBatch: Map<string, CommonOrder> | null = null
  /** The open orders last read by a bulk pass. Spec 528 §1.1.6. */
  private openOrdersRead?: { readAt: number; read: Promise<OpenOrdersRead> }
  /**
   * Venue-side CANCEL confirmations prefetched for the bulk cancel loop
   * currently running, keyed by the exchange order id `cancelOrderOnExchange`
   * addresses the venue with. Populated by {@link MainBot#primeCancelBatch},
   * consumed once per entry, and cleared by the loop that primed it — see that
   * method for why both of those matter.
   */
  protected cancelBatch: Map<string, CommonOrder> | null = null
  /**
   * Client ids of orders this bot has asked the venue to cancel, with when.
   * Written BEFORE the venue round trip: the user stream's CANCELED can land
   * before our own HTTP answer, and a cancel callback reading this must see
   * the record by then. Lets `processCanceledOrder` tell a cancel we made from
   * one made by the account owner or the venue. In memory only, pruned by age.
   * Spec `095` §4.1.
   */
  protected ownCancels: Map<string, number> = new Map()
  /**
   * Client ids this bot wrote off as CANCELED after the venue refused them, so
   * dropped from {@link MainBot#orders}. The id is spent all the same: re-sent,
   * the venue accepts it, but its row stays CANCELED and the order is lost on
   * the next reload. The placement loop reads this to give the level a fresh
   * id. In memory only, capped by count. Spec `221`.
   */
  protected writtenOffClientOrderIds?: Set<string>
  /**
   * Client ids this bot stored CANCELED or EXPIRED with nothing filled. Such
   * an order leaves {@link MainBot#orders}, but its id is spent: some venues
   * accept it again as a new order, whose row then stays CANCELED. The
   * placement loop reads this to give the level a fresh id. Unlike
   * {@link MainBot#writtenOffClientOrderIds} it does not mean the venue refused
   * the order. In memory only, capped by count. Spec `383`.
   */
  protected spentClientOrderIds?: Set<string>
  /**
   * When the venue confirmed the cancel of an order, by EXCHANGE order id. An
   * acknowledgement of that order dated no later is stale and is ignored. In
   * memory only, capped by count. Spec `090` §6.
   */
  protected confirmedCancels?: Map<string, number>
  /**
   * The coalescer for the burst of placements currently running, or null.
   * Installed by a burst loop around its own orders and removed in that loop's
   * `finally`; {@link MainBot#sendOrderToExchange} consults it for the orders
   * it names and for nothing else. See `openOrderBatcher.ts`.
   */
  protected openBatcher: OpenOrderBatcher | null = null
  /**
   * Client ids of combo grid orders this process already re-sent once at a
   * venue's price band (see `priceBandReprice.ts`). A second price refusal of
   * the same order is not retried again: it is raised as an error instead.
   */
  protected priceBandRepriced?: Set<string>
  /**
   * Combo grid orders this process could not get onto the book (refused on
   * price after a re-price, or for balance), keyed by deal, side and grid
   * level. While any is outstanding on an open deal, the bot's soft `error`
   * status is not restored: the condition is still live. Spec 246 §4.6.
   */
  protected stuckGridOrders?: Map<string, number>
  /** Used pairs */
  pairs: Set<string> = new Set()
  /** Run after loading */
  runAfterLoadingQueue: (() => Promise<void>)[] = []
  /** Loading complete */
  loadingComplete = false
  /** Callback after user stream connected */
  callbackAfterUserStream: ((botId: string) => Promise<void>) | null = null
  /** User stream initial start */
  userStreamInitialStart = true
  /** Last message received on `userStreamInfo<uuid>` (spec 002 §4.6). */
  lastUserStreamInfoAt = 0
  /** When the current `userStreamInfo<uuid>` subscription was requested. */
  userStreamSubscribedAt = 0
  /** When the last channel repair was attempted. */
  userStreamLastRepairAt = 0
  /** Repairs that were followed by continued silence. */
  userStreamSilentRepairs = 0
  /** A repair happened and the channel has not delivered since. */
  userStreamRepairPending = false
  /** Hedge mode */
  hedge = false
  /**
   * Spec 148: symbol → `leverage|margin|side` this instance last set on the
   * venue successfully. A keep-orders reload (a settings save) skips symbols
   * whose entry still matches; any other load rebuilds it from scratch. A
   * service restart seeds it from the persisted settings (spec 149).
   */
  appliedFuturesSettings: Map<string, string> = new Map()
  /** pairs not found during load */
  pairsNotFound: Set<string> = new Set()
  /** ignore errors */
  ignoreErrors = false
  /** restart process */
  restartProcess = false
  /**
   *
   *
   * Prepare DB instaces<br />
   *
   * Connect to socket io streams
   *
   * @param {string} botId Bot id
   * @param {boolean} [log=true] Set logging. Default = true
   */
  private errorsMap: Map<string, number> = new Map()
  /**
   * Conditions that are a standing STATE rather than an event, so each one is
   * reported when it starts holding instead of on every re-evaluation of it.
   * See {@link ConditionLatch} — and note the gate belongs at the call site,
   * which knows when the condition ends; `handleErrors` cannot tell a standing
   * state from a genuine repeat.
   */
  standingConditionLatch = new ConditionLatch(STANDING_CONDITION_REARM_MS)
  partiallyFilledFilledSet: Set<string> = new Set()
  /**
   * Orders whose remainder sweep (`buyRemainder`) is running right now. Until
   * it returns, the order's row in the map and in Mongo still holds the state
   * from before the venue reported it, so nothing may read that row as the
   * order's end state. Spec `384`.
   */
  remainderSweepsRunning: Set<string> = new Set()
  /** What each running sweep will return, by the swept order's id. Spec `541`. */
  protected remainderSweepResults?: Map<string, Promise<Order>>
  /**
   * Closing orders refused only because a remainder sweep was running: the
   * refusal reason, and the sweeps it waits for. Spec `541`.
   */
  protected runningRemainderRefusals?: Map<string, Promise<Order>[]>
  allowedMethods: Set<AllowedMethods> = new Set()
  redisDb: RedisWrapper | null = null
  redisSubGlobal: RedisWrapper | null = null
  redisSubIndicators: RedisWrapper | null = null
  rabbitClient: Rabbit | null = null
  userStreamChannel: string | null = null
  cbFunctions?: AccountCBFunctions
  userProfitByHourDb = userProfitByHourDb
  lastPriceCheck: Map<string, number> = new Map()
  highestLow: Map<string, number> = new Map()
  lowestHigh: Map<string, number> = new Map()
  closeTimer: NodeJS.Timeout | null = null
  precisions: Map<string, number> = new Map()
  basePrecisions: Map<string, number> = new Map()
  lastStreamData: Map<string, StreamData> = new Map()
  lastLogs: LastLog[] = []
  lastMethods: LastMethod[] = []
  currentMethods: Map<string, Omit<LastMethod, 'end'>> = new Map()
  reloadTimer: NodeJS.Timeout | null = null
  zeroFee = false
  /**
   * The builder fee rate this bot's Aster orders carry (a fraction), 0 when
   * the connection pays none. Aster's user stream leaves it out of each
   * trade's commission, so the stream path adds it back.
   */
  asterStreamBuilderFeeRate = 0
  constructor(botId: string, _exchange: ExchangeEnum, log = true) {
    this.pushLogs = this.pushLogs.bind(this)
    this.startMethod = this.startMethod.bind(this)
    this.endMethod = this.endMethod.bind(this)
    this.getStats = this.getStats.bind(this)
    this.botId = botId
    this.userId = ''
    this.log = log
    this.data = null
    this.exchange = null
    this.db = null
    this.rabbitClient = new Rabbit()
    this.math = new MathHelper()
    this.lockProcessQueueMethod = false
    this.processOrderQueue = this.processOrderQueue.bind(this)
    this.accountCallback = this.accountCallback.bind(this)
    this.lastOrder = {
      time: 0,
      price: 0,
      side: OrderSideEnum.buy,
    }
    this.botType = BotType.grid
    this.connectRedis()
    this.priceUpdateCallback = this.priceUpdateCallback.bind(this)
    this.redisSubCb = this.redisSubCb.bind(this)
    this.userStreamInfoCb = this.userStreamInfoCb.bind(this)
    this.processServiceLog = this.processServiceLog.bind(this)
    this.updateExchangeInfo = this.updateExchangeInfo.bind(this)
    this.updateExchangeCredentials = this.updateExchangeCredentials.bind(this)
    this.botUpdateGlobalVars = this.botUpdateGlobalVars.bind(this)
    this.connectRedisSub()
  }

  /**
   * Arm the restart-time exchange-probe budget. No-op outside a service
   * restart, so normal running behaviour is byte-identical.
   */
  protected beginRestartProbeBudget() {
    this.restartProbeStartedAt =
      this.serviceRestart && restartProbeBudgetMs > 0 ? +new Date() : 0
    this.restartProbeSkipped = 0
  }

  /**
   * True once this bot has spent its whole budget asking the exchange about
   * orders during re-hydration. Callers skip the remaining lookups; the
   * orders keep their local state and are picked up by the mechanisms that
   * already own that job — the user stream, the reconcile sweep and the
   * fill-failsafe. Nothing is lost that was not already being lost: the
   * lookups this trips on are the ones returning no data anyway.
   */
  protected restartProbeExhausted() {
    if (!this.restartProbeStartedAt) return false
    if (+new Date() - this.restartProbeStartedAt < restartProbeBudgetMs) {
      return false
    }
    this.restartProbeSkipped += 1
    return true
  }

  /** Disarm the budget and report the shortfall, if any, exactly once. */
  protected endRestartProbeBudget(context: string) {
    if (this.restartProbeStartedAt && this.restartProbeSkipped) {
      this.handleWarn(
        `Restart order check gave up after ${restartProbeBudgetMs}ms in ${context}: ${this.restartProbeSkipped} order(s) left unprobed — reconcile will pick them up`,
      )
      // Make that true. Only some venues reconcile on the first user-stream
      // subscribe, so on the others an order the probe could not reach — now
      // routinely, when an account's lookup budget is shared by hundreds of
      // bots — waited for the next reconnect. The sweep is paced on the same
      // budget and collapses into one already running.
      const sweep = this.callbackAfterUserStream
      if (sweep) {
        setTimeout(() => {
          void Promise.resolve(sweep(this.botId)).catch((e) =>
            this.handleDebug(`Post-restart reconcile failed: ${e}`),
          )
        }, 0)
      }
    }
    this.restartProbeStartedAt = 0
    this.restartProbeSkipped = 0
  }

  /**
   * Open an order-check run. Everything quarantine-related is scoped to a run:
   * strikes are counted once per run, and the end-of-run summary is what the
   * user sees, rather than one message per order.
   */
  protected beginOrderCheckRun() {
    this.orderCheckRunId = v4()
    this.newlyQuarantined = []
    this.quarantineSkipped = 0
  }

  /** Close the run and report both halves once. */
  protected endOrderCheckRun() {
    if (this.quarantineSkipped) {
      this.handleLog(
        `Skipped ${this.quarantineSkipped} quarantined order(s) — not polled. Restart the bot to re-check them.`,
      )
    }
    if (this.newlyQuarantined.length) {
      const n = this.newlyQuarantined.length
      this.handleWarn(
        `Quarantined ${n} order(s) the exchange reports as non-existent after ${orderQuarantineStrikes} checks: ${this.newlyQuarantined
          .slice(0, 10)
          .join(', ')}${n > 10 ? ' …' : ''}`,
      )
      // `cbEmit` is the core-safe user-alert hook (main-app maps it to a bot
      // warning). Grid's override suppresses alerts before `finishLoad`, so on
      // a restart the log line above is the reliable half.
      this.cbEmit(
        false,
        `${n} order${
          n === 1 ? '' : 's'
        } could not be found on the exchange after ${orderQuarantineStrikes} checks and will no longer be polled. Trading is unaffected — the bot still receives live updates for them. Restarting the bot re-checks them.`,
      )
    }
    this.orderCheckRunId = ''
    this.newlyQuarantined = []
    this.quarantineSkipped = 0
  }

  /** Should this order be skipped by the polling loops? */
  protected isOrderQuarantined(order: Order) {
    if (!orderQuarantineStrikes) return false
    if (!order.quarantine?.since) return false
    // A `'-1'` order is never skipped: a definitive not-found retires it
    // (spec 109), and that answer is only heard if it is asked. Quarantine is
    // older than the retire, so orders it marked first sat skipped for good,
    // counted as resting though the venue never had them. Spec 306.
    if (`${order.orderId ?? ''}` === noExchangeOrderId) return false
    if (this.hasUnconfirmedStrikes(order)) return false
    this.quarantineSkipped += 1
    return true
  }

  /**
   * Strikes counted on a bare Hyperliquid `unknownOid`, before the open orders
   * were read to confirm it. They prove nothing, so the order is polled again.
   * Spec 528 §1.1.7.
   */
  private hasUnconfirmedStrikes(order: Order) {
    return (
      this.hyperliquid && order.quarantine?.reason === hyperliquidUnknownOid
    )
  }

  /**
   * Retire an order the venue definitively reports as absent when it never
   * reached the venue, and say whether it did. Never on its own a strike:
   * it changes nothing unless it retires.
   *
   * Never reached the venue and the venue confirms it: retire it, the same
   * write-off the unknown-order ladder gives a `-1` order (bug #369), so the
   * bot stops treating it as resting. Spec 109. Its own, shorter age floor
   * unless the venue's wording is one it gives about just-placed orders.
   * Spec 177 §1.2. Never on the bot's own "no exchange order id": that answer
   * was given without asking the venue, so it confirms nothing. Spec 184 §4.4.
   * The reconnect pass calls it directly. Spec 306.
   */
  protected retireNeverPlacedOrder(
    order: Order,
    reason: string,
    now = +new Date(),
  ): boolean {
    if (!orderQuarantineStrikes) return false
    if (
      reason === orderNeverReachedExchange ||
      !isRetirableNeverPlacedOrder(
        order,
        now,
        neverPlacedOrderRetireMinAgeMs(reason),
      )
    ) {
      return false
    }
    // A Quantitative Rules deferral holds exactly this shape (`NEW` / `'-1'`)
    // while its retry is armed, and the venue rightly has never heard of it.
    // The retry decides its fate: it re-sends it or gives it up. Retiring it
    // here wrote the row CANCELED and the timer then placed it anyway, a live
    // order the bot's records call cancelled. Spec 357 §4.3.
    if (this.quantRulesRetryTimers?.has(order.clientOrderId)) {
      this.handleLog(
        `Order ${order.clientOrderId} is not on the exchange (${reason}) but its Binance Quantitative Rules retry is pending — left for the retry`,
      )
      return false
    }
    this.handleLog(
      `Order ${order.clientOrderId} never reached the exchange and the exchange confirms it does not exist (${reason}) — retiring it as CANCELED`,
    )
    const retired = { ...order, status: 'CANCELED' as const }
    this.deleteOrder(order.clientOrderId)
    this.updateOrderOnDb(retired)
    return true
  }

  /**
   * Of these deal ids, the ones whose deal is finished (closed or canceled)
   * or has no record at all — never one this process holds. `null` = the
   * deals could not be read, so nothing may be judged. Grid bots have no
   * deals: none. Spec 308.
   */
  protected async finishedOrMissingDealIds(
    _dealIds: string[],
  ): Promise<Set<string> | null> {
    return new Set()
  }

  /**
   * Spec 308. Ask the venue, once per bot load, about each `'-1'` order row
   * still NEW / PARTIALLY_FILLED on a deal that has finished or is gone.
   *
   * Every other reconcile path keys off a held, open deal (`checkOrders`
   * skips a deal it does not hold), so such a row was never asked about again
   * and stayed open in Mongo for good. Here it is read from Mongo, not from
   * the in-memory maps, and:
   * - a definitive not-found retires it as CANCELED, through the same
   *   age-floored {@link MainBot.retireNeverPlacedOrder} as every other path;
   * - a venue answer records what the venue holds on the row: its real id and
   *   status. Nothing is booked into the finished deal;
   * - anything else (deferred, failed, ambiguous) leaves the row alone.
   *
   * Nothing is ever placed or re-placed from here.
   */
  protected async retireFinishedDealUnplacedOrders(now = +new Date()) {
    if (!this.exchange || !this.data || !orderQuarantineStrikes) return
    const read = await this.ordersDb.readData(
      {
        botId: this.botId,
        orderId: noExchangeOrderId,
        status: { $in: ['NEW', 'PARTIALLY_FILLED'] },
        dealId: { $nin: [null, ''] },
      } as any,
      undefined,
      { sort: { _id: 1 }, limit: finishedDealUnplacedSweepLimit },
      true,
    )
    if (read.status !== StatusEnum.ok) {
      this.handleWarn(
        `Cannot read the unconfirmed orders of finished deals: ${read.reason}`,
      )
      return
    }
    const rows = (read.data?.result ?? []).filter(
      (r) =>
        !!r.dealId &&
        isRetirableNeverPlacedOrder(r, now, neverPlacedOrderRetireMinAgeMs()),
    )
    if (!rows.length) return
    const finished = await this.finishedOrMissingDealIds([
      ...new Set(rows.map((r) => `${r.dealId}`)),
    ])
    if (!finished) return
    for (const row of rows) {
      if (!finished.has(`${row.dealId}`)) continue
      // The lookup reads the order from the map: its placement time bounds
      // the venue search, and the client-id resolution needs it held.
      const wasHeld = !!this.getOrderFromMap(row.clientOrderId)
      const order = this.getOrderFromMap(row.clientOrderId) ?? row
      if (!wasHeld) this.setOrder(order, false)
      const venue = await this.getOrderForReconcile(order, { pace: true })
      const release = () => {
        if (!wasHeld) this.deleteOrder(order.clientOrderId, false)
      }
      if (isReconcileDeferred(venue)) {
        release()
      } else if (isDefinitiveOrderNotFound(venue, this.data?.exchange)) {
        if (!this.retireNeverPlacedOrder(order, `${venue?.reason}`, now)) {
          release()
        }
      } else if (venue?.status === StatusEnum.ok && venue.data) {
        const updated = await this.mergeCommonOrderWithOrder(venue.data, order)
        this.handleWarn(
          `Order ${order.clientOrderId} of finished deal ${order.dealId} is ${updated.status} on the exchange (${updated.orderId}) — recorded, not booked into the deal`,
        )
        this.updateOrderOnDb(updated)
        if (
          wasHeld &&
          (updated.status === 'NEW' || updated.status === 'PARTIALLY_FILLED')
        ) {
          this.setOrder(updated, false)
        } else {
          this.deleteOrder(order.clientOrderId, false)
        }
      } else {
        release()
      }
    }
  }

  /**
   * Record one definitive not-found for an order and quarantine it once the
   * strikes add up. Called only when {@link isDefinitiveOrderNotFound} is true
   * — never on a timeout, a rate-limit or any other transient failure.
   *
   * Returns true when it retired the order, so a caller can place what it
   * stood for. Spec 177 §1.2.
   */
  protected noteOrderNotFound(order: Order, reason: string): boolean {
    if (!orderQuarantineStrikes) return false
    const now = +new Date()
    const runId = this.orderCheckRunId || `${now}`
    if (this.retireNeverPlacedOrder(order, reason, now)) return true
    // Too young to judge. A venue that says "unknown order id" about an order
    // placed minutes ago is describing its own propagation lag. Use the most
    // recent timestamp we have, and refuse to judge at all when we have none —
    // both choices err towards leaving the order alone.
    const lastKnownAt = Math.max(order.transactTime ?? 0, order.updateTime ?? 0)
    if (!lastKnownAt || now - lastKnownAt < orderQuarantineMinAgeMs) {
      return false
    }
    const current = this.hasUnconfirmedStrikes(order)
      ? undefined
      : order.quarantine
    // Already quarantined, or already struck in this run: nothing new was learned.
    if (current?.since || (current && current.runId === runId)) return false
    const next: OrderQuarantine = {
      strikes: (current?.strikes ?? 0) + 1,
      firstAt: current?.firstAt ?? now,
      lastAt: now,
      reason,
      runId,
    }
    if (next.strikes >= orderQuarantineStrikes) {
      next.since = now
      this.newlyQuarantined.push(order.clientOrderId)
    }
    order.quarantine = next
    this.setOrder(order)
    this.updateOrderOnDb(order)
    return false
  }

  /**
   * Drop an order the venue definitively reports as absent when it provably
   * never left this bot. That means it still carries the `'-1'` placeholder
   * and Mongo has no row for it. `sendOrderToExchange` writes that row BEFORE
   * the send, so a missing row means the send never happened. This is the
   * shape a process stop leaves behind when it lands between "the order is in
   * the map, and so in the Redis snapshot" and "the write-ahead insert". Unlike
   * {@link MainBot.noteOrderNotFound}, there is no day to wait out. Returns
   * whether it dropped the order, so the caller can place what it stood for.
   * Spec 172 §1.1.3.
   */
  protected async retireUnsentOrder(order: Order, reason: string) {
    if (`${order.orderId ?? ''}` !== noExchangeOrderId) return false
    const lastKnownAt = Math.max(order.transactTime ?? 0, order.updateTime ?? 0)
    if (!lastKnownAt || +new Date() - lastKnownAt < unsentOrderMinAgeMs) {
      return false
    }
    const row = await this.ordersDb.readData(
      { clientOrderId: order.clientOrderId },
      { _id: 1 },
    )
    if (row.status !== StatusEnum.ok || row.data?.result) return false
    this.handleLog(
      `Order ${order.clientOrderId} was never sent: it has no exchange id and no saved record, and the exchange confirms it does not exist (${reason}) — dropping it`,
    )
    this.deleteOrder(order.clientOrderId)
    return true
  }

  /**
   * Spread the start of a reconcile pass across the fleet.
   *
   * Every bot on an account reconciles when its user stream (re)subscribes, and
   * a user-stream connector restart re-subscribes every account at once. On
   * 2026-08-29 that put **5,319 DCA bots** into `checkOrdersAfterReconnect`
   * inside a few seconds — 1,422 in one second — each then calling `getOrder`
   * once per open order. 2,731 of those lookups failed over the following 8
   * hours, and because the pass had no retry each failure silently dropped an
   * order until the next restart. The burst was manufacturing the very failures
   * the pass exists to catch.
   *
   * The pass is a backstop, not a hot path: nothing depends on it completing in
   * the same second it was triggered, so a random delay is free. Applied after
   * `blockCheck` is taken, so overlapping triggers still collapse to one run.
   */
  protected async spreadReconcileStart() {
    if (!(reconcileSpreadMs > 0)) return
    await utils.sleep(Math.floor(Math.random() * reconcileSpreadMs))
  }

  /**
   * `getOrder` for the reconcile paths, with a bounded retry on a TRANSIENT
   * failure.
   *
   * The reconcile loops treated "the call did not succeed" and "the venue says
   * this order is gone" identically: one `Not enough data to get order` warning
   * and `continue`, with nothing to re-check it. A rate-limited or timed-out
   * lookup therefore cost a whole reconcile cycle — in the Kraken ETH/EUR case
   * of 2026-08-28, the 00:30 pass looked straight at the filled order, failed
   * to fetch it, skipped it, and the fill stayed unbooked for another 7½ hours.
   *
   * {@link isDefinitiveOrderNotFound} is what makes a retry safe to bound: when
   * the venue has actually answered "no such order", retrying cannot change the
   * answer and the quarantine path owns it, so we return immediately. Only the
   * genuinely ambiguous failures are retried, with exponential backoff and
   * ±50% jitter so a retry storm cannot re-synchronise.
   */
  /**
   * Ask the venue about every order this reconcile pass is about to walk, in
   * one call, and hold the answers for {@link MainBot#getOrder} to consume.
   *
   * The reconcile loops are strictly serial — `for (…) await
   * getOrderForReconcile(o)` — so on Kraken, whose private REST budget is 20
   * tokens decaying at 0.5/s per account, a bot's pass arrives as a burst that
   * drains the bucket and then parks every remaining call, the user's own
   * `openOrder` included, for ~2.1s each. Measured 2026-08-31: 50.5% of all
   * Kraken order placements queued, 72% of `openOrder`, while Kraken itself
   * never rate-limited us once. One QueryOrders call answers up to 50 orders
   * for the same single token.
   *
   * Strictly an optimisation. It resolves nothing the per-order path would not
   * resolve, and every failure mode — an exchange with no batch lookup, a
   * transport with no such route (paper-trading), a partial or empty answer —
   * leaves `reconcileBatch` without that id and the loop does exactly what it
   * does today. Ids are translated the same way {@link MainBot#getOrder}
   * translates them, because that is the id the venue is asked for; an order
   * whose translation says it never reached the exchange is left out entirely
   * so that guard still fires on the normal path.
   */
  /**
   * The id the VENUE knows this order by.
   *
   * Coinbase, KuCoin full-futures and Kraken cannot be asked about our client
   * order id, so those are looked up in the local map and translated to the
   * exchange's own id; every other venue answers to the client id directly.
   * `null` means the order never reached the exchange — the caller must not ask
   * the venue about it at all.
   *
   * Extracted so {@link MainBot#getOrder} and
   * {@link MainBot#primeReconcileBatch} cannot disagree about what to ask for:
   * the prefetch is keyed by this value, so if the two ever computed it
   * differently the prefetch would silently never hit.
   */
  private venueOrderId(clientOrderId: string): string | null {
    if (
      this.data?.exchange === ExchangeEnum.coinbase ||
      this.kucoinFullFutures ||
      this.data?.exchange === ExchangeEnum.kraken
    ) {
      const local = this.getOrderFromMap(clientOrderId)
      if (local) {
        return local.orderId === noExchangeOrderId ? null : `${local.orderId}`
      }
    }
    return clientOrderId
  }

  /**
   * Record the venue's own id on an order that still carries the `'-1'`
   * placeholder. Never overwrites a real id. Spec 154 §4.1.
   *
   * A worker restart between "the venue accepted the order" and "we processed
   * its answer" leaves the write-ahead row at `'-1'` while the order rests on
   * the venue. On the venues addressed by exchange id that placeholder then
   * reads as "never placed", and the order is written off while it is live.
   */
  protected async adoptExchangeOrderId(
    order: Order,
    venueOrderId?: string | number | null,
  ): Promise<boolean> {
    const id = `${venueOrderId ?? ''}`
    if (
      `${order.orderId ?? ''}` !== noExchangeOrderId ||
      !id ||
      id === noExchangeOrderId
    ) {
      return false
    }
    this.handleWarn(
      `Order ${order.clientOrderId} had no exchange order id, but ${this.data?.exchange} holds it as ${id} — recording it`,
    )
    order.orderId = id
    const held = this.getOrderFromMap(order.clientOrderId)
    if (held && held !== order) {
      held.orderId = id
    }
    if (held) {
      this.setOrder(held)
    }
    await this.updateOrderOnDb(held ?? order)
    return true
  }

  /**
   * Mark a placement as in flight from the moment its `'-1'` row is written
   * ahead, so a cancel or the unknown-order ladder waits for its answer instead
   * of reading the placeholder as "never placed". Spec 155 §4.1, widened by
   * spec 192 §4.1 to cover the pre-send guards as well as the venue call.
   *
   * `send` runs the venue call and resolves the handle with the id the venue
   * returned (nothing on refusal / failure). `settle` resolves it with nothing
   * when the placement leaves without sending; call it before any follow-up
   * work on that path, so a waiter cannot deadlock on a lock that work takes.
   * The first of the two wins.
   */
  protected beginPlacement(clientOrderId: string): PlacementInFlight {
    let resolve: (venueId: string | null) => void = () => undefined
    const venueId = new Promise<string | null>((r) => (resolve = r))
    const inFlight = (this.placementsInFlight ??= new Map())
    inFlight.set(clientOrderId, venueId)
    let settled = false
    const settle = (id: string | null) => {
      if (settled) {
        return
      }
      settled = true
      if (inFlight.get(clientOrderId) === venueId) {
        inFlight.delete(clientOrderId)
      }
      resolve(id)
    }
    return {
      send: (
        send: () => Promise<BaseReturn<CommonOrder>>,
      ): Promise<BaseReturn<CommonOrder>> => {
        const request = send()
        request.then(
          (r) =>
            settle(
              r.status === StatusEnum.ok &&
                r.data?.orderId &&
                `${r.data.orderId}` !== noExchangeOrderId
                ? `${r.data.orderId}`
                : null,
            ),
          () => settle(null),
        )
        return request
      },
      settle: () => settle(null),
    }
  }

  /**
   * When `order` still carries `'-1'` because its placement is in flight, wait
   * for the venue's answer and record the id it returned. A refused placement
   * leaves the order as it was. Spec 155 §4.2/§4.3.
   */
  protected async awaitPlacementInFlight(order: Order) {
    const pending = this.placementsInFlight?.get(order.clientOrderId)
    if (!pending || `${order.orderId ?? ''}` !== noExchangeOrderId) {
      return
    }
    this.handleLog(
      `Order ${order.clientOrderId} is still being placed, waiting for ${this.data?.exchange}'s answer before acting on it`,
    )
    const venueId = await pending
    if (venueId) {
      await this.adoptExchangeOrderId(order, venueId)
    }
  }

  /**
   * A placement reply for an order the bot had already retired as CANCELED
   * while it still had no exchange id: no cancel ever reached the venue, so the
   * venue holds an order no deal tracks. Cancel it there if it is still open;
   * if it has fills, say so loudly — they belong to no deal. Spec 155 §4.4.
   */
  protected async cancelOrphanedPlacement(order: Order, venue: CommonOrder) {
    const filled = +venue.executedQty || 0
    if (filled > 0) {
      this.handleError(
        `Order ${order.clientOrderId} (${venue.orderId}) was written off as CANCELED while it was being placed, but ${this.data?.exchange} executed ${filled} of ${order.origQty} ${order.symbol} (${venue.status}). Deal ${order.dealId} does not hold these fills`,
      )
    }
    if (
      !this.exchange ||
      (venue.status !== 'NEW' && venue.status !== 'PARTIALLY_FILLED')
    ) {
      return
    }
    const byExchangeId =
      this.data?.exchange === ExchangeEnum.coinbase ||
      this.data?.exchange === ExchangeEnum.kraken ||
      this.kucoinFullFutures
    this.handleWarn(
      `Order ${order.clientOrderId} was written off as CANCELED while it was being placed, and ${this.data?.exchange} has it open as ${venue.orderId}. Cancelling it there`,
    )
    const res = await this.exchange.cancelOrder({
      symbol: order.symbol,
      newClientOrderId: byExchangeId
        ? `${venue.orderId}`
        : order.clientOrderId,
    })
    if (res.status !== StatusEnum.ok) {
      this.handleError(
        `Order ${order.clientOrderId} (${venue.orderId}) could not be cancelled on ${this.data?.exchange} after it was written off: ${res.reason}. It may still fill outside deal ${order.dealId}`,
      )
    } else if (+res.data.executedQty > filled) {
      this.handleError(
        `Order ${order.clientOrderId} (${venue.orderId}) executed ${res.data.executedQty} of ${order.origQty} ${order.symbol} on ${this.data?.exchange} before it was cancelled. Deal ${order.dealId} does not hold these fills`,
      )
    }
  }

  /**
   * The venues {@link MainBot#venueOrderId} addresses by exchange id cannot be
   * asked about a `'-1'` order by that id. Before such an order is treated as
   * "never reached the venue", look for it by our client order id and adopt
   * its real id if found. Spec 154 §4.2/§4.5, spec 184 §4.2.
   *
   * Kraken spot answers a client-id `getOrder` exactly, from its open AND
   * closed orders (`cl_ord_id`), so a filled order is found too. Coinbase and
   * KuCoin full futures expose the client id only on their open-orders list.
   *
   * `null` = not applicable (another venue, or the order has a real id).
   * `ok(true|false)` = the venue answered and does / does not hold the order.
   * `notok` = the lookup itself failed, so nothing is known.
   */
  protected async resolveNeverPlacedOrder(
    order: Order,
  ): Promise<BaseReturn<boolean> | null> {
    if (!this.exchange || `${order.orderId ?? ''}` !== noExchangeOrderId) {
      return null
    }
    if (this.data?.exchange === ExchangeEnum.kraken) {
      const found = await this.exchange.getOrder({
        symbol: order.symbol,
        newClientOrderId: order.clientOrderId,
      })
      if (found.status === StatusEnum.ok && found.data) {
        const adopted = await this.adoptExchangeOrderId(
          order,
          found.data.orderId,
        )
        return { status: StatusEnum.ok, reason: null, data: adopted }
      }
      if (isDefinitiveOrderNotFound(found)) {
        return { status: StatusEnum.ok, reason: null, data: false }
      }
      return {
        status: StatusEnum.notok,
        reason: `Cannot look up ${order.symbol} order ${order.clientOrderId} by client order id: ${found.reason ?? 'no data'}`,
        data: null,
      }
    }
    if (
      this.data?.exchange !== ExchangeEnum.coinbase &&
      !this.kucoinFullFutures
    ) {
      return null
    }
    const open = await this.exchange.getAllOpenOrders(order.symbol, true)
    if (open.status !== StatusEnum.ok || !Array.isArray(open.data)) {
      return {
        status: StatusEnum.notok,
        reason: `Cannot look up open ${order.symbol} orders for ${order.clientOrderId}: ${open.reason ?? 'no data'}`,
        data: null,
      }
    }
    const live = open.data.find((o) => o.clientOrderId === order.clientOrderId)
    const adopted = live
      ? await this.adoptExchangeOrderId(order, live.orderId)
      : false
    return { status: StatusEnum.ok, reason: null, data: adopted }
  }

  protected async primeReconcileBatch(orders: Order[]) {
    this.reconcileBatch = null
    if (!this.exchange || !this.data || orders.length < 2) {
      return
    }
    if (unsupportedOrderBatch.has(this.data.exchange)) {
      return
    }
    const ids: string[] = []
    for (const o of orders) {
      // Same translation `getOrder` applies, via the same method — the prefetch
      // is keyed by the id the venue is actually asked for, and an order that
      // never reached the exchange is left out so that guard still fires on the
      // normal path.
      const id = this.venueOrderId(o.clientOrderId)
      if (id !== null) {
        ids.push(id)
      }
    }
    if (ids.length < 2) {
      return
    }
    try {
      const symbol = orders[0].symbol
      const res = await this.exchange.getOrdersBatch({
        symbol,
        newClientOrderIds: ids,
      })
      if (res.status !== StatusEnum.ok) {
        // Every non-ok answer means "resolve these yourself", which the caller
        // does anyway. Only an answer that says the venue cannot batch latches
        // that for the process: a rate limit or a timeout used to latch it too,
        // so one bad call turned batching off until the next restart.
        if (isBatchRouteUnavailable(res.reason)) {
          unsupportedOrderBatch.add(this.data.exchange)
        }
        return
      }
      if (!res.data?.length) {
        // A good answer with no rows is the venue answering, not declining:
        // OKX resolves a batch from the open-orders list, so it comes back
        // empty when every order has filled or been cancelled since. Those are
        // resolved one by one this pass, and the next pass still batches.
        return
      }
      const map = new Map<string, CommonOrder>()
      // Under both ids: `getOrder` asks by the client id on most venues but by
      // the venue's order id where `venueOrderId` translates it (KuCoin
      // futures, Kraken, Coinbase). Keyed by the client id alone, a row for
      // one of those could never be found.
      for (const order of res.data) {
        for (const key of [order.clientOrderId, order.orderId]) {
          if (key) {
            map.set(`${key}`, order)
          }
        }
      }
      this.reconcileBatch = map.size ? map : null
      this.handleDebug(
        `Reconcile prefetch resolved ${new Set(map.values()).size}/${ids.length} orders in one call`,
      )
    } catch (e) {
      // Never fatal: the pass proceeds one order at a time.
      this.handleDebug(
        `Reconcile prefetch failed, falling back per order: ${e}`,
      )
      this.reconcileBatch = null
    }
  }

  /**
   * Cancel every order a bulk loop is about to walk in ONE venue call, and
   * hold the answers for {@link MainBot#cancelOrderOnExchange} to consume.
   *
   * The arithmetic, on Kraken spot: private REST is metered against a 20-token
   * bucket per key refilling at 0.5/s, and one cancel costs two tokens (the
   * QueryOrders lookup plus CancelOrder). A bulk teardown is a strictly serial
   * `for (…) await cancelOrderOnExchange(o)`, so it empties the bucket in its
   * first few orders and then pays ~4s per order for the rest.
   * `CancelOrderBatch` cancels up to 50 for one call.
   *
   * Strictly an optimisation, and its failure modes are all the same failure
   * mode: an id this call does not come back with is simply not primed, and
   * the loop cancels it exactly as it does today. Nothing here decides
   * whether an order should be cancelled, only how many round trips that
   * costs.
   *
   * Three properties are load-bearing:
   *
   *  - **Kraken spot only, and only when armed.** No other venue is asked a
   *    single extra question, so no other venue's behaviour can change.
   *  - **Keyed by the exchange order id**, which is what `cancelOrderOnExchange`
   *    addresses Kraken with (the client order id does not resolve there at
   *    all — see that method). An order still carrying the `'-1'` placeholder
   *    has no venue-side id and is left out entirely, so its existing guard
   *    still fires on the normal path.
   *  - **Single use, and cleared by the loop that primed it.** A primed entry
   *    is a statement about the venue AT PRIME TIME; letting one answer a
   *    cancel issued later — for an order placed since, or by a different code
   *    path — would report a cancel that never happened.
   */
  protected async primeCancelBatch(orders: Order[]) {
    this.cancelBatch = null
    if (!this.exchange || !this.data || !this.krakenSpot) {
      return
    }
    if (!this.isBatchCancelArmed()) {
      return
    }
    if (unsupportedCancelBatch.has(this.data.exchange)) {
      return
    }
    // Grouped by symbol because the venue's batch cancel is per pair and the
    // callers are not: a DCA bot's teardown walks one deal's orders, but
    // `cancelAllOrder` on a multi-pair bot walks whatever is open. One call per
    // symbol keeps the primed map correct for every one of them instead of
    // silently priming only the first.
    const idsBySymbol = new Map<string, string[]>()
    for (const o of orders) {
      const id = `${o?.orderId ?? ''}`
      if (!o || !id || id === noExchangeOrderId) {
        continue
      }
      const ids = idsBySymbol.get(o.symbol) ?? []
      if (!ids.includes(id)) {
        ids.push(id)
      }
      idsBySymbol.set(o.symbol, ids)
    }
    // The bulk call cancels on the venue before the per-order loop runs.
    for (const o of orders) {
      this.noteOwnCancel(o?.clientOrderId)
    }
    const map = new Map<string, CommonOrder>()
    let asked = 0
    try {
      for (const [symbol, ids] of idsBySymbol) {
        // One order is not a batch: the per-order path is one call either way,
        // and it is the path whose behaviour is already proven.
        if (ids.length < 2) {
          continue
        }
        for (let at = 0; at < ids.length; at += maxCancelBatchIds) {
          const chunk = ids.slice(at, at + maxCancelBatchIds)
          asked += chunk.length
          const res = await this.exchange.cancelOrdersBatch({
            symbol,
            newClientOrderIds: chunk,
          })
          if (res.status !== StatusEnum.ok || !res.data?.length) {
            if (isBatchRouteUnavailable(res.reason)) {
              // A property of the deployed connector: ask once per process.
              unsupportedCancelBatch.add(this.data.exchange)
              this.handleDebug(
                `Bulk cancel not available (${res.reason}) — cancelling one at a time from now on`,
              )
              this.cancelBatch = null
              return
            }
            // Anything else — an empty answer, a timeout, a venue error — is
            // this moment's problem only. Nothing was promised about these
            // ids, so the loop cancels them itself, and the next bulk loop
            // asks again.
            this.handleDebug(
              `Bulk cancel returned nothing for ${symbol} (${res.reason ?? 'empty'}) — cancelling those one at a time`,
            )
            continue
          }
          for (const order of res.data) {
            const key = `${order.orderId ?? ''}`
            if (key && key !== noExchangeOrderId) {
              map.set(key, order)
            }
          }
        }
      }
    } catch (e) {
      // Never fatal: the loop proceeds one order at a time.
      this.handleDebug(`Bulk cancel failed, falling back per order: ${e}`)
      this.cancelBatch = null
      return
    }
    this.cancelBatch = map.size ? map : null
    if (asked) {
      this.handleDebug(
        `Bulk cancel confirmed ${map.size}/${asked} order(s) in ${idsBySymbol.size} call group(s)`,
      )
    }
  }

  /** Record that this bot is about to cancel `clientOrderId`. Spec 095 §4.1. */
  protected noteOwnCancel(clientOrderId: string | undefined) {
    if (!clientOrderId) {
      return
    }
    const now = Date.now()
    // `??=`: a bot built off the prototype has no field initialisers.
    const own = (this.ownCancels ??= new Map())
    if (own.size > 256) {
      for (const [id, at] of own) {
        if (now - at > ownCancelTtlMs) {
          own.delete(id)
        }
      }
    }
    own.set(clientOrderId, now)
  }

  /** Did this bot ask to cancel `clientOrderId` (recently)? Spec 095 §4.1. */
  isOwnCancel(clientOrderId: string | undefined) {
    const at = clientOrderId ? this.ownCancels?.get(clientOrderId) : undefined
    return at !== undefined && Date.now() - at <= ownCancelTtlMs
  }

  /**
   * Orders the venue cancelled after they rested, waiting for
   * {@link MainBot#flushVenueCanceled}, by client order id. Spec 247.
   */
  protected venueCanceledOrders?: Map<string, Order>

  /**
   * Does this engine place `order` back when the venue cancels it? Engines
   * opt in per order type: grid levels (grid bot, spec 201), combo grid
   * levels (spec 179) and DCA/Combo DCA orders. Take-profits stay out:
   * spec 095 re-plans the deal's take-profit rather than re-sending the
   * cancelled order, and defers while an orders check holds the book.
   * Spec 247.
   */
  protected replacesVenueCancel(_order: Order): boolean {
    return false
  }

  /**
   * Spec 440: a resting-size order of this bot can no longer be expressed at
   * the venue's quantity step (the venue made the pair coarser and the order
   * rounds down to nothing). Called once per such order, after the user has
   * been told. No-op by default; the combo engine rebuilds the minigrid's
   * ladder at the new step so the deal is not left with nothing on the book.
   */
  protected onQtyBelowVenueStep(_order: Order): void {
    return
  }

  /**
   * Spec 438 §4.3 / spec 440: tell the user that `order` was not placed
   * because its quantity is below one step of the venue's current quantity
   * rule, then hand it to {@link MainBot#onQtyBelowVenueStep}. Never throws:
   * reporting must not break the order path.
   */
  protected reportBelowVenueStep(
    order: Order,
    step: number,
    venueReply?: string,
  ): void {
    const message = `${order.symbol}: ${order.side} order at ${order.price} was not placed. Its quantity ${order.origQty} is smaller than ${step}, the smallest size the exchange now accepts for this pair.${
      venueReply ? ` Exchange reply: ${venueReply}` : ''
    }`
    this.handleLog(
      `Order ${order.clientOrderId} below the venue quantity step ${step} (qty ${order.origQty}), not retried`,
    )
    Promise.resolve()
      .then(() =>
        this.processError(
          this.botId,
          orderBelowExchangeMinSubType,
          false,
          false,
          true,
          message,
          +new Date(),
          message,
          false,
          order.symbol,
        ),
      )
      .catch(() => undefined)
    try {
      this.onQtyBelowVenueStep(order)
    } catch (e) {
      this.handleWarn(`Below-step follow-up for ${order.clientOrderId}: ${e}`)
    }
  }

  /**
   * Place one venue-cancelled order back, if the engine still wants that
   * level. Returns whether an order was sent. Spec 247.
   */
  protected async replaceVenueCanceled(_order: Order): Promise<boolean> {
    return false
  }

  /**
   * Called by `processOrderQueue` for every cancel report, after the engine's
   * own cancel callback. Queues the ones to place back. Spec 247.
   *
   * `cancelReason` is the venue's own reason for the cancel, when the venue
   * sends one (spec 358); it only reaches the log lines.
   */
  protected noteVenueCancel(order: Order, cancelReason?: string) {
    if (!isVenueCancelToReplace(order, this.isOwnCancel(order.clientOrderId))) {
      return
    }
    if (!this.replacesVenueCancel(order)) {
      return
    }
    if (
      !this.venueCanceledOrders?.has(order.clientOrderId) &&
      !this.takeVenuePutBack(order, cancelReason)
    ) {
      return
    }
    ;(this.venueCanceledOrders ??= new Map()).set(order.clientOrderId, order)
    this.handleLog(
      `Order ${order.clientOrderId} (${order.typeOrder}) was cancelled on the exchange after resting${venueCancelReasonNote(
        cancelReason,
      )}, it will be placed again`,
    )
    this.scheduleVenueCanceled(this.botId)
  }

  /** Put-backs per level, by {@link venuePutBackLevelKey}. Spec 347. */
  protected venuePutBacks?: Map<string, VenuePutBackBudget>

  /**
   * Spend one put-back of this level's budget. A venue that cancels the level
   * every time it is placed back uses it up: the level is then left to the
   * fill / reconcile path, and the user is told once per hold. Spec 347.
   */
  protected takeVenuePutBack(order: Order, cancelReason?: string): boolean {
    const now = Date.now()
    const budgets = (this.venuePutBacks ??= new Map())
    const key = venuePutBackLevelKey(order)
    const { allowed, exhausted, budget } = venuePutBackDecision(
      budgets.get(key),
      now,
    )
    budgets.set(key, budget)
    for (const [k, b] of budgets) {
      if (isVenuePutBackStale(b, now)) {
        budgets.delete(k)
      }
    }
    if (allowed) {
      return true
    }
    const price = +order.origPrice || +order.price
    this.handleLog(
      `Order ${order.clientOrderId} (${order.typeOrder} ${order.side} ${price}) was cancelled on the exchange again${venueCancelReasonNote(
        cancelReason,
      )}, not placing it back until ${new Date(budget.heldUntil).toISOString()}`,
    )
    if (exhausted && budget.holds === 1) {
      this.postUserNotice(
        `The exchange keeps cancelling the ${`${order.side}`.toLowerCase()} order at ${price} ${order.symbol} as soon as it is placed. The bot stopped placing it back for now and places it again after its next fill.`,
        order.symbol,
      ).catch(() => undefined)
    }
    return false
  }

  /** One pass per burst of venue cancels. Spec 247. */
  @RunWithDelay(
    (botId: string) => `flushVenueCanceled-${botId}`,
    VENUE_CANCEL_REPLACE_DELAY_MS,
  )
  scheduleVenueCanceled(_botId: string) {
    this.flushVenueCanceled().catch((e) =>
      this.handleWarn(
        `Cannot place cancelled orders again: ${(e as Error)?.message ?? e}`,
      ),
    )
  }

  /**
   * May this bot put `order` back on the book now? A running bot may. A
   * stopped one may not, unless the engine still manages what the order
   * belongs to: a stopped DCA / Combo bot keeps trading the deals it left
   * open. Spec 339.
   */
  protected mayPlaceBack(_order: Order): boolean {
    return (
      this.data?.status === BotStatusEnum.open ||
      this.data?.status === BotStatusEnum.range
    )
  }

  /** Hand each queued venue cancel to the engine. Spec 247. */
  protected async flushVenueCanceled(): Promise<void> {
    // A level held after a refusal is the retry pass's to send, on its own
    // back-off. Spec 317.
    const held = this.marketClosedOrders
    const queued = [...(this.venueCanceledOrders?.values() ?? [])].filter(
      (o) => !held?.has(marketClosedLevelKey(o)),
    )
    this.venueCanceledOrders?.clear()
    if (!queued.length || !this.data || !this.shouldProceed()) {
      return
    }
    const wanted = queued.filter((o) => this.mayPlaceBack(o))
    if (wanted.length < queued.length) {
      this.handleLog(
        `${queued.length - wanted.length} order(s) cancelled on the exchange are not placed again: the bot is ${this.data.status} and does not manage them`,
      )
    }
    if (!wanted.length) {
      return
    }
    const placed = await this.replaceVenueCanceledBatch(this.botId, wanted)
    this.handleLog(
      `Sent ${placed}/${wanted.length} order(s) again after exchange cancels`,
    )
  }

  /**
   * Place one burst of venue cancels back; returns how many were sent. One
   * `replaceVenueCanceled` per order unless the engine places a burst as one
   * locked pass (the grid bot). Spec 247.
   */
  protected async replaceVenueCanceledBatch(
    _botId: string,
    orders: Order[],
  ): Promise<number> {
    let placed = 0
    for (const o of orders) {
      try {
        if (await this.replaceVenueCanceled(o)) {
          placed++
        } else {
          // Not wanted any more, or already resting: either way not refused.
          // Spec 396.
          this.markDealOrderBlocked(o, null).catch(() => undefined)
        }
      } catch (e) {
        this.handleWarn(
          `Cannot place ${o.clientOrderId} again: ${(e as Error)?.message ?? e}`,
        )
      }
    }
    return placed
  }

  /** Retried orders the engine chose not to send again, during one retry pass. */
  protected settledIds?: Set<string>

  /**
   * A retried order the engine now holds back on purpose: not placed, and not
   * refused either. Counted as settled by the retry pass.
   */
  protected settledWithoutPlacing(order: Order) {
    this.settledIds?.add(order.clientOrderId)
  }

  /**
   * Orders refused on a closed market (spec 248) or for insufficient balance
   * (spec 271), by level, waiting for a retry.
   */
  protected marketClosedOrders?: Map<string, Order>
  /**
   * Per level: refusals in the current spell, when the last came, and when the
   * spell's first came (the balance give-up clock, spec 271).
   */
  protected marketClosedAttempts?: Map<
    string,
    { attempts: number; at: number; firstAt?: number }
  >
  /** Per pair: when the user was last told its market is closed. */
  protected marketClosedNoticedAt?: Map<string, number>
  /**
   * Per pair: the venue's last closed-market refusal. The pair's other orders
   * within {@link MARKET_CLOSED_PROBE_WINDOW_MS} of it are held without being
   * sent.
   */
  protected marketClosedPairs?: Map<string, { at: number; reason: string }>
  /** Where the per-pair notice mark outlives this worker (Redis). */
  protected noticeSpells?: Pick<typeof NoticeSpells, 'touch'> = NoticeSpells
  /**
   * Per held level: when the retry pass may send it again (its own back-off).
   * Spec 317.
   */
  protected marketClosedDueAt?: Map<string, number>
  /**
   * Held levels whose latest hold was a balance refusal (spec 271). A balance
   * change may bring these forward (spec 418); a closed-market or post-only
   * hold is never brought forward by money arriving.
   */
  protected balanceHeldLevels?: Set<string>
  /**
   * Spot grid sells given up for lack of coins (spec 434 §2), by level.
   * They have no timer: the balance change that pays for one sends it.
   */
  protected fundsWaitingLevels?: Map<string, Order>
  /**
   * Deals whose refused closing buy-back (`D-SR`) is being sent once more,
   * after a balance read straight from the venue covered it (spec 524 §3.2).
   * That one send is not answered by the balance cooldown or the give-up gate.
   */
  protected fundedBuyBackRetries?: Set<string>
  /**
   * The venue's own balance refusal of an order the in-call balance retry
   * (Bybit, KuCoin, Coinbase) is re-asking, by client id. The cooldown that
   * refusal armed usually answers the retry, and without this the venue's
   * answer was taken for a local one: no refusal row, and spec 434's give-up
   * clock never ran, so the level was re-sent hourly for weeks.
   */
  protected venueBalanceRefusals?: Map<string, string>

  /**
   * Spec 434. Count a real venue refusal on the order's give-up clock and, when
   * its stage changes, tell the user once; an opening order given up is
   * dropped from every hold. Returns true when the order must not be held for
   * a retry. Refusals that wait on the price (band, past the ladder), rate
   * limits and connectivity never count.
   */
  protected async noteRefusalForGiveUp(
    order: Order,
    reason: string,
    subType: string,
    /** The balance cooldown answered, not the venue. */
    local = false,
  ): Promise<boolean> {
    if (!isGiveUpTracked(order)) {
      return false
    }
    // A price-band refusal waits on the price, not on the user. A refusal on
    // a flat position DOES count: its own handling is meant to end it, and
    // prod showed such closes re-sent hourly for over 30 days.
    if (subType === orderPrice || isPriceBandRefusal(reason, false)) {
      return false
    }
    const cls = classifyRefusal({
      reason,
      subType,
      balance: this.isErrorNotEnoughBalance(reason),
      hardAuth: isHardAuthFailure(reason),
      compliance: subType === complianceRestriction,
      riskTier: isRiskTierRefusal(reason, subType),
      marketClosed:
        subType === marketClosed || isVenuePostOnlyRefusal(reason),
      transient:
        subType === exchangeRateLimit ||
        subType === exchangeProblems ||
        // Ours to fix (the builder wallet is short): never give up the order.
        isBuilderWalletUnfunded(reason) ||
        isAmbiguousOrderFailure(reason) ||
        isPlacementReadBackMiss(reason),
    })
    if (!cls) {
      return false
    }
    const funds =
      cls === 'balance' &&
      (isClosingOrder(order) || (!local && sellsDealCoins(order)))
        ? await this.spotCloseFunds(order)
        : null
    const res = await RefusalGiveUp.record(this.botId, order, {
      cls,
      reason,
      exchangeUUID: `${this.data?.exchangeUUID ?? ''}`,
      free: funds?.free,
    })
    if (!res) {
      return false
    }
    const { spell, changed } = res
    const givenUp = spell.stage === 'givenUp'
    // Prices of the deal's sells short of coins, read before this one leaves
    // the held levels.
    const waitingSells =
      givenUp && this.waitForDealCoins(order, spell)
        ? this.sellsShortOfCoins(order)
        : undefined
    if (!changed) {
      if (givenUp) {
        await this.healGivenUpBalanceLevel(order, spell)
      }
      return givenUp
    }
    this.handleLog(
      `Order ${order.clientOrderId} (${order.typeOrder}) refused since ${new Date(spell.firstAt).toISOString()}: ${spell.stage}`,
    )
    if (givenUp && !spell.close) {
      const key = marketClosedLevelKey(order)
      this.marketClosedOrders?.delete(key)
      this.marketClosedDueAt?.delete(key)
      this.balanceHeldLevels?.delete(key)
      this.markDealOrderBlocked(order, null).catch(() => undefined)
    }
    const balanceDcaLevel = isBalanceGivenUpDcaLevel(order, spell)
    // Until it is given up, spec 271 tells the user about it.
    if (balanceDcaLevel && !givenUp) {
      return givenUp
    }
    const notice = refusalGiveUpNotice({
      symbol: order.symbol,
      stage: spell.stage,
      close: spell.close,
      sinceIso: new Date(spell.firstAt).toISOString(),
      reason: reason.slice(0, 160),
      fundsRelease: !this.futures && spell.cls === 'balance',
      waitingSells,
    })
    if (balanceDcaLevel) {
      // The caller skips spec 271 for an order given up here, so its record
      // and its clock are settled now. Spec 623.
      this.marketClosedAttempts?.delete(marketClosedLevelKey(order))
      await this.persistBalanceRefusalSpell(order)
      await this.giveUpBalanceRefusedLevel(order, {
        text: notice,
        subType: refusalGivenUpSubType,
        balance: true,
      }).catch((e) =>
        this.handleWarn(
          `Cannot record level ${order.origPrice} as skipped: ${(e as Error)?.message ?? e}`,
        ),
      )
    } else if (
      givenUp &&
      !spell.close &&
      order.typeOrder === TypeOrderEnum.dealRegular
    ) {
      await this.giveUpBalanceRefusedLevel(order, {
        text: notice,
        subType: refusalGivenUpSubType,
      }).catch(() => undefined)
    } else if (givenUp && !spell.close) {
      // Levels of one deal side refused for one cause are given up together:
      // the user is told once, not once per level.
      this.noticeOncePerSpell(
        `givenUp|${order.dealId ?? ''}|${order.typeOrder ?? ''}|${order.side}|${order.symbol}`,
        notice,
        order.symbol,
        refusalGivenUpSubType,
      )
    } else {
      await this.postUserNotice(
        notice,
        order.symbol,
        MessageTypeEnum.warning,
        'Bot warning',
        refusalGivenUpSubType,
      )
    }
    return givenUp
  }

  /**
   * A DCA level already given up for balance that the engine still wants on
   * the book: list it as skipped if it is not listed yet. Levels given up
   * before the give-up recorded them are found this way. Spec 623.
   */
  protected async healGivenUpBalanceLevel(
    order: Order,
    spell: RefusalSpell,
  ): Promise<void> {
    if (!isBalanceGivenUpDcaLevel(order, spell)) {
      return
    }
    await this.giveUpBalanceRefusedLevel(order, {
      text: '',
      subType: refusalGivenUpSubType,
      balance: true,
      heal: true,
    }).catch((e) =>
      this.handleWarn(
        `Cannot record level ${order.origPrice} as skipped: ${(e as Error)?.message ?? e}`,
      ),
    )
  }

  /** Keep a given-up spot grid sell for the balance change that pays for it. */
  protected waitForDealCoins(order: Order, spell: RefusalSpell): boolean {
    if (
      this.futures ||
      !sellsDealCoins(order) ||
      !waitsForFunds(spell, Date.now(), order)
    ) {
      return false
    }
    ;(this.fundsWaitingLevels ??= new Map()).set(
      marketClosedLevelKey(order),
      order,
    )
    return true
  }

  /** The deal's grid sells held or given up for lack of coins, by price. */
  protected sellsShortOfCoins(order: Order): string[] {
    const held = [...(this.marketClosedOrders ?? [])]
      .filter(([key]) => this.balanceHeldLevels?.has(key))
      .map(([, o]) => o)
    const prices = [...held, ...(this.fundsWaitingLevels?.values() ?? [])]
      .filter(
        (o) =>
          sellsDealCoins(o) &&
          o.dealId === order.dealId &&
          o.symbol === order.symbol,
      )
      .map((o) => +o.origPrice || +o.price)
    return [...new Set(prices)].sort((a, b) => a - b).map((p) => `${p}`)
  }

  /**
   * Keep a refused `order` by level and schedule the retry pass, backing off
   * while the refusals continue. Returns the level's spell, or `null` when the
   * engine does not place this order type back. The caller decides whether to
   * hold it (`hold: false` only counts the refusal). Spec 248, spec 271.
   */
  protected holdRefusedForRetry(
    order: Order,
    why: string,
    hold = true,
  ): { attempt: number; firstAt: number; delay: number } | null {
    if (!this.replacesVenueCancel(order)) {
      return null
    }
    const now = Date.now()
    const key = marketClosedLevelKey(order)
    // Re-marked by `noteBalanceRefusal` when this hold is a balance one.
    this.balanceHeldLevels?.delete(key)
    const attempts = (this.marketClosedAttempts ??= new Map())
    const prev = attempts.get(key)
    const sameSpell = !!prev && now - prev.at < MARKET_CLOSED_SPELL_GAP_MS
    const attempt = sameSpell && prev ? prev.attempts + 1 : 0
    const firstAt = sameSpell && prev ? (prev.firstAt ?? prev.at) : now
    attempts.delete(key)
    attempts.set(key, { attempts: attempt, at: now, firstAt })
    if (attempts.size > 1000) {
      const oldest = attempts.keys().next().value
      if (oldest !== undefined) {
        attempts.delete(oldest)
      }
    }
    const delay = marketClosedRetryDelay(attempt)
    const dueAt = (this.marketClosedDueAt ??= new Map())
    if (!hold) {
      attempts.delete(key)
      dueAt.delete(key)
      return { attempt, firstAt, delay }
    }
    const held = (this.marketClosedOrders ??= new Map())
    held.set(key, order)
    dueAt.set(key, now + delay)
    this.handleLog(
      `Order ${order.clientOrderId} (${order.typeOrder}) refused, ${why}. Retry in ${Math.round(delay / 60000)} min`,
    )
    // The bot's one timer goes to the earliest level due, never to this
    // level's delay alone: that would send every level held longer early.
    // Spec 317.
    const next = takeDueLevels(dueAt, held.keys(), now)
    this.scheduleMarketClosedRetry(
      this.botId,
      next.due.length ? 0 : (next.nextDelay ?? delay),
    )
    return { attempt, firstAt, delay }
  }

  /**
   * Tell the user `message` once per `key` per spell, filed under `subType`
   * (default: by the key's kind). Spec 248, spec 271, spec 407.
   */
  protected noticeOncePerSpell(
    key: string,
    message: string,
    symbol: string,
    subType?: string,
  ) {
    const now = Date.now()
    const noticed = (this.marketClosedNoticedAt ??= new Map())
    const lastNotice = noticed.get(key)
    noticed.set(key, now)
    // Kept in Redis too, so a worker restart or bot reload during the spell
    // does not tell the user again. Memory is set first, synchronously: the
    // burst of refusals for one pair after a reload waits on one lookup.
    const stored = this.noticeSpells
      ? this.noticeSpells.touch(this.botId, key)
      : Promise.resolve(false)
    if (lastNotice && now - lastNotice < MARKET_CLOSED_SPELL_GAP_MS) {
      return
    }
    stored
      .then((alreadyNoticed) =>
        alreadyNoticed && !lastNotice
          ? undefined
          : this.postUserNotice(
              message,
              symbol,
              MessageTypeEnum.warning,
              'Bot warning',
              subType ??
                (key.startsWith('balance|')
                  ? 'Not enough balance'
                  : marketClosed),
            ),
      )
      .catch(() => undefined)
  }

  /**
   * The venue refused `order` because its market is closed. Keep it and place
   * it again later, through the same engine hook that places back a venue
   * cancel (spec 247), backing off while the market stays closed. The user is
   * told once per pair per closed spell. Spec 248.
   */
  protected noteMarketClosedRefusal(order: Order, reason?: string): boolean {
    if (
      !this.holdRefusedForRetry(order, `${order.symbol} market is closed`)
    ) {
      return false
    }
    if (reason) {
      ;(this.marketClosedPairs ??= new Map()).set(order.symbol, {
        at: Date.now(),
        reason,
      })
    }
    this.noticeOncePerSpell(
      order.symbol,
      marketClosedNotice(order.symbol),
      order.symbol,
    )
    return true
  }

  /**
   * The venue refused `order` because its market for the pair takes post-only
   * orders only for now. Keep it and place it again later on the closed-market
   * back-off, like a closed market; the user is told once per pair per spell.
   * Spec 407.
   */
  protected notePostOnlyRefusal(order: Order): boolean {
    if (
      !this.holdRefusedForRetry(
        order,
        `${order.symbol} market accepts post-only orders only`,
      )
    ) {
      return false
    }
    this.noticeOncePerSpell(
      `postOnly|${order.symbol}`,
      postOnlyRefusalNotice(order.symbol),
      order.symbol,
      orderProcessing,
    )
    return true
  }

  /**
   * The venue refused a reduce-only combo grid level because the position has
   * no reduce-only room left (other orders on it already use the room). The
   * position is not flat, so the level is kept and placed again on the
   * closed-market back-off once room comes back; the user is told once per
   * pair per spell. Spec 450.
   */
  protected noteReduceOnlyRoomRefusal(order: Order): boolean {
    if (
      !this.holdRefusedForRetry(
        order,
        `no reduce-only room left on the ${order.symbol} position`,
      )
    ) {
      return false
    }
    this.noticeOncePerSpell(
      `reduceOnly|${order.symbol}`,
      reduceOnlyRoomRefusalNotice(order.symbol),
      order.symbol,
      futuresPosition,
    )
    return true
  }

  /**
   * The venue (or the local not-enough-balance cooldown standing in for it)
   * refused a DCA / Combo DCA order for insufficient balance. Keep it by
   * level and place it again on the closed-market back-off (5 min doubling to
   * 60 min), as a limit at the level's own price ({@link
   * MainBot#replaceVenueCanceled}). After {@link BALANCE_REFUSAL_GIVE_UP_MS}
   * of refusals the bot stops and hands the level to
   * {@link MainBot#giveUpBalanceRefusedLevel}. Spec 271.
   *
   * A combo grid order is held the same way but never given up: nothing else
   * places the level again, and spec 246 §4.6 keeps the bot in `error` until
   * it is on the book, so without the retry the bot stayed red after the
   * user added funds. The combo engine drops it once the minigrid no longer
   * holds the level. Spec 396.
   *
   * `creditsGrid`: a grid bot's level on a credits account, held like a combo
   * grid order ({@link MainBot#holdCreditsGridLevel}). Spec 513.
   */
  protected noteBalanceRefusal(order: Order, creditsGrid = false) {
    if (!creditsGrid && !isBalanceRetriedOrder(order)) {
      return
    }
    const isGrid = creditsGrid || order.typeOrder === TypeOrderEnum.dealGrid
    const key = marketClosedLevelKey(order)
    const prev = this.marketClosedAttempts?.get(key)
    const now = Date.now()
    const expired =
      !isGrid &&
      !!prev &&
      now - prev.at < MARKET_CLOSED_SPELL_GAP_MS &&
      balanceRefusalExpired(prev.firstAt ?? prev.at, now)
    const spell = this.holdRefusedForRetry(
      order,
      `not enough balance for ${order.symbol}`,
      !expired,
    )
    if (!spell) {
      return
    }
    if (expired) {
      this.marketClosedOrders?.delete(key)
      this.marketClosedDueAt?.delete(key)
      this.handleLog(
        `Order ${order.clientOrderId} (${order.typeOrder}) refused for balance since ${new Date(spell.firstAt).toISOString()}, giving up on level ${order.ladderLevel ?? order.origPrice}`,
      )
      this.markDealOrderBlocked(order, null).catch(() => undefined)
      this.giveUpBalanceRefusedLevel(order).catch((e) =>
        this.handleWarn(
          `Cannot record level ${order.origPrice} as skipped: ${(e as Error)?.message ?? e}`,
        ),
      )
      return
    }
    ;(this.balanceHeldLevels ??= new Set()).add(key)
    if (spell.attempt === 0) {
      this.noticeOncePerSpell(
        `balance|${order.symbol}`,
        isGrid
          ? gridBalanceRefusalNotice(order.symbol)
          : balanceRefusalNotice(order.symbol),
        order.symbol,
      )
    }
  }

  /**
   * Hold an opening level of a USDⓈ-M grid bot refused for balance on a
   * Binance credits account. Nothing else places it again until a fill or a
   * restart rebuilds the ladder, so the grid ran with one side missing after
   * the margin came back. Reduce-only closes spend no margin and COIN-M is
   * margined in its coin: neither is held. Spec 513.
   */
  protected async holdCreditsGridLevel(order: Order): Promise<void> {
    if (
      order.typeOrder === TypeOrderEnum.regular &&
      order.type !== 'MARKET' &&
      !order.reduceOnly &&
      this.futures &&
      !this.coinm &&
      (await this.isBNFCR())
    ) {
      this.noteBalanceRefusal(order, true)
    }
  }

  /**
   * Put off the due grid levels held by {@link MainBot#holdCreditsGridLevel}
   * that the venue's own margin figure cannot pay for, instead of sending them
   * into a certain refusal. Without a figure, or once the bot no longer wants
   * them, they take the normal pass. Spec 513.
   */
  private async deferShortCreditsLevels(now: number): Promise<void> {
    const { due } = takeDueLevels(
      this.marketClosedDueAt,
      this.marketClosedOrders?.keys() ?? [],
      now,
    )
    for (const key of due) {
      const order = this.marketClosedOrders?.get(key)
      if (
        order?.typeOrder !== TypeOrderEnum.regular ||
        !this.balanceHeldLevels?.has(key) ||
        !(this.data?.status === BotStatusEnum.error || this.mayPlaceBack(order))
      ) {
        continue
      }
      const margin = await this.spendableForNotEnoughBalance(
        order.quoteAsset,
        Infinity,
      )
      if (
        margin < this.requiredForOrder(order) &&
        this.marketClosedOrders?.get(key) === order
      ) {
        ;(this.marketClosedDueAt ??= new Map()).set(
          key,
          now +
            marketClosedRetryDelay(
              this.marketClosedAttempts?.get(key)?.attempts ?? 0,
            ),
        )
      }
    }
  }

  /**
   * The bot stopped retrying a DCA order refused for balance (spec 271).
   * The DCA engine records the level as skipped; this default only tells the
   * user, and the level is left to the engine's next ladder rebuild.
   */
  protected async giveUpBalanceRefusedLevel(
    order: Order,
    why?: LevelGiveUpReason,
  ): Promise<void> {
    if (why?.heal) {
      return
    }
    if (why) {
      await this.postUserNotice(
        why.text,
        order.symbol,
        MessageTypeEnum.warning,
        'Deal',
        why.subType,
      )
      return
    }
    await this.postUserNotice(
      balanceRefusalGaveUpNotice({
        symbol: order.symbol,
        price: order.origPrice || order.price,
        level: order.ladderLevel,
        recorded: false,
      }),
      order.symbol,
      MessageTypeEnum.warning,
      'Bot warning',
      'Not enough balance',
    )
  }

  /**
   * Before a balance refusal is counted: if this bot holds no spell for the
   * level in memory (a restart or reload since the last refusal), take the
   * stored one, so the back-off and the 24 h give-up carry on. Spec 317.
   */
  protected async resumeBalanceRefusalSpell(order: Order): Promise<void> {
    const key = balanceRefusalLevelKey(order)
    if (!key || this.marketClosedAttempts?.has(key)) {
      return
    }
    const stored = await BalanceRefusalSpells.get(this.botId, key)
    if (stored && !this.marketClosedAttempts?.has(key)) {
      ;(this.marketClosedAttempts ??= new Map()).set(key, stored)
    }
  }

  /**
   * After a balance refusal is counted: store the level's spell, or drop the
   * stored one once the bot gave the level up. Spec 317.
   */
  protected async persistBalanceRefusalSpell(order: Order): Promise<void> {
    const key = balanceRefusalLevelKey(order)
    if (!key) {
      return
    }
    const spell = this.marketClosedAttempts?.get(key)
    if (spell) {
      await BalanceRefusalSpells.set(this.botId, key, spell)
    } else {
      await BalanceRefusalSpells.del(this.botId, key)
    }
  }

  /**
   * One retry pass per bot, armed to the earliest held level's due time
   * (spec 317); the latest call sets the wait. Spec 248.
   */
  @RunWithDelay(
    (botId: string) => `retryMarketClosed-${botId}`,
    (_botId: string, delay: number) => delay,
  )
  scheduleMarketClosedRetry(_botId: string, _delay: number) {
    this.flushMarketClosed().catch((e) =>
      this.handleWarn(
        `Cannot retry orders refused on a closed market: ${(e as Error)?.message ?? e}`,
      ),
    )
  }

  /**
   * Place every held order whose own back-off has run out again (spec 248,
   * spec 271); the rest stay held and the timer is re-armed to the earliest
   * of them. Spec 317.
   */
  protected async flushMarketClosed(now = Date.now()): Promise<void> {
    const creditsLevelHeld = [...(this.marketClosedOrders ?? [])].some(
      ([key, order]) =>
        order.typeOrder === TypeOrderEnum.regular &&
        this.balanceHeldLevels?.has(key),
    )
    if (creditsLevelHeld) {
      await this.deferShortCreditsLevels(now)
    }
    const held = this.marketClosedOrders
    if (!held?.size) {
      return
    }
    const { due, nextDelay } = takeDueLevels(
      this.marketClosedDueAt,
      held.keys(),
      now,
    )
    const queued: Order[] = []
    for (const k of due) {
      const o = held.get(k)
      held.delete(k)
      this.marketClosedDueAt?.delete(k)
      if (o) {
        queued.push(o)
      }
    }
    if (nextDelay !== null) {
      this.scheduleMarketClosedRetry(this.botId, nextDelay)
    }
    if (!queued.length || !this.data) {
      return
    }
    // `error` is soft: the refusal being retried is what raised it, and the
    // placement pass clears it once the venue accepts (spec 271).
    const wanted = queued.filter(
      (o) => this.data?.status === BotStatusEnum.error || this.mayPlaceBack(o),
    )
    if (!wanted.length || !this.shouldProceed()) {
      return
    }
    this.settledIds = new Set()
    const placed = await this.replaceVenueCanceledBatch(this.botId, wanted)
    // A level the engine now holds back on purpose is not refused any more.
    const settled = wanted.filter((o) =>
      this.settledIds?.has(o.clientOrderId),
    ).length
    this.settledIds = undefined
    this.handleLog(
      `Sent ${placed}/${wanted.length} order(s) again after a closed-market, post-only or balance refusal${settled ? `, ${settled} held back on purpose` : ''}`,
    )
    // The refusals that raised `error` are over once every held order is back
    // on the venue. This path is not a deal placement pass, so nothing else
    // would turn the badge back until some later, unrelated pass (spec 418).
    // `restoreFromRangeOrError` still keeps it while a deal shows a blocked
    // order.
    if (
      placed + settled === wanted.length &&
      !this.marketClosedOrders?.size &&
      this.data?.status === BotStatusEnum.error
    ) {
      await this.restoreFromErrorUnlessAuthDead()
    }
  }

  /**
   * Orders refused for sitting too far ahead of the price, by level, with the
   * band the venue named. Spec 250.
   */
  protected outOfBandOrders?: Map<
    string,
    { order: Order; band: number; since: number }
  >
  protected outOfBandFlushing = false

  /**
   * The venue refused `order` because it is more than its band away from the
   * price, and the price has not reached it. Keep it by level and place it
   * again once a price tick brings it inside the band
   * ({@link MainBot#checkOutOfBandOrders}). Spec 250.
   */
  protected async noteOutOfBandRefusal(order: Order, reason: string) {
    if (!this.holdsOutOfBand(order)) {
      return
    }
    let band = bandFractionFromReason(reason)
    let pairBand: number | null = band
    let side: string | undefined
    let market: number | undefined
    if (!band && isPriceBandRefusal(reason, false)) {
      // Binance's `Filter failure: PERCENT_PRICE_BY_SIDE` names no limit, and
      // its band differs by side: take it from the pair's filter, else a
      // default, capped by the distance just refused.
      market = await this.getLatestPrice(order.symbol)
      const ed = await this.getExchangeInfo(order.symbol).catch(() => null)
      const price = Number(order.origPrice) || Number(order.price)
      const found = bandForUnnamedRefusal({
        side: order.side,
        price,
        market,
        priceMultiplier: ed?.priceMultiplier,
      })
      if (!found) {
        return
      }
      if (!found.fromFilter) {
        this.handleWarn(
          `Order ${order.clientOrderId} refused on the price band (${reason}) and ${order.symbol} has no price band filter in its exchange info: holding it with a ${Math.round(found.band * 100)}% band`,
        )
      }
      band = found.band
      side = order.side
      // The pair's band to remember is its own filter's, never the default
      // guess nor this one refusal's distance: either would hold, for the
      // key's whole TTL, orders on the pair that the venue takes.
      pairBand = found.pairBand
    }
    if (!band) {
      return
    }
    // Remember the venue's band for the pair, so the next attempt at any
    // order outside it (a reload rebuilding the grid) is held here instead of
    // being refused again.
    if (this.data?.exchange && pairBand) {
      VenuePriceBand.record(
        this.data.exchange,
        order.symbol,
        pairBand,
        side,
      ).catch(() => undefined)
    }
    market ??= await this.getLatestPrice(order.symbol)
    this.holdOutOfBand(order, band, market)
  }

  /**
   * DCA orders held instead of being moved to the market (spec 294), by
   * level: `beyondLadder` while the market is past the deal's whole DCA
   * ladder, `notional` after the re-priced order was refused as below the
   * venue's minimum value, until the market is no longer through the level.
   */
  protected pastLadderHeld?: Map<
    string,
    { kind: 'beyondLadder' | 'notional'; since: number }
  >

  /**
   * The DCA ladder of `order`'s deal: its start price and its deepest DCA
   * level on the order's side. Engines with deals override it; `undefined`
   * means unknown, and nothing is held past it.
   */
  protected dealLadder(
    _order: Order,
  ): { start: number; end: number } | undefined {
    return undefined
  }

  /** Is the market past `order`'s deal ladder (spec 294 §1.4)? */
  protected isBeyondDealLadder(order: Order, market: number): boolean {
    if (order.typeOrder !== TypeOrderEnum.dealRegular) {
      return false
    }
    const ladder = this.dealLadder(order)
    return (
      !!ladder &&
      isMarketBeyondLadder(market, ladder.start, ladder.end, order.side === 'BUY')
    )
  }

  /**
   * Is `order` an entry of a combo minigrid the market has left more than one
   * grid step behind? Overridden by the combo engine; the base has no
   * minigrids, so nothing is outside one.
   */
  protected isBeyondGridRange(_order: Order, _market: number): boolean {
    return false
  }

  /** Should a level held past the ladder still be held at `market`? */
  protected stillHeldPastLadder(
    order: Order,
    kind: 'beyondLadder' | 'notional',
    market: number,
  ): boolean {
    if (this.isBeyondDealLadder(order, market)) {
      return true
    }
    if (kind === 'beyondLadder') {
      return false
    }
    // Held after a below-minimum refusal at the market: until the level's own
    // price is a resting limit again.
    const level = Number(order.origPrice) || Number(order.price)
    return order.side === 'BUY' ? market < level : market > level
  }

  /**
   * Does the bot still manage `order`, so a notice about it reaches a user
   * who can act on it? A running bot (open, range, or the soft error status),
   * and a bot stopped with "leave" (closed) for an order of a deal it keeps
   * running. Spec 435.
   */
  protected managesOrder(order: Order): boolean {
    const status = this.data?.status
    return (
      status === BotStatusEnum.open ||
      status === BotStatusEnum.range ||
      status === BotStatusEnum.error ||
      (status === BotStatusEnum.closed && !!order.dealId)
    )
  }

  /**
   * Hold a DCA order by level instead of moving it to the market, and tell
   * the user once per level, as a warning (spec 294).
   */
  protected async holdPastLadder(
    order: Order,
    kind: 'beyondLadder' | 'notional',
    market: number,
  ) {
    const held = (this.pastLadderHeld ??= new Map())
    const key = marketClosedLevelKey(order)
    const price = Number(order.origPrice) || Number(order.price)
    const deepest = this.dealLadder(order)?.end
    const prev = held.get(key)
    if (!prev) {
      this.handleLog(
        kind === 'beyondLadder'
          ? `Order ${order.clientOrderId} ${order.side} ${price}: ${order.symbol} at ${market} is past deal ${order.dealId}'s deepest DCA level ${deepest}. Not moved to the market; held until the price is back within the ladder`
          : `Order ${order.clientOrderId} ${order.side} ${price}: moved to the market ${market} it is below the exchange minimum value. Held until the price is back at the level`,
      )
    }
    held.delete(key)
    held.set(key, { kind, since: prev?.since ?? Date.now() })
    if (held.size > 1000) {
      const oldest = held.keys().next().value
      if (oldest !== undefined) {
        held.delete(oldest)
      }
    }
    if (
      !this.managesOrder(order) ||
      !(await OutOfBandNotice.claim(this.botId, `${key}|pastLadder`))
    ) {
      return
    }
    const side = order.side === 'BUY' ? 'buy' : 'sell'
    const message =
      kind === 'beyondLadder'
        ? `DCA order ${side} at ${price} is waiting for the price: the ${order.symbol} price ${market} is past the deal's deepest DCA level${deepest ? ` ${deepest}` : ''}, so the order is not moved to the price. It will be placed when the price is back within the deal's DCA range`
        : `DCA order ${side} at ${price} is waiting for the price: moved to the ${order.symbol} price ${market} it would be below the exchange's minimum order value. It will be placed at its own price when the price is back at it`
    await this.processError(
      this.botId,
      orderWaitingForPrice,
      false,
      false,
      true,
      message,
      Date.now(),
      message,
      false,
      order.symbol,
    )
  }

  /**
   * Which refused orders are held out of the price band and placed once the
   * price comes near: those the engine places back after a venue cancel, and
   * a deal's take profit where the engine opts it in.
   */
  protected holdsOutOfBand(order: Order): boolean {
    return (
      this.replacesVenueCancel(order) || this.holdsTakeProfitOutOfBand(order)
    )
  }

  /** Engines with deals hold a refused take profit (DCA and Combo). */
  protected holdsTakeProfitOutOfBand(_order: Order): boolean {
    return false
  }

  /**
   * Tell the user once that `order` waits for the price: once per level, and
   * for a take profit once per deal, across reloads. A warning, never a bot
   * error, and nothing for a bot that no longer manages the order.
   */
  protected async noticeHeldOutOfBand(
    order: Order,
    band: number,
    market: number,
  ) {
    if (!this.data || !this.managesOrder(order)) {
      return
    }
    const takeProfit = order.typeOrder === TypeOrderEnum.dealTP
    const key = takeProfit
      ? `${order.dealId ?? ''}|${TypeOrderEnum.dealTP}`
      : marketClosedLevelKey(order)
    if (!(await OutOfBandNotice.claim(this.botId, key))) {
      return
    }
    // A learned band holds the order without asking the venue, so nothing else
    // here would show that the pair no longer trades. Spec 498.
    if (await this.exchangeStoppedTrading(order.symbol)) {
      await this.noticeTradingStopped(order.symbol, !!order.dealId)
      return
    }
    const price = Number(order.origPrice) || Number(order.price)
    const side = order.side === 'BUY' ? 'buy' : 'sell'
    const away = `more than ${Math.round(band * 100)}% from the ${order.symbol} price ${market}, which ${this.data.exchange} refuses`
    const message = takeProfit
      ? `Deal ${order.dealId} has no take profit on the exchange: its take profit, a ${side} at ${price}, is ${away}. It will be placed when the price is within range`
      : `${order.typeOrder === TypeOrderEnum.dealRegular ? 'DCA order' : 'Grid order'} ${side} at ${price} is waiting for the price: it is ${away}. It will be placed when the price is within range`
    if (takeProfit) {
      // One row per deal. `processError` coalesces by bot and subType, so a
      // second deal's notice only raised the first one's count and kept its
      // deal and pair. The claim above already makes this once per deal.
      await this.postUserNotice(
        message,
        order.symbol,
        MessageTypeEnum.warning,
        'Bot warning',
        positionLeftOpen,
      )
      return
    }
    await this.processError(
      this.botId,
      orderWaitingForPrice,
      false,
      false,
      true,
      message,
      Date.now(),
      message,
      false,
      order.symbol,
    )
  }

  /**
   * Does the exchange itself say that it stopped trading `symbol`? Not knowing
   * is a no, and a pair missing from a list or from our rows is not knowing.
   * Spec 498.
   */
  protected exchangeStoppedTrading(symbol: string): Promise<boolean> {
    return StoppedPairs.getInstance().has(
      removePaperFormExchangeName(this.data?.exchange ?? ExchangeEnum.binance),
      symbol,
      this.exchange?.bybitHost,
    )
  }

  /** Pairs whose trading-stopped notice is being written right now. */
  protected tradingStoppedNoticing?: Set<string>

  /**
   * Tell the user once per pair that the exchange stopped trading it.
   * `openDeal`: the bot has a deal there. Changes nothing else. Spec 498.
   */
  protected async noticeTradingStopped(symbol: string, openDeal: boolean) {
    if (this.ignoreErrors || !this.shouldProceed()) {
      return
    }
    // Several held orders of one pair arrive together; the claim is not atomic.
    const noticing = (this.tradingStoppedNoticing ??= new Set())
    if (noticing.has(symbol)) {
      return
    }
    noticing.add(symbol)
    try {
      if (
        !(await OutOfBandNotice.claim(this.botId, `tradingStopped|${symbol}`))
      ) {
        return
      }
      const spotDeal = openDeal && !this.futures
      await this.postUserNotice(
        tradingStoppedMessage(symbol, openDeal, this.futures),
        symbol,
        MessageTypeEnum.warning,
        'Bot warning',
        spotDeal ? positionLeftOpen : undefined,
      )
    } finally {
      noticing.delete(symbol)
    }
  }

  /**
   * Keep `order` by level until a tick brings it within `band` of the price.
   * Returns whether it was held (it must be ahead of the market).
   */
  protected holdOutOfBand(order: Order, band: number, market: number): boolean {
    const price = Number(order.origPrice) || Number(order.price)
    if (!isAheadOfMarket(order.side, price, market)) {
      return false
    }
    const held = (this.outOfBandOrders ??= new Map())
    const key = marketClosedLevelKey(order)
    const prev = held.get(key)
    if (!prev) {
      this.handleLog(
        `Order ${order.clientOrderId} (${order.typeOrder}) ${order.side} ${price} is more than ${Math.round(band * 100)}% from ${order.symbol} at ${market}, which the exchange refuses. It will be placed when the price is within range`,
      )
    }
    held.delete(key)
    if (!prev && order.typeOrder === TypeOrderEnum.dealTP) {
      // Held by price, so a re-planned take profit (add funds, a settings
      // edit) is held under a new key. The deal's earlier take profit for the
      // same target is gone: drop it, or the chart shows both.
      const target = order.tpSlTarget ?? ''
      for (const [k, h] of held) {
        if (
          h.order.dealId === order.dealId &&
          h.order.typeOrder === TypeOrderEnum.dealTP &&
          (h.order.tpSlTarget ?? '') === target
        ) {
          held.delete(k)
        }
      }
    }
    held.set(key, { order, band, since: prev?.since ?? Date.now() })
    if (held.size > 1000) {
      const oldest = held.keys().next().value
      if (oldest !== undefined) {
        held.delete(oldest)
      }
    }
    if (!prev) {
      this.markHeldOutOfBandDirty(order.dealId)
      this.noticeHeldOutOfBand(order, band, market).catch(() => undefined)
    } else if (Number(prev.order.origQty) !== Number(order.origQty)) {
      // Same level, re-planned for a different size (a reload after the
      // position changed): the published copy must carry the new quantity.
      this.handleLog(
        `Order ${order.clientOrderId} (${order.typeOrder}) ${order.side} ${price}, held out of the price band, re-sized ${prev.order.origQty} -> ${order.origQty}`,
      )
      this.markHeldOutOfBandDirty(order.dealId)
    }
    return true
  }

  /**
   * A take profit the venue took: any take profit still held for that deal is
   * stale (an earlier price of it), and the chart must stop showing it.
   */
  protected dropHeldTakeProfits(order: Order) {
    if (
      order.typeOrder !== TypeOrderEnum.dealTP ||
      !this.holdsTakeProfitOutOfBand(order)
    ) {
      return
    }
    for (const [key, h] of this.outOfBandOrders ?? []) {
      if (
        h.order.dealId === order.dealId &&
        h.order.typeOrder === TypeOrderEnum.dealTP
      ) {
        this.outOfBandOrders?.delete(key)
      }
    }
    // Always republish, even with nothing held in memory: the hold map is not
    // reloaded on a restart, so the deal's stored copy can still carry a take
    // profit held before it. The publish writes only when the copy differs.
    this.markHeldOutOfBandDirty(order.dealId)
  }

  protected markHeldOutOfBandDirty(dealId?: string | null) {
    if (!dealId) {
      return
    }
    ;(this.heldOutOfBandDirty ??= new Set()).add(dealId)
    this.scheduleHeldOutOfBandPublish(this.botId)
  }

  /** The orders held out of the price band for one deal, for the chart. */
  protected heldOutOfBandForDeal(dealId: string): HeldOutOfBandOrder[] {
    const out: HeldOutOfBandOrder[] = []
    for (const { order, band, since } of this.outOfBandOrders?.values() ?? []) {
      if (order.dealId !== dealId) {
        continue
      }
      out.push({
        side: order.side,
        price: Number(order.origPrice) || Number(order.price),
        qty: Number(order.origQty),
        typeOrder: order.typeOrder,
        minigridId: order.minigridId ?? null,
        dcaLevel: order.dcaLevel ?? null,
        band,
        since,
      })
    }
    return out.sort((a, b) => b.price - a.price)
  }

  /** Deals whose held set changed since the last publish. */
  protected heldOutOfBandDirty?: Set<string>

  /** One publish per burst of holds/releases (a grid rebuild holds many). */
  @RunWithDelay(
    (botId: string) => `publishHeldOutOfBand-${botId}`,
    2000,
  )
  scheduleHeldOutOfBandPublish(_botId: string) {
    this.flushHeldOutOfBandPublish()
  }

  protected flushHeldOutOfBandPublish() {
    const dirty = [...(this.heldOutOfBandDirty ?? [])]
    this.heldOutOfBandDirty?.clear()
    for (const dealId of dirty) {
      try {
        this.publishHeldOutOfBand(dealId, this.heldOutOfBandForDeal(dealId))
      } catch (e) {
        this.handleWarn(
          `Cannot publish held orders of deal ${dealId}: ${(e as Error)?.message ?? e}`,
        )
      }
    }
  }

  /**
   * Store a deal's held orders where the dashboard reads them
   * (`deal.heldOrders`). Engines with deals override it.
   */
  protected publishHeldOutOfBand(
    _dealId: string,
    _held: HeldOutOfBandOrder[],
  ): void {}

  /**
   * On a price for `symbol`, place every held order the price has come within
   * range of. Spec 250.
   */
  protected checkOutOfBandOrders(symbol: string, price: number) {
    const held = this.outOfBandOrders
    if (!held?.size || this.outOfBandFlushing || !(price > 0)) {
      return
    }
    const due: Order[] = []
    for (const [key, { order, band }] of held) {
      if (order.symbol !== symbol) {
        continue
      }
      const at = Number(order.origPrice) || Number(order.price)
      if (isWithinBand(at, price, band)) {
        held.delete(key)
        due.push(order)
        this.markHeldOutOfBandDirty(order.dealId)
      }
    }
    if (!due.length) {
      return
    }
    this.outOfBandFlushing = true
    this.flushOutOfBand(due, symbol, price)
      .catch((e) =>
        this.handleWarn(
          `Cannot place orders held out of the price band: ${(e as Error)?.message ?? e}`,
        ),
      )
      .finally(() => {
        this.outOfBandFlushing = false
      })
  }

  protected async flushOutOfBand(
    due: Order[],
    symbol: string,
    price: number,
  ): Promise<void> {
    const wanted = due.filter((o) => this.mayPlaceBack(o))
    if (!wanted.length || !this.data || !this.shouldProceed()) {
      return
    }
    const placed = await this.replaceVenueCanceledBatch(this.botId, wanted)
    this.handleLog(
      `${symbol} at ${price}: sent ${placed}/${wanted.length} order(s) held out of the price band`,
    )
  }

  /** Record that the venue refused `clientOrderId` and it was written off. Spec 221. */
  protected noteWrittenOffClientOrderId(clientOrderId: string | undefined) {
    if (!clientOrderId) {
      return
    }
    // `??=`: a bot built off the prototype has no field initialisers.
    const ids = (this.writtenOffClientOrderIds ??= new Set())
    ids.delete(clientOrderId)
    ids.add(clientOrderId)
    if (ids.size > writtenOffIdsCap) {
      const oldest = ids.values().next().value
      if (oldest !== undefined) {
        ids.delete(oldest)
      }
    }
  }

  /** Did this bot write `clientOrderId` off after a venue refusal? Spec 221. */
  isWrittenOffClientOrderId(clientOrderId: string | undefined) {
    return !!clientOrderId && !!this.writtenOffClientOrderIds?.has(clientOrderId)
  }

  /** Record that `clientOrderId` ended CANCELED or EXPIRED unfilled. Spec 383. */
  protected noteSpentClientOrderId(clientOrderId: string | undefined) {
    if (!clientOrderId) {
      return
    }
    // `??=`: a bot built off the prototype has no field initialisers.
    const ids = (this.spentClientOrderIds ??= new Set())
    ids.delete(clientOrderId)
    ids.add(clientOrderId)
    if (ids.size > writtenOffIdsCap) {
      const oldest = ids.values().next().value
      if (oldest !== undefined) {
        ids.delete(oldest)
      }
    }
  }

  /**
   * Record that the venue confirmed the cancel of `orderId` at `at`. Only for a
   * confirmed cancel, never for one that failed or left the order open.
   * Spec `090` §6.2.
   */
  protected noteConfirmedCancel(
    orderId: string | number | undefined,
    at: number,
  ) {
    const id = `${orderId ?? ''}`
    if (!id || id === noExchangeOrderId) {
      return
    }
    // `??=`: a bot built off the prototype has no field initialisers.
    const cancels = (this.confirmedCancels ??= new Map())
    cancels.delete(id)
    cancels.set(id, at)
    if (cancels.size > writtenOffIdsCap) {
      const oldest = cancels.keys().next().value
      if (oldest !== undefined) {
        cancels.delete(oldest)
      }
    }
  }

  /** Did this bot store `clientOrderId` as CANCELED/EXPIRED unfilled? Spec 383. */
  isSpentClientOrderId(clientOrderId: string | undefined) {
    return !!clientOrderId && !!this.spentClientOrderIds?.has(clientOrderId)
  }

  /**
   * Drop whatever {@link MainBot#primeCancelBatch} left behind.
   *
   * Every priming caller does this in a `finally`, including the ones that
   * `return` from the middle of their loop. An entry that outlived its loop
   * would be consumed by an unrelated later cancel and report, as this venue's
   * answer, something the venue said about a different moment.
   */
  protected clearCancelBatch() {
    this.cancelBatch = null
  }

  /**
   * `opts` exists for the restart probes in `checkOrders`, which read the
   * redis order cache first and, for grid, ask by the bot's pair rather than
   * the order's symbol. Both are passed through unchanged, so moving those
   * loops onto this retry changed nothing about WHAT they ask — only that a
   * transient miss is re-asked instead of being read as the venue's answer.
   */
  protected async getOrderForReconcile(
    o: Order,
    opts: {
      fromCache?: boolean
      symbol?: string
      onAttempts?: (spent: number) => void
      /**
       * A bulk pass (restart probe, reconnect sweep): share the account's
       * lookup budget with every other bot on it. See `reconcilePacing.ts`.
       */
      pace?: boolean
    } = {},
  ) {
    const symbol = opts.symbol ?? o.symbol
    const fromCache = opts.fromCache ?? false
    // No exchange bound: retrying cannot fix that, and sleeping through it once
    // per order turns a dead bot into a slow one.
    if (!this.exchange || !this.data) {
      // Still exactly one lookup — reported so a caller counting attempts sees
      // this branch as the single attempt it is, not as zero.
      opts.onAttempts?.(1)
      return await this.getOrder(o.clientOrderId, symbol, fromCache)
    }
    // Inside the restart probe the wait may use what is left of the probe's
    // budget and no more, so pacing never delays a bot's start beyond what the
    // probe already allows; a sweep runs in the background and may wait longer.
    const paceUntil = opts.pace
      ? this.restartProbeStartedAt
        ? this.restartProbeStartedAt + restartProbeBudgetMs
        : Date.now() + reconcileSweepPaceMaxWaitMs
      : undefined
    let res = await reconcileLookup(
      () => this.getOrder(o.clientOrderId, symbol, fromCache, paceUntil),
      {
        attempts: reconcileLookupAttempts,
        backoffMs: reconcileLookupBackoffMs,
        rateLimitBackoffMs: reconcileRateLimitBackoffMs,
        sleep: utils.sleep,
        onAttempts: opts.onAttempts,
      },
    )
    if (
      this.hyperliquid &&
      res?.status === StatusEnum.notok &&
      res.reason === hyperliquidUnknownOid
    ) {
      res = await this.confirmUnknownOid(o, symbol, res, paceUntil)
    }
    // Counted with the probe's other skipped orders, in its one summary line.
    if (isReconcileDeferred(res) && this.restartProbeStartedAt) {
      this.restartProbeSkipped += 1
    }
    return res
  }

  /**
   * Hyperliquid answered `unknownOid`, which it also does for old orders that
   * still rest: settle it from the account's open orders. An order found there
   * is answered through {@link MainBot.getOrder}, so it gets the conversions
   * every looked-up order gets. Spec 528.
   */
  private async confirmUnknownOid(
    o: Order,
    symbol: string,
    answer: Awaited<ReturnType<MainBot<T>['getOrder']>>,
    paceUntil?: number,
  ): Promise<Awaited<ReturnType<MainBot<T>['getOrder']>>> {
    const bad = (reason: string) =>
      this.exchange!.returnBad()(new Error(reason))
    const read = await this.readOpenOrdersForReconcile(paceUntil)
    if (!read) return bad(reconcileDeferredReason)
    // A reused read is older than this question: the order may have filled or
    // been cancelled since, and the list would bring it back as open.
    if (paceUntil) {
      const held = this.getOrderFromMap(o.clientOrderId)
      if (!held || (held.updateTime ?? 0) > read.readAt) {
        return bad(hyperliquidInconclusive('it changed during the check'))
      }
    }
    const verdict = judgeUnknownOid(o, symbol, read)
    if (verdict.kind === 'keep') return answer
    if (verdict.kind === 'absent') return bad(hyperliquidConfirmedAbsent)
    if (verdict.kind === 'unknown') {
      return bad(hyperliquidInconclusive(verdict.why))
    }
    this.reconcileBatch ??= new Map()
    this.reconcileBatch.set(o.clientOrderId, {
      ...verdict.order,
      clientOrderId: o.clientOrderId,
    })
    return await this.getOrder(o.clientOrderId, symbol, false)
  }

  /**
   * The account's open orders, every pair: Hyperliquid charges the same for one
   * pair as for all. A bulk pass (`paceUntil`) reuses one read, failed or not,
   * for a few seconds; a single question always reads. `null` when the
   * account's lookup budget is spent. Spec 528 §1.1.6.
   */
  private async readOpenOrdersForReconcile(
    paceUntil?: number,
  ): Promise<OpenOrdersRead | null> {
    if (paceUntil) {
      const last = this.openOrdersRead
      if (last && Date.now() - last.readAt < openOrdersReadReuseMs) {
        return await last.read
      }
      if (!(await this.paceReconcileLookup(paceUntil))) return null
    }
    const readAt = Date.now()
    const request = async (): Promise<OpenOrdersRead> => {
      try {
        const res = await this.exchange!.getAllOpenOrders(undefined, true)
        return {
          orders:
            res?.status === StatusEnum.ok && Array.isArray(res.data)
              ? res.data
              : null,
          // Set by the connector when it could not read every builder dex.
          incomplete: !!(res as { incomplete?: boolean })?.incomplete,
          readAt,
        }
      } catch {
        return { orders: null, incomplete: false, readAt }
      }
    }
    const read = request()
    if (paceUntil) this.openOrdersRead = { readAt, read }
    return await read
  }

  /**
   * Hold one reconcile lookup to this bot's exchange account budget — shared
   * with every other bot on the account, in every thread and bot service. See
   * `reconcilePacing.ts`. Logged when it actually waited.
   */
  protected async paceReconcileLookup(until: number): Promise<boolean> {
    const account = this.data?.exchangeUUID
    if (!account) return true
    // Paper accounts have no venue budget to protect, and one paper account
    // routinely carries a user's whole fleet.
    if (this.data?.paperContext && !reconcilePacePaper) return true
    const redis = this.redisDb
    const { waitedMs, admitted } = await paceAccountLookup(`${account}`, {
      incr: async (key) =>
        redis && redis.isReady ? await redis.incr(key) : undefined,
      expire: async (key, sec) =>
        redis && redis.isReady ? await redis.expire(key, sec) : undefined,
      sleep: utils.sleep,
      maxWaitMs: Math.max(0, until - Date.now()),
    })
    if (waitedMs >= 1000) {
      this.handleDebug(`Reconcile lookup paced ${waitedMs}ms for its account`)
    }
    return admitted
  }

  /**
   * Drop quarantine for every order this bot holds. Called on a user-initiated
   * start — the manual escape hatch, so a user who believes their orders are
   * real can always force a fresh look without an operator.
   */
  protected async clearAllOrderQuarantine(why: string) {
    if (!orderQuarantineStrikes) return
    const cleared = this.allOrders.filter((o) => o.quarantine)
    if (!cleared.length) return
    for (const o of cleared) {
      delete o.quarantine
      this.setOrder(o, false)
    }
    this.setOrdersToRedis(this.botId, false)
    // Explicit `$unset`, not `updateOrderOnDb`: that spreads the order into a
    // `$set`, so a key deleted from the JS object is merely absent from the
    // update and Mongo keeps the old value. The flag would then come back the
    // next time orders were loaded from the DB — an escape hatch that only
    // worked until the next restart is worse than none.
    await this.ordersDb
      .updateData(
        { clientOrderId: { $in: cleared.map((o) => o.clientOrderId) } },
        { $unset: { quarantine: '' } },
      )
      .catch((e) =>
        this.handleWarn(`Cannot clear order quarantine in DB: ${e}`),
      )
    this.handleLog(
      `Cleared order quarantine on ${cleared.length} order(s) (${why}) — they will be polled again`,
    )
  }

  /**
   * The venue answered for this order, so whatever we had counted against it is
   * void. Strikes are documented as *consecutive* not-founds and this is what
   * makes that true: without it they accumulate for the life of the order, so
   * three unrelated propagation blips months apart would quarantine a live
   * order. The merge path drops the flag on its own, but only on the branches
   * that write the order back — an order that resolves *unchanged* takes
   * neither `setOrder` nor `updateOrderOnDb`, which is the common case for a
   * resting limit order and exactly where strikes would go stale.
   */
  protected clearOrderStrikes(order: Order) {
    if (!order.quarantine) return
    delete order.quarantine
    this.setOrder(order, false)
    this.ordersDb
      .updateData(
        { clientOrderId: order.clientOrderId },
        { $unset: { quarantine: '' } },
      )
      .catch(() => undefined)
  }

  /** How many of this bot's orders are currently not being polled. */
  get quarantinedOrderCount() {
    return this.allOrders.filter((o) => o.quarantine?.since).length
  }

  startMethod(name: string) {
    const id = v4()
    this.currentMethods.set(id, { name, start: +new Date() })
    return id
  }

  endMethod(id: string) {
    const method = this.currentMethods.get(id)
    if (method) {
      this.lastMethods.push({ ...method, end: +new Date() })
      this.currentMethods.delete(id)
      if (this.lastMethods.length > maxMethods) {
        this.lastMethods.shift()
      }
    }
  }

  getStats() {
    return {
      status: this.data?.status,
      lastLogs: this.lastLogs,
      lastMethods: this.lastMethods,
      currentMethods: Array.from(this.currentMethods),
    }
  }

  /**
   * Books a realized profit into the account statistics. `fiat` is the same
   * profit in the currency it was made in; when that is a reporting fiat (EUR
   * on LINK-EUR) it is kept beside the USD value so the statistics can show it
   * at face value instead of round-tripping it through USD.
   */
  saveProfitToDb(usd: number, time: number, fiat?: FiatProfitPart) {
    const hours = new Date(time)
    hours.setMinutes(0, 0, 0)
    const terminal =
      (this.data?.settings as DCABotSettings).type === DCATypeEnum.terminal
    this.userProfitByHourDb.updateData(
      {
        userId: this.userId,
        time: +hours,
        botType: this.data?.parentBotId
          ? this.botType === BotType.combo
            ? BotType.hedgeCombo
            : BotType.hedgeDca
          : this.botType,
        terminal,
        paperContext: !!this.data?.paperContext,
        ...(this.data?.exchangeUUID
          ? { exchangeUUID: this.data.exchangeUUID }
          : {}),
      },
      { $inc: profitByHourInc(usd, fiat) },
      undefined,
      true,
      true,
    )
  }
  async beforeDelete() {
    return
  }

  async sendBotClosed(process = false) {
    if (this.closeTimer) {
      clearTimeout(this.closeTimer)
    }
    if (!process) {
      this.handleLog(`Set timer 60s to send close bot signal`)
      this.closeTimer = setTimeout(
        () => this.sendBotClosed.bind(this)(true),
        60 * 1000,
      )
      return
    }
    if (
      this.data?.status !== BotStatusEnum.closed &&
      this.data?.status !== BotStatusEnum.archive
    ) {
      this.handleLog(`Bot closed signal, status ${this.data?.status}`)
      return
    }
    if (!isMainThread) {
      this.redisSubGlobal?.unsubscribe(serviceLogRedis, this.processServiceLog)
      this.redisSubGlobal?.unsubscribe(
        `botUpdateExchangeInfo${threadId}`,
        this.updateExchangeInfo,
      )
      this.redisSubGlobal?.unsubscribe(
        `botUpdateUserExchange${threadId}`,
        this.updateExchangeCredentials,
      )
      await this.beforeDelete()
      if (this.data.parentBotId) {
        this.handleLog(`Bot has parent bot, checking siblings`)
        const findOther = await this.db?.readData<{
          _id: string
          status: BotStatusEnum
          deals: ClearDCABotSchema['deals'] | null
        }>(
          {
            parentBotId: this.data.parentBotId,
            _id: { $ne: new Types.ObjectId(this.botId ?? '') },
          },
          { _id: 1, deals: 1, status: 1 },
          {},
          true,
        )
        if (findOther?.status === StatusEnum.notok) {
          this.handleErrors(
            `Cannot find other bots with parent ${this.data.parentBotId}`,
            'sendBotClosed',
            '',
            false,
            false,
            false,
          )
          return
        }
        const allClosed = findOther?.data?.result?.every(
          (b) =>
            b.status === BotStatusEnum.closed &&
            (!b.deals || b.deals.active === 0),
        )
        if (allClosed) {
          this.handleLog(`All siblings closed, closing parent bot`)
          await this.botService.callBotFunctionFromMeta(
            this.data.parentBotId,
            this.botType === BotType.dca
              ? BotType.hedgeDca
              : BotType.hedgeCombo,
            'stopFromChildBot',
            this.data.parentBotId,
          )
        }
      }
      parentPort?.postMessage({
        event: 'botClosed',
        botId: this.botId,
        botType: this.botType,
      })
    }
  }

  async connectRedis() {
    this.redisDb = await RedisClient.getInstance()
  }

  async processServiceLog(msg: string) {
    try {
      const parsed = JSON.parse(msg)
      if (wantsUserStreamOpen(parsed, this.data?.exchangeUUID)) {
        this.connectRabbitUserStream()
      }
      return parsed?.restart
    } catch (e) {
      this.handleErrors(
        `${(e as Error)?.message ?? e}`,
        'redisSubCb',
        '',
        false,
        false,
        false,
      )
    }
  }

  async connectRedisSub() {
    this.redisSubGlobal = await RedisClient.getInstance(true, 'global')
    this.redisSubGlobal.subscribe(serviceLogRedis, this.processServiceLog)
    this.redisSubGlobal.subscribe(
      `botUpdateExchangeInfo${threadId}`,
      this.updateExchangeInfo,
    )
    this.redisSubGlobal.subscribe(
      `botUpdateUserExchange${threadId}`,
      this.updateExchangeCredentials,
    )
    this.redisSubGlobal.subscribe(
      `botUpdateGlobalVars${threadId}`,
      this.botUpdateGlobalVars,
    )
  }

  async rawFromRedis<T>(key: string, property: string): Promise<T | null> {
    try {
      if (this.redisDb) {
        const maxTime = 2 * 60 * 1000
        return await new Promise<T | null>(async (resolve, reject) => {
          setTimeout(() => {
            reject(new Error(`Redis Internal timeout ${maxTime}ms exceeded`))
          }, maxTime)
          try {
            const result = await this.redisDb?.hGet(key, property)
            if (result) {
              resolve(JSON.parse(result) as T)
            }
            resolve(null)
          } catch (e) {
            reject(e)
          }
        })
      }
      return null
    } catch (e) {
      this.handleErrors(
        `Cannot get from redis ${key} ${property} ${e}`,
        'getFromRedis',
        '',
        false,
        false,
        false,
      )
      return null
    }
  }

  async getFromRedis<T>(key: RedisKeys): Promise<T | null> {
    return await this.rawFromRedis(this.botId, key)
  }

  async setToRedis<T>(key: RedisKeys, data: T) {
    try {
      if (this.redisDb && this.redisDb.isReady) {
        // Awaited so a caller that awaits this knows the snapshot is written
        // (a Combo funds rebuild clears its durable marker only after).
        await this.redisDb.hSet(this.botId, key, JSON.stringify(data))
      }
    } catch (e) {
      this.handleErrors(
        `Cannot set to redis ${key} ${e}`,
        'setToRedis',
        '',
        false,
        false,
        false,
      )
    }
  }

  async removeFromRedis(key: RedisKeys) {
    try {
      if (this.redisDb && this.redisDb.isReady) {
        await this.redisDb.hDel(this.botId, key)
      }
    } catch (e) {
      this.handleErrors(
        `Cannot remove from redis ${key} ${e}`,
        'removeFromRedis',
        '',
        false,
        false,
        false,
      )
    }
  }

  async clearRedis() {
    try {
      if (this.redisDb && this.redisDb.isReady) {
        this.redisDb.del(this.botId)
      }
      return null
    } catch (e) {
      this.handleErrors(
        `Cannot clear redis ${e}`,
        'clearToRedis',
        '',
        false,
        false,
        false,
      )
      return null
    }
  }

  removeOrderByStatus(id: string, skipStatus?: OrderStatusType) {
    for (const s of [...this.orderStatusMap.keys()]) {
      if (skipStatus && s === skipStatus) {
        continue
      }
      const get = this.orderStatusMap.get(s)
      if (get) {
        get.delete(id)
      }
    }
  }

  removeOrderByDeal(dealId: string, id: string) {
    const get = this.orderDealMap.get(dealId)
    if (get) {
      get.delete(id)
    }
  }

  setOrderByStatus(status: OrderStatusType, id: string) {
    if (!id) {
      return
    }
    this.orderStatusMap.set(
      status,
      (this.orderStatusMap.get(status) ?? new Set()).add(id),
    )
    this.removeOrderByStatus(id, status)
  }

  setOrderByDeal(dealId: string, id: string) {
    if (!id) {
      return
    }
    this.orderDealMap.set(
      dealId,
      (this.orderDealMap.get(dealId) ?? new Set()).add(id),
    )
  }

  getOrdersByStatusAndDealId({
    status,
    dealId,
    defaultStatuses,
  }: {
    status?: OrderStatusType | OrderStatusType[]
    dealId?: string | string[]
    defaultStatuses?: boolean
  }) {
    const statusIds: Set<string> = new Set()
    if (status || defaultStatuses) {
      for (const s of defaultStatuses
        ? this.orderStatuses
        : status
          ? [status].flat()
          : []) {
        const getByStatus = this.orderStatusMap.get(s)
        if (getByStatus) {
          for (const id of getByStatus) {
            statusIds.add(id)
          }
        }
      }
    }
    const dealIds: Set<string> = new Set()
    if (dealId) {
      for (const s of [dealId].flat()) {
        const getByDeal = this.orderDealMap.get(s)
        if (getByDeal) {
          for (const id of getByDeal) {
            dealIds.add(id)
          }
        }
      }
    }
    const ids =
      dealId && (status || defaultStatuses)
        ? getIntersection(dealIds, statusIds)
        : dealId
          ? dealIds
          : status || defaultStatuses
            ? statusIds
            : new Set<string>()
    const result: Order[] = []
    for (const id of ids) {
      const order = this.orders.get(id)
      if (order) {
        result.push(order)
      }
    }
    return result
  }

  @RunWithDelay(
    (botId: string) => `${botId}setOrdersToRedis`,
    (_botId: string, restart: boolean) => setToRedisDelay * (restart ? 5 : 2),
  )
  setOrdersToRedis(_botId: string, _restart: boolean) {
    if (this.orders.size > 500) {
      this.removeFromRedis('orders')
      return
    }
    this.setToRedis('orders', [...this.orders.values()])
  }

  setOrder(order: Order, setToRedis = true) {
    const key = order.clientOrderId
    this.orders.set(key, order)
    if (order.dealId) {
      this.setOrderByDeal(order.dealId, key)
    }
    this.ordersKeys.add(key)
    this.setOrderByStatus(order.status, key)
    if (order.status === 'NEW' || order.status === 'PARTIALLY_FILLED') {
      this.sharedStream.addOrder(this.botId, order.clientOrderId)
    }
    if (setToRedis) {
      this.setOrdersToRedis(
        this.botId,
        this.serviceRestart && !this.secondRestart,
      )
    }
  }

  getOrderFromMap(key?: string) {
    if (!key) {
      return
    }
    return this.orders.get(key)
  }

  /**
   * This bot's order under a client order id: from memory, else its stored
   * row. A failed read answers `undefined`, as for an unknown id.
   */
  protected async findOwnOrder(clientOrderId: string): Promise<Order | undefined> {
    const held = this.getOrderFromMap(clientOrderId)
    if (held) {
      return held
    }
    const stored = await this.ordersDb.readData({
      clientOrderId,
      botId: this.botId,
    })
    return stored.status === StatusEnum.ok
      ? (stored.data?.result ?? undefined)
      : undefined
  }

  deleteOrder(key: string, setToRedis = true) {
    const get = this.orders.get(key)
    this.orders.delete(key)
    if (get?.dealId) {
      this.removeOrderByDeal(get.dealId, key)
    }
    this.ordersKeys.delete(key)
    this.removeOrderByStatus(key)
    this.sharedStream.removeOrder(this.botId, key)
    if (setToRedis) {
      this.setOrdersToRedis(
        this.botId,
        this.serviceRestart && !this.secondRestart,
      )
    }
  }
  get allOrders() {
    return [...this.orders.values()]
  }
  async changeName(name: string) {
    this.handleLog(`Change bot name to ${this.data?.settings.name} -> ${name}`)
    if (this.data) {
      this.data.settings.name = name
      this.saveBotDataToRedis(this.botId, false)
    }
  }

  public async afterUpdateExchangeInfo(_pairs: Set<string>) {
    return
  }

  /** The sync dropped `pairs` (any pair, not only the bot's). */
  public async afterPairsRemoved(_pairs: string[]) {
    return
  }

  public updateExchangeInfo(msg: string) {
    try {
      const data = JSON.parse(msg) as {
        exchange: ExchangeEnum
        pairs?: string[]
        removedPairs?: string[]
      }
      if (
        data.exchange !==
        removePaperFormExchangeName(this.data?.exchange ?? ExchangeEnum.binance)
      ) {
        return
      }
      if (data.removedPairs?.length) {
        this.afterPairsRemoved(data.removedPairs).catch((e) =>
          this.handleWarn(`Cannot process removed pairs ${e}`),
        )
      }
      let count = 0
      const updatedPairs = new Set<string>()
      for (const i of data.pairs ?? []) {
        if (this.pairs.has(i)) {
          updatedPairs.add(i)
          count++
        }
      }
      if (count) {
        this.handleDebug(
          `Update exchange info for ${count} pairs ${this.data?.exchange}`,
        )
        this.afterUpdateExchangeInfo(updatedPairs)
      }
    } catch (e) {
      this.handleErrors(
        `Cannot update exchange info ${e}`,
        'updateExchangeInfo',
        '',
        false,
        false,
        false,
      )
    }
  }
  public async reloadBot(_botId: string) {
    return
  }

  public botUpdateGlobalVars(msg: string) {
    try {
      const data = JSON.parse(msg) as {
        _id: string
      }
      if (!(this.data?.vars?.list ?? [])?.includes(data._id)) {
        return
      }
      const findPath = this.data?.vars?.paths?.find(
        (i) => i.variable === data._id,
      )
      const isIndicatorsPath = findPath?.path.includes('indicators')
      const isDcaCustomPath = findPath?.path.includes('dcaCustom')
      const isMultiTpPath = findPath?.path.includes('multiTp')
      const isMultiSlPath = findPath?.path.includes('multiSl')
      if (
        isIndicatorsPath ||
        isDcaCustomPath ||
        isMultiTpPath ||
        isMultiSlPath
      ) {
        if (this.reloadTimer) {
          clearTimeout(this.reloadTimer)
          this.reloadTimer = null
        }
        this.handleLog(
          `Set timer to restart bot after 30s after variable ${data._id} changed`,
        )
        this.reloadTimer = setTimeout(
          () => this.reloadBot(this.botId),
          30 * 1000,
        )
      } else {
        this.handleLog(
          `Variable ${data._id} is not from indicators or dca custom or multi tp/sl, skip reload`,
        )
        if (this.botType === BotType.combo || this.botType === BotType.dca) {
          const resetStats =
            findPath?.path.includes('orderSize') ||
            findPath?.path.includes('baseOrderSize') ||
            findPath?.path.includes('ordersCount') ||
            findPath?.path.includes('volumeScale')
          const bot = this.data as ClearDCABotSchema | null
          if (resetStats && bot?.stats) {
            this.handleLog(
              `Reset bot ${this.botId} stats after variable ${data._id} changed`,
            )
            // Same scope as a sizing edit through the settings API. This path
            // does not reload the bot, so the in-memory copy — what the next
            // deal close folds into and what goes to Redis — is reset too.
            const stats = statsAfterReset(bot.stats)
            bot.stats = stats ?? undefined
            bot.symbolStats = undefined
            bot.resetStatsAfter = +new Date()
            this.updateData({
              stats,
              symbolStats: null,
              resetStatsAfter: bot.resetStatsAfter,
            })
          }
        }
      }
    } catch (e) {
      this.handleErrors(
        `Cannot update global vars ${e}`,
        'botUpdateGlobalVars',
        '',
        false,
        false,
        false,
      )
    }
  }

  closeUserStream() {
    const uuid = this.data?.exchangeUUID
    this.userStreamSubscribedAt = 0
    this.userStreamRepairPending = false
    this.rabbitClient?.send(rabbitUsersStreamKey, {
      event: 'close stream',
      uuid,
    })
    this.redisSubGlobal?.unsubscribe(
      `userStreamInfo${uuid}`,
      this.userStreamInfoCb,
    )

    if (this.userStreamChannel) {
      this.sharedStream.removeListener(this.userStreamChannel, this.botId)
    }
    this.stopFunding()
  }

  async getExchangeData() {
    const exchange = (await this.getUser())?.exchanges.find(
      (e) => e.uuid === this.data?.exchangeUUID,
    )
    if (!exchange) {
      this.handleErrors(
        `No exchange data in connect rabbit ${this.data?.exchangeUUID}`,
        '',
        '',
        false,
        false,
        false,
      )
      return
    }
    const { uuid, keysType, provider, okxSource, bybitHost, subaccount } =
      exchange
    const { key, secret, passphrase } = await resolveConnection(exchange)
    return {
      uuid,
      key,
      secret,
      passphrase,
      keysType,
      okxSource,
      bybitHost,
      provider,
      subaccount,
    }
  }

  async connectRabbitUserStream() {
    // Same guard `resubscribeUserStream()` already uses: with no connection on
    // the doc there is nothing to open a stream for. The `restart: 'userStream'`
    // broadcast handled in `processServiceLog` reaches EVERY bot instance in the
    // worker, including ones whose `this.data` is still null — a bot mid
    // `loadData()`, and an archive bot that `loadData()` filters out
    // (`status: {$ne: archive}`) and `sendBotClosed()` therefore never
    // unsubscribes. Those reached `getExchangeData()` and logged
    // `No exchange data in connect rabbit undefined` — the literal string — with
    // an empty `userId`, because `this.userId` is only assigned once `loadData()`
    // has the doc, so the record could not even be attributed to a user (165 bots
    // in 7 days). A bot still loading connects anyway: `loadData()` reaches here
    // via `setExchangeCredentials()` once it has the doc.
    if (!this.data?.exchangeUUID) {
      return
    }
    const exchangeData = await this.getExchangeData()
    if (!exchangeData) {
      return
    }
    const { uuid, ...data } = exchangeData
    this.rabbitClient
      ?.send(rabbitUsersStreamKey, {
        event: 'open stream',
        data: {
          api: data,
          userId: this.userId,
        },
        uuid,
      })
      .then(() => {
        if (this.userStreamInitialStart) {
          this.handleLog(`User stream initial start from connect rabbit`)
          this.userStreamInitialStart = false
        }
      })
  }

  private async updateExchangeCredentials(msg: string) {
    try {
      const uuid = msg
      if (uuid !== this.data?.exchangeUUID) {
        return
      }
      const exchange = (await this.getUser())?.exchanges.find(
        (e) => e.uuid === uuid,
      )
      if (!exchange) {
        this.handleErrors(
          `Not found exchange data in update exchange credentials`,
          'updateExchangeCredentials',
          '',
          false,
          false,
          false,
        )
        return
      }
      // Spec 131: the Ignore Fees switch arrives through this same notice.
      const zeroFee = zeroFeeApplies(exchange, this.data?.paperContext)
      if (zeroFee !== this.zeroFee) {
        this.handleLog(`Zero fee exchange ${zeroFee ? 'on' : 'off'}`)
        this.zeroFee = zeroFee
      }
      await this.setExchangeCredentials(
        uuid,
        exchange.key,
        exchange.secret,
        exchange.passphrase,
        exchange.keysType,
        exchange.okxSource,
        exchange.bybitHost,
        exchange.subaccount,
        true,
      )
    } catch (e) {
      this.handleErrors(
        `Cannot update exchange credentials ${e}`,
        'updateExchangeCredentials',
        '',
        false,
        false,
        false,
      )
    }
  }

  protected userStreamInfoCb(msg: string) {
    const now = Date.now()
    this.lastUserStreamInfoAt = now
    this.ackUserStreamInfo(now)
    const repaired = this.userStreamRepairPending
    if (repaired) {
      this.userStreamRepairPending = false
      this.userStreamSilentRepairs = 0
      this.handleLog(`User stream channel delivering again after repair`)
    }
    if (isPingMessage(msg)) {
      // Fleet-wide probe every couple of minutes: ack (above), never log at
      // info. A probe is also the first thing a repaired channel hears, so it
      // is where the post-repair reconcile is triggered.
      if (repaired) {
        this.reconcileAfterUserStreamRepair()
      }
      return
    }
    const balanceChange = parseBalanceChange(msg)
    if (balanceChange) {
      // Spec 418. Not logged at info: an active account writes its balance on
      // every fill.
      if (repaired) {
        this.reconcileAfterUserStreamRepair()
      }
      void this.onAccountBalanceChanged(
        balanceChange.asset,
        balanceChange.free,
      ).catch((e) =>
        this.handleWarn(
          `${this.notEnoughBalanceLogPrefix} balance change handling failed: ${(e as Error).message}`,
        ),
      )
      return
    }
    this.handleLog(`${msg}`)
    if (
      repaired &&
      !(msg ?? '').includes('Subscribed to user') &&
      !(msg ?? '').includes('RECONCILE VIA SWEEP')
    ) {
      this.reconcileAfterUserStreamRepair()
    }
    if ((msg ?? '').includes('Subscribed to user')) {
      if (
        this.callbackAfterUserStream &&
        (!this.userStreamInitialStart ||
          (this.data?.exchange &&
            [
              ExchangeEnum.bybit,
              ExchangeEnum.bybitCoinm,
              ExchangeEnum.bybitUsdm,
            ].includes(this.data.exchange)))
      ) {
        this.callbackAfterUserStream(this.botId)
      }
      if (this.userStreamInitialStart) {
        this.handleLog(`User stream initial start`)
        this.userStreamInitialStart = false
      }
    }
    if ((msg ?? '').includes('RECONCILE VIA SWEEP')) {
      this.reconcileViaSweep = true
      void Promise.resolve(this.callbackAfterUserStream?.(this.botId))
        .catch((e) =>
          this.handleWarn(`reconcile-sweep failed: ${(e as Error).message}`),
        )
        .finally(() => {
          this.reconcileViaSweep = false
        })
    }
    if ((msg ?? '').includes('INFORM USERS')) {
      reconcileSweepDb
        .countData({
          exchangeUUID: this.data?.exchangeUUID,
          created: { $gt: new Date(+new Date() - 60 * 60 * 1000) },
        })
        .then((res) => {
          if ((res.data?.result ?? 0) > 0) {
            const troubleshootingUrl =
              process.env.STREAM_TROUBLESHOOTING_URL ??
              'https://docs.gainium.io/troubleshooting/exchange-connection-updates'
            this.handleErrors(
              `We're having trouble keeping your exchange connection up to date. Gainium is not receiving live updates for this account right now. We've attempted to reconnect automatically, but the issue is still present. See ${troubleshootingUrl} for common causes and fixes (e.g. an outdated API key format or an exchange IP whitelist that's missing our servers).`,
              '',
              '',
            )
          }
        })
    }
  }

  /**
   * Acknowledge a receipt on the account channel so the fill-failsafe can
   * tell a deaf bot from a quiet one (spec 002 §4.5). Fire and forget.
   */
  private ackUserStreamInfo(now: number) {
    const uuid = this.data?.exchangeUUID
    if (!uuid || !this.redisDb?.isReady) {
      return
    }
    const key = userStreamAckKey(uuid)
    void this.redisDb
      .hSet(key, this.botId, `${now}`)
      .then(() => this.redisDb?.expire(key, USER_STREAM_ACK_TTL_SEC))
      .catch(() => undefined)
  }

  private reconcileAfterUserStreamRepair() {
    void Promise.resolve(this.callbackAfterUserStream?.(this.botId)).catch(
      (e) =>
        this.handleWarn(
          `reconcile after user stream repair failed: ${(e as Error).message}`,
        ),
    )
  }

  /** Resting orders this bot currently holds on the venue. */
  protected countRestingOrders(): number {
    let n = 0
    for (const o of this.orders.values()) {
      if (o.status === 'NEW' || o.status === 'PARTIALLY_FILLED') {
        n += 1
      }
    }
    return n
  }

  /**
   * Re-establish every server-side subscription behind this bot's user
   * stream (spec 002 §4.3, §4.6): the `userStreamInfo<uuid>` info channel,
   * the account event channel routed by {@link SharedStream}, and a fresh
   * `open stream` to the connector. Safe to call at any time; also exposed
   * to the bot host so the fill-failsafe can trigger it for an account whose
   * reconcile sweep went unacknowledged.
   */
  public async resubscribeUserStream(reason = 'requested'): Promise<void> {
    const uuid = this.data?.exchangeUUID
    if (!uuid || !this.cbFunctions) {
      return
    }
    this.handleWarn(`USER-STREAM REPAIR: resubscribing ${uuid} (${reason})`)
    this.userStreamLastRepairAt = Date.now()
    this.userStreamRepairPending = true
    const infoChannel = `userStreamInfo${uuid}`
    const relisted = (await this.redisSubGlobal?.resubscribe(infoChannel)) ?? 0
    if (!relisted) {
      this.redisSubGlobal?.subscribe(infoChannel, this.userStreamInfoCb)
    }
    const account = await this.sharedStream.resubscribe(uuid)
    if (!account) {
      this.userStreamChannel = uuid
      await this.sharedStream.addListener(
        uuid,
        this.botId,
        this.accountCallback,
      )
    }
    this.userStreamSubscribedAt = Date.now()
    this.connectRabbitUserStream()
  }

  /**
   * Silence check, run from the 30 s consumer heartbeat (spec 002 §4.6). A
   * bot holding resting orders that has heard nothing on its channel for
   * `USER_STREAM_SILENCE_MS` while the fill-failsafe prober is alive is deaf:
   * repair it, and after two silent repairs tell the user as well.
   */
  private async checkUserStreamLiveness() {
    if (!this.data || !this.redisDb?.isReady) {
      return
    }
    // A pending repair that is still followed by silence counts against it.
    const silentRepairs = this.userStreamRepairPending
      ? this.userStreamSilentRepairs + 1
      : this.userStreamSilentRepairs
    const raw = await this.redisDb.get(FAILSAFE_HEARTBEAT_KEY).catch(() => null)
    const verdict = assessUserStreamLiveness({
      now: Date.now(),
      lastHeardAt: this.lastUserStreamInfoAt,
      subscribedAt: this.userStreamSubscribedAt,
      lastRepairAt: this.userStreamLastRepairAt,
      silentRepairs,
      restingOrders: this.countRestingOrders(),
      prober: parseProberHeartbeat(raw ?? null),
      silenceMs: userStreamSilenceMs,
      proberStaleMs,
    })
    if (verdict.action === 'none') {
      return
    }
    this.userStreamSilentRepairs = silentRepairs
    if (verdict.action === 'repair-and-error') {
      // Visible to the user, does not flip the bot into error status: the bot
      // keeps trading and keeps repairing; the user learns fills may book late.
      void this.handleErrors(
        `Gainium is not receiving live updates for this exchange connection (${verdict.reason}). Order fills may be booked with a delay while we keep reconnecting automatically.`,
        'userStreamLiveness',
        '',
        false,
        true,
        true,
      )
    }
    await this.resubscribeUserStream(verdict.reason)
  }

  public async setExchangeCredentials(
    exchangeUUID: string,
    key: string,
    secret: string,
    passphrase?: string,
    keysType?: CoinbaseKeysType,
    okxSource?: OKXSource,
    bybitHost?: BybitHost,
    subaccount?: boolean,
    update?: boolean,
  ) {
    if (!this.data) {
      return
    }
    if (exchangeUUID !== this.data.exchangeUUID) {
      return
    }

    const exchange = this.exchangeChooser.chooseExchangeFactory(
      this.data.exchange,
    )
    if (exchange) {
      const shouldCheckAffiliate =
        !this.data.paperContext &&
        isBuilderFeeExchange(this.data.exchange) &&
        (await this.getUser())?.exchanges.find((e) => e.uuid === exchangeUUID)
          ?.affiliate
      this.exchange = exchange(
        key || '',
        secret || '',
        passphrase || '',
        undefined,
        keysType,
        okxSource,
        bybitHost,
        subaccount,
        shouldCheckAffiliate,
      )
      this.asterStreamBuilderFeeRate = asterBuilderFeeRate(
        this.data.exchange,
        !!shouldCheckAffiliate,
      )
      this.exchange?.setRequestContext({
        userId: this.userId,
        botId: this.botId,
        exchangeUUID,
      })
      this.handleLog('Load exchange provider')
      if (update) {
        return
      }

      if (this.cbFunctions) {
        this.userStreamChannel = exchangeUUID
        if (!this.redisSubGlobal) {
          this.redisSubGlobal = await RedisClient.getInstance(true, 'global')
        }
        // No unsubscribe-before-subscribe here: the callback is a per-instance
        // bound function, node-redis dedups a repeat subscribe of the same
        // listener, and the pre-unsubscribe is what cancelled a sibling's
        // in-flight SUBSCRIBE on the shared account channel (core spec 002).
        this.redisSubGlobal?.subscribe(
          `userStreamInfo${exchangeUUID}`,
          this.userStreamInfoCb,
        )
        this.userStreamSubscribedAt = Date.now()
        this.sharedStream.addListener(
          this.userStreamChannel,
          this.botId,
          this.accountCallback,
        )

        this.connectRabbitUserStream()
      }
    }
  }

  public async getUserFee(symbol: string, force = false) {
    if (this.zeroFee) {
      return {
        maker: 0,
        taker: 0,
      }
    }
    return await this.sharedData.getUserFee(
      this.data?.exchangeUUID ?? '',
      symbol,
      this.userId,
      this.botId,
      force,
    )
  }

  public async unsubscribeFromUserFee(symbol: string) {
    return await this.sharedData.unsubscribeFromUserFee(
      this.data?.exchangeUUID ?? '',
      symbol,
      this.botId,
    )
  }

  public async getGlobalVarById(_id: string, force = false) {
    return await this.sharedData.getGlobalVars(
      _id,
      this.userId,
      this.botId,
      force,
    )
  }

  public async replaceInputVars<T>(
    botVars: BotVars | null | undefined,
    path: string,
    value: T,
  ): Promise<T> {
    if (!botVars) {
      return value
    }
    if (typeof value !== 'string' && typeof value !== 'number') {
      return value
    }
    const findPath = botVars?.paths.find((p) => p.path === path)
    if (findPath) {
      const get = await this.getGlobalVarById(findPath.variable)
      if (typeof value === 'number') {
        const num = +(get?.value ?? value) as number
        if (isNaN(num) || !isFinite(num)) {
          return value
        }
        value = num as unknown as T
      }
      if (typeof value === 'string') {
        value = (get?.value ?? value) as unknown as T
      }
    }
    return value
  }

  public async unsubscribeFromGlobalVars(_id: string) {
    return await this.sharedData.unsubscribeFromGlobalVars(_id, this.botId)
  }

  public async unsubscribeFromUser() {
    return await this.sharedData.unsubscribeFromUser(this.userId, this.botId)
  }

  public async getExchangeInfo(symbol: string, force = false) {
    const info = await this.sharedData.getExchangeInfo(
      removePaperFormExchangeName(this.data?.exchange ?? ExchangeEnum.binance),
      symbol,
      this.botId,
      force,
    )
    return this.applyLearnedQtyStep(symbol, info)
  }

  /**
   * Widen a pair's quantity step to what THIS connection's venue has actually
   * proven it accepts (see `qtyStepGuard.ts`).
   *
   * `pairs` holds one row per `exchange@pair`, loaded from the venue's public
   * instrument list — but the host an account signs against is not always the
   * host that list came from (Bybit's regional endpoints publish coarser lot
   * filters, and some symbols only on one of them). When such a venue refuses a
   * quantity, `sendOrderToExchange` records the precision the refusal proves,
   * and this is where every later sizing decision picks it up: this method is
   * the single read path for pair filters in the engine, so `baseAssetPrecision`
   * and the `baseAsset.step` remainder arithmetic in dcaHelper / gridMonitor /
   * comboHelper all inherit it without their own call sites changing.
   *
   * Three properties matter and are pinned by `qtyStepGuard.spec.ts`:
   *  - it only ever COARSENS — a learned step finer than the shared one is
   *    ignored, so this can never loosen a venue's real filter;
   *  - it COPIES — the row from the shared store is handed to every bot in the
   *    worker, so mutating it would re-size other users' orders on that pair;
   *  - with nothing learned it returns the very same object, so an account that
   *    has never been refused is byte-for-byte unaffected.
   */
  private applyLearnedQtyStep(
    symbol: string,
    info: ClearPairsSchema | undefined,
  ): ClearPairsSchema | undefined {
    const decimals = QtyStepGuard.peek(this.data?.exchangeUUID, symbol)
    if (!info || decimals === null) {
      return info
    }
    const step = decimalsToStep(decimals)
    if (!(step > info.baseAsset.step)) {
      return info
    }
    return {
      ...info,
      baseAsset: {
        ...info.baseAsset,
        step,
        // An order below a single step cannot be expressed at this precision.
        minAmount: Math.max(info.baseAsset.minAmount, step),
      },
    }
  }

  /**
   * Authoritative "is this pair genuinely missing?" check.
   *
   * {@link MainBot#getExchangeInfo} can transiently return undefined even for a
   * valid, listed pair: the exchangeInfo store falls back to a `pairs` DB read
   * on a cache miss, and on a worker restart / resume herd many bots hit that
   * collection at once (cold cache) so an individual read can time out. Callers
   * that feed {@link MainBot#pairsNotFound} treat a miss as "pair no longer
   * exists" and then drop it from settings and silently stop/close the bot — so
   * a transient blip closes live bots. Re-verify with forced reads (bypassing
   * the cold/stale cache), an active re-fill, and a short backoff before
   * concluding the pair is really gone. Only genuinely-absent pairs return true.
   */
  async confirmPairMissing(
    symbol: string,
    attempts = 3,
    delayMs = 500,
  ): Promise<boolean> {
    for (let i = 0; i < attempts; i++) {
      // force only on retries: the first read reuses whatever is already
      // loaded; retries bypass the cache to re-read the authoritative record.
      if (await this.getExchangeInfo(symbol, i > 0)) {
        return false
      }
      if (i < attempts - 1) {
        // Actively repopulate exchange info for this pair, then back off so a
        // resume-herd DB blip has a chance to recover before the next read.
        await this.fillExchangeInfo(symbol)
        await utils.sleep(delayMs)
      }
    }
    return true
  }

  /**
   * Authoritative "does this connection have no fee for the pair?" check, the
   * fee-side twin of {@link MainBot#confirmPairMissing}.
   *
   * Fee rows are written per connection from the venue's own fee list, so a
   * pair the venue does not offer on this account (a regional host) has none.
   * A single read can also miss transiently (cold cache, a DB read timing out
   * on a resume herd), so retries bypass the cache and back off before the
   * miss is believed.
   */
  async confirmUserFeeMissing(
    symbol: string,
    attempts = 3,
    delayMs = 500,
  ): Promise<boolean> {
    for (let i = 0; i < attempts; i++) {
      if (await this.getUserFee(symbol, i > 0)) {
        return false
      }
      if (i < attempts - 1) {
        await utils.sleep(delayMs)
      }
    }
    return true
  }

  public async unsubscribeFromExchangeInfo(symbol: string) {
    return await this.sharedData.unsubscribeFromExchange(
      removePaperFormExchangeName(this.data?.exchange ?? ExchangeEnum.binance),
      symbol,
      this.botId,
    )
  }

  @IdMute(mutex, (botId: string) => `${botId}placeFeeOrder`)
  async _placeFeeOrder(
    _botId: string,
    symbol: string,
    side: OrderSideEnum,
    orderSizeRef: number,
    dealId?: string,
  ) {
    if (!this.data) {
      return
    }
    if (this.futures) {
      this.handleLog(`Fee order | Skip fee order for futures`)
      return
    }
    const fee = await this.getUserFee(symbol)
    if (!fee) {
      this.handleLog(
        `Fee order | Skip fee order for ${symbol}, cannot find fee`,
      )
      return
    }
    if (fee?.maker === 0) {
      this.handleLog(`Fee order | Skip fee order for ${symbol}, user fee 0`)
      return
    }
    const ed = await this.getExchangeInfo(symbol)
    if (!ed) {
      this.handleLog(`Fee order | Skip fee order for ${symbol}, ed not found`)
      return
    }
    const price = await this.getLatestPrice(symbol)
    if (price === 0) {
    }
    const size =
      orderSizeRef !== 0
        ? Math.max(
            ed.baseAsset.minAmount,
            (ed.quoteAsset.minAmount / price) * 1.05,
            orderSizeRef * fee.maker * 10,
          )
        : Math.max(
            ed.baseAsset.minAmount,
            (ed.quoteAsset.minAmount / price) * 1.05,
          )
    const qty = this.math.round(
      size,
      await this.baseAssetPrecision(ed.pair),
      false,
      true,
    )
    return await this.sendOrderToExchange(
      {
        clientOrderId: this.getOrderId('GA-F'),
        status: 'NEW' as 'NEW',
        executedQty: '0',
        price: `${this.math.round(price, ed.priceAssetPrecision)}`,
        origPrice: `${price}`,
        cummulativeQuoteQty: `${price * qty}`,
        orderId: '-1',
        origQty: `${qty}`,
        side: side,
        symbol: ed.pair,
        baseAsset: ed.baseAsset.name,
        quoteAsset: ed.quoteAsset.name,
        updateTime: new Date().getTime(),
        exchange: this.data.exchange,
        exchangeUUID: this.data.exchangeUUID,
        typeOrder: TypeOrderEnum.fee,
        botId: this.botId,
        userId: this.userId,
        transactTime: new Date().getTime(),
        fills: [],
        dealId,
        type: 'MARKET',
      },
      false,
    )
  }

  async runAfterLoading() {
    this.handleLog(`Run after loading`)
    for (const q of this.runAfterLoadingQueue) {
      await q()
    }
    this.runAfterLoadingQueue = []
    // Arm the reconciliation sweep on every load (fresh start AND service
    // reload), so a bot restored after a restart is also protected.
    this.startConsumerHeartbeat()
  }

  async priceUpdateCallback(_botId: string, _msg: PriceMessage) {
    return
  }

  /**
   * User-alert hook for a raised bot message. `symbol` is the pair the
   * occurrence failed on, when known (a multi-pair bot's error otherwise
   * cannot say which coin); undefined for bot-level conditions.
   */
  cbEmit(setError: boolean, message: string, symbol?: string) {
    // A reload replays what was already raised, so only a loaded bot alerts.
    if (!this.finishLoad) {
      return
    }
    this.alertUser(
      setError ? 'botError' : 'botWarning',
      `${setError ? 'Bot error' : 'Bot warning'}${symbol ? `: ${symbol}` : ''}`,
      [message],
    )
  }

  /** Would {@link alertUser} send anything? Ask before costly lookups. */
  protected get alertsOn(): boolean {
    if (!alertsEnabled() || !this.data || this.data.paperContext) {
      return false
    }
    const settings = this.data.settings as Partial<DCABotSettings>
    return !(
      settings.type === DCATypeEnum.terminal &&
      settings.terminalDealType === TerminalDealTypeEnum.simple
    )
  }

  /** Hand an alert to the Telegram / email sender (spec 452). Never waits. */
  protected alertUser(kind: AlertKind, title: string, lines: string[]): void {
    if (!this.alertsOn || !this.data) {
      return
    }
    publishAlert({
      userId: this.userId,
      kind,
      botId: this.data.parentBotId || this.botId,
      title,
      lines: [...lines, `Bot: ${this.data.settings.name || this.botId}`],
      time: Date.now(),
    })
  }

  /**
   * What the re-raise cooldown for this occurrence is keyed on — i.e. what the
   * window is a window *of*.
   *
   * Three cases, all the same question answered about a different subject:
   *
   * - a TERMINAL deal has one throwaway bot per deal, so `messageBotId` is
   *   never the same twice and a per-bot window suppresses nothing. Key on the
   *   constraint that is stable across those bots: user + subType + symbol.
   * - a PER-CONTRACT subType ({@link isPerSymbolSubType}) is one condition per
   *   contract, not per bot. Without the symbol the first blocked contract's
   *   window swallows the FIRST report of every other one, so the user is told
   *   about one of N contracts they each have to act on separately (spec 007).
   * - everything else is a property of the bot, and keeps the bot-wide window
   *   it has always had.
   */
  private buildCooldownKey(
    terminal: boolean,
    messageBotId: string,
    subType: string,
    symbol?: string,
  ): string[] {
    if (terminal) {
      return [this.userId, subType, symbol ?? '']
    }
    if (symbol && isPerSymbolSubType(subType)) {
      return [messageBotId, subType, symbol]
    }
    return [messageBotId, subType]
  }

  /**
   * May this occurrence raise a USER-FACING alert, or has one already gone out
   * for this account's current hard-auth cooldown window?
   *
   * A dead / revoked API key is one ACCOUNT-wide condition. The #386 gate stops
   * the engine re-asking the venue and stops the error log, but its suppressed
   * branch replays the venue's cached rejection precisely so downstream is
   * unchanged — and downstream includes the `botError` → AlertService → Telegram
   * emission below. So the log went quiet while the user's phone got louder
   * (95 alerts/day before the gate → 103 after, 50 of them inside one minute
   * from four sibling bots on the same revoked key), because the suppressed call
   * returns with no network wait and the loop churns faster.
   *
   * Coalescing cannot save this on its own, because `botMessageCoalesceKey` is
   * keyed per BOT: four sibling bots on one revoked key own four separate `once`
   * rows and each raises a first occurrence. (It could not even hold WITHIN one
   * bot until the recovery clear was removed — that clear `$unset` the live
   * row's bucket on every error→recover cycle, so the next occurrence inserted a
   * fresh `count: 1` row and read as a first occurrence, every single time.) The
   * dedupe therefore has to key on the CONDITION (the account's cooldown
   * window), which is the only key that spans sibling bots and worker processes.
   *
   * Narrow by construction: only the `AUTH_FAILURE_SIGNATURES` allowlist that
   * opens the cooldown in the first place is gated, so a nonce blip or any other
   * error is untouched. Fail-open — see {@link AuthFailureGuard.claimAlert}.
   */
  private async canRaiseUserAlert(fullMessage: string): Promise<boolean> {
    const authUUID = `${this.data?.exchangeUUID ?? ''}`
    if (!authUUID || !isHardAuthFailure(fullMessage)) {
      return true
    }
    const claimed = await AuthFailureGuard.claimAlert(authUUID)
    if (!claimed) {
      // debug, not warn: one line per suppressed alert would just move the
      // flood to the out log (#362's lesson).
      this.handleDebug(
        `User alert suppressed: an API-key rejection alert has already been sent for this exchange account in the current auth cooldown window`,
      )
    }
    return claimed
  }

  @IdMute(mutex, (botId: string) => `${botId}processError`)
  async processError(
    _botId: string,
    subType: string,
    terminal: boolean,
    setError: boolean,
    sendError: boolean,
    message: string,
    time: number,
    _messageToSet?: string,
    // User-initiated actions (e.g. a manual add/reduce funds) must always be
    // reported back, even if an identical-subType message is already active or
    // was throttled. When true, bypass the de-dup / throttle gates below.
    force = false,
    // The pair this occurrence actually failed on, when the caller knows it.
    // Optional: bot-level conditions (a revoked API key, an auto-archive) have
    // no erroring pair, and those keep the `settings.pair[0]` fallback below.
    _symbol?: string,
  ) {
    if (this.ignoreErrors) {
      return
    }
    const messageToSet = _messageToSet ?? message
    const isMaxDeals = messageToSet === 'Max open deals limit for the bot'
    const debug = process.env.LOG_LEVEL === 'debug'
    const errorText = setError ? `Error | ${message}` : `Warn | ${message}`
    if (!isMaxDeals && debug) {
      if (setError) {
        this.handleError(errorText)
      } else {
        this.handleWarn(errorText)
      }
    }
    this.pushLogs(message, setError ? 'error' : 'warning')
    let botName = terminal ? '' : this.data?.settings?.name
    const nameVar = this.data?.vars?.paths?.find((p) => p.path === 'name')
    if (nameVar) {
      const get = await this.getGlobalVarById(nameVar?.variable)
      if (get) {
        botName = `${get.value}`
      }
    }
    let _id = v4()
    if (
      force ||
      !(
        this.data?.status === BotStatusEnum.error &&
        this.data?.previousStatus !== BotStatusEnum.error &&
        this.data?.statusReason === subType
      )
    ) {
      if (!debug) {
        if (setError) {
          this.handleError(errorText)
        } else {
          this.handleWarn(errorText)
        }
      }
      this.errorsMap.set(subType, +new Date())

      const messageBotId = this.data?.parentBotId || this.botId
      const messageType = setError
        ? MessageTypeEnum.error
        : MessageTypeEnum.warning
      // The pair that actually errored, when the occurrence carried one. The
      // fallback is the bot's first configured pair, which used to be applied
      // unconditionally: on a multi-pair bot that made EVERY notification name
      // the bot's first pair regardless of which pair failed, so a row could
      // say `BTC-USDC` above a message about AIOZ (community #5069). Only a
      // caller with no symbol to give still lands on the fallback.
      //
      // `settings.pair` is NOT one shape across bot types: DCA/combo store an
      // ARRAY (`schema.ts` `pair: [RequiredString]`) but grid stores a plain
      // STRING (`botSettingsCommon` `pair: RequiredString`). Indexing `[0]`
      // therefore returned the first CHARACTER on every grid bot — `TONUSDT`
      // was reported as `T` — so use the same flatten idiom the user-stream
      // filter below already applies to this field.
      const symbol = _symbol ?? [this.data?.settings.pair ?? []].flat()[0]
      const exchange = this.data?.exchange

      // Re-raise backoff. The rate limit lives on the RAISE, not on the row:
      // consult a per-(bot, subType) cooldown and, while it is open, write the
      // occurrence into the hidden lane instead — the admin keeps a counted
      // record, the user gets at most one notification per backoff window.
      //
      // It exists because a row cannot rate-limit what does not reuse it. For a
      // `logMode: 'once'` subType the row now does hold (one visible row per
      // bot, `$inc`ed by every repeat) — but `coalesce` and `always` modes still
      // open a fresh row per window or per occurrence, and the terminal path has
      // no stable bot to key on at all, so every occurrence there is a first
      // occurrence. Those are the cases this gate covers, for conditions only
      // the user can fix (sign an exchange agreement, replace a dead API key,
      // lift a restriction).
      //
      // Historical note: this used to be the ONLY thing standing between the
      // user and a per-cycle notification, because `restoreFromRangeOrError()`
      // tombstoned the bot's messages and `$unset` their bucket on every
      // error→recover cycle, so even a `once` row was destroyed and rewritten as
      // a first occurrence. That clear has since been removed — it was also
      // deleting the user's only record of the condition (community #5041).
      //
      // Backoff rather than a fixed window for the usual reason: a condition the
      // user fixes is picked up quickly, one that is never fixed settles at an
      // hourly re-raise. Redis-backed, so the window is shared across bot
      // workers and survives a restart; fail-open, so a Redis blip re-raises.
      // `force` (user-initiated actions) is never suppressed.
      //
      // Keyed per (bot, subType) for a bot the user keeps — which is what makes
      // the window mean anything: the bot is the thing they are watching, and a
      // terminal deal or a per-contract refusal is not. See
      // {@link MainBot#buildCooldownKey} for why each of those keys on
      // something else instead.
      const perSymbol = !!symbol && isPerSymbolSubType(subType)
      const cooldownKey = this.buildCooldownKey(
        terminal,
        messageBotId,
        subType,
        symbol,
      )
      let raise = sendError
      if (raise && !force) {
        const cooldown = await errorRaiseBackoff.check(cooldownKey)
        raise = !cooldown.suppressed
      }

      // How many rows this occurrence is allowed to occupy — see
      // `getSubTypeLogPolicy`. This REPLACES the count-then-insert gate that used
      // to live here. That gate asked "does a live visible row already exist?",
      // which is the right question asked in a way that cannot hold: the answer
      // is stale the moment it returns, it read a failed query as "no" and wrote
      // anyway, and it filtered on `showUser:true` so no hidden row was ever
      // covered by it. Uniqueness is now the database's job
      // (`botMessageCoalesceKey`), and repeats become a `count` instead of a row.
      let policy = getSubTypeLogPolicy(subType, raise)
      if (
        !getSubTypeBehavior(subType)?.logMode &&
        (subType === 'Not enough balance' ||
          (subType === 'Uncategorized' && isMaxDeals))
      ) {
        // These two carried a bespoke "at most one per 24h" branch. Expressed as
        // a policy it is just a daily coalesce window, and an admin can now
        // change it without a deploy. The window is calendar-aligned where the
        // old branch was rolling — one row per UTC day rather than one per 24h
        // since the last — which is the only behaviour change here.
        policy = { mode: 'coalesce', windowMs: 24 * 60 * 60 * 1000 }
      }
      const bucket = logPolicyBucket(policy, time)
      // Immutable identity of the row, applied only when one is created.
      const onInsert = {
        userId: this.userId,
        botId: messageBotId,
        botType: this.data?.parentBotId
          ? this.botType === BotType.dca
            ? BotType.hedgeDca
            : BotType.hedgeCombo
          : this.botType,
        subType,
        showUser: raise,
        // A suppressed message is born dismissed: it is kept only so the admin
        // Bot Errors page can count it, and the tombstone TTL reaps it on age.
        isDeleted: !raise,
        paperContext: !!this.data?.paperContext,
        terminal,
        firstTime: time,
        created: new Date(),
      }
      // Refreshed on every occurrence, so a coalesced row reports the LATEST
      // state of the condition rather than a snapshot of the first time it fired.
      // `symbol` is the exception — see `onEveryCoalesced` below.
      const onEvery = {
        botName,
        type: messageType,
        message: messageToSet,
        fullMessage: message,
        time,
        symbol,
        exchange,
        updated: new Date(),
      }

      let firstOccurrence = true
      let savedId: string | null = null

      if (bucket === null) {
        const savedMessage = await this.messagesDb.createData({
          ...onInsert,
          ...onEvery,
        })
        if (savedMessage.status === StatusEnum.ok && savedMessage.data) {
          savedId = `${savedMessage.data._id}`
        }
      } else {
        const key = {
          userId: this.userId,
          botId: messageBotId,
          subType,
          showUser: raise,
          bucket,
          // A per-contract subType gets one row per contract, so the user is
          // told about each one they have to act on separately rather than
          // about whichever failed last.
          // `botMessageCoalesceKey` carries `symbol` for this to be insertable.
          ...(perSymbol ? { symbol } : {}),
        }
        // `symbol` is part of the row's position in `botMessageCoalesceKey`, so
        // it may only be written where it cannot MOVE the row. For a
        // per-contract subType it is in the filter above, so `$set`ting it can
        // only ever rewrite it to the value it already holds. For every other
        // subType the filter has no `symbol` — `$set`ting it there moves the row
        // inside a UNIQUE index, and a multi-pair bot's sibling children share
        // one `messageBotId` while holding separate `processError` mutexes (the
        // `@IdMute` id is the CHILD botId), so two of them can insert one row
        // each in the same window: the index tolerates that pair because their
        // symbols differ, and from then on every occurrence carrying the other
        // contract tried to move its row onto its sibling and died on E11000 —
        // in the upsert AND in the fold below, which re-used this same payload.
        // Production dropped 119 of the 240 occurrences in one hour that way
        // (spec 015). So pin it on insert instead: the row is labelled once,
        // with the contract the window actually opened on, and never moves.
        // Refreshing it was never right anyway — spec 007 §1.2.1 calls the
        // resulting silent re-labelling out as a defect in its own right.
        const { symbol: _movesTheRow, ...onEveryExceptSymbol } = onEvery
        const onEveryCoalesced = perSymbol ? onEvery : onEveryExceptSymbol
        // `$inc` makes "is this the first occurrence in this window?" a property
        // of the write itself rather than of a separate read: count===1 means
        // this call created the row. Nothing else can observe a different answer.
        const upserted = await this.messagesDb.updateData(
          key,
          {
            // `bucket` rides in $setOnInsert rather than the key spread so the
            // `always` path above can share `onInsert` without carrying a null.
            $setOnInsert: {
              ...onInsert,
              bucket,
              ...(perSymbol ? {} : { symbol }),
            },
            $set: onEveryCoalesced,
            $inc: { count: 1 },
          },
          true,
          false,
          true,
        )
        if (upserted.status === StatusEnum.ok && upserted.data) {
          savedId = `${upserted.data._id}`
          firstOccurrence = (upserted.data.count ?? 1) <= 1
        } else {
          // Two legs of the same bot can reach an unset key together and one
          // loses on E11000. The row it wanted now exists, so fold into it —
          // never re-raise, or a race would become the notification the whole
          // coalescing exists to prevent.
          firstOccurrence = false
          const folded = await this.messagesDb.updateData(key, {
            $set: onEveryCoalesced,
            $inc: { count: 1 },
          })
          if (folded.status === StatusEnum.notok) {
            this.handleWarn(
              `Cannot record bot message ${subType} | ${upserted.reason}`,
            )
          }
        }
      }

      // A REAL raise (never a suppressed one, or the window would slide forward
      // forever and the subType could never be raised again) opens or widens the
      // re-raise window. Recorded on the visible ROW, not on the alert below: a
      // row the user can see in the dashboard is the thing being rate-limited;
      // `canRaiseUserAlert` is a narrower, alert-only gate on top of it.
      const raisedToUser = !!savedId && raise && firstOccurrence
      if (raisedToUser && !force) {
        await errorRaiseBackoff.record(cooldownKey, messageToSet)
      }

      if (savedId && raisedToUser && (await this.canRaiseUserAlert(message))) {
        _id = savedId
        this.emit('bot message', {
          botName,
          _id,
          type: messageType,
          message: messageToSet,
          time,
          terminal,
          symbol,
          exchange,
          // Additive: lets the dashboard recognise e.g. a Quantitative Rules
          // cooldown warning without parsing the message text. No event rename.
          subType,
        })
        // The failing pair only when the caller named it, or the bot has a
        // single pair — never the `settings.pair[0]` fallback, which would
        // label a multi-pair bot's bot-level error with an unrelated coin.
        const pairs = [this.data?.settings.pair ?? []].flat()
        this.cbEmit(
          setError,
          messageToSet,
          _symbol ?? (pairs.length === 1 ? pairs[0] : undefined),
        )
      }
    }

    if (setError) {
      if (this.data) {
        const data = {
          statusReason: subType,
        }
        this.data = { ...this.data, ...data }
        this.updateData(data as any)
        this.emit('bot settings update', data)
      }
      this.setRangeOrError(BotStatusEnum.error)
    }
  }

  get isBitget() {
    return (
      this.data?.exchange === ExchangeEnum.bitget ||
      this.data?.exchange === ExchangeEnum.bitgetUsdm ||
      this.data?.exchange === ExchangeEnum.bitgetCoinm
    )
  }

  protected getErrorSubType(errorString: string): string {
    return getErrorSubType(errorString)
  }

  /**
   * Tell the user the engine refused, dropped or failed an action THEY asked
   * for. Every user-initiated method calls this at an early exit that would
   * otherwise only reach the log.
   *
   * Deliberately outside `handleErrors`/`processError`: those coalesce repeats
   * into one row per window (`Not enough balance` is one row per UTC day) and
   * back off re-raises, which is right for a condition the engine hits on its
   * own every cycle and wrong for a click — the second click was answered with
   * nothing. `force` only skipped the backoff, never the grouping. So this
   * writes one shown row per call, emits it at once, and never touches the
   * bot's status: a refused action is not a broken bot.
   *
   * Callers must only reach this from a user-initiated path (a click, an API
   * call, a start/stop), never from a per-tick loop.
   */
  async reportUserRefusal(
    reason: string,
    symbol?: string,
    type: MessageTypeEnum = MessageTypeEnum.warning,
  ): Promise<void> {
    if (this.ignoreErrors) {
      return
    }
    this.handleWarn(`User action refused | ${reason}`)
    await this.postUserNotice(reason, symbol, type, 'Bot warning')
  }

  /**
   * Write one shown bot message and emit it at once (the body of
   * {@link MainBot#reportUserRefusal}). Callers that are not a click must
   * rate-limit themselves; this groups nothing. Spec 248.
   */
  protected async postUserNotice(
    reason: string,
    symbol?: string,
    type: MessageTypeEnum = MessageTypeEnum.warning,
    event = 'Bot warning',
    subType?: string,
    deal?: string,
  ): Promise<void> {
    if (this.ignoreErrors || !this.shouldProceed()) {
      return
    }
    this.pushLogs(reason, 'warning')
    try {
      const time = Date.now()
      const notice: UserNotice = {
        userId: this.userId,
        botId: this.data?.parentBotId || this.botId,
        botType: this.data?.parentBotId
          ? this.botType === BotType.dca
            ? BotType.hedgeDca
            : BotType.hedgeCombo
          : this.botType,
        botName: this.data?.settings?.name,
        message: reason,
        type,
        symbol,
        exchange: this.data?.exchange,
        paperContext: !!this.data?.paperContext,
        // @ts-ignore grid settings carry no `type`
        terminal: this.data?.settings?.type === DCATypeEnum.terminal,
        ...(subType ? { subType } : {}),
      }
      this.botEventDb.createData({
        userId: this.userId,
        botId: this.botId,
        event,
        botType: this.botType,
        description: `Warning: ${reason}`,
        paperContext: !!this.data?.paperContext,
        symbol,
        type,
        ...(deal ? { deal } : {}),
      })
      const saved = await this.messagesDb.createData(
        userNoticeRow(notice, time),
      )
      const _id =
        saved?.status === StatusEnum.ok && saved.data
          ? `${saved.data._id}`
          : v4()
      this.emit('bot message', userNoticePayload(notice, _id, time))
    } catch (e) {
      this.handleWarn(
        `Cannot report refused user action | ${(e as Error)?.message ?? e}`,
      )
    }
  }

  /**
   * A webhook signal the bot's settings deliberately ignore. The semantics are
   * unchanged — the signal is still ignored — but the user is told why, through
   * the ordinary backoff and log policy (signals can arrive every bar).
   */
  reportIgnoredWebhookSignal(reason: string, symbol?: string) {
    this.handleLog(`Webhook signal ignored | ${reason}`)
    return this.processError(
      this.botId,
      webhookSignalIgnored,
      // @ts-ignore grid settings carry no `type`
      this.data?.settings?.type === DCATypeEnum.terminal,
      false,
      true,
      reason,
      Date.now(),
      reason,
      false,
      symbol,
    )
  }

  /**
   * Prepare message
   *
   * Send it via socket to subscribers
   *
   * Log message
   *
   * @param {Error | string} e Error instance
   * @param {string} method Method on which error was received
   * @param {string} [step] Step of the method
   * @param {boolean} [setError] Set error status to the bot. Default = true
   */

  async handleErrors(
    e: Error | string,
    method: string,
    step?: string,
    setError = true,
    sendError = true,
    setEvent = true,
    // Propagated to processError: when true the error is always reported to
    // the user, even if a same-subType message is already active/throttled.
    force = false,
    // The pair this occurrence failed on, propagated to processError so the
    // notification names it instead of the bot's first configured pair.
    symbol?: string,
  ): Promise<void> {
    if (this.ignoreErrors) {
      return
    }
    const errorString =
      typeof e === 'string' ? e : (e?.message ?? 'Unknown error')
    // An order held out of the price band (spec 264) comes back to callers
    // that send with `returnError` as a refusal string. It is waiting for the
    // price, already noticed once by `noticeHeldOutOfBand`, and must never put
    // the bot in error or write an error row.
    if (isHeldOutOfBandReason(errorString)) {
      this.handleDebug(`Not reported, order held for the price: ${errorString}`)
      return
    }
    // The rest of the position is being closed by another order right now.
    // `reportAfterRunningRemainder` tells the user if it ends short. Spec `541`.
    if (this.runningRemainderRefusals?.has(errorString)) {
      this.handleDebug(`Not reported, remainder running: ${errorString}`)
      return
    }
    // @ts-ignore
    const terminal = this.data?.settings.type === DCATypeEnum.terminal
    const message = `${
      !terminal ? `Bot ${this.botId} ` : ''
    }Reason ${errorString} ${method ? `Method ${method}` : ''} ${
      step ? `Step ${step}` : ''
    }`
    let messageToSet = errorString
    const time = new Date().getTime()
    const subType = this.getErrorSubType(errorString)

    // Binance's price-band refusal is reported where the order is held: one
    // `Order waiting for price` (a take profit: `Position left open`) notice
    // per held level (`noticeHeldOutOfBand`). Here, per refusal and under
    // `Order params`, it would put the bot in error on every retry.
    if (message.indexOf('PERCENT_PRICE') !== -1) {
      return
    }

    // Count this occurrence against its classification rule (once per real
    // error) so the admin page shows a meaningful fire count. No-op when the
    // subType came from the static errorDict rather than a DB rule.
    noteErrorRuleHit(errorString)

    // Dynamic message normalisation that cannot be expressed as a static
    // userMessage: strip our internal "Indicators error: " prefix so the user
    // sees the underlying indicator message.
    if (subType === indicatorsError) {
      messageToSet = messageToSet.replace('Indicators error: ', '')
    }

    // Data-driven per-subType behaviour (boterrorsubtypes, admin-managed):
    // whether the error is shown to the user, whether it flips the bot into an
    // error state, and an optional user-facing message rewrite. This replaces
    // the previously-hardcoded per-subType branches (exchangeProblems /
    // orderPrice / orderProcessing / futuresPosition / exchangeRateLimit /
    // exchangeRules / exchangeOrdersLimits / apiError …). FAIL-SAFE: an
    // unclassified subType keeps today's defaults (shown, errors bot, raw
    // message) — only explicitly-classified subTypes deviate.
    //
    // Leverage-misconfig surfaces as the benign 'Futures position' subType but
    // IS user-actionable, so it must stay a visible hard error. Exclude it from
    // the data-driven path (treat as unclassified) so it keeps the defaults.
    const isLeverageFuturesPos =
      subType === futuresPosition &&
      errorString.toLowerCase().indexOf('leverage') !== -1
    const behavior = isLeverageFuturesPos ? null : getSubTypeBehavior(subType)
    if (behavior) {
      if (behavior.errorsBot === false) {
        setError = false
      }
      if (behavior.showUser === false) {
        sendError = false
        setEvent = false
      }
      if (behavior.userMessage) {
        messageToSet = behavior.userMessage
      }
    }
    // Worded like a builder refusal, but ours to fix: never tell the user to
    // re-approve (that is what the builder-fee subType's message says).
    if (isBuilderWalletUnfunded(errorString)) {
      messageToSet = BUILDER_WALLET_UNFUNDED_USER_MESSAGE
    }

    const type = setError ? MessageTypeEnum.error : MessageTypeEnum.warning
    if (setEvent) {
      this.botEventDb
        .createData({
          userId: this.userId,
          botId: this.botId,
          event: `Bot ${setError ? 'error' : 'warning'}`,
          botType: this.botType,
          description: `${setError ? 'Error' : 'Warning'}: ${messageToSet}`,
          paperContext: !!this.data?.paperContext,
          ...(symbol ? { symbol } : {}),
          type,
        })
        .then((res) => {
          if (res.status === StatusEnum.ok) {
            if (type !== MessageTypeEnum.warning) {
              const update = { showErrorWarning: type }
              this.updateData(update)
              this.emit('bot settings update', update)
            }
          }
        })
    }

    this.processError(
      this.botId,
      subType,
      terminal,
      setError,
      sendError,
      message,
      time,
      messageToSet,
      force,
      symbol,
    )
  }

  // `protected`, not `private`: spec 015 §7.2's isFeeSizingRejection
  // (dcaHelper.ts) is a subclass method that needs to compose this with
  // isNotionalReason. No behavior change — same body, wider visibility.
  protected isErrorNotEnoughBalance(errorString: string): boolean {
    return matchesNotEnoughBalance(errorString)
  }

  /** Is this the one re-send {@link fundedBuyBackRetries} allows? */
  protected isFundedBuyBackRetry(
    order: Pick<Order, 'dealId' | 'clientOrderId'>,
  ): boolean {
    return (
      !!order.dealId &&
      !!this.fundedBuyBackRetries?.has(order.dealId) &&
      order.clientOrderId.includes('D-SR')
    )
  }

  @IdMute(mutex, (botId: string) => `checkNotEnoughBalanceErrors${botId}`)
  async checkNotEnoughBalanceErrors(_botId: string) {
    if (
      !this.data ||
      !this.data.notEnoughBalance ||
      !this.data.notEnoughBalance.orders
    ) {
      return
    }
    let needUpdate = this.discardStaleNotEnoughBalanceKeys()
    const isThresholdBypassed = Object.values(
      this.data.notEnoughBalance.orders,
    ).some((v) => v >= this.notEnoughBalanceThreshold)
    if (
      !isThresholdBypassed &&
      (this.data.notEnoughBalance.thresholdPassed ||
        this.data.notEnoughBalance.thresholdPassedTime !== 0)
    ) {
      this.handleLog(
        `${this.notEnoughBalanceLogPrefix} Reset not enough balance errors`,
      )
      this.data.notEnoughBalance.thresholdPassed = false
      this.data.notEnoughBalance.thresholdPassedTime = 0
      needUpdate = true
    }
    if (
      isThresholdBypassed &&
      (!this.data.notEnoughBalance.thresholdPassed ||
        this.data.notEnoughBalance.thresholdPassedTime === 0)
    ) {
      this.handleLog(
        `${this.notEnoughBalanceLogPrefix} Not enough balance errors threshold passed, set thresholdPassed to true`,
      )
      this.data.notEnoughBalance.thresholdPassed = true
      this.data.notEnoughBalance.thresholdPassedTime = +new Date()
      // Persist + broadcast this transition too. It previously relied on the
      // caller's earlier `updateData` happening to flush the same mutated
      // object, so the arming edge was never announced to subscribers the way
      // the disarming edge was.
      needUpdate = true
    }
    if (needUpdate) {
      this.updateData({
        notEnoughBalance: this.data.notEnoughBalance,
      })
      this.emit('bot settings update', {
        notEnoughBalance: {
          thresholdPassed: this.data.notEnoughBalance.thresholdPassed,
        },
      })
    }
  }

  /**
   * Counters written under an older key scheme can never be matched by the
   * current one, so they would sit in the doc forever (and keep
   * `thresholdPassed` latched on evidence that no longer applies). Drops them.
   * Returns true when it changed the doc; the caller persists it.
   *
   * Run on every READ of the counters too, not only on the next refusal: a bot
   * not refused since the v2 scheme shipped still carried its v1 grid keys
   * (`<price without dot>@<side>`, e.g. `9072@SELL`), which the balance-change
   * retry could not resolve to a pair and logged on every balance change.
   */
  private discardStaleNotEnoughBalanceKeys(): boolean {
    const nb = this.data?.notEnoughBalance
    if (!nb || nb.keyVersion === notEnoughBalanceKeyVersion) {
      return false
    }
    const unlatched = !!nb.thresholdPassed
    nb.orders = {}
    nb.refusedRequired = {}
    nb.refusedRequiredMax = {}
    nb.clearedOnBalanceAt = {}
    nb.thresholdPassed = false
    nb.thresholdPassedTime = 0
    nb.keyVersion = notEnoughBalanceKeyVersion
    if (unlatched) {
      this.emit('bot settings update', {
        notEnoughBalance: { thresholdPassed: false },
      })
    }
    return true
  }

  /**
   * Counter key for the not-enough-balance guard.
   *
   * Keyed on the RESOURCE that is actually exhausted — the (asset, side) pair —
   * not on the individual order. A spot balance is shared by every deal and
   * every grid level on that symbol, so if one sell is unfundable they all are.
   *
   * The previous scheme included `order.price`, which defeated the guard
   * entirely: ~88% of spot orders are MARKET and carry the live market price,
   * so consecutive retries each landed on a fresh counter starting at 0 and
   * never reached `notEnoughBalanceThreshold`. Measured on prod, that was 3.3
   * attempts per key against a threshold of 10 — 75% of retries reached the
   * exchange with the guard permanently disarmed. It also made the map
   * unbounded (one entry per price tick ever seen; one prod bot held 1,110
   * keys accumulated over 10 months).
   *
   * Blocking is still gated on a real balance check at the call site, so
   * collapsing distinct orders onto one counter cannot wrongly reject a
   * fundable order — it only decides when the check is worth doing.
   */
  private getNotEnoughOrdersIdByOrder(order: Order) {
    const key = `${order.symbol}@${order.side}`
    // Spec 338: a close has its own guard. Refused grid and DCA orders say
    // nothing about whether the close can be paid for, and held it back with
    // the funds in place. A reduce-funds order is typed dealTP, but it is not
    // the deal's close.
    return order.typeOrder === TypeOrderEnum.dealTP && !order.reduceFundsId
      ? `${key}@close`
      : key
  }

  /**
   * Record the size of an order the VENUE refused for funds, per counter key,
   * keeping BOTH ends of the refused range: the smallest seen (what to
   * suppress) and the largest (what it takes to clear). See
   * `notEnoughBalance.refusedRequired` / `refusedRequiredMax`.
   */
  private noteRefusedRequired(id: string, order: Order) {
    if (!this.data?.notEnoughBalance) {
      return
    }
    const required = this.requiredForOrder(order)
    if (!Number.isFinite(required) || required <= 0) {
      return
    }
    if (!this.data.notEnoughBalance.refusedRequired) {
      this.data.notEnoughBalance.refusedRequired = {}
    }
    if (!this.data.notEnoughBalance.refusedRequiredMax) {
      this.data.notEnoughBalance.refusedRequiredMax = {}
    }
    const prevMin = this.data.notEnoughBalance.refusedRequired[id]
    const prevMax = this.data.notEnoughBalance.refusedRequiredMax[id]
    const newMin = prevMin === undefined || required < prevMin
    const newMax = prevMax === undefined || required > prevMax
    if (!newMin && !newMax) {
      return
    }
    if (newMin) {
      this.data.notEnoughBalance.refusedRequired[id] = required
    }
    if (newMax) {
      this.data.notEnoughBalance.refusedRequiredMax[id] = required
    }
    this.updateData({
      notEnoughBalance: this.data.notEnoughBalance,
    })
  }

  /** Last spec 418 clear per counter key, epoch ms. Memory only: a restart
   *  forgets it, which costs at most one extra clear. */
  private balanceChangeClearedAt: Map<string, number> = new Map()
  /** Keys whose pair could not be resolved, warned about once each. */
  private balanceChangeUnresolved: Set<string> = new Set()
  /** Keys the venue refused again since this bot last cleared them on a
   *  balance change. A key already cleared once is cleared again only after
   *  a new refusal: some venues report the same balance every minute, and a
   *  refusal the balance does not explain (e.g. margin on futures) would
   *  otherwise be cleared on every report. */
  private refusedSinceBalanceClear: Set<string> = new Set()

  /**
   * Spec 418. The account's free balance of `asset` was written.
   *
   * 1. Every refused key that spends `asset` and that `free` can now pay for
   *    loses its not-enough-balance cooldown, so the engine's next attempt
   *    for it reaches the venue instead of being answered from the window
   *    (5 to 60 min).
   * 2. Every DCA / combo level held for a balance retry (spec 271) that
   *    spends `asset` and that `free` can pay for is made due now, and the
   *    retry pass runs at once instead of at the level's own back-off.
   *
   * 3. A spot grid sell given up for lack of coins (spec 434 §2) is
   *    sent the same way, nearest the price first, as far as `free` reaches.
   *
   * On a Binance credits account every change lands on the BNFCR row, which no
   * order spends: it stands for the quotes its margin pays for (spec 513).
   *
   * Only the windows move. The counter, the refused sizes and
   * `thresholdPassed` stay until an order actually succeeds, exactly as
   * before. A signal-driven close is not sent from here: it waits for its
   * next signal, which now reaches the venue.
   */
  protected async onAccountBalanceChanged(asset: string, free: number) {
    if (!this.data) {
      return
    }
    if (asset === 'BNFCR' && this.futures && !this.coinm) {
      for (const quote of ['USDT', 'USDC']) {
        await this.onAccountBalanceChanged(quote, free)
      }
      return
    }
    if (this.discardStaleNotEnoughBalanceKeys()) {
      this.updateData({ notEnoughBalance: this.data.notEnoughBalance })
    }
    const nb = this.data.notEnoughBalance
    const now = Date.now()
    // Asked only once a refused key or held level spends `asset`. On pooled
    // futures this is a venue call (getMarginAvailableUsd), and a funding
    // settlement writes every futures account's balance in the same second:
    // asked eagerly, every bot on every account called the venue at once and
    // drained the connector node's shared request-weight budget for ~20 min,
    // parking every other user's orders on that node behind it.
    // Asked once per wallet (spec 520); every other venue has just one.
    const perWallet = this.data.exchange === ExchangeEnum.hyperliquidLinear
    const spendableByWallet = new Map<string, Promise<number>>()
    const spendable = (symbol: string) => {
      const wallet = perWallet ? walletOfSymbol(symbol) : ''
      let answer = spendableByWallet.get(wallet)
      if (!answer) {
        answer = (async () =>
          this.spendableForNotEnoughBalance(
            asset,
            perWallet ? await this.storedFreeFor(asset, symbol, free) : free,
          ))()
        spendableByWallet.set(wallet, answer)
      }
      return answer
    }
    // Spec 489: asked last, so only when our figure already covers the key.
    const venueCovers = async (
      key: string,
      symbol: string,
      side: string,
      required = 0,
    ) => {
      const limit = await this.venueSpotBuyLimit(symbol, side, now)
      return (
        limit === null ||
        (required <= limit && this.clearsRefusedConstraint(key, limit))
      )
    }
    const recent = (k: string) =>
      now - (this.balanceChangeClearedAt.get(k) ?? 0) <
      balanceChangeClearMinGapMs
    const cleared = new Set<string>()
    let stamped = false
    const clearKey = async (key: string) => {
      if (cleared.has(key)) {
        return
      }
      cleared.add(key)
      this.balanceChangeClearedAt.set(key, now)
      this.refusedSinceBalanceClear.delete(key)
      await notEnoughBalanceBackoff.clear([this.botId, key])
      if (nb) {
        nb.clearedOnBalanceAt = {
          ...(nb.clearedOnBalanceAt ?? {}),
          [key]: now,
        }
        stamped = true
      }
      this.handleLog(
        `${this.notEnoughBalanceLogPrefix} Balance of ${asset} is now ${free}; cooldown cleared for ${key}`,
      )
    }

    for (const key of Object.keys(nb?.orders ?? {})) {
      const [symbol, side] = key.split('@')
      if (side !== OrderSideEnum.buy && side !== OrderSideEnum.sell) {
        continue
      }
      const info = await this.getExchangeInfo(symbol).catch(() => null)
      if (!info?.baseAsset?.name || !info?.quoteAsset?.name) {
        if (!this.balanceChangeUnresolved.has(key)) {
          this.balanceChangeUnresolved.add(key)
          this.handleWarn(
            `${this.notEnoughBalanceLogPrefix} cannot resolve the assets of ${symbol}; ${key} keeps its cooldown on balance changes`,
          )
        }
        continue
      }
      if (
        this.spendsAsset(side, info.baseAsset.name, info.quoteAsset.name) !==
          asset ||
        recent(key) ||
        (this.balanceChangeClearedAt.has(key) &&
          !this.refusedSinceBalanceClear.has(key)) ||
        !this.clearsRefusedConstraint(key, await spendable(symbol)) ||
        !(await venueCovers(key, symbol, side)) ||
        // The venue read can take a while: the key may be gone by now, or
        // cleared by a later balance change.
        this.data?.notEnoughBalance?.orders?.[key] === undefined ||
        recent(key)
      ) {
        continue
      }
      await clearKey(key)
    }

    // Levels held for a balance retry (spec 271).
    const held = this.marketClosedOrders
    const balanceHeld = this.balanceHeldLevels
    let due = 0
    let committed = 0
    if (held?.size && balanceHeld?.size) {
      for (const [levelKey, order] of held) {
        if (!balanceHeld.has(levelKey)) {
          continue
        }
        if (
          this.spendsAsset(order.side, order.baseAsset, order.quoteAsset) !==
            asset ||
          recent(`level:${levelKey}`) ||
          !(this.requiredForOrder(order) <= (await spendable(order.symbol)))
        ) {
          continue
        }
        const nbKey = this.getNotEnoughOrdersIdByOrder(order)
        if (
          !this.clearsRefusedConstraint(nbKey, await spendable(order.symbol))
        ) {
          // The cooldown would answer the retry, and a refusal from it would
          // only lengthen this level's back-off.
          continue
        }
        if (
          !(await venueCovers(
            nbKey,
            order.symbol,
            order.side,
            this.requiredForOrder(order),
          )) ||
          // Released, replaced or sent while the venue was being asked.
          this.marketClosedOrders?.get(levelKey) !== order ||
          !this.balanceHeldLevels?.has(levelKey) ||
          recent(`level:${levelKey}`)
        ) {
          continue
        }
        if (nb?.orders?.[nbKey] !== undefined) {
          await clearKey(nbKey)
        }
        this.balanceChangeClearedAt.set(`level:${levelKey}`, now)
        ;(this.marketClosedDueAt ??= new Map()).set(levelKey, now)
        committed += this.requiredForOrder(order)
        due++
      }
    }

    // Grid sells given up for lack of coins (spec 434 §2).
    const waiting = [...(this.fundsWaitingLevels ?? [])]
      .filter(
        ([, o]) =>
          this.spendsAsset(o.side, o.baseAsset, o.quoteAsset) === asset,
      )
      .sort(([, a], [, b]) => +a.origPrice - +b.origPrice)
    for (const [levelKey, order] of waiting) {
      const available = await spendable(order.symbol)
      const required = this.requiredForOrder(order)
      const nbKey = this.getNotEnoughOrdersIdByOrder(order)
      if (
        !(committed + required <= available) ||
        !this.clearsRefusedConstraint(nbKey, available)
      ) {
        await RefusalGiveUp.lowerFree(this.botId, order, available)
        continue
      }
      committed += required
      if (nb?.orders?.[nbKey] !== undefined) {
        await clearKey(nbKey)
      }
      // No timer to fall back on, so a level sent moments ago is put off to
      // the end of the gap instead of skipped.
      const levelId = `level:${levelKey}`
      const at = recent(levelId)
        ? (this.balanceChangeClearedAt.get(levelId) ?? 0) +
          balanceChangeClearMinGapMs
        : now
      this.balanceChangeClearedAt.set(levelId, at)
      this.fundsWaitingLevels?.delete(levelKey)
      ;(this.marketClosedOrders ??= new Map()).set(levelKey, order)
      ;(this.marketClosedDueAt ??= new Map()).set(levelKey, at)
      due++
    }
    if (stamped && nb) {
      this.updateData({ notEnoughBalance: nb })
    }
    if (due) {
      this.handleLog(
        `${this.notEnoughBalanceLogPrefix} Balance of ${asset} is now ${free}; sending ${due} held order(s) again`,
      )
      this.scheduleMarketClosedRetry(this.botId, 0)
    }
  }

  /** Spec 520. The free amount of `asset` an order on `symbol` can use, from
   *  the stored row; `free`, the account's total, when that is unknown. */
  private async storedFreeFor(asset: string, symbol: string, free: number) {
    const row = (await this.checkAssets(true, false, true))?.get(asset)
    return row?.wallets ? (balanceForSymbol(row, symbol)?.free ?? free) : free
  }

  /** The asset an order on this side spends. Same rule as
   *  `getAssetBalanceAndRequiredByOrder`. */
  private spendsAsset(side: string, base: string, quote: string) {
    return this.futures
      ? this.coinm
        ? base
        : quote
      : side === OrderSideEnum.buy
        ? quote
        : base
  }

  /**
   * May a success of `amount` retire the not-enough-balance guard for `id`?
   *
   * Only if it is at least as big as the LARGEST order the venue has refused on
   * this key. `getNotEnoughOrdersIdByOrder` collapses a whole (symbol, side)
   * onto one counter, so the counter can be held up entirely by one big order
   * while small ones on the same key fill normally — and on a combo bot they
   * do, every few minutes.
   *
   * This used to read the SMALLEST refused size instead, which screens out
   * nothing once a small order has been refused even once: on prod bot
   * 6a38fb59a1fdb25024d5a497 the floor sat at 36.77 USD (a grid order refused
   * during a dip) while the order actually being refused needed 262.47 USD, so
   * every ordinary ~37 USD grid fill wiped the counter AND the cooldown. The
   * guard re-armed and was wiped again six times in six hours while the same
   * SOL-USD recovery order was refused on a loop for 17 days.
   */
  private clearsRefusedConstraint(id: string, amount: number) {
    const refusedMax = this.data?.notEnoughBalance?.refusedRequiredMax?.[id]
    return refusedMax === undefined || amount >= refusedMax
  }

  @IdMute(mutex, (order: Order) => `notEnoughBalance${order.botId}`)
  private async updateNotEnoughBalanceErrors(
    order: Order,
    inc = 1,
    reset = false,
  ) {
    if (!this.data) {
      return
    }
    const id = this.getNotEnoughOrdersIdByOrder(order)
    if (!this.data.notEnoughBalance) {
      this.data.notEnoughBalance = {
        orders: {},
        thresholdPassed: false,
        thresholdPassedTime: 0,
      }
    }
    if (!this.data.notEnoughBalance.orders) {
      this.data.notEnoughBalance.orders = {}
    }
    this.discardStaleNotEnoughBalanceKeys()
    if (!this.data.notEnoughBalance.orders[id] && inc > 0) {
      this.data.notEnoughBalance.orders[id] = 0
    }
    this.data.notEnoughBalance.orders[id] += inc
    if (inc > 0) {
      this.refusedSinceBalanceClear.add(id)
    }
    // Cap the counter. It is a trip-wire, not a tally: without a ceiling a
    // stuck order reaches five figures (16,987 was observed on prod), and the
    // `-1` decrement on a recovered balance would then need thousands of
    // successes to fall back under the threshold — the guard could never
    // disarm itself.
    if (
      this.data.notEnoughBalance.orders[id] >
      this.notEnoughBalanceThreshold + 1
    ) {
      this.data.notEnoughBalance.orders[id] = this.notEnoughBalanceThreshold + 1
    }
    if (this.data.notEnoughBalance.orders[id] <= 0 || reset) {
      delete this.data.notEnoughBalance.orders[id]
      // The constraint is gone (an order filled, or the balance covered it), so
      // drop the cooldown too — the next shortfall should start a fresh window
      // at `minMs` rather than resume a wide one. The refused size goes with
      // it: it only describes the constraint that just cleared.
      if (this.data.notEnoughBalance.refusedRequired) {
        delete this.data.notEnoughBalance.refusedRequired[id]
      }
      if (this.data.notEnoughBalance.refusedRequiredMax) {
        delete this.data.notEnoughBalance.refusedRequiredMax[id]
      }
      if (this.data.notEnoughBalance.clearedOnBalanceAt) {
        delete this.data.notEnoughBalance.clearedOnBalanceAt[id]
      }
      notEnoughBalanceBackoff.clear([this.botId, id])
    }
    this.updateData({
      notEnoughBalance: this.data.notEnoughBalance,
    })
    this.checkNotEnoughBalanceErrors(this.botId)
  }

  /**
   * Forget the not-enough-balance evidence for `symbol`, both sides, ahead of
   * a USER-initiated re-send (restart deal). The cooldown is there to stop the
   * engine re-asking the venue on its own; a user who has just added funds and
   * asks for the orders again is new information. Left in place, the cooldown
   * answered the restart from its own cache for up to `maxMs` and reported
   * "Not enough balance" next to a free balance far above the order size.
   * Automatic retries are untouched: if the venue still refuses, the counter
   * re-arms the guard exactly as on a first shortfall.
   */
  protected async clearNotEnoughBalanceForSymbol(symbol: string) {
    await this.clearNotEnoughBalanceGuards(symbol, [
      undefined,
      TypeOrderEnum.dealTP,
    ])
  }

  /**
   * Spec 338. The same for a close the user asks for, on the close guard
   * alone: it must not release the pair's other held orders.
   */
  protected async clearNotEnoughBalanceForClose(symbol: string) {
    // The cooldown only answers an order whose counter tripped, so there is
    // nothing to clear without one: a close never waits on Redis for this.
    for (const side of [OrderSideEnum.buy, OrderSideEnum.sell]) {
      const order = {
        symbol,
        side,
        typeOrder: TypeOrderEnum.dealTP,
        botId: this.botId,
      } as Order
      const id = this.getNotEnoughOrdersIdByOrder(order)
      if (this.data?.notEnoughBalance?.orders?.[id] !== undefined) {
        this.handleLog(
          `${this.notEnoughBalanceLogPrefix} Reset not enough balance guard for ${id} on user close`,
        )
        await this.updateNotEnoughBalanceErrors(order, 0, true)
      }
    }
  }

  private async clearNotEnoughBalanceGuards(
    symbol: string,
    types: (TypeOrderEnum | undefined)[],
  ) {
    for (const { side, typeOrder } of [
      OrderSideEnum.buy,
      OrderSideEnum.sell,
    ].flatMap((side) => types.map((typeOrder) => ({ side, typeOrder })))) {
      const order = { symbol, side, typeOrder, botId: this.botId } as Order
      const id = this.getNotEnoughOrdersIdByOrder(order)
      const nb = this.data?.notEnoughBalance
      if (
        nb?.orders?.[id] !== undefined ||
        nb?.refusedRequired?.[id] !== undefined ||
        nb?.refusedRequiredMax?.[id] !== undefined
      ) {
        this.handleLog(
          `${this.notEnoughBalanceLogPrefix} Reset not enough balance guard for ${id} on user request`,
        )
        await this.updateNotEnoughBalanceErrors(order, 0, true)
      } else {
        await notEnoughBalanceBackoff.clear([this.botId, id])
      }
    }
  }

  /**
   * Spec 313. Called for a refused order before it is reported. A bot that
   * answers `true` takes the refusal as "the position this close was meant
   * to reduce is already flat" and ends the close itself, so the refusal is
   * not reported to the user and does not put the bot into error. Default:
   * every refusal is reported, as before.
   */
  protected async closeRefusedOnFlatPosition(
    _order: Order,
    _reason: string,
  ): Promise<boolean> {
    return false
  }

  /**
   * Prepare order message
   *
   * Send it via socket to subscribers
   *
   * Log message
   *
   * @param {Error | string} e Error instance
   * @param {boolean} [setError] Set error status to the bot. Default = true
   */

  async handleOrderErrors(
    e: Error | string,
    order: Order,
    method: string,
    step?: string,
    setError = true,
    sendError = true,
    // False when the refusal is held for a retry and already told to the
    // user once per pair: no bot event per refusal.
    setEvent = true,
  ): Promise<void> {
    const errorString = typeof e === 'string' ? e : e.message
    // A manual add/reduce-funds order carries addFundsId / reduceFundsId;
    // automatic DCA orders don't. Such a user-initiated failure must always
    // be reported, never collapsed into an existing same-subType message.
    const isManualFunds = !!(order.addFundsId || order.reduceFundsId)
    if (!this.isErrorNotEnoughBalance(errorString)) {
      return this.handleErrors(
        e,
        method,
        step,
        setError,
        sendError,
        setEvent,
        isManualFunds,
        order.symbol,
      )
    }
    this.updateNotEnoughBalanceErrors(order)
    this.markGridOrderStuck(order)
    // Name the pair and the deal: a multi-pair bot's alert otherwise does not
    // say which deal is short of funds.
    const where = [order.symbol, order.dealId ? `deal ${order.dealId}` : '']
      .filter(Boolean)
      .join(', ')
    let message = `Not enough balance${where ? ` (${where})` : ''} Order id: ${order.clientOrderId}, side: ${
      order.side === 'BUY' ? 'buy' : 'sell'
    }, price - ${order.price} , order type: ${
      order.typeOrder === TypeOrderEnum.dealRegular
        ? 'DCA'
        : order.typeOrder === TypeOrderEnum.dealStart
          ? 'deal base order'
          : order.typeOrder === TypeOrderEnum.dealTP
            ? 'deal close'
            : order.typeOrder === TypeOrderEnum.regular
              ? 'grid order'
              : order.typeOrder === TypeOrderEnum.stop
                ? 'grid close'
                : order.typeOrder === TypeOrderEnum.stab
                  ? 'stabilization order'
                  : order.typeOrder === TypeOrderEnum.dealGrid
                    ? 'deal grid order'
                    : 'grid base order'
    }`
    // @ts-ignore
    const terminal = this.data?.settings.type === DCATypeEnum.terminal
    const time = new Date().getTime()
    const subType = 'Not enough balance'
    const { asset, balance, required, note } =
      await this.getAssetBalanceAndRequiredByOrder(order)
    // Report what the venue will actually let the bot commit. On a pooled
    // account the wallet quantity is not that number, and printing it is how
    // this message came to read "free - 50 USD" on an order the venue had just
    // refused for insufficient funds. A live Bybit spot buy states the venue's
    // own limit (spec 489). Every other venue states the stored figure.
    const free =
      (await this.venueSpotBuyLimit(order.symbol, order.side)) ??
      (await this.spendableForNotEnoughBalance(asset, balance?.free ?? 0))
    message = `${message}, balance total - ${
      (balance?.free ?? 0) + (balance?.locked ?? 0)
    } ${asset}, free - ${free} ${asset}, required - ${required} ${asset}${note ?? ''}`
    // `errorString` is the venue's own refusal (it matched a venue wording
    // above). Quote it: the figures before it are our stored balance row,
    // which can disagree with what the venue counts as spendable.
    message = `${message}, exchange reply - ${errorString}`
    // Spec 396: say on the deal itself which of its orders is refused. Not
    // awaited: an explanation must never hold up the order path.
    if (setError && order.typeOrder !== TypeOrderEnum.stab) {
      this.markDealOrderBlocked(order, message, subType).catch(() => undefined)
    }
    if (order.typeOrder !== TypeOrderEnum.stab) {
      if (setError || sendError) {
        this.botEventDb
          .createData({
            userId: this.userId,
            botId: this.botId,
            event: 'Order error',
            botType: this.botType,
            description: `Error: ${message}`,
            paperContext: !!this.data?.paperContext,
            type: MessageTypeEnum.error,
            deal: order.dealId,
            symbol: order.symbol,
          })
          .then((res) => {
            if (res.status === StatusEnum.ok) {
              const update = { showErrorWarning: MessageTypeEnum.error }
              this.updateData(update)
              this.emit('bot settings update', update)
            }
          })
      }
      this.processError(
        this.botId,
        subType,
        terminal,
        setError,
        sendError,
        message,
        time,
        message,
        isManualFunds,
        order.symbol,
      )
    }
  }
  pushLogs(message: string, type: (typeof this.lastLogs)[0]['type'] = 'info') {
    this.lastLogs.push({ message, time: +new Date(), type })
    if (this.lastLogs.length > maxLogs) {
      this.lastLogs.shift()
    }
  }
  /**
   * Log message
   * @param {string} log Message to log
   */

  _handleLog(type: 'info' | 'debug' | 'warn' | 'error', log: string): void {
    if (this.log) {
      logger[type](
        `${loggerPrefix} Bot (${this.botType}) ${this.botId}${
          this.data?.parentBotId ? ` (${this.data.parentBotId})` : ''
        } | ${log}`,
      )
      this.pushLogs(log)
    }
  }

  handleLog(log: string): void {
    this._handleLog('info', log)
  }

  handleWarn(log: string): void {
    this._handleLog('warn', log)
  }

  handleDebug(log: string): void {
    this._handleLog('debug', log)
  }

  handleError(log: string): void {
    this._handleLog('error', log)
  }

  /**
   * Emit updates to {@link MainBot#ioUpdate}
   *
   * @param {string} event Event name
   * @param {any} data Data to send
   */

  @IdMute(mutexEmit, (botId: string) => `${botId}emit`)
  emit(event: string, data: any) {
    if (data.stats && event === 'bot sends settings') {
      data = { ...data }
      delete data.stats
    }
    const fullData = {
      botId: this.botId,
      parentBotId: this.data?.parentBotId,
      data,
      botType: this.botType,
      paperContext: !!this.data?.paperContext,
    }
    if (event === 'bot message') {
      fullData.botId = this.data?.parentBotId || this.botId
      fullData.botType = this.data?.parentBotId
        ? this.botType === BotType.dca
          ? BotType.hedgeDca
          : BotType.hedgeCombo
        : this.botType
    }
    this.redisDb?.publish(
      `${liveupdate}${this.userId}`,
      JSON.stringify({ data: fullData, event: eventMap[event] ?? event }),
    )
  }

  async updateUserProfitStep() {
    const userData = await this.getUser()
    if (
      userData &&
      !userData.onboardingSteps.earnProfit &&
      !this.data?.paperContext
    ) {
      userData.onboardingSteps.earnProfit = true
      updateUserSteps(this.userId, 'earnProfit')
    }
  }

  get isKraken() {
    return (
      this.data?.exchange === ExchangeEnum.kraken ||
      this.data?.exchange === ExchangeEnum.krakenUsdm ||
      this.data?.exchange === ExchangeEnum.krakenCoinm
    )
  }

  /**
   * Redis price channels for these pairs. Always the display pair, never the
   * Hyperliquid wire code: websocket-connector publishes `trade@` by display
   * pair (it translates wire codes internally), so a channel keyed by wire
   * code (`BTC@hyperliquidLinear`, `xyz:NVDA@hyperliquidLinear`) has no
   * publisher and the bot never ticks. Same fix as the candle channel in
   * indicators/service.ts.
   */
  async redisSubKeys(pairs: string[]) {
    return pairs.map(
      (p) =>
        `trade@${p}@${removePaperFormExchangeName(
          this.data?.exchange ?? ExchangeEnum.binance,
        )}`,
    )
  }

  // ---------------------------------------------------------------------------
  // Funding fees
  //
  // The funding store (keyed by the real exchange + universal symbol) is the
  // source of truth; FundingStream pub/sub is only a wake-up. Subclasses react
  // in `onFundingNotify` — Grid per-bot, DCA/Combo per open deal. Catch-up after
  // a restart / on deal-open is the same path: just call `onFundingNotify`.
  // ---------------------------------------------------------------------------

  /** Real exchange name (paper bots accrue real rates). */
  protected fundingExchangeName() {
    return removePaperFormExchangeName(
      this.data?.exchange ?? ExchangeEnum.binance,
    )
  }

  protected fundingChannelFor(symbol: string) {
    return fundingChannel(this.fundingExchangeName(), symbol)
  }

  private onFundingNotifyBound = (_msg: string, channelKey: string) =>
    this.onFundingNotify(channelKey)

  protected async subscribeFunding(symbol: string) {
    if (!this.futures) {
      return
    }
    await FundingStream.getInstance().addListener(
      this.fundingChannelFor(symbol),
      this.botId,
      this.onFundingNotifyBound,
    )
  }

  protected async unsubscribeFunding(symbol: string) {
    await FundingStream.getInstance().removeListener(
      this.fundingChannelFor(symbol),
      this.botId,
    )
  }

  /** Symbol carried in a `funding@<exchange>@<symbol>` channel key. */
  protected fundingSymbolFromChannel(channelKey: string) {
    return channelKey.split('@')[2] ?? ''
  }

  /**
   * Symbol used on the funding channel/registry/store. Kraken & Hyperliquid
   * pass the exchange code through their connectors, so we subscribe by code
   * (cheap lookup from shared exchange info); everyone else uses the pair.
   *
   * Returns `null` when the code can't be resolved. Falling back to the raw
   * pair looks harmless but poisons the registry permanently: the subscription
   * heartbeat re-writes that member every 60s, so it never ages out of the
   * cron's stale window, and the connector rejects it on every hourly poll
   * (Kraken `Argument invalid: symbol`, Hyperliquid unknown coin). Because
   * {@link MainBot#getExchangeInfo} can miss transiently on a cold cache /
   * resume herd, retry once forced before giving up.
   */
  protected async toFundingSymbol(pair: string): Promise<string | null> {
    if (this.isKraken || this.hyperliquid) {
      const ed =
        (await this.getExchangeInfo(pair)) ??
        (await this.getExchangeInfo(pair, true))
      if (!ed?.code) {
        this.handleWarn(
          `[funding] no exchange code for ${pair}; skipping funding subscription`,
        )
        return null
      }
      return ed.code
    }
    return pair
  }

  /** Reverse of {@link toFundingSymbol}: funding symbol → the bot's pair. */
  protected async fromFundingSymbol(fundingSym: string): Promise<string> {
    if (this.isKraken || this.hyperliquid) {
      const pair = await this.sharedData.getPairByCode(
        this.fundingExchangeName() as ExchangeEnum,
        fundingSym,
      )
      return pair ?? fundingSym
    }
    return fundingSym
  }

  /**
   * React to a settled-funding notify (or a catch-up call) for one symbol.
   * Default no-op; overridden by Grid (per-bot) and DCA/Combo (per deal).
   */
  protected async onFundingNotify(_channelKey: string): Promise<void> {
    return
  }

  /**
   * Start funding tracking on bot load (futures only). Subclasses subscribe
   * their symbols and run a catch-up. Default no-op.
   */
  protected async startFunding(): Promise<void> {
    return
  }

  /** Tear down all funding subscriptions for this bot. */
  protected async stopFunding(): Promise<void> {
    await FundingStream.getInstance().removeAllForBot(this.botId)
  }

  /**
   * Signed fills (buy +, sell −) for a deal from in-memory orders — no DB
   * round-trip, no full scan (uses the status+deal index). DCA/Combo keep all
   * deal orders in RAM, so this is complete for them. Ascending by time.
   */
  protected getSignedFillsFromMemory(dealId: string): SignedFill[] {
    return this.getOrdersByStatusAndDealId({ status: 'FILLED', dealId })
      .map((o) => ({
        time: +o.updateTime,
        signedQty:
          +(o.executedQty ?? o.origQty ?? 0) * (o.side === 'BUY' ? 1 : -1),
      }))
      .sort((a, b) => a.time - b.time)
  }

  /**
   * Shared store-read + funding math. `storeSymbol` keys the funding store
   * (code for kraken/HL); `pair` is the bot's pair (for exchange info / usd
   * rate). `getQtyAt` resolves the signed position at a settlement from RAM.
   */
  protected async computeFundingFor(
    storeSymbol: string,
    pair: string,
    offset: number,
    getQtyAt: (eventTime: number) => number,
  ): Promise<FundingComputeResult> {
    const events = await FundingStore.getEventsAfter(
      this.fundingExchangeName(),
      storeSymbol,
      offset,
    )
    if (!events.length) {
      return {
        deltaQuote: 0,
        deltaUsd: 0,
        maxTime: offset,
        lastTime: offset,
        applied: 0,
        entries: [],
      }
    }
    const inverse = this.coinm
    const ed = await this.getExchangeInfo(pair)
    const contractMultiplier = inverse ? ((ed as any)?.contractSize ?? 1) : 1
    const usdRate = (await this.getUsdRate(pair)) || 1
    return computeFunding({
      events,
      offset,
      getQtyAt,
      inverse,
      contractMultiplier,
      usdRate,
    })
  }

  redisSubCb(msg: string) {
    try {
      const parsed = JSON.parse(msg) as PriceMessage
      this.checkOutOfBandOrders(parsed?.symbol, +parsed?.price)
      return this.priceUpdateCallback(this.botId, parsed)
    } catch (e) {
      this.handleErrors(
        `${(e as Error)?.message ?? e}`,
        'redisSubCb',
        '',
        false,
        false,
        false,
      )
    }
  }
  protected shouldContinueLoad(): boolean {
    return true
  }
  protected async updatePairs(): Promise<undefined> {
    return
  }
  /**
   * Read bot data from {@link MainBot#db}<br />
   *
   * Set data to {@link MainBot#data}<br />
   *
   * Set user id to {@link MainBot#userId}<br />
   *
   * Read user data from user collection<br />
   *
   * Set user timezone to {@link MainBot#userTz}<br />
   *
   * Get exchange provider for bot, based on bot settings<br />
   *
   * Emit message to {@link MainBot#ioUser} to connect to current user stream<br />
   *
   * Emit message to {@link MainBot#ioPrice} to connect to current bot symbol<br />
   */

  async loadData(
    _skipFuturesError?: boolean | ((data: any) => boolean),
    realStatus?: BotStatusEnum,
  ): Promise<void | boolean> {
    const id = this.startMethod('loadData')
    this.handleLog('Load data start')
    this.dataFromRedis = false
    if (this.serviceRestart && !this.secondRestart && !SKIP_REDIS) {
      const botData = await this.getFromRedis<typeof this.data>('botData')
      const poisoned = poisonedSnapshotProfitField(botData)
      if (botData && poisoned) {
        // The snapshot laundered a NaN into `null` (see redisSnapshotGuard).
        // Restoring it would reset the bot's realized profit to zero; the
        // database copy below is the last value Mongo accepted.
        this.handleErrors(
          `Redis bot snapshot has a non-finite ${poisoned}, loading bot data from the database instead`,
          'loadData()',
          'Load bot data',
          false,
          false,
          false,
        )
      } else if (botData) {
        if (realStatus && botData.status !== realStatus) {
          this.handleLog(
            `Skip load from redis, redis status ${botData.status}, real status ${realStatus}`,
          )
        } else {
          this.data = botData
          this.dataFromRedis = true
          this.handleLog('Read bot data from redis')
        }
      }
    }
    if (SKIP_REDIS) {
      this.handleLog(`Skipping loading data from redis`)
    }
    if (!(this.serviceRestart && !this.secondRestart) || !this.data) {
      if (this.db) {
        const dbData = await this.db.readData(
          {
            _id: this.botId,
            status: { $ne: BotStatusEnum.archive },
            isDeleted: { $ne: true },
          } as any,
          undefined,
          {},
          false,
          false,
        )
        if (dbData.status === StatusEnum.notok) {
          this.handleErrors(dbData.reason, 'loadData()', 'Load bot data')
          this.endMethod(id)
          return true
        }
        if (!dbData.data || !dbData.data.result) {
          this.handleErrors(`Bot not found`, 'loadData()', 'Load bot data')
          this.endMethod(id)
          return true
        }
        this.handleLog('Read bot data')
        if (dbData.status === StatusEnum.ok) {
          this.data = dbData.data.result
          this.dataFromRedis = false
        }
      }
    }
    if (this.data) {
      const skipFuturesError =
        typeof _skipFuturesError === 'function'
          ? _skipFuturesError(this.data)
          : !!_skipFuturesError
      this.userId = this.data.userId
      const userDataRaw = await this.getUser(
        !(this.serviceRestart && !this.secondRestart),
      )
      if (userDataRaw) {
        const userData = userDataRaw
        const keys = userData.exchanges.find(
          (e) => e.uuid === this.data?.exchangeUUID,
        )
        if (
          !this.data.paperContext &&
          !userData.onboardingSteps.deployLiveBot
        ) {
          updateUserSteps(this.userId, 'deployLiveBot')
          userData.onboardingSteps.deployLiveBot = true
        }
        if (!keys) {
          this.handleErrors('Exchange not found', 'Load data')
          this.endMethod(id)
          return true
        }
        if (zeroFeeApplies(keys, this.data.paperContext)) {
          this.handleLog(`Zero fee exchange`)
          this.zeroFee = true
        }
        const paper =
          (isPaper(keys.provider) || isPaper(this.data.exchange)) &&
          !this.data.paperContext
        const notPaper =
          (!isPaper(keys.provider) || !isPaper(this.data.exchange)) &&
          this.data.paperContext
        if (paper || notPaper) {
          this.handleErrors(
            paper
              ? 'Cannot start bot on paper exchange'
              : 'Cannot start bot on real exchange',
            'Load data',
          )
          this.endMethod(id)
          return true
        }
        await this.setExchangeCredentials(
          this.data.exchangeUUID,
          keys?.key ?? '',
          keys?.secret ?? '',
          keys?.passphrase ?? '',
          keys.keysType,
          keys.okxSource,
          keys.bybitHost,
          keys.subaccount,
        )
        if (!this.shouldContinueLoad()) {
          this.handleLog('Should not continue load')
          this.endMethod(id)
          return true
        }
        this.handleLog('Choose exchange provider')
        if (this.exchange) {
          this.handleLog('Load broker code')
          const code = await brokerCodesDb.readData({
            exchange: this.data.exchange,
          })
          if (code.status === StatusEnum.ok && code.data?.result) {
            this.brokerCode = code.data.result.code
            this.handleLog(`Broker code: ${this.brokerCode}`)
          }
          await this.updatePairs()
          ;[this.data.settings.pair].flat().forEach((p) => this.pairs.add(p))
          if (
            this.botType === BotType.dca &&
            !(this.data.settings as DCABotSettings).useMulti
          ) {
            const first =
              this.pairs.values().next().value || this.data.settings.pair?.[0]
            this.pairs.clear()
            this.pairs.add(first)
          }
          if (this.redisSubGlobal) {
            for (const pair of await this.redisSubKeys([...this.pairs])) {
              this.redisSubGlobal.subscribe(pair, this.redisSubCb)
            }
          }
          const skipFutures = this.serviceRestart && !this.secondRestart
          if (skipFutures) {
            this.handleLog(`Skip futures positions check`)
          }
          if (this.futures) {
            const bitgetFutures =
              this.data.exchange === ExchangeEnum.bitgetCoinm ||
              this.data.exchange === ExchangeEnum.bitgetUsdm
            const allPositions =
              this.data.exchange.startsWith('paper') ||
              this.data.exchange.toLowerCase().includes('binance') ||
              this.data.exchange.toLowerCase().includes('okx') ||
              this.kucoinFullFutures ||
              bitgetFutures
            let positionsRequest =
              !skipFutures && allPositions
                ? await this.exchange.futures_getPositions()
                : null
            if (allPositions) {
              this.handleLog(`Get hedge`)
            }
            // `skipFutures` used to substitute the STORED `keys.hedge` for this
            // read, so a service restart adopted whatever the account's
            // position mode was the last time the user told us about it. The
            // user is free to change that mode at the exchange, where nothing
            // tells us, and then every order this bot builds names the mode we
            // remember instead of the one the venue enforces — OKX answers
            // `Parameter posSide error`, Binance USD-M `-4061`, and the bot
            // cannot place an order at all until it is restarted from a path
            // that does read live.
            //
            // The read is back for every futures connection, but it is no
            // longer per BOT: `readHedgeMode` coalesces it per connection, so a
            // mass restart makes one call per account rather than one per bot —
            // fewer calls than the code this substitution originally replaced.
            // A venue that does not answer still falls back to `keys.hedge`,
            // which is exactly the behaviour being replaced.
            //
            // Note the non-`allPositions` venues below already re-read live on
            // every restart (`getHedge(symbol)`); this only stops binance/okx/
            // bitget/kucoin from being the exception.
            //
            // The coalescing window applies to the SERVICE RESTART only. A
            // user-initiated start keeps the uncached read it has today: the
            // `setHedge` mutation runs in the API process and cannot invalidate
            // a bot worker's cache, so a user who changes the mode here and
            // immediately starts a bot must not be served a window-old answer.
            let hedge: BaseReturn<boolean> | null = allPositions
              ? await this.readAccountHedge(
                  !!keys.hedge,
                  skipFutures ? undefined : 0,
                )
              : null
            if (allPositions) {
              this.handleLog(`Got hedge: ${hedge?.data}`)
            }
            // Spec 148: only a keep-orders reload may trust what an earlier
            // load of this instance already set; every other load re-applies.
            if (!this.reload) {
              this.appliedFuturesSettings = new Map()
            }
            // Spec 521 §4.7: pairs left at another bot's leverage.
            const keptLeverage: {
              symbol: string
              leverage: number
              holder: LeverageHolder
            }[] = []
            for (const symbol of [this.data.settings.pair].flat()) {
              const hedgeNull = hedge === null
              if (hedgeNull) {
                this.handleLog(`Get hedge ${symbol}`)
              }
              hedge = hedge ?? (await this.exchange.getHedge(symbol))
              if (hedgeNull) {
                this.handleLog(`Got hedge ${symbol}: ${hedge?.data}`)
              }
              if (hedge.status === StatusEnum.ok) {
                this.hedge = hedge.data
              }
              // Spec 347: a Signal Bot runs both legs on one-way accounts
              // too — it never holds both sides (a reversal closes first),
              // so the hedge-mode requirement does not apply to its legs.
              if (this.data.parentBotId && !this.isSignalLeg) {
                let shouldCheck = true
                const findOther =
                  this.botType === BotType.dca
                    ? await dcaBotDb.readData({
                        parentBotId: this.data.parentBotId,
                        _id: { $ne: new Types.ObjectId(this.botId) },
                      })
                    : await comboBotDb.readData({
                        parentBotId: this.data.parentBotId,
                        _id: { $ne: new Types.ObjectId(this.botId) },
                      })
                // `readData` is a findOne: a miss returns `status: ok` with
                // `result: undefined`, so gating on the status alone is not
                // enough. A hedge child whose sibling leg has been deleted
                // dereferenced undefined here and threw out of loadData() —
                // and start() awaits loadData() OUTSIDE its try/catch, so the
                // rejection escaped the bot entirely: no `restartFinished` to
                // the parent (silent restart straggler), `locked` never
                // cleared, bot inert until the next restart, which failed
                // identically. Two orphaned combo bots were the recurring
                // "N-2" combo shortfall on every restart up to 2026-08-06.
                const other =
                  findOther.status === StatusEnum.ok
                    ? findOther.data.result
                    : undefined
                if (other) {
                  shouldCheck =
                    this.data.exchangeUUID === other.exchangeUUID &&
                    [this.data.settings.pair]
                      .flat()
                      .some((p) => [other.settings?.pair].flat().includes(p))
                }
                if (shouldCheck) {
                  if (!this.hedge) {
                    if (
                      (this.data as unknown as ClearDCABotSchema).deals
                        ?.active === 0
                    ) {
                      if (this.data.settings.strategy === StrategyEnum.long) {
                        this.handleErrors(
                          `Cannot start hedge bot when hedge mode not enabled.`,
                          'load data',
                          'check hedge',
                          false,
                        )
                        this.botService.callBotFunctionFromMeta(
                          this.data.parentBotId,
                          this.botType === BotType.dca
                            ? BotType.hedgeDca
                            : BotType.hedgeCombo,
                          'stopFromChildBot',
                          this.data.parentBotId,
                        )
                      }
                      this.endMethod(id)
                      return true
                    } else {
                      this.handleLog(
                        `Cannot start hedge bot when hedge mode not enabled. Bot ${this.data.parentBotId} is active`,
                      )
                    }
                  }
                }
              }
              const requiredSide =
                //@ts-ignore
                this.data.settings.futuresStrategy === FuturesStrategyEnum.long
                  ? 'LONG'
                  : //@ts-ignore
                    this.data.settings.futuresStrategy ===
                      FuturesStrategyEnum.short
                    ? 'SHORT'
                    : this.data.settings.strategy === StrategyEnum.long
                      ? 'LONG'
                      : 'SHORT'
              const leverage =
                this.data.settings.marginType !== BotMarginTypeEnum.inherit
                  ? (this.data.settings.leverage ?? 1)
                  : 1
              const margin =
                this.data.settings.marginType === BotMarginTypeEnum.cross
                  ? MarginType.CROSSED
                  : MarginType.ISOLATED
              const leverageSide = !hedge?.data
                ? PositionSide.BOTH
                : requiredSide === 'LONG'
                  ? PositionSide.LONG
                  : PositionSide.SHORT
              const appliedKey = `${leverage}|${margin}|${leverageSide}`
              if (skipFutures) {
                // Spec 149: the previous process applied these settings and
                // they did not change across the restart, so the first save
                // after it is a reload like any other. A changed value, a new
                // pair or a venue that disagrees still forces the calls below.
                this.appliedFuturesSettings.set(symbol, appliedKey)
                continue
              }
              positionsRequest =
                positionsRequest ??
                (await this.exchange.futures_getPositions(symbol))
              const findPosition = (positionsRequest?.data ?? []).find(
                (p) =>
                  p.symbol === symbol &&
                  +p.positionAmt !== 0 &&
                  (this.hedge
                    ? requiredSide ===
                      (p.positionSide === 'BOTH'
                        ? +p.positionAmt > 0
                          ? 'LONG'
                          : 'SHORT'
                        : p.positionSide)
                    : true),
              )
              if (findPosition) {
                const activeMargin = findPosition.isolated
                  ? BotMarginTypeEnum.isolated
                  : BotMarginTypeEnum.cross
                const requiredMargin =
                  this.data.settings.marginType === BotMarginTypeEnum.cross
                    ? BotMarginTypeEnum.cross
                    : BotMarginTypeEnum.isolated
                if (
                  activeMargin !== requiredMargin &&
                  !paperExchanges.includes(this.data.exchange) &&
                  !this.kucoinFullFutures &&
                  !this.isKraken
                ) {
                  this.handleErrors(
                    `Cannot start when existing position not met bot settings. Margin type in active position is ${activeMargin}, but required is ${requiredMargin}. Symbol: ${symbol}`,
                    'load data',
                    'check positions',
                    false,
                  )
                  if (!skipFuturesError) {
                    this.endMethod(id)
                    return true
                  }
                }
                // A connector that cannot state the position's leverage reports
                // 0 — Kraken: the symbol has no isolated preference (cross,
                // dynamic leverage) or the preference read failed. 0 is not a
                // leverage; comparing it here kept every Kraken futures bot
                // above 1x from restarting into an existing position (the
                // connector used to hardcode 1). Unknown is not a mismatch.
                const venueLeverage = +findPosition.leverage
                if (
                  venueLeverage > 0 &&
                  venueLeverage !== this.currentLeverage &&
                  !this.kucoinFullFutures
                ) {
                  this.handleErrors(
                    `Cannot start when existing position not met bot settings. Leverage in active position is ${findPosition.leverage}, but in settings ${this.currentLeverage}. Symbol: ${symbol}`,
                    'load data',
                    'check positions',
                    false,
                  )
                  if (!skipFuturesError) {
                    this.endMethod(id)
                    return true
                  }
                }
                if (
                  !this.hedge &&
                  // Spec 347: a Signal Bot leg starts next to its sibling's
                  // position on a one-way account; the reversal closes that
                  // side before this one opens, and the new-deal guard
                  // (`refuseNewDealAgainstOpposingPosition`) still applies.
                  !this.isSignalLeg &&
                  (this.botType === BotType.dca ||
                    // Combo carries a single directional `strategy` exactly
                    // like DCA, so the same rule applies: on a one-way
                    // account the venue keeps ONE net position per symbol,
                    // and a bot that would trade against it cannot manage
                    // its own exit — its reduce-only orders are rejected as
                    // "same trading direction as your existing positions"
                    // and the deal is stranded until the other side closes.
                    // Combo was missing here, so two opposing combo bots on
                    // one symbol started happily and then fought over the
                    // net position (2026-08-22, OKX Europe X-Perps; venue
                    // and product are incidental — this is every one-way
                    // futures account). Hedge legs are unaffected: they run
                    // only on hedge-enabled accounts, where `this.hedge` is
                    // true and this whole branch is skipped.
                    this.botType === BotType.combo ||
                    (this.botType === BotType.grid &&
                      //@ts-ignore
                      this.data.settings.futuresStrategy !==
                        FuturesStrategyEnum.neutral &&
                      !paperExchanges.includes(this.data.exchange)))
                ) {
                  const side =
                    findPosition.positionSide === 'BOTH'
                      ? +findPosition.positionAmt > 0
                        ? 'LONG'
                        : 'SHORT'
                      : findPosition.positionSide
                  if (side !== requiredSide) {
                    // Spec 041: a long/short flip starts this bot while the
                    // opposite bot's market close is still in flight, so one
                    // read sees a position that is gone a second later. Look
                    // again before refusing — but only when the refusal would
                    // stop the bot, and never on a service restart, where
                    // nothing is closing it.
                    //
                    // Spec 078: HOW LONG to look depends on who holds the
                    // position. A running bot with an open deal on that side
                    // is not unwinding anything, so waiting a minute buys the
                    // same answer a minute later; a close in flight, a stopped
                    // bot, or a leftover nobody owns is worth the longer park.
                    // The same lookup names the holder in the refusal.
                    const exchange = this.exchange
                    const holder =
                      !skipFuturesError && !this.serviceRestart
                        ? await this.findOpposingDealHolder(symbol)
                        : null
                    const settled =
                      !skipFuturesError && !this.serviceRestart
                        ? await awaitPositionFlat(
                            () =>
                              allPositions
                                ? exchange.futures_getPositions()
                                : exchange.futures_getPositions(symbol),
                            symbol,
                            { ...settleWindowFor(holder), sleep },
                          )
                        : undefined
                    if (settled) {
                      this.handleLog(
                        `Active ${side} position on ${symbol} closed while starting, continue`,
                      )
                      positionsRequest = settled
                    } else {
                      if (holder) {
                        this.handleLog(
                          `Opposing ${side} position on ${symbol} is held by deal ${holder.dealId} on bot ${holder.botId} (${
                            holder.botStopped ? 'stopped' : 'running'
                          })`,
                        )
                      }
                      this.handleErrors(
                        opposingPositionRefusal({
                          side,
                          requiredSide,
                          symbol,
                          holder,
                        }),
                        'load data',
                        'check positions',
                        false,
                      )
                      if (!skipFuturesError) {
                        this.endMethod(id)
                        return true
                      }
                    }
                  }
                }
              }
              const zeroPosition = (positionsRequest?.data ?? []).find(
                (p) =>
                  p.symbol === symbol &&
                  (this.hedge
                    ? requiredSide ===
                      (p.positionSide === 'BOTH'
                        ? +p.positionAmt > 0
                          ? 'LONG'
                          : 'SHORT'
                        : p.positionSide)
                    : true),
              )
              // Spec 148: a settings save on a bot with hundreds of pairs spent
              // minutes here, two venue round trips per pair, while holding the
              // bot's method lock — a manual deal close queued behind it.
              // A venue that reports this symbol at other values is corrected
              // as before; the skip covers only "nothing reported" or "agrees".
              const leverageMismatch =
                !zeroPosition || +zeroPosition.leverage !== this.currentLeverage
              const marginMismatch =
                !zeroPosition ||
                (zeroPosition.isolated && margin === MarginType.CROSSED) ||
                (!zeroPosition.isolated && margin === MarginType.ISOLATED)
              if (
                this.reload &&
                this.appliedFuturesSettings.get(symbol) === appliedKey &&
                (!zeroPosition || (!leverageMismatch && !marginMismatch))
              ) {
                this.handleDebug(
                  `Leverage ${leverage} and margin ${margin} already set for ${symbol}`,
                )
                continue
              }
              let applied = true
              // Spec 521 §4.7: another bot has the pair open, so its leverage
              // stays. Ours is set before our next deal (`dcaHelper`
              // `settlePairLeverage`). KuCoin sends a leverage per order.
              const checkPair =
                (leverageMismatch || marginMismatch) && !this.kucoinFullFutures
              const releasePair = checkPair
                ? await PairLeverageLock.getInstance().acquire(
                    `${this.data.exchangeUUID}`,
                    symbol,
                  )
                : null
              const pairDecision = checkPair
                ? await this.readPairLeverage(symbol, !!hedge?.data, () =>
                    Promise.resolve(
                      positionsRequest?.status === StatusEnum.ok
                        ? {
                            kind: 'positions' as const,
                            positions: positionsRequest.data ?? [],
                          }
                        : { kind: 'unavailable' as const },
                    ),
                  )
                : null
              const pairBusy = !!pairDecision?.holders.length
              const pairLeverage =
                pairDecision && 'holder' in pairDecision.decision
                  ? pairDecision.decision.leverage
                  : leverage

              if (leverageMismatch && pairBusy) {
                applied = false
                if (pairDecision && 'holder' in pairDecision.decision) {
                  keptLeverage.push({
                    symbol,
                    leverage: pairLeverage,
                    holder: pairDecision.decision.holder,
                  })
                }
                this.handleLog(
                  `Leverage ${leverage} not sent for ${symbol}: bot ${pairDecision?.holders[0].botId} has the pair open`,
                )
              } else if (leverageMismatch) {
                const leverageResult = await this.exchange.changeLeverage({
                  symbol,
                  leverage,
                  side: leverageSide,
                  onlySide:
                    leverageLegForSettings(!!hedge?.data, this.data.settings) ??
                    undefined,
                })
                if (leverageResult.status === StatusEnum.notok) {
                  applied = false
                  this.handleErrors(
                    `Cannot set leverage for ${symbol}: ${leverageResult.reason}`,
                    'load data',
                  )
                } else {
                  this.handleLog(`Set leverage ${leverage} for ${symbol}`)
                }
              } else {
                this.handleLog(
                  `No need to change leverage ${leverage} for ${symbol}`,
                )
              }

              if (marginMismatch) {
                const marginResult = await this.exchange.changeMargin({
                  symbol,
                  margin,
                  leverage: pairLeverage,
                })
                if (
                  marginResult.status === StatusEnum.notok &&
                  marginResult.reason.indexOf('No need to change margin') ===
                    -1 &&
                  marginResult.reason.indexOf('Multi-Assets') === -1
                ) {
                  applied = false
                  this.handleErrors(
                    `Cannot set margin for ${symbol}: ${marginResult.reason}`,
                    'load data',
                  )
                } else {
                  this.handleLog(`Set margin ${margin} for ${symbol}`)
                }
              } else {
                this.handleLog(
                  `No need to change margin ${margin} for ${symbol}`,
                )
              }
              await releasePair?.()
              if (applied) {
                this.appliedFuturesSettings.set(symbol, appliedKey)
              } else {
                this.appliedFuturesSettings.delete(symbol)
              }
            }
            if (keptLeverage.length) {
              const message = pairLeverageKeptWarning({
                required: this.currentLeverage,
                kept: keptLeverage,
                grid: this.botType === BotType.grid,
              })
              this.handleLog(message)
              this.botEventDb.createData({
                userId: this.userId,
                botId: this.botId,
                event: 'Bot warning',
                botType: this.botType,
                description: `Warning: ${message}`,
                paperContext: !!this.data?.paperContext,
                type: MessageTypeEnum.warning,
              })
            }
          }
        } else {
          this.handleErrors('User not found', 'loadData()')
        }
      }
    } else {
      this.handleErrors('No DB instance found', 'loadData()')
    }
    this.endMethod(id)
    this.handleLog('Load data end')
  }

  /**
   * Every row of the given deals that a load without the Redis snapshot reads
   * (`query`, or the default bot query), or `null` when there are none to read
   * or the read failed — the caller then keeps the snapshot's rows.
   */
  private async loadDealOrdersFromDb(
    query: QueryFilter<ClearOrderSchema> | undefined,
    dealIds: string[],
  ): Promise<{ dealIds: Set<string>; rows: ClearOrderSchema[] } | null> {
    if (!dealIds.length) {
      return null
    }
    const ids = [...new Set(dealIds.map((d) => `${d}`))]
    const read = await this.ordersDb.readData(
      {
        $and: [
          query ?? {
            botId: this.botId,
            status: { $nin: ['CANCELED', 'EXPIRED'] },
            typeOrder: {
              $nin: [TypeOrderEnum.liquidation, TypeOrderEnum.br],
            },
          },
          { botId: this.botId, dealId: { $in: ids } },
        ],
      } as QueryFilter<ClearOrderSchema>,
      undefined,
      {},
      true,
    )
    if (read.status === StatusEnum.notok) {
      this.handleWarn(
        `Cannot read the orders of deals ${ids.join(', ')} from DB, keeping the redis snapshot: ${read.reason}`,
      )
      return null
    }
    this.handleLog(
      `Loaded ${read.data.result.length} orders of deals ${ids.join(', ')} from DB instead of the redis snapshot`,
    )
    return { dealIds: new Set(ids), rows: read.data.result }
  }

  /**
   * Whether a cold load may restore this row FILLED although the snapshot
   * holds it open. Only for a bot that checks afterwards whether its deals
   * count the fill; for any other, the restart check still books it. Spec 482.
   */
  protected takesFilledRow(_order: ClearOrderSchema): boolean {
    return false
  }

  /**
   * Orders of the restored deals that filled after the Redis snapshot was
   * written and that nothing restored so far holds. Such an order is newer
   * than every row of the snapshot, so only fills from its newest row on are
   * read, less a minute for clocks: no order history. Spec 486 §1.1.
   */
  private async readFillsMissedBySnapshot(
    dealIds: string[],
    snapshotAt: number | undefined,
    known: ClearOrderSchema[],
  ): Promise<ClearOrderSchema[]> {
    if (!dealIds.length || !snapshotAt) {
      return []
    }
    const filled = await this.ordersDb.readData(
      {
        // With `updateTime`, the index over FILLED rows.
        userId: this.userId,
        botId: this.botId,
        dealId: { $in: dealIds },
        status: 'FILLED',
        updateTime: { $gte: snapshotAt - 60_000 },
      },
      undefined,
      {},
      true,
    )
    if (filled.status === StatusEnum.notok) {
      this.handleWarn(
        `Cannot read filled orders missing in the redis snapshot: ${filled.reason}`,
      )
      return []
    }
    const ids = new Set(known.map((o) => o.clientOrderId))
    const missed = filled.data.result.filter(
      (o) => !ids.has(o.clientOrderId) && this.takesFilledRow(o),
    )
    if (missed.length) {
      this.handleLog(
        `Added ${missed.length} orders FILLED in DB missing in redis: ${missed
          .map((o) => o.clientOrderId)
          .join(', ')}`,
      )
    }
    return missed
  }

  /**
   * Read orders from {@link MainBot#ordersDb}<br />
   *
   * @returns {Promise<ClearOrderSchema[]>} Array of orders
   */

  async _loadOrders(
    query?: QueryFilter<ClearOrderSchema>,
    skipRedis = false,
    dealIds: string[] = [],
    dbDealIds: string[] = [],
    /** A snapshot row of those deals to keep if Mongo has none. Spec 644. */
    keepRow?: (order: Order) => boolean,
  ): Promise<ClearOrderSchema[]> {
    const id = this.startMethod('loadOrders main')
    // The Redis order snapshot is a COLD-START shortcut only, hence the same
    // `serviceRestart && !secondRestart` guard the deals snapshot above it uses
    // and that the rest of this file uses to mean "a real service restart".
    //
    // It cannot be used for a reload. `setOrdersToRedis` is @RunWithDelay'd, and
    // that timer RESETS on every mutation, so under order churn the snapshot is
    // not merely a debounce-interval stale — it is as old as the last quiet gap.
    // A keep-orders reload (`replaceOrders=false`: a settings save, a deal
    // restore) sets `serviceRestart = true` AND `secondRestart = true`, then
    // `clearClassProperties` wipes `orders`/`ordersKeys` and refills them from
    // whatever this returns. Reading the snapshot there ERASES every order
    // created since it was written — the bot keeps no record of them at all.
    //
    // The order is then untracked, so `accountCallback`'s `ordersKeys` guard
    // drops every later stream event for it and logs nothing at any level. The
    // fill still happened on the venue: on 2026-08-25 a Coinbase base order was
    // created 205 ms before such a reload, the snapshot in Redis was 9.9 s old,
    // and the FILLED that arrived 3.5 minutes later was discarded — the deal
    // held a real position for 15h35m while the UI showed it as not started.
    // REST reconcile was the only thing that ever noticed. Three resting DCA
    // orders on the same bot were lost the same way at 02:24:53, and the bot
    // re-placed the same three price levels 5 s later, duplicating them on the
    // venue.
    //
    // A reload is one bot, so the DB read this now falls through to is cheap;
    // the snapshot exists to keep a mass restart off Mongo, which still works.
    if (this.serviceRestart && !this.secondRestart && !skipRedis) {
      const orders = await this.getFromRedis<Order[]>('orders')
      if (orders && orders.length) {
        this.handleLog(`Found in redis ${orders.length} orders`)
        // The snapshot misses whatever was placed after its last delayed
        // write, and that write dies with the process: on 2026-09-25 a DCA
        // order and a take-profit saved 72 s before a restart were absent
        // from it, and the restart check placed both again. Merge in the open
        // rows Mongo holds for these deals. Scoped by `dealId` (indexed) to
        // open statuses, so a mass restart reads no order history. Spec 109.
        // Deals whose stored copy the caller found newer than the snapshot
        // (`dbDealIds`, e.g. a Combo add / reduce funds booked but not yet
        // rebuilt — main-app spec 047 §2.3.7) take ALL their rows from Mongo,
        // the way a load without the snapshot does. The snapshot predates the
        // booking: it still holds the book the booking was cancelling, and it
        // lacks the filled funds order the deal's balances are read from.
        // Merging only Mongo's OPEN rows left the cancelled rows live in
        // memory, and the restart check placed them again.
        const fromDb = await this.loadDealOrdersFromDb(query, dbDealIds)
        const inDb = new Set(fromDb?.rows.map((o) => o.clientOrderId))
        const restored = orders
          .filter(
            (o) =>
              !fromDb ||
              !fromDb.dealIds.has(`${o.dealId}`) ||
              (!inDb.has(o.clientOrderId) && !!keepRow?.(o)),
          )
          .map((o) => ({ ...o, _id: o._id }))
        if (fromDb) {
          restored.push(...fromDb.rows)
        }
        const ids = [
          ...new Set([
            ...dealIds,
            ...restored.flatMap((o) => (o.dealId ? [`${o.dealId}`] : [])),
          ]),
        ]
        if (!ids.length) {
          this.endMethod(id)
          return restored
        }
        const open = await this.ordersDb.readData(
          {
            botId: this.botId,
            dealId: { $in: ids },
            status: { $in: ['NEW', 'PARTIALLY_FILLED'] },
            typeOrder: {
              $nin: [TypeOrderEnum.liquidation, TypeOrderEnum.br],
            },
          },
          undefined,
          {},
          true,
        )
        if (open.status === StatusEnum.notok) {
          this.handleWarn(
            `Cannot read open orders to merge into the redis snapshot: ${open.reason}`,
          )
          this.endMethod(id)
          return restored
        }
        const merged = mergeOpenOrdersIntoSnapshot(restored, open.data.result)
        if (merged.added) {
          this.handleLog(
            `Added ${merged.added} open orders from DB missing in redis`,
          )
        }
        // The open read above can only ADD to the snapshot. A NEW row the bot
        // cancelled after the last delayed write is still NEW in the snapshot,
        // so a deal re-pricing its entry at the restart came back holding the
        // cancelled entry as live, and `placeBaseOrder` refused the new one as
        // "already have and active base order" — nothing on the venue. Ask
        // Mongo about only the open rows its open read did not confirm, by
        // `clientOrderId` (unique index); usually there are none. Spec 210.
        //
        // One that FILLED since is taken from Mongo whole. The restored deal
        // can count that fill already, and restored open the order was asked
        // for on the venue and counted again. Spec 482.
        //
        // One placed AND filled since is in neither read: it was placed again
        // and could fill twice. Spec 486.
        const missed = await this.readFillsMissedBySnapshot(
          dealIds,
          newestUpdateTime(orders),
          merged.orders,
        )
        const known = [...merged.orders, ...missed]
        this.filledSinceSnapshot = new Set(missed.map((o) => o.clientOrderId))
        const unconfirmed = unconfirmedOpenSnapshotIds(
          merged.orders,
          open.data.result,
        )
        if (!unconfirmed.length) {
          this.endMethod(id)
          return known
        }
        const ended = await this.ordersDb.readData(
          {
            clientOrderId: { $in: unconfirmed },
            status: { $in: ['CANCELED', 'EXPIRED', 'FILLED'] },
          },
          undefined,
          {},
          true,
        )
        if (ended.status === StatusEnum.notok) {
          this.handleWarn(
            `Cannot read ended orders to correct the redis snapshot: ${ended.reason}`,
          )
          this.endMethod(id)
          return known
        }
        const { orders: current, taken } = takeFilledRows(
          known,
          ended.data.result.filter((o) => this.takesFilledRow(o)),
        )
        for (const filledId of taken) {
          this.filledSinceSnapshot.add(filledId)
        }
        if (taken.length) {
          this.handleLog(
            `Took ${taken.length} orders open in redis but FILLED in DB: ${taken.join(', ')}`,
          )
        }
        const kept = dropOrdersEndedUnfilled(current, ended.data.result)
        if (kept.dropped.length) {
          this.handleLog(
            `Dropped ${kept.dropped.length} orders open in redis but ended unfilled in DB: ${kept.dropped.join(', ')}`,
          )
        }
        this.endMethod(id)
        return kept.orders
      }
    }
    this.handleLog('Load orders start')
    const orderData = await this.ordersDb.readData(
      query ?? {
        botId: this.botId,
        status: { $nin: ['CANCELED', 'EXPIRED'] },
        typeOrder: { $nin: [TypeOrderEnum.liquidation, TypeOrderEnum.br] },
      },
      undefined,
      {},
      true,
      true,
    )
    if (orderData.status === StatusEnum.notok) {
      this.handleErrors(orderData.reason, 'loadOrders()', 'Load orders data')
      this.endMethod(id)
      return []
    }
    if (orderData.data.count > 0) {
      this.handleLog(`Found ${orderData.data.count} orders`)
      this.endMethod(id)
      return orderData.data.result
    }
    this.handleLog('No orders found')
    this.handleLog('Load orders end')
    this.endMethod(id)
    return []
  }

  /**
   * Get info about current bot pair from exchange where bot supposted to work<br />
   *
   * Using {@link MainBot#exchange}<br />
   *
   * Set received information to {@link MainBot#exchangeInfo}
   */

  async fillExchangeInfo(pair?: string | string[]): Promise<void> {
    this.handleLog('Fill exchange info start')
    const pairs = pair ? [pair].flat() : [...this.pairs.values()]
    for (const p of pairs) {
      const d = await this.getExchangeInfo(
        p,
        !(this.serviceRestart && !this.secondRestart) || this.reload,
      )
      if (d) {
        this.precisions.set(p, d.priceAssetPrecision)
        this.basePrecisions.set(p, await this.baseAssetPrecision(p))
      }
    }
    this.handleLog('Fill exchange info end')
  }

  /**
   * Get user fee for current bot pair<br />
   *
   * Using {@link MainBot#exchange}<br />
   *
   *Set received information to {@link MainBot#userFees}
   */

  async getUserFees(pair?: string | string[]): Promise<void> {
    this.handleLog('Get user fee start')
    const pairs = pair ? [pair].flat() : [...this.pairs.values()]
    for (const p of pairs) {
      await this.getUserFee(p, !(this.serviceRestart && !this.secondRestart))
    }
    this.handleLog('Get user fee end')
  }

  async getUser(force = false) {
    return await this.sharedData.getUserSchema(this.userId, this.botId, force)
  }

  /**
   * The connection's position mode as the VENUE reports it, with the stored
   * copy as the fallback and a write-back when the two disagree.
   *
   * Returns the same `{ status, data }` shape `Exchange.getHedge()` does so the
   * call sites keep their existing branches, and never reports `notok`: an
   * unanswered read is not a reason to refuse to start a bot, it is a reason to
   * keep believing what we already believed.
   *
   * @param storedHedge what `user.exchanges[].hedge` currently says.
   * @param maxAgeMs how stale a coalesced answer may be for this caller.
   */
  protected async readAccountHedge(
    storedHedge: boolean,
    maxAgeMs?: number,
  ): Promise<{ status: StatusEnum.ok; data: boolean }> {
    const exchange = this.exchange
    const uuid = `${this.data?.exchangeUUID ?? ''}`
    const live = exchange
      ? await readHedgeMode(uuid, () => exchange.getHedge(), maxAgeMs)
      : null
    if (live === null) {
      return { status: StatusEnum.ok, data: storedHedge }
    }
    if (live !== storedHedge) {
      this.handleLog(
        `Position mode on the exchange is ${
          live ? 'hedge' : 'one-way'
        }, stored as ${storedHedge ? 'hedge' : 'one-way'}. Updating`,
      )
      await this.persistHedgeMode(uuid, live)
    }
    return { status: StatusEnum.ok, data: live }
  }

  /**
   * Write a venue-read position mode back onto the connection.
   *
   * Scoped to the one array element and guarded by `$ne`, so it is a no-op when
   * the stored copy already agrees and it can never touch another connection or
   * another field. Deliberately does NOT set `status` / `lastUpdated` the way
   * the `setHedge` mutation does: this is not the user changing the mode, it is
   * us catching up with a change they made at the exchange.
   *
   * The mutation's own active-bot guard is untouched and still applies — this
   * path never calls `setHedge`, so no bot can flip the mode on the account.
   */
  private async persistHedgeMode(uuid: string, hedge: boolean): Promise<void> {
    if (!uuid || !this.userId) {
      return
    }
    const result = await userDb.updateData(
      {
        _id: this.userId,
        exchanges: { $elemMatch: { uuid, hedge: { $ne: hedge } } },
      } as any,
      { $set: { 'exchanges.$.hedge': hedge } } as any,
    )
    if (result.status === StatusEnum.notok) {
      this.handleWarn(
        `Cannot store position mode for exchange ${uuid}: ${result.reason}`,
      )
    }
  }

  async getBalancesFromExchange() {
    if (!this.data || !this.exchange) {
      return null
    }
    // Same hard-auth short-circuit as `checkAssets()`, `getActiveOrders()` and
    // `openOrder()` above. Those three gated the balance CHECK, the open-orders
    // read and the order send, but this helper — the balance read that sizes a
    // percFree/percTotal base order — stayed ungated, so a dead key still burst
    // through it: one DCA bot on a revoked Binance key logged 16 rejections in
    // 5s on 2026-08-11 (11x `placeBaseOrder`, 5x `create intial orders`) and
    // ~44/day for six days straight, while that same bot's `checkAssets()` path
    // was already correctly backed off to ~1/day by the shared cooldown. Replay
    // the venue's OWN last rejection instead of asking it again.
    const authUUID = `${this.data.exchangeUUID ?? ''}`
    if (authUUID) {
      const cooldown = await AuthFailureGuard.check(authUUID)
      if (cooldown.failed && cooldown.reason) {
        // debug, not error: the re-probe still reports normally, so a line per
        // suppressed attempt would just move the flood to the out log (#362).
        this.handleDebug(
          `Balance read skipped, exchange auth cooldown until ${new Date(
            cooldown.until ?? 0,
          ).toISOString()}: ${cooldown.reason}`,
        )
        // Exactly the shape a venue rejection produces, so every caller's
        // existing `status === notok` / `?.reason` branch is unchanged.
        return {
          status: StatusEnum.notok,
          reason: cooldown.reason,
          data: null,
        } as BaseReturn<FreeAsset>
      }
    }
    const result = await withExchangeCaller('bot.balancesFromExchange', () =>
      this.exchange!.getBalance(),
    )
    if (result.status === StatusEnum.notok) {
      // Open/widen the cooldown only for a real, venue-returned hard-auth
      // rejection. Everything else stays exactly as transient as it is now.
      if (authUUID && isHardAuthFailure(`${result.reason}`)) {
        await AuthFailureGuard.record({
          exchangeUUID: authUUID,
          reason: `${result.reason}`,
        })
      }
      return result
    }
    const bnfcr = await this.isBNFCR()
    if (bnfcr) {
      const bnfcrVal = result.data.find((r) => r.asset === 'BNFCR')
      if (bnfcrVal) {
        result.data = result.data.map((r) => {
          if (r.asset === 'USDT' || r.asset === 'USDC') {
            return {
              asset: 'USDT',
              free: bnfcrVal.free,
              locked: bnfcrVal.locked,
            }
          }
          return r
        })
      }
    }
    return result
  }

  /**
   * Spec 436: a reduce-only grid level was refused because the venue holds no
   * position to reduce. The grid helper overrides this to check whether its
   * own stored position is still on the venue. No-op for every other bot.
   */
  protected async onGridLevelHeldOnFlatPosition(_order?: Order): Promise<void> {
    return
  }

  /**
   * Spec 078: which OTHER bot of this user holds an open deal on `symbol`, if
   * any — the owner of the position this bot is being refused for.
   *
   * Answers two questions with one read: what to tell the user (an open deal
   * on a named bot reads very differently from a leftover nobody owns), and
   * whether waiting for the position to clear is worth anything at all
   * (`settleWindowFor`).
   *
   * Best-effort by design: it runs on the refusal path, and an unreadable
   * deals collection must degrade to the old wording, never to a throw inside
   * `loadData` — whose caller awaits it outside its try/catch.
   *
   * `exchangeUUID` is matched in code rather than in the filter: it is a newer
   * field, and a deal that predates it must not be read as "no holder" and
   * reported to the user as a leftover.
   */
  protected async findOpposingDealHolder(
    symbol: string,
    /**
     * Spec 262: count only deals of this strategy. Omitted at bot start,
     * where `loadData` has already read the position's side from the venue.
     */
    strategy?: StrategyEnum,
    /**
     * Also count deals still in `start` — their base order resting, nothing
     * filled yet. Only for the opposite-side checks of a new or re-sent entry:
     * such a deal holds no position yet, but its entry and ours would net
     * against each other once both fill.
     */
    includeStarting = false,
  ): Promise<OpposingHolder> {
    try {
      if (!this.userId || !this.botId) {
        return null
      }
      const paperContext = !!this.data?.paperContext
      const uuid = this.data?.exchangeUUID
      const onThisAccount = (deal: {
        botId?: string
        exchangeUUID?: string
      }): boolean =>
        !!deal.botId &&
        (!uuid || !deal.exchangeUUID || deal.exchangeUUID === uuid)
      const fields = { botId: 1, exchangeUUID: 1 } as const
      const options = { limit: 5 } as const
      const dealStatus = includeStarting
        ? { $in: [DCADealStatusEnum.open, DCADealStatusEnum.start] }
        : DCADealStatusEnum.open

      const dcaRes = await dcaDealsDb.readData(
        {
          userId: this.userId,
          'symbol.symbol': symbol,
          status: dealStatus,
          isDeleted: { $ne: true },
          botId: { $ne: `${this.botId}` },
          paperContext: paperContext ? { $eq: true } : { $ne: true },
          ...(strategy ? { strategy } : {}),
        },
        fields,
        options,
        true,
      )
      let deal =
        dcaRes.status === StatusEnum.ok
          ? (dcaRes.data?.result ?? []).find(onThisAccount)
          : undefined
      if (!deal) {
        const comboRes = await comboDealsDb.readData(
          {
            userId: this.userId,
            'symbol.symbol': symbol,
            status: dealStatus,
            isDeleted: { $ne: true },
            botId: { $ne: `${this.botId}` },
            paperContext: paperContext ? { $eq: true } : { $ne: true },
            ...(strategy ? { strategy } : {}),
          },
          fields,
          options,
          true,
        )
        deal =
          comboRes.status === StatusEnum.ok
            ? (comboRes.data?.result ?? []).find(onThisAccount)
            : undefined
      }
      if (!deal?.botId) {
        return null
      }

      const botId = new Types.ObjectId(`${deal.botId}`)
      const botFields = { status: 1, settings: 1 } as const
      const dcaBotRes = await dcaBotDb.readData({ _id: botId }, botFields, {})
      let bot =
        dcaBotRes.status === StatusEnum.ok ? dcaBotRes.data?.result : undefined
      if (!bot) {
        const comboBotRes = await comboBotDb.readData(
          { _id: botId },
          botFields,
          {},
        )
        bot =
          comboBotRes.status === StatusEnum.ok
            ? comboBotRes.data?.result
            : undefined
      }
      return {
        dealId: `${deal._id ?? ''}`,
        botId: `${deal.botId}`,
        botName: bot?.settings?.name,
        // Unknown status counts as running: claiming a bot is stopped when we
        // could not read it would send the user to look at the wrong thing.
        botStopped: !!bot?.status && bot.status !== BotStatusEnum.open,
      }
    } catch (e) {
      this.handleWarn(
        `Cannot resolve opposing position holder for ${symbol}: ${
          (e as Error)?.message ?? e
        }`,
      )
      return null
    }
  }

  /**
   * Spec 521 §4.2: the user's OTHER bots with something open on `symbol` on this
   * account — a DCA or Combo deal, its first order still resting included, or a
   * grid bot's position. `side` limits it to one direction, where each side of
   * the pair has its own leverage. Never throws: a failed read finds nobody.
   */
  protected async findPairLeverageHolders(
    symbol: string,
    side: 'LONG' | 'SHORT' | null,
  ): Promise<LeverageHolder[]> {
    try {
      if (!this.userId || !this.botId) {
        return []
      }
      const uuid = this.data?.exchangeUUID
      const paperContext = this.data?.paperContext
        ? { $eq: true }
        : { $ne: true }
      const leverageOf = (s?: {
        leverage?: number | string
        marginType?: string
      }): number =>
        s?.marginType === BotMarginTypeEnum.inherit ? 1 : +(s?.leverage ?? 1)

      const ofDeals = async (
        dealsDb: typeof dcaDealsDb,
        botsDb: typeof dcaBotDb,
      ): Promise<LeverageHolder[]> => {
        const deals = await dealsDb.readData(
          {
            userId: this.userId,
            'symbol.symbol': symbol,
            status: { $in: [DCADealStatusEnum.open, DCADealStatusEnum.start] },
            isDeleted: { $ne: true },
            botId: { $ne: `${this.botId}` },
            paperContext,
            ...(side
              ? {
                  strategy:
                    side === 'LONG' ? StrategyEnum.long : StrategyEnum.short,
                }
              : {}),
          } as never,
          { botId: 1, exchangeUUID: 1, 'settings.leverage': 1 } as never,
          { limit: 50 },
          true,
        )
        if (deals.status !== StatusEnum.ok) {
          throw new Error(deals.reason)
        }
        const open = (deals.data?.result ?? []).filter(
          (d) =>
            !!d.botId && (!uuid || !d.exchangeUUID || d.exchangeUUID === uuid),
        )
        if (!open.length) {
          return []
        }
        const bots = await botsDb.readData(
          {
            _id: {
              $in: [...new Set(open.map((d) => `${d.botId}`))].map(
                (id) => new Types.ObjectId(id),
              ),
            },
          } as never,
          {
            'settings.name': 1,
            'settings.leverage': 1,
            'settings.marginType': 1,
          } as never,
          {},
          true,
        )
        const rows =
          bots.status === StatusEnum.ok ? (bots.data?.result ?? []) : []
        const holders = new Map<string, LeverageHolder>()
        for (const deal of open) {
          const botId = `${deal.botId}`
          const settings = rows.find((b) => `${b._id}` === botId)?.settings
          const own = +(
            (deal.settings as { leverage?: number } | undefined)?.leverage ?? 0
          )
          if (!holders.has(botId) && (own || settings)) {
            holders.set(botId, {
              botId,
              botName: settings?.name,
              kind: 'deal',
              leverage: own || leverageOf(settings),
            })
          }
        }
        return [...holders.values()]
      }

      const ofGrids = async (): Promise<LeverageHolder[]> => {
        const grids = await botDb.readData(
          {
            userId: this.userId,
            _id: { $ne: this.botId },
            exchangeUUID: uuid,
            'settings.pair': symbol,
            status: { $nin: [BotStatusEnum.closed, BotStatusEnum.archive] },
            isDeleted: { $ne: true },
            paperContext,
            'position.qty': { $ne: 0 },
          } as never,
          {
            position: 1,
            'settings.name': 1,
            'settings.leverage': 1,
            'settings.marginType': 1,
          } as never,
          { limit: 50 },
          true,
        )
        if (grids.status !== StatusEnum.ok) {
          throw new Error(grids.reason)
        }
        const opposite = side === 'LONG' ? 'SHORT' : 'LONG'
        return (grids.data?.result ?? [])
          .filter(
            (b) =>
              Math.abs(+(b.position?.qty ?? 0)) > 0 &&
              (!side || `${b.position?.side}` !== opposite),
          )
          .map((b) => ({
            botId: `${b._id}`,
            botName: b.settings?.name,
            kind: 'grid' as const,
            leverage: leverageOf(b.settings),
          }))
      }

      return (
        await Promise.all([
          ofDeals(dcaDealsDb, dcaBotDb),
          ofDeals(
            comboDealsDb as unknown as typeof dcaDealsDb,
            comboBotDb as unknown as typeof dcaBotDb,
          ),
          ofGrids(),
        ])
      ).flat()
    } catch (e) {
      this.handleWarn(
        `Cannot find the bots that share the leverage of ${symbol}: ${
          (e as Error)?.message ?? e
        }`,
      )
      return []
    }
  }

  /**
   * Spec 521: who else has `symbol` open, and what that means for this bot's
   * leverage. `probe` reads the exchange position; with `onlyIfHeld` it is
   * asked only when another bot has the pair open.
   */
  protected async readPairLeverage(
    symbol: string,
    hedge: boolean,
    probe: () => Promise<VenuePositionProbe>,
    onlyIfHeld = false,
  ): Promise<{ holders: LeverageHolder[]; decision: PairLeverageDecision }> {
    const paper = paperExchanges.includes(this.data?.exchange as ExchangeEnum)
    const marginType = this.data?.settings.marginType
    // No leg (a neutral grid): the bot trades, and sets, both sides.
    const leg = hedge ? hedgeLegForSettings(this.data?.settings) : null
    const perSide =
      !!leg &&
      leverageIsPerSide({
        exchange: this.data?.exchange,
        hedge,
        marginType,
        paper,
      })
    const holders = await this.findPairLeverageHolders(
      symbol,
      perSide ? leg : null,
    )
    if (onlyIfHeld && !holders.length) {
      return { holders, decision: { kind: 'open' } }
    }
    return {
      holders,
      decision: decidePairLeverage({
        required: this.currentLeverage,
        marginType,
        venue: readVenueLeverage(await probe(), symbol, leg ?? 'LONG', perSide),
        holders,
        kraken: this.isKraken,
        paper,
      }),
    }
  }

  /**
   * Pairs whose coins {@link MainBot#checkAssets} reads. A bot that runs deals
   * adds the pairs of its open deals, which can outlive their pair in the
   * settings. Spec 473.
   */
  protected balancePairs(): Set<string> {
    return this.pairs
  }

  /**
   * Get user balances for current pair<br />
   *
   * Using {@link MainBot#exchange}<br />
   *
   * Set result in {@link MainBot#userFees}
   */

  async checkAssets(
    returnData = false,
    direct = false,
    /**
     * Read stored balances only, counting an asset with no stored row as 0.
     * Stored rows exist only for assets the exchange reports (absent ones are
     * zeroed by the balance refresh), so once a connection has ANY stored row
     * a missing one means "holds none" — not "unknown". Without this, a pair
     * whose coin the account never held falls through to a full exchange read
     * on every call. Still reads the exchange when the connection has no
     * stored rows at all.
     */
    missingAsZero = false,
  ): Promise<Map<string, FreeAsset[0]> | undefined> {
    this.handleDebug('Check assets start')
    const asset: Map<string, FreeAsset[0]> = new Map()
    // A balance READ that failed is not a balance of zero. Callers score a
    // missing entry as `?? 0`, so answering an unreadable account with an
    // empty Map is indistinguishable from a successful read of an account
    // that genuinely holds none of the pair's assets — and that is how a
    // funded user gets told "available: 0". `undefined` is already in this
    // method's declared return type and every caller already reads through
    // `?.get(...)`, so it is the signal no successful read can produce.
    // Partial DB figures are still data: serve them rather than discarding
    // them just because the venue call that followed did not land.
    const unreadable = () => (asset.size ? asset : undefined)
    let finish = false
    const bnfcr = await this.isBNFCR()
    if (this.exchange) {
      const user = await this.getUser()
      const linkedExchange: string | undefined = user?.exchanges.find(
        (ue) => ue.uuid === this.data?.exchangeUUID,
      )?.linkedTo
      if (
        !direct &&
        this.data?.exchange !== ExchangeEnum.ftx &&
        this.data?.exchange !== ExchangeEnum.coinbase
      ) {
        const balancesFromDb = await this.balancesDb.readData<{
          asset: string
          free: number
          locked: number
          wallets?: WalletBalance[]
          updated?: Date
        }>(
          {
            userId: this.userId,
            exchange: this.data?.exchange,
            exchangeUUID: !!linkedExchange
              ? linkedExchange
              : this.data?.exchangeUUID,
          },
          { asset: 1, free: 1, locked: 1, wallets: 1, updated: 1 },
          {},
          true,
        )
        if (
          balancesFromDb.status === StatusEnum.ok &&
          isStoredBalanceStale(
            this.data?.exchange,
            balancesFromDb.data?.result ?? [],
          )
        ) {
          // A REST-polled connection whose poll has stopped landing (a revoked
          // key, an IP-whitelist refusal) keeps its last figures forever.
          // Serving them made every balance check quote a frozen "available"
          // as if it were the account. Read the venue instead: its answer, or
          // its refusal reported through handleErrors, is the truth.
          this.handleDebug('Stored balances are stale, reading the exchange')
        } else if (balancesFromDb.status === StatusEnum.ok) {
          const b = balancesFromDb?.data?.result ?? []
          const find: string[] = []
          for (const p of this.balancePairs()) {
            const ed = await this.getExchangeInfo(p)
            const assets: string[] = []
            if (ed) {
              assets.push(ed.baseAsset.name)
              assets.push(ed.quoteAsset.name)
            }
            if (bnfcr) {
              assets.push('BNFCR')
            }
            const findAssets = b.filter((balance) =>
              assets.includes(balance.asset),
            )
            // Only the bot's own pairs decide whether the exchange is asked: a
            // pair kept for its open deal never adds a venue read.
            if (findAssets.length === 2 && this.pairs.has(p)) {
              find.push(p)
            }
            findAssets.forEach((balance) => {
              asset.set(balance.asset, {
                asset: balance.asset,
                free: balance.free,
                locked: balance.locked,
                ...(balance.wallets ? { wallets: balance.wallets } : {}),
              })
            })
          }

          if (find.length === this.pairs.size) {
            finish = true
          } else if (missingAsZero && b.length > 0) {
            finish = true
          }
        } else if (balancesFromDb.status === StatusEnum.notok) {
          this.handleErrors(
            `Cannot read balances from db. ${balancesFromDb.reason}. Fallback to get from exchange`,
            'checkAssets()',
            'read balances from db',
            false,
            false,
            false,
          )
        }
      }
      if (!finish) {
        // Hard-auth short-circuit. An expired / revoked key is a PERMANENT
        // account condition, but `BotStatusEnum.error` is a soft status the
        // price-update path clears via `restoreFromRangeOrError()`, so nothing
        // gated the next attempt: one bot re-asked a dead Bybit key ~2/min for
        // 2.2h+ while sitting at `status: 'open'`. Serve the exchange's OWN
        // last rejection from a short Redis cooldown instead of calling the
        // venue again. Downstream is unchanged — callers already handle the
        // empty/undefined result an auth failure produces today.
        const authUUID = `${this.data?.exchangeUUID ?? ''}`
        if (authUUID) {
          const cooldown = await AuthFailureGuard.check(authUUID)
          if (cooldown.failed && cooldown.reason) {
            // debug, not info: the actionable error is already reported on
            // every re-probe, so a per-tick line here would just move the
            // flood from the error log to the out log.
            this.handleDebug(
              `Balance check skipped, exchange auth cooldown until ${new Date(
                cooldown.until ?? 0,
              ).toISOString()}: ${cooldown.reason}`,
            )
            if (returnData) {
              return unreadable()
            }
            return
          }
        }
        const balances = await withExchangeCaller(
          direct ? 'bot.checkAssets.direct' : 'bot.checkAssets.dbMiss',
          () => this.exchange!.getBalance(),
        )
        this.handleDebug('Get balance')
        if (balances.status === StatusEnum.notok) {
          // Open/widen the cooldown only for a real, venue-returned hard-auth
          // rejection. Everything else stays exactly as transient as it is now.
          if (authUUID && isHardAuthFailure(`${balances.reason}`)) {
            await AuthFailureGuard.record({
              exchangeUUID: authUUID,
              reason: `${balances.reason}`,
            })
          }
          this.handleErrors(balances.reason, 'checkAssets()', 'getBalance')
          if (returnData) {
            return unreadable()
          }
          return
        }
        for (const p of this.balancePairs()) {
          const ed = await this.getExchangeInfo(p)
          const assets: string[] = []
          if (ed) {
            assets.push(ed.baseAsset.name)
            assets.push(ed.quoteAsset.name)
          }
          if (bnfcr) {
            assets.push('BNFCR')
          }
          ;(balances.data ?? [])
            .filter((balance) => assets.includes(balance.asset))
            .forEach((balance) => {
              asset.set(balance.asset, {
                asset: balance.asset,
                free: balance.free,
                locked: balance.locked,
                ...(balance.wallets ? { wallets: balance.wallets } : {}),
              })
            })
        }
      }
    }
    this.handleDebug('Check assets end')
    if (bnfcr) {
      this.handleDebug(`Found BNFCR asset, set USDT and USDC amounts`)
      const bnfcrVal = asset.get('BNFCR')
      if (bnfcrVal) {
        asset.set('USDT', bnfcrVal)
        asset.set('USDC', bnfcrVal)
      }
    }

    // No exchange client at all means nothing was read either — same
    // "unknown", not an account that holds nothing.
    return this.exchange ? asset : unreadable()
  }

  getLastStreamData(symbol: string) {
    return this.lastStreamData.get(symbol)
  }

  /**
   * Symbols currently being served by the REST price poll instead of the
   * `trade@<symbol>@<exchange>` stream. See {@link MainBot#trackPriceStreamHealth}.
   */
  private priceStreamGaps = new PriceStreamGapTracker(
    PRICE_STREAM_GAP_LOG_EVERY_MS,
    // Boot grace: a freshly loaded bot has no stream data for any symbol, and
    // its subscriptions settle over the next minutes. Without this, the first
    // poll flags every symbol and two runs later declares them all recovered
    // — hundreds of lines per worker restart saying nothing. A symbol that
    // still has not ticked after 2 × priceTimeout is reported as before.
    { graceMs: 2 * this.priceTimeout, startedAt: +new Date() },
  )

  /**
   * State-change logging for "this symbol has no live price stream".
   *
   * `priceTimerFn` (DCA/Combo and Grid both) is a FALLBACK, not the primary
   * price path: it only fetches over REST for symbols whose last stream update
   * is older than {@link MainBot#priceTimeout} (2.5 min), and it re-injects the
   * result through `priceUpdateCallback`, which is what drives `checkTPLevel`,
   * `checkDealsStopLoss`, trailing and the DCA level checks. So a symbol whose
   * stream is dead is not merely stale — every price-triggered decision on it
   * runs on a ~5-minute grid (the 2.5-min timer, skipping every other tick
   * because the previous REST injection is itself only 2.5 min old) rather than
   * per tick.
   *
   * That state was invisible: the fallback logged at debug, and debug is off in
   * production. A whole exchange missing from the price connector's enabled set
   * therefore looked, from the bot's side, exactly like a normal quiet market.
   *
   * Bounded on purpose — one line when a symbol enters the gap, one every
   * {@link PRICE_STREAM_GAP_LOG_EVERY_MS} while it persists, one when live
   * ticks come back. Nothing per tick, nothing per timer run.
   *
   * `servedLastRun` is how a genuine tick is told apart from our own REST
   * injection: after a fallback fetch the symbol looks "fresh" on the very next
   * run because we wrote that freshness ourselves, so recovery is only declared
   * on a run that finds it fresh without having served it the run before.
   */
  protected trackPriceStreamHealth(
    symbol: string,
    stale: boolean,
    priceMoved?: boolean,
  ) {
    const event = this.priceStreamGaps.note(
      symbol,
      stale,
      +new Date(),
      priceMoved,
    )
    if (!event) {
      return
    }
    const where = `${symbol} on ${this.data?.exchange ?? 'unknown exchange'}`
    if (event.kind === 'entered') {
      this.handleLog(
        `No live price stream for ${where} — falling back to REST price polling every ${
          this.priceTimeout / 1000 / 60
        }m. Price-triggered checks (TP level, SL, trailing, DCA level) run at that cadence until ticks return.`,
      )
      return
    }
    if (event.kind === 'persisting') {
      this.handleLog(
        `Still no live price stream for ${where} after ${event.minutes}m — still REST polling.`,
      )
      return
    }
    this.handleLog(
      `Live price stream resumed for ${where} after ${event.minutes}m of REST polling.`,
    )
  }

  setLastStreamData(symbol: string, data: StreamData) {
    this.lastStreamData.set(symbol, data)
  }

  async getLastUsdData(symbol: string) {
    return this.sharedData.usdCache.getData(
      `${removePaperFormExchangeName(
        this.data?.exchange ?? ExchangeEnum.binance,
      )}${symbol}`,
      this.botId,
    )
  }

  async unsubscribeFromLastStreamData(symbol: string) {
    return this.sharedData.streamData.unsubscribeFrom(
      `${removePaperFormExchangeName(
        this.data?.exchange ?? ExchangeEnum.binance,
      )}${symbol}`,
      this.botId,
    )
  }

  async setLastUsdData(symbol: string, data: StreamData) {
    return this.sharedData.usdCache.setData(
      `${removePaperFormExchangeName(
        this.data?.exchange ?? ExchangeEnum.binance,
      )}${symbol}`,
      this.botId,
      data,
    )
  }

  async unsubscribeFromLastUsdData(symbol: string) {
    return this.sharedData.usdCache.unsubscribeFrom(
      `${removePaperFormExchangeName(
        this.data?.exchange ?? ExchangeEnum.binance,
      )}${symbol}`,
      this.botId,
    )
  }

  /**
   * Get latest price for current bot pair<br />
   *
   * If set {@link MainBot#lastStreamPrice} return it, if not - make request using {@link MainBot#exchange}<br />
   * @returns {Promise<number>} Latest price or 0 if catch an error
   */

  /**
   * `getLatestPrice` for a decision that cannot use a price older than
   * `maxAgeMs` — closing a deal. A held stream price inside that age is used
   * as is; an older one is replaced by a venue price inside the same age,
   * shared by every deal that asks for the symbol. Does not write the stream
   * cache, so the stream-health tracker still sees the gap.
   */
  async getFreshPrice(
    symbol: string,
    maxAgeMs = this.stopPriceStaleMs,
  ): Promise<number> {
    const last = this.getLastStreamData(symbol)
    if (last?.price && +new Date() - (last.time ?? 0) < maxAgeMs) {
      return last.price
    }
    if (this.exchange) {
      const result = await this.exchange.latestPriceFresh(
        symbol || '',
        maxAgeMs,
      )
      if (result.status === StatusEnum.ok && result.data) {
        return result.data
      }
    }
    return this.getLatestPrice(symbol)
  }

  async getLatestPrice(symbol: string): Promise<number> {
    const lastStreamData = this.getLastStreamData(symbol)
    const lastStreamPrice = lastStreamData?.price
    const lastStreamTime = lastStreamData?.time
    if (
      lastStreamPrice &&
      lastStreamPrice !== 0 &&
      +new Date() - (lastStreamTime ?? 0) < this.priceTimeout
    ) {
      return lastStreamPrice
    }
    if (this.exchange) {
      const start = +new Date()
      const result = await this.exchange.latestPrice(symbol || '', true)
      const end = +new Date()
      if (end - start > 20 * 1000) {
        this.handleDebug(`Get latest price for ${symbol} took ${end - start}ms`)
      }
      if (result.status === StatusEnum.ok) {
        const price = result.data
        this.setLastStreamData(symbol, { price, time: +new Date() })
        return price
      }
      this.handleErrors(
        result.reason,
        'getLatestPrice()',
        'Get latest price',
        false,
        false,
        false,
        false,
        // The pair we actually asked the venue for. Without it the message
        // falls back to the bot's first configured pair, so a 356-pair bot
        // reported every "Not supported symbols" against `BTCUSDT` — a symbol
        // the venue does list — and the failing pair was unrecoverable.
        symbol,
      )
    }
    return 0
  }

  /**
   * Get active orders for bot pair on exchange where bot supposted to work<br />
   *
   * On error returns 0 — the permissive value, so the max-orders check in the
   * caller does not block a deal because of a failed lookup.
   */

  async getActiveOrders(symbol: string): Promise<number> {
    if (this.data?.paperContext) {
      return 0
    }
    if (this.exchange && this.data) {
      // Same hard-auth short-circuit as `checkAssets()` above. Gating only the
      // balance call was not enough: the combo open-a-deal path calls this
      // once per tick, so a dead key kept re-asking the venue every single
      // minute (236 rejections in 3.9h on one bot on 2026-08-10) while the
      // balance path was already correctly backed off to hourly. Serve the
      // exchange's OWN last rejection from the shared cooldown instead.
      const authUUID = `${this.data.exchangeUUID ?? ''}`
      if (authUUID) {
        const cooldown = await AuthFailureGuard.check(authUUID)
        if (cooldown.failed && cooldown.reason) {
          // debug, not warn: the re-probe still reports normally, so a
          // per-tick line here would just move the flood to the out log.
          this.handleDebug(
            `Active orders check skipped, exchange auth cooldown until ${new Date(
              cooldown.until ?? 0,
            ).toISOString()}: ${cooldown.reason}`,
          )
          // 0 = exactly what the error path below already returns, so
          // downstream behaviour is unchanged by the suppression.
          return 0
        }
      }
      const result = await this.exchange.getAllOpenOrders(symbol)
      if (result.status === StatusEnum.ok) {
        return result.data
      }
      // Open/widen the cooldown only for a real, venue-returned hard-auth
      // rejection. Everything else stays exactly as transient as it is now.
      if (authUUID && isHardAuthFailure(`${result.reason}`)) {
        await AuthFailureGuard.record({
          exchangeUUID: authUUID,
          reason: `${result.reason}`,
        })
      }
      this.handleErrors(
        `Cannot get active orders: ${result.reason}`,
        'getActiveOrders()',
        'Get active orders',
        false,
        false,
        false,
      )
    }
    return 0
  }

  /**
   * Base asset precision according to exchange requirments
   *
   * @returns {number} base asset precision
   */

  async baseAssetPrecision(symbol: string): Promise<number> {
    const data = await this.getExchangeInfo(symbol)
    if (!data) {
      return 8
    }
    let use = `${data.baseAsset.step}`
    if (`${data.baseAsset.step}`.indexOf('e-') !== -1) {
      const split = `${data.baseAsset.step}`.split('e-')[1]
      use = Number(data.baseAsset.step).toFixed(parseFloat(split))
    }
    if (use.indexOf('1') === -1) {
      const dec = use.replace('0.', '')
      const numbers = dec.replace(/0/g, '')
      const place = dec.indexOf(numbers)
      if (place <= 1) {
        return place
      }
      use = `0.${'0'.repeat(place)}1`
    }
    return use.indexOf('1') === 0 ? 0 : use.replace('0.', '').indexOf('1') + 1
  }

  /**
   * Find difference between old grids and ne grids<br />
   *
   * Compare 2 arrays, and return what's new and what's missing in new array
   *
   * @return {findDiffReturn} cancel and new array
   */

  findDiff(
    newGrids: Grid[] | null,
    oldGrids: Grid[] | null,
    ignoreQty = false,
  ): findDiffReturn {
    if (newGrids) {
      if (oldGrids) {
        /** new grids */
        const newInGrids: Grid[] = newGrids.filter(
          (newGrid) =>
            !oldGrids.find(
              (oldGrid) =>
                newGrid.price === oldGrid.price &&
                newGrid.side === oldGrid.side &&
                (ignoreQty ? true : newGrid.qty === oldGrid.qty) &&
                newGrid.dealId === oldGrid.dealId &&
                newGrid.minigridId === oldGrid.minigridId,
            ),
        )
        /** cancled grids */
        const cancel: Grid[] = oldGrids.filter(
          (oldGrid) =>
            !newGrids.find(
              (newGrid) =>
                newGrid.price === oldGrid.price &&
                newGrid.side === oldGrid.side &&
                (ignoreQty ? true : newGrid.qty === oldGrid.qty) &&
                newGrid.dealId === oldGrid.dealId &&
                newGrid.minigridId === oldGrid.minigridId,
            ),
        )
        return {
          cancel,
          new: newInGrids,
        }
      }
      return {
        cancel: [],
        new: newGrids,
      }
    }
    return {
      cancel: [],
      new: [],
    }
  }
  /** Get order */

  async getOrder(
    id: string,
    symbol: string,
    fromCache: boolean,
    /**
     * Bulk reconcile paths: hold the venue call to the account's lookup
     * budget, until this epoch-ms deadline; past it the call is not made.
     */
    paceUntil?: number,
  ) {
    const _id = this.startMethod('getOrder')
    const askedId = id
    try {
      if (fromCache && this.redisDb && this.redisDb.isReady) {
        const order = await this.redisDb.hGet('orders', id)
        if (order) {
          this.handleLog(`Get order from redis ${id}`)
          const parsedOrder = await this.convertExecutionReportToOrder(
            JSON.parse(order) as ExecutionReport,
          )
          if (parsedOrder) {
            this.endMethod(_id)
            return { status: StatusEnum.ok, data: parsedOrder, reason: null }
          }
          this.handleLog(`Cannot parse order from redis ${id}`)
        }
      }
    } catch (e) {
      this.handleErrors(
        `Cannot get order from redis ${e}`,
        'getOrder',
        '',
        false,
        false,
        false,
      )
    }
    if (this.exchange && this.data) {
      let venueId = this.venueOrderId(id)
      if (venueId === null) {
        // The `'-1'` placeholder is not proof the venue lacks the order: a
        // placement whose answer was never recorded leaves exactly this while
        // the order rests, or fills, there. Ask by client order id first, and
        // only answer "not found" when the venue said so. Spec 184 §4.3.
        // An order still being placed waits for that answer first. Spec 155.
        const local = this.getOrderFromMap(id)
        if (local) {
          await this.awaitPlacementInFlight(local)
        }
        const resolved = local
          ? await this.resolveNeverPlacedOrder(local)
          : null
        if (resolved?.status === StatusEnum.notok) {
          this.endMethod(_id)
          return this.exchange.returnBad()(
            new Error(resolved.reason ?? 'Client order id lookup failed'),
          )
        }
        venueId = this.venueOrderId(id)
        if (venueId === null) {
          this.endMethod(_id)
          return this.exchange.returnBad()(
            new Error(resolved ? orderAbsentOnVenue : orderNeverReachedExchange),
          )
        }
      }
      id = venueId
      // Served from the reconcile prefetch when this pass already asked the
      // venue about this id. Hooked HERE, at the transport call, rather than
      // earlier in the method: everything above (the Kraken/Coinbase/KuCoin
      // client-id -> exchange-id translation, the `noExchangeOrderId` guard)
      // and everything below (executedQty conversion, the KuCoin price
      // reconstruction, the CANCELED-with-fills promotion) must run exactly as
      // it does on the uncached path, or a batched order would be a subtly
      // different order. Single-use, so a prefetched row can never answer a
      // question asked outside the pass that fetched it.
      const prefetched = this.reconcileBatch?.get(id)
      if (prefetched) {
        // Both keys the row was stored under, so it stays single-use.
        this.reconcileBatch?.delete(`${prefetched.clientOrderId}`)
        this.reconcileBatch?.delete(`${prefetched.orderId}`)
        this.reconcileBatch?.delete(id)
      }
      if (!prefetched && paceUntil && !(await this.paceReconcileLookup(paceUntil))) {
        this.endMethod(_id)
        return this.exchange.returnBad()(new Error(reconcileDeferredReason))
      }
      const result = prefetched
        ? {
            status: StatusEnum.ok as StatusEnum.ok,
            data: prefetched,
            reason: null,
          }
        : await this.exchange.getOrder({
            symbol,
            newClientOrderId: id,
            since: placementTimeHint(this.getOrderFromMap(id)),
          })
      if (!result.data) {
        this.endMethod(_id)
        return result
      }
      if (this.kucoinFullFutures) {
        const cummulativeQuoteQty =
          +result.data.executedQty * +result.data.price
        if (!isNaN(cummulativeQuoteQty) && isFinite(cummulativeQuoteQty)) {
          result.data.cummulativeQuoteQty = `${cummulativeQuoteQty}`
        }
      }
      result.data.executedQty = await this.convertOrderExecutedQty(result.data)
      result.data.cummulativeQuoteQty = await this.convertOrderQuoteQty(
        result.data.symbol,
        result.data.cummulativeQuoteQty,
      )
      if (
        this.kucoinFutures &&
        result.data.cummulativeQuoteQty &&
        +result.data.cummulativeQuoteQty &&
        !isNaN(+result.data.cummulativeQuoteQty) &&
        isFinite(+result.data.cummulativeQuoteQty) &&
        result.data.executedQty &&
        +result.data.executedQty &&
        !isNaN(+result.data.executedQty) &&
        isFinite(+result.data.executedQty)
      ) {
        result.data.price = `${
          +result.data.cummulativeQuoteQty / +result.data.executedQty
        }`
      }
      if (result.data.status === 'CANCELED' && +result.data.executedQty !== 0) {
        result.data.status = 'FILLED'
        // Spec 445. Asked-for id and the answer's own: Kraken answers by txid.
        const promoted = (this.promotedCancelIds ??= new Set())
        promoted.add(askedId)
        if (result.data.clientOrderId) {
          promoted.add(`${result.data.clientOrderId}`)
        }
      }
      this.endMethod(_id)
      return result
    }
  }
  /**
   * Set the status an order the venue will no longer describe is written off
   * with, after asking the venue's own fill history first. Spec 270.
   *
   * Kraken Futures forgets an order once it leaves the events page, so a sell
   * that filled while the user stream was down is answered "not found" and
   * was written off as CANCELED with nothing executed: the units it sold
   * stayed in the deal and its proceeds were never booked. The account fills
   * carry our client order id, so they say exactly what executed. Read back
   * until the page reaches the order's placement, at most
   * {@link writeOffFillPages} pages.
   *
   * Mutates `order` (status, executed size, quote) and returns true when the
   * write-off may go ahead. Returns false — keep the row, change nothing —
   * when the fills could not be read for a reason that may pass; the next
   * reconcile asks again. Other venues are written off exactly as before.
   */
  protected async settleWriteOffFromVenueFills(order: Order): Promise<boolean> {
    if (this.data?.exchange !== ExchangeEnum.krakenUsdm || !this.exchange) {
      order.status = writeOffStatus(order)
      return true
    }
    const placedAt = Math.min(
      ...[order.transactTime, order.updateTime].filter(
        (t): t is number => !!t && t > 0,
      ),
      Number.MAX_SAFE_INTEGER,
    )
    const fills: AccountFill[] = []
    let before: number | undefined
    for (let page = 0; page < writeOffFillPages; page++) {
      const res = await this.exchange.getAccountFills(before)
      if (res.status !== StatusEnum.ok) {
        if (fillsRefusalIsPermanent(res.reason)) {
          this.handleWarn(
            `Order ${order.clientOrderId}: fill history refused (${res.reason}) — writing it off without it`,
          )
          break
        }
        this.handleWarn(
          `Order ${order.clientOrderId}: fill history unreadable (${res.reason}) — keeping it for the next check instead of writing it off`,
        )
        return false
      }
      const pageFills = res.data ?? []
      if (!pageFills.length) break
      fills.push(...pageFills)
      const oldest = Math.min(...pageFills.map((f) => +f.timestamp || 0))
      if (!(oldest > 0) || oldest <= placedAt || oldest === before) break
      before = oldest
    }
    const settled = settleFromVenueFills(order, fills)
    if (!settled) {
      order.status = writeOffStatus(order)
      return true
    }
    this.handleLog(
      `Order ${order.clientOrderId} is gone from ${this.data.exchange} but its fill history shows ${settled.executedQty} of ${order.origQty} executed — ${settled.status}, not written off as unfilled`,
    )
    order.status = settled.status
    order.executedQty = `${settled.executedQty}`
    if (settled.quote > 0) {
      order.cummulativeQuoteQty = `${settled.quote}`
    }
    if (settled.lastFillAt > 0) {
      order.updateTime = settled.lastFillAt
    }
    return true
  }

  /** Pending re-checks of unconfirmed placements, by client order id. Spec 319. */
  protected unconfirmedPlacementTimers?: Map<string, NodeJS.Timeout>

  /**
   * Ask about an unconfirmed placement again later. One timer per order. Spec 319.
   */
  protected scheduleUnconfirmedPlacementRecheck(
    clientOrderId: string,
    symbol: string,
    pass = 1,
  ) {
    const timers = (this.unconfirmedPlacementTimers ??= new Map())
    if (timers.has(clientOrderId)) {
      return
    }
    const timer = setTimeout(() => {
      timers.delete(clientOrderId)
      this.recheckUnconfirmedPlacement(clientOrderId, symbol, pass).catch((e) =>
        this.handleWarn(
          `Cannot re-check order ${clientOrderId}: ${(e as Error)?.message ?? e}`,
        ),
      )
    }, unconfirmedPlacementRecheckMs)
    timer.unref?.()
    timers.set(clientOrderId, timer)
  }

  /**
   * Re-ask the venue about an order whose placement response was lost and that
   * the lookup ladder held at `'-1'` because the venue could not yet describe
   * it. Spec 319.
   *
   * - Acknowledged meanwhile (an exchange id, or no longer `NEW`), or gone from
   *   the map: nothing to do.
   * - The venue describes it, filled or not: adopted through
   *   {@link MainBot#_handleUnknownOrder}, which carries every adoption guard.
   *   An order the venue has is never written off.
   * - The venue definitively does not have it, minutes after it was sent:
   *   retired as CANCELED, its client id recorded as spent (spec 221), and the
   *   level handed to the engine to place again under a new id (spec 247).
   *   Only for an order the engine does place again; any other is left to the
   *   reconcile path as before.
   * - Anything else is not an answer: asked again, then left to reconcile.
   */
  protected async recheckUnconfirmedPlacement(
    clientOrderId: string,
    symbol: string,
    pass = 1,
    now = +new Date(),
  ): Promise<void> {
    const unconfirmed = () => {
      const o = this.getOrderFromMap(clientOrderId)
      return o && o.orderId === noExchangeOrderId && o.status === 'NEW'
        ? o
        : undefined
    }
    if (
      !this.data ||
      !this.exchange ||
      !this.shouldProceed() ||
      !unconfirmed() ||
      !this.mayPlaceBack(unconfirmed() as Order) ||
      this.unknownOrderInFlight?.has(clientOrderId)
    ) {
      return
    }
    const request = await this.exchange.getOrder({
      symbol,
      newClientOrderId: clientOrderId,
      since: placementTimeHint(unconfirmed()),
    })
    const order = unconfirmed()
    if (!order) {
      return
    }
    if (request.status === StatusEnum.ok) {
      this.handleLog(
        `Order ${clientOrderId} is now known to ${this.data.exchange} (${request.data?.status}) — adopting it`,
      )
      await this._handleUnknownOrder(clientOrderId, symbol, false)
      return
    }
    if (
      isDefinitiveOrderNotFound(request, this.data.exchange) &&
      isRetirableNeverPlacedOrder(order, now, unconfirmedPlacementRecheckMs) &&
      this.replacesVenueCancel(order)
    ) {
      // On a copy: the settle stamps the status it finds. A fill it finds is
      // not a level to place again, so that order stays for reconcile.
      const retired = { ...order }
      if (
        !(await this.settleWriteOffFromVenueFills(retired)) ||
        retired.status !== 'CANCELED' ||
        +retired.executedQty > 0 ||
        !unconfirmed()
      ) {
        return
      }
      this.handleLog(
        `Order ${clientOrderId} was never confirmed and ${this.data.exchange} still does not have it (${request.reason}) — retiring it as CANCELED and placing the level again`,
      )
      this.deleteOrder(clientOrderId)
      this.updateOrderOnDb(retired)
      this.noteWrittenOffClientOrderId(clientOrderId)
      ;(this.venueCanceledOrders ??= new Map()).set(clientOrderId, retired)
      this.scheduleVenueCanceled(this.botId)
      return
    }
    if (pass < unconfirmedPlacementRecheckPasses) {
      this.scheduleUnconfirmedPlacementRecheck(clientOrderId, symbol, pass + 1)
      return
    }
    this.handleWarn(
      `Order ${clientOrderId} is still unconfirmed after ${pass} re-check(s) (${request.reason}) — leaving it to the reconcile path`,
    )
  }

  /**
   * Update order information previously return as 'unknown order' error <br />
   *
   * Get order by id from exchange using {@link MainBot#exchange}<br />
   *
   * Update order information in {@link MainBot#orders} and orders collection in DB, send update via {@link MainBot#ioUpdate}<br />
   *
   * @param {string} id id of the order that needed to find
   * @param {string} symbol symbol of the order
   * @param {boolean} justPlaced the order was handed to the venue seconds ago,
   *   rather than being reconciled long after the fact — see
   *   {@link MainBot#_runUnknownOrderLadder}
   * @returns {Promise<null | Order>} null or order
   */

  async _handleUnknownOrder(
    id: string,
    symbol: string,
    justPlaced = false,
  ): Promise<null | Order> {
    // Every caller is asking the same single question — "what actually happened
    // to this order?" — so concurrent entries for one client order id are
    // coalesced onto the ladder that is already asking it, the same
    // single-flight shape as `fetchOnce` in `core/src/utils/leverageBracketCache`.
    //
    // Without this the ceiling below is per-CALLER, not per-order, because
    // nothing upstream deduplicates: DCA trailing take-profit re-evaluates on
    // every price tick and re-cancels the same resting order, and on a venue
    // that answers "unknown order" each cancel starts its own 5-retry ladder
    // that takes ~4.6s of linear backoff to finish. Bug #455: five trailing
    // ticks inside 4.6s cost 25 Kraken round trips for one order the bot had
    // already quarantined as non-existent four days earlier. Measured: five
    // overlapping entries cost exactly the same as five spaced 30s apart, so
    // the amplifier is the duplicate entries — `canceledMap` cannot bound them
    // on its own, and must not try: the terminal branch clears it precisely so
    // the next INDEPENDENT occurrence gets a fresh budget.
    //
    // Joining also returns the fresher answer, since the running ladder is
    // still polling the venue when the late caller arrives.
    const running = this.unknownOrderInFlight.get(id)
    if (running) {
      this.handleLog(`Unknown order lookup already running for ${id}, joining`)
      return running
    }
    const ladder = this._runUnknownOrderLadder(id, symbol, justPlaced)
    this.unknownOrderInFlight.set(id, ladder)
    try {
      return await ladder
    } finally {
      this.unknownOrderInFlight.delete(id)
    }
  }

  /**
   * The retry ladder itself. Private because re-entering it through
   * {@link MainBot#_handleUnknownOrder} would make its own recursion join the
   * in-flight entry it just registered, and deadlock.
   *
   * `justPlaced` marks the one caller that is asking about an order the venue
   * was handed SECONDS ago — the write-off guard in `sendOrderToExchange`. Two
   * of this ladder's shortcuts silently assume the opposite (a stale reconcile
   * of an order nobody has touched in a while) and turn a propagation lag into
   * a permanent orphan when they are wrong, so both are suspended for it:
   *
   *   - the `orderId === '-1'` fast-fail below, which reads "no exchange id" as
   *     proof the order never landed. For a just-placed order there is no
   *     exchange id precisely BECAUSE the response was lost, which is the case
   *     where the venue is most likely to still have it.
   *   - the exhaustion branch's write-off. Reconciling, running out of attempts
   *     means the order is long gone; here it means we never got an answer at
   *     all, and `deleteOrder` is not a recoverable way to be wrong — it also
   *     unregisters the id from `SharedStream`, so the venue's later fills stop
   *     reaching this bot entirely. Leaving the local record alone hands the
   *     order to the reconcile/quarantine path (age floor + strikes), which is
   *     built to retire an order the venue really does not have.
   *
   * A DEFINITIVE negative still writes off in either mode. The one exception is
   * Hyperliquid's `unknownOid`, which {@link isDefinitiveOrderNotFound} matches
   * and {@link isAmbiguousOrderFailure} also matches: HL uses that single token
   * for "no such order" and for "not propagated yet", so for a just-placed
   * order it is not an answer.
   */
  private async _runUnknownOrderLadder(
    id: string,
    symbol: string,
    justPlaced = false,
    /** Lookups actually made, when the fast path below cuts the ladder short. */
    lookups = unknownOrderMaxAttempts,
  ): Promise<null | Order> {
    const origId = id
    if (this.data && this.exchange && this.orders) {
      this.handleLog(`Send request to unknow order ${id}`)
      const getCount = this.canceledMap.get(id) ?? 0
      this.canceledMap.set(id, getCount + 1)
      const byId =
        this.data?.exchange === ExchangeEnum.coinbase ||
        this.data?.exchange === ExchangeEnum.kraken ||
        this.kucoinFullFutures
      if ((this.canceledMap.get(id) ?? 0) > unknownOrderMaxAttempts) {
        this.canceledMap.delete(id)
        if (justPlaced) {
          this.handleWarn(
            `Order ${id} was accepted for placement but ${this.data.exchange} would not describe it after ${unknownOrderMaxAttempts} attempts — keeping it for the reconcile path instead of writing it off`,
          )
          return null
        }
        const get = this.getOrderFromMap(id)
        let find = get && get.status === 'NEW' ? get : undefined
        if (find && this.orders) {
          if (!(await this.settleWriteOffFromVenueFills(find))) return null
          this.handleLog(
            `Order not found after ${lookups} lookup(s), order ${id} status set to ${find.status}`,
          )
          this.deleteOrder(find.clientOrderId)
          this.updateOrderOnDb(find)
          return find
        }
        if (!find) {
          this.handleLog(`Order not found in handle unknow order ${id}`)
          find = (await this.ordersDb.readData({ clientOrderId: id })).data
            ?.result
          if (find) {
            if (!(await this.settleWriteOffFromVenueFills(find))) return null
            this.handleLog(
              `Order found in DB in handle unknow order ${id} set to ${find.status}`,
            )
            this.deleteOrder(find.clientOrderId)
            this.updateOrderOnDb(find)
            return find
          }
        }

        return null
      }

      // The order as we still hold it. Its `orderId` is the only thing that
      // says whether the order ever reached the venue, and that is worth
      // knowing on EVERY venue — not just the `byId` ones — so the lookup is
      // hoisted out of the branch below. The in-memory map is free; the DB
      // fallback stays inside `byId`, which is the only path that actually
      // needs `orderId` to build the request.
      let local = this.getOrderFromMap(id)
      let neverReachedExchange = false
      let lookupFailed: string | null = null
      if (byId) {
        if (!local) {
          local = (await this.ordersDb.readData({ clientOrderId: id })).data
            ?.result
        }
        if (local) {
          // Coinbase can hold an order whose row still says `'-1'`; find it by
          // client order id before the fast path below writes it off. A failed
          // lookup is not an answer, so it takes the ordinary retry ladder.
          // Spec 154 §4.5. An order still being placed waits for that answer
          // first. Spec 155 §4.3.
          await this.awaitPlacementInFlight(local)
          const resolved = await this.resolveNeverPlacedOrder(local)
          if (resolved?.status === StatusEnum.notok) {
            lookupFailed = resolved.reason
          }
          neverReachedExchange =
            !lookupFailed && local.orderId === noExchangeOrderId
          id = `${local.orderId}`
        }
      }
      const request = lookupFailed
        ? this.exchange.returnBad()(new Error(lookupFailed))
        : neverReachedExchange
          ? this.exchange.returnBad()(new Error(orderNeverReachedExchange))
          : await this.exchange.getOrder({
              symbol,
              newClientOrderId: id,
              since: placementTimeHint(local),
            })
      if (request.status === StatusEnum.notok) {
        this.handleLog(
          `${request.reason}, handleUnknownOrder(), Send get order request ${origId}, ${symbol}, ${id}`,
        )

        // An order still carrying the `-1` placeholder never got an exchange
        // order id, so the venue answering "I do not know this order" is the
        // FINAL answer, not a race we can wait out — re-asking four more times
        // over ~14s cannot change it. Bug #369: a krakenUsdm combo bot held 37
        // such grid orders (all rejected days earlier for insufficient funds,
        // left at status NEW), and reconciling them on restart cost 222 Kraken
        // round trips and 11 minutes of connector ERRORs where 37 would do.
        //
        // Deliberately narrow on BOTH conditions:
        //  - `isDefinitiveOrderNotFound` (the venue said "no such order"), so a
        //    timeout / rate-limit / auth failure still gets the full ladder —
        //    the "transient failure rendered as a definitive negative" mistake
        //    that helper exists to prevent.
        //  - `orderId === '-1'`, so an order that DOES hold an exchange id
        //    keeps retrying, which is what covers propagation lag.
        // The first round trip is deliberately kept: on a venue queried by
        // client order id the order may exist there under that id even though
        // we never recorded the response, and that call is the only thing that
        // would find it. This drops the 5 redundant retries, not the lookup.
        //
        // For a just-placed order the venue's `unknownOid` is not definitive
        // (see the method doc); anything else it says still is, and takes the
        // fast path — recursing WITHOUT `justPlaced`, because from here on we
        // do have an answer and the ordinary write-off is the right one.
        if (
          isDefinitiveOrderNotFound(request) &&
          !(
            justPlaced &&
            isNotFoundUnreliableJustAfterPlacement(request.reason)
          ) &&
          local?.orderId === noExchangeOrderId
        ) {
          this.canceledMap.set(origId, unknownOrderMaxAttempts)
          return this._runUnknownOrderLadder(
            origId,
            symbol,
            false,
            getCount + 1,
          )
        }

        await sleep(1000 * (getCount + 1))
        return this._runUnknownOrderLadder(origId, symbol, justPlaced)
      }
      if (request.status === StatusEnum.ok) {
        this.handleLog(`Real order ${origId} status: ${request.data.status}`)
        this.canceledMap.delete(origId)
        let find = this.getOrderFromMap(origId)
        if (!find) {
          // By the CLIENT order id: on a by-id venue `id` now holds the
          // exchange order id, which no row is keyed by. Asking with it lost
          // the venue's answer for any order the map had already dropped — a
          // take-profit that filled on the stream and closed its deal while
          // the placement read-back was still missing it. Spec 223.
          find = (await this.ordersDb.readData({ clientOrderId: origId })).data
            ?.result
        }
        if (find) {
          // Spec 331 §1.1.3: the venue just named this order. A row still on
          // the write-ahead placeholder (its placement answer was lost, or a
          // re-send's write-ahead replaced it) records that id; a FILLED row
          // left at '-1' cannot be looked up or reconciled by id later.
          await this.adoptExchangeOrderId(find, request.data.orderId)
        }
        if (
          find &&
          find.status !== 'FILLED' &&
          request.data.status !== 'FILLED' &&
          this.remainderSweepsRunning?.has(origId)
        ) {
          // The stream reported this order filled with a remainder, and the
          // market sweep for that remainder is still running: the row here is
          // the state from BEFORE that report, and the venue only knows the
          // book order (KuCoin: CANCELED with the part fill). Writing that
          // over the row ended the take profit as unfilled while the sweep was
          // closing it, and a second take profit was placed for the same
          // coins. The sweep writes the row when it returns. Spec `384` §3.1.
          this.handleLog(
            `Order ${origId} venue reports ${request.data.status}, remainder sweep running, keeping ${find.status} ${find.executedQty}`,
          )
          return null
        }
        if (find && this.partiallyFilledFilledSet?.has(origId)) {
          // A part-filled order already topped up at market by `buyRemainder`
          // holds the WHOLE entry: book fill + remainder, status FILLED. The
          // venue only knows the book order, so it answers that order's own
          // end state (KuCoin: CANCELED with the part fill). Copying that over
          // the row loses the remainder from the map and from Mongo, and the
          // deal undercounts what it bought. Same guard as spec `088` in
          // `fillPartiallyFilledOrder`. Spec `235`.
          const venueRaw = +request.data.executedQty
          const venueQty =
            Number.isFinite(venueRaw) && venueRaw > 0
              ? +(await this.convertOrderExecutedQty(request.data))
              : 0
          if (find.status === 'FILLED' && +find.executedQty > venueQty) {
            this.handleLog(
              `Order ${origId} venue reports ${request.data.status} ${venueQty}, keeping merged remainder ${find.executedQty} FILLED`,
            )
            return find
          }
        }
        if (
          find &&
          this.data.exchange === ExchangeEnum.krakenUsdm &&
          fillsAnswerIsPartialCancel(request.data, find.origQty)
        ) {
          // Answered from the account fills alone (the order aged out of
          // Kraken's events page): it is gone from the venue having executed
          // less than its size, so it was cancelled part-filled. Spec 270 §3.3.
          this.handleLog(
            `Order ${origId} venue fills show ${request.data.executedQty} of ${find.origQty} executed — part-filled cancel`,
          )
          request.data.status = 'CANCELED'
        }
        if (find && request.data.status === 'PARTIALLY_FILLED') {
          // Part-filled, but for everything we ordered: nothing is left to
          // fill, and only FILLED settles the deal. Spec 526 §1.1.
          const executed = +(await this.convertOrderExecutedQty(request.data))
          if (venuePartialIsFullFill(request.data, executed, find.origQty)) {
            this.handleLog(
              `Order ${origId} venue reports PARTIALLY_FILLED with all of ${find.origQty} executed, taking it as FILLED`,
            )
            request.data.status = 'FILLED'
          }
        }
        if (find && find.status !== request.data.status) {
          // The venue's REST read can lag its own user stream: a grid exit the
          // stream reported FILLED was answered PARTIALLY_FILLED a moment later
          // during the deal-close cancel, and copying that over the row took the
          // fill out of the deal's ledger. Only moves forward are applied.
          // Spec `250`.
          const venueRaw = +request.data.executedQty
          const venueQty =
            Number.isFinite(venueRaw) && venueRaw > 0
              ? +(await this.convertOrderExecutedQty(request.data))
              : 0
          if (
            venueAnswerRegressesRow(find, {
              status: request.data.status,
              executedQty: venueQty,
            })
          ) {
            this.handleLog(
              `Order ${origId} venue reports ${request.data.status} ${venueQty}, keeping ${find.status} ${find.executedQty}`,
            )
            return find.status === 'FILLED' ? find : null
          }
        }
        if (find) {
          if (find.status !== request.data.status) {
            find.status = request.data.status
            find.updateTime = request.data.updateTime
            // The venue's fill size, not the row's: the row holds whatever
            // the user stream last reported, so an order whose final fill
            // event never arrived is still `0.1 of 17.86` here while the venue
            // says FILLED. Closing a deal on that stale figure sends a market
            // sweep for coins the take-profit already sold. Price stays local
            // — Binance answers `0` for a market order's price. A venue that
            // states no fill size keeps the old reading of the row (and its
            // FILLED→origQty fallback, which must not run on venue units).
            const venueRaw = +request.data.executedQty
            if (Number.isFinite(venueRaw) && venueRaw > 0) {
              find.executedQty = await this.convertOrderExecutedQty(
                request.data,
              )
              const venueQuote = await this.convertOrderQuoteQty(
                request.data.symbol,
                request.data.cummulativeQuoteQty,
              )
              // KuCoin futures' own value is rebuilt elsewhere, not trusted.
              if (
                !this.kucoinFullFutures &&
                venueQuote &&
                Number.isFinite(+venueQuote) &&
                +venueQuote > 0
              ) {
                find.cummulativeQuoteQty = venueQuote
              }
            } else {
              find.executedQty = await this.convertOrderExecutedQty(find)
            }
            // This answer may be the only report of the fill, so its fee is
            // saved with it. Spec 640.
            if (request.data.status === 'FILLED') {
              const fee = feeAfterFilledLookup(
                this.data?.exchange,
                find,
                request.data,
              )
              if (fee) {
                Object.assign(find, fee)
              }
            }
            this.ordersDb
              .updateData({ clientOrderId: origId }, find)
              .then((res) => {
                if (res.status === StatusEnum.notok) {
                  this.handleErrors(
                    res.reason,
                    'handleUnknownOrder()',
                    'Save regular order',
                    false,
                    false,
                    false,
                  )
                }
              })
            this.emit('bot update', find)
            this.deleteOrder(find.clientOrderId)
            if (request.data.status !== 'CANCELED') {
              this.setOrder(find)
            }

            this.handleLog(
              `Save order ${find.clientOrderId} with status ${find.status}`,
            )
            if (request.data.status === 'FILLED') {
              return find
            }
          } else {
            this.handleLog(
              `Order ${origId} already processed while request was in progress`,
            )
            if (request.data.status === 'FILLED') {
              return find
            }
          }
        }
      }
    }
    return null
  }

  /**
   * Did `getOrder` turn a venue CANCELED with a partial execution into this
   * FILLED row? Such a row is booked, but never anchors a grid. Spec 445.
   */
  isPromotedCancel(order: { clientOrderId?: string }): boolean {
    return (
      !!order?.clientOrderId &&
      !!this.promotedCancelIds?.has(`${order.clientOrderId}`)
    )
  }

  /**
   * Check is given order newer than saved one<br />
   *
   * Check by time<br />
   *
   * If time is the same - by side and price <br />
   *
   * If given order is newer - set it to {@link MainBot#lastOrder}
   *
   * @param {number} time Order update time
   * @param {number} price Order price
   * @param {OrderSideEnum} side Order side
   * @return {boolean} if given order is newer
   */

  isLastOrder(time: number, price: number, side: OrderSideEnum): boolean {
    if (this.lastOrder.price === 0) {
      this.lastOrder = {
        time,
        price,
        side,
      }
      return true
    }
    if (side === this.lastOrder.side && side === OrderSideEnum.sell) {
      if (price > this.lastOrder.price) {
        this.lastOrder = {
          time,
          price,
          side,
        }
        return true
      }
    } else if (side === this.lastOrder.side && side === OrderSideEnum.buy) {
      if (price < this.lastOrder.price) {
        this.lastOrder = {
          time,
          price,
          side,
        }
        return true
      }
    } else if (side !== this.lastOrder.side) {
      this.lastOrder = {
        time,
        price,
        side,
      }
      return true
    }
    return false
  }

  /**
   * Check new order in array of placed/pending orders
   *
   * @param {Grid} n order to find
   * @returns {boolean} Indicates order exist or not
   */

  isOrderExist(n: Grid, type: TypeOrderEnum): boolean {
    if (this.orders && this.orders.size > 0) {
      return Boolean(
        this.getOrdersByStatusAndDealId({
          status: this.orderStatuses,
        }).find(
          (o) =>
            parseFloat(o.price) === n.price &&
            o.side === n.side &&
            parseFloat(o.origQty) === n.qty &&
            o.typeOrder === type,
        ),
      )
    }
    return false
  }

  /**
   * Get order status from stream msg
   *
   * @param {ExecutionReport}
   */

  getOrderStatus(msg: ExecutionReport) {
    return msg.eventType === 'executionReport'
      ? msg.orderStatus === 'CANCELED'
        ? (msg.originalClientOrderId as string)
        : msg.newClientOrderId
      : msg.clientOrderId
  }

  async convertExecutionReportToOrder(
    _msg: ExecutionReport,
    process?: boolean,
  ): Promise<Order | null> {
    const msg = this.convertCoinbaseOrder(_msg)
    if (this.hyperliquid && this.data?.exchange) {
      const pair = await this.sharedData.getPairByCode(
        this.data.exchange,
        msg.symbol,
      )
      if (pair) {
        msg.symbol = pair
      }
    }
    let ed = await this.getExchangeInfo(msg.symbol)
    const orderId = this.getOrderStatus(msg)
    const base = parseFloat(msg.totalTradeQuantity)
    const updateTime = msg.orderTime || msg.eventTime || new Date().getTime()
    const quote =
      msg.eventType === 'executionReport'
        ? parseFloat(msg.totalQuoteTradeQuantity)
        : 0
    const reportPrice = (precision?: number) =>
      (msg.eventType === 'executionReport'
        ? quote !== 0 && base !== 0
          ? averageFillPrice(quote, base, precision)
          : parseFloat(msg.price)
        : +msg.averagePrice || +msg.price) || +msg.price
    let price = reportPrice(ed?.priceAssetPrecision)
    if (msg.liquidation && this.futures) {
      const liquidationOrder: Order = {
        symbol: msg.symbol,
        orderId: `${msg.orderId}` || `${this.data?.exchange}_liq_${v4()}`,
        clientOrderId: orderId || `${this.data?.exchange}_liq_${v4()}`,
        updateTime: msg.eventTime,
        price: this.kucoinFullFutures ? msg.price : `${price}`,
        origQty: '0',
        executedQty: '0',
        status: 'FILLED',
        type: 'LIMIT',
        side: msg.side,
        botId: this.botId,
        exchange: this.data?.exchange ?? ExchangeEnum.binanceUsdm,
        exchangeUUID: this.data?.exchangeUUID ?? '',
        typeOrder: TypeOrderEnum.liquidation,
        userId: this.userId,
        baseAsset: ed?.baseAsset.name ?? '',
        quoteAsset: ed?.quoteAsset.name ?? '',
        origPrice: `${price}`,
        reduceOnly: true,
        positionSide: this.hedge
          ? msg.side === 'SELL'
            ? PositionSide.LONG
            : PositionSide.SHORT
          : PositionSide.BOTH,
        liquidation: true,
      }
      return liquidationOrder
    }
    let find = this.getOrderFromMap(orderId)
    if (!find) {
      const findInDb = await this.ordersDb.readData({
        clientOrderId: orderId,
        botId: this.botId,
        userId: this.userId,
      })
      if (findInDb.status === StatusEnum.ok) {
        if (!findInDb.data.result) {
          this.handleDebug(`Order ${orderId} not found in DB`)
        } else {
          find = {
            ...findInDb.data.result,
            _id: `${findInDb.data.result._id}`,
          }
        }
      }
      if (findInDb.status === StatusEnum.notok) {
        this.handleErrors(
          `Cannot get order from DB: ${findInDb.reason}`,
          'process orders',
          'get order from db',
          false,
          false,
          false,
        )
      }
    }
    if (!find && this.krakenSpot && msg.orderId) {
      // Kraken spot has no cl_ord_id: the user-stream execution report carries
      // the Kraken txid as its clientOrderId, so the lookups above (keyed by our
      // "D-…"/"GRID-…" client id) never match and the fill was silently dropped
      // (forum #4890). Fall back to the exchange orderId (txid) — which we DO
      // store on the local order — so resting-limit fills register in real time.
      const byOrderId =
        this.allOrders.find((o) => o.orderId && o.orderId === msg.orderId) ||
        undefined
      if (byOrderId) {
        find = byOrderId
      } else {
        const findByOrderId = await this.ordersDb.readData({
          orderId: msg.orderId,
          botId: this.botId,
          userId: this.userId,
        })
        if (
          findByOrderId.status === StatusEnum.ok &&
          findByOrderId.data.result
        ) {
          find = {
            ...findByOrderId.data.result,
            _id: `${findByOrderId.data.result._id}`,
          }
        }
      }
    }
    if (!find) {
      return null
    }
    // Kraken spot's closing report can arrive without a pair. The stored order
    // knows it, and with it the precision of the price (spec 509 §4.1).
    if (!ed && find.symbol) {
      ed = await this.getExchangeInfo(find.symbol)
      price = reportPrice(ed?.priceAssetPrecision)
    }
    if (
      process &&
      find.status === 'FILLED' &&
      msg.orderStatus !== 'FILLED' &&
      (([
        ExchangeEnum.binance,
        ExchangeEnum.binanceUsdm,
        ExchangeEnum.binanceCoinm,
        ExchangeEnum.binanceUS,
      ].includes(find.exchange) &&
        tradedAsTaker(find)) ||
        [
          ExchangeEnum.bitget,
          ExchangeEnum.bitgetCoinm,
          ExchangeEnum.bitgetUsdm,
        ].includes(find.exchange))
    ) {
      this.handleDebug(`Order ${orderId} already filled`)
      return null
    }
    // Read BEFORE the merge below rewrites them onto the copy — the comparison
    // is between the row the engine HOLDS and the report as converted, so both
    // quantities and both timestamps are in the same units. Spec 090 §4.2.
    const held = { status: find.status, updateTime: find.updateTime }
    const order = { ...find }
    // The venue just told us about this order, so it demonstrably exists and
    // any decision to stop polling it is void. This is the push half of the
    // quarantine invariant, and it has to be explicit: `{ ...find }` copies the
    // whole order, so without this a quarantined order that started filling
    // would keep its flag and stay unpolled while it was visibly alive.
    // (The pull half is free — `mergeCommonOrderWithOrder` rebuilds from the
    // exchange payload and never re-adds `quarantine`.)
    delete order.quarantine
    if (
      msg.orderStatus === 'CANCELED' ||
      msg.orderStatus === 'FILLED' ||
      msg.orderStatus === 'PARTIALLY_FILLED' ||
      msg.orderStatus === 'NEW' ||
      msg.orderStatus === 'EXPIRED'
    ) {
      order.status = msg.orderStatus
    }
    order.orderId = msg.orderId
    order.executedQty = this.coinm
      ? order.exchange === ExchangeEnum.bybitCoinm || this.isBitget
        ? msg.totalTradeQuantity
        : `${
            (+msg.totalTradeQuantity * (ed?.quoteAsset.minAmount ?? 1)) / price
          }`
      : this.sizedInContracts
        ? `${this.math.round(
            +msg.totalTradeQuantity /
              (await this.getOKXDenominator(msg.symbol)),
            await this.baseAssetPrecision(order.symbol),
          )}`
        : msg.totalTradeQuantity
    order.cummulativeQuoteQty = this.kucoinFutures
      ? `${+msg.price * +order.executedQty}`
      : msg.eventType === 'executionReport'
        ? await this.convertOrderQuoteQty(
            msg.symbol,
            msg.totalQuoteTradeQuantity,
          )
        : `${(+msg.averagePrice || +msg.price) * +order.executedQty}`
    if (this.hyperliquid) {
      order.type = find.type
    }
    if (`${price}` !== order.price && price !== 0) {
      order.type === OrderTypeEnum.market
    }
    order.updateTime = updateTime
    if (price !== 0) {
      order.price = `${price}`
    }
    // An order's state only moves forward, but the stream's delivery order is
    // not guaranteed: production has a `NEW` acknowledgement arriving 10 ms
    // AFTER the `PARTIALLY_FILLED` it precedes, carrying the venue's own
    // earlier timestamp. Applied, it puts `NEW`/`0` over a real fill, and
    // every guard written for a part-filled base entry then reads that —
    // `shouldSettlePartialBaseEntry` declines a `NEW` row, and `checkBaseOrder`
    // falls through to the arm that cancels the entry and places a SECOND base
    // order on a position the account already holds. Dropped here rather than
    // downstream, because this is the merge that loses the fill and
    // `processOrderQueue` persists whatever it is handed. `handleLog`, not
    // `handleDebug`: the bot services do not run at debug level, and once this
    // stops causing harm the line is the only trace the condition leaves.
    // Spec 090 §4.2/§4.4.
    if (process && executionReportRewindsOrder(held, order)) {
      this.handleLog(
        `Order ${orderId} report ${order.status} at ${order.updateTime} is older than the ${held.status} row held at ${held.updateTime}. Ignoring it`,
      )
      return null
    }
    // The same rewind with an equal timestamp, which the rule above lets
    // through by design: a `PARTIALLY_FILLED` for the full quantity delivered
    // just after the `FILLED`. `updateOrderOnDb` already refuses it; applied
    // here it puts a filled order back in the live-status index, where a combo
    // grid reads it as a resting level and never places its counter. Spec 114.
    if (process && executionReportUnfillsOrder(held, order)) {
      this.handleLog(
        `Order ${orderId} report ${order.status} at ${order.updateTime} would reopen the FILLED row held at ${held.updateTime}. Ignoring it`,
      )
      return null
    }
    // The same rewind over a cancelled row whose `updateTime` is not the time
    // of the cancel, so the rule above cannot date it. Applied, it puts a dead
    // order back among the live ones, and the next re-size cancels that one
    // and leaves the real take profit resting. Spec 090 §6.
    const cancelledAt = this.confirmedCancels?.get(`${msg.orderId}`)
    if (
      process &&
      acknowledgementPredatesCancel(cancelledAt, {
        status: msg.orderStatus,
        updateTime,
        executedQty: base,
      })
    ) {
      this.handleLog(
        `Order ${orderId} report ${msg.orderStatus} at ${updateTime} is for an order confirmed cancelled at ${cancelledAt}. Ignoring it`,
      )
      return null
    }
    // The report's own time replaces the one taken from our cancel's answer.
    if (
      process &&
      (msg.orderStatus === 'CANCELED' || msg.orderStatus === 'EXPIRED')
    ) {
      this.noteConfirmedCancel(msg.orderId, updateTime)
    }
    // The venue told us what this trade cost. websocket-connector has always
    // forwarded `commission`/`commissionAsset` on both `executionReport` and
    // `ORDER_TRADE_UPDATE`, and this converter has always thrown them away —
    // so `deal.feePaid` fell back to `qty * price * storedFeeRate` even for
    // fills the venue had already priced for us. It matters most on Binance,
    // whose order endpoints report no fee at all: for an order that rests and
    // fills later this is the only source there is.
    //
    // Accumulated, not assigned: the stream reports per TRADE, so a partially
    // filled order arrives in slices. `accrueStreamFee` keeps that idempotent
    // against a replayed report via the trade-id high-water mark.
    Object.assign(
      order,
      accrueStreamFee(order, {
        ...msg,
        ...streamBuilderFee(
          msg,
          this.asterStreamBuilderFeeRate,
          order.baseAsset,
          order.quoteAsset,
          asterFeeAssetOf(
            this.data?.exchange,
            order.side,
            order.baseAsset,
            order.quoteAsset,
          ),
        ),
      }),
    )
    // Every other venue (`websocket-connector-sh` spec 003), plus paper
    // trading's `feeSide` (spec 019): already order-level running totals by
    // the time they reach here — ASSIGNED, not accumulated, unlike
    // Binance's per-trade `commission` above.
    Object.assign(order, streamFeeFields(msg))
    return order
  }

  async mergeCommonOrderWithOrder(co: CommonOrder, o: Order): Promise<Order> {
    // A quantity the payload does not STATE must not overwrite the one we
    // already hold (spec 028 §4.3). `{ ...co }` rebuilds the order from the
    // payload, so an absent field silently destroys ours — and the result of
    // that is not a zero but an `undefined` that every consumer downstream
    // reads as NaN. `closeDeal` read one as its close quantity and wrote
    // `deal.size = NaN`. A stated `'0'` is a statement and still wins.
    const executedQty = statesQuantity(co.executedQty)
      ? co.executedQty
      : o.executedQty
    const cummulativeQuoteQty = statesQuantity(co.cummulativeQuoteQty)
      ? co.cummulativeQuoteQty
      : o.cummulativeQuoteQty
    // Deliberately the PAYLOAD's own figures, not the fallbacks above: a
    // venue that states an executed quantity but no executed value has always
    // been priced as `co.price * co.executedQty`, and substituting our stale
    // `cummulativeQuoteQty` there would silence that derivation with a `'0'`.
    // The fallbacks decide what the ORDER carries; this decides its price.
    const quote =
      co.cummulativeQuoteQty && !this.sizedInContracts
        ? +co.cummulativeQuoteQty
        : +co.price * +co.executedQty
    const base = +co.executedQty
    let price = this.coinm
      ? +(o.avgPrice || '0') || +o.price
      : // `Number.isFinite` and not `!== 0`: NaN is not equal to 0 either, so
        // the old test PASSED for a payload stating neither figure and priced
        // the order at `round(NaN / NaN)` -> NaN -> 0, writing a zero over the
        // real limit price (spec 028 §4.4). Unresolvable now falls back to our
        // own price, exactly like the zero case always has.
        Number.isFinite(quote) &&
          quote !== 0 &&
          Number.isFinite(base) &&
          base !== 0
        ? averageFillPrice(
            quote,
            base,
            (await this.getExchangeInfo(o.symbol))?.priceAssetPrecision,
          )
        : +o.price
    price = isNaN(price) ? 0 : price
    // A `FILLED` the payload does nothing to support is not an answer about a
    // fill, and acting on it is irreversible: the row goes terminal, the deal
    // closes on it, and nothing re-opens either (spec 028 §4.2). Keep what we
    // know and let the next poll — which normally carries real numbers —
    // promote the order properly. NOT `quarantine`, which means "stop polling"
    // and is the opposite of what this order needs.
    const evidenceFreeFill =
      co.status === 'FILLED' && o.status !== 'FILLED' && isFillEvidenceFree(co)
    if (evidenceFreeFill) {
      // The only narration this write path has ever had is `handleDebug`,
      // which the bot services do not run at — so a promotion that stranded a
      // deal left no log line anywhere at all. This one names itself.
      this.handleWarn(
        `Order ${o.clientOrderId} (${o.typeOrder}): ${this.data?.exchange} answered FILLED with no fill evidence ` +
          `(executedQty ${co.executedQty}, cummulativeQuoteQty ${co.cummulativeQuoteQty}, updateTime ${co.updateTime}, ` +
          `${co.fills?.length ?? 0} fill(s)) — keeping local status ${o.status} and re-asking`,
      )
    }
    return {
      ...co,
      // An observed fee already on the local order must survive a lookup that
      // reports none. `{ ...co }` rebuilds the order from the exchange payload,
      // so without this an order whose fee arrived on the user stream — the
      // only source Binance has for a resting fill — would have it erased by
      // the next poll, silently, and book as an estimate again. Only a payload
      // that actually states a fee is allowed to overwrite one.
      ...observedFeeOf(hasObservedFee(co, o.exchange) ? co : o),
      // The trade-id watermark only ever moves forward and is never rebuilt
      // from an exchange payload, so it has to be carried across explicitly.
      // Losing it would let an already-counted stream trade be added a second
      // time; keeping a stale one can only ever skip an old trade, which is
      // the safe direction to be wrong in.
      feeTradeId: o.feeTradeId,
      // A payload whose fills name the venue's trade ids decides the fee and
      // moves the mark up to them, so the stream's reports of those same
      // trades are not counted on top (see `feeAfterAnswerFills`).
      ...feeAfterAnswerFills(o.exchange, o, co),
      _id: o._id,
      // Our local order id is authoritative — never let the exchange's echoed
      // clientOrderId win. For most exchanges co.clientOrderId === o.clientOrderId
      // so this is a no-op, but on Kraken spot the connector resolves orders by
      // txid (there's no cl_ord_id), so co.clientOrderId is the txid; keeping it
      // would rekey/duplicate the order in the map and corrupt the DB row on the
      // reconcile path (forum #4890).
      clientOrderId: o.clientOrderId,
      exchange: o.exchange,
      exchangeUUID: o.exchangeUUID,
      typeOrder: o.typeOrder,
      botId: o.botId,
      userId: o.userId,
      dealId: o.dealId,
      baseAsset: o.baseAsset,
      quoteAsset: o.quoteAsset,
      origPrice: o.origPrice,
      // Placement stamps never come back from a venue payload (spec 050 §3.3).
      ...placementStampsOf(o),
      price: `${price}` || o.price,
      executedQty,
      cummulativeQuoteQty,
      status: evidenceFreeFill ? o.status : co.status,
      updateTime: evidenceFreeFill ? o.updateTime : co.updateTime,
      tpSlTarget: o.tpSlTarget,
      minigridId: o.minigridId,
      minigridBudget: o.minigridBudget,
      dcaLevel: o.dcaLevel,
      addFundsId: o.addFundsId,
      // A reduce-funds order is told apart from a closing one only by this id
      // — no venue payload carries it. Dropping it here re-books a reduce that
      // filled while the bot was away as a deal close, stranding the rest of
      // the position.
      reduceFundsId: o.reduceFundsId,
      addFundsRequest: o.addFundsRequest,
      reduceFundsRequest: o.reduceFundsRequest,
      // Placement stamps a venue never echoes: the DCA order's ladder level
      // (spec 233 — its fill names its level) and a stop-loss target's flag
      // (decides which configured target list its fill counts against).
      ladderLevel: o.ladderLevel,
      sl: o.sl,
      positionEntry: o.positionEntry,
      liquidation: o.liquidation,
    }
  }

  /**
   * A client order id the venue can actually carry.
   *
   * Each arm is a venue's own ceiling, not a preference. Kraken SPOT's is the
   * tightest: Kraken accepts a native `cl_ord_id` in exactly three forms — long
   * UUID (8-4-4-4-12 hex), short UUID (32 hex, no dashes), or FREE ASCII TEXT
   * of at most 18 characters. The default 35-character id is none of them, 17
   * over the free-text ceiling, so the connector had to hash it to
   * `sha256(id).slice(0,32)` before it could be sent — which resolves fine, but
   * means the id on our order row is NOT the id Kraken holds, and every call
   * site that wants to address the order has to re-derive the encoding. Fitting
   * the id inside 18 characters removes the encoding: what we store is what the
   * venue was told.
   *
   * The random tail is `18 - prefix.length - 1`, so the longest prefix in the
   * codebase (`GRID-STAB`) still gets 8 characters out of `utils.id()`'s
   * 62-character alphabet — 62^8 ≈ 2.2e14, against the tens of orders a bot
   * holds at once. That bound is asserted over the prefixes actually in use by
   * `krakenOrderId.spec.ts`, so a longer prefix fails the suite instead of
   * silently eating the entropy. Spot only: Kraken futures and every paper
   * variant have no such limit.
   *
   * See `specs/010.kraken-spot-client-order-id-length.md` and the connector's
   * `specs/003.kraken-spot-native-cl-ord-id.md` (the three-way discriminator
   * that reads this length back).
   */
  getOrderId(prefix: string) {
    if (this.hyperliquid) {
      return '0x' + crypto.randomBytes(16).toString('hex')
    }
    // `maxLength` is a budget the id stops one character short of — the tail is
    // `maxLength - prefix.length - 2` — so the 36 default yields 35 characters.
    // Kraken spot therefore asks for its 18-character ceiling plus one.
    const maxLength = this.krakenSpot
      ? KRAKEN_CL_ORD_ID_MAX_LENGTH + 1
      : this.okx || this.mexc
        ? 32
        : 36
    const exchangePrefix =
      this.okx ||
      this.data?.exchange === ExchangeEnum.binance ||
      this.data?.exchange === ExchangeEnum.binanceUsdm ||
      this.data?.exchange === ExchangeEnum.binanceCoinm
        ? this.brokerCode
        : ''
    let idString = `${exchangePrefix}${prefix}-${id(
      maxLength - exchangePrefix.length - (prefix.length + 1) - 1,
    )}`
    if (this.okx) {
      idString = idString.replace(/-/g, '')
      idString =
        idString.length < maxLength
          ? `${idString}${id(maxLength - idString.length)}`
          : idString
    }

    return idString
  }

  async calculateAbstractPosition(
    order: { qty: number; price: number; side: Order['side']; symbol: string },
    position: PositionInBot,
  ) {
    const current = { ...position }
    const { qty, price, side, symbol } = order
    const ed = await this.getExchangeInfo(symbol)
    const baseAssetPricision = await this.baseAssetPrecision(symbol)
    if (!ed) {
      this.handleErrors(
        `Cannot find exchange info for ${symbol}`,
        'calculate position',
      )
    }
    const orderCoinm = this.math.round(
      (qty * price) / (ed?.quoteAsset.minAmount ?? 1),
      0,
    )
    const positionCoinm = this.math.round(
      (current.qty * current.price) / (ed?.quoteAsset.minAmount ?? 1),
      0,
    )
    if (
      (current.side === PositionSide.LONG && side === 'BUY') ||
      (current.side === PositionSide.SHORT && side === 'SELL')
    ) {
      const totalQty =
        this.coinm && !this.isBitget
          ? positionCoinm + orderCoinm
          : qty + current.qty
      // Spec 414: an inverse contract's entry is the contract-weighted
      // HARMONIC mean, not the arithmetic one (which sits above it).
      current.price =
        this.coinm && !this.isBitget
          ? this.math.round(
              inverseAverageEntry(
                positionCoinm,
                current.price,
                orderCoinm,
                price,
              ),
              ed?.priceAssetPrecision,
            )
          : this.math.round(
              (current.qty * current.price + price * qty) / totalQty,
              ed?.priceAssetPrecision,
            )
      current.qty =
        this.coinm && !this.isBitget
          ? (totalQty * (ed?.quoteAsset.minAmount ?? 1)) / current.price
          : totalQty
    } else {
      const totalQty =
        this.coinm && !this.isBitget
          ? positionCoinm - orderCoinm
          : current.qty - qty
      if (
        Math.abs(totalQty) <= Number.EPSILON ||
        (this.coinm && !this.isBitget && totalQty < 1 && current.qty !== 0)
      ) {
        current.qty = 0
        current.price = 0
      } else if (totalQty < 0) {
        current.side =
          order.side === 'BUY' ? PositionSide.LONG : PositionSide.SHORT
        current.qty =
          this.coinm && !this.isBitget
            ? Math.abs((totalQty * (ed?.quoteAsset.minAmount ?? 1)) / price)
            : Math.abs(totalQty)
        current.price = price
      } else {
        current.qty =
          this.coinm && !this.isBitget
            ? Math.abs(
                (totalQty * (ed?.quoteAsset.minAmount ?? 1)) / current.price,
              )
            : totalQty
      }
    }
    return { ...current, qty: this.math.round(current.qty, baseAssetPricision) }
  }

  allowToProcessBr(_orderId: string, _type?: TypeOrderEnum) {
    return true
  }

  /**
   * Whether `buyRemainder` may buy this order's unfilled rest at MARKET.
   * Always, here; the DCA engine says no for the base entry of a bot that may
   * not enter at market, whose remainder rests as a LIMIT instead (spec `111`).
   * Spec `235`.
   */
  protected async remainderMayGoToMarket(_order: Order): Promise<boolean> {
    return true
  }

  private async buyRemainder(order: Order, count = 1): Promise<Order> {
    if (count >= 20) {
      return order
    }
    // ⚠️ DO NOT lift this for futures / reduce-only orders in general. It was
    // tried and reverted; the reason it exists is real, it just was never
    // written down.
    //
    // `diff` below is derived from the ORDER (`origQty - executedQty`) — spot
    // semantics, per this method's original design ("difference between initial
    // balances and current balances"). That quantity does NOT describe a futures
    // POSITION, so a reduce-only remainder order for it can be refused outright
    // rather than clamped to what remains.
    //
    // Measured on prod 2026-08-30, with this gate narrowed to let `dealTP`
    // through: 15 reduce-only remainder orders went out over 18.3h across
    // binanceUsdm / krakenUsdm / bybitLinear / bitgetUsdm, and ALL 15 came back
    // with `executedQty: 0`. But the rejection reasons split in a way that
    // matters: binanceUsdm/bybitLinear/bitgetUsdm said `ReduceOnly Order is
    // rejected.` — refused outright, no carve-out helps. krakenUsdm said
    // `wouldNotReducePosition` — consistent with "the ask was bigger than the
    // open position", which IS recoverable by asking for less. Kraken futures
    // has no true market order; its `mkr` type is IOC with a 1% price-protection
    // band, so a close that can't fill within the band at send time comes back
    // `FILLED` for whatever the band allowed, with the rest cancelled by the
    // venue itself — never `PARTIALLY_FILLED`, so this recovery path is the only
    // one that ever sees the shortfall (spec 002).
    //
    // No position lookup needed: `canRecoverReduceOnlyRemainder` only lets
    // krakenUsdm MARKET orders through, and `diff` stays order-derived as
    // above. If that ask is still bigger than the real position, the venue
    // rejects it, `buyRemainderOrder` below comes back falsy, and the
    // `if (buyRemainderOrder && ...)` gate simply doesn't fire — the function
    // falls through to `return order`, which already carries every quantity
    // recovered by earlier, successful iterations. The other three venues stay
    // excluded per the measurement above.
    //
    // The "97% of reduce-only underfills strand" statistic that motivated the
    // original, broader attempt was computed from order-side BUY-minus-SELL
    // sums, which do not net correctly on futures — do not trust it without
    // re-deriving it from positions.
    if (
      order.reduceOnly &&
      !canRecoverReduceOnlyRemainder(order.exchange, order)
    ) {
      return order
    }
    if (
      order.typeOrder === TypeOrderEnum.rebalance ||
      // main-app spec 044: a funding trade has no remainder to chase; what
      // filled is what the lot records.
      order.typeOrder === TypeOrderEnum.funding
    ) {
      return order
    }
    if (
      !isNaN(+order.executedQty) &&
      isFinite(+order.executedQty) &&
      +order.executedQty !== 0 &&
      +order.executedQty < +order.origQty &&
      (order.status === 'FILLED' ||
        ([ExchangeEnum.bybit].includes(order.exchange) &&
          order.type === 'MARKET' &&
          order.status === 'CANCELED')) &&
      !this.coinm
    ) {
      // Cancelled, not under-filled: what filled is the order. Spec `156`.
      if (isCancelledLimitDcaOrder(order)) {
        this.handleLog(
          `Order ${order.clientOrderId} not ${order.side} full qty: executed - ${order.executedQty}, total - ${order.origQty}, the rest was cancelled on the exchange — no remainder order sent, count ${count}`,
        )
        return order
      }
      // A LIMIT-only entry rests its remainder (spec `111`); buying it here as
      // well bought it twice. Before the set below, so nothing is marked as
      // topped up. Spec `235`.
      if (!(await this.remainderMayGoToMarket(order))) {
        this.handleLog(
          `Order ${order.clientOrderId} not ${order.side} full qty: executed - ${order.executedQty}, total - ${order.origQty}, the bot does not enter at market — no remainder order sent, count ${count}`,
        )
        return order
      }
      const fullAmount =
        count === 1 &&
        this.botType === BotType.dca &&
        (this.data?.settings as DCABotSettings).remainderFullAmount &&
        order.typeOrder === TypeOrderEnum.dealStart
      this.partiallyFilledFilledSet.add(order.clientOrderId)
      const ed = await this.getExchangeInfo(order.symbol)
      let diff = +order.origQty - +order.executedQty
      const price = await this.getLatestPrice(order.symbol)
      let diffMore =
        diff > (ed?.baseAsset.minAmount ?? Infinity) &&
        diff * price > (ed?.quoteAsset.minAmount ?? Infinity)
      if (
        !diffMore &&
        fullAmount &&
        ed?.baseAsset.minAmount &&
        // Spec `153` §1.1. Bybit refuses a top-up worth less than the pair's
        // minimum order value, so the replacement below can never fill there.
        // It is skipped, not raised to that minimum.
        isBelowVenueMinOrderValue(
          order.exchange,
          order.side,
          ed.baseAsset.minAmount,
          price,
          ed.quoteAsset?.minAmount,
        )
      ) {
        this.handleLog(
          `Order ${order.clientOrderId} not ${order.side} full qty: executed - ${order.executedQty}, total - ${order.origQty}, diff - ${diff}, top-up of ${ed.baseAsset.minAmount} worth ${ed.baseAsset.minAmount * price} is below the exchange minimum order value ${ed.quoteAsset?.minAmount} and is not sent, count ${count}`,
        )
      } else if (!diffMore && fullAmount && ed?.baseAsset.minAmount) {
        this.handleLog(
          `Order ${order.clientOrderId} not ${order.side} full qty: executed - ${order.executedQty}, total - ${order.origQty}, diff - ${diff}, remainder is less than allowed on exchange and will be increased to exchange minimum ${ed.baseAsset.minAmount}, count ${count}`,
        )
        diff = ed?.baseAsset.minAmount ?? +order.origQty
        diffMore = true
      }
      if (diffMore) {
        this.handleLog(
          `Order ${order.clientOrderId} not ${order.side} full qty: executed - ${order.executedQty}, total - ${order.origQty}, diff - ${diff}, count ${count}`,
        )
        if (ed) {
          const buyRemainderOrder = await this.sendGridToExchange(
            {
              price: this.math.round(
                await this.getLatestPrice(ed.pair),
                ed?.priceAssetPrecision,
              ),
              qty: this.math.round(
                diff,
                await this.baseAssetPrecision(ed.pair),
                false,
                true,
              ),
              number: 1,
              side:
                order.side === 'BUY' ? OrderSideEnum.buy : OrderSideEnum.sell,
              newClientOrderId: this.getOrderId('GA-BR'),
              type: TypeOrderEnum.br,
            },
            {
              type: 'MARKET',
              dealId: order.dealId,
              positionSide: order.positionSide
                ? order.positionSide === 'BOTH'
                  ? PositionSide.BOTH
                  : order.positionSide === 'LONG'
                    ? PositionSide.LONG
                    : PositionSide.SHORT
                : undefined,
              reduceOnly: order.reduceOnly,
            },
            ed,
            false,
            false,
            true,
          )

          if (
            buyRemainderOrder &&
            (buyRemainderOrder.status === 'FILLED' ||
              // A remainder order the venue ended after executing part of it.
              // Anything not recognised here is dropped from the row while
              // still having been bought — see the predicate. Spec `057` §4.5.
              isVenueCanceledRemainderFill(
                order.exchange,
                order.type,
                buyRemainderOrder,
              ))
          ) {
            this.handleLog(
              `Buy remainder executed - ${buyRemainderOrder.clientOrderId}, ${
                buyRemainderOrder.side
              }, base - ${buyRemainderOrder.executedQty}, quote - ${
                +buyRemainderOrder.executedQty * +buyRemainderOrder.price
              }, price - ${buyRemainderOrder.price}, time ${
                buyRemainderOrder.transactTime
              }, count ${count}`,
            )
            const totalBase = this.math.round(
              +order.executedQty + +buyRemainderOrder.executedQty,
              await this.baseAssetPrecision(ed.pair),
            )
            const totalQuote =
              +order.executedQty * +order.price +
              +buyRemainderOrder.executedQty * +buyRemainderOrder.price
            const price = this.math.round(
              totalQuote / totalBase,
              ed?.priceAssetPrecision,
            )
            if (!isNaN(price)) {
              order.price = `${price}`
              order.executedQty = `${totalBase}`
              order.cummulativeQuoteQty = `${totalQuote}`
              order.status = 'FILLED'
            }
            this.handleLog(
              `Total order ${order.clientOrderId}, ${order.price}, base: ${order.executedQty}, quote: ${order.cummulativeQuoteQty} ${order.side}, ${order.updateTime}, count ${count}`,
            )
            order = await this.buyRemainder(order, count + 1)
          }
        }
      } else {
        this.handleLog(
          `Order ${order.clientOrderId} not ${order.side} full qty: executed - ${order.executedQty}, total - ${order.origQty}, diff - ${diff}, but remainder is less than allowed on exchange, count ${count}`,
        )
      }
    }
    return order
  }

  /**
   * @param settledBaseEntry the caller is a DCA base entry the engine has
   * already settled — the row is terminal, its quantities are venue-reported
   * BASE amounts, and the deal it opens has not been booked yet. Only that
   * caller may pass `true`, and it is the only way past the `coinbase` skip
   * inside. Spec `057` §4.4.
   */
  @IdMute(
    mutex,
    (order: Order) =>
      `${order.botId}${order.clientOrderId}fillPartiallyFilledOrder`,
  )
  async fillPartiallyFilledOrder(
    order: Order,
    settledBaseEntry = false,
  ): Promise<Order> {
    if (!this.allowToProcessBr(order.clientOrderId, order.typeOrder)) {
      return order
    }
    // A POST-MUTEX RE-READ, and it has to come before the venue guard below.
    // The mutex on this method serialises the settle's call and the venue's own
    // cancel report for the same order, so whoever arrives second is holding a
    // snapshot taken BEFORE the remainder was merged in. `processOrderQueue`
    // writes back whatever this returns — `deleteOrder` then `setOrder` — so a
    // stale copy returned here replaces the merged row in the order map, and
    // every ledger that recomputes from the map (`getAvgPrice`, the
    // `levels.complete` recompute, `findBaseOrderByDeal`) then reads the
    // fraction that filled on the book instead of the whole entry. The merged
    // row stays in Mongo, so the engine and its own database disagree until the
    // next reload: an entry for 3334.9 units that traded 100.4 on the book and
    // bought the other 3206.1 at market priced its take profit off the DCA
    // order alone and reported one order where the deal used two. Spec `088`.
    if (this.partiallyFilledFilledSet.has(order.clientOrderId)) {
      const processed = this.getOrderFromMap(order.clientOrderId)
      return processed ?? order
    }
    // Undocumented, and older than this repository's history — so it is kept
    // for the stream-driven path it was written for rather than removed on a
    // guess. A settled base entry opts out: the remainder it sends is a fresh
    // MARKET order, and `sendOrderToExchange` is what applies Coinbase's
    // quote-denomination to it.
    //
    // Not narrowed by the re-read above, which places nothing and sends
    // nothing — it returns a row that is already in the map. On this venue
    // `buyRemainder` is the only thing that fills that set and is reachable
    // only from here, with `settledBaseEntry`, so the set holds settled base
    // entries and nothing else. Spec `057` §4.4/§5.
    if (!settledBaseEntry && this.data?.exchange === ExchangeEnum.coinbase) {
      return order
    }
    const sweepId = order.clientOrderId
    ;(this.remainderSweepsRunning ??= new Set()).add(sweepId)
    try {
      const swept = this.buyRemainder(order)
      ;(this.remainderSweepResults ??= new Map()).set(sweepId, swept)
      order = await swept
    } finally {
      this.remainderSweepsRunning?.delete(sweepId)
      this.remainderSweepResults?.delete(sweepId)
    }
    this.orders.set(order.clientOrderId, order)
    return order
  }

  private convertCoinbaseOrder(order: ExecutionReport): ExecutionReport {
    if (this.data?.exchange !== ExchangeEnum.coinbase) {
      return order
    }
    const findOrder = this.getOrderFromMap(
      (order as SpotUpdate).newClientOrderId,
    )
    if (!findOrder) {
      return order
    }
    const price = order.price || findOrder.price
    const totalQuoteTradeQuantity = +price * +order.totalTradeQuantity
    const result = {
      ...order,
      price,
      quantity: findOrder.origQty,
      totalQuoteTradeQuantity:
        !isNaN(totalQuoteTradeQuantity) && isFinite(totalQuoteTradeQuantity)
          ? totalQuoteTradeQuantity
          : order.totalTradeQuantity,
    } as SpotUpdate
    return result
  }

  protected needToSendOrder(order: Order) {
    return (
      order.clientOrderId.indexOf('CMBH') === -1 &&
      order.clientOrderId.indexOf('CMB-H') === -1 &&
      order.clientOrderId.indexOf('GABR') === -1 &&
      order.clientOrderId.indexOf('DSR') === -1 &&
      order.clientOrderId.indexOf('D-SR') === -1 &&
      order.clientOrderId.indexOf('GA-BR') === -1 &&
      order.clientOrderId.indexOf('4b1c2ba2186cBCDEGABR') === -1 &&
      order.clientOrderId.indexOf('4b1c2ba2186cBCDEDSR') === -1 &&
      order.typeOrder !== TypeOrderEnum.fee &&
      order.typeOrder !== TypeOrderEnum.stab
    )
  }
  /**
   * Is this order eligible for the `Compliance restriction` cooldown gate?
   *
   * Only orders that OPEN/INCREASE exposure are ever suppressed. Closing orders
   * (TP, grid stop, liquidation, anything reduceOnly) always go to the exchange
   * — a jurisdiction block that lifts must never leave a position stranded
   * behind a cooldown of ours. Same principle as the Quantitative Rules gate.
   */
  /**
   * The cooldown key for a DCA order that a full risk tier can refuse, or
   * `null` for an order the risk-tier gate must never hold back. DCA orders
   * only: reduce-only orders are exactly what the venue still accepts, and the
   * take-profit, stop and minigrid paths have their own retry logic.
   */
  protected riskTierLevel(order: Order): RiskTierLevel | null {
    if (
      !this.futures ||
      order.reduceOnly ||
      order.typeOrder !== TypeOrderEnum.dealRegular ||
      !this.needToSendOrder(order)
    ) {
      return null
    }
    return {
      botId: this.botId,
      dealId: order.dealId,
      symbol: order.symbol,
      side: order.side,
      price: order.price,
      leverage: this.data?.settings.leverage,
    }
  }
  /**
   * Spec `186`. The cooldown key for a futures grid level sent reduce-only (the
   * closing side of a long or short grid), or `null` for any order the gate
   * must never hold back: grid stop/TP orders, DCA and combo orders, spot.
   */
  protected gridReduceOnlyLevel(order: Order): GridReduceOnlyLevel | null {
    if (
      !this.futures ||
      !order.reduceOnly ||
      order.typeOrder !== TypeOrderEnum.regular ||
      !this.needToSendOrder(order)
    ) {
      return null
    }
    return {
      botId: this.botId,
      symbol: order.symbol,
      side: order.side,
      price: order.price,
    }
  }
  protected isComplianceGateable(order: Order): boolean {
    return (
      this.needToSendOrder(order) &&
      !order.reduceOnly &&
      order.typeOrder !== TypeOrderEnum.dealTP &&
      order.typeOrder !== TypeOrderEnum.stop &&
      order.typeOrder !== TypeOrderEnum.liquidation
    )
  }
  /**
   * The exchange says a take profit booked by a rebuild executed more than was
   * booked. The row carries it already; the DCA engine updates the deal. Spec 478.
   */
  protected async onRebuildBookingGrew(_order: Order): Promise<void> {}
  /**
   * Process order from queue<br />
   *
   * Get first order from queue<br />
   *
   * Update order data in {@link MainBot#orders}, save to order collection in db, emit update vie {@link MainBot#ioUpdate}<br />
   *
   * If order is filled run onFilled callback<br />
   *
   * Remove order from {@link MainBot#orderQueue} and run {@link MainBot#processOrderQueue}
   *
   * @param {(order: Order, updateTime: number) => Promise<void>} onFilled Callback on filled order
   * @param {(order: Order, updateTime: number) => Promise<void>} onPartiallyFilled Callback on partially filled order
   * @param {(order: Order, updateTime: number) => Promise<void>} onCanceled Callback on canceled order
   */
  @IdMute(mutex, (botId: string) => `${botId}processQueue`)
  async processOrderQueue(
    _botId: string,
    onFilled?: (order: Order, updateTime: number) => Promise<void>,
    onPartiallyFilled?: (order: Order, updateTime: number) => Promise<void>,
    onCanceled?: (
      order: Order,
      updateTime: number,
      expired: boolean,
    ) => Promise<void>,
    onNew?: (order: Order, updateTime: number) => Promise<void>,
    onLiquidation?: (
    order: Order,
    updateTime: number,
    venueQty?: number,
  ) => Promise<void>,
  ): Promise<void> {
    if (!this.lockProcessQueueMethod && this.orderQueue.length === 0) {
      this.lockProcessQueueMethod = true
      this.processedOrders = new Map()
      this.lockProcessQueueMethod = false
    }
    if (!this.lockProcessQueueMethod && this.orderQueue.length > 0) {
      const next = () => {
        // Remove the report just processed, not whatever is first now:
        // `accountCallback` re-sorts the queue while this one is awaited, and a
        // report that sorts ahead of it (same venue time) would be dropped.
        const at = this.orderQueue.indexOf(msg)
        if (at !== -1) {
          this.orderQueue.splice(at, 1)
        }
        this.lockProcessQueueMethod = false
        this.processOrderQueue(
          this.botId,
          onFilled,
          onPartiallyFilled,
          onCanceled,
          onNew,
          onLiquidation,
        )
      }
      this.lockProcessQueueMethod = true
      this.lastOrderQueueAt = Date.now()
      const msg = this.orderQueue[0]
      const ed = await this.getExchangeInfo(msg.symbol)
      const orderId = this.getOrderStatus(msg)
      const base = parseFloat(msg.totalTradeQuantity)
      // A venue can stamp every liquidation on an account with one client id
      // (Binance `autoclose-…`); only its order id and side tell them apart.
      const key = `${orderId}${msg.orderStatus}${base}${
        msg.liquidation ? `${msg.orderId}${msg.side}` : ''
      }`
      if (!this.processedOrders.has(key)) {
        this.processedOrders.set(key, {
          id: orderId,
          status: msg.orderStatus,
          qty: base,
        })
        // Spec 286 §4.3: the stored row of an order already held FILLED with
        // no fee takes a late report's fee; read before the merge below.
        const heldBefore = this.getOrderFromMap(orderId)
        const lateFee =
          heldBefore?.status === 'FILLED' && !hasObservedFee(heldBefore)
            ? lateFillFeeFields(msg)
            : null
        let order = await this.convertExecutionReportToOrder(msg, true)
        if (!order) {
          this.handleLog(`${orderId} not found in orders and in DB`)
          return next()
        }
        this.handleLog(
          `Processing msg ${order.symbol} ${order.clientOrderId}, ${
            order.status
          }, ${order.price}, base: ${order.executedQty}, quote: ${
            order.cummulativeQuoteQty
          } ${order.side}, ${order.updateTime}${
            order.liquidation && this.futures ? ' !LIQUIDATION!' : ''
          }`,
        )
        if (order.liquidation && onLiquidation && this.futures) {
          await this.saveOrderToDb(order).catch((e) =>
            this.handleWarn(
              `Cannot save liquidation order ${(e as Error).message}`,
            ),
          )
          this.lockProcessQueueMethod = false
          // The row keeps `executedQty: '0'` (spec `040` §4.3); what the chunk
          // executed is passed alongside for spec `279`.
          onLiquidation(order, msg.eventTime, base)
          return next()
        }
        if (
          [ExchangeEnum.bybit].includes(order.exchange) &&
          order.type === 'MARKET'
        ) {
          if (
            order.cummulativeQuoteQty &&
            ['CANCELED'].includes(order.status) &&
            +order.cummulativeQuoteQty > 0
          ) {
            order.status = 'FILLED'
          }
          if (
            !this.coinm &&
            order.status === 'PARTIALLY_FILLED' &&
            Math.abs(
              +order.price * +order.executedQty -
                +order.origPrice * +order.origQty,
            ) < (ed?.quoteAsset.minAmount ?? 0)
          ) {
            order.status = 'FILLED'
          }
        }
        // Every venue, not only Bybit: a market order executed in full is
        // filled even when the report still says PARTIALLY_FILLED. Spec 235 §4.2.
        if (!this.coinm && isFullyExecutedMarketPartial(order)) {
          order.status = 'FILLED'
        }
        const origExecutedQty = +order.executedQty
        order = await this.fillPartiallyFilledOrder(order)
        const newExecutedQty = +order.executedQty
        // Spec 478: the rebuild has booked this fill, so the row stays FILLED
        // and neither the filled nor the cancelled handler runs for it.
        const booked = this.rebuildBookings?.get(order.clientOrderId)
        const kept = keepRebuildBooking(booked, order)
        if (kept) {
          order = kept
        }
        const saved = this.trackOrderWrite(
          order.clientOrderId,
          this.updateOrderOnDb(
            order,
            !!kept || origExecutedQty < newExecutedQty,
          ),
        )
        if (lateFee && order.status === 'FILLED') {
          // Spec 286 §4.9: after this report's own write, never beside it. The
          // two race the placement answer's unawaited FILLED write otherwise.
          void saved.then(() =>
            this.recordLateFillFee(order.clientOrderId, lateFee),
          )
        }
        if (this.needToSendOrder(order)) {
          this.emit('bot update', order)
        }
        this.deleteOrder(order.clientOrderId)
        if (
          (order.status !== 'CANCELED' ||
            (order.status === 'CANCELED' && +order.executedQty > 0)) &&
          order.status !== 'EXPIRED'
        ) {
          this.setOrder(order)
        }
        if (booked && kept && +kept.executedQty > +booked.executedQty) {
          // The booked row itself: its booking may still be waiting to run.
          booked.executedQty = kept.executedQty
          booked.cummulativeQuoteQty = kept.cummulativeQuoteQty
          booked.price = kept.price
          void this.onRebuildBookingGrew(kept)
        }
        if (order.status === 'FILLED' && onFilled && !kept) {
          this.botEventDb.createData({
            userId: this.userId,
            botId: this.botId,
            event: 'Order',
            botType: this.botType,
            description: orderFilledEventDescription(
              orderId,
              closingOrderSl(order),
            ),
            paperContext: !!this.data?.paperContext,
            deal: order.dealId,
            symbol: order.symbol,
          })
          onFilled(order, order.updateTime)
        }
        if (order.status === 'PARTIALLY_FILLED' && onPartiallyFilled) {
          await onPartiallyFilled(order, order.updateTime)
        }
        if (order.status === 'NEW' && onNew) {
          await onNew(order, order.updateTime)
        }
        if (
          (order.status === 'CANCELED' || order.status === 'EXPIRED') &&
          onCanceled
        ) {
          await onCanceled(order, order.updateTime, order.status === 'EXPIRED')
        }
        if (order.status === 'CANCELED') {
          this.noteVenueCancel(order, venueCancelReason(msg))
        }
      } else {
        // Spec 286 §4.10: a duplicate of a report already processed (same
        // order, status and quantity) can still be the one stating the fee —
        // Kraken Futures sends a fee-less `open_orders` and a fee-bearing
        // `fills` report of one fill. Take its fee when the order has none.
        const held = this.getOrderFromMap(orderId)
        const fee = streamFeeFields(msg)
        if (
          held &&
          !hasObservedFee(held, this.data?.exchange) &&
          hasObservedFee(fee, this.data?.exchange)
        ) {
          this.setOrder({ ...held, ...fee })
          const prior =
            this.pendingOrderWrites?.get(held.clientOrderId) ??
            Promise.resolve()
          void prior.then(() =>
            this.recordLateFillFee(held.clientOrderId, fee, false),
          )
        }
      }
      next()
    }
  }

  private async heartbeatConsumer() {
    void this.checkUserStreamLiveness().catch((e) =>
      this.handleWarn(
        `user stream liveness check failed: ${(e as Error)?.message ?? e}`,
      ),
    )
    try {
      if (!this.redisDb || !this.data) {
        return
      }
      const accountId = `${this.data.exchangeUUID}`
      const pipeline = this.redisDb.instance?.multi()
      if (!pipeline) {
        return
      }
      pipeline.set(`stream:hasConsumer:${accountId}`, '1', {
        EX: 30,
      })
      pipeline.zAdd(
        'stream:lastEventTime',
        { score: 0, value: accountId },
        { comparison: 'GT' },
      )
      await pipeline
        .execAsPipeline()
        .catch((e) =>
          this.handleError(
            `Failed to heartbeat consumer for ${accountId}: ${
              (e as Error)?.message ?? e
            }`,
          ),
        )
    } catch (e) {
      this.handleError(
        `Failed to heartbeat consumer: ${(e as Error)?.message ?? e}`,
      )
    }
  }

  startConsumerHeartbeat() {
    if (this.consumerHeartbeatTimer) {
      clearInterval(this.consumerHeartbeatTimer)
    }
    const interval = 30_000
    this.consumerHeartbeatTimer = setInterval(() => {
      this.heartbeatConsumer()
    }, interval)
    // Greppable: confirms the sweep is enabled+armed for this bot (once on load).
    this.handleLog(`Consumer hearbeat armed (every ${interval}ms)`)
  }

  /** Stop the reconciliation sweep. */
  stopConsumerHeartbeat() {
    if (this.consumerHeartbeatTimer) {
      clearInterval(this.consumerHeartbeatTimer)
      this.consumerHeartbeatTimer = null
    }
  }

  /**
   * Cancel all pending Quantitative Rules deferred retries. MUST be called on
   * bot stop (afterBotStop) — a retry firing after the bot stopped would place
   * a rogue order on the exchange for a bot the user believes is stopped.
   */
  stopQuantRulesRetries() {
    for (const timer of this.quantRulesRetryTimers.values()) {
      clearTimeout(timer)
    }
    this.quantRulesRetryTimers.clear()
  }

  /**
   * Is a Quantitative Rules deferred retry still wanted when its timer fires?
   * If the order belongs to a deal, the deal must still be open — a reduceOnly
   * TP can close a deal DURING a cooldown, and re-sending one of its orders
   * afterwards would create an orphan on the exchange. DCA/combo helpers hold
   * a `deals` Map keyed by dealId; grid bots have no such map (their orders
   * are perpetual while the bot runs), so default to true.
   */
  protected isOrderStillWanted(order: Order): boolean {
    const deals = (this as { deals?: Map<string, unknown> }).deals
    if (order.dealId && deals instanceof Map) {
      return deals.has(order.dealId)
    }
    return true
  }

  /**
   * Re-attempt the deal-opening sequence for a deal whose base order a
   * Quantitative Rules cooldown refused or held back.
   *
   * Re-SENDING a base order is not enough, which is why this exists as its own
   * hook rather than reusing the plain re-send. `placeBaseOrder` does work
   * around the send that nothing else does: it starts the deal synchronously
   * when a market order comes back already filled, and it arms the
   * limit-reposition / enter-market timers for one that rests. An order
   * re-sent from underneath it would place fine and then sit there with none
   * of that attached.
   *
   * Re-running the caller is safe to do blindly: `placeBaseOrder` bails on a
   * deal that has since opened and on a deal that already has an active base
   * order, so a retry that races the periodic `checkOrders` sweep cannot open
   * a second position.
   *
   * No-op on bot types that have no deals (grid). Overridden in `dcaHelper`,
   * which is the base of the combo + hedge bots.
   */
  protected async retryDealStart(_order: Order): Promise<void> {}

  /**
   * Release a deal whose opening order we have decided NOT to retry.
   *
   * A deal is written before its opening order reaches the venue, so a refused
   * order leaves the deal sitting in `start` with nothing on the exchange.
   * While the retry loop existed something eventually opened or failed it; now
   * that we correctly stop retrying, nothing does — and an abandoned deal still
   * counts against `max deals per pair`, so it silently blocks every later
   * signal for that symbol. One production account had a deal created during an
   * account-wide restriction hold its symbol for four hours, swallowing a
   * TradingView signal that arrived long after the restriction had cleared.
   *
   * Overridden in the DCA helper, which can cancel the deal. No-op here.
   */
  protected async releaseBlockedDeal(_order: Order): Promise<void> {}

  /**
   * How many times a Quantitative-Rules-refused order may be re-sent.
   *
   * The distinction that matters is WHY the deal was opening. A deal started by
   * a point-in-time signal (a TradingView webhook, an indicator cross, a timer)
   * is an instruction to enter *at that moment*; re-sending it twenty minutes
   * later opens a different trade than the one the signal described, so it gets
   * a small budget — just enough to ride out a single 5-minute L1 window. A
   * deal started ASAP carries no such timing, and the bot is meant to hold a
   * position continuously, so giving up would strand it with no deals; it gets
   * a longer ladder instead.
   *
   * Overridden in the DCA helper, which can see the deal's start condition.
   * The base returns the ASAP-style budget: bounded, but not stingy.
   */
  protected async quantRulesRetryBudget(_order: Order): Promise<number> {
    return QUANT_RULES_RETRY_BUDGET_ASAP
  }

  /**
   * Record on a deal that its opening (base) order was refused by the venue, or
   * held back by one of our pre-send guards standing in for it.
   *
   * A deal row is written BEFORE its base order reaches the exchange, so a
   * refusal leaves the deal in `start` with no orders and nothing on it saying
   * why. The only trace was a bot-level warning in the notification bell, which
   * names neither the deal nor the symbol and is coalesced across hours. Under a
   * level-3 (account-wide) Binance Quantitative Rules restriction that left one
   * account's webhook-driven signals producing no positions at all, with the
   * exchange's own order history unable to explain it — the orders were never
   * sent.
   *
   * Descriptive only. It must never change deal status or bot status: the
   * -4400 path is deliberately non-erroring because re-hitting Binance during a
   * restriction escalates the penalty, and the deferred retry is the self-heal.
   * The point is an explanation, not an alarm.
   *
   * No-op on bot types that have no deals (grid). Overridden in `dcaHelper`,
   * which owns `deals` / `dealsDb` and is the base of the combo + hedge bots.
   *
   * @param order the order that was refused — ignored unless it is a
   *   `dealStart` order carrying a `dealId`
   * @param reason venue text, or `null` to clear the block after an acceptance
   * @param cooldown when the venue grades the restriction and we know when it
   *   lifts
   */
  protected async markDealStartBlocked(
    _order: Order,
    _reason: string | null,
    _cooldown?: {
      until?: number | null
      level?: number | null
      scope?: string | null
    },
  ): Promise<void> {}

  /**
   * Record on an OPEN deal that the exchange refuses one of its orders, or
   * (`reason: null`) that a refused level is resolved: accepted, given up, or
   * no longer wanted. Spec 396. The deal-level face of the bot's `error`:
   * on a multi-pair bot the error alone did not say which deal it was about,
   * and the deal read as healthy. Descriptive only, never changes deal
   * status. No-op on bot types without deals; `dcaHelper` overrides it.
   */
  protected async markDealOrderBlocked(
    _order: Order,
    _reason: string | null,
    _subType?: string,
  ): Promise<void> {}

  /**
   * Schedule a bounded, deduped re-send of an order soft-skipped by a Binance
   * Quantitative Rules (-4400) cooldown. The order was NOT sent to the exchange
   * (delay, don't fail), so nothing else will re-place it reliably during normal
   * running; this timer is the self-heal path. It fires shortly after the
   * cooldown expires, re-checks (so an escalation extends the wait via the gate
   * inside sendOrderToExchange), and re-sends.
   *
   * Keyed so a given piece of work has at most one pending retry
   * (clear-and-replace on reschedule). For most orders that key is the
   * clientOrderId. A deal's OPENING order is keyed on its deal instead: each
   * refused attempt mints a fresh clientOrderId, so keying on the order would
   * let one chain accumulate per attempt — including the attempts the periodic
   * `checkOrders` sweep makes independently — instead of collapsing onto the
   * single re-open the deal actually needs.
   */
  protected scheduleQuantRulesRetry(
    order: Order,
    returnError: boolean | undefined,
    cooldown: {
      until: number | null
      level: number | null
      scope: string | null
    },
  ): void {
    const isDealStart =
      order.typeOrder === TypeOrderEnum.dealStart && !!order.dealId
    const key = isDealStart ? `dealStart:${order.dealId}` : order.clientOrderId
    if (isDealStart) {
      // This order is not going to the venue, and the retry re-runs
      // `placeBaseOrder` rather than re-sending it — so the record has to go,
      // or `placeBaseOrder`'s own "deal already has an active base order"
      // guard sees the order we are abandoning and refuses to mint its
      // replacement, wedging the deal for good.
      //
      // The rejection path has already done this by the time it calls here;
      // the two PRE-SEND paths have not, and theirs is the order that matters:
      // it was saved to the DB before the cooldown gate ran, so leaving it
      // behind would also leave a NEW order the exchange has never heard of.
      if (this.orders?.has(order.clientOrderId)) {
        this.deleteOrder(order.clientOrderId)
        this.updateOrderOnDb({ ...order, status: 'CANCELED' })
      }
    }
    const existing = this.quantRulesRetryTimers.get(key)
    if (existing) {
      clearTimeout(existing)
    }
    void this.armQuantRulesRetry(order, returnError, cooldown, key, isDealStart)
  }

  /**
   * Let go of a non-opening order (a grid level, a DCA order) the
   * Quantitative Rules retry has given up on, and keep its LEVEL for later.
   *
   * The two pre-send paths skip an order that `sendOrderToExchange` has
   * already put in `this.orders` and written to the DB as `NEW` / `'-1'`. Left
   * there, the engine believes the level is resting: the grid never places it
   * again, and the row stays an open order the venue has never heard of until
   * a restart writes it off. So the untouched placeholder is taken back, as
   * every other locally served refusal does (`deleteOrderFromDb` matches only
   * that shape, so an order the venue did see keeps its record).
   *
   * The level itself is handed to the engine's own place-again queue
   * ({@link MainBot#holdRefusedForRetry}), which only takes the order types
   * the engine re-places (grid levels, combo grid levels, DCA orders;
   * never an add-funds order). That pass is not scheduled before the cooldown
   * is over, and it re-enters `sendOrderToExchange`, whose pre-send gate still
   * refuses to reach the venue while the restriction holds.
   */
  private async retireQuantRulesAbandonedOrder(
    order: Order,
    why: string,
    cooldown: { until: number | null },
  ): Promise<void> {
    const held = this.orders?.get(order.clientOrderId)
    if (
      held &&
      held.status === 'NEW' &&
      `${held.orderId ?? ''}` === noExchangeOrderId
    ) {
      this.deleteOrder(order.clientOrderId)
      await this.deleteOrderFromDb(order.clientOrderId)
    }
    const spell = this.holdRefusedForRetry(
      order,
      `Binance Quantitative Rules retry given up (${why})`,
    )
    if (!spell) {
      return
    }
    const afterCooldown =
      Math.max(0, (cooldown.until ?? 0) - Date.now()) +
      QUANT_RULES_RETRY_BACKOFF_MS +
      Math.floor(Math.random() * QUANT_RULES_RETRY_JITTER_MS)
    if (afterCooldown > spell.delay) {
      const now = Date.now()
      const dueAt = (this.marketClosedDueAt ??= new Map())
      dueAt.set(marketClosedLevelKey(order), now + afterCooldown)
      const next = takeDueLevels(
        dueAt,
        this.marketClosedOrders?.keys() ?? [],
        now,
      )
      this.scheduleMarketClosedRetry(
        this.botId,
        next.due.length ? 0 : (next.nextDelay ?? afterCooldown),
      )
    }
  }

  /**
   * Decide whether a refused order may be re-sent, and if so when.
   *
   * Split out of {@link scheduleQuantRulesRetry} so the decision can consult
   * Redis (the symbol's rolling violation count) without changing that
   * method's signature — its callers are on the send path and only fire it.
   */
  private async armQuantRulesRetry(
    order: Order,
    returnError: boolean | undefined,
    cooldown: {
      until: number | null
      level: number | null
      scope: string | null
    },
    key: string,
    isDealStart: boolean,
  ): Promise<void> {
    const now = +new Date()
    const untilIso = cooldown.until
      ? new Date(cooldown.until).toISOString()
      : 'unknown'
    const label = isDealStart
      ? `Opening order for deal ${order.dealId}`
      : `Order ${key}`
    const attempt = (this.quantRulesRetryAttempts.get(key) ?? 0) + 1
    // The pre-send gate defers an order it has already put in `this.orders`;
    // the venue-refusal path removes it first. Only the first kind can be taken
    // back meanwhile (a cancel, a write-off, a retire), and a retry must not
    // place an order the bot has let go of. Spec 357 §4.4.
    const heldWhenArmed =
      !isDealStart && !!this.orders?.has(order.clientOrderId)

    const giveUp = async (why: string) => {
      this.quantRulesRetryAttempts.delete(key)
      this.quantRulesRetryTimers.delete(key)
      this.handleLog(
        `${label} refused by Binance Quantitative Rules (level ${
          cooldown.level ?? '?'
        }, ${cooldown.scope ?? '?'}) until ${untilIso}. Not retrying: ${why}`,
      )
      // Explain the stall where the user is looking. Still descriptive only —
      // no status change, no error: the -4400 path must stay soft.
      await this.markDealStartBlocked(order, null, cooldown)
      // ...and let the deal go, so it stops holding its symbol's slot against
      // `max deals per pair`. Nothing else will: we have just decided not to
      // retry it, and it never reached the venue.
      if (isDealStart) {
        await this.releaseBlockedDeal(order)
      } else {
        await this.retireQuantRulesAbandonedOrder(order, why, cooldown)
      }
    }

    // An add-funds order carries the same intent as a deal-opening signal: it
    // was asked for at a moment and a price, so re-sending it after a cooldown
    // averages the deal into a position the instruction never described. One
    // production account drives additions from TradingView webhooks, where a
    // two-hour-late 1,529 USDT top-up is a trade nobody asked for.
    //
    // Keyed on `addFundsId` rather than on `typeOrder`: ordinary DCA
    // orders are also `dealRegular`, but they are price-triggered rather than
    // point-in-time and must keep their retry budget, or a refused DCA order
    // would silently never be placed.
    const isAddFunds = !!order.addFundsId
    const budget = isDealStart
      ? await this.quantRulesRetryBudget(order)
      : isAddFunds
        ? 0
        : QUANT_RULES_RETRY_BUDGET_DEFAULT

    // A deal whose entry was a point-in-time instruction has no business being
    // re-sent later, and every such re-send is both a stale trade and more
    // herd. Its own trigger will fire again when it means to.
    if (budget <= 0) {
      await giveUp(
        isAddFunds
          ? 'an add-funds order is a point-in-time instruction; a later re-send would average the deal at a price the signal never asked for'
          : 'this deal opens on its own trigger, which will fire again',
      )
      return
    }
    if (attempt > budget) {
      await giveUp(`${budget} attempts already made`)
      return
    }

    // Our own refused retry is recorded by Binance as a violation, so retrying
    // near the L2 line is what crosses it. Read the counter without moving it.
    const violations = await QuantRulesGuard.violationCount24h(
      `${this.data?.exchangeUUID ?? ''}`,
      order.symbol,
    )
    if (violations >= LEVEL2_VIOLATIONS - QUANT_RULES_VIOLATION_HEADROOM) {
      await giveUp(
        `${order.symbol} has ${violations} violations in the last 24h (level 2 at ${LEVEL2_VIOLATIONS})`,
      )
      return
    }

    // Wait out the cooldown, then back off further per attempt, then scatter:
    // the expiry is shared by everything this restriction refused, so without
    // the jitter they all fire together and re-trip it.
    const untilExpiry = Math.max(0, (cooldown.until ?? now) - now)
    const backoff = Math.min(
      QUANT_RULES_RETRY_BACKOFF_MS * Math.pow(2, attempt - 1),
      QUANT_RULES_RETRY_BACKOFF_CAP_MS,
    )
    const jitter = Math.floor(Math.random() * QUANT_RULES_RETRY_JITTER_MS)
    const delayMs = Math.max(1000, untilExpiry + backoff + jitter)

    this.quantRulesRetryAttempts.set(key, attempt)
    this.handleLog(
      `${label} delayed by Binance Quantitative Rules cooldown (level ${
        cooldown.level ?? '?'
      }, ${cooldown.scope ?? '?'}) until ${untilIso}. Reduce-only orders continue to work. Will retry in ${Math.ceil(
        delayMs / 1000,
      )}s (attempt ${attempt}/${budget}, ${violations} violation(s) on ${
        order.symbol
      } in 24h)`,
    )
    const timer = setTimeout(() => {
      this.quantRulesRetryTimers.delete(key)
      // Re-check inside sendOrderToExchange's gate; if still restricted it will
      // re-schedule another retry. Fire-and-forget with guards against a
      // stopped/torn-down bot and against a deal that closed during the
      // cooldown (a reduceOnly TP can fill while restricted — re-sending its
      // order would orphan it on the exchange).
      if (this.ignoreErrors || !this.data || !this.exchange) {
        return
      }
      if (!this.isOrderStillWanted(order)) {
        this.quantRulesRetryAttempts.delete(key)
        this.handleLog(
          `Quantitative Rules deferred retry dropped for ${label}: deal ${order.dealId} no longer open`,
        )
        return
      }
      if (heldWhenArmed) {
        const held = this.orders?.get(order.clientOrderId)
        if (
          !held ||
          (held.status !== 'NEW' && held.status !== 'PARTIALLY_FILLED') ||
          this.isWrittenOffClientOrderId(order.clientOrderId)
        ) {
          this.quantRulesRetryAttempts.delete(key)
          this.handleLog(
            `Quantitative Rules deferred retry dropped for ${label}: the order is no longer held${
              held ? ` (${held.status})` : ''
            }`,
          )
          return
        }
      }
      // A deal's opening order needs its CALLER re-run, not itself re-sent —
      // see `retryDealStart`.
      const attempt = isDealStart
        ? this.retryDealStart(order)
        : this.sendOrderToExchange(order, returnError as any)
      void Promise.resolve(attempt).catch((e) =>
        this.handleWarn(
          `Quantitative Rules deferred retry failed for ${label}: ${
            (e as Error)?.message ?? e
          }`,
        ),
      )
    }, delayMs)
    // Don't keep the event loop alive solely for a cooldown retry.
    if (typeof timer.unref === 'function') {
      timer.unref()
    }
    this.quantRulesRetryTimers.set(key, timer)
  }

  /**
   * Persist a reconciliation-sweep catch (a fill the user stream dropped that
   * the periodic sweep recovered). Fire-and-forget — never block or throw into
   * the order-check path. Powers the admin user-stream health page: a rising
   * per-account catch rate means that account's user stream is silently dead.
   */
  protected recordReconcileSweepCatch(missedFills: number) {
    void this.reconcileSweepDb
      .createData({
        botId: this.botId,
        botType: this.botType,
        userId: this.userId,
        exchange: `${this.data?.exchange ?? this.exchange ?? ''}`,
        exchangeUUID: `${this.data?.exchangeUUID ?? ''}`,
        paperContext: !!this.data?.paperContext,
        pair: this.data?.settings?.pair?.[0],
        missedFills,
      })
      .catch((e) =>
        this.handleWarn(
          `reconcile-sweep record failed: ${(e as Error).message}`,
        ),
      )
  }

  /**
   * Spec `501` §2: the exchange settled the contract `symbol`. The bots that
   * hold futures positions close what they have on it.
   */
  protected onVenueSettlement(_symbol: string): void {}

  /** Does the bot hold an open deal on this symbol? Grid bots have no deals. */
  protected hasOpenDealOn(_symbol: string): boolean {
    return false
  }

  /**
   * Why a venue liquidation report is not for this bot, or `undefined` when it
   * is. Every bot of the account receives every report. A deal outlives its
   * pair on the bot's list, so an open deal counts as well. Spec 636.
   */
  private liquidationSkipReason(symbol: string, orderStatus: string) {
    if (!this.futures) {
      return 'not futures'
    }
    if (orderStatus !== 'FILLED') {
      return `order status is ${orderStatus}`
    }
    const listed = [this.data?.settings.pair ?? []].flat().includes(symbol)
    return listed || this.hasOpenDealOn(symbol)
      ? undefined
      : 'pair is not on the bot and no open deal holds it'
  }

  /**
   * Callback on account update event<br />
   *
   * If event = 'executionReport' - find order in {@link MainBot#orders}<br />
   *
   * If find - add order to {@link MainBot#orderQueue} and sort it by - time, side, price<br />
   *
   * Run {@link MainBot#processOrderQueue}
   *
   * @param {UserDataStreamEvent} msg Message from stream
   * @param {(a: ExecutionReport, b: ExecutionReport) => number} sort Sort function
   * @param {(order: Order, updateTime: number) => Promise<void>} onFilled Callback on filled order
   * @param {(order: Order, updateTime: number) => Promise<void>} onPartiallyFilled Callback on partially filled order
   * @param {(order: Order, updateTime: number) => Promise<void>} onCanceled Callback on canceled order
   */

  async accountCallback(msg: UserDataStreamEvent): Promise<void> {
    if (!this.cbFunctions) {
      return
    }
    if (
      msg.eventType === 'executionReport' ||
      msg.eventType === 'ORDER_TRADE_UPDATE'
    ) {
      const {
        sort,
        onFilled,
        onPartiallyFilled,
        onCanceled,
        onNew,
        onLiquidation,
      } = this.cbFunctions
      const clientOrderId =
        msg.eventType === 'executionReport'
          ? msg.newClientOrderId || (msg.liquidation ? `liq_${v4()}` : '')
          : msg.clientOrderId || (msg.liquidation ? `liq_${v4()}` : '')
      if (!clientOrderId) {
        return
      }
      if (isSettlementOrderId(clientOrderId)) {
        if (msg.orderStatus === 'FILLED') {
          this.onVenueSettlement(msg.symbol)
        }
        return
      }
      if (!this.ordersKeys.has(clientOrderId) && !msg.liquidation) {
        // Spec 286 §4.2: a fee-bearing FILLED report for an order this bot
        // already booked and let go of (a take-profit whose fill closed the
        // deal; SharedStream's retired route delivers it). The fill is booked,
        // so only the fee is recorded — no queue, no fill handling, no desync
        // warning. Any other stored state falls through to today's handling.
        const lateFee = lateFillFeeFields(msg)
        if (lateFee) {
          const stored = await this.ordersDb
            .readData({ clientOrderId, botId: this.botId, userId: this.userId })
            .catch(() => null)
          const row =
            stored?.status === StatusEnum.ok ? stored.data?.result : null
          if (row?.status === 'FILLED') {
            if (!hasObservedFee(row)) {
              await this.recordLateFillFee(clientOrderId, lateFee)
            } else {
              this.logLateFeeDrop(clientOrderId, this.guardRefusedReason(row))
            }
            return
          }
          // Spec 286 §4.7. NEW here is the answer's FILLED write not landed
          // yet (`updateOrderOnDb` is not awaited).
          this.logLateFeeDrop(
            clientOrderId,
            row ? `stored row not FILLED (${row.status})` : 'no stored row',
          )
        }
        // Reaching here means SharedStream's `ordersToBotMap` says this order is
        // ours while our own book does not — it routed the event to this bot
        // specifically, it is not a broadcast. For NEW/CANCELED that is
        // expected background: a reload wipes `orders`/`ordersKeys` and the
        // router keeps routes for orders the reload legitimately dropped.
        //
        // For a fill it is money we are about to not book, and until 2026-08-26
        // this returned silently at every log level, so the loss was invisible
        // until a REST reconcile happened to catch it hours later. Warn on the
        // statuses that cost something; the tag is what a monitor greps for.
        if (
          msg.eventType === 'executionReport' &&
          (msg.orderStatus === 'FILLED' ||
            msg.orderStatus === 'PARTIALLY_FILLED')
        ) {
          this.handleWarn(
            `STREAM-DESYNC dropped ${msg.orderStatus} for untracked order ${clientOrderId} ${msg.symbol} base: ${msg.totalTradeQuantity}`,
          )
        }
        return
      }
      const isHyperliquidOrder =
        clientOrderId.startsWith('0x') &&
        clientOrderId.length === 34 &&
        this.hyperliquid

      if (clientOrderId.indexOf('GA-BR') !== -1 && !isHyperliquidOrder) {
        return
      }
      if (
        !isHyperliquidOrder &&
        !msg.liquidation &&
        ((this.botType === BotType.grid &&
          !clientOrderId.includes('GRID-TP') &&
          !clientOrderId.includes('GRIDTP') &&
          !clientOrderId.includes('GRID-STAB') &&
          !clientOrderId.includes('GRIDSTAB') &&
          !clientOrderId.includes('GRID-BO') &&
          !clientOrderId.includes('GRIDBO') &&
          !clientOrderId.includes('GRID-RO') &&
          !clientOrderId.includes('GRIDRO') &&
          !clientOrderId.includes('GA-F') &&
          !clientOrderId.includes('GAF')) ||
          (this.botType === BotType.dca &&
            !clientOrderId.includes('D-ROA') &&
            !clientOrderId.includes('DROA') &&
            !clientOrderId.includes('D-SR') &&
            !clientOrderId.includes('DSR') &&
            !clientOrderId.includes('D-BO') &&
            !clientOrderId.includes('DBO') &&
            !clientOrderId.includes('D-TP') &&
            !clientOrderId.includes('DTP') &&
            !clientOrderId.includes('D-MTP') &&
            !clientOrderId.includes('DMTP') &&
            !clientOrderId.includes('D-MSL') &&
            !clientOrderId.includes('DMSL') &&
            !clientOrderId.includes('D-RO') &&
            !clientOrderId.includes('DRO')) ||
          (this.botType === BotType.combo &&
            !clientOrderId.includes('D-SR') &&
            !clientOrderId.includes('DSR') &&
            !clientOrderId.includes('CMB-BO') &&
            !clientOrderId.includes('CMBBO') &&
            !clientOrderId.includes('D-TP') &&
            !clientOrderId.includes('DTP') &&
            !clientOrderId.includes('CMB-GR') &&
            !clientOrderId.includes('CMBGR') &&
            !clientOrderId.includes('D-MSL') &&
            !clientOrderId.includes('DMSL') &&
            !clientOrderId.includes('CMB-RO') &&
            !clientOrderId.includes('CMB-H') &&
            !clientOrderId.includes('CMBH') &&
            !clientOrderId.includes('CMBRO') &&
            !clientOrderId.includes('GA-F') &&
            !clientOrderId.includes('GAF')))
      ) {
        return
      }
      const orderId = this.getOrderStatus(msg)
      const find = this.getOrderFromMap(orderId)
      const skipLiquidation = msg.liquidation
        ? this.liquidationSkipReason(msg.symbol, msg.orderStatus)
        : undefined
      const liquidation = !!msg.liquidation && !skipLiquidation
      if (msg.liquidation) {
        this.handleLog(
          `Received liquidation order for ${msg.symbol} ${
            liquidation
              ? 'will be processed in bot'
              : `wont be processed in bot: ${skipLiquidation}`
          }`,
        )
      }
      if (!find && !msg.liquidation && lateFillFeeFields(msg)) {
        this.logLateFeeDrop(clientOrderId, 'tracked but not held')
      }
      if (find || liquidation) {
        const tmp = [...this.orderQueue]
        tmp.push(msg)
        this.orderQueue = [...tmp.sort(sort)]
        this.processOrderQueue(
          this.botId,
          onFilled,
          onPartiallyFilled,
          onCanceled,
          onNew,
          onLiquidation,
        )
      }
    }
  }

  async getUsdRate(symbol: string, asset: 'base' | 'quote' = 'quote') {
    return this._getUsdRate(
      this.data?.exchange ?? ExchangeEnum.binance,
      symbol,
      asset,
    )
  }

  /**
   * Get USD rate from quote asset to usd<br />
   *
   * Find rate to convert quote asset to USDT/BTC/BUSD<br />
   *
   * Convert finded rate to USD
   *
   * @returns {Promise<number>} USD rate
   */
  @IdMute(
    mutex,
    (
      exchange: ExchangeEnum,
      symbol: string,
      asset: 'base' | 'quote' = 'quote',
    ) =>
      `getUsdRate:${removePaperFormExchangeName(exchange)}_${symbol}_${asset}`,
    100,
  )
  async _getUsdRate(
    _exchange: ExchangeEnum,
    symbol: string,
    asset: 'base' | 'quote' = 'quote',
  ): Promise<number> {
    const key = `${symbol}_${asset}`
    const usdCache = await this.getLastUsdData(key)
    if (usdCache && +new Date() - (usdCache?.time ?? 0) < this.priceTimeout) {
      return usdCache?.price as number
    }
    const ed = await this.getExchangeInfo(symbol)
    if (ed && this.exchange) {
      const quote = asset === 'quote' ? ed.quoteAsset.name : ed.baseAsset.name
      const prices = await this.exchange.getAllPrices(true)
      if (prices.status === StatusEnum.ok) {
        const usdRequest = await this.ratesDb.readData<{ usdRate: number }>(
          {},
          { usdRate: 1 },
          {
            limit: 1,
            sort: { created: -1 },
          },
        )
        let price = 1
        if (
          usdRequest.status === StatusEnum.ok &&
          usdRequest.data?.result?.usdRate
        ) {
          price = usdRequest.data.result.usdRate
        }
        const rate = findUSDRate(
          quote,
          [
            ...prices.data.map((p) => ({ ...p, exchange: 'all' })),
            {
              pair: 'USDTZUSD',
              price,
              exchange: 'all',
            },
          ],
          this.data?.exchange,
        )
        // `findUSDRate` returns `Number(undefined)` = NaN when it is handed no
        // exchange, and every caller multiplies the result straight into a
        // persisted USD figure. Fall back to the same `return 1` the misses
        // below use rather than letting a NaN rate out.
        if (!Number.isFinite(rate)) {
          return 1
        }
        if (rate) {
          this.setLastUsdData(key, { price: rate, time: +new Date() })
        }
        return rate
      } else {
        this.handleErrors(
          `Cannot get prices ${prices.reason}`,
          'getUsdRate()',
          undefined,
          false,
          false,
          false,
        )
      }
    }
    return 1
  }

  @RunWithDelay(
    (botId: string) => `${botId}saveBotDataToRedis`,
    (_botId: string, restart: boolean) => setToRedisDelay * (restart ? 5 : 2),
  )
  saveBotDataToRedis(_botId: string, _restart: boolean) {
    if (this.data) {
      this.setToRedis(
        'botData',
        this.botType === BotType.dca
          ? //@ts-ignore
            convertDCABotToObject(this.data)
          : this.botType === BotType.combo
            ? //@ts-ignore
              convertComboBotToObject(this.data)
            : this.data,
      )
    }
  }

  /**
   * Update data in db
   * @param {Partial<T>} data Data to update
   */

  async updateData(data: any) {
    await this.db
      ?.updateData({ _id: this.botId } as any, { $set: { ...data } })
      .then((res) => {
        if (res.status === StatusEnum.notok) {
          this.handleErrors(
            res.reason,
            'updateData()',
            'save updated data',
            false,
            false,
            false,
          )
        }
      })
      .then(() =>
        this.saveBotDataToRedis.bind(this)(
          this.botId,
          this.serviceRestart && !this.secondRestart,
        ),
      )
  }
  getWorkingTimeNumber() {
    return (this.data?.workingShift ?? ([] as WorkingShift[])).reduce(
      (acc, v) => acc + ((v.end ? v.end : +new Date()) - v.start),
      0,
    )
  }
  /**
   * Set range status
   * @param {BotStatusEnum.range | BotStatusEnum.error} [status] Status to set Range or Error. Default = Range
   */

  setRangeOrError(
    status: BotStatusEnum.range | BotStatusEnum.error = BotStatusEnum.range,
  ) {
    if (
      status === BotStatusEnum.range &&
      this.data?.status === BotStatusEnum.monitoring
    ) {
      return
    }
    if (this.data) {
      const lastShift =
        this.data.workingShift[this.data.workingShift.length - 1]
      if (lastShift && !lastShift.end) {
        this.data.workingShift = [
          ...this.data.workingShift.filter((w) => w.start !== lastShift.start),
          { ...lastShift, end: new Date().getTime() },
        ]
      }
      const data = {
        status,
        workingShift: this.trimWorkingShift(this.data.workingShift),
        workingTimeNumber: this.getWorkingTimeNumber(),
        previousStatus: [
          BotStatusEnum.range,
          BotStatusEnum.error,
          BotStatusEnum.monitoring,
        ].includes(this.data.status)
          ? this.data.previousStatus
          : this.data.status,
      } as Partial<T>
      this.data = { ...this.data, ...data }
      this.emit('bot settings update', data)
      this.updateData({ ...data })
    }
  }

  trimWorkingShift(_workingShift: WorkingShift[]) {
    let workingShift = _workingShift
    if ((workingShift ?? []).length > 10) {
      const duration = workingShift.reduce(
        (acc, v) => acc + (v.end ? v.end - v.start : 0),
        0,
      )
      const lastShift = workingShift[workingShift.length - 1]
      workingShift = [{ start: 0, end: duration }]
      if (!lastShift.end) {
        workingShift.push(lastShift)
      }
    }
    return workingShift
  }
  /**
   * {@link restoreFromRangeOrError} for a placement pass, unless this account's
   * credential is known dead.
   *
   * `error` is a soft status that a placement pass clears before it sends, so
   * on an account whose key the venue is refusing the badge flickered: cleared
   * by every attempt, set again by its refusal. Merging deals on a Hyperliquid
   * account with an expired API wallet showed the error and then hid it as the
   * merge went on, which read as "it worked". While {@link AuthFailureGuard}
   * holds the account in its cooldown the refusal is still current, so the
   * badge stays. Once the cooldown lapses the next pass restores as before, and
   * a fixed key is picked up then.
   *
   * @returns whether the bot was restored.
   */
  async restoreFromErrorUnlessAuthDead(): Promise<boolean> {
    const authUUID = `${this.data?.exchangeUUID ?? ''}`
    if (authUUID && !this.data?.paperContext) {
      const cooldown = await AuthFailureGuard.check(authUUID)
      if (cooldown.failed) {
        return false
      }
    }
    this.restoreFromRangeOrError()
    return true
  }

  /**
   * Restore from range status
   */

  restoreFromRangeOrError() {
    // Spec 246 §4.6: `error` is soft and every clean tick restores it, which
    // hid a deal whose grid orders could not be placed for days (the error
    // was raised, then cleared seconds later). While such an order is
    // outstanding on an open deal the condition is live: keep the error. The
    // bot keeps trading in `error`, as it does for every other soft error.
    // Spec 396 §4.8: likewise while an open deal carries `orderBlocked`, so
    // the bot's badge never turns green over a deal that shows a refused order.
    if (
      this.data?.status === BotStatusEnum.error &&
      (this.hasStuckGridOrder() || this.hasBlockedDealOrder())
    ) {
      return
    }
    if (this.data && this.data.status !== BotStatusEnum.closed) {
      if (
        this.data.previousStatus &&
        this.data.previousStatus === BotStatusEnum.open
      ) {
        const lastShift =
          this.data.workingShift[this.data.workingShift.length - 1]
        if (lastShift && lastShift.end) {
          this.data.workingShift = [
            ...this.data.workingShift,
            { start: new Date().getTime() },
          ]
        }
        if (!lastShift) {
          this.data.workingShift = [
            {
              start: new Date().getTime(),
            },
          ]
        }
      }
      this.data.workingShift = this.trimWorkingShift(this.data.workingShift)
      if (this.data.status === BotStatusEnum.error) {
        // Recovery clears the bot's error BADGE and nothing else.
        //
        // It used to also tombstone every undismissed message on the bot
        // (`$set isDeleted:true, $unset bucket`), on the premise that leaving
        // `error` status meant the condition was gone. That premise does not
        // hold: `BotStatusEnum.error` is SOFT — the bot returns to `open` on the
        // very next cycle whether or not anything was fixed — so the clear ran
        // against live conditions, and for a persistent one it ran every cycle.
        //
        // What that cost: `getBotMessage` filters the notifications feed on
        // `isDeleted:{$in:[false,null]}`, so the row was gone from the panel
        // seconds after it was written. Community #5041 is the shape of it —
        // an OKX key that could not place orders for three days, 12
        // visible messages written, 12 tombstoned, ZERO reachable by the panel;
        // the only surviving trace was `botEvents`, which is where the reporter
        // eventually found it by hand. The retention comment on
        // `botMessageTombstoneTtl` already states the rule this violated: a live
        // row is one the user has not dismissed and can still see, and age is not
        // consent to hide it. Neither is the bot's status flipping back.
        //
        // The clear was load-bearing once, for re-raisability: it was the only
        // thing that dropped a row out of `botMessageCoalesceKey`, and without
        // that a `logMode:'once'` row would stay the coalescing target forever.
        // Two things have since taken that job, which is why removing it is safe:
        // dismissal (`deleteBotMessage`) `$unset`s `bucket` itself, and the
        // re-raise backoff moved the rate limit onto the RAISE rather than the
        // row. So a repeat now does what `once` always meant it to do — `$inc`
        // the count and refresh `time` on the one row the user is looking at —
        // instead of destroying it and writing a fresh one.
        const update = { showErrorWarning: 'none' }
        this.updateData(update)
        this.emit('bot settings update', update)
      }
      const status = this.data.previousStatus ?? BotStatusEnum.open
      const data = {
        status,
        workingShift: this.data.workingShift,
        workingTimeNumber: this.getWorkingTimeNumber(),
        previousStatus: undefined,
      } as Partial<T>
      if (data.status === BotStatusEnum.open) {
        data.statusReason = ''
      }
      this.data = { ...this.data, ...data }
      this.emit('bot settings update', data)
      this.updateData({ ...data })
    }
  }

  /**
   * Clean heavy class property
   */

  clean() {
    this.orders = new Map()
  }
  convertGridToOrder(
    order: Grid,
    additionalParams: OrderAdditionalParams,
    ed: ClearPairsSchema,
  ): Order | null {
    if (!this.data) {
      return null
    }
    const response: Order = {
      clientOrderId: order.newClientOrderId,
      status: 'NEW' as 'NEW',
      executedQty: '0',
      price: `${order.price}`,
      origPrice: `${order.price}`,
      cummulativeQuoteQty: `${order.price * order.qty}`,
      orderId: '-1',
      origQty: `${order.qty}`,
      side: order.side,
      symbol: ed.pair,
      baseAsset: ed.baseAsset.name,
      quoteAsset: ed.quoteAsset.name,
      updateTime: new Date().getTime(),
      exchange: this.data.exchange,
      exchangeUUID: this.data.exchangeUUID,
      typeOrder: order.type,
      botId: this.botId,
      userId: this.userId,
      transactTime: new Date().getTime(),
      fills: [],
      tpSlTarget: order.tpSlTarget,
      dcaLevel: order.dcaLevel,
      minigridId: order.minigridId,
      minigridBudget: order.minigridBudget,
      sl: order.sl,
      // Spec 233: a ladder order carries its level, so its fill names it.
      ...(order.type === TypeOrderEnum.dealRegular &&
      typeof order.levelNumber === 'number'
        ? { ladderLevel: order.levelNumber }
        : {}),
      ...additionalParams,
    }
    if (response.price.indexOf('e') !== -1) {
      response.price = this.math.convertFromExponential(
        response.price,
        ed.priceAssetPrecision,
      )
      response.origPrice = this.math.convertFromExponential(
        response.origPrice,
        ed.priceAssetPrecision,
      )
    }
    return response
  }

  /**
   * Send grid to exchange
   */
  async sendGridToExchange(
    order: Grid,
    additionalParams: OrderAdditionalParams,
    ed: ClearPairsSchema,
    returnError: true,
    force?: boolean,
    skipBr?: boolean,
  ): Promise<Order | string | void>
  async sendGridToExchange(
    order: Grid,
    additionalParams: OrderAdditionalParams,
    ed: ClearPairsSchema,
    returnError?: boolean,
    force?: boolean,
    skipBr?: boolean,
  ): Promise<Order | void>

  async sendGridToExchange(
    order: Grid,
    additionalParams: OrderAdditionalParams,
    ed: ClearPairsSchema,
    returnError = false,
    force?: boolean,
    skipBr?: boolean,
  ): Promise<Order | string | void> {
    if (this.data && this.exchange) {
      const orderPrepared = this.convertGridToOrder(order, additionalParams, ed)
      if (orderPrepared) {
        const result = await this.sendOrderToExchange(
          orderPrepared,
          returnError,
          undefined,
          force,
          skipBr,
        )
        return result
      }
      // Spec `442` §4.3.
      this.handleLog(
        `Order ${order.newClientOrderId} ${ed?.pair} not sent: it could not be converted to an order`,
      )
      return
    }
    // Spec `442` §4.3.
    this.handleLog(
      `Order ${order.newClientOrderId} ${ed?.pair} not sent: ${
        this.data ? 'no exchange connection' : 'no bot data'
      }`,
    )
  }

  /**
   * OKX USDT-margined swaps state an order's filled value as
   * `avgPx × accFillSz`, and `accFillSz` counts CONTRACTS — both the connector
   * and the user stream forward it that way. {@link convertOrderExecutedQty}
   * divides the quantity by {@link getOKXDenominator}; the value must be
   * divided by the same figure or it is booked `1 / ctVal` times too large
   * (too small where `ctVal > 1`). KuCoin futures derives its quote from the
   * converted quantity instead and is left to its own branches. Spec 102.
   */
  async convertOrderQuoteQty(symbol: string, quote?: string) {
    if (
      this.data?.exchange !== ExchangeEnum.okxLinear ||
      !this.sizedInContracts ||
      !quote ||
      !Number.isFinite(+quote)
    ) {
      return quote
    }
    return `${+quote / (await this.getOKXDenominator(symbol))}`
  }

  async convertOrderExecutedQty(order: Order | CommonOrder) {
    const ed = await this.getExchangeInfo(order.symbol)
    let executedQty = order.executedQty
    if (ed) {
      executedQty =
        this.coinm && !this.isBitget
          ? `${
              (+order.executedQty * (ed.quoteAsset.minAmount ?? 1)) /
              (+order.price || +(order.avgPrice ?? '0') || +order.origQty)
            }`
          : this.sizedInContracts
            ? `${this.math.round(
                +order.executedQty /
                  (await this.getOKXDenominator(order.symbol)),
                await this.baseAssetPrecision(ed.pair),
              )}`
            : executedQty
    }
    if (
      order.status === 'FILLED' &&
      (+executedQty === 0 || isNaN(+executedQty) || !isFinite(+executedQty))
    ) {
      // A FILLED order whose executedQty is 0/NaN usually just means the exchange
      // didn't echo the filled size, so historically we trusted origQty. But
      // Hyperliquid can return a genuinely (near-)empty fill as FILLED — e.g. an
      // IOC market buy that barely fills due to insufficient balance comes back
      // status FILLED with executedQty 0 and fills []. Promoting that to origQty
      // books a PHANTOM fill and silently inflates the deal's tracked position.
      // So derive the REAL filled size from the actual fills first, and only fall
      // back to origQty for other exchanges where FILLED reliably means filled.
      // KuCoin always echoes the filled size (`dealSize`), so a FILLED/0 there
      // is a market order the venue closed unfilled — e.g. for lack of funds.
      const fillsQty = (order.fills ?? []).reduce(
        (acc, f) => acc + (+f.qty || 0),
        0,
      )
      const venueEchoesFill =
        this.hyperliquid || this.kucoinSpot || this.kucoinFullFutures
      if (fillsQty > 0) {
        executedQty = `${fillsQty}`
      } else if (!venueEchoesFill) {
        executedQty = order.origQty
      } else {
        this.handleLog(
          `${order.type} order ${order.clientOrderId} came back FILLED with no real fill (executedQty 0, empty fills) — keeping real qty instead of booking origQty ${order.origQty} to avoid a phantom fill`,
        )
      }
    }
    return executedQty
  }

  async isBNFCR(): Promise<boolean> {
    if (!this.data) {
      return false
    }
    if (
      ![
        ExchangeEnum.binanceCoinm,
        ExchangeEnum.binanceUsdm,
        ExchangeEnum.paperBinanceUsdm,
        ExchangeEnum.paperBinanceCoinm,
      ].includes(this.data.exchange)
    ) {
      return false
    }
    const user = await this.getUser()
    const linkedExchange = user?.exchanges.find(
      (ue) => ue.uuid === this.data?.exchangeUUID,
    )?.linkedTo
    const balances = await this.balancesDb.countData({
      userId: this.userId,
      exchange: this.data?.exchange,
      exchangeUUID: !!linkedExchange ? linkedExchange : this.data?.exchangeUUID,
      asset: 'BNFCR',
    })
    return balances.status === StatusEnum.ok && !!balances.data?.result
  }
  /**
   * What this one order needs, in the asset the guard measures for its
   * (symbol, side) key. Pure arithmetic on the order — no venue or DB call —
   * so the size-aware paths of the not-enough-balance guard can ask it about
   * an order they are not otherwise pricing.
   */
  private requiredForOrder(order: Order) {
    return (
      (+order.origQty *
        (this.futures
          ? this.coinm
            ? 1
            : +order.price
          : order.side === 'BUY'
            ? +order.price
            : 1)) /
      this.currentLeverage
    )
  }
  private async getAssetBalanceAndRequiredByOrder(order: Order) {
    const asset = this.futures
      ? this.coinm
        ? order.baseAsset
        : order.quoteAsset
      : order.side === 'BUY'
        ? order.quoteAsset
        : order.baseAsset
    const row = (await this.checkAssets(true))?.get(asset)
    return {
      asset,
      // Spec 520: the wallet this pair trades from. One that could not be read
      // falls back to the account's row, and `note` says so.
      balance: row && (balanceForSymbol(row, order.symbol) ?? row),
      required: this.requiredForOrder(order),
      note: walletNote(row, order.symbol),
    }
  }
  /**
   * Spec 434 §2. What a spot close spends and what the account has free for
   * it, from the stored balances. `null` on futures, whose closes spend no
   * wallet balance, and when the balance cannot be read.
   */
  protected async spotCloseFunds(order: Order): Promise<CloseFunds | null> {
    if (this.futures) {
      return null
    }
    try {
      const { balance, required } =
        await this.getAssetBalanceAndRequiredByOrder(order)
      const free = Number(balance?.free)
      return balance && Number.isFinite(free) ? { free, required } : null
    } catch {
      return null
    }
  }
  /**
   * Has an operator armed bulk CANCEL for this bot? See `batchFlags.ts` and
   * spec `082` §5.
   *
   * The FLAG only — the venue check lives at each call site, so that the two
   * conditions can be seen, and tested, apart: an armed bot on the wrong venue
   * must still ask nothing.
   */
  protected isBatchCancelArmed(): boolean {
    return batchCancelEnabled(this.botId)
  }

  /** The same question for bulk PLACEMENT. */
  protected isBatchPlaceArmed(): boolean {
    return batchPlaceEnabled(this.botId)
  }

  /**
   * Which orders of a burst may share one venue call — decided ONCE, serially,
   * before any of them is sent. Spec `082` §7.2.
   *
   * `eligible` is the caller's own pre-send skip checks, passed in so this
   * asks precisely what that loop asks and in the same order. Everything else
   * here is a refusal that belongs to batching itself:
   *
   * - **`market`** — the venue's batch route places LIMIT orders only, and a
   *   market order's whole point is that it does not wait for company.
   * - **the shape guard** — the loops' duplicate checks (`isOrderExist`,
   *   `isOrderExistInDeal`) match on (price, side, qty, type), not on the
   *   client order id. Run sequentially, the second of two identically shaped
   *   orders sees the first one's row and skips; run together, neither sees
   *   the other and BOTH are placed. That is the one way concurrency here
   *   could produce a duplicate live order, so identically shaped orders are
   *   never batched together — the second takes the sequential path and meets
   *   the same check it always did.
   *
   * Minigrid orders ARE batched, across every minigrid of the burst. Their
   * body removes itself from a list shared by the whole minigrid
   * (`pendingOrdersList`), but it does so in one synchronous statement, before
   * the body's first `await` — so concurrent bodies run those removals one
   * after another and none is lost. A combo counter-order burst is made of
   * nothing else, so refusing them left combo bots entirely on the per-order
   * path.
   *
   * Fewer than two survivors means there is nothing to coalesce, and the
   * caller runs its loop exactly as it does today.
   */
  protected batchablePlacements(
    orders: Grid[],
    ...eligible: ((order: Grid) => boolean)[]
  ): Grid[] {
    if (!this.exchange || !this.krakenSpot || !this.isBatchPlaceArmed()) {
      return []
    }
    const picked: Grid[] = []
    const shapes = new Set<string>()
    for (const order of orders) {
      if (!order?.newClientOrderId || order.market) {
        continue
      }
      if (!eligible.every((check) => check(order))) {
        continue
      }
      const shape = `${order.side}|${order.price}|${order.qty}|${order.type}`
      if (shapes.has(shape)) {
        continue
      }
      shapes.add(shape)
      picked.push(order)
    }
    if (picked.length < 2) {
      return []
    }
    this.handleDebug(
      `Batch placement: ${picked.length} of ${orders.length} order(s) share one venue call`,
    )
    return picked
  }

  /**
   * Install a coalescer for ONE burst of placements and return it.
   *
   * The caller owns the lifetime: it names the participants up front, runs
   * their bodies, and removes the batcher in a `finally`. While installed, the
   * send site in {@link MainBot#sendOrderToExchange} routes exactly these
   * client order ids through it and every other placement in the process is
   * untouched.
   *
   * All the orders of one burst share a symbol by construction — a grid bot
   * has one pair, a deal has one symbol — so the batch is addressed with the
   * first one's. The exchange client owns every fallback from here: the caller
   * gets one answer per order whatever the venue, the connector or the
   * transport does.
   */
  protected installOpenBatcher(clientOrderIds: string[]): OpenOrderBatcher {
    const batcher = new OpenOrderBatcher(
      clientOrderIds,
      async (orders) =>
        this.exchange
          ? this.exchange.openOrdersBatch({
              symbol: orders[0].symbol,
              orders,
            })
          : orders.map(() => ({
              status: StatusEnum.notok as StatusEnum.notok,
              reason: 'No exchange instance',
              data: null,
            })),
      { onDebug: (m) => this.handleDebug(m) },
    )
    this.openBatcher = batcher
    return batcher
  }

  /** Take the batcher back out. Idempotent, and safe to call from a `finally`. */
  protected removeOpenBatcher(batcher: OpenOrderBatcher) {
    if (this.openBatcher === batcher) {
      this.openBatcher = null
    }
    batcher.dispose()
  }

  private stuckGridKey(order: Order): string | null {
    if (order.typeOrder !== TypeOrderEnum.dealGrid || !order.dealId) {
      return null
    }
    return `${order.dealId}|${order.side}|${+(order.origPrice || order.price)}`
  }

  /** Spec 246 §4.6: record a grid order that could not be placed. */
  protected markGridOrderStuck(order: Order) {
    const key = this.stuckGridKey(order)
    if (key) {
      ;(this.stuckGridOrders ??= new Map()).set(key, Date.now())
    }
  }

  /** Spec 246 §4.6: the grid order made it onto the book. */
  protected clearGridOrderStuck(order: Order) {
    const key = this.stuckGridKey(order)
    if (key) {
      this.stuckGridOrders?.delete(key)
    }
  }

  /**
   * Spec 396 §4.8: an open deal still records an order the exchange refused
   * (`deal.orderBlocked`). Bot types without deals answer false.
   */
  protected hasBlockedDealOrder(): boolean {
    return false
  }

  /** Whether a deal is still open; bot types without deals answer true. */
  isDealStillOpen(_dealId: string): boolean {
    return true
  }

  /** Spec 246 §4.6: an open deal still has a grid order nothing can place. */
  protected hasStuckGridOrder(): boolean {
    if (!this.stuckGridOrders?.size) {
      return false
    }
    for (const key of [...this.stuckGridOrders.keys()]) {
      if (!this.isDealStillOpen(key.split('|')[0])) {
        this.stuckGridOrders.delete(key)
      }
    }
    return this.stuckGridOrders.size > 0
  }

  /**
   * A combo grid order the venue refused on price even after it was re-sent
   * at the venue's band edge or the market (see `priceBandReprice.ts`). The
   * engine cannot place it, so the deal's grid is stuck at that level: raise
   * it as a bot error under its own subType instead of the silent,
   * non-erroring `Order price` class it would otherwise land in.
   */
  protected async reportUnplaceableGridOrder(
    order: Order,
    reason: string | null | undefined,
  ) {
    const isDcaOrder = order.typeOrder === TypeOrderEnum.dealRegular
    const takeProfit = order.typeOrder === TypeOrderEnum.dealTP
    if (!isDcaOrder && !takeProfit) {
      this.markGridOrderStuck(order)
    }
    const side = order.side === 'BUY' ? 'buy' : 'sell'
    const message = takeProfit
      ? `Take profit ${order.clientOrderId} cannot be placed: ${side} at take-profit price ${order.origPrice} was refused by the exchange on price even after re-pricing to the market (${order.price}). The deal has no take profit on the exchange; close it manually if needed. Exchange reason: ${reason ?? 'unknown'}`
      : `${isDcaOrder ? 'DCA order' : 'Grid order'} ${order.clientOrderId} cannot be placed: ${side} at ${isDcaOrder ? 'DCA' : 'grid'} level ${order.origPrice} was refused by the exchange on price even after re-pricing to ${order.price}. Exchange reason: ${reason ?? 'unknown'}`
    this.botEventDb
      .createData({
        userId: this.userId,
        botId: this.botId,
        event: 'Order error',
        botType: this.botType,
        description: `Error: ${message}`,
        paperContext: !!this.data?.paperContext,
        type: MessageTypeEnum.error,
        deal: order.dealId,
        symbol: order.symbol,
      })
      .then((res) => {
        if (res.status === StatusEnum.ok) {
          const update = { showErrorWarning: MessageTypeEnum.error }
          this.updateData(update)
          this.emit('bot settings update', update)
        }
      })
    this.markDealOrderBlocked(
      order,
      message,
      unplaceableGridOrderSubType,
    ).catch(() => undefined)
    await this.processError(
      this.botId,
      unplaceableGridOrderSubType,
      false,
      true,
      true,
      message,
      new Date().getTime(),
      undefined,
      false,
      order.symbol,
    )
  }

  /**
   * Send order to exchange
   */

  async sendOrderToExchange(
    order: Order,
    returnError: true,
    count?: number,
    force?: boolean,
    skipBr?: boolean,
  ): Promise<Order | string | void>
  async sendOrderToExchange(
    order: Order,
    returnError?: boolean,
    count?: number,
    force?: boolean,
    skipBr?: boolean,
  ): Promise<Order | void>

  async sendOrderToExchange(
    order: Order,
    returnError = false,
    count = 0,
    force?: boolean,
    skipBr?: boolean,
  ): Promise<Order | string | void> {
    // Spec 192 §4.2: however the attempt ends — a throw included — its
    // placement stops counting as in flight, or a waiting cancel hangs forever.
    const slot: { placement?: PlacementInFlight } = {}
    try {
      return await this._sendOrderToExchange(
        order,
        returnError,
        count,
        force,
        skipBr,
        slot,
      )
    } finally {
      slot.placement?.settle()
      this.heldFundsSendSettled(order)
    }
  }

  /**
   * Spec `384` §3.3: whether `order` would close more than its deal still
   * holds. `'refuse'` when nothing is left to close; an order asking for more
   * than is left is cut down to it in place. No opinion by default — the DCA
   * engine owns the deal ledger.
   */
  protected async closingOrderOverClose(
    _order: Order,
  ): Promise<'refuse' | void> {
    return
  }

  private async _sendOrderToExchange(
    order: Order,
    returnError: boolean,
    count: number,
    force: boolean | undefined,
    skipBr: boolean | undefined,
    slot: { placement?: PlacementInFlight },
  ): Promise<Order | string | void> {
    const _id = this.startMethod('sendOrderToExchange')
    // Spec `025` §4.1 (#715). The money-safety boundary: this method has no
    // opinion about the numbers it is handed, and on 2026-09-08 it took a
    // take-profit whose quantity was NaN, wrote it ahead to `orders` and sent
    // it (`limitOrders() ... qty NaN, price 0.000001, side SELL`). No venue
    // has ever accepted a non-finite quantity, so refusing one here cannot
    // cost a fill — but NOT refusing it costs twice: the position is left
    // without its exit, and the write-ahead row survives as the STRING "NaN"
    // (mongoose `String` fields accept it), after which every later deal
    // aggregate that casts it back to Number fails and the deal document
    // stops saving at all (spec `023` §2.2).
    //
    // Deliberately the last line of defence rather than the only one: the
    // producers are guarded too (the DCA ladder, spec `025` §4.2/§4.3, and
    // `getTPOrder`, spec `023`). This one is what bounds a producer nobody has
    // found yet, and it is venue-independent.
    //
    // The price arm is skipped for MARKET orders: their `price` is not what
    // gets filled and some connectors drop it entirely, so a missing one there
    // is not proof of a broken order the way a missing quantity always is.
    const sendQty = parseFloat(`${order.origQty}`)
    const sendPrice = parseFloat(`${order.price}`)
    if (
      !Number.isFinite(sendQty) ||
      (order.type !== 'MARKET' && !Number.isFinite(sendPrice))
    ) {
      // Same string `addDealFunds` already refuses its own quantity with, so
      // `bot/utils.ts` errorDict classifies it as `orderParams` unchanged.
      const reason = `Order qty is not a number. Order ${order.clientOrderId} ${order.symbol} qty ${order.origQty}, price ${order.price}, side ${order.side}`
      await this.handleOrderErrors(
        reason,
        order,
        'sendOrderToExchange()',
        `Send new order request ${order.clientOrderId}`,
        false,
        false,
      )
      this.endMethod(_id)
      return returnError ? reason : undefined
    }
    // Spec `084` §4.3 (#871). The same boundary, one value further along: a
    // quantity of ZERO is finite, so the guard above waves it through. On
    // 2026-09-20 `sellRemainder` floored a remainder onto a coarse base step
    // and this method wrote `origQty '0'` ahead and sent it (`qty 0, price
    // 108.7, side BUY`); Bitget answered `parameter verification exception
    // delegateamount`. No venue accepts a zero-size order, so refusing one
    // here cannot cost a fill either — and it bounds the next producer that
    // rounds a size away, the way the guard above bounds the next one that
    // produces a NaN.
    //
    // Its own string rather than the one above: zero IS a number, and that
    // message is asserted on by four other specs. `bot/utils.ts` maps both to
    // the same `Order params` subtype, so nothing downstream reclassifies.
    if (sendQty <= 0) {
      const reason = `Order qty must be greater than zero. Order ${order.clientOrderId} ${order.symbol} qty ${order.origQty}, price ${order.price}, side ${order.side}`
      await this.handleOrderErrors(
        reason,
        order,
        'sendOrderToExchange()',
        `Send new order request ${order.clientOrderId}`,
        false,
        false,
      )
      this.endMethod(_id)
      return returnError ? reason : undefined
    }
    // Spec `384` §3.3. A closing order may not move more than its deal still
    // holds. The engines decide when a deal closes; this bounds a producer
    // that sends a second close for coins the first one already moved.
    const overClose = await this.closingOrderOverClose(order)
    if (overClose === 'refuse') {
      const running = runningRemainderReason(order)
      const reason = this.runningRemainderRefusals?.has(running)
        ? running
        : `Closing order refused: this deal's records show nothing left to close. Order ${order.clientOrderId} ${order.symbol} qty ${order.origQty}, price ${order.price}, side ${order.side}`
      await this.handleOrderErrors(
        reason,
        order,
        'sendOrderToExchange()',
        `Send new order request ${order.clientOrderId}`,
        false,
        true,
      )
      this.endMethod(_id)
      return returnError ? reason : undefined
    }
    // Spec 440 §4.1: a quantity this connection's venue has already refused
    // as too fine (spec 018 / 438) is cut to the learned scale BEFORE it is
    // sent. Stored levels (venue-cancel put-backs, spec 247; restored
    // ladders) carry the size they were made with, and re-sending that would
    // cost one refusal per order every time. Limit orders only: their size
    // is always the base quantity, the unit the lesson was learned in. A
    // size that rounds to nothing is not sent at all.
    if (order.type !== OrderTypeEnum.market) {
      const learnedScale = QtyStepGuard.peek(
        this.data?.exchangeUUID,
        order.symbol,
      )
      if (
        learnedScale !== null &&
        this.math.countDecimals(sendQty) > learnedScale
      ) {
        const cut = this.math.round(sendQty, learnedScale, true)
        if (!(cut > 0)) {
          // Spec `442` §4.4.
          this.handleLog(
            `Order ${order.clientOrderId} ${order.symbol} not sent: quantity ${order.origQty} rounds to 0 at the learned venue scale ${learnedScale}`,
          )
          this.reportBelowVenueStep(order, decimalsToStep(learnedScale))
          // Already reported, so no reason string: callers hand a string to
          // the generic order-error handler, which would report it again.
          this.endMethod(_id)
          return
        }
        this.handleLog(
          `Order ${order.clientOrderId} ${order.symbol} quantity ${order.origQty} cut to the learned venue scale ${learnedScale}: ${cut}`,
        )
        order.origQty = `${cut}`
      }
    }
    const ed = await this.getExchangeInfo(order.symbol)
    if (
      this.isBitget &&
      this.futures &&
      typeof ed?.priceMultiplier?.decimals !== 'undefined' &&
      ed?.priceMultiplier?.decimals !== null
    ) {
      const mod = this.math.gridRemainder(
        +order.price,
        ed.priceMultiplier.decimals,
      )
      if (mod > Number.EPSILON) {
        order.price = `${this.math.round(
          +order.price - mod + ed.priceMultiplier.decimals,
          ed.priceAssetPrecision,
        )}`
      }
    }
    const fee = await this.getUserFee(order.symbol)
    if (this.data && this.exchange && fee) {
      // The slippage reference of a MARKET order (main-app spec 050 §3.1): the
      // price the engine holds for the symbol now, stamped with that price's
      // OWN observation time, ahead of the write-ahead row below so it is
      // stored whatever the venue answers. Set once: a retry or a re-sent
      // sibling keeps the first attempt's decision price. Never derived from
      // `order.price`, which a base order carries shifted by its protective
      // allowance.
      if (order.type === OrderTypeEnum.market && order.refPrice === undefined) {
        this.stampMarketReference(order)
      }
      this.setOrder(order)
      // From here the row says `'-1'` while the guards below are awaited, so
      // the placement is in flight from here, not from the venue call. Spec 192.
      const placement = (slot.placement = this.beginPlacement(
        order.clientOrderId,
      ))
      if (count === 0) {
        await this.saveOrderToDb(order)
      }
      const requestData = {
        symbol: order.symbol,
        side: order.side as
          | typeof OrderSideEnum.buy
          | typeof OrderSideEnum.sell,
        quantity:
          this.coinm && count === 0 && !this.isBitget
            ? Math.max(
                1,
                this.math.round(
                  (+order.origQty * +order.price) /
                    (ed?.quoteAsset.minAmount ?? 1),
                  0,
                ),
              )
            : this.sizedInContracts
              ? Math.max(
                  this.data.exchange === ExchangeEnum.okxLinear ? 0 : 1,
                  this.math.round(
                    +order.origQty *
                      (await this.getOKXDenominator(order.symbol)),
                    this.data.exchange === ExchangeEnum.okxLinear
                      ? /* await this.baseAssetPrecision(order.symbol) */ 8
                      : 0,
                  ),
                )
              : parseFloat(order.origQty),
        price: Math.max(
          ed?.priceAssetPrecision === 0
            ? 1
            : +`0.${`0`.repeat((ed?.priceAssetPrecision ?? 1) - 1)}1`,
          parseFloat(order.price),
        ),
        newClientOrderId: order.clientOrderId,
        type: order.type,
        reduceOnly: order.reduceOnly,
        positionSide: order.positionSide,
        marginType: this.futures
          ? this.data.settings.marginType === BotMarginTypeEnum.cross
            ? MarginType.CROSSED
            : MarginType.ISOLATED
          : undefined,
        leverage: this.data.settings.leverage ?? 1,
      }
      if (
        [
          ExchangeEnum.bybit,
          ExchangeEnum.coinbase,
          ExchangeEnum.bitget,
        ].includes(this.data.exchange) &&
        requestData.side === OrderSideEnum.buy &&
        requestData.type === 'MARKET'
      ) {
        requestData.quantity = this.math.round(
          // Spec `113`. Bitget fills `⌊amount ÷ ask⌋` on the base step, so an
          // amount of exactly `qty × last` comes back one step short at any ask
          // above the last trade, and a one-step top-up converts to zero.
          (this.data.exchange === ExchangeEnum.bitget
            ? bitgetSpotMarketBuyQty(
                requestData.quantity,
                ed?.baseAsset.step,
              )
            : requestData.quantity) * requestData.price,
          this.data.exchange === ExchangeEnum.bitget
            ? // Spec `084` §4.2 (#871). Bitget's own `quotePrecision` is NOT
              // the scale its order-entry validator enforces on the amount
              // field. `ICPUSDT` publishes `quotePrecision 7` and refused
              // `4.9999286` with `checkbdscale error value=4.9999286
              // checkscale=6`, so every market buy on a symbol above the cap
              // is rejected outright. Bitget lists 409 of its 2706 spot
              // symbols with a `quotePrecision` over 6, up to 13.
              //
              // A CAP on the scale, not a change of rounding: the amount is
              // still rounded to nearest, and for the 2297 symbols already at
              // 6 or below this is the precision they always had.
              Math.min(
                ed?.quoteAsset.precision ?? 0,
                BITGET_SPOT_QUOTE_MAX_SCALE,
              )
            : (ed?.priceAssetPrecision ?? 0),
        )
        // Spec `153` §1.2. The `sendQty <= 0` guard above runs on the base
        // quantity, before this conversion. A small buy can still round to a
        // quote amount of zero here (`0.00001 × 60.48` at 2 decimals), which
        // Bybit refuses as `An unknown parameter was sent.`. Refuse it locally
        // and take back the write-ahead row, as the local short-circuits do.
        if (!(requestData.quantity > 0)) {
          placement.settle()
          this.deleteOrder(order.clientOrderId)
          if (count === 0) {
            await this.deleteOrderFromDb(order.clientOrderId)
          }
          const reason = `Order qty must be greater than zero. Order ${order.clientOrderId} ${order.symbol} qty ${order.origQty}, price ${order.price}, side ${order.side}, quote amount ${requestData.quantity}`
          await this.handleOrderErrors(
            reason,
            order,
            'sendOrderToExchange()',
            `Send new order request ${order.clientOrderId}`,
            false,
            false,
          )
          this.endMethod(_id)
          return returnError ? reason : undefined
        }
      }
      let processedOrder: CommonOrder | null = null
      if (
        ed &&
        order.type === 'MARKET' &&
        [
          ExchangeEnum.binance,
          ExchangeEnum.binanceCoinm,
          ExchangeEnum.binanceUsdm,
          ExchangeEnum.binanceUS,
        ].includes(order.exchange) &&
        +order.origQty > ed.baseAsset.maxMarketAmount
      ) {
        this.handleLog(
          `Binance MARKET_LOT_SIZE order ${order.clientOrderId}, size: ${order.origQty}, max market size: ${ed.baseAsset.maxMarketAmount}`,
        )
        let remainder = +order.origQty
        const count = Math.ceil(+order.origQty / ed.baseAsset.maxMarketAmount)
        if (count > 1) {
          this.handleLog(
            `Binance MARKET_LOT_SIZE order ${order.clientOrderId} split into ${count}`,
          )
          let filledQty = 0
          let filledQuote = 0
          for (const i of [...Array(count).keys()]) {
            const size = Math.min(
              Math.max(
                this.math.round(
                  +order.origQty / count,
                  await this.baseAssetPrecision(ed.pair),
                ),
                ed.baseAsset.minAmount,
              ),
              remainder,
            )
            remainder -= size
            this.handleLog(
              `Binance MARKET_LOT_SIZE order ${order.clientOrderId} split ${
                i + 1
              } / ${count} size ${size}`,
            )
            const split = await this.sendOrderToExchange(
              {
                ...order,
                origQty: `${size}`,
                typeOrder: TypeOrderEnum.split,
                clientOrderId: `${order.clientOrderId.slice(
                  0,
                  order.clientOrderId.length - (`${count}`.length + 1),
                )}${i}`,
              },
              false,
              count,
            )
            if (split) {
              filledQty += +split.executedQty
              filledQuote += +split.executedQty * +split.price
            }
          }
          if (filledQty !== 0 && filledQuote !== 0) {
            const price = filledQty * filledQuote
            processedOrder = {
              ...order,
              price: `${price}`,
              executedQty: `${filledQty}`,
              cummulativeQuoteQty: `${filledQuote}`,
              status: 'FILLED',
            }
          }
        }
      }
      if (processedOrder) {
        // Sent as splits under their own client order ids.
        placement.settle()
      }
      if (!processedOrder) {
        let request: BaseReturn<CommonOrder> | undefined
        const notEnoughBalanceId = this.getNotEnoughOrdersIdByOrder(order)
        // Tripped = the failure counter for this key has passed the threshold,
        // so this order is in the suppression regime. Only rejections from that
        // regime widen the cooldown: the counter trips within seconds (the
        // engine retries fast), so escalating on every raw rejection would
        // reach the ceiling before the guard ever engaged and a shortfall that
        // clears in a minute would still be held for an hour.
        //
        // It deliberately does NOT also require our own balance arithmetic to
        // agree that the order is unaffordable. `required` is one order's bare
        // notional, while the venue prices the whole ladder plus its fees and
        // margin buffer, so the two disagree in the direction that matters: on
        // prod a Kraken Futures bot was refused `insufficientAvailableFunds`
        // for 12.75 USD while the venue's OWN availableMargin read 13.40 USD.
        // Gating the cooldown on that comparison meant the disagreement case —
        // the only one where the engine cannot see why it is being refused —
        // was the one case that never backed off.
        //
        // The comparison is `>=` to match `checkNotEnoughBalanceErrors`, which
        // arms `thresholdPassed` at `>= threshold`. They used to disagree by
        // one, and the counter's own headroom (capped at `threshold + 1`) then
        // worked against the guard: the `-1` on a probe dropped the counter to
        // exactly `threshold`, which still read as armed but no longer as
        // tripped, so every second attempt bypassed the guard entirely and
        // went straight to the venue.
        let notEnoughBalanceTripped = false
        // Set when THIS attempt was served from the local cooldown rather than
        // the venue. A suppressed attempt must never widen the window, or it
        // would slide forever and the bot could not self-heal.
        let notEnoughBalanceShortCircuit = false
        if (this.discardStaleNotEnoughBalanceKeys()) {
          this.updateData({ notEnoughBalance: this.data.notEnoughBalance })
        }
        if (this.data.notEnoughBalance?.thresholdPassed) {
          // The guard only speaks for orders AT LEAST AS BIG as one the venue
          // has actually refused on this key. `getNotEnoughOrdersIdByOrder`
          // collapses every order on a (symbol, side) onto one counter, but
          // affordability is a function of NOTIONAL: a combo bot's 4.83 USD
          // grid order fills happily while its 35.10 USD DCA order on the
          // same SOL-USD BUY is refused. Letting the small one through this
          // block was how the guard came apart — it decayed the counter on its
          // own affordability, cleared the latch when it filled, and would
          // have been suppressed by a window it had no business being in.
          const refusedRequired =
            this.data.notEnoughBalance.refusedRequired?.[notEnoughBalanceId]
          const atRefusedSize =
            refusedRequired === undefined ||
            this.requiredForOrder(order) >= refusedRequired
          if (
            atRefusedSize &&
            !isFreshlySizedResend(order) &&
            !this.isFundedBuyBackRetry(order) &&
            (this.data.notEnoughBalance.orders?.[notEnoughBalanceId] ?? 0) >=
              this.notEnoughBalanceThreshold
          ) {
            notEnoughBalanceTripped = true
            this.handleDebug(
              `${this.notEnoughBalanceLogPrefix} Not enough balance threshold passed for order id ${notEnoughBalanceId} ${order.clientOrderId}. Checking balance`,
            )
            const { asset, balance, required } =
              await this.getAssetBalanceAndRequiredByOrder(order)
            // On a pooled-collateral venue the cached per-asset `free` is not
            // the figure the venue enforces, so confirm against its own before
            // CLEARING the latch — otherwise the guard resets on a number
            // Kraken rejects and the bot loops. The short branch needs no extra
            // call: its probe below already lets the venue break the tie.
            let spendable =
              (balance?.free ?? 0) < required
                ? (balance?.free ?? 0)
                : await this.spendableForNotEnoughBalance(
                    asset,
                    balance?.free ?? 0,
                  )
            // Suppress on a widening window rather than continuously. The
            // block decision above reads `checkAssets` WITHOUT `direct`, i.e.
            // the cached `balances` collection, which can lag badly (two
            // weeks was observed on prod for a thinly-traded asset). Letting
            // one attempt through per window makes the exchange — the only
            // authority — break the tie, so an under-reporting cache can
            // never latch a bot off permanently.
            //
            // The window is consulted whichever way the comparison below falls.
            // A cooldown only exists because the VENUE refused this key for
            // funds, and the venue outranks our arithmetic: when our figures
            // say the order is affordable and the venue keeps saying it is not,
            // re-asking on the strength of our own number is exactly the
            // rejection loop the cooldown exists to stop.
            const cooldown = await notEnoughBalanceBackoff.check([
              this.botId,
              notEnoughBalanceId,
            ])
            // Spec 489: only when our figure would clear the guard.
            if (!cooldown.suppressed && spendable >= required) {
              spendable =
                (await this.venueSpotBuyLimit(order.symbol, order.side)) ??
                spendable
            }
            if (cooldown.suppressed) {
              notEnoughBalanceShortCircuit = true
              this.handleDebug(
                `${this.notEnoughBalanceLogPrefix} Not enough balance for order id ${notEnoughBalanceId} ${order.clientOrderId}. Balance: ${spendable}, required: ${required}. Suppressed until ${new Date(cooldown.until).toISOString()} (attempt ${cooldown.attempt})`,
              )
              request = {
                status: StatusEnum.notok,
                reason: `Not enough balance`,
                data: null,
              }
            } else if (
              spendable < required ||
              // Affording THIS order says nothing about the constraint when the
              // counter is being held up by a much bigger one on the same key:
              // a 37 USD grid order is affordable all day while the 262 USD
              // DCA order behind the latch is not. Decaying the counter on
              // it is the same size-blind reset as clearing on its fill.
              !this.clearsRefusedConstraint(notEnoughBalanceId, spendable)
            ) {
              // Window elapsed (or never opened): let this one reach the
              // exchange. If it is rejected, the error path widens the
              // window; if it fills, the success path clears it.
              this.handleDebug(
                `${this.notEnoughBalanceLogPrefix} Probing exchange for order id ${notEnoughBalanceId} ${order.clientOrderId}. Cached balance: ${spendable}, required: ${required}, largest refused: ${this.data.notEnoughBalance.refusedRequiredMax?.[notEnoughBalanceId]}`,
              )
            } else {
              // Our figures say it is affordable and no window is open, so this
              // one goes to the venue on their say-so. The decrement is the
              // self-heal path for a counter left latched by a shortfall that
              // has since cleared; it is only reached when nothing is
              // suppressing, so it can no longer erode the counter underneath
              // an active cooldown.
              this.handleDebug(
                `${this.notEnoughBalanceLogPrefix} Balance is enough for order id ${notEnoughBalanceId} ${order.clientOrderId}. Balance: ${spendable}, required: ${required}. Reset not enough balance orders`,
              )
              this.updateNotEnoughBalanceErrors(order, -1)
            }
          }
        }
        // Core spec 261 §3.3. Funds a sibling deal holds that the venue does
        // not lock (a spot hedge's long leg's coins): refused here as not
        // enough balance, before the venue would accept it and spend them.
        // Unlike the cooldown above this IS a refusal on the merits, so the
        // not-enough-balance accounting below (size memory, backoff window)
        // treats it like the venue's; only the row clean-up and the venue
        // retries know it never left this process.
        let heldFundsShortCircuit = false
        if (!request) {
          const refusal = await this.refuseSpendingHeldFunds(order)
          if (refusal) {
            heldFundsShortCircuit = true
            this.handleLog(
              `Order ${order.clientOrderId} not sent: ${refusal}`,
            )
            request = { status: StatusEnum.notok, reason: refusal, data: null }
          }
        }
        // Binance Futures Quantitative Rules (-4400) pre-send gate. Only for
        // real Binance USD-M/COIN-M futures, and only for orders that would
        // OPEN/INCREASE exposure (reduceOnly orders + cancels still work under
        // a restriction, so they are never gated). When the account/symbol is
        // in a cooldown we do NOT hit the exchange — hammering it would escalate
        // Binance's penalty (L1 -> L2 -> L3). We DELAY, never fail: the bot must
        // not enter error status and the deal must not be marked failed.
        if (
          !request &&
          this.isRealBinanceFutures &&
          !requestData.reduceOnly &&
          this.needToSendOrder(order)
        ) {
          const cooldown = await QuantRulesGuard.check(
            `${this.data.exchangeUUID}`,
            requestData.symbol,
          )
          if (cooldown.restricted && cooldown.until) {
            const remainingMs = cooldown.until - +new Date()
            if (remainingMs > 0 && remainingMs <= 60_000) {
              // Short tail: wait it out inline, then re-check once and proceed.
              this.handleLog(
                `Order ${order.clientOrderId} waiting ${Math.ceil(
                  remainingMs / 1000,
                )}s for Binance Quantitative Rules cooldown (level ${
                  cooldown.level
                }, ${cooldown.scope}) before sending`,
              )
              await sleep(remainingMs)
              const recheck = await QuantRulesGuard.check(
                `${this.data.exchangeUUID}`,
                requestData.symbol,
              )
              if (recheck.restricted) {
                placement.settle()
                await this.markDealStartBlocked(
                  order,
                  quantRulesRejection,
                  recheck,
                )
                this.endMethod(_id)
                return this.scheduleQuantRulesRetry(order, returnError, recheck)
              }
            } else if (remainingMs > 60_000) {
              // Long cooldown: soft-skip (no exchange call, no error) and let a
              // bounded deferred retry re-attempt after the cooldown expires.
              // NOTE: the engine's own reconciliation (checkOrders /
              // reconcile-sweep) only reliably re-places missing orders on
              // service restart or on the next fill, and the sweep is opt-in
              // (RECONCILE_SWEEP_ENABLED), so we cannot rely on it to re-send an
              // order that was never placed. The deferred retry below is the
              // self-heal path; it dedups on clientOrderId.
              placement.settle()
              await this.markDealStartBlocked(
                order,
                quantRulesRejection,
                cooldown,
              )
              this.endMethod(_id)
              return this.scheduleQuantRulesRetry(order, returnError, cooldown)
            }
          }
        }
        // Compliance / jurisdiction restriction short-circuit. A
        // `Compliance restriction` rejection (e.g. Kraken
        // "EAccount:Invalid permissions:USDT trading restricted for DE.") is a
        // PERMANENT account condition — no retry can ever succeed. The engine
        // still re-attempts every few minutes because BotStatusEnum.error is a
        // soft status that placeOrders clears via restoreFromRangeOrError(), so
        // one account produced 82 openOrder calls in 4h. Replay the exchange's
        // OWN last rejection from a short Redis cooldown instead of calling the
        // venue again: everything downstream (bot status, user message, order
        // cleanup) runs exactly as before — only the pointless REST call is gone.
        let complianceShortCircuit = false
        if (!request && this.isComplianceGateable(order)) {
          const cooldown = await ComplianceGuard.check(
            `${this.data.exchangeUUID}`,
            requestData.symbol,
          )
          if (cooldown.restricted && cooldown.reason) {
            complianceShortCircuit = true
            this.handleLog(
              `Order ${order.clientOrderId} not sent: ${
                requestData.symbol
              } is under a compliance restriction cooldown until ${new Date(
                cooldown.until ?? 0,
              ).toISOString()}. Exchange reason: ${cooldown.reason}`,
            )
            request = {
              status: StatusEnum.notok,
              reason: cooldown.reason,
              data: null,
            }
          }
        }
        // Risk-tier short-circuit (see `riskTierGuard.ts`). A DCA order the
        // venue refused because the contract's risk tier is full is re-sent by
        // every ladder rebuild — on a combo, every minigrid fill — until the
        // position shrinks or the leverage changes. Inside the level's cooldown
        // answer with the venue's own last refusal instead of asking again.
        // Silent downstream, like the auth gate: the user was told on the real
        // refusal, and replaying it would write a bot error per suppressed
        // attempt — the flood itself.
        let riskTierShortCircuit = false
        const riskTierLevel = this.riskTierLevel(order)
        if (!request && riskTierLevel) {
          const cooldown = await RiskTierGuard.check(riskTierLevel)
          if (cooldown.restricted && cooldown.reason) {
            riskTierShortCircuit = true
            this.handleDebug(
              `Order ${order.clientOrderId} not sent: ${
                requestData.symbol
              } risk tier refused this level, cooldown until ${new Date(
                cooldown.until ?? 0,
              ).toISOString()} (attempt ${cooldown.attempt}). Exchange reason: ${
                cooldown.reason
              }`,
            )
            request = {
              status: StatusEnum.notok,
              reason: cooldown.reason,
              data: null,
            }
          }
        }
        // Spec `186`. A futures grid level the venue refused as un-reducible is
        // regenerated by every grid rebuild (each fill runs one) and was sent
        // again every time. Inside the level's cooldown answer with the venue's
        // own last refusal instead of asking again. Silent downstream, like the
        // risk-tier gate: the user was told on the real refusal.
        let gridReduceOnlyShortCircuit = false
        const gridReduceOnlyLevel = this.gridReduceOnlyLevel(order)
        if (!request && gridReduceOnlyLevel) {
          const cooldown = await GridReduceOnlyGuard.check(gridReduceOnlyLevel)
          if (cooldown.restricted && cooldown.reason) {
            gridReduceOnlyShortCircuit = true
            this.handleDebug(
              `Order ${order.clientOrderId} not sent: ${
                requestData.symbol
              } refused this reduce-only grid level, cooldown until ${new Date(
                cooldown.until ?? 0,
              ).toISOString()} (attempt ${cooldown.attempt}). Exchange reason: ${
                cooldown.reason
              }`,
            )
            request = {
              status: StatusEnum.notok,
              reason: cooldown.reason,
              data: null,
            }
          }
        }
        // Spec 264. The venue's price band for this pair is already known
        // (learned from its own refusal, spec 258) and this order is still
        // outside it: hold it by level and do not ask the venue, which would
        // only refuse it again. A bot reload rebuilds every level that is not
        // resting, and used to re-send all of them on each one.
        let outOfBandShortCircuit = false
        // Set when the pair's market was refused as closed moments ago and
        // this order is held without asking the venue (one probe per pair).
        let marketClosedShortCircuit = false
        // Set when the venue's refusal is held for a retry and the user was
        // told about it once per pair (closed market, post-only market): no
        // bot event per refusal on top of that notice.
        let refusalHeldForRetry = false
        // Set when this refusal ended the order's give-up clock (spec 434).
        let refusalGaveUp = false
        // Set when the venue's quantity step is coarser than this whole order
        // and it was reported as below the exchange minimum (spec 438).
        let belowVenueStepShortCircuit = false
        // Set when a DCA order is held past its deal ladder (spec 294): the
        // market it was held at.
        let heldPastLadderAt: number | undefined
        if (
          !request &&
          `${requestData.type}`.toUpperCase() === 'LIMIT' &&
          this.data?.exchange &&
          this.holdsOutOfBand(order)
        ) {
          const band = await VenuePriceBand.get(
            this.data.exchange,
            order.symbol,
            order.side,
            async () =>
              bandFromPairFilter(
                order.side,
                (await this.getExchangeInfo(order.symbol).catch(() => null))
                  ?.priceMultiplier,
              ),
          )
          if (band) {
            const market = await this.getLatestPrice(order.symbol)
            const at = Number(order.origPrice) || Number(order.price)
            if (
              holdOutsideKnownBand(order.side, at, market, band) &&
              this.holdOutOfBand(order, band, market)
            ) {
              outOfBandShortCircuit = true
              request = {
                status: StatusEnum.notok,
                reason: heldOutOfBandReason(
                  order.side,
                  at,
                  market,
                  band,
                  this.data.exchange,
                ),
                data: null,
              }
            }
          }
        }
        // Spec 294. A DCA level held past its deal's ladder, or after its
        // re-price was refused below the minimum value: served from the hold
        // while that still holds, without asking the venue again.
        if (
          !request &&
          `${requestData.type}`.toUpperCase() === 'LIMIT' &&
          order.typeOrder === TypeOrderEnum.dealRegular &&
          this.pastLadderHeld?.size
        ) {
          const key = marketClosedLevelKey(order)
          const held = this.pastLadderHeld.get(key)
          if (held) {
            const market = await this.getLatestPrice(order.symbol)
            if (this.stillHeldPastLadder(order, held.kind, market)) {
              outOfBandShortCircuit = true
              request = {
                status: StatusEnum.notok,
                reason: heldPastLadderReason(
                  order.side,
                  Number(order.origPrice) || Number(order.price),
                  market,
                ),
                data: null,
              }
            } else {
              this.pastLadderHeld.delete(key)
              this.handleLog(
                `Order ${order.clientOrderId} ${order.side} ${order.origPrice}: ${order.symbol} at ${market}, no longer held past the deal ladder`,
              )
            }
          }
        }
        // The venue refused another order on this pair moments ago because
        // its market is closed: hold this one by level for the retry pass
        // without sending it. Every order of a reload or a retry pass used to
        // go out and come back refused, each one writing a bot event.
        if (!request && this.replacesVenueCancel(order)) {
          const closedReason = closedPairReason(
            this.marketClosedPairs,
            order.symbol,
            Date.now(),
          )
          if (
            closedReason &&
            this.holdRefusedForRetry(
              order,
              `${order.symbol} market is closed (not sent, refused moments ago)`,
            )
          ) {
            marketClosedShortCircuit = true
            request = {
              status: StatusEnum.notok,
              reason: closedReason,
              data: null,
            }
          }
        }
        // Hard exchange-auth short-circuit. The #326/#362 cooldown was wired
        // into `checkAssets()` and `getActiveOrders()` — both PER-TICK calls —
        // but order submission is a PER-ORDER loop, so a dead key was still
        // charged once per order. A grid restore places the whole grid in one
        // pass: on the 2026-08-10 16:00Z worker restart 14 combo bots emitted
        // 110 `Invalid API-key, IP, or permissions for action. Method
        // limitOrders()` rejections in 44s (one bot alone 39), across only 7
        // accounts. Gating the per-tick reads can never see those, because they
        // all happen inside a single tick. Replay the venue's OWN last
        // rejection from the shared cooldown instead, exactly as the compliance
        // gate above does, so everything downstream (bot status, user message,
        // order cleanup) behaves as if the venue had refused it — which it
        // would have.
        let authShortCircuit = false
        const authUUID = `${this.data.exchangeUUID ?? ''}`
        if (!request && authUUID) {
          const cooldown = await AuthFailureGuard.check(authUUID)
          if (cooldown.failed && cooldown.reason) {
            authShortCircuit = true
            // debug, not log/warn: one line per suppressed order would just
            // move the flood from the error log to the out log (#362's lesson).
            this.handleDebug(
              `Order ${
                order.clientOrderId
              } not sent: exchange auth cooldown until ${new Date(
                cooldown.until ?? 0,
              ).toISOString()}. Exchange reason: ${cooldown.reason}`,
            )
            request = {
              status: StatusEnum.notok,
              reason: cooldown.reason,
              data: null,
            }
          }
        }
        // Spec 434: an order the venue has refused for longer than its
        // refusal class allows is not sent again (an opening order), or only
        // once every 6 h (a closing order), whichever path re-sent it.
        let givenUpShortCircuit = false
        let givenUpSpell: RefusalSpell | null = null
        // Spec 524 §3.2: this one goes to the venue; accepted, it ends any spell.
        let refusalSpellSeen = this.isFundedBuyBackRetry(order)
        if (!request && !refusalSpellSeen && isGiveUpTracked(order)) {
          const levelKey = marketClosedLevelKey(order)
          const heldKey = `heldGridSell:${levelKey}`
          let fundsAsked = false
          let fundsSeen: CloseFunds | null = null
          const gate = await RefusalGiveUp.decide(
            this.botId,
            order,
            authUUID,
            undefined,
            async () => {
              // Kept before the balance is read: a balance change landing in
              // between must find the level.
              if (!this.futures && sellsDealCoins(order)) {
                ;(this.fundsWaitingLevels ??= new Map()).set(levelKey, order)
              }
              fundsAsked = true
              fundsSeen = await this.spotCloseFunds(order)
              return fundsSeen
            },
          )
          if (gate.send) {
            this.fundsWaitingLevels?.delete(levelKey)
            this.standingConditionLatch?.clear(heldKey)
          }
          refusalSpellSeen = !!gate.exists
          if (!gate.send) {
            givenUpShortCircuit = true
            givenUpSpell = gate.spell
            this.handleDebug(
              `Order ${order.clientOrderId} not sent: given up after repeated refusals`,
            )
            if (
              fundsAsked &&
              !this.futures &&
              sellsDealCoins(order) &&
              (this.standingConditionLatch?.shouldReport(heldKey, Date.now()) ??
                true)
            ) {
              const seen = fundsSeen as CloseFunds | null
              this.handleLog(
                `Grid sell ${order.clientOrderId} held at ${order.price} ${
                  order.symbol
                }: needs ${this.requiredForOrder(order)} ${order.baseAsset}, ${
                  seen ? `${seen.free} free` : 'no stored balance found'
                }`,
              )
            }
            request = {
              status: StatusEnum.notok,
              reason: gate.reason,
              data: null,
            }
          }
        }
        // The batch seam (spec `082` §6). A burst loop that has installed a
        // coalescer for THIS order parks here instead of sending on its own,
        // and gets back an answer for its own order that is indistinguishable
        // from `openOrder`'s. Everything above — every pre-send gate, each of
        // which short-circuits by setting `request` — is untouched, and an
        // order held back by one of them never reaches this line at all (the
        // loop's wrapper bails it, so the rest of the burst does not wait for
        // it).
        //
        // LIMIT only, because the venue's batch endpoint is; `count === 0`
        // only, because a re-entry with `count > 0` is a RETRY of an order
        // whose first attempt has already been through the burst — the
        // tick-size, quantity-decimals and MARKET_LOT_SIZE branches below all
        // re-enter this method — and the burst it belonged to is long gone.
        const batcher =
          order.type === 'LIMIT' && count === 0 ? this.openBatcher : null
        const exchange = this.exchange
        request =
          request ??
          (await placement.send(async () => {
            // MARKET only, and a MARKET order never takes the batch seam
            // above (LIMIT only), so `sentAt` is always the moment of the
            // venue call itself, never a batch enqueue. Spec 050 §3.2.
            const market = order.type === OrderTypeEnum.market
            if (market) {
              this.stampPlacementTime(order, 'sentAt')
            }
            const answer = await (batcher?.has(requestData.newClientOrderId)
              ? batcher.send(requestData)
              : exchange.openOrder(requestData))
            if (market) {
              this.stampPlacementTime(order, 'ackAt')
            }
            return answer
          }))
        // A guard answered instead of the venue: nothing was sent.
        placement.settle()
        // Accepted, but the venue said something the user should know (a
        // Bitget Reality token with nobody on the other side of its book, so
        // the order will wait). The order stands; this is a warning only.
        if (request.status === StatusEnum.ok && request.data?.notice) {
          await this.processError(
            this.botId,
            'Order waiting for liquidity',
            (this.data?.settings as DCABotSettings)?.type ===
              DCATypeEnum.terminal,
            false,
            true,
            request.data.notice,
            +new Date(),
            request.data.notice,
            false,
            requestData.symbol,
          )
        }
        // Open/widen the cooldown only for a REAL, venue-returned hard-auth
        // rejection — never a replayed one, or the window would slide forward
        // forever and never self-heal.
        if (
          request.status === StatusEnum.notok &&
          !authShortCircuit &&
          authUUID &&
          isHardAuthFailure(`${request.reason}`)
        ) {
          await AuthFailureGuard.record({
            exchangeUUID: authUUID,
            reason: `${request.reason}`,
          })
        }
        if (
          request.status === StatusEnum.notok &&
          !notEnoughBalanceShortCircuit &&
          !givenUpShortCircuit &&
          this.isErrorNotEnoughBalance(request.reason)
        ) {
          // Remember how big the refused order was, keeping the SMALLEST the
          // venue has turned down on this key: anything at or above it is
          // unfundable too, anything below it might not be. Only a rejection
          // that came back from the venue is evidence about size — replaying
          // our own cooldown would ratchet the figure down to whatever order
          // happened to ask next — but it is evidence from the FIRST such
          // rejection, long before the counter trips. Recording it only once
          // tripped would be too late: the counter has to survive ten
          // rejections to get there, and it is precisely the size-blind reset
          // that keeps it from ever doing so.
          this.noteRefusedRequired(notEnoughBalanceId, order)
          if (notEnoughBalanceTripped) {
            // A REAL rejection of a probe opens/widens the window. Suppressed
            // attempts are excluded so the window can always expire.
            await notEnoughBalanceBackoff.record(
              [this.botId, notEnoughBalanceId],
              request.reason,
            )
          }
        }
        if (
          request.status === StatusEnum.notok &&
          !complianceShortCircuit &&
          this.isComplianceGateable(order) &&
          this.getErrorSubType(request.reason) === complianceRestriction
        ) {
          // A REAL rejection from the venue (never a replayed one, or the window
          // would slide forever and never self-heal) opens/refreshes the window.
          await ComplianceGuard.record({
            exchangeUUID: `${this.data.exchangeUUID}`,
            symbol: requestData.symbol,
            reason: request.reason,
          })
        }
        if (riskTierLevel && !riskTierShortCircuit) {
          // Only a REAL venue answer moves the window: a refusal opens/widens
          // it, an acceptance drops it so the next refusal starts at `minMs`.
          if (
            request.status === StatusEnum.notok &&
            isRiskTierRefusal(
              `${request.reason}`,
              this.getErrorSubType(`${request.reason}`),
            )
          ) {
            await RiskTierGuard.record(riskTierLevel, `${request.reason}`)
          } else if (request.status === StatusEnum.ok) {
            await RiskTierGuard.clear(riskTierLevel)
          }
        }
        if (gridReduceOnlyLevel && !gridReduceOnlyShortCircuit) {
          // Only a REAL venue answer moves the window, as for the risk tier.
          if (
            request.status === StatusEnum.notok &&
            isPositionAlreadyClosedReason(`${request.reason}`)
          ) {
            await GridReduceOnlyGuard.record(
              gridReduceOnlyLevel,
              `${request.reason}`,
            )
          } else if (request.status === StatusEnum.ok) {
            await GridReduceOnlyGuard.clear(gridReduceOnlyLevel)
          }
        }
        // Spec `408` §3: a venue cap on resting reduce-only orders is not in
        // its instrument data; its refusal states it, so learn it there.
        const reduceOnlyCap =
          request.status === StatusEnum.notok
            ? reduceOnlyCapFromReason(`${request.reason}`)
            : null
        if (reduceOnlyCap) {
          await ReduceOnlyCap.record(
            `${this.data?.exchange ?? ''}`,
            order.symbol,
            reduceOnlyCap,
          )
        }
        if (
          request.status === StatusEnum.notok &&
          request.reason === 'Order not found after execution'
        ) {
          this.handleLog(
            `Order ${order.clientOrderId} not found after execution. Try again in 2s`,
          )
          await sleep(2000)
          request = await this.exchange.getOrder({
            symbol: requestData.symbol,
            newClientOrderId: requestData.newClientOrderId,
          })
        }
        if (request.status === StatusEnum.notok) {
          // Binance Futures Quantitative Rules (-4400) detection. Track the
          // violation per account+symbol, compute/refresh the cooldown, and
          // route to the DELAY path (soft-skip + deferred retry) instead of
          // hard-erroring the bot — repeatedly hammering Binance during a
          // restriction escalates the penalty (L1 -> L2 -> L3).
          if (
            this.isRealBinanceFutures &&
            !order.reduceOnly &&
            this.needToSendOrder(order) &&
            (this.getErrorSubType(request.reason) === exchangeRules ||
              request.reason.indexOf('-4400') !== -1)
          ) {
            const violation = await QuantRulesGuard.recordViolation({
              userId: this.userId,
              exchangeUUID: `${this.data.exchangeUUID}`,
              exchange: `${this.data.exchange}`,
              symbol: order.symbol,
              botId: this.data?.parentBotId || this.botId,
              botType: `${this.botType}`,
              dealId: order.dealId,
              reason: request.reason,
            })
            // Alert the user once per window (escalations alert again). The
            // handleErrors exchangeRules branch keeps this a non-erroring
            // warning; `force` bypasses the 24h same-subType de-dup so an
            // escalation still surfaces.
            if (violation.isNew) {
              await this.handleErrors(
                request.reason,
                'sendOrderToExchange()',
                `Send new order request ${order.clientOrderId}, qty ${order.origQty}, price ${order.price}, side ${order.side}`,
                false,
                true,
                true,
                true,
              )
            }
            // Explain the stall on the deal itself. `handleErrors` above only
            // reaches the bot-level notification bell, which names no deal and
            // no symbol — the deal is where the user is actually looking when
            // they wonder why a signal produced nothing.
            await this.markDealStartBlocked(order, request.reason, {
              until: violation.until,
              level: violation.level,
              scope: violation.scope,
            })
            // Clean up the local order record and defer a bounded retry that
            // re-checks the cooldown before re-sending (self-heals the skip).
            if (this.orders && this.orders.size > 0) {
              this.deleteOrder(order.clientOrderId)
              this.updateOrderOnDb({ ...order, status: 'CANCELED' })
            }
            // Schedule the retry BEFORE honouring `returnError`. The venue
            // never saw this order, so nothing in normal running re-places it:
            // `checkOrders` only re-places on a restart or on the next fill,
            // and the reconcile sweep is opt-in. This timer is the self-heal
            // path — and it used to be skipped for every `returnError` caller,
            // which is exactly the deal-opening path (`placeBaseOrder` passes
            // `true`). A refused base order was therefore left to the periodic
            // sweep: one production deal waited 2h28m between its refusal and
            // its next attempt, with the venue's restriction long expired.
            // Callers only get a string back; they cannot re-place it for us.
            this.scheduleQuantRulesRetry(order, returnError, {
              scope: violation.scope,
              level: violation.level,
              until: violation.until,
            })
            this.endMethod(_id)
            if (returnError) {
              return request.reason
            }
            return
          }
          if (
            request.reason.toLowerCase().indexOf('MARKET_LOT_SIZE') !== -1 &&
            order.type === 'MARKET' && [
              ExchangeEnum.paperBinance,
              ExchangeEnum.binance,
              ExchangeEnum.paperBinanceCoinm,
              ExchangeEnum.binanceCoinm,
              ExchangeEnum.paperBinanceUsdm,
              ExchangeEnum.binanceUsdm,
              ExchangeEnum.binanceUS,
            ] &&
            count <= 1
          ) {
            this.handleLog(
              `Binance MARKET_LOT_SIZE order ${order.clientOrderId} count ${count}`,
            )

            this.handleLog(
              `Binance MARKET_LOT_SIZE order ${order.clientOrderId} count ${count} update exchange info`,
            )
            await this.getExchangeInfo(order.symbol, true)
            this.handleLog(
              `Binance MARKET_LOT_SIZE order ${order.clientOrderId} count ${count} send order again`,
            )
            this.endMethod(_id)
            return this.sendOrderToExchange(order, returnError, count)
          }
          // A venue can WIDEN a symbol's tickSize at any time, and Binance did
          // exactly that around 06:00Z on 2026-08-15: AKEUSDT went 1e-7 -> 1e-6
          // and ONUSDT 1e-5 -> 1e-4. `priceAssetPrecision` is derived from
          // tickSize by the connector but only refreshed by an HOURLY cron, so
          // until it catches up every price we compute still carries the old,
          // finer decimals and the venue refuses it with -4014 `Price not
          // increased by tick size.` — 49 such rejections across 11 bots and 3
          // bot types in the 18 minutes before the cron caught up at 06:20:25Z,
          // leaving the affected grid/DCA orders CANCELED. This is the same
          // shape as the MARKET_LOT_SIZE handler above — a cached symbol filter
          // went stale — so it takes the same cure: re-read the filters from
          // the venue and re-quantize to the refreshed precision.
          //
          // Retrying only when the refreshed precision actually CHANGES the
          // price is what makes this self-limiting: the resubmission carries an
          // already-quantized price, so a second rejection cannot change it
          // again and the branch falls through to normal error handling. No
          // retry counter is needed, and `count` is deliberately passed through
          // unchanged so the coin-M contract-quantity conversion — which only
          // runs at `count === 0` — still applies to the resubmission.
          //
          // `price` and `origPrice` move together on purpose: further down,
          // a `processedOrder.price !== order.origPrice` mismatch is what
          // classifies a fill as MARKET, so re-quantizing only `price` would
          // book this limit order at a market average.
          if (
            (request.reason.toLowerCase().indexOf('tick size') !== -1 ||
              request.reason.toLowerCase().indexOf('price_filter') !== -1) &&
            order.type !== 'MARKET'
          ) {
            const fresh = await this.getExchangeInfo(order.symbol, true)
            if (fresh) {
              const requantized = `${this.math.round(
                +order.price,
                fresh.priceAssetPrecision,
              )}`
              if (+requantized > 0 && requantized !== order.price) {
                this.handleLog(
                  `Order ${order.clientOrderId} refused on tick size. ${order.symbol} price precision refreshed to ${fresh.priceAssetPrecision}, re-quantized ${order.price} -> ${requantized}, retry`,
                )
                order.price = requantized
                order.origPrice = requantized
                this.endMethod(_id)
                return this.sendOrderToExchange(order, returnError, count)
              }
            }
          }
          // A combo grid order the market has already passed, refused by a
          // venue limit-price band. Re-send it once where the venue will take
          // it; the grid level stays on `origPrice`, so the fill books like any
          // limit that crossed the book on arrival (spec 243). If the re-priced
          // order is refused on price again, nothing will place it: that is
          // raised as an error rather than left to the silent, non-erroring
          // `Order price` class. See `priceBandReprice.ts`. A DCA / combo
          // DCA order the price ran through is re-sent the same way: its
          // level stays on `origPrice`, so the ladder still knows it (spec 248).
          // A deal's take profit the market ran through likewise (spec 254):
          // `origPrice` keeps the take-profit price, which is what
          // `isOrderExistInDeal` matches a resting take profit on.
          if (
            !outOfBandShortCircuit &&
            repricesOnPriceBand(order) &&
            isPriceBandRefusal(
              request.reason,
              this.getErrorSubType(`${request.reason ?? ''}`) === orderPrice,
            )
          ) {
            if (this.priceBandRepriced?.has(order.clientOrderId)) {
              this.priceBandRepriced.delete(order.clientOrderId)
              await this.reportUnplaceableGridOrder(order, request.reason)
            } else {
              const market = await this.getLatestPrice(order.symbol)
              // Spec 294 §1.1: a market past the deal's whole ladder is not a
              // price to move a DCA level to. Held, and told once.
              if (this.isBeyondDealLadder(order, market)) {
                await this.holdPastLadder(order, 'beyondLadder', market)
                heldPastLadderAt = market
              }
              // A combo grid entry whose whole minigrid the market has left
              // behind is not moved to the market either: it is a stale
              // level, not one the price just ran through. The refusal stays
              // the non-erroring `Order price` and the minigrid waits for the
              // price to come back to its range. Exits still re-price.
              const beyondGridRange =
                order.typeOrder === TypeOrderEnum.dealGrid &&
                this.isBeyondGridRange(order, market)
              if (beyondGridRange) {
                this.handleLog(
                  `Order ${order.clientOrderId} ${order.side} ${order.price} refused on price band, market ${market} is outside its minigrid ${order.minigridId}'s range. Not moved to the market`,
                )
              }
              const target = heldPastLadderAt !== undefined || beyondGridRange ? null : priceBandRepriceTarget({
                side: order.side === 'BUY' ? 'BUY' : 'SELL',
                price: +order.price,
                market,
                reason: `${request.reason ?? ''}`,
              })
              const repriced =
                target !== null
                  ? this.math.round(target, ed?.priceAssetPrecision)
                  : null
              if (
                repriced !== null &&
                repriced > 0 &&
                `${repriced}` !== order.price
              ) {
                this.handleLog(
                  `Order ${order.clientOrderId} ${order.side} ${order.price} refused on price band, market ${market}. Re-send at ${repriced}, ${order.typeOrder === TypeOrderEnum.dealRegular ? 'DCA' : order.typeOrder === TypeOrderEnum.dealTP ? 'take-profit' : 'grid'} level ${order.origPrice} kept`,
                )
                ;(this.priceBandRepriced ??= new Set()).add(order.clientOrderId)
                order.price = `${repriced}`
                this.endMethod(_id)
                return this.sendOrderToExchange(order, returnError, count)
              }
            }
          }
          // Spec 294 §1.3: a DCA order already moved to the market and
          // refused there as below the venue's minimum value. Re-sent at the
          // market by every later cycle it is refused the same way, so it is
          // held by level and told once instead.
          if (
            !outOfBandShortCircuit &&
            order.typeOrder === TypeOrderEnum.dealRegular &&
            this.priceBandRepriced?.has(order.clientOrderId) &&
            isBelowMinNotionalRefusal(request.reason)
          ) {
            this.priceBandRepriced.delete(order.clientOrderId)
            const market = await this.getLatestPrice(order.symbol)
            await this.holdPastLadder(order, 'notional', market)
            heldPastLadderAt = market
          }
          // The QUANTITY twin of the tick-size branch above, and it exists for
          // the same reason with one extra twist: the cached filter is not
          // merely stale, it can be the WRONG VENUE's filter. `pairs` holds one
          // `baseAsset.step` per exchange+pair, loaded from the public
          // instrument list, but Bybit's regional hosts do not publish the same
          // filters — measured live, api.bybit.eu lists 133 spot symbols to
          // api.bybit.com's 538, gives 34 of the shared ones a coarser
          // basePrecision (SOLUSDC 0.001 vs 0.0001), and does not list SOLUSDT
          // at all. An account on the `eu` host therefore has every quantity we
          // compute refused with `Order quantity has too many decimals.`, and
          // no refresh can fix it: re-reading the .com list returns the same
          // step, and there is no EU row for the pair to read instead.
          //
          // So the refusal itself is the source of truth. A quantity with `d`
          // decimals that the venue refused proves it accepts at most `d-1`;
          // we record that against this connection+symbol, re-quantize DOWN
          // (never up — a SELL must not exceed the position, a BUY must not
          // exceed the budget) and resubmit. `getExchangeInfo` then serves the
          // learned step to every later sizing decision, so the NEXT order is
          // right the first time rather than costing another refusal.
          //
          // Termination needs no counter: each pass strictly lowers the decimal
          // count and stops at zero, and a re-quantization that changes nothing
          // (or empties the order) falls through to normal error handling.
          // `count` is passed through unchanged, exactly as the tick-size branch
          // does, so the coin-M conversion and the write-ahead persist keep
          // their `count === 0` semantics.
          //
          // Guarded on the sent quantity still BEING the base quantity: the
          // coin-M, OKX-contract and Bybit market-buy paths above send a
          // converted number, and deriving a base-asset precision from one of
          // those would learn a fiction.
          //
          // Spec 438: Bitget states the scale it accepts (`size checkBDScale
          // … checkScale=N`), which is exact, so it is used as is. When
          // rounding down to it leaves nothing, the level is smaller than the
          // venue's smallest size: say so for the pair instead of the generic
          // "Invalid order argument".
          const venueQtyScale = venueQtyScaleFromRefusal(request.reason)
          if (
            (venueQtyScale !== null || isQtyDecimalsRefusal(request.reason)) &&
            requestData.quantity === parseFloat(order.origQty)
          ) {
            const accepted =
              venueQtyScale ?? deriveAcceptedDecimals(requestData.quantity)
            if (accepted !== null) {
              const learned = await QtyStepGuard.record(
                this.data.exchangeUUID,
                order.symbol,
                accepted,
              )
              const requantized = this.math.round(
                +order.origQty,
                learned ?? accepted,
                true,
              )
              if (requantized > 0 && requantized !== +order.origQty) {
                this.handleLog(
                  `Order ${order.clientOrderId} refused on quantity decimals. ${order.symbol} quantity precision learned as ${
                    learned ?? accepted
                  }, re-quantized ${order.origQty} -> ${requantized}, retry`,
                )
                order.origQty = `${requantized}`
                this.endMethod(_id)
                return this.sendOrderToExchange(order, returnError, count)
              }
              if (requantized <= 0) {
                belowVenueStepShortCircuit = true
                this.reportBelowVenueStep(
                  order,
                  decimalsToStep(learned ?? accepted),
                  request.reason,
                )
              }
            }
          }
          // The POSITION MODE twin of the two branches above: another cached
          // property of the account went stale, and the venue is the only one
          // who can say what it is now. `user.exchanges[].hedge` is written
          // when the connection is added and when the user flips the mode
          // through Gainium — never when they flip it at the exchange — so a
          // bot can hold the wrong mode for as long as the account lives, and
          // every order it builds is refused: OKX `Parameter posSide error`
          // (51000), Binance USD-M/COIN-M `-4061`. Both directions of the
          // disagreement produce it.
          //
          // Re-read the mode, store it so the next load and every other bot on
          // this connection start from the truth, and re-send this order under
          // it. Self-limiting with no counter, exactly like the tick-size
          // branch: the resubmission carries the mode we just read, so a second
          // refusal finds nothing left to change and falls through to normal
          // error handling.
          //
          // Refuses to act rather than guess when the bot's settings name no
          // single leg (a NEUTRAL grid): on a hedge account a wrong leg does
          // not fail, it opens a position on the other side.
          if (this.futures && isPositionSideRefusal(request.reason)) {
            const fresh = await this.readAccountHedge(
              this.hedge,
              HEDGE_REFUSAL_MAX_AGE_MS,
            )
            if (fresh.data !== this.hedge) {
              this.hedge = fresh.data
              const corrected = fresh.data
                ? hedgeLegForSettings(this.data.settings as any)
                : PositionSide.BOTH
              if (corrected && corrected !== order.positionSide) {
                this.handleLog(
                  `Order ${order.clientOrderId} refused on position side. Exchange reports ${
                    fresh.data ? 'hedge' : 'one-way'
                  } mode, re-sending as ${corrected}`,
                )
                order.positionSide = corrected
                this.endMethod(_id)
                return this.sendOrderToExchange(order, returnError, count)
              }
            }
          }
          if (
            (request.reason.toLowerCase().indexOf('duplicate') !== -1 ||
              request.reason
                .toLowerCase()
                .indexOf('Client order id is not valid'.toLowerCase()) !== -1 ||
              request.reason
                .toLowerCase()
                .indexOf('Client order ID already exists'.toLowerCase()) !==
                -1 ||
              request.reason
                .toLowerCase()
                .indexOf('Duplicate clientOrderId'.toLowerCase()) !== -1 ||
              request.reason
                .toLowerCase()
                .indexOf('clientOid parameter repeated'.toLowerCase()) !== -1 ||
              // Kraken Futures spells it with NO spaces, so it matches none of
              // the variants above — not even the bare 'duplicate' probe. It is
              // the same statement OKX makes with 'Client order ID already
              // exists': the venue HAS an order under this id. Falling through
              // sent it to the terminal write-off below, and `deleteOrder` also
              // calls `SharedStream.removeOrder`, after which `redisCb` routes
              // that id's execution reports to no bot at all. Observed on combo
              // bot 6a2afae030d450544636fb1d (krakenUsdm XRP-USD, 2026-08-21):
              // reduce-only SELL CMB-GR-JYf3r7e8vTnJz2fOkV3rUdzTM2XX was open on
              // the venue at 12:44:13.952Z, written off at 12:44:15.628Z, then
              // filled 34 @ 1.4219 at 13:49:09.540Z — a fill the deal never saw.
              request.reason
                .toLowerCase()
                .indexOf('clientOrderIdAlreadyExist'.toLowerCase()) !== -1) &&
            count == 0
          ) {
            this.handleLog(`Order ${order.clientOrderId} is duplicate`)
            const findInCurrent = this.getOrderFromMap(order.clientOrderId)
            if (findInCurrent && findInCurrent?.orderId !== '-1') {
              this.handleLog(
                `${order.clientOrderId} returned as duplicate, but was received through stream`,
              )
              this.endMethod(_id)
              return findInCurrent
            }
            // "Already exists" is the venue saying it HAS an order under this
            // id — typically our own, accepted on a submit whose answer was
            // lost and then re-sent. Writing it off and sending a `…2` copy
            // leaves the original live on the venue and unregistered from the
            // stream router, so its fill never reaches the deal. Ask first, the
            // same way the ambiguous-failure branch below does; only a definite
            // "no such order" falls through to the regenerated id. An invalid
            // id is a format refusal, not a statement that the order exists.
            if (
              this.orders &&
              request.reason
                .toLowerCase()
                .indexOf('Client order id is not valid'.toLowerCase()) === -1
            ) {
              const settled = await this._handleUnknownOrder(
                order.clientOrderId,
                order.symbol,
                true,
              )
              // On a definite "no such order" the ladder hands back the order
              // it just wrote off as CANCELED — that is not the venue having it.
              const kept =
                this.getOrderFromMap(order.clientOrderId) ??
                (settled && settled.status !== 'CANCELED' ? settled : undefined)
              if (kept) {
                this.handleLog(
                  `Order ${order.clientOrderId} returned as duplicate and ${this.data.exchange} has it — keeping it instead of re-sending`,
                )
                this.endMethod(_id)
                return kept
              }
            }
            this.deleteOrder(order.clientOrderId)
            this.updateOrderOnDb({ ...order, status: 'CANCELED' })
            // Swap the last character for one it is not: a fixed `2` re-sent
            // an id already ending in `2` (incl. one regenerated here before)
            // unchanged, and the venue refused that copy for good (spec 145).
            //
            // The sibling is derived from the refused id, so a second send of
            // that same id lands on the same sibling — and if this bot already
            // placed it, it is this order's replacement. Live or FILLED, it is
            // returned instead of sent: a venue that accepted it again would
            // fill the level twice. A sibling that is spent (cancelled) is
            // skipped for the next one, since the venue refuses that too.
            // Spec 161 §1.3.
            const refusedId = order.clientOrderId
            const siblings = siblingClientOrderIds(refusedId)
            let resendId = siblings[0]
            for (const candidate of siblings) {
              const held = await this.findOwnOrder(candidate)
              if (!held) {
                resendId = candidate
                break
              }
              if (!isSpentStatus(held.status)) {
                this.handleLog(
                  `Order ${refusedId} is duplicate and was already re-sent as ${candidate} (${held.status}) — not sending it again`,
                )
                this.reissuedClientOrderIds?.set(refusedId, candidate)
                this.endMethod(_id)
                return held
              }
            }
            this.reissuedClientOrderIds?.set(refusedId, resendId)
            order.clientOrderId = resendId
            // The sibling is a placement of its own (spec 169). The ladder above
            // flipped this object to the venue's CANCELED in place; carried into
            // the re-send, that reads as "written off while being placed" and
            // the fill is reported as one the deal does not hold. And the
            // re-send runs at `count === 1`, which skips the write-ahead insert
            // while `updateOrderOnDb` never upserts, so without this row the
            // sibling — FILLED or not — is never stored at all.
            order.status = 'NEW'
            const { _id: _refusedRowId, ...sibling } = order
            await this.saveOrderToDb(sibling)
            this.endMethod(_id)
            return this.sendOrderToExchange(order, returnError, 1)
          }
          if (
            (((order.exchange === ExchangeEnum.kucoin ||
              order.exchange === ExchangeEnum.coinbase) &&
              count < 5) ||
              (order.exchange === ExchangeEnum.bybit && count < 2)) &&
            // A refusal served from our own cooldown is not the venue's
            // transient balance lag this retry waits out; re-asking would only
            // replay the same cached answer. Nor is one from the give-up gate,
            // which quotes the venue's reason (spec 595).
            !notEnoughBalanceShortCircuit &&
            !heldFundsShortCircuit &&
            !givenUpShortCircuit &&
            request.reason.toLowerCase().indexOf('balance') !== -1 &&
            !order.clientOrderId.includes('D-SR')
          ) {
            const timeout = order.exchange === ExchangeEnum.kucoin ? 500 : 1000
            const refused = (this.venueBalanceRefusals ??= new Map())
            refused.set(order.clientOrderId, `${request.reason}`)
            if (refused.size > 1000) {
              const oldest = refused.keys().next().value
              if (oldest !== undefined) {
                refused.delete(oldest)
              }
            }
            this.handleLog(
              `${order.exchange} not enough balance, retry - ${
                count + 1
              } in ${timeout}ms, ${order.clientOrderId}`,
            )
            await sleep(timeout)
            this.endMethod(_id)
            return this.sendOrderToExchange(order, returnError, count + 1)
          }
          if (
            (order.exchange === ExchangeEnum.coinbase &&
              request.reason
                .toLocaleLowerCase()
                .indexOf('order not found after execution')) ||
            (order.exchange === ExchangeEnum.kucoin &&
              request.reason
                .toLocaleLowerCase()
                .indexOf('order does not exist. | 400100'))
          ) {
            const get = this.getOrderFromMap(order.clientOrderId)
            const findInCurrent = get && get.orderId !== '-1' ? get : undefined
            if (findInCurrent) {
              this.handleLog(
                `${order.clientOrderId} returned as not found, but was received through stream`,
              )
              this.endMethod(_id)
              return findInCurrent
            }
          }
          // A venue REFUSAL is an answer: the order does not exist. A transport
          // failure is not an answer at all — the request may have been signed,
          // sent, accepted and matched, and only the response lost. Writing the
          // order off on the second case is what turns "we do not know" into an
          // orphan, and the write-off is not recoverable: `deleteOrder` also
          // calls `SharedStream.removeOrder`, and `SharedStream.redisCb` routes
          // an execution report ONLY via `ordersToBotMap`. From that moment the
          // venue's fills for this id are dropped at the router and reach no bot
          // at all, so the position moves on the venue and never in the deal.
          // Observed on a live Hyperliquid combo bot: two such orders (a 9.95
          // BUY and a 1.99 reduce-only SELL) filled hours later, and the deal's
          // tracked base ended 9.40 HYPE short of the venue's — a drift that
          // only grows, because the take-profit ladder is then sized off the
          // wrong position.
          //
          // So ask before writing off. `_handleUnknownOrder` is exactly that
          // question and is already hardened for it: it resolves by client order
          // id, adopts what the venue has, is single-flighted per id, and its
          // own `orderId === '-1'` short-circuit turns a definitive "no such
          // order" into one round trip rather than five.
          //
          // The local short-circuits are exempt — those rejections were served
          // by this process, the venue never saw the order, and there is nothing
          // to ask about.
          //
          // Before asking, honour the answer we may already hold. An order we
          // are still tracking whose `orderId` is no longer the `-1` placeholder
          // got that id from ONE place: the venue, either in a placement
          // response or on the user stream. That is a stronger statement than
          // any classification of the failure text, so it is checked first and
          // without consulting `isAmbiguousOrderFailure` at all. The same
          // predicate the duplicate and "not found after execution" branches
          // above already use.
          //
          // This is the half of forum #5097 no error-string change can cover:
          // on 2026-08-26 our own HL user stream reported the order `open` at
          // 05:41:09.994 — 10.7s BEFORE the `unknownOid` placement result
          // arrived at 05:41:20.743 — and we deleted it anyway.
          const streamAcked = this.getOrderFromMap(order.clientOrderId)
          if (
            this.orders &&
            this.orders.size > 0 &&
            streamAcked &&
            streamAcked.orderId !== noExchangeOrderId
          ) {
            this.handleWarn(
              `Order ${order.clientOrderId} failed with "${request.reason}", but ${this.data.exchange} has already given it order id ${streamAcked.orderId} — keeping it instead of writing it off`,
            )
            this.endMethod(_id)
            return streamAcked
          }
          if (
            this.orders &&
            this.orders.size > 0 &&
            !notEnoughBalanceShortCircuit &&
            !complianceShortCircuit &&
            !authShortCircuit &&
            !riskTierShortCircuit &&
            !gridReduceOnlyShortCircuit &&
            !outOfBandShortCircuit &&
            (isAmbiguousOrderFailure(request.reason) ||
              isPlacementReadBackMiss(request.reason))
          ) {
            this.handleWarn(
              `Ambiguous outcome for order ${order.clientOrderId} (${request.reason}) — asking ${this.data.exchange} whether it has it before writing it off`,
            )
            const settled = await this._handleUnknownOrder(
              order.clientOrderId,
              order.symbol,
              true,
            )
            // Held after the ladder means the venue answered that it HAS the
            // order, or never gave a definitive negative about an order it was
            // handed seconds ago; either way the ladder left the local record
            // alone. Anything else means the venue gave a definitive negative
            // and the ladder recorded CANCELED itself.
            const stillHeld = this.getOrderFromMap(order.clientOrderId)
            if (settled || stillHeld) {
              const kept = settled ?? stillHeld
              // Only the venue gives an order an exchange id. Spec 319.
              if (kept && kept.orderId !== noExchangeOrderId) {
                this.handleLog(
                  `Order ${order.clientOrderId} DID reach ${this.data.exchange} despite the failed response — keeping it instead of cancelling it`,
                )
              } else if (stillHeld) {
                this.handleWarn(
                  `Order ${order.clientOrderId} is held unconfirmed: ${this.data.exchange} could not describe it yet — re-checking in ${Math.round(unconfirmedPlacementRecheckMs / 1000)}s`,
                )
                this.scheduleUnconfirmedPlacementRecheck(
                  order.clientOrderId,
                  order.symbol,
                )
              } else {
                this.handleLog(
                  `Order ${order.clientOrderId} is not on ${this.data.exchange} — written off as ${kept?.status}`,
                )
              }
              this.endMethod(_id)
              return kept
            }
          }
          // Spec 206. `stop()` replaces `this.orders` with an empty map, and a
          // refusal answered after that used to skip the DB write-off below as
          // well, stranding the write-ahead row at `NEW`/`'-1'`. The row is
          // retired whenever the refusal is definitive. An ambiguous failure
          // on a cleared map is still left alone: the venue could not be asked
          // above, and it may hold the order.
          const tracked = this.orders && this.orders.size > 0
          // The venue refused this very id for balance a moment ago and the
          // in-call retry was answered by the cooldown that refusal armed, or
          // by the give-up gate: the venue's refusal is the answer, so it is
          // written off and counted on the give-up clock like any other.
          const venueBalanceReason =
            notEnoughBalanceShortCircuit || givenUpShortCircuit
              ? this.venueBalanceRefusals?.get(order.clientOrderId)
              : undefined
          this.venueBalanceRefusals?.delete(order.clientOrderId)
          if (venueBalanceReason) {
            request = { ...request, reason: venueBalanceReason }
            givenUpShortCircuit = false
          }
          const servedLocally =
            (notEnoughBalanceShortCircuit && !venueBalanceReason) ||
            heldFundsShortCircuit ||
            outOfBandShortCircuit ||
            complianceShortCircuit ||
            authShortCircuit ||
            riskTierShortCircuit ||
            gridReduceOnlyShortCircuit ||
            marketClosedShortCircuit ||
            givenUpShortCircuit
          if (
            tracked ||
            servedLocally ||
            !(
              isAmbiguousOrderFailure(request.reason) ||
              isPlacementReadBackMiss(request.reason)
            )
          ) {
            if (tracked) {
              this.deleteOrder(order.clientOrderId)
            }
            // Only persist a CANCELED record for an order that actually
            // reached the venue. When a local guard served the rejection the
            // order never existed anywhere but in this process, so there is
            // nothing to write off — but there IS something to take back.
            //
            // `sendOrderToExchange` persists the order at `count === 0` (:6870)
            // BEFORE any of these guards is consulted, as a write-ahead record
            // so a crash mid-placement still leaves a trace of an order the
            // venue might be holding. That write is what CREATES the row; the
            // `updateOrderOnDb` below only ever RETIRED it. Merely skipping the
            // retire (commit 3f7ae42, which read the upsert as the creator)
            // therefore removed no rows at all — it stranded them at the
            // `status: 'NEW'`, `orderId: '-1'` shape `saveOrderToDb` left, which
            // the dashboard renders as an open order and `loadOrders` (:4022,
            // `status: { $nin: ['CANCELED', 'EXPIRED'] }`) reloads into the bot
            // on every restart. Prod went from 0 such rows/day before the
            // 2026-08-06T07:37Z rollout to ~130k/day after it, 3.97M live
            // against 32k genuinely open orders (bug #673).
            //
            // So DELETE the write-ahead row instead. That honours what 3f7ae42
            // was actually after — no row for an order that never was — while
            // leaving nothing behind for the UI or the reload to trip over.
            //
            // Scoped to the untouched placeholder shape on purpose: if the user
            // stream or a reconcile has given this row a real exchange id or a
            // terminal status in the meantime, the order DID reach the venue and
            // the filter matches nothing, so the record survives.
            if (!servedLocally) {
              // The venue saw this id and refused it; it must not be re-sent
              // under the same id, which would land on this CANCELED row and
              // leave the accepted order untracked. Spec 221.
              this.noteWrittenOffClientOrderId(order.clientOrderId)
              const refusalSubType = this.getErrorSubType(
                `${request.reason ?? ''}`,
              )
              // Record WHY, so a written-off DCA order the platform should
              // have retried can be told apart from one the user's balance or
              // keys refused (sentinel `deals.dca-order-written-off`).
              this.updateOrderOnDb({
                ...order,
                status: 'CANCELED',
                refusal: {
                  reason: `${request.reason ?? ''}`.slice(0, 300),
                  subType: refusalSubType,
                  at: Date.now(),
                },
              })
              // Spec 434: one more refusal on this order's give-up clock. A
              // level held past the ladder waits on the price: not counted.
              if (heldPastLadderAt === undefined) {
                refusalGaveUp = await this.noteRefusalForGiveUp(
                  order,
                  `${request.reason ?? ''}`,
                  refusalSubType,
                )
              }
              // The market for the pair is closed: written off under this
              // id, but kept by level and placed again later. Spec 248.
              if (refusalGaveUp) {
                // Given up: not held for any retry.
              } else if (refusalSubType === marketClosed) {
                refusalHeldForRetry = this.noteMarketClosedRefusal(
                  order,
                  `${request.reason ?? ''}`,
                )
              } else if (isVenuePostOnlyRefusal(request.reason)) {
                // The venue takes post-only orders only for a while: not
                // about this order, so it is held and sent again. Spec 407.
                refusalHeldForRetry = this.notePostOnlyRefusal(order)
              } else if (
                order.typeOrder === TypeOrderEnum.dealGrid &&
                order.reduceOnly &&
                isReduceOnlyRoomRefusal(request.reason) &&
                !isPositionAlreadyClosedReason(`${request.reason ?? ''}`)
              ) {
                // Other reduce-only orders on the position use its room: not
                // flat, so the grid level is held and sent again. Spec 450.
                refusalHeldForRetry = this.noteReduceOnlyRoomRefusal(order)
              } else if (
                refusalSubType === orderPrice ||
                isPriceBandRefusal(request.reason, false)
              ) {
                // Too far ahead of the price: kept and placed once a tick
                // brings it within range. Spec 250. Binance's band refusal
                // classifies as `Order params`; matched by its filter name.
                this.noteOutOfBandRefusal(
                  order,
                  `${request.reason ?? ''}`,
                ).catch(() => undefined)
              }
            } else {
              await this.deleteOrderFromDb(order.clientOrderId)
              if (givenUpShortCircuit && givenUpSpell) {
                await this.healGivenUpBalanceLevel(order, givenUpSpell)
              }
              // Spec 434 amendment (2026-12-21). The balance cooldown answers
              // only orders at least as big as one the venue refused on the
              // same pair and side this window, so its answer stands for the
              // venue's: counted on the give-up clock. Without it only the
              // one level that probed the venue in a window aged, and a grid
              // short of its coin gave its held levels up one a day, each
              // with its own notice, for weeks. Only the levels the engine
              // holds for a balance retry (DCA orders, combo grid levels);
              // closes have one identity per deal and count on their probes.
              if (
                notEnoughBalanceShortCircuit &&
                isBalanceRetriedOrder(order) &&
                !isClosingOrder(order) &&
                this.isErrorNotEnoughBalance(`${request.reason ?? ''}`)
              ) {
                refusalGaveUp = await this.noteRefusalForGiveUp(
                  order,
                  `${request.reason ?? ''}`,
                  this.getErrorSubType(`${request.reason ?? ''}`),
                  true,
                )
              }
            }
            // A DCA order refused for insufficient balance, by the venue or
            // by the local cooldown standing in for it: kept by level and
            // placed again on a back-off, until the venue takes it or 24 h
            // have passed. Spec 271.
            if (
              !refusalGaveUp &&
              (!servedLocally ||
                notEnoughBalanceShortCircuit ||
                heldFundsShortCircuit) &&
              this.isErrorNotEnoughBalance(`${request.reason ?? ''}`)
            ) {
              await this.resumeBalanceRefusalSpell(order)
              this.noteBalanceRefusal(order)
              await this.persistBalanceRefusalSpell(order)
              await this.holdCreditsGridLevel(order)
            }
          }
          // Every other venue refusal lands here — min-notional, price band,
          // margin, permissions, a compliance block, an exhausted balance. Any
          // of them can leave a created deal with no opening order, which is
          // the same dead end for the user whatever the venue called it, so the
          // reason goes on the deal here rather than per-rejection-type above.
          await this.markDealStartBlocked(order, request.reason)
          if (returnError) {
            this.endMethod(_id)
            // A level held past the ladder is waiting, not refused (spec 294).
            return heldPastLadderAt !== undefined
              ? heldPastLadderReason(
                  order.side,
                  Number(order.origPrice) || Number(order.price),
                  heldPastLadderAt,
                )
              : request.reason
          }
          // A reduce-only grid level refused because the position is flat
          // has nothing to reduce yet: the level is held and re-probed by the
          // cooldown above, so it is a warning, not a bot error. The opposite
          // side keeps trading and rebuilds the position.
          const heldGridLevel =
            !!gridReduceOnlyLevel &&
            isPositionAlreadyClosedReason(`${request.reason ?? ''}`)
          if (heldGridLevel) {
            this.handleLog(
              `Reduce-only grid level ${order.side} ${order.price} refused on a flat position, hold the level until the position covers it`,
            )
            // Spec 436: unless the grid still stores a position the venue no
            // longer holds. Not awaited: it is a venue read, off this path.
            this.onGridLevelHeldOnFlatPosition(order).catch((e) =>
              this.handleWarn(
                `Grid position check after a held level failed: ${
                  (e as Error)?.message ?? e
                }`,
              ),
            )
          }
          const setError = this.needToSendOrder(order) && !heldGridLevel
          // Spec 313: a reduce-only close refused because the position is
          // already flat is the close finishing, not an error.
          const flatCloseShortCircuit = await this.closeRefusedOnFlatPosition(
            order,
            `${request.reason ?? ''}`,
          )
          // A rejection this process served from its own cooldown is not news:
          // the venue never saw the order. Reporting it per order is what made
          // the symptom a LOG storm as well as a venue storm — `processError`
          // emits the `Error | Bot … Reason …` line on every call under
          // LOG_LEVEL=debug (prod), so a grid restore wrote one per order (110
          // in 44s on 2026-08-10). The re-probe that opens each window still
          // reports here normally, so the user keeps getting a refreshed,
          // actionable "API keys error" — at the backoff rate (5min → 1h)
          // instead of once per order. Same call the #362 fix made for the
          // per-tick path.
          if (
            !authShortCircuit &&
            !riskTierShortCircuit &&
            !gridReduceOnlyShortCircuit &&
            !outOfBandShortCircuit &&
            !marketClosedShortCircuit &&
            !flatCloseShortCircuit &&
            !givenUpShortCircuit &&
            !belowVenueStepShortCircuit &&
            heldPastLadderAt === undefined
          ) {
            this.handleOrderErrors(
              request.reason,
              order,
              'limitOrders()',
              `Send new order request ${order.clientOrderId}, qty ${order.origQty}, price ${order.price}, side ${order.side}`,
              setError,
              setError,
              !refusalHeldForRetry,
            )
          }
        }
        if (request.status === StatusEnum.ok) {
          if (refusalSpellSeen) {
            RefusalGiveUp.clear(this.botId, order).catch(() => undefined)
          }
          this.priceBandRepriced?.delete(order.clientOrderId)
          this.clearGridOrderStuck(order)
          this.markDealOrderBlocked(order, null).catch(() => undefined)
          this.dropHeldTakeProfits(order)
          processedOrder = request.data
          // The answer is about the order this request named, whatever client
          // id it echoes. Kraken spot's placement read-back can fall back to a
          // lookup by txid and echo the txid as `clientOrderId`; the spread
          // below then filed the order under the txid, left the `'-1'` copy
          // under its real id, and the row write matched nothing. Spec 184 §4.1.
          if (
            processedOrder &&
            processedOrder.clientOrderId !== order.clientOrderId
          ) {
            if (processedOrder.clientOrderId) {
              this.handleWarn(
                `Order ${order.clientOrderId} was accepted by ${this.data.exchange} as ${processedOrder.orderId}, but the answer names client order id ${processedOrder.clientOrderId} — keeping ${order.clientOrderId}`,
              )
            }
            processedOrder = {
              ...processedOrder,
              clientOrderId: order.clientOrderId,
            }
          }
          // The venue took the opening order, so whatever was blocking it is
          // over. Cleared on ACCEPTANCE, not on fill: a resting limit base
          // order leaves the deal in `start` legitimately, and describing that
          // as blocked would be worse than saying nothing.
          await this.markDealStartBlocked(order, null)
          if (
            this.data.notEnoughBalance?.thresholdPassed &&
            (this.data.notEnoughBalance.orders?.[notEnoughBalanceId] ?? 0) > 0
          ) {
            // Clearing the guard needs a success that actually proves the
            // constraint is gone — one at least as big as the LARGEST order the
            // venue has refused on this key. A combo bot fills a small grid
            // order every few minutes on the same (symbol, side) as the DCA
            // order Kraken keeps refusing; letting those wipe the counter and
            // the cooldown is what kept the guard disarmed for 12h at a time
            // while the venue was refused ~11 times an hour.
            const accepted = this.requiredForOrder(order)
            if (this.clearsRefusedConstraint(notEnoughBalanceId, accepted)) {
              this.updateNotEnoughBalanceErrors(order, 0, true)
            } else {
              this.handleDebug(
                `${this.notEnoughBalanceLogPrefix} Order id ${notEnoughBalanceId} ${order.clientOrderId} accepted at ${accepted}, below the largest refused size ${this.data.notEnoughBalance.refusedRequiredMax?.[notEnoughBalanceId]}. Keeping the not enough balance guard armed`,
              )
            }
          }
        }
      }
      if (processedOrder) {
        const find = this.getOrderFromMap(processedOrder?.clientOrderId)
        const ord = find || order

        if (this.kucoinFullFutures) {
          const cummulativeQuoteQty = `${
            +processedOrder.executedQty * +processedOrder.price
          }`
          if (!isNaN(+cummulativeQuoteQty) && isFinite(+cummulativeQuoteQty)) {
            processedOrder.cummulativeQuoteQty = cummulativeQuoteQty
          }
        }
        if (this.kucoinFutures) {
          processedOrder.executedQty =
            await this.convertOrderExecutedQty(processedOrder)
        }
        // How it traded decides the price; the type we sent is what we store.
        // Spec 243.
        const placed = placedOrderRecord(
          processedOrder,
          { type: requestData.type, origPrice: order.origPrice },
          (value) => this.math.round(value, ed?.priceAssetPrecision),
        )
        let price =
          placed.pricedFromFills === false
            ? ord.price
            : processedOrder.cummulativeQuoteQty &&
                processedOrder.cummulativeQuoteQty !== '0' &&
                processedOrder.executedQty &&
                processedOrder.executedQty !== '0'
              ? `${
                  (processedOrder.cummulativeQuoteQty
                    ? parseFloat(processedOrder.cummulativeQuoteQty)
                    : +processedOrder.price * +processedOrder.executedQty) /
                  parseFloat(processedOrder.executedQty)
                }`
              : processedOrder.avgPrice && processedOrder.avgPrice !== '0'
                ? processedOrder.avgPrice
                : processedOrder.fills && processedOrder.fills.length > 0
                  ? `${
                      processedOrder.fills.reduce(
                        (acc, f) =>
                          acc + parseFloat(f.price) * parseFloat(f.qty),
                        0,
                      ) /
                      processedOrder.fills.reduce(
                        (acc, f) => acc + parseFloat(f.qty),
                        0,
                      )
                    }`
                  : (processedOrder.price ?? ord.price)
        // `ord.price` is the price we ASKED for, and for a MARKET order
        // `getBaseOrder` deliberately shifts it by the slippage allowance
        // (0.5% against the side, so ABOVE the market for a SHORT). Nothing
        // ever trades there — it is a sizing/request figure, not a fill.
        // Binance USDⓈ-M can answer a new-order request with a FILLED order
        // that carries no execution data at all: the connector stringifies the
        // absent `avgPrice`/`cumQuote` into the literal `"undefined"`, which
        // passes the `!== '0'` guard above and only then parses to NaN, so the
        // ladder lands on the fallback and books the padded price as the entry.
        // Everything downstream is then built on a price that never existed —
        // the deal's `initialPrice`/`avgPrice`, its DCA-order ladder, its TP
        // price, the "deal started" alert and the reported P/L. Bug #426: SHORT
        // deals were booked 0.5% above the market, the TP landed AT the market,
        // filled instantly, and the deal was reported closed in profit while it
        // had actually lost the fees. Ask the venue for the fill it will not
        // volunteer before inventing one.
        if (
          (isNaN(parseFloat(price)) || price === '0') &&
          placed.pricedFromFills &&
          +processedOrder.executedQty > 0
        ) {
          const fetched = await this.getOrder(
            order.clientOrderId,
            order.symbol,
            false,
          )
          if (fetched?.status === StatusEnum.ok && fetched.data) {
            const merged = await this.mergeCommonOrderWithOrder(
              fetched.data,
              ord,
            )
            const mergedPrice = parseFloat(merged.price)
            if (
              !isNaN(mergedPrice) &&
              isFinite(mergedPrice) &&
              mergedPrice > 0
            ) {
              price = merged.price
            }
          }
        }
        if (isNaN(parseFloat(price)) || price === '0') {
          price = ord.price
        }
        let forceUpdate = false
        if (
          !skipBr &&
          !(this.kucoinFutures || this.okx || (this.coinm && !this.isBitget)) &&
          requestData.type === 'MARKET' &&
          (([ExchangeEnum.bybit].includes(this.data.exchange) &&
            ['CANCELED'].includes(processedOrder.status) &&
            +processedOrder.price * +processedOrder.executedQty > 0) ||
            // Kraken's `mkr` order is IOC with a 1% price-protection band: a
            // close that can't fill within it comes back FILLED for whatever
            // the band allowed rather than PARTIALLY_FILLED, with the venue
            // cancelling the rest itself. Route it through the same recovery
            // as bybit's CANCELED-with-partial-fill shape above, so this
            // synchronous response path gives `buyRemainder` the same chance
            // the WS-driven order-status consumer already has unconditionally
            // (spec 002 — without this, the two paths race with neither one
            // attempting recovery).
            isKrakenUsdmUnderfilledReduceOnlyClose(this.data.exchange, {
              reduceOnly: order.reduceOnly,
              type: requestData.type,
              status: processedOrder.status,
              executedQty: processedOrder.executedQty,
              origQty: order.origQty,
            }))
        ) {
          const origExecutedQty = +processedOrder.executedQty
          processedOrder = await this.fillPartiallyFilledOrder({
            ...processedOrder,
            exchange: order.exchange,
            exchangeUUID: order.exchangeUUID,
            typeOrder: order.typeOrder,
            botId: order.botId,
            userId: order.userId,
            baseAsset: order.baseAsset,
            quoteAsset: order.quoteAsset,
            origPrice: order.origPrice,
            dealId: order.dealId,
            minigridBudget: order.minigridBudget,
            tpSlTarget: order.tpSlTarget,
            dcaLevel: order.dcaLevel,
            minigridId: order.minigridId,
            addFundsId: order.addFundsId,
            positionEntry: order.positionEntry,
            liquidation: order.liquidation,
            sl: order.sl,
          })
          const newExecutedQty = +processedOrder.executedQty
          forceUpdate = origExecutedQty < newExecutedQty
        }
        const orderToPush: Order = {
          ...ord,
          ...processedOrder,
          status:
            ord.status !== 'NEW'
              ? ord.status === 'FILLED' || processedOrder.status === 'FILLED'
                ? 'FILLED'
                : ord.status
              : processedOrder.status,
          updateTime: Math.max(
            ord.updateTime,
            processedOrder.updateTime ||
              processedOrder.transactTime ||
              new Date().getTime(),
          ),
          transactTime: processedOrder.transactTime || ord.transactTime,
          type: placed.type,
          ...(placed.filledOnArrival && { filledOnArrival: true }),
          price,
          origQty: order.origQty,
        }
        if (
          [ExchangeEnum.bybit].includes(order.exchange) &&
          order.type === 'MARKET' &&
          ((+order.executedQty !== 0 && order.status === 'CANCELED') ||
            (!this.coinm &&
              order.status === 'PARTIALLY_FILLED' &&
              Math.abs(
                +order.price * +order.executedQty -
                  +order.origPrice * +order.origQty,
              ) < (ed?.quoteAsset.minAmount ?? 0)))
        ) {
          order.status = 'FILLED'
        }
        if (!this.kucoinFutures) {
          orderToPush.executedQty =
            await this.convertOrderExecutedQty(orderToPush)
          // Only the venue's own figure is in contracts; a quote the payload
          // did not state is the row we already hold, in base (spec 102 §4.4).
          if (processedOrder.cummulativeQuoteQty) {
            orderToPush.cummulativeQuoteQty = await this.convertOrderQuoteQty(
              orderToPush.symbol,
              processedOrder.cummulativeQuoteQty,
            )
          }
        }
        // The status above already keeps a fill the user stream delivered
        // before this answer; the quantities have to as well. A limit entry
        // that traded part of itself the moment it reached the book is
        // answered with that part, and if the stream's later reports beat the
        // answer here, spreading it over `ord` booked the part-fill as the
        // whole FILLED order. Spec 193.
        const keptExecution = heldExecutionAheadOfAnswer(ord, orderToPush)
        if (keptExecution) {
          this.handleLog(
            `Order ${order.clientOrderId} placement answer states ${orderToPush.executedQty} executed (${processedOrder.status}), behind the ${ord.executedQty} (${ord.status}) the user stream already delivered. Keeping the stream's figures`,
          )
          Object.assign(orderToPush, keptExecution)
        }
        // The answer's fee is the sum of its fills, and the user stream reports
        // the same trades again one by one. On a venue whose fills carry the
        // stream's trade ids, settle the fee here so each trade counts once
        // whichever arrived first: the mark moves up to the answer's highest
        // fill, and the stream's reports of those trades then add nothing.
        // Fills without real trade ids keep the merge above unchanged.
        const answerFee = feeAfterAnswerFills(
          order.exchange,
          ord,
          processedOrder,
        )
        if (answerFee) {
          Object.assign(orderToPush, answerFee)
        }
        // A market order answered PARTIALLY_FILLED for its whole size has
        // filled, and the venue owes no further report for it — a Combo entry
        // saved this way waited in `start` for hours on a silent user stream.
        // Spec 235 §4.1.
        if (!this.coinm && isFullyExecutedMarketPartial(orderToPush)) {
          this.handleLog(
            `Order ${order.clientOrderId} placement answer is PARTIALLY_FILLED with ${orderToPush.executedQty} of ${orderToPush.origQty} executed. Saving it as FILLED`,
          )
          orderToPush.status = 'FILLED'
        }
        // Retired as CANCELED while it still had no exchange id, so no cancel
        // ever reached the venue — yet the venue just accepted it. Spec 155 §4.4.
        if (
          ord.status === 'CANCELED' &&
          `${ord.orderId}` === noExchangeOrderId &&
          `${processedOrder.orderId ?? noExchangeOrderId}` !== noExchangeOrderId
        ) {
          await this.cancelOrphanedPlacement(orderToPush, processedOrder)
        }
        this.setOrder(orderToPush)
        this.handleLog(`Save order ${order.clientOrderId}`)
        this.botEventDb.createData({
          userId: this.userId,
          botId: this.botId,
          event: 'Order',
          botType: this.botType,
          description: orderCreatedEventDescription({
            clientOrderId: orderToPush.clientOrderId,
            symbol: requestData.symbol,
            side: requestData.side,
            origQty: orderToPush.origQty,
            price: requestData.price,
            type: requestData.type,
            futures: this.futures
              ? {
                  reduceOnly: requestData.reduceOnly,
                  positionSide: requestData.positionSide,
                }
              : undefined,
            sl: closingOrderSl(orderToPush),
          }),
          paperContext: !!this.data?.paperContext,
          deal: orderToPush.dealId,
          symbol: orderToPush.symbol,
        })
        this.emit('bot update', orderToPush)

        this.updateOrderOnDb(orderToPush, force || forceUpdate)
        this.endMethod(_id)
        return orderToPush
      }
      this.endMethod(_id)
    } else {
      // Spec `442` §4.4: returns nothing before the order is written or sent.
      this.handleLog(
        `Order ${order.clientOrderId} ${order.symbol} not sent: ${
          !fee
            ? 'no user fee'
            : this.data
              ? 'no exchange connection'
              : 'no bot data'
        }`,
      )
    }
  }

  /**
   * Cancel grid on exchange
   */

  /**
   * The resting order a grid level refers to, or undefined.
   *
   * Extracted from {@link MainBot#cancelGridOnExchange} so that a caller
   * priming a bulk cancel asks for exactly the orders that method will later
   * look up. Same reason {@link MainBot#venueOrderId} exists: a prefetch keyed
   * on a second, independently written copy of the same resolution silently
   * stops hitting the moment the two drift apart, and nothing fails — it just
   * quietly costs what it was meant to save.
   */
  protected findOrderForGrid(order: Grid, cancelPartiallyFilled = false) {
    return this.getOrdersByStatusAndDealId({
      status: cancelPartiallyFilled ? ['NEW', 'PARTIALLY_FILLED'] : 'NEW',
      dealId: order.dealId,
    })?.find(
      (orderT) =>
        // A Combo add / reduce funds order is never a grid level: a level
        // priced and sized like it must not cancel it (main-app spec 047).
        (this.botType !== BotType.combo || !isComboFundsOrderRow(orderT)) &&
        parseFloat(orderT.price) === order.price &&
        (parseFloat(orderT.origQty) === order.qty ||
          (orderT.tpSlTarget &&
            order.tpSlTarget &&
            orderT.tpSlTarget === order.tpSlTarget)) &&
        orderT.side === order.side,
    )
  }

  /**
   * @param promotePartialToFilled handed straight to `cancelOrderOnExchange` —
   * pass `false` when this cancel re-sizes a take-profit (see there).
   */
  async cancelGridOnExchange(
    order: Grid,
    cancelPartiallyFilled = false,
    removeFromLocal = true,
    promotePartialToFilled = true,
  ) {
    const find = this.findOrderForGrid(order, cancelPartiallyFilled)
    if (find) {
      const result = await this.cancelOrderOnExchange(
        find,
        true,
        removeFromLocal,
        promotePartialToFilled,
      )
      return result
    }
  }

  async setFilledInsteadOfCanceled(_order: Order): Promise<boolean> {
    return true
  }

  /**
   * Back-off before each re-send of a teardown cancel the venue refused for
   * rate (spec `134`). Jittered so the bots of one mass deletion, all refused
   * in the same second, do not come back in the same second either.
   */
  protected teardownCancelRetryDelays(): number[] {
    return [5_000, 15_000, 45_000].map((d) =>
      Math.round(d * (1 + Math.random() * 0.5)),
    )
  }

  protected sleepBeforeCancelRetry(ms: number) {
    return sleep(ms)
  }

  /**
   * Whether a deferred cancel re-send (spec `178`) may still go to the venue
   * for this order. The base bot has no deals to judge by, so never; the DCA /
   * Combo helper answers "its deal is no longer open".
   */
  protected cancelRetryWanted(_order: Order): boolean {
    return false
  }

  /**
   * Whether this cancel is the last one anything will send for the order: the
   * bot is stopping, or the order's deal has already closed. A refusal of such
   * a cancel is re-sent once and then looked up rather than only reported.
   * Spec `180`.
   */
  protected cancelIsTeardown(order: Order): boolean {
    return this.blockPriceCheck || this.cancelRetryWanted(order)
  }

  /**
   * A cancel the venue refused reached the generic "report it" branch of
   * {@link MainBot#cancelOrderOnExchange}. The base bot does nothing more; the
   * grid helper uses it to stop a close sweep on a key that may not cancel.
   * Spec `232`.
   */
  protected noteCancelRefused(_order: Order, _reason: string): void {
    return
  }

  /**
   * Whether a cancel the venue accepted but still answers as NEW keeps the
   * order tracked, so the venue's own report can finish it. The base bot says
   * no (unchanged behaviour); the grid helper says yes during a cancel sweep.
   * Spec `231`.
   */
  protected keepsUnconfirmedCancelTracked(_order: Order): boolean {
    return false
  }

  /** Back-off before the single re-send of a refused teardown cancel. Spec `180`. */
  protected refusedCancelRetryDelay(): number {
    return Math.round(2_000 * (1 + Math.random() * 0.5))
  }

  /** Back-off before each repeat lookup of a gone order. Spec 526 §1.2. */
  protected goneOrderLookupDelays(): number[] {
    return [1_000, 3_000, 6_000].map((d) =>
      Math.round(d * (1 + Math.random() * 0.25)),
    )
  }

  /** This order as the bot holds it now, if it still reads as live. */
  private async findRestingOrder(order: Order): Promise<Order | null> {
    const current = await this.findOwnOrder(order.clientOrderId)
    return current && ['NEW', 'PARTIALLY_FILLED'].includes(current.status)
      ? current
      : null
  }

  /**
   * The venue refused a cancel because the order is gone, and the order's deal
   * is no longer open. A lookup right after a fill can still describe the order
   * as resting, so ask again over a few seconds. Awaited, not deferred: a stop
   * drops the order map and the user stream as soon as its deals are closed,
   * and nothing could settle the fill after that. Spec 526 §1.2.
   */
  private async settleGoneOrder(
    order: Order,
    reason: string,
    args: [boolean, boolean, boolean],
  ): Promise<null | Order> {
    const startedAt = Date.now()
    let real = await this._handleUnknownOrder(order.clientOrderId, order.symbol)
    let resting = real ? null : await this.findRestingOrder(order)
    for (const delay of this.goneOrderLookupDelays()) {
      // A lookup that kept failing has already waited this long by itself.
      if (!resting || Date.now() - startedAt > GONE_ORDER_WAIT_MS) {
        break
      }
      this.handleLog(
        `Order ${order.clientOrderId} is gone from the exchange but still reported ${resting.status}. Ask again in ${delay}ms`,
      )
      await this.sleepBeforeCancelRetry(delay)
      // The user stream may have settled it meanwhile.
      if (!(await this.findRestingOrder(order))) {
        return null
      }
      real = await this._handleUnknownOrder(order.clientOrderId, order.symbol)
      resting = real ? null : await this.findRestingOrder(order)
    }
    if (resting) {
      this.queueCancelRetry(resting, reason, args)
    }
    return real
  }

  /**
   * A deferred cancel re-send found the order filled. The base bot has no
   * deal to settle it against; the DCA / Combo helper sells it like any other
   * late fill. Spec `180`.
   */
  protected async settleLateCancelFill(_order: Order): Promise<void> {
    return
  }

  protected cancelRetryJitter() {
    return 1 + Math.random() * 0.25
  }

  protected scheduleCancelRetry(fn: () => Promise<unknown>, ms: number) {
    const timer = setTimeout(() => {
      fn().catch((e) =>
        this.handleDebug(`Deferred cancel re-send failed: ${e?.message ?? e}`),
      )
    }, ms)
    timer.unref?.()
  }

  /**
   * One pending deferred re-send per order, and how many it has had.
   * Lazily created so prototype-driven harnesses need not seed it.
   */
  private cancelRetries?: Map<string, { attempt: number; pending: boolean }>

  /**
   * A cancel the venue refused as TRANSIENT — a rate limit, or a lockout of
   * the key (`EGeneral:Temporary lockout`, also what the balancer answers while
   * it holds a Kraken key off) — is asked again later instead of being
   * forgotten. Deferred, never awaited: a lockout hold runs for minutes and the
   * caller is usually a deal close, which must not wait on it. The re-send
   * waits out the hold the refusal states, at least the back-off step.
   *
   * Without this a deal that closed during a lockout left its DCA orders
   * live on the venue with nothing managing them. Spec `178`.
   */
  private queueCancelRetry(
    order: Order,
    reason: string,
    args: [boolean, boolean, boolean],
  ) {
    this.cancelRetries ??= new Map()
    const id = order.clientOrderId
    const state = this.cancelRetries.get(id) ?? { attempt: 0, pending: false }
    if (state.pending) {
      return
    }
    if (state.attempt >= CANCEL_RETRY_DELAYS_MS.length) {
      this.cancelRetries.delete(id)
      this.handleLog(
        `Send cancel request ${id}: still refused after ${state.attempt} deferred re-sends, giving up`,
      )
      return
    }
    const ms = Math.round(
      Math.max(
        statedHoldMs(reason) + 1_000,
        CANCEL_RETRY_DELAYS_MS[state.attempt],
      ) * this.cancelRetryJitter(),
    )
    state.attempt++
    state.pending = true
    this.cancelRetries.set(id, state)
    this.handleLog(
      `Send cancel request ${id} refused as transient. Re-send ${state.attempt}/${CANCEL_RETRY_DELAYS_MS.length} in ${ms}ms`,
    )
    this.scheduleCancelRetry(() => this.runCancelRetry(id, args), ms)
  }

  /**
   * Re-send a deferred cancel, if the order still needs it: its current row
   * (memory, else the database) is still resting and the bot no longer has an
   * open deal that owns it. An open deal's order is left to the engine's own
   * passes, which re-issue whatever cancels they still want. The re-send is the
   * ordinary `cancelOrderOnExchange` call, so its answer goes through the same
   * routing — and a further transient refusal queues the next step.
   */
  private async runCancelRetry(
    id: string,
    args: [boolean, boolean, boolean],
  ) {
    const state = this.cancelRetries?.get(id)
    if (!state) {
      return
    }
    state.pending = false
    const current = await this.findOwnOrder(id)
    if (
      !this.exchange ||
      !current ||
      !['NEW', 'PARTIALLY_FILLED'].includes(current.status) ||
      !this.cancelRetryWanted(current)
    ) {
      this.cancelRetries?.delete(id)
      this.handleDebug(
        `Deferred cancel re-send ${id} skipped: ${
          current ? `status ${current.status}` : 'order not found'
        }`,
      )
      return
    }
    this.handleLog(`Send cancel request ${id}: deferred re-send ${state.attempt}`)
    const result = await this.cancelOrderOnExchange(current, ...args)
    if (result?.status === 'FILLED') {
      await this.settleLateCancelFill(result)
    }
    if (!this.cancelRetries?.get(id)?.pending) {
      this.cancelRetries?.delete(id)
    }
  }

  /**
   * Cancel order on exchange
   *
   * @param promotePartialToFilled When the venue reports the cancelled order
   * carried fills, treat it as `FILLED` (the default, and what every close /
   * teardown caller wants). Pass `false` when the cancel is a deliberate
   * RE-SIZE of a still-live order — a DCA take-profit being replaced after a
   * DCA order filled. There the fills are a partial take profit, already
   * carried in `tpHistory`; calling it `FILLED` sends it to
   * `processFilledOrder` -> `closeDeal`, which would close the deal on
   * whatever fraction happened to have sold and strand the rest. See
   * `dcaHelper.placeOrders` and spec `006.dca-tp-replace-partially-filled`.
   */
  async cancelOrderOnExchange(
    order: Order,
    setErrors = true,
    removeFromLocal = true,
    promotePartialToFilled = true,
  ) {
    const _id = this.startMethod('cancelOrderOnExchange')
    if (this.exchange) {
      // Address the venue by the id it can resolve UNAMBIGUOUSLY. Kraken
      // spot has no client-order-id lookup at all: the connector falls back
      // to `userref = parseInt(clientOrderId.substring(0, 8), 16)`, and every
      // Gainium client id starts with a shared non-hex prefix, so parseInt
      // stops at the first `-` and ALL `D-*` ids collapse to userref 13 (all
      // `CMB-*` to 12). `getOrder()` then returns whichever same-userref
      // order the account happens to list first and we cancel THAT one —
      // a cancel aimed at order A silently cancels order B. Bug #535: 41
      // distinct `D-RO-*` cancels on one ETHEUR DCA bot all resolved to the
      // single stale txid ONK6O3-BF63X-24VAON, so not one of the intended
      // orders was ever cancelled. The stored `orderId` IS the Kraken txid,
      // which the connector routes through its exact `isKrakenSpotTxid()` ->
      // `getSpotOrderByTxid()` lookup. This is the same swap
      // `_handleUnknownOrder` already makes for kraken in its `byId` set —
      // v1.32.4 added it there and to nothing else, leaving the cancel that
      // feeds it still addressed by client id.
      const byExchangeId =
        this.data?.exchange === ExchangeEnum.coinbase ||
        this.data?.exchange === ExchangeEnum.kraken ||
        this.kucoinFullFutures
      // …and when that id is still the `-1` placeholder there IS no venue-side
      // identifier, so there is nothing to ask. Both siblings that build this
      // same id already say so — `venueOrderId()` returns null, the unknown-order
      // ladder sets `neverReachedExchange` — and this was the last path left
      // spending a rate-limited private call to learn what the local row says.
      // Bug #671: 39 Kraken grid orders (all refused at placement with
      // `EAccount:Invalid permissions`) plus 27k Coinbase rows each sent the
      // literal `'-1'` as the order id. The answer is the same either way — this
      // message contains `Order not found`, so `unknownOrderMessages` below
      // still routes it to `_handleUnknownOrder` and the order is retired — but
      // the venue's answer is not GUARANTEED to be that: a timeout or rate-limit
      // on the wasted call matches nothing, error-states the bot over an order
      // that provably never existed, and leaves the phantom row NEW.
      // Substituted as a response rather than returned early so the routing
      // below stays the single place that decides what "not found" means.
      //
      // Served from the bulk cancel this loop already made, when it made one.
      // Keyed by the exchange order id — the same id the call below would be
      // addressed with — so the prime and the consume cannot disagree about
      // what was asked for. Consumed ONCE: a venue confirmation describes the
      // moment it was fetched, and an entry left in the map could otherwise
      // answer a cancel issued later for a different order that happens to
      // carry the same id. Everything below this line runs UNCHANGED for a
      // primed result: the field copy, the re-size promotion guard, the
      // CANCELED-with-fills promotion, the emit, `setOrder`/`deleteOrder` and
      // the DB write are what make a cancelled order cancelled locally, and a
      // batched order that skipped any of them would be a subtly different
      // order. Spec `082` §4.
      this.noteOwnCancel(order.clientOrderId)
      // On Coinbase the placeholder does NOT prove the order never reached the
      // venue: a restart mid-placement leaves `'-1'` on an order that rests
      // there, and writing it off left it live, locking the base asset, so no
      // replacement take-profit could ever be funded. Look it up by client
      // order id first; when found, the real id is now on `order` and the
      // cancel below goes to the venue. A failed lookup is reported as a
      // cancel failure — never as "not found" — so the order stays tracked
      // and the next pass retries. Spec 154 §4.2–§4.4.
      //
      // Before either: `'-1'` is also what an order carries while its own
      // placement is still waiting for the venue's answer. A deal closing in
      // that window wrote it off, and the venue accepted it a moment later —
      // an order no deal tracks. Wait for that answer first. Spec 155 §4.2.
      await this.awaitPlacementInFlight(order)
      const resolved = await this.resolveNeverPlacedOrder(order)
      const lookupFailed =
        resolved?.status === StatusEnum.notok ? resolved : null
      const primed = this.cancelBatch?.get(`${order.orderId}`)
      if (primed) {
        this.cancelBatch?.delete(`${order.orderId}`)
      }
      const sendCancel = () =>
        this.exchange!.cancelOrder({
          symbol: order.symbol,
          newClientOrderId: byExchangeId
            ? `${order.orderId}`
            : order.clientOrderId,
        })
      const sentAt = Date.now()
      let request = lookupFailed
        ? this.exchange.returnBad()(new Error(lookupFailed.reason))
        : byExchangeId && order.orderId === noExchangeOrderId
          ? this.exchange.returnBad()(new Error(orderNeverReachedExchange))
          : primed
            ? this.exchange.returnGood<CommonOrder>()(primed)
            : await sendCancel()
      // A cancel refused for RATE while the bot is being stopped is re-sent
      // after a back-off. Teardown is the one caller with no second chance:
      // `stop()` closes the user stream right after this loop, so the venue's
      // own later `Cancelled` event reaches nobody and the row stays `NEW` on a
      // stopped (often deleted) bot for good. A mass deletion on one Bybit key
      // exhausts the connector's 1s retry ladder for exactly these calls. The
      // re-sent cancel addresses the same order; whatever it answers — done, or
      // "does not exist" because it is already gone — goes through the routing
      // below, so the row ends up recording the venue's state. A running bot is
      // untouched (`blockPriceCheck` is set only inside `stop()`). Spec `134`.
      if (this.blockPriceCheck && !primed && !lookupFailed) {
        for (const delay of this.teardownCancelRetryDelays()) {
          if (
            request.status !== StatusEnum.notok ||
            !isRateLimitReason(request.reason)
          ) {
            break
          }
          this.handleLog(
            `Send cancel request ${order.clientOrderId} refused for rate during stop. Retry in ${delay}ms`,
          )
          await this.sleepBeforeCancelRetry(delay)
          request = await sendCancel()
        }
      }
      // A teardown cancel the venue refused for anything else — not "unknown
      // order", not "already cancelling", not rate or lockout (those are
      // spec `134` / `178`) — was only reported, and the deal close then
      // dropped the order from memory and from the user stream while it was
      // still live on the venue. Send it once more after a short back-off,
      // then ask the venue what the order is. An order the venue can never
      // cancel (RFQ) is asked straight away. A running deal is untouched: its
      // own passes re-issue whatever cancels they still want. Spec `180`.
      const teardown = !primed && !lookupFailed && this.cancelIsTeardown(order)
      const refusedAtTeardown = () =>
        teardown &&
        request.status === StatusEnum.notok &&
        !isUnknownOrderReason(request.reason) &&
        !isCancelInProgressReason(request.reason) &&
        !isRateLimitReason(request.reason) &&
        !isVenueLockout(request.reason)
      if (refusedAtTeardown() && !isUncancellableReason(request.reason)) {
        const delay = this.refusedCancelRetryDelay()
        this.handleLog(
          `Send cancel request ${order.clientOrderId} refused during teardown: ${request.reason}. Retry in ${delay}ms`,
        )
        await this.sleepBeforeCancelRetry(delay)
        request = await sendCancel()
      }
      if (refusedAtTeardown()) {
        const reason = `${request.reason ?? ''}`
        this.handleWarn(
          `Send cancel request ${order.clientOrderId} refused during teardown: ${reason}. Ask the exchange for the order state`,
        )
        this.endMethod(_id)
        const real = await this._handleUnknownOrder(
          order.clientOrderId,
          order.symbol,
        )
        // Still resting: keep asking on spec `178`'s deferred ladder until the
        // venue says it is cancelled or filled.
        const current = real ? null : await this.findRestingOrder(order)
        if (current) {
          this.queueCancelRetry(current, reason, [
            setErrors,
            removeFromLocal,
            promotePartialToFilled,
          ])
        }
        return real
      }
      // The order of a deal that is no longer open, which the venue says is
      // gone or going: settle it before returning. Spec 526 §1.2.
      const lookUpOrder = () =>
        teardown && this.cancelRetryWanted(order)
          ? this.settleGoneOrder(order, `${request.reason ?? ''}`, [
              setErrors,
              removeFromLocal,
              promotePartialToFilled,
            ])
          : this._handleUnknownOrder(order.clientOrderId, order.symbol)
      if (request.status === StatusEnum.notok) {
        for (const m of unknownOrderMessages) {
          if (request.reason.toLowerCase().indexOf(m.toLowerCase()) !== -1) {
            this.handleLog(
              `Send cancel request ${order.clientOrderId}. Order not found`,
            )
            this.endMethod(_id)
            return await lookUpOrder()
          }
        }
        if (isCancelInProgressReason(request.reason)) {
          this.handleDebug(
            `Cancellation in progress ${order.clientOrderId}. Sleep 5s`,
          )
          await sleep(5000)
          this.endMethod(_id)
          return await lookUpOrder()
        }
        if (
          isRateLimitReason(request.reason) ||
          isVenueLockout(request.reason)
        ) {
          this.queueCancelRetry(order, request.reason, [
            setErrors,
            removeFromLocal,
            promotePartialToFilled,
          ])
        }
        this.noteCancelRefused(order, request.reason)
        this.handleErrors(
          request.reason,
          'limitOrders()',
          `Send cancel request ${order.clientOrderId}`,
          setErrors,
          setErrors,
        )
      }
      if (request.status === StatusEnum.ok) {
        // Spec `090` §6.2. Read from the ANSWER: a re-size below marks the row
        // CANCELED even when the venue still says the order is open.
        const cancelledAt = confirmedCancelTime(
          request.data,
          sentAt,
          Date.now(),
        )
        const cancelledId = request.data.orderId || order.orderId
        if (
          cancelledAt !== null &&
          !this.confirmedCancels?.has(`${cancelledId}`)
        ) {
          this.noteConfirmedCancel(cancelledId, cancelledAt)
        }
        if (this.orders) {
          // Spec `220`. Taken before the copy below overwrites `order`: the
          // fills already known for this order. That is the row as it was
          // before the cancel, or the user stream's end-of-order report.
          // `processOrderQueue` puts that report into the map as a new
          // object, so `order` cannot see it.
          // Spec `231`. Whether the bot still holds the order as resting now
          // that the answer is in — `processOrderQueue` drops it from the map
          // once the venue's own report has finished it.
          const heldWhenAnswered = this.getOrderFromMap(order.clientOrderId)
          const known = [order, heldWhenAnswered]
            .filter((o): o is Order => !!o && +o.executedQty > 0)
            .map((o) => ({
              executedQty: o.executedQty,
              cummulativeQuoteQty: o.cummulativeQuoteQty,
              price: o.price,
            }))
            .sort((a, b) => +b.executedQty - +a.executedQty)[0]
          // Spec `439`. The latest dated report the bot already holds. A cancel
          // answer may carry no time (Binance spot says `updateTime: -1`), and
          // the copy below would write that over the fill's own time.
          const datedBefore = Math.max(
            ...[order, heldWhenAnswered].map((o) =>
              o && +o.updateTime > 0 ? +o.updateTime : 0,
            ),
          )
          Object.keys(order).map((key) => {
            if (Object.prototype.hasOwnProperty.call(request.data, key)) {
              if (
                key !== 'clientOrderId' &&
                key !== 'origQty' &&
                key !== 'origPrice'
              ) {
                //@ts-ignore
                order[key] = request.data[key]
              }
            }
          })
          // `promotePartialToFilled: false` is the CALLER'S INTENT — this
          // cancel is a deliberate re-size, never a close — and the guard below
          // reads `order.status`, which the copy loop has just overwritten with
          // whatever the venue's cancel RESPONSE said. A venue that answers
          // `FILLED` therefore walks straight past the opt-out: the row is
          // persisted FILLED and the flag never runs. B3-USDC deal
          // `6a90e161…` on 2026-09-08 — the #696 tp-coverage repair cancelled
          // `D-TP-TNTUX…` with the opt-out at 13:18:25.597Z, the row was written
          // FILLED at 13:18:26.055Z, and the venue's own user-stream event 37 ms
          // later said CANCELED. Only `dealOutcome`'s `dealLeftOpenSize` guard
          // stopped 54103 of a 989459 position from closing the deal.
          //
          // So decide it from what we asked for, not from what came back. The
          // response's `executedQty` is still trusted — it is the fills, and
          // they are a partial take profit `tpHistory` already carries. `origQty`
          // is the row's own (the copy loop excludes it), so this compares the
          // venue's fills against the size we placed: short of it, the cancel
          // won and the row is terminal-CANCELED. At or past it the venue filled
          // the order out from under the cancel, which IS a close — left FILLED
          // so `placeOrders`' `result.status === 'FILLED'` handling still sees
          // it. Spec `026`, issue #717.
          if (
            !promotePartialToFilled &&
            order.status !== 'CANCELED' &&
            +order.executedQty < +order.origQty
          ) {
            order.status = 'CANCELED'
          }
          if (+order.executedQty !== 0 && order.status === 'CANCELED') {
            if (
              promotePartialToFilled &&
              (await this.setFilledInsteadOfCanceled(order))
            ) {
              order.status = 'FILLED'
            }
            order.executedQty = await this.convertOrderExecutedQty(order)
          }
          // Spec `220`. An order's executed quantity never decreases
          // (spec `059` §1.1). A cancel answer can state less than the bot
          // already knows: Hyperliquid's answer is a read-back of the venue's
          // fill history, and that history can lag the stream. Without this,
          // the answer's 0 replaced the stream's report in the map and the
          // delete below dropped the row. A combo close then sized its
          // buy-back without that fill. Applied after the promotion and the
          // unit conversion, which are still decided from the answer, because
          // `known` is already in the map's units.
          if (known && +known.executedQty > +order.executedQty) {
            order.executedQty = known.executedQty
            order.cummulativeQuoteQty = known.cummulativeQuoteQty
            order.price = known.price
          }
          if (order.updateTime === -1) {
            order.updateTime = request.data.updateTime
          }
          // Spec `439`. A row promoted to FILLED is a fill and must be dated, or
          // the order timeline and its export (both keyed on `updateTime`) never
          // list it. Rows that stay CANCELED keep the answer's value: readers
          // use a positive `updateTime` there to decide which fills to trust.
          if (order.status === 'FILLED' && !(+order.updateTime > 0)) {
            const ended = +(request.data.transactTime ?? 0)
            order.updateTime =
              datedBefore > 0 ? datedBefore : ended > 0 ? ended : order.updateTime
          }
          if (order.transactTime === -1) {
            order.transactTime = request.data.transactTime
          }
          this.emit('bot update', order)
          this.setOrder(order)
          // Spec `231`. A cancel the venue accepted whose answer still says
          // NEW is not finished: a read-back answer (Hyperliquid) can lag the
          // cancel. Dropping it here unregisters the id, so the venue's own
          // report a moment later is discarded and the row stays NEW for good.
          // Kept tracked only where the caller asks for it (a grid cancel sweep);
          // everywhere else the delete below is unchanged.
          const unconfirmed =
            order.status === 'NEW' &&
            !!heldWhenAnswered &&
            ['NEW', 'PARTIALLY_FILLED'].includes(heldWhenAnswered.status) &&
            this.keepsUnconfirmedCancelTracked(order)
          if (
            removeFromLocal &&
            +request.data.executedQty === 0 &&
            !(+order.executedQty > 0) &&
            !unconfirmed
          ) {
            this.deleteOrder(order.clientOrderId)
          }
          this.updateOrderOnDb(order)
          this.endMethod(_id)
          return order
        }
      }
    }
    this.endMethod(_id)
  }

  /**
   * Save order to db
   */

  /**
   * Stamp `refPrice` / `refPriceAt` on a MARKET order (spec 050 §3.1). A stamp
   * must never cost the placement it describes, so a failure leaves the order
   * unstamped — which readers treat as "not observed".
   */
  stampMarketReference(order: Order) {
    try {
      Object.assign(
        order,
        marketReference(
          this.getLastStreamData(order.symbol),
          +new Date(),
          this.priceTimeout,
        ) ?? {},
      )
    } catch (e) {
      this.handleDebug(
        `Order ${order.clientOrderId} reference price not stamped: ${e}`,
      )
    }
  }

  /**
   * Record a MARKET order's placement times on our clock (spec 050 §3.2):
   * `sentAt` immediately before the placement request leaves this process,
   * `ackAt` when its answer comes back. Each is written as its own
   * single-field `$set` without the status guard `updateOrderOnDb` applies,
   * because a market order is routinely FILLED by the user stream before its
   * placement answer returns and that guard would then drop the stamp. A
   * retry overwrites both: the attempt that fills is the last one sent.
   */
  stampPlacementTime(order: Order, field: 'sentAt' | 'ackAt') {
    // A stamp must never cost the placement it describes: nothing here is
    // awaited, and a failure is a debug line, not an error.
    try {
      const at = +new Date()
      order[field] = at
      const held = this.getOrderFromMap(order.clientOrderId)
      if (held && held !== order) {
        held[field] = at
      }
      void Promise.resolve(
        this.ordersDb.updateData(
          { clientOrderId: order.clientOrderId },
          { $set: { [field]: at } },
        ),
      )
        .then((res) => {
          if (res?.status === StatusEnum.notok) {
            this.handleDebug(
              `Order ${order.clientOrderId} ${field} not saved: ${res.reason}`,
            )
          }
        })
        .catch((e) =>
          this.handleDebug(
            `Order ${order.clientOrderId} ${field} not saved: ${e}`,
          ),
        )
    } catch (e) {
      this.handleDebug(`Order ${order.clientOrderId} ${field} not saved: ${e}`)
    }
  }

  /**
   * The last `updateOrderOnDb` processOrderQueue issued per order. A fee-only
   * write for that order waits for it (spec 286 §4.9, §4.10). Lazily created:
   * never rejects, and an entry is dropped once its write settles.
   */
  pendingOrderWrites?: Map<string, Promise<void>>

  trackOrderWrite(clientOrderId: string, write: Promise<void>): Promise<void> {
    const done = write.catch((e) => {
      this.handleWarn(`Order ${clientOrderId} not saved: ${e}`)
    })
    const pending = (this.pendingOrderWrites ??= new Map())
    pending.set(clientOrderId, done)
    void done.then(() => {
      if (pending.get(clientOrderId) === done) {
        pending.delete(clientOrderId)
      }
    })
    return done
  }

  /**
   * Record the fee a late FILLED stream report states for an order whose fill
   * is already booked (spec 286 §4.4). One `$set` of the fee fields only,
   * guarded so it lands only on this bot's FILLED row that holds no fee yet:
   * idempotent, never overwrites a fee, never touches status, quantities or
   * `updateTime` (the partial `latestOrders_filled` index entry stays put).
   * `updateOrderOnDb` cannot carry it — its status guard refuses FILLED rows.
   * A failure is logged and changes nothing else. `requireFilled: false` (a
   * deduped report, §4.10) drops the FILLED condition and keeps the no-fee one.
   */
  /** A fee-bearing FILLED report whose fee is not saved (spec 286 §4.7). */
  logLateFeeDrop(clientOrderId: string, reason: string) {
    this.handleLog(`LATE-FEE-DROP ${clientOrderId} ${reason}`)
  }

  guardRefusedReason(row?: Pick<Order, 'feePaid' | 'feeBreakdown'> | null) {
    return `guard refused (feePaid=${row?.feePaid ?? ''}, feeBreakdown=${JSON.stringify(
      row?.feeBreakdown ?? [],
    )})`
  }

  async recordLateFillFee(
    clientOrderId: string,
    fields: NonNullable<ReturnType<typeof lateFillFeeFields>>,
    requireFilled = true,
  ): Promise<void> {
    try {
      const res = await this.ordersDb.updateData(
        {
          clientOrderId,
          botId: this.botId,
          ...(requireFilled ? { status: 'FILLED' } : {}),
          feePaid: { $in: [null, ''] },
          'feeBreakdown.0': { $exists: false },
        },
        { $set: { ...fields } },
        // returnDoc: the matched row (or null when the guard refused it), so
        // the "saved" line below is only logged for a write that landed.
        true,
      )
      if (res?.status === StatusEnum.notok) {
        this.handleWarn(
          `Order ${clientOrderId} late fee not saved: ${res.reason}`,
        )
        return
      }
      if (!res?.data) {
        const stored = await this.ordersDb
          .readData({ clientOrderId, botId: this.botId })
          .catch(() => null)
        const row =
          stored?.status === StatusEnum.ok ? stored.data?.result : null
        this.logLateFeeDrop(
          clientOrderId,
          !row
            ? 'no stored row'
            : requireFilled && row.status !== 'FILLED'
              ? `stored row not FILLED (${row.status})`
              : this.guardRefusedReason(row),
        )
        return
      }
      this.handleLog(
        `Order ${clientOrderId} late fee saved: ${
          fields.feePaid ?? ''
        } ${fields.feeAsset ?? ''}${
          fields.feeBreakdown?.length
            ? ` ${fields.feeBreakdown
                .map((f) => `${f.amount} ${f.asset}`)
                .join(', ')}`
            : ''
        }`,
      )
    } catch (e) {
      this.handleWarn(`Order ${clientOrderId} late fee not saved: ${e}`)
    }
  }

  async saveOrderToDb(order: Order) {
    await this.ordersDb
      .createData({
        ...order,
        paperContext: Boolean(this.data?.paperContext),
        leverage: this.futures ? this.currentLeverage : undefined,
      })
      .then((res) => {
        if (res.status === StatusEnum.notok) {
          if ((`${res.reason}` || '').indexOf('E11000') !== -1) {
            this.handleDebug(`Order ${order.clientOrderId} already saved`)
          } else {
            this.handleErrors(
              res.reason,
              'limitOrders()',
              `Error saving order ${order.clientOrderId}`,
              false,
              false,
              false,
            )
          }
        }
      })
  }

  /**
   * Remove the write-ahead row `saveOrderToDb` created for an order that never
   * reached the exchange.
   *
   * Deliberately filtered on the untouched placeholder shape — `NEW` with the
   * `noExchangeOrderId` placeholder — rather than on the client order id alone.
   * An order carrying a real exchange id got it from the venue (placement
   * response or user stream) and must keep its record; so must one already in a
   * terminal state. In those cases this matches nothing and is a no-op.
   *
   * `deleteManyData` rather than `deleteData` because `clientOrderId` is
   * uniquely indexed, so the filter can only ever match one row, and
   * `deleteData` reports a no-match as `'Server error'` — which is the normal
   * outcome here whenever the row has legitimately moved on.
   */

  async deleteOrderFromDb(clientOrderId: string) {
    await this.ordersDb
      .deleteManyData({
        clientOrderId,
        status: 'NEW',
        orderId: noExchangeOrderId,
      })
      .then((res) => {
        if (res.status === StatusEnum.notok) {
          this.handleErrors(
            res.reason,
            'limitOrders()',
            `Error removing never-sent order ${clientOrderId}`,
            false,
            false,
            false,
          )
        }
      })
  }

  /**
   * Update order on db
   */

  async updateOrderOnDb(order: Order, force?: boolean) {
    const o: Partial<Order> = { ...order }
    delete o._id
    delete o.origQty
    delete o.origPrice
    // Spec 383: an order that ended with nothing filled spends its id; and a
    // row CANCELED unfilled takes a newer venue order reported under that id.
    if (
      (o.status === 'CANCELED' || o.status === 'EXPIRED') &&
      !(+(o.executedQty ?? 0) > 0)
    ) {
      this.noteSpentClientOrderId(o.clientOrderId)
    }
    const filter = orderWriteFilter(o, force)
    // An order whose in-memory copy has no quarantine must not keep one in the
    // DB. Both paths that clear it — `mergeCommonOrderWithOrder` rebuilding
    // from a successful lookup, and the user-stream converter — produce an
    // object with the key simply absent, which a `$set`-shaped update leaves
    // untouched. Without the explicit `$unset`, an order that recovered would
    // be re-quarantined the next time orders were loaded from Mongo.
    const update = o.quarantine
      ? { ...o }
      : { ...o, $unset: { quarantine: '' as const } }
    await this.ordersDb.updateData(filter, update, false, true).then((res) => {
      if (res.status === StatusEnum.notok) {
        return this.handleErrors(
          res.reason,
          'limitOrders()',
          `Error saving order ${o.clientOrderId}`,
          false,
          false,
          false,
        )
      }
    })
  }
  /** Map order to grid */

  mapOrderToGrid(o: Order, updateId = true): Grid {
    return {
      number: 1,
      price: +o.price,
      side: o.side === 'BUY' ? OrderSideEnum.buy : OrderSideEnum.sell,
      newClientOrderId: updateId
        ? this.getOrderId(
            o.dealId
              ? o.typeOrder === TypeOrderEnum.dealTP
                ? 'D-TP'
                : this.botType === BotType.combo
                  ? o.typeOrder === TypeOrderEnum.dealRegular
                    ? 'CMB-RO'
                    : 'CMB-GR'
                  : 'D-RO'
              : 'GRID-RO',
          )
        : o.clientOrderId,
      type: o.typeOrder,
      qty: +o.origQty,
      dealId: o.dealId,
      minigridId: o.minigridId,
      dcaLevel: o.dcaLevel,
      minigridBudget: o.minigridBudget,
    }
  }

  mapGridToOrder(
    g: Grid,
    additionalParams: {
      dealId?: string
      type: OrderTypeT
      reduceOnly?: boolean
      positionSide?: PositionSide
    },
    ed: ClearPairsSchema,
  ): Order {
    const response: Order = {
      clientOrderId: g.newClientOrderId,
      status: 'NEW' as 'NEW',
      executedQty: '0',
      price: `${g.price}`,
      origPrice: `${g.price}`,
      cummulativeQuoteQty: `${g.price * g.qty}`,
      orderId: '-1',
      origQty: `${g.qty}`,
      side: g.side,
      symbol: ed.pair,
      baseAsset: ed.baseAsset.name,
      quoteAsset: ed.quoteAsset.name,
      updateTime: new Date().getTime(),
      exchange: this.data?.exchange ?? ExchangeEnum.binance,
      exchangeUUID: this.data?.exchangeUUID ?? '',
      typeOrder: g.type,
      botId: this.botId,
      userId: this.userId,
      transactTime: new Date().getTime(),
      fills: [],
      tpSlTarget: g.tpSlTarget,
      dcaLevel: g.dcaLevel,
      minigridId: g.minigridId,
      ...additionalParams,
    }
    if (response.price.indexOf('e') !== -1) {
      response.price = this.math.convertFromExponential(
        response.price,
        ed.priceAssetPrecision,
      )
      response.origPrice = this.math.convertFromExponential(
        response.origPrice,
        ed.priceAssetPrecision,
      )
    }
    return response
  }

  /** Convert order to event message */

  convertOrderToEventMessage(order: Order): ExecutionReport {
    return {
      ...order,
      eventType: 'executionReport',
      eventTime: order.updateTime,
      creationTime: order.updateTime,
      newClientOrderId: order.clientOrderId,
      orderStatus: order.status,
      orderType: order.type,
      orderTime: order.updateTime,
      originalClientOrderId: order.clientOrderId,
      totalQuoteTradeQuantity: order.cummulativeQuoteQty
        ? order.cummulativeQuoteQty
        : `${+order.price * +order.executedQty}`,
      totalTradeQuantity: order.executedQty,
      quantity: order.executedQty,
    }
  }

  /**
   * Some venues pool every collateral currency into ONE cross-margin account
   * (Kraken Futures' flex account), so the quote asset can read 0 while the
   * account is perfectly able to open the deal — a wallet funded only in EUR
   * still margins a USD-quoted perpetual off that EUR. Sizing off the quote
   * balance alone rejects those deals with "available: 0 USD".
   *
   * Consulted ONLY after the plain quote-balance check has already failed, so
   * the common path costs no extra request. Returns `available` unchanged for
   * every non-pooled venue and on any error: a venue with no opinion must
   * never widen or block sizing. The pooled figure is USD-denominated, so it
   * is trusted only for the quotes `poolCoversQuote` allows.
   *
   * COIN-M: `available` is in the base coin, so the pool is converted at
   * `price` (exchange-connector spec 028 — a Bitget Unified account in
   * `multi_assets` mode margins inverse contracts from USDT). Isolated bots
   * draw on it too: the pool is the account's, and the venue refuses an
   * isolated position it cannot fund — no worse than refusing it here.
   */
  protected async pooledMarginOrKeep(
    quoteAsset: string,
    available: number,
    price?: number,
  ): Promise<number> {
    if (
      !this.futures ||
      !poolCoversQuote(
        quoteAsset,
        this.data?.exchange,
        this.data?.settings.marginType,
      ) ||
      !this.exchange
    ) {
      return available
    }
    if (this.coinm && !price) {
      return available
    }
    const res = await this.exchange.getMarginAvailableUsd()
    if (res.status !== StatusEnum.ok || typeof res.data !== 'number') {
      return available
    }
    // The venue already nets margin committed to open positions, so this is
    // what can actually be committed now. Never shrink what the caller found.
    return widenByPool(available, res.data, this.coinm, price)
  }

  /**
   * Spec 518 §3.5: tell the user that an order the quote balance cannot cover
   * is funded by other collateral, which on Bybit can leave borrowed USDT.
   * Call it once the funds check has passed. At most one notice per bot and
   * UTC day; never throws and never delays the order.
   */
  protected noteCollateralFunded(
    quoteAsset: string,
    required: number,
    ownFree: number,
    symbol?: string,
  ): void {
    if (this.data?.exchange !== ExchangeEnum.bybitUsdm || required <= ownFree) {
      return
    }
    const day = new Date().toISOString().slice(0, 10)
    if (this.collateralNoticeDay === day) {
      return
    }
    this.collateralNoticeDay = day
    void this.postUserNotice(collateralFundedNotice(quoteAsset), symbol)
  }

  /**
   * The balance row a percent-of-balance order is sized from, widened by the
   * account's pooled collateral (see `pooledMarginOrKeep`). An account that
   * holds none of `asset` still sizes from the pool; `held` is returned
   * untouched whenever the venue reports no pool.
   */
  protected async withPooledCollateral(
    asset: string,
    quoteAsset: string,
    held: { asset: string; free: number; locked: number } | undefined,
    price: number,
  ): Promise<{ asset: string; free: number; locked: number } | undefined> {
    if (!poolSizesPercentOrders(this.data?.exchange)) {
      return held
    }
    const free = held?.free ?? 0
    const pooled = await this.pooledMarginOrKeep(quoteAsset, free, price)
    if (pooled <= free) {
      return held
    }
    return { asset, free: pooled, locked: held?.locked ?? 0 }
  }

  /**
   * Core spec 261 §3.3: a reason (classified as not enough balance) when this
   * order would spend funds the venue reports free but another deal of the
   * same bot holds; `null` sends it. Nothing is held outside DCA hedge legs.
   */
  protected async refuseSpendingHeldFunds(
    _order: Order,
  ): Promise<string | null> {
    return null
  }

  /**
   * Core spec 261 §3.7: this order's send has ended (sent, refused or thrown),
   * so a live balance read from now on reflects whatever the venue did with it.
   */
  protected heldFundsSendSettled(_order: Order): void {
    return
  }

  /**
   * Spendable quote for the not-enough-balance latch on a pooled-collateral
   * futures account (Kraken Futures' flex account).
   *
   * The cached `balances` doc carries a per-asset `free`/`locked` split, and on
   * a pooled account that split cannot represent anything the venue enforces:
   * every collateral currency margins every contract, so no writer can derive a
   * per-asset reservation from what Kraken publishes. Both writers of that doc
   * invented one anyway, in opposite directions — the REST path reports the
   * whole wallet quantity as free, the user stream reported
   * `quantity - available` as locked — so the latch's answer depended on which
   * write landed last. On prod that flip-flopped between "50 USD free" and
   * "4.64 USD free" for the same 50 USD account.
   *
   * `availableMargin` is the venue's own figure and the only one it enforces at
   * order time, so here it REPLACES the per-asset `free` instead of widening
   * it. `pooledMarginOrKeep`'s `Math.max` is right for deal sizing — a venue
   * with no opinion must never shrink it — but wrong for a latch: a figure that
   * only ever widens would clear the guard on a number the venue goes on to
   * reject, which is exactly the rejection loop this replaces.
   *
   * Returns the cached `free` unchanged for every non-pooled venue and on any
   * error, so nothing outside Kraken Futures changes behaviour.
   */
  protected async spendableForNotEnoughBalance(
    quoteAsset: string,
    cachedFree: number,
  ): Promise<number> {
    if (
      !this.futures ||
      this.coinm ||
      !poolCoversQuote(
        quoteAsset,
        this.data?.exchange,
        this.data?.settings.marginType,
      ) ||
      !this.exchange
    ) {
      return cachedFree
    }
    const now = +new Date()
    const memo = this.pooledMarginMemo
    if (memo && now - memo.at < pooledMarginMemoTtl) {
      return memo.value ?? cachedFree
    }
    const res = await this.exchange.getMarginAvailableUsd()
    if (res.status !== StatusEnum.ok || typeof res.data !== 'number') {
      // No opinion: remember that too, so the error message this attempt goes
      // on to build doesn't re-ask a venue that just declined to answer.
      this.pooledMarginMemo = { value: null, at: now }
      return cachedFree
    }
    this.pooledMarginMemo = { value: res.data, at: now }
    return res.data
  }

  /**
   * Spec 489. What Bybit lets this account spend on a spot buy of `symbol`
   * without borrowing. `null` means "use the stored figure": any other venue,
   * futures, a sell, paper, or no answer. For refused orders only, never for
   * sizing. `notBefore`: the oldest read that will do.
   */
  private async venueSpotBuyLimit(
    symbol: string,
    side: string,
    notBefore?: number,
  ): Promise<number | null> {
    const account = this.data?.exchangeUUID
    if (
      this.data?.exchange !== ExchangeEnum.bybit ||
      this.data.paperContext ||
      this.futures ||
      side !== OrderSideEnum.buy ||
      !account ||
      !this.exchange ||
      !('getVenueAccount' in this.exchange)
    ) {
      return null
    }
    return VenueSpotBuyLimit.getInstance().read(
      this.exchange as VenueAccountReader,
      account,
      symbol,
      notBefore,
    )
  }

  get futures() {
    return !!this.data?.settings.futures
  }

  /** Spec 347: one side of a Signal Bot (created only through its container). */
  get isSignalLeg() {
    return (
      !!this.data?.parentBotId &&
      (this.data?.settings as DCABotSettings | undefined)?.type ===
        DCATypeEnum.signal
    )
  }

  get coinm() {
    return !!this.data?.settings.coinm
  }

  get currentLeverage() {
    return this.futures
      ? this.data?.settings.marginType !== BotMarginTypeEnum.inherit
        ? (this.data?.settings.leverage ?? 1)
        : 1
      : 1
  }

  get okx() {
    return (
      this.data?.exchange === ExchangeEnum.okx ||
      this.data?.exchange === ExchangeEnum.okxInverse ||
      this.data?.exchange === ExchangeEnum.okxLinear
    )
  }

  get hyperliquid() {
    return (
      this.data?.exchange === ExchangeEnum.hyperliquid ||
      this.data?.exchange === ExchangeEnum.hyperliquidLinear
    )
  }

  get mexc() {
    return this.data?.exchange === ExchangeEnum.mexc
  }

  get kucoinFutures() {
    return this.data?.exchange === ExchangeEnum.kucoinLinear
  }

  get kucoinFullFutures() {
    return (
      this.data?.exchange === ExchangeEnum.kucoinLinear ||
      this.data?.exchange === ExchangeEnum.kucoinInverse
    )
  }

  /**
   * True when the venue sizes orders in **contracts** rather than base units,
   * so `origQty` must be multiplied by {@link MainBot#getOKXDenominator} on the
   * way out and divided by it on the way back in. The two directions MUST agree
   * — convert on send but not on read and every fill is mis-booked by the
   * contract multiplier — so both sides read this one getter.
   *
   * Note what it does NOT consult on the KuCoin arm: `settings.futures`.
   * `kucoinFutures` is `exchange === kucoinLinear`, which is a futures-ONLY
   * venue — there is no spot market on it and no bot configuration for which
   * sending a fractional base size is correct. KuCoin's `size` field is a
   * `java.lang.Long`, so an unconverted `0.003` is rejected outright with
   * "Cannot deserialize value of type `java.lang.Long` from String" (bug #380:
   * a `kucoinLinear` DCA bot whose `settings.futures` had drifted to `false`
   * had every base order rejected). The rest of this module already keys the
   * KuCoin contract path off the exchange alone (see the `kucoinFutures`
   * branches around the order-processing path), so gating only these four call
   * sites on the flag left the module self-contradictory.
   *
   * The OKX arm is keyed on the exchange for the same reason: `okx` also
   * matches OKX **spot**, where base sizing is correct, so only the contract
   * venues `okxLinear`/`okxInverse` qualify. It used to be `okx && futures`,
   * and a spot OKX bot whose stored `settings.futures` was `true` (saved via an
   * imported settings blob) had every order multiplied by the lot-step
   * denominator — up to 10^8x — on the way out.
   */
  get sizedInContracts() {
    return this.kucoinFutures || this.okxContracts
  }

  /** OKX contract venues (sized in contracts); never OKX spot. */
  get okxContracts() {
    return (
      this.data?.exchange === ExchangeEnum.okxLinear ||
      this.data?.exchange === ExchangeEnum.okxInverse
    )
  }

  get kucoinSpot() {
    return this.data?.exchange === ExchangeEnum.kucoin
  }

  get krakenSpot() {
    return this.data?.exchange === ExchangeEnum.kraken
  }

  /**
   * True only for REAL Binance USD-M / COIN-M futures — the accounts Binance's
   * Quantitative Rules (-4400) actually restrict. Excludes spot Binance and all
   * paper variants (paper never trips -4400), so the cooldown guard never gates
   * simulated or spot orders.
   */
  get isRealBinanceFutures() {
    return (
      this.data?.exchange === ExchangeEnum.binanceUsdm ||
      this.data?.exchange === ExchangeEnum.binanceCoinm
    )
  }

  async getOKXDenominator(symbol: string) {
    const ed = await this.getExchangeInfo(symbol)
    const toUse =
      this.data?.exchange === ExchangeEnum.okxLinear
        ? (ed?.baseAsset.multiplier ?? ed?.baseAsset.step)
        : ed?.baseAsset.step
    return toUse !== undefined && toUse > 1
      ? 1 / toUse
      : +`1${'0'.repeat(this.math.getPricePrecision(`${toUse}`))}`
  }

  async generateBasicGrids({
    pair,
    topPrice,
    lowPrice,
    sellDisplacement,
    gridType,
    levels,
  }: {
    levels: number
    pair: string
    topPrice: number
    lowPrice: number
    sellDisplacement: number
    gridType: GridType
  }): Promise<InitialGrid[] | null> {
    const grids: InitialGrid[] = []
    if (!this.data) {
      this.handleWarn(`Data not found in generate basic grids`)
      return null
    }
    const exchangeInfo = await this.getExchangeInfo(pair)
    if (!exchangeInfo) {
      this.handleWarn(
        `Exchange info not found in generate basic grids for ${pair}`,
      )
      return null
    }
    let currentGrid = 0
    const prices: { buy: number; sell: number }[] = []
    if (gridType === 'arithmetic') {
      const step = (topPrice - lowPrice) / levels
      for (let i = 0; i <= levels; i++) {
        const p = this.math.round(
          Math.max(
            lowPrice + step * i,
            exchangeInfo.priceAssetPrecision === 0
              ? 1
              : +`0.${'0'.repeat(exchangeInfo.priceAssetPrecision - 1)}1`,
          ),
          exchangeInfo.priceAssetPrecision,
        )
        prices.push({
          buy: this.math.round(p, exchangeInfo.priceAssetPrecision),
          sell: this.math.round(
            p * (1 + sellDisplacement),
            exchangeInfo.priceAssetPrecision,
          ),
        })
      }
    } else if (gridType === 'geometric') {
      const newGS = Math.pow(topPrice / lowPrice, 1 / levels) - 1
      for (
        let i = this.math.round(
          Math.max(
            lowPrice,
            exchangeInfo.priceAssetPrecision === 0
              ? 1
              : +`0.${'0'.repeat(exchangeInfo.priceAssetPrecision - 1)}1`,
          ),
          exchangeInfo.priceAssetPrecision,
        );
        i <= topPrice * (1 + newGS / 2);
        i = i * (1 + newGS)
      ) {
        prices.push({
          buy: this.math.round(i, exchangeInfo.priceAssetPrecision),
          sell: this.math.round(
            i * (1 + sellDisplacement),
            exchangeInfo.priceAssetPrecision,
          ),
        })
      }
    }
    prices.map((p) => {
      grids.push({
        number: currentGrid,
        price: p,
        type: TypeOrderEnum.regular,
      })
      currentGrid++
    })
    return grids
  }

  getSellBuyCount(
    latestPrice: number,
    _grids: InitialGrid[] | null,
    levels: number,
  ): getSellBuyCountReturn {
    const grids = _grids || []
    const prices = grids.map((g) => g.price)
    const newLogic =
      this.data?.created &&
      new Date(this.data.created).getTime() > 1691020800000
    const sells = prices.filter((p) =>
      newLogic ? p.buy >= latestPrice : p.sell > latestPrice,
    )
    const buys = prices.filter((p) => p.buy < latestPrice)
    let sellCount = sells.length
    let buyCount = buys.length
    if (sellCount > 0 && buyCount > 0) {
      if (
        Math.abs(sells[0].sell - latestPrice) >
        Math.abs(buys[buys.length - 1].buy - latestPrice)
      ) {
        buys.splice(buys.length - 1, 1)
      } else {
        sells.splice(0, 1)
      }
    }
    if (sellCount > 0 && buyCount === 0 && sellCount > levels) {
      sells.splice(0, 1)
    }
    if (buyCount > 0 && sellCount === 0 && buyCount > levels) {
      buys.splice(buys.length - 1, 1)
    }
    sellCount = sells.length
    buyCount = buys.length
    return { sellCount, buyCount, buys, sells }
  }
  /**
   * Find closest grids to current price <br />
   *
   * Used in use smart orders case<br />
   *
   * Amount of closest grids fixed by bot settings ordersInAdvance <br />
   *
   * If ordersInAdvance is even buy and sell orders amount must be equal <br />
   *
   * If not equal, e.g. ordersInAdvance = 8, buy = 5, sell = 3, check if there is enough orders to fill result array and replce orders in result array, e.g. left sell orders > 3, if it is enough remove the last from buy array and place another one from sell array
   * @param {Grid[]} grids all grids
   * @param {number} latestPrice price for which need to find closeset grids
   * @returns {Grid[]} closest grids to current price
   */

  findClosestGrids({
    grids,
    latestPrice,
    ordersInAdvance,
    useOrderInAdvance,
    initialGrids,
  }: {
    useOrderInAdvance?: boolean
    ordersInAdvance?: number
    grids: Grid[]
    latestPrice: number
    initialGrids: InitialGrid[] | null
  }): Grid[] {
    if (ordersInAdvance && useOrderInAdvance && initialGrids) {
      let arrayResult: Grid[] = []
      let copyArray = [...grids].sort((a, b) => a.price - b.price)
      const maxNumber =
        ordersInAdvance > copyArray.length ? copyArray.length : ordersInAdvance
      do {
        const result = copyArray.sort((a, b) => {
          return (
            Math.abs(latestPrice - a.price) - Math.abs(latestPrice - b.price)
          )
        })
        copyArray = copyArray.filter((v) => v !== result[0])
        arrayResult.push(result[0])
      } while (arrayResult.length < maxNumber)
      let sellCount = 0
      let buyCount = 0
      arrayResult = arrayResult.sort((a, b) => a.price - b.price)
      arrayResult.map((r) => {
        if (r.side === OrderSideEnum.sell) {
          sellCount++
        } else {
          buyCount++
        }
      })
      const prices = initialGrids.map((g) => ({ ...g.price }))
      let num =
        (ordersInAdvance % 2 === 0 ? ordersInAdvance : ordersInAdvance - 1) / 2
      copyArray = copyArray.sort((a, b) => a.price - b.price)
      if ((buyCount < num || sellCount < num) && prices.length > num) {
        const sellLeft = prices.filter((p) => p.buy > latestPrice).length
        const buyLeft = prices.filter((p) => p.buy < latestPrice).length
        num = Math.min(sellLeft, num)
        if (
          prices[prices.length - num] &&
          prices[prices.length - num].buy > latestPrice &&
          sellCount < num
        ) {
          const neededSell = num - sellCount
          const sellArray = copyArray.filter(
            (o) => o.side === OrderSideEnum.sell,
          )
          arrayResult.splice(0, neededSell)
          arrayResult = [...arrayResult, ...sellArray.splice(0, neededSell)]
        }
        num = Math.min(buyLeft, num)
        if (prices[num] && prices[num].buy < latestPrice && buyCount < num) {
          const neededBuy = num - buyCount
          const buyArray = copyArray.filter((o) => o.side === OrderSideEnum.buy)
          arrayResult.splice(arrayResult.length - neededBuy, neededBuy)
          arrayResult = [
            ...arrayResult,
            ...buyArray.splice(buyArray.length - neededBuy, neededBuy),
          ]
        }
      }
      return arrayResult.sort((a, b) => a.price - b.price)
    }
    return grids
  }

  async generateGridsOnPrice(
    {
      pair,
      initialGrids,
      lowPrice,
      topPrice,
      levels,
      updatedBudget,
      _budget,
      _lastPrice,
      _initialPriceStart,
      _side,
      noslice,
      all,
      ordersInAdvance,
      useOrderInAdvance,
      profitCurrency,
      orderFixedIn,
    }: {
      pair: string
      initialGrids: InitialGrid[] | null
      lowPrice: number
      topPrice: number
      levels: number
      updatedBudget?: boolean
      _budget: number
      _lastPrice: number
      _initialPriceStart?: number
      _side: OrderSideEnum
      noslice?: boolean
      all?: boolean
      useOrderInAdvance?: boolean
      ordersInAdvance?: number
      profitCurrency: Currency
      orderFixedIn: Currency
    },
    feeToSell = false,
    newBalance = false,
    overrideRound?: boolean,
    newSell = false,
  ) {
    this.lastGridSizing = null
    if (!this.data) {
      return
    }
    const { futures } = this.data.settings
    const ed = await this.getExchangeInfo(pair)
    const fee = await this.getUserFee(pair)
    if (initialGrids && ed && this.data && fee) {
      const budget = updatedBudget ? _budget : _budget / (1 + fee.maker * 100)
      const f = this.futures
        ? 1
        : typeof overrideRound !== 'undefined'
          ? 1
          : 1 + fee.maker
      const grids: Grid[] = []
      let qty = 0
      let buyQty = 0
      let sellQty = 0
      const symbol = ed
      const quotedAssetPrecision = await this.baseAssetPrecision(pair)
      const gs = Math.pow(topPrice / lowPrice, 1 / levels) - 1
      const updateTime = 1655821200000
      const combo = this.botType === BotType.combo
      let lastPrice = _lastPrice
      if (
        this.data.created &&
        new Date(this.data.created).getTime() > updateTime
      ) {
        let initialPriceStart = _initialPriceStart
        if (!initialPriceStart) {
          initialPriceStart = lastPrice
        }
        const { sellCount, buyCount, buys, sells } = this.getSellBuyCount(
          initialPriceStart,
          initialGrids,
          levels,
        )
        let quoteAmount = 0
        let baseAmount = 0
        // Budget-derived size of one level BEFORE any exchange-minimum floor
        // below overwrites it. Observed only — no quantity depends on it.
        let sizingWanted: { unit: 'base' | 'quote'; wanted: number } | null =
          null
        if (profitCurrency === 'base') {
          if (orderFixedIn === 'base') {
            const rawSellQty =
              budget /
              (initialPriceStart * sellCount +
                buys.reduce((acc, v) => (acc += v.buy), 0) * (1 + gs))
            sizingWanted = { unit: 'base', wanted: rawSellQty }
            let tempSellQty = this.math.round(
              rawSellQty,
              quotedAssetPrecision,
              true,
            )
            if (
              tempSellQty <
              symbol.quoteAsset.minAmount / initialGrids[0].price.buy
            ) {
              tempSellQty = this.math.round(
                (symbol.quoteAsset.minAmount * 1.1) / initialGrids[0].price.buy,
                quotedAssetPrecision,
                false,
                true,
              )
            }
            sellQty = tempSellQty
            if (sellQty < symbol.baseAsset.minAmount) {
              sellQty = symbol.baseAsset.minAmount
            }
            buyQty = this.math.round(
              tempSellQty * (1 + gs) * f,
              quotedAssetPrecision,
              false,
              true,
            )
            if (buyQty < symbol.baseAsset.minAmount) {
              buyQty = this.math.round(
                symbol.baseAsset.minAmount * f,
                quotedAssetPrecision,
                false,
                true,
              )
            }
          }
        }
        const baseQuote = profitCurrency === 'base' && orderFixedIn === 'quote'
        /**
         * Profit in quote: a sell level carries the coin the level below it
         * bought (`sellQty` below is `quoteAmount / buy[i-1]`), and that coin
         * is bought at the start price with a fee. Reserving it at the level's
         * own sell price undercounted every sell by one grid step, so the
         * start-up committed more than the budget (+0.7% at 20 levels, +2.3%
         * at 5) and on an exactly funded balance the farthest buy was refused.
         * Bots created before the fix keep their sizing: `findDiff` matches on
         * quantity, so re-sizing a running grid would replace every order.
         */
        const sellsFromLowerBuy =
          profitCurrency === 'quote' &&
          orderFixedIn === 'quote' &&
          new Date(this.data.created ?? 0).getTime() > gridSellReserveFixTime
        const sellUnits = (v: InitialGrid['price']) => {
          if (!sellsFromLowerBuy) {
            return 1 / v.sell
          }
          const k = initialGrids.findIndex((g) => g.price === v)
          return (
            (k > 0 ? 1 / initialGrids[k - 1].price.buy : (1 + gs) / v.sell) * f
          )
        }
        if (
          (profitCurrency === 'quote' && orderFixedIn === 'quote') ||
          baseQuote
        ) {
          quoteAmount =
            budget /
            (sells.reduce((acc, v) => (acc += sellUnits(v)), 0) *
              (sellCount && newSell && baseQuote
                ? sells.reduce((acc, a) => acc + a.sell, 0) / sellCount
                : initialPriceStart) +
              buyCount * f)
          if (isNaN(quoteAmount) || !isFinite(quoteAmount) || !quoteAmount) {
            quoteAmount =
              budget /
              (sells.reduce((acc, v) => (acc += sellUnits(v)), 0) *
                initialPriceStart +
                buyCount * f)
          }
          sizingWanted = { unit: 'quote', wanted: quoteAmount }
          if (quoteAmount < symbol.quoteAsset.minAmount) {
            quoteAmount = symbol.quoteAsset.minAmount * f
          }
          // Spec 430: a trailing grid keeps every level at the quote amount it
          // had when trailing started. Re-sizing from the moved range would
          // change every order, and the diff would re-place the whole book.
          const pin = this.gridTrailingPin()
          if (pin > 0) {
            quoteAmount = pin
          }
          this.lastGridQuoteAmount = quoteAmount
        }
        if (profitCurrency === 'quote') {
          if (orderFixedIn === 'base') {
            const lowest =
              [...initialGrids].sort((a, b) => a.price.buy - b.price.buy)[0]
                ?.price?.buy || 0
            baseAmount = futures
              ? budget /
                (buys.reduce((acc, v) => acc + v.buy, 0) +
                  sells.reduce((acc, v) => acc + v.sell, 0))
              : budget /
                (sellCount * initialPriceStart +
                  buys.reduce((acc, v) => acc + v.buy, 0))
            sizingWanted = { unit: 'base', wanted: baseAmount }
            const round = this.math.round(
              baseAmount,
              quotedAssetPrecision,
              combo,
            )
            if (round < symbol.quoteAsset.minAmount / lowest) {
              baseAmount = this.math.round(
                symbol.quoteAsset.minAmount / lowest,
                quotedAssetPrecision,
                false,
                true,
              )
            }
            // Spec 433: a trailing futures grid keeps every level at the base
            // quantity it had when trailing started; re-sizing from the moved
            // range would change every order and re-place the whole book.
            const basePin = this.gridTrailingBasePin()
            if (basePin > 0) {
              baseAmount = basePin
            }
            this.lastGridBaseAmount = baseAmount
          }
        }
        if (this.coinm && !this.isBitget) {
          baseAmount = budget / +levels
          sizingWanted = { unit: 'base', wanted: baseAmount }
        }
        if (sizingWanted) {
          this.lastGridSizing = {
            ...sizingWanted,
            minimum: gridLevelMinimum({
              unit: sizingWanted.unit,
              minNotional: symbol.quoteAsset.minAmount,
              minQty: symbol.baseAsset.minAmount,
              step: symbol.baseAsset.step,
              lowestPrice: Math.min(...initialGrids.map((g) => g.price.buy)),
              highestPrice: Math.max(...initialGrids.map((g) => g.price.sell)),
            }),
          }
        }
        const basicInitialGrid = initialGrids.find((g) =>
          _side === OrderSideEnum.buy
            ? lastPrice === g.price.buy
            : lastPrice === g.price.sell,
        )
        lastPrice = basicInitialGrid?.price?.buy ?? _lastPrice
        /**
         * Spec 086. A combo minigrid splits ONE budget across its levels, and on
         * futures `comboHelper.getBaseOrder` then re-sizes the base order to the
         * sum of those levels so the position equals the ladder that unwinds it.
         * Flooring each level to the lot step on its own therefore loses up to
         * one step PER LEVEL off the position itself. Carry the residual: each
         * level takes the floored cumulative target minus what the earlier
         * levels actually took, so the grid lands within one lot step of the
         * budget and, the target being floored, never over it.
         *
         * Spot keeps the independent floor — there the floor is what holds a
         * sell ladder inside the base the deal really has, and the base order is
         * only ever raised from the grid, never replaced by it. Coin-margined
         * sizing is decided by the `coinm` branch below, not here.
         */
        const carryLotResidual = combo && this.futures && !this.coinm
        let allocatedBase = 0
        let i = 0
        for (const g of initialGrids) {
          if (initialGrids) {
            const side =
              g.price.buy > lastPrice ? OrderSideEnum.sell : OrderSideEnum.buy
            const p = side === OrderSideEnum.buy ? g.price.buy : g.price.sell
            const same =
              (this.botType === BotType.combo ? !futures : true) &&
              (profitCurrency === orderFixedIn ||
                (profitCurrency === 'base' && orderFixedIn === 'quote'))
            if (profitCurrency === 'base') {
              if (orderFixedIn === 'quote') {
                buyQty = this.math.round(
                  (quoteAmount / p) * f,
                  quotedAssetPrecision,
                  false,
                  overrideRound ?? !this.futures,
                )
                if (buyQty < symbol.baseAsset.minAmount) {
                  buyQty = this.math.round(
                    symbol.baseAsset.minAmount * f,
                    quotedAssetPrecision,
                    false,
                    overrideRound ?? !this.futures,
                  )
                }
                if (i !== 0) {
                  const prevBuyQty = this.math.round(
                    quoteAmount / initialGrids[i - 1].price.buy,
                    quotedAssetPrecision,
                    false,
                    overrideRound ?? !this.futures,
                  )
                  sellQty = this.math.round(
                    (prevBuyQty * initialGrids[i - 1].price.buy) / p,
                    quotedAssetPrecision,
                  )
                  if (prevBuyQty - sellQty < symbol.baseAsset.step) {
                    sellQty = this.math.round(
                      prevBuyQty - symbol.baseAsset.step,
                      quotedAssetPrecision,
                    )
                  }
                  if (sellQty < symbol.baseAsset.minAmount) {
                    sellQty = symbol.baseAsset.minAmount
                  }
                }
              }
            }
            if (profitCurrency === 'quote') {
              if (orderFixedIn === 'quote') {
                buyQty = this.math.round(
                  (quoteAmount / p) * (feeToSell ? 1 : f),
                  quotedAssetPrecision,
                  overrideRound ?? (!futures && feeToSell),
                  overrideRound ?? !futures,
                )
                if (buyQty * p < symbol.quoteAsset.minAmount) {
                  buyQty = this.math.round(
                    (symbol.quoteAsset.minAmount / p) * (feeToSell ? 1 : f),
                    quotedAssetPrecision,
                    overrideRound ?? (!futures && feeToSell),
                    overrideRound ?? !futures,
                  )
                }
                if (buyQty < symbol.baseAsset.minAmount) {
                  buyQty = this.math.round(
                    symbol.baseAsset.minAmount * (feeToSell ? 1 : f),
                    quotedAssetPrecision,
                    overrideRound ?? (!futures && feeToSell),
                    overrideRound ?? !futures,
                  )
                }
                if (i !== 0) {
                  sellQty = this.math.round(
                    (quoteAmount / initialGrids[i - 1].price.buy) *
                      (feeToSell ? 2 - f : 1),
                    quotedAssetPrecision,
                    overrideRound ?? !futures,
                  )
                  if (sellQty * p < symbol.quoteAsset.minAmount) {
                    sellQty = this.math.round(
                      (symbol.quoteAsset.minAmount /
                        initialGrids[i - 1].price.buy) *
                        (feeToSell ? 2 - f : 1),
                      quotedAssetPrecision,
                      overrideRound ?? !futures,
                    )
                  }
                } else {
                  sellQty = this.math.round(
                    ((buyQty * (1 + gs)) / (feeToSell ? 1 : f)) *
                      (feeToSell ? 2 - f : 1),
                    quotedAssetPrecision,
                    overrideRound ?? !futures,
                  )
                }
                if (sellQty < symbol.baseAsset.minAmount) {
                  sellQty = symbol.baseAsset.minAmount
                }
              }
            }

            if (profitCurrency === 'quote') {
              if (orderFixedIn === 'base') {
                qty = carryLotResidual
                  ? // Re-quantised: the subtraction of two floats leaves noise
                    // that the callers' `qtyByGrids` ceiling would turn into a
                    // whole extra lot step on the sum.
                    this.math.round(
                      this.math.round(
                        baseAmount * (i + 1),
                        quotedAssetPrecision,
                        true,
                      ) - allocatedBase,
                      quotedAssetPrecision,
                    )
                  : this.math.round(
                      baseAmount,
                      quotedAssetPrecision,
                      combo,
                      overrideRound ?? !this.futures,
                    )
              }
            }
            if (this.coinm && !this.isBitget) {
              qty = this.math.round(baseAmount, quotedAssetPrecision)
            }
            if (qty < symbol.baseAsset.minAmount) {
              qty = symbol.baseAsset.minAmount
            }
            if (side === OrderSideEnum.buy && !this.futures) {
              qty = this.math.round(
                qty * f,
                quotedAssetPrecision,
                false,
                overrideRound ?? !this.futures,
              )
            }
            let gridQty = same
              ? side === OrderSideEnum.sell
                ? sellQty
                : buyQty
              : qty
            // An already aligned quantity has no remainder; the float `%` of an
            // exact multiple can read as almost a whole step and gain a lot.
            const mod =
              this.math.gridRemainder(gridQty, symbol.baseAsset.step) === 0
                ? 0
                : newBalance
                  ? this.math.remainder(gridQty, symbol.baseAsset.step)
                  : gridQty % symbol.baseAsset.step
            if (mod > Number.EPSILON) {
              gridQty = this.math.round(
                gridQty - mod + symbol.baseAsset.step,
                quotedAssetPrecision,
                false,
                overrideRound ?? true,
              )
            }
            const grid = {
              ...g,
              price: p,
              side,
              qty: gridQty,
              newClientOrderId: this.getOrderId(`GRID-RO`),
            }
            if (grid.qty * grid.price < symbol.quoteAsset.minAmount) {
              // Whole lots, not the lot's decimals: a lot can be 10 or 100.
              grid.qty = ceilToStep(
                symbol.quoteAsset.minAmount / grid.price,
                symbol.baseAsset.step,
              )
            }
            if (grid.qty < symbol.baseAsset.minAmount) {
              grid.qty = symbol.baseAsset.minAmount
            }
            if (this.coinm && !this.isBitget) {
              const cont = (grid.price * grid.qty) / symbol.quoteAsset.minAmount
              if (cont < 1) {
                grid.qty = this.math.round(
                  symbol.quoteAsset.minAmount / grid.price,
                  quotedAssetPrecision,
                  false,
                  true,
                )
              } else if (cont % 1 > Number.EPSILON) {
                grid.qty = this.math.round(
                  (this.math.round(cont, 0) * symbol.quoteAsset.minAmount) /
                    grid.price,
                  quotedAssetPrecision,
                  false,
                  true,
                )
              }
            }
            /**
             * Spec 086 §4.2/§5.3. Track what the level ACTUALLY got, after the
             * minimum-quantity and min-notional clamps above — a level the venue
             * forced upward is then repaid by the levels after it instead of
             * compounding, and a grid the venue minimum already governs is left
             * exactly where it was.
             */
            if (carryLotResidual) {
              allocatedBase = this.math.round(
                allocatedBase + grid.qty,
                quotedAssetPrecision,
              )
            }
            grids.push(grid)
          }
          i++
        }
      } else {
        const same =
          profitCurrency === orderFixedIn ||
          (profitCurrency === 'base' && orderFixedIn === 'quote')
        if (profitCurrency === 'quote') {
          if (orderFixedIn === 'base') {
            qty = this.math.round(
              budget / initialGrids.reduce((acc, v) => (acc += v.price.buy), 0),
              quotedAssetPrecision,
              false,
              true,
            )
          }
        }
        if (profitCurrency === 'base') {
          if (orderFixedIn === 'base') {
            sellQty = this.math.round(
              budget / initialGrids.reduce((acc, v) => (acc += v.price.buy), 0),
              quotedAssetPrecision,
              true,
            )
            initialGrids.map((pr) => {
              if (sellQty * pr.price.buy < symbol.quoteAsset.minAmount) {
                sellQty = this.math.round(
                  symbol.quoteAsset.minAmount / pr.price.buy,
                  quotedAssetPrecision,
                  true,
                )
              }
            })
          }
        }
        /** fill base grids with id and side */
        let i = 0
        for (const g of initialGrids) {
          {
            const side =
              g.price.buy > lastPrice ? OrderSideEnum.sell : OrderSideEnum.buy
            const p = side === OrderSideEnum.buy ? g.price.buy : g.price.sell
            if (profitCurrency === 'base') {
              if (orderFixedIn === 'quote') {
                buyQty = this.math.round(
                  budget / levels / p,
                  quotedAssetPrecision,
                  true,
                )
                if (i !== 0) {
                  sellQty = this.math.round(
                    (grids[i - 1].qty * grids[i - 1].price) / p,
                    quotedAssetPrecision,
                    false,
                    true,
                  )
                }
              }
            }

            if (profitCurrency === 'quote') {
              if (orderFixedIn === 'quote') {
                buyQty = this.math.round(
                  budget / levels / p,
                  quotedAssetPrecision,
                  true,
                )
                if (buyQty * p < symbol.quoteAsset.minAmount) {
                  buyQty = this.math.round(
                    symbol.quoteAsset.minAmount / p,
                    quotedAssetPrecision,
                    true,
                  )
                }
                if (i !== 0 && initialGrids) {
                  sellQty = this.math.round(
                    budget / levels / initialGrids[i - 1].price.buy,
                    quotedAssetPrecision,
                    true,
                  )
                  if (sellQty * p < symbol.quoteAsset.minAmount) {
                    sellQty = this.math.round(
                      symbol.quoteAsset.minAmount /
                        initialGrids[i - 1].price.buy,
                      quotedAssetPrecision,
                      false,
                      true,
                    )
                  }
                } else {
                  sellQty = this.math.round(
                    buyQty * (1 + gs),
                    quotedAssetPrecision,
                    true,
                  )
                }
              }
            }
            if (profitCurrency === 'base') {
              if (orderFixedIn === 'base') {
                if (initialGrids && i !== initialGrids.length - 1) {
                  buyQty = this.math.round(
                    (sellQty * initialGrids[i + 1].price.sell) / g.price.sell,
                    quotedAssetPrecision,
                    true,
                  )
                }
                if (buyQty === sellQty) {
                  buyQty = this.math.round(
                    sellQty + ed.baseAsset.step,
                    quotedAssetPrecision,
                    true,
                  )
                }
                if (buyQty * p < symbol.quoteAsset.minAmount) {
                  buyQty = this.math.round(
                    symbol.quoteAsset.minAmount / p,
                    quotedAssetPrecision,
                    true,
                  )
                }
              }
            }
            if (qty * p < symbol.quoteAsset.minAmount) {
              qty = this.math.round(
                symbol.quoteAsset.minAmount / p,
                quotedAssetPrecision,
                side === OrderSideEnum.sell,
                side === OrderSideEnum.buy,
              )
            }
            const grid = {
              ...g,
              price: p,
              side,
              qty: same
                ? side === OrderSideEnum.sell
                  ? sellQty
                  : buyQty
                : qty,
              newClientOrderId: this.getOrderId(`GRID-RO`),
            }
            if (grid.qty * grid.price < symbol.quoteAsset.minAmount) {
              // Whole lots, not the lot's decimals: a lot can be 10 or 100.
              grid.qty = ceilToStep(
                symbol.quoteAsset.minAmount / grid.price,
                symbol.baseAsset.step,
              )
            }
            if (grid.qty < symbol.baseAsset.minAmount) {
              grid.qty = symbol.baseAsset.minAmount
            }
            grids.push(grid)
          }
          i++
        }
        const lastGrid = grids[grids.length - 1]
        const price =
          lastGrid.side === OrderSideEnum.sell
            ? lastGrid.price
            : this.math.round(topPrice, ed.priceAssetPrecision)
        if (profitCurrency === 'base') {
          if (orderFixedIn === 'quote') {
            buyQty = this.math.round(
              budget / levels / price,
              quotedAssetPrecision,
              true,
            )
            sellQty = this.math.round(
              (lastGrid.qty * lastGrid.price) / price,
              quotedAssetPrecision,
              false,
              true,
            )
          }
        }
        if (qty * price < symbol.quoteAsset.minAmount) {
          qty = this.math.round(
            symbol.quoteAsset.minAmount / topPrice,
            quotedAssetPrecision,
            false,
            true,
          )
        }
        grids[grids.length - 1] = {
          ...lastGrid,
          price,
          qty: same
            ? lastGrid.side === OrderSideEnum.sell
              ? sellQty
              : buyQty
            : qty,
        }
      }
      if (!noslice) {
        /** find nearest grid to latest price */
        let diff = Infinity
        let gridIndex = -1
        grids.map((grid, index) => {
          if (Math.abs(grid.price - lastPrice) < diff) {
            diff = Math.abs(grid.price - lastPrice)
            gridIndex = index
          }
        })
        /** remove nearest  */
        grids.splice(gridIndex, 1)
      }

      if (all) {
        return grids
      } else {
        return this.findClosestGrids({
          grids,
          latestPrice: _lastPrice,
          initialGrids,
          ordersInAdvance,
          useOrderInAdvance,
        })
      }
    }
    return []
  }
  protected shouldProceed(): boolean {
    return true
  }
  protected notProceedMessage(_method: string): string {
    return ''
  }
}

export default MainBot
