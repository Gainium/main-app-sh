export const BasicSchema = /* GraphQL */ `
  scalar Date
  scalar StringOrArrayOfStrings
  scalar StringOrNumber
  scalar FloatOrInfinity
  scalar BacktestDataInput
  enum Status {
    OK
    NOTOK
  }
  enum ThemeMode {
    dark
    light
  }
  interface BasicResponse {
    status: Status
    reason: String
  }
  type Query {
    getUsdRate: getUsdRateResponse
    getFiatRates: getFiatRatesResponse
    getPairInfo(input: getPairInput!): getPairResponse
    getAllPairs: getAllPairsResponse
  }
  type getUsdRateResponse implements BasicResponse {
    status: Status
    reason: String
    data: Float
  }
  # Latest cached fiat rates, as "1 unit of asset = usdRate USD".
  type fiatRate {
    asset: String
    usdRate: Float
    # kraken | ecb | erApi
    source: String
    # Last successful fetch of this rate.
    updated: Date
  }
  type getFiatRatesResponse implements BasicResponse {
    status: Status
    reason: String
    data: [fiatRate]
  }
  input getPairInput {
    pair: String!
    exchange: Exchange!
  }
  type baseAssetPair {
    minAmount: Float
    maxAmount: Float
    step: Float
    name: String
    displayName: String
    maxMarketAmount: Float
  }
  type quoteAssetPair {
    minAmount: Float
    name: String
  }
  type pairInfo {
    wsCode: String
    code: String
    pair: String
    exchange: Exchange
    baseAsset: baseAssetPair
    quoteAsset: quoteAssetPair
    maxOrders: Int
    priceAssetPrecision: Float
    crossAvailable: Boolean
    assetCategory: String
    isCanonical: Boolean
    underlying: String
    source: String
  }
  type getPairResponse implements BasicResponse {
    status: Status
    reason: String
    data: pairInfo
  }
  type getAllPairsResponse implements BasicResponse {
    status: Status
    reason: String
    data: allPairInfo
  }
  type baseAssetInPair {
    minAmount: Float
    step: Float
    maxAmount: Float
    name: String
    displayName: String
    maxMarketAmount: Float
  }
  type quoteAssetInPair {
    minAmount: Float
    name: String
  }
  type pairDetailedInfo {
    wsCode: String
    code: String
    pair: String
    exchange: Exchange
    baseAsset: baseAssetInPair
    quoteAsset: quoteAssetInPair
    maxOrders: Float
    priceAssetPrecision: Float
    crossAvailable: Boolean
    assetCategory: String
    isCanonical: Boolean
    underlying: String
    source: String
    minLeverage: Float
    maxLeverage: Float
    deliveryTime: Float
  }
  type allPairInfo {
    result: [pairDetailedInfo]
  }
  input DataGridFilterInput {
    page: Float
    pageSize: Float
    sortModel: [GridSortItem]
    filterModel: GridFilterModel
  }
`

const UserForm = /* GraphQL */ `
  type Query {
    checkUserExist: checkUserExistResponse
  }
  type Mutation {
    setLicenseKey(input: setLicenseKeyInput!): setLicenseKeyResponse
    deleteLicenseKey: setLicenseKeyResponse
    registerAccount(input: registerAccountInput!): tokenResponse
  }
  type checkUserExistResponse implements BasicResponse {
    status: Status
    reason: String
    data: Boolean
  }
  input setLicenseKeyInput {
    key: String!
  }
  type setLicenseKeyResponse implements BasicResponse {
    status: Status
    reason: String
    data: String
  }
  input registerAccountInput {
    email: String!
    password: String!
    picture: String
    lastName: String
    name: String
    timezone: String!
    weekStart: String
    licenseKey: String!
  }
`

const UserResponse = /* GraphQL */ `
  type Query {
    user: userResponse
  }
`

/**
 * Deployment posture the dashboard is allowed to see. Booleans only — never
 * a value, a length, or anything else about the underlying setting. Requires
 * a signed-in user.
 */
const DeploymentSecurity = /* GraphQL */ `
  type Query {
    deploymentSecurity: deploymentSecurityResponse
  }
  type deploymentSecurityInfo {
    "False when this installation still encrypts under the build's default key."
    encryptionKeyConfigured: Boolean!
  }
  type deploymentSecurityResponse implements BasicResponse {
    status: Status
    reason: String
    data: deploymentSecurityInfo
  }
`

export const AddExchangeInput = /* GraphQL */ `
  # Per-sub-account paper top-up. A "SPOT & Futures" (tradeType: all)
  # create spawns one paper account per market (SPOT, USDⓈ-M, COIN-M);
  # an optional topUps entry funds each independently, keyed by the
  # created account's own provider. When topUps is omitted the legacy
  # single coinToTopUp/stablecoinBalance is used for every account, so
  # existing callers are unaffected.
  input paperTopUpInput {
    provider: Exchange!
    asset: String!
    amount: Float!
  }

  input addExchangeInput {
    key: String!
    secret: String!
    provider: Exchange!
    name: String
    passphrase: String
    stablecoinBalance: Float
    coinToTopUp: String
    tradeType: TradeTypeEnum
    topUps: [paperTopUpInput!]
    keysType: String
    okxSource: String
    bybitHost: BybitHost
    subaccount: Boolean
    shouldCheckAffiliate: Boolean
  }
`

export const UserSchema = /* GraphQL */ `
  type Query {
    getUserFiles: getUserFilesResponse
    getExchange(input: getExchangeInput!): exchangeResponse
    userFee(input: userFeeInput!): userFeeResponse
    multipleUserFees(input: multipleUserFeesInput!): multipleUserFeesResponse
    getBalances(input: getBalancesInput!): getBalancesResponse
    # Read-only: the venue's own per-asset balance rows for one of the caller's
    # live Kraken spot connections, before they are reduced to free/locked
    # (main-app spec 426). Nothing is stored.
    getVenueRawBalance(
      input: getVenueRawBalanceInput!
    ): getVenueRawBalanceResponse
    # Read-only: one of the caller's live Bybit accounts as the venue reports it,
    # with its spot order limit for a symbol and side (main-app spec 487).
    # Nothing is stored.
    getVenueAccount(input: getVenueAccountInput!): getVenueAccountResponse
    # What a short spot deal the bot funds itself will do (main-app spec 044).
    previewFunding(input: previewFundingInput!): previewFundingResponse
    # Both legs of a hedge on spot, planned jointly SHORT then LONG (main-app spec 044 §8).
    previewHedgeFunding(
      input: previewHedgeFundingInput!
    ): previewHedgeFundingResponse
    # Spec 044 beta gate: is base funding on for the session user? Never an error.
    baseFundingAccess: baseFundingAccess!
    updateBalance(input: updateBalanceInput): getPortfolioResponse
    updateStatus: updateStatusResponse
    getUserPeriods: getUserPeriodsResponse
    getUserFavoritePairs: userFavoritePairsResponse
    getUserFavoriteIndicators: userFavoriteIndicatorsResponse
    getSnapshotPerExchange(
      input: getSnapshotPerExchangeInput
    ): getSnapshotPerExchangeResponse
    activeSessions: activeSessionsResponse
  }
  type Mutation {
    resetAccount(input: resetAccountInput!): resetAccountResponse
    removeUserFiles(input: removeUserFilesInput!): removeUserFilesResponse
    token(input: tokenInput!): tokenResponse
    setTimezone(input: setTimezoneInput!): setTimezoneResponse
    addExchange(input: addExchangeInput!): addExchangeResponse
    updateExchange(input: updateExchangeInput!): exchangeResponse
    deleteExchange(input: deleteExchangeInput!): deleteExchangeResponse
    userSettings(input: userSettingsInput!): userSettingsResponse
    deleteToken: deleteTokenResponse
    revokeSession(input: revokeSessionInput!): deleteTokenResponse
    logoutOtherSessions: deleteTokenResponse
    updateProfilePicture(
      input: updateProfilePictureInput!
    ): updateProfilePictureResponse
    createAPIKeys: createAPIKeysResponse
    renewAPIKeys(input: apiKeysInput!): renewAPIKeysResponse
    changeAPIKeysPermission(
      input: changeAPIKeysPermissionInput!
    ): renewAPIKeysResponse
    changeAPIKeysName(input: changeAPIKeysNameInput!): renewAPIKeysResponse
    changeAPIKeysPaperContext(
      input: changeAPIKeysPaperContextInput!
    ): renewAPIKeysResponse
    changeAPIKeysBotId(input: changeAPIKeysBotIdInput!): renewAPIKeysResponse
    deleteAPIKeys(input: apiKeysInput!): renewAPIKeysResponse
    changePassword(input: changePasswordInput!): changePasswordResponse
    saveUserPeriod(input: userPeriodInput!): getUserPeriodsResponse
    updateUserPeriod(input: updatePeriodInput!): getUserPeriodsResponse
    deleteUserPeriod(input: deletePeriodInput!): getUserPeriodsResponse
    addUserFavoritePair(input: favoritePairInput!): favoritePairsResponse
    removeUserFavoritePair(input: favoritePairInput!): favoritePairsResponse
    addUserFavoriteIndicator(
      input: favoriteIndicatorInput!
    ): userFavoriteIndicatorsResponse
    removeUserFavoriteIndicator(
      input: favoriteIndicatorInput!
    ): userFavoriteIndicatorsResponse
    setHedge(input: setHedgeInput!): setHedgeResponse
    setZeroFee(input: setZeroFeeInput!): setHedgeResponse
    setVideoUpdate(input: setVideoUpdateInput!): setVideoUpdateResponse
  }
  input getSnapshotPerExchangeInput {
    uuid: String
    from: Float
    to: Float
  }
  type getSnapshotPerExchangeResponseDataResult {
    userId: String
    updateTime: Float
    totalUsd: Float
    uuid: String
    paperContext: Boolean
  }
  type getSnapshotPerExchangeResponseData {
    result: [getSnapshotPerExchangeResponseDataResult]
  }
  type getSnapshotPerExchangeResponse implements BasicResponse {
    status: Status
    reason: String
    data: getSnapshotPerExchangeResponseData
  }

  enum resetAccountTypeEnum {
    paper
    live
    whole
  }
  input resetAccountInput {
    type: resetAccountTypeEnum
  }
  type resetAccountResponse implements BasicResponse {
    status: Status
    reason: String
    data: String
  }
  type updateStatusResponse implements BasicResponse {
    status: Status
    reason: String
    data: [exchangeResponseData]
  }
  input removeUserFilesInput {
    files: [String]
  }
  scalar MetaScalar
  type userFile {
    meta: MetaScalar
    size: Float
    id: String
  }
  type removeUserFilesResponse implements BasicResponse {
    status: Status
    reason: String
    data: [String]
  }
  type getUserFilesResponse implements BasicResponse {
    status: Status
    reason: String
    data: [userFile]
  }
  input setVideoUpdateInput {
    id: String!
    watch80: Boolean
    closed: Boolean
  }
  type setVideoUpdateResponse implements BasicResponse {
    status: Status
    reason: String
    data: String
  }
  input setHedgeInput {
    hedge: Boolean!
    uuid: String!
  }
  input setZeroFeeInput {
    value: Boolean!
    uuid: String!
  }
  type setHedgeResponse implements BasicResponse {
    status: Status
    reason: String
    data: Boolean
  }
  input updateBalanceInput {
    skipSnapshot: Boolean
    # Refresh only this exchange's balances from the venue (snapshot totals
    # are still recomputed). Omit to re-fetch every exchange.
    uuid: String
  }
  input userPeriodInput {
    name: String
    from: Float
    to: Float
    uuid: String
  }
  input updatePeriodInput {
    name: String
    from: Float
    to: Float
    uuid: String!
  }
  input deletePeriodInput {
    uuid: String!
  }
  input favoritePairInput {
    provider: Exchange!
    pair: String!
  }
  input favoriteIndicatorInput {
    indicator: IndicatorsEnum!
    "JSON object of the indicator's settings to keep with the favorite"
    params: String
  }
  type favoritePairsResponse implements BasicResponse {
    status: Status
    reason: String
    data: favoritePairs
  }
  type userFavoritePairsResponse implements BasicResponse {
    status: Status
    reason: String
    data: [favoritePairs]
  }
  type userFavoriteIndicatorsResponse implements BasicResponse {
    status: Status
    reason: String
    data: favoriteIndicators
  }
  type favoriteIndicators {
    indicators: [IndicatorsEnum]
    presets: [favoriteIndicatorPreset]
  }
  type favoriteIndicatorPreset {
    indicator: IndicatorsEnum
    params: String
  }
  type favoritePairs {
    provider: Exchange
    pairs: [String]
  }
  type getUserPeriodsResponse implements BasicResponse {
    status: Status
    reason: String
    data: [userPeriod]
  }
  type userPeriod {
    name: String
    from: Float
    to: Float
    _id: String
    uuid: String
  }
  input changePasswordInput {
    password: String!
    "The caller's CURRENT password. Required: without it, anyone holding a session token can take the account over (GHSA-4m6h-m5mj-733x)."
    currentPassword: String!
  }
  type changePasswordResponse implements BasicResponse {
    status: Status
    reason: String
    data: String
  }
  input tokenInput {
    username: String!
    password: String!
  }
  type tokenData {
    token: String
    isOTP: Boolean
    shouldOnBoard: Boolean
    shouldOnBoardExchange: Boolean
  }
  input changeAPIKeysPermissionInput {
    key: String
    permission: APIPermission
  }
  input changeAPIKeysNameInput {
    key: String
    name: String
  }
  input changeAPIKeysPaperContextInput {
    key: String!
    paperContext: Boolean
  }
  input changeAPIKeysBotIdInput {
    key: String!
    botId: String
  }
  type renewAPIKeysResponse implements BasicResponse {
    status: Status
    reason: String
    data: [userAPIKeys]
  }
  type tokenResponse implements BasicResponse {
    status: Status
    reason: String
    data: tokenData
  }
  input apiKeysInput {
    key: String!
  }
  type APIKeys {
    _id: String
    secret: String
    name: String
    created: Date
    expired: Date
    permission: APIPermission
    paperContext: Boolean
    botId: String
  }
  type createAPIKeysResponse implements BasicResponse {
    status: Status
    reason: String
    data: APIKeys
  }
  type tokenType {
    token: String
    createdAt: Date
    expiredAt: Date
  }
  enum APIPermission {
    read
    write
  }
  type userAPIKeys {
    _id: String
    created: Date
    expired: Date
    permission: APIPermission
    name: String
    paperContext: Boolean
    botId: String
    oauthClientId: String
  }
  type user {
    _id: String
    username: String
    bigAccount: Boolean
    updated: Date
    created: Date
    timezone: String
    theme: ThemeMode
    weekStart: String
    reportingCurrency: String
    name: String
    lastName: String
    picture: String
    exchanges: [exchangeResponseData]
    hasExchanges: Boolean
    hasPaperExchanges: Boolean
    hasLiveExchanges: Boolean
    paperContext: Boolean
    apiKeys: [userAPIKeys]
    shouldOnBoard: Boolean
    shouldOnBoardExchange: Boolean
    videos: [userVideos]
    onboardingSteps: userOnboardingSteps
    groups: [String]
    licenseKey: userDataLicenseKey
  }
  type userDataLicenseKey {
    key: String
    isPremium: Boolean
  }
  type userOnboardingSteps {
    signup: Boolean
    liveExchange: Boolean
    deployLiveBot: Boolean
    earnProfit: Boolean
  }
  type userVideos {
    id: String
    watch80: Boolean
    closed: Boolean
  }
  type userResponse implements BasicResponse {
    status: Status
    reason: String
    data: user
  }
  input getExchangeInput {
    uuid: String!
  }
  enum TradeTypeEnum {
    all
    margin
    spot
    futures
  }
  enum BybitHost {
    eu
    com
    nl
    tr
    kz
    ge
  }

  input updateExchangeInput {
    uuid: String!
    key: String
    secret: String
    name: String
    passphrase: String
    stablecoinBalance: Float
    coinToTopUp: String
    keysType: String
    okxSource: String
    bybitHost: BybitHost
    subaccount: Boolean
  }
  type exchangeResponse implements BasicResponse {
    status: Status
    reason: String
    data: exchangeResponseData
  }
  type addExchangeResponse implements BasicResponse {
    status: Status
    reason: String
    data: [exchangeResponseData]
  }
  type clearPaperResponse implements BasicResponse {
    status: Status
    reason: String
  }
  """
  What the exchange last told us this API key is allowed to do. Gainium only
  ever needs read + trade; withdrawal is never required. Every field is
  tri-state — "unknown" means we could not read it, which is NOT "no".
  """
  type exchangeKeyPermissions {
    """
    yes | no | unknown
    """
    withdraw: String
    """
    Internal same-exchange transfers. yes | no | unknown
    """
    transfer: String
    """
    Whether the key is bound to an IP allowlist. yes | no | unknown
    """
    ipRestricted: String
    ips: [String]
    """
    ms epoch of the observation; null when never checked.
    """
    checkedAt: Float
  }
  type exchangeResponseData {
    key: String
    provider: Exchange
    name: String
    uuid: String
    status: Boolean
    hedge: Boolean
    zeroFee: Boolean
    subaccount: Boolean
    linkedTo: String
    balance: Float
    keysType: String
    okxSource: String
    bybitHost: BybitHost
    affiliate: Boolean
    updateTime: Float
    lastUpdated: Float
    waitingForConfirmation: Boolean
    """
    Null when this connection has never been checked. The raw permission
    detail string is deliberately not exposed here — it is admin-forensics
    text, not user-facing copy.
    """
    keyPermissions: exchangeKeyPermissions
    """
    True while this connection is still on a credential the operator has asked
    the user to replace. Drives the "Replace key" chip on the Exchanges and
    Portfolio pages. Always false unless an operator has flagged the
    connection.
    """
    rotationRequired: Boolean
    """
    Hyperliquid only: the connection's API (agent) wallet and when it expires.
    Null until it has been read.
    """
    hlAgent: exchangeHlAgent
    """
    Agent-wallet venues other than Hyperliquid (Aster): the connection's API
    (agent) wallet and when it expires. Null until it has been read.
    """
    agent: exchangeHlAgent
    "Builder-fee venues only: whether the wallet still approves the builder fee its orders carry. Null until it has been read."
    builderFee: exchangeBuilderFee
  }
  type exchangeBuilderFee {
    "Approved builder fee in the venue's unit (Hyperliquid: tenths of a basis point); null when it could not be read"
    approved: Float
    "Fee this connection's orders carry, same unit"
    required: Float
    "ok | low | unknown"
    state: String
    checkedAt: Float
    lowSince: Float
  }
  type exchangeHlAgent {
    address: String
    "Hash of the account that approves this connection's agents (its master for a sub-account). Connections that share it share one agent."
    ownerHash: String
    "active | expired | missing | gone | master | unknown. gone = Hyperliquid confirms the agent no longer acts for this account; missing = not listed, unconfirmed."
    state: String
    "ms epoch; null when the agent has no expiry or is not listed"
    expiresAt: Float
    checkedAt: Float
  }
  type deleteExchangeResponse implements BasicResponse {
    status: Status
    reason: String
    data: String
  }
  input deleteExchangeInput {
    uuid: String!
  }
  input setTimezoneInput {
    timezone: String!
    weekStart: String!
  }
  type setTimezoneResponse implements BasicResponse {
    status: Status
    reason: String
  }
  type userSettingsResponse implements BasicResponse {
    status: Status
    reason: String
  }
  type deleteTokenResponse implements BasicResponse {
    status: Status
    reason: String
  }
  type userSession {
    id: String
    source: String
    device: String
    ip: String
    location: String
    createdAt: String
    expiredAt: String
    current: Boolean
  }
  type activeSessionsResponse implements BasicResponse {
    status: Status
    reason: String
    data: [userSession]
  }
  input revokeSessionInput {
    id: String!
  }
  input userFeeInput {
    uuid: String!
    symbol: String!
  }
  input multipleUserFeesInput {
    uuid: String!
    symbol: [String!]!
  }
  type userFeeData {
    symbol: String
    makerCommission: String
    takerCommission: String
  }
  type multipleUserFeesData {
    symbol: String
    maker: Float
    taker: Float
  }
  type userFeeResponse implements BasicResponse {
    status: Status
    reason: String
    data: userFeeData
  }
  type multipleUserFeesResponse implements BasicResponse {
    status: Status
    reason: String
    data: [multipleUserFeesData]
  }
  input updateProfilePictureInput {
    picture: String!
  }
  type updateProfilePictureResponse implements BasicResponse {
    status: Status
    reason: String
  }
  input getBalancesInput {
    uuid: String
    assets: [String]
    shouldSumBalance: Boolean
    # Value every balance in USD server-side, off the venue's own rate table
    # (the path the portfolio snapshot and the public REST API already use).
    # Off by default - it costs a per-exchange price-table read (1 min cached).
    includeUsdValues: Boolean
  }
  type getBalancesResponseData {
    asset: String
    free: String
    locked: String
    # ISO time of the last write to this balance (stream event or REST
    # refresh); the oldest row when the asset is summed across exchanges.
    # Null only for rows that predate the field.
    updated: String
    exchange: String
    exchangeUUID: String
    exchangeName: String
    # Only returned when the request sets includeUsdValues. A null price means
    # the venue publishes no USD rate for this asset - NOT that it is worth 0.
    price: String
    usdValue: String
  }
  type getBalancesResponse {
    status: Status
    reason: String
    data: [getBalancesResponseData]
  }
  input getVenueRawBalanceInput {
    exchangeUUID: String!
  }
  type venueRawBalanceRow {
    asset: String
    balance: String
    credit: String
    credit_used: String
    hold_trade: String
    exchangeUUID: String
  }
  type getVenueRawBalanceResponse implements BasicResponse {
    status: Status
    reason: String
    data: [venueRawBalanceRow]
  }
  input getVenueAccountInput {
    exchangeUUID: String!
    symbol: String!
    side: String!
  }
  type venueAccountUsdt {
    walletBalance: String
    equity: String
    unrealisedPnl: String
    spotBorrow: String
    locked: String
  }
  type venueAccountSpotLimit {
    symbol: String
    side: String
    # Excludes anything that could be borrowed; maxTradeAmount includes it.
    spotMaxTradeAmount: String
    maxTradeAmount: String
  }
  type venueAccountPosition {
    symbol: String
    settleCoin: String
    side: String
    size: String
    positionIdx: Int
    positionStatus: String
    avgPrice: String
    positionValue: String
    markPrice: String
    liqPrice: String
    leverage: String
    unrealisedPnl: String
    createdTime: String
    updatedTime: String
  }
  # Figures are the venue's decimal strings; null = not given, which is not zero.
  type venueAccount {
    exchangeUUID: String
    # When the read finished, epoch ms.
    time: Float
    marginMode: String
    unifiedMarginStatus: Int
    totalAvailableBalance: String
    usdt: venueAccountUsdt
    spotLimit: venueAccountSpotLimit
    positions: [venueAccountPosition]
  }
  type getVenueAccountResponse implements BasicResponse {
    status: Status
    reason: String
    data: venueAccount
  }
  input previewFundingInput {
    exchangeUUID: String!
    exchange: Exchange!
    pair: String!
    # require | auto | botOnly
    mode: String!
    # The deal's base order in base; 0 for an add-DCA preview.
    baseOrderQty: Float!
    # DCA orders the deal commits to, in base (add-DCA: its unfilled levels after the edit).
    dcaQty: Float!
    price: Float!
    # Add-DCA preview: the deal whose resting sells already cover part of it.
    dealId: String
  }
  type previewFundingData {
    # held: runs on the account's own base | fund: the bot buys / records a virtual entry | refuse: not enough quote
    kind: String
    baseAsset: String
    quoteAsset: String
    freeBase: Float
    freeQuote: Float
    # Quote other bot-funded deals of this account hold.
    reservedQuote: Float
    # Deal open: base order recorded at the current price without a trade, and the quote it holds.
    virtualEntryQty: Float
    quoteReserved: Float
    # Free base counted toward the DCA orders.
    heldUsed: Float
    quoteNeeded: Float
    # The upfront market buy.
    buyQty: Float
    buyQuote: Float
    raisedToMin: Boolean
    sourcedByBot: Boolean
    # refuse: quote required and available. Add-DCA: base required by the levels.
    required: Float
    available: Float
    # Add-DCA: base already resting in the deal's sell orders, and what is still missing.
    inOrders: Float
    shortfall: Float
  }
  type previewFundingResponse {
    status: Status
    reason: String
    data: previewFundingData
  }
  input previewHedgeFundingLegInput {
    # "LONG" | "SHORT"
    side: String!
    # ActionsEnum value
    action: String!
    # base qty of the leg's base order
    baseOrderQty: Float!
    # Σ base qty of the leg's DCA orders (dealRegular), as rendered
    dcaQty: Float!
    # Σ qty*price of the leg's DCA orders
    dcaQuote: Float!
    useDca: Boolean!
    # Combo only (optional): bot gridLevel and the leg's DCA-level count — short-leg padding (base step × gridLevel per level)
    comboGridLevel: Float
    dcaLevels: Int
    # Combo only (optional): the bot places a fee order at deal open
    feeOrder: Boolean
  }
  input previewHedgeFundingInput {
    exchangeUUID: String!
    exchange: String!
    pair: String!
    price: Float!
    legs: [previewHedgeFundingLegInput!]!
  }
  type previewHedgeFundingLeg {
    side: String!
    action: String!
    # "none" | "fund" | "refuse"
    kind: String!
    # "BUY" | "SELL" when kind=fund
    tradeSide: String
    tradeBaseQty: Float
    tradeQuote: Float
    raisedToMin: Boolean
    # in needAsset
    required: Float
    # in needAsset, after other reservations
    held: Float
    # base or quote asset symbol
    needAsset: String
    # quoteReserved (short) or baseReserved (long)
    reservedForEntry: Float
    # refusal reason, human readable
    message: String
  }
  type previewHedgeFundingData {
    baseAsset: String!
    quoteAsset: String!
    freeBase: Float!
    freeQuote: Float!
    reservedQuote: Float!
    reservedBase: Float!
    legs: [previewHedgeFundingLeg!]!
  }
  type baseFundingAccess {
    available: Boolean!
  }
  type previewHedgeFundingResponse {
    status: Status!
    reason: String
    data: previewHedgeFundingData
  }
  input userSettingsInput {
    timezone: String
    theme: ThemeMode
    reportingCurrency: String
    paperContext: Boolean
    shouldOnBoard: Boolean
    shouldOnBoardExchange: Boolean
    name: String
    lastName: String
    nickname: String
  }
`

