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
  readSignalId,
  isTestSignal,
  signalPairKey,
  staleSignalReason,
  type SignalSide,
} from './signalPayload'
import { describeStep, type HeldPosition } from './signalPlanTypes'
import {
  resolveSignalPair,
  type SignalMarket,
  type SignalPairFilters,
} from './signalPairs'
import {
  deferred,
  runSignalPlan,
  type SignalLegPort,
} from './signalOrchestrator'
import { strategyPlan, type StrategyPayload } from './strategyPlan'
import {
  SIGNAL_LOG_TTL_MS,
  SignalLogEntry,
  type SignalLogDoc,
  type SignalLogStore,
} from './signalLog'

const logPrefix = '[SignalBot]'

/** How long a reversal waits for the old side to close: 60 s. */
export const SIGNAL_SETTLE = { attempts: 120, intervalMs: 500 }

/** How long an open is given to show up as a deal: 30 s. */
export const SIGNAL_OPEN_CONFIRM = { attempts: 60, intervalMs: 500 }

export { SIGNAL_LOG_TTL_MS }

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
  /** Validate and plan only; nothing is traded. */
  test?: unknown
  receivedAt?: number
  signalId?: string
  replayed?: boolean
}

export type SignalLeg = {
  id: string
  uuid: string
  strategy: StrategyEnum
  /** The leg's own status: a leg can fail to start while its bot shows open. */
  status?: string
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
  /**
   * Max open deals for the whole bot (both sides together); undefined or 0 =
   * no limit. Each leg also carries it, but a leg only counts its own side.
   */
  maxOpenDeals?: number
  /** COIN-M futures: pairs share the base asset, not the quote. */
  coinm?: boolean
  /** The filters new pairs must pass (`effectivePairFilters`). */
  pairFilters?: SignalPairFilters
  long?: SignalLeg
  short?: SignalLeg
}

export type { SignalLogDoc }

export type SignalReply = {
  status: StatusEnum
  reason: string | null
  data: unknown
}

