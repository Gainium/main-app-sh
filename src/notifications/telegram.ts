/** Telegram Bot API calls for the self-hosted alerts (spec 452). Send-only. */
import axios from 'axios'
import { redactSecrets } from '../utils/redactSecrets'

export type SendResult =
  | { ok: true }
  | {
      ok: false
      /** Safe to show: never holds the token or a password. */
      reason: string
      retryable: boolean
      retryAfterMs?: number
    }

type ApiResult<T> = { ok: true; data: T } | Exclude<SendResult, { ok: true }>

const TIMEOUT_MS = 10_000
export const TELEGRAM_TOKEN_RE = /^\d{5,}:[A-Za-z0-9_-]{30,}$/

const explain = (code: number, description: string): string => {
  if (code === 401 || code === 404) {
    return 'Telegram does not accept the bot token. Create or copy it again in @BotFather.'
  }
  if (code === 403) {
    return 'Telegram refused the message: the bot is blocked or was removed from the chat.'
  }
  if (code === 409) {
    return 'Another program is reading this bot’s messages. Use a bot of its own for Gainium.'
  }
  return `Telegram: ${redactSecrets(description)}`
}

const call = async <T>(
  token: string,
  method: string,
  body: Record<string, unknown> = {},
): Promise<ApiResult<T>> => {
  try {
    const res = await axios.post(
      `https://api.telegram.org/bot${token}/${method}`,
      body,
      { timeout: TIMEOUT_MS, validateStatus: () => true },
    )
    const d = res.data as {
      ok?: boolean
      result?: T
      error_code?: number
      description?: string
      parameters?: { retry_after?: number }
    }
    if (d?.ok) return { ok: true, data: d.result as T }
    const code = Number(d?.error_code ?? res.status)
    const wait = Number(d?.parameters?.retry_after)
    return {
      ok: false,
      reason: explain(code, d?.description ?? `HTTP ${res.status}`),
      retryable: code === 429 || code >= 500,
      ...(wait > 0 ? { retryAfterMs: wait * 1000 } : {}),
    }
  } catch (e) {
    // The request URL holds the token, so only the error code is kept.
    const code = (e as { code?: string })?.code
    return {
      ok: false,
      reason: `Telegram could not be reached${code ? ` (${code})` : ''}.`,
      retryable: true,
    }
  }
}

export const getBotUsername = async (
  token: string,
): Promise<ApiResult<string>> => {
  const me = await call<{ username?: string }>(token, 'getMe')
  return me.ok ? { ok: true, data: `${me.data?.username ?? ''}` } : me
}

export type TelegramChat = { id: string; name: string }

type Update = {
  message?: {
    text?: string
    chat?: {
      id?: number
      type?: string
      title?: string
      username?: string
      first_name?: string
    }
  }
}

/** The chat that sent `/start <code>`, or null while nobody has (§4.3). */
export const chatFromUpdates = (
  updates: readonly Update[],
  code: string,
): TelegramChat | null => {
  if (!code) return null
  for (const u of updates) {
    const words = (u.message?.text ?? '').trim().split(/\s+/)
    const chat = u.message?.chat
    if (!chat?.id || !/^\/start(@\w+)?$/.test(words[0]) || words[1] !== code) {
      continue
    }
    return {
      id: `${chat.id}`,
      name:
        chat.title ||
        (chat.username ? `@${chat.username}` : chat.first_name) ||
        'Telegram chat',
    }
  }
  return null
}

export const findLinkedChat = async (
  token: string,
  code: string,
): Promise<ApiResult<TelegramChat | null>> => {
  const res = await call<Update[]>(token, 'getUpdates', {
    allowed_updates: ['message'],
  })
  return res.ok
    ? { ok: true, data: chatFromUpdates(res.data ?? [], code) }
    : res
}

export const sendTelegram = async (
  token: string,
  chatId: string,
  html: string,
): Promise<SendResult> => {
  const res = await call(token, 'sendMessage', {
    chat_id: chatId,
    text: html,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
  })
  return res.ok ? { ok: true } : res
}
