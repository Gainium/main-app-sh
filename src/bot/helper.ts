import type DB from '../db'
import { fiatPartFromUsd } from '../utils/fiatProfit'
import {
  closeCancelRefusedMessage,
  exchangeInfoMissingStopMessage,
  startFailedMessage,
  userFeeMissingStopMessage,
} from './userNotice'
import {
  reportRestartFinished,
  type StartContext,
  type StartOutcome,
} from './startHooks'
import { isKeyPermissionRefusal } from './authGuard'
import { isPositionAlreadyClosedReason } from './positionAlreadyClosed'
import { RetryBackoff } from './retryBackoff'
import { withExchangeCaller } from '../exchange/requestContext'
import {
  gridSettledByExchangeMessage,
  reconcileDealAgainstVenue,
  type VenuePositionProbe,
} from './dca/positionReconcile'
import {
  contractEntry,
  decideSettlement,
  SETTLEMENT_CUTOFF_MS,
  SETTLEMENT_GRACE_MS,
  settlementEvidence,
  settlementFillsRead,
} from './dca/contractSettlement'
import {
  holdsNoPosition,
  SettledContracts,
  type ContractRef,
  type ContractState,
} from './settledContracts'
import { removePaperFormExchangeName } from '../exchange/helpers'
import { heldAgainst } from './dca/opposingNetPosition'
import { heldAgainstCloseDelay } from './gridCloseHeldAgainst'
import {
  OrderSideEnum,
  OrderTypeEnum,
  StatusEnum,
  TypeOrderEnum,
  BotStatusEnum,
  InitialPriceFromEnum,
  BotProgressCodeEnum,
  ExchangeEnum,
  BuyTypeEnum,
  CloseGRIDTypeEnum,
  BOT_STATUS_EVENT,
  PositionSide,
  StrategyEnum,
  FuturesStrategyEnum,
  BotType,
  BotFlags,
  MessageTypeEnum,
} from '../../types'
import MainBot, {
  isDefinitiveOrderNotFound,
  isReconcileDeferred,
  reconcileUnresolvedWarn,
} from './main'
import { observedFeeOnSide, observedFeeSplit } from './orderFee'
import { estimatedFeeRate } from './placedOrderType'
import { observedFeeLegs, accrueFeeLedger } from './feeLedger'
import { gridBudgetVerdict, gridBudgetRefusalMessage } from './gridBudgetGuard'
import {
  isPositionFill,
  positionRebuildSlice,
  reduceLevelOverCovers,
} from './gridPositionFills'
import { marketClosedLevelKey } from './marketClosedRetry'
import { newestAnchorFill, sweptAnchorFill } from './gridAnchorFill'
import {
  UNBOOKED_FILL_WINDOW_MS,
  fillsOfCurrentRun,
  splitUnbookedFills,
} from './gridUnbookedFills'
import { priceBeforeTwoDecimalRounding } from './fillPrice'
import {
  GRID_TRAILING_EVENT,
  GRID_TRAILING_SETTLE_MS,
  applyGridTrailingPlan,
  gridTrailingOn,
  gridTrailingStopLossAfter,
  gridTrailingStateValid,
  gridTrailingMoveAnchor,
  initGridTrailingState,
  planGridTrailing,
  type GridTrailingPlan,
} from './gridTrailing'

import type {
  BotData,
  BotSchema,
  TransactionSchema,
  PriceMessage,
  Grid,
  Order,
  ExecutionReport,
  ClearOrderSchema,
  ClearTransactionSchema,
  ClearBotSchema,
  ClearPairsSchema,
  OrderAdditionalParams,
  BotParentProcessStatsEventDtoGrid,
  GridTrailingState,
  GridLiveAnchor,
} from '../../types'
import utils from '../utils'
import { IdMutex, IdMute } from '../utils/mutex'
import { botDb, transactionDb } from '../db/dbInit'
import { DealStats } from './worker/statsService'
import { botMonitor, CalculateGridLiveStatsParams } from './botMonitor'
import { priceMovedSince } from './priceStreamGap'
import {
  gridLadderUnplaced,
  gridLiveAnchorPoint,
  gridRangeChanged,
  ladderCrossesPrice,
} from './gridLiveAnchor'
import {
  type Balances,
  type CarriedInventory,
  baselineScale,
  consumeCarried,
  continuityTarget,
  excludeFoldedEntries,
  foldCarriedInventory,
  geometryChanged,
  isEntrySide,
  scaleBalances,
  valueOf,
} from './gridEditContinuity'
import {
  bookedFromHoldings,
  bookedSince,
  bookedSinceBaseline,
  closeFeesSince,
  legacyBaselineAt,
  positionPart,
  positionRowsFilter,
  profitOutsideBalances,
  type BookedSinceCorrection,
  type LedgerRow,
} from './gridCloseRemainder'
import {
  addGridProfitCorrection,
  invalidGridProfitCorrection,
  isPositionOnly,
  type GridCorrectionFill,
  type GridPositionOnly,
  type ProfitCorrectionDelta,
} from './profitCorrection'
import { balanceForSymbol, walletNote } from './walletBalance'

/**
 * Price in initial grids
 */
type PriceInGrid = {
  /**
   * Price for buy case
   */
  buy: number
  /**
   * Price for sell case
   */
  sell: number
}

export type InitialGrid = Omit<
  Grid,
  'side' | 'newClientOrderId' | 'qty' | 'price'
> & {
  price: PriceInGrid
}

/**
 * Enum for tpsl function
 * @enum {none|sl|tp}
 */
export enum TpSlReturn {
  none = 'none',
  sl = 'sl',
  tp = 'tp',
}

const mutex = new IdMutex()

/**
 * How long `stop()` waits for the final stats flush before going ahead with
 * the close. Far above any healthy `completeStats` write and far below
 * anything a user would notice in a close (spec 064 §4.2).
 */
const FLUSH_STATS_TIMEOUT_MS = 5000

/** Spec 631 §4.3: limits on reading `bookedSinceBaseline` for a trigger. */
const BOOKED_SINCE_TRIES = 3
const BOOKED_SINCE_PAUSE_MS = 500
const BOOKED_SINCE_TIMEOUT_MS = 3000
const BOOKED_SINCE_RETRY_MS = 10 * 1000

/** Spec 627: how long after a fill its booking and the ladder may be moving. */
const FILL_SETTLE_MS = 60 * 1000

const { sleep } = utils

/** How long a start waits for late cancel reports, ms. Spec `231` §4.3. */
const unconfirmedCancelWait = 3000
const unconfirmedCancelStep = 250

/**
 * Spec 313 §4.3. Per bot id, the bot object whose close chase
 * (`processSellAtStop`) is the live one in this process. A reposition timer
 * of any other object for the same bot ends its chain instead of placing a
 * second close beside the live one.
 */
const sellAtStopChase = new Map<string, object>()

/**
 * Spec 436. Throttles the venue position read a held reduce-only grid level
 * triggers: a refusal round is a whole ladder of levels, and rounds repeat.
 */
const gridPositionProbeBackoff = new RetryBackoff({
  namespace: 'gpp',
  minMs: 5 * 60 * 1000,
  maxMs: 60 * 60 * 1000,
})

/**
 * Spec 436. Answered "no position" readings for a grid that still stores one,
 * as `dpg` does for deals (specs 185, 225): the second reading, at least
 * `GRID_POSITION_GONE_MIN_GAP_MS` after the first, settles it. A day of
 * memory, because refusal rounds come at restarts, hours apart.
 */
const gridPositionGoneReadings = new RetryBackoff({
  namespace: 'gpg',
  minMs: 5 * 60 * 1000,
  maxMs: 60 * 60 * 1000,
  memoryMs: 24 * 60 * 60 * 1000,
})
const GRID_POSITION_GONE_MIN_GAP_MS = 5 * 60 * 1000
/** Spec 436 §4.2: the re-probe fires this long after the probe window. */
const GRID_POSITION_REPROBE_MARGIN_MS = 5 * 1000
/** Spec 501 §7: the regular check for a settled contract. */
const GRID_SETTLEMENT_EVERY_MS = 10 * 60 * 1000
/** The settlement fill can reach the trade history after the stream. */
const GRID_SETTLEMENT_READS_MS = [5_000, 60_000]

function createBotHelper<
  Schema extends BotSchema = BotSchema,
  TBaseClass extends new (...args: any[]) => MainBot<Schema> = new (
    ...args: any[]
  ) => MainBot<Schema>,
