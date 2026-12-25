/**
 * Order timeline: pure helpers (queries, paging, row shape, CSV).
 *
 * A "fill" is an order that traded: FILLED, or CANCELED/EXPIRED with a
 * non-zero executedQty (a partial fill that was cancelled afterwards). Each
 * kind has its own partial index on {userId, updateTime:-1}:
 * `latestOrders_filled` and `orderTimeline_partialCancel`.
 */
import { BotType, DCATypeEnum, TypeOrderEnum } from '../../types'
import { closingOrderSl } from '../bot/orderCreatedEvent'

export const TIMELINE_PAGE_DEFAULT = 100
export const TIMELINE_PAGE_MAX = 500

export type TimelineRange = {
  /** inclusive, ms */
  from?: number | null
  /** inclusive, ms */
  to?: number | null
}

export type TimelineCursor = {
  /** updateTime of the last row already shown */
  before: number
  /** _ids already shown at exactly `before` (ties on one millisecond) */
  seen: string[]
}

export type TimelineBotKind =
  | 'grid'
  | 'dca'
  | 'combo'
  | 'terminal'
  | 'hedgeDca'
  | 'hedgeCombo'
  | 'signal'

export type TimelineBotInfo = {
  name: string
  kind: TimelineBotKind
  /** LONG / SHORT for a hedge or signal leg */
  leg?: string
  /** the bot's own settings.strategy (LONG / SHORT / NEUTRAL), when set */
  strategy?: string
  /** the hedge or signal container, for links */
  parentId?: string
}

export type TimelineOrderDoc = {
  _id: unknown
  updateTime?: number
  symbol?: string
  baseAsset?: string
  quoteAsset?: string
  side?: string
  type?: string
  typeOrder?: string
  status?: string
  price?: string
  avgPrice?: string
  executedQty?: string
  cummulativeQuoteQty?: string
  cumQuote?: string
  feePaid?: string
  feeAsset?: string
  feeSide?: string
  feeBreakdown?: { asset?: string; amount?: string }[]
  origPrice?: string
  origQty?: string
  refPrice?: string
  fundingSource?: string
  transactTime?: number
  exchange?: string
  exchangeUUID?: string
  botId?: string
  dealId?: string
  sl?: boolean
  reduceFundsId?: string
  positionSide?: string
  reduceOnly?: boolean
  /** set by the service, not read: the trading-cost lookups key on them */
  userId?: string
  paperContext?: boolean
}

/** Fee in quote and MARKET slippage, as `tradingCosts()` states them. */
export type TimelineCosts = {
  feeQuote: number | null
  feeEstimated: boolean | null
  feeConverted: boolean | null
  slippageBps: number | null
  slippageQuote: number | null
  slippageSource: string | null
}

export type TimelineRow = {
  id: string
  time: number
  botId: string
  botName: string
  botKind: TimelineBotKind | null
  leg: string | null
  strategy: string | null
  parentBotId: string | null
  dealId: string | null
  symbol: string
  baseAsset: string
  quoteAsset: string
  side: string
  type: string
  typeOrder: string
  /** a closing order's stop-loss flag; null when not a close, or unknown */
  sl: boolean | null
  /** closes only part of the deal, by a reduce-funds request */
  reduceFunds: boolean | null
  status: string
  partial: boolean
  price: number
  qty: number
  value: number
  fee: number | null
  feeAsset: string | null
  /** fee in the pair's quote: venue-reported, converted, or estimated */
  feeQuote: number | null
  feeEstimated: boolean | null
  /** paid in a third asset (exchange token), valued at the fill's minute */
  feeConverted: boolean | null
  /** MARKET orders only; positive = adverse */
  slippageBps: number | null
  slippageQuote: number | null
  /** recorded | reconstructed */
  slippageSource: string | null
  exchange: string
  exchangeUUID: string
}

/** Fields read from `orders` — nothing else leaves the database. */
export const TIMELINE_PROJECTION = {
  updateTime: 1,
  symbol: 1,
  baseAsset: 1,
  quoteAsset: 1,
  side: 1,
  type: 1,
  typeOrder: 1,
  status: 1,
  price: 1,
  avgPrice: 1,
  executedQty: 1,
  cummulativeQuoteQty: 1,
  cumQuote: 1,
  feePaid: 1,
  feeAsset: 1,
  feeSide: 1,
  feeBreakdown: 1,
  origPrice: 1,
  origQty: 1,
  refPrice: 1,
  fundingSource: 1,
  transactTime: 1,
  exchange: 1,
  exchangeUUID: 1,
  botId: 1,
  dealId: 1,
  sl: 1,
  reduceFundsId: 1,
} as const

const finiteMs = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null
}

/** Clamp a requested page size to [1, TIMELINE_PAGE_MAX]. */
export const pageLimit = (limit: unknown): number => {
  const n = finiteMs(limit)
  if (n === null) return TIMELINE_PAGE_DEFAULT
  return Math.min(TIMELINE_PAGE_MAX, Math.max(1, Math.floor(n)))
}

