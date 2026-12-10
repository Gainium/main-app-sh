/**
 * Spec 408 §7 — request-time rules for trailing in the order execution block
 * (`trail`, `trailPerc`, `trailExpireMin`, `trailOnExpire` on an
 * `OrderExecution`). Shared by the GraphQL mutations and the public v2 API so
 * both refuse the same settings with the same words. Pure: no I/O.
 *
 * - Ranges (§2.1): trailPerc 0.1–10, trailExpireMin 0–10080 (minutes),
 *   trailOnExpire cancel | market.
 * - Modes while trailing (§2.3): no `limit` anywhere; base order and add
 *   funds market / chase / split; DCA orders and reduce funds market / chase.
 * - Where trailing is offered (§2.4): base order and DCA orders store it on
 *   `entryExecution` / `dcaExecution`; take profit and stop loss keep the
 *   legacy `trailingTp` / `trailingSl` and refuse `trail*` on
 *   `tpExecution` / `slExecution`; combo and hedge bots have no trailing base
 *   order or DCA orders; add / reduce funds trail on DCA deals only.
 *
 * `trail*` with `trail` off (or absent) is kept as is: the dashboard keeps the
 * distance when the switch is turned off, and the engine ignores it.
 */
import { StatusEnum } from '../../../types'
import type { OrderExecutionMode } from '../../../types'

export const TRAIL_KEYS = [
  'trail',
  'trailPerc',
  'trailExpireMin',
  'trailOnExpire',
] as const

export const TRAIL_PERC_MIN = 0.1
export const TRAIL_PERC_MAX = 10
/** 7 days. */
export const TRAIL_EXPIRE_MAX_MIN = 10_080
export const TRAIL_ON_EXPIRE = ['cancel', 'market'] as const

/** Where an execution is used. `add` / `reduce` are the funds dialogs. */
export type TrailStage = 'entry' | 'dca' | 'tp' | 'sl' | 'add' | 'reduce'

/** What owns the execution: decides whether the base order / DCA may trail. */
export type TrailBotKind = 'dca' | 'combo' | 'hedge'

/** Modes offered while trailing, per stage (§2.3). */
export const TRAIL_MODES: Record<
  'entry' | 'dca' | 'add' | 'reduce',
  OrderExecutionMode[]
> = {
  entry: ['market', 'chase', 'split'],
  dca: ['market', 'chase'],
  add: ['market', 'chase', 'split'],
  reduce: ['market', 'chase'],
}

const STAGE_NAME: Record<'entry' | 'dca' | 'add' | 'reduce', string> = {
  entry: 'A trailing base order',
  dca: 'Trailing DCA orders',
  add: 'A trailing add funds',
  reduce: 'A trailing reduce funds',
}

const MODE_NAME: Record<OrderExecutionMode, string> = {
  market: 'market',
  limit: 'limit',
  chase: 'chasing limit',
  split: 'split order',
}