export const BotSchema = /* GraphQL */ `
  type Query {
    # Large account mode for the request's trading context (main-app spec 019).
    # Its own root field so a client can probe for it on older backends.
    largeAccount: largeAccountResponse
    searchByBotName(input: searchByBotNameInput!): searchByBotNameResponse
    getServerSideBacktestRequests(
      input: getServerSideBacktestRequestsInput
    ): getServerSideBacktestRequestsResponse
    botList(input: getDcaBotListInput): botListResponse
    botDashboardStats(input: botDashboardStatsInput!): botDashboardStatsResponse
    dealDashboardStats(
      input: dealDashboardStatsInput!
    ): dealDashboardStatsResponse
    dcaBotList(input: getDcaBotListInput): dcaBotListResponse
    comboBotList(input: getDcaBotListInput): comboBotListResponse
    hedgeComboBotList(input: getDcaBotListInput): hedgeComboBotListResponse
    hedgeDCABotList(input: getDcaBotListInput): hedgeComboBotListResponse
    dcaDealList(input: getDcaDealListInput): getDCADealsResponse
    comboDealList(input: getDcaDealListInput): getComboDealsResponse
    hedgeComboDealList(input: getDcaDealListInput): getComboDealsResponse
    hedgeDcaDealList(input: getDcaDealListInput): getDCADealsResponse
    # Closed deals of every kind and stopped grid bots as one server-paged
    # list (spec 200).
    closedTradeList(input: closedTradeListInput): closedTradeListResponse
    # The logical filter fields closedTradeList resolves itself (spec 200 §1.7):
    # lets a dashboard tell whether this backend applies them.
    closedTradeListFilters: [String]
    getBot(input: getBotInput!): getBotResponse
    getDCABot(input: getBotInput!): getDCABotResponse
    getComboBot(input: getBotInput!): getComboBotResponse
    getHedgeComboBot(input: getBotInput!): getHedgeComboBotResponse
    getHedgeDCABot(input: getBotInput!): getHedgeComboBotResponse
    # Spec 347 — Signal Bots. Deals, orders, status, delete and stats use the
    # hedge DCA operations with the Signal Bot id.
    signalBotList(input: getDcaBotListInput): hedgeComboBotListResponse
    getSignalBot(input: getBotInput!): getHedgeComboBotResponse
    # Spec 580 (main-app): the bot's webhook address (and secret) on request.
    # Bot reads answer uuid "" for every caller; each call is a bot event.
    botWebhook(input: botWebhookInput!): botWebhookResponse
    signalBotLog(input: signalBotLogInput!): signalBotLogResponse
    # Whether the current user may use Signal Bots (beta gate on cloud).
    signalBotsAccess: Boolean
    getDCADeals(input: getDCADealsInput): getDCADealsResponse
    getComboDeals: getComboDealsResponse
    getHedgeComboDeals: getComboDealsResponse
    getHedgeDcaDeals: getComboDealsResponse
    getBotOrders(input: getBotOrdersInput!): botOrdersResponse
    getDealOrders(input: getDealOrdersInput!): dealOrdersResponse
    # Closed-deal fees + slippage of the account, one row per quote asset
    # (main-app spec 050 §5.2).
    tradingCostsSummary(
      input: tradingCostsSummaryInput
    ): tradingCostsSummaryResponse
    getComboDealOrders(input: getDealOrdersInput!): dealOrdersResponse
    getHedgeComboDealOrders(input: getDealOrdersInput!): dealOrdersResponse
    getHedgeDCADealOrders(input: getDealOrdersInput!): dealOrdersResponse
    getBotTransactions(input: getBotTransactionsInput!): botTransactionsResponse
    getBotDeals(input: getBotDealsInput): botDealsResponse
    getComboBotDeals(input: getBotDealsInput): botComboDealsResponse
    getHedgeComboBotDeals(input: getBotDealsInput): botComboDealsResponse
    getHedgeDcaBotDeals(input: getBotDealsInput): botComboDealsResponse
    getComboBotDealsById(
      input: getComboBotDealsByIdInput
    ): botComboDealsResponse
    getDCABotDealsById(input: getComboBotDealsByIdInput): botDealsResponse
    getBotDealsStats(input: getBotDealsStatsInput): botDealsStatsResponse
    getBotPairStats(input: getBotPairStatsInput!): botPairStatsResponse
    getBotWindowStats(input: getBotWindowStatsInput!): botWindowStatsResponse
    getComboBotDealsStats(input: getBotDealsStatsInput): botDealsStatsResponse
    getHedgeComboBotDealsStats(
      input: getBotDealsStatsInput
    ): botDealsStatsResponse
    getHedgeDCABotDealsStats(
      input: getBotDealsStatsInput
    ): botDealsStatsResponse
    getBotDcaUsage(input: getBotDealsStatsInput): botDcaUsageResponse
    getComboBotDcaUsage(input: getBotDealsStatsInput): botDcaUsageResponse
    getComboBotMinigrids(input: getBotDealsInput): minigridReponse
    getHedgeComboBotMinigrids(input: getBotDealsInput): minigridReponse
    getProfitByBot(input: getProfitByBot!): getProfitResponse
    getProfitByUser(input: getProfitByUser): getProfitResponse
    getLatestOrders(input: getLatestOrdersInput): getLatestOrdersResponse
    "Every fill of every bot, newest first, one keyset page at a time (spec 391)."
    getOrderTimeline(input: getOrderTimelineInput): getOrderTimelineResponse
    getPortfolioByUser(input: getPortfolioByUser): getPortfolioResponse
    getMessageBot(input: getMessageBotInput): botMessageGetResponse
    getQuantRulesStatus: quantRulesStatusResponse
    resetDealSettings(input: resetDealSettingsInput): resetDealSettingsResponse
    resetComboDealSettings(
      input: resetDealSettingsInput
    ): resetDealSettingsResponse
    getTradingTerminalBotsList(
      input: getTradingTerminalBotsListInput
    ): getTradingTerminalBotsListResponse
    restartBot(input: restartBotInput!): restartResponse
    getBacktests(input: DataGridFilterInput): getBacktestsResponse
    getComboBacktests(input: DataGridFilterInput): getComboBacktestsResponse
    getHedgeComboBacktests(
      input: DataGridFilterInput
    ): getHedgeComboBacktestsResponse
    getHedgeDCABacktests(
      input: DataGridFilterInput
    ): getHedgeDCABacktestsResponse
    getGridBacktests(input: DataGridFilterInput): getGridBacktestsResponse
    getLeverageBracketsByUUID(
      input: getLeverageInput
    ): getLeverageBracketResponse
    getPooledMarginAvailable(
      input: getLeverageInput!
    ): getPooledMarginAvailableResponse
    getBacktestByShareId(
      input: getBacktestsInput!
    ): getBacktestByShareIdResponse
    getComboBacktestByShareId(
      input: getBacktestsInput!
    ): getComboBacktestByShareIdResponse
    getHedgeComboBacktestByShareId(
      input: getBacktestsInput!
    ): getHedgeComboBacktestByShareIdResponse
    getHedgeDCABacktestByShareId(
      input: getBacktestsInput!
    ): getHedgeDCABacktestByShareIdResponse
    getGridBacktestByShareId(
      input: getBacktestsInput!
    ): getGridBacktestByShareIdResponse
    getDCABotSettings(input: getBotSettingsInput!): getDCABotSettingsResponse
    getComboBotSettings(
      input: getBotSettingsInput!
    ): getComboBotSettingsResponse
    getHedgeComboBotSettings(
      input: getBotSettingsInput!
    ): getHedgeComboBotSettingsResponse
    getHedgeDCABotSettings(
      input: getBotSettingsInput!
    ): getHedgeComboBotSettingsResponse
    getGridBotSettings(input: getBotSettingsInput!): getGridBotSettingsResponse
    getBotEvents(input: getBotEventsInput!): getBotEventsResponse
    changeTrail(
      botId: String!
      dealId: String
      limit: Float
      before: Float
    ): changeTrailResponse
    getAllOpenOrders(input: getAllOpenOrdersInput): getAllOpenOrdersResponse
    getAllOpenPositions(
      input: getAllOpenOrdersInput
    ): getAllOpenPositionsResponse
    getBotProfitChartData(
      input: getBotProfitChartDataInput!
    ): getBotProfitChartDataResponse
    compareBalances(input: compareBalancesInput!): compareBalancesResponse
  }
  type Mutation {
    setLargeAccountMode(input: setLargeAccountModeInput!): largeAccountResponse
    moveDealToTerminal(
      input: moveDealToTerminalInput!
    ): moveDealToTerminalResponse
    restoreDeal(input: restoreDealInput!): moveDealToTerminalResponse
    splitDCADeal(input: splitDCADealInput!): splitDCADealResponse
    moveGridToTerminal(
      input: moveGridToTerminalInput!
    ): moveGridToTerminalResponse
    requestServerSideBacktest(
      input: requestServerSideBacktestInput!
    ): requestOnboardingBacktestResponse
    addDealFunds(input: addDealFundsInput!): addFundsResponse
    reduceDealFunds(input: addDealFundsInput!): addFundsResponse
    executeNextDca(input: executeNextDcaInput!): addFundsResponse
    restartDeal(input: restartDealInput!): addFundsResponse
    cancelTerminalDealOrder(
      input: cancelTerminalDealOrderInput!
    ): cancelTerminalDealOrderResponse
    cancelPendingAddFundsDealOrder(
      input: cancelTerminalDealOrderInput!
    ): cancelTerminalDealOrderResponse
    buyDealBaseRemainder(
      input: buyDealBaseRemainderInput!
    ): cancelTerminalDealOrderResponse
    createBot(input: createBotInput!): createBotResponse
    createDCABot(input: createDCABotInput!): createDCABotResponse
    createComboBot(input: createComboBotInput!): createComboBotResponse
    createHedgeComboBot(
      input: createHedgeComboBotInput!
    ): createHedgeComboBotResponse
    changeHedgeComboBot(
      input: changeHedgeComboBotInput!
    ): getHedgeComboBotResponse
    createHedgeDCABot(
      input: createHedgeComboBotInput!
    ): createHedgeComboBotResponse
    changeHedgeDCABot(
      input: changeHedgeComboBotInput!
    ): getHedgeComboBotResponse
    createSignalBot(input: signalBotInput!): createHedgeComboBotResponse
    changeSignalBot(input: changeSignalBotInput!): getHedgeComboBotResponse
    markSignalLogSeen(input: markSignalLogSeenInput!): markSignalLogSeenResponse
    # Spec 347: a new webhook secret; the old one stops working at once.
    regenerateSignalSecret(
      input: regenerateSignalSecretInput!
    ): regenerateSignalSecretResponse
    # Spec 580 (main-app): a new webhook address; the old one stops at once.
    regenerateBotWebhook(input: botWebhookInput!): regenerateBotWebhookResponse
    # Spec 580 (main-app): require a webhook secret (one-way) and issue a new one.
    setBotWebhookSecret(input: botWebhookInput!): regenerateBotWebhookResponse
    changeBotShare(input: changeBotShareInput!): changeBotShareResponse
    changeBot(input: changeBotInput!): getBotResponse
    changeDCABot(input: changeDCABotInput!): getDCABotResponse
    changeComboBot(input: changeComboBotInput!): getComboBotResponse
    changeDCADealSettings(
      input: dcaDealSettingsInput!
    ): updateDCADealSettingsResponse
    changeComboDealSettings(
      input: comboDealSettingsInput!
    ): updateComboDealSettingsResponse
    openDCADeal(input: openDCADeal!): openDCADealResponse
    openComboDeal(input: openDCADeal!): openDCADealResponse
    closeDCADeal(input: closeDCADeal!): openDCADealResponse
    closeComboDeal(input: closeDCADeal!): openDCADealResponse
    changeStatus(input: changeStatusInput!): getBotResponse
    deleteBotMessage(input: deleteBotMessageInput!): deleteBotMessageResponse
    markBotMessageRead(
      input: markBotMessageReadInput!
    ): markBotMessageReadResponse
    deleteBot(input: deleteBotInput!): deleteBotResponse
    mergeDeals(input: mergeDealsInput!): mergeDealsResponse
    adoptDeals(input: adoptDealsInput!): mergeDealsResponse
    mergeComboDeals(input: mergeDealsInput!): mergeDealsResponse
    saveBacktest(input: backtestInput!): saveBacktestsResponse
    saveComboBacktest(input: comboBacktestInput!): saveBacktestsResponse
    saveHedgeComboBacktest(
      input: hedgeComboBacktestInput!
    ): saveBacktestsResponse
    saveHedgeDCABacktest(input: hedgeDCABacktestInput!): saveBacktestsResponse
    saveGridBacktest(input: gridBacktestInput!): saveBacktestsResponse
    setBacktestPermanentStatus(
      input: setBacktestPermanentStatusInput!
    ): saveBacktestsResponse
    setComboBacktestPermanentStatus(
      input: setBacktestPermanentStatusInput!
    ): saveBacktestsResponse
    setHedgeComboBacktestPermanentStatus(
      input: setBacktestPermanentStatusInput!
    ): saveBacktestsResponse
    setHedgeDCABacktestPermanentStatus(
      input: setBacktestPermanentStatusInput!
    ): saveBacktestsResponse
    setBacktestTextFields(
      input: setBacktestTextFieldsInput!
    ): saveBacktestsResponse
    setDealNote(input: setDealNoteInput!): saveBacktestsResponse
    setGridBacktestPermanentStatus(
      input: setBacktestPermanentStatusInput!
    ): saveBacktestsResponse
    deleteBacktests(input: deleteBacktestsInput!): saveBacktestsResponse
    deleteComboBacktests(input: deleteBacktestsInput!): saveBacktestsResponse
    deleteHedgeComboBacktests(
      input: deleteBacktestsInput!
    ): saveBacktestsResponse
    deleteHedgeDCABacktests(input: deleteBacktestsInput!): saveBacktestsResponse
    deleteGridBacktests(input: deleteBacktestsInput!): saveBacktestsResponse
    shareBacktest(input: shareBacktestInput): shareBacktestResponse
    shareComboBacktest(input: shareBacktestInput): shareBacktestResponse
    shareHedgeComboBacktest(input: shareBacktestInput): shareBacktestResponse
    shareHedgeDCABacktest(input: shareBacktestInput): shareBacktestResponse
    shareGridBacktest(input: shareBacktestInput): shareBacktestResponse
    setArchive(input: setArchiveInput!): setArchiveResponse
    closeOrderOnExchange(
      input: closeOrderOnExchangeInput!
    ): closeOrderOnExchangeResponse
    importExchangeOrder(input: importExchangeOrderInput!): createDCABotResponse
    closePositionOnExchange(
      input: closePositionOnExchangeInput!
    ): closePositionOnExchangeResponse
    resetShowError(input: resetShowErrorInput!): resetShowErrorResponse
    manageBalanceDiff(input: manageBalanceDiffInput!): manageBalanceDiffResponse
  }
  input shareBacktestInput {
    _id: String
  }
  type shareBacktestResponse implements BasicResponse {
    status: Status
    reason: String
    data: String
  }
  input changeBotShareInput {
    botId: String!
    type: botTypeEnum!
    share: Boolean!
  }
  type botShare {
    share: Boolean
    shareId: String
  }
  type changeBotShareResponse implements BasicResponse {
    status: Status
    reason: String
    data: botShare
  }
  input getComboBotDealsByIdInput {
    botId: String!
    id: [String!]!
  }
  input getMessageBotInput {
    "unread | read | all; wins over unreadOnly"
    view: String
    "severity: error | warning | info"
    type: String
    botId: String
    unreadOnly: Boolean
    page: Int
    pageSize: Int
    search: String
  }
  input moveDealToTerminalInput {
    botId: ID!
    dealId: ID!
    combo: Boolean!
  }
  input splitDealPieceInput {
    "Share of the held position, 0 to 1; the shares add up to 1"
    share: Float!
    avgPrice: Float!
  }
  input splitDCADealInput {
    botId: ID!
    dealId: ID!
    pieces: [splitDealPieceInput!]!
    copyExits: Boolean!
  }
  type splitDCADealResponse implements BasicResponse {
    status: Status
    reason: String
    data: [String]
  }
  input restoreDealInput {
    botId: ID!
    dealId: ID!
  }
  input moveGridToTerminalInput {
    gridId: ID!
  }
  type moveDealToTerminalResponse implements BasicResponse {
    status: Status
    reason: String
    data: String
  }
  type moveGridToTerminalResponse implements BasicResponse {
    status: Status
    reason: String
    data: String
  }
  input searchByBotNameInput {
    search: String
    type: botTypeEnum!
  }
  type botSearchData {
    name: String
    id: String
  }
  type searchByBotNameResponse implements BasicResponse {
    status: Status
    reason: String
    data: [botSearchData]
  }
  type manageBalanceDiffResponse implements BasicResponse {
    status: Status
    reason: String
  }
  input manageBalanceDiffInput {
    botId: String!
    dealId: String!
    qty: Float!
    side: String!
  }
  input compareBalancesInput {
    botId: String!
    dealId: String!
  }
  type compareBalancesData {
    currentBase: Float
    currentQuote: Float
    realBase: Float
    realQuote: Float
    filledBase: Float
    filledQuote: Float
    feeBase: Float
    feeQuote: Float
    suggestedAction: String
    diffBase: Float
    diffQuote: Float
  }
  type compareBalancesResponse implements BasicResponse {
    status: Status
    reason: String
    data: compareBalancesData
  }
  input dealDashboardStatsInput {
    type: botTypeEnum!
    terminal: Boolean
  }
  type dealDashboardStatsResult {
    normal: Float
    inProfit: Float
    eighty: Float
    max: Float
    unrealizedProfit: Float
    # Sum of the fee-inclusive stats.unrealizedProfitNet (main-app spec 019 §5)
    # and how many of the deals carry it yet.
    unrealizedProfitNet: Float
    unrealizedProfitNetDeals: Float
  }
  type dealDashboardStats {
    result: [dealDashboardStatsResult]
  }
  type dealDashboardStatsResponse implements BasicResponse {
    status: Status
    reason: String
    data: dealDashboardStats
  }
  input botDashboardStatsInput {
    type: botTypeEnum!
    terminal: Boolean
  }
  type botDashboardStatsResult {
    status: BotStatus
    count: Float
  }
  type botDashboardStats {
    result: [botDashboardStatsResult]
    # In positions, USD (main-app spec 019 §4). Computed only when selected.
    inPositionsUsd: Float
    inPositionsCount: Int
    inPositionsUnpriced: Int
  }
  input setLargeAccountModeInput {
    # 'on' | 'auto'. 'off' is refused for users.
    mode: String!
  }
  type largeAccountCounts {
    activeBots: Int!
    openDeals: Int!
    terminalBots: Int!
  }
  type largeAccountThreshold {
    enter: Int!
    leave: Int!
  }
  type largeAccountThresholds {
    activeBots: largeAccountThreshold!
    openDeals: largeAccountThreshold!
    terminalBots: largeAccountThreshold!
  }
  type largeAccount {
    active: Boolean!
    source: String!
    reason: String
    override: String!
    overrideBy: String
    canUserEnable: Boolean!
    canUserRevert: Boolean!
    paperContext: Boolean!
    counts: largeAccountCounts!
    thresholds: largeAccountThresholds!
    computedAt: Date
  }
  type largeAccountResponse implements BasicResponse {
    status: Status
    reason: String
    data: largeAccount
  }
  input getTradingTerminalBotsListInput {
    dataGridInput: DataGridFilterInput
  }
  type botDashboardStatsResponse implements BasicResponse {
    status: Status
    reason: String
    data: botDashboardStats
  }
  input getBotProfitChartDataInput {
    type: botTypeEnum
    id: String
  }
  type profitChartData {
    value: Float
    time: Float
  }
  type getBotProfitChartDataResponse implements BasicResponse {
    status: Status
    reason: String
    data: [profitChartData]
  }
  input resetShowErrorInputData {
    type: botTypeEnum
    id: String
  }
  input resetShowErrorInput {
    data: [resetShowErrorInputData]
  }
  type resetShowErrorResponse implements BasicResponse {
    reason: String
    status: Status
  }
  input getServerSideBacktestRequestsInput {
    type: botTypeEnum
    page: Int
    pageSize: Int
    sortModel: [GridSortItem]
    filterModel: GridFilterModel
  }
  type serverSideBacktestSymbols {
    pair: String
    quoteAsset: String
    baseAsset: String
  }
  type ssbStatusHistory {
    status: String
    time: Float
  }
  type serverSideBacktestRequests {
    symbols: [serverSideBacktestSymbols]
    exchange: Exchange
    exchangeUUID: String
    userId: String
    status: String
    backtestId: String
    type: botTypeEnum
    created: Date
    _id: String
    statusHistory: [ssbStatusHistory]
    statusReason: String
    cost: Float
  }
  type getServerSideBacktestRequestsResponse implements BasicResponse {
    status: Status
    reason: String
    data: [serverSideBacktestRequests]
    total: Float
  }
  type requestOnboardingBacktestResponse implements BasicResponse {
    status: Status
    reason: String
    data: String
  }
  input ServerSideBacktestPayload {
    type: botTypeEnum
    data: BacktestDataInput
    config: inputBacktestConfig
  }
  input serverSideBacktestSymbolsInput {
    pair: String
    quoteAsset: String
    baseAsset: String
  }
  input requestServerSideBacktestInput {
    payload: ServerSideBacktestPayload
    symbols: [serverSideBacktestSymbolsInput]
  }
  input addDealFundsInput {
    dealId: String!
    botId: String!
    qty: String!
    useLimitPrice: Boolean!
    limitPrice: String
    asset: String!
    type: String
    # The deal is a Combo deal. Optional: resolved from the deal when omitted.
    # A Combo add / reduce scales every rung of the deal (MARKET only).
    combo: Boolean
    """
    How an add is placed: market, limit (at limitPrice), chasing limit or
    split. Chasing limit and split are for adding to DCA deals only.
    """
    execution: OrderExecutionInput
    """
    Wait until price reaches this before adding / reducing: nothing is placed
    on the exchange or reserved until then. Market, chasing limit or split
    only (not with a limit). DCA deals only.
    """
    triggerPrice: String
  }
  """
  Execute a DCA deal's next DCA order immediately, at market.
  expectedLevel is the level the dashboard showed the user; the engine refuses
  if the deal has moved on since, so a confirmation can never execute a
  different level than the one it quoted.
  """
  input executeNextDcaInput {
    dealId: String!
    botId: String!
    expectedLevel: Int
    "Spec 233: execute this skipped level (deal.missedLevels) instead of the next one."
    missedLevel: Int
  }
  """
  Cancel and re-place one deal's orders (DCA orders and take profit)
  without restarting the bot. Combo deals pass combo: true.
  """
  input restartDealInput {
    dealId: String!
    botId: String!
    combo: Boolean
  }
  input cancelTerminalDealOrderInput {
    dealId: String!
    botId: String!
    orderId: String!
  }
  input buyDealBaseRemainderInput {
    dealId: String!
    botId: String!
  }
  type addFundsResponse implements BasicResponse {
    status: Status
    reason: String
    data: String
  }
  type cancelTerminalDealOrderResponse implements BasicResponse {
    status: Status
    reason: String
    data: String
  }
  input getPresetByIdInput {
    id: String!
  }
  input importExchangeOrderInput {
    orderId: String!
    exchangeUUID: String!
    symbol: String!
    newBotSettings: importBotSettings
  }
  input importBotSettings {
    symbol: String!
    baseAsset: String!
    quoteAsset: String!
    price: String!
    quantity: String!
    side: String!
  }
  input getLeverageInput {
    uuid: String!
  }
  input getAllOpenOrdersInput {
    exchangeUUID: String!
  }
  input closeOrderOnExchangeInput {
    symbol: String!
    orderId: String!
    exchangeUUID: String!
  }
  input closePositionOnExchangeInput {
    positionId: String!
    exchangeUUID: String!
  }
  type leverageBracket {
    symbol: String
    leverage: Float
    step: Float
    min: Float
  }
  type minigridReponse implements BasicResponse {
    status: Status
    reason: String
    data: [minigrids]
    total: Int
  }
  type closeOrderOnExchangeResponse implements BasicResponse {
    status: Status
    reason: String
    data: String
  }
  type closePositionOnExchangeResponse implements BasicResponse {
    status: Status
    reason: String
    data: String
  }
  """
  USD a connection can still commit when its collateral is pooled across
  coins; data is null when it is not.
  """
  type getPooledMarginAvailableResponse implements BasicResponse {
    status: Status
    reason: String
    data: Float
  }
  type getLeverageBracketResponse implements BasicResponse {
    status: Status
    reason: String
    data: [leverageBracket]
  }
  type getAllOpenOrdersResponse implements BasicResponse {
    status: Status
    reason: String
    data: [openOrder]
  }
  type getAllOpenPositionsResponse implements BasicResponse {
    status: Status
    reason: String
    data: [openPosition]
  }
  type openPosition {
    symbol: String!
    created: Date!
    exchange: Exchange!
    exchangeUUID: String!
    exchangeName: String!
    leverage: String!
    side: String!
    price: String!
    quantity: String!
    baseAssetName: String
    quoteAssetName: String
    positionId: String!
    """
    First claim only, kept for the legacy dashboard. Use linkedBots.
    """
    botId: String
    """
    First claim only, kept for the legacy dashboard. Use linkedBots.
    """
    botName: String
    """
    First claim only, kept for the legacy dashboard. Use linkedBots.
    """
    botType: String
    """
    Every Gainium deal mapping onto this venue position, with the size each
    one holds. A venue position is shared whenever more than one deal has the
    same symbol/side/leverage/margin on the same exchange, and the remainder
    (quantity - sum of sizes) is held outside Gainium.
    """
    linkedBots: [linkedPositionBot!]
    marginType: BotMarginTypeEnum
  }
  type linkedPositionBot {
    botId: String!
    botName: String
    botType: String
    dealId: String
    """
    Base quantity this deal currently holds.
    """
    size: Float
    """
    ASAP bots re-open a deal as soon as one closes.
    """
    startCondition: String
    botStatus: String
  }
  type openOrder {
    symbol: String!
    botId: String
    botName: String
    side: orderSide
    type: orderType
    created: Date
    exchange: Exchange!
    exchangeUUID: String!
    exchangeName: String!
    status: String!
    botType: String
    dealId: String
    price: String!
    quantity: String!
    quoteAssetName: String
    baseAssetName: String
    orderId: String!
    executedQty: String
    clientOrderId: String
    reduceFundsId: String
  }
  type dealStats {
    avgUsage: Float
    avgProfit: Float
    avgTradingTime: Float
    avgTimeInLoss: Float
    avgTimeInProfit: Float
    winRate: Float
  }
  type fullDeal {
    deals: [dcaDeal]
    page: Int
    total: Int
  }
  type fullComboDeal {
    deals: [comboDeal]
    page: Int
    total: Int
  }
  type botDealsResponse implements BasicResponse {
    status: Status
    reason: String
    data: fullDeal
  }
  type botComboDealsResponse implements BasicResponse {
    status: Status
    reason: String
    data: fullComboDeal
  }
  type dealStatsData {
    stats: dealStats
  }
  type botDealsStatsResponse implements BasicResponse {
    status: Status
    reason: String
    data: dealStatsData
  }
  type dcaUsageBucket {
    dcas: Int
    deals: Int
    configured: Int
  }
  type dcaUsageData {
    finished: [dcaUsageBucket]
    active: [dcaUsageBucket]
    maxConfiguredDcas: Int
  }
  type botDcaUsageResponse implements BasicResponse {
    status: Status
    reason: String
    data: dcaUsageData
  }
  input getBacktestsInput {
    shareId: String!
  }
  input getBotOrdersInput {
    id: String!
    shareId: String
    type: botTypeEnum!
    status: String!
    page: Int
    pageSize: Int
    sortModel: [GridSortItem]
    filterModel: GridFilterModel
  }
  input getDealOrdersInput {
    id: String!
    shareId: String
    dealId: String!
    all: Boolean
  }
  input tradingCostsSummaryInput {
    # ms epoch bounds on the deal's closeTime, inclusive.
    from: Float
    to: Float
    # dca | terminal | combo | hedgeDca | hedgeCombo; omitted = all.
    botType: String
  }
  type tradingCostsSummaryResponse implements BasicResponse {
    status: Status
    reason: String
    data: [TradingCosts]
  }
  # Slippage of a deal's executed MARKET orders. Null when none counted.
  type DealSlippage {
    # Sum of the orders' slippageQuote; positive = adverse.
    quote: Float
    # Reference-notional weighted average bps.
    bps: Float
    # MARKET orders counted.
    orders: Int
    # True if any counted order's reference was reconstructed.
    reconstructed: Boolean
  }
  # A finished deal's booked result, decomposed:
  # grossQuote - feesQuote - slippageQuote = netQuote = profit.total in quote.
  type DealCostBreakdown {
    grossQuote: Float
    feesQuote: Float
    feesEstimated: Boolean
    slippageQuote: Float
    netQuote: Float
    # Fees the venue charged in a third asset (BNB/BGB/KCS), valued in quote
    # at each fill's market price. NOT included in feesQuote or netQuote: the
    # deal's books did not deduct them. Null when the deal has none, or none
    # could be valued.
    unbookedFeesQuote: Float
    # true when at least one such fee could not be valued; unbookedFeesQuote
    # covers only the others.
    unbookedFeesPartial: Boolean
    # The assets those fees were charged in.
    unbookedFeeAssets: [String]
    # true when profit.totalUsd already has these fees' USD value subtracted
    # (deals carrying the fee ledger); profit.total never does. For such a
    # deal totalUsd / total is not a plain quote->USD rate:
    # (totalUsd + unbookedFeesUsd) / total is.
    unbookedFeesInUsdProfit: Boolean
    # The USD amount subtracted from profit.totalUsd (fee ledger, priced when
    # the deal closed); null when unbookedFeesInUsdProfit is not true.
    unbookedFeesUsd: Float
  }
  type TradingCosts {
    feesQuote: Float
    slippageQuote: Float
    grossQuote: Float
    netQuote: Float
    deals: Int
    slippageReconstructed: Boolean
    feesEstimated: Boolean
    quoteAsset: String
    # Sum of the deals' DealCostBreakdown.unbookedFeesQuote (not in
    # feesQuote / netQuote); null when no deal had any.
    unbookedFeesQuote: Float
    unbookedFeesPartial: Boolean
    # The part of unbookedFeesQuote whose deals' USD profit already has them
    # subtracted. Never part of netQuote; null when none.
    unbookedFeesInUsdProfitQuote: Float
  }
  input getBotTransactionsInput {
    id: String!
    shareId: String
    page: Int!
  }
  input getBotDealsInput {
    id: String!
    shareId: String
    page: Int!
    status: String!
    pageSize: Int
    sortModel: [GridSortItem]
    filterModel: GridFilterModel
  }
  input getBotDealsStatsInput {
    id: String!
    shareId: String
  }
  input getBotPairStatsInput {
    id: String!
    type: botTypeEnum!
    shareId: String
    """
    Window on the CLOSED deals, by close time (ms). Open deals are always
    included — they are the pair's current position, not history.
    """
    from: Float
    to: Float
  }
  """
  One pair of a bot, derived from its deals. Money is USD unless named
  otherwise; fees are in the pair's quote asset.
  """
  type botPairStats {
    symbol: String
    baseAsset: String
    quoteAsset: String
    closedDeals: Int
    wins: Int
    losses: Int
    realizedProfitUsd: Float
    grossProfitUsd: Float
    grossLossUsd: Float
    profitFactor: FloatOrInfinity
    feesQuote: Float
    """
    Most capital the pair had committed at once: the peak of the summed
    capital of its deals open at the same time.
    """
    peakCapitalUsd: Float
    avgDealDuration: Float
    maxDealDuration: Float
    "Worst intra-deal drawdown of any deal of this pair, as a fraction."
    maxDrawdownPerc: Float
    openDeals: Int
    unrealizedProfitUsd: Float
    openCapitalUsd: Float
  }
  input getBotWindowStatsInput {
    id: String!
    type: botTypeEnum!
    shareId: String
    "Period of the range window: deals by close time (ms), both ends included."
    from: Float
    to: Float
  }
  """
  A bot's performance over a window of closed deals (by close time), derived
  from its deals. Money is USD; percentages are fractions. Return and drawdown
  are over the peak capital the bot had committed at once.
  """
  type botWindowStats {
    "Start of the window (ms); null = lifetime."
    from: Float
    closedDeals: Int
    wins: Int
    losses: Int
    winRate: Float
    realizedProfitUsd: Float
    grossProfitUsd: Float
    grossLossUsd: Float
    profitFactor: FloatOrInfinity
    peakCapitalUsd: Float
    returnOnPeakCapital: Float
    "Deepest fall of realized equity from its peak."
    maxDrawdownUsd: Float
    maxDrawdownPerc: Float
    avgDealDuration: Float
    maxDealDuration: Float
    maxDealProfitUsd: Float
    maxDealLossUsd: Float
    avgDealProfitUsd: Float
    avgDealLossUsd: Float
    maxConsecutiveWins: Int
    maxConsecutiveLosses: Int
    avgWinningDealDuration: Float
    maxWinningDealDuration: Float
    avgLosingDealDuration: Float
    maxLosingDealDuration: Float
    firstCloseTime: Float
  }
  type botWindowStatsData {
    "ms epoch of the last stats reset; null if never reset."
    resetStatsAfter: Float
    lifetime: botWindowStats
    "Deals closed since resetStatsAfter; null if never reset."
    sinceChange: botWindowStats
    "The asked-for period; null without from / to."
    range: botWindowStats
  }
  type botWindowStatsResponse implements BasicResponse {
    status: Status
    reason: String
    data: botWindowStatsData
  }
  type botPairStatsResponse implements BasicResponse {
    status: Status
    reason: String
    data: [botPairStats]
  }
  type fullOrders {
    orders: [botOrder]
    page: Int
    total: Int
  }
  type botShare {
    share: Boolean
    shareId: String
  }
  type dealOrdersResponse implements BasicResponse {
    status: Status
    reason: String
    data: [botOrder]
  }
  type botOrdersResponse implements BasicResponse {
    status: Status
    reason: String
    data: fullOrders
  }
  type fullTransactions {
    transactions: [botTransaction]
    page: Int
    total: Int
  }
  type botTransactionsResponse implements BasicResponse {
    status: Status
    reason: String
    data: fullTransactions
  }
  type gridSettings {
    settings: botSettings
    exchange: String
    exchangeUUID: String
    baseAsset: String
    quoteAsset: String
    created: Date
    updated: Date
    vars: botVars
  }
  type getGridBotSettingsResponse implements BasicResponse {
    status: Status
    reason: String
    data: gridSettings
  }
  type botEventCounts {
    recent: Float
    deals: Float
    alerts: Float
  }
  type changeTrailActor {
    type: String!
    runId: String
    messageId: String
    decisionId: String
  }
  type changeTrailChange {
    path: String!
    before: StringOrAny
    after: StringOrAny
  }
  type changeTrailEntry {
    _id: String
    userId: String!
    botId: String!
    botType: String!
    dealId: String
    scope: String!
    action: String!
    actor: changeTrailActor!
    changes: [changeTrailChange]
    reason: String
    paperContext: Boolean
    created: Date
  }
  type changeTrailResponse implements BasicResponse {
    status: Status
    reason: String
    data: [changeTrailEntry]
  }
  type getBotEventsResponse implements BasicResponse {
    status: Status
    reason: String
    data: [botEvent]
    total: Float
    counts: botEventCounts
  }
  scalar StringOrAny
  type botEvent {
    botId: String!
    botType: botTypeEnum!
    userId: String!
    event: String!
    description: String
    type: String
    created: Date!
    _id: String
    metadata: StringOrAny
    deal: String
    symbol: String
  }
  type dcaSettings {
    settings: DCABotSettings
    exchange: String
    exchangeUUID: String
    baseAsset: [String]
    quoteAsset: [String]
    created: Date
    updated: Date
    vars: botVars
    pairSource: botPairSource
  }
  type comboSettings {
    settings: ComboBotSettings
    exchange: String
    exchangeUUID: String
    baseAsset: [String]
    quoteAsset: [String]
    created: Date
    updated: Date
    vars: botVars
    pairSource: botPairSource
  }
  type getDCABotSettingsResponse implements BasicResponse {
    status: Status
    reason: String
    data: dcaSettings
  }
  type getComboBotSettingsResponse implements BasicResponse {
    status: Status
    reason: String
    data: comboSettings
  }
  type getHedgeComboBotSettingsResponseData {
    long: comboSettings
    short: comboSettings
    sharedSettings: sharedSettings
    created: Date
    updated: Date
  }
  type getHedgeComboBotSettingsResponse implements BasicResponse {
    status: Status
    reason: String
    data: getHedgeComboBotSettingsResponseData
  }
  input getBotSettingsInput {
    botId: String!
    shareId: String
  }
  input getBotEventsInput {
    botId: String!
    page: Float
    pageSize: Float
    sortModel: [GridSortItem]
    filterModel: GridFilterModel
    hedge: Boolean
    combo: Boolean
    category: String
    types: [String]
    dealId: String
    dealSymbol: String
    dealFrom: Float
  }
  type SplitTime {
    d: String
    h: String
    min: String
    s: String
  }
  input inputSplitTime {
    d: String
    h: String
    min: String
    s: String
  }
  input GridSortItem {
    field: String
    sort: String
  }
  input GridFilterItem {
    field: String
    operator: String
    columnField: String @deprecated(reason: "Use 'field' instead.")
    operatorValue: String @deprecated(reason: "Use 'operator' instead.")
    value: StringOrArrayOfStrings
    id: StringOrNumber
    fromInput: String
  }
  input GridFilterModel {
    items: [GridFilterItem]
    linkOperator: String
    quickFilterValues: [GridFilterItem]
    quickFilterLogicOperator: String
    logicOperator: String
  }
  input getDcaBotListInput {
    all: Boolean
    status: [BotStatus]
    dataGridInput: DataGridFilterInput
  }
  input getDcaDealListInput {
    botId: String
    exchange: String
    userId: String
    status: [DCADealStatusEnum]
    paperContext: Boolean
    terminal: Boolean
    dataGridInput: DataGridFilterInput
    # hedgeDcaDealList only: Signal Bot deals instead of hedge DCA deals (spec 347).
    signal: Boolean
  }
  type financialBacktest {
    netProfitTotal: Float
    netProfitTotalUsd: Float
    grossProfit: Float
    grossProfitUsd: Float
    grossLoss: Float
    grossLossUsd: Float
    avgGrossProfit: Float
    avgGrossProfitUsd: Float
    avgGrossLoss: Float
    avgGrossLossUsd: Float
    avgNetProfit: Float
    avgNetProfitUsd: Float
    avgNetDaily: Float
    avgNetDailyUsd: Float
    unrealizedPnL: Float
    unrealizedPnLUsd: Float
    unrealizedPnLPerc: Float
    unrealizedUsage: Float
    maxDealProfit: Float
    maxDealLoss: Float
    maxDealProfitUsd: Float
    maxDealLossUsd: Float
    maxRunUp: Float
    maxRunUpUsd: Float
    maxDrawDown: Float
    maxDrawDownUsd: Float
    maxDrawDownEquityUsd: Float
    maxDrawDownEquityPerc: Float
    netProfitTotalPerc: Float
    grossProfitPerc: Float
    grossLossPerc: Float
    avgGrossProfitPerc: Float
    avgGrossLossPerc: Float
    avgNetProfitPerc: Float
    avgNetDailyPerc: Float
    annualizedReturn: FloatOrInfinity
    maxDealProfitPerc: Float
    maxDealLossPerc: Float
    maxRunUpPerc: Float
    maxDrawDownPerc: Float
    initialBalanceUsd: Float
    stDevWinningTrade: Float
    stDevLosingTrade: Float
    stDownDevLosingTrade: Float
  }
  type financialGridBacktest {
    freeProfitTotal: Float
    freeProfitTotalUsd: Float
    profitTotal: String
    profitTotalUsd: Float
    budgetUsd: Float
    avgNetDaily: String
    avgNetDailyUsd: Float
    avgTransactionProfit: String
    avgTransactionProfitUsd: Float
    initialBalances: String
    initialBalancesUsd: Float
    currentBalances: String
    currentBalancesUsd: Float
    valueChange: String
    valueChangeUsd: Float
    startPrice: String
    lastPrice: String
    breakevenPrice: Float
    initialBalancesByAsset: balanceInBacktest
    currentBalancesByAsset: balanceInBacktest
    profitTotalPerc: Float
    avgNetDailyPerc: Float
    annualizedReturn: FloatOrInfinity
    valueChangePerc: Float
    avgTransactionProfitPerc: Float
  }
  type balanceInBacktest {
    base: String
    quote: String
  }
  input balance {
    base: String
    quote: String
  }
  input financialGridBacktestInput {
    freeProfitTotal: Float
    freeProfitTotalUsd: Float
    profitTotal: String
    profitTotalUsd: Float
    budgetUsd: Float
    avgNetDaily: String
    avgNetDailyUsd: Float
    avgTransactionProfit: String
    avgTransactionProfitUsd: Float
    initialBalances: String
    initialBalancesUsd: Float
    currentBalances: String
    currentBalancesUsd: Float
    valueChange: String
    valueChangeUsd: Float
    startPrice: String
    lastPrice: String
    breakevenPrice: Float
    initialBalancesByAsset: balance
    currentBalancesByAsset: balance
    profitTotalPerc: Float
    avgNetDailyPerc: Float
    annualizedReturn: FloatOrInfinity
    valueChangePerc: Float
    avgTransactionProfitPerc: Float
  }
  input inputFinancialBacktest {
    netProfitTotal: Float
    netProfitTotalUsd: Float
    grossProfit: Float
    grossProfitUsd: Float
    grossLoss: Float
    grossLossUsd: Float
    avgGrossProfit: Float
    avgGrossProfitUsd: Float
    avgGrossLoss: Float
    avgGrossLossUsd: Float
    avgNetProfit: Float
    avgNetProfitUsd: Float
    avgNetDaily: Float
    avgNetDailyUsd: Float
    unrealizedPnL: Float
    unrealizedPnLUsd: Float
    unrealizedPnLPerc: Float
    maxDealProfit: Float
    maxDealLoss: Float
    maxDealProfitUsd: Float
    maxDealLossUsd: Float
    maxRunUp: Float
    maxRunUpUsd: Float
    maxDrawDown: Float
    maxDrawDownUsd: Float
    maxDrawDownEquityUsd: Float
    maxDrawDownEquityPerc: Float
    netProfitTotalPerc: Float
    grossProfitPerc: Float
    grossLossPerc: Float
    avgGrossProfitPerc: Float
    avgGrossLossPerc: Float
    avgNetProfitPerc: Float
    avgNetDailyPerc: Float
    annualizedReturn: FloatOrInfinity
    maxDealProfitPerc: Float
    maxDealLossPerc: Float
    maxRunUpPerc: Float
    maxDrawDownPerc: Float
    initialBalanceUsd: Float
    stDevWinningTrade: Float
    stDevLosingTrade: Float
    stDownDevLosingTrade: Float
    unrealizedUsage: Float
  }
  type durationBacktest {
    avgDealDuration: Float
    avgSplitDealDuration: SplitTime
    firstDataTime: Float
    lastDataTime: Float
    loadingDataTime: Float
    processingDataTime: Float
    botWorkingTime: SplitTime
    botWorkingTimeNumber: Float
    maxDealDuration: SplitTime
    maxDealDurationTime: Float
    periodName: String
    avgWinningTrade: Float
    maxWinningTrade: Float
    avgLosingTrade: Float
    maxLosingTrade: Float
  }
  type durationGridBacktest {
    firstDataTime: Float
    lastDataTime: Float
    loadingDataTime: Float
    processingDataTime: Float
    botWorkingTime: SplitTime
    botWorkingTimeNumber: Float
    periodName: String
  }
  input durationGridBacktestInput {
    firstDataTime: Float
    lastDataTime: Float
    loadingDataTime: Float
    processingDataTime: Float
    botWorkingTime: inputSplitTime
    botWorkingTimeNumber: Float
    periodName: String
  }
  input inputDurationBacktest {
    avgDealDuration: Float
    avgSplitDealDuration: inputSplitTime
    firstDataTime: Float
    lastDataTime: Float
    loadingDataTime: Float
    processingDataTime: Float
    botWorkingTime: inputSplitTime
    botWorkingTimeNumber: Float
    maxDealDuration: inputSplitTime
    maxDealDurationTime: Float
    periodName: String
    avgWinningTrade: Float
    maxWinningTrade: Float
    avgLosingTrade: Float
    maxLosingTrade: Float
  }
  input setBacktestPermanentStatusInput {
    id: String!
    savePermanent: Boolean!
  }
  input setBacktestTextFieldsInput {
    type: botTypeEnum!
    id: String!
    name: String
    note: String
  }
  input setDealNoteInput {
    type: botTypeEnum!
    id: String!
    note: String
  }
  type usageBacktest {
    maxTheoreticalUsage: Float
    maxRealUsage: Float
    avgRealUsage: Float
    maxTheoreticalUsageWithRate: Float
  }
  input inputUsageBacktest {
    maxTheoreticalUsage: Float
    maxRealUsage: Float
    avgRealUsage: Float
    maxTheoreticalUsageWithRate: Float
  }
  type numericalBacktest {
    all: Float
    profit: Float
    loss: Float
    open: Float
    closed: Float
    maxConsecutiveWins: Float
    maxConsecutiveLosses: Float
    maxDCATriggered: Float
    avgDCATriggered: Float
    dealsPerDay: Float
    coveredPriceDeviation: Float
    actualPriceDeviation: Float
    liquidationEvents: Float
    confidenceGrade: String
    dealsForConfidenceGrade: Float
    priceDeviation: Float
  }
  type numericalGridBacktest {
    all: Float
    transactionsPerDay: Float
    buy: Float
    sell: Float
  }
  input numericalGridBacktestInput {
    all: Float
    transactionsPerDay: Float
    buy: Float
    sell: Float
  }
  input inputNumericalBacktest {
    all: Float
    profit: Float
    loss: Float
    open: Float
    closed: Float
    maxConsecutiveWins: Float
    maxConsecutiveLosses: Float
    maxDCATriggered: Float
    avgDCATriggered: Float
    dealsPerDay: Float
    coveredPriceDeviation: Float
    actualPriceDeviation: Float
    liquidationEvents: Float
    confidenceGrade: String
    dealsForConfidenceGrade: Float
    priceDeviation: Float
  }
  type bnhRatio {
    value: Float
    valueUsd: Float
    perc: Float
  }
  input inputBnhRatio {
    value: Float
    valueUsd: Float
    perc: Float
  }
  type ratiosBacktest {
    profitFactor: FloatOrInfinity
    profitByPeriod: [Float]
    buyAndHold: bnhRatio
    periodRatio: Float
    sharpe: Float
    sortino: Float
    cwr: Float
  }
  type ratiosGridBacktest {
    profitByPeriod: [Float]
    buyAndHold: bnhRatio
    periodRatio: Float
    sharpe: Float
    sortino: Float
    cwr: Float
  }
  input ratiosGridBacktestInput {
    profitByPeriod: [Float]
    buyAndHold: inputBnhRatio
    periodRatio: Float
    sharpe: Float
    sortino: Float
    cwr: Float
  }
  input inputRatiosBacktest {
    profitFactor: FloatOrInfinity
    profitByPeriod: [Float]
    buyAndHold: inputBnhRatio
    periodRatio: Float
    sharpe: Float
    sortino: Float
    cwr: Float
  }
  type backtestConfig {
    userFee: String
    slippage: String
    firstDataTime: Float
    lastDataTime: Float
    RFR: String
    MAR: String
    usage: String
    pair: String
    multiIdependent: Boolean
    multiCombined: Boolean
  }
  type SymbolStatsDeals {
    profit: Float
    loss: Float
    open: Float
  }
  type SymbolStatsProfit {
    total: Float
    totalUsd: Float
    perc: Float
  }
  type SymbolStats {
    pair: String
    deals: SymbolStatsDeals
    netProfit: SymbolStatsProfit
    dailyReturn: SymbolStatsProfit
    profitAsset: String
    winRate: Float
    profitFactor: String
    maxDealDuration: SplitTime
    avgDealDuration: SplitTime
  }
  "The process that produced a stored backtest result, when it is not a plain backtest"
  type backtestResultSource {
    kind: String
    id: String
    variant: String
    status: String
    "0 … 100"
    progress: Float
  }
  type backtest {
    serverSide: Boolean
    source: backtestResultSource
    noData: Boolean
    maxLeverage: Float
    _id: String
    financial: financialBacktest
    duration: durationBacktest
    usage: usageBacktest
    numerical: numericalBacktest
    ratios: ratiosBacktest
    interval: String
    quoteRate: Float
    symbol: String
    baseAsset: String
    quoteAsset: String
    userId: String
    time: Float
    exchange: String
    exchangeUUID: String
    settings: DCABotSettings
    savePermanent: Boolean
    shareId: String
    value: Float
    author: String
    sent: Boolean
    additionalExchanges: [String]
    config: backtestConfig
    note: String
    multi: Boolean
    multiPairs: Float
    symbolStats: [SymbolStats]
    periodicStats: [PeriodicStats]
    dealStats: BacktestDealStats
    randomEdge: BacktestRandomEdge
    messages: [String]
  }
  type BacktestDealStatsHistogram {
    from: Float
    step: Float
    counts: [Float]
  }
  type BacktestDealStatsDuration {
    mean: Float
    p50: Float
    p95: Float
    max: Float
  }
  type BacktestDealStats {
    closed: Float
    winners: Float
    mean: Float
    sd: Float
    min: Float
    max: Float
    p5: Float
    p25: Float
    p50: Float
    p75: Float
    p95: Float
    histogram: BacktestDealStatsHistogram
    duration: BacktestDealStatsDuration
  }
  type BacktestReturnStats {
    n: Float
    mean: Float
    sd: Float
  }
  type BacktestRandomEdge {
    time: Float
    strategy: BacktestReturnStats
    random: BacktestReturnStats
    t: Float
    verdict: String
  }
  type PeriodicStats {
    period: String
    startTime: Float
    netResult: Float
    drawdown: Float
    runup: Float
    deals: SymbolStatsDeals
  }
  type comboBacktest {
    source: backtestResultSource
    serverSide: Boolean
    noData: Boolean
    maxLeverage: Float
    _id: String
    financial: financialBacktest
    duration: durationBacktest
    usage: usageBacktest
    numerical: numericalBacktest
    ratios: ratiosBacktest
    interval: String
    quoteRate: Float
    symbol: String
    baseAsset: String
    quoteAsset: String
    userId: String
    time: Float
    exchange: String
    exchangeUUID: String
    settings: ComboBotSettings
    savePermanent: Boolean
    shareId: String
    value: Float
    author: String
    sent: Boolean
    additionalExchanges: [String]
    config: backtestConfig
    note: String
    multi: Boolean
    multiPairs: Float
    symbolStats: [SymbolStats]
    periodicStats: [PeriodicStats]
    dealStats: BacktestDealStats
    randomEdge: BacktestRandomEdge
    messages: [String]
  }
  type hedgeComboBacktestHedgeResult {
    financial: financialBacktest
    duration: durationBacktest
    usage: usageBacktest
    numerical: numericalBacktest
    ratios: ratiosBacktest
  }
  type hedgeComboBacktestSideResult {
    noData: Boolean
    maxLeverage: Float
    financial: financialBacktest
    duration: durationBacktest
    usage: usageBacktest
    numerical: numericalBacktest
    ratios: ratiosBacktest
    interval: String
    quoteRate: Float
    precision: Float
    multi: Boolean
    multiPairs: Float
    symbolStats: [SymbolStats]
    periodicStats: [PeriodicStats]
    dealStats: BacktestDealStats
    messages: [String]
  }
  type hedgeComboBacktestSideConfig {
    symbol: String
    baseAsset: String
    quoteAsset: String
    exchange: String
    exchangeUUID: String
    settings: ComboBotSettings
    duration: durationBacktest
  }
  type hedgeDCABacktestSideConfig {
    symbol: String
    baseAsset: String
    quoteAsset: String
    exchange: String
    exchangeUUID: String
    settings: DCABotSettings
    duration: durationBacktest
  }
  type hedgeComboBacktest {
    _id: String
    serverSide: Boolean
    hedgeResult: hedgeComboBacktestHedgeResult
    longResult: hedgeComboBacktestSideResult
    shortResult: hedgeComboBacktestSideResult
    long: hedgeComboBacktestSideConfig
    short: hedgeComboBacktestSideConfig
    userId: String
    time: Float
    savePermanent: Boolean
    config: backtestConfig
    archive: Boolean
    author: String
    sent: Boolean
    note: String
    shareId: String
  }
  type hedgeDCABacktest {
    _id: String
    serverSide: Boolean
    hedgeResult: hedgeComboBacktestHedgeResult
    longResult: hedgeComboBacktestSideResult
    shortResult: hedgeComboBacktestSideResult
    long: hedgeDCABacktestSideConfig
    short: hedgeDCABacktestSideConfig
    userId: String
    time: Float
    savePermanent: Boolean
    config: backtestConfig
    archive: Boolean
    author: String
    sent: Boolean
    note: String
    shareId: String
  }
  type gridBacktest {
    serverSide: Boolean
    noData: Boolean
    maxLeverage: Float
    _id: String
    financial: financialGridBacktest
    duration: durationGridBacktest
    numerical: numericalGridBacktest
    ratios: ratiosGridBacktest
    interval: String
    quoteRate: Float
    symbol: String
    baseAsset: String
    quoteAsset: String
    userId: String
    time: Float
    exchange: String
    exchangeUUID: String
    settings: botSettings
    savePermanent: Boolean
    shareId: String
    position: gridBacktestPosition
    value: Float
    author: String
    sent: Boolean
    firstUsdRate: Float
    lastUsdRate: Float
    additionalExchanges: [String]
    config: backtestConfig
    note: String
  }
  type gridBacktestPosition {
    count: Float
    qty: Float
    price: Float
    side: String
    pnl: gridBacktestPositinPnl
  }
  type gridBacktestPositinPnl {
    value: Float
    perc: Float
  }
  type getGridBacktestsResponse implements BasicResponse {
    status: Status
    reason: String
    data: [gridBacktest]
    total: Float
  }
  type getBacktestsResponse implements BasicResponse {
    status: Status
    reason: String
    data: [backtest]
    total: Float
  }
  type getComboBacktestsResponse implements BasicResponse {
    status: Status
    reason: String
    data: [comboBacktest]
    total: Float
  }
  type getHedgeComboBacktestsResponse implements BasicResponse {
    status: Status
    reason: String
    data: [hedgeComboBacktest]
    total: Float
  }
  type getHedgeDCABacktestsResponse implements BasicResponse {
    status: Status
    reason: String
    data: [hedgeDCABacktest]
    total: Float
  }
  type getBacktestByShareIdResponse implements BasicResponse {
    status: Status
    reason: String
    data: backtest
  }
  type getComboBacktestByShareIdResponse implements BasicResponse {
    status: Status
    reason: String
    data: comboBacktest
  }
  type getHedgeComboBacktestByShareIdResponse implements BasicResponse {
    status: Status
    reason: String
    data: hedgeComboBacktest
  }
  type getHedgeDCABacktestByShareIdResponse implements BasicResponse {
    status: Status
    reason: String
    data: hedgeDCABacktest
  }
  type getGridBacktestByShareIdResponse implements BasicResponse {
    status: Status
    reason: String
    data: gridBacktest
  }
  type saveBacktestsResponse implements BasicResponse {
    status: Status
    reason: String
    data: String
  }
  input gridBacktestInput {
    noData: Boolean
    maxLeverage: Float
    financial: financialGridBacktestInput
    duration: durationGridBacktestInput
    numerical: numericalGridBacktestInput
    ratios: ratiosGridBacktestInput
    interval: String
    quoteRate: Float
    symbol: String
    baseAsset: String
    quoteAsset: String
    userId: String
    time: Float
    exchange: String
    exchangeUUID: String
    settings: createBotInput
    savePermanent: Boolean
    position: inputGridBacktestPosition
    firstUsdRate: Float
    lastUsdRate: Float
    config: inputBacktestConfig
  }
  input inputGridBacktestPosition {
    count: Float
    qty: Float
    price: Float
    side: String
    pnl: inputGridBacktestPositinPnl
  }
  input inputGridBacktestPositinPnl {
    value: Float
    perc: Float
  }
  input inputBacktestConfig {
    userFee: String
    slippage: String
    firstDataTime: Float
    lastDataTime: Float
    RFR: String
    MAR: String
    usage: String
    pair: String
    multiIdependent: Boolean
    multiCombined: Boolean
    periodName: String
  }
  input SymbolStatsDealsInput {
    profit: Float
    loss: Float
    open: Float
  }
  input SymbolStatsProfitInput {
    total: Float
    totalUsd: Float
    perc: Float
  }
  input SymbolStatsInput {
    pair: String
    deals: SymbolStatsDealsInput
    netProfit: SymbolStatsProfitInput
    dailyReturn: SymbolStatsProfitInput
    profitAsset: String
    winRate: Float
    profitFactor: String
    maxDealDuration: inputSplitTime
    avgDealDuration: inputSplitTime
  }
  input backtestInput {
    noData: Boolean
    maxLeverage: Float
    financial: inputFinancialBacktest
    duration: inputDurationBacktest
    usage: inputUsageBacktest
    numerical: inputNumericalBacktest
    ratios: inputRatiosBacktest
    interval: String
    quoteRate: Float
    symbol: String
    baseAsset: String
    quoteAsset: String
    userId: String
    time: Float
    exchange: String
    exchangeUUID: String
    settings: createDCABotInput
    savePermanent: Boolean
    config: inputBacktestConfig
    multi: Boolean
    multiPairs: Float
    symbolStats: [SymbolStatsInput]
    periodicStats: [PeriodicStatsInput]
    dealStats: BacktestDealStatsInput
    messages: [String]
  }
  input BacktestDealStatsHistogramInput {
    from: Float
    step: Float
    counts: [Float]
  }
  input BacktestDealStatsDurationInput {
    mean: Float
    p50: Float
    p95: Float
    max: Float
  }
  input BacktestDealStatsInput {
    closed: Float
    winners: Float
    mean: Float
    sd: Float
    min: Float
    max: Float
    p5: Float
    p25: Float
    p50: Float
    p75: Float
    p95: Float
    histogram: BacktestDealStatsHistogramInput
    duration: BacktestDealStatsDurationInput
  }
  input PeriodicStatsInput {
    period: String
    startTime: Float
    netResult: Float
    drawdown: Float
    runup: Float
    deals: SymbolStatsDealsInput
  }
  input comboBacktestInput {
    noData: Boolean
    maxLeverage: Float
    financial: inputFinancialBacktest
    duration: inputDurationBacktest
    usage: inputUsageBacktest
    numerical: inputNumericalBacktest
    ratios: inputRatiosBacktest
    interval: String
    quoteRate: Float
    symbol: String
    baseAsset: String
    quoteAsset: String
    userId: String
    time: Float
    exchange: String
    exchangeUUID: String
    settings: createComboBotInput
    savePermanent: Boolean
    config: inputBacktestConfig
    multi: Boolean
    multiPairs: Float
    symbolStats: [SymbolStatsInput]
    periodicStats: [PeriodicStatsInput]
    dealStats: BacktestDealStatsInput
    messages: [String]
  }
  input hedgeComboBacktestInputHedgeResult {
    financial: inputFinancialBacktest
    duration: inputDurationBacktest
    usage: inputUsageBacktest
    numerical: inputNumericalBacktest
    ratios: inputRatiosBacktest
  }
  input hedgeComboBacktestInputSideResult {
    noData: Boolean
    maxLeverage: Float
    financial: inputFinancialBacktest
    duration: inputDurationBacktest
    usage: inputUsageBacktest
    numerical: inputNumericalBacktest
    ratios: inputRatiosBacktest
    interval: String
    quoteRate: Float
    precision: Float
    multi: Boolean
    multiPairs: Float
    symbolStats: [SymbolStatsInput]
    periodicStats: [PeriodicStatsInput]
    dealStats: BacktestDealStatsInput
    messages: [String]
  }
  input hedgeComboBacktestInputSideConfig {
    symbol: String
    baseAsset: String
    quoteAsset: String
    exchange: String
    exchangeUUID: String
    settings: createComboBotInput
    duration: inputDurationBacktest
  }
  input hedgeDCABacktestInputSideConfig {
    symbol: String
    baseAsset: String
    quoteAsset: String
    exchange: String
    exchangeUUID: String
    settings: createDCABotInput
    duration: inputDurationBacktest
  }
  input hedgeComboBacktestInput {
    hedgeResult: hedgeComboBacktestInputHedgeResult
    longResult: hedgeComboBacktestInputSideResult
    shortResult: hedgeComboBacktestInputSideResult
    long: hedgeComboBacktestInputSideConfig
    short: hedgeComboBacktestInputSideConfig
    userId: String
    time: Float
    savePermanent: Boolean
    config: inputBacktestConfig
    archive: Boolean
    author: String
    sent: Boolean
    note: String
    shareId: String
  }
  input hedgeDCABacktestInput {
    hedgeResult: hedgeComboBacktestInputHedgeResult
    longResult: hedgeComboBacktestInputSideResult
    shortResult: hedgeComboBacktestInputSideResult
    long: hedgeDCABacktestInputSideConfig
    short: hedgeDCABacktestInputSideConfig
    userId: String
    time: Float
    savePermanent: Boolean
    config: inputBacktestConfig
    archive: Boolean
    author: String
    sent: Boolean
    note: String
    shareId: String
  }
  input deleteBacktestsInput {
    ids: [String]
  }
  type messageData {
    _id: String
    userId: String!
    botId: String!
    botName: String
    botType: String
    message: String!
    time: Float
    type: String
    paperContext: Boolean
    terminal: Boolean
    symbol: String
    exchange: String
    isRead: Boolean
    readAt: Float
  }
  type botMessageList {
    result: [messageData]
  }
  type botMessageGetResponse implements BasicResponse {
    status: Status
    reason: String
    data: botMessageList
    total: Float
  }
  type quantRulesCooldown {
    exchangeUUID: String
    exchange: String
    symbol: String
    scope: String
    level: Int
    until: String
    violationCount24h: Int
  }
  type quantRulesStatusResponse implements BasicResponse {
    status: Status
    reason: String
    data: [quantRulesCooldown]
  }
  type restartResponse implements BasicResponse {
    status: Status
    reason: String
    data: String
  }
  enum BotStatus {
    closed
    open
    range
    error
    archive
    monitoring
  }
  enum Prioritize {
    level
    gridStep
  }
  enum Exchange {
    binance
    kucoin
    ftx
    bybit
    binanceUS
    ftxUS
    paperBinance
    paperFtx
    paperKucoin
    paperBybit
    binanceUsdm
    binanceCoinm
    paperBinanceUsdm
    paperBinanceCoinm
    bybitInverse
    bybitLinear
    paperBybitInverse
    paperBybitLinear
    okx
    okxLinear
    okxInverse
    paperOkx
    paperOkxLinear
    paperOkxInverse
    coinbase
    paperCoinbase
    kucoinLinear
    kucoinInverse
    paperKucoinLinear
    paperKucoinInverse
    bitget
    paperBitget
    bitgetUsdm
    paperBitgetUsdm
    bitgetCoinm
    paperBitgetCoinm
    mexc
    paperMexc
    hyperliquid
    paperHyperliquid
    hyperliquidLinear
    paperHyperliquidLinear
    kraken
    paperKraken
    krakenUsdm
    paperKrakenUsdm
    asterUsdm
    paperAsterUsdm
    aster
    paperAster
    krakenCoinm
    paperKrakenCoinm
  }
  enum CurrencyEnum {
    quote
    base
  }
  enum TpSlConditionEnum {
    valueChanged
    priceReached
  }
  enum TpSlActionEnum {
    stop
    stopAndSell
  }
  input openDCADeal {
    botId: String!
    symbol: String
  }
  input resetDealSettingsInput {
    botId: String!
    dealId: String!
  }
  enum CloseDCATypeEnum {
    leave
    cancel
    closeByLimit
    closeByMarket
  }
  input closeDCADeal {
    botId: String!
    dealId: String!
    type: CloseDCATypeEnum
    """
    How to close (spec 249). When set, it replaces type's market/limit
    choice: market, limit, chasing limit or split, with its own timeout.
    """
    execution: OrderExecutionInput
    """
    A limit close at this price (spec 249). Only with execution mode limit.
    """
    limitPrice: Float
  }
  type botSettings {
    pair: String
    topPrice: Float
    lowPrice: Float
    levels: Int
    gridStep: Float
    budget: Float
    ordersInAdvance: Float
    useOrderInAdvance: Boolean
    prioritize: Prioritize
    profitCurrency: CurrencyEnum
    orderFixedIn: CurrencyEnum
    sellDisplacement: Float
    name: String
    gridType: GridTypeEnum
    tpSl: Boolean
    tpSlCondition: TpSlConditionEnum
    tpSlAction: TpSlActionEnum
    sl: Boolean
    slCondition: TpSlConditionEnum
    slAction: TpSlActionEnum
    tpPerc: Float
    slPerc: Float
    tpTopPrice: Float
    slLowPrice: Float
    updatedBudget: Boolean
    useStartPrice: Boolean
    startPrice: String
    marginType: BotMarginTypeEnum
    leverage: Float
    futures: Boolean
    coinm: Boolean
    newProfit: Boolean
    newBalance: Boolean
    strategy: StrategyEnum
    futuresStrategy: FuturesStrategyEnum
    slLimit: Boolean
    tpSlLimit: Boolean
    feeOrder: Boolean
    skipBalanceCheck: Boolean
    trailingUp: Boolean
    trailingUpLimit: Float
    trailingDown: Boolean
    trailingDownLimit: Float
  }
  type botListResponse implements BasicResponse {
    status: Status
    reason: String
    data: [fullBot]
    total: Float
  }
  type resetDealSettingsResponse implements BasicResponse {
    status: Status
    reason: String
    data: String
  }
  type dcaBotListResponse implements BasicResponse {
    status: Status
    reason: String
    data: [fullDCABot]
    total: Float
  }
  type hedgeComboBotListResponse implements BasicResponse {
    status: Status
    reason: String
    data: [fullHedgeComboBot]
    total: Float
  }
  type comboBotListResponse implements BasicResponse {
    status: Status
    reason: String
    data: [fullComboBot]
    total: Float
  }
  type openDCADealResponse implements BasicResponse {
    status: Status
    reason: String
    data: String
  }
  input getBotInput {
    id: String!
    shareId: String
  }
  input getDCADealsInput {
    terminal: Boolean
  }
  input setArchiveInput {
    botIds: [String!]!
    archive: Boolean!
    type: botTypeEnum!
  }
  input setArchiveMultiPairInput {
    botIds: [String!]!
    archive: Boolean!
  }
  type archiveResponse {
    _id: String
    status: BotStatus
  }
  type setArchiveResponse implements BasicResponse {
    status: Status
    reason: String
    data: [archiveResponse]
  }
  type orderFill {
    tradeId: Int
    price: String
    qty: String
    commission: String
    commissionAsset: String
  }
  enum orderSide {
    BUY
    SELL
  }
  enum orderStatus {
    CANCELED
    EXPIRED
    FILLED
    NEW
    PARTIALLY_FILLED
    PENDING_CANCEL
    REJECTED
  }
  enum orderTime {
    GTC
    IOC
    FOK
  }
  enum orderType {
    LIMIT
    LIMIT_MAKER
    MARKET
    STOP
    STOP_MARKET
    STOP_LOSS_LIMIT
    TAKE_PROFIT_LIMIT
    TAKE_PROFIT_MARKET
    TRAILING_STOP_MARKET
  }
  enum typeOrder {
    regular
    swap
    dealTP
    dealStart
    dealRegular
    stop
    stab
    dealGrid
    split
    fee
    liquidation
    rebalance
  }
  enum InitialPriceFromEnum {
    start
    swap
    user
  }
  type botOrder {
    _id: String
    clientOrderId: String
    reduceFundsId: String
    addFundsId: String
    cummulativeQuoteQty: String
    executedQty: String
    fills: [orderFill]
    icebergQty: String
    isIsolated: Boolean
    isWorking: Boolean
    orderId: Float
    orderListId: Int
    origQty: String
    price: String
    side: orderSide
    status: orderStatus
    stopPrice: String
    symbol: String
    baseAsset: String
    quoteAsset: String
    time: Float
    timeInForce: orderTime
    transactTime: Float
    type: orderType
    updateTime: Float
    created: Date
    updated: Date
    exchange: Exchange
    exchangeUUID: String
    botId: String
    userId: String
    typeOrder: typeOrder
    dealId: String
    tpSlTarget: String
    positionSide: String
    reduceOnly: Boolean
    closePosition: Boolean
    cumQuote: String
    cumBase: String
    cumQty: String
    avgPrice: String
    botName: String
    botType: botTypeEnum
    terminal: Boolean
    liquidation: Boolean
    sl: Boolean
    acBefore: Float
    acAfter: Float
    # MARKET orders only (main-app spec 050). refPrice is the reference the
    # slippage is measured against (the stored refPrice, or one reconstructed
    # from the order's origPrice); null whenever slippage is null.
    refPrice: String
    refPriceAt: Float
    sentAt: Float
    ackAt: Float
    # Signed, positive = adverse (paid more on a buy / received less on a sell).
    slippageBps: Float
    slippageQuote: Float
    # recorded (stored refPrice only) | reconstructed (from origPrice or the
    # DCA-entry shift) | null (LIMIT, inverse, unknown or out of range).
    slippageSource: String
    # Fee for this order in the pair's quote currency: the venue-reported fee
    # where it resolves to the pair, else the stored-rate estimate. A fee the
    # venue charged in a third asset (BNB/BGB/KCS) is valued at that asset's
    # market price in the minute of the fill (see feeConverted); null when it
    # cannot be valued, for an order that did not execute, or an inverse
    # contract.
    feeQuote: Float
    # true when feeQuote is the estimate; false when venue-reported; null when unknown.
    feeEstimated: Boolean
    # true when feeQuote includes a third-asset fee valued at market prices
    # at the fill; false for any other known fee; null when feeQuote is null.
    feeConverted: Boolean
  }
  type multiPairBotOrders {
    key: String
    value: [botOrder]
  }
  type botTransaction {
    _id: String
    updateTime: Float
    side: orderSide
    amountBaseBuy: Float
    amountQuoteBuy: Float
    amountBaseSell: Float
    amountQuoteSell: Float
    priceBuy: Float
    priceSell: Float
    idBuy: String
    idSell: String
    feeBase: Float
    feeQuote: Float
    profitBase: Float
    profitQuote: Float
    botId: String
    userId: String
    symbol: String
    baseAsset: String
    quoteAsset: String
    profitCurrency: String
    profitUsdt: Float
    cummulativeProfitBase: Float
    cummulativeProfitQuote: Float
    cummulativeProfitUsdt: Float
  }
  type botWorkingShift {
    start: Date
    end: Date
  }
  type Level {
    buy: Int
    sell: Int
  }
  type Levels {
    active: Level
    all: Level
  }
  type botProgress {
    stage: Int
    total: Int
    text: String
    isAllowedToCancel: Boolean
  }
  "Spec 406: the coin list a DCA/Combo bot follows."
  type botPairSource {
    listId: String
    syncedVersion: Int
    skipped: [String]
  }
  input botPairSourceInput {
    listId: String!
  }
  type botVars {
    list: [String]
    paths: [botVarsPath]
  }
  type botVarsPath {
    path: String
    variable: String
  }
  type liveStats {
    currentCost: Float
    maxCost: Float
    relativeCost: Float
    relativeCostString: String
    totalProfit: Float
    relativeProfit: Float
    value: Float
    relativeValue: Float
    avgDaily: Float
    avgDailyRelative: Float
    annualizedReturn: FloatOrInfinity
    tradingTimeString: String
    tradingTimeNumber: Float
    dealsTotal: Float
  }
  type GridLiveStats {
    budget: Float
    value: Float
    valueChange: Float
    valueChangePerc: Float
    avgDaily: Float
    avgDailyPerc: Float
    annualizedReturn: FloatOrInfinity
    freePorfit: Float
    freeProfitUsd: Float
    totalProfit: Float
    totalProfitUsd: Float
    tradingTime: Float
    tradingTimeString: String
  }
  type fullBot {
    _id: String
    userId: String
    status: BotStatus
    statusReason: String
    coldArchived: Boolean
    showErrorWarning: String
    settings: botSettings
    exchange: Exchange
    exchangeUUID: String
    created: Date
    updated: Date
    initialPrice: Float
    initialPriceStart: Float
    initialPriceFrom: InitialPriceFromEnum
    initialPriceStartFrom: InitialPriceFromEnum
    workingShift: [botWorkingShift]
    workingTimeNumber: Float
    unrealizedProfit: Float
    assets: botAssets
    initialBalances: botAsset
    currentBalances: botAsset
    levels: Levels
    usdRate: Float
    lastUsdRate: Float
    lastPrice: Float
    feeBalance: Float
    newBalance: Boolean
    transactionsCount: Level
    profit: Profit
    funding: Funding
    profitByAssets: [ProfitByAssets]
    flags: [String]
    feePaid: FeePaid
    feeByAsset: [FeeByAsset]
    symbol: Symbol
    profitToday: ProfitToday
    public: Boolean
    avgPrice: Float
    uuid: String
    progress: botProgress
    share: Boolean
    shareId: String
    workingTimeTotal: Float
    position: BotPosition
    closeEntry: BotCloseEntry
    bookedSinceBaseline: Float
    exchangeUnassigned: Boolean
    vars: botVars
    stats: profitLossStats
    lastPositionChange: Float
    notEnoughBalance: botNotEnoughBalance
    cost: Float
    liveStats: GridLiveStats
    gridTrailing: GridTrailingState
  }
  type GridTrailingStop {
    dir: String
    reason: String
    at: Float
  }
  type GridTrailingMove {
    at: Float
    dir: String
    low: Float
    top: Float
    levels: Float
  }
  type GridTrailingState {
    originLow: Float
    originTop: Float
    originLevels: Float
    originBudget: Float
    levelQuote: Float
    levelBase: Float
    movesUp: Float
    movesDown: Float
    levelsAddedDown: Float
    extraQuote: Float
    lastMoveAt: Float
    stopped: GridTrailingStop
    history: [GridTrailingMove]
  }
  type botNotEnoughBalance {
    thresholdPassed: Boolean
  }
  type BotPosition {
    side: String
    qty: Float
    price: Float
  }
  type BotCloseEntry {
    side: String
    qty: Float
    price: Float
    entry: Float
  }
  type indicatorGroupsType {
    id: String
    logic: String
    action: String
    section: String
    join: String
    dcaLevel: String
  }
  type indicatorSettingsType {
    indicatorLength: Int
    indicatorValue: String
    indicatorValue2: String
    indicatorCondition: String
    groupId: String
    indicatorInterval: String
    type: IndicatorsEnum
    uuid: String
    dcaLevel: String
    hideOnChart: Boolean
    sourceSymbol: String
    sourceExchange: String
    signal: String
    condition: String
    checkLevel: Int
    maType: String
    maCrossingValue: String
    maCrossingLength: Int
    maCrossingInterval: String
    maUUID: String
    bbCrossingValue: String
    stochSmoothK: Int
    stochSmoothD: Int
    stochUpper: String
    stochLower: String
    stochRSI: Int
    valueInsteadof: Float
    rsiValue: String
    rsiValue2: String
    srCrossingValue: String
    leftBars: Int
    rightBars: Int
    basePeriods: Int
    pumpPeriods: Int
    pump: Float
    baseCrack: Float
    indicatorAction: String
    section: String
    psarStart: Float
    psarInc: Float
    psarMax: Float
    stochRange: String
    minPercFromLast: String
    orderSize: String
    keepConditionBars: String
    voShort: Float
    voLong: Float
    uoFast: Float
    uoMiddle: Float
    uoSlow: Float
    momSource: String
    bbwpLookback: Float
    ecdTrigger: String
    xOscillator1: String
    xOscillator2: String
    xOscillator2length: Float
    xOscillator2Interval: String
    xOscillator2voLong: Float
    xOscillator2voShort: Float
    xoUUID: String
    percentile: Boolean
    percentileLookback: Float
    percentilePercentage: Float
    mar1length: Float
    mar1type: String
    mar2length: Float
    mar2type: String
    bbwMult: Float
    bbwMa: String
    bbwMaLength: Float
    macdFast: Float
    macdSlow: Float
    macdMaSource: String
    macdMaSignal: String
    divOscillators: [String]
    divType: String
    divMinCount: Float
    trendFilter: Boolean
    trendFilterLookback: Float
    trendFilterType: String
    trendFilterValue: Float
    factor: Float
    atrLength: Float
    stCondition: String
    smoothing: String
    smoothingLength: Int
    smoothingCompare: String
    pcUp: String
    pcDown: String
    pcCondition: String
    pcValue: String
    pcCompare: String
    pcValue2: String
    ppHighLeft: Float
    ppHighRight: Float
    ppLowLeft: Float
    ppLowRight: Float
    ppMult: Float
    ppValue: String
    ppType: String
    riskAtrMult: String
    dynamicArFactor: String
    athLookback: Float
    kcMa: String
    kcRange: String
    kcRangeLength: Float
    obfvgValue: String
    obfvgRef: String
    unpnlValue: Float
    unpnlCondition: String
    dcValue: String
    sessionDays: [Int]
    sessionRule: String
    sessionStart: String
    sessionEnd: String
    sessionTimezone: String
    sessionLevelA: String
    sessionLevelB: String
    lwMaxDuration: String
    lwThreshold: StringOrNumber
    lwValue: StringOrNumber
    lwCondition: String
    oteLeftBars: StringOrNumber
    oteMinLegSize: StringOrNumber
    oteLevel: StringOrNumber
    oteLeg: String
    adxMode: String
    kdjLength: StringOrNumber
    kdjKSmooth: StringOrNumber
    kdjDSmooth: StringOrNumber
    kdjLine: String
    kdjCompareTo: String
    vwapAnchor: String
    vwapLine: String
    vwapBandMultiplier: StringOrNumber
    candleSource: String
    candleColor: String
    candleCount: StringOrNumber
    candleTrigger: String
    obSwingLength: StringOrNumber
    obSide: String
    obLevel: String
    sqzLength: StringOrNumber
    sqzBBMult: StringOrNumber
    sqzKCLength: StringOrNumber
    sqzKCMult: StringOrNumber
    sqzSignal: String
    sqzMomentum: String
    obvMaType: String
    obvMaLength: StringOrNumber
    cmfLength: StringOrNumber
    chopLength: StringOrNumber
    divPivotLeft: StringOrNumber
    divPivotRight: StringOrNumber
    divRangeLower: StringOrNumber
    divRangeUpper: StringOrNumber
    sessionLevelsActive: String
  }
  enum MAEnum {
    sma
    ema
    wma
    price
    dema
    tema
    vwma
    hma
    rma
    mcginley
    kama
    alma
    lsma
  }
  enum OrderSizeTypeEnum {
    base
    quote
    percTotal
    percFree
    usd
  }
  enum DCAType {
    terminal
    regular
    # Spec 347: one side of a Signal Bot. Output only — Signal Bots are
    # created and changed with createSignalBot / changeSignalBot.
    signal
  }
  # Spec 347 — Signal Bot behaviour (on the container).
  type signalSettings {
    allowShort: Boolean
    openOnReconcile: Boolean
    reverseOnOpposite: Boolean
    maxSignalAgeSec: Int
    sizeFromSignal: Boolean
    # Pairs come from the signal (added on first use), narrowed by these
    # filters. false = a bot saved before that: its pairs are its allow list.
    pairsFromSignal: Boolean
    quoteFilter: [String]
    allowPairs: [String]
    blockPairs: [String]
    # How a close the signal asks for is executed. Null = market.
    closeExecution: OrderExecution
  }
  input signalSettingsInput {
    allowShort: Boolean
    openOnReconcile: Boolean
    reverseOnOpposite: Boolean
    maxSignalAgeSec: Int
    sizeFromSignal: Boolean
    # Quote assets (e.g. USDT); empty = any.
    quoteFilter: [String]
    # Exchange pair symbols; empty = any.
    allowPairs: [String]
    blockPairs: [String]
    # How a close the signal asks for (flat, reversal, exit) is executed.
    closeExecution: OrderExecutionInput
  }
  # Spec 347 — the one settings block mirrored into both legs. Everything a
  # Signal Bot must not have (DCA orders, indicators, timers, cooldowns,
  # several deals per pair) is forced by the server.
  input signalBotSettingsInput {
    baseOrderSize: String!
    orderSizeType: OrderSizeTypeEnum
    startOrderType: OrderTypeEnum
    # The bot's hard limit, both sides together: a whole number >= 1
    # (absent = 1). Billing: 10 credits per open deal allowed.
    maxNumberOfOpenDeals: String
    useTp: Boolean
    tpPerc: String
    useSl: Boolean
    slPerc: String
    futures: Boolean
    coinm: Boolean
    leverage: Float
    marginType: BotMarginTypeEnum
    profitCurrency: CurrencyEnum
    # Spec 242 execution of the entry and of the bot's own take profit /
    # stop loss, mirrored into both legs (startOrderType follows entry).
    entryExecution: OrderExecutionInput
    tpExecution: OrderExecutionInput
    slExecution: OrderExecutionInput
  }
  input signalBotInput {
    name: String!
    exchange: Exchange!
    exchangeUUID: String!
    # Optional: pairs come from the signal. Pairs given here are added now.
    pair: [String!]
    baseAsset: [String]
    quoteAsset: [String]
    vars: botVarsInput
    settings: signalBotSettingsInput!
    signalSettings: signalSettingsInput
  }
  # Exchange and account of a Signal Bot never change.
  input changeSignalBotInput {
    id: String!
    name: String!
    # Ignored: a save keeps the pairs the bot holds (pairs come from signals).
    pair: [String!]
    baseAsset: [String]
    quoteAsset: [String]
    vars: botVarsInput
    settings: signalBotSettingsInput!
    signalSettings: signalSettingsInput
  }
  input signalBotLogInput {
    botId: String!
    page: Int
    pageSize: Int
    # Filters (all optional): outcomes to keep, one pair, refused/failed/partial only.
    outcome: [String]
    symbol: String
    problemsOnly: Boolean
    # Received between from and to (epoch ms); search matches pair, action,
    # reason and signal id.
    from: Float
    to: Float
    search: String
  }
  input markSignalLogSeenInput {
    botId: String!
  }
  input botWebhookInput {
    botId: String!
    # dca | combo | hedgeCombo | hedgeDca
    botType: String!
  }
  type botWebhookData {
    uuid: String
    secretRequired: Boolean
    secret: String
  }
  type botWebhookResponse implements BasicResponse {
    status: Status
    reason: String
    data: botWebhookData
  }
  type regenerateBotWebhookResponse implements BasicResponse {
    status: Status
    reason: String
    # The new address (regenerateBotWebhook) or secret (setBotWebhookSecret).
    data: String
  }
  input regenerateSignalSecretInput {
    botId: String!
  }
  type regenerateSignalSecretResponse implements BasicResponse {
    status: Status
    reason: String
    # The new secret.
    data: String
  }
  type markSignalLogSeenResponse implements BasicResponse {
    status: Status
    reason: String
    data: Boolean
  }
  # Spec 347: side = long | short | both; status = the side's own status.
  type signalLegProblem {
    side: String
    status: String
    reason: String
    at: Float
  }
  type signalLastSignal {
    at: Float
    outcome: String
    reason: String
    symbol: String
  }
  type signalLogEntry {
    _id: String
    botId: String
    symbol: String
    mode: String
    action: String
    signalId: String
    payloadSummary: String
    plan: [String]
    outcome: String
    reason: String
    receivedAt: Float
    finishedAt: Float
    # The body as received (JSON, ≤ 4 KB, "…" when cut).
    rawPayload: String
    # The signal's own timestamp (epoch ms) and receivedAt − signalAt.
    signalAt: Float
    lagMs: Float
    # Deals the signal opened, changed or closed.
    dealIds: [String]
    # "test": true — nothing was traded (outcome "test").
    test: Boolean
  }
  type signalBotLogData {
    result: [signalLogEntry]
    total: Int
  }
  type signalBotLogResponse implements BasicResponse {
    status: Status
    reason: String
    data: signalBotLogData
  }
  type multiTP {
    target: String
    amount: String
    uuid: String
    fixed: String
  }
  input inputMultiTP {
    target: String
    amount: String
    uuid: String
    fixed: String
  }
  type DCABotSettings {
    pair: [String]
    name: String
    strategy: StrategyEnum
    profitCurrency: CurrencyEnum
    "Percent of the net profit kept in base, 1-99; 0 = off. Spot DCA bots."
    profitSplitBase: String
    dcaCondition: DCAConditionEnum
    dcaVolumeBaseOn: String
    dcaVolumeRequiredChange: String
    dcaVolumeRequiredChangeRef: String
    dcaVolumeMaxValue: String
    skipBalanceCheck: Boolean
    # Short spot when free base is short: require (refuse, default) | auto (use free base, buy the shortfall) | botOnly (always buy). main-app spec 044
    baseFunding: String
    baseSlOn: String
    closeByTimer: Boolean
    closeByTimerValue: Float
    closeByTimerUnits: CooldownUnits
    maxDealsPerHigherTimeframe: String
    useMaxDealsPerHigherTimeframe: Boolean
    remainderFullAmount: Boolean
    autoRebalancing: Boolean
    adaptiveClose: Boolean
    useStaticPriceFilter: Boolean
    useCooldown: Boolean
    useVolumeFilterAll: Boolean
    useDynamicPriceFilter: Boolean
    dynamicPriceFilterDeviation: String
    dynamicPriceFilterOverValue: String
    dynamicPriceFilterUnderValue: String
    dynamicPriceFilterPriceType: String
    useNoOverlapDeals: Boolean
    dynamicPriceFilterDirection: String
    useRiskReward: Boolean
    rrSlType: String
    rrSlFixedValue: String
    riskSlType: String
    riskSlAmountPerc: String
    riskSlAmountValue: String
    riskUseTpRatio: Boolean
    riskTpRatio: String
    riskMinPositionSize: String
    scaleDcaType: String
    startDealLogic: String
    stopDealLogic: String
    stopDealSlLogic: String
    stopBotLogic: String
    useRiskReduction: Boolean
    riskReductionValue: String
    useReinvest: Boolean
    reinvestValue: String
    startBotPriceCondition: String
    startBotPriceValue: String
    stopBotPriceCondition: String
    stopBotPriceValue: String
    startBotLogic: String
    botActualStart: BotStartTypeEnum
    riskMaxPositionSize: String
    dynamicArLockValue: Boolean
    riskMaxSl: String
    riskMinSl: String
    dcaCustom: [dcaCustomType]
    baseOrderSize: String
    baseOrderPrice: String
    useLimitPrice: Boolean
    startOrderType: OrderTypeEnum
    startCondition: StartConditionEnum
    tpPerc: String
    orderFixedIn: CurrencyEnum
    orderSize: String
    step: String
    ordersCount: Int
    activeOrdersCount: Int
    volumeScale: String
    stepScale: String
    minimumDeviation: String
    useTp: Boolean
    useSl: Boolean
    slPerc: String
    useSmartOrders: Boolean
    minOpenDeal: String
    maxOpenDeal: String
    useDca: Boolean
    hodlAt: String
    hodlHourly: Boolean
    hodlWeekdays: [Int]
    hodlDay: String
    hodlNextBuy: Float
    maxNumberOfOpenDeals: String
    indicators: [indicatorSettingsType]
    indicatorGroups: [indicatorGroupsType]
    orderSizeType: OrderSizeTypeEnum
    limitTimeout: String
    useLimitTimeout: Boolean
    notUseLimitReposition: Boolean
    type: DCAType
    cooldownAfterDealStart: Boolean
    cooldownAfterDealStartUnits: CooldownUnits
    cooldownAfterDealStartInterval: Int
    cooldownAfterDealStop: Boolean
    cooldownAfterDealStopUnits: CooldownUnits
    cooldownAfterDealStopInterval: Int
    cooldownAfterDealStartOption: String
    cooldownAfterDealStopOption: String
    cooldownAfterDealStopTrigger: String
    moveSL: Boolean
    moveSLTrigger: String
    moveSLValue: String
    moveSLForAll: Boolean
    trailingSl: Boolean
    trailingTp: Boolean
    trailingTpPerc: String
    useCloseAfterX: Boolean
    useCloseAfterXwin: Boolean
    closeAfterXwin: String
    useCloseAfterXloss: Boolean
    closeAfterXloss: String
    useCloseAfterXconsecutiveWin: Boolean
    closeAfterXconsecutiveWin: String
    useCloseAfterXconsecutiveLoss: Boolean
    closeAfterXconsecutiveLoss: String
    useCloseAfterXprofit: Boolean
    closeAfterXprofitValue: String
    closeAfterXprofitCond: String
    closeAfterX: String
    useCloseAfterXopen: Boolean
    closeAfterXopen: String
    useMulti: Boolean
    maxDealsPerPair: String
    singlePosition: Boolean
    maxPositionEntries: String
    ignoreStartDeals: Boolean
    comboTpBase: String
    comboSmartGridsCount: String
    comboUseSmartGrids: Boolean
    botStart: BotStartTypeEnum
    useBotController: Boolean
    stopType: CloseDCATypeEnum
    stopStatus: BotStatus
    dealCloseCondition: CloseConditionEnum
    dealCloseConditionSL: CloseConditionEnum
    useMinTP: Boolean
    minTp: String
    closeDealType: CloseDCATypeEnum
    closeOrderType: OrderTypeEnum
    entryExecution: OrderExecution
    dcaExecution: OrderExecution
    tpExecution: OrderExecution
    slExecution: OrderExecution
    allowRaiseToExchangeMin: Boolean
    reduceToAvailableBalance: Boolean
    reduceToAvailableMinSize: String
    rejectBelowExchangeMin: Boolean
      @deprecated(
        reason: "Renamed with inverted meaning; use allowRaiseToExchangeMin. Always null."
      )
    dcaByMarket: Boolean
    terminalDealType: TerminalDealTypeEnum
    useMultiTp: Boolean
    multiTp: [multiTP]
    useMultiSl: Boolean
    pairPrioritization: String
    multiSl: [multiTP]
    marginType: BotMarginTypeEnum
    leverage: Float
    futures: Boolean
    coinm: Boolean
    gridLevel: String
    feeOrder: Boolean
    useVolumeFilter: Boolean
    volumeTop: String
    volumeValue: String
    useFixedTPPrices: Boolean
    useFixedSLPrices: Boolean
    fixedTpPrice: String
    fixedSlPrice: String
    baseStep: String
    baseGridLevels: String
    useActiveMinigrids: Boolean
    comboActiveMinigrids: String
    comboSlLimit: Boolean
    comboTpLimit: Boolean
    useRelativeVolumeFilter: Boolean
    relativeVolumeTop: String
    relativeVolumeValue: String
    useSeparateMaxDealsOverAndUnder: Boolean
    maxDealsOver: String
    maxDealsUnder: String
    useSeparateMaxDealsOverAndUnderPerSymbol: Boolean
    maxDealsOverPerSymbol: String
    maxDealsUnderPerSymbol: String
  }
  type ComboBotSettings {
    pair: [String]
    name: String
    strategy: StrategyEnum
    profitCurrency: CurrencyEnum
    dcaCondition: DCAConditionEnum
    dcaVolumeBaseOn: String
    dcaVolumeRequiredChange: String
    dcaVolumeRequiredChangeRef: String
    dcaVolumeMaxValue: String
    skipBalanceCheck: Boolean
    # Short spot when free base is short: require (refuse, default) | auto (use free base, buy the shortfall) | botOnly (always buy). main-app spec 044
    baseFunding: String
    allowRaiseToExchangeMin: Boolean
    baseSlOn: String
    closeByTimer: Boolean
    closeByTimerValue: Float
    closeByTimerUnits: CooldownUnits
    maxDealsPerHigherTimeframe: String
    useMaxDealsPerHigherTimeframe: Boolean
    remainderFullAmount: Boolean
    autoRebalancing: Boolean
    adaptiveClose: Boolean
    useStaticPriceFilter: Boolean
    useCooldown: Boolean
    useVolumeFilterAll: Boolean
    useDynamicPriceFilter: Boolean
    dynamicPriceFilterDeviation: String
    dynamicPriceFilterOverValue: String
    dynamicPriceFilterUnderValue: String
    dynamicPriceFilterPriceType: String
    useNoOverlapDeals: Boolean
    dynamicPriceFilterDirection: String
    useRiskReward: Boolean
    rrSlType: String
    rrSlFixedValue: String
    riskSlType: String
    riskSlAmountPerc: String
    riskSlAmountValue: String
    riskUseTpRatio: Boolean
    riskTpRatio: String
    riskMinPositionSize: String
    scaleDcaType: String
    startDealLogic: String
    stopDealLogic: String
    stopDealSlLogic: String
    stopBotLogic: String
    useRiskReduction: Boolean
    riskReductionValue: String
    useReinvest: Boolean
    reinvestValue: String
    startBotPriceCondition: String
    startBotPriceValue: String
    stopBotPriceCondition: String
    stopBotPriceValue: String
    startBotLogic: String
    botActualStart: BotStartTypeEnum
    riskMaxPositionSize: String
    dynamicArLockValue: Boolean
    riskMaxSl: String
    riskMinSl: String
    dcaCustom: [dcaCustomType]
    baseOrderSize: String
    baseOrderPrice: String
    useLimitPrice: Boolean
    startOrderType: OrderTypeEnum
    startCondition: StartConditionEnum
    tpPerc: String
    orderFixedIn: CurrencyEnum
    orderSize: String
    step: String
    ordersCount: Int
    activeOrdersCount: Int
    volumeScale: String
    stepScale: String
    minimumDeviation: String
    useTp: Boolean
    useSl: Boolean
    slPerc: String
    useSmartOrders: Boolean
    minOpenDeal: String
    maxOpenDeal: String
    useDca: Boolean
    hodlAt: String
    hodlHourly: Boolean
    hodlWeekdays: [Int]
    hodlDay: String
    hodlNextBuy: Float
    maxNumberOfOpenDeals: String
    indicators: [indicatorSettingsType]
    indicatorGroups: [indicatorGroupsType]
    orderSizeType: OrderSizeTypeEnum
    limitTimeout: String
    useLimitTimeout: Boolean
    notUseLimitReposition: Boolean
    type: DCAType
    cooldownAfterDealStart: Boolean
    cooldownAfterDealStartUnits: CooldownUnits
    cooldownAfterDealStartInterval: Int
    cooldownAfterDealStop: Boolean
    cooldownAfterDealStopUnits: CooldownUnits
    cooldownAfterDealStopInterval: Int
    cooldownAfterDealStartOption: String
    cooldownAfterDealStopOption: String
    cooldownAfterDealStopTrigger: String
    moveSL: Boolean
    moveSLTrigger: String
    moveSLValue: String
    moveSLForAll: Boolean
    trailingSl: Boolean
    trailingTp: Boolean
    trailingTpPerc: String
    comboTrailOptIn: Boolean
    useCloseAfterX: Boolean
    useCloseAfterXwin: Boolean
    closeAfterXwin: String
    useCloseAfterXloss: Boolean
    closeAfterXloss: String
    useCloseAfterXconsecutiveWin: Boolean
    closeAfterXconsecutiveWin: String
    useCloseAfterXconsecutiveLoss: Boolean
    closeAfterXconsecutiveLoss: String
    useCloseAfterXprofit: Boolean
    closeAfterXprofitValue: String
    closeAfterXprofitCond: String
    closeAfterX: String
    useCloseAfterXopen: Boolean
    closeAfterXopen: String
    useMulti: Boolean
    maxDealsPerPair: String
    ignoreStartDeals: Boolean
    comboTpBase: String
    comboSmartGridsCount: String
    comboUseSmartGrids: Boolean
    botStart: BotStartTypeEnum
    useBotController: Boolean
    stopType: CloseDCATypeEnum
    stopStatus: BotStatus
    dealCloseCondition: CloseConditionEnum
    dealCloseConditionSL: CloseConditionEnum
    useMinTP: Boolean
    minTp: String
    closeDealType: CloseDCATypeEnum
    closeOrderType: OrderTypeEnum
    entryExecution: OrderExecution
    dcaExecution: OrderExecution
    tpExecution: OrderExecution
    slExecution: OrderExecution
    dcaByMarket: Boolean
    terminalDealType: TerminalDealTypeEnum
    useMultiTp: Boolean
    multiTp: [multiTP]
    useMultiSl: Boolean
    pairPrioritization: String
    multiSl: [multiTP]
    marginType: BotMarginTypeEnum
    leverage: Float
    futures: Boolean
    coinm: Boolean
    gridLevel: String
    feeOrder: Boolean
    useVolumeFilter: Boolean
    volumeTop: String
    volumeValue: String
    useFixedTPPrices: Boolean
    useFixedSLPrices: Boolean
    fixedTpPrice: String
    fixedSlPrice: String
    baseStep: String
    baseGridLevels: String
    useActiveMinigrids: Boolean
    comboActiveMinigrids: String
    comboSlLimit: Boolean
    comboTpLimit: Boolean
    useRelativeVolumeFilter: Boolean
    relativeVolumeTop: String
    relativeVolumeValue: String
    useSeparateMaxDealsOverAndUnder: Boolean
    maxDealsOver: String
    maxDealsUnder: String
    useSeparateMaxDealsOverAndUnderPerSymbol: Boolean
    maxDealsOverPerSymbol: String
    maxDealsUnderPerSymbol: String
  }
  enum CloseConditionEnum {
    tp
    techInd
    manual
    webhook
    dynamicAr
  }
  enum BotStartTypeEnum {
    manual
    webhook
    indicators
    price
  }
  enum CooldownUnits {
    seconds
    minutes
    hours
    days
  }
  type Usage {
    current: botAsset
    max: botAsset
    currentUsd: Float
    maxUsd: Float
    relative: Float
  }
  type dealsInBot {
    active: Int
    all: Int
  }
  type multiAsset {
    key: String
    value: FloatOrInfinity
  }
  type botMultiAsset {
    base: [multiAsset]
    quote: [multiAsset]
  }
  type usedBotAssets {
    used: botMultiAsset
    required: botMultiAsset
  }
  type usdAssetNumber {
    usd: Float
    asset: Float
  }
  type botStatsSeries {
    count: Float
    value: usdAssetNumber
    minValue: usdAssetNumber
    maxValue: usdAssetNumber
    perc: Float
  }
  type botStatsNumericalProfit {
    grossProfit: usdAssetNumber
    grossProfitPerc: Float
    maxDealProfit: usdAssetNumber
    maxDealProfitPerc: Float
    avgDealProfit: usdAssetNumber
    avgDealProfitPerc: Float
    maxRunUp: usdAssetNumber
    maxRunUpPerc: Float
    maxConsecutiveWins: Float
    standardDeviationOfPositiveReturns: Float
    series: botStatsSeries
  }
  type botStatsNumericalLossSeriesEquity {
    value: Float
    min: Float
    max: Float
    perc: Float
  }
  type botStatsNumericalLoss {
    grossLoss: usdAssetNumber
    grossLossPerc: Float
    maxDealLoss: usdAssetNumber
    maxDealLossPerc: Float
    avgDealLoss: usdAssetNumber
    avgDealLossPerc: Float
    maxDrawdown: usdAssetNumber
    maxDrawdownPerc: Float
    maxEquityDrawdown: usdAssetNumber
    maxEquityDrawdownPerc: Float
    maxConsecutiveLosses: Float
    standardDeviationOfNegativeReturns: Float
    standardDeviationOfDownside: Float
    series: botStatsSeries
    seriesEquity: botStatsNumericalLossSeriesEquity
  }
  type BotStatsBestDay {
    time: Float
    value: Float
    percentage: Float
  }
  type botStatsNumericalGeneral {
    bestDay: BotStatsBestDay
    worstDay: BotStatsBestDay
    netProfitPerc: Float
    avgDaily: usdAssetNumber
    avgDailyPerc: Float
    annualizedReturn: FloatOrInfinity
    startBalance: usdAssetNumber
    maxDCAOrdersTriggered: Float
    avgDCAOrdersTriggered: Float
    coveredPriceDeviation: Float
    actualPriceDeviation: Float
    confidenceGrade: String
  }
  type botStatsNumericalRatiosBuyAndHold {
    result: FloatOrInfinity
    perc: FloatOrInfinity
    symbol: String
    startPrice: Float
  }
  type botStatsNumericalRatios {
    profitFactor: FloatOrInfinity
    sharpeRatio: Float
    sortinoRatio: Float
    cwr: Float
    buyAndHold: botStatsNumericalRatiosBuyAndHold
  }
  type botStatsNumericalUsage {
    maxTheoreticalUsage: Float
    maxActualUsage: Float
    avgDealUsage: Float
  }
  type botStatsNumericalDeals {
    profit: Float
    loss: Float
  }
  type botStatsNumerical {
    profit: botStatsNumericalProfit
    loss: botStatsNumericalLoss
    general: botStatsNumericalGeneral
    ratios: botStatsNumericalRatios
    usage: botStatsNumericalUsage
    deals: botStatsNumericalDeals
  }
  type botStatsDurationProfit {
    avgWinningTradeDuration: Float
    maxWinningTradeDuration: Float
    totalTime: Float
  }
  type botStatsDurationLoss {
    avgLosingTradeDuration: Float
    maxLosingTradeDuration: Float
    totalTime: Float
  }
  type botStatsDurationGeneral {
    maxDealDuration: Float
    avgDealDuration: Float
    dealsPerDay: Float
    workingTime: Float
    totalTime: Float
  }
  type botStatsDuration {
    profit: botStatsDurationProfit
    loss: botStatsDurationLoss
    general: botStatsDurationGeneral
  }
  type botStatsChart {
    realizedProfit: Float
    buyAndHold: Float
    equity: Float
    time: Float
  }
  type botStats {
    numerical: botStatsNumerical
    duration: botStatsDuration
    chart: [botStatsChart]
  }
  type botSymbolsStatsNumericalDeals {
    profit: Float
    loss: Float
  }
  type botSymbolsStatsNumericalGeneral {
    startBalance: usdAssetNumber
    netProfit: usdAssetNumber
    netProfitPerc: Float
    dailyProfit: usdAssetNumber
    dailyProfitPerc: Float
    winRate: Float
    profitFactor: FloatOrInfinity
    grossProfit: usdAssetNumber
    grossLoss: usdAssetNumber
  }
  type botSymbolsStatsDuration {
    maxDealDuration: Float
    avgDealDuration: Float
  }
  type botSymbolsStatsNumerical {
    deals: botSymbolsStatsNumericalDeals
    general: botSymbolsStatsNumericalGeneral
  }
  type botSymbolsStats {
    numerical: botSymbolsStatsNumerical
    duration: botSymbolsStatsDuration
    symbol: String
  }
  type fullDCABot {
    # Closed-deal fees + slippage in the bot's main quote asset (spec 050 §5.1).
    "Of the closed deals, by close time (ms) when a period is given."
    tradingCosts(from: Float, to: Float): TradingCosts
    "Spec 408 §4.1: base orders trailing before their deal starts."
    trailEntries: [trailEntry]
    _id: String
    userId: String
    status: BotStatus
    statusReason: String
    coldArchived: Boolean
    showErrorWarning: String
    settings: DCABotSettings
    exchange: Exchange
    exchangeUUID: String
    created: Date
    updated: Date
    workingShift: [botWorkingShift]
    workingTimeNumber: Float
    unrealizedProfit: Float
    initialBalances: botMultiAsset
    currentBalances: botMultiAsset
    usdRate: [priceAssetMap]
    lastUsdRate: [priceAssetMap]
    lastPrice: [priceAssetMap]
    profit: Profit
    funding: Funding
    profitByAssets: [ProfitByAssets]
    symbol: [MultiPairSymbols]
    profitToday: ProfitToday
    public: Boolean
    assets: usedBotAssets
    usage: Usage
    dealsInBot: dealsInBot
    flags: [String]
    uuid: String
    share: Boolean
    shareId: String
    deals: [dcaDeal]
    orders: [botOrder]
    workingTimeTotal: Float
    exchangeUnassigned: Boolean
    vars: botVars
    pairSource: botPairSource
    hodlIgnoreAt: Boolean
    stats: botStats
    symbolStats: [botSymbolsStats]
    """
    ms epoch of the last stats reset; null when stats were never reset.
    Changing order sizing (baseOrderSize / orderSize / ordersCount /
    volumeScale / orderSizeType / useDca / maxNumberOfOpenDeals) or
    profitCurrency clears stats + symbolStats and stamps this, after which
    botUpdateStats skips every deal created before it. So stats describe deals
    SINCE this instant while the deals list still holds all of them — the
    dashboards need it to say which sample the Statistics tab is reporting on.
    """
    resetStatsAfter: Float
    dealsReduceForBot: [dealsReduceForBot]
    notEnoughBalance: botNotEnoughBalance
    cost: Float
    liveStats: liveStats
  }
  type minigridSettings {
    topPrice: Float
    lowPrice: Float
    levels: Float
    budget: Float
    sellDisplacement: Float
    profitCurrency: String
    quoteFixedIn: String
  }
  enum ComboMinigridStatusEnum {
    active
    range
    closed
  }
  type FeePaid {
    base: FloatOrInfinity
    quote: FloatOrInfinity
  }
  type minigrids {
    _id: String
    botId: String
    userId: String
    dealId: String
    dcaOrderId: String
    grids: Level
    status: ComboMinigridStatusEnum
    initialBalances: botAsset
    currentBalances: botAsset
    initialPrice: Float
    realInitialPrice: Float
    lastPrice: Float
    profit: Profit
    feePaid: FeePaid
    feeByAsset: [FeeByAsset]
    avgPrice: Float
    createTime: Float
    updateTime: Float
    closeTime: Float
    assets: botAssets
    paperContext: Boolean
    exchange: String
    exchangeUUID: String
    symbol: Symbol
    settings: minigridSettings
    transactions: Level
  }
  type hedgeBalances {
    long: botMultiAsset
    short: botMultiAsset
  }
  type hedgeAssets {
    long: usedBotAssets
    short: usedBotAssets
  }
  type fullHedgeComboBot {
    # Closed-deal fees + slippage in the bot's main quote asset (spec 050 §5.1).
    "Of the closed deals, by close time (ms) when a period is given."
    tradingCosts(from: Float, to: Float): TradingCosts
    _id: String
    created: Date
    updated: Date
    paperContext: Boolean
    profitByAssets: [ProfitByAssets]
    public: Boolean
    share: Boolean
    shareId: String
    showErrorWarning: String
    status: BotStatus
    statusReason: String
    coldArchived: Boolean
    userId: String
    workingShift: [botWorkingShift]
    bots: [fullComboBot]
    symbol: [MultiPairSymbols]
    profit: Profit
    dealsInBot: dealsInBot
    stats: botStats
    symbolStats: [botSymbolsStats]
    flags: [String]
    initialBalances: hedgeBalances
    currentBalances: hedgeBalances
    assets: hedgeAssets
    uuid: String
    sharedSettings: sharedSettings
    cost: Float
    # Spec 347: "signal" for a Signal Bot; empty for a hedge bot.
    kind: String
    signalSettings: signalSettings
    lastSignal: signalLastSignal
    # Refused / failed / partial signals since markSignalLogSeen.
    unreadProblems: Int
    # A side of a running Signal Bot that is not running (null when none).
    legProblem: signalLegProblem
    # Spec 347: the Signal Bot's webhook secret. Only getSignalBot fills it,
    # for the owner; null everywhere else.
    signalSecret: String
  }
  type fullComboBot {
    # Closed-deal fees + slippage in the bot's main quote asset (spec 050 §5.1).
    "Of the closed deals, by close time (ms) when a period is given."
    tradingCosts(from: Float, to: Float): TradingCosts
    _id: String
    userId: String
    status: BotStatus
    statusReason: String
    coldArchived: Boolean
    showErrorWarning: String
    settings: ComboBotSettings
    exchange: Exchange
    exchangeUUID: String
    created: Date
    updated: Date
    workingShift: [botWorkingShift]
    workingTimeNumber: Float
    unrealizedProfit: Float
    initialBalances: botMultiAsset
    currentBalances: botMultiAsset
    usdRate: [priceAssetMap]
    lastUsdRate: [priceAssetMap]
    lastPrice: [priceAssetMap]
    profit: Profit
    funding: Funding
    profitByAssets: [ProfitByAssets]
    symbol: [MultiPairSymbols]
    profitToday: ProfitToday
    public: Boolean
    assets: usedBotAssets
    usage: Usage
    dealsInBot: dealsInBot
    flags: [String]
    uuid: String
    share: Boolean
    shareId: String
    deals: [dcaDeal]
    orders: [botOrder]
    minigrids: [minigrids]
    workingTimeTotal: Float
    exchangeUnassigned: Boolean
    vars: botVars
    pairSource: botPairSource
    dealsStatsForBot: [dealsStatsForBot]
    dealsReduceForBot: [dealsReduceForBot]
    hodlIgnoreAt: Boolean
    stats: botStats
    symbolStats: [botSymbolsStats]
    """
    ms epoch of the last stats reset; see fullDCABot.resetStatsAfter. Combo
    bots reset on the same settings changes (Bot.saveBot, combo branch).
    """
    resetStatsAfter: Float
    useAssets: Boolean
    notEnoughBalance: botNotEnoughBalance
    cost: Float
    liveStats: liveStats
  }
  type dealsReduceForBot {
    profit: Float
    profitUsd: Float
    base: Float
    quote: Float
    id: String
  }
  type dealsStatsForBot {
    dealId: String
    avgPrice: Float
    usage: Usage
    profit: Profit
    symbol: String
    currentBalances: baseQuote
    initialBalances: baseQuote
    comboTpBase: String
    comboSmartGridsCount: String
    comboUseSmartGrids: Boolean
    feePaid: FeePaid
  }
  type baseQuote {
    base: Float
    quote: Float
  }
  type usedAssets {
    used: Float
    required: Float
  }
  type priceAssetMap {
    key: String
    value: Float
  }
  input dcaDealSettingsInput {
    botId: String!
    dealId: String!
    settings: dcaDealSettingsInputSet
  }
  input comboDealSettingsInput {
    botId: String!
    dealId: String!
    settings: comboDealSettingsInputSet
  }
  input dcaDealSettingsInputSet {
    ordersCount: Int
    tpPerc: String
    slPerc: String
    profitCurrency: CurrencyEnum
    "Percent of the net profit kept in base, 1-99; 0 = off. Spot DCA bots."
    profitSplitBase: String
    avgPrice: Float
    dcaCondition: DCAConditionEnum
    dcaVolumeBaseOn: String
    dcaVolumeRequiredChange: String
    dcaVolumeRequiredChangeRef: String
    dcaVolumeMaxValue: String
    baseSlOn: String
    closeByTimer: Boolean
    closeByTimerValue: Float
    closeByTimerUnits: CooldownUnits
    dcaCustom: [dcaCustomInput]
    baseOrderSize: String
    baseOrderPrice: String
    useLimitPrice: Boolean
    startOrderType: OrderTypeEnum
    orderSize: String
    useTp: Boolean
    useSl: Boolean
    useDca: Boolean
    useSmartOrders: Boolean
    activeOrdersCount: Int
    comboTpBase: String
    comboSmartGridsCount: String
    comboUseSmartGrids: Boolean
    trailingSl: Boolean
    moveSL: Boolean
    moveSLTrigger: String
    moveSLValue: String
    moveSLForAll: Boolean
    dealCloseCondition: String
    dealCloseConditionSL: String
    trailingTp: Boolean
    trailingTpPerc: String
    useMinTP: Boolean
    minTp: String
    closeDealType: String
    closeOrderType: OrderTypeEnum
    dcaExecution: OrderExecutionInput
    tpExecution: OrderExecutionInput
    slExecution: OrderExecutionInput
    dcaByMarket: Boolean
    orderSizeType: String
    useMultiSl: Boolean
    pairPrioritization: String
    multiSl: [inputMultiTP]
    useMultiTp: Boolean
    multiTp: [inputMultiTP]
    volumeScale: String
    stepScale: String
    minimumDeviation: String
    step: String
    futures: Boolean
    coinm: Boolean
    leverage: Float
    marginType: BotMarginTypeEnum
    useFixedTPPrices: Boolean
    useFixedSLPrices: Boolean
    fixedTpPrice: String
    fixedSlPrice: String
    comboUpperMinigrids: String
    comboLowerMinigrids: String
    feeOrder: Boolean
    comboActiveMinigrids: String
    useActiveMinigrids: Boolean
  }
  input comboDealSettingsInputSet {
    ordersCount: Int
    tpPerc: String
    slPerc: String
    profitCurrency: CurrencyEnum
    avgPrice: Float
    dcaCondition: DCAConditionEnum
    dcaVolumeBaseOn: String
    dcaVolumeRequiredChange: String
    dcaVolumeRequiredChangeRef: String
    dcaVolumeMaxValue: String
    baseSlOn: String
    closeByTimer: Boolean
    closeByTimerValue: Float
    closeByTimerUnits: CooldownUnits
    dcaCustom: [dcaCustomInput]
    baseOrderSize: String
    baseOrderPrice: String
    useLimitPrice: Boolean
    startOrderType: OrderTypeEnum
    orderSize: String
    useTp: Boolean
    useSl: Boolean
    useDca: Boolean
    useSmartOrders: Boolean
    activeOrdersCount: Int
    comboTpBase: String
    comboSmartGridsCount: String
    comboUseSmartGrids: Boolean
    trailingSl: Boolean
    moveSL: Boolean
    moveSLTrigger: String
    moveSLValue: String
    moveSLForAll: Boolean
    dealCloseCondition: String
    dealCloseConditionSL: String
    trailingTp: Boolean
    trailingTpPerc: String
    useMinTP: Boolean
    minTp: String
    closeDealType: String
    closeOrderType: OrderTypeEnum
    dcaExecution: OrderExecutionInput
    tpExecution: OrderExecutionInput
    slExecution: OrderExecutionInput
    dcaByMarket: Boolean
    orderSizeType: String
    useMultiSl: Boolean
    pairPrioritization: String
    multiSl: [inputMultiTP]
    useMultiTp: Boolean
    multiTp: [inputMultiTP]
    volumeScale: String
    stepScale: String
    minimumDeviation: String
    step: String
    futures: Boolean
    coinm: Boolean
    leverage: Float
    marginType: BotMarginTypeEnum
    topPrice: String
    lowPrice: String
    useTrailing: Boolean
    topPricePerc: String
    lowPricePerc: String
    useFixedTPPrices: Boolean
    useFixedSLPrices: Boolean
    fixedTpPrice: String
    fixedSlPrice: String
    gridLevel: String
    updatedComboAdjustments: Boolean
    feeOrder: Boolean
    baseStep: String
    baseGridLevels: String
    useActiveMinigrids: Boolean
    comboActiveMinigrids: String
    comboSlLimit: Boolean
    comboTpLimit: Boolean
  }
  type dcaDealSettings {
    updatedComboAdjustments: Boolean
    ordersCount: Int
    tpPerc: String
    slPerc: String
    profitCurrency: CurrencyEnum
    "Percent of the net profit kept in base, 1-99; 0 = off. Spot DCA bots."
    profitSplitBase: String
    dcaCondition: DCAConditionEnum
    dcaVolumeBaseOn: String
    dcaVolumeRequiredChange: String
    dcaVolumeRequiredChangeRef: String
    dcaVolumeMaxValue: String
    baseSlOn: String
    closeByTimer: Boolean
    closeByTimerValue: Float
    closeByTimerUnits: CooldownUnits
    dcaCustom: [dcaCustomType]
    dcaIndicatorLevels: [dcaIndicatorLevelType]
    baseOrderSize: String
    baseOrderPrice: String
    useLimitPrice: Boolean
    startOrderType: OrderTypeEnum
    orderSize: String
    useTp: Boolean
    useSl: Boolean
    useDca: Boolean
    useSmartOrders: Boolean
    activeOrdersCount: Int
    comboTpBase: String
    comboSmartGridsCount: String
    comboUseSmartGrids: Boolean
    trailingSl: Boolean
    moveSL: Boolean
    moveSLTrigger: String
    moveSLValue: String
    moveSLForAll: Boolean
    dealCloseCondition: String
    dealCloseConditionSL: String
    trailingTp: Boolean
    trailingTpPerc: String
    useMinTP: Boolean
    minTp: String
    closeDealType: String
    closeOrderType: OrderTypeEnum
    dcaExecution: OrderExecution
    tpExecution: OrderExecution
    slExecution: OrderExecution
    dcaByMarket: Boolean
    orderSizeType: String
    useMultiSl: Boolean
    pairPrioritization: String
    multiSl: [multiTP]
    useMultiTp: Boolean
    multiTp: [multiTP]
    volumeScale: String
    stepScale: String
    minimumDeviation: String
    avgPrice: Float
    changed: Boolean
    changedKeys: [String]
    orderSizePercQty: Float
    step: String
    futures: Boolean
    coinm: Boolean
    leverage: Float
    marginType: BotMarginTypeEnum
    gridLevel: String
    feeOrder: Boolean
    useFixedTPPrices: Boolean
    useFixedSLPrices: Boolean
    fixedTpPrice: String
    fixedSlPrice: String
    baseStep: String
    baseGridLevels: String
    useActiveMinigrids: Boolean
    comboActiveMinigrids: String
    comboSlLimit: Boolean
    comboTpLimit: Boolean
  }
  type comboDealSettings {
    updatedComboAdjustments: Boolean
    ordersCount: Int
    tpPerc: String
    slPerc: String
    profitCurrency: CurrencyEnum
    dcaCondition: DCAConditionEnum
    dcaVolumeBaseOn: String
    dcaVolumeRequiredChange: String
    dcaVolumeRequiredChangeRef: String
    dcaVolumeMaxValue: String
    baseSlOn: String
    closeByTimer: Boolean
    closeByTimerValue: Float
    closeByTimerUnits: CooldownUnits
    dcaCustom: [dcaCustomType]
    dcaIndicatorLevels: [dcaIndicatorLevelType]
    baseOrderSize: String
    baseOrderPrice: String
    useLimitPrice: Boolean
    startOrderType: OrderTypeEnum
    orderSize: String
    useTp: Boolean
    useSl: Boolean
    useDca: Boolean
    useSmartOrders: Boolean
    activeOrdersCount: Int
    comboTpBase: String
    comboSmartGridsCount: String
    comboUseSmartGrids: Boolean
    trailingSl: Boolean
    moveSL: Boolean
    moveSLTrigger: String
    moveSLValue: String
    moveSLForAll: Boolean
    dealCloseCondition: String
    dealCloseConditionSL: String
    trailingTp: Boolean
    trailingTpPerc: String
    useMinTP: Boolean
    minTp: String
    closeDealType: String
    closeOrderType: OrderTypeEnum
    dcaExecution: OrderExecution
    tpExecution: OrderExecution
    slExecution: OrderExecution
    dcaByMarket: Boolean
    orderSizeType: String
    useMultiSl: Boolean
    pairPrioritization: String
    multiSl: [multiTP]
    useMultiTp: Boolean
    multiTp: [multiTP]
    volumeScale: String
    stepScale: String
    minimumDeviation: String
    avgPrice: Float
    changed: Boolean
    changedKeys: [String]
    orderSizePercQty: Float
    step: String
    futures: Boolean
    coinm: Boolean
    leverage: Float
    marginType: BotMarginTypeEnum
    gridLevel: String
    feeOrder: Boolean
    useFixedTPPrices: Boolean
    useFixedSLPrices: Boolean
    fixedTpPrice: String
    fixedSlPrice: String
    baseStep: String
    baseGridLevels: String
    useActiveMinigrids: Boolean
    comboActiveMinigrids: String
    comboSlLimit: Boolean
    comboTpLimit: Boolean
  }
  enum trailingModeEnum {
    ttp
    tsl
  }
  type profitLossStats {
    drawdownPercent: FloatOrInfinity
    runUpPercent: FloatOrInfinity
    timeInProfit: Float
    timeInLoss: Float
    trackTime: Float
    timeCountStart: String
    currentCount: String
    unrealizedProfit: Float
    usage: Float
    maxUsage: Float
    # Fee-inclusive (main-app spec 019 §5); USD, percent, USD.
    unrealizedProfitNet: Float
    unrealizedPercentNet: Float
    valueUsd: Float
    updatedAt: Date
  }
  type dynamicAr {
    value: Float
    id: String
  }
  type dealSizes {
    base: Float
    dca: [Float]
    origBase: Float
    origDca: [Float]
    multiplier: Float
    multiplierScope: String
    fundsDca: [Float]
  }
  type filledHistory {
    id: String
    qty: Float
    price: Float
  }
  type dcaDeal {
    startBlocked: dealStartBlock
    orderBlocked: dealOrderBlock
    paperContext: Boolean
    parentBotId: String
    positionEntries: Float
    adoptedIds: [String]
    flags: [String]
    closeTrigger: String
    note: String
    _id: String
    botId: String
    botName: String
    userId: String
    status: DCADealStatusEnum
    initialBalances: botAsset
    currentBalances: botAsset
    feeBalance: Float
    newBalance: Boolean
    moveSlActivated: Boolean
    initialPrice: Float
    lastPrice: Float
    profit: Profit
    funding: Funding
    feePaid: FeePaid
    feeByAsset: [FeeByAsset]
    slippage: DealSlippage
    costBreakdown: DealCostBreakdown
    avgPrice: Float
    displayAvg: Float
    commission: Float
    createTime: Date
    updateTime: Date
    closeTime: Date
    # Last write to the deal (Mongo \`updated\`); null on deals that never had one.
    updatedAt: Date
    levels: dcaLevels
    usage: Usage
    settings: dcaDealSettings
    orders: [botOrder]
    assets: botAssets
    dcaBot: [dcaDealBot]
    "Spec 264: orders the exchange refuses this far from the price, placed once it is near."
    heldOrders: [dealHeldOrder]
    gridBreakpoints: [gridBreakpoint]
    "Spec 233: ladder levels the bot skipped and will not place by itself."
    missedLevels: [dcaMissedLevel]
    strategy: StrategyEnum
    exchange: String
    exchangeUUID: String
    symbol: Symbol
    bestPrice: Float
    trailingMode: trailingModeEnum
    trailingLevel: Float
    "Spec 408 §4.2: DCA levels trailing; nothing for them is on the exchange."
    dcaTrail: dcaTrail
    stats: profitLossStats
    tpSlTargetFilled: [String]
    tpFilledHistory: [filledHistory]
    tpHistory: [filledHistory]
    dynamicAr: [dynamicAr]
    funds: [dealFunds]
    reduceFunds: [dealFunds]
    pendingAddFunds: [pendingAddFunds]
    pendingReduceFunds: [pendingAddFunds]
    fundsTriggers: [fundsTrigger]
    blockOrders: [blockOrders]
    cost: Float
    value: Float
    size: Float
    balanceStart: Float
    parent: Boolean
    sizes: dealSizes
    tags: [String]
    ac: dealAc
  }
  # Why a created deal has never opened: the venue refused its opening order,
  # or one of our pre-send guards held it back on the venue's behalf. Present
  # only while the deal is still unstarted; cleared as soon as an opening order
  # is accepted. Descriptive - the deal is NOT in an error state.
  type dealOrderBlock {
    # User-facing reason the exchange refuses one of the open deal's orders.
    reason: String
    # Bot-error subType, e.g. "Not enough balance".
    subType: String
    # The refused order's role: DCA, grid, take profit…
    orderType: String
    side: String
    price: Float
    # ms epoch of the first refusal while any level stayed refused.
    since: Date
    # ms epoch of the most recent refusal.
    lastAttempt: Date
    attempts: Int
  }
  type dealStartBlock {
    # User-facing reason the opening order was not accepted.
    reason: String
    # Bot-error subType the reason classified as, e.g. "Exchange rules".
    subType: String
    # ms epoch of the first refusal in this run of refusals.
    since: Date
    # ms epoch of the most recent refusal.
    lastAttempt: Date
    # How many opening attempts have been refused since "since".
    attempts: Int
    # ms epoch the restriction is expected to lift, when the venue grades it.
    retryAfter: Date
    # Restriction scope where the venue distinguishes one, e.g. "account".
    scope: String
    # Restriction level where the venue grades one (Binance QR 1 | 2 | 3).
    level: Int
  }
  type dealAc {
    before: Float
    after: Float
  }
  type blockOrders {
    price: Float
    qty: Float
    side: orderSide
  }
  type pendingAddFunds {
    qty: String
    useLimitPrice: Boolean
    type: String
    limitPrice: String
    asset: String
    id: String
    baseRemainder: Boolean
    baseTotal: String
  }
  "Spec 408: trailing state of a deal's DCA levels."
  type dcaTrail {
    startedAt: Float
    best: Float
    trigger: Float
    levels: [Int]
  }
  "Spec 408: a combo trailing take profit, in net profit %."
  type comboTrail {
    peak: Float
    fireAt: Float
    armedAt: Float
    "Price the trail closes at on the deal as it stands; moves as the grid trades."
    firePrice: Float
  }
  "Spec 408: a base order trailing before its deal starts."
  type trailEntry {
    symbol: String
    startedAt: Float
    startPrice: Float
    best: Float
    trigger: Float
    expiresAt: Float
  }
  """
  An add / reduce funds the bot holds until price reaches triggerPrice:
  nothing is on the exchange and no balance is reserved until then.
  direction: down fires at or below the price, up at or above it.
  """
  type fundsTrigger {
    id: String
    kind: String
    "Spec 408: trailing add / reduce funds. trailStartedAt 0 = still waiting for triggerPrice."
    trailing: Boolean
    trailPerc: Float
    trailTrigger: Float
    trailStartedAt: Float
    trailExpireMin: Float
    triggerPrice: Float
    direction: String
    createdAt: Float
    qty: String
    asset: String
    type: String
    executionMode: String
  }
  type dealFunds {
    price: Float
    qty: Float
    id: String
    baseRemainder: Boolean
  }
  type comboDeal {
    startBlocked: dealStartBlock
    orderBlocked: dealOrderBlock
    paperContext: Boolean
    parentBotId: String
    flags: [String]
    closeTrigger: String
    note: String
    _id: String
    botId: String
    botName: String
    userId: String
    status: DCADealStatusEnum
    initialBalances: botAsset
    currentBalances: botAsset
    feeBalance: Float
    newBalance: Boolean
    moveSlActivated: Boolean
    initialPrice: Float
    lastPrice: Float
    profit: Profit
    funding: Funding
    feePaid: FeePaid
    feeByAsset: [FeeByAsset]
    slippage: DealSlippage
    costBreakdown: DealCostBreakdown
    avgPrice: Float
    displayAvg: Float
    commission: Float
    createTime: Date
    updateTime: Date
    closeTime: Date
    # Last write to the deal (Mongo \`updated\`); null on deals that never had one.
    updatedAt: Date
    levels: dcaLevels
    usage: Usage
    settings: comboDealSettings
    orders: [botOrder]
    assets: botAssets
    dcaBot: [dcaDealBot]
    "Spec 264: orders the exchange refuses this far from the price, placed once it is near."
    heldOrders: [dealHeldOrder]
    gridBreakpoints: [gridBreakpoint]
    strategy: StrategyEnum
    exchange: String
    exchangeUUID: String
    symbol: Symbol
    bestPrice: Float
    trailingMode: trailingModeEnum
    trailingLevel: Float
    "Spec 408 §6.3: combo trailing take profit, in net profit %."
    comboTrail: comboTrail
    stats: profitLossStats
    tpSlTargetFilled: [String]
    tpFilledHistory: [filledHistory]
    tpHistory: [filledHistory]
    dynamicAr: [dynamicAr]
    cost: Float
    value: Float
    size: Float
    balanceStart: Float
    transactions: comboTransactions
    sizes: dealSizes
    tags: [String]
    ac: dealAc
    funds: [dealFunds]
    reduceFunds: [dealFunds]
    pendingAddFunds: [pendingAddFunds]
    pendingReduceFunds: [pendingAddFunds]
    # DCA deals only; always empty on a Combo deal. Kept on this type so one
    # deal selection serves both.
    fundsTriggers: [fundsTrigger]
  }
  type comboTransactions {
    buy: Float
    sell: Float
  }
  type gridBreakpoint {
    price: Float
    displacedPrice: Float
  }
  type dealHeldOrder {
    side: String
    price: Float
    qty: Float
    typeOrder: String
    minigridId: String
    dcaLevel: Int
    band: Float
    since: Float
  }
  type dcaMissedLevel {
    level: Int
    price: Float
    qty: Float
  }
  type dcaDealBot {
    settings: DCABotSettings
    symbol: Symbol
    _id: String
    status: BotStatus
    public: Boolean
    exchange: Exchange
  }
  type getDCADealsResult {
    page: Int
    totalPages: Int
    totalResults: Int
    result: [dcaDeal]
  }
  type getComboDealsResult {
    page: Int
    totalPages: Int
    totalResults: Int
    result: [comboDeal]
  }
  input closedTradeListInput {
    dataGridInput: DataGridFilterInput
  }
  type closedTradeRef {
    kind: String
    id: String
  }
  type closedTradeListResult {
    # The page in display order; rows are in the per-kind lists below.
    order: [closedTradeRef]
    dca: [dcaDeal]
    terminal: [dcaDeal]
    combo: [comboDeal]
    grid: [fullBot]
    # Spec 347: Signal Bot deals (both legs).
    signal: [dcaDeal]
  }
  type closedTradeListResponse implements BasicResponse {
    status: Status
    reason: String
    data: closedTradeListResult
    total: Float
  }
  type getDCADealsResponse implements BasicResponse {
    status: Status
    reason: String
    data: getDCADealsResult
    total: Float
    # Over the FILTERED set, not the page (main-app spec 020). Only computed
    # when selected, and only on dcaDealList / comboDealList.
    totals: dealListTotals
  }
  type getComboDealsResponse implements BasicResponse {
    status: Status
    reason: String
    data: getComboDealsResult
    total: Float
    totals: dealListTotals
  }
  type dealListTotals {
    count: Int
    # Sum of the Cost column in quote units, as-is across quote assets.
    cost: Float
    costUsd: Float
    costUsdDeals: Int
    realizedProfitUsd: Float
    unrealizedProfitNet: Float
    unrealizedProfitNetDeals: Int
  }
  type getTradingTerminalBotsListResponse implements BasicResponse {
    status: Status
    reason: String
    data: [fullDCABot]
    total: Float
  }
  type dcaLevels {
    all: Int
    complete: Int
  }
  enum DCADealStatusEnum {
    open
    closed
    error
    start
    canceled
  }
  enum IndicatorStartConditionEnum {
    cd
    cu
    gt
    lt
    bw
  }
  enum rsiValueEnum {
    k
    d
  }
  enum rsiValue2Enum {
    k
    d
    custom
  }
  enum TradingviewAnalysisSignalEnum {
    strongBuy
    strongSell
    buy
    sell
    bothBuy
    bothSell
  }
  enum TradingviewAnalysisConditionEnum {
    every
    entry
  }
  type ProfitToday {
    start: Date
    end: Date
    totalToday: Float
    totalTodayUsd: Float
  }
  type Profit {
    total: FloatOrInfinity
    totalUsd: FloatOrInfinity
    freeTotal: FloatOrInfinity
    freeTotalUsd: FloatOrInfinity
    pureBase: FloatOrInfinity
    pureQuote: FloatOrInfinity
    gridProfit: FloatOrInfinity
    gridProfitUsd: FloatOrInfinity
  }
  type ProfitByAssets {
    asset: String
    total: FloatOrInfinity
    totalUsd: FloatOrInfinity
  }
  type FeeByAsset {
    asset: String
    total: FloatOrInfinity
    totalUsd: FloatOrInfinity
  }
  type FundingHistoryEntry {
    time: Float
    rate: Float
    markPrice: Float
    qty: Float
    feeQuote: Float
    feeUsd: Float
  }
  type Funding {
    total: FloatOrInfinity
    totalUsd: FloatOrInfinity
    lastTime: Float
    history: [FundingHistoryEntry]
  }
  type Symbol {
    symbol: String
    baseAsset: String
    quoteAsset: String
  }
  type MultiPairSymbols {
    key: String
    value: MultiPairSymbol
  }
  type MultiPairSymbol {
    symbol: String
    baseAsset: String
    quoteAsset: String
  }
  type botAssets {
    used: botAsset
    required: botAsset
  }
  type MultiPairBotAssets {
    key: String
    value: Float
  }
  type botAsset {
    base: FloatOrInfinity
    quote: FloatOrInfinity
  }
  type getBotResponse implements BasicResponse {
    status: Status
    reason: String
    data: fullBot
  }
  type getDCABotResponse implements BasicResponse {
    status: Status
    reason: String
    data: fullDCABot
  }
  type getHedgeComboBotResponse implements BasicResponse {
    status: Status
    reason: String
    data: fullHedgeComboBot
  }
  type getComboBotResponse implements BasicResponse {
    status: Status
    reason: String
    data: fullComboBot
  }
  type createBotResponseData {
    botId: String
  }
  type createBotResponse implements BasicResponse {
    status: Status
    reason: String
    data: createBotResponseData
  }
  type createDCABotResponse implements BasicResponse {
    status: Status
    reason: String
    data: fullDCABot
  }
  type createComboBotResponse implements BasicResponse {
    status: Status
    reason: String
    data: fullComboBot
  }
  type createHedgeComboBotResponse implements BasicResponse {
    status: Status
    reason: String
    data: fullHedgeComboBot
  }
  enum GridTypeEnum {
    geometric
    arithmetic
  }
  input createBotInput {
    vars: botVarsInput
    pair: String!
    name: String
    topPrice: Float!
    lowPrice: Float!
    levels: Int!
    gridStep: Float!
    budget: Float!
    ordersInAdvance: Float!
    useOrderInAdvance: Boolean!
    prioritize: Prioritize!
    profitCurrency: CurrencyEnum!
    orderFixedIn: CurrencyEnum!
    sellDisplacement: Float!
    gridType: GridTypeEnum!
    tpSl: Boolean
    tpSlCondition: TpSlConditionEnum
    tpSlAction: TpSlActionEnum
    sl: Boolean
    slCondition: TpSlConditionEnum
    slAction: TpSlActionEnum
    tpPerc: Float
    slPerc: Float
    tpTopPrice: Float
    slLowPrice: Float
    baseAsset: String
    quoteAsset: String
    exchange: Exchange!
    exchangeUUID: String!
    useStartPrice: Boolean
    startPrice: String
    marginType: BotMarginTypeEnum
    leverage: Float
    futures: Boolean
    coinm: Boolean
    newProfit: Boolean
    newBalance: Boolean
    strategy: StrategyEnum
    futuresStrategy: FuturesStrategyEnum
    slLimit: Boolean
    tpSlLimit: Boolean
    feeOrder: Boolean
    skipBalanceCheck: Boolean
    trailingUp: Boolean
    trailingUpLimit: Float
    trailingDown: Boolean
    trailingDownLimit: Float
  }
  enum FuturesStrategyEnum {
    LONG
    SHORT
    NEUTRAL
  }
  enum StrategyEnum {
    LONG
    SHORT
  }
  enum OrderTypeEnum {
    LIMIT
    MARKET
  }

  enum OrderExecutionMode {
    market
    limit
    chase
    split
  }
  enum OrderExecutionPace {
    iceberg
    twap
  }
  enum OrderExecutionSliceMode {
    market
    chase
    limit
  }
  enum OrderExecutionFloorAction {
    pause
    market
  }
  "Spec 408: what a trailing base order / add / reduce funds does when its time runs out."
  enum OrderExecutionTrailExpire {
    cancel
    market
  }
  "How an order is executed (base order, DCA orders, take profit, stop loss)."
  type OrderExecution {
    mode: OrderExecutionMode
    repriceSec: Float
    maxChasePerc: Float
    timeoutSec: Float
    slices: Int
    pace: OrderExecutionPace
    sliceIntervalSec: Float
    sliceMode: OrderExecutionSliceMode
    floorPerc: Float
    onFloor: OrderExecutionFloorAction
    """
    Spec 408: trailing. From its start point the bot tracks the best price and
    sends the order (with mode) once price turns back by trailPerc. Base order
    and DCA orders (entryExecution / dcaExecution) and add / reduce funds only;
    take profit and stop loss trail with trailingTp / trailingSl. No limit
    while trailing.
    """
    trail: Boolean
    "Trailing distance in %, 0.1-10. Absent = 1."
    trailPerc: Float
    "Base order, add / reduce funds: minutes to keep trailing, 0-10080. 0 / absent = no limit."
    trailExpireMin: Float
    "When trailExpireMin runs out. Absent = cancel."
    trailOnExpire: OrderExecutionTrailExpire
  }
  input OrderExecutionInput {
    mode: OrderExecutionMode!
    repriceSec: Float
    maxChasePerc: Float
    timeoutSec: Float
    slices: Int
    pace: OrderExecutionPace
    sliceIntervalSec: Float
    sliceMode: OrderExecutionSliceMode
    floorPerc: Float
    onFloor: OrderExecutionFloorAction
    """
    Spec 408: trailing. From its start point the bot tracks the best price and
    sends the order (with mode) once price turns back by trailPerc. Base order
    and DCA orders (entryExecution / dcaExecution) and add / reduce funds only;
    take profit and stop loss trail with trailingTp / trailingSl. No limit
    while trailing.
    """
    trail: Boolean
    "Trailing distance in %, 0.1-10. Absent = 1."
    trailPerc: Float
    "Base order, add / reduce funds: minutes to keep trailing, 0-10080. 0 / absent = no limit."
    trailExpireMin: Float
    "When trailExpireMin runs out. Absent = cancel."
    trailOnExpire: OrderExecutionTrailExpire
  }
  enum StartConditionEnum {
    ASAP
    Manual
    TradingviewSignals
    Timer
    TechnicalIndicators
  }
  enum IndicatorsEnum {
    RSI
    ADX
    BBW
    BBPB
    MACD
    EMA
    TV
    MA
    BB
    BullBear
    Stoch
    StochRSI
    SR
    QFL
    MFI
    PSAR
    VO
    CCI
    AO
    WR
    UO
    MOM
    BBWP
    ECD
    XO
    MAR
    DIV
    ST
    PC
    ATR
    ADR
    ATH
    PP
    KC
    KCPB
    UNPNL
    DC
    OBFVG
    LW
    SESSION
    OTE
    KDJ
    VWAP
    CANDLE
    OB
    SQZ
    OBV
    CMF
    CHOP
  }
  enum BBCrossingEnum {
    middle
    upper
    lower
  }
  enum SRCrossingEnum {
    support
    resistance
  }
  input indicatorGroups {
    id: String
    logic: String
    action: String
    section: String
    join: String
    dcaLevel: String
  }
  input indicatorSettings {
    indicatorLength: Int
    indicatorValue: String
    indicatorValue2: String
    indicatorCondition: String
    groupId: String
    indicatorInterval: String
    type: String
    uuid: String
    dcaLevel: String
    hideOnChart: Boolean
    sourceSymbol: String
    sourceExchange: String
    signal: String
    condition: String
    checkLevel: Int
    maType: String
    maCrossingValue: String
    maCrossingLength: Int
    maCrossingInterval: String
    maUUID: String
    bbCrossingValue: String
    stochSmoothK: Int
    stochSmoothD: Int
    stochUpper: String
    stochLower: String
    stochRSI: Int
    valueInsteadof: Float
    rsiValue: String
    rsiValue2: String
    srCrossingValue: String
    leftBars: Int
    rightBars: Int
    basePeriods: Int
    pumpPeriods: Int
    pump: Float
    baseCrack: Float
    indicatorAction: String
    section: String
    psarStart: Float
    psarInc: Float
    psarMax: Float
    stochRange: String
    minPercFromLast: String
    orderSize: String
    keepConditionBars: String
    voShort: Float
    voLong: Float
    uoFast: Float
    uoMiddle: Float
    uoSlow: Float
    momSource: String
    bbwpLookback: Float
    ecdTrigger: String
    xOscillator1: String
    xOscillator2: String
    xOscillator2length: Float
    xOscillator2Interval: String
    xOscillator2voLong: Float
    xOscillator2voShort: Float
    xoUUID: String
    percentile: Boolean
    percentileLookback: Float
    percentilePercentage: Float
    mar1length: Float
    mar1type: String
    mar2length: Float
    mar2type: String
    bbwMult: Float
    bbwMa: String
    bbwMaLength: Float
    macdFast: Float
    macdSlow: Float
    macdMaSource: String
    macdMaSignal: String
    divOscillators: [String]
    divType: String
    divMinCount: Float
    trendFilter: Boolean
    trendFilterLookback: Float
    trendFilterType: String
    trendFilterValue: Float
    factor: Float
    atrLength: Float
    stCondition: String
    smoothing: String
    smoothingLength: Int
    smoothingCompare: String
    pcUp: String
    pcDown: String
    pcCondition: String
    pcValue: String
    pcCompare: String
    pcValue2: String
    ppHighLeft: Float
    ppHighRight: Float
    ppLowLeft: Float
    ppLowRight: Float
    ppMult: Float
    ppValue: String
    ppType: String
    riskAtrMult: String
    dynamicArFactor: String
    athLookback: Float
    kcMa: String
    kcRange: String
    kcRangeLength: Float
    obfvgValue: String
    obfvgRef: String
    unpnlValue: Float
    unpnlCondition: String
    dcValue: String
    sessionDays: [Int]
    sessionRule: String
    sessionStart: String
    sessionEnd: String
    sessionTimezone: String
    sessionLevelA: String
    sessionLevelB: String
    lwMaxDuration: String
    lwThreshold: StringOrNumber
    lwValue: StringOrNumber
    lwCondition: String
    oteLeftBars: StringOrNumber
    oteMinLegSize: StringOrNumber
    oteLevel: StringOrNumber
    oteLeg: String
    adxMode: String
    kdjLength: StringOrNumber
    kdjKSmooth: StringOrNumber
    kdjDSmooth: StringOrNumber
    kdjLine: String
    kdjCompareTo: String
    vwapAnchor: String
    vwapLine: String
    vwapBandMultiplier: StringOrNumber
    candleSource: String
    candleColor: String
    candleCount: StringOrNumber
    candleTrigger: String
    obSwingLength: StringOrNumber
    obSide: String
    obLevel: String
    sqzLength: StringOrNumber
    sqzBBMult: StringOrNumber
    sqzKCLength: StringOrNumber
    sqzKCMult: StringOrNumber
    sqzSignal: String
    sqzMomentum: String
    obvMaType: String
    obvMaLength: StringOrNumber
    cmfLength: StringOrNumber
    chopLength: StringOrNumber
    divPivotLeft: StringOrNumber
    divPivotRight: StringOrNumber
    divRangeLower: StringOrNumber
    divRangeUpper: StringOrNumber
    sessionLevelsActive: String
  }
  enum IndicatorSection {
    sl
    tp
    dca
    controller
  }
  enum IndicatorActionEnum {
    startDeal
    closeDeal
    startDca
    stopBot
    startBot
  }
  enum DCAConditionEnum {
    percentage
    indicators
    custom
    dynamicAr
  }
  input dcaCustomInput {
    uuid: String
    size: String
    step: String
  }
  type dcaCustomType {
    uuid: String
    size: String
    step: String
  }
  type dcaIndicatorLevelType {
    orderSize: String
    minPercFromLast: String
  }
  input createDCABotInput {
    vars: botVarsInput
    "Spec 406: follow a coin list (null = fixed pairs)."
    pairSource: botPairSourceInput
    pair: [String!]!
    name: String
    strategy: StrategyEnum!
    profitCurrency: CurrencyEnum!
    "Percent of the net profit kept in base, 1-99; 0 = off. Spot DCA bots."
    profitSplitBase: String
    dcaCondition: DCAConditionEnum
    dcaVolumeBaseOn: String
    dcaVolumeRequiredChange: String
    dcaVolumeRequiredChangeRef: String
    dcaVolumeMaxValue: String
    skipBalanceCheck: Boolean
    # Short spot when free base is short: require (refuse, default) | auto (use free base, buy the shortfall) | botOnly (always buy). main-app spec 044
    baseFunding: String
    baseSlOn: String
    closeByTimer: Boolean
    closeByTimerValue: Float
    closeByTimerUnits: CooldownUnits
    maxDealsPerHigherTimeframe: String
    useMaxDealsPerHigherTimeframe: Boolean
    remainderFullAmount: Boolean
    autoRebalancing: Boolean
    adaptiveClose: Boolean
    useStaticPriceFilter: Boolean
    useCooldown: Boolean
    useVolumeFilterAll: Boolean
    useDynamicPriceFilter: Boolean
    dynamicPriceFilterDeviation: String
    dynamicPriceFilterOverValue: String
    dynamicPriceFilterUnderValue: String
    dynamicPriceFilterPriceType: String
    useNoOverlapDeals: Boolean
    dynamicPriceFilterDirection: String
    useRiskReward: Boolean
    rrSlType: String
    rrSlFixedValue: String
    riskSlType: String
    riskSlAmountPerc: String
    riskSlAmountValue: String
    riskUseTpRatio: Boolean
    riskTpRatio: String
    riskMinPositionSize: String
    scaleDcaType: String
    startDealLogic: String
    stopDealLogic: String
    stopDealSlLogic: String
    stopBotLogic: String
    useRiskReduction: Boolean
    riskReductionValue: String
    useReinvest: Boolean
    reinvestValue: String
    startBotPriceCondition: String
    startBotPriceValue: String
    stopBotPriceCondition: String
    stopBotPriceValue: String
    startBotLogic: String
    botActualStart: BotStartTypeEnum
    riskMaxPositionSize: String
    dynamicArLockValue: Boolean
    riskMaxSl: String
    riskMinSl: String
    dcaCustom: [dcaCustomInput]
    baseOrderSize: String!
    useLimitPrice: Boolean
    startOrderType: OrderTypeEnum!
    startCondition: StartConditionEnum!
    tpPerc: String
    slPerc: String
    orderFixedIn: CurrencyEnum!
    orderSize: String!
    step: String
    ordersCount: Int
    activeOrdersCount: Int
    volumeScale: String!
    stepScale: String!
    minimumDeviation: String
    baseAsset: [String]
    quoteAsset: [String]
    useTp: Boolean!
    useSl: Boolean!
    useSmartOrders: Boolean!
    minOpenDeal: String
    maxOpenDeal: String
    useDca: Boolean!
    hodlAt: String
    hodlHourly: Boolean
    hodlWeekdays: [Int]
    hodlDay: String
    hodlNextBuy: Float
    exchange: Exchange
    exchangeUUID: String
    maxNumberOfOpenDeals: String
    indicators: [indicatorSettings]
    indicatorGroups: [indicatorGroups]
    type: DCATypeEnum
    baseOrderPrice: String
    orderSizeType: OrderSizeTypeEnum
    limitTimeout: String
    useLimitTimeout: Boolean
    notUseLimitReposition: Boolean
    cooldownAfterDealStart: Boolean
    cooldownAfterDealStartUnits: CooldownUnits
    cooldownAfterDealStartInterval: Int
    cooldownAfterDealStop: Boolean
    cooldownAfterDealStopUnits: CooldownUnits
    cooldownAfterDealStopInterval: Int
    cooldownAfterDealStartOption: String
    cooldownAfterDealStopOption: String
    cooldownAfterDealStopTrigger: String
    moveSL: Boolean
    moveSLTrigger: String
    moveSLValue: String
    moveSLForAll: Boolean
    trailingSl: Boolean
    trailingTp: Boolean
    trailingTpPerc: String
    useCloseAfterX: Boolean
    useCloseAfterXwin: Boolean
    closeAfterXwin: String
    useCloseAfterXloss: Boolean
    closeAfterXloss: String
    useCloseAfterXconsecutiveWin: Boolean
    closeAfterXconsecutiveWin: String
    useCloseAfterXconsecutiveLoss: Boolean
    closeAfterXconsecutiveLoss: String
    useCloseAfterXprofit: Boolean
    closeAfterXprofitValue: String
    closeAfterXprofitCond: String
    closeAfterX: String
    useMulti: Boolean
    maxDealsPerPair: String
    singlePosition: Boolean
    maxPositionEntries: String
    ignoreStartDeals: Boolean
    comboTpBase: String
    comboSmartGridsCount: String
    comboUseSmartGrids: Boolean
    useCloseAfterXopen: Boolean
    closeAfterXopen: String
    botStart: BotStartTypeEnum
    useBotController: Boolean
    stopType: CloseDCATypeEnum
    stopStatus: BotStatus
    dealCloseCondition: CloseConditionEnum
    dealCloseConditionSL: CloseConditionEnum
    useMinTP: Boolean
    minTp: String
    closeDealType: CloseDCATypeEnum
    closeOrderType: OrderTypeEnum
    entryExecution: OrderExecutionInput
    dcaExecution: OrderExecutionInput
    tpExecution: OrderExecutionInput
    slExecution: OrderExecutionInput
    allowRaiseToExchangeMin: Boolean
    reduceToAvailableBalance: Boolean
    reduceToAvailableMinSize: String
    """
    Deprecated and ignored: renamed with inverted meaning to allowRaiseToExchangeMin.
    Accepted only so dashboards built before the rename can still save.
    """
    rejectBelowExchangeMin: Boolean
    dcaByMarket: Boolean
    terminalDealType: TerminalDealTypeEnum
    useMultiTp: Boolean
    multiTp: [inputMultiTP]
    useMultiSl: Boolean
    pairPrioritization: String
    multiSl: [inputMultiTP]
    marginType: BotMarginTypeEnum
    leverage: Float
    futures: Boolean
    coinm: Boolean
    importFrom: String
    gridLevel: String
    feeOrder: Boolean
    useVolumeFilter: Boolean
    volumeTop: String
    volumeValue: String
    useFixedTPPrices: Boolean
    useFixedSLPrices: Boolean
    fixedTpPrice: String
    fixedSlPrice: String
    baseStep: String
    baseGridLevels: String
    useActiveMinigrids: Boolean
    comboActiveMinigrids: String
    comboSlLimit: Boolean
    comboTpLimit: Boolean
    useRelativeVolumeFilter: Boolean
    relativeVolumeTop: String
    relativeVolumeValue: String
    uuid: String
    useSeparateMaxDealsOverAndUnder: Boolean
    maxDealsOver: String
    maxDealsUnder: String
    useSeparateMaxDealsOverAndUnderPerSymbol: Boolean
    maxDealsOverPerSymbol: String
    maxDealsUnderPerSymbol: String
  }
  input sharedSettingsInput {
    useSl: Boolean
    useTp: Boolean
    slPerc: String
    tpPerc: String
    comboTpBase: String
    comboSlLimit: Boolean
    comboTpLimit: Boolean
    dealCloseConditionSL: String
    dealCloseCondition: String
  }
  type sharedSettings {
    useSl: Boolean
    useTp: Boolean
    slPerc: String
    tpPerc: String
    comboTpBase: String
    comboSlLimit: Boolean
    comboTpLimit: Boolean
    dealCloseConditionSL: String
    dealCloseCondition: String
  }
  input createHedgeComboBotInput {
    long: createComboBotInput!
    short: createComboBotInput!
    sharedSettings: sharedSettingsInput
  }
  input botVarsInput {
    list: [String]
    paths: [botVarsInputPath]
  }
  input botVarsInputPath {
    path: String
    variable: String
  }
  input createComboBotInput {
    vars: botVarsInput
    "Spec 406: follow a coin list (null = fixed pairs)."
    pairSource: botPairSourceInput
    pair: [String!]!
    name: String
    strategy: StrategyEnum!
    profitCurrency: CurrencyEnum!
    dcaCondition: DCAConditionEnum
    dcaVolumeBaseOn: String
    dcaVolumeRequiredChange: String
    dcaVolumeRequiredChangeRef: String
    dcaVolumeMaxValue: String
    skipBalanceCheck: Boolean
    # Short spot when free base is short: require (refuse, default) | auto (use free base, buy the shortfall) | botOnly (always buy). main-app spec 044
    baseFunding: String
    baseSlOn: String
    closeByTimer: Boolean
    closeByTimerValue: Float
    closeByTimerUnits: CooldownUnits
    maxDealsPerHigherTimeframe: String
    useMaxDealsPerHigherTimeframe: Boolean
    remainderFullAmount: Boolean
    autoRebalancing: Boolean
    adaptiveClose: Boolean
    useStaticPriceFilter: Boolean
    useCooldown: Boolean
    useVolumeFilterAll: Boolean
    useDynamicPriceFilter: Boolean
    dynamicPriceFilterDeviation: String
    dynamicPriceFilterOverValue: String
    dynamicPriceFilterUnderValue: String
    dynamicPriceFilterPriceType: String
    useNoOverlapDeals: Boolean
    dynamicPriceFilterDirection: String
    useRiskReward: Boolean
    rrSlType: String
    rrSlFixedValue: String
    riskSlType: String
    riskSlAmountPerc: String
    riskSlAmountValue: String
    riskUseTpRatio: Boolean
    riskTpRatio: String
    riskMinPositionSize: String
    scaleDcaType: String
    startDealLogic: String
    stopDealLogic: String
    stopDealSlLogic: String
    stopBotLogic: String
    useRiskReduction: Boolean
    riskReductionValue: String
    useReinvest: Boolean
    reinvestValue: String
    startBotPriceCondition: String
    startBotPriceValue: String
    stopBotPriceCondition: String
    stopBotPriceValue: String
    startBotLogic: String
    botActualStart: BotStartTypeEnum
    riskMaxPositionSize: String
    dynamicArLockValue: Boolean
    riskMaxSl: String
    riskMinSl: String
    dcaCustom: [dcaCustomInput]
    baseOrderSize: String!
    useLimitPrice: Boolean
    startOrderType: OrderTypeEnum!
    startCondition: StartConditionEnum!
    tpPerc: String
    slPerc: String
    orderFixedIn: CurrencyEnum!
    orderSize: String!
    step: String
    ordersCount: Int
    activeOrdersCount: Int
    volumeScale: String!
    stepScale: String!
    minimumDeviation: String
    baseAsset: [String]
    quoteAsset: [String]
    useTp: Boolean!
    useSl: Boolean!
    useSmartOrders: Boolean!
    minOpenDeal: String
    maxOpenDeal: String
    useDca: Boolean!
    hodlAt: String
    hodlHourly: Boolean
    hodlWeekdays: [Int]
    hodlDay: String
    hodlNextBuy: Float
    exchange: Exchange
    exchangeUUID: String
    maxNumberOfOpenDeals: String
    indicators: [indicatorSettings]
    indicatorGroups: [indicatorGroups]
    type: DCATypeEnum
    baseOrderPrice: String
    orderSizeType: OrderSizeTypeEnum
    limitTimeout: String
    useLimitTimeout: Boolean
    notUseLimitReposition: Boolean
    cooldownAfterDealStart: Boolean
    cooldownAfterDealStartUnits: CooldownUnits
    cooldownAfterDealStartInterval: Int
    cooldownAfterDealStop: Boolean
    cooldownAfterDealStopUnits: CooldownUnits
    cooldownAfterDealStopInterval: Int
    cooldownAfterDealStartOption: String
    cooldownAfterDealStopOption: String
    cooldownAfterDealStopTrigger: String
    moveSL: Boolean
    moveSLTrigger: String
    moveSLValue: String
    moveSLForAll: Boolean
    trailingSl: Boolean
    trailingTp: Boolean
    trailingTpPerc: String
    useCloseAfterX: Boolean
    useCloseAfterXwin: Boolean
    closeAfterXwin: String
    useCloseAfterXloss: Boolean
    closeAfterXloss: String
    useCloseAfterXconsecutiveWin: Boolean
    closeAfterXconsecutiveWin: String
    useCloseAfterXconsecutiveLoss: Boolean
    closeAfterXconsecutiveLoss: String
    useCloseAfterXprofit: Boolean
    closeAfterXprofitValue: String
    closeAfterXprofitCond: String
    closeAfterX: String
    useMulti: Boolean
    maxDealsPerPair: String
    ignoreStartDeals: Boolean
    comboTpBase: String
    comboSmartGridsCount: String
    comboUseSmartGrids: Boolean
    useCloseAfterXopen: Boolean
    closeAfterXopen: String
    botStart: BotStartTypeEnum
    useBotController: Boolean
    stopType: CloseDCATypeEnum
    stopStatus: BotStatus
    dealCloseCondition: CloseConditionEnum
    dealCloseConditionSL: CloseConditionEnum
    useMinTP: Boolean
    minTp: String
    closeDealType: CloseDCATypeEnum
    closeOrderType: OrderTypeEnum
    entryExecution: OrderExecutionInput
    dcaExecution: OrderExecutionInput
    tpExecution: OrderExecutionInput
    slExecution: OrderExecutionInput
    dcaByMarket: Boolean
    """
    Raise a Base/DCA order below the exchange minimum instead of refusing the
    deal. Also carries a hedge DCA side, which both hedge inputs type as a combo
    input. See createDCABotInput.
    """
    allowRaiseToExchangeMin: Boolean
    terminalDealType: TerminalDealTypeEnum
    useMultiTp: Boolean
    multiTp: [inputMultiTP]
    useMultiSl: Boolean
    pairPrioritization: String
    multiSl: [inputMultiTP]
    marginType: BotMarginTypeEnum
    leverage: Float
    futures: Boolean
    coinm: Boolean
    gridLevel: String
    feeOrder: Boolean
    useVolumeFilter: Boolean
    volumeTop: String
    volumeValue: String
    useFixedTPPrices: Boolean
    useFixedSLPrices: Boolean
    fixedTpPrice: String
    fixedSlPrice: String
    baseStep: String
    baseGridLevels: String
    useActiveMinigrids: Boolean
    comboActiveMinigrids: String
    comboSlLimit: Boolean
    comboTpLimit: Boolean
    newBalance: Boolean
    useRelativeVolumeFilter: Boolean
    relativeVolumeTop: String
    relativeVolumeValue: String
    useSeparateMaxDealsOverAndUnder: Boolean
    maxDealsOver: String
    maxDealsUnder: String
    useSeparateMaxDealsOverAndUnderPerSymbol: Boolean
    maxDealsOverPerSymbol: String
    maxDealsUnderPerSymbol: String
  }
  enum BotMarginTypeEnum {
    inherit
    cross
    isolated
  }
  enum TerminalDealTypeEnum {
    smart
    simple
    import
  }
  input LimitTimeoutInput {
    h: Int
    m: Int
    s: Int
  }
  enum DCATypeEnum {
    regular
    terminal
  }
  input changeDCABotInput {
    vars: botVarsInput
    "Spec 406: follow a coin list (null = fixed pairs)."
    pairSource: botPairSourceInput
    id: String!
    name: String
    pair: [String]
    strategy: StrategyEnum
    profitCurrency: CurrencyEnum
    "Percent of the net profit kept in base, 1-99; 0 = off. Spot DCA bots."
    profitSplitBase: String
    dcaCondition: DCAConditionEnum
    dcaVolumeBaseOn: String
    dcaVolumeRequiredChange: String
    dcaVolumeRequiredChangeRef: String
    dcaVolumeMaxValue: String
    skipBalanceCheck: Boolean
    # Short spot when free base is short: require (refuse, default) | auto (use free base, buy the shortfall) | botOnly (always buy). main-app spec 044
    baseFunding: String
    baseSlOn: String
    closeByTimer: Boolean
    closeByTimerValue: Float
    closeByTimerUnits: CooldownUnits
    maxDealsPerHigherTimeframe: String
    useMaxDealsPerHigherTimeframe: Boolean
    remainderFullAmount: Boolean
    autoRebalancing: Boolean
    adaptiveClose: Boolean
    useStaticPriceFilter: Boolean
    useCooldown: Boolean
    useVolumeFilterAll: Boolean
    useDynamicPriceFilter: Boolean
    dynamicPriceFilterDeviation: String
    dynamicPriceFilterOverValue: String
    dynamicPriceFilterUnderValue: String
    dynamicPriceFilterPriceType: String
    useNoOverlapDeals: Boolean
    dynamicPriceFilterDirection: String
    useRiskReward: Boolean
    rrSlType: String
    rrSlFixedValue: String
    riskSlType: String
    riskSlAmountPerc: String
    riskSlAmountValue: String
    riskUseTpRatio: Boolean
    riskTpRatio: String
    riskMinPositionSize: String
    scaleDcaType: String
    startDealLogic: String
    stopDealLogic: String
    stopDealSlLogic: String
    stopBotLogic: String
    useRiskReduction: Boolean
    riskReductionValue: String
    useReinvest: Boolean
    reinvestValue: String
    startBotPriceCondition: String
    startBotPriceValue: String
    stopBotPriceCondition: String
    stopBotPriceValue: String
    startBotLogic: String
    botActualStart: BotStartTypeEnum
    riskMaxPositionSize: String
    dynamicArLockValue: Boolean
    riskMaxSl: String
    riskMinSl: String
    dcaCustom: [dcaCustomInput]
    baseOrderSize: String
    baseOrderPrice: String
    startOrderType: OrderTypeEnum
    startCondition: StartConditionEnum
    tpPerc: String
    orderFixedIn: CurrencyEnum
    orderSize: String
    step: String
    ordersCount: Int
    activeOrdersCount: Int
    volumeScale: String
    stepScale: String
    minimumDeviation: String
    baseAsset: String
    quoteAsset: String
    useTp: Boolean
    useSl: Boolean
    slPerc: String
    useSmartOrders: Boolean
    minOpenDeal: String
    maxOpenDeal: String
    useDca: Boolean
    hodlAt: String
    hodlHourly: Boolean
    hodlWeekdays: [Int]
    hodlDay: String
    hodlNextBuy: Float
    maxNumberOfOpenDeals: String
    indicatorInterval: String
    indicators: [indicatorSettings]
    indicatorGroups: [indicatorGroups]
    limitTimeout: String
    useLimitTimeout: Boolean
    notUseLimitReposition: Boolean
    cooldownAfterDealStart: Boolean
    cooldownAfterDealStartUnits: CooldownUnits
    cooldownAfterDealStartInterval: Int
    cooldownAfterDealStop: Boolean
    cooldownAfterDealStopUnits: CooldownUnits
    cooldownAfterDealStopInterval: Int
    cooldownAfterDealStartOption: String
    cooldownAfterDealStopOption: String
    cooldownAfterDealStopTrigger: String
    moveSL: Boolean
    moveSLTrigger: String
    moveSLValue: String
    moveSLForAll: Boolean
    trailingSl: Boolean
    trailingTp: Boolean
    trailingTpPerc: String
    useCloseAfterX: Boolean
    useCloseAfterXwin: Boolean
    closeAfterXwin: String
    useCloseAfterXloss: Boolean
    closeAfterXloss: String
    useCloseAfterXconsecutiveWin: Boolean
    closeAfterXconsecutiveWin: String
    useCloseAfterXconsecutiveLoss: Boolean
    closeAfterXconsecutiveLoss: String
    useCloseAfterXprofit: Boolean
    closeAfterXprofitValue: String
    closeAfterXprofitCond: String
    closeAfterX: String
    maxDealsPerPair: String
    singlePosition: Boolean
    maxPositionEntries: String
    adoptOpenDeals: Boolean
    ignoreStartDeals: Boolean
    comboTpBase: String
    comboSmartGridsCount: String
    comboUseSmartGrids: Boolean
    useCloseAfterXopen: Boolean
    closeAfterXopen: String
    botStart: BotStartTypeEnum
    useBotController: Boolean
    stopType: CloseDCATypeEnum
    stopStatus: BotStatus
    dealCloseCondition: CloseConditionEnum
    dealCloseConditionSL: CloseConditionEnum
    useMinTP: Boolean
    minTp: String
    closeDealType: CloseDCATypeEnum
    closeOrderType: OrderTypeEnum
    entryExecution: OrderExecutionInput
    dcaExecution: OrderExecutionInput
    tpExecution: OrderExecutionInput
    slExecution: OrderExecutionInput
    allowRaiseToExchangeMin: Boolean
    reduceToAvailableBalance: Boolean
    reduceToAvailableMinSize: String
    """
    Deprecated and ignored: renamed with inverted meaning to allowRaiseToExchangeMin.
    Accepted only so dashboards built before the rename can still save.
    """
    rejectBelowExchangeMin: Boolean
    dcaByMarket: Boolean
    orderSizeType: OrderSizeTypeEnum
    useMultiTp: Boolean
    multiTp: [inputMultiTP]
    useMultiSl: Boolean
    pairPrioritization: String
    multiSl: [inputMultiTP]
    leverage: Float
    marginType: BotMarginTypeEnum
    futures: Boolean
    coinm: Boolean
    useVolumeFilter: Boolean
    volumeTop: String
    volumeValue: String
    useFixedTPPrices: Boolean
    useFixedSLPrices: Boolean
    fixedTpPrice: String
    fixedSlPrice: String
    comboUpperMinigrids: String
    comboLowerMinigrids: String
    useRelativeVolumeFilter: Boolean
    relativeVolumeTop: String
    relativeVolumeValue: String
    useSeparateMaxDealsOverAndUnder: Boolean
    maxDealsOver: String
    maxDealsUnder: String
    useSeparateMaxDealsOverAndUnderPerSymbol: Boolean
    maxDealsOverPerSymbol: String
    maxDealsUnderPerSymbol: String
  }
  input changeHedgeComboBotInput {
    long: changeComboBotInput!
    short: changeComboBotInput!
    id: String!
    sharedSettings: sharedSettingsInput
  }
  input changeComboBotInput {
    vars: botVarsInput
    "Spec 406: follow a coin list (null = fixed pairs)."
    pairSource: botPairSourceInput
    id: String!
    name: String
    pair: [String]
    strategy: StrategyEnum
    profitCurrency: CurrencyEnum
    dcaCondition: DCAConditionEnum
    dcaVolumeBaseOn: String
    dcaVolumeRequiredChange: String
    dcaVolumeRequiredChangeRef: String
    dcaVolumeMaxValue: String
    skipBalanceCheck: Boolean
    # Short spot when free base is short: require (refuse, default) | auto (use free base, buy the shortfall) | botOnly (always buy). main-app spec 044
    baseFunding: String
    baseSlOn: String
    closeByTimer: Boolean
    closeByTimerValue: Float
    closeByTimerUnits: CooldownUnits
    maxDealsPerHigherTimeframe: String
    useMaxDealsPerHigherTimeframe: Boolean
    remainderFullAmount: Boolean
    autoRebalancing: Boolean
    adaptiveClose: Boolean
    useStaticPriceFilter: Boolean
    useCooldown: Boolean
    useVolumeFilterAll: Boolean
    useDynamicPriceFilter: Boolean
    dynamicPriceFilterDeviation: String
    dynamicPriceFilterOverValue: String
    dynamicPriceFilterUnderValue: String
    dynamicPriceFilterPriceType: String
    useNoOverlapDeals: Boolean
    dynamicPriceFilterDirection: String
    useRiskReward: Boolean
    rrSlType: String
    rrSlFixedValue: String
    riskSlType: String
    riskSlAmountPerc: String
    riskSlAmountValue: String
    riskUseTpRatio: Boolean
    riskTpRatio: String
    riskMinPositionSize: String
    scaleDcaType: String
    startDealLogic: String
    stopDealLogic: String
    stopDealSlLogic: String
    stopBotLogic: String
    useRiskReduction: Boolean
    riskReductionValue: String
    useReinvest: Boolean
    reinvestValue: String
    startBotPriceCondition: String
    startBotPriceValue: String
    stopBotPriceCondition: String
    stopBotPriceValue: String
    startBotLogic: String
    botActualStart: BotStartTypeEnum
    riskMaxPositionSize: String
    dynamicArLockValue: Boolean
    riskMaxSl: String
    riskMinSl: String
    dcaCustom: [dcaCustomInput]
    baseOrderSize: String
    baseOrderPrice: String
    startOrderType: OrderTypeEnum
    startCondition: StartConditionEnum
    tpPerc: String
    orderFixedIn: CurrencyEnum
    orderSize: String
    step: String
    ordersCount: Int
    activeOrdersCount: Int
    volumeScale: String
    stepScale: String
    minimumDeviation: String
    baseAsset: String
    quoteAsset: String
    useTp: Boolean
    useSl: Boolean
    slPerc: String
    useSmartOrders: Boolean
    minOpenDeal: String
    maxOpenDeal: String
    useDca: Boolean
    hodlAt: String
    hodlHourly: Boolean
    hodlWeekdays: [Int]
    hodlDay: String
    hodlNextBuy: Float
    maxNumberOfOpenDeals: String
    indicatorInterval: String
    indicators: [indicatorSettings]
    indicatorGroups: [indicatorGroups]
    limitTimeout: String
    useLimitTimeout: Boolean
    notUseLimitReposition: Boolean
    cooldownAfterDealStart: Boolean
    cooldownAfterDealStartUnits: CooldownUnits
    cooldownAfterDealStartInterval: Int
    cooldownAfterDealStop: Boolean
    cooldownAfterDealStopUnits: CooldownUnits
    cooldownAfterDealStopInterval: Int
    cooldownAfterDealStartOption: String
    cooldownAfterDealStopOption: String
    cooldownAfterDealStopTrigger: String
    moveSL: Boolean
    moveSLTrigger: String
    moveSLValue: String
    moveSLForAll: Boolean
    trailingSl: Boolean
    trailingTp: Boolean
    trailingTpPerc: String
    useCloseAfterX: Boolean
    useCloseAfterXwin: Boolean
    closeAfterXwin: String
    useCloseAfterXloss: Boolean
    closeAfterXloss: String
    useCloseAfterXconsecutiveWin: Boolean
    closeAfterXconsecutiveWin: String
    useCloseAfterXconsecutiveLoss: Boolean
    closeAfterXconsecutiveLoss: String
    useCloseAfterXprofit: Boolean
    closeAfterXprofitValue: String
    closeAfterXprofitCond: String
    closeAfterX: String
    maxDealsPerPair: String
    ignoreStartDeals: Boolean
    comboTpBase: String
    comboSmartGridsCount: String
    comboUseSmartGrids: Boolean
    useCloseAfterXopen: Boolean
    closeAfterXopen: String
    botStart: BotStartTypeEnum
    useBotController: Boolean
    stopType: CloseDCATypeEnum
    stopStatus: BotStatus
    dealCloseCondition: CloseConditionEnum
    dealCloseConditionSL: CloseConditionEnum
    useMinTP: Boolean
    minTp: String
    closeDealType: CloseDCATypeEnum
    closeOrderType: OrderTypeEnum
    entryExecution: OrderExecutionInput
    dcaExecution: OrderExecutionInput
    tpExecution: OrderExecutionInput
    slExecution: OrderExecutionInput
    dcaByMarket: Boolean
    """
    Raise a Base/DCA order below the exchange minimum instead of refusing the
    deal. Also carries a hedge DCA side, which both hedge inputs type as a combo
    input. See createDCABotInput.
    """
    allowRaiseToExchangeMin: Boolean
    orderSizeType: OrderSizeTypeEnum
    useMultiTp: Boolean
    multiTp: [inputMultiTP]
    useMultiSl: Boolean
    pairPrioritization: String
    multiSl: [inputMultiTP]
    leverage: Float
    marginType: BotMarginTypeEnum
    futures: Boolean
    coinm: Boolean
    topPrice: String
    lowPrice: String
    useTrailing: Boolean
    topPricePerc: String
    lowPricePerc: String
    gridLevel: String
    feeOrder: Boolean
    useVolumeFilter: Boolean
    volumeTop: String
    volumeValue: String
    useFixedTPPrices: Boolean
    useFixedSLPrices: Boolean
    fixedTpPrice: String
    fixedSlPrice: String
    baseStep: String
    baseGridLevels: String
    useActiveMinigrids: Boolean
    comboActiveMinigrids: String
    comboSlLimit: Boolean
    comboTpLimit: Boolean
    newBalance: Boolean
    useRelativeVolumeFilter: Boolean
    relativeVolumeTop: String
    relativeVolumeValue: String
    useSeparateMaxDealsOverAndUnder: Boolean
    maxDealsOver: String
    maxDealsUnder: String
    useSeparateMaxDealsOverAndUnderPerSymbol: Boolean
    maxDealsOverPerSymbol: String
    maxDealsUnderPerSymbol: String
  }
  input changeBotInput {
    vars: botVarsInput
    name: String
    pair: String
    id: String!
    topPrice: Float
    lowPrice: Float
    levels: Int
    gridStep: Float
    budget: Float
    ordersInAdvance: Float
    useOrderInAdvance: Boolean
    prioritize: Prioritize
    profitCurrency: CurrencyEnum
    orderFixedIn: CurrencyEnum
    sellDisplacement: Float
    gridType: GridTypeEnum
    tpSl: Boolean
    tpSlCondition: TpSlConditionEnum
    tpSlAction: TpSlActionEnum
    sl: Boolean
    slCondition: TpSlConditionEnum
    slAction: TpSlActionEnum
    tpPerc: Float
    slPerc: Float
    tpTopPrice: Float
    slLowPrice: Float
    initialPrice: Float
    buyType: String
    buyCount: String
    buyAmount: Float
    useStartPrice: Boolean
    startPrice: String
    marginType: BotMarginTypeEnum
    leverage: Float
    futures: Boolean
    coinm: Boolean
    futuresStrategy: FuturesStrategyEnum
    strategy: StrategyEnum
    slLimit: Boolean
    tpSlLimit: Boolean
    feeOrder: Boolean
    skipBalanceCheck: Boolean
    trailingUp: Boolean
    trailingUpLimit: Float
    trailingDown: Boolean
    trailingDownLimit: Float
  }
  enum CloseGRIDTypeEnum {
    cancel
    closeByLimit
    closeByMarket
  }
  input changeStatusHedgeConfigInput {
    LONG: String
    SHORT: String
  }
  input changeStatusInput {
    id: String!
    status: BotStatus!
    cancelPartiallyFilled: Boolean
    type: botTypeEnum
    closeType: CloseDCATypeEnum
    buyType: String
    buyCount: String
    buyAmount: Float
    closeGridType: CloseGRIDTypeEnum
    hedgeConfig: changeStatusHedgeConfigInput
  }
  input restartBotInput {
    id: String!
    type: botTypeEnum
  }
  input restartMultiPairBotInput {
    id: String!
  }
  input deleteBotMessageInput {
    id: String
  }
  input markBotMessageReadInput {
    id: String
  }
  enum botTypeEnum {
    grid
    dca
    combo
    hedgeCombo
    hedgeDca
  }
  input deleteBotInput {
    id: String!
    type: botTypeEnum
  }
  type deleteBotResponse implements BasicResponse {
    status: Status
    reason: String
  }
  type deleteBotMessageResponse implements BasicResponse {
    status: Status
    reason: String
  }
  type markBotMessageReadResponse implements BasicResponse {
    status: Status
    reason: String
  }
  type updateDCADealSettingsResponse implements BasicResponse {
    status: Status
    reason: String
    data: String
  }
  type updateComboDealSettingsResponse implements BasicResponse {
    status: Status
    reason: String
    data: String
  }
  input getProfitByBot {
    botId: String!
    timezone: String
    timeframe: Int
    botType: botTypeEnum
  }
  input getProfitByUser {
    botType: botTypeEnum
    timezone: String
    timeframe: Int
    terminal: Boolean
    exchangeUUIDs: [String]
    reportingCurrency: String
    reportingRate: Float
  }
  input getPortfolioByUser {
    timezone: String
    from: Float
    to: Float
    includeAssets: Boolean
  }
  type getProfitData {
    quote: Float
    base: Float
    profitUsd: Float
    date: Date
  }
  type getProfitResult {
    result: [getProfitData]
  }
  type getProfitResponse implements BasicResponse {
    status: Status
    reason: String
    data: getProfitResult
  }
  type assetUsdDataExchangesData {
    uuid: String
    amount: Float
    amountUsd: Float
  }
  type assetUsdData {
    name: String
    amount: Float
    amountUsd: Float
    exchanges: [assetUsdDataExchangesData]
  }
  type exchangesInPortfolio {
    uuid: String
    totalUsd: Float
  }
  type getPortfolioData {
    updateTime: Float
    totalUsd: Float
    assets: [assetUsdData]
    exchangesTotal: [exchangesInPortfolio]
    updated: Float
  }
  type getPortfolioResult {
    result: [getPortfolioData]
  }
  type getPortfolioResponse implements BasicResponse {
    status: Status
    reason: String
    data: getPortfolioResult
  }
  type getLatestOrdersResponseData {
    result: [botOrder]
  }
  input getLatestOrdersInput {
    page: Int
  }
  input getOrderTimelineInput {
    "Rows per page (default 100, at most 500)."
    limit: Int
    "Continue after this updateTime (the previous page's next.before)."
    before: Float
    "Ids already shown at exactly 'before' (the previous page's next.seen)."
    seen: [String]
    "Inclusive range start, ms."
    from: Float
    "Inclusive range end, ms."
    to: Float
  }
  type orderTimelineRow {
    id: String
    time: Float
    botId: String
    botName: String
    "grid | dca | combo | terminal | hedgeDca | hedgeCombo | signal"
    botKind: String
    "LONG / SHORT for a hedge or signal leg."
    leg: String
    strategy: String
    parentBotId: String
    dealId: String
    symbol: String
    baseAsset: String
    quoteAsset: String
    side: String
    type: String
    typeOrder: String
    "A closing order (typeOrder dealTP): true = stop loss, false = take profit. Null when not a close, or unknown."
    sl: Boolean
    "The order closed only part of the deal, by a reduce-funds request."
    reduceFunds: Boolean
    status: String
    "Traded partly, then cancelled."
    partial: Boolean
    price: Float
    qty: Float
    value: Float
    fee: Float
    feeAsset: String
    # fee in the pair's quote: venue-reported, converted from a fee token at
    # the fill's minute, or the stored-rate estimate (feeEstimated true)
    feeQuote: Float
    feeEstimated: Boolean
    feeConverted: Boolean
    # MARKET orders only; positive = adverse
    slippageBps: Float
    slippageQuote: Float
    # recorded | reconstructed
    slippageSource: String
    exchange: String
    exchangeUUID: String
  }
  type orderTimelineCursor {
    before: Float
    seen: [String]
  }
  type getOrderTimelineData {
    rows: [orderTimelineRow]
    "Null when there is nothing older."
    next: orderTimelineCursor
  }
  type getOrderTimelineResponse implements BasicResponse {
    status: Status
    reason: String
    data: getOrderTimelineData
  }
  type getLatestOrdersResponse implements BasicResponse {
    status: Status
    reason: String
    data: getLatestOrdersResponseData
    total: Int
  }
  input mergeDealsInput {
    botId: String!
    dealIds: [String!]!
    "Merged deal takes the bot's take profit. Omitted: only an indicator or webhook close carries over."
    useTp: Boolean
    "Merged deal takes the bot's stop loss. Omitted: only an indicator or webhook close carries over."
    useSl: Boolean
    "Merged deal restarts the bot's DCA ladder from the merged average (percentage ladders sized in quote or base only)."
    useDca: Boolean
    "Levels of that ladder, capped at the bot's. Omitted: the bot's."
    dcaOrders: Int
  }
  input adoptDealsInput {
    botId: String!
    targetDealId: String!
    dealIds: [String!]!
  }
  type mergeDealsResponse implements BasicResponse {
    status: Status
    reason: String
    data: String
  }
`

