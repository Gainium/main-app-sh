import ExchangeChooser from '../../exchange/exchangeChooser'
import {
  BaseReturn,
  BotMarginTypeEnum,
  ExchangeInUser,
  GeneralFuture,
  GeneralOpenOrder,
  StatusEnum,
  PositionSide,
  OrderTypes,
  TypeOrderEnum,
  ExchangeEnum,
  ExcludeDoc,
  DCABotSchema,
  DCABotSettings,
  ClearPairsSchema,
  CommonOrder,
} from '../../../types'
import {
  botDb,
  dcaBotDb,
  orderDb,
  pairDb,
  comboBotDb,
  dcaDealsDb,
  comboDealsDb,
} from '../../db/dbInit'
import { carriesBuilderCode } from '../../exchange/builderFeeVenues'
import { getFuturePositionId } from '../../exchange/helpers'
import { partialAnswer } from '../../exchange/partialAnswer'
import { isFutures, isPaper } from '../../utils'
import { MathHelper } from '../../utils/math'
import logger from '../../utils/logger'

const math = new MathHelper()

/**
 * Per-exchange deadline for the open positions / open orders LISTS (spec 214).
 * One venue that stalls (its client sleeping on a rate limit, retrying
 * timeouts) used to hold the whole list past the dashboard's own request
 * timeout. Pass it only where a missing venue is an acceptable answer — the
 * import/close mutations read leverage and margin type from the position and
 * keep waiting.
 */
export const OPEN_LIST_DEADLINE_MS = 15_000

/**
 * Settle with `p`, or with `onLate()` if `p` has not settled within `ms`.
 * No deadline when `ms` is not a positive number.
 */
const settleWithin = <T>(
  p: Promise<T>,
  ms: number | undefined,
  onLate: () => T,
): Promise<T> => {
  if (!ms || ms <= 0) {
    return p
  }
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(onLate()), ms)
  })
  return Promise.race([p, late]).finally(() => clearTimeout(timer))
}

/**
 * What the open-orders / open-positions lists answer. On top of BaseReturn,
 * an OK answer may carry a `reason`: the list is partial, and `reason` names
 * the accounts that could not be read. The GraphQL shape is unchanged.
 */
export type OpenListReturn<T> =
  | BaseReturn<T>
  | { status: StatusEnum.ok; data: T; reason: string }

/**
 * One account's answer in an open-orders / open-positions list: its rows, or
 * why it could not be read. A failed read is never an empty list — the caller
 * would take it as "this account has nothing open". `partial` says what the
 * rows do not cover (spec 529).
 */
type VenueRead<T> = { rows: T[]; partial?: string } | { failed: string }

const venuePartial = (
  what: string,
  exchange: ExchangeInUser,
  answer: Parameters<typeof partialAnswer>[0],
): string | undefined => {
  const missing = partialAnswer(answer)
  if (!missing) return undefined
  logger.warn(`${what} | ${exchange.provider} ${exchange.uuid} ${missing}`)
  return `${exchange.provider} ${exchange.uuid}: ${missing}`
}

const venueFailed = (
  what: string,
  exchange: ExchangeInUser,
  cause: string,
): VenueRead<never> => {
  logger.warn(
    `${what} | ${exchange.provider} ${exchange.uuid} ${cause}, listed without it`,
  )
  return { failed: `${exchange.provider} ${exchange.uuid}: ${cause}` }
}

const venueNotOk = (what: string, exchange: ExchangeInUser, reason: unknown) =>
  venueFailed(what, exchange, `answered NOTOK: ${reason ?? 'no reason'}`)

const venueThrew = (what: string, exchange: ExchangeInUser, e: unknown) =>
  venueFailed(
    what,
    exchange,
    `threw: ${e instanceof Error ? e.message : String(e)}`,
  )

const lateVenue = (what: string, exchange: ExchangeInUser, ms: number) => () =>
  venueFailed(what, exchange, `did not answer within ${ms}ms`)

/**
 * Merge the per-account reads: the rows of every account that answered, and
 * a `reason` naming each account that did not, or only in part (null when all
 * answered completely).
 * `allFailed` is true only when there was at least one account and none
 * answered — that request has no list to give.
 */
