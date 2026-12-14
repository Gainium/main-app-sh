/**
 * A first-in, first-out queue whose items are handled one at a time.
 *
 * Replaces the self-recursive drain the balance stream used (`await next()`
 * calling the drain again). That shape had two ways to grow without bound:
 *
 * - while messages kept arriving, every handled message's async frame stayed
 *   suspended, waiting on the next one, so each message's closure (the user
 *   document, the parsed balances) was kept alive until the queue next ran
 *   empty;
 * - a handler that threw left the lock taken, so nothing was ever handled
 *   again and every later message piled up in the array.
 *
 * Here one loop drains the queue: a handled item is released as soon as its
 * handler returns, and a throwing handler is reported and skipped, so the
 * lock is always given back.
 */
export type SerialQueueOptions<T> = {
  handle: (item: T) => Promise<unknown> | unknown
  onError?: (item: T, error: unknown) => void
  /**
   * Called when the backlog first reaches `warnAt`, then each time it doubles
   * from there. A growing backlog means items arrive faster than they are
   * handled, and its memory grows with it.
   */
  onBacklog?: (size: number) => void
  warnAt?: number
}

export const createSerialQueue = <T>(opts: SerialQueueOptions<T>) => {
  const items: T[] = []
  let running = false
  const warnAt = opts.warnAt ?? 10000
  let nextWarn = warnAt

  const drain = async () => {
    if (running) {
      return
    }
    running = true
    try {
      while (items.length > 0) {
        const item = items.shift() as T
        try {
          await opts.handle(item)
        } catch (e) {
          opts.onError?.(item, e)
        }
      }
    } finally {
      running = false
      nextWarn = warnAt
    }
  }

  return {
    /** Queue an item; resolves once the queue has run empty (or at once when another call is already draining it). */
    push: (item: T) => {
      items.push(item)
      if (items.length >= nextWarn) {
        opts.onBacklog?.(items.length)
        nextWarn *= 2
      }
      return drain()
    },
    size: () => items.length,
    isRunning: () => running,
  }
}
