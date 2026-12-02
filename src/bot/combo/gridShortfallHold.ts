/**
 * Spec `266`. A futures combo deal whose venue position is smaller than the
 * deal records keeps re-sending the closing grid levels the venue refuses as
 * un-reducible. These are the pure parts of holding those levels back:
 * which level a refusal names, what "the deal's position or levels changed"
 * means, and what the user is told. The I/O lives in `comboHelper`.
 */

/**
 * How long a hold lasts with nothing else ending it (spec `266` §1.1.5). A
 * position the user restores by hand on the exchange changes nothing the bot
 * can see, so the levels are tried again after this long; a refusal then
 * re-holds them without telling the user again.
 */
export const GRID_SHORTFALL_HOLD_MS = 6 * 60 * 60 * 1000

export type GridShortfallHold = {
  /** {@link dealPositionFingerprint} when the hold was taken. */
  fingerprint: string
  until: number
  /** {@link gridLevelKey} of every held level (exact refusals, spec `266`). */
  levels: Set<string>
  /**
   * Spec `333` §1.1.1: |recorded base| − venue quantity at the reading. A fill
   * moves both by the same amount, so this outlives the fingerprint.
   */
  gap: number
}

/**
 * One ladder level, the same for a refused `Order` (string price) and the
 * `Grid` the diff produces for it next time (number price, new client id).
 */
export const gridLevelKey = (level: {
  minigridId?: string | null
  side: string
  price: string | number
}): string => `${level.minigridId ?? ''}|${level.side}|${+level.price}`

/** The deal's recorded position and completed levels; a hold lasts while it does. */
export const dealPositionFingerprint = (deal: {
  currentBalances?: { base?: number } | null
  levels?: { complete?: number } | null
}): string => `${deal.currentBalances?.base}|${deal.levels?.complete}`

/**
 * The venue holds a position for the deal, but less than the deal records.
 * Flat (spec `175`) and unknown amounts are not a shortfall.
 */
export const isVenueShortfall = (
  venueQty: number | undefined,
  dealBase: number | undefined,
): boolean => {
  if (
    venueQty === undefined ||
    dealBase === undefined ||
    !Number.isFinite(venueQty) ||
    !Number.isFinite(dealBase) ||
    venueQty <= 0
  ) {
    return false
  }
  const recorded = Math.abs(dealBase)
  return venueQty < recorded - recorded * 1e-9
}

/**
 * Spec `333` §1.1.2: what the deal's resting closing orders still take of the
 * position — origQty less executedQty, skipping `excludeIds` (orders the pass
 * cancels). Non-numeric quantities read as 0.
 */
export const restingClosingQty = (
  rows: {
    clientOrderId?: string | null
    origQty?: string | number | null
    executedQty?: string | number | null
  }[],
  excludeIds: Set<string>,
): number =>
  rows.reduce((acc, o) => {
    if (o.clientOrderId && excludeIds.has(o.clientOrderId)) {
      return acc
    }
    const orig = Number(o.origQty)
    const done = Number(o.executedQty)
    if (!Number.isFinite(orig)) {
      return acc
    }
    return acc + Math.max(0, orig - (Number.isFinite(done) ? done : 0))
  }, 0)

/**
 * Spec `333` §1.1.2: the closing levels that do NOT fit in `capacity`, filling
 * it nearest the price first (a long closes upward: lowest sell first; a short
 * closes downward: highest buy first).
 */
export const closingLevelsOverCapacity = <
  T extends { price: number; qty: number },
>(
  levels: T[],
  capacity: number,
  isLong: boolean,
): T[] => {
  const ordered = [...levels].sort((a, b) =>
    isLong ? a.price - b.price : b.price - a.price,
  )
  const tolerance = Math.abs(capacity) * 1e-9
  const over: T[] = []
  let used = 0
  for (const l of ordered) {
    const qty = Math.abs(+l.qty || 0)
    if (used + qty > capacity + tolerance) {
      over.push(l)
      continue
    }
    used += qty
  }
  return over
}

/** What the user reads, once per episode (spec `266` §1.1.2). */
export const venueShortfallMessage = ({
  dealId,
  symbol,
  exchange,
  venueQty,
  dealQty,
}: {
  dealId: string
  symbol: string
  exchange: string
  venueQty: number
  dealQty: number
}): string =>
  `${exchange} holds a ${venueQty} ${symbol} position, but deal ${dealId} records ${dealQty}. ` +
  `${exchange} refuses the deal's remaining grid sell orders because they would close more than the position it holds. ` +
  `The bot will only send the grid orders that position can cover, and checks the position again when the exchange refuses one. ` +
  `Nothing about the deal was changed: its position, average price and profit are as before. ` +
  `Check the position on the exchange.`
