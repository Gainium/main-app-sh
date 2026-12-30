import { Schema } from 'mongoose'
import { randomBytes } from 'crypto'
import { encrypt } from '../utils/crypto'
import type {
  BalancesSchema,
  BotEventSchema,
  ChangeTrailSchema,
  ReconcileSweepSchema,
  OverCloseGuardSchema,
  FundingLotSchema,
  QuantRulesEventSchema,
  BotMessageSchema,
  BotSchema,
  DCABacktestingResult,
  DCABotSchema,
  DCADealsSchema,
  FeesSchema,
  GRIDBacktestingResult,
  OrderSchema,
  PairsSchema,
  RateSchema,
  SnapshotSchema,
  TransactionSchema,
  UserSchema,
  UserPeriod,
  FavoritePairsSchema,
  ComboBotSchema,
  ComboBotSettings,
  ComboDealsSchema,
  ComboProfitSchema,
  ComboBacktestingResult,
  ComboMinigridSchema,
  ComboTransactionSchema,
  BacktestingSettings,
  SymbolStats,
  FavoriteIndicatorsSchema,
  PeriodicStats,
  DealStats,
  RandomEdge,
  StoreFilesSchema,
  BacktestRequestSchema,
  BotStats,
  UsdAssetNumber,
  BotSymbolsStats,
  BotProfitChartSchema,
  BotStatsSeries,
  UserProfitByHour,
  FxRateDaySchema,
  MigrationSchema,
  HedgeBotSchema,
  SignalLogSchema,
  GlobalVariablesSchema,
  CoinListSchema,
  UserDashboardSchema,
  BrokerCodesSchema,
  HedgeComboBacktestingResult,
  HedgeDCABacktestingResult,
  SnapshotPerExchangeSchema,
  StreamWatchdogConfigSchema,
} from '../../types'
import {
  APIPermission,
  BBCrossingEnum,
  BotProgressCodeEnum,
  BotStatusEnum,
  BotType,
  DCADealStatusEnum,
  DCATypeEnum,
  ExchangeEnum,
  ExchangeIntervals,
  IndicatorEnum,
  ECDTriggerEnum,
  rsiValueEnum,
  rsiValue2Enum,
  IndicatorStartConditionEnum,
  MAEnum,
  MessageTypeEnum,
  OrderSizeTypeEnum,
  OrderTypeEnum,
  SRCrossingEnum,
  StartConditionEnum,
  StrategyEnum,
  TradingviewAnalysisConditionEnum,
  TradingviewAnalysisSignalEnum,
  TypeOrderEnum,
  BaseFundingEnum,
  CooldownUnits,
  BuyTypeEnum,
  TrailingModeEnum,
  BotStartTypeEnum,
  CloseDCATypeEnum,
  IndicatorAction,
  CloseConditionEnum,
  TerminalDealTypeEnum,
  IndicatorSection,
  BotMarginTypeEnum,
  PositionSide,
  FuturesStrategyEnum,
  ComboMinigridStatusEnum,
  VolumeValueEnum,
  StochRangeEnum,
  DCAConditionEnum,
  BacktestRequestStatus,
  ComboTpBase,
  CoinbaseKeysType,
  CooldownOptionsEnum,
  CooldownStopTriggerEnum,
  PairPrioritizationEnum,
  ppValueEnum,
  ppValueTypeEnum,
  ScaleDcaTypeEnum,
  BaseSlOnEnum,
  RangeType,
  IndicatorsLogicEnum,
  OKXSource,
  GlobalVariablesTypeEnum,
  DCValueEnum,
  ActionsEnum,
  DCACloseTriggerEnum,
  BybitHost,
  OBFVGValueEnum,
  OBFVGRefEnum,
  SessionRuleEnum,
  SessionLevelEnum,
  LWValueEnum,
  RRSlTypeEnum,
  LWConditionEnum,
  OTELegEnum,
  ADXModeEnum,
  KDJLineEnum,
  KDJCompareToEnum,
  VWAPAnchorEnum,
  VWAPLineEnum,
  CandleSourceEnum,
  CandleColorEnum,
  CandleTriggerEnum,
  OBSideEnum,
  OBLevelEnum,
  SqzSignalEnum,
  SqzMomentumEnum,
  SessionLevelsActiveEnum,
  PCCompareEnum,
  StreamWatchdogConfigTypeEnum,
  StreamWatchdogConfigStatusEnum,
} from '../../types'
import { collections } from './config'

const OrderStatusEnum = [
  'NEW',
  'PARTIALLY_FILLED',
  'FILLED',
  'CANCELED',
  'PENDING_CANCEL',
  'REJECTED',
  'EXPIRED',
]

const ThemeMode = ['dark', 'light']

const TypeEnum = ['LIMIT', 'MARKET']

const SideEnum = ['SELL', 'BUY']

const BotPrioritizeEnum = ['level', 'gridStep']

const BotCurrencyEnum = ['quote', 'base']

const GridTypeEnum = ['geometric', 'arithmetic']

const TpSlConditionEnum = ['valueChanged', 'priceReached']

const TpSlActionEnum = ['stop', 'stopAndSell']

const InitialPriceFromEnum = [
  'start',
  'swap',
  'user',
  'dealStart',
  'dealRegular',
]

const RequiredString = {
  type: String,
  required: true,
}

const RequiredNumber = {
  type: Number,
  required: true,
}

const RequiredBoolean = {
  type: Boolean,
  required: true,
}

const RequiredDate = {
  type: Date,
  required: true,
}

const CreatedUpdated = {
  created: {
    type: Date,
    default: Date.now,
  },
  updated: { type: Date, default: Date.now },
}

/** `OrderExecution` (core/types.ts) — how an order is executed. */
const orderExecutionSchema = new Schema(
  {
    mode: { type: String, enum: ['market', 'limit', 'chase', 'split'] },
    repriceSec: Number,
    maxChasePerc: Number,
    timeoutSec: Number,
    slices: Number,
    pace: { type: String, enum: ['iceberg', 'twap'] },
    sliceIntervalSec: Number,
    sliceMode: { type: String, enum: ['market', 'chase', 'limit'] },
    floorPerc: Number,
    onFloor: { type: String, enum: ['pause', 'market'] },
    // Spec 408: trailing (base order, DCA orders; add / reduce funds carry
    // theirs in the request). Take profit / stop loss never store these.
    trail: Boolean,
    trailPerc: Number,
    trailExpireMin: Number,
    trailOnExpire: { type: String, enum: ['cancel', 'market'] },
  },
  { _id: false },
)

/** Spec 408 §4.1 `TrailEntry` — a base order trailing before its deal starts. */
const trailEntrySchema = new Schema(
  {
    symbol: String,
    startedAt: Number,
    startPrice: Number,
    best: Number,
    trigger: Number,
    // ms; 0 = no limit
    expiresAt: Number,
    // Engine-only: the held start, so the fire re-runs the same start (a
    // manual start keeps skipping price filters, a webhook keeps its overrides).
    startTrigger: String,
    skip: Boolean,
    dynamic: Boolean,
    signalOverrides: { type: Schema.Types.Mixed, default: undefined },
  },
  { _id: false },
)

/**
 * Spec 408 §6.3 `ComboTrail` — a combo trailing take profit, in net profit %
 * (not a price, so it is kept apart from `trailingLevel` / `bestPrice`).
 */
const comboTrailSchema = new Schema(
  {
    peak: Number,
    fireAt: Number,
    armedAt: Number,
    firePrice: Number,
  },
  { _id: false },
)

/** Spec 408 §4.2 `DcaTrail` — DCA levels reached, waiting for price to turn. */
const dcaTrailSchema = new Schema(
  {
    startedAt: Number,
    best: Number,
    trigger: Number,
    // DCA level indexes waiting, ascending
    levels: [Number],
  },
  { _id: false },
)

/** Spec 408 §4.2 `DcaChase` — trailing DCA levels being sent as chasing limits. */
const dcaChaseLevelSchema = new Schema(
  {
    level: Number,
    qty: Number,
    remaining: Number,
    // copy of the level's ladder row
    grid: { type: Schema.Types.Mixed },
    orderId: String,
  },
  { _id: false },
)
const dcaChaseSchema = new Schema(
  {
    firePrice: Number,
    startedAt: Number,
    repriceSec: Number,
    timeoutSec: Number,
    maxChasePerc: Number,
    levels: [dcaChaseLevelSchema],
  },
  { _id: false },
)

/** Spec 408 §5 `FundsTriggerTrail` — trail state of an add / reduce funds. */
const fundsTriggerTrailSchema = new Schema(
  {
    perc: Number,
    // 0 = no limit
    expireMin: Number,
    onExpire: { type: String, enum: ['cancel', 'market'] },
    // 0 until the trigger price (if any) is reached
    startedAt: Number,
    best: Number,
    trigger: Number,
  },
  { _id: false },
)

const favoritePairsSchema: Schema<FavoritePairsSchema> = new Schema({
  userId: RequiredString,
  provider: { ...RequiredString, enum: ExchangeEnum },
  pairs: [String],
  ...CreatedUpdated,
})

const favoriteIndicatorsSchema: Schema<FavoriteIndicatorsSchema> = new Schema({
  userId: RequiredString,
  indicators: [{ type: String, enum: IndicatorEnum }],
  presets: [
    {
      _id: false,
      indicator: { type: String, enum: IndicatorEnum },
      params: String,
    },
  ],
  ...CreatedUpdated,
})

export const userAPIKeys: Schema<UserSchema['apiKeys']> = new Schema({
  secret: RequiredString,
  created: RequiredDate,
  expired: RequiredDate,
  permission: { ...RequiredString, enum: APIPermission },
  name: String,
  paperContext: Boolean,
  botId: String,
  oauthClientId: String,
})

const botEventSchema: Schema<BotEventSchema> = new Schema({
  botId: RequiredString,
  botType: { ...RequiredString, enum: BotType },
  userId: RequiredString,
  event: RequiredString,
  description: String,
  metadata: Schema.Types.Mixed,
  paperContext: Boolean,
  type: { type: String, enum: MessageTypeEnum },
  deal: String,
  symbol: String,
  ...CreatedUpdated,
})

// Change trail: every bot/deal settings change with its actor and
// before/after values. Append-only; rows expire after 365 days (see
// registerIndexes). The collection name is pinned so readers outside this
// codebase do not depend on mongoose's pluralisation.
const changeTrailSchema: Schema<ChangeTrailSchema> = new Schema(
  {
    userId: RequiredString,
    botId: RequiredString,
    botType: { ...RequiredString, enum: BotType },
    dealId: String,
    scope: { ...RequiredString, enum: ['bot', 'deal'] },
    action: RequiredString,
    // A sub-schema, not an inline object: a nested key literally named
    // `type` would otherwise be read as the SchemaType of `actor` itself.
    actor: new Schema(
      {
        type: { type: String, required: true },
        runId: String,
        messageId: String,
        decisionId: String,
      },
      { _id: false },
    ),
    changes: [
      {
        _id: false,
        path: RequiredString,
        before: Schema.Types.Mixed,
        after: Schema.Types.Mixed,
      },
    ],
    reason: String,
    paperContext: Boolean,
    ...CreatedUpdated,
  },
  { collection: 'changeTrail' },
)

// Append-only record of reconciliation-sweep catches (a fill the user stream
// dropped that the periodic sweep recovered). Powers the admin user-stream
// health page; rows expire via TTL (see registerIndexes).
const reconcileSweepSchema: Schema<ReconcileSweepSchema> = new Schema(
  {
    botId: RequiredString,
    botType: { ...RequiredString, enum: BotType },
    userId: RequiredString,
    exchange: RequiredString,
    exchangeUUID: RequiredString,
    paperContext: Boolean,
    pair: String,
    missedFills: RequiredNumber,
    ...CreatedUpdated,
  },
  // Pin the collection explicitly. Mongoose otherwise lowercases the model
  // name (e.g. `dcaBots` → `dcabots`); the admin-app reader + backfill must
  // match this exact name or they silently read an empty collection.
  { collection: 'reconcilesweepcatches' },
)

// Append-only record of every closing order the DCA over-close bound cut or
// refused (spec 384 §6). Read by the invariant sentinel; rows expire via TTL.
const overCloseGuardSchema: Schema<OverCloseGuardSchema> = new Schema(
  {
    action: { ...RequiredString, enum: ['trim', 'refuse'] },
    userId: RequiredString,
    botId: RequiredString,
    botType: { ...RequiredString, enum: BotType },
    dealId: RequiredString,
    exchange: RequiredString,
    exchangeUUID: String,
    paperContext: Boolean,
    symbol: RequiredString,
    clientOrderId: RequiredString,
    side: RequiredString,
    typeOrder: String,
    unit: { ...RequiredString, enum: ['base', 'quote'] },
    requestedQty: RequiredNumber,
    allowedQty: RequiredNumber,
    size: RequiredNumber,
    position: RequiredNumber,
    closed: RequiredNumber,
    cap: RequiredNumber,
    entryOrderIds: [String],
    closeOrderIds: [String],
    ...CreatedUpdated,
  },
  { collection: 'overcloseguards' },
)

// Funding trades the bot placed itself (main-app spec 044 §3.2) — the cost
// basis of base it bought. Not TTL'd: a lot is a deal's accounting record.
const fundingLotSchema: Schema<FundingLotSchema> = new Schema(
  {
    userId: RequiredString,
    exchange: { ...RequiredString, enum: ExchangeEnum },
    exchangeUUID: RequiredString,
    botId: RequiredString,
    botType: { ...RequiredString, enum: BotType },
    dealId: String,
    symbol: RequiredString,
    asset: RequiredString,
    side: { ...RequiredString, enum: SideEnum },
    qty: RequiredNumber,
    price: RequiredNumber,
    fee: Number,
    feeAsset: String,
    orderId: RequiredString,
    clientOrderId: RequiredString,
    remaining: RequiredNumber,
    consumed: [
      {
        _id: false,
        orderId: RequiredString,
        qty: RequiredNumber,
        price: RequiredNumber,
        time: RequiredNumber,
      },
    ],
    paperContext: Boolean,
    ...CreatedUpdated,
  },
  // Pinned: mongoose would lowercase the model name anyway, but say it.
  { collection: 'fundinglots' },
)

// Binance Futures Quantitative Rules (-4400) cooldown events. Written by the
// bot engine's QuantRulesGuard on each NEW cooldown / escalation; read by the
// getQuantRulesStatus GraphQL query, admin-app, and the dashboard. Rows expire
// via TTL (see registerIndexes).
const quantRulesEventSchema: Schema<QuantRulesEventSchema> = new Schema(
  {
    userId: RequiredString,
    exchangeUUID: RequiredString,
    exchange: String,
    // Absent for account-scope (level 3) events.
    symbol: String,
    scope: { ...RequiredString, enum: ['symbol', 'account'] },
    level: RequiredNumber,
    until: RequiredDate,
    violationCount24h: Number,
    botId: String,
    botType: String,
    dealId: String,
    reason: String,
    ...CreatedUpdated,
  },
  // Pin the collection explicitly. Mongoose otherwise lowercases the model
  // name; the admin-app reader + dashboard GraphQL projection must match this
  // exact literal or they silently read an empty collection.
  { collection: 'quantrulesevents' },
)

const userSchema: Schema<UserSchema> = new Schema({
  bigAccount: Boolean,
  // Large account mode (main-app spec 019). V1 keeps reading `bigAccount`.
  largeAccountOverride: {
    type: String,
    enum: ['auto', 'on', 'off'],
    default: 'auto',
  },
  largeAccountOverrideBy: { type: String, enum: ['user', 'admin', null] },
  largeAccountOverrideAt: Date,
  largeAccountStats: {
    live: {
      activeBots: Number,
      openDeals: Number,
      terminalBots: Number,
      autoActive: Boolean,
      computedAt: Date,
    },
    paper: {
      activeBots: Number,
      openDeals: Number,
      terminalBots: Number,
      autoActive: Boolean,
      computedAt: Date,
    },
  },
  username: {
    ...RequiredString,
    unique: true,
    dropDubs: true,
  },
  picture: String,
  name: {
    type: String,
  },
  lastName: {
    type: String,
  },
  password: RequiredString,
  tokens: [
    {
      // Not required: a row may hold only `tokenHash` (sessionTokenHash.ts).
      token: String,
      tokenHash: String,
      createdAt: {
        type: Date,
        default: Date.now,
      },
      expiredAt: {
        type: Date,
        default: null,
      },
      source: String,
      // Device context captured at login, for the user's session list.
      ip: String,
      userAgent: String,
      // Session version of a row kept by a "sign out the others" write.
      tv: Number,
    },
  ],
  // Per-user session version. No default on purpose: absent reads as 0.
  tokenVersion: Number,
  exchanges: [
    {
      provider: { ...RequiredString, enum: ExchangeEnum },
      name: String,
      key: RequiredString,
      secret: RequiredString,
      passphrase: String,
      uuid: RequiredString,
      hedge: Boolean,
      zeroFee: Boolean,
      subaccount: Boolean,
      notAllowedToDelete: Boolean,
      linkedTo: String,
      status: Boolean,
      lastUpdated: Number,
      keysType: { type: String, enum: CoinbaseKeysType },
      okxSource: { type: String, enum: OKXSource },
      uid: Schema.Types.Mixed,
      affiliate: Boolean,
      waitingForConfirmation: Boolean,
      bybitHost: { type: String, enum: BybitHost },
      // Last observed API-key permissions — above all, whether the key can
      // withdraw (Gainium only ever needs read + trade). Written at add time
      // and refreshed by the periodic re-check. Without this declaration
      // Mongoose would silently drop the field on every write. Absent = never
      // checked, which is NOT the same as "safe".
      keyPermissions: {
        withdraw: String,
        transfer: String,
        ipRestricted: String,
        ips: [String],
        detail: String,
        checkedAt: Number,
      },
      // Credential flagged for replacement, plus the bookkeeping for the
      // in-app "please replace this key" notice. Declared here for the same
      // reason keyPermissions is — core writes user docs too, and an undeclared
      // field is silently dropped on every one of those writes. Set only by an
      // out-of-band backfill; no self-hosted install has one.
      rotationFlag: {
        flaggedAt: Number,
        clearedAt: Number,
        noticesSent: Number,
        lastNoticeAt: Number,
      },
    },
  ],
  timezone: RequiredString,
  weekStart: String,
  theme: {
    type: String,
    enum: ThemeMode,
  },
  // Dashboard reporting fiat (USD when unset); see REPORTING_FIATS.
  reportingCurrency: String,
  ...CreatedUpdated,
  paperContext: Boolean,
  apiKeys: [userAPIKeys],
  shouldOnBoard: Boolean,
  shouldOnBoardExchange: Boolean,
  onboardingSteps: {
    signup: Boolean,
    liveExchange: Boolean,
    deployLiveBot: Boolean,
    earnProfit: Boolean,
  },
  displayName: String,
  ips: [
    {
      ip: String,
      userAgent: String,
      location: { country: String, city: String },
      ...CreatedUpdated,
    },
  ],
  videos: [{ id: String, watch80: Boolean, closed: Boolean }],
  licenseKey: String,
})
// Session lookup by token hash (utils/sessionTokenHash.ts). Sparse: a user
// with no hashed session is not in it.
userSchema.index({ 'tokens.tokenHash': 1 }, { sparse: true })

const workingShift = [{ start: RequiredNumber, end: Number }]