export interface SignalWebhookHost extends SignalLogStore {
  findContainer(uuid: string): Promise<SignalContainer | undefined>
  /** True when the leg is loaded in this bot service. */
  legRunning(legId: string): boolean
  /** Wait for a leg the service is still re-loading. */
  awaitLegReady(legUuid: string, deadline: number): Promise<'ready' | 'expired'>
  claim(key: string): Promise<boolean>
  /** Ids of the leg's open + opening deals on the pair; undefined = unreadable. */
  heldDeals(legId: string, symbol: string): Promise<string[] | undefined>
  /**
   * Open + opening deals of these legs on every pair, leaving out
   * `excludeDealIds`; undefined = unreadable.
   */
  openDealCount(
    legIds: string[],
    excludeDealIds?: string[],
  ): Promise<number | undefined>
  /** The deal the leg created on the pair at or after `since`, if any. */
  findNewDeal(
    legId: string,
    symbol: string,
    since: number,
  ): Promise<{ id: string; status: string } | undefined>
  /** The leg's latest error message since `since` (why an open failed). */
  lastLegError(legId: string, since: number): Promise<string | undefined>
  /** Post a worker method to the leg. Throws when the leg is not running. */
  callLeg(legId: string, method: string, args: unknown[]): Promise<void>
  /** The exchange's markets; undefined = unreadable. */
  markets(exchange: string): Promise<SignalMarket[] | undefined>
  /**
   * Add a market to both sides of the Signal Bot (serialised per bot) and
   * wait until both trade it. Throws with a reason the user can read.
   */
  addPair(containerId: string, market: SignalMarket): Promise<void>
  notice(notice: WebhookSignalNotice): void
  sleep(ms: number): Promise<void>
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

/**
 * Opens dispatched but not yet confirmed, per Signal Bot. Signals for
 * different pairs run in parallel, so the max-open-deals check counts these
 * too: two alerts at once can't both take the last free slot.
 */
const pendingOpens = new Map<string, number>()
const reserveOpen = (id: string, n: number) =>
  pendingOpens.set(id, (pendingOpens.get(id) ?? 0) + n)
const releaseOpen = (id: string) => {
  const left = (pendingOpens.get(id) ?? 0) - 1
  if (left > 0) pendingOpens.set(id, left)
  else pendingOpens.delete(id)
}

/**
 * Deals that a running reversal (a plan that closes, then opens) is closing,
 * per Signal Bot. The max-open-deals check of a signal on another pair leaves
 * them out: the reversal frees that slot itself and its open is already in
 * `pendingOpens`, so counting both made two simultaneous reversals refuse
 * each other's open (the pair was closed and left flat).
 */
const closingDeals = new Map<string, Map<symbol, string[]>>()
/**
 * Per Signal Bot: from reading the open-deal count to reserving the plan's
 * opens and closes is one critical section, so a signal on another pair never
 * reads the count before a running plan's reservation and its pending opens
 * after it.
 */
const capacityMutex = new IdMutex(undefined, 30_000)
const otherClosingDeals = (id: string, own: symbol) =>
  [...(closingDeals.get(id)?.entries() ?? [])]
    .filter(([k]) => k !== own)
    .flatMap(([, ids]) => ids)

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
      // Not attributable to anyone: server log only.
      reply(notOk('Signal Bot not found'))
      return
    }
    const manual = action !== WebhookActionEnum.strategy
    const test = isTestSignal(data)
    const log = new SignalLogEntry(host, container, data, {
      payloadSummary: payloadSummary(data),
    })
    const receivedAt = log.receivedAt
    const symbolText =
      typeof data.symbol === 'string' ? data.symbol.slice(0, 64) : ''
    const refuse = async (
      reason: string,
      symbol = symbolText,
      kind: WebhookSignalNotice['kind'] = 'refused',
      plan?: string[],
    ) => {
      if (test) {
        await log.finish('test', {
          reason: `Would be refused: ${reason}`,
          symbol,
          plan,
        })
        reply(ok(`Test signal: would be refused: ${reason}`, { test: true }))
        return
      }
      await log.finish('refused', { reason, symbol, plan })
      host.notice({ uuid, action, kind, reason, receivedAt })
      logger.warn(`${logPrefix} ${container.id} ${action} refused: ${reason}`)
      reply(notOk(reason))
    }

    // Too late on our side (queued / replayed): never run a signal late.
    const now = host.now()
    if (
      webhookSignalExpired(data.receivedAt, now, webhookSignalMaxAgeMs(action))
    ) {
      return refuse(
        webhookSignalExpiredReason(
          action,
          webhookSignalAgeMs(data.receivedAt, now),
        ),
        symbolText,
        'expired',
      )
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
      if (leg.status && !legActive(leg.status)) {
        const side = leg.strategy === StrategyEnum.short ? 'short' : 'long'
        return refuse(
          `The ${side} side of this Signal Bot is not running: it did not start (see the bot messages for why). Fix that, then stop and start the bot.`,
        )
      }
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
    // Spec 347: pairs come from the signal. A pair the bot holds is used as
    // is; a new one must be a market of the exchange and pass the filters,
    // and is added to both sides before its first open.
    const resolved = resolveSignalPair(
      data.symbol,
      container.long.pairs,
      await host.markets(container.exchange).catch(() => undefined),
      container.pairFilters ?? {},
      { exchange: container.exchange, coinm: container.coinm },
    )
    if (resolved.kind === 'refused') return refuse(resolved.reason)
    const pair =
      resolved.kind === 'held' ? resolved.pair : resolved.market.symbol
    const newMarket = resolved.kind === 'new' ? resolved.market : undefined
    /** A held pair the filters now exclude: it may close, never open. */
    const filteredReason =
      resolved.kind === 'held' ? resolved.filtered : undefined
    const signalId = readSignalId(data.signal_id)
    await log.open(pair, signalId)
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
      receivedAt,
    )
    if (stale) return refuse(stale, pair)

    // Copies of one signal: the API's own replay copy, then the sender's id.
    // A test signal claims nothing: the real one must still run.
    if (!test) {
      const duplicate =
        (data.signalId && !(await host.claim(data.signalId))) ||
        (signalId &&
          !(await host.claim(`signal:${container.id}:${pair}:${signalId}`)))
      if (duplicate) {
        await log.finish('duplicate', {
          reason: 'duplicate signal',
          symbol: pair,
        })
        reply(ok('duplicate signal'))
        return
      }
    }

    const warnings: string[] = []
    if (exchangeMismatch(data.exchange, container.exchange)) {
      warnings.push(
        `warning: alert exchange "${String(data.exchange)}" differs from the bot's ${container.exchange}`,
      )
    }

    // What the bot holds on the pair.
    const held: HeldPosition = { long: false, short: false }
    const heldIds: Record<SignalSide, string[]> = { long: [], short: [] }
    for (const side of ['long', 'short'] as SignalSide[]) {
      const leg = side === 'long' ? container.long : container.short
      const ids = await host.heldDeals(leg.id, pair)
      if (ids === undefined) {
        const reason = 'Could not read the open deals; nothing was sent.'
        if (test) return refuse(reason, pair)
        await log.finish('failed', { reason, plan: warnings, symbol: pair })
        host.notice({ uuid, action, kind: 'refused', reason, receivedAt })
        reply(notOk("Could not read the bot's open deals, please retry."))
        return
      }
      heldIds[side] = ids
      held[side] = ids.length > 0
    }

    const plan = manual
      ? manualPlan(action, data.size, held, settings)
      : strategyPlan(data.strategy, held, settings)
    if (plan.kind === 'refused') {
      return refuse(plan.reason, pair, 'refused', warnings)
    }
    if (plan.kind === 'noop') {
      await log.finish('noop', {
        reason: test ? `Would do nothing: ${plan.reason}` : plan.reason,
        plan: warnings,
        symbol: pair,
      })
      reply(ok(plan.reason, test ? { test: true } : null))
      return
    }
    // Max open deals is for the whole bot, long and short together.
    let steps = plan.steps
    let limitReason: string | undefined
    const opens = steps.filter((s) => s.kind === 'open').length
    const max = container.maxOpenDeals
    const closingKey = Symbol(pair)
    let capacityLocked = false
    const unlockCapacity = () => {
      if (capacityLocked) {
        capacityLocked = false
        capacityMutex.release(container.id)
      }
    }
    let reserved = 0
    let closingIds: string[] = []
    let planText: string[] = []
    try {
      if (opens && max && max > 0) {
        await capacityMutex.lock(container.id)
        capacityLocked = true
        const total = await host.openDealCount(
          [container.long.id, container.short.id],
          otherClosingDeals(container.id, closingKey),
        )
        if (total === undefined) {
          const reason = 'Could not read the open deals; nothing was sent.'
          if (test) return refuse(reason, pair)
          await log.finish('failed', { reason, plan: warnings, symbol: pair })
          host.notice({ uuid, action, kind: 'refused', reason, receivedAt })
          reply(notOk("Could not read the bot's open deals, please retry."))
          return
        }
        const closedFirst = steps
          .filter((s) => s.kind === 'close')
          .reduce((n, s) => n + heldIds[s.side].length, 0)
        const after =
          total + (pendingOpens.get(container.id) ?? 0) - closedFirst
        if (after + opens > max) {
          const why = `This bot already holds ${total} open deal${
            total === 1 ? '' : 's'
          } and its Max open deals is ${max}, so no new deal was opened on ${pair}.`
          const firstOpen = steps.findIndex((s) => s.kind === 'open')
          // Keep what comes before the open (a reversal's close); drop the
          // wait that only existed for the open.
          steps = steps
            .slice(0, firstOpen)
            .filter((s, i, a) => !(s.kind === 'settle' && i === a.length - 1))
          if (!steps.length) return refuse(why, pair, 'refused', warnings)
          limitReason = why
        }
      }
      if (filteredReason && steps.some((s) => s.kind === 'open')) {
        const firstOpen = steps.findIndex((s) => s.kind === 'open')
        steps = steps
          .slice(0, firstOpen)
          .filter((s, i, a) => !(s.kind === 'settle' && i === a.length - 1))
        if (!steps.length) {
          return refuse(filteredReason, pair, 'refused', warnings)
        }
        limitReason = `${filteredReason} The open was skipped.`
      }
      if (newMarket) {
        const firstOpen = steps.findIndex((s) => s.kind === 'open')
        if (firstOpen >= 0) {
          steps = [
            ...steps.slice(0, firstOpen),
            { kind: 'addPair', symbol: newMarket.symbol },
            ...steps.slice(firstOpen),
          ]
        }
      }
      planText = [
        ...warnings,
        ...steps.map(describeStep),
        ...(limitReason ? [`skip open: ${limitReason}`] : []),
      ]
      if (test) {
        await log.finish('test', {
          reason: limitReason
            ? `Test signal: nothing was traded. ${limitReason}`
            : 'Test signal: nothing was traded.',
          plan: planText,
          dealIds: [...heldIds.long, ...heldIds.short],
          symbol: pair,
        })
        reply(
          ok('Test signal: nothing was traded.', {
            test: true,
            plan: planText,
          }),
        )
        return
      }
      reserved = steps.filter((s) => s.kind === 'open').length
      reserveOpen(container.id, reserved)
      closingIds = reserved
        ? steps.flatMap((s) => (s.kind === 'close' ? heldIds[s.side] : []))
        : []
      if (closingIds.length) {
        const own = closingDeals.get(container.id) ?? new Map()
        own.set(closingKey, closingIds)
        closingDeals.set(container.id, own)
      }
    } finally {
      unlockCapacity()
    }
    const basePort = this.legPort(container, pair, heldIds, receivedAt)
    const releaseClosing = () => {
      const own = closingDeals.get(container.id)
      if (!own?.delete(closingKey)) return
      if (!own.size) closingDeals.delete(container.id)
    }
    const port: SignalLegPort = {
      ...basePort,
      confirmOpen: async (side) => {
        try {
          return await basePort.confirmOpen(side)
        } finally {
          if (reserved > 0) {
            reserved--
            releaseOpen(container.id)
          }
        }
      },
    }
    const result = await runSignalPlan(steps, port, () =>
      reply(ok(limitReason ?? null, { plan: planText })),
    ).finally(() => {
      while (reserved > 0) {
        reserved--
        releaseOpen(container.id)
      }
      releaseClosing()
    })
    if (limitReason && result.outcome === 'executed') {
      result.outcome = 'partial'
      result.reason = limitReason
    }
    if (result.outcome !== 'executed') {
      // Accepted, then failed: the same notice path as a refusal.
      host.notice({
        uuid,
        action,
        kind: 'refused',
        reason: result.reason ?? 'Signal was not fully executed',
        receivedAt,
      })
    }
    await log.finish(result.outcome, {
      reason: result.reason,
      plan: [...warnings, ...result.done],
      dealIds: result.dealIds,
      symbol: pair,
    })
    reply(
      result.outcome === 'failed'
        ? notOk(result.reason ?? 'Signal could not be executed')
        : ok(result.reason ?? null, { plan: planText }),
    )
  }

  /** The legs as the plan runner sees them, bound to one pair. */
  private legPort(
    container: SignalContainer,
    pair: string,
    heldIds: Record<SignalSide, string[]>,
    since: number,
  ): SignalLegPort {
    const host = this.host
    const legId = (side: SignalSide) =>
      (side === 'long' ? container.long : container.short)!.id
    return {
      heldDealIds: (side) => heldIds[side],
      addPair: async (symbol) => {
        const market = (await host.markets(container.exchange))?.find(
          (m) => m.symbol === symbol,
        )
        if (!market) {
          throw new Error(
            `Could not read the market ${symbol} on ${container.exchange}; the pair was not added.`,
          )
        }
        await host.addPair(container.id, market)
      },
      confirmOpen: async (side) => {
        const id = legId(side)
        for (let i = 0; i < Math.max(1, SIGNAL_OPEN_CONFIRM.attempts); i++) {
          const deal = await host
            .findNewDeal(id, pair, since)
            .catch(() => undefined)
          if (deal && deal.status !== 'error' && deal.status !== 'canceled') {
            return { ok: true, dealId: deal.id }
          }
          if (deal) {
            const why = await host
              .lastLegError(id, since)
              .catch(() => undefined)
            return {
              ok: false,
              reason: `The ${side} deal on ${pair} was not opened${why ? `: ${why}` : ''}.`,
            }
          }
          await host.sleep(SIGNAL_OPEN_CONFIRM.intervalMs)
        }
        const why = await host.lastLegError(id, since).catch(() => undefined)
        return {
          ok: false,
          reason: `No ${side} deal was opened on ${pair} within ${
            (SIGNAL_OPEN_CONFIRM.attempts * SIGNAL_OPEN_CONFIRM.intervalMs) /
            1000
          }s${why ? `: ${why}` : ' (see the bot messages for the exchange reason)'}.`,
        }
      },
      open: (side, size) =>
        host.callLeg(legId(side), 'openDealBySignal', [
          legId(side),
          pair,
          // Spec 347: a Signal Bot leg acts on every signal it is sent,
          // whatever its own start condition says.
          true,
          size ? { baseOrderSize: `${size}` } : undefined,
        ]),
      // The bot's signal close execution (market when unset); the leg
      // closes the pair's deal that way, the settle below waits for it.
      close: (side) =>
        host.callLeg(legId(side), 'closeDealBySignal', [
          pair,
          true,
          false,
          null,
          container.signalSettings?.closeExecution ?? null,
        ]),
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
            .heldDeals(legId(side), pair)
            .catch(() => undefined)
          if (n?.length === 0) return true
          await host.sleep(SIGNAL_SETTLE.intervalMs)
        }
        return (
          (await host.heldDeals(legId(side), pair).catch(() => undefined))
            ?.length === 0
        )
      },
    }
  }
}

const legActive = (status: string) =>
  status === 'open' || status === 'range' || status === 'error'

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
