/**
 * Spec `408` — trailing in the order execution block. Pure decision logic:
 * the §3 trailing rule (move the best price, move the trigger toward the
 * price and never back, test the fire condition, expiry), which side a stage
 * trails on, which levels a price has reached, and the execution a trailing
 * fire uses (§2.3). No I/O: the engine (`dcaHelper` / `comboHelper`) persists
 * the state and sends the orders.
 *
 * The parity fixtures in `specs/408.trailing-fixtures.json` are the contract
 * this module and the backtester both reproduce (§8.3).
 */
import type {
  OrderExecution,
  OrderExecutionMode,
  TrailOnExpire,
} from '../../../types'

/**
 * `buy`: best = lowest price since start, fires when price rises back to
 * best × (1 + d). `sell`: best = highest, fires when price falls back to
 * best × (1 − d). Spec §3.1.
 */
export type TrailSide = 'buy' | 'sell'

export type TrailState = {
  startedAt: number
  startPrice: number
  best: number
  trigger: number
  /** ms; 0 = no limit */
  expiresAt: number
}

export type TrailStep = {
  state: TrailState
  /** price turned back to the trigger on this update */
  fired: boolean
  /** the time ran out on this update (tested before the price, §3 fixtures) */
  expired: boolean
}

/** Trailing distance when the setting is absent. Spec §2.1. */
export const DEFAULT_TRAIL_PERC = 1
export const MIN_TRAIL_PERC = 0.1
export const MAX_TRAIL_PERC = 10
export const MAX_TRAIL_EXPIRE_MIN = 10_080

/** Trailing on for a stage's execution (absent / false = off). */
export const isTrailOn = (e: OrderExecution | null | undefined): boolean =>
  !!e && typeof e === 'object' && e.trail === true

/** `trailPerc`, or the default when absent or out of range. */
export const trailPercOf = (
  e: Pick<OrderExecution, 'trailPerc'> | null | undefined,
): number => {
  const n = Number(e?.trailPerc)
  return Number.isFinite(n) && n >= MIN_TRAIL_PERC && n <= MAX_TRAIL_PERC
    ? n
    : DEFAULT_TRAIL_PERC
}

/** Milliseconds before a trailing entry / add / reduce gives up; 0 = never. */
export const trailExpireMsOf = (
  e: Pick<OrderExecution, 'trailExpireMin'> | null | undefined,
): number => {
  const n = Number(e?.trailExpireMin)
  return Number.isFinite(n) && n > 0
    ? Math.min(n, MAX_TRAIL_EXPIRE_MIN) * 60_000
    : 0
}

export const trailOnExpireOf = (
  e: Pick<OrderExecution, 'trailOnExpire'> | null | undefined,
): TrailOnExpire => (e?.trailOnExpire === 'market' ? 'market' : 'cancel')

/** The trigger price for a best price. Spec §3.1. */
export const trailTrigger = (side: TrailSide, best: number, d: number) =>
  side === 'buy' ? best * (1 + d / 100) : best * (1 - d / 100)

/** Start a trail at `price` (the start point's price). */
export const startTrail = (p: {
  side: TrailSide
  d: number
  price: number
  now: number
  /** 0 = no limit */
  expireMs?: number
}): TrailState => ({
  startedAt: p.now,
  startPrice: p.price,
  best: p.price,
  trigger: trailTrigger(p.side, p.price, p.d),
  expiresAt: (p.expireMs ?? 0) > 0 ? p.now + (p.expireMs ?? 0) : 0,
})

/**
 * One price update. Expiry is tested first; then the best price moves, then
 * the trigger (only toward the price), then the fire condition — so a single
 * update can never both set a new extreme and fire. Spec §3.1.
 */
export const stepTrail = (
  state: TrailState,
  p: { side: TrailSide; d: number; price: number; now: number },
): TrailStep => {
  if (state.expiresAt > 0 && p.now >= state.expiresAt) {
    return { state, fired: false, expired: true }
  }
  if (!Number.isFinite(p.price) || p.price <= 0) {
    return { state, fired: false, expired: false }
  }
  const buy = p.side === 'buy'
  const newExtreme = buy ? p.price < state.best : p.price > state.best
  const best = newExtreme ? p.price : state.best
  const candidate = trailTrigger(p.side, best, p.d)
  const trigger = buy
    ? Math.min(state.trigger, candidate)
    : Math.max(state.trigger, candidate)
  const next = { ...state, best, trigger }
  const fired =
    !newExtreme && (buy ? p.price >= trigger : p.price <= trigger)
  return { state: next, fired, expired: false }
}

/** Has `price` reached a level on this side (buy: at or below it). */
export const levelReached = (side: TrailSide, level: number, price: number) =>
  side === 'buy' ? price <= level : price >= level

/**
 * Indexes of `levels` that `price` has reached and that are not waiting yet,
 * joined to `waiting`, ascending. Spec §4.2: any further level price passes
 * while the deal trails joins the wait.
 */