export const FILLED_INDEX = 'latestOrders_filled'
export const PARTIAL_CANCEL_INDEX = 'orderTimeline_partialCancel'

export type TimelineBranch = {
  filter: Record<string, unknown>
  /** the partial index that serves this branch (always hinted) */
  hint: string
}

/**
 * The two Mongo queries for a user's fills, one per partial index. They are
 * run separately (each hinted) and merged by updateTime: as one $or the
 * planner factors the shared predicates out and can pick the _id index with
 * a blocking sort, which on a large account reads every order.
 * `cursor` narrows to rows strictly after the ones already shown
 * (newest-first paging).
 */
export const timelineBranches = (
  userId: string,
  paperContext: boolean,
  range: TimelineRange = {},
  cursor?: TimelineCursor | null,
): TimelineBranch[] => {
  const time: Record<string, number> = {}
  const from = finiteMs(range.from)
  const to = finiteMs(range.to)
  if (from !== null) time.$gte = from
  if (to !== null) time.$lte = to
  const before = cursor ? finiteMs(cursor.before) : null
  if (before !== null) time.$lte = Math.min(time.$lte ?? before, before)
  const common: Record<string, unknown> = {
    userId,
    paperContext: paperContext ? { $eq: true } : { $ne: true },
    updateTime: Object.keys(time).length ? time : { $gt: 0 },
  }
  const seen = (cursor?.seen ?? []).filter(
    (s) => typeof s === 'string' && /^[a-f0-9]{24}$/i.test(s),
  )
  if (before !== null && seen.length) common._id = { $nin: seen }
  return [
    { filter: { ...common, status: 'FILLED' }, hint: FILLED_INDEX },
    {
      filter: {
        ...common,
        status: { $in: ['CANCELED', 'EXPIRED'] },
        executedQty: { $gt: '0' },
      },
      hint: PARTIAL_CANCEL_INDEX,
    },
  ]
}

/** Merge two lists already sorted by updateTime (desc or asc). */
export const mergeByTime = <T extends { updateTime?: number }>(
  a: T[],
  b: T[],
  dir: 1 | -1,
): T[] => {
  const out: T[] = []
  let i = 0
  let j = 0
  const t = (x: T) => Number(x.updateTime) || 0
  while (i < a.length || j < b.length) {
    if (j >= b.length) out.push(a[i++])
    else if (i >= a.length) out.push(b[j++])
    else out.push((t(a[i]) - t(b[j])) * dir <= 0 ? a[i++] : b[j++])
  }
  return out
}

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''))
  return Number.isFinite(n) ? n : 0
}

/** Did this order trade at all? (The index admits "0.0"-style strings.) */
export const isFill = (o: TimelineOrderDoc): boolean =>
  o.status === 'FILLED' || num(o.executedQty) > 0

export const toTimelineRow = (
  o: TimelineOrderDoc,
  bot: TimelineBotInfo | undefined,
  costs?: TimelineCosts,
): TimelineRow => {
  const qty = num(o.executedQty)
  const avg = num(o.avgPrice)
  const price = avg > 0 ? avg : num(o.price)
  const quote = num(o.cummulativeQuoteQty) || num(o.cumQuote)
  const fee =
    o.feePaid !== undefined && o.feePaid !== '' ? num(o.feePaid) : null
  const feeAsset =
    o.feeAsset ||
    (o.feeSide === 'base'
      ? o.baseAsset
      : o.feeSide === 'quote'
        ? o.quoteAsset
        : undefined)
  return {
    id: String(o._id),
    time: num(o.updateTime),
    botId: o.botId ?? '',
    botName: bot?.name ?? '',
    botKind: bot?.kind ?? null,
    leg: bot?.leg ?? null,
    strategy: bot?.strategy ?? null,
    parentBotId: bot?.parentId ?? null,
    dealId: o.dealId || null,
    symbol: o.symbol ?? '',
    baseAsset: o.baseAsset ?? '',
    quoteAsset: o.quoteAsset ?? '',
    side: o.side ?? '',
    type: o.type ?? '',
    typeOrder: o.typeOrder ?? '',
    sl: closingOrderSl(o) ?? null,
    reduceFunds: !!o.reduceFundsId,
    status: o.status ?? '',
    partial: o.status !== 'FILLED',
    price,
    qty,
    value: quote > 0 ? quote : qty * price,
    fee,
    feeAsset: fee === null ? null : (feeAsset ?? null),
    feeQuote: costs?.feeQuote ?? null,
    feeEstimated: costs?.feeQuote == null ? null : (costs.feeEstimated ?? null),
    feeConverted:
      costs?.feeQuote == null ? null : (costs.feeConverted ?? false),
    slippageBps: costs?.slippageBps ?? null,
    slippageQuote: costs?.slippageQuote ?? null,
    slippageSource: costs?.slippageSource ?? null,
    exchange: o.exchange ?? '',
    exchangeUUID: o.exchangeUUID ?? '',
  }
}

