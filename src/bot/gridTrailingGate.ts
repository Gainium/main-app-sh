/**
 * Spec 430 §4 / §7 — grid trailing up / down: who may switch it on, and the
 * settings rules a write must meet.
 *
 * Self-hosted has no gate: with no resolver installed everyone is allowed.
 * The cloud installs one at boot ({@link setGridTrailingAccessResolver}) that
 * answers from its beta registry.
 *
 * A write is refused only when it switches trailing ON that the stored bot
 * does not already have, so an edit that echoes the settings of a bot that
 * already trails never fails, and turning trailing off is always allowed.
 */
import { gridTrailingIneligible } from './gridTrailing'

export type GridTrailingAccess = {
  access: boolean
  /** False for a tester who may use it in paper trading only. */
  liveAllowed: boolean
  paperOnlyReason?: string
}

export type GridTrailingAccessResolver = (
  userId: string,
) => Promise<GridTrailingAccess>

export const GRID_TRAILING_NOT_AVAILABLE =
  'Grid trailing is in beta and not available for your account yet.'
export const GRID_TRAILING_PAPER_ONLY =
  'Grid trailing is paper-only during the beta.'

type TrailSettings = {
  trailingUp?: boolean | null
  trailingUpLimit?: number | string | null
  trailingDown?: boolean | null
  trailingDownLimit?: number | string | null
  topPrice?: number | string | null
  lowPrice?: number | string | null
  futures?: boolean | null
  coinm?: boolean | null
  futuresStrategy?: string | null
  strategy?: string | null
  orderFixedIn?: string | null
  tpSl?: boolean | null
  tpSlCondition?: string | null
  tpTopPrice?: number | string | null
  sl?: boolean | null
  slCondition?: string | null
  slLowPrice?: number | string | null
}

const n = (v: unknown) => {
  if (v === null || v === undefined || v === '') return NaN
  const x = +`${v}`
  return isFinite(x) ? x : NaN
}

/** The directions a write switches on that the stored bot did not have. */
export const newGridTrailingParts = (
  next: TrailSettings | null | undefined,
  stored: TrailSettings | null | undefined,
): string[] => {
  if (!next) return []
  const parts: string[] = []
  if (next.trailingUp === true && stored?.trailingUp !== true)
    parts.push('trailing up')
  if (next.trailingDown === true && stored?.trailingDown !== true)
    parts.push('trailing down')
  return parts
}

/**
 * The settings rule a write breaks, or null (spec 430 §4). `next` is the full
 * settings after the write.
 */
export const gridTrailingSettingsError = (
  next: TrailSettings | null | undefined,
): string | null => {
  if (!next || (next.trailingUp !== true && next.trailingDown !== true))
    return null
  const why = gridTrailingIneligible({
    futures: !!next.futures,
    coinm: !!next.coinm,
    strategy: next.strategy ?? undefined,
    orderFixedIn: next.orderFixedIn ?? undefined,
  })
  if (why) return why
  const top = n(next.topPrice)
  const low = n(next.lowPrice)
  if (next.futures) {
    return futuresTrailingError(next, top, low)
  }
  if (next.trailingUp === true) {
    const limit = n(next.trailingUpLimit)
    if (!isNaN(limit) && limit > 0 && limit <= top)
      return 'Trailing up limit must be above the top price'
    if (next.tpSl && next.tpSlCondition === 'priceReached') {
      const tp = n(next.tpTopPrice)
      if (isNaN(limit) || limit <= 0)
        return 'Set a trailing up limit at or below your take profit price'
      if (!isNaN(tp) && limit > tp)
        return 'Trailing up limit must be at or below your take profit price'
    }
  }
  if (next.trailingDown === true) {
    const floor = n(next.trailingDownLimit)
    if (isNaN(floor) || floor <= 0)
      return 'Set a trailing down limit: the lowest price the grid may extend to'
    if (floor >= low) return 'Trailing down limit must be below the low price'
    if (next.sl && next.slCondition === 'priceReached') {
      const sl = n(next.slLowPrice)
      if (!isNaN(sl) && floor < sl)
        return 'Trailing down limit must be at or above your stop loss price'
    }
  }
  return null
}