const asset = {
  base: Number,
  quote: Number,
}
const multiAsset = {
  base: Map<string, number>,
  quote: Map<string, number>,
}
const profit = {
  total: Number,
  totalUsd: Number,
  freeTotal: Number,
  freeTotalUsd: Number,
  pureBase: Number,
  pureQuote: Number,
  gridProfit: Number,
  gridProfitUsd: Number,
}

// Funding fees accrued on a futures position. Kept separate from `profit`
// because deal-close recomputes profit.total from scratch (which would wipe a
// running funding accumulator). `offset` is the dedup cursor — per-deal for
// DCA/Combo, per-bot for Grid; on the bot aggregate for DCA/Combo it is unused.
const funding = {
  total: Number, // cumulative funding in quote asset (signed; negative = paid)
  totalUsd: Number,
  offset: Number, // last processed fundingTime (ms)
  lastTime: Number, // last applied settlement time (ms)
  // Last 25 applied settlements — cheap to keep, very useful for debugging.
  history: [
    {
      time: Number,
      rate: Number,
      markPrice: Number,
      qty: Number, // signed position at settlement
      feeQuote: Number,
      feeUsd: Number,
    },
  ],
}

const profitByAssets = [
  {
    asset: String,
    total: Number,
    totalUsd: Number,
  },
]

/**
 * Spec 015 §7.3 — see `FeeSizingFallback` in `types.ts`. `_id: false` for
 * the same reason as `startBlocked`: a plain value object, not a sub-doc.
 */
const feeSizingFallback = {
  type: {
    status: String,
    since: Number,
    confirmedAt: Number,
    reason: String,
    triggeredByOrderId: String,
  },
  _id: false,
  required: false,
}

// Every value: a grid started with "buy difference" / "sell difference" and a
// start price stores its choice in `swapType` until the price is reached.
const BuyTypeEnumDB = Object.values(BuyTypeEnum)

const Symbols = {
  symbol: String,
  baseAsset: String,
  quoteAsset: String,
}

const botCommon = {
  locked: Boolean,
  share: Boolean,
  shareId: String,
  pendingClose: Boolean,
  pendingCloseTime: Number,
  userId: RequiredString,
  status: {
    ...RequiredString,
    enum: BotStatusEnum,
  },
  previousStatus: {
    type: String,
    enum: BotStatusEnum,
  },
  statusReason: String,
  // Cold-store (archived-bot → ClickHouse). Set true ONLY once a bot's
  // orders/transactions have been copy-verify-deleted to CH (design phase 3).
  // When true the bot is READ-ONLY / one-way (cannot be un-archived — clone to
  // reuse) and its order/transaction drill-down reads route to CH, not Mongo.
  // Absent/false = grandfathered (stays in Mongo, old reversible semantics).
  coldArchived: Boolean,
  showErrorWarning: String,
  profit,
  funding,
  profitByAssets,
  profitToday: {
    start: Number,
    end: Number,
    totalToday: Number,
    totalTodayUsd: Number,
  },
  symbol: Symbols,
  exchange: {
    ...RequiredString,
    enum: ExchangeEnum,
  },
  exchangeUUID: RequiredString,
  unrealizedProfit: Number,
  workingShift,
  workingTimeNumber: Number,
  initialBalances: asset,
  currentBalances: asset,
  usdRate: Number,
  lastPrice: Number,
  lastUsdRate: Number,
  assets: {
    used: asset,
    required: asset,
  },
  uuid: RequiredString,
  // Spec 580 (main-app): the webhook secret, encrypted at rest like the
  // Signal Bot secret, never selected unless asked for by name. While
  // `webhookSecretRequired` a signal must carry it.
  webhookSecret: { type: String, select: false },
  webhookSecretRequired: Boolean,
  paperContext: Boolean,
  isDeleted: Boolean,
  deleteTime: Date,
  exchangeUnassigned: Boolean,
  parentBotId: String,
  // Spec 406: the coin list a multi-pair DCA/Combo bot follows.
  pairSource: {
    type: new Schema(
      {
        listId: { type: String, required: true },
        syncedVersion: { type: Number, default: 0 },
        skipped: { type: [String], default: [] },
      },
      { _id: false },
    ),
    default: undefined,
  },
  vars: {
    list: [{ type: String, ref: collections.globalVariables }],
    paths: [
      new Schema(
        {
          path: String,
          variable: { type: String, ref: collections.globalVariables },
        },
        { _id: false },
      ),
    ],
  },
  notEnoughBalance: {
    orders: Schema.Types.Map,
    thresholdPassed: Boolean,
    thresholdPassedTime: Number,
    // Key-scheme version of `orders`. Without it declared here Mongoose strips
    // the field on write (strict mode), the one-time migration in
    // `updateNotEnoughBalanceErrors` re-runs on every bot load, and the guard
    // re-arms from scratch after each worker restart. Additive-only field.
    keyVersion: Number,
    // Smallest `required` the venue has refused per counter key. Persisted for
    // the same reason as `keyVersion`: bot workers restart every few hours and
    // a chronic shortfall outlives them, so holding it only in memory would
    // hand the guard back its size-blindness after every restart.
    // Additive-only field.
    refusedRequired: Schema.Types.Map,
    // Largest `required` the venue has refused per counter key — the size a
    // success has to match before it may retire the guard. Persisted for the
    // same reason as `refusedRequired`. Additive-only field.
    refusedRequiredMax: Schema.Types.Map,
    // When the bot last dropped a key's cooldown because the account's free
    // balance came to cover it (spec 418). Additive-only field.
    clearedOnBalanceAt: Schema.Types.Map,
  },
  cost: Number,
  ...CreatedUpdated,
}

const botSettingsCommon = {
  name: String,
  pair: RequiredString,
  profitCurrency: {
    type: String,
    enum: BotCurrencyEnum,
  },
  orderFixedIn: {
    type: String,
    enum: BotCurrencyEnum,
  },
}

const priceFrom = { type: String, enum: InitialPriceFromEnum }

const botSettings = new Schema({
  ...botSettingsCommon,
  topPrice: RequiredNumber,
  lowPrice: RequiredNumber,
  levels: RequiredNumber,
  gridStep: RequiredNumber,
  budget: RequiredNumber,
  ordersInAdvance: {
    type: Number,
    required: false,
  },
  useOrderInAdvance: RequiredBoolean,
  prioritize: {
    type: String,
    enum: BotPrioritizeEnum,
  },

  sellDisplacement: RequiredNumber,
  gridType: {
    type: String,
    enum: GridTypeEnum,
  },
  tpSl: Boolean,
  tpSlCondition: {
    type: String,
    enum: TpSlConditionEnum,
  },
  tpSlAction: {
    type: String,
    enum: TpSlActionEnum,
  },
  sl: Boolean,
  slCondition: {
    type: String,
    enum: TpSlConditionEnum,
  },
  slAction: {
    type: String,
    enum: TpSlActionEnum,
  },
  tpPerc: Number,
  slPerc: Number,
  tpTopPrice: Number,
  slLowPrice: Number,
  updatedBudget: Boolean,
  useStartPrice: Boolean,
  startPrice: String,
  marginType: { type: String, enum: BotMarginTypeEnum },
  leverage: Number,
  futures: Boolean,
  coinm: Boolean,
  newProfit: Boolean,
  newBalance: Boolean,
  strategy: {
    type: String,
    enum: StrategyEnum,
  },
  futuresStrategy: {
    type: String,
    enum: FuturesStrategyEnum,
  },
  slLimit: Boolean,
  tpSlLimit: Boolean,
  feeOrder: Boolean,
  skipBalanceCheck: Boolean,
  trailingUp: Boolean,
  trailingUpLimit: Number,
  trailingDown: Boolean,
  trailingDownLimit: Number,
})

const botSchema: Schema<BotSchema> = new Schema({
  ...botCommon,
  flags: [String],
  // Out-of-band profit corrections already added to `profit` (spec 284).
  profitCorrections: [String],
  feeByAsset: profitByAssets,
  feePaid: {
    base: Number,
    quote: Number,
  },
  feeSizingFallback,
  feeBalance: Number,
  settings: botSettings,
  initialPrice: Number,
  initialPriceFrom: priceFrom,
  initialPriceStart: Number,
  initialPriceStartFrom: priceFrom,
  levels: {
    active: {
      buy: Number,
      sell: Number,
    },
    all: {
      buy: Number,
      sell: Number,
    },
  },
  transactionsCount: {
    buy: Number,
    sell: Number,
  },
  avgPrice: Number,
  progress: {
    stage: Number,
    total: Number,
    text: {
      type: String,
      enum: BotProgressCodeEnum,
    },
    isAllowedToCancel: Boolean,
  },
  swapType: { type: String, enum: BuyTypeEnumDB },
  swapSellCount: Number,
  initPriceForStartPrice: Number,
  haveStarted: Boolean,
  lastBalanceChange: Number,
  realInitialBalances: asset,
  baselineScale: Number,
  baselineAt: Number,
  bookedSinceBaseline: Number,
  carriedInventory: {
    type: { qty: Number, price: Number, at: Number },
    default: undefined,
  },
  position: {
    side: { type: String, enum: PositionSide },
    qty: Number,
    price: Number,
  },
  // Spec 124: the close entry the value-changed TP/SL values `position`
  // against, keyed to the position it was computed for.
  closeEntry: {
    side: { type: String, enum: PositionSide },
    qty: Number,
    price: Number,
    entry: Number,
  },
  // Last few signed-position breakpoints {time, qty}, newest last. Lets the
  // funding processor rewind the position to a past settlement without reading
  // orders (grid drops filled orders from RAM once transacted).
  positionHistory: [
    {
      time: Number,
      qty: Number,
    },
  ],
  lastPositionChange: Number,
  stats: {
    drawdownPercent: RequiredNumber,
    runUpPercent: RequiredNumber,
    timeInProfit: RequiredNumber,
    timeInLoss: RequiredNumber,
    trackTime: RequiredNumber,
    timeCountStart: RequiredNumber,
    currentCount: String,
    unrealizedProfit: Number,
  },
  lastPriceRangeAlert: Number,
  liveStats: {
    budget: Number,
    value: Number,
    valueChange: Number,
    valueChangePerc: Number,
    unrealizedPnl: Number,
    avgDaily: Number,
    avgDailyPerc: Number,
    annualizedReturn: Number,
    freePorfit: Number,
    freeProfitUsd: Number,
    totalProfit: Number,
    totalProfitUsd: Number,
    tradingTime: Number,
    tradingTimeString: String,
  },
  // Spec 430: grid trailing state (origin, counters, last moves).
  gridTrailing: { type: Schema.Types.Mixed, default: undefined },
  // Spec 620: the live price the current ladder was placed from.
  gridLiveAnchor: { type: Schema.Types.Mixed, default: undefined },
})

const orderSchema: Schema<OrderSchema> = new Schema({
  positionSide: String,
  reduceOnly: Boolean,
  closePosition: Boolean,
  timeInForce: String,
  cumQuote: String,
  cumBase: String,
  cumQty: String,
  avgPrice: String,
  symbol: RequiredString,
  baseAsset: RequiredString,
  quoteAsset: RequiredString,
  orderId: RequiredString,
  clientOrderId: {
    ...RequiredString,
    unique: true,
    dropDubs: true,
  },
  transactTime: Number,
  price: RequiredString,
  origPrice: String,
  // Placement stamps for MARKET orders (see `Order.refPrice`). No defaults:
  // absent means "not observed", like `feePaid` below.
  refPrice: String,
  refPriceAt: Number,
  sentAt: Number,
  ackAt: Number,
  // A LIMIT order that traded on placement (spec 243). No default.
  filledOnArrival: Boolean,
  origQty: RequiredString,
  executedQty: RequiredString,
  cummulativeQuoteQty: String,
  status: {
    ...RequiredString,
    enum: OrderStatusEnum,
  },
  type: {
    ...RequiredString,
    enum: TypeEnum,
  },
  side: {
    ...RequiredString,
    enum: SideEnum,
  },
  fills: [
    {
      price: RequiredString,
      qty: RequiredString,
      commission: RequiredString,
      commissionAsset: RequiredString,
      tradeId: {
        type: Schema.Types.Mixed,
        required: true,
      },
    },
  ],
  /**
   * The fee the venue actually charged for this order. Optional on purpose and
   * with NO default: absent means "not observed", and a default of 0 would
   * make every historical order look like a free fill and stop the consumer
   * falling back to its estimate.
   *
   * `feeSide` is set by venues that name a side of the pair; `feeAsset` by
   * venues that name a ticker — which may be neither side (BNB/BGB/KCS);
   * `feeBreakdown` when a single order was charged in more than one currency.
   */
  feePaid: String,
  feeSide: String,
  feeAsset: String,
  /** High-water mark for the per-trade fee accumulation — see `Order`. */
  feeTradeId: Number,
  /** Source deal of a terminal import's synthetic fill — see `Order`. */
  importedFromDealId: String,
  feeBreakdown: [
    {
      asset: String,
      amount: String,
      _id: false,
    },
  ],
  exchange: {
    ...RequiredString,
    enum: ExchangeEnum,
  },
  exchangeUUID: RequiredString,
  botId: RequiredString,
  userId: RequiredString,
  typeOrder: {
    ...RequiredString,
    enum: TypeOrderEnum,
  },
  updateTime: Number,
  dealId: String,
  paperContext: Boolean,
  tpSlTarget: String,
  dcaLevel: Number,
  // Spec 233: DCA ladder level a dealRegular order was sent for.
  ladderLevel: Number,
  minigridId: String,
  addFundsId: String,
  reduceFundsId: String,
  // Spec 465: what the order was asked for. `type` is a field here, so it has
  // to be spelled `{ type: String }`.
  addFundsRequest: {
    type: new Schema(
      { qty: String, asset: String, type: { type: String } },
      { _id: false },
    ),
    required: false,
    default: undefined,
  },
  reduceFundsRequest: {
    type: new Schema(
      { qty: String, asset: String, type: { type: String } },
      { _id: false },
    ),
    required: false,
    default: undefined,
  },
  positionEntry: Boolean,
  // main-app spec 044 §3.3 — recorded FILLED without a venue trade.
  fundingSource: { type: String, enum: ['virtual'] },
  minigridBudget: Number,
  liquidation: Boolean,
  sl: Boolean,
  acBefore: Number,
  acAfter: Number,
  leverage: Number,
  // Polling quarantine — see `OrderQuarantine` in core/types.ts. Purely
  // additive and absent on every existing row; readers that don't know about
  // it are unaffected.
  quarantine: {
    type: {
      strikes: Number,
      firstAt: Number,
      lastAt: Number,
      reason: String,
      runId: String,
      since: Number,
    },
    required: false,
    default: undefined,
  },
  // Why a placement was written off — see `OrderRefusal` in core/types.ts.
  // Additive, absent on every accepted order and on older write-offs.
  refusal: {
    type: {
      reason: String,
      subType: String,
      at: Number,
    },
    required: false,
    default: undefined,
  },
  ...CreatedUpdated,
})

const transactionSchema: Schema<TransactionSchema> = new Schema({
  updateTime: RequiredNumber,
  side: {
    ...RequiredString,
    enum: SideEnum,
  },
  amountBaseBuy: RequiredNumber,
  amountQuoteBuy: RequiredNumber,
  amountBaseSell: RequiredNumber,
  amountQuoteSell: RequiredNumber,
  priceBuy: RequiredNumber,
  priceSell: RequiredNumber,
  idBuy: String,
  idSell: String,
  feeBase: RequiredNumber,
  feeQuote: RequiredNumber,
  profitBase: RequiredNumber,
  profitQuote: RequiredNumber,
  botId: RequiredString,
  userId: RequiredString,
  symbol: RequiredString,
  baseAsset: RequiredString,
  quoteAsset: RequiredString,
  profitCurrency: RequiredString,
  profitUsdt: RequiredNumber,
  paperContext: Boolean,
  cummulativeProfitBase: Number,
  cummulativeProfitQuote: Number,
  cummulativeProfitUsdt: Number,
  executor: String,
  index: {
    type: String,
    unique: true,
    dropDubs: true,
    index: true,
    sparse: true,
  },
  amountFreeBaseBuy: Number,
  amountFreeQuoteBuy: Number,
  amountFreeBaseSell: Number,
  amountFreeQuoteSell: Number,
  freeProfitUsd: Number,
  isDeleted: Boolean,
  ...CreatedUpdated,
})

const comboTransactionSchema: Schema<ComboTransactionSchema> = new Schema({
  updateTime: RequiredNumber,
  side: {
    ...RequiredString,
    enum: SideEnum,
  },
  amountBaseBuy: RequiredNumber,
  amountQuoteBuy: RequiredNumber,
  amountBaseSell: RequiredNumber,
  amountQuoteSell: RequiredNumber,
  priceBuy: RequiredNumber,
  priceSell: RequiredNumber,
  idBuy: String,
  idSell: String,
  feeBase: RequiredNumber,
  feeQuote: RequiredNumber,
  profitBase: RequiredNumber,
  profitQuote: RequiredNumber,
  botId: RequiredString,
  userId: RequiredString,
  symbol: RequiredString,
  baseAsset: RequiredString,
  quoteAsset: RequiredString,
  profitCurrency: RequiredString,
  profitUsdt: RequiredNumber,
  paperContext: Boolean,
  cummulativeProfitBase: Number,
  cummulativeProfitQuote: Number,
  cummulativeProfitUsdt: Number,
  executor: String,
  index: {
    type: String,
    unique: true,
    dropDubs: true,
    index: true,
    sparse: true,
  },
  dealId: String,
  minigridId: String,
  pureBase: Number,
  pureFeeBase: Number,
  pureQuote: Number,
  pureFeeQuote: Number,
  ...CreatedUpdated,
})

const botMessageSchema: Schema<BotMessageSchema> = new Schema({
  userId: RequiredString,
  botId: RequiredString,
  botType: String,
  botName: String,
  message: RequiredString,
  time: RequiredNumber,
  type: { ...RequiredString, enum: MessageTypeEnum },
  isDeleted: {
    type: Boolean,
    default: false,
  },
  subType: String,
  // Aggregate count for digest-style notices (e.g. one daily "auto-archived"
  // notice summarising N bots) — the message text carries the human wording.
  // ALSO the occurrence counter for coalesced bot errors: `processError` upserts
  // on the key below and `$inc`s this, so a condition that fires 40,000 times is
  // one row that says 40,000 instead of 40,000 rows.
  count: Number,
  // Coalescing key. `time` moves to the LATEST occurrence (the admin page sorts
  // and filters on it, and "when did this last fire" is the useful question);
  // this keeps the first, so a row still says how long the condition has run.
  firstTime: Number,
  // Window index for the log policy — see `botMessageCoalesceKey` below and
  // `getSubTypeLogPolicy` in core/src/bot/errorRulesCache.ts. Absent on
  // `always`-mode rows and on everything written before this shipped, which is
  // exactly what keeps them out of the unique index.
  bucket: Number,
  // Read is not delete (spec 137): a read row stays out of the tombstone TTL
  // and in the feed's `read`/`all` views until `botMessageReadHistoryTtl`.
  isRead: Boolean,
  readAt: Date,
  paperContext: Boolean,
  terminal: Boolean,
  showUser: Boolean,
  fullMessage: String,
  symbol: String,
  exchange: String,
  ...CreatedUpdated,
})

