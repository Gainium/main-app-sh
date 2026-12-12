import { model } from 'mongoose'
import schema, { registerIndexes } from './schema'
import { collections } from './config'
import logger from '../utils/logger'

import {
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
  ComboDealsSchema,
  ComboBacktestingResult,
  ComboMinigridSchema,
  ComboProfitSchema,
  ComboTransactionSchema,
  FavoriteIndicatorsSchema,
  StoreFilesSchema,
  BacktestRequestSchema,
  BotProfitChartSchema,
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
import { SYNC_USER } from '../config'

const models = {
  bot: model<BotSchema>(`${collections.bot}`, schema.bot),
  globalVariables: model<GlobalVariablesSchema>(
    `${collections.globalVariables}`,
    schema.globalVariables,
  ),
  coinLists: model<CoinListSchema>(
    `${collections.coinLists}`,
    schema.coinLists,
  ),
  userDashboards: model<UserDashboardSchema>(
    `${collections.userDashboards}`,
    schema.userDashboards,
  ),
  user: model<UserSchema>(`${collections.user}`, schema.user),
  botEvent: model<BotEventSchema>(`${collections.botEvent}`, schema.botEvent),
  changeTrail: model<ChangeTrailSchema>(
    `${collections.changeTrail}`,
    schema.changeTrail,
  ),
  reconcileSweep: model<ReconcileSweepSchema>(
    `${collections.reconcileSweep}`,
    schema.reconcileSweep,
  ),
  overCloseGuard: model<OverCloseGuardSchema>(
    `${collections.overCloseGuard}`,
    schema.overCloseGuard,
  ),
  fundingLot: model<FundingLotSchema>(
    `${collections.fundingLot}`,
    schema.fundingLot,
  ),
  quantRulesEvent: model<QuantRulesEventSchema>(
    `${collections.quantRulesEvent}`,
    schema.quantRulesEvent,
  ),
  favoritePair: model<FavoritePairsSchema>(
    `${collections.favoritePairs}`,
    schema.favoritePairs,
  ),
  favoriteIndicators: model<FavoriteIndicatorsSchema>(
    `${collections.favoriteIndicators}`,
    schema.favoriteIndicators,
  ),
  order: model<OrderSchema>(`${collections.order}`, schema.order),
  transaction: model<TransactionSchema>(
    `${collections.transaction}`,
    schema.transaction,
  ),
  botMessage: model<BotMessageSchema>(
    `${collections.botMessage}`,
    schema.botMessage,
  ),
  rate: model<RateSchema>(`${collections.rate}`, schema.rate),
  pair: model<PairsSchema>(`${collections.pair}`, schema.pair),
  fee: model<FeesSchema>(`${collections.fee}`, schema.fee),
  balance: model<BalancesSchema>(`${collections.balance}`, schema.balance),
  snapshot: model<SnapshotSchema>(`${collections.snapshot}`, schema.snapshot),
  dcaBot: model<DCABotSchema>(`${collections.dcaBot}`, schema.dcaBot),
  dcaDeal: model<DCADealsSchema>(`${collections.dcaDeal}`, schema.dcaDeal),
  backtest: model<DCABacktestingResult>(
    `${collections.backtest}`,
    schema.backtest,
  ),
  gridBacktest: model<GRIDBacktestingResult>(
    `${collections.gridBacktest}`,
    schema.gridBacktest,
  ),
  userPeriod: model<UserPeriod>(`${collections.userPeriod}`, schema.userPeriod),
  paperPositions: model('paperFutures', schema.paperPositions, 'paperFutures'),
  paperOrder: model('paperPositions', schema.paperOrders, 'paperPositions'),
  paperUsers: model('paperUsers', schema.paperUser, 'paperUsers'),
  comboBot: model<ComboBotSchema>(`${collections.comboBot}`, schema.comboBot),
  comboDeal: model<ComboDealsSchema>(
    `${collections.comboDeals}`,
    schema.comdoDeal,
  ),
  comboBacktest: model<ComboBacktestingResult>(
    `${collections.comboBacktest}`,
    schema.comboBacktest,
  ),
  comboMinigrids: model<ComboMinigridSchema>(
    `${collections.comboMinigrid}`,
    schema.comboMinigrid,
  ),
  comboTransactions: model<ComboTransactionSchema>(
    `${collections.comboTransactions}`,
    schema.comboTransaction,
  ),
  comboProfit: model<ComboProfitSchema>(
    `${collections.comboProfit}`,
    schema.comdoProfit,
  ),
  paperHedge: model('paperHedge', schema.paperHedge, 'paperHedge'),
  paperLeverages: model(
    'paperLeverages',
    schema.paperLeverage,
    'paperLeverages',
  ),
  paperWallets: model('paperWallets', schema.paperWallets, 'paperWallets'),
  paperTrades: model('paperTrades', schema.paperTrades, 'paperTrades'),
  userFiles: model<StoreFilesSchema>(
    `${collections.storeFiles}`,
    schema.storeFiles,
  ),
  dcaBacktestRequest: model<BacktestRequestSchema>(
    `${collections.dcaBacktesRequest}`,
    schema.dcaBacktestRequest,
  ),
  comboBacktestRequest: model<BacktestRequestSchema>(
    `${collections.comboBacktestRequest}`,
    schema.dcaBacktestRequest,
  ),
  gridBacktestRequest: model<BacktestRequestSchema>(
    `${collections.gridBacktestRequest}`,
    schema.gridBacktestRequest,
  ),
  botProfitChart: model<BotProfitChartSchema>(
    `${collections.botProfitChart}`,
    schema.botProfitChart,
  ),
  userProfitByHour: model<UserProfitByHour>(
    `${collections.userProfitByHour}`,
    schema.userProfitByHour,
  ),
  fxRateDay: model<FxRateDaySchema>(
    `${collections.fxRateDay}`,
    schema.fxRateDay,
  ),
  migration: model<MigrationSchema>(
    `${collections.migration}`,
    schema.migration,
  ),
  hedgeComboBot: model<HedgeBotSchema>(
    `${collections.hedgeComboBot}`,
    schema.hedgeComboBotSchema,
  ),
  hedgeDcaBot: model<HedgeBotSchema>(
    `${collections.hedgeDCABot}`,
    schema.hedgeDcaBotSchema,
  ),
  brokerCodes: model<BrokerCodesSchema>(
    `${collections.brokerCodes}`,
    schema.brokerCodes,
  ),
  hedgeComboBacktest: model<HedgeComboBacktestingResult>(
    `${collections.hedgeComboBacktest}`,
    schema.hedgeComboBacktest,
  ),
  hedgeDcaBacktest: model<HedgeDCABacktestingResult>(
    `${collections.hedgeDcaBacktest}`,
    schema.hedgeDcaBacktest,
  ),
  snapshotsPerExchange: model<SnapshotPerExchangeSchema>(
    `${collections.snapshotsPerExchange}`,
    schema.snapshotsPerExchange,
  ),
  streamWatchdogConfig: model<StreamWatchdogConfigSchema>(
    `${collections.streamWatchdogConfig}`,
    schema.streamWatchdogConfig,
  ),
  signalLog: model<SignalLogSchema>(
    'signalLog',
    schema.signalLog,
    collections.signalLog,
  ),
}

export const syncIndexes = async (user = true) => {
  registerIndexes()
  await models.botEvent.syncIndexes()
  await models.changeTrail.syncIndexes()
  await models.reconcileSweep.syncIndexes()
  await models.overCloseGuard.syncIndexes()
  await models.fundingLot.syncIndexes()
  await models.quantRulesEvent.syncIndexes()
  // Fails while duplicate balance rows predate the unique identity index
  // (schema.ts). Logged rather than thrown so it cannot skip the sync of
  // every collection after it; main-app migration v53 removes the duplicates.
  await models.balance
    .syncIndexes()
    .catch((e) =>
      logger.error(
        `syncIndexes | balances: ${(e as Error)?.message ?? e} — duplicate rows block the unique identity index until they are removed`,
      ),
    )
  await models.backtest.syncIndexes()
  await models.gridBacktest.syncIndexes()
  await models.comboBacktest.syncIndexes()
  await models.botMessage.syncIndexes()
  await models.bot.syncIndexes()
  await models.comboBot.syncIndexes()
  await models.comboDeal.syncIndexes()
  await models.comboMinigrids.syncIndexes()
  await models.comboProfit.syncIndexes()
  await models.dcaBot.syncIndexes()
  await models.dcaDeal.syncIndexes()
  await models.favoriteIndicators.syncIndexes()
  await models.favoritePair.syncIndexes()
  await models.fee.syncIndexes()
  // MongoDB before 6.0 refuses `$in` in a partial filter, so the order
  // timeline's partial-cancel index cannot be built there (the timeline then
  // queries unhinted). Logged rather than thrown so it cannot skip the sync of
  // every collection after it.
  await models.order
    .syncIndexes()
    .catch((e) =>
      logger.error(
        `syncIndexes | orders: ${(e as Error)?.message ?? e} — an index on orders could not be built; the queries it serves run unindexed`,
      ),
    )
  await models.pair.syncIndexes()
  await models.snapshot.syncIndexes()
  await models.transaction.syncIndexes()
  if (user && SYNC_USER === 'true') {
    // Create-only, never a full sync: an edition built on core may register
    // its own, wider model on `users`, and a full sync from this schema would
    // drop every index that model declares and this one does not, unique ones
    // included. A failed build (duplicate values under a unique index) is
    // logged rather than thrown so it cannot skip the collections after it.
    await models.user
      .createIndexes()
      .catch((e) =>
        logger.error(
          `syncIndexes | users: ${(e as Error)?.message ?? e} — an index on users could not be created; uniqueness on its field is NOT enforced until it is`,
        ),
      )
  }
  await models.userFiles.syncIndexes()
  await models.dcaBacktestRequest.syncIndexes()
  await models.comboBacktestRequest.syncIndexes()
  await models.gridBacktestRequest.syncIndexes()
  await models.botProfitChart.syncIndexes()
  await models.userProfitByHour.syncIndexes()
  await models.fxRateDay.syncIndexes()
  await models.hedgeComboBot.syncIndexes()
  await models.hedgeDcaBot.syncIndexes()
  await models.signalLog.syncIndexes()
  await models.brokerCodes.syncIndexes()
}

export default models