/** The cursor that continues after `rows` (newest-first). */
export const nextCursor = (
  rows: { id: string; time: number }[],
  prev: TimelineCursor | null | undefined,
): TimelineCursor | null => {
  if (!rows.length) return null
  const last = rows[rows.length - 1].time
  const seen = rows.filter((r) => r.time === last).map((r) => r.id)
  // Still inside the same millisecond as the previous page: keep its ids too.
  if (prev && prev.before === last) seen.unshift(...prev.seen)
  return { before: last, seen }
}

/** Bot kind from the collection it was found in and its settings. */
export const botKindOf = (
  collection: BotType.grid | BotType.dca | BotType.combo,
  settingsType: string | undefined,
  parentKind: 'hedge' | 'signal' | undefined,
  hasParent: boolean,
): TimelineBotKind => {
  if (collection === BotType.grid) return 'grid'
  if (settingsType === DCATypeEnum.signal || parentKind === 'signal')
    return 'signal'
  if (hasParent) return collection === BotType.combo ? 'hedgeCombo' : 'hedgeDca'
  if (collection === BotType.dca && settingsType === DCATypeEnum.terminal)
    return 'terminal'
  return collection === BotType.combo ? 'combo' : 'dca'
}

export const KIND_LABEL: Record<TimelineBotKind, string> = {
  grid: 'Grid',
  dca: 'DCA',
  combo: 'Combo',
  terminal: 'Terminal',
  hedgeDca: 'Hedge DCA',
  hedgeCombo: 'Hedge Combo',
  signal: 'Signal',
}

export const ROLE_LABEL: Record<string, string> = {
  dealStart: 'Base',
  dealRegular: 'DCA',
  dealTP: 'Take profit',
  stop: 'Stop loss',
  dealGrid: 'Grid',
  regular: 'Grid',
  swap: 'Swap',
  stab: 'Rebalance',
  rebalance: 'Rebalance',
  split: 'Split',
  fee: 'Fee',
  liquidation: 'Liquidation',
  br: 'Reduce',
  hedge: 'Hedge',
  funding: 'Funding',
}

/**
 * The order's role. A stop loss, a take profit and a partial reduction share
 * `dealTP`; one that does not say which it was is never given a guess.
 */
const roleLabel = (
  r: Pick<TimelineRow, 'typeOrder' | 'sl' | 'reduceFunds'>,
): string => {
  if (r.typeOrder === TypeOrderEnum.dealTP) {
    if (r.reduceFunds) return ROLE_LABEL.br
    if (r.sl === null) return 'Closing order'
    if (r.sl) return ROLE_LABEL.stop
  }
  return ROLE_LABEL[r.typeOrder] ?? r.typeOrder
}

/** RFC-4180 field: always quoted, embedded quotes doubled. */
export const csvField = (v: unknown): string => {
  if (v === null || v === undefined) return '""'
  let s = String(v)
  // A cell starting with = + - @ is run as a formula by spreadsheets; names
  // are user-controlled, so neutralise them.
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s)) s = `'${s}`
  return `"${s.replace(/"/g, '""')}"`
}

export const CSV_HEADER = [
  'Time (UTC)',
  'Bot',
  'Bot type',
  'Strategy',
  'Pair',
  'Side',
  'Role',
  'Order type',
  'Status',
  'Price',
  'Amount',
  'Base asset',
  'Value',
  'Quote asset',
  'Fee',
  'Fee asset',
  'Fee in quote',
  'Fee estimated',
  'Slippage (bps)',
  'Slippage (quote)',
  'Exchange',
  'Deal ID',
  'Bot ID',
  'Order ID',
]

/** A number as plain decimals (no exponent), trailing zeros dropped. */
export const plainNumber = (n: number | null | undefined): string => {
  if (n === null || n === undefined || !Number.isFinite(n)) return ''
  const s = String(n)
  if (!/e/i.test(s)) return s
  if (Math.abs(n) >= 1e21) return BigInt(Math.round(n)).toString()
  return n.toFixed(20).replace(/\.?0+$/, '')
}

export const csvLine = (r: TimelineRow): string =>
  [
    r.time ? new Date(r.time).toISOString() : '',
    r.botName,
    r.botKind ? KIND_LABEL[r.botKind] : '',
    r.strategy ?? '',
    r.baseAsset && r.quoteAsset ? `${r.baseAsset}/${r.quoteAsset}` : r.symbol,
    r.side,
    roleLabel(r),
    r.type,
    r.partial ? 'Partially filled' : 'Filled',
    plainNumber(r.price),
    plainNumber(r.qty),
    r.baseAsset,
    plainNumber(r.value),
    r.quoteAsset,
    plainNumber(r.fee),
    r.feeAsset ?? '',
    plainNumber(r.feeQuote),
    r.feeEstimated === null ? '' : r.feeEstimated ? 'yes' : 'no',
    r.slippageBps === null ? '' : r.slippageBps.toFixed(2),
    plainNumber(r.slippageQuote),
    r.exchange,
    r.dealId ?? '',
    r.botId,
    r.id,
  ]
    .map(csvField)
    .join(',')
