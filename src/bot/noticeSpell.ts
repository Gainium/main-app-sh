import RedisClient from '../db/redis'
import { MARKET_CLOSED_SPELL_GAP_MS } from './marketClosedRetry'

/**
 * A bot tells the user once per pair per refusal spell (closed market,
 * spec 248; insufficient balance, spec 271). The time of the last refusal was
 * kept only in the bot's memory, so every worker restart or bot reload during
 * a long closed spell (a weekend for stock tokens) posted the notice again for
 * every pair. The mark is therefore also kept in Redis, refreshed on each
 * refusal and lapsing one spell gap after the last. Fail-open: a Redis error
 * means "not noticed", which is the in-memory behaviour.
 */

const TTL_S = Math.ceil(MARKET_CLOSED_SPELL_GAP_MS / 1000)
const key = (botId: string, noticeKey: string) =>
  `noticeSpell:${botId}:${noticeKey}`

export const NoticeSpells = {
  /** Mark `noticeKey` as refused now; resolves true if it already was. */
  async touch(botId: string, noticeKey: string): Promise<boolean> {
    try {
      const redis = await RedisClient.getInstance()
      const k = key(botId, noticeKey)
      const prev = await redis.get(k)
      await redis.set(k, `${Date.now()}`, TTL_S)
      return typeof prev === 'string' && prev.length > 0
    } catch {
      return false
    }
  },
}
