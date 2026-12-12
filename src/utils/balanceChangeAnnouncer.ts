import RedisClient from '../db/redis'
import logger from './logger'

const logPrefix = '[BalanceChangeAnnouncer]'

/** Prefix of the message on `userStreamInfo<uuid>` (core spec 418 §2.1). */
export const BALANCE_CHANGE_PREFIX = 'BALANCE '

/** How long announcements for one (account, asset) are gathered, ms. */
export const BALANCE_CHANGE_WINDOW_MS = 2_000

export const formatBalanceChange = (asset: string, free: number) =>
  `${BALANCE_CHANGE_PREFIX}${asset} ${free}`

/** `null` for anything that is not a well-formed balance announcement. */
export const parseBalanceChange = (
  msg: string | undefined | null,
): { asset: string; free: number } | null => {
  if (typeof msg !== 'string' || !msg.startsWith(BALANCE_CHANGE_PREFIX)) {
    return null
  }
  const [asset, raw, ...rest] = msg
    .slice(BALANCE_CHANGE_PREFIX.length)
    .split(' ')
  const free = Number(raw)
  if (!asset || rest.length || raw === '' || !Number.isFinite(free)) {
    return null
  }
  return { asset, free }
}

type Pending = { uuids: Set<string>; free: number }

/**
 * Tells the bots on an account that its free balance of an asset was written
 * (core spec 418). Bots that hold an order refused for lack of that asset drop
 * its cooldown as soon as they can fund it, instead of waiting out a window of
 * up to an hour.
 *
 * The message rides the per-account `userStreamInfo<uuid>` channel that every
 * live bot on the account already subscribes to, so there is no new
 * subscription and the message also counts as a spec 002 liveness ack.
 *
 * Announcements for one (account, asset) are THROTTLED, not debounced: the
 * first one opens a window, later ones only replace the value, and the window
 * publishes the latest value when it closes. `@RunWithDelay` would restart the
 * timer on every call, so an account that trades continuously could postpone
 * the message indefinitely.
 */
export class BalanceChangeAnnouncer {
  private static _instance: BalanceChangeAnnouncer | null = null
  static getInstance(): BalanceChangeAnnouncer {
    if (!BalanceChangeAnnouncer._instance) {
      BalanceChangeAnnouncer._instance = new BalanceChangeAnnouncer()
    }
    return BalanceChangeAnnouncer._instance
  }

  private pending: Map<string, Pending> = new Map()

  constructor(
    private readonly publish: (
      channel: string,
      msg: string,
    ) => Promise<unknown> = async (channel, msg) => {
      const redis = await RedisClient.getInstance()
      return redis?.publish(channel, msg)
    },
    private readonly windowMs = BALANCE_CHANGE_WINDOW_MS,
  ) {}

  /**
   * @param uuids the account the balance row belongs to, plus every linked
   *   leg that trades on it (a linked leg's bots subscribe under their own
   *   uuid).
   */
  announce(uuids: string[], asset: string, free: number) {
    if (!asset || !Number.isFinite(free) || !uuids.length) {
      return
    }
    const key = `${uuids[0]}@${asset}`
    const open = this.pending.get(key)
    if (open) {
      open.free = free
      for (const u of uuids) open.uuids.add(u)
      return
    }
    this.pending.set(key, { uuids: new Set(uuids), free })
    setTimeout(() => this.flush(key, asset), this.windowMs)
  }

  private flush(key: string, asset: string) {
    const p = this.pending.get(key)
    this.pending.delete(key)
    if (!p) {
      return
    }
    const msg = formatBalanceChange(asset, p.free)
    for (const uuid of p.uuids) {
      Promise.resolve(this.publish(`userStreamInfo${uuid}`, msg)).catch((e) =>
        logger.warn(`${logPrefix} publish failed for ${uuid}: ${e}`),
      )
    }
  }
}

/** The account a balance row belongs to plus the legs linked to it. */
export const balanceAccountUuids = (
  uuid: string,
  exchanges: { uuid: string; linkedTo?: string | null }[] | undefined,
): string[] => [
  uuid,
  ...(exchanges ?? [])
    .filter((e) => e.linkedTo === uuid && e.uuid !== uuid)
    .map((e) => e.uuid),
]

/** Fire-and-forget entry point for the `balances` writers. */
export const announceBalanceChange = (
  uuid: string,
  exchanges: { uuid: string; linkedTo?: string | null }[] | undefined,
  asset: string,
  free: number,
) => {
  try {
    BalanceChangeAnnouncer.getInstance().announce(
      balanceAccountUuids(uuid, exchanges),
      asset,
      free,
    )
  } catch (e) {
    logger.warn(`${logPrefix} announce failed: ${e}`)
  }
}
