/**
 * Spec `267`. A spot LONG deal's close: the take profit sold part of the
 * position and the market sweep of the rest was refused by the venue for lack
 * of coins. Which of two different situations is it?
 *
 * - `locked`: the account still holds at least the remainder, but other open
 *   orders (another bot on the same pair, a manual order) have it locked. The
 *   coins are there; closing the deal now would leave them unmanaged. Keep the
 *   deal open and keep closing the rest by limit.
 * - `unsold`: the account does not hold the remainder any more (or the read
 *   failed, so that cannot be shown). Close the deal as before (spec 157 §1.5)
 *   but say how much went unsold and stamp it on the deal.
 *
 * Pure: the caller reads the venue balance (`free` + `locked` of the base
 * asset, read AFTER the take-profit fill) and passes it in.
 */
export type CloseSweepShortfall =
  | { kind: 'locked'; held: number; locked: number }
  | { kind: 'unsold'; held?: number }

export const classifyCloseSweepShortfall = (
  remainder: number,
  balance?: { free?: number; locked?: number } | null,
): CloseSweepShortfall => {
  const free = Number(balance?.free)
  const locked = Number(balance?.locked)
  if (!balance || !Number.isFinite(free) || !Number.isFinite(locked)) {
    return { kind: 'unsold' }
  }
  const held = free + locked
  if (remainder > 0 && held >= remainder) {
    return { kind: 'locked', held, locked }
  }
  return { kind: 'unsold', held }
}

const fmt = (n: number) => `${+n.toPrecision(10)}`

export const lockedRemainderMessage = (p: {
  dealId: string
  symbol: string
  baseAsset: string
  sold: number
  remainder: number
  locked: number
}) =>
  `Deal ${p.dealId} (${p.symbol}): the take profit sold ${fmt(p.sold)} ${
    p.baseAsset
  }, but the remaining ${fmt(p.remainder)} ${
    p.baseAsset
  } could not be sold because ${fmt(p.locked)} ${
    p.baseAsset
  } of this account is held by other open orders on the exchange. The deal stays open and keeps closing the rest by limit.`

export const unsoldRemainderMessage = (p: {
  dealId: string
  symbol: string
  baseAsset: string
  sold: number
  unsold: number
}) =>
  `Deal ${p.dealId} (${p.symbol}) closed short: the take profit sold ${fmt(
    p.sold,
  )} of ${fmt(p.sold + p.unsold)} ${p.baseAsset}, ${fmt(p.unsold)} ${
    p.baseAsset
  } unsold. The exchange refused the sale of the rest for insufficient balance; those coins are not in this deal's profit as quote and no bot manages them.`

/**
 * Spec `541`. A deal closed while an order for its remainder was running, and
 * that order ended without closing all of it. Why it ended is not known here,
 * so the text names no cause.
 */
export const unfilledRemainderMessage = (p: {
  dealId: string
  symbol: string
  baseAsset: string
  side: 'BUY' | 'SELL'
  left: number
}) =>
  `Deal ${p.dealId} (${p.symbol}) closed with ${fmt(p.left)} ${p.baseAsset} not ${
    p.side === 'BUY' ? 'bought back' : 'sold'
  }: no fill is recorded for the order that was closing the rest. By this deal's records they are still ${
    p.side === 'BUY' ? 'owed on' : 'in'
  } the account; they are not in this deal's profit, and no bot manages them.`

/**
 * Spec `365` §1.1.5. A remainder sweep the exchange ended unsold twice: the
 * coins stay in the account.
 */
export const canceledRemainderMessage = (p: {
  dealId: string
  symbol: string
  baseAsset: string
  unsold: number
}) =>
  `Deal ${p.dealId} (${p.symbol}) closed short: the sale of the remaining ${fmt(
    p.unsold,
  )} ${p.baseAsset} was cancelled by the exchange twice without filling. Those coins are still in the account, not in this deal's profit, and no bot manages them.`

/**
 * Spec `368` §1.2 / spec `369` §1.1.1. A spot SHORT's remainder buy-back that
 * did not fill (cancelled, refused, unanswered or never sent),
 * and the account does not hold the quote to buy it back again. The text
 * states only what is recorded: it never claims a buy was sent.
 */