const collectVenueReads = <T>(reads: VenueRead<T>[]) => {
  const rows: T[] = []
  const failed: string[] = []
  const partial: string[] = []
  for (const r of reads) {
    if ('failed' in r) {
      failed.push(r.failed)
    } else {
      rows.push(...r.rows)
      if (r.partial) partial.push(r.partial)
    }
  }
  const problems = [
    failed.length &&
      `Could not read ${failed.length} of ${reads.length} exchange accounts: ${failed.join('; ')}`,
    partial.length &&
      `Read ${partial.length} of ${reads.length} exchange accounts only in part: ${partial.join('; ')}`,
  ].filter(Boolean)
  return {
    rows,
    reason: problems.length ? problems.join('. ') : null,
    allFailed: failed.length > 0 && failed.length === reads.length,
  }
}

export const getAllOpenOrders = async (
  exchanges: ExchangeInUser[],
  ec = ExchangeChooser,
  deadlineMs?: number,
): Promise<OpenListReturn<GeneralOpenOrder[]>> => {
  const queries: Promise<VenueRead<any>>[] = []
  for (const exchange of exchanges) {
    const exchangeFactory = ec.chooseExchangeFactory(exchange.provider)
    const exchangeInstance = exchangeFactory(
      exchange.key,
      exchange.secret,
      exchange.passphrase,
      undefined,
      exchange.keysType,
      exchange.okxSource,
      exchange.bybitHost,
    )
    queries.push(
      settleWithin(
        exchangeInstance
          .getAllOpenOrders(undefined, true, true)
          .then((orders) => {
            if (orders.status === StatusEnum.ok) {
              return {
                partial: venuePartial('getAllOpenOrders', exchange, orders),
                rows: orders.data.map((order) => ({
                  exchange: exchange.provider,
                  exchangeUUID: exchange.uuid,
                  exchangeName: exchange.name,
                  created: new Date(order.updateTime),
                  symbol: order.symbol,
                  side: order.side,
                  type: order.type,
                  orderId: `${order.orderId}`,
                  status: order.status,
                  price: order.price,
                  quantity: order.origQty,
                  clientOrderId: order.clientOrderId,
                  executedQty: order.executedQty,
                })),
              }
            }
            return venueNotOk('getAllOpenOrders', exchange, orders.reason)
          })
          .catch((e) => venueThrew('getAllOpenOrders', exchange, e)),
        deadlineMs,
        lateVenue('getAllOpenOrders', exchange, deadlineMs ?? 0),
      ),
    )
  }
  const {
    rows: ordersFromExchanges,
    reason,
    allFailed,
  } = collectVenueReads(await Promise.all(queries))
  if (allFailed && reason) {
    return { status: StatusEnum.notok, reason, data: null }
  }
  if (ordersFromExchanges.length === 0) {
    return { status: StatusEnum.ok, reason, data: [] }
  }
  const clientOrderIds = ordersFromExchanges.map(
    ({ clientOrderId }) => clientOrderId,
  )
  const ordersFromDb = await getOrderBotData(clientOrderIds)
  if (ordersFromDb.status === StatusEnum.notok) {
    return ordersFromDb
  }
  const preparedOrders = ordersFromDb.data.result.reduce(
    (obj, item) =>
      Object.assign(obj, {
        [item.orderId]: {
          botId: item.botId,
          name: item.name,
          type: item.type,
          dealId: item.dealId,
          parentBotId: item.parentBotId,
        },
      }),
    {} as {
      [x: string | number]: {
        botId: string
        name: string
        type: string
        dealId: string
        parentBotId?: string | null
      }
    },
  )
  const pairsInfo = await pairDb.readData(
    {
      pair: { $in: ordersFromExchanges.map(({ symbol }) => symbol) },
    },
    undefined,
    undefined,
    true,
  )
  if (pairsInfo.status === StatusEnum.notok) {
    return pairsInfo
  }
  const preparedPairs: { [key: string]: { quote: string; base: string } } =
    pairsInfo.data.result.reduce(
      (obj, item) =>
        Object.assign(obj, {
          [item.pair]: {
            quote: item.quoteAsset.name,
            base: item.baseAsset.name,
          },
        }),
      {},
    )
  return {
    status: StatusEnum.ok,
    reason,
    data: ordersFromExchanges.map((order) => {
      if (order.exchange === ExchangeEnum.okxLinear) {
        const pair = pairsInfo.data.result.find(
          (p) =>
            p.pair === order.symbol && p.exchange === ExchangeEnum.okxLinear,
        )
        if (pair) {
          const denominator =
            pair.baseAsset.step > 1
              ? 1 / pair.baseAsset.step
              : +`1${'0'.repeat(
                  math.getPricePrecision(`${pair.baseAsset.step ?? 1}`),
                )}`
          order.quantity = order.quantity / denominator
          order.executedQty = order.executedQty / denominator
        }
      }
      return {
        exchange: order.exchange,
        exchangeUUID: order.exchangeUUID,
        exchangeName: order.exchangeName,
        created: order.created,
        symbol: order.symbol,
        side: order.side,
        type: order.type,
        botName: preparedOrders[order.orderId]?.name,
        botId:
          preparedOrders[order.orderId]?.parentBotId ||
          preparedOrders[order.orderId]?.botId,
        botType: getBotType(
          preparedOrders[order.orderId]?.type,
          preparedOrders[order.orderId]?.parentBotId,
        ),
        status: order.status,
        dealId: preparedOrders[order.orderId]?.dealId,
        price: order.price,
        quantity: order.quantity,
        baseAssetName: preparedPairs[order.symbol]?.base,
        quoteAssetName: preparedPairs[order.symbol]?.quote,
        orderId: order.orderId,
        executedQty: order.executedQty,
        clientOrderId: order.clientOrderId,
      }
    }),
  }
}

