/**
 * Spec `312`. A combo minigrid line is sized when the minigrid is built, and a
 * restart re-sends the line at that stored size. When the venue raises its
 * per-order minimum in between, the stored line is below it and the venue
 * refuses it on every restart. These are the pure parts of checking a line
 * against the venue's current minimum before it is sent: what the line would
 * have to be, whether the deal can pay for that, and what the user is told.
 * The I/O lives in `comboHelper`.
 */

export type VenueMinimum = {
  /** Smallest base quantity the venue takes for one order. */
  minQty: number
  /** Smallest order value in quote. 0 when the venue states none. */
  minNotional: number
  /** The venue's quantity step. A raised line is rounded UP to it. */
  step: number
}

/** One line about to be sent. `side` is the grid side (`BUY` / `SELL`). */
export type VenueMinimumLevel = {
  id: string
  side: string
  price: number
  qty: number
  /** The minigrid of an exit whose holding is known (`rooms`, spec 633). */
  grid?: string
}

/** What the deal holds and has not committed to a line or a resting order. */
export type DealFreeFunds = { base: number; quote: number }

export type VenueMinimumFit = {
  /** Lines raised to the minimum. `extra` is what that costs on top. */
  raised: { id: string; from: number; to: number; extra: number }[]
  /** Lines not sent. `needed` is the size the venue would have taken. */
  refused: { id: string; qty: number; needed: number; price: number }[]
}

const EPS = 1e-9

const isBuy = (side: string) => `${side}`.toUpperCase() === 'BUY'

/** Round `qty` up to a multiple of `step`, tolerant of float noise. */
export const ceilToStep = (qty: number, step: number): number => {
  if (!(step > 0)) {
    return qty
  }
  const units = Math.ceil(qty / step - EPS)
  const decimals = Math.max(0, Math.ceil(-Math.log10(step) - EPS))
  return +(units * step).toFixed(Math.min(decimals, 16))
}

/**
 * The smallest quantity the venue takes at `price`, on its lot. 0 when the
 * venue states no minimum.
 */
export const venueMinimumQty = (price: number, min: VenueMinimum): number => {
  const raw = Math.max(
    min.minQty > 0 ? min.minQty : 0,
    min.minNotional > 0 && price > 0 ? min.minNotional / price : 0,
  )
  return raw > 0 ? ceilToStep(raw, min.step) : 0
}

/** Is `qty` at `price` below the venue's minimum? */
export const isBelowVenueMinimum = (
  qty: number,
  price: number,
  min: VenueMinimum,
): boolean =>
  (min.minQty > 0 && qty < min.minQty * (1 - EPS)) ||
  (min.minNotional > 0 &&
    price > 0 &&
    qty * price < min.minNotional * (1 - EPS))

/**
 * Check every line against the venue's minimum, in the order given.
 *
 * - A line at or above the minimum is left as it is.
 * - A line below it is raised to the minimum when `canRaise` and the deal's
 *   free funds pay for the difference: quote for a BUY line, base for a SELL
 *   line. What a raise spends is taken off the free funds before the next
 *   line is checked.
 * - A line of a grid in `rooms` is raised only by what that grid holds and does
 *   not sell yet.
 * - Otherwise the line is not sent.
 */
export function fitLevelsToVenueMinimum(input: {
  levels: VenueMinimumLevel[]
  minimum: VenueMinimum
  free: DealFreeFunds
  canRaise: boolean
  rooms?: Map<string, number>
}): VenueMinimumFit {
  const free = { ...input.free }
  const rooms = new Map(input.rooms)
  const fit: VenueMinimumFit = { raised: [], refused: [] }
  for (const l of input.levels) {
    if (!(l.qty > 0) || !isBelowVenueMinimum(l.qty, l.price, input.minimum)) {
      continue
    }
    const needed = venueMinimumQty(l.price, input.minimum)
    const buy = isBuy(l.side)
    const extra = buy ? (needed - l.qty) * l.price : needed - l.qty
    const available = buy ? free.quote : free.base
    const room = rooms.get(`${l.grid}`)
    if (
      input.canRaise &&
      needed > 0 &&
      extra <= available + EPS &&
      (room === undefined || extra <= room + EPS)
    ) {
      if (room !== undefined) {
        rooms.set(`${l.grid}`, room - extra)
      }
      if (buy) {
        free.quote -= extra
      } else {
        free.base -= extra
      }
      fit.raised.push({ id: l.id, from: l.qty, to: needed, extra })
      continue
    }
    fit.refused.push({ id: l.id, qty: l.qty, needed, price: l.price })
  }
  return fit
}

/**
 * The deal's free funds: what it holds, less what its live minigrid lines and
 * its other resting orders already commit. A BUY commits `qty × price` quote,
 * a SELL commits `qty` base. Never below 0.
 */
export const dealFreeFunds = (input: {
  currentBalances: { base: number; quote: number }
  committed: { side: string; price: number; qty: number }[]
}): DealFreeFunds => {
  let base = +input.currentBalances.base || 0
  let quote = +input.currentBalances.quote || 0
  for (const c of input.committed) {
    if (!(c.qty > 0)) {
      continue
    }
    if (isBuy(c.side)) {
      quote -= c.qty * (c.price > 0 ? c.price : 0)
    } else {
      base -= c.qty
    }
  }
  return { base: Math.max(0, base), quote: Math.max(0, quote) }
}

/** What the user is told about lines that were not sent. */
export const venueMinimumRefusalMessage = (input: {
  pair: string
  dealId: string
  refused: VenueMinimumFit['refused']
  minimum: VenueMinimum
  futures: boolean
}): string => {
  const first = input.refused[0]
  const levels = input.refused.length
  const reason = input.futures
    ? 'Futures grid levels are not resized'
    : 'The deal does not have the free funds to raise them'
  return `${levels} grid level${levels === 1 ? '' : 's'} of deal ${input.dealId} on ${input.pair} not placed: the order size is below the exchange minimum (for example ${first?.qty} at ${first?.price}, minimum ${first?.needed}). ${reason}. Add funds to the deal or increase the order size of the bot`
}
