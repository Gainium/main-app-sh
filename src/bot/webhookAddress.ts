/**
 * Main-app spec 580 — bot webhook addresses: given out only on request,
 * replaceable, and protected by a secret.
 *
 * A bot's `uuid` is the address `/trade_signal` matches a signal on. It is
 * never returned by a bot read any more (GraphQL and REST answer `''`); the
 * owner asks for it, and every such request is written as a bot event naming
 * how it was asked and from where.
 *
 * The secret uses the Signal Bot secret's generator, sealing and constant-time
 * compare (spec 347, `signal/signalSecret.ts`). A bot created after this
 * shipped requires it; an older bot requires it once its owner turns it on,
 * and until then each bot that receives a signal without one gets one notice
 * a day for `WEBHOOK_SECRET_NOTICE_DAYS` days after the first such signal seen.
 */
import { BotType, StatusEnum, liveupdate } from '../../types'
import { botMessageDb } from '../db/dbInit'
import RedisClient from '../db/redis'
import logger from '../utils/logger'
import { v4 } from 'uuid'
import { secretsMatch } from './signal/signalSecret'
import { UserNotice, userNoticePayload, userNoticeRow } from './userNotice'

/** Bot kinds that take `/trade_signal` signals. Grid bots do not. */
export const WEBHOOK_BOT_TYPES = [
  BotType.dca,
  BotType.combo,
  BotType.hedgeCombo,
  BotType.hedgeDca,
] as const
export type WebhookBotType = (typeof WEBHOOK_BOT_TYPES)[number]

export const isWebhookBotType = (t: unknown): t is WebhookBotType =>
  (WEBHOOK_BOT_TYPES as readonly unknown[]).includes(t)

export type WebhookOwner = 'bot' | 'automation'
export const webhookSecretMissing = (owner: WebhookOwner = 'bot') =>
  `Webhook secret missing. This ${owner} requires "secret" in the signal; copy it from the ${owner}'s webhook settings.`
export const webhookSecretMismatch = (owner: WebhookOwner = 'bot') =>
  `Webhook secret does not match. Copy the current secret from the ${owner}'s webhook settings.`
export const WEBHOOK_SECRET_MISSING = webhookSecretMissing()
export const WEBHOOK_SECRET_MISMATCH = webhookSecretMismatch()

/**
 * Why a signal to a bot that requires its secret is refused, or undefined
 * when it may pass. `stored` is the secret in clear; a bot that requires a
 * secret it has not got refuses everything (see invariant
 * `580.secret-required-has-secret`).
 */
export function webhookSecretRefusal(
  required: boolean,
  sent: unknown,
  stored: string | undefined,
  owner: WebhookOwner = 'bot',
): string | undefined {
  if (!required) return undefined
  if (typeof sent !== 'string' || sent === '') return webhookSecretMissing(owner)
  if (!stored || !secretsMatch(sent, stored)) return webhookSecretMismatch(owner)
  return undefined
}

/** How the owner asked for the address, for the bot event. */
export type WebhookAudit = {
  via: 'dashboard' | 'apiKey'
  keyId?: string
  keyName?: string
  ip?: string
  userAgent?: string
}

export const webhookAuditVia = (a: WebhookAudit): string =>
  a.via === 'apiKey'
    ? `API key${a.keyName ? ` "${a.keyName}"` : ''}${a.keyId ? ` (${a.keyId})` : ''}`
    : 'the dashboard'

export const webhookAuditDescription = (what: string, a: WebhookAudit) =>
  `${what} through ${webhookAuditVia(a)}${a.ip ? ` from ${a.ip}` : ''}`

export const webhookAuditMetadata = (a: WebhookAudit) =>
  JSON.stringify({
    via: a.via,
    ...(a.keyId ? { keyId: a.keyId } : {}),
    ...(a.ip ? { ip: a.ip } : {}),
    ...(a.userAgent ? { userAgent: `${a.userAgent}`.slice(0, 200) } : {}),
  })

/** The bot event text for a received signal: says where it came from. */
export const receivedWebhookDescription = (sourceIp?: unknown) =>
  `Received webhook action${
    typeof sourceIp === 'string' && sourceIp ? ` from ${sourceIp}` : ''
  }`

// ---------------------------------------------------------------------------
// The 7-day opt-in notice for bots older than spec 580.
// ---------------------------------------------------------------------------

