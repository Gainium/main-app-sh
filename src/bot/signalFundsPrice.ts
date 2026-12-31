import type { OrderExecution } from '../../types'
import { fundsExecutionError } from './dca/orderExecution'

/**
 * Optional `price` on an `addFunds` / `reduceFunds` webhook.
 *
 * With it, the order is placed as a resting LIMIT at that price — the same
 * order the terminal's "Limit" option on add / reduce funds places. Without
 * it, the order is a MARKET order, exactly as before.
 *
 * One price cannot be right for several pairs, so on a bot that trades more
 * than one pair the signal must also name the `symbol` the price is for.
 * Otherwise every open deal of the bot would get an order at a price quoted
 * for one of them.
 */
type ParseResult =
  | { price?: string; needsSymbol: boolean; error?: undefined }
  | { price?: undefined; needsSymbol: false; error: string }

/**
 * Read and validate `price`. A field that is present but not a positive number
 * is an error rather than a fallback to market: a template variable that
 * rendered empty or as `NaN` is the usual cause, and a market fill is exactly
 * the slippage the sender asked to avoid.
 */
export function parseSignalFundsPrice(
  data: Record<string, unknown> | undefined,
): ParseResult {
  const raw = data?.price
  if (raw === undefined || raw === null) {
    return { needsSymbol: false }
  }
  const value =
    typeof raw === 'number' || typeof raw === 'string'
      ? Number(`${raw}`.trim())
      : NaN
  if (`${raw}`.trim() === '' || !Number.isFinite(value) || value <= 0) {
    return {
      needsSymbol: false,
      error: `Invalid "price": ${JSON.stringify(raw)}. Expected a positive number, or leave "price" out for a market order.`,
    }
  }
  const symbol = data?.symbol
  return {
    price: `${value}`,
    needsSymbol: typeof symbol !== 'string' || symbol.trim() === '',
  }
}

export const signalFundsPriceNeedsSymbolReason =
  'A "price" on a bot with more than one pair needs a "symbol" to say which pair it is for.'

/**
 * Body fields that say "place this as a limit / chase / split order" in some
 * other API's words (or the create-deal API's), which add / reduce funds does
 * not read. Ignoring them fills at MARKET — the exact opposite of what the
 * caller meant — so the public add / reduce funds endpoints refuse them
 * instead. Compared after lower-casing and dropping `_` / `-`, so
 * `limit_price` and `order-type` are caught too.
 *
 * Only order-intent fields are refused: any other extra key keeps being
 * ignored as before, so integrations that send harmless extras do not break.
 */
const UNSUPPORTED_FUNDS_ORDER_FIELDS = new Set([
  'ordertype',
  'startordertype',
  'uselimitprice',
  'uselimit',
  'limit',
  'limitprice',
  'baseorderprice',
  'triggerprice',
  'stopprice',
  'chasing',
  'chasinglimit',
  'usechasing',
  'split',
  'splitcount',
  'splitorders',
  'pricefrom',
  'priceto',
])

const normaliseKey = (key: string) => key.toLowerCase().replace(/[_-]/g, '')

/**
 * The refusal reason for the first order-intent field in an add / reduce
 * funds body, or `null` when there is none.
 */
export function unsupportedFundsOrderField(
  body: Record<string, unknown> | undefined,
): string | null {
  if (!body || typeof body !== 'object') return null
  for (const key of Object.keys(body)) {
    // Spec 456: read by `parseFundsOrderType`, spelled exactly like this.
    // Any other spelling (`order_type`, `split_count`) is still refused.
    if (SUPPORTED_FUNDS_ORDER_KEYS.has(key)) continue
    if (UNSUPPORTED_FUNDS_ORDER_FIELDS.has(normaliseKey(key))) {
      return `"${key}" is not supported on add / reduce funds, so nothing was placed. Send "price" for a limit order, or leave it out for a market order.`
    }
  }
  return null
}

