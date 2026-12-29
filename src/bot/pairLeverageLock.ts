/**
 * Spec 521 §4.6 — one leverage decision at a time per account and contract.
 *
 * Two bots may open on one contract at the same moment, in different worker
 * processes. Each would see it free and set its own leverage, and the second
 * change would land under the first bot's deal. The lock is held from the
 * decision until the deal is saved, when the next bot can see it.
 *
 * It never stops trading: a store that does not answer, or a holder that takes
 * too long, means going on without it.
 */
import { randomUUID } from 'crypto'
import RedisClient from '../db/redis'
import logger from '../utils/logger'
import type { FundingLockStore } from './fundingLock'

/** Longer than a deal takes to be saved; a dead process frees it by itself. */
export const PAIR_LEVERAGE_LOCK_TTL_MS = 30_000
/** Longest a new deal waits for another one on the same contract. */
export const PAIR_LEVERAGE_LOCK_WAIT_MS = 10_000

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export class PairLeverageLock {
  private static _instance: PairLeverageLock | null = null
  static getInstance(): PairLeverageLock {
    if (!PairLeverageLock._instance) {
      PairLeverageLock._instance = new PairLeverageLock()
    }
    return PairLeverageLock._instance
  }

  private store: FundingLockStore | null = null
  ttlMs = PAIR_LEVERAGE_LOCK_TTL_MS
  waitMs = PAIR_LEVERAGE_LOCK_WAIT_MS

  /** Tests: an in-memory store instead of Redis. */
  setStore(store: FundingLockStore | null) {
    this.store = store
  }

  key(exchangeUUID: string, symbol: string) {
    return `gainium:pairLeverage:${exchangeUUID}:${symbol}`
  }

  /**
   * @returns the release function, safe to call twice; `null` when the lock was
   * not taken and the caller goes on without it. Never throws.
   */
  async acquire(
    exchangeUUID: string,
    symbol: string,
  ): Promise<(() => Promise<void>) | null> {
    try {
      return await this.take(exchangeUUID, symbol)
    } catch (e) {
      logger.error(
        `Pair leverage lock | ${symbol}: ${(e as Error)?.message ?? e}`,
      )
      return null
    }
  }

  private async connect(): Promise<FundingLockStore | null> {
    let timer: NodeJS.Timeout | undefined
    try {
      // Connecting to Redis retries for as long as it is down.
      return await Promise.race([
        RedisClient.getInstance(),
        new Promise<null>((r) => {
          timer = setTimeout(() => r(null), this.waitMs)
        }),
      ])
    } finally {
      clearTimeout(timer)
    }
  }

  private async take(
    exchangeUUID: string,
    symbol: string,
  ): Promise<(() => Promise<void>) | null> {
    const key = this.key(exchangeUUID, symbol)
    const token = randomUUID()
    const deadline = Date.now() + this.waitMs
    const store = this.store ?? (await this.connect())
    if (!store) {
      return null
    }
    let delay = 25
    for (;;) {
      const took = await store.setNxPx(key, token, this.ttlMs)
      if (took === undefined) {
        return null
      }
      if (took) {
        break
      }
      if (Date.now() >= deadline) {
        return null
      }
      await sleep(delay)
      delay = Math.min(delay * 2, 250)
    }
    let released = false
    return async () => {
      if (!released) {
        released = true
        await store.delIfValue(key, token)
      }
    }
  }
}
