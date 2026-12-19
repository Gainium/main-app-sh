/**
 * One user's events for one channel (spec 452 §3.3–3.5): batched, spaced and
 * retried, so a burst arrives as one message and a server that is down costs
 * nothing but its own channel's messages.
 */
import { countForOneMessage, type AlertEvent } from './events'
import type { SendResult } from './telegram'

export const RETRY_DELAYS_MS = [5_000, 30_000, 120_000]
/** Events kept while a channel cannot send; the oldest go first. */
export const MAX_WAITING = 200

export type ChannelQueueDeps = {
  send: (events: AlertEvent[]) => Promise<SendResult>
  /** Called after every attempt: null when it went through. */
  onResult: (reason: string | null) => void | Promise<void>
  minIntervalMs: number
  sleep?: (ms: number) => Promise<unknown>
  now?: () => number
}

export class ChannelQueue {
  private waiting: AlertEvent[] = []
  private running = false
  private lastSentAt = 0
  private readonly sleep: (ms: number) => Promise<unknown>
  private readonly now: () => number

  constructor(private deps: ChannelQueueDeps) {
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    this.now = deps.now ?? Date.now
  }

  add(event: AlertEvent): Promise<void> {
    this.waiting.push(event)
    if (this.waiting.length > MAX_WAITING) this.waiting.shift()
    return this.run()
  }

  private async run() {
    if (this.running) return
    this.running = true
    try {
      while (this.waiting.length) {
        const wait = this.lastSentAt + this.deps.minIntervalMs - this.now()
        if (wait > 0) await this.sleep(wait)
        const batch = this.waiting.splice(
          0,
          countForOneMessage(this.waiting, this.now()),
        )
        await this.deliver(batch)
      }
    } finally {
      this.running = false
    }
  }

  private async deliver(batch: AlertEvent[]) {
    for (let attempt = 0; ; attempt++) {
      const res = await this.deps.send(batch).catch(
        (): SendResult => ({
          ok: false,
          reason: 'The message could not be sent.',
          retryable: true,
        }),
      )
      this.lastSentAt = this.now()
      await Promise.resolve(
        this.deps.onResult(res.ok ? null : res.reason),
      ).catch(() => undefined)
      if (res.ok || !res.retryable || attempt >= RETRY_DELAYS_MS.length) return
      await this.sleep(
        Math.max(RETRY_DELAYS_MS[attempt], res.retryAfterMs ?? 0),
      )
    }
  }
}
