/**
 * Spec 408 §12 — who may switch on the new trailing parts.
 *
 * Gated: trailing on the base order (`entryExecution.trail`), on DCA orders
 * (`dcaExecution.trail`), on add / reduce funds (`execution.trail`), and the
 * combo take profit trail (`trailingTp` on a combo bot). Not gated: the DCA
 * bot's trailing take profit / stop loss (`trailingTp`, `trailingSl`), which
 * every user has had for years.
 *
 * Self-hosted has no gate: with no resolver installed everyone is allowed.
 * The cloud installs one at boot ({@link setTrailingAccessResolver}) that
 * answers from its beta registry.
 *
 * A write is refused only when it switches a gated part ON that the stored
 * bot does not already have, so an edit that echoes the whole settings object
 * of a bot that already trails never fails. Revoking access stops new
 * trailing; bots and deals already trailing keep running.
 */
import type { OrderExecution } from '../../types'

export type TrailingAccess = {
  access: boolean
  /** False for a tester who may use it in paper trading only. */
  liveAllowed: boolean
  /** Shown when a live write is refused for a paper-only tester. */
  paperOnlyReason?: string
}

export type TrailingAccessResolver = (userId: string) => Promise<TrailingAccess>

export const TRAILING_NOT_AVAILABLE =
  'Trailing orders are in beta and not available for your account yet.'
export const TRAILING_PAPER_ONLY =
  'Trailing orders are paper-only during the beta.'

type TrailSettings = {
  entryExecution?: Partial<OrderExecution> | null
  dcaExecution?: Partial<OrderExecution> | null
  trailingTp?: boolean | null
}

const on = (e?: Partial<OrderExecution> | null) => !!e?.trail

/**
 * The gated parts a settings write switches on: the parts on in `next` and
 * not in `stored` (absent for a new bot). `combo` gates `trailingTp`.
 */
export const newTrailingParts = (
  next: TrailSettings | null | undefined,
  stored: TrailSettings | null | undefined,
  combo: boolean,
): string[] => {
  if (!next) return []
  const parts: string[] = []
  if (on(next.entryExecution) && !on(stored?.entryExecution))
    parts.push('base order')
  if (on(next.dcaExecution) && !on(stored?.dcaExecution))
    parts.push('DCA orders')
  if (combo && next.trailingTp === true && stored?.trailingTp !== true)
    parts.push('take profit')
  return parts
}

export class TrailingExecutionGate {
  private static _instance: TrailingExecutionGate | null = null
  static getInstance(): TrailingExecutionGate {
    if (!TrailingExecutionGate._instance) {
      TrailingExecutionGate._instance = new TrailingExecutionGate()
    }
    return TrailingExecutionGate._instance
  }

  private resolver: TrailingAccessResolver | null = null

  setResolver(resolver: TrailingAccessResolver | null) {
    this.resolver = resolver
  }

  /** Never throws: an unreadable answer refuses the request in hand. */
  async access(userId: string | null | undefined): Promise<TrailingAccess> {
    if (!this.resolver) return { access: true, liveAllowed: true }
    if (!userId) return { access: false, liveAllowed: false }
    try {
      return await this.resolver(`${userId}`)
    } catch {
      return { access: false, liveAllowed: false }
    }
  }

  /** The refusal reason for switching gated parts on, or null to go ahead. */
  async refusal(
    userId: string | null | undefined,
    paperContext: boolean,
    parts: string[],
  ): Promise<string | null> {
    if (!parts.length) return null
    const a = await this.access(userId)
    if (!a.access) return TRAILING_NOT_AVAILABLE
    if (!paperContext && !a.liveAllowed)
      return a.paperOnlyReason ?? TRAILING_PAPER_ONLY
    return null
  }
}

export const setTrailingAccessResolver = (
  resolver: TrailingAccessResolver | null,
) => TrailingExecutionGate.getInstance().setResolver(resolver)

/** A refusal for a settings write (create: `stored` absent), or null. */
export const trailingSettingsRefusal = (
  userId: string | null | undefined,
  paperContext: boolean,
  next: TrailSettings | null | undefined,
  stored: TrailSettings | null | undefined,
  combo: boolean,
) =>
  TrailingExecutionGate.getInstance().refusal(
    userId,
    paperContext,
    newTrailingParts(next, stored, combo),
  )

/**
 * Spec 408 §12.1: the `comboTrailOptIn` a combo settings write stores, or
 * undefined when the write leaves the trailing take profit untouched. Combo
 * bots created before spec 408 can carry `trailingTp: true` that no owner
 * ever saw; the engine trails only with this marker. A write that keeps the
 * trail on opts in only where this owner may switch it on (an echo of a
 * pre-feature flag is not refused, it just stays off).
 */
export const comboTrailOptIn = async (
  userId: string | null | undefined,
  paperContext: boolean,
  next: { trailingTp?: boolean | null },
  stored: { trailingTp?: boolean | null; comboTrailOptIn?: boolean | null } | null | undefined,
): Promise<boolean | undefined> => {
  if (next.trailingTp === undefined) return undefined
  if (next.trailingTp !== true) return false
  if (stored?.trailingTp === true && stored.comboTrailOptIn === true) return true
  return !(await TrailingExecutionGate.getInstance().refusal(
    userId,
    paperContext,
    ['take profit'],
  ))
}

/** A refusal for an add / reduce funds request, or null. */
export const trailingFundsRefusal = (
  userId: string | null | undefined,
  paperContext: boolean,
  execution: Partial<OrderExecution> | null | undefined,
) =>
  TrailingExecutionGate.getInstance().refusal(
    userId,
    paperContext,
    on(execution) ? ['funds'] : [],
  )
