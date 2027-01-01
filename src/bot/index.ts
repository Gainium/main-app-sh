import { withImportedFillHistory } from './importedFillHistory'
import { releaseCutOffStarts } from './cutOffStarts'
import type { Order as ImportedFillOrder } from '../../types'
import { gridTrailingRefusal } from './gridTrailingGate'
import { coerceBaseFundingSetting } from './baseFundingGate'
import {
  comboTrailOptIn,
  trailingFundsRefusal,
  trailingSettingsRefusal,
} from './trailingExecutionGate'
import { fundsExecutionError } from './dca/orderExecution'
import {
  dealHoldsPosition,
  RESTORE_NEVER_OPENED_REASON,
} from './dca/restoreDealGuard'
import DB from '../db'
import { v4 } from 'uuid'
import { Worker, isMainThread, threadId } from 'worker_threads'
import logger from '../utils/logger'
import {
  fillProfitToday,
  sumLegsProfitToday,
  type ProfitTodayDoc,
} from './profitToday'
import {
  malformedWebhookFields,
  malformedWebhookFieldsReason,
  missingWebhookFields,
  missingWebhookFieldsReason,
  webhookBotNotRunningReason,
  WEBHOOK_SIGNAL_MAX_AGE_MS,
  WEBHOOK_TEXT_FIELD_MAX_CHARS,
  formatSignalCap,
  hedgeWebhookRefusal,
  lateCloseNoticeReason,
  webhookCloseOpenedBefore,
  webhookSignalMaxAgeMs,
  type WebhookSignalNotice,
  webhookSignalAgeMs,
  webhookSignalDeadline,
  webhookSignalExpired,
  webhookSignalExpiredReason,
} from '../server/tradeSignalContract'
import { isPaper } from '../utils'
import utils from '../utils'
import { CLOSE_SETTLE, awaitDealsClosed } from './closeSettle'
import { parseSignalDealOverrides } from './signalDealOverrides'
import { matchWebhookPair, parseWebhookSymbol } from './webhookSymbol'
import {
  buildSignalLegSettings,
  boundVariableId,
  MAX_SIGNAL_OPEN_DEALS,
  resolveBoundNumber,
  resolveSignalSettings,
  signalBotInputError,
  type SignalBotInput,
} from './signal/signalLegSettings'
import {
  describeSignalSettingsChange,
  signalLegEvents,
} from './signal/signalChangeEvent'
import {
  recordSignalRefusal,
  signalLogFilter,
  type SignalLogFilters,
  type SignalLogStore,
} from './signal/signalLog'
import {
  SignalWebhookService,
  isSignalAction,
  signalRoutingRefusal,
  type SignalContainer,
  type SignalLeg,
  type SignalWebhookData,
  type SignalWebhookHost,
} from './signal/signalWebhook'
import { findLegProblem, legProblemOf } from './signal/legProblem'
import { isTestSignal } from './signal/signalPayload'
import { effectivePairFilters, type SignalMarket } from './signal/signalPairs'
import {
  REDACTED,
  newSignalSecret,
  openSignalSecret,
  sealSignalSecret,
  sealSignalSecretLocal,
  signalSecretNeedsReseal,
  signalSecretRefusal,
} from './signal/signalSecret'
import {
  isWebhookBotType,
  receivedWebhookDescription,
  secretNoticeDue,
  sendSecretNotice,
  webhookAuditDescription,
  webhookAuditMetadata,
  webhookSecretRefusal,
  WEBHOOK_GUARD_FIELDS,
  type WebhookAudit,
  type WebhookBotType,
  type WebhookGuardRow,
} from './webhookAddress'
import { buyDialogEventsFor } from './buyDialogEvent'
import {
  canCloseWithoutWorker,
  exchangeRemovedStartMessage,
  isExchangeRemoved,
  type ExchangeBoundBot,
} from './exchangeRemovedBot'
import {
  isStoppedForNewDeals,
  stoppedBotNewDealMessage,
} from './stoppedBotNewDeal'
import {
  resolveChangeTrailActor,
  settingsChanges,
  type ChangeTrailEntry,
} from './changeTrail'
import {
  mustRedactBotCredentials,
  redactBotCredentials,
  redactBotListResult,
} from './redactBotCredentials'
import { hedgeLegProjection, noLegRunning } from './hedgeLegs'
import { ProjectionFields, Types, type PipelineStage } from 'mongoose'
import ExchangeChooser from '../exchange/exchangeChooser'
import { removePaperFormExchangeName } from '../exchange/helpers'
import {
  Symbols,
  MultiAssets,
  BOT_CHANGE_EVENT,
  BOT_STATUS_EVENT,
  PositionSide,
  ExcludeDoc,
  StrategyEnum,
  ComboBotSchema,
  ComboBotSettings,
  ComboDealsSettings,
  ChangeTrailActor,
  ChangeTrailChange,
  ChangeTrailOptions,
  ComboMinigridStatusEnum,
  AddFundsSettings,
  OrderSizeTypeEnum,
  BotParentEventsDto,
  CreateBotDto,
  UpdateBotExchangeDto,
  UpdateBotExchangeInfoDto,
  CoinbaseKeysType,
  ClearPairsSchema,
  CleanBotEventSchema,
  MessageTypeEnum,
  BotFlags,
  PairsToSetMode,
  TypeOrderEnum,
  DataGridFilterInput,
  AddFundsTypeEnum,
  CompareBalancesResponse,
  OrderSideEnum,
  BotServiceQueues,
  OKXSource,
  GridSortModel,
  GridFilterItem,
  CreateComboBotInput,
  BotVars,
  BotPairSource,
  ActionsEnum,
  HedgeBotSettings,
  DCACloseTriggerEnum,
  SettingsIndicators,
  DCACustom,
  MultiTP,
  MainBot,
  BybitHost,
  LogLevel,
  CreateDCABotInput,
  liveupdate,
} from '../../types'
import {
  BaseReturn,
  BotSchema,
  BotSettings,
  BotStatusEnum,
  BotType,
  BuyTypeEnum,
  CloseDCATypeEnum,
  CloseGRIDTypeEnum,
  DCABotSchema,
  DCABotSettings,
  DCADealsSchema,
  DCADealsSettings,
  DCADealStatusEnum,
  DCATypeEnum,
  ClearDCABotSchema,
  signalWebhookActions,
  type SignalBotSettings,
  type SignalBotLastSignal,
  type HedgeBotKind,
  ExchangeEnum,
  InitialPriceFromEnum,
  OrderExecution,
  OrderStatusType,
  StatusEnum,
  UserSchema,
  WebhookActionEnum,
} from '../../types'
import {
  convertComboBot,
  convertComboBotToArray,
  convertDCABot,
  convertDCABotToArray,
  botChangeDescription,
  onlyStoredSettings,
  settingsAsSaved,
  getObjectsDiff,
  combineMaps,
  convertHedgeComboBotToArray,
  findPairBySymbol,
  updateRelatedBotsInVar,
  checkDealEditProtectionNumbers,
  checkComboTpFloor,
} from './utils'
import {
  statsAfterProfitCurrencyChange,
  statsAfterReset,
} from './dca/botStatsReset'
import { dropStaleProfitSplit, profitSplitError } from './dca/profitSplit'
import { oldStartDcaDealsFilter } from './dca/oldStartDealsFilter'
import type { MergeDealsOptions } from './dcaHelper'
import {
  pairsWithSeveralOpenDeals,
  SINGLE_POSITION_ADOPT_COMBO_REASON,
  SINGLE_POSITION_ADOPT_HEDGE_REASON,
  SINGLE_POSITION_START_BOT_REASON,
  singlePositionMultipleOpenReason,
  singlePositionSettingsError,
  togglesSinglePosition,
  turnsSinglePositionOn,
} from './dca/singlePosition'
import {
  buildPairCapitalPipeline,
  buildPairStatsPipeline,
  clipDealsToRange,
  peakCapitalBySymbol,
  shapePairStats,
  type BotPairStatsRow,
  type PairCapitalDeal,
  type PairStatsGroup,
  type PairStatsRange,
} from './pairStats'
import {
  buildBotWindowPipeline,
  dealsClosedSince,
  foldBotRangeStats,
  foldBotWindowStats,
  type BotWindowDeal,
} from './botWindowStats'
import { IdMute, IdMutex } from '../utils/mutex'
import {
  FOLLOWING_LIST_REASON,
  followsList,
} from '../coinLists/pairSource'
import { mapDataGridOptionsToMongoOptions } from '../db/utils'
import {
  inIdOrder,
  isLiveUnrealizedSort,
  pageByLiveUnrealized,
} from './botListLiveUnrealized'
import { LargeAccountService } from './largeAccount/largeAccountService'
import {
  DEAL_TOTALS_ARGS,
  EMPTY_DEAL_TOTALS,
  buildDealListFilter,
  dealListTotalsPipeline,
} from './dealListFilter'
import {
  CLOSED_DEAL_STATUSES,
  CLOSED_GRID_STATUSES,
  GRID_AS_DEAL_STAGE,
  closedTradeSort,
  keysFacet,
  mergeClosedTradeKeys,
  splitKindFilter,
  withStatuses,
  withWorkingTimeTotal,
  type ClosedTradeKey,
  type ClosedTradeKind,
} from './closedTradeList'
import { hedgeDealTypeScope } from './signal/signalDealScope'
import RabbitClient from '../db/rabbit'
import {
  botDb,
  botEventDb,
  botMessageDb,
  changeTrailDb,
  comboBotDb,
  comboDealsDb,
  comboProfitDb,
  comboTransactionsDb,
  dcaBotDb,
  dcaDealsDb,
  globalVarsDb,
  hedgeComboBotDb,
  hedgeDCABotDb,
  minigridDb,
  signalLogDb,
  orderDb,
  pairDb,
  transactionDb,
  userDb as _userDb,
} from '../db/dbInit'
import ColdStoreArchiver, {
  type ColdBotType,
} from '../archive/coldStoreArchiver'
import ColdStoreRehydrator from '../archive/coldStoreRehydrator'
import ColdClient, { isColdStoreEnabled } from '../archive/coldClient'
import { coldReadOrders, coldReadTransactions } from '../archive/coldRead'
import {
  BOT_EARLY_WEBHOOK_INTAKE,
  BOT_RESTART_ARM_CAP_MS,
  BOT_RESTART_ARM_FALLBACK,
  BOT_RESTART_ARM_STALL_MS,
  BOT_RESTART_STRAGGLER_DELAY_MS,
  BOT_SERVICE_RPC_TIMEOUT_MS,
  BOTS_PER_WORKER,
  BotServiceType,
  COMBO_PER_WORKER,
  DCA_PER_WORKER,
  FULL_GRID_RESTAT,
  FULL_RESTART,
  GRID_PER_WORKER,
  HEDGE_COMBO_PER_WORKER,
  HEDGE_DCA_PER_WORKER,
  HEDGE_PER_WORKER,
} from '../config'
import {
  applyGridFuturesConstraints,
  withVenueContractFlags,
} from '../server/v2/helpers'
import RedisClient from '../db/redis'
import {
  restartOrderProjection,
  restartResumeOrder,
  type RestartOrderRow,
} from './restartResumeOrder'
import { ensureDynamicArIndicator } from '../utils/dynamicArIndicator'
import { prepareIndicatorSources } from '../indicators/conditions/source'
import { filterIndicatorIntervalsByExchange } from '../indicators'
import {
  parseSignalFundsPrice,
  signalFundsPriceNeedsSymbolReason,
  fundsOrderTypeComboReason,
  unpricedLimitReason,
} from './signalFundsPrice'

const PER_PAGE = 20

/** How long after a webhook `startBot` a hedge may still read `closed`. */
const HEDGE_START_SETTLE_MS = 60_000

const mutex = new IdMutex()

export type WebhookData = {
  action?: WebhookActionEnum
  uuid?: string
  symbol?: string
  qty?: string
  asset?: string
  pairsToSet?: string[]
  pairsToSetMode?: PairsToSetMode
  closeType?: 'limit' | 'market' | 'leave' | 'cancel'
  type?: AddFundsTypeEnum
  /**
   * `addFunds` / `reduceFunds` only: place a resting LIMIT order at this price
   * instead of a market order. See `signalFundsPrice.ts`.
   */
  price?: string | number
  /**
   * `startDeal` only: this deal's own base order / TP / SL, replacing the
   * bot's. Numbers or numeric strings. See `signalDealOverrides.ts`.
   */
  baseOrderSize?: string | number
  tpPerc?: string | number
  slPerc?: string | number
  tpPrice?: string | number
  slPrice?: string | number
  /**
   * Epoch ms at which the API received the signal, stamped there on every
   * item (whatever the sender put in it). The bot service refuses to execute
   * a signal older than `WEBHOOK_SIGNAL_MAX_AGE_MS`.
   */
  receivedAt?: number
  /** Set by the bot service on an item taken from a replay queue. */
  replayed?: boolean
  /**
   * Stamped by the API on every item. A signal whose RPC timed out is still
   * in the bot service's queue and runs when the service is back — and the
   * API has also queued it for replay. The id lets only the first one run.
   */
  signalId?: string
  /**
   * Spec 580 (main-app): the sender's address, stamped by the API on every
   * item over anything the sender put there. Shown in the bot event.
   */
  sourceIp?: string
  /** Spec 580 (main-app): the bot's webhook secret; redacted at the API. */
  secret?: string
}

const defaultBotsPerWorker = 100

/**
 * Why the bot service started consuming its command queue.
 *
 * `parity` is the healthy path: every bot the boot query found has been
 * re-hydrated. `no-bots` is the trivially-empty service. The other two are
 * fallbacks and are always a warning — they mean re-hydration did not finish,
 * and some bots are live-but-unrestarted while the service takes commands.
 */
export type RestartArmReason = 'parity' | 'no-bots' | 'stalled' | 'cap'

const botServiceRpcTimeoutMs = Number(BOT_SERVICE_RPC_TIMEOUT_MS) || 5 * 60_000

const armFallbackEnabled = `${BOT_RESTART_ARM_FALLBACK}` !== 'false'
const armStallMs = Number(BOT_RESTART_ARM_STALL_MS) || 120_000
const armCapMs = Number(BOT_RESTART_ARM_CAP_MS) || 30 * 60_000
const armWatchdogTickMs = 15_000
const stragglerDelayMs = Number(BOT_RESTART_STRAGGLER_DELAY_MS) || 10 * 60_000
const earlyWebhookIntake = `${BOT_EARLY_WEBHOOK_INTAKE}` !== 'false'
/** How often a signal waiting for its re-loading bot re-checks it. */
const restartWaitPollMs = 200

const loggerPrefix = `${isMainThread ? 'Main thread' : `Worker ${threadId}`} |`

const notAvailable = 'Bots service is unavailable, please try again later'

/** Legacy replay queue, shared by every bot service type. See `routeLegacyReplay`. */
const webhookQueue = 'webhookQueue'

/** Where the API queues a signal its bot service could not take, per bot type. */
export const webhookReplayQueue = (type: BotType) => `webhookQueue.${type}`

/** The bot service's own queue for webhook signals, apart from its command queue. */
export const webhookIntakeQueue = (type: BotType) => `${type}WebhookIntake`

/** How long a signal id is remembered: covers any realistic replay delay. */
const webhookSignalSeenTtlSec = 24 * 60 * 60

/**
 * How long the API waits for a bot service to answer a signal: the cap plus
 * room for a signal that started just inside it to finish.
 */
const webhookRpcTimeoutMs = WEBHOOK_SIGNAL_MAX_AGE_MS + 30_000

/**
 * A bot service whose intake had a consumer this recently and now has none is
 * taken to be a current-version service restarting, not an older one.
 */
const webhookIntakeRecentMs = 5 * 60_000

/** Heartbeat key a current-version bot service of `type` refreshes. */
const webhookIntakeBeatKey = (type: BotType) =>
  `gainium:webhookIntake:alive:${type}`
const webhookIntakeBeatMs = 30_000

/** How long the API trusts "this intake queue has a consumer". */
const webhookIntakeCheckTtlMs = 2000

/** Items coming back through a replay queue run exactly as they always did. */
const markReplayed = (data: WebhookData[] | WebhookData) => {
  for (const d of [data].flat())
    if (d && typeof d === 'object') d.replayed = true
  return data
}

/**
 * The actions `singleWebhookProcess` actually dispatches. Kept as an explicit
 * list rather than `Object.values(WebhookActionEnum)` because the enum having a
 * member is exactly what does NOT make an action work — four position-control
 * values sat in the enum with no handler and answered 200 for months.
 * Used only to word the rejection; the rejection itself keys off whether
 * anything was dispatched, so forgetting to add a new action here degrades the
 * message, never the behaviour.
 */
const implementedWebhookActions: WebhookActionEnum[] = [
  WebhookActionEnum.start,
  WebhookActionEnum.close,
  WebhookActionEnum.closeSl,
  WebhookActionEnum.startBot,
  WebhookActionEnum.stopBot,
  WebhookActionEnum.addFunds,
  WebhookActionEnum.reduceFunds,
  WebhookActionEnum.changePairs,
  // Spec 347: Signal Bot containers only (see `signalRoutingRefusal`).
  ...signalWebhookActions,
]

/**
 * First stage of every orphan sweep in `premanenetlyDeleteBots`.
 *
 * `botId` is a plain string on these collections and not every value is a bot
 * id: platform-level notices are written against the `'system'` sentinel so the
 * dashboard renders them without a bot link. The `$toObjectId: '$botId'` in the
 * `$lookup`s below throws on any value that isn't 24 hex chars, which fails the
 * whole aggregation — and each step of `premanenetlyDeleteBots` returns on its
 * first error, so a single such document silently aborts every remaining
 * cleanup step after it (orphan messages, deals, orders, transactions).
 *
 * Restricting the pipeline to convertible ids fixes both halves of that: the
 * aggregation no longer throws, and the sentinel rows stay out of the orphan
 * set — they have no bot by design, so an unguarded sweep would delete them.
 */
const botIdIsObjectId: PipelineStage = {
  $match: {
    $expr: {
      $ne: [
        { $convert: { input: '$botId', to: 'objectId', onError: null } },
        null,
      ],
    },
  },
}

type BotServicePayload = {
  method: string
  params: unknown[]
}

const bosServiceType = BotServiceType

/**
 * Total time `stopBotByExchange` will spend waiting for workers to acknowledge
 * the closes it posted, across ALL the bots on the connection. It is a budget
 * for the whole sweep, not per bot, so a user with many bots cannot stretch the
 * disconnect without bound. Well under the 5-minute bot-service RPC timeout in
 * `callExternalBotService`, which is what the user's `deleteExchange` request
 * used to sit on when a reply never came.
 */
const stopByExchangeReplyBudget = 60 * 1000

/**
 * #2043 — set each listed bot's `profitToday` to what it realised since
 * midnight (./profitToday). Hedge wrappers: each leg, then their sum.
 */
async function withProfitToday(
  type: BotType,
  userId: string,
  result: { status: StatusEnum; data?: unknown },
) {
  if (result?.status !== StatusEnum.ok || !Array.isArray(result.data)) return
  const docs = result.data as (ProfitTodayDoc & {
    bots?: ProfitTodayDoc[]
  })[]
  if (type === BotType.hedgeCombo || type === BotType.hedgeDca) {
    const legs = docs.flatMap((d) => (Array.isArray(d.bots) ? d.bots : []))
    await fillProfitToday(userId, legs, 'deal')
    for (const d of docs) {
      const sum = Array.isArray(d.bots) ? sumLegsProfitToday(d.bots) : null
      if (sum) d.profitToday = sum
    }
    return
  }
  await fillProfitToday(userId, docs, type === BotType.grid ? 'grid' : 'deal')
}

class Bot<T extends UserSchema = UserSchema> {
  protected ec = ExchangeChooser
  protected personalLimits = new Map<string, number>()
  protected workers: {
    type: BotType
    worker: Worker
    bots: number
    botsByType: {
      dca: number
      grid: number
      combo: number
      hedgeCombo: number
      hedgeDca: number
    }
    id: number
    created: number
    updated: number
    check: {
      status: boolean
      time: number
    }
    userId?: string
    limit: number
    heap?: {
      used: number
      limit: number
      code: number
    }
    heapHistory?: {
      used: number
      time: number
    }[]
    // Event-loop delay (ms) reported by the worker on each health ping — the
    // leading signal of a wedging worker (blocked loop) before the ping times out.
    lag?: {
      mean: number
      max: number
    }
    lagHistory?: {
      mean: number
      max: number
      time: number
    }[]
    // Consecutive health-ping failures; reset to 0 on any successful pong. Used to
    // distinguish a sustained wedge from transient deploy/restart ping noise.
    consecutiveFails?: number
    // Whether we've already escalated a WEDGED alert for the current fail episode,
    // so we escalate once per episode rather than every 5-minute ping.
    wedgedNotified?: boolean
    botIds: Map<string, string>
    logLevel?: LogLevel
  }[] = []

  protected static instance: Bot

  public bots: {
    id: string
    worker: number
    userId: string
    uuid: string
    type: BotType.grid
    paperContext: boolean
  }[]

  public dcaBots: {
    id: string
    worker: number
    userId: string
    uuid: string
    type: BotType.dca
    paperContext: boolean
    dcaType?: DCATypeEnum
  }[]

  public comboBots: {
    id: string
    worker: number
    userId: string
    uuid: string
    type: BotType.combo
    paperContext: boolean
  }[]

  public hedgeComboBots: {
    id: string
    worker: number
    userId: string
    uuid: string
    type: BotType.hedgeCombo
    paperContext: boolean
  }[]

  public hedgeDcaBots: {
    id: string
    worker: number
    userId: string
    uuid: string
    type: BotType.hedgeDca
    paperContext: boolean
  }[]

  protected botDb = botDb

  protected dcaBotDb = dcaBotDb

  protected comboBotDb = comboBotDb

  private orderDb = orderDb

  protected botEventDb = botEventDb

  protected changeTrailDb = changeTrailDb

  private botMessageDb = botMessageDb

  private transactionDb = transactionDb

  private dcaDealsDb = dcaDealsDb

  private comboDealsDb = comboDealsDb

  private comboMinigridDb = minigridDb

  private comboProfitDb = comboProfitDb

  private comboTransactionDb = comboTransactionsDb

  protected pairsDb = pairDb

  private runAfterBotCreated: Map<string, (() => Promise<void> | void)[]> =
    new Map()

  private runAfterReponse: Map<
    string,
    ((response?: unknown) => Promise<void> | void)[]
  > = new Map()

  protected rabbit = new RabbitClient()

  protected estimatedRestart = 0
  private restarted = 0
  // Command-listener arming state — see `beginRestartWindow` / `armCommandListener`.
  private commandListenerArmed = false
  private restartWindowStartedAt = 0
  private lastRestartProgressAt = 0
  private armWatchdog: ReturnType<typeof setInterval> | undefined
  // Straggler accounting. Both sets live in the PARENT: the restart-stats writer
  // runs in the worker thread, so anything tracked there is invisible here.
  private restartExpectedIds = new Set<string>()
  private restartFinishedIds = new Set<string>()
  private stragglerTimer: ReturnType<typeof setTimeout> | undefined
  // Bots handed to a worker in this window, by id. Parity is judged on this,
  // not on a bare counter: a worker that dies mid-boot re-restarts its bots
  // through the same callback, and counting those twice armed the listener
  // while the dispatch loop still had bots to go (observed 2026-10-15: armed
  // at 9859/9859 five seconds before the last bot was dispatched).
  private restartDispatchedIds = new Set<string>()
  // Every bot this window re-hydrates, by webhook uuid, registered before the
  // first one is dispatched. A signal for one of them that is not back yet
  // waits for it (bounded) instead of reading as "Bot not found" or, worse,
  // cold-starting a second copy of a bot the dispatch loop is about to create.
  private restartBotIdByUuid = new Map<string, string>()
  private restartWindowOpen = false
  private webhookIntakeOpen = false

  public constructor(
    protected useBots?: boolean,
    protected userDb: DB<T> = _userDb as unknown as DB<T>,
  ) {
    this.bots = []
    this.dcaBots = []
    this.comboBots = []
    this.hedgeComboBots = []
    this.hedgeDcaBots = []
    this.closeDCADeal = this.closeDCADeal.bind(this)
    this.restoreDeal = this.restoreDeal.bind(this)
    this.processWorkerMessage = this.processWorkerMessage.bind(this)
    this.handleWorkerTerminate = this.handleWorkerTerminate.bind(this)
    this.processBotClosedMessage = this.processBotClosedMessage.bind(this)
    this.updateRestart = this.updateRestart.bind(this)
    this.setServiceListener = this.setServiceListener.bind(this)
  }

  public get botPerWorker() {
    let botsPerWorker = +`${BOTS_PER_WORKER ?? defaultBotsPerWorker}`
    let comboPerWorker = +`${COMBO_PER_WORKER ?? botsPerWorker}`
    let dcaPerWorker = +`${DCA_PER_WORKER ?? botsPerWorker}`
    let gridPerWorker = +`${GRID_PER_WORKER ?? botsPerWorker}`
    let hedgeComboPerWorker = +`${
      HEDGE_COMBO_PER_WORKER ?? HEDGE_PER_WORKER ?? botsPerWorker
    }`
    let hedgeDcaPerWorker = +`${
      HEDGE_DCA_PER_WORKER ?? HEDGE_PER_WORKER ?? botsPerWorker
    }`
    if (isNaN(botsPerWorker)) {
      botsPerWorker = defaultBotsPerWorker
    }
    if (isNaN(comboPerWorker)) {
      comboPerWorker = defaultBotsPerWorker
    }
    if (isNaN(dcaPerWorker)) {
      dcaPerWorker = defaultBotsPerWorker
    }
    if (isNaN(gridPerWorker)) {
      gridPerWorker = defaultBotsPerWorker
    }
    if (isNaN(hedgeComboPerWorker)) {
      hedgeComboPerWorker = defaultBotsPerWorker
    }
    if (isNaN(hedgeDcaPerWorker)) {
      hedgeDcaPerWorker = defaultBotsPerWorker
    }
    return {
      grid: botsPerWorker,
      dca: dcaPerWorker,
      combo: comboPerWorker,
      hedgeCombo: hedgeComboPerWorker,
      hedgeDca: hedgeDcaPerWorker,
    }
  }

  public async updateExchangeCredentials(
    userId: string,
    exchangeUUID: string,
    key: string,
    secret: string,
    passphrase?: string,
    keysType?: CoinbaseKeysType,
    okxSource?: OKXSource,
    bybitHost?: BybitHost,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService(
        'all',
        'updateExchangeCredentials',
        false,
        userId,
        exchangeUUID,
        key,
        secret,
        passphrase,
        keysType,
        okxSource,
        bybitHost,
      )
    }
    for (const w of this.workers) {
      w.worker.postMessage({
        do: 'update',
        userId,
        exchangeUUID,
        key,
        secret,
        passphrase,
        keysType,
        okxSource,
        bybitHost,
      } as UpdateBotExchangeDto)
    }
  }

  public async updateExchangeInfo(
    exchange: ExchangeEnum,
    info: ClearPairsSchema[],
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService(
        'all',
        'updateExchangeInfo',
        true,
        exchange,
        info,
        'ignore',
      )
    }
    for (const w of this.workers) {
      w.worker.postMessage({
        do: 'exchangeInfo',
        info,
        exchange,
      } as UpdateBotExchangeInfoDto)
    }
  }

  @IdMute(mutex, () => 'updateRunAfterCreatedQueue')
  private async updateRunAfterCreatedQueue(
    botId: string,
    callback: () => Promise<void> | void,
  ) {
    this.runAfterBotCreated.set(
      botId,
      (this.runAfterBotCreated.get(botId) ?? []).concat(callback),
    )
  }

  @IdMute(mutex, () => 'updateResponseQueue')
  protected async updateResponseQueue(
    responseId: string,
    callback: (response?: unknown) => Promise<void> | void,
  ) {
    this.runAfterReponse.set(
      responseId,
      (this.runAfterReponse.get(responseId) ?? []).concat(callback),
    )
  }

  @IdMute(mutex, (botId: string) => `processCreateBotMessage${botId}`)
  private async processCreateBotMessage(botId: string) {
    const run = this.runAfterBotCreated.get(botId)
    if (run && run.length) {
      for (const r of run) {
        if (typeof r === 'function') {
          await r()
        }
      }
    }
    this.runAfterBotCreated.delete(botId)
  }

  @IdMute(
    mutex,
    (responseId: string) => `processReponseBotMessage${responseId}`,
  )
  private async processReponseBotMessage(
    responseId: string,
    response: unknown,
  ) {
    const run = this.runAfterReponse.get(responseId)
    if (run && run.length) {
      for (const r of run) {
        if (typeof r === 'function') {
          await r(response)
        }
      }
    }
    this.runAfterReponse.delete(responseId)
  }

  private async processBotClosedMessage(id: string, type: BotType) {
    this.handleLog(`Process bot closed event for ${id} ${type}`)
    let worker: Worker | undefined
    if (type === BotType.grid) {
      let find: (typeof this.bots)[0] | undefined
      this.bots = this.bots.filter((b) => {
        if (b.id === id) {
          find = b
          return false
        }
        return true
      })
      if (!find) {
        return
      }
      worker = this.getWorkerById(find.worker)
    }
    if (type === BotType.dca) {
      let find: (typeof this.dcaBots)[0] | undefined
      this.dcaBots = this.dcaBots.filter((b) => {
        if (b.id === id) {
          find = b
          return false
        }
        return true
      })
      if (!find) {
        return
      }
      worker = this.getWorkerById(find.worker)
    }
    if (type === BotType.combo) {
      let find: (typeof this.comboBots)[0] | undefined
      this.comboBots = this.comboBots.filter((b) => {
        if (b.id === id) {
          find = b
          return false
        }
        return true
      })
      if (!find) {
        return
      }
      worker = this.getWorkerById(find.worker)
    }
    if (type === BotType.hedgeCombo) {
      let find: (typeof this.hedgeComboBots)[0] | undefined
      this.hedgeComboBots = this.hedgeComboBots.filter((b) => {
        if (b.id === id) {
          find = b
          return false
        }
        return true
      })
      if (!find) {
        return
      }
      worker = this.getWorkerById(find.worker)
    }
    if (type === BotType.hedgeDca) {
      let find: (typeof this.hedgeDcaBots)[0] | undefined
      this.hedgeDcaBots = this.hedgeDcaBots.filter((b) => {
        if (b.id === id) {
          find = b
          return false
        }
        return true
      })
      if (!find) {
        return
      }
      worker = this.getWorkerById(find.worker)
    }

    if (worker) {
      worker?.postMessage({
        do: 'delete',
        botType: type,
        botId: id,
      })
      await this.changeWorkerBots(type, id, worker.threadId, -1)
    }
  }

  @IdMute(mutex, (data: BotParentEventsDto) => `workerMessage${data.botId}`)
  protected async processWorkerMessage(data: BotParentEventsDto) {
    if (data.event === 'createBot' && data.create) {
      this.processCreateBotMessage(data.botId)
    }
    if (data.event === 'botClosed' && data.botId && data.botType) {
      this.processBotClosedMessage(data.botId, data.botType)
    }
    if (data.event === 'response' && data.responseId) {
      this.processReponseBotMessage(data.responseId, data.response)
    }
    if (data.event === 'restartFinished' && data.botId) {
      this.restartFinishedIds.add(`${data.botId}`)
      if (
        this.restartWindowOpen &&
        this.restartExpectedIds.size &&
        this.restartFinishedIds.size >= this.restartExpectedIds.size &&
        [...this.restartExpectedIds].every((id) =>
          this.restartFinishedIds.has(id),
        )
      ) {
        this.closeRestartWindow()
      }
    }
  }

  /** Spec 514. See `releaseCutOffStarts` in `./cutOffStarts`. */
  protected async releaseCutOffStarts(
    botType?: string,
    scope?: Parameters<typeof releaseCutOffStarts>[1],
  ) {
    if (botType === BotType.dca || botType === BotType.combo) {
      await releaseCutOffStarts(botType, scope)
    }
  }

  @IdMute(mutex, (id: number) => `handleWorkerTerminate${id}`)
  protected async handleWorkerTerminate(id: number) {
    this.handleWarn(`${loggerPrefix} Worker terminated: ${id}`)
    const worker = this.workers.find((w) => w.id === id)
    this.workers = this.workers.filter((w) => w.id !== id)
    if (worker && worker.bots > 0) {
      const gridBots = this.bots.filter((b) => b.worker === id)
      const dcaBots = this.dcaBots.filter((b) => b.worker === id)
      const comboBots = this.comboBots.filter((b) => b.worker === id)
      const hedgeComboBots = this.hedgeComboBots.filter((b) => b.worker === id)
      const hedgeDcaBots = this.hedgeDcaBots.filter((b) => b.worker === id)
      this.bots = this.bots.filter((b) => b.worker !== id)
      this.dcaBots = this.dcaBots.filter((b) => b.worker !== id)
      this.comboBots = this.comboBots.filter((b) => b.worker !== id)
      this.hedgeComboBots = this.hedgeComboBots.filter((b) => b.worker !== id)
      this.hedgeDcaBots = this.hedgeDcaBots.filter((b) => b.worker !== id)
      // Before the restarts below: they load bots again, and loading locks.
      if (dcaBots.length) {
        await this.releaseCutOffStarts(BotType.dca, {
          ids: dcaBots.map((b) => b.id),
          isLoaded: (botId) => this.dcaBots.some((b) => b.id === botId),
        })
      }
      if (comboBots.length) {
        await this.releaseCutOffStarts(BotType.combo, {
          ids: comboBots.map((b) => b.id),
          isLoaded: (botId) => this.comboBots.some((b) => b.id === botId),
        })
      }
      if (gridBots.length) {
        const findBots = await this.botDb.readData(
          {
            _id: {
              $in: gridBots.map((b) => new Types.ObjectId(b.id)),
            },
            status: {
              $in: [
                BotStatusEnum.open,
                BotStatusEnum.range,
                BotStatusEnum.error,
                BotStatusEnum.monitoring,
              ],
            },
            isDeleted: { $ne: true },
          },
          {},
          {},
          true,
          true,
        )
        if ((findBots.data?.count ?? 0) > 0) {
          this.handleLog(
            `${loggerPrefix} Worker terminated: ${id} | ${
              findBots.data?.count ?? 0
            } Grid bots will be restarted`,
          )
          for (const b of findBots.data?.result ?? []) {
            const botId = b._id.toString()
            this.handleLog(
              `${loggerPrefix} Worker terminated: ${id} | Grid Bot ${botId} restarted`,
            )
            await this.handleBotRestartFromServiceStart(
              botId,
              BotType.grid,
              b.userId,
              b.uuid,
              b.exchange,
              !!b.paperContext,
              [],
              undefined,
              undefined,
              true,
            )
          }
        }
      }
      if (dcaBots.length) {
        const findBots = await this.dcaBotDb.readData(
          {
            _id: { $in: dcaBots.map((b) => new Types.ObjectId(b.id)) },
            $and: [
              {
                $or: [
                  { 'deals.active': { $gt: 0 } },
                  {
                    status: {
                      $in: [
                        BotStatusEnum.open,
                        BotStatusEnum.range,
                        BotStatusEnum.error,
                        BotStatusEnum.monitoring,
                      ],
                    },
                  },
                ],
              },
              { isDeleted: { $ne: true } },
            ],
          },
          {},
          {},
          true,
          true,
        )
        if ((findBots.data?.count ?? 0) > 0) {
          this.handleLog(
            `${loggerPrefix} Worker terminated: ${id} | ${
              findBots.data?.count ?? 0
            } DCA bots will be restarted`,
          )
          for (const b of findBots.data?.result ?? []) {
            if (b.status === BotStatusEnum.error && b.deals.active === 0) {
              this.dcaBotDb.updateData(
                { _id: b._id.toString() },
                { $set: { status: BotStatusEnum.closed } },
              )
              continue
            }
            const botId = b._id.toString()
            this.handleLog(
              `${loggerPrefix} Worker terminated: ${id} | DCA Bot ${botId} restarted`,
            )
            await this.handleBotRestartFromServiceStart(
              botId,
              BotType.dca,
              b.userId,
              b.uuid,
              b.exchange,
              !!b.paperContext,
              [],
              b.settings.type ?? DCATypeEnum.regular,
              b.status,
              true,
            )
          }
        }
      }
      if (comboBots.length) {
        const findBots = await this.comboBotDb.readData(
          {
            _id: { $in: comboBots.map((b) => new Types.ObjectId(b.id)) },
            $and: [
              {
                $or: [
                  { 'deals.active': { $gt: 0 } },
                  {
                    status: {
                      $in: [
                        BotStatusEnum.open,
                        BotStatusEnum.range,
                        BotStatusEnum.error,
                        BotStatusEnum.monitoring,
                      ],
                    },
                  },
                ],
              },
              { isDeleted: { $ne: true } },
            ],
          },
          {},
          {},
          true,
          true,
        )
        if ((findBots.data?.count ?? 0) > 0) {
          this.handleLog(
            `${loggerPrefix} Worker terminated: ${id} | ${
              findBots.data?.count ?? 0
            } Combo bots will be restarted`,
          )
          for (const b of findBots.data?.result ?? []) {
            if (b.status === BotStatusEnum.error && b.deals.active === 0) {
              this.comboBotDb.updateData(
                { _id: b._id.toString() },
                { $set: { status: BotStatusEnum.closed } },
              )
              continue
            }
            const botId = b._id.toString()
            this.handleLog(
              `${loggerPrefix} Worker terminated: ${id} | Combo Bot ${botId} restarted`,
            )
            await this.handleBotRestartFromServiceStart(
              botId,
              BotType.combo,
              b.userId,
              b.uuid,
              b.exchange,
              !!b.paperContext,
              [],
              undefined,
              b.status,
              true,
            )
          }
        }
      }
      if (hedgeComboBots.length) {
        const findBots = await hedgeComboBotDb.readData(
          {
            _id: {
              $in: hedgeComboBots.map((b) => new Types.ObjectId(b.id)),
            },
            $and: [{ isDeleted: { $ne: true } }],
          },
          {},
          { populate: { path: 'bots', select: 'deals exchange' } },
          true,
          true,
        )
        if ((findBots.data?.count ?? 0) > 0) {
          this.handleLog(
            `${loggerPrefix} Worker terminated: ${id} | ${
              findBots.data?.count ?? 0
            } Hedge Combo bots will be restarted`,
          )
          for (const b of findBots.data?.result ?? []) {
            if (
              b.status === BotStatusEnum.error &&
              b.bots.every((_b) => _b.deals.active === 0)
            ) {
              hedgeComboBotDb.updateData(
                { _id: b._id.toString() },
                { $set: { status: BotStatusEnum.closed } },
              )
              continue
            }
            const botId = b._id.toString()
            this.handleLog(
              `${loggerPrefix} Worker terminated: ${id} | Hedge Combo Bot ${botId} restarted`,
            )
            await this.handleBotRestartFromServiceStart(
              botId,
              BotType.hedgeCombo,
              b.userId,
              b.uuid,
              b.bots[0].exchange,
              !!b.paperContext,
              b.bots.map((_b) => ({ id: `${_b._id}`, type: BotType.combo })),
              undefined,
              b.status,
              true,
            )
          }
        }
      }
      if (hedgeDcaBots.length) {
        const findBots = await hedgeDCABotDb.readData(
          {
            _id: {
              $in: hedgeDcaBots.map((b) => new Types.ObjectId(b.id)),
            },
            $and: [{ isDeleted: { $ne: true } }],
          },
          {},
          { populate: { path: 'bots', select: 'deals exchange' } },
          true,
          true,
        )
        if ((findBots.data?.count ?? 0) > 0) {
          this.handleLog(
            `${loggerPrefix} Worker terminated: ${id} | ${
              findBots.data?.count ?? 0
            } Hedge DCA bots will be restarted`,
          )
          for (const b of findBots.data?.result ?? []) {
            if (
              b.status === BotStatusEnum.error &&
              b.bots.every((_b) => _b.deals.active === 0)
            ) {
              hedgeDCABotDb.updateData(
                { _id: b._id.toString() },
                { $set: { status: BotStatusEnum.closed } },
              )
              continue
            }
            const botId = b._id.toString()
            this.handleLog(
              `${loggerPrefix} Worker terminated: ${id} | Hedge DCA Bot ${botId} restarted`,
            )
            await this.handleBotRestartFromServiceStart(
              botId,
              BotType.hedgeDca,
              b.userId,
              b.uuid,
              b.bots[0].exchange,
              !!b.paperContext,
              b.bots.map((_b) => ({ id: `${_b._id}`, type: BotType.dca })),
              undefined,
              b.status,
              true,
            )
          }
        }
      }
    }
  }

  public getWorkerById(workerId: number) {
    return this.workers.find((w) => `${w.id}` === `${workerId}`)?.worker
  }

  public async getWorkerIdByBot(
    botId: string,
    botType: BotType,
  ): Promise<number | null> {
    if (!this.useBots || botType !== BotServiceType) {
      return await this.callExternalBotService<number | null>(
        botType,
        'getWorkerIdByBot',
        false,
        botId,
        botType,
      )
    }
    const find =
      botType === BotType.hedgeDca
        ? this.hedgeDcaBots.find((b) => b.id === botId)
        : botType === BotType.hedgeCombo
          ? this.hedgeComboBots.find((b) => b.id === botId)
          : botType === BotType.combo
            ? this.comboBots.find((b) => b.id === botId)
            : botType === BotType.dca
              ? this.dcaBots.find((b) => b.id === botId)
              : this.bots.find((b) => b.id === botId)
    return find?.worker ?? null
  }

  public async callFunctionFromMeta<T>(
    method: string,
    botType: BotType,
    ...args: unknown[]
  ): Promise<T | null> {
    if (!this.useBots || botType !== BotServiceType) {
      return await this.callExternalBotService<T>(
        botType,
        'callFunctionFromMeta',
        false,
        method,
        botType,
        ...args,
      )
    }

    const fn = this[method as keyof typeof this]
    if (typeof fn === 'function') {
      return (await fn.bind(this)(...args)) as T
    }
    this.handleError(
      `callFunctionFromMeta | Method ${method} not found in Bot class`,
    )
    return null
  }

  public async callBotFunctionFromMeta<T>(
    botId: string,
    botType: BotType,
    method: string,
    ...args: unknown[]
  ): Promise<T | null> {
    if (!this.useBots || botType !== BotServiceType) {
      return await this.callExternalBotService<T>(
        botType,
        'callBotFunctionFromMeta',
        false,
        botId,
        botType,
        method,
        ...args,
      )
    }
    const workerId = await this.getWorkerIdByBot(botId, botType)
    if (workerId && workerId > 0) {
      const worker = this.getWorkerById(workerId)
      if (worker) {
        const responseId = v4()
        return await new Promise<T>(async (res) => {
          await this.updateResponseQueue(responseId, async (r) => res(r as T))
          worker.postMessage({
            do: 'method',
            botType,
            botId,
            method,
            args,
            responseId,
          })
        })
      } else {
        this.handleError(
          `callBotFunctionFromMeta | Worker not found ${workerId} method ${method} bot id ${botId} bot type ${botType}`,
        )
      }
    } else {
      this.handleError(
        `callBotFunctionFromMeta | Worker id not found ${workerId} method ${method} bot id ${botId} bot type ${botType}`,
      )
    }
    return null
  }

  protected async createNewBot(
    botId: string,
    botType: BotType,
    userId: string,
    exchange: ExchangeEnum,
    uuid: string,
    args: unknown[],
    callback: (worker: Worker) => void,
    paperContext: boolean,
    dcaType?: DCATypeEnum,
  ) {
    if (botType !== BotServiceType) {
      return
    }
    const worker = await this.getWorkerForNewBot(
      botType,
      this.personalLimits.has(userId) ? userId : undefined,
    )
    await this.changeWorkerBots(botType, botId, worker.threadId, 1)
    await this.updateRunAfterCreatedQueue(botId, () => callback(worker))
    worker.postMessage({
      do: 'create',
      botType,
      botId,
      args,
      userId,
      exchange,
    } as CreateBotDto)
    if (botType === BotType.dca) {
      this.dcaBots = this.dcaBots.filter((b) => b.id !== botId)
      this.dcaBots.push({
        id: botId,
        worker: worker.threadId,
        userId,
        uuid,
        type: botType,
        paperContext,
        dcaType,
      })
    }
    if (botType === BotType.grid) {
      this.bots = this.bots.filter((b) => b.id !== botId)
      this.bots.push({
        id: botId,
        worker: worker.threadId,
        userId,
        uuid,
        type: botType,
        paperContext,
      })
    }
    if (botType === BotType.combo) {
      this.comboBots = this.comboBots.filter((b) => b.id !== botId)
      this.comboBots.push({
        id: botId,
        worker: worker.threadId,
        userId,
        uuid,
        type: botType,
        paperContext,
      })
    }
    if (botType === BotType.hedgeCombo) {
      this.hedgeComboBots = this.hedgeComboBots.filter((b) => b.id !== botId)
      this.hedgeComboBots.push({
        id: botId,
        worker: worker.threadId,
        userId,
        uuid,
        type: botType,
        paperContext,
      })
    }
    if (botType === BotType.hedgeDca) {
      this.hedgeDcaBots = this.hedgeDcaBots.filter((b) => b.id !== botId)
      this.hedgeDcaBots.push({
        id: botId,
        worker: worker.threadId,
        userId,
        uuid,
        type: botType,
        paperContext,
      })
    }
  }

  /**
   * Shared workers to spread a restart's bots over; 0 outside a restart
   * dispatch. See `beginRestartSpread`.
   */
  protected restartSpreadWorkers = 0

  /**
   * During a restart dispatch, spread bots over all the worker threads the
   * restart needs from the start, least-loaded first, instead of filling one
   * thread to its limit before opening the next. The thread count is the one
   * packing would reach anyway (ceil(bots / limit)); what changes is that every
   * thread starts loading at once, so the first bots resumed — the ones
   * `restartResumeOrder` puts first — are not all queued on a single thread.
   * Personal-limit users keep their own workers and are not counted.
   */
  protected beginRestartSpread(type: BotType, rows: { userId?: unknown }[]) {
    const hedge = type === BotType.hedgeDca || type === BotType.hedgeCombo
    const limit = this.limitPerWorkerFor(type)
    const shared = rows.filter(
      (r) => hedge || !this.personalLimits.has(`${r.userId}`),
    ).length
    this.restartSpreadWorkers = limit > 0 ? Math.ceil(shared / limit) : 0
  }

  protected endRestartSpread() {
    this.restartSpreadWorkers = 0
  }

  protected limitPerWorkerFor(type: BotType) {
    return type === BotType.combo
      ? this.botPerWorker.combo
      : type === BotType.dca
        ? this.botPerWorker.dca
        : type === BotType.hedgeCombo
          ? this.botPerWorker.hedgeCombo
          : type === BotType.hedgeDca
            ? this.botPerWorker.hedgeDca
            : this.botPerWorker.grid
  }

  /**
   * The worker a new bot goes to, or undefined to open a new one: the fullest
   * one with room (packing), or — during a restart spread, for shared workers
   * — a new one until the spread count is reached, then the emptiest.
   */
  protected pickWorkerForNewBot(
    type: BotType,
    limit: number,
    hedge: boolean,
    userId?: string,
  ) {
    const mine = this.workers.filter(
      (w) => w.type === type && (!hedge ? w.userId === userId : true),
    )
    const spread = this.restartSpreadWorkers > 0 && !userId
    if (spread && mine.length < this.restartSpreadWorkers) return undefined
    return mine
      .filter((w) => w.bots < limit)
      .sort((a, b) => (spread ? a.bots - b.bots : b.bots - a.bots))?.[0]
  }

  @IdMute(mutex, () => 'workerUpdate')
  protected async getWorkerForNewBot(type: BotType, userId?: string) {
    const hedge = type === BotType.hedgeDca || type === BotType.hedgeCombo
    const limitPerWorker =
      type === BotType.combo
        ? this.botPerWorker.combo
        : type === BotType.dca
          ? this.botPerWorker.dca
          : type === BotType.hedgeCombo
            ? this.botPerWorker.hedgeCombo
            : type === BotType.hedgeDca
              ? this.botPerWorker.hedgeDca
              : this.botPerWorker.grid
    const limit =
      userId && !hedge
        ? (this.personalLimits.get(userId) ?? limitPerWorker)
        : limitPerWorker
    const lowestWorker = this.pickWorkerForNewBot(type, limit, hedge, userId)
    if (lowestWorker && lowestWorker.bots < limit) {
      lowestWorker.updated = +new Date()
      this.workers = this.workers.map((w) => {
        if (`${w.id}` === `${lowestWorker.id}`) {
          return lowestWorker
        }
        return w
      })
      return lowestWorker.worker
    } else {
      const worker = new Worker(`${__dirname}/worker/botService.js`)
      const threadId = +`${worker.threadId}`
      worker.on('message', (msg) => this.processWorkerMessage(msg))
      worker.on('error', (e) => {
        logger.error(
          `${loggerPrefix} Worker ${threadId} error: ${
            (e as Error)?.message || e
          } `,
        )
        logger.error(e)
        if (`${(e as Error)?.message || e}`.includes('terminated')) {
          this.handleWorkerTerminate(threadId)
        }
      })
      worker.on('exit', () => {
        logger.error(`${loggerPrefix} Worker ${threadId} exited`)
        this.handleWorkerTerminate(threadId)
      })
      const time = +new Date()
      this.workers.push({
        type,
        worker,
        bots: 0,
        id: threadId,
        created: time,
        updated: time,
        check: {
          status: true,
          time,
        },
        userId: !hedge ? userId : undefined,
        limit,
        botsByType: {
          dca: 0,
          grid: 0,
          combo: 0,
          hedgeCombo: 0,
          hedgeDca: 0,
        },
        botIds: new Map(),
      })
      return worker
    }
  }

  @IdMute(mutex, () => 'workerUpdate')
  private async changeWorkerBots(
    botType: BotType,
    botId: string,
    workerId: number,
    count: number,
  ) {
    const worker = this.workers.find((w) => `${w.id}` === `${workerId}`)
    if (
      worker &&
      ((count > 0 && !worker.botIds.has(botId)) ||
        (count < 0 && worker.botIds.has(botId)))
    ) {
      worker.bots += count
      if (botType === BotType.combo) {
        worker.botsByType.combo += count
      }
      if (botType === BotType.dca) {
        worker.botsByType.dca += count
      }
      if (botType === BotType.grid) {
        worker.botsByType.grid += count
      }
      if (botType === BotType.hedgeCombo) {
        worker.botsByType.hedgeCombo += count
      }
      if (botType === BotType.hedgeDca) {
        worker.botsByType.hedgeDca += count
      }
      if (count > 0) {
        worker.botIds.set(botId, botType)
      } else {
        worker.botIds.delete(botId)
      }
      this.workers = this.workers.filter((w) => `${w.id}` !== `${workerId}`)
      if (worker.bots > 0) {
        this.workers = this.workers.concat(worker)
      } else {
        this.handleLog(
          `${loggerPrefix} Worker ${workerId} has no bots (bots - ${
            worker.bots
          }, bots by type - ${
            botType === BotType.dca
              ? worker.botsByType.dca
              : botType === BotType.combo
                ? worker.botsByType.combo
                : botType === BotType.hedgeCombo
                  ? worker.botsByType.hedgeCombo
                  : botType === BotType.hedgeDca
                    ? worker.botsByType.hedgeDca
                    : worker.botsByType.grid
          }, bot ids - ${worker.botIds.size}). Will be terminated`,
        )
        worker.worker.terminate()
      }
    }
  }
  /**
   * Tell the bot's owner about a signal that was not executed, or ran late.
   * TradingView shows the sender a status code and nothing else, so without
   * this the reason exists only in our logs. Core keeps no notification
   * channel of its own; main-app overrides this. Fire-and-forget: it must
   * never change or delay what the sender is told.
   */
  protected noticeWebhookSignal(notice: WebhookSignalNotice): void {
    void Promise.resolve(this.onWebhookSignalNotice(notice)).catch((e) =>
      logger.warn(
        `${loggerPrefix} Webhook notice for ${notice.uuid} failed: ${(e as Error)?.message ?? e}`,
      ),
    )
  }

  protected async onWebhookSignalNotice(
    _notice: WebhookSignalNotice,
  ): Promise<void> {}

  /** Stored status of the non-deleted bot holding a webhook uuid, if any. */
  private async webhookBotStatus(uuid: string): Promise<string | undefined> {
    if (typeof uuid !== 'string') return undefined
    const filter = { uuid, isDeleted: { $ne: true } }
    for (const db of [
      this.dcaBotDb,
      this.comboBotDb,
      hedgeComboBotDb,
      hedgeDCABotDb,
    ]) {
      //@ts-ignore
      const found = await db.readData(filter, { status: 1 })
      if (found?.data?.result) return found.data.result.status
    }
    return undefined
  }

  /**
   * Refuse a bot create/edit that leaves stop loss or take profit on with a
   * percentage that does not parse (see checkDealEditProtectionNumbers). The
   * GraphQL bot mutations ran no validation at all, and the REST validator
   * cannot be reused there: it rejects keys and nulls the dashboard form sends.
   * Returns null when the settings are fine.
   */
  protected botProtectionNumbersRefusal(
    current: unknown,
    patch: unknown,
    vars?: BotVars | null,
    skip: { skipSl?: boolean; skipTp?: boolean } = {},
    label = '',
  ) {
    const check = checkDealEditProtectionNumbers(
      (current ?? {}) as Partial<DCADealsSettings>,
      (patch ?? {}) as Partial<DCADealsSettings>,
      { boundPaths: (vars?.paths ?? []).map((p) => p.path), ...skip },
    )
    if (check.status === StatusEnum.ok) {
      return null
    }
    return {
      status: StatusEnum.notok as const,
      reason: label ? `${label}: ${check.reason}` : check.reason,
      data: null,
    }
  }
  /** Spec 410 §3: combo take profit price-move floor, as a refusal or null. */
  protected comboTpFloorRefusal(
    current: unknown,
    patch: unknown,
    vars?: BotVars | null,
  ) {
    const check = checkComboTpFloor(
      (current ?? {}) as Record<string, unknown>,
      (patch ?? {}) as Record<string, unknown>,
      { boundPaths: (vars?.paths ?? []).map((p) => p.path) },
    )
    if (check.status === StatusEnum.ok) {
      return null
    }
    return {
      status: StatusEnum.notok as const,
      reason: check.reason,
      data: null,
    }
  }
  protected entityNotFound(entity?: string) {
    return {
      status: StatusEnum.notok as const,
      reason: `${entity ?? 'Entity'} not found`,
      data: null,
    }
  }

  /** The user's exchange connections; undefined when they could not be read. */
  private async userExchanges(userId: string) {
    const user = await this.userDb.readData({ _id: userId })
    return user.data?.result?.exchanges as { uuid: string }[] | undefined
  }

  /** The answer to a start whose exchange connection is gone, else null. */
  private async refuseStartWithoutExchange(
    userId: string,
    bot: ExchangeBoundBot,
  ) {
    if (!isExchangeRemoved(bot, await this.userExchanges(userId))) {
      return null
    }
    return {
      status: StatusEnum.notok as const,
      reason: exchangeRemovedStartMessage,
      data: null,
    }
  }

  /**
   * Stop a bot no worker holds because its exchange connection was removed.
   * The loaders skip such a bot, so there is no engine to stop: the status is
   * all that is left. Its deals are not touched.
   *
   * @returns false when the bot is not in that state (see
   * {@link canCloseWithoutWorker}) or changed while this ran.
   */
  private async closeExchangeRemovedBot(
    type: BotType.dca | BotType.combo | BotType.grid,
    userId: string,
    id: string,
  ): Promise<boolean> {
    const db = (
      type === BotType.grid
        ? this.botDb
        : type === BotType.combo
          ? this.comboBotDb
          : this.dcaBotDb
    ) as typeof this.dcaBotDb
    const bot = (
      await db.readData({ _id: id, userId, isDeleted: { $ne: true } })
    ).data?.result
    if (!bot || !canCloseWithoutWorker(bot, await this.userExchanges(userId))) {
      return false
    }
    const update = {
      status: BotStatusEnum.closed,
      previousStatus: BotStatusEnum.closed,
    }
    const saved = await db.updateData(
      {
        _id: id,
        userId,
        isDeleted: { $ne: true },
        status: bot.status,
        exchangeUUID: bot.exchangeUUID,
      },
      { $set: update },
      true,
    )
    if (saved.status === StatusEnum.notok || !saved.data) {
      return false
    }
    this.botEventDb.createData({
      userId,
      botId: id,
      botType: type,
      event: BOT_STATUS_EVENT,
      description: `${bot.status} -> ${BotStatusEnum.closed}`,
      paperContext: !!bot.paperContext,
    })
    await this.publishBotSettings(userId, {
      botId: id,
      parentBotId: bot.parentBotId,
      botType: type,
      paperContext: !!bot.paperContext,
      data: update,
    })
    return true
  }

  /** What a worker's `bot settings update` sends the open dashboards. */
  private async publishBotSettings(
    userId: string,
    data: {
      botId: string
      parentBotId?: string
      botType: BotType
      paperContext: boolean
      data: Record<string, unknown>
    },
  ) {
    const redis = await RedisClient.getInstance().catch(() => undefined)
    await redis?.publish(
      `${liveupdate}${userId}`,
      JSON.stringify({ data, event: 'bot sends settings' }),
    )
  }

  /**
   * Answer to a close request whose deal is not open.
   *
   * The close lookups skip finished deals, so a deal that had already closed
   * came back as "Deal not found" — which a user still looking at it in an
   * out-of-date list reads as a platform fault, and retries. Name the state the
   * deal actually ended in so the client can tell "gone" from "already done".
   */
  protected dealNotOpen(status?: DCADealStatusEnum) {
    if (
      status === DCADealStatusEnum.closed ||
      status === DCADealStatusEnum.canceled
    ) {
      return {
        status: StatusEnum.notok as const,
        reason: `Deal already ${status}`,
        data: null,
      }
    }
    return this.entityNotFound('Deal')
  }

  public static getInstance(useBots?: boolean): Bot {
    if (!Bot.instance) {
      Bot.instance = new Bot(useBots)
    }
    return Bot.instance
  }

  public async getBot(
    type = BotType.grid,
    userId: string,
    id: string,
    publicBot = false,
    paperContext: boolean,
    shareId?: string,
  ) {
    if (type === BotType.grid) {
      return await this.getBotFromDb(
        userId,
        id,
        publicBot,
        paperContext,
        shareId,
      )
    }
    if (type === BotType.combo) {
      return await this.getComboBotFromDb(
        userId,
        id,
        publicBot,
        paperContext,
        shareId,
      )
    }
    if (type === BotType.hedgeCombo) {
      return await this.getHedgeComboBotFromDb(
        userId,
        id,
        publicBot,
        paperContext,
        shareId,
      )
    }
    if (type === BotType.hedgeDca) {
      return await this.getHedgeDcaBotFromDb(
        userId,
        id,
        publicBot,
        paperContext,
        shareId,
      )
    }
    return await this.getDCABotFromDb(
      userId,
      id,
      publicBot,
      paperContext,
      shareId,
    )
  }

  public async getDCADealList(
    userId: string,
    status?: DCADealStatusEnum,
    paperContext?: boolean,
    botId?: string,
    terminal?: boolean,
    page = 1,
  ) {
    const filter: {
      userId: string
      status?: DCADealStatusEnum
      botId?: string
    } = {
      userId,
    }
    if (status) {
      filter.status = status
    }
    if (botId) {
      filter.botId = botId
    }
    const request = await this.dcaDealsDb.readData(
      {
        ...filter,
        paperContext: paperContext ? { $eq: true } : { $ne: true },
        type: terminal
          ? { $eq: DCATypeEnum.terminal }
          : { $nin: [DCATypeEnum.terminal] },
        parentBotId: { $exists: false },
      },
      undefined,
      { skip: (page - 1) * PER_PAGE, limit: PER_PAGE },
      true,
      true,
    )
    if (request.status === StatusEnum.notok) {
      return request
    }
    const bots = new Set(request.data.result.map((d) => d.botId))
    const botNamesRequest = await this.dcaBotDb.readData(
      {
        _id: { $in: Array.from(bots).map((b) => new Types.ObjectId(b)) },
      },
      { 'settings.name': 1, _id: 1, vars: 1 },
      undefined,
      true,
    )
    const result = request.data.result.map((d) => {
      delete d.__v
      const res = { ...d } as DCADealsSchema & { botName?: string }
      const bot = botNamesRequest.data?.result.find(
        (b) => `${b._id}` === d.botId,
      )
      if (bot) {
        res.botName = bot.settings.name
      }
      return res
    })
    return {
      status: StatusEnum.ok,
      reason: null,
      data: {
        page,
        totalPages: Math.ceil(request.data.count / PER_PAGE),
        totalResults: request.data.count,
        result,
      },
    }
  }

  public async getComboDealList(
    userId: string,
    status?: DCADealStatusEnum,
    paperContext?: boolean,
    botId?: string,
    page = 1,
  ) {
    const filter: {
      userId: string
      status?: DCADealStatusEnum
      botId?: string
    } = {
      userId,
    }
    if (status) {
      filter.status = status
    }
    if (botId) {
      filter.botId = botId
    }
    const request = await this.comboDealsDb.readData(
      {
        ...filter,
        paperContext: paperContext ? { $eq: true } : { $ne: true },
        parentBotId: { $exists: false },
      },
      undefined,
      { skip: (page - 1) * PER_PAGE, limit: PER_PAGE },
      true,
      true,
    )
    if (request.status === StatusEnum.notok) {
      return request
    }
    const bots = new Set(request.data.result.map((d) => d.botId))
    const botNamesRequest = await this.comboBotDb.readData(
      {
        _id: { $in: Array.from(bots).map((b) => new Types.ObjectId(b)) },
      },
      { 'settings.name': 1, _id: 1, vars: 1 },
      undefined,
      true,
    )
    const result = request.data.result.map((d) => {
      delete d.__v
      const res = { ...d } as DCADealsSchema & { botName?: string }
      const bot = botNamesRequest.data?.result.find(
        (b) => `${b._id}` === d.botId,
      )
      if (bot) {
        res.botName = bot.settings.name
      }
      return res
    })
    return {
      status: StatusEnum.ok,
      reason: null,
      data: {
        page,
        totalPages: Math.ceil(request.data.count / PER_PAGE),
        totalResults: request.data.count,
        result,
      },
    }
  }

  /**
   * Filter for the deal lists (main-app spec 020): the caller's fixed scope
   * (user, context, type, parent) AND the DataGrid items, with the default
   * open/error/start statuses unless an item targets `status`. Also returned
   * so `totals` can aggregate over exactly the same set.
   */
  private async dealListSearch(
    user: ExcludeDoc<UserSchema>,
    combo: boolean,
    scope: Record<string, unknown>,
    dataGridFilter?: DataGridFilterInput,
  ) {
    const userId = user._id.toString()
    const botDb = (
      combo ? this.comboBotDb : this.dcaBotDb
    ) as typeof this.dcaBotDb
    const built = await buildDealListFilter(dataGridFilter, {
      timezone: user.timezone,
      botIdsByName: async (nameCond) => {
        const bots = await botDb.readData(
          { userId, ...nameCond } as never,
          { _id: 1 },
          {},
          true,
        )
        return bots.status === StatusEnum.ok
          ? bots.data.result.map((b) => `${b._id}`)
          : []
      },
    })
    const search: Record<string, unknown> = {
      ...(built.statusFromItems
        ? {}
        : {
            status: {
              $in: [
                DCADealStatusEnum.open,
                DCADealStatusEnum.error,
                DCADealStatusEnum.start,
              ],
            },
          }),
      userId,
      ...scope,
      ...built.filter,
    }
    return { search, built }
  }

  public async getDealListTotals(combo: boolean, search: object) {
    const db = (
      combo ? this.comboDealsDb : this.dcaDealsDb
    ) as typeof this.dcaDealsDb
    const res = await db.aggregate<typeof EMPTY_DEAL_TOTALS>(
      dealListTotalsPipeline(search as Record<string, unknown>) as never,
    )
    if (res.status !== StatusEnum.ok) return null
    return { ...EMPTY_DEAL_TOTALS, ...(res.data.result[0] ?? {}) }
  }

  public async getDCADealListGraphQl(
    user: ExcludeDoc<UserSchema>,
    paperContext?: boolean,
    dataGridFilter?: DataGridFilterInput,
    botId?: string,
    exchange?: string,
    terminal?: boolean,
  ) {
    const scope: Record<string, unknown> = {
      paperContext: paperContext ? { $eq: true } : { $ne: true },
      type: terminal
        ? { $eq: DCATypeEnum.terminal }
        : { $nin: [DCATypeEnum.terminal] },
      parentBotId: { $exists: false },
    }
    if (botId) {
      scope.botId = botId
    }
    if (exchange) {
      scope.exchangeUUID = exchange
    }
    const { search, built } = await this.dealListSearch(
      user,
      false,
      scope,
      dataGridFilter,
    )
    const request = await this.dcaDealsDb.readData(
      search as never,
      {},
      {
        sort: built.sort as never,
        skip: built.skip,
        limit: Math.min(500, built.limit ?? 500),
      },
      true,
      true,
    )
    if (request.status === StatusEnum.notok) {
      return request
    }
    const botNamesRequest = await this.dcaBotDb.readData(
      {
        _id: { $in: request.data.result.map((deal) => deal.botId) },
      },
      { 'settings.name': 1, _id: 1 },
      undefined,
      true,
    )
    const botNames = botNamesRequest.data?.result || []
    return {
      status: StatusEnum.ok,
      reason: null,
      data: {
        result: request.data.result.map((d) => {
          delete d.__v
          return {
            ...d,
            paperContext: !!paperContext,
            botName:
              botNames.find((name) => d.botId === name._id.toString())?.settings
                .name || '',
          }
        }),
      },
      total: request.data.count,
      [DEAL_TOTALS_ARGS]: { combo: false, search },
    }
  }

  public async getComboDealListGraphQl(
    user: ExcludeDoc<UserSchema>,
    paperContext?: boolean,
    dataGridFilter?: DataGridFilterInput,
    botId?: string,
    exchange?: string,
  ) {
    const scope: Record<string, unknown> = {
      paperContext: paperContext ? { $eq: true } : { $ne: true },
      type: { $ne: DCATypeEnum.terminal },
      parentBotId: { $exists: false },
    }
    if (botId) {
      scope.botId = botId
    }
    if (exchange) {
      scope.exchangeUUID = exchange
    }
    const { search, built } = await this.dealListSearch(
      user,
      true,
      scope,
      dataGridFilter,
    )
    const request = await this.comboDealsDb.readData(
      search as never,
      {},
      {
        sort: built.sort as never,
        skip: built.skip,
        limit: Math.min(500, built.limit ?? 500),
      },
      true,
      true,
    )
    if (request.status === StatusEnum.notok) {
      return request
    }
    const botNamesRequest = await this.comboBotDb.readData(
      {
        _id: { $in: request.data.result.map((deal) => deal.botId) },
      },
      { 'settings.name': 1, _id: 1 },
      undefined,
      true,
    )
    const botNames = botNamesRequest.data?.result || []
    return {
      status: StatusEnum.ok,
      reason: null,
      data: {
        result: request.data.result.map((d) => {
          delete d.__v
          return {
            ...d,
            paperContext: !!paperContext,
            botName:
              botNames.find((name) => d.botId === name._id.toString())?.settings
                .name || '',
          }
        }),
      },
      total: request.data.count,
      [DEAL_TOTALS_ARGS]: { combo: true, search },
    }
  }

  /**
   * The Trades page's closed trades — closed DCA, terminal and combo deals and
   * stopped grid bots — as one list paged on the server (spec 200).
   */
  public async getClosedTradeListGraphQl(
    user: ExcludeDoc<UserSchema>,
    paperContext?: boolean,
    dataGridFilter?: DataGridFilterInput,
  ) {
    const userId = user._id.toString()
    const context = paperContext ? { $eq: true } : { $ne: true }
    const { input: tradeFilter, kinds } = splitKindFilter(dataGridFilter)
    const dealInput = withStatuses(tradeFilter, CLOSED_DEAL_STATUSES)
    const dealScope = (terminal: boolean) => ({
      paperContext: context,
      type: terminal
        ? { $eq: DCATypeEnum.terminal }
        : { $nin: [DCATypeEnum.terminal] },
      parentBotId: { $exists: false },
    })
    // Spec 347: Signal Bot deals (both legs) are their own kind — never DCA.
    const signalScope = {
      paperContext: context,
      type: { $eq: DCATypeEnum.signal },
      parentBotId: { $exists: true },
    }
    const [dca, terminal, combo, signal] = await Promise.all([
      this.dealListSearch(user, false, dealScope(false), dealInput),
      this.dealListSearch(user, false, dealScope(true), dealInput),
      this.dealListSearch(user, true, dealScope(false), dealInput),
      this.dealListSearch(user, false, signalScope, dealInput),
    ])
    const grid = await buildDealListFilter(
      withStatuses(tradeFilter, CLOSED_GRID_STATUSES),
      {
        timezone: user.timezone,
        botIdsByName: async (nameCond) => {
          const bots = await this.botDb.readData(
            { userId, ...nameCond } as never,
            { _id: 1 },
            {},
            true,
          )
          return bots.status === StatusEnum.ok
            ? bots.data.result.map((b) => `${b._id}`)
            : []
        },
      },
    )
    const { skip, limit: requested } = dca.built
    const limit = Math.min(500, requested ?? 500)
    const { field, dir } = closedTradeSort(dca.built.sort)
    type KeysFacet = {
      rows: { _id: unknown; k?: number | null }[]
      total: { n: number }[]
    }
    const keysOf =
      (db: typeof this.dcaDealsDb) => (pipeline: PipelineStage[]) =>
        db.aggregate<KeysFacet>(pipeline)
    const allSources: {
      kind: ClosedTradeKind
      run: ReturnType<typeof keysOf>
      match: PipelineStage[]
    }[] = [
      {
        kind: 'dca',
        run: keysOf(this.dcaDealsDb),
        match: [{ $match: dca.search }],
      },
      {
        kind: 'terminal',
        run: keysOf(this.dcaDealsDb),
        match: [{ $match: terminal.search }],
      },
      {
        kind: 'combo',
        run: keysOf(this.comboDealsDb as unknown as typeof this.dcaDealsDb),
        match: [{ $match: combo.search }],
      },
      {
        kind: 'signal',
        run: keysOf(this.dcaDealsDb),
        match: [{ $match: signal.search }],
      },
      {
        kind: 'grid',
        run: keysOf(this.botDb as unknown as typeof this.dcaDealsDb),
        match: [
          {
            $match: { userId, paperContext: context, isDeleted: { $ne: true } },
          },
          GRID_AS_DEAL_STAGE,
          { $match: grid.filter },
        ],
      },
    ]
    // Spec 200 §1.7: only the kinds the caller's kind filter allows are read.
    const sources = allSources.filter((s) => kinds.has(s.kind))
    const facets = await Promise.all(
      sources.map((s) => s.run(keysFacet(s.match, field, dir, skip + limit))),
    )
    const keys: ClosedTradeKey[] = []
    let total = 0
    for (const [i, res] of facets.entries()) {
      if (res.status === StatusEnum.notok) return res
      const facet = res.data.result[0]
      total += facet?.total[0]?.n ?? 0
      for (const r of facet?.rows ?? []) {
        keys.push({ kind: sources[i].kind, id: `${r._id}`, k: r.k ?? null })
      }
    }
    const page = mergeClosedTradeKeys(keys, dir, skip, limit)
    const idsOf = (kind: ClosedTradeKind) =>
      page.filter((r) => r.kind === kind).map((r) => r.id)

    const withBotNames = async (
      dealDb: typeof this.dcaDealsDb,
      namesDb: typeof this.dcaBotDb,
      ids: string[],
    ) => {
      if (!ids.length) return []
      const deals = await dealDb.readData(
        { _id: { $in: ids } } as never,
        {},
        {},
        true,
      )
      if (deals.status === StatusEnum.notok) return []
      const names = await namesDb.readData(
        { _id: { $in: deals.data.result.map((d) => d.botId) } } as never,
        { 'settings.name': 1, _id: 1 },
        undefined,
        true,
      )
      const nameOf = new Map(
        (names.data?.result ?? []).map((b) => [`${b._id}`, b.settings.name]),
      )
      return deals.data.result.map((d) => {
        delete d.__v
        return {
          ...d,
          paperContext: !!paperContext,
          botName: nameOf.get(d.botId) || '',
        }
      })
    }
    const gridIds = idsOf('grid')
    const [dcaRows, terminalRows, comboRows, gridRows, signalRows] =
      await Promise.all([
      withBotNames(this.dcaDealsDb, this.dcaBotDb, idsOf('dca')),
      withBotNames(this.dcaDealsDb, this.dcaBotDb, idsOf('terminal')),
      withBotNames(
        this.comboDealsDb as unknown as typeof this.dcaDealsDb,
        this.comboBotDb as unknown as typeof this.dcaBotDb,
        idsOf('combo'),
      ),
      gridIds.length
        ? this.botDb.readData(
            { _id: { $in: gridIds } } as never,
            undefined,
            {},
            true,
          )
        : null,
      withBotNames(this.dcaDealsDb, this.dcaBotDb, idsOf('signal')),
    ])
    return {
      status: StatusEnum.ok,
      reason: null,
      total,
      data: {
        order: page.map(({ kind, id }) => ({ kind, id })),
        dca: dcaRows,
        terminal: terminalRows,
        combo: comboRows,
        signal: signalRows,
        grid:
          gridRows?.status === StatusEnum.ok
            ? gridRows.data.result.map(withWorkingTimeTotal)
            : [],
      },
    }
  }

  public async getHedgeComboDealListGraphQl(
    user: ExcludeDoc<UserSchema>,
    paperContext?: boolean,
    dataGridFilter?: DataGridFilterInput,
    botId?: string,
    exchange?: string,
  ) {
    const userId = user._id.toString()

    const { filter, sort, skip, limit } =
      mapDataGridOptionsToMongoOptions(dataGridFilter)

    let s: Record<string, unknown> = {
      status: {
        $in: [
          DCADealStatusEnum.open,
          DCADealStatusEnum.error,
          DCADealStatusEnum.start,
        ],
      },
      userId,
      paperContext: paperContext ? { $eq: true } : { $ne: true },
      type: { $ne: DCATypeEnum.terminal },
      ...filter,
    }
    if (filter.$and?.length || filter.$or?.length) {
      const f = filter.$and?.length
        ? filter.$and.reduce((acc, v) => ({ ...acc, ...v }), {})
        : filter.$or?.reduce((acc, v) => ({ ...acc, ...v }), {})
      s = { ...s, ...f }
    } else {
      s = { ...s, ...filter }
    }
    // Spec 467: list scope.
    s.userId = userId
    s.paperContext = paperContext ? { $eq: true } : { $ne: true }
    s.type = { $ne: DCATypeEnum.terminal }
    if (botId) {
      s.botId = botId
    }
    if (exchange) {
      s.exchangeUUID = exchange
    }

    const request = await this.comboDealsDb.readData(
      { ...s, parentBotId: { $exists: true } },
      {},
      { sort, skip, limit: Math.min(500, limit ?? 500) },
      true,
      true,
    )
    if (request.status === StatusEnum.notok) {
      return request
    }
    const botNamesRequest = await this.comboBotDb.readData(
      {
        _id: { $in: request.data.result.map((deal) => deal.botId) },
      },
      { 'settings.name': 1, _id: 1 },
      undefined,
      true,
    )
    const botNames = botNamesRequest.data?.result || []
    return {
      status: StatusEnum.ok,
      reason: null,
      data: {
        result: request.data.result.map((d) => {
          delete d.__v
          return {
            ...d,
            paperContext: !!paperContext,
            botName:
              botNames.find((name) => d.botId === name._id.toString())?.settings
                .name || '',
          }
        }),
      },
      total: request.data.count,
    }
  }

  public async getHedgeDcaDealListGraphQl(
    user: ExcludeDoc<UserSchema>,
    paperContext?: boolean,
    dataGridFilter?: DataGridFilterInput,
    botId?: string,
    exchange?: string,
    signal?: boolean,
  ) {
    const userId = user._id.toString()

    const { filter, sort, skip, limit } =
      mapDataGridOptionsToMongoOptions(dataGridFilter)

    let s: Record<string, unknown> = {
      status: {
        $in: [
          DCADealStatusEnum.open,
          DCADealStatusEnum.error,
          DCADealStatusEnum.start,
        ],
      },
      userId,
      paperContext: paperContext ? { $eq: true } : { $ne: true },
      ...filter,
    }
    if (filter.$and?.length || filter.$or?.length) {
      const f = filter.$and?.length
        ? filter.$and.reduce((acc, v) => ({ ...acc, ...v }), {})
        : filter.$or?.reduce((acc, v) => ({ ...acc, ...v }), {})
      s = { ...s, ...f }
    } else {
      s = { ...s, ...filter }
    }
    // Spec 467: list scope.
    s.userId = userId
    s.paperContext = paperContext ? { $eq: true } : { $ne: true }
    if (botId) {
      s.botId = botId
    }
    if (exchange) {
      s.exchangeUUID = exchange
    }
    // Spec 347: Signal Bot legs are hedge DCA legs in storage, but their deals
    // are listed apart — only with `signal`, and never as hedge DCA deals.
    s.type = hedgeDealTypeScope(signal)

    const request = await this.dcaDealsDb.readData(
      { ...s, parentBotId: { $exists: true } },
      {},
      { sort, skip, limit: Math.min(500, limit ?? 500) },
      true,
      true,
    )
    if (request.status === StatusEnum.notok) {
      return request
    }
    const botNamesRequest = await this.dcaBotDb.readData(
      {
        _id: { $in: request.data.result.map((deal) => deal.botId) },
      },
      { 'settings.name': 1, _id: 1 },
      undefined,
      true,
    )
    const botNames = botNamesRequest.data?.result || []
    return {
      status: StatusEnum.ok,
      reason: null,
      data: {
        result: request.data.result.map((d) => {
          delete d.__v
          return {
            ...d,
            paperContext: !!paperContext,
            botName:
              botNames.find((name) => d.botId === name._id.toString())?.settings
                .name || '',
          }
        }),
      },
      total: request.data.count,
    }
  }

  public async getTradingTerminalBotsList(
    userId: string,
    paperContext: boolean,
    dataGridInput?: DataGridFilterInput,
  ) {
    const match: Record<string, unknown> = {
      userId,
      'settings.type': {
        $eq: 'terminal',
      },
      paperContext: paperContext
        ? {
            $eq: true,
          }
        : {
            $eq: false,
          },
    }
    // Server paging (main-app spec 019 §3): without `dataGridInput` the list
    // is every terminal bot, as before. With it, the page is cut BEFORE the
    // per-bot deal lookup and `total` counts every match.
    const paged = !!dataGridInput && Object.keys(dataGridInput).length > 0
    const pageStages: PipelineStage[] = []
    let search = match
    if (paged) {
      const { filter, sort, skip, limit } =
        mapDataGridOptionsToMongoOptions(dataGridInput)
      search = { ...filter, ...match }
      pageStages.push(
        { $sort: sort as Record<string, 1 | -1> },
        { $skip: skip },
        { $limit: Math.min(500, limit) },
      )
    }
    const agg: PipelineStage[] = [
      {
        $match: search,
      },
      ...pageStages,
      /*{
        $lookup: {
          let: {
            search: {
              $toString: '$_id',
            },
          },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    {
                      $eq: ['$botId', '$$search'],
                    },
                    {
                      $in: ['$status', ['FILLED', 'NEW', 'PARTIALLY_FILLED']],
                    },
                  ],
                },
              },
            },
          ],
          as: 'orders',
          from: 'orders',
        },
      },*/
      {
        $lookup: {
          let: {
            search: {
              $toString: '$_id',
            },
          },
          pipeline: [
            {
              $match: {
                $expr: {
                  $eq: ['$botId', '$$search'],
                },
              },
            },
          ],
          as: 'dcadeals',
          from: 'dcadeals',
        },
      },
    ]
    const result = await this.dcaBotDb.aggregate(agg)
    if (result.status === StatusEnum.ok) {
      let total = result.data.result.length
      if (paged) {
        const counted = await this.dcaBotDb.countData(search as never)
        total = counted.status === StatusEnum.ok ? counted.data.result : total
      }
      return {
        status: StatusEnum.ok,
        data: result.data.result.map((d) => ({
          ...d,
          ...convertDCABotToArray(d),
          dealsInBot: d.deals,
          deals: d.dcadeals,
        })),
        reason: null,
        total,
      }
    }
    return result
  }

  public async getActiveRealBotList(type = BotType.grid, userId: string) {
    if (type === BotType.grid) {
      return await this.botDb.readData(
        {
          userId,
          status: {
            $in: [
              BotStatusEnum.error,
              BotStatusEnum.open,
              BotStatusEnum.range,
              BotStatusEnum.monitoring,
            ],
          },
          isDeleted: { $ne: true },
          paperContext: { $ne: true },
        },
        {},
        {},
        true,
        true,
      )
    }
    if (type === BotType.combo) {
      return await this.comboBotDb.readData(
        {
          userId,
          $or: [
            {
              status: {
                $in: [
                  BotStatusEnum.error,
                  BotStatusEnum.open,
                  BotStatusEnum.range,
                  BotStatusEnum.monitoring,
                ],
              },
            },
            { 'deals.active': { $gt: 0 } },
          ],
          'settings.type': { $ne: DCATypeEnum.terminal },
          isDeleted: { $ne: true },
          paperContext: { $ne: true },
        },
        {},
        {},
        true,
        true,
      )
    }
    return await this.dcaBotDb.readData(
      {
        userId,
        $or: [
          {
            status: {
              $in: [
                BotStatusEnum.error,
                BotStatusEnum.open,
                BotStatusEnum.range,
                BotStatusEnum.monitoring,
              ],
            },
          },
          { 'deals.active': { $gt: 0 } },
        ],
        'settings.type': { $ne: DCATypeEnum.terminal },
        isDeleted: { $ne: true },
        paperContext: { $ne: true },
      },
      {},
      {},
      true,
      true,
    )
  }

  public async botDashboardStats(
    userId: string,
    type: BotType,
    paperContext: boolean,
    terminal?: boolean,
  ) {
    if (type === BotType.grid) {
      return await this.botDb.aggregate<{
        status: BotStatusEnum
        count: number
      }>([
        {
          $match: {
            userId,
            //@ts-ignore
            isDeleted: { $ne: true },
            //@ts-ignore
            paperContext: paperContext ? { $eq: true } : { $ne: true },
            status: {
              //@ts-ignore
              $in: [
                BotStatusEnum.open,
                BotStatusEnum.range,
                BotStatusEnum.error,
                BotStatusEnum.monitoring,
              ],
            },
          },
        },
        {
          $project: {
            status: 1,
          },
        },
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
          },
        },
        {
          $project: {
            status: '$_id',
            count: 1,
          },
        },
      ])
    }
    if (type === BotType.combo) {
      return await this.comboBotDb.aggregate<{
        status: BotStatusEnum
        count: number
      }>([
        {
          $match: {
            userId,
            //@ts-ignore
            isDeleted: { $ne: true },
            //@ts-ignore
            paperContext: paperContext ? { $eq: true } : { $ne: true },
            //@ts-ignore
            $or: [
              {
                status: {
                  //@ts-ignore
                  $in: [
                    BotStatusEnum.open,
                    BotStatusEnum.range,
                    BotStatusEnum.error,
                    BotStatusEnum.monitoring,
                  ],
                },
              },
              { 'deals.active': { $gt: 0 } },
            ],
            //@ts-ignore
            parentBotId: { $exists: false },
          },
        },
        {
          $project: {
            status: 1,
          },
        },
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
          },
        },
        {
          $project: {
            status: '$_id',
            count: 1,
          },
        },
      ])
    }
    if (type === BotType.hedgeCombo) {
      return await hedgeComboBotDb.aggregate<{
        status: BotStatusEnum
        count: number
      }>([
        {
          $match: {
            userId,
            //@ts-ignore
            isDeleted: { $ne: true },
            //@ts-ignore
            paperContext: paperContext ? { $eq: true } : { $ne: true },
            //@ts-ignore
            status: {
              //@ts-ignore
              $in: [
                BotStatusEnum.open,
                BotStatusEnum.range,
                BotStatusEnum.error,
                BotStatusEnum.monitoring,
              ],
            },
          },
        },
        {
          $project: {
            status: 1,
          },
        },
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
          },
        },
        {
          $project: {
            status: '$_id',
            count: 1,
          },
        },
      ])
    }
    if (type === BotType.hedgeDca) {
      return await hedgeDCABotDb.aggregate<{
        status: BotStatusEnum
        count: number
      }>([
        {
          $match: {
            userId,
            // Spec 347: Signal Bots are counted apart from hedge bots.
            //@ts-ignore
            kind: { $ne: 'signal' },
            //@ts-ignore
            isDeleted: { $ne: true },
            //@ts-ignore
            paperContext: paperContext ? { $eq: true } : { $ne: true },
            //@ts-ignore
            status: {
              //@ts-ignore
              $in: [
                BotStatusEnum.open,
                BotStatusEnum.range,
                BotStatusEnum.error,
                BotStatusEnum.monitoring,
              ],
            },
          },
        },
        {
          $project: {
            status: 1,
          },
        },
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
          },
        },
        {
          $project: {
            status: '$_id',
            count: 1,
          },
        },
      ])
    }
    return await this.dcaBotDb.aggregate<{
      status: BotStatusEnum
      count: number
    }>([
      {
        $match: {
          userId,
          //@ts-ignore
          isDeleted: { $ne: true },
          //@ts-ignore
          paperContext: paperContext ? { $eq: true } : { $ne: true },
          //@ts-ignore
          $or: [
            {
              status: {
                //@ts-ignore
                $in: [
                  BotStatusEnum.open,
                  BotStatusEnum.range,
                  BotStatusEnum.error,
                  BotStatusEnum.monitoring,
                ],
              },
            },
            { 'deals.active': { $gt: 0 } },
          ],
          //@ts-ignore
          parentBotId: { $exists: false },
          'settings.type': terminal
            ? { $eq: DCATypeEnum.terminal }
            : {
                //@ts-ignore
                $nin: [DCATypeEnum.terminal],
              },
        },
      },
      {
        $project: {
          status: 1,
        },
      },
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
        },
      },
      {
        $project: {
          status: '$_id',
          count: 1,
        },
      },
    ])
  }
  public async dealDashboardStats(
    userId: string,
    type: BotType,
    paperContext: boolean,
    terminal?: boolean,
  ) {
    if (type === BotType.combo || type === BotType.hedgeCombo) {
      return await this.comboDealsDb.aggregate<{
        normal: number
        inProfit: number
        eighty: number
        max: number
      }>([
        {
          $match: {
            userId,
            //@ts-ignore
            isDeleted: { $ne: true },
            //@ts-ignore
            paperContext: paperContext ? { $eq: true } : { $ne: true },
            status: DCADealStatusEnum.open,
            //@ts-ignore
            $or: [
              ...(type === BotType.hedgeCombo
                ? [{ parentBotId: { $ne: null } }]
                : [
                    { parentBotId: { $exists: false } },
                    { parentBotId: { $eq: null } },
                  ]),
            ],
          },
        },
        {
          $project: {
            levelsRatio: {
              $divide: ['$levels.complete', '$levels.all'],
            },
            all: '$levels.all',
            'stats.currentCount': 1,
            'stats.unrealizedProfit': {
              $ifNull: ['$stats.unrealizedProfit', 0],
            },
            'stats.unrealizedProfitNet': 1,
          },
        },
        {
          $group: {
            _id: 'null',
            normal: {
              $sum: 1,
            },
            inProfit: {
              $sum: {
                $cond: [{ $gt: ['$stats.unrealizedProfit', 0] }, 1, 0],
              },
            },
            eighty: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      {
                        $gte: ['$levelsRatio', 0.8],
                      },
                      {
                        $lt: ['$levelsRatio', 1],
                      },
                      {
                        $gt: ['$all', 1],
                      },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            max: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      {
                        $eq: ['$levelsRatio', 1],
                      },
                      {
                        $gt: ['$all', 1],
                      },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            unrealizedProfit: {
              $sum: '$stats.unrealizedProfit',
            },
            // Fee-inclusive (main-app spec 019 §5). Deals written before it
            // shipped lack the field; `unrealizedProfitNetDeals` says how many
            // of `normal` it covers so the client can label a partial sum.
            unrealizedProfitNet: {
              $sum: '$stats.unrealizedProfitNet',
            },
            unrealizedProfitNetDeals: {
              $sum: {
                $cond: [{ $isNumber: '$stats.unrealizedProfitNet' }, 1, 0],
              },
            },
          },
        },
        {
          $project: {
            _id: 0,
            normal: 1,
            inProfit: 1,
            eighty: 1,
            max: 1,
            unrealizedProfit: 1,
            unrealizedProfitNet: 1,
            unrealizedProfitNetDeals: 1,
          },
        },
      ])
    }
    return await this.dcaDealsDb.aggregate<{
      normal: number
      inProfit: number
      eighty: number
      max: number
    }>([
      {
        $match: {
          userId,
          //@ts-ignore
          isDeleted: { $ne: true },
          //@ts-ignore
          paperContext: paperContext ? { $eq: true } : { $ne: true },
          status: DCADealStatusEnum.open,
          type: terminal
            ? { $eq: DCATypeEnum.terminal }
            : {
                //@ts-ignore
                $nin: [DCATypeEnum.terminal],
              },
          //@ts-ignore
          $or: [
            ...(type === BotType.hedgeDca
              ? [{ parentBotId: { $ne: null } }]
              : [
                  { parentBotId: { $exists: false } },
                  { parentBotId: { $eq: null } },
                ]),
          ],
        },
      },
      {
        $project: {
          levelsRatio: {
            $divide: ['$levels.complete', '$levels.all'],
          },
          'stats.currentCount': 1,
          'stats.unrealizedProfit': { $ifNull: ['$stats.unrealizedProfit', 0] },
          'stats.unrealizedProfitNet': 1,
          all: '$levels.all',
        },
      },
      {
        $group: {
          _id: 'null',
          normal: {
            $sum: 1,
          },
          inProfit: {
            $sum: {
              $cond: [{ $eq: ['$stats.currentCount', 'profit'] }, 1, 0],
            },
          },
          eighty: {
            $sum: {
              $cond: [
                {
                  $and: [
                    {
                      $gte: ['$levelsRatio', 0.8],
                    },
                    {
                      $lt: ['$levelsRatio', 1],
                    },
                    {
                      $gt: ['$all', 1],
                    },
                  ],
                },
                1,
                0,
              ],
            },
          },
          max: {
            $sum: {
              $cond: [
                {
                  $and: [
                    {
                      $eq: ['$levelsRatio', 1],
                    },
                    {
                      $gt: ['$all', 1],
                    },
                  ],
                },
                1,
                0,
              ],
            },
          },
          unrealizedProfit: {
            $sum: '$stats.unrealizedProfit',
          },
          // Fee-inclusive (main-app spec 019 §5); see the combo branch.
          unrealizedProfitNet: {
            $sum: '$stats.unrealizedProfitNet',
          },
          unrealizedProfitNetDeals: {
            $sum: {
              $cond: [{ $isNumber: '$stats.unrealizedProfitNet' }, 1, 0],
            },
          },
        },
      },
      {
        $project: {
          _id: 0,
          normal: 1,
          inProfit: 1,
          eighty: 1,
          max: 1,
          unrealizedProfit: 1,
          unrealizedProfitNet: 1,
          unrealizedProfitNetDeals: 1,
        },
      },
    ])
  }
  public async getBotList(
    type = BotType.grid,
    userId: string,
    token: string,
    status?: BotStatusEnum[],
    paperContext?: boolean,
    all?: boolean,
    dataGridInput: DataGridFilterInput = {},
  ) {
    const result = await this.getBotListUnredacted(
      type,
      userId,
      status,
      paperContext,
      all,
      dataGridInput,
    )
    // `profitToday` is never maintained by the engine: compute it (#2043).
    await withProfitToday(type, userId, result)
    // The demo session lists the demo account's bots as that account.
    return token === 'demo' ? redactBotListResult(result) : result
  }

  private async getBotListUnredacted(
    type: BotType,
    userId: string,
    status?: BotStatusEnum[],
    paperContext?: boolean,
    all?: boolean,
    dataGridInput: DataGridFilterInput = {},
  ) {
    if (type === BotType.grid) {
      return await this.getGridBotList(
        userId,
        status,
        paperContext,
        dataGridInput,
      )
    }
    if (type === BotType.combo) {
      return await this.getComboBotList(
        userId,
        status,
        paperContext,
        all,
        dataGridInput,
      )
    }
    if (type === BotType.hedgeCombo) {
      return await this.getHedgeComboBotList(
        userId,
        status,
        paperContext,
        all,
        dataGridInput,
      )
    }
    if (type === BotType.hedgeDca) {
      return await this.getHedgeDcaBotList(
        userId,
        status,
        paperContext,
        all,
        dataGridInput,
      )
    }
    return await this.getDCABotList(
      userId,
      status,
      paperContext,
      all,
      dataGridInput,
    )
  }

  public async getDCABotSettings(
    userId: string,
    botId: string,
    shareId?: string,
  ) {
    const bot = await this.dcaBotDb.readData({
      $and: [
        {
          $or: [{ userId }, { shareId, share: { $eq: true } }],
        },
        { _id: botId as any, 'settings.type': { $ne: DCATypeEnum.terminal } },
        { isDeleted: { $ne: true } },
      ],
    })
    if (bot.status === StatusEnum.notok) {
      return bot
    }
    if (!bot.data.result) {
      return this.entityNotFound('Bot')
    }
    const data = convertDCABot(bot.data.result)
    return {
      status: StatusEnum.ok,
      data: {
        settings: data.settings,
        exchange: data.exchange,
        exchangeUUID: data.exchangeUUID,
        baseAsset: Array.from(data.symbol.values()).map((a) => a.baseAsset),
        quoteAsset: Array.from(data.symbol.values()).map((a) => a.quoteAsset),
        created: data.created,
        updated:
          data.status === BotStatusEnum.archive ||
          data.status === BotStatusEnum.closed
            ? data.updated
            : new Date(),
        vars:
          `${data.userId}` !== `${userId}`
            ? { list: [], paths: [] }
            : (data.vars ?? { list: [], paths: [] }),
      },
      reason: null,
    }
  }

  public async getComboBotSettings(
    userId: string,
    botId: string,
    shareId?: string,
  ) {
    const bot = await this.comboBotDb.readData({
      $and: [
        {
          $or: [{ userId }, { shareId, share: { $eq: true } }],
        },
        { _id: botId as any },
        { isDeleted: { $ne: true } },
      ],
    })
    if (bot.status === StatusEnum.notok) {
      return bot
    }
    if (!bot.data.result) {
      return this.entityNotFound('Bot')
    }
    const data = convertComboBot(bot.data.result)
    return {
      status: StatusEnum.ok,
      data: {
        settings: data.settings,
        exchange: data.exchange,
        exchangeUUID: data.exchangeUUID,
        baseAsset: Array.from(data.symbol.values()).map((a) => a.baseAsset),
        quoteAsset: Array.from(data.symbol.values()).map((a) => a.quoteAsset),
        created: data.created,
        updated:
          data.status === BotStatusEnum.archive ||
          data.status === BotStatusEnum.closed
            ? data.updated
            : new Date(),
        vars:
          `${data.userId}` !== `${userId}`
            ? { list: [], paths: [] }
            : (data.vars ?? { list: [], paths: [] }),
      },
      reason: null,
    }
  }

  public async getHedgeComboBotSettings(
    userId: string,
    botId: string,
    shareId?: string,
  ) {
    const bot = await hedgeComboBotDb.readData(
      {
        $and: [
          {
            $or: [{ userId }, { shareId, share: { $eq: true } }],
          },
          { _id: botId as any },
          { isDeleted: { $ne: true } },
        ],
      },
      {},
      { populate: 'bots' },
    )

    if (bot.status === StatusEnum.notok) {
      return bot
    }
    if (!bot.data.result) {
      return this.entityNotFound('Bot')
    }
    const _longBot = bot.data.result.bots.find(
      (b) => b.settings.strategy === StrategyEnum.long,
    )
    const _shortBot = bot.data.result.bots.find(
      (b) => b.settings.strategy === StrategyEnum.short,
    )
    const longBot = _longBot && convertComboBot(_longBot)
    if (!longBot) {
      return this.entityNotFound('Bot')
    }
    const shortBot = _shortBot && convertComboBot(_shortBot)
    if (!shortBot) {
      return this.entityNotFound('Bot')
    }
    const data = {
      long: {
        settings: longBot.settings,
        exchange: longBot.exchange,
        exchangeUUID: longBot.exchangeUUID,
        baseAsset: Array.from(longBot.symbol.values()).map((a) => a.baseAsset),
        quoteAsset: Array.from(longBot.symbol.values()).map(
          (a) => a.quoteAsset,
        ),
        created: longBot.created,
        updated:
          longBot.status === BotStatusEnum.archive ||
          longBot.status === BotStatusEnum.closed
            ? longBot.updated
            : new Date(),
        vars: userId !== bot.data.result.userId ? null : longBot.vars,
      },
      short: {
        settings: shortBot.settings,
        exchange: shortBot.exchange,
        exchangeUUID: shortBot.exchangeUUID,
        baseAsset: Array.from(shortBot.symbol.values()).map((a) => a.baseAsset),
        quoteAsset: Array.from(shortBot.symbol.values()).map(
          (a) => a.quoteAsset,
        ),
        created: shortBot.created,
        updated:
          shortBot.status === BotStatusEnum.archive ||
          shortBot.status === BotStatusEnum.closed
            ? shortBot.updated
            : new Date(),
        vars: userId !== bot.data.result.userId ? null : shortBot.vars,
      },
      sharedSettings: bot.data.result.sharedSettings,
      created: bot.data.result.created,
      updated: bot.data.result.updated,
    }
    return {
      status: StatusEnum.ok,
      data,
      reason: null,
    }
  }

  public async getHedgeDcaBotSettings(
    userId: string,
    botId: string,
    shareId?: string,
  ) {
    const bot = await hedgeDCABotDb.readData(
      {
        $and: [
          {
            $or: [{ userId }, { shareId, share: { $eq: true } }],
          },
          { _id: botId as any },
          { isDeleted: { $ne: true } },
        ],
      },
      {},
      { populate: 'bots' },
    )

    if (bot.status === StatusEnum.notok) {
      return bot
    }
    if (!bot.data.result) {
      return this.entityNotFound('Bot')
    }
    const _longBot = bot.data.result.bots.find(
      (b) => b.settings.strategy === StrategyEnum.long,
    )
    const _shortBot = bot.data.result.bots.find(
      (b) => b.settings.strategy === StrategyEnum.short,
    )
    const longBot = _longBot && convertComboBot(_longBot)
    if (!longBot) {
      return this.entityNotFound('Bot')
    }
    const shortBot = _shortBot && convertComboBot(_shortBot)
    if (!shortBot) {
      return this.entityNotFound('Bot')
    }
    const data = {
      long: {
        settings: longBot.settings,
        exchange: longBot.exchange,
        exchangeUUID: longBot.exchangeUUID,
        baseAsset: Array.from(longBot.symbol.values()).map((a) => a.baseAsset),
        quoteAsset: Array.from(longBot.symbol.values()).map(
          (a) => a.quoteAsset,
        ),
        created: longBot.created,
        updated:
          longBot.status === BotStatusEnum.archive ||
          longBot.status === BotStatusEnum.closed
            ? longBot.updated
            : new Date(),
        vars: userId !== bot.data.result.userId ? null : longBot.vars,
      },
      short: {
        settings: shortBot.settings,
        exchange: shortBot.exchange,
        exchangeUUID: shortBot.exchangeUUID,
        baseAsset: Array.from(shortBot.symbol.values()).map((a) => a.baseAsset),
        quoteAsset: Array.from(shortBot.symbol.values()).map(
          (a) => a.quoteAsset,
        ),
        created: shortBot.created,
        updated:
          shortBot.status === BotStatusEnum.archive ||
          shortBot.status === BotStatusEnum.closed
            ? shortBot.updated
            : new Date(),
        vars: userId !== bot.data.result.userId ? null : shortBot.vars,
      },
      sharedSettings: bot.data.result.sharedSettings,
    }
    return {
      status: StatusEnum.ok,
      data,
      reason: null,
    }
  }

  public async getGridBotSettings(
    userId: string,
    botId: string,
    shareId?: string,
  ) {
    const bot = await this.botDb.readData({
      $and: [
        {
          $or: [{ userId }, { shareId, share: { $eq: true } }],
        },
        { _id: botId as any },
        { isDeleted: { $ne: true } },
      ],
    })
    if (bot.status === StatusEnum.notok) {
      return bot
    }
    if (!bot.data.result) {
      return this.entityNotFound('Bot')
    }
    return {
      status: StatusEnum.ok,
      data: {
        settings: bot.data.result?.settings,
        exchange: bot.data.result?.exchange,
        exchangeUUID: bot.data.result?.exchangeUUID,
        baseAsset: bot.data.result?.symbol.baseAsset,
        quoteAsset: bot.data.result?.symbol.quoteAsset,
        created: bot.data.result?.created,
        updated:
          bot.data.result?.status === BotStatusEnum.archive ||
          bot.data.result.status === BotStatusEnum.closed
            ? bot.data.result?.updated
            : new Date(),
        vars:
          shareId && `${bot.data.result?.userId}` !== `${userId}`
            ? { list: [], paths: [] }
            : (bot.data.result?.vars ?? { list: [], paths: [] }),
      },
      reason: null,
    }
  }

  public async getPublicBotList(
    type: BotType,
    userId: string,
    status?: BotStatusEnum,
    paperContext?: boolean,
    page = 1,
  ) {
    const filter = {
      userId,
      status: status ? { $eq: status } : { $ne: status },
      paperContext: paperContext ? { $eq: true } : { $ne: true },
      isDeleted: { $ne: true },
    }
    const options = { skip: (page - 1) * PER_PAGE, limit: PER_PAGE }
    if (type === BotType.grid) {
      const request = await this.botDb.readData(
        filter,
        undefined,
        options,
        true,
        true,
      )
      if (request.status === StatusEnum.notok) {
        return request
      }
      return {
        status: StatusEnum.ok,
        reason: null,
        data: {
          page,
          totalPages: Math.ceil(request.data.count / PER_PAGE),
          totalResults: request.data.count,
          result: request.data.result.map((d) => {
            delete d.notEnoughBalance
            delete d.__v
            return d
          }),
        },
      }
    }
    if (type === BotType.combo) {
      const request = await this.comboBotDb.readData(
        filter,
        undefined,
        options,
        true,
        true,
      )
      if (request.status === StatusEnum.notok) {
        return request
      }
      return {
        status: StatusEnum.ok,
        reason: null,
        data: {
          page,
          totalPages: Math.ceil(request.data.count / PER_PAGE),
          totalResults: request.data.count,
          result: request.data.result.map((d) => {
            delete d.notEnoughBalance
            delete d.__v
            return convertComboBotToArray(d)
          }),
        },
      }
    }
    const request = await this.dcaBotDb.readData(
      filter,
      undefined,
      options,
      true,
      true,
    )
    if (request.status === StatusEnum.notok) {
      return request
    }
    return {
      status: StatusEnum.ok,
      reason: null,
      data: {
        page,
        totalPages: Math.ceil(request.data.count / PER_PAGE),
        totalResults: request.data.count,
        result: request.data.result.map((d) => {
          delete d.notEnoughBalance
          delete d.__v
          return convertDCABotToArray(d)
        }),
      },
    }
  }

  protected async checkBotPairsBySettings(
    exchange: ExchangeEnum,
    settings: DCABotSettings,
    pairs: ClearPairsSchema[],
  ): Promise<{ filtered: ClearPairsSchema[]; removed: ClearPairsSchema[] }> {
    const result: {
      filtered: ClearPairsSchema[]
      removed: ClearPairsSchema[]
    } = { filtered: pairs, removed: [] }
    if (
      settings.orderSizeType === OrderSizeTypeEnum.percFree ||
      settings.orderSizeType === OrderSizeTypeEnum.percTotal
    ) {
      return result
    }
    const exchangeInstance = this.ec.chooseExchangeFactory(exchange)
    if (exchangeInstance) {
      const prices = await exchangeInstance('', '').getAllPrices(true)
      if (prices && prices.status === StatusEnum.ok) {
        if (
          settings.strategy === StrategyEnum.long ||
          (settings.futures && !settings.coinm)
        ) {
          for (const p of pairs) {
            const price = prices.data.find((_p) => _p.pair === p.pair)
            if (price) {
              const minQuote = p.baseAsset.minAmount * price.price
              if (
                minQuote > +settings.baseOrderSize ||
                (settings.useDca && minQuote > +settings.orderSize) ||
                +settings.baseOrderSize < p.quoteAsset.minAmount ||
                (settings.useDca &&
                  +settings.orderSize < p.quoteAsset.minAmount)
              ) {
                result.removed.push(p)
                result.filtered = result.filtered.filter(
                  (f) => f.pair !== p.pair,
                )
              }
            }
          }
        }
        if (
          (settings.strategy === StrategyEnum.short && !settings.futures) ||
          settings.coinm
        ) {
          for (const p of pairs) {
            const price = prices.data.find((_p) => _p.pair === p.pair)
            if (price) {
              const minBase = p.quoteAsset.minAmount / price.price
              if (
                minBase > +settings.baseOrderSize ||
                (settings.useDca && minBase > +settings.orderSize) ||
                +settings.baseOrderSize < p.baseAsset.minAmount ||
                (settings.useDca && +settings.orderSize < p.baseAsset.minAmount)
              ) {
                result.removed.push(p)
                result.filtered = result.filtered.filter(
                  (f) => f.pair !== p.pair,
                )
              }
            }
          }
        }
      }
    }
    return result
  }

  public async checkPairs(
    exchange: ExchangeEnum,
    pairs: string[],
    pairsFromDb?: BaseReturn<{ result: ClearPairsSchema[] }>,
  ) {
    pairsFromDb =
      pairsFromDb ||
      (await this.pairsDb.readData(
        { exchange },
        {
          pair: 1,
          'baseAsset.name': 1,
          'baseAsset.minAmount': 1,
          'quoteAsset.name': 1,
          'quoteAsset.minAmount': 1,
        },
        {},
        true,
      ))
    if (!pairsFromDb.data?.result) {
      return {
        status: StatusEnum.notok as const,
        reason: 'Internal error. Please try again later',
        data: null,
      }
    }
    return {
      status: StatusEnum.ok as const,
      reason: null,
      data: pairs
        .map(
          (p) => findPairBySymbol(pairsFromDb?.data?.result ?? [], p) ?? null,
        )
        .filter((f) => f !== null) as ClearPairsSchema[],
    }
  }

  public async changeDCABotPairs(
    userId: string,
    botId?: string,
    botName?: string,
    pairsToChange?: {
      remove?: string[]
      add?: string[]
    },
    pairsToSet?: string[],
    pairsToSetMode?: PairsToSetMode,
    returnResult = false,
    botType: BotType.dca | BotType.combo = BotType.dca,
  ) {
    if (
      (pairsToChange &&
        ((!pairsToChange.add && !pairsToChange.remove) ||
          (!(pairsToChange.add ?? []).length &&
            !(pairsToChange.remove ?? []).length))) ||
      (pairsToSet && !pairsToSet.length)
    ) {
      return {
        status: StatusEnum.notok as const,
        reason: 'No pairs to change',
        data: null,
      }
    }
    const user = await this.userDb.readData({ _id: userId })
    if (!user || user.status === StatusEnum.notok) {
      return this.entityNotFound('User')
    }
    // Multi-coin combo bots share this path; their documents live in the
    // combo collection and save through `changeComboBot`.
    const botDb = (
      botType === BotType.combo ? this.comboBotDb : this.dcaBotDb
    ) as typeof this.dcaBotDb
    const bot = botId
      ? await botDb.readData({
          _id: botId,
          userId,
          isDeleted: { $ne: true },
        })
      : await botDb.readData({
          'settings.name': {
            $exists: true,
            $eq: botName,
          },
          userId,
          isDeleted: { $ne: true },
        })
    if (bot.status === StatusEnum.notok) {
      return bot
    }
    if (!bot.data || !bot.data.result) {
      return this.entityNotFound('Bot')
    }
    if (!bot.data.result.settings.useMulti) {
      return {
        status: StatusEnum.notok as const,
        reason: 'Pair update is not supported in single coin bots',
        data: null,
      }
    }
    // Spec 406 (the list sync validates through here with returnResult).
    if (!returnResult && followsList(bot.data.result)) {
      return {
        status: StatusEnum.notok as const,
        reason: FOLLOWING_LIST_REASON,
        data: null,
      }
    }
    let removed = 0
    let added = 0
    const pairsFromDb = await this.pairsDb.readData(
      { exchange: bot.data.result.exchange },
      {
        pair: 1,
        'baseAsset.name': 1,
        'baseAsset.minAmount': 1,
        'quoteAsset.name': 1,
        'quoteAsset.minAmount': 1,
      },
      {},
      true,
    )
    if (!pairsFromDb.data?.result) {
      return {
        status: StatusEnum.notok as const,
        reason: 'Internal error. Please try again later',
        data: null,
      }
    }
    const current: Set<string> = new Set()

    bot.data.result.settings.pair.forEach((p) => {
      const find = pairsFromDb.data.result.find((f) => f.pair === p)
      if (find) {
        current.add(`${find.baseAsset.name}_${find.quoteAsset.name}`)
      }
    })
    const previous = Array.from(current)
    if (pairsToSet) {
      if (pairsToSetMode === PairsToSetMode.replace || !pairsToSetMode) {
        pairsToSet.forEach((p) => {
          if (!current.has(p)) {
            current.add(p)
            added++
          }
        })
        for (const c of current) {
          if (!pairsToSet.includes(c)) {
            current.delete(c)
            removed++
          }
        }
      }
      if (pairsToSetMode === PairsToSetMode.add) {
        pairsToSet.forEach((p) => {
          if (!current.has(p)) {
            current.add(p)
            added++
          }
        })
      }
      if (pairsToSetMode === PairsToSetMode.remove) {
        pairsToSet.forEach((p) => {
          if (current.has(p)) {
            current.delete(p)
            removed++
          }
        })
      }
    } else if (pairsToChange) {
      ;(pairsToChange.remove ?? []).forEach((p) => {
        if (current.has(p)) {
          current.delete(p)
          removed++
        }
      })
      ;(pairsToChange.add ?? []).forEach((p) => {
        if (!current.has(p)) {
          current.add(p)
          added++
        }
      })
    }
    if (removed === 0 && added === 0) {
      return {
        status: StatusEnum.notok as const,
        reason: 'Nothing changed',
        data: null,
      }
    }
    let pairsBeforeSlice = Array.from(current)
    const notFound: string[] = []
    const notSupported: string[] = []
    pairsBeforeSlice = pairsBeforeSlice.filter((p) => {
      const [base, quote] = p.split('_')
      const symbol = Array.from(
        new Map(Object.entries(bot.data.result.symbol)).values(),
      ) as Symbols[]
      if (
        bot.data.result.settings.strategy === StrategyEnum.long ||
        (bot.data.result.settings.futures && !bot.data.result.settings.coinm)
      ) {
        if (quote !== symbol[0].quoteAsset) {
          notSupported.push(p)
          return false
        }
      }
      if (
        (!bot.data.result.settings.futures &&
          bot.data.result.settings.strategy === StrategyEnum.short) ||
        bot.data.result.settings.coinm
      ) {
        if (base !== symbol[0].baseAsset) {
          notSupported.push(p)
          return false
        }
      }
      return true
    })
    const checkBaseOrder = await this.checkBotPairsBySettings(
      bot.data.result.exchange,
      bot.data.result.settings,
      (
        await this.checkPairs(
          bot.data.result.exchange,
          pairsBeforeSlice,
          pairsFromDb,
        )
      )?.data ?? [],
    )
    if (checkBaseOrder.filtered.length === 0) {
      return {
        status: StatusEnum.notok as const,
        reason: "Pairs didn't pass settings check",
        data: null,
      }
    }

    const exchangeFormatPairs: string[] = []
    let pairsToSetInBot = checkBaseOrder.filtered
      .map((p) => `${p.baseAsset.name}_${p.quoteAsset.name}`)
      .filter((p) => {
        const [base, quote] = p.split('_')
        if (!base || !quote) {
          notFound.push(p)
          return false
        }
        const pair = pairsFromDb.data.result.find(
          (f) => f.baseAsset.name === base && f.quoteAsset.name === quote,
        )
        if (!pair) {
          notFound.push(p)
          return false
        }
        exchangeFormatPairs.push(pair.pair)
        return true
      })

    const sliced = pairsToSetInBot
    pairsToSetInBot = pairsToSetInBot
    if (
      !returnResult &&
      (notFound.length ||
        sliced.length ||
        checkBaseOrder.removed.length ||
        notSupported.length)
    ) {
      const msg = `Cannot set some pairs.${
        notSupported.length
          ? ` Not supported by the bot: ${notSupported.join(', ')}.`
          : ''
      }${notFound.length ? ` Not found: ${notFound.join(', ')}.` : ''}${
        checkBaseOrder.removed.length
          ? ` Order size smaller than pair minimum: ${checkBaseOrder.removed
              .map((r) => `${r.baseAsset.name}_${r.quoteAsset.name}`)
              .join(', ')}.`
          : ''
      }${
        sliced.length
          ? ` Hidden due to max pairs limit: ${sliced.join(', ')}.`
          : ''
      }`
      this.botEventDb.createData({
        botId: `${bot.data.result._id}`,
        botType,
        event: 'Warning',
        userId,
        paperContext: !!bot.data.result.paperContext,
        description: msg,
        type: MessageTypeEnum.warning,
      })
    }
    if (!pairsToSetInBot.length) {
      return {
        status: StatusEnum.notok as const,
        reason: 'No pairs to set',
        data: null,
      }
    }
    //@ts-ignore
    delete bot.data.result.settings._id
    if (!returnResult && botType === BotType.combo) {
      // Awaited, unlike the DCA save: a combo coin locks credits, and a
      // refusal (not enough credits, beta gate) must reach the caller.
      const saved = await this.changeComboBot(
        {
          id: `${bot.data.result._id}`,
          pair: exchangeFormatPairs,
        },
        userId,
        !!bot.data.result.paperContext,
      )
      if (!saved || saved.status === StatusEnum.notok) {
        return {
          status: StatusEnum.notok as const,
          reason: saved?.reason || 'Internal error. Please try again later',
          data: null,
        }
      }
    } else if (!returnResult) {
      this.changeDCABot(
        {
          ...bot.data.result.settings,
          pair: exchangeFormatPairs,
          id: `${bot.data.result._id}`,
          vars: bot.data.result.vars,
        },
        userId,
        !!bot.data.result.paperContext,
        false,
      )
    }

    return {
      status: StatusEnum.ok as const,
      reason: null,
      data: {
        removed,
        added,
        current: returnResult ? exchangeFormatPairs : pairsToSetInBot,
        previous,
      },
    }
  }

  @IdMute(mutex, (userId: string) => `${userId}checkBigAccount`)
  private async checkBigAccount(userId: string, action: 'add' | 'remove') {
    // Large account mode (main-app spec 019) recounts on the next read.
    LargeAccountService.getInstance().invalidate(userId)
    const user = await this.userDb.readData({ _id: userId })
    if (!user || !user.data?.result) {
      return
    }
    if (
      (action === 'add' && user.data.result.bigAccount) ||
      (action === 'remove' && !user.data.result.bigAccount)
    ) {
      return
    }
    const paperBots = await this.botDb.countData({
      userId,
      isDeleted: { $ne: true },
      paperContext: { $eq: true },
    })
    const paperDcaBots = await this.dcaBotDb.countData({
      userId,
      isDeleted: { $ne: true },
      paperContext: { $eq: true },
    })
    const paperComboBots = await this.comboBotDb.countData({
      userId,
      isDeleted: { $ne: true },
      paperContext: { $eq: true },
    })
    const bots = await this.botDb.countData({
      userId,
      isDeleted: { $ne: true },
      paperContext: { $ne: true },
    })
    const dcaBots = await this.dcaBotDb.countData({
      userId,
      isDeleted: { $ne: true },
      paperContext: { $ne: true },
    })
    const comboBots = await this.comboBotDb.countData({
      userId,
      isDeleted: { $ne: true },
      paperContext: { $ne: true },
    })
    const bigAccount =
      (bots.data?.result ?? 0) +
        (dcaBots.data?.result ?? 0) +
        (comboBots.data?.result ?? 0) >
        500 ||
      (paperBots.data?.result ?? 0) +
        (paperDcaBots.data?.result ?? 0) +
        (paperComboBots.data?.result ?? 0) >
        500
    await this.userDb.updateData({ _id: userId }, { $set: { bigAccount } })
  }

  public async createBot(
    userId: string,
    _settings: BotSettings & {
      baseAsset?: string
      quoteAsset?: string
      exchange: ExchangeEnum
      exchangeUUID: string
      vars?: BotVars
    },
    paperContext: boolean,
  ) {
    const { vars, ...rawSettings } = _settings
    const settings = applyGridFuturesConstraints(
      withVenueContractFlags(rawSettings, rawSettings.exchange),
    )
    if (
      (isPaper(settings.exchange) && !paperContext) ||
      (!isPaper(settings.exchange) && paperContext)
    ) {
      return {
        status: StatusEnum.notok,
        reason: 'Please switch to the correct context to create a bot',
        data: null,
      }
    }
    // Spec 430 §4 / §7: grid trailing rules and beta gate.
    const gridTrailRefusal = await gridTrailingRefusal(
      userId,
      paperContext,
      settings,
      null,
    )
    if (gridTrailRefusal) {
      return {
        status: StatusEnum.notok,
        reason: gridTrailRefusal,
        data: null,
      }
    }
    const user = await this.userDb.readData({ _id: userId })
    if (user.status === StatusEnum.notok) {
      return user
    }
    if (!user.data.result) {
      return this.entityNotFound('User')
    }
    // Resolve base/quote from the authoritative pairs collection rather than trusting the
    // client-supplied strings. Some clients flatten dash-delimited symbols (e.g. Coinbase
    // "SOL-EUR") into a malformed baseAsset "SOLEUR" with an empty quoteAsset, which then
    // fails order validation ("quoteAsset is required") and drops grid orders. The pair doc
    // is the source of truth (mirrors prepareDCABot/prepareComboBot).
    const pairDoc = await this.pairsDb.readData(
      { pair: settings.pair, exchange: settings.exchange },
      { 'baseAsset.name': 1, 'quoteAsset.name': 1 },
    )
    const resolvedPair = pairDoc.data?.result
    const baseAsset = resolvedPair?.baseAsset?.name || settings.baseAsset || ''
    const quoteAsset =
      resolvedPair?.quoteAsset?.name || settings.quoteAsset || ''
    const saveBotRequest = await this.botDb.createData({
      userId,
      status: BotStatusEnum.closed,
      // Spec 014 §3 — gates the new observed-fee resolution + feeByAsset
      // ledger in helper.ts:createTransaction to new grid bots only.
      flags: [BotFlags.feeByAsset],
      settings: { ...settings, updatedBudget: true, newBalance: true },
      exchange: settings.exchange,
      exchangeUUID: settings.exchangeUUID,
      initialPrice: 0,
      symbol: {
        symbol: settings.pair,
        baseAsset,
        quoteAsset,
      },
      levels: {
        active: {
          buy: 0,
          sell: 0,
        },
        all: {
          buy: 0,
          sell: 0,
        },
      },
      transactionsCount: {
        buy: 0,
        sell: 0,
      },
      workingShift: [],
      workingTimeNumber: 0,
      initialBalances: {
        base: 0,
        quote: 0,
      },
      currentBalances: {
        base: 0,
        quote: 0,
      },
      usdRate: 0,
      lastPrice: 0,
      lastUsdRate: 0,
      assets: {
        used: {
          base: 0,
          quote: 0,
        },
        required: {
          base: 0,
          quote: 0,
        },
      },
      profit: {
        total: 0,
        totalUsd: 0,
        freeTotal: 0,
        freeTotalUsd: 0,
        pureBase: 0,
        pureQuote: 0,
      },
      profitToday: {
        totalToday: 0,
        totalTodayUsd: 0,
        start: 0,
        end: 0,
      },
      uuid: v4(),
      paperContext,
      realInitialBalances: { base: 0, quote: 0 },
      position: {
        qty: 0,
        price: 0,
        side: PositionSide.LONG,
      },
      stats: {
        drawdownPercent: 0,
        runUpPercent: 0,
        timeInProfit: 0,
        timeInLoss: 0,
        trackTime: 0,
        timeCountStart: Date.now(),
        unrealizedProfit: 0,
        usage: 0,
        maxUsage: 0,
      },
      vars,
    })
    if (saveBotRequest.status === StatusEnum.ok) {
      await updateRelatedBotsInVar(vars?.list ?? [])
      this.checkBigAccount(userId, 'add')
      return {
        status: 'OK',
        reason: null,
        data: {
          botId: saveBotRequest.data._id,
        },
      }
    }
    return saveBotRequest
  }
  public async processInternalApiCall({ method, params }: BotServicePayload) {
    if (!method) {
      return
    }
    this.handleDebug(
      `${loggerPrefix} Bot host | Internal api call ${method} ${
        Array.isArray(params)
          ? params[params.length - 1] === 'ignore'
            ? ''
            : JSON.stringify(params)
          : 'no params'
      }`,
    )
    //@ts-ignore
    const fn = this[method]
    if (typeof fn === 'function') {
      return await fn.call(this, ...params)
    }
  }
  private getServiceType() {
    return bosServiceType === BotType.combo
      ? BotType.combo
      : bosServiceType === BotType.dca
        ? BotType.dca
        : bosServiceType === BotType.hedgeCombo
          ? BotType.hedgeCombo
          : bosServiceType === BotType.hedgeDca
            ? BotType.hedgeDca
            : BotType.grid
  }
  private getRabbitQueueName(type?: BotType) {
    const serviceType = type || this.getServiceType()
    return serviceType === BotType.combo
      ? BotServiceQueues.comboQueue
      : serviceType === BotType.grid
        ? BotServiceQueues.gridQueue
        : serviceType === BotType.hedgeCombo
          ? BotServiceQueues.hedgeComboQueue
          : serviceType === BotType.hedgeDca
            ? BotServiceQueues.hedgeDcaQueue
            : BotServiceQueues.dcaQueue
  }
  protected async callExternalBotService<R>(
    type: BotType | 'all' | 'allWithHedge',
    method: string,
    ignoreParamsInLog = false,
    ...payload: unknown[]
  ): Promise<R | null> {
    this.handleDebug(
      `${loggerPrefix} Bot client | Api call ${method} ${
        ignoreParamsInLog
          ? ''
          : Array.isArray(payload)
            ? JSON.stringify(payload)
            : 'no params'
      }`,
    )
    if (type === 'all') {
      await Promise.all(
        [BotType.combo, BotType.dca, BotType.grid].map(async (t) => {
          await this.rabbit.sendWithCallback<BotServicePayload, R>(
            this.getRabbitQueueName(t),
            { method, params: payload },
            botServiceRpcTimeoutMs,
          )
        }),
      )
      return [] as unknown as R
    }
    if (type === 'allWithHedge') {
      await Promise.all(
        [
          BotType.combo,
          BotType.dca,
          BotType.grid,
          BotType.hedgeCombo,
          BotType.hedgeDca,
        ].map(async (t) => {
          await this.rabbit.sendWithCallback<BotServicePayload, R>(
            this.getRabbitQueueName(t),
            { method, params: payload },
            botServiceRpcTimeoutMs,
          )
        }),
      )
      return [] as unknown as R
    }
    const result = await this.rabbit.sendWithCallback<BotServicePayload, R>(
      this.getRabbitQueueName(type),
      { method, params: payload },
      botServiceRpcTimeoutMs,
    )
    if (!result) {
      throw new Error(notAvailable)
    }
    return result.response
  }

  public async createDCABot(
    userId: string,
    _settings: CreateDCABotInput,
    paperContext: boolean,
    cb?: () => Promise<unknown>,
  ) {
    // Spec 347: a Signal Bot leg is created only inside its Signal Bot.
    if (_settings?.type === DCATypeEnum.signal) {
      return {
        status: StatusEnum.notok as const,
        reason: 'Signal Bots are created with createSignalBot',
        data: null,
      }
    }
    const preparedBot = await this.prepareDCABot(
      userId,
      _settings,
      paperContext,
    )
    if (preparedBot.status === StatusEnum.notok) {
      return preparedBot
    }
    if (!preparedBot.data) {
      return {
        status: StatusEnum.notok as const,
        reason: 'Cannot create bot',
        data: null,
      }
    }
    const numbersRefusal = this.botProtectionNumbersRefusal(
      {},
      preparedBot.data.settings,
      preparedBot.data.vars,
    )
    if (numbersRefusal) {
      return numbersRefusal
    }
    const splitError = profitSplitError(preparedBot.data.settings)
    if (splitError) {
      return {
        status: StatusEnum.notok as const,
        reason: splitError,
        data: null,
      }
    }
    const saveBotRequest = await this.dcaBotDb.createData(preparedBot.data)
    if (saveBotRequest.status === StatusEnum.ok) {
      if (cb) {
        await cb()
      }
      await updateRelatedBotsInVar(saveBotRequest?.data?.vars?.list ?? [])
      this.checkBigAccount(userId, 'add')
      const id = saveBotRequest.data._id.toString()
      if (preparedBot.data.settings.type === DCATypeEnum.terminal) {
        if (this.useBots) {
          await this.createNewBot(
            id,
            BotType.dca,
            userId,
            preparedBot.data.settings.exchange,
            saveBotRequest.data.uuid,
            [id, preparedBot.data.settings.exchange],
            (worker) => {
              worker.postMessage({
                do: 'method',
                botType: BotType.dca,
                botId: id,
                method: 'setStatus',
                args: [id, BotStatusEnum.open],
              })
            },
            paperContext,
            saveBotRequest.data.settings.type ?? DCATypeEnum.regular,
          )
        } else {
          this.callExternalBotService(
            BotType.dca,
            'changeStatus',
            false,
            userId,
            {
              status: BotStatusEnum.open,
              id,
              type: BotType.dca,
            },
            paperContext,
          )
        }
      }
      return {
        status: StatusEnum.ok as const,
        reason: null,
        data: {
          ...saveBotRequest.data,
          dealsInBot: { all: 0, active: 0 },
          deals: [],
          orders: [],
        },
      }
    }
    return saveBotRequest
  }

  /**
   * Spec 447. Splits an open terminal deal into new terminal deals that each
   * import one piece of its position (no exchange order).
   *
   * Every piece is checked before anything changes. The source deal is then
   * cancelled, which leaves its coins in place, and the pieces are created
   * once its bot has stopped, so the credits the source held are free for
   * them. A piece refused after that point is reported with what was created.
   */
  public async splitTerminalDeal(
    userId: string,
    sourceBotId: string,
    dealId: string,
    pieces: CreateDCABotInput[],
    paperContext: boolean,
    copyExits = false,
  ) {
    for (const [i, piece] of pieces.entries()) {
      const prepared = await this.prepareDCABot(userId, piece, paperContext)
      if (prepared.status === StatusEnum.notok) {
        return {
          status: StatusEnum.notok as const,
          reason: `Deal ${i + 1}: ${prepared.reason}`,
          data: null,
        }
      }
      if (!prepared.data) {
        return {
          status: StatusEnum.notok as const,
          reason: `Deal ${i + 1}: cannot create the deal`,
          data: null,
        }
      }
      const numbersRefusal = this.botProtectionNumbersRefusal(
        {},
        prepared.data.settings,
        prepared.data.vars,
      )
      if (numbersRefusal) {
        return numbersRefusal
      }
    }
    const cancelled = await this.closeDCADeal(
      userId,
      sourceBotId,
      dealId,
      CloseDCATypeEnum.cancel,
      true,
      paperContext,
      DCACloseTriggerEnum.auto,
    )
    if (cancelled?.status === StatusEnum.notok) {
      return {
        status: StatusEnum.notok as const,
        reason: cancelled.reason || 'Could not close the deal to split it',
        data: null,
      }
    }
    for (let wait = 0; wait < 40; wait++) {
      const source = await this.dcaBotDb.readData(
        { _id: sourceBotId },
        { status: 1 },
      )
      if (source.data?.result?.status === BotStatusEnum.closed) {
        break
      }
      await utils.sleep(500)
    }
    const created: string[] = []
    // The split request on the source deal: which deals took its place and
    // whether they were asked to copy its TP/SL. Its close is recorded apart.
    const recordSplit = () =>
      this.recordChangeTrail({
        userId,
        botId: sourceBotId,
        botType: BotType.dca,
        dealId,
        scope: 'deal',
        action: 'split_deal',
        actor: resolveChangeTrailActor(null),
        changes: [
          {
            path: 'split',
            before: null,
            after: {
              requested: pieces.length,
              created: [...created],
              copyExits,
            },
          },
        ],
        paperContext,
      })
    for (const [i, piece] of pieces.entries()) {
      const result = await this.createDCABot(userId, piece, paperContext)
      if (result.status === StatusEnum.notok || !result.data) {
        recordSplit()
        this.handleWarn(
          `${loggerPrefix} Split of deal ${dealId} stopped at piece ${i + 1}/${pieces.length}: ${result.reason}. Created: ${created.join(', ')}`,
        )
        return {
          status: StatusEnum.notok as const,
          reason: `The split stopped at deal ${i + 1} of ${pieces.length}: ${result.reason}. ${created.length} new deal(s) were created; the rest of the position has no deal managing it.`,
          data: created,
        }
      }
      created.push(`${result.data._id}`)
    }
    recordSplit()
    return { status: StatusEnum.ok as const, reason: null, data: created }
  }

  protected async prepareDCABot(
    userId: string,
    _settings: DCABotSettings & {
      baseAsset?: string[]
      quoteAsset?: string[]
      exchange: ExchangeEnum
      exchangeUUID: string
      uuid?: string
      vars?: BotVars | null
      pairSource?: BotPairSource | null
    },
    paperContext: boolean,
  ) {
    // Spec 044 beta gate.
    await coerceBaseFundingSetting(userId, _settings)
    // Spec 408 §12 beta gate.
    const trailRefusal = await trailingSettingsRefusal(
      userId,
      paperContext,
      _settings,
      null,
      false,
    )
    if (trailRefusal) {
      return {
        status: StatusEnum.notok as const,
        reason: trailRefusal,
        data: null,
      }
    }
    // The bot uuid is the key a webhook signal is routed by, so the server
    // mints it: a uuid supplied with the settings is dropped, never stored.
    const { vars, pairSource, uuid: _suppliedUuid, ...rest } = _settings
    // Same invariant as changeDCABot: a bot that scales DCA on atr/adr needs
    // the startDca indicator that prices its ladder, or it can never open a
    // deal. Seed it at creation so no client can produce one without. Bug #463.
    const sourced = prepareIndicatorSources(
      ensureDynamicArIndicator(withVenueContractFlags(rest, rest.exchange)),
      rest.exchange,
      filterIndicatorIntervalsByExchange,
    )
    if (sourced.reason) {
      return {
        status: StatusEnum.notok as const,
        reason: sourced.reason,
        data: null,
      }
    }
    const settings = sourced.settings
    // Spec 139 §7 / §2.3.3.
    const singlePositionError = singlePositionSettingsError(settings)
    if (singlePositionError) {
      return {
        status: StatusEnum.notok as const,
        reason: singlePositionError,
        data: null,
      }
    }
    if (
      (isPaper(settings.exchange) && !paperContext) ||
      (!isPaper(settings.exchange) && paperContext)
    ) {
      return {
        status: StatusEnum.notok as const,
        reason: 'Please switch to the correct context to create a bot',
        data: null,
      }
    }
    const user = await this.userDb.readData({ _id: userId })
    if (user.status === StatusEnum.notok) {
      return user
    }
    if (!user.data.result) {
      return this.entityNotFound('User')
    }
    const type = settings.type || DCATypeEnum.regular
    const symbols: Map<string, Symbols> = new Map()
    const assets: { used: MultiAssets; required: MultiAssets } = {
      used: { base: new Map(), quote: new Map() },
      required: { base: new Map(), quote: new Map() },
    }
    const initialBalances: MultiAssets = { base: new Map(), quote: new Map() }
    const currentBalances: MultiAssets = { base: new Map(), quote: new Map() }
    const usdRate: Map<string, number> = new Map()
    const lastUsdRate: Map<string, number> = new Map()
    const lastPrice: Map<string, number> = new Map()
    const pairs = await this.pairsDb.readData(
      { pair: { $in: settings.pair }, exchange: settings.exchange },
      {},
      {},
      true,
    )
    settings.pair.forEach((p) => {
      const base =
        pairs.data?.result.find((_p) => _p.pair === p)?.baseAsset.name ||
        settings.baseAsset?.find((a) => p.startsWith(a))
      const quote =
        pairs.data?.result.find((_p) => _p.pair === p)?.quoteAsset.name ||
        settings.quoteAsset?.find((a) => p.endsWith(a))
      if (base) {
        assets.used.base.set(base, 0)
        assets.required.base.set(base, 0)
        initialBalances.base.set(base, 0)
        currentBalances.base.set(base, 0)
      }
      if (quote) {
        assets.used.quote.set(quote, 0)
        assets.required.quote.set(quote, 0)
        initialBalances.quote.set(quote, 0)
        currentBalances.quote.set(quote, 0)
      }
      symbols.set(p, {
        symbol: p,
        baseAsset: base ?? '',
        quoteAsset: quote ?? '',
      })
      usdRate.set(p, 0)
      lastUsdRate.set(p, 0)
      lastPrice.set(p, 0)
    })

    return {
      status: StatusEnum.ok as const,
      reason: null,
      data: {
        userId,
        uuid: v4(),
        status: BotStatusEnum.closed,
        settings: { ...settings, type },
        exchange: settings.exchange,
        exchangeUUID: settings.exchangeUUID,
        symbol: symbols,
        workingShift: [],
        workingTimeNumber: 0,
        initialBalances,
        currentBalances,
        usdRate,
        lastPrice,
        lastUsdRate,
        assets,
        profit: {
          total: 0,
          totalUsd: 0,
          freeTotal: 0,
          freeTotalUsd: 0,
          pureBase: 0,
          pureQuote: 0,
        },
        profitToday: {
          totalToday: 0,
          totalTodayUsd: 0,
          start: 0,
          end: 0,
        },
        deals: {
          active: 0,
          all: 0,
        },
        usage: {
          current: {
            base: 0,
            quote: 0,
          },
          max: {
            base: 0,
            quote: 0,
          },
          maxUsd: 0,
          currentUsd: 0,
          relative: 0,
        },
        paperContext,
        flags: [BotFlags.newBaseProfit],
        vars,
        ...(pairSource ? { pairSource } : {}),
      },
    }
  }

  protected async prepareComboBot(
    userId: string,
    _settings: CreateComboBotInput,
    paperContext: boolean,
  ) {
    // Spec 044 beta gate.
    await coerceBaseFundingSetting(userId, _settings)
    // Spec 408 §12 beta gate.
    const trailRefusal = await trailingSettingsRefusal(
      userId,
      paperContext,
      _settings,
      null,
      true,
    )
    if (trailRefusal) {
      return {
        status: StatusEnum.notok as const,
        reason: trailRefusal,
        data: null,
      }
    }
    // Combo settings extend DCA settings and comboHelper extends dcaHelper, so
    // the atr/adr ladder — and its silent-no-deal failure — applies here too.
    const { vars, pairSource, ...rest } = _settings
    // Spec 419: normalise and check indicator data sources.
    const sourced = prepareIndicatorSources(
      ensureDynamicArIndicator(withVenueContractFlags(rest, rest.exchange)),
      rest.exchange,
      filterIndicatorIntervalsByExchange,
    )
    if (sourced.reason) {
      return {
        status: StatusEnum.notok as const,
        reason: sourced.reason,
        data: null,
      }
    }
    const settings = sourced.settings
    // Spec 139 §2.4: combo bots do not take single position.
    delete settings.singlePosition
    delete settings.maxPositionEntries
    // Spec 408 §12.1: the engine trails only on a stored opt-in.
    delete settings.comboTrailOptIn
    const optIn = await comboTrailOptIn(userId, paperContext, settings, null)
    if (optIn !== undefined) settings.comboTrailOptIn = optIn
    if (
      (isPaper(settings.exchange) && !paperContext) ||
      (!isPaper(settings.exchange) && paperContext)
    ) {
      return {
        status: StatusEnum.notok as const,
        reason: 'Please switch to the correct context to create a bot',
        data: null,
      }
    }
    const user = await this.userDb.readData({ _id: userId })
    if (user.status === StatusEnum.notok) {
      return user
    }
    if (!user.data.result) {
      return this.entityNotFound('User')
    }
    const type = settings.type || DCATypeEnum.regular
    const symbols: Map<string, Symbols> = new Map()
    const assets: { used: MultiAssets; required: MultiAssets } = {
      used: { base: new Map(), quote: new Map() },
      required: { base: new Map(), quote: new Map() },
    }
    const initialBalances: MultiAssets = { base: new Map(), quote: new Map() }
    const currentBalances: MultiAssets = { base: new Map(), quote: new Map() }
    const usdRate: Map<string, number> = new Map()
    const lastUsdRate: Map<string, number> = new Map()
    const lastPrice: Map<string, number> = new Map()
    const pairs = await this.pairsDb.readData(
      { pair: { $in: settings.pair }, exchange: settings.exchange },
      {},
      {},
      true,
    )
    settings.pair.forEach((p) => {
      const base =
        pairs.data?.result.find((_p) => _p.pair === p)?.baseAsset.name ||
        settings.baseAsset?.find((a) => p.startsWith(a))
      const quote =
        pairs.data?.result.find((_p) => _p.pair === p)?.quoteAsset.name ||
        settings.quoteAsset?.find((a) => p.endsWith(a))
      if (base) {
        assets.used.base.set(base, 0)
        assets.required.base.set(base, 0)
        initialBalances.base.set(base, 0)
        currentBalances.base.set(base, 0)
      }
      if (quote) {
        assets.used.quote.set(quote, 0)
        assets.required.quote.set(quote, 0)
        initialBalances.quote.set(quote, 0)
        currentBalances.quote.set(quote, 0)
      }
      symbols.set(p, {
        symbol: p,
        baseAsset: base ?? '',
        quoteAsset: quote ?? '',
      })
      usdRate.set(p, 0)
      lastUsdRate.set(p, 0)
      lastPrice.set(p, 0)
    })
    const flags: string[] = [BotFlags.newMinTp]
    if (settings.exchange === ExchangeEnum.kucoin) {
      flags.push(BotFlags.kucoinNewFee)
    }
    return {
      status: StatusEnum.ok as const,
      reason: null,
      data: {
        userId,
        uuid: v4(),
        status: BotStatusEnum.closed,
        settings: { ...settings, type, newBalance: true },
        exchange: settings.exchange,
        exchangeUUID: settings.exchangeUUID,
        symbol: symbols,
        workingShift: [],
        workingTimeNumber: 0,
        initialBalances,
        currentBalances,
        usdRate,
        lastPrice,
        lastUsdRate,
        assets,
        profit: {
          total: 0,
          totalUsd: 0,
          freeTotal: 0,
          freeTotalUsd: 0,
          pureBase: 0,
          pureQuote: 0,
        },
        profitToday: {
          totalToday: 0,
          totalTodayUsd: 0,
          start: 0,
          end: 0,
        },
        deals: {
          active: 0,
          all: 0,
        },
        usage: {
          current: {
            base: 0,
            quote: 0,
          },
          max: {
            base: 0,
            quote: 0,
          },
          currentUsd: 0,
          maxUsd: 0,
          relative: 0,
        },
        paperContext,
        dealsStatsForBot: [],
        useAssets: true,
        flags,
        vars,
        ...(pairSource ? { pairSource } : {}),
      },
    }
  }

  public removeNullableValuesFromSettings(
    settings: ComboBotSettings,
  ): ComboBotSettings
  public removeNullableValuesFromSettings(
    settings: DCABotSettings,
  ): DCABotSettings
  public removeNullableValuesFromSettings(
    settings: DCABotSettings | ComboBotSettings,
  ): DCABotSettings | ComboBotSettings {
    for (const key of Object.keys(settings)) {
      const k = key as keyof typeof settings
      if (
        (settings[k] === undefined || settings[k] === null) &&
        k !== 'indicators' &&
        k !== 'dcaCustom' &&
        k !== 'multiTp' &&
        k !== 'multiSl'
      ) {
        delete settings[k]
      }
      if (k === 'indicators') {
        settings[k] = settings[k].map((i: SettingsIndicators) => {
          for (const iKey of Object.keys(i)) {
            const ik = iKey as keyof SettingsIndicators
            if (i[ik] === undefined || i[ik] === null) {
              delete i[ik]
            }
          }
          return i
        })
      }
      if (k === 'dcaCustom') {
        settings[k] = (settings[k] ?? []).map((i: DCACustom) => {
          for (const iKey of Object.keys(i)) {
            const ik = iKey as keyof DCACustom
            if (i[ik] === undefined || i[ik] === null) {
              delete i[ik]
            }
          }
          return i
        })
      }
      if (k === 'multiTp' || k === 'multiSl') {
        settings[k] = (settings[k] ?? []).map((i: MultiTP) => {
          for (const iKey of Object.keys(i)) {
            const ik = iKey as keyof MultiTP
            if (i[ik] === undefined || i[ik] === null) {
              delete i[ik]
            }
          }
          return i
        })
      }
    }
    return settings
  }

  public async createComboBot(
    userId: string,
    settings: CreateComboBotInput,
    paperContext: boolean,
  ) {
    const preparedBot = await this.prepareComboBot(
      userId,
      settings,
      paperContext,
    )
    if (preparedBot.status === StatusEnum.notok) {
      return preparedBot
    }
    if (!preparedBot.data) {
      return {
        status: StatusEnum.notok as const,
        reason: 'Cannot create bot',
        data: null,
      }
    }
    const numbersRefusal = this.botProtectionNumbersRefusal(
      {},
      preparedBot.data.settings,
      preparedBot.data.vars,
    )
    if (numbersRefusal) {
      return numbersRefusal
    }
    const tpFloorRefusal = this.comboTpFloorRefusal(
      {},
      preparedBot.data.settings,
      preparedBot.data.vars,
    )
    if (tpFloorRefusal) {
      return tpFloorRefusal
    }
    const saveBotRequest = await this.comboBotDb.createData(preparedBot.data)
    if (saveBotRequest.status === StatusEnum.ok) {
      await updateRelatedBotsInVar(saveBotRequest?.data?.vars?.list ?? [])

      this.checkBigAccount(userId, 'add')
      return {
        status: StatusEnum.ok as const,
        reason: null,
        data: {
          ...saveBotRequest.data,
          dealsInBot: { all: 0, active: 0 },
          deals: [],
          orders: [],
        },
      }
    }
    return saveBotRequest
  }
  public async createHedgeComboBot(
    userId: string,
    settings: {
      long: CreateComboBotInput
      short: CreateComboBotInput
      sharedSettings?: HedgeBotSettings
    },
    paperContext: boolean,
  ) {
    const preparedLongBot = await this.prepareComboBot(
      userId,
      settings.long,
      paperContext,
    )
    if (preparedLongBot.status === StatusEnum.notok) {
      return preparedLongBot
    }
    if (!preparedLongBot.data) {
      return {
        status: StatusEnum.notok,
        reason: 'Cannot create bot',
        data: null,
      }
    }
    const preparedShortBot = await this.prepareComboBot(
      userId,
      settings.short,
      paperContext,
    )
    if (preparedShortBot.status === StatusEnum.notok) {
      return preparedShortBot
    }
    if (!preparedShortBot.data) {
      return {
        status: StatusEnum.notok,
        reason: 'Cannot create bot',
        data: null,
      }
    }
    {
      const skip = {
        skipSl: !!settings.sharedSettings?.useSl,
        skipTp: !!settings.sharedSettings?.useTp,
      }
      const numbersRefusal =
        this.botProtectionNumbersRefusal(
          {},
          preparedLongBot.data.settings,
          preparedLongBot.data.vars,
          skip,
          'Long bot',
        ) ??
        this.botProtectionNumbersRefusal(
          {},
          preparedShortBot.data.settings,
          preparedShortBot.data.vars,
          skip,
          'Short bot',
        ) ??
        this.botProtectionNumbersRefusal(
          {},
          settings.sharedSettings,
          null,
          {},
          'Hedge',
        )
      if (numbersRefusal) {
        return numbersRefusal
      }
    }
    if (settings.sharedSettings?.useTp) {
      preparedLongBot.data.flags.push(BotFlags.externalTp)
      preparedShortBot.data.flags.push(BotFlags.externalTp)
    }
    if (settings.sharedSettings?.useSl) {
      preparedLongBot.data.flags.push(BotFlags.externalSl)
      preparedShortBot.data.flags.push(BotFlags.externalSl)
    }
    const saveLongBotRequest = await this.comboBotDb.createData(
      preparedLongBot.data,
    )
    if (saveLongBotRequest.status === StatusEnum.ok) {
      const saveShortBotRequest = await this.comboBotDb.createData(
        preparedShortBot.data,
      )
      if (saveShortBotRequest.status === StatusEnum.ok) {
        const saveHedgeBotResult = await hedgeComboBotDb.createData({
          sharedSettings: settings.sharedSettings,
          symbol: combineMaps(
            preparedLongBot.data.symbol,
            preparedShortBot.data.symbol,
          ),
          bots: [saveLongBotRequest.data._id, saveShortBotRequest.data._id],
          userId,
          uuid: v4(),
          status: BotStatusEnum.closed,
          workingShift: [],
          initialBalances: {
            long: preparedLongBot.data.initialBalances,
            short: preparedShortBot.data.initialBalances,
          },
          currentBalances: {
            long: preparedLongBot.data.currentBalances,
            short: preparedShortBot.data.currentBalances,
          },
          assets: {
            long: preparedLongBot.data.assets,
            short: preparedShortBot.data.assets,
          },
          profit: {
            total: 0,
            totalUsd: 0,
            freeTotal: 0,
            freeTotalUsd: 0,
            pureBase: 0,
            pureQuote: 0,
          },
          paperContext,
          flags: [
            ...new Set([
              ...preparedLongBot.data.flags,
              ...preparedShortBot.data.flags,
            ]),
          ],
        })
        if (saveHedgeBotResult.status === StatusEnum.notok) {
          await this.comboBotDb.deleteData({
            _id: `${saveLongBotRequest.data._id}`,
          })
          await this.comboBotDb.deleteData({
            _id: `${saveShortBotRequest.data._id}`,
          })
          return saveHedgeBotResult
        }
        await this.comboBotDb.updateManyData(
          {
            _id: {
              $in: [saveLongBotRequest.data._id, saveShortBotRequest.data._id],
            },
          },
          { $set: { parentBotId: `${saveHedgeBotResult.data._id}` } },
        )
        this.checkBigAccount(userId, 'add')
        return {
          status: StatusEnum.ok,
          reason: null,
          data: {
            ...saveHedgeBotResult.data,
            dealsInBot: { all: 0, active: 0 },
            deals: [],
            orders: [],
          },
        }
      }
      await this.comboBotDb.deleteData({
        _id: `${saveLongBotRequest.data._id}`,
      })
      return saveShortBotRequest
    }
    return saveLongBotRequest
  }
  public async createHedgeDcaBot(
    userId: string,
    settings: {
      long: CreateComboBotInput
      short: CreateComboBotInput
      sharedSettings?: HedgeBotSettings
    },
    paperContext: boolean,
    /** Spec 347: a Signal Bot container. Only `createSignalBot` passes it. */
    container?: {
      kind: HedgeBotKind
      signalSettings?: SignalBotSettings
      /** Encrypted (`sealSignalSecret`). */
      signalSecret?: string
    },
  ) {
    // Spec 139 §2.4: one position per side of a hedge bot is follow-up
    // work — a leg never runs as a single-position bot.
    for (const leg of [settings.long, settings.short]) {
      delete leg.singlePosition
      delete leg.maxPositionEntries
    }
    // Spec 347: Signal Bot legs exist only inside a Signal Bot, and a Signal
    // Bot's legs are only Signal Bot legs.
    {
      const signalLegs = [settings.long, settings.short].filter(
        (l) => l?.type === DCATypeEnum.signal,
      ).length
      if (
        (container?.kind === 'signal' && signalLegs !== 2) ||
        (container?.kind !== 'signal' && signalLegs > 0)
      ) {
        return {
          status: StatusEnum.notok as const,
          reason: 'Signal Bots are created with createSignalBot',
          data: null,
        }
      }
    }
    const preparedLongBot = await this.prepareDCABot(
      userId,
      settings.long,
      paperContext,
    )
    if (preparedLongBot.status === StatusEnum.notok) {
      return preparedLongBot
    }
    if (!preparedLongBot.data) {
      return {
        status: StatusEnum.notok,
        reason: 'Cannot create bot',
        data: null,
      }
    }
    const preparedShortBot = await this.prepareDCABot(
      userId,
      settings.short,
      paperContext,
    )
    if (preparedShortBot.status === StatusEnum.notok) {
      return preparedShortBot
    }
    if (!preparedShortBot.data) {
      return {
        status: StatusEnum.notok,
        reason: 'Cannot create bot',
        data: null,
      }
    }
    {
      const skip = {
        skipSl: !!settings.sharedSettings?.useSl,
        skipTp: !!settings.sharedSettings?.useTp,
      }
      const numbersRefusal =
        this.botProtectionNumbersRefusal(
          {},
          preparedLongBot.data.settings,
          preparedLongBot.data.vars,
          skip,
          'Long bot',
        ) ??
        this.botProtectionNumbersRefusal(
          {},
          preparedShortBot.data.settings,
          preparedShortBot.data.vars,
          skip,
          'Short bot',
        ) ??
        this.botProtectionNumbersRefusal(
          {},
          settings.sharedSettings,
          null,
          {},
          'Hedge',
        )
      if (numbersRefusal) {
        return numbersRefusal
      }
    }
    if (settings.sharedSettings?.useTp) {
      preparedLongBot.data.flags.push(BotFlags.externalTp)
      preparedShortBot.data.flags.push(BotFlags.externalTp)
    }
    if (settings.sharedSettings?.useSl) {
      preparedLongBot.data.flags.push(BotFlags.externalSl)
      preparedShortBot.data.flags.push(BotFlags.externalSl)
    }
    const saveLongBotRequest = await this.dcaBotDb.createData(
      preparedLongBot.data,
    )
    if (saveLongBotRequest.status === StatusEnum.ok) {
      const saveShortBotRequest = await this.dcaBotDb.createData(
        preparedShortBot.data,
      )
      if (saveShortBotRequest.status === StatusEnum.ok) {
        const saveHedgeBotResult = await hedgeDCABotDb.createData({
          sharedSettings: settings.sharedSettings,
          ...(container ?? {}),
          symbol: combineMaps(
            preparedLongBot.data.symbol,
            preparedShortBot.data.symbol,
          ),
          bots: [saveLongBotRequest.data._id, saveShortBotRequest.data._id],
          userId,
          uuid: v4(),
          status: BotStatusEnum.closed,
          workingShift: [],
          initialBalances: {
            long: preparedLongBot.data.initialBalances,
            short: preparedShortBot.data.initialBalances,
          },
          currentBalances: {
            long: preparedLongBot.data.currentBalances,
            short: preparedShortBot.data.currentBalances,
          },
          assets: {
            long: preparedLongBot.data.assets,
            short: preparedShortBot.data.assets,
          },
          profit: {
            total: 0,
            totalUsd: 0,
            freeTotal: 0,
            freeTotalUsd: 0,
            pureBase: 0,
            pureQuote: 0,
          },
          paperContext,
          flags: [
            ...new Set([
              ...preparedLongBot.data.flags,
              ...preparedShortBot.data.flags,
            ]),
          ],
        })
        if (saveHedgeBotResult.status === StatusEnum.notok) {
          await this.dcaBotDb.deleteData({
            _id: `${saveLongBotRequest.data._id}`,
          })
          await this.dcaBotDb.deleteData({
            _id: `${saveShortBotRequest.data._id}`,
          })
          return saveHedgeBotResult
        }
        await this.dcaBotDb.updateManyData(
          {
            _id: {
              $in: [saveLongBotRequest.data._id, saveShortBotRequest.data._id],
            },
          },
          { $set: { parentBotId: `${saveHedgeBotResult.data._id}` } },
        )
        this.checkBigAccount(userId, 'add')
        return {
          status: StatusEnum.ok,
          reason: null,
          data: {
            ...saveHedgeBotResult.data,
            dealsInBot: { all: 0, active: 0 },
            deals: [],
            orders: [],
          },
        }
      }
      await this.dcaBotDb.deleteData({
        _id: `${saveLongBotRequest.data._id}`,
      })
      return saveShortBotRequest
    }
    return saveLongBotRequest
  }
  /**
   * Spec 347: create a Signal Bot — a hedge DCA container (`kind: signal`)
   * whose two legs mirror one settings block, long and short.
   */
  public async createSignalBot(
    userId: string,
    input: SignalBotInput,
    paperContext: boolean,
  ) {
    const error = signalBotInputError(input)
    if (error) {
      return { status: StatusEnum.notok as const, reason: error, data: null }
    }
    const futures = !!input.settings.futures
    const secret = newSignalSecret()
    const created = await this.createHedgeDcaBot(
      userId,
      {
        long: buildSignalLegSettings(
          input,
          StrategyEnum.long,
        ) as unknown as CreateComboBotInput,
        short: buildSignalLegSettings(
          input,
          StrategyEnum.short,
        ) as unknown as CreateComboBotInput,
      },
      paperContext,
      {
        kind: 'signal',
        signalSettings: resolveSignalSettings(input.signalSettings, futures),
        signalSecret: sealSignalSecretLocal(secret),
      },
    )
    if (created.status === StatusEnum.ok && created.data) {
      // The bot id exists now: upgrade the local form to the host's sealed
      // form at once, rather than leaving it until the secret is first read.
      await this.ensureSignalSecret(`${created.data._id}`)
      // The owner's create answer carries the secret in clear (for the
      // alert message), never the stored ciphertext.
      ;(created.data as { signalSecret?: string }).signalSecret = secret
    }
    return created
  }

  /**
   * Spec 347: save a Signal Bot. The form is mirrored into both legs again;
   * exchange and account never change.
   */
  public async changeSignalBot(
    userId: string,
    input: Omit<SignalBotInput, 'exchange' | 'exchangeUUID'> & {
      id: string
      exchange?: ExchangeEnum
      exchangeUUID?: string
    },
    paperContext: boolean,
  ) {
    const stored = await hedgeDCABotDb.readData(
      {
        _id: input.id,
        userId,
        kind: 'signal',
        paperContext: paperContext ? { $eq: true } : { $ne: true },
        isDeleted: { $ne: true },
      },
      {},
      { populate: 'bots' },
    )
    if (stored.status === StatusEnum.notok) return stored
    if (!stored.data.result) return this.entityNotFound('Bot')
    const legs = (stored.data.result.bots ??
      []) as unknown as ClearDCABotSchema[]
    const long = legs.find((b) => b.settings?.strategy === StrategyEnum.long)
    const short = legs.find((b) => b.settings?.strategy === StrategyEnum.short)
    if (!long || !short) {
      return {
        status: StatusEnum.notok as const,
        reason: 'Signal Bot is missing a leg',
        data: null,
      }
    }
    // Spec 347: pairs come from the signal. A save keeps the pairs the legs
    // already hold; the form edits the filters, not the pair list.
    const heldPairs = [long.settings.pair].flat().filter(Boolean)
    const storedQuote = stored.data.result.signalSettings?.quoteFilter ?? []
    const full: SignalBotInput = {
      ...input,
      pair: heldPairs,
      exchange: long.exchange,
      exchangeUUID: long.exchangeUUID,
      // A save that does not send the quote keeps the stored one.
      signalSettings: {
        ...(input.signalSettings ?? {}),
        quoteFilter: input.signalSettings?.quoteFilter ?? storedQuote,
      },
    }
    // A bot saved before the quote currency was asked for may keep none.
    const error = signalBotInputError(full, {
      requireQuote: !!storedQuote.length,
    })
    if (error) {
      return { status: StatusEnum.notok as const, reason: error, data: null }
    }
    const leg = (strategy: StrategyEnum, id: string) => {
      const {
        exchange: _e,
        exchangeUUID: _u,
        baseAsset: _b,
        quoteAsset: _q,
        vars,
        pair,
        ...settings
      } = buildSignalLegSettings(full, strategy)
      return {
        ...settings,
        // A leg with no pair yet keeps none (a save may not empty a pair list).
        ...(pair.length ? { pair } : {}),
        id,
        vars,
      } as unknown as Partial<ComboBotSettings> & {
        id: string
        vars?: BotVars | null
      }
    }
    const signalSettings = resolveSignalSettings(
      input.signalSettings,
      !!long.settings.futures,
      stored.data.result.signalSettings,
    )
    await hedgeDCABotDb.updateData(
      { _id: input.id, userId },
      { $set: { signalSettings } },
    )
    return await this.changeHedgeDcaBot(
      {
        id: input.id,
        long: leg(StrategyEnum.long, `${long._id}`),
        short: leg(StrategyEnum.short, `${short._id}`),
        signalChange: describeSignalSettingsChange(
          resolveSignalSettings(
            null,
            !!long.settings.futures,
            stored.data.result.signalSettings,
          ),
          signalSettings,
        ),
      },
      userId,
      paperContext,
      true,
    )
  }

  /** Spec 347: the user's Signal Bots (hedge DCA containers of kind signal). */
  public async getSignalBotList(
    userId: string,
    token: string,
    status?: BotStatusEnum[],
    paperContext?: boolean,
    all?: boolean,
    dataGridInput: DataGridFilterInput = {},
  ) {
    const result = await this.getHedgeDcaBotList(
      userId,
      status,
      paperContext,
      all,
      dataGridInput,
      'signal',
    )
    await withProfitToday(BotType.hedgeDca, userId, result)
    return token === 'demo' ? redactBotListResult(result) : result
  }

  /**
   * Spec 347: a side of a running Signal Bot that is not running, with the
   * newest warning/error bot message since the bot's last start as its reason.
   * Undefined for hedge bots and healthy Signal Bots.
   */
  private async signalLegProblem(container: {
    _id?: unknown
    userId?: string
    kind?: string
    status?: string
    statusAt?: number
    bots?: { _id?: unknown; settings?: { strategy?: string }; status?: string; statusReason?: string }[]
  }) {
    if (container.kind !== 'signal') return undefined
    const finding = findLegProblem({
      status: container.status,
      statusAt: container.statusAt,
      legs: (container.bots ?? []).map((b) => ({
        strategy: b.settings?.strategy,
        status: b.status,
        statusReason: b.statusReason,
      })),
    })
    if (!finding) return null
    const ids = [container._id, ...(container.bots ?? []).map((b) => b._id)]
      .filter(Boolean)
      .map((id) => `${id}`)
    const res = await this.botMessageDb.readData(
      {
        userId: container.userId,
        botId: { $in: ids },
        type: { $in: [MessageTypeEnum.error, MessageTypeEnum.warning] },
        isDeleted: { $ne: true },
        ...(container.statusAt ? { time: { $gte: container.statusAt } } : {}),
      } as any,
      { message: 1, time: 1 },
      { sort: { time: -1 } },
    )
    return legProblemOf(
      finding,
      res.status === StatusEnum.ok ? res.data.result : undefined,
    )
  }

  /** Spec 347: is `id` one of this user's Signal Bots? */
  public async isSignalBot(userId: string, id: string): Promise<boolean> {
    if (!id || !Types.ObjectId.isValid(id)) return false
    const res = await hedgeDCABotDb.readData(
      { _id: id, userId, kind: 'signal' },
      { _id: 1 },
    )
    return res.status === StatusEnum.ok && !!res.data.result
  }

  /**
   * Spec 347: a Signal Bot's secret in clear. A bot created before secrets
   * existed gets one here, on its first read (atomic: two readers at once
   * keep the same one). undefined only when the store cannot be read.
   */
  public async ensureSignalSecret(
    containerId: string,
  ): Promise<string | undefined> {
    const read = async () =>
      (
        await hedgeDCABotDb.readData(
          { _id: containerId, kind: 'signal' },
          { signalSecret: 1, userId: 1 },
        )
      )?.data?.result as
        | { signalSecret?: string; userId?: string }
        | undefined
        | null
    const doc = await read()
    if (!doc) return undefined
    const identity = { userId: String(doc.userId ?? ''), botId: containerId }
    const current = await openSignalSecret(doc.signalSecret)
    if (current) {
      if (signalSecretNeedsReseal(doc.signalSecret)) {
        // Upgrade the stored form in place. Compare-and-swap on the value
        // read, so a concurrent regenerate wins; a failure keeps the old form.
        try {
          const res = await hedgeDCABotDb.updateData(
            {
              _id: containerId,
              kind: 'signal',
              signalSecret: doc.signalSecret,
            } as any,
            {
              $set: { signalSecret: await sealSignalSecret(current, identity) },
            },
          )
          if (res.status === StatusEnum.notok) throw new Error(res.reason)
        } catch (e) {
          logger.warn(
            `${loggerPrefix} Signal Bot ${containerId} secret reseal skipped: ${
              (e as Error)?.message ?? e
            }`,
          )
        }
      }
      return current
    }
    await hedgeDCABotDb.updateData(
      {
        _id: containerId,
        kind: 'signal',
        $or: [
          { signalSecret: { $exists: false } },
          { signalSecret: null },
          { signalSecret: '' },
        ],
      } as any,
      {
        $set: {
          signalSecret: await sealSignalSecret(newSignalSecret(), identity),
        },
      },
    )
    return openSignalSecret((await read())?.signalSecret)
  }

  /** Spec 347: the owner's Signal Bot secret (shown in the Alert message tab). */
  public async getSignalBotSecret(
    userId: string,
    botId: string,
  ): Promise<string | undefined> {
    if (!(await this.isSignalBot(userId, botId))) return undefined
    return this.ensureSignalSecret(botId)
  }

  /**
   * Spec 347: replace a Signal Bot's secret. The old one stops working at
   * once: every signal is checked against the stored secret.
   */
  public async regenerateSignalSecret(userId: string, botId: string) {
    if (!(await this.isSignalBot(userId, botId))) {
      return this.entityNotFound('Bot')
    }
    const secret = newSignalSecret()
    const res = await hedgeDCABotDb.updateData(
      { _id: botId, userId, kind: 'signal' },
      {
        $set: {
          signalSecret: await sealSignalSecret(secret, { userId, botId }),
        },
      },
    )
    if (res.status === StatusEnum.notok) return res
    logger.info(`${loggerPrefix} Signal Bot ${botId} secret regenerated`)
    return { status: StatusEnum.ok as const, reason: null, data: secret }
  }

  // -------------------------------------------------------------------------
  // Main-app spec 580: webhook addresses on request, replaceable, secret.
  // -------------------------------------------------------------------------

  /** The collection a webhook bot type lives in. */
  protected webhookBotDb(botType: WebhookBotType) {
    switch (botType) {
      case BotType.dca:
        return this.dcaBotDb as unknown as typeof hedgeDCABotDb
      case BotType.combo:
        return this.comboBotDb as unknown as typeof hedgeDCABotDb
      case BotType.hedgeCombo:
        return hedgeComboBotDb as unknown as typeof hedgeDCABotDb
      default:
        return hedgeDCABotDb
    }
  }

  /**
   * A running bot by webhook uuid. The in-memory list is filled when a bot
   * starts, so after the owner replaced the address it still holds the old
   * one: fall back to Mongo (uuid -> _id) and refresh the entry.
   */
  protected async liveBotForUuid(uuid: string) {
    const lists = [
      [this.dcaBots, this.dcaBotDb],
      [this.comboBots, this.comboBotDb],
      [this.hedgeComboBots, hedgeComboBotDb],
      [this.hedgeDcaBots, hedgeDCABotDb],
    ] as unknown as [
      { id: string; uuid: string }[],
      { readData: (f: unknown, p: unknown) => Promise<any> },
    ][]
    for (const [list] of lists) {
      const hit = list.find((b) => b.uuid === uuid)
      if (hit) return hit
    }
    for (const [list, db] of lists) {
      if (!list.length) continue
      const doc = (
        await db.readData({ uuid, isDeleted: { $ne: true } }, { _id: 1 })
      )?.data?.result
      if (!doc) continue
      const hit = list.find((b) => b.id === `${doc._id}`)
      if (hit) {
        hit.uuid = uuid
        return hit
      }
    }
    return undefined
  }

  /** The hedge type a stored, ordinary hedge bot's webhook uuid belongs to. */
  private async hedgeTypeForUuid(uuid: string): Promise<BotType | undefined> {
    const filter = { uuid, isDeleted: { $ne: true } }
    if ((await hedgeComboBotDb.readData(filter, { _id: 1 }))?.data?.result) {
      return BotType.hedgeCombo
    }
    const dca = (await hedgeDCABotDb.readData(filter, { _id: 1, kind: 1 }))
      ?.data?.result
    return dca && dca.kind !== 'signal' ? BotType.hedgeDca : undefined
  }

  /**
   * Why a signal to a non-Signal bot is refused for its webhook secret, or
   * undefined. Replaces the sent secret before anything else sees the item,
   * and sends the opt-in notice to an older bot that has no secret yet.
   */
  protected async botWebhookSecretRefusal(
    type: BotType,
    d: WebhookData,
    row?: WebhookGuardRow,
  ): Promise<string | undefined> {
    const sent = d.secret
    if (sent !== undefined) d.secret = REDACTED
    if (!isWebhookBotType(type) || typeof d.uuid !== 'string') return undefined
    // The routing read already carries these fields; read only without it.
    const bot =
      row ??
      ((
        await this.webhookBotDb(type).readData(
          { uuid: d.uuid, isDeleted: { $ne: true } } as any,
          WEBHOOK_GUARD_FIELDS as any,
        )
      )?.data?.result as WebhookGuardRow | null | undefined)
    if (!bot) return undefined
    const required = !!bot.webhookSecretRequired
    const bad = webhookSecretRefusal(
      required,
      sent,
      required ? await openSignalSecret(bot.webhookSecret) : undefined,
    )
    if (bad) {
      this.botEventDb.createData({
        userId: `${bot.userId ?? ''}`,
        botId: `${bot._id}`,
        botType: type,
        event: 'Webhook',
        description: `Webhook ${String(d.action)} refused${
          d.sourceIp ? ` from ${d.sourceIp}` : ''
        }: ${bad}`,
        metadata: JSON.stringify({ action: d.action, ip: d.sourceIp }),
        paperContext: !!bot.paperContext,
      } as any)
      return bad
    }
    if (!required && !isTestSignal(d)) {
      const noticeId = bot.parentBotId ?? `${bot._id}`
      if (await secretNoticeDue('bot', noticeId)) {
        void sendSecretNotice({
          _id: noticeId,
          userId: bot.userId,
          botType: bot.parentBotId
            ? type === BotType.combo
              ? BotType.hedgeCombo
              : BotType.hedgeDca
            : type,
          name: bot.settings?.name,
          exchange: bot.exchange,
          paperContext: bot.paperContext,
        })
      }
    }
    return undefined
  }

  /** The owner's bot, with what its webhook needs. */
  protected async readWebhookBot(
    userId: string,
    botId: string,
    botType: WebhookBotType,
  ) {
    const read = await this.webhookBotDb(botType).readData(
      { _id: botId, userId, isDeleted: { $ne: true } } as any,
      {
        uuid: 1,
        webhookSecret: 1,
        webhookSecretRequired: 1,
        kind: 1,
        paperContext: 1,
      } as any,
    )
    if (read.status === StatusEnum.notok) return { error: read }
    const bot = read.data?.result as
      | {
          _id: unknown
          uuid?: string
          kind?: string
          paperContext?: boolean
          webhookSecret?: string
          webhookSecretRequired?: boolean
        }
      | null
      | undefined
    if (!bot) return { error: this.entityNotFound('Bot') }
    return { bot }
  }

  protected webhookAuditEvent(
    userId: string,
    botId: string,
    botType: WebhookBotType,
    paperContext: boolean,
    what: string,
    audit: WebhookAudit,
  ) {
    return this.botEventDb.createData({
      userId,
      botId,
      botType,
      event: 'Webhook',
      description: webhookAuditDescription(what, audit),
      metadata: webhookAuditMetadata(audit),
      paperContext,
    } as any)
  }

  /** The bot's webhook secret in clear, sealed in the host's form on the way. */
  protected async openWebhookSecret(
    botType: WebhookBotType,
    bot: { _id: unknown; webhookSecret?: string },
    userId: string,
  ) {
    const clear = await openSignalSecret(bot.webhookSecret)
    if (clear && signalSecretNeedsReseal(bot.webhookSecret)) {
      try {
        await this.webhookBotDb(botType).updateData(
          { _id: bot._id, webhookSecret: bot.webhookSecret } as any,
          {
            $set: {
              webhookSecret: await sealSignalSecret(clear, {
                userId,
                botId: `${bot._id}`,
              }),
            },
          } as any,
        )
      } catch (e) {
        logger.warn(
          `${loggerPrefix} Webhook secret reseal for ${bot._id} skipped: ${
            (e as Error)?.message ?? e
          }`,
        )
      }
    }
    return clear
  }

  /**
   * Spec 580: the bot's webhook address (and secret) for its owner. Every
   * call is written as a bot event naming how it was asked and from where.
   */
  public async botWebhook(
    userId: string,
    botId: string,
    botType: string,
    audit: WebhookAudit,
  ) {
    if (!isWebhookBotType(botType)) {
      return {
        status: StatusEnum.notok as const,
        reason: 'This bot type has no webhook',
        data: null,
      }
    }
    const { bot, error } = await this.readWebhookBot(userId, botId, botType)
    if (!bot) return error
    const signal = botType === BotType.hedgeDca && bot.kind === 'signal'
    const secretRequired = signal || !!bot.webhookSecretRequired
    const secret = signal
      ? await this.ensureSignalSecret(botId)
      : secretRequired
        ? await this.openWebhookSecret(botType, bot, userId)
        : undefined
    await this.webhookAuditEvent(
      userId,
      botId,
      botType,
      !!bot.paperContext,
      'Webhook UUID viewed',
      audit,
    )
    return {
      status: StatusEnum.ok as const,
      reason: null,
      data: {
        uuid: `${bot.uuid ?? ''}`,
        secretRequired,
        secret: secret ?? null,
      },
    }
  }

  /**
   * Spec 580: give the bot a new webhook address. The old one stops at once
   * (the API resolves every signal's uuid from Mongo); running bot services
   * pick the new one up through `liveBotForUuid`.
   */
  public async regenerateBotWebhook(
    userId: string,
    botId: string,
    botType: string,
    audit: WebhookAudit,
  ) {
    if (!isWebhookBotType(botType)) {
      return {
        status: StatusEnum.notok as const,
        reason: 'This bot type has no webhook',
        data: null,
      }
    }
    const { bot, error } = await this.readWebhookBot(userId, botId, botType)
    if (!bot) return error
    const uuid = v4()
    const res = await this.webhookBotDb(botType).updateData(
      { _id: botId, userId, uuid: bot.uuid } as any,
      { $set: { uuid } } as any,
    )
    if (res.status === StatusEnum.notok) return res
    await this.webhookAuditEvent(
      userId,
      botId,
      botType,
      !!bot.paperContext,
      'Webhook UUID replaced',
      audit,
    )
    logger.info(`${loggerPrefix} Bot ${botId} webhook UUID replaced`)
    return { status: StatusEnum.ok as const, reason: null, data: uuid }
  }

  /**
   * Spec 580: require a webhook secret on the bot (one-way: once on it stays
   * on) and issue a new one. Called again it replaces the secret. Signal Bots
   * keep their own secret (`regenerateSignalSecret`).
   */
  public async setBotWebhookSecret(
    userId: string,
    botId: string,
    botType: string,
    audit: WebhookAudit,
  ) {
    if (!isWebhookBotType(botType)) {
      return {
        status: StatusEnum.notok as const,
        reason: 'This bot type has no webhook',
        data: null,
      }
    }
    const { bot, error } = await this.readWebhookBot(userId, botId, botType)
    if (!bot) return error
    if (botType === BotType.hedgeDca && bot.kind === 'signal') {
      return this.regenerateSignalSecret(userId, botId)
    }
    const secret = newSignalSecret()
    const res = await this.webhookBotDb(botType).updateData(
      { _id: botId, userId } as any,
      {
        $set: {
          webhookSecret: await sealSignalSecret(secret, { userId, botId }),
          webhookSecretRequired: true,
        },
      } as any,
    )
    if (res.status === StatusEnum.notok) return res
    await this.webhookAuditEvent(
      userId,
      botId,
      botType,
      !!bot.paperContext,
      bot.webhookSecretRequired
        ? 'Webhook secret replaced'
        : 'Webhook secret turned on',
      audit,
    )
    return { status: StatusEnum.ok as const, reason: null, data: secret }
  }

  /**
   * Spec 347: why a signal to this Signal Bot is refused for its secret, or
   * undefined when the secret matches. Checked by the API before the signal
   * is routed, so the secret never reaches a bot service, a queue or a log.
   */
  protected async signalSecretRefusal(
    containerId: string,
    sent: unknown,
  ): Promise<string | undefined> {
    return signalSecretRefusal(sent, await this.ensureSignalSecret(containerId))
  }

  /** Spec 347: the user opened the Signal log — clear the problem badge. */
  public async markSignalLogSeen(userId: string, botId: string) {
    if (!(await this.isSignalBot(userId, botId))) {
      return this.entityNotFound('Bot')
    }
    const res = await hedgeDCABotDb.updateData(
      { _id: botId, userId, kind: 'signal' },
      { $set: { unreadProblems: 0 } },
    )
    if (res.status === StatusEnum.notok) return res
    return { status: StatusEnum.ok as const, reason: null, data: true }
  }

  /** Spec 347: a Signal Bot's signal log, newest first. */
  public async getSignalBotLog(
    userId: string,
    botId: string,
    page = 0,
    pageSize = 50,
    filters: SignalLogFilters = {},
  ) {
    if (!(await this.isSignalBot(userId, botId))) {
      return this.entityNotFound('Bot')
    }
    const limit = Math.min(Math.max(1, Math.floor(pageSize) || 50), 200)
    const skip = Math.max(0, Math.floor(page) || 0) * limit
    const res = await signalLogDb.readData(
      signalLogFilter(`${botId}`, userId, filters),
      {},
      { sort: { receivedAt: -1 }, skip, limit },
      true,
      true,
    )
    if (res.status === StatusEnum.notok) return res
    return {
      status: StatusEnum.ok as const,
      reason: null,
      data: {
        result: res.data.result.map((r) => ({
          ...r,
          _id: `${r._id}`,
        })),
        total: res.data.count,
      },
    }
  }

  private botSettingsKeyToPropertyName(key: keyof BotSchema['settings']) {
    switch (key) {
      case 'budget':
        return 'Budget'
      case 'futuresStrategy':
      case 'strategy':
        return 'Strategy'
      case 'gridStep':
        return 'Grid step'
      case 'gridType':
        return 'Grid type'
      case 'levels':
        return 'Levels'
      case 'leverage':
        return 'Leverage'
      case 'lowPrice':
        return 'Low price'
      case 'marginType':
        return 'Margin type'
      case 'name':
        return 'Name'
      case 'orderFixedIn':
        return 'Order fixed in'
      case 'ordersInAdvance':
        return 'Smart orders'
      case 'pair':
        return 'Pair'
      case 'profitCurrency':
        return 'Profit currency'
      case 'sellDisplacement':
        return 'Sell displacement'
      case 'sl':
        return 'Use stop loss'
      case 'slAction':
        return 'Stop loss action'
      case 'slCondition':
        return 'Stop loss condition'
      case 'slLowPrice':
        return 'Stop loss price'
      case 'slPerc':
        return 'Stop loss percent'
      case 'startPrice':
        return 'Start price'
      case 'topPrice':
        return 'Top price'
      case 'tpPerc':
        return 'Take profit percent'
      case 'tpSl':
        return 'Use take profit'
      case 'tpSlAction':
        return 'Take profit action'
      case 'tpSlCondition':
        return 'Take profit condition'
      case 'tpTopPrice':
        return 'Take profit price'
      case 'useOrderInAdvance':
        return 'Use smart orders'
      case 'useStartPrice':
        return 'Use start price'
      default:
        return key
    }
  }
  private async setInitialPrice(
    userId: string,
    id: string,
    initialPrice: number,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService(
        BotType.grid,
        'setInitialPrice',
        false,
        userId,
        id,
        initialPrice,
      )
    }
    const find = this.bots.find((b) => b.id === id && b.userId === userId)
    if (find) {
      this.getWorkerById(find.worker)?.postMessage({
        do: 'method',
        botType: BotType.grid,
        botId: id,
        method: 'setInitialPrice',
        args: [initialPrice],
      })
    }
  }

  public async changeBot(
    input: BotSettings & {
      id: string
      initialPrice?: number
      buyType?: BuyTypeEnum
      buyCount?: string
      buyAmount?: number
      vars: BotVars
    },
    userId: string,
    paperContext: boolean,
    actor?: ChangeTrailActor,
    trail?: ChangeTrailOptions,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<typeof this.getBot>>(
        BotType.grid,
        'changeBot',
        false,
        input,
        userId,
        paperContext,
        actor,
        trail,
      )
    }
    const {
      id,
      initialPrice,
      buyType,
      buyCount,
      buyAmount,
      vars,
      ...settings
    } = input
    delete input.buyType
    delete input.buyCount
    delete input.buyAmount
    const bot = await this.botDb.readData({
      _id: id,
      userId,
      isDeleted: { $ne: true },
    })
    if (bot.status === StatusEnum.notok) {
      return bot
    }
    if (bot.status === StatusEnum.ok && bot.data && !bot.data.result) {
      return this.entityNotFound('Bot')
    }
    const oldSettings = bot.data.result
    const set: { $set: Partial<BotSchema> } = {
      $set: { vars },
    }
    const settingKeys = Object.keys(settings)
    if (settingKeys.length > 0) {
      set.$set.settings = applyGridFuturesConstraints(
        withVenueContractFlags(
          { ...oldSettings.settings, ...settings },
          oldSettings.exchange,
        ),
      )
    }
    // Spec 430 §4 / §7: grid trailing rules and beta gate.
    const gridTrailRefusal = await gridTrailingRefusal(
      userId,
      paperContext,
      set.$set.settings ?? oldSettings.settings,
      oldSettings.settings,
    )
    if (gridTrailRefusal) {
      return {
        status: StatusEnum.notok as const,
        reason: gridTrailRefusal,
        data: null,
      }
    }
    const ignoreChanges = [
      'coinm',
      'futures',
      'newProfit',
      'newBalance',
      'prioritize',
      'updatedBudget',
    ]
    let changedString = ''
    Object.entries(settings).map(([key, value]) => {
      if (!ignoreChanges.includes(key) && key in oldSettings.settings) {
        //@ts-ignore
        const oldValue = oldSettings.settings[key]
        if (`${oldValue}` !== `${value}`)
          changedString = `${changedString}${
            changedString.length ? ', ' : ''
          }${this.botSettingsKeyToPropertyName(
            key as keyof BotSchema['settings'],
          )}: ${oldValue} -> ${value}`
      }
    })
    if (initialPrice) {
      set['$set'] = {
        ...set['$set'],
        initialPrice,
        initialPriceFrom:
          initialPrice !== oldSettings.initialPrice
            ? initialPrice === oldSettings.initialPriceStart
              ? oldSettings.initialPriceStartFrom
              : InitialPriceFromEnum.user
            : oldSettings.initialPriceFrom,
      }
      if (initialPrice !== oldSettings.initialPrice) {
        changedString = `${changedString}${
          changedString.length ? ', ' : ''
        }Initial Price: ${oldSettings.initialPrice} -> ${initialPrice}`

        const initialValue =
          oldSettings.initialPrice * oldSettings.initialBalances.base +
          oldSettings.initialBalances.quote
        let base = oldSettings.currentBalances.base
        let quote = oldSettings.currentBalances.quote
        if (oldSettings.settings.profitCurrency === 'base') {
          base += oldSettings.profit.freeTotal || oldSettings.profit.total
        }
        if (oldSettings.settings.profitCurrency === 'quote') {
          quote += oldSettings.profit.freeTotal || oldSettings.profit.total
        }
        let avgPrice = (initialValue - quote) / base
        if (
          avgPrice === Infinity ||
          avgPrice === -Infinity ||
          isNaN(avgPrice)
        ) {
          avgPrice = 0
        }
        set['$set'].avgPrice = avgPrice
      }
    }
    if (
      ((settings.gridStep &&
        `${oldSettings.settings.gridStep}` !== `${settings.gridStep}`) ||
        (settings.levels &&
          `${oldSettings.settings.levels}` !== `${settings.levels}`) ||
        (settings.topPrice &&
          `${oldSettings.settings.topPrice}` !== `${settings.topPrice}`) ||
        (settings.lowPrice &&
          `${oldSettings.settings.lowPrice}` !== `${settings.lowPrice}`) ||
        (settings.gridStep &&
          `${oldSettings.settings.gridStep}` !== `${settings.gridStep}`) ||
        (settings.sellDisplacement &&
          `${oldSettings.settings.sellDisplacement}` !==
            `${settings.sellDisplacement}`) ||
        (settings.gridType &&
          `${oldSettings.settings.gridType}` !== `${settings.gridType}`)) &&
      `${initialPrice}` === `${oldSettings.initialPrice}` &&
      ((buyType && buyType !== BuyTypeEnum.proceed) ||
        oldSettings.initialPriceFrom === InitialPriceFromEnum.swap)
    ) {
      set['$set'] = {
        ...set['$set'],
        //@ts-ignore
        initialPrice: null,
        //@ts-ignore
        initialPriceFrom: null,
        //@ts-ignore
        initialPriceStart: null,
        //@ts-ignore
        initialPriceStartFrom: null,
      }
    }
    // Range moved past the start price: the restart re-derives the initial
    // balances (the value-change TP/SL baseline) from that price, so every
    // level lands on one side and the bot appears to have gained or lost the
    // whole move at once. Re-base on the current price instead.
    const newLow = set.$set.settings?.lowPrice ?? oldSettings.settings.lowPrice
    const newTop = set.$set.settings?.topPrice ?? oldSettings.settings.topPrice
    if (
      (set.$set.initialPrice === undefined ||
        set.$set.initialPrice === oldSettings.initialPrice) &&
      oldSettings.initialPrice &&
      (`${newLow}` !== `${oldSettings.settings.lowPrice}` ||
        `${newTop}` !== `${oldSettings.settings.topPrice}`) &&
      (oldSettings.initialPrice < +newLow || oldSettings.initialPrice > +newTop)
    ) {
      const _ex = this.ec.chooseExchangeFactory(oldSettings.exchange)
      const price = _ex
        ? await _ex('', '').latestPrice(oldSettings.symbol.symbol)
        : null
      if (price && price.status === StatusEnum.ok && price.data > 0) {
        set['$set'] = {
          ...set['$set'],
          initialPrice: price.data,
          initialPriceFrom: InitialPriceFromEnum.start,
          initialPriceStart: price.data,
          initialPriceStartFrom: InitialPriceFromEnum.start,
        }
        changedString = `${changedString}${
          changedString.length ? ', ' : ''
        }Initial Price: ${oldSettings.initialPrice} -> ${price.data}`
      }
    }
    const saveBotRequest = await this.botDb.updateData(
      { _id: id, userId },
      set,
      true,
      true,
    )
    if (saveBotRequest.status === StatusEnum.ok) {
      if (changedString.length) {
        this.botEventDb.createData({
          userId: userId,
          botId: id,
          botType: BotType.grid,
          event: BOT_CHANGE_EVENT,
          description: changedString,
          paperContext,
          metadata: JSON.stringify(
            getObjectsDiff(
              { ...oldSettings.settings },
              { ...oldSettings.settings, ...settings },
            ),
          ),
        })
      }
      this.recordChangeTrail({
        userId,
        botId: id,
        botType: BotType.grid,
        scope: 'bot',
        action: trail?.action ?? 'update_settings',
        actor: resolveChangeTrailActor(actor),
        changes: settingsChanges(
          oldSettings.settings as unknown as Record<string, unknown>,
          settings as Record<string, unknown>,
        ),
        ...(trail?.reason ? { reason: trail.reason } : {}),
        paperContext,
      })
      const profitChanged =
        settings.profitCurrency &&
        oldSettings.settings.profitCurrency !== settings.profitCurrency
      const find = this.bots.find((b) => b.id === id && b.userId === userId)
      if (
        settingKeys.length > 0 &&
        !(settingKeys.length === 1 && settingKeys[0] === 'name')
      ) {
        if (
          ['open', 'range', 'error', 'monitoring'].includes(oldSettings.status)
        ) {
          if (find) {
            this.getWorkerById(find.worker)?.postMessage({
              do: 'method',
              botType: BotType.grid,
              botId: id,
              method: 'reloadBot',
              // Spec 421: keep the P&L baseline through the edit unless the
              // user typed a new initial price (an explicit re-base).
              args: [
                id,
                buyType,
                buyCount,
                buyAmount,
                profitChanged,
                !(initialPrice && initialPrice !== oldSettings.initialPrice),
              ],
            })
          }
        } else if (profitChanged) {
          const _ex = this.ec.chooseExchangeFactory(oldSettings.exchange)
          if (_ex) {
            const ex = _ex('', '')
            const price = await ex.latestPrice(oldSettings.symbol.symbol)
            if (price && price.status === StatusEnum.ok) {
              const profit =
                oldSettings.profit.total *
                (settings.profitCurrency === 'base'
                  ? 1 / price.data
                  : price.data)
              const freeProfit =
                oldSettings.profit.freeTotal *
                (settings.profitCurrency === 'base'
                  ? 1 / price.data
                  : price.data)
              await this.botDb.updateData(
                { _id: id, userId },
                {
                  $set: {
                    'profit.total': profit,
                    'profit.freeTotal': freeProfit,
                    ...(typeof oldSettings.bookedSinceBaseline === 'number'
                      ? {
                          bookedSinceBaseline:
                            oldSettings.bookedSinceBaseline *
                            (settings.profitCurrency === 'base'
                              ? 1 / price.data
                              : price.data),
                        }
                      : {}),
                  },
                },
              )
            }
          }
        }
      }
      if (
        settingKeys.length > 0 &&
        settingKeys.length === 1 &&
        settingKeys[0] === 'name'
      ) {
        if (
          ['open', 'range', 'error', 'monitoring'].includes(oldSettings.status)
        ) {
          if (find) {
            this.getWorkerById(find.worker)?.postMessage({
              do: 'method',
              botType: BotType.grid,
              botId: id,
              method: 'changeName',
              args: [settings.name],
            })
          }
        }
      }
      if (
        initialPrice &&
        initialPrice !== oldSettings.initialPrice &&
        initialPrice !== 0
      ) {
        if (
          ['open', 'range', 'error', 'monitoring'].includes(oldSettings.status)
        ) {
          await this.setInitialPrice(userId, id, initialPrice)
        }
      }
      return await this.getBot(
        BotType.grid,
        userId,
        id,
        undefined,
        paperContext,
      )
    }
    return saveBotRequest
  }

  /**
   * A pair missing from the pairs collection (mid-refresh, or a venue list
   * that dropped it) is not a pair the bot stopped trading: keep the entry the
   * bot already had for it, so a save can never shrink `symbol` below
   * `settings.pair` — or empty it, which leaves the bot unrenderable.
   */
  private keepStoredSymbols(
    symbolsMap: Map<string, Symbols>,
    pairs: string[],
    stored?: Map<string, Symbols> | Record<string, Symbols> | null,
  ) {
    const storedMap =
      stored instanceof Map ? stored : new Map(Object.entries(stored ?? {}))
    for (const pair of pairs) {
      const entry = storedMap.get(pair)
      if (!symbolsMap.has(pair) && entry) {
        symbolsMap.set(pair, entry)
      }
    }
  }

  public async changeDCABot(
    input: Partial<DCABotSettings> & {
      id: string
      vars?: BotVars | null
      /** Spec 406: undefined = unchanged, null = fixed pairs again. */
      pairSource?: BotPairSource | null
      /**
       * Spec 139 §5.1.2: switching single position on may adopt the open
       * deals of a pair that holds more than one. Not a setting.
       */
      adoptOpenDeals?: boolean | null
    },
    userId: string,
    paperContext: boolean,
    // Default OFF: a settings save must not touch the orders of deals that are
    // already running. Only callers that genuinely re-own a running deal's
    // TP/SL — the hedge wrapper flipping externalTp/externalSl — pass true.
    replaceOrders = false,
    actor?: ChangeTrailActor,
    trail?: ChangeTrailOptions,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<typeof this.getBot>>(
        BotType.dca,
        'changeDCABot',
        false,
        input,
        userId,
        paperContext,
        replaceOrders,
        actor,
        trail,
      )
    }
    const { id, vars, adoptOpenDeals, pairSource, ...settings } = input
    // Spec 044 beta gate.
    await coerceBaseFundingSetting(userId, settings)
    const bot = await this.dcaBotDb.readData({
      _id: id,
      userId,
      isDeleted: { $ne: true },
    })

    if (bot.status === StatusEnum.notok) {
      return bot
    }
    if (bot.status === StatusEnum.ok && bot.data && !bot.data.result) {
      return this.entityNotFound('Bot')
    }
    const oldSettings = [bot.data.result].flat()[0]
    // Spec 408 §12 beta gate: switching a gated trailing part on.
    const trailRefusal = await trailingSettingsRefusal(
      userId,
      paperContext,
      settings,
      oldSettings?.settings,
      false,
    )
    if (trailRefusal) {
      return {
        status: StatusEnum.notok as const,
        reason: trailRefusal,
        data: null,
      }
    }
    // Spec 406: a following bot's pairs change only through its list.
    if (settings.pair && pairSource === undefined && followsList(oldSettings)) {
      return {
        status: StatusEnum.notok as const,
        reason: FOLLOWING_LIST_REASON,
        data: null,
      }
    }
    const numbersRefusal = this.botProtectionNumbersRefusal(
      oldSettings.settings,
      settings,
      vars ?? oldSettings.vars,
    )
    if (numbersRefusal) {
      return numbersRefusal
    }
    dropStaleProfitSplit(oldSettings.settings, settings)
    const splitError = profitSplitError({
      ...oldSettings.settings,
      ...settings,
    })
    if (splitError) {
      return {
        status: StatusEnum.notok as const,
        reason: splitError,
        data: null,
      }
    }
    const set: { $set: Partial<DCABotSchema> } = {
      $set: { vars, ...(pairSource !== undefined ? { pairSource } : {}) },
    }
    // Spec 139 §2.4: a hedge leg ignores single position.
    if (oldSettings.parentBotId) {
      delete settings.singlePosition
      delete settings.maxPositionEntries
    }
    const singlePositionError = singlePositionSettingsError({
      ...oldSettings.settings,
      ...settings,
    })
    if (singlePositionError) {
      return {
        status: StatusEnum.notok as const,
        reason: singlePositionError,
        data: null,
      }
    }
    const botRunning = ['open', 'range', 'error', 'monitoring'].includes(
      oldSettings.status,
    )
    const runningWorker = botRunning
      ? this.dcaBots.find((b) => b.id === id && b.userId === userId)
      : undefined
    const enableSinglePosition =
      turnsSinglePositionOn(oldSettings.settings, settings) &&
      oldSettings.settings.type !== DCATypeEnum.terminal
    if (enableSinglePosition) {
      const open = await this.dcaDealsDb.readData(
        { botId: id, userId, status: DCADealStatusEnum.open } as any,
        { symbol: 1 },
        {},
        true,
      )
      if (open.status === StatusEnum.notok) {
        return open
      }
      // §5.1.4: adoption cancels orders on the exchange — it needs the
      // bot's worker.
      if (open.data.result.length && !runningWorker) {
        return {
          status: StatusEnum.notok as const,
          reason: SINGLE_POSITION_START_BOT_REASON,
          data: null,
        }
      }
      // §5.1.2: merging positions is never implicit.
      const several = pairsWithSeveralOpenDeals(open.data.result)
      if (several.length && !adoptOpenDeals) {
        return {
          status: StatusEnum.notok as const,
          reason: singlePositionMultipleOpenReason(several),
          data: null,
        }
      }
    }

    const resetStats =
      oldSettings.settings.profitCurrency !== settings.profitCurrency &&
      settings.profitCurrency &&
      oldSettings.settings.profitCurrency
    const resetBaseAsset =
      (typeof settings.useDca !== 'undefined' &&
        oldSettings.settings.useDca !== settings.useDca) ||
      (typeof settings.orderSize !== 'undefined' &&
        oldSettings.settings.orderSize !== settings.orderSize) ||
      (typeof settings.baseOrderSize !== 'undefined' &&
        oldSettings.settings.baseOrderSize !== settings.baseOrderSize) ||
      (typeof settings.ordersCount !== 'undefined' &&
        oldSettings.settings.ordersCount !== settings.ordersCount) ||
      (typeof settings.volumeScale !== 'undefined' &&
        oldSettings.settings.volumeScale !== settings.volumeScale) ||
      (typeof settings.orderSizeType !== 'undefined' &&
        oldSettings.settings.orderSizeType !== settings.orderSizeType) ||
      // Spec 139 §2.5: deal counts, win rate and durations mean something
      // else on either side of the switch.
      togglesSinglePosition(oldSettings.settings, settings)
    // `maxNumberOfOpenDeals` is deliberately absent: it changes how many deals
    // run at once, not the size of any one of them, so every per-deal
    // aggregate stays comparable. `startBalance` (seeded once from it) is kept
    // as it was rather than re-seeded.
    const settingKeys = Object.keys(settings)
    if (settingKeys.length > 0) {
      // Seed the ATR/ADR startDca indicator when the merged result scales on
      // atr/adr without one. A save that never touched the "Base scaling on"
      // field skips the dashboards' own seeding and would otherwise persist a
      // bot that can never open a deal. Bug #463.
      // Spec 419: normalise and check indicator data sources on the merged
      // result, so a switch to dynamic ATR/ADR levels cannot strand a source.
      const sourced = prepareIndicatorSources(
        ensureDynamicArIndicator(
          withVenueContractFlags(
            { ...oldSettings.settings, ...settings },
            oldSettings.exchange,
          ),
        ),
        oldSettings.exchange,
        filterIndicatorIntervalsByExchange,
      )
      if (sourced.reason) {
        return {
          status: StatusEnum.notok as const,
          reason: sourced.reason,
          data: null,
        }
      }
      set.$set.settings = sourced.settings
    }
    // A single-pair bot whose stored pair is EMPTY is not the configured bot
    // the refusal below protects — it is a bot the engine emptied when its
    // pair stopped being listed. It can never open a deal in that state, and
    // refusing every pair change is what makes the damage permanent. Let such
    // a bot be given its one pair back; a single-pair bot that still HAS its
    // pair keeps refusing, and still takes exactly one pair either way.
    const repairEmptyPair =
      !oldSettings.settings.useMulti && !oldSettings.settings.pair?.length
    const acceptsPair = oldSettings.settings.useMulti || repairEmptyPair
    if (
      settings.pair &&
      (!acceptsPair || (repairEmptyPair && settings.pair.length > 1))
    ) {
      return {
        status: StatusEnum.notok,
        reason: 'Cannot change pair for non-multi pairs bot',
        data: null,
      }
    }
    if (settings.pair && acceptsPair && settings.pair.length === 0) {
      return {
        status: StatusEnum.notok,
        reason: 'Need to specify at least one pair',
        data: null,
      }
    }
    if (settings.pair && acceptsPair) {
      const pairs = await this.pairsDb.readData(
        { pair: { $in: settings.pair } },
        {},
        {},
        true,
      )
      const symbolsMap: Map<
        string,
        { symbol: string; baseAsset: string; quoteAsset: string }
      > = new Map()
      if (pairs.status === StatusEnum.ok) {
        for (const p of pairs.data.result) {
          symbolsMap.set(p.pair, {
            symbol: p.pair,
            baseAsset: p.baseAsset.name,
            quoteAsset: p.quoteAsset.name,
          })
        }
        this.keepStoredSymbols(symbolsMap, settings.pair, oldSettings.symbol)
        if (symbolsMap.size) {
          set.$set.symbol = symbolsMap
        }
      }
    }

    // A bot-settings save applies to NEW deals only. Every deal that is
    // already running keeps the settings snapshot it opened with, and keeps
    // its resting orders untouched. We used to re-derive each open deal's
    // settings from the new bot settings here and then cancel + re-place the
    // whole order book; that re-targeted live TPs, cost every order its
    // exchange queue position, and left open deals with no TP/SL resting on
    // the exchange for the width of the cancel/re-place window — all for
    // saves (a Deal Start filter, say) that cannot affect an open deal at all.
    // A running deal is still editable individually via updateDealSettings.
    // Forum #5044.

    // Aggregates restart; `stats.chart`, the daily equity series the bot card
    // plots, is kept. Written with the settings, not after: the worker is told
    // to reload below and must not load the new settings with the old stats.
    if (resetStats || (resetBaseAsset && oldSettings.stats)) {
      Object.assign(set.$set, {
        stats: resetStats
          ? statsAfterProfitCurrencyChange(oldSettings.stats, {
              to: `${settings.profitCurrency}`,
              long: oldSettings.settings.strategy !== StrategyEnum.short,
              futures: !!oldSettings.settings.futures,
            })
          : statsAfterReset(oldSettings.stats),
        symbolStats: null,
        resetStatsAfter: +new Date(),
      })
    }
    const saveBotRequest = await this.dcaBotDb.updateData(
      { _id: id, userId },
      set,
      true,
      true,
    )
    const find = this.dcaBots.find((b) => b.id === id && b.userId === userId)
    if (saveBotRequest.status === StatusEnum.ok) {
      await updateRelatedBotsInVar([
        ...new Set([...(vars?.list ?? []), ...(oldSettings.vars?.list ?? [])]),
      ])
      if (
        settingKeys.length > 0 &&
        !(settingKeys.length === 1 && settingKeys[0] === 'name')
      ) {
        if (
          ['open', 'range', 'error', 'monitoring'].includes(oldSettings.status)
        ) {
          if (find) {
            this.getWorkerById(find.worker)?.postMessage(
              enableSinglePosition
                ? {
                    // Spec 139 §5.1.1: reloads on the new settings, then
                    // leaves one position per pair.
                    do: 'method',
                    botType: BotType.dca,
                    botId: id,
                    method: 'enableSinglePosition',
                    args: [id, !!adoptOpenDeals],
                  }
                : {
                    do: 'method',
                    botType: BotType.dca,
                    botId: id,
                    method: 'reloadBot',
                    // rebuildIndicators: the settings that define the
                    // indicator set are exactly what just changed.
                    args: [id, replaceOrders, true],
                  },
            )
          }
        }
      }
      if (
        settingKeys.length > 0 &&
        settingKeys.length === 1 &&
        settingKeys[0] === 'name'
      ) {
        if (
          ['open', 'range', 'error', 'monitoring'].includes(oldSettings.status)
        ) {
          if (find) {
            this.getWorkerById(find.worker)?.postMessage({
              do: 'method',
              botType: BotType.dca,
              botId: id,
              method: 'changeName',
              args: [settings.name],
            })
          }
        }
      }
      const changeText = [
        // As saved: what the save corrects (venue flags) is not a change.
        botChangeDescription(
          { settings: set.$set.settings, vars, pairSource },
          oldSettings,
        ),
        trail?.event?.extra,
      ]
        .filter(Boolean)
        .join(', ')
      if (changeText && !trail?.event?.skip) {
        this.botEventDb.createData({
          userId: saveBotRequest.data.userId,
          botId: saveBotRequest.data._id,
          botType: BotType.dca,
          event: BOT_CHANGE_EVENT,
          description: `${trail?.event?.title ?? 'DCA bot settings were changed'} ${changeText}`,
          metadata: JSON.stringify(
            getObjectsDiff(
              { ...oldSettings.settings },
              { ...oldSettings.settings, ...settings },
            ),
          ),
          paperContext,
        })
      }
      this.recordChangeTrail({
        userId: saveBotRequest.data.userId,
        botId: `${saveBotRequest.data._id}`,
        botType: BotType.dca,
        scope: 'bot',
        action: trail?.action ?? 'update_settings',
        actor: resolveChangeTrailActor(actor),
        changes: settingsChanges(
          oldSettings.settings as unknown as Record<string, unknown>,
          settings as Record<string, unknown>,
        ),
        ...(trail?.reason ? { reason: trail.reason } : {}),
        paperContext,
      })
      return await this.getBot(BotType.dca, userId, id, undefined, paperContext)
    }
    return saveBotRequest
  }

  public async changeComboBot(
    input: Partial<ComboBotSettings> & {
      id: string
      vars?: BotVars | null
      pairSource?: BotPairSource | null
    },
    userId: string,
    paperContext: boolean,
    forceRestart = false,
    actor?: ChangeTrailActor,
    trail?: ChangeTrailOptions,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<typeof this.getBot>>(
        BotType.combo,
        'changeComboBot',
        false,
        input,
        userId,
        paperContext,
        forceRestart,
        actor,
        trail,
      )
    }
    const { id, vars, pairSource, ...settings } = input
    // Spec 044 beta gate.
    await coerceBaseFundingSetting(userId, settings)
    // Spec 139 §2.4: combo bots do not take single position.
    delete settings.singlePosition
    delete settings.maxPositionEntries
    const bot = await this.comboBotDb.readData({
      _id: id,
      userId,
      isDeleted: { $ne: true },
    })

    if (bot.status === StatusEnum.notok) {
      return bot
    }
    if (bot.status === StatusEnum.ok && bot.data && !bot.data.result) {
      return this.entityNotFound('Bot')
    }
    const oldSettings = [bot.data.result].flat()[0]
    // Spec 408 §12 beta gate: switching a gated trailing part on.
    const trailRefusal = await trailingSettingsRefusal(
      userId,
      paperContext,
      settings,
      oldSettings?.settings,
      true,
    )
    if (trailRefusal) {
      return {
        status: StatusEnum.notok as const,
        reason: trailRefusal,
        data: null,
      }
    }
    // Spec 408 §12.1: the engine trails only on a stored opt-in.
    delete settings.comboTrailOptIn
    const optIn = await comboTrailOptIn(
      userId,
      paperContext,
      settings,
      oldSettings?.settings,
    )
    if (optIn !== undefined) settings.comboTrailOptIn = optIn
    // Spec 406: a following bot's pairs change only through its list.
    if (settings.pair && pairSource === undefined && followsList(oldSettings)) {
      return {
        status: StatusEnum.notok as const,
        reason: FOLLOWING_LIST_REASON,
        data: null,
      }
    }
    const numbersRefusal = this.botProtectionNumbersRefusal(
      oldSettings.settings,
      settings,
      vars ?? oldSettings.vars,
    )
    if (numbersRefusal) {
      return numbersRefusal
    }
    const tpFloorRefusal = this.comboTpFloorRefusal(
      oldSettings.settings,
      settings,
      vars ?? oldSettings.vars,
    )
    if (tpFloorRefusal) {
      return tpFloorRefusal
    }
    if (
      (settings.indicators ?? []).length === 0 &&
      oldSettings.settings.indicators.length === 0
    ) {
      delete settings.indicators
    }
    const resetStats =
      oldSettings.settings.profitCurrency !== settings.profitCurrency &&
      settings.profitCurrency &&
      oldSettings.settings.profitCurrency
    const resetBaseAsset =
      (typeof settings.useDca !== 'undefined' &&
        oldSettings.settings.useDca !== settings.useDca) ||
      (typeof settings.orderSize !== 'undefined' &&
        oldSettings.settings.orderSize !== settings.orderSize) ||
      (typeof settings.baseOrderSize !== 'undefined' &&
        oldSettings.settings.baseOrderSize !== settings.baseOrderSize) ||
      (typeof settings.ordersCount !== 'undefined' &&
        oldSettings.settings.ordersCount !== settings.ordersCount) ||
      (typeof settings.volumeScale !== 'undefined' &&
        oldSettings.settings.volumeScale !== settings.volumeScale) ||
      (typeof settings.orderSizeType !== 'undefined' &&
        oldSettings.settings.orderSizeType !== settings.orderSizeType)
    // `maxNumberOfOpenDeals` is deliberately absent: it changes how many deals
    // run at once, not the size of any one of them, so every per-deal
    // aggregate stays comparable. `startBalance` (seeded once from it) is kept
    // as it was rather than re-seeded.
    const set: { $set: Partial<ComboBotSchema> } = {
      $set: { vars, ...(pairSource !== undefined ? { pairSource } : {}) },
    }
    const settingKeys = Object.keys(settings)
    if (settingKeys.length > 0) {
      // See changeDCABot — combo inherits the same atr/adr ladder. Bug #463.
      // Spec 419: normalise and check indicator data sources on the merged
      // result, so a switch to dynamic ATR/ADR levels cannot strand a source.
      const sourced = prepareIndicatorSources(
        ensureDynamicArIndicator(
          withVenueContractFlags(
            { ...oldSettings.settings, ...settings },
            oldSettings.exchange,
          ),
        ),
        oldSettings.exchange,
        filterIndicatorIntervalsByExchange,
      )
      if (sourced.reason) {
        return {
          status: StatusEnum.notok as const,
          reason: sourced.reason,
          data: null,
        }
      }
      set.$set.settings = sourced.settings
    }
    // A single-pair bot whose stored pair is EMPTY is not the configured bot
    // the refusal below protects — it is a bot the engine emptied when its
    // pair stopped being listed. It can never open a deal in that state, and
    // refusing every pair change is what makes the damage permanent. Let such
    // a bot be given its one pair back; a single-pair bot that still HAS its
    // pair keeps refusing, and still takes exactly one pair either way.
    const repairEmptyPair =
      !oldSettings.settings.useMulti && !oldSettings.settings.pair?.length
    const acceptsPair = oldSettings.settings.useMulti || repairEmptyPair
    if (
      settings.pair &&
      (!acceptsPair || (repairEmptyPair && settings.pair.length > 1))
    ) {
      return {
        status: StatusEnum.notok,
        reason: 'Cannot change pair for non-multi pairs bot',
        data: null,
      }
    }
    if (settings.pair && acceptsPair && settings.pair.length === 0) {
      return {
        status: StatusEnum.notok,
        reason: 'Need to specify at least one pair',
        data: null,
      }
    }
    if (settings.pair && acceptsPair) {
      const pairs = await this.pairsDb.readData(
        { pair: { $in: settings.pair } },
        {},
        {},
        true,
      )
      const symbolsMap: Map<
        string,
        { symbol: string; baseAsset: string; quoteAsset: string }
      > = new Map()
      if (pairs.status === StatusEnum.ok) {
        for (const p of pairs.data.result) {
          symbolsMap.set(p.pair, {
            symbol: p.pair,
            baseAsset: p.baseAsset.name,
            quoteAsset: p.quoteAsset.name,
          })
        }
        this.keepStoredSymbols(symbolsMap, settings.pair, oldSettings.symbol)
        if (symbolsMap.size) {
          set.$set.symbol = symbolsMap
        }
      }
    }

    // New deals only — a running combo deal keeps the settings snapshot it
    // opened with and keeps its resting orders. Same rule as changeDCABot.
    // Forum #5044.

    // Same as `changeDCABot`: one write, so the worker never reloads old stats.
    if (resetStats || (resetBaseAsset && oldSettings.stats)) {
      Object.assign(set.$set, {
        stats: resetStats
          ? statsAfterProfitCurrencyChange(oldSettings.stats, {
              to: `${settings.profitCurrency}`,
              long: oldSettings.settings.strategy !== StrategyEnum.short,
              futures: !!oldSettings.settings.futures,
            })
          : statsAfterReset(oldSettings.stats),
        symbolStats: null,
        resetStatsAfter: +new Date(),
      })
    }
    const saveBotRequest = await this.comboBotDb.updateData(
      { _id: id, userId },
      set,
      true,
      true,
    )
    if (saveBotRequest.status === StatusEnum.ok) {
      await updateRelatedBotsInVar([
        ...new Set([...(vars?.list ?? []), ...(oldSettings.vars?.list ?? [])]),
      ])
      const find = this.comboBots.find(
        (b) => b.id === id && b.userId === userId,
      )
      if (
        (settingKeys.length > 0 &&
          !(settingKeys.length === 1 && settingKeys[0] === 'name')) ||
        forceRestart
      ) {
        if (
          ['open', 'range', 'error', 'monitoring'].includes(
            oldSettings.status,
          ) ||
          forceRestart
        ) {
          // A TP/SL-only save used to route to setNewTp, which walks the open
          // deals and re-points their tpPerc/slPerc. That is the same
          // apply-to-running-deals behaviour as the full reload, just cheaper,
          // so it goes too: the worker soft-reloads to pick the new settings up
          // for the NEXT deal and every live deal keeps its own target.
          if (find) {
            this.getWorkerById(find.worker)?.postMessage({
              do: 'method',
              botType: BotType.combo,
              botId: id,
              method: 'reloadBot',
              args: [id, forceRestart, true],
            })
          } else {
            this.handleWarn(`Bot ${id} not found in changeComboBot`)
          }
        }
        if (
          settingKeys.length > 0 &&
          settingKeys.length === 1 &&
          settingKeys[0] === 'name'
        ) {
          if (
            ['open', 'range', 'error', 'monitoring'].includes(
              oldSettings.status,
            )
          ) {
            if (find) {
              this.getWorkerById(find.worker)?.postMessage({
                do: 'method',
                botType: BotType.combo,
                botId: id,
                method: 'changeName',
                args: [settings.name],
              })
            }
          }
        }
      }
      // The combo schema drops the fields it does not declare. A submitted
      // setting the bot does not store is not a change. Spec 638 §2.5.
      const savedSettings = saveBotRequest.data.settings
      const storedPatch = onlyStoredSettings(
        settings,
        oldSettings.settings,
        savedSettings,
      )
      const changeText = [
        // As saved: what the save corrects (venue flags) is not a change.
        botChangeDescription(
          {
            settings: settingsAsSaved(set.$set.settings, savedSettings),
            vars,
            pairSource,
          },
          oldSettings,
        ),
        trail?.event?.extra,
      ]
        .filter(Boolean)
        .join(', ')
      if (changeText && !trail?.event?.skip) {
        this.botEventDb.createData({
          userId: saveBotRequest.data.userId,
          botId: saveBotRequest.data._id,
          botType: BotType.combo,
          event: BOT_CHANGE_EVENT,
          description: `${trail?.event?.title ?? 'Combo bot settings were changed'} ${changeText}`,
          metadata: JSON.stringify(
            getObjectsDiff(
              { ...oldSettings.settings },
              { ...oldSettings.settings, ...storedPatch },
            ),
          ),
          paperContext,
        })
      }
      this.recordChangeTrail({
        userId: saveBotRequest.data.userId,
        botId: `${saveBotRequest.data._id}`,
        botType: BotType.combo,
        scope: 'bot',
        action: trail?.action ?? 'update_settings',
        actor: resolveChangeTrailActor(actor),
        changes: settingsChanges(
          oldSettings.settings as unknown as Record<string, unknown>,
          storedPatch,
        ),
        ...(trail?.reason ? { reason: trail.reason } : {}),
        paperContext,
      })
      return await this.getBot(
        BotType.combo,
        userId,
        id,
        undefined,
        paperContext,
      )
    }
    return saveBotRequest
  }

  public async changeHedgeComboBot(
    input: {
      long: Partial<ComboBotSettings> & { id: string; vars?: BotVars | null }
      short: Partial<ComboBotSettings> & { id: string; vars?: BotVars | null }
      id: string
      sharedSettings?: HedgeBotSettings
    },
    userId: string,
    paperContext: boolean,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<typeof this.getBot>>(
        BotType.hedgeCombo,
        'changeHedgeComboBot',
        false,
        input,
        userId,
        paperContext,
      )
    }
    const { id, long, short, sharedSettings } = input
    const bot = await hedgeComboBotDb.readData(
      {
        _id: id,
        userId,
        isDeleted: { $ne: true },
      },
      {},
      { populate: ['bots'] },
    )

    if (bot.status === StatusEnum.notok) {
      return bot
    }
    if (bot.status === StatusEnum.ok && bot.data && !bot.data.result) {
      return this.entityNotFound('Bot')
    }
    {
      const stored = bot.data.result as unknown as {
        bots?: { _id: unknown; settings?: unknown; vars?: BotVars | null }[]
        sharedSettings?: HedgeBotSettings
      }
      const shared = {
        ...(stored.sharedSettings ?? {}),
        ...(sharedSettings ?? {}),
      } as HedgeBotSettings
      const skip = { skipSl: !!shared.useSl, skipTp: !!shared.useTp }
      const leg = (
        l: { id: string; vars?: BotVars | null } & Record<string, unknown>,
        label: string,
      ) => {
        const { id: legId, vars: legVars, ...legSettings } = l
        const old = (stored.bots ?? []).find((b) => `${b._id}` === `${legId}`)
        return this.botProtectionNumbersRefusal(
          old?.settings,
          legSettings,
          legVars ?? old?.vars,
          skip,
          label,
        )
      }
      const numbersRefusal =
        (long ? leg(long, 'Long bot') : null) ??
        (short ? leg(short, 'Short bot') : null) ??
        this.botProtectionNumbersRefusal(
          stored.sharedSettings,
          sharedSettings,
          null,
          {},
          'Hedge',
        )
      if (numbersRefusal) {
        return numbersRefusal
      }
    }
    const queries: Promise<unknown>[] = []

    bot.data.result.bots.forEach((b) => {
      if (sharedSettings?.useSl && !b.flags?.includes(BotFlags.externalSl)) {
        queries.push(
          this.comboBotDb.updateData(
            { _id: b._id },
            { $addToSet: { flags: BotFlags.externalSl } },
          ),
        )
      }
      if (sharedSettings?.useTp && !b.flags?.includes(BotFlags.externalTp)) {
        queries.push(
          this.comboBotDb.updateData(
            { _id: b._id },
            { $addToSet: { flags: BotFlags.externalTp } },
          ),
        )
      }
      if (!sharedSettings?.useSl && b.flags?.includes(BotFlags.externalSl)) {
        queries.push(
          this.comboBotDb.updateData(
            { _id: b._id },
            { $pull: { flags: BotFlags.externalSl } },
          ),
        )
      }
      if (!sharedSettings?.useTp && b.flags?.includes(BotFlags.externalTp)) {
        queries.push(
          this.comboBotDb.updateData(
            { _id: b._id },
            { $pull: { flags: BotFlags.externalTp } },
          ),
        )
      }
    })

    await Promise.all(queries)
    const diff = getObjectsDiff(
      bot.data.result.sharedSettings ?? {},
      sharedSettings ?? {},
    )
    const changed =
      !!Object.keys(diff?.added)?.length ||
      !!Object.keys(diff?.deleted)?.length ||
      !!Object.keys(diff?.updated)?.length
    if (changed) {
      await hedgeComboBotDb.updateData(
        { _id: bot.data.result._id },
        { $set: { sharedSettings } },
      )
      const find = this.hedgeComboBots.find(
        (b) => b.id === id && b.userId === userId,
      )
      if (find) {
        this.getWorkerById(find.worker)?.postMessage({
          do: 'method',
          botType: BotType.hedgeCombo,
          botId: id,
          method: 'reload',
          args: [id],
        })
      }
    }
    await Promise.all(
      bot.data.result.bots.map(
        async (b) =>
          await this.callExternalBotService(
            BotType.combo,
            'changeComboBot',
            false,
            b.settings.strategy === StrategyEnum.long ? long : short,
            userId,
            paperContext,
            changed,
          ),
      ),
    )

    return await this.getBot(
      BotType.hedgeCombo,
      userId,
      id,
      undefined,
      paperContext,
    )
  }

  public async changeHedgeDcaBot(
    input: {
      long: Partial<ComboBotSettings> & { id: string; vars?: BotVars | null }
      short: Partial<ComboBotSettings> & { id: string; vars?: BotVars | null }
      id: string
      sharedSettings?: HedgeBotSettings
      /** Spec 638: what `changeSignalBot` changed on the container itself. */
      signalChange?: string
    },
    userId: string,
    paperContext: boolean,
    /** Spec 347: set only by `changeSignalBot`. */
    signalBot = false,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<typeof this.getBot>>(
        BotType.hedgeDca,
        'changeHedgeDcaBot',
        false,
        input,
        userId,
        paperContext,
        signalBot,
      )
    }
    const { id, long, short, sharedSettings } = input
    const bot = await hedgeDCABotDb.readData(
      {
        _id: id,
        userId,
        isDeleted: { $ne: true },
      },
      {},
      { populate: ['bots'] },
    )

    if (bot.status === StatusEnum.notok) {
      return bot
    }
    if (bot.status === StatusEnum.ok && bot.data && !bot.data.result) {
      return this.entityNotFound('Bot')
    }
    // Spec 347: a Signal Bot's legs are mirrored from one form; editing them
    // apart would break the mirror.
    if ((bot.data.result.kind === 'signal') !== signalBot) {
      return {
        status: StatusEnum.notok as const,
        reason: signalBot
          ? 'Bot is not a Signal Bot'
          : 'Signal Bots are changed with changeSignalBot',
        data: null,
      }
    }
    {
      const stored = bot.data.result as unknown as {
        bots?: { _id: unknown; settings?: unknown; vars?: BotVars | null }[]
        sharedSettings?: HedgeBotSettings
      }
      const shared = {
        ...(stored.sharedSettings ?? {}),
        ...(sharedSettings ?? {}),
      } as HedgeBotSettings
      const skip = { skipSl: !!shared.useSl, skipTp: !!shared.useTp }
      const leg = (
        l: { id: string; vars?: BotVars | null } & Record<string, unknown>,
        label: string,
      ) => {
        const { id: legId, vars: legVars, ...legSettings } = l
        const old = (stored.bots ?? []).find((b) => `${b._id}` === `${legId}`)
        return this.botProtectionNumbersRefusal(
          old?.settings,
          legSettings,
          legVars ?? old?.vars,
          skip,
          label,
        )
      }
      const numbersRefusal =
        (long ? leg(long, 'Long bot') : null) ??
        (short ? leg(short, 'Short bot') : null) ??
        this.botProtectionNumbersRefusal(
          stored.sharedSettings,
          sharedSettings,
          null,
          {},
          'Hedge',
        )
      if (numbersRefusal) {
        return numbersRefusal
      }
    }
    const queries: Promise<unknown>[] = []

    bot.data.result.bots.forEach((b) => {
      if (sharedSettings?.useSl && !b.flags?.includes(BotFlags.externalSl)) {
        queries.push(
          this.dcaBotDb.updateData(
            { _id: b._id },
            { $addToSet: { flags: BotFlags.externalSl } },
          ),
        )
      }
      if (sharedSettings?.useTp && !b.flags?.includes(BotFlags.externalTp)) {
        queries.push(
          this.dcaBotDb.updateData(
            { _id: b._id },
            { $addToSet: { flags: BotFlags.externalTp } },
          ),
        )
      }
      if (!sharedSettings?.useSl && b.flags?.includes(BotFlags.externalSl)) {
        queries.push(
          this.dcaBotDb.updateData(
            { _id: b._id },
            { $pull: { flags: BotFlags.externalSl } },
          ),
        )
      }
      if (!sharedSettings?.useTp && b.flags?.includes(BotFlags.externalTp)) {
        queries.push(
          this.dcaBotDb.updateData(
            { _id: b._id },
            { $pull: { flags: BotFlags.externalTp } },
          ),
        )
      }
    })

    await Promise.all(queries)
    const diff = getObjectsDiff(
      bot.data.result.sharedSettings ?? {},
      sharedSettings ?? {},
    )
    const changed =
      !!Object.keys(diff?.added)?.length ||
      !!Object.keys(diff?.deleted)?.length ||
      !!Object.keys(diff?.updated)?.length
    if (changed) {
      await hedgeDCABotDb.updateData(
        { _id: bot.data.result._id },
        { $set: { sharedSettings } },
      )
      const find = this.hedgeDcaBots.find(
        (b) => b.id === id && b.userId === userId,
      )
      if (find) {
        this.getWorkerById(find.worker)?.postMessage({
          do: 'method',
          botType: BotType.hedgeDca,
          botId: id,
          method: 'reload',
          args: [id],
        })
      }
    }
    // Spec 638: one Signal Bot save is one event. Compared before the saves.
    const legChange = (strategy: StrategyEnum) => {
      const old = bot.data.result.bots.find(
        (b) => b.settings.strategy === strategy,
      )
      const {
        id: _id,
        vars,
        ...settings
      } = strategy === StrategyEnum.long ? long : short
      return old ? botChangeDescription({ settings, vars }, old) : ''
    }
    const legEvents = signalBot
      ? signalLegEvents(
          legChange(StrategyEnum.long),
          legChange(StrategyEnum.short),
          input.signalChange,
        )
      : null
    await Promise.all(
      bot.data.result.bots.map(async (b) => {
        const isLong = b.settings.strategy === StrategyEnum.long
        return await this.callExternalBotService(
          BotType.dca,
          'changeDCABot',
          false,
          isLong ? long : short,
          userId,
          paperContext,
          changed,
          ...(legEvents
            ? [undefined, { event: isLong ? legEvents.long : legEvents.short }]
            : []),
        )
      }),
    )

    return await this.getBot(
      BotType.hedgeDca,
      userId,
      id,
      undefined,
      paperContext,
    )
  }

  @IdMute(
    mutex,
    (_userId: string, { id }: { id: string }) => `changeStatus${id}`,
  )
  public async changeStatus(
    userId: string,
    input: {
      status: BotStatusEnum
      id: string
      cancelPartiallyFilled?: boolean
      type?: BotType
      closeType?: CloseDCATypeEnum
      buyType?: BuyTypeEnum
      buyAmount?: number
      buyCount?: string
      closeGridType?: CloseGRIDTypeEnum
      hedgeConfig?: { [x in StrategyEnum]: ActionsEnum }
    },
    paperContext: boolean,
    restart = false,
    ignoreStats = false,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<typeof this.getBot>>(
        input.type ?? BotType.grid,
        'changeStatus',
        false,
        userId,
        input,
        paperContext,
        restart,
        ignoreStats,
      )
    }
    const {
      id,
      status,
      buyCount,
      buyType,
      buyAmount,
      cancelPartiallyFilled,
      closeType,
      closeGridType,
    } = input
    let { type } = input
    if (!type) {
      type = BotType.grid
    }
    if (status === 'open') {
      if (type === BotType.grid) {
        const findBot = this.bots.find(
          (bot) => bot.id === id && bot.userId === userId,
        )
        if (findBot) {
          this.getWorkerById(findBot.worker)?.postMessage({
            do: 'method',
            botType: BotType.grid,
            botId: id,
            method: 'setStatus',
            args: [status, undefined, buyType, buyCount, buyAmount],
          })
        } else {
          const botData = await this.botDb.readData({
            _id: id,
            userId,
            isDeleted: { $ne: true },
          })

          if (botData.data?.result) {
            const refused = await this.refuseStartWithoutExchange(
              userId,
              botData.data.result,
            )
            if (refused) {
              return refused
            }
            await this.createNewBot(
              id,
              type,
              userId,
              botData.data.result.exchange,
              botData.data?.result?.uuid || '',
              [
                id,
                botData.data.result.exchange,
                restart,
                true,
                restart,
                ignoreStats,
              ],
              (worker) => {
                worker.postMessage({
                  do: 'method',
                  botType: type,
                  botId: id,
                  method: 'setStatus',
                  args: [status, undefined, buyType, buyCount, buyAmount],
                })
              },
              paperContext,
            )
          } else {
            return this.entityNotFound('Bot')
          }
        }
      } else if (type === BotType.combo) {
        const findBot = this.comboBots.find(
          (bot) => bot.id === id && bot.userId === userId,
        )
        if (findBot) {
          this.getWorkerById(findBot.worker)?.postMessage({
            do: 'method',
            botType: BotType.combo,
            botId: id,
            method: 'setStatus',
            args: [id, status],
          })
        } else {
          const botData = await this.comboBotDb.readData({
            _id: id,
            userId,
            isDeleted: { $ne: true },
          })
          if (botData.data?.result) {
            const refused = await this.refuseStartWithoutExchange(
              userId,
              botData.data.result,
            )
            if (refused) {
              return refused
            }
            await this.createNewBot(
              id,
              type,
              userId,
              botData.data.result.exchange,
              botData.data?.result?.uuid || '',
              [id, botData.data.result.exchange, true, restart],
              (worker) => {
                worker.postMessage({
                  do: 'method',
                  botType: type,
                  botId: id,
                  method: 'setStatus',
                  args: [id, status],
                })
              },
              paperContext,
            )
          } else {
            return this.entityNotFound('Bot')
          }
        }
      } else if (type === BotType.hedgeCombo) {
        const findBot = this.hedgeComboBots.find(
          (bot) => bot.id === id && bot.userId === userId,
        )
        if (findBot) {
          this.getWorkerById(findBot.worker)?.postMessage({
            do: 'method',
            botType: BotType.hedgeCombo,
            botId: id,
            method: 'setStatus',
            args: [id, status, undefined, restart, false, input.hedgeConfig],
          })
        } else {
          const botData = await hedgeComboBotDb.readData(
            {
              _id: id,
              userId,
              isDeleted: { $ne: true },
            },
            {},
            { populate: { path: 'bots', select: 'exchange _id' } },
          )
          if (botData.data?.result) {
            await this.createNewBot(
              id,
              type,
              userId,
              botData.data.result.bots[0].exchange,
              botData.data?.result?.uuid || '',
              [
                {
                  botType: BotType.hedgeCombo,
                  id,
                  bots: botData.data.result.bots.map((d) => ({
                    id: `${d._id}`,
                    type: BotType.combo,
                  })),
                  paperContext: botData.data.result.paperContext,
                  userId: botData.data.result.userId,
                },
              ],
              (worker) => {
                worker.postMessage({
                  do: 'method',
                  botType: type,
                  botId: id,
                  method: 'setStatus',
                  args: [
                    id,
                    status,
                    undefined,
                    restart,
                    false,
                    input.hedgeConfig,
                  ],
                })
              },
              paperContext,
            )
          } else {
            return this.entityNotFound('Bot')
          }
        }
      } else if (type === BotType.hedgeDca) {
        const findBot = this.hedgeDcaBots.find(
          (bot) => bot.id === id && bot.userId === userId,
        )
        if (findBot) {
          this.getWorkerById(findBot.worker)?.postMessage({
            do: 'method',
            botType: BotType.hedgeDca,
            botId: id,
            method: 'setStatus',
            args: [id, status, undefined, restart, false, input.hedgeConfig],
          })
        } else {
          const botData = await hedgeDCABotDb.readData(
            {
              _id: id,
              userId,
              isDeleted: { $ne: true },
            },
            {},
            { populate: { path: 'bots', select: 'exchange _id' } },
          )
          if (botData.data?.result) {
            await this.createNewBot(
              id,
              type,
              userId,
              botData.data.result.bots[0].exchange,
              botData.data?.result?.uuid || '',
              [
                {
                  botType: BotType.hedgeDca,
                  id,
                  bots: botData.data.result.bots.map((d) => ({
                    id: `${d._id}`,
                    type: BotType.dca,
                  })),
                  paperContext: botData.data.result.paperContext,
                  userId: botData.data.result.userId,
                },
              ],
              (worker) => {
                worker.postMessage({
                  do: 'method',
                  botType: type,
                  botId: id,
                  method: 'setStatus',
                  args: [
                    id,
                    status,
                    undefined,
                    restart,
                    false,
                    input.hedgeConfig,
                  ],
                })
              },
              paperContext,
            )
          } else {
            return this.entityNotFound('Bot')
          }
        }
      } else {
        const findBot = this.dcaBots.find(
          (bot) => bot.id === id && bot.userId === userId,
        )
        if (findBot) {
          this.getWorkerById(findBot.worker)?.postMessage({
            do: 'method',
            botType: BotType.dca,
            botId: id,
            method: 'setStatus',
            args: [id, status],
          })
        } else {
          const botData = await this.dcaBotDb.readData({
            _id: id,
            userId,
            isDeleted: { $ne: true },
          })
          if (botData.data?.result) {
            const refused = await this.refuseStartWithoutExchange(
              userId,
              botData.data.result,
            )
            if (refused) {
              return refused
            }
            await this.createNewBot(
              id,
              type,
              userId,
              botData.data.result.exchange,
              botData.data?.result?.uuid || '',
              [id, botData.data.result.exchange, true, restart],
              (worker) => {
                worker.postMessage({
                  do: 'method',
                  botType: type,
                  botId: id,
                  method: 'setStatus',
                  args: [id, status],
                })
              },
              paperContext,
              botData.data.result.settings.type ?? DCATypeEnum.regular,
            )
          } else {
            return this.entityNotFound('Bot')
          }
        }
      }
    } else if (status === 'closed') {
      if (type === BotType.grid) {
        const bot = this.bots.find(
          (bot) => bot.id === id && bot.userId === userId,
        )
        if (bot) {
          this.getWorkerById(bot.worker)?.postMessage({
            do: 'method',
            botType: BotType.grid,
            botId: id,
            method: 'setStatus',
            args: [
              status,
              cancelPartiallyFilled,
              undefined,
              undefined,
              undefined,
              closeGridType,
            ],
          })
        } else {
          const closed = await this.closeExchangeRemovedBot(
            BotType.grid,
            userId,
            id,
          )
          if (!closed) {
            return this.entityNotFound('Bot')
          }
        }
      } else if (type === BotType.combo) {
        const bot = this.comboBots.find(
          (bot) => bot.id === id && bot.userId === userId,
        )
        if (bot) {
          this.getWorkerById(bot.worker)?.postMessage({
            do: 'method',
            botType: BotType.combo,
            botId: id,
            method: 'setStatus',
            args: [id, status, closeType],
          })
        } else {
          const closed = await this.closeExchangeRemovedBot(
            BotType.combo,
            userId,
            id,
          )
          if (!closed) {
            return this.entityNotFound('Bot')
          }
        }
      } else if (type === BotType.hedgeCombo) {
        const bot = this.hedgeComboBots.find(
          (bot) => bot.id === id && bot.userId === userId,
        )
        if (bot) {
          this.getWorkerById(bot.worker)?.postMessage({
            do: 'method',
            botType: BotType.hedgeCombo,
            botId: id,
            method: 'setStatus',
            args: [id, status, closeType],
          })
        } else {
          this.handleLog(`Hedge combo bot ${id} not found in changeStatus`)
          // Never demote a user-set `archive` status: a stray close signal for
          // an archived hedge bot (not in orchestrator memory) must be a no-op,
          // not silently un-archive it. Guard the direct fallback write.
          await hedgeComboBotDb.updateData(
            { _id: id, userId, status: { $ne: BotStatusEnum.archive } },
            { $set: { status: BotStatusEnum.closed } },
          )
        }
      } else if (type === BotType.hedgeDca) {
        const bot = this.hedgeDcaBots.find(
          (bot) => bot.id === id && bot.userId === userId,
        )
        if (bot) {
          this.getWorkerById(bot.worker)?.postMessage({
            do: 'method',
            botType: BotType.hedgeDca,
            botId: id,
            method: 'setStatus',
            args: [id, status, closeType],
          })
        } else {
          this.handleLog(`Hedge dca bot ${id} not found in changeStatus`)
          // Never demote a user-set `archive` status: a stray close signal for
          // an archived hedge bot (not in orchestrator memory) must be a no-op,
          // not silently un-archive it. Guard the direct fallback write.
          await hedgeDCABotDb.updateData(
            { _id: id, userId, status: { $ne: BotStatusEnum.archive } },
            { $set: { status: BotStatusEnum.closed } },
          )
        }
      } else {
        const bot = this.dcaBots.find(
          (bot) => bot.id === id && bot.userId === userId,
        )
        if (bot) {
          this.getWorkerById(bot.worker)?.postMessage({
            do: 'method',
            botType: BotType.dca,
            botId: id,
            method: 'setStatus',
            args: [id, status, closeType],
          })
        } else {
          const closed = await this.closeExchangeRemovedBot(
            BotType.dca,
            userId,
            id,
          )
          if (!closed) {
            return this.entityNotFound('Bot')
          }
        }
      }
    }
    // Spec 081 — a manual buy is only what a branch above actually applied
    // (grid -> open). Writing this from the presence of the optional input
    // labelled every grid Stop a "Manual buy" the user never made.
    for (const event of buyDialogEventsFor({
      userId,
      botId: id,
      type,
      status,
      buyType,
      buyCount,
      paperContext,
    })) {
      this.botEventDb.createData(event)
    }
    return await this.getBot(type, userId, id, undefined, paperContext)
  }

  /**
   * Re-establish the user-stream subscriptions of every bot this host runs
   * on one exchange account (core spec 002 §4.3). Internal-API method: the
   * fill-failsafe calls it over the bot-service rabbit queues when a
   * `RECONCILE VIA SWEEP` it published was not acknowledged by any bot on
   * the account. Returns the number of bots asked to resubscribe.
   */
  public async resubscribeUserStream(exchangeUUID: string): Promise<number> {
    if (!exchangeUUID) {
      return 0
    }
    if (!this.useBots) {
      return (
        (await this.callExternalBotService<number>(
          'allWithHedge',
          'resubscribeUserStream',
          false,
          exchangeUUID,
        )) ?? 0
      )
    }
    const targets = [
      ...this.bots,
      ...this.dcaBots,
      ...this.comboBots,
      ...this.hedgeComboBots,
      ...this.hedgeDcaBots,
    ].filter((b) => b.uuid === exchangeUUID)
    let sent = 0
    for (const b of targets) {
      const worker = this.getWorkerById(b.worker)
      if (!worker) {
        continue
      }
      worker.postMessage({
        do: 'method',
        botType: b.type,
        botId: b.id,
        method: 'resubscribeUserStream',
        args: ['sweep unacknowledged'],
      })
      sent += 1
    }
    this.handleLog(
      `Resubscribe user stream requested for ${exchangeUUID}: ${sent} bot(s)`,
    )
    return sent
  }

  public async restartBot(
    userId: string,
    input: {
      id: string
      type: BotType
    },
    paperContext: boolean,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<string>>(
        input.type,
        'restartBot',
        false,
        userId,
        input,
        paperContext,
      )
    }
    const { id, type } = input
    if (type === BotType.grid) {
      const findBot = this.bots.find(
        (bot) => bot.id === id && bot.userId === userId,
      )
      if (findBot) {
        this.getWorkerById(findBot.worker)?.postMessage({
          do: 'method',
          botType: type,
          botId: id,
          method: 'reloadBot',
          args: [id],
        })
      } else {
        const botData = await this.botDb.readData({
          _id: id,
          userId,
          isDeleted: { $ne: true },
        })
        if (botData.data?.result) {
          await this.createNewBot(
            id,
            type,
            userId,
            botData.data.result.exchange,
            botData.data?.result?.uuid || '',
            [id, botData.data.result.exchange],
            (worker) => {
              worker.postMessage({
                do: 'method',
                botType: type,
                botId: id,
                method: 'reloadBot',
                args: [id],
              })
            },
            paperContext,
          )
        }
      }
    } else if (type === BotType.combo) {
      const findBot = this.comboBots.find(
        (bot) => bot.id === id && bot.userId === userId,
      )
      if (findBot) {
        this.getWorkerById(findBot.worker)?.postMessage({
          do: 'method',
          botType: BotType.combo,
          botId: id,
          method: 'reloadBot',
          args: [id],
        })
      } else {
        const botData = await this.comboBotDb.readData({
          _id: id,
          userId,
          isDeleted: { $ne: true },
        })
        if (botData.data?.result) {
          await this.createNewBot(
            id,
            type,
            userId,
            botData.data.result.exchange,
            botData.data?.result?.uuid || '',
            [id, botData.data.result.exchange],
            (worker) => {
              worker.postMessage({
                do: 'method',
                botType: type,
                botId: id,
                method: 'reloadBot',
                args: [id],
              })
            },
            paperContext,
          )
        } else {
          return this.entityNotFound('Bot')
        }
      }
    } else if (type === BotType.hedgeCombo) {
      const findBot = this.hedgeComboBots.find(
        (bot) => bot.id === id && bot.userId === userId,
      )
      if (findBot) {
        this.getWorkerById(findBot.worker)?.postMessage({
          do: 'method',
          botType: BotType.hedgeCombo,
          botId: id,
          method: 'reloadBot',
          args: [id],
        })
      }
    } else if (type === BotType.hedgeDca) {
      const findBot = this.hedgeDcaBots.find(
        (bot) => bot.id === id && bot.userId === userId,
      )
      if (findBot) {
        this.getWorkerById(findBot.worker)?.postMessage({
          do: 'method',
          botType: BotType.hedgeDca,
          botId: id,
          method: 'reloadBot',
          args: [id],
        })
      }
    } else {
      const findBot = this.dcaBots.find(
        (bot) => bot.id === id && bot.userId === userId,
      )
      if (findBot) {
        this.getWorkerById(findBot.worker)?.postMessage({
          do: 'method',
          botType: BotType.dca,
          botId: id,
          method: 'reloadBot',
          args: [id],
        })
      } else {
        const botData = await this.dcaBotDb.readData({
          _id: id,
          userId,
          isDeleted: { $ne: true },
        })
        if (botData.data?.result) {
          await this.createNewBot(
            id,
            type,
            userId,
            botData.data.result.exchange,
            botData.data?.result?.uuid || '',
            [id, botData.data.result.exchange],
            (worker) => {
              worker.postMessage({
                do: 'method',
                botType: type,
                botId: id,
                method: 'reloadBot',
                args: [id],
              })
            },
            paperContext,
            botData.data.result.settings.type ?? DCATypeEnum.regular,
          )
        } else {
          return this.entityNotFound('Bot')
        }
      }
    }
    this.botEventDb.createData({
      userId: userId,
      botId: id,
      botType: type,
      event: 'Restart',
      description: 'Bot restarted',
      paperContext,
    })
    return {
      status: StatusEnum.ok,
      reason: null,
      data: 'Restart signal sent',
    }
  }

  /**
   * Ids (of `botIds`) that still have an open or starting deal — i.e. a deal
   * that may hold a venue position. Read from the deals collection itself, so
   * it is correct whether or not a worker has the bot loaded.
   */
  private async botsWithOpenDeals(
    type: BotType.dca | BotType.combo,
    botIds: string[],
  ): Promise<BaseReturn<{ result: Set<string> }>> {
    if (!botIds.length) {
      return {
        status: StatusEnum.ok,
        reason: null,
        data: { result: new Set() },
      }
    }
    const search = {
      botId: { $in: botIds },
      status: { $in: [DCADealStatusEnum.open, DCADealStatusEnum.start] },
    }
    const deals =
      type === BotType.combo
        ? await this.comboDealsDb.readData<{ botId: string }>(
            search,
            { botId: 1 },
            {},
            true,
          )
        : await this.dcaDealsDb.readData<{ botId: string }>(
            search,
            { botId: 1 },
            {},
            true,
          )
    if (deals.status !== StatusEnum.ok) {
      return deals
    }
    return {
      status: StatusEnum.ok,
      reason: null,
      data: { result: new Set(deals.data.result.map((d) => `${d.botId}`)) },
    }
  }

  public async deleteBot(
    userId: string,
    id: string,
    type: BotType,
    forceClose = false,
    paperContext: boolean,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<string>>(
        type,
        'deleteBot',
        false,
        userId,
        id,
        type,
        forceClose,
        paperContext,
      )
    }
    if (type && type === BotType.dca) {
      // Checked against the deals themselves, not the loaded bot's counters: a
      // bot no worker holds still has deals that may hold a position.
      const openDeals = await this.botsWithOpenDeals(BotType.dca, [id])
      if (openDeals.status !== StatusEnum.ok) {
        return openDeals
      }
      if (openDeals.data.result.size > 0) {
        return {
          status: StatusEnum.notok,
          reason: 'Cannot delete bot with active deal',
          data: null,
        }
      }
      const bot = this.dcaBots.find((b) => b.id === id && b.userId === userId)
      if (bot) {
        const getBot = await this.getDCABotFromDb(
          userId,
          id,
          undefined,
          paperContext,
        )
        if (getBot.status === StatusEnum.notok) {
          return getBot
        }
        if (!getBot) {
          return this.entityNotFound('Bot')
        }
        if (getBot.data.locked) {
          return {
            status: StatusEnum.notok,
            reason: 'Cannot delete bot when it is locked',
            data: null,
          }
        }
        if ((getBot.data?.dealsInBot.active ?? 0) > 0) {
          return {
            status: StatusEnum.notok,
            reason: 'Cannot delete bot with active deal',
            data: null,
          }
        }
        const worker = this.getWorkerById(bot.worker)
        const responseId = v4()
        if (forceClose) {
          worker?.postMessage({
            do: 'method',
            botType: BotType.dca,
            botId: id,
            method: 'stop',
            args: [CloseDCATypeEnum.leave, true],
            responseId,
          })
        } else {
          worker?.postMessage({
            do: 'method',
            botType: BotType.dca,
            botId: id,
            method: 'stop',
            args: [CloseDCATypeEnum.cancel],
            responseId,
          })
          worker?.postMessage({
            do: 'delete',
            botType: BotType.dca,
            botId: id,
          })
        }
        this.dcaBots = this.dcaBots.filter((b) => b.id !== id)
        if (worker) {
          await this.updateResponseQueue(
            responseId,
            async () =>
              await this.changeWorkerBots(type, id, worker.threadId, -1),
          )
        }
      }

      const deleteBotRequest = await this.dcaBotDb.updateData(
        {
          _id: id,
          userId,
        },
        {
          $set: {
            isDeleted: true,
            deleteTime: +new Date() + 30 * 24 * 60 * 60 * 1000,
          },
        },
        true,
      )
      if (deleteBotRequest.status === StatusEnum.ok) {
        await updateRelatedBotsInVar([
          ...new Set([...(deleteBotRequest?.data?.vars?.list ?? [])]),
        ])
        await this.dcaDealsDb.updateManyData(
          { botId: id },
          { $set: { isDeleted: true } },
        )
        this.checkBigAccount(userId, 'remove')
        return {
          status: StatusEnum.ok,
          reason: 'Bot was deleted',
          data: null,
        }
      }
      return deleteBotRequest
    } else if (type && type === BotType.combo) {
      // Checked against the deals themselves, not the loaded bot's counters: a
      // bot no worker holds still has deals that may hold a position.
      const openDeals = await this.botsWithOpenDeals(BotType.combo, [id])
      if (openDeals.status !== StatusEnum.ok) {
        return openDeals
      }
      if (openDeals.data.result.size > 0) {
        return {
          status: StatusEnum.notok,
          reason: 'Cannot delete bot with active deal',
          data: null,
        }
      }
      const bot = this.comboBots.find((b) => b.id === id && b.userId === userId)
      if (bot) {
        const getBot = await this.getComboBotFromDb(
          userId,
          id,
          undefined,
          paperContext,
        )
        if (getBot.status === StatusEnum.notok) {
          return getBot
        }
        if (!getBot) {
          return this.entityNotFound('Bot')
        }
        if (getBot.data.locked) {
          return {
            status: StatusEnum.notok,
            reason: 'Cannot delete bot when it is locked',
            data: null,
          }
        }
        if ((getBot.data?.dealsInBot.active ?? 0) > 0) {
          return {
            status: StatusEnum.notok,
            reason: 'Cannot delete bot with active deal',
            data: null,
          }
        }
        const worker = this.getWorkerById(bot.worker)
        const responseId = v4()
        if (forceClose) {
          worker?.postMessage({
            do: 'method',
            botType: BotType.combo,
            botId: id,
            method: 'stop',
            args: [CloseDCATypeEnum.leave, true],
            responseId,
          })
        } else {
          worker?.postMessage({
            do: 'method',
            botType: BotType.combo,
            botId: id,
            method: 'stop',
            args: [CloseDCATypeEnum.cancel],
            responseId,
          })
          worker?.postMessage({
            do: 'delete',
            botType: BotType.combo,
            botId: id,
          })
        }
        this.comboBots = this.comboBots.filter((b) => b.id !== id)
        if (worker) {
          await this.updateResponseQueue(
            responseId,
            async () =>
              await this.changeWorkerBots(type, id, worker.threadId, -1),
          )
        }
      }
      const deleteBotRequest = await this.comboBotDb.updateData(
        {
          _id: id,
          userId,
        },
        {
          $set: {
            isDeleted: true,
            deleteTime: +new Date() + 30 * 24 * 60 * 60 * 1000,
          },
        },
        true,
      )
      if (deleteBotRequest.status === StatusEnum.ok) {
        await updateRelatedBotsInVar([
          ...new Set([...(deleteBotRequest?.data?.vars?.list ?? [])]),
        ])
        this.botEventDb.createData({
          userId: userId,
          botId: id,
          botType: type,
          event: 'Delete',
          description: 'Bot deleted',
          paperContext,
        })
        await this.comboProfitDb.updateManyData(
          { botId: id },
          { $set: { isDeleted: true } },
        )
        this.checkBigAccount(userId, 'remove')
        return {
          status: StatusEnum.ok,
          reason: 'Bot was deleted',
          data: null,
        }
      }
      return deleteBotRequest
    } else if (type && type === BotType.hedgeCombo) {
      const bot = this.hedgeComboBots.find(
        (b) => b.id === id && b.userId === userId,
      )
      if (bot) {
        const getBot = await this.getHedgeComboBotFromDb(
          userId,
          id,
          undefined,
          paperContext,
        )
        if (getBot.status === StatusEnum.notok) {
          return getBot
        }
        if (!getBot) {
          return this.entityNotFound('Bot')
        }
        if (getBot.data.bots.some((b) => b.locked)) {
          return {
            status: StatusEnum.notok,
            reason: 'Cannot delete bot when it is locked',
            data: null,
          }
        }
        if (getBot.data?.bots?.some((b) => b.dealsInBot.active > 0)) {
          return {
            status: StatusEnum.notok,
            reason: 'Cannot delete bot with active deal',
            data: null,
          }
        }
        const worker = this.getWorkerById(bot.worker)
        const responseId = v4()
        if (forceClose) {
          worker?.postMessage({
            do: 'method',
            botType: BotType.hedgeCombo,
            botId: id,
            method: 'setStatus',
            args: [id, BotStatusEnum.closed, CloseDCATypeEnum.leave],
            responseId,
          })
        } else {
          worker?.postMessage({
            do: 'method',
            botType: BotType.hedgeCombo,
            botId: id,
            method: 'setStatus',
            args: [id, BotStatusEnum.closed, CloseDCATypeEnum.cancel],
            responseId,
          })
          worker?.postMessage({
            do: 'delete',
            botType: BotType.hedgeCombo,
            botId: id,
          })
        }
        this.hedgeComboBots = this.hedgeComboBots.filter((b) => b.id !== id)
        if (worker) {
          await this.updateResponseQueue(
            responseId,
            async () =>
              await this.changeWorkerBots(type, id, worker.threadId, -1),
          )
        }
      }
      const set = {
        isDeleted: true,
        deleteTime: +new Date() + 30 * 24 * 60 * 60 * 1000,
      }
      const deleteBotRequest = await hedgeComboBotDb.updateData(
        {
          _id: id,
          userId,
        },
        {
          $set: set,
        },
      )
      if (deleteBotRequest.status === StatusEnum.ok) {
        this.botEventDb.createData({
          userId: userId,
          botId: id,
          botType: type,
          event: 'Delete',
          description: 'Bot deleted',
          paperContext,
        })
        const bot = await hedgeComboBotDb.readData({ _id: id, userId })
        for (const b of bot.data?.result.bots ?? []) {
          await this.callExternalBotService<BaseReturn<string>>(
            BotType.combo,
            'deleteBot',
            false,
            userId,
            `${b}`,
            BotType.combo,
            forceClose,
            paperContext,
          )
        }

        this.checkBigAccount(userId, 'remove')
        return {
          status: StatusEnum.ok,
          reason: 'Bot was deleted',
          data: null,
        }
      }
      return deleteBotRequest
    } else if (type && type === BotType.hedgeDca) {
      const bot = this.hedgeDcaBots.find(
        (b) => b.id === id && b.userId === userId,
      )
      if (bot) {
        const getBot = await this.getHedgeDcaBotFromDb(
          userId,
          id,
          undefined,
          paperContext,
        )
        if (getBot.status === StatusEnum.notok) {
          return getBot
        }
        if (!getBot) {
          return this.entityNotFound('Bot')
        }
        if (getBot.data.bots.some((b) => b.locked)) {
          return {
            status: StatusEnum.notok,
            reason: 'Cannot delete bot when it is locked',
            data: null,
          }
        }
        if (getBot.data?.bots?.some((b) => b.dealsInBot.active > 0)) {
          return {
            status: StatusEnum.notok,
            reason: 'Cannot delete bot with active deal',
            data: null,
          }
        }
        const worker = this.getWorkerById(bot.worker)
        const responseId = v4()
        if (forceClose) {
          worker?.postMessage({
            do: 'method',
            botType: BotType.hedgeDca,
            botId: id,
            method: 'setStatus',
            args: [id, BotStatusEnum.closed, CloseDCATypeEnum.leave],
            responseId,
          })
        } else {
          worker?.postMessage({
            do: 'method',
            botType: BotType.hedgeDca,
            botId: id,
            method: 'setStatus',
            args: [id, BotStatusEnum.closed, CloseDCATypeEnum.cancel],
            responseId,
          })
          worker?.postMessage({
            do: 'delete',
            botType: BotType.hedgeDca,
            botId: id,
          })
        }
        this.hedgeDcaBots = this.hedgeDcaBots.filter((b) => b.id !== id)
        if (worker) {
          await this.updateResponseQueue(
            responseId,
            async () =>
              await this.changeWorkerBots(type, id, worker.threadId, -1),
          )
        }
      }
      const set = {
        isDeleted: true,
        deleteTime: +new Date() + 30 * 24 * 60 * 60 * 1000,
      }
      const deleteBotRequest = await hedgeDCABotDb.updateData(
        {
          _id: id,
          userId,
        },
        {
          $set: set,
        },
      )
      if (deleteBotRequest.status === StatusEnum.ok) {
        this.botEventDb.createData({
          userId: userId,
          botId: id,
          botType: type,
          event: 'Delete',
          description: 'Bot deleted',
          paperContext,
        })
        const bot = await hedgeDCABotDb.readData({ _id: id, userId })
        for (const b of bot.data?.result.bots ?? []) {
          await this.callExternalBotService<BaseReturn<string>>(
            BotType.dca,
            'deleteBot',
            false,
            userId,
            `${b}`,
            BotType.dca,
            forceClose,
            paperContext,
          )
        }

        this.checkBigAccount(userId, 'remove')
        return {
          status: StatusEnum.ok,
          reason: 'Bot was deleted',
          data: null,
        }
      }
      return deleteBotRequest
    } else {
      const bot = this.bots.find((b) => b.id === id && b.userId === userId)
      if (bot) {
        const worker = this.getWorkerById(bot.worker)
        const responseId = v4()
        worker?.postMessage({
          do: 'method',
          botType: BotType.grid,
          botId: id,
          method: 'stop',
          args: [],
          responseId,
        })
        worker?.postMessage({
          do: 'delete',
          botType: BotType.grid,
          botId: id,
        })
        this.bots = this.bots.filter((b) => b.id !== id)
        if (worker) {
          await this.updateResponseQueue(
            responseId,
            async () =>
              await this.changeWorkerBots(type, id, worker.threadId, -1),
          )
        }
      }
      const deleteBotRequest = await this.botDb.updateData(
        {
          _id: id,
          userId,
        },
        {
          $set: {
            isDeleted: true,
            deleteTime: +new Date() + 30 * 24 * 60 * 60 * 1000,
          },
        },
      )
      if (deleteBotRequest.status === StatusEnum.ok) {
        this.botEventDb.createData({
          userId: userId,
          botId: id,
          botType: type,
          event: 'Delete',
          description: 'Bot deleted',
          paperContext,
        })
        await this.transactionDb.updateManyData(
          { botId: id },
          { $set: { isDeleted: true } },
        )
        this.checkBigAccount(userId, 'remove')
        return {
          status: StatusEnum.ok,
          reason: 'Bot was deleted',
          data: null,
        }
      }
      return deleteBotRequest
    }
  }

  public async findActiveGrid(filter: Record<string, unknown> = {}, skip = 0) {
    const data = await this.botDb.readData<{
      userId: string
      _id: string
      uuid: string
      exchange: ExchangeEnum
      paperContext?: boolean
    }>(
      {
        status: {
          $in: [
            BotStatusEnum.open,
            BotStatusEnum.range,
            BotStatusEnum.error,
            BotStatusEnum.monitoring,
          ],
        },
        isDeleted: { $ne: true },
        exchangeUnassigned: { $ne: true },
        ...filter,
      },
      {
        userId: 1,
        _id: 1,
        uuid: 1,
        exchange: 1,
        paperContext: 1,
      },
      { limit: 1000, skip },
      true,
      true,
    )
    if (data.status === StatusEnum.notok) {
      return []
    }
    let bots = data.data.result
    if (data.data.count > bots.length + skip) {
      const nextData = await this.findActiveGrid(
        filter,
        data.data.result.length + skip,
      )
      bots = [...bots, ...nextData]
    }
    return bots
  }

  public async findActiveDCA(filter: Record<string, unknown> = {}, skip = 0) {
    const data = await this.dcaBotDb.readData<
      RestartOrderRow & {
        _id: string
        userId: string
        exchange: ExchangeEnum
        uuid: string
        paperContext?: boolean
        settings: { type: DCATypeEnum }
        status: BotStatusEnum
        parentBotId?: string
      }
    >(
      {
        $and: [
          {
            $or: [
              { 'deals.active': { $gt: 0 } },
              {
                status: {
                  $in: [
                    BotStatusEnum.open,
                    BotStatusEnum.range,
                    BotStatusEnum.error,
                    BotStatusEnum.monitoring,
                  ],
                },
              },
            ],
          },
          {
            //parentBotId: { $exists: false },
            isDeleted: { $ne: true },
            exchangeUnassigned: { $ne: true },
            ...filter,
          },
        ],
      },
      {
        _id: 1,
        userId: 1,
        exchange: 1,
        uuid: 1,
        paperContext: 1,
        'settings.type': 1,
        status: 1,
        parentBotId: 1,
        ...restartOrderProjection,
      },
      {
        limit: 1000,
        skip,
      },
      true,
      true,
    )
    if (data.status === StatusEnum.notok) {
      return []
    }
    let bots = data.data.result
    if (data.data.count > bots.length + skip) {
      const nextData = await this.findActiveDCA(
        filter,
        data.data.result.length + skip,
      )
      bots = [...bots, ...nextData]
    }
    return bots
  }

  public async findActiveCombo(filter: Record<string, unknown> = {}, skip = 0) {
    const data = await this.comboBotDb.readData<
      RestartOrderRow & {
        _id: string
        userId: string
        exchange: ExchangeEnum
        uuid: string
        paperContext?: boolean
        status: BotStatusEnum
        parentBotId?: string
      }
    >(
      {
        $and: [
          {
            $or: [
              { 'deals.active': { $gt: 0 } },
              {
                status: {
                  $in: [
                    BotStatusEnum.open,
                    BotStatusEnum.range,
                    BotStatusEnum.error,
                    BotStatusEnum.monitoring,
                  ],
                },
              },
            ],
          },
          {
            isDeleted: { $ne: true },
            exchangeUnassigned: { $ne: true },
            ...filter,
          },
        ],
      },
      {
        _id: 1,
        userId: 1,
        exchange: 1,
        uuid: 1,
        paperContext: 1,
        status: 1,
        parentBotId: 1,
        ...restartOrderProjection,
      },
      { limit: 1000, skip },
      true,
      true,
    )
    if (data.status === StatusEnum.notok) {
      return []
    }
    let bots = data.data.result
    if (data.data.count > bots.length + skip) {
      const nextData = await this.findActiveCombo(
        filter,
        data.data.result.length + skip,
      )
      bots = [...bots, ...nextData]
    }
    return bots
  }

  public async findActiveHedgeCombo(
    filter: Record<string, unknown> = {},
    skip = 0,
  ) {
    const findChild = await this.findActiveCombo(
      { parentBotId: { $exists: true }, ...filter },
      skip,
    )
    const data = await hedgeComboBotDb.readData<{
      _id: string
      userId: string
      exchange: ExchangeEnum
      uuid: string
      paperContext?: boolean
      status: BotStatusEnum
      bots: string[]
    }>(
      Object.entries(filter).length > 0
        ? {
            _id: {
              $in: findChild.map((c) => new Types.ObjectId(c.parentBotId)),
            },
          }
        : {
            $and: [
              {
                $or: [
                  {
                    _id: {
                      $in: findChild.map(
                        (c) => new Types.ObjectId(c.parentBotId),
                      ) as any[],
                    },
                  },
                  {
                    status: {
                      $in: [
                        BotStatusEnum.open,
                        BotStatusEnum.range,
                        BotStatusEnum.error,
                        BotStatusEnum.monitoring,
                      ],
                    },
                  },
                ],
              },
              {
                isDeleted: { $ne: true },
                exchangeUnassigned: { $ne: true },
                ...filter,
              },
            ],
          },
      {
        _id: 1,
        userId: 1,
        exchange: 1,
        uuid: 1,
        paperContext: 1,
        status: 1,
        bots: 1,
      },
      { limit: 1000, skip },
      true,
      true,
    )
    if (data.status === StatusEnum.notok) {
      return []
    }
    let bots = data.data.result
    if (data.data.count > bots.length + skip) {
      const nextData = await this.findActiveHedgeCombo(
        filter,
        data.data.result.length + skip,
      )
      bots = [...bots, ...nextData]
    }
    return bots
  }

  public async findActiveHedgeDca(
    filter: Record<string, unknown> = {},
    skip = 0,
  ) {
    const findChild = await this.findActiveDCA(
      { parentBotId: { $exists: true }, ...filter },
      skip,
    )
    const data = await hedgeDCABotDb.readData<{
      _id: string
      userId: string
      exchange: ExchangeEnum
      uuid: string
      paperContext?: boolean
      status: BotStatusEnum
      bots: string[]
    }>(
      Object.entries(filter).length > 0
        ? {
            _id: {
              $in: findChild.map((c) => new Types.ObjectId(c.parentBotId)),
            },
          }
        : {
            $and: [
              {
                $or: [
                  {
                    _id: {
                      $in: findChild.map(
                        (c) => new Types.ObjectId(c.parentBotId),
                      ) as any[],
                    },
                  },
                  {
                    status: {
                      $in: [
                        BotStatusEnum.open,
                        BotStatusEnum.range,
                        BotStatusEnum.error,
                        BotStatusEnum.monitoring,
                      ],
                    },
                  },
                ],
              },
              {
                isDeleted: { $ne: true },
                exchangeUnassigned: { $ne: true },
                ...filter,
              },
            ],
          },
      {
        _id: 1,
        userId: 1,
        exchange: 1,
        uuid: 1,
        paperContext: 1,
        status: 1,
        bots: 1,
      },
      { limit: 1000, skip },
      true,
      true,
    )
    if (data.status === StatusEnum.notok) {
      return []
    }
    let bots = data.data.result
    if (data.data.count > bots.length + skip) {
      const nextData = await this.findActiveHedgeDca(
        filter,
        data.data.result.length + skip,
      )
      bots = [...bots, ...nextData]
    }
    return bots
  }

  /**
   * Wait for one worker's `{ event: 'response', responseId }` reply, bounded.
   *
   * The stop legs below used `worker.once('message', …)`. `once` fires on the
   * FIRST message the worker sends — whatever it is — and node drops the
   * listener before running the callback, so an unrelated `createBot` /
   * `botClosed` / other-request `response` (one worker hosts up to
   * BOTS_PER_WORKER bots, all reporting on the same port) consumed the listener
   * and the promise never settled. `worker?.once` on an undefined worker — a
   * `this.bots` entry left behind by a terminated worker — never settled
   * either. Both stalls surface as the user's `deleteExchange` hanging until
   * the bot-service RPC gives up five minutes later.
   *
   * Same `on` + `removeListener` + timer idiom as `compareBalances`, except a
   * lapsed wait resolves rather than rejects: the close has already been posted
   * to the worker, and the rest of the sweep still has to run.
   */
  private waitForWorkerResponse(
    worker: Worker | undefined,
    responseId: string,
    label: string,
    timeoutMs: number,
  ): Promise<unknown> {
    if (!worker) {
      this.handleWarn(`${loggerPrefix} ${label} | worker gone, not waiting`)
      return Promise.resolve(null)
    }
    const wait = Math.max(0, timeoutMs)
    return new Promise((resolve) => {
      let timer: NodeJS.Timeout | null = null
      const cb = (msg: { responseId?: string }) => {
        if (msg && msg.responseId === responseId) {
          worker.removeListener('message', cb)
          if (timer) {
            clearTimeout(timer)
          }
          resolve(msg)
        }
      }
      timer = setTimeout(() => {
        worker.removeListener('message', cb)
        this.handleWarn(
          `${loggerPrefix} ${label} | no reply within ${wait}ms, moving on`,
        )
        resolve(null)
      }, wait)
      worker.on('message', cb)
    })
  }

  public async stopBotByExchange(uuid: string, userId?: string) {
    if (!this.useBots) {
      return await this.callExternalBotService(
        'allWithHedge',
        'stopBotByExchange',
        false,
        uuid,
        userId,
      )
    }
    // Same reasoning as `unassignBotByExchange`: every bot collection is
    // indexed {userId, …}, so a filter on `exchangeUUID` alone can use none of
    // them and each sweep COLLSCANs the collection twice — once for the find,
    // once for `readData`'s countDocuments. A connection belongs to exactly one
    // user, so scoping by owner matches the same bots.
    const filter = userId
      ? { userId, exchangeUUID: uuid }
      : { exchangeUUID: uuid }
    const replyDeadline = +new Date() + stopByExchangeReplyBudget
    const grid =
      BotServiceType === BotType.grid ? await this.findActiveGrid(filter) : []
    const dca =
      BotServiceType === BotType.dca ? await this.findActiveDCA(filter) : []
    const hedgeDca =
      BotServiceType === BotType.hedgeDca
        ? await this.findActiveHedgeDca(filter)
        : []
    const combo =
      BotServiceType === BotType.combo ? await this.findActiveCombo(filter) : []
    const hedgeCombo =
      BotServiceType === BotType.hedgeCombo
        ? await this.findActiveHedgeCombo(filter)
        : []
    for (const g of grid ?? []) {
      const find = this.bots.find((b) => b.id === g._id.toString())
      if (find) {
        const worker = this.getWorkerById(find.worker)
        const responseId = v4()
        worker?.postMessage({
          do: 'method',
          botType: BotType.grid,
          botId: find.id,
          method: 'setStatus',
          args: [
            BotStatusEnum.closed,
            true,
            undefined,
            undefined,
            undefined,
            CloseGRIDTypeEnum.cancel,
            true,
          ],
          responseId,
        })
        await this.waitForWorkerResponse(
          worker,
          responseId,
          `stopBotByExchange ${BotType.grid} ${find.id}`,
          replyDeadline - +new Date(),
        )
      }
    }
    for (const d of dca ?? []) {
      const find = this.dcaBots.find((b) => b.id === d._id.toString())
      if (find) {
        const worker = this.getWorkerById(find.worker)
        const responseId = v4()
        worker?.postMessage({
          do: 'method',
          botType: BotType.dca,
          botId: find.id,
          method: 'setStatus',
          args: [
            find.id,
            BotStatusEnum.closed,
            CloseDCATypeEnum.cancel,
            undefined,
            true,
          ],
          responseId,
        })
        await this.waitForWorkerResponse(
          worker,
          responseId,
          `stopBotByExchange ${BotType.dca} ${find.id}`,
          replyDeadline - +new Date(),
        )
      }
    }
    for (const d of combo ?? []) {
      const find = this.comboBots.find((b) => b.id === d._id.toString())
      if (find) {
        const worker = this.getWorkerById(find.worker)
        const responseId = v4()
        worker?.postMessage({
          do: 'method',
          botType: BotType.combo,
          botId: find.id,
          method: 'setStatus',
          args: [
            find.id,
            BotStatusEnum.closed,
            CloseDCATypeEnum.cancel,
            undefined,
            true,
          ],
          responseId,
        })
        await this.waitForWorkerResponse(
          worker,
          responseId,
          `stopBotByExchange ${BotType.combo} ${find.id}`,
          replyDeadline - +new Date(),
        )
      }
    }
    for (const d of hedgeDca ?? []) {
      const find = this.hedgeDcaBots.find((b) => b.id === d._id.toString())
      if (find) {
        const worker = this.getWorkerById(find.worker)
        const responseId = v4()
        worker?.postMessage({
          do: 'method',
          botType: BotType.hedgeDca,
          botId: find.id,
          method: 'setStatus',
          args: [find.id, BotStatusEnum.closed, CloseDCATypeEnum.cancel],
          responseId,
        })
        await this.waitForWorkerResponse(
          worker,
          responseId,
          `stopBotByExchange ${BotType.hedgeDca} ${find.id}`,
          replyDeadline - +new Date(),
        )
      }
    }
    for (const d of hedgeCombo ?? []) {
      const find = this.hedgeComboBots.find((b) => b.id === d._id.toString())
      if (find) {
        const worker = this.getWorkerById(find.worker)
        const responseId = v4()
        worker?.postMessage({
          do: 'method',
          botType: BotType.hedgeCombo,
          botId: find.id,
          method: 'setStatus',
          args: [find.id, BotStatusEnum.closed, CloseDCATypeEnum.cancel],
          responseId,
        })
        await this.waitForWorkerResponse(
          worker,
          responseId,
          `stopBotByExchange ${BotType.hedgeCombo} ${find.id}`,
          replyDeadline - +new Date(),
        )
      }
    }
  }

  /**
   * `userId` is optional only so existing callers keep compiling — pass it.
   * The bot collections are indexed {userId, …}, so a filter on `exchangeUUID`
   * alone cannot use any of them and this sweep COLLSCANs `dcaBots`, `comboBots`
   * and `bots` in full. An exchange connection belongs to exactly one user and
   * `uuid` is a v4, so scoping by owner matches the same docs.
   */
  public async unassignBotByExchange(uuid: string, userId?: string) {
    const filter = userId
      ? { userId, exchangeUUID: uuid }
      : { exchangeUUID: uuid }
    const update = {
      $set: { exchangeUnassigned: true, status: BotStatusEnum.closed },
    }
    // Three different collections, one filter — no sweep needs another's
    // answer, but each used to wait for the one before it, so disconnecting an
    // account paid three serial bulk writes back to back. The notok checks below
    // keep reporting them in the original order.
    const [dca, combo, grid] = await Promise.all([
      this.dcaBotDb.updateManyData(filter, update),
      this.comboBotDb.updateManyData(filter, update),
      this.botDb.updateManyData(filter, update),
    ])
    if (dca.status === StatusEnum.notok) {
      return dca
    }
    if (combo.status === StatusEnum.notok) {
      return combo
    }
    if (grid.status === StatusEnum.notok) {
      return grid
    }
  }

  /** False when a leg is missing or unreadable: the hedge then stays as is. */
  private async hedgeLegsStopped(
    botType: BotType.hedgeDca | BotType.hedgeCombo,
    metaBots: { id: string }[],
  ): Promise<boolean> {
    const filter = {
      _id: { $in: metaBots.map((b) => new Types.ObjectId(b.id)) },
    }
    const legs =
      botType === BotType.hedgeDca
        ? await this.dcaBotDb.readData(filter, hedgeLegProjection, {}, true)
        : await this.comboBotDb.readData(filter, hedgeLegProjection, {}, true)
    const found = legs.data?.result
    return found?.length === metaBots.length && noLegRunning(found)
  }

  protected async handleBotRestartFromServiceStart(
    botId: string,
    botType: BotType,
    userId: string,
    uuid: string,
    exchange: ExchangeEnum,
    paperContext: boolean,
    metaBots: { id: string; type: BotType }[],
    dcaType?: DCATypeEnum,
    status?: BotStatusEnum,
    ignoreState = false,
  ) {
    // A bot re-restarted inside the window (its worker died mid-boot) is
    // loading again: signals for it wait again rather than reach a bot that
    // is not there yet.
    if (this.restartWindowOpen) this.restartFinishedIds.delete(botId)
    if (
      status === BotStatusEnum.open &&
      (botType === BotType.hedgeDca || botType === BotType.hedgeCombo) &&
      (await this.hedgeLegsStopped(botType, metaBots))
    ) {
      this.handleLog(
        `Hedge bot ${botId} is open with no running leg, resuming it as closed`,
      )
      status = BotStatusEnum.closed
    }
    if (botType === BotType.dca) {
      await this.createNewBot(
        botId,
        botType,
        userId,
        exchange,
        uuid,
        [`${botId}`, exchange, true, FULL_RESTART === 'false', ignoreState],
        (worker) => {
          const msgs: any[] = [
            {
              do: 'method',
              botType: BotType.dca,
              botId,
              method: 'start',
              args: [true, undefined, status],
            },
          ]
          if (status === BotStatusEnum.closed) {
            msgs.push({
              do: 'method',
              botType: BotType.dca,
              botId,
              method: 'stop',
              args: [CloseDCATypeEnum.leave],
            })
          }
          worker.postMessage(msgs)
          this.updateRestart(botId)
        },
        paperContext,
        dcaType,
      )
    }
    if (botType === BotType.combo) {
      await this.createNewBot(
        botId,
        botType,
        userId,
        exchange,
        uuid,
        [
          `${botId}`,
          exchange,
          true,
          FULL_RESTART === 'false' && FULL_GRID_RESTAT === 'false',
          ignoreState,
        ],
        (worker) => {
          const msgs: any[] = [
            {
              do: 'method',
              botType,
              botId,
              method: 'start',
              args: [true, undefined, status],
            },
          ]
          if (status === BotStatusEnum.closed) {
            msgs.push({
              do: 'method',
              botType,
              botId,
              method: 'stop',
              args: [CloseDCATypeEnum.leave],
            })
          }
          worker.postMessage(msgs)
          this.updateRestart(botId)
        },
        paperContext,
      )
    }
    if (botType === BotType.grid) {
      await this.createNewBot(
        botId,
        BotType.grid,
        userId,
        exchange,
        uuid,
        [
          `${botId}`,
          exchange,
          true,
          true,
          FULL_RESTART === 'false' && FULL_GRID_RESTAT === 'false',
          ignoreState,
        ],
        (worker) => {
          worker.postMessage({
            do: 'method',
            botType: BotType.grid,
            botId,
            method: 'start',
            args: [],
          })
          this.updateRestart(botId)
        },
        paperContext,
      )
    }
    if (botType === BotType.hedgeCombo) {
      await this.createNewBot(
        botId,
        botType,
        userId,
        exchange,
        uuid,
        [
          {
            botType,
            id: `${botId}`,
            bots: metaBots,
          },
        ],
        (worker) => {
          worker.postMessage({
            do: 'method',
            botType,
            botId,
            method: 'setStatus',
            args: [`${botId}`, BotStatusEnum.open, undefined, true],
          })
          if (status === BotStatusEnum.closed) {
            worker.postMessage({
              do: 'method',
              botType,
              botId,
              method: 'setStatus',
              args: [`${botId}`, status, CloseDCATypeEnum.leave, true],
            })
          }
          this.updateRestart(botId)
        },
        paperContext,
      )
    }
    if (botType === BotType.hedgeDca) {
      await this.createNewBot(
        botId,
        botType,
        userId,
        exchange,
        uuid,
        [
          {
            botType,
            id: `${botId}`,
            bots: metaBots,
          },
        ],
        (worker) => {
          worker.postMessage({
            do: 'method',
            botType,
            botId,
            method: 'setStatus',
            args: [`${botId}`, BotStatusEnum.open, undefined, true],
          })
          if (status === BotStatusEnum.closed) {
            worker.postMessage({
              do: 'method',
              botType,
              botId,
              method: 'setStatus',
              args: [`${botId}`, status, CloseDCATypeEnum.leave, true],
            })
          }
          this.updateRestart(botId)
        },
        paperContext,
      )
    }
  }

  protected setListener() {
    if (this.useBots) {
      this.setServiceListener()
    }
    if (this.useBots && bosServiceType && BotServiceType !== BotType.grid) {
      this.rabbit.listenWithCallback<WebhookData[] | WebhookData, void>(
        webhookReplayQueue(this.getServiceType()),
        (data) => {
          this.handleDebug(
            `Webhook data received for ${[data]
              .flat()
              .map((d) => d.uuid)
              .join(',')} after restart`,
          )
          this.webhookProcess(markReplayed(data))
        },
      )
      // Legacy shared replay queue: an API from before the per-type queues
      // still sends here, and every bot service type listens on it. Remove
      // once no API sends to this name. See `routeLegacyReplay`.
      this.rabbit.listenWithCallback<WebhookData[] | WebhookData, void>(
        webhookQueue,
        (data) => this.routeLegacyReplay(data),
      )
    }
  }

  /**
   * An item on the legacy shared replay queue. Such an API replays a signal
   * only after its RPC to the bot service timed out, and that RPC is still in
   * the service's durable command queue and runs from there — so the replay
   * is a second copy. It used to be dropped, in practice, whenever it landed
   * on another bot type (most of the time) and to run twice when it landed on
   * its own. An unstamped copy is now dropped with a log line; a stamped one
   * (which the per-signal id dedupes) goes to its own type's queue.
   */
  private async routeLegacyReplay(data: WebhookData[] | WebhookData) {
    for (const d of [data].flat()) {
      if (!d?.signalId) {
        logger.warn(
          `${loggerPrefix} Legacy webhook replay for ${d?.uuid} (${d?.action}) dropped: its original is still queued on the bot service's command queue and runs from there`,
        )
        continue
      }
      const type = await this.webhookBotType(d.uuid)
      if (!type) {
        logger.warn(
          `${loggerPrefix} Legacy webhook replay for ${d.uuid} (${d.action}) dropped: no bot holds this uuid`,
        )
        continue
      }
      const queue = webhookReplayQueue(type)
      logger.info(
        `${loggerPrefix} Legacy webhook replay for ${d.uuid} forwarded to ${queue}`,
      )
      await this.rabbit.ensureQueue(queue)
      this.rabbit.send(queue, d)
    }
  }

  /** Bot type holding a webhook uuid, looked up in the order the API always used. */
  protected async webhookBotType(uuid?: string): Promise<BotType | undefined> {
    return (await this.webhookTarget(uuid))?.type
  }

  /**
   * The bot service a webhook uuid routes to, and whether it belongs to a
   * Signal Bot (spec 347). A Signal Bot container is a hedge DCA record, but
   * its signals run in the DCA bot service, where its two legs live.
   */
  protected async webhookTarget(
    uuid?: string,
  ): Promise<
    | {
        type: BotType
        signal?: 'container' | 'leg'
        containerId?: string
        /** Main-app spec 580: what the secret check needs, from this read */
        bot?: WebhookGuardRow
      }
    | undefined
  > {
    if (!uuid || typeof uuid !== 'string') return undefined
    const dca = (
      await this.dcaBotDb.readData(
        { uuid },
        { 'settings.type': 1, ...WEBHOOK_GUARD_FIELDS } as any,
      )
    )?.data?.result
    if (dca) {
      return {
        type: BotType.dca,
        bot: dca as unknown as WebhookGuardRow,
        ...(dca.settings?.type === DCATypeEnum.signal
          ? { signal: 'leg' as const, containerId: dca.parentBotId }
          : {}),
      }
    }
    const combo = (
      await this.comboBotDb.readData({ uuid }, WEBHOOK_GUARD_FIELDS as any)
    )?.data?.result
    if (combo)
      return { type: BotType.combo, bot: combo as unknown as WebhookGuardRow }
    const hedgeCombo = (
      await hedgeComboBotDb.readData({ uuid }, WEBHOOK_GUARD_FIELDS as any)
    )?.data?.result
    if (hedgeCombo)
      return {
        type: BotType.hedgeCombo,
        bot: hedgeCombo as unknown as WebhookGuardRow,
      }
    const hedgeDca = (
      await hedgeDCABotDb.readData(
        { uuid },
        { kind: 1, ...WEBHOOK_GUARD_FIELDS } as any,
      )
    )?.data?.result
    if (hedgeDca) {
      return hedgeDca.kind === 'signal'
        ? {
            type: BotType.dca,
            signal: 'container',
            containerId: `${hedgeDca._id}`,
          }
        : {
            type: BotType.hedgeDca,
            bot: hedgeDca as unknown as WebhookGuardRow,
          }
    }
    return undefined
  }

  /**
   * Spec 347: why the API refuses a signal before routing it, or undefined.
   * The new actions are only for a Signal Bot container; the container takes
   * only them; a Signal Bot leg's own uuid is never a credential.
   */
  protected signalRoutingRefusal(
    action: unknown,
    target: { signal?: 'container' | 'leg' } | undefined,
  ): string | undefined {
    return signalRoutingRefusal(action, target)
  }

  /** Spec 347: where Signal Bot log rows and container counters are written. */
  protected get signalLogStore(): SignalLogStore {
    return {
      createLog: async (doc) => {
        const res = await signalLogDb.createData(doc)
        return res.status === StatusEnum.ok ? `${res.data._id}` : undefined
      },
      finishLog: async (id, patch) => {
        await signalLogDb.updateData({ _id: id }, { $set: patch })
      },
      noteSignal: (containerId, last, problem) =>
        this.noteSignal(containerId, last, problem),
      now: () => Date.now(),
    }
  }

  /** Spec 347: a Signal Bot's `lastSignal`, and +1 unread problem. */
  protected async noteSignal(
    containerId: string,
    last: SignalBotLastSignal,
    problem: boolean,
  ) {
    await hedgeDCABotDb.updateData(
      { _id: containerId },
      {
        $set: { lastSignal: last },
        ...(problem ? { $inc: { unreadProblems: 1 } } : {}),
      },
    )
  }

  /**
   * Spec 347: log a signal refused before it reached the Signal Bot intake
   * (sent to a leg uuid, a non-signal action, a malformed payload) against
   * its Signal Bot. A uuid of no Signal Bot is not logged.
   */
  protected async recordSignalRoutingRefusal(
    target: { signal?: 'container' | 'leg'; containerId?: string } | undefined,
    data: unknown,
    reason: string,
  ) {
    if (!target?.signal || !target.containerId) return
    try {
      const owner = (
        await hedgeDCABotDb.readData(
          { _id: target.containerId, kind: 'signal' },
          { userId: 1, paperContext: 1 },
        )
      )?.data?.result
      if (!owner) return
      const input =
        data && typeof data === 'object'
          ? (data as Record<string, unknown>)
          : { body: data }
      await recordSignalRefusal(
        this.signalLogStore,
        {
          id: `${owner._id}`,
          userId: owner.userId,
          paperContext: !!owner.paperContext,
        },
        input,
        reason,
      )
    } catch (e) {
      logger.warn(
        `${loggerPrefix} Signal log write failed: ${(e as Error)?.message ?? e}`,
      )
    }
  }

  private signalService?: SignalWebhookService

  /** Spec 347: the Signal Bot intake, bound to this bot service. */
  protected get signalWebhooks(): SignalWebhookService {
    if (!this.signalService) {
      const host: SignalWebhookHost = {
        findContainer: (uuid) => this.findSignalContainer(uuid),
        legRunning: (legId) => this.dcaBots.some((b) => b.id === legId),
        awaitLegReady: (legUuid, deadline) =>
          this.awaitRestartingBot(legUuid, deadline),
        claim: (key) => this.claimWebhookSignal(key),
        heldDeals: async (legId, symbol) => {
          const res = await this.dcaDealsDb.readData(
            {
              botId: legId,
              'symbol.symbol': symbol,
              status: {
                $in: [DCADealStatusEnum.open, DCADealStatusEnum.start],
              },
              isDeleted: { $ne: true },
            },
            { _id: 1 },
            {},
            true,
          )
          return res.status === StatusEnum.ok
            ? res.data.result.map((d) => `${d._id}`)
            : undefined
        },
        openDealCount: async (legIds, excludeDealIds) => {
          const res = await this.dcaDealsDb.countData({
            botId: { $in: legIds },
            ...(excludeDealIds?.length
              ? {
                  _id: {
                    $nin: excludeDealIds
                      .filter((id) => Types.ObjectId.isValid(id))
                      .map((id) => new Types.ObjectId(id)),
                  },
                }
              : {}),
            status: {
              $in: [DCADealStatusEnum.open, DCADealStatusEnum.start],
            },
            isDeleted: { $ne: true },
          })
          return res.status === StatusEnum.ok ? res.data.result : undefined
        },
        findNewDeal: async (legId, symbol, since) => {
          const res = await this.dcaDealsDb.readData(
            {
              botId: legId,
              'symbol.symbol': symbol,
              createTime: { $gte: since - 1000 },
            },
            { _id: 1, status: 1 },
            { sort: { createTime: -1 } },
          )
          const deal =
            res.status === StatusEnum.ok ? res.data.result : undefined
          return deal
            ? { id: `${deal._id}`, status: `${deal.status}` }
            : undefined
        },
        lastLegError: async (legId, since) => {
          const res = await this.botMessageDb.readData(
            {
              botId: legId,
              time: { $gte: since },
              type: MessageTypeEnum.error,
            },
            { message: 1 },
            { sort: { time: -1 } },
          )
          return res.status === StatusEnum.ok
            ? res.data.result?.message
            : undefined
        },
        callLeg: async (legId, method, args) => {
          const leg = this.dcaBots.find((b) => b.id === legId)
          const worker = leg && this.getWorkerById(leg.worker)
          if (!worker) {
            throw new Error(
              'Signal Bot is restarting; the signal was not sent.',
            )
          }
          worker.postMessage({
            do: 'method',
            botType: BotType.dca,
            botId: legId,
            method,
            args,
          })
        },
        markets: (exchange) => this.signalMarkets(exchange),
        addPair: (containerId, market) =>
          this.addSignalPair(containerId, market),
        notice: (n) => this.noticeWebhookSignal(n),
        ...this.signalLogStore,
        sleep: (ms) => utils.sleep(ms),
      }
      this.signalService = new SignalWebhookService(host)
    }
    return this.signalService
  }

  /** Spec 347: markets per exchange for pair resolution, cached 60 s. */
  private signalMarketCache = new Map<
    string,
    { at: number; markets: SignalMarket[] }
  >()

  /** Spec 347: the exchange's markets (the pairs collection the bot form uses). */
  protected async signalMarkets(
    exchange: string,
  ): Promise<SignalMarket[] | undefined> {
    const cached = this.signalMarketCache.get(exchange)
    if (cached && Date.now() - cached.at < 60_000) return cached.markets
    const res = await this.pairsDb.readData(
      { exchange: exchange as ExchangeEnum },
      { pair: 1, 'baseAsset.name': 1, 'quoteAsset.name': 1 },
      {},
      true,
    )
    if (res.status !== StatusEnum.ok) return undefined
    const markets = res.data.result
      .filter((p) => p.pair && p.baseAsset?.name && p.quoteAsset?.name)
      .map((p) => ({
        symbol: p.pair,
        baseAsset: p.baseAsset.name,
        quoteAsset: p.quoteAsset.name,
      }))
    this.signalMarketCache.set(exchange, { at: Date.now(), markets })
    return markets
  }

  /**
   * Spec 347: add a market to both sides of a Signal Bot on its first signal.
   * Serialised per Signal Bot, so two new pairs at once each see the other's
   * add (both end up in the bot). Each side is saved like any pair change
   * (`changeDCABot`, which reloads a running side), then this waits until
   * both sides trade the pair, so the open that follows finds it.
   */
  @IdMute(mutex, (containerId: string) => `signalAddPair${containerId}`)
  protected async addSignalPair(
    containerId: string,
    market: SignalMarket,
  ): Promise<void> {
    const res = await hedgeDCABotDb.readData(
      { _id: containerId, kind: 'signal', isDeleted: { $ne: true } },
      {},
      { populate: 'bots' },
    )
    const doc = res?.data?.result
    if (!doc) throw new Error('Signal Bot not found; the pair was not added.')
    const legs = (doc.bots ?? []) as unknown as ClearDCABotSchema[]
    for (const leg of legs) {
      const pairs = [leg.settings.pair].flat().filter(Boolean)
      if (pairs.includes(market.symbol)) continue
      const saved = await this.changeDCABot(
        { id: `${leg._id}`, pair: [...pairs, market.symbol] },
        doc.userId,
        !!doc.paperContext,
        false,
      )
      if (!saved || saved.status !== StatusEnum.ok) {
        throw new Error(
          `Could not add ${market.symbol} to the bot: ${
            saved?.reason ?? 'the save failed'
          }`,
        )
      }
    }
    if (!market.symbol.includes('.') && !market.symbol.startsWith('$')) {
      await hedgeDCABotDb.updateData(
        { _id: containerId },
        {
          $set: {
            [`symbol.${market.symbol}`]: {
              symbol: market.symbol,
              baseAsset: market.baseAsset,
              quoteAsset: market.quoteAsset,
            },
          },
        } as any,
      )
    }
    this.handleLog(
      `Signal Bot ${containerId}: added pair ${market.symbol} from a signal`,
    )
    // Both running sides must have reloaded with the pair before an open.
    for (const leg of legs) {
      const legId = `${leg._id}`
      if (!this.dcaBots.some((b) => b.id === legId)) continue
      let ready = false
      for (let i = 0; i < 60 && !ready; i++) {
        ready = !!(await Promise.race([
          this.callBotFunctionFromMeta<boolean>(
            legId,
            BotType.dca,
            'signalPairReady',
            market.symbol,
          ),
          utils.sleep(5_000).then(() => false),
        ]))
        if (!ready) await utils.sleep(500)
      }
      if (!ready) {
        throw new Error(
          `Added ${market.symbol} to the bot, but its ${leg.settings.strategy} side did not finish reloading in time; the deal was not opened. The next signal opens it.`,
        )
      }
    }
  }

  /** A running-or-not Signal Bot container and its legs, by container uuid. */
  protected async findSignalContainer(
    uuid: string,
  ): Promise<SignalContainer | undefined> {
    const res = await hedgeDCABotDb.readData(
      { uuid, kind: 'signal', isDeleted: { $ne: true } },
      {},
      { populate: 'bots' },
    )
    const doc = res?.data?.result
    if (!doc) return undefined
    const legs = (doc.bots ?? []) as unknown as ClearDCABotSchema[]
    const toLeg = (b?: ClearDCABotSchema): SignalLeg | undefined =>
      b
        ? {
            id: `${b._id}`,
            uuid: b.uuid,
            strategy: b.settings.strategy,
            status: b.status,
            pairs: [b.settings.pair].flat().map((p) => {
              const sym =
                b.symbol instanceof Map
                  ? b.symbol.get(p)
                  : (b.symbol as unknown as Record<string, Symbols>)?.[p]
              return {
                symbol: p,
                baseAsset: sym?.baseAsset,
                quoteAsset: sym?.quoteAsset,
              }
            }),
            entry: {
              qty: `${b.settings.baseOrderSize ?? ''}`,
              asset: `${b.settings.orderSizeType ?? ''}`,
            },
          }
        : undefined
    const long = legs.find((b) => b.settings?.strategy === StrategyEnum.long)
    const short = legs.find((b) => b.settings?.strategy === StrategyEnum.short)
    // A setting bound to a global variable acts with the variable's value,
    // as the legs read it (`replaceInputVars`): max open deals and the size
    // an add without `size` uses.
    const bound = await this.signalBoundValues(
      doc.userId,
      (long ?? short)?.vars,
    )
    const maxOpenDeals = resolveBoundNumber(
      (long ?? short)?.settings?.maxNumberOfOpenDeals,
      bound.maxNumberOfOpenDeals,
      { integer: true, min: 1, max: MAX_SIGNAL_OPEN_DEALS },
    )
    const legWithEntry = (leg?: SignalLeg): SignalLeg | undefined =>
      leg?.entry
        ? {
            ...leg,
            entry: {
              ...leg.entry,
              qty:
                resolveBoundNumber(leg.entry.qty, bound.baseOrderSize, {
                  min: Number.MIN_VALUE,
                }) ?? leg.entry.qty,
            },
          }
        : leg
    return {
      id: `${doc._id}`,
      userId: doc.userId,
      paperContext: !!doc.paperContext,
      status: doc.status,
      exchange: long?.exchange ?? short?.exchange ?? '',
      futures: !!(long ?? short)?.settings?.futures,
      maxOpenDeals: +(maxOpenDeals ?? 0) || 0,
      coinm: !!(long ?? short)?.settings?.coinm,
      pairFilters: effectivePairFilters(
        doc.signalSettings,
        [(long ?? short)?.settings?.pair ?? []].flat(),
      ),
      signalSettings: doc.signalSettings as SignalBotSettings,
      long: legWithEntry(toLeg(long)),
      short: legWithEntry(toLeg(short)),
    }
  }

  /**
   * Spec 347: the values of the global variables a Signal Bot's max open
   * deals and entry size are bound to (the user's own variables only).
   */
  protected async signalBoundValues(
    userId: string,
    vars: BotVars | null | undefined,
  ): Promise<Partial<Record<'maxNumberOfOpenDeals' | 'baseOrderSize', string | number>>> {
    const out: Partial<
      Record<'maxNumberOfOpenDeals' | 'baseOrderSize', string | number>
    > = {}
    for (const path of ['maxNumberOfOpenDeals', 'baseOrderSize'] as const) {
      const id = boundVariableId(vars, path)
      if (!id) continue
      const res = await globalVarsDb
        .readData({ _id: id, userId }, { value: 1 })
        .catch(() => undefined)
      const value =
        res && res.status === StatusEnum.ok ? res.data?.result?.value : undefined
      if (value !== undefined && value !== null) out[path] = value
    }
    return out
  }

  /**
   * Hand a signal to its bot service: on the service's webhook intake queue
   * while it has a consumer — or while the service is down altogether (no
   * consumer on either queue) and a current-version service of that type was
   * alive within `webhookIntakeRecentMs` (its Redis heartbeat), because a
   * current service reads its intake as soon as it starts, while the command
   * queue waits until every bot is back. Otherwise the command queue, as
   * before. The heartbeat is what keeps an older service (after a rollback,
   * its intake queue left behind) from losing every signal sent while it
   * restarts: it never reads the intake, and never writes the heartbeat. An intake request expires in RabbitMQ when the signal's cap
   * runs out, so nothing piles up there either way.
   */
  protected async sendWebhookToService(
    type: BotType,
    items: WebhookData[],
    ignoreSettings: boolean,
  ) {
    const payload = items.length === 1 ? items[0] : items
    const intake = webhookIntakeQueue(type)
    if (
      (await this.webhookIntakeAvailable(intake)) ||
      (await this.webhookServiceDownWithIntake(type))
    ) {
      const receivedAt = items[0]?.receivedAt ?? Date.now()
      const cap = Math.max(
        ...items.map((d) => webhookSignalMaxAgeMs(d?.action)),
      )
      const result = await this.rabbit.sendWithCallback<
        BotServicePayload,
        unknown
      >(
        intake,
        { method: 'webhookProcess', params: [payload, ignoreSettings] },
        webhookRpcTimeoutMs,
        webhookSignalDeadline(receivedAt, Date.now(), cap) - Date.now(),
      )
      if (!result) throw new Error(notAvailable)
      return result.response
    }
    const result = await this.rabbit.sendWithCallback<
      BotServicePayload,
      unknown
    >(
      this.getRabbitQueueName(type),
      { method: 'webhookProcess', params: [payload, ignoreSettings] },
      webhookRpcTimeoutMs,
    )
    if (!result) throw new Error(notAvailable)
    return result.response
  }

  /**
   * No consumer on the command queue or the intake, and a current-version
   * service of this type was alive recently — one that is restarting.
   */
  private async webhookServiceDownWithIntake(type: BotType) {
    const queue = webhookIntakeQueue(type)
    const redis = await RedisClient.getInstance().catch(() => undefined)
    const beatAt = Number(await redis?.get(webhookIntakeBeatKey(type)))
    const seen = beatAt || this.intakeConsumerSeenAt.get(queue)
    if (!seen || Date.now() - seen > webhookIntakeRecentMs) return false
    const intake = await this.rabbit.queueInfo(queue)
    if (!intake) return false
    const command = await this.rabbit.queueInfo(this.getRabbitQueueName(type))
    return !intake.consumerCount && !command?.consumerCount
  }

  private webhookSignalSeen = new Map<string, number>()

  /**
   * Claim a signal id for execution: true the first time, false for any later
   * copy. Redis keeps the claim across bot-service restarts (the copies run
   * in different processes when a worker restarts between them); without
   * Redis this process remembers.
   */
  protected async claimWebhookSignal(signalId: string): Promise<boolean> {
    const redis = await RedisClient.getInstance().catch(() => undefined)
    const claimed = await redis?.setNx(
      `gainium:webhookSignal:${signalId}`,
      '1',
      webhookSignalSeenTtlSec,
    )
    if (claimed !== undefined) return claimed
    const now = Date.now()
    for (const [id, at] of this.webhookSignalSeen) {
      if (now - at > webhookSignalSeenTtlSec * 1000)
        this.webhookSignalSeen.delete(id)
      else break
    }
    if (this.webhookSignalSeen.has(signalId)) return false
    this.webhookSignalSeen.set(signalId, now)
    return true
  }

  private intakeConsumerCache = new Map<string, { at: number; ok: boolean }>()
  private intakeConsumerSeenAt = new Map<string, number>()

  private async webhookIntakeAvailable(queue: string): Promise<boolean> {
    const hit = this.intakeConsumerCache.get(queue)
    if (hit && Date.now() - hit.at < webhookIntakeCheckTtlMs) return hit.ok
    const ok = ((await this.rabbit.queueInfo(queue))?.consumerCount ?? 0) > 0
    this.intakeConsumerCache.set(queue, { at: Date.now(), ok })
    if (ok) this.intakeConsumerSeenAt.set(queue, Date.now())
    return ok
  }

  private updateRestart(botId?: string) {
    if (botId) {
      this.restartDispatchedIds.add(botId)
      this.restarted = this.restartDispatchedIds.size
    } else {
      this.restarted++
    }
    this.lastRestartProgressAt = Date.now()
    // `>=`, not `===`: the counter can overshoot (a worker that terminates
    // mid-boot re-restarts its bots through the same callback), and an exact
    // match that is stepped over never arms the listener at all.
    if (this.restarted >= this.estimatedRestart) {
      this.armCommandListener('parity')
    }
  }

  /**
   * Open the restart window: record how many bots we expect to re-hydrate and
   * start the arming fallback.
   *
   * The bot service deliberately does not consume its command queue until every
   * bot is back (a command processed before its bot is recreated used to start
   * the bot twice). That ordering is correct, but it was
   * gated on an exact count with no escape hatch: if one bot never finished
   * re-hydrating, the listener never armed **for the life of the process**, and
   * every user start/stop/edit for that bot type sat in the durable queue until
   * the caller's RPC deadline expired — silently, indefinitely.
   *
   * The fallback arms the listener anyway when re-hydration has clearly stopped
   * making progress (`stalled`) or has run past an absolute ceiling (`cap`).
   * Both are logged as warnings and surfaced through `onCommandListenerArmed`,
   * because they mean some bots are live but unrestarted. Kill switch:
   * `BOT_RESTART_ARM_FALLBACK=false` restores the strict (deaf-on-stall) behaviour.
   */
  protected beginRestartWindow(
    estimated: number,
    expectedIds: string[] = [],
    bots: { id: string; uuid?: string }[] = [],
  ) {
    this.estimatedRestart = estimated
    this.restartWindowStartedAt = Date.now()
    this.lastRestartProgressAt = this.restartWindowStartedAt
    this.restartExpectedIds = new Set(expectedIds)
    this.restartFinishedIds = new Set()
    this.restartDispatchedIds = new Set()
    this.restartBotIdByUuid = new Map(
      bots.filter((b) => !!b.uuid).map((b) => [`${b.uuid}`, `${b.id}`]),
    )
    this.restartWindowOpen = estimated > 0
    if (this.stragglerTimer) clearTimeout(this.stragglerTimer)
    this.openWebhookIntake()
    if (!estimated) {
      this.armCommandListener('no-bots')
      return
    }
    if (!armFallbackEnabled) {
      this.handleWarn(
        `${loggerPrefix} Restart arm fallback DISABLED — a stalled re-hydration will leave this service deaf to commands`,
      )
      return
    }
    this.armWatchdog = setInterval(() => {
      if (this.commandListenerArmed) return
      const now = Date.now()
      if (now - this.lastRestartProgressAt >= armStallMs) {
        this.armCommandListener('stalled')
        return
      }
      if (now - this.restartWindowStartedAt >= armCapMs) {
        this.armCommandListener('cap')
      }
    }, armWatchdogTickMs)
    this.armWatchdog.unref?.()
  }

  /** Single-shot: start consuming the command queue, whatever got us here. */
  protected armCommandListener(reason: RestartArmReason) {
    if (this.commandListenerArmed) return
    this.commandListenerArmed = true
    if (this.armWatchdog) {
      clearInterval(this.armWatchdog)
      this.armWatchdog = undefined
    }
    const elapsedMs = this.restartWindowStartedAt
      ? Date.now() - this.restartWindowStartedAt
      : 0
    const msg = `${loggerPrefix} Command listener armed (${reason}): ${this.restarted}/${this.estimatedRestart} bots restarted in ${elapsedMs}ms`
    if (reason === 'stalled' || reason === 'cap') {
      this.handleWarn(
        `${msg} — re-hydration did not complete; ${
          this.estimatedRestart - this.restarted
        } bot(s) are live but unrestarted`,
      )
    } else {
      this.handleLog(msg)
    }
    this.onCommandListenerArmed(
      reason,
      this.restarted,
      this.estimatedRestart,
      elapsedMs,
    )
    this.scheduleStragglerCheck()
    this.setListener()
  }

  /**
   * Stragglers can only be judged AFTER the restart has had time to settle.
   *
   * Arming happens at *dispatch* parity — every bot has been handed to a worker
   * — which is not the same as every bot having reported back. On a fast type
   * the two coincide (hedgeCombo: all 30 finished inside 7.3s), but DCA takes
   * minutes, so measuring at arm time would report almost the entire fleet as
   * missing. That is exactly the bug this replaces: the first version computed
   * the difference at arm time, from a set the parent could never populate.
   *
   * So: wait, then compare what the workers reported against what we expected.
   */
  private scheduleStragglerCheck() {
    if (!this.restartExpectedIds.size) return
    if (this.stragglerTimer) clearTimeout(this.stragglerTimer)
    this.stragglerTimer = setTimeout(() => {
      this.closeRestartWindow()
      const missing = [...this.restartExpectedIds].filter(
        (id) => !this.restartFinishedIds.has(id),
      )
      const finished = this.restartFinishedIds.size
      const expected = this.restartExpectedIds.size
      if (missing.length) {
        this.handleWarn(
          `${loggerPrefix} Restart stragglers: ${missing.length}/${expected} bot(s) never reported finished — ${missing
            .slice(0, 10)
            .join(', ')}${missing.length > 10 ? ' …' : ''}`,
        )
      } else {
        this.handleLog(
          `${loggerPrefix} Restart complete: all ${expected} bots reported finished`,
        )
      }
      this.onRestartStragglers(missing, finished, expected)
    }, stragglerDelayMs)
    this.stragglerTimer.unref?.()
  }

  /**
   * Telemetry hook for the delayed straggler verdict. Core keeps no stats of its
   * own; main-app overrides this to persist onto the restart-progress doc.
   */
  protected onRestartStragglers(
    _missingBotIds: string[],
    _finished: number,
    _expected: number,
  ): void {}

  /**
   * Telemetry hook. Core stays free of the stats collection; main-app overrides
   * this to persist the arm reason + shortfall onto the restart-progress doc.
   */
  protected onCommandListenerArmed(
    _reason: RestartArmReason,
    _restarted: number,
    _estimated: number,
    _elapsedMs: number,
  ): void {}

  /**
   * Consume webhook signals on their own queue, from the moment the restart
   * window opens and for the life of the process. The command queue is still
   * consumed only once every bot is back (a command processed before its bot
   * is recreated used to start the bot twice), and having signals on a queue
   * of their own keeps them out of its prefetch: commands waiting there can
   * never hold a signal back. A signal for a bot that is already back runs at
   * once; one for a bot still loading waits for it, at most
   * WEBHOOK_SIGNAL_MAX_AGE_MS. The API sends a signal here only while this
   * queue has a consumer, and to the command queue otherwise, so an API and a
   * bot service of different versions keep working.
   * Kill switch: `BOT_EARLY_WEBHOOK_INTAKE=false` (signals then wait for the
   * arm on the command queue, as before).
   */
  protected openWebhookIntake() {
    if (
      this.webhookIntakeOpen ||
      !earlyWebhookIntake ||
      !this.useBots ||
      !bosServiceType ||
      BotServiceType === BotType.grid
    )
      return
    this.webhookIntakeOpen = true
    const queue = webhookIntakeQueue(this.getServiceType())
    this.handleLog(
      `${loggerPrefix} Webhook intake open on ${queue}: ${this.restartBotIdByUuid.size} bots registered as restarting`,
    )
    // Tell the API this type runs a version that reads its intake, so the API
    // may queue signals there while the service restarts (see
    // `webhookServiceDownWithIntake`). An older service never writes it.
    const beat = () =>
      RedisClient.getInstance()
        .then((r) =>
          r?.set(
            webhookIntakeBeatKey(this.getServiceType()),
            `${Date.now()}`,
            webhookIntakeRecentMs / 1000,
          ),
        )
        .catch(() => undefined)
    beat()
    setInterval(beat, webhookIntakeBeatMs).unref?.()
    this.rabbit.listenWithCallback<BotServicePayload, unknown>(
      queue,
      async ({ params }) =>
        (await this.webhookProcess(
          ...((params ?? []) as [WebhookData[] | WebhookData, boolean]),
        )) ?? StatusEnum.ok,
      100,
    )
  }

  private closeRestartWindow() {
    this.restartWindowOpen = false
    this.restartBotIdByUuid = new Map()
  }

  /**
   * Id of the bot holding `uuid` when it is part of the current restart and
   * has not reported back yet; undefined when it is not restarting.
   */
  protected restartingBotIdForUuid(uuid: string): string | undefined {
    if (!this.restartWindowOpen) return undefined
    const id = this.restartBotIdByUuid.get(uuid)
    if (!id || this.restartFinishedIds.has(id)) return undefined
    return id
  }

  /**
   * Wait for a restarting bot to come back, until `deadline`. `ready` when
   * it is back (or was never restarting), `expired` when the deadline passed
   * first — the caller must then refuse the signal, not run it.
   */
  protected async awaitRestartingBot(
    uuid: string,
    deadline: number,
  ): Promise<'ready' | 'expired'> {
    while (this.restartingBotIdForUuid(uuid)) {
      if (Date.now() >= deadline) return 'expired'
      // A plain timer, not utils.sleep: this loop must yield to the event
      // loop even where sleep is stubbed, or it spins until the deadline.
      await new Promise((r) =>
        setTimeout(
          r,
          Math.max(1, Math.min(restartWaitPollMs, deadline - Date.now())),
        ),
      )
    }
    return 'ready'
  }

  protected setServiceListener() {
    if (!!bosServiceType) {
      const queue = this.getRabbitQueueName()
      this.handleDebug(`Set service listener for ${queue}`)
      this.rabbit.listenWithCallback<BotServicePayload, unknown>(
        queue,
        async (payload) => {
          return (await this.processInternalApiCall(payload)) ?? StatusEnum.ok
        },
        100,
      )
    }
  }

  public async findActiveBots() {
    if (!this.useBots) {
      return
    }
    this.handleLog('Start finding open bots')
    const findBotsData =
      BotServiceType === BotType.grid ? await this.findActiveGrid() : []
    const findDCABotsData = restartResumeOrder(
      BotServiceType === BotType.dca ? await this.findActiveDCA() : [],
    )
    const findComboBotsData = restartResumeOrder(
      BotServiceType === BotType.combo ? await this.findActiveCombo() : [],
    )
    const findHedgeComboBotsData =
      BotServiceType === BotType.hedgeCombo
        ? await this.findActiveHedgeCombo()
        : []
    const findHedgeDcaBotsData =
      BotServiceType === BotType.hedgeDca ? await this.findActiveHedgeDca() : []
    const restartBots = [
      ...(findBotsData ?? []),
      ...(findDCABotsData ?? []),
      ...(findComboBotsData ?? []),
      ...(findHedgeComboBotsData ?? []),
      ...(findHedgeDcaBotsData ?? []),
    ].map((b) => ({ id: `${b._id}`, uuid: b.uuid }))
    // Before the window: no command is taken yet, so no start is in progress.
    await this.releaseCutOffStarts(BotServiceType)
    this.beginRestartWindow(
      restartBots.length,
      restartBots.map((b) => b.id),
      restartBots,
    )
    this.beginRestartSpread(this.getServiceType(), [
      ...(findBotsData ?? []),
      ...(findDCABotsData ?? []),
      ...(findComboBotsData ?? []),
      ...(findHedgeComboBotsData ?? []),
      ...(findHedgeDcaBotsData ?? []),
    ])
    if (findDCABotsData && findDCABotsData.length > 0) {
      this.handleLog(`Found ${findDCABotsData.length} active DCA bots`)
      for (const bot of findDCABotsData) {
        const id = bot._id.toString()
        this.handleDebug(`${id} started from server start`)
        await this.handleBotRestartFromServiceStart(
          id,
          BotType.dca,
          `${bot.userId}`,
          bot.uuid,
          bot.exchange,
          !!bot.paperContext,
          [],
          bot.settings.type ?? DCATypeEnum.regular,
          bot.status,
        )
      }
    }
    if (findComboBotsData && findComboBotsData.length > 0) {
      this.handleLog(`Found ${findComboBotsData.length} active combo bots`)
      for (const bot of findComboBotsData) {
        const id = bot._id.toString()
        this.handleDebug(`${bot._id} started from server start`)
        await this.handleBotRestartFromServiceStart(
          id,
          BotType.combo,
          `${bot.userId}`,
          bot.uuid,
          bot.exchange,
          !!bot.paperContext,
          [],
          undefined,
          bot.status,
        )
      }
    }
    if (findHedgeComboBotsData && findHedgeComboBotsData.length > 0) {
      this.handleLog(
        `Found ${findHedgeComboBotsData.length} active hedge combo bots`,
      )
      for (const bot of findHedgeComboBotsData) {
        const id = bot._id.toString()
        this.handleDebug(`${bot._id} started from server start`)
        await this.handleBotRestartFromServiceStart(
          id,
          BotType.hedgeCombo,
          `${bot.userId}`,
          bot.uuid,
          bot.exchange,
          !!bot.paperContext,
          bot.bots.map((b) => ({
            id: `${b}`,
            type: BotType.combo,
          })),
          undefined,
          bot.status,
        )
      }
    }
    if (findHedgeDcaBotsData && findHedgeDcaBotsData.length > 0) {
      this.handleLog(
        `Found ${findHedgeDcaBotsData.length} active hedge dca bots`,
      )
      for (const bot of findHedgeDcaBotsData) {
        const id = bot._id.toString()
        this.handleDebug(`${bot._id} started from server start`)
        await this.handleBotRestartFromServiceStart(
          id,
          BotType.hedgeDca,
          `${bot.userId}`,
          bot.uuid,
          bot.exchange,
          !!bot.paperContext,
          bot.bots.map((b) => ({
            id: `${b}`,
            type: BotType.dca,
          })),
          undefined,
          bot.status,
        )
      }
    }
    if (findBotsData && findBotsData.length > 0) {
      this.handleLog(`Found ${findBotsData.length} open bots`)
      for (const bot of findBotsData) {
        const id = bot._id.toString()
        this.handleDebug(`${id} started from server start`)
        await this.handleBotRestartFromServiceStart(
          id,
          BotType.grid,
          `${bot.userId}`,
          bot.uuid,
          bot.exchange,
          !!bot.paperContext,
          [],
          undefined,
        )
      }
    }
    this.endRestartSpread()
    // The empty-service case is armed by `beginRestartWindow('no-bots')`; this
    // is the belt-and-braces path for a service that found nothing to restart.
    if (!this.estimatedRestart) {
      this.armCommandListener('no-bots')
    }
    this.handleLog('End finding open bots')
  }
  private async closeAllDeals(botIds: string[], type: BotType) {
    if (!this.useBots) {
      return await this.callExternalBotService(
        type,
        'closeAllDeals',
        false,
        botIds,
        type,
      )
    }
    const findLocal =
      type === BotType.dca
        ? this.dcaBots.filter((b) => botIds.includes(b.id))
        : this.comboBots.filter((b) => botIds.includes(b.id))
    if (findLocal.length > 0) {
      for (const b of findLocal) {
        this.getWorkerById(b.worker)?.postMessage({
          do: 'method',
          botType: type,
          botId: b.id,
          method: 'closeAllDeals',
          args: [CloseDCATypeEnum.cancel, '', false, false, true],
        })
      }
    }
  }

  public async setArchiveStatus(
    userId: string,
    type: BotType,
    botIds: string[],
    archive: boolean,
    paperContext?: boolean,
  ) {
    // Cold-store un-archive (design §1, PART 2 — archive is REVERSIBLE): a
    // cold-archived bot's history lives in ClickHouse and was deleted from Mongo.
    // Before it can go live again we REHYDRATE it (CH→Mongo copy-verify) and clear
    // its `coldArchived` flag. This runs synchronously here, BEFORE the status
    // flip, so a subsequently-started bot rebuilds its state from Mongo. If the
    // restore fails, reject the un-archive (the bot stays fully in CH, still
    // read-routed there — the user just retries). Grandfathered / non-cold
    // archived bots (coldArchived absent/false) skip this and un-archive as before.
    if (!archive && isColdStoreEnabled()) {
      const coldType: ColdBotType | null =
        type === BotType.grid
          ? 'grid'
          : type === BotType.combo
            ? 'combo'
            : type === BotType.dca
              ? 'dca'
              : null
      const dao = (
        coldType === 'grid'
          ? this.botDb
          : coldType === 'combo'
            ? this.comboBotDb
            : coldType === 'dca'
              ? this.dcaBotDb
              : null
      ) as { readData: (...args: any[]) => Promise<any> } | null
      if (coldType && dao) {
        const cold = await dao.readData(
          { _id: { $in: botIds }, userId, coldArchived: true },
          { _id: true },
          undefined,
          true,
        )
        const coldIds: string[] =
          cold.status === StatusEnum.ok
            ? (cold.data?.result ?? []).map((b: { _id: unknown }) => `${b._id}`)
            : []
        for (const botId of coldIds) {
          const ok = await ColdStoreRehydrator.getInstance().rehydrateBot(
            userId,
            coldType,
            botId,
          )
          if (!ok) {
            return {
              status: StatusEnum.notok,
              reason:
                'Could not restore this bot’s history from cold storage. Please try again.',
              data: [],
            }
          }
        }
      }
    }

    const res = await this._setArchiveStatusImpl(
      userId,
      type,
      botIds,
      archive,
      paperContext,
    )

    // On a successful archive, copy each newly-archived bot's order/transaction
    // history to ClickHouse (fire-and-forget, off the response path). Part 1
    // covers grid/dca/combo; hedge stays in Mongo. The archiver flips
    // `coldArchived` only after a verified copy — until then reads stay on Mongo.
    if (archive && res?.status === StatusEnum.ok && isColdStoreEnabled()) {
      const coldType: ColdBotType | null =
        type === BotType.grid
          ? 'grid'
          : type === BotType.combo
            ? 'combo'
            : type === BotType.dca
              ? 'dca'
              : null
      if (coldType) {
        const archivedIds = (
          (res.data as Array<{ _id?: unknown; status?: BotStatusEnum }>) ?? []
        )
          .filter((b) => b.status === BotStatusEnum.archive)
          .map((b) => `${b._id}`)
        if (archivedIds.length) {
          void ColdStoreArchiver.getInstance()
            .enqueueArchive(userId, coldType, archivedIds)
            .catch((e) =>
              logger.error(
                `[ColdStore] archive trigger failed: ${(e as Error).message}`,
              ),
            )
        }
      }
    }
    return res
  }

  private async _setArchiveStatusImpl(
    userId: string,
    type: BotType,
    botIds: string[],
    archive: boolean,
    paperContext?: boolean,
  ) {
    // Legacy rule: only stopped (`closed`) bots can be archived. Each branch
    // below filters the update on `status: closed`, so archiving a running
    // bot matches 0 docs — but updateMany still reports OK, so the API used
    // to return a false success. The dashboard then hid the bot locally and
    // it reappeared on the next full reload. Fail loudly instead, before
    // closeAllDeals runs, so nothing is mutated on a rejected archive.
    const archiveDb = (
      type === BotType.grid
        ? this.botDb
        : type === BotType.combo
          ? this.comboBotDb
          : type === BotType.hedgeCombo
            ? hedgeComboBotDb
            : type === BotType.hedgeDca
              ? hedgeDCABotDb
              : this.dcaBotDb
    ) as { readData: (...args: any[]) => Promise<any> }
    const current = await archiveDb.readData(
      { _id: { $in: botIds }, userId, isDeleted: { $ne: true } },
      { _id: true, status: true },
      undefined,
      true,
    )
    if (current.status === StatusEnum.notok) {
      return current
    }
    const ownBots: { _id: unknown; status?: BotStatusEnum }[] =
      current.data?.result ?? []
    if (!ownBots.length) {
      return { status: StatusEnum.notok, reason: 'Bot not found', data: [] }
    }
    // closeAllDeals and the bot events below take ids alone, so from here on
    // only the caller's own bots may be in the list.
    botIds = ownBots.map((b) => `${b._id}`)
    if (archive) {
      const notClosed = ownBots.filter((b) => b.status !== BotStatusEnum.closed)
      if (notClosed.length > 0) {
        return {
          status: StatusEnum.notok,
          reason: 'Only stopped bots can be archived. Stop the bot first.',
          data: [],
        }
      }
    }
    if (type === BotType.grid) {
      const findBotsData = await this.botDb.updateManyData(
        {
          status: archive ? BotStatusEnum.closed : BotStatusEnum.archive,
          _id: { $in: botIds },
          userId,
        },
        {
          $set: {
            status: archive ? BotStatusEnum.archive : BotStatusEnum.closed,
            // Un-archive resets `updated` so the bot gets a fresh stopped-age
            // window — auto-archive keys off `updated`, so without this a
            // long-idle bot would be re-archived on the next cron. No-op on archive.
            ...(archive ? {} : { updated: new Date() }),
          },
        },
      )
      if (findBotsData.status === StatusEnum.ok) {
        const result = await this.botDb.readData(
          { _id: { $in: botIds }, userId, isDeleted: { $ne: true } },
          { _id: true, status: true },
          undefined,
          true,
        )
        return {
          status: StatusEnum.ok,
          reason: null,
          data: result.data?.result ?? [],
        }
      }
      return findBotsData
    }
    if (type === BotType.combo) {
      await this.closeAllDeals(botIds, type)

      const findComboBotsData = await this.comboBotDb.updateManyData(
        {
          $and: [
            {
              status: archive ? BotStatusEnum.closed : BotStatusEnum.archive,
            },
            { _id: { $in: botIds as any[] } },
            { userId },
          ],
        },
        {
          $set: {
            status: archive ? BotStatusEnum.archive : BotStatusEnum.closed,
            // Un-archive resets `updated` so the bot gets a fresh stopped-age
            // window — auto-archive keys off `updated`, so without this a
            // long-idle bot would be re-archived on the next cron. No-op on archive.
            ...(archive ? {} : { updated: new Date() }),
          },
        },
      )
      if (findComboBotsData.status === StatusEnum.ok) {
        const result = await this.comboBotDb.readData(
          { _id: { $in: botIds }, userId, isDeleted: { $ne: true } },
          { _id: true, status: true },
          undefined,
          true,
        )
        botIds.forEach((id) => {
          this.botEventDb.createData({
            userId: userId,
            botId: id,
            botType: type,
            event: BOT_STATUS_EVENT,
            description: 'Bot was archived',
            paperContext: !!paperContext,
          })
        })
        return {
          status: StatusEnum.ok,
          reason: null,
          data: result.data?.result ?? [],
        }
      }
      return findComboBotsData
    }
    if (type === BotType.hedgeCombo) {
      await this.closeAllDeals(botIds, type)

      const findComboBotsData = await hedgeComboBotDb.updateManyData(
        {
          $and: [
            {
              status: archive ? BotStatusEnum.closed : BotStatusEnum.archive,
            },
            { _id: { $in: botIds as any[] } },
            { userId },
          ],
        },
        {
          $set: {
            status: archive ? BotStatusEnum.archive : BotStatusEnum.closed,
            // Un-archive resets `updated` so the bot gets a fresh stopped-age
            // window — auto-archive keys off `updated`, so without this a
            // long-idle bot would be re-archived on the next cron. No-op on archive.
            ...(archive ? {} : { updated: new Date() }),
          },
        },
      )
      if (findComboBotsData.status === StatusEnum.ok) {
        const result = await hedgeComboBotDb.readData(
          { _id: { $in: botIds }, userId, isDeleted: { $ne: true } },
          { _id: true, status: true },
          undefined,
          true,
        )
        botIds.forEach((id) => {
          this.botEventDb.createData({
            userId: userId,
            botId: id,
            botType: type,
            event: BOT_STATUS_EVENT,
            description: 'Bot was archived',
            paperContext: !!paperContext,
          })
        })
        return {
          status: StatusEnum.ok,
          reason: null,
          data: result.data?.result ?? [],
        }
      }
      return findComboBotsData
    }
    if (type === BotType.hedgeDca) {
      await this.closeAllDeals(botIds, type)

      const findDcaBotsData = await hedgeDCABotDb.updateManyData(
        {
          $and: [
            {
              status: archive ? BotStatusEnum.closed : BotStatusEnum.archive,
            },
            { _id: { $in: botIds as any[] } },
            { userId },
          ],
        },
        {
          $set: {
            status: archive ? BotStatusEnum.archive : BotStatusEnum.closed,
            // Un-archive resets `updated` so the bot gets a fresh stopped-age
            // window — auto-archive keys off `updated`, so without this a
            // long-idle bot would be re-archived on the next cron. No-op on archive.
            ...(archive ? {} : { updated: new Date() }),
          },
        },
      )
      if (findDcaBotsData.status === StatusEnum.ok) {
        const result = await hedgeDCABotDb.readData(
          { _id: { $in: botIds }, userId, isDeleted: { $ne: true } },
          { _id: true, status: true },
          undefined,
          true,
        )
        botIds.forEach((id) => {
          this.botEventDb.createData({
            userId: userId,
            botId: id,
            botType: type,
            event: BOT_STATUS_EVENT,
            description: 'Bot was archived',
            paperContext: !!paperContext,
          })
        })
        return {
          status: StatusEnum.ok,
          reason: null,
          data: result.data?.result ?? [],
        }
      }
      return findDcaBotsData
    }
    await this.closeAllDeals(botIds, type)

    const findDCABotsData = await this.dcaBotDb.updateManyData(
      {
        $and: [
          {
            status: archive ? BotStatusEnum.closed : BotStatusEnum.archive,
          },
          { _id: { $in: botIds as any[] } },
          { userId },
        ],
      },
      {
        $set: {
          status: archive ? BotStatusEnum.archive : BotStatusEnum.closed,
          // Un-archive resets `updated` so the bot gets a fresh stopped-age
          // window — auto-archive keys off `updated`, so without this a
          // long-idle bot would be re-archived on the next cron. No-op on archive.
          ...(archive ? {} : { updated: new Date() }),
        },
      },
    )
    if (findDCABotsData.status === StatusEnum.ok) {
      const result = await this.dcaBotDb.readData(
        { _id: { $in: botIds }, userId, isDeleted: { $ne: true } },
        { _id: true, status: true },
        undefined,
        true,
      )
      botIds.forEach((id) => {
        this.botEventDb.createData({
          userId: userId,
          botId: id,
          botType: type,
          event: BOT_STATUS_EVENT,
          description: 'Bot was archived',
          paperContext: !!paperContext,
        })
      })
      return {
        status: StatusEnum.ok,
        reason: null,
        data: result.data?.result ?? [],
      }
    }
    return findDCABotsData
  }

  /**
   * A bot stopped with "leave open deals" keeps its worker alive for those
   * deals, so it is still found among the running bots — but it will not open
   * a new one. Refuse the manual open up front instead of reporting it as
   * scheduled and letting the worker drop it.
   */
  private async manualOpenRefusedForStoppedBot(
    type: BotType.dca | BotType.combo,
    botId: string,
  ): Promise<BaseReturn<string> | null> {
    const search = { _id: new Types.ObjectId(botId) }
    const fields = { status: 1, previousStatus: 1 } as const
    const bot =
      type === BotType.dca
        ? await this.dcaBotDb.readData(search, fields)
        : await this.comboBotDb.readData(search, fields)
    if (
      isStoppedForNewDeals(
        bot.data?.result?.status,
        bot.data?.result?.previousStatus,
      )
    ) {
      return {
        status: StatusEnum.notok,
        reason: stoppedBotNewDealMessage,
        data: null,
      }
    }
    return null
  }

  public async openDCADeal(
    userId: string,
    botId: string,
    symbol?: string,
    paperContext?: boolean,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<string>>(
        BotType.dca,
        'openDCADeal',
        false,
        userId,
        botId,
        symbol,
        paperContext,
      )
    }
    const findLocal = this.dcaBots.find(
      (d) => d.id === botId && d.userId === userId,
    )
    if (findLocal) {
      const refused = await this.manualOpenRefusedForStoppedBot(
        BotType.dca,
        botId,
      )
      if (refused) {
        return refused
      }
      this.getWorkerById(findLocal.worker)?.postMessage({
        do: 'method',
        botType: BotType.dca,
        botId: findLocal.id,
        method: 'openNewDealMan',
        args: [symbol],
      })

      this.botEventDb.createData({
        userId: userId,
        botId: botId,
        botType: BotType.dca,
        event: 'Open DCA deal',
        description: 'DCA deal opened manually',
        paperContext: !!paperContext,
        symbol,
      })
      return {
        status: StatusEnum.ok,
        reason: null,
        data: 'Deal scheduled to start',
      }
    }
    return {
      status: StatusEnum.notok,
      reason: 'Bot is not running',
      data: null,
    }
  }

  public async openComboDeal(
    userId: string,
    botId: string,
    symbol?: string,
    paperContext?: boolean,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<string>>(
        BotType.combo,
        'openComboDeal',
        false,
        userId,
        botId,
        symbol,
        paperContext,
      )
    }
    const findLocal = this.comboBots.find(
      (d) => d.id === botId && d.userId === userId,
    )
    if (findLocal) {
      const refused = await this.manualOpenRefusedForStoppedBot(
        BotType.combo,
        botId,
      )
      if (refused) {
        return refused
      }
      this.getWorkerById(findLocal.worker)?.postMessage({
        do: 'method',
        botType: BotType.combo,
        botId: findLocal.id,
        method: 'openNewDealMan',
        args: [symbol],
      })

      this.botEventDb.createData({
        userId: userId,
        botId: botId,
        botType: BotType.combo,
        event: 'Open Combo deal',
        description: 'Combo deal opened manually',
        paperContext: !!paperContext,
        symbol,
      })
      return {
        status: StatusEnum.ok,
        reason: null,
        data: 'Deal scheduled to start',
      }
    }
    return {
      status: StatusEnum.notok,
      reason: 'Bot is not running',
      data: null,
    }
  }

  public async closeDCADeal(
    userId: string,
    _botId: string,
    dealId: string,
    type?: CloseDCATypeEnum,
    reopen = true,
    paperContext?: boolean,
    closeTrigger?: DCACloseTriggerEnum,
    actor?: ChangeTrailActor,
    /** Spec 249 — how the person chose to close (close dialog). */
    execution?: OrderExecution,
    /** Spec 249 — a limit close at the person's own price. */
    limitPrice?: number,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<string>>(
        BotType.dca,
        'closeDCADeal',
        false,
        userId,
        _botId,
        dealId,
        type,
        reopen,
        paperContext,
        closeTrigger,
        actor,
        execution,
        limitPrice,
      )
    }
    const findDeal = await this.dcaDealsDb.readData({
      _id: dealId,
      status: { $nin: [DCADealStatusEnum.closed, DCADealStatusEnum.canceled] },
      userId,
    })
    if (findDeal.status === StatusEnum.notok) {
      return findDeal
    }
    if (!findDeal.data.result) {
      const ended = await this.dcaDealsDb.readData(
        { _id: dealId, userId },
        { status: 1 },
      )
      return this.dealNotOpen(
        ended.status === StatusEnum.ok ? ended.data.result?.status : undefined,
      )
    }
    const botId = findDeal.data.result.botId
    // The close REQUEST is what the trail records; whether and how the
    // engine then closes the deal is in the deal's own events.
    this.recordChangeTrail({
      userId,
      botId,
      botType: BotType.dca,
      dealId,
      scope: 'deal',
      action: 'close_deal',
      actor: resolveChangeTrailActor(actor),
      changes: [
        {
          path: 'status',
          before: findDeal.data.result.status,
          after: 'close_requested',
        },
        ...(type ? [{ path: 'closeType', before: null, after: type }] : []),
      ],
      paperContext: !!findDeal.data.result.paperContext,
    })

    const findLocal = this.dcaBots.find(
      (d) => d.id === botId && d.userId === userId,
    )
    const botData = await this.dcaBotDb.readData({
      _id: botId,
      userId,
      isDeleted: { $ne: true },
    })
    if (botData.data?.result?.exchangeUnassigned) {
      await this.dcaDealsDb.updateData(
        { _id: dealId },
        { $set: { status: DCADealStatusEnum.canceled } },
      )
      await this.dcaBotDb.updateData(
        { _id: botId },
        { $inc: { 'deals.active': -1 } },
      )
      return {
        status: StatusEnum.ok as StatusEnum.ok,
        reason: null,
        data: 'Deal will be canceled',
      }
    }
    if (findLocal) {
      this.getWorkerById(findLocal.worker)?.postMessage({
        do: 'method',
        botType: BotType.dca,
        botId: findLocal.id,
        method: execution ? 'closeDealByExecution' : 'closeDealById',
        args: execution
          ? [
              botId,
              dealId,
              execution,
              reopen,
              closeTrigger ?? DCACloseTriggerEnum.manual,
              limitPrice,
            ]
          : [
              botId,
              dealId,
              type,
              reopen,
              undefined,
              undefined,
              undefined,
              undefined,
              undefined,
              undefined,
              closeTrigger ?? DCACloseTriggerEnum.manual,
            ],
      })

      // No confirmation event here. At this point the close has only been
      // POSTED to the worker, and a request the worker cannot action is dropped
      // inside it — so "closed manually" would record a close that never
      // happened, which is exactly what the user reads to believe it did. A
      // confirmed close writes its own deal event from `processDealClose`, and
      // the `leave` path writes one from `announceLeftOpenPosition`.
      return {
        status: StatusEnum.ok as StatusEnum.ok,
        reason: null,
        data: 'Deal scheduled to be closed',
      }
    } else {
      if (botData.status === StatusEnum.notok) {
        return botData
      }
      if (!botData.data.result) {
        const deletedBot = await this.dcaBotDb.readData({
          _id: botId,
          userId,
          isDeleted: true,
        })
        if (deletedBot.status === StatusEnum.notok) {
          return deletedBot
        }
        if (deletedBot.data.result) {
          this.handleLog(`Bot ${botId} is deleted. Cancel deal ${dealId}`)
          const cancelRes = await this.dcaDealsDb.updateData(
            { _id: dealId, botId },
            { $set: { status: DCADealStatusEnum.canceled } },
          )
          if (cancelRes.status === StatusEnum.notok) {
            return cancelRes
          }
          return {
            status: StatusEnum.ok as StatusEnum.ok,
            reason: null,
            data: 'Deal scheduled to be closed',
          }
        }
        return this.entityNotFound('Bot')
      }
      await this.createNewBot(
        botId,
        BotType.dca,
        userId,
        botData.data.result.exchange,
        botData.data?.result?.uuid || '',
        [botId, botData.data.result.exchange, true, true],
        (worker) => {
          worker.postMessage({
            do: 'method',
            botType: BotType.dca,
            botId,
            method: 'start',
            args: [true, undefined, BotStatusEnum.open],
          })
          if (botData.data.result.status === BotStatusEnum.closed) {
            worker.postMessage({
              do: 'method',
              botType: BotType.dca,
              botId,
              method: 'stop',
              args: [CloseDCATypeEnum.leave],
            })
          }
          worker.postMessage({
            do: 'method',
            botType: BotType.dca,
            botId,
            method: execution ? 'closeDealByExecution' : 'closeDealById',
            args: execution
              ? [
                  botId,
                  dealId,
                  execution,
                  reopen,
                  closeTrigger ?? DCACloseTriggerEnum.manual,
                  limitPrice,
                ]
              : [
                  botId,
                  dealId,
                  type,
                  reopen,
                  undefined,
                  undefined,
                  undefined,
                  undefined,
                  undefined,
                  undefined,
                  closeTrigger ?? DCACloseTriggerEnum.manual,
                ],
          })
        },
        !!paperContext,
        botData.data.result.settings.type ?? DCATypeEnum.regular,
      )

      // No confirmation event on dispatch — see the sibling branch above. The
      // bot was not even running yet here, so this one claimed even less.
      return {
        status: StatusEnum.ok as StatusEnum.ok,
        reason: null,
        data: 'Deal scheduled to be closed',
      }
    }
  }

  /**
   * Restore a canceled DCA or terminal deal IN PLACE — bring it back as an
   * active bare position inside its own bot (no DCA, take profit or stop loss).
   *
   * Canceling a deal only cancels its open orders and marks it `canceled`; the
   * filled base position and the deal document survive. So we flip the deal
   * back to `open`, strip DCA/TP/SL at the deal level (deal settings override
   * bot settings in getAggregatedSettings), clear the close markers, and reload
   * the bot so its worker re-adopts the deal from the DB (the load path only
   * pulls `open`/`error`/`start` deals, so a canceled deal is invisible until
   * flipped). No new bot is created — the deal returns to the bot it lived in
   * (a terminal deal's bot is a terminal bot, so terminal deals restore in the
   * terminal).
   */
  public async restoreDeal(
    userId: string,
    _botId: string,
    dealId: string,
    paperContext?: boolean,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<string>>(
        BotType.dca,
        'restoreDeal',
        false,
        userId,
        _botId,
        dealId,
        paperContext,
      )
    }
    const findDeal = await this.dcaDealsDb.readData({
      _id: dealId,
      status: DCADealStatusEnum.canceled,
      userId,
    })
    if (findDeal.status === StatusEnum.notok) {
      return findDeal
    }
    if (!findDeal.data.result) {
      return this.entityNotFound('Deal')
    }
    const botId = findDeal.data.result.botId

    // Spec 248: a deal that never filled its entry (e.g. one spec 241 retired
    // after the venue refused it) holds no position, so restoring it would
    // leave an open deal with an empty ledger. Refuse before any write.
    const dealOrders = await this.orderDb.readData(
      { dealId } as any,
      { orderId: 1, status: 1, executedQty: 1, origQty: 1, typeOrder: 1 },
      {},
      true,
    )
    if (dealOrders.status === StatusEnum.notok) {
      return dealOrders
    }
    if (
      !dealHoldsPosition({
        orders: dealOrders.data.result ?? [],
        avgPrice: findDeal.data.result.avgPrice,
        levelsComplete: findDeal.data.result.levels?.complete,
      })
    ) {
      return {
        status: StatusEnum.notok as StatusEnum.notok,
        reason: RESTORE_NEVER_OPENED_REASON,
        data: null,
      }
    }

    // Reactivate the deal as a bare position: no DCA/TP/SL, close markers
    // cleared, status back to open.
    const restore = await this.dcaDealsDb.updateData({ _id: dealId, botId }, {
      $set: {
        status: DCADealStatusEnum.open,
        'settings.useDca': false,
        'settings.useTp': false,
        'settings.useSl': false,
        closeBySl: false,
        closeByTp: false,
        notCheckSl: false,
        blockSl: false,
      },
      $unset: { closeTrigger: '', closeTime: '' },
    } as any)
    if (restore.status === StatusEnum.notok) {
      return restore
    }
    await this.dcaBotDb.updateData(
      { _id: botId },
      { $inc: { 'deals.active': 1 } },
    )
    this.botEventDb.createData({
      userId,
      botId,
      botType: BotType.dca,
      event: 'Restore DCA deal',
      description: `DCA deal restored as a bare active position (no DCA/TP/SL), id: ${dealId}`,
      paperContext: !!paperContext,
      deal: dealId,
      symbol: findDeal.data.result.symbol.symbol,
    })

    const findLocal = this.dcaBots.find(
      (d) => d.id === botId && d.userId === userId,
    )
    if (findLocal) {
      // Bot worker is running — reload it so it re-adopts the now-open deal.
      this.getWorkerById(findLocal.worker)?.postMessage({
        do: 'method',
        botType: BotType.dca,
        botId: findLocal.id,
        method: 'reloadBot',
        args: [botId, false],
      })
      return {
        status: StatusEnum.ok as StatusEnum.ok,
        reason: null,
        data: 'Deal scheduled to restore',
      }
    }

    // Bot worker isn't running — start it so the load path picks up the deal.
    const botData = await this.dcaBotDb.readData({
      _id: botId,
      userId,
      isDeleted: { $ne: true },
    })
    if (botData.status === StatusEnum.notok) {
      return botData
    }
    if (!botData.data.result) {
      return this.entityNotFound('Bot')
    }
    await this.createNewBot(
      botId,
      BotType.dca,
      userId,
      botData.data.result.exchange,
      botData.data?.result?.uuid || '',
      [botId, botData.data.result.exchange, true, true],
      (worker) => {
        worker.postMessage({
          do: 'method',
          botType: BotType.dca,
          botId,
          method: 'start',
          args: [true, undefined, BotStatusEnum.open],
        })
      },
      !!paperContext,
      botData.data.result.settings.type ?? DCATypeEnum.regular,
    )
    return {
      status: StatusEnum.ok as StatusEnum.ok,
      reason: null,
      data: 'Deal scheduled to restore',
    }
  }

  public async closeComboDeal(
    userId: string,
    _botId: string,
    dealId: string,
    type?: CloseDCATypeEnum,
    reopen = true,
    paperContext?: boolean,
    closeTrigger?: DCACloseTriggerEnum,
    actor?: ChangeTrailActor,
    /** Spec 249 — how the person chose to close (close dialog). */
    execution?: OrderExecution,
    /** Spec 249 — a limit close at the person's own price. */
    limitPrice?: number,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<string>>(
        BotType.combo,
        'closeComboDeal',
        false,
        userId,
        _botId,
        dealId,
        type,
        reopen,
        paperContext,
        closeTrigger,
        actor,
        execution,
        limitPrice,
      )
    }
    const findDeal = await this.comboDealsDb.readData({
      _id: dealId,
      status: { $nin: [DCADealStatusEnum.closed, DCADealStatusEnum.canceled] },
      userId,
    })
    if (findDeal.status === StatusEnum.notok) {
      return findDeal
    }
    if (!findDeal.data.result) {
      const ended = await this.comboDealsDb.readData(
        { _id: dealId, userId },
        { status: 1 },
      )
      return this.dealNotOpen(
        ended.status === StatusEnum.ok ? ended.data.result?.status : undefined,
      )
    }
    const botId = findDeal.data.result.botId
    // The close REQUEST is what the trail records; whether and how the
    // engine then closes the deal is in the deal's own events.
    this.recordChangeTrail({
      userId,
      botId,
      botType: BotType.combo,
      dealId,
      scope: 'deal',
      action: 'close_deal',
      actor: resolveChangeTrailActor(actor),
      changes: [
        {
          path: 'status',
          before: findDeal.data.result.status,
          after: 'close_requested',
        },
        ...(type ? [{ path: 'closeType', before: null, after: type }] : []),
      ],
      paperContext: !!findDeal.data.result.paperContext,
    })

    const findLocal = this.comboBots.find(
      (d) => d.id === botId && d.userId === userId,
    )
    const botData = await this.comboBotDb.readData({
      _id: botId,
      userId,
      isDeleted: { $ne: true },
    })
    if (botData.data?.result?.exchangeUnassigned) {
      await this.comboDealsDb.updateData(
        { _id: dealId },
        { $set: { status: DCADealStatusEnum.canceled } },
      )
      await this.comboBotDb.updateData(
        { _id: botId },
        { $inc: { 'deals.active': -1 } },
      )
      return {
        status: StatusEnum.ok as StatusEnum.ok,
        reason: null,
        data: 'Deal will be canceled',
      }
    }
    if (findLocal) {
      this.getWorkerById(findLocal.worker)?.postMessage({
        do: 'method',
        botType: BotType.combo,
        botId,
        method: execution ? 'closeDealByExecution' : 'closeDealById',
        args: execution
          ? [
              botId,
              dealId,
              execution,
              reopen,
              closeTrigger ?? DCACloseTriggerEnum.manual,
              limitPrice,
            ]
          : [
              botId,
              dealId,
              type,
              reopen,
              undefined,
              undefined,
              undefined,
              undefined,
              undefined,
              undefined,
              closeTrigger ?? DCACloseTriggerEnum.manual,
            ],
      })

      // No confirmation event on dispatch — same defect as `closeDCADeal`: the
      // combo close is posted to the worker and dropped there if the deal is
      // not in its map, so this event would confirm a close that never ran.
      return {
        status: StatusEnum.ok as StatusEnum.ok,
        reason: null,
        data: 'Deal scheduled to be closed',
      }
    } else {
      if (botData.status === StatusEnum.notok) {
        return botData
      }
      if (!botData.data.result) {
        const deletedBot = await this.comboBotDb.readData({
          _id: botId,
          userId,
          isDeleted: true,
        })
        if (deletedBot.status === StatusEnum.notok) {
          return deletedBot
        }
        if (deletedBot.data.result) {
          this.handleLog(`Bot ${botId} is deleted. Cancel deal ${dealId}`)
          const cancelRes = await this.comboDealsDb.updateData(
            { _id: dealId, botId },
            { $set: { status: DCADealStatusEnum.canceled } },
          )
          if (cancelRes.status === StatusEnum.notok) {
            return cancelRes
          }
          return {
            status: StatusEnum.ok as StatusEnum.ok,
            reason: null,
            data: 'Deal scheduled to be closed',
          }
        }
        return this.entityNotFound('Bot')
      }
      await this.createNewBot(
        botId,
        BotType.combo,
        userId,
        botData.data.result.exchange,
        botData.data?.result?.uuid || '',
        [botId, botData.data.result.exchange, true, true],
        (worker) => {
          worker.postMessage({
            do: 'method',
            botType: BotType.combo,
            botId,
            method: 'start',
            args: [true, undefined, BotStatusEnum.open],
          })
          if (botData.data.result.status === BotStatusEnum.closed) {
            worker.postMessage({
              do: 'method',
              botType: BotType.combo,
              botId,
              method: 'stop',
              args: [CloseDCATypeEnum.leave],
            })
          }
          worker.postMessage({
            do: 'method',
            botType: BotType.combo,
            botId,
            method: execution ? 'closeDealByExecution' : 'closeDealById',
            args: execution
              ? [
                  botId,
                  dealId,
                  execution,
                  reopen,
                  closeTrigger ?? DCACloseTriggerEnum.manual,
                  limitPrice,
                ]
              : [
                  botId,
                  dealId,
                  type,
                  reopen,
                  undefined,
                  undefined,
                  undefined,
                  undefined,
                  undefined,
                  undefined,
                  closeTrigger ?? DCACloseTriggerEnum.manual,
                ],
          })
        },
        !!paperContext,
      )

      // No confirmation event on dispatch — see the sibling branch above.
      return {
        status: StatusEnum.ok as StatusEnum.ok,
        reason: null,
        data: 'Deal scheduled to be closed',
      }
    }
  }

  public async mergeDeals(
    userId: string,
    botId: string,
    dealIds: string[],
    paperContext: boolean,
    options?: MergeDealsOptions,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<string>>(
        BotType.dca,
        'mergeDeals',
        false,
        userId,
        botId,
        dealIds,
        paperContext,
        options,
      )
    }
    // Every deal being merged must belong to the caller. The deals may come
    // from several of the caller's bots, so ownership is checked per user.
    const ids = [...new Set((dealIds ?? []).map((d) => `${d}`))]
    if (!ids.length) {
      return this.entityNotFound('Deal')
    }
    const owned = await this.dcaDealsDb.countData({
      _id: { $in: ids },
      userId,
    } as any)
    if (owned.status === StatusEnum.notok) {
      return owned
    }
    if (owned.data.result !== ids.length) {
      return this.entityNotFound('Deal')
    }
    const findLocal = this.dcaBots.find(
      (d) => d.id === botId && d.userId === userId,
    )
    if (findLocal) {
      this.getWorkerById(findLocal.worker)?.postMessage({
        do: 'method',
        botType: BotType.dca,
        botId: findLocal.id,
        method: 'mergeDeals',
        args: [dealIds, options],
      })

      this.botEventDb.createData({
        userId: userId,
        botId: botId,
        botType: BotType.dca,
        event: 'Merge DCA deals',
        // The request only: the worker records the merge when it is done, and
        // reports why when it is refused.
        description: `Merge requested for DCA deals: ${dealIds.join(' ')}`,
        paperContext,
      })
      return {
        status: StatusEnum.ok as StatusEnum.ok,
        reason: null,
        data: `Request to merge ${dealIds.length} deals sent`,
      }
    }
    const botData = await this.dcaBotDb.readData({
      _id: botId,
      userId,
      isDeleted: { $ne: true },
    })
    if (botData.data?.result) {
      await this.createNewBot(
        botId,
        BotType.dca,
        userId,
        botData.data.result.exchange,
        botData.data?.result?.uuid || '',
        [botId, botData.data.result.exchange],
        (worker) => {
          worker.postMessage({
            do: 'method',
            botType: BotType.dca,
            botId,
            method: 'mergeDeals',
            args: [dealIds, options],
          })
        },
        paperContext,
        botData.data.result.settings.type ?? DCATypeEnum.regular,
      )

      this.botEventDb.createData({
        userId: userId,
        botId: botId,
        botType: BotType.dca,
        event: 'Merge DCA deals',
        // The request only: the worker records the merge when it is done, and
        // reports why when it is refused.
        description: `Merge requested for DCA deals: ${dealIds.join(' ')}`,
        paperContext,
      })
    } else {
      return this.entityNotFound('Bot')
    }

    return {
      status: StatusEnum.ok as StatusEnum.ok,
      reason: null,
      data: 'Deal scheduled to be closed',
    }
  }

  /**
   * Spec 139 §4 / §5.2.4: fold open deals into the open deal `targetDealId`
   * of bot `botId`, which keeps its id and history. The sources may belong to
   * other bots (terminal deals each have their own), as with `mergeDeals`.
   * Runs in the target bot's worker.
   */
  public async adoptDeals(
    userId: string,
    botId: string,
    targetDealId: string,
    dealIds: string[],
    paperContext: boolean,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<string>>(
        BotType.dca,
        'adoptDeals',
        false,
        userId,
        botId,
        targetDealId,
        dealIds,
        paperContext,
      )
    }
    const notok = (reason: string) => ({
      status: StatusEnum.notok as const,
      reason,
      data: null,
    })
    const botData = await this.dcaBotDb.readData({
      _id: botId,
      userId,
      isDeleted: { $ne: true },
    })
    if (botData.status === StatusEnum.notok) {
      return botData
    }
    if (!botData.data?.result) {
      const combo = await this.comboBotDb.readData({ _id: botId, userId })
      return combo.data?.result
        ? notok(SINGLE_POSITION_ADOPT_COMBO_REASON)
        : this.entityNotFound('Bot')
    }
    if (botData.data.result.parentBotId) {
      return notok(SINGLE_POSITION_ADOPT_HEDGE_REASON)
    }
    const sources = [...new Set((dealIds ?? []).map((d) => `${d}`))].filter(
      (d) => d !== `${targetDealId}`,
    )
    if (!sources.length) {
      return notok('No deals to adopt')
    }
    const target = await this.dcaDealsDb.readData({
      _id: targetDealId,
      userId,
    } as any)
    if (target.status === StatusEnum.notok) {
      return target
    }
    if (
      !target.data?.result ||
      `${target.data.result.botId}` !== `${botId}` ||
      target.data.result.status !== DCADealStatusEnum.open
    ) {
      return notok(`Deal ${targetDealId} must be an open deal of this bot`)
    }
    const dispatch = {
      do: 'method',
      botType: BotType.dca,
      botId,
      method: 'adoptDeals',
      args: [targetDealId, sources],
    }
    const findLocal = this.dcaBots.find(
      (d) => d.id === botId && d.userId === userId,
    )
    if (findLocal) {
      this.getWorkerById(findLocal.worker)?.postMessage(dispatch)
    } else {
      await this.createNewBot(
        botId,
        BotType.dca,
        userId,
        botData.data.result.exchange,
        botData.data.result.uuid || '',
        [botId, botData.data.result.exchange],
        (worker) => worker.postMessage(dispatch),
        paperContext,
        botData.data.result.settings.type ?? DCATypeEnum.regular,
      )
    }
    this.botEventDb.createData({
      userId,
      botId,
      botType: BotType.dca,
      event: 'Adopt DCA deals',
      description: `DCA deals adopted into ${targetDealId}: ${sources.join(' ')}`,
      paperContext,
    })
    return {
      status: StatusEnum.ok as const,
      reason: null,
      data: `Request to adopt ${sources.length} deals sent`,
    }
  }

  /**
   * Combo deals are not merged — a combo position is spread over its
   * minigrids, which one merged deal cannot take over (spec 138 §2.4). The
   * mutation stays in the schema so existing clients get a reason, not an
   * unknown field.
   */
  public async mergeComboDeals(
    _userId: string,
    _botId: string,
    _dealIds: string[],
    _paperContext: boolean,
  ) {
    return {
      status: StatusEnum.notok as StatusEnum.notok,
      reason: 'Merging deals is not available for combo bots',
      data: null,
    }
  }

  public async webhookProcess(
    data: WebhookData[] | WebhookData,
    ignoreSettings = false,
    sourceIp?: string,
  ) {
    if (!this.useBots) {
      // Every bot lookup below matches on `uuid`: refuse the payload before
      // any of them if a field is not plain text.
      const malformed = [
        ...new Set([data].flat().flatMap((d) => malformedWebhookFields(d))),
      ]
      if (malformed.length) {
        const reason = malformedWebhookFieldsReason(malformed)
        this.handleWarn(reason)
        // Spec 347: a malformed item is still logged against its Signal Bot
        // when its own uuid is plain text.
        for (const d of [data].flat()) {
          const uuid = (d as { uuid?: unknown } | undefined)?.uuid
          if (
            malformedWebhookFields(d).length &&
            typeof uuid === 'string' &&
            !malformedWebhookFields({ uuid }).length
          ) {
            await this.recordSignalRoutingRefusal(
              await this.webhookTarget(uuid),
              d,
              reason,
            )
          }
        }
        return { status: StatusEnum.notok as const, reason, data: null }
      }
      // The API is where a signal is received: stamp it here, over anything
      // the sender put in the field (logging only), and never let a sender
      // mark its own signal as a replay.
      const receivedAt = Date.now()
      for (const d of [data].flat()) {
        if (d && typeof d === 'object') {
          d.receivedAt = receivedAt
          d.signalId = v4()
          delete d.replayed
          if (sourceIp) d.sourceIp = sourceIp
          else delete d.sourceIp
        }
      }
      const byType: [BotType, WebhookData[]][] = [
        [BotType.dca, []],
        [BotType.combo, []],
        [BotType.hedgeCombo, []],
        [BotType.hedgeDca, []],
      ]
      for (const d of [data].flat()) {
        const target = await this.webhookTarget(d?.uuid)
        // Spec 347: refuse a signal sent to the wrong kind of bot before it
        // reaches any bot service.
        const refusal = this.signalRoutingRefusal(d?.action, target)
        if (refusal) {
          await this.recordSignalRoutingRefusal(target, d, refusal)
          this.handleWarn(
            `Webhook ${String(d?.action)} for ${d?.uuid} refused: ${refusal}`,
          )
          return {
            status: StatusEnum.notok as const,
            reason: refusal,
            data: null,
          }
        }
        // Spec 347: a Signal Bot signal must carry the bot's secret. Checked
        // here, then the value is replaced, so the secret never reaches a bot
        // service, a queue, a log or the signal log.
        if (target?.signal && d && typeof d === 'object') {
          const sent = (d as { secret?: unknown }).secret
          if (sent !== undefined) {
            ;(d as { secret?: unknown }).secret = REDACTED
          }
          if (target.signal === 'container' && target.containerId) {
            const bad = await this.signalSecretRefusal(
              target.containerId,
              sent,
            )
            if (bad) {
              await this.recordSignalRoutingRefusal(target, d, bad)
              if (!isTestSignal(d)) {
                this.noticeWebhookSignal({
                  uuid: `${d.uuid}`,
                  action: `${d.action}`,
                  kind: 'refused',
                  reason: bad,
                  receivedAt,
                })
              }
              this.handleWarn(
                `Webhook ${String(d.action)} for ${d.uuid} refused: ${bad}`,
              )
              return { status: StatusEnum.notok as const, reason: bad, data: null }
            }
          }
        }
        // Spec 580 (main-app): every other bot's own webhook secret, checked
        // here like the Signal Bot's and replaced before the signal goes on.
        if (target && !target.signal && d && typeof d === 'object') {
          const bad = await this.botWebhookSecretRefusal(
            target.type,
            d,
            target.bot,
          )
          if (bad) {
            this.handleWarn(
              `Webhook ${String(d.action)} for ${d.uuid} refused: ${bad}`,
            )
            return { status: StatusEnum.notok as const, reason: bad, data: null }
          }
        }
        byType.find(([t]) => t === target?.type)?.[1].push(d)
      }
      const toSend = byType.filter(([, items]) => items.length)
      if (!toSend.length) {
        // Not one item resolved to a bot. This used to answer StatusEnum.ok,
        // so /trade_signal replied 200 to a signal it then dropped on the
        // floor — the single most misleading response the endpoint had, since
        // the sender (TradingView, n8n, a script) reads 200 as "delivered".
        // The overwhelmingly common cause is a payload carrying the bot's
        // Mongo `_id` instead of its `uuid`; both are opaque ids, so nothing
        // about the 200 told the user which one they had wrong.
        this.handleWarn(
          `Webhook signal for ${[data]
            .flat()
            .map((d) => d?.uuid ?? 'no-uuid')
            .join(', ')} matched no bot`,
        )
        return this.entityNotFound('Bot')
      }
      let result: unknown
      for (let i = 0; i < toSend.length; i++) {
        const [type, items] = toSend[i]
        try {
          result = await this.sendWebhookToService(type, items, ignoreSettings)
        } catch (e) {
          if ((e as Error)?.message !== notAvailable) return
          // The bot service did not answer. Past the cap the signal is
          // dropped: the service also drops any copy it takes that late.
          const ageMs = webhookSignalAgeMs(receivedAt, Date.now())
          const pending = toSend.slice(i).flatMap(([, rest]) => rest)
          const cap = Math.max(
            ...pending.map((d) => webhookSignalMaxAgeMs(d?.action)),
          )
          if (webhookSignalExpired(receivedAt, Date.now(), cap)) {
            const action = [data].flat()[0]?.action ?? 'signal'
            logger.warn(
              `${loggerPrefix} Webhook ${action} not answered by the ${type} bot service; ${ageMs}ms since received, dropped, not replayed`,
            )
            const reason = `Bot service did not answer. "${action}" runs only if it can start within ${formatSignalCap(cap)} of arrival; otherwise it is dropped, not executed late.`
            for (const d of pending) {
              if (d?.uuid && d.action) {
                this.noticeWebhookSignal({
                  uuid: d.uuid,
                  action: d.action,
                  kind: 'expired',
                  reason: webhookSignalExpiredReason(d.action, ageMs),
                  receivedAt,
                })
              }
            }
            return { status: StatusEnum.notok as const, reason, data: null }
          }
          // Otherwise queued and replayed once the service is back, as
          // before — this type's items and every type's not tried yet, each
          // still held to the cap. A type whose service runs this version (its
          // webhook intake has a consumer) gets its own replay queue; otherwise
          // the legacy shared queue, which an older service handles as it
          // always did and a current one routes to the right type
          // (`routeLegacyReplay`).
          logger.warn(
            `${loggerPrefix} External service not available in webhook process. Queued ${toSend
              .slice(i)
              .map(([t]) => t)
              .join(', ')} for replay`,
          )
          for (const [t, rest] of toSend.slice(i)) {
            const queue = (await this.webhookIntakeAvailable(
              webhookIntakeQueue(t),
            ))
              ? webhookReplayQueue(t)
              : webhookQueue
            await this.rabbit.ensureQueue(queue)
            this.rabbit.send(queue, rest.length === 1 ? rest[0] : rest)
          }
          return
        }
      }
      return result
    }
    if (BotServiceType === BotType.grid) {
      return StatusEnum.ok
    }
    const items = [data].flat()
    // The restart wait is measured from here, before the per-bot lock, so a
    // second signal queued behind the first does not get a fresh budget.
    const intakeAt = Date.now()
    for (let i = 0; i < items.length; i++) {
      // Spec 078: only wait for a close to settle when something in THIS
      // payload still has to run against the account it is flattening. A
      // single-action payload — the overwhelming majority — answers as
      // promptly as it always did, so a caller with a short webhook timeout
      // (TradingView retries on one, and a retried flip is a second flip)
      // never pays for a wait nothing is waiting on.
      // Spec 347: Signal Bot actions run in their own per-pair queue.
      const result = isSignalAction(items[i]?.action)
        ? await this.signalWebhooks.process(items[i] as SignalWebhookData)
        : await this.singleWebhookProcess(
            items[i],
            ignoreSettings,
            i < items.length - 1,
            intakeAt,
          )
      if (items.length === 1) {
        return result ?? StatusEnum.ok
      }
    }
    return StatusEnum.ok
  }

  /**
   * Spec 078: does this webhook action mean "flatten the position"?
   *
   * `close`/`closeSl` always do. `stopBot` only does when the payload asked
   * for it: with no `closeType` the signal falls through to `leave`, which
   * stops the bot and leaves the position open — the single most common reason
   * an opposite bot is then refused forever.
   */
  private closesPosition(
    action: WebhookActionEnum,
    closeType?: 'limit' | 'market' | 'leave' | 'cancel',
  ): boolean {
    if (
      action === WebhookActionEnum.close ||
      action === WebhookActionEnum.closeSl
    ) {
      return true
    }
    return (
      action === WebhookActionEnum.stopBot &&
      (closeType === 'market' || closeType === 'limit')
    )
  }

  /**
   * Spec 078: wait for `bot`'s open deals to close, so the NEXT action in the
   * same webhook payload does not race this one's close.
   *
   * Counting deals rather than reading the venue keeps this off the exchange
   * rate limit: the deal is booked closed only once its closing order fills,
   * which is the event the next action is waiting for. Never throws — the
   * remaining items of the payload must still run.
   */
  private async awaitWebhookCloseSettled(
    bot: { id: string; type: BotType },
    symbol?: string,
  ): Promise<void> {
    const combo = bot.type === BotType.combo || bot.type === BotType.hedgeCombo
    const hedge =
      bot.type === BotType.hedgeDca || bot.type === BotType.hedgeCombo
    const settled = await awaitDealsClosed(
      async () => {
        // A hedge's deals belong to its two sides, not to the hedge.
        const parentBotId = `${bot.id}`
        const sides = !hedge
          ? undefined
          : combo
            ? await this.comboBotDb.readData({ parentBotId }, { _id: 1 }, {}, true)
            : await this.dcaBotDb.readData({ parentBotId }, { _id: 1 }, {}, true)
        if (sides && sides.status !== StatusEnum.ok) return undefined
        const filter = {
          botId: sides
            ? { $in: sides.data.result.map((b) => `${b._id}`) }
            : `${bot.id}`,
          status: DCADealStatusEnum.open,
          isDeleted: { $ne: true },
          ...(symbol ? { 'symbol.symbol': symbol } : {}),
        }
        const res = combo
          ? await this.comboDealsDb.countData(filter)
          : await this.dcaDealsDb.countData(filter)
        return res.status === StatusEnum.ok ? res.data.result : undefined
      },
      { ...CLOSE_SETTLE, sleep: utils.sleep },
    )
    if (!settled) {
      this.handleWarn(
        `Close for bot ${bot.id} has not settled within ${
          (CLOSE_SETTLE.attempts * CLOSE_SETTLE.intervalMs) / 1000
        }s; continuing with the rest of the webhook payload`,
      )
    }
  }

  /**
   * When a webhook last started a hedge, by its uuid. The hedge writes its new
   * status only after both sides took the start, so a `startDeal` right behind
   * a `startBot` still reads `closed`. Optional: created on first use.
   */
  private hedgeStartSentAt?: Map<string, number>

  /**
   * Why a `startDeal` on a hedge combo bot can't open a deal on both of its
   * sides, or undefined. The sides open on their own, so anything only one of
   * them would refuse is checked here, before either is told.
   */
  private async hedgeStartDealRefusal(
    hedgeId: string,
    uuid: string,
    symbol: unknown,
  ): Promise<string | undefined> {
    const action = WebhookActionEnum.start
    const status = await this.webhookBotStatus(uuid)
    if (
      status &&
      status !== BotStatusEnum.closed &&
      status !== BotStatusEnum.archive
    ) {
      this.hedgeStartSentAt?.delete(uuid)
    }
    const starting =
      Date.now() - (this.hedgeStartSentAt?.get(uuid) ?? 0) <
      HEDGE_START_SETTLE_MS
    if (
      status === BotStatusEnum.archive ||
      (status === BotStatusEnum.closed && !starting)
    ) {
      return webhookBotNotRunningReason(status, action)
    }
    if (!symbol) return undefined
    const name = `${symbol}`
    const unreadable = `The pairs of both hedge sides could not be checked, so "${action}" was not executed.`
    const sides = await this.comboBotDb.readData(
      { parentBotId: hedgeId },
      { exchange: 1, settings: 1 },
      {},
      true,
    )
    if (sides.status !== StatusEnum.ok || sides.data.result.length < 2) {
      return unreadable
    }
    const missing: string[] = []
    for (const { exchange, settings } of sides.data.result) {
      const rows = await this.pairsDb.readData(
        {
          exchange: removePaperFormExchangeName(exchange),
          pair: { $in: [settings.pair].flat() },
        },
        {},
        {},
        true,
      )
      if (rows.status !== StatusEnum.ok) return unreadable
      const wanted = parseWebhookSymbol(name, !!settings.futures)
      if (!rows.data.result.some((row) => matchWebhookPair(wanted, row))) {
        missing.push(settings.strategy === StrategyEnum.long ? 'long' : 'short')
      }
    }
    return missing.length
      ? `Pair "${name.slice(0, WEBHOOK_TEXT_FIELD_MAX_CHARS)}" is not set on the hedge's ${missing.sort().join(' and ')} side, so "${action}" was not executed. Set it on both sides first.`
      : undefined
  }

  /**
   * How many pairs a webhook's bot trades, read only when a funds `price`
   * arrives without a `symbol`. Anything unreadable counts as "not one", so
   * the signal is refused rather than priced against the wrong pair.
   */
  private async webhookBotPairCount(bot: {
    id: string
    type: BotType
  }): Promise<number | undefined> {
    const res =
      bot.type === BotType.dca
        ? await this.dcaBotDb.readData({ _id: bot.id }, { 'settings.pair': 1 })
        : bot.type === BotType.combo
          ? await this.comboBotDb.readData(
              { _id: bot.id },
              { 'settings.pair': 1 },
            )
          : undefined
    return res?.status === StatusEnum.ok
      ? res.data?.result?.settings?.pair?.length
      : undefined
  }

  @IdMute(mutex, (data?: WebhookData) => `${data?.uuid}singleWebhookProcess`)
  private async singleWebhookProcess(
    data: WebhookData,
    ignoreSettings = false,
    /** Spec 078: another action in this payload runs after this one. */
    moreToRun = false,
    /** When this bot service took the signal; bounds the restart wait. */
    intakeAt = Date.now(),
  ) {
    if (!data) {
      return {
        status: StatusEnum.notok as const,
        reason: 'Empty webhook payload',
        data: null,
      }
    }
    const {
      action,
      uuid,
      symbol,
      qty,
      asset,
      pairsToSet,
      pairsToSetMode,
      closeType,
      type,
    } = data
    // A payload missing either field fell off the end of this method and
    // returned undefined, which webhookProcess reads as StatusEnum.ok — the
    // same silent 200 an unresolvable uuid used to get. Name the missing
    // field instead; it is almost always a template that rendered empty.
    const missing = missingWebhookFields(data)
    if (missing.length) {
      const reason = missingWebhookFieldsReason(missing)
      this.handleWarn(reason)
      return {
        status: StatusEnum.notok as const,
        reason,
        data: null,
      }
    }
    // Refused before the bot lookups below, every one of which matches on
    // `uuid`.
    const malformed = malformedWebhookFields(data)
    if (malformed.length) {
      const reason = malformedWebhookFieldsReason(malformed)
      this.handleWarn(reason)
      return { status: StatusEnum.notok as const, reason, data: null }
    }
    if (action && uuid) {
      // A signal runs within WEBHOOK_SIGNAL_MAX_AGE_MS of reaching the API or
      // not at all, on every path: taken late from a queue, replayed after
      // its bot service came back, or waiting for a bot still re-loading.
      const now = Date.now()
      const maxAgeMs = webhookSignalMaxAgeMs(action)
      if (webhookSignalExpired(data.receivedAt, now, maxAgeMs)) {
        const ageMs = webhookSignalAgeMs(data.receivedAt, now)
        logger.warn(
          `${loggerPrefix} Webhook ${action} for ${uuid} dropped, not executed: ${ageMs}ms since received${data.replayed ? ' (replay)' : ''}`,
        )
        const reason = webhookSignalExpiredReason(action, ageMs)
        this.noticeWebhookSignal({
          uuid,
          action,
          kind: 'expired',
          reason,
          receivedAt: data.receivedAt,
        })
        return { status: StatusEnum.notok as const, reason, data: null }
      }
      // A bot this restart is still re-loading: wait for it inside the
      // signal's remaining budget, then refuse rather than run it late. This
      // used to answer "Bot not found" at once (not dispatched yet) or queue
      // behind the bot's load and run whenever it finished.
      if (this.restartingBotIdForUuid(uuid)) {
        const waitStart = Date.now()
        const outcome = await this.awaitRestartingBot(
          uuid,
          webhookSignalDeadline(data.receivedAt, intakeAt, maxAgeMs),
        )
        const ageMs = webhookSignalAgeMs(data.receivedAt, Date.now())
        if (outcome === 'expired') {
          const reason = webhookBotNotRunningReason(
            await this.webhookBotStatus(uuid),
            action,
          )
          logger.warn(
            `${loggerPrefix} Webhook ${action} for ${uuid} not executed: bot still re-loading after ${Date.now() - waitStart}ms wait, ${ageMs}ms since received (${reason})`,
          )
          this.noticeWebhookSignal({
            uuid,
            action,
            kind: 'expired',
            reason,
            receivedAt: data.receivedAt,
          })
          return { status: StatusEnum.notok as const, reason, data: null }
        }
        logger.info(
          `${loggerPrefix} Webhook ${action} for ${uuid} waited ${Date.now() - waitStart}ms for its bot to re-load, ${ageMs}ms since received`,
        )
      }
      if (data.signalId && !(await this.claimWebhookSignal(data.signalId))) {
        logger.warn(
          `${loggerPrefix} Webhook ${action} for ${uuid} skipped: signal ${data.signalId} already ran (${data.replayed ? 'replay' : 'queued original'} of a signal the API also replayed)`,
        )
        return {
          status: StatusEnum.notok as const,
          reason: `This "${action}" signal was already executed.`,
          data: null,
        }
      }
      let call: (() => unknown) | undefined
      // The cold-start path posts to the worker directly instead of setting
      // `call`, so it has to say so explicitly — otherwise the
      // nothing-was-dispatched guard at the end would reject a success.
      let dispatched = false
      let failReason: string | undefined
      let findBot = (await this.liveBotForUuid(uuid)) as
        | (typeof this.dcaBots)[number]
        | undefined
      // Spec 347: a Signal Bot leg takes signals only through its container.
      if (findBot?.dcaType === DCATypeEnum.signal) {
        const reason = this.signalRoutingRefusal(action, { signal: 'leg' })!
        this.handleWarn(`Webhook ${action} for ${uuid} refused: ${reason}`)
        await this.recordSignalRoutingRefusal(
          await this.webhookTarget(uuid),
          data,
          reason,
        )
        return { status: StatusEnum.notok as const, reason, data: null }
      }
      // Spec 591: before the running/stopped check, so a stopped hedge gets
      // the same answer.
      const hedgeRefusal =
        hedgeWebhookRefusal(BotType.hedgeDca, action) &&
        hedgeWebhookRefusal(
          findBot ? findBot.type : await this.hedgeTypeForUuid(uuid),
          action,
        )
      if (hedgeRefusal) {
        this.handleWarn(
          `Webhook ${action} for ${uuid} refused: ${hedgeRefusal}`,
        )
        this.noticeWebhookSignal({
          uuid,
          action,
          kind: 'refused',
          reason: hedgeRefusal,
          receivedAt: data.receivedAt,
        })
        return {
          status: StatusEnum.notok as const,
          reason: hedgeRefusal,
          data: null,
        }
      }
      // A hedge's `setStatus` takes other arguments than a DCA or combo bot's:
      // there the 4th means "service restart, leave both sides alone".
      const isHedge = (type: BotType) =>
        type === BotType.hedgeDca || type === BotType.hedgeCombo
      const event: Omit<CleanBotEventSchema, '_id'> = {
        botId: '',
        botType: BotType.dca,
        userId: '',
        event: 'Webhook',
        description: receivedWebhookDescription(data.sourceIp),
        metadata: '',
        paperContext: false,
      }
      if (action === WebhookActionEnum.startBot) {
        if (findBot && findBot.dcaType !== DCATypeEnum.terminal) {
          this.handleDebug(`Received ${action} signal for ${uuid}`)
          call = () =>
            findBot &&
            this.getWorkerById(findBot.worker)?.postMessage({
              do: 'method',
              botType: findBot.type,
              botId: findBot.id,
              method: 'setStatus',
              args: isHedge(findBot.type)
                ? [findBot.id, BotStatusEnum.open]
                : [findBot.id, BotStatusEnum.open, undefined, true],
            })
        } else {
          let combo = false
          let hedgeCombo = false
          let hedgeDca = false
          let botData = await this.dcaBotDb.readData({
            uuid,
            isDeleted: { $ne: true },
          })
          if (!botData.data?.result) {
            //@ts-ignore
            botData = await this.comboBotDb.readData({
              uuid,
              isDeleted: { $ne: true },
            })

            combo = !!botData.data?.result
          }
          if (!botData.data?.result) {
            //@ts-ignore
            botData = await hedgeComboBotDb.readData(
              {
                uuid,
                isDeleted: { $ne: true },
              },
              {},
              { populate: 'bots' },
            )

            hedgeCombo = !!botData.data?.result
          }
          if (!botData.data?.result) {
            //@ts-ignore
            botData = await hedgeDCABotDb.readData(
              {
                uuid,
                isDeleted: { $ne: true },
              },
              {},
              { populate: 'bots' },
            )

            hedgeDca = !!botData.data?.result
          }
          if (
            hedgeDca ||
            hedgeCombo ||
            botData.data?.result?.settings.type !== DCATypeEnum.terminal
          ) {
            if (botData.data?.result) {
              this.handleDebug(`Received ${action} signal for ${uuid}`)
              const id = botData.data.result._id.toString()
              const type = hedgeDca
                ? BotType.hedgeDca
                : hedgeCombo
                  ? BotType.hedgeCombo
                  : combo
                    ? BotType.combo
                    : BotType.dca
              await new Promise(
                async (resolve) =>
                  await this.createNewBot(
                    id,
                    type,
                    botData?.data?.result?.userId ?? '',
                    botData?.data?.result?.exchange ?? ExchangeEnum.binance,
                    uuid,
                    hedgeDca
                      ? [
                          {
                            botType: BotType.hedgeDca,
                            id,
                            //@ts-ignore
                            bots: botData.data?.result.bots.map((d) => ({
                              id: `${d._id}`,
                              type: BotType.dca,
                            })),
                            paperContext: botData.data?.result.paperContext,
                            userId: botData.data?.result.userId,
                          },
                        ]
                      : hedgeCombo
                        ? [
                            {
                              botType: BotType.hedgeCombo,
                              id,
                              //@ts-ignore
                              bots: botData.data?.result.bots.map((d) => ({
                                id: `${d._id}`,
                                type: BotType.combo,
                              })),
                              paperContext: botData.data?.result.paperContext,
                              userId: botData.data?.result.userId,
                            },
                          ]
                        : [
                            id,
                            botData?.data?.result?.exchange ??
                              ExchangeEnum.binance,
                          ],
                    (worker) => {
                      worker.postMessage({
                        do: 'method',
                        botType: type,
                        botId: id,
                        method: 'setStatus',
                        args: isHedge(type)
                          ? [id, BotStatusEnum.open]
                          : [id, BotStatusEnum.open, undefined, true],
                      })
                      resolve([])
                    },
                    !!botData?.data?.result?.paperContext,
                    botData.data?.result?.settings?.type ?? DCATypeEnum.regular,
                  ),
              )
              event.botId = id
              event.userId = botData.data.result.userId
              event.botType = type
              event.metadata = JSON.stringify({ action })
              event.paperContext = !!botData.data.result.paperContext
              dispatched = true
            } else {
              this.handleWarn(
                `Received ${action} signal for ${uuid}, but bot not found`,
              )
              return this.entityNotFound('Bot')
            }
          } else {
            this.handleWarn(
              `Received ${action} signal for ${uuid}, but bot is terminal`,
            )
            failReason = `Action "${action}" is not available for a terminal bot`
          }
        }
      }
      if (
        !findBot &&
        action !== WebhookActionEnum.startBot &&
        action !== WebhookActionEnum.changePairs
      ) {
        const status = await this.webhookBotStatus(uuid)
        const reason = webhookBotNotRunningReason(status, action)
        this.handleDebug(
          `Received ${action} signal for ${uuid}, but bot is not running: ${reason}`,
        )
        // Only a bot that exists is told: a sender repeating a dead uuid
        // has no one to tell.
        if (status) {
          this.noticeWebhookSignal({
            uuid,
            action,
            kind: 'refused',
            reason,
            receivedAt: data.receivedAt,
          })
        }
        return { status: StatusEnum.notok as const, reason, data: null }
      }
      if (
        !findBot &&
        action === WebhookActionEnum.changePairs &&
        BotServiceType === BotType.dca
      ) {
        const botData = await this.dcaBotDb.readData({
          uuid,
          isDeleted: { $ne: true },
        })

        if (botData.data?.result?.settings?.type !== DCATypeEnum.terminal) {
          if (botData.data?.result) {
            const id = botData.data.result._id.toString()
            const type = BotType.dca
            await this.createNewBot(
              id,
              type,
              botData.data.result.userId,
              botData.data.result.exchange,
              uuid,
              [id, botData.data.result.exchange],
              () => void 0,
              !!botData.data.result.paperContext,
              botData?.data?.result?.settings?.type ?? DCATypeEnum.regular,
            )
          } else {
            this.handleWarn(
              `Received ${action} signal for ${uuid}, but bot not found`,
            )
            return this.entityNotFound('Bot')
          }
        } else {
          this.handleWarn(
            `Received ${action} signal for ${uuid}, but bot is terminal`,
          )
          failReason = `Action "${action}" is not available for a terminal bot`
        }
        findBot = this.dcaBots.find((b) => b.uuid === uuid)
      }
      if (findBot) {
        event.botId = findBot.id
        event.userId = findBot.userId
        event.botType = findBot.type
        event.paperContext = findBot.paperContext
        if (action === WebhookActionEnum.start) {
          const refusal =
            findBot.type === (BotType.hedgeCombo as BotType)
              ? await this.hedgeStartDealRefusal(findBot.id, uuid, symbol)
              : undefined
          if (refusal) {
            this.handleWarn(`Webhook ${action} for ${uuid} refused: ${refusal}`)
            this.noticeWebhookSignal({
              uuid,
              action,
              kind: 'refused',
              reason: refusal,
              receivedAt: data.receivedAt,
            })
            return {
              status: StatusEnum.notok as const,
              reason: refusal,
              data: null,
            }
          }
          // Validated here, before anything is dispatched, so a malformed
          // value comes back to the sender as a 400 instead of a deal opened
          // without the exit it asked for.
          const parsed = parseSignalDealOverrides(data, findBot.type)
          if (parsed.error) {
            failReason = parsed.error
          } else {
            const overrides = parsed.overrides
            event.metadata = JSON.stringify({
              action,
              symbol,
              ...(overrides ?? {}),
            })
            this.handleDebug(`Received ${action} signal for ${uuid}`)
            call = () =>
              findBot &&
              this.getWorkerById(findBot.worker)?.postMessage({
                do: 'method',
                botType: findBot.type,
                botId: findBot.id,
                method: 'openDealBySignal',
                args: [findBot.id, symbol, ignoreSettings, overrides],
              })
          }
        }
        if (
          action === WebhookActionEnum.close ||
          action === WebhookActionEnum.closeSl
        ) {
          event.metadata = JSON.stringify({ action, symbol })
          event.symbol = symbol
          this.handleDebug(`Received ${action} signal for ${uuid}`)
          // Past the ordinary cap a close may still run (its own cap is
          // longer), but only against deals that were already open when the
          // signal arrived — never one a newer signal opened in between.
          const openedBefore = webhookCloseOpenedBefore(
            data.receivedAt,
            Date.now(),
          )
          if (openedBefore && data.receivedAt) {
            const reason = lateCloseNoticeReason(
              action,
              data.receivedAt,
              Date.now(),
            )
            logger.warn(
              `${loggerPrefix} Webhook ${action} for ${uuid}: ${reason}`,
            )
            this.noticeWebhookSignal({
              uuid,
              action,
              kind: 'lateClose',
              reason,
              receivedAt: data.receivedAt,
            })
          }
          call = () =>
            findBot &&
            this.getWorkerById(findBot.worker)?.postMessage({
              do: 'method',
              botType: findBot.type,
              botId: findBot.id,
              method: 'closeDealBySignal',
              args: [
                symbol,
                ignoreSettings,
                action === WebhookActionEnum.closeSl,
                openedBefore,
              ],
            })
        }

        if (
          action === WebhookActionEnum.stopBot &&
          findBot.dcaType !== DCATypeEnum.terminal
        ) {
          event.metadata = JSON.stringify({ action })
          this.handleDebug(`Received ${action} signal for ${uuid}`)
          const dealsCloseType =
            closeType === 'limit'
              ? CloseDCATypeEnum.closeByLimit
              : closeType === 'market'
                ? CloseDCATypeEnum.closeByMarket
                : closeType === 'cancel'
                  ? CloseDCATypeEnum.cancel
                  : CloseDCATypeEnum.leave
          call = () =>
            findBot &&
            this.getWorkerById(findBot.worker)?.postMessage({
              do: 'method',
              botType: findBot.type,
              botId: findBot.id,
              method: 'setStatus',
              args: isHedge(findBot.type)
                ? [findBot.id, BotStatusEnum.closed, dealsCloseType]
                : [
                    findBot.id,
                    BotStatusEnum.closed,
                    undefined,
                    true,
                    undefined,
                    undefined,
                    dealsCloseType,
                  ],
            })
        }
        if (
          (action === WebhookActionEnum.addFunds ||
            action === WebhookActionEnum.reduceFunds) &&
          qty &&
          qty !== '' &&
          asset &&
          asset !== ''
        ) {
          // Optional `price`: a resting limit order instead of a market one.
          // Refused rather than downgraded to market when it is malformed, or
          // when it cannot say which pair of a multi-pair bot it is for.
          const funds = parseSignalFundsPrice(data)
          // Spec 536: a limit request with no price must not fill at market.
          const unpriced = funds.price ? null : unpricedLimitReason(data)
          if (funds.error) {
            failReason = funds.error
          } else if (unpriced) {
            failReason = unpriced
          } else if (
            funds.needsSymbol &&
            (await this.webhookBotPairCount(findBot)) !== 1
          ) {
            failReason = signalFundsPriceNeedsSymbolReason
          } else {
            const limitPrice = funds.price
            event.metadata = JSON.stringify({
              action,
              symbol,
              qty,
              asset,
              ...(limitPrice ? { price: limitPrice } : {}),
            })
            event.symbol = symbol
            this.handleDebug(`Received ${action} signal for ${uuid}`)
            call = () =>
              findBot &&
              this.getWorkerById(findBot.worker)?.postMessage({
                do: 'method',
                botType: findBot.type,
                botId: findBot.id,
                method:
                  action === WebhookActionEnum.addFunds
                    ? 'addFundsForAllDeals'
                    : 'reduceFundsInAllDeals',
                args: [
                  qty,
                  asset as OrderSizeTypeEnum,
                  symbol,
                  type,
                  true,
                  limitPrice,
                ],
              })
          }
        }
        if (
          action === WebhookActionEnum.changePairs &&
          pairsToSet &&
          findBot.dcaType !== DCATypeEnum.terminal
        ) {
          event.metadata = JSON.stringify({ action, pairsToSet })
          this.handleDebug(`Received ${action} signal for ${uuid}`)
          call = async () =>
            findBot &&
            (await this.changeDCABotPairs(
              findBot.userId,
              findBot.id,
              undefined,
              undefined,
              pairsToSet,
              pairsToSetMode,
            ))
        }
      }
      // Nothing matched — an unknown action name, or a known one whose
      // required params/bot state were missing. Both used to fall through to
      // `return undefined`, which webhookProcess turned into StatusEnum.ok and
      // the /trade_signal route answered 200: a silent no-op that reads as
      // success. Say what happened instead.
      if (!call && !dispatched) {
        const reason =
          failReason ??
          (implementedWebhookActions.includes(action)
            ? `Action "${action}" could not be executed for bot ${uuid}. Check that the bot supports it and that all required parameters are present.`
            : `Unknown action "${action}". Supported actions: ${implementedWebhookActions.join(', ')}`)
        this.handleWarn(
          `Received ${action} signal for ${uuid}, but nothing was dispatched: ${reason}`,
        )
        return {
          status: StatusEnum.notok as const,
          reason,
          data: null,
        }
      }
      if (event.botId) {
        this.botEventDb.createData(event)
      }
      if (event.botType === BotType.hedgeCombo) {
        if (action === WebhookActionEnum.startBot) {
          this.hedgeStartSentAt ??= new Map()
          this.hedgeStartSentAt.set(uuid, Date.now())
        }
        if (action === WebhookActionEnum.stopBot) {
          this.hedgeStartSentAt?.delete(uuid)
        }
      }
      const result = call && (await call())
      if (result) {
        this.handleDebug(
          `Response ${action} signal for ${uuid}: ${JSON.stringify(result)}`,
        )
      }
      // Spec 078: a close action only POSTS to the worker, so awaiting it here
      // means "the message was sent". A flip arrives as one array —
      // [close/stop A, start B] — and the loop in `webhookProcess` moves to B
      // the instant that post returns, which is how B ends up refused for a
      // position A is still closing. Wait for A's deals to actually close
      // before the next item runs. Bounded and best-effort: a close that has
      // not landed inside the window falls back to the start-side settle
      // (`opposingPositionOwner.ts`), i.e. exactly today's behaviour.
      //
      // `leave` is deliberately NOT settled: it closes nothing by design, so
      // waiting for it would spend the window on a position that is staying
      // exactly where it is.
      if (
        moreToRun &&
        call &&
        findBot &&
        this.closesPosition(action, closeType)
      ) {
        await this.awaitWebhookCloseSettled(findBot, symbol)
      }
      return result
    }
  }

  /**
   * Spec 456 §3.6: the bots-service entry for an add funds that carries an
   * execution. Same as `addDealFundsFromPublicApi`; the separate name is what
   * keeps an older bots service from placing it at market.
   */
  public async addDealFundsWithExecutionFromPublicApi(
    ...args: Parameters<Bot['addDealFundsFromPublicApi']>
  ) {
    return this.addDealFundsFromPublicApi(...args)
  }

  public async addDealFundsFromPublicApi(
    userId: string,
    botId: string | undefined,
    qty: string,
    asset: OrderSizeTypeEnum,
    symbol?: string,
    type?: AddFundsTypeEnum,
    dealId?: string,
    actor?: ChangeTrailActor,
    /** Place a resting LIMIT at this price instead of a MARKET order. */
    price?: string,
    /** Main-app spec 047: the target is a Combo deal / bot; resolved when omitted. */
    combo?: boolean,
    /**
     * Spec 456: a chasing limit or split, as the add funds dialog sends it
     * (`parseFundsOrderType`). Omitted = market, or limit at `price`.
     */
    execution?: OrderExecution,
  ) {
    const isCombo =
      combo ?? (await this.fundsDealIsCombo(userId, dealId, botId))
    if (!this.useBots) {
      // Spec 456 §3.6: an execution goes under its own method name. A bots
      // service still on the old code has no such method and places nothing;
      // under the old name it would drop the extra arg and fill at market.
      const result = await this.callExternalBotService<BaseReturn<string>>(
        isCombo ? BotType.combo : BotType.dca,
        execution
          ? 'addDealFundsWithExecutionFromPublicApi'
          : 'addDealFundsFromPublicApi',
        false,
        userId,
        botId,
        qty,
        asset,
        symbol,
        type,
        dealId,
        actor,
        price,
        isCombo,
        execution,
      )
      if (execution && !result) {
        return {
          status: StatusEnum.notok as const,
          reason:
            'The bot service did not answer this chasing limit / split order. Check the deal before sending it again.',
          data: null,
        }
      }
      return result
    }
    if (isCombo && price !== undefined && price !== null && `${price}` !== '') {
      return {
        status: StatusEnum.notok as const,
        reason:
          'A limit price is not supported for Combo deals. Send it without a price to use a market order',
        data: null,
      }
    }
    if (isCombo && execution) {
      return {
        status: StatusEnum.notok as const,
        reason: fundsOrderTypeComboReason,
        data: null,
      }
    }
    // The same check the dashboard's add funds mutation runs.
    const executionError = fundsExecutionError(execution, isCombo)
    if (executionError) {
      return {
        status: StatusEnum.notok as const,
        reason: executionError,
        data: null,
      }
    }
    const funds = parseSignalFundsPrice({
      price,
      // One deal is one pair; only a bot-wide call can be ambiguous.
      symbol: dealId ? dealId : symbol,
    })
    if (funds.error) {
      return {
        status: StatusEnum.notok as const,
        reason: funds.error,
        data: null,
      }
    }
    let botIdToUse = botId
    if (!botIdToUse && dealId) {
      const findDeal = await (
        (isCombo
          ? this.comboDealsDb
          : this.dcaDealsDb) as typeof this.dcaDealsDb
      ).readData({
        _id: dealId,
        userId,
      })
      if (findDeal.status === StatusEnum.notok) {
        return findDeal
      }
      if (!findDeal.data?.result) {
        return this.entityNotFound('Deal')
      }
      botIdToUse = findDeal.data.result.botId
    }
    if (botId) {
      const bot = await (
        (isCombo ? this.comboBotDb : this.dcaBotDb) as typeof this.dcaBotDb
      ).readData({ userId, _id: botId }, undefined, {}, false, false)
      if (bot.reason === StatusEnum.notok) {
        return bot
      }
      if (!bot.data?.result) {
        return this.entityNotFound('Bot')
      }
    }
    const botType = isCombo ? BotType.combo : BotType.dca
    const bots: {
      id: string
      worker: number
      type: BotType
      paperContext: boolean
    }[] = isCombo ? this.comboBots : this.dcaBots
    const findBot = bots.find((b) => b.id === botIdToUse)
    if (
      findBot &&
      funds.needsSymbol &&
      (await this.webhookBotPairCount(findBot)) !== 1
    ) {
      return {
        status: StatusEnum.notok as const,
        reason: signalFundsPriceNeedsSymbolReason,
        data: null,
      }
    }
    if (findBot) {
      this.getWorkerById(findBot.worker)?.postMessage({
        do: 'method',
        botType,
        botId: findBot.id,
        method: 'addFundsForAllDeals',
        args: [
          qty,
          asset,
          symbol,
          type,
          undefined,
          funds.price,
          undefined,
          dealId,
          execution,
        ],
      })

      if (botIdToUse) {
        this.recordChangeTrail({
          userId,
          botId: botIdToUse,
          botType,
          dealId,
          scope: dealId ? 'deal' : 'bot',
          action: 'add_funds',
          actor: resolveChangeTrailActor(actor, { type: 'api' }),
          changes: [
            {
              path: 'addFunds',
              before: null,
              after: {
                qty,
                asset,
                symbol,
                type,
                ...(funds.price ? { price: funds.price } : {}),
                ...(execution ? { execution } : {}),
              },
            },
          ],
          paperContext: !!findBot.paperContext,
        })
      }

      return {
        status: StatusEnum.ok,
        reason: null,
        data: 'Add funds scheduled',
      }
    } else {
      return {
        status: StatusEnum.notok,
        reason: 'Bot is not running',
        data: null,
      }
    }
  }

  /**
   * Public-API twin of `executeNextDcaLevel`. Feature request:
   * https://community.gainium.io/t/execute-next-dca-manually/5072
   *
   * `dealId` is REQUIRED here, unlike the add-funds twin which can fan out over
   * every open deal on a bot. "Execute the next DCA on all deals" would walk a
   * whole bot down its ladders at market from one call; the action is only
   * meaningful, and only reversible in the user's head, against one named deal.
   */
  public async executeNextDcaLevelFromPublicApi(
    userId: string,
    dealId: string,
    expectedLevel?: number,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<string>>(
        BotType.dca,
        'executeNextDcaLevelFromPublicApi',
        false,
        userId,
        dealId,
        expectedLevel,
      )
    }
    const findDeal = await this.dcaDealsDb.readData({
      _id: dealId,
      userId,
    })
    if (findDeal.status === StatusEnum.notok) {
      return findDeal
    }
    // `readData` answers `{ status: ok, result: undefined }` on a MISS — the
    // repo-wide trap. Without this the next line would take `botId` off
    // undefined and the caller would get a 500 for what is a plain 404.
    if (!findDeal.data?.result) {
      return this.entityNotFound('Deal')
    }
    const botIdToUse = findDeal.data.result.botId
    const findBot = this.dcaBots.find((b) => b.id === botIdToUse)
    if (!findBot) {
      return {
        status: StatusEnum.notok,
        reason: 'Bot is not running',
        data: null,
      }
    }
    this.getWorkerById(findBot.worker)?.postMessage({
      do: 'method',
      botType: BotType.dca,
      botId: findBot.id,
      method: 'executeNextDcaLevel',
      args: [findBot.id, dealId, { expectedLevel }],
    })

    return {
      status: StatusEnum.ok,
      reason: null,
      data: 'Execute next DCA scheduled',
    }
  }

  public async reduceDealFundsFromPublicApi(
    userId: string,
    botId: string | undefined,
    qty: string,
    asset: OrderSizeTypeEnum,
    symbol?: string,
    type?: AddFundsTypeEnum,
    dealId?: string,
    actor?: ChangeTrailActor,
    /** Place a resting LIMIT at this price instead of a MARKET order. */
    price?: string,
    /** Main-app spec 047: the target is a Combo deal / bot; resolved when omitted. */
    combo?: boolean,
  ) {
    const isCombo =
      combo ?? (await this.fundsDealIsCombo(userId, dealId, botId))
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<string>>(
        isCombo ? BotType.combo : BotType.dca,
        'reduceDealFundsFromPublicApi',
        false,
        userId,
        botId,
        qty,
        asset,
        symbol,
        type,
        dealId,
        actor,
        price,
        isCombo,
      )
    }
    if (isCombo && price !== undefined && price !== null && `${price}` !== '') {
      return {
        status: StatusEnum.notok as const,
        reason:
          'A limit price is not supported for Combo deals. Send it without a price to use a market order',
        data: null,
      }
    }
    const funds = parseSignalFundsPrice({
      price,
      // One deal is one pair; only a bot-wide call can be ambiguous.
      symbol: dealId ? dealId : symbol,
    })
    if (funds.error) {
      return {
        status: StatusEnum.notok as const,
        reason: funds.error,
        data: null,
      }
    }
    let botIdToUse = botId
    if (!botIdToUse && dealId) {
      const findDeal = await (
        (isCombo
          ? this.comboDealsDb
          : this.dcaDealsDb) as typeof this.dcaDealsDb
      ).readData({
        _id: dealId,
        userId,
      })
      if (findDeal.status === StatusEnum.notok) {
        return findDeal
      }
      if (!findDeal.data?.result) {
        return this.entityNotFound('Deal')
      }
      botIdToUse = findDeal.data.result.botId
    }
    if (botId) {
      const bot = await (
        (isCombo ? this.comboBotDb : this.dcaBotDb) as typeof this.dcaBotDb
      ).readData({ userId, _id: botId }, undefined, {}, false, false)
      if (bot.reason === StatusEnum.notok) {
        return bot
      }
      if (!bot.data?.result) {
        return this.entityNotFound('Bot')
      }
    }
    const botType = isCombo ? BotType.combo : BotType.dca
    const bots: {
      id: string
      worker: number
      type: BotType
      paperContext: boolean
    }[] = isCombo ? this.comboBots : this.dcaBots
    const findBot = bots.find((b) => b.id === botIdToUse)
    if (
      findBot &&
      funds.needsSymbol &&
      (await this.webhookBotPairCount(findBot)) !== 1
    ) {
      return {
        status: StatusEnum.notok as const,
        reason: signalFundsPriceNeedsSymbolReason,
        data: null,
      }
    }
    if (findBot) {
      this.getWorkerById(findBot.worker)?.postMessage({
        do: 'method',
        botType,
        botId: findBot.id,
        method: 'reduceFundsInAllDeals',
        args: [
          qty,
          asset,
          symbol,
          type,
          undefined,
          funds.price,
          undefined,
          dealId,
        ],
      })

      if (botIdToUse) {
        this.recordChangeTrail({
          userId,
          botId: botIdToUse,
          botType,
          dealId,
          scope: dealId ? 'deal' : 'bot',
          action: 'reduce_funds',
          actor: resolveChangeTrailActor(actor, { type: 'api' }),
          changes: [
            {
              path: 'reduceFunds',
              before: null,
              after: {
                qty,
                asset,
                symbol,
                type,
                ...(funds.price ? { price: funds.price } : {}),
              },
            },
          ],
          paperContext: !!findBot.paperContext,
        })
      }

      return {
        status: StatusEnum.ok,
        reason: null,
        data: 'Reduce funds scheduled',
      }
    } else {
      return {
        status: StatusEnum.notok,
        reason: 'Bot is not running',
        data: null,
      }
    }
  }

  public async updateDCADealSettings(
    userId: string,
    _botId: string,
    dealId: string,
    settings: Partial<DCADealsSettings>,
    actor?: ChangeTrailActor,
    trail?: ChangeTrailOptions,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<string>>(
        BotType.dca,
        'updateDCADealSettings',
        false,
        userId,
        _botId,
        dealId,
        settings,
        actor,
        trail,
      )
    }
    const findDeal = await this.dcaDealsDb.readData({
      _id: dealId,
      status: { $nin: [DCADealStatusEnum.closed, DCADealStatusEnum.canceled] },
      userId,
    })
    if (findDeal.status === StatusEnum.notok) {
      return findDeal
    }
    if (!findDeal.data.result) {
      return this.entityNotFound('Deal')
    }
    const numbersCheck = checkDealEditProtectionNumbers(
      findDeal.data.result.settings,
      settings,
    )
    if (numbersCheck.status === StatusEnum.notok) {
      return { ...numbersCheck, data: null }
    }
    dropStaleProfitSplit(findDeal.data.result.settings, settings)
    const splitError = profitSplitError({
      ...findDeal.data.result.settings,
      ...settings,
      strategy: findDeal.data.result.strategy,
    })
    if (splitError) {
      return {
        status: StatusEnum.notok as const,
        reason: splitError,
        data: null,
      }
    }
    const botId = findDeal.data.result.botId
    const findLocal = this.dcaBots.find(
      (d) => d.id === botId && d.userId === userId,
    )
    let changedString = ''
    Object.entries(settings).map(([key, value]) => {
      if (key in findDeal.data.result.settings) {
        //@ts-ignore
        const oldValue = findDeal.data.result.settings[key]
        if (`${oldValue}` !== `${value}`)
          changedString = `${changedString}${
            changedString.length ? ', ' : ''
          }${this.botSettingsKeyToPropertyName(
            key as keyof BotSchema['settings'],
          )}: ${oldValue} -> ${value}`
      }
    })
    const updateDealSettingsEvent = () => {
      this.botEventDb.createData({
        userId: userId,
        botId,
        botType: BotType.dca,
        event: 'Deal change',
        description: changedString,
        paperContext: !!findDeal.data.result.paperContext,
        deal: dealId,
        symbol: findDeal.data.result.symbol.symbol,
        metadata: JSON.stringify(
          getObjectsDiff(
            { ...findDeal.data.result.settings },
            { ...findDeal.data.result.settings, ...settings },
          ),
        ),
      })
      this.recordChangeTrail({
        userId,
        botId,
        botType: BotType.dca,
        dealId,
        scope: 'deal',
        action: trail?.action ?? 'update_settings',
        actor: resolveChangeTrailActor(actor),
        changes: settingsChanges(
          findDeal.data.result.settings as unknown as Record<string, unknown>,
          settings as Record<string, unknown>,
        ),
        ...(trail?.reason ? { reason: trail.reason } : {}),
        paperContext: !!findDeal.data.result.paperContext,
      })
    }
    if (findLocal) {
      this.getWorkerById(findLocal.worker)?.postMessage({
        do: 'method',
        botType: BotType.dca,
        botId: findLocal.id,
        method: 'updateDealSettings',
        args: [dealId, settings],
      })
      updateDealSettingsEvent()

      return {
        status: StatusEnum.ok,
        reason: null,
        data: 'Settings update scheduled',
      }
    }
    const botData = await this.dcaBotDb.readData({
      _id: botId,
      userId,
      isDeleted: { $ne: true },
    })
    if (botData.status === StatusEnum.notok) {
      return botData
    }
    if (!botData.data.result) {
      return this.entityNotFound('Bot')
    }
    await this.createNewBot(
      botId,
      BotType.dca,
      userId,
      botData.data.result.exchange,
      botData.data?.result?.uuid || '',
      [botId, botData.data.result.exchange],
      (worker) => {
        worker.postMessage({
          do: 'method',
          botType: BotType.dca,
          botId,
          method: 'updateDealSettings',
          args: [dealId, settings],
        })
        updateDealSettingsEvent()
      },
      !!findDeal.data.result.paperContext,
      botData.data.result.settings.type ?? DCATypeEnum.regular,
    )

    return {
      status: StatusEnum.ok,
      reason: null,
      data: 'Settings updated',
    }
  }

  public async updateComboDealSettings(
    userId: string,
    _botId: string,
    dealId: string,
    settings: Partial<ComboDealsSettings>,
    actor?: ChangeTrailActor,
    trail?: ChangeTrailOptions,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<string>>(
        BotType.combo,
        'updateComboDealSettings',
        false,
        userId,
        _botId,
        dealId,
        settings,
        actor,
        trail,
      )
    }
    const findDeal = await this.comboDealsDb.readData({
      _id: dealId,
      status: { $nin: [DCADealStatusEnum.closed, DCADealStatusEnum.canceled] },
      userId,
    })
    if (findDeal.status === StatusEnum.notok) {
      return findDeal
    }
    if (!findDeal.data.result) {
      return this.entityNotFound('Deal')
    }
    const numbersCheck = checkDealEditProtectionNumbers(
      findDeal.data.result.settings,
      settings,
    )
    if (numbersCheck.status === StatusEnum.notok) {
      return { ...numbersCheck, data: null }
    }
    const tpFloorCheck = checkComboTpFloor(
      findDeal.data.result.settings as unknown as Record<string, unknown>,
      settings as unknown as Record<string, unknown>,
    )
    if (tpFloorCheck.status === StatusEnum.notok) {
      return { ...tpFloorCheck, data: null }
    }
    const botId = findDeal.data.result.botId
    const findLocal = this.comboBots.find(
      (d) => d.id === botId && d.userId === userId,
    )
    let changedString = ''
    Object.entries(settings).map(([key, value]) => {
      if (key in findDeal.data.result.settings) {
        //@ts-ignore
        const oldValue = findDeal.data.result.settings[key]
        if (`${oldValue}` !== `${value}`)
          changedString = `${changedString}${
            changedString.length ? ', ' : ''
          }${this.botSettingsKeyToPropertyName(
            key as keyof BotSchema['settings'],
          )}: ${oldValue} -> ${value}`
      }
    })
    const updateDealSettingsEvent = () => {
      this.botEventDb.createData({
        userId: userId,
        botId,
        botType: BotType.combo,
        event: 'Deal change',
        description: changedString,
        paperContext: !!findDeal.data.result.paperContext,
        deal: dealId,
        symbol: findDeal.data.result.symbol.symbol,
        metadata: JSON.stringify(
          getObjectsDiff(
            { ...findDeal.data.result.settings },
            { ...findDeal.data.result.settings, ...settings },
          ),
        ),
      })
      this.recordChangeTrail({
        userId,
        botId,
        botType: BotType.combo,
        dealId,
        scope: 'deal',
        action: trail?.action ?? 'update_settings',
        actor: resolveChangeTrailActor(actor),
        changes: settingsChanges(
          findDeal.data.result.settings as unknown as Record<string, unknown>,
          settings as Record<string, unknown>,
        ),
        ...(trail?.reason ? { reason: trail.reason } : {}),
        paperContext: !!findDeal.data.result.paperContext,
      })
    }
    if (findLocal) {
      this.getWorkerById(findLocal.worker)?.postMessage({
        do: 'method',
        botType: BotType.combo,
        botId: findLocal.id,
        method: 'updateDealSettings',
        args: [dealId, settings],
      })
      updateDealSettingsEvent()

      return {
        status: StatusEnum.ok,
        reason: null,
        data: 'Settings update scheduled',
      }
    }
    const botData = await this.comboBotDb.readData({
      _id: botId,
      userId,
      isDeleted: { $ne: true },
    })
    if (botData.status === StatusEnum.notok) {
      return botData
    }
    if (!botData.data.result) {
      return this.entityNotFound('Bot')
    }
    await this.createNewBot(
      botId,
      BotType.combo,
      userId,
      botData.data.result.exchange,
      botData.data?.result?.uuid || '',
      [botId, botData.data.result.exchange],
      (worker) => {
        worker.postMessage({
          do: 'method',
          botType: BotType.combo,
          botId,
          method: 'updateDealSettings',
          args: [dealId, settings],
        })
        updateDealSettingsEvent()
      },
      !!findDeal.data.result.paperContext,
    )

    return {
      status: StatusEnum.ok,
      reason: null,
      data: 'Settings updated',
    }
  }

  /**
   * Append one change-trail entry. Best-effort by design: it is never awaited
   * by the change it describes, and any failure — a refused write, a rejected
   * promise or a synchronous throw — is logged and swallowed.
   */
  protected recordChangeTrail(entry: ChangeTrailEntry) {
    const fail = (e: unknown) =>
      logger.warn(
        `${loggerPrefix} Change trail write failed for bot ${entry.botId}${
          entry.dealId ? ` deal ${entry.dealId}` : ''
        } (${entry.action}): ${(e as Error)?.message ?? e}`,
      )
    try {
      if (!entry.changes.length) {
        return
      }
      Promise.resolve(this.changeTrailDb.createData(entry))
        .then((res) => {
          if (res?.status === StatusEnum.notok) {
            fail(res.reason)
          }
        })
        .catch(fail)
    } catch (e) {
      fail(e)
    }
  }

  /** Trail entry for a deal-settings reset: the deal's overrides before it. */
  private recordDealResetTrail(
    userId: string,
    botId: string,
    botType: BotType.dca | BotType.combo,
    dealId: string,
    paperContext: boolean,
    actor: ChangeTrailActor,
  ) {
    const read =
      botType === BotType.combo
        ? this.comboDealsDb.readData({ _id: dealId, userId }, { settings: 1 })
        : this.dcaDealsDb.readData({ _id: dealId, userId }, { settings: 1 })
    Promise.resolve(read)
      .then((res) => {
        const before =
          res?.status === StatusEnum.ok ? res.data.result?.settings : undefined
        const changes: ChangeTrailChange[] = [
          { path: 'settings', before: before ?? null, after: 'bot_defaults' },
        ]
        this.recordChangeTrail({
          userId,
          botId,
          botType,
          dealId,
          scope: 'deal',
          action: 'reset_settings',
          actor,
          changes,
          paperContext,
        })
      })
      .catch((e) =>
        logger.warn(
          `${loggerPrefix} Change trail read failed for deal ${dealId}: ${
            (e as Error)?.message ?? e
          }`,
        ),
      )
  }

  public async resetDealSettings(
    userId: string,
    botId: string,
    dealId: string,
    paperContext: boolean,
    actor?: ChangeTrailActor,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<string>>(
        BotType.dca,
        'resetDealSettings',
        false,
        userId,
        botId,
        dealId,
        paperContext,
        actor,
      )
    }
    this.botEventDb.createData({
      userId: userId,
      botId: botId,
      botType: BotType.dca,
      event: 'Reset DCA deal settings',
      metadata: { dealId },
      paperContext,
      deal: dealId,
    })
    this.recordDealResetTrail(
      userId,
      botId,
      BotType.dca,
      dealId,
      paperContext,
      resolveChangeTrailActor(actor),
    )
    const findLocal = this.dcaBots.find(
      (d) => d.id === botId && d.userId === userId,
    )
    if (findLocal) {
      this.getWorkerById(findLocal.worker)?.postMessage({
        do: 'method',
        botType: BotType.dca,
        botId,
        method: 'resetDealSettings',
        args: [dealId],
      })

      return {
        status: StatusEnum.ok,
        reason: null,
        data: 'Settings updated',
      }
    }
    return this.entityNotFound('Bot')
  }

  public async resetComboDealSettings(
    userId: string,
    botId: string,
    dealId: string,
    paperContext: boolean,
    actor?: ChangeTrailActor,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<string>>(
        BotType.combo,
        'resetComboDealSettings',
        false,
        userId,
        botId,
        dealId,
        paperContext,
        actor,
      )
    }
    this.botEventDb.createData({
      userId: userId,
      botId: botId,
      botType: BotType.combo,
      event: 'Reset Combo deal settings',
      metadata: { dealId },
      paperContext,
      deal: dealId,
    })
    this.recordDealResetTrail(
      userId,
      botId,
      BotType.combo,
      dealId,
      paperContext,
      resolveChangeTrailActor(actor),
    )
    const findLocal = this.comboBots.find(
      (d) => d.id === botId && d.userId === userId,
    )
    if (findLocal) {
      this.getWorkerById(findLocal.worker)?.postMessage({
        do: 'method',
        botType: BotType.combo,
        botId,
        method: 'resetDealSettings',
        args: [dealId],
      })

      return {
        status: StatusEnum.ok,
        reason: null,
        data: 'Settings updated',
      }
    }
    return this.entityNotFound('Bot')
  }

  public async deleteAllUserPaperBots(userId: string) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<string>>(
        'all',
        'deleteAllUserPaperBots',
        false,
        userId,
      )
    }
    const requests: Promise<BaseReturn>[] = []
    const bots = await this.botDb.readData(
      {
        userId,
        paperContext: true,
      },
      undefined,
      undefined,
      true,
    )
    const dcaBots = await this.dcaBotDb.readData(
      {
        userId,
        paperContext: true,
      },
      undefined,
      undefined,
      true,
    )
    const comboBots = await this.comboBotDb.readData(
      {
        userId,
        paperContext: true,
      },
      undefined,
      undefined,
      true,
    )
    const hedgeComboBots = await hedgeComboBotDb.readData(
      {
        userId,
        paperContext: true,
      },
      undefined,
      undefined,
      true,
    )
    if (hedgeComboBots.status === StatusEnum.notok) {
      return hedgeComboBots
    }
    const hedgeDcaBots = await hedgeDCABotDb.readData(
      {
        userId,
        paperContext: true,
      },
      undefined,
      undefined,
      true,
    )
    if (hedgeDcaBots.status === StatusEnum.notok) {
      return hedgeDcaBots
    }
    if (comboBots.status === StatusEnum.notok) {
      return comboBots
    }
    if (dcaBots.status === StatusEnum.notok) {
      return dcaBots
    }
    if (bots.status === StatusEnum.notok) {
      return bots
    }
    let paperGridBots = 0
    let paperTradingBots = 0
    let paperComboBots = 0
    bots.data.result.forEach((b) => {
      const _id = b._id.toString()
      const find = this.bots.find((bot) => bot.id === _id)
      if (
        find &&
        [
          BotStatusEnum.error,
          BotStatusEnum.range,
          BotStatusEnum.open,
          BotStatusEnum.monitoring,
        ].includes(b.status)
      ) {
        const worker = this.getWorkerById(find.worker)
        paperGridBots += 1
        worker?.postMessage({
          do: 'method',
          botType: BotType.grid,
          botId: find.id,
          method: 'setStatus',
          args: [true, undefined, true, undefined, undefined, undefined, true],
        })
        worker?.postMessage({
          do: 'delete',
          botType: BotType.grid,
          botId: find.id,
        })

        this.bots = this.bots.filter((bot) => bot.id !== _id)
      }
    })
    dcaBots.data.result.forEach((b) => {
      const _id = b._id.toString()
      const find = this.dcaBots.find((bot) => bot.id === _id)
      if (
        find &&
        [
          BotStatusEnum.error,
          BotStatusEnum.range,
          BotStatusEnum.open,
          BotStatusEnum.monitoring,
        ].includes(b.status)
      ) {
        const worker = this.getWorkerById(find.worker)
        paperTradingBots += 1
        //TODO: update set status araguments
        worker?.postMessage({
          do: 'method',
          botType: BotType.dca,
          botId: find.id,
          method: 'setStatus',
          args: [CloseDCATypeEnum.cancel, true, true, undefined, true],
        })
        worker?.postMessage({
          do: 'delete',
          botType: BotType.dca,
          botId: find.id,
        })

        this.dcaBots = this.dcaBots.filter((bot) => bot.id !== _id)
      }
    })
    comboBots.data.result.forEach((b) => {
      const _id = b._id.toString()
      const find = this.comboBots.find((bot) => bot.id === _id)
      if (
        find &&
        [
          BotStatusEnum.error,
          BotStatusEnum.range,
          BotStatusEnum.open,
          BotStatusEnum.monitoring,
        ].includes(b.status)
      ) {
        paperComboBots += 1
        const worker = this.getWorkerById(find.worker)
        worker?.postMessage({
          do: 'method',
          botType: BotType.combo,
          botId: find.id,
          method: 'setStatus',
          args: [CloseDCATypeEnum.cancel, true, true, undefined, true],
        })
        worker?.postMessage({
          do: 'delete',
          botType: BotType.combo,
          botId: find.id,
        })

        this.comboBots = this.comboBots.filter((bot) => bot.id !== _id)
      }
    })
    hedgeComboBots.data.result.forEach((b) => {
      const _id = b._id.toString()
      const find = this.hedgeComboBots.find((bot) => bot.id === _id)
      if (
        find &&
        [
          BotStatusEnum.error,
          BotStatusEnum.range,
          BotStatusEnum.open,
          BotStatusEnum.monitoring,
        ].includes(b.status)
      ) {
        paperComboBots += 1
        const worker = this.getWorkerById(find.worker)
        worker?.postMessage({
          do: 'method',
          botType: BotType.hedgeCombo,
          botId: find.id,
          method: 'setStatus',
          args: [CloseDCATypeEnum.cancel, true, true, undefined, true],
        })
        worker?.postMessage({
          do: 'delete',
          botType: BotType.hedgeCombo,
          botId: find.id,
        })

        this.hedgeComboBots = this.hedgeComboBots.filter(
          (bot) => bot.id !== _id,
        )
      }
    })
    hedgeDcaBots.data.result.forEach((b) => {
      const _id = b._id.toString()
      const find = this.hedgeDcaBots.find((bot) => bot.id === _id)
      if (
        find &&
        [
          BotStatusEnum.error,
          BotStatusEnum.range,
          BotStatusEnum.open,
          BotStatusEnum.monitoring,
        ].includes(b.status)
      ) {
        paperComboBots += 1
        const worker = this.getWorkerById(find.worker)
        worker?.postMessage({
          do: 'method',
          botType: BotType.hedgeDca,
          botId: find.id,
          method: 'setStatus',
          args: [CloseDCATypeEnum.cancel, true, true, undefined, true],
        })
        worker?.postMessage({
          do: 'delete',
          botType: BotType.hedgeDca,
          botId: find.id,
        })

        this.hedgeDcaBots = this.hedgeDcaBots.filter((bot) => bot.id !== _id)
      }
    })
    const botIds: string[] = [
      bots.data.result.map((b) => b._id.toString() as string),
      dcaBots.data.result.map((b) => b._id.toString() as string),
      comboBots.data.result.map((b) => b._id.toString() as string),
      hedgeComboBots.data.result.map((b) => b._id.toString() as string),
      hedgeDcaBots.data.result.map((b) => b._id.toString() as string),
    ].flat()
    if (paperGridBots > 0 || paperTradingBots > 0 || paperComboBots > 0) {
      requests.push(
        this.userDb.updateData(
          { _id: userId },
          {
            $inc: {
              'bot_stats.total_bots':
                -paperGridBots - paperTradingBots - paperComboBots,
              'bot_stats.total_paper_bots':
                -paperGridBots - paperTradingBots - paperComboBots,
              'bot_stats.total_paper_tradingbots': -paperTradingBots,
              'bot_stats.total_paper_grids': -paperGridBots,
              'bot_stats.total_paper_combos': -paperComboBots,
            },
          },
        ),
      )
    }
    requests.push(this.botDb.deleteManyData({ userId, paperContext: true }))
    requests.push(
      this.transactionDb.deleteManyData({ userId, paperContext: true }),
    )
    requests.push(
      this.botEventDb.deleteManyData({ userId, botId: { $in: botIds } }),
    )
    requests.push(
      this.botMessageDb.deleteManyData({ userId, paperContext: true }),
    )
    requests.push(this.orderDb.deleteManyData({ userId, paperContext: true }))
    requests.push(this.dcaBotDb.deleteManyData({ userId, paperContext: true }))
    requests.push(
      this.dcaDealsDb.deleteManyData({ userId, paperContext: true }),
    )
    requests.push(
      this.comboBotDb.deleteManyData({ userId, paperContext: true }),
    )
    requests.push(
      hedgeComboBotDb.deleteManyData({ userId, paperContext: true }),
    )
    requests.push(hedgeDCABotDb.deleteManyData({ userId, paperContext: true }))
    requests.push(
      this.comboDealsDb.deleteManyData({ userId, paperContext: true }),
    )
    requests.push(
      this.comboMinigridDb.deleteManyData({ userId, paperContext: true }),
    )
    requests.push(
      this.comboProfitDb.deleteManyData({ userId, paperContext: true }),
    )
    requests.push(
      this.comboTransactionDb.deleteManyData({ userId, paperContext: true }),
    )
    return Promise.all(requests)
      .then((res) => {
        res.forEach((r) => {
          if (r.status === StatusEnum.notok) {
            return {
              status: StatusEnum.notok,
              reason: 'Failed to delete all user bots',
              data: null,
            }
          }
        })
        return {
          status: StatusEnum.ok as StatusEnum.ok,
          reason: null,
          data: null,
        }
      })
      .catch((e) => {
        logger.warn(new Date(), ` | ${e?.message || e}`)
        return {
          status: StatusEnum.notok,
          reason: 'Failed to delete all user bots',
          data: null,
        }
      })
  }

  public async getBotOrders(
    userId: string,
    id: string,
    shareId?: string,
    type?: BotType,
    publicBot = false,
    paperContext?: boolean,
    status?: OrderStatusType,
    page = 0,
    pageSize = 100,
    sortModel?: GridSortModel[],
    filterModel?: { items: GridFilterItem[]; linkOperator?: string },
  ) {
    const bot =
      type === BotType.hedgeDca
        ? await this.getHedgeDcaBotFromDb(
            userId,
            id,
            publicBot,
            paperContext ?? false,
            shareId,
          )
        : type === BotType.hedgeCombo
          ? await this.getHedgeComboBotFromDb(
              userId,
              id,
              publicBot,
              paperContext ?? false,
              shareId,
            )
          : type === BotType.grid
            ? await this.getBotFromDb(
                userId,
                id,
                publicBot,
                paperContext ?? false,
                shareId,
              )
            : type === BotType.combo
              ? await this.getComboBotFromDb(
                  userId,
                  id,
                  publicBot,
                  paperContext ?? false,
                  shareId,
                )
              : await this.getDCABotFromDb(
                  userId,
                  id,
                  publicBot,
                  paperContext ?? false,
                  shareId,
                )
    if (bot.status !== StatusEnum.ok || !bot.data) return bot
    const { filter, ...rest } = mapDataGridOptionsToMongoOptions({
      page,
      pageSize,
      sortModel,
      filterModel,
    })
    const read = await this.readOrders(userId, id, bot.data, {
      statuses:
        status === 'NEW' ? ['NEW', 'PARTIALLY_FILLED'] : ['FILLED'],
      hedge: type === BotType.hedgeCombo || type === BotType.hedgeDca,
      filter,
      options: rest,
    })
    if (read.status !== StatusEnum.ok) return read
    return {
      status: StatusEnum.ok,
      data: { orders: read.data.result, page, total: read.data.count },
    }
  }

  /**
   * THE one read behind every order list a user sees: the bot-wide list
   * (getBotOrders) and each deal's (get*DealOrders). Before 2026-12 each of
   * the five carried its own copy of this, so a change to how orders are read
   * reached some views and not others — the deal drawer showed a deal's real
   * fills while the bot chart beside it still drew the synthetic one. Put
   * anything about what an order read returns HERE, never in one caller.
   *
   * - Hedge bots read their child bots' orders; other bots their own.
   * - An archived (cold) bot reads ClickHouse first, falling back to Mongo.
   *   Hedge bots are never cold-archived.
   * - A terminal import's synthetic fill is shown as the real fills of the
   *   deal it came from (`importedFillHistory`), read as the bot's owner so a
   *   shared or public bot shows the same thing its owner sees.
   */
  private async readOrders(
    userId: string,
    botId: string,
    bot: unknown,
    q: {
      statuses: OrderStatusType[]
      /** Hedge bots: read the child bots' orders. */
      hedge?: boolean
      dealId?: string
      excludeBr?: boolean
      filter?: Record<string, unknown>
      options?: { limit?: number; skip?: number; sort?: unknown }
    },
  ): Promise<
    | { status: StatusEnum.ok; data: { result: ImportedFillOrder[]; count: number } }
    | { status: StatusEnum.notok; reason: string; data: null }
  > {
    const data = bot as {
      userId?: string
      coldArchived?: boolean
      bots?: { _id: unknown }[]
    }
    const ownerId = `${data.userId ?? userId}`
    const childBots = q.hedge && Array.isArray(data.bots) ? data.bots : null
    const show = async (result: ImportedFillOrder[], count: number) => ({
      status: StatusEnum.ok as const,
      data: {
        result: await this.withImportedFillHistory(ownerId, result),
        count,
      },
    })
    if (!childBots && isColdStoreEnabled() && data.coldArchived) {
      const cold = await coldReadOrders({
        userId,
        botId: `${botId}`,
        dealId: q.dealId,
        statuses: q.statuses,
        typeOrderNotIn: q.excludeBr ? [TypeOrderEnum.br] : undefined,
        limit: q.options?.limit,
        skip: q.options?.skip,
      })
      if (cold) {
        return show(cold.result as unknown as ImportedFillOrder[], cold.count)
      }
      // cold read failed → fall through to Mongo (graceful fallback)
    }
    const read = await this.orderDb.readData(
      {
        ...(q.filter ?? {}),
        ...(q.dealId ? { dealId: q.dealId } : {}),
        botId: childBots
          ? { $in: childBots.map((b) => `${b._id}`) }
          : `${botId}`,
        status:
          q.statuses.length === 1 ? { $eq: q.statuses[0] } : { $in: q.statuses },
        ...(q.excludeBr ? { typeOrder: { $ne: TypeOrderEnum.br } } : {}),
      } as any,
      undefined,
      q.options as any,
      true,
      true,
    )
    if (read.status !== StatusEnum.ok) return read as any
    return show(read.data.result, read.data.count)
  }

  /** Read-only; never fails the read (see `importedFillHistory`). */
  private async withImportedFillHistory<T extends ImportedFillOrder>(
    ownerId: string,
    orders: T[],
  ): Promise<T[]> {
    try {
      return await withImportedFillHistory(orders, {
        readDeal: async (sourceId) => {
          const dca = await this.dcaDealsDb.readData(
            { _id: sourceId, userId: ownerId } as any,
            { type: 1 },
          )
          if (dca.status === StatusEnum.ok && dca.data?.result) {
            return dca.data.result
          }
          const combo = await this.comboDealsDb.readData(
            { _id: sourceId, userId: ownerId } as any,
            { type: 1 },
          )
          return combo.status === StatusEnum.ok
            ? (combo.data?.result ?? null)
            : null
        },
        readFilledOrders: async (sourceId) => {
          const read = await this.orderDb.readData(
            {
              dealId: sourceId,
              userId: ownerId,
              status: 'FILLED',
              typeOrder: { $ne: TypeOrderEnum.br },
            },
            undefined,
            undefined,
            true,
          )
          return read.status === StatusEnum.ok ? read.data.result : []
        },
      })
    } catch {
      return orders
    }
  }

  /** One deal's orders, through the same read as the bot-wide list. */
  private async readDealOrders(
    userId: string,
    id: string,
    dealId: string,
    bot: { status: StatusEnum; data?: unknown; reason?: string | null },
    all: boolean,
    hedge = false,
  ) {
    if (bot.status !== StatusEnum.ok || !bot.data) return bot
    const read = await this.readOrders(userId, id, bot.data, {
      dealId,
      statuses: all ? ['NEW', 'FILLED', 'PARTIALLY_FILLED'] : ['FILLED'],
      excludeBr: true,
      hedge,
    })
    if (read.status !== StatusEnum.ok) return read
    return { status: StatusEnum.ok, data: read.data.result }
  }

  public async getDealOrders(
    userId: string,
    id: string,
    dealId: string,
    shareId?: string,
    publicBot = false,
    paperContext?: boolean,
    all = false,
  ) {
    const bot = await this.getDCABotFromDb(
      userId,
      id,
      publicBot,
      paperContext ?? false,
      shareId,
    )
    return this.readDealOrders(userId, id, dealId, bot, all)
  }

  public async getComboDealOrders(
    userId: string,
    id: string,
    dealId: string,
    shareId?: string,
    publicBot = false,
    paperContext?: boolean,
    all = false,
  ) {
    const bot = await this.getComboBotFromDb(
      userId,
      id,
      publicBot,
      paperContext ?? false,
      shareId,
    )
    return this.readDealOrders(userId, id, dealId, bot, all)
  }

  public async getHedgeComboDealOrders(
    userId: string,
    id: string,
    dealId: string,
    shareId?: string,
    publicBot = false,
    paperContext?: boolean,
    all = false,
  ) {
    const bot = await this.getHedgeComboBotFromDb(
      userId,
      id,
      publicBot,
      paperContext ?? false,
      shareId,
    )
    return this.readDealOrders(userId, id, dealId, bot, all, true)
  }

  public async getHedgeDcaDealOrders(
    userId: string,
    id: string,
    dealId: string,
    shareId?: string,
    publicBot = false,
    paperContext?: boolean,
    all = false,
  ) {
    const bot = await this.getHedgeDcaBotFromDb(
      userId,
      id,
      publicBot,
      paperContext ?? false,
      shareId,
    )
    return this.readDealOrders(userId, id, dealId, bot, all, true)
  }

  public async getBotTransactions(
    userId: string,
    id: string,
    shareId?: string,
    publicBot = false,
    paperContext?: boolean,
    page = 0,
  ) {
    const bot = await this.getBotFromDb(
      userId,
      id,
      publicBot,
      paperContext ?? false,
      shareId,
    )
    if (bot.status === StatusEnum.ok && bot.data) {
      if (
        isColdStoreEnabled() &&
        (bot.data as { coldArchived?: boolean }).coldArchived
      ) {
        const cold = await coldReadTransactions({
          userId,
          botId: id.toString(),
          limit: 100,
          skip: page * 100,
          sort: 'desc',
        })
        if (cold) {
          return {
            status: StatusEnum.ok,
            data: {
              transactions: cold.result,
              page,
              total: cold.count,
            },
          }
        }
        // cold read failed → fall through to Mongo (graceful fallback)
      }
      const findTransactionsRequest = await this.transactionDb.readData(
        {
          botId: id.toString(),
          userId,
        },
        undefined,
        { limit: 100, sort: { updated: -1 }, skip: page * 100 },
        true,
        true,
      )
      if (findTransactionsRequest.status === StatusEnum.ok) {
        return {
          status: StatusEnum.ok,
          data: {
            transactions: findTransactionsRequest.data.result,
            page,
            total: findTransactionsRequest.data.count,
          },
        }
      }
      return findTransactionsRequest
    }
    return bot
  }

  public async getBotDeals(
    userId: string,
    id: string,
    shareId?: string,
    publicBot = false,
    paperContext?: boolean,
    status?: DCADealStatusEnum,
    page = 0,
    pageSize?: number,
    sortModel?: GridSortModel[],
    filterModel?: { items: GridFilterItem[]; linkOperator?: string },
  ) {
    const bot = await this.getDCABotFromDb(
      userId,
      id,
      publicBot,
      paperContext ?? false,
      shareId,
    )
    pageSize = Math.min(100, pageSize ?? 100)
    const { filter, limit, sort, skip } = mapDataGridOptionsToMongoOptions({
      page,
      pageSize,
      sortModel,
      filterModel,
    })
    if (bot.status === StatusEnum.ok && bot.data) {
      const findTransactionsRequest = await this.dcaDealsDb.readData(
        {
          botId: id.toString(),
          status:
            status === DCADealStatusEnum.open
              ? {
                  $in: [
                    DCADealStatusEnum.error,
                    DCADealStatusEnum.open,
                    DCADealStatusEnum.start,
                  ],
                }
              : { $in: [DCADealStatusEnum.closed, DCADealStatusEnum.canceled] },
          ...filter,
        },
        undefined,
        { limit, sort, skip },
        true,
        true,
      )
      if (findTransactionsRequest.status === StatusEnum.ok) {
        return {
          status: StatusEnum.ok,
          data: {
            deals: findTransactionsRequest.data.result.map((d) => ({
              ...d,
              paperContext: !!paperContext,
            })),
            page,
            total: findTransactionsRequest.data.count,
          },
        }
      }
      return findTransactionsRequest
    }
    return bot
  }

  /**
   * Per-pair performance of a DCA / Combo / hedge bot, folded from its deals —
   * see `pairStats.ts` for the populations and why this is not `symbolStats`.
   *
   * Access is exactly `getBot`'s: the owner, or anyone holding the share id of
   * a bot shared with `share: true`. The deals are then read by the bot ids
   * that check returned, never by an id from the input.
   */
  public async getBotPairStats(
    userId: string,
    type: BotType,
    id: string,
    shareId?: string,
    publicBot = false,
    paperContext?: boolean,
    range: PairStatsRange = {},
  ) {
    if (type === BotType.grid) {
      return {
        status: StatusEnum.notok,
        reason: 'Pair statistics are available for DCA and Combo bots',
        data: null,
      }
    }
    const bot = (await this.getBot(
      type,
      userId,
      id,
      publicBot,
      paperContext ?? false,
      shareId,
    )) as BaseReturn<Record<string, unknown>>
    if (bot.status !== StatusEnum.ok || !bot.data) {
      return bot
    }
    const hedge = type === BotType.hedgeDca || type === BotType.hedgeCombo
    const bots = (
      hedge ? ((bot.data.bots as Record<string, unknown>[]) ?? []) : [bot.data]
    ).filter(Boolean)
    const botIds = bots.map((b) => `${b._id}`)
    const configuredPairs = bots.flatMap((b) => {
      const assets = new Map(
        (
          (b.symbol as
            | {
                value?: {
                  symbol?: string
                  baseAsset?: string
                  quoteAsset?: string
                }
              }[]
            | undefined) ?? []
        ).map((s) => [s.value?.symbol, s.value]),
      )
      const pairs =
        ((b.settings as { pair?: string[] } | undefined)?.pair as string[]) ??
        []
      return pairs.map((symbol) => ({
        symbol,
        baseAsset: assets.get(symbol)?.baseAsset,
        quoteAsset: assets.get(symbol)?.quoteAsset,
      }))
    })
    const dealsDb = this.statsDealsDb(type)
    const [groups, capital] = await Promise.all([
      dealsDb.aggregate<PairStatsGroup>(buildPairStatsPipeline(botIds, range)),
      dealsDb.aggregate<PairCapitalDeal>(
        buildPairCapitalPipeline(botIds, range),
      ),
    ])
    if (groups.status !== StatusEnum.ok) {
      return groups
    }
    if (capital.status !== StatusEnum.ok) {
      return capital
    }
    const data: BotPairStatsRow[] = shapePairStats(
      groups.data?.result ?? [],
      configuredPairs,
      peakCapitalBySymbol(clipDealsToRange(capital.data?.result ?? [], range)),
    )
    return { status: StatusEnum.ok as const, reason: null, data }
  }

  private statsDealsDb(type: BotType) {
    const combo = type === BotType.combo || type === BotType.hedgeCombo
    return (
      combo ? this.comboDealsDb : this.dcaDealsDb
    ) as typeof this.dcaDealsDb
  }

  /**
   * Lifetime and since-last-change performance of a DCA / Combo / hedge bot,
   * folded from its deals — see `botWindowStats.ts`. `sinceChange` is null for
   * a bot whose stats were never reset; `range` is the asked-for period (spec
   * 531), null without one. Access is exactly `getBot`'s, as in
   * `getBotPairStats`.
   */
  public async getBotWindowStats(
    userId: string,
    type: BotType,
    id: string,
    shareId?: string,
    publicBot = false,
    paperContext?: boolean,
    range: PairStatsRange = {},
  ) {
    if (type === BotType.grid) {
      return {
        status: StatusEnum.notok,
        reason: 'Window statistics are available for DCA and Combo bots',
        data: null,
      }
    }
    const bot = (await this.getBot(
      type,
      userId,
      id,
      publicBot,
      paperContext ?? false,
      shareId,
    )) as BaseReturn<Record<string, unknown>>
    if (bot.status !== StatusEnum.ok || !bot.data) {
      return bot
    }
    const hedge = type === BotType.hedgeDca || type === BotType.hedgeCombo
    const bots = (
      hedge ? ((bot.data.bots as Record<string, unknown>[]) ?? []) : [bot.data]
    ).filter(Boolean)
    const botIds = bots.map((b) => `${b._id}`)
    // Hedge legs are reset together; the latest stamp is the hedge's change.
    const resetStatsAfter =
      Math.max(0, ...bots.map((b) => Number(b.resetStatsAfter) || 0)) || null
    const dealsDb = this.statsDealsDb(type)
    const rows = await dealsDb.aggregate<BotWindowDeal>(
      buildBotWindowPipeline(botIds),
    )
    if (rows.status !== StatusEnum.ok) {
      return rows
    }
    const deals = rows.data?.result ?? []
    const now = Date.now()
    const data = {
      resetStatsAfter,
      lifetime: foldBotWindowStats(deals, null, now),
      sinceChange: resetStatsAfter
        ? foldBotWindowStats(
            dealsClosedSince(deals, resetStatsAfter),
            resetStatsAfter,
            now,
          )
        : null,
      range: foldBotRangeStats(deals, range, now),
    }
    return { status: StatusEnum.ok as const, reason: null, data }
  }

  public async getBotDealsStats(
    userId: string,
    id: string,
    shareId?: string,
    publicBot = false,
    paperContext?: boolean,
  ) {
    const bot = await this.getDCABotFromDb(
      userId,
      id,
      publicBot,
      paperContext ?? false,
      shareId,
    )
    if (bot.status === StatusEnum.ok && bot.data) {
      const stats = await this.dcaDealsDb.aggregate([
        { $match: { botId: id.toString(), status: DCADealStatusEnum.closed } },
        {
          $project: {
            'usage.current.base': 1,
            'usage.current.quote': 1,
            'profit.totalUsd': 1,
            createTime: 1,
            closeTime: 1,
            'stats.timeInLoss': {
              $cond: {
                if: { $gt: ['$stats.trackTime', 0] },
                then: {
                  $multiply: [
                    {
                      $subtract: [
                        {
                          $ifNull: ['$closeTime', '$updateTime'],
                        },
                        '$createTime',
                      ],
                    },
                    {
                      $divide: ['$stats.timeInLoss', '$stats.trackTime'],
                    },
                  ],
                },
                else: '$stats.timeInLoss',
              },
            },
            'stats.timeInProfit': {
              $cond: {
                if: { $gt: ['$stats.trackTime', 0] },
                then: {
                  $multiply: [
                    {
                      $subtract: [
                        {
                          $ifNull: ['$closeTime', '$updateTime'],
                        },
                        '$createTime',
                      ],
                    },
                    {
                      $divide: ['$stats.timeInProfit', '$stats.trackTime'],
                    },
                  ],
                },
                else: '$stats.timeInProfit',
              },
            },
            moreThanZero: {
              $cond: [
                {
                  $gt: ['$profit.totalUsd', 0],
                },
                1,
                0,
              ],
            },
          },
        },
        {
          $group: {
            _id: '$botId',
            avgUsage: {
              $avg: bot.data.settings.futures
                ? bot.data.settings.coinm
                  ? '$usage.current.base'
                  : '$usage.current.quote'
                : bot.data.settings.strategy === StrategyEnum.long
                  ? '$usage.current.quote'
                  : '$usage.current.base',
            },
            avgProfit: { $avg: '$profit.totalUsd' },
            avgTradingTime: {
              $avg: {
                // @ts-ignore
                $subtract: [
                  { $ifNull: ['$closeTime', '$updateTime'] },
                  '$createTime',
                ],
              },
            },
            avgTimeInLoss: { $avg: '$stats.timeInLoss' },
            avgTimeInProfit: { $avg: '$stats.timeInProfit' },
            count: { $sum: 1 },
            countMoreThanZero: { $sum: '$moreThanZero' },
          },
        },
        {
          $project: {
            _id: 0,
            avgUsage: 1,
            avgProfit: 1,
            avgTradingTime: 1,
            avgTimeInLoss: 1,
            avgTimeInProfit: 1,
            winRate: {
              $multiply: [{ $divide: ['$countMoreThanZero', '$count'] }, 100],
            },
          },
        },
      ])
      if (stats.status === StatusEnum.ok) {
        return {
          status: StatusEnum.ok,
          data: {
            stats: stats.data?.result ? stats.data.result[0] : undefined,
          },
        }
      }
      return stats
    }
    return bot
  }

  /**
   * DCA-usage histogram for ONE bot, folded in Mongo over EVERY one of its
   * deals.
   *
   * The dashboard's DCA Analysis widget used to derive this client-side from
   * the deals it happened to have loaded: `getBotDeals` pages of 100 full deal
   * documents (~600 selected GraphQL fields each), capped at 5 pages by the
   * display loader. So a bot past 500 deals was silently analysed on a subset,
   * and the whole payload existed to read ONE integer per deal.
   *
   * What comes back is deliberately raw — the count of DCA orders
   * each deal actually filled, bucketed. Clamping those buckets to the bot's
   * CURRENT configured DCA count stays on the client, because that count comes
   * from the example-orders projection engine (which needs pair metadata and a
   * live price) and not from anything in this collection. Keeping that seam
   * means the numbers the widget renders are unchanged; only their coverage is.
   *
   * `levels.complete` counts the base order too, hence the -1: a deal that
   * filled nothing but its base order used 0 DCAs.
   *
   * No status filter, so one pass serves both halves of the widget — `finished`
   * is closed|canceled, `active` is everything else (open/start/error), exactly
   * the two groups `getBotDeals` splits on. The existing `{botId: 1}` index
   * bounds the scan; deals are not cold-store archived (only their orders and
   * transactions are), so this sees the bot's entire history.
   */
  private async dcaUsageHistogram(
    db: Pick<typeof dcaDealsDb, 'aggregate'>,
    match: PipelineStage.Match['$match'],
    /** Combo deals carry `transactions.buy`; DCA deals have only `levels`. */
    useTransactions: boolean,
  ) {
    const filled = useTransactions
      ? { $ifNull: ['$transactions.buy', '$levels.complete'] }
      : '$levels.complete'
    const agg = await db.aggregate<{
      _id: { finished: boolean; dcas: number; configured: number }
      deals: number
    }>([
      // A merged deal carries a synthetic one-level ladder; the DCAs were
      // filled by its sources, which stay in (spec 138 §2.2.2).
      { $match: { ...match, parent: { $ne: true } } },
      {
        $group: {
          _id: {
            finished: {
              $in: [
                '$status',
                [DCADealStatusEnum.closed, DCADealStatusEnum.canceled],
              ],
            },
            dcas: {
              $max: [0, { $subtract: [{ $ifNull: [filled, 0] }, 1] }],
            },
            // The ladder THIS deal ran under. Only used when the caller has no
            // projected count for the bot's current settings — the client-side
            // fold this replaced fell back to the deal's own `levels.all` there,
            // so carrying it keeps that path exact rather than approximating it
            // with a bot-wide maximum.
            configured: {
              $max: [0, { $subtract: [{ $ifNull: ['$levels.all', 0] }, 1] }],
            },
          },
          deals: { $sum: 1 },
        },
      },
    ])
    if (agg.status !== StatusEnum.ok) {
      return agg
    }
    type Bucket = { dcas: number; deals: number; configured: number }
    const finished: Bucket[] = []
    const active: Bucket[] = []
    let maxConfiguredDcas = 0
    for (const row of agg.data?.result ?? []) {
      const bucket = {
        dcas: Math.max(0, Math.floor(row._id?.dcas ?? 0)),
        deals: row.deals ?? 0,
        configured: Math.max(0, Math.floor(row._id?.configured ?? 0)),
      }
      ;(row._id?.finished ? finished : active).push(bucket)
      maxConfiguredDcas = Math.max(maxConfiguredDcas, bucket.configured)
    }
    const byDcas = (a: Bucket, b: Bucket) => a.dcas - b.dcas
    return {
      status: StatusEnum.ok as StatusEnum.ok,
      data: {
        finished: finished.sort(byDcas),
        active: active.sort(byDcas),
        maxConfiguredDcas,
      },
    }
  }

  public async getBotDcaUsage(
    userId: string,
    id: string,
    shareId?: string,
    publicBot = false,
    paperContext?: boolean,
  ) {
    const bot = await this.getDCABotFromDb(
      userId,
      id,
      publicBot,
      paperContext ?? false,
      shareId,
    )
    if (bot.status === StatusEnum.ok && bot.data) {
      return await this.dcaUsageHistogram(
        this.dcaDealsDb,
        { botId: id.toString() },
        false,
      )
    }
    return bot
  }

  public async getComboBotDcaUsage(
    userId: string,
    id: string,
    shareId?: string,
    publicBot = false,
    paperContext?: boolean,
  ) {
    const bot = await this.getComboBotFromDb(
      userId,
      id,
      publicBot,
      paperContext ?? false,
      shareId,
    )
    if (bot.status === StatusEnum.ok && bot.data) {
      return await this.dcaUsageHistogram(
        this.comboDealsDb,
        { botId: id.toString() },
        true,
      )
    }
    return bot
  }

  public async getComboBotDeals(
    userId: string,
    id: string,
    shareId?: string,
    publicBot = false,
    paperContext?: boolean,
    status?: DCADealStatusEnum,
    page = 0,
    pageSize?: number,
    sortModel?: GridSortModel[],
    filterModel?: { items: GridFilterItem[]; linkOperator?: string },
  ) {
    const bot = await this.getComboBotFromDb(
      userId,
      id,
      publicBot,
      paperContext ?? false,
      shareId,
    )
    pageSize = Math.min(100, pageSize ?? 100)
    const { filter, limit, sort, skip } = mapDataGridOptionsToMongoOptions({
      page,
      pageSize,
      sortModel,
      filterModel,
    })
    if (bot.status === StatusEnum.ok && bot.data) {
      const findTransactionsRequest = await this.comboDealsDb.readData(
        {
          botId: id.toString(),
          status:
            status === DCADealStatusEnum.open
              ? {
                  $in: [
                    DCADealStatusEnum.error,
                    DCADealStatusEnum.open,
                    DCADealStatusEnum.start,
                  ],
                }
              : { $in: [DCADealStatusEnum.closed, DCADealStatusEnum.canceled] },
          ...filter,
        },
        undefined,
        { limit, sort, skip },
        true,
        true,
      )
      if (findTransactionsRequest.status === StatusEnum.ok) {
        return {
          status: StatusEnum.ok,
          data: {
            deals: findTransactionsRequest.data.result.map((d) => ({
              ...d,
              paperContext: !!paperContext,
            })),
            page,
            total: findTransactionsRequest.data.count,
          },
        }
      }
      return findTransactionsRequest
    }
    return bot
  }

  public async getHedgeComboBotDeals(
    userId: string,
    id: string,
    shareId?: string,
    publicBot = false,
    paperContext?: boolean,
    status?: DCADealStatusEnum,
    page = 0,
    pageSize?: number,
    sortModel?: GridSortModel[],
    filterModel?: { items: GridFilterItem[]; linkOperator?: string },
  ) {
    const bot = await this.getHedgeComboBotFromDb(
      userId,
      id,
      publicBot,
      paperContext ?? false,
      shareId,
    )
    pageSize = Math.min(100, pageSize ?? 100)
    const { filter, limit, sort, skip } = mapDataGridOptionsToMongoOptions({
      page,
      pageSize,
      sortModel,
      filterModel,
    })
    if (bot.status === StatusEnum.ok && bot.data) {
      const findTransactionsRequest = await this.comboDealsDb.readData(
        {
          botId: { $in: bot.data.bots.map((b) => `${b._id}`) },
          status:
            status === DCADealStatusEnum.open
              ? {
                  $in: [
                    DCADealStatusEnum.error,
                    DCADealStatusEnum.open,
                    DCADealStatusEnum.start,
                  ],
                }
              : { $in: [DCADealStatusEnum.closed, DCADealStatusEnum.canceled] },
          ...filter,
        },
        undefined,
        { limit, sort, skip },
        true,
        true,
      )
      if (findTransactionsRequest.status === StatusEnum.ok) {
        return {
          status: StatusEnum.ok,
          data: {
            deals: findTransactionsRequest.data.result.map((d) => ({
              ...d,
              paperContext: !!paperContext,
            })),
            page,
            total: findTransactionsRequest.data.count,
          },
        }
      }
      return findTransactionsRequest
    }
    return bot
  }

  public async getHedgeDcaBotDeals(
    userId: string,
    id: string,
    shareId?: string,
    publicBot = false,
    paperContext?: boolean,
    status?: DCADealStatusEnum,
    page = 0,
    pageSize?: number,
    sortModel?: GridSortModel[],
    filterModel?: { items: GridFilterItem[]; linkOperator?: string },
  ) {
    const bot = await this.getHedgeDcaBotFromDb(
      userId,
      id,
      publicBot,
      paperContext ?? false,
      shareId,
    )
    pageSize = Math.min(100, pageSize ?? 100)
    const { filter, limit, sort, skip } = mapDataGridOptionsToMongoOptions({
      page,
      pageSize,
      sortModel,
      filterModel,
    })
    if (bot.status === StatusEnum.ok && bot.data) {
      const findTransactionsRequest = await this.dcaDealsDb.readData(
        {
          botId: { $in: bot.data.bots.map((b) => `${b._id}`) },
          status:
            status === DCADealStatusEnum.open
              ? {
                  $in: [
                    DCADealStatusEnum.error,
                    DCADealStatusEnum.open,
                    DCADealStatusEnum.start,
                  ],
                }
              : { $in: [DCADealStatusEnum.closed, DCADealStatusEnum.canceled] },
          ...filter,
        },
        undefined,
        { limit, sort, skip },
        true,
        true,
      )
      if (findTransactionsRequest.status === StatusEnum.ok) {
        return {
          status: StatusEnum.ok,
          data: {
            deals: findTransactionsRequest.data.result.map((d) => ({
              ...d,
              paperContext: !!paperContext,
            })),
            page,
            total: findTransactionsRequest.data.count,
          },
        }
      }
      return findTransactionsRequest
    }
    return bot
  }

  public async getComboBotDealsStats(
    userId: string,
    id: string,
    shareId?: string,
    publicBot = false,
    paperContext?: boolean,
  ) {
    const bot = await this.getComboBotFromDb(
      userId,
      id,
      publicBot,
      paperContext ?? false,
      shareId,
    )
    if (bot.status === StatusEnum.ok && bot.data) {
      const stats = await this.comboDealsDb.aggregate([
        { $match: { botId: id.toString(), status: DCADealStatusEnum.closed } },
        {
          $project: {
            'usage.current.base': 1,
            'usage.current.quote': 1,
            'profit.totalUsd': 1,
            createTime: 1,
            closeTime: 1,
            'stats.timeInLoss': {
              $cond: {
                if: { $gt: ['$stats.trackTime', 0] },
                then: {
                  $multiply: [
                    {
                      $subtract: [
                        {
                          $ifNull: ['$closeTime', '$updateTime'],
                        },
                        '$createTime',
                      ],
                    },
                    {
                      $divide: ['$stats.timeInLoss', '$stats.trackTime'],
                    },
                  ],
                },
                else: '$stats.timeInLoss',
              },
            },
            'stats.timeInProfit': {
              $cond: {
                if: { $gt: ['$stats.trackTime', 0] },
                then: {
                  $multiply: [
                    {
                      $subtract: [
                        {
                          $ifNull: ['$closeTime', '$updateTime'],
                        },
                        '$createTime',
                      ],
                    },
                    {
                      $divide: ['$stats.timeInProfit', '$stats.trackTime'],
                    },
                  ],
                },
                else: '$stats.timeInProfit',
              },
            },
            moreThanZero: {
              $cond: [
                {
                  $gt: ['$profit.totalUsd', 0],
                },
                1,
                0,
              ],
            },
          },
        },
        {
          $group: {
            _id: '$botId',
            avgUsage: {
              $avg: bot.data.settings.futures
                ? bot.data.settings.coinm
                  ? '$usage.current.base'
                  : '$usage.current.quote'
                : bot.data.settings.strategy === StrategyEnum.long
                  ? '$usage.current.quote'
                  : '$usage.current.base',
            },
            avgProfit: { $avg: '$profit.totalUsd' },
            avgTradingTime: {
              $avg: {
                // @ts-ignore
                $subtract: [
                  { $ifNull: ['$closeTime', '$updateTime'] },
                  '$createTime',
                ],
              },
            },
            avgTimeInLoss: { $avg: '$stats.timeInLoss' },
            avgTimeInProfit: { $avg: '$stats.timeInProfit' },
            count: { $sum: 1 },
            countMoreThanZero: { $sum: '$moreThanZero' },
          },
        },
        {
          $project: {
            _id: 0,
            avgUsage: 1,
            avgProfit: 1,
            avgTradingTime: 1,
            avgTimeInLoss: 1,
            avgTimeInProfit: 1,
            winRate: {
              $multiply: [{ $divide: ['$countMoreThanZero', '$count'] }, 100],
            },
          },
        },
      ])
      if (stats.status === StatusEnum.ok) {
        return {
          status: StatusEnum.ok,
          data: {
            stats: stats.data?.result ? stats.data.result[0] : undefined,
          },
        }
      }
      return stats
    }
    return bot
  }

  public async getComboBotDealsById(
    userId: string,
    botId: string,
    id: string[],
    paperContext: boolean,
  ) {
    const bot = await this.getComboBotFromDb(
      userId,
      botId,
      false,
      paperContext ?? false,
    )
    if (bot.status === StatusEnum.ok && bot.data) {
      // The caller's own deals only: the deal read carries their userId as
      // well as the bot id. An id that is not an ObjectId matches nothing
      // rather than throwing.
      const ids = (Array.isArray(id) ? id : [])
        .slice(0, 200)
        .filter((i) => typeof i === 'string' && /^[0-9a-f]{24}$/i.test(i))
        .map((i) => new Types.ObjectId(i))
      if (!ids.length) {
        return { status: StatusEnum.ok, data: { deals: [] } }
      }
      const findTransactionsRequest = await this.comboDealsDb.readData(
        {
          botId: botId.toString(),
          userId,
          _id: { $in: ids },
        },
        undefined,
        {},
        true,
        true,
      )
      if (findTransactionsRequest.status === StatusEnum.ok) {
        return {
          status: StatusEnum.ok,
          data: {
            deals: findTransactionsRequest.data.result.map((d) => ({
              ...d,
              paperContext: !!paperContext,
            })),
          },
        }
      }
      return findTransactionsRequest
    }
    return bot
  }

  public async getDCABotDealsById(
    userId: string,
    botId: string,
    id: string[],
    paperContext: boolean,
  ) {
    const bot = await this.getDCABotFromDb(
      userId,
      botId,
      false,
      paperContext ?? false,
    )
    if (bot.status === StatusEnum.ok && bot.data) {
      // The caller's own deals only: the deal read carries their userId as
      // well as the bot id. An id that is not an ObjectId matches nothing
      // rather than throwing.
      const ids = (Array.isArray(id) ? id : [])
        .slice(0, 200)
        .filter((i) => typeof i === 'string' && /^[0-9a-f]{24}$/i.test(i))
        .map((i) => new Types.ObjectId(i))
      if (!ids.length) {
        return { status: StatusEnum.ok, data: { deals: [] } }
      }
      const findTransactionsRequest = await this.dcaDealsDb.readData(
        {
          botId: botId.toString(),
          userId,
          _id: { $in: ids },
        },
        undefined,
        {},
        true,
        true,
      )
      if (findTransactionsRequest.status === StatusEnum.ok) {
        return {
          status: StatusEnum.ok,
          data: {
            deals: findTransactionsRequest.data.result.map((d) => ({
              ...d,
              paperContext: !!paperContext,
            })),
          },
        }
      }
      return findTransactionsRequest
    }
    return bot
  }

  public async getHedgeComboBotDealsStats(
    userId: string,
    id: string,
    shareId?: string,
    publicBot = false,
    paperContext?: boolean,
  ) {
    const bot = await this.getHedgeComboBotFromDb(
      userId,
      id,
      publicBot,
      paperContext ?? false,
      shareId,
    )
    if (bot.status === StatusEnum.ok && bot.data) {
      const stats = await this.comboDealsDb.aggregate([
        {
          $match: {
            userId,
            $expr: { $in: ['$botId', bot.data.bots.map((b) => `${b._id}`)] },
            status: DCADealStatusEnum.closed,
          },
        },
        {
          $project: {
            'usage.current.base': 1,
            'usage.current.quote': 1,
            'profit.totalUsd': 1,
            createTime: 1,
            closeTime: 1,
            'stats.timeInLoss': {
              $cond: {
                if: { $gt: ['$stats.trackTime', 0] },
                then: {
                  $multiply: [
                    {
                      $subtract: [
                        {
                          $ifNull: ['$closeTime', '$updateTime'],
                        },
                        '$createTime',
                      ],
                    },
                    {
                      $divide: ['$stats.timeInLoss', '$stats.trackTime'],
                    },
                  ],
                },
                else: '$stats.timeInLoss',
              },
            },
            'stats.timeInProfit': {
              $cond: {
                if: { $gt: ['$stats.trackTime', 0] },
                then: {
                  $multiply: [
                    {
                      $subtract: [
                        {
                          $ifNull: ['$closeTime', '$updateTime'],
                        },
                        '$createTime',
                      ],
                    },
                    {
                      $divide: ['$stats.timeInProfit', '$stats.trackTime'],
                    },
                  ],
                },
                else: '$stats.timeInProfit',
              },
            },
            moreThanZero: {
              $cond: [
                {
                  $gt: ['$profit.totalUsd', 0],
                },
                1,
                0,
              ],
            },
          },
        },
        {
          $group: {
            _id: '$botId',
            avgUsage: {
              $avg: bot.data.bots[0].settings.futures
                ? bot.data.bots[0].settings.coinm
                  ? '$usage.current.base'
                  : '$usage.current.quote'
                : bot.data.bots[0].settings.strategy === StrategyEnum.long
                  ? '$usage.current.quote'
                  : '$usage.current.base',
            },
            avgProfit: { $avg: '$profit.totalUsd' },
            avgTradingTime: {
              $avg: {
                // @ts-ignore
                $subtract: [
                  { $ifNull: ['$closeTime', '$updateTime'] },
                  '$createTime',
                ],
              },
            },
            avgTimeInLoss: { $avg: '$stats.timeInLoss' },
            avgTimeInProfit: { $avg: '$stats.timeInProfit' },
            count: { $sum: 1 },
            countMoreThanZero: { $sum: '$moreThanZero' },
          },
        },
        {
          $project: {
            _id: 0,
            avgUsage: 1,
            avgProfit: 1,
            avgTradingTime: 1,
            avgTimeInLoss: 1,
            avgTimeInProfit: 1,
            winRate: {
              $multiply: [{ $divide: ['$countMoreThanZero', '$count'] }, 100],
            },
          },
        },
      ])
      if (stats.status === StatusEnum.ok) {
        return {
          status: StatusEnum.ok,
          data: {
            stats: stats.data?.result ? stats.data.result[0] : undefined,
          },
        }
      }
      return stats
    }
    return bot
  }

  public async getHedgeDcaBotDealsStats(
    userId: string,
    id: string,
    shareId?: string,
    publicBot = false,
    paperContext?: boolean,
  ) {
    const bot = await this.getHedgeDcaBotFromDb(
      userId,
      id,
      publicBot,
      paperContext ?? false,
      shareId,
    )
    if (bot.status === StatusEnum.ok && bot.data) {
      const stats = await this.dcaDealsDb.aggregate([
        {
          $match: {
            userId,
            $expr: { $in: ['$botId', bot.data.bots.map((b) => `${b._id}`)] },
            status: DCADealStatusEnum.closed,
          },
        },
        {
          $project: {
            'usage.current.base': 1,
            'usage.current.quote': 1,
            'profit.totalUsd': 1,
            createTime: 1,
            closeTime: 1,
            'stats.timeInLoss': {
              $cond: {
                if: { $gt: ['$stats.trackTime', 0] },
                then: {
                  $multiply: [
                    {
                      $subtract: [
                        {
                          $ifNull: ['$closeTime', '$updateTime'],
                        },
                        '$createTime',
                      ],
                    },
                    {
                      $divide: ['$stats.timeInLoss', '$stats.trackTime'],
                    },
                  ],
                },
                else: '$stats.timeInLoss',
              },
            },
            'stats.timeInProfit': {
              $cond: {
                if: { $gt: ['$stats.trackTime', 0] },
                then: {
                  $multiply: [
                    {
                      $subtract: [
                        {
                          $ifNull: ['$closeTime', '$updateTime'],
                        },
                        '$createTime',
                      ],
                    },
                    {
                      $divide: ['$stats.timeInProfit', '$stats.trackTime'],
                    },
                  ],
                },
                else: '$stats.timeInProfit',
              },
            },
            moreThanZero: {
              $cond: [
                {
                  $gt: ['$profit.totalUsd', 0],
                },
                1,
                0,
              ],
            },
          },
        },
        {
          $group: {
            _id: '$botId',
            avgUsage: {
              $avg: bot.data.bots[0].settings.futures
                ? bot.data.bots[0].settings.coinm
                  ? '$usage.current.base'
                  : '$usage.current.quote'
                : bot.data.bots[0].settings.strategy === StrategyEnum.long
                  ? '$usage.current.quote'
                  : '$usage.current.base',
            },
            avgProfit: { $avg: '$profit.totalUsd' },
            avgTradingTime: {
              $avg: {
                // @ts-ignore
                $subtract: [
                  { $ifNull: ['$closeTime', '$updateTime'] },
                  '$createTime',
                ],
              },
            },
            avgTimeInLoss: { $avg: '$stats.timeInLoss' },
            avgTimeInProfit: { $avg: '$stats.timeInProfit' },
            count: { $sum: 1 },
            countMoreThanZero: { $sum: '$moreThanZero' },
          },
        },
        {
          $project: {
            _id: 0,
            avgUsage: 1,
            avgProfit: 1,
            avgTradingTime: 1,
            avgTimeInLoss: 1,
            avgTimeInProfit: 1,
            winRate: {
              $multiply: [{ $divide: ['$countMoreThanZero', '$count'] }, 100],
            },
          },
        },
      ])
      if (stats.status === StatusEnum.ok) {
        return {
          status: StatusEnum.ok,
          data: {
            stats: stats.data?.result ? stats.data.result[0] : undefined,
          },
        }
      }
      return stats
    }
    return bot
  }

  public async getComboBotMinigrids(
    userId: string,
    id: string,
    shareId?: string,
    publicBot = false,
    paperContext?: boolean,
    status?: 'open' | 'closed',
    page = 0,
  ) {
    const bot = await this.getComboBotFromDb(
      userId,
      id,
      publicBot,
      paperContext ?? false,
      shareId,
    )
    if (bot.status === StatusEnum.ok && bot.data) {
      const findTransactionsRequest = await this.comboMinigridDb.readData(
        {
          botId: id.toString(),
          status:
            status === 'closed'
              ? {
                  $in: [ComboMinigridStatusEnum.closed],
                }
              : {
                  $in: [
                    ComboMinigridStatusEnum.active,
                    ComboMinigridStatusEnum.range,
                  ],
                },
        },
        undefined,
        { limit: 100, sort: { updated: -1 }, skip: page * 100 },
        true,
        true,
      )
      if (findTransactionsRequest.status === StatusEnum.ok) {
        return {
          status: StatusEnum.ok,
          data: findTransactionsRequest.data.result,
          total: findTransactionsRequest.data.count,
        }
      }
      return findTransactionsRequest
    }
    return bot
  }

  public async getHedgeComboBotMinigrids(
    userId: string,
    id: string,
    shareId?: string,
    publicBot = false,
    paperContext?: boolean,
    status?: 'open' | 'closed',
    page = 0,
  ) {
    const bot = await this.getHedgeComboBotFromDb(
      userId,
      id,
      publicBot,
      paperContext ?? false,
      shareId,
    )
    if (bot.status === StatusEnum.ok && bot.data) {
      const findTransactionsRequest = await this.comboMinigridDb.readData(
        {
          botId: { $in: bot.data.bots.map((b) => `${b._id}`) },
          status:
            status === 'closed'
              ? {
                  $in: [ComboMinigridStatusEnum.closed],
                }
              : {
                  $in: [
                    ComboMinigridStatusEnum.active,
                    ComboMinigridStatusEnum.range,
                  ],
                },
        },
        undefined,
        { limit: 100, sort: { updated: -1 }, skip: page * 100 },
        true,
        true,
      )
      if (findTransactionsRequest.status === StatusEnum.ok) {
        return {
          status: StatusEnum.ok,
          data: findTransactionsRequest.data.result,
          total: findTransactionsRequest.data.count,
        }
      }
      return findTransactionsRequest
    }
    return bot
  }

  private async getBotFromDb(
    userId: string,
    id: string,
    publicBot = false,
    paperContext: boolean,
    shareId?: string,
  ) {
    const or: Record<string, unknown>[] = [
      { userId },
      { share: { $eq: true }, shareId },
    ]
    const filter: Record<string, unknown> = {
      _id: id,
      $or: or,
      isDeleted: { $ne: true },
    }
    if (!publicBot && !shareId) {
      filter.paperContext = paperContext ? { $eq: true } : { $ne: true }
    }

    const findBotRequest = await this.botDb.readData(
      filter,
      undefined,
      {},
      false,
      false,
    )
    if (findBotRequest.status === StatusEnum.notok) {
      return findBotRequest
    }
    if (findBotRequest.data && !findBotRequest.data.result) {
      return this.entityNotFound('Bot')
    }
    const botData = mustRedactBotCredentials(
      userId,
      findBotRequest.data.result.userId,
      publicBot,
    )
      ? redactBotCredentials(findBotRequest.data.result)
      : { ...findBotRequest.data.result }
    return {
      status: StatusEnum.ok,
      reason: null,
      data: {
        ...botData,
      },
    }
  }

  private async getDCABotFromDb(
    userId: string,
    id: string,
    publicBot = false,
    paperContext: boolean,
    shareId?: string,
  ) {
    const or: Record<string, unknown>[] = [
      { userId },
      { share: { $eq: true }, shareId },
    ]
    const filter: Record<string, unknown> = {
      _id: id,
      $or: or,
      isDeleted: { $ne: true },
    }

    if (!publicBot && !shareId) {
      filter.paperContext = paperContext ? { $eq: true } : { $ne: true }
    }

    const findBotRequest = await this.dcaBotDb.readData(
      filter,
      undefined,
      {},
      false,
      false,
    )
    if (findBotRequest.status === StatusEnum.notok) {
      return findBotRequest
    }
    if (findBotRequest.data && !findBotRequest.data.result) {
      return this.entityNotFound('Bot')
    }
    if (
      mustRedactBotCredentials(
        userId,
        findBotRequest.data.result.userId,
        publicBot,
      )
    ) {
      findBotRequest.data.result = redactBotCredentials(
        findBotRequest.data.result,
      )
    }
    return {
      status: StatusEnum.ok,
      reason: null,
      data: {
        ...convertDCABotToArray(findBotRequest.data.result),
        dealsInBot: findBotRequest.data.result.deals,
      },
    }
  }

  private async getComboBotFromDb(
    userId: string,
    id: string,
    publicBot = false,
    paperContext: boolean,
    shareId?: string,
  ) {
    const or: Record<string, unknown>[] = [
      { userId },
      { share: { $eq: true }, shareId },
    ]
    const filter: Record<string, unknown> = {
      _id: id,
      $or: or,
      isDeleted: { $ne: true },
    }

    if (!publicBot && !shareId) {
      filter.paperContext = paperContext ? { $eq: true } : { $ne: true }
    }

    const findBotRequest = await this.comboBotDb.readData(
      filter,
      undefined,
      {},
      false,
      false,
    )
    if (findBotRequest.status === StatusEnum.notok) {
      return findBotRequest
    }
    if (findBotRequest.data && !findBotRequest.data.result) {
      return this.entityNotFound('Bot')
    }
    if (
      mustRedactBotCredentials(
        userId,
        findBotRequest.data.result.userId,
        publicBot,
      )
    ) {
      findBotRequest.data.result = redactBotCredentials(
        findBotRequest.data.result,
      )
    }
    return {
      status: StatusEnum.ok,
      reason: null,
      data: {
        ...convertComboBotToArray(findBotRequest.data.result),
        dealsInBot: findBotRequest.data.result.deals,
      },
    }
  }

  private async getHedgeComboBotFromDb(
    userId: string,
    id: string,
    publicBot = false,
    paperContext: boolean,
    shareId?: string,
  ) {
    const or: Record<string, unknown>[] = [
      { userId },
      { share: { $eq: true }, shareId },
    ]
    const filter: Record<string, unknown> = {
      _id: id,
      $or: or,
      isDeleted: { $ne: true },
    }

    if (!publicBot && !shareId) {
      filter.paperContext = paperContext ? { $eq: true } : { $ne: true }
    }
    const findBotRequest = await hedgeComboBotDb.readData(
      filter,
      undefined,
      { populate: 'bots' },
      false,
      false,
    )
    if (findBotRequest.status === StatusEnum.notok) {
      return findBotRequest
    }
    if (findBotRequest.data && !findBotRequest.data.result) {
      return this.entityNotFound('Bot')
    }
    const redact = mustRedactBotCredentials(
      userId,
      findBotRequest.data.result.userId,
      publicBot,
    )
    if (redact) {
      findBotRequest.data.result = redactBotCredentials(
        findBotRequest.data.result,
      )
    }
    const longBot = findBotRequest.data?.result.bots.find(
      (b) => b.settings.strategy === StrategyEnum.long,
    )
    const shortBot = findBotRequest.data?.result.bots.find(
      (b) => b.settings.strategy === StrategyEnum.short,
    )
    if (!longBot || !shortBot) {
      return this.entityNotFound('Bot')
    }
    // Each leg is a bot of its own with its own webhook uuid.
    const long = {
      ...convertComboBotToArray(
        redact ? redactBotCredentials(longBot) : longBot,
      ),
      dealsInBot: longBot.deals,
    }
    const short = {
      ...convertComboBotToArray(
        redact ? redactBotCredentials(shortBot) : shortBot,
      ),
      dealsInBot: shortBot.deals,
    }
    return {
      status: StatusEnum.ok,
      reason: null,
      data: {
        ...convertHedgeComboBotToArray(findBotRequest.data.result),
        bots: [long, short],
      },
    }
  }

  private async getHedgeDcaBotFromDb(
    userId: string,
    id: string,
    publicBot = false,
    paperContext: boolean,
    shareId?: string,
  ) {
    const or: Record<string, unknown>[] = [
      { userId },
      { share: { $eq: true }, shareId },
    ]
    const filter: Record<string, unknown> = {
      _id: id,
      $or: or,
      isDeleted: { $ne: true },
    }

    if (!publicBot && !shareId) {
      filter.paperContext = paperContext ? { $eq: true } : { $ne: true }
    }

    const findBotRequest = await hedgeDCABotDb.readData(
      filter,
      undefined,
      { populate: 'bots' },
      false,
      false,
    )
    if (findBotRequest.status === StatusEnum.notok) {
      return findBotRequest
    }
    if (findBotRequest.data && !findBotRequest.data.result) {
      return this.entityNotFound('Bot')
    }
    const redact = mustRedactBotCredentials(
      userId,
      findBotRequest.data.result.userId,
      publicBot,
    )
    if (redact) {
      findBotRequest.data.result = redactBotCredentials(
        findBotRequest.data.result,
      )
    }
    const longBot = findBotRequest.data?.result.bots.find(
      (b) => b.settings.strategy === StrategyEnum.long,
    )
    const shortBot = findBotRequest.data?.result.bots.find(
      (b) => b.settings.strategy === StrategyEnum.short,
    )
    if (!longBot || !shortBot) {
      return this.entityNotFound('Bot')
    }
    // Each leg is a bot of its own with its own webhook uuid.
    const long = {
      ...convertComboBotToArray(
        redact ? redactBotCredentials(longBot) : longBot,
      ),
      dealsInBot: longBot.deals,
    }
    const short = {
      ...convertComboBotToArray(
        redact ? redactBotCredentials(shortBot) : shortBot,
      ),
      dealsInBot: shortBot.deals,
    }
    const legProblem = await this.signalLegProblem(findBotRequest.data.result)
    return {
      status: StatusEnum.ok,
      reason: null,
      data: {
        ...convertHedgeComboBotToArray(findBotRequest.data.result),
        bots: [long, short],
        ...(legProblem !== undefined ? { legProblem } : {}),
      },
    }
  }

  private async getGridBotList(
    userId: string,
    status?: BotStatusEnum[],
    paperContext?: boolean,
    dataGridInput: DataGridFilterInput = {},
  ) {
    let filter: {
      [x: string]: unknown
    } = {
      userId: userId,
    }
    if (status) {
      filter.status = { $in: status }
    }
    let limit: number | undefined
    let skip: number | undefined
    let sort: { [x: string]: number } | undefined
    if (Object.keys(dataGridInput).length) {
      const {
        filter: dataGridFilter,
        sort: dataGridSort,
        limit: dataGridLimit,
        skip: dataGridSkip,
      } = mapDataGridOptionsToMongoOptions(dataGridInput)
      filter = { ...dataGridFilter, ...filter }
      limit = dataGridLimit
      skip = dataGridSkip
      sort = dataGridSort
    }
    const effectiveLimit = limit ?? 500
    const search = {
      ...filter,
      paperContext: paperContext ? { $eq: true } : { $ne: true },
      isDeleted: { $ne: true },
    }
    const options = { sort, limit: effectiveLimit, skip }
    // When the caller isn't paginating (no dataGridInput, no skip) the total is
    // just the returned length, unless we hit the limit exactly (can't infer).
    // Skipping the extra countDocuments avoids a second full scan per request.
    const skipCount =
      Object.keys(dataGridInput).length === 0 &&
      !(typeof skip === 'number' && skip > 0)
    const request = skipCount
      ? await this.botDb.readData(search, undefined, options, true, false)
      : await this.botDb.readData(search, undefined, options, true, true)
    if (request.status === StatusEnum.notok) {
      return request
    }
    const result = request.data.result
    let total: number
    if (!skipCount) {
      total = (request.data as unknown as { count: number }).count
    } else if (result.length < effectiveLimit) {
      total = result.length
    } else {
      const counted = await this.botDb.countData(search)
      total =
        counted.status === StatusEnum.ok ? counted.data.result : result.length
    }
    return {
      status: StatusEnum.ok,
      reason: null,
      data: result.map(withWorkingTimeTotal),
      total,
    }
  }

  private async getComboBotList(
    userId: string,
    status?: BotStatusEnum[],
    paperContext?: boolean,
    all = false,
    dataGridInput: DataGridFilterInput = {},
  ) {
    let filter: {
      [x: string]: unknown
    } = {
      userId,
      paperContext: paperContext ? { $eq: true } : { $ne: true },
    }
    if (status) {
      filter.status = { $in: status }
    }
    if (!all) {
      filter['settings.type'] = { $ne: DCATypeEnum.terminal }
    }
    let limit: number | undefined
    let skip: number | undefined
    let sort: { [x: string]: number } | undefined
    if (Object.keys(dataGridInput).length) {
      const {
        filter: dataGridFilter,
        sort: dataGridSort,
        limit: dataGridLimit,
        skip: dataGridSkip,
      } = mapDataGridOptionsToMongoOptions(dataGridInput)
      filter = { ...dataGridFilter, ...filter }
      limit = dataGridLimit
      skip = dataGridSkip
      sort = dataGridSort
    }
    const effectiveLimit = limit ?? 500
    const search = {
      ...filter,
      isDeleted: { $ne: true },
      parentBotId: { $exists: false },
    }
    const options = { sort, limit: effectiveLimit, skip }
    const skipCount =
      Object.keys(dataGridInput).length === 0 &&
      !(typeof skip === 'number' && skip > 0)
    // Spec 330: the computed live-uPnL sort pages by ids, then reads them.
    const live = isLiveUnrealizedSort(dataGridInput)
      ? await pageByLiveUnrealized({
          userId,
          search,
          rows: this.comboBotDb,
          deals: this.comboDealsDb,
          combo: true,
          sort: dataGridInput.sortModel?.[0]?.sort,
          skip,
          limit: effectiveLimit,
        })
      : null
    if (live && !live.ok) {
      return { status: StatusEnum.notok, reason: live.reason, data: null }
    }
    const request = live
      ? await this.comboBotDb.readData(
          { ...search, _id: { $in: live.ids } },
          undefined,
          { ...options, sort: undefined, skip: undefined, limit: live.ids.length },
          true,
          false,
        )
      : skipCount
        ? await this.comboBotDb.readData(search, undefined, options, true, false)
        : await this.comboBotDb.readData(search, undefined, options, true, true)
    if (request.status === StatusEnum.notok) {
      return request
    }
    const result = live
      ? inIdOrder(request.data.result, live.ids)
      : request.data.result
    let total: number
    if (live) {
      total = live.total
    } else if (!skipCount) {
      total = (request.data as unknown as { count: number }).count
    } else if (result.length < effectiveLimit) {
      total = result.length
    } else {
      const counted = await this.comboBotDb.countData(search)
      total =
        counted.status === StatusEnum.ok ? counted.data.result : result.length
    }
    return {
      status: StatusEnum.ok,
      reason: null,
      data: result.map((d) => ({
        ...d,
        ...convertComboBotToArray(d),
        dealsInBot: d.deals,
        workingTimeTotal:
          d.workingShift && d.workingShift.length > 0
            ? d.workingShift.reduce((acc, v) => {
                if (v.end) {
                  acc += v.end - v.start
                } else if (!v.end) {
                  acc += new Date().getTime() - v.start
                }
                return acc
              }, 0)
            : 0,
      })),
      total,
    }
  }

  private async getHedgeComboBotList(
    userId: string,
    status?: BotStatusEnum[],
    paperContext?: boolean,
    all = false,
    dataGridInput: DataGridFilterInput = {},
  ) {
    let filter: {
      [x: string]: unknown
    } = {
      userId,
      paperContext: paperContext ? { $eq: true } : { $ne: true },
    }
    if (status) {
      filter.status = { $in: status }
    }
    if (!all) {
      filter['settings.type'] = { $ne: DCATypeEnum.terminal }
    }
    let limit: number | undefined
    let skip: number | undefined
    let sort: { [x: string]: number } | undefined
    if (Object.keys(dataGridInput).length) {
      const {
        filter: dataGridFilter,
        sort: dataGridSort,
        limit: dataGridLimit,
        skip: dataGridSkip,
      } = mapDataGridOptionsToMongoOptions(dataGridInput)
      filter = { ...dataGridFilter, ...filter }
      limit = dataGridLimit
      skip = dataGridSkip
      sort = dataGridSort
    }
    let _limit = Math.max(limit ?? 500, 500)
    const user = await this.userDb.readData({ _id: userId })
    if (user.status === StatusEnum.notok) {
      return user
    }
    if (user.data?.result?.bigAccount) {
      _limit = Math.max(limit ?? 1000, 1000)
      if (typeof sort === 'undefined') {
        sort = { status: -1 }
      }
    }
    // Server paging (main-app spec 019 §3): an EXPLICIT pageSize below the
    // floor is honoured, so hedge lists can be paged in small pages. Every
    // request that never sends one below 500 — V1 included — is unchanged.
    const explicitPageSize = dataGridInput.pageSize
    if (
      typeof explicitPageSize === 'number' &&
      explicitPageSize > 0 &&
      explicitPageSize < 500
    ) {
      _limit = explicitPageSize
    }
    const search = { ...filter, isDeleted: { $ne: true } }
    const options = { sort, limit: _limit, skip, populate: 'bots' }
    const skipCount =
      Object.keys(dataGridInput).length === 0 &&
      !(typeof skip === 'number' && skip > 0)
    // Spec 330: the computed live-uPnL sort pages by ids, then reads them.
    const live = isLiveUnrealizedSort(dataGridInput)
      ? await pageByLiveUnrealized({
          userId,
          search,
          rows: hedgeComboBotDb,
          deals: this.comboDealsDb,
          combo: true,
          sort: dataGridInput.sortModel?.[0]?.sort,
          skip,
          limit: _limit,
          hedge: true,
        })
      : null
    if (live && !live.ok) {
      return { status: StatusEnum.notok, reason: live.reason, data: null }
    }
    const request = live
      ? await hedgeComboBotDb.readData(
          { ...search, _id: { $in: live.ids } },
          undefined,
          { ...options, sort: undefined, skip: undefined, limit: live.ids.length },
          true,
          false,
        )
      : skipCount
        ? await hedgeComboBotDb.readData(search, undefined, options, true, false)
        : await hedgeComboBotDb.readData(search, undefined, options, true, true)
    if (request.status === StatusEnum.notok) {
      return request
    }
    const result = live
      ? inIdOrder(request.data.result, live.ids)
      : request.data.result
    let total: number
    if (live) {
      total = live.total
    } else if (!skipCount) {
      total = (request.data as unknown as { count: number }).count
    } else if (result.length < _limit) {
      total = result.length
    } else {
      const counted = await hedgeComboBotDb.countData(search)
      total =
        counted.status === StatusEnum.ok ? counted.data.result : result.length
    }
    return {
      status: StatusEnum.ok,
      reason: null,
      data: result.map((d) => {
        const longBot = d.bots.find(
          (b) => b.settings.strategy === StrategyEnum.long,
        )
        const shortBot = d.bots.find(
          (b) => b.settings.strategy === StrategyEnum.short,
        )
        if (!longBot || !shortBot) {
          return {
            ...convertHedgeComboBotToArray(d),
          }
        }
        const long = {
          ...convertComboBotToArray(longBot),
          dealsInBot: longBot.deals,
        }
        const short = {
          ...convertComboBotToArray(shortBot),
          dealsInBot: shortBot.deals,
        }
        return { ...d, ...convertHedgeComboBotToArray(d), bots: [long, short] }
      }),
      total,
    }
  }

  private async getHedgeDcaBotList(
    userId: string,
    status?: BotStatusEnum[],
    paperContext?: boolean,
    all = false,
    dataGridInput: DataGridFilterInput = {},
    /** Spec 347: Signal Bots are listed apart from hedge bots. */
    kind: HedgeBotKind = 'hedge',
  ) {
    let filter: {
      [x: string]: unknown
    } = {
      userId,
      paperContext: paperContext ? { $eq: true } : { $ne: true },
      kind: kind === 'signal' ? 'signal' : { $ne: 'signal' },
    }
    if (status) {
      filter.status = { $in: status }
    }
    if (!all) {
      filter['settings.type'] = { $ne: DCATypeEnum.terminal }
    }
    let limit: number | undefined
    let skip: number | undefined
    let sort: { [x: string]: number } | undefined
    if (Object.keys(dataGridInput).length) {
      const {
        filter: dataGridFilter,
        sort: dataGridSort,
        limit: dataGridLimit,
        skip: dataGridSkip,
      } = mapDataGridOptionsToMongoOptions(dataGridInput)
      filter = { ...dataGridFilter, ...filter }
      limit = dataGridLimit
      skip = dataGridSkip
      sort = dataGridSort
    }
    let _limit = Math.max(limit ?? 500, 500)
    const user = await this.userDb.readData({ _id: userId })
    if (user.status === StatusEnum.notok) {
      return user
    }
    if (user.data?.result?.bigAccount) {
      _limit = Math.max(limit ?? 1000, 1000)
      if (typeof sort === 'undefined') {
        sort = { status: -1 }
      }
    }
    // Server paging (main-app spec 019 §3): an EXPLICIT pageSize below the
    // floor is honoured, so hedge lists can be paged in small pages. Every
    // request that never sends one below 500 — V1 included — is unchanged.
    const explicitPageSize = dataGridInput.pageSize
    if (
      typeof explicitPageSize === 'number' &&
      explicitPageSize > 0 &&
      explicitPageSize < 500
    ) {
      _limit = explicitPageSize
    }
    const search = { ...filter, isDeleted: { $ne: true } }
    const options = { sort, limit: _limit, skip, populate: 'bots' }
    const skipCount =
      Object.keys(dataGridInput).length === 0 &&
      !(typeof skip === 'number' && skip > 0)
    // Spec 330: the computed live-uPnL sort pages by ids, then reads them.
    const live = isLiveUnrealizedSort(dataGridInput)
      ? await pageByLiveUnrealized({
          userId,
          search,
          rows: hedgeDCABotDb,
          deals: this.dcaDealsDb,
          combo: false,
          sort: dataGridInput.sortModel?.[0]?.sort,
          skip,
          limit: _limit,
          hedge: true,
        })
      : null
    if (live && !live.ok) {
      return { status: StatusEnum.notok, reason: live.reason, data: null }
    }
    const request = live
      ? await hedgeDCABotDb.readData(
          { ...search, _id: { $in: live.ids } },
          undefined,
          { ...options, sort: undefined, skip: undefined, limit: live.ids.length },
          true,
          false,
        )
      : skipCount
        ? await hedgeDCABotDb.readData(search, undefined, options, true, false)
        : await hedgeDCABotDb.readData(search, undefined, options, true, true)
    if (request.status === StatusEnum.notok) {
      return request
    }
    const result = live
      ? inIdOrder(request.data.result, live.ids)
      : request.data.result
    let total: number
    if (live) {
      total = live.total
    } else if (!skipCount) {
      total = (request.data as unknown as { count: number }).count
    } else if (result.length < _limit) {
      total = result.length
    } else {
      const counted = await hedgeDCABotDb.countData(search)
      total =
        counted.status === StatusEnum.ok ? counted.data.result : result.length
    }
    // Spec 347: Signal Bots carry the side that is not running, if any.
    const legProblems =
      kind === 'signal'
        ? await Promise.all(result.map((d) => this.signalLegProblem(d)))
        : []
    return {
      status: StatusEnum.ok,
      reason: null,
      data: result.map((d, i) => {
        const legProblem =
          legProblems[i] !== undefined ? { legProblem: legProblems[i] } : {}
        const longBot = d.bots.find(
          (b) => b.settings.strategy === StrategyEnum.long,
        )
        const shortBot = d.bots.find(
          (b) => b.settings.strategy === StrategyEnum.short,
        )
        if (!longBot || !shortBot) {
          return {
            ...convertHedgeComboBotToArray(d),
            ...legProblem,
          }
        }
        const long = {
          ...convertComboBotToArray(longBot),
          dealsInBot: longBot.deals,
        }
        const short = {
          ...convertComboBotToArray(shortBot),
          dealsInBot: shortBot.deals,
        }
        return {
          ...d,
          ...convertHedgeComboBotToArray(d),
          bots: [long, short],
          ...legProblem,
        }
      }),
      total,
    }
  }

  private async getDCABotList(
    userId: string,
    status?: BotStatusEnum[],
    paperContext?: boolean,
    all = false,
    dataGridInput: DataGridFilterInput = {},
  ) {
    let filter: {
      [x: string]: unknown
    } = {
      userId,
      paperContext: paperContext ? { $eq: true } : { $ne: true },
    }
    if (status) {
      filter.status = { $in: status }
    }
    if (!all) {
      filter['settings.type'] = {
        $nin: [DCATypeEnum.terminal],
      }
    }
    let limit: number | undefined
    let skip: number | undefined
    let sort: { [x: string]: number } | undefined
    if (Object.keys(dataGridInput).length) {
      const {
        filter: dataGridFilter,
        sort: dataGridSort,
        limit: dataGridLimit,
        skip: dataGridSkip,
      } = mapDataGridOptionsToMongoOptions(dataGridInput)
      filter = { ...dataGridFilter, ...filter }
      limit = dataGridLimit
      skip = dataGridSkip
      sort = dataGridSort
    }
    const effectiveLimit = limit ?? 500
    const search = {
      ...filter,
      isDeleted: { $ne: true },
      parentBotId: { $exists: false },
    }
    const options = { sort, limit: effectiveLimit, skip }
    const skipCount =
      Object.keys(dataGridInput).length === 0 &&
      !(typeof skip === 'number' && skip > 0)
    // Spec 330: the computed live-uPnL sort pages by ids, then reads them.
    const live = isLiveUnrealizedSort(dataGridInput)
      ? await pageByLiveUnrealized({
          userId,
          search,
          rows: this.dcaBotDb,
          deals: this.dcaDealsDb,
          combo: false,
          sort: dataGridInput.sortModel?.[0]?.sort,
          skip,
          limit: effectiveLimit,
        })
      : null
    if (live && !live.ok) {
      return { status: StatusEnum.notok, reason: live.reason, data: null }
    }
    const request = live
      ? await this.dcaBotDb.readData(
          { ...search, _id: { $in: live.ids } },
          undefined,
          { ...options, sort: undefined, skip: undefined, limit: live.ids.length },
          true,
          false,
        )
      : skipCount
        ? await this.dcaBotDb.readData(search, undefined, options, true, false)
        : await this.dcaBotDb.readData(search, undefined, options, true, true)
    if (request.status === StatusEnum.notok) {
      return request
    }
    const result = live
      ? inIdOrder(request.data.result, live.ids)
      : request.data.result
    let total: number
    if (live) {
      total = live.total
    } else if (!skipCount) {
      total = (request.data as unknown as { count: number }).count
    } else if (result.length < effectiveLimit) {
      total = result.length
    } else {
      const counted = await this.dcaBotDb.countData(search)
      total =
        counted.status === StatusEnum.ok ? counted.data.result : result.length
    }
    return {
      status: StatusEnum.ok,
      reason: null,
      data: result.map((d) => ({
        ...d,
        ...convertDCABotToArray(d),
        dealsInBot: d.deals,
        workingTimeTotal:
          d.workingShift && d.workingShift.length > 0
            ? d.workingShift.reduce((acc, v) => {
                if (v.end) {
                  acc += v.end - v.start
                } else if (!v.end) {
                  acc += new Date().getTime() - v.start
                }
                return acc
              }, 0)
            : 0,
      })),
      total,
    }
  }

  protected handleLog(msg: string) {
    logger.info(`${msg}`)
  }

  protected handleDebug(msg: string) {
    logger.debug(`${msg}`)
  }

  protected handleWarn(msg: string) {
    logger.debug(`${msg}`)
  }

  private handleError(msg: string) {
    logger.error(`${msg}`)
  }

  public async changeBotShare(
    {
      botId,
      share,
      type,
      userId,
    }: {
      type: BotType
      botId: string
      share: boolean
      userId: string
    },
    paperContext: boolean,
  ) {
    let shareId = ''
    if (share) {
      shareId = v4()
    }
    this.botEventDb.createData({
      userId: userId,
      botId: botId,
      botType: type,
      event: 'Change bot share',
      metadata: { share, shareId },
      paperContext,
    })
    const filter = { userId, _id: botId }
    if (type === BotType.dca) {
      if (share) {
        const get = await this.dcaBotDb.readData(filter)
        if (get.status === StatusEnum.notok) {
          return get
        }
        if (get.data.result.shareId) {
          return {
            status: StatusEnum.ok,
            data: {
              share,
              shareId: get.data.result.shareId,
            },
            reason: null,
          }
        }
      }
      const result = await this.dcaBotDb.updateData(
        filter,
        { $set: { share, shareId } },
        true,
      )
      if (result.status !== StatusEnum.ok) {
        return result
      }
      if (!result.data) {
        return this.entityNotFound('Bot')
      }
    }
    if (type === BotType.combo) {
      if (share) {
        const get = await this.comboBotDb.readData(filter)
        if (get.status === StatusEnum.notok) {
          return get
        }
        if (get.data.result.shareId) {
          return {
            status: StatusEnum.ok,
            data: {
              share,
              shareId: get.data.result.shareId,
            },
            reason: null,
          }
        }
      }
      const result = await this.comboBotDb.updateData(
        filter,
        { $set: { share, shareId } },
        true,
      )
      if (result.status !== StatusEnum.ok) {
        return result
      }
      if (!result.data) {
        return this.entityNotFound('Bot')
      }
    }
    if (type === BotType.grid) {
      if (share) {
        const get = await this.botDb.readData(filter)
        if (get.status === StatusEnum.notok) {
          return get
        }
        if (get.data.result.shareId) {
          return {
            status: StatusEnum.ok,
            data: {
              share,
              shareId: get.data.result.shareId,
            },
            reason: null,
          }
        }
      }
      const result = await this.botDb.updateData(
        filter,
        { $set: { share, shareId } },
        true,
      )
      if (result.status !== StatusEnum.ok) {
        return result
      }
      if (!result.data) {
        return this.entityNotFound('Bot')
      }
    }
    if (type === BotType.hedgeCombo) {
      if (share) {
        const get = await hedgeComboBotDb.readData(filter)
        if (get.status === StatusEnum.notok) {
          return get
        }
        if (get.data.result.shareId) {
          return {
            status: StatusEnum.ok,
            data: {
              share,
              shareId: get.data.result.shareId,
            },
            reason: null,
          }
        }
      }
      const result = await hedgeComboBotDb.updateData(
        filter,
        { $set: { share, shareId } },
        true,
      )
      if (result.status !== StatusEnum.ok) {
        return result
      }
      if (!result.data) {
        return this.entityNotFound('Bot')
      }
    }
    if (type === BotType.hedgeDca) {
      if (share) {
        const get = await hedgeDCABotDb.readData(filter)
        if (get.status === StatusEnum.notok) {
          return get
        }
        if (get.data.result.shareId) {
          return {
            status: StatusEnum.ok,
            data: {
              share,
              shareId: get.data.result.shareId,
            },
            reason: null,
          }
        }
      }
      const result = await hedgeDCABotDb.updateData(
        filter,
        { $set: { share, shareId } },
        true,
      )
      if (result.status !== StatusEnum.ok) {
        return result
      }
      if (!result.data) {
        return this.entityNotFound('Bot')
      }
    }
    return {
      status: StatusEnum.ok,
      data: {
        share,
        shareId,
      },
      reason: null,
    }
  }

  public async addDealFunds(
    botId: string,
    dealId: string,
    userId: string,
    paperContext: boolean,
    settings: AddFundsSettings,
    fromWebhook = false,
    actor?: ChangeTrailActor,
    /** Main-app spec 047: the deal is a Combo deal; resolved when omitted. */
    combo?: boolean,
  ) {
    // Spec 408 §12 beta gate.
    const trailRefusal = await trailingFundsRefusal(
      userId,
      paperContext,
      settings?.execution,
    )
    if (trailRefusal) {
      return {
        status: StatusEnum.notok as const,
        reason: trailRefusal,
        data: null,
      }
    }
    const isCombo = combo ?? (await this.fundsDealIsCombo(userId, dealId))
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<string>>(
        isCombo ? BotType.combo : BotType.dca,
        'addDealFunds',
        false,
        botId,
        dealId,
        userId,
        paperContext,
        settings,
        fromWebhook,
        actor,
        isCombo,
      )
    }
    if (isCombo) {
      return this.dispatchComboDealFunds(
        'addDealFunds',
        botId,
        dealId,
        userId,
        paperContext,
        settings,
        fromWebhook,
        actor,
      )
    }
    const bot = await this.getDCABotFromDb(
      userId,
      botId,
      undefined,
      paperContext,
    )
    if (bot.status === StatusEnum.notok) {
      return bot
    }
    if (!bot.data) {
      return this.entityNotFound('Bot')
    }
    const findLocal = this.dcaBots.find((d) => d.id === botId)
    if (!findLocal) {
      await this.createNewBot(
        botId,
        BotType.dca,
        userId,
        bot.data.exchange,
        bot.data.uuid,
        [botId, bot.data.exchange],
        (worker) => {
          worker.postMessage({
            do: 'method',
            botType: BotType.dca,
            botId,
            method: 'addDealFunds',
            args: [botId, dealId, settings, fromWebhook],
          })
        },
        paperContext,
        bot.data.settings.type ?? DCATypeEnum.regular,
      )
    } else {
      this.getWorkerById(findLocal.worker)?.postMessage({
        do: 'method',
        botType: BotType.dca,
        botId: findLocal.id,
        method: 'addDealFunds',
        args: [botId, dealId, settings, fromWebhook],
      })
    }

    this.recordChangeTrail({
      userId,
      botId,
      botType: BotType.dca,
      dealId,
      scope: 'deal',
      action: 'add_funds',
      actor: resolveChangeTrailActor(
        actor,
        fromWebhook ? { type: 'webhook' } : undefined,
      ),
      changes: [{ path: 'addFunds', before: null, after: settings }],
      paperContext,
    })

    return {
      status: StatusEnum.ok,
      reason: null,
      data: 'Add funds scheduled',
    }
  }

  /**
   * Fill a DCA deal's next DCA order now, at market. Feature request:
   * https://community.gainium.io/t/execute-next-dca-manually/5072
   *
   * Same dispatch shape as `addDealFunds`: the worker owns the deal, so this
   * only routes the request and answers "scheduled". Anything the engine
   * refuses (deal closed, no levels left, the ladder moved on) surfaces as a
   * bot message from `executeNextDcaLevel` itself.
   */
  public async executeNextDcaLevel(
    botId: string,
    dealId: string,
    userId: string,
    paperContext: boolean,
    opts?: { expectedLevel?: number; missedLevel?: number },
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<string>>(
        BotType.dca,
        'executeNextDcaLevel',
        false,
        botId,
        dealId,
        userId,
        paperContext,
        opts,
      )
    }
    const bot = await this.getDCABotFromDb(
      userId,
      botId,
      undefined,
      paperContext,
    )
    if (bot.status === StatusEnum.notok) {
      return bot
    }
    if (!bot.data) {
      return this.entityNotFound('Bot')
    }
    const findLocal = this.dcaBots.find((d) => d.id === botId)
    if (!findLocal) {
      await this.createNewBot(
        botId,
        BotType.dca,
        userId,
        bot.data.exchange,
        bot.data.uuid,
        [botId, bot.data.exchange],
        (worker) => {
          worker.postMessage({
            do: 'method',
            botType: BotType.dca,
            botId,
            method: 'executeNextDcaLevel',
            args: [botId, dealId, opts],
          })
        },
        paperContext,
        bot.data.settings.type ?? DCATypeEnum.regular,
      )
    } else {
      this.getWorkerById(findLocal.worker)?.postMessage({
        do: 'method',
        botType: BotType.dca,
        botId: findLocal.id,
        method: 'executeNextDcaLevel',
        args: [botId, dealId, opts],
      })
    }

    return {
      status: StatusEnum.ok,
      reason: null,
      data: 'Execute next DCA scheduled',
    }
  }

  /**
   * Main-app spec 047: does this add / reduce funds request target a Combo
   * deal (or, with no deal, a Combo bot)? DCA is looked up first, so a DCA
   * request routes exactly as it did before Combo was accepted.
   */
  private async fundsDealIsCombo(
    userId: string,
    dealId?: string,
    botId?: string,
  ): Promise<boolean> {
    if (dealId) {
      const dca = await this.dcaDealsDb.readData(
        { _id: dealId, userId },
        { _id: 1 },
      )
      if (dca.status === StatusEnum.ok && dca.data?.result) {
        return false
      }
      const combo = await this.comboDealsDb.readData(
        { _id: dealId, userId },
        { _id: 1 },
      )
      return combo.status === StatusEnum.ok && !!combo.data?.result
    }
    if (botId) {
      const dca = await this.dcaBotDb.readData(
        { _id: botId, userId },
        { _id: 1 },
      )
      if (dca.status === StatusEnum.ok && dca.data?.result) {
        return false
      }
      const combo = await this.comboBotDb.readData(
        { _id: botId, userId },
        { _id: 1 },
      )
      return combo.status === StatusEnum.ok && !!combo.data?.result
    }
    return false
  }

  /**
   * Main-app spec 047: route a Combo add / reduce funds to the worker that
   * owns the deal — the bot read from the deal, as `restartDeal` does, so a
   * hedge parent id sent by a client still reaches its child.
   */
  private async dispatchComboDealFunds(
    method: 'addDealFunds' | 'reduceDealFunds',
    botId: string,
    dealId: string,
    userId: string,
    paperContext: boolean,
    settings: AddFundsSettings,
    fromWebhook: boolean,
    actor?: ChangeTrailActor,
  ) {
    const deal = await this.comboDealsDb.readData(
      { _id: dealId, userId },
      { botId: 1 },
    )
    if (deal.status === StatusEnum.notok) {
      return deal
    }
    const ownerId = deal.data.result?.botId
    if (!ownerId) {
      return this.entityNotFound('Deal')
    }
    if (ownerId !== botId) {
      this.handleDebug(
        `${loggerPrefix} ${method} | deal ${dealId} belongs to ${ownerId}, requested via ${botId}`,
      )
    }
    const findLocal = this.comboBots.find(
      (d) => d.id === ownerId && d.userId === userId,
    )
    if (!findLocal) {
      return {
        status: StatusEnum.notok,
        reason: 'Bot is not running',
        data: null,
      }
    }
    this.getWorkerById(findLocal.worker)?.postMessage({
      do: 'method',
      botType: BotType.combo,
      botId: ownerId,
      method,
      args: [ownerId, dealId, settings, fromWebhook],
    })
    const add = method === 'addDealFunds'
    this.recordChangeTrail({
      userId,
      botId: ownerId,
      botType: BotType.combo,
      dealId,
      scope: 'deal',
      action: add ? 'add_funds' : 'reduce_funds',
      actor: resolveChangeTrailActor(
        actor,
        fromWebhook ? { type: 'webhook' } : undefined,
      ),
      changes: [
        {
          path: add ? 'addFunds' : 'reduceFunds',
          before: null,
          after: settings,
        },
      ],
      paperContext,
    })
    return {
      status: StatusEnum.ok,
      reason: null,
      data: add ? 'Add funds scheduled' : 'Reduce funds scheduled',
    }
  }

  /**
   * Restart one deal: cancel and re-place its orders without reloading the
   * whole bot. Feature request:
   * https://community.gainium.io/t/restart-option-for-individual-deals/5302
   *
   * Routing only, like `executeNextDcaLevel`; a refusal (deal not open)
   * surfaces as a bot message from the worker's `restartDeal`. Covers hedge
   * DCA / Combo deals too: `combo` picks the deal collection and the owning
   * child bot is read from the deal.
   */
  public async restartDeal(
    botId: string,
    dealId: string,
    userId: string,
    paperContext: boolean,
    combo = false,
  ) {
    const botType = combo ? BotType.combo : BotType.dca
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<string>>(
        botType,
        'restartDeal',
        false,
        botId,
        dealId,
        userId,
        paperContext,
        combo,
      )
    }
    // Route by the bot that OWNS the deal, not the id the client sent. A
    // hedge bot's deals belong to its long or short child, which runs as an
    // ordinary DCA / Combo bot; the dashboard may hand us the hedge parent.
    const deal = await (
      (combo ? this.comboDealsDb : this.dcaDealsDb) as typeof this.dcaDealsDb
    ).readData({ _id: dealId, userId }, { botId: 1 })
    if (deal.status === StatusEnum.notok) {
      return deal
    }
    const ownerId = deal.data.result?.botId
    if (!ownerId) {
      return this.entityNotFound('Deal')
    }
    if (ownerId !== botId) {
      this.handleDebug(
        `${loggerPrefix} restartDeal | deal ${dealId} belongs to ${ownerId}, requested via ${botId}`,
      )
    }
    botId = ownerId
    const findLocal = (combo ? this.comboBots : this.dcaBots).find(
      (d) => d.id === botId && d.userId === userId,
    )
    if (!findLocal) {
      return this.entityNotFound('Bot')
    }
    this.botEventDb.createData({
      userId,
      botId,
      botType,
      event: 'Restart deal',
      metadata: { dealId },
      paperContext,
      deal: dealId,
    })
    this.getWorkerById(findLocal.worker)?.postMessage({
      do: 'method',
      botType,
      botId,
      method: 'restartDeal',
      args: [botId, dealId],
    })
    return {
      status: StatusEnum.ok,
      reason: null,
      data: 'Deal restart scheduled',
    }
  }

  public async reduceDealFunds(
    botId: string,
    dealId: string,
    userId: string,
    paperContext: boolean,
    settings: AddFundsSettings,
    fromWebhook = false,
    actor?: ChangeTrailActor,
    /** Main-app spec 047: the deal is a Combo deal; resolved when omitted. */
    combo?: boolean,
  ) {
    // Spec 408 §12 beta gate.
    const trailRefusal = await trailingFundsRefusal(
      userId,
      paperContext,
      settings?.execution,
    )
    if (trailRefusal) {
      return {
        status: StatusEnum.notok as const,
        reason: trailRefusal,
        data: null,
      }
    }
    const isCombo = combo ?? (await this.fundsDealIsCombo(userId, dealId))
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<string>>(
        isCombo ? BotType.combo : BotType.dca,
        'reduceDealFunds',
        false,
        botId,
        dealId,
        userId,
        paperContext,
        settings,
        fromWebhook,
        actor,
        isCombo,
      )
    }
    if (isCombo) {
      return this.dispatchComboDealFunds(
        'reduceDealFunds',
        botId,
        dealId,
        userId,
        paperContext,
        settings,
        fromWebhook,
        actor,
      )
    }
    const bot = await this.getDCABotFromDb(
      userId,
      botId,
      undefined,
      paperContext,
    )
    if (bot.status === StatusEnum.notok) {
      return bot
    }
    if (!bot.data) {
      return this.entityNotFound('Bot')
    }
    const findLocal = this.dcaBots.find((d) => d.id === botId)
    if (!findLocal) {
      await this.createNewBot(
        botId,
        BotType.dca,
        userId,
        bot.data.exchange,
        bot.data.uuid,
        [botId, bot.data.exchange],
        (worker) => {
          worker.postMessage({
            do: 'method',
            botType: BotType.dca,
            botId,
            method: 'reduceDealFunds',
            args: [botId, dealId, settings, fromWebhook],
          })
        },
        paperContext,
        bot.data.settings.type ?? DCATypeEnum.regular,
      )
    } else {
      this.getWorkerById(findLocal.worker)?.postMessage({
        do: 'method',
        botType: BotType.dca,
        botId: findLocal.id,
        method: 'reduceDealFunds',
        args: [botId, dealId, settings, fromWebhook],
      })
    }

    this.recordChangeTrail({
      userId,
      botId,
      botType: BotType.dca,
      dealId,
      scope: 'deal',
      action: 'reduce_funds',
      actor: resolveChangeTrailActor(
        actor,
        fromWebhook ? { type: 'webhook' } : undefined,
      ),
      changes: [{ path: 'reduceFunds', before: null, after: settings }],
      paperContext,
    })

    return {
      status: StatusEnum.ok,
      reason: null,
      data: 'Reduce funds scheduled',
    }
  }

  public async cancelTerminalDealOrder(
    botId: string,
    dealId: string,
    orderId: string,
    userId: string,
    paperContext: boolean,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<string>>(
        BotType.dca,
        'cancelTerminalDealOrder',
        false,
        botId,
        dealId,
        orderId,
        userId,
        paperContext,
      )
    }
    const bot = await this.getDCABotFromDb(
      userId,
      botId,
      undefined,
      paperContext,
    )
    if (bot.status === StatusEnum.notok) {
      return bot
    }
    if (!bot.data) {
      return this.entityNotFound('Bot')
    }
    const findLocal = this.dcaBots.find((d) => d.id === botId)
    if (!findLocal) {
      await this.createNewBot(
        botId,
        BotType.dca,
        userId,
        bot.data.exchange,
        bot.data.uuid,
        [botId, bot.data.exchange],
        (worker) => {
          worker.postMessage({
            do: 'method',
            botType: BotType.dca,
            botId,
            method: 'cancelTerminalDealOrder',
            args: [botId, dealId, orderId],
          })
        },
        paperContext,
        bot.data.settings.type ?? DCATypeEnum.regular,
      )
    } else {
      this.getWorkerById(findLocal.worker)?.postMessage({
        do: 'method',
        botType: BotType.dca,
        botId: findLocal.id,
        method: 'cancelTerminalDealOrder',
        args: [botId, dealId, orderId],
      })
    }

    return {
      status: StatusEnum.ok,
      reason: null,
      data: 'Cancel order scheduled',
    }
  }

  public async cancelPendingAddFundsDealOrder(
    botId: string,
    dealId: string,
    orderId: string,
    userId: string,
    paperContext: boolean,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<string>>(
        BotType.dca,
        'cancelPendingAddFundsDealOrder',
        false,
        botId,
        dealId,
        orderId,
        userId,
        paperContext,
      )
    }
    const bot = await this.getDCABotFromDb(
      userId,
      botId,
      undefined,
      paperContext,
    )
    if (bot.status === StatusEnum.notok) {
      return bot
    }
    if (!bot.data) {
      return this.entityNotFound('Bot')
    }
    const findLocal = this.dcaBots.find((d) => d.id === botId)
    if (!findLocal) {
      await this.createNewBot(
        botId,
        BotType.dca,
        userId,
        bot.data.exchange,
        bot.data.uuid,
        [botId, bot.data.exchange],
        (worker) => {
          worker.postMessage({
            do: 'method',
            botType: BotType.dca,
            botId,
            method: 'cancelPendingAddFundsDealOrder',
            args: [botId, dealId, orderId],
          })
        },
        paperContext,
        bot.data.settings.type ?? DCATypeEnum.regular,
      )
    } else {
      this.getWorkerById(findLocal.worker)?.postMessage({
        do: 'method',
        botType: BotType.dca,
        botId,
        method: 'cancelPendingAddFundsDealOrder',
        args: [botId, dealId, orderId],
      })
    }

    return {
      status: StatusEnum.ok,
      reason: null,
      data: 'Cancel pending add funds request scheduled',
    }
  }

  /**
   * Buy a deal's resting base-order remainder at market, at the user's
   * request. Spec `111` §4.6. Same route to the worker as
   * `cancelPendingAddFundsDealOrder`; the bot is read under the caller's own
   * user id, so a deal of another account is never reached.
   */
  public async buyDealBaseRemainder(
    botId: string,
    dealId: string,
    userId: string,
    paperContext: boolean,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<BaseReturn<string>>(
        BotType.dca,
        'buyDealBaseRemainder',
        false,
        botId,
        dealId,
        userId,
        paperContext,
      )
    }
    const bot = await this.getDCABotFromDb(
      userId,
      botId,
      undefined,
      paperContext,
    )
    if (bot.status === StatusEnum.notok) {
      return bot
    }
    if (!bot.data) {
      return this.entityNotFound('Bot')
    }
    const findLocal = this.dcaBots.find((d) => d.id === botId)
    if (!findLocal) {
      await this.createNewBot(
        botId,
        BotType.dca,
        userId,
        bot.data.exchange,
        bot.data.uuid,
        [botId, bot.data.exchange],
        (worker) => {
          worker.postMessage({
            do: 'method',
            botType: BotType.dca,
            botId,
            method: 'buyBaseEntryRemainder',
            args: [botId, dealId],
          })
        },
        paperContext,
        bot.data.settings.type ?? DCATypeEnum.regular,
      )
    } else {
      this.getWorkerById(findLocal.worker)?.postMessage({
        do: 'method',
        botType: BotType.dca,
        botId,
        method: 'buyBaseEntryRemainder',
        args: [botId, dealId],
      })
    }

    return {
      status: StatusEnum.ok,
      reason: null,
      data: 'Buy remainder at market request scheduled',
    }
  }

  public async premanenetlyDeleteBots(skip = true) {
    const filter = {
      isDeleted: { $eq: true },
      deleteTime: { $lt: +new Date() },
    }
    let result = ``
    const grid = await this.botDb.readData(
      filter,
      undefined,
      undefined,
      true,
      true,
    )
    if (grid.status !== StatusEnum.ok) {
      return logger.error(grid.reason)
    }
    const trading = await this.dcaBotDb.readData(
      filter,
      undefined,
      undefined,
      true,
      true,
    )
    if (trading.status !== StatusEnum.ok) {
      return logger.error(trading.reason)
    }
    const combo = await this.comboBotDb.readData(
      filter,
      undefined,
      undefined,
      true,
      true,
    )
    if (combo.status !== StatusEnum.ok) {
      return logger.error(combo.reason)
    }
    // A soft-deleted bot whose deals still hold a position must not be purged:
    // the cascade below would erase the only record of that position. Drop
    // such bots from this run and log them; they are retried next run.
    const tradingOpen = await this.botsWithOpenDeals(
      BotType.dca,
      trading.data.result.map((r) => `${r._id}`),
    )
    if (tradingOpen.status !== StatusEnum.ok) {
      return logger.error(tradingOpen.reason)
    }
    const comboOpen = await this.botsWithOpenDeals(
      BotType.combo,
      combo.data.result.map((r) => `${r._id}`),
    )
    if (comboOpen.status !== StatusEnum.ok) {
      return logger.error(comboOpen.reason)
    }
    const held = [...tradingOpen.data.result, ...comboOpen.data.result]
    if (held.length) {
      logger.warn(
        `premanenetlyDeleteBots | skipped ${held.length} bot(s) with open deals: ${held.join(', ')}`,
      )
    }
    trading.data.result = trading.data.result.filter(
      (r) => !tradingOpen.data.result.has(`${r._id}`),
    )
    trading.data.count = trading.data.result.length
    combo.data.result = combo.data.result.filter(
      (r) => !comboOpen.data.result.has(`${r._id}`),
    )
    combo.data.count = combo.data.result.length
    const gridIds = grid.data.result.map((r) => r._id.toString())
    const tradingIds = trading.data.result.map((r) => r._id.toString())
    const comboIds = combo.data.result.map((r) => r._id.toString())
    const botIds = [...gridIds, ...tradingIds, ...comboIds]
    // Cold-archived bots have their orders/transactions in ClickHouse, not
    // Mongo, so the Mongo cascade below deletes nothing for them — GC the CH
    // rows too (design §1b). Batched: ONE DELETE WHERE botId IN(…), idempotent.
    const coldBotIds = [
      ...grid.data.result,
      ...trading.data.result,
      ...combo.data.result,
    ]
      .filter((r) => (r as { coldArchived?: boolean }).coldArchived)
      .map((r) => `${r._id}`)
    if (grid.data.count > 0 || trading.data.count > 0 || combo.data.count > 0) {
      if (isColdStoreEnabled() && coldBotIds.length) {
        const cold = await ColdClient.getInstance().coldDelete(coldBotIds)
        if (cold?.ok) {
          result = `${result}ColdStore: removed ${coldBotIds.length} bot(s), `
        } else {
          // Non-fatal: the Mongo bot doc is deleted below regardless; orphaned
          // CH rows linger harmlessly until a follow-up orphan sweep reconciles.
          logger.error(
            `[ColdStore] coldDelete failed for ${coldBotIds.length} bot(s); CH rows may linger`,
          )
        }
      }
      const orders = await this.orderDb.deleteManyData({
        botId: {
          $in: botIds,
        },
      })
      if (orders.status !== StatusEnum.ok) {
        return logger.error(orders.reason)
      }
      result = `${result}Orders: ${orders.reason}, `
      const botEvents = await this.botEventDb.deleteManyData({
        botId: {
          $in: botIds,
        },
      })
      if (botEvents.status !== StatusEnum.ok) {
        return logger.error(botEvents.reason)
      }
      result = `${result}Bot events: ${botEvents.reason}, `

      const botMessages = await this.botMessageDb.deleteManyData({
        botId: {
          $in: botIds,
        },
      })
      if (botMessages.status !== StatusEnum.ok) {
        return logger.error(botMessages.reason)
      }
      result = `${result}Bot messages: ${botMessages.reason}, `
      // Deal/transaction ledgers are keyed by the executing bot's `_id`. Unlike
      // orders/events/messages above, they were NEVER purged here — the only
      // other cleaner is the weekly `!skip` orphan-sweep below, which fails at
      // production scale (its unbatched `deleteMany({_id:{$in:[…]}})` exceeds
      // Mongo's 16 MB command limit once orphans reach the millions, so it
      // throws and returns before finishing). Result: `dcadeals`,
      // `transactions` and `combotransactions` accumulated ~52–64% orphans on
      // prod. Purge them per-bot here, bounded to the (few-thousand) botIds
      // being GC'd this run, so the $in stays tiny and this never leaks again.
      const dcaDeals = await this.dcaDealsDb.deleteManyData({
        botId: {
          $in: botIds,
        },
      })
      if (dcaDeals.status !== StatusEnum.ok) {
        return logger.error(dcaDeals.reason)
      }
      result = `${result}DCA deals: ${dcaDeals.reason}, `
      const transactions = await this.transactionDb.deleteManyData({
        botId: {
          $in: botIds,
        },
      })
      if (transactions.status !== StatusEnum.ok) {
        return logger.error(transactions.reason)
      }
      result = `${result}Transactions: ${transactions.reason}, `
      const comboTransactions = await this.comboTransactionDb.deleteManyData({
        botId: {
          $in: botIds,
        },
      })
      if (comboTransactions.status !== StatusEnum.ok) {
        return logger.error(comboTransactions.reason)
      }
      result = `${result}Combo transactions: ${comboTransactions.reason}, `
      if (trading.data.count > 0) {
        const tradingDelete = await this.dcaBotDb.deleteManyData({
          _id: { $in: tradingIds },
        })
        if (tradingDelete.status !== StatusEnum.ok) {
          return logger.error(tradingDelete.reason)
        }
        result = `${result}Trading: ${tradingDelete.reason}, `
      }
      if (combo.data.count > 0) {
        const comboDelete = await this.comboBotDb.deleteManyData({
          _id: { $in: comboIds },
        })
        if (comboDelete.status !== StatusEnum.ok) {
          return logger.error(comboDelete.reason)
        }
        result = `${result}Combo: ${comboDelete.reason}, `
      }
      if (grid.data.count > 0) {
        const gridDelete = await this.botDb.deleteManyData({
          _id: { $in: gridIds },
        })
        if (gridDelete.status !== StatusEnum.ok) {
          return logger.error(gridDelete.reason)
        }
        result = `${result}Grid: ${gridDelete.reason}, `
      }
    }
    if (!skip) {
      const comboDealWOutBots = await this.comboDealsDb.aggregate([
        botIdIsObjectId,
        {
          $lookup: {
            from: 'combobots',
            as: 'comboBot',
            let: {
              searchBotId: {
                $toObjectId: '$botId',
              },
            },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $eq: ['$_id', '$$searchBotId'],
                  },
                },
              },
              {
                $project: {
                  _id: 1,
                },
              },
            ],
          },
        },
        {
          $match: {
            comboBot: {
              //@ts-ignore
              $size: 0,
            },
          },
        },
      ])
      if (comboDealWOutBots.status === StatusEnum.notok) {
        return logger.error(comboDealWOutBots.reason)
      }
      const comboIds = (comboDealWOutBots.data.result as { _id: string }[]).map(
        (d) => d._id.toString(),
      )
      const comboDeleteResult = await this.comboDealsDb.deleteManyData({
        _id: { $in: comboIds },
      })
      if (comboDeleteResult.status === StatusEnum.notok) {
        return logger.error(comboDeleteResult.reason)
      } else {
        result = `${result}Deals without bot ${comboDeleteResult.reason}, `
      }
      const comboTransactionsWOutBots = await this.comboTransactionDb.aggregate(
        [
          botIdIsObjectId,
          {
            $lookup: {
              from: 'combobots',
              as: 'combobot',
              let: {
                searchBotId: {
                  $toObjectId: '$botId',
                },
              },
              pipeline: [
                {
                  $match: {
                    $expr: {
                      $eq: ['$_id', '$$searchBotId'],
                    },
                  },
                },
                {
                  $project: {
                    _id: 1,
                  },
                },
              ],
            },
          },
          {
            $match: {
              combobot: {
                //@ts-ignore
                $size: 0,
              },
            },
          },
        ],
      )
      if (comboTransactionsWOutBots.status === StatusEnum.notok) {
        return logger.error(comboTransactionsWOutBots.reason)
      }
      const comboTransactionsIds = (
        comboTransactionsWOutBots.data.result as { _id: string }[]
      ).map((d) => d._id.toString())
      const comboTransactionsDeleteResult =
        await this.comboTransactionDb.deleteManyData({
          _id: { $in: comboTransactionsIds },
        })
      if (comboTransactionsDeleteResult.status === StatusEnum.notok) {
        return logger.error(comboTransactionsDeleteResult.reason)
      } else {
        result = `${result}Combo transactions without bot ${comboTransactionsDeleteResult.reason}, `
      }
      const comboMinigridsWOutBots = await this.comboMinigridDb.aggregate([
        botIdIsObjectId,
        {
          $lookup: {
            from: 'combobots',
            as: 'combobot',
            let: {
              searchBotId: {
                $toObjectId: '$botId',
              },
            },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $eq: ['$_id', '$$searchBotId'],
                  },
                },
              },
              {
                $project: {
                  _id: 1,
                },
              },
            ],
          },
        },
        {
          $match: {
            combobot: {
              //@ts-ignore
              $size: 0,
            },
          },
        },
      ])
      if (comboMinigridsWOutBots.status === StatusEnum.notok) {
        return logger.error(comboMinigridsWOutBots.reason)
      }
      const comboMinigridIds = (
        comboMinigridsWOutBots.data.result as { _id: string }[]
      ).map((d) => d._id.toString())
      const comboMinigridDeleteResult =
        await this.comboMinigridDb.deleteManyData({
          _id: { $in: comboMinigridIds },
        })
      if (comboMinigridDeleteResult.status === StatusEnum.notok) {
        return logger.error(comboMinigridDeleteResult.reason)
      } else {
        result = `${result}Combo minigrids without bot ${comboMinigridDeleteResult.reason}, `
      }
      const comboProfitWOutBots = await this.comboProfitDb.aggregate([
        botIdIsObjectId,
        {
          $lookup: {
            from: 'combobots',
            as: 'combobot',
            let: {
              searchBotId: {
                $toObjectId: '$botId',
              },
            },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $eq: ['$_id', '$$searchBotId'],
                  },
                },
              },
              {
                $project: {
                  _id: 1,
                },
              },
            ],
          },
        },
        {
          $match: {
            combobot: {
              //@ts-ignore
              $size: 0,
            },
          },
        },
      ])
      if (comboProfitWOutBots.status === StatusEnum.notok) {
        return logger.error(comboProfitWOutBots.reason)
      }
      const comboProfitIds = (
        comboProfitWOutBots.data.result as { _id: string }[]
      ).map((d) => d._id.toString())
      const comboProfitDeleteResult = await this.comboProfitDb.deleteManyData({
        _id: { $in: comboProfitIds },
      })
      if (comboProfitDeleteResult.status === StatusEnum.notok) {
        return logger.error(comboProfitDeleteResult.reason)
      } else {
        result = `${result}Combo profit without bot ${comboProfitDeleteResult.reason}, `
      }
      const eventsWOutBots = await this.botEventDb.aggregate([
        botIdIsObjectId,
        {
          $lookup: {
            from: 'bots',
            as: 'bot',
            let: {
              searchBotId: {
                $toObjectId: '$botId',
              },
            },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $eq: ['$_id', '$$searchBotId'],
                  },
                },
              },
              {
                $project: {
                  _id: 1,
                },
              },
            ],
          },
        },
        {
          $lookup: {
            from: 'dcabots',
            as: 'dcabot',
            let: {
              searchBotId: {
                $toObjectId: '$botId',
              },
            },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $eq: ['$_id', '$$searchBotId'],
                  },
                },
              },
              {
                $project: {
                  _id: 1,
                },
              },
            ],
          },
        },
        {
          $lookup: {
            from: 'combobots',
            as: 'combobot',
            let: {
              searchBotId: {
                $toObjectId: '$botId',
              },
            },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $eq: ['$_id', '$$searchBotId'],
                  },
                },
              },
              {
                $project: {
                  _id: 1,
                },
              },
            ],
          },
        },
        {
          $match: {
            bot: {
              //@ts-ignore
              $size: 0,
            },
            dcabot: {
              //@ts-ignore
              $size: 0,
            },
            combobot: {
              //@ts-ignore
              $size: 0,
            },
          },
        },
      ])
      if (eventsWOutBots.status === StatusEnum.notok) {
        return logger.error(eventsWOutBots.reason)
      }
      const eventIds = (eventsWOutBots.data.result as { _id: string }[]).map(
        (d) => d._id.toString(),
      )
      const eventsDeleteResult = await this.botEventDb.deleteManyData({
        _id: { $in: eventIds },
      })
      if (eventsDeleteResult.status === StatusEnum.notok) {
        return logger.error(eventsDeleteResult.reason)
      } else {
        result = `${result}Events without bot ${eventsDeleteResult.reason}, `
      }
      const messagesWOutBots = await this.botMessageDb.aggregate([
        botIdIsObjectId,
        {
          $lookup: {
            from: 'bots',
            as: 'bot',
            let: {
              searchBotId: {
                $toObjectId: '$botId',
              },
            },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $eq: ['$_id', '$$searchBotId'],
                  },
                },
              },
              {
                $project: {
                  _id: 1,
                },
              },
            ],
          },
        },
        {
          $lookup: {
            from: 'dcabots',
            as: 'dcabot',
            let: {
              searchBotId: {
                $toObjectId: '$botId',
              },
            },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $eq: ['$_id', '$$searchBotId'],
                  },
                },
              },
              {
                $project: {
                  _id: 1,
                },
              },
            ],
          },
        },
        {
          $lookup: {
            from: 'combobots',
            as: 'combobot',
            let: {
              searchBotId: {
                $toObjectId: '$botId',
              },
            },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $eq: ['$_id', '$$searchBotId'],
                  },
                },
              },
              {
                $project: {
                  _id: 1,
                },
              },
            ],
          },
        },
        {
          $match: {
            bot: {
              //@ts-ignore
              $size: 0,
            },
            dcabot: {
              //@ts-ignore
              $size: 0,
            },
            combobot: {
              //@ts-ignore
              $size: 0,
            },
          },
        },
      ])
      if (messagesWOutBots.status === StatusEnum.notok) {
        return logger.error(messagesWOutBots.reason)
      }
      const messageIds = (
        messagesWOutBots.data.result as { _id: string }[]
      ).map((d) => d._id.toString())
      const messagesDeleteResult = await this.botMessageDb.deleteManyData({
        _id: { $in: messageIds },
      })
      if (messagesDeleteResult.status === StatusEnum.notok) {
        return logger.error(messagesDeleteResult.reason)
      } else {
        result = `${result}Messages without bot ${messagesDeleteResult.reason}, `
      }
      const dealWOutBots = await this.dcaDealsDb.aggregate([
        botIdIsObjectId,
        {
          $lookup: {
            from: 'dcabots',
            as: 'dcaBot',
            let: {
              searchBotId: {
                $toObjectId: '$botId',
              },
            },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $eq: ['$_id', '$$searchBotId'],
                  },
                },
              },
              {
                $project: {
                  _id: 1,
                },
              },
            ],
          },
        },
        {
          $match: {
            dcaBot: {
              //@ts-ignore
              $size: 0,
            },
          },
        },
      ])
      if (dealWOutBots.status === StatusEnum.notok) {
        return logger.error(dealWOutBots.reason)
      }

      const ids = (dealWOutBots.data.result as { _id: string }[]).map((d) =>
        d._id.toString(),
      )
      const deleteResult = await this.dcaDealsDb.deleteManyData({
        _id: { $in: ids },
      })
      if (deleteResult.status === StatusEnum.notok) {
        return logger.error(deleteResult.reason)
      } else {
        result = `${result}Deals without bot ${deleteResult.reason}, `
      }
      const ordersWOutBots = await this.orderDb.aggregate([
        botIdIsObjectId,
        {
          $lookup: {
            from: 'bots',
            as: 'bot',
            let: {
              searchBotId: {
                $toObjectId: '$botId',
              },
            },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $eq: ['$_id', '$$searchBotId'],
                  },
                },
              },
              {
                $project: {
                  _id: 1,
                },
              },
            ],
          },
        },
        {
          $lookup: {
            from: 'dcabots',
            as: 'dcabot',
            let: {
              searchBotId: {
                $toObjectId: '$botId',
              },
            },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $eq: ['$_id', '$$searchBotId'],
                  },
                },
              },
              {
                $project: {
                  _id: 1,
                },
              },
            ],
          },
        },
        {
          $lookup: {
            from: 'combobots',
            as: 'combobot',
            let: {
              searchBotId: {
                $toObjectId: '$botId',
              },
            },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $eq: ['$_id', '$$searchBotId'],
                  },
                },
              },
              {
                $project: {
                  _id: 1,
                },
              },
            ],
          },
        },
        {
          $match: {
            bot: {
              //@ts-ignore
              $size: 0,
            },
            dcabot: {
              //@ts-ignore
              $size: 0,
            },
            combobot: {
              //@ts-ignore
              $size: 0,
            },
          },
        },
      ])
      if (ordersWOutBots.status === StatusEnum.notok) {
        return logger.error(ordersWOutBots.reason)
      }
      const ordersIds = (ordersWOutBots.data.result as { _id: string }[]).map(
        (d) => d._id.toString(),
      )
      const ordersDeleteResult = await this.orderDb.deleteManyData({
        _id: { $in: ordersIds },
      })
      if (ordersDeleteResult.status === StatusEnum.notok) {
        return logger.error(ordersDeleteResult.reason)
      } else {
        result = `${result}Orders without bot ${ordersDeleteResult.reason}, `
      }
      const transactionsWOutBots = await this.transactionDb.aggregate([
        botIdIsObjectId,
        {
          $lookup: {
            from: 'bots',
            as: 'bot',
            let: {
              searchBotId: {
                $toObjectId: '$botId',
              },
            },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $eq: ['$_id', '$$searchBotId'],
                  },
                },
              },
              {
                $project: {
                  _id: 1,
                },
              },
            ],
          },
        },
        {
          $match: {
            bot: {
              //@ts-ignore
              $size: 0,
            },
          },
        },
      ])
      if (transactionsWOutBots.status === StatusEnum.notok) {
        return logger.error(transactionsWOutBots.reason)
      }
      const transactionsIds = (
        transactionsWOutBots.data.result as { _id: string }[]
      ).map((d) => d._id.toString())
      const transactionsDeleteResult = await this.transactionDb.deleteManyData({
        _id: { $in: transactionsIds },
      })
      if (transactionsDeleteResult.status === StatusEnum.notok) {
        return logger.error(transactionsDeleteResult.reason)
      } else {
        result = `${result}Transactions without bot ${transactionsDeleteResult.reason}, `
      }
    }

    return logger.info(result)
  }

  public async compareBalances(userId: string, _botId: string, dealId: string) {
    if (!this.useBots) {
      return await this.callExternalBotService<
        BaseReturn<CompareBalancesResponse>
      >(BotType.combo, 'compareBalances', false, userId, _botId, dealId)
    }
    const findDeal = await this.comboDealsDb.readData({
      _id: dealId,
      status: { $nin: [DCADealStatusEnum.closed, DCADealStatusEnum.canceled] },
      userId,
    })
    if (findDeal.status === StatusEnum.notok) {
      return findDeal
    }
    if (!findDeal.data.result) {
      return this.entityNotFound('Deal')
    }
    const botId = findDeal.data.result.botId
    const findLocal = this.comboBots.find(
      (d) => d.id === botId && d.userId === userId,
    )
    if (!findLocal) {
      return this.entityNotFound('Bot')
    }
    const worker = this.getWorkerById(findLocal.worker)
    const result = await new Promise<CompareBalancesResponse | null>(
      (resolve, reject) => {
        const responseId = v4()
        let timer: NodeJS.Timeout | null = null
        const cb = (msg: any) => {
          if ('responseId' in msg && msg.responseId === responseId) {
            worker?.removeListener('message', cb)
            resolve(msg.response as CompareBalancesResponse)
            if (timer) {
              clearTimeout(timer)
            }
          }
        }
        timer = setTimeout(
          () => {
            this.handleDebug(`Timeout for compareBalances ${dealId}`)
            worker?.removeListener('message', cb)
            reject(null)
          },
          2 * 60 * 1000,
        )
        worker?.on('message', cb)
        worker?.postMessage({
          do: 'method',
          botType: BotType.combo,
          botId,
          method: 'compareBalances',
          args: [dealId],
          responseId,
        })
      },
    )
    if (result) {
      return {
        status: StatusEnum.ok,
        reason: null,
        data: result,
      }
    }
    return {
      status: StatusEnum.notok,
      data: null,
      reason: 'Unexpected error. Please try again later',
    }
  }

  public async manageBalanceDiff(
    userId: string,
    _botId: string,
    dealId: string,
    qty: number,
    side: OrderSideEnum,
  ) {
    if (!this.useBots) {
      return await this.callExternalBotService<
        BaseReturn<CompareBalancesResponse>
      >(
        BotType.combo,
        'manageBalanceDiff',
        false,
        userId,
        _botId,
        dealId,
        qty,
        side,
      )
    }
    const findDeal = await this.comboDealsDb.readData({
      _id: dealId,
      status: { $nin: [DCADealStatusEnum.closed, DCADealStatusEnum.canceled] },
      userId,
    })
    if (findDeal.status === StatusEnum.notok) {
      return findDeal
    }
    if (!findDeal.data.result) {
      return this.entityNotFound('Deal')
    }
    const botId = findDeal.data.result.botId
    const findLocal = this.comboBots.find(
      (d) => d.id === botId && d.userId === userId,
    )
    if (!findLocal) {
      return this.entityNotFound('Bot')
    }
    const worker = this.getWorkerById(findLocal.worker)
    worker?.postMessage({
      do: 'method',
      botType: BotType.combo,
      botId,
      method: 'manageBalanceDiff',
      args: [dealId, qty, side],
    })
    return {
      status: StatusEnum.ok,
      data: null,
      reason: 'Rebalancing order scheduled',
    }
  }
  async checkNotEnoughBalanceError() {
    const prefix = `Checking not enough balance error bots`
    this.handleDebug(`${prefix} start`)
    const filter = {
      'notEnoughBalance.thresholdPassed': true,
      'notEnoughBalance.thresholdPassedTime': {
        $lt: +new Date() - 7 * 24 * 60 * 60 * 1000,
      },
      status: {
        $in: [
          BotStatusEnum.error,
          BotStatusEnum.monitoring,
          BotStatusEnum.range,
          BotStatusEnum.open,
        ],
      },
    }
    const fields = {
      _id: 1,
      parentBotId: 1,
    } as ProjectionFields<MainBot>
    const dcaBots = await this.dcaBotDb.readData(filter, fields, {}, true)
    const comboBots = await this.comboBotDb.readData(filter, fields, {}, true)
    const gridBots = await this.botDb.readData(filter, fields, {}, true)
    const singleBots: Map<string, { type: BotType; id: string }> = new Map()
    for (const bot of dcaBots.data?.result ?? []) {
      singleBots.set(
        bot.parentBotId ?? `${bot._id}`,
        bot.parentBotId
          ? { type: BotType.hedgeDca, id: bot.parentBotId }
          : { type: BotType.dca, id: `${bot._id}` },
      )
    }
    for (const bot of comboBots.data?.result ?? []) {
      singleBots.set(
        bot.parentBotId ?? `${bot._id}`,
        bot.parentBotId
          ? { type: BotType.hedgeCombo, id: bot.parentBotId }
          : { type: BotType.combo, id: `${bot._id}` },
      )
    }
    for (const bot of gridBots.data?.result ?? []) {
      singleBots.set(`${bot._id}`, {
        type: BotType.grid,
        id: `${bot._id}`,
      })
    }
    this.handleDebug(
      `${prefix} Found ${
        singleBots.size
      } bots with not enough balance error ${JSON.stringify([
        ...singleBots.values(),
      ])}`,
    )
    /** TODO: stop logic here */
    this.handleDebug(`${prefix} end`)
  }

  @IdMute(mutex, () => 'closeOldStartDeals')
  async closeOldStartDeals() {
    const prefix = `Closing old start deals | `
    this.handleLog(`${prefix} start`)
    const startDcaDeals = await this.dcaDealsDb.readData(
      oldStartDcaDealsFilter(+new Date()),
      {},
      {},
      true,
    )
    if (startDcaDeals.status === StatusEnum.notok) {
      this.handleError(
        `${prefix} error in reading deals: ${startDcaDeals.reason}`,
      )
    } else {
      this.handleLog(
        `${prefix} found ${startDcaDeals.data?.result.length} DCA deals to close`,
      )
      for (let i = 0; i < startDcaDeals.data?.result.length; i++) {
        const deal = startDcaDeals.data?.result[i]
        this.handleLog(
          `${prefix} closing DCA deal ${deal._id} ${i + 1}/${startDcaDeals.data?.result.length}`,
        )
        await this.closeDCADeal(
          deal.userId,
          deal.botId,
          `${deal._id}`,
          CloseDCATypeEnum.cancel,
          undefined,
          deal.paperContext,
          DCACloseTriggerEnum.auto,
          { type: 'system' },
        )
      }
    }
    const startComboDeals = await this.comboDealsDb.readData(
      {
        status: DCADealStatusEnum.start,
        createTime: {
          $lt: +new Date() - 24 * 60 * 60 * 1000,
        },
      },
      {},
      {},
      true,
    )
    if (startComboDeals.status === StatusEnum.notok) {
      this.handleError(
        `${prefix} error in reading combo deals: ${startComboDeals.reason}`,
      )
    } else {
      this.handleLog(
        `${prefix} found ${startComboDeals.data?.result.length} Combo deals to close`,
      )
      for (let i = 0; i < startComboDeals.data?.result.length; i++) {
        const deal = startComboDeals.data?.result[i]
        this.handleLog(
          `${prefix} closing Combo deal ${deal._id} ${i + 1}/${startDcaDeals.data?.result.length}`,
        )
        await this.closeComboDeal(
          deal.userId,
          deal.botId,
          `${deal._id}`,
          CloseDCATypeEnum.cancel,
          undefined,
          deal.paperContext,
          DCACloseTriggerEnum.auto,
          { type: 'system' },
        )
      }
    }
  }
}

export default Bot
