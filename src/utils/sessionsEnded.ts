import RedisClient from '../db/redis'
import { liveupdate } from '../../types'
import logger from './logger'
import type { Server } from 'socket.io'

/**
 * Spec 519. Sent on `liveupdate{userId}` when sessions of a user were ended.
 * For the stream server only: it is acted on there and never relayed.
 */
export const sessionsEndedEvent = 'sessions ended'

/** A sign-out must not wait on Redis: `getInstance` retries while it is down. */
const PUBLISH_TIMEOUT_MS = 2000

/**
 * Ask the stream server to close the user's open live connections. Call it
 * after the write that ended the sessions. Never throws and never takes longer
 * than the timeout; answers whether the message went out.
 */
export const publishSessionsEnded = async (
  userId: string,
  timeoutMs = PUBLISH_TIMEOUT_MS,
): Promise<boolean> => {
  let timer: NodeJS.Timeout | undefined
  try {
    const publish = async () => {
      const redis = await RedisClient.getInstance()
      // `publish` answers undefined when the client is not ready or failed.
      const receivers = await redis.publish(
        `${liveupdate}${userId}`,
        JSON.stringify({ event: sessionsEndedEvent }),
      )
      return typeof receivers === 'number'
    }
    const sent = await Promise.race([
      publish(),
      new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), timeoutMs)
      }),
    ])
    if (!sent) {
      logger.warn(`Sessions ended | user ${userId} | live update not sent`)
    }
    return sent
  } catch (e) {
    logger.warn(
      `Sessions ended | user ${userId} | live update failed: ${(e as Error)?.message ?? e}`,
    )
    return false
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Close every live connection in the user's room. The transport is closed
 * rather than the socket: clients then reconnect by themselves and
 * authenticate again, so a session that was kept comes back and one that was
 * ended is refused. (After a server-side `disconnect` a socket.io client stays
 * offline unless its own code reconnects.)
 */
export const closeLiveConnections = (
  server: Pick<Server, 'sockets'>,
  userId: string,
): void => {
  const ids = [...(server.sockets.adapter.rooms.get(userId) ?? [])]
  for (const id of ids) {
    server.sockets.sockets.get(id)?.conn.close(true)
  }
}