export const unaffordableShortRemainderMessage = (p: {
  dealId: string
  symbol: string
  baseAsset: string
  quoteAsset: string
  unbought: number
  need: number
  free: number
  /** Spec `399` §1.1.5: too small for an order, so none was sent. */
  belowMinimum?: boolean
}) =>
  `Deal ${p.dealId} (${p.symbol}) closed with ${fmt(p.unbought)} ${
    p.baseAsset
  } not bought back: no fill is recorded for their buy-back. Buying it back needs about ${fmt(
    p.need,
  )} ${p.quoteAsset}, ${
    // Spec `399`: a refusal for balance with no readable balance.
    // Spec `524` §3.4: a balance that covers it is not a shortfall.
    p.free >= p.need
      ? `the account has ${fmt(p.free)} ${p.quoteAsset} free, but ${
          p.belowMinimum
            ? 'the amount is below the exchange minimum for an order'
            : 'the buy-back order was refused'
        }`
      : Number.isFinite(p.free)
        ? `the account has ${fmt(Math.max(p.free, 0))} ${p.quoteAsset} free, ${fmt(
            p.need - Math.max(p.free, 0),
          )} ${p.quoteAsset} short`
        : `and the exchange refused that buy for insufficient balance`
  }. By this deal's records those coins are still owed on the account; they are not in this deal's profit, and no bot manages them.`

/**
 * Spec `375`. A spot SHORT deal's stop loss fired, but its market buy-back was
 * refused because the account does not hold the quote to pay for it. The deal
 * stays open and the stop loss is retried.
 */
export const unfundedShortStopLossMessage = (p: {
  dealId: string
  symbol: string
  baseAsset: string
  quoteAsset: string
  unbought: number
  need: number
  free: number
  /** Refused for over a day: the give-up rule (spec 434) answers the retries. */
  held?: boolean
}) =>
  `Deal ${p.dealId} (${p.symbol}) reached its stop loss, but the exchange refused to buy back ${fmt(
    p.unbought,
  )} ${p.baseAsset}: it needs about ${fmt(p.need)} ${p.quoteAsset}, the account has ${fmt(
    Math.max(p.free, 0),
  )} ${p.quoteAsset} free, ${fmt(p.need - Math.max(p.free, 0))} ${
    p.quoteAsset
  } short. The deal stays open and ${
    p.held
      ? 'the buy-back is sent again once the account holds enough'
      : 'the stop loss is retried every few minutes; it can only close once the account holds that'
  } ${p.quoteAsset}${
    p.held
      ? ' and the stop loss is still due, for up to 30 days from its first refusal'
      : ''
  }.`

/**
 * Spec `368` §1.4. A spot SHORT's remainder buy-back the exchange cancelled
 * twice without filling.
 */
export const canceledShortRemainderMessage = (p: {
  dealId: string
  symbol: string
  baseAsset: string
  unbought: number
}) =>
  `Deal ${p.dealId} (${p.symbol}) closed with ${fmt(p.unbought)} ${
    p.baseAsset
  } not bought back: the exchange cancelled the market buy of the rest of the short twice without filling. By this deal's records those coins are still owed on the account; they are not in this deal's profit, and no bot manages them.`

/**
 * Spec `458` §1.3. A DCA order of a deal that already closed executed more
 * after the close; that late fill is too small for the exchange's minimum
 * order, so it is not bought back (SHORT) or sold (LONG).
 */
export const belowMinimumLateFillMessage = (p: {
  dealId: string
  symbol: string
  baseAsset: string
  quoteAsset: string
  qty: number
  quote: number
  minQuote: number
  isLong: boolean
}) =>
  `Deal ${p.dealId} (${p.symbol}): a DCA order executed ${fmt(p.qty)} ${
    p.baseAsset
  } more after the deal closed. They were not ${
    p.isLong ? 'sold' : 'bought back'
  }: about ${fmt(p.quote)} ${p.quoteAsset} is below the exchange minimum order of ${fmt(
    p.minQuote,
  )} ${p.quoteAsset}. Those coins are ${
    p.isLong ? 'still in the account' : 'still owed on the account'
  }, not in this deal's profit, and no bot manages them.`

/**
 * Spec `293`. A close the venue refused for part of the position can leave a
 * deal open with a FILLED take-profit (spec 157 limit-only, spec 211, spec 267
 * `locked`): that fill is booked as a partial take profit in `tpHistory`, and
 * the rest is closed by limit. On a restart, `restoreWork` used to read any
 * FILLED take-profit as "the deal is done" and close it again, which re-ran the
 * refused sweep and closed the deal short.
 *
 * True only when every FILLED take-profit is already booked in `tpHistory` for
 * at least its executed quantity AND the deal still holds more than the venue
 * minimum after those fills. A take-profit that sold the whole position is
 * never written to `tpHistory` before the close, so it is never skipped here.
 * A lost or unreadable ledger returns false (close as before).
 */
