/**
 * Spec 347 — a Signal Bot signal, from the DCA bot service's intake to the
 * signal log.
 *
 * The bot service hands every `strategy` / `enterLong` / `exitLong` /
 * `enterShort` / `exitShort` item here instead of `singleWebhookProcess`.
 * Signals for the same bot + pair run strictly in arrival order (per-pair
 * mutex); different pairs run in parallel. The sender is answered once the
 * signal is validated, claimed and its first step dispatched; a reversal's
 * remaining steps finish in the background. Every path that creates a log
 * entry also finishes it (`outcome` + `finishedAt`).
 *
 * Everything the service needs from the bot service comes through
 * `SignalWebhookHost`, so the tests drive it without workers or a DB.
 */
import {
  StatusEnum,
  StrategyEnum,
  WebhookActionEnum,
  signalWebhookActions,
  type SignalBotSettings,
  type SignalLogOutcome,
  type SignalLogSchema,
} from '../../../types'
import logger from '../../utils/logger'
import { IdMute, IdMutex } from '../../utils/mutex'
import {
  webhookBotNotRunningReason,
  webhookSignalAgeMs,
  webhookSignalExpired,
  webhookSignalExpiredReason,
  webhookSignalMaxAgeMs,
  type WebhookSignalNotice,
} from '../../server/tradeSignalContract'
import { manualPlan } from './manualPlan'
import {
  DEFAULT_MAX_SIGNAL_AGE_SEC,
  exchangeMismatch,
  isUnrendered,
  matchSignalPair,
  readSignalId,
  signalPairKey,
  staleSignalReason,
  type SignalSide,
} from './signalPayload'
import { describeStep, type HeldPosition } from './signalPlanTypes'
import {
  deferred,
  runSignalPlan,
  type SignalLegPort,
} from './signalOrchestrator'
import { strategyPlan, type StrategyPayload } from './strategyPlan'

const logPrefix = '[SignalBot]'

/** How long a reversal waits for the old side to close: 60 s. */
export const SIGNAL_SETTLE = { attempts: 120, intervalMs: 500 }

/** Log TTL (spec 347 §Signal log). */
export const SIGNAL_LOG_TTL_MS = 30 * 24 * 60 * 60 * 1000

export type SignalWebhookData = {
  action?: string
  uuid?: string
  symbol?: string
  exchange?: string
  price?: unknown
  signal_id?: unknown
  timestamp?: unknown
  strategy?: StrategyPayload
  size?: unknown
  receivedAt?: number
  signalId?: string
  replayed?: boolean
}

export type SignalLeg = {
  id: string
  uuid: string
  strategy: StrategyEnum
  pairs: { symbol: string; baseAsset?: string; quoteAsset?: string }[]
  /** The leg's base order size and unit, for an add without a size. */
  entry?: { qty: string; asset: string }
}

export type SignalContainer = {
  id: string
  userId: string
  paperContext: boolean
  status: string
  exchange: string
  signalSettings: SignalBotSettings
  futures: boolean
  long?: SignalLeg
  short?: SignalLeg
}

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
  | 'expireAt'
>

export type SignalReply = {
  status: StatusEnum
  reason: string | null
  data: unknown
}

export interface SignalWebhookHost {
  findContainer(uuid: string): Promise<SignalContainer | undefined>
  /** True when the leg is loaded in this bot service. */
  legRunning(legId: string): boolean
  /** Wait for a leg the service is still re-loading. */
  awaitLegReady(legUuid: string, deadline: number): Promise<'ready' | 'expired'>
  claim(key: string): Promise<boolean>
  /** Open + opening deals of the leg on the pair; undefined = unreadable. */
  countHeld(legId: string, symbol: string): Promise<number | undefined>
  /** Post a worker method to the leg. Throws when the leg is not running. */
  callLeg(legId: string, method: string, args: unknown[]): Promise<void>
  notice(notice: WebhookSignalNotice): void
  createLog(doc: SignalLogDoc): Promise<string | undefined>
  finishLog(id: string, patch: Partial<SignalLogDoc>): Promise<void>
  sleep(ms: number): Promise<void>
  now(): number
}

export const signalDefaults = (futures: boolean): SignalBotSettings => ({
  allowShort: futures,
  openOnReconcile: false,
  reverseOnOpposite: true,
  maxSignalAgeSec: DEFAULT_MAX_SIGNAL_AGE_SEC,
  sizeFromSignal: false,
})

