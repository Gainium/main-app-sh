/**
 * A bot's realised profit "today", computed when it is read.
 *
 * `bot.profitToday` is set to zeros when a bot is created and nothing in the
 * engine ever updates it, so every reader (the dashboard's bot lists, API v2,
 * the agents) showed $0 for every bot (main-app #1856 / #2043). The figure is
 * computed here instead, from the bots' own books, the same way the Telegram
 * bot computes it:
 *
 *  - DCA / Combo: closed deals with `updateTime` after the start of today,
 *    summing `profit.totalUsd` (USD) and `profit.total` (the bot's currency).
 *  - Grid: transactions with `updateTime` after the start of today, summing
 *    `profitUsdt` and the profit in the bot's profit currency.
 *
 * "Today" starts at midnight in the user's timezone (unknown zone → UTC).
 * Display only: nothing here is written back.
 */
import moment from 'moment-timezone'
import { comboDealsDb, dcaDealsDb, transactionDb, userDb } from '../db/dbInit'
import { StatusEnum } from '../../types'
import logger from '../utils/logger'

/** Start of the calendar day containing `now` in `timezone` (else UTC), ms. */
export const startOfToday = (timezone: string | undefined, now: number) => {
  const zone = timezone && moment.tz.zone(timezone) ? timezone : 'UTC'
  return moment.tz(now, zone).startOf('day').valueOf()
}

type Agg = (pipeline: object[]) => Promise<{
  status: string
  data?: { result?: unknown }
  reason?: string
}>

export type RealisedSources = { dca: Agg; combo: Agg; grid: Agg }

const mongoSources: RealisedSources = {
  dca: (p) => dcaDealsDb.aggregate(p as never) as never,
  combo: (p) => comboDealsDb.aggregate(p as never) as never,
  grid: (p) => transactionDb.aggregate(p as never) as never,
}

export type Realised = { usd: number; native: number }

/**
 * Realised profit per engine bot id for deals closed / grid transactions with
 * `updateTime > after`. A bot with nothing in the window is absent. A failed
 * read contributes nothing and sets `failed`.
 */
export async function realisedAfter(
  userId: string,
  dealBotIds: string[],
  gridBotIds: string[],
  after: number,
  src: RealisedSources = mongoSources,
): Promise<{ byBot: Map<string, Realised>; failed: boolean }> {
  // botId first: served by the { botId, status, updateTime } index
  const dealAgg = [
    {
      $match: {
        botId: { $in: dealBotIds },
        status: 'closed',
        updateTime: { $gt: after },
        userId,
      },
    },
    {
      $group: {
        _id: '$botId',
        usd: { $sum: '$profit.totalUsd' },
        native: { $sum: '$profit.total' },
      },
    },
  ]
  const gridAgg = [
    {
      $match: {
        botId: { $in: gridBotIds },
        updateTime: { $gt: after },
        userId,
      },
    },
    {
      $group: {
        _id: '$botId',
        usd: { $sum: '$profitUsdt' },
        native: {
          $sum: {
            $cond: [
              { $eq: ['$profitCurrency', 'base'] },
              '$profitBase',
              '$profitQuote',
            ],
          },
        },
      },
    },
  ]
  const none = Promise.resolve({
    status: StatusEnum.ok as string,
    data: { result: [] },
  })
  const results = await Promise.all([
    dealBotIds.length ? src.dca(dealAgg) : none,
    dealBotIds.length ? src.combo(dealAgg) : none,
    gridBotIds.length ? src.grid(gridAgg) : none,
  ])
  const byBot = new Map<string, Realised>()
  let failed = false
  for (const r of results) {
    if (r.status !== StatusEnum.ok) {
      failed = true
      continue
    }
    for (const row of (r.data?.result ?? []) as {
      _id: unknown
      usd?: number
      native?: number
    }[]) {
      const usd = Number(row.usd ?? 0)
      const native = Number(row.native ?? 0)
      const id = String(row._id)
      const prev = byBot.get(id) ?? { usd: 0, native: 0 }
      byBot.set(id, {
        usd: prev.usd + (Number.isFinite(usd) ? usd : 0),
        native: prev.native + (Number.isFinite(native) ? native : 0),
      })
    }
  }
  return { byBot, failed }
}