/**
 * Spec 296. OKX USDT-margined swaps (`okxLinear`) size positions and orders in
 * CONTRACTS of `ctVal` coins, which the connector maps to
 * `baseAsset.multiplier`. Returns that value when it is not 1 — the pairs
 * whose contract count and coin size differ — else null.
 */
export const okxContractValue = (pair?: {
  baseAsset?: { multiplier?: number }
}): number | null => {
  const m = pair?.baseAsset?.multiplier
  return m !== undefined &&
    m !== null &&
    Number.isFinite(+m) &&
    +m > 0 &&
    +m !== 1
    ? +m
    : null
}

/**
 * Specs 296/297: the order quantity, in contracts, that closes an `okxLinear`
 * position whose size `getAllOpenPositions` reported as `coins`. This is the
 * bot engine's own `getOKXDenominator` rule (`ctVal > 1 ? 1/ctVal :
 * 10^decimals(ctVal)`), rounded like the engine's order path. A contract
 * value of 1 gives a denominator of 1 whatever the lot size (`step`), so
 * the coin size is the contract count.
 */
export const okxLinearCloseContracts = (
  coins: number,
  pair?: { baseAsset: { step: number; multiplier?: number } } | null,
): number => {
  if (!pair) return coins
  const ctVal = okxContractValue(pair) ?? 1
  const denominator =
    ctVal > 1
      ? 1 / ctVal
      : +`1${'0'.repeat(math.getPricePrecision(`${ctVal}`))}`
  return math.round(coins * denominator, 8)
}

