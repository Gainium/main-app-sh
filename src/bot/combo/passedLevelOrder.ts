import { OrderSideEnum, type Grid } from '../../../types'
import { gridLevelKey } from './gridShortfallHold'

/**
 * Spec `336`. A minigrid reads a fill as "the price walked here through every
 * level in between", so its levels must trade nearest first. Levels the market
 * has already passed trade the moment they are sent: sent together, or after a
 * nearer one was refused, they trade in whatever order the venue takes them.
 *
 * Of the passed levels of one minigrid and side only the nearest is sent; the
 * rest wait for its fill, which rebuilds the ladder and sends the next.
 * Levels the market has not passed rest, and are never held.
 */
export const isPassedLevel = (
  g: { side: OrderSideEnum | string; price: number },
  market: number,
): boolean =>
  g.side === OrderSideEnum.buy ? g.price > market : g.price < market

export function orderPassedLevels(input: {
  /** The grid lines about to be sent. */
  lines: Grid[]
  /** Every line a minigrid currently wants on the book. */
  ladder: (minigridId: string) => Grid[]
  /** Is this level live, or filled with its fill not processed yet? */
  onBook: (line: Grid) => boolean
  market: number
}): { send: Grid[]; held: Grid[] } {
  const { lines, market } = input
  const send: Grid[] = []
  const held: Grid[] = []
  if (!(market > 0)) {
    return { send: [...lines], held }
  }
  const groups = new Map<string, Grid[]>()
  for (const l of lines) {
    if (!l.minigridId || !isPassedLevel(l, market)) {
      send.push(l)
      continue
    }
    const key = `${l.minigridId}|${l.side}`
    groups.set(key, [...(groups.get(key) ?? []), l])
  }
  for (const group of groups.values()) {
    const { minigridId, side } = group[0]
    const dir = side === OrderSideEnum.buy ? -1 : 1
    const keys = new Set(group.map(gridLevelKey))
    const all = [
      ...group,
      ...input
        .ladder(`${minigridId}`)
        .filter(
          (l) =>
            l.side === side &&
            isPassedLevel(l, market) &&
            !keys.has(gridLevelKey(l)),
        ),
    ].sort((a, b) => dir * (a.price - b.price))
    const head = all[0]
    // A nearer level already sent: everything behind it waits for its fill.
    const blocked = all.some((l) => !keys.has(gridLevelKey(l)) && input.onBook(l))
    if (!blocked) {
      send.push(head)
    }
    held.push(...group.filter((l) => blocked || l !== head))
  }
  return { send, held }
}