/**
 * Spec 433 §4.4: on futures both limits are required, and they must stay
 * inside the price stops. LONG and NEUTRAL grids keep take profit above
 * (`tpTopPrice`) and stop loss below (`slLowPrice`); SHORT grids keep them
 * the other way round in the same fields.
 */
const futuresTrailingError = (
  next: TrailSettings,
  top: number,
  low: number,
): string | null => {
  const short = next.futuresStrategy === 'SHORT'
  const tp =
    next.tpSl && next.tpSlCondition === 'priceReached'
      ? n(next.tpTopPrice)
      : NaN
  const sl =
    next.sl && next.slCondition === 'priceReached' ? n(next.slLowPrice) : NaN
  const above = short
    ? { price: sl, name: 'stop loss' }
    : { price: tp, name: 'take profit' }
  const below = short
    ? { price: tp, name: 'take profit' }
    : { price: sl, name: 'stop loss' }
  if (next.trailingUp === true) {
    const limit = n(next.trailingUpLimit)
    if (isNaN(limit) || limit <= 0)
      return 'Set a trailing up limit: the highest price the grid may move to'
    if (limit <= top) return 'Trailing up limit must be above the top price'
    if (!isNaN(above.price) && above.price > 0 && limit > above.price)
      return `Trailing up limit must be at or below your ${above.name} price`
  }
  if (next.trailingDown === true) {
    const limit = n(next.trailingDownLimit)
    if (isNaN(limit) || limit <= 0)
      return 'Set a trailing down limit: the lowest price the grid may move to'
    if (limit >= low) return 'Trailing down limit must be below the low price'
    if (!isNaN(below.price) && below.price > 0 && limit < below.price)
      return `Trailing down limit must be at or above your ${below.name} price`
  }
  return null
}

export class GridTrailingGate {
  private static _instance: GridTrailingGate | null = null
  static getInstance(): GridTrailingGate {
    if (!GridTrailingGate._instance) {
      GridTrailingGate._instance = new GridTrailingGate()
    }
    return GridTrailingGate._instance
  }

  private resolver: GridTrailingAccessResolver | null = null

  setResolver(resolver: GridTrailingAccessResolver | null) {
    this.resolver = resolver
  }

  /** Never throws: an unreadable answer refuses the request in hand. */
  async access(userId: string | null | undefined): Promise<GridTrailingAccess> {
    if (!this.resolver) return { access: true, liveAllowed: true }
    if (!userId) return { access: false, liveAllowed: false }
    try {
      return await this.resolver(`${userId}`)
    } catch {
      return { access: false, liveAllowed: false }
    }
  }

  async refusal(
    userId: string | null | undefined,
    paperContext: boolean,
    parts: string[],
  ): Promise<string | null> {
    if (!parts.length) return null
    const a = await this.access(userId)
    if (!a.access) return GRID_TRAILING_NOT_AVAILABLE
    if (!paperContext && !a.liveAllowed)
      return a.paperOnlyReason ?? GRID_TRAILING_PAPER_ONLY
    return null
  }
}

export const setGridTrailingAccessResolver = (
  resolver: GridTrailingAccessResolver | null,
) => GridTrailingGate.getInstance().setResolver(resolver)

/**
 * The refusal for a grid settings write, or null to go ahead. `next` is the
 * full settings after the write; `stored` is absent for a new bot.
 */
export const gridTrailingRefusal = async (
  userId: string | null | undefined,
  paperContext: boolean,
  next: TrailSettings | null | undefined,
  stored: TrailSettings | null | undefined,
): Promise<string | null> => {
  const access = await GridTrailingGate.getInstance().refusal(
    userId,
    paperContext,
    newGridTrailingParts(next, stored),
  )
  if (access) return access
  return gridTrailingSettingsError(next)
}
