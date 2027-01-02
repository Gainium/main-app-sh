/**
 * The deal balance ledger as a function of the deal's filled rows.
 *
 * `deal.currentBalances` is a running ledger: each booked fill moves it once
 * (`updateDeal`). Its identity is
 *
 *   currentBalances = initialBalances + Σ signed fills of the deal's rows
 *
 * with every row moving both sides, add-funds rows included (the addition is
 * already in `initialBalances`, as `updateDealBalances` keeps it: spec `370`),
 * and `br` / `rebalance` / `funding` rows outside it.
 * Spec `024` rebuilds a LOST ledger from that identity at close. Spec `367`
 * uses the same arithmetic on load to find DCA-order fills that were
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

/** Signed move of one fill on the ledger. */
export const signedFill = (o: LedgerRow): LedgerBalances => {
  const q = executedFillQty(o)
  const buy = o.side === BUY
  return { base: q * (buy ? 1 : -1), quote: q * +o.price * (buy ? -1 : 1) }
}

/**
 * Spec `024`'s rebuild: `initial` plus the signed fill of every row, in order.
 * Add-funds rows move both sides like any fill: `initial` already holds the
 * added funds, so moving only the credited side counted them twice (spec
 * `370`, superseding spec `024` §4.3).
 */
export const ledgerFromFills = (
  initial: LedgerBalances,
  rows: LedgerRow[],
): LedgerBalances =>
  rows.reduce(
    (acc, o) => {
      const m = signedFill(o)
      return { base: acc.base + m.base, quote: acc.quote + m.quote }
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

/**
 * Spec `372`: quote carries price rounding (a fill booked at one reading of
 * its price, its row holding another), base does not. Base identifies a fill;
 * quote only confirms it, within this share of the fill's own quote plus the
 * deal's quote noise floor.
 */
export const SUBSET_QUOTE_SHARE = 0.005
/** Share of a deal's quote turnover treated as rounding noise. */
export const DEAL_QUOTE_NOISE_SHARE = 0.001
/** Noise floor of a deal quoted in a USD stablecoin, in quote units. */
export const STABLE_QUOTE_NOISE_FLOOR = 1

/** Quote slack beyond `tol` that a candidate set may carry. */
export type QuoteSlack = { share: number; floor: number }

/** Most candidates searched; 2^16 subsets at worst. */
export const MAX_UNBOOKED_CANDIDATES = 16

/**
 * The smallest set of `candidates` whose signed fills add up to `gap` on BOTH
 * sides within `tol`. `[]` when the gap is already within `tol`; `null` when
 * no set explains it. A gap on one side only is never explained: every fill
 * moves both. `slack` widens the quote side only, per set (spec `372`).
 * Candidates are tried in the order given, so the caller puts the
 * likeliest first (newest), and only the first `MAX_UNBOOKED_CANDIDATES` count.
 */
export const findUnbookedFills = <T extends LedgerRow>(
  gap: LedgerBalances,
  candidates: T[],
  tol: LedgerBalances,
  slack: QuoteSlack = { share: 0, floor: 0 },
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
    const quoteTol =
      tol.quote + slack.share * Math.abs(quote) + slack.floor
    if (
      size < bestSize &&
      within({ base, quote }, gap, { base: tol.base, quote: quoteTol })
    ) {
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
  /** The deal is quoted in a USD stablecoin (spec `372` §4.1). */
  stableQuote?: boolean
  /**
   * Spec `643`: quote has to match as closely as base, with no slack for the
   * price rounding spec `372` allows.
   */
  exact?: boolean
}

export type UnbookedEntryFills<T> =
  | { kind: 'agrees' }
  | { kind: 'quoteDrift'; gap: LedgerBalances }
  | { kind: 'unexplained'; gap: LedgerBalances }
  | { kind: 'unbooked'; gap: LedgerBalances; fills: T[] }

/**
 * Spec `367` §4.2–§4.3. Compares the deal's ledger with the rebuild from its
 * own rows and names the FILLED DCA-order rows the ledger lacks, if the
 * difference is exactly a set of them on both sides. Add-funds rows,
 * non-entry rows and rows this process already handles are never named.
 * A base-exact gap within the deal's quote noise floor is a `quoteDrift`
 * (spec `372` §4.2), and the search confirms quote within that floor plus a
 * share of the set's own quote (§4.3).
 */
export const findUnbookedEntryFills = <
  T extends LedgerRow & { status?: string },
>({
  initial,
  ledger,
  rows,
  handled,
  time,
  stableQuote = false,
  exact = false,
}: UnbookedEntryFillsInput<T>): UnbookedEntryFills<T> => {
  const sides = [initial.base, initial.quote, ledger.base, ledger.quote]
  if (!sides.every(Number.isFinite)) {
    return { kind: 'agrees' }
  }
  const ledgerRows = rows.filter(isLedgerRow)
  const rebuilt = ledgerFromFills(initial, ledgerRows)
  const gap = {
    base: rebuilt.base - ledger.base,
    quote: rebuilt.quote - ledger.quote,
  }
  // Rounding grows with the amounts added up, not with what is left of them: a
  // short that sold everything is rebuilt as 0 base.
  const tol = ledgerTolerance(
    exact
      ? {
          base: Math.max(Math.abs(initial.base), Math.abs(rebuilt.base)),
          quote: Math.max(Math.abs(initial.quote), Math.abs(rebuilt.quote)),
        }
      : rebuilt,
  )
  const turnover = ledgerRows.reduce(
    (acc, o) => acc + Math.abs(signedFill(o).quote),
    0,
  )
  const floor = Math.max(
    turnover * DEAL_QUOTE_NOISE_SHARE,
    stableQuote ? STABLE_QUOTE_NOISE_FLOOR : 0,
  )
  if (
    Math.abs(gap.base) <= tol.base &&
    Math.abs(gap.quote) > tol.quote &&
    Math.abs(gap.quote) <= floor
  ) {
    return { kind: 'quoteDrift', gap }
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
  const fills = findUnbookedFills(
    gap,
    candidates,
    tol,
    exact ? undefined : { share: SUBSET_QUOTE_SHARE, floor },
  )
  if (fills === null) {
    return { kind: 'unexplained', gap }
  }
  return fills.length ? { kind: 'unbooked', gap, fills } : { kind: 'agrees' }
}
