/**
 * Spec 437. How many ladder levels a Combo deal has filled, recounted from its
 * order rows (a book rebuild, a reload).
 *
 * A Combo level re-opens when its minigrid closes and is placed again; when it
 * fills a second time it leaves a second FILLED entry row for the same level.
 * Counting rows therefore counted a refilled level once per fill, and a deal
 * could report more levels complete than its ladder has. The count is by
 * level: the base order is level 1 and a DCA row counts once per `dcaLevel`.
 *
 * A level whose DCA order is hidden (`hide`: an active minigrid the base order
 * covered when the deal opened) never gets a FILLED row of its own, yet the
 * deal opened with it complete (`levels.complete = hidden + 1`). It counts as
 * filled. A hidden level whose minigrid closed is in `ignoreLevels`, is no
 * longer hidden, and counts only once it fills again.
 *
 * An add / reduce funds order is not a rung (it scales every rung, see
 * `comboDealFunds.ts`) and the Combo fill path never counts it as a level, so
 * it is left out here too.
 */
import { TypeOrderEnum } from '../../../types'
import { isComboFundsOrderRow } from './comboDealFunds'

/** A FILLED entry row that counts as a level fill (`countsAsLevelFill`). */
export type ComboLevelRow = {
  typeOrder: TypeOrderEnum
  clientOrderId: string
  dcaLevel?: number
  addFundsId?: string
  reduceFundsId?: string
}

export function comboRecountLevels(input: {
  /** Entry rows (`dealStart` / `dealRegular`) that count as a level fill. */
  rows: ComboLevelRow[]
  /** A child deal starts from its parent's position: its base is filled. */
  hasParent: boolean
  /** The deepest level the Combo fill path has booked as filled. */
  lastFilledLevel?: number | null
  /** The `dcaLevel` of every DCA order of the deal's ladder. */
  ladderLevels: (number | undefined)[]
  /** The `dcaLevel` of every hidden DCA order of the ladder (filled at open). */
  hiddenLevels?: (number | undefined)[]
  /** Pending and filled add-funds entries of the deal. */
  addFunds: number
}): { complete: number; all: number } {
  const filled = new Set<string>()
  if (input.hasParent) {
    filled.add('1')
  }
  for (const l of input.hiddenLevels ?? []) {
    if (l) {
      filled.add(`${l}`)
    }
  }
  for (const o of input.rows) {
    if (o.typeOrder === TypeOrderEnum.dealStart) {
      filled.add('1')
    } else if (
      o.typeOrder === TypeOrderEnum.dealRegular &&
      !isComboFundsOrderRow(o)
    ) {
      // A row without a level number cannot be matched to a rung: it counts
      // on its own, as every row did before.
      filled.add(o.dcaLevel ? `${o.dcaLevel}` : `row:${o.clientOrderId}`)
    }
  }
  const complete = Math.max(filled.size, input.lastFilledLevel ?? 0)
  const ladder = new Set(input.ladderLevels.filter((l) => !!l))
  return {
    complete,
    all: Math.max(complete, ladder.size + 1 + input.addFunds),
  }
}
