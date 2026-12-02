/**
 * Spec 347 — the Signal Bot signal log (`signallogs`).
 *
 * Every signal that reaches a known Signal Bot gets exactly one row, opened
 * when the signal is attributed to the bot and always finished (`outcome` +
 * `finishedAt`). Finishing a real (non-test) row also updates the container:
 * `lastSignal`, and `unreadProblems` +1 for a refused / failed / partial one.
 */
import type {
  SignalBotLastSignal,
  SignalLogOutcome,
  SignalLogSchema,
} from '../../../types'
import { isTestSignal, rawPayloadOf, signalLag } from './signalPayload'

/** Log TTL (spec 347 §Signal log). */
export const SIGNAL_LOG_TTL_MS = 30 * 24 * 60 * 60 * 1000

/** Outcomes that count as problems (badge, "problems only" filter). */
export const PROBLEM_OUTCOMES: SignalLogOutcome[] = [
  'refused',
  'failed',
  'partial',
]

/** A signal-log row as written (plain fields of `SignalLogSchema`). */
export type SignalLogDoc = Pick<
  SignalLogSchema,
  | 'botId'
  | 'userId'
  | 'paperContext'
  | 'symbol'
  | 'mode'
  | 'action'
  | 'signalId'
  | 'payloadSummary'
  | 'plan'
  | 'outcome'
  | 'reason'
  | 'receivedAt'
  | 'finishedAt'
  | 'rawPayload'
  | 'signalAt'
  | 'lagMs'
  | 'dealIds'
  | 'test'
  | 'expireAt'
>

export interface SignalLogStore {
  createLog(doc: SignalLogDoc): Promise<string | undefined>
  finishLog(id: string, patch: Partial<SignalLogDoc>): Promise<void>
  /** Container `lastSignal` + `unreadProblems` (+1 when `problem`). */
  noteSignal(
    containerId: string,
    last: SignalBotLastSignal,
    problem: boolean,
  ): Promise<void>
  now(): number
}

export type SignalLogOwner = {
  id: string
  userId: string
  paperContext: boolean
}

/** The received body as the log entry sees it. */
export type SignalLogInput = {
  action?: unknown
  symbol?: unknown
  timestamp?: unknown
  receivedAt?: number
  test?: unknown
  [k: string]: unknown
}

const text = (v: unknown, max = 64) =>
  typeof v === 'string'
    ? v.slice(0, max)
    : v === undefined
      ? ''
      : String(v).slice(0, max)

export class SignalLogEntry {
  private id?: string
  private opened = false
  private finished = false
  readonly receivedAt: number
  readonly test: boolean

  constructor(
    private store: SignalLogStore,
    private owner: SignalLogOwner,
    private data: SignalLogInput,
    private extra: { payloadSummary?: string } = {},
  ) {
    this.receivedAt = data.receivedAt ?? store.now()
    this.test = isTestSignal(data)
  }

  get logId() {
    return this.id
  }

  async open(symbol?: string, signalId?: string) {
    if (this.opened) return
    this.opened = true
    const action = text(this.data.action)
    this.id = await this.store
      .createLog({
        botId: this.owner.id,
        userId: this.owner.userId,
        paperContext: this.owner.paperContext,
        symbol: symbol ?? text(this.data.symbol),
        mode: action === 'strategy' ? 'strategy' : 'manual',
        action,
        ...(signalId ? { signalId } : {}),
        ...(this.extra.payloadSummary
          ? { payloadSummary: this.extra.payloadSummary }
          : {}),
        plan: [],
        receivedAt: this.receivedAt,
        rawPayload: rawPayloadOf(this.data),
        ...signalLag(this.data.timestamp, this.receivedAt),
        dealIds: [],
        ...(this.test ? { test: true } : {}),
        expireAt: new Date(this.receivedAt + SIGNAL_LOG_TTL_MS),
      })
      .catch(() => undefined)
  }

  /** Finish once. A test row always ends `test` and never touches the bot. */
  async finish(
    outcome: SignalLogOutcome,
    opts: {
      reason?: string
      plan?: string[]
      dealIds?: string[]
      symbol?: string
    } = {},
  ) {
    if (this.finished) return
    if (!this.opened) await this.open(opts.symbol)
    this.finished = true
    const final: SignalLogOutcome = this.test ? 'test' : outcome
    if (this.id) {
      await this.store
        .finishLog(this.id, {
          outcome: final,
          ...(opts.reason ? { reason: opts.reason } : {}),
          ...(opts.plan ? { plan: opts.plan } : {}),
          ...(opts.dealIds?.length ? { dealIds: opts.dealIds } : {}),
          finishedAt: this.store.now(),
        })
        .catch(() => undefined)
    }
    if (!this.test) {
      await this.store
        .noteSignal(
          this.owner.id,
          {
            at: this.receivedAt,
            outcome: final,
            ...(opts.reason ? { reason: opts.reason.slice(0, 500) } : {}),
            symbol: opts.symbol ?? text(this.data.symbol),
          },
          PROBLEM_OUTCOMES.includes(final),
        )
        .catch(() => undefined)
    }
  }
}

/**
 * Log a signal refused before it reached the bot service (API-side routing,
 * malformed payload) against its Signal Bot.
 */
export async function recordSignalRefusal(
  store: SignalLogStore,
  owner: SignalLogOwner,
  data: SignalLogInput,
  reason: string,
) {
  const entry = new SignalLogEntry(store, owner, data)
  await entry.open()
  await entry.finish('refused', {
    reason: entry.test ? `Would be refused: ${reason}` : reason,
  })
}

export type SignalLogFilters = {
  outcome?: string[] | null
  symbol?: string | null
  problemsOnly?: boolean | null
  /** Received at or after (epoch ms). */
  from?: number | null
  /** Received at or before (epoch ms). */
  to?: number | null
  /** Case-insensitive text in the pair, action, reason or signal id. */
  search?: string | null
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The `signalBotLog` query filter. Served by the `{botId, receivedAt}` index:
 * a bot's 30 days of rows are few, the outcome / pair / text conditions are
 * residual.
 */
export function signalLogFilter(
  botId: string,
  userId: string,
  filters: SignalLogFilters = {},
): Record<string, unknown> {
  const out: Record<string, unknown> = { botId, userId }
  let outcomes = filters.outcome?.filter(Boolean) ?? []
  if (filters.problemsOnly) {
    outcomes = outcomes.length
      ? outcomes.filter((o) => PROBLEM_OUTCOMES.includes(o as SignalLogOutcome))
      : [...PROBLEM_OUTCOMES]
    // problems only with no problem outcome left: match nothing
    if (!outcomes.length) outcomes = ['__none__']
  }
  if (outcomes.length) out.outcome = { $in: outcomes }
  if (filters.symbol) out.symbol = `${filters.symbol}`
  const from = Number(filters.from)
  const to = Number(filters.to)
  const received: Record<string, number> = {}
  if (filters.from !== null && filters.from !== undefined && Number.isFinite(from))
    received.$gte = from
  if (filters.to !== null && filters.to !== undefined && Number.isFinite(to))
    received.$lte = to
  if (Object.keys(received).length) out.receivedAt = received
  const search = `${filters.search ?? ''}`.trim().slice(0, 100)
  if (search) {
    const re = { $regex: escapeRegex(search), $options: 'i' }
    out.$or = [
      { symbol: re },
      { action: re },
      { reason: re },
      { signalId: re },
    ]
  }
  return out
}
