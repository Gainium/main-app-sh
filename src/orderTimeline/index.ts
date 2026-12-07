/**
 * Order timeline (main-app spec 391): every fill of every bot a user runs,
 * newest first, one keyset page at a time — and a streamed CSV export of a
 * whole range.
 *
 * The export is the expensive path (the largest accounts have close to a
 * million fills). It must never hold the list in memory: one Mongo cursor,
 * one batch at a time, written to the response with backpressure. Concurrency
 * is capped per user and per process.
 */
import type { Request, Response } from 'express'
import { Types } from 'mongoose'
import models from '../db/model'
import logger from '../utils/logger'
import { BotType } from '../../types'
import { tradingCosts } from '../graphql/handlers/tradingCosts.handler'
import {
  CSV_HEADER,
  TIMELINE_PROJECTION,
  botKindOf,
  csvField,
  csvLine,
  isFill,
  nextCursor,
  pageLimit,
  mergeByTime,
  timelineBranches,
  toTimelineRow,
  type TimelineBotInfo,
  type TimelineCosts,
  type TimelineCursor,
  type TimelineOrderDoc,
  type TimelineRange,
  type TimelineRow,
} from './query'

export * from './query'

const logPrefix = 'OrderTimeline |'

/** A page query may not run longer than this on the server. */
const PAGE_MAX_TIME_MS = 20_000
/** One export batch: rows fetched, resolved and written together. */
const EXPORT_BATCH = 1_000
/** Concurrent exports allowed in one API process. */
const EXPORT_PROCESS_CAP = 2

const oid = (s: string): Types.ObjectId | null =>
  /^[a-f0-9]{24}$/i.test(s) ? new Types.ObjectId(s) : null

/**
 * A hint naming an index this database does not have (not built yet, or a
 * Mongo older than 6.0 that refuses `$in` in a partial filter) fails the
 * query. Remember that per index and run that branch unhinted instead.
 */
const missingIndex = new Set<string>()
const isHintError = (e: unknown) =>
  /hint provided does not correspond to an existing index/i.test(
    String((e as Error)?.message ?? e),
  )

const NO_COSTS: TimelineCosts = {
  feeQuote: null,
  feeEstimated: null,
  feeConverted: null,
  slippageBps: null,
  slippageQuote: null,
  slippageSource: null,
}

/**
 * Fee in quote and MARKET slippage per fill, from the same read-time service
 * that prices deals (no read for a venue-reported fee; the stored rate once
 * per user; fee-token prices one candle day per pair, cached). A failure
 * blanks the costs, never the rows.
 */
const costsOf = async (
  docs: TimelineOrderDoc[],
  userId: string,
  paperContext: boolean,
): Promise<TimelineCosts[]> => {
  const tc = tradingCosts()
  return Promise.all(
    docs.map(async (d) => {
      const o = { ...d, userId, paperContext }
      try {
        const [fee, slip] = await Promise.all([
          tc.orderFee(o as never),
          tc.orderSlippage(o as never),
        ])
        return {
          feeQuote: fee.feeQuote,
          feeEstimated: fee.feeEstimated,
          feeConverted: fee.feeConverted ?? null,
          slippageBps: slip?.bps ?? null,
          slippageQuote: slip?.quote ?? null,
          slippageSource: slip?.source ?? null,
        }
      } catch (e) {
        logger.warn(`${logPrefix} trading costs failed: ${e}`)
        return NO_COSTS
      }
    }),
  )
}

type BotDoc = {
  _id: unknown
  parentBotId?: string
  settings?: { name?: string; type?: string; strategy?: string }
}

export class OrderTimelineService {
  private static _instance: OrderTimelineService | null = null
  static getInstance(): OrderTimelineService {
    if (!OrderTimelineService._instance)
      OrderTimelineService._instance = new OrderTimelineService()
    return OrderTimelineService._instance
  }

  private exportsByUser = new Set<string>()

