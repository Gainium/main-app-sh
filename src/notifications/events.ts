/**
 * The events a self-hosted installation can send to Telegram and email
 * (spec 452 §2). Pure: no I/O. The keys are the dashboard's own notification
 * types, so both sides use one name.
 */
export const ALERT_KINDS = [
  'botError',
  'botWarning',
  'dealStarted',
  'dealClosedWithPnL',
  'dealPartiallyClosedWithPnL',
  'dcaOrderFilled',
  'maxDealsReached',
  'gridCloseTrigger',
  'priceOutOfRange',
] as const

export type AlertKind = (typeof ALERT_KINDS)[number]

/** Switched on when a channel is connected for the first time (§2.1). */
export const DEFAULT_ALERT_KINDS: readonly AlertKind[] = [
  'botError',
  'botWarning',
  'dealStarted',
  'dealClosedWithPnL',
  'gridCloseTrigger',
  'priceOutOfRange',
]

export type AlertEvent = {
  userId: string
  kind: AlertKind
  botId: string
  /** First line of the alert, e.g. "Deal closed: BTCUSDT". */
  title: string
  /** The lines under it. Plain text; each channel escapes it. */
  lines: string[]
  /** When it happened (ms). */
  time: number
}

export const isAlertKind = (v: unknown): v is AlertKind =>
  typeof v === 'string' && (ALERT_KINDS as readonly string[]).includes(v)

/** Keeps the known kinds, once each, in display order. */
export const cleanKinds = (v: readonly unknown[] | null | undefined) =>
  ALERT_KINDS.filter((k) => (v ?? []).includes(k))

export const parseAlertEvent = (raw: string): AlertEvent | null => {
  try {
    const e = JSON.parse(raw) as Partial<AlertEvent>
    if (
      !e ||
      typeof e.userId !== 'string' ||
      typeof e.title !== 'string' ||
      !isAlertKind(e.kind) ||
      !Array.isArray(e.lines)
    ) {
      return null
    }
    return {
      userId: e.userId,
      kind: e.kind,
      botId: `${e.botId ?? ''}`,
      title: e.title,
      lines: e.lines.map((l) => `${l}`),
      time: Number(e.time) || Date.now(),
    }
  } catch {
    return null
  }
}

/** At most one message's worth of events (§3.4). */
export const MAX_EVENTS_PER_MESSAGE = 15
/** Telegram refuses a text over 4096 characters. */
const MAX_MESSAGE_CHARS = 3800
const MAX_LINE_CHARS = 500
/** An event older than this names its time: the message arrives late. */
const LATE_MS = 2 * 60 * 1000

const clip = (s: string) =>
  s.length > MAX_LINE_CHARS ? `${s.slice(0, MAX_LINE_CHARS - 1)}…` : s

const escapeHtml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

const eventLines = (e: AlertEvent, now: number) => [
  ...e.lines.filter((l) => l.trim()).map(clip),
  ...(now - e.time > LATE_MS ? [new Date(e.time).toUTCString()] : []),
]

/** How many events from the front of `events` fit one message (at least 1). */
export const countForOneMessage = (
  events: readonly AlertEvent[],
  now = Date.now(),
): number => {
  let chars = 0
  let n = 0
  for (const e of events.slice(0, MAX_EVENTS_PER_MESSAGE)) {
    const text = [clip(e.title), ...eventLines(e, now)].join('\n')
    chars += escapeHtml(text).length + 12
    if (n > 0 && chars > MAX_MESSAGE_CHARS) break
    n++
  }
  return n
}

export const telegramHtml = (
  events: readonly AlertEvent[],
  now = Date.now(),
): string =>
  events
    .map((e) =>
      [
        `<b>${escapeHtml(clip(e.title))}</b>`,
        ...eventLines(e, now).map(escapeHtml),
      ].join('\n'),
    )
    .join('\n\n')

export const emailContent = (
  events: readonly AlertEvent[],
  now = Date.now(),
): { subject: string; text: string; html: string } => ({
  subject:
    events.length === 1
      ? clip(events[0].title).replace(/[\r\n]+/g, ' ')
      : `${events.length} alerts from your bots`,
  text: events
    .map((e) => [clip(e.title), ...eventLines(e, now)].join('\n'))
    .join('\n\n'),
  html: events
    .map(
      (e) =>
        `<p><b>${escapeHtml(clip(e.title))}</b>${eventLines(e, now)
          .map((l) => `<br>${escapeHtml(l)}`)
          .join('')}</p>`,
    )
    .join('\n'),
})