/**
 * Spec 456 — `orderType` on the public add / reduce funds endpoints: the
 * same choices as the dashboard's add / reduce funds dialog.
 */
export const FUNDS_ORDER_TYPES = [
  'market',
  'limit',
  'chasingLimit',
  'split',
] as const
export type FundsOrderType = (typeof FUNDS_ORDER_TYPES)[number]

/** Chasing limit fields, also the per-slice chase of a split. */
const CHASE_PARAMS = ['repriceSec', 'maxChasePerc', 'timeoutSec'] as const
/** Split-only fields. `splitCount` is the execution's `slices`. */
const SPLIT_PARAMS = [
  'splitCount',
  'pace',
  'sliceIntervalSec',
  'sliceMode',
] as const

const SUPPORTED_FUNDS_ORDER_KEYS = new Set<string>([
  'orderType',
  ...CHASE_PARAMS,
  ...SPLIT_PARAMS,
])

type FundsOrderTypeResult =
  | { execution?: OrderExecution; error?: undefined }
  | { execution?: undefined; error: string }

const present = (v: unknown) => v !== undefined && v !== null

/**
 * Read `orderType` and its parameters from an add / reduce funds body into the
 * `execution` the dashboard's dialog sends, checked by the same
 * `fundsExecutionError` the GraphQL mutation uses.
 *
 * No `orderType` (or `market` / `limit`): no execution — the call places a
 * market order, or a limit at `price`, exactly as before. `limit` needs
 * `price`; `market`, `chasingLimit` and `split` refuse one (a chase follows
 * the book, a market order has no price). A parameter for a type that was not
 * asked for is refused rather than ignored. Reduce funds is placed at market
 * or as a limit, as in the dashboard, so `chasingLimit` / `split` are refused
 * there. Combo deals are refused by the caller, which knows the deal.
 */
export function parseFundsOrderType(
  body: Record<string, unknown> | undefined,
  kind: 'add' | 'reduce',
): FundsOrderTypeResult {
  const b = body ?? {}
  const raw = b.orderType
  const hasPrice = present(b.price)
  const chaseKeys = CHASE_PARAMS.filter((k) => present(b[k]))
  const splitKeys = SPLIT_PARAMS.filter((k) => present(b[k]))
  if (!present(raw)) {
    // Unchanged from before spec 456: `splitCount` was already refused; the
    // other parameters were ignored and still are, so a call that sends no
    // order type places exactly the order it placed before.
    if (splitKeys.includes('splitCount')) {
      return {
        error: '"splitCount" needs "orderType": "split", so nothing was placed.',
      }
    }
    return {}
  }
  const type = FUNDS_ORDER_TYPES.find(
    (t) => typeof raw === 'string' && t.toLowerCase() === raw.trim().toLowerCase(),
  )
  if (!type) {
    return {
      error: `Invalid "orderType": ${JSON.stringify(raw)}. Expected one of ${FUNDS_ORDER_TYPES.join(', ')}.`,
    }
  }
  const extra =
    type === 'split'
      ? []
      : type === 'chasingLimit'
        ? splitKeys
        : [...chaseKeys, ...splitKeys]
  if (extra.length) {
    return {
      error: `"${extra[0]}" is not used by "orderType": "${type}", so nothing was placed.`,
    }
  }
  if (type === 'limit') {
    return hasPrice
      ? {}
      : { error: '"orderType": "limit" needs a "price".' }
  }
  if (hasPrice) {
    return {
      error: `"price" is only used by "orderType": "limit"; a ${type === 'market' ? 'market order fills at the current price' : `${type} order follows the order book`}. Nothing was placed.`,
    }
  }
  if (type === 'market') {
    return {}
  }
  if (kind === 'reduce') {
    return {
      error:
        'Reduce funds is placed at market or as a limit order; "chasingLimit" and "split" are for add funds.',
    }
  }
  const execution: Record<string, unknown> = {
    mode: type === 'split' ? 'split' : 'chase',
  }
  for (const k of [...chaseKeys, ...splitKeys]) {
    const v = b[k]
    const key = k === 'splitCount' ? 'slices' : k
    if (k === 'pace' || k === 'sliceMode') {
      execution[key] = v
      continue
    }
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
    if (!Number.isFinite(n)) {
      return {
        error: `Invalid "${k}": ${JSON.stringify(v)}. Expected a number.`,
      }
    }
    execution[key] = n
  }
  // The slice runner chases or goes at market for a manual add; it has no
  // price level to rest a `limit` slice at.
  if (execution.sliceMode === 'limit') {
    return {
      error: '"sliceMode" for add funds is "chase" or "market".',
    }
  }
  const invalid = fundsExecutionError(execution, false)
  if (invalid) {
    return {
      error: invalid
        .replace(/\bslices\b/g, 'splitCount')
        .replace(/^Add funds execution /, 'Add funds '),
    }
  }
  return { execution: execution as unknown as OrderExecution }
}

