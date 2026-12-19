/** Read and change the notification settings (spec 452). */
import { randomBytes } from 'crypto'
import { notificationSettingsDb, type NotificationSettingsSchema } from './db'
import type { EmailSecurity } from './db'
import {
  ALERT_KINDS,
  DEFAULT_ALERT_KINDS,
  cleanKinds,
  type AlertEvent,
  type AlertKind,
} from './events'
import { emailContent, telegramHtml } from './events'
import { sendEmail, type SmtpConfig } from './email'
import {
  TELEGRAM_TOKEN_RE,
  findLinkedChat,
  getBotUsername,
  sendTelegram,
  type SendResult,
} from './telegram'
import { decrypt, encrypt, isEncryptKeyConfigured } from '../utils/crypto'
import logger from '../utils/logger'
import { StatusEnum } from '../../types'

export type Channel = 'telegram' | 'email'

/** What the API may return: no token, no password, encrypted or not (§4.1). */
export type NotificationSettingsView = {
  telegram: {
    botUsername: string
    connected: boolean
    chatName: string | null
    /** Open this and press Start; null once a chat is linked. */
    linkUrl: string | null
    error: string | null
  } | null
  email: {
    host: string
    port: number
    security: EmailSecurity
    user: string | null
    hasPassword: boolean
    from: string
    to: string
    error: string | null
  } | null
  availableEvents: AlertKind[]
  telegramEvents: AlertKind[]
  emailEvents: AlertKind[]
}

type Answer<T> =
  | { status: StatusEnum.ok; reason: null; data: T }
  | { status: StatusEnum.notok; reason: string; data: null }
const ok = <T>(data: T): Answer<T> => ({
  status: StatusEnum.ok,
  reason: null,
  data,
})
const fail = (reason: string): Answer<never> => ({
  status: StatusEnum.notok,
  reason,
  data: null,
})

const SECRET_UNREADABLE =
  'The saved token or password cannot be read with the current ENCRYPT_KEY. Enter it again.'

type Doc = Partial<NotificationSettingsSchema> & { userId: string }

/** The stored settings; throws when the database cannot answer. */
export const readSettings = async (userId: string): Promise<Doc> => {
  const res = await notificationSettingsDb.readData({ userId })
  if (res.status !== StatusEnum.ok) throw new Error(`${res.reason}`)
  return (res.data.result as Doc | null) ?? { userId }
}

const write = async (userId: string, $set: Record<string, unknown>) => {
  const res = await notificationSettingsDb.updateData(
    { userId },
    { $set } as never,
    false,
    true,
    true,
  )
  if (res.status !== StatusEnum.ok) throw new Error(`${res.reason}`)
}

const view = (d: Doc): NotificationSettingsView => ({
  telegram: d.telegram
    ? {
        botUsername: d.telegram.botUsername,
        connected: !!d.telegram.chatId,
        chatName: d.telegram.chatName ?? null,
        linkUrl:
          !d.telegram.chatId && d.telegram.linkCode
            ? `https://t.me/${d.telegram.botUsername}?start=${d.telegram.linkCode}`
            : null,
        error: d.telegramError ?? null,
      }
    : null,
  email: d.email
    ? {
        host: d.email.host,
        port: d.email.port,
        security: d.email.security,
        user: d.email.user ?? null,
        hasPassword: !!d.email.password,
        from: d.email.from,
        to: d.email.to,
        error: d.emailError ?? null,
      }
    : null,
  availableEvents: [...ALERT_KINDS],
  telegramEvents: cleanKinds(d.telegramEvents),
  emailEvents: cleanKinds(d.emailEvents),
})

/** Every public call answers; a database error never reaches the client raw. */
const guarded = async (
  f: () => Promise<Answer<NotificationSettingsView>>,
): Promise<Answer<NotificationSettingsView>> => {
  try {
    return await f()
  } catch (e) {
    logger.error(`Alerts | settings | ${(e as Error)?.message ?? e}`)
    return fail('The notification settings could not be read or saved.')
  }
}

const current = async (userId: string) => ok(view(await readSettings(userId)))

export const getNotificationSettings = (userId: string) =>
  guarded(() => current(userId))

export const connectTelegram = (userId: string, rawToken: string) =>
  guarded(async () => {
    const token = `${rawToken ?? ''}`.trim()
    if (!TELEGRAM_TOKEN_RE.test(token)) {
      return fail('This does not look like a bot token from @BotFather.')
    }
    const me = await getBotUsername(token)
    if (!me.ok) return fail(me.reason)
    await write(userId, {
      telegram: {
        token: encrypt(token),
        botUsername: me.data,
        linkCode: randomBytes(16).toString('hex'),
        chatId: null,
        chatName: null,
      },
      telegramError: null,
    })
    return current(userId)
  })

/** Looks for the Start message once; the dashboard asks until it is there. */
export const linkTelegramChat = (userId: string) =>
  guarded(async () => {
    const d = await readSettings(userId)
    const t = d.telegram
    if (!t) return fail('Add your Telegram bot first.')
    if (t.chatId || !t.linkCode) return ok(view(d))
    const token = decrypt(t.token)
    if (!token) return fail(SECRET_UNREADABLE)
    const found = await findLinkedChat(token, t.linkCode)
    if (!found.ok) return fail(found.reason)
    if (!found.data) return ok(view(d))
    await write(userId, {
      'telegram.chatId': found.data.id,
      'telegram.chatName': found.data.name,
      'telegram.linkCode': null,
      ...(d.telegramEvents ? {} : { telegramEvents: DEFAULT_ALERT_KINDS }),
    })
    return current(userId)
  })