const ok = (reason: string | null, data: unknown = null): SignalReply => ({
  status: StatusEnum.ok,
  reason,
  data,
})
const notOk = (reason: string): SignalReply => ({
  status: StatusEnum.notok,
  reason,
  data: null,
})

export const isSignalAction = (action: unknown): boolean =>
  typeof action === 'string' &&
  signalWebhookActions.includes(action as WebhookActionEnum)

/**
 * Why the API refuses a signal before routing it, or undefined. The new
 * actions are only for a Signal Bot container; the container takes only them;
 * a Signal Bot leg's own uuid is never a credential.
 */
export function signalRoutingRefusal(
  action: unknown,
  target: { signal?: 'container' | 'leg' } | undefined,
): string | undefined {
  if (!target) return undefined
  const signalAction = isSignalAction(action)
  if (target.signal === 'leg') {
    return "This uuid belongs to one side of a Signal Bot. Send signals to the Signal Bot's own uuid (shown on the bot page)."
  }
  if (target.signal === 'container' && !signalAction) {
    return `A Signal Bot accepts only these actions: ${signalWebhookActions.join(', ')}. Got "${String(action)}".`
  }
  if (target.signal !== 'container' && signalAction) {
    return `Action "${String(action)}" is only for Signal Bots. This uuid belongs to another kind of bot.`
  }
  return undefined
}

const pairMutex = new IdMutex()

export class SignalWebhookService {
  constructor(private host: SignalWebhookHost) {}

  /**
   * Run one signal. Resolves with the sender's answer as soon as it is known;
   * the plan may still be running in the background.
   */
  async process(data: SignalWebhookData): Promise<SignalReply> {
    const answer = deferred<SignalReply>()
    const key = `${data.uuid}:${signalPairKey(data.symbol)}`
    void this.runLocked(key, () => this.run(data, answer.resolve))
      .catch((e) => {
        logger.error(
          `${logPrefix} ${key} failed: ${(e as Error)?.message ?? e}`,
        )
        answer.resolve(notOk('Signal could not be processed, please retry.'))
      })
      .finally(() =>
        answer.resolve(notOk('Signal could not be processed, please retry.')),
      )
    return answer.promise
  }

  /** Per bot + pair: strictly in arrival order. Holds through a reversal. */
  @IdMute(pairMutex, (key: string) => `signalPair:${key}`)
  async runLocked(_key: string, job: () => Promise<void>) {
    await job()
  }

