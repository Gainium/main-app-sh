/**
 * Spec 644: a cold restart keeps the funds added to a deal.
 *
 * A booked add-funds fill is saved in one write with the balances it moved. A
 * deal whose database copy lists a fill the restored snapshot lacks was
 * therefore snapshotted before that fill was booked, and its balances, size
 * and averages are those of the smaller position. Such a deal is loaded from
 * the database. A snapshot with the same fills, or with fills the database has
 * not stored yet, is kept.
 *
 * Pure: no database, no venue.
 */
import { matchAddedFunds, type AddedRow, type FundsEntry } from './addedFunds'

export type AddFundsRestartDeal = {
  _id?: unknown
  funds?: FundsEntry[] | null
}

/** Entries booked before fills carried an order id have none. */
const same = (a: FundsEntry, b: FundsEntry) =>
  +a.price === +b.price &&
  +a.qty === +b.qty &&
  (!a.id || !b.id || a.id === b.id)

const entries = (d: AddFundsRestartDeal) => d.funds ?? []

const has = (list: FundsEntry[], e: FundsEntry) => list.some((x) => same(x, e))

/** A fill listed twice counts once, or the repeat would hide a newer fill. */
const distinct = (list: FundsEntry[]) =>
  list.filter((e, i) => !has(list.slice(0, i), e)).length

/** Mongo conditions matching the deals that may hold a fill their snapshot lacks. */
export const addFundsRestartFilter = (
  restored: AddFundsRestartDeal[],
): Record<string, unknown>[] =>
  restored.map((d) => ({
    _id: `${d._id}`,
    [`funds.${distinct(entries(d))}`]: { $exists: true },
  }))

/** Why the stored deal replaces its snapshot, or null when the snapshot is kept. */
export const addFundsSnapshotStale = (
  snapshot: AddFundsRestartDeal,
  stored: AddFundsRestartDeal,
): string | null =>
  entries(snapshot).every((e) => has(entries(stored), e)) &&
  entries(stored).some((e) => !has(entries(snapshot), e))
    ? 'funds were added after the snapshot'
    : null

/** Is this row an added-funds order whose fill the deal lists? */
export const isBookedFundsRow = (
  deal: AddFundsRestartDeal,
  row: AddedRow,
): boolean =>
  !!row.addFundsId &&
  (row.status === 'FILLED' || row.status === 'CANCELED') &&
  +row.executedQty > 0 &&
  !matchAddedFunds(entries(deal), [row]).unbooked.length
