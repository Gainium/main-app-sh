/**
 * The bot worker's side of the self-hosted alerts (spec 452 §3.1).
 *
 * A bot calls `publishAlert`; nothing happens unless the process attached a
 * publisher. Only the self-hosted bot worker does. A publisher may never throw
 * into, or be awaited by, the bot: trading does not wait for an alert.
 */
import RedisClient from '../db/redis'
import logger from '../utils/logger'
import type { AlertEvent } from './events'

export const ALERT_LIST = 'selfHostedAlerts'
/** The newest events kept while nothing is reading the list. */
export const ALERT_LIST_MAX = 1000

type Publisher = (event: AlertEvent) => Promise<unknown>

let publisher: Publisher | null = null

export const setAlertPublisher = (p: Publisher | null) => {
  publisher = p
}

/** False on every edition that attached no publisher: callers skip the work. */
export const alertsEnabled = () => publisher !== null

export const publishAlert = (event: AlertEvent): void => {
  if (!publisher) return
  const failed = (e: unknown) =>
    logger.warn(`Alerts | event dropped | ${(e as Error)?.message ?? e}`)
  try {
    publisher(event).catch(failed)
  } catch (e) {
    failed(e)
  }
}

export const redisAlertPublisher: Publisher = async (event) => {
  const redis = await RedisClient.getInstance()
  await redis.listPush(ALERT_LIST, JSON.stringify(event), ALERT_LIST_MAX)
}
