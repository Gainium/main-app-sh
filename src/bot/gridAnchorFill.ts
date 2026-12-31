/**
 * Spec 445. Which of the fills a reconcile pass found a grid rebuilds around.
 *
 * A grid re-anchors its ladder on the newest fill. A row the venue CANCELED
 * after a partial execution is reported FILLED so its executed part is booked,
 * but nobody crossed that level: the order may have been cancelled by the user
 * weeks after the part filled, with the market far away. Anchoring on its
 * price splits the ladder around a price the market is not at.
 */
export type AnchorFillRow = {
  clientOrderId: string
  updateTime: number
}

/**
 * The newest fill that is not a promoted cancel, or `undefined` when every
 * fill is one. `isPromotedCancel` comes from the bot (`MainBot.isPromotedCancel`).
 */
export const newestAnchorFill = <T extends AnchorFillRow>(
  fills: T[],
  isPromotedCancel: (o: T) => boolean,
): T | undefined =>
  [...fills]
    .filter((o) => !isPromotedCancel(o))
    .sort((a, b) => b.updateTime - a.updateTime)[0]

export type SweptFillRow = AnchorFillRow & {
  side: string
  origPrice: string
  origQty: string
  executedQty: string
}

/** Same side, and further along the way the price went. */
const isFarther = (a: SweptFillRow, b: SweptFillRow) =>
  a.side === b.side &&
  (a.side === 'BUY' ? +a.origPrice < +b.origPrice : +a.origPrice > +b.origPrice)

const isNewer = (a: SweptFillRow, b: SweptFillRow) =>
  a.updateTime > b.updateTime ||
  (a.updateTime === b.updateTime && isFarther(a, b))

const newestOf = <T extends SweptFillRow>(fills: T[]): T | undefined =>
  fills.reduce<T | undefined>(
    (n, o) => (!n || isNewer(o, n) ? o : n),
    undefined,
  )

/**
 * Spec 535 §3. The fill the ladder is placed from after a full restart took
 * the old one down: the newest the sweep found, or `undefined` to stay on
 * `current`.
 *
 * An order the sweep itself cancelled after a part of it executed carries the
 * time of that cancel, not of the execution. So it only counts when no order
 * filled whole, or when it lies past the one that did.
 */
export const sweptAnchorFill = <T extends SweptFillRow>(
  fills: T[],
  current: SweptFillRow | null | undefined,
  isPromotedCancel: (o: T) => boolean,
): T | undefined => {
  const anchors = fills.filter((o) => !isPromotedCancel(o))
  const isWhole = (o: T) => +o.executedQty >= +o.origQty
  const whole = newestOf(anchors.filter(isWhole))
  const part = newestOf(anchors.filter((o) => !isWhole(o)))
  const found =
    whole && part ? (isFarther(part, whole) ? part : whole) : (whole ?? part)
  return found && (!current || isNewer(found, current)) ? found : undefined
}