const rateSchema: Schema<RateSchema> = new Schema({
  usdRate: RequiredNumber,
  fiatRates: [
    {
      _id: false,
      asset: RequiredString,
      usdRate: RequiredNumber,
      source: String,
      updated: Date,
    },
  ],
  ...CreatedUpdated,
})

const pairsSchema: Schema<PairsSchema> = new Schema({
  wsCode: String,
  code: String,
  pair: RequiredString,
  exchange: { ...RequiredString, enum: ExchangeEnum },
  // OKX account-origin owning this pair (`my` = OKX Europe / eea.okx.com
  // authoritative USDC/EUR spot universe). Unset for the global feed + all other
  // exchanges. Bot form matches (exchange, source) to the account's okxSource.
  source: { type: String, enum: OKXSource },
  // True when a `source: 'my'` row came from the keyless OKX-EU spot
  // approximation (public list filtered to EUR/USDC) rather than a real
  // connected my.okx.com account. Lets the approximation cron detect genuine
  // authoritative data and never overwrite it. Absent for every other row.
  approx: Boolean,
  baseAsset: {
    minAmount: RequiredNumber,
    maxAmount: RequiredNumber,
    step: RequiredNumber,
    name: RequiredString,
    // Human-readable asset name (e.g. "Apple Inc.", "Bitcoin") resolved from a
    // reference source (coins collection for crypto, logo.dev/curated map for
    // stocks) by the `saveAssetNames` cron — exchanges don't return names.
    // Optional & additive: absent until resolved, UI falls back to the ticker.
    displayName: String,
    maxMarketAmount: Number,
    multiplier: Number,
  },
  quoteAsset: {
    minAmount: RequiredNumber,
    name: RequiredString,
    precision: Number,
  },
  maxOrders: RequiredNumber,
  priceAssetPrecision: RequiredNumber,
  priceMultiplier: {
    up: Number,
    down: Number,
    decimals: Number,
  },
  type: String,
  crossAvailable: Boolean,
  // Normalized asset class (crypto/stock/etf/commodity/metal/forex/index).
  // Defaults to 'crypto' so legacy/un-backfilled pairs read as crypto.
  assetCategory: {
    type: String,
    enum: ['crypto', 'stock', 'etf', 'commodity', 'metal', 'forex', 'index'],
    default: 'crypto',
  },
  // Canonical/curated-listing flag for the pair-picker "Canonical only" toggle.
  // Set only for Hyperliquid spot (HL-canonical or Unit-bridged); absent for
  // every other exchange => treated as canonical.
  isCanonical: Boolean,
  // Clean equity ticker behind a tokenized-stock market (`AAPL` for `rAAPL`);
  // see `resolveUnderlying`. Absent => the base name is the ticker.
  underlying: String,
  // Leverage limits from the exchange's instrument info (futures; see
  // `normalizePairLeverage`). Absent = unknown. Display/filter data for the
  // pair picker — the bot engine doesn't read them.
  minLeverage: Number,
  maxLeverage: Number,
  // Delivery time (ms epoch) of a dated futures contract, from the exchange's
  // instrument info. Absent = perpetual / spot. See `deliveryCutoff.ts`.
  deliveryTime: Number,
  // Set while the exchange's list leaves the pair out (pairs cron).
  missing: { since: Number, syncs: Number },
  ...CreatedUpdated,
})

const feesSchema: Schema<FeesSchema> = new Schema({
  pair: RequiredString,
  exchange: { ...RequiredString, enum: ExchangeEnum },
  exchangeUUID: RequiredString,
  userId: RequiredString,
  maker: RequiredNumber,
  taker: RequiredNumber,
  /**
   * Where this rate came from: `venue` = the exchange told us what THIS account
   * pays; `ladder` = it could not, so this is the published schedule's entry
   * rung. Optional with NO default — absent means "written before this existed",
   * which must not be mistaken for either.
   *
   * Persisted so a fallback can never overwrite a real rate. On 2026-08-28 a
   * transient Kraken `EGeneral:Temporary lockout` made TradeVolume fail for
   * several accounts mid-sweep, and the ladder fallback was written straight
   * over their true rates — baking a momentary outage into stored fees
   * permanently. See the write guard in `updateUserFee`.
   */
  source: String,
  ...CreatedUpdated,
})

const balancesSchema: Schema<BalancesSchema> = new Schema({
  asset: RequiredString,
  exchange: { ...RequiredString, enum: ExchangeEnum },
  exchangeUUID: RequiredString,
  userId: RequiredString,
  free: RequiredNumber,
  locked: RequiredNumber,
  // Optional on purpose: absent means the venue publishes no such figure, which
  // is not the same as zero. See `BalancesSchema.venueAvailable`.
  venueAvailable: Number,
  // Spec 520. No default: an absent list means "one pool", an empty one would
  // mean "every wallet is empty".
  wallets: {
    type: [{ _id: false, wallet: String, free: Number, locked: Number }],
    default: undefined,
  },
  paperContext: Boolean,
  ...CreatedUpdated,
})

const snapshotsSchema: Schema<SnapshotSchema> = new Schema({
  userId: RequiredString,
  updateTime: RequiredNumber,
  totalUsd: RequiredNumber,
  assets: [
    {
      name: String,
      amount: Number,
      amountUsd: Number,
      exchanges: [
        {
          uuid: String,
          amount: Number,
          amountUsd: Number,
        },
      ],
    },
  ],
  exchangesTotal: [
    {
      uuid: String,
      totalUsd: Number,
    },
  ],
  paperContext: Boolean,
  ...CreatedUpdated,
})

const snapshotsPerExchangeSchema: Schema<SnapshotPerExchangeSchema> =
  new Schema({
    userId: RequiredString,
    updateTime: RequiredNumber,
    totalUsd: RequiredNumber,
    uuid: String,
    paperContext: Boolean,
    ...CreatedUpdated,
  })

const usage = {
  current: asset,
  max: asset,
  currentUsd: Number,
  maxUsd: Number,
  relative: Number,
}

const indicatorGroup = new Schema(
  {
    id: String,
    logic: { type: String, enum: IndicatorsLogicEnum },
    action: { type: String, enum: IndicatorAction },
    section: String,
    join: { type: String, enum: IndicatorsLogicEnum },
    dcaLevel: String,
  },
  { _id: false },
)

const indicatorsSettings = new Schema({
  type: {
    type: String,
    enum: IndicatorEnum,
  },
  indicatorLength: Number,
  indicatorValue: String,
  indicatorValue2: String,
  indicatorCondition: {
    type: String,
    enum: IndicatorStartConditionEnum,
  },
  groupId: String,
  indicatorInterval: {
    type: String,
    enum: ExchangeIntervals,
  },
  uuid: String,
  dcaLevel: String,
  hideOnChart: Boolean,
  // Spec 419: the series the indicator reads (unset = the bot's own pair).
  sourceSymbol: String,
  sourceExchange: { type: String, enum: ExchangeEnum },
  signal: {
    type: String,
    enum: TradingviewAnalysisSignalEnum,
  },
  condition: {
    type: String,
    enum: TradingviewAnalysisConditionEnum,
  },
  checkLevel: Number,
  maType: {
    type: String,
    enum: MAEnum,
  },
  maCrossingValue: {
    type: String,
    enum: MAEnum,
  },
  maCrossingLength: Number,
  maCrossingInterval: String,
  maUUID: String,
  bbCrossingValue: {
    type: String,
    enum: BBCrossingEnum,
  },
  stochSmoothK: Number,
  stochSmoothD: Number,
  stochUpper: String,
  stochLower: String,
  stochRSI: Number,
  valueInsteadof: Number,
  rsiValue: { type: String, enum: rsiValueEnum },
  rsiValue2: { type: String, enum: rsiValue2Enum },
  stochRange: { type: String, enum: StochRangeEnum },
  srCrossingValue: { type: String, enum: SRCrossingEnum },
  leftBars: Number,
  rightBars: Number,
  interval: Number,
  basePeriods: Number,
  pumpPeriods: Number,
  pump: Number,
  baseCrack: Number,
  indicatorAction: { type: String, enum: IndicatorAction },
  section: { type: String, enum: IndicatorSection },
  psarStart: Number,
  psarInc: Number,
  psarMax: Number,
  minPercFromLast: String,
  orderSize: String,
  keepConditionBars: String,
  voShort: Number,
  voLong: Number,
  uoFast: Number,
  uoMiddle: Number,
  uoSlow: Number,
  momSource: String,
  bbwpLookback: Number,
  ecdTrigger: { type: String, enum: ECDTriggerEnum },
  xOscillator1: {
    type: String,
    enum: IndicatorEnum,
  },
  xOscillator2: {
    type: String,
    enum: IndicatorEnum,
  },
  xOscillator2length: Number,
  xOscillator2voLong: Number,
  xOscillator2voShort: Number,
  xOscillator2Interval: {
    type: String,
    enum: ExchangeIntervals,
  },
  xoUUID: String,
  percentile: Boolean,
  percentileLookback: Number,
  percentilePercentage: Number,
  mar1length: Number,
  mar1type: {
    type: String,
    enum: MAEnum,
  },
  mar2length: Number,
  mar2type: {
    type: String,
    enum: MAEnum,
  },
  bbwMult: Number,
  bbwMa: {
    type: String,
    enum: MAEnum,
  },
  bbwMaLength: Number,
  macdFast: Number,
  macdSlow: Number,
  macdMaSource: {
    type: String,
    enum: MAEnum,
  },
  macdMaSignal: {
    type: String,
    enum: MAEnum,
  },
  divOscillators: [String],
  divType: String,
  divMinCount: Number,
  trendFilter: Boolean,
  trendFilterLookback: Number,
  trendFilterType: String,
  trendFilterValue: Number,
  factor: Number,
  atrLength: Number,
  stCondition: String,
  smoothing: String,
  smoothingLength: Number,
  smoothingCompare: String,
  pcUp: String,
  pcDown: String,
  pcCondition: String,
  pcValue: String,
  ppHighLeft: Number,
  ppHighRight: Number,
  ppLowLeft: Number,
  ppLowRight: Number,
  ppMult: Number,
  ppValue: { type: String, enum: ppValueEnum },
  ppType: { type: String, enum: ppValueTypeEnum },
  riskAtrMult: String,
  dynamicArFactor: String,
  athLookback: Number,
  kcMa: { type: String, enum: MAEnum },
  kcRange: { type: String, enum: RangeType },
  kcRangeLength: Number,
  unpnlValue: Number,
  unpnlCondition: { type: String, enum: IndicatorStartConditionEnum },
  dcValue: { type: String, enum: DCValueEnum },
  obfvgValue: { type: String, enum: OBFVGValueEnum },
  obfvgRef: { type: String, enum: OBFVGRefEnum },
  sessionDays: [Number],
  sessionRule: { type: String, enum: SessionRuleEnum },
  sessionStart: String,
  sessionEnd: String,
  sessionTimezone: String,
  sessionLevelA: { type: String, enum: SessionLevelEnum },
  sessionLevelB: { type: String, enum: SessionLevelEnum },
  lwThreshold: Schema.Types.Mixed,
  lwMaxDuration: Schema.Types.Mixed,
  lwValue: { type: String, enum: LWValueEnum },
  lwCondition: { type: String, enum: LWConditionEnum },
  oteLeftBars: Schema.Types.Mixed,
  oteMinLegSize: Schema.Types.Mixed,
  oteLevel: Schema.Types.Mixed,
  oteLeg: { type: String, enum: OTELegEnum },
  adxMode: { type: String, enum: ADXModeEnum },
  kdjLength: Schema.Types.Mixed,
  kdjKSmooth: Schema.Types.Mixed,
  kdjDSmooth: Schema.Types.Mixed,
  kdjLine: { type: String, enum: KDJLineEnum },
  kdjCompareTo: { type: String, enum: KDJCompareToEnum },
  vwapAnchor: { type: String, enum: VWAPAnchorEnum },
  vwapLine: { type: String, enum: VWAPLineEnum },
  vwapBandMultiplier: Schema.Types.Mixed,
  candleSource: { type: String, enum: CandleSourceEnum },
  candleColor: { type: String, enum: CandleColorEnum },
  candleCount: Schema.Types.Mixed,
  candleTrigger: { type: String, enum: CandleTriggerEnum },
  obSwingLength: Schema.Types.Mixed,
  obSide: { type: String, enum: OBSideEnum },
  obLevel: { type: String, enum: OBLevelEnum },
  sqzLength: Schema.Types.Mixed,
  sqzBBMult: Schema.Types.Mixed,
  sqzKCLength: Schema.Types.Mixed,
  sqzKCMult: Schema.Types.Mixed,
  sqzSignal: { type: String, enum: SqzSignalEnum },
  sqzMomentum: { type: String, enum: SqzMomentumEnum },
  obvMaType: { type: String, enum: MAEnum },
  obvMaLength: Schema.Types.Mixed,
  cmfLength: Schema.Types.Mixed,
  chopLength: Schema.Types.Mixed,
  divPivotLeft: Schema.Types.Mixed,
  divPivotRight: Schema.Types.Mixed,
  divRangeLower: Schema.Types.Mixed,
  divRangeUpper: Schema.Types.Mixed,
  sessionLevelsActive: { type: String, enum: SessionLevelsActiveEnum },
  pcCompare: { type: String, enum: PCCompareEnum },
  pcValue2: String,
})

const multiTP = new Schema({
  target: String,
  amount: String,
  uuid: String,
  fixed: String,
})

const dcaBotSettings = new Schema({
  ...botSettingsCommon,
  skipBalanceCheck: Boolean,
  dcaCondition: { type: String, enum: DCAConditionEnum },
  dcaVolumeBaseOn: String,
  dcaVolumeRequiredChange: String,
  dcaVolumeRequiredChangeRef: String,
  dcaVolumeMaxValue: String,
  baseSlOn: { type: String, enum: BaseSlOnEnum },
  closeByTimer: Boolean,
  closeByTimerValue: Number,
  closeByTimerUnits: { type: String, enum: CooldownUnits },
  maxDealsPerHigherTimeframe: String,
  useMaxDealsPerHigherTimeframe: Boolean,
  remainderFullAmount: Boolean,
  autoRebalancing: Boolean,
  adaptiveClose: Boolean,
  dcaCustom: [{ uuid: String, step: String, size: String }],
  strategy: {
    ...RequiredString,
    enum: StrategyEnum,
  },
  baseOrderSize: RequiredString,
  startOrderType: {
    ...RequiredString,
    enum: OrderTypeEnum,
  },
  startCondition: {
    ...RequiredString,
    enum: StartConditionEnum,
  },
  tpPerc: String,
  slPerc: String,
  orderSize: RequiredString,
  step: RequiredString,
  ordersCount: RequiredNumber,
  activeOrdersCount: RequiredNumber,
  volumeScale: RequiredString,
  stepScale: RequiredString,
  minimumDeviation: String,
  useTp: RequiredBoolean,
  useSl: RequiredBoolean,
  useSmartOrders: RequiredBoolean,
  minOpenDeal: Number,
  maxOpenDeal: Number,
  useDca: RequiredBoolean,
  hodlDay: String,
  hodlAt: String,
  hodlHourly: Boolean,
  hodlWeekdays: { type: [Number], default: undefined },
  hodlNextBuy: Number,
  hodleIgnoreAt: Boolean,
  maxNumberOfOpenDeals: String,
  indicators: [indicatorsSettings],
  indicatorGroups: [indicatorGroup],
  type: { type: String, enum: DCATypeEnum },
  baseOrderPrice: String,
  orderSizeType: { type: String, enum: OrderSizeTypeEnum },
  limitTimeout: String,
  useLimitTimeout: Boolean,
  notUseLimitReposition: Boolean,
  useLimitPrice: Boolean,
  cooldownAfterDealStart: Boolean,
  cooldownAfterDealStartUnits: { type: String, enum: CooldownUnits },
  cooldownAfterDealStartInterval: Number,
  cooldownAfterDealStop: Boolean,
  cooldownAfterDealStopUnits: { type: String, enum: CooldownUnits },
  cooldownAfterDealStopInterval: Number,
  cooldownAfterDealStartOption: { type: String, enum: CooldownOptionsEnum },
  cooldownAfterDealStopOption: { type: String, enum: CooldownOptionsEnum },
  cooldownAfterDealStopTrigger: {
    type: String,
    enum: CooldownStopTriggerEnum,
  },
  moveSL: Boolean,
  moveSLTrigger: String,
  moveSLValue: String,
  profitSplitBase: String,
  moveSLForAll: Boolean,
  trailingSl: Boolean,
  trailingTp: Boolean,
  trailingTpPerc: String,
  useCloseAfterX: Boolean,
  useCloseAfterXwin: Boolean,
  closeAfterXwin: String,
  useCloseAfterXloss: Boolean,
  closeAfterXloss: String,
  useCloseAfterXconsecutiveWin: Boolean,
  closeAfterXconsecutiveWin: String,
  useCloseAfterXconsecutiveLoss: Boolean,
  closeAfterXconsecutiveLoss: String,
  useCloseAfterXprofit: Boolean,
  closeAfterXprofitValue: String,
  closeAfterXprofitCond: String,
  closeAfterX: String,
  useCloseAfterXopen: Boolean,
  closeAfterXopen: String,
  pair: [RequiredString],
  maxDealsPerPair: String,
  ignoreStartDeals: Boolean,
  comboTpBase: { type: String, enum: ComboTpBase },
  useMulti: Boolean,
  botStart: { type: String, enum: BotStartTypeEnum },
  useBotController: Boolean,
  stopType: { type: String, enum: CloseDCATypeEnum },
  stopStatus: { type: String, enum: BotStatusEnum },
  dealCloseCondition: {
    type: String,
    enum: CloseConditionEnum,
    default: CloseConditionEnum.tp,
  },
  dealCloseConditionSL: {
    type: String,
    enum: CloseConditionEnum,
    default: CloseConditionEnum.tp,
  },
  useMinTP: Boolean,
  minTp: String,
  closeDealType: { type: String, enum: CloseDCATypeEnum },
  closeOrderType: { type: String, enum: OrderTypeEnum },
  entryExecution: { type: orderExecutionSchema, default: undefined },
  dcaExecution: { type: orderExecutionSchema, default: undefined },
  tpExecution: { type: orderExecutionSchema, default: undefined },
  slExecution: { type: orderExecutionSchema, default: undefined },
  allowRaiseToExchangeMin: Boolean,
  reduceToAvailableBalance: Boolean,
  reduceToAvailableMinSize: String,
  baseFunding: { type: String, enum: BaseFundingEnum },
  dcaByMarket: Boolean,
  singlePosition: Boolean,
  maxPositionEntries: String,
  terminalDealType: { type: String, enum: TerminalDealTypeEnum },
  useMultiTp: Boolean,
  multiTp: [multiTP],
  useMultiSl: Boolean,
  pairPrioritization: { type: String, enum: PairPrioritizationEnum },
  multiSl: [multiTP],
  marginType: { type: String, enum: BotMarginTypeEnum },
  leverage: Number,
  futures: Boolean,
  coinm: Boolean,
  importFrom: String,
  useVolumeFilter: Boolean,
  volumeTop: String,
  volumeValue: { type: String, enum: VolumeValueEnum },
  useFixedTPPrices: Boolean,
  useFixedSLPrices: Boolean,
  fixedTpPrice: String,
  fixedSlPrice: String,
  comboUpperMinigrids: String,
  comboLowerMinigrids: String,
  useRelativeVolumeFilter: Boolean,
  relativeVolumeTop: String,
  relativeVolumeValue: String,
  useStaticPriceFilter: Boolean,
  useCooldown: Boolean,
  useVolumeFilterAll: Boolean,
  useDynamicPriceFilter: Boolean,
  dynamicPriceFilterOverValue: String,
  dynamicPriceFilterUnderValue: String,
  dynamicPriceFilterDeviation: String,
  dynamicPriceFilterPriceType: String,
  useNoOverlapDeals: Boolean,
  dynamicPriceFilterDirection: String,
  useRiskReward: Boolean,
  rrSlType: { type: String, enum: RRSlTypeEnum },
  rrSlFixedValue: String,
  riskSlType: String,
  riskSlAmountPerc: String,
  riskSlAmountValue: String,
  riskUseTpRatio: Boolean,
  riskTpRatio: String,
  riskMinPositionSize: String,
  scaleDcaType: { type: String, enum: ScaleDcaTypeEnum },
  startDealLogic: { type: String, enum: IndicatorsLogicEnum },
  stopDealLogic: { type: String, enum: IndicatorsLogicEnum },
  stopDealSlLogic: { type: String, enum: IndicatorsLogicEnum },
  stopBotLogic: { type: String, enum: IndicatorsLogicEnum },
  riskMaxPositionSize: String,
  dynamicArLockValue: Boolean,
  riskMaxSl: String,
  riskMinSl: String,
  comboSmartGridsCount: String,
  comboUseSmartGrids: Boolean,
  useRiskReduction: Boolean,
  riskReductionValue: String,
  useReinvest: Boolean,
  reinvestValue: String,
  startBotPriceCondition: String,
  startBotPriceValue: String,
  stopBotPriceCondition: String,
  stopBotPriceValue: String,
  startBotLogic: String,
  botActualStart: String,
  useSeparateMaxDealsOverAndUnder: Boolean,
  maxDealsOver: String,
  maxDealsUnder: String,
  useSeparateMaxDealsOverAndUnderPerSymbol: Boolean,
  maxDealsOverPerSymbol: String,
  maxDealsUnderPerSymbol: String,
})

