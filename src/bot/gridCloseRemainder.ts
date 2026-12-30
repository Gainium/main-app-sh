/**
 * Spec 624 — a spot grid's stop-and-sell close books only what is not booked
 * yet. Pure: no I/O.
 *
 * The result since the baseline (closing value minus baseline value) contains
 * the gain or loss on starting coins, which `createTransaction` already booked
 * with each sell of them, and the result of any earlier close.
 */
import type { TransactionSchema } from '../../types'
import type { CarriedInventory } from './gridEditContinuity'

export type LedgerRow = Pick<
  TransactionSchema,
  | 'updateTime'
  | 'side'
  | 'idBuy'
  | 'idSell'
  | 'index'
  | 'priceBuy'
  | 'priceSell'
  | 'amountBaseSell'
  | 'amountQuoteSell'
  | 'amountFreeBaseBuy'
  | 'amountFreeQuoteBuy'
  | 'amountFreeBaseSell'
  | 'amountFreeQuoteSell'
  | 'profitBase'
  | 'profitQuote'
  | 'profitCurrency'
  | 'baseAsset'
>

export const INITIAL_PRICE_ID = 'initial price'
export const CARRIED_INVENTORY_ID = 'carried inventory'

const POSITION_IDS = [INITIAL_PRICE_ID, CARRIED_INVENTORY_ID]

/** The close's order id, with or without a venue's broker prefix. */
export const CLOSE_INDEX = /^(x-[A-Z0-9]+)?GRID-TP/

/** The rows that can hold a position part. */
export const positionRowsFilter = () => ({
  $or: [
    { idBuy: { $in: POSITION_IDS } },
    { idSell: { $in: POSITION_IDS } },
    { index: CLOSE_INDEX },
  ],
})

/**
 * §4.2 — the part of a row's profit that is a result on the position, not a
 * grid step, in the bot's profit unit.
 */
export function positionPart(row: LedgerRow, profitBase: boolean): number {
  const isSell = row.side === 'SELL'
  // A grid row holds its profit in both units; this one went into the total.
  const inBase = row.profitCurrency === row.baseAsset
  const profit = (inBase ? row.profitBase : row.profitQuote) || 0
  let part = 0
  if (CLOSE_INDEX.test(row.index ?? '')) {
    part = profit
  } else if (profit && POSITION_IDS.includes(isSell ? row.idBuy : row.idSell)) {
    let step = profit
    if (isSell && !inBase && row.amountFreeBaseBuy) {
      step =
        row.amountQuoteSell -
        (row.amountBaseSell * row.amountFreeQuoteBuy) / row.amountFreeBaseBuy
    } else if (!isSell && inBase && row.amountFreeBaseSell && row.priceBuy) {
      step = row.amountFreeQuoteSell / row.priceBuy - row.amountFreeBaseSell
    }
    part = profit - step
  }
  if (!part || inBase === profitBase) {
    return part
  }
  // The bot's profit currency was changed after this row was booked.
  const price = isSell ? row.priceSell : row.priceBuy
  return inBase ? part * price : part / price
}

/**
 * §4.4 — when the current baseline of a bot without a stored `baselineAt` was
 * set. 0 when nothing shows a later one than the bot's first start.
 */
export function legacyBaselineAt(input: {
  rows: LedgerRow[]
  swapTimes: number[]
  isShort: boolean
  initialPriceStart?: number | null
  baselineScale?: number | null
  carriedInventory?: CarriedInventory | null
}): number {
  const { rows, swapTimes, isShort, initialPriceStart } = input
  const carriedRows = rows
    .filter((r) => (isShort ? r.idSell : r.idBuy) === CARRIED_INVENTORY_ID)
    .map((r) => r.updateTime)
  const edited =
    carriedRows.length > 0 ||
    !!input.carriedInventory ||
    (input.baselineScale ?? 1) !== 1
  if (edited) {
    // The edit moved the start price but kept the baseline (spec 421).
    const editedAt = Math.min(
      ...carriedRows,
      input.carriedInventory?.at ?? Infinity,
    )
    return Math.max(0, ...swapTimes.filter((t) => t < editedAt))
  }
  const otherStart = initialPriceStart
    ? rows
        .filter((r) => (isShort ? r.idSell : r.idBuy) === INITIAL_PRICE_ID)
        .filter((r) => {
          const basis = isShort ? r.priceSell : r.priceBuy
          return Math.abs(basis / initialPriceStart - 1) > 1e-9
        })
        .map((r) => r.updateTime)
    : []
  return Math.max(0, ...swapTimes, ...otherStart)
}

/** §4.2 — position result already booked since the baseline. */
export function bookedSince(
  rows: LedgerRow[],
  since: number,
  profitBase: boolean,
): number {
  return rows
    .filter((r) => r.updateTime > since)
    .reduce((sum, r) => sum + positionPart(r, profitBase), 0)
}
