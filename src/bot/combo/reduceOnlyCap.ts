import RedisClient from '../../db/redis'
import logger from '../../utils/logger'

/**
 * Spec `408`. A venue's cap on resting reduce-only orders per instrument.
 *
 * OKX refuses the next reduce-only order once an instrument has a fixed
 * number of them resting (`The number of <instId> reduce-only orders reached
 * the upper limit of 150. Cancel some orders to proceed.`). A combo minigrid
 * with more closing levels than that sends them all; the venue keeps the ones
 * that arrived first and refuses the rest, including, on every fill, the
 * paired exit nearest the price.
 *
 * The cap is not in the venue's instrument data, so it is learned from the
 * venue's own refusal and kept in Redis (a venue rule, shared by every bot on
 * the instrument, kept across restarts). Fail-open: no reading means no cap.
 */

const logPrefix = 'ReduceOnlyCap |'
const TTL_S = 30 * 24 * 60 * 60

const capPattern = /reduce-only orders reached the upper limit of (\d+)/i

/** The cap a venue refusal states, or `null` when the text is not one. */
export const reduceOnlyCapFromReason = (text: string): number | null => {
  const m = capPattern.exec(`${text ?? ''}`)
  const n = m ? Number(m[1]) : NaN
  return Number.isInteger(n) && n > 0 ? n : null
}

const keyOf = (exchange: string, symbol: string) =>
  `roc:${exchange}:${symbol}`

export class ReduceOnlyCap {
  static async record(
    exchange: string,
    symbol: string,
    cap: number,
  ): Promise<void> {
    try {
      const redis = await RedisClient.getInstance()
      await redis.set(keyOf(exchange, symbol), `${cap}`, TTL_S)
    } catch (e) {
      logger.error(
        `${logPrefix} record ${exchange} ${symbol} error: ${(e as Error)?.message ?? e}`,
      )
    }
  }

  static async get(exchange: string, symbol: string): Promise<number | null> {
    try {
      const redis = await RedisClient.getInstance()
      const n = Number(await redis.get(keyOf(exchange, symbol)))
      return Number.isInteger(n) && n > 0 ? n : null
    } catch (e) {
      logger.error(
        `${logPrefix} get ${exchange} ${symbol} error: ${(e as Error)?.message ?? e}`,
      )
      return null
    }
  }
}

export type CapLevel = { id: string; price: number }

/**
 * Spec `408` §4. Which closing grid levels rest under the cap.
 *
 * `room` is the cap less every other reduce-only order of the instrument
 * (resting orders that are not this deal's closing grid levels, and non-grid
 * closing orders about to be sent). Closing levels fill it nearest the price
 * first: a long closes upward (lowest sell first), a short downward (highest
 * buy first).
 *
 * - a pending level inside the room is sent; when the book is full, the
 *   farthest cancellable resting level is cancelled to make its slot;
 * - a pending level outside the room is held (not sent);
 * - a resting level is never cancelled unless a nearer pending level takes
 *   its slot, so the number of resting orders never rises above where it was
 *   and a book within the cap is not touched.
 */
export const planReduceOnlyCap = ({
  resting,
  pending,
  room,
  isLong,
}: {
  /** Resting closing grid levels; `cancellable` false for a part-filled one. */
  resting: (CapLevel & { cancellable: boolean })[]
  pending: CapLevel[]
  room: number
  isLong: boolean
}): { hold: string[]; cancel: string[] } => {
  const slots = Math.max(0, Math.floor(room))
  if (!pending.length || resting.length + pending.length <= slots) {
    return { hold: [], cancel: [] }
  }
  const nearer = (a: CapLevel, b: CapLevel) =>
    isLong ? a.price - b.price : b.price - a.price
  // A part-filled level cannot be cancelled here: it keeps its slot first.
  const fixed = resting.filter((r) => !r.cancellable)
  const candidates = [
    ...resting.filter((r) => r.cancellable).map((r) => ({ ...r, rest: true })),
    ...pending.map((p) => ({ ...p, rest: false })),
  ].sort(nearer)
  const kept = new Set(
    candidates
      .slice(0, Math.max(0, slots - fixed.length))
      .map((c) => `${c.rest}:${c.id}`),
  )
  const keptPending = pending
    .filter((p) => kept.has(`false:${p.id}`))
    .sort(nearer)
  const freeSlots = Math.max(0, slots - resting.length)
  const evictable = resting
    .filter((r) => r.cancellable && !kept.has(`true:${r.id}`))
    .sort((a, b) => nearer(b, a))
  const need = Math.max(0, keptPending.length - freeSlots)
  const cancel = evictable.slice(0, need)
  // Not enough to evict (the book is over the cap already): the farthest
  // kept pending levels wait as well.
  const sendable = keptPending.slice(0, freeSlots + cancel.length)
  const send = new Set(sendable.map((p) => p.id))
  return {
    hold: pending.filter((p) => !send.has(p.id)).map((p) => p.id),
    cancel: cancel.map((r) => r.id),
  }
}