export const getAllOpenPositions = async (
  exchanges: ExchangeInUser[],
  userId: string,
  ec = ExchangeChooser,
  deadlineMs?: number,
): Promise<OpenListReturn<GeneralFuture[]>> => {
  const queries: Promise<VenueRead<any>>[] = []
  for (const exchange of exchanges.filter((e) => isFutures(e.provider))) {
    const exchangeFactory = ec.chooseExchangeFactory(exchange.provider)
    const exchangeInstance = exchangeFactory(
      exchange.key,
      exchange.secret,
      exchange.passphrase,
      undefined,
      exchange.keysType,
      exchange.okxSource,
      exchange.bybitHost,
    )
    queries.push(
      settleWithin(
        exchangeInstance
          .futures_getPositions(undefined, true)
          .then(async (positions) => {
            if (positions.status === StatusEnum.ok) {
              let pairs: ClearPairsSchema[] = []
              if (exchange.provider === ExchangeEnum.okxLinear) {
                pairs =
                  (
                    await pairDb.readData(
                      {
                        exchange: ExchangeEnum.okxLinear,
                        pair: { $in: positions.data.map((p) => p.symbol) },
                      },
                      {},
                      {},
                      true,
                    )
                  ).data?.result ?? []
              }
              const rows = positions.data
                .filter((p) => +p.positionAmt !== 0)
                .map((position) => ({
                  exchange: exchange.provider,
                  exchangeUUID: exchange.uuid,
                  exchangeName: exchange.name,
                  created: new Date(position.updateTime),
                  symbol: position.symbol,
                  side: position.positionSide,
                  positionId: getFuturePositionId({
                    ...position,
                    exchange: exchange.uuid,
                    marginType: getPositionMarginType(position.isolated),
                    positionSide:
                      position.positionSide === 'BOTH'
                        ? +position.positionAmt > 0
                          ? 'LONG'
                          : 'SHORT'
                        : position.positionSide,
                    paper: isPaper(exchange.provider),
                  }),
                  leverage: position.leverage,
                  price: position.entryPrice,
                  quantity: `${Math.abs(+position.positionAmt)}`,
                  marginType: getPositionMarginType(position.isolated),
                }))
                .map((position) => {
                  if (exchange.provider === ExchangeEnum.okxLinear) {
                    const multiplier =
                      pairs.find((p) => p.pair === position.symbol)?.baseAsset
                        ?.multiplier ?? 1
                    position.quantity = `${+position.quantity * multiplier}`
                  }
                  return position
                })
              return {
                rows,
                partial: venuePartial(
                  'getAllOpenPositions',
                  exchange,
                  positions,
                ),
              }
            }
            return venueNotOk('getAllOpenPositions', exchange, positions.reason)
          })
          .catch((e) => venueThrew('getAllOpenPositions', exchange, e)),
        deadlineMs,
        lateVenue('getAllOpenPositions', exchange, deadlineMs ?? 0),
      ),
    )
  }
  const {
    rows: positionsFromExchanges,
    reason,
    allFailed,
  } = collectVenueReads(await Promise.all(queries))
  if (allFailed && reason) {
    return { status: StatusEnum.notok, reason, data: null }
  }
  const positionsBotInfo = await getImportedPositions(
    positionsFromExchanges.map(({ positionId }) => positionId),
    userId,
    exchanges,
  )
  if (positionsBotInfo.status === StatusEnum.notok) {
    return {
      status: StatusEnum.notok,
      reason: positionsBotInfo.reason,
      data: null,
    }
  }
  const positionsBotData = positionsBotInfo.data
  const pairsInfo = await pairDb.readData(
    {
      pair: { $in: positionsFromExchanges.map(({ symbol }) => symbol) },
    },
    undefined,
    undefined,
    true,
  )
  if (pairsInfo.status === StatusEnum.notok) {
    return pairsInfo
  }
  const preparedPairs: { [key: string]: { quote: string; base: string } } =
    pairsInfo.data.result.reduce(
      (obj, item) =>
        Object.assign(obj, {
          [item.pair]: {
            quote: item.quoteAsset.name,
            base: item.baseAsset.name,
          },
        }),
      {},
    )

  return {
    status: StatusEnum.ok,
    reason,
    data: positionsFromExchanges.map((position) => {
      // Specs 296/297: an `okxLinear` position is already in coins here — the
      // venue read above multiplied the contract count by the contract value.
      // The lot size (`baseAsset.step`) is not a unit and must not divide it.
      return {
        exchange: position.exchange,
        exchangeUUID: position.exchangeUUID,
        exchangeName: position.exchangeName,
        created: position.created,
        symbol: position.symbol,
        side: position.side,
        // Legacy scalar fields: the legacy dashboard reads these and knows
        // nothing about `linkedBots`, so they must keep reporting exactly what
        // they reported before. That was the LAST claim written — the map used
        // to be single-valued and every later writer overwrote its predecessor
        // (DCA deals, then combo deals, then grid bots). Taking the last entry
        // reproduces that bit-for-bit, quirk included, rather than quietly
        // changing which bot V1 shows on a shared position. Anything that needs
        // the truth must read `linkedBots`.
        botName: legacyClaim(positionsBotData[position.positionId])?.name,
        botId:
          legacyClaim(positionsBotData[position.positionId])?.parentBotId ||
          legacyClaim(positionsBotData[position.positionId])?.botId,
        linkedBots: (positionsBotData[position.positionId] ?? []).map((b) => ({
          botId: b.parentBotId || b.botId,
          botName: b.name,
          botType: getBotType(b.type, b.parentBotId),
          dealId: b.dealId ?? null,
          size: b.size ?? 0,
          startCondition: b.startCondition ?? null,
          botStatus: b.botStatus ?? null,
        })),
        botType: getBotType(
          legacyClaim(positionsBotData[position.positionId])?.type,
          legacyClaim(positionsBotData[position.positionId])?.parentBotId,
        ),
        price: position.price,
        quantity: position.quantity,
        baseAssetName: preparedPairs[position.symbol]?.base,
        quoteAssetName: preparedPairs[position.symbol]?.quote,
        positionId: position.positionId,
        leverage: position.leverage,
        marginType: position.marginType,
      }
    }),
  }
}

