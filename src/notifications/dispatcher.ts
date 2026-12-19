/** The API process's side: takes events off the list and sends (spec 452 §3). */
import RedisClient from '../db/redis'
import logger from '../utils/logger'
import { ChannelQueue } from './channelQueue'
import { parseAlertEvent, type AlertEvent } from './events'
import { ALERT_LIST } from './publisher'
import {
  readSettings,
  recordResult,
  reencryptSecrets,
  sendOnChannel,
  wantsEvent,
  type Channel,
} from './settings'

const CHANNELS: Channel[] = ['telegram', 'email']
const MIN_INTERVAL_MS: Record<Channel, number> = {
  telegram: 3_000,
  email: 30_000,
}
const REPEAT_MS = 10 * 60 * 1000
const POLL_MS = 2_000

/** True when this error or warning was already passed on lately (§3.4). */
export class RepeatFilter {
  private seen = new Map<string, number>()

  isRepeat(e: AlertEvent, now = Date.now()): boolean {
    if (e.kind !== 'botError' && e.kind !== 'botWarning') return false
    for (const [k, at] of this.seen) {
      if (now - at >= REPEAT_MS) this.seen.delete(k)
    }
    const key = JSON.stringify([e.userId, e.botId, e.kind, e.title, e.lines])
    if (this.seen.has(key)) return true
    this.seen.set(key, now)
    return false
  }
}

const queues = new Map<string, ChannelQueue>()

const queueFor = (userId: string, c: Channel) => {
  const key = `${c}:${userId}`
  let q = queues.get(key)
  if (!q) {
    q = new ChannelQueue({
      minIntervalMs: MIN_INTERVAL_MS[c],
      send: (events) => sendOnChannel(userId, c, events),
      onResult: async (reason) => {
        if (reason) logger.warn(`Alerts | ${c} | ${reason}`)
        await recordResult(userId, c, reason)
      },
    })
    queues.set(key, q)
  }
  return q
}

const repeats = new RepeatFilter()

export const dispatchAlert = async (event: AlertEvent) => {
  if (repeats.isRepeat(event)) return
  const settings = await readSettings(event.userId)
  for (const c of CHANNELS) {
    if (wantsEvent(settings, c, event.kind)) {
      void queueFor(event.userId, c).add(event)
    }
  }
}

export const startAlertDispatcher = () => {
  reencryptSecrets().catch((e) =>
    logger.warn(`Alerts | re-encrypt skipped | ${(e as Error)?.message ?? e}`),
  )
  const tick = async () => {
    try {
      const redis = await RedisClient.getInstance()
      for (;;) {
        const raw = await redis.listPop(ALERT_LIST)
        if (!raw) break
        const event = parseAlertEvent(raw)
        if (event) await dispatchAlert(event)
      }
    } catch (e) {
      logger.warn(`Alerts | dispatcher | ${(e as Error)?.message ?? e}`)
    }
    setTimeout(tick, POLL_MS)
  }
  void tick()
}
