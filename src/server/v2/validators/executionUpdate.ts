/**
 * Partial settings updates on the public v2 API (PUT /api/v2/bots/:type/:id
 * and clone overrides) carrying the order execution objects (spec 242; spec
 * 408 trailing). GET returns them, so a GET → PUT of the same settings must
 * not fail with "Unknown settings" from `checkDCABotSettings`, which does not
 * know them. They are taken out of the update before that check runs,
 * validated here with the rules create uses, and handed back to be applied.
 * (A Combo bot's `trailingTp` / `trailingTpPerc`, spec 408 §6.3, goes through
 * `checkDCABotSettings` itself.)
 */
import {
  EXECUTION_SETTING_KEYS,
  validateOrderExecution,
} from '../../../bot/dca/orderExecution'
import {
  trailExecutionError,
  withoutTrailKeys,
} from '../../../graphql/handlers/trailExecution'

const STAGE = {
  entryExecution: 'entry',
  dcaExecution: 'dca',
  tpExecution: 'tp',
  slExecution: 'sl',
} as const

export type ExecutionUpdateSplit<T> =
  | { ok: false; errors: [string, string][] }
  | {
      ok: true
      /** What `checkDCABotSettings` still checks. */
      checked: T
      /** Validated here; apply together with `checked`. */
      extra: Record<string, unknown>
    }

export const splitExecutionUpdate = <T extends object>(
  update: T,
  opts: {
    combo: boolean
  },
): ExecutionUpdateSplit<T> => {
  const checked: Record<string, unknown> = {
    ...(update as Record<string, unknown>),
  }
  const extra: Record<string, unknown> = {}
  const errors: [string, string][] = []

  for (const key of EXECUTION_SETTING_KEYS) {
    if (!(key in checked)) continue
    const value = checked[key]
    delete checked[key]
    const error =
      validateOrderExecution(
        withoutTrailKeys(value),
        key === 'slExecution' ? 'sl' : undefined,
      ) ?? trailExecutionError(value, STAGE[key], opts.combo ? 'combo' : 'dca')
    if (error) {
      errors.push([key, `Field ${key} ${error}`])
    } else {
      extra[key] = value
    }
  }

  return errors.length
    ? { ok: false, errors }
    : { ok: true, checked: checked as T, extra }
}
