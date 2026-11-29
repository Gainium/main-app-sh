import RedisClient from '../db/redis'
import { TypeOrderEnum } from '../../types'
import {
  MARKET_CLOSED_SPELL_GAP_MS,
  marketClosedLevelKey,
} from './marketClosedRetry'

/**
 * A safety order refused for insufficient balance is retried on a back-off and
 * given up after 24 h (spec 271). The count of refusals and the time of the
 * first are kept per level, and a bot's memory does not outlive its worker: a
 * restart or reload would start the spell over at the shortest back-off with a
 * fresh 24 h clock, so on a bot that reloads more often than daily the level
 * was never given up. The spell is therefore also kept in Redis, for as long
 * as it stays a spell (one spell gap after the last refusal), and read back
 * when the bot has none in memory. Fail-open: a Redis error means "no stored
 * spell", which is the in-memory behaviour of spec 271. Spec 317.
 */

export type BalanceRefusalSpell = {
  attempts: number
  at: number
  firstAt?: number
}

const SPELL_TTL_S = Math.ceil(MARKET_CLOSED_SPELL_GAP_MS / 1000)
const spellKey = (botId: string, levelKey: string) =>
  `balanceRefusalSpell:${botId}:${levelKey}`

/** The level key of an order spec 271 holds after a balance refusal. */
export const balanceRefusalLevelKey = (order: {
  typeOrder?: string
  type?: string
  dealId?: string | null
  side?: string
  origPrice?: string | number
  price?: string | number
  dcaLevel?: number | null
}): string | null =>
  order.typeOrder === TypeOrderEnum.dealRegular && order.type !== 'MARKET'
    ? marketClosedLevelKey(order)
    : null

const parse = (raw: unknown): BalanceRefusalSpell | null => {
  if (typeof raw !== 'string' || !raw) {
    return null
  }
  try {
    const v = JSON.parse(raw)
    const attempts = Number(v?.attempts)
    const at = Number(v?.at)
    const firstAt = Number(v?.firstAt)
    if (!Number.isFinite(attempts) || attempts < 0 || !Number.isFinite(at)) {
      return null
    }
    return {
      attempts: Math.floor(attempts),
      at,
      ...(Number.isFinite(firstAt) ? { firstAt } : {}),
    }
  } catch {
    return null
  }
}

export const BalanceRefusalSpells = {
  async get(
    botId: string,
    levelKey: string,
  ): Promise<BalanceRefusalSpell | null> {
    try {
      const redis = await RedisClient.getInstance()
      return parse(await redis.get(spellKey(botId, levelKey)))
    } catch {
      return null
    }
  },

  async set(
    botId: string,
    levelKey: string,
    spell: BalanceRefusalSpell,
  ): Promise<void> {
    try {
      const redis = await RedisClient.getInstance()
      await redis.set(
        spellKey(botId, levelKey),
        JSON.stringify({
          attempts: spell.attempts,
          at: spell.at,
          firstAt: spell.firstAt ?? spell.at,
        }),
        SPELL_TTL_S,
      )
    } catch {
      // Fail-open: the in-memory spell still counts for this worker.
    }
  },

  async del(botId: string, levelKey: string): Promise<void> {
    try {
      const redis = await RedisClient.getInstance()
      await redis.del(spellKey(botId, levelKey))
    } catch {
      // Fail-open: the stored spell lapses with its TTL.
    }
  },
}
