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
