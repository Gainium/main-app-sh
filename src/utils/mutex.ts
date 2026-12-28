import logger from './logger'

const logPrefix = '[IdMutex]'

export function getFixedArray<T>(length: number): T[] {
  const array = new Array<T>()

  array.push = function (...items: T[]): number {
    if (items.length >= length) {
      items.splice(0, items.length - length)
    }

    if (this.length >= length) {
      this.pop()
    }

    return Array.prototype.push.apply(this, items)
  }

  return array
}

/** One id's lock. A caller gets the entry it holds, see {@link IdMutex.release}. */
export type HeldLock = {
  queue: Array<(held: HeldLock) => void>
  locked: boolean
  current: number
  /** Cleared, but whoever was waiting is still served in turn. */
  detached?: boolean
}

export class IdMutex {
  private lockMap: Map<string, HeldLock> = new Map()
  private lockTimers: Map<string, NodeJS.Timeout> = new Map()

  constructor(
    private concurrently?: number,
    private lockTimeout?: number,
  ) {}

  private startLockTimer(id: string) {
    if (!this.lockTimeout) return
    this.clearLockTimer(id)
    this.lockTimers.set(
      id,
      setTimeout(() => {
        logger.warn(
          `${logPrefix} lock timeout (${this.lockTimeout}ms) expired for id="${id}", force-releasing`,
        )
        this.lockTimers.delete(id)
        this.release(id)
      }, this.lockTimeout),
    )
  }

  private clearLockTimer(id: string) {
    const timer = this.lockTimers.get(id)
    if (timer) {
      clearTimeout(timer)
      this.lockTimers.delete(id)
    }
  }

  lock(id: string, limit?: number): Promise<HeldLock> {
    return new Promise((resolve) => {
      if (this.lockMap.get(id)?.locked) {
        this.lockMap.get(id)?.queue.push(resolve)
      } else {
        const get: HeldLock = this.lockMap.get(id) ?? {
          queue: limit ? getFixedArray(limit) : [],
          locked: true,
          current: 0,
        }
        this.lockMap.set(id, get)
        if (this.concurrently) {
          get.current += 1
        }
        get.locked = this.concurrently ? get.current >= this.concurrently : true
        this.startLockTimer(id)
        resolve(get)
      }
    })
  }

  /**
   * `held` is what `lock` resolved with. After a `clear` the id may already be
   * locked by someone else; with `held` a late release leaves that newer lock
   * alone. Spec `504` §4.
   */
  release(id: string, held?: HeldLock) {
    if (held && this.lockMap.get(id) !== held) {
      if (held.detached) {
        held.queue.shift()?.(held)
      }
      return
    }
    this.clearLockTimer(id)
    const get = this.lockMap.get(id)
    const resolve = get?.queue.shift()
    if (get && this.concurrently && !resolve) {
      get.current -= 1
      get.locked = get.current >= this.concurrently
    }
    if (resolve) {
      this.startLockTimer(id)
      resolve(get as HeldLock)
    } else {
      if (
        !this.concurrently ||
        (this.concurrently && (get?.current ?? 0) <= 0)
      ) {
        this.lockMap.delete(id)
      }
    }
  }

  /**
   * Forget every lock whose id contains `id`. Calls still waiting on them never
   * run, except those waiting on `keepWaiting`: they are served one by one as
   * their holder releases, while a new call on that id starts a fresh lock, so
   * a holder that never returns cannot block it. Spec `504` §4.2.
   */
  clear(id?: string, keepWaiting?: string) {
    if (id) {
      for (const [k, entry] of this.lockMap) {
        if (k.includes(id)) {
          entry.detached = k === keepWaiting
          this.clearLockTimer(k)
          this.lockMap.delete(k)
        }
      }
    } else {
      for (const k of this.lockTimers.keys()) {
        this.clearLockTimer(k)
      }
      this.lockMap = new Map()
    }
  }

  get(id: string) {
    return this.lockMap.get(id)?.queue?.length || 0
  }

  get allKeys() {
    return this.lockMap.keys()
  }
}

export function IdMute(
  mutex: IdMutex,
  getId: (...args: any[]) => string,
  limit?: number,
) {
  return (
    _target: unknown,
    _propertyKey: PropertyKey,
    descriptor: PropertyDescriptor,
  ) => {
    const fn = descriptor.value
    descriptor.value = function (...args: unknown[]) {
      const id = getId(...args)
      let held: HeldLock
      return mutex
        .lock(id, limit)
        .then((lock) => {
          held = lock
          return fn.apply(this, args)
        })
        .then((res) => {
          mutex.release(id, held)
          return res
        })
        .catch((e) => {
          mutex.release(id, held)
          throw e
        })
    }
  }
}
