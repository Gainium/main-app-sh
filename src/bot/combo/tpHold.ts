import RedisClient from '../../db/redis'
import logger from '../../utils/logger'
import { comboPriceForTarget, type ComboTpSolveInput } from './tpSolve'

/**
 * Closing grid levels past a combo deal's take profit.
 *
 * The take profit closes the whole deal, so a level past it never trades. It
 * only makes the close slower (every resting order is cancelled first) and
 * counts against the venue's open-order caps. These are the pure parts of
 * keeping such levels off the book; the I/O lives in `comboHelper`.
 */

export interface TpHoldLevel {
  price: number
  qty: number
}

/** Levels past the reach that are still sent, and that are never pulled. */
const SEND_PAST = 1
const KEEP_PAST = 2

/** Resting orders one pass may cancel. */
export const TP_HOLD_MAX_CANCELS = 20

/**
 * The furthest price the deal can get to before its take profit closes it.
 *
 * Every closing level that fills on the way shrinks the position and moves the
 * take profit away, so the levels are walked outwards, each one filling, until
 * the take profit comes before the next. `null` when nothing bounds it: no
 * take profit price, or the levels sell the whole position first.
 *
 * A fill's grid profit goes into both the balances and `profit`, which cancel
 * in the equation, so only the balances move here. The usage is left alone: a
 * fill can only lower it, which brings the take profit closer, so the reach
 * errs towards keeping a level.
 */
export function comboTpReach(
  input: ComboTpSolveInput,
  target: number,
  closingLevels: TpHoldLevel[],
): number | null {
  const valid = (p: number | null): p is number =>
    p !== null && Number.isFinite(p) && p > 0
  const held = (i: ComboTpSolveInput) =>
    i.isLong
      ? i.currentBalances.base
      : i.initialBalances.base - i.currentBalances.base
  const mult = input.isLong ? 1 : -1
  const state: ComboTpSolveInput = {
    ...input,
    currentBalances: { ...input.currentBalances },
  }
  if (!(held(state) > 0) || !(target > 0)) {
    return null
  }
  let price = comboPriceForTarget(state, target)
  if (!valid(price)) {
    return null
  }
  const ordered = closingLevels
    .filter((l) => l.price > 0 && l.qty > 0)
    .sort((a, b) => (a.price - b.price) * mult)
  for (const level of ordered) {
    if ((level.price - price) * mult >= 0) {
      break
    }
    state.currentBalances.base -= level.qty * mult
    state.currentBalances.quote += level.qty * level.price * mult
    state.fullFee +=
      level.qty * (state.profitBase ? 1 : level.price) * state.fee
    if (!(held(state) > 0)) {
      return null
    }
    const next = comboPriceForTarget(state, target)
    if (!valid(next)) {
      return null
    }
    price = next
  }
  return price
}

export interface TpHoldLimits {
  /** Furthest price a closing level may be sent at. */
  send: number
  /** Furthest price a resting closing level is left alone at. */
  keep: number
}

/**
 * Where sending and pulling stop. The gap between the two keeps a small move
 * of the take profit from cancelling an order and sending it again. `null`
 * when no level is far enough out to hold.
 */
export function tpHoldLimits(
  isLong: boolean,
  reach: number | null,
  prices: number[],
): TpHoldLimits | null {
  if (reach === null) {
    return null
  }
  const mult = isLong ? 1 : -1
  const past = [...new Set(prices)]
    .filter((p) => (p - reach) * mult > 0)
    .sort((a, b) => (a - b) * mult)
  if (past.length <= SEND_PAST) {
    return null
  }
  return {
    send: past[SEND_PAST - 1],
    keep: past[Math.min(KEEP_PAST, past.length) - 1],
  }
}

export const isPastLimit = (
  isLong: boolean,
  price: number,
  limit: number,
): boolean => (isLong ? price > limit : price < limit)

const KEY = 'combo-tp-hold'
const OLD_DEALS_JOIN_MS = 7 * 24 * 60 * 60 * 1000
const READ_EVERY_MS = 60 * 1000

let since: number | null = null
let readAt = 0

/**
 * When holding first ran here, or `null` while it is off or not known yet. The
 * first reader writes it, so a new install starts by itself; `off` is the
 * stop. While Redis does not answer the last known value stands, so an outage
 * does not send every held level and pull them again.
 */
async function holdSince(now: number): Promise<number | null> {
  if (now - readAt < READ_EVERY_MS) {
    return since
  }
  readAt = now
  try {
    const redis = await RedisClient.getInstance()
    let value = await redis.get(KEY)
    if (!value) {
      await redis.setNx(KEY, `${since ?? now}`, 10 * 365 * 24 * 60 * 60)
      value = await redis.get(KEY)
    }
    if (value) {
      const n = Number(value)
      since = Number.isFinite(n) && n > 0 ? n : null
    }
  } catch (e) {
    logger.error(`ComboTpHold | read error: ${(e as Error)?.message ?? e}`)
  }
  return since
}

/** Deals opened since the start are in; older ones join after a week. */
export const dealJoinsTpHold = (
  createTime: number | undefined,
  start: number | null,
  now: number,
): boolean =>
  start !== null &&
  ((createTime ?? 0) >= start || now - start >= OLD_DEALS_JOIN_MS)

export const tpHoldOnFor = async (
  createTime: number | undefined,
  now = Date.now(),
): Promise<boolean> => dealJoinsTpHold(createTime, await holdSince(now), now)