const getPositionMarginType = (isolated: boolean) => {
  return isolated ? BotMarginTypeEnum.isolated : BotMarginTypeEnum.cross
}

export const cancelOrderOnExchange = async (
  exchange: ExchangeInUser,
  orderId: string,
  symbol: string,
  ec = ExchangeChooser,
) => {
  const exchangeFactory = ec.chooseExchangeFactory(exchange.provider)
  const exchangeInstance = exchangeFactory(
    exchange.key,
    exchange.secret,
    exchange.passphrase,
    undefined,
    exchange.keysType,
    exchange.okxSource,
    exchange.bybitHost,
    exchange.subaccount,
  )
  const result = await exchangeInstance.cancelOrderByOrderIdAndSymbol({
    orderId,
    symbol,
  })
  return result
}

/** Statuses of a row the venue answer may still move. Spec 326 §4.2. */
const openOrderStatuses: ('NEW' | 'PARTIALLY_FILLED')[] = [
  'NEW',
  'PARTIALLY_FILLED',
]

/**
 * Write a venue's answer to a cancel we sent on the user's behalf to our own
 * order row. Only a `CANCELED` answer moves the row, and only an open row
 * moves: the filter is the compare-and-swap, so a later write of the same
 * cancel (the bot engine learning it, a second click) matches nothing.
 * Never throws; the venue cancel has already happened. Spec 326 §4.1–§4.4.
 */
export const recordVenueCancel = async (
  key: {
    userId: string
    exchangeUUID: string
    symbol: string
    orderId: string
  },
  venue: Partial<CommonOrder> | null | undefined,
) => {
  if (`${venue?.status ?? ''}`.toUpperCase() !== 'CANCELED') {
    return
  }
  const set: { status: 'CANCELED'; updateTime: number; executedQty?: string } =
    {
      status: 'CANCELED',
      updateTime:
        Number(venue?.updateTime) > 0 ? Number(venue?.updateTime) : Date.now(),
    }
  // A stub `0` from a venue answer must not erase a partial fill (§4.3).
  if (Number(venue?.executedQty) > 0) {
    set.executedQty = `${venue?.executedQty}`
  }
  try {
    const res = await orderDb.updateData(
      {
        userId: key.userId,
        exchangeUUID: key.exchangeUUID,
        symbol: key.symbol,
        orderId: `${key.orderId}`,
        status: { $in: openOrderStatuses },
      },
      { $set: set },
    )
    if (res.status === StatusEnum.notok) {
      logger.warn(
        `recordVenueCancel ${key.orderId}@${key.symbol} | ${res.reason}`,
      )
    }
  } catch (e) {
    logger.warn(
      `recordVenueCancel ${key.orderId}@${key.symbol} | ${(e as Error)?.message ?? e}`,
    )
  }
}

/**
 * The Open Orders cancel: the same single venue call as
 * {@link cancelOrderOnExchange}, then the answer is booked on our row.
 * Spec 326.
 */
export const closeOrderAndRecordCancel = async (
  exchange: ExchangeInUser,
  userId: string,
  orderId: string,
  symbol: string,
  ec = ExchangeChooser,
) => {
  const result = await cancelOrderOnExchange(exchange, orderId, symbol, ec)
  if (result.status === StatusEnum.ok) {
    await recordVenueCancel(
      { userId, exchangeUUID: exchange.uuid, symbol, orderId },
      result.data,
    )
  }
  return result
}