export const GlobalVariablesSchema = /* GraphQL */ `
  enum GlobalVariableTypeEnum {
    text
    int
    float
  }
  type RelatedBot {
    id: String!
    name: String!
  }
  type GlobalVariables {
    id: ID!
    name: String!
    type: GlobalVariableTypeEnum!
    value: String!
    botAmount: Int!
  }
  type Query {
    getGlobalVariables(input: GetGlobalVariablesInput): GlobalVariablesResponse
    getGlobalVariableRelatedBots(
      input: getGlobalVariableRelatedBotsInput
    ): getGlobalVariableRelatedBotsResponse
    getGlobalVariablesByIds(
      input: GetGlobalVariablesByIdsInput
    ): GlobalVariablesResponse
  }
  type Mutation {
    deleteGlobalVariable(
      input: DeleteGlobalVariableInput!
    ): DeleteGlobalVariableResponse
    createGlobalVariable(
      input: CreateGlobalVariableInput!
    ): CreateGlobalVariableResponse
    updateGlobalVariable(
      input: UpdateGlobalVariableInput!
    ): UpdateGlobalVariableResponse
  }
  input getGlobalVariableRelatedBotsInput {
    id: String
  }
  type getGlobalVariableRelatedBotsResponseDataBots {
    _id: String
    name: String
    status: BotStatus
    paperContext: Boolean
  }
  type getGlobalVariableRelatedBotsResponseData {
    type: botTypeEnum
    total: Int
    bots: [getGlobalVariableRelatedBotsResponseDataBots]
  }
  type getGlobalVariableRelatedBotsResponse implements BasicResponse {
    status: Status
    reason: String
    data: [getGlobalVariableRelatedBotsResponseData]
  }
  type GlobalVariablesResponse implements BasicResponse {
    status: Status
    reason: String
    data: [GlobalVariables]
    total: Int
  }
  input GetGlobalVariablesInput {
    page: Int
    pageSize: Int
    sortModel: [GridSortItem]
    filterModel: GridFilterModel
  }
  input GetGlobalVariablesByIdsInput {
    ids: [String!]!
  }
  input DeleteGlobalVariableInput {
    id: ID!
  }
  type DeleteGlobalVariableResponse implements BasicResponse {
    status: Status
    reason: String
  }
  input CreateGlobalVariableInput {
    name: String!
    value: String!
    type: GlobalVariableTypeEnum!
  }
  input UpdateGlobalVariableInput {
    id: ID!
    name: String!
    value: String!
    type: GlobalVariableTypeEnum!
  }
  type UpdateGlobalVariableResponse implements BasicResponse {
    status: Status
    reason: String
  }
  type CreateGlobalVariableResponse implements BasicResponse {
    status: Status
    reason: String
    data: GlobalVariables
  }
`