const comboBotSettings = new Schema<ComboBotSettings>({
  ...botSettingsCommon,
  skipBalanceCheck: Boolean,
  baseFunding: { type: String, enum: BaseFundingEnum },
  dcaCondition: { type: String, enum: DCAConditionEnum },
  dcaVolumeBaseOn: String,
  dcaVolumeRequiredChange: String,
  dcaVolumeRequiredChangeRef: String,
  dcaVolumeMaxValue: String,
  baseSlOn: { type: String, enum: BaseSlOnEnum },
  closeByTimer: Boolean,
  closeByTimerValue: Number,
  closeByTimerUnits: { type: String, enum: CooldownUnits },
  maxDealsPerHigherTimeframe: String,
  useMaxDealsPerHigherTimeframe: Boolean,
  remainderFullAmount: Boolean,
  autoRebalancing: Boolean,
  adaptiveClose: Boolean,
  useStaticPriceFilter: Boolean,
  useCooldown: Boolean,
  useVolumeFilterAll: Boolean,
  useDynamicPriceFilter: Boolean,
  dynamicPriceFilterDeviation: String,
  dynamicPriceFilterOverValue: String,
  dynamicPriceFilterUnderValue: String,
  dynamicPriceFilterPriceType: String,
  useNoOverlapDeals: Boolean,
  dynamicPriceFilterDirection: String,
  useRiskReward: Boolean,
  rrSlType: { type: String, enum: RRSlTypeEnum },
  rrSlFixedValue: String,
  riskSlType: String,
  riskSlAmountPerc: String,
  riskSlAmountValue: String,
  riskUseTpRatio: Boolean,
  riskTpRatio: String,
  riskMinPositionSize: String,
  scaleDcaType: { type: String, enum: ScaleDcaTypeEnum },
  startDealLogic: { type: String, enum: IndicatorsLogicEnum },
  stopDealLogic: { type: String, enum: IndicatorsLogicEnum },
  stopDealSlLogic: { type: String, enum: IndicatorsLogicEnum },
  stopBotLogic: { type: String, enum: IndicatorsLogicEnum },
  riskMaxPositionSize: String,
  dynamicArLockValue: Boolean,
  riskMaxSl: String,
  riskMinSl: String,
  dcaCustom: [{ uuid: String, step: String, size: String }],
  strategy: {
    ...RequiredString,
    enum: StrategyEnum,
  },
  baseOrderSize: RequiredString,
  startOrderType: {
    ...RequiredString,
    enum: OrderTypeEnum,
  },
  startCondition: {
    ...RequiredString,
    enum: StartConditionEnum,
  },
  tpPerc: RequiredString,
  slPerc: RequiredString,
  orderSize: RequiredString,
  step: RequiredString,
  ordersCount: RequiredNumber,
  activeOrdersCount: RequiredNumber,
  volumeScale: RequiredString,
  stepScale: RequiredString,
  useTp: RequiredBoolean,
  useSl: RequiredBoolean,
  useSmartOrders: RequiredBoolean,
  minOpenDeal: Number,
  maxOpenDeal: Number,
  useDca: RequiredBoolean,
  hodlDay: String,
  hodlAt: String,
  hodlHourly: Boolean,
  hodlWeekdays: { type: [Number], default: undefined },
  hodlNextBuy: Number,
  maxNumberOfOpenDeals: String,
  indicators: [indicatorsSettings],
  indicatorGroups: [indicatorGroup],
  type: { type: String, enum: DCATypeEnum },
  baseOrderPrice: String,
  orderSizeType: { type: String, enum: OrderSizeTypeEnum },
  limitTimeout: String,
  useLimitTimeout: Boolean,
  notUseLimitReposition: Boolean,
  useLimitPrice: Boolean,
  cooldownAfterDealStart: Boolean,
  cooldownAfterDealStartUnits: { type: String, enum: CooldownUnits },
  cooldownAfterDealStartInterval: Number,
  cooldownAfterDealStop: Boolean,
  cooldownAfterDealStopUnits: { type: String, enum: CooldownUnits },
  cooldownAfterDealStopInterval: Number,
  cooldownAfterDealStartOption: { type: String, enum: CooldownOptionsEnum },
  cooldownAfterDealStopOption: { type: String, enum: CooldownOptionsEnum },
  cooldownAfterDealStopTrigger: {
    type: String,
    enum: CooldownStopTriggerEnum,
  },
  moveSL: Boolean,
  moveSLTrigger: String,
  moveSLValue: String,
  moveSLForAll: Boolean,
  trailingSl: Boolean,
  trailingTp: Boolean,
  trailingTpPerc: String,
  // Spec 408 §12.1: the combo engine trails only on this marker; a
  // pre-feature `trailingTp` without it stays off. Set on create/edit only.
  comboTrailOptIn: Boolean,
  useCloseAfterX: Boolean,
  useCloseAfterXwin: Boolean,
  closeAfterXwin: String,
  useCloseAfterXloss: Boolean,
  closeAfterXloss: String,
  useCloseAfterXconsecutiveWin: Boolean,
  closeAfterXconsecutiveWin: String,
  useCloseAfterXconsecutiveLoss: Boolean,
  closeAfterXconsecutiveLoss: String,
  useCloseAfterXprofit: Boolean,
  closeAfterXprofitValue: String,
  closeAfterXprofitCond: String,
  closeAfterX: String,
  useCloseAfterXopen: Boolean,
  closeAfterXopen: String,
  pair: [RequiredString],
  maxDealsPerPair: String,
  ignoreStartDeals: Boolean,
  comboTpBase: { type: String, enum: ComboTpBase },
  useMulti: Boolean,
  botStart: { type: String, enum: BotStartTypeEnum },
  useBotController: Boolean,
  stopType: { type: String, enum: CloseDCATypeEnum },
  stopStatus: { type: String, enum: BotStatusEnum },
  dealCloseCondition: {
    type: String,
    enum: CloseConditionEnum,
    default: CloseConditionEnum.tp,
  },
  dealCloseConditionSL: {
    type: String,
    enum: CloseConditionEnum,
    default: CloseConditionEnum.tp,
  },
  useMinTP: Boolean,
  minTp: String,
  closeDealType: { type: String, enum: CloseDCATypeEnum },
  terminalDealType: { type: String, enum: TerminalDealTypeEnum },
  useMultiTp: Boolean,
  multiTp: [multiTP],
  useMultiSl: Boolean,
  pairPrioritization: { type: String, enum: PairPrioritizationEnum },
  multiSl: [multiTP],
  marginType: { type: String, enum: BotMarginTypeEnum },
  leverage: Number,
  futures: Boolean,
  coinm: Boolean,
  importFrom: String,
  gridLevel: String,
  feeOrder: Boolean,
  useVolumeFilter: Boolean,
  volumeTop: String,
  volumeValue: { type: String, enum: VolumeValueEnum },
  baseStep: String,
  baseGridLevels: String,
  useActiveMinigrids: Boolean,
  comboActiveMinigrids: String,
  comboSlLimit: Boolean,
  comboTpLimit: Boolean,
  newBalance: Boolean,
  useRelativeVolumeFilter: Boolean,
  relativeVolumeTop: String,
  relativeVolumeValue: String,
  comboSmartGridsCount: String,
  comboUseSmartGrids: Boolean,
  useRiskReduction: Boolean,
  riskReductionValue: String,
  useReinvest: Boolean,
  reinvestValue: String,
  startBotPriceCondition: String,
  startBotPriceValue: String,
  stopBotPriceCondition: String,
  stopBotPriceValue: String,
  startBotLogic: String,
  botActualStart: String,
  useSeparateMaxDealsOverAndUnder: Boolean,
  maxDealsOver: String,
  maxDealsUnder: String,
  useSeparateMaxDealsOverAndUnderPerSymbol: Boolean,
  maxDealsOverPerSymbol: String,
  maxDealsUnderPerSymbol: String,
  dcaByMarket: Boolean,
  allowRaiseToExchangeMin: Boolean,
})

const botProfitChart: Schema<BotProfitChartSchema> = new Schema({
  userId: String,
  botId: String,
  value: Number,
  time: Number,
  type: { type: String, enum: BotType },
})

const usdAssetNumber: Schema<UsdAssetNumber> = new Schema({
  usd: Number,
  asset: Number,
})

const series: Schema<BotStatsSeries> = new Schema({
  count: Number,
  value: usdAssetNumber,
  minValue: usdAssetNumber,
  maxValue: usdAssetNumber,
  perc: Number,
})

const botStats: Schema<BotStats> = new Schema({
  numerical: {
    profit: {
      grossProfit: usdAssetNumber,
      grossProfitPerc: Number,
      maxDealProfit: usdAssetNumber,
      maxDealProfitPerc: Number,
      avgDealProfit: usdAssetNumber,
      avgDealProfitPerc: Number,
      maxRunUp: usdAssetNumber,
      maxRunUpPerc: Number,
      maxConsecutiveWins: Number,
      standardDeviationOfPositiveReturns: Number,
      series,
    },
    loss: {
      grossLoss: usdAssetNumber,
      grossLossPerc: Number,
      maxDealLoss: usdAssetNumber,
      maxDealLossPerc: Number,
      avgDealLoss: usdAssetNumber,
      avgDealLossPerc: Number,
      maxDrawdown: usdAssetNumber,
      maxDrawdownPerc: Number,
      maxEquityDrawdown: usdAssetNumber,
      maxEquityDrawdownPerc: Number,
      maxConsecutiveLosses: Number,
      standardDeviationOfNegativeReturns: Number,
      standardDeviationOfDownside: Number,
      series,
      seriesEquity: { value: Number, min: Number, max: Number, perc: Number },
    },
    general: {
      netProfitPerc: Number,
      avgDaily: usdAssetNumber,
      avgDailyPerc: Number,
      annualizedReturn: Schema.Types.Mixed,
      startBalance: usdAssetNumber,
      capitalBasis: String,
      maxDCAOrdersTriggered: Number,
      avgDCAOrdersTriggered: Number,
      coveredPriceDeviation: Number,
      actualPriceDeviation: Number,
      confidenceGrade: String,
      bestDay: {
        time: Number,
        value: Number,
        percentage: Number,
      },
      worstDay: {
        time: Number,
        value: Number,
        percentage: Number,
      },
    },
    ratios: {
      profitFactor: Number,
      sharpeRatio: Number,
      sortinoRatio: Number,
      cwr: Number,
      buyAndHold: {
        result: Number,
        perc: Number,
        symbol: String,
        startPrice: Number,
        corrected: Boolean,
      },
    },
    usage: {
      maxTheoreticalUsage: Number,
      maxActualUsage: Number,
      avgDealUsage: Number,
    },
    deals: {
      profit: Number,
      loss: Number,
    },
  },
  duration: {
    profit: {
      avgWinningTradeDuration: Number,
      maxWinningTradeDuration: Number,
      totalTime: Number,
    },
    loss: {
      avgLosingTradeDuration: Number,
      maxLosingTradeDuration: Number,
      totalTime: Number,
    },
    general: {
      maxDealDuration: Number,
      avgDealDuration: Number,
      dealsPerDay: Number,
      workingTime: Number,
      totalTime: Number,
    },
  },
  chart: [
    {
      realizedProfit: Number,
      buyAndHold: Number,
      equity: Number,
      time: Number,
    },
  ],
})

const botSymbolsStats: Schema<BotSymbolsStats> = new Schema({
  numerical: {
    deals: {
      profit: Number,
      loss: Number,
    },
    general: {
      startBalance: usdAssetNumber,
      netProfit: usdAssetNumber,
      netProfitPerc: Number,
      dailyProfit: usdAssetNumber,
      dailyProfitPerc: Number,
      winRate: Number,
      profitFactor: Number,
      grossProfit: usdAssetNumber,
      grossLoss: usdAssetNumber,
    },
  },
  duration: {
    maxDealDuration: Number,
    avgDealDuration: Number,
    totalTime: Number,
    measuredDeals: Number,
  },
  symbol: String,
})

const liveStats = {
  currentCost: Number,
  maxCost: Number,
  relativeCost: Number,
  relativeCostString: String,
  totalProfit: Number,
  relativeProfit: Number,
  value: Number,
  relativeValue: Number,
  avgDaily: Number,
  avgDailyRelative: Number,
  annualizedReturn: Number,
  tradingTimeString: String,
  tradingTimeNumber: Number,
  dealsTotal: Number,
}

const comboBotSchema: Schema<ComboBotSchema> = new Schema({
  ...botCommon,
  currentBalances: multiAsset,
  initialBalances: multiAsset,
  assets: { used: multiAsset, required: multiAsset },
  usdRate: Map<string, number>,
  lastUsdRate: Map<string, number>,
  lastPrice: Map<string, number>,
  symbol: Map<string, typeof Symbols>,
  settings: comboBotSettings,
  deals: {
    all: Number,
    active: Number,
  },
  usage,
  lastOpenedDeal: Number,
  lastClosedDeal: Number,
  lastOpenedDealPerSymbol: [{ symbol: String, time: Number }],
  lastClosedDealPerSymbol: [{ symbol: String, time: Number }],
  lastClosedDealByTrigger: { sl: Number, loss: Number },
  lastClosedDealByTriggerPerSymbol: [
    { symbol: String, sl: Number, loss: Number },
  ],
  lastPricesPerSymbol: [
    { symbol: String, avg: Number, entry: Number, time: Number },
  ],
  dealsStatsForBot: [
    {
      dealId: String,
      avgPrice: Number,
      usage,
      profit: {
        total: Number,
        totalUsd: Number,
        pureBase: Number,
        pureQuote: Number,
      },
      feePaid: {
        base: Number,
        quote: Number,
      },
      symbol: String,
      currentBalances: asset,
      initialBalances: asset,
      comboTpBase: { type: String, enum: ComboTpBase },
    },
  ],
  dealsReduceForBot: [
    {
      profit: Number,
      profitUsd: Number,
      base: Number,
      quote: Number,
      id: String,
    },
  ],
  hodlIgnoreAt: Boolean,
  indicatorsData: [
    {
      signature: String,
      uuid: String,
      symbol: String,
      status: Boolean,
      statusTo: Number,
      statusSince: Number,
      numberOfSignals: Number,
    },
  ],
  feeBalance: Number,
  // Spec 222: base owed by combo SHORT closes skipped below the venue minimum.
  shortCloseCarry: [{ _id: false, symbol: String, base: Number }],
  stats: botStats,
  symbolStats: [botSymbolsStats],
  resetStatsAfter: Number,
  ignoreStats: Boolean,
  useAssets: Boolean,
  flags: [String],
  // Out-of-band profit corrections already added to `profit` (spec 239).
  profitCorrections: [String],
  action: {
    type: String,
    enum: ActionsEnum,
  },
  liveStats,
})

const dcaBotSchema: Schema<DCABotSchema> = new Schema({
  ...botCommon,
  // Spec 349: base owed by spot SHORT closes skipped below the venue minimum.
  shortCloseCarry: [{ _id: false, symbol: String, base: Number }],
  dealsReduceForBot: [
    {
      profit: Number,
      profitUsd: Number,
      base: Number,
      quote: Number,
      id: String,
    },
  ],
  currentBalances: multiAsset,
  initialBalances: multiAsset,
  assets: { used: multiAsset, required: multiAsset },
  usdRate: Map<string, number>,
  lastUsdRate: Map<string, number>,
  lastPrice: Map<string, number>,
  symbol: Map<string, typeof Symbols>,
  settings: dcaBotSettings,
  deals: {
    all: Number,
    active: Number,
  },
  usage,
  lastOpenedDeal: Number,
  lastClosedDeal: Number,
  lastOpenedDealPerSymbol: [{ symbol: String, time: Number }],
  lastClosedDealPerSymbol: [{ symbol: String, time: Number }],
  lastClosedDealByTrigger: { sl: Number, loss: Number },
  lastClosedDealByTriggerPerSymbol: [
    { symbol: String, sl: Number, loss: Number },
  ],
  lastPricesPerSymbol: [
    { symbol: String, avg: Number, entry: Number, time: Number },
  ],
  hodlIgnoreAt: Boolean,
  indicatorsData: [
    {
      signature: String,
      uuid: String,
      symbol: String,
      status: Boolean,
      statusTo: Number,
      statusSince: Number,
      numberOfSignals: Number,
    },
  ],
  stats: botStats,
  symbolStats: [botSymbolsStats],
  resetStatsAfter: Number,
  ignoreStats: Boolean,
  flags: [String],
  // Out-of-band profit corrections already added to `profit` (spec 239).
  profitCorrections: [String],
  // Spec 408 §4.1: base orders trailing before their deal starts, one per
  // symbol. No default: a bot that never trailed carries no empty array.
  trailEntries: { type: [trailEntrySchema], default: undefined },
  action: {
    type: String,
    enum: ActionsEnum,
  },
  liveStats,
})

const funds = [
  {
    qty: String,
    useLimitPrice: Boolean,
    limitPrice: String,
    asset: String,
    id: String,
    type: {
      type: String,
    },
    // Spec 111: the resting rest of a part-filled base order.
    baseRemainder: Boolean,
    baseTotal: String,
    // Spec 139 §3.3: a single-position entry.
    positionEntry: Boolean,
    // Combo add / reduce funds: position base when the order was sent.
    positionBase: Number,
  },
]