export const placeOrderOnExchange = async (
  exchange: ExchangeInUser,
  order: {
    symbol: string
    side: OrderTypes
    quantity: number
    price: number
    newClientOrderId?: string
    type?: 'LIMIT' | 'MARKET'
    reduceOnly?: boolean
    positionSide?: PositionSide
    leverage?: number
  },
  ec = ExchangeChooser,
) => {
  const exchangeFactory = ec.chooseExchangeFactory(exchange.provider)
  const exchangeInstance = exchangeFactory(
    exchange.key,
    exchange.secret,
    exchange.passphrase,
    undefined,
    exchange.keysType,
    exchange.okxSource,
    exchange.bybitHost,
    exchange.subaccount,
    // A close from the Positions page on a free builder-fee connection pays
    // the builder fee like the bot's own orders do.
    carriesBuilderCode(exchange),
  )
  const result = await exchangeInstance.openOrder(order)
  return result
}

const getOrderBotData = (clientOrderIds: string[]) => {
  return orderDb.aggregate<{
    botId: string
    orderId: string | number
    name: string
    type: string
    dealId: string
    typeOrder: TypeOrderEnum
    parentBotId?: string | null
  }>([
    {
      $match: {
        clientOrderId: {
          //@ts-ignore
          $in: clientOrderIds,
        },
      },
    },
    {
      $group: {
        _id: '$botId',
        orders: { $push: '$$ROOT' },
      },
    },
    {
      $lookup: {
        from: 'dcabots',
        as: 'dcab',
        let: { bId: { $toObjectId: '$_id' } },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ['$$bId', '$_id'] },
                  {
                    $not: { $eq: ['$isDeleted', true] },
                  },
                ],
              },
            },
          },
          {
            $project: {
              _id: 1,
              'settings.name': 1,
              'settings.type': 1,
              parentBotId: 1,
            },
          },
        ],
      },
    },
    {
      $lookup: {
        from: 'bots',
        as: 'gridb',
        let: { bId: { $toObjectId: '$_id' } },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ['$$bId', '$_id'] },
                  {
                    $not: { $eq: ['$isDeleted', true] },
                  },
                ],
              },
            },
          },
          {
            $project: {
              _id: 1,
              'settings.name': 1,
            },
          },
        ],
      },
    },
    {
      $lookup: {
        from: 'combobots',
        as: 'combob',
        let: { bId: { $toObjectId: '$_id' } },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ['$$bId', '$_id'] },
                  {
                    $not: { $eq: ['$isDeleted', true] },
                  },
                ],
              },
            },
          },
          {
            $project: {
              _id: 1,
              'settings.name': 1,
              parentBotId: 1,
            },
          },
        ],
      },
    },
    {
      $unwind: {
        path: '$dcab',
        preserveNullAndEmptyArrays: true,
      },
    },
    {
      $unwind: {
        path: '$gridb',
        preserveNullAndEmptyArrays: true,
      },
    },
    {
      $unwind: {
        path: '$combob',
        preserveNullAndEmptyArrays: true,
      },
    },
    {
      $unwind: {
        path: '$orders',
        preserveNullAndEmptyArrays: false,
      },
    },
    {
      $project: {
        botId: {
          $cond: {
            if: '$dcab._id',
            then: '$_id',
            else: {
              $cond: {
                if: '$gridb._id',
                then: '$_id',
                else: {
                  $cond: {
                    if: '$combob._id',
                    then: '$_id',
                    else: '',
                  },
                },
              },
            },
          },
        },
        orderId: '$orders.orderId',
        name: {
          $cond: {
            if: '$dcab.settings.name',
            then: '$dcab.settings.name',
            else: {
              $cond: {
                if: '$gridb.settings.name',
                then: '$gridb.settings.name',
                else: '$combob.settings.name',
              },
            },
          },
        },
        type: {
          $cond: {
            if: '$dcab.settings.type',
            then: '$dcab.settings.type',
            else: {
              $cond: {
                if: '$combob.settings.name',
                then: 'combo',
                else: '',
              },
            },
          },
        },
        dealId: '$orders.dealId',
        _id: 0,
        parentBotId: {
          $cond: {
            if: '$dcab._id',
            then: '$dcab.parentBotId',
            else: {
              $cond: {
                if: '$gridb._id',
                then: '$gridb.parentBotId',
                else: {
                  $cond: {
                    if: '$combob._id',
                    then: '$combob.parentBotId',
                    else: '',
                  },
                },
              },
            },
          },
        },
      },
    },
  ])
}

