/**
 * Spec 330 — the bot list's computed "live unrealized P&L" sort key for DCA,
 * Combo and Hedge lists.
 *
 * In the cloud no fresh per-bot DCA / Combo uPnL is stored (the per-bot
 * live-stats timer is off; spec 327 §3), so the bot-level `unrealizedProfit`
 * is stale and is never read here. When a list asks for this key, the user's
 * open deals are read (index `userId+status`), each is valued with the
 * canonical fee-inclusive uPnL (`computeDealUnrealizedNet`, the number the
 * dashboard shows) at the latest price, summed per bot (0 for a bot with no
 * open deals or none that could be priced), sorted in memory and paged.
 *
 * Nothing is persisted: the value is computed per request.
 */
import { computeDealUnrealizedNet } from './dealUnrealizedPnl'
import {
  dashboardPnlInput,
  loadMarket,
  type MarketInputs,
  type MarketLoader,
  type PricedDeal,
} from './liveMarket'
import { StatusEnum, type DataGridFilterInput } from '../../types'

/** The virtual sort field a list request names to get this order. */
export const LIVE_UNREALIZED_SORT_FIELD = 'liveUnrealizedPnl'

export const isLiveUnrealizedSort = (input?: DataGridFilterInput) =>
  input?.sortModel?.[0]?.field === LIVE_UNREALIZED_SORT_FIELD

/** Deal fields the canonical uPnL reads. */
export const LIVE_UNREALIZED_DEAL_FIELDS = {
  botId: 1,
  symbol: 1,
  strategy: 1,
  exchange: 1,
  exchangeUUID: 1,
  avgPrice: 1,
  initialBalances: 1,
  currentBalances: 1,
  usage: 1,
  profit: 1,
  feePaid: 1,
  reduceFunds: 1,
  tpFilledHistory: 1,
  tpHistory: 1,
  flags: 1,
  'settings.futures': 1,
  'settings.coinm': 1,
  'settings.profitCurrency': 1,
  'settings.comboTpBase': 1,
}

export type LiveUnrealizedDeal = PricedDeal & { botId: string }

/**
 * Live fee-inclusive uPnL (USD) summed per bot id. A deal that cannot be
 * priced now contributes nothing; the stored per-deal value is not used.
 */
export function sumLiveUnrealizedByBot(
  deals: LiveUnrealizedDeal[],
  market: MarketInputs | null,
  combo: boolean,
): Map<string, number> {
  const sums = new Map<string, number>()
  if (!market) return sums
  for (const d of deals) {
    const symbol = d.symbol?.symbol ?? ''
    if (!symbol || !d.exchange) continue
    const net = computeDealUnrealizedNet(
      dashboardPnlInput(d),
      market.price(d.exchange, symbol),
      market.usdRate(d.exchange, d.symbol?.quoteAsset ?? ''),
      market.fee(d.exchangeUUID ?? '', symbol),
      combo,
    )
    const usd = net?.unrealizedUsd
    if (typeof usd !== 'number' || !Number.isFinite(usd)) continue
    const id = `${d.botId}`
    sums.set(id, (sums.get(id) ?? 0) + usd)
  }
  return sums
}

/**
 * Orders list rows by their live uPnL. `sort` is the REQUEST's direction, with
 * the list contract's inversion (`mapDataGridOptionsToMongoOptions`): 'desc'
 * sorts ascending (most negative first), anything else descending. Ties keep
 * a stable order by id in the same direction.
 *
 * `legs` maps a row id to the bot ids whose deals it owns (a hedge wrapper →
 * its two legs); without it a row owns its own deals.
 */
export function orderByLiveUnrealized(
  rowIds: string[],
  sums: Map<string, number>,
  sort: string | null | undefined,
  legs?: Map<string, string[]>,
): string[] {
  const dir = sort === 'desc' ? 1 : -1
  const value = (id: string) =>
    (legs?.get(id) ?? [id]).reduce((acc, b) => acc + (sums.get(b) ?? 0), 0)
  return rowIds
    .map((id) => ({ id, v: value(id) }))
    .sort((a, b) =>
      a.v !== b.v ? (a.v - b.v) * dir : (a.id < b.id ? -1 : 1) * dir,
    )
    .map((r) => r.id)
}

type ReadResult<T> = {
  status: StatusEnum
  reason?: string | null
  data?: { result: T[] } | null
}

/** The DAO's `readData` in its array form (`isArray = true`). */
type Reader<T> = {
  readData(
    filter: object,
    projection: object,
    options: object,
    isArray: true,
  ): Promise<ReadResult<T>>
}

/**
 * The requested page of row ids, ordered by live uPnL, and the server total.
 * `rows` reads every row the list's filter matches (ids only); `deals` reads
 * the user's open deals of the list's bot type.
 */
export async function pageByLiveUnrealized(p: {
  userId: string
  search: object
  rows: Reader<{ _id: unknown; bots?: unknown[] }>
  deals: Reader<LiveUnrealizedDeal>
  combo: boolean
  /** the request's sort direction (`sortModel[0].sort`) */
  sort?: string | null
  /** the list's own paging, as it would pass it to Mongo */
  skip?: number
  limit: number
  /** a hedge wrapper's legs are in `bots` */
  hedge?: boolean
  market?: MarketLoader
  now?: number
}): Promise<
  | { ok: true; ids: string[]; total: number }
  | { ok: false; reason: string }
> {
  const rowsRes = await p.rows.readData(
    p.search,
    p.hedge ? { _id: 1, bots: 1 } : { _id: 1 },
    {},
    true,
  )
  if (rowsRes.status !== StatusEnum.ok || !rowsRes.data) {
    return { ok: false, reason: rowsRes.reason ?? 'Cannot read bots' }
  }
  const rowIds: string[] = []
  const legs = p.hedge ? new Map<string, string[]>() : undefined
  for (const r of rowsRes.data.result) {
    const id = `${r._id}`
    rowIds.push(id)
    if (legs) legs.set(id, (r.bots ?? []).map((b) => `${b}`))
  }
  const owners = new Set<string>(
    legs ? [...legs.values()].flat() : rowIds,
  )
  let sums = new Map<string, number>()
  if (owners.size) {
    const dealsRes = await p.deals.readData(
      { userId: p.userId, status: 'open', isDeleted: { $ne: true } },
      LIVE_UNREALIZED_DEAL_FIELDS,
      {},
      true,
    )
    if (dealsRes.status !== StatusEnum.ok || !dealsRes.data) {
      return { ok: false, reason: dealsRes.reason ?? 'Cannot read deals' }
    }
    const deals = dealsRes.data.result.filter((d) =>
      owners.has(`${d.botId}`),
    )
    const now = p.now ?? Date.now()
    const market = deals.length
      ? await (p.market ?? loadMarket)(p.userId, deals, now)
      : null
    sums = sumLiveUnrealizedByBot(deals, market, p.combo)
  }
  const ordered = orderByLiveUnrealized(rowIds, sums, p.sort, legs)
  const skip = Math.max(0, p.skip ?? 0)
  return {
    ok: true,
    ids: ordered.slice(skip, skip + p.limit),
    total: ordered.length,
  }
}

/** Put `rows` in the order of `ids` (rows not in `ids` are dropped). */
export function inIdOrder<T extends { _id?: unknown }>(
  rows: T[],
  ids: string[],
): T[] {
  const byId = new Map(rows.map((r) => [`${r._id}`, r]))
  return ids.flatMap((id) => {
    const r = byId.get(id)
    return r ? [r] : []
  })
}