// Add / reduce funds waiting for a price (no exchange order yet).
const fundsTriggers = [
  {
    id: String,
    kind: { type: String, enum: ['add', 'reduce'] },
    triggerPrice: Number,
    direction: { type: String, enum: ['down', 'up'] },
    createdAt: Number,
    settings: Schema.Types.Mixed,
    // Spec 408 §5: trailing add / reduce funds.
    trail: { type: fundsTriggerTrailSchema, default: undefined },
  },
]

const filledFunds = [
  {
    price: Number,
    qty: Number,
    // Spec 165: set on the fill of a base-order remainder (spec 111).
    id: String,
    baseRemainder: Boolean,
  },
]

/**
 * Why a created deal has never opened — see `DealStartBlock` in `types.ts`.
 * `_id: false` because it is a plain value object, not a sub-document.
 */
const startBlocked = {
  type: {
    reason: String,
    subType: String,
    since: Number,
    lastAttempt: Number,
    attempts: Number,
    retryAfter: Number,
    scope: String,
    level: Number,
  },
  _id: false,
  required: false,
}

/**
 * An open deal's order the venue keeps refusing — see `DealOrderBlock` in
 * `types.ts`. Spec 396. A plain value object, not a sub-document.
 */
const orderBlocked = {
  type: {
    reason: String,
    subType: String,
    orderType: String,
    side: String,
    price: Number,
    since: Number,
    lastAttempt: Number,
    attempts: Number,
    levels: [String],
  },
  _id: false,
  required: false,
}

/**
 * A refused trailing take-profit close and its retry — see
 * `TrailingCloseRetry` in `types.ts`. `_id: false` for the same reason as
 * `startBlocked`: a plain value object, not a sub-document.
 */
const trailingClose = {
  type: {
    status: String,
    attempts: Number,
    since: Number,
    lastAttempt: Number,
    nextAttempt: Number,
    reason: String,
    rearmReady: Boolean,
  },
  _id: false,
  required: false,
}

// main-app spec 044 — how the bot funded a deal itself.
const dealFunding = {
  mode: { type: String, enum: BaseFundingEnum },
  virtualEntry: {
    qty: Number,
    price: Number,
    quoteReserved: Number,
    // phase 3: held base backing a long hedge leg's virtual entry
    baseReserved: Number,
  },
  pendingTrade: {
    clientOrderId: String,
    side: String,
    qty: Number,
    at: Number,
  },
  lotIds: [String],
  sourcedByBot: Boolean,
}

// spec 044 §8.4 — funds the deal's unplaced orders still need.
const dealFundingHold = {
  asset: String,
  committed: Number,
  remaining: Number,
}

const dcaDealSchema: Schema<DCADealsSchema> = new Schema({
  // Spec 408 §4.2: DCA levels trailing; nothing for them is on the exchange.
  dcaTrail: { type: dcaTrailSchema, default: undefined },
  dcaChase: { type: dcaChaseSchema, default: undefined },
  // client order ids of chase parts cancelled for a re-price: booked, not a level
  dcaChaseParts: { type: [String], default: undefined },
  // Spec 408: a trailing reduce funds being sent as a chasing limit.
  reduceChase: { type: Schema.Types.Mixed, default: undefined },
  startBlocked,
  orderBlocked,
  trailingClose,
  // Spec 375 §1.5: a refused spot SHORT stop-loss buy-back awaiting its retry.
  slRefusedAt: {
    type: { at: Number, next: Number, attempt: Number },
    _id: false,
    required: false,
  },
  feeSizingFallback,
  closeTrigger: { type: String, enum: DCACloseTriggerEnum },
  // Spec 267: base a short close left unsold (see DCADealsSchema.unsoldBase).
  unsoldBase: Number,
  // Hedge leg start action (spec 044 §8.9): `createDeal` writes it; without
  // it in the schema mongoose dropped it and a hedge DCA leg's deal never
  // reached its funding branch. Same as combo.
  action: { type: String, enum: ActionsEnum },
  flags: [String],
  note: String,
  botId: RequiredString,
  userId: RequiredString,
  status: {
    ...RequiredString,
    enum: DCADealStatusEnum,
  },
  initialBalances: asset,
  currentBalances: asset,
  feeBalance: Number,
  newBalance: Boolean,
  moveSlActivated: Boolean,
  moveSlArmed: Boolean,
  defaultSlArmed: Boolean,
  initialPrice: Number,
  lastPrice: Number,
  profit: profit,
  funding: funding,
  feePaid: {
    base: Number,
    quote: Number,
  },
  feeByAsset: profitByAssets,
  avgPrice: Number,
  displayAvg: Number,
  commission: Number,
  // Close-time cost facts (`DCADealsSchema.slippage` / `feesEstimated`).
  // No defaults: absent means "not recorded", and the API computes it.
  slippage: {
    type: {
      quote: Number,
      bps: Number,
      orders: Number,
      reconstructed: Boolean,
      notional: Number,
    },
    required: false,
    default: undefined,
  },
  feesEstimated: Boolean,
  createTime: Number,
  updateTime: Number,
  closeTime: Number,
  levels: {
    all: Number,
    complete: Number,
  },
  usage,
  assets: {
    used: asset,
    required: asset,
  },
  settings: {
    dcaCondition: { type: String, enum: DCAConditionEnum },
    dcaVolumeBaseOn: String,
    dcaVolumeRequiredChange: String,
    dcaVolumeRequiredChangeRef: String,
    dcaVolumeMaxValue: String,
    baseSlOn: { type: String, enum: BaseSlOnEnum },
    closeByTimer: Boolean,
    closeByTimerValue: Number,
    closeByTimerUnits: { type: String, enum: CooldownUnits },
    dcaCustom: [{ uuid: String, step: String, size: String }],
    dcaIndicatorLevels: [{ orderSize: String, minPercFromLast: String }],
    dcaLevelsCap: Number,
    ordersCount: Number,
    tpPerc: String,
    slPerc: String,
    profitCurrency: {
      type: String,
      enum: BotCurrencyEnum,
    },
    profitSplitBase: String,
    avgPrice: Number,
    baseOrderSize: String,
    baseOrderPrice: String,
    useLimitPrice: Boolean,
    startOrderType: { type: String, enum: OrderTypeEnum },
    volumeScale: String,
    stepScale: String,
    minimumDeviation: String,
    orderSize: String,
    changed: Boolean,
    changedKeys: [String],
    useTp: Boolean,
    useSl: Boolean,
    useDca: Boolean,
    useSmartOrders: Boolean,
    activeOrdersCount: Number,
    orderSizePercQty: Number,
    slChangedByUser: Boolean,
    trailingSl: Boolean,
    moveSL: Boolean,
    moveSLTrigger: String,
    moveSLValue: String,
    moveSLForAll: Boolean,
    dealCloseCondition: { type: String, enum: CloseConditionEnum },
    dealCloseConditionSL: { type: String, enum: CloseConditionEnum },
    trailingTp: Boolean,
    trailingTpPerc: String,
    useMinTP: Boolean,
    minTp: String,
    closeDealType: { type: String, enum: CloseDCATypeEnum },
    closeOrderType: { type: String, enum: OrderTypeEnum },
    dcaByMarket: Boolean,
    dcaExecution: { type: orderExecutionSchema, default: undefined },
    tpExecution: { type: orderExecutionSchema, default: undefined },
    slExecution: { type: orderExecutionSchema, default: undefined },
    orderSizeType: { type: String, enum: OrderSizeTypeEnum },
    useMultiSl: Boolean,
    multiSl: [multiTP],
    useMultiTp: Boolean,
    multiTp: [multiTP],
    step: String,
    futures: Boolean,
    coinm: Boolean,
    marginType: { type: String, enum: BotMarginTypeEnum },
    leverage: Number,
    useFixedTPPrices: Boolean,
    useFixedSLPrices: Boolean,
    fixedTpPrice: String,
    fixedSlPrice: String,
    comboTpBase: { type: String, enum: ComboTpBase },
    comboSmartGridsCount: String,
    comboUseSmartGrids: Boolean,
    comboActiveMinigrids: String,
    useActiveMinigrids: Boolean,
  },
  parentId: String,
  childIds: [RequiredString],
  parent: RequiredBoolean,
  child: RequiredBoolean,
  gridBreakpoints: [
    {
      price: Number,
      displacedPrice: Number,
    },
  ],
  // Spec 264: orders held out of the venue's price band (see core/types.ts).
  heldOrders: {
    type: [
      {
        _id: false,
        side: String,
        price: Number,
        qty: Number,
        typeOrder: String,
        minigridId: String,
        dcaLevel: Number,
        band: Number,
        since: Number,
      },
    ],
    default: undefined,
  },
  // Spec 233: ladder levels the engine will not place (see core/types.ts).
  missedLevels: {
    type: [{ _id: false, level: Number, price: Number, qty: Number }],
    default: undefined,
  },
  // Spec 242: split order / limit close in progress (see core/types.ts).
  executionSplit: { type: Schema.Types.Mixed, default: undefined },
  closeExecution: { type: Schema.Types.Mixed, default: undefined },
  paperContext: Boolean,
  type: { type: String, enum: DCATypeEnum },
  strategy: {
    type: String,
    enum: StrategyEnum,
  },
  exchange: String,
  exchangeUUID: String,
  symbol: { symbol: String, baseAsset: String, quoteAsset: String },
  bestPrice: Number,
  trailingLevel: Number,
  trailingMode: { type: String, enum: TrailingModeEnum },
  stats: {
    drawdownPercent: RequiredNumber,
    runUpPercent: RequiredNumber,
    timeInProfit: RequiredNumber,
    timeInLoss: RequiredNumber,
    trackTime: RequiredNumber,
    timeCountStart: RequiredNumber,
    currentCount: String,
    unrealizedProfit: Number,
    usage: Number,
    maxUsage: Number,
    unrealizedProfitNet: Number,
    unrealizedPercentNet: Number,
    valueUsd: Number,
    updatedAt: Date,
  },
  tpSlTargetFilled: [String],
  tpFilledHistory: [{ qty: Number, price: Number, id: String }],
  tpHistory: [{ qty: Number, price: Number, id: String }],
  // Spec 477: DCA order parts the close booked. Absent on most deals.
  closeBookedParts: {
    type: [{ _id: false, id: String, qty: Number }],
    default: undefined,
  },
  dynamicAr: [{ value: Number, id: String }],
  allowBaseProcess: Boolean,
  pendingAddFunds: funds,
  pendingReduceFunds: funds,
  fundsTriggers,
  // Spec 139: single position.
  positionEntries: Number,
  adoptedIds: [String],
  blockOrders: [
    { price: Number, qty: Number, side: { type: String, enum: SideEnum } },
  ],
  funds: filledFunds,
  reduceFunds: filledFunds,
  cost: Number,
  value: Number,
  size: Number,
  balanceStart: Number,
  isDeleted: Boolean,
  sizes: {
    base: Number,
    dca: [Number],
    origBase: Number,
    origDca: [Number],
    reducedToAvailable: Boolean,
    multiplier: Number,
    multiplierScope: String,
  },
  botFunding: dealFunding,
  fundingHold: dealFundingHold,
  baseFundingBeta: Boolean,
  tags: [String],
  ac: {
    before: Number,
    after: Number,
  },
  fixSize: Number,
  signalOverrides: {
    baseOrderSize: String,
    tpPerc: String,
    slPerc: String,
    tpPrice: String,
    slPrice: String,
  },
  orderSizeType: String,
  enterMarketPrice: Boolean,
  eightySent: Number,
  hundredSent: Number,
  sellRemainder: Boolean,
  parentBotId: String,
  ...CreatedUpdated,
})

const comboDealSchema: Schema<ComboDealsSchema> = new Schema({
  comboTrail: { type: comboTrailSchema, default: undefined },
  gridTpHold: Number,
  startBlocked,
  orderBlocked,
  // Combo inherits the trail, and the retry with it, through the DCA mixin.
  trailingClose,
  feeSizingFallback,
  closeTrigger: { type: String, enum: DCACloseTriggerEnum },
  unsoldBase: Number,
  action: { type: String, enum: ActionsEnum },
  note: String,
  botId: RequiredString,
  userId: RequiredString,
  status: {
    ...RequiredString,
    enum: DCADealStatusEnum,
  },
  initialBalances: asset,
  currentBalances: asset,
  feeBalance: Number,
  newBalance: Boolean,
  moveSlActivated: Boolean,
  moveSlArmed: Boolean,
  defaultSlArmed: Boolean,
  initialPrice: Number,
  lastPrice: Number,
  profit: profit,
  funding: funding,
  feePaid: {
    base: Number,
    quote: Number,
  },
  feeByAsset: profitByAssets,
  avgPrice: Number,
  displayAvg: Number,
  commission: Number,
  // Close-time cost facts (`DCADealsSchema.slippage` / `feesEstimated`).
  // No defaults: absent means "not recorded", and the API computes it.
  slippage: {
    type: {
      quote: Number,
      bps: Number,
      orders: Number,
      reconstructed: Boolean,
      notional: Number,
    },
    required: false,
    default: undefined,
  },
  feesEstimated: Boolean,
  createTime: Number,
  updateTime: Number,
  closeTime: Number,
  levels: {
    all: Number,
    complete: Number,
  },
  usage,
  assets: {
    used: asset,
    required: asset,
  },
  settings: {
    dcaCondition: { type: String, enum: DCAConditionEnum },
    dcaVolumeBaseOn: String,
    dcaVolumeRequiredChange: String,
    dcaVolumeRequiredChangeRef: String,
    dcaVolumeMaxValue: String,
    baseSlOn: { type: String, enum: BaseSlOnEnum },
    closeByTimer: Boolean,
    closeByTimerValue: Number,
    closeByTimerUnits: { type: String, enum: CooldownUnits },
    dcaCustom: [{ uuid: String, step: String, size: String }],
    dcaIndicatorLevels: [{ orderSize: String, minPercFromLast: String }],
    ordersCount: Number,
    tpPerc: String,
    slPerc: String,
    profitCurrency: {
      type: String,
      enum: BotCurrencyEnum,
    },
    avgPrice: Number,
    baseOrderSize: String,
    baseOrderPrice: String,
    useLimitPrice: Boolean,
    startOrderType: { type: String, enum: OrderTypeEnum },
    volumeScale: String,
    stepScale: String,
    orderSize: String,
    changed: Boolean,
    changedKeys: [String],
    useTp: Boolean,
    useSl: Boolean,
    useDca: Boolean,
    useSmartOrders: Boolean,
    activeOrdersCount: Number,
    orderSizePercQty: Number,
    slChangedByUser: Boolean,
    trailingSl: Boolean,
    moveSL: Boolean,
    moveSLTrigger: String,
    moveSLValue: String,
    moveSLForAll: Boolean,
    dealCloseCondition: { type: String, enum: CloseConditionEnum },
    dealCloseConditionSL: { type: String, enum: CloseConditionEnum },
    trailingTp: Boolean,
    trailingTpPerc: String,
    useMinTP: Boolean,
    minTp: String,
    closeDealType: { type: String, enum: CloseDCATypeEnum },
    orderSizeType: { type: String, enum: OrderSizeTypeEnum },
    useMultiSl: Boolean,
    multiSl: [multiTP],
    useMultiTp: Boolean,
    multiTp: [multiTP],
    step: String,
    futures: Boolean,
    coinm: Boolean,
    marginType: { type: String, enum: BotMarginTypeEnum },
    leverage: Number,
    gridLevel: String,
    feeOrder: Boolean,
    updatedComboAdjustments: Boolean,
    comboTpBase: { type: String, enum: ComboTpBase },
    comboSmartGridsCount: String,
    comboUseSmartGrids: Boolean,
    comboActiveMinigrids: String,
    useActiveMinigrids: Boolean,
    dcaByMarket: Boolean,
  },
  // Spec 264: orders held out of the venue's price band (see core/types.ts).
  heldOrders: {
    type: [
      {
        _id: false,
        side: String,
        price: Number,
        qty: Number,
        typeOrder: String,
        minigridId: String,
        dcaLevel: Number,
        band: Number,
        since: Number,
      },
    ],
    default: undefined,
  },
  gridBreakpoints: [
    {
      price: Number,
      displacedPrice: Number,
    },
  ],
  // Spec 242: limit close in progress (see core/types.ts).
  executionSplit: { type: Schema.Types.Mixed, default: undefined },
  closeExecution: { type: Schema.Types.Mixed, default: undefined },
  paperContext: Boolean,
  strategy: {
    type: String,
    enum: StrategyEnum,
  },
  exchange: String,
  exchangeUUID: String,
  symbol: { symbol: String, baseAsset: String, quoteAsset: String },
  stats: {
    drawdownPercent: RequiredNumber,
    runUpPercent: RequiredNumber,
    timeInProfit: RequiredNumber,
    timeInLoss: RequiredNumber,
    trackTime: RequiredNumber,
    timeCountStart: RequiredNumber,
    currentCount: String,
    unrealizedProfit: Number,
    usage: Number,
    maxUsage: Number,
    unrealizedProfitNet: Number,
    unrealizedPercentNet: Number,
    valueUsd: Number,
    updatedAt: Date,
  },
  lastFilledLevel: Number,
  totalAssetAmount: Number,
  allowBaseProcess: Boolean,
  ignoreLevels: [Number],
  cost: Number,
  value: Number,
  size: Number,
  balanceStart: Number,
  transactions: {
    buy: Number,
    sell: Number,
  },
  sizes: {
    base: Number,
    dca: [Number],
    origBase: Number,
    origDca: [Number],
    multiplier: Number,
    multiplierScope: String,
    // Combo add / reduce funds: per-level base offsets (main-app spec 047).
    fundsDca: [Number],
    fundsDcaHeld: [Number],
  },
  // Combo add / reduce funds (same shapes as the DCA deal).
  pendingAddFunds: funds,
  pendingReduceFunds: funds,
  funds: filledFunds,
  reduceFunds: filledFunds,
  fundsScale: [{ id: String, k: Number, time: Number }],
  comboFundsRebuild: String,
  comboFundsRequest: {
    type: new Schema(
      {
        id: String,
        clientOrderId: String,
        direction: String,
        positionBase: Number,
        k: Number,
      },
      { _id: false },
    ),
    default: undefined,
  },
  botFunding: dealFunding,
  fundingHold: dealFundingHold,
  baseFundingBeta: Boolean,
  tags: [String],
  flags: [String],
  ac: {
    before: Number,
    after: Number,
  },
  fixSize: Number,
  signalOverrides: {
    baseOrderSize: String,
    tpPerc: String,
    slPerc: String,
    tpPrice: String,
    slPrice: String,
  },
  fullFee: Number,
  eightySent: Number,
  hundredSent: Number,
  sellRemainder: Boolean,
  parentBotId: String,
  ...CreatedUpdated,
})

const comboProfitSchema: Schema<ComboProfitSchema> = new Schema({
  botId: RequiredString,
  userId: RequiredString,
  profit: {
    total: RequiredNumber,
    totalUsd: RequiredNumber,
  },
  updateTime: RequiredNumber,
  paperContext: RequiredBoolean,
  isDeleted: Boolean,
  ...CreatedUpdated,
})

const splitSchema = new Schema({
  d: String,
  h: String,
  min: String,
  s: String,
})

const backtestConfig: Schema<BacktestingSettings> = new Schema({
  userFee: String,
  slippage: String,
  firstDataTime: Number,
  lastDataTime: Number,
  RFR: String,
  MAR: String,
  usage: String,
  pair: String,
  multiIdependent: Boolean,
  multiCombined: Boolean,
})

