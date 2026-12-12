/**
 * Spec 421 — a grid settings edit keeps the bot's P&L baseline and the cost of
 * the coins it holds. Pure: no I/O. The grid helper calls these at the reload
 * a settings edit triggers.
 *
 * Values are in quote unless the bot books profit in base, where every value
 * is in base (`base + quote / price`), the same unit `tpSl()` and the
 * stop-and-sell close use for that bot.
 */

export type Balances = { base: number; quote: number }

/** What the bot carries into the new grid (spec 421 §2.2). */
export type CarriedInventory = {
  /** Long: base held. Short: quote held. */
  qty: number
  /** Average entry price of what is held (long: buy, short: sell). */
  price: number
  /** Edit time; entry-side fills at or before it are folded in. */
  at: number
}

/** Settings whose change changes what the grid's levels imply it holds. */
export const GRID_GEOMETRY_KEYS = [
  'lowPrice',
  'topPrice',
  'levels',
  'gridStep',
  'gridType',
  'sellDisplacement',
  'budget',
  'updatedBudget',
  'orderFixedIn',
  'newBalance',
] as const

const finitePositive = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0

export function geometryChanged(
  before: object | undefined | null,
  after: object | undefined | null,
): boolean {
  if (!before || !after) {
    return false
  }
  const b = before as Record<string, unknown>
  const a = after as Record<string, unknown>
  return GRID_GEOMETRY_KEYS.some((k) => `${b[k]}` !== `${a[k]}`)
}

/** `base × price + quote`, or in base units when `profitBase`. */
export function valueOf(
  b: Balances,
  price: number,
  profitBase: boolean,
): number {
  return profitBase ? b.base + b.quote / price : b.base * price + b.quote
}

/**
 * §2.1 — the baseline the edited grid must have so that its total P&L at the
 * edit price is the same before and after the edit:
 * `initial₁ = initial₀ + V(cur₁, P) − V(cur₀, P)`, all in the bot's profit unit.
 */
export function continuityTarget(input: {
  initialBalances: Balances
  initialPrice: number
  currentBefore: Balances
  currentAfter: Balances
  price: number
  profitBase: boolean
}): number | null {
  const {
    initialBalances,
    initialPrice,
    currentBefore,
    currentAfter,
    price,
    profitBase,
  } = input
  if (!finitePositive(initialPrice) || !finitePositive(price)) {
    return null
  }
  const before = valueOf(initialBalances, initialPrice, profitBase)
  const moved =
    valueOf(currentAfter, price, profitBase) -
    valueOf(currentBefore, price, profitBase)
  const target = before + moved
  return Number.isFinite(target) ? target : null
}

/**
 * §2.1 — the factor that scales the new grid's geometric baseline (what its
 * levels imply at `initialPrice`) to `target`. Null when either value is not
 * positive and finite: the caller keeps the geometry and logs why.
 */
export function baselineScale(
  geometry: Balances,
  initialPrice: number,
  target: number | null,
  profitBase: boolean,
): number | null {
  if (target === null || !finitePositive(target)) {
    return null
  }
  if (!finitePositive(initialPrice)) {
    return null
  }
  const geomValue = valueOf(geometry, initialPrice, profitBase)
  if (!finitePositive(geomValue)) {
    return null
  }
  const k = target / geomValue
  return finitePositive(k) ? k : null
}

export function scaleBalances(b: Balances, k: number): Balances {
  return { base: b.base * k, quote: b.quote * k }
}

/**
 * §2.2 — the inventory a started spot grid carries into its edited levels and
 * its average entry price.
 *
 * Long: units are base, `entries` are the unpaired FILLED BUYs (qty base at
 * price). Short: units are quote, `entries` are the unpaired FILLED SELLs and
 * a sell of `q` at `p` carries `q × p` quote entered at `p`.
 */
export function foldCarriedInventory(input: {
  isShort: boolean
  /** Inventory the old grid held (long: cur₀.base, short: cur₀.quote). */
  heldBefore: number
  /** Inventory the new grid holds at the edit price (cur₁). */
  heldAfter: number
  /** Unpaired entry-side fills: `qty` in base, `price`. */
  entries: { qty: number; price: number }[]
  previous?: CarriedInventory | null
  initialPriceStart?: number | null
  price: number
  at: number
}): CarriedInventory | null {
  const {
    isShort,
    heldBefore,
    heldAfter,
    entries,
    previous,
    initialPriceStart,
    price,
    at,
  } = input
  if (!finitePositive(heldAfter) || !finitePositive(price)) {
    return null
  }
  // Inventory units of one fill: long = base, short = quote.
  const units = (e: { qty: number; price: number }) =>
    isShort ? e.qty * e.price : e.qty
  let qty = 0
  let cost = 0
  const add = (u: number, p: number) => {
    if (finitePositive(u) && finitePositive(p)) {
      qty += u
      // Long: cost = Σ base × price. Short: Σ quote / price is the base the
      // quote stands for, so the average sell price is qty / Σ(quote / p).
      cost += isShort ? u / p : u * p
    }
  }
  if (previous && finitePositive(previous.qty)) {
    add(previous.qty, previous.price)
  }
  for (const e of entries) {
    add(units(e), e.price)
  }
  const held = finitePositive(heldBefore) ? heldBefore : 0
  const rest = held - qty
  if (rest > 0 && finitePositive(initialPriceStart ?? 0)) {
    add(rest, initialPriceStart as number)
  }
  if (qty <= 0 || cost <= 0) {
    // Nothing known about what is held: what the new grid holds enters now.
    return { qty: heldAfter, price, at }
  }
  let avg = isShort ? qty / cost : cost / qty
  // Inventory the new grid holds beyond what the old one held enters at P;
  // inventory it no longer holds leaves at the average.
  const extra = heldAfter - Math.max(held, qty)
  if (extra > 0) {
    const totalQty = Math.max(held, qty) + extra
    avg = isShort
      ? totalQty / (Math.max(held, qty) / avg + extra / price)
      : (Math.max(held, qty) * avg + extra * price) / totalQty
  }
  return finitePositive(avg) ? { qty: heldAfter, price: avg, at } : null
}

/**
 * §2.2 — an unpaired exit-side fill booked against the carried price. Returns
 * the price to book at and what is left (null once consumed).
 */
export function consumeCarried(
  pool: CarriedInventory,
  isShort: boolean,
  fillQty: number,
  fillPrice: number,
): { price: number; left: CarriedInventory | null } {
  const used = isShort ? fillQty * fillPrice : fillQty
  const remaining = pool.qty - used
  return {
    price: pool.price,
    left: remaining > 1e-12 ? { ...pool, qty: remaining } : null,
  }
}

/** Entry side of a grid: what builds its inventory. */
export function isEntrySide(side: string, isShort: boolean): boolean {
  return isShort ? side === 'SELL' : side === 'BUY'
}

/**
 * §2.2 — on load, the entry-side fills an edit already folded into the carried
 * inventory (`updateTime ≤ at`) are not pairing candidates: their cost is in
 * the carry, and pairing them again would cost the same coins twice.
 */
export function excludeFoldedEntries<
  T extends { side: string; updateTime?: number },
>(filled: T[], carried: CarriedInventory | null | undefined, isShort: boolean) {
  if (!carried) {
    return filled
  }
  return filled.filter(
    (o) =>
      !isEntrySide(o.side, isShort) || (o.updateTime ?? 0) > (carried.at ?? 0),
  )
}