export const filledTpAlreadyBookedAsPartial = (p: {
  filledTps: { clientOrderId: string; executedQty: string | number }[]
  tpHistory?: { id?: string | null; qty: number }[] | null
  isLong: boolean
  ledger?: { base?: number; quote?: number } | null
  initialBase: number
  queuedBase: number
  minAmount: number
}): boolean => {
  const history = p.tpHistory ?? []
  if (!p.filledTps.length) return false
  const booked = p.filledTps.every((tp) => {
    const h = history.find((e) => e.id === tp.clientOrderId)
    return !!h && +h.qty >= +tp.executedQty
  })
  if (!booked) return false
  const base = Number(p.ledger?.base)
  const quote = Number(p.ledger?.quote)
  if (!Number.isFinite(base) || !Number.isFinite(quote)) return false
  if (base === 0 && quote === 0) return false
  const sold = history.reduce((acc, e) => acc + (+e.qty || 0), 0)
  const remaining = p.isLong
    ? base + p.queuedBase - sold
    : p.initialBase - (base + p.queuedBase + sold)
  return Number.isFinite(remaining) && remaining > p.minAmount
}

/**
 * Spec `324`. A restart can find an `open` deal whose take profit FILLED and
 * whose ledger (`currentBalances`) already holds that fill, e.g. a deal a
 * whole-position close exited before the bot recorded the close (spec 320).
 * `closeDeal` must then not move the ledger by the take profit again.
 *
 * True when the position the ledger still shows (LONG: `base`; SHORT:
 * `initialBase - base`, both with queued entry fills, less the partial take
 * profits in `tpHistory`) is smaller than the take profit's executed quantity
 * by more than the venue minimum. A lost or unreadable ledger returns false
 * (close as before).
 */
export const filledTpAlreadyInLedger = (p: {
  tpQty: number
  tpHistory?: { qty: number }[] | null
  isLong: boolean
  ledger?: { base?: number; quote?: number } | null
  initialBase: number
  queuedBase: number
  minAmount: number
}): boolean => {
  const tpQty = +p.tpQty
  if (!(tpQty > 0)) return false
  const base = Number(p.ledger?.base)
  const quote = Number(p.ledger?.quote)
  if (!Number.isFinite(base) || !Number.isFinite(quote)) return false
  if (base === 0 && quote === 0) return false
  const sold = (p.tpHistory ?? []).reduce((acc, e) => acc + (+e.qty || 0), 0)
  const held = p.isLong
    ? base + (+p.queuedBase || 0)
    : (+p.initialBase || 0) - (base + (+p.queuedBase || 0))
  const remaining = held - sold
  const min = Math.max(+p.minAmount || 0, 0)
  return Number.isFinite(remaining) && tpQty - remaining > min
}

/**
 * Spec `293`. What the quote-profit formula of a spot LONG close wrongly books
 * for `unsoldBase` coins the venue refused to sell: it values the deal's base
 * delta at the close price, i.e. as if those coins sold there. They did not —
 * they stay in the account at the deal's average cost. Taking out
 * `unsold × (price − avgPrice)` leaves the profit the sold coins realised.
 * Capped at the base delta the formula actually counted.
 */
export const unsoldBaseProfit = (
  unsoldBase: number | undefined,
  baseDelta: number,
  price: number,
  avgPrice: number,
): number => {
  if (unsoldBase === undefined) return 0
  const q = Math.min(+unsoldBase, +baseDelta)
  const v = q * (+price - +avgPrice)
  return q > 0 && Number.isFinite(v) ? v : 0
}

/**
 * Spec `316`. What the partial take-profit fills in `tpHistory` realised
 * against the deal's average cost: `qty × (price − avgPrice)` for a LONG,
 * mirrored for a SHORT, or the ratio form for a base-profit deal. It is the
 * same formula the multi-TP / reduce booking uses for one fill. Fees are not
 * included. Entries with no finite positive qty or price are skipped.
 */
export const tpHistoryRealized = (
  tpHistory: { qty: number; price: number }[] | undefined,
  avgPrice: number,
  isLong: boolean,
  profitBase: boolean,
): { qty: number; gross: number } => {
  const avg = +avgPrice
  if (!(avg > 0)) return { qty: 0, gross: 0 }
  return (tpHistory ?? []).reduce(
    (acc, h) => {
      const qty = +h.qty
      const price = +h.price
      if (!(qty > 0) || !(price > 0)) return acc
      const gross = !profitBase
        ? isLong
          ? qty * price - qty * avg
          : avg * qty - qty * price
        : isLong
          ? qty * (price / avg - 1)
          : qty * (avg / price - 1)
      return { qty: acc.qty + qty, gross: acc.gross + gross }
    },
    { qty: 0, gross: 0 },
  )
}
