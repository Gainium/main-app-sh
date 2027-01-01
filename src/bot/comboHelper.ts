import Big from 'big.js'
import { estimatedFeeRate } from './placedOrderType'
import { withExchangeCaller } from '../exchange/requestContext'
import type {
  ComboBotSchema,
  ComboDealsSchema,
  ComboDealsSettings,
  CleanComboMinigridSchema,
  ClearComboTransactionSchema,
  ExcludeDoc,
  Grid,
  Order,
  CleanComboDealsSchema,
  PriceMessage,
  GridBreakpoint,
  PositionInBot,
  Symbols,
  Sizes,
  DynamicArPrices,
  BotParentProcessStatsEventDtoDcaCombo,
  DealStopLossCombo,
  CompareBalancesResponse,
  AddFundsSettings,
} from '../../types'
import type { InitialGrid } from './helper'
import {
  comboTpReach,
  isPastLimit,
  TP_HOLD_MAX_CANCELS,
  tpHoldLimits,
  tpHoldOnFor,
  type TpHoldLimits,
} from './combo/tpHold'
import type { FullDeal } from './dcaHelper'
import { resolveNewDealTrigger } from './newDealApproval'
import type { NewDealTrigger } from './newDealApproval'
import {
  applySignalDealOverrides,
  type SignalDealOverrides,
} from './signalDealOverrides'
import { nextLadderLevel } from './dca/ladderLevels'
import { executedFillQty } from './dca/executedFill'
import { partialTpSold } from './dca/rebuildCancel'
import { shouldDiscardUnbuiltBaseEntry } from './dca/unbuiltBaseEntry'
import {
  pickRestoreBaseEntry,
  shouldSettlePartialBaseEntry,
} from './dca/partialBaseEntry'
import {
  minigridDb,
  comboTransactionsDb,
  comboDealsDb,
  comboBotDb,
} from '../db/dbInit'
import {
  BotStatusEnum,
  MessageTypeEnum,
  ExchangeEnum,
  ComboTpBase,
  StartConditionEnum,
  OrderSizeTypeEnum,
  BotFlags,
  PositionSide,
  DCADealStatusEnum,
  CloseDCATypeEnum,
  ComboMinigridStatusEnum,
  OrderSideEnum,
  BotType,
  setToRedisDelay,
  StatusEnum,
  TypeOrderEnum,
  OrderTypeEnum,
  FuturesStrategyEnum,
  BalancesAction,
  IndicatorStartConditionEnum,
  BotStartTypeEnum,
  DCADealFlags,
  ActionsEnum,
  DCACloseTriggerEnum,
  CloseConditionEnum,
} from '../../types'
import { stepComboPnlTrail } from './dca/trailing'
import { observedFeeOnSide, observedFeeSplit } from './orderFee'
import { HEDGE_FUNDING_ACTIONS, comboFeeOrderQty } from './baseFunding'
import { observedFeeLegs, accrueFeeLedger } from './feeLedger'
import { IdMute, IdMutex } from '../utils/mutex'
import { TrackInFlight } from './inFlightWork'
import utils from '../utils'
const { sleep } = utils
import { RunWithDelay } from '../utils/delay'
import createDCABotHelper, { dealSetFixedPrice } from './dcaHelper'
import { isDefinitiveOrderNotFound } from './main'
import {
  marketEntryNeedsRecheck,
  marketEntryRecheckDelayMs,
  marketEntryRecheckMaxAttempts,
} from './marketEntryFill'
import {
  comboPercentAtPrice,
  comboPnlAtPrice,
  comboPriceForTarget,
  comboSolveParts,
} from './combo/tpSolve'
import type { ComboTpSolveInput } from './combo/tpSolve'
import { levelOf, reanchorLevelAfterFill } from './combo/reanchorAfterFill'
import { wasRestingWhenCanceled } from './combo/gridCancelRested'
import { hasCollapsedLevels, maxDistinctLevels } from './combo/subTickLadder'
import { planRestingExitTrim } from './combo/restingExitTrim'
import { minigridHoldings } from './combo/minigridHolding'
import type { HoldingOrder } from './combo/minigridHolding'
import {
  exitsOverHoldingsMessage,
  planExitsWithinHoldings,
} from './combo/exitHoldingsCap'
import { planReduceOnlyCap, ReduceOnlyCap } from './combo/reduceOnlyCap'
import {
  baseGridBelowMinimumBudget,
  gridExitsOverHoldings,
  gridLevelBelowExchangeMin,
  notEnoughBalanceNewDeal,
  standingConditionKey,
} from './conditionLatch'
import { gridBudgetVerdict, gridBudgetRefusalMessage } from './gridBudgetGuard'
import { capLadderPlacements } from './ladderPlacementCap'
import { isOutOfLevelBudget, levelBudgetFactor } from './combo/ladderLevelBudget'
import { belowMinimumOutcome } from './minOrderFloor'
import type { MinOrderFloor, MinOrderViolation } from './minOrderFloor'
import { v4 } from 'uuid'
import { bookReduceFundsFill } from './dca/reduceFundsFill'
import { splitPendingFunds } from './dca/pendingFundsResend'
import {
  comboFundsRestartFilter,
  comboFundsSnapshotStale,
  settledPendingFundsOrders,
} from './combo/comboFundsRestart'
import {
  comboFillScale,
  comboFundsMinimumRefusalMessage,
  comboFundsMinimumVerdict,
  comboFundsScale,
  comboContractSize,
  comboPositionBase,
  heldOffsetTotals,
  minigridMissingScale,
  splitScaledOffsets,
  fitExitLines,
  capExitLines,
  capRefillExitLines,
} from './combo/comboDealFunds'
import type { ComboFundsDirection } from './combo/comboDealFunds'
import {
  GRID_SHORTFALL_HOLD_MS,
  dealPositionFingerprint,
  gridLevelKey,
  isVenueShortfall,
  closingLevelsOverCapacity,
  restingClosingQty,
  venueShortfallMessage,
  type GridShortfallHold,
} from './combo/gridShortfallHold'
import { unsettledClosingRows } from './combo/closeSettle'
import { orderPassedLevels } from './combo/passedLevelOrder'
import { isMarketBeyondMinigridRange } from './priceBandReprice'
import { gridFeeNettedIntoProfit } from './combo/gridFeeNetted'
import type { NettedFeeRow } from './combo/gridFeeNetted'
import {
  dealFreeFunds,
  fitLevelsToVenueMinimum,
  venueMinimumQty,
  venueMinimumRefusalMessage,
} from './combo/gridVenueMinimum'
import { pricesOnTheBook, settleExitLines } from './combo/settleExitLines'
import { RetryBackoff } from './retryBackoff'
import {
  balanceForSymbol,
  balancesForSymbol,
  walletNote,
} from './walletBalance'

/**
 * The Combo engine's per-deal locks (`${botId}update${dealId}` and the rest).
 * Exported so a subclass that overrides a locked method takes the SAME lock:
 * an override does not inherit its parent's decorator, and a second
 * `IdMutex` with the same key would not exclude the methods locked here.
 */
export const comboMutex = new IdMutex()
const mutex = comboMutex

/**
 * Spec `266` §1.1.2: one shortfall warning per deal per episode. Only `record`
 * (whose `attempt` says whether the user was told already) and `clear` (a
 * reading without a shortfall ends the episode) are used. A day of memory,
 * because the readings come at most every `GRID_SHORTFALL_HOLD_MS`.
 */
const gridShortfallNotice = new RetryBackoff({
  namespace: 'gsn',
  minMs: GRID_SHORTFALL_HOLD_MS,
  maxMs: GRID_SHORTFALL_HOLD_MS,
  memoryMs: 24 * 60 * 60 * 1000,
})
const mutexConcurrently = new IdMutex(300)
/**
 * Spec 440: how long after a below-step refusal the minigrid's ladder is
 * rebuilt. A venue put-back sends a whole ladder within a few seconds, and the
 * rebuild must see all of it refused first.
 */
export const PRECISION_REBUILD_DELAY_MS = 15_000
/** Spec 440: rebuild checks per minigrid while some of its orders rest. */
export const PRECISION_REBUILD_MAX_CHECKS = 4

export type FullMinigrid = {
  schema: CleanComboMinigridSchema
  initialGrids: InitialGrid[]
  currentOrders: Grid[]
}

export type LastMinigridOrdes = {
  time: number
  side: OrderSideEnum.buy | OrderSideEnum.sell
  price: number
}

type MainBot<
  Schema extends ComboBotSchema = ComboBotSchema,
  Deal extends ComboDealsSchema = ComboDealsSchema,
> = InstanceType<ReturnType<typeof createDCABotHelper<Schema, Deal>>>

function createComboBotHelper<
  Schema extends ComboBotSchema = ComboBotSchema,
  Deal extends ComboDealsSchema = ComboDealsSchema,
  TBaseClass extends new (...args: any[]) => MainBot = new (
    ...args: any[]
  ) => MainBot,
>(BaseClass?: TBaseClass) {
  const ActualBaseClass = (BaseClass ||
    createDCABotHelper<Schema, Deal>()) as TBaseClass extends new (
    ...args: any[]
  ) => infer T
    ? new (
        id: string,
        exchange: ExchangeEnum,
        log?: boolean,
        serviceRestart?: boolean,
        ignoreStats?: boolean,
      ) => T
    : new (
        id: string,
        exchange: ExchangeEnum,
        log?: boolean,
        serviceRestart?: boolean,
        ignoreStats?: boolean,
      ) => InstanceType<ReturnType<typeof createDCABotHelper<Schema, Deal>>>

  class ComboBot extends ActualBaseClass {
    private minigridDb = minigridDb
    private minigrids: Map<string, FullMinigrid> = new Map()
    transactionsDb = comboTransactionsDb
    private lastMinigridOrder: Map<string, LastMinigridOrdes> = new Map()
    /**
     * Main-app spec 048 §3.2: grid fills `updateMinigrid` has taken up, by
     * client order id → when. A FILLED grid order of the deal that is not here
     * is a fill still queued behind the one being processed.
     */
    private comboGridFillsTaken: Map<string, number> = new Map()
    /**
     * Main-app spec 632: base held per minigrid by its own fills, and how many
     * fills it had booked then. It stops counting at the next one.
     */
    private comboGridHoldings?: Map<string, { held: number; fills: number }>
    /** Spec 336: passed levels waiting for a nearer one, by minigrid. */
    private gridHeldBehind: Map<string, Set<string>> = new Map()
    /**
     * Spec 389: entry levels held because the market is more than one grid
     * step past their minigrid's range, by minigrid. A price tick back within
     * the step sends them again ({@link resumeOutOfRangeEntries}).
     */
    private gridHeldOutOfRange: Map<string, Set<string>> = new Map()
    /** Spec 578: closing levels held past the take profit, by minigrid. */
    private gridHeldPastTp: Map<string, Set<string>> = new Map()
    /**
     * Spot sell levels not sent because, at the venue's smallest order, the
     * deal does not hold enough for them ({@link fitExitsToHoldings}), by
     * minigrid.
     */
    private gridHeldOverHoldings: Map<string, Set<string>> = new Map()
    /**
     * Spec 464: the resting order behind each sell {@link fitExitsToHoldings}
     * takes off the book, by its cancel line, so the cancel's outcome is logged.
     */
    private pulledExits?: WeakMap<Grid, string>
    /** Spec 464: refusal reasons of the pulled sells being cancelled now. */
    private pulledExitRefusals?: Map<string, string>
    /** Spec 578: pending hold checks by deal, and deals with a fill since. */
    private tpHoldTimers: Map<string, NodeJS.Timeout> = new Map()
    private tpHoldFilled: Set<string> = new Set()
    protected tpHoldSyncDelayMs = 1000
    private usedOrderId: Map<string, Set<string>> = new Map()
    /** Spec `120`: `closeDealById` calls in progress, per deal. */
    private closesRunning: Map<string, number> = new Map()
    /** Spec `120`: deals a close was requested for that are still open. */
    private closeRequested: Set<string> = new Set()
    /** Spec `175`: deals whose venue position is being asked about right now. */
    private flatProbeRunning: Set<string> = new Set()
    /**
     * Spec `371`: symbols refused for balance while the start-time new-deal
     * pass runs. Set only by that pass.
     */
    startPassBalanceRefused?: Set<string>
    /**
     * Spec `266`: closing grid levels held back per deal, because the venue
     * holds less than the deal records and refuses them. In memory only: a
     * reload sends them once more and a refusal re-holds them.
     */
    gridShortfallHolds: Map<string, GridShortfallHold> = new Map()
    /** Spec `266`: levels refused while that deal's probe is running. */
    private gridShortfallRefused: Map<string, Set<string>> = new Map()
    /**
     * Spec `235`: pending re-checks of a MARKET base entry whose placement
     * answer was not FILLED, one per deal. Cleared by `clearClassProperties`.
     */
    private marketEntryRecheckTimers: Map<string, NodeJS.Timeout> = new Map()
    private feeOrderReasons: Map<string, string[]> = new Map()
    private lastFilledOrderMap: Map<string, Order> = new Map()
    /**
     * Add / reduce funds orders sent and not booked yet, per deal: the funds
     * id and the deal's position base when the order was sent. Main-app spec
     * 047. Cleared only once the booking has finished, book rebuild included.
     */
    private comboFundsSent: Map<
      string,
      {
        id: string
        positionBase: number
        direction: ComboFundsDirection
        clientOrderId?: string
      }
    > = new Map()
    /**
     * Funds bookings queued or running, per deal. Until one has rebuilt the
     * deal's book and balances, a new request would be sized on the position
     * before the fill.
     */
    private comboFundsBooking: Map<string, number> = new Map()
    /** Funds ids whose order the venue has already reported done. */
    private comboFundsSettled: Set<string> = new Set()

    constructor(
      id: string,
      exchange: ExchangeEnum,
      log = true,
      serviceRestart = false,
      ignoreStats = false,
    ) {
      super(id, exchange, log, serviceRestart, ignoreStats)
      this.dealsDb = comboDealsDb
      this.db = comboBotDb
      this.botType = BotType.combo
      this.combo = true
      this.triggerStopLossCombo = this.triggerStopLossCombo.bind(this)
    }
    setMingridByDeal(dealId: string, id: string) {
      if (!id) {
        return
      }
      this.minigridDealMap.set(
        dealId,
        (this.minigridDealMap.get(dealId) ?? new Set()).add(id),
      )
    }
    removeMingridByDeal(dealId: string, id: string) {
      const get = this.minigridDealMap.get(dealId)
      if (get) {
        get.delete(id)
      }
    }
    @RunWithDelay(
      (botId: string) => `${botId}saveMinigridToRedis`,
      (_botId: string, restart: boolean) => setToRedisDelay * (restart ? 5 : 2),
    )
    saveMinigridToRedis(_botId: string, _restart: boolean) {
      this.setToRedis('minigrids', this.allMinigrids)
    }
    setMinigrid(minigrid: FullMinigrid, save = true) {
      this.minigrids.set(minigrid.schema._id, minigrid)
      this.setMingridByDeal(minigrid.schema.dealId, minigrid.schema._id)
      if (save) {
        this.saveMinigridToRedis(
          this.botId,
          this.serviceRestart && !this.secondRestart,
        )
      }
    }
    getMinigrid(key?: string) {
      if (!key) {
        return
      }
      return this.minigrids.get(key)
    }
    deleteMinigrid(id: string, save = true) {
      const get = this.minigrids.get(id)
      this.minigrids.delete(id)
      if (get) {
        this.removeMingridByDeal(get.schema.dealId, id)
      }
      if (save) {
        this.saveMinigridToRedis(
          this.botId,
          this.serviceRestart && !this.secondRestart,
        )
      }
    }
    getMinigridByDealId({ dealId }: { dealId?: string | string[] }) {
      const ids: Set<string> = new Set()
      if (dealId) {
        for (const s of [dealId].flat()) {
          const getByDeal = this.minigridDealMap.get(s)
          if (getByDeal) {
            for (const id of getByDeal) {
              ids.add(id)
            }
          }
        }
      }
      const result: FullMinigrid[] = []
      for (const id of ids) {
        const order = this.minigrids.get(id)
        if (order) {
          result.push(order)
        }
      }
      return result
    }
    get allMinigrids() {
      return [...this.minigrids.values()]
    }
    updateUsedOrderId() {
      this.setToRedis(
        'usedOrderId',
        [...this.usedOrderId.entries()].map(([k, s]) => [k, [...s.values()]]),
      )
    }

    @IdMute(
      mutex,
      (fullDeal: FullMinigrid) =>
        `${fullDeal.schema._id}@${fullDeal.schema.botId}saveMinigrid`,
    )
    private async saveMinigrid(
      fullMinigrid: FullMinigrid,
      minigrid: Partial<any>,
    ) {
      const minigridId = fullMinigrid.schema._id
      const get = this.getMinigrid(minigridId)
      let fullResult: FullMinigrid = fullMinigrid
      if (get) {
        const result: FullMinigrid = {
          ...fullMinigrid,
          schema: {
            ...get.schema,
            ...minigrid,
          },
        }
        fullResult = result
        this.setMinigrid(fullResult)
      }
      if (minigrid && Object.keys(minigrid).length && this.shouldProceed()) {
        this.minigridDb
          .updateData({ _id: minigridId }, { $set: { ...minigrid } as any })
          .then((res) => {
            if (res.status === StatusEnum.notok) {
              this.handleErrors(
                `Error saving minigrid: ${minigridId}. Reason: ${res.reason}`,
                '',
                '',
                false,
                false,
                false,
              )
            }
          })
        this.emit('bot minigrid update', {
          ...fullMinigrid.schema,
          botName: this.data?.settings.name ?? '',
        })
      }
    }
    get feeOrder() {
      return this.futures
        ? undefined
        : typeof this.data?.settings.feeOrder !== 'undefined' &&
            this.data?.settings.feeOrder
          ? false
          : undefined
    }
    private async createMinigrid(
      deal: ExcludeDoc<ComboDealsSchema>,
      order: Order,
      lockClose: boolean,
      _initialPrice?: number,
    ) {
      if (!this.shouldProceed()) {
        this.handleLog(this.notProceedMessage('create minigrid'))
        return
      }
      const _id = this.startMethod('createMinigrid')
      // One live minigrid per filled rung. A fill processed again after a
      // restart (its first processing created the minigrid, and the restart
      // loaded it) gets the existing ladder back, never a second minigrid.
      const existing = this.liveMinigridForOrder(deal._id, order.clientOrderId)
      if (existing) {
        // Only the lines with no resting order are handed back to be placed.
        const rests = this.getOrdersByStatusAndDealId({
          status: ['NEW', 'PARTIALLY_FILLED'],
          dealId: `${deal._id}`,
        }).filter((o) => `${o.minigridId}` === `${existing.schema._id}`)
        const missing = existing.currentOrders.filter(
          (g) =>
            !rests.some(
              (o) =>
                +o.price === g.price &&
                (o.side === 'BUY') === (g.side === OrderSideEnum.buy),
            ),
        )
        this.handleLog(
          `Minigrid ${existing.schema._id} already open for ${order.clientOrderId}, not creating another (${missing.length} of its lines to place)`,
        )
        this.endMethod(_id)
        return missing
      }
      this.handleLog(`Create minigrid for ${order.clientOrderId}`)
      const findDeal = this.getDeal(deal._id)
      const settings = (await this.getAggregatedSettings(
        findDeal?.deal,
      )) as ComboBotSchema['settings']
      const baseOrder = order.typeOrder === TypeOrderEnum.dealStart
      const price = deal.initialPrice
      const stepScale = parseFloat(settings.stepScale)
      const stepVal = baseOrder
        ? 1
        : order.dcaLevel
          ? stepScale ** (order.dcaLevel - 2)
          : 1
      const gridStep =
        (baseOrder
          ? price * (+(settings.baseStep ?? settings.step) / 100)
          : price * (+settings.step / 100)) * stepVal
      /**
       * Main-app spec 218. A base minigrid is laid around the price the base
       * order FILLED at (`price`), whatever type the fill came back labelled
       * with. `origPrice` is only the request: Hyperliquid's market order is
       * a padded limit, and when it rests for a moment the placement answer
       * books it as a LIMIT at the un-padded request price, a price the deal
       * never traded at. A DCA-order minigrid keeps its level price.
       */
      const basePrice = +order.price
      const startPrice = baseOrder
        ? Number.isFinite(basePrice) && basePrice > 0
          ? basePrice
          : +order.origPrice
        : +order.origPrice
      const initialPrice = _initialPrice ?? startPrice
      const lowPrice = this.isLong ? startPrice : startPrice - gridStep
      const topPrice = this.isLong ? startPrice + gridStep : startPrice
      const pair = deal.symbol.symbol
      const ed = await this.getExchangeInfo(pair)
      let levels = Math.floor(
        +(baseOrder
          ? (settings.baseGridLevels ?? settings.gridLevel)
          : settings.gridLevel),
      )
      if (!Number.isFinite(levels) || levels < 1) {
        this.handleErrors(
          `Cannot create minigrid: number of grid levels is not set for this bot. Please set grid levels in the bot settings and try again.`,
          'createMinigrid()',
          'create minigrid',
        )
        this.endMethod(_id)
        return
      }
      const fee = estimatedFeeRate(order, await this.getUserFee(pair))
      const sellDisplacement = fee * 2
      const profitCurrency = settings.futures
        ? 'quote'
        : settings.profitCurrency
      const orderFixedIn = settings.futures
        ? settings.coinm
          ? ('quote' as const)
          : ('base' as const)
        : settings.profitCurrency === 'quote'
          ? ('base' as const)
          : ('quote' as const)
      const buildLevels = async (n: number): Promise<InitialGrid[]> =>
        (await this.generateBasicGrids({
          pair,
          topPrice,
          lowPrice,
          sellDisplacement,
          gridType: 'arithmetic',
          levels: n,
        })) ?? []
      let initialGrids = await buildLevels(levels)
      /**
       * Spec 176. A range narrower than `levels` price ticks rounds several
       * levels onto one price, and the twin of a filled level then trades
       * again at the fill price with nothing on the other side. Take the most
       * levels whose prices stay apart; a ladder already apart is untouched.
       */
      if (levels > 1 && hasCollapsedLevels(initialGrids) && ed) {
        const requested = levels
        while (levels > 1 && hasCollapsedLevels(initialGrids)) {
          levels = Math.min(
            levels - 1,
            maxDistinctLevels(lowPrice, topPrice, ed.priceAssetPrecision),
          )
          initialGrids = await buildLevels(levels)
        }
        this.handleLog(
          `Minigrid for ${order.clientOrderId}: grid levels reduced from ${requested} to ${levels}, the range ${lowPrice}-${topPrice} is narrower than ${requested} price ticks`,
        )
      }
      const precision = await this.baseAssetPrecision(pair)
      let budget =
        order.minigridBudget ??
        (this.futures
          ? this.coinm
            ? +order.executedQty
            : this.math.round(+order.executedQty * startPrice, precision, true)
          : (this.math.round(+order.executedQty / levels, precision, true) -
              (ed?.baseAsset.step ?? 0) * levels) *
            startPrice *
            levels *
            (1 - fee))
      const feeFactor = 1 + fee
      const executed =
        (this.coinm ? +order.executedQty : +order.executedQty * +order.price) *
        (settings.futures ? 1 : !this.isLong ? 2 - feeFactor : 1)
      if (executed < budget && !this.futures) {
        budget = executed
      }
      /**
       * Main-app spec 048 §3.3. A new minigrid starts at a level's BUY price —
       * the bottom one of a long, the top one of a short — and the ladder is
       * anchored there. Anchored on the fill's own side, a short's SELL fill
       * was matched against the levels' displaced sell prices: where a lower
       * level's sell rounded onto the start price, the ladder anchored there
       * and the levels above it opened as more entry sells instead of
       * buy-backs, leaving most of the level it sold without an exit.
       */
      const openSide = OrderSideEnum.buy
      let grids = (
        (await this.generateGridsOnPrice(
          {
            pair,
            initialGrids,
            lowPrice,
            topPrice,
            levels,
            updatedBudget: true,
            _budget: budget,
            _lastPrice: initialPrice,
            _initialPriceStart: initialPrice,
            _side: openSide,
            all: true,
            profitCurrency,
            orderFixedIn,
          },
          !this.isLong,
          this.data?.settings.newBalance,
          this.feeOrder,
          findDeal?.deal.tags?.includes('newSell'),
        )) ?? []
      ).map((g) => ({
        ...g,
        newClientOrderId: this.getOrderId(`CMB-GR`),
        dealId: deal._id,
        type: TypeOrderEnum.dealGrid,
      }))
      // Spec 048: a new minigrid's exits never rest more than its level filled.
      await this.capMinigridExitsAfterFill({
        dealId: deal._id,
        symbol: pair,
        grids,
        prev: [],
        order,
      })
      const buys = grids.filter((g) => g.side === OrderSideEnum.buy)
      const sells = grids.filter((g) => g.side === OrderSideEnum.sell)
      const base = sells.reduce((acc, o) => acc + o.qty, 0)
      const quote = buys.reduce((acc, o) => acc + o.qty * o.price, 0)
      const asset = {
        base,
        quote,
      }
      const time = order.updateTime
      const minigridSchema: Omit<CleanComboMinigridSchema, '_id'> = {
        botId: this.botId,
        userId: this.userId,
        dealId: deal._id,
        dcaOrderId: order.clientOrderId,
        grids: { buy: buys.length, sell: sells.length },
        status: ComboMinigridStatusEnum.active,
        initialBalances: asset,
        currentBalances: asset,
        initialPrice: initialPrice,
        realInitialPrice: +order.price,
        lastPrice: initialPrice,
        // The anchor's side, so a restart regenerates the same ladder.
        lastSide: openSide,
        profit: {
          total: 0,
          totalUsd: 0,
          pureBase: 0,
          pureQuote: 0,
        },
        feePaid: {
          base: 0,
          quote: 0,
        },
        avgPrice: initialPrice,
        createTime: time,
        updateTime: time,
        assets: { used: asset, required: asset },
        paperContext: !!this.data?.paperContext,
        exchange: this.data?.exchange ?? '',
        exchangeUUID: this.data?.exchangeUUID ?? '',
        symbol: deal.symbol,
        settings: {
          topPrice,
          lowPrice,
          levels,
          budget,
          sellDisplacement,
          profitCurrency,
          orderFixedIn,
        },
        transactions: {
          buy: 0,
          sell: 0,
        },
        lockClose,
        // Opened from a level already sized for every funds change so far.
        appliedFundsScale: (findDeal?.deal.fundsScale ?? []).map((f) => f.id),
      }
      const saved = await this.minigridDb.createData(minigridSchema)
      if (saved.status === StatusEnum.notok) {
        this.handleErrors(
          `Cannot create minigrid: ${saved.reason}`,
          'createDeal()',
          'create deal',
        )
        this.endMethod(_id)
        return
      }
      this.handleLog(
        `Create minigrid ${saved.data._id} for ${order.clientOrderId}`,
      )
      const minigridId = `${saved.data._id}`
      grids = grids.map((g) => ({ ...g, minigridId }))
      const minigrid: FullMinigrid = {
        initialGrids,
        currentOrders: grids,
        schema: { ...minigridSchema, _id: minigridId },
      }
      this.setMinigrid(minigrid)
      // Written now, not on the delayed snapshot timer: a restart in that
      // window loaded the snapshot without this minigrid and the rung's fill
      // opened a second one (§2.3.9).
      await this.setToRedis('minigrids', this.allMinigrids)
      this.endMethod(_id)
      return grids
    }

    /** The open (not closed) minigrid of a deal opened by `dcaOrderId`. */
    private liveMinigridForOrder(dealId: string, dcaOrderId: string) {
      return this.getMinigridByDealId({ dealId: `${dealId}` }).find(
        (m) =>
          m.schema.dcaOrderId === dcaOrderId &&
          m.schema.status !== ComboMinigridStatusEnum.closed,
      )
    }
    /**
     * Make a ladder rebuilt by {@link prepareMinigrids} the minigrid's own:
     * the counts the prune left at 0/0 are rewritten off the rebuilt ladder,
     * as the fill and prune paths do, and the minigrid is stored. Spec 179
     * §4.4 (restart) and spec 440 (venue precision change).
     */
    private async adoptRebuiltLadder(rebuilt: FullMinigrid) {
      const currentBalances = this.calculateMinigridBalances(
        rebuilt.currentOrders,
      )
      rebuilt.schema.currentBalances = currentBalances
      rebuilt.schema.assets = {
        used: currentBalances,
        required: currentBalances,
      }
      rebuilt.schema.grids = {
        buy: rebuilt.currentOrders.filter((g) => g.side === OrderSideEnum.buy)
          .length,
        sell: rebuilt.currentOrders.filter((g) => g.side === OrderSideEnum.sell)
          .length,
      }
      this.setMinigrid(rebuilt, false)
      await this.saveMinigrid(rebuilt, {
        currentBalances: rebuilt.schema.currentBalances,
        assets: rebuilt.schema.assets,
        grids: rebuilt.schema.grids,
      })
    }

    /** Spec 440: minigrids waiting for their precision rebuild, by id. */
    private precisionRebuildTimers = new Map<string, NodeJS.Timeout>()
    /** Spec 440: rebuild checks already spent per minigrid (bounded). */
    private precisionRebuildChecks = new Map<string, number>()
    /** Spec 440: minigrids whose every level is below one venue step. */
    private precisionRebuildReported = new Set<string>()

    /**
     * Spec 440 §4.2. A grid level of this bot could not be placed because the
     * venue's quantity step is now coarser than the level (Bitget moved a
     * stock token to whole units, and the put-back of the venue's daily
     * cancel-all re-sent every level at its old size). Before this, the level
     * was written off and its minigrid kept a ladder nothing could place, so
     * the deal sat with no grid order on the book until a worker restart
     * rebuilt the ladder (spec 179 §4.4). Do that rebuild here, once the
     * refusal burst of the put-back has ended.
     */
    protected override onQtyBelowVenueStep(order: Order): void {
      if (order.typeOrder !== TypeOrderEnum.dealGrid || !order.minigridId) {
        return
      }
      this.schedulePrecisionRebuild(`${order.minigridId}`)
    }

    private schedulePrecisionRebuild(minigridId: string) {
      if (this.precisionRebuildTimers.has(minigridId)) {
        return
      }
      this.precisionRebuildTimers.set(
        minigridId,
        setTimeout(() => {
          this.precisionRebuildTimers.delete(minigridId)
          this.rebuildLadderAtVenueStep(minigridId).catch((e) =>
            this.handleWarn(
              `Minigrid ${minigridId}: rebuild at the venue quantity step failed: ${e}`,
            ),
          )
        }, PRECISION_REBUILD_DELAY_MS),
      )
    }

    /**
     * Spec 440 §4.2/§4.3. Rebuild a minigrid's ladder at the venue's current
     * quantity step and place it. Only a minigrid with NOTHING on the book is
     * rebuilt — the state a restart rebuilds (spec 179) — so no resting order
     * is ever cancelled or duplicated by this path. While some of its orders
     * still rest, the check is repeated a bounded number of times.
     *
     * @returns what happened, for tests and the log
     */
    async rebuildLadderAtVenueStep(
      minigridId: string,
    ): Promise<'rebuilt' | 'nothing-placeable' | 'resting' | 'skipped'> {
      const m = this.getMinigrid(minigridId)
      if (
        !m ||
        ![
          ComboMinigridStatusEnum.active,
          ComboMinigridStatusEnum.range,
        ].includes(m.schema.status)
      ) {
        return 'skipped'
      }
      const dealId = `${m.schema.dealId}`
      const deal = this.getDeal(dealId)
      if (
        !deal ||
        deal.deal.status !== DCADealStatusEnum.open ||
        deal.closeBySl ||
        deal.closeByTp ||
        this.isDealClosing(dealId)
      ) {
        return 'skipped'
      }
      const resting = this.getOrdersByStatusAndDealId({
        dealId,
        status: ['NEW', 'PARTIALLY_FILLED'],
      }).filter(
        (o) =>
          o.typeOrder === TypeOrderEnum.dealGrid &&
          `${o.minigridId}` === minigridId,
      )
      if (resting.length) {
        const checks = (this.precisionRebuildChecks.get(minigridId) ?? 0) + 1
        this.precisionRebuildChecks.set(minigridId, checks)
        if (checks < PRECISION_REBUILD_MAX_CHECKS) {
          this.schedulePrecisionRebuild(minigridId)
        }
        return 'resting'
      }
      this.precisionRebuildChecks.delete(minigridId)
      const [rebuilt] = await this.prepareMinigrids([m.schema])
      const ladder = (rebuilt?.currentOrders ?? []).filter((g) => +g.qty > 0)
      if (!rebuilt || !ladder.length) {
        // §4.3: every level is below one step. Nothing can be placed, and
        // retrying cannot change that; say so once for this minigrid.
        if (!this.precisionRebuildReported.has(minigridId)) {
          this.precisionRebuildReported.add(minigridId)
          const pair = m.schema.symbol.symbol
          const message = `${pair}: the exchange now accepts larger order sizes for this pair, and every grid level of deal ${dealId} is smaller than that, so its grid orders cannot be placed. The deal's take-profit and stop-loss still apply; change the deal's settings or close it to trade its holding.`
          this.handleWarn(message)
          await this.postUserNotice(message, pair)
        }
        return 'nothing-placeable'
      }
      rebuilt.currentOrders = ladder
      this.handleLog(
        `Minigrid ${minigridId} had no order on the book after a venue quantity step change, rebuilt ${ladder.length} levels at ${m.schema.lastPrice}`,
      )
      await this.adoptRebuiltLadder(rebuilt)
      // `prepareMinigrids` gave every level a fresh client order id.
      this.pendingOrdersList.set(
        minigridId,
        (this.pendingOrdersList.get(minigridId) ?? []).concat(ladder),
      )
      await this.placeOrders(this.botId, m.schema.symbol.symbol, dealId, {
        new: ladder,
        cancel: [],
      })
      return 'rebuilt'
    }

    private async prepareMinigrids(
      minigrids: ExcludeDoc<CleanComboMinigridSchema>[],
    ): Promise<FullMinigrid[]> {
      let result: FullMinigrid[] = []
      for (const minigrid of minigrids) {
        let initialGrids: InitialGrid[] = []
        let currentOrders: Grid[] = []
        const safeMinigridId = `${minigrid._id}`
        if (minigrid.initialPrice !== 0 && minigrid.lastPrice !== 0) {
          const pair = minigrid.symbol.symbol
          const {
            settings: {
              lowPrice,
              topPrice,
              sellDisplacement,
              levels,
              budget,
              profitCurrency,
              orderFixedIn,
            },
          } = minigrid
          initialGrids =
            (await this.generateBasicGrids({
              pair,
              topPrice,
              lowPrice,
              sellDisplacement,
              gridType: 'arithmetic',
              levels,
            })) ?? []
          currentOrders = (
            (await this.generateGridsOnPrice(
              {
                pair,
                initialGrids,
                lowPrice,
                topPrice,
                levels,
                updatedBudget: true,
                _budget: budget,
                _lastPrice: minigrid.lastPrice,
                _initialPriceStart: minigrid.initialPrice,
                _side: minigrid.lastSide,
                all: true,
                profitCurrency,
                orderFixedIn,
              },
              !this.isLong,
              this.data?.settings.newBalance,
              this.feeOrder,
              this.getDeal(minigrid.dealId)?.deal.tags?.includes('newSell'),
            )) ?? []
          ).map((g) => ({
            ...g,
            newClientOrderId: this.getOrderId(`CMB-GR`),
            dealId: minigrid.dealId,
            type: TypeOrderEnum.dealGrid,
            minigridId: safeMinigridId,
          }))
        }
        const fullMinigrid = {
          initialGrids,
          currentOrders,
          schema: {
            ...minigrid,
            _id: safeMinigridId,
          },
        }
        result = [
          ...result.filter((m) => m.schema._id !== safeMinigridId),
          fullMinigrid,
        ]
      }
      return result
    }

    /**
     * Main-app spec 047 §2.3.7: the minigrids of the deals a cold restart
     * loaded from the database instead of the Redis snapshot, read from the
     * database the way a load without the snapshot reads them.
     */
    private async loadStaleDealMinigrids(dealIds: string[], all = false) {
      if (!dealIds.length) {
        return
      }
      const stale = new Set(this.snapshotStaleDeals)
      const known = [...this.minigrids.keys()]
      const read = await this.minigridDb.readData(
        {
          botId: this.botId,
          dealId: { $in: dealIds },
          status: { $ne: ComboMinigridStatusEnum.closed },
          ...(all ? { _id: { $nin: known } } : {}),
        } as any,
        undefined,
        {},
        true,
      )
      if (read.status === StatusEnum.notok) {
        this.handleWarn(
          `Cannot read minigrids of deals ${dealIds.join(', ')} from DB: ${read.reason}`,
        )
        return
      }
      const live = read.data.result.filter(
        (m) =>
          m.status !== ComboMinigridStatusEnum.closed &&
          (!all || stale.has(`${m.dealId}`) || !this.minigrids.has(`${m._id}`)),
      )
      if (!live.length) {
        return
      }
      this.handleLog(
        `Loaded ${live.length} open minigrids from DB missing in the redis snapshot: ${live
          .map((m) => `${m._id}`)
          .join(', ')}`,
      )
      for (const m of live) {
        this.setMinigrid(
          {
            schema: { ...m, _id: `${m._id}` },
            initialGrids: [],
            currentOrders: [],
          },
          false,
        )
      }
      const open = live.filter((m) =>
        [
          ComboMinigridStatusEnum.active,
          ComboMinigridStatusEnum.range,
        ].includes(m.status),
      )
      for (const minigrid of await this.prepareMinigrids(open)) {
        this.setMinigrid(minigrid, false)
      }
    }

    private async loadMinigrids() {
      this.handleLog('Start finding minigrids')
      const _id = this.startMethod('loadMinigrids')
      const uncutDeals = new Set<string>()
      if (this.serviceRestart && !this.secondRestart) {
        const fromRedis = await this.getFromRedis<FullMinigrid[]>('minigrids')
        if (fromRedis?.length) {
          this.handleLog(`Found in redis ${fromRedis.length} minigrids`)
          for (const m of fromRedis) {
            // A deal loaded from the database because its snapshot was older
            // (spec 047 §2.3.7) loads its minigrids from there too, below.
            if (this.snapshotStaleDeals.has(`${m.schema.dealId}`)) {
              continue
            }
            if (m.schema.status !== ComboMinigridStatusEnum.closed) {
              const currentOrders: Grid[] = []
              for (const o of m.currentOrders) {
                currentOrders.push({
                  ...o,
                  qty: this.math.round(
                    o.qty,
                    await this.baseAssetPrecision(m.schema.symbol.symbol),
                  ),
                  newClientOrderId: this.getOrderId(`CMB-GR`),
                })
              }
              // An open minigrid with no ladder at all cannot trade again: it
              // has no order to fill, and only a fill rebuilds its ladder. A
              // load from the database rebuilds every ladder from the
              // minigrid's own last price and side; the copy in Redis carries
              // the emptied one forward on every restart. Rebuild it the same
              // way the database load does. Spec 179 §4.4.
              if (
                !currentOrders.length &&
                [
                  ComboMinigridStatusEnum.active,
                  ComboMinigridStatusEnum.range,
                ].includes(m.schema.status)
              ) {
                const [rebuilt] = await this.prepareMinigrids([m.schema])
                if (rebuilt?.currentOrders.length) {
                  this.handleLog(
                    `Minigrid ${m.schema._id} had no ladder, rebuilt ${rebuilt.currentOrders.length} levels at ${m.schema.lastPrice}`,
                  )
                  await this.adoptRebuiltLadder(rebuilt)
                  continue
                }
              }
              const uncut = await this.uncutComboLadder(m, currentOrders)
              if (uncut) {
                uncutDeals.add(`${m.schema.dealId}`)
              }
              this.setMinigrid(
                {
                  ...m,
                  currentOrders: uncut ?? currentOrders,
                },
                false,
              )
            }
          }
        }
      }
      const fullDbLoad =
        !(this.serviceRestart && !this.secondRestart) || !this.minigrids.size
      if (!fullDbLoad) {
        // The snapshot misses whatever opened (or closed) after its last
        // delayed write. Load the open minigrids Mongo holds for these deals
        // that it lacks, as spec 151 does for deals — the deals loaded from
        // Mongo instead of the snapshot take all theirs (§2.3.7, §2.3.9).
        await this.loadStaleDealMinigrids([...this.deals.keys()], true)
      }
      if (fullDbLoad) {
        const minigridData = await this.minigridDb.readData(
          {
            botId: this.botId,
            dealId: { $in: [...this.deals.keys()] },
          } as any,
          undefined,
          {},
          true,
        )

        if (minigridData.status === StatusEnum.notok) {
          this.loadingComplete = true
          this.endMethod(_id)
          return this.handleErrors(
            `Error getting mingrids from DB: ${minigridData.reason}`,
            'loadOrders()',
            'reading deals',
          )
        }
        this.handleLog(
          `Found ${minigridData.data.result?.length} minigrids for active deals`,
        )
        const filteredMinigrids = minigridData.data.result.filter(
          (m) => m.status !== ComboMinigridStatusEnum.closed,
        )
        this.handleLog(`Found ${filteredMinigrids.length} active minigrids`)
        if (filteredMinigrids.length > 0) {
          const openMinigrids = [...filteredMinigrids].filter((m) =>
            [
              ComboMinigridStatusEnum.active,
              ComboMinigridStatusEnum.range,
            ].includes(m.status),
          )

          filteredMinigrids
            .map((m) => ({
              schema: { ...m, _id: `${m._id}` },
              initialGrids: [],
              currentOrders: [],
            }))
            .map((m) => this.setMinigrid(m, false))

          for (const minigrid of await this.prepareMinigrids(openMinigrids)) {
            this.setMinigrid(minigrid, false)
          }
          this.saveMinigridToRedis(
            this.botId,
            this.serviceRestart && !this.secondRestart,
          )
          for (const m of this.allMinigrids) {
            if (!(await this.getExchangeInfo(m.schema.symbol.symbol))) {
              this.handleDebug(
                `Cannot find exchange info for ${m.schema.symbol.symbol}`,
              )
              this.fillExchangeInfo(m.schema.symbol.symbol)
              if (await this.confirmPairMissing(m.schema.symbol.symbol)) {
                this.handleDebug(`Push ${m.schema.symbol.symbol} to not found`)
                this.pairsNotFound.add(m.schema.symbol.symbol)
              }
            }
            if (!(await this.getUserFee(m.schema.symbol.symbol))) {
              this.handleDebug(`Cannot find fee for ${m.schema.symbol.symbol}`)
              this.getUserFees(m.schema.symbol.symbol)
              if (!(await this.getUserFee(m.schema.symbol.symbol))) {
                this.handleDebug(`Push ${m.schema.symbol.symbol} to not found`)
                this.pairsNotFound.add(m.schema.symbol.symbol)
              }
            }
          }
        }
      }
      await this.retireDuplicateMinigrids()
      await this.reconcileMinigridFundsScale()
      for (const dealId of this.deals.keys()) {
        if (
          await this.sizeExitsToFills(dealId, this.comboLiveMinigrids(dealId))
        ) {
          uncutDeals.add(dealId)
        }
      }
      // Main-app specs 629, 632: the restored lines sum to more than the
      // position again. Cut them before a fill or the reconcile reads them.
      for (const dealId of uncutDeals) {
        await this.capComboExitLines(
          dealId,
          this.comboLiveMinigrids(dealId),
          this.comboDealPosition(dealId) ?? NaN,
        )
      }
      this.endMethod(_id)
    }

    /** The deal's position by its balances, `undefined` without one. */
    private comboDealPosition(dealId: string) {
      const d = this.getDeal(dealId)?.deal
      if (!d?.initialBalances || !d.currentBalances) {
        return undefined
      }
      const position = comboPositionBase({
        isLong: this.isLong,
        initialBalances: d.initialBalances,
        currentBalances: d.currentBalances,
      })
      return Number.isFinite(position) && position > 0 ? position : undefined
    }

    /**
     * Main-app spec 632: size the exits of a deal's minigrids to what each one
     * holds by its own fills. The ladder is built from the last price, the last
     * side and the budget, so one refill at the lowest level lists every exit;
     * and a ladder the position cap shortened is written to the balances by the
     * next fill, which then say the minigrid holds less. The entry lines and
     * the stored minigrid stay as they are. A minigrid whose fills do not
     * reconcile keeps its ladder. Returns whether a ladder changed; the caller
     * caps the deal to its position after it.
     */
    private async sizeExitsToFills(dealId: string, minigrids: FullMinigrid[]) {
      let changed = false
      // Never let this abort the load around it.
      try {
        const deal = this.getDeal(dealId)?.deal
        const live = minigrids.filter(
          ({ schema }) =>
            [
              ComboMinigridStatusEnum.active,
              ComboMinigridStatusEnum.range,
            ].includes(schema.status) &&
            schema.transactions &&
            !schema.appliedFundsScale?.length,
        )
        if (
          !deal ||
          !live.length ||
          !this.comboExitsHeldInBase() ||
          this.comboDealPosition(dealId) === undefined ||
          (deal.fundsScale ?? []).length ||
          deal.comboFundsRebuild
        ) {
          return changed
        }
        const step = await this.comboExitLotStep(deal.symbol.symbol)
        if (!step) {
          return changed
        }
        const read = await this.ordersDb.readData<HoldingOrder>(
          {
            botId: this.botId,
            dealId,
            // Quantities are stored as strings: any digit but zero.
            executedQty: { $regex: '[1-9]' },
          } as any,
          {
            clientOrderId: 1,
            minigridId: 1,
            typeOrder: 1,
            side: 1,
            status: 1,
            executedQty: 1,
          },
          {},
          true,
        )
        if (read.status === StatusEnum.notok) {
          this.handleWarn(
            `Deal ${dealId}: exits not sized to the fills: ${read.reason}`,
          )
          return changed
        }
        const openings: number[] = []
        for (const m of live) {
          openings.push(await this.comboOpeningBase(m))
        }
        const minimum = await this.comboVenueMinimum(deal.symbol.symbol, step)
        const holdings = minigridHoldings({
          minigrids: live.map(({ schema }, i) => ({
            id: `${schema._id}`,
            openingOrderId: schema.dcaOrderId,
            opening: openings[i],
            transactions: schema.transactions,
          })),
          orders: read.data.result,
          isLong: this.isLong,
          step,
        })
        const known = (this.comboGridHoldings ??= new Map())
        for (const m of live) {
          const id = `${m.schema._id}`
          const held = holdings.get(id)
          if (held === undefined) {
            known.delete(id)
            continue
          }
          known.set(id, { held, fills: this.comboGridFillCount(m) })
          const base = (grid: FullMinigrid) =>
            this.comboExitLines(grid).reduce((a, g) => a + g.qty, 0)
          const now = base(m)
          const lines = this.comboExitLines(m).length
          // Decimal sums: a holding of whole lots must not lose one.
          const limit = held + step * 1e-6
          // Rounding moves a line by up to half a lot.
          if (now > limit + (step * lines) / 2) {
            await this.capComboExitLines(dealId, [m], limit, `holding of ${id}`)
            changed = base(m) < now || changed
            continue
          }
          const tolerance = step * Math.max(lines, 1)
          if (!(held > now + tolerance)) {
            continue
          }
          // Spec 633: what is missing cannot rest as an order of its own, and
          // a rebuild would name every level at today's precision and minimum.
          const prices = this.comboExitLines(m).map((g) => +g.price)
          if (
            held - now <
            Math.min(
              ...(prices.length ? prices : [0]).map((p) =>
                venueMinimumQty(p, minimum),
              ),
            )
          ) {
            continue
          }
          const [rebuilt] = await this.prepareMinigrids([m.schema])
          if (!rebuilt) {
            continue
          }
          const exits = this.comboExitLines(rebuilt)
          const own = new Set(this.comboExitLines(m))
          rebuilt.currentOrders = [
            ...m.currentOrders.filter((g) => !own.has(g)),
            ...exits,
          ]
          await this.capComboExitLines(
            dealId,
            [rebuilt],
            limit,
            `holding of ${id}`,
          )
          const after = base(rebuilt)
          if (after > now + tolerance) {
            m.currentOrders = rebuilt.currentOrders
            changed = true
            this.handleLog(
              `Minigrid ${id} of deal ${dealId}: exit lines ${now} under its holding ${held}, rebuilt to ${after}`,
            )
          }
        }
      } catch (e) {
        this.handleWarn(
          `Deal ${dealId}: exits not sized to the fills: ${(e as Error)?.message ?? e}`,
        )
      }
      return changed
    }

    private comboGridFillCount(m: FullMinigrid) {
      const { buy, sell } = m.schema.transactions ?? { buy: 0, sell: 0 }
      return buy + sell
    }

    /**
     * The base a minigrid's exits held when it opened. A long's opening
     * balances have it. A short's hold its exits in quote, so its opening
     * ladder is built again, and used only if it has the same value; `NaN`
     * otherwise.
     */
    private async comboOpeningBase({ schema }: FullMinigrid) {
      if (this.isLong) {
        return schema.initialBalances.base
      }
      const [opened] = await this.prepareMinigrids([
        {
          ...schema,
          lastPrice: schema.initialPrice,
          lastSide: OrderSideEnum.buy,
        },
      ])
      const exits = opened ? this.comboExitLines(opened) : []
      const quote = schema.initialBalances.quote
      const value = exits.reduce((a, g) => a + g.qty * g.price, 0)
      return Math.abs(value - quote) <= quote * 1e-6
        ? exits.reduce((a, g) => a + g.qty, 0)
        : NaN
    }

    /**
     * Main-app spec 629: the cap on a deal's exits (`capComboExitLines`)
     * shortens the lines in memory only, so the snapshot carries a cut ladder
     * into the next start while the minigrid's own balances still say what it
     * holds. The cap can only take lots off, never give them back: a ladder cut
     * by an older rule keeps its gaps. Return the ladder with its exits as the
     * minigrid's balances have them, or `undefined` when nothing was cut. The
     * entry lines stay as the snapshot has them, no cap touches those.
     */
    private async uncutComboLadder(m: FullMinigrid, ladder: Grid[]) {
      const { schema } = m
      try {
        if (
          !this.comboExitsHeldInBase() ||
          ![
            ComboMinigridStatusEnum.active,
            ComboMinigridStatusEnum.range,
          ].includes(schema.status) ||
          this.comboDealPosition(`${schema.dealId}`) === undefined
        ) {
          return undefined
        }
        const step = await this.comboExitLotStep(schema.symbol.symbol)
        if (!step) {
          return undefined
        }
        // A long's balances hold its exits in base, a short's in quote.
        const held = (grids: Grid[]) => {
          const balances = this.calculateMinigridBalances(grids)
          return this.isLong ? balances.base : balances.quote
        }
        const exit = this.isLong ? OrderSideEnum.sell : OrderSideEnum.buy
        const own = this.isLong
          ? schema.currentBalances?.base
          : schema.currentBalances?.quote
        // Rounding moves a line by less than one lot.
        const tolerance = (grids: Grid[]) =>
          grids
            .filter((g) => g.side === exit)
            .reduce((a, g) => a + step * (this.isLong ? 1 : g.price), 0)
        const now = held(ladder)
        if (!(own > now + tolerance(ladder))) {
          return undefined
        }
        const [rebuilt] = await this.prepareMinigrids([schema])
        const exits = (rebuilt?.currentOrders ?? []).filter(
          (g) => g.side === exit,
        )
        const full = held(exits)
        // The last fill can have left the minigrid less than its budget makes.
        if (full > own + tolerance(exits)) {
          const base = exits.reduce((a, g) => a + g.qty, 0)
          const fitted = fitExitLines(
            exits.map((g) => g.qty),
            (base * own) / full,
            step,
          )
          exits.forEach((g, i) => (g.qty = fitted[i]))
        }
        const lines = exits.filter((g) => g.qty > 0)
        if (!(held(lines) > now + tolerance(ladder))) {
          return undefined
        }
        this.handleLog(
          `Minigrid ${schema._id} of deal ${schema.dealId}: exit lines were cut to ${now} of ${own}, rebuilt ${lines.length} at ${schema.lastPrice}`,
        )
        return [...ladder.filter((g) => g.side !== exit), ...lines]
      } catch (e) {
        this.handleWarn(
          `Minigrid ${schema._id}: cut exit lines not rebuilt: ${(e as Error)?.message ?? e}`,
        )
        return undefined
      }
    }

    /**
     * §2.3.9: two open minigrids for one rung — left by a restart that opened
     * a second one before this fix. Decided on orders only, never on the
     * minigrid's own counters (a copied duplicate carries its source's): a
     * copy is closed (`closeReason: 'duplicate'`) only when it has no resting
     * order AND no filled grid order of its own; one of the copies — the one
     * that rests orders, else the one with fills, else the newest — always
     * stays open.
     */
    private async retireDuplicateMinigrids() {
      const byRung = new Map<string, FullMinigrid[]>()
      for (const m of this.allMinigrids) {
        if (m.schema.status === ComboMinigridStatusEnum.closed) continue
        const key = `${m.schema.dealId}:${m.schema.dcaOrderId}`
        byRung.set(key, [...(byRung.get(key) ?? []), m])
      }
      for (const [key, copies] of byRung) {
        if (copies.length < 2) continue
        const evidence = new Map<
          FullMinigrid,
          { rests: boolean; fills: boolean }
        >()
        for (const m of copies) {
          evidence.set(m, await this.minigridOrderEvidence(m))
        }
        const keep =
          copies.find((m) => evidence.get(m)?.rests) ??
          copies.find((m) => evidence.get(m)?.fills) ??
          [...copies].sort(
            (a, b) => (b.schema.createTime ?? 0) - (a.schema.createTime ?? 0),
          )[0]
        for (const m of copies) {
          if (m === keep) continue
          const e = evidence.get(m)
          if (!e || e.rests || e.fills) {
            this.handleWarn(
              `Rung ${key} has more than one open minigrid (${copies
                .map((c) => c.schema._id)
                .join(
                  ', ',
                )}); ${m.schema._id} has orders of its own, left open`,
            )
            continue
          }
          this.handleLog(
            `Rung ${key}: closing duplicate minigrid ${m.schema._id} (no resting or filled order of its own), kept ${keep.schema._id}`,
          )
          m.schema.status = ComboMinigridStatusEnum.closed
          m.schema.closeReason = 'duplicate'
          await this.saveMinigrid(m, {
            status: m.schema.status,
            closeReason: 'duplicate',
          })
          this.deleteMinigrid(`${m.schema._id}`, false)
        }
      }
    }

    /**
     * Orders a minigrid has of its own: resting ones (the order map) and
     * filled grid ones (the orders collection — the map may not hold them).
     * `null` evidence (a failed read) counts as having orders.
     */
    private async minigridOrderEvidence(m: FullMinigrid) {
      const id = `${m.schema._id}`
      const rests = this.getOrdersByStatusAndDealId({
        status: ['NEW', 'PARTIALLY_FILLED'],
        dealId: m.schema.dealId,
      }).some((o) => `${o.minigridId}` === id)
      const inMap = this.getOrdersByStatusAndDealId({
        status: 'FILLED',
        dealId: m.schema.dealId,
      }).some(
        (o) =>
          `${o.minigridId}` === id && o.typeOrder === TypeOrderEnum.dealGrid,
      )
      if (rests || inMap) {
        return { rests, fills: inMap }
      }
      const read = await this.ordersDb.readData(
        {
          botId: this.botId,
          dealId: m.schema.dealId,
          minigridId: id,
          typeOrder: TypeOrderEnum.dealGrid,
          status: 'FILLED',
        },
        { _id: 1 },
      )
      if (read.status === StatusEnum.notok) {
        return { rests: false, fills: true }
      }
      const found = read.data?.result as unknown
      return {
        rests: false,
        fills: Array.isArray(found) ? found.length > 0 : !!found,
      }
    }
    /**
     * Spec `352`. The grid fills' fees `updateMinigrid` already netted into
     * this deal's `profit.total`: one combo transaction row per booked fill,
     * written only by `createTransaction`, so a fill that was never booked
     * keeps its fee in the close. If the rows cannot be read, nothing is
     * treated as netted: the close takes every fee, as it did before.
     */
    override async getFeeNettedIntoProfit(deal: ExcludeDoc<Deal>) {
      const rows = await this.transactionsDb.readData(
        { botId: this.botId, userId: this.userId, dealId: `${deal._id}` },
        { side: 1, feeBase: 1, feeQuote: 1, priceBuy: 1, priceSell: 1 },
        {},
        true,
      )
      if (rows.status === StatusEnum.notok) {
        this.handleWarn(
          `Deal ${deal._id} close: grid transactions unreadable, every fee is taken (${rows.reason})`,
        )
        return 0
      }
      return gridFeeNettedIntoProfit(
        (rows.data?.result ?? []) as NettedFeeRow[],
        !!(await this.profitBase(deal)),
      )
    }
    private async loadTransactions() {
      this.handleLog('Start finding transactions')
      const _id = this.startMethod('loadTransactions')

      if (this.serviceRestart && !this.secondRestart) {
        const fromRedis =
          await this.getFromRedis<[string, string[]][]>('usedOrderId')
        if (fromRedis?.length) {
          this.handleLog(
            `Found used orders id in redis ${fromRedis.length} length`,
          )
          fromRedis.forEach(([d, s]) => {
            this.usedOrderId.set(d, new Set(s))
          })
        }
      }
      if (
        !(this.serviceRestart && !this.secondRestart) ||
        !this.usedOrderId.size
      ) {
        const transactions = await this.transactionsDb.readData(
          {
            $and: [{ idBuy: { $ne: '' } }, { idSell: { $ne: '' } }],
            botId: this.botId,
            dealId: { $in: [...this.deals.keys()] },
            userId: this.userId,
          },
          { idBuy: 1, idSell: 1, dealId: 1 },
          {},
          true,
        )
        if (transactions.status === StatusEnum.notok) {
          this.loadingComplete = true
          this.endMethod(_id)
          return this.handleErrors(
            `Error getting transactions from DB: ${transactions.reason}`,
            'loadOrders()',
            'reading transactions',
          )
        }
        this.handleLog(
          `Found ${transactions.data.result?.length} total transactions for active deals`,
        )
        transactions.data.result.map((t) => {
          if (t.dealId) {
            const set = this.usedOrderId.get(t.dealId) ?? new Set()
            set.add(t.idBuy)
            set.add(t.idSell)
            this.usedOrderId.set(t.dealId, set)
          }
        })
      }
      this.endMethod(_id)
    }
    /**
     * A deal whose base minigrid has completed must be closed — see the
     * `DCACloseTriggerEnum.base` path in {@link processMinigridOrder}. If that
     * close never lands (process died mid-flight, or the exchange refused the
     * closing order), the deal is left open with no orders and nothing ever
     * retries it: the minigrid is already persisted as `closed`, so no further
     * order event re-enters the close path.
     *
     * This runs on every start, deliberately outside {@link loadMinigrids}'
     * branches — that method serves minigrids from Redis on a service restart
     * and drops closed ones on the way in, so a recovery living there would
     * never see the minigrid that matters.
     */
    private async recoverClosedBaseMinigrids() {
      if (!this.deals.size) {
        return
      }
      const _id = this.startMethod('recoverClosedBaseMinigrids')
      const closed = await this.minigridDb.readData(
        {
          botId: this.botId,
          dealId: { $in: [...this.deals.keys()] },
          status: ComboMinigridStatusEnum.closed,
        } as any,
        undefined,
        {},
        true,
      )
      if (closed.status === StatusEnum.notok) {
        this.endMethod(_id)
        return this.handleWarn(
          `Error getting closed minigrids from DB: ${closed.reason}`,
        )
      }
      for (const c of closed.data.result ?? []) {
        const deal = this.getDeal(c.dealId)
        if (!deal || deal.deal.status !== DCADealStatusEnum.open) {
          continue
        }
        const order =
          this.getOrderFromMap(c.dcaOrderId) ??
          (
            await this.ordersDb.readData<{ typeOrder: TypeOrderEnum }>(
              { clientOrderId: c.dcaOrderId },
              { typeOrder: 1 },
            )
          ).data?.result
        if (!order || order.typeOrder !== TypeOrderEnum.dealStart) {
          continue
        }
        if (deal.closeBySl) {
          continue
        }
        // A copy closed by the duplicate cleanup, or a base rung that still
        // has ANOTHER open minigrid, is not a closed base: the deal trades on.
        // Closing the deal for it market-closed a live deal (§2.3.9).
        const live = this.liveMinigridForOrder(c.dealId, c.dcaOrderId)
        if (
          c.closeReason === 'duplicate' ||
          (live && `${live.schema._id}` !== `${c._id}`)
        ) {
          continue
        }
        this.handleLog(
          `Found closed base order minigrid ${c._id} for still-open deal ${deal.deal._id}, closing deal`,
        )
        deal.closeBySl = true
        this.saveDeal(deal)
        this.closeDealAfterBaseMinigrid(deal.deal._id)
      }
      this.endMethod(_id)
    }
    /**
     * Spec 219 §3.2. A completed base minigrid closes the deal like its take
     * profit does: with the deal close type the user chose (`comboTpLimit`),
     * as a close by timer does (spec 204 §1.4), and labelled `base`. It used
     * to be sent at market whatever the bot was set to.
     */
    private async closeDealAfterBaseMinigrid(dealId: string) {
      const deal = this.getDeal(dealId)
      const settings = deal
        ? await this.getAggregatedSettings(deal.deal)
        : this.data?.settings
      const { closeType, forceMarket } = this.dealCloseOrder(settings ?? {})
      return this.closeDealById(
        this.botId,
        dealId,
        closeType,
        undefined,
        forceMarket,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        DCACloseTriggerEnum.base,
      )
    }
    override async loadOrders(): Promise<void> {
      const _id = this.startMethod('loadOrders')
      await super.loadOrders()
      await this.loadMinigrids()
      await this.loadTransactions()
      await this.recoverClosedBaseMinigrids()
      this.endMethod(_id)
    }
    get futuresStrategy(): FuturesStrategyEnum | undefined {
      return this.futures
        ? this.isLong
          ? FuturesStrategyEnum.long
          : FuturesStrategyEnum.short
        : undefined
    }

    @IdMute(mutexConcurrently, () => 'createTransaction')
    @IdMute(mutex, (o: Order) => `${o.botId}transaction`)
    private async createTransaction(
      o: Order,
      minigrid: FullMinigrid,
    ): Promise<null | {
      profitBase: number
      profitQuote: number
      profitUsdt: number
      profitPureBase: number
      profitPureQuote: number
      pureFeeBase: number
      pureFeeQuote: number
      feeLegs: { asset: string; amount: number; usdRate: number }[]
      offPairFeeUsd: number
    }> {
      if (!this.shouldProceed()) {
        this.handleLog(this.notProceedMessage('create transaction'))
        return null
      }
      if (!this.data) {
        return null
      }
      const _id = this.startMethod('createTransaction')
      const pair = minigrid.schema.symbol.symbol
      const ed = await this.getExchangeInfo(pair)
      const fee = await this.getUserFee(pair)
      if (!ed || !fee) {
        this.endMethod(_id)
        return null
      }
      const read = await this.transactionsDb.countData({
        index: o.clientOrderId,
      })
      if (read.status === StatusEnum.ok && read.data.result) {
        this.handleDebug(
          `Transaction already exists with executor ${o.clientOrderId}`,
        )
        this.endMethod(_id)
        return null
      }
      if (minigrid.initialGrids.length === 0) {
        this.handleErrors(
          `Minigrids initial grids not set`,
          'create transaction',
          '',
          false,
          false,
          false,
        )
        this.endMethod(_id)
        return null
      }
      const prices = minigrid.initialGrids.map((ig) => ig.price)
      prices[prices.length - 1].buy = this.math.round(
        minigrid.schema.settings.topPrice,
        ed.priceAssetPrecision,
      )
      const { dealId } = minigrid.schema
      const deal = this.getDeal(dealId)
      const settings = await this.getAggregatedSettings(deal?.deal)
      const grids =
        (await this.generateGridsOnPrice(
          {
            pair,
            initialGrids: minigrid.initialGrids,
            lowPrice: minigrid.schema.settings.lowPrice,
            topPrice: minigrid.schema.settings.topPrice,
            levels: minigrid.schema.settings.levels,
            updatedBudget: true,
            _budget: minigrid.schema.settings.budget,
            _lastPrice: minigrid.schema.settings.topPrice * 2,
            _initialPriceStart: minigrid.schema.initialPrice,
            _side: OrderSideEnum.buy,
            all: true,
            profitCurrency: settings.futures
              ? 'quote'
              : (settings.profitCurrency ?? 'quote'),
            orderFixedIn: settings.futures
              ? settings.coinm
                ? ('quote' as const)
                : ('base' as const)
              : settings.profitCurrency === 'quote'
                ? ('base' as const)
                : ('quote' as const),
            noslice: true,
          },
          !this.isLong,
          this.data?.settings.newBalance,
          this.feeOrder,
          deal?.deal.tags?.includes('newSell'),
        )) ?? []
      const _profitBase = await this.profitBase(deal?.deal)
      const qty = parseFloat(o.origQty)
      const price = parseFloat(o.price)
      // Prefer the fee the VENUE charged over `qty * rate`. The estimate below
      // is only as good as the stored rate, and this is the number that ends
      // up in the transaction's `pureFee*` and, through `updateMinigridFee`,
      // in `minigrid.feePaid` and `deal.feePaid`.
      //
      // The fallback is per ORDER and deliberately not a zero: an order whose
      // fee the venue did not report — or reported in an asset that is neither
      // side of the pair, like a BNB deduction — still cost something, and
      // `observedFeeSplit` returns null rather than a zeroed split precisely
      // so that case cannot book as free.
      // Prefer the fee the VENUE charged over `qty * rate`. The estimate below
      // is only as good as the stored rate, and this is the number that ends
      // up in the transaction's `pureFee*` and, through `updateMinigridFee`,
      // in `minigrid.feePaid` and `deal.feePaid`.
      //
      // Expressed on the trade's side rather than the venue's — see
      // `observedFeeOnSide`, which explains why the one-side shape has to be
      // preserved here. An order whose fee could not be observed, or was
      // charged in an asset that is neither side of the pair, keeps the
      // estimate: it still cost something, and must not book as free.
      const observedSplit = observedFeeSplit(
        o,
        minigrid.schema.symbol.baseAsset,
        minigrid.schema.symbol.quoteAsset,
      )
      const observedFee = observedFeeOnSide(
        observedSplit,
        o.side === OrderSideEnum.buy ? 'base' : 'quote',
        price,
      )
      // Spec 014 §2.1/§2.2/§3: new deals only.
      const feeByAssetGated = !!deal?.deal.flags?.includes(
        DCADealFlags.feeByAsset,
      )
      const feeLegRaw = feeByAssetGated
        ? observedFeeLegs(
            o,
            minigrid.schema.symbol.baseAsset,
            minigrid.schema.symbol.quoteAsset,
          )
        : []
      // Off-pair fee (spec 014 §2.2): the venue reported a fee but it matches
      // neither side of the pair — book 0 on base/quote (never the estimate)
      // and let the ledger below carry it, USD only.
      const offPair = feeByAssetGated && !observedSplit && feeLegRaw.length > 0
      let comBase =
        o.side === OrderSideEnum.buy
          ? offPair
            ? 0
            : (observedFee ?? qty * fee.maker)
          : 0
      let comQuote =
        o.side === OrderSideEnum.sell
          ? offPair
            ? 0
            : (observedFee ?? qty * price * fee.maker)
          : 0
      let profitQuote = 0
      let matchedPrice = 0
      let matchQty = 0
      let profitBase = 0
      let pureBase = 0
      let pureQuote = 0
      const pureFeeBase = comBase
      const pureFeeQuote = comQuote
      // Spec 014 §2.1/§2.3: every observed leg is recorded on the ledger
      // (on-pair legs included, spec §4 Q3 — the raw split, not the
      // observedFeeOnSide-converted amount), priced in USD at capture time.
      let cachedPrices:
        | { pair: string; price: number; exchange: string }[]
        | undefined
      const feeLegs: { asset: string; amount: number; usdRate: number }[] = []
      let offPairFeeUsd = 0
      for (const leg of feeLegRaw) {
        let usdRate: number
        if (feeLegRaw.length === 1 && o.feePaidUsd !== undefined) {
          const usd = +o.feePaidUsd
          usdRate = leg.amount !== 0 ? Math.abs(usd / leg.amount) : 0
        } else if (leg.asset === minigrid.schema.symbol.baseAsset) {
          usdRate = await this.getUsdRate(pair, 'base')
        } else if (leg.asset === minigrid.schema.symbol.quoteAsset) {
          usdRate = await this.getUsdRate(pair, 'quote')
        } else {
          if (!cachedPrices) {
            const pricesResult = await this.exchange?.getAllPrices(true)
            cachedPrices =
              pricesResult?.status === StatusEnum.ok
                ? pricesResult.data.map((p) => ({ ...p, exchange: 'all' }))
                : []
          }
          usdRate =
            utils.findUSDRate(
              leg.asset,
              cachedPrices ?? [],
              this.data?.exchange,
            ) || 0
        }
        feeLegs.push({ asset: leg.asset, amount: leg.amount, usdRate })
        if (offPair) {
          offPairFeeUsd += leg.amount * usdRate
        }
      }
      let matchedId = ''
      let profitUsdt = 0
      let amountBaseBuy = o.side === 'SELL' ? 0 : parseFloat(o.origQty)
      let amountQuoteBuy =
        o.side === 'SELL' ? 0 : parseFloat(o.origQty) * parseFloat(o.price)
      let amountBaseSell = o.side === 'BUY' ? 0 : parseFloat(o.origQty)
      let amountQuoteSell =
        o.side === 'BUY' ? 0 : parseFloat(o.origQty) * parseFloat(o.price)
      const usedSet = this.usedOrderId.get(o.dealId ?? '') ?? new Set()
      if (!this.futures) {
        if (o.side === OrderSideEnum.sell && _profitBase) {
          comBase = comQuote / price
        }
        if (o.side === OrderSideEnum.buy && !_profitBase) {
          comQuote = comBase * price
        }
        let index = prices.findIndex(
          (p) => (o.side === OrderSideEnum.sell ? p.sell : p.buy) === price,
        )
        if (index === -1) {
          index = prices.findIndex(
            (p) => (o.side === OrderSideEnum.sell ? p.buy : p.sell) === price,
          )
        }
        const filledOrders = this.getOrdersByStatusAndDealId({
          status: 'FILLED',
          dealId: o.dealId,
        }).filter(
          (or) =>
            or.typeOrder === TypeOrderEnum.dealGrid &&
            or.minigridId === o.minigridId &&
            !usedSet.has(or.clientOrderId),
        )

        const match = filledOrders.find(
          (g) =>
            parseFloat(g.price) ===
              (o.side === OrderSideEnum.sell
                ? prices[index - 1]?.buy || 0
                : prices[index + 1]?.sell || 0) &&
            g.side !== o.side &&
            g.updateTime < o.updateTime,
        )
        const { realInitialPrice, initialPrice } = minigrid.schema
        const needMatch = this.isLong
          ? o.side === OrderSideEnum.buy ||
            (initialPrice &&
              o.side === OrderSideEnum.sell &&
              +o.price <= initialPrice)
          : o.side === OrderSideEnum.sell ||
            (initialPrice &&
              o.side === OrderSideEnum.buy &&
              +o.price >= initialPrice)
        if (!needMatch && !match) {
          matchedId = 'initial price'
          matchQty = _profitBase
            ? (+o.price * +o.executedQty) / (realInitialPrice ?? +o.price)
            : +o.executedQty
          matchedPrice = realInitialPrice ?? +o.price
          usedSet.add(o.clientOrderId)
        } else if (match) {
          matchedId = match.clientOrderId
          matchQty = parseFloat(match.origQty)
          matchedPrice = parseFloat(match.price)
          usedSet.add(o.clientOrderId)
          usedSet.add(match.clientOrderId)
        }
        if (matchedPrice !== 0) {
          const pnlBase =
            o.side === OrderSideEnum.sell ? matchQty - qty : qty - matchQty
          const pnlQuote =
            o.side === OrderSideEnum.sell
              ? qty * price - matchQty * matchedPrice
              : matchQty * matchedPrice - qty * price
          pureBase = pnlBase
          pureQuote = pnlQuote
          profitBase +=
            pnlBase +
            pnlQuote / (o.side === OrderSideEnum.buy ? price : matchedPrice)
          profitQuote +=
            pnlQuote +
            pnlBase * (o.side === OrderSideEnum.buy ? price : matchedPrice)
          if (o.side === 'BUY') {
            amountBaseSell = matchQty
            amountQuoteSell = matchQty * matchedPrice
          }
          if (o.side === 'SELL') {
            amountBaseBuy = matchQty
            amountQuoteBuy = matchQty * matchedPrice
          }
        }
      } else {
        if (!_profitBase && !this.futures) {
          if (o.side === OrderSideEnum.buy) {
            comQuote = comBase * price
          }
          if (o.side === OrderSideEnum.sell) {
            let index = prices.findIndex((p) => p.sell === price)
            if (index === -1) {
              index = prices.findIndex((p) => p.buy === price)
            }
            const buyMatch = (grids ?? []).find(
              (g) =>
                index !== -1 &&
                g.price === prices[index - 1].buy &&
                g.side === OrderSideEnum.buy,
            )
            if (buyMatch) {
              profitBase = buyMatch.qty - qty
              profitQuote =
                qty * price - buyMatch.qty * buyMatch.price + profitBase * price
              matchedPrice = buyMatch.price
              amountBaseBuy = buyMatch.qty
              amountQuoteBuy = buyMatch.qty * buyMatch.price
            }
          }
          usedSet.add(o.clientOrderId)
        }
        if (_profitBase || this.futures) {
          if (o.side === OrderSideEnum.sell) {
            comBase = comQuote / parseFloat(o.price)
          }
          if (!usedSet.has(o.clientOrderId)) {
            if (this.futuresStrategy !== FuturesStrategyEnum.neutral) {
              const withMatch =
                (this.futuresStrategy === FuturesStrategyEnum.long &&
                  o.side === OrderSideEnum.sell) ||
                (this.futuresStrategy === FuturesStrategyEnum.short &&
                  o.side === OrderSideEnum.buy)
              usedSet.add(o.clientOrderId)
              if (withMatch) {
                // POLICY — DO NOT "FIX" THIS TO deal.avgPrice.
                // 'position price' means the MINIGRID's position, not the deal's.
                // Grid profit is deliberately booked against the minigrid's own
                // entry: it measures what the grid leg earned inside its own
                // range. Once DCA opens a minigrid below the position, this reads
                // higher than the exchange's realized P&L — expected. The deal
                // total still reconciles exactly; only the realized/unrealized
                // split differs. Gainium reports the bot's own books, never
                // exchange settlement accounting. Reported and rejected as a
                // not-bug (Claus #508, 2026-08-26) with a working patch attached.
                // Read 0-knowledge/domain/pnl-accounting-policy.md before editing.
                matchedId = 'position price'
                matchQty = _profitBase
                  ? (price * qty) / (minigrid.schema.avgPrice || price)
                  : qty
                matchedPrice = minigrid.schema.avgPrice || price
                const pnlBase =
                  o.side === OrderSideEnum.sell
                    ? matchQty - qty
                    : qty - matchQty
                const pnlQuote =
                  o.side === OrderSideEnum.sell
                    ? qty * price - matchQty * matchedPrice
                    : matchQty * matchedPrice - qty * price
                pureBase = pnlBase
                pureQuote = pnlQuote
                profitBase +=
                  pnlBase +
                  pnlQuote /
                    (o.side === OrderSideEnum.buy ? price : matchedPrice)
                profitQuote +=
                  pnlQuote +
                  pnlBase *
                    (o.side === OrderSideEnum.buy ? price : matchedPrice)
                if (o.side === 'BUY') {
                  amountBaseSell = matchQty
                  amountQuoteSell = matchQty * matchedPrice
                }
                if (o.side === 'SELL') {
                  amountBaseBuy = matchQty
                  amountQuoteBuy = matchQty * matchedPrice
                }
              }
            } else {
              let index = prices.findIndex(
                (p) =>
                  (o.side === OrderSideEnum.sell ? p.sell : p.buy) === price,
              )
              if (index === -1) {
                index = prices.findIndex(
                  (p) =>
                    (o.side === OrderSideEnum.sell ? p.buy : p.sell) === price,
                )
              }
              const filledOrders = this.getOrdersByStatusAndDealId({
                status: 'FILLED',
                dealId: o.dealId,
              }).filter(
                (or) =>
                  or.minigridId === o.minigridId &&
                  !usedSet.has(or.clientOrderId),
              )
              const match = filledOrders.find(
                (g) =>
                  parseFloat(g.price) ===
                    (o.side === OrderSideEnum.sell
                      ? prices[index - 1]?.buy || 0
                      : prices[index + 1]?.sell || 0) &&
                  g.side !== o.side &&
                  g.updateTime < o.updateTime,
              )
              if (match) {
                matchedId = match.clientOrderId
                matchQty = parseFloat(match.origQty)
                matchedPrice = parseFloat(match.price)
                usedSet.add(matchedId)
                usedSet.add(o.clientOrderId)
                const pnlBase =
                  o.side === OrderSideEnum.sell
                    ? matchQty - qty
                    : qty - matchQty
                const pnlQuote =
                  o.side === OrderSideEnum.sell
                    ? qty * price - matchQty * matchedPrice
                    : matchQty * matchedPrice - qty * price
                pureBase = pnlBase
                pureQuote = pnlQuote
                profitBase +=
                  pnlBase +
                  pnlQuote /
                    (o.side === OrderSideEnum.buy ? price : matchedPrice)
                profitQuote +=
                  pnlQuote +
                  pnlBase *
                    (o.side === OrderSideEnum.buy ? price : matchedPrice)
                if (o.side === 'BUY') {
                  amountBaseSell = matchQty
                  amountQuoteSell = matchQty * matchedPrice
                }
                if (o.side === 'SELL') {
                  amountBaseBuy = matchQty
                  amountQuoteBuy = matchQty * matchedPrice
                }
              }
            }
          }
        }
      }
      this.usedOrderId.set(o.dealId ?? '', usedSet)
      this.updateUsedOrderId()
      const totalQuote =
        profitQuote - (comQuote === 0 ? comBase * price : comQuote)
      const usdRate = await this.getUsdRate(pair)
      profitUsdt = totalQuote * usdRate
      const updateTime = o.updateTime || o.transactTime || 0
      const transaction: Omit<ClearComboTransactionSchema, '_id'> = {
        updateTime,
        side: o.side,
        amountBaseBuy,
        amountQuoteBuy,
        amountBaseSell,
        amountQuoteSell,
        priceSell:
          o.side === OrderSideEnum.sell ? parseFloat(o.price) : matchedPrice,
        priceBuy:
          o.side === OrderSideEnum.buy ? parseFloat(o.price) : matchedPrice,
        idBuy: o.side === OrderSideEnum.buy ? o.clientOrderId : matchedId,
        idSell: o.side === OrderSideEnum.sell ? o.clientOrderId : matchedId,
        feeBase: comBase,
        feeQuote: comQuote,
        profitBase,
        profitQuote,
        botId: this.botId,
        userId: this.userId,
        symbol: pair,
        baseAsset: ed.baseAsset.name,
        quoteAsset: ed.quoteAsset.name,
        profitUsdt,
        profitCurrency: this.futures
          ? this.coinm
            ? ed.baseAsset.name
            : ed.quoteAsset.name
          : _profitBase
            ? ed.baseAsset.name
            : ed.quoteAsset.name,
        paperContext: this.data.paperContext,
        index: o.clientOrderId,
        dealId: o.dealId,
        minigridId: o.minigridId,
        amountFreeBaseBuy: 0,
        amountFreeBaseSell: 0,
        amountFreeQuoteBuy: 0,
        amountFreeQuoteSell: 0,
        freeProfitUsd: 0,
        pureBase,
        pureFeeBase,
        pureFeeQuote,
        pureQuote,
      }
      const res = await this.transactionsDb.createData(transaction)
      if (res.status === StatusEnum.notok) {
        this.handleErrors(
          res.reason,
          'createTransaction()',
          'Save transaction to DB',
          false,
          false,
          false,
        )
      }
      if (res.status === StatusEnum.ok) {
        this.handleDebug(
          `Transaction saved - ${`${res.data._id}`}, executor - ${
            o.clientOrderId
          }`,
        )
        this.endMethod(_id)
        return {
          profitBase: profitBase - (comBase === 0 ? comQuote / price : comBase),
          profitQuote:
            profitQuote - (comQuote === 0 ? comBase * price : comQuote),
          profitUsdt,
          profitPureBase: pureBase - pureFeeBase,
          profitPureQuote: pureQuote - pureFeeQuote,
          pureFeeBase,
          pureFeeQuote,
          feeLegs,
          offPairFeeUsd,
        }
      }
      this.endMethod(_id)
      return null
    }
    private calculateMinigridBalances(grids: Grid[]) {
      const buys = grids.filter((g) => g.side === OrderSideEnum.buy)
      const sells = grids.filter((g) => g.side === OrderSideEnum.sell)
      const base = sells.reduce((acc, s) => acc + s.qty, 0)
      const quote = buys.reduce((acc, s) => acc + s.qty * s.price, 0)
      return { base, quote }
    }
    private async calculateDealBalances(dealId?: string) {
      if (this.data) {
        const updateOpenDeals = dealId
          ? this.getDeal(dealId)
          : this.getOpenDeals()
        if (updateOpenDeals) {
          for (const d of [updateOpenDeals].flat()) {
            await this.updateDealBalances(d)
          }
        }
      }
    }
    private async getDealLowestlevel(dealId: string) {
      let lowestLevel = 0
      const allOpenMinigrids = this.getMinigridByDealId({ dealId }).filter(
        (m) => m.schema.status !== ComboMinigridStatusEnum.closed,
      )
      for (const m of allOpenMinigrids) {
        const order =
          this.getOrderFromMap(m.schema.dcaOrderId) ||
          (
            await this.ordersDb.readData<{ dcaLevel?: number }>(
              {
                clientOrderId: m.schema.dcaOrderId,
              },
              { dcaLevel: 1 },
            )
          ).data?.result
        if (order && order.dcaLevel && order.dcaLevel > lowestLevel) {
          lowestLevel = order.dcaLevel
        }
      }
      return lowestLevel
    }
    private async closeMinigrid(dealId: string, minigrid: FullMinigrid) {
      this.handleLog(`Change dca level for ${dealId}`)
      const get = this.getDeal(dealId)
      const deal =
        get && get.deal.status !== DCADealStatusEnum.closed ? get : undefined
      const order =
        this.getOrderFromMap(minigrid.schema.dcaOrderId) ||
        (
          await this.ordersDb.readData(
            {
              clientOrderId: minigrid.schema.dcaOrderId,
            },
            { dcaLevel: 1 },
          )
        ).data?.result
      if (deal && deal.deal.lastFilledLevel) {
        const lowestLevel = await this.getDealLowestlevel(deal.deal._id)
        if (lowestLevel && !isNaN(lowestLevel)) {
          deal.deal.lastFilledLevel = lowestLevel
        } else {
          deal.deal.lastFilledLevel = Math.max(
            order?.dcaLevel
              ? order.dcaLevel - 1
              : deal.deal.lastFilledLevel - 1,
            0,
          )
        }
        deal.deal.allowBaseProcess = true
        deal.deal.levels.complete = Math.max(
          Math.max(deal.deal.lastFilledLevel, 0),
          0,
        )

        this.saveDeal(deal, {
          lastFilledLevel: deal.deal.lastFilledLevel,
          allowBaseProcess: deal.deal.allowBaseProcess,
          levels: deal.deal.levels,
        })
      }
      this.deleteMinigrid(minigrid.schema._id, false)
      await this.setToRedis('minigrids', this.allMinigrids)
      // Spec 259: the grid's own resting orders go with it, including any the
      // in-memory grid lost track of while fills raced each other; once more a
      // moment later for an order still in flight at the close.
      const closedId = `${minigrid.schema._id}`
      await this.cancelOrdersOfClosedMinigrid(closedId)
      this.scheduleClosedMinigridSweep(closedId)
    }
    /**
     * Is this grid order an entry of a minigrid the market has left more than
     * one grid step behind? Such a level is not moved to the market when a
     * venue price band refuses it (spec 388). An unknown minigrid is not held.
     */
    protected override isBeyondGridRange(
      order: Order,
      market: number,
    ): boolean {
      const settings = this.getMinigrid(order.minigridId)?.schema.settings
      if (!settings) {
        return false
      }
      return isMarketBeyondMinigridRange({
        side: order.side === 'BUY' ? 'BUY' : 'SELL',
        isLong: this.isLong,
        market,
        level: Number(order.origPrice) || Number(order.price),
        lowPrice: +settings.lowPrice,
        topPrice: +settings.topPrice,
        levels: +settings.levels,
      })
    }
    /**
     * A grid order of a closed minigrid whose accepted cancel is still answered
     * as NEW (a read-back that lags the cancel, as on Bitget) stays tracked, so
     * the venue's own report or the sweep 5 s later finishes it. Dropped, its
     * row stayed NEW for good. Spec 339 §4.
     */
    protected override keepsUnconfirmedCancelTracked(order: Order): boolean {
      if (order.typeOrder !== TypeOrderEnum.dealGrid || !order.minigridId) {
        return super.keepsUnconfirmedCancelTracked(order)
      }
      const minigrid = this.getMinigrid(order.minigridId)
      return (
        !minigrid || minigrid.schema.status === ComboMinigridStatusEnum.closed
      )
    }
    /**
     * Cancel every grid order still resting for a minigrid that has closed.
     * Spec 259.
     */
    protected async cancelOrdersOfClosedMinigrid(minigridId: string) {
      const active = this.getMinigrid(minigridId)
      if (
        active &&
        active.schema.status !== ComboMinigridStatusEnum.closed
      ) {
        return
      }
      const left = this.getOrdersByStatusAndDealId({
        status: ['NEW', 'PARTIALLY_FILLED'],
      }).filter(
        (o) =>
          o.typeOrder === TypeOrderEnum.dealGrid &&
          `${o.minigridId}` === minigridId,
      )
      for (const o of left) {
        this.handleLog(
          `Cancel order ${o.clientOrderId} ${o.side} ${o.price}: its minigrid ${minigridId} closed`,
        )
        await this.cancelOrderOnExchange(o)
      }
    }
    @RunWithDelay(
      (minigridId: string) => `closedMinigridSweep-${minigridId}`,
      5000,
    )
    scheduleClosedMinigridSweep(minigridId: string) {
      this.cancelOrdersOfClosedMinigrid(minigridId).catch((e) =>
        this.handleWarn(
          `Cannot cancel orders of closed minigrid ${minigridId}: ${(e as Error)?.message ?? e}`,
        ),
      )
    }
    private async processCloseMinigrid(minigridId: string) {
      this.handleLog(`Close minigrid ${minigridId}`)
      const minigrid = this.getMinigrid(minigridId)
      if (minigrid) {
        minigrid.schema.status = ComboMinigridStatusEnum.closed
        this.saveMinigrid(minigrid, { status: minigrid.schema.status })
      }
    }
    private updateBotDealStats(dealId: string) {
      const deal = this.getDeal(dealId)
      if (this.data) {
        this.data.dealsStatsForBot = [
          ...this.data.dealsStatsForBot.filter((d) => d.dealId !== dealId),
        ]
        if (
          deal &&
          [
            DCADealStatusEnum.error,
            DCADealStatusEnum.start,
            DCADealStatusEnum.open,
          ].includes(deal.deal.status)
        ) {
          this.data.dealsStatsForBot.push({
            avgPrice: deal.deal.avgPrice,
            usage: deal.deal.usage,
            profit: deal.deal.profit,
            feePaid: deal.deal.feePaid,
            dealId,
            symbol: deal.deal.symbol.symbol,
            currentBalances: deal.deal.currentBalances,
            initialBalances: deal.deal.initialBalances,
            comboTpBase: deal.deal.settings.comboTpBase,
          })
        }
        const data = { dealsStatsForBot: this.data.dealsStatsForBot }
        this.updateData(data)
        this.emit('bot settings update', data)
      }
    }
    /** Spec `279`: the combo cost-basis fold, up to `time`. */
    protected override async foldedAvgAsOf(dealId: string, time: number) {
      return (await this.avgPrice(dealId, dealId, undefined, time)).real
    }
    private async avgPrice(
      dealToSearch: string,
      dealId?: string,
      minigridId?: string,
      asOf?: number,
    ): Promise<{ real: number; display: number }> {
      if (this.futures) {
        let filledDealOrder = this.getOrdersByStatusAndDealId({
          status: 'FILLED',
          dealId: dealToSearch,
        }).filter(
          (o) =>
            (dealId ? true : o.minigridId === minigridId) &&
            // `asOf`: the position as it stood then (spec `279`).
            !(asOf !== undefined && +o.updateTime > asOf) &&
            (o.typeOrder === TypeOrderEnum.dealRegular ||
              o.typeOrder === TypeOrderEnum.dealStart ||
              o.typeOrder === TypeOrderEnum.dealGrid ||
              // Main-app spec 047: a reduce funds fill takes the position
              // down (an add funds fill is a `dealRegular` row, above).
              (o.typeOrder === TypeOrderEnum.dealTP && !!o.reduceFundsId)),
        )
        if (minigridId) {
          const minigrid = this.getMinigrid(minigridId)
          const minigridOrder = this.getOrderFromMap(
            minigrid?.schema?.dcaOrderId,
          )
          if (minigridOrder) {
            filledDealOrder.push(minigridOrder)
          }
        }
        filledDealOrder = [...filledDealOrder].sort(
          (a, b) => a.updateTime - b.updateTime,
        )
        let pos: PositionInBot = {
          price: 0,
          side: PositionSide.LONG,
          qty: 0,
        }
        for (const o of filledDealOrder) {
          pos = await this.calculateAbstractPosition(
            {
              qty: +(o.executedQty ?? '0') || +o.origQty,
              price: +o.price,
              side: o.side,
              symbol: o.symbol,
            },
            pos,
          )
        }
        // Spec 453: a flat replay (grid sells closed the whole position)
        // has no entry price — `calculateAbstractPosition` reports 0 there.
        // NaN is the "no average" every caller already keeps the stored
        // value on, as the spot branch's 0 / 0 does.
        if (!(pos.qty > 0)) {
          return { real: NaN, display: NaN }
        }
        return {
          real: pos.price,
          display: pos.price,
        }
      }
      const filledDealOrder = this.getOrdersByStatusAndDealId({
        status: 'FILLED',
        dealId: dealToSearch,
      }).filter(
        (o) =>
          (dealId ? true : o.minigridId === minigridId) &&
          (o.typeOrder === TypeOrderEnum.dealRegular ||
            o.typeOrder === TypeOrderEnum.dealStart ||
            o.typeOrder === TypeOrderEnum.dealGrid ||
            o.typeOrder === TypeOrderEnum.fee ||
            o.typeOrder === TypeOrderEnum.rebalance) &&
          o.side === (this.isLong ? OrderSideEnum.buy : OrderSideEnum.sell),
      )
      let base = filledDealOrder.reduce(
        (acc, v) => acc + parseFloat(v.executedQty),
        0,
      )
      let quote = filledDealOrder.reduce(
        (acc, v) => acc + parseFloat(v.executedQty) * parseFloat(v.price),
        0,
      )
      // Main-app spec 047: a reduce funds fill sells part of the position at
      // the deal's average (its P&L is booked there), so it leaves that
      // average as it is and takes its weight out of the entries before it.
      // An add funds fill is a `dealRegular` row and counts once, above.
      const reduceFills = dealId
        ? this.getOrdersByStatusAndDealId({
            status: 'FILLED',
            dealId: dealToSearch,
          }).filter(
            (o) =>
              o.typeOrder === TypeOrderEnum.dealTP &&
              !!o.reduceFundsId &&
              +o.executedQty > 0,
          )
        : []
      if (reduceFills.length) {
        const timeline = [
          ...filledDealOrder.map((o) => ({ o, reduce: false })),
          ...reduceFills.map((o) => ({ o, reduce: true })),
        ].sort((a, b) => a.o.updateTime - b.o.updateTime)
        base = 0
        quote = 0
        for (const { o, reduce } of timeline) {
          const qty = parseFloat(o.executedQty)
          if (!reduce) {
            base += qty
            quote += qty * parseFloat(o.price)
          } else if (base > 0) {
            const taken = Math.min(qty, base)
            quote -= (quote / base) * taken
            base -= taken
          }
        }
      }
      let d: FullDeal<ExcludeDoc<ComboDealsSchema>> | undefined
      if (dealId) {
        d = this.getDeal(dealId)
      }
      if (minigridId) {
        const minigrid = this.getMinigrid(minigridId)
        if (minigrid) {
          d = this.getDeal(minigrid.schema.dealId)
          base += this.isLong
            ? minigrid.schema.initialBalances.base
            : minigrid.schema.initialBalances.quote /
              minigrid.schema.initialPrice
          quote += this.isLong
            ? minigrid.schema.initialPrice *
              minigrid.schema.initialBalances.base
            : minigrid.schema.initialBalances.quote
        }
      }
      const real = quote / base
      let display = real
      if (dealId) {
        if (!isNaN(real)) {
          if (d) {
            /* const qty = this.isLong
              ? d.deal.currentBalances.base
              : d.deal.initialBalances.base - d.deal.currentBalances.base
            const quote = this.isLong
              ? d.deal.initialBalances.quote - d.deal.currentBalances.quote
              : d.deal.currentBalances.quote
            display = +quote / qty */
            const profitBase = await this.profitBase(d.deal)
            const longMult = this.isLong ? 1 : -1
            const qty = this.isLong
              ? d.deal.currentBalances.base
              : d.deal.initialBalances.base - d.deal.currentBalances.base
            const quote =
              (this.isLong
                ? d.deal.initialBalances.quote - d.deal.currentBalances.quote
                : d.deal.currentBalances.quote) +
              (profitBase ? 0 : d.deal.profit.total * longMult)
            const fee =
              (await this.getUserFee(d.deal.symbol.symbol))?.maker ?? 0
            display = profitBase
              ? quote /
                (qty -
                  d.deal.profit.total * longMult -
                  (-d.deal.profit.total + (d.deal.fullFee ?? 0) + qty * fee) /
                    longMult)
              : (+(d.deal.fullFee ?? 0) -
                  d.deal.profit.total +
                  quote * longMult) /
                (qty * (longMult - fee))
          }
        }
      }
      display = Math.max(0, display)
      return { real, display }
    }
    @RunWithDelay(
      (botId: string, dealId: string) => `${dealId}@${botId}autoRebalancing`,
      10 * 1000,
    )
    public async autoRebalancing(_botId: string, dealId: string) {
      if (!this.data?.settings.autoRebalancing || this.futures) {
        return
      }
      this.handleDebug(
        `Auto Rebalancing | Start auto rebalancing for ${dealId}`,
      )
      const compareBalances = await this.compareBalances(dealId)
      const rawResponse = `raw - ${compareBalances.diffBase} diffBase, ${compareBalances.diffQuote} diffQuote, ${compareBalances.suggestedAction} suggestedAction`
      if (
        (this.isLong &&
          compareBalances.suggestedAction === BalancesAction.add) ||
        (!this.isLong &&
          compareBalances.suggestedAction === BalancesAction.reduce)
      ) {
        const diff = this.isLong
          ? compareBalances.diffBase
          : compareBalances.diffQuote
        const side =
          compareBalances.suggestedAction === BalancesAction.add
            ? OrderSideEnum.buy
            : OrderSideEnum.sell
        this.handleDebug(
          `Auto Rebalancing | Found balances diff for ${dealId}. Diff - ${diff}, side - ${side}, ${rawResponse}`,
        )
        this.manageBalanceDiff(dealId, Math.abs(diff), side)
      } else {
        this.handleDebug(
          `Auto Rebalancing | No diff for ${dealId}. ${rawResponse}`,
        )
      }
    }

    @IdMute(mutex, (dealId: string) => `${dealId}compareBalances`)
    public async compareBalances(dealId: string) {
      this.handleDebug(`Compare balances for ${dealId}`)
      const response: CompareBalancesResponse = {
        currentBase: 0,
        currentQuote: 0,
        realBase: 0,
        realQuote: 0,
        filledBase: 0,
        filledQuote: 0,
        feeBase: 0,
        feeQuote: 0,
        suggestedAction: BalancesAction.none,
        diffBase: 0,
        diffQuote: 0,
      }
      try {
        if (this.futures) {
          this.handleDebug(`Futures bot. Skip compare balances`)
          return response
        }
        const deal = this.getDeal(dealId)
        if (!deal) {
          this.handleDebug(`Deal ${dealId} not found in compareBalances`)
          return response
        }
        response.currentBase = deal.deal.currentBalances.base
        response.currentQuote = deal.deal.currentBalances.quote
        const fee = await this.getUserFee(deal.deal.symbol.symbol)
        this.handleDebug(`Start getting orders for ${dealId}`)
        const orders = await this.ordersDb.aggregate<{
          side: OrderSideEnum
          qty: number
          value: number
          feeBase: number
          feeQuote: number
        }>([
          {
            $match: {
              botId: this.botId,
              dealId,
              //@ts-ignore
              status: { $in: ['FILLED', 'PARTIALLY_FILLED'] },
              typeOrder: {
                //@ts-ignore
                $nin: [
                  TypeOrderEnum.br,
                  TypeOrderEnum.rebalance,
                  TypeOrderEnum.funding,
                ],
              },
            },
          },
          {
            $project: {
              qty: { $toDouble: '$executedQty' },
              value: {
                $multiply: [
                  { $toDouble: '$executedQty' },
                  { $toDouble: '$price' },
                ],
              },
              side: 1,
              type: 1,
              _id: 0,
            },
          },
          {
            $group: {
              _id: '$side',
              side: { $first: '$side' },
              qty: { $sum: '$qty' },
              value: { $sum: '$value' },
              feeBase: {
                $sum: {
                  $cond: {
                    if: {
                      $and: [
                        { $eq: ['$side', 'BUY'] },
                        { $ne: ['$exchange', ExchangeEnum.kucoin] },
                      ],
                    },
                    then: {
                      $multiply: [
                        { $toDouble: '$qty' },
                        {
                          //@ts-ignore
                          $cond: {
                            if: { $eq: ['$type', 'MARKET'] },
                            then: fee?.taker ?? 0,
                            else: fee?.maker,
                          },
                        },
                      ],
                    },
                    else: 0,
                  },
                },
              },
              feeQuote: {
                $sum: {
                  $cond: {
                    if: {
                      $or: [
                        { $eq: ['$side', 'SELL'] },
                        { $eq: ['$exchange', ExchangeEnum.kucoin] },
                      ],
                    },
                    then: {
                      $multiply: [
                        { $toDouble: '$value' },
                        {
                          //@ts-ignore
                          $cond: {
                            if: { $eq: ['$type', 'MARKET'] },
                            then: fee?.taker ?? 0,
                            else: fee?.maker,
                          },
                        },
                      ],
                    },
                    else: 0,
                  },
                },
              },
            },
          },
        ])
        this.handleDebug(`Stop getting orders for ${dealId}`)
        if (orders.status === StatusEnum.notok) {
          this.handleErrors(
            `Error getting orders: ${orders.reason}`,
            'compareBalances()',
            'reading orders',
            false,
            false,
            false,
          )
          return response
        }
        const buy = orders.data.result.find((o) => o.side === OrderSideEnum.buy)
        const sell = orders.data.result.find(
          (o) => o.side === OrderSideEnum.sell,
        )
        response.filledBase = deal.deal.initialBalances.base
        response.filledQuote = deal.deal.initialBalances.quote
        if (buy) {
          response.feeBase += buy.feeBase
          response.feeQuote += buy.feeQuote
          response.filledBase += buy.qty
          response.filledQuote -= buy.value
        }
        if (sell) {
          response.feeBase += sell.feeBase
          response.feeQuote += sell.feeQuote
          response.filledBase -= sell.qty
          response.filledQuote += sell.value
        }
        const balances = await withExchangeCaller('bot.compareBalances', () =>
          this.getBalancesFromExchange(),
        )
        if (!balances || balances.status === StatusEnum.notok) {
          this.handleErrors(
            `Error getting balances from exchange: ${balances?.reason}`,
            'compareBalances()',
            'reading balances',
            false,
            false,
            false,
          )
          return response
        }
        const findBase = balances.data.find(
          (b) => b.asset === deal.deal.symbol.baseAsset,
        )
        const findQuote = balances.data.find(
          (b) => b.asset === deal.deal.symbol.quoteAsset,
        )
        response.realBase = (findBase?.free ?? 0) + (findBase?.locked ?? 0)
        response.realQuote = (findQuote?.free ?? 0) + (findQuote?.locked ?? 0)
        const ed = await this.getExchangeInfo(deal.deal.symbol.symbol)
        const lastPrice = await this.getLatestPrice(deal.deal.symbol.symbol)
        if (this.isLong) {
          const diff =
            response.filledBase - response.feeBase - response.realBase
          response.diffBase = diff
          if (
            Math.abs(diff) > (ed?.baseAsset.minAmount ?? 0) &&
            Math.abs(diff) * lastPrice > (ed?.quoteAsset.minAmount ?? 0)
          ) {
            response.suggestedAction =
              diff > 0 ? BalancesAction.add : BalancesAction.reduce
          }
        }
        if (!this.isLong) {
          const diff =
            response.filledQuote - response.feeQuote - response.realQuote
          response.diffQuote = diff
          if (
            Math.abs(diff) > (ed?.quoteAsset.minAmount ?? 0) &&
            Math.abs(diff) / lastPrice > (ed?.baseAsset.minAmount ?? 0)
          ) {
            response.suggestedAction =
              diff > 0 ? BalancesAction.reduce : BalancesAction.add
          }
        }
        return response
      } catch (e) {
        this.handleErrors(
          `Catch in compareBalances: ${e}`,
          'compareBalances()',
          '',
          false,
          false,
          false,
        )
        return response
      }
    }

    @IdMute(
      mutex,
      (order: Order) =>
        `processRebalanceOrder${order.dealId}-${order.clientOrderId}`,
    )
    private async processRebalanceOrder(order: Order) {
      this.handleDebug(`Process rebalance order ${order.clientOrderId}`)
      const { dealId } = order
      if (!dealId) {
        this.handleWarn('DealId not found in processRebalanceOrder')
        return
      }
      const deal = this.getDeal(dealId)
      if (!deal) {
        this.handleWarn(`Deal ${dealId} not found in processRebalanceOrder`)
        return
      }
      const avgs = await this.avgPrice(dealId, dealId)
      let avgPrice = avgs.real
      avgPrice = isNaN(avgPrice) ? deal.deal.avgPrice : avgPrice
      deal.deal.avgPrice = avgPrice
      deal.deal.displayAvg = isNaN(avgs.display)
        ? deal.deal.displayAvg || deal.deal.avgPrice
        : avgs.display
      deal.deal.settings.avgPrice = deal.deal.avgPrice
      this.saveDeal(deal, {
        avgPrice: deal.deal.avgPrice,
        displayAvg: deal.deal.displayAvg,
        'settings.avgPrice': deal.deal.settings.avgPrice,
      })
    }

    @IdMute(mutex, (dealId: string) => `processRebalanceDeal${dealId}`)
    public async manageBalanceDiff(
      dealId: string,
      qty: number,
      side: OrderSideEnum,
    ) {
      this.handleDebug(`Manage balance diff for ${dealId}, ${qty}, ${side}`)
      if (this.futures) {
        this.handleDebug(`Futures bot. Skip manage balance diff`)
        return
      }
      try {
        const deal = this.getDeal(dealId)
        if (!deal) {
          this.handleWarn(`Deal ${dealId} not found in manageBalanceDiff`)
          return
        }
        const ed = await this.getExchangeInfo(deal.deal.symbol.symbol)
        if (!ed) {
          this.handleErrors(
            `Error getting exchange info for ${deal.deal.symbol.symbol}`,
            'manageBalanceDiff()',
            'reading exchange info',
            false,
            false,
            false,
          )
          return
        }
        const lastPrice = await this.getLatestPrice(deal.deal.symbol.symbol)
        if (!this.isLong) {
          qty = qty / lastPrice
        }
        qty = this.math.round(
          qty,
          await this.baseAssetPrecision(deal.deal.symbol.symbol),
        )
        const price = this.math.round(lastPrice, ed.priceAssetPrecision)
        const result = await this.sendGridToExchange(
          {
            number: 0,
            price,
            side,
            newClientOrderId: this.getOrderId(`GA-BAL`),
            qty,
            type: TypeOrderEnum.rebalance,
            dealId,
          },
          {
            dealId,
            type: 'MARKET',
          },
          ed,
        )
        if (result && result.status === 'FILLED') {
          this.processRebalanceOrder(result)
        }
      } catch (e) {
        this.handleErrors(
          `Catch in manageBalanceDiff: ${e}`,
          'manageBalanceDiff()',
          '',
          false,
          false,
          false,
        )
      }
    }
    override async afterDealUpdate(dealId: string) {
      this.updateBotDealStats(dealId)
    }
    private async findDiffCombo(
      newGrids: Grid[] | null,
      oldGrids: Grid[] | null,
      latestPrice: number,
      order?: Order,
      deal?: FullDeal<ExcludeDoc<ComboDealsSchema>>,
      ignoreQty = false,
    ) {
      const settings = await this.getAggregatedSettings(deal?.deal)
      if (settings.comboUseSmartGrids && latestPrice && !isNaN(latestPrice)) {
        const comboSmartGridsCount = parseFloat(
          settings.comboSmartGridsCount || '0',
        )
        if (comboSmartGridsCount && !isNaN(comboSmartGridsCount)) {
          const allMinigrids = this.getMinigridByDealId({
            dealId: deal?.deal._id,
          }).filter((m) => m.schema.status !== ComboMinigridStatusEnum.closed)
          const gridOrders = allMinigrids
            .map((m) => m.currentOrders)
            .flat()
            .map((g) => ({
              ...g,
              newClientOrderId: this.getOrderId(`CMB-GR`),
            }))
          const orders = [...gridOrders].sort(
            (a, b) =>
              Math.abs(latestPrice - a.price) - Math.abs(latestPrice - b.price),
          )
          let updatedGrids = orders.slice(0, comboSmartGridsCount)
          const sells = updatedGrids.filter(
            (g) => g.side === OrderSideEnum.sell,
          )
          const buys = updatedGrids.filter((g) => g.side === OrderSideEnum.buy)
          if (
            ((!sells.length && buys.length > 1) ||
              (!buys.length && sells.length > 1)) &&
            updatedGrids.length > 1
          ) {
            this.handleDebug(
              `Diff in combo orders | Sells ${sells.length}, buys ${buys.length}`,
            )
            const closest = !sells.length
              ? orders.find((o) => o.side === OrderSideEnum.sell)
              : orders.find((o) => o.side === OrderSideEnum.buy)
            if (closest) {
              this.handleDebug(
                `Diff in combo orders | Replace with closest ${closest.newClientOrderId} ${closest.price} ${closest.qty} ${closest.side}`,
              )
              updatedGrids = updatedGrids.slice(0, updatedGrids.length - 1)
              updatedGrids.push(closest)
            }
          }
          const prev = (oldGrids ?? []).filter(
            (g) => g.type === TypeOrderEnum.dealGrid,
          )
          return this.findDiff(
            [
              ...updatedGrids,
              ...(newGrids ?? []).filter(
                (g) => g.type !== TypeOrderEnum.dealGrid,
              ),
            ],
            [
              ...prev,
              ...this.getOrdersByStatusAndDealId({
                status: ['NEW', 'PARTIALLY_FILLED', 'FILLED'],
                dealId: deal?.deal._id,
              })
                .filter(
                  (o) =>
                    (o.status === 'NEW' ||
                      o.status === 'PARTIALLY_FILLED' ||
                      (order?.typeOrder === TypeOrderEnum.dealGrid &&
                        order &&
                        o.status === 'FILLED' &&
                        o.updateTime > order.updateTime &&
                        o.clientOrderId !== order.clientOrderId)) &&
                    o.typeOrder !== TypeOrderEnum.br,
                )
                .map((o) => this.mapOrderToGrid(o)),
            ],
            ignoreQty,
          )
        }
      }
      return this.findDiff(newGrids, oldGrids, ignoreQty)
    }

    @IdMute(
      mutex,
      (botId: string, order: Order) => `${botId}update${order.dealId}`,
    )
    override async updateDeal(_botId: string, order: Order) {
      const _id = this.startMethod('updateDeal')
      this.ordersInBetweenUpdates.delete(order.clientOrderId)
      const price = parseFloat(order.price)
      const qty = parseFloat(order.executedQty)
      const { dealId } = order
      const findDeal = this.getDeal(dealId)
      if (
        findDeal &&
        dealId &&
        this.orders &&
        findDeal.deal.status === DCADealStatusEnum.open
      ) {
        findDeal.deal.lastPrice = parseFloat(order.price)
        this.handleDebug(
          `Deal ${dealId} balances before ${findDeal.deal.currentBalances.base} base, ${findDeal.deal.currentBalances.quote} quote`,
        )
        findDeal.deal.currentBalances = {
          base:
            findDeal.deal.currentBalances.base +
            qty * (order.side === OrderSideEnum.buy ? 1 : -1),
          quote:
            findDeal.deal.currentBalances.quote +
            qty * price * (order.side === OrderSideEnum.sell ? 1 : -1),
        }
        this.handleDebug(
          `Deal ${dealId} balances after ${findDeal.deal.currentBalances.base} base, ${findDeal.deal.currentBalances.quote} quote`,
        )
        findDeal.deal.updateTime = order.updateTime

        this.handleLog(`Regular order FILLED ${order.clientOrderId}`)
        const avgs = await this.avgPrice(dealId, dealId)
        let avgPrice = avgs.real
        avgPrice = isNaN(avgPrice) ? findDeal.deal.avgPrice : avgPrice
        findDeal.deal.avgPrice = avgPrice
        findDeal.deal.displayAvg = isNaN(avgs.display)
          ? findDeal.deal.displayAvg || findDeal.deal.avgPrice
          : avgs.display
        findDeal.deal.settings.avgPrice = findDeal.deal.avgPrice
        findDeal.deal.levels.complete = Math.max(
          findDeal.deal.levels.complete,
          order.dcaLevel ? order.dcaLevel : findDeal.deal.levels.complete + 1,
        )
        if (findDeal.deal.levels.complete > findDeal.deal.levels.all) {
          findDeal.deal.levels.all = findDeal.deal.levels.complete
        }
        findDeal.previousOrders = findDeal.currentOrders
        const lowestLevel = await this.getDealLowestlevel(dealId)
        // Never lowered by a fill. When several levels fill in one burst they
        // are booked out of level order and before their minigrids exist, so a
        // shallower fill booked after a deeper one would otherwise drop the
        // deal back below the deeper level and re-place it. Only closeMinigrid
        // re-opens a level.
        const filledFloor = findDeal.deal.lastFilledLevel ?? 0
        if (lowestLevel && !isNaN(lowestLevel)) {
          findDeal.deal.lastFilledLevel = Math.max(
            filledFloor,
            lowestLevel,
            order.dcaLevel ?? findDeal.deal.levels.complete,
          )
          findDeal.deal.levels.complete = Math.max(
            findDeal.deal.levels.complete,
            findDeal.deal.lastFilledLevel ?? findDeal.deal.levels.complete,
          )
        } else {
          findDeal.deal.lastFilledLevel = Math.max(
            filledFloor,
            order.dcaLevel ? order.dcaLevel : findDeal.deal.levels.complete,
          )
        }
        findDeal.currentOrders = await this.createCurrentDealOrders(
          findDeal.deal.symbol.symbol,
          price,
          findDeal.initialOrders,
          findDeal.deal.settings.avgPrice || findDeal.deal.avgPrice,
          findDeal.deal.initialPrice,
          findDeal.deal._id,
          false,
          findDeal.deal,
          false,
        )
        findDeal.deal.allowBaseProcess = false
        this.handleDebug(
          `Avg price ${findDeal.deal.avgPrice} @ ${findDeal.deal.symbol.baseAsset} / ${findDeal.deal.symbol.quoteAsset}`,
        )
        findDeal.deal.fullFee = await this.getCommDeal(findDeal.deal)
        this.saveDeal(findDeal, {
          avgPrice: findDeal.deal.avgPrice,
          displayAvg: findDeal.deal.displayAvg,
          'settings.avgPrice': findDeal.deal.settings.avgPrice,
          currentBalances: findDeal.deal.currentBalances,
          updateTime: findDeal.deal.updateTime,
          levels: findDeal.deal.levels,
          lastPrice: findDeal.deal.lastPrice,
          lastFilledLevel: findDeal.deal.lastFilledLevel,
          allowBaseProcess: findDeal.deal.allowBaseProcess,
          fullFee: findDeal.deal.fullFee,
        }).then(() => {
          this.updateUsage(dealId, false, false, true).then(async () => {
            const d = this.getDeal(dealId)
            if (d) {
              await this.checkDealSlMethods(d)
            }
            this.checkDealsPriceExtremum()
          })
          this.updateBotDealStats(dealId)
          this.updateAssets(dealId)
          // The user-facing DCA-order number — see the DCA call site. Uses
          // `nextLadderLevel` so an add-funds fill, which increments the same
          // counter, does not shift every later alert by one.
          this.sendDcaOrderFilledAlert(
            findDeal.deal,
            order,
            nextLadderLevel(findDeal.deal) - 1,
          )
        })

        const gridOrders = await this.createMinigrid(
          findDeal.deal,
          order,
          false,
        )
        if (!gridOrders) {
          this.handleWarn(
            `Grid orders not created ${findDeal.deal._id} ${order.clientOrderId}`,
          )
        }
        const orders = [...findDeal.currentOrders, ...(gridOrders ?? [])]
        await this.placeOrders(
          this.botId,
          order.symbol,
          dealId,
          await this.findDiffCombo(
            orders.filter((o) => !o.hide),
            findDeal.previousOrders.filter((o) => !o.hide),
            +order.price,
            order,
            findDeal,
          ),
        )
        this.updateDealLastPrices(this.botId)
        this.autoRebalancing(this.botId, dealId)
      } else if (
        dealId &&
        order.botId === this.botId &&
        (!findDeal || findDeal.deal.status === DCADealStatusEnum.closed)
      ) {
        // Spec 334: what the order executed, not its planned size. A DCA
        // order the close cancelled part-filled lands here too.
        await this.sellRemainder(
          dealId,
          executedFillQty(order),
          +order.price,
          false,
          findDeal,
        )
      }
      this.endMethod(_id)
    }
    private isLastMinigridOrder(
      time: number,
      price: number,
      side: OrderSideEnum,
      minigridId: string,
    ): boolean {
      let lastOrder = this.lastMinigridOrder.get(minigridId) ?? {
        price: 0,
        time: 0,
        side: OrderSideEnum.buy,
      }
      let result = false
      if (lastOrder.price === 0) {
        lastOrder = {
          time,
          price,
          side,
        }
        result = true
      } else {
        if (side === lastOrder.side && side === OrderSideEnum.sell) {
          if (price > lastOrder.price) {
            lastOrder = {
              time,
              price,
              side,
            }
            result = true
          }
        } else if (side === lastOrder.side && side === OrderSideEnum.buy) {
          if (price < lastOrder.price) {
            lastOrder = {
              time,
              price,
              side,
            }
            result = true
          }
        } else if (side !== lastOrder.side) {
          lastOrder = {
            time,
            price,
            side,
          }
          result = true
        }
      }
      this.lastMinigridOrder.set(minigridId, lastOrder)
      return result
    }
    override async processNewOrder(order: Order) {
      const minigrid = this.getMinigrid(order.minigridId)

      if (minigrid?.schema.status === ComboMinigridStatusEnum.closed) {
        this.cancelOrderOnExchange(order)
      }
    }

    @IdMute(mutex, (dealId) => `updateUsage${dealId}`)
    override async updateUsage(
      dealId: string,
      reset = false,
      noBotUsage = false,
      sendAlert = false,
    ) {
      const runBot = () => {
        if (!noBotUsage) {
          this.calculateBotUsage(this.botId)
        }
      }
      const findDeal = this.getDeal(dealId)
      if (this.data && findDeal) {
        const long = this.isLong
        const leverage = await this.getLeverageMultipler(findDeal.deal)
        const bo = this.findBaseOrderByDeal(findDeal.deal._id)
        const regular = findDeal.initialOrders.filter(
          (o) => o.type === TypeOrderEnum.dealRegular,
        )

        const boQty = +(bo?.executedQty ?? '0') || +(bo?.origQty ?? '0') || 0
        const boPrice = +(bo?.price ?? '0') || 0
        // Main-app spec 047: added funds widen the deal's commitment and
        // reduced funds narrow it. The unfilled levels already carry their
        // share through `sizes.fundsDca`; these are the position's share.
        const fundsBase =
          (findDeal.deal.funds ?? []).reduce((acc, f) => acc + f.qty, 0) -
          (findDeal.deal.reduceFunds ?? []).reduce((acc, f) => acc + f.qty, 0)
        const fundsQuote =
          (findDeal.deal.funds ?? []).reduce(
            (acc, f) => acc + f.qty * f.price,
            0,
          ) -
          (findDeal.deal.reduceFunds ?? []).reduce(
            (acc, f) => acc + f.qty * f.price,
            0,
          )
        // Filled levels' re-placement sizes are in the ladder but not in the
        // commitment: the funds above already hold them.
        const held = heldOffsetTotals(
          regular,
          findDeal.deal.sizes?.fundsDcaHeld,
        )
        const totalBase = Math.max(
          regular.reduce((acc, g) => acc + g.qty, 0) +
            boQty +
            fundsBase -
            held.base,
          0,
        )
        const totalQuote = Math.max(
          regular.reduce((acc, g) => acc + g.qty * g.price, 0) +
            boQty * boPrice +
            fundsQuote -
            held.quote,
          0,
        )
        const base = (await this.profitBase(findDeal.deal))
          ? findDeal.deal.profit.total
          : 0

        const quote = !(await this.profitBase(findDeal.deal))
          ? findDeal.deal.profit.total
          : 0

        const hiddenDCA = findDeal.initialOrders.filter(
          (o) => o.type === TypeOrderEnum.dealRegular && o.hide,
        )
        const hiddenBase = hiddenDCA.reduce((acc, g) => acc + g.qty, 0) + boQty
        const hiddenQuote =
          hiddenDCA.reduce((acc, g) => acc + g.qty * g.price, 0) +
          boQty * boPrice

        const rate = await this.getUsdRate(
          findDeal.deal.symbol.symbol,
          this.futures
            ? this.coinm
              ? 'base'
              : 'quote'
            : long
              ? 'quote'
              : 'base',
        )
        const maxBase =
          (this.futures ? (this.coinm ? totalBase : 0) : long ? 0 : totalBase) /
          leverage
        const maxQuote =
          (this.futures
            ? this.coinm
              ? 0
              : totalQuote
            : long
              ? totalQuote
              : 0) / leverage
        const currentBase =
          (!reset
            ? this.futures
              ? this.coinm
                ? long
                  ? findDeal.deal.currentBalances.base
                  : Math.max(
                      findDeal.deal.initialBalances.base -
                        (findDeal.deal.currentBalances.base - base),
                      hiddenBase,
                    )
                : 0
              : long
                ? 0
                : Math.max(
                    findDeal.deal.initialBalances.base -
                      (findDeal.deal.currentBalances.base - base),
                    hiddenBase,
                  )
            : 0) / leverage
        const currentQuote =
          (!reset
            ? this.futures
              ? this.coinm
                ? 0
                : !long
                  ? findDeal.deal.currentBalances.quote
                  : Math.max(
                      findDeal.deal.initialBalances.quote -
                        (findDeal.deal.currentBalances.quote - quote),
                      hiddenQuote,
                    )
              : long
                ? Math.max(
                    findDeal.deal.initialBalances.quote -
                      (findDeal.deal.currentBalances.quote - quote),
                    hiddenQuote,
                  )
                : 0
            : 0) / leverage
        const maxUsd = this.futures
          ? this.coinm
            ? maxBase * rate
            : maxQuote * rate
          : long
            ? maxQuote * rate
            : maxBase * rate
        const currentUsd = this.futures
          ? this.coinm
            ? currentBase * rate
            : currentQuote * rate
          : long
            ? currentQuote * rate
            : currentBase * rate
        if (sendAlert) {
          this.sendEightyAlert(findDeal)
          await this.sendHundredAlert(findDeal)
        }
        let relative = currentUsd / maxUsd
        if (isNaN(relative) || !isFinite(relative)) {
          relative = 0
        }
        findDeal.deal.usage = {
          max: {
            base: maxBase,
            quote: maxQuote,
          },
          current: {
            base: currentBase,
            quote: currentQuote,
          },
          maxUsd,
          currentUsd: currentUsd,
          relative: relative,
        }
        if (findDeal.deal.usage.current.base > findDeal.deal.usage.max.base) {
          findDeal.deal.usage.max.base = findDeal.deal.usage.current.base
        }
        if (findDeal.deal.usage.current.quote > findDeal.deal.usage.max.quote) {
          findDeal.deal.usage.max.quote = findDeal.deal.usage.current.quote
        }
        const costValue =
          this.futures && findDeal.deal.status === DCADealStatusEnum.closed
            ? this.coinm
              ? findDeal.deal.usage.current.base *
                findDeal.deal.avgPrice *
                leverage
              : findDeal.deal.usage.current.quote * leverage
            : Math.max(
                (this.futures
                  ? this.coinm
                    ? findDeal.deal.usage.current.base * findDeal.deal.avgPrice
                    : findDeal.deal.usage.current.quote
                  : long
                    ? findDeal.deal.usage.current.quote
                    : findDeal.deal.usage.current.base) * leverage,
                0,
              )
        const sizeValue =
          this.futures && !this.coinm
            ? findDeal.deal.status === DCADealStatusEnum.closed
              ? // Keep whatever the position last measured. `closeDeal` pins
                // the real closed quantity here; back-deriving it from usage
                // put a different quantity in the same field depending on
                // whether a usage update happened to land after the status
                // flipped, so the column silently changed meaning at close.
                (findDeal.deal.size ?? 0)
              : long
                ? findDeal.deal.currentBalances.base
                : findDeal.deal.initialBalances.base -
                  findDeal.deal.currentBalances.base
            : Math.max(
                (this.futures
                  ? this.coinm
                    ? findDeal.deal.usage.current.base
                    : findDeal.deal.usage.current.quote
                  : long
                    ? findDeal.deal.usage.current.quote
                    : findDeal.deal.usage.current.base) * leverage,
                0,
              )
        const costMultiplier = this.futures
          ? 1
          : long
            ? 1
            : findDeal.deal.avgPrice
        const sizeDenominator = this.futures
          ? 1
          : long
            ? findDeal.deal.avgPrice
            : 1
        let s = sizeValue / sizeDenominator
        s = isNaN(s) ? 0 : isFinite(s) ? s : 0
        let c = costValue * costMultiplier
        c = isNaN(c) ? 0 : c
        this.saveDeal(findDeal, {
          usage: findDeal.deal.usage,
          size: s,
          cost: c / leverage,
          value: c,
        }).then(runBot)
      }
      if (!findDeal && reset) {
        runBot()
      }
    }
    override async processCanceledOrder(
      order: Order,
      _updateTime: number,
      _expired: boolean,
    ): Promise<void> {
      if (order.dealId && (order.addFundsId || order.reduceFundsId)) {
        // Main-app spec 047. A part that executed is booked like a fill and
        // scales the deal by what it got; nothing executed scales nothing.
        this.comboFundsSettled.add(
          (order.addFundsId || order.reduceFundsId) as string,
        )
        const executed = +order.executedQty
        if (Number.isFinite(executed) && executed > 0 && order.updateTime > 0) {
          await this.bookComboFunds(order)
        } else {
          await this.dropCanceledComboFunds(order)
        }
        return
      }
      if (order.typeOrder === TypeOrderEnum.dealStart) {
        // A Combo entry is a MARKET order and arms no base-order timer, so this
        // callback is the only report of a venue cancel. One that ended part
        // filled is a position the account holds: open the deal on it, exactly
        // as the DCA callback does. Spec 101 §4.1.
        this.noteRepositionCancelReport(order)
        if (
          order.dealId &&
          shouldSettlePartialBaseEntry({
            orderStatus: order.status,
            dealStatus: this.getDeal(order.dealId)?.deal.status,
            executedQty: order.executedQty,
            updateTime: order.updateTime,
            hasPendingCheck: this.dealTimersMap.has(order.dealId),
          })
        ) {
          await this.settlePartialBaseEntry(order, order.dealId)
        } else if (this.unsettledBaseEntries?.has(order.clientOrderId)) {
          // A reposition held the re-placement for this answer. Spec 350 §4.3.
          this.replaceHeldBaseEntry(order)
        } else {
          this.checkUnfilledBaseEntryCancel(order)
        }
        return
      }
      // Spec `249`: a LIMIT remainder sweep of a closed deal, cancelled.
      if (await this.retryCanceledLimitRemainderSweep(order)) {
        return
      }
      // Main-app spec 242: the order of a running limit close, lost to the venue.
      if (this.armLostClose(order)) {
        return
      }
      if (order.typeOrder !== TypeOrderEnum.dealGrid) {
        return
      }
      // A cancel this bot issued is not a hole in the ladder. Smart Grids
      // cancels the levels furthest from the price on purpose and re-places
      // them from `currentOrders` when the price comes back; pruning them here
      // erased them for the life of the minigrid, and a position whose sells
      // were trimmed while a lower minigrid traded was left with no sell order
      // at all. Every other cancel the bot issues (re-placement, minigrid or
      // deal close) rebuilds or removes the ladder itself. Spec 130.
      if (this.isOwnCancel(order.clientOrderId)) {
        return
      }
      // `CANCELED` and `EXPIRED` are the same fact — the level is off the book
      // — and the side it sat on does not change that. Until spec 077 this ran
      // only for `EXPIRED`, and then only for the side that closes the
      // position, so on a long bot a cancelled BUY stayed on the ladder for the
      // life of the minigrid. `currentOrders` is the only input to `grids` and,
      // through `updateAssets`, to `deal.assets.used`, so every such cancel
      // permanently overstated the quote the deal has reserved — and the deal,
      // believing the funds were spoken for, could never re-place the levels
      // into the hole the cancels left.
      const price = +order.origPrice
      const qty = +order.origQty
      // The ladder is matched by LEVEL, not by client order id: it is
      // regenerated wholesale on every fill and every entry is handed a fresh
      // `newClientOrderId`, so the id on an entry is not the id of the order
      // resting at it. A cancel that arrives after the engine has already
      // re-placed that level must therefore leave it alone. `processOrderQueue`
      // deletes the cancelled row from the live-order index before calling us,
      // so anything still found here is a different, live order. Spec 077 §4.2.
      const stillResting = this.getOrdersByStatusAndDealId({
        dealId: order.dealId,
        status: ['NEW', 'PARTIALLY_FILLED'],
      }).some(
        (o) =>
          o.typeOrder === TypeOrderEnum.dealGrid &&
          o.minigridId === order.minigridId &&
          o.side === order.side &&
          +o.origPrice === price &&
          +o.origQty === qty,
      )
      if (stillResting) {
        return
      }
      // Grid levels of THIS minigrid only: the deal-side ladder carries
      // `dealRegular` DCA orders, and one of those at the same price is not
      // this order. Spec 077 §4.3.
      const isCanceledLevel = (o: Grid) =>
        o.type === TypeOrderEnum.dealGrid &&
        o.minigridId === order.minigridId &&
        o.price === price &&
        o.qty === qty &&
        o.side === order.side
      const findMinigrid = this.getMinigrid(order.minigridId)
      // Only an order the venue refused as it was placed leaves the ladder. A
      // level that rested and was then cancelled on the venue (its cancel-all,
      // or the user on the exchange) is still part of the ladder: pruning it
      // left a minigrid whose levels were all cancelled with none at all,
      // holding what it bought with nothing to sell it back. It stays, and
      // `MainBot.noteVenueCancel` places it again through
      // {@link ComboBot#replaceVenueCanceled}. Spec 179, spec 247.
      if (wasRestingWhenCanceled(order)) {
        return
      }
      let pruned = false
      if (findMinigrid) {
        const remaining = findMinigrid.currentOrders.filter(
          (o) => !isCanceledLevel(o),
        )
        if (remaining.length !== findMinigrid.currentOrders.length) {
          pruned = true
          findMinigrid.currentOrders = remaining
          // The same three the fill path rewrites off a regenerated ladder;
          // without them the level counts keep the cancelled orders. Spec 077
          // §4.4.
          const currentBalances = this.calculateMinigridBalances(remaining)
          findMinigrid.schema.currentBalances = currentBalances
          findMinigrid.schema.assets = {
            used: currentBalances,
            required: currentBalances,
          }
          findMinigrid.schema.grids = {
            buy: remaining.filter((g) => g.side === OrderSideEnum.buy).length,
            sell: remaining.filter((g) => g.side === OrderSideEnum.sell).length,
          }
          this.setMinigrid(findMinigrid)
          await this.saveMinigrid(findMinigrid, {
            currentBalances: findMinigrid.schema.currentBalances,
            assets: findMinigrid.schema.assets,
            grids: findMinigrid.schema.grids,
          })
        }
      }
      const findDeal = this.getDeal(order.dealId)
      if (findDeal) {
        const remaining = findDeal.currentOrders.filter(
          (o) => !isCanceledLevel(o),
        )
        if (remaining.length !== findDeal.currentOrders.length) {
          pruned = true
          findDeal.currentOrders = remaining
          this.saveDeal(findDeal)
        }
      }
      if (pruned && order.dealId) {
        // `used` is derived from the minigrids' ladders — this is the line that
        // gives the deal its funds back. Only when something actually left a
        // ladder: a close sweep cancels every resting order in turn, and this
        // is the expensive part of the method. Spec 077 §4.4.
        await this.updateAssets(order.dealId)
      }
    }

    /**
     * Combo grid levels are placed back when the venue cancels them after
     * they rested, on top of the DCA orders the DCA engine opts in.
     * Spec 179, spec 247.
     */
    protected override replacesVenueCancel(order: Order): boolean {
      return (
        (order.typeOrder === TypeOrderEnum.dealGrid && !!order.dealId) ||
        super.replacesVenueCancel(order)
      )
    }

    /**
     * Send a venue-cancelled grid level again when its minigrid still has it,
     * the deal is open and the minigrid is not closed. Matched by LEVEL
     * (minigrid, side, price, qty), not client order id: the ladder is
     * regenerated with fresh ids on every fill. Skipped when an order already
     * rests at that level. DCA orders go to the DCA engine. Spec 179 §4,
     * spec 247.
     */
    protected override async replaceVenueCanceled(
      order: Order,
    ): Promise<boolean> {
      if (order.typeOrder !== TypeOrderEnum.dealGrid) {
        return super.replaceVenueCanceled(order)
      }
      const price = +order.origPrice
      const qty = +order.origQty
      const stillResting = this.getOrdersByStatusAndDealId({
        dealId: order.dealId,
        status: ['NEW', 'PARTIALLY_FILLED'],
      }).some(
        (o) =>
          o.typeOrder === TypeOrderEnum.dealGrid &&
          o.minigridId === order.minigridId &&
          o.side === order.side &&
          +o.origPrice === price &&
          +o.origQty === qty,
      )
      if (stillResting) {
        return false
      }
      const findMinigrid = this.getMinigrid(order.minigridId)
      const level = findMinigrid?.currentOrders.find(
        (o) =>
          o.type === TypeOrderEnum.dealGrid &&
          o.minigridId === order.minigridId &&
          o.price === price &&
          o.qty === qty &&
          o.side === order.side,
      )
      const deal = this.getDeal(order.dealId)
      if (
        !level ||
        !deal ||
        deal.deal.status !== DCADealStatusEnum.open ||
        deal.closeBySl ||
        deal.closeByTp ||
        findMinigrid?.schema.status === ComboMinigridStatusEnum.closed
      ) {
        // The level is not wanted any more, so it is not stuck either: a
        // balance-refused level the ladder has since moved off must not keep
        // the bot in `error` (spec 246 §4.6). Spec 396.
        this.clearGridOrderStuck(order)
        return false
      }
      this.handleLog(
        `Grid order ${order.clientOrderId} was refused or cancelled on the exchange, placing ${level.side} ${level.price} again`,
      )
      await this.placeOrders(
        this.botId,
        deal.deal.symbol.symbol,
        deal.deal._id,
        {
          new: [{ ...level, newClientOrderId: this.getOrderId('CMB-GR') }],
          cancel: [],
        },
      )
      if (this.isHeldOverHoldings(level)) {
        // Held on purpose ({@link fitExitsToHoldings}): not refused any more.
        this.clearGridOrderStuck(order)
        this.settledWithoutPlacing(order)
        return false
      }
      return true
    }

    /** Spec `516`. A grid that sells the position of a long, buys back a short. */
    protected override isClosingOrder(order: Order): boolean {
      return (
        super.isClosingOrder(order) ||
        (order.typeOrder === TypeOrderEnum.dealGrid &&
          !order.reduceFundsId &&
          order.side === (this.isLong ? OrderSideEnum.sell : OrderSideEnum.buy))
      )
    }
    /** Spec `516`. A grid fill's profit is booked with its transaction. */
    protected override async closingFillBooked(order: Order): Promise<boolean> {
      if (order.typeOrder !== TypeOrderEnum.dealGrid) {
        return false
      }
      const read = await this.transactionsDb.countData({
        index: order.clientOrderId,
      })
      return read.status === StatusEnum.ok && !!read.data.result
    }
    /**
     * Spec `516`. A grid exit whose deal was canceled before its fill was
     * reported: there is no deal or ladder left in memory to book it on.
     */
    private async isExitOfCanceledDeal(order: Order): Promise<boolean> {
      const { dealId } = order
      if (!dealId || !this.isClosingOrder(order)) {
        return false
      }
      if (this.cancelEventPending?.has(dealId)) {
        return true
      }
      if (this.getDeal(dealId)) {
        return false
      }
      const stored = await this.dealsDb.readData({ _id: dealId })
      return stored.data?.result?.status === DCADealStatusEnum.canceled
    }
    @IdMute(mutex, (order: Order) => `${order.botId}update${order.dealId}`)
    private async updateMinigrid(order: Order) {
      const _id = this.startMethod('updateMinigrid')
      if (await this.isExitOfCanceledDeal(order)) {
        await this.bookFillAfterCancel(this.botId, `${order.dealId}`, order)
        this.endMethod(_id)
        return
      }
      const minigrid = this.getMinigrid(order.minigridId)

      if (!minigrid) {
        this.handleWarn(
          `Cannot find minigrid for ${order.minigridId} ${order.clientOrderId}`,
        )
        const findInDb = await this.minigridDb.readData({
          _id: order.minigridId,
        })
        if (findInDb.data?.result) {
          this.handleLog(
            `Found minigrid in db for ${order.minigridId} ${order.clientOrderId}, status: ${findInDb.data.result.status}`,
          )
        }
        if (findInDb.data?.result.status === ComboMinigridStatusEnum.closed) {
          this.handleLog(
            `Minigrid is closed, checking for deal ${order.dealId}`,
          )
          const dealInDb = await this.dealsDb.readData({
            _id: order.dealId,
          })
          if (dealInDb.data?.result) {
            this.handleLog(
              `Found deal in db for ${order.dealId}, status: ${dealInDb.data.result.status}`,
            )
            if (dealInDb.data.result.status === DCADealStatusEnum.closed) {
              this.handleLog(`Deal is closed, sell remainder`)
              await this.sellLateGridFill(
                `${dealInDb.data.result._id}`,
                order,
                {
                  deal: {
                    ...dealInDb.data.result,
                    _id: `${dealInDb.data.result._id}`,
                  },
                  initialOrders: [],
                  currentOrders: [],
                  previousOrders: [],
                  closeBySl: false,
                  notCheckSl: false,
                  closeByTp: false,
                },
                false,
              )
            }
          }
        }
        this.endMethod(_id)
        return
      }
      this.handleLog(
        `Update minigrid ${order.minigridId} ${order.clientOrderId}`,
      )
      this.takeComboGridFill(order.clientOrderId)
      const { dealId } = minigrid.schema
      let deal = this.getDeal(dealId)
      const settings = await this.getAggregatedSettings(deal?.deal)
      const pair = minigrid.schema.symbol.symbol
      const tr = await this.createTransaction(order, minigrid)
      if (!tr) {
        this.handleWarn(
          `Cannot create transaction for ${order.minigridId} ${order.clientOrderId}`,
        )
      }
      let toPlace: { new: Grid[]; cancel: Grid[] } = { new: [], cancel: [] }

      const total = (await this.profitBase(deal?.deal))
        ? (tr?.profitBase ?? 0)
        : (tr?.profitQuote ?? 0)
      const totalUsd = tr?.profitUsdt ?? 0
      minigrid.schema.transactions.buy += order.side === 'BUY' ? 1 : 0
      minigrid.schema.transactions.sell += order.side === 'SELL' ? 1 : 0
      minigrid.schema.profit.total += total
      minigrid.schema.profit.totalUsd += totalUsd
      minigrid.schema.profit.pureBase =
        (minigrid.schema.profit.pureBase ?? 0) + (tr?.profitPureBase ?? 0)
      minigrid.schema.profit.pureQuote =
        (minigrid.schema.profit.pureQuote ?? 0) + (tr?.profitPureQuote ?? 0)
      minigrid.schema.feePaid = {
        base: (minigrid.schema.feePaid?.base ?? 0) + (tr?.pureFeeBase ?? 0),
        quote: (minigrid.schema.feePaid?.quote ?? 0) + (tr?.pureFeeQuote ?? 0),
      }
      // Spec 014 §2.1/§4 Q2: mirrored onto both the minigrid and the owning
      // deal, the same way feePaid already is above. Off-pair USD moves
      // totalUsd only (§2.2) — total/pureBase/pureQuote already added above
      // are unaffected.
      for (const leg of tr?.feeLegs ?? []) {
        minigrid.schema.feeByAsset = accrueFeeLedger(
          minigrid.schema.feeByAsset,
          leg.asset,
          leg.amount,
          leg.usdRate,
        )
      }
      minigrid.schema.profit.totalUsd -= tr?.offPairFeeUsd ?? 0

      // The ladder as this fill finds it (spec 336).
      const cursor = {
        price: minigrid.schema.lastPrice,
        side: minigrid.schema.lastSide,
        time: +(minigrid.schema.updateTime ?? 0) || 0,
      }
      minigrid.schema.updateTime = order.updateTime
      if (deal) {
        deal.deal.profit.total += total
        deal.deal.profit.totalUsd += totalUsd
        deal.deal.profit.gridProfit = deal.deal.profit.total
        deal.deal.profit.gridProfitUsd = deal.deal.profit.totalUsd

        deal.deal.profit.pureBase =
          (deal.deal.profit.pureBase ?? 0) + (tr?.profitPureBase ?? 0)
        deal.deal.profit.pureQuote =
          (deal.deal.profit.pureQuote ?? 0) + (tr?.profitPureQuote ?? 0)
        deal.deal.feePaid = {
          base: (deal.deal.feePaid?.base ?? 0) + (tr?.pureFeeBase ?? 0),
          quote: (deal.deal.feePaid?.quote ?? 0) + (tr?.pureFeeQuote ?? 0),
        }
        for (const leg of tr?.feeLegs ?? []) {
          deal.deal.feeByAsset = accrueFeeLedger(
            deal.deal.feeByAsset,
            leg.asset,
            leg.amount,
            leg.usdRate,
          )
        }
        deal.deal.profit.totalUsd -= tr?.offPairFeeUsd ?? 0
        deal.deal.transactions = {
          buy:
            (deal.deal.transactions?.buy ?? 0) + (order.side === 'BUY' ? 1 : 0),
          sell:
            (deal.deal.transactions?.sell ?? 0) +
            (order.side === 'SELL' ? 1 : 0),
        }

        const avgs = await this.avgPrice(dealId, dealId)
        let avgPrice = avgs.real
        avgPrice = isNaN(avgPrice) ? deal.deal.avgPrice : avgPrice
        deal.deal.avgPrice = avgPrice
        deal.deal.displayAvg = isNaN(avgs.display)
          ? deal.deal.displayAvg || deal.deal.displayAvg
          : avgs.display
        deal.deal.settings.avgPrice = deal.deal.avgPrice
        deal.deal.fullFee = await this.getCommDeal(deal.deal)
        deal.deal.updateTime = minigrid.schema.updateTime
        this.saveDeal(deal, {
          profit: deal.deal.profit,
          avgPrice: deal.deal.avgPrice,
          'settings.avgPrice': deal.deal.settings.avgPrice,
          displayAvg: deal.deal.displayAvg,
          feePaid: deal.deal.feePaid,
          feeByAsset: deal.deal.feeByAsset,
          transactions: deal.deal.transactions,
          fullFee: deal.deal.fullFee,
          updateTime: deal.deal.updateTime,
        })
      }
      const side = order.side === 'BUY' ? OrderSideEnum.buy : OrderSideEnum.sell
      const rebuildAt = async (
        lastPrice: number,
        lastSide: OrderSideEnum = side,
      ): Promise<Grid[]> =>
        (
          (await this.generateGridsOnPrice(
            {
              pair,
              initialGrids: minigrid.initialGrids,
              lowPrice: minigrid.schema.settings.lowPrice,
              topPrice: minigrid.schema.settings.topPrice,
              levels: minigrid.schema.settings.levels,
              updatedBudget: true,
              _budget: minigrid.schema.settings.budget,
              _lastPrice: lastPrice,
              _initialPriceStart: minigrid.schema.initialPrice,
              _side: lastSide,
              all: true,
              profitCurrency: settings.futures
                ? 'quote'
                : (settings.profitCurrency ?? 'quote'),
              orderFixedIn: settings.futures
                ? settings.coinm
                  ? ('quote' as const)
                  : ('base' as const)
                : settings.profitCurrency === 'quote'
                  ? ('base' as const)
                  : ('quote' as const),
            },
            !this.isLong,
            this.data?.settings.newBalance,
            this.feeOrder,
            deal?.deal.tags?.includes('newSell'),
          )) ?? []
        ).map((g) => ({
          ...g,
          newClientOrderId: this.getOrderId(`CMB-GR`),
          dealId,
          type: TypeOrderEnum.dealGrid,
          minigridId: minigrid.schema._id,
        }))
      let grids: Grid[] = await rebuildAt(+order.origPrice)
      /** Where the ladder's empty level is recorded as sitting after this fill. */
      let anchorPrice = +order.origPrice

      let prev = minigrid.currentOrders
      const isLatest = this.isLastMinigridOrder(
        order.updateTime,
        +order.origPrice,
        side,
        minigrid.schema._id,
      )
      if (isLatest) {
        // Spec `116`: orders placed after this fill were not on the book when
        // its price traded, so the rebuild must not count them as filled.
        // Spec `336`: neither must it count levels that were never sent.
        const level = reanchorLevelAfterFill({
          rebuilt: grids,
          levels: minigrid.initialGrids,
          resting: this.getOrdersByStatusAndDealId({
            status: ['NEW', 'PARTIALLY_FILLED'],
            dealId,
          })
            .filter(
              (o) =>
                o.minigridId === minigrid.schema._id &&
                o.typeOrder === TypeOrderEnum.dealGrid &&
                o.clientOrderId !== order.clientOrderId,
            )
            .map((o) => ({
              side: o.side === 'BUY' ? OrderSideEnum.buy : OrderSideEnum.sell,
              price: +(o.origPrice || o.price),
              placedAt: o.transactTime,
            })),
          side,
          filledAt: order.updateTime,
          before:
            cursor.price && cursor.side
              ? await rebuildAt(cursor.price, cursor.side)
              : undefined,
          onBook: (g) =>
            this.minigridLevelOnBook(
              minigrid,
              g,
              cursor.time,
              +order.updateTime,
              order,
            ),
        })
        const anchor = minigrid.initialGrids.find((l) => l.number === level)
        if (anchor) {
          anchorPrice =
            side === OrderSideEnum.buy ? anchor.price.buy : anchor.price.sell
          this.handleLog(
            `Minigrid ${minigrid.schema._id} rebuilt at level ${anchor.number} (${anchorPrice}) after ${order.clientOrderId}: levels between were not on the book when it filled`,
          )
          grids = await rebuildAt(anchorPrice)
          // The filled order's level is free again; let the diff re-place it.
          const filled = levelOf(minigrid.initialGrids, side, +order.origPrice)
          prev = prev.filter(
            (g) => !(g.number === filled?.number && g.side === side),
          )
          this.lastMinigridOrder.set(minigrid.schema._id, {
            time: order.updateTime,
            price: anchorPrice,
            side,
          })
        }
      }
      if (!isLatest) {
        this.handleDebug(
          `Not latest order ${order.clientOrderId}, apply previous minigrid orders`,
        )
        grids = minigrid.currentOrders.map((g) => ({
          ...g,
          newClientOrderId: this.getOrderId(`CMB-GR`),
        }))
      }
      // Spec 048: each regenerated line rounds on its own, and the line this
      // fill hands back could rest a lot more than the fill added. Held to
      // what the minigrid holds now, and the deal's exits to its position.
      if (isLatest && deal && grids.length) {
        await this.capMinigridExitsAfterFill({
          dealId,
          minigridId: minigrid.schema._id,
          symbol: pair,
          grids,
          prev: minigrid.currentOrders,
          order,
          position: await this.comboPositionAfterFill(dealId, order),
        })
      }
      const wasClosed =
        minigrid.schema.status === ComboMinigridStatusEnum.closed
      if (grids) {
        const buys = grids.filter((g) => g.side === OrderSideEnum.buy).length
        const sells = grids.filter((g) => g.side === OrderSideEnum.sell).length
        this.handleDebug(
          `Minigrid ${minigrid.schema._id} buys - ${buys}, sells - ${sells} after ${order.clientOrderId}`,
        )
        const closeMinigrid =
          !minigrid.schema.lockClose &&
          ((this.isLong && sells === 0) || (!this.isLong && buys === 0))
        minigrid.schema.status = closeMinigrid
          ? ComboMinigridStatusEnum.closed
          : minigrid.schema.status
        minigrid.currentOrders = grids
        const currentBalances = this.calculateMinigridBalances(grids)
        minigrid.schema.currentBalances = currentBalances
        minigrid.schema.assets = {
          used: currentBalances,
          required: currentBalances,
        }
        minigrid.schema.grids = {
          buy: grids.filter((g) => g.side === OrderSideEnum.buy).length,
          sell: grids.filter((g) => g.side == OrderSideEnum.sell).length,
        }
        const avgs = await this.avgPrice(dealId, undefined, minigrid.schema._id)
        let avgPrice = avgs.real
        avgPrice = isNaN(avgPrice) ? minigrid.schema.avgPrice : avgPrice
        minigrid.schema.avgPrice = avgPrice
        const prevPrice = minigrid.schema.lastPrice
        minigrid.schema.lastPrice = isLatest
          ? anchorPrice
          : minigrid.schema.lastPrice
        minigrid.schema.lastSide = isLatest ? side : minigrid.schema.lastSide
        if (settings.comboUseSmartGrids && settings.comboSmartGridsCount) {
          const count = +(settings.comboSmartGridsCount ?? '0')
          if (count && !isNaN(count)) {
            prev = [
              ...(closeMinigrid ? [] : prev),
              ...this.getMinigridByDealId({ dealId })
                .filter(
                  (m) =>
                    m.schema.status !== ComboMinigridStatusEnum.closed &&
                    m.schema._id !== minigrid.schema._id,
                )
                .map((m) => m.currentOrders)
                .flat(),
            ]
              .sort(
                (a, b) =>
                  Math.abs(prevPrice - a.price) - Math.abs(prevPrice - b.price),
              )
              .slice(0, count)
          }
        }
        // Spec 336: levels held back behind this one were never sent, so they
        // are not part of the previous book; the diff sends the next one.
        const held = this.gridHeldBehind
        if (held.size) {
          prev = prev.filter(
            (g) => !held.get(`${g.minigridId}`)?.has(gridLevelKey(g)),
          )
        }
        // Spec 578: nor are the ones held past the take profit; the diff
        // offers them again and the hold decides again.
        if (this.gridHeldPastTp.size) {
          prev = prev.filter(
            (g) =>
              !this.gridHeldPastTp.get(`${g.minigridId}`)?.has(gridLevelKey(g)),
          )
        }
        // Nor the ones held for want of base: the cap decides again.
        if (this.gridHeldOverHoldings?.size) {
          prev = prev.filter(
            (g) =>
              !this.gridHeldOverHoldings
                .get(`${g.minigridId}`)
                ?.has(gridLevelKey(g)),
          )
        }
        toPlace = await this.findDiffCombo(
          [
            ...grids,
            ...(deal?.currentOrders ?? []).map((o) => ({
              ...o,
              newClientOrderId:
                o.type === TypeOrderEnum.dealRegular
                  ? this.getOrderId(`CMB-RO`)
                  : o.newClientOrderId,
            })),
          ],
          [
            ...prev,
            ...(this.getOrdersByStatusAndDealId({
              dealId,
              defaultStatuses: true,
            })
              .filter((o) => o.typeOrder === TypeOrderEnum.dealRegular)
              .map((o) => this.mapOrderToGrid(o)) ?? []),
          ],
          minigrid.schema.lastPrice,
          order,
          deal,
        )
      } else {
        this.handleWarn(`Cannot create grid order after ${order.clientOrderId}`)
      }
      this.saveMinigrid(minigrid, {
        transactions: minigrid.schema.transactions,
        profit: minigrid.schema.profit,
        updateTime: minigrid.schema.updateTime,
        currentBalances: minigrid.schema.currentBalances,
        assets: minigrid.schema.assets,
        status: minigrid.schema.status,
        grids: minigrid.schema.grids,
        lastPrice: minigrid.schema.lastPrice,
        lastSide: minigrid.schema.lastSide,
        avgPrice: minigrid.schema.avgPrice,
        feePaid: minigrid.schema.feePaid,
        feeByAsset: minigrid.schema.feeByAsset,
      })

      if (
        dealId &&
        order.botId === this.botId &&
        (!deal || deal.deal.status === DCADealStatusEnum.closed)
      ) {
        await this.sellLateGridFill(dealId, order, deal)
        this.endMethod(_id)
        return
      }

      this.tpHoldFilled.add(`${dealId}`)
      await this.calculateDealBalances(dealId).then(async () => {
        const d = this.getDeal(dealId)
        if (d && minigrid.schema.status !== ComboMinigridStatusEnum.closed) {
          await this.checkDealSlMethods(d)
        }
        this.checkDealsPriceExtremum()
      })
      // The deal's size and usage follow the grid fill (deal only: no bot
      // usage, no usage alert). Without it they stayed at the last rebuild
      // until the next restart recomputed them.
      this.updateUsage(dealId, false, true, false)
      this.updateBotDealStats(dealId)
      this.calculateBotBalances()
      this.updateAssets(dealId)
      deal = this.getDeal(dealId)
      if (wasClosed) {
        this.handleLog(`Minigrid ${minigrid.schema._id} was closed`)
        this.endMethod(_id)
        return
      }
      if (minigrid.schema.status === ComboMinigridStatusEnum.closed) {
        this.handleLog(
          `Close ${minigrid.schema._id} minigrid after ${order.clientOrderId}`,
        )

        let deal = this.getDeal(dealId)
        await this.closeMinigrid(dealId, minigrid)
        await sleep(100)
        const get = this.getDeal(dealId)
        deal =
          get && get.deal.status !== DCADealStatusEnum.closed ? get : undefined
        if (deal) {
          const minigridOrder = await this.ordersDb.readData<{
            typeOrder: TypeOrderEnum
            dcaLevel?: number
          }>(
            {
              clientOrderId: minigrid.schema.dcaOrderId,
            },
            { typeOrder: 1, dcaLevel: 1 },
          )
          if (
            minigridOrder.data?.result?.typeOrder === TypeOrderEnum.dealStart
          ) {
            if (!deal.closeBySl) {
              deal.closeBySl = true
              this.handleLog(`Close deal ${dealId} after base minigrid close`)
              this.endMethod(_id)
              return this.closeDealAfterBaseMinigrid(dealId)
            }
            this.endMethod(_id)
            return this.handleDebug(`Deal ${dealId} already closing`)
          }
          this.updateUsage(dealId).then(async () => {
            const d = this.getDeal(dealId)
            if (d) {
              await this.checkDealSlMethods(d)
            }
            this.checkDealsPriceExtremum()
          })
          if (minigridOrder.data?.result?.dcaLevel) {
            deal.deal.ignoreLevels = Array.from(
              new Set([
                ...(deal.deal.ignoreLevels ?? []),
                minigridOrder.data.result.dcaLevel,
              ]),
            )
            this.saveDeal(deal, { ignoreLevels: deal.deal.ignoreLevels })
          }
          const orders = await this.createCurrentDealOrders(
            pair,
            +order.price,
            deal.initialOrders,
            deal.deal.avgPrice,
            deal.deal.initialPrice,
            deal.deal._id,
            undefined,
            deal.deal,
            undefined,
            undefined,
          )
          const findOriginOrder = orders.find(
            (o) =>
              o.price === minigrid.schema.initialPrice &&
              o.type === TypeOrderEnum.dealRegular &&
              !o.hide,
          )
          if (!findOriginOrder) {
            this.handleDebug(
              `Minigrid start order not found in current orders. Search in initial orders`,
            )
            const findOrderInInitial = deal.initialOrders.find(
              (io) =>
                io.price === minigrid.schema.initialPrice &&
                io.type === TypeOrderEnum.dealRegular &&
                !io.hide,
            )
            if (findOrderInInitial) {
              this.handleDebug(
                `Minigrid start order found in initial orders. Will be added to current`,
              )
              orders.push({
                ...findOrderInInitial,
                newClientOrderId: this.getOrderId('CMB-RO'),
              })
            }
          }
          deal.previousOrders = deal.currentOrders.map((o) => ({
            ...o,
            newClientOrderId: this.getOrderId('CMB-RO'),
          }))
          deal.currentOrders = orders.map((o) => ({
            ...o,
            newClientOrderId: this.getOrderId('CMB-RO'),
          }))
          this.saveDeal(deal)
          const minigridOrders = this.getOrdersByStatusAndDealId({
            status: 'NEW',
            dealId: minigrid.schema.dealId,
          }).filter(
            (o) => o.minigridId === minigrid.schema._id && o.status === 'NEW',
          )
          // Spec `082` §3 — the minigrid is closing and every one of its
          // resting orders goes; the loop has no early return.
          await this.primeCancelBatch(minigridOrders)
          try {
            for (const o of minigridOrders) {
              await this.cancelOrderOnExchange(o)
            }
          } finally {
            this.clearCancelBatch()
          }
          for (const o of this.pendingOrdersList.get(minigrid.schema._id) ??
            []) {
            this.stopList.add(o.newClientOrderId)
          }
          this.pendingOrdersList.delete(minigrid.schema._id)
          if (!deal.closeBySl && !this.isDealClosing(dealId)) {
            await this.placeOrders(
              this.botId,
              pair,
              dealId,
              await this.findDiffCombo(
                orders.filter((o) => !o.hide),
                deal.previousOrders.filter((o) => !o.hide),
                +order.price,
                order,
                deal,
              ),
            )
          } else {
            this.handleDebug(
              `Deal ${dealId} is closing, will not place new orders`,
            )
          }
        }
        this.endMethod(_id)
        return
      }
      if (
        deal &&
        !deal.closeBySl &&
        this.data?.settings.feeOrder &&
        (this.isLong
          ? order.side === OrderSideEnum.buy
          : order.side === OrderSideEnum.sell) &&
        !this.futures
      ) {
        const fee = await this.getUserFee(order.symbol)
        const newKucoinFee =
          this.kucoinSpot && this.data.flags?.includes(BotFlags.kucoinNewFee)
        const feeSize = newKucoinFee
          ? +order.executedQty * +order.price * (fee?.maker ?? 0)
          : this.isLong
            ? +order.executedQty * (fee?.maker ?? 0)
            : +order.executedQty * +order.price * (fee?.maker ?? 0)
        deal.deal.feeBalance =
          newKucoinFee && this.isLong
            ? 0
            : (deal.deal.feeBalance ?? 0) - feeSize
        deal.deal.currentBalances = {
          quote: this.isLong
            ? deal.deal.currentBalances.quote - (newKucoinFee ? feeSize : 0)
            : deal.deal.currentBalances.quote - feeSize,
          base: this.isLong
            ? deal.deal.currentBalances.base - (newKucoinFee ? 0 : feeSize)
            : deal.deal.currentBalances.base,
        }
        this.saveDeal(deal, {
          feeBalance: deal.deal.feeBalance,
          currentBalances: deal.deal.currentBalances,
        })
        if (
          deal.deal.feeBalance <=
          (this.kucoinSpot && this.data.flags?.includes(BotFlags.kucoinNewFee)
            ? (await this.getFeeOrderSize(order.dealId ?? '')) * +order.price
            : 0)
        ) {
          await this.placeFeeOrder(this.botId, dealId, order.clientOrderId)
        }
      }
      if (!isLatest) {
        this.handleDebug(`Order ${order.clientOrderId} is not latest`)
        this.endMethod(_id)
        return
      }
      for (const o of toPlace.new) {
        if (o.minigridId) {
          this.pendingOrdersList.set(
            o.minigridId,
            (this.pendingOrdersList.get(o.minigridId) ?? []).concat(o),
          )
        }
      }
      // Spec `120`: the fill is recorded above; while the deal is being
      // closed nothing is placed for it.
      if (!deal?.closeBySl && !this.isDealClosing(dealId)) {
        await this.placeOrders(this.botId, pair, dealId, toPlace)
        this.autoRebalancing(this.botId, dealId)
      } else {
        this.handleDebug(`Deal ${dealId} is closing, will not place new orders`)
      }
      this.endMethod(_id)
    }
    override async afterDealClose(dealId: string) {
      const mingrids = this.getMinigridByDealId({ dealId })
      for (const m of mingrids) {
        await this.processCloseMinigrid(m.schema._id)
        this.deleteMinigrid(m.schema._id, false)
      }
      // Spec `173`. A reload that lands while this close is in flight wipes
      // the minigrid maps (`clearClassProperties`) before `loadMinigrids`
      // refills them, and refills them only for deals still held — so the
      // lookup above comes back empty and the deal's ladders stay `active`
      // in the database for good. Close them there instead.
      if (!mingrids.length) {
        await this.closeDealMinigridsInDb(dealId)
      }
      this.saveMinigridToRedis(
        this.botId,
        this.serviceRestart && !this.secondRestart,
      )
      this.usedOrderId.delete(dealId)
      this.closeRequested.delete(dealId)
      this.updateUsedOrderId()
      this.updateBotDealStats(dealId)
    }
    /** Spec `173` §1.1.1 / §1.1.3: every minigrid of the deal not `closed` is closed in the database. */
    private async closeDealMinigridsInDb(dealId: string) {
      if (!this.shouldProceed()) {
        return
      }
      const closed = await this.minigridDb.updateManyData(
        {
          botId: this.botId,
          dealId,
          status: { $ne: ComboMinigridStatusEnum.closed },
        } as any,
        { $set: { status: ComboMinigridStatusEnum.closed } },
      )
      if (closed.status === StatusEnum.notok) {
        this.handleWarn(
          `Error closing minigrids of deal ${dealId}: ${closed.reason}`,
        )
      } else {
        this.handleDebug(
          `Minigrids of deal ${dealId} not in memory, closed in DB: ${closed.reason}`,
        )
      }
    }
    /**
     * Spec `182` §1.1.2. The interrupted close never reached `afterDealClose`,
     * so the deal's minigrids were never closed. A copy restored from the
     * minigrid snapshot is dropped from memory; the database rows are closed
     * the spec `173` way.
     */
    protected override async afterCloseSweepResumed(dealId: string) {
      for (const m of this.getMinigridByDealId({ dealId })) {
        this.deleteMinigrid(m.schema._id, false)
      }
      await this.closeDealMinigridsInDb(dealId)
      this.saveMinigridToRedis(
        this.botId,
        this.serviceRestart && !this.secondRestart,
      )
    }
    /**
     * Spec `120`. Closing a deal cancels every resting grid order, and one
     * that was partly filled comes back as a fill, which `updateMinigrid`
     * processes after the close's own `allowToPlaceOrders` gate has already
     * lifted. `closeBySl` is the only close signal it reads, and a manual
     * close never sets it. So the fill rebuilt the ladder and placed grid
     * BUYs and SELLs into a deal that was being sold. Track the close for
     * as long as it runs and, afterwards, for as long as its closing order is
     * live. Not tracked when the close leaves nothing resting, so a refused
     * close does not freeze the grid. A cancel settles the grid exits the same
     * way (spec `516`), and is tracked for as long as it runs.
     */
    override async closeDealById(
      botId: string,
      dealId: string,
      closeType: CloseDCATypeEnum = CloseDCATypeEnum.leave,
      reopen = true,
      forceMarket = false,
      slSource = false,
      checkProfit = false,
      price = '',
      liquidationPrice?: number,
      sl = false,
      closeTrigger?: DCACloseTriggerEnum,
      count = 0,
      holdingCloseLock = false,
    ) {
      const args = [
        botId,
        dealId,
        closeType,
        reopen,
        forceMarket,
        slSource,
        checkProfit,
        price,
        liquidationPrice,
        sl,
        closeTrigger,
        count,
        holdingCloseLock,
      ] as const
      const tracked =
        (closeType === CloseDCATypeEnum.closeByMarket ||
          closeType === CloseDCATypeEnum.closeByLimit ||
          closeType === CloseDCATypeEnum.cancel) &&
        this.getDeal(dealId)?.deal.status === DCADealStatusEnum.open
      if (!tracked) {
        return super.closeDealById(...args)
      }
      this.closesRunning.set(dealId, (this.closesRunning.get(dealId) ?? 0) + 1)
      this.closeRequested.add(dealId)
      try {
        return await super.closeDealById(...args)
      } finally {
        const left = (this.closesRunning.get(dealId) ?? 1) - 1
        if (left > 0) {
          this.closesRunning.set(dealId, left)
        } else {
          this.closesRunning.delete(dealId)
          if (!this.hasLiveCloseOrder(dealId)) {
            this.closeRequested.delete(dealId)
          }
        }
      }
    }
    private hasLiveCloseOrder(dealId: string) {
      return (
        this.getDeal(dealId)?.deal.status === DCADealStatusEnum.open &&
        this.getOrdersByStatusAndDealId({
          status: ['NEW', 'PARTIALLY_FILLED'],
          dealId,
        }).some((o) => o.typeOrder === TypeOrderEnum.dealTP)
      )
    }
    /** Spec `120` §4.1/§4.2 — no grid order may be placed for this deal. */
    private isDealClosing(dealId: string) {
      return (
        !!this.closesRunning.get(dealId) ||
        (this.closeRequested.has(dealId) && this.hasLiveCloseOrder(dealId))
      )
    }
    /**
     * Spec `175`. A closing-side grid level the venue refuses as un-reducible
     * says the deal may hold nothing on the venue at all. A flat deal re-sends
     * that level on every grid event and never closes, because the base
     * minigrid still has its closing levels. The refusal is reported as
     * before. Then, only for that refusal, the venue is asked.
     */
    override async handleOrderErrors(
      e: Error | string,
      order: Order,
      method: string,
      step?: string,
      setError = true,
      sendError = true,
      // Forwarded: an override that stops short drops it silently and a
      // refusal held for retry falls back to a bot event per refusal. Keep
      // this list in step with MainBot's `handleOrderErrors`.
      setEvent = true,
    ): Promise<void> {
      await super.handleOrderErrors(
        e,
        order,
        method,
        step,
        setError,
        sendError,
        setEvent,
      )
      // Not awaited: the refusal arrives from inside `placeOrders`, which
      // holds the `${botId}${dealId}` lock that `closeDealById` takes.
      this.settleFlatDealAfterGridRefusal(
        order,
        typeof e === 'string' ? e : e.message,
      ).catch((err: unknown) =>
        this.handleWarn(
          `Deal ${order.dealId} flat-position check after ${order.clientOrderId} failed: ${err}`,
        ),
      )
    }

    /**
     * Spec `175` §1.1. Uses spec 005's probe: one reading per cooldown, and
     * two agreeing readings before anything is settled. A flat deal then
     * closes the way a completed base minigrid closes it.
     */
    private async settleFlatDealAfterGridRefusal(order: Order, reason: string) {
      const dealId = order.dealId
      const closingSide = this.isLong ? 'SELL' : 'BUY'
      if (
        !this.futures ||
        !dealId ||
        order.typeOrder !== TypeOrderEnum.dealGrid ||
        order.side !== closingSide ||
        !this.isPositionAlreadyClosedReason(reason)
      ) {
        return
      }
      const deal = this.getDeal(dealId)
      if (
        !deal ||
        deal.deal.status !== DCADealStatusEnum.open ||
        deal.closeBySl ||
        this.isDealClosing(dealId)
      ) {
        return
      }
      // Spec `266` §1.1.4: the venue already said it holds less than this
      // deal records; this level is one more it cannot take.
      const level = gridLevelKey(order)
      const hold = this.validGridShortfallHold(deal)
      // Spec `333` §1.1.3: after a fill the reading is stale; probe again.
      if (hold && hold.fingerprint === dealPositionFingerprint(deal.deal)) {
        hold.levels.add(level)
        return
      }
      const refusedByDeal = (this.gridShortfallRefused ??= new Map())
      const refused = refusedByDeal.get(dealId) ?? new Set()
      refused.add(level)
      refusedByDeal.set(dealId, refused)
      if (this.flatProbeRunning.has(dealId)) {
        return
      }
      this.flatProbeRunning.add(dealId)
      try {
        await this.reconcileDealPosition(
          deal,
          `refused for grid order ${order.clientOrderId} (${reason})`,
          'had a grid order refused because there was no position left to reduce',
          async () => {
            const d = this.getDeal(dealId)
            if (
              !d ||
              d.deal.status !== DCADealStatusEnum.open ||
              d.closeBySl ||
              this.isDealClosing(dealId)
            ) {
              return
            }
            d.closeBySl = true
            this.handleLog(
              `Close deal ${dealId}: no venue position left for its grid orders`,
            )
            // Spec `277` §1.2: the close order this sends is refused for the
            // same reason, and that refusal must settle the deal as closed
            // outside the bot, not as a completed base minigrid.
            this.markPositionClosedOutside(dealId)
            await this.closeDealById(
              this.botId,
              dealId,
              CloseDCATypeEnum.closeByMarket,
              undefined,
              undefined,
              undefined,
              undefined,
              undefined,
              undefined,
              undefined,
              DCACloseTriggerEnum.base,
            )
          },
          (heldQty) => this.holdShortfallGridLevels(dealId, heldQty),
        )
      } finally {
        this.flatProbeRunning.delete(dealId)
        this.gridShortfallRefused?.delete(dealId)
      }
    }

    /**
     * Spec `266` §1.1.2/§1.1.3. The venue answered that it holds `heldQty` for
     * the deal. If that is less than the deal records, hold back the closing
     * levels it refused and tell the user once. The deal's books are not
     * touched, and a reading without a shortfall ends the episode.
     */
    private async holdShortfallGridLevels(dealId: string, heldQty: number) {
      const deal = this.getDeal(dealId)
      if (!deal) {
        return
      }
      const dealBase = deal.deal.currentBalances?.base
      if (!isVenueShortfall(heldQty, dealBase)) {
        await gridShortfallNotice.clear([this.botId, dealId])
        return
      }
      const levels = this.gridShortfallRefused?.get(dealId) ?? new Set<string>()
      const until = Date.now() + GRID_SHORTFALL_HOLD_MS
      const dealQty = Math.abs(dealBase ?? 0)
      ;(this.gridShortfallHolds ??= new Map()).set(dealId, {
        fingerprint: dealPositionFingerprint(deal.deal),
        until,
        levels,
        gap: dealQty - heldQty,
      })
      const symbol = deal.deal.symbol.symbol
      const exchange = `${this.data?.exchange ?? ''}`
      this.handleLog(
        `Deal ${dealId}: ${exchange} holds ${heldQty} ${symbol}, the deal records ${dealQty} — not re-sending ${levels.size} refused grid level(s) until ${new Date(until).toISOString()} or the deal's position changes`,
      )
      const notice = await gridShortfallNotice.record(
        [this.botId, dealId],
        `${heldQty}/${dealQty}`,
      )
      if (notice.attempt === 1 && this.shouldProceed()) {
        this.botEventDb.createData({
          userId: this.userId,
          botId: this.botId,
          event: 'Deal',
          botType: this.botType,
          description: venueShortfallMessage({
            dealId,
            symbol,
            exchange,
            venueQty: heldQty,
            dealQty,
          }),
          paperContext: !!this.data?.paperContext,
          deal: dealId,
          symbol,
          type: MessageTypeEnum.warning,
        })
      }
    }

    /**
     * Spec `266` §1.1.5: the deal's hold, or nothing once its time ran out.
     * Spec `333`: a fill no longer ends it; callers compare the fingerprint
     * where only the exact refused levels depend on it.
     */
    private validGridShortfallHold(
      deal: FullDeal<ExcludeDoc<ComboDealsSchema>>,
    ): GridShortfallHold | undefined {
      const dealId = `${deal.deal._id}`
      const hold = (this.gridShortfallHolds ??= new Map()).get(dealId)
      if (!hold) {
        return
      }
      if (hold.until <= Date.now()) {
        this.gridShortfallHolds.delete(dealId)
        return
      }
      return hold
    }

    /**
     * Spec `408` §4. A venue that caps resting reduce-only orders per
     * instrument (learned from its refusal, `ReduceOnlyCap`) keeps the
     * closing grid levels nearest the price: a pending level nearer than a
     * resting one takes the farthest one's slot, a level outside the cap is
     * not sent. Levels, prices and sizes are unchanged; only which rest.
     */
    protected async fitReduceOnlyCap(
      symbol: string,
      dealId: string,
      orders: { new: Grid[]; cancel: Grid[] },
    ): Promise<{ new: Grid[]; cancel: Grid[] }> {
      try {
        if (!this.futures) {
          return orders
        }
        const closingSide = this.isLong ? OrderSideEnum.sell : OrderSideEnum.buy
        const isClosingGrid = (g: Grid) =>
          g.type === TypeOrderEnum.dealGrid && g.side === closingSide
        const pending = orders.new.filter(isClosingGrid)
        // Spec `409` §4.1: a grid pass may refill closing levels kept off.
        const refill =
          !!this.getDeal(dealId) &&
          [...orders.new, ...orders.cancel].some(
            (g) => g.type === TypeOrderEnum.dealGrid,
          )
        if (!pending.length && !refill) {
          return orders
        }
        const deal = this.getDeal(dealId)
        const pair = deal?.deal.symbol.symbol ?? symbol
        const cap = await ReduceOnlyCap.get(`${this.data?.exchange ?? ''}`, pair)
        if (!cap) {
          return orders
        }
        const cancelled = new Set(orders.cancel.map((g) => g.newClientOrderId))
        // Every reduce-only order of the bot on the instrument, any deal.
        const live = this.getOrdersByStatusAndDealId({
          status: ['NEW', 'PARTIALLY_FILLED'],
        }).filter(
          (o) =>
            o.symbol === pair &&
            o.side === closingSide &&
            !cancelled.has(o.clientOrderId),
        )
        const resting = live.filter(
          (o) => o.dealId === dealId && o.typeOrder === TypeOrderEnum.dealGrid,
        )
        const otherNew = orders.new.filter(
          (g) => g.side === closingSide && !isClosingGrid(g),
        ).length
        const plan = planReduceOnlyCap({
          resting: resting.map((o) => ({
            id: o.clientOrderId,
            price: +o.price,
            cancellable: o.status === 'NEW',
          })),
          pending: pending.map((g) => ({
            id: g.newClientOrderId,
            price: +g.price,
          })),
          room: cap - (live.length - resting.length) - otherNew,
          isLong: this.isLong,
        })
        // Spec `409` §3.2: room left after this pass's own sends and cancels.
        const free =
          cap -
          (live.length - resting.length) -
          otherNew -
          (resting.length - plan.cancel.length) -
          (pending.length - plan.hold.length)
        if (!plan.hold.length && !plan.cancel.length) {
          return refill && free > 0
            ? await this.refillReduceOnlyCap(dealId, pair, cap, orders, free)
            : orders
        }
        const held = new Set(plan.hold)
        for (const g of pending) {
          if (held.has(g.newClientOrderId) && g.minigridId) {
            this.pendingOrdersList.set(
              g.minigridId,
              (this.pendingOrdersList.get(g.minigridId) ?? []).filter(
                (o) => o.newClientOrderId !== g.newClientOrderId,
              ),
            )
          }
        }
        const byId = new Map(resting.map((o) => [o.clientOrderId, o]))
        const cancel = plan.cancel.map((id) =>
          this.mapOrderToGrid(byId.get(id)!, false),
        )
        this.handleDebug(
          `Deal ${dealId}: ${pair} reduce-only cap ${cap}, keeping the nearest levels: not sending ${plan.hold.length}, cancelling ${cancel.length} farthest (${cancel.map((g) => g.price).join(', ')})`,
        )
        return {
          new: orders.new.filter((g) => !held.has(g.newClientOrderId)),
          cancel: [...orders.cancel, ...cancel],
        }
      } catch (e) {
        this.handleWarn(
          `Deal ${dealId}: reduce-only cap check skipped: ${(e as Error)?.message ?? e}`,
        )
        return orders
      }
    }

    /**
     * Spec `409`. A non-smart combo diffs its grid against its grid after a
     * fill, so a closing level kept off the book by the venue's reduce-only
     * cap is never offered again. Add the deal's closing levels that are in
     * the grid but not on the book to the pass, nearest first, up to the
     * `free` slots left under the cap. Never cancels; fail-open.
     */
    private async refillReduceOnlyCap(
      dealId: string,
      pair: string,
      cap: number,
      orders: { new: Grid[]; cancel: Grid[] },
      free: number,
    ): Promise<{ new: Grid[]; cancel: Grid[] }> {
      try {
        const deal = this.getDeal(dealId)
        if (
          !deal ||
          deal.deal.status !== DCADealStatusEnum.open ||
          deal.closeBySl ||
          deal.closeByTp ||
          this.isDealClosing(dealId) ||
          this.dealBookRebuildInFlight(dealId) ||
          this.validGridShortfallHold(deal)
        ) {
          return orders
        }
        const settings = await this.getAggregatedSettings(deal.deal)
        if (settings.comboUseSmartGrids) {
          return orders
        }
        const now = Date.now()
        // A grid fill of the deal still queued: its pass holds the exits to
        // the position (spec 048) and refills after it.
        if (
          this.getOrdersByStatusAndDealId({ status: 'FILLED', dealId }).some(
            (o) =>
              o.status === 'FILLED' &&
              o.typeOrder === TypeOrderEnum.dealGrid &&
              !this.comboGridFillsTaken.has(o.clientOrderId) &&
              +o.updateTime >= now - 60_000,
          )
        ) {
          return orders
        }
        const closingSide = this.isLong ? OrderSideEnum.sell : OrderSideEnum.buy
        const inPass = new Set(orders.new.map(gridLevelKey))
        let slots = Math.floor(free)
        const missing: Grid[] = []
        for (const m of this.comboLiveMinigrids(dealId)) {
          const id = `${m.schema._id}`
          const behind = this.gridHeldBehind.get(id)
          const pastTp = this.gridHeldPastTp.get(id)
          const inFlight = (this.pendingOrdersList.get(id) ?? []).filter(
            (g) =>
              g.type === TypeOrderEnum.dealGrid &&
              g.side === closingSide &&
              !inPass.has(gridLevelKey(g)),
          )
          // §3.2: a level still on its way takes a slot.
          slots -= inFlight.length
          const flying = new Set(inFlight.map(gridLevelKey))
          const since = +(m.schema.updateTime ?? 0) || 0
          for (const g of m.currentOrders) {
            const k = gridLevelKey(g)
            if (
              g.type === TypeOrderEnum.dealGrid &&
              g.side === closingSide &&
              !inPass.has(k) &&
              !flying.has(k) &&
              !behind?.has(k) &&
              !pastTp?.has(k) &&
              !this.minigridLevelOnBook(m, g, since, now)
            ) {
              missing.push(g)
            }
          }
        }
        if (slots <= 0 || !missing.length) {
          return orders
        }
        const lines = missing
          .sort((a, b) =>
            this.isLong ? +a.price - +b.price : +b.price - +a.price,
          )
          .slice(0, slots)
          .map((g) => ({ ...g, newClientOrderId: this.getOrderId('CMB-GR') }))
        for (const g of lines) {
          const id = `${g.minigridId}`
          this.pendingOrdersList.set(
            id,
            (this.pendingOrdersList.get(id) ?? []).concat(g),
          )
        }
        this.handleLog(
          `Deal ${dealId}: ${pair} reduce-only cap ${cap} has room, sending ${lines.length} closing level(s) kept off the book (${lines.map((g) => g.price).join(', ')})`,
        )
        return { ...orders, new: [...orders.new, ...lines] }
      } catch (e) {
        this.handleWarn(
          `Deal ${dealId}: reduce-only cap refill skipped: ${(e as Error)?.message ?? e}`,
        )
        return orders
      }
    }

    /**
     * Spec `266` §1.1.3/§1.1.5. Drops the held closing levels from a placement
     * pass; everything else goes to the parent unchanged. A pass that cancels
     * a closing grid order changes the resting reduce-only total, so it ends
     * the exact level hold instead.
     * Spec `333` §1.1.2: then caps the closing levels at what the venue
     * position is estimated to cover, nearest the price first.
     */
    protected override async placeOrdersHoldingDealLock(
      botId: string,
      symbol: string,
      dealId: string,
      orders: { new: Grid[]; cancel: Grid[] },
      opts?: { afterTerminalCloseRefusal?: boolean },
    ): Promise<void | Order> {
      orders = await this.orderPassedGridLevels(symbol, dealId, orders)
      // A close the venue refused for good puts the whole ladder back.
      if (!opts?.afterTerminalCloseRefusal) {
        orders = await this.holdLevelsPastTp(dealId, orders)
      }
      const deal = this.getDeal(dealId)
      const hold = deal ? this.validGridShortfallHold(deal) : undefined
      if (deal && hold) {
        const closingSide = this.isLong ? OrderSideEnum.sell : OrderSideEnum.buy
        const isClosingGrid = (g: Grid) =>
          g.type === TypeOrderEnum.dealGrid && g.side === closingSide
        if (orders.cancel.some(isClosingGrid)) {
          hold.levels.clear()
        }
        // Spec `266` §1.1.3: the exact refused levels, while the reading is current.
        const exact = hold.fingerprint === dealPositionFingerprint(deal.deal)
        const held = orders.new.filter(
          (g) => isClosingGrid(g) && exact && hold.levels.has(gridLevelKey(g)),
        )
        // Spec `333` §1.1.2: a fill moves the venue and the books together.
        const estimate =
          Math.abs(deal.deal.currentBalances?.base ?? 0) - hold.gap
        if (!this.coinm && Number.isFinite(estimate) && estimate > 0) {
          const cancelled = new Set(
            orders.cancel.map((g) => g.newClientOrderId),
          )
          const resting = restingClosingQty(
            unsettledClosingRows(
              this.getOrdersByStatusAndDealId({
                dealId,
                status: ['NEW', 'PARTIALLY_FILLED'],
              }),
              dealId,
              closingSide,
            ),
            cancelled,
          )
          const otherClosing = orders.new
            .filter((g) => g.side === closingSide && !isClosingGrid(g))
            .reduce((acc, g) => acc + Math.abs(+g.qty || 0), 0)
          const heldSet = new Set(held)
          held.push(
            ...closingLevelsOverCapacity(
              orders.new.filter((g) => isClosingGrid(g) && !heldSet.has(g)),
              estimate - resting - otherClosing,
              this.isLong,
            ),
          )
        }
        if (held.length) {
          const heldIds = new Set(held.map((g) => g.newClientOrderId))
          for (const g of held) {
            if (g.minigridId) {
              this.pendingOrdersList.set(
                g.minigridId,
                (this.pendingOrdersList.get(g.minigridId) ?? []).filter(
                  (o) => o.newClientOrderId !== g.newClientOrderId,
                ),
              )
            }
          }
          this.handleDebug(
            `Deal ${dealId}: ${held.length} grid level(s) not sent, the exchange holds less than the deal records (until ${new Date(hold.until).toISOString()})`,
          )
          orders = {
            ...orders,
            new: orders.new.filter((g) => !heldIds.has(g.newClientOrderId)),
          }
        }
      }
      orders = await this.fitReduceOnlyCap(symbol, dealId, orders)
      orders = await this.fitGridLevelsToVenueMinimum(symbol, dealId, orders)
      orders = await this.fitExitsToHoldings(symbol, dealId, orders)
      return super.placeOrdersHoldingDealLock(
        botId,
        symbol,
        dealId,
        orders,
        opts,
      )
    }

    /** Spec 578 §3: is the hold on for a deal opened then? */
    protected tpHoldOn(createTime?: number) {
      return tpHoldOnFor(createTime)
    }

    /**
     * Spec 578 §2.5: where closing levels stop being sent and stop being left
     * alone for this deal. `null`: the hold does not apply, send everything.
     */
    private async tpHoldLimitsOf(dealId: string): Promise<TpHoldLimits | null> {
      try {
        const deal = this.getDeal(dealId)
        if (
          !deal ||
          deal.deal.status !== DCADealStatusEnum.open ||
          this.coinm ||
          (!this.futures && !this.isLong) ||
          this.data?.flags?.includes(BotFlags.externalTp)
        ) {
          return null
        }
        const settings = await this.getAggregatedSettings(deal.deal)
        if (
          !settings.useTp ||
          settings.comboUseSmartGrids ||
          settings.useMultiTp ||
          (settings.dealCloseCondition ?? CloseConditionEnum.tp) !==
            CloseConditionEnum.tp ||
          this.comboTrailingTpOn(settings, deal.deal)
        ) {
          return null
        }
        let solve = await this.tpSolveInput(deal)
        if (!(solve.denominator > 0)) {
          // A deal's first ladder is sent while its usage is still being
          // worked out; without it there is no take profit price.
          await this.updateUsage(dealId, false, true, false)
          solve = await this.tpSolveInput(this.getDeal(dealId) ?? deal)
        }
        const closingSide = this.isLong ? OrderSideEnum.sell : OrderSideEnum.buy
        const levels = this.comboLiveMinigrids(dealId)
          .flatMap((m) => m.currentOrders)
          .filter(
            (g) => g.type === TypeOrderEnum.dealGrid && g.side === closingSide,
          )
          .map((g) => ({ price: +g.price, qty: +g.qty }))
        const limits = tpHoldLimits(
          this.isLong,
          comboTpReach(
            solve,
            +(settings.tpPerc ?? 0) / 100,
            levels,
          ),
          levels.map((l) => l.price),
        )
        if (!limits || !(await this.tpHoldOn(deal.deal.createTime))) {
          return null
        }
        // The price is already past what is sent and the deal is still open:
        // the take profit did not close it, so nothing may be held back.
        const market = await this.getLatestPrice(deal.deal.symbol.symbol)
        return market > 0 && isPastLimit(this.isLong, market, limits.send)
          ? null
          : limits
      } catch (e) {
        this.handleWarn(
          `Deal ${dealId}: take profit hold skipped: ${(e as Error)?.message ?? e}`,
        )
        return null
      }
    }

    /**
     * Spec 578 §2.2: keep closing levels the take profit closes the deal
     * before out of a placement pass.
     */
    private async holdLevelsPastTp(
      dealId: string,
      orders: { new: Grid[]; cancel: Grid[] },
    ): Promise<{ new: Grid[]; cancel: Grid[] }> {
      const closingSide = this.isLong ? OrderSideEnum.sell : OrderSideEnum.buy
      const lines = orders.new.filter(
        (g) =>
          g.type === TypeOrderEnum.dealGrid &&
          g.side === closingSide &&
          !!g.minigridId,
      )
      if (!lines.length) {
        return orders
      }
      const limits = await this.tpHoldLimitsOf(dealId)
      const held = new Set<string>()
      for (const g of lines) {
        if (limits && isPastLimit(this.isLong, +g.price, limits.send)) {
          held.add(g.newClientOrderId)
          this.markHeldPastTp(g)
        } else {
          this.gridHeldPastTp?.get(`${g.minigridId}`)?.delete(gridLevelKey(g))
        }
      }
      if (!held.size) {
        return orders
      }
      for (const id of new Set(lines.map((g) => `${g.minigridId}`))) {
        this.pendingOrdersList.set(
          id,
          (this.pendingOrdersList.get(id) ?? []).filter(
            (o) => !held.has(o.newClientOrderId),
          ),
        )
      }
      this.handleDebug(
        `Deal ${dealId}: ${held.size} grid level(s) past the take profit not sent, beyond ${limits?.send}`,
      )
      this.scheduleTpHoldSync(this.getDeal(dealId))
      return {
        ...orders,
        new: orders.new.filter((g) => !held.has(g.newClientOrderId)),
      }
    }

    private markHeldPastTp(g: Grid) {
      const id = `${g.minigridId}`
      this.gridHeldPastTp.set(
        id,
        (this.gridHeldPastTp.get(id) ?? new Set()).add(gridLevelKey(g)),
      )
    }

    /**
     * Spec 578: run the hold check of a deal shortly, once, outside whatever
     * lock the caller is in ({@link syncTpHold} places orders).
     */
    private scheduleTpHoldSync(deal?: FullDeal<CleanComboDealsSchema>) {
      const dealId = `${deal?.deal._id ?? ''}`
      if (
        !deal ||
        this.tpHoldTimers.has(dealId) ||
        (!this.tpHoldFilled.has(dealId) &&
          !deal.deal.gridTpHold &&
          !this.comboLiveMinigrids(dealId).some(
            (m) => this.gridHeldPastTp.get(`${m.schema._id}`)?.size,
          ))
      ) {
        return
      }
      const timer = setTimeout(() => {
        this.tpHoldTimers.delete(dealId)
        this.syncTpHold(dealId).catch((e) =>
          this.handleWarn(
            `Deal ${dealId}: take profit hold check failed: ${(e as Error)?.message ?? e}`,
          ),
        )
      }, this.tpHoldSyncDelayMs)
      timer.unref?.()
      this.tpHoldTimers.set(dealId, timer)
    }

    /**
     * Spec 578 §2.3/§2.4: send held levels the take profit has moved away
     * from, pull resting ones far past it after a fill, record the hold.
     */
    private async syncTpHold(dealId: string) {
      const deal = this.getDeal(dealId)
      if (
        !this.loadingComplete ||
        !deal ||
        deal.deal.status !== DCADealStatusEnum.open ||
        deal.closeBySl ||
        deal.closeByTp ||
        this.isDealClosing(dealId) ||
        this.dealBookRebuildInFlight(dealId) ||
        this.allowToPlaceOrders.get(dealId) === false
      ) {
        return
      }
      const filled = this.tpHoldFilled.delete(dealId)
      const closingSide = this.isLong ? OrderSideEnum.sell : OrderSideEnum.buy
      const limits = await this.tpHoldLimitsOf(dealId)
      const now = Date.now()
      const back: Grid[] = []
      const live = this.comboLiveMinigrids(dealId)
      for (const m of live) {
        const id = `${m.schema._id}`
        const keys = this.gridHeldPastTp.get(id)
        if (!keys?.size) {
          continue
        }
        const ladder = new Map(
          m.currentOrders
            .filter((g) => g.type === TypeOrderEnum.dealGrid)
            .map((g) => [gridLevelKey(g), g]),
        )
        const since = +(m.schema.updateTime ?? 0) || 0
        for (const k of [...keys]) {
          const g = ladder.get(k)
          if (!g || this.minigridLevelOnBook(m, g, since, now)) {
            keys.delete(k)
          } else if (
            !limits ||
            !isPastLimit(this.isLong, +g.price, limits.send)
          ) {
            keys.delete(k)
            back.push({ ...g, newClientOrderId: this.getOrderId('CMB-GR') })
          }
        }
      }
      const pull: Grid[] = []
      if (filled && limits) {
        const ladders = new Map(
          live.map((m) => [
            `${m.schema._id}`,
            new Map(m.currentOrders.map((g) => [gridLevelKey(g), g])),
          ]),
        )
        const resting = this.getOrdersByStatusAndDealId({
          dealId,
          status: 'NEW',
        })
          .filter(
            (o) =>
              o.typeOrder === TypeOrderEnum.dealGrid &&
              (o.side === 'BUY' ? OrderSideEnum.buy : OrderSideEnum.sell) ===
                closingSide &&
              !(+o.executedQty > 0) &&
              isPastLimit(this.isLong, +o.origPrice, limits.keep),
          )
          .map((o) => this.mapOrderToGrid(o))
          // Only a level the ladder can give back.
          .filter((g) => ladders.get(`${g.minigridId}`)?.has(gridLevelKey(g)))
          .sort((a, b) => (+b.price - +a.price) * (this.isLong ? 1 : -1))
        for (const g of resting.slice(0, TP_HOLD_MAX_CANCELS)) {
          this.markHeldPastTp(g)
          pull.push(g)
        }
      }
      if (back.length || pull.length) {
        for (const g of back) {
          const id = `${g.minigridId}`
          this.pendingOrdersList.set(
            id,
            (this.pendingOrdersList.get(id) ?? []).concat(g),
          )
        }
        this.handleLog(
          `Deal ${dealId}: take profit hold, sending ${back.length} and taking off ${pull.length} grid level(s), limit ${limits?.send ?? 'none'}`,
        )
        await this.placeOrders(this.botId, deal.deal.symbol.symbol, dealId, {
          new: back,
          cancel: pull,
        })
      }
      await this.recordTpHold(dealId)
    }

    /** Spec 578 §2.7/§2.8: the nearest held price on the deal, 0 for none. */
    private async recordTpHold(dealId: string) {
      const deal = this.getDeal(dealId)
      if (!deal || deal.deal.status !== DCADealStatusEnum.open) {
        return
      }
      const prices = this.comboLiveMinigrids(dealId).flatMap((m) => {
        const keys = this.gridHeldPastTp.get(`${m.schema._id}`)
        return keys?.size
          ? m.currentOrders
              .filter((g) => keys.has(gridLevelKey(g)))
              .map((g) => +g.price)
          : []
      })
      const before = deal.deal.gridTpHold ?? 0
      const next = !prices.length
        ? 0
        : this.isLong
          ? Math.min(...prices)
          : Math.max(...prices)
      if (next === before) {
        return
      }
      deal.deal.gridTpHold = next
      await this.saveDeal(deal, { gridTpHold: next })
      if (!before) {
        this.botEventDb.createData({
          userId: this.userId,
          botId: this.botId,
          event: 'Grid orders',
          botType: this.botType,
          description: `Grid orders from ${next} are not on the exchange: Take Profit closes the deal before that price. They are placed if Take Profit moves or is turned off.`,
          paperContext: !!this.data?.paperContext,
          deal: dealId,
          symbol: deal.deal.symbol.symbol,
        })
      }
    }

    /**
     * Spec 336: is this minigrid level's order live, or filled with its fill
     * not taken up yet? Fills before `since` (the minigrid's last one) belong
     * to an earlier cycle of the level.
     */
    private minigridLevelOnBook(
      minigrid: FullMinigrid,
      level: Grid,
      since: number,
      now: number,
      except?: Order,
    ): boolean {
      // A fill at the same instant as the last one can still be queued, but
      // only within the same burst and while this process has seen that one:
      // after a restart, or once its record is evicted, it is the last fill.
      const sameInstant =
        this.comboGridFillsTaken.size > 0 && now - since < 60_000
      return this.getOrdersByStatusAndDealId({
        status: ['NEW', 'PARTIALLY_FILLED', 'FILLED'],
        dealId: minigrid.schema.dealId,
      }).some(
        (o) =>
          o.typeOrder === TypeOrderEnum.dealGrid &&
          `${o.minigridId}` === `${minigrid.schema._id}` &&
          o.clientOrderId !== except?.clientOrderId &&
          (o.side === 'BUY' ? OrderSideEnum.buy : OrderSideEnum.sell) ===
            level.side &&
          levelOf(minigrid.initialGrids, level.side, +(o.origPrice || o.price))
            ?.number === level.number &&
          (o.status !== 'FILLED' ||
            (!this.comboGridFillsTaken.has(o.clientOrderId) &&
              (sameInstant ? +o.updateTime >= since : +o.updateTime > since))),
      )
    }

    /**
     * Spec 389: is this a grid ENTRY (a long's buy, a short's sell) of a
     * minigrid the market is more than one grid step outside of? Exits and
     * unknown minigrids: false.
     */
    private isEntryOutOfRange(g: Grid, market: number): boolean {
      if (g.type !== TypeOrderEnum.dealGrid || !g.minigridId) {
        return false
      }
      const settings = this.getMinigrid(`${g.minigridId}`)?.schema.settings
      if (!settings) {
        return false
      }
      return isMarketBeyondMinigridRange({
        side: g.side === OrderSideEnum.buy ? 'BUY' : 'SELL',
        isLong: this.isLong,
        market,
        level: +g.price,
        lowPrice: +settings.lowPrice,
        topPrice: +settings.topPrice,
        levels: +settings.levels,
      })
    }

    /**
     * Spec 389: send again the entry levels held out of range once the price
     * is back within a step of their minigrid. They go through `placeOrders`,
     * so spec 336 still sends only the nearest passed one.
     */
    private async resumeOutOfRangeEntries(symbol: string, price: number) {
      if (!this.gridHeldOutOfRange.size || !(price > 0)) {
        return
      }
      const byDeal = new Map<string, Grid[]>()
      for (const [id, keys] of [...this.gridHeldOutOfRange]) {
        const m = this.getMinigrid(id)
        if (!m || m.schema.status === ComboMinigridStatusEnum.closed) {
          this.gridHeldOutOfRange.delete(id)
          continue
        }
        if (m.schema.symbol.symbol !== symbol) {
          continue
        }
        const ladder = new Set(m.currentOrders.map(gridLevelKey))
        for (const k of [...keys]) {
          if (!ladder.has(k)) {
            keys.delete(k)
          }
        }
        const back = m.currentOrders.filter(
          (g) =>
            keys.has(gridLevelKey(g)) && !this.isEntryOutOfRange(g, price),
        )
        for (const g of back) {
          keys.delete(gridLevelKey(g))
        }
        if (!keys.size) {
          this.gridHeldOutOfRange.delete(id)
        }
        if (back.length) {
          const dealId = `${m.schema.dealId}`
          byDeal.set(dealId, [...(byDeal.get(dealId) ?? []), ...back])
        }
      }
      for (const [dealId, back] of byDeal) {
        const deal = this.getDeal(dealId)
        if (
          !deal ||
          deal.deal.status !== DCADealStatusEnum.open ||
          deal.closeBySl ||
          deal.closeByTp ||
          this.isDealClosing(dealId)
        ) {
          continue
        }
        const live = this.getOrdersByStatusAndDealId({
          dealId,
          status: ['NEW', 'PARTIALLY_FILLED'],
        })
        const lines = back
          .filter(
            (g) =>
              !live.some(
                (o) =>
                  o.typeOrder === TypeOrderEnum.dealGrid &&
                  `${o.minigridId}` === `${g.minigridId}` &&
                  (o.side === 'BUY' ? OrderSideEnum.buy : OrderSideEnum.sell) ===
                    g.side &&
                  +o.origPrice === +g.price,
              ),
          )
          .map((g) => ({ ...g, newClientOrderId: this.getOrderId('CMB-GR') }))
        if (!lines.length) {
          continue
        }
        for (const g of lines) {
          const id = `${g.minigridId}`
          this.pendingOrdersList.set(
            id,
            (this.pendingOrdersList.get(id) ?? []).concat(g),
          )
        }
        this.handleLog(
          `Deal ${dealId}: market ${price} is back within a grid step of the minigrid range, sending ${lines.length} held entry level(s)`,
        )
        await this.placeOrders(this.botId, symbol, dealId, {
          new: lines,
          cancel: [],
        })
      }
    }

    /**
     * Spec 336: of the grid levels the market has passed, send the nearest of
     * each minigrid and side; its fill sends the next.
     */
    private async orderPassedGridLevels(
      symbol: string,
      dealId: string,
      orders: { new: Grid[]; cancel: Grid[] },
    ): Promise<{ new: Grid[]; cancel: Grid[] }> {
      const lines = orders.new.filter(
        (g) =>
          g.type === TypeOrderEnum.dealGrid &&
          !!this.getMinigrid(g.minigridId)?.initialGrids.length,
      )
      if (!lines.length) {
        return orders
      }
      const pair = this.getDeal(dealId)?.deal.symbol.symbol ?? symbol
      const market = await this.getLatestPrice(pair)
      // Spec 389: an entry of a minigrid the market has left more than a step
      // behind would trade at the market, far past its level, on a venue that
      // fills a through-the-book limit on arrival. It waits for the price.
      const outOfRange = lines.filter((g) => this.isEntryOutOfRange(g, market))
      const outIds = new Set(outOfRange.map((g) => g.newClientOrderId))
      const inRange = lines.filter((g) => !outIds.has(g.newClientOrderId))
      // A resting order this pass replaces is not in the way of its successor.
      const cancelled = new Set(orders.cancel.map((g) => g.newClientOrderId))
      const passed = orderPassedLevels({
        lines: inRange,
        market,
        ladder: (id) =>
          (this.getMinigrid(id)?.currentOrders ?? []).filter(
            (g) => !this.isEntryOutOfRange(g, market),
          ),
        onBook: (g) => {
          const m = this.getMinigrid(g.minigridId)
          return (
            !!m &&
            !cancelled.has(g.newClientOrderId) &&
            this.minigridLevelOnBook(
              m,
              g,
              +(m.schema.updateTime ?? 0) || 0,
              Date.now(),
            )
          )
        },
      })
      const { send } = passed
      const held = [...passed.held, ...outOfRange]
      for (const id of new Set(lines.map((g) => `${g.minigridId}`))) {
        this.gridHeldBehind.delete(id)
      }
      // A level decided here under spec 336 is no longer waiting on range.
      for (const g of inRange) {
        this.gridHeldOutOfRange.get(`${g.minigridId}`)?.delete(gridLevelKey(g))
      }
      for (const g of outOfRange) {
        const id = `${g.minigridId}`
        this.gridHeldOutOfRange.set(
          id,
          (this.gridHeldOutOfRange.get(id) ?? new Set()).add(gridLevelKey(g)),
        )
      }
      // Entries still waiting on range stay out of the previous book, so a
      // rebuild's diff offers them again (and this gate holds them again).
      for (const id of new Set(lines.map((g) => `${g.minigridId}`))) {
        const keys = this.gridHeldOutOfRange.get(id)
        if (!keys?.size) {
          this.gridHeldOutOfRange.delete(id)
          continue
        }
        const behind = this.gridHeldBehind.get(id) ?? new Set<string>()
        for (const k of keys) {
          behind.add(k)
        }
        this.gridHeldBehind.set(id, behind)
      }
      if (outOfRange.length) {
        this.handleLog(
          `Deal ${dealId}: ${outOfRange.length} grid entry level(s) wait, market ${market} is more than a grid step outside the minigrid range`,
        )
      }
      if (!held.length) {
        return orders
      }
      const heldIds = new Set(held.map((g) => g.newClientOrderId))
      for (const g of held) {
        const id = `${g.minigridId}`
        this.gridHeldBehind.set(
          id,
          (this.gridHeldBehind.get(id) ?? new Set()).add(gridLevelKey(g)),
        )
        this.pendingOrdersList.set(
          id,
          (this.pendingOrdersList.get(id) ?? []).filter(
            (o) => !heldIds.has(o.newClientOrderId),
          ),
        )
      }
      if (passed.held.length) {
        this.handleDebug(
          `Deal ${dealId}: ${passed.held.length} passed grid level(s) wait for a nearer one to fill, market ${market}`,
        )
      }
      const known = new Set(lines.map((g) => g.newClientOrderId))
      return {
        ...orders,
        new: [
          ...orders.new.filter((g) => !heldIds.has(g.newClientOrderId)),
          ...send
            .filter((g) => !known.has(g.newClientOrderId))
            .map((g) => ({
              ...g,
              newClientOrderId: this.getOrderId('CMB-GR'),
            })),
        ],
      }
    }

    /**
     * Spec `312`. A minigrid line keeps the size it was given when the minigrid
     * was built, and a restart sends it at that size again. When the venue's
     * minimum has risen since, the line is checked here, before it is sent:
     *
     * - spot: raised to the minimum when the deal's free funds pay for the
     *   difference (the minigrid line is resized with it, as the grid
     *   generator would have sized it);
     * - otherwise (futures, or not enough free funds): not sent, and the user
     *   is told once per pair until the condition clears.
     *
     * Fail-open (send as before) when the venue's minimum is unknown or the
     * check throws.
     */
    private async fitGridLevelsToVenueMinimum(
      symbol: string,
      dealId: string,
      orders: { new: Grid[]; cancel: Grid[] },
    ): Promise<{ new: Grid[]; cancel: Grid[] }> {
      // Coin-margined lines are whole contracts, not base: not checked here.
      if (this.coinm) {
        return orders
      }
      const levels = orders.new.filter(
        (g) => g.type === TypeOrderEnum.dealGrid && g.qty > 0,
      )
      if (!levels.length) {
        return orders
      }
      const key = standingConditionKey(gridLevelBelowExchangeMin, symbol)
      try {
        const ed = await this.getExchangeInfo(symbol)
        if (!ed) {
          return orders
        }
        const minQty = +(ed.baseAsset?.minAmount ?? 0) || 0
        const minNotional = +(ed.quoteAsset?.minAmount ?? 0) || 0
        if (!(minQty > 0) && !(minNotional > 0)) {
          return orders
        }
        const step = (await this.comboExitLotStep(symbol)) ?? 0
        const minimum = { minQty, minNotional, step }
        const deal = this.getDeal(dealId)
        const live = this.comboLiveMinigrids(dealId)
        const free = dealFreeFunds({
          currentBalances: deal?.deal.currentBalances ?? { base: 0, quote: 0 },
          committed: [
            ...live.flatMap((m) => m.currentOrders),
            ...this.getOrdersByStatusAndDealId({
              status: ['NEW', 'PARTIALLY_FILLED'],
              dealId,
            })
              .filter((o) => o.typeOrder !== TypeOrderEnum.dealGrid)
              .map((o) => ({
                side: o.side,
                price: +o.price,
                qty: +o.origQty - (+o.executedQty || 0),
              })),
            ...orders.new.filter((g) => g.type !== TypeOrderEnum.dealGrid),
          ],
        })
        // Raises spend the free funds nearest the price first, so a far
        // level never takes what a near one needs.
        let market = 0
        try {
          market = +(await this.getLatestPrice(symbol)) || 0
        } catch {
          // No price: the levels keep the order they came in.
        }
        // Spec 633: an exit is raised by what its own minigrid holds and does
        // not list, never by the base of another one.
        const rooms = new Map(
          [...this.comboKnownHoldings(live)].map(([id, held]) => [
            id,
            held -
              live
                .filter((m) => `${m.schema._id}` === id)
                .flatMap((m) => this.comboExitLines(m))
                .reduce((a, g) => a + g.qty, 0),
          ]),
        )
        const exit = this.isLong ? OrderSideEnum.sell : OrderSideEnum.buy
        const fit = fitLevelsToVenueMinimum({
          levels: levels
            .map((g) => ({
              id: g.newClientOrderId,
              side: g.side,
              price: g.price,
              qty: g.qty,
              ...(g.side === exit ? { grid: `${g.minigridId}` } : {}),
            }))
            .sort((a, b) =>
              market > 0
                ? Math.abs(a.price - market) - Math.abs(b.price - market)
                : 0,
            ),
          minimum,
          free,
          canRaise: !this.futures,
          rooms,
        })
        if (!fit.refused.length) {
          this.standingConditionLatch.clear(key)
        }
        if (!fit.raised.length && !fit.refused.length) {
          return orders
        }
        const byId = new Map(levels.map((g) => [g.newClientOrderId, g]))
        const touched = new Set<FullMinigrid>()
        for (const r of fit.raised) {
          const g = byId.get(r.id)
          if (!g) {
            continue
          }
          const levelKey = gridLevelKey(g)
          g.qty = r.to
          const m = live.find((l) => `${l.schema._id}` === `${g.minigridId}`)
          const line = m?.currentOrders.find((l) => gridLevelKey(l) === levelKey)
          if (m && line) {
            line.qty = r.to
            touched.add(m)
          }
          for (const p of this.pendingOrdersList.get(`${g.minigridId}`) ?? []) {
            if (p.newClientOrderId === g.newClientOrderId) {
              p.qty = r.to
            }
          }
          this.handleDebug(
            `Deal ${dealId}: grid level ${g.side} @${g.price} raised from ${r.from} to ${r.to}, the exchange minimum`,
          )
        }
        for (const m of touched) {
          await this.saveMinigridLines(m)
        }
        if (!fit.refused.length) {
          return orders
        }
        const refusedIds = new Set(fit.refused.map((r) => r.id))
        for (const g of levels) {
          if (refusedIds.has(g.newClientOrderId) && g.minigridId) {
            this.pendingOrdersList.set(
              `${g.minigridId}`,
              (this.pendingOrdersList.get(`${g.minigridId}`) ?? []).filter(
                (o) => o.newClientOrderId !== g.newClientOrderId,
              ),
            )
          }
        }
        this.handleDebug(
          `Deal ${dealId}: ${fit.refused.length} grid level(s) not sent, below the exchange minimum ${minQty} / ${minNotional}`,
        )
        if (this.standingConditionLatch.shouldReport(key, +new Date())) {
          this.handleErrors(
            venueMinimumRefusalMessage({
              pair: symbol,
              dealId,
              refused: fit.refused,
              minimum,
              futures: this.futures,
            }),
            'placeOrders',
            '',
            false,
            true,
            true,
            false,
            symbol,
          )
        }
        return {
          ...orders,
          new: orders.new.filter((g) => !refusedIds.has(g.newClientOrderId)),
        }
      } catch (e) {
        this.handleWarn(
          `Deal ${dealId}: exchange minimum check of grid levels skipped: ${(e as Error)?.message ?? e}`,
        )
        return orders
      }
    }
    /**
     * Spot sell levels kept within what the deal holds, nearest the price
     * first ({@link planExitsWithinHoldings}). On a pair with a coarse
     * quantity step every level is at least one lot, and together they can
     * ask for more base than the deal holds; the venue would refuse the rest
     * on every retry, in whatever order they happened to be sent. Levels that
     * do not fit are not sent, and a resting level far from the price is
     * taken off the book when a nearer one is waiting for its base. Every
     * placement pass offers held levels again, so they go back on the book
     * when the deal holds enough. Fail-open: on any error the pass is sent as
     * it was.
     */
    private async fitExitsToHoldings(
      symbol: string,
      dealId: string,
      orders: { new: Grid[]; cancel: Grid[] },
    ): Promise<{ new: Grid[]; cancel: Grid[] }> {
      if (this.futures || this.coinm || !this.isLong) {
        return orders
      }
      const exit = OrderSideEnum.sell
      const lines = orders.new.filter(
        (g) =>
          g.type === TypeOrderEnum.dealGrid && g.side === exit && +g.qty > 0,
      )
      if (!lines.length) {
        return orders
      }
      const key = standingConditionKey(gridExitsOverHoldings, symbol)
      try {
        const deal = this.getDeal(dealId)
        if (!deal || deal.deal.status !== DCADealStatusEnum.open) {
          return orders
        }
        const cancelled = new Set(orders.cancel.map((g) => g.newClientOrderId))
        const inPass = new Set(lines.map(gridLevelKey))
        const levelOf = (o: Order) =>
          gridLevelKey({
            minigridId: o.minigridId,
            side: o.side,
            price: o.origPrice || o.price,
          })
        const remaining = (o: Order) =>
          Math.max(0, +o.origQty - (+o.executedQty || 0))
        const sells = this.getOrdersByStatusAndDealId({
          dealId,
          status: ['NEW', 'PARTIALLY_FILLED'],
        }).filter(
          (o) => o.side === 'SELL' && !cancelled.has(o.clientOrderId),
        )
        const resting = sells.filter(
          (o) =>
            o.typeOrder === TypeOrderEnum.dealGrid && !inPass.has(levelOf(o)),
        )
        const otherExits = sells
          .filter((o) => o.typeOrder !== TypeOrderEnum.dealGrid)
          .reduce((a, o) => a + remaining(o), 0)
        const capacity =
          Math.abs(+(deal.deal.currentBalances?.base ?? 0) || 0) - otherExits
        const step = (await this.comboExitLotStep(symbol)) ?? 0
        const plan = planExitsWithinHoldings({
          candidates: [
            ...lines.map((g) => ({
              key: gridLevelKey(g),
              price: +g.price,
              qty: +g.qty,
              resting: false,
              cancellable: true,
            })),
            ...resting.map((o) => ({
              key: levelOf(o),
              price: +(o.origPrice || o.price),
              qty: remaining(o),
              resting: true,
              cancellable: !(+o.executedQty > 0),
            })),
          ],
          capacity,
          // The exit lines are already trimmed to the position; what is left
          // over is the venue minimum. Half a percent is rounding.
          tolerance: capacity * 0.005,
          isLong: this.isLong,
        })
        const hold = new Set(plan.hold)
        const pull = new Set(plan.pull)
        // Levels sent in this pass are no longer held.
        for (const g of lines) {
          if (!hold.has(gridLevelKey(g))) {
            this.gridHeldOverHoldings.get(`${g.minigridId}`)?.delete(gridLevelKey(g))
          }
        }
        if (!hold.size && !pull.size) {
          this.standingConditionLatch.clear(key)
          return orders
        }
        const mark = (minigridId: string | undefined, k: string) => {
          const id = `${minigridId ?? ''}`
          this.gridHeldOverHoldings.set(
            id,
            (this.gridHeldOverHoldings.get(id) ?? new Set()).add(k),
          )
        }
        const heldLines = lines.filter((g) => hold.has(gridLevelKey(g)))
        const heldIds = new Set(heldLines.map((g) => g.newClientOrderId))
        for (const g of heldLines) {
          mark(g.minigridId, gridLevelKey(g))
          if (g.minigridId) {
            this.pendingOrdersList.set(
              `${g.minigridId}`,
              (this.pendingOrdersList.get(`${g.minigridId}`) ?? []).filter(
                (o) => o.newClientOrderId !== g.newClientOrderId,
              ),
            )
          }
        }
        const pulled = resting
          .filter((o) => pull.has(levelOf(o)))
          .map((o) => {
            mark(o.minigridId, levelOf(o))
            const line = this.mapOrderToGrid(o)
            ;(this.pulledExits ??= new WeakMap()).set(line, o.clientOrderId)
            return line
          })
        this.handleLog(
          `Deal ${dealId}: grid sells ask ${plan.asked} of ${plan.capacity} held (step ${step}), not sending ${heldLines.map((g) => g.price).join(', ') || 'none'}, taking off ${pulled.map((g) => g.price).join(', ') || 'none'}`,
        )
        if (this.standingConditionLatch.shouldReport(key, Date.now())) {
          await this.postUserNotice(
            exitsOverHoldingsMessage({
              pair: symbol,
              dealId,
              held: [...heldLines, ...pulled].map((g) => g.price),
              asked: plan.asked,
              capacity: plan.capacity,
              step,
            }),
            symbol,
            MessageTypeEnum.warning,
            'Bot warning',
            'Grid sell levels over holdings',
          )
        }
        return {
          new: orders.new.filter((g) => !heldIds.has(g.newClientOrderId)),
          cancel: [...orders.cancel, ...pulled],
        }
      } catch (e) {
        this.handleWarn(
          `Deal ${dealId}: holdings check of grid sells skipped: ${(e as Error)?.message ?? e}`,
        )
        return orders
      }
    }

    /**
     * Spec 464: say what became of the cancel of a sell taken off the book by
     * {@link fitExitsToHoldings}. An accepted cancel the exchange still answers
     * as NEW, and one that finds no order, otherwise leave no trace. Logging
     * only: the cancel itself is the base class's, unchanged.
     */
    override async cancelGridOnExchange(
      order: Grid,
      cancelPartiallyFilled = false,
      removeFromLocal = true,
      promotePartialToFilled = true,
    ) {
      const send = () =>
        super.cancelGridOnExchange(
          order,
          cancelPartiallyFilled,
          removeFromLocal,
          promotePartialToFilled,
        )
      const pulledId = this.pulledExits?.get(order)
      if (!pulledId) {
        return send()
      }
      const label = `Deal ${order.dealId}: grid sell ${pulledId} ${order.price} taken off`
      const found = this.findOrderForGrid(order, cancelPartiallyFilled)
      if (!found) {
        this.handleLog(
          `${label}: no matching resting order (qty ${order.qty}), no cancel sent`,
        )
        return send()
      }
      // Read now: the cancel copies the exchange's answer over the order.
      const target = `${found.clientOrderId} (exchange id ${found.orderId})`
      const refusals = (this.pulledExitRefusals ??= new Map())
      refusals.delete(found.clientOrderId)
      try {
        const result = await send()
        const refused = refusals.get(found.clientOrderId)
        this.handleLog(
          `${label}: cancel of ${target} ${
            refused !== undefined
              ? `refused: ${refused}`
              : result
                ? `answered ${result.status}, executed ${result.executedQty}`
                : 'returned no order and no reason'
          }`,
        )
        return result
      } catch (e) {
        this.handleLog(
          `${label}: cancel of ${target} failed: ${(e as Error)?.message ?? e}`,
        )
        throw e
      } finally {
        refusals.delete(found.clientOrderId)
      }
    }

    /** Spec 464: keep the reason for {@link cancelGridOnExchange}'s log line. */
    protected override noteCancelRefused(order: Order, reason: string) {
      super.noteCancelRefused(order, reason)
      this.pulledExitRefusals?.set(order.clientOrderId, reason)
    }

    /** Is this grid level held because the deal does not hold enough base? */
    private isHeldOverHoldings(level: {
      minigridId?: string | null
      side: string
      price: string | number
    }) {
      return !!this.gridHeldOverHoldings
        ?.get(`${level.minigridId ?? ''}`)
        ?.has(gridLevelKey(level))
    }

    override clearClassProperties(clearRedis = false, start = false) {
      super.clearClassProperties(clearRedis, start)
      this.minigrids = new Map()
      this.lastMinigridOrder = new Map()
      this.comboGridFillsTaken = new Map()
      this.gridHeldBehind = new Map()
      this.gridHeldOutOfRange = new Map()
      this.gridHeldPastTp = new Map()
      this.gridHeldOverHoldings = new Map()
      for (const timer of (this.tpHoldTimers ?? new Map()).values()) {
        clearTimeout(timer)
      }
      this.tpHoldTimers = new Map()
      this.tpHoldFilled = new Set()
      this.usedOrderId = new Map()
      this.closesRunning = new Map()
      this.closeRequested = new Set()
      this.gridShortfallHolds = new Map()
      this.gridShortfallRefused = new Map()
      for (const timer of (this.marketEntryRecheckTimers ?? new Map()).values()) {
        clearTimeout(timer)
      }
      this.marketEntryRecheckTimers = new Map()
    }

    /**
     * Ask the venue about a MARKET base entry `marketEntryRecheckDelayMs`
     * after its placement answer, if the row is still live then. One pending
     * check per deal. Spec 235 §4.3.
     */
    armMarketEntryRecheck(order: Order, attempt = 1) {
      const dealId = order.dealId
      if (
        !dealId ||
        attempt > marketEntryRecheckMaxAttempts ||
        !marketEntryNeedsRecheck({
          order,
          dealStatus: this.getDeal(dealId)?.deal.status,
        })
      ) {
        return
      }
      const timers = (this.marketEntryRecheckTimers ??= new Map())
      const pending = timers.get(dealId)
      if (pending) {
        clearTimeout(pending)
      }
      const timer = setTimeout(() => {
        timers.delete(dealId)
        this.recheckMarketEntry(
          order.clientOrderId,
          order.symbol,
          dealId,
          attempt,
        ).catch((e) =>
          this.handleWarn(
            `Cannot re-check base order ${order.clientOrderId} of deal ${dealId}: ${(e as Error)?.message ?? e}`,
          ),
        )
      }, marketEntryRecheckDelayMs)
      timers.set(dealId, timer)
    }

    /**
     * The re-check itself: read the order from the venue through the
     * unknown-order lookup (`justPlaced`, so a lookup that gets no answer
     * never writes the order off) and book a FILLED answer through the
     * ordinary fill path. Places, cancels and re-places nothing. Spec 235 §4.3.
     */
    async recheckMarketEntry(
      clientOrderId: string,
      symbol: string,
      dealId: string,
      attempt: number,
    ) {
      if (!this.shouldProceed()) {
        return
      }
      const held = this.getOrderFromMap(clientOrderId)
      if (
        !held ||
        !marketEntryNeedsRecheck({
          order: held,
          dealStatus: this.getDeal(dealId)?.deal.status,
        })
      ) {
        return
      }
      this.handleLog(
        `Base order ${clientOrderId} of deal ${dealId} is still ${held.status} ${marketEntryRecheckDelayMs / 1000}s after placement with no fill report. Asking the exchange (${attempt}/${marketEntryRecheckMaxAttempts})`,
      )
      const filled = await this._handleUnknownOrder(clientOrderId, symbol, true)
      if (filled?.status === 'FILLED') {
        return await this.handleUnknownOrder(filled)
      }
      const now = this.getOrderFromMap(clientOrderId)
      if (now) {
        this.armMarketEntryRecheck(now, attempt + 1)
      }
    }

    override async afterBotStop() {
      // super handles stopPriceTimer / stopReconcileSweep /
      // stopQuantRulesRetries — combo bots arm the price timer + reconcile
      // sweep via the inherited DCA start().
      await super.afterBotStop()
      for (const m of this.allMinigrids) {
        await this.processCloseMinigrid(m.schema._id)
      }
    }

    override async processFilledOrder(order: Order): Promise<void> {
      const funds = await this.routeFilledOrder(order)
      if (funds) {
        // Awaited so the request that sent a synchronously filled order
        // returns only once the deal is booked and its book rebuilt. Booked
        // OUTSIDE the processing lock: the booking takes this deal's update
        // lock, and a holder of that lock (a regular or grid fill, a funds
        // rebuild) re-enters processing through its cancel loop
        // (`placeOrders` → `handleUnknownOrder`) for an order its cancel
        // finds FILLED. Holding the processing lock while waiting for the
        // update lock takes the two in opposite orders, and the mutex has no
        // timeout, so the deal would stop processing for good.
        await this.bookComboFunds(funds)
      }
    }

    /**
     * The body of `processFilledOrder`, under the per-deal processing lock.
     * Routes the fill to its handler and returns a funds fill to book, which
     * the caller books once this lock is released.
     */
    @IdMute(
      mutex,
      (order: Order) =>
        `${order.botId}process${order.symbol}${order.dealId ?? ''}`,
    )
    private async routeFilledOrder(order: Order): Promise<Order | null> {
      if (!this.shouldProceed()) {
        this.handleLog(
          this.notProceedMessage(`processFilledOrder ${order.clientOrderId}`),
        )
        return null
      }
      if (!this.loadingComplete) {
        this.runAfterLoadingQueue.push(() =>
          this.processFilledOrder.bind(this)(order),
        )
        this.handleLog('Loading not complete yet')
        return null
      }
      this.handleLog(
        `Processing ${order.clientOrderId} ${order.typeOrder} ${order.dcaLevel}`,
      )
      if (order.typeOrder === TypeOrderEnum.dealStart) {
        // Spec `228` §4.4: the pair's book took an entry.
        this.clearRefusedBaseEntries(order.symbol)
      }
      if (
        +(this.lastFilledOrderMap.get(order.symbol)?.updateTime ?? '0') <
        +order.updateTime
      ) {
        this.lastFilledOrderMap.set(order.symbol, order)
      }
      const { dealId, clientOrderId } = order
      // Main-app spec 047: an add / reduce funds fill scales the deal. It is
      // not a DCA order (no minigrid, no level) and not a close. Routed
      // BEFORE the processed-once guard: the fill can reach here from the
      // stream, from the send's reply and from a venue lookup, in any order,
      // and whichever comes first books it — the booking itself is keyed by
      // the funds id and a second one is a no-op.
      const funds = dealId ? this.comboFundsOrder(order) : null
      if (funds) {
        this.processedFilled.set(
          `${dealId}`,
          (this.processedFilled.get(`${dealId}`) ?? new Set()).add(
            clientOrderId,
          ),
        )
        this.comboFundsSettled.add(
          (funds.addFundsId || funds.reduceFundsId) as string,
        )
        // Booked by `processFilledOrder` once this lock is released. A funds
        // order is still never in a rebuild's cancel set (`findOrderForGrid`).
        return funds
      }
      const getSet = dealId
        ? (this.processedFilled.get(dealId) ?? new Set<string>())
        : new Set<string>()
      if (dealId && !getSet.has(clientOrderId)) {
        this.processedFilled.set(dealId, getSet.add(clientOrderId))
        // Spec `225`: a remainder sweep re-placed as LIMIT on a closed deal.
        if (await this.bookLimitRemainderSweep(order)) {
          return null
        }
        if (
          order.typeOrder === TypeOrderEnum.dealTP &&
          (order.clientOrderId.indexOf('D-SR') === -1 ||
            order.clientOrderId.indexOf('DSR') === -1)
        ) {
          this.allowToPlaceOrders.delete(dealId)
          this.trackClosingFill(
            dealId,
            this.closeDeal(this.botId, dealId, order),
          )
        }
        if (order.typeOrder === TypeOrderEnum.dealGrid) {
          const booking = this.updateMinigrid(order)
          if (this.isClosingOrder(order)) {
            this.trackClosingFill(dealId, booking)
          }
        }
        if (order.typeOrder === TypeOrderEnum.dealStart) {
          this.startDeal(order)
        }
        if (order.typeOrder === TypeOrderEnum.dealRegular) {
          this.ordersInBetweenUpdates.add(order.clientOrderId)
          this.updateDeal(this.botId, order)
        }
        if (order.typeOrder === TypeOrderEnum.fee) {
          this.processFeeOrder(this.botId, order)
        }
        if (order.typeOrder === TypeOrderEnum.rebalance) {
          this.processRebalanceOrder(order)
        }
      } else {
        this.handleLog(`Order ${clientOrderId} was already processed`)
      }
      return null
    }
    /**
     * Main-app spec 047 — add funds to a Combo deal: every rung (base order and
     * each DCA level) is scaled by one factor `k > 1`. See
     * `combo/comboDealFunds.ts`.
     */
    @IdMute(
      mutex,
      (botId: string, dealId: string) => `comboFunds${botId}${dealId}`,
    )
    override async addDealFunds(
      _botId: string,
      dealId: string,
      settings: AddFundsSettings,
      _fromWebhook = false,
    ) {
      const _id = this.startMethod('addDealFunds')
      try {
        await this.changeComboDealFunds('add', dealId, settings)
      } finally {
        this.endMethod(_id)
      }
    }

    /** Main-app spec 047 — reduce funds: the same scaling with `k < 1`. */
    @IdMute(
      mutex,
      (botId: string, dealId: string) => `comboFunds${botId}${dealId}`,
    )
    override async reduceDealFunds(
      _botId: string,
      dealId: string,
      settings: AddFundsSettings,
      _fromWebhook = false,
    ) {
      const _id = this.startMethod('reduceDealFunds')
      try {
        await this.changeComboDealFunds('reduce', dealId, settings)
      } finally {
        this.endMethod(_id)
      }
    }

    /**
     * A reduce that covers everything is carried out as a close: an info
     * event on the deal, not a refused action.
     */
    private reportComboFundsClose(
      message: string,
      d: FullDeal<CleanComboDealsSchema>,
    ) {
      this.handleLog(`Reduce funds | Combo deal ${d.deal._id}: ${message}`)
      this.botEventDb.createData({
        userId: this.userId,
        botId: this.botId,
        event: 'Deal',
        botType: this.botType,
        description: message,
        paperContext: !!this.data?.paperContext,
        deal: d.deal._id,
        symbol: d.deal.symbol.symbol,
        type: MessageTypeEnum.info,
      })
    }

    /** The deal's DCA levels that have not filled, as the ladder last built them. */
    comboUnfilledLevels(d: FullDeal<CleanComboDealsSchema>) {
      return d.initialOrders.filter(
        (o) =>
          o.type === TypeOrderEnum.dealRegular &&
          (o.dcaLevel ?? 0) > (d.deal.lastFilledLevel ?? 0),
      )
    }

    /** The deal's minigrids that still trade. */
    comboLiveMinigrids(dealId: string) {
      return this.getMinigridByDealId({ dealId }).filter(
        (m) => m.schema.status !== ComboMinigridStatusEnum.closed,
      )
    }

    /**
     * Is an add / reduce funds order of this deal still on its way? Only one
     * runs at a time: the next one is sized on the position the previous one
     * leaves. A pending entry whose order is no longer live (lost over a
     * restart) does not block.
     */
    private comboFundsInFlight(d: FullDeal<CleanComboDealsSchema>) {
      if (
        this.comboFundsSent.has(d.deal._id) ||
        (this.comboFundsBooking.get(d.deal._id) ?? 0) > 0 ||
        // A change that has not finished (booked and rebuilt) — refused with
        // a message, never left waiting.
        !!d.deal.comboFundsRebuild
      ) {
        return true
      }
      const orders = this.getOrdersByStatusAndDealId({
        dealId: d.deal._id,
        status: ['NEW', 'PARTIALLY_FILLED'],
      })
      const live = (id: string) =>
        orders.some((o) => o.addFundsId === id || o.reduceFundsId === id)
      return [
        ...(d.deal.pendingAddFunds ?? []),
        ...(d.deal.pendingReduceFunds ?? []),
      ].some((p) => live(p.id))
    }

    private async changeComboDealFunds(
      direction: ComboFundsDirection,
      dealId: string,
      settings: AddFundsSettings,
    ) {
      const label = direction === 'add' ? 'Add funds' : 'Reduce funds'
      this.handleDebug(
        `${label} | Combo deal ${dealId}: ${settings.qty} ${settings.asset}, type ${settings.type ?? 'fixed'}`,
      )
      if (!this.data) {
        return
      }
      // A trigger price is DCA-only: sending it now at market would be the
      // opposite of what was asked, so refuse it instead.
      if (settings.triggerPrice) {
        return this.handleErrors(
          `${label} refused: Combo deals add and reduce funds at market, without a trigger price`,
          '',
          '',
          false,
        )
      }
      // Only a user's request scales a Combo deal; the DCA-only uses of
      // `addDealFunds` (base remainder, single-position entry) never apply.
      if (settings.baseRemainder || settings.positionEntry) {
        return
      }
      const d = this.getDeal(dealId)
      if (!d) {
        return this.reportUserRefusal(`Cannot find deal to ${direction} funds`)
      }
      const symbol = d.deal.symbol.symbol
      const refuse = (reason: string) => this.reportUserRefusal(reason, symbol)
      if (d.deal.status !== DCADealStatusEnum.open) {
        return refuse(
          direction === 'add'
            ? 'Funds can only be added to deals with status open'
            : 'Funds can only be reduced in deal with status open',
        )
      }
      if (settings.useLimitPrice && settings.limitPrice) {
        return refuse(
          `${label} with a limit price is not supported for Combo deals. Send it without a price to use a market order`,
        )
      }
      // A previous change whose order already ended but was never booked
      // (its fill reported on a path that did not book it) is booked now, so
      // it neither blocks this request nor is lost.
      await this.settleEndedComboFunds(dealId)
      const current = this.getDeal(dealId) ?? d
      if (this.comboFundsInFlight(current)) {
        return refuse(
          `${label} refused: a previous add or reduce funds order of this deal is still being processed. Try again once it has filled`,
        )
      }
      const price = await this.getLatestPrice(symbol)
      if (!price) {
        return refuse(`${label} refused: cannot get price`)
      }
      const ed = await this.getExchangeInfo(symbol)
      const minBase = ed?.baseAsset.minAmount ?? 0
      // A coin-margined line is whole contracts of `quoteAsset.minAmount`
      // quote each (Bitget sizes those in coins), so one contract is its
      // notional minimum.
      const contracts = this.coinm && !this.isBitget
      const contractValue = ed?.quoteAsset.minAmount ?? 0
      const minQuote =
        this.coinm && !contracts ? 0 : (ed?.quoteAsset.minAmount ?? 0)
      const unfilled = this.comboUnfilledLevels(d)
      const positionBase = comboPositionBase({
        isLong: this.isLong,
        initialBalances: d.deal.initialBalances,
        currentBalances: d.deal.currentBalances,
      })
      const scale = comboFundsScale({
        direction,
        type: settings.type,
        asset: settings.asset,
        qty: +settings.qty,
        price,
        positionBase,
        unfilled: unfilled.map((o) => ({ qty: o.qty, price: o.price })),
      })
      if (scale.kind === 'invalid') {
        return refuse(`${label} refused: ${scale.reason}`)
      }
      if (scale.kind === 'close') {
        this.reportComboFundsClose(
          'Reduce funds covers the whole deal, so the deal is closed',
          d,
        )
        return this.closeDealById(
          this.botId,
          dealId,
          CloseDCATypeEnum.closeByMarket,
          undefined,
          undefined,
          undefined,
          false,
          `${price}`,
          undefined,
          undefined,
          DCACloseTriggerEnum.auto,
        )
      }
      const { k } = scale
      const lines = [
        ...this.comboLiveMinigrids(dealId).flatMap((m) =>
          m.currentOrders.map((g) => ({ qty: g.qty, price: g.price })),
        ),
        ...unfilled.map((o) => ({ qty: o.qty, price: o.price })),
      ]
      const verdict = comboFundsMinimumVerdict({ k, lines, minBase, minQuote })
      if (verdict.refuse) {
        return refuse(
          comboFundsMinimumRefusalMessage((1 - k) * 100, verdict.maxReducePerc),
        )
      }
      const precision = await this.baseAssetPrecision(symbol)
      const orderQtyFor = (base: number) =>
        contracts
          ? this.math.round(
              comboContractSize({
                qty: Math.abs(k - 1) * base,
                price,
                contractValue,
                direction,
              }).qty,
              precision,
            )
          : this.math.round(Math.abs(k - 1) * base, precision)
      let orderQty = orderQtyFor(positionBase)
      if (direction === 'reduce' && orderQty >= positionBase) {
        this.reportComboFundsClose(
          'Reduce funds covers the whole position, so the deal is closed',
          d,
        )
        return this.closeDealById(
          this.botId,
          dealId,
          CloseDCATypeEnum.closeByMarket,
          undefined,
          undefined,
          undefined,
          false,
          `${price}`,
          undefined,
          undefined,
          DCACloseTriggerEnum.auto,
        )
      }
      if (
        !(orderQty > 0) ||
        orderQty < minBase ||
        // A whole number of contracts is at least one, give or take rounding.
        orderQty * price < minQuote * (contracts ? 1 - 1e-6 : 1)
      ) {
        return refuse(
          `${label} refused: the order for the deal's position, ${orderQty} ${d.deal.symbol.baseAsset}, is below the exchange minimum order size`,
        )
      }
      const fundsId = v4()
      // Durable until the change is booked and its book rebuilt, or ends with
      // nothing executed: a restart in between loads the deal from the
      // database and finishes the change (§2.3.7). Written before a reduce
      // takes the book down, and before a fill the venue reports with the
      // send could be booked.
      d.deal.comboFundsRebuild = fundsId
      await this.saveDeal(d, { comboFundsRebuild: fundsId })
      let sentBase = positionBase
      if (direction === 'reduce') {
        // The grid sells hold the base a long sells here (and on futures a
        // reduce-only grid line could outlive the position): take the book
        // down first. The fill re-places it scaled; a refusal re-places it as
        // it was.
        // Spec `373`: a reduce re-sizes the deal. A partly sold take profit
        // is kept as a partial take profit, never promoted into a close.
        await this.cancelAllOrder(price, dealId, true, false, undefined, true)
        const after = this.getDeal(dealId) ?? d
        if (after.deal.status !== DCADealStatusEnum.open) {
          return
        }
        // What partial take profits sold is not in the ledger until the deal
        // closes; the account no longer holds it.
        sentBase = Math.max(
          0,
          comboPositionBase({
            isLong: this.isLong,
            initialBalances: after.deal.initialBalances,
            currentBalances: after.deal.currentBalances,
          }) - partialTpSold(after.deal.tpHistory),
        )
        orderQty = Math.min(orderQtyFor(sentBase), sentBase)
      }
      const add = direction === 'add'
      const buy = add === this.isLong
      const asked = {
        qty: settings.qty,
        asset: settings.asset,
        type: settings.type,
      }
      const order: Order = {
        symbol,
        orderId: '-1',
        clientOrderId: this.getOrderId(add ? 'CMB-ROA' : 'D-TPR'),
        updateTime: +new Date(),
        price: `${price}`,
        origQty: `${orderQty}`,
        executedQty: '0',
        status: 'NEW',
        origPrice: `${price}`,
        cummulativeQuoteQty: `${price * orderQty}`,
        side: buy ? 'BUY' : 'SELL',
        baseAsset: d.deal.symbol.baseAsset,
        quoteAsset: d.deal.symbol.quoteAsset,
        exchange: this.data.exchange,
        exchangeUUID: this.data.exchangeUUID,
        typeOrder: add ? TypeOrderEnum.dealRegular : TypeOrderEnum.dealTP,
        botId: this.botId,
        userId: this.userId,
        type: 'MARKET',
        transactTime: new Date().getTime(),
        fills: [],
        dealId,
        positionSide: this.hedge
          ? this.isLong
            ? PositionSide.LONG
            : PositionSide.SHORT
          : PositionSide.BOTH,
        ...(add
          ? { addFundsId: fundsId, addFundsRequest: asked }
          : { reduceFundsId: fundsId, reduceFundsRequest: asked }),
      }
      this.handleLog(
        `${label} | Combo deal ${dealId}: scale ${k}, ${order.side} ${orderQty} at market for position ${sentBase}, order ${order.clientOrderId}`,
      )
      this.comboFundsSent.set(dealId, {
        id: fundsId,
        positionBase: sentBase,
        direction,
        clientOrderId: order.clientOrderId,
      })
      // The request as sent, durable before the send: the fill is booked on
      // the position it was sized on, whichever path books it and whenever
      // (a restart found it booked from a later position, k 1.36 for 1.3).
      const request = {
        id: fundsId,
        clientOrderId: order.clientOrderId,
        direction,
        positionBase: sentBase,
        k,
      }
      const stored = this.getDeal(dealId) ?? d
      stored.deal.comboFundsRequest = request
      await this.saveDeal(stored, { comboFundsRequest: request })
      const result = await this.sendOrderToExchange(order)
      if (!result) {
        // Refused or failed: the refusal is reported by the send. Nothing was
        // scaled; a reduce puts back the book it took down.
        if (this.comboFundsSent.get(dealId)?.id === fundsId) {
          this.comboFundsSent.delete(dealId)
        }
        const live = this.getDeal(dealId)
        if (live && live.deal.status === DCADealStatusEnum.open) {
          if (direction === 'reduce') {
            await this.rebuildDealOrders(live, dealId, { keepLevels: true })
          }
          await this.completeComboFundsRebuild(
            this.getDeal(dealId) ?? live,
            fundsId,
          )
        }
        return
      }
      // The venue's fill may have reached the order map before (or instead
      // of) the reply: a reply built from a local row the stream had already
      // moved on reads FILLED there and not here. Either way it is booked
      // now; a booking already done is a no-op.
      const local = this.getOrderFromMap(order.clientOrderId)
      const filled =
        result.status === 'FILLED'
          ? result
          : local?.status === 'FILLED'
            ? local
            : undefined
      if (filled) {
        // Awaited: the request holds this deal's funds lock until the fill is
        // booked and the book rebuilt, so the next request is sized on the
        // position this one leaves.
        await this.processFilledOrder({
          ...filled,
          addFundsId: order.addFundsId,
          reduceFundsId: order.reduceFundsId,
        })
        return
      }
      const live = this.getDeal(dealId) ?? d
      // The venue can report the order done before the send returns. Its fill
      // (or cancel) is booked from that report; a pending entry written after
      // it would stay behind and count in the deal's balances.
      if (
        this.comboFundsSettled.has(fundsId) ||
        (live.deal.fundsScale ?? []).some((f) => f.id === fundsId) ||
        live.deal.status !== DCADealStatusEnum.open
      ) {
        this.handleDebug(
          `${label} | Combo deal ${dealId}: order ${order.clientOrderId} already reported, no pending entry`,
        )
        return
      }
      const entry = {
        qty: `${orderQty}`,
        asset: OrderSizeTypeEnum.base,
        useLimitPrice: false,
        limitPrice: `${price}`,
        id: fundsId,
        positionBase: sentBase,
      } as AddFundsSettings & { id: string }
      if (add) {
        live.deal.pendingAddFunds = [
          ...(live.deal.pendingAddFunds ?? []),
          entry,
        ]
        this.saveDeal(live, { pendingAddFunds: live.deal.pendingAddFunds })
      } else {
        live.deal.pendingReduceFunds = [
          ...(live.deal.pendingReduceFunds ?? []),
          entry,
        ]
        this.saveDeal(live, {
          pendingReduceFunds: live.deal.pendingReduceFunds,
        })
      }
    }

    /**
     * Book a funds fill with the deal marked as booking from the moment the
     * fill is reported until the booking — book rebuild and balances included
     * — has finished. A request in that window is refused instead of being
     * sized on the position before the fill.
     */
    private async bookComboFunds(order: Order) {
      const dealId = order.dealId ?? ''
      this.comboFundsBooking.set(
        dealId,
        (this.comboFundsBooking.get(dealId) ?? 0) + 1,
      )
      try {
        await this.applyComboFundsFill(order)
      } finally {
        const left = (this.comboFundsBooking.get(dealId) ?? 1) - 1
        if (left > 0) {
          this.comboFundsBooking.set(dealId, left)
        } else {
          this.comboFundsBooking.delete(dealId)
        }
      }
    }

    /**
     * Main-app spec 047. Book an add / reduce funds fill and scale the deal by
     * what it executed: every live minigrid's budget, every unfilled DCA
     * level's size offset, then re-place the deal's book. The fill is not a
     * DCA order — no minigrid, no level — and a reduce does not close.
     */
    @IdMute(mutex, (order: Order) => `${order.botId}update${order.dealId}`)
    private async applyComboFundsFill(order: Order) {
      const _id = this.startMethod('applyComboFundsFill')
      try {
        await this.bookComboFundsFill(order)
      } finally {
        // Only now is the order's effect on the deal fully in place.
        const fundsId = order.addFundsId || order.reduceFundsId
        if (
          order.dealId &&
          this.comboFundsSent.get(order.dealId)?.id === fundsId
        ) {
          this.comboFundsSent.delete(order.dealId)
        }
        this.endMethod(_id)
      }
    }

    private async bookComboFundsFill(order: Order) {
      const dealId = order.dealId
      const direction: ComboFundsDirection = order.addFundsId ? 'add' : 'reduce'
      const fundsId = (order.addFundsId || order.reduceFundsId) as string
      const sent = dealId ? this.comboFundsSent.get(dealId) : undefined
      const d = dealId ? this.getDeal(dealId) : undefined
      const price = +order.price
      const executed = +order.executedQty
      if (!dealId || !d || d.deal.status !== DCADealStatusEnum.open) {
        if (dealId && executed > 0 && order.botId === this.botId) {
          const message = `${direction === 'add' ? 'Add' : 'Reduce'} funds order ${order.clientOrderId} filled ${executed} ${order.baseAsset} after deal ${dealId} was closed`
          this.handleWarn(message)
          if (direction === 'add') {
            // Coins bought for a deal that has closed meanwhile. A late fill
            // is its own quantity: it is sold even when the deal's remainder
            // already was.
            await this.sellRemainder(
              dealId,
              executed,
              price,
              false,
              d,
              true,
              false,
              true,
            )
            await this.reportUserRefusal(
              `${message}. The bought coins are sold at market`,
              order.symbol,
            )
          } else {
            await this.reportUserRefusal(
              `${message}. Check the ${order.baseAsset} balance on the exchange`,
              order.symbol,
            )
          }
        }
        return
      }
      if ((d.deal.fundsScale ?? []).some((f) => f.id === fundsId)) {
        return this.handleDebug(
          `Funds fill ${order.clientOrderId} of deal ${dealId} already booked`,
        )
      }
      const pendingList =
        direction === 'add'
          ? (d.deal.pendingAddFunds ?? [])
          : (d.deal.pendingReduceFunds ?? [])
      const pending = pendingList.find((p) => p.id === fundsId)
      const request =
        d.deal.comboFundsRequest?.id === fundsId
          ? d.deal.comboFundsRequest
          : undefined
      const positionBase =
        (sent?.id === fundsId ? sent.positionBase : undefined) ??
        pending?.positionBase ??
        request?.positionBase ??
        comboPositionBase({
          isLong: this.isLong,
          initialBalances: d.deal.initialBalances,
          currentBalances: d.deal.currentBalances,
        })
      const k = comboFillScale(direction, executed, positionBase)
      this.handleLog(
        `${direction === 'add' ? 'Add' : 'Reduce'} funds FILLED ${order.clientOrderId}: ${executed} at ${price}, deal ${dealId} scaled by ${k}`,
      )
      d.deal.updateTime = order.updateTime
      d.deal.lastPrice = price
      if (direction === 'add') {
        d.deal.pendingAddFunds = pendingList.filter((p) => p.id !== fundsId)
        d.deal.funds = [
          ...(d.deal.funds ?? []),
          { price, qty: executed, id: fundsId },
        ]
      } else {
        d.deal.pendingReduceFunds = pendingList.filter((p) => p.id !== fundsId)
        // Realized at the deal's average, as a DCA reduce is. Fees are in
        // `fullFee`, recomputed from the fills below.
        const profitBase = await this.profitBase(d.deal)
        // A partial liquidation booked after later entries is realised at
        // the average held when it happened (spec `279`).
        const avg =
          this.liquidationRealiseAvg?.get(order.clientOrderId) ||
          d.deal.avgPrice
        if (avg > 0 && executed > 0) {
          const total = !profitBase
            ? this.isLong
              ? executed * (price - avg)
              : executed * (avg - price)
            : this.isLong
              ? executed * (price / avg - 1)
              : executed * (avg / price - 1)
          const rate = await this.getUsdRate(order.symbol)
          d.deal.profit = {
            ...d.deal.profit,
            total: d.deal.profit.total + total,
            totalUsd:
              d.deal.profit.totalUsd + total * (profitBase ? price : 1) * rate,
          }
        }
        const booked = bookReduceFundsFill(d.deal, { price, qty: executed })
        d.deal.reduceFunds = booked.reduceFunds
        d.deal.size = booked.size
        // A part of this order reported before it was booked is not a partial
        // take profit: the close would count it again on top of `reduceFunds`.
        d.deal.tpHistory = (d.deal.tpHistory ?? []).filter(
          (h) => h.id !== order.clientOrderId,
        )
      }
      d.deal.fundsScale = [
        ...(d.deal.fundsScale ?? []),
        { id: fundsId, k, time: order.updateTime },
      ]
      const avgs = await this.avgPrice(dealId, dealId)
      if (!isNaN(avgs.real)) {
        d.deal.avgPrice = avgs.real
        d.deal.settings.avgPrice = avgs.real
      }
      if (!isNaN(avgs.display)) {
        d.deal.displayAvg = avgs.display
      }
      d.deal.fullFee = await this.getCommDeal(d.deal)
      // Every level, through the per-level offsets the ladder builder adds, so
      // the change survives a reload. An unfilled level's resting limit and
      // the minigrid it opens later scale (`sizes.fundsDca`); a filled level
      // is re-placed scaled once its minigrid closes (`sizes.fundsDcaHeld`,
      // which the deal's balances and usage leave out: the funds order above
      // already moved that share).
      const unfilled = new Set(this.comboUnfilledLevels(d))
      const sizes = d.deal.sizes ?? {
        base: 0,
        dca: [],
        origBase: 0,
        origDca: [],
      }
      d.deal.sizes = {
        ...sizes,
        ...splitScaledOffsets(
          sizes,
          d.initialOrders
            .filter((o) => o.type === TypeOrderEnum.dealRegular)
            .map((o) => ({
              number: o.number ?? (o.dcaLevel ?? 1) - 1,
              qty: o.qty,
              filled: !unfilled.has(o),
            })),
          k,
        ),
      }
      // Durable until the rebuilt book is in the restart snapshots: a restart
      // before that loads this deal, its orders and its minigrids from the
      // database and finishes the rebuild (§2.3.7). Written with the booking,
      // and before the minigrids are scaled — a minigrid the stop leaves
      // unscaled is scaled on load from `fundsScale`.
      d.deal.comboFundsRebuild = fundsId
      // Awaited: `saveDeal` runs under its own lock and REPLACES the stored
      // deal with a copy. Rebuilding on the copy read before that write lands
      // leaves the stored deal holding the old ladder, which is what the
      // rebuild then places — the levels at their previous size, under the
      // ids of the orders it has just cancelled.
      await this.saveDeal(d, {
        comboFundsRebuild: fundsId,
        tpHistory: d.deal.tpHistory,
        updateTime: d.deal.updateTime,
        lastPrice: d.deal.lastPrice,
        funds: d.deal.funds,
        pendingAddFunds: d.deal.pendingAddFunds,
        reduceFunds: d.deal.reduceFunds,
        pendingReduceFunds: d.deal.pendingReduceFunds,
        size: d.deal.size,
        profit: d.deal.profit,
        fundsScale: d.deal.fundsScale,
        avgPrice: d.deal.avgPrice,
        displayAvg: d.deal.displayAvg,
        'settings.avgPrice': d.deal.settings.avgPrice,
        fullFee: d.deal.fullFee,
        sizes: d.deal.sizes,
      })
      await this.scaleComboMinigrids(
        dealId,
        k,
        fundsId,
        undefined,
        positionBase * k,
      )
      // The deal and minigrid snapshots a restart loads from are written on a
      // 10–50 s delay. Write them now: a restart in that window would load the
      // deal booked and its minigrids unscaled (or the other way round).
      await this.flushComboFundsSnapshot()
      const live = this.getDeal(dealId) ?? d
      // Ladder regenerated with the new offsets, balances re-read from the
      // fills, usage and the take profit recomputed, minigrids re-placed from
      // their scaled budgets.
      await this.rebuildDealOrders(live, dealId, { keepLevels: true })
      await this.completeComboFundsRebuild(this.getDeal(dealId) ?? live)
      this.updateBotDealStats(dealId)
      if (direction === 'reduce') {
        this.sendDealClosedAlert(live.deal, order, true)
      }
    }

    /**
     * Scale every live minigrid of the deal by `k`: its budget and its opening
     * balances persist, its ladder is regenerated from them. The regenerated
     * exit lines are refitted to the lot step so they sum to no more than the
     * base each minigrid holds after the scale, and with `positionAfter` all
     * of them to no more than the deal's position.
     */
    private async scaleComboMinigrids(
      dealId: string,
      k: number,
      fundsIds: string | string[],
      only?: FullMinigrid[],
      positionAfter?: number,
    ) {
      const ids = [fundsIds].flat()
      const scaled: FullMinigrid[] = []
      for (const m of only ?? this.comboLiveMinigrids(dealId)) {
        const heldBefore = this.comboExitLines(m).reduce((a, g) => a + g.qty, 0)
        m.schema.appliedFundsScale = [
          ...(m.schema.appliedFundsScale ?? []),
          ...ids,
        ]
        m.schema.settings = {
          ...m.schema.settings,
          budget: m.schema.settings.budget * k,
        }
        m.schema.initialBalances = {
          base: m.schema.initialBalances.base * k,
          quote: m.schema.initialBalances.quote * k,
        }
        const [prepared] = await this.prepareMinigrids([m.schema])
        if (prepared) {
          m.initialGrids = prepared.initialGrids
          m.currentOrders = prepared.currentOrders
        }
        const step = await this.comboExitLotStep(m.schema.symbol.symbol)
        if (step && heldBefore > 0) {
          const exits = this.comboExitLines(m)
          const fitted = fitExitLines(
            exits.map((g) => g.qty),
            heldBefore * k,
            step,
          )
          exits.forEach((g, i) => (g.qty = fitted[i]))
        }
        scaled.push(m)
      }
      if (positionAfter !== undefined && scaled.length) {
        await this.capComboExitLines(
          dealId,
          this.comboLiveMinigrids(dealId),
          positionAfter,
        )
      }
      for (const m of scaled) {
        m.currentOrders = m.currentOrders.filter((g) => g.qty > 0)
        const currentBalances = this.calculateMinigridBalances(m.currentOrders)
        m.schema.currentBalances = currentBalances
        m.schema.assets = { used: currentBalances, required: currentBalances }
        m.schema.grids = {
          buy: m.currentOrders.filter((g) => g.side === OrderSideEnum.buy)
            .length,
          sell: m.currentOrders.filter((g) => g.side === OrderSideEnum.sell)
            .length,
        }
        this.setMinigrid(m)
        await this.saveMinigrid(m, {
          settings: m.schema.settings,
          initialBalances: m.schema.initialBalances,
          currentBalances: m.schema.currentBalances,
          assets: m.schema.assets,
          grids: m.schema.grids,
          appliedFundsScale: m.schema.appliedFundsScale,
        })
      }
    }

    /**
     * Main-app spec 048: hold the exit lines a minigrid regenerated after
     * `order` filled — one of its grid orders, or the level that opens it — to
     * what the minigrid holds after the fill (`prev` is its ladder before) and,
     * with `position`, the deal's exits to the deal's position. `grids` is
     * changed in place.
     */
    private async capMinigridExitsAfterFill(input: {
      dealId: string
      minigridId?: string
      symbol: string
      grids: Grid[]
      prev: Grid[]
      order: Order
      position?: number
    }) {
      const { grids, order } = input
      if (!this.comboExitsHeldInBase()) {
        return
      }
      // §3.2: a fill still queued behind this one has already left the venue
      // and the deal's ledger, but its line is still on the ladder the
      // rebuild started from. Trimming against either would cut lines whose
      // base is already gone, and the diff would cancel them (too late) and
      // place the trimmed copies: base sold twice. Its own processing
      // rebuilds the ladder; the cap runs once nothing is queued.
      const queued = this.queuedComboGridFills(input.dealId, order)
      if (queued.length) {
        this.handleDebug(
          `Minigrid ${input.minigridId ?? 'new'} after ${order.clientOrderId}: exit cap deferred, ${queued.length} grid fill(s) of the deal still queued (${queued.join(', ')})`,
        )
        return
      }
      const step = await this.comboExitLotStep(input.symbol)
      const filled = +order.executedQty
      const exit = this.isLong ? OrderSideEnum.sell : OrderSideEnum.buy
      const next = grids.filter((g) => g.side === exit)
      if (!step || !(filled > 0) || !next.length) {
        return
      }
      const ed = await this.getExchangeInfo(input.symbol)
      const minQty = +(ed?.baseAsset.minAmount ?? 0) || 0
      const minNotional = +(ed?.quoteAsset.minAmount ?? 0) || 0
      const others = this.comboLiveMinigrids(input.dealId)
        .filter((m) => `${m.schema._id}` !== `${input.minigridId}`)
        .flatMap((m) => this.comboExitLines(m))
        .reduce((a, g) => a + g.qty, 0)
      const before = next.reduce((a, g) => a + g.qty, 0)
      const capped = capRefillExitLines({
        prev: input.prev,
        next,
        exit,
        floors: next.map((g) =>
          Math.max(minQty, g.price > 0 ? minNotional / g.price : 0),
        ),
        filled: {
          side:
            order.side === OrderSideEnum.buy
              ? OrderSideEnum.buy
              : OrderSideEnum.sell,
          price: +(order.origPrice || order.price),
          qty: filled,
        },
        others,
        position: input.position,
        step,
      })
      next.forEach((g, i) => (g.qty = capped.qty[i]))
      const after = capped.qty.reduce((a, q) => a + q, 0)
      if (after < before || capped.excess > 0) {
        this.handleLog(
          `Minigrid ${input.minigridId ?? 'new'} after ${order.clientOrderId}: exit lines ${before} over ${capped.cap}, trimmed to ${after}${capped.excess > 0 ? `, ${capped.excess} left over (lines at the venue minimum)` : ''}`,
        )
      }
    }

    /**
     * The deal's position once `order` is booked: the balances are read back
     * from the fills, and the fill is added if the order map does not hold it
     * as filled yet.
     */
    private async comboPositionAfterFill(dealId: string, order: Order) {
      await this.calculateDealBalances(dealId)
      const d = this.getDeal(dealId)
      if (!d?.deal.initialBalances || !d.deal.currentBalances) {
        return undefined
      }
      const position = comboPositionBase({
        isLong: this.isLong,
        initialBalances: d.deal.initialBalances,
        currentBalances: d.deal.currentBalances,
      })
      const booked = this.getOrderFromMap(order.clientOrderId)
      const entry = (order.side === OrderSideEnum.buy) === this.isLong
      const after =
        booked && (booked.status === 'FILLED' || +booked.executedQty !== 0)
          ? position
          : position + +order.executedQty * (entry ? 1 : -1)
      // A ledger that reads no position while the minigrid still has exits to
      // rest is not trusted to cap them; the minigrid's own holding still is.
      return Number.isFinite(after) && after > 0 ? after : undefined
    }

    /**
     * Spec 048 §3.4: a grid fill processed after its deal closed. An entry (a
     * buy of a long, a sell of a short) left base the close did not trade, and
     * that is sold (bought back) at market. An exit already took its base out
     * of the position: trading its quantity again traded base the deal no
     * longer had — a long sold twice, a futures short reversed.
     */
    private async sellLateGridFill(
      dealId: string,
      order: Order,
      deal: Parameters<typeof this.sellRemainder>[4],
      updateBalances = true,
    ) {
      const qty = +order.executedQty || +order.origQty
      if ((order.side === OrderSideEnum.buy) !== this.isLong) {
        this.handleWarn(
          `Grid exit ${order.clientOrderId} filled ${qty} after deal ${dealId} closed: it took its base out of the position, nothing more to trade`,
        )
        return
      }
      this.handleDebug(`Deal ${dealId} is closed, will sell the remainder`)
      await this.sellRemainder(
        dealId,
        qty,
        +order.price,
        false,
        deal,
        updateBalances,
      )
    }

    /** Spec 048 §3.2: record a grid fill as taken up by `updateMinigrid`. */
    private takeComboGridFill(clientOrderId: string) {
      const now = Date.now()
      this.comboGridFillsTaken.set(clientOrderId, now)
      if (this.comboGridFillsTaken.size > 500) {
        for (const [id, at] of this.comboGridFillsTaken) {
          if (now - at > 10 * 60_000) {
            this.comboGridFillsTaken.delete(id)
          }
        }
      }
    }

    /**
     * Spec 048 §3.2: the deal's grid fills that are FILLED in the order map but
     * not yet taken up by `updateMinigrid` — filled on the same tick as
     * `order`, queued behind it. Fills from before a restart (never taken up
     * in this process) are older than the window and are not counted.
     */
    private queuedComboGridFills(dealId: string, order: Order) {
      const since = +order.updateTime - 60_000
      return this.getOrdersByStatusAndDealId({ status: 'FILLED', dealId })
        .filter(
          (o) =>
            o.typeOrder === TypeOrderEnum.dealGrid &&
            o.clientOrderId !== order.clientOrderId &&
            !this.comboGridFillsTaken.has(o.clientOrderId) &&
            +o.updateTime >= since,
        )
        .map((o) => o.clientOrderId)
    }

    /**
     * Are this bot's exit lines bounded by base? A long sells the base it
     * bought and a futures short buys back the position it opened; a spot
     * short buys back with the quote it took, and buying back more base than
     * it sold is its profit.
     */
    private comboExitsHeldInBase() {
      return this.isLong || this.futures
    }

    /** A minigrid's exit lines: the sells of a long, the buy-backs of a short. */
    private comboExitLines(m: FullMinigrid) {
      const exit = this.isLong ? OrderSideEnum.sell : OrderSideEnum.buy
      return m.currentOrders.filter((g) => g.side === exit)
    }

    /**
     * The lot step exit lines are fitted to, or `undefined` where they are not
     * fitted: coin-margined lines are contracts, not base.
     */
    private async comboExitLotStep(symbol: string) {
      if (this.coinm) {
        return undefined
      }
      const ed = await this.getExchangeInfo(symbol)
      const step = +(ed?.baseAsset.step ?? 0)
      if (step > 0) {
        return step
      }
      const precision = await this.baseAssetPrecision(symbol)
      return Number.isFinite(precision) ? 10 ** -precision : undefined
    }

    /** The venue's order minimum for a pair, as `venueMinimumQty` takes it. */
    private async comboVenueMinimum(symbol: string, step: number) {
      const ed = await this.getExchangeInfo(symbol)
      return {
        minQty: +(ed?.baseAsset.minAmount ?? 0) || 0,
        minNotional: +(ed?.quoteAsset.minAmount ?? 0) || 0,
        step,
      }
    }

    /** What each minigrid holds by its own fills, where no fill came since. */
    private comboKnownHoldings(minigrids: FullMinigrid[]) {
      const holdings = new Map<string, number>()
      for (const m of minigrids) {
        const known = this.comboGridHoldings?.get(`${m.schema._id}`)
        if (known && known.fills === this.comboGridFillCount(m)) {
          holdings.set(`${m.schema._id}`, known.held)
        }
      }
      return holdings
    }

    /** Store a minigrid whose lines were re-sized, with the balances they make. */
    private async saveMinigridLines(m: FullMinigrid) {
      const currentBalances = this.calculateMinigridBalances(m.currentOrders)
      m.schema.currentBalances = currentBalances
      m.schema.assets = { used: currentBalances, required: currentBalances }
      this.setMinigrid(m)
      await this.saveMinigrid(m, {
        currentBalances: m.schema.currentBalances,
        assets: m.schema.assets,
      })
    }

    /**
     * Main-app spec 633: settle the lines of a deal's minigrids with the
     * orders resting for them, before the two are compared on exact price. A
     * line takes the price of the order that is its level at another price
     * precision. Where a minigrid's holding is known, its exit lines are sized
     * so that each can rest (`settleExitLines`).
     */
    private async settleComboLines(
      dealId: string,
      minigrids: FullMinigrid[],
      resting: Order[],
    ) {
      // Never let this abort the load around it.
      try {
        const symbol = this.getDeal(dealId)?.deal.symbol.symbol
        const step = symbol ? await this.comboExitLotStep(symbol) : undefined
        if (!symbol || !step) {
          return
        }
        const min = await this.comboVenueMinimum(symbol, step)
        const holdings = this.comboExitsHeldInBase()
          ? this.comboKnownHoldings(minigrids)
          : new Map<string, number>()
        for (const m of minigrids) {
          const id = `${m.schema._id}`
          const own = resting.filter((o) => `${o.minigridId}` === id)
          for (const side of [OrderSideEnum.buy, OrderSideEnum.sell]) {
            const lines = m.currentOrders.filter((g) => g.side === side)
            const prices = pricesOnTheBook(
              lines.map((g) => +g.price),
              own
                .filter((o) => (o.side === 'BUY') === (side === 'BUY'))
                .map((o) => +o.price),
            )
            lines.forEach((g, i) => (g.price = prices[i]))
          }
          const held = holdings.get(id)
          const exits = this.comboExitLines(m)
          if (held === undefined || !exits.length) {
            continue
          }
          const { qty, folded } = settleExitLines({
            lines: exits.map((g) => ({ price: +g.price, qty: g.qty })),
            resting: own
              .filter((o) => (o.side === 'BUY') !== this.isLong)
              .map((o) => ({
                price: +o.price,
                remaining: +o.origQty - (+o.executedQty || 0),
              })),
            held,
            step,
            minimum: (price) => venueMinimumQty(price, min),
            isLong: this.isLong,
          })
          exits.forEach((g, i) => (g.qty = qty[i]))
          m.currentOrders = m.currentOrders.filter(
            (g) => g.qty > 0 || !exits.includes(g),
          )
          if (folded) {
            this.handleLog(
              `Minigrid ${id} of deal ${dealId}: exit lines under the exchange minimum joined, now ${this.comboExitLines(
                m,
              )
                .map((g) => `${g.qty} @ ${g.price}`)
                .join(', ')}`,
            )
            await this.saveMinigridLines(m)
          }
        }
      } catch (e) {
        this.handleWarn(
          `Deal ${dealId}: grid lines not settled with the resting orders: ${(e as Error)?.message ?? e}`,
        )
      }
    }

    /**
     * Spec 047: the resting exits of a deal never sell (or buy back) more than
     * the deal's position. Lots come off the lines farthest from the price
     * (spec 628); a line taken to zero is dropped.
     */
    private async capComboExitLines(
      dealId: string,
      minigrids: FullMinigrid[],
      position: number,
      bound = 'position',
    ) {
      const d = this.getDeal(dealId)
      const step = d
        ? await this.comboExitLotStep(d.deal.symbol.symbol)
        : undefined
      if (!step || !minigrids.length || !(position >= 0)) {
        return
      }
      const exits = minigrids.map((m) => this.comboExitLines(m))
      const before = exits.flat().reduce((a, g) => a + g.qty, 0)
      const min = await this.comboVenueMinimum(d!.deal.symbol.symbol, step)
      const capped = capExitLines(
        exits.map((e) => e.map((g) => g.qty)),
        position,
        step,
        {
          prices: exits.map((e) => e.map((g) => +g.price)),
          isLong: this.isLong,
          floors: exits.map((e) => e.map((g) => venueMinimumQty(+g.price, min))),
        },
      )
      exits.forEach((e, i) => e.forEach((g, j) => (g.qty = capped[i][j])))
      for (const m of minigrids) {
        m.currentOrders = m.currentOrders.filter((g) => g.qty > 0)
      }
      const after = capped.flat().reduce((a, q) => a + q, 0)
      if (after < before) {
        this.handleLog(
          `Deal ${dealId}: resting exit lines ${before} over the ${bound} ${position}, trimmed to ${after}`,
        )
      }
    }

    /**
     * Spec 048 §3.6: the restart and start reconciles pair a line with a
     * resting order on price alone, so an exit resting at more than its capped
     * line is kept, and a book that was over the position stays over it.
     * When the resting exits plus `pending` (the exits about to be placed)
     * sum to more than the position, cancel the most oversized resting exits
     * and place their capped lines. A book within the position is not touched,
     * except where a minigrid's own fills say what it holds (spec 632): its
     * exits resting over that are pulled, and one resting at a cut size is
     * replaced at its line's. The cancels go first: a replacement is placed
     * only for an order confirmed cancelled, and a minigrid places no more
     * than it holds beside what still rests (spec 633). An exit of `pending`
     * that does not fit is taken out of it.
     */
    protected override async trimRestingExitsOverPosition(
      dealId: string,
      pending: Grid[],
    ) {
      // Never let the trim abort the restart or start pass around it.
      try {
        const d = this.getDeal(dealId)
        if (
          !d ||
          this.coinm ||
          this.dealBookRebuildInFlight(dealId) ||
          !(
            this.comboExitsHeldInBase() ||
            (d.deal.fundsScale ?? []).length ||
            d.deal.comboFundsRebuild
          )
        ) {
          return
        }
        const step = await this.comboExitLotStep(d.deal.symbol.symbol)
        if (!step) {
          return
        }
        const position = comboPositionBase({
          isLong: this.isLong,
          initialBalances: d.deal.initialBalances,
          currentBalances: d.deal.currentBalances,
        })
        const minigrids = this.getMinigridByDealId({ dealId }).filter(
          (m) => m.schema.status !== ComboMinigridStatusEnum.closed,
        )
        await this.capComboExitLines(dealId, minigrids, position)
        const exit = this.isLong ? OrderSideEnum.sell : OrderSideEnum.buy
        const pendingExits = pending.filter(
          (g) => g.type === TypeOrderEnum.dealGrid && g.side === exit,
        )
        const resting = this.getOrdersByStatusAndDealId({
          status: ['NEW', 'PARTIALLY_FILLED'],
          dealId,
        }).filter(
          (o) =>
            o.dealId === dealId &&
            o.typeOrder === TypeOrderEnum.dealGrid &&
            o.side === exit,
        )
        const holdings = this.comboKnownHoldings(minigrids)
        const minimum = await this.comboVenueMinimum(
          d.deal.symbol.symbol,
          step,
        )
        const plan = planRestingExitTrim({
          resting: resting.map((o) => ({
            id: o.clientOrderId,
            minigridId: o.minigridId,
            // The price the reconcile pairs on (`mapOrderToGrid`).
            price: +o.price,
            remaining: +o.origQty - (+o.executedQty || 0),
            cancellable: o.status === 'NEW',
          })),
          lines: minigrids
            .flatMap((m) => this.comboExitLines(m))
            .filter((g) => !g.hide && !pendingExits.includes(g)),
          pendingQty: pendingExits.reduce((a, g) => a + g.qty, 0),
          position,
          tolerance: step * 1e-6,
          own: {
            holdings,
            step,
            isLong: this.isLong,
            pending: pendingExits,
            minimum: (price) => venueMinimumQty(price, minimum),
          },
        })
        const byId = new Map(resting.map((o) => [o.clientOrderId, o]))
        // The rows are updated in place by the cancels.
        const executed = new Map(
          plan.cancel.map((c) => [c.id, +byId.get(c.id)!.executedQty || 0]),
        )
        const cancel = plan.cancel.map((c) =>
          this.mapOrderToGrid(byId.get(c.id)!, false),
        )
        if (cancel.length) {
          this.handleLog(
            `Deal ${dealId}: resting exits ${plan.before}, position ${position}, re-sizing ${cancel
              .map((g) => `${g.qty} @ ${g.price}`)
              .join(', ')} to ${plan.after}`,
          )
          await this.placeOrders(this.botId, d.deal.symbol.symbol, dealId, {
            new: [],
            cancel,
          })
        }
        const filled = new Set<string>()
        const cancelled = new Set<string>()
        for (const [id, qty] of executed) {
          // The venue's own report of an unfilled cancel drops the row from
          // memory; its id is then marked as spent.
          const spent = this.isSpentClientOrderId(id)
          const row = spent
            ? this.getOrderFromMap(id)
            : await this.findOwnOrder(id)
          if (row?.status === 'FILLED' || (+(row?.executedQty ?? 0) || 0) > qty) {
            filled.add(`${byId.get(id)!.minigridId}`)
          } else if (spent || row?.status === 'CANCELED') {
            cancelled.add(id)
          }
        }
        // A fill since the plan was made: its own handling re-lists the grid.
        const stillKnown = this.comboKnownHoldings(
          this.getMinigridByDealId({ dealId }),
        )
        for (const id of holdings.keys()) {
          if (!stillKnown.has(id)) {
            filled.add(id)
          }
        }
        const replace = plan.cancel
          .filter((c) => c.line && c.line.qty > 0 && cancelled.has(c.id))
          .map((c) => ({
            ...c.line!,
            // The cancelled order's id is spent; a venue refuses it again.
            newClientOrderId: this.getOrderId('CMB-GR'),
          }))
        const refused = new Set<Grid>()
        for (const id of new Set([...holdings.keys(), ...filled])) {
          const rests = this.getOrdersByStatusAndDealId({
            status: ['NEW', 'PARTIALLY_FILLED'],
            dealId,
          }).filter(
            (o) =>
              o.typeOrder === TypeOrderEnum.dealGrid &&
              o.side === exit &&
              `${o.minigridId}` === id,
          )
          const coming = [...replace, ...pendingExits]
            .filter((g) => `${g.minigridId}` === id)
            .sort((a, b) => (a.price - b.price) * (this.isLong ? 1 : -1))
          let room =
            (holdings.get(id) ?? 0) +
            // Rounding moves an order by up to half a lot.
            step * ((rests.length + coming.length) / 2 + 1e-6) -
            rests.reduce((a, o) => a + +o.origQty - (+o.executedQty || 0), 0)
          for (const g of coming) {
            if (filled.has(id) || g.qty > room) {
              refused.add(g)
              continue
            }
            room -= g.qty
          }
        }
        if (refused.size) {
          this.handleLog(
            `Deal ${dealId}: not placing ${[...refused]
              .map((g) => `${g.qty} @ ${g.price}`)
              .join(', ')}: over what the minigrid holds, or it just filled`,
          )
          const ids = new Set([...refused].map((g) => g.newClientOrderId))
          for (const g of refused) {
            const at = pending.indexOf(g)
            if (at >= 0) {
              pending.splice(at, 1)
            }
            const list = this.pendingOrdersList.get(`${g.minigridId}`)
            if (list) {
              this.pendingOrdersList.set(
                `${g.minigridId}`,
                list.filter((o) => !ids.has(o.newClientOrderId)),
              )
            }
          }
        }
        const place = replace.filter((g) => !refused.has(g))
        if (place.length) {
          await this.placeOrders(this.botId, d.deal.symbol.symbol, dealId, {
            new: place,
            cancel: [],
          })
        }
      } catch (e) {
        this.handleWarn(
          `Deal ${dealId}: resting exits not held to the position: ${(e as Error)?.message ?? e}`,
        )
      }
    }

    /**
     * Write the deal and minigrid snapshots a restart loads from, now — and
     * the order snapshot with `orders`, the same content (and the same 500
     * order cap) as the delayed `setOrdersToRedis`.
     */
    private async flushComboFundsSnapshot(orders = false) {
      if (orders) {
        if (this.orders.size > 500) {
          await this.removeFromRedis('orders')
        } else {
          await this.setToRedis('orders', [...this.orders.values()])
        }
      }
      await this.setToRedis('minigrids', this.allMinigrids)
      await this.setToRedis('deals', [...this.deals.values()])
    }

    /**
     * Spec 047 §2.3.7: the deal's book is rebuilt for its funds change. Put
     * the rebuilt state in every restart snapshot, THEN clear the durable
     * marker — a stop before the clear restarts from the database and
     * rebuilds again, which is idempotent; a stop after it restarts from
     * snapshots that already hold the new book.
     */
    private async completeComboFundsRebuild(
      d: FullDeal<ExcludeDoc<ComboDealsSchema>>,
      fundsId?: string,
    ) {
      if (
        !d.deal.comboFundsRebuild ||
        (fundsId && d.deal.comboFundsRebuild !== fundsId)
      ) {
        return
      }
      // The size and usage read back from the fills the rebuild just counted,
      // before the change is called done.
      await this.updateUsage(`${d.deal._id}`, false, true, false)
      const live = this.getDeal(`${d.deal._id}`) ?? d
      live.deal.comboFundsRebuild = null
      live.deal.comboFundsRequest = null
      await this.flushComboFundsSnapshot(true)
      await this.saveDeal(live, {
        comboFundsRebuild: null,
        comboFundsRequest: null,
      })
    }

    /**
     * Spec 047 §2.3.7: finish, after a restart, the funds changes the stop
     * interrupted — before the restart check, so it does not place the old
     * book. A pending order that executed is booked (which rebuilds); one
     * that executed nothing is dropped; a booking whose rebuild did not
     * finish is rebuilt from the stored deal and minigrids.
     */
    private async resumeComboFundsChanges() {
      for (const d of this.getOpenDeals()) {
        if (d.deal.status !== DCADealStatusEnum.open) {
          continue
        }
        const dealId = `${d.deal._id}`
        if (d.deal.comboFundsRebuild) {
          await this.probeMarkedFundsOrders(dealId, d.deal.comboFundsRebuild)
        }
        await this.settleEndedComboFunds(dealId)
        // Still marked with no order left open: a change booked whose book
        // was not rebuilt, or one stopped before or as its order was sent
        // (a reduce has already taken the book down). Rebuild the book from
        // the stored deal and minigrids. An open order is settled by the
        // venue check, whose booking rebuilds.
        const live = this.getDeal(dealId)
        const marker = live?.deal.comboFundsRebuild
        if (live && marker) {
          const orders = this.getOrdersByStatusAndDealId({ dealId })
          const now = settledPendingFundsOrders(live.deal, orders)
          if (!now.open) {
            // No live or executed order of the change and it was never
            // booked: nothing was bought or sold (the stop came before the
            // send, or the order ended empty). The book is put back and the
            // user told — the request is not sent again for them.
            const unsent =
              !(live.deal.fundsScale ?? []).some((f) => f.id === marker) &&
              !orders.some(
                (o) => o.addFundsId === marker || o.reduceFundsId === marker,
              )
            await this.resumeComboFundsRebuild(this.botId, dealId)
            if (unsent) {
              await this.reportUserRefusal(
                `Add / reduce funds on deal ${dealId} was interrupted by a restart and nothing was bought or sold. Please send it again`,
                live.deal.symbol.symbol,
              )
            }
          }
        }
      }
    }

    @IdMute(mutex, (botId: string, dealId: string) => `${botId}update${dealId}`)
    private async resumeComboFundsRebuild(_botId: string, dealId: string) {
      const d = this.getDeal(dealId)
      if (
        !d ||
        d.deal.status !== DCADealStatusEnum.open ||
        !d.deal.comboFundsRebuild
      ) {
        return
      }
      this.handleLog(
        `Deal ${dealId}: funds change ${d.deal.comboFundsRebuild} did not finish before the restart. Rebuilding the book from the stored deal`,
      )
      await this.rebuildDealOrders(d, dealId, { keepLevels: true })
      await this.completeComboFundsRebuild(this.getDeal(dealId) ?? d)
    }

    /**
     * Book (or drop) the deal's funds changes whose order has already ended
     * in the order map but was never booked. Shared by a new request and the
     * restart resume. Returns nothing; each booking rebuilds as usual.
     */
    private async settleEndedComboFunds(dealId: string) {
      const d = this.getDeal(dealId)
      if (!d || d.deal.status !== DCADealStatusEnum.open) {
        return
      }
      const settled = settledPendingFundsOrders(
        d.deal,
        this.getOrdersByStatusAndDealId({ dealId }),
      )
      for (const o of [...settled.book, ...settled.drop]) {
        this.comboFundsSettled.add((o.addFundsId || o.reduceFundsId) as string)
      }
      for (const o of settled.book) {
        this.handleLog(
          `Deal ${dealId}: funds order ${o.clientOrderId} ${o.status} ${o.executedQty} not booked yet, booking it`,
        )
        await this.bookComboFunds(o)
      }
      for (const o of settled.drop) {
        await this.dropCanceledComboFunds(o)
      }
    }

    /**
     * The order as a funds order, or `null`: one carrying its funds id, or an
     * add (`CMB-ROA`) / reduce (`D-TPR`) order that reached here without it —
     * a report built before the row had it — whose deal marks one change in
     * flight: that change is this order (only one runs per deal). Never a
     * ladder level: booked as a level it opened a minigrid and the change
     * was never scaled.
     */
    private comboFundsOrder(order: Order): Order | null {
      if (order.typeOrder === TypeOrderEnum.dealRegular && order.addFundsId) {
        return order
      }
      if (order.typeOrder === TypeOrderEnum.dealTP && order.reduceFundsId) {
        return order
      }
      const add =
        order.typeOrder === TypeOrderEnum.dealRegular &&
        order.clientOrderId.includes('CMB-ROA')
      const reduce =
        order.typeOrder === TypeOrderEnum.dealTP &&
        order.clientOrderId.includes('D-TPR')
      if (!add && !reduce) {
        return null
      }
      const d = this.getDeal(order.dealId)
      const sent = order.dealId
        ? this.comboFundsSent.get(order.dealId)
        : undefined
      const req = d?.deal.comboFundsRequest
      const id =
        (sent?.clientOrderId === order.clientOrderId ? sent.id : undefined) ??
        (req?.clientOrderId === order.clientOrderId ? req.id : undefined)
      if (!id) {
        return null
      }
      this.handleWarn(
        `Funds order ${order.clientOrderId} reported without its funds id, booked as change ${id}`,
      )
      return add
        ? { ...order, addFundsId: id }
        : { ...order, reduceFundsId: id }
    }

    protected override dealBookRebuildInFlight(dealId: string) {
      return (
        (this.comboFundsBooking.get(dealId) ?? 0) > 0 ||
        !!this.getDeal(dealId)?.deal.comboFundsRebuild
      )
    }

    /**
     * Spec 047 §2.3.7: ask the venue about the open order of a marked funds
     * change, so a fill (or a cancel) made while the worker was down is
     * settled — booked and rebuilt — before the restart check reads the book.
     * Left to the restart check, the booking ran alongside it and the check
     * re-sent the levels the booking had just cancelled, at the old size.
     */
    private async probeMarkedFundsOrders(dealId: string, marker: string) {
      const open = this.getOrdersByStatusAndDealId({
        status: ['NEW', 'PARTIALLY_FILLED'],
        dealId,
      }).filter((o) => o.addFundsId === marker || o.reduceFundsId === marker)
      for (const o of open) {
        const venue = await this.getOrderForReconcile(o, {
          fromCache: true,
          pace: true,
        })
        if (venue?.status !== StatusEnum.ok || !venue.data) {
          continue
        }
        const updated = await this.mergeCommonOrderWithOrder(venue.data, o)
        if (
          updated.status !== 'FILLED' &&
          updated.status !== 'CANCELED' &&
          updated.status !== 'EXPIRED'
        ) {
          continue
        }
        this.setOrder(updated)
        this.updateOrderOnDb(updated)
        this.emit('bot update', updated)
      }
    }

    protected override snapshotStaleDealFilter() {
      return comboFundsRestartFilter()
    }

    protected override snapshotStaleReason(
      snapshot: ExcludeDoc<Deal>,
      stored: ExcludeDoc<Deal>,
    ) {
      return comboFundsSnapshotStale(snapshot, stored)
    }

    /**
     * Main-app spec 047. After a load, scale every open minigrid by the funds
     * changes of its deal it has not applied (a snapshot written before the
     * booking reached it). A minigrid that opened after a change was sized
     * from the scaled level and is left alone.
     */
    private async reconcileMinigridFundsScale() {
      for (const m of this.allMinigrids) {
        if (
          ![
            ComboMinigridStatusEnum.active,
            ComboMinigridStatusEnum.range,
          ].includes(m.schema.status)
        ) {
          continue
        }
        const d = this.getDeal(m.schema.dealId)
        if (!d || !(d.deal.fundsScale ?? []).length) {
          continue
        }
        const missing = minigridMissingScale(d.deal.fundsScale, m.schema)
        if (!missing.ids.length) {
          continue
        }
        this.handleLog(
          `Minigrid ${m.schema._id} of deal ${m.schema.dealId} was loaded without funds changes ${missing.ids.join(', ')}. Scaling it by ${missing.k}`,
        )
        await this.scaleComboMinigrids(
          m.schema.dealId,
          missing.k,
          missing.ids,
          [m],
        )
      }
    }

    /**
     * Main-app spec 047. An add / reduce funds order that ended with nothing
     * executed: drop its pending entry. A reduce took the book down before it
     * was sent, so the book goes back as it was.
     */
    @IdMute(mutex, (order: Order) => `${order.botId}update${order.dealId}`)
    private async dropCanceledComboFunds(order: Order) {
      const dealId = order.dealId
      const fundsId = order.addFundsId || order.reduceFundsId
      if (!dealId || !fundsId) {
        return
      }
      try {
        await this.restoreAfterUnfilledComboFunds(order, dealId, fundsId)
      } finally {
        // Cleared once the book is back, not before.
        if (this.comboFundsSent.get(dealId)?.id === fundsId) {
          this.comboFundsSent.delete(dealId)
        }
      }
    }

    private async restoreAfterUnfilledComboFunds(
      order: Order,
      dealId: string,
      fundsId: string,
    ) {
      const d = this.getDeal(dealId)
      if (!d || d.deal.status !== DCADealStatusEnum.open) {
        return
      }
      this.handleLog(
        `Funds order ${order.clientOrderId} of deal ${dealId} was ${order.status} with nothing filled. The deal is not scaled`,
      )
      d.deal.pendingAddFunds = (d.deal.pendingAddFunds ?? []).filter(
        (p) => p.id !== fundsId,
      )
      d.deal.pendingReduceFunds = (d.deal.pendingReduceFunds ?? []).filter(
        (p) => p.id !== fundsId,
      )
      // Awaited so the rebuild below works on the stored deal (see the fill
      // booking).
      await this.saveDeal(d, {
        pendingAddFunds: d.deal.pendingAddFunds,
        pendingReduceFunds: d.deal.pendingReduceFunds,
      })
      if (order.reduceFundsId) {
        await this.rebuildDealOrders(this.getDeal(dealId) ?? d, dealId, {
          keepLevels: true,
        })
      }
      await this.completeComboFundsRebuild(this.getDeal(dealId) ?? d, fundsId)
    }

    /**
     * Main-app spec 047. A Combo add / reduce is one market order sized on the
     * position at the moment it was asked for, so one whose order is gone
     * after a reload is not sent again — it would be sized on a different
     * position. Its entry is dropped; nothing was scaled.
     */
    override resendPendingFunds(d: FullDeal<ExcludeDoc<Deal>>) {
      const orders = this.getOrdersByStatusAndDealId({
        dealId: `${d.deal._id}`,
      })
      const add = splitPendingFunds(
        d.deal.pendingAddFunds ?? [],
        orders,
        'addFundsId',
      )
      const reduce = splitPendingFunds(
        d.deal.pendingReduceFunds ?? [],
        orders,
        'reduceFundsId',
      )
      if (!add.resend.length && !reduce.resend.length) {
        return
      }
      this.handleLog(
        `Deal ${d.deal._id}: dropping ${add.resend.length + reduce.resend.length} add/reduce funds entries whose order is gone`,
      )
      d.deal.pendingAddFunds = add.standing
      d.deal.pendingReduceFunds = reduce.standing
      this.saveDeal(d, {
        pendingAddFunds: add.standing,
        pendingReduceFunds: reduce.standing,
      })
    }

    /**
     * Main-app spec 047. A part of a reduce funds order is not a partial take
     * profit: the order is booked into `reduceFunds` when it fills, and an
     * entry in `tpHistory` would be counted again by the deal's close.
     */
    override async processPartiallyFilledOrder(order: Order): Promise<void> {
      if (order.typeOrder === TypeOrderEnum.dealTP && order.reduceFundsId) {
        return this.handleDebug(
          `Reduce funds order ${order.clientOrderId} PARTIALLY FILLED ${order.executedQty}, booked when it fills`,
        )
      }
      return super.processPartiallyFilledOrder(order)
    }

    /** Main-app spec 047: the ladder's held funds offsets, see `heldOffsetTotals`. */
    protected override fundsHeldOffset(findDeal: FullDeal<ExcludeDoc<Deal>>) {
      return heldOffsetTotals(
        findDeal.initialOrders.filter(
          (o) => o.type === TypeOrderEnum.dealRegular,
        ),
        findDeal.deal.sizes?.fundsDcaHeld,
      )
    }

    override getInitalDealSettings(): ComboDealsSettings | undefined {
      if (this.data) {
        return this.utils.getInitalDealSettings(
          BotType.combo,
          this.data.settings,
        )
      }
    }
    override async updateAssets(
      dealId: string,
      deal?: FullDeal<CleanComboDealsSchema>,
    ) {
      const findDeal = deal ?? this.getDeal(dealId)
      if (this.data && findDeal) {
        const long = this.isLong
        let requiredBase = 0
        let requiredQuote = 0
        const settings = await this.getAggregatedSettings(findDeal.deal)
        const current = await this.createCurrentDealOrders(
          findDeal.deal.symbol.symbol,
          findDeal.deal.lastPrice,
          findDeal.initialOrders,
          findDeal.deal.settings.avgPrice || findDeal.deal.avgPrice,
          findDeal.deal.initialPrice,
          findDeal.deal._id,
          settings.useSmartOrders &&
            settings.activeOrdersCount !== settings.ordersCount,
          findDeal.deal,
          true,
          false,
        )
        let used = current
        if (
          settings.useSmartOrders &&
          settings.activeOrdersCount !== settings.ordersCount
        ) {
          used = await this.createCurrentDealOrders(
            findDeal.deal.symbol.symbol,
            findDeal.deal.lastPrice,
            findDeal.initialOrders,
            findDeal.deal.settings.avgPrice || findDeal.deal.avgPrice,
            findDeal.deal.initialPrice,
            findDeal.deal._id,
            false,
            findDeal.deal,
            true,
            false,
          )
        }
        const usedRegular = used.filter(
          (u) => u.type === TypeOrderEnum.dealRegular,
        )
        const all = current.filter((g) => g.type === TypeOrderEnum.dealRegular)
        const leverage = await this.getLeverageMultipler(findDeal.deal)
        const minigrids = this.getMinigridByDealId({ dealId })
        const minigridsQuote = minigrids.reduce(
          (acc, v) =>
            acc +
            v.currentOrders
              .filter((fo) => fo.side === OrderSideEnum.buy)
              .reduce((accO, vO) => accO + vO.qty * vO.price, 0),
          0,
        )
        const minigridsBase = minigrids.reduce(
          (acc, v) =>
            acc +
            v.currentOrders
              .filter((fo) => fo.side === OrderSideEnum.sell)
              .reduce((accO, vO) => accO + vO.qty, 0),
          0,
        )
        if (long) {
          requiredQuote = this.coinm
            ? 0
            : all.reduce((acc, v) => acc + v.qty * v.price, 0) + minigridsQuote
          if (this.coinm) {
            requiredBase = all.reduce((acc, v) => acc + v.qty, 0)
          }
          if (!this.futures) {
            requiredBase = minigridsBase
          }
        }
        if (!long) {
          requiredBase =
            this.futures && !this.coinm
              ? 0
              : all.reduce((acc, v) => acc + v.qty, 0) + minigridsBase
          if (!(this.futures && !this.coinm)) {
            requiredQuote = minigridsQuote
          } else {
            requiredQuote = all.reduce((acc, v) => acc + v.qty * v.price, 0)
          }
        }
        let usedBase =
          used
            .filter((g) => g.side === OrderSideEnum.sell)
            .reduce((acc, v) => acc + v.qty, 0) + minigridsBase
        let usedQuote =
          used
            .filter((g) => g.side === OrderSideEnum.buy)
            .reduce((acc, v) => acc + v.qty * v.price, 0) + minigridsQuote
        if (this.futures) {
          if (this.coinm) {
            usedQuote = 0
            usedBase = usedRegular.reduce((acc, v) => acc + v.qty, 0)
          } else {
            usedBase = 0
            usedQuote = usedRegular.reduce((acc, v) => acc + v.qty * v.price, 0)
          }
        }
        findDeal.deal.assets = {
          used: {
            base: usedBase / leverage,
            quote: usedQuote / leverage,
          },
          required: {
            base: requiredBase / leverage,
            quote: requiredQuote / leverage,
          },
        }
        this.handleDebug(
          `Deal ${findDeal.deal._id} assets used: base - ${findDeal.deal.assets.used.base}, quote - ${findDeal.deal.assets.used.quote}, assets required: base - ${findDeal.deal.assets.required.base}, quote - ${findDeal.deal.assets.required.quote}`,
        )
        this.saveDeal(findDeal, { assets: findDeal.deal.assets })
        this.updateBotAssets()
      }
    }

    @IdMute(mutex, (botId: string) => `${botId}processFeeOrder`)
    private async processFeeOrder(_botId: string, order: Order) {
      const { dealId, clientOrderId, typeOrder, symbol, executedQty, price } =
        order
      const getSet = dealId
        ? (this.feeProcessed.get(dealId) ?? new Set<string>())
        : new Set<string>()
      if (getSet.has(clientOrderId)) {
        return
      }
      this.feeProcessed.set(dealId ?? '', getSet.add(clientOrderId))
      if (typeOrder !== TypeOrderEnum.fee) {
        this.handleWarn(
          `Fee order combo | Order not fee type ${clientOrderId} ${typeOrder}`,
        )
        return
      }
      const fee = await this.getUserFee(symbol)
      this.handleDebug(`Fee order combo | Process fee order ${clientOrderId}`)
      const size =
        (this.kucoinSpot && this.data?.flags?.includes(BotFlags.kucoinNewFee)
          ? +executedQty * +price
          : this.isLong
            ? +executedQty
            : +executedQty * +price) *
        (1 - (fee?.maker ?? 0))
      const deal = this.getDeal(dealId)
      if (!deal) {
        this.handleWarn(
          `Fee order combo | Deal not found for ${dealId} ${clientOrderId}`,
        )
        return
      }
      deal.deal.feeBalance = (deal.deal.feeBalance ?? 0) + size
      deal.deal.feePaid = {
        base:
          (deal.deal.feePaid?.base ?? 0) +
          (this.isLong ? +order.executedQty * (fee?.taker ?? 0) : 0),
        quote:
          (deal.deal.feePaid?.quote ?? 0) +
          (!this.isLong
            ? +order.executedQty * +order.price * (fee?.taker ?? 0)
            : 0),
      }
      deal.deal.fullFee = await this.getCommDeal(deal.deal)
      const avgPrice = await this.avgPrice(deal.deal._id, dealId)
      if (!isNaN(avgPrice.real)) {
        deal.deal.avgPrice = avgPrice.real
        deal.deal.displayAvg = avgPrice.display
      }
      this.saveDeal(deal, {
        feeBalance: deal.deal.feeBalance,
        avgPrice: deal.deal.avgPrice,
        displayAvg: deal.deal.displayAvg,
        fullFee: deal.deal.fullFee,
      })
    }
    private async getFeeOrderSize(dealId: string) {
      const deal = this.getDeal(dealId)
      if (!deal) {
        this.handleErrors(
          `Cannot find deal ${dealId} in getFeeOrderSize`,
          '',
          '',
          false,
          false,
          false,
        )
        return 0
      }
      const minigrids = this.getMinigridByDealId({ dealId })
      if (!minigrids.length) {
        this.handleErrors(
          `Cannot find minigrids for ${dealId} in getFeeOrderSize`,
          '',
          '',
          false,
          false,
          false,
        )
        return 0
      }
      const fee = await this.getUserFee(deal.deal.symbol.symbol)
      if (!fee) {
        this.handleErrors(
          `Cannot find fee for ${deal.deal.symbol.symbol} in getFeeOrderSize`,
          '',
          '',
          false,
          false,
          false,
        )
        return 0
      }
      const kucoinSpot =
        this.kucoinSpot && this.data?.flags?.includes(BotFlags.kucoinNewFee)
      const result =
        Math.max(
          ...minigrids.flatMap((m) =>
            m.currentOrders
              .filter((co) =>
                kucoinSpot
                  ? true
                  : this.isLong
                    ? co.side === OrderSideEnum.buy
                    : co.side === OrderSideEnum.sell,
              )
              .map((co) => co.qty),
          ),
        ) *
        fee.maker *
        (kucoinSpot
          ? Math.max(...minigrids.map((m) => m.schema.settings.levels))
          : 2)
      return result
    }

    @IdMute(mutex, (botId: string) => `${botId}placeFeeOrderCombo`)
    private async placeFeeOrder(
      _botId: string,
      dealId: string,
      orderId: string,
    ) {
      const deal = this.getDeal(dealId)
      if (deal?.deal.action === ActionsEnum.useOppositeBalance) {
        this.handleDebug(
          `Fee order combo | Deal ${dealId} is using opposite balance, skip fee order`,
        )
        return
      }
      if (
        this.kucoinSpot &&
        this.data?.flags?.includes(BotFlags.kucoinNewFee) &&
        this.isLong
      ) {
        this.handleDebug(
          `Fee order combo | Kucoin spot long bot, skip fee order`,
        )
        if (deal && deal.deal.feeBalance) {
          this.saveDeal(deal, { feeBalance: 0 })
        }
        return
      }
      if (!deal) {
        this.handleWarn(`Fee order combo | Cannot find deal ${dealId}`)
        return
      }
      if (this.data?.feeBalance && this.data.feeBalance > 0) {
        this.handleDebug(
          `Fee order combo | Found fee balance in bot ${this.data.feeBalance}`,
        )
        deal.deal.feeBalance = this.data.feeBalance
        this.data.feeBalance = 0
        this.updateData({ feeBalance: 0 })
        this.saveDeal(deal, { feeBalance: deal.deal.feeBalance })
        return
      }
      if (!this.data?.settings.feeOrder) {
        return
      }
      const val = this.feeOrderReasons.get(dealId) ?? []
      if (val.includes(orderId)) {
        this.handleDebug(`Fee order combo | Order ${orderId} already processed`)
        return
      }
      if (val.length) {
        val.push(orderId)
      } else {
        this.feeOrderReasons.set(dealId, [orderId])
      }
      const minigrids = this.getMinigridByDealId({ dealId })
      if (!minigrids.length) {
        this.handleWarn(
          `Fee order combo | Cannot find minigrids for deal ${dealId}`,
        )
        return
      }
      const kucoinSpot =
        this.kucoinSpot && this.data?.flags?.includes(BotFlags.kucoinNewFee)
      const size =
        Math.max(
          ...minigrids.flatMap((m) =>
            m.currentOrders
              .filter((co) =>
                kucoinSpot
                  ? true
                  : this.isLong
                    ? co.side === OrderSideEnum.buy
                    : co.side === OrderSideEnum.sell,
              )
              .map((co) => co.qty),
          ),
        ) *
        (kucoinSpot
          ? Math.max(...minigrids.map((m) => m.schema.settings.levels))
          : 1)

      const order = await this._placeFeeOrder(
        this.botId,
        deal.deal.symbol.symbol,
        this.isLong ? OrderSideEnum.buy : OrderSideEnum.sell,
        size,
        dealId,
      )
      if (order && order.status === 'FILLED') {
        this.processFeeOrder(this.botId, order)
      }
    }

    @TrackInFlight('dealStartWork')
    @IdMute(mutex, (order: Order) => `${order.botId}${order.clientOrderId}`)
    override async startDeal(orderBo: Order) {
      const _id = this.startMethod('startDeal')
      const { dealId } = orderBo
      const findDeal = this.getDeal(dealId)
      if (
        findDeal &&
        dealId &&
        findDeal.deal.status === DCADealStatusEnum.start &&
        findDeal.initialOrders.length === 0
      ) {
        this.handleLog('Base order FILLED')
        const initialPrice = parseFloat(orderBo.price)
        const qty = parseFloat(orderBo.executedQty)
        await this.clearDealTimer(dealId)
        const long = this.isLong
        findDeal.initialOrders = await this.createInitialDealOrders(
          findDeal.deal.symbol.symbol,
          initialPrice,
          dealId,
          findDeal.deal,
        )
        const hiddenDCA = [...findDeal.initialOrders.filter((o) => o.hide)]
        findDeal.currentOrders = await this.createCurrentDealOrders(
          findDeal.deal.symbol.symbol,
          initialPrice,
          findDeal.initialOrders,
          initialPrice,
          initialPrice,
          dealId,
          false,
          findDeal.deal,
          false,
        )
        findDeal.previousOrders = []
        findDeal.deal.initialBalances = {
          base: long
            ? 0
            : findDeal.initialOrders
                .filter((o) => o.side === OrderSideEnum.sell)
                .reduce((acc, v) => acc + v.qty, 0) + qty,
          quote: long
            ? findDeal.initialOrders
                .filter((o) => o.side === OrderSideEnum.buy)
                .reduce((acc, v) => acc + v.qty * v.price, 0) +
              initialPrice * qty
            : 0,
        }
        findDeal.deal.currentBalances = {
          base: long ? qty : findDeal.deal.initialBalances.base - qty,
          quote: long
            ? findDeal.deal.initialBalances.quote - qty * initialPrice
            : qty * initialPrice,
        }
        const fee = await this.getUserFee(orderBo.symbol)
        findDeal.deal.initialPrice = initialPrice
        findDeal.deal.lastPrice = initialPrice
        findDeal.deal.avgPrice = initialPrice
        findDeal.deal.displayAvg = initialPrice
        findDeal.deal.settings.avgPrice = initialPrice
        findDeal.deal.status = DCADealStatusEnum.open
        findDeal.deal.updateTime = orderBo.updateTime
        findDeal.deal.levels.complete = hiddenDCA.length + 1
        findDeal.deal.lastFilledLevel = 1
        findDeal.deal.totalAssetAmount = qty
        findDeal.deal.fullFee = await this.getCommDeal(findDeal.deal)
        findDeal.deal.feePaid = {
          base:
            (findDeal.deal.feePaid?.base ?? 0) +
            (long ? +orderBo.executedQty * (fee?.taker ?? 0) : 0),
          quote:
            (findDeal.deal.feePaid?.quote ?? 0) +
            (!long
              ? +orderBo.executedQty * +orderBo.price * (fee?.taker ?? 0)
              : 0),
        }
        this.saveDeal(findDeal, {
          initialBalances: findDeal.deal.initialBalances,
          currentBalances: findDeal.deal.currentBalances,
          initialPrice: findDeal.deal.initialPrice,
          lastPrice: findDeal.deal.lastPrice,
          avgPrice: findDeal.deal.avgPrice,
          'settings.avgPrice': findDeal.deal.settings.avgPrice,
          updateTime: findDeal.deal.updateTime,
          levels: findDeal.deal.levels,
          status: findDeal.deal.status,
          lastFilledLevel: findDeal.deal.lastFilledLevel,
          totalAssetAmount: findDeal.deal.totalAssetAmount,
          displayAvg: findDeal.deal.displayAvg,
          fullFee: findDeal.deal.fullFee,
          feePaid: findDeal.deal.feePaid,
        })
        const dcaOrders = findDeal.currentOrders
        let gridOrders = await this.createMinigrid(
          findDeal.deal,
          orderBo,
          false,
        )
        if (!gridOrders) {
          this.handleWarn(
            `Grid orders not created ${findDeal.deal._id} ${orderBo.clientOrderId}`,
          )
        }
        for (const h of hiddenDCA) {
          const ed = await this.getExchangeInfo(orderBo.symbol)
          if (ed) {
            const order = {
              ...this.mapGridToOrder(
                h,
                {
                  dealId: findDeal.deal._id,
                  type: 'LIMIT',
                  reduceOnly: !!this.futures,
                  positionSide: this.hedge
                    ? this.isLong
                      ? PositionSide.LONG
                      : PositionSide.SHORT
                    : PositionSide.BOTH,
                },
                ed,
              ),
              status: 'CANCELED' as const,
              minigridBudget: h.minigridBudget,
            }
            order.executedQty = `${+order.origQty}`
            const m = await this.createMinigrid(
              findDeal.deal,
              order,
              true,
              initialPrice,
            )
            if (!gridOrders) {
              this.handleWarn(
                `Grid orders not created ${findDeal.deal._id} ${h.newClientOrderId}`,
              )
            } else {
              gridOrders = [...gridOrders, ...(m ?? [])]
              await this.saveOrderToDb(order)
            }
          }
        }
        const orders = [...dcaOrders, ...(gridOrders ?? [])]
        this.updateUsage(dealId).then(async () => {
          await this.checkDealsAllowedMethods()
          const d = this.getDeal(dealId)
          if (d) {
            await this.checkDealSlMethods(d)
            // Spec 204 §1.5, as DCA's `startDeal`.
            await this.setCloseByTimer(d.deal)
          }
        })
        await this.placeFeeOrder(this.botId, dealId, orderBo.clientOrderId)
        this.updateAssets(dealId)
        await this.placeOrders(
          this.botId,
          orderBo.symbol,
          dealId,
          await this.findDiffCombo(
            orders.filter((o) => !o.hide),
            [],
            initialPrice,
            orderBo,
            findDeal,
          ),
        )
        await this.checkOpenedDeals()
        this.updateDealLastPrices(this.botId)
        this.sendDealOpenedAlert(findDeal.deal, orderBo)
      }
      if (
        findDeal &&
        dealId &&
        findDeal.deal.status === DCADealStatusEnum.open &&
        findDeal.deal.allowBaseProcess
      ) {
        this.updateDeal(this.botId, orderBo)
      }
      if (findDeal) {
        this.updateDealBalances(findDeal)
        this.calculateBotBalances()
      }
      if (dealId) {
        this.updateBotDealStats(dealId)
      }
      this.endMethod(_id)
    }
    override async createInitialDealOrders(
      _symbol: string,
      price: number,
      dealId: string,
      deal?: ExcludeDoc<ComboDealsSchema>,
      _price?: number,
      /** per DCA level: the configured quantity and after the minimum raises */
      floors?: MinOrderViolation[],
    ): Promise<Grid[]> {
      this.handleDebug('Generate initial deal orders')
      const ed = await this.getExchangeInfo(_symbol)
      if (this.data && ed && this.orders) {
        const settings = await this.getAggregatedSettings(deal)
        const { orderSizeType, comboActiveMinigrids, useActiveMinigrids } =
          settings
        const symbol = ed
        const orderSize = +(settings.orderSize ?? '0')
        const ordersCount = settings.ordersCount
        const precision = await this.baseAssetPrecision(_symbol)
        const step = +(settings.step ?? '1') / 100
        const stepScale = +(settings.stepScale ?? '1')
        const volumeScale = +(settings.volumeScale ?? '1')
        const latestPrice = this.math.round(price, symbol.priceAssetPrecision)
        const useDca = settings.useDca
        const ordersSide = this.isLong ? OrderSideEnum.buy : OrderSideEnum.sell
        const gridStep = latestPrice * step
        const orders: Grid[] = []
        const fee = await this.getUserFee(symbol.pair)
        const feeFactor = 1 + (fee?.maker ?? 0)
        if (useDca) {
          const breakpoints: GridBreakpoint[] = []
          const long = this.isLong
          let balanceUseQty = 0
          if (
            orderSizeType === OrderSizeTypeEnum.percFree ||
            orderSizeType === OrderSizeTypeEnum.percTotal
          ) {
            if (settings.orderSizePercQty && settings.orderSizePercQty !== 0) {
              balanceUseQty = settings.orderSizePercQty
            } else {
              balanceUseQty = await this.getBalancePercQty(
                orderSizeType,
                orderSize,
                dealId,
                symbol.pair,
              )
            }
          }
          // Unrounded running level of the ladder. Each level is
          // `step × scale^(i-1)` of the start price beyond the one before; only
          // the level itself is rounded to the tick, so the rounding does not
          // carry into every level after it.
          let ladderLevel = latestPrice
          for (let i = 1; i <= (ordersCount ?? 0); i++) {
            const stepVal = stepScale ** (i - 1)
            const volumeVal = volumeScale ** (i - 1)
            ladderLevel -= (this.isLong ? 1 : -1) * gridStep * stepVal
            let price = this.math.round(ladderLevel, symbol.priceAssetPrecision)
            if (i === 1) {
              if (price === latestPrice) {
                price = this.math.round(
                  latestPrice +
                    (this.isLong ? -1 : 1) *
                      Number(`${1}e-${symbol.priceAssetPrecision}`),
                  symbol.priceAssetPrecision,
                )
              }
            }
            if (i > 1) {
              const prevPrice = orders[orders.length - 1]?.price ?? 0
              if (
                price === prevPrice ||
                // A level rounded off the unrounded ladder can land behind the
                // previous one when this guard pushed that one a tick further.
                (orders.length > 0 &&
                  (this.isLong ? price > prevPrice : price < prevPrice))
              ) {
                price = this.math.round(
                  orders[orders.length - 1].price +
                    (this.isLong ? -1 : 1) *
                      Number(`${1}e-${symbol.priceAssetPrecision}`),
                  symbol.priceAssetPrecision,
                )
              }
            }
            if (price <= 0) {
              break
            }
            price = this.math.round(price, ed.priceAssetPrecision)
            const findBreakpoint = breakpoints
              .sort((a, b) => (long ? b.price - a.price : a.price - b.price))
              .find((b) => price === b.price)
            if (findBreakpoint) {
              price = this.math.round(
                findBreakpoint.displacedPrice,
                symbol.priceAssetPrecision,
              )
            }
            // Main-app spec 047: the level's share of the deal's add / reduce
            // funds, in base. Every sizing below adds it, percent included.
            const fundsOffset =
              (deal?.sizes?.fundsDca?.[i - 1] ?? 0) +
              (deal?.sizes?.fundsDcaHeld?.[i - 1] ?? 0)
            let qty = this.math.round(
              ((orderSize * (this.coinm ? ed.quoteAsset.minAmount : 1)) /
                price) *
                volumeVal +
                (deal?.sizes?.dca?.[i - 1] ?? 0) +
                fundsOffset,
              precision,
            )
            if (orderSizeType === OrderSizeTypeEnum.base) {
              qty = this.math.round(
                orderSize * volumeVal +
                  (deal?.sizes?.dca?.[i - 1] ?? 0) +
                  fundsOffset,
                precision,
              )
            }
            if (orderSizeType === OrderSizeTypeEnum.usd) {
              qty = this.math.round(
                (orderSize * volumeVal) /
                  ((await this.getUsdRate(symbol.pair, 'quote')) *
                    latestPrice) +
                  (deal?.sizes?.dca?.[i - 1] ?? 0) +
                  fundsOffset,
                precision,
              )
            }
            if (
              orderSizeType === OrderSizeTypeEnum.percFree ||
              orderSizeType === OrderSizeTypeEnum.percTotal
            ) {
              qty = this.futures
                ? this.coinm
                  ? this.math.round(
                      balanceUseQty * volumeVal + fundsOffset,
                      precision,
                    )
                  : this.math.round(
                      (balanceUseQty / price) * volumeVal + fundsOffset,
                      precision,
                    )
                : long
                  ? this.math.round(
                      (balanceUseQty / price) * volumeVal + fundsOffset,
                      precision,
                    )
                  : this.math.round(
                      balanceUseQty * volumeVal + fundsOffset,
                      precision,
                    )
            }
            const floor: MinOrderViolation = {
              level: i,
              configuredQty: qty,
              raisedQty: qty,
              price,
            }
            if (qty < symbol.baseAsset.minAmount) {
              qty = symbol.baseAsset.minAmount
            }
            if (qty * price < symbol.quoteAsset.minAmount && !this.coinm) {
              qty = this.math.round(
                symbol.quoteAsset.minAmount / price,
                precision,
                false,
                true,
              )
            }
            floor.raisedQty = qty
            floors?.push(floor)
            if (settings.coinm && !this.isBitget) {
              const cont = (price * qty) / symbol.quoteAsset.minAmount
              if (cont < 1) {
                qty = this.math.round(
                  symbol.quoteAsset.minAmount / price,
                  precision,
                  false,
                  true,
                )
              } else if (cont % 1 > Number.EPSILON) {
                qty = this.math.round(
                  (this.math.round(cont, 0) * symbol.quoteAsset.minAmount) /
                    price,
                  precision,
                  false,
                  true,
                )
              }
            }
            try {
              const mod = +new Big(qty).mod(symbol.baseAsset.step).toFixed(20)
              if (mod !== 0) {
                qty = this.math.round(
                  qty - mod + symbol.baseAsset.step,
                  precision,
                  false,
                  true,
                )
              }
            } catch (e) {
              this.handleErrors(
                `Big number error ${(e as Error).message || e}`,
                'createInitialDealOrders',
                '',
                false,
                false,
                false,
              )
            }
            const pair = symbol.pair
            const topPrice = this.isLong ? price + gridStep * stepVal : price
            const lowPrice = this.isLong ? price : price - gridStep * stepVal
            const levels = Math.floor(+(settings.gridLevel ?? '1'))
            const sellDisplacement = (fee?.maker ?? 0) * 2
            const initialGrids =
              (await this.generateBasicGrids({
                pair,
                topPrice,
                lowPrice,
                sellDisplacement,
                gridType: 'arithmetic',
                levels,
              })) ?? []
            let minigridBudget =
              (this.coinm ? qty : qty * price) *
              (settings.futures ? 1 : !long ? 2 - feeFactor : 1)
            const isActiveMinigrid =
              !!(
                useActiveMinigrids &&
                typeof comboActiveMinigrids !== 'undefined' &&
                i <= +comboActiveMinigrids
              ) && !(deal?.ignoreLevels ?? []).includes(i + 1)
            const buildGrids = async () =>
              (await this.generateGridsOnPrice(
                {
                  pair,
                  initialGrids,
                  lowPrice,
                  topPrice,
                  levels,
                  updatedBudget: true,
                  _budget: minigridBudget,
                  _lastPrice: isActiveMinigrid
                    ? this.isLong
                      ? topPrice
                      : lowPrice
                    : price,
                  _initialPriceStart: isActiveMinigrid
                    ? this.isLong
                      ? topPrice
                      : lowPrice
                    : price,
                  _side:
                    ordersSide === 'BUY'
                      ? OrderSideEnum.buy
                      : OrderSideEnum.sell,
                  all: true,
                  profitCurrency: settings.futures
                    ? 'quote'
                    : (settings.profitCurrency ?? 'quote'),
                  orderFixedIn: settings.futures
                    ? settings.coinm
                      ? ('quote' as const)
                      : ('base' as const)
                    : settings.profitCurrency === 'quote'
                      ? ('base' as const)
                      : ('quote' as const),
                },
                !this.isLong,
                this.data?.settings.newBalance,
                this.feeOrder,
                deal?.tags?.includes('newSell'),
              )) ?? []
            let grids = await buildGrids()
            // On futures the order takes the size of its grid, and the venue
            // minimum was met at the grid's prices. The order itself rests
            // further out, where the same size can be worth less than the
            // minimum: pay for the lots that clear it there too.
            if (this.futures && !this.coinm) {
              const needed = venueMinimumQty(price, {
                minQty: symbol.baseAsset.minAmount,
                minNotional: symbol.quoteAsset.minAmount,
                step: +symbol.baseAsset.step,
              })
              const held = () => grids.reduce((acc, g) => acc + g.qty, 0)
              // The budget rounds down to whole lots, so it can take one more.
              for (let lots = 0; lots < 3 && grids.length; lots++) {
                if (held() >= needed * (1 - 1e-9)) {
                  break
                }
                const gridPrice =
                  grids.reduce((acc, g) => acc + g.price, 0) / grids.length
                minigridBudget =
                  (needed + lots * +symbol.baseAsset.step) * gridPrice
                grids = await buildGrids()
              }
            }
            const useBase =
              (!deal && this.data.settings.newBalance) || deal?.newBalance
                ? long
                : deal?.settings.updatedComboAdjustments
                  ? long && settings.profitCurrency === 'base'
                  : long && settings.profitCurrency === 'quote'
            // Bitget trades $1 contracts: its orders take the grid's coins, as
            // the base order does.
            if (this.coinm && !this.isBitget) {
              const qtyByGrids = this.math.round(
                (grids.reduce(
                  (acc, v) =>
                    acc +
                    Math.max(
                      this.math.round(
                        (v.qty * v.price) / symbol.quoteAsset.minAmount,
                        0,
                      ),
                      0,
                    ),
                  0,
                ) *
                  symbol.quoteAsset.minAmount) /
                  price,
                precision,
                false,
                true,
              )
              qty = qtyByGrids
            } else {
              const qtyByGrids =
                useBase || settings.futures
                  ? this.math.round(
                      grids.reduce((acc, v) => acc + v.qty, 0) *
                        (settings.futures ? 1 : 1 / (2 - feeFactor)),
                      precision,
                      false,
                      (deal?.flags ?? []).includes(
                        DCADealFlags.futuresPrecision,
                      )
                        ? !settings.futures
                        : true,
                    )
                  : this.math.round(
                      grids.reduce((acc, v) => acc + v.qty * v.price, 0),
                      ed.priceAssetPrecision,
                      false,
                      true,
                    )
              if (
                (useBase && qtyByGrids > qty) ||
                (!useBase && qtyByGrids > qty * price * (2 - feeFactor)) ||
                settings.futures
              ) {
                qty =
                  useBase || settings.futures
                    ? deal?.settings.updatedComboAdjustments
                      ? this.math.round(
                          qtyByGrids * (settings.futures ? 1 : feeFactor),
                          precision,
                          false,
                          (deal?.flags ?? []).includes(
                            DCADealFlags.futuresPrecision,
                          )
                            ? !settings.futures
                            : true,
                        )
                      : qtyByGrids
                    : this.math.round(
                        (qtyByGrids / price) *
                          (settings.futures ? 1 : feeFactor),
                        precision,
                        false,
                        true,
                      )
              }
            }
            orders.push({
              qty,
              price,
              side: ordersSide,
              newClientOrderId: this.getOrderId(`CMB-RO`),
              number: i,
              type: TypeOrderEnum.dealRegular,
              dealId,
              dcaLevel: i + 1,
              minigridBudget,
              hide: isActiveMinigrid,
            })
          }
        }
        const result = [...orders]

        return result
      }
      return []
    }
    override async createCurrentDealOrders(
      symbol: string,
      _price: number,
      initialOrders: Grid[],
      _avgPrice: number,
      _boPrice: number,
      dealId: string,
      all = false,
      deal?: CleanComboDealsSchema,
      _noCheck = true,
      _filterSl = true,
      addBase = false,
    ): Promise<Grid[]> {
      if (this.data && this.orders) {
        if (initialOrders.length > 0) {
          const settings = await this.getAggregatedSettings(deal)
          const activeOrders = settings.activeOrdersCount
          const useSmartOrders = settings.useSmartOrders
          const base = this.findBaseOrderByDeal(dealId)
          const orders = [
            ...initialOrders.filter(
              (o) => o.type === TypeOrderEnum.dealRegular,
            ),
          ]
          if (addBase) {
            orders.push({
              number: 0,
              price: this.math.round(
                +(base?.price ?? '0'),
                (await this.getExchangeInfo(symbol))?.priceAssetPrecision ?? 8,
              ),
              side:
                base?.side === 'BUY' ? OrderSideEnum.buy : OrderSideEnum.sell,
              newClientOrderId: this.getOrderId(`CMB-BO`),
              qty: this.math.round(
                +(base?.executedQty ?? '0'),
                await this.baseAssetPrecision(deal?.symbol.symbol ?? ''),
              ),
              type: TypeOrderEnum.dealStart,
              dealId,
              dcaLevel: 1,
              minigridId: base?.minigridId,
            })
          }
          let currentOrders: Grid[] = []
          const long = this.isLong
          if (long) {
            currentOrders = orders
              .filter(
                (o) =>
                  !o.hide && (o.dcaLevel ?? 0) > (deal?.lastFilledLevel ?? 0),
              )
              .sort((a, b) => b.price - a.price)
          }
          if (!long) {
            currentOrders = orders
              .filter(
                (o) =>
                  !o.hide && (o.dcaLevel ?? 0) > (deal?.lastFilledLevel ?? 0),
              )
              .sort((a, b) => a.price - b.price)
          }

          if (!all && useSmartOrders) {
            currentOrders = currentOrders.slice(
              0,
              (activeOrders ?? 0) > 0 ? activeOrders : 1,
            )
          }
          return [...currentOrders].map((o) => ({
            ...o,
            newClientOrderId: this.getOrderId(`CMB-RO`),
          }))
        }
      }
      return []
    }
    /**
     * Main-app spec 044: base a short combo deal's DCA levels sell, with the
     * same per-level step padding {@link checkBalance} requires.
     */
    override async fundedDcaQty(ladder: Grid[], symbol: string) {
      const ex = await this.getExchangeInfo(symbol)
      const pad = this.futures
        ? 0
        : (ex?.baseAsset.step ?? 0) * +(this.data?.settings.gridLevel ?? '1')
      return ladder
        .filter((g) => g.type === TypeOrderEnum.dealRegular)
        .reduce((acc, g) => acc + g.qty + pad, 0)
    }
    /**
     * Main-app spec 044 §8 (D8): the fee order {@link placeFeeOrder} places
     * when the deal opens trades out of the same free balance the funding
     * plan sizes — base (short: it sells) or quote (long: it buys). Planned
     * with the deal as base, an upper bound of its size (the largest level
     * bounds the largest minigrid order); 0 when no fee order will be placed.
     */
    override async dealOpenExtraNeed(
      symbol: string,
      ladder: Grid[],
      baseOrderQty: number,
      deal?: ExcludeDoc<ComboDealsSchema>,
    ): Promise<number> {
      const kucoinNewFee =
        this.kucoinSpot && !!this.data?.flags?.includes(BotFlags.kucoinNewFee)
      if (
        this.futures ||
        !this.data?.settings.feeOrder ||
        (this.data.feeBalance ?? 0) > 0 ||
        deal?.action === ActionsEnum.useOppositeBalance ||
        (kucoinNewFee && this.isLong)
      ) {
        return 0
      }
      const ed = await this.getExchangeInfo(symbol)
      const fee = await this.getUserFee(symbol)
      const price = await this.getLatestPrice(symbol)
      return comboFeeOrderQty({
        feeOrder: true,
        makerFee: fee?.maker ?? 0,
        maxLevelQty: Math.max(
          baseOrderQty,
          ...ladder
            .filter((g) => g.type === TypeOrderEnum.dealRegular)
            .map((g) => g.qty),
        ),
        price,
        minNotional: ed?.quoteAsset.minAmount,
        minBase: ed?.baseAsset.minAmount,
        basePrecision: await this.baseAssetPrecision(symbol),
        levelsMultiplier: kucoinNewFee
          ? Math.floor(+(this.data.settings.gridLevel ?? '1'))
          : 1,
      })
    }
    override async checkBalance(
      symbol: string,
      sizeMultiplier = 1,
      /** the base order only, or the whole deal (combo: a whole-deal bound) */
      _sizeScope: 'base' | 'whole' = 'whole',
      /** `stored`: decide from stored balances only — see checkBalanceGate */
      source: 'live' | 'stored' = 'live',
    ): Promise<{
      status: boolean
      required: number
      available: number
      price: number
      /**
       * The balance could not be READ. This is not a statement about what
       * the account holds — callers must not price a shortfall off it.
       */
      unknown?: boolean
      /** See `dcaHelper.checkBalance`. */
      note?: string
      /** See `dcaHelper.checkBalance`. */
      asset?: string
    }> {
      const result = {
        status: true,
        required: 0,
        available: 0,
        price: 0,
      }
      if (
        this.data?.action &&
        this.data.action !== ActionsEnum.noAction &&
        this.data.action !== ActionsEnum.useBalance
      ) {
        this.handleDebug(`Balance check skipped. Action is ${this.data.action}`)
        return result
      }
      const settings = await this.getAggregatedSettings()
      if (settings.skipBalanceCheck) {
        this.handleDebug(`Balance check skipped`)
        return result
      }
      const ed = await this.getExchangeInfo(symbol)
      if (!ed) {
        return result
      }
      const ex = await this.getExchangeInfo(symbol)
      const account =
        source === 'stored'
          ? await this.checkAssets(true, false, true)
          : await this.checkAssets(true, true)
      // Spec 520: only the wallet this pair trades from. `null` when that
      // wallet is the one the venue did not answer for.
      const balance = account && balancesForSymbol(account, symbol)
      if (!balance) {
        // Same defect and same reasoning as the DCA path; see
        // `dcaHelper.checkBalance` and spec 054.
        this.handleDebug('Cannot read balances, bypass check balance')
        return {
          status: false,
          required: 0,
          available: 0,
          price: 0,
          unknown: true,
        }
      }
      const leverage = await this.getLeverageMultipler()
      const latestPrice = await this.getLatestPrice(symbol)
      if (latestPrice === 0) {
        this.handleDebug('Latest price is 0, bypass check balance')
        return result
      }
      const base = await this.getBaseOrder(
        symbol,
        undefined,
        undefined,
        latestPrice,
      )
      if (!base) {
        this.handleDebug('Cannot get base order, bypass check balance')
        return result
      }
      const initialGrids = await this.createInitialDealOrders(
        symbol,
        latestPrice,
        '',
      )
      const currentGrids = await this.createCurrentDealOrders(
        symbol,
        latestPrice,
        initialGrids,
        latestPrice,
        latestPrice,
        '',
        false,
        undefined,
        true,
      )
      const usedGrids = currentGrids.filter(
        (g) =>
          g.side === (this.isLong ? OrderSideEnum.buy : OrderSideEnum.sell),
      )
      let additionalValue = 0
      if (this.useCompountReduce) {
        const settings = await this.getAggregatedSettings()
        const profit =
          (this.data?.profit.total ?? 0) /
          (settings.profitCurrency === 'base' ? 1 : +base.price)
        if (profit < 0 && settings.useRiskReduction) {
          additionalValue =
            profit * (+(settings.riskReductionValue ?? '50') / 100)
        }
        if (profit > 0 && settings.useReinvest) {
          additionalValue = profit * (+(settings.reinvestValue ?? '50') / 100)
        }
      }
      const requiredAmount = this.futures
        ? this.coinm
          ? currentGrids.reduce((acc, g) => acc + g.qty, 0) +
            +base.origQty +
            additionalValue
          : currentGrids.reduce((acc, g) => acc + g.qty * g.price, 0) +
            (+base.origQty + additionalValue) * +base.price
        : this.isLong
          ? usedGrids.reduce(
              (acc, g) =>
                acc +
                g.price * g.qty +
                (!ex
                  ? 0
                  : this.futures
                    ? 0
                    : ex.baseAsset.step *
                      +(this.data?.settings.gridLevel ?? '1')) *
                  g.price,
              0,
            ) +
            (+base.origQty + additionalValue) * +base.price +
            (!ex
              ? 0
              : this.futures
                ? 0
                : ex.baseAsset.step *
                  +(
                    this.data?.settings.baseGridLevels ||
                    this.data?.settings.gridLevel ||
                    '1'
                  )) *
              +base.price
          : usedGrids.reduce(
              (acc, g) =>
                acc +
                g.qty +
                (!ex
                  ? 0
                  : this.futures
                    ? 0
                    : ex.baseAsset.step *
                      +(this.data?.settings.gridLevel ?? '1')),
              0,
            ) +
            +base.origQty +
            additionalValue +
            (!ex
              ? 0
              : this.futures
                ? 0
                : ex.baseAsset.step *
                  +(
                    this.data?.settings.baseGridLevels ||
                    this.data?.settings.gridLevel ||
                    '1'
                  ))
      const multiplier =
        Number.isFinite(sizeMultiplier) && sizeMultiplier > 0
          ? sizeMultiplier
          : 1
      const scaledAmount = requiredAmount * multiplier
      // Main-app spec 044: a short spot deal the bot may fund itself. Only the
      // DCA levels sell base the account must hold: the base order is a
      // virtual entry, and its minigrid lies below the entry, so it only buys,
      // with the entry's reserved quote.
      // Before the deal exists: the beta gate, asked live — and only when a
      // funding mode would otherwise apply.
      const fundingMode =
        this.shortSpotFundingMode(settings, true) &&
        (await this.baseFundingAllowed())
          ? this.shortSpotFundingMode(settings, true)
          : null
      if (fundingMode && ex) {
        const decision = await this.planShortSpotFunding(
          symbol,
          fundingMode,
          (+base.origQty + additionalValue) * multiplier,
          (await this.fundedDcaQty(initialGrids, symbol)) * multiplier,
          latestPrice,
          balance,
        )
        if (decision?.kind === 'fund') {
          this.handleDebug(
            `Balance check: deal funded by the bot (${fundingMode}), quote needed ${decision.quoteNeeded}`,
          )
          return result
        }
        if (decision?.kind === 'refuse') {
          return {
            status: false,
            required: decision.required,
            available: decision.available,
            price: latestPrice,
            asset: ed.quoteAsset.name,
          }
        }
      }

      let available =
        (this.futures
          ? this.coinm
            ? (balance?.get(ed.baseAsset.name)?.free ?? 0)
            : (balance?.get(ed.quoteAsset.name)?.free ?? 0)
          : this.isLong
            ? (balance?.get(ed.quoteAsset.name)?.free ?? 0)
            : balance?.get(ed.baseAsset.name)?.free) ?? 0
      if (!this.futures) {
        // Spec 044 §5: quote a bot-funded short's take profit will spend.
        // §8: base a funded long hedge leg's take profit will sell.
        const reserved = this.isLong
          ? await this.reservedFundingQuote(ed.quoteAsset.name)
          : await this.reservedFundingBase(ed.baseAsset.name)
        if (reserved === null) {
          // What they hold could not be read — not "nothing": like an
          // unreadable balance, the deal is not opened this cycle.
          this.handleDebug(
            'Cannot read what bot-funded deals hold, bypass check balance',
          )
          return {
            status: false,
            required: 0,
            available: 0,
            price: 0,
            unknown: true,
          }
        }
        if (reserved > 0) {
          available = Math.max(0, available - reserved)
        }
      }
      const ownFree = available
      if (scaledAmount / leverage > available) {
        available = await this.pooledMarginOrKeep(
          ed.quoteAsset.name,
          available,
          latestPrice,
        )
      }
      if (scaledAmount / leverage > available) {
        const note = this.futures
          ? walletNote(
              balance.get(this.coinm ? ed.baseAsset.name : ed.quoteAsset.name),
              symbol,
            )
          : ''
        return {
          status: false,
          required: scaledAmount / leverage,
          available,
          price: latestPrice,
          ...(note ? { note } : {}),
        }
      }
      if (this.futures && source === 'live') {
        this.noteCollateralFunded(
          ed.quoteAsset.name,
          scaledAmount / leverage,
          ownFree,
          symbol,
        )
      }
      return result
    }

    /**
     * Spec 252. A level the Redis snapshot holds at a size its own budget
     * rules out (the old precision-update defect wrote the price into `qty`)
     * is re-sized from the deal's settings before anything places it: the
     * stored price is kept, so the level still pairs with what rests on the
     * venue. A level the settings no longer produce is dropped. The user is
     * told once — the repaired ladder is what the next snapshot stores.
     */
    protected override async repairRestoredLadder(
      d: FullDeal<CleanComboDealsSchema>,
      initialOrders: Grid[],
    ): Promise<Grid[]> {
      const settings = await this.getAggregatedSettings(d.deal)
      const factor = levelBudgetFactor(settings.gridLevel)
      const bad = initialOrders.filter((g) =>
        isOutOfLevelBudget(g, this.coinm, factor),
      )
      if (!bad.length) {
        return initialOrders
      }
      const fresh = await this.createInitialDealOrders(
        d.deal.symbol.symbol,
        d.deal.initialPrice,
        `${d.deal._id}`,
        d.deal as ExcludeDoc<ComboDealsSchema>,
      )
      const repaired = initialOrders.flatMap((g) => {
        if (!bad.includes(g)) {
          return [g]
        }
        const level = fresh.find(
          (f) =>
            f.type === TypeOrderEnum.dealRegular &&
            f.side === g.side &&
            f.dcaLevel === g.dcaLevel,
        )
        return level
          ? [{ ...g, qty: level.qty, minigridBudget: level.minigridBudget }]
          : []
      })
      const message = `Deal ${d.deal._id}: ${bad.length} DCA order(s) restored after a restart had an invalid size (${bad
        .map((g) => `${g.qty} @ ${g.price}`)
        .join(', ')}). They were recalculated from the deal settings before being placed.`
      this.handleWarn(message)
      await this.postUserNotice(message, d.deal.symbol.symbol)
      return repaired
    }

    override async afterUpdateExchangeInfo(pairs: Set<string>): Promise<void> {
      const oldPrecisions = new Map([...this.precisions.entries()])
      await super.afterUpdateExchangeInfo(pairs)
      let updateMinigrids = false
      for (const o of pairs) {
        const newData = await this.getExchangeInfo(o)
        const getOld = oldPrecisions.get(o)
        if (
          newData &&
          typeof getOld !== 'undefined' &&
          newData.priceAssetPrecision < getOld
        ) {
          const mingrids = this.allMinigrids.filter(
            (m) => m.schema.symbol.symbol === o,
          )
          updateMinigrids = !!mingrids.length
          for (const m of mingrids) {
            m.currentOrders = m.currentOrders.map((co) => {
              co.price = this.math.round(co.price, newData.priceAssetPrecision)
              return co
            })
            m.initialGrids = m.initialGrids.map((io) => {
              io.price = {
                buy: this.math.round(io.price.buy, newData.priceAssetPrecision),
                sell: this.math.round(
                  io.price.sell,
                  newData.priceAssetPrecision,
                ),
              }
              return io
            })
            this.setMinigrid(m, false)
          }
        }
        if (updateMinigrids) {
          this.saveMinigridToRedis(this.botId, false)
        }
      }
    }

    /**
     * Refuse a new deal whose base order budget cannot fund every base-grid
     * level at the venue's per-order minimum. Spec 087.<br />
     *
     * A combo base grid splits the base order's own notional across its levels,
     * and on futures {@link getBaseOrder} then re-sizes the base order to the
     * sum of those levels so the position and the ladder that unwinds it agree
     * (spec 086). When a level's budget share falls below the venue minimum,
     * `MainBot.generateGridsOnPrice` raises it to that minimum, and the inflated
     * sum lands on the POSITION — silently, and by a factor that grows with the
     * level count. There is no size the grid could take instead: below the
     * minimum it is unplaceable. So the deal must not open.<br />
     *
     * Grid bots answer this at start, for the whole bot
     * ({@link BotHelper#refuseStartBelowMinimumBudget}, spec 068). A combo bot
     * holds a pair LIST and the needed budget is per-pair
     * (`≈ levels × max(minQty × price, minNotional)`), so the refusal is per
     * pair and per deal — a pair that cannot be funded opens no deal while the
     * rest of the bot trades on. That also reaches bots already running in this
     * state, which a start-time check would not until someone restarted them.
     * <br />
     *
     * Futures only: the spot branch of {@link getBaseOrder} never copies the
     * grid sum onto the base order, so the clamps cannot reach the position
     * there. Fail-open on anything unsizeable (no price, no exchange info, no
     * sizing report) — that is the behaviour before this check existed.
     *
     * A manual request (`trigger === 'manual'`) is reported on every click,
     * outside the latch, so it neither consumes nor resets the automatic
     * retries' once-per-condition report (spec 144).
     *
     * @returns {boolean} true when the deal was refused
     */
    async refuseDealBelowMinimumBudget(
      symbol: string,
      trigger?: NewDealTrigger,
      /** the caller tries again by itself; the report says so (spec 537) */
      rechecks = false,
    ): Promise<boolean> {
      const key = standingConditionKey(baseGridBelowMinimumBudget, symbol)
      if (!this.futures) {
        return false
      }
      // No dealId: read-only. `getBaseOrder` only writes `balanceStart` when it
      // is given one, and this is the same call `checkBalance` already makes.
      const base = await this.getBaseOrder(symbol)
      const sizing = this.lastGridSizing
      const budget = base?.minigridBudget
      if (!base || !sizing || !budget) {
        return false
      }
      const verdict = gridBudgetVerdict({
        budget,
        wanted: sizing.wanted,
        minimum: sizing.minimum,
      })
      if (!verdict.refuse) {
        // The condition cleared — re-arm so a return of it is reported.
        this.standingConditionLatch.clear(key)
        return false
      }
      const settings = await this.getAggregatedSettings()
      const ed = await this.getExchangeInfo(symbol)
      // Once per (pair, condition), not once per attempt: an edit or a price
      // fall clears this, and an ASAP bot re-checks every minute until one does
      // (spec 537). See `openNewDeal`'s balance refusal and spec 008. A click
      // is always answered (spec 144).
      if (
        trigger === 'manual' ||
        this.standingConditionLatch.shouldReport(key, +new Date())
      ) {
        this.handleErrors(
          gridBudgetRefusalMessage({
            budget,
            minimumBudget: verdict.minimumBudget,
            asset:
              (this.coinm ? ed?.baseAsset.name : ed?.quoteAsset.name) ?? '',
            levels: Math.floor(
              +(settings.baseGridLevels ?? settings.gridLevel ?? '1'),
            ),
            pair: symbol,
            // Not the grid bots' "Bot will stop": this refuses one pair and
            // leaves the bot running.
            advice: `Increase the base order size or reduce the number of base grid levels. ${belowMinimumOutcome(rechecks)}`,
          }),
          'openNewDeal',
          '',
          false,
          true,
          true,
          false,
          // `symbol` so the alert names the pair the refusal happened on.
          symbol,
        )
      }
      return true
    }

    override async getBaseOrder(
      symbol: string,
      dealId?: string,
      _forceMarket?: boolean,
      _inputPrice?: number,
      count = 0,
      _fixSize = 0,
      sizes?: Sizes | null,
      _override_orderSizeType?: OrderSizeTypeEnum,
      _forceLimit = false,
      /** the quantity the configured size produced and after the minimum raises */
      floor?: MinOrderFloor,
    ) {
      const fee = await this.getUserFee(symbol)
      const ed = await this.getExchangeInfo(symbol)
      if (this.data && this.exchange && ed && fee) {
        const settings = await this.getAggregatedSettings()
        const { orderSizeType } = settings
        const baseOrderSize = +(settings.baseOrderSize ?? '0')
        const precision = await this.baseAssetPrecision(symbol)
        const priceRequest = await this.getLatestPrice(symbol)
        if (priceRequest === 0) {
          this.handleDebug('Get latest price. Latest price = 0. getBaseOrder')
          return
        }
        const slippage = count === 0 ? 0 : 0.01 * (1 + count / 10)
        let price = priceRequest * (1 - slippage * (this.isLong ? 1 : -1))
        price = this.math.round(price, ed.priceAssetPrecision)
        const feeFactor = this.futures ? 1 : 1 + fee.taker
        let qty = this.math.round(
          (baseOrderSize / price) * feeFactor + (sizes?.base ?? 0),
          precision,
          true,
        )
        if (orderSizeType === OrderSizeTypeEnum.base) {
          qty = this.math.round(
            baseOrderSize * feeFactor + (sizes?.base ?? 0),
            precision,
            true,
          )
        }
        if (orderSizeType === OrderSizeTypeEnum.usd) {
          qty = this.math.round(
            (baseOrderSize * feeFactor) /
              ((await this.getUsdRate(symbol, 'quote')) * price) +
              (sizes?.base ?? 0),
            precision,
            true,
          )
        }
        if (orderSizeType === OrderSizeTypeEnum.quote && this.coinm) {
          qty = this.math.round(
            (baseOrderSize * ed.quoteAsset.minAmount) / price +
              (sizes?.base ?? 0),
            precision,
            true,
          )
        }
        if (
          orderSizeType === OrderSizeTypeEnum.percFree ||
          orderSizeType === OrderSizeTypeEnum.percTotal
        ) {
          const balances = await withExchangeCaller('bot.dealSizing', () =>
            this.getBalancesFromExchange(),
          )
          if (balances && balances.status === StatusEnum.ok) {
            const long = this.isLong
            const asset = this.futures
              ? this.coinm
                ? ed.baseAsset.name
                : ed.quoteAsset.name
              : long
                ? ed.quoteAsset.name
                : ed.baseAsset.name
            const row = balances.data.find((b) => b.asset === asset)
            const held = row && balanceForSymbol(row, symbol)
            if (held === null) {
              return this.handleErrors(
                `Error getting balance${walletNote(row, symbol)}`,
                'placeBaseOrder',
              )
            }
            // Pooled collateral (OKX Multi-currency margin, Kraken flex,
            // Bitget multi_assets): the quote row can be 0 or missing while
            // the account margins the deal from other coins.
            const find = this.futures
              ? await this.withPooledCollateral(
                  asset,
                  ed.quoteAsset.name,
                  held,
                  priceRequest,
                )
              : held
            if (find) {
              let useQty =
                orderSizeType === OrderSizeTypeEnum.percFree
                  ? find.free
                  : find.free + find.locked
              if (dealId) {
                if (this.shouldProceed()) {
                  await this.dealsDb.updateData({ _id: `${dealId}` } as any, {
                    $set: { balanceStart: useQty },
                  })
                }

                const findDeal = this.getDeal(`${dealId}`)
                if (findDeal) {
                  findDeal.deal.balanceStart = useQty
                  this.saveDeal(findDeal, {
                    balanceStart: findDeal.deal.balanceStart,
                  })
                }
              }
              useQty = useQty * (baseOrderSize / 100)
              if (this.futures) {
                useQty *= await this.getLeverageMultipler(
                  this.getDeal(dealId)?.deal,
                )
              }
              qty = this.math.round(
                (this.futures
                  ? this.coinm
                    ? useQty
                    : useQty / priceRequest
                  : long
                    ? useQty / priceRequest
                    : useQty) * (baseOrderSize === 100 ? 1 : feeFactor),
                precision,
                true,
              )
            } else {
              return this.handleErrors(
                `Asset ${asset} not found in user balances`,
                'placeBaseOrder',
              )
            }
          } else {
            return this.handleErrors(
              `Error getting balance: ${balances?.reason}`,
              'placeBaseOrder',
            )
          }
        }
        if (floor) {
          floor.configuredQty = qty
          floor.price = price
        }
        if (qty < ed.baseAsset.minAmount) {
          qty = this.math.round(
            ed.baseAsset.minAmount * feeFactor,
            precision,
            false,
            true,
          )
        }
        if (qty * price < ed.quoteAsset.minAmount) {
          qty = this.math.round(
            (ed.quoteAsset.minAmount / price) * feeFactor,
            precision,
            false,
            true,
          )
        }
        if (this.coinm && !this.isBitget) {
          const cont = (price * qty) / ed.quoteAsset.minAmount
          if (cont < 1) {
            qty = this.math.round(
              ed.quoteAsset.minAmount / price,
              precision,
              false,
              true,
            )
          } else if (cont % 1 > Number.EPSILON) {
            qty = this.math.round(
              (this.math.round(cont, 0) * ed.quoteAsset.minAmount) / price,
              precision,
              false,
              true,
            )
          }
        }
        try {
          const mod = +new Big(qty).mod(ed.baseAsset.step).toFixed(20)
          if (mod !== 0) {
            qty = this.math.round(
              qty - mod + ed.baseAsset.step,
              precision,
              false,
              true,
            )
          }
        } catch (e) {
          this.handleErrors(
            `Big number error ${(e as Error).message || e}`,
            'getBaseOrder',
            '',
            false,
            false,
            false,
          )
        }
        const baseId = this.getOrderId(`CMB-BO`)
        qty = this.math.round(qty, precision)
        if (floor) {
          floor.raisedQty = qty
        }
        const baseOrder: Order = {
          clientOrderId: baseId,
          status: 'NEW',
          executedQty: '0',
          price: `${price}`,
          origPrice: `${price}`,
          cummulativeQuoteQty: `${price * qty}`,
          orderId: '-1',
          origQty: `${qty}`,
          side: this.isLong ? OrderSideEnum.buy : OrderSideEnum.sell,
          symbol,
          type: OrderTypeEnum.market,
          updateTime: new Date().getTime(),
          transactTime: new Date().getTime(),
          exchange: this.data.exchange,
          exchangeUUID: this.data.exchangeUUID,
          typeOrder: TypeOrderEnum.dealStart,
          botId: this.botId,
          userId: this.userId,
          dealId,
          fills: [],
          baseAsset: ed.baseAsset.name,
          quoteAsset: ed.quoteAsset.name,
          positionSide: this.hedge
            ? this.isLong
              ? PositionSide.LONG
              : PositionSide.SHORT
            : PositionSide.BOTH,
          dcaLevel: 1,
        }
        const pair = symbol

        const topPrice = this.isLong
          ? price * (1 + +(settings.baseStep ?? settings.step ?? '0') / 100)
          : price
        const lowPrice = this.isLong
          ? price
          : price * (1 - +(settings.baseStep ?? settings.step ?? '0') / 100)
        const levels = Math.floor(
          +(settings.baseGridLevels ?? settings.gridLevel ?? '1'),
        )
        const sellDisplacement = fee.maker * 2
        const initialGrids =
          (await this.generateBasicGrids({
            pair,
            topPrice,
            lowPrice,
            sellDisplacement,
            gridType: 'arithmetic',
            levels,
          })) ?? []
        baseOrder.minigridBudget =
          +(this.coinm
            ? +baseOrder.origQty
            : +baseOrder.price * +baseOrder.origQty || '0') *
          (settings.futures ? 1 : !this.isLong ? 2 - feeFactor : 1)
        const findDeal = this.getDeal(dealId)
        const grids =
          (await this.generateGridsOnPrice(
            {
              pair,
              initialGrids,
              lowPrice,
              topPrice,
              levels,
              updatedBudget: true,
              _budget: baseOrder.minigridBudget,
              _lastPrice: price,
              _initialPriceStart: price,
              _side:
                baseOrder.side === 'BUY'
                  ? OrderSideEnum.buy
                  : OrderSideEnum.sell,
              all: true,
              profitCurrency: settings.futures
                ? 'quote'
                : (settings.profitCurrency ?? 'quote'),
              orderFixedIn: settings.futures
                ? settings.coinm
                  ? ('quote' as const)
                  : ('base' as const)
                : settings.profitCurrency === 'quote'
                  ? ('base' as const)
                  : ('quote' as const),
            },
            !this.isLong,
            this.data?.settings.newBalance,
            this.feeOrder,
            findDeal?.deal.tags?.includes('newSell'),
          )) ?? []
        const useBase =
          (!findDeal && this.data.settings.newBalance) ||
          findDeal?.deal.newBalance
            ? this.isLong
            : findDeal?.deal?.settings.updatedComboAdjustments
              ? this.isLong && settings.profitCurrency === 'base'
              : this.isLong && settings.profitCurrency === 'quote'
        if (this.coinm && !this.isBitget) {
          const ed = await this.getExchangeInfo(symbol)
          const qtyByGrids = this.math.round(
            (grids.reduce(
              (acc, v) =>
                acc +
                Math.max(
                  this.math.round(
                    (v.qty * v.price) / (ed?.quoteAsset.minAmount ?? 1),
                    0,
                  ),
                  0,
                ),
              0,
            ) *
              (ed?.quoteAsset.minAmount ?? 1)) /
              price,
            precision,
          )
          baseOrder.origQty = `${qtyByGrids}`
          baseOrder.cummulativeQuoteQty = `${price * qtyByGrids}`
        } else {
          const qtyByGrids =
            useBase || settings.futures
              ? this.math.round(
                  grids.reduce((acc, v) => acc + v.qty, 0) *
                    (settings.futures ? 1 : 1 / (2 - feeFactor)),
                  precision,
                  false,
                  (findDeal?.deal.flags ?? []).includes(
                    DCADealFlags.futuresPrecision,
                  )
                    ? !settings.futures
                    : true,
                )
              : this.math.round(
                  grids.reduce((acc, v) => acc + v.qty * v.price, 0),
                  ed.priceAssetPrecision,
                  false,
                  true,
                )
          if (
            (useBase && qtyByGrids > qty) ||
            (!useBase &&
              qtyByGrids >
                +baseOrder.origQty * +baseOrder.price * (2 - feeFactor)) ||
            settings.futures
          ) {
            baseOrder.origQty = `${
              useBase || settings.futures
                ? findDeal?.deal?.settings.updatedComboAdjustments
                  ? this.math.round(
                      qtyByGrids * feeFactor,
                      precision,
                      false,
                      (findDeal?.deal.flags ?? []).includes(
                        DCADealFlags.futuresPrecision,
                      )
                        ? !settings.futures
                        : true,
                    )
                  : qtyByGrids
                : this.math.round(
                    (qtyByGrids / +baseOrder.price) * feeFactor,
                    precision,
                    false,
                    true,
                  )
            }`
            baseOrder.cummulativeQuoteQty = `${price * +baseOrder.origQty}`
          }
        }
        return baseOrder
      }
    }
    override async createDeal(
      symbol: string,
      _fixSl = 0,
      _fixTp = 0,
      _fixSize = 0,
      _dynamicAr: DynamicArPrices[] = [],
      sizes?: Sizes | null,
      _orderSizeType?: OrderSizeTypeEnum,
      signalOverrides?: SignalDealOverrides | null,
    ): Promise<string | undefined> {
      if (!this.shouldProceed()) {
        this.handleLog(this.notProceedMessage('create deal'))
        return
      }
      const _id = this.startMethod('createDeal')
      const time = new Date().getTime()
      // Spec 044 beta gate: asked once, stamped on the deal — only when base
      // funding could apply to it (a spot deal with a hedge start action or
      // a base-funding mode), so no other deal ever reads the user's roles.
      const baseFundingBeta =
        !this.data?.settings.futures &&
        (!!this.data?.action ||
          this.shortSpotFundingMode(await this.getAggregatedSettings(), true) !==
            null) &&
        (await this.baseFundingAllowed())
      let symbolData: Symbols | undefined
      try {
        const ed = await this.getExchangeInfo(symbol)
        if (!ed) {
          this.handleWarn(`Cannot create deal for ${symbol}. ED not found`)
          this.endMethod(_id)
          return
        }
        symbolData = {
          symbol: ed.pair,
          baseAsset: ed.baseAsset.name,
          quoteAsset: ed.quoteAsset.name,
        }
      } catch (e) {
        this.handleWarn(
          `Cannot create deal for ${symbol}. Catch error in reading exchange data: ${
            (e as Error)?.message ?? e
          }`,
        )
        this.endMethod(_id)
        return
      }
      if (!symbolData) {
        this.handleWarn(
          `Cannot create deal for ${symbol}. Symbol data not found. Data size ${this.data?.symbol?.size}`,
        )
        this.endMethod(_id)
        return
      }
      const dealSettings = this.getInitalDealSettings()
      if (this.data && symbolData && dealSettings) {
        const flags: DCADealFlags[] = [
          DCADealFlags.futuresPrecision,
          DCADealFlags.feeByAsset,
        ]
        if (this.data.flags?.includes(BotFlags.externalSl)) {
          flags.push(DCADealFlags.externalSl)
        }
        if (this.data.flags?.includes(BotFlags.externalTp)) {
          flags.push(DCADealFlags.externalTp)
        }
        const record = await this.dealsDb.createData({
          botId: this.botId,
          userId: this.userId,
          status: DCADealStatusEnum.start,
          initialBalances: {
            base: 0,
            quote: 0,
          },
          currentBalances: {
            base: 0,
            quote: 0,
          },
          initialPrice: 0,
          avgPrice: 0,
          displayAvg: 0,
          profit: {
            total: 0,
            totalUsd: 0,
            pureBase: 0,
            pureQuote: 0,
            gridProfit: 0,
            gridProfitUsd: 0,
          },
          feePaid: {
            base: 0,
            quote: 0,
          },
          lastPrice: 0,
          commission: 0,
          createTime: time,
          updateTime: time,
          // Funding cursor starts at deal creation so we never backfill funding
          // from before the deal existed. This mirrors `dcaHelper.createDeal`,
          // and it is load-bearing: the per-deal commit in
          // `processDealFunding` is a compare-and-swap on `funding.offset`, and
          // a document with no such field matches no CAS filter — so without
          // this seed every funding write for a combo deal was a silent no-op
          // while `closeDeal` still subtracted the in-memory funding from the
          // reported profit.
          funding: { total: 0, totalUsd: 0, offset: time, lastTime: 0 },
          levels: {
            all: this.data.settings.useDca
              ? this.data.settings.ordersCount +
                1 -
                (this.data.settings.useActiveMinigrids
                  ? +(this.data.settings.comboActiveMinigrids ?? '0')
                  : 0)
              : 1,
            complete: 0,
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
          },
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
          settings: applySignalDealOverrides(
            {
              ...dealSettings,
              updatedComboAdjustments:
                (dealSettings.orderSizeType === OrderSizeTypeEnum.percFree ||
                  dealSettings.orderSizeType === OrderSizeTypeEnum.percTotal) &&
                (dealSettings.coinm || dealSettings.profitCurrency === 'base')
                  ? true
                  : undefined,
            },
            signalOverrides,
          ),
          ...(signalOverrides ? { signalOverrides } : {}),
          parentId: null,
          childIds: [],
          parent: false,
          child: false,
          gridBreakpoints: [],
          paperContext: this.data.paperContext,
          type: this.data.settings.type,
          symbol: symbolData,
          exchange: this.data.exchange,
          exchangeUUID: this.data.exchangeUUID,
          strategy: this.data.settings.strategy,
          stats: {
            drawdownPercent: 0,
            runUpPercent: 0,
            timeInProfit: 0,
            timeInLoss: 0,
            trackTime: 0,
            timeCountStart: Date.now(),
          },
          lastFilledLevel: 0,
          totalAssetAmount: 0,
          newBalance: true,
          transactions: {
            buy: 0,
            sell: 0,
          },
          sizes: sizes || undefined,
          tags: ['newSell'],
          flags,
          parentBotId: this.data.parentBotId,
          action: this.data.settings.futures ? undefined : this.data.action,
          ...(baseFundingBeta ? { baseFundingBeta: true } : {}),
        } as any)
        if (record.status === StatusEnum.notok) {
          this.handleErrors(
            `Cannot create deal: ${record.reason}`,
            'createDeal()',
            'create deal',
          )
          this.endMethod(_id)
          return
        }
        const dealId = `${record.data._id}`
        this.handleLog(`Deal created with id ${dealId}`)
        this.setDeal({
          deal: { ...record.data, _id: dealId },
          initialOrders: [],
          currentOrders: [],
          previousOrders: [],
          closeBySl: false,
          notCheckSl: false,
          closeByTp: false,
        })
        this.resetPending(this.botId, symbol)
        // Same reason as `dcaHelper.createDeal`: without a subscription no
        // funding events reach the store for this symbol, so a deal opened on
        // a pair the bot was not already holding would accrue no funding at
        // all until the next `startFunding()` at bot start.
        if (this.futures) {
          const fundingSym = await this.toFundingSymbol(symbolData.symbol)
          if (fundingSym) {
            await this.subscribeFunding(fundingSym)
          }
        }
        this.emit('bot deal update', record.data)
        await this.updateBotDeals(this.botId, true)
        this.endMethod(_id)
        return dealId
      }
      this.handleWarn(
        `Cannot create deal for ${symbol}, data: ${!!this
          .data}, symbolData: ${!!symbolData}, dealSettings: ${!!dealSettings}`,
      )
      this.endMethod(_id)
      return
    }

    @TrackInFlight('dealStartWork')
    @IdMute(
      mutex,
      (botId: string, symbol: string) => `${botId}placeBaseOrder${symbol}`,
    )
    override async placeBaseOrder(
      _botId: string,
      symbol: string,
      oldDealId?: string,
      forceMarket = false,
      cancelPending = false,
      count = 0,
      _fixSl = 0,
      _fixTp = 0,
      _fixSize = 0,
      _dynamicAr: DynamicArPrices[] = [],
      sizes?: Sizes | null,
      _orderSizeType?: OrderSizeTypeEnum,
      _forceLimit = false,
      signalOverrides?: SignalDealOverrides | null,
    ) {
      const _id = this.startMethod('placeBaseOrder')
      let dealId: string | undefined
      if (!oldDealId) {
        this.handleLog('Create new deal')
        dealId = await this.createDeal(
          symbol,
          _fixSl,
          _fixTp,
          _fixSize,
          _dynamicAr,
          sizes,
          undefined,
          signalOverrides,
        )
        // Spec 521 §4.6: the deal is saved, other bots can see it.
        await this.releasePairLeverageLock(symbol)
        if (!dealId) {
          this.resetPending(this.botId, symbol)
          this.endMethod(_id)
          return this.handleErrors(
            `Cannot create deal for ${symbol}`,
            'placeBaseOrder',
            '',
            false,
          )
        }
      }
      if (oldDealId) {
        dealId = oldDealId
      }
      if (cancelPending) {
        for (const order of this.getOrdersByStatusAndDealId({
          status: 'NEW',
          dealId,
        }).filter((o) => o.typeOrder === TypeOrderEnum.dealStart)) {
          const o = await this.cancelOrderOnExchange(order)
          if (o?.status === 'FILLED') {
            this.endMethod(_id)
            return this.handleUnknownOrder(o)
          }
        }
      }
      const currentBase = this.getOrdersByStatusAndDealId({
        status: ['NEW', 'PARTIALLY_FILLED'],
        dealId,
      }).find((o) => o.typeOrder === TypeOrderEnum.dealStart)
      if (currentBase) {
        this.endMethod(_id)
        return this.handleDebug(
          `Deal ${dealId} already have and active start order`,
        )
      }
      if (this.data && this.exchange) {
        const baseOrder = await this.getBaseOrder(
          symbol,
          dealId,
          forceMarket,
          undefined,
          count,
          _fixSize,
          sizes,
        )
        if (
          dealId &&
          shouldDiscardUnbuiltBaseEntry({
            baseOrderBuilt: !!baseOrder,
            dealStatus: this.getDeal(dealId)?.deal.status,
            orderCount: this.getOrdersByStatusAndDealId({ dealId }).length,
          })
        ) {
          // Spec 187, the Combo copy of DCA's spec 039 guard: everything below
          // is behind `if (baseOrder)`, so an entry that cannot be sized (a
          // percentage-of-balance short on an account without the base coin,
          // or a refused balance read) left the deal row in `start` holding no
          // order, replayed silently by `restoreWork` on every start.
          // `getBaseOrder` already reported why; `reopen` stays false because
          // reopening re-enters this method for the same symbol.
          this.handleLog(
            `Cannot build a base order for deal ${dealId}. Cancelling it rather than leaving it in start holding no order`,
          )
          await this.retireUnfundedDeal(dealId)
          this.endMethod(_id)
          return
        }
        if (forceMarket && sizes && this.useCompountReduce && baseOrder) {
          const deal = this.getDeal(dealId)
          if (deal && deal.deal.sizes) {
            deal.deal.sizes.origBase = +baseOrder.origQty + deal.deal.sizes.base
            this.saveDeal(deal, { sizes: deal.deal.sizes })
          }
        }
        if (baseOrder) {
          this.updateDealLastPrices(this.botId, {
            symbol,
            entry: +baseOrder.price,
            avg: +baseOrder.price,
            time: this.getDeal(dealId)?.deal.createTime,
          })
          if (
            !this.data.settings.futures &&
            dealId &&
            // Spec 044 beta gate: only a deal created with base funding.
            this.isBaseFundingDeal(this.getDeal(dealId)?.deal)
          ) {
            // Spec 044 §8: a deal funded (or being funded) before a restart
            // never gets a real base order.
            const resumed = await this.resumeFundedEntry(
              symbol,
              dealId,
              baseOrder,
            )
            if (resumed !== 'none') {
              this.endMethod(_id)
              return
            }
            // Fix round 2: a restored `start` deal whose hedge action spends
            // the account's funds (a restart while it waited for the lock or
            // planned, before any funding record) is decided under the lock
            // like a new one — never an unplanned real base order.
            const restored = oldDealId ? this.getDeal(dealId) : undefined
            const restoredAction = restored?.deal.action
            if (
              restored &&
              restored.deal.status === DCADealStatusEnum.start &&
              restoredAction &&
              restoredAction !== ActionsEnum.noAction &&
              restoredAction !== ActionsEnum.useOppositeBalance
            ) {
              const started = await this.fundHedgeLegEntry(
                symbol,
                dealId,
                baseOrder,
                restoredAction,
              )
              if (started === 'refused') {
                this.endMethod(_id)
                return
              }
              if (started === 'virtual') {
                this.endMethod(_id)
                return this.startFundedDeal(baseOrder)
              }
              // `held`: the real base order below, checked and held.
            }
          }
          if (!this.data.settings.futures) {
            if (this.data?.action) {
              this.db?.updateData(
                { _id: this.botId },
                { $unset: { action: null } },
              )
              this.data.action = undefined
            }
            if (!oldDealId && dealId) {
              const deal = this.getDeal(dealId)
              if (!deal) {
                this.resetPending(this.botId, symbol)
                this.endMethod(_id)
                return this.handleErrors(
                  `Cannot find deal ${dealId} after creation`,
                  'placeBaseOrder',
                  '',
                  false,
                  false,
                  false,
                )
              }
              if (deal.deal.action && !this.isBaseFundingDeal(deal.deal)) {
                // Spec 044 beta gate: a deal created without base funding
                // starts exactly as before phases 2–3 (phase-1 hedge funding).
                if (deal.deal.action !== ActionsEnum.useBalance) {
                  if (deal.deal.action === ActionsEnum.noAction) {
                    this.resetPending(this.botId, symbol)
                    this.endMethod(_id)
                    return this.handleErrors(
                      `Cannot place base order. Action is noAction`,
                      'placeBaseOrder',
                    )
                  }
                  let proceedBaseOrder = false
                  if (
                    HEDGE_FUNDING_ACTIONS.includes(deal.deal.action) &&
                    deal.deal.settings.useDca
                  ) {
                    this.handleDebug(`Action ${deal.deal.action} detected`)
                    if (
                      !(await this.placeHedgeFundingOrder(
                        symbol,
                        dealId,
                        deal.deal,
                        deal.deal.action,
                      ))
                    ) {
                      this.endMethod(_id)
                      return
                    }
                    proceedBaseOrder = true
                  }
                  if (deal.deal.action === ActionsEnum.useOppositeBalance) {
                    this.handleDebug(`Action ${deal.deal.action} detected`)
                    proceedBaseOrder = true
                  }
                  if (proceedBaseOrder) {
                    baseOrder.status = 'FILLED'
                    baseOrder.executedQty = baseOrder.origQty
                    // main-app spec 044 §3.3: no venue trade behind this fill.
                    baseOrder.fundingSource = 'virtual'
                    this.setOrder(baseOrder)
                    this.ordersDb.createData(baseOrder)
                    this.endMethod(_id)
                    return this.startDeal(baseOrder)
                  }
                }
              } else if (deal.deal.action) {
                if (deal.deal.action === ActionsEnum.noAction) {
                  this.resetPending(this.botId, symbol)
                  this.endMethod(_id)
                  return this.handleErrors(
                    `Cannot place base order. Action is noAction`,
                    'placeBaseOrder',
                  )
                }
                this.handleDebug(`Action ${deal.deal.action} detected`)
                if (deal.deal.action === ActionsEnum.useOppositeBalance) {
                  // Unchanged: virtual base order, virtual levels — nothing
                  // of the account's is spent at start.
                  baseOrder.status = 'FILLED'
                  baseOrder.executedQty = baseOrder.origQty
                  // main-app spec 044 §3.3: no venue trade behind this fill.
                  baseOrder.fundingSource = 'virtual'
                  this.setOrder(baseOrder)
                  this.ordersDb.createData(baseOrder)
                  this.endMethod(_id)
                  return this.startDeal(baseOrder)
                }
                // Main-app spec 044 §8: every other hedge start action uses
                // the account's funds and is decided — and funded, or its need
                // held — under the account's funding lock.
                const started = await this.fundHedgeLegEntry(
                  symbol,
                  dealId,
                  baseOrder,
                  deal.deal.action,
                )
                if (started === 'refused') {
                  this.endMethod(_id)
                  return
                }
                if (started === 'virtual') {
                  this.endMethod(_id)
                  return this.startFundedDeal(baseOrder)
                }
                // `held`: `useBalance`, a funding action without DCA, or a
                // `*Diff` leg its own funds cover — the real base order below.
              }
              if (!deal.deal.action) {
                // Main-app spec 044: a short spot deal the bot funds itself.
                const funded = await this.fundShortSpotEntry(
                  symbol,
                  dealId,
                  baseOrder,
                )
                if (funded === 'refused') {
                  // Reported and the deal retired, like an unbuilt entry.
                  this.endMethod(_id)
                  return
                }
                if (funded === 'virtual') {
                  this.endMethod(_id)
                  return this.startFundedDeal(baseOrder)
                }
              }
            }
          }
          this.handleLog('Send base order')
          const result = await this.sendOrderToExchange(
            {
              ...baseOrder,
              type:
                count === this.slippageRetry
                  ? OrderTypeEnum.limit
                  : OrderTypeEnum.market,
            },
            true,
          )
          if (dealId && this.getDeal(dealId)?.deal.fundingHold) {
            // Spec 044 §8.4: the base order no longer needs holding.
            await this.syncFundingHold(dealId)
          }
          if (result) {
            if (typeof result === 'string') {
              if (
                (result.indexOf('NOTIONAL') !== -1 ||
                  result.indexOf("Order's notional")) !== -1 &&
                count < this.slippageRetry
              ) {
                this.handleDebug(
                  `Cannot place base order due to slippage ${
                    baseOrder.clientOrderId
                  }, attempt ${count + 1}`,
                )
                await sleep(250)
                this.placeBaseOrder(
                  this.botId,
                  symbol,
                  dealId,
                  forceMarket,
                  cancelPending,
                  count + 1,
                )
              } else {
                this.handleOrderErrors(
                  result,
                  baseOrder,
                  'limitOrders()',
                  `Send new order request ${baseOrder.clientOrderId}, qty ${baseOrder.origQty}, price ${baseOrder.price}, side ${baseOrder.side}`,
                )
              }
            } else if (result.status === 'FILLED') {
              await this.startDeal(result)
            } else {
              if (baseOrder.clientOrderId !== result.clientOrderId) {
                baseOrder.clientOrderId = result.clientOrderId
              }
              // A Combo entry arms no base-order timer, so a CANCELED answer
              // to the send is a report of the venue's cancel the deal must
              // not wait on the order queue for. Spec 205.
              this.checkUnfilledBaseEntryCancel(result)
              // Nor does it arm one for a MARKET entry the venue accepted
              // without reporting it filled, so a user stream that stays silent
              // left the deal in `start` until it reconnected. Spec 235 §4.3.
              this.armMarketEntryRecheck(result)
            }
          }
        }
      }
      this.endMethod(_id)
    }

    @IdMute(mutex, (botId: string) => `${botId}newDeal`)
    override async openNewDeal(
      _botId: string,
      symbol: string,
      skip = false,
      dynamic = false,
      time = 0,
      cbIfNotOpened?: () => void,
      trigger?: NewDealTrigger,
      signalOverrides?: SignalDealOverrides | null,
    ) {
      if (!this.loadingComplete) {
        this.runAfterLoadingQueue.push(() =>
          this.openNewDeal.bind(this)(
            this.botId,
            symbol,
            skip,
            dynamic,
            time,
            cbIfNotOpened,
            trigger,
            signalOverrides,
          ),
        )
        return this.handleDebug('Loading not complete yet')
      }
      if (!skip && this.data?.status === BotStatusEnum.monitoring) {
        this.handleDebug('Bot is in monitoring mode. Wont open new deal')
        if (cbIfNotOpened) {
          cbIfNotOpened()
        }
        return
      }
      const _id = this.startMethod('openNewDeal')
      const settings = await this.getAggregatedSettings()
      const t = this.openNewDealTimer.get(symbol)
      if (t) {
        clearTimeout(t)
        this.openNewDealTimer.delete(symbol)
      }
      if (!this.pairs.has(symbol)) {
        this.unsubscribeFromExchangeInfo(symbol)
        this.unsubscribeFromUserFee(symbol)
        this.endMethod(_id)
        if (cbIfNotOpened) {
          cbIfNotOpened()
        }
        return this.handleDebug(`Bot settings does not contain ${symbol}`)
      }
      const ed = await this.getExchangeInfo(symbol)
      if (
        (await this.refuseNewDealNearDelivery(
          symbol,
          ed,
          skip,
          dynamic,
          trigger,
        )) ||
        (await this.refuseNewDealAfterRefusedEntries(
          symbol,
          skip,
          dynamic,
          trigger,
        )) ||
        (await this.refuseNewDealAgainstOpposingPosition(symbol, trigger)) ||
        (await this.refuseNewDealOnPairLeverage(symbol, trigger))
      ) {
        this.endMethod(_id)
        if (cbIfNotOpened) {
          cbIfNotOpened()
        }
        return
      }
      const skipRange = skip && !dynamic
      if (await this.checkMaxDeals(this.botId, symbol)) {
        this.handleLog('Open new deal')
        if (this.data && ed) {
          const activeOrders = await this.getActiveOrders(symbol)
          const thisActiveOrders =
            +(this.data.settings.comboActiveMinigrids ?? '0') *
              +(this.data.settings.gridLevel ?? '0') +
            +(
              this.data.settings.baseGridLevels ??
              this.data.settings.gridLevel ??
              '0'
            ) +
            (this.data.settings.useSmartOrders
              ? +this.data.settings.activeOrdersCount
              : this.data.settings.ordersCount)
          if (activeOrders + thisActiveOrders > ed.maxOrders) {
            this.loadingComplete = true
            this.endMethod(_id)
            return this.handleErrors(
              `Deal cannot start due to max amout of orders on this symbol.\nMax amount - ${
                ed?.maxOrders || 0
              }, active orders - ${activeOrders}, this deal orders - ${thisActiveOrders}`,
              'start()',
            )
          }
        }
        if (
          ed &&
          (skipRange || (await this.checkInRange(symbol))) &&
          this.data?.status !== BotStatusEnum.closed
        ) {
          // Spec 087. Before the balance check, because this is a settings
          // fault whatever the account holds — and a shortfall computed from an
          // over-committed base order would name the wrong cause.
          const rechecks = this.rechecksBelowMinimum(
            settings,
            resolveNewDealTrigger(
              skip,
              dynamic,
              settings.startCondition,
              trigger,
            ),
            !!t,
          )
          if (
            await this.refuseDealBelowMinimumBudget(symbol, trigger, rechecks)
          ) {
            this.resetPending(this.botId, symbol)
            if (rechecks) {
              this.recheckBelowMinimum(symbol)
            }
            this.endMethod(_id)
            if (cbIfNotOpened) {
              cbIfNotOpened()
            }
            return
          }
          let checkBalance = await this.checkBalanceGate(symbol)
          if (!checkBalance.status) {
            this.handleDebug(
              checkBalance.unknown
                ? `Cannot read balance to start new deal ${symbol}, repeat check in 5 seconds`
                : `Not enough balance to start new deal. Required: ${checkBalance.required}, available: ${checkBalance.available}, repeat check in 5 seconds`,
            )
            await sleep(5000)
            checkBalance = await this.checkBalanceGate(symbol)
          }
          if (checkBalance.unknown) {
            // Same defect and same reasoning as the DCA path, latch policy
            // included; see `dcaHelper.openNewDeal` and spec 054.
            this.handleDebug(
              `Cannot read balance, wont open new deal ${symbol}`,
            )
            this.endMethod(_id)
            this.resetPending(this.botId, symbol)
            if (cbIfNotOpened) {
              cbIfNotOpened()
            }
            return
          }
          if (checkBalance.status) {
            // The shortfall cleared — re-arm so a return of it is reported.
            this.standingConditionLatch.clear(
              standingConditionKey(notEnoughBalanceNewDeal, symbol),
            )
            this.newDealBalanceRetries?.delete(symbol)
            if (!(skip && !dynamic)) {
              const cooldownStart = await this.checkCooldownStart(
                this.botId,
                symbol,
              )
              if (!cooldownStart.status) {
                this.handleDebug(
                  `Deal must wait because of cooldown start check. Time: ${cooldownStart.time}, last opened: ${cooldownStart.last}, diff: ${cooldownStart.diff}, cooldown: ${cooldownStart.cooldown} ${symbol} ${settings.cooldownAfterDealStartOption}`,
                )
                this.resetPending(this.botId, symbol)
                if (settings.startCondition === StartConditionEnum.asap) {
                  this.openNewDealTimer.set(
                    symbol,
                    setTimeout(
                      () => this.openDealAfterTimer(),
                      cooldownStart.last +
                        cooldownStart.cooldown -
                        +new Date() -
                        1,
                    ),
                  )
                }
                this.endMethod(_id)
                if (cbIfNotOpened) {
                  cbIfNotOpened()
                }
                return
              }
              const cooldownStop = await this.checkCooldownStop(
                this.botId,
                symbol,
              )
              if (!cooldownStop.status) {
                this.handleDebug(
                  `Deal must wait because of cooldown stop check. Time: ${cooldownStop.time}, last closed: ${cooldownStop.last}, diff: ${cooldownStop.diff}, cooldown: ${cooldownStop.cooldown} ${symbol} ${settings.cooldownAfterDealStartOption}`,
                )
                if (settings.startCondition === StartConditionEnum.asap) {
                  this.openNewDealTimer.set(
                    symbol,
                    setTimeout(
                      () => this.openDealAfterTimer(),
                      cooldownStop.last +
                        cooldownStop.cooldown -
                        +new Date() -
                        1,
                    ),
                  )
                }
                this.resetPending(this.botId, symbol)
                this.endMethod(_id)
                if (cbIfNotOpened) {
                  cbIfNotOpened()
                }
                return
              }
            }
            const signalRefusal = await this.signalOverridesRefusal(
              symbol,
              signalOverrides,
            )
            if (signalRefusal) {
              this.handleErrors(
                `Deal for ${symbol} not opened: ${signalRefusal}`,
                'openNewDeal',
                '',
                false,
                true,
                true,
                false,
                symbol,
              )
              this.resetPending(this.botId, symbol)
              this.endMethod(_id)
              if (cbIfNotOpened) {
                cbIfNotOpened()
              }
              return
            }
            let sizes: Sizes | undefined | null
            if (this.useCompountReduce) {
              sizes = await this.calculateCompoundReduce(symbol)
            }
            // A Base or DCA order the exchange minimum would raise past its
            // configured size: as on the DCA path, before the approval hook.
            if (
              await this.refuseDealBelowExchangeMin(symbol, 0, sizes, {
                rechecks,
              })
            ) {
              this.resetPending(this.botId, symbol)
              if (rechecks) {
                this.recheckBelowMinimum(symbol)
              }
              this.endMethod(_id)
              if (cbIfNotOpened) {
                cbIfNotOpened()
              }
              return
            }
            // Last step before the deal exists: every gate above has passed.
            // Same hook as the DCA path (inherited `approveNewDeal`).
            const approval = await this.checkNewDealApproval(
              symbol,
              skip,
              dynamic,
              trigger,
              settings.startCondition,
              settings.indicators,
            )
            if (!approval) {
              this.resetPending(this.botId, symbol)
              this.endMethod(_id)
              if (cbIfNotOpened) {
                cbIfNotOpened()
              }
              return
            }
            this.requestSignalBaseOrderSize(approval, settings, signalOverrides)
            // A size multiplier from the approval (checked at the scaled size).
            const sized = await this.applyNewDealSize(symbol, approval, sizes, {
              reduced: false,
              fixSize: 0,
            })
            sizes = sized.sizes
            if (await this.settlePairLeverage(symbol, trigger)) {
              this.resetPending(this.botId, symbol)
              this.endMethod(_id)
              if (cbIfNotOpened) {
                cbIfNotOpened()
              }
              return
            }
            this.updateDealLastTime(this.botId, 'opened', +new Date(), symbol)
            try {
              await this.placeBaseOrder(
                this.botId,
                symbol,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                sizes,
                undefined,
                false,
                signalOverrides,
              )
            } finally {
              await this.releasePairLeverageLock(symbol)
            }
            await this.reportNewDealSize(symbol, approval, sized.outcome)
          } else {
            const asset = this.futures
              ? this.coinm
                ? ed.baseAsset.name
                : ed.quoteAsset.name
              : this.isLong
                ? ed.quoteAsset.name
                : ed.baseAsset.name
            const msg = `Not enough balance to start new deal required: ${
              checkBalance.required
            } ${asset}, available: ${checkBalance.available} ${asset}${
              checkBalance.price
                ? `, price: ${checkBalance.price} ${ed.quoteAsset.name}`
                : ''
            }${checkBalance.note ?? ''}`
            // Once per (pair, condition), not once per cycle — same defect and
            // same reasoning as the DCA path; see `dcaHelper.openNewDeal` and
            // spec 008. Combo has no terminal deal type, so there is no
            // one-shot exemption here; a manual click is always answered
            // (spec 144).
            if (
              trigger === 'manual' ||
              this.standingConditionLatch.shouldReport(
                standingConditionKey(notEnoughBalanceNewDeal, symbol),
                +new Date(),
              )
            ) {
              // `symbol` (8th arg) so the alert names the pair the refusal
              // actually happened on; see `dcaHelper.openNewDeal`.
              this.handleErrors(
                msg,
                'openNewDeal',
                '',
                false,
                true,
                true,
                false,
                symbol,
              )
            }
            this.resetPending(this.botId, symbol)
            this.startPassBalanceRefused?.add(symbol)
            if (cbIfNotOpened) {
              cbIfNotOpened()
            }
            this.retryNewDealAfterBalanceRefusal(
              symbol,
              settings.startCondition,
              trigger,
            )
          }
        } else {
          if (cbIfNotOpened) {
            cbIfNotOpened()
          }
          this.resetPending(this.botId, symbol)
        }
      }
      this.endMethod(_id)
    }

    private getActiveMinigrids() {
      return this.allMinigrids.filter(
        (m) => m.schema.status !== ComboMinigridStatusEnum.closed,
      )
    }
    private async checkMinigridRange(price: number, symbol: string) {
      for (const m of this.getActiveMinigrids().filter(
        (s) => s.schema.symbol.symbol === symbol,
      )) {
        if (
          (price > m.schema.settings.topPrice ||
            price < m.schema.settings.lowPrice) &&
          m.schema.status === ComboMinigridStatusEnum.active
        ) {
          m.schema.status = ComboMinigridStatusEnum.range
          this.saveMinigrid(m, { status: m.schema.status })
        }
        if (
          price <= m.schema.settings.topPrice &&
          price >= m.schema.settings.lowPrice &&
          m.schema.status === ComboMinigridStatusEnum.range
        ) {
          m.schema.status = ComboMinigridStatusEnum.active
          this.saveMinigrid(m, { status: m.schema.status })
        }
      }
    }

    override async isDealForStopLoss(
      d: FullDeal<ExcludeDoc<ComboDealsSchema>>,
    ) {
      const { useSl, useTp } = await this.getAggregatedSettings(d.deal)
      return (
        (useSl && !this.data?.flags?.includes(BotFlags.externalSl)) ||
        (useTp && !this.data?.flags?.includes(BotFlags.externalTp))
      )
    }
    override async checkDealsAllowedMethods() {
      const deals = this.getOpenDeals()
      let count = 0
      let countDCALevelCheck = 0
      for (const d of deals) {
        if (await this.isDealForStopLoss(d)) {
          count++
        }
        if (this.isDealForDCALevelCheck(d)) {
          countDCALevelCheck++
        }
      }
      if (deals.length && count) {
        this.allowedMethods.add('checkDealsStopLoss')
      } else {
        this.allowedMethods.delete('checkDealsStopLoss')
      }

      if (deals.length && countDCALevelCheck) {
        this.allowedMethods.add('checkDCALevel')
      } else {
        this.allowedMethods.delete('checkDCALevel')
      }

      this.handleDebug(
        `Check deals allowed methods: ${[...this.allowedMethods].join(', ')}`,
      )
      await this.checkDealsForStopLossMethods()
      this.checkDealsPriceExtremum()
    }
    /** Spec 204 §1.4: a timer close uses the deal close type, as the TP does. */
    protected override timerCloseOrder(settings: { comboTpLimit?: boolean }) {
      return this.dealCloseOrder(settings)
    }
    /** The combo deal close type (`comboTpLimit`) as a close order. */
    private dealCloseOrder(settings: { comboTpLimit?: boolean }) {
      return settings.comboTpLimit
        ? { closeType: CloseDCATypeEnum.closeByLimit, forceMarket: false }
        : { closeType: CloseDCATypeEnum.closeByMarket, forceMarket: true }
    }
    /**
     * Spec 408 §6.3 — a combo take profit trails (single target, take profit
     * type Percentage, not a hedge bot) when `trailingTp` is on.
     */
    private comboTrailingTpOn(
      settings: {
        useTp?: boolean
        trailingTp?: boolean
        trailingTpPerc?: string | number | null
        useMultiTp?: boolean
        dealCloseCondition?: CloseConditionEnum | string | null
        comboTrailOptIn?: boolean
      },
      deal?: { settings?: { changedKeys?: string[] | null } },
    ) {
      const perc = +(settings.trailingTpPerc ?? NaN)
      return (
        !!settings.useTp &&
        !!settings.trailingTp &&
        // Spec 408 §12.1: a pre-feature `trailingTp` stays off until the
        // owner saves it (bot) or switches it on in Edit Deal (deal).
        (settings.comboTrailOptIn === true ||
          dealSetFixedPrice(deal, ['trailingTp'])) &&
        !settings.useMultiTp &&
        (settings.dealCloseCondition ?? CloseConditionEnum.tp) ===
          CloseConditionEnum.tp &&
        Number.isFinite(perc) &&
        perc > 0 &&
        !this.data?.parentBotId &&
        !this.data?.flags?.includes(BotFlags.externalTp)
      )
    }

    /** Spec 408 §6.3: is a trailing take profit armed on this symbol? */
    private comboTrailArmed(symbol: string) {
      return this.getOpenDeals(false, symbol).some(
        (d) => !!(d.deal as CleanComboDealsSchema).comboTrail,
      )
    }

    /**
     * Spec 412 — a combo trailing take profit follows net profit, so its
     * close is below break-even when net profit at the live price is at or
     * under 0 (the same floor `stepComboPnlTrail` disarms at).
     */
    protected override async trailingTpCloseBelowBreakEven(
      d: FullDeal<CleanComboDealsSchema>,
    ): Promise<boolean> {
      const price = this.getLastStreamData(d.deal.symbol.symbol)?.price
      if (!price) {
        return false
      }
      const pnl = comboPercentAtPrice(await this.tpSolveInput(d), price)
      return Number.isFinite(pnl) && pnl <= 0
    }

    /** Spec 412 — a combo deal trails net profit in `comboTrail`. */
    protected override async disarmAbandonedTrailingTp(
      d: FullDeal<CleanComboDealsSchema>,
    ) {
      await this.disarmComboTrail(d)
    }

    /** Spec 408 §6.3: drop an armed combo trail and persist it. */
    private async disarmComboTrail(d: FullDeal<CleanComboDealsSchema>) {
      if (!d.deal.comboTrail) {
        return
      }
      d.deal.comboTrail = null
      await this.saveDeal(d, { comboTrail: null })
    }

    /**
     * Spec 408 §6.3 — one price update of a combo trailing take profit. A
     * combo take profit is a target on the deal's NET PROFIT % (the
     * `comboPercentAtPrice` model: realized grid profit, fees, funding), so the
     * trail follows that, recomputed from the deal's current state on every
     * update (grid fills during the trail count). Reaching `tpPerc` arms it
     * — nothing closes, the grid keeps trading; the peak is tracked; profit
     * at or below 0 disarms (break-even floor); profit back to
     * `peak − trailingTpPerc` (points) fires. Returns true to close now.
     */
    private async stepComboTrailingTp(
      d: FullDeal<CleanComboDealsSchema>,
      price: number,
      tpPerc: number,
      trailingPerc: number,
    ): Promise<boolean> {
      const solve = await this.tpSolveInput(d)
      const pnl = comboPercentAtPrice(solve, price) * 100
      const prev = d.deal.comboTrail ?? null
      const step = stepComboPnlTrail(
        prev ? { peak: prev.peak, fireAt: prev.fireAt } : null,
        { pnl, tpPerc, d: trailingPerc },
      )
      const dealId = `${d.deal._id}`
      if (step.disarmed) {
        this.handleLog(
          `Deal: ${dealId} trailing take profit disarmed: net profit ${pnl}% reached break even before the trail fired (peak ${prev?.peak}%). Waiting for the take profit again`,
        )
        await this.disarmComboTrail(d)
        return false
      }
      // Spec 408 §6.3: the price the trail would close at on the deal as it
      // stands, for the chart. It moves as the grid trades, so it is
      // refreshed when it drifts, not only when the peak moves.
      const firePriceOf = (fireAt: number) => {
        const p = comboPriceForTarget(solve, fireAt / 100)
        return p != null && Number.isFinite(p) && p > 0 ? p : 0
      }
      if (step.armed && step.state) {
        d.deal.comboTrail = {
          ...step.state,
          armedAt: Date.now(),
          firePrice: firePriceOf(step.state.fireAt),
        }
        await this.saveDeal(d, { comboTrail: d.deal.comboTrail })
        this.handleLog(
          `Deal: ${dealId} net profit ${pnl}% reached the take profit ${tpPerc}% at ${price}; trailing take profit armed, ${step.state.fireAt > 0 ? `closes at ${step.state.fireAt}%` : `closes once net profit passes ${trailingPerc}% and turns back ${trailingPerc} points`} (the grid keeps trading)`,
        )
        this.botEventDb.createData({
          userId: this.userId,
          botId: this.botId,
          event: 'Take Profit',
          botType: this.botType,
          description: `Trailing take profit armed at ${this.math.round(pnl, 2)}% net profit; the deal closes when it falls back ${trailingPerc} points from its peak`,
          paperContext: !!this.data?.paperContext,
          deal: dealId,
          symbol: d.deal.symbol.symbol,
        })
        return false
      }
      if (prev && step.state && !step.fired) {
        const moved =
          step.state.peak !== prev.peak || step.state.fireAt !== prev.fireAt
        const firePrice = firePriceOf(step.state.fireAt)
        const drifted =
          firePrice > 0 &&
          (!prev.firePrice ||
            Math.abs(firePrice - prev.firePrice) / prev.firePrice > 0.0005)
        if (moved || drifted) {
          d.deal.comboTrail = { ...prev, ...step.state, firePrice }
          await this.saveDeal(d, { comboTrail: d.deal.comboTrail })
        }
      }
      if (step.fired) {
        this.handleLog(
          `Trailing trigger mode: TTP (net profit), peak: ${prev?.peak}%, level: ${prev?.fireAt}%, net profit: ${pnl}%, price: ${price}, deal: ${dealId}`,
        )
        return true
      }
      return false
    }

    async triggerStopLossCombo(
      dealId: string,
      sl: boolean,
      tp: boolean,
      trailing = false,
    ): Promise<void> {
      const d = this.getDeal(dealId)
      if (!d) {
        this.handleErrors(
          `Cannot find deal in trigger stop loss`,
          'triggerMoveSl',
          '',
          false,
          false,
          false,
        )
        return
      }
      const { comboSlLimit, comboTpLimit } = await this.getAggregatedSettings(
        d.deal,
      )
      d.closeBySl = true
      d.notCheckSl = true
      this.saveDeal(d)
      if (trailing && !sl) {
        // Spec 408 §6.3: the trailing take profit closes through the combo
        // close path with `tpExecution` (market or chase).
        const closeType = await this.trailingCloseType(d.deal).catch(
          () => CloseDCATypeEnum.closeByMarket,
        )
        this.closeDealById(
          this.botId,
          dealId,
          closeType,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          DCACloseTriggerEnum.trailing,
        )
        return
      }
      this.closeDealById(
        this.botId,
        dealId,
        sl
          ? comboSlLimit
            ? CloseDCATypeEnum.closeByLimit
            : CloseDCATypeEnum.closeByMarket
          : tp
            ? comboTpLimit
              ? CloseDCATypeEnum.closeByLimit
              : CloseDCATypeEnum.closeByMarket
            : CloseDCATypeEnum.closeByMarket,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        sl,
      )
    }
    /**
     * Gather everything the TP/SL equation needs, in the deal's own profit
     * currency, so both directions of it read from one place.
     *
     * The funding term needs no conversion: `computeFunding` denominates the
     * accrual in the settlement asset — coin for inverse contracts, quote for
     * linear — and for futures `profitBase` is true exactly when `coinm` is,
     * so it is already measured in the same asset as `profit.total`. Spot
     * combos can also set `profitBase`, but they never accrue funding.
     */
    private async tpSolveInput(
      d: FullDeal<CleanComboDealsSchema>,
    ): Promise<ComboTpSolveInput> {
      // `profitBase()` can return undefined; every call site treated that as
      // false by using it in a ternary, so keep that meaning explicit here.
      const profitBase = !!(await this.profitBase(d.deal))
      const comboBasedOn = await this.comboBasedOn(d.deal)
      const usageBase =
        comboBasedOn === ComboTpBase.full
          ? d.deal.usage.max.base
          : d.deal.usage.current.base
      const usageQuote =
        comboBasedOn === ComboTpBase.full
          ? d.deal.usage.max.quote
          : d.deal.usage.current.quote
      const { avgPrice } = await this.getAggregatedSettings(d.deal)
      const avgToUse = d.deal.avgPrice || (avgPrice ?? d.deal.avgPrice)
      return {
        isLong: this.isLong,
        profitBase,
        initialBalances: d.deal.initialBalances,
        currentBalances: d.deal.currentBalances,
        profit: d.deal.profit.total,
        // `closeDeal` folds funding into the realized profit the user is
        // shown, so a target that ignores it aims at a number the deal can
        // never report. On a perpetual held for months this is not a rounding
        // difference — funding can exceed the whole target, letting a deal
        // "reach" its take profit and still book a loss.
        funding: d.deal.funding?.total ?? 0,
        fullFee: d.deal.fullFee ?? 0,
        fee: (await this.getUserFee(d.deal.symbol.symbol))?.maker ?? 0,
        denominator: this.futures
          ? this.coinm
            ? usageBase
            : usageQuote
          : this.isLong
            ? usageQuote * (profitBase ? 1 / avgToUse : 1)
            : usageBase * (profitBase ? 1 : avgToUse),
      }
    }
    async claculateTpSlFromPrice(
      d: FullDeal<CleanComboDealsSchema>,
      price: number,
    ) {
      return comboPercentAtPrice(await this.tpSolveInput(d), price)
    }
    async getDealStopLossPriceCombo(
      d: FullDeal<CleanComboDealsSchema>,
    ): Promise<DealStopLossCombo> {
      const { slPerc, tpPerc, useTp, useSl } = await this.getAggregatedSettings(
        d.deal,
      )
      const tpToUse = +(tpPerc ?? '0') / 100
      const slToUse = +(slPerc ?? '0') / 100
      let tp: number | null = null
      let sl: number | null = null
      const solve = await this.tpSolveInput(d)
      const { denominator, funding } = solve
      const { qty, quote } = comboSolveParts(solve)
      const quoteTp = qty * d.deal.initialPrice
      // Logged below as the deal's P&L at its opening price — the reference
      // point the solved levels are read against.
      const total = comboPnlAtPrice(solve, d.deal.initialPrice)
      if (useTp) {
        tp = comboPriceForTarget(solve, tpToUse)
      }
      if (useSl) {
        sl = comboPriceForTarget(solve, slToUse)
      }
      if (tp !== null && tp <= 0) {
        this.handleDebug(`TP less than 0, skip new tp ${tp}`)
        tp = null
      }
      if (sl !== null && sl <= 0) {
        this.handleDebug(`SL less than 0, skip new sl ${sl}`)
        sl = null
      }
      if (tp !== null || sl !== null) {
        const get = this.dealsForStopLossCombo.get(d.deal._id)
        if (tp !== null && get?.tp !== tp) {
          const tpPerc = await this.claculateTpSlFromPrice(d, tp)
          const tpLog = `Deal: ${
            d.deal._id
          } new take profit. TP set level: ${tp}, TP set: ${
            tpToUse * 100
          }%, TP calculated: ${
            tpPerc * 100
          }, total: ${total}, denominator: ${denominator}, quote: ${quote}, quoteTP: ${quoteTp}, qty: ${qty}, fullFee: ${
            d.deal.fullFee
          }, profit: ${d.deal.profit.total}, funding: ${funding}`
          if (tpPerc < 0) {
            this.handleDebug(`NEW PERCENT LOWER THAN 0 skip new tp, ${tpLog}`)
            tp = null
          } else if (tpToUse * 0.9 > tpPerc) {
            this.handleWarn(`TP calculated diff more than 10%, ${tpLog}`)
          } else {
            this.handleDebug(tpLog)
          }
          if (tp !== null) {
            this.botEventDb.createData({
              userId: this.userId,
              botId: this.botId,
              event: 'Take Profit',
              botType: this.botType,
              description: `Set new TP price ${tp}. Calculated TP: ${this.math.round(
                tpPerc * 100,
              )}%, target TP: ${this.math.round(tpToUse * 100)}%`,
              paperContext: !!this.data?.paperContext,
              deal: d.deal._id,
              symbol: d.deal.symbol.symbol,
            })
          }
        }
        if (sl !== null && get?.sl !== sl) {
          const slPerc = await this.claculateTpSlFromPrice(d, sl)
          this.handleDebug(
            `Deal: ${d.deal._id} new stop loss. SL set level: ${sl}, Sl set: ${
              slToUse * 100
            }%, SL calculated: ${
              slPerc * 100
            }, total: ${total}, denominator: ${denominator}, quote: ${quote}, quoteTP: ${quoteTp}, qty: ${qty}, fullFee: ${
              d.deal.fullFee
            }, profit: ${d.deal.profit.total}, funding: ${funding}`,
          )
          this.botEventDb.createData({
            userId: this.userId,
            botId: this.botId,
            event: 'Stop Loss',
            botType: this.botType,
            description: `Set new SL price ${sl}. Calculated SL: ${this.math.round(
              slPerc * 100,
            )}%, target SL: ${this.math.round(slToUse * 100)}%`,
            paperContext: !!this.data?.paperContext,
            deal: d.deal._id,
            symbol: d.deal.symbol.symbol,
          })
        }
      }

      return { tp: Math.max(tp ?? 0, 0), sl: Math.max(sl ?? 0, 0) }
    }
    override async setDealForStopLoss(deal: FullDeal<CleanComboDealsSchema>) {
      if (await this.isDealForStopLoss(deal)) {
        this.dealsForStopLossCombo.set(
          deal.deal._id,
          await this.getDealStopLossPriceCombo(deal),
        )
        this.allowedMethods.add('checkDealsStopLoss')
      }
      this.scheduleTpHoldSync(deal)
    }
    override async checkDealSlMethods(deal: FullDeal<CleanComboDealsSchema>) {
      await this.setDealForStopLoss(deal)
      this.setDealForDCALevelCheck(deal)
    }
    override async checkDealsForStopLoss() {
      const activeDeals: [string, DealStopLossCombo][] = []
      for (const d of this.allDealsData) {
        if (await this.isDealForStopLoss(d)) {
          activeDeals.push([
            `${d.deal._id}`,
            await this.getDealStopLossPriceCombo(d),
          ] as [string, DealStopLossCombo])
        }
      }

      this.dealsForStopLossCombo = new Map(activeDeals)
    }

    override async checkDealsForStopLossMethods() {
      await this.checkDealsForStopLoss()
      this.checkDealsForDCALevelCheck()
    }

    @IdMute(mutex, (botId: string) => `${botId}unrealizedProfit`, 200)
    private async unrealizedProfit() {
      if (!this.allowedMethods.has('checkDealsStopLoss')) {
        return
      }
      // Each deal is judged on its own symbol's price — a multi-coin bot's
      // deals trade at unrelated prices, so `pair[0]`'s would cross them.
      const prices = new Map<string, number | undefined>()
      const priceOf = (symbol: string) => {
        if (prices.has(symbol)) {
          return prices.get(symbol)
        }
        const lastOrder = this.lastFilledOrderMap.get(symbol)
        const lastPrice = +(lastOrder?.price ?? '0')
        const lastStreamData = this.getLastStreamData(symbol)
        if (
          lastPrice &&
          !isNaN(lastPrice) &&
          isFinite(lastPrice) &&
          lastOrder
        ) {
          if ((lastStreamData?.time ?? 0) < lastOrder.updateTime) {
            this.setLastStreamData(symbol, {
              price: lastPrice,
              time: lastOrder.updateTime,
            })
          }
        }
        const price = this.getLastStreamData(symbol)?.price
        prices.set(symbol, price)
        return price
      }
      for (const [deal, data] of this.dealsForStopLossCombo) {
        const { tp, sl } = data
        // Spec 408 §6.3: an armed trail follows net profit, not the tp price.
        if (!tp && !sl && !this.getDeal(deal)?.deal.comboTrail) {
          continue
        }
        const d = this.getDeal(deal)
        if (!d || d.closeBySl || d.deal.status !== DCADealStatusEnum.open) {
          continue
        }
        const price = priceOf(d.deal.symbol.symbol)
        if (!price) {
          continue
        }
        const dealSettings = await this.getAggregatedSettings(d.deal)
        const { useSl, useTp } = dealSettings
        const slTrigger =
          !!sl &&
          ((this.isLong && price <= sl) || (!this.isLong && price >= sl))
        let tpTrigger =
          !!tp &&
          ((this.isLong && price >= tp) || (!this.isLong && price <= tp))
        // Spec 408 §6.3: a trailing take profit arms at the take profit and
        // closes when price turns back by `trailingTpPerc`.
        let trailingFire = false
        if (this.comboTrailingTpOn(dealSettings, d.deal)) {
          if (!slTrigger) {
            trailingFire = await this.stepComboTrailingTp(
              d,
              price,
              +(dealSettings.tpPerc ?? 0),
              +(dealSettings.trailingTpPerc ?? 0),
            )
          }
          tpTrigger = trailingFire
        } else if (d.deal.comboTrail) {
          // Trailing switched off on an armed deal: back to the plain take
          // profit.
          await this.disarmComboTrail(d)
        }
        const close = slTrigger || tpTrigger
        // Spec 470: a refused close waits out its retry window.
        if (close && (await this.stopLossRetryWaiting(`${d.deal._id}`))) {
          continue
        }
        if (!isNaN(sl) && isFinite(sl) && useSl && slTrigger && !d.closeBySl) {
          this.handleLog(
            `Deal: ${deal} closing by stop loss. SL set: ${sl}, SL last : ${price}`,
          )
          this.botEventDb.createData({
            userId: this.userId,
            botId: this.botId,
            event: 'Stop Loss',
            botType: this.botType,
            description: `Deal close trigger. SL set: ${sl}, SL last : ${price}`,
            paperContext: !!this.data?.paperContext,
            deal: d.deal._id,
            symbol: d.deal.symbol.symbol,
          })
        }
        if (!isNaN(tp) && isFinite(tp) && useTp && tpTrigger && !d.closeBySl) {
          this.handleLog(
            `Deal: ${deal} closing by take profit. TP set: ${tp}, TP last : ${price}`,
          )
          this.botEventDb.createData({
            userId: this.userId,
            botId: this.botId,
            event: 'Take Profit',
            botType: this.botType,
            description: `Deal close trigger. TP set: ${tp}, TP last : ${price}`,
            paperContext: !!this.data?.paperContext,
            deal: d.deal._id,
            symbol: d.deal.symbol.symbol,
          })
        }

        if (close) {
          await this.triggerStopLossCombo(
            d.deal._id,
            slTrigger,
            tpTrigger,
            trailingFire && !slTrigger,
          )
        }
      }
    }
    override processOrdersAfterCheck(
      filledOrders: Order[],
      partiallyFilledOrders: Order[],
    ) {
      for (const base of filledOrders.filter(
        (o) => o.typeOrder === TypeOrderEnum.dealStart,
      )) {
        this.processFilledOrder(base)
      }
      for (const fee of filledOrders.filter(
        (o) => o.typeOrder === TypeOrderEnum.fee,
      )) {
        this.processFilledOrder(fee)
      }
      for (const tp of filledOrders
        .filter((o) => o.typeOrder === TypeOrderEnum.dealTP)
        .sort((a, b) =>
          this.isLong
            ? +a.origPrice - +b.origPrice
            : +b.origPrice - +a.origPrice,
        )) {
        this.processFilledOrder(tp)
      }
      for (const dca of filledOrders
        .filter((o) => o.typeOrder === TypeOrderEnum.dealRegular)
        .sort((a, b) =>
          this.isLong
            ? +b.origPrice - +a.origPrice
            : +a.origPrice - +b.origPrice,
        )) {
        this.processFilledOrder(dca)
      }
      for (const grid of filledOrders.filter(
        (o) => o.typeOrder === TypeOrderEnum.dealGrid,
      )) {
        this.processFilledOrder(grid)
      }
      for (const partially of partiallyFilledOrders) {
        this.processPartiallyFilledOrder(partially)
      }
    }
    override async getDiffForCheckOrders(
      deal: FullDeal<CleanComboDealsSchema>,
      activeRegularOrders: Order[],
    ) {
      const minigrids = this.getMinigridByDealId({
        dealId: deal.deal._id,
      }).filter((m) => m.schema.status !== ComboMinigridStatusEnum.closed)
      const latestOrder = this.getOrdersByStatusAndDealId({
        status: ['FILLED', 'CANCELED'],
        dealId: deal.deal._id,
      })
        .filter((o) => o.status === 'FILLED' || +o.executedQty > 0)
        .sort((a, b) => +b.updateTime - +a.updateTime)[0]
      await this.settleComboLines(
        `${deal.deal._id}`,
        minigrids,
        this.getOrdersByStatusAndDealId({
          status: ['NEW', 'PARTIALLY_FILLED'],
          dealId: deal.deal._id,
        }).filter((o) => o.typeOrder === TypeOrderEnum.dealGrid),
      )
      // Spec 048 §3.5: a reload rebuilds the minigrid lines from the database,
      // so a trim the last fill or funds change made in memory is gone. Hold
      // the exit lines to the position before placing, as the settings-update
      // restart does. A failed cap must not stop the book being restored.
      if (
        this.comboExitsHeldInBase() ||
        (deal.deal.fundsScale ?? []).length ||
        deal.deal.comboFundsRebuild
      ) {
        try {
          await this.capComboExitLines(
            deal.deal._id,
            minigrids,
            comboPositionBase({
              isLong: this.isLong,
              initialBalances: deal.deal.initialBalances,
              currentBalances: deal.deal.currentBalances,
            }),
          )
        } catch (e) {
          this.handleWarn(
            `Deal ${deal.deal._id}: exit lines not held to the position: ${(e as Error)?.message ?? e}`,
          )
        }
      }
      const diff = await this.findDiffCombo(
        [
          ...deal.currentOrders.filter((g) => g.type !== TypeOrderEnum.dealTP),
          ...[...minigrids.flatMap((m) => m.currentOrders)],
        ].filter((o) => !o.hide),
        activeRegularOrders.map((o) => this.mapOrderToGrid(o)),
        latestOrder ? +latestOrder.price : deal.deal.lastPrice,
        undefined,
        deal,
        true,
      )
      // `findDiff` pairs a ladder level with a resting order on price alone,
      // and `checkOrders` places `new` while ignoring `cancel`. A reload
      // rebuilds the ladder from the deal's start price, so a level priced a
      // tick differently than the order already resting there (a rounding
      // change since the deal opened) was placed a second time next to it.
      // The resting order is that level's live order: keep it, place nothing.
      // Spec 105.
      const restingLevels = new Set(
        activeRegularOrders
          .filter(
            (o) => o.typeOrder === TypeOrderEnum.dealRegular && o.dcaLevel,
          )
          .map(
            (o) =>
              `${o.side === 'BUY' ? OrderSideEnum.buy : OrderSideEnum.sell}@${o.dcaLevel}`,
          ),
      )
      const paired = diff.new.filter(
        (g) =>
          !(
            g.type === TypeOrderEnum.dealRegular &&
            g.dcaLevel &&
            restingLevels.has(`${g.side}@${g.dcaLevel}`)
          ),
      )
      // Whatever the pairing decided, never rest more DCA orders than the
      // ladder holds. Spec 107.
      const { place, dropped } = capLadderPlacements(
        deal.currentOrders.filter((g) => !g.hide),
        activeRegularOrders,
        paired,
      )
      if (dropped.length) {
        this.handleWarn(
          `Deal ${deal.deal._id} reload: refused ${dropped.length} DCA order(s) at ${dropped
            .map((g) => g.price)
            .join(', ')}: they would rest more orders than the ladder holds`,
        )
      }
      // Spec 252: never send a DCA order at a size its own level budget
      // rules out. The venue refuses it anyway (or, without a per-order cap,
      // fills it), and every reload would send it again.
      const factor = levelBudgetFactor(
        (await this.getAggregatedSettings(deal.deal)).gridLevel,
      )
      const oversized = place.filter((g) =>
        isOutOfLevelBudget(g, this.coinm, factor),
      )
      if (oversized.length) {
        const message = `Deal ${deal.deal._id}: refused ${oversized.length} DCA order(s) whose size does not match their level budget (${oversized
          .map((g) => `${g.qty} @ ${g.price}`)
          .join(', ')}). Restart the bot to recalculate them.`
        this.handleWarn(message)
        await this.postUserNotice(message, deal.deal.symbol.symbol)
      }
      return {
        ...diff,
        new: oversized.length
          ? place.filter((g) => !oversized.includes(g))
          : place,
      }
    }

    /** Combo's stats payload (spec 230: shared by the load seed). */
    override async sendDealStats(
      d: Parameters<InstanceType<typeof ActualBaseClass>['sendDealStats']>[0],
      msg: PriceMessage,
    ) {
      if (!this.data) {
        return
      }
      this.dealsStatsSampled.add(`${d.deal._id}`)
      const data: BotParentProcessStatsEventDtoDcaCombo = {
        event: 'processStats',
        botId: this.botId,
        botType: this.botType === BotType.combo ? BotType.combo : BotType.dca,
        payload: {
          combo: this.botType === BotType.combo,
          data: msg,
          deal: {
            _id: d.deal._id,
            settings: {
              futures: d.deal.settings.futures,
              marginType: d.deal.settings.marginType,
              leverage: d.deal.settings.leverage,
              comboTpBase: d.deal.settings.comboTpBase,
              coinm: d.deal.settings.coinm,
              profitCurrency: d.deal.settings.profitCurrency,
            },
            currentBalances: d.deal.currentBalances,
            initialBalances: d.deal.initialBalances,
            profit: {
              total: d.deal.profit.total,
              pureBase: d.deal.profit.pureBase,
              pureQuote: d.deal.profit.pureQuote,
            },
            feePaid: d.deal.feePaid,
            avgPrice: d.deal.avgPrice,
            strategy: d.deal.strategy,
            usage: d.deal.usage,
            stats: d.deal.stats,
            flags: d.deal.flags,
            tpFilledHistory: d.deal.tpFilledHistory,
            reduceFunds: d.deal.reduceFunds,
            botId: this.botId,
          },
          fee: (await this.getUserFee(d.deal.symbol.symbol))?.maker ?? 0,
          usdRate: (await this.getUsdRate(d.deal.symbol.symbol)) ?? 0,
        },
      }
      this.dispatchDealStats(d, data)
    }

    @IdMute(
      mutex,
      (botId: string, msg: PriceMessage) => `${botId}price${msg.symbol}`,
      200,
    )
    override async priceUpdateCallback(
      _botId: string,
      msg: PriceMessage,
    ): Promise<void> {
      if (!this.finishLoad) {
        return
      }
      if (
        this.data?.status === BotStatusEnum.closed &&
        this.data?.deals.active === 0
      ) {
        return
      }
      if (this.blockPriceCheck) {
        return
      }
      if (+new Date() - (this.lastPriceCheck.get(msg.symbol) ?? 0) < 500) {
        return
      }
      this.lastPriceCheck.set(msg.symbol, +new Date())
      const time = msg.time ? msg.time : (msg.eventTime ?? msg.time)
      const lastStreamData = this.getLastStreamData(msg.symbol)
      if (time < (lastStreamData?.time ?? 0)) {
        return
      }
      this.setLastStreamData(msg.symbol, { price: msg.price, time })
      if (msg.price === lastStreamData?.price) {
        return
      }
      if (this.gridHeldOutOfRange.size) {
        this.resumeOutOfRangeEntries(msg.symbol, +msg.price).catch((e) =>
          this.handleWarn(
            `Sending held grid entries failed: ${(e as Error)?.message ?? e}`,
          ),
        )
      }
      const settings = await this.getAggregatedSettings()
      if (
        +new Date() - (this.lastCheckPerSymbol.get(msg.symbol) ?? 0) >
        (this.data?.parentBotId ? 30 * 1000 : 60 * 1000)
      ) {
        this.lastCheckPerSymbol.set(msg.symbol, +new Date())
        for (const d of this.getOpenDeals(false, msg.symbol)) {
          await this.sendDealStats(d, msg)
          // Spec 578: whatever moved or ended the take profit (a setting, a
          // funding payment), held levels follow within a minute.
          this.scheduleTpHoldSync(d)
        }
        this.checkMinigridRange(msg.price, msg.symbol)

        await this.checkDynamic(this.botId, msg.symbol, +msg.price)
      }

      // Combo bots — unlike DCA — had no path to clear a transient `error`
      // status on a clean tick, so a benign error (e.g. a since-suppressed
      // `unknownOid`) left the bot wearing the error badge until a full reload.
      // Mirror DCA: reaching here means the price update processed fine, so
      // restore the bot out of error.
      if (
        this.data?.status === BotStatusEnum.error &&
        this.data.previousStatus !== BotStatusEnum.closed
      ) {
        this.restoreFromRangeOrError()
      }
      if (this.data?.status === 'range') {
        if (await this.checkInRange(msg.symbol, msg.price)) {
          this.restoreFromRangeOrError()
          if (
            settings.startCondition === StartConditionEnum.asap &&
            this.getOpenDeals().length === 0
          ) {
            this.openNewDeal(this.botId, msg.symbol)
          }
        }
      }
      if (
        msg.price >= (this.lowestHigh.get(msg.symbol) ?? Infinity) ||
        msg.price <= (this.highestLow.get(msg.symbol) ?? 0)
      ) {
        this.unrealizedProfit()
        this.checkDCALevel(this.botId, msg.price, msg.symbol)
      } else if (this.comboTrailArmed(msg.symbol)) {
        // Spec 408 §6.3: an armed trailing take profit sits between the
        // extremes the gate above watches; it needs every price.
        this.unrealizedProfit()
      }
      if (
        this.data &&
        this.data.settings.useBotController &&
        (this.data.settings.botStart === BotStartTypeEnum.price ||
          this.data.settings.botActualStart === BotStartTypeEnum.price)
      ) {
        if (
          (this.data.status === BotStatusEnum.monitoring ||
            (this.data.status === BotStatusEnum.error &&
              this.data.previousStatus === BotStatusEnum.monitoring)) &&
          this.data?.settings.botActualStart === BotStartTypeEnum.price &&
          !this.startSent
        ) {
          if (
            this.data.settings.startBotPriceCondition ===
            IndicatorStartConditionEnum.gt
              ? msg.price > +(this.data.settings.startBotPriceValue ?? Infinity)
              : msg.price < +(this.data.settings.startBotPriceValue ?? 0)
          ) {
            this.startSent = true
            this.handleLog(
              `Start bot by price condition ${msg.price} ${this.data.settings.startBotPriceCondition} ${this.data.settings.startBotPriceValue}`,
            )
            this.setStatus(
              this.botId,
              BotStatusEnum.open,
              undefined,
              undefined,
              undefined,
              undefined,
              undefined,
              true,
            )
          }
        }
        if (
          (this.data.status === BotStatusEnum.open ||
            this.data.status === BotStatusEnum.range ||
            (this.data.status === BotStatusEnum.error &&
              (this.data.previousStatus === BotStatusEnum.open ||
                this.data.previousStatus === BotStatusEnum.range))) &&
          this.data?.settings.botStart === BotStartTypeEnum.price &&
          !this.stopSent
        ) {
          if (
            this.data.settings.stopBotPriceCondition ===
            IndicatorStartConditionEnum.gt
              ? msg.price > +(this.data.settings.stopBotPriceValue ?? Infinity)
              : msg.price < +(this.data.settings.stopBotPriceValue ?? 0)
          ) {
            this.stopSent = true
            const setMonitoring =
              this.data.settings.stopStatus === BotStatusEnum.monitoring &&
              (this.data.settings.botActualStart ===
                BotStartTypeEnum.indicators ||
                this.data.settings.botActualStart === BotStartTypeEnum.price)
            this.handleLog(
              `Stop bot by price condition ${msg.price} ${this.data.settings.stopBotPriceCondition} ${this.data.settings.stopBotPriceValue}, set monitoring ${setMonitoring} (${this.data.settings.stopStatus}, ${this.data.settings.botActualStart})`,
            )
            await this.setStatus(
              this.botId,
              BotStatusEnum.closed,
              this.data.settings.stopType,
            )
            if (setMonitoring) {
              this.setStatus(this.botId, BotStatusEnum.open)
            }
          }
        }
      }
    }
    override async getOrdersToRestartAfterSettingsUpdate(dealId: string) {
      const d = this.getDeal(dealId)
      const findMinigrids = this.getMinigridByDealId({ dealId }).filter(
        (m) => m.schema.status !== ComboMinigridStatusEnum.closed,
      )
      const prepared = await this.prepareMinigrids(
        findMinigrids.map((m) => m.schema),
      )
      await this.sizeExitsToFills(dealId, prepared)
      await this.settleComboLines(dealId, prepared, [])
      // Specs 047 / 048: the regenerated exit lines are held to the position
      // the rebuild just read back from the fills — each line rounds on its
      // own and their sum drifted over it, after a funds change and after
      // grid refills alike (refills: where the exits are held in base).
      if (
        d &&
        (this.comboExitsHeldInBase() ||
          (d.deal.fundsScale ?? []).length ||
          d.deal.comboFundsRebuild)
      ) {
        await this.capComboExitLines(
          dealId,
          prepared,
          comboPositionBase({
            isLong: this.isLong,
            initialBalances: d.deal.initialBalances,
            currentBalances: d.deal.currentBalances,
          }),
        )
      }
      for (const minigrid of prepared) {
        this.setMinigrid(minigrid, false)
      }
      this.saveMinigridToRedis(
        this.botId,
        this.serviceRestart && !this.secondRestart,
      )
      const latestOrder = this.getOrdersByStatusAndDealId({
        status: ['FILLED', 'CANCELED'],
        dealId,
      })
        .filter((o) => o.status === 'FILLED' || +o.executedQty > 0)
        .sort((a, b) => +b.updateTime - +a.updateTime)[0]
      return await this.findDiffCombo(
        [
          ...(d?.currentOrders ?? []),
          ...[...prepared.flatMap((m) => m.currentOrders)],
        ],
        [],
        latestOrder ? +latestOrder.price : (d?.deal.lastPrice ?? 0),
        undefined,
        d,
      )
    }
    /**
     * Cancel the resting grid orders of minigrids that are no longer active:
     * nothing will ever replace or close them, and a combo deal's book is the
     * union of its active minigrids' books.
     */
    private async cancelClosedMinigridOrders() {
      const active = new Set(
        this.getActiveMinigrids().map((m) => `${m.schema._id}`),
      )
      const ordersWithClosedMinigrids = this.getOrdersByStatusAndDealId({
        status: 'NEW',
        dealId: [...this.deals.keys()],
      }).filter(
        (o) =>
          o.typeOrder === TypeOrderEnum.dealGrid &&
          !active.has(`${o.minigridId}`),
      )
      for (const o of ordersWithClosedMinigrids ?? []) {
        this.handleLog(
          `Cancel order ${o.clientOrderId} because minigrid is closed`,
        )
        await this.cancelOrderOnExchange(o)
      }
    }
    override async restoreWork() {
      const _id = this.startMethod('restoreWork')
      const serviceRestart = this.serviceRestart
      if (!serviceRestart) {
        this.calculateBotDeals()
      } else {
        this.handleDebug('Service restart skip calculate bot deals')
      }
      this.handleLog('Checking for existing deals')
      const settings = await this.getAggregatedSettings()
      const asapSymbols = await this.getSymbolsToOpenAsapDeals()
      let multiAsapSymbols: string[] = []
      // Orders this start held as open before asking the venue about them. A
      // level whose order the reconcile below finds FILLED is being rebuilt by
      // the fill handler, which runs unawaited; the active-deal loop must not
      // read that level as missing and send it a second time.
      const heldOpenAtStart = new Set<string>()
      // A funds change the stop interrupted is finished first: the checks
      // below would otherwise place the book the change was replacing.
      await this.resumeComboFundsChanges()
      // Spec `182`: before the order checks, which only see what was loaded.
      await this.resumeCloseSweeps()
      // Spec `512` §2, as in the DCA restore.
      if (await this.finishInterruptedCloses()) {
        this.endMethod(_id)
        return
      }
      // Spec `308`, as in the DCA restore.
      void this.retireFinishedDealUnplacedOrders().catch((e) =>
        this.handleWarn(`Finished-deal unconfirmed order sweep failed: ${e}`),
      )
      if (serviceRestart) {
        await this.cancelClosedMinigridOrders()
        await this.checkOrders(this.botId)
      } else {
        // Not a service restart — the user started or restarted this bot, which
        // is the manual escape hatch from order quarantine: whatever we decided
        // to stop polling, look again now.
        await this.clearAllOrderQuarantine('bot started by user')
        // Reconcile, don't tear down — as DCA's `restoreWork`. This used to
        // `cancelAllOrder()` and re-place every open deal's ladder and every
        // active minigrid's grid, giving up the resting orders' queue position
        // and costing one venue call per order twice over. The bot was not
        // listening while closed, so ask the venue about every order held as
        // open (fills are booked, cancels dropped) and let the loop below
        // place only what each deal is missing. The explicit Restart still
        // sweeps the book: `reloadBot(replaceOrders=true)` cancels it before
        // this runs.
        for (const o of this.getOrdersByStatusAndDealId({
          defaultStatuses: true,
        })) {
          heldOpenAtStart.add(o.clientOrderId)
        }
        await this.checkOrdersAfterReconnect(this.botId, false)
        // The teardown also cleared orders that were never sent — a `'-1'`
        // placeholder left by a process stop between the map and the
        // write-ahead row. Kept, one would count as resting below and its
        // level would never be placed. Spec 172 §1.1.3 / 174.
        for (const o of this.getOrdersByStatusAndDealId({
          defaultStatuses: true,
        }).filter((o) => `${o.orderId ?? ''}` === '-1')) {
          const venue = await this.getOrderForReconcile(o)
          if (isDefinitiveOrderNotFound(venue, this.data?.exchange)) {
            await this.retireUnsentOrder(o, `${venue?.reason}`)
          }
        }
        // The teardown swept these too. A closed minigrid's orders are not in
        // any active minigrid's book, so nothing below would ever pull them.
        await this.cancelClosedMinigridOrders()
        await this.checkOrders(this.botId, true)
      }

      const openDeals = this.getOpenDeals()
      const activeDeals = openDeals.filter(
        (d) => d.deal.status === DCADealStatusEnum.open,
      )
      const startDeals = openDeals.filter(
        (d) => d.deal.status === DCADealStatusEnum.start,
      )
      if (startDeals.length > 0) {
        for (const d of startDeals) {
          // Not filtered on status: a base order the venue cancelled after a
          // part fill was hidden by `status: { $ne: 'CANCELED' }`, and the deal
          // fell through to "not started yet" and bought its entry again on top
          // of the position. `pickRestoreBaseEntry` keeps the old choice
          // wherever the old query made one. Spec 101 §4.2, as DCA's spec 048.
          const inDb = await this.ordersDb.readData<Order>(
            {
              botId: this.botId,
              dealId: d.deal._id,
              typeOrder: TypeOrderEnum.dealStart,
            },
            undefined,
            {},
            true,
          )
          const baseRow =
            inDb && inDb.status === StatusEnum.ok
              ? pickRestoreBaseEntry(inDb.data.result)
              : undefined
          if (baseRow) {
            if (baseRow.status !== 'FILLED') {
              // `checkBaseOrder` reads the order map. A cold load from Mongo
              // leaves terminal rows out of it, so put this one back.
              if (
                (baseRow.status === 'CANCELED' ||
                  baseRow.status === 'EXPIRED') &&
                !this.getOrderFromMap(baseRow.clientOrderId)
              ) {
                this.setOrder(baseRow, false)
              }
              await this.checkBaseOrder(
                this.botId,
                baseRow.symbol,
                baseRow.clientOrderId,
                d.deal._id,
              )
            } else {
              this.handleLog(
                `Deal ${d.deal._id} in status start, but found filled base order`,
              )
              await this.startDeal(baseRow)
            }
          } else {
            if (
              this.openedDealsCheckHeld &&
              (await this.cancelUnsentAtOpenedLimit(d.deal._id))
            ) {
              continue
            }
            this.handleLog(
              `${d.deal._id} not started yet. Place base order again`,
            )
            await this.placeBaseOrder(
              this.botId,
              d.deal.symbol.symbol,
              d.deal._id,
            )
          }
        }
      }
      if (
        this.openedDealsCheckHeld &&
        (await this.releaseOpenedDealsCheck())
      ) {
        this.endMethod(_id)
        return
      }
      if (activeDeals.length > 0) {
        this.handleLog(`Found ${activeDeals.length} open deals`)
        for (const d of activeDeals) {
          const dealMinigrids = this.getMinigridByDealId({
            dealId: d.deal._id,
          }).filter((m) => m.schema.status !== ComboMinigridStatusEnum.closed)
          if (dealMinigrids.length === 0) {
            this.handleDebug(`Deal doesn't have active minigrid`)
          }
          // Spec 204 §1.5: timers do not survive a stop; re-arm, as DCA does.
          await this.setCloseByTimer(d.deal)
          if (!serviceRestart) {
            this.updateDealBalances(d)
            d.deal = {
              ...d.deal,
              levels: {
                complete: d.deal.levels.complete,
                all: Math.max(
                  d.deal.levels.complete,
                  d.initialOrders.filter(
                    (o) => o.type === TypeOrderEnum.dealRegular,
                  ).length + 1,
                ),
              },
            }
            const avgs = await this.avgPrice(d.deal._id)
            d.deal.avgPrice = !isNaN(avgs.real) ? avgs.real : d.deal.avgPrice
            d.deal.displayAvg = !isNaN(avgs.display)
              ? avgs.display
              : d.deal.displayAvg
            this.saveDeal(d, {
              levels: d.deal.levels,
              avgPrice: d.deal.avgPrice,
              displayAvg: d.deal.displayAvg,
            })
            this.updateAssets(d.deal._id)
            const dealId = `${d.deal._id}`
            // A resting close order (`dealTP`) survives the start now that the
            // book is no longer torn down, and spec 120 places no grid order
            // beside a live close. Before, only a part-filled one held this
            // back, because a NEW one had just been cancelled.
            if (!this.hasLiveCloseOrder(dealId)) {
              // The resting ladder levels and minigrid orders are the deal's
              // live book: diff against them and place only what is missing,
              // the same reconcile a service restart's `checkOrders` runs
              // (spec 105 level pairing, spec 107 ladder cap). Its `cancel`
              // side is ignored, as there: a start never pulls a resting order.
              const resting = this.getOrdersByStatusAndDealId({
                status: ['NEW', 'PARTIALLY_FILLED'],
                dealId,
              }).filter((o) =>
                [TypeOrderEnum.dealRegular, TypeOrderEnum.dealGrid].includes(
                  o.typeOrder,
                ),
              )
              const filledAtStart = this.getOrdersByStatusAndDealId({
                status: 'FILLED',
                dealId,
              }).filter((o) => heldOpenAtStart.has(o.clientOrderId))
              const diff = await this.getDiffForCheckOrders(d, resting)
              const missing = diff.new.filter(
                (g) =>
                  !filledAtStart.some(
                    (o) =>
                      o.typeOrder === g.type &&
                      (o.side === 'BUY'
                        ? g.side === OrderSideEnum.buy
                        : g.side === OrderSideEnum.sell) &&
                      (+o.origPrice === g.price || +o.price === g.price),
                  ),
              )
              // The one exception to "a start never pulls a resting order": an
              // exit book over the position. Spec 048 §3.6. A fill found at
              // start rebuilds the deal's lines itself, so not then. The
              // explicit Restart swept the book first: nothing rests to trim.
              if (!filledAtStart.length) {
                await this.trimRestingExitsOverPosition(dealId, missing)
              }
              await this.placeOrders(
                this.botId,
                d.deal.symbol.symbol,
                d.deal._id,
                { new: missing, cancel: [] },
              )
            }
          }
        }
      }
      if (!serviceRestart) {
        this.updateDealLastPrices(this.botId)
      } else {
        this.handleDebug('Service restart skip update last deal price')
      }
      if (
        settings.startCondition === StartConditionEnum.asap &&
        this.data?.status !== BotStatusEnum.closed
      ) {
        if (
          activeDeals.length === 0 &&
          startDeals.length === 0 &&
          !settings.useMulti
        ) {
          if (await this.checkInRange(asapSymbols[0])) {
            this.openNewDeal(this.botId, asapSymbols[0])
          } else {
            if (
              !settings.useDynamicPriceFilter &&
              settings.useStaticPriceFilter
            ) {
              this.setRangeOrError()
            }
          }
        }
        if (settings.useMulti) {
          // Spec 371: opened after the start's own work, detached from it.
          multiAsapSymbols = asapSymbols
        }
      }
      if (
        settings.startCondition === StartConditionEnum.timer &&
        this.data?.status !== BotStatusEnum.closed
      ) {
        this.startTimeBasedTrigger()
      }
      await this.startIndicatorInit(serviceRestart, activeDeals.length)
      if (!serviceRestart) {
        this.calculateBotBalances()
      } else {
        this.handleDebug('Service restart skip calculate bot balances')
      }
      await this.calculateUsage()
      if (multiAsapSymbols.length) {
        void this.openStartAsapDeals(multiAsapSymbols)
      }
      this.endMethod(_id)
    }

    /**
     * Spec 371. The start-time new-deal pass of a multi-pair ASAP bot. Each
     * slot used to be awaited inside `restoreWork`, and a balance refusal takes
     * seconds, so a start with many slots and a short balance never reached
     * its unlock. Detached now, but still one `openNewDeal` at a time in the
     * order given, so the balance check never over-commits. A symbol refused
     * for balance has already armed its spec-152 retry, so its remaining slots
     * in this pass are skipped. Ends when the bot is closed or started again.
     */
    protected async openStartAsapDeals(symbols: string[]) {
      const startTime = this.startTime
      const refused = new Set<string>()
      this.startPassBalanceRefused = refused
      try {
        for (const symbol of symbols) {
          if (
            this.startTime !== startTime ||
            this.data?.status === BotStatusEnum.closed
          ) {
            break
          }
          if (refused.has(symbol)) {
            continue
          }
          if (await this.checkInRange(symbol)) {
            await this.openNewDeal(this.botId, symbol)
          }
        }
      } catch (e) {
        this.handleErrors(
          `Get error during bot start ${(e as Error)?.message ?? e}`,
          'start',
          '',
          false,
          false,
          false,
        )
      } finally {
        if (this.startPassBalanceRefused === refused) {
          this.startPassBalanceRefused = undefined
        }
      }
    }
  }

  return ComboBot as new (
    id: string,
    exchange: ExchangeEnum,
    log?: boolean,
    serviceRestart?: boolean,
    ignoreStats?: boolean,
  ) => ComboBot & InstanceType<TBaseClass>
}

export default createComboBotHelper
