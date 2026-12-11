/**
 * Counts calls that are still running, so another step can wait for them to
 * finish before it starts. Spec `416`: a settings reload waits for a deal that
 * is being opened to finish placing its orders.
 */
export class InFlightWork {
  private running = 0
  private waiters: Array<() => void> = []

  get size() {
    return this.running
  }

  async run<T>(work: () => Promise<T> | T): Promise<T> {
    this.running += 1
    try {
      return await work()
    } finally {
      this.running -= 1
      if (this.running === 0) {
        const waiters = this.waiters
        this.waiters = []
        waiters.forEach((w) => w())
      }
    }
  }

  /**
   * Resolves `true` once nothing is running, or `false` when `maxMs` passes
   * first. The cap keeps a call that never returns from blocking the waiter
   * for good.
   */
  settled(maxMs: number): Promise<boolean> {
    if (this.running === 0) {
      return Promise.resolve(true)
    }
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer)
        resolve(true)
      }
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== done)
        resolve(false)
      }, maxMs)
      this.waiters.push(done)
    })
  }
}

/**
 * Method decorator: the call counts in `this[field]` (an {@link InFlightWork})
 * from the moment it is made until it returns. Put it ABOVE an `@IdMute` so a
 * call still queued on its lock is counted too.
 */
export function TrackInFlight(field: string) {
  return (
    _target: unknown,
    _propertyKey: PropertyKey,
    descriptor: PropertyDescriptor,
  ) => {
    const fn = descriptor.value
    descriptor.value = function (this: Record<string, unknown>, ...args: unknown[]) {
      const work = this[field]
      if (!(work instanceof InFlightWork)) {
        return fn.apply(this, args)
      }
      return work.run(() => fn.apply(this, args))
    }
    return descriptor
  }
}
