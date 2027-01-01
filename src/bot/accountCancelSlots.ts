/**
 * Spec 539 — how many DCA orders one exchange account cancels at once.
 *
 * Several deals of an account can stop out in the same second, in different
 * worker processes, and the venue counts their cancels together. So the places
 * are Redis keys: a token lock like `PairLeverageLock`, with several holders.
 *
 * It never stops a close: without Redis the places are kept inside the process,
 * and a cancel that waited too long goes without one.
 */
import { randomUUID } from 'crypto'
import RedisClient from '../db/redis'
import logger from '../utils/logger'
import { MemoryFundingLockStore, type FundingLockStore } from './fundingLock'

type SlotStore = Pick<FundingLockStore, 'setNxPx' | 'delIfValue'>

/** Cancels one account has open at once. */
export const ACCOUNT_CANCEL_SLOTS = 4
/**
 * A place is not handed on sooner than this after it was taken. 4 places twice a
 * second is 8 cancels a second, under the 10 the venues allow an account.
 */
export const CANCEL_SLOT_MIN_HOLD_MS = 500
/** Longer than a slow cancel takes; a dead process frees its places by itself. */
export const CANCEL_SLOT_TTL_MS = 15_000
/** Longest a cancel waits for a place. */
export const CANCEL_SLOT_WAIT_MS = 10_000
/** Longest Redis may take to answer. */
const STORE_TIMEOUT_MS = 500
const POLL_MS = 50

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** `undefined` when `p` failed or did not answer in time. */
const answer = async <T>(p: Promise<T>): Promise<T | undefined> => {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      p,
      new Promise<undefined>((r) => {
        timer = setTimeout(() => r(undefined), STORE_TIMEOUT_MS)
      }),
    ])
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

export class AccountCancelSlots {
  private static _instance: AccountCancelSlots | null = null
  static getInstance(): AccountCancelSlots {
    if (!AccountCancelSlots._instance) {
      AccountCancelSlots._instance = new AccountCancelSlots()
    }
    return AccountCancelSlots._instance
  }

  private store: SlotStore | null = null
  private local = new MemoryFundingLockStore()

  /** Tests: another store instead of Redis. */
  setStore(store: SlotStore | null) {
    this.store = store
  }

  key(exchangeUUID: string, slot: number) {
    return `gainium:cancelSlot:${exchangeUUID}:${slot}`
  }

  /** @returns the release function, safe to call twice. Never throws. */
  async acquire(exchangeUUID: string): Promise<() => void> {
    const token = randomUUID()
    const deadline = Date.now() + CANCEL_SLOT_WAIT_MS
    let store: SlotStore =
      this.store ?? (await answer(RedisClient.getInstance())) ?? this.local
    while (Date.now() < deadline) {
      for (let slot = 0; slot < ACCOUNT_CANCEL_SLOTS; slot++) {
        const key = this.key(exchangeUUID, slot)
        const takenAt = Date.now()
        const took = await this.take(store, key, token)
        if (took === undefined) {
          store = this.local
          break
        }
        if (took) {
          return this.releaser(store, key, token, takenAt)
        }
      }
      await sleep(POLL_MS)
    }
    logger.warn(
      `Cancel slots | no place on ${exchangeUUID} in ${CANCEL_SLOT_WAIT_MS} ms, going without`,
    )
    return () => undefined
  }

  /** `undefined` when the store does not work. */
  private async take(store: SlotStore, key: string, token: string) {
    // In an async function, so a store that throws at once is a failed answer.
    const asked = (async () =>
      await store.setNxPx(key, token, CANCEL_SLOT_TTL_MS))()
    const took = await answer(asked)
    if (took === undefined) {
      // Taken after we stopped waiting: nobody would give it back.
      asked
        .then((late) => (late ? store.delIfValue(key, token) : undefined))
        .catch(() => undefined)
    }
    return took
  }

  private releaser(
    store: SlotStore,
    key: string,
    token: string,
    takenAt: number,
  ) {
    let released = false
    return () => {
      if (released) return
      released = true
      const held = Date.now() - takenAt
      void sleep(Math.max(0, CANCEL_SLOT_MIN_HOLD_MS - held))
        .then(() => store.delIfValue(key, token))
        // It lapses by itself.
        .catch(() => undefined)
    }
  }
}
