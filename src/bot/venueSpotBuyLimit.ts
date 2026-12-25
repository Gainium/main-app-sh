import { StatusEnum } from '../../types'
import type { BaseReturn, VenueAccount } from '../../types'

export type VenueAccountReader = {
  getVenueAccount(
    symbol: string,
    side: string,
  ): Promise<BaseReturn<VenueAccount>>
}

type Answer = {
  startedAt: number
  doneAt: number
  value: number | null
  pending?: Promise<number | null>
}

const wait = (ms: number) =>
  new Promise<null>((resolve) => setTimeout(() => resolve(null), ms).unref())

/**
 * Spec 489. What the venue lets an account spend on a spot buy without
 * borrowing, in the quote asset. `null` is "unknown", never zero.
 *
 * Shared by every bot of the process because one read costs the venue several
 * requests, and one balance change reaches every bot of the account at once.
 */
export class VenueSpotBuyLimit {
  private static _instance: VenueSpotBuyLimit | null = null
  static getInstance(): VenueSpotBuyLimit {
    if (!VenueSpotBuyLimit._instance) {
      VenueSpotBuyLimit._instance = new VenueSpotBuyLimit()
    }
    return VenueSpotBuyLimit._instance
  }

  /** How long an answer stays good for, counted from its arrival. */
  ttlMs = 15_000
  /** Past this the venue has not answered: an order may be waiting on it. */
  timeoutMs = 10_000
  private answers = new Map<string, Answer>()

  /**
   * @param notBefore Only an answer asked for at or after this time will do.
   * A newer one is never fetched early: the caller waits for the older one to
   * expire, so a busy account cannot turn into a stream of reads.
   */
  async read(
    venue: VenueAccountReader,
    account: string,
    symbol: string,
    notBefore = 0,
  ): Promise<number | null> {
    const key = `${account}@${symbol}`
    for (;;) {
      const last = this.answers.get(key)
      if (last?.pending) {
        await last.pending
      }
      const left = last ? last.doneAt + this.ttlMs - Date.now() : 0
      if (!last || left <= 0) {
        // Another waiter may have asked again while this one was waiting.
        if (this.answers.get(key) === last) {
          this.ask(venue, key, symbol)
        }
        continue
      }
      if (last.startedAt >= notBefore || last.value === null) {
        return last.value
      }
      await wait(left)
    }
  }

  /** Forget every answer. */
  reset() {
    this.answers.clear()
  }

  private ask(venue: VenueAccountReader, key: string, symbol: string) {
    const now = Date.now()
    for (const [k, a] of this.answers) {
      if (!a.pending && a.doneAt + this.ttlMs <= now) {
        this.answers.delete(k)
      }
    }
    const answer: Answer = { startedAt: now, doneAt: 0, value: null }
    answer.pending = Promise.race([
      this.fetch(venue, symbol),
      wait(this.timeoutMs),
    ]).then((value) => {
      answer.value = value
      answer.doneAt = Date.now()
      answer.pending = undefined
      return value
    })
    this.answers.set(key, answer)
  }

  private async fetch(
    venue: VenueAccountReader,
    symbol: string,
  ): Promise<number | null> {
    try {
      const res = await venue.getVenueAccount(symbol, 'BUY')
      const raw =
        res?.status === StatusEnum.ok
          ? res.data?.spotLimit?.spotMaxTradeAmount
          : null
      // `Number('')` is 0, and 0 is a real answer here.
      if (raw === null || raw === undefined || `${raw}`.trim() === '') {
        return null
      }
      const value = Number(raw)
      return Number.isFinite(value) && value >= 0 ? value : null
    } catch {
      return null
    }
  }
}