const symbolStats: Schema<SymbolStats> = new Schema({
  pair: String,
  deals: {
    profit: Number,
    loss: Number,
    open: Number,
  },
  netProfit: { total: Number, totalUsd: Number, perc: Number },
  dailyReturn: { total: Number, totalUsd: Number, perc: Number },
  profitAsset: String,
  winRate: Number,
  profitFactor: String,
  maxDealDuration: splitSchema,
  avgDealDuration: splitSchema,
})

const periodicStats: Schema<PeriodicStats> = new Schema({
  deals: {
    profit: Number,
    loss: Number,
  },
  period: String,
  startTime: Number,
  netResult: Number,
  drawdown: Number,
  runup: Number,
})

const returnStatsShape = { n: Number, mean: Number, sd: Number }

const dealStatsSchema: Schema<DealStats> = new Schema(
  {
    closed: Number,
    winners: Number,
    mean: Number,
    sd: Number,
    min: Number,
    max: Number,
    p5: Number,
    p25: Number,
    p50: Number,
    p75: Number,
    p95: Number,
    histogram: { from: Number, step: Number, counts: [Number] },
    duration: { mean: Number, p50: Number, p95: Number, max: Number },
  },
  { _id: false },
)

const randomEdgeSchema: Schema<RandomEdge> = new Schema(
  {
    time: Number,
    strategy: returnStatsShape,
    random: returnStatsShape,
    t: Number,
    verdict: String,
  },
  { _id: false },
)

const backtestRequest: Schema<BacktestRequestSchema> = new Schema({
  cost: Number,
  symbols: [
    {
      pair: String,
      baseAsset: String,
      quoteAsset: String,
    },
  ],
  exchange: { type: String, enum: ExchangeEnum },
  exchangeUUID: String,
  userId: String,
  status: { type: String, enum: BacktestRequestStatus },
  statusReason: String,
  backtestId: String,
  type: { type: String, enum: BotType },
  payload: Schema.Types.Mixed,
  statusHistory: [
    {
      status: { type: String, enum: BacktestRequestStatus },
      time: Number,
    },
  ],
  restarts: Number,
  ...CreatedUpdated,
})

const backtestFinancial = {
  netProfitTotal: Number,
  netProfitTotalUsd: Number,
  grossProfit: Number,
  grossProfitUsd: Number,
  grossLoss: Number,
  grossLossUsd: Number,
  avgGrossProfit: Number,
  avgGrossProfitUsd: Number,
  avgGrossLoss: Number,
  avgGrossLossUsd: Number,
  avgNetProfit: Number,
  avgNetProfitUsd: Number,
  avgNetDaily: Number,
  avgNetDailyUsd: Number,
  unrealizedPnL: Number,
  unrealizedPnLUsd: Number,
  unrealizedPnLPerc: Number,
  maxDealProfit: Number,
  maxDealLoss: Number,
  maxDealProfitUsd: Number,
  maxDealLossUsd: Number,
  maxRunUp: Number,
  maxRunUpUsd: Number,
  maxDrawDown: Number,
  maxDrawDownUsd: Number,
  maxDrawDownEquityUsd: Number,
  maxDrawDownEquityPerc: Number,
  netProfitTotalPerc: Number,
  grossProfitPerc: Number,
  grossLossPerc: Number,
  avgGrossProfitPerc: Number,
  avgGrossLossPerc: Number,
  avgNetProfitPerc: Number,
  avgNetDailyPerc: Number,
  annualizedReturn: Schema.Types.Mixed,
  maxDealProfitPerc: Number,
  maxDealLossPerc: Number,
  maxRunUpPerc: Number,
  maxDrawDownPerc: Number,
  initialBalanceUsd: Number,
  stDevWinningTrade: Number,
  stDevLosingTrade: Number,
  stDownDevLosingTrade: Number,
  unrealizedUsage: Number,
}

const backtestDuration = {
  avgDealDuration: Number,
  avgSplitDealDuration: splitSchema,
  firstDataTime: Number,
  lastDataTime: Number,
  loadingDataTime: Number,
  processingDataTime: Number,
  botWorkingTime: splitSchema,
  botWorkingTimeNumber: Number,
  maxDealDuration: splitSchema,
  maxDealDurationTime: Number,
  periodName: String,
  avgWinningTrade: Number,
  maxWinningTrade: Number,
  avgLosingTrade: Number,
  maxLosingTrade: Number,
}

const backtestUsage = {
  maxTheoreticalUsage: Number,
  maxRealUsage: Number,
  avgRealUsage: Number,
  maxTheoreticalUsageWithRate: Number,
}

const backtestNumerical = {
  all: Number,
  profit: Number,
  loss: Number,
  open: Number,
  closed: Number,
  maxConsecutiveWins: Number,
  maxConsecutiveLosses: Number,
  maxDCATriggered: Number,
  avgDCATriggered: Number,
  dealsPerDay: Number,
  coveredPriceDeviation: Number,
  actualPriceDeviation: Number,
  liquidationEvents: Number,
  confidenceGrade: String,
  dealsForConfidenceGrade: Number,
  priceDeviation: Number,
}

const backtestRatios = {
  profitFactor: Number,
  profitByPeriod: [Number],
  buyAndHold: {
    value: Number,
    valueUsd: Number,
    perc: Number,
  },
  periodRatio: Number,
  sharpe: Number,
  sortino: Number,
  cwr: Number,
}

/** See `BacktestResultSource`. */
const backtestResultSource = {
  kind: String,
  id: String,
  variant: String,
  status: String,
  progress: Number,
}

const backtestCommon = {
  noData: Boolean,
  serverSide: Boolean,
  source: backtestResultSource,
  maxLeverage: Number,
  financial: backtestFinancial,
  duration: backtestDuration,
  usage: backtestUsage,
  numerical: backtestNumerical,
  ratios: backtestRatios,
  interval: { type: String, enum: ExchangeIntervals },
  quoteRate: Number,
  symbol: String,
  baseAsset: String,
  quoteAsset: String,
  userId: String,
  time: Number,
  exchange: { type: String, enum: ExchangeEnum },
  exchangeUUID: String,
  savePermanent: Boolean,
  shareId: String,
  value: Number,
  archive: Boolean,
  sent: Boolean,
  config: backtestConfig,
  note: String,
  multi: Boolean,
  multiPairs: Number,
  symbolStats: [symbolStats],
  periodicStats: [periodicStats],
  dealStats: dealStatsSchema,
  randomEdge: randomEdgeSchema,
  messages: [String],
}

const dcaBacktestingResult: Schema<DCABacktestingResult> = new Schema({
  ...backtestCommon,
  settings: dcaBotSettings,
  ...CreatedUpdated,
})

const comboBacktestingResult: Schema<ComboBacktestingResult> = new Schema({
  ...backtestCommon,
  settings: comboBotSettings,
  ...CreatedUpdated,
})

const hedgeBacktestCommon = {
  noData: Boolean,
  maxLeverage: Number,
  financial: backtestFinancial,
  duration: backtestDuration,
  usage: backtestUsage,
  numerical: backtestNumerical,
  ratios: backtestRatios,
  interval: { type: String, enum: ExchangeIntervals },
  quoteRate: Number,
  precision: Number,
  shared: Boolean,
  multi: Boolean,
  multiPairs: Number,
  symbolStats: [symbolStats],
  periodicStats: [periodicStats],
  dealStats: dealStatsSchema,
  messages: [String],
}

const hedgeBacktestSide = {
  symbol: String,
  baseAsset: String,
  quoteAsset: String,
  exchange: { type: String, enum: ExchangeEnum },
  exchangeUUID: String,
  duration: backtestDuration,
}

const hedgeComboBacktestingResult: Schema<HedgeComboBacktestingResult> =
  new Schema({
    serverSide: Boolean,
    hedgeResult: {
      financial: backtestFinancial,
      duration: backtestDuration,
      usage: backtestUsage,
      numerical: backtestNumerical,
      ratios: backtestRatios,
    },
    longResult: hedgeBacktestCommon,
    shortResult: hedgeBacktestCommon,
    long: { ...hedgeBacktestSide, settings: comboBotSettings },
    short: { ...hedgeBacktestSide, settings: comboBotSettings },
    userId: String,
    time: Number,
    savePermanent: Boolean,
    shareId: String,
    archive: Boolean,
    sent: Boolean,
    config: backtestConfig,
    note: String,
    ...CreatedUpdated,
  })

const hedgeDCABacktestingResult: Schema<HedgeDCABacktestingResult> = new Schema(
  {
    serverSide: Boolean,
    hedgeResult: {
      financial: backtestFinancial,
      duration: backtestDuration,
      usage: backtestUsage,
      numerical: backtestNumerical,
      ratios: backtestRatios,
    },
    longResult: hedgeBacktestCommon,
    shortResult: hedgeBacktestCommon,
    long: { ...hedgeBacktestSide, settings: dcaBotSettings },
    short: { ...hedgeBacktestSide, settings: dcaBotSettings },
    userId: String,
    time: Number,
    savePermanent: Boolean,
    shareId: String,
    archive: Boolean,
    sent: Boolean,
    config: backtestConfig,
    note: String,
    ...CreatedUpdated,
  },
)

const gridBacktestingResult: Schema<GRIDBacktestingResult> = new Schema({
  noData: Boolean,
  serverSide: Boolean,
  firstUsdRate: Number,
  lastUsdRate: Number,
  financial: {
    profitTotal: String,
    profitTotalUsd: Number,
    budgetUsd: Number,
    avgNetDaily: String,
    avgNetDailyUsd: Number,
    avgTransactionProfit: String,
    avgTransactionProfitUsd: Number,
    initialBalances: String,
    initialBalancesUsd: Number,
    currentBalances: String,
    currentBalancesUsd: Number,
    valueChange: String,
    valueChangeUsd: Number,
    startPrice: String,
    lastPrice: String,
    breakevenPrice: Number,
    initialBalancesByAsset: {
      base: String,
      quote: String,
    },
    currentBalancesByAsset: {
      base: String,
      quote: String,
    },
    profitTotalPerc: Number,
    freeProfitTotal: Number,
    freeProfitTotalUsd: Number,
    avgNetDailyPerc: Number,
    annualizedReturn: Schema.Types.Mixed,
    valueChangePerc: Number,
    avgTransactionProfitPerc: Number,
  },
  duration: {
    firstDataTime: Number,
    lastDataTime: Number,
    loadingDataTime: Number,
    processingDataTime: Number,
    botWorkingTime: splitSchema,
    periodName: String,
    botWorkingTimeNumber: Number,
  },
  numerical: {
    all: Number,
    transactionsPerDay: Number,
    buy: Number,
    sell: Number,
  },
  ratios: {
    profitByPeriod: [Number],
    buyAndHold: {
      value: Number,
      valueUsd: Number,
      perc: Number,
    },
    periodRatio: Number,
    sharpe: Number,
    sortino: Number,
    cwr: Number,
  },
  interval: { type: String, enum: ExchangeIntervals },
  quoteRate: Number,
  symbol: String,
  baseAsset: String,
  quoteAsset: String,
  userId: String,
  time: Number,
  settings: botSettings,
  exchange: { type: String, enum: ExchangeEnum },
  exchangeUUID: String,
  savePermanent: Boolean,
  shareId: String,
  position: {
    count: Number,
    qty: Number,
    price: Number,
    side: String,
    pnl: {
      value: Number,
      perc: Number,
    },
  },
  value: Number,
  archive: Boolean,
  sent: Boolean,
  config: backtestConfig,
  note: String,
  ...CreatedUpdated,
})

const userPeriod: Schema<UserPeriod> = new Schema({
  name: String,
  from: Number,
  to: Number,
  userId: String,
  uuid: String,
  ...CreatedUpdated,
})

const paperOrders = new Schema({
  amount: Number,
  filledAmount: Number,
  filledQuoteAmount: Number,
  quoteAmount: Number,
  price: Number,
  avgFilledPrice: Number,
  fee: Number,
  feePerc: Number,
  symbol: String,
  user: Schema.Types.Mixed,
  exchange: String,
  status: String,
  type: String,
  side: String,
  externalId: String,
  createdAt: Date,
  updatedAt: Date,
  reduceOnly: Boolean,
  positionSide: String,
})

const paperPositions = new Schema({
  _id: String,
  symbol: String,
  margin: Number,
  entryPrice: Number,
  closePrice: Number,
  liquidationPrice: Number,
  positionSide: String,
  positionAmt: Number,
  user: Schema.Types.Mixed,
  exchange: String,
  createdAt: Date,
  updatedAt: Date,
  id: String,
  status: String,
  profit: Number,
  fee: Number,
  leverage: Number,
  uuid: String,
})

const paperUser = new Schema({
  key: String,
  secret: String,
  username: String,
  takerFee: Number,
  makerFee: Number,
})

const comboMinigrid = new Schema<ComboMinigridSchema>({
  botId: String,
  userId: String,
  dealId: String,
  dcaOrderId: String,
  grids: { buy: Number, sell: Number },
  status: { type: String, enum: ComboMinigridStatusEnum },
  initialBalances: asset,
  currentBalances: asset,
  initialPrice: Number,
  realInitialPrice: Number,
  lastPrice: Number,
  lastSide: String,
  profit: {
    total: Number,
    totalUsd: Number,
    pureBase: Number,
    pureQuote: Number,
  },
  feeByAsset: profitByAssets,
  feePaid: {
    base: Number,
    quote: Number,
  },
  avgPrice: Number,
  createTime: Number,
  updateTime: Number,
  closeTime: Number,
  assets: { used: asset, required: asset },
  paperContext: Boolean,
  exchange: String,
  exchangeUUID: String,
  symbol: {
    symbol: String,
    baseAsset: String,
    quoteAsset: String,
  },
  settings: {
    topPrice: Number,
    lowPrice: Number,
    levels: Number,
    budget: Number,
    sellDisplacement: Number,
    profitCurrency: String,
    orderFixedIn: String,
  },
  transactions: {
    buy: Number,
    sell: Number,
  },
  lockClose: Boolean,
  appliedFundsScale: [String],
  closeReason: String,
  ...CreatedUpdated,
})
const paperHedge = new Schema({
  user: Schema.Types.Mixed,
})

const paperLeverage = new Schema({
  user: Schema.Types.Mixed,
})

const paperWallets = new Schema({
  user: Schema.Types.Mixed,
  asset: String,
  free: Number,
  locked: Number,
})

const paperTrades = new Schema({
  order: Schema.Types.Mixed,
})

const storeFilesSchema = new Schema<StoreFilesSchema>({
  userId: String,
  fileName: String,
  size: Number,
  path: String,
  meta: Schema.Types.Mixed,
  ...CreatedUpdated,
})

const userProfitByHour = new Schema<UserProfitByHour>({
  userId: String,
  time: Number,
  profitUsd: Number,
  botType: { type: String, enum: BotType },
  terminal: Boolean,
  paperContext: Boolean,
  exchangeUUID: String,
  profitFiat: { type: Map, of: Number },
  profitFiatUsd: { type: Map, of: Number },
  ...CreatedUpdated,
})

const fxRateDaySchema = new Schema<FxRateDaySchema>({
  day: RequiredNumber,
  rates: { type: Map, of: Number },
  source: String,
  ...CreatedUpdated,
})

const migrationSchema = new Schema<MigrationSchema>({
  version: RequiredNumber,
  ...CreatedUpdated,
})

const globalVariablesSchema = new Schema<GlobalVariablesSchema>({
  name: RequiredString,
  type: {
    type: String,
    enum: GlobalVariablesTypeEnum,
    required: true,
  },
  value: Schema.Types.Mixed,
  botAmount: { type: Number, default: 0 },
  userId: RequiredString,
  ...CreatedUpdated,
})

// Spec 404: a user's coin list; `role: blacklist` refuses new deals on its coins.
const coinListSchema = new Schema<CoinListSchema>({
  userId: RequiredString,
  name: RequiredString,
  role: { type: String, enum: ['blacklist', null], default: null },
  source: { type: String, enum: ['manual', 'screener', 'builtin'] },
  quote: { type: String, default: null },
  version: { type: Number, default: 0 },
  pending: {
    type: new Schema(
      { coins: [String], quote: String, at: Date },
      { _id: false },
    ),
    default: null,
  },
  coins: {
    type: [{ asset: String, addedAt: Date }],
    _id: false,
    default: [],
  },
  ...CreatedUpdated,
})

// Spec 424: a user's dashboards, one doc per persisted dashboard store.
const userDashboardSchema = new Schema<UserDashboardSchema>({
  userId: RequiredString,
  key: RequiredString,
  value: { type: String, default: null },
  version: { type: Number, default: 0 },
  clearedAt: { type: Date, default: null },
  ...CreatedUpdated,
})

const hedgeComboBotSchema = new Schema<HedgeBotSchema>({
  share: Boolean,
  shareId: String,
  paperContext: Boolean,
  profitByAssets,
  showErrorWarning: Boolean,
  status: { type: String, enum: BotStatusEnum },
  statusReason: String,
  userId: String,
  uuid: String,
  // Spec 580 (main-app): see botCommon.
  webhookSecret: { type: String, select: false },
  webhookSecretRequired: Boolean,
  workingShift,
  profit,
  symbol: Map<string, typeof Symbols>,
  stats: botStats,
  symbolStats: botSymbolsStats,
  flags: [String],
  bots: [{ type: Schema.Types.ObjectId, ref: collections.comboBot }],
  initialBalances: {
    long: multiAsset,
    short: multiAsset,
  },
  currentBalances: {
    long: multiAsset,
    short: multiAsset,
  },
  assets: {
    long: {
      used: multiAsset,
      required: multiAsset,
    },
    short: {
      used: multiAsset,
      required: multiAsset,
    },
  },
  isDeleted: Boolean,
  deleteTime: Number,
  sharedSettings: {
    useTp: Boolean,
    useSl: Boolean,
    slPerc: String,
    tpPerc: String,
    comboSlLimit: Boolean,
    comboTpLimit: Boolean,
    comboTpBase: { type: String, enum: ComboTpBase },
    dealCloseConditionSL: { type: String, enum: CloseConditionEnum },
    dealCloseCondition: { type: String, enum: CloseConditionEnum },
  },
  cost: Number,
  ...CreatedUpdated,
})

const hedgeDcaBotSchema = new Schema<HedgeBotSchema>({
  paperContext: Boolean,
  profitByAssets,
  showErrorWarning: Boolean,
  status: { type: String, enum: BotStatusEnum },
  statusReason: String,
  userId: String,
  uuid: String,
  // Spec 580 (main-app): see botCommon.
  webhookSecret: { type: String, select: false },
  webhookSecretRequired: Boolean,
  workingShift,
  profit,
  symbol: Map<string, typeof Symbols>,
  stats: botStats,
  symbolStats: botSymbolsStats,
  flags: [String],
  bots: [{ type: Schema.Types.ObjectId, ref: collections.dcaBot }],
  initialBalances: {
    long: multiAsset,
    short: multiAsset,
  },
  currentBalances: {
    long: multiAsset,
    short: multiAsset,
  },
  assets: {
    long: {
      used: multiAsset,
      required: multiAsset,
    },
    short: {
      used: multiAsset,
      required: multiAsset,
    },
  },
  isDeleted: Boolean,
  deleteTime: Number,
  sharedSettings: {
    useTp: Boolean,
    useSl: Boolean,
    slPerc: String,
    tpPerc: String,
    comboSlLimit: Boolean,
    comboTpLimit: Boolean,
    comboTpBase: { type: String, enum: ComboTpBase },
    dealCloseConditionSL: { type: String, enum: CloseConditionEnum },
  },
  cost: Number,
  // Spec 347: `signal` = a Signal Bot container.
  kind: { type: String, enum: ['hedge', 'signal'] },
  signalSettings: {
    allowShort: Boolean,
    openOnReconcile: Boolean,
    reverseOnOpposite: Boolean,
    maxSignalAgeSec: Number,
    sizeFromSignal: Boolean,
    pairsFromSignal: Boolean,
    quoteFilter: [String],
    allowPairs: [String],
    blockPairs: [String],
    closeExecution: { type: orderExecutionSchema, default: undefined },
  },
  // Spec 347: the Signal Bot's webhook secret, encrypted at rest
  // (`utils/crypto` encrypt). Never selected unless asked for by name.
  signalSecret: { type: String, select: false },
  lastSignal: {
    at: Number,
    outcome: String,
    reason: String,
    symbol: String,
  },
  unreadProblems: Number,
  // When `status` last changed (ms); dates a Signal Bot leg's failed start.
  statusAt: Number,
  ...CreatedUpdated,
})