export const joinLevels = (
  side: TrailSide,
  levels: number[],
  price: number,
  waiting: number[],
): number[] => {
  const set = new Set(waiting)
  levels.forEach((level, i) => {
    if (Number.isFinite(level) && level > 0 && levelReached(side, level, price)) {
      set.add(i)
    }
  })
  return [...set].sort((a, b) => a - b)
}

/** Base order, DCA orders, add funds: buy side for a long bot. Spec §3.1. */
export const entryTrailSide = (isLong: boolean): TrailSide =>
  isLong ? 'buy' : 'sell'

/** Take profit / stop loss / reduce funds: sell side for a long bot. */
export const exitTrailSide = (isLong: boolean): TrailSide =>
  isLong ? 'sell' : 'buy'

export const fundsTrailSide = (
  kind: 'add' | 'reduce',
  isLong: boolean,
): TrailSide => (kind === 'add' ? entryTrailSide(isLong) : exitTrailSide(isLong))

export type TrailStage = 'entry' | 'dca' | 'add' | 'reduce' | 'tp' | 'sl'

/** Modes a trailing stage can execute with. Spec §2.3. */
export const trailModes = (
  stage: TrailStage,
  isCombo = false,
): OrderExecutionMode[] => {
  switch (stage) {
    case 'dca':
    case 'reduce':
      return ['market', 'chase']
    case 'tp':
      return isCombo ? ['market', 'chase'] : ['market', 'chase', 'split']
    case 'sl':
    case 'entry':
    case 'add':
    default:
      return ['market', 'chase', 'split']
  }
}

/**
 * The execution a trailing fire uses: the stage's mode when offered while
 * trailing, else market (a stored `limit` with trail runs as market, spec
 * §2.3 / spec 242 §2.4). The `trail*` fields are dropped, so the result never
 * trails again.
 */
export const trailFireExecution = (
  e: OrderExecution | null | undefined,
  stage: TrailStage,
  isCombo = false,
): OrderExecution => {
  if (!e || typeof e !== 'object') {
    return { mode: 'market' }
  }
  const {
    trail: _t,
    trailPerc: _p,
    trailExpireMin: _x,
    trailOnExpire: _o,
    ...rest
  } = e
  return trailModes(stage, isCombo).includes(rest.mode)
    ? (rest as OrderExecution)
    : { mode: 'market' }
}

/**
 * Bot message when a trailing entry runs out of time and is dropped
 * (`trailOnExpire: cancel`). Facts only.
 */
export const trailEntryExpiredMessage = (symbol: string, minutes: number) =>
  `Trailing base order on ${symbol} cancelled: price did not turn back within ${minutes} min. The bot will look for its next deal as usual`

export const trailEntryStartedMessage = (
  symbol: string,
  price: number,
  trigger: number,
  perc: number,
) =>
  `Trailing base order on ${symbol} started at ${price}: the deal starts when price turns back ${perc}% (trigger ${trigger})`

export const trailFundsExpiredMessage = (
  kind: 'add' | 'reduce',
  minutes: number,
) =>
  `Trailing ${kind} funds cancelled: price did not turn back within ${minutes} min`

/**
 * Spec 408 §6.3 — a combo trailing take profit follows the deal's NET
 * PROFIT % (the `comboPercentAtPrice` model: realized grid profit, fees and
 * funding), not the price. `null` = not armed.
 */
export type ComboPnlTrailState = {
  /** highest net profit % since arming */
  peak: number
  /** fire level: peak − trailingTpPerc, in net profit % */
  fireAt: number
} | null

export type ComboPnlTrailStep = {
  state: ComboPnlTrailState
  armed: boolean
  disarmed: boolean
  fired: boolean
}

/**
 * One update of a combo trailing take profit, `pnl` in net profit %. Arms at
 * `pnl ≥ tpPerc` (nothing closes then); tracks the peak; fires at
 * `pnl ≤ peak − d` (percentage points) when that level is above 0, tested
 * before the break-even floor (`pnl ≤ 0` disarms). A new peak never fires on
 * the same update.
 */
export const stepComboPnlTrail = (
  state: ComboPnlTrailState,
  p: { pnl: number; tpPerc: number; d: number },
): ComboPnlTrailStep => {
  if (!Number.isFinite(p.pnl)) {
    return { state, armed: false, disarmed: false, fired: false }
  }
  if (!state) {
    if (p.pnl >= p.tpPerc) {
      return {
        state: { peak: p.pnl, fireAt: p.pnl - p.d },
        armed: true,
        disarmed: false,
        fired: false,
      }
    }
    return { state: null, armed: false, disarmed: false, fired: false }
  }
  if (p.pnl > state.peak) {
    return {
      state: { peak: p.pnl, fireAt: p.pnl - p.d },
      armed: false,
      disarmed: false,
      fired: false,
    }
  }
  // Fire level first, then the break-even floor: a jump from above the fire
  // level straight below 0 closes the deal. A fire level at or below 0 never
  // fires (the floor disarms instead).
  if (state.fireAt > 0 && p.pnl <= state.fireAt) {
    return { state, armed: false, disarmed: false, fired: true }
  }
  if (p.pnl <= 0) {
    return { state: null, armed: false, disarmed: true, fired: false }
  }
  return { state, armed: false, disarmed: false, fired: false }
}