/** Spec 404: coin lists and the blacklist. */
export const CoinListsSchema = /* GraphQL */ `
  enum CoinListRole {
    blacklist
  }
  enum CoinListSource {
    manual
    screener
    builtin
  }
  type CoinListCoin {
    asset: String!
    addedAt: String!
  }
  type CoinList {
    id: ID!
    name: String!
    role: CoinListRole
    source: CoinListSource
    quote: String
    coins: [CoinListCoin!]!
    updated: String
    "Spec 406: +1 on every committed change of coins or quote."
    version: Int
    "Spec 406: an edit staged until commitCoinLists (lists bots follow)."
    pending: CoinListPending
    "Spec 406: the bots that follow this list."
    followers: [CoinListFollower!]
  }
  type CoinListPending {
    coins: [String!]!
    quote: String
    at: String
  }
  type CoinListFollower {
    id: ID!
    name: String
    type: String
  }
  type CommitCoinListsResponse {
    status: Status
    reason: String
    data: [ID!]
  }
  type DiscardCoinListChangesResponse {
    status: Status
    reason: String
    data: Boolean
  }
  type BuiltInCoinList {
    key: String!
    name: String!
    description: String!
    coins: [String!]!
  }
  type CoinListsResponse implements BasicResponse {
    status: Status
    reason: String
    data: [CoinList!]
  }
  type BuiltInCoinListsResponse implements BasicResponse {
    status: Status
    reason: String
    data: [BuiltInCoinList!]
  }
  type CoinListResponse implements BasicResponse {
    status: Status
    reason: String
    data: CoinList
  }
  type DeleteCoinListResponse implements BasicResponse {
    status: Status
    reason: String
  }
  input CreateCoinListInput {
    name: String!
    coins: [String!]
    role: CoinListRole
    source: CoinListSource
    quote: String
  }
  input UpdateCoinListInput {
    id: ID!
    name: String
    coins: [String!]
    """
    Quote for "Add from list"; an empty string clears it (the bot decides).
    """
    quote: String
    role: CoinListRole
    """
    Set to true to make the list no longer the blacklist (role cannot be null in GraphQL enums).
    """
    clearRole: Boolean
  }
  input DeleteCoinListInput {
    id: ID!
  }
  type Query {
    getCoinLists: CoinListsResponse
    getBuiltInCoinLists: BuiltInCoinListsResponse
  }
  type Mutation {
    createCoinList(input: CreateCoinListInput!): CoinListResponse
    updateCoinList(input: UpdateCoinListInput!): CoinListResponse
    deleteCoinList(input: DeleteCoinListInput!): DeleteCoinListResponse
    "Spec 406: apply the pending edits of these lists and update their bots."
    commitCoinLists(ids: [ID!]!): CommitCoinListsResponse
    discardCoinListChanges(ids: [ID!]!): DiscardCoinListChangesResponse
  }
`

