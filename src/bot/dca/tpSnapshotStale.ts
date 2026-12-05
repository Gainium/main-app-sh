/**
 * Spec 378: a cold restart restored a take-profit edit from an older snapshot.
 *
 * A deal edit that changes only the take profit saves the deal to the database
 * at once, then replaces the resting take profit. The Redis snapshot a cold
 * restart prefers is written on a delay, so a process stopped after the edit
 * restarts on a snapshot holding the OLD take-profit settings, while the order
 * merge brings back the NEW take profit from the database. The restart check
 * then rebuilt the take profit from the old settings and sent a second
 * full-size sell at the old price next to the one the user set.
 *
 * A restored deal whose stored take-profit settings differ from its snapshot is
 * loaded from the database instead (orders included), the way a Combo funds
 * change is (`comboFundsRestart.ts`).
 */

/** Deal settings a take profit is built from. */
const tpSettingKeys = [
  'tpPerc',
  'useTp',
  'useMultiTp',
  'multiTp',
  'useFixedTPPrices',
  'fixedTpPrice',
] as const

type TpSettings = Partial<Record<(typeof tpSettingKeys)[number], unknown>> & {
  changed?: boolean
}

export type TpRestartDeal = {
  _id?: unknown
  settings?: TpSettings | null
}

/**
 * A comparable form of one setting. Absent, `null` and empty are the same;
 * a multi-TP row is compared on what it means, not on its database `_id`.
 */
const comparable = (key: (typeof tpSettingKeys)[number], v: unknown) => {
  if (v === undefined || v === null || v === '') {
    return null
  }
  if (key === 'multiTp') {
    if (!Array.isArray(v) || !v.length) {
      return null
    }
    return v.map((row) => ({
      target: row?.target ?? null,
      amount: row?.amount ?? null,
      uuid: row?.uuid ?? null,
      fixed: row?.fixed ?? null,
    }))
  }
  return v
}

/**
 * Mongo conditions (ORed) for the restored deals that may carry a take-profit
 * edit the snapshot lacks: a deal whose settings differ from its bot's, and
 * the restored deals whose snapshot did (an edit back to the bot's value).
 */
export const dcaTpRestartFilter = (
  restored: TpRestartDeal[],
): Record<string, unknown>[] => {
  const ids = restored
    .filter((d) => d.settings?.changed)
    .map((d) => `${d._id}`)
  return [
    { 'settings.changed': true },
    ...(ids.length ? [{ _id: { $in: ids } }] : []),
  ]
}

/**
 * Why the stored deal must be loaded instead of its snapshot, or `null` when
 * the snapshot's take-profit settings are current.
 */
export function dcaTpSnapshotStale(
  snapshot: TpRestartDeal,
  stored: TpRestartDeal,
): string | null {
  const changed = tpSettingKeys.filter(
    (k) =>
      JSON.stringify(comparable(k, snapshot.settings?.[k])) !==
      JSON.stringify(comparable(k, stored.settings?.[k])),
  )
  return changed.length
    ? `take profit settings changed after the snapshot (${changed.join(', ')})`
    : null
}