// ─── read-time fill, with a short memo ──────────────────────────────────────

/** Bot lists are polled; one computation per bot per minute is plenty. */
const TTL_MS = 60_000
const MAX_ENTRIES = 50_000
const memo = new Map<
  string,
  { at: number; dayStart: number; value: Realised }
>()
const tzMemo = new Map<string, { at: number; tz: string | undefined }>()

/** for tests */
export const resetProfitTodayMemo = () => {
  memo.clear()
  tzMemo.clear()
}

async function userTimezone(userId: string, now: number) {
  const hit = tzMemo.get(userId)
  if (hit && now - hit.at < TTL_MS * 10) return hit.tz
  const u = await userDb
    .readData({ _id: userId } as never, { timezone: 1 } as never)
    .catch(() => null)
  const tz =
    (u?.data?.result as { timezone?: string } | undefined)?.timezone ||
    undefined
  if (tzMemo.size > MAX_ENTRIES) tzMemo.clear()
  tzMemo.set(userId, { at: now, tz })
  return tz
}

export type ProfitTodayDoc = {
  _id?: unknown
  id?: unknown
  profitToday?: unknown
}

export type ProfitTodayDeps = {
  now?: () => number
  src?: RealisedSources
  timezone?: (userId: string, now: number) => Promise<string | undefined>
}

/**
 * Set `profitToday` on each bot doc (in place) to what it realised since the
 * start of today. `kind` 'grid' reads grid transactions, 'deal' DCA / Combo
 * deals. Docs without an id are left alone; a failed read leaves the stored
 * value (and logs), never an error to the caller.
 */
export async function fillProfitToday<T extends ProfitTodayDoc>(
  userId: string,
  docs: T[],
  kind: 'deal' | 'grid',
  deps: ProfitTodayDeps = {},
): Promise<T[]> {
  const now = (deps.now ?? Date.now)()
  const withId = docs.filter((d) => d && (d._id ?? d.id))
  if (!userId || !withId.length) return docs
  try {
    const tz = await (deps.timezone ?? userTimezone)(userId, now)
    const dayStart = startOfToday(tz, now)
    const idOf = (d: T) => String(d._id ?? d.id)
    const missing = withId.map(idOf).filter((id) => {
      const m = memo.get(`${kind}:${id}`)
      return !m || m.dayStart !== dayStart || now - m.at >= TTL_MS
    })
    if (missing.length) {
      const { byBot, failed } = await realisedAfter(
        userId,
        kind === 'deal' ? missing : [],
        kind === 'grid' ? missing : [],
        dayStart,
        deps.src,
      )
      if (failed) {
        logger.warn('[profitToday] a realised read failed; stored values kept')
        return docs
      }
      if (memo.size > MAX_ENTRIES) memo.clear()
      for (const id of missing) {
        memo.set(`${kind}:${id}`, {
          at: now,
          dayStart,
          value: byBot.get(id) ?? { usd: 0, native: 0 },
        })
      }
    }
    for (const d of withId) {
      const v = memo.get(`${kind}:${idOf(d)}`)?.value
      if (!v) continue
      d.profitToday = {
        start: dayStart,
        end: now,
        totalToday: v.native,
        totalTodayUsd: v.usd,
      }
    }
  } catch (e) {
    logger.warn('[profitToday] fill failed; stored values kept', e)
  }
  return docs
}

/** A hedge wrapper's "today" is the sum of its two legs'. */
export function sumLegsProfitToday(legs: { profitToday?: unknown }[]): {
  start: number
  end: number
  totalToday: number
  totalTodayUsd: number
} | null {
  const pts = legs
    .map(
      (l) =>
        l.profitToday as
          | {
              start?: number
              end?: number
              totalToday?: number
              totalTodayUsd?: number
            }
          | undefined,
    )
    .filter(Boolean) as {
    start?: number
    end?: number
    totalToday?: number
    totalTodayUsd?: number
  }[]
  if (!pts.length) return null
  const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)
  return {
    start: Math.max(0, ...pts.map((p) => n(p.start))),
    end: Math.max(0, ...pts.map((p) => n(p.end))),
    totalToday: pts.reduce((a, p) => a + n(p.totalToday), 0),
    totalTodayUsd: pts.reduce((a, p) => a + n(p.totalTodayUsd), 0),
  }
}
