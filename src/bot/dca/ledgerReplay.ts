/**
 * The deal balance ledger as a function of the deal's filled rows.
 *
 * `deal.currentBalances` is a running ledger: each booked fill moves it once
 * (`updateDeal`). Its identity is
 *
 *   currentBalances = initialBalances + Σ signed fills of the deal's rows
 *
 * with add-funds rows moving only the side they credited (they move
 * `initialBalances` too) and `br` / `rebalance` / `funding` rows outside it.
 * Spec `024` rebuilds a LOST ledger from that identity at close. Spec `367`
 * uses the same arithmetic on load to find safety-order fills that were
 * written FILLED and never booked, because the process stopped in between.
 *
 * Pure: no I/O, no bot state.
 */
import { executedFillQty, type ExecutableOrderRow } from './executedFill'

export type LedgerBalances = { base: number; quote: number }

export type LedgerRow = ExecutableOrderRow & {
  clientOrderId: string
  side: string
  price: string | number
  typeOrder?: string | null
  addFundsId?: string | null
}

/** Spec `024`'s reading of an add-funds row: `ROA` in the client order id. */
export const isRoaClientOrderId = (o: LedgerRow): boolean =>
  o.clientOrderId.indexOf('ROA') !== -1

const BUY = 'BUY'
const OUTSIDE_LEDGER = new Set(['br', 'rebalance', 'funding'])

/**
 * Rows that belong in the ledger sum: executed something, and not one of the
 * row types the ledger never carries. Same filter as spec `024`'s close.
 */
export const isLedgerRow = (o: LedgerRow): boolean =>
  +(o.executedQty ?? 0) > 0 &&
  !OUTSIDE_LEDGER.has(`${o.typeOrder ?? ''}`) &&
  executedFillQty(o) > 0

/** Signed move of one non-add-funds fill on the ledger. */
export const signedFill = (o: LedgerRow): LedgerBalances => {
  const q = executedFillQty(o)
  const buy = o.side === BUY
  return { base: q * (buy ? 1 : -1), quote: q * +o.price * (buy ? -1 : 1) }
}

/**
 * Spec `024`'s rebuild: `initial` plus every row. An add-funds row moves only
 * the side it credited. The arithmetic and its order are kept exactly, so a
 * close that rebuilds books the same figure to the last decimal. `isAddFunds`
 * defaults to spec `024`'s own reading (the id); a caller that can read the
 * row's `addFundsId` instead passes that (spec `033`: the id alone misreads an
 * OKX safety order now and then).
 */
export const ledgerFromFills = (
  initial: LedgerBalances,
  rows: LedgerRow[],
  isAddFunds: (o: LedgerRow) => boolean = isRoaClientOrderId,
): LedgerBalances =>
  rows.reduce(
    (acc, o) => {
      const oQty = executedFillQty(o)
      const oPrice = +o.price
      const roa = isAddFunds(o)
      const buy = o.side === BUY
      return roa
        ? {
            base: acc.base + oQty * (buy ? 1 : 0),
            quote: acc.quote + oQty * oPrice * (buy ? 0 : 1),
          }
        : {
            base: acc.base + oQty * (buy ? 1 : -1),
            quote: acc.quote + oQty * oPrice * (buy ? -1 : 1),
          }
    },
    { base: initial.base, quote: initial.quote },
  )

/** Rounding allowance of a ledger of this size, per side. */
export const ledgerTolerance = (ref: LedgerBalances): LedgerBalances => ({
  base: Math.max(1e-9, Math.abs(ref.base) * 1e-6),
  quote: Math.max(1e-6, Math.abs(ref.quote) * 1e-6),
})

const within = (
  a: LedgerBalances,
  b: LedgerBalances,
  tol: LedgerBalances,
): boolean =>
  Math.abs(a.base - b.base) <= tol.base &&
  Math.abs(a.quote - b.quote) <= tol.quote

/** Most candidates searched; 2^16 subsets at worst. */
export const MAX_UNBOOKED_CANDIDATES = 16

/**
 * The smallest set of `candidates` whose signed fills add up to `gap` on BOTH
 * sides within `tol`. `[]` when the gap is already within `tol`; `null` when
 * no set explains it. A gap on one side only is never explained: every fill
 * moves both. Candidates are tried in the order given, so the caller puts the
 * likeliest first (newest), and only the first `MAX_UNBOOKED_CANDIDATES` count.
 */
export const findUnbookedFills = <T extends LedgerRow>(
  gap: LedgerBalances,
  candidates: T[],
  tol: LedgerBalances,
): T[] | null => {
  const zero = { base: 0, quote: 0 }
  if (within(gap, zero, tol)) {
    return []
  }
  const pool = candidates.slice(0, MAX_UNBOOKED_CANDIDATES)
  const moves = pool.map(signedFill)
  let best: number | null = null
  let bestSize = Infinity
  for (let mask = 1; mask < 1 << pool.length; mask++) {
    let size = 0
    let base = 0
    let quote = 0
    for (let i = 0; i < pool.length; i++) {
      if (mask & (1 << i)) {
        size++
        base += moves[i].base
        quote += moves[i].quote
      }
    }
    if (size < bestSize && within({ base, quote }, gap, tol)) {
      best = mask
      bestSize = size
    }
  }
  if (best === null) {
    return null
  }
  return pool.filter((_, i) => best! & (1 << i))
}

/** Spec `033`'s reading of an add-funds row: it carries its entry id. */
const carriesAddFundsId = (o: LedgerRow): boolean => !!o.addFundsId

export type UnbookedEntryFillsInput<T extends LedgerRow> = {
  initial: LedgerBalances
  ledger: LedgerBalances
  /** Every FILLED / CANCELED row of the deal. */
  rows: T[]
  /** Ids this process already booked or queued for booking. */
  handled: (clientOrderId: string) => boolean
  /** Order time of a row, for "newest first". */
  time: (o: T) => number
}

export type UnbookedEntryFills<T> =
  | { kind: 'agrees' }
  | { kind: 'unexplained'; gap: LedgerBalances }
  | { kind: 'unbooked'; gap: LedgerBalances; fills: T[] }

/**
 * Spec `367` §4.2–§4.3. Compares the deal's ledger with the rebuild from its
 * own rows and names the FILLED safety-order rows the ledger lacks, if the
 * difference is exactly a set of them on both sides. Add-funds rows,
 * non-entry rows and rows this process already handles are never named.
 */
export const findUnbookedEntryFills = <
  T extends LedgerRow & { status?: string },
>({
  initial,
  ledger,
  rows,
  handled,
  time,
}: UnbookedEntryFillsInput<T>): UnbookedEntryFills<T> => {
  const sides = [initial.base, initial.quote, ledger.base, ledger.quote]
  if (!sides.every(Number.isFinite)) {
    return { kind: 'agrees' }
  }
  const rebuilt = ledgerFromFills(
    initial,
    rows.filter(isLedgerRow),
    carriesAddFundsId,
  )
  const gap = {
    base: rebuilt.base - ledger.base,
    quote: rebuilt.quote - ledger.quote,
  }
  const candidates = rows
    .filter(
      (o) =>
        o.typeOrder === 'dealRegular' &&
        o.status === 'FILLED' &&
        !carriesAddFundsId(o) &&
        isLedgerRow(o) &&
        !handled(o.clientOrderId),
    )
    .sort((a, b) => time(b) - time(a))
  const fills = findUnbookedFills(gap, candidates, ledgerTolerance(rebuilt))
  if (fills === null) {
    return { kind: 'unexplained', gap }
  }
  return fills.length ? { kind: 'unbooked', gap, fills } : { kind: 'agrees' }
}
