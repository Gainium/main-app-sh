import { ExchangeEnum } from '../../types'
import { builderFeeVenueOf } from './builderFeeVenues'

/**
 * Aster reports a trade's commission WITHOUT the builder fee: its order and
 * trade reads and its user stream all carry the venue's own fee, while the
 * account is charged both (its trade history shows the sum). A free
 * connection's orders would otherwise book a cost below what was paid, and a
 * maker futures fill (venue fee 0) as free.
 */

/** The builder fee rate a connection's Aster orders carry; 0 when none. */
export const asterBuilderFeeRate = (
  exchange: ExchangeEnum | string | undefined | null,
  chargesBuilderFee: boolean,
): number => {
  if (
    !chargesBuilderFee ||
    (exchange !== ExchangeEnum.aster && exchange !== ExchangeEnum.asterUsdm)
  ) {
    return 0
  }
  const leg = builderFeeVenueOf(exchange)?.legs[exchange as ExchangeEnum]
  return leg ? leg.feeTenthBp / 100_000 : 0
}

/**
 * The asset Aster takes a trade's fees in when the report does not say:
 * futures in the quote (margin) asset; spot in what the trade receives, the
 * base on a buy and the quote on a sell.
 */
export const asterFeeAssetOf = (
  exchange: ExchangeEnum | string | undefined | null,
  side: string | undefined | null,
  baseAsset: string | undefined,
  quoteAsset: string | undefined,
): string | undefined => {
  if (exchange === ExchangeEnum.asterUsdm) {
    return quoteAsset
  }
  if (exchange === ExchangeEnum.aster) {
    return `${side ?? ''}`.toUpperCase() === 'BUY' ? baseAsset : quoteAsset
  }
  return undefined
}

type FeeBearing = {
  side?: string
  executedQty?: string | number
  cummulativeQuoteQty?: string | number
  price?: string | number
  feePaid?: string
  feeAsset?: string
  feeBreakdown?: unknown[]
}

/**
 * One order answer with the builder fee added to its venue-reported total.
 * The builder fee is taken in the same asset as the venue fee: on perps the
 * margin (quote) coin; on spot the received coin, base on a buy and quote on a
 * sell. A fee in any other asset (fee burn in ASTER), a split fee, or an
 * answer without a fee is returned unchanged: the order keeps its estimate.
 */
export function withAsterBuilderFee<T extends FeeBearing>(
  order: T,
  exchange: ExchangeEnum | string,
  rate: number,
): T {
  if (!(rate > 0) || !order || order.feeBreakdown?.length) {
    return order
  }
  if (order.feePaid === undefined || `${order.feePaid}`.trim() === '') {
    return order
  }
  const venueFee = Number(order.feePaid)
  const qty = Number(order.executedQty)
  if (!Number.isFinite(venueFee) || !(qty > 0)) {
    return order
  }
  const asset = `${order.feeAsset ?? ''}`.trim().toUpperCase()
  if (!asset || asset === 'ASTER') {
    return order
  }
  const quoteQty =
    Number(order.cummulativeQuoteQty) > 0
      ? Number(order.cummulativeQuoteQty)
      : qty * Number(order.price)
  const inBase =
    exchange === ExchangeEnum.aster && `${order.side}`.toUpperCase() === 'BUY'
  const builder = inBase ? rate * qty : rate * quoteQty
  if (!Number.isFinite(builder) || builder <= 0) {
    return order
  }
  return { ...order, feePaid: `${venueFee + builder}` }
}

/**
 * The same, over a connector payload of any order shape: one order, a list,
 * or `BaseReturn` wrappers of either (batch answers nest them).
 */
export function withAsterBuilderFees<P>(
  payload: P,
  exchange: ExchangeEnum | string,
  rate: number,
  depth = 0,
): P {
  if (!(rate > 0) || payload == null || depth > 3) {
    return payload
  }
  if (Array.isArray(payload)) {
    return payload.map((p) =>
      withAsterBuilderFees(p, exchange, rate, depth + 1),
    ) as unknown as P
  }
  if (typeof payload !== 'object') {
    return payload
  }
  const obj = payload as Record<string, unknown>
  if ('executedQty' in obj && 'feePaid' in obj) {
    return withAsterBuilderFee(obj as FeeBearing, exchange, rate) as P
  }
  if ('data' in obj && obj.data && typeof obj.data === 'object') {
    return {
      ...obj,
      data: withAsterBuilderFees(obj.data, exchange, rate, depth + 1),
    } as P
  }
  return payload
}

/** Connector endpoints whose answers are orders that may carry a fee. */
const ASTER_ORDER_ENDPOINTS = new Set([
  'order',
  'orders/batch',
  'orders/byid',
  'orders/cancelBatch',
  'orders/openBatch',
])

/**
 * A connector answer with the builder fee added to the orders it carries, for
 * the order endpoints of an Aster connection that pays one. Every exchange
 * client calls this on its answers (core's and any class that replaces
 * `apiCall`), so the rule lives here once.
 */
export function withAsterBuilderFeesOn<P>(
  endpoint: string,
  payload: P,
  exchange: ExchangeEnum | string | undefined | null,
  chargesBuilderFee: boolean,
): P {
  if (!exchange || !ASTER_ORDER_ENDPOINTS.has(endpoint)) {
    return payload
  }
  return withAsterBuilderFees(
    payload,
    exchange,
    asterBuilderFeeRate(exchange, chargesBuilderFee),
  )
}