>(BaseClass?: TBaseClass) {
  const ActualBaseClass = (BaseClass || MainBot) as TBaseClass extends new (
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
      ) => MainBot<Schema>

  /**
   * Class for operate bot functions
   */
  class BotHelper extends ActualBaseClass {
    private ordersInProgress: Set<string> = new Set()
    /** DB instance to work with transactions collection */
    protected transactionDb: DB<TransactionSchema>
    /** Object to store swap asset order */
    private swapAssetData: Order | null
    /** Array to store previous grids */
    protected prevGrids: Grid[] | null = null
    /** Array to store active grids */
    protected grids: Grid[] | null = null
    /** Array if initial grids */
    private initialGrid: InitialGrid[] | null = null
    /** Marker to show what type of start bot used: normal or after bot restart */
    protected restart: boolean
    /** Last filled order if exists. Used to continue bot work after service restart */
    private _lastFilled: Order | null
    /** Marker to show if it is a first start for bot */
    protected firstRun: boolean
    /** Marker to show if currently tp/sl is executed */
    protected lockTpSlCheck: boolean
    /** Swap order process lock */
    protected swapLock = false
    /** Swap order type */
    protected swapType: BuyTypeEnum = BuyTypeEnum.proceed
    /** Swap sell orders count */
    protected swapSellCount = 0
    /** Swap qty */
    protected swapOrderQty = 0
    /** Close order timer */
    private closeOrderTimer: NodeJS.Timeout | null = null
    /** Spec 313 §4.3: a `processSellAtStop` pass is running. */
    private sellAtStopRunning = false
    /** Spec 313 §4.3: the close type the chase uses, latest request wins. */
    private sellAtStopType:
      | CloseGRIDTypeEnum.closeByLimit
      | CloseGRIDTypeEnum.closeByMarket
      | null = null
    /** Spec 313 §4.2: the close refused because the position is already flat. */
    private closeFoundFlat: string | null = null
    /**
     * Spec 394 §4.1: the close refused because the venue holds the position
     * on the OTHER side (one-way account), and the net side it holds.
     */
    private closeHeldAgainst: { clientOrderId: string; net: string } | null =
      null
    /** Spec 394 §4.2: consecutive such refusals in this close request. */
    private closeHeldAgainstMisses = 0
    /** Limit repostion timeout */
    private limitRepositionTimeout = 10000
    /** Stop filled. Latched until the next `start()` (spec 189 §6). */
    protected stopFilled = false
    /** Block limit */
    protected blockLimit = false
    /** Swap assets started */
    private swapAssetsStarted = false
    /** Profit currency was changed */
    protected profitCurrencyChanged = false
    /** Filled update while loading */
    private filledWhileLoading: Map<string, Order> = new Map()
    /**
     * Spec 535. Open while a full restart takes the old ladder down: the fills
     * found meanwhile, held until the ladder's anchor is chosen.
     */
    private sweptFills: Map<string, Order> | null = null
    /**
     * Spec 535. Fills the ladder of the last full restart already accounts
     * for, and whether the fee balance was charged for it: they are booked,
     * but rebuild nothing.
     */
    private ladderPassedFills: Map<string, boolean> = new Map()
    /** In-place reloads started so far; the last one owns the queue of fills. */
    private loadRun = 0
    /** The reload whose ladder is going out: it releases the queue itself. */
    private ladderRun?: number
    private feeOrders: Set<string> = new Set()
    private feeProcessed: Set<string> = new Set()
    /**
     * Fills already folded into {@link BotHelper#data}`.position`, by
     * `clientOrderId` — the position fold's half of the per-fill idempotency
     * `createTransaction` gets from its ledger's unique `index` (spec `089`).
     *
     * The fold is incremental, so a fill delivered to `processFilledOrder`
     * twice used to be ADDED twice and nothing later corrected it. It is
     * re-delivered routinely: `cancelAllOrder` walks a stale order snapshot,
     * the venue answers "Order not found" for one that filled in the gap, and
     * the unknown-order ladder re-reads it, logs "already processed while
     * request was in progress" and returns it anyway — plus the reconcile
     * sweep and `checkOrders`, which replay filled orders by design.
     */
    private positionBooked: Set<string> = new Set()
    /** Close orders whose executed part {@link BotHelper#bookPartialClose} booked (spec 273). */
    private closeLegBooked: Set<string> = new Set()
    /** See `tpSlEntryPrice()` (spec 117). */
    private tpSlEntry: (ClearBotSchema['position'] & { entry: number }) | null =
      null
    private tpSlEntryQueue: Promise<void> = Promise.resolve()
    private tpSlEntryPending = 0
    private blockCheck = false
    protected startTimeoutTime = 0
    protected limitTimer: NodeJS.Timeout | null = null
    protected enterMarketTimer: NodeJS.Timeout | null = null
    private statsTimer: NodeJS.Timeout | null = null
    private lastStatsCheck = 0
    /** The live-stats write in flight; the next one waits for it (spec 517). */
    private statsWrite?: Promise<void>
    /** The grid stopped: only its final live stats may be written (spec 517). */
    private statsFinal?: boolean
    /**
     * Balances the spot close was booked with (spec 517). Kept out of `data`: a
     * second delivery of the closing fill is computed from the balances there.
     */
    private closingBalances?: ClearBotSchema['currentBalances']
    /** Spec 625 §4.5: the rows were read for `bookedSinceBaseline`. */
    private bookedSinceChecked?: boolean
    /** Rows that read counted; a booking still in flight must not add its own. */
    private bookedSinceRows?: Set<string | undefined>
    /** Spec 631 §4.3: the read failed; when a tick may try it again. */
    private bookedSinceRetryAt?: number
    /**
     * Prepare DB instaces
     *
     * Connect to socket io streams
     *
     * Set initial values
     * @param {string} id Id of the bot
     * @param {boolean} restart Show if bot starts after service restart.
     * @param {boolean} log Enable/disable logging
     * @returns {BotHelper} Bot class instance
     */
    constructor(
      id: string,
      exchange: ExchangeEnum,
      restart = false,
      log = true,
      serviceRestart = false,
    ) {
      super(id, exchange, log)
      this.db = botDb
      this.transactionDb = transactionDb
      this.swapAssetData = null
      this.priceUpdateCallback = this.priceUpdateCallback.bind(this)
      this.processFilledOrder = this.processFilledOrder.bind(this)
      this.processCanceledOrder = this.processCanceledOrder.bind(this)
      this.processFilledSwap = this.processFilledSwap.bind(this)
      this.processLiquidationOrder = this.processLiquidationOrder.bind(this)
      this.handleUnknownOrder = this.handleUnknownOrder.bind(this)
      this.sortQueue = this.sortQueue.bind(this)
      this.processSellAtStop = this.processSellAtStop.bind(this)
      this.restart = restart
      this.serviceRestart = serviceRestart
      this._lastFilled = null
      this.firstRun = true
      this.log = log
      this.lockTpSlCheck = false
      this.cbFunctions = {
        sort: this.sortQueue,
        onFilled: this.processFilledOrder,
        onCanceled: this.processCanceledOrder,
        onLiquidation: this.processLiquidationOrder,
      }
      this.callbackAfterUserStream = this.checkOrdersAfterReconnect.bind(this)
      this.priceTimerFn = this.priceTimerFn.bind(this)
    }
    set lastFilled(order: Order | null) {
      if (
        order?.typeOrder === TypeOrderEnum.liquidation ||
        order?.typeOrder === TypeOrderEnum.br
      ) {
        return
      }
      if (order) {
        this.setToRedis('lastFilled', order)
      } else {
        this.removeFromRedis('lastFilled')
      }
      this._lastFilled = order
    }
    get lastFilled() {
      return this._lastFilled
    }
    setStatsTimer() {
      const newTime = new Date()
      newTime.setMinutes(newTime.getMinutes() + 1)
      newTime.setSeconds(15, 0)
      this.statsTimer = setTimeout(
        () => this.updateLiveStats.bind(this)(this.botId, +newTime),
        +newTime - +new Date(),
      )
    }
    /**
     * A Kraken spot fill used to be stored at two decimals when its report
     * named no pair. Restarting from that price sells where the grid should
     * buy, so the price is read back from the fill itself (spec 509 §4.4).
     */
    private async restoreLastFilledPrice(): Promise<void> {
      const last = this.lastFilled
      if (!last || !this.krakenSpot) {
        return
      }
      const price = priceBeforeTwoDecimalRounding(
        last,
        (await this.getExchangeInfo(last.symbol))?.priceAssetPrecision,
      )
      if (price === undefined) {
        return
      }
      this.handleLog(
        `Last filled ${last.clientOrderId} was stored at ${last.price}, filled at ${price}`,
      )
      this.lastFilled = { ...last, price: `${price}` }
    }

    /**
     * Read orders from {@link MainBot#_loadOrders}<br />
     *
     * Find last filled order and set to @link BotHelper#lastFilled}
     *
     * <ul>Separate orders to:
     *
     * <li>1) type - swap, status - filled;</li>
     *
     * <li>2) type - regular, status - new & partially filled;</li>
     *
     * <li>3) type - regular, status - filled</li></ul>
     *
     * If swap order (1) exist - set to {@link BotHelper#swapAssetData}<br />
     *
     * If regular orders (2) exist - set to {@link BotHelper#orders}; convert to {@link Grid} type and set to {@link BotHelper#grids}, {@link BotHelper#prevGrids}<br />
     *
     * If regular filled orders (3) exist - set to {@link BotHelper#orders}<br />
     *
     * Read transactions from {@link BotHelper#transactionDb} filtered not empty fields idBuy & idSell (fields not empty only for profit in base case), return only idBuy & idSell fields<br />
     *
     * If transactions not empty - push idBuy & idSell to {@link BotHelper#usedOrderId}<br />
     */
    async loadOrders(): Promise<void> {
      const _id = this.startMethod('loadOrders')
      const orders = await this._loadOrders(undefined, true)
      let filledOrders: ClearOrderSchema[] = []
      if (orders.length > 0) {
        this.handleLog('Read orders from DB')
        if (this.restart) {
          if (this.serviceRestart) {
            const fromRedis = await this.getFromRedis<Order>('lastFilled')
            if (fromRedis) {
              this.handleLog(
                `Found last filled in redis ${fromRedis.price} ${fromRedis.executedQty} ${fromRedis.side}`,
              )
              this.lastFilled = fromRedis
            }
          }
          if (!this.serviceRestart || !this.lastFilled) {
            const last = await this.ordersDb.readData(
              {
                botId: this.botId,
                typeOrder: {
                  $in: [TypeOrderEnum.swap, TypeOrderEnum.regular],
                },
                status: 'FILLED',
              },
              {},
              { sort: { updateTime: -1 } },
            )
            this.lastFilled =
              last.data?.result ??
              (orders
                .filter(
                  (o) =>
                    o.status === 'FILLED' &&
                    [TypeOrderEnum.swap, TypeOrderEnum.regular].includes(
                      o.typeOrder,
                    ),
                )
                .sort(
                  (a, b) =>
                    (b.updateTime || b.transactTime || 0) -
                    (a.updateTime || a.transactTime || 0),
                )[0] ||
                null)
          }
          await this.restoreLastFilledPrice()
        }
        if (this.futures && this.data) {
          const lastTP =
            [...orders]
              .sort((a, b) => b.updateTime - a.updateTime)
              .find((o) => o.typeOrder === TypeOrderEnum.stop)?.updateTime ?? 0
          // A level the venue cancelled after executing part of it moved the
          // position by that part; `_loadOrders` leaves CANCELED rows out, so
          // read those separately (spec 420).
          const loaded = new Set(orders.map((o) => o.clientOrderId))
          const canceledPartials = (await this.readCanceledPartials()).filter(
            (o) => !loaded.has(o.clientOrderId),
          )
          const positionOrders = positionRebuildSlice(
            [...orders, ...canceledPartials],
            lastTP,
            this.data?.lastPositionChange,
            TypeOrderEnum.stab,
          )
          this.data.position =
            await this.calculatePositionForOrders(positionOrders)
          // Same slice the sum was built from, so the two cannot drift
          // (spec `089` §4.2) — `start()` runs `cancelAllOrder()` after this.
          this.seedBookedPosition(positionOrders)
          this.updateData({ position: this.data.position })
          this.emit('bot settings update', { position: this.data.position })
        }
        const swapOrder = orders.find(
          (order) =>
            order.typeOrder === TypeOrderEnum.swap && order.status === 'FILLED',
        )
        const regularOrders = orders.filter(
          (order) =>
            order.typeOrder !== TypeOrderEnum.swap &&
            (order.status === 'NEW' || order.status === 'PARTIALLY_FILLED'),
        )

        if (this.data?.settings.newProfit || this.profitBase) {
          // Spec 421 §2.2: fills an edit folded into the carry stay out.
          filledOrders = excludeFoldedEntries(
            orders.filter(
              (order) =>
                order.typeOrder === TypeOrderEnum.regular &&
                order.status === 'FILLED',
            ),
            this.data?.carriedInventory,
            this.isShort,
          )
        }

        if (swapOrder) {
          this.swapAssetData = { ...swapOrder }
        }
        if (regularOrders && regularOrders.length > 0) {
          regularOrders.map((o) => this.setOrder({ ...o }, false))
          this.setOrdersToRedis(
            this.botId,
            this.serviceRestart && !this.secondRestart,
          )
        }
      }
      this.handleLog('Read transactions from DB')

      const transactions = await this.transactionDb.readData(
        {
          idBuy: { $ne: '' },
          idSell: { $ne: '' },
          botId: this.botId,
          userId: this.userId,
        },
        { idBuy: 1, idSell: 1, botId: 1 },
        {},
        true,
      )
      if (
        transactions.status === StatusEnum.ok &&
        transactions.data.result.length > 0
      ) {
        const usedOrderId: Set<string> = new Set()
        const tr = transactions.data.result
        this.handleLog(`Found ${tr.length} transactions`)
        tr.map((t) => {
          usedOrderId.add(t.idBuy)
          usedOrderId.add(t.idSell)
        })
        filledOrders = filledOrders.filter(
          (fo) => !usedOrderId.has(fo.clientOrderId),
        )
      }
      if (transactions.status === StatusEnum.notok) {
        this.endMethod(_id)
        return this.handleErrors(
          transactions.reason,
          'loadOrders()',
          'Read transaction data',
        )
      }

      if (filledOrders && filledOrders.length > 0) {
        filledOrders.forEach((o) => this.setOrder(o, false))
        this.setOrdersToRedis(
          this.botId,
          this.serviceRestart && !this.secondRestart,
        )
      }
      this.handleLog('Load orders end')
      if (this.futures) {
        await this.startFunding().catch(() => undefined)
      }
      this.endMethod(_id)
    }

    /**
     * Set bot status <br />
     *
     * If status closed - run {@link BotHelper#stop}<br />
     *
     * If status open - run {@link BotHelper#start}
     *
     * @param {BotStatusEnum} status Status to set for the bot
     * @param {boolean} [all] Set marker to swap order to place for all needed qty or only for required. Used in smart orders case
     * @param {boolean} [cancelPartiallyFilled] Set marker to swap order to place for all needed qty or only for required. Used in smart orders case
     */
    async setStatus(
      status: BotStatusEnum,
      cancelPartiallyFilled?: boolean,
      buyType?: BuyTypeEnum,
      buyCount?: string,
      buyAmount?: number,
      closeType?: CloseGRIDTypeEnum,
      ignoreErrors?: boolean,
    ): Promise<void> {
      const _id = this.startMethod('setStatus')
      this.ignoreErrors = !!ignoreErrors
      const currentStatus = this.data?.status
      if (status === currentStatus) {
        this.endMethod(_id)
        return
      }

      if (this.shouldProceed()) {
        this.botEventDb.createData({
          userId: this.userId,
          botId: this.botId,
          event: BOT_STATUS_EVENT,
          botType: this.botType,
          description: `${this.data?.status} -> ${status}`,
          paperContext: !!this.data?.paperContext,
        })
      }

      if (status === 'closed') {
        await this.stop(cancelPartiallyFilled, closeType)
      } else if (status === 'open') {
        // A start that names no funding choice uses what the account holds. The
        // choice of an earlier start may still be in memory; it only counts
        // while that start is waiting for its price (spec 413).
        const waiting =
          !this.data?.haveStarted && currentStatus !== BotStatusEnum.closed
        this.swapType =
          buyType ?? (waiting ? this.swapType : BuyTypeEnum.proceed)
        this.swapOrderQty = buyAmount ?? this.swapOrderQty
        this.swapSellCount =
          +(buyCount ?? `${this.swapSellCount}`) || this.swapSellCount
        await this.start()
      } else {
        await this.stop()
      }

      if (this.shouldProceed()) {
        this.botEventDb.createData({
          userId: this.userId,
          botId: this.botId,
          event: BOT_STATUS_EVENT,
          botType: this.botType,
          description: currentStatus
            ? `${currentStatus} -> ${status}`
            : `${status} status is set`,
          paperContext: !!this.data?.paperContext,
        })
      }

      this.endMethod(_id)
    }

    /**
     * Send end process
     */
    private sendEndProcess(end = false) {
      if ((!end && this.firstRun) || (end && !this.firstRun)) {
        if (this.data) {
          this.data.progress = undefined
        }
        this.updateProgress()
        this.firstRun = end
      }
    }

    get isShort() {
      return this.futures &&
        this.futuresStrategy !== FuturesStrategyEnum.neutral
        ? this.futuresStrategy === FuturesStrategyEnum.short
        : this.data?.settings.strategy === StrategyEnum.short
    }

    get futuresStrategy() {
      return this.data?.settings.futuresStrategy ?? FuturesStrategyEnum.neutral
    }
    /**
     * Refuse a start whose budget cannot fund every level at the exchange's
     * per-order minimum.<br />
     *
     * The sizing routine raises a below-minimum level to the exchange minimum,
     * so without this the grid — and the start order sized from it — commits a
     * multiple of the budget. Sizes the full grid without touching
     * {@link BotHelper#grids}, reads what the routine wanted against the
     * minimum, and lets `./gridBudgetGuard` decide.<br />
     *
     * Fail-open when the grid cannot be sized (no data, no price, no exchange
     * info): that is the behaviour before this check existed.
     *
     * @returns {boolean} true when the start was refused and the bot stopped
     */
    async refuseStartBelowMinimumBudget(): Promise<boolean> {
      if (!this.data || !this.initialGrid) {
        return false
      }
      const { pair, budget, levels } = this.data.settings
      const lastPrice = await this.getLatestPrice(pair)
      if (lastPrice === 0) {
        return false
      }
      await this.generateCurrentGrids(
        lastPrice,
        !this.isShort ? OrderSideEnum.buy : OrderSideEnum.sell,
        true,
        false,
        true,
      )
      const sizing = this.lastGridSizing
      if (!sizing) {
        return false
      }
      const verdict = gridBudgetVerdict({
        budget: +budget,
        wanted: sizing.wanted,
        minimum: sizing.minimum,
      })
      if (!verdict.refuse) {
        return false
      }
      const ed = await this.getExchangeInfo(pair)
      this.handleErrors(
        gridBudgetRefusalMessage({
          budget: +budget,
          minimumBudget: verdict.minimumBudget,
          asset: (this.coinm ? ed?.baseAsset.name : ed?.quoteAsset.name) ?? '',
          levels: +levels,
          pair,
        }),
        'start',
      )
      this.serviceRestart = false
      this.finishLoad = true
      await this.stop()
      return true
    }
    /**
     * Get qty to initial swap<br />
     *
     * Get latest price using {@link BotHelper#getLatestPrice}<br />
     *
     * Generate current grids for {@link BotHelper#generateCurrentGrids}. Using {@link BotHelper#all} to count for all or current orders<br />
     *
     * Count all needee base amount for current grids and comission<br />
     *
     * Reset {@link BotHelper#grids} that was set after {@link BotHelper#generateCurrentGrids} executed
     *
     * @returns {Promise<number>} qty to initial swap
     */
    async getQtyToSwap(): Promise<number> {
      this.handleLog('Get qty to swap start')
      const _id = this.startMethod('getQtyToSwap')
      if (!this.data) {
        this.endMethod(_id)
        return 0
      }
      const { pair } = this.data.settings
      const fee = await this.getUserFee(pair)
      if (!fee) {
        this.endMethod(_id)
        return 0
      }
      if (
        [BuyTypeEnum.diff, BuyTypeEnum.sellDiff].includes(this.swapType) &&
        this.swapOrderQty !== 0
      ) {
        this.endMethod(_id)
        return this.math.round(
          Math.abs(this.swapOrderQty),
          await this.baseAssetPrecision(pair),
        )
      }
      let testGrids = false
      const lastPrice = await this.getLatestPrice(pair)
      const all =
        this.futuresStrategy !== FuturesStrategyEnum.neutral ||
        this.swapType === BuyTypeEnum.all ||
        (this.swapType === BuyTypeEnum.X &&
          !isNaN(this.swapSellCount) &&
          this.swapSellCount > 0)
      const oldGrids = await this.generateCurrentGrids(
        lastPrice,
        !this.isShort ? OrderSideEnum.buy : OrderSideEnum.sell,
        all,
        false,
        true,
      )
      const useMaxGrids =
        !this.futures &&
        ((this.data.settings.strategy === StrategyEnum.long &&
          this.data.settings.profitCurrency === 'base' &&
          oldGrids?.filter((g) => g.side === OrderSideEnum.sell).length) ||
          (this.data.settings.strategy === StrategyEnum.short &&
            this.data.settings.profitCurrency === 'quote' &&
            oldGrids?.filter((g) => g.side === OrderSideEnum.buy).length))

      if (lastPrice !== 0) {
        await this.generateCurrentGrids(
          useMaxGrids
            ? this.data.settings.strategy !== StrategyEnum.short
              ? +this.data.settings.topPrice * 1.1
              : +this.data.settings.lowPrice * 0.9
            : lastPrice,
          !this.isShort ? OrderSideEnum.buy : OrderSideEnum.sell,
          all,
        )
        if (useMaxGrids) {
          this.grids = [...(this.grids ?? [])]
            .sort((a, b) =>
              !this.isShort ? b.price - a.price : a.price - b.price,
            )
            .slice(
              0,
              !this.isShort
                ? oldGrids?.filter((g) => g.side === OrderSideEnum.sell).length
                : oldGrids?.filter((g) => g.side === OrderSideEnum.buy).length,
            )
        }
        testGrids = true
      }
      const res = this.grids
        ?.filter((g) =>
          useMaxGrids
            ? true
            : !this.isShort
              ? g.side === OrderSideEnum.sell
              : g.side === OrderSideEnum.buy,
        )
        .slice(
          0,
          this.futuresStrategy !== FuturesStrategyEnum.neutral
            ? (this.grids?.length ?? 1)
            : !isNaN(this.swapSellCount) &&
                this.swapSellCount > 0 &&
                this.swapType === BuyTypeEnum.X
              ? this.swapSellCount
              : (this.grids?.length ?? 1),
        )
        .reduce(
          (acc, grid) => {
            if (
              (useMaxGrids ||
                (grid.side &&
                  (!this.isShort
                    ? grid.side === OrderSideEnum.sell
                    : grid.side === OrderSideEnum.buy))) &&
              grid.qty
            ) {
              return {
                qty:
                  acc.qty +
                  grid.qty *
                    (this.futures ? 1 : !this.isShort ? 1 : grid.price),
                com: acc.com + grid.qty * fee.maker,
              }
            }
            return acc
          },
          { qty: 0, com: 0 } as { qty: number; com: number },
        ) || { qty: 0, com: 0 }
      const total = this.math.round(
        res.qty / (this.futures ? 1 : !this.isShort ? 1 : lastPrice) +
          (this.futures || this.data.settings.feeOrder ? 0 : res.com),
        await this.baseAssetPrecision(pair),
        false,
        true,
      )
      this.handleLog(`Swap qty - ${total}`)
      if (testGrids) {
        this.grids = null
      }
      this.handleLog('Get qty to swap end')
      this.endMethod(_id)
      return total
    }
    /**
     * Opening swap for a directional futures grid (LONG/SHORT strategy).
     *
     * An explicit `diff`/`sellDiff` amount is used as given. Otherwise the
     * swap is the reduce-side ladder minus the position already held, so a
     * budget increase that re-sized the levels buys the missing position and
     * a position that already covers the ladder buys nothing. A remainder
     * below the venue minimum is not topped up to the minimum when a position
     * is already held.
     */
    private async getFuturesTopUp(
      pair: string,
      minAmount: number,
    ): Promise<{ qty: number; explicit: boolean }> {
      const explicit =
        [BuyTypeEnum.diff, BuyTypeEnum.sellDiff].includes(this.swapType) &&
        this.swapOrderQty !== 0
      const required = await this.getQtyToSwap()
      if (explicit || !this.data) {
        return { qty: required, explicit }
      }
      const { position } = this.data
      const held =
        position.side ===
        (this.futuresStrategy === FuturesStrategyEnum.short
          ? PositionSide.SHORT
          : PositionSide.LONG)
          ? +position.qty || 0
          : 0
      if (held <= 0) {
        return { qty: required, explicit }
      }
      const qty = this.math.round(
        required - held,
        await this.baseAssetPrecision(pair),
      )
      this.handleLog(
        `Futures position ${held}, reduce-side levels ${required}, top up ${Math.max(qty, 0)}`,
      )
      if (qty <= 0) {
        return { qty: 0, explicit }
      }
      const price = await this.getLatestPrice(pair)
      if (!price || price * qty < minAmount) {
        return { qty: 0, explicit }
      }
      return { qty, explicit }
    }
    /**
     * Process filled swap
     */
    async processFilledSwap(order: Order) {
      // Keep the in-memory swap order in step with the fill. Until a restart
      // reloaded it from the database it stayed NEW, so stopping the bot tried
      // to cancel a swap that had already filled, and grid trailing treated
      // the start-up swap as still in flight.
      // A bot has one start-up swap; every caller passes that order filled.
      if (this.swapAssetData) {
        this.swapAssetData = {
          ...this.swapAssetData,
          status: 'FILLED',
          executedQty: order.executedQty ?? this.swapAssetData.executedQty,
        }
      }
      if (!this.swapLock) {
        this.swapLock = true
        this.handleLog('Swap order status FILLED, run limitOrders()')
        await this.generateInitialBalances(parseFloat(order.price))
        await this.calculatePosition(order)
        if (this.data?.gridLiveAnchor) {
          await this.saveGridLiveAnchor(null)
        }
        this.limitOrders(this.botId, OrderSideEnum.buy, +order.price)
      }
    }
    private updateProgress(progress?: BotSchema['progress']) {
      if (this.data) {
        this.data.progress = progress
        this.updateData({ progress: progress ?? null })
        this.emit('bot settings update', { progress: progress ?? null })
      }
    }
    /**
     * Swap base asset to quoted asset to start the work<br />
     *
     * Call {@link BotHelper#getQtyToSwap} to get qty needed for grids, that supposted to be placed<br />
     *
     * If {@link BotHelper#orders} not empty - filter for {@link BotHelper#orderStatuses} and sum total base used<br />
     *
     * Get final qty. Subtract already in bot orders qty and already in user balance from all qty needed to swap<br />
     *
     * If final qty > 0 - request latest price using {@link BotHelper#getLatestPrice}<br />
     *
     * If qty * price < exchange min amount - use exchange min amount<br />
     *
     * Check if user has enough quote balance. If not return error<br />
     *
     * Place MARKET order. Save order to {@link BotHelper#swapAssetData} and DB orders collection<br />
     *
     * If not set bot initial price and initial balances, means first run, save this data to {@link BotHelper#data} and bot collection <br />
     *
     * If final qty < 0 - request latest price using {@link BotHelper#getLatestPrice} and use this price as initial bot price and calculate initial balances based on this price. Save to {@link BotHelper#swapAssetData} only property status: 'FILLED'<br />
     *
     * Run {@link BotHelper#limitOrders} to place working orders for bot<br />
     */
    async swapAssets(): Promise<void> {
      const _id = this.startMethod('swapAssets')
      const run = this.loadRun ?? 0
      if (this.swapAssetsStarted) {
        this.handleLog('Swap assets already in progress')
        this.endMethod(_id)
        return
      }
      this.swapAssetsStarted = true
      this.handleLog('Swap assets start')
      if (!this.data) {
        this.endMethod(_id)
        return
      }
      const { pair } = this.data.settings
      const fee = await this.getUserFee(pair)
      const ed = await this.getExchangeInfo(pair)
      if (this.data && this.exchange && fee && ed) {
        // A directional futures grid's reduce-side levels are reduce-only, so
        // they can only fill against the position. Size the opening swap to
        // the part of those levels the position does not already cover: the
        // whole ladder on a first start, the shortfall after a budget
        // increase re-sized the levels, nothing when the position covers it.
        const futuresTopUp =
          !this.restart &&
          this.futures &&
          this.futuresStrategy !== FuturesStrategyEnum.neutral
            ? await this.getFuturesTopUp(pair, ed.quoteAsset.minAmount)
            : null
        if (
          !this.restart &&
          (futuresTopUp
            ? futuresTopUp.qty > 0
            : !this.futures && this.swapType !== BuyTypeEnum.proceed)
        ) {
          const qtyToSwap = futuresTopUp
            ? futuresTopUp.qty
            : await this.getQtyToSwap()
          this.handleLog('Get qty to swap')
          const inOrders = futuresTopUp
            ? 0
            : this.getOrdersByStatusAndDealId({
                defaultStatuses: true,
              })
                .filter((o) =>
                  !this.isShort
                    ? o.side === OrderSideEnum.sell
                    : o.side === OrderSideEnum.buy,
                )
                .reduce((acc, v) => (acc += parseFloat(v.origQty)), 0)

          let exactQtyToSwap = this.math.round(
            this.swapType === BuyTypeEnum.sellDiff
              ? qtyToSwap - inOrders
              : (qtyToSwap - inOrders) / (1 - (this.futures ? 0 : fee.maker)),
            await this.baseAssetPrecision(pair),
            this.futures ? undefined : false,
            this.futures ? undefined : true,
          )
          if (exactQtyToSwap && exactQtyToSwap > 0) {
            const priceRequest = await this.getLatestPrice(pair)
            if (priceRequest === 0) {
              this.sendEndProcess()
              this.handleDebug('Get latest price. Latest price = 0. swapAssets')
              this.endMethod(_id)
              return
            }
            const price = priceRequest
            if (price * exactQtyToSwap < ed.quoteAsset.minAmount) {
              exactQtyToSwap = this.math.round(
                (ed.quoteAsset.minAmount / price) * 1.005,
                await this.baseAssetPrecision(pair),
                false,
                true,
              )
            }

            const swapSide =
              this.swapType === BuyTypeEnum.sellDiff &&
              (!futuresTopUp || futuresTopUp.explicit)
                ? !this.isShort
                  ? OrderSideEnum.sell
                  : OrderSideEnum.buy
                : !this.isShort
                  ? OrderSideEnum.buy
                  : OrderSideEnum.sell
            const bybit =
              this.data.exchange === ExchangeEnum.bybit &&
              swapSide === OrderSideEnum.buy
            if (bybit) {
              exactQtyToSwap = this.math.round(
                exactQtyToSwap * 1.005,
                await this.baseAssetPrecision(pair),
                true,
              )
            }
            this.handleLog(`Exact qty to swap - ${exactQtyToSwap}`)
            const balances = await this.checkAssets(true)
            const row = this.futures
              ? this.coinm
                ? balances?.get(ed.baseAsset.name)
                : balances?.get(ed.quoteAsset.name)
              : swapSide === OrderSideEnum.buy
                ? balances?.get(ed.quoteAsset.name)
                : balances?.get(ed.baseAsset.name)
            // Spec 520: the wallet this pair trades from. Unreadable leaves
            // `free` unknown, as an unreadable account does.
            const balance = row && balanceForSymbol(row, pair)
            const base = exactQtyToSwap
            const quote = price * exactQtyToSwap
            const required = this.futures
              ? this.coinm
                ? base
                : quote
              : swapSide === OrderSideEnum.buy
                ? quote
                : base

            let free = balance?.free ?? Infinity
            if (this.futures && required / this.currentLeverage > free) {
              // Pooled collateral (Kraken flex, Bitget Unified multi_assets)
              // margins from coins the per-asset figure does not count.
              free = await this.pooledMarginOrKeep(
                ed.quoteAsset.name,
                free,
                price,
              )
            }
            if (
              required / this.currentLeverage > free &&
              !this.data.settings.skipBalanceCheck
            ) {
              this.sendEndProcess()
              this.endMethod(_id)
              return this.handleErrors(
                `Not enough quote to place swap order. Your balance ${
                  balance?.free
                }, required amount is ${this.math.round(
                  !this.isShort ? price * exactQtyToSwap : exactQtyToSwap,
                  !this.isShort
                    ? ed?.priceAssetPrecision
                    : await this.baseAssetPrecision(ed.pair),
                )}${walletNote(row, pair)}`,
                'swapAssets()',
              )
            }
            if (this.futures && required / this.currentLeverage <= free) {
              this.noteCollateralFunded(
                ed.quoteAsset.name,
                required / this.currentLeverage,
                balance?.free ?? Infinity,
                this.data.settings.pair,
              )
            }
            const swapId = this.getOrderId(`GRID-BO`)
            this.swapAssetData = {
              clientOrderId: swapId,
              status: 'NEW',
              executedQty: '0',
              price: `${this.math.round(price, ed.priceAssetPrecision)}`,
              origPrice: `${price}`,
              cummulativeQuoteQty: `${price * exactQtyToSwap}`,
              orderId: '-1',
              origQty: `${exactQtyToSwap}`,
              side: swapSide,
              symbol: this.data.settings.pair,
              baseAsset: this.data.symbol.baseAsset,
              quoteAsset: this.data.symbol.quoteAsset,
              type: 'MARKET',
              updateTime: new Date().getTime(),
              exchange: this.data.exchange,
              exchangeUUID: this.data.exchangeUUID,
              typeOrder: TypeOrderEnum.swap,
              botId: this.botId,
              userId: this.userId,
              transactTime: new Date().getTime(),
              fills: [],
              positionSide: this.hedge
                ? this.futuresStrategy === FuturesStrategyEnum.long
                  ? PositionSide.LONG
                  : this.futuresStrategy === FuturesStrategyEnum.short
                    ? PositionSide.SHORT
                    : PositionSide.BOTH
                : PositionSide.BOTH,
            }
            const progress = {
              text: BotProgressCodeEnum.placeSwap,
              stage: 0,
              total:
                this.data.settings.useOrderInAdvance &&
                this.data.settings.ordersInAdvance
                  ? this.data.settings.ordersInAdvance
                  : this.data.settings.levels,
              isAllowedToCancel: true,
            }
            this.updateProgress(progress)
            const result = await this.sendOrderToExchange(this.swapAssetData)
            if (
              result &&
              result.clientOrderId !== this.swapAssetData.clientOrderId
            ) {
              this.swapAssetData.clientOrderId = result.clientOrderId
            }
            if (result) {
              this.swapAssetData.orderId = result.orderId
            }
            await sleep(5000)
            if (run === (this.loadRun ?? 0)) {
              this.loadingComplete = true
            }
            if (result && result.status === 'FILLED') {
              this.processFilledSwap(result)
            }
            if (!result) {
              this.updateProgress()
            }
          }
        } else {
          this.handleLog(`Swap order not needed`)

          if (!this.data.initialPrice) {
            const lastPrice = await this.getLatestPrice(pair)
            if (lastPrice !== 0) {
              this.generateInitialBalances(
                lastPrice,
                InitialPriceFromEnum.start,
              )
            }
          }
          if (this.data.initialPrice && !this.data.workingShift.length) {
            this.generateInitialBalances(
              this.data.initialPrice,
              InitialPriceFromEnum.start,
            )
          }
          //@ts-ignore
          this.swapAssetData = {
            status: 'FILLED',
          }
          if (
            this.lastFilled &&
            this.restart &&
            ((this.data.lastBalanceChange &&
              this.lastFilled.updateTime > this.data.lastBalanceChange) ||
              !this.data.lastBalanceChange)
          ) {
            this.handleDebug(
              `Found last filled order at price ${this.lastFilled.price}, side ${
                this.lastFilled.side
              }, qty ${this.lastFilled.origQty}, time ${new Date(
                this.lastFilled.updateTime ||
                  this.lastFilled.transactTime ||
                  new Date().getTime(),
              )}`,
            )
          }
          if (!this.lastFilled && this.restart) {
            this.handleDebug(`Not found last filled order`)
          }
          const placed = (e?: unknown) => {
            if (e) {
              this.handleWarn(
                `Cannot place the grid: ${(e as Error)?.message ?? e}`,
              )
            }
            return this.finishLoading(run)
          }
          if (this.serviceRestart) {
            this.ladderRun = run
            this.checkOrders(this.lastFilled && +this.lastFilled.price).then(
              () => placed(),
              placed,
            )
          } else {
            // Not a service restart — the user started or restarted this bot,
            // which is the manual escape hatch from order quarantine.
            await this.clearAllOrderQuarantine('bot started by user')
            const anchor = await this.userStartAnchor()
            if (this.restartProcess && !this.restart) {
              // The edit asked for a new start order: the ladder goes around
              // the live price, not around a fill of the old one.
              this.passQueuedFills()
            }
            this.ladderRun = run
            this.limitOrders(this.botId, anchor.side, anchor.price).then(
              () => placed(),
              placed,
            )
          }
        }
        if (this.data.settings.feeOrder && (this.data.feeBalance ?? 0) <= 0) {
          await this.placeFeeOrder(
            this.botId,
            this.swapAssetData?.clientOrderId ?? 'swap order',
          )
        }
      }
      this.endMethod(_id)
      this.handleLog('Swap assets end')
    }
    /**
     * Whether a price can be one of the current grid's order prices: inside
     * low..top widened by the sell displacement, with a small rounding margin.
     */
    private isPriceOnCurrentGrid(price: number) {
      if (!this.data || !price || isNaN(price)) {
        return false
      }
      const { lowPrice, topPrice, sellDisplacement } = this.data.settings
      const margin = (1 + (sellDisplacement || 0)) * 1.001
      return price >= lowPrice / margin && price <= topPrice * margin
    }
    /**
     * Generate initial grids<br />
     *
     * Get bot settings: top price, low price, levels, sell displacement, grid type<br />
     *
     * Calculate buy and sell prices for all grids from low price to top price
     */
    async generateGrids() {
      this.handleDebug('Generate base grids start')

      this.initialGrid = this.data
        ? await this.generateBasicGrids({
            pair: this.data.settings.pair,
            lowPrice: this.data.settings.lowPrice,
            topPrice: this.data.settings.topPrice,
            levels: this.data.settings.levels,
            sellDisplacement: this.data.settings.sellDisplacement,
            gridType: this.data.settings.gridType,
          })
        : null
      this.handleDebug('Generate base grids end')
    }
    /**
     * Generate current grids<br />
     *
     * Get initial grids<br />
     *
     * Fill them with calculated qty and genereated ids from {@link BotHelper#id}<br />
     *
     * Remove nearest grid to current price, if not set noslice paramater<br />
     *
     * If return grid paramter is set to true returns grids
     *
     * Set current value of {@link BotHelper#grids} set it to {@link BotHelper#prevGrids}<br />
     *
     * If not set all paramater to true - find closest grids for current price {@link BotHelper#findClosestGrids}<br />
     *
     * Set newly created data to {@link BotHelper#grids}
     *
     * @param {number} lastPrice price to calculate grid from
     * @param {boolean} [all] not execute find closest grids. Default = false
     * @param {boolean} [noslice] not remove nearest grid to current price. Default = false
     * @param {boolean} [returnGrid] return grid, not set them to {@link BotHelper#grids}. Default = false
     * @returns {void | Grid[]} return grid if set returnGrid parameter
     */
    async generateCurrentGrids(
      _lastPrice: number,
      _side: OrderSideEnum,
      all?: boolean,
      noslice?: boolean,
    ): Promise<void>
    async generateCurrentGrids(
      _lastPrice: number,
      _side: OrderSideEnum,
      all?: boolean,
      noslice?: boolean,
      returnGrid?: boolean,
    ): Promise<Grid[]>
    async generateCurrentGrids(
      _lastPrice: number,
      _side: OrderSideEnum,
      all = false,
      noslice = false,
      returnGrid = false,
    ): Promise<void | Grid[]> {
      if (!this.data) {
        return
      }
      const {
        pair,
        lowPrice,
        topPrice,
        levels,
        updatedBudget,
        budget,
        useOrderInAdvance,
        ordersInAdvance,
        profitCurrency,
        orderFixedIn,
      } = this.data.settings
      const result = await this.generateGridsOnPrice(
        {
          pair,
          initialGrids: this.initialGrid,
          lowPrice: +lowPrice,
          topPrice: +topPrice,
          levels: +levels,
          updatedBudget,
          _budget: +budget,
          _lastPrice,
          _initialPriceStart: this.data.initialPriceStart,
          _side,
          noslice,
          all,
          ordersInAdvance,
          useOrderInAdvance,
          profitCurrency,
          orderFixedIn,
        },
        undefined,
        this.data.settings.newBalance,
        this.feeOrder,
      )
      if (result) {
        if (returnGrid) {
          return result
        }
        this.prevGrids = this.grids
        this.grids = result
      }

      return []
    }
    /**
     * Count bot balances<br />
     *
     * Get used values from placed orders, that not filled yet, eg. New, Partially filled<br />
     *
     * To get total required values use {@link BotHelper#generateCurrentGrids} and set all flag<br />
     *
     * Set data to {@link BotHelper#data}, save to db, emit them using {@link BotHelper#ioUpdate}
     *
     * @param {number} latestPrice latest price to calculate balances for
     *
     */
    private async countBalances(latestPrice: number) {
      let totalBase = 0
      let totalQuote = 0
      let usedBase = 0
      let usedQuote = 0
      if (this.orders && this.orders.size > 0) {
        this.getOrdersByStatusAndDealId({ defaultStatuses: true }).map((o) => {
          let q = +o.origQty
          let p = +o.price
          if (isNaN(q) || !isFinite(q)) {
            q = 0
          }
          if (isNaN(p) || !isFinite(p)) {
            p = 0
          }
          if (this.futures) {
            if (this.coinm) {
              usedBase += q
            } else {
              usedQuote += q * p
            }
          } else {
            if (o.side === OrderSideEnum.sell) {
              usedBase += q
            } else {
              usedQuote += q * p
            }
          }
        })
        const allOrders = await this.generateCurrentGrids(
          latestPrice,
          OrderSideEnum.buy,
          true,
          false,
          true,
        )
        if (allOrders) {
          allOrders.map((o) => {
            if (this.futures) {
              if (this.coinm) {
                totalBase += o.qty
              } else {
                totalQuote += o.qty * o.price
              }
            } else {
              if (o.side === OrderSideEnum.sell) {
                totalBase += o.qty
              } else {
                totalQuote += o.qty * o.price
              }
            }
          })
        }
      }

      const assets = {
        used: {
          base: this.math.round(usedBase / this.currentLeverage, 10),
          quote: this.math.round(usedQuote / this.currentLeverage, 10),
        },
        required: {
          base: this.math.round(totalBase / this.currentLeverage, 10),
          quote: this.math.round(totalQuote / this.currentLeverage, 10),
        },
      }
      this.updateData({ assets })
      this.emit('bot settings update', { assets })
    }
    /**
     * Update order information previously return as 'unknown order' error <br />
     *
     * If order status = FILLED - run {@link BotHelper#createTransaction}
     *
     * @param {string} id id of the order that needed to find
     */
    private async handleUnknownOrder(order: Order): Promise<void> {
      if (order && order.status === 'FILLED') {
        if (this.sweptFills) {
          this.sweptFills.set(order.clientOrderId, order)
          return
        }
        this.processFilledOrder(order, order.updateTime)
        // Spec 445: a cancelled partial's price is not an anchor.
        if (
          this.restart &&
          !this.swapAssetData &&
          !this.isPromotedCancel(order)
        ) {
          if (this.lastFilled) {
            if (
              this.lastFilled.side === order.side &&
              order.side === 'BUY' &&
              +order.origPrice < +this.lastFilled.origPrice
            ) {
              this.lastFilled = order
            } else if (
              this.lastFilled.side === order.side &&
              order.side === 'SELL' &&
              +order.origPrice > +this.lastFilled.origPrice
            ) {
              this.lastFilled = order
            } else if (this.lastFilled.side !== order.side) {
              this.lastFilled = order
            }
          } else if (!this.lastFilled) {
            this.lastFilled = order
          }
        }
      }
    }
    /**
     * Spec 535. Takes the old ladder down on a full restart. A fill it finds is
     * newer than the one the bot remembers, so the next ladder is placed from
     * it; placed from the older one, the same order would go out again. The
     * fills are booked whether or not the sweep got through.
     */
    private async sweepForRestart() {
      const swept: Map<string, Order> = new Map()
      this.sweptFills = swept
      try {
        await this.cancelAllOrder()
      } finally {
        this.sweptFills = null
        this.settleSweptFills([...swept.values()])
      }
    }
    private settleSweptFills(swept: Order[]) {
      // The user stream is already open and may have reported some of them.
      const fills = [
        ...new Map(
          [...(this.filledWhileLoading?.values() ?? []), ...swept].map((o) => [
            o.clientOrderId,
            o,
          ]),
        ).values(),
      ].filter((o) => o.typeOrder === TypeOrderEnum.regular)
      const anchor = sweptAnchorFill(fills, this.lastFilled, (o) =>
        this.isPromotedCancel(o),
      )
      if (anchor) {
        // The level, not the average price it executed at.
        this.lastFilled = { ...anchor, price: anchor.origPrice }
        this.handleLog(
          `Order ${anchor.clientOrderId} filled during restart, place grid from ${anchor.side} ${anchor.origPrice}`,
        )
      }
      this.ladderPassedFills = new Map(
        fills.map((o) => [o.clientOrderId, false]),
      )
      for (const o of swept) {
        this.processFilledOrder(o, o.updateTime)
      }
    }
    /** Check orders after socket reconnect */
    async checkOrdersAfterReconnect(_botId: string) {
      if (!this.shouldProceed()) {
        this.handleLog(this.notProceedMessage('orders check after reconnect'))
        return
      }
      if (this.blockCheck) {
        return
      }
      if (this.serviceRestart) {
        return
      }
      const _id = this.startMethod('checkOrdersAfterReconnect')
      this.blockCheck = true
      try {
        this.handleLog('Check order after user stream reconnect')
        await this.spreadReconcileStart()
        const filledOrders: Order[] = []
        // See the DCA copy: aggregated at the end, and retried before it counts.
        const unresolved: string[] = []
        // Attempts actually spent on the orders in `unresolved` — the warn used
        // to print the budget constant instead, which reads as a retry storm
        // when the ladder in fact stopped on its first answer (#676).
        let unresolvedLookupAttempts = 0
        const toCheck = this.getOrdersByStatusAndDealId({
          defaultStatuses: true,
        })
        await this.primeReconcileBatch(toCheck)
        for (const [i, o] of toCheck.entries()) {
          let attemptsForOrder = 0
          const getOrder = await this.getOrderForReconcile(o, {
            pace: true,
            onAttempts: (n) => (attemptsForOrder = n),
          })
          // See the DCA copy: a `-1` order the venue says it does not have is
          // retired, not reported unresolved. Placing it again is left to the
          // restart check, whose grid diff finds the empty level, exactly as
          // for an order that check retires itself. Spec 306.
          if (
            isDefinitiveOrderNotFound(getOrder, this.data?.exchange) &&
            this.retireNeverPlacedOrder(o, `${getOrder?.reason}`)
          ) {
            continue
          }
          if (!getOrder || !getOrder.data) {
            unresolved.push(o.clientOrderId)
            unresolvedLookupAttempts += attemptsForOrder
            // Spec 237: the key may not read orders, so every remaining lookup
            // would be refused the same way. Leave them unread, untouched.
            if (isKeyPermissionRefusal(getOrder?.reason)) {
              const rest = toCheck.slice(i + 1)
              unresolved.push(...rest.map((r) => r.clientOrderId))
              this.handleWarn(
                `Reconcile stopped after a key refusal (${getOrder?.reason}); ${rest.length} order(s) not asked`,
              )
              break
            }
            continue
          }
          if (getOrder.status === StatusEnum.notok) {
            this.handleWarn(`Cannot get order ${getOrder.reason}`)
            continue
          }
          const mergedOrder = await this.mergeCommonOrderWithOrder(
            getOrder.data,
            o,
          )
          if (mergedOrder.status !== o.status) {
            this.emit('bot update', mergedOrder)
            this.deleteOrder(mergedOrder.clientOrderId)
            if (mergedOrder.status !== 'CANCELED') {
              this.setOrder(mergedOrder)
            }
            this.handleDebug(
              `${mergedOrder.typeOrder} order ${mergedOrder.clientOrderId} is ${mergedOrder.status}.`,
            )
            this.updateOrderOnDb(mergedOrder)
            if (mergedOrder.status === 'FILLED') {
              filledOrders.push(mergedOrder)
            }
          } else {
            this.handleDebug(
              `${mergedOrder.typeOrder} order ${mergedOrder.clientOrderId} not changed.`,
            )
          }
        }
        if (unresolved.length) {
          this.handleWarn(
            reconcileUnresolvedWarn(unresolved, unresolvedLookupAttempts),
          )
        }
        // Spec 445: a cancelled partial is booked but never the anchor.
        // Replayed newest first, as before.
        filledOrders.sort((a, b) => b.updateTime - a.updateTime)
        const lastFilled = newestAnchorFill(filledOrders, (o) =>
          this.isPromotedCancel(o),
        )
        if (filledOrders.length && this.reconcileViaSweep) {
          // Greppable health signal: the periodic sweep (not a reconnect)
          // caught order fills the user stream had dropped.
          this.handleLog(
            `reconcile-sweep caught ${filledOrders.length} missed fill(s)`,
          )
          this.recordReconcileSweepCatch(filledOrders.length)
        }
        if (lastFilled) {
          this.handleDebug(
            `Rebuilding grid after ${lastFilled.clientOrderId}, ${lastFilled.side}, base: ${lastFilled.executedQty}, quote: ${lastFilled.cummulativeQuoteQty}, price: ${lastFilled.price}`,
          )
        }
        for (const o of filledOrders) {
          this.processFilledOrder(
            o,
            o.updateTime,
            o.clientOrderId !== lastFilled?.clientOrderId,
          )
        }
      } catch (e) {
        // Never leave blockCheck stuck on a throw — a wedged blockCheck silently
        // freezes all future order checks for this bot (root cause of the
        // user-stream-reconnect stall, community thread 4863).
        this.handleWarn(
          `Check orders after reconnect failed: ${(e as Error).message}`,
        )
      } finally {
        this.reconcileBatch = null
        this.blockCheck = false
        this.endMethod(_id)
      }
    }
    /** Check orders after service restart */
    private async checkOrders(_lastPrice?: number | null) {
      if (!this.shouldProceed()) {
        this.handleLog(this.notProceedMessage('orders check'))
        return
      }
      if (this.blockCheck) {
        return
      }
      const _id = this.startMethod('checkOrders')
      this.blockCheck = true
      this.beginOrderCheckRun()
      try {
        if (this.serviceRestart) {
          if (!this.data) {
            this.blockCheck = false
            this.endMethod(_id)
            return
          }

          const { pair } = this.data.settings
          const ed = await this.getExchangeInfo(pair)
          if (!ed) {
            this.blockCheck = false
            this.endMethod(_id)
            return
          }
          const activeTPSLOrder = this.getOrdersByStatusAndDealId({
            defaultStatuses: true,
          }).find((o) => o.typeOrder === TypeOrderEnum.stop)
          if (activeTPSLOrder) {
            const tpslOrderData = await this.getOrder(
              activeTPSLOrder.clientOrderId,
              pair,
              true,
            )
            if (!tpslOrderData || !tpslOrderData.data) {
              this.handleWarn(
                `Not enough data to get order ${activeTPSLOrder.clientOrderId}${
                  tpslOrderData?.reason ? `: ${tpslOrderData.reason}` : ''
                }`,
              )
            } else if (tpslOrderData.status === StatusEnum.notok) {
              this.handleWarn(`Cannot get order ${tpslOrderData.reason}`)
            } else {
              const updatedOrder = await this.mergeCommonOrderWithOrder(
                tpslOrderData.data,
                activeTPSLOrder,
              )
              if (updatedOrder.status === 'CANCELED') {
                this.deleteOrder(updatedOrder.clientOrderId)
                this.handleDebug(
                  `TP/SL order ${updatedOrder.clientOrderId} is CANCELED.`,
                )
                this.restart = false
                this.serviceRestart = false
                this.updateOrderOnDb(updatedOrder)
                this.blockCheck = false
                this.endMethod(_id)
                return this.processSellAtStop(
                  updatedOrder.type === 'MARKET'
                    ? CloseGRIDTypeEnum.closeByMarket
                    : CloseGRIDTypeEnum.closeByLimit,
                )
              } else if (updatedOrder.status === 'FILLED') {
                this.setOrder(updatedOrder)
                this.handleDebug(
                  `TP/SL order ${updatedOrder.clientOrderId} is FILLED.`,
                )
                this.updateOrderOnDb(updatedOrder)
                this.blockCheck = false
                this.endMethod(_id)
                return this.processFilledOrder(
                  updatedOrder,
                  updatedOrder.updateTime,
                )
              } else if (
                updatedOrder.status === 'PARTIALLY_FILLED' &&
                this.futures
              ) {
                // Spec 274: the timers that kept this close going did not
                // survive the restart. Hand it to the close path, which
                // cancels it, books its executed part and closes the rest.
                this.setOrder(updatedOrder)
                this.handleLog(
                  `Close order ${updatedOrder.clientOrderId} is PARTIALLY_FILLED after restart. Settling it and closing the rest of the position`,
                )
                this.restart = false
                this.serviceRestart = false
                this.updateOrderOnDb(updatedOrder)
                this.blockCheck = false
                this.endMethod(_id)
                return this.processSellAtStop(
                  updatedOrder.type === 'MARKET'
                    ? CloseGRIDTypeEnum.closeByMarket
                    : CloseGRIDTypeEnum.closeByLimit,
                )
              } else if (
                updatedOrder.status === 'PARTIALLY_FILLED' &&
                activeTPSLOrder.status === 'NEW'
              ) {
                this.setOrder(updatedOrder)
                this.handleDebug(
                  `TP/SL order ${updatedOrder.clientOrderId} is PARTIALLY_FILLED.`,
                )
                this.blockCheck = false
                this.endMethod(_id)
                return this.updateOrderOnDb(updatedOrder)
              } else {
                this.handleDebug(
                  `TP/SL order not changed ${updatedOrder.clientOrderId}`,
                )
              }
            }
          }
          const activeSwapOrder = this.getOrdersByStatusAndDealId({
            defaultStatuses: true,
          }).find((o) => o.typeOrder === TypeOrderEnum.swap)
          if (activeSwapOrder) {
            const swapData = await this.getOrder(
              activeSwapOrder.clientOrderId,
              pair,
              true,
            )
            if (!swapData || !swapData.data) {
              this.handleWarn(
                `Not enough data to get order ${activeSwapOrder.clientOrderId}${
                  swapData?.reason ? `: ${swapData.reason}` : ''
                }`,
              )
            } else if (swapData.status === StatusEnum.notok) {
              this.handleWarn(`Cannot get order ${swapData.reason}`)
            } else {
              const updatedOrder = await this.mergeCommonOrderWithOrder(
                swapData.data,
                activeSwapOrder,
              )
              if (updatedOrder.status === 'CANCELED') {
                this.swapAssetData = null
                this.handleDebug(
                  `Swap order ${updatedOrder.clientOrderId} is CANCELED.`,
                )
                this.restart = false
                this.serviceRestart = false
                this.updateOrderOnDb(updatedOrder)
                this.blockCheck = false
                this.endMethod(_id)
                return this.swapAssets()
              } else if (updatedOrder.status === 'FILLED') {
                this.swapAssetData = updatedOrder
                this.handleDebug(
                  `Swap order ${updatedOrder.clientOrderId} is FILLED.`,
                )
                this.updateOrderOnDb(updatedOrder)
                this.blockCheck = false
                this.endMethod(_id)
                return this.processFilledSwap(updatedOrder)
              } else if (
                updatedOrder.status === 'PARTIALLY_FILLED' &&
                activeSwapOrder.status === 'NEW'
              ) {
                this.swapAssetData = updatedOrder
                this.handleDebug(
                  `Swap order ${updatedOrder.clientOrderId} is PARTIALLY_FILLED.`,
                )
                this.blockCheck = false
                this.endMethod(_id)
                return this.updateOrderOnDb(updatedOrder)
              } else {
                this.handleDebug(
                  `Swap order not changed ${updatedOrder.clientOrderId}`,
                )
              }
            }
          }
          const moved = this.ladderAnchorSinceFill()
          const unplaced = !moved && this.ladderUnplaced()
          let lastPrice = moved?.price ?? (unplaced ? undefined : _lastPrice)
          if (!lastPrice) {
            lastPrice = await this.getLatestPrice(pair)
          }
          if (unplaced && lastPrice) {
            await this.saveLivePriceAnchor(lastPrice)
          }
          if (lastPrice) {
            await this.generateCurrentGrids(
              lastPrice,
              moved
                ? moved.side
                : !unplaced && this.lastFilled?.side
                  ? this.lastFilled.side === 'BUY'
                    ? OrderSideEnum.buy
                    : OrderSideEnum.sell
                  : OrderSideEnum.buy,
            )

            const activeRegularOrders = this.getOrdersByStatusAndDealId({
              defaultStatuses: true,
            }).filter((o) => o.typeOrder === TypeOrderEnum.regular)

            const canceledOrders: Order[] = []
            const filledOrders: Order[] = []
            const partiallyFilledOrders: Order[] = []
            let newOrders: Grid[] = []
            const diff = this.findDiff(
              this.grids,
              activeRegularOrders.map((o) => this.mapOrderToGrid(o, false)),
              true,
            )
            if (diff.new.length > 0) {
              newOrders = diff.new
            }
            if (diff.cancel.length > 0) {
              for (const c of diff.cancel) {
                await this.cancelGridOnExchange(c)
              }
            }
            // Armed here rather than at the top of the method: everything
            // above probes at most one order, this loop is the only unbounded
            // one, and scoping it this tightly keeps every early return above
            // free of teardown.
            this.beginRestartProbeBudget()
            for (const o of activeRegularOrders.filter(
              (ao) =>
                !diff.cancel
                  .map((c) => c.newClientOrderId)
                  .includes(ao.clientOrderId),
            )) {
              if (this.isOrderQuarantined(o)) continue
              if (this.restartProbeExhausted()) continue
              // Bounded retry on a transient, as the reconnect pass already
              // does — a single-shot probe here reads one lookup blip as the
              // venue's answer and skips the order for the whole restart
              // (see `isDefinitiveOrderNotFound`).
              const exchangeData = await this.getOrderForReconcile(o, {
                fromCache: true,
                symbol: pair,
                pace: true,
              })
              if (isReconcileDeferred(exchangeData)) {
                // Left for a later pass; counted in the probe summary.
              } else if (
                isDefinitiveOrderNotFound(exchangeData, this.data?.exchange)
              ) {
                this.handleWarn(
                  `Order ${o.clientOrderId} not found on exchange: ${exchangeData?.reason}`,
                )
                this.noteOrderNotFound(o, `${exchangeData?.reason}`)
              } else if (!exchangeData || !exchangeData.data) {
                this.handleWarn(
                  `Not enough data to get order ${o.clientOrderId}${
                    exchangeData?.reason ? `: ${exchangeData.reason}` : ''
                  }`,
                )
              } else {
                if (exchangeData.status === StatusEnum.notok) {
                  this.handleWarn(`Cannot get order ${exchangeData.reason}`)
                } else {
                  this.clearOrderStrikes(o)
                  const updatedOrder = await this.mergeCommonOrderWithOrder(
                    exchangeData.data,
                    o,
                  )
                  if (updatedOrder.status === 'CANCELED') {
                    this.emit('bot update', updatedOrder)
                    this.deleteOrder(updatedOrder.clientOrderId)
                    this.handleDebug(
                      `Order ${updatedOrder.clientOrderId} is CANCELED.`,
                    )
                    this.updateOrderOnDb(updatedOrder)
                    // Spec 420: what it executed before the cancel moved the
                    // position, so book it before deciding what to put back.
                    if (
                      this.futures &&
                      updatedOrder.typeOrder === TypeOrderEnum.regular &&
                      isPositionFill(updatedOrder)
                    ) {
                      this.handleLog(
                        `Order ${updatedOrder.clientOrderId} was cancelled after executing ${updatedOrder.executedQty} of ${updatedOrder.origQty}, booking the executed part into the position`,
                      )
                      await this.bookPartialFill(updatedOrder)
                    }
                    canceledOrders.push(o)
                  } else if (updatedOrder.status === 'FILLED') {
                    this.emit('bot update', updatedOrder)
                    this.deleteOrder(updatedOrder.clientOrderId)
                    if (this.data?.settings.profitCurrency === 'base') {
                      this.setOrder(updatedOrder)
                    }
                    this.handleDebug(
                      `Order ${updatedOrder.clientOrderId} is FILLED.`,
                    )
                    this.updateOrderOnDb(updatedOrder)
                    filledOrders.push(updatedOrder)
                  } else if (
                    o.status === 'NEW' &&
                    updatedOrder.status === 'PARTIALLY_FILLED'
                  ) {
                    this.emit('bot update', updatedOrder)
                    this.setOrder(updatedOrder)
                    this.handleDebug(
                      `Order ${updatedOrder.clientOrderId} is PARTIALLY_FILLED.`,
                    )
                    this.updateOrderOnDb(updatedOrder)
                    partiallyFilledOrders.push(o)
                  } else {
                    this.handleDebug(
                      `Regular order not changed ${updatedOrder.clientOrderId}`,
                    )
                  }
                }
              }
            }
            this.endRestartProbeBudget('checkOrders')
            this.endOrderCheckRun()
            if (filledOrders.length > 0) {
              // Spec 445: a cancelled partial is booked but never the anchor.
              // Replayed newest first, as before.
              filledOrders.sort((a, b) => b.updateTime - a.updateTime)
              const lastFilled = newestAnchorFill(filledOrders, (o) =>
                this.isPromotedCancel(o),
              )
              if (lastFilled) {
                this.handleDebug(
                  `Rebuilding grid after ${lastFilled.clientOrderId}, ${lastFilled.side}, base: ${lastFilled.executedQty}, quote: ${lastFilled.cummulativeQuoteQty}, price: ${lastFilled.price}`,
                )
              }
              for (const o of filledOrders) {
                this.processFilledOrder(
                  o,
                  o.updateTime,
                  o.clientOrderId !== lastFilled?.clientOrderId,
                )
              }
            }
            const recovered = await this.processUnbookedFills(filledOrders)
            for (const o of canceledOrders) {
              const level = this.mapOrderToGrid(o)
              const overCovers = this.closeLevelOverCovers(level)
              if (overCovers) {
                this.handleLog(
                  `Order ${o.clientOrderId} not sent again: ${overCovers}`,
                )
                continue
              }
              this.handleDebug(
                `Send order again ${o.clientOrderId}, ${o.side}, base: ${
                  o.origQty
                }, quote: ${+o.price * +o.origQty}, price: ${o.price}`,
              )
              await this.processFillDuringPlacement(
                level,
                await this.placeRegularOrder(level, ed),
              )
            }
            for (const g of newOrders) {
              if (
                !this.filledWhileLoading.has(`${g.side}-${g.price}-${g.qty}`) &&
                !recovered.some(
                  (o) => o.side === g.side && +o.origPrice === g.price,
                )
              ) {
                const overCovers = this.closeLevelOverCovers(g)
                if (overCovers) {
                  this.handleLog(
                    `Level ${g.side} ${g.price} not placed: ${overCovers}`,
                  )
                  continue
                }
                this.handleDebug(
                  `Order wasn't found in orders, but must be in grid ${
                    g.side
                  }, base: ${g.qty}, quote: ${g.price * g.qty}, price: ${g.price}`,
                )
                await this.processFillDuringPlacement(
                  g,
                  await this.placeRegularOrder(g, ed),
                )
              }
            }
          }
          this.serviceRestart = false
        }
        this.blockCheck = false
        this.endMethod(_id)
      } catch (e) {
        // Never leave blockCheck stuck on a throw (see checkOrdersAfterReconnect).
        this.handleWarn(`Check orders failed: ${(e as Error).message}`)
        this.blockCheck = false
        this.endMethod(_id)
      }
    }
    /**
     * Spec 511. `processFilledOrder` leaves out a fill reported while its order
     * is being placed, so whoever placed it hands it over. The stored row
     * counts too: the fill may have landed after the placement was answered.
     */
    private async processFillDuringPlacement(
      level: Grid,
      placed: Order | void,
    ) {
      const order =
        placed?.status === 'FILLED'
          ? placed
          : this.getOrderFromMap(level.newClientOrderId)
      if (
        order?.status !== 'FILLED' ||
        [...this.filledWhileLoading.values()].some(
          (o) => o.clientOrderId === order.clientOrderId,
        )
      ) {
        return
      }
      this.handleLog(`Order ${order.clientOrderId} filled during placement`)
      await this.processFilledOrder(order, order.updateTime)
    }
    /**
     * Spec 511. Book the recent fills no transaction was written for, before a
     * restart takes their levels for missing ones and places them again.
     *
     * @param {Order[]} found fills this restart has found and handed over itself
     * @returns {Promise<Order[]>} fills whose levels must not be placed again
     */
    private async processUnbookedFills(found: Order[]): Promise<Order[]> {
      const read = await this.ordersDb.readData<Order>(
        {
          userId: this.userId,
          botId: this.botId,
          typeOrder: {
            $in: [
              TypeOrderEnum.regular,
              TypeOrderEnum.swap,
              TypeOrderEnum.stop,
            ],
          },
          status: 'FILLED',
          updateTime: { $gte: Date.now() - UNBOOKED_FILL_WINDOW_MS },
        },
        {},
        {},
        true,
      )
      if (read.status === StatusEnum.notok) {
        this.handleWarn(
          `Cannot look for fills without a transaction: ${read.reason}`,
        )
        return []
      }
      const fills = excludeFoldedEntries(
        fillsOfCurrentRun(read.data.result),
        this.data?.carriedInventory,
        this.isShort,
      )
      if (!fills.length) {
        return []
      }
      const ledger = await this.transactionDb.readData(
        { index: { $in: fills.map((o) => o.clientOrderId) } },
        { index: 1 },
        {},
        true,
      )
      if (ledger.status === StatusEnum.notok) {
        this.handleWarn(
          `Cannot look for fills without a transaction: ${ledger.reason}`,
        )
        return []
      }
      const { anchor, book } = splitUnbookedFills(
        fills,
        new Set([
          ...ledger.data.result.map((t) => `${t.index}`),
          ...found.map((o) => o.clientOrderId),
          ...[...this.filledWhileLoading.values()].map((o) => o.clientOrderId),
        ]),
        this.data?.lastBalanceChange ?? 0,
      )
      // Spec 445: a cancelled partial is booked but never the anchor.
      const moving = anchor.filter(
        (o) =>
          !this.isPromotedCancel(o) && this.isPriceOnCurrentGrid(+o.origPrice),
      )
      for (const o of [...book, ...anchor]) {
        const moves = moving.includes(o)
        this.handleLog(
          `Order ${o.clientOrderId} ${o.side} ${o.origPrice} is filled without a transaction, ${
            moves ? 'process it' : 'only record it'
          }`,
        )
        if (moves) {
          await this.processFilledOrder(o, o.updateTime)
        } else {
          // Queued here: `processFilledOrder` would also hold its level back.
          this.runAfterLoadingQueue.push(() =>
            this.processFilledOrder(o, o.updateTime, true),
          )
        }
      }
      return moving
    }
    /** Place regular order */
    private async placeRegularOrder(order: Grid, ed: ClearPairsSchema) {
      if (!this.isOrderExist(order, TypeOrderEnum.regular)) {
        const currentSide =
          this.futuresStrategy === FuturesStrategyEnum.long
            ? PositionSide.LONG
            : this.futuresStrategy === FuturesStrategyEnum.short
              ? PositionSide.SHORT
              : PositionSide.BOTH
        const reduce =
          (order.side === OrderSideEnum.buy &&
            currentSide === PositionSide.SHORT) ||
          (order.side === OrderSideEnum.sell &&
            currentSide === PositionSide.LONG)
        this.ordersInProgress.add(order.newClientOrderId)
        const r = await this.sendGridToExchange(
          order,
          {
            type: 'LIMIT',
            reduceOnly: reduce || undefined,
            positionSide: this.hedge ? currentSide : PositionSide.BOTH,
          },
          ed,
        )
        this.ordersInProgress.delete(order.newClientOrderId)
        return r
      } else {
        this.handleDebug(
          `Grid already exist qty: ${order.qty}, price: ${order.price}, side: ${order.side}`,
        )
      }
    }

    /**
     * A grid level cancelled on the venue without the bot asking (the venue's
     * cancel-all, or the user on the exchange) is still a level the ladder
     * wants. Which cancel reports qualify (not the bot's own, nothing
     * executed, it rested) is decided once in `MainBot.noteVenueCancel`; the
     * grid bot opts its levels in. Spec 201 §4.1, spec 247.
     */
    protected override replacesVenueCancel(order: Order): boolean {
      return order.typeOrder === TypeOrderEnum.regular
    }
    /**
     * The levels the grid wants now: `this.grids` together with the ladder
     * rebuilt, without changing `this.grids`, from the anchor a fill and a
     * restart use (a trailing move or a live-price placement newer than the
     * last fill, else the last fill if it is on the grid, else the latest price
     * on the BUY side).
     * `limitOrders` drops every level it failed to place from `this.grids`,
     * so `this.grids` alone forgets exactly the levels a trading pause
     * refused. Spec 356 §4.1.
     */
    private async ladderForHeldLevels(): Promise<Grid[]> {
      const known = this.grids ?? []
      try {
        const fill = this.lastFilled
        const fillPrice = fill ? parseFloat(fill.origPrice || fill.price) : NaN
        const anchored =
          !!fill &&
          !this.ladderUnplaced() &&
          this.isPriceOnCurrentGrid(fillPrice)
        const moved = this.ladderAnchorSinceFill()
        const price = moved
          ? moved.price
          : anchored
            ? fillPrice
            : await this.getLatestPrice(this.data?.settings.pair ?? '')
        if (!price || isNaN(price)) {
          return known
        }
        const side = moved
          ? moved.side
          : anchored && fill?.side === 'SELL'
            ? OrderSideEnum.sell
            : OrderSideEnum.buy
        const rebuilt = await this.generateCurrentGrids(
          price,
          side,
          false,
          false,
          true,
        )
        return [...known, ...(rebuilt ?? [])]
      } catch (e) {
        this.handleWarn(
          `Cannot rebuild the ladder for held levels, using the current one: ${(e as Error)?.message ?? e}`,
        )
        return known
      }
    }
    /**
     * Forget the sells waiting for coins (spec 434 §2) that the ladder just
     * rebuilt no longer has: arriving coins go to the lowest waiting price
     * first, and a level that is gone must not take them from one that is not.
     */
    private dropWaitingSellsOffLadder() {
      for (const [key, o] of this.fundsWaitingLevels ?? []) {
        const price = +o.origPrice || +o.price
        if (
          !(this.grids ?? []).some(
            (g) => g.side === o.side && +g.price === price,
          )
        ) {
          this.fundsWaitingLevels?.delete(key)
        }
      }
    }
    /**
     * Would placing `level` back leave more reduce-only closes resting than
     * the position they close (spec 420)? Only a directional futures grid
     * places its closes reduce-only (`placeRegularOrder`), and only those are
     * cancelled by the venue for exceeding the position: Bitget hedge mode
     * cancels its oldest close, Hyperliquid the new one. Placing such a level
     * back only evicts another, which the bot then puts back in turn.
     * Returns the reason to skip, or `null` to place.
     */
    private closeLevelOverCovers(level: Grid): string | null {
      if (
        !this.futures ||
        this.coinm ||
        !this.data?.position ||
        this.futuresStrategy === FuturesStrategyEnum.neutral
      ) {
        return null
      }
      const long = this.futuresStrategy === FuturesStrategyEnum.long
      const closeSide = long ? OrderSideEnum.sell : OrderSideEnum.buy
      if (level.side !== closeSide) {
        return null
      }
      const position = this.data.position
      const positionQty =
        position.side === (long ? PositionSide.LONG : PositionSide.SHORT)
          ? +position.qty
          : 0
      const resting = this.getOrdersByStatusAndDealId({
        defaultStatuses: true,
      }).filter(
        (o) =>
          o.typeOrder === TypeOrderEnum.regular &&
          o.side === closeSide &&
          o.clientOrderId !== level.newClientOrderId,
      )
      const { over, restingQty } = reduceLevelOverCovers({
        levelQty: +level.qty,
        resting,
        positionQty,
      })
      return over
        ? `resting closes ${restingQty} + ${level.qty} would exceed the position ${positionQty}`
        : null
    }
    /**
     * Place a burst of venue-cancelled or held levels again in one pass, under
     * the mutex `limitOrders` holds so it never interleaves with a ladder
     * rebuild. A level the ladder no longer has (a fill rebuilt it meanwhile)
     * is dropped and one that already rests is skipped, each with its reason
     * logged. A level placed again goes back into `this.grids`; one still not
     * placed is held again on the back-off, unless the refusal path already
     * holds it or the venue refused it outright (that refusal decided its
     * fate). Spec 201 §4.2, spec 356.
     */
    @IdMute(mutex, (botId: string) => `${botId}`)
    protected override async replaceVenueCanceledBatch(
      _botId: string,
      queued: Order[],
    ): Promise<number> {
      if (!queued.length || !this.data || this.blockLimit) {
        return 0
      }
      // Spec 356 §4.4: still wanted but not placed, so held again, unless the
      // refusal path already holds the level or the venue refused it outright.
      const holdAgain = (o: Order, sentId: string | undefined, why: string) => {
        const key = marketClosedLevelKey(o)
        if (
          this.marketClosedOrders?.has(key) ||
          this.outOfBandOrders?.has(key) ||
          // Waits for its coins, not for a timer (spec 434 §2).
          this.fundsWaitingLevels?.has(key) ||
          this.isWrittenOffClientOrderId(sentId)
        ) {
          return
        }
        this.holdRefusedForRetry(o, why)
      }
      const ed = await this.getExchangeInfo(this.data.settings.pair)
      if (!ed) {
        // Spec 356 §4.5.
        for (const o of queued) {
          holdAgain(o, undefined, 'exchange info not available')
        }
        return 0
      }
      const ladder = await this.ladderForHeldLevels()
      let placed = 0
      for (const o of queued) {
        const level = this.mapOrderToGrid({
          ...o,
          price: o.origPrice || o.price,
        })
        const what = `Level ${level.side} ${level.price} (${o.clientOrderId})`
        // By side and price, as `checkOrders` matches the ladder on a restart
        // (`findDiff(..., ignoreQty)`); the quantity placed is the order's own.
        const onLadder = ladder.some(
          (g) => g.side === level.side && g.price === level.price,
        )
        if (!onLadder) {
          this.handleLog(`${what} not placed again: not on the ladder`)
          continue
        }
        if (this.isOrderExist(level, TypeOrderEnum.regular)) {
          this.handleLog(`${what} not placed again: already resting`)
          continue
        }
        const overCovers = this.closeLevelOverCovers(level)
        if (overCovers) {
          this.handleLog(`${what} not placed again: ${overCovers}`)
          continue
        }
        const result = await this.placeRegularOrder(level, ed)
        if (!result) {
          this.handleLog(`${what} not placed again: send returned nothing`)
          holdAgain(o, level.newClientOrderId, 'still not placed on the retry pass')
          continue
        }
        placed++
        // Spec 356 §4.2: the next rebuild diffs against `this.grids`, and
        // finds the resting order by this price, side and quantity.
        if (
          !(this.grids ?? []).some(
            (g) => g.side === level.side && g.price === level.price,
          )
        ) {
          this.grids = [...(this.grids ?? []), level]
        }
        if (result.status === 'FILLED') {
          this.processFilledOrder(result, result.updateTime)
        }
      }
      return placed
    }
    @IdMute(mutex, (botId: string) => `${botId}processFeeOrder`)
    private async processFeeOrder(_botId: string, order: Order) {
      const { clientOrderId, typeOrder, symbol, executedQty, price } = order
      if (!this.data) {
        return
      }
      if (this.feeProcessed.has(clientOrderId)) {
        return
      }
      this.feeProcessed.add(clientOrderId)
      if (typeOrder !== TypeOrderEnum.fee) {
        this.handleWarn(
          `Fee order grid | Order not fee type ${clientOrderId} ${typeOrder}`,
        )
        return
      }
      const fee = await this.getUserFee(symbol)
      this.handleDebug(`Fee order grid | Process fee order ${clientOrderId}`)
      const size =
        (!this.isShort ? +executedQty : +executedQty * +price) *
        (1 - (fee?.maker ?? 0))
      this.data.feeBalance = (this.data.feeBalance ?? 0) + size
      this.updateData({ feeBalance: this.data.feeBalance })
      this.emit('bot settings update', { feeBalance: this.data.feeBalance })
    }

    @IdMute(mutex, (botId: string) => `${botId}placeFeeOrderCombo`)
    private async placeFeeOrder(_botId: string, orderId: string) {
      if (!this.data) {
        return
      }
      if (!this.data.settings.feeOrder) {
        return
      }
      if (this.feeOrders.has(orderId)) {
        this.handleDebug(`Fee order grid | Order ${orderId} already processed`)
        return
      }
      this.feeOrders.add(orderId)

      const order = await this._placeFeeOrder(
        this.botId,
        this.data.settings.pair,
        !this.isShort ? OrderSideEnum.buy : OrderSideEnum.sell,
        0,
      )
      if (order && order.status === 'FILLED') {
        this.processFeeOrder(this.botId, order)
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
    /**
     * Place and cancel orders<br />
     *
     * Get latest price using {@link BotHelper#getLatestPrice}<br />
     *
     * Generate current grids for given price<br />
     *
     * Run {@link BotHelper#findDiff}<br />
     *
     * Cancel and place orders from returned<br />
     *
     * After each order emit update via {@link BotHelper#ioUpdate}<br />
     *
     * After executing run {@link BotHelper#generateCurrentBalances}<br />
     *
     * If bot has only buy or sell orders - set status 'range' and stop counting working time
     *
     * @param {number} [latestPrice] Latest price to count
     */
    @IdMute(mutex, (botId: string) => `${botId}`)
    async limitOrders(
      _botId: string,
      side: OrderSideEnum,
      latestPrice?: number,
      realOrders?: boolean,
    ): Promise<void> {
      if (!this.data || this.data.status === BotStatusEnum.closed) {
        return
      }
      const _id = this.startMethod('limitOrders')
      const { pair } = this.data.settings
      const ed = await this.getExchangeInfo(pair)
      if (!ed) {
        this.endMethod(_id)
        return
      }
      let lastPrice = 0
      if (latestPrice && !realOrders) {
        lastPrice = latestPrice
      } else if (!realOrders) {
        const lastPriceRequest = await this.getLatestPrice(pair)
        if (lastPriceRequest !== 0) {
          lastPrice = lastPriceRequest
        }
      }
      if (!realOrders) {
        await this.generateCurrentBalances(lastPrice, side)
        if (this.blockLimit) {
          this.endMethod(_id)
          return
        }
        const before = this.grids
        await this.generateCurrentGrids(lastPrice, side)
        if (this.grids !== before) {
          this.dropWaitingSellsOffLadder()
        }
      }
      const orderSettings = this.findDiff(
        this.grids,
        realOrders
          ? this.getOrdersByStatusAndDealId({ status: 'NEW' }).map((o) =>
              this.mapOrderToGrid(o, false),
            )
          : this.prevGrids,
      )
      if (orderSettings && this.exchange && this.data) {
        if (this.data?.status !== BotStatusEnum.open && !realOrders) {
          this.restoreFromRangeOrError()
        }
        /**
         * Cancel all unnecessery orders, remove them from orders property
         */
        // Spec `082` §3. One venue call for the whole cancel phase, when the
        // bot is armed for it; `cancelGridOnExchange` -> `cancelOrderOnExchange`
        // consumes the answers and is otherwise unchanged. Primed with the
        // orders those calls will resolve to — via the same lookup they use —
        // so an entry it cannot find simply is not primed and that level is
        // cancelled the way it always was. Cleared in `finally` because an
        // entry is only true of the moment it was fetched.
        //
        // No branch inside this loop returns, so every primed order is
        // reached: there is no path on which the batch cancels an order the
        // loop then fails to write down.
        await this.primeCancelBatch(
          orderSettings.cancel
            .map((g) => this.findOrderForGrid(g))
            .filter((o): o is Order => !!o),
        )
        try {
          for (const order of orderSettings.cancel) {
            const result = await this.cancelGridOnExchange(order)
            // One line per level taken down: the reconcile pass used to
            // cancel a whole ladder without a trace in the bot log. Spec 357 §4.2.
            if (result?.status === 'CANCELED') {
              this.handleLog(
                `Cancelled grid level ${order.side} ${order.price} qty ${order.qty}: not in the current grid${
                  realOrders ? ' (reconcile of held orders)' : ''
                }`,
              )
            }
            if (result && !realOrders) {
              await this.countBalances(lastPrice)
            }
            if (result?.status === 'FILLED') {
              this.handleUnknownOrder(result)
            }
          }
        } finally {
          this.clearCancelBatch()
        }
        if (realOrders) {
          this.endMethod(_id)
          return
        }
        if (this.data.exchange === ExchangeEnum.kucoin) {
          await utils.sleep(300)
        }
        let i = 0
        const toPlace = [...orderSettings.new].sort(
          (a, b) =>
            Math.abs(a.price - lastPrice) - Math.abs(b.price - lastPrice),
        )
        /**
         * Add new orders, add them to orders property
         */
        // The loop body, unchanged and extracted, so that the batched orders
        // and the sequential ones run the SAME code. The only edit is `stage`:
        // the progress counter used to be read at the bottom from the shared
        // `i`, which is still incremented here in placement order, but a body
        // that shares its pre-send section with others must carry its own
        // number rather than read whatever the counter has reached by then.
        const placeOne = async (order: Grid) => {
          // Spec 215 §4.1: a close that started while this ladder is being
          // placed (stop-loss, take-profit or a user stop) ends it here. The
          // stop path cancels only what exists when it takes its snapshot.
          if (this.isGridClosing()) {
            return
          }
          const stage = ++i
          const get = this.getOrderFromMap(order.newClientOrderId)
          if (get && get.status !== 'CANCELED') {
            this.handleLog(`Order duplicate: ${order.newClientOrderId}`)
            return
          }
          const result = await this.placeRegularOrder(order, ed)
          if (
            result &&
            (result.status === 'NEW' || result.status === 'PARTIALLY_FILLED') &&
            this.isGridClosing()
          ) {
            await this.cancelPlacedAfterClose(result)
            return
          }
          if (result) {
            await this.countBalances(lastPrice)
            if (result.status === 'FILLED') {
              this.handleLog(
                `Order ${order.newClientOrderId} filled during placement`,
              )
              this.processFilledOrder(result, result.updateTime)
            }
          }
          // Nothing came back: the level is dropped from the ladder only when
          // no order holds it. An order already resting on the level, or the
          // placeholder of a send the Quantitative Rules gate deferred (its
          // retry is armed), also returns nothing; dropping those made
          // `this.grids` forget orders the bot still holds, and the next
          // `realOrders` pass cancelled every one of them. Spec 357 §4.1.
          if (!result && !this.isOrderExist(order, TypeOrderEnum.regular)) {
            this.grids = (this.grids ?? []).filter(
              (g) =>
                !(
                  g.price === order.price &&
                  g.qty === order.qty &&
                  g.side === order.side &&
                  g.type === order.type
                ),
            )
          }
          if (this.firstRun) {
            const progress = {
              text: BotProgressCodeEnum.placeOrder,
              stage,
              total: orderSettings.new.length,
              isAllowedToCancel: false,
            }
            this.updateProgress(progress)
          }
        }
        // Spec `082` §7. Which of these orders may share one venue call: the
        // ones this loop would have sent anyway, decided here, serially,
        // against the state as it is now — the same checks in the same order,
        // plus a refusal to batch two orders this loop's own duplicate checks
        // would have collapsed into one (see `batchablePlacements`). With the
        // flag off, on any other venue, or with fewer than two eligible
        // orders, `batched` is empty and the loop below is exactly today's.
        const batched = this.batchablePlacements(
          toPlace,
          (order) =>
            !this.getOrderFromMap(order.newClientOrderId) ||
            this.getOrderFromMap(order.newClientOrderId)?.status === 'CANCELED',
          (order) => !this.isOrderExist(order, TypeOrderEnum.regular),
        )
        if (batched.length) {
          const batcher = this.installOpenBatcher(
            batched.map((o) => o.newClientOrderId),
          )
          // Collected rather than propagated, so that ONE body throwing cannot
          // leave the others parked: `Promise.all` rejects on the first
          // rejection while its peers are still waiting for their answers, and
          // those continuations would then run detached, after this method had
          // already left. The first failure is re-thrown once everybody has
          // settled, so a caller still sees it.
          const failures: unknown[] = []
          try {
            await Promise.all(
              batched.map(async (order) => {
                try {
                  await placeOne(order)
                } catch (e) {
                  failures.push(e)
                } finally {
                  // Reports this participant done whether it placed, was
                  // skipped by its own duplicate check or threw. The batcher
                  // reads a participant that never reached the send site as a
                  // bail, so the rest of the burst never waits on it.
                  batcher.settled(order.newClientOrderId)
                }
              }),
            )
          } finally {
            this.removeOpenBatcher(batcher)
          }
          if (failures.length) {
            throw failures[0]
          }
        }
        const batchedIds = new Set(batched.map((o) => o.newClientOrderId))
        for (const order of toPlace) {
          if (batchedIds.has(order.newClientOrderId)) {
            continue
          }
          await placeOne(order)
        }
        if (this.firstRun) {
          this.firstRun = false
        }
        this.sendEndProcess()
        this.avgPrice()
        this.updateLevels(lastPrice, side)
      }
      this.endMethod(_id)
    }
    /**
     * A close is under way or done: the stop/take-profit close is running
     * (`blockLimit`, set before its cancel snapshot), the closing order filled
     * (`stopFilled`, spec 189), or the bot is closed. Reset only by a fresh
     * start. Spec 215 §4.1.
     */
    protected isGridClosing() {
      return (
        this.stopFilled ||
        this.blockLimit ||
        this.data?.status === BotStatusEnum.closed
      )
    }
    /**
     * A ladder order the venue accepted after the close began. If a cancel of
     * the bot's own already claimed it (the stop's snapshot held its
     * write-ahead row), that cancel finishes the job. Otherwise nothing will
     * ever cancel it, so cancel it now. Spec 215 §4.2.
     */
    protected async cancelPlacedAfterClose(order: Order) {
      if (this.isOwnCancel(order.clientOrderId)) {
        return
      }
      this.handleLog(
        `Order ${order.clientOrderId} was placed after the bot began closing, cancelling it`,
      )
      const held = this.getOrderFromMap(order.clientOrderId) ?? order
      const cancel = await this.cancelOrderOnExchange(held, false)
      if (cancel?.status === 'FILLED') {
        await this.handleUnknownOrder(cancel)
      }
    }
    async processLiquidationOrder(order: Order): Promise<void> {
      if (!this.futures) {
        return
      }
      const { symbol } = order
      this.handleLog(
        `Liquidation order ${order.clientOrderId}/${order.orderId} for ${symbol}`,
      )
      const compareSide =
        this.data?.position.side === PositionSide.LONG
          ? order.side === OrderSideEnum.sell
          : order.side === OrderSideEnum.buy

      const _price = +order.price
      if (
        compareSide &&
        !isNaN(_price) &&
        isFinite(_price) &&
        _price > 0 &&
        this.data?.position.side
      ) {
        if (this.closeOrderTimer) {
          clearTimeout(this.closeOrderTimer)
        }
        if (this.data) {
          if (!this.data || !this.futures || this.data.position.qty === 0) {
            return
          }
          const { qty, side } = this.data.position
          const price = await this.closeEntryPrice(order.clientOrderId)
          const profit =
            (side === PositionSide.LONG
              ? _price * qty - price * qty
              : price * qty - _price * qty) -
            (await this.closeLegFeeQuote(order, qty))
          const profitUsd =
            (await this.getUsdRate(this.data.symbol.symbol)) * profit
          this.data.profit = {
            ...this.data.profit,
            total: this.data.profit.total + profit,
            totalUsd: this.data.profit.totalUsd + profitUsd,
            freeTotal: this.data.profit.total + profit,
            freeTotalUsd: this.data.profit.totalUsd + profitUsd,
          }
          this.data.lastPositionChange = +new Date()
          this.updateData({
            profit: this.data.profit,
            lastPositionChange: this.data.lastPositionChange,
          })
          this.emit('bot settings update', {
            profit: this.data.profit,
            lastPositionChange: this.data.lastPositionChange,
          })
          this.handleErrors(
            `Bot stopped due to position liquidation at ${new Date(
              order.updateTime,
            ).toUTCString()}`,
            'processLiquidationOrder',
            '',
            false,
            true,
          )
          this.resetPosition()

          this.stop(true)
        }
      }
    }
    /** Spec 436 §4.5: one venue read per refusal round, not one per level. */
    private gridPositionProbeInFlight = false
    /** Spec 436 §4.2: the second reading, taken by the bot itself. */
    gridPositionReprobeTimer: NodeJS.Timeout | null = null

    private clearGridPositionReprobe() {
      if (this.gridPositionReprobeTimer) {
        clearTimeout(this.gridPositionReprobeTimer)
        this.gridPositionReprobeTimer = null
      }
    }

    /**
     * Spec 436. A reduce-only level was refused because the venue holds no
     * position to reduce. Spec 379 holds the level, which is right while the
     * grid's stored position is also empty. When the grid still stores one,
     * the position was closed on the venue outside the bot (a liquidation the
     * bot never heard about, or a manual close): confirm it the way deals do
     * (specs 185, 225), then handle it as `processLiquidationOrder` does —
     * tell the user, clear the position and stop.
     */
    protected override async onGridLevelHeldOnFlatPosition(): Promise<void> {
      if (this.gridPositionProbeInFlight) {
        return
      }
      this.gridPositionProbeInFlight = true
      try {
        await this.reconcileGridPositionGone()
      } finally {
        this.gridPositionProbeInFlight = false
      }
    }

    private gridSettlementTimers?: NodeJS.Timeout[]
    private gridSettlementInFlight?: boolean
    /** When this process first saw the grid's contract settled. */
    private gridSettlementSeenAt?: number

    /** What the exchange says about a contract. Answers are shared and kept. */
    protected contractState(
      { symbol, baseAsset, quoteAsset }: ContractRef,
      maxAgeMs?: number,
    ): Promise<ContractState> {
      return SettledContracts.getInstance().get(
        removePaperFormExchangeName(this.data?.exchange as ExchangeEnum),
        { symbol, baseAsset, quoteAsset },
        maxAgeMs,
      )
    }

    /** Spec `501` §7. The user stream delivered the settlement order. */
    protected override onVenueSettlement(symbol: string) {
      if (symbol !== this.data?.settings.pair) {
        return
      }
      for (const delay of GRID_SETTLEMENT_READS_MS) {
        setTimeout(() => void this.settleGridPosition('event'), delay).unref?.()
      }
    }

    override startConsumerHeartbeat() {
      super.startConsumerHeartbeat()
      this.stopGridSettlementCheck()
      if (!this.futures || this.data?.paperContext) {
        return
      }
      const run = () => void this.settleGridPosition('sweep')
      this.gridSettlementTimers = [
        // Spread out: every bot of a worker starts at once.
        setTimeout(run, (0.2 + Math.random() * 0.8) * GRID_SETTLEMENT_EVERY_MS),
        setInterval(run, GRID_SETTLEMENT_EVERY_MS),
      ]
      this.gridSettlementTimers.forEach((t) => t.unref?.())
    }

    override stopConsumerHeartbeat() {
      super.stopConsumerHeartbeat()
      this.stopGridSettlementCheck()
    }

    private stopGridSettlementCheck() {
      for (const t of this.gridSettlementTimers ?? []) {
        clearTimeout(t)
        clearInterval(t)
      }
      this.gridSettlementTimers = undefined
    }

    /**
     * Spec `501` §7. Book the grid's position at the exchange's settlement fill
     * and stop the bot, as a liquidation does. Without a price the position is
     * cleared and the user is told its result is missing. Places no order.
     */
    async settleGridPosition(by: 'sweep' | 'event'): Promise<void> {
      const open = () =>
        !!this.data &&
        this.data.status !== BotStatusEnum.closed &&
        this.data.position?.qty > 0
      if (
        this.gridSettlementInFlight ||
        !this.futures ||
        !this.exchange ||
        !this.data?.exchangeUUID ||
        this.data.paperContext ||
        !this.loadingComplete ||
        !this.shouldProceed() ||
        !open()
      ) {
        return
      }
      this.gridSettlementInFlight = true
      try {
        const pair = this.data.settings.pair
        const { qty, side } = this.data.position
        const long = side !== PositionSide.SHORT
        const contract = await this.contractState(
          { ...this.data.symbol, symbol: pair },
          by === 'event' ? 60_000 : undefined,
        )
        const settledAt =
          contract.state === 'settled' ? contract.settledAt : undefined
        if (
          by === 'sweep' &&
          (contract.state !== 'settled' ||
            (settledAt ?? Infinity) < SETTLEMENT_CUTOFF_MS)
        ) {
          return
        }
        const now = +new Date()
        const answer = await Promise.resolve()
          .then(() =>
            this.exchange?.getAccountFills?.(
              settledAt && settledAt + SETTLEMENT_GRACE_MS < now
                ? settledAt + SETTLEMENT_GRACE_MS
                : undefined,
              pair,
            ),
          )
          .catch(() => undefined)
        const evidence = settlementEvidence(
          answer?.status === StatusEnum.ok ? (answer.data ?? []) : [],
          {
            symbol: pair,
            long,
            sinceMs: +(this.data?.created ?? 0) || 0,
            qty,
            entry: contractEntry(this.data.exchange, this.data.position.price),
          },
        )
        const flat =
          !evidence && contract.state === 'settled'
            ? await holdsNoPosition(
                (s) => this.exchange!.futures_getPositions(s),
                pair,
                this.data?.exchange,
              )
            : undefined
        if (contract.state === 'settled') {
          this.gridSettlementSeenAt ??= now
        }
        if (
          decideSettlement({
            covered: !!evidence,
            contract,
            flat,
            fillsRead: settlementFillsRead(this.data?.exchange, answer),
            firstSeenAt: this.gridSettlementSeenAt ?? now,
            now,
          }) === 'wait' ||
          !open() ||
          this.data?.position.qty !== qty ||
          this.data.position.side !== side
        ) {
          return
        }
        if (evidence) {
          await this.profitAfterPositionClosed({
            symbol: pair,
            clientOrderId: '',
            side: long ? OrderSideEnum.sell : OrderSideEnum.buy,
            type: OrderTypeEnum.market,
            price: `${evidence.price}`,
            executedQty: `${evidence.qty}`,
            updateTime: now,
            ...(evidence.fee
              ? {
                  feePaid: `${evidence.fee}`,
                  feeSide: 'quote',
                }
              : {}),
          } as Order)
        }
        await this.postUserNotice(
          gridSettledByExchangeMessage({
            symbol: pair,
            exchange: `${this.data.exchange ?? ''}`,
            evidence,
          }),
          pair,
          MessageTypeEnum.warning,
          'Position',
        )
        this.data.lastPositionChange = now
        this.updateData({ lastPositionChange: now })
        this.emit('bot settings update', { lastPositionChange: now })
        this.resetPosition()
        await this.stop(true)
      } catch (e) {
        this.handleWarn(
          `Settlement of the grid position failed: ${(e as Error)?.message ?? e}`,
        )
      } finally {
        this.gridSettlementInFlight = false
      }
    }

    private async reconcileGridPositionGone(): Promise<void> {
      if (
        !this.data ||
        !this.futures ||
        this.data.status === BotStatusEnum.closed ||
        !(this.data.position.qty > 0)
      ) {
        return
      }
      const pair = this.data.settings.pair
      const exchange = `${this.data.exchange ?? ''}`
      if (typeof this.exchange?.futures_getPositions !== 'function') {
        return
      }
      const parts = [this.botId]
      if ((await gridPositionProbeBackoff.check(parts)).suppressed) {
        return
      }
      const probeWindow = await gridPositionProbeBackoff.record(
        parts,
        'reduce-only level refused on a flat position',
      )
      let probe: VenuePositionProbe = { kind: 'unavailable' }
      try {
        const positions = await withExchangeCaller('bot.reconcile', () =>
          this.exchange!.futures_getPositions(pair),
        )
        if (positions?.status === StatusEnum.ok && positions.data) {
          probe = { kind: 'positions', positions: positions.data }
        }
      } catch {
        probe = { kind: 'unavailable' }
      }
      const side = this.data.position.side
      const verdict = reconcileDealAgainstVenue(
        probe,
        pair,
        side === PositionSide.SHORT ? 'SHORT' : 'LONG',
        !!this.hedge,
      )
      if (!verdict.closeDeal) {
        if (probe.kind === 'positions') {
          await gridPositionGoneReadings.clear(parts)
          await gridPositionProbeBackoff.clear(parts)
          this.clearGridPositionReprobe()
        }
        this.handleDebug(
          `Reduce-only level held; ${verdict.verdict} — keeping the grid position`,
        )
        return
      }
      if (!this.hedge) {
        // One-way account: another bot's open deal on this pair nets into
        // the same venue position, so an empty answer is not ours to judge.
        const holder = await this.findOpposingDealHolder(pair)
        if (holder) {
          this.handleLog(
            `Reduce-only level held and ${verdict.verdict}, but another bot holds a deal on ${pair} — not treating the grid position as gone`,
          )
          return
        }
      }
      const reading = await gridPositionGoneReadings.record(
        parts,
        verdict.verdict,
      )
      const firstAt = reading.firstAt ?? +new Date()
      if (
        reading.attempt < 2 ||
        +new Date() - firstAt < GRID_POSITION_GONE_MIN_GAP_MS
      ) {
        this.handleLog(
          `Reduce-only level held and ${verdict.verdict} on ${exchange} while the grid stores ${this.data.position.qty} — waiting for a second reading`,
        )
        this.clearGridPositionReprobe()
        const delay =
          Math.max(
            probeWindow.until,
            reading.until,
            firstAt + GRID_POSITION_GONE_MIN_GAP_MS,
          ) -
          +new Date() +
          GRID_POSITION_REPROBE_MARGIN_MS
        this.gridPositionReprobeTimer = setTimeout(
          () => {
            this.gridPositionReprobeTimer = null
            this.onGridLevelHeldOnFlatPosition().catch((e) =>
              this.handleWarn(
                `Grid position re-check failed: ${(e as Error)?.message ?? e}`,
              ),
            )
          },
          Math.max(delay, GRID_POSITION_REPROBE_MARGIN_MS),
        )
        return
      }
      if (
        !this.data ||
        this.data.status === BotStatusEnum.closed ||
        !(this.data.position.qty > 0)
      ) {
        return
      }
      if (
        !this.data.paperContext &&
        (await this.contractState({ ...this.data.symbol, symbol: pair }))
          .state === 'settled'
      ) {
        // Spec 501 §7: settled, not closed by hand. What this read misses is
        // left to the regular check.
        await this.settleGridPosition('event')
        return
      }
      const { qty } = this.data.position
      this.handleLog(
        `Reduce-only level held and ${verdict.verdict} on ${exchange} (${reading.attempt} readings) while the grid stores ${qty} — clearing the position and stopping the bot`,
      )
      if (this.shouldProceed()) {
        this.botEventDb.createData({
          userId: this.userId,
          botId: this.botId,
          event: 'Position',
          botType: this.botType,
          description:
            `${exchange} no longer holds this grid's ${side} position on ${pair} (${qty}) — it was closed on the exchange outside Gainium ` +
            `(for example by a liquidation or by hand). The bot has cleared the position and stopped, instead of re-sending ` +
            `reduce-only orders the exchange refuses. ${exchange} did not report the fills that closed it, so the result of that close ` +
            `is not included in the bot's profit. Check the position history on the exchange for the real result.`,
          paperContext: !!this.data.paperContext,
          symbol: pair,
          type: MessageTypeEnum.warning,
        })
      }
      // `positionRebuildSlice` rebuilds from fills after this point, so a
      // restart does not bring the vanished position back.
      this.data.lastPositionChange = +new Date()
      this.updateData({ lastPositionChange: this.data.lastPositionChange })
      this.emit('bot settings update', {
        lastPositionChange: this.data.lastPositionChange,
      })
      this.resetPosition()
      await gridPositionGoneReadings.clear(parts)
      await gridPositionProbeBackoff.clear(parts)
      this.clearGridPositionReprobe()
      await this.stop(true)
    }
    private async processFeeBalance(order: Order) {
      if (
        this.data?.settings.feeOrder &&
        (!this.isShort
          ? order.side === OrderSideEnum.buy
          : order.side === OrderSideEnum.sell) &&
        this.data &&
        (order.typeOrder === TypeOrderEnum.regular ||
          order.typeOrder === TypeOrderEnum.fee)
      ) {
        const fee = await this.getUserFee(order.symbol)
        const feeSize = !this.isShort
          ? +order.executedQty * (fee?.maker ?? 0)
          : +order.executedQty * +order.price * (fee?.maker ?? 0)
        this.data.feeBalance = (this.data.feeBalance ?? 0) - feeSize
        this.updateData({
          feeBalance: this.data.feeBalance,
        })
        this.emit('bot settings update', { feeBalance: this.data.feeBalance })
        if (
          (this.data.feeBalance ?? 0) <= 0 &&
          order.typeOrder !== TypeOrderEnum.fee
        ) {
          await this.placeFeeOrder(this.botId, order.clientOrderId)
        }
      }
    }
    /**
     * Process filled order from queue<br />
     *
     * Run {@link BotHelper#createTransaction}<br />
     *
     * If true {@link BotHelper#isLastOrder} - run {@link BotHelper#limitOrders}<br />
     *
     * @param {Order} order Order data
     * @param {number} updateTime Update time
     */
    @IdMute(mutex, (order: Order) => `${order.botId}`)
    private async processFilledOrder(
      order: Order,
      updateTime: number,
      skipLimitOrders = false,
    ): Promise<void> {
      if (!this.shouldProceed()) {
        this.handleLog(
          this.notProceedMessage(`processFilledOrder ${order.clientOrderId}`),
        )
        return
      }
      if (this.ordersInProgress.has(order.clientOrderId)) {
        return this.handleDebug(
          `Order ${order.clientOrderId} is in progress, skip filled processing`,
        )
      }
      if (this.sweptFills && !skipLimitOrders) {
        this.sweptFills.set(order.clientOrderId, order)
        return
      }
      const _id = this.startMethod('processFilledOrder')
      if (!this.loadingComplete) {
        this.filledWhileLoading.set(
          `${order.side}-${+order.origPrice}-${+order.origQty}`,
          order,
        )
        this.runAfterLoadingQueue.push(() =>
          this.processFilledOrder.bind(this)(
            order,
            updateTime,
            skipLimitOrders,
          ),
        )
        this.endMethod(_id)
        return this.handleLog(
          `Loading not complete yet. Will process ${order.clientOrderId} after`,
        )
      }
      if (order.typeOrder === TypeOrderEnum.stab) {
        this.endMethod(_id)
        return
      }
      if (order.typeOrder === TypeOrderEnum.swap) {
        this.endMethod(_id)
        return this.processFilledSwap(order)
      }
      if (order.typeOrder === TypeOrderEnum.stop) {
        this.stopFilled = true
        this.processFilledStop(order)
        this.stop(true)
        this.endMethod(_id)
        return
      }
      const price = parseFloat(order.origPrice)

      if (order.typeOrder !== TypeOrderEnum.fee) {
        const booked = this.createTransaction(order)
        await this.calculatePosition(order)
        // Spec 117: after the round trip is in the ledger, which is what
        // decides the entry the TP/SL values the position against.
        booked.then(() => this.refreshTpSlEntry(order))
      }
      // Spec 445. The venue cancelled this order after part of it executed,
      // maybe long ago: booked above, but its price is not where the market
      // is, so it never re-anchors the ladder.
      const promotedCancel = this.isPromotedCancel(order)
      if (
        promotedCancel &&
        !skipLimitOrders &&
        order.typeOrder !== TypeOrderEnum.fee
      ) {
        this.processFeeBalance(order)
        this.handleLog(
          `Order ${order.clientOrderId} was cancelled after executing ${order.executedQty} of ${order.origQty}: booked, grid not rebuilt around ${price}`,
        )
      }
      // Spec 535: the ladder in place was chosen knowing this fill.
      const feeCharged = this.ladderPassedFills?.get(order.clientOrderId)
      const passed = !promotedCancel && feeCharged !== undefined
      if (passed && !skipLimitOrders && !feeCharged) {
        this.ladderPassedFills.set(order.clientOrderId, true)
        this.processFeeBalance(order)
      }
      if (
        !skipLimitOrders &&
        !promotedCancel &&
        !passed &&
        this.isLastOrder(
          updateTime,
          price,
          order.side === 'BUY' ? OrderSideEnum.buy : OrderSideEnum.sell,
        ) &&
        order.typeOrder !== TypeOrderEnum.fee
      ) {
        this.processFeeBalance(order)
        this.lastFilled = order
        this.limitOrders(
          this.botId,
          order.side === 'BUY' ? OrderSideEnum.buy : OrderSideEnum.sell,
          price,
        )
      }
      this.endMethod(_id)
    }
    /**
     * Venue cancel of a grid level (spec 420). A level the venue cancelled
     * after executing part of it moved the futures position by that part, so
     * fold the executed quantity into `data.position`. Not awaited, like
     * `onFilled`: the booking waits for the same per-bot lock as
     * `processFilledOrder` so the two folds never interleave.
     *
     * The bot's own cancel of a partial is promoted to FILLED and booked
     * through `handleUnknownOrder`; `positionBooked` makes whichever of the
     * two arrives second a no-op.
     */
    async processCanceledOrder(
      order: Order,
      _updateTime: number,
      _expired: boolean,
    ): Promise<void> {
      if (
        !this.futures ||
        order.typeOrder !== TypeOrderEnum.regular ||
        !isPositionFill(order)
      ) {
        return
      }
      this.bookCanceledPartial(order)
    }
    @IdMute(mutex, (order: Order) => `${order.botId}`)
    private async bookCanceledPartial(order: Order): Promise<void> {
      if (!this.loadingComplete) {
        this.runAfterLoadingQueue.push(() =>
          this.bookCanceledPartial.bind(this)(order),
        )
        return
      }
      this.handleLog(
        `Order ${order.clientOrderId} was cancelled after executing ${order.executedQty} of ${order.origQty}, booking the executed part into the position`,
      )
      await this.bookPartialFill(order)
    }
    /**
     * Spec 425: book the executed part of a cancelled level as a fill of
     * `executedQty` would be booked by `processFilledOrder` — the transaction
     * (profit, fee), the position, then the TP/SL entry. `createTransaction`
     * sizes by `origQty`, so it gets the order sized to what executed;
     * `calculatePosition` already sizes by `executedQty`. Once per order:
     * the ledger `index` and `positionBooked`.
     */
    private async bookPartialFill(order: Order): Promise<void> {
      const booked = this.createTransaction({
        ...order,
        origQty: order.executedQty,
      })
      await this.calculatePosition(order)
      booked.then(() => this.refreshTpSlEntry(order))
    }
    /**
     * CANCELED/EXPIRED regular orders that executed part of their quantity
     * (spec 420). `_loadOrders` leaves those statuses out; the read is backed
     * by the `botId` index.
     */
    private async readCanceledPartials(): Promise<Order[]> {
      const read = await this.ordersDb.readData(
        {
          botId: this.botId,
          status: { $in: ['CANCELED', 'EXPIRED'] },
          typeOrder: TypeOrderEnum.regular,
          executedQty: { $nin: ['0', '', null] },
        },
        {},
        {},
        true,
      )
      if (read.status !== StatusEnum.ok) {
        this.handleWarn(
          `Cannot read cancelled partial fills for the position: ${read.reason}`,
        )
        return []
      }
      const rows = read.data.result
      return Array.isArray(rows) ? (rows as Order[]).filter(isPositionFill) : []
    }
    protected resetPosition() {
      if (!this.data || !this.futures) {
        return
      }
      this.data.position = {
        side: PositionSide.LONG,
        qty: 0,
        price: 0,
      }
      this.emit('bot settings update', {
        position: this.data.position,
      })
      this.updateData({ position: this.data.position })
    }
    private async calculatePositionForOrders(orders: Order[]) {
      let pos = {
        side: PositionSide.LONG,
        qty: 0,
        price: 0,
      }
      for (const o of orders.sort((a, b) => a.updateTime - b.updateTime)) {
        const qty = +(o.executedQty ?? '0') || +o.origQty
        const price = +o.price
        pos = await this.calculateAbstractPosition(
          { qty, price, side: o.side, symbol: o.symbol },
          pos,
        )
      }
      return pos
    }
    /**
     * Record fills as already folded into `data.position` (spec `089` §4.2).
     *
     * `start()` rebuilds the position wholesale from an order slice and THEN
     * runs `cancelAllOrder()`, so without this every bot run re-books the
     * orders the rebuild just summed.
     */
    protected seedBookedPosition(orders: { clientOrderId: string }[]) {
      this.positionBooked = new Set(orders.map((o) => o.clientOrderId))
    }
    private async calculatePosition(order: Order) {
      if (!this.data || !this.futures) {
        return
      }
      // Spec `089`: the fold below is incremental, so it must run at most once
      // per fill. `createTransaction`, called on the line above this method's
      // only hot caller, is refused by its own ledger guard on a re-delivery —
      // this is the same refusal for the position.
      if (this.positionBooked.has(order.clientOrderId)) {
        return this.handleDebug(
          `Position already booked for ${order.clientOrderId}, skip`,
        )
      }
      this.positionBooked.add(order.clientOrderId)

      const qty = +(order.executedQty ?? '0') || +order.origQty
      const price = +order.price
      const current = await this.calculateAbstractPosition(
        { qty, price, side: order.side, symbol: order.symbol },
        this.data.position,
      )
      this.handleDebug(
        `Position after ${order.clientOrderId}, size: ${current.qty}, price: ${current.price}, side: ${current.side}`,
      )
      this.data.position = current
      // Keep a short signed-position breakpoint trail for funding rewind.
      const signedQty =
        (current.side === PositionSide.SHORT ? -1 : 1) * +current.qty
      const positionHistory = [
        ...(this.data.positionHistory ?? []),
        { time: +(order.updateTime ?? Date.now()), qty: signedQty },
      ].slice(-10)
      this.data.positionHistory = positionHistory
      this.updateData({ position: current, positionHistory })
      this.emit('bot settings update', { position: current })
    }
    // ---- Funding fees (Grid: per-bot, offset on the bot) ----

    protected override async startFunding(): Promise<void> {
      if (!this.futures || this.botType !== BotType.grid) {
        return
      }
      const pair = this.data?.settings.pair
      if (!pair) {
        return
      }
      // Initialise the offset to "now" the first time so we don't backfill
      // funding from before the feature existed.
      if (typeof this.data?.funding?.offset !== 'number') {
        const offset = +new Date()
        if (this.data) {
          this.data.funding = {
            total: 0,
            totalUsd: 0,
            offset,
            lastTime: 0,
          }
        }
        await this.updateData({ funding: this.data?.funding })
      }
      const fundingSym = await this.toFundingSymbol(pair)
      if (!fundingSym) {
        return
      }
      await this.subscribeFunding(fundingSym)
      await this.onFundingNotify(this.fundingChannelFor(fundingSym))
    }

    protected override async onFundingNotify(
      channelKey: string,
    ): Promise<void> {
      if (!this.futures || this.botType !== BotType.grid) {
        return
      }
      const fundingSym = this.fundingSymbolFromChannel(channelKey)
      if (!fundingSym) {
        return
      }
      await this.processGridFunding(fundingSym)
    }

    /** Resolve the signed position as of a settlement from the breakpoint trail. */
    private gridQtyResolver(): (eventTime: number) => number {
      const hist = this.data?.positionHistory ?? []
      const pos = this.data?.position
      const currentSigned = pos
        ? (pos.side === PositionSide.SHORT ? -1 : 1) * +pos.qty
        : 0
      return (eventTime: number) => {
        if (!hist.length) {
          return currentSigned
        }
        let qty = hist[0].qty
        for (const bp of hist) {
          if (bp.time <= eventTime) {
            qty = bp.qty
          } else {
            break
          }
        }
        return qty
      }
    }

    @IdMute(mutex, (fundingSym: string) => `${fundingSym}funding`)
    private async processGridFunding(fundingSym: string) {
      const pair = this.data?.settings.pair
      if (!pair) {
        return
      }
      const offset = this.data?.funding?.offset ?? 0
      const result = await this.computeFundingFor(
        fundingSym,
        pair,
        offset,
        this.gridQtyResolver(),
      )
      if (result.applied === 0) {
        return
      }
      this.handleDebug(
        `Funding. Quote: ${result.deltaQuote}, USD: ${result.deltaUsd}, max time: ${result.maxTime}, last time: ${result.lastTime}, applied: ${result.applied}`,
      )
      // Atomic + CAS on the offset (no read-modify-write clobber of concurrent
      // fill writes); also mirror into the in-memory bot.
      await this.db?.updateData(
        { _id: this.botId, 'funding.offset': offset } as any,
        {
          $inc: {
            'funding.total': result.deltaQuote,
            'funding.totalUsd': result.deltaUsd,
            // Grid has no deal close to fold at, and profit.total accumulates
            // (never reset), so fold funding into the headline P&L live.
            'profit.total': result.deltaQuote,
            'profit.totalUsd': result.deltaUsd,
          },
          $set: {
            'funding.offset': result.maxTime,
            'funding.lastTime': result.lastTime,
          },
          $push: {
            'funding.history': { $each: result.entries, $slice: -25 },
          },
        } as any,
      )
      if (this.data) {
        const f = this.data.funding ?? {
          total: 0,
          totalUsd: 0,
          offset,
          lastTime: 0,
          history: [],
        }
        this.data.funding = {
          total: (f.total ?? 0) + result.deltaQuote,
          totalUsd: (f.totalUsd ?? 0) + result.deltaUsd,
          offset: result.maxTime,
          lastTime: result.lastTime,
          history: [...(f.history ?? []), ...result.entries].slice(-25),
        }
        if (this.data.profit) {
          this.data.profit.total =
            (this.data.profit.total ?? 0) + result.deltaQuote
          this.data.profit.totalUsd =
            (this.data.profit.totalUsd ?? 0) + result.deltaUsd
        }
      }
      // Push the change to the UI.
      this.emit('bot settings update', {
        funding: this.data?.funding,
        profit: this.data?.profit,
      })
    }

    /**
     * Sort function for order queue
     */
    private sortQueue(a: ExecutionReport, b: ExecutionReport) {
      if (a.orderTime === b.orderTime) {
        if (a.orderStatus === 'FILLED' && a.orderStatus === b.orderStatus) {
          if (a.side === OrderSideEnum.buy) {
            return parseFloat(a.price) - parseFloat(b.price)
          }
          return parseFloat(b.price) - parseFloat(a.price)
        }
        if (a.side === OrderSideEnum.buy) {
          return parseFloat(b.price) - parseFloat(a.price)
        }
        return parseFloat(a.price) - parseFloat(b.price)
      }
      return a.orderTime - b.orderTime
    }
    /**
     * Spec `231`. Set for the duration of a cancel sweep: a cancel the venue
     * accepted but still answers as NEW keeps the order tracked until the
     * venue's own report finishes it.
     */
    protected cancelSweep = false
    protected override keepsUnconfirmedCancelTracked(_order: Order): boolean {
      return this.cancelSweep
    }
    /**
     * Spec `231` §4.3. Before a start or restart places its ladder: give the
     * venue's reports for cancels it still answers as open a moment to arrive,
     * then ask it about each one left. An order it still calls open is dropped,
     * as the ladder must not count it as a resting level.
     */
    private async settleUnconfirmedCancels(ids: string[]) {
      const resting = () =>
        ids
          .map((id) => this.getOrderFromMap(id))
          .filter(
            (o): o is Order =>
              !!o && ['NEW', 'PARTIALLY_FILLED'].includes(o.status),
          )
      for (
        let waited = 0;
        waited < unconfirmedCancelWait && resting().length;
        waited += unconfirmedCancelStep
      ) {
        await this.sleepBeforeCancelRetry(unconfirmedCancelStep)
      }
      for (const { clientOrderId: id, symbol } of resting()) {
        if (!this.sweepKeyRefusal) {
          const real = await this._handleUnknownOrder(id, symbol)
          if (real?.status === 'FILLED') {
            await this.handleUnknownOrder(real)
          }
        }
        const held = this.getOrderFromMap(id)
        if (held?.status === 'NEW' && !(+held.executedQty > 0)) {
          this.handleLog(
            `Cancel of ${id} was accepted but the exchange never confirmed it. No longer tracked`,
          )
          this.deleteOrder(id)
        }
      }
    }
    /**
     * Cancel all orders<br />
     *
     * Update data in {@link BotHelper#orders}, save to orders collection in db, emit via {@link BotHelper#ioUpdate}<br />
     *
     * After each request run {@link BotHelper#countBalances}<br />
     *
     * @param {boolean} [cancelPartiallyFilled] cancel order with status PARTIALLY FILLED. Default = false
     * @param {boolean} [closing] the bot is closing (stop, close by limit/market,
     *   stop and sell) — not a `start`/`reloadBot` clean-up. Spec `231`.
     */
    /**
     * The first refusal of the running {@link BotHelper#cancelAllOrder} sweep
     * that said the KEY may not cancel. Spec `232`.
     */
    private sweepKeyRefusal?: string | null

    protected override noteCancelRefused(_order: Order, reason: string) {
      if (!this.sweepKeyRefusal && isKeyPermissionRefusal(reason)) {
        this.sweepKeyRefusal = reason
      }
    }

    /**
     * After a close sweep the key was not allowed to finish, tell the user
     * which orders are still on the exchange. They stay tracked as the
     * exchange has them; only the user can cancel them. Spec `232` §4.3.
     */
    private async reportCloseCancelRefused(refusal: string | void) {
      if (!refusal) {
        return
      }
      const left = this.getOrdersByStatusAndDealId({
        status: this.orderStatuses,
      })
      if (!left.length) {
        return
      }
      await this.reportUserRefusal(
        closeCancelRefusedMessage(
          left.map((o) =>
            o.orderId && `${o.orderId}` !== '-1'
              ? `${o.orderId}`
              : o.clientOrderId,
          ),
          refusal,
        ),
        this.data?.settings.pair,
        MessageTypeEnum.error,
      )
    }

    async cancelAllOrder(
      cancelPartiallyFilled = false,
      setErrors = true,
      closing = false,
    ): Promise<string | void> {
      let lastPrice = 0
      let keyRefusal: string | null = null
      if (this.exchange && this.data && this.orders) {
        const lastPriceRequest = await this.getLatestPrice(
          this.data.settings.pair,
        )
        if (lastPriceRequest !== 0) {
          lastPrice = lastPriceRequest
        }
        const newOrders = this.getOrdersByStatusAndDealId({
          status: cancelPartiallyFilled ? this.orderStatuses : 'NEW',
        })
        let i = 0
        // Spec `082` §3 — one venue call for the whole teardown. Nothing in
        // this loop returns early, so every order the batch cancels is also
        // reached by the loop and written down locally.
        await this.primeCancelBatch(newOrders)
        this.sweepKeyRefusal = null
        let skipped = 0
        // Spec `231`. Cancels the venue accepted but whose answer still said
        // NEW: they stay tracked, and are asked again once the loop is done.
        const unconfirmed: string[] = []
        this.cancelSweep = true
        try {
          for (const order of newOrders) {
            i++
            // Spec `232` §4.2: the key may not cancel, so every further
            // cancel is refused the same way — and on Kraken each one extends
            // a lockout of the whole key. The order stays as it is.
            if (this.sweepKeyRefusal) {
              skipped++
              continue
            }
            const cancel = await this.cancelOrderOnExchange(order, setErrors)

            if (cancel?.status === 'FILLED') {
              await this.handleUnknownOrder(cancel)
            }
            if (cancel?.status === 'NEW') {
              unconfirmed.push(order.clientOrderId)
            }
            await this.countBalances(lastPrice)
            if (!this.firstRun) {
              const progress = {
                text: BotProgressCodeEnum.cancelOrder,
                stage: i,
                total: newOrders.length,
                isAllowedToCancel: false,
              }
              this.updateProgress(progress)
            }
          }
          // Spec `231` §4.2. Still held as resting means the venue's report
          // has not arrived; a second cancel makes the venue state it
          // ("already cancelled" goes to the unknown-order lookup) before the
          // caller closes the user stream or places a new ladder. Ahead of a
          // ladder a refusal is not the user's problem: the first cancel was
          // accepted.
          for (const id of unconfirmed) {
            if (this.sweepKeyRefusal) {
              break
            }
            const held = this.getOrderFromMap(id)
            if (!held || !['NEW', 'PARTIALLY_FILLED'].includes(held.status)) {
              continue
            }
            this.handleLog(
              `Cancel of ${id} was accepted but the exchange still reports it open. Cancelling again to confirm`,
            )
            const again = await this.cancelOrderOnExchange(
              held,
              closing && setErrors,
            )
            if (again?.status === 'FILLED') {
              await this.handleUnknownOrder(again)
            }
          }
          if (!closing && unconfirmed.length) {
            await this.settleUnconfirmedCancels(unconfirmed)
            await this.countBalances(lastPrice)
          }
        } finally {
          this.cancelSweep = false
          this.clearCancelBatch()
          keyRefusal = this.sweepKeyRefusal ?? null
          this.sweepKeyRefusal = null
        }
        if (keyRefusal) {
          this.handleWarn(
            `Cancel sweep stopped: the key may not cancel orders (${keyRefusal}). ${skipped} cancel(s) not sent`,
          )
        }
        this.sendEndProcess(true)
      }
      return keyRefusal ?? undefined
    }
    protected async checkPriceToStart() {
      if (!this.data) {
        return true
      }
      const {
        swapType,
        swapSellCount,
        initPriceForStartPrice,
        haveStarted,
        settings: { useStartPrice, startPrice, pair },
      } = this.data
      if (haveStarted) {
        return true
      }
      if (
        useStartPrice &&
        startPrice &&
        startPrice !== '' &&
        startPrice !== '0' &&
        !isNaN(+startPrice)
      ) {
        const latestPrice = await this.getLatestPrice(pair)
        if (latestPrice === 0) {
          return true
        }
        const lp = initPriceForStartPrice ?? latestPrice
        this.swapType = swapType ?? this.swapType
        this.swapSellCount = swapSellCount ?? this.swapSellCount

        if (!swapType) {
          this.updateData({ swapType: this.swapType })
        }
        if (!swapSellCount) {
          this.updateData({ swapSellCount: this.swapSellCount })
        }
        if (!initPriceForStartPrice) {
          this.data.initPriceForStartPrice = lp
          this.updateData({ initPriceForStartPrice: lp })
        }
        if (!initPriceForStartPrice) {
          this.data.previousStatus = BotStatusEnum.open
          this.updateData({ previousStatus: BotStatusEnum.open })
        }
        if (
          (initPriceForStartPrice &&
            initPriceForStartPrice > +startPrice &&
            lp <= +startPrice) ||
          (initPriceForStartPrice &&
            initPriceForStartPrice < +startPrice &&
            lp >= +startPrice)
        ) {
          return true
        }

        if (initPriceForStartPrice && initPriceForStartPrice === +startPrice) {
          return true
        }
        return false
      }
      return true
    }

    override async afterUpdateExchangeInfo(_pairs: Set<string>): Promise<void> {
      const newData = await this.getExchangeInfo(this.data?.settings.pair ?? '')
      const old = this.precisions.get(this.data?.settings.pair ?? '')
      if (
        newData &&
        typeof old !== 'undefined' &&
        newData.priceAssetPrecision < old &&
        this.grids &&
        this.prevGrids &&
        this.initialGrid
      ) {
        this.grids = this.grids.map((g) => ({
          ...g,
          price: this.math.round(g.price, newData.priceAssetPrecision),
        }))
        this.prevGrids = this.prevGrids.map((g) => ({
          ...g,
          price: this.math.round(g.price, newData.priceAssetPrecision),
        }))
        this.initialGrid = this.initialGrid.map((g) => ({
          ...g,
          price: {
            buy: this.math.round(g.price.buy, newData.priceAssetPrecision),
            sell: this.math.round(g.price.sell, newData.priceAssetPrecision),
          },
        }))
      }
    }
    protected clearClassProperties(clearRedis = false, start = false) {
      mutex.clear(this.botId)
      this.lastLogs = []
      this.lastMethods = []
      this.currentMethods = new Map()
      this.zeroFee = false
      if (this.closeOrderTimer) {
        clearTimeout(this.closeOrderTimer)
        this.closeOrderTimer = null
      }
      this.swapAssetsStarted = false
      this.swapAssetData = null
      this.grids = null
      this.initialGrid = null
      this.prevGrids = null
      this.swapLock = false
      this.orders = new Map()
      this.orderStatusMap = new Map()
      this.orderDealMap = new Map()
      // In lockstep with `orders` above: `loadOrders` refills both, and the
      // position rebuild there re-seeds this one (spec `089` §4.3).
      this.positionBooked = new Set()
      this.closeLegBooked = new Set()
      this.lockTpSlCheck = false
      this.lockProcessQueueMethod = false
      this.lastFilled = null
      // A rebuilt ladder starts a new fill sequence. Left over from the old
      // one, a same-side fill at or inside the last price is read as stale by
      // `isLastOrder` and nothing is placed in answer to it (spec 342).
      this.lastOrder = { time: 0, price: 0, side: OrderSideEnum.buy }
      this.userStreamInitialStart = true
      this.blockCheck = false
      this.ignoreErrors = false
      this.runAfterLoadingQueue = []
      this.pairsNotFound = new Set()
      this.stopPriceTimer()
      if (clearRedis) {
        this.clearRedis()
      }
      if (this.statsTimer) {
        clearTimeout(this.statsTimer)
      }
      this.lastStatsCheck = 0
      if (start) {
        // Spec 189 §6: the close latch is reset by a fresh start only. `stop()`
        // ends here too, and un-latching on it let ticks queued behind the stop
        // sell the whole amount again.
        this.stopFilled = false
        this.blockLimit = false
        if (this.closeTimer) {
          this.handleLog(`Clear close timer`)
          clearTimeout(this.closeTimer)
          this.closeTimer = null
        }
        this.statsFinal = false
        this.closingBalances = undefined
        this.setStatsTimer()
      }
      this.precisions = new Map()
    }
    /**
     * Start bot<br />
     *
     * Call {@link BotHelper#loadData} to load bot data from db, create exchange provider<br />
     *
     * Call {@link BotHelper#loadOrders} to load bot order from db<br />
     *
     * Call {@link BotHelper#fillExchangeInfo} to get symbol data from exchange<br />
     *
     * Call {@link BotHelper#cancelAllOrder} to cancel all previous orders to prevent overwriting new orders<br />
     *
     * Call {@link BotHelper#getUserFees} to get current fee for user for bot pair<br />
     *
     * Call {@link BotHelper#loadTodayProfit} to update todays bot profit<br />
     *
     * Call {@link BotHelper#getActiveOrders} to get active orders for bot pair, to check if bot not exceed the limit of orders<br />
     *
     * Call {@link BotHelper#generateGrids} to generate inital prices for grids<br />
     *
     * Call {@link BotHelper#connectAccountStream} to set callback to user account stream<br />
     *
     * Call {@link BotHelper#checkAssets} to set user asstes to {@link BotHelper#userFee}<br />
     *
     * Call {@link BotHelper#swapAssets} to place swap order if needed<br />
     *
     * If bot status not range - if working shift not started - run new working shift, save changes to db, send update vie {@link BotHelper#ioUpdate}  <br />
     */
    async start(restart = false): Promise<void> {
      if (!restart && !this.restartProcess) {
        return await this.runStart(restart)
      }
      // The earlier load left the bot marked as loaded, while the levels a fill
      // is booked against are gone until this one has generated them again.
      const run = (this.loadRun ?? 0) + 1
      this.loadRun = run
      this.loadingComplete = false
      this.runAfterLoadingQueue ??= []
      if (!this.runAfterLoadingQueue.length) {
        this.filledWhileLoading = new Map()
      }
      try {
        await this.runStart(restart)
      } finally {
        // Without a ladder on its way out nothing else releases the queue.
        const released =
          this.loadingComplete && !this.runAfterLoadingQueue.length
        if (this.ladderRun !== run && !released) {
          this.passQueuedFills()
          await this.finishLoading(run)
        }
      }
    }
    /** The load `run` is over: book what filled meanwhile, in order. */
    private async finishLoading(run: number): Promise<void> {
      // A newer reload has taken the queue over and releases it when it ends.
      if (run !== (this.loadRun ?? 0)) {
        return
      }
      this.loadingComplete = true
      await this.runAfterLoading()
    }
    override async runAfterLoading(): Promise<void> {
      await this.drainLoadingQueue()
      if (this.loadingComplete) {
        await super.runAfterLoading()
      }
    }
    /**
     * Each entry leaves the queue before it runs, so a reload that starts
     * meanwhile carries over the ones not run yet, and only those.
     */
    private async drainLoadingQueue(): Promise<void> {
      while (this.loadingComplete && this.runAfterLoadingQueue.length) {
        const next = this.runAfterLoadingQueue.shift()
        try {
          await next?.()
        } catch (e) {
          this.handleWarn(
            `Cannot process a fill queued while loading: ${(e as Error)?.message ?? e}`,
          )
        }
      }
    }
    /** The queued fills belong to a ladder that is gone: only book them. */
    private passQueuedFills() {
      this.ladderPassedFills ??= new Map()
      for (const o of this.filledWhileLoading?.values() ?? []) {
        if (
          o.typeOrder === TypeOrderEnum.regular &&
          !this.ladderPassedFills.has(o.clientOrderId)
        ) {
          this.ladderPassedFills.set(o.clientOrderId, false)
        }
      }
    }
    /**
     * A reload that is about to close the bot books what filled meanwhile
     * first: `stop()` drops the queue, and a fill is booked against the levels.
     */
    private async bookQueuedFillsBeforeClose(): Promise<void> {
      this.blockLimit = true
      if (!this.initialGrid) {
        try {
          await this.generateGrids()
        } catch (e) {
          this.handleWarn(
            `Cannot generate the grid of a failed reload: ${(e as Error)?.message ?? e}`,
          )
        }
      }
      this.passQueuedFills()
      this.loadingComplete = true
      await this.drainLoadingQueue()
    }
    private async runStart(restart: boolean): Promise<void> {
      const _id = this.startMethod('start')
      this.finishLoad = false
      const queued =
        restart || this.restartProcess ? this.runAfterLoadingQueue : []
      this.clearClassProperties(undefined, true)
      this.runAfterLoadingQueue = queued
      const ctx: StartContext = {
        restart: restart || this.restartProcess,
        skipAvailable: false,
        serviceRestart: false,
        ignoreRestartStats: false,
        // The bot service builds the bot with `restart`; a reload sets it too.
        byService: this.restart && !restart && !this.restartProcess,
        startedAt: +new Date(),
        loadMs: 0,
      }
      // Anything `loadData` throws must not escape: the bot's restart would
      // never be accounted for.
      let refusedByLoad: void | boolean = undefined
      let loadFailed = false
      let loadError: unknown
      try {
        refusedByLoad = await this.loadData()
      } catch (e) {
        loadFailed = true
        loadError = e
      }
      ctx.loadMs = +new Date() - ctx.startedAt
      // Read before the "Last balance change not set" downgrade below clears
      // it: a bot brought back by a service restart is never refused.
      const serviceRestartAtEntry = !!this.serviceRestart
      ctx.serviceRestart = serviceRestartAtEntry
      let ended = false
      const end = async (outcome: StartOutcome) => {
        if (ended) {
          return
        }
        ended = true
        await this.onStartEnd(ctx, outcome)
      }
      const notRunning = async (outcome: StartOutcome) => {
        this.serviceRestart = false
        this.finishLoad = true
        await end(outcome)
        this.endMethod(_id)
      }
      // On a reload the book still rests on the venue while
      // `clearClassProperties()` above has emptied `this.orders`, so `stop()`
      // would cancel nothing and close the bot with its orders live. Re-read
      // them and sweep NEW + part-filled, as every other automatic stop does
      // (spec 236).
      const stopBeforeSweep = async () => {
        if (ctx.restart || this.restart) {
          await this.loadRestingOrdersForClose()
          if (ctx.restart) {
            await this.bookQueuedFillsBeforeClose()
          }
          return await this.stop(true)
        }
        return await this.stop()
      }
      // Left running, an unswept reload is a live grid no one manages. Only a
      // reload: a service restart that cannot read its data must not close
      // the bot.
      const closeUnsweptReload = async () => {
        if (!ctx.restart || !this.data || !this.exchange) {
          return
        }
        try {
          await this.loadRestingOrdersForClose()
          await this.bookQueuedFillsBeforeClose()
          await this.stop(true)
        } catch (e) {
          this.handleWarn(
            `Cannot cancel the orders of a failed reload: ${(e as Error)?.message ?? e}`,
          )
        }
      }
      let bookSwept = false
      if (loadFailed) {
        // Not `notRunning`: the data is half-loaded, so the bot must stay
        // inert.
        this.serviceRestart = false
        const reason = (loadError as Error)?.message ?? `${loadError}`
        await end('loadError')
        this.handleErrors(
          `Get error during bot load ${reason}`,
          'start',
          '',
          false,
          false,
          false,
        )
        if (!serviceRestartAtEntry) {
          await this.reportUserRefusal(startFailedMessage(reason))
        }
        await closeUnsweptReload()
        this.endMethod(_id)
        return
      }
      if (refusedByLoad) {
        await notRunning('notStarted')
        return await stopBeforeSweep()
      }
      if (this.data?.status === BotStatusEnum.archive) {
        await notRunning('notStarted')
        return await stopBeforeSweep()
      }
      if (this.data?.exchangeUnassigned) {
        this.handleErrors(`Bot exchange unassigned. Bot will stop`, 'start')
        await notRunning('exchangeUnassigned')
        return await stopBeforeSweep()
      }
      if (
        this.hedge &&
        this.futures &&
        this.futuresStrategy === FuturesStrategyEnum.neutral
      ) {
        this.handleErrors(
          `Bot cannot run in hedge mode. Bot will stop`,
          'start',
        )
        await notRunning('notStarted')
        return await stopBeforeSweep()
      }
      if (!(await this.approveStart(ctx))) {
        await notRunning('refused')
        return await stopBeforeSweep()
      }
      try {
        this.startPriceTimer()
        this.startConsumerHeartbeat()
        const checkStartCondition = await this.checkPriceToStart()
        this.handleLog(`Check start condition: ${checkStartCondition}`)
        if (checkStartCondition && this.data && !this.data.haveStarted) {
          this.data.haveStarted = true

          this.updateData({
            haveStarted: true,
            //@ts-ignore
            swapType: null,
            //@ts-ignore
            swapSellCount: null,
            //@ts-ignore
            initPriceForStartPrice: null,
          })
        }
        if (this.data) {
          this.data.status = checkStartCondition
            ? BotStatusEnum.open
            : BotStatusEnum.range
        }
        if (this.data && this.profitCurrencyChanged) {
          this.profitCurrencyChanged = false
          const price = await this.getLatestPrice(this.data.settings.pair)
          if (price !== 0) {
            const old = this.data.profit.total
            const oldFree = this.data.profit.freeTotal
            this.data.profit.total =
              old *
              (this.data.settings.profitCurrency === 'base' ? 1 / price : price)
            this.data.profit.freeTotal =
              oldFree *
              (this.data.settings.profitCurrency === 'base' ? 1 / price : price)
            const converted: Partial<ClearBotSchema> = {
              profit: this.data.profit,
            }
            if (typeof this.data.bookedSinceBaseline === 'number') {
              this.data.bookedSinceBaseline *=
                this.data.settings.profitCurrency === 'base' ? 1 / price : price
              converted.bookedSinceBaseline = this.data.bookedSinceBaseline
            }
            this.emit('bot settings update', converted)
            this.updateData(converted)
            this.handleLog(
              `Profit currency changed. Recalculate profit. Old: ${old}, new: ${this.data.profit.total}`,
            )
          }
        }
        await this.fillExchangeInfo()

        await this.loadOrders()
        ctx.loadMs = +new Date() - ctx.startedAt
        this.onStartLoaded(ctx)
        await this.getUserFees()
        await this.generateGrids()
        if (this.data?.initialPrice) {
          await this.generateInitialBalances(
            this.data.initialPrice,
            this.data.initialPriceFrom,
            true,
          )
        }
        if (
          this.serviceRestart &&
          !this.data?.realInitialBalances &&
          !this.data?.lastBalanceChange
        ) {
          this.handleLog('Last balance change not set, perform full restart')
          this.serviceRestart = false
        }
        this.avgPrice()
        if (!this.serviceRestart) {
          if (this.restart) {
            await this.sweepForRestart()
          } else {
            await this.cancelAllOrder()
          }
          bookSwept = true
          if (!this.restart) {
            if (this.data) {
              this.handleLog('Reset real initial balances by start')
              this.data.realInitialBalances = null
              this.data.lastBalanceChange = null
              this.updateData({
                realInitialBalances: null,
                lastBalanceChange: null,
              })
            }
            await this.noteLadderUnplaced()
          }
        }
        // Spec 366: once the book is swept the grid is placed again, and that
        // needs the pair's trading rules and this connection's fee for it.
        // Without either, `swapAssets` skipped silently and the bot showed as
        // running with no orders. A service restart keeps its resting grid,
        // so it is not checked here. A miss is re-read past the cache first.
        let feeMissing = false
        if (bookSwept && this.data && !this.pairsNotFound.size) {
          const { pair } = this.data.settings
          if (await this.confirmPairMissing(pair)) {
            this.pairsNotFound.add(pair)
          } else if (await this.confirmUserFeeMissing(pair)) {
            feeMissing = true
          }
        }
        if (this.pairsNotFound.size || feeMissing) {
          this.handleWarn(
            feeMissing
              ? `User fee not found. Bot will stop`
              : `Exchange info not found. Bot will stop`,
          )
          // The bot stops here — on a service restart too — so say why.
          await this.reportUserRefusal(
            this.pairsNotFound.size || !this.data
              ? exchangeInfoMissingStopMessage([...this.pairsNotFound])
              : userFeeMissingStopMessage(this.data.settings.pair),
          )
          this.ignoreErrors = true
          this.serviceRestart = false
          if (ctx.restart) {
            await this.bookQueuedFillsBeforeClose()
          }
          await this.stop(true)
          if (this.data) {
            this.data.status = BotStatusEnum.closed
            await this.updateData({ status: this.data.status })
            this.emit('bot settings update', { status: this.data.status })
            this.ignoreErrors = false
            await notRunning('pairsMissing')
            return
          }
          this.ignoreErrors = false
        }
        if (this.data) {
          const { pair } = this.data.settings
          const ed = await this.getExchangeInfo(pair)
          const activeOrders = await this.getActiveOrders(pair)
          let thisActiveOrders =
            (this.data?.settings.useOrderInAdvance &&
            this.data.settings.ordersInAdvance
              ? this.data.settings.ordersInAdvance
              : this.data?.settings.levels) || 0
          const thisNewOrders = this.getOrdersByStatusAndDealId({
            defaultStatuses: true,
          }).length

          if (thisNewOrders > 0) {
            thisActiveOrders = thisActiveOrders - thisNewOrders
          }
          if (
            activeOrders + thisActiveOrders > (ed?.maxOrders || 0) &&
            !this.data?.paperContext
          ) {
            await notRunning('limitsExceeded')
            return this.handleErrors(
              `This bot cannot run, due to max amout of orders on this symbol.\nMax amount - ${ed?.maxOrders}, active orders - ${activeOrders}, this bot orders - ${thisActiveOrders}`,
              'start()',
            )
          }
        }

        // Only a user-initiated start is guarded. `restartProcess` marks a
        // settings-edit reload; `restart` alone does not, because `reloadBot`
        // clears it when the edit asks for a new start order.
        if (
          !this.restart &&
          !ctx.restart &&
          !serviceRestartAtEntry &&
          (await this.refuseStartBelowMinimumBudget())
        ) {
          await notRunning('limitsExceeded')
          return
        }
        if (checkStartCondition) {
          await this.swapAssets()
        }
        if (this.data) {
          if (this.data.status === 'open') {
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
            const data = {
              status: 'open' as BotStatusEnum.open,
              workingShift: this.trimWorkingShift(this.data.workingShift),
              workingTimeNumber: this.getWorkingTimeNumber(),
            }
            this.updateData(data)
            this.emit('bot settings update', data)
          }
          if (this.data.status === BotStatusEnum.range) {
            const data = { status: this.data.status }
            this.updateData(data)
            this.emit('bot settings update', data)
          }
        }

        if (this.restart) {
          this.restart = false
        }
        if (this.serviceRestart) {
          this.serviceRestart = false
        }
        this.finishLoad = true
        await end('started')
      } catch (e) {
        this.serviceRestart = false
        await end('failed')
        this.handleErrors(
          `Get error during bot start`,
          'start',
          '',
          false,
          false,
          false,
        )
        // Answer a start the user asked for; a service restart stays quiet.
        if (!serviceRestartAtEntry) {
          await this.reportUserRefusal(
            startFailedMessage((e as Error)?.message ?? `${e}`),
          )
        }
        if (!bookSwept) {
          await closeUnsweptReload()
        }
      }
      this.finishLoad = true
      this.secondRestart = false
      this.endMethod(_id)
    }
    /**
     * May this start go ahead? Asked once the bot's data is loaded and before
     * anything is placed. An override that answers no tells the user why.
     */
    protected async approveStart(_ctx: StartContext): Promise<boolean> {
      return true
    }

    /** A take profit or stop loss level was reached. */
    protected onTpSlTriggered(
      result: TpSlReturn.sl | TpSlReturn.tp,
      text: string,
    ): void {
      if (!this.alertsOn) {
        return
      }
      this.alertUser(
        'gridCloseTrigger',
        `Grid ${result === TpSlReturn.sl ? 'stop loss' : 'take profit'} reached`,
        [text],
      )
    }

    /** The price has just left the bot's range. */
    protected async onPriceOutOfRange(msg: PriceMessage): Promise<void> {
      if (!this.alertsOn || !this.data) {
        return
      }
      const now = Date.now()
      // Once a day: a price at the edge of the range crosses it all the time.
      if (
        now - (this.data.settings.lastPriceRangeAlert ?? 0) <=
        24 * 60 * 60 * 1000
      ) {
        return
      }
      const { lowPrice, topPrice } = this.data.settings
      this.alertUser('priceOutOfRange', `Price out of range: ${msg.symbol}`, [
        `Price: ${msg.price}`,
        `Range: ${lowPrice} – ${topPrice}`,
      ])
      this.data.settings.lastPriceRangeAlert = now
      this.updateData({ lastPriceRangeAlert: now } as never)
    }

    /** Spec 430: a running move, so ticks never start a second one. */
    private gridTrailingBusy = false
    /** The move a tick first wanted, and when; applied once it has held. */
    private gridTrailingArmed: { key: string; at: number } | null = null

    /** Spec 430: the stored trailing state, when it still describes the range. */
    private currentGridTrailing(): GridTrailingState | null {
      const d = this.data
      if (!d?.gridTrailing || this.botType !== BotType.grid) {
        return null
      }
      return gridTrailingStateValid(d.settings, d.gridTrailing)
        ? d.gridTrailing
        : null
    }

    /** Spec 619: the last trailing move, while no fill is newer than it. */
    private trailingMoveAnchor() {
      return gridTrailingMoveAnchor(
        this.currentGridTrailing(),
        this.initialGrid,
        !!this.data?.settings.futures,
        this.lastFilled?.updateTime,
      )
    }

    /**
     * A long or short futures ladder is reduce-only on one side, so its split
     * has to keep matching the position: it stays on the last fill. Any other
     * ladder keeps the price it was placed from until a newer fill.
     */
    private ladderFollowsPrice() {
      return (
        !!this.data &&
        (!this.data.settings.futures ||
          this.futuresStrategy === FuturesStrategyEnum.neutral)
      )
    }

    /**
     * What placed the current ladder, while no fill is newer: the last trailing
     * move, or the live price it was placed from (spec 620).
     */
    private ladderAnchorSinceFill() {
      const d = this.data
      const live =
        d && this.ladderFollowsPrice()
          ? gridLiveAnchorPoint(
              d.gridLiveAnchor,
              d.settings,
              this.lastLadderEventAt(),
            )
          : null
      return live ?? this.trailingMoveAnchor()
    }

    /** The last fill or trailing move, whichever is newer. */
    private lastLadderEventAt() {
      return Math.max(
        this.lastFilled?.updateTime ?? 0,
        this.currentGridTrailing()?.lastMoveAt ?? 0,
      )
    }

    /**
     * Spec 620 §5: a start took the orders down and may still be refused before
     * it places any. Until a ladder stands, the last fill anchors nothing.
     */
    private async noteLadderUnplaced() {
      if (!this.ladderFollowsPrice()) {
        return
      }
      await this.saveLivePriceAnchor(0)
    }

    private ladderUnplaced() {
      return (
        this.ladderFollowsPrice() &&
        gridLadderUnplaced(this.data?.gridLiveAnchor, this.lastLadderEventAt())
      )
    }

    /** Spec 620: the settings the ladder was last placed for, on a reload. */
    private settingsBeforeEdit: object | null = null

    /**
     * Where a ladder the user started or edited is placed from. No price means
     * the latest one, read by `limitOrders`.
     */
    private async userStartAnchor(): Promise<{
      side: OrderSideEnum
      price?: number
    }> {
      const d = this.data
      const before = this.settingsBeforeEdit
      this.settingsBeforeEdit = null
      if (!d) {
        return { side: OrderSideEnum.buy }
      }
      const { pair, lowPrice, topPrice, futures } = d.settings
      const rangeEdited =
        !futures && !!before && gridRangeChanged(before, d.settings)
      const keepsLadder = this.restart && !this.ladderUnplaced()
      if (keepsLadder) {
        const placed = rangeEdited
          ? this.trailingMoveAnchor()
          : this.ladderAnchorSinceFill()
        if (placed) {
          return placed
        }
      }
      const live = this.ladderFollowsPrice()
        ? await this.getLatestPrice(pair)
        : 0
      // The ladder was placed after the last fill, on a range it no longer has:
      // that fill is from an earlier run and says nothing about this one.
      const fillOfEarlierRun =
        !!futures &&
        this.ladderFollowsPrice() &&
        (d.gridLiveAnchor?.at ?? 0) > this.lastLadderEventAt()
      if (keepsLadder && this.lastFilled && !fillOfEarlierRun) {
        const price = parseFloat(this.lastFilled.price)
        const side =
          this.lastFilled.side === 'BUY'
            ? OrderSideEnum.buy
            : OrderSideEnum.sell
        // A fill outside the current grid belongs to a range the user has
        // since moved away from; anchoring on it would split the new grid
        // around a stale price (e.g. every level a SELL, some below market).
        // One still inside an edited range is as stale once the price has
        // passed an order of the ladder it gives.
        const onGrid = this.isPriceOnCurrentGrid(price)
        const passed =
          onGrid &&
          rangeEdited &&
          live > 0 &&
          ladderCrossesPrice(
            (await this.generateCurrentGrids(
              price,
              side,
              false,
              false,
              true,
            )) ?? [],
            live,
          )
        if (onGrid && !passed) {
          if (rangeEdited && d.gridLiveAnchor) {
            await this.saveGridLiveAnchor(null)
          }
          return { side, price }
        }
        this.handleLog(
          onGrid
            ? `Range edited and the price ${live} has left the last fill ${price}, place orders from the latest price`
            : `Last filled price ${this.lastFilled.price} is outside the grid ${lowPrice}-${topPrice}, place orders from the latest price`,
        )
      }
      if (!(live > 0)) {
        return { side: OrderSideEnum.buy }
      }
      await this.saveLivePriceAnchor(live)
      return { side: OrderSideEnum.buy, price: live }
    }

    /** The current range's ladder is placed from this price; 0 when none is. */
    private async saveLivePriceAnchor(price: number) {
      if (!this.data) {
        return
      }
      const { lowPrice, topPrice, levels } = this.data.settings
      await this.saveGridLiveAnchor({
        price,
        at: Date.now(),
        low: +lowPrice,
        top: +topPrice,
        levels: +levels,
      })
    }

    private async saveGridLiveAnchor(gridLiveAnchor: GridLiveAnchor | null) {
      if (!this.data) {
        return
      }
      this.data.gridLiveAnchor = gridLiveAnchor
      await this.updateData({ gridLiveAnchor })
    }

    protected override gridTrailingPin(): number {
      const st = this.currentGridTrailing()
      return st && !st.levelBase && gridTrailingOn(this.data!.settings)
        ? st.levelQuote
        : 0
    }

    protected override gridTrailingBasePin(): number {
      const st = this.currentGridTrailing()
      return st?.levelBase && gridTrailingOn(this.data!.settings)
        ? st.levelBase
        : 0
    }

    private gridTrailingEvent(description: string) {
      if (!this.shouldProceed()) {
        return
      }
      this.botEventDb.createData({
        userId: this.userId,
        botId: this.botId,
        event: GRID_TRAILING_EVENT,
        botType: this.botType,
        description,
        paperContext: !!this.data?.paperContext,
      })
    }

    private async saveGridTrailing(state: GridTrailingState) {
      if (!this.data) {
        return
      }
      this.data.gridTrailing = state
      await this.updateData({ gridTrailing: state })
      this.emit('bot settings update', { gridTrailing: state })
    }

    /**
     * Spec 430 §5.3: on a price tick, move the grid up one step or add one
     * level below it. A move is a range change plus the normal diff: the
     * book is not cancelled and the bot is not reloaded.
     */
    protected async gridTrailingTick(msg: PriceMessage): Promise<void> {
      const d = this.data
      if (
        !d ||
        this.gridTrailingBusy ||
        this.botType !== BotType.grid ||
        // A start-up swap still in flight, or no level list yet.
        (!!this.swapAssetData && this.swapAssetData.status !== 'FILLED') ||
        !this.initialGrid ||
        this.isGridClosing() ||
        (d.status !== BotStatusEnum.open && d.status !== BotStatusEnum.range) ||
        !gridTrailingOn(d.settings)
      ) {
        return
      }
      this.gridTrailingBusy = true
      try {
        let state = this.currentGridTrailing()
        if (!state) {
          // Futures levels are sized in base (spec 433): pin the base
          // quantity; levelQuote is its value at the start, for reference.
          const levelBase = d.settings.futures ? this.lastGridBaseAmount : 0
          const levelQuote = d.settings.futures
            ? levelBase * msg.price
            : this.lastGridQuoteAmount
          if (!(levelQuote > 0)) {
            return
          }
          state = initGridTrailingState(d.settings, levelQuote, levelBase)
          await this.saveGridTrailing(state)
        }
        const now = Date.now()
        const plan = planGridTrailing({
          settings: d.settings,
          state,
          price: msg.price,
          now,
        })
        if (plan.kind === 'none') {
          this.gridTrailingArmed = null
          return
        }
        // A price that crosses the trigger usually crosses levels too, and the
        // venue reports those fills a moment after the price. A move made
        // before they are processed lets a late fill re-place the levels it
        // passed on the moved list, above (or below) the market, where they
        // fill at once. Apply a move only once the trigger has held and the
        // order queue has been quiet for a few seconds (spec 433).
        const key =
          plan.kind === 'stop' ? `stop-${plan.dir}` : `${plan.kind}-${plan.newLow}`
        if (this.gridTrailingArmed?.key !== key) {
          this.gridTrailingArmed = { key, at: now }
        }
        if (
          plan.kind !== 'stop' &&
          (now - this.gridTrailingArmed.at < GRID_TRAILING_SETTLE_MS ||
            this.orderQueue.length > 0 ||
            this.lockProcessQueueMethod ||
            now - this.lastOrderQueueAt < GRID_TRAILING_SETTLE_MS)
        ) {
          return
        }
        this.gridTrailingArmed = null
        await this.applyGridTrailing(plan, state, now)
      } catch (e) {
        this.handleWarn(`Grid trailing: ${(e as Error)?.message ?? e}`)
      } finally {
        this.gridTrailingBusy = false
      }
    }

    private async applyGridTrailing(
      plan: Exclude<GridTrailingPlan, { kind: 'none' }>,
      state: GridTrailingState,
      now: number,
    ) {
      const d = this.data
      if (!d) {
        return
      }
      const s = d.settings
      const stop = async (
        dir: 'up' | 'down',
        reason: 'limit' | 'minOrder' | 'balance' | 'leverage',
        text: string,
      ) => {
        const already =
          state.stopped?.dir === dir && state.stopped.reason === reason
        const next = applyGridTrailingPlan(
          s,
          state,
          { kind: 'stop', dir, reason },
          now,
        ).state
        await this.saveGridTrailing(next)
        if (!already) {
          this.gridTrailingEvent(text)
        }
      }
      if (plan.kind === 'stop') {
        await stop(
          plan.dir,
          plan.reason,
          plan.dir === 'up'
            ? `Trailing up stopped at your limit ${s.trailingUpLimit}`
            : `Trailing down stopped at your limit ${s.trailingDownLimit}`,
        )
        return
      }
      const ed = await this.getExchangeInfo(s.pair)
      if (!ed) {
        return
      }
      const quoteAsset = ed.quoteAsset.name
      if (plan.kind === 'up') {
        // Never cancel a level that is part filled (§5.3 step 5).
        const partial = this.getOrdersByStatusAndDealId({
          status: 'PARTIALLY_FILLED',
        }).some((o) => +o.price < plan.newLow * (1 - 1e-9))
        if (partial) {
          return
        }
        const qty = state.levelBase || state.levelQuote / plan.placePrice
        if (
          qty < (ed.baseAsset.minAmount ?? 0) ||
          qty * plan.placePrice < (ed.quoteAsset.minAmount ?? 0)
        ) {
          await stop(
            'up',
            'minOrder',
            'Trailing up stopped: the order size is below the exchange minimum',
          )
          return
        }
      } else if (plan.kind === 'downShift') {
        // Futures shift down (spec 433): the dropped level is the top one.
        // Never cancel it while part filled.
        const partial = this.getOrdersByStatusAndDealId({
          status: 'PARTIALLY_FILLED',
        }).some(
          (o) =>
            +o.price >
            plan.newTop * (1 + +(s.sellDisplacement ?? 0)) * (1 + 1e-9),
        )
        if (partial) {
          return
        }
        // A base-sized level is worth less lower down: stop before the venue
        // would refuse it for its minimum value.
        const qty = state.levelBase ?? 0
        if (qty > 0 && qty * plan.newLow < (ed.quoteAsset.minAmount ?? 0)) {
          await stop(
            'down',
            'minOrder',
            'Trailing down stopped: the order size is below the exchange minimum',
          )
          return
        }
      } else {
        const balances = await this.getBalancesFromExchange()
        if (balances && balances.status === StatusEnum.ok && balances.data) {
          const free =
            balances.data.find((a) => a.asset === quoteAsset)?.free ?? 0
          if (free < plan.addedQuote * (1 + (await this.feeRateForTrailing()))) {
            await stop(
              'down',
              'balance',
              `Trailing down paused: not enough free ${quoteAsset} for the next level (needs ${this.math.round(plan.addedQuote, 2)})`,
            )
            return
          }
        }
      }
      // Spec 433 §4.4: on futures a one-direction move carries the price stop
      // loss with it. Computed on the settings before the move.
      const slAfter = gridTrailingStopLossAfter(s, plan)
      const applied = applyGridTrailingPlan(s, state, plan, now)
      const ch = applied.settings
      const next = {
        lowPrice: ch.lowPrice ?? +s.lowPrice,
        topPrice: ch.topPrice ?? +s.topPrice,
        levels: ch.levels ?? +s.levels,
        budget: ch.budget ?? +s.budget,
      }
      const px = (v: number | string) =>
        this.math.round(+v, ed.priceAssetPrecision)
      // Shift the level list the bot already trades instead of regenerating
      // it: a geometric grid compounds from its rounded low, so a rebuild from
      // a new low can land existing levels a tick off and re-place their
      // orders. Only the added level is new (spec 430 §5.3).
      const level = (price: number): InitialGrid['price'] => ({
        buy: px(price),
        sell: px(price * (1 + +(s.sellDisplacement ?? 0))),
      })
      const current = this.initialGrid
      const shifted =
        current && current.length === +s.levels + 1
          ? plan.kind === 'up'
            ? [
                ...current.slice(1).map((g) => g.price),
                level(next.topPrice),
              ]
            : plan.kind === 'downShift'
              ? [
                  level(next.lowPrice),
                  ...current.slice(0, -1).map((g) => g.price),
                ]
              : [level(next.lowPrice), ...current.map((g) => g.price)]
          : null
      const grids: InitialGrid[] | null = shifted
        ? shifted.map((price, number) => ({
            number,
            price,
            type: TypeOrderEnum.regular,
          }))
        : await this.generateBasicGrids({
            pair: s.pair,
            lowPrice: next.lowPrice,
            topPrice: next.topPrice,
            levels: next.levels,
            sellDisplacement: s.sellDisplacement,
            gridType: s.gridType,
          })
      if (!grids || grids.length < 2 || !this.data) {
        return
      }
      const before = `${px(s.lowPrice)}–${px(s.topPrice)}`
      // Synchronous from here to limitOrders: a fill's limitOrders must never
      // see the new range with the old level list.
      const slBefore = s.slLowPrice
      const slNext = slAfter !== null ? px(slAfter) : null
      this.data.settings = {
        ...this.data.settings,
        ...next,
        ...(slNext !== null ? { slLowPrice: slNext } : {}),
      }
      this.initialGrid = grids
      this.data.gridTrailing = applied.state
      const set: Record<string, unknown> = {
        'settings.lowPrice': next.lowPrice,
        'settings.topPrice': next.topPrice,
        'settings.levels': next.levels,
        'settings.budget': next.budget,
        gridTrailing: applied.state,
      }
      if (slNext !== null) {
        set['settings.slLowPrice'] = slNext
      }
      if (plan.kind === 'down' && this.data.initialBalances) {
        // New capital, not profit (spec 430 §5.4).
        this.data.initialBalances = {
          ...this.data.initialBalances,
          quote: +this.data.initialBalances.quote + plan.addedQuote,
        }
        set.initialBalances = this.data.initialBalances
      }
      await this.updateData(set)
      this.emit('bot settings update', {
        settings: this.data.settings,
        gridTrailing: applied.state,
        ...(set.initialBalances
          ? { initialBalances: this.data.initialBalances }
          : {}),
      })
      const after = `${px(next.lowPrice)}–${px(next.topPrice)}`
      this.gridTrailingEvent(
        plan.kind === 'up'
          ? `Grid moved up: ${before} → ${after} (move ${applied.state.movesUp})`
          : plan.kind === 'downShift'
            ? `Grid moved down: ${before} → ${after} (move ${applied.state.movesDown ?? 0})`
            : `Grid extended down: buy level added at ${px(grids[0].price.buy)}, extra funds ${this.math.round(plan.addedQuote, 2)} ${quoteAsset} (${applied.state.levelsAddedDown} level${applied.state.levelsAddedDown === 1 ? '' : 's'} below start: ${this.math.round(applied.state.extraQuote, 2)} ${quoteAsset})`,
      )
      if (slNext !== null) {
        this.gridTrailingEvent(
          `Stop loss moved with the grid: ${px(slBefore ?? 0)} → ${slNext}`,
        )
      }
      this.handleLog(
        `Grid trailing ${plan.kind}: ${before} -> ${after}, levels ${next.levels}`,
      )
      if (plan.kind === 'downShift') {
        // Price is below the new low, so every level sits above it: the new
        // lowest level is the gap and every other level is a sell.
        await this.limitOrders(
          this.botId,
          OrderSideEnum.sell,
          grids[0].price.buy,
        )
        return
      }
      const gap =
        plan.kind === 'up'
          ? grids[grids.length - 1].price.buy
          : grids[1].price.buy
      await this.limitOrders(this.botId, OrderSideEnum.buy, gap)
    }

    private async feeRateForTrailing(): Promise<number> {
      const fee = this.data ? await this.getUserFee(this.data.settings.pair) : null
      return fee?.maker ?? 0.001
    }

    /** The bot's data and orders are loaded; its work is not restored yet. */
    protected onStartLoaded(_ctx: StartContext): void {
      return
    }

    /** The start is over. Called exactly once per `start()`. */
    protected async onStartEnd(
      ctx: StartContext,
      outcome: StartOutcome,
    ): Promise<void> {
      // A bot whose load threw is inert: signals must not reach it.
      if (ctx.byService && outcome !== 'loadError') {
        reportRestartFinished(this.botId)
      }
    }

    /**
     * Put the bot's resting orders (NEW / PARTIALLY_FILLED) back in the
     * in-memory book from the database, so a stop that follows a refused reload
     * can cancel them. Same order set loadOrders() tracks: swap orders are
     * `swapAssetData`'s, liquidation/br rows are never cancelled by a bot.
     */
    private async loadRestingOrdersForClose() {
      const rows = await this._loadOrders(
        {
          botId: this.botId,
          status: { $in: ['NEW', 'PARTIALLY_FILLED'] },
          typeOrder: {
            $nin: [
              TypeOrderEnum.swap,
              TypeOrderEnum.liquidation,
              TypeOrderEnum.br,
            ],
          },
        },
        true,
      )
      for (const o of rows) {
        this.setOrder({ ...o }, false)
      }
      if (rows.length) {
        this.handleLog(
          `Start refused on reload: ${rows.length} resting order(s) loaded to cancel`,
        )
      }
    }
    /**
     * Entry price the close leg of `data.position` is valued against (spec 099).
     *
     * A NEUTRAL grid books its round trips pairwise at grid-level prices, so
     * the position left at close is exactly the fills no paired transaction
     * booked — not `position.price`, which still averages every fill that ever
     * added to the position, paired ones included. Their net cash is the entry.
     * Everything else, or a ledger that does not net to the position, keeps
     * `position.price`.
     */
    private async closeEntryPrice(closeOrderId: string): Promise<number> {
      const position = this.data?.position
      if (!this.data || !position || !this.usesUnpairedEntry) {
        return position?.price ?? 0
      }
      const read = await this.readUnpairedEntry(position, closeOrderId)
      if ('fallback' in read) {
        this.handleWarn(read.fallback)
        return position.price
      }
      this.handleLog(
        `Close entry: ${read.entry} from unpaired fills (position price ${position.price})`,
      )
      return read.entry
    }
    /** `closeEntryPrice()` departs from `position.price` only here (spec 099). */
    private get usesUnpairedEntry() {
      return !this.coinm && this.futuresStrategy === FuturesStrategyEnum.neutral
    }
    /**
     * The unpaired-fills entry of `position`, or why it falls back to
     * `position.price`. `fill` stands in for its own ledger row, which may not
     * be written as FILLED yet when a fill triggers the read.
     */
    private async readUnpairedEntry(
      position: ClearBotSchema['position'],
      closeOrderId: string,
      fill?: Order,
    ): Promise<{ entry: number } | { fallback: string }> {
      try {
        const [orders, transactions] = await Promise.all([
          this.ordersDb.readData(
            {
              botId: this.botId,
              // Same rows `loadOrders` rebuilds the position from: a regular
              // level cancelled after a partial fill counts (spec 420).
              $or: [
                {
                  status: 'FILLED',
                  typeOrder: {
                    $in: [TypeOrderEnum.regular, TypeOrderEnum.stop],
                  },
                },
                {
                  status: { $in: ['CANCELED', 'EXPIRED'] },
                  typeOrder: TypeOrderEnum.regular,
                  executedQty: { $nin: ['0', '', null] },
                },
              ],
            },
            {
              clientOrderId: 1,
              side: 1,
              price: 1,
              origQty: 1,
              executedQty: 1,
              updateTime: 1,
              typeOrder: 1,
              // `isPositionFill` below rejects a row without it (spec 472).
              status: 1,
            },
            {},
            true,
          ),
          this.transactionDb.readData(
            {
              idBuy: { $ne: '' },
              idSell: { $ne: '' },
              botId: this.botId,
              userId: this.userId,
            },
            { idBuy: 1, idSell: 1 },
            {},
            true,
          ),
        ])
        if (
          orders.status !== StatusEnum.ok ||
          transactions.status !== StatusEnum.ok
        ) {
          throw new Error(
            orders.status !== StatusEnum.ok
              ? orders.reason
              : (transactions as { reason: string }).reason,
          )
        }
        const rows = fill
          ? [
              ...orders.data.result.filter(
                (o) => o.clientOrderId !== fill.clientOrderId,
              ),
              fill,
            ]
          : orders.data.result
        const paired = new Set<string>()
        for (const t of transactions.data.result) {
          if (t.idBuy && t.idSell) {
            paired.add(t.idBuy)
            paired.add(t.idSell)
          }
        }
        // Same slice `loadOrders` rebuilds the position from.
        const since = Math.max(
          this.data?.lastPositionChange ?? 0,
          ...rows
            .filter(
              (o) =>
                o.typeOrder === TypeOrderEnum.stop &&
                o.clientOrderId !== closeOrderId,
            )
            .map((o) => o.updateTime ?? 0),
        )
        let netQty = 0
        let netQuote = 0
        for (const o of rows) {
          if (
            o.typeOrder !== TypeOrderEnum.regular ||
            !isPositionFill(o) ||
            o.updateTime <= since ||
            paired.has(o.clientOrderId)
          ) {
            continue
          }
          const sign = o.side === OrderSideEnum.buy ? 1 : -1
          const qty = +(o.executedQty ?? '0') || +o.origQty
          netQty += sign * qty
          netQuote -= sign * qty * +o.price
        }
        const signedPosition =
          (position.side === PositionSide.SHORT ? -1 : 1) * position.qty
        const entry =
          (position.side === PositionSide.SHORT ? netQuote : -netQuote) /
          position.qty
        if (
          Math.abs(netQty - signedPosition) >
            1e-8 * Math.max(1, position.qty) ||
          !(entry > 0) ||
          !isFinite(entry)
        ) {
          return {
            fallback: `Close entry: unpaired fills net ${netQty} against position ${signedPosition}, using position price ${position.price}`,
          }
        }
        return { entry }
      } catch (e) {
        return {
          fallback: `Close entry: cannot read the ledger (${(e as Error)?.message ?? e}), using position price ${position.price}`,
        }
      }
    }
    /**
     * Entry the value-changed TP/SL values the open position against: the one
     * `closeEntryPrice()` would book the close at (spec 117). `tpSl()` runs
     * per price tick and stays synchronous, so it reads this cache, keyed to
     * the position it was computed for; the ledger is read after each fill's
     * transaction is booked, and once from the tick for a position no fill
     * refreshed (restart, settings change). `null` until that refresh lands:
     * the check is skipped rather than decided on `position.price` (spec 135).
     */
    private tpSlEntryPrice(
      position: ClearBotSchema['position'],
    ): number | null {
      if (position.qty === 0 || !this.usesUnpairedEntry) {
        return position.price
      }
      const cached = this.tpSlEntry
      if (
        cached &&
        cached.side === position.side &&
        cached.qty === position.qty &&
        cached.price === position.price
      ) {
        return cached.entry
      }
      if (!this.tpSlEntryPending) {
        this.refreshTpSlEntry()
      }
      return null
    }
    private refreshTpSlEntry(fill?: Order): Promise<void> {
      // Spec 287: every neutral grid, whatever its TP/SL. Its realized is
      // booked per matched pair, so the held coins are worth this entry.
      if (!this.data?.settings || !this.futures || !this.usesUnpairedEntry) {
        return this.tpSlEntryQueue
      }
      // Chained, so the last refresh to finish is the last one started.
      this.tpSlEntryPending += 1
      this.tpSlEntryQueue = this.tpSlEntryQueue.then(async () => {
        try {
          const position = this.data?.position
          if (!position || position.qty === 0) {
            return
          }
          const read = await this.readUnpairedEntry(position, '', fill)
          const entry = 'entry' in read ? read.entry : position.price
          this.tpSlEntry = { ...position, entry }
          this.handleDebug(
            `TP/SL entry: ${entry} for ${position.side} ${position.qty} (position price ${position.price})`,
          )
          // Spec 124: the run-up/drawdown, live stats and the dashboard value
          // the position against this same entry.
          if (this.data) {
            const closeEntry = { ...this.tpSlEntry }
            this.data.closeEntry = closeEntry
            this.updateData({ closeEntry })
            this.emit('bot settings update', { closeEntry })
          }
        } catch (e) {
          // A rejected queue would never refresh again, and a cold entry
          // skips the check (spec 135).
          this.handleWarn(
            `TP/SL entry: refresh failed (${(e as Error)?.message ?? e})`,
          )
        } finally {
          this.tpSlEntryPending -= 1
        }
      })
      return this.tpSlEntryQueue
    }
    /**
     * Spec 276. The fee of the fill that closed `qty` of a futures position, in
     * the unit the close leg's PnL is booked in (price × qty). The venue's
     * observed fee (signed, a rebate is negative; spec 434 §2.7: every grid
     * bot, flagged or not), scaled to `qty` when the order
     * executed more; otherwise the stored rate it traded at (taker or maker,
     * `estimatedFeeRate`) on the notional.
     */
    private async closeLegFeeQuote(result: Order, qty: number) {
      const price = +result.price
      if (!this.data || !(qty > 0) || !(price > 0)) {
        return 0
      }
      // Spec 434 §2.7: every grid bot books the observed (signed) fee.
      const observed = observedFeeOnSide(
        observedFeeSplit(
          result,
          this.data.symbol.baseAsset,
          this.data.symbol.quoteAsset,
        ),
        'quote',
        price,
      )
      if (observed !== null) {
        const executed = +result.executedQty
        return executed > qty ? (observed * qty) / executed : observed
      }
      // Spec 304: a close that took liquidity (MARKET, or a LIMIT filled on
      // arrival) paid taker, not maker.
      return (
        price *
        qty *
        estimatedFeeRate(result, await this.getUserFee(result.symbol))
      )
    }
    /**
     * @param closedQty the part of the position `result` closed, when it
     *   closed only part of it (spec 273). Defaults to the whole position.
     */
    protected async profitAfterPositionClosed(
      result: Order,
      closedQty?: number,
    ) {
      if (!this.data || !this.futures || this.data.position.qty === 0) {
        return
      }
      const { side } = this.data.position
      const qty =
        closedQty === undefined
          ? this.data.position.qty
          : Math.min(closedQty, this.data.position.qty)
      const price = await this.closeEntryPrice(result.clientOrderId)
      if (!this.data || this.data.position.qty === 0) {
        return
      }
      // Spec 276: the close fill's fee is a fraction of its notional, not of
      // the PnL, so it is subtracted, not multiplied in.
      const profit =
        (side === PositionSide.LONG
          ? +result.price * qty - price * qty
          : price * qty - +result.price * qty) -
        (await this.closeLegFeeQuote(result, qty))
      const closeRate = await this.getUsdRate(result.symbol)
      const profitUsd = closeRate * profit
      this.data.profit = {
        ...this.data.profit,
        total: this.data.profit.total + profit,
        totalUsd: this.data.profit.totalUsd + profitUsd,
        freeTotal: this.data.profit.total + profit,
        freeTotalUsd: this.data.profit.totalUsd + profitUsd,
      }
      this.updateData({ profit: this.data.profit })
      this.emit('bot settings update', { profit: this.data.profit })
      // The closing leg carries the position's whole un-round-tripped result,
      // and `userProfitByHour` is the only thing the account statistics read —
      // without this the statistics keep the grid round-trips booked by
      // `createTransaction` and silently drop the close. Booked once per fill:
      // the `position.qty === 0` guard above plus the `resetPosition()` every
      // caller runs straight after mean a replayed fill returns before here.
      this.saveProfitToDb(
        profitUsd,
        result.updateTime || +new Date(),
        this.coinm
          ? undefined
          : fiatPartFromUsd(this.data.symbol.quoteAsset, profitUsd, closeRate),
      )
    }
    private async processSellAtStop(
      type: CloseGRIDTypeEnum.closeByLimit | CloseGRIDTypeEnum.closeByMarket,
      fromTimer = false,
    ) {
      // Spec 313 §4.3: one close chase per bot. A fresh request takes the
      // chase over (and its type); a timer of a chase that was taken over
      // ends, and a request that arrives while a pass runs is left to that
      // pass, which re-arms with the latest type.
      const chaseKey = `${this.botId}`
      if (fromTimer) {
        if (sellAtStopChase.get(chaseKey) !== this) {
          this.handleLog(
            'Close order chase is run by another pass. Not repositioning',
          )
          return
        }
      } else {
        sellAtStopChase.set(chaseKey, this)
        this.sellAtStopType = type
        // Spec 394 §4.3: a fresh close request is tried at once.
        this.closeHeldAgainstMisses = 0
      }
      if (this.sellAtStopRunning) {
        return
      }
      if (!fromTimer && this.closeOrderTimer) {
        clearTimeout(this.closeOrderTimer)
        this.closeOrderTimer = null
      }
      this.sellAtStopRunning = true
      const timerBefore = this.closeOrderTimer
      try {
        return await this.sellAtStopPass(this.sellAtStopType ?? type)
      } finally {
        this.sellAtStopRunning = false
        if (
          this.closeOrderTimer === timerBefore &&
          sellAtStopChase.get(chaseKey) === this
        ) {
          sellAtStopChase.delete(chaseKey)
        }
      }
    }
    private async sellAtStopPass(
      type: CloseGRIDTypeEnum.closeByLimit | CloseGRIDTypeEnum.closeByMarket,
    ) {
      if (this.data) {
        const { pair } = this.data.settings
        const ed = await this.getExchangeInfo(pair)
        if (!ed) {
          return
        }
        // Spec 273: a part-filled futures close is not a finished one. It is
        // settled below, so only a FILLED close ends the work here. Spot keeps
        // the old guard: its close books balances, not a position.
        const findTP = this.getOrdersByStatusAndDealId({
          status: this.futures ? ['FILLED'] : ['FILLED', 'PARTIALLY_FILLED'],
        }).find((o) => o.typeOrder === TypeOrderEnum.stop)
        if (!findTP && !this.stopFilled) {
          if (this.futures) {
            const settled = await this.settleRestingCloses()
            if (settled === 'filled' || settled === 'refused') {
              this.updateProgress()
              return
            }
            if (settled === 'pending') {
              this.retrySellAtStop(type)
              return
            }
          }
          const price = await this.getLatestPrice(pair)
          await this.reportCloseCancelRefused(
            await this.cancelAllOrder(true, true, true),
          )
          // Spec 313 §4.1: the sweep can find the previous close FILLED. Its
          // fill finishes the close; a new one would only be refused.
          if (this.stopFilled) {
            return
          }
          const progress = {
            text: BotProgressCodeEnum.placeStop,
            stage: 0,
            total: 1,
            isAllowedToCancel: false,
          }
          this.updateProgress(progress)
          let result: Order | void
          if (this.futures && this.data.position.qty <= 0) {
            // Spec 240: a flat futures grid has nothing to close. The grid is
            // already cancelled above, so a qty-0 close (refused by
            // `sendOrderToExchange`) left the bot open with nothing resting.
            this.updateProgress()
            this.handleLog('Position already closed. Executing stop method')
            return await this.stop(true)
          }
          const closeId = this.getOrderId(`GRID-TP`)
          if (this.futures) {
            result = await this.sendGridToExchange(
              {
                side:
                  this.data.position.side === PositionSide.LONG
                    ? OrderSideEnum.sell
                    : OrderSideEnum.buy,
                qty: this.data.position.qty,
                price: this.math.round(price, ed.priceAssetPrecision),
                newClientOrderId: closeId,
                number: 0,
                type: TypeOrderEnum.stop,
              },
              {
                type:
                  type === CloseGRIDTypeEnum.closeByLimit ? 'LIMIT' : 'MARKET',
                reduceOnly: true,
                positionSide: this.hedge
                  ? this.futuresStrategy === FuturesStrategyEnum.long
                    ? PositionSide.LONG
                    : this.futuresStrategy === FuturesStrategyEnum.short
                      ? PositionSide.SHORT
                      : PositionSide.BOTH
                  : PositionSide.BOTH,
              },
              ed,
            )
          } else {
            const qtyToSell = await this.sellBaseAmount()

            if (
              qtyToSell * price < ed.quoteAsset.minAmount ||
              qtyToSell < ed.baseAsset.minAmount
            ) {
              this.handleWarn(
                `Cannot place close order. Amount is lower than min allowed by exchange ${qtyToSell}. Executing stop method`,
              )
              return await this.stop(true)
            }
            result = await this.sendGridToExchange(
              {
                side: !this.isShort ? OrderSideEnum.sell : OrderSideEnum.buy,
                qty: qtyToSell,
                price: this.math.round(price, ed.priceAssetPrecision),
                newClientOrderId: closeId,
                number: 0,
                type: TypeOrderEnum.stop,
              },
              {
                type:
                  type === CloseGRIDTypeEnum.closeByLimit ? 'LIMIT' : 'MARKET',
              },
              ed,
            )
          }
          if (!result || (result && result.status === 'CANCELED')) {
            this.updateProgress()
          }
          if (result && result.status === 'FILLED') {
            this.processFilledStop(result)
          }
          if (
            !result &&
            (this.stopFilled || this.blockedByFlatClose(closeId))
          ) {
            // Spec 313 §4.1: the previous close filled while this one was on
            // its way; its fill finishes the close.
            if (this.stopFilled) {
              return
            }
            // Spec 313 §4.2: the venue says there is no position left to
            // close. That is the close done, not an error.
            return await this.endCloseOnFlatPosition(closeId)
          }
          const heldAgainst =
            !result && this.closeHeldAgainst?.clientOrderId === closeId
              ? this.closeHeldAgainst
              : null
          this.closeHeldAgainst = null
          if (heldAgainst) {
            // Spec 394 §4.2: the venue holds the symbol on the other side, so
            // this reduce-only close cannot be placed until that changes.
            // Re-asking every 10 s only spends the account's rate limit.
            this.closeHeldAgainstMisses += 1
            const delay = heldAgainstCloseDelay(this.closeHeldAgainstMisses)
            if (this.closeHeldAgainstMisses === 1) {
              this.handleWarn(
                `Cannot place the close order: the account's net ${pair} position is ${heldAgainst.net}, the other side of this bot's ${this.data.position.side} position. Another bot or a manual trade holds it on this one-way account, so a reduce-only close has nothing to reduce. Trying again in ${Math.round(delay / 60000)} min, then less often`,
              )
            }
            this.handleLog(
              `Close order ${closeId} refused: net position held on the other side (${heldAgainst.net}). Retry in ${Math.round(delay / 1000)}s`,
            )
            this.retrySellAtStop(type, delay)
            return
          }
          if (result) {
            this.closeHeldAgainstMisses = 0
          }
          // Spec 240 §4.3: a refused close (no order back) is retried like a
          // CANCELED one instead of leaving the grid open with nothing resting.
          if (!result || result.status !== 'FILLED') {
            this.retrySellAtStop(type)
          }
        }
      }
    }
    private retrySellAtStop(
      type: CloseGRIDTypeEnum.closeByLimit | CloseGRIDTypeEnum.closeByMarket,
      delayMs = this.limitRepositionTimeout,
    ) {
      if (this.closeOrderTimer) {
        clearTimeout(this.closeOrderTimer)
      }
      this.closeOrderTimer = setTimeout(() => {
        this.closeOrderTimer = null
        this.handleLog('Reposition limit stop order')
        this.processSellAtStop(type, true)
      }, delayMs)
    }
    /**
     * Spec 313 §4.2. A reduce-only futures close refused because the venue
     * has no position left to reduce. Claimed here (so `sendOrderToExchange`
     * does not report it or put the bot into error) unless the venue holds
     * the position on the OTHER side, which is a real restriction (spec 262).
     */
    protected async closeRefusedOnFlatPosition(
      order: Order,
      reason: string,
    ): Promise<boolean> {
      if (
        !this.data ||
        !this.futures ||
        order.typeOrder !== TypeOrderEnum.stop ||
        !order.reduceOnly ||
        !isPositionAlreadyClosedReason(reason)
      ) {
        return false
      }
      if (
        !this.hedge &&
        typeof this.exchange?.futures_getPositions === 'function'
      ) {
        try {
          const positions = await this.exchange.futures_getPositions(
            this.data.settings.pair,
          )
          const held =
            positions?.status === StatusEnum.ok && positions.data
              ? heldAgainst(
                  { kind: 'positions', positions: positions.data },
                  this.data.settings.pair,
                  this.data.position.side === PositionSide.SHORT
                    ? 'SHORT'
                    : 'LONG',
                )
              : null
          if (held) {
            this.closeHeldAgainst = {
              clientOrderId: `${order.clientOrderId}`,
              net: held,
            }
            return false
          }
        } catch {
          // An unreadable venue keeps the venue's word: nothing to reduce.
        }
      }
      this.closeFoundFlat = order.clientOrderId
      this.handleLog(
        `Close order ${order.clientOrderId} refused because the position is already closed (${reason})`,
      )
      return true
    }
    private blockedByFlatClose(clientOrderId: string) {
      return this.futures && this.closeFoundFlat === clientOrderId
    }
    /** Spec 313 §4.2: end a close whose position the venue reports flat. */
    private async endCloseOnFlatPosition(clientOrderId: string) {
      this.closeFoundFlat = null
      if (this.closeOrderTimer) {
        clearTimeout(this.closeOrderTimer)
        this.closeOrderTimer = null
      }
      if (this.limitTimer) {
        clearTimeout(this.limitTimer)
      }
      if (this.enterMarketTimer) {
        clearTimeout(this.enterMarketTimer)
      }
      this.updateProgress()
      this.handleLog(
        `Close order ${clientOrderId} found the position already closed. Executing stop method`,
      )
      this.resetPosition()
      return await this.stop(true)
    }
    /** Spec 274: re-run a take-profit / stop-loss close whose resting close could not be cancelled yet. */
    protected retryCloseByTp(
      msg: PriceMessage,
      tpSl: ReturnType<typeof this.tpSl>,
      forceMarket: boolean,
    ) {
      if (this.limitTimer) {
        clearTimeout(this.limitTimer)
      }
      this.limitTimer = setTimeout(
        () => this.closeBotByTp(this.botId, msg, tpSl, forceMarket),
        this.orderLimitRepositionTimeout,
      )
    }
    /** Spec 274: a key that may not cancel is not asked again (spec 232). */
    protected clearCloseByTpTimers() {
      if (this.limitTimer) {
        clearTimeout(this.limitTimer)
        this.limitTimer = null
      }
      if (this.enterMarketTimer) {
        clearTimeout(this.enterMarketTimer)
        this.enterMarketTimer = null
      }
    }
    /**
     * Spec 273. Cancel every close order a futures grid still has resting and
     * book what each one executed into the position and the profit.
     *
     * The cancel never promotes a part-filled close to FILLED: the promoted
     * row would reach `processFilledStop`, which books the WHOLE position as
     * closed and stops the bot while the rest of it is still open on the
     * exchange. A close the venue reports filled in full is handed to the
     * fill path as before.
     *
     * @returns `filled` when a close had filled in full, `pending` when a
     *   cancel did not go through (nothing new may be placed yet), `refused`
     *   when the key may not cancel (reported to the user; retrying would
     *   only extend a venue lockout, spec 232), `settled` when nothing
     *   closing is left resting.
     */
    protected async settleRestingCloses(): Promise<
      'settled' | 'filled' | 'pending' | 'refused'
    > {
      if (!this.futures) {
        return 'settled'
      }
      const resting = this.getOrdersByStatusAndDealId({
        status: this.orderStatuses,
      }).filter((o) => o.typeOrder === TypeOrderEnum.stop)
      if (!resting.length) {
        return 'settled'
      }
      let outcome: 'settled' | 'pending' = 'settled'
      let keyRefusal: string | null = null
      // Spec 231: a cancel the venue accepted but still answers NEW stays
      // tracked, so the next pass asks again instead of losing the order.
      this.cancelSweep = true
      this.sweepKeyRefusal = null
      try {
        for (const order of resting) {
          if (this.sweepKeyRefusal) {
            break
          }
          const answer = await this.cancelOrderOnExchange(
            order,
            true,
            true,
            false,
          )
          // The cancel and the unknown-order lookup both update the held row.
          const final = answer ?? order
          if (final.status === 'FILLED') {
            await this.handleUnknownOrder(final)
            return 'filled'
          }
          if (final.status === 'NEW' || final.status === 'PARTIALLY_FILLED') {
            outcome = 'pending'
            continue
          }
          await this.bookPartialClose(final)
        }
      } finally {
        this.cancelSweep = false
        keyRefusal = this.sweepKeyRefusal ?? null
        this.sweepKeyRefusal = null
      }
      if (keyRefusal) {
        await this.reportCloseCancelRefused(keyRefusal)
        return 'refused'
      }
      return outcome
    }
    /**
     * Spec 273. Fold the executed part of a close order that ended without
     * filling in full into the position, and book its profit the way
     * `processFilledStop` books a full close. Once per order.
     */
    private async bookPartialClose(order: Order) {
      const executed = +order.executedQty
      if (
        !this.data ||
        !this.futures ||
        !(executed > 0) ||
        this.positionBooked.has(order.clientOrderId) ||
        this.closeLegBooked.has(order.clientOrderId)
      ) {
        return
      }
      this.closeLegBooked.add(order.clientOrderId)
      this.handleLog(
        `Close order ${order.clientOrderId} ended ${order.status} with ${executed} of ${order.origQty} executed. Booking it, then closing the rest of the position`,
      )
      await this.profitAfterPositionClosed(order, executed)
      await this.calculatePosition(order)
    }
    /**
     * Spec 624 — what a spot stop-and-sell close still has to book: the result
     * since the baseline, less the position result already booked since then
     * (starting coins sold on the way, an earlier close).
     */
    private async spotCloseRemainder(
      currentBalances: Balances,
      price: number,
    ): Promise<number> {
      const data = this.data
      if (!data) {
        return 0
      }
      const profitBase = this.profitBase
      const result =
        valueOf(currentBalances, price, profitBase) -
        valueOf(data.initialBalances, data.initialPrice, profitBase)
      const since = data.baselineAt
      // Without a stored baseline time the rows only give a guess at it.
      const kept =
        !since && typeof data.bookedSinceBaseline === 'number'
          ? data.bookedSinceBaseline
          : undefined
      try {
        const rows = await this.transactionDb.readData(
          {
            botId: this.botId,
            ...(since ? { updateTime: { $gt: since } } : {}),
            ...positionRowsFilter(),
          },
          {},
          {},
          true,
        )
        if (rows.status === StatusEnum.notok) {
          throw new Error(rows.reason)
        }
        const { result: booked } = rows.data
        const from = since ?? (await this.findBaselineAt(booked))
        // Spec 627 §4.2: kept less closing fees, the rows hold them before.
        return (
          result -
          (kept === undefined
            ? bookedSince(booked, from, profitBase)
            : kept + closeFeesSince(booked, from, profitBase))
        )
      } catch (e) {
        this.handleWarn(
          `Close: booked rows not read (${
            (e as Error)?.message ?? e
          }), using the bot's own profit to book the rest`,
        )
        const { total, freeTotal } = data.profit
        return result - (kept ?? total - (freeTotal ?? total))
      }
    }
    /** Spec 624 §4.4 — for a bot last started before `baselineAt` existed. */
    private async findBaselineAt(rows: LedgerRow[]): Promise<number> {
      if (!rows.length) {
        return 0
      }
      const swaps = await this.ordersDb.readData(
        {
          botId: this.botId,
          typeOrder: TypeOrderEnum.swap,
          status: 'FILLED',
        },
        { updateTime: 1 },
        {},
        true,
      )
      if (swaps.status === StatusEnum.notok) {
        throw new Error(swaps.reason)
      }
      return legacyBaselineAt({
        rows,
        swapTimes: swaps.data.result.map((o) => o.updateTime),
        isShort: this.isShort,
        initialPriceStart: this.data?.initialPriceStart,
        baselineScale: this.data?.baselineScale,
        carriedInventory: this.data?.carriedInventory,
      })
    }
    /**
     * Spec 625 §4.4 — add a booked position result to `bookedSinceBaseline`. Call
     * after the row is in; returns the fields to save with the profit.
     */
    private addBookedSinceBaseline(
      index: string | undefined,
      updateTime: number,
      amount: number,
    ): Partial<ClearBotSchema> {
      const data = this.data
      if (
        !data ||
        this.futures ||
        typeof data.bookedSinceBaseline !== 'number'
      ) {
        return {}
      }
      if (
        updateTime > (data.baselineAt ?? 0) &&
        !this.bookedSinceRows?.has(index)
      ) {
        data.bookedSinceBaseline += amount
      }
      return { bookedSinceBaseline: data.bookedSinceBaseline }
    }
    /**
     * Spec 631 §4.2 — `profitOutsideBalances` can be used: the field is there, or
     * the rows showed it is not needed.
     */
    private bookedSinceKnown(): boolean {
      const data = this.data
      return (
        !data?.profit ||
        this.futures ||
        !!this.bookedSinceChecked ||
        typeof data.bookedSinceBaseline === 'number' ||
        data.profit.total === (data.profit.freeTotal ?? data.profit.total) ||
        !this.shouldProceed()
      )
    }
    /** Read it now, for at most `tries` bounded reads. */
    private async loadBookedSince(tries = BOOKED_SINCE_TRIES): Promise<void> {
      for (let i = 0; i < tries && !this.bookedSinceKnown(); i++) {
        if (i) {
          await sleep(BOOKED_SINCE_PAUSE_MS)
        }
        let timer: NodeJS.Timeout | undefined
        await Promise.race([
          this.fillBookedSinceBaseline(),
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, BOOKED_SINCE_TIMEOUT_MS)
          }),
        ])
        clearTimeout(timer)
      }
    }
    /**
     * Spec 631 §4.3 — load the figure for a percentage trigger. False when it
     * cannot be read; ticks then go on without it and try again later.
     */
    private async bookedSinceReady(): Promise<boolean> {
      const failedBefore = this.bookedSinceRetryAt !== undefined
      if (Date.now() < (this.bookedSinceRetryAt ?? 0)) {
        return false
      }
      await this.loadBookedSince(failedBefore ? 1 : BOOKED_SINCE_TRIES)
      if (this.bookedSinceKnown()) {
        this.bookedSinceRetryAt = undefined
        return true
      }
      this.bookedSinceRetryAt = Date.now() + BOOKED_SINCE_RETRY_MS
      if (!failedBefore) {
        this.handleWarn(
          'Booked rows not read for the percentage trigger: the stop loss uses the total profit, the take profit waits',
        )
      }
      return false
    }
    /** Spec 625 §4.5 — a grid that restarted before the field existed. */
    private async fillBookedSinceBaseline(): Promise<void> {
      const data = this.data
      if (!data || this.bookedSinceKnown() || this.profitCurrencyChanged) {
        return
      }
      const { profit, baselineAt } = data
      try {
        const rows = await this.transactionDb.readData(
          { botId: this.botId, ...positionRowsFilter() },
          {},
          {},
          true,
        )
        if (rows.status === StatusEnum.notok) {
          throw new Error(rows.reason)
        }
        const { result } = rows.data
        const booked = bookedSinceBaseline(
          result,
          baselineAt ?? (await this.findBaselineAt(result)),
          this.profitBase,
        )
        // A booking or a new baseline landed meanwhile: the next update reads again.
        if (
          this.data !== data ||
          data.profit !== profit ||
          data.baselineAt !== baselineAt ||
          typeof data.bookedSinceBaseline === 'number'
        ) {
          return
        }
        this.bookedSinceChecked = true
        if (booked === undefined) {
          return
        }
        this.bookedSinceRows = new Set(result.map((r) => r.index))
        data.bookedSinceBaseline = booked
        this.emit('bot settings update', { bookedSinceBaseline: booked })
        this.updateData({ bookedSinceBaseline: booked })
      } catch (e) {
        this.handleWarn(
          `Booked rows not read for the live stats, trying again: ${
            (e as Error)?.message ?? e
          }`,
        )
      }
    }
    private async processFilledStop(order: Order) {
      // Spec 189: every path that books the closing fill latches the close.
      this.stopFilled = true
      if (this.closeOrderTimer) {
        clearTimeout(this.closeOrderTimer)
      }
      if (this.limitTimer) {
        clearTimeout(this.limitTimer)
      }
      if (this.enterMarketTimer) {
        clearTimeout(this.enterMarketTimer)
      }
      if (this.data) {
        if (!this.futures) {
          const currentBalances = {
            base:
              this.data.currentBalances.base -
              +order.executedQty * (this.isShort ? -1 : 1),
            quote:
              this.data.currentBalances.quote +
              (order.cummulativeQuoteQty
                ? +order.cummulativeQuoteQty
                : +order.price * +order.executedQty) *
                (this.isShort ? -1 : 1),
          }
          const price = +order.price
          if (this.data.settings.feeOrder && this.data.feeBalance) {
            if (!this.isShort) {
              currentBalances.quote -= this.data.feeBalance * price
            } else {
              currentBalances.base -= this.data.feeBalance / price
            }
          }
          currentBalances.base =
            currentBalances.base < 0 ? 0 : currentBalances.base
          currentBalances.quote =
            currentBalances.quote < 0 ? 0 : currentBalances.quote
          const _fee = await this.getUserFee(this.data.symbol.symbol)
          const fee = this.profitBase
            ? +order.executedQty * (_fee?.maker ?? 0)
            : +(
                order.cummulativeQuoteQty ?? +order.price * +order.executedQty
              ) * (_fee?.maker ?? 0)
          const profit = await this.spotCloseRemainder(currentBalances, price)
          const profitUsd =
            (profit - fee) * (await this.getUsdRate(this.data.symbol.symbol))
          const fiatPart = {
            asset: this.profitBase
              ? this.data.symbol.baseAsset
              : this.data.symbol.quoteAsset,
            amount: profit - fee,
          }
          if (!this.shouldProceed()) {
            return
          }
          let booked: Partial<ClearBotSchema> = {}
          const res = await this.transactionDb.createData({
            updateTime: order.updateTime,
            side: order.side,
            amountBaseBuy:
              order.side === OrderSideEnum.buy ? +order.origQty : 0,
            amountQuoteBuy:
              order.side === OrderSideEnum.buy
                ? +(
                    order.cummulativeQuoteQty ??
                    +order.price * +order.executedQty
                  )
                : 0,
            amountBaseSell:
              order.side === OrderSideEnum.sell ? +order.origQty : 0,
            amountQuoteSell:
              order.side === OrderSideEnum.sell
                ? +(
                    order.cummulativeQuoteQty ??
                    +order.price * +order.executedQty
                  )
                : 0,
            amountFreeBaseBuy: 0,
            amountFreeQuoteBuy: 0,
            amountFreeBaseSell: 0,
            amountFreeQuoteSell: 0,
            priceSell: order.side === OrderSideEnum.sell ? +order.price : 0,
            priceBuy: order.side === OrderSideEnum.buy ? +order.price : 0,
            idBuy: order.side === OrderSideEnum.buy ? order.clientOrderId : '',
            idSell:
              order.side === OrderSideEnum.sell ? order.clientOrderId : '',
            feeBase: this.profitBase ? fee : 0,
            feeQuote: this.profitBase ? 0 : fee,
            profitBase: this.profitBase ? profit : 0,
            profitQuote: this.profitBase ? 0 : profit,
            botId: this.botId,
            userId: this.userId,
            symbol: this.data.settings.pair,
            baseAsset: order.baseAsset,
            quoteAsset: order.quoteAsset,
            profitUsdt: profitUsd,
            freeProfitUsd: profitUsd,
            profitCurrency: this.futures
              ? this.coinm
                ? order.baseAsset
                : order.quoteAsset
              : this.data.settings.profitCurrency === 'base'
                ? order.baseAsset
                : order.quoteAsset,
            paperContext: this.data.paperContext,
            cummulativeProfitBase: this.data.profit.total + profit - fee,
            cummulativeProfitQuote: this.data.profit.total + profit - fee,
            cummulativeProfitUsdt: this.data.profit.totalUsd + profitUsd,
            index: order.clientOrderId,
          })
          if (res.status === StatusEnum.ok) {
            this.emit('bot transaction update', {
              ...res,
              _id: `${res.data._id}`,
            })
            // Same reason as in `profitAfterPositionClosed`, for the spot close.
            // Gated on the insert, as `createTransaction` is: `index` is the
            // fill's clientOrderId under a unique index, so a fill already
            // booked by `closeBotByTp` or by an earlier delivery is refused
            // here and cannot be counted twice.
            this.saveProfitToDb(profitUsd, res.data.updateTime, fiatPart)
            // Carried into memory the way `profitAfterPositionClosed` carries
            // it, under the SAME gate as the ledger write above. `updateData`
            // `$set`s an absolute profit, so a close leg left only in the
            // document is discarded by the next `createTransaction` — which
            // builds its own absolute value from `this.data`; and advancing it
            // on a refused replay would book the close twice (spec 073).
            this.data.profit = {
              ...this.data.profit,
              total: this.data.profit.total + profit - fee,
              totalUsd: this.data.profit.totalUsd + profitUsd,
            }
            booked = this.addBookedSinceBaseline(
              order.clientOrderId,
              order.updateTime,
              profit - fee,
            )
          }
          const data = {
            currentBalances,
            feeBalance: 0,
            profit: this.data.profit,
            ...booked,
          }
          this.closingBalances = currentBalances

          this.emit('bot settings update', data)
          this.updateData({ ...data })
        }
        this.handleLog('Stop order filled. Processing stop...')
        this.updateProgress()
        this.deleteOrder(order.clientOrderId)
        if (this.futures) {
          await this.profitAfterPositionClosed(order)
          this.resetPosition()
        }
        this.stop(true)
      }
    }
    /**
     * Stop work<br />
     *
     * Call {@link BotHelper#cancelAllOrder} to cancel all active orders<br />
     *
     * If swap order not filled - cancel swap order<br/>
     *
     * Close bot working shift<br />
     *
     * Send update via {@link BotHelper#ioUpdate}
     *
     * Unsubscribe from {@link BotHelper#ioUser} & {@link BotHelper#ioPrice}
     *
     * @param {boolean} [cancelPartiallyFilled] cancel order with status PARTIALLY FILLED
     *
     */
    async stop(
      cancelPartiallyFilled?: boolean,
      close = CloseGRIDTypeEnum.cancel,
      ignoreErrors = false,
    ): Promise<void> {
      if (this.limitTimer) {
        clearTimeout(this.limitTimer)
      }
      if (this.enterMarketTimer) {
        clearTimeout(this.enterMarketTimer)
      }
      this.ignoreErrors = ignoreErrors
      await this.afterBotStop()
      if (close !== CloseGRIDTypeEnum.cancel) {
        return await this.processSellAtStop(close)
      }
      this.blockLimit = true
      // Spec 273: a close left part-filled is cancelled and its executed part
      // booked. Nothing new is placed — "cancel" leaves the position open.
      await this.settleRestingCloses()
      await this.reportCloseCancelRefused(
        await this.cancelAllOrder(cancelPartiallyFilled, false, true),
      )
      this.lockTpSlCheck = true
      if (this.exchange && this.data) {
        if (this.swapAssetData && this.swapAssetData.status !== 'FILLED') {
          await this.exchange.cancelOrder({
            symbol: this.data.settings.pair,
            newClientOrderId:
              this.data.exchange === ExchangeEnum.coinbase
                ? `${this.swapAssetData.orderId}`
                : this.swapAssetData.clientOrderId,
          })
        }
      }
      if (this.data) {
        const lastShift =
          this.data.workingShift[this.data.workingShift.length - 1]
        if (lastShift && !lastShift.end) {
          this.data.workingShift = [
            ...this.data.workingShift.filter(
              (w) => w.start !== lastShift.start,
            ),
            { ...lastShift, end: new Date().getTime() },
          ]
        }
        const { pair } = this.data.settings
        const lastPriceRequest = await this.getLatestPrice(pair)
        const lastPrice = lastPriceRequest

        const usdRate = (await this.getUsdRate(pair)) || 1
        if (this.redisSubGlobal) {
          for (const pair of await this.redisSubKeys([...this.pairs])) {
            this.redisSubGlobal.unsubscribe(pair, this.redisSubCb)
          }
        }
        this.closeUserStream()
        const data = {
          workingShift: this.trimWorkingShift(this.data.workingShift),
          workingTimeNumber: this.getWorkingTimeNumber(),
          status: BotStatusEnum.closed,
          previousStatus: BotStatusEnum.closed,
          lastPrice,
          lastUsdRate: usdRate,
          haveStarted: false,
        }
        this.data = { ...this.data, ...data }
        this.statsFinal = true
        await this.updateData({ ...data })
        this.emit('bot settings update', data)
        this.saveFinalLiveStats()
      }
      this.firstRun = true
      this.swapLock = false
      if (!this.data?.haveStarted) {
        await this.updateData({
          //@ts-ignore
          swapType: null,
          //@ts-ignore
          swapSellCount: null,
          //@ts-ignore
          initPriceForStartPrice: null,
        })
      }
      if (this.data?.status === BotStatusEnum.closed) {
        await this.unsubscribeFromExchangeInfo(this.data.settings.pair)
        await this.unsubscribeFromUserFee(this.data.settings.pair)
        await this.unsubscribeFromUser()
        await this.unsubscribeFromLastUsdData(`${this.data.settings.pair}_base`)
        await this.unsubscribeFromLastUsdData(
          `${this.data.settings.pair}_quote`,
        )
        await this.unsubscribeFromLastStreamData(this.data.settings.pair)
        this.clearClassProperties(true)
        this.sendBotClosed()
      }
      for (const _var of this.data?.vars?.list ?? []) {
        await this.unsubscribeFromGlobalVars(_var)
      }
      this.updateProgress()
      if (this.statsTimer) {
        clearInterval(this.statsTimer)
      }
    }
    @IdMute(mutex, (order: Order) => `${order.botId}stab`)
    async checkBalances(order: Order) {
      if (this.futures) {
        return
      }
      if (!this.data?.realInitialBalances || !this.data.lastBalanceChange) {
        return
      }
      this.handleDebug(`Diff check balances after ${order.clientOrderId}`)
      const orders = await this.ordersDb.readData(
        this.data.exchange === ExchangeEnum.bybit
          ? {
              botId: this.botId,
              status: { $in: ['FILLED', 'PARTIALLY_FILLED', 'CANCELED'] },
              executedQty: { $ne: '0' },
              typeOrder: { $in: [TypeOrderEnum.regular, TypeOrderEnum.stab] },
            }
          : {
              botId: this.botId,
              status: { $in: ['FILLED', 'PARTIALLY_FILLED'] },
              typeOrder: { $in: [TypeOrderEnum.regular, TypeOrderEnum.stab] },
            },
        {},
        undefined,
        true,
        true,
      )
      if (orders.status === StatusEnum.notok) {
        // Via handleErrors, not processError directly: calling processError
        // skips getErrorSubType, so this wrote rows under the ad-hoc subType
        // `readorders`, which exists in no rule and no behaviour row. The admin
        // owner filter could not classify it and no log policy could ever apply
        // to it. Same visibility as before (hidden, non-erroring, no bot event).
        return this.handleErrors(
          `Cannot read orders: ${orders.reason}`,
          'checkBalances',
          'readorders',
          false,
          false,
          false,
        )
      }
      if (orders.data.count === 0) {
        return
      }
      if (!this.data) {
        return
      }
      const { pair } = this.data.settings
      const ed = await this.getExchangeInfo(pair)
      const fee = await this.getUserFee(pair)
      if (!ed || !fee) {
        return
      }
      const filteredOrder = orders.data.result
        .filter(
          (o) =>
            o.updateTime >= (this.data?.lastBalanceChange ?? 0) &&
            o.updateTime <= order.updateTime,
        )
        .filter((o) =>
          this.data?.exchange === ExchangeEnum.bybit
            ? +o.executedQty > 0
            : true,
        )
      const last = order
      if (!last) {
        // See the note above — `noelem` was the same unclassifiable bypass.
        return this.handleErrors(
          `Cannot find last order in Diff`,
          'checkBalances',
          'noelem',
          false,
          false,
          false,
        )
      }

      const currentGrids = await this.generateCurrentGrids(
        +last.origPrice,
        last.side === 'BUY' ? OrderSideEnum.buy : OrderSideEnum.sell,
        true,
        false,
        true,
      )
      const f = this.futures ? 0 : fee.maker
      const sell = filteredOrder
        .filter((o) => o.side === 'SELL')
        .reduce((acc, v) => acc + +v.origQty, 0)
      const buyQty = filteredOrder
        .filter((o) => o.side === 'BUY')
        .reduce((acc, v) => acc + +v.origQty, 0)
      const buy = buyQty * (1 - f)
      const sellQuoteQty = filteredOrder
        .filter((o) => o.side === 'SELL')
        .reduce((acc, v) => acc + +v.origQty * +v.price, 0)
      const buyQuote = filteredOrder
        .filter((o) => o.side === 'BUY')
        .reduce((acc, v) => acc + +v.origQty * +v.price, 0)
      const diff = buy - sell
      const avgBuy = buy === 0 ? 0 : buyQuote / buyQty
      const avgSell = sell === 0 ? 0 : sellQuoteQty / sell
      const currentBalanceBaseReal =
        this.data.realInitialBalances.base +
        diff -
        (this.data.settings.profitCurrency === 'base'
          ? (this.data.profit.total ?? 0)
          : 0)
      const partFilledQty = filteredOrder
        .filter(
          (fo) =>
            fo.status === 'PARTIALLY_FILLED' && +fo.origQty !== +fo.executedQty,
        )
        .reduce(
          (acc, fo) => acc + +fo.executedQty * (fo.side === 'BUY' ? 1 : -1),
          0,
        )
      const currentBalanceBaseTheoretical =
        currentGrids
          .filter((g) => g.side === OrderSideEnum.sell)
          .reduce((acc, g) => acc + g.qty, 0) + partFilledQty
      const balanceDiff = currentBalanceBaseReal - currentBalanceBaseTheoretical
      const absDiff = Math.abs(balanceDiff)
      const asset = this.data.symbol.baseAsset
      if (absDiff > 0) {
        this.handleDebug(
          `Diff in balance: sell - ${sell} ${asset}, buy - ${buy} ${asset}, real - ${currentBalanceBaseReal} ${asset}, theoretical - ${currentBalanceBaseTheoretical} (${partFilledQty} partially filled) ${asset}, diff - ${balanceDiff} ${asset}`,
        )
        const absDiffRounded = this.math.round(
          absDiff,
          await this.baseAssetPrecision(pair),
          true,
        )
        // slippage 1%
        if (absDiffRounded > ed.baseAsset.minAmount * 1.01) {
          const lp = await this.getLatestPrice(pair)
          // slippage 1%
          if (absDiffRounded * lp > ed.quoteAsset.minAmount * 1.01) {
            this.handleDebug(
              `Diff is more than min allowed by exchange. Placing order`,
            )
            const res = await this.sendGridToExchange(
              {
                price: this.math.round(lp, ed.priceAssetPrecision),
                qty: absDiffRounded,
                side: balanceDiff > 0 ? OrderSideEnum.sell : OrderSideEnum.buy,
                number: 1,
                newClientOrderId: this.getOrderId(`GRID-STAB`),
                type: TypeOrderEnum.stab,
              },
              { type: 'MARKET' },
              ed,
            )
            if (res) {
              let profit = 0
              if (
                (!isNaN(avgSell) && isFinite(avgSell) && res.side === 'BUY') ||
                (!isNaN(avgBuy) && isFinite(avgBuy) && res.side === 'SELL')
              ) {
                profit =
                  (res.side === 'SELL'
                    ? +res.price * +res.origQty - avgBuy * +res.origQty
                    : avgSell * +res.origQty - +res.price * +res.origQty) -
                  +res.price * +res.origQty * f
              }
              this.handleDebug(
                `Diff order is filled: profit - ${profit}, id - ${
                  res.clientOrderId
                }, base - ${res.origQty}, quote: - ${
                  +res.origQty * +res.price
                }, price - ${res.price}, side - ${res.side}, time - ${
                  res.updateTime
                }`,
              )
              await this.calculatePosition(res)
            } else {
              this.handleDebug(`Diff order not executed`)
            }
          } else {
            this.handleDebug(`Diff quote is lower than min allowed`)
          }
        } else {
          this.handleDebug(`Diff base is lower than min allowed`)
        }
      } else {
        this.handleDebug(`Diff balance is ${absDiff} (${balanceDiff})`)
      }
    }
    get profitBase() {
      return this.data?.settings.profitCurrency === 'base'
    }
    /**
     * Create transaction<br />
     *
     * For profit in base - find matched orders, down 1 grid buy if current order sell or up 1 grid if current order buy<br />
     *
     * For profit in quote - count profit for sell orders <br />
     *
     * Count fee for every transaction<br />
     *
     * Convert profit to USD<br />
     *
     * Save transaction to transaction collection in db<br />
     *
     * Update bot profit, profit today, transaction count. Save changes to db, emit updates via {@link BotHelper#ioUpdate}
     *
     * @param {Order} o Filled order to sount transaction for
     */
    // Keyed on the BOT, not on the fill. `processFilledOrder` calls this
    // without awaiting it, so a per-fill key let every fill delivered in one
    // price message run concurrently — and they all read the same
    // `this.data.profit.total` across the awaits below, so the running
    // `cummulativeProfit*` the ledger is built from was written N times from
    // one stale base and N-1 legs vanished from it (spec 073).
    @IdMute(mutex, (order: Order) => `${order.botId}transaction`)
    async createTransaction(o: Order): Promise<void> {
      if (!this.data) {
        return
      }
      const { pair } = this.data.settings
      const ed = await this.getExchangeInfo(pair)
      const fee = await this.getUserFee(pair)
      if (!ed || !fee) {
        return
      }
      const read = await this.transactionDb.countData({
        index: o.clientOrderId,
      })
      if (read.status === StatusEnum.ok && read.data.result) {
        this.handleDebug(
          `Transaction already exists with executor ${o.clientOrderId}`,
        )
        return
      }
      this.updateUserProfitStep()
      if (this.initialGrid && this.exchange) {
        const prices = this.initialGrid.map((ig) => ig.price)
        prices[prices.length - 1].buy = this.math.round(
          this.data.settings.topPrice,
          ed.priceAssetPrecision,
        )
        const grids = await this.generateCurrentGrids(
          this.data.settings.topPrice * 2,
          OrderSideEnum.buy,
          true,
          true,
          true,
        )
        const qty = parseFloat(o.origQty)
        const price = parseFloat(o.price)
        // Spec 014 §2.4: grid gains the same observedFeeSplit/
        // observedFeeOnSide resolution combo already has, in place of the
        // stored-rate-only estimate. Spec 434 §2.7: the ledger stays gated on
        // BotFlags.feeByAsset (§3); the observed fee does not.
        const feeByAssetGated = !!this.data.flags?.includes(BotFlags.feeByAsset)
        const observedSplit = observedFeeSplit(
          o,
          this.data.symbol.baseAsset,
          this.data.symbol.quoteAsset,
        )
        // Spec 434 §2.7: the observed on-pair fee (signed — a rebate is
        // negative) is booked on every grid bot, flagged or not. Only the
        // ledger and the third-asset zero-booking below stay gated (§3).
        const observedFee = observedFeeOnSide(
          observedSplit,
          o.side === OrderSideEnum.buy ? 'base' : 'quote',
          price,
        )
        const feeLegRaw = feeByAssetGated
          ? observedFeeLegs(
              o,
              this.data.symbol.baseAsset,
              this.data.symbol.quoteAsset,
            )
          : []
        // Off-pair fee (spec 014 §2.2): book 0 on base/quote, never the
        // estimate — the ledger built below carries it, USD only.
        const offPair =
          feeByAssetGated && !observedSplit && feeLegRaw.length > 0
        // Spec 014 §2.1/§2.3: every observed leg is recorded on the ledger
        // (on-pair legs included, §4 Q3), priced in USD at capture time.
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
          } else if (leg.asset === this.data.symbol.baseAsset) {
            usdRate = await this.getUsdRate(this.data.symbol.symbol, 'base')
          } else if (leg.asset === this.data.symbol.quoteAsset) {
            usdRate = await this.getUsdRate(this.data.symbol.symbol, 'quote')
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
        let profitFreeBase = 0
        let profitFreeQuote = 0
        let matchedId = ''
        let profitUsdt = 0
        let freeProfitUsd = 0
        let amountBaseBuy = o.side === 'SELL' ? 0 : parseFloat(o.origQty)
        let amountFreeBaseBuy = amountBaseBuy
        let amountQuoteBuy =
          o.side === 'SELL' ? 0 : parseFloat(o.origQty) * parseFloat(o.price)
        let amountFreeQuoteBuy = amountQuoteBuy
        let amountBaseSell = o.side === 'BUY' ? 0 : parseFloat(o.origQty)
        let amountFreeBaseSell = amountBaseSell
        let amountQuoteSell =
          o.side === 'BUY' ? 0 : parseFloat(o.origQty) * parseFloat(o.price)
        let amountFreeQuoteSell = amountQuoteSell
        if (this.data.settings.newProfit && !this.futures) {
          if (o.side === OrderSideEnum.sell && this.profitBase) {
            comBase = comQuote / price
          }
          if (o.side === OrderSideEnum.buy && !this.profitBase) {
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
          }).filter((o) => o.typeOrder === TypeOrderEnum.regular)

          const match = filledOrders.find(
            (g) =>
              parseFloat(g.origPrice) ===
                (o.side === OrderSideEnum.sell
                  ? prices[index - 1]?.buy || 0
                  : prices[index + 1]?.sell || 0) &&
              g.side !== o.side &&
              g.updateTime < o.updateTime,
          )
          const needMatch = !this.isShort
            ? o.side === OrderSideEnum.buy ||
              (this.data.initialPriceStart &&
                o.side === OrderSideEnum.sell &&
                +o.price <= this.data.initialPriceStart)
            : o.side === OrderSideEnum.sell ||
              (this.data.initialPriceStart &&
                o.side === OrderSideEnum.buy &&
                +o.price >= this.data.initialPriceStart)
          let matchedFreeQty = 0
          let matchedFreePrice = 0
          // Spec 421 §2.2: an unpaired exit fill after a settings edit sold
          // coins the bot carried into the new levels; book it against what
          // they cost, above or below the start price.
          const carried =
            !match &&
            this.carriedInventoryApplies() &&
            !isEntrySide(o.side, this.isShort)
              ? this.data.carriedInventory
              : null
          const useCarried = !!carried && carried.qty > 0 && carried.price > 0
          if ((useCarried || !needMatch) && !match) {
            const basis =
              useCarried && carried
                ? carried.price
                : (this.data.initialPriceStart ?? +o.price)
            this.deleteOrder(o.clientOrderId)
            matchedId = useCarried ? 'carried inventory' : 'initial price'
            matchQty = !this.isShort
              ? +o.executedQty
              : (+o.executedQty * +o.price) / basis
            matchedPrice = basis
            if (useCarried && carried) {
              const { left } = consumeCarried(
                carried,
                this.isShort,
                +o.executedQty,
                +o.price,
              )
              this.data.carriedInventory = left
              this.updateData({ carriedInventory: left })
              this.handleLog(
                `Sell of carried inventory booked at ${carried.price} (spec 421), left ${left?.qty ?? 0}`,
              )
            }
            let selfFind = prices.findIndex((p) =>
              this.isShort ? p.buy === +o.origPrice : p.sell === +o.origPrice,
            )
            if (selfFind === -1) {
              selfFind = prices.findIndex((p) =>
                this.isShort ? p.sell === +o.origPrice : p.buy === +o.origPrice,
              )
            }
            const correspondingOrder = grids.find(
              (g) =>
                g.price ===
                  (selfFind === -1 ||
                  (this.isShort
                    ? selfFind === prices.length - 1
                    : selfFind === 0)
                    ? prices.find((p) =>
                        this.isShort
                          ? p.buy === +o.origPrice
                          : p.sell === +o.origPrice,
                      )?.[this.isShort ? 'sell' : 'buy']
                    : prices[this.isShort ? selfFind + 1 : selfFind - 1]?.[
                        this.isShort ? 'sell' : 'buy'
                      ]) && g.side !== o.side,
            )
            if (correspondingOrder) {
              matchedFreeQty = correspondingOrder.qty
              matchedFreePrice = correspondingOrder.price
              if (
                (this.profitBase && !this.isShort) ||
                (!this.profitBase && this.isShort)
              ) {
                matchQty = correspondingOrder.qty
                matchedPrice = correspondingOrder.price
                matchedFreeQty = 0
                matchedFreePrice = 0
              }
            }
          } else if (match) {
            this.deleteOrder(o.clientOrderId)
            this.deleteOrder(match.clientOrderId)
            matchedId = match.clientOrderId
            matchQty = parseFloat(match.origQty)
            matchedPrice = parseFloat(match.price)
          }
          if (matchedPrice !== 0) {
            const pnlBase =
              o.side === OrderSideEnum.sell ? matchQty - qty : qty - matchQty
            const pnlQuote =
              o.side === OrderSideEnum.sell
                ? qty * price - matchQty * matchedPrice
                : matchQty * matchedPrice - qty * price
            const pnlFreeBase =
              o.side === OrderSideEnum.sell
                ? (matchedFreeQty || matchQty) - qty
                : qty - (matchedFreeQty || matchQty)
            const pnlFreeQuote =
              o.side === OrderSideEnum.sell
                ? qty * price -
                  (matchedFreeQty || matchQty) *
                    (matchedFreePrice || matchedPrice)
                : (matchedFreeQty || matchQty) *
                    (matchedFreePrice || matchedPrice) -
                  qty * price
            profitBase +=
              pnlBase +
              pnlQuote / (o.side === OrderSideEnum.buy ? price : matchedPrice)
            profitQuote +=
              pnlQuote +
              pnlBase * (o.side === OrderSideEnum.buy ? price : matchedPrice)
            profitFreeBase +=
              (pnlFreeBase || pnlBase) +
              (pnlFreeQuote || pnlQuote) /
                (o.side === OrderSideEnum.buy
                  ? price
                  : matchedFreePrice || matchedPrice)
            profitFreeQuote +=
              (pnlFreeQuote || pnlQuote) +
              (pnlFreeBase || pnlBase) *
                (o.side === OrderSideEnum.buy
                  ? price
                  : matchedFreePrice || matchedPrice)
            if (o.side === 'BUY') {
              amountBaseSell = matchQty
              amountQuoteSell = matchQty * matchedPrice
              amountFreeBaseSell = matchedFreeQty || matchQty
              amountFreeQuoteSell =
                (matchedFreeQty || matchQty) *
                (matchedFreePrice || matchedPrice)
            }
            if (o.side === 'SELL') {
              amountBaseBuy = matchQty
              amountQuoteBuy = matchQty * matchedPrice
              amountFreeBaseBuy = matchedFreeQty || matchQty
              amountFreeQuoteBuy =
                (matchedFreeQty || matchQty) *
                (matchedFreePrice || matchedPrice)
            }
          }
        } else {
          if (!this.profitBase && !this.futures) {
            if (o.side === OrderSideEnum.buy) {
              comQuote = comBase * price
            }
            if (o.side === OrderSideEnum.sell) {
              let index = prices.findIndex((p) => p.sell === price)
              if (index === -1) {
                index = prices.findIndex((p) => p.buy === price)
              }
              const buyMatch = grids.find(
                (g) =>
                  index !== -1 &&
                  g.price === prices[index - 1].buy &&
                  g.side === OrderSideEnum.buy,
              )
              if (buyMatch) {
                profitBase = buyMatch.qty - qty
                profitQuote =
                  qty * price -
                  buyMatch.qty * buyMatch.price +
                  profitBase * price
                matchedPrice = buyMatch.price
                amountBaseBuy = buyMatch.qty
                amountQuoteBuy = buyMatch.qty * buyMatch.price
              }
            }
            this.deleteOrder(o.clientOrderId)
          }
          if (this.profitBase || this.futures) {
            if (o.side === OrderSideEnum.sell) {
              comBase = comQuote / parseFloat(o.price)
            }
            if (this.futuresStrategy !== FuturesStrategyEnum.neutral) {
              const withMatch =
                (this.futuresStrategy === FuturesStrategyEnum.long &&
                  o.side === OrderSideEnum.sell) ||
                (this.futuresStrategy === FuturesStrategyEnum.short &&
                  o.side === OrderSideEnum.buy)
              if (withMatch) {
                matchedId = 'position price'
                matchQty = this.profitBase
                  ? (price * qty) / (this.data.position.price || price)
                  : qty
                matchedPrice = this.data.position.price || price
                const pnlBase =
                  o.side === OrderSideEnum.sell
                    ? matchQty - qty
                    : qty - matchQty
                const pnlQuote =
                  o.side === OrderSideEnum.sell
                    ? qty * price - matchQty * matchedPrice
                    : matchQty * matchedPrice - qty * price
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
              }).filter((o) => o.typeOrder === TypeOrderEnum.regular)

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
                this.deleteOrder(o.clientOrderId)
                this.deleteOrder(match.clientOrderId)
                matchedId = match.clientOrderId
                matchQty = parseFloat(match.origQty)
                matchedPrice = parseFloat(match.price)
                const pnlBase =
                  o.side === OrderSideEnum.sell
                    ? matchQty - qty
                    : qty - matchQty
                const pnlQuote =
                  o.side === OrderSideEnum.sell
                    ? qty * price - matchQty * matchedPrice
                    : matchQty * matchedPrice - qty * price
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
        const totalQuote =
          profitQuote - (comQuote === 0 ? comBase * price : comQuote)
        const totalFreeQuote =
          (profitFreeQuote || profitQuote) -
          (comQuote === 0 ? comBase * price : comQuote)
        // Spec 275: a futures BUY keeps its fee in `comBase` and leaves
        // `comQuote` at 0 (the shape orderFee.ts documents), so the quote
        // running totals below must convert it, as `totalQuote` does for USD.
        // The row's `feeBase`/`feeQuote` and `feePaid` keep that shape.
        const feeQuoteInProfit =
          this.futures && comQuote === 0 ? comBase * price : comQuote
        const usdRate = await this.getUsdRate(pair)
        profitUsdt = totalQuote * usdRate
        freeProfitUsd = (totalFreeQuote || totalQuote) * usdRate
        const updateTime = o.updateTime || o.transactTime || 0
        const transaction: Omit<ClearTransactionSchema, '_id'> = {
          updateTime,
          side: o.side,
          amountBaseBuy,
          amountQuoteBuy,
          amountBaseSell,
          amountQuoteSell,
          amountFreeBaseBuy,
          amountFreeQuoteBuy,
          amountFreeBaseSell,
          amountFreeQuoteSell,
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
          symbol: this.data.settings.pair,
          baseAsset: ed.baseAsset.name,
          quoteAsset: ed.quoteAsset.name,
          profitUsdt,
          freeProfitUsd,
          profitCurrency: this.futures
            ? this.coinm
              ? ed.baseAsset.name
              : ed.quoteAsset.name
            : this.data.settings.profitCurrency === 'base'
              ? ed.baseAsset.name
              : ed.quoteAsset.name,
          paperContext: this.data.paperContext,
          cummulativeProfitBase: this.data.profit.total + profitBase - comBase,
          cummulativeProfitQuote:
            this.data.profit.total + profitQuote - feeQuoteInProfit,
          cummulativeProfitUsdt: this.data.profit.totalUsd + profitUsdt,
          index: o.clientOrderId,
        }
        const res = await this.transactionDb.createData(transaction)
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
          this.saveProfitToDb(profitUsdt, res.data.updateTime, {
            asset: ed.quoteAsset.name,
            amount: totalQuote,
          })
          const data: Partial<BotData> = {
            transactionsCount: {
              buy: this.data?.transactionsCount?.buy
                ? this.data?.transactionsCount?.buy +
                  (o.side === OrderSideEnum.buy ? 1 : 0)
                : o.side === OrderSideEnum.buy
                  ? 1
                  : 0,
              sell: this.data?.transactionsCount?.sell
                ? this.data?.transactionsCount?.sell +
                  (o.side === OrderSideEnum.sell ? 1 : 0)
                : o.side === OrderSideEnum.sell
                  ? 1
                  : 0,
            },
            profit: {
              total: this.data?.profit?.total
                ? this.data?.profit?.total +
                  (this.data.settings.profitCurrency === 'base'
                    ? profitBase - comBase
                    : profitQuote - feeQuoteInProfit)
                : this.data?.settings.profitCurrency === 'base'
                  ? profitBase - comBase
                  : profitQuote - feeQuoteInProfit,
              // Spec 014 §2.2: an off-pair fee's USD value moves totalUsd
              // only — the native-currency `total` above is unaffected,
              // since the fee was never booked to base/quote for that leg.
              totalUsd:
                (this.data?.profit?.totalUsd
                  ? this.data?.profit?.totalUsd + profitUsdt
                  : profitUsdt) - offPairFeeUsd,
              freeTotal:
                this.data?.profit.freeTotal || this.data.profit.total
                  ? (this.data?.profit?.freeTotal || this.data.profit.total) +
                    (this.data.settings.profitCurrency === 'base'
                      ? (profitFreeBase || profitFreeBase) - comBase
                      : (profitFreeQuote || profitQuote) - feeQuoteInProfit)
                  : this.data?.settings.profitCurrency === 'base'
                    ? (profitFreeBase || profitFreeBase) - comBase
                    : (profitFreeQuote || profitQuote) - feeQuoteInProfit,
              freeTotalUsd:
                this.data.profit.freeTotalUsd || this.data?.profit?.totalUsd
                  ? (this.data.profit.freeTotalUsd ||
                      this.data?.profit?.totalUsd) +
                    (freeProfitUsd || profitUsdt)
                  : freeProfitUsd || profitUsdt,
              pureBase: 0,
              pureQuote: 0,
            },
            // Spec 014 §2.5/§3: new grid bots only (BotFlags.feeByAsset — no
            // separate flag for this field). Grid has no "close" to finalize
            // a total at, so `feePaid` is a live running total updated on
            // every transaction — the write pattern combo's
            // minigrid.feePaid already uses.
            feePaid: feeByAssetGated
              ? {
                  base: (this.data?.feePaid?.base ?? 0) + comBase,
                  quote: (this.data?.feePaid?.quote ?? 0) + comQuote,
                }
              : undefined,
            // Spec 014 §2.1: every observed leg (on-pair legs included, §4
            // Q3).
            feeByAsset: feeByAssetGated
              ? feeLegs.reduce(
                  (ledger, leg) =>
                    accrueFeeLedger(ledger, leg.asset, leg.amount, leg.usdRate),
                  this.data?.feeByAsset,
                )
              : undefined,
            ...this.addBookedSinceBaseline(
              transaction.index,
              transaction.updateTime,
              positionPart(transaction, this.profitBase),
            ),
          }
          if (this.data) {
            this.data.transactionsCount =
              data.transactionsCount || this.data.transactionsCount
            this.data.profit = data.profit || this.data.profit
            this.data.feePaid = data.feePaid || this.data.feePaid
            this.data.feeByAsset = data.feeByAsset || this.data.feeByAsset
          }
          this.emit('bot settings update', data)
          this.updateData({ ...data })
          this.emit('bot transaction update', {
            ...transaction,
            _id: `${res.data._id}`,
          })
          this.handleDebug(
            `Transaction saved - ${`${res.data._id}`}, executor - ${
              o.clientOrderId
            }`,
          )
          if (
            ((this.data?.transactionsCount.buy ?? 0) +
              (this.data?.transactionsCount.sell ?? 0)) %
              5 ===
              0 &&
            this.orderQueue.length === 0 &&
            mutex.get(this.botId) === 0
          ) {
            this.limitOrders(this.botId, OrderSideEnum.buy, undefined, true)
          }
        }
      }
    }
    /**
     * Spec 421 §2.1 — the state a settings edit carries across its reload,
     * snapshot in `reloadBot` before `start()` re-reads the settings.
     */
    private editContinuity: {
      settings: object
      initialBalances: Balances
      initialPrice: number
      currentBalances: Balances
      profitBase: boolean
      carried: CarriedInventory | null
      /** Before a buy-type edit's swap re-sets it. */
      initialPriceStart: number | null
    } | null = null

    private armEditContinuity(keep: boolean) {
      const d = this.data
      this.editContinuity =
        keep &&
        d &&
        d.haveStarted &&
        !this.futures &&
        d.initialPrice > 0 &&
        d.initialBalances &&
        d.currentBalances
          ? {
              settings: { ...d.settings },
              initialBalances: { ...d.initialBalances },
              initialPrice: d.initialPrice,
              currentBalances: { ...d.currentBalances },
              profitBase: this.profitBase,
              carried: d.carriedInventory ?? null,
              initialPriceStart: d.initialPriceStart ?? null,
            }
          : null
    }

    /**
     * Spec 421 §2.2 — combinations whose unpaired exits are booked against the
     * start price. Base-profit long and quote-profit short grids book them
     * against the adjacent level by design and are left as they are.
     */
    private carriedInventoryApplies() {
      return (
        !!this.data?.settings.newProfit &&
        !this.futures &&
        this.profitBase === this.isShort
      )
    }

    /**
     * Spec 421 — the baseline `generateInitialBalances` stores: the geometry
     * the levels imply at the initial price, scaled so a settings edit does
     * not move the bot's P&L. A fresh start (no edit) and a user-typed initial
     * price reset the scale; any other start re-applies the stored one.
     */
    private async keepBaselineThroughEdit(
      geometry: Balances,
      onlyBalances: boolean,
      resetScale: boolean,
    ): Promise<Balances> {
      const data = this.data
      if (!data) {
        return geometry
      }
      const pending = this.editContinuity
      this.editContinuity = null
      const stored = data.baselineScale ?? 1
      let scale = resetScale || (!onlyBalances && !pending) ? 1 : stored
      // Spec 624 §4.3: a start that does not continue the old baseline.
      let rebased = !onlyBalances
      // A user-typed initial price is a re-base: it wins over any edit.
      if (
        !resetScale &&
        pending &&
        geometryChanged(pending.settings, data.settings)
      ) {
        const price = await this.getLatestPrice(data.settings.pair)
        const { balances: after } = await this.impliedBalances(
          price,
          OrderSideEnum.buy,
        )
        const target = continuityTarget({
          initialBalances: pending.initialBalances,
          initialPrice: pending.initialPrice,
          currentBefore: pending.currentBalances,
          currentAfter: after,
          price,
          profitBase: pending.profitBase,
        })
        const k = baselineScale(
          geometry,
          data.initialPrice,
          target,
          pending.profitBase,
        )
        rebased = !k
        if (k) {
          scale = k
          this.handleLog(
            `Settings edit keeps the P&L baseline (spec 421): price ${price}, target ${target}, scale ${k}`,
          )
        } else {
          scale = 1
          this.handleWarn(
            `Settings edit: baseline not kept (spec 421), target ${target}, price ${price}; using the new levels`,
          )
        }
        if (this.carriedInventoryApplies()) {
          this.foldEditInventory(pending, after, price)
        }
      }
      if (scale !== stored) {
        data.baselineScale = scale
        this.updateData({ baselineScale: scale })
      }
      if (rebased) {
        data.baselineAt = Date.now()
        const update: Partial<ClearBotSchema> = { baselineAt: data.baselineAt }
        const { total, freeTotal } = data.profit
        // Spec 625 §4.3: earlier position results are in this baseline.
        if (
          !this.futures &&
          (typeof data.bookedSinceBaseline === 'number' ||
            total !== (freeTotal ?? total))
        ) {
          data.bookedSinceBaseline = 0
          this.bookedSinceRows = undefined
          update.bookedSinceBaseline = 0
        }
        this.updateData(update)
      }
      return scale === 1 ? geometry : scaleBalances(geometry, scale)
    }

    /** Filled entry-side grid orders no exit has been matched to yet. */
    private unpairedEntries(): Order[] {
      return this.getOrdersByStatusAndDealId({ status: 'FILLED' }).filter(
        (o) =>
          o.typeOrder === TypeOrderEnum.regular &&
          isEntrySide(o.side, this.isShort),
      )
    }

    /** Spec 421 §2.2 — record what the edited grid carries and its cost. */
    private foldEditInventory(
      pending: NonNullable<BotHelper['editContinuity']>,
      after: Balances,
      price: number,
    ) {
      const data = this.data
      if (!data) {
        return
      }
      const isShort = this.isShort
      const entries = this.unpairedEntries()
      const pool = foldCarriedInventory({
        isShort,
        heldBefore: isShort
          ? pending.currentBalances.quote
          : pending.currentBalances.base,
        heldAfter: isShort ? after.quote : after.base,
        entries: entries.map((o) => ({
          qty: +o.executedQty || +o.origQty,
          price: +o.price,
        })),
        previous: pending.carried,
        initialPriceStart: pending.initialPriceStart,
        price,
        at: Date.now(),
      })
      entries.forEach((o) => this.deleteOrder(o.clientOrderId))
      data.carriedInventory = pool
      this.updateData({ carriedInventory: pool })
      this.handleLog(
        `Settings edit carries ${pool?.qty ?? 0} at ${pool?.price ?? 0} (spec 421), folded ${entries.length} unpaired fills`,
      )
    }

    /**
     * Calculate initial balances from initial price<br />
     *
     * Save to db, emit updates via {@link BotHelper#ioUpdate}
     *
     * @param {number} price Initial price to count balances from
     * @param {InitialPriceFromEnum} [from] Initial price from swap order or latest price. Default: swap
     */
    protected async generateInitialBalances(
      price: number,
      from: InitialPriceFromEnum = InitialPriceFromEnum.swap,
      onlyBalances = false,
      resetScale = false,
    ): Promise<void> {
      if (!onlyBalances) {
        const orders = await this.ordersDb.readData(
          { status: 'FILLED', botId: this.botId },
          { price: 1, origQty: 1, side: 1 },
          {},
          true,
        )
        let _price = price
        if (orders.status === StatusEnum.notok) {
          this.handleErrors(
            `Cannot read orders for intial price ${orders.reason}`,
            'initial balances',
            '',
            false,
            false,
            false,
          )
        } else {
          const sell = orders.data.result.filter((o) => o.side === 'SELL')
          const buy = orders.data.result.filter((o) => o.side === 'BUY')
          const sellQuote = sell.reduce(
            (acc, v) => acc + +v.origQty * +v.price,
            0,
          )
          const sellBase = sell.reduce((acc, v) => acc + +v.origQty, 0)
          const buyQuote = buy.reduce(
            (acc, v) => acc + +v.origQty * +v.price,
            0,
          )
          const buyBase = buy.reduce((acc, v) => acc + +v.origQty, 0)
          const pr = !this.isShort ? buyQuote / buyBase : sellQuote / sellBase
          if (pr && !isNaN(pr) && pr > 0) {
            this.handleLog(
              `Set new initial price based on filled orders: ${pr}, parameter price: ${price}`,
            )
            _price = pr
          }
        }
        if (!this.data) {
          return
        }
        const { pair } = this.data.settings
        const usdRate = (await this.getUsdRate(pair)) || 1
        const data: Partial<ClearBotSchema> = {
          initialPrice: _price,
          initialPriceStart: _price,
          initialPriceFrom: from,
          initialPriceStartFrom: from,
          usdRate,
        }
        if (this.data) {
          this.data = { ...this.data, ...data }
        }
        this.emit('bot settings update', data)
        this.updateData({ ...data })
      }
      const initialGrids = await this.generateCurrentGrids(
        price,
        OrderSideEnum.buy,
        true,
        false,
        true,
      )
      let diff = 0
      if (this.data?.settings.newBalance) {
        const allBuys = await this.generateCurrentGrids(
          (this.data?.settings.topPrice ?? price) * 2,
          OrderSideEnum.sell,
          true,
          false,
          true,
        )
        const allBuysQuote = allBuys.reduce(
          (acc, v) => acc + v.qty * v.price,
          0,
        )
        const currentQuote = initialGrids.reduce(
          (acc, v) => acc + v.qty * v.price,
          0,
        )
        diff = Math.max(allBuysQuote - currentQuote, 0)
        this.handleDebug(
          `Calculate diff in generate initial balance ${diff}, all buy - ${allBuysQuote}, current - ${currentQuote}`,
        )
      }
      const geometry = {
        base: initialGrids.reduce(
          (acc, v) => (acc += v.side === OrderSideEnum.sell ? v.qty : 0),
          0,
        ),
        quote:
          initialGrids.reduce(
            (acc, v) =>
              (acc += v.side === OrderSideEnum.buy ? v.qty * v.price : 0),
            0,
          ) + diff,
      }
      const initialBalances = await this.keepBaselineThroughEdit(
        geometry,
        onlyBalances,
        resetScale,
      )
      if (this.data) {
        if (
          (this.data.initialBalances.base !== initialBalances.base ||
            this.data.initialBalances.quote !== initialBalances.quote) &&
          (this.data.initialBalances.base !== 0 ||
            this.data.initialBalances.quote !== 0)
        ) {
          this.handleDebug(
            'Reset real initial balances by initial balance change',
          )
          this.data.realInitialBalances = null
          this.data.lastBalanceChange = null
          this.updateData({
            realInitialBalances: null,
            lastBalanceChange: null,
          })
        }
      }
      const data = {
        initialBalances,
      }
      if (this.data) {
        this.data = { ...this.data, ...data }
      }

      this.emit('bot settings update', data)

      this.updateData({ ...data })
    }
    /**
     * Calculate current balances from current price<br />
     *
     * Save to db, emit updates via {@link BotHelper#ioUpdate}
     *
     * @param {number} price Price to count balances from
     */
    /**
     * What the grid's levels imply it holds at `price` (base above, quote
     * below). Spec 421 values an edit's new levels with it.
     */
    private async impliedBalances(
      price: number,
      side: OrderSideEnum,
    ): Promise<{ balances: Balances; currentGrids: Grid[] }> {
      const currentGrids = await this.generateCurrentGrids(
        price,
        side,
        true,
        false,
        true,
      )
      let diff = 0
      if (this.data?.settings.newBalance) {
        const allBuys = await this.generateCurrentGrids(
          (this.data?.settings.topPrice ?? price) * 2,
          OrderSideEnum.sell,
          true,
          false,
          true,
        )
        const allBuysQuote = allBuys.reduce(
          (acc, v) => acc + v.qty * v.price,
          0,
        )
        const currentQuote = currentGrids.reduce(
          (acc, v) => acc + v.qty * v.price,
          0,
        )
        diff = Math.max(allBuysQuote - currentQuote, 0)
        this.handleDebug(
          `Calculate diff in generate current balance ${diff}, all buy - ${allBuysQuote}, current - ${currentQuote}`,
        )
      }
      const balances = {
        base: currentGrids.reduce(
          (acc, v) => (acc += v.side === OrderSideEnum.sell ? v.qty : 0),
          0,
        ),
        quote:
          currentGrids.reduce(
            (acc, v) =>
              (acc += v.side === OrderSideEnum.buy ? v.qty * v.price : 0),
            0,
          ) + diff,
      }
      return { balances, currentGrids }
    }
    private async generateCurrentBalances(
      price: number,
      side: OrderSideEnum,
    ): Promise<void> {
      const { balances: currentBalances, currentGrids } =
        await this.impliedBalances(price, side)
      const orders = this.getOrdersByStatusAndDealId({
        defaultStatuses: true,
      })
      const levels = {
        active: {
          buy: orders.filter((o) => o.side === OrderSideEnum.buy).length || 0,
          sell: orders.filter((o) => o.side === OrderSideEnum.sell).length || 0,
        },
        all: {
          buy:
            currentGrids.filter((o) => o.side === OrderSideEnum.buy).length ||
            0,
          sell:
            currentGrids.filter((o) => o.side === OrderSideEnum.sell).length ||
            0,
        },
      }
      const data: Partial<ClearBotSchema> = {
        currentBalances,
        levels,
      }
      if (!this.data?.realInitialBalances || !this.data?.lastBalanceChange) {
        this.handleLog(`Set new real initial balances`)
        data.lastBalanceChange = +new Date()
        data.realInitialBalances = currentBalances
      }
      if (this.data) {
        this.data = { ...this.data, ...data }
      }
      this.emit('bot settings update', data)
      this.updateData({ ...data })
    }
    private async updateLevels(
      price: number,
      side: OrderSideEnum,
    ): Promise<void> {
      const currentGrids = await this.generateCurrentGrids(
        price,
        side,
        true,
        false,
        true,
      )
      const orders = this.getOrdersByStatusAndDealId({
        defaultStatuses: true,
      })
      const levels = {
        active: {
          buy: orders.filter((o) => o.side === OrderSideEnum.buy).length || 0,
          sell: orders.filter((o) => o.side === OrderSideEnum.sell).length || 0,
        },
        all: {
          buy:
            currentGrids.filter((o) => o.side === OrderSideEnum.buy).length ||
            0,
          sell:
            currentGrids.filter((o) => o.side === OrderSideEnum.sell).length ||
            0,
        },
      }
      const data: Partial<ClearBotSchema> = {
        levels,
      }
      if (this.data) {
        this.data = { ...this.data, ...data }
      }
      this.emit('bot settings update', data)
      this.updateData({ ...data })
    }
    /** A percentage ("value changed") take profit or stop loss is set. */
    private hasPercentTrigger(): boolean {
      const settings = this.data?.settings
      return (
        !!this.data?.initialPrice &&
        !!(
          (settings?.tpSl &&
            settings.tpSlCondition === 'valueChanged' &&
            settings.tpPerc) ||
          (settings?.sl &&
            settings.slCondition === 'valueChanged' &&
            settings.slPerc)
        )
      )
    }
    /**
     * Function to check if tp/sl condition is met<br />
     *
     * For price reached case - check if current price break the boundaries<br />
     *
     * For value changed case - calculate current value @ current price and initial value @ initial price and check if diff break the boundaries<br/>
     * @param {number} lastPrice Price to check condition for
     * @param {boolean} readFailed `bookedSinceBaseline` could not be read: check the stop loss without it (spec 631 §4.3)
     * @returns {TpSlReturn}
     */
    tpSl(
      lastPrice: number,
      readFailed = false,
    ): { value: TpSlReturn; text: string } {
      if (this.data && (this.data.settings.tpSl || this.data.settings.sl)) {
        const {
          slLowPrice,
          tpTopPrice,
          tpPerc,
          slPerc,
          tpSlCondition,
          slCondition,
          tpSl,
          sl,
        } = this.data.settings
        const { initialBalances, initialPrice, currentBalances } = this.data
        if (
          tpSlCondition === 'priceReached' &&
          tpTopPrice &&
          tpSl &&
          this.isShort
        ) {
          if (lastPrice <= tpTopPrice) {
            const text = `Last price: ${lastPrice}, TP price: ${tpTopPrice}, TP trigger`
            this.handleLog(text)
            return { text, value: TpSlReturn.tp }
          }
        }
        if (
          slCondition === 'priceReached' &&
          slLowPrice &&
          sl &&
          this.isShort
        ) {
          if (lastPrice >= slLowPrice) {
            const text = `Last price: ${lastPrice}, SL price: ${slLowPrice}, SL trigger`
            this.handleLog(text)
            return { text, value: TpSlReturn.sl }
          }
        }
        if (
          tpSlCondition === 'priceReached' &&
          tpTopPrice &&
          tpSl &&
          !this.isShort
        ) {
          if (lastPrice >= tpTopPrice) {
            const text = `Last price: ${lastPrice}, TP price: ${tpTopPrice}, TP trigger`
            this.handleLog(text)
            return { text, value: TpSlReturn.tp }
          }
        }
        if (
          slCondition === 'priceReached' &&
          slLowPrice &&
          sl &&
          !this.isShort
        ) {
          if (lastPrice <= slLowPrice) {
            const text = `Last price: ${lastPrice}, SL price: ${slLowPrice}, SL trigger`
            this.handleLog(text)
            return { text, value: TpSlReturn.sl }
          }
        }
        if (initialPrice && this.hasPercentTrigger()) {
          const initialValue =
            initialBalances.base * initialPrice + initialBalances.quote
          if (this.futures) {
            const current = this.data.position
            // Spec 117: against the entry the close is booked at, not the
            // whole-position average a neutral grid's close no longer uses.
            const entry = this.tpSlEntryPrice(current)
            if (entry === null) {
              return { text: '', value: TpSlReturn.none }
            }
            const diff =
              current.side === PositionSide.LONG
                ? lastPrice - entry
                : entry - lastPrice
            // Spec 064 §4.1: the live value of a position of `qty` base units
            // entered at `entry` and marked at `lastPrice` is
            // `qty * (lastPrice - entry)` — the same quantity
            // `profitAfterPositionClosed()` books when that position is closed
            // at `lastPrice`. Scaling it by `lastPrice / entry` understated a
            // long's open loss (the stop fired late) and overstated a short's
            // (it fired early).
            const val = current.qty * diff
            const valueChange = val + this.data.profit.total
            const totalPerc =
              valueChange / (initialValue / this.currentLeverage)
            if (
              tpSlCondition === 'valueChanged' &&
              tpPerc &&
              initialPrice &&
              tpSl
            ) {
              if (totalPerc >= tpPerc) {
                const value = this.math.round(totalPerc * 100)
                const refValue = this.math.round(tpPerc * 100)
                const text = `Position unPnL ${value}%, in settings ${refValue}%, TP trigger`
                this.handleLog(text)
                return { text, value: TpSlReturn.tp }
              }
            }
            if (
              slCondition === 'valueChanged' &&
              slPerc &&
              initialPrice &&
              sl
            ) {
              if (totalPerc <= slPerc) {
                const value = this.math.round(totalPerc * 100)
                const refValue = this.math.round(slPerc * 100)
                const text = `Position unPnL ${value}%, in settings ${refValue}%, SL trigger`
                this.handleLog(text)
                return { text, value: TpSlReturn.sl }
              }
            }
          } else {
            // Spec 631: the dashboard's figure. The result of a sold starting or
            // carried coin is in the balances already.
            const known = this.bookedSinceKnown()
            if (!known && !readFailed) {
              return { text: '', value: TpSlReturn.none }
            }
            const outside = known
              ? profitOutsideBalances(this.data)
              : this.data.profit.total
            const currentValue =
              currentBalances.base * lastPrice +
              currentBalances.quote +
              outside *
                (this.data.settings.profitCurrency === 'base' ? lastPrice : 1)
            if (
              known &&
              tpSlCondition === 'valueChanged' &&
              tpPerc &&
              initialPrice &&
              tpSl
            ) {
              const diff = (currentValue - initialValue) / initialValue
              if (diff >= tpPerc) {
                const value = this.math.round(diff * 100)
                const refValue = this.math.round(tpPerc * 100)
                const text = `Initial value: ${initialValue}, current value: ${currentValue}, diff: ${value}%, in settings ${refValue}%, TP trigger`
                this.handleLog(text)
                return { text, value: TpSlReturn.tp }
              }
            }
            if (
              slCondition === 'valueChanged' &&
              slPerc &&
              initialPrice &&
              sl
            ) {
              const diff = (currentValue - initialValue) / initialValue
              if (diff <= slPerc) {
                const value = this.math.round(diff * 100)
                const refValue = this.math.round(slPerc * 100)
                const text = `Initial value: ${initialValue}, current value: ${currentValue}, diff: ${value}%, in settings ${refValue}%, SL trigger`
                this.handleLog(text)
                return { text, value: TpSlReturn.sl }
              }
            }
          }
        }
      }
      return { text: '', value: TpSlReturn.none }
    }
    /**
     * Get base qty to sell if tp/sl action is stop and sell<br />
     *
     * @returns {number} Min amount between user base balance and current balances base amount
     */
    async sellBaseAmount(): Promise<number> {
      if (!this.data) {
        return 0
      }
      const { pair } = this.data.settings
      const ed = await this.getExchangeInfo(pair)
      if (!ed) {
        return 0
      }
      const orders = this.getOrdersByStatusAndDealId({
        defaultStatuses: true,
      })
      if (!this.isShort) {
        const balances = await this.checkAssets(true, true)
        const currentSellOrders = orders
          .filter((o) => o.side === OrderSideEnum.sell)
          .reduce(
            (acc, v) =>
              acc +
              (v.status === 'FILLED'
                ? +v.origQty
                : +v.origQty - +v.executedQty),
            0,
          )
        const currentBuyOrders = orders
          .filter(
            (o) =>
              o.status === 'PARTIALLY_FILLED' && o.side === OrderSideEnum.buy,
          )
          .reduce((acc, v) => acc + +v.executedQty, 0)
        const currentOrders = currentSellOrders + currentBuyOrders

        return this.math.round(
          Math.min(
            (balances?.get(ed.baseAsset.name)?.free ?? 0) + currentOrders,
            (this.data?.currentBalances.base || 0) +
              (this.data.feeBalance ?? 0),
          ),
          await this.baseAssetPrecision(ed.pair),
          true,
        )
      }
      const balances = await this.checkAssets(true, true)
      const currentBuyOrders = orders
        .filter((o) => o.side === OrderSideEnum.buy)
        .reduce(
          (acc, v) =>
            acc +
            (v.status === 'FILLED' ? +v.origQty : +v.origQty - +v.executedQty),
          0,
        )
      const currentSellOrders = orders
        .filter(
          (o) =>
            o.status === 'PARTIALLY_FILLED' && o.side === OrderSideEnum.sell,
        )
        .reduce((acc, v) => acc + +v.executedQty, 0)
      const currentOrders = currentSellOrders + currentBuyOrders

      const latestPrice = await this.getLatestPrice(this.data.symbol.symbol)
      return this.math.round(
        Math.min(
          (balances?.get(ed.quoteAsset.name)?.free ?? 0) / latestPrice +
            currentOrders,
          (this.data?.currentBalances.quote || 0) / latestPrice +
            (this.data.feeBalance ?? 0),
        ),
        await this.baseAssetPrecision(ed.pair),
        true,
      )
    }
    /** Set price timer */
    startPriceTimer() {
      if (this.priceTimer) {
        clearTimeout(this.priceTimer)
      }
      this.priceTimer = setInterval(
        () => this.priceTimerFn(this.botId),
        this.priceTimeout,
      )
    }
    /** Stop price timer */
    stopPriceTimer() {
      if (this.priceTimer) {
        clearTimeout(this.priceTimer)
      }
    }
    /**
     * The snapshot `GridMonitor` is fed — the only shape it reads a bot
     * through.
     *
     * Built here rather than inline so the sample taken on every price update,
     * the one main-app's override of that callback takes, and the final one
     * taken when the bot stops cannot drift apart (spec 064 §4.2).
     */
    protected gridStatsSnapshot():
      | BotParentProcessStatsEventDtoGrid['payload']['bot']
      | null {
      if (!this.data) {
        return null
      }
      return {
        _id: this.botId,
        exchange: this.data.exchange,
        initialBalances: this.data.initialBalances,
        initialPrice: this.data.initialPrice,
        currentBalances: this.data.currentBalances,
        realInitialBalances: this.data.realInitialBalances,
        settings: {
          marginType: this.data.settings.marginType,
          leverage: this.data.settings.leverage,
          profitCurrency: this.data.settings.profitCurrency,
        },
        position: this.data.position,
        closeEntry: this.data.closeEntry,
        profit: {
          total: this.data.profit.total,
          freeTotal: this.data.profit.freeTotal,
        },
        bookedSinceBaseline: this.data.bookedSinceBaseline,
        stats: this.data.stats,
      }
    }
    /**
     * Take the final stats measurement and flush it before the bot goes away.
     *
     * A grid bot is sampled at most once a minute and nothing used to remove
     * it from `GridMonitor`, so the window it stops in — the one holding the
     * drawdown that fired the stop-loss, or the run-up that fired the
     * take-profit — was neither sampled nor written. `afterBotStop()` runs at
     * the TOP of `stop()`, before the closing order, so the position is still
     * open here and the measurement is the unrealized result the bot is
     * stopping on.
     *
     * The wait is bounded: `removeBotStats` runs under the same per-bot
     * `IdMute` key as the sample, whose wait queue is a `getFixedArray` — an
     * evicted waiter's promise never settles, and `stop()` awaits this before
     * it places the closing order. Spec 064 §4.2.
     */
    private async flushBotStats(): Promise<void> {
      const bot = this.gridStatsSnapshot()
      if (!bot || !this.data) {
        return
      }
      const symbol = this.data.symbol.symbol
      const price = this.getLastStreamData(symbol)?.price
      if (price === undefined) {
        return
      }
      let timer: NodeJS.Timeout | undefined
      try {
        await Promise.race([
          this.removeStats(bot, {
            symbol,
            price,
            time: +new Date(),
            volume: 0,
          }),
          new Promise<void>((resolve) => {
            timer = setTimeout(() => {
              this.handleWarn(
                `Stats flush on stop did not answer in ${FLUSH_STATS_TIMEOUT_MS}ms, continuing`,
              )
              resolve()
            }, FLUSH_STATS_TIMEOUT_MS)
          }),
        ])
      } finally {
        if (timer) {
          clearTimeout(timer)
        }
      }
    }
    /** Spec 631 §4.5: no last sample when its profit figure cannot be read. */
    private async removeStats(
      bot: BotParentProcessStatsEventDtoGrid['payload']['bot'],
      data: PriceMessage,
    ): Promise<void> {
      if (!this.bookedSinceKnown()) {
        await this.loadBookedSince()
        const now = this.gridStatsSnapshot()
        if (!now || !this.bookedSinceKnown()) {
          return
        }
        // Profit and booked part move together; the balances stay as taken.
        bot = {
          ...bot,
          profit: now.profit,
          bookedSinceBaseline: now.bookedSinceBaseline,
        }
      }
      await DealStats.getInstance().removeStats({
        event: 'removeStats',
        botType: BotType.grid,
        payload: { data, bot },
      })
    }
    async afterBotStop() {
      this.stopPriceTimer()
      this.stopConsumerHeartbeat()
      this.stopQuantRulesRetries()
      await this.flushBotStats()
      return
    }
    /** Check if price not update */

    @IdMute(mutex, (botId: string) => `${botId}priceTimerFn`)
    async priceTimerFn(_botId: string) {
      if (!this.data) {
        return
      }
      const symbol = this.data.symbol.symbol
      const lastStreamData = this.getLastStreamData(symbol)
      if (+new Date() - (lastStreamData?.time ?? 0) < this.priceTimeout) {
        this.trackPriceStreamHealth(symbol, false)
        return
      }
      const needPrice =
        this.data.settings.tpSl ||
        this.data.settings.sl ||
        (this.data.settings.useStartPrice && !this.data.haveStarted)
      if (!needPrice) {
        return
      }
      // Info-level, state-change only: see MainBot#trackPriceStreamHealth. A
      // grid bot on a symbol with no live stream evaluates its TP/SL on this
      // timer's cadence, not the market's. Logged only for bots that actually
      // depend on the price, and only after the gate above.
      // Noted after the REST read, which tells a quiet market from a missing
      // stream (see PriceStreamGapTracker#note).
      let restPrice: number | undefined
      if (this.exchange) {
        this.handleDebug(`Grid Required prices for ${symbol} in price timer`)
        const allPrices = await this.exchange?.getAllPrices(true)
        this.handleDebug(`Get all prices in price timer`)
        if (allPrices.status === StatusEnum.ok) {
          const prices = allPrices.data.filter((p) => p.pair === symbol)
          for (const p of prices) {
            restPrice = p.price
            this.checkOutOfBandOrders(p.pair, p.price)
            this.priceUpdateCallback(this.botId, {
              symbol: p.pair,
              price: p.price,
              time: +new Date(),
              volume: 0,
            })
          }
        }
      }
      this.trackPriceStreamHealth(
        symbol,
        true,
        priceMovedSince(lastStreamData?.price, restPrice),
      )
    }

    /** Spec 189: this call has nothing left to close. */
    private closeHandled(oldTpSl?: ReturnType<typeof this.tpSl>): boolean {
      return (
        this.stopFilled ||
        (!oldTpSl && this.blockLimit) ||
        this.data?.status === BotStatusEnum.closed
      )
    }

    @IdMute(mutex, (botId: string) => `${botId}closeBotByTp`)
    protected async closeBotByTp(
      _botId: string,
      msg: PriceMessage,
      oldTpSl?: ReturnType<typeof this.tpSl>,
      forceMarket = false,
    ) {
      const ed = await this.getExchangeInfo(msg.symbol)
      if (!ed || !this.data) {
        return
      }
      // Spec 189: one close per bot. Ticks that queued on this mutex while a
      // close was in flight re-ran `tpSl()` against balances the close never
      // updated in memory, and sold the whole grid amount again. A fresh
      // trigger after the close started (`blockLimit`), or any re-entry after
      // the stop order filled, has nothing left to do — nor does any call on a
      // bot that has already stopped (§6).
      if (this.closeHandled(oldTpSl)) {
        return
      }
      if (oldTpSl) {
        const find = this.allOrders.find(
          (o) => o.typeOrder === TypeOrderEnum.stop,
        )
        // Spec 274: a part-filled futures close is settled below (cancel,
        // book the executed part, close the rest). Spot keeps the old guard:
        // its close books balances, not a position.
        if (find?.status === 'PARTIALLY_FILLED' && !this.futures) {
          this.handleLog(
            `Found close order with status partially filled ${find.clientOrderId}`,
          )
          return
        }
        if (find?.status === 'FILLED') {
          this.handleLog(
            `Found close order with status filled ${find.clientOrderId}`,
          )
          return
        }
      }
      let { value: result, text } = oldTpSl || this.tpSl(msg.price)
      // Spec 631 §4.2: this tick loads the figure and is then checked. A target
      // price was checked above, without waiting.
      if (
        !oldTpSl &&
        result === TpSlReturn.none &&
        !this.bookedSinceKnown() &&
        this.hasPercentTrigger()
      ) {
        const known = await this.bookedSinceReady()
        if (!this.data || this.closeHandled()) {
          return
        }
        ;({ value: result, text } = this.tpSl(msg.price, !known))
      }
      if (result !== TpSlReturn.none) {
        if (!oldTpSl) {
          const event = result === TpSlReturn.tp ? 'Take Profit' : 'Stop Loss'
          this.onTpSlTriggered(result, text)
          if (this.shouldProceed()) {
            this.botEventDb.createData({
              userId: this.userId,
              botId: this.botId,
              event,
              botType: this.botType,
              description: `${event} action triggered: ${text}`,
              paperContext: !!this.data?.paperContext,
            })
          }
        }
        if (
          (this.data.settings.tpSlAction === 'stop' &&
            result === TpSlReturn.tp) ||
          (this.data.settings.slAction === 'stop' && result === TpSlReturn.sl)
        ) {
          this.stop(true)
        } else if (
          (this.data.settings.tpSlAction === 'stopAndSell' &&
            result === TpSlReturn.tp) ||
          (this.data.settings.slAction === 'stopAndSell' &&
            result === TpSlReturn.sl)
        ) {
          this.blockLimit = true
          if (this.futures) {
            // Spec 274, as `processSellAtStop` does since spec 273: cancel a
            // resting close without promoting it, book what it executed, and
            // only then size the next close from what is left.
            const settled = await this.settleRestingCloses()
            if (settled === 'filled' || settled === 'refused') {
              if (settled === 'refused') {
                this.clearCloseByTpTimers()
              }
              return
            }
            if (settled === 'pending') {
              this.retryCloseByTp(msg, { value: result, text }, forceMarket)
              return
            }
          }
          await this.cancelAllOrder(true, true, true)
          const payload: { grid?: Grid; additional?: OrderAdditionalParams } =
            {}
          const price = !oldTpSl
            ? msg.price
            : (await this.getLatestPrice(ed.pair)) || msg.price
          const type = forceMarket
            ? 'MARKET'
            : result === TpSlReturn.sl
              ? this.data.settings.slLimit
                ? 'LIMIT'
                : 'MARKET'
              : this.data.settings.tpSlLimit
                ? 'LIMIT'
                : 'MARKET'
          if (this.futures && this.data.position.qty !== 0) {
            const { side, qty } = this.data.position
            payload.grid = {
              side:
                side === PositionSide.LONG
                  ? OrderSideEnum.sell
                  : OrderSideEnum.buy,
              qty,
              price,
              newClientOrderId: this.getOrderId(`GRID-TP`),
              number: 0,
              type: TypeOrderEnum.stop,
            }
            payload.additional = {
              type,
              reduceOnly: true,
              positionSide: this.hedge
                ? this.futuresStrategy === FuturesStrategyEnum.long
                  ? PositionSide.LONG
                  : this.futuresStrategy === FuturesStrategyEnum.short
                    ? PositionSide.SHORT
                    : PositionSide.BOTH
                : PositionSide.BOTH,
            }
          } else if (this.futures) {
            this.handleLog('Position already closed. Executing stop method')
          } else {
            const qty = await this.sellBaseAmount()
            if (qty * msg.price < ed.quoteAsset.minAmount) {
              this.handleLog(
                'Cannot place order. Amount is lower than min allowed on exchange. Executing stop method',
              )
              return this.stop(true)
            } else {
              payload.grid = {
                side: !this.isShort ? OrderSideEnum.sell : OrderSideEnum.buy,
                qty,
                price,
                newClientOrderId: this.getOrderId(`GRID-TP`),
                number: 0,
                type: TypeOrderEnum.stop,
              }
              payload.additional = {
                type,
              }
            }
          }
          if (payload.grid && payload.additional) {
            const resultOrder = await this.sendGridToExchange(
              payload.grid,
              payload.additional,
              ed,
            )
            // Spec 240 §4.3, as in `processSellAtStop`: a futures close that came
            // back with no order leaves the position open, so it is retried like
            // a resting one instead of stopping the bot over an open position.
            // The close is reduce-only: if the first one was accepted and its
            // answer lost, the retry finds the position flat (and stops) or the
            // venue refuses it — it can never close more than the position.
            const noOrderBack = !resultOrder && this.futures
            // Spec 313 §4.2, as in `processSellAtStop`.
            if (
              noOrderBack &&
              (this.stopFilled ||
                this.blockedByFlatClose(payload.grid.newClientOrderId))
            ) {
              if (this.stopFilled) {
                return
              }
              return await this.endCloseOnFlatPosition(
                payload.grid.newClientOrderId,
              )
            }
            if (noOrderBack) {
              this.handleLog(
                'Close order not placed while the position is open. Retrying',
              )
            }
            if (
              noOrderBack ||
              (resultOrder && resultOrder.status !== 'FILLED')
            ) {
              this.startTimeoutTime = +new Date()
              if (
                this.enterMarketTimeout === 0 ||
                (this.enterMarketTimeout !== 0 &&
                  +new Date() + this.orderLimitRepositionTimeout <
                    (this.startTimeoutTime ?? new Date().getTime()) +
                      this.enterMarketTimeout)
              ) {
                this.limitTimer = setTimeout(
                  () =>
                    this.closeBotByTp(this.botId, msg, {
                      value: result,
                      text,
                    }),
                  this.orderLimitRepositionTimeout,
                )
              }

              if (
                this.enterMarketTimeout !== 0 &&
                !this.enterMarketTimer &&
                payload.additional.type === 'LIMIT'
              ) {
                this.enterMarketTimer = setTimeout(
                  () =>
                    this.closeBotByTp(
                      this.botId,
                      msg,
                      {
                        value: result,
                        text,
                      },
                      true,
                    ),
                  this.enterMarketTimeout,
                )
              }
              return
            }
            if (resultOrder && resultOrder.status === 'FILLED') {
              this.stopFilled = true
              this.handleLog('Stop order filled. Processing stop...')
            }
            if (
              resultOrder &&
              resultOrder.status === 'FILLED' &&
              this.futures
            ) {
              await this.profitAfterPositionClosed(resultOrder)
              this.resetPosition()
            }
            if (
              resultOrder &&
              resultOrder.status === 'FILLED' &&
              !this.futures
            ) {
              const multiplier = resultOrder.side === 'BUY' ? 1 : -1
              const currentBalances = {
                base:
                  this.data.currentBalances.base +
                  +(resultOrder.executedQty || resultOrder.origQty) *
                    multiplier,
                quote:
                  this.data.currentBalances.quote +
                  (resultOrder.cummulativeQuoteQty
                    ? parseFloat(resultOrder.cummulativeQuoteQty)
                    : +resultOrder.price * +resultOrder.executedQty) *
                    multiplier *
                    -1,
              }
              const price = +resultOrder.price
              if (this.data.settings.feeOrder && this.data.feeBalance) {
                if (!this.isShort) {
                  currentBalances.quote -= this.data.feeBalance * price
                } else {
                  currentBalances.base -= this.data.feeBalance / price
                }
              }
              currentBalances.base =
                currentBalances.base < 0 ? 0 : currentBalances.base
              currentBalances.quote =
                currentBalances.quote < 0 ? 0 : currentBalances.quote
              const _fee = await this.getUserFee(this.data.symbol.symbol)
              const fee = this.profitBase
                ? +resultOrder.executedQty * (_fee?.maker ?? 0)
                : +(
                    resultOrder.cummulativeQuoteQty ??
                    +resultOrder.price * +resultOrder.executedQty
                  ) * (_fee?.maker ?? 0)
              const profit = await this.spotCloseRemainder(
                currentBalances,
                price,
              )
              const profitUsd =
                (profit - fee) *
                (await this.getUsdRate(this.data.symbol.symbol))
              const fiatPart = {
                asset: this.profitBase
                  ? this.data.symbol.baseAsset
                  : this.data.symbol.quoteAsset,
                amount: profit - fee,
              }
              if (!this.shouldProceed()) {
                return
              }
              let booked: Partial<ClearBotSchema> = {}
              const res = await this.transactionDb.createData({
                updateTime: resultOrder.updateTime,
                side: resultOrder.side,
                amountBaseBuy:
                  resultOrder.side === OrderSideEnum.buy
                    ? +resultOrder.origQty
                    : 0,
                amountQuoteBuy:
                  resultOrder.side === OrderSideEnum.buy
                    ? +(
                        resultOrder.cummulativeQuoteQty ??
                        +resultOrder.price * +resultOrder.executedQty
                      )
                    : 0,
                amountBaseSell:
                  resultOrder.side === OrderSideEnum.sell
                    ? +resultOrder.origQty
                    : 0,
                amountQuoteSell:
                  resultOrder.side === OrderSideEnum.sell
                    ? +(
                        resultOrder.cummulativeQuoteQty ??
                        +resultOrder.price * +resultOrder.executedQty
                      )
                    : 0,
                amountFreeBaseBuy: 0,
                amountFreeQuoteBuy: 0,
                amountFreeBaseSell: 0,
                amountFreeQuoteSell: 0,
                priceSell:
                  resultOrder.side === OrderSideEnum.sell
                    ? +resultOrder.price
                    : 0,
                priceBuy:
                  resultOrder.side === OrderSideEnum.buy
                    ? +resultOrder.price
                    : 0,
                idBuy:
                  resultOrder.side === OrderSideEnum.buy
                    ? resultOrder.clientOrderId
                    : '',
                idSell:
                  resultOrder.side === OrderSideEnum.sell
                    ? resultOrder.clientOrderId
                    : '',
                feeBase: this.profitBase ? fee : 0,
                feeQuote: this.profitBase ? 0 : fee,
                profitBase: this.profitBase ? profit : 0,
                profitQuote: this.profitBase ? 0 : profit,
                botId: this.botId,
                userId: this.userId,
                symbol: this.data.settings.pair,
                baseAsset: ed.baseAsset.name,
                quoteAsset: ed.quoteAsset.name,
                profitUsdt: profitUsd,
                freeProfitUsd: profitUsd,
                profitCurrency: this.futures
                  ? this.coinm
                    ? ed.baseAsset.name
                    : ed.quoteAsset.name
                  : this.data.settings.profitCurrency === 'base'
                    ? ed.baseAsset.name
                    : ed.quoteAsset.name,
                paperContext: this.data.paperContext,
                cummulativeProfitBase: this.data.profit.total + profit - fee,
                cummulativeProfitQuote: this.data.profit.total + profit - fee,
                cummulativeProfitUsdt: this.data.profit.totalUsd + profitUsd,
                index: resultOrder.clientOrderId,
              })
              if (res.status === StatusEnum.ok) {
                this.emit('bot transaction update', {
                  ...res,
                  _id: `${res.data._id}`,
                })
                // Gated on the insert for the same reason as the one in
                // `processFilledStop`: both methods handle the same closing
                // fill — this one the venue's synchronous answer, that one the
                // user stream's delivery — and the unique `index` is what
                // decides which of them books it.
                this.saveProfitToDb(profitUsd, res.data.updateTime, fiatPart)
                // Same reason, and under the same gate, as in
                // `processFilledStop` (spec 073).
                this.data.profit = {
                  ...this.data.profit,
                  total: this.data.profit.total + profit - fee,
                  totalUsd: this.data.profit.totalUsd + profitUsd,
                }
                booked = this.addBookedSinceBaseline(
                  resultOrder.clientOrderId,
                  resultOrder.updateTime,
                  profit - fee,
                )
              }
              const data = {
                currentBalances,
                profit: this.data.profit,
                ...booked,
              }
              this.closingBalances = currentBalances
              this.emit('bot settings update', data)
              this.updateData({ ...data })
            }
          }
          // Spec 127: also when there was nothing to close — the grid is
          // already cancelled and blocked, so not stopping leaves it bare.
          this.stop(true)
        }
      } else {
        this.lockTpSlCheck = false
      }
    }
    /**
     * Price update callback<br />
     *
     * Call {@link BotHelper#tpSl} to check if tp/sl condition is met<br />
     *
     * If met - if action stop - call {@link BotHelper#stop}, if action stop and sell - get qty to sell {@link BotHelper#sellBaseAmount} if this qty > exchange min amount to place order - place order and call {@link BotHelper#stop}
     *
     * @param {PriceMessage} msg Update from {@link BotHelper#ioPrice}
     */
    @IdMute(
      mutex,
      (botId: string, msg: PriceMessage) => `${botId}price${msg.symbol}`,
      100,
    )
    override async priceUpdateCallback(
      _botId: string,
      msg: PriceMessage,
    ): Promise<void> {
      if (!this.finishLoad) {
        return
      }
      // Spec 189 §6: ticks queued behind a close, or delivered before the
      // price subscription is torn down, have nothing to check.
      if (this.stopFilled || this.data?.status === BotStatusEnum.closed) {
        return
      }
      if (msg.symbol !== this.data?.settings.pair) {
        this.lockTpSlCheck = false
        return
      }
      if (!this.lockTpSlCheck) {
        if (+new Date() - (this.lastPriceCheck.get(msg.symbol) ?? 0) < 1000) {
          this.lockTpSlCheck = false
          return
        }
        this.lockTpSlCheck = true
        const time = msg.time ? msg.time : (msg.eventTime ?? msg.time)
        const lastStreamData = this.getLastStreamData(msg.symbol)
        if (time < (lastStreamData?.time ?? 0)) {
          this.lockTpSlCheck = false
          return
        }
        this.setLastStreamData(msg.symbol, { price: msg.price, time })
        if (msg.price === lastStreamData?.price) {
          this.lockTpSlCheck = false
          return
        }

        if (
          +new Date() - (this.lastCheckPerSymbol.get(msg.symbol) ?? 0) >
            60 * 1000 &&
          // Spec 631 §4.5: a wrong maximum could not be taken back.
          this.bookedSinceKnown()
        ) {
          this.lastCheckPerSymbol.set(msg.symbol, +new Date())
          const bot = this.gridStatsSnapshot()
          if (bot) {
            const data: BotParentProcessStatsEventDtoGrid = {
              event: 'processStats',
              botId: this.botId,
              botType: BotType.grid,
              payload: { data: msg, bot },
            }
            DealStats.getInstance().updateStats(data)
          }
        }
        const ed = await this.getExchangeInfo(msg.symbol)
        if (!ed) {
          this.lockTpSlCheck = false
          return
        }

        if (this.data) {
          const {
            initPriceForStartPrice,
            haveStarted,
            settings: { useStartPrice, startPrice },
          } = this.data
          if (!haveStarted && useStartPrice) {
            if (
              startPrice &&
              startPrice !== '' &&
              startPrice !== '0' &&
              !isNaN(+startPrice) &&
              initPriceForStartPrice
            ) {
              if (
                (initPriceForStartPrice <= +startPrice &&
                  msg.price >= +startPrice) ||
                (initPriceForStartPrice >= +startPrice &&
                  msg.price <= +startPrice)
              ) {
                this.handleLog(
                  `Start price reached current: ${msg.price}, init: ${initPriceForStartPrice}, start: ${startPrice}`,
                )
                this.data.haveStarted = true
                this.updateData({
                  haveStarted: true,
                  //@ts-ignore
                  swapType: null,
                  //@ts-ignore
                  swapSellCount: null,
                  //@ts-ignore
                  initPriceForStartPrice: null,
                })
                this.swapAssets()
                this.lockTpSlCheck = false
                return
              }
              if (this.data.status !== BotStatusEnum.range) {
                this.setRangeOrError()
              }
              this.lockTpSlCheck = false
              return
            }
            if (this.data.status !== BotStatusEnum.range) {
              this.setRangeOrError()
            }
            this.lockTpSlCheck = false
            return
          }
          await this.gridTrailingTick(msg)
          if (!this.data) {
            this.lockTpSlCheck = false
            return
          }
          if (
            this.data.status === BotStatusEnum.range &&
            msg.price >= this.data.settings.lowPrice &&
            msg.price <= this.data.settings.topPrice
          ) {
            this.restoreFromRangeOrError()
          }
          if (
            this.data.status === BotStatusEnum.open &&
            (msg.price < this.data.settings.lowPrice ||
              msg.price > this.data.settings.topPrice)
          ) {
            await this.onPriceOutOfRange(msg)
            this.setRangeOrError()
          }
        }
        if (this.exchange && this.data) {
          await this.closeBotByTp(this.botId, msg)
        } else {
          this.lockTpSlCheck = false
        }
      }
    }
    /**
     * Calculate avg price for base
     */
    protected async avgPrice() {
      if (this.data && this.data.initialPrice) {
        const currentGrids = await this.generateCurrentGrids(
          this.data.initialPrice,
          OrderSideEnum.buy,
          true,
          false,
          true,
        )
        let currentBase = this.data.initialBalances.base
        let currentQuote = this.data.initialBalances.quote
        if (this.data.settings.profitCurrency === 'base') {
          currentBase += this.data.profit.freeTotal || this.data.profit.total
        }
        if (this.data.settings.profitCurrency === 'quote') {
          currentQuote += this.data.profit.freeTotal || this.data.profit.total
        }
        const latestPrice = this.data.initialPrice
        let avgPrice = this.data.initialPrice
        const currentValue = currentBase * latestPrice + currentQuote
        const initialValue =
          this.data.initialPrice * this.data.initialBalances.base +
          this.data.initialBalances.quote
        let quote = currentQuote
        let base = currentBase
        for (const g of currentGrids
          .filter((cg) =>
            currentValue > initialValue
              ? cg.side === OrderSideEnum.buy
              : currentValue < initialValue
                ? cg.side === OrderSideEnum.sell
                : false,
          )
          .sort((a, b) =>
            currentValue > initialValue
              ? b.price - a.price
              : currentValue < initialValue
                ? a.price - b.price
                : 1,
          )) {
          const currentGridsOnPrice = await this.generateCurrentGrids(
            g.price,
            g.side,
            true,
            false,
            true,
          )
          const newBase =
            currentGridsOnPrice
              .filter((g) => g.side === OrderSideEnum.sell)
              .reduce((acc, v) => acc + v.qty, 0) +
            (this.data.settings.profitCurrency === 'base'
              ? this.data.profit.freeTotal || this.data.profit.total
              : 0)
          const newQuote =
            currentGridsOnPrice
              .filter((g) => g.side === OrderSideEnum.buy)
              .reduce((acc, v) => acc + v.qty * v.price, 0) +
            (this.data.settings.profitCurrency === 'quote'
              ? this.data.profit.freeTotal || this.data.profit.total
              : 0)
          if (
            (currentValue > initialValue &&
              newBase * g.price + newQuote > initialValue) ||
            (currentValue < initialValue &&
              newBase * g.price + newQuote < initialValue)
          ) {
            quote = newQuote
            base = newBase
          } else {
            break
          }
        }
        /*let base = this.data.currentBalances.base
      let quote = this.data.currentBalances.quote
      if (this.data.settings.profitCurrency === 'base') {
        base += this.data.profit?.total
      }
      if (this.data.settings.profitCurrency === 'quote') {
        quote += this.data.profit?.total
      }
      const profit = this.data.profit?.total
      let used = 0
      if (currentGrids.length > 0) {
        for (const g of currentGrids) {
          if (
            (this.data.settings.profitCurrency === 'base' &&
              g.qty <= profit - used) ||
            (this.data.settings.profitCurrency === 'quote' &&
              g.qty * g.price <= profit - used)
          ) {
            const tempQuote = quote - g.qty * g.price
            if (tempQuote >= 0) {
              used +=
                this.data.settings.profitCurrency === 'base'
                  ? g.qty
                  : g.qty * g.price
              quote = tempQuote
              base += g.qty
            }
          } else {
            break
          }
        }
      }*/

        avgPrice = (initialValue - quote) / base
        if (avgPrice === Infinity || avgPrice === -Infinity) {
          avgPrice = 0
        }
        if (isNaN(avgPrice) || this.data.profit.total === 0) {
          avgPrice = this.data.initialPrice
        }
        this.data.avgPrice = avgPrice
        this.emit('bot settings update', { avgPrice })
        this.updateData({ avgPrice })
      }
    }
    /**
     * Reload bot after settings changed
     */
    override async reloadBot(
      _botId: string,
      buyType?: BuyTypeEnum,
      buyCount?: string,
      buyAmount?: number,
      profitCurrencyChanged?: boolean,
      keepBaseline = true,
    ) {
      if (this.reloadTimer) {
        clearTimeout(this.reloadTimer)
        this.reloadTimer = null
      }
      if (this.restartProcess) {
        return this.handleLog('Bot already restarting')
      }
      this.handleLog(`Reload bot`)
      const _id = this.startMethod('reloadBot')
      this.restartProcess = true
      // No teardown here: `start()` cancels the whole book once, right before
      // the fresh grid is placed, so the bot is not left without orders for
      // the whole load. Every `start()` exit before that point sweeps it.
      // A grid still waiting for its start price has bought nothing yet: an
      // edit that sends no buy type keeps the one chosen at start (spec 413).
      if (
        !buyType &&
        !this.data?.haveStarted &&
        this.swapType !== BuyTypeEnum.proceed
      ) {
        buyType = this.swapType
        buyCount = `${this.swapSellCount}`
        buyAmount = this.swapOrderQty
      }
      if (!buyType) {
        this.restart = true
      } else {
        this.restart = false
        this.swapLock = false
      }
      this.grids = null
      this.prevGrids = null
      this.swapType = buyType ?? BuyTypeEnum.proceed
      this.swapSellCount = buyCount ? +buyCount : 0
      this.swapOrderQty = buyAmount ?? 0
      if (!this.data?.haveStarted) {
        await this.updateData({
          swapType: undefined,
          swapSellCount: undefined,
          initPriceForStartPrice: undefined,
        })
      }
      this.profitCurrencyChanged = !!profitCurrencyChanged
      this.armEditContinuity(keepBaseline && !profitCurrencyChanged)
      // An edit whose reload never placed a ladder is still to be placed.
      if (this.data?.haveStarted) {
        this.settingsBeforeEdit ??= { ...this.data.settings }
      }
      this.endMethod(_id)
      try {
        await this.start(true)
      } finally {
        this.restartProcess = false
      }
    }
    /**
     * Set new initial price<br />
     *
     * Update avg price<br />
     *
     * @param {number} initialPrice price to set
     */
    setInitialPrice(initialPrice: number) {
      if (this.data) {
        if (initialPrice !== this.data.initialPrice) {
          this.data.initialPrice = initialPrice
          this.emit('bot settings update', { initialPrice })

          this.updateData({ initialPrice })
          // A user-typed initial price is an explicit re-base (spec 421 §2.1).
          this.generateInitialBalances(
            this.data.initialPrice,
            this.data.initialPriceFrom,
            true,
            true,
          )
          this.avgPrice()
        }
      }
    }

    /**
     * Add an out-of-band correction to this GRID bot's realized profit (core
     * spec 284), the grid counterpart of the DCA helper's method of the same
     * name (spec 239). Internal-API method, reached by bot id through
     * `callBotFunctionFromMeta` on the grid bot host.
     *
     * The worker owns `data.profit` while it runs: `createTransaction` adds to
     * the in-memory copy and `$set`s it whole, so a database write alone is
     * overwritten at the next booking. This adds the delta to the in-memory
     * copy and persists it with the id in `profitCorrections`, so a repeat of
     * the same id is a no-op.
     *
     * `cause` is `{ positionOnly: true }` for a position result (spec 624
     * §5.3): the free totals stay. Otherwise, when given, it is
     * a fill the bot never booked. Its counters move
     * the way a booking moves them (`transactionsCount`, the futures position
     * through `calculatePosition` and its once-per-fill guard, `feePaid` on a
     * `feeByAsset` bot, the hourly account profit). It places, cancels and
     * re-prices nothing: the grid's orders are not touched.
     *
     * Returns `applied`, `duplicate`, or `refused: <why>`. Never throws.
     */
    public async applyProfitCorrection(
      delta: ProfitCorrectionDelta,
      reason: string,
      correctionId: string,
      cause?: GridCorrectionFill | GridPositionOnly,
    ): Promise<string> {
      let added = false
      try {
        const invalid = invalidGridProfitCorrection(delta, correctionId, cause)
        if (invalid) {
          return `refused: ${invalid}`
        }
        if (this.botType !== BotType.grid) {
          return 'refused: only a grid bot is served here'
        }
        if (!this.loadingComplete || !this.data?.profit) {
          // loadData() would replace `data` from the snapshot after us.
          return 'refused: bot data not loaded yet'
        }
        const applied: string[] = this.data.profitCorrections ?? []
        if (applied.includes(correctionId)) {
          this.handleLog(`Profit correction ${correctionId} already applied`)
          return 'duplicate'
        }
        const positionOnly = isPositionOnly(cause)
        const fill = positionOnly ? undefined : cause
        const before = this.data.profit
        const profitCorrections = [...applied, correctionId]
        this.data.profit = addGridProfitCorrection(
          this.data.profit,
          delta,
          positionOnly,
        )
        this.data.profitCorrections = profitCorrections
        const update: Partial<ClearBotSchema> = {
          profit: { ...this.data.profit },
          profitCorrections,
        }
        if (fill) {
          const count = this.data.transactionsCount ?? { buy: 0, sell: 0 }
          this.data.transactionsCount = {
            buy: (count.buy ?? 0) + (fill.side === 'BUY' ? 1 : 0),
            sell: (count.sell ?? 0) + (fill.side === 'SELL' ? 1 : 0),
          }
          update.transactionsCount = this.data.transactionsCount
          if (this.data.flags?.includes(BotFlags.feeByAsset)) {
            this.data.feePaid = {
              base: (this.data.feePaid?.base ?? 0) + fill.fee.base,
              quote: (this.data.feePaid?.quote ?? 0) + fill.fee.quote,
            }
            update.feePaid = this.data.feePaid
          }
        }
        added = true
        this.handleLog(
          `Profit correction ${correctionId} (${reason}): total ${before.total} -> ${this.data.profit.total}, totalUsd ${before.totalUsd} -> ${this.data.profit.totalUsd}${fill ? `, fill ${fill.clientOrderId} ${fill.side} ${fill.qty} @ ${fill.price}` : ''}`,
        )
        if (fill) {
          // Persists the position itself; refused if this fill is already in.
          await this.calculatePosition({
            clientOrderId: fill.clientOrderId,
            side: fill.side,
            symbol: this.data.settings.pair,
            price: `${fill.price}`,
            origQty: `${fill.qty}`,
            executedQty: `${fill.qty}`,
            updateTime: fill.updateTime,
          } as Order)
        }
        await this.updateData(update)
        // updateData schedules the Redis snapshot with a delay; a restart
        // inside that window would restore the uncorrected profit.
        await this.setToRedis('botData', this.data)
        if (fill) {
          this.saveProfitToDb(delta.totalUsd, fill.updateTime, {
            asset: this.data.symbol?.quoteAsset ?? '',
            amount: delta.total,
          })
        }
        this.emit('bot settings update', {
          profit: this.data.profit,
          ...(update.transactionsCount
            ? { transactionsCount: update.transactionsCount }
            : {}),
          ...(update.feePaid ? { feePaid: update.feePaid } : {}),
        })
        return 'applied'
      } catch (e) {
        const why = (e as Error)?.message ?? `${e}`
        this.handleWarn(`Profit correction ${correctionId} failed: ${why}`)
        // Once added in memory the correction stays: the next booking
        // persists it, and a repeat must still be a no-op.
        return added ? `applied, persist failed: ${why}` : `refused: ${why}`
      }
    }
    /**
     * Correct `bookedSinceBaseline` of this running spot grid from the coins it
     * holds (spec 627 §4.3). Internal-API method, reached by bot id through
     * `callBotFunctionFromMeta` on the grid bot host, because the worker's copy
     * would overwrite a database write. Profit, balances and orders stay.
     *
     * `expected` is the value the caller read: another one refuses. `to` sets a
     * given value instead of computing it (restore). Never throws.
     */
    @IdMute(mutex, (botId: string) => `${botId}`)
    public async correctBookedSinceBaseline(
      _botId: string,
      expected: number,
      correctionId: string,
      opts: { dryRun?: boolean; to?: number } = {},
    ): Promise<BookedSinceCorrection> {
      const refused = (reason: string): BookedSinceCorrection => ({
        status: 'refused',
        reason,
      })
      let applied: BookedSinceCorrection | null = null
      try {
        if (this.botType !== BotType.grid || this.futures) {
          return refused('only a spot grid is served here')
        }
        if (!this.loadingComplete || !this.data?.profit) {
          return refused('bot data not loaded yet')
        }
        if (this.data.profitCorrections?.includes(correctionId)) {
          return { status: 'duplicate' }
        }
        if (this.isShort || this.profitBase) {
          return refused('only a long grid with profit in quote')
        }
        // A fill moves the balances and the booked result at different moments.
        const fills = await this.ordersDb.countData({
          botId: this.botId,
          status: 'FILLED',
          updateTime: { $gt: Date.now() - FILL_SETTLE_MS },
        })
        if (fills.status === StatusEnum.notok) {
          return refused(`orders not read: ${fills.reason}`)
        }
        if (fills.data.result) {
          return refused('a fill was just booked')
        }
        // Read after the await: nothing below yields until the value is set.
        const data = this.data
        const before = data.bookedSinceBaseline
        if (data.baselineAt) {
          return refused('the grid has a new baseline')
        }
        if (
          typeof before !== 'number' ||
          !(Math.abs(before - expected) <= 1e-6)
        ) {
          return refused(`holds ${before}, not ${expected}`)
        }
        const after =
          opts.to ??
          bookedFromHoldings({
            currentBalances: data.currentBalances,
            initialBalances: data.initialBalances,
            initialPrice: data.initialPrice,
            carriedInventory: data.carriedInventory,
            entries: this.unpairedEntries().map((o) => ({
              qty: +o.executedQty || +o.origQty,
              price: +o.price,
            })),
          })
        if (after === null || !Number.isFinite(after)) {
          return refused('the coins held are not explained')
        }
        if (opts.dryRun) {
          return { status: 'dry-run', before, after }
        }
        const update: Partial<ClearBotSchema> = {
          bookedSinceBaseline: after,
          profitCorrections: [...(data.profitCorrections ?? []), correctionId],
        }
        Object.assign(data, update)
        applied = { status: 'applied', before, after }
        this.handleLog(
          `Booked since baseline correction ${correctionId}: ${before} -> ${after}`,
        )
        await this.updateData(update)
        // A restart inside updateData's snapshot delay would restore the old one.
        await this.setToRedis('botData', this.data)
        this.emit('bot settings update', { bookedSinceBaseline: after })
        return applied
      } catch (e) {
        const why = (e as Error)?.message ?? `${e}`
        this.handleWarn(
          `Booked since baseline correction ${correctionId} failed: ${why}`,
        )
        // Once in memory it stays: the next booking persists the value.
        return applied ? { ...applied, reason: why } : refused(why)
      }
    }
    private gridLiveStatsParams(
      data: ClearBotSchema,
    ): CalculateGridLiveStatsParams {
      return {
        bot: {
          _id: this.botId,
          stats: data.stats,
          symbol: data.symbol,
          initialBalances: data.initialBalances,
          initialPrice: data.initialPrice,
          usdRate: data.usdRate,
          exchange: data.exchange,
          profit: data.profit,
          status: data.status,
          position: data.position,
          closeEntry: data.closeEntry,
          bookedSinceBaseline: data.bookedSinceBaseline,
          currentBalances: data.currentBalances,
          lastPrice: data.lastPrice,
          lastUsdRate: data.lastUsdRate,
          workingShift: data.workingShift,
          settings: {
            profitCurrency: data.settings.profitCurrency,
            marginType: data.settings.marginType,
            leverage: data.settings.leverage,
            budget: data.settings.budget,
            pair: data.settings.pair,
            futures: data.settings.futures,
            strategy: data.settings.strategy,
          },
        },
      }
    }
    /**
     * Save the live stats of the closed grid (spec 517 §4.1). Large accounts sort
     * their lists by them, and nothing writes them again. Not awaited by `stop()`:
     * a slow or failed write must not hold the close.
     */
    private saveFinalLiveStats() {
      if (this.statsTimer) {
        clearTimeout(this.statsTimer)
      }
      this.statsWrite = (this.statsWrite ?? Promise.resolve())
        .catch(() => undefined)
        .then(() => this.fillBookedSinceBaseline())
        .then(async () => {
          // Read now, so a booking that ended meanwhile is included. No initial
          // price: the grid never started. No flag: it was started again.
          if (
            !this.statsFinal ||
            !this.data?.initialPrice ||
            !this.shouldProceed()
          ) {
            return
          }
          await botMonitor.calculateGridLiveStats(
            this.gridLiveStatsParams({
              ...this.data,
              currentBalances:
                this.closingBalances ?? this.data.currentBalances,
            }),
          )
        })
        .catch((e) =>
          this.handleWarn(
            `Final live stats were not saved: ${(e as Error)?.message ?? e}`,
          ),
        )
    }
    @IdMute(mutex, (botId: string) => `${botId}updateLiveStats`)
    async updateLiveStats(_botId: string, time: number) {
      if (!this.data || !this.shouldProceed()) {
        this.handleDebug(`No data or shouldn't proceed for live stats update`)
        return
      }
      if (this.statsFinal) {
        return
      }
      if (time < this.lastStatsCheck) {
        this.handleDebug(
          `Time ${time} is before last stats check ${this.lastStatsCheck}`,
        )
        return
      }
      if (this.statsTimer) {
        clearTimeout(this.statsTimer)
      }
      this.handleDebug(`Updating live stats at time ${time}`)
      this.lastStatsCheck = time
      // Spec 287: a position no fill refreshed (restart, out-of-range grid).
      if (
        this.futures &&
        this.data.position &&
        this.tpSlEntryPrice(this.data.position) === null
      ) {
        await this.tpSlEntryQueue
      }
      await this.fillBookedSinceBaseline()
      // Spec 517: the grid stopped while this update waited.
      if (this.statsFinal) {
        return
      }
      this.statsWrite = botMonitor.calculateGridLiveStats(
        this.gridLiveStatsParams(this.data),
      )
      await this.statsWrite
      if (!this.statsFinal) {
        this.setStatsTimer()
      }
    }
  }

  return BotHelper as new (
    id: string,
    exchange: ExchangeEnum,
    log?: boolean,
    serviceRestart?: boolean,
    ignoreStats?: boolean,
  ) => BotHelper & InstanceType<TBaseClass>
}

export default createBotHelper