export const WEBHOOK_SECRET_NOTICE_DAYS = 7
const DAY_MS = 24 * 60 * 60 * 1000
const NOTICE_START_KEY = 'gainium:webhookSecretNotice:start'
const noticeBotKey = (kind: string, id: string) =>
  `gainium:webhookSecretNotice:${kind}:${id}`

export const webhookSecretNoticeMessage =
  'This bot receives webhook signals without a secret. Anyone who learns its UUID can control it. Turn on "Require secret" in the bot\'s webhook settings and add the secret to your alerts.'

/** Whether the notice window that opened at `startMs` is still open. */
export const noticeWindowOpen = (startMs: number, now: number) =>
  Number.isFinite(startMs) &&
  now - startMs < WEBHOOK_SECRET_NOTICE_DAYS * DAY_MS

export type SecretNoticeGate = {
  /** SET NX the window start; answers the stored start (ms). */
  windowStart: (now: number) => Promise<number>
  /** SET NX a per-target marker for one day; true when this call set it. */
  claimDay: (kind: string, id: string) => Promise<boolean>
}

export const redisSecretNoticeGate: SecretNoticeGate = {
  // The start is kept for ten years so the window can never reopen.
  windowStart: async (now) => {
    const redis = await RedisClient.getInstance()
    await redis.setNx(NOTICE_START_KEY, `${now}`, 10 * 365 * 24 * 3600)
    return Number(await redis.get(NOTICE_START_KEY))
  },
  claimDay: async (kind, id) =>
    !!(await (
      await RedisClient.getInstance()
    ).setNx(noticeBotKey(kind, id), '1', Math.round(DAY_MS / 1000))),
}

/**
 * True at most once a day per target, and only inside the notice window.
 * Fails closed (no notice) on any Redis error.
 */
export async function secretNoticeDue(
  kind: string,
  id: string,
  now = Date.now(),
  gate: SecretNoticeGate = redisSecretNoticeGate,
): Promise<boolean> {
  try {
    if (!noticeWindowOpen(await gate.windowStart(now), now)) return false
    return await gate.claimDay(kind, id)
  } catch (e) {
    logger.warn(
      `Webhook secret notice gate failed: ${(e as Error)?.message ?? e}`,
    )
    return false
  }
}

/** Write the opt-in notice as a bot message and push it to the dashboard. */
export async function sendSecretNotice(bot: {
  _id: unknown
  userId?: string
  botType: BotType
  name?: string
  exchange?: string
  paperContext?: boolean
}) {
  if (!bot.userId) return
  try {
    const time = Date.now()
    const notice: UserNotice = {
      userId: `${bot.userId}`,
      botId: `${bot._id}`,
      botType: bot.botType,
      botName: bot.name,
      message: webhookSecretNoticeMessage,
      exchange: bot.exchange,
      paperContext: !!bot.paperContext,
      subType: 'webhookSecretNotice',
    }
    const saved = (await botMessageDb.createData(
      userNoticeRow(notice, time) as any,
    )) as { status: StatusEnum; data?: { _id: unknown } | null }
    const _id =
      saved?.status === StatusEnum.ok && saved.data ? `${saved.data._id}` : v4()
    await (
      await RedisClient.getInstance()
    ).publish(
      `${liveupdate}${notice.userId}`,
      JSON.stringify({
        event: 'bot sends message',
        data: {
          botId: notice.botId,
          data: userNoticePayload(notice, _id, time),
          botType: bot.botType,
          paperContext: !!bot.paperContext,
        },
      }),
    )
  } catch (e) {
    logger.warn(
      `Webhook secret notice for ${bot._id} not sent: ${(e as Error)?.message ?? e}`,
    )
  }
}

/**
 * The fields the API's secret check reads with the routing lookup, so a
 * signal costs one Mongo read per collection probed, as before.
 */
export const WEBHOOK_GUARD_FIELDS = {
  webhookSecret: 1,
  webhookSecretRequired: 1,
  userId: 1,
  exchange: 1,
  paperContext: 1,
  parentBotId: 1,
  'settings.name': 1,
} as const

export type WebhookGuardRow = {
  _id: unknown
  userId?: string
  exchange?: string
  paperContext?: boolean
  parentBotId?: string
  webhookSecret?: string
  webhookSecretRequired?: boolean
  settings?: { name?: string }
}
