/**
 * A bot's `uuid` is the credential its webhook signals are matched on, and
 * `vars` carries the owner's global variables. Both belong to the owner only.
 *
 * Two kinds of viewer can read a bot they do not own:
 *  - anyone holding a share link (`shareId`), and
 *  - the `demo` session, which reads the demo account's bots *as* that
 *    account — so for demo the owner check alone is not enough.
 *
 * Every other field is left intact, so shared and demo bots (and their deals)
 * still render.
 */
import { APIPermission } from '../../types'

/** Whether `viewerId` must get the redacted copy of a bot owned by `ownerId`. */
export const mustRedactBotCredentials = (
  viewerId: unknown,
  ownerId: unknown,
  demo = false,
): boolean => demo || `${viewerId ?? ''}` !== `${ownerId ?? ''}`

/** A copy of `bot` with its webhook uuid and global variables removed. */
export const redactBotCredentials = <T extends object>(bot: T): T => {
  const copy = { ...bot } as T & { uuid?: string; vars?: unknown }
  if ('uuid' in copy) {
    copy.uuid = ''
  }
  if ('vars' in copy) {
    copy.vars = { list: [], paths: [] }
  }
  return copy
}

/**
 * A bot-list response with every bot redacted, including both legs of a hedge
 * bot (each leg is a bot with its own uuid). Anything without a `data` array —
 * a NOTOK response — is returned untouched.
 */
export const redactBotListResult = <R>(result: R): R => {
  const r = result as { data?: unknown }
  if (!r || !Array.isArray(r.data)) {
    return result
  }
  return {
    ...r,
    data: r.data.map((bot: object) => {
      const redacted = redactBotCredentials(bot) as { bots?: unknown }
      if (Array.isArray(redacted.bots)) {
        redacted.bots = redacted.bots.map((leg: object) =>
          redactBotCredentials(leg),
        )
      }
      return redacted
    }),
  } as R
}

/** The part of an API key that decides whether it may see a webhook uuid. */
export type WebhookUuidKeyScope = {
  permission?: APIPermission | string
  keyBotId?: string | null
}

/**
 * Whether an API key may read the webhook uuid of bot `botId` (a hedge leg
 * passes its wrapper as `parentBotId`).
 *
 * The uuid alone drives a bot through the unauthenticated `/trade_signal`
 * (stop and close at market, add or reduce funds, change pairs), so only a key
 * that could make the same changes itself may see it: a write key, and if it
 * is restricted to one bot, only on that bot or a leg of it. A read key, or a
 * key restricted to another bot, gets the bot with its uuid blanked.
 */
export const apiKeyMayReadWebhookUuid = (
  key: WebhookUuidKeyScope,
  botId: unknown,
  parentBotId?: unknown,
): boolean => {
  if (key.permission !== APIPermission.write) {
    return false
  }
  if (key.keyBotId === undefined || key.keyBotId === null) {
    return true
  }
  const own = `${key.keyBotId}`
  return `${botId ?? ''}` === own || `${parentBotId ?? ''}` === own
}

const redactBotForApiKey = <T>(
  bot: T,
  key: WebhookUuidKeyScope,
): T => {
  if (!bot || typeof bot !== 'object' || Array.isArray(bot)) {
    return bot
  }
  const b = bot as {
    _id?: unknown
    parentBotId?: unknown
    uuid?: unknown
    bots?: unknown
    webhookSecret?: unknown
    webhookSecretRequired?: unknown
    signalSecret?: unknown
  }
  let copy = b
  // Main-app spec 580: no API key reads the address from a bot read, the
  // write key on the bot included. It asks `GET /api/v2/bots/:type/webhook`.
  if ('uuid' in b) {
    copy = { ...copy, uuid: '' }
  }
  if ('webhookSecret' in copy || 'signalSecret' in copy) {
    const { webhookSecret: _w, signalSecret: _s, ...rest } = copy
    copy = rest
  }
  // Each hedge leg is a bot with its own uuid.
  if (Array.isArray(b.bots)) {
    copy = {
      ...copy,
      bots: b.bots.map((leg) => redactBotForApiKey(leg, key)),
    }
  }
  return copy as T
}

/**
 * A bot, or a list of bots, as an API key may see it: every webhook uuid the
 * key may not read (see `apiKeyMayReadWebhookUuid`) blanked, hedge legs
 * included. Everything else is left intact.
 */
export const redactWebhookUuidsForApiKey = <T>(
  value: T,
  key: WebhookUuidKeyScope,
): T =>
  (Array.isArray(value)
    ? value.map((bot) => redactBotForApiKey(bot, key))
    : redactBotForApiKey(value, key)) as T