/** Spec 347: one row per Signal Bot signal, kept 30 days. */
const signalLog = new Schema<SignalLogSchema>({
  botId: String,
  userId: String,
  paperContext: Boolean,
  symbol: String,
  mode: String,
  action: String,
  signalId: String,
  payloadSummary: String,
  plan: [String],
  outcome: String,
  reason: String,
  receivedAt: Number,
  finishedAt: Number,
  rawPayload: String,
  signalAt: Number,
  lagMs: Number,
  dealIds: [String],
  test: Boolean,
  expireAt: Date,
  ...CreatedUpdated,
})

const brokerCodes = new Schema<BrokerCodesSchema>({
  exchange: {
    type: String,
    enum: ExchangeEnum,
  },
  zone: {
    type: String,
    default: null,
    sparse: true,
  },
  code: String,
})

const streamWatchdogConfig = new Schema<StreamWatchdogConfigSchema>({
  status: { type: String, enum: StreamWatchdogConfigStatusEnum },
  type: { type: String, enum: StreamWatchdogConfigTypeEnum },
  ...CreatedUpdated,
})

/** Portfolio-snapshot Mongo TTL in seconds. Env-driven (SNAPSHOT_MONGO_TTL_DAYS,
 *  default 365d): cloud sets a thin buffer (e.g. 7) once the ClickHouse mirror
 *  serves long history; self-hosted / unset keeps the full 12 months in Mongo. */
export const snapshotMongoTtlSeconds = (): number => {
  const days = Number(process.env.SNAPSHOT_MONGO_TTL_DAYS)
  const safe = Number.isFinite(days) && days > 0 ? days : 365
  return Math.round(safe * 24 * 3600)
}

/**
 * Main-app spec 580: a bot created from now on requires its webhook secret.
 * The secret is sealed in the local at-rest form here (the bot id is known,
 * but the host sealer is async and not reachable from the schema module); the
 * first read upgrades it, as the Signal Bot secret does. A document that
 * already carries a secret (an import of a sealed value) is left alone.
 */
function requireWebhookSecretOnCreate(this: {
  isNew: boolean
  webhookSecret?: string
  webhookSecretRequired?: boolean
}) {
  if (!this.isNew || this.webhookSecret) return
  this.webhookSecretRequired = true
  this.webhookSecret = encrypt(
    randomBytes(30).toString('base64url').slice(0, 40),
  )
}
for (const s of [
  dcaBotSchema,
  comboBotSchema,
  hedgeComboBotSchema,
  hedgeDcaBotSchema,
] as unknown as Schema[]) {
  s.pre('validate', requireWebhookSecretOnCreate)
}