const getImportedPositions = async (
  postionIds: string[],
  userId: string,
  exchanges?: ExchangeInUser[],
) => {
  const dealSearch: { [x: string]: unknown } = {
    userId,
    'settings.futures': true,
    isDeleted: { $ne: true },
    status: 'open',
  }
  if (exchanges) {
    const filter = exchanges.filter((e) => isFutures(e.provider))
    dealSearch['exchangeUUID'] = { $in: filter.map((e) => e.uuid) }
  }
  const usersDcaDeals = await dcaDealsDb.readData(
    dealSearch,
    undefined,
    undefined,
    true,
  )
  if (usersDcaDeals.status === StatusEnum.notok) {
    return usersDcaDeals
  }
  const usersComboDeals = await comboDealsDb.readData(
    dealSearch,
    undefined,
    undefined,
    true,
  )
  if (usersComboDeals.status === StatusEnum.notok) {
    return usersComboDeals
  }
  const usersGridBots = await botDb.readData(
    {
      userId,
      'position.qty': { $gt: 0 },
      'settings.futures': true,
      isDeleted: { $ne: true },
    },
    undefined,
    undefined,
    true,
  )
  if (usersGridBots.status === StatusEnum.notok) {
    return usersGridBots
  }
  // One venue position can be shared by several deals: `getFuturePositionId`
  // is a VENUE identity (symbol + leverage + side + marginType + exchange), it
  // carries no bot or deal. This used to be a single-value map assigned with
  // `positionsBotsInfo[positionId] = ...`, so every claim after the first
  // silently overwrote its predecessor and only one owner was ever reported —
  // grid bots last, so a grid bot masked a DCA bot on the same position.
  // Accumulate them instead, each with the size that deal actually holds, so
  // callers can show who owns what and how much of the position nobody owns.
  const positionsBotsInfo: {
    [key: string]: {
      botId: string
      name: string
      type: string
      parentBotId?: string | null
      dealId?: string
      /** Base quantity this deal holds right now (`deal.size` while open). */
      size?: number
      /** Bot start condition — an ASAP bot re-opens as soon as a deal closes. */
      startCondition?: string
      /** Bot status, so callers can tell a running claim from a dormant one. */
      botStatus?: string
    }[]
  } = {}
  const addClaim = (
    positionId: string,
    claim: (typeof positionsBotsInfo)[string][number],
  ) => {
    const list = positionsBotsInfo[positionId]
    if (list) {
      list.push(claim)
    } else {
      positionsBotsInfo[positionId] = [claim]
    }
  }
  const bots: ExcludeDoc<DCABotSchema<DCABotSettings>>[] = []
  for (const dcadeal of usersDcaDeals.data.result) {
    if (
      dcadeal.settings.futures &&
      dcadeal.settings.marginType &&
      dcadeal.settings.leverage
    ) {
      const botPositionId = getFuturePositionId({
        symbol: dcadeal.symbol.symbol,
        marginType:
          dcadeal.settings.marginType === BotMarginTypeEnum.inherit
            ? BotMarginTypeEnum.isolated
            : isPaper(dcadeal.exchange as ExchangeEnum)
              ? BotMarginTypeEnum.isolated
              : dcadeal.settings.marginType,
        leverage:
          dcadeal.settings.marginType === BotMarginTypeEnum.inherit
            ? '1'
            : `${dcadeal.settings.leverage}`,
        positionSide: dcadeal.strategy,
        exchange: dcadeal.exchangeUUID,
        paper: !!dcadeal.paperContext,
      })
      const find = bots.find((b) => b._id.toString() === dcadeal.botId)
      const bot =
        find || (await dcaBotDb.readData({ _id: dcadeal.botId }))?.data?.result
      if (!find && bot) {
        bots.push(bot)
      }
      const positionId = postionIds.find(
        (id) =>
          botPositionId.includes(id) || bot?.settings.importFrom?.includes(id),
      )
      if (positionId && bot) {
        addClaim(positionId, {
          botId: bot._id.toString(),
          name: bot.settings.name,
          type: bot.settings.type || '',
          parentBotId: bot.parentBotId,
          dealId: dcadeal._id.toString(),
          size: Math.abs(dcadeal.size ?? 0),
          startCondition: bot.settings.startCondition,
          botStatus: bot.status,
        })
      }
    }
  }
  const combobots: ExcludeDoc<DCABotSchema<DCABotSettings>>[] = []
  for (const combodeal of usersComboDeals.data.result) {
    if (
      combodeal.settings.futures &&
      combodeal.settings.marginType &&
      combodeal.settings.leverage
    ) {
      const botPositionId = getFuturePositionId({
        symbol: combodeal.symbol.symbol,
        marginType:
          combodeal.settings.marginType === BotMarginTypeEnum.inherit
            ? BotMarginTypeEnum.isolated
            : isPaper(combodeal.exchange as ExchangeEnum)
              ? BotMarginTypeEnum.isolated
              : combodeal.settings.marginType,
        leverage:
          combodeal.settings.marginType === BotMarginTypeEnum.inherit
            ? '1'
            : `${combodeal.settings.leverage}`,
        positionSide: combodeal.strategy,
        exchange: combodeal.exchangeUUID,
        paper: !!combodeal.paperContext,
      })
      const find = combobots.find((b) => b._id.toString() === combodeal.botId)
      const bot =
        find ||
        (await comboBotDb.readData({ _id: combodeal.botId }))?.data?.result
      if (!find && bot) {
        combobots.push(bot)
      }
      const positionId = postionIds.find(
        (id) =>
          botPositionId.includes(id) || bot?.settings.importFrom?.includes(id),
      )
      if (positionId && bot) {
        addClaim(positionId, {
          botId: bot._id.toString(),
          name: bot.settings.name,
          type: 'combo',
          parentBotId: bot.parentBotId,
          dealId: combodeal._id.toString(),
          size: Math.abs(combodeal.size ?? 0),
          startCondition: bot.settings.startCondition,
          botStatus: bot.status,
        })
      }
    }
  }
  for (const gridbot of usersGridBots.data.result) {
    if (
      gridbot.settings.futures &&
      gridbot.settings.marginType &&
      gridbot.settings.leverage &&
      gridbot.position.qty > 0
    ) {
      const botPositionId = getFuturePositionId({
        symbol: gridbot.settings.pair,
        marginType:
          gridbot.settings.marginType === BotMarginTypeEnum.inherit
            ? BotMarginTypeEnum.isolated
            : isPaper(gridbot.exchange)
              ? BotMarginTypeEnum.isolated
              : gridbot.settings.marginType,
        leverage:
          gridbot.settings.marginType === BotMarginTypeEnum.inherit
            ? '1'
            : `${gridbot.settings.leverage}`,
        positionSide: gridbot.position.side,
        exchange: gridbot.exchangeUUID,
        paper: !!gridbot.paperContext,
      })
      const positionId = postionIds.find((id) => botPositionId.includes(id))
      if (positionId) {
        addClaim(positionId, {
          botId: gridbot._id.toString(),
          name: gridbot.settings.name,
          type: '',
          size: Math.abs(gridbot.position.qty ?? 0),
          // Grid bots have no ASAP start condition — they hold a continuous
          // position rather than re-opening a deal after each close, so there
          // is nothing to warn about on that axis.
          botStatus: gridbot.status,
        })
      }
    }
  }
  return {
    status: StatusEnum.ok,
    reason: null,
    data: positionsBotsInfo,
  }
}

/**
 * The claim the pre-`linkedBots` single-value map would have ended up holding:
 * the last one written. Only for the legacy scalar `botId`/`botName`/`botType`
 * fields — never for new code.
 */
const legacyClaim = <T>(claims?: T[]): T | undefined =>
  claims?.[claims.length - 1]

const getBotType = (
  type?: string,
  parentBotId?: string | null,
): 'terminal' | 'dca' | 'grid' | 'combo' | 'hedgeDca' | 'hedgeCombo' => {
  if (type === 'terminal') {
    return type
  }
  if (type === 'regular') {
    if (parentBotId) {
      return 'hedgeDca'
    }
    return 'dca'
  }
  if (type === 'combo') {
    if (parentBotId) {
      return 'hedgeCombo'
    }
    return 'combo'
  }
  return 'grid'
}