const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+$/

export type EmailSettingsInput = {
  host: string
  port: number
  security: string
  user?: string | null
  /** Absent or empty keeps the saved one. */
  password?: string | null
  from: string
  to: string
}

export const connectEmail = (userId: string, i: EmailSettingsInput) =>
  guarded(async () => {
    const host = `${i.host ?? ''}`.trim()
    const user = `${i.user ?? ''}`.trim()
    const from = `${i.from ?? ''}`.trim()
    const to = `${i.to ?? ''}`.trim()
    if (!host || /[\s/@]/.test(host)) return fail('Enter the SMTP server name.')
    if (!Number.isInteger(i.port) || i.port < 1 || i.port > 65535) {
      return fail('The port must be between 1 and 65535.')
    }
    if (!['tls', 'starttls', 'none'].includes(i.security)) {
      return fail('Choose how the connection is encrypted.')
    }
    if (!EMAIL_RE.test(from)) return fail('Enter a valid sender address.')
    if (!EMAIL_RE.test(to)) return fail('Enter a valid recipient address.')
    const d = await readSettings(userId)
    // The saved password belongs to the saved server and login. Sending it to
    // another server would hand it to whoever runs that one.
    const sameLogin = d.email?.host === host && (d.email?.user ?? '') === user
    const password = !user
      ? null
      : i.password
        ? encrypt(i.password)
        : sameLogin
          ? (d.email?.password ?? null)
          : null
    if (user && !password) return fail('Enter the password for this login.')
    await write(userId, {
      email: {
        host,
        port: i.port,
        security: i.security,
        user: user || null,
        password,
        from,
        to,
      },
      emailError: null,
      ...(d.emailEvents ? {} : { emailEvents: DEFAULT_ALERT_KINDS }),
    })
    return current(userId)
  })

export const disconnectChannel = (userId: string, channel: Channel) =>
  guarded(async () => {
    await write(
      userId,
      channel === 'telegram'
        ? { telegram: null, telegramError: null }
        : { email: null, emailError: null },
    )
    return current(userId)
  })

export const saveAlertEvents = (
  userId: string,
  telegram: string[],
  email: string[],
) =>
  guarded(async () => {
    await write(userId, {
      telegramEvents: cleanKinds(telegram),
      emailEvents: cleanKinds(email),
    })
    return current(userId)
  })

/** Is this channel ready to send? */
export const channelReady = (d: Doc, c: Channel) =>
  c === 'telegram' ? !!d.telegram?.chatId : !!d.email

export const wantsEvent = (d: Doc, c: Channel, kind: AlertKind) =>
  channelReady(d, c) &&
  cleanKinds(c === 'telegram' ? d.telegramEvents : d.emailEvents).includes(kind)

/** Sends with the settings as they are now, not as they were when queued. */
export const sendOnChannel = async (
  userId: string,
  c: Channel,
  events: AlertEvent[],
): Promise<SendResult> => {
  const d = await readSettings(userId)
  // Disconnected while the event waited: nothing left to do.
  if (!channelReady(d, c)) return { ok: true }
  const unreadable: SendResult = {
    ok: false,
    reason: SECRET_UNREADABLE,
    retryable: false,
  }
  if (c === 'telegram') {
    const token = decrypt(`${d.telegram?.token}`)
    if (!token) return unreadable
    return sendTelegram(token, `${d.telegram?.chatId}`, telegramHtml(events))
  }
  const e = d.email as NonNullable<Doc['email']>
  const password = e.password ? decrypt(e.password) : null
  if (e.password && !password) return unreadable
  return sendEmail({ ...e, password } as SmtpConfig, emailContent(events))
}

export const recordResult = async (
  userId: string,
  c: Channel,
  reason: string | null,
) => {
  const field = c === 'telegram' ? 'telegramError' : 'emailError'
  // No upsert, and only when it changes: this runs after every message.
  await notificationSettingsDb.updateData(
    { userId, [field]: { $ne: reason } } as never,
    { $set: { [field]: reason } } as never,
  )
}

export const sendTest = (userId: string, channel: Channel) =>
  guarded(async () => {
    if (!channelReady(await readSettings(userId), channel)) {
      return fail('Connect this channel first.')
    }
    const res = await sendOnChannel(userId, channel, [
      {
        userId,
        kind: 'botWarning',
        botId: '',
        title: 'Test message from Gainium',
        lines: ['Alerts from your bots will arrive here.'],
        time: Date.now(),
      },
    ])
    await recordResult(userId, channel, res.ok ? null : res.reason)
    return res.ok ? current(userId) : fail(res.reason)
  })

/**
 * §4.2: values stored before this installation had its own key move under it.
 */
export const reencryptSecrets = async () => {
  if (!isEncryptKeyConfigured()) return
  const res = await notificationSettingsDb.readData(
    {},
    undefined,
    undefined,
    true,
  )
  if (res.status !== StatusEnum.ok) return
  const stale = (v?: string | null): v is string => !!v && !v.startsWith('g2:')
  for (const d of res.data.result as Doc[]) {
    const $set: Record<string, string> = {}
    const add = (field: string, v?: string | null) => {
      const plain = stale(v) ? decrypt(v) : ''
      if (plain) $set[field] = encrypt(plain)
    }
    add('telegram.token', d.telegram?.token)
    add('email.password', d.email?.password)
    if (Object.keys($set).length) await write(d.userId, $set)
  }
}
