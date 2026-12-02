/**
 * Spec 347: Signal Bot deals are stored like hedge DCA leg deals (`parentBotId`
 * set) but carry `type: 'signal'`. They are listed apart: never in the DCA deal
 * lists (those take `parentBotId: {$exists: false}`), never as hedge DCA deals,
 * and in the Trades page's closed list as their own kind.
 */
import { DCATypeEnum } from '../../../types'

/** The deal `type` condition of the hedge DCA deal list. */
export const hedgeDealTypeScope = (
  signal?: boolean | null,
): Record<string, unknown> =>
  signal
    ? { $eq: DCATypeEnum.signal }
    : { $nin: [DCATypeEnum.terminal, DCATypeEnum.signal] }