/** Spec 424: the user's dashboards, kept server-side. */
export const UserDashboardsSchema = /* GraphQL */ `
  type UserDashboard {
    key: String!
    "The dashboard store's JSON text; null after the inactive-account cleanup."
    value: String
    version: Int!
    updated: Date
    clearedAt: Date
  }
  type UserDashboardsResponse implements BasicResponse {
    status: Status
    reason: String
    data: [UserDashboard!]
  }
  type SaveUserDashboardResult {
    "False when the save was based on an older version: dashboard is the newer one."
    saved: Boolean!
    dashboard: UserDashboard!
  }
  type SaveUserDashboardResponse implements BasicResponse {
    status: Status
    reason: String
    data: SaveUserDashboardResult
  }
  input SaveUserDashboardInput {
    key: String!
    value: String!
    "The version this value was based on; 0 for the first save."
    baseVersion: Int!
  }
  type Query {
    getUserDashboards: UserDashboardsResponse
  }
  type Mutation {
    saveUserDashboard(input: SaveUserDashboardInput!): SaveUserDashboardResponse
  }
`

export default [
  BasicSchema,
  UserSchema,
  UserForm,
  UserResponse,
  DeploymentSecurity,
  BotSchema,
  GlobalVariablesSchema,
  CoinListsSchema,
  UserDashboardsSchema,
  AddExchangeInput,
]
