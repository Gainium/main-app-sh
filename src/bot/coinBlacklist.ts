/**
 * Spec 404 §4 — the user's coin blacklist as the bot engine reads it.
 *
 * One Mongo read per user per {@link COIN_BLACKLIST_TTL_MS} per process: an
 * edit reaches every worker within that window without any pub/sub. When a
 * read fails the last value read is kept; with none, nothing is blacklisted
 * (the same outage stops deal creation anyway) and the caller logs it.
 */
import { coinListsDb } from '../db/dbInit'
import { StatusEnum } from '../../types'

export const COIN_BLACKLIST_TTL_MS = 30_000

/**
 * The coin a base asset stands for, ignoring a contract size multiplier:
 * futures list PEPE as `1000PEPE`, `1MBABYDOGE` or `SHIB1000`. Blacklisting
 * PEPE must also cover those contracts.
 */
export const coinKey = (asset: string) =>
  `${asset ?? ''}`
    .toUpperCase()
    .replace(/^(?:10{2,}|1M)(?=[A-Z][A-Z0-9]+$)/, '')
    .replace(/([A-Z]{2})10{2,}$/, '$1')

type Entry = { at: number; coins: Set<string> }

export class CoinBlacklist {
  private static _instance: CoinBlacklist | null = null

  static getInstance(): CoinBlacklist {
    if (!CoinBlacklist._instance) {
      CoinBlacklist._instance = new CoinBlacklist()
    }
    return CoinBlacklist._instance
  }

  private cache = new Map<string, Entry>()
  private inflight = new Map<string, Promise<Set<string> | null>>()

  /** Test seam: replace the reader. */
  reader: (userId: string) => Promise<Set<string> | null> = async (userId) => {
    const res = await coinListsDb.readData<{ coins?: { asset: string }[] }>(
      { userId, role: 'blacklist' },
      { 'coins.asset': 1 },
      { lean: true },
    )
    if (res.status !== StatusEnum.ok) {
      return null
    }
    return new Set(
      (res.data.result?.coins ?? [])
        .map((c) => coinKey(`${c?.asset ?? ''}`))
        .filter(Boolean),
    )
  }

  now: () => number = () => Date.now()

  /** Drop a user's cached blacklist (this process only). */
  forget(userId: string) {
    this.cache.delete(userId)
  }

  /** The user's blacklisted coins; `null` when it could never be read. */
  async get(userId: string): Promise<Set<string> | null> {
    const hit = this.cache.get(userId)
    if (hit && this.now() - hit.at < COIN_BLACKLIST_TTL_MS) {
      return hit.coins
    }
    let p = this.inflight.get(userId)
    if (!p) {
      p = this.reader(userId)
        .catch(() => null)
        .finally(() => this.inflight.delete(userId))
      this.inflight.set(userId, p)
    }
    const coins = await p
    if (coins) {
      this.cache.set(userId, { at: this.now(), coins })
      return coins
    }
    return hit?.coins ?? null
  }

  /**
   * Whether `asset` is on the user's blacklist. `unknown` when the blacklist
   * could not be read at all.
   */
  async check(
    userId: string,
    asset: string | undefined,
  ): Promise<'blacklisted' | 'allowed' | 'unknown'> {
    if (!asset) {
      return 'allowed'
    }
    const coins = await this.get(userId)
    if (!coins) {
      return 'unknown'
    }
    return coins.has(coinKey(asset)) ? 'blacklisted' : 'allowed'
  }
}

/** The bot's `Deal` event text for a refused new deal on a blacklisted coin. */
export const blacklistRefusalReason = (base: string, manual: boolean) =>
  manual
    ? `${coinKey(base)} is on your blacklist. Remove it from the blacklist to trade it`
    : `${coinKey(base)} is on your blacklist`

/** At most one refusal event per bot and pair per hour. */
export const BLACKLIST_EVENT_THROTTLE_MS = 60 * 60 * 1000