  /** Name, kind and hedge leg of each bot id (unknown ids are left out). */
  async resolveBots(
    userId: string,
    ids: Iterable<string>,
  ): Promise<Map<string, TimelineBotInfo>> {
    const out = new Map<string, TimelineBotInfo>()
    const oids = [...new Set(ids)].map(oid).filter(Boolean) as Types.ObjectId[]
    if (!oids.length) return out
    const sel = {
      'settings.name': 1,
      'settings.type': 1,
      'settings.strategy': 1,
      parentBotId: 1,
    }
    const q = { _id: { $in: oids }, userId }
    const [grids, dcas, combos] = await Promise.all([
      models.bot.find(q, sel).lean<BotDoc[]>(),
      models.dcaBot.find(q, sel).lean<BotDoc[]>(),
      models.comboBot.find(q, sel).lean<BotDoc[]>(),
    ])
    const parentIds = [...dcas, ...combos]
      .map((b) => b.parentBotId)
      .filter((p): p is string => !!p)
    const parentKind = new Map<string, 'hedge' | 'signal'>()
    if (parentIds.length) {
      const pq = {
        _id: { $in: parentIds.map(oid).filter(Boolean) },
        userId,
      }
      const [hd, hc] = await Promise.all([
        models.hedgeDcaBot
          .find(pq, { kind: 1 })
          .lean<{ _id: unknown; kind?: 'hedge' | 'signal' }[]>(),
        models.hedgeComboBot.find(pq, { _id: 1 }).lean<{ _id: unknown }[]>(),
      ])
      hd.forEach((p) => parentKind.set(String(p._id), p.kind ?? 'hedge'))
      hc.forEach((p) => parentKind.set(String(p._id), 'hedge'))
    }
    const add = (
      docs: BotDoc[],
      collection: BotType.grid | BotType.dca | BotType.combo,
    ) =>
      docs.forEach((b) => {
        const parentId = b.parentBotId || undefined
        const kind = botKindOf(
          collection,
          b.settings?.type,
          parentId ? parentKind.get(parentId) : undefined,
          !!parentId,
        )
        out.set(String(b._id), {
          name: b.settings?.name ?? '',
          kind,
          ...(b.settings?.strategy && { strategy: b.settings.strategy }),
          ...(parentId && { parentId, leg: b.settings?.strategy }),
        })
      })
    add(grids, BotType.grid)
    add(dcas, BotType.dca)
    add(combos, BotType.combo)
    return out
  }

  /** One newest-first page and the cursor that continues it. */
  async page(
    userId: string,
    paperContext: boolean,
    input: TimelineRange & {
      limit?: number | null
      before?: number | null
      seen?: string[] | null
    },
  ): Promise<{ rows: TimelineRow[]; next: TimelineCursor | null }> {
    const limit = pageLimit(input.limit)
    const cursor: TimelineCursor | null =
      input.before && input.before > 0
        ? { before: input.before, seen: input.seen ?? [] }
        : null
    // One hinted query per partial index, merged: the union's newest `limit`
    // rows are among the newest `limit` of each branch.
    const run = (b: { filter: Record<string, unknown>; hint: string }) => {
      const q = models.order
        .find(b.filter, TIMELINE_PROJECTION)
        .sort({ updateTime: -1 })
        .limit(limit)
        .maxTimeMS(PAGE_MAX_TIME_MS)
      if (!missingIndex.has(b.hint)) q.hint(b.hint)
      return q.lean<TimelineOrderDoc[]>()
    }
    const lists = await Promise.all(
      timelineBranches(userId, paperContext, input, cursor).map((b) =>
        run(b).catch((e) => {
          if (!isHintError(e) || missingIndex.has(b.hint)) throw e
          missingIndex.add(b.hint)
          logger.warn(`${logPrefix} index ${b.hint} missing; querying unhinted`)
          return run(b)
        }),
      ),
    )
    const more = lists.some((l) => l.length >= limit)
    const docs = mergeByTime(lists[0], lists[1], -1).slice(0, limit)
    const bots = await this.resolveBots(
      userId,
      docs.map((d) => d.botId ?? ''),
    )
    // Cursor over everything read (including dropped "0.0" rows), so a page
    // of dropped rows still advances.
    const read = docs.map((d) => ({
      id: String(d._id),
      time: Number(d.updateTime) || 0,
    }))
    const fills = docs
      .filter(isFill)
    const costs = await costsOf(fills, userId, paperContext)
    const rows = fills.map((d, i) =>
      toTimelineRow(d, bots.get(d.botId ?? ''), costs[i]),
    )
    return {
      rows,
      next: more ? nextCursor(read, cursor) : null,
    }
  }