export const registerIndexes = () => {
  // Session lookup: every authenticated request finds its user by
  // `tokens.token`. Sparse: a user holding no session is not in it.
  userSchema.index({ 'tokens.token': 1 }, { sparse: true })
  // Session lookup by token hash (utils/sessionTokenHash.ts). Sparse: a user
  // with no hashed session is not in it.
  userSchema.index({ 'tokens.tokenHash': 1 }, { sparse: true })

  brokerCodes.index({ exchange: 1, zone: 1 }, { unique: true })

  // Spec 404: one name per user; the engine reads the blacklist by (userId, role).
  coinListSchema.index({ userId: 1, name: 1 }, { unique: true })
  coinListSchema.index({ userId: 1, role: 1 })
  coinListSchema.index({ role: 1 })
  // Spec 424: one doc per (user, dashboard store).
  userDashboardSchema.index({ userId: 1, key: 1 }, { unique: true })
  // Spec 424: the invariant sentinel's walk over docs no one saved lately.
  userDashboardSchema.index({ updated: 1, userId: 1 })
  // Spec 406: the bots that follow a list (sparse: most bots follow none).
  dcaBotSchema.index({ 'pairSource.listId': 1 }, { sparse: true })
  comboBotSchema.index({ 'pairSource.listId': 1 }, { sparse: true })
  // Spec 408: bots holding a trailing base order. Sparse because only those
  // few bots have `trailEntries` items: every other bot stays out of the
  // index, so it stays small and the invariant sentinel's §10.2 / §10.3 scan
  // (`find({'trailEntries.symbol': {$exists: true}})`) reads only them.
  dcaBotSchema.index({ 'trailEntries.symbol': 1 }, { sparse: true })
  // Spec 419: bots with an indicator that reads another pair or exchange.
  // Sparse for the same reason: few bots set a source, and the invariant
  // sentinel's 419 pack (`find({'settings.indicators.sourceSymbol' |
  // 'settings.indicators.sourceExchange': {$exists: true}})`) reads only them.
  dcaBotSchema.index(
    { 'settings.indicators.sourceSymbol': 1 },
    { sparse: true },
  )
  comboBotSchema.index(
    { 'settings.indicators.sourceSymbol': 1 },
    { sparse: true },
  )
  dcaBotSchema.index(
    { 'settings.indicators.sourceExchange': 1 },
    { sparse: true },
  )
  comboBotSchema.index(
    { 'settings.indicators.sourceExchange': 1 },
    { sparse: true },
  )

  reconcileSweepSchema.index({ created: -1 })
  reconcileSweepSchema.index({ exchangeUUID: 1, created: -1 })
  // Retain ~90 days of catches; bounds growth without manual cleanup.
  reconcileSweepSchema.index({ created: 1 }, { expireAfterSeconds: 7776000 })

  overCloseGuardSchema.index({ dealId: 1 })
  // Retain ~90 days; the sentinel reads the last day by _id.
  overCloseGuardSchema.index({ created: 1 }, { expireAfterSeconds: 7776000 })

  fundingLotSchema.index({ dealId: 1 })
  fundingLotSchema.index({ userId: 1, exchangeUUID: 1, asset: 1, remaining: 1 })
  fundingLotSchema.index({ clientOrderId: 1 }, { unique: true })

  quantRulesEventSchema.index({ userId: 1, created: -1 })
  quantRulesEventSchema.index({ until: -1 })
  // Retain ~90 days of cooldown events; bounds growth without manual cleanup.
  quantRulesEventSchema.index({ created: 1 }, { expireAfterSeconds: 7776000 })

  userProfitByHour.index({ userId: 1 })

  fxRateDaySchema.index({ day: 1 }, { unique: true })

  backtestRequest.index({ userid: 1 })

  storeFilesSchema.index({ userId: 1 })

  botEventSchema.index({ botId: 1 })

  changeTrailSchema.index({ botId: 1, created: -1 })
  changeTrailSchema.index({ dealId: 1, created: -1 })
  changeTrailSchema.index({ created: 1 }, { expireAfterSeconds: 31536000 }) // 365d

  // TTL indexes (created on prod 2026-07-03; replace the weekly cleanDb
  // age-deletes). Expiry now runs continuously instead of a weekly bulk delete.
  botEventSchema.index({ created: 1 }, { expireAfterSeconds: 2592000 }) // 30d
  rateSchema.index({ created: 1 }, { expireAfterSeconds: 2592000 }) // 30d
  // Portfolio snapshots. Retention is env-driven (SNAPSHOT_MONGO_TTL_DAYS,
  // default 365) so cloud — which mirrors the long history to ClickHouse — can
  // set a thin 7-day hot buffer, while self-hosted (flag unset) keeps the full
  // 12 months in Mongo. NOTE: mongoose does NOT alter an existing TTL index's
  // expireAfterSeconds; a change here needs the collMod migration to converge a
  // deployed collection (phase4-snapshots-clickhouse.md §8).
  snapshotsSchema.index(
    { created: 1 },
    { expireAfterSeconds: snapshotMongoTtlSeconds() },
  )

  balancesSchema.index({ userId: 1 })
  // Every balance write (bot fills, snapshot refresh, zero-out) filters on
  // {userId, exchangeUUID, asset}; with only the userId index each such op
  // scans every doc the user owns (1.5k+ for dust-heavy accounts).
  balancesSchema.index({ userId: 1, exchangeUUID: 1, asset: 1 })
  // One row per connection and asset. Every insert site upserts on exactly
  // these three fields after a read that found nothing; concurrent refreshes
  // of one connection (adding an exchange starts several) all read "nothing"
  // and, without a unique index, each inserted its own row. Later writes
  // reach only the first, and Portfolio kept summing the stale copies. With
  // this index the server retries the losing upsert as an update.
  // Different key order and name on purpose: it sits ALONGSIDE the index
  // above instead of replacing it, so while existing duplicates still block
  // this build (main-app migration v53 removes them) boot-time syncIndexes
  // has nothing to drop and the writes keep their index.
  balancesSchema.index(
    { exchangeUUID: 1, asset: 1, userId: 1 },
    { unique: true, name: 'balance_identity_unique' },
  )
  // Backs the account-wide balances listing (no connection filter), which sorts
  // on {asset, _id}. Neither index above can serve that order — {userId} has no
  // asset component and the compound one is ordered by exchangeUUID first — so
  // the sort ran in memory over every row the user owns, once per page.
  balancesSchema.index({ userId: 1, asset: 1, _id: 1 })

  dcaBacktestingResult.index({ userId: 1 })
  dcaBacktestingResult.index({ shareId: 1 })

  gridBacktestingResult.index({ userId: 1 })
  gridBacktestingResult.index({ shareId: 1 })

  comboBacktestingResult.index({ userId: 1 })
  comboBacktestingResult.index({ shareId: 1 })

  hedgeComboBacktestingResult.index({ userId: 1 })
  hedgeComboBacktestingResult.index({ shareId: 1 })

  hedgeDCABacktestingResult.index({ userId: 1 })
  hedgeDCABacktestingResult.index({ shareId: 1 })

  comboTransactionSchema.index({ userId: 1 })
  // Bot-engine per-bot transaction load (botId far more selective than userId).
  comboTransactionSchema.index({ botId: 1, userId: 1 })

  botMessageSchema.index({
    userId: 1,
  })
  // Notifications feed (`getMessageBot` → getBotMessage): filters by
  // {userId, showUser} and always sorts by {created:-1}. The userId-only index
  // above forces a blocking in-memory SORT over every message the user has ever
  // had (45k+ docs for heavy users), which is what made the resolver take
  // seconds. Both leading fields are equality predicates, so `created` supplies
  // the sort order straight from the index and a paginated page-1 read stops
  // after ~pageSize keys.
  botMessageSchema.index({ userId: 1, showUser: 1, created: -1 })
  // …but {userId, showUser} alone leaves paperContext and isDeleted as residual
  // FETCH filters, so the index only removed the blocking SORT — every one of the
  // account's messages was still fetched to produce the page, then fetched again
  // for the unbounded `total` count. The comment above deliberately kept
  // paperContext out of the key because the live filter was `{$ne: true}`, a
  // range; getBotMessage now expresses paperContext AND isDeleted as point-sets
  // ($in over the only values a Boolean-or-absent field can hold), which is what
  // makes them indexable here. Mongo explodes the point intervals into a
  // SORT_MERGE that still yields {created:-1} from the index, so there is no
  // blocking sort. Measured on a seeded 801,949-message account in the reporter's
  // shape: the live feed went from 801,949 keys + 801,949 docs examined (11.0s)
  // to 2 keys + 2 docs (~10ms).
  // NOTE: the {userId, showUser, created:-1} index above is NOT redundant — the
  // two extra equality fields sit between showUser and created, so it is still
  // the only index that can sort a {userId, showUser}-only query.
  botMessageSchema.index({
    userId: 1,
    showUser: 1,
    paperContext: 1,
    isDeleted: 1,
    created: -1,
  })

  // Same feed, now that read rows stay `isDeleted:false` (spec 137): without
  // `isRead` in the key the unread feed (and its badge count) would FETCH every
  // read row in the 90-day history only to discard it. getBotMessage always
  // constrains `isRead` as a point-set, so this index bounds it exactly and
  // still supplies {created:-1} via SORT_MERGE. Supersedes the 5-field index
  // above for the feed; that one is left in place because dropping an index is
  // a separate, deliberate prod operation.
  botMessageSchema.index(
    {
      userId: 1,
      showUser: 1,
      paperContext: 1,
      isDeleted: 1,
      isRead: 1,
      created: -1,
    },
    { name: 'botMessageFeedByRead' },
  )
  // READ HISTORY RETENTION (spec 137 §2.6): a read message is kept 90 days from
  // when it was read. A TTL index only expires documents whose field holds a
  // date, so unread rows (no `readAt`) are never touched, and no row predates
  // this field, so building it reaps nothing.
  botMessageSchema.index(
    { readAt: 1 },
    {
      name: 'botMessageReadHistoryTtl',
      expireAfterSeconds: 7776000, // 90d
    },
  )

  botMessageSchema.index({
    userId: 1,
    botId: 1,
    subType: 1,
  })
  // Added for the per-bot bulk soft-delete on recovery, which filtered
  // (botId, isDeleted) with a residual subType:{$ne} and which the userId-leading
  // indexes above cannot serve. That clear has since been removed (see
  // `restoreFromRangeOrError`), so this now only serves botId-first admin reads.
  // Kept because dropping an index is a separate, deliberate prod operation —
  // not a side effect of deleting its original caller.
  botMessageSchema.index({ botId: 1, isDeleted: 1 })
  // RETENTION. `isDeleted` on this collection is a tombstone that nothing ever
  // collected: on prod 2,689,136 of 2,702,725 rows (99.5%, ~1.8GB) are
  // isDeleted:true, the oldest from 2022-12-24, and only 13,589 are live. A
  // tombstone is one-way, so a deleted row can never come back and there is
  // nothing to read it. `botEvents` next door has had a 30-day TTL all along;
  // this had none.
  //
  // Tombstones now come only from the user dismissing a message ("mark all read"
  // or a single dismiss) and from a suppressed occurrence being born hidden. The
  // second producer — a per-bot clear that ran whenever a bot left `error`
  // status — was removed: it was tombstoning LIVE conditions the user had never
  // seen, which is the same rule the paragraph below states.
  //
  // PARTIAL, on `isDeleted:true`, deliberately: a blanket TTL over `created`
  // would also reap LIVE messages, and a live row is one the user has not
  // dismissed and can still see in the notifications feed. Age is not consent to
  // hide it. This reaps only what is already invisible.
  //
  // Expiry is measured from `created`, so a row soft-deleted long after it was
  // written is reaped on the next TTL pass rather than 30 days later. That is the
  // intent — the clock that matters is how long the row has existed, and it is
  // unreadable either way.
  //
  // NB: run `src/db/scripts/purgeBotMessages.ts` BEFORE this index reaches a
  // host carrying the backlog. The TTL monitor deletes in unbounded per-minute
  // passes; letting it discover 2.69M expired docs at once is a self-inflicted
  // delete storm on the oplog. The script does the same work in bounded batches.
  botMessageSchema.index(
    { created: 1 },
    {
      name: 'botMessageTombstoneTtl',
      expireAfterSeconds: 2592000, // 30d
      partialFilterExpression: { isDeleted: true },
    },
  )
  // COALESCING KEY — what actually caps the write rate, by construction rather
  // than by a check that can be wrong. `processError` upserts on this key and
  // `$inc`s `count`, so a repeating condition can only ever own ONE row per
  // window: uniqueness is enforced by the database, not by a preceding count
  // whose answer is stale the moment it returns and which read a failed query as
  // "nothing on file" and wrote anyway.
  //
  // PARTIAL on `bucket: {$exists: true}` for two reasons. It excludes every one
  // of the 2.7M rows written before this shipped, so building the index on prod
  // cannot fail on a duplicate. And it excludes `always`-mode rows, which opt out
  // of coalescing and must stay free to write one row per occurrence.
  //
  // `showUser` is in the key because a subType's visibility can be flipped from
  // the admin table at any time, and a hidden row must never coalesce onto the
  // visible row a user is currently looking at.
  //
  // NB: the soft-delete paths (`deleteBotMessage`, and the per-bot clear on
  // recovery) `$unset` `bucket`. That is load-bearing: it drops the dismissed row
  // out of this index so the next occurrence inserts a fresh, visible row instead
  // of silently incrementing a tombstone the user can no longer see.
  // `symbol` is LAST and is only in the upsert filter for the per-contract
  // subTypes (`isPerSymbolSubType`); every other subType keys on the prefix
  // exactly as before, finds its one row by that prefix, and `$set`s `symbol`
  // on it. Without `symbol` here the second contract's row cannot be inserted
  // at all — it collides on the prefix and gets folded into the first
  // contract's row, which is the defect (spec 007).
  //
  // Widening the spec of a named index makes `syncIndexes()` drop and rebuild
  // it on the next boot. Cheap here and deliberately kept so: the partial
  // filter covers only rows that carry a `bucket` (49,429 of 108,655 on prod
  // at the time of writing), not the whole collection.
  botMessageSchema.index(
    { userId: 1, botId: 1, subType: 1, showUser: 1, bucket: 1, symbol: 1 },
    {
      name: 'botMessageCoalesceKey',
      unique: true,
      partialFilterExpression: { bucket: { $exists: true } },
    },
  )
  // Admin Bot Errors page (admin-app `getBotErrors` → GET /bot/error/all): the
  // ONLY fleet-wide reader of this collection — it has no userId/botId predicate
  // at all, filters on a `time` RANGE (the page's date picker) and sorts by
  // {time:-1}. Every index above is userId- or botId-leading and none contains
  // `time`, so that query had no usable plan and COLLSCANned all 2.58M docs on
  // every load, then blocking-sorted the survivors. `time` is the sole selective
  // predicate and supplies the sort order straight from the index; leaving it
  // unindexed is what put this shape at #2 in the slow-query profile at ~153s per
  // execution. Measured on a seeded 2,580,000-doc collection in the reported
  // shape: 2,580,000 docs examined / 3.4s -> 79 examined / 12ms, with an
  // identical (ordered) result set.
  // NOTE: deliberately NOT {showUser:1, time:-1}. showUser is ~70% true, so as a
  // leading equality field it buys only ~1.4x fewer fetches on the default view
  // (7,072 -> 4,946 docs over a 24h window) while making the index useless for the
  // `includeHidden` view, which drops straight back to a COLLSCAN. A single
  // {time:-1} serves BOTH views and costs this very high-write collection one
  // index instead of two.
  botMessageSchema.index({ time: -1 })

  botSchema.index({ userId: 1 })
  // Bot-list resolvers filter by userId (+optional status) and default-sort by
  // {created:-1}; compound indexes let Mongo serve the sort from the index
  // instead of an in-memory sort over all of a user's bots.
  botSchema.index({ userId: 1, status: 1, created: -1 })
  botSchema.index({ userId: 1, created: -1 })
  // Global-variable usage count — see the dcaBotSchema note below. Grid bots
  // carry no variables today, so this index is ~empty; it is declared anyway
  // because `getBotsByGlobalVar` counts all three collections unconditionally.
  botSchema.index({ 'vars.list': 1 })

  comboBotSchema.index({ userId: 1 })
  comboBotSchema.index({ userId: 1, status: 1, created: -1 })
  comboBotSchema.index({ userId: 1, created: -1 })
  // Webhook path looks bots up by uuid in every bot collection — see dcaBotSchema.
  comboBotSchema.index({ uuid: 1 })
  // Hedge-sibling lookup — see the dcaBotSchema note below; identical shape,
  // same call sites (`core/src/bot/main.ts` picks comboBotDb for combo bots).
  comboBotSchema.index({ parentBotId: 1 })
  // Global-variable usage count — see the dcaBotSchema note below.
  comboBotSchema.index({ 'vars.list': 1 })

  comboDealSchema.index({ userId: 1 })
  comboDealSchema.index({ botId: 1 })
  // profitToday (src/bot/profitToday.ts, #2043): a bot list sums each listed
  // bot's deals closed since midnight. Without this the read walked every
  // deal the bot ever had (botId alone), on every list load.
  comboDealSchema.index({ botId: 1, status: 1, updateTime: -1 })
  // `GET /api/v2/deals/combo` pages with sort {createTime:-1, _id:-1} — see the
  // matching dcaDealSchema pair (spec 228).
  comboDealSchema.index({ userId: 1, status: 1, createTime: -1, _id: -1 })
  comboDealSchema.index({ userId: 1, createTime: -1, _id: -1 })
  // Spec 044 §8.13 reservation reads (FundingReservation): only deals stamped
  // `baseFundingBeta` ever hold funds, and both reads carry that stamp and the
  // user, so this index holds beta deals only.
  // Without it the read scanned every deal of the collection on each spot
  // balance check (2026-10-18 incident).
  // Built on the cloud database by the 2.156.2 boot (2026-10-18 16:28Z) as
  // `userId_1_status_1` with this partial filter: keep keys, order and the
  // filter exactly as they are, or `syncIndexes()` drops and rebuilds it.
  comboDealSchema.index(
    { userId: 1, status: 1 },
    { partialFilterExpression: { baseFundingBeta: true } },
  )

  comboMinigrid.index({ botId: 1 })

  comboProfitSchema.index({ userId: 1 })

  dcaBotSchema.index({ userId: 1 })
  dcaBotSchema.index({ userId: 1, status: 1, created: -1 })
  dcaBotSchema.index({ userId: 1, created: -1 })
  // Webhook path looks bots up by uuid (write-once/static) — was a COLLSCAN.
  dcaBotSchema.index({ uuid: 1 })
  // Hedge bots: every child leg looks its sibling up by the shared parent with
  // `{parentBotId, _id: {$ne: self}}` — on load (`core/src/bot/main.ts:2506`,
  // per start/restart) and on close (`:521`). `parentBotId` had no index, so the
  // planner fell back to IXSCAN {_id:1} and walked the whole collection on every
  // call. That is worst exactly where it is hottest: a hedge child whose sibling
  // leg is gone matches nothing, so the scan runs to the end — 44,999 docs
  // examined for 0 returned, which is the ~43,900 examined:returned ratio this
  // shape shows in the prod slow-query profile. `parentBotId` is write-once (set
  // when the hedge pair is created) and present on ~1% of bots, so the index is
  // tiny and costs the write path nothing. NOT compound with `_id`: the `$ne` is
  // an anti-predicate that cannot bound an index scan, and a hedge pair is 2 docs
  // — the equality on `parentBotId` alone already takes the scan to those 2 keys.
  dcaBotSchema.index({ parentBotId: 1 })
  // "Which bots use global variable V?" — `getBotsByGlobalVar`
  // (`core/src/bot/utils.ts:757`) asks every bot collection
  // `{isDeleted:{$ne:true}, 'vars.list': V}`, and `countData` turns that into
  // Mongoose `countDocuments`, i.e. an aggregate [$match,$group]. `vars.list`
  // had no index, so that shape had no candidate plan at all and read the
  // whole collection — a live prod explain returned GROUP <- COLLSCAN,
  // keysExamined 0, 51,755 docs examined to answer one count, and the shape
  // ran 12,043 times in the slow-query window at p50 380ms / max 2.8s. It is
  // called once per variable on the bot from bot create/save/clone/delete
  // (`core/src/bot/index.ts`), paper reset and user maintenance, so one bot
  // save at the measured average of 7.4 variables per bot costs ~22 full
  // collection scans. Measured on prod dcabots: 9,465 of 51,755 bots carry a
  // variable, over 447 distinct variables and 69,740 (variable,bot) pairs —
  // 156 bots per variable on average and 1,320 for the most-used one, so the
  // scan is 39x larger than the largest possible answer and ~330x the average
  // one. NOT compound with `isDeleted`: the `$ne` is an anti-predicate that
  // cannot bound an index scan (same reasoning as `parentBotId` above), and
  // `isDeleted` is mutable while `vars.list` changes only when a user attaches
  // or detaches a variable — never on a per-tick or per-fill write.
  dcaBotSchema.index({ 'vars.list': 1 })

  hedgeComboBotSchema.index({ userId: 1 })
  hedgeComboBotSchema.index({ userId: 1, status: 1, created: -1 })
  hedgeComboBotSchema.index({ userId: 1, created: -1 })
  hedgeComboBotSchema.index({ uuid: 1 })
  hedgeDcaBotSchema.index({ userId: 1 })
  hedgeDcaBotSchema.index({ userId: 1, status: 1, created: -1 })
  hedgeDcaBotSchema.index({ userId: 1, created: -1 })
  hedgeDcaBotSchema.index({ uuid: 1 })
  // Spec 347: the bot page reads a Signal Bot's log newest first; rows expire
  // 30 days after they were written.
  signalLog.index({ botId: 1, receivedAt: -1 })
  // The invariant sentinel's entry point (specs/347.invariants.json).
  signalLog.index({ receivedAt: -1 })
  signalLog.index({ expireAt: 1 }, { expireAfterSeconds: 0 })

  dcaDealSchema.index({ userId: 1 })
  dcaDealSchema.index({ botId: 1 })
  // profitToday (src/bot/profitToday.ts, #2043): a bot list sums each listed
  // bot's deals closed since midnight. Without this the read walked every
  // deal the bot ever had (botId alone), on every list load.
  dcaDealSchema.index({ botId: 1, status: 1, updateTime: -1 })
  // Deals list (find({userId,status:'open',...}).sort({createTime:-1})): partial
  // index on open deals only serves the sort directly and stays tiny. createTime
  // is write-once (static); membership churns only on the open->closed transition.
  dcaDealSchema.index(
    { userId: 1, createTime: -1 },
    { partialFilterExpression: { status: 'open' } },
  )
  // Deals list with a status filter — the closed tab and its date filters
  // (find({userId, status:{$in:[...]}, ...}).sort({createTime:-1})). Without
  // it the closed tab reads every deal the user has through {userId}.
  // Already built on the cloud database under its default name
  // `userId_1_status_1_createTime_-1`: keep the keys, their order and the
  // absence of options exactly as they are, or `syncIndexes()` drops and
  // rebuilds it on the next start.
  dcaDealSchema.index({ userId: 1, status: 1, createTime: -1 })
  // `GET /api/v2/deals/:dealType` pages with sort {createTime:-1, _id:-1}: the
  // `_id` tiebreaker (spec 065) makes page boundaries stable, but no index above
  // ends in `_id`, so the planner read every matching deal the user has, sorted
  // them in memory and then applied skip/limit — the whole history for one
  // 20-row page, on every page. These two deliver that exact order straight off
  // the index (with and without the status filter), so a page costs
  // skip + limit keys. All keys are write-once except `status`, which moves
  // once, on open -> closed. Spec 228.
  dcaDealSchema.index({ userId: 1, status: 1, createTime: -1, _id: -1 })
  dcaDealSchema.index({ userId: 1, createTime: -1, _id: -1 })
  // Spec 044 §8.13 reservation reads (FundingReservation): only deals stamped
  // `baseFundingBeta` ever hold funds, and both reads carry that stamp and the
  // user, so this index holds beta deals only.
  // Without it the read scanned every deal of the collection on each spot
  // balance check (2026-10-18 incident).
  // Built on the cloud database by the 2.156.2 boot (2026-10-18 16:28Z) as
  // `userId_1_status_1` with this partial filter: keep keys, order and the
  // filter exactly as they are, or `syncIndexes()` drops and rebuilds it.
  dcaDealSchema.index(
    { userId: 1, status: 1 },
    { partialFilterExpression: { baseFundingBeta: true } },
  )
  // Hourly stuck-start sweep (`oldStartDcaDealsFilter`: {status:'start',
  // createTime:{$lt}, $nor:[…]}) has no userId, so no index above can serve it
  // and it COLLSCANned the whole collection. Only deals still in `start` are
  // indexed, so it stays a handful of keys; createTime is write-once and
  // membership changes once, when a deal leaves `start`.
  dcaDealSchema.index(
    { createTime: 1 },
    { partialFilterExpression: { status: 'start' } },
  )
  // Spec 375 §1.5 invariant: open deals whose refused stop-loss retry is
  // overdue ({status:'open', 'slRefusedAt.next':{$lt}}). Only deals carrying
  // the marker are indexed — it exists only between a refused spot SHORT
  // stop-loss buy-back and the next accepted close — so it stays a handful
  // of keys.
  dcaDealSchema.index(
    { status: 1, 'slRefusedAt.next': 1 },
    { partialFilterExpression: { 'slRefusedAt.next': { $exists: true } } },
  )

  favoritePairsSchema.index({ userId: 1 })

  favoriteIndicatorsSchema.index({ userId: 1 })

  feesSchema.index({ userId: 1 })

  orderSchema.index({ userId: 1 })
  orderSchema.index({ botId: 1 })

  // Per-deal order lookups. `orders` had NO dealId index, so every
  // deal-scoped question COLLSCANned the whole collection (11.9M docs on
  // prod): {dealId,typeOrder}, {dealId,status,typeOrder} (find AND
  // $match/$group), {dealId,side}, {dealId} sort={transactTime}, and
  // {created:{$gte,$lt},dealId,typeOrder} are one family that a single
  // {dealId:1} serves — dealId equality is the only indexable predicate any of
  // them has. Measured on prod 2026-08-28: 72,735s of slow-op time over 18,556
  // ops in ~24h, 69% of ALL slow-query time on the database, ~220 billion docs
  // examined to return ~429 rows, p50 3.9s / max 11.3s. Reproduced on a seeded
  // 300k-doc collection: 300,000 docsExamined -> 1 returned, 249ms, and
  // rejectedPlans=0 — the planner is not choosing badly, it has no candidate.
  //
  // NOT compound with `status`/`typeOrder`. `status` is MUTABLE (NEW ->
  // PARTIALLY_FILLED -> FILLED bumps it repeatedly while an order works) and
  // indexing mutable order fields regressed writes badly once before (2026-07
  // audit) because the entry MOVES in the btree on every change — the same
  // reasoning that made latestOrders_filled and fillFailsafe_resting partial
  // rather than compound. `dealId` is effectively write-once: it is set when
  // the order doc is created, and `updateOrderOnDb` rewrites it with the SAME
  // value on every fill event, which does not move a btree entry. The one real
  // reassignment is `mergeDeals`, which re-points a handful of orders onto the
  // merged deal — rare and user-initiated, not the per-fill churn path.
  // A deal holds a handful of orders, so equality on dealId alone already takes
  // the scan to those keys and the remaining predicates are cheap residuals.
  //
  // Declared here rather than created by hand on prod on purpose: a manual
  // `createIndex` in 2026-08 reported success while building nothing and the
  // gap re-fired at 20x the cost (#516 -> #557). syncIndexes()
  // (core/src/db/model.ts) builds it at boot and keeps it.
  orderSchema.index({ dealId: 1 })

  // Latest-orders list (getLatestOrders resolver: find({userId,status:'FILLED',
  // paperContext}).sort({updateTime:-1}).limit(10)). With only {userId:1} the planner
  // does SORT <- FETCH <- IXSCAN(userId_1): it pulls EVERY order the user ever filled
  // (up to 4.2M on prod) and blocking-sorts them to return 10. Measured on a seeded
  // 1.38M-doc collection: 1,140,000 docsExamined, 3.6s (prod: 8 SlowGraphQL hits in 4h,
  // worst 9.6s). With this index: 12 docsExamined, ~15ms.
  //
  // PARTIAL on purpose, same reasoning as fillFailsafe_resting below. `updateTime` IS
  // mutable while an order is working (NEW -> PARTIALLY_FILLED bumps it on every fill
  // event), and indexing mutable order fields regressed writes badly once before
  // (2026-07 audit) because the entry MOVES in the btree on every change. Restricting
  // membership to status:'FILLED' makes that impossible: updateOrderOnDb
  // (core/src/bot/main.ts) refuses to update an order once it is FILLED or CANCELED, so
  // an entry is inserted ONCE at the terminal transition and never moves again, and the
  // churny NEW/PARTIALLY_FILLED writes never touch this index at all. Measured over
  // 20k full order lifecycles: partial 2567ms vs 3141ms with NO index at all, vs 3321ms
  // for a plain {userId,updateTime} — i.e. no write cost, unlike the plain variant.
  //
  // paperContext is deliberately NOT in the key: it is queried as {$ne:true} for real
  // money, and putting it in the key made the planner abandon this index and fall back
  // to the blocking SORT (verified). Left as a residual filter it costs 2 extra doc
  // fetches (12 examined -> 10 returned).
  orderSchema.index(
    { userId: 1, updateTime: -1 },
    {
      name: 'latestOrders_filled',
      partialFilterExpression: { status: 'FILLED' },
    },
  )

  // Order timeline (main-app spec 391): the sibling of latestOrders_filled for
  // orders that traded partly and were then cancelled. Without it the timeline
  // and its export would leave those fills out. The timeline's query is an
  // $or of the two, so the planner merge-sorts both index scans. Same write
  // reasoning: membership is decided at the terminal transition (an order is
  // never updated once CANCELED), so an entry never moves. `executedQty` is a
  // string; `$gt: '0'` keeps out the "0" every zero-quantity cancel stores,
  // which is the vast majority of cancels.
  orderSchema.index(
    { userId: 1, updateTime: -1 },
    {
      name: 'orderTimeline_partialCancel',
      partialFilterExpression: {
        status: { $in: ['CANCELED', 'EXPIRED'] },
        executedQty: { $gt: '0' },
      },
    },
  )

  // Fill-failsafe resting-order lookup (src/fillFailsafe/registry.ts getOrdersFromDb).
  // Without this the query COLLSCANs all ~16M orders every FF_ORDERS_REFRESH_MS (30s):
  // measured on prod 2026-07-17 at p50 6.5s, 18.5M docsExamined -> 101 returned, and
  // 66% of ALL slow-query time on the database.
  //
  // PARTIAL on purpose. `status` is MUTABLE, and indexing mutable order fields
  // regressed writes badly once before (2026-07 audit), because the entry MOVES on
  // every change. Here `status` is only in the partialFilterExpression, never in the
  // key: it decides MEMBERSHIP of a tiny index (~101 resting orders) rather than
  // POSITION in a 16M-entry one, and an entry simply leaves when the order fills.
  // Validated on a throwaway mongod 8.0.26 (matching prod) before shipping:
  // $in IS supported in partialFilterExpression on 8.0 and the planner selects this
  // index; 50 entries / 20KB vs 20,050 / 242KB for a plain {status,type,created}.
  orderSchema.index(
    { created: 1 },
    {
      name: 'fillFailsafe_resting',
      partialFilterExpression: {
        status: { $in: ['NEW', 'PARTIALLY_FILLED'] },
        type: 'LIMIT',
      },
    },
  )

  pairsSchema.index({ exchange: 1 })

  paperTrades.index({ order: 1 })

  snapshotsSchema.index({ userId: 1 })

  transactionSchema.index({ userId: 1 })
  // Bot-engine per-bot transaction load (botId far more selective than userId).
  transactionSchema.index({ botId: 1, userId: 1 })
  // profitToday for grid bots (src/bot/profitToday.ts, #2043): today's
  // transactions of the listed bots, not their whole history.
  transactionSchema.index({ botId: 1, updateTime: -1 })

  // API-key lookup: every signed API request finds its user by the key id.
  // Sparse: a user with no API key is not in it.
  userSchema.index({ 'apiKeys._id': 1 }, { sparse: true })
  // Balance-stream events find the account's owner by the exchange uuid.
  userSchema.index({ 'exchanges.uuid': 1 }, { sparse: true })

  userPeriod.index({ userId: 1 })

  botProfitChart.index({ botId: 1 })

  feesSchema.index({ userId: 1, exchangeUUID: 1 })

  snapshotsPerExchangeSchema.index({ userId: 1 })

  snapshotsPerExchangeSchema.index({ uuid: 1 })
}

const schema = {
  globalVariables: globalVariablesSchema,
  coinLists: coinListSchema,
  userDashboards: userDashboardSchema,
  user: userSchema,
  botEvent: botEventSchema,
  changeTrail: changeTrailSchema,
  reconcileSweep: reconcileSweepSchema,
  overCloseGuard: overCloseGuardSchema,
  fundingLot: fundingLotSchema,
  quantRulesEvent: quantRulesEventSchema,
  favoritePairs: favoritePairsSchema,
  favoriteIndicators: favoriteIndicatorsSchema,
  bot: botSchema,
  order: orderSchema,
  transaction: transactionSchema,
  botMessage: botMessageSchema,
  rate: rateSchema,
  pair: pairsSchema,
  fee: feesSchema,
  balance: balancesSchema,
  snapshot: snapshotsSchema,
  dcaBot: dcaBotSchema,
  comboBot: comboBotSchema,
  comdoDeal: comboDealSchema,
  comdoProfit: comboProfitSchema,
  comboMinigrid: comboMinigrid,
  comboTransaction: comboTransactionSchema,
  dcaDeal: dcaDealSchema,
  backtest: dcaBacktestingResult,
  gridBacktest: gridBacktestingResult,
  userPeriod: userPeriod,
  paperOrders,
  paperPositions,
  paperUser,
  comboBacktest: comboBacktestingResult,
  paperHedge,
  paperLeverage,
  paperWallets,
  paperTrades,
  storeFiles: storeFilesSchema,
  dcaBacktestRequest: backtestRequest,
  comboBacktestRequest: backtestRequest,
  gridBacktestRequest: backtestRequest,
  botProfitChart,
  userProfitByHour,
  fxRateDay: fxRateDaySchema,
  migration: migrationSchema,
  hedgeComboBotSchema,
  hedgeDcaBotSchema,
  brokerCodes,
  hedgeComboBacktest: hedgeComboBacktestingResult,
  hedgeDcaBacktest: hedgeDCABacktestingResult,
  snapshotsPerExchange: snapshotsPerExchangeSchema,
  streamWatchdogConfig,
  signalLog,
}

export default schema
