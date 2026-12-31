import { StatusEnum, type AccountFill, type BaseReturn } from '../../../types'
import {
  venueCloseEvidence,
  type VenueCloseEvidence,
} from './venueCloseEvidence'

/**
 * Finding a close in the account's older trades (spec `534`). Binance futures
 * answer `userTrades` with at most 7 days, and with no time bound only the LAST
 * 7 days, so a position closed a month ago is invisible to one default read.
 * This walks 7-day windows backwards from the deal's anchor until the closing
 * fills cover the deal. The venue read is injected, so no Mongo and no network
 * here.
 */

export const WEEK_MS = 7 * 24 * 60 * 60 * 1000
/** Binance keeps about 6 months of account trades. */
export const BINANCE_HISTORY_MS = 180 * 24 * 60 * 60 * 1000
/**
 * How far back a deal that is closing looks. Binance stops answering for a
 * filled order after about 90 days, and trades whose order is unknown are not
 * listed, so further back there is nothing to find.
 */
export const LATE_CLOSE_HISTORY_MS = 120 * 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000
/** How long an older window is kept for the other deals of the account. */
export const FILL_WINDOW_TTL_MS = 15 * 60 * 1000

/** `[start, end)` — `end` is the `sinceMs` the connector was called with. */
export type FillWindow = { start: number; end: number }

export type WindowRead = (
  sinceMs: number,
) => Promise<{ fills?: AccountFill[]; reason?: string }>

export type WindowWalk = {
  /** Every fill read, deduplicated. */
  fills: AccountFill[]
  evidence?: VenueCloseEvidence
  /** The windows read successfully, newest first. */
  windows: FillWindow[]
  notok?: boolean
  reason?: string
}

/**
 * The fills of one read, or why they cannot be used (spec `534` §2.5). `cut` is
 * the connector's own word that trades are missing; a connector that does not
 * say cannot be trusted to have listed them all, so that is a reason too.
 */
export const readOfWindow = (
  answer: (BaseReturn<AccountFill[]> & { cut?: boolean }) | undefined,
): { fills?: AccountFill[]; cut?: string; reason?: string } =>
  answer?.status !== StatusEnum.ok || !answer.data
    ? { reason: `read failed: ${answer?.reason ?? 'no answer'}` }
    : {
        fills: answer.data,
        ...(answer.cut === false
          ? {}
          : {
              cut: answer.cut
                ? 'the list was cut short'
                : 'the connector does not say whether the list is whole',
            }),
      }

/**
 * Where the walk goes on after the last 7 days were read at `nowMs`. On the
 * hour, so deals settled together ask for the same windows, and an hour or two
 * into what was read, so nothing falls between the two.
 */
export const olderWindowsEnd = (nowMs: number) =>
  Math.floor((nowMs - WEEK_MS) / HOUR_MS) * HOUR_MS + 2 * HOUR_MS

/** Whole older windows, shared by the deals of an account and symbol. */
export class FillWindowCache {
  private kept = new Map<string, { at: number; fills: AccountFill[] }>()

  async read(
    key: string,
    load: () => Promise<{ fills?: AccountFill[]; reason?: string }>,
  ): Promise<{ fills?: AccountFill[]; reason?: string }> {
    for (const [k, v] of this.kept) {
      if (Date.now() - v.at >= FILL_WINDOW_TTL_MS) this.kept.delete(k)
    }
    const hit = this.kept.get(key)
    if (hit) return { fills: hit.fills }
    const got = await load()
    if (got.fills) this.kept.set(key, { at: Date.now(), fills: got.fills })
    return got
  }

  clear() {
    this.kept.clear()
  }
}

/** The one the bots of this process share. */
export const olderFillWindows = new FillWindowCache()

const iso = (ms: number) => new Date(ms).toISOString()

export const windowsLabel = (windows: FillWindow[]): string =>
  windows.map((w) => `${iso(w.start)}..${iso(w.end)}`).join(', ')

const fillKey = (f: AccountFill) =>
  f.fillId
    ? `id:${f.fillId}`
    : `${f.orderId}/${f.timestamp}/${f.price}/${f.quantity}`

/**
 * The time of the deal's earliest take-profit order the venue refused
 * (`typeOrder: dealTP`, `orderId: "-1"`). A refused reduce-only TP means the
 * position was already gone, so the close is older than this.
 */
export const firstRefusedTpMs = (
  orders: {
    typeOrder?: string
    orderId?: string | number
    transactTime?: number
    updateTime?: number
    _id?: { getTimestamp?: () => Date }
  }[],
): number | undefined => {
  let min: number | undefined
  for (const o of orders) {
    if (o.typeOrder !== 'dealTP' || `${o.orderId}` !== '-1') continue
    const t = +(
      o.transactTime ||
      o.updateTime ||
      o._id?.getTimestamp?.()?.getTime() ||
      0
    )
    if (t > 0 && (min === undefined || t < min)) min = t
  }
  return min
}

export const walkFillWindows = async (p: {
  anchorMs: number
  createTimeMs: number
  nowMs: number
  symbol: string
  closeSide: 'BUY' | 'SELL'
  dealQty: number
  readWindow: WindowRead
  /** How far back to look; what Binance keeps when not given. */
  historyMs?: number
  /** A newer window already read, which did not cover the deal. */
  seed?: { fills: AccountFill[]; window: FillWindow }
  /**
   * Prices the deal from all fills read so far. `stop`: do not look further,
   * the close cannot be priced, and why.
   */
  price?: (
    fills: AccountFill[],
  ) => Promise<{ evidence?: VenueCloseEvidence; stop?: string }>
}): Promise<WindowWalk> => {
  const historyFloor = p.nowMs - (p.historyMs ?? BINANCE_HISTORY_MS)
  const merged = new Map<string, AccountFill>()
  for (const f of p.seed?.fills ?? []) merged.set(fillKey(f), f)
  const windows: FillWindow[] = p.seed ? [p.seed.window] : []
  const price =
    p.price ??
    (async (fills: AccountFill[]) => ({
      stop: undefined,
      evidence: venueCloseEvidence(fills, {
        symbol: p.symbol,
        closeSide: p.closeSide,
        sinceMs: p.createTimeMs,
        dealQty: p.dealQty,
      }),
    }))
  let end = Math.min(p.anchorMs, p.nowMs)
  for (;;) {
    const start = end - WEEK_MS
    if (start < historyFloor) break
    const got = await p.readWindow(end)
    if (!got.fills) {
      return {
        fills: [...merged.values()],
        windows,
        notok: true,
        reason: `${got.reason} (window ${iso(start)}..${iso(end)}; searched before it: ${
          windowsLabel(windows) || 'none'
        })`,
      }
    }
    windows.push({ start, end })
    for (const f of got.fills) merged.set(fillKey(f), f)
    const fills = [...merged.values()]
    const { evidence, stop } = await price(fills)
    if (stop) return { fills, windows, reason: stop }
    if (evidence) return { fills, evidence, windows }
    if (start <= p.createTimeMs) break
    end = start
  }
  return { fills: [...merged.values()], windows }
}