  private async run(
    data: SignalWebhookData,
    reply: (r: SignalReply) => void,
  ): Promise<void> {
    const host = this.host
    const action = `${data.action ?? ''}`
    const uuid = `${data.uuid ?? ''}`
    const container = await host.findContainer(uuid)
    if (!container) {
      reply(notOk('Signal Bot not found'))
      return
    }
    const manual = action !== WebhookActionEnum.strategy
    const receivedAt = data.receivedAt ?? host.now()
    let logId: string | undefined
    let logged = false
    const symbolText =
      typeof data.symbol === 'string' ? data.symbol.slice(0, 64) : ''
    const openLog = async (symbol: string, signalId?: string) => {
      if (logged) return
      logged = true
      logId = await host
        .createLog({
          botId: container.id,
          userId: container.userId,
          paperContext: container.paperContext,
          symbol,
          mode: manual ? 'manual' : 'strategy',
          action,
          signalId,
          payloadSummary: payloadSummary(data),
          plan: [],
          receivedAt,
          expireAt: new Date(receivedAt + SIGNAL_LOG_TTL_MS),
        })
        .catch(() => undefined)
    }
    const finish = async (
      outcome: SignalLogOutcome,
      reason?: string,
      plan?: string[],
    ) => {
      if (!logId) return
      await host
        .finishLog(logId, {
          outcome,
          ...(reason ? { reason } : {}),
          ...(plan ? { plan } : {}),
          finishedAt: host.now(),
        })
        .catch(() => undefined)
    }
    const refuse = async (reason: string, symbol = symbolText) => {
      await openLog(symbol)
      await finish('refused', reason)
      host.notice({ uuid, action, kind: 'refused', reason, receivedAt })
      logger.warn(`${logPrefix} ${container.id} ${action} refused: ${reason}`)
      reply(notOk(reason))
    }

    // Too late on our side (queued / replayed): never run a signal late.
    const now = host.now()
    if (
      webhookSignalExpired(data.receivedAt, now, webhookSignalMaxAgeMs(action))
    ) {
      const reason = webhookSignalExpiredReason(
        action,
        webhookSignalAgeMs(data.receivedAt, now),
      )
      await openLog(symbolText)
      await finish('refused', reason)
      host.notice({ uuid, action, kind: 'expired', reason, receivedAt })
      reply(notOk(reason))
      return
    }
    if (container.status !== 'open' && container.status !== 'range') {
      return refuse(webhookBotNotRunningReason(container.status, action))
    }
    const settings = {
      ...signalDefaults(container.futures),
      ...stripUndefined(container.signalSettings ?? {}),
    }
    const legs = [container.long, container.short].filter(
      Boolean,
    ) as SignalLeg[]
    if (!container.long || !container.short) {
      return refuse('Signal Bot is missing a leg; edit and save the bot.')
    }
    for (const leg of legs) {
      if (!host.legRunning(leg.id)) {
        const ready = await host.awaitLegReady(
          leg.uuid,
          receivedAt + webhookSignalMaxAgeMs(action),
        )
        if (ready === 'expired' || !host.legRunning(leg.id)) {
          return refuse(webhookBotNotRunningReason('restarting', action))
        }
      }
    }
    // Payload.
    if (isUnrendered(data.symbol)) {
      return refuse(
        'Field "symbol" is empty or was not filled ("{{ticker}}" left as text).',
      )
    }
    const pair = matchSignalPair(data.symbol, container.long.pairs)
    if (!pair) {
      return refuse(
        `Pair "${symbolText}" is not in this bot's pairs (${container.long.pairs
          .map((p) => p.symbol)
          .join(', ')}). Add it to the bot first.`,
      )
    }
    const signalId = readSignalId(data.signal_id)
    if (!manual && !signalId) {
      return refuse(
        'Field "signal_id" is missing or was not filled. Use the alert message generated on the bot page.',
        pair,
      )
    }
    if (
      data.signal_id !== undefined &&
      data.signal_id !== null &&
      data.signal_id !== '' &&
      !signalId
    ) {
      return refuse(
        'Field "signal_id" was not filled ("{{…}}" left as text) or is longer than 200 characters.',
        pair,
      )
    }
    if (data.timestamp !== undefined && isUnrendered(data.timestamp)) {
      return refuse(
        'Field "timestamp" was not filled ("{{timenow}}" left as text).',
        pair,
      )
    }
    const stale = staleSignalReason(
      data.timestamp,
      settings.maxSignalAgeSec,
      host.now(),
    )
    if (stale) return refuse(stale, pair)

    // Copies of one signal: the API's own replay copy, then the sender's id.
    if (data.signalId && !(await host.claim(data.signalId))) {
      reply(ok('duplicate signal'))
      return
    }
    if (
      signalId &&
      !(await host.claim(`signal:${container.id}:${pair}:${signalId}`))
    ) {
      await openLog(pair, signalId)
      await finish('duplicate', 'duplicate signal')
      reply(ok('duplicate signal'))
      return
    }
    await openLog(pair, signalId)

    const warnings: string[] = []
    if (exchangeMismatch(data.exchange, container.exchange)) {
      warnings.push(
        `warning: alert exchange "${String(data.exchange)}" differs from the bot's ${container.exchange}`,
      )
    }

    // What the bot holds on the pair.
    const held: HeldPosition = { long: false, short: false }
    for (const side of ['long', 'short'] as SignalSide[]) {
      const leg = side === 'long' ? container.long : container.short
      const n = await host.countHeld(leg.id, pair)
      if (n === undefined) {
        await finish(
          'failed',
          'Could not read the open deals; nothing was sent.',
          warnings,
        )
        reply(notOk("Could not read the bot's open deals, please retry."))
        return
      }
      held[side] = n > 0
    }

    const plan = manual
      ? manualPlan(action, data.size, held, settings)
      : strategyPlan(data.strategy, held, settings)
    if (plan.kind === 'refused') {
      await finish('refused', plan.reason, warnings)
      host.notice({
        uuid,
        action,
        kind: 'refused',
        reason: plan.reason,
        receivedAt,
      })
      reply(notOk(plan.reason))
      return
    }
    if (plan.kind === 'noop') {
      await finish('noop', plan.reason, warnings)
      reply(ok(plan.reason))
      return
    }
    const port = this.legPort(container, pair)
    const planText = [...warnings, ...plan.steps.map(describeStep)]
    const result = await runSignalPlan(plan.steps, port, () =>
      reply(ok(null, { plan: planText })),
    )
    if (result.outcome !== 'executed') {
      host.notice({
        uuid,
        action,
        kind: 'refused',
        reason: result.reason ?? 'Signal was not fully executed',
        receivedAt,
      })
    }
    await finish(result.outcome, result.reason, [...warnings, ...result.done])
    reply(
      result.outcome === 'failed'
        ? notOk(result.reason ?? 'Signal could not be executed')
        : ok(result.reason ?? null, { plan: planText }),
    )
  }

