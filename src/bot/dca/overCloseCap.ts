/**
 * How much a deal may still close, read from the deal's own order rows.
 * Spec `384` §3.
 *
 * The last line of defence against a deal being closed twice: a second
 * take-profit, or a remainder sweep, sent after the first close already
 * bought or sold the whole position. It does not decide WHEN a deal closes —
 * the engine does — it only bounds how much a closing order may still move.
 *
 * Units. A deal's closing side moves the same BASE quantity its entries moved
 * in every mode but one: a spot short whose profit is kept in base buys back
 * MORE base than it sold (all the quote it received). There the bound is the
 * quote the entries received, and a closing order is measured by what it
 * spends (`unit: 'quote'`).
 *
 * Rows:
 * - `br` rows (remainder top-ups) are never counted: their parent row absorbs
 *   them once its sweep finishes, so counting both would book them twice.
 * - A closing row whose remainder sweep is still RUNNING (`sweeping`) counts
 *   at its full size: the sweep is buying the rest of it right now, and
 *   anything else sent for the same coins is a second close. The sweep's own
 *   `br` orders (`guardingRemainder`) count that parent at what it has filled,
 *   or the sweep could never finish.
 * - Resting (unfilled) closing orders are not counted: several take-profit
 *   levels rest side by side and together make up the position.
 */
export type CapRow = {
  clientOrderId: string
  side: string
  typeOrder?: string
  status?: string
  origQty?: string | number
  executedQty?: string | number
  price?: string | number
  cummulativeQuoteQty?: string | number
}

export type OverCloseCap = {
  /** What the entries opened, in `unit`. */
  position: number
  /** What closing rows already moved or are committed to move, in `unit`. */
  closed: number
  /** `position - closed`, in `unit`. */
  cap: number
  /** Entry rows that added to `position`. */
  entries: string[]
  /** Closing rows that added to `closed`. */
  closes: string[]
}

const num = (v: unknown) => {
  const n = +(v ?? 0)
  return Number.isFinite(n) ? n : 0
}

const rowQuote = (o: CapRow, qty: number) => {
  if (qty <= 0) return 0
  const cum = num(o.cummulativeQuoteQty)
  // A row whose quote was rebuilt from its fill (merged remainders) carries
  // it in `cummulativeQuoteQty`; a row with no stated quote is priced at its
  // own price. A quote on a row that executed nothing is ignored.
  return cum > 0 ? cum : qty * num(o.price)
}

/**
 * The refusal of a closing order that only a running remainder sweep leaves no
 * room for. The rest IS being closed, so it is not reported as an error.
 * Spec `541`.
 */
export const runningRemainderReason = (o: {
  clientOrderId: string
  symbol: string
  origQty: string
  price: string
  side: string
}) =>
  `Closing order refused: an order for the rest of this deal is already running. Order ${o.clientOrderId} ${o.symbol} qty ${o.origQty}, price ${o.price}, side ${o.side}`

export const overCloseCap = (input: {
  rows: CapRow[]
  /** The side the deal's entries trade on (`BUY` for a long). */
  entrySide: string
  unit: 'base' | 'quote'
  /** Closing rows whose remainder sweep is running right now. */
  sweeping: ReadonlySet<string>
  /** The order being checked; its own row is not counted. */
  exclude?: string
  /** The order being checked is a sweep's own remainder order. */
  guardingRemainder?: boolean
}): OverCloseCap => {
  const { rows, entrySide, unit, sweeping, exclude, guardingRemainder } = input
  let position = 0
  let closed = 0
  const entries: string[] = []
  const closes: string[] = []
  for (const o of rows) {
    if (o.clientOrderId === exclude || o.typeOrder === 'br') continue
    const executed = num(o.executedQty)
    if (o.side === entrySide) {
      const add = unit === 'base' ? executed : rowQuote(o, executed)
      position += add
      if (add > 0) entries.push(o.clientOrderId)
      continue
    }
    const full =
      sweeping.has(o.clientOrderId) && !guardingRemainder
        ? Math.max(executed, num(o.origQty))
        : executed
    // The unfilled part of a sweeping row is priced at the row's own price.
    const add =
      unit === 'base'
        ? full
        : rowQuote(o, executed) + (full - executed) * num(o.price)
    closed += add
    if (add > 0) closes.push(o.clientOrderId)
  }
  return { position, closed, cap: position - closed, entries, closes }
}
