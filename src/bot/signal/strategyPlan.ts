/**
 * Spec 347 — TradingView strategy mode.
 *
 * The alert carries the strategy's position after the order filled. It is
 * read as the TARGET position for the pair and turned into the steps that take
 * the bot from what it holds to that target. Sizes are used only as ratios;
 * the bot's own settings decide how big a deal is.
 *
 * Pure: payload + held position + options → plan.
 */
import {
  isUnrendered,
  parseMarketPosition,
  parseSignalNumber,
  type SignalSide,
} from './signalPayload'
import {
  type HeldPosition,
  type SignalPlan,
  type SignalStep,
  opposite,
  reversal,
} from './signalPlanTypes'

/** `strategy` block of the alert template (spec 347 §Input mode 1). */
export type StrategyPayload = {
  order_action?: unknown
  prev_market_position?: unknown
  market_position?: unknown
  prev_market_position_size?: unknown
  market_position_size?: unknown
  order_contracts?: unknown
}

export type StrategyPlanOptions = {
  /** Trade the short side (spot default off). */
  allowShort: boolean
  /** Open a position the strategy holds but the bot does not (prev = same side). */
  openOnReconcile: boolean
}

/** A reduce at or above this share of the position closes it. */
export const FULL_EXIT_RATIO = 0.999

const refused = (reason: string): SignalPlan => ({ kind: 'refused', reason })
const noop = (reason: string): SignalPlan => ({ kind: 'noop', reason })
const steps = (s: SignalStep[]): SignalPlan => ({ kind: 'steps', steps: s })

export function strategyPlan(
  payload: StrategyPayload | undefined,
  held: HeldPosition,
  opts: StrategyPlanOptions,
): SignalPlan {
  if (!payload || typeof payload !== 'object') {
    return refused(
      'Strategy signal has no "strategy" block. Use the alert message generated on the bot page.',
    )
  }
  for (const field of ['market_position', 'prev_market_position'] as const) {
    if (isUnrendered(payload[field])) {
      return refused(
        `Strategy field "${field}" is empty or was not filled by TradingView ("{{…}}" left as text). Create the alert on a strategy, not an indicator.`,
      )
    }
  }
  const now = parseMarketPosition(payload.market_position)
  const prev = parseMarketPosition(payload.prev_market_position)
  if (!now || !prev) {
    return refused(
      `Strategy position "${String(!now ? payload.market_position : payload.prev_market_position)}" is not one of long, short, flat.`,
    )
  }

  if (now === 'flat') {
    const close: SignalStep[] = []
    if (held.long) close.push({ kind: 'close', side: 'long' })
    if (held.short) close.push({ kind: 'close', side: 'short' })
    return close.length
      ? steps(close)
      : noop('Strategy is flat and the bot holds nothing on this pair.')
  }

  const side: SignalSide = now
  const other = opposite(side)
  const sideAllowed = side === 'long' || opts.allowShort

  // Holding the opposite side: close it, then open this side (reconcile).
  if (held[other]) {
    if (!sideAllowed) {
      return steps([{ kind: 'close', side: other }])
    }
    if (held[side]) {
      // Both open (should not happen): flatten the wrong side only.
      return steps([{ kind: 'close', side: other }])
    }
    return steps(reversal(side))
  }

  if (!sideAllowed) {
    return noop(
      'Strategy is short but this bot does not trade the short side (Allow short is off).',
    )
  }

  if (!held[side]) {
    if (prev !== side) return steps([{ kind: 'open', side }])
    if (opts.openOnReconcile) return steps([{ kind: 'open', side }])
    return noop(
      `Strategy is already ${side} but the bot holds no ${side} deal on this pair (it was closed by the bot or by hand). Not opening mid-trade: "Open on reconcile" is off. The next strategy entry opens a deal.`,
    )
  }

  // Bot holds this side already.
  if (prev !== side) {
    return noop(
      `Strategy entered ${side} and the bot already holds a ${side} deal on this pair.`,
    )
  }
  const prevSize = parseSignalNumber(payload.prev_market_position_size)
  const size = parseSignalNumber(payload.market_position_size)
  if (prevSize === undefined || size === undefined) {
    return refused(
      'Strategy position sizes are missing or not numbers ("prev_market_position_size", "market_position_size"), so the change cannot be sized.',
    )
  }
  if (size === prevSize) {
    return noop(`Strategy ${side} position size did not change.`)
  }
  if (!(prevSize > 0)) {
    return refused(
      'Strategy previous position size is 0, so the change cannot be sized.',
    )
  }
  const contracts = parseSignalNumber(payload.order_contracts)
  const delta =
    contracts !== undefined ? Math.abs(contracts) : Math.abs(size - prevSize)
  const ratio = delta / prevSize
  if (!(ratio > 0)) {
    return noop('Strategy order size is 0; nothing to change.')
  }
  if (size < prevSize) {
    if (ratio >= FULL_EXIT_RATIO || size <= 0) {
      return steps([{ kind: 'close', side }])
    }
    return steps([{ kind: 'reduce', side, perc: ratio * 100 }])
  }
  return steps([{ kind: 'add', side, perc: ratio * 100 }])
}