  /**
   * Stream every fill in `range` as CSV, oldest first. Resolves `false` when
   * the caps refuse it (caller answers 429), `true` once the stream ended.
   */
  async exportCsv(
    userId: string,
    paperContext: boolean,
    range: TimelineRange,
    res: Response,
    format: 'csv' | 'json' = 'csv',
  ): Promise<boolean> {
    if (
      this.exportsByUser.has(userId) ||
      this.exportsByUser.size >= EXPORT_PROCESS_CAP
    )
      return false
    this.exportsByUser.add(userId)
    const started = Date.now()
    let rowsOut = 0
    let aborted = false
    // One cursor per partial index, merged oldest-first as they stream. A
    // missing index is checked up front: a hint error would surface on the
    // first next(), after the response has started.
    const indexNames = new Set(
      (await models.order.collection.indexes().catch(() => [])).map(
        (i) => i.name,
      ),
    )
    const cursors = timelineBranches(userId, paperContext, range).map((b) => {
      const q = models.order
        .find(b.filter, TIMELINE_PROJECTION)
        .sort({ updateTime: 1 })
      if (indexNames.has(b.hint)) q.hint(b.hint)
      return q.lean<TimelineOrderDoc[]>().batchSize(EXPORT_BATCH).cursor()
    })
    // The app's compression() middleware gzips this stream when the client
    // accepts it; res.write's return value still carries its backpressure.
    const out = res
    const onClose = () => {
      if (!res.writableFinished) aborted = true
    }
    res.on('close', onClose)
    const write = async (chunk: string) => {
      if (!out.write(chunk))
        await new Promise<void>((r) => {
          const done = () => {
            out.removeListener('drain', done)
            res.removeListener('close', done)
            r()
          }
          out.once('drain', done)
          res.once('close', done)
        })
    }
    const bots = new Map<string, TimelineBotInfo>()
    const flush = async (batch: TimelineOrderDoc[]) => {
      const missing = new Set(
        batch.map((d) => d.botId ?? '').filter((id) => id && !bots.has(id)),
      )
      if (missing.size) {
        const found = await this.resolveBots(userId, missing)
        // remember misses too (deleted bots), so they are not re-read
        missing.forEach((id) =>
          bots.set(id, found.get(id) ?? { name: '', kind: 'dca' }),
        )
        found.forEach((v, k) => bots.set(k, v))
      }
      const fills = batch.filter(isFill)
      const costs = await costsOf(fills, userId, paperContext)
      let chunk = ''
      fills.forEach((d, i) => {
        const b = bots.get(d.botId ?? '')
        const row = toTimelineRow(d, b?.name ? b : undefined, costs[i])
        chunk +=
          format === 'json'
            ? `${rowsOut ? ',' : ''}\n${JSON.stringify({
                timeUtc: row.time ? new Date(row.time).toISOString() : null,
                ...row,
              })}`
            : `${csvLine(row)}\r\n`
        rowsOut++
      })
      if (chunk) await write(chunk)
    }
    try {
      await write(
        format === 'json'
          ? '['
          : `﻿${CSV_HEADER.map(csvField).join(',')}\r\n`,
      )
      let batch: TimelineOrderDoc[] = []
      const heads = await Promise.all(cursors.map((c) => c.next()))
      for (;;) {
        if (aborted) break
        const t = (d: TimelineOrderDoc | null) =>
          d ? Number(d.updateTime) || 0 : Infinity
        if (!heads[0] && !heads[1]) break
        const k = t(heads[0]) <= t(heads[1]) ? 0 : 1
        batch.push(heads[k] as TimelineOrderDoc)
        heads[k] = await cursors[k].next()
        if (batch.length >= EXPORT_BATCH) {
          await flush(batch)
          batch = []
        }
      }
      if (!aborted && batch.length) await flush(batch)
      if (!aborted && format === 'json') await write('\n]\n')
    } catch (e) {
      aborted = true
      logger.error(`${logPrefix} export failed | user ${userId} | ${e}`)
    } finally {
      await Promise.all(cursors.map((c) => c.close().catch(() => undefined)))
      res.removeListener('close', onClose)
      this.exportsByUser.delete(userId)
      if (aborted) res.destroy()
      else out.end()
      logger.info(
        `${logPrefix} export ${aborted ? 'aborted' : 'done'} | user ${userId} | ${rowsOut} rows | ${Date.now() - started} ms`,
      )
    }
    return true
  }
}

const rangeFromQuery = (q: Request['query']): TimelineRange => ({
  from: Number(q.from) || null,
  to: Number(q.to) || null,
})

/**
 * GET /api/orderTimeline/export?from=&to= (headers `token`, `paper-context`).
 * Each server passes its own session resolver, so cloud keeps its suspension
 * gate and self-hosted its plain session check.
 */
export const orderTimelineExportHandler =
  (
    resolveUser: (
      token: string,
    ) => Promise<{ ok: true; userId: string } | { ok: false; reason: string }>,
  ) =>
  async (req: Request, res: Response) => {
    const token = req.headers.token
    if (typeof token !== 'string' || !token || token === 'demo') {
      res.status(403).send('Not authorized')
      return
    }
    const session = await resolveUser(token)
    if (!session.ok) {
      res.status(401).send(session.reason)
      return
    }
    const paperContext = req.headers['paper-context'] === 'true'
    const range = rangeFromQuery(req.query)
    const format = req.query.format === 'json' ? 'json' : 'csv'
    const name = `gainium-fills-${new Date().toISOString().slice(0, 10)}.${format}`
    res.status(200)
    res.setHeader(
      'Content-Type',
      format === 'json'
        ? 'application/json; charset=utf-8'
        : 'text/csv; charset=utf-8',
    )
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`)
    res.setHeader('Cache-Control', 'no-store')
    const ran = await OrderTimelineService.getInstance().exportCsv(
      session.userId,
      paperContext,
      range,
      res,
      format,
    )
    if (!ran) {
      res.removeHeader('Content-Disposition')
      res
        .status(429)
        .type('text/plain')
        .send('An export is already running. Try again when it finishes.')
    }
  }