const listModes = (modes: OrderExecutionMode[]) => {
  const names = modes.map((m) => MODE_NAME[m])
  return names.length > 1
    ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`
    : names[0]
}

const isSet = (v: unknown) => v !== undefined && v !== null

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

/** True when the execution has trailing switched on. */
export const isTrailing = (value: unknown): boolean =>
  asRecord(value)?.['trail'] === true

/**
 * The execution without its `trail*` keys, for the spec 242 validators that
 * know only the mode fields. Anything that is not an object is returned as
 * is, so those validators still report it.
 */
export const withoutTrailKeys = <T>(value: T): T => {
  const v = asRecord(value)
  if (!v || !TRAIL_KEYS.some((k) => k in v)) {
    return value
  }
  const out: Record<string, unknown> = {}
  for (const [k, x] of Object.entries(v)) {
    if (!(TRAIL_KEYS as readonly string[]).includes(k)) out[k] = x
  }
  return out as T
}

/**
 * Why the `trail*` part of one execution is refused, or null. The mode fields
 * are not checked here (spec 242's `validateOrderExecution` does that).
 * `null` / `undefined` executions are fine.
 */
export const trailExecutionError = (
  value: unknown,
  stage: TrailStage,
  kind: TrailBotKind = 'dca',
): string | null => {
  const v = asRecord(value)
  if (!v) {
    return null
  }
  const present = TRAIL_KEYS.filter((k) => isSet(v[k]))
  if (!present.length) {
    return null
  }
  if (stage === 'tp') {
    return `${present[0]} is not used on tpExecution: a trailing take profit is set with trailingTp and trailingTpPerc`
  }
  if (stage === 'sl') {
    return `${present[0]} is not used on slExecution: a trailing stop loss is set with trailingSl (the trailing distance is slPerc)`
  }
  const trail = v['trail']
  if (isSet(trail) && typeof trail !== 'boolean') {
    return 'trail must be true or false'
  }
  const perc = v['trailPerc']
  if (
    isSet(perc) &&
    (typeof perc !== 'number' ||
      !Number.isFinite(perc) ||
      perc < TRAIL_PERC_MIN ||
      perc > TRAIL_PERC_MAX)
  ) {
    return `trailPerc must be a number between ${TRAIL_PERC_MIN} and ${TRAIL_PERC_MAX} (%)`
  }
  const expire = v['trailExpireMin']
  if (
    isSet(expire) &&
    (typeof expire !== 'number' ||
      !Number.isFinite(expire) ||
      expire < 0 ||
      expire > TRAIL_EXPIRE_MAX_MIN)
  ) {
    return `trailExpireMin must be a number of minutes between 0 and ${TRAIL_EXPIRE_MAX_MIN} (0 = no limit)`
  }
  const onExpire = v['trailOnExpire']
  if (
    isSet(onExpire) &&
    !(TRAIL_ON_EXPIRE as readonly unknown[]).includes(onExpire)
  ) {
    return `trailOnExpire must be one of ${TRAIL_ON_EXPIRE.join(', ')}`
  }
  if (stage === 'dca' && typeof expire === 'number' && expire > 0) {
    return 'trailExpireMin is not used for DCA orders: a trailing DCA order waits until price turns or the deal closes'
  }
  if (trail !== true) {
    return null
  }
  if (kind !== 'dca') {
    if (stage === 'add' || stage === 'reduce') {
      return 'Trailing add and reduce funds are for DCA deals only: Combo deals add and reduce funds at market'
    }
    return kind === 'combo'
      ? `Combo bots have no trailing ${stage === 'entry' ? 'base order' : 'DCA orders'}: minigrids do the averaging. A Combo bot trails its take profit only (trailingTp)`
      : `Hedge bots have no trailing ${stage === 'entry' ? 'base order' : 'DCA orders'}`
  }
  const modes = TRAIL_MODES[stage]
  const mode = v['mode'] as OrderExecutionMode
  if (mode === 'limit') {
    return `${STAGE_NAME[stage]} cannot use limit: the order is sent when price turns, so there is no price to rest at in advance. Use ${listModes(modes)}`
  }
  if (typeof mode === 'string' && !modes.includes(mode)) {
    return `${STAGE_NAME[stage]} cannot use ${MODE_NAME[mode] ?? mode}. Use ${listModes(modes)}`
  }
  return null
}

/** The bot settings keys that hold an execution, with their stage. */
const BOT_EXECUTION_STAGES = [
  ['entryExecution', 'entry'],
  ['dcaExecution', 'dca'],
  ['tpExecution', 'tp'],
  ['slExecution', 'sl'],
] as const

/**
 * The first refused execution of a bot's (or a deal's) settings, as
 * `[field, message]`, or null. Only the keys present are read, so a partial
 * update checks what it changes.
 */
export const botTrailExecutionError = (
  settings: object | null | undefined,
  kind: TrailBotKind,
): [string, string] | null => {
  const s = asRecord(settings)
  if (!s) {
    return null
  }
  for (const [key, stage] of BOT_EXECUTION_STAGES) {
    const error = trailExecutionError(s[key], stage, kind)
    if (error) {
      return [key, `${key}: ${error}`]
    }
  }
  return null
}

type TrailRefusal = { status: StatusEnum.notok; reason: string; data: null }

const refusal = (reason: string): TrailRefusal => ({
  status: StatusEnum.notok,
  reason,
  data: null,
})

/** GraphQL: one bot's settings (create / change, bot or deal settings). */
export const checkBotTrailExecution = (
  input: object | null | undefined,
  kind: TrailBotKind,
): TrailRefusal | null => {
  const error = botTrailExecutionError(input, kind)
  return error ? refusal(error[1]) : null
}

/** GraphQL: a hedge bot's two legs; the refusal names the leg. */
export const checkHedgeTrailExecution = (input: {
  long?: object | null
  short?: object | null
}): TrailRefusal | null => {
  for (const side of ['long', 'short'] as const) {
    const error = botTrailExecutionError(input?.[side], 'hedge')
    if (error) {
      return refusal(`${side === 'long' ? 'Long' : 'Short'} bot: ${error[1]}`)
    }
  }
  return null
}

/**
 * GraphQL add / reduce funds: why a trailing request is refused, or null.
 * A limit price (`useLimitPrice`) is a limit order, which cannot trail.
 */
export const fundsTrailError = (input: {
  execution?: unknown
  useLimitPrice?: boolean | null
  combo?: boolean | null
  kind: 'add' | 'reduce'
}): string | null => {
  const error = trailExecutionError(
    input.execution,
    input.kind,
    input.combo ? 'combo' : 'dca',
  )
  if (error) {
    return error
  }
  if (isTrailing(input.execution) && input.useLimitPrice) {
    return `${STAGE_NAME[input.kind]} cannot use a limit price: the order is sent when price turns. Use ${listModes(TRAIL_MODES[input.kind])}`
  }
  return null
}