  /** The legs as the plan runner sees them, bound to one pair. */
  private legPort(container: SignalContainer, pair: string): SignalLegPort {
    const host = this.host
    const legId = (side: SignalSide) =>
      (side === 'long' ? container.long : container.short)!.id
    return {
      open: (side, size) =>
        host.callLeg(legId(side), 'openDealBySignal', [
          legId(side),
          pair,
          // Spec 347: a Signal Bot leg acts on every signal it is sent,
          // whatever its own start condition says.
          true,
          size ? { baseOrderSize: `${size}` } : undefined,
        ]),
      close: (side) =>
        host.callLeg(legId(side), 'closeDealBySignal', [pair, true, false]),
      add: (side, opts) => {
        if (opts.perc !== undefined) {
          return host.callLeg(legId(side), 'addFundsForAllDeals', [
            `${opts.perc}`,
            'base',
            pair,
            'perc',
            true,
          ])
        }
        const entry = (side === 'long' ? container.long : container.short)
          ?.entry
        const qty = opts.amount !== undefined ? `${opts.amount}` : entry?.qty
        const asset = entry?.asset === 'base' ? 'base' : 'quote'
        if (!qty || !(+qty > 0)) {
          throw new Error('No size to add: send "size" with the signal.')
        }
        if (
          opts.amount === undefined &&
          entry?.asset !== 'base' &&
          entry?.asset !== 'quote'
        ) {
          throw new Error(
            'The bot sizes entries as a share of balance; send "size" with the signal to add to an open deal.',
          )
        }
        return host.callLeg(legId(side), 'addFundsForAllDeals', [
          qty,
          asset,
          pair,
          'fixed',
          true,
        ])
      },
      reduce: (side, perc) =>
        host.callLeg(legId(side), 'reduceFundsInAllDeals', [
          `${perc}`,
          'base',
          pair,
          'perc',
          true,
        ]),
      settle: async (side) => {
        for (let i = 0; i < Math.max(1, SIGNAL_SETTLE.attempts); i++) {
          const n = await host
            .countHeld(legId(side), pair)
            .catch(() => undefined)
          if (n === 0) return true
          await host.sleep(SIGNAL_SETTLE.intervalMs)
        }
        return (
          (await host.countHeld(legId(side), pair).catch(() => undefined)) === 0
        )
      },
    }
  }
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== undefined && v !== null),
  ) as Partial<T>
}

/** What the log keeps of the payload: the strategy fields, never secrets. */
function payloadSummary(d: SignalWebhookData): string {
  const s = d.strategy
  const parts = [
    d.exchange !== undefined ? `exchange=${String(d.exchange)}` : '',
    d.price !== undefined ? `price=${String(d.price)}` : '',
    d.size !== undefined ? `size=${String(d.size)}` : '',
    d.timestamp !== undefined ? `timestamp=${String(d.timestamp)}` : '',
    s && typeof s === 'object'
      ? `strategy: ${[
          s.order_action,
          `${String(s.prev_market_position)}(${String(s.prev_market_position_size)})`,
          '→',
          `${String(s.market_position)}(${String(s.market_position_size)})`,
          `contracts ${String(s.order_contracts)}`,
        ].join(' ')}`
      : '',
  ].filter(Boolean)
  return parts.join(', ').slice(0, 500)
}