export const fundsOrderTypeComboReason =
  'Chasing limit and split orders are not supported for Combo deals. Send it without "orderType" to use a market order'

/** Equal, or one insert, delete, replace or swap of neighbours apart. */
function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  const restA = a.slice(i)
  const restB = b.slice(i)
  return (
    restA.slice(1) === restB ||
    restA === restB.slice(1) ||
    restA.slice(1) === restB.slice(1) ||
    (restA.length > 1 &&
      restA[0] === restB[1] &&
      restA[1] === restB[0] &&
      restA.slice(2) === restB.slice(2))
  )
}

type Fields = Record<string, unknown> | undefined

/**
 * Spec 536 §1.1: the refusal reason for the first key that looks like a
 * misspelled `price` or `orderType`, or `null`. Ignored, such a key fills at
 * MARKET a call that asked for a limit. Call it only when no valid `price` was
 * supplied: with one, the order is already the limit the caller meant.
 */
export function misspelledFundsField(fields: Fields): string | null {
  for (const [key, value] of Object.entries(fields ?? {})) {
    if (!present(value) || key === 'price' || key === 'orderType') continue
    const meant = ['price', 'orderType'].find((name) =>
      withinOneEdit(normaliseKey(key), name.toLowerCase()),
    )
    if (meant) {
      return `Unknown field "${key}", did you mean "${meant}"? As sent this would be a market order, so nothing was placed.`
    }
  }
  return null
}

/**
 * Spec 536 §1.5: the refusal reason when a caller that reads only `price` (v1
 * and webhooks) got no price but was asked for something other than a market
 * order. Each source is checked on its own, so a null in the body cannot hide
 * a value in the query string.
 */
export function unpricedLimitReason(...sources: Fields[]): string | null {
  for (const source of sources) {
    const fields = Object.fromEntries(
      Object.entries(source ?? {}).filter(([, value]) => present(value)),
    )
    const reason =
      misspelledFundsField(fields) ?? unsupportedFundsOrderField(fields)
    if (reason) return reason
    const { orderType, splitCount } = fields
    if (
      present(orderType) &&
      `${orderType}`.trim().toLowerCase() !== 'market'
    ) {
      return `"orderType": ${JSON.stringify(orderType)} without a "price" is not supported here, so nothing was placed. Send "price" for a limit order, or leave both out for a market order.`
    }
    if (present(splitCount)) {
      return '"splitCount" is not supported here, so nothing was placed.'
    }
  }
  return null
}

/**
 * Spec 536 §1.1, §1.4: the same for the v2 endpoints. They read `price` and
 * `orderType` from the body only (`parseFundsOrderType` checks the latter), so
 * either one in the query string would be ignored.
 */
export function v2UnpricedLimitReason(
  body: Fields,
  query: Fields,
): string | null {
  const misspelled = misspelledFundsField(body)
  if (misspelled) return misspelled
  if (present(query?.price)) {
    return '"price" must be sent in the request body, not in the query string, so nothing was placed.'
  }
  return unpricedLimitReason(query)
}
