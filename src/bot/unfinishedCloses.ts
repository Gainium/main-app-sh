import { DCADealStatusEnum, TypeOrderEnum } from '../../types'

/**
 * Spec `512` §2. A close whose process stopped after it stored
 * `status: closed` and before it stored the close time.
 */

/** Older ones are left alone: their alert would be about old news. */
export const UNFINISHED_CLOSE_WINDOW_MS = 60 * 60 * 1000

/** Served by the `{ botId, status, updateTime }` index of both deal kinds. */
export const unfinishedClosesQuery = (botId: string, now: number) => ({
  botId,
  status: DCADealStatusEnum.closed,
  updateTime: { $gte: now - UNFINISHED_CLOSE_WINDOW_MS },
  closeTime: null,
})

/** The take profit that closed the deal, or none: a stop loss, a liquidation. */
export const closingOrderOf = <
  T extends { status: string; typeOrder?: string; updateTime: number },
>(
  orders: T[],
  closedAt: number,
): T | undefined =>
  orders.find(
    (o) =>
      o.status === 'FILLED' &&
      o.typeOrder === TypeOrderEnum.dealTP &&
      o.updateTime === closedAt,
  )
