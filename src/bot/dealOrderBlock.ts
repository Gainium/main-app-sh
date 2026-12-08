import { DealOrderBlock, TypeOrderEnum } from '../../types'

/**
 * Spec 396: an open deal says which of its orders the exchange refuses.
 *
 * The bot's `error` status is bot-wide, so on a multi-pair bot it did not say
 * which deal was short of funds, and the deal itself read as healthy. The deal
 * keeps one `orderBlocked` record: the most recent refusal's reason, plus the
 * refused LEVELS still outstanding. Each level is cleared as it is accepted,
 * given up or no longer wanted; the record goes when none is left.
 *
 * Pure functions; the engine (`dcaHelper.markDealOrderBlocked`) persists.
 */

type LevelOrder = {
  typeOrder?: string
  type?: string
  side?: string
  origPrice?: string | number
  price?: string | number
}

/**
 * The level an order stands for. A take profit and a market order have no
 * stable price (the take profit follows the average, a market order has
 * none), so they are keyed by role and side alone.
 */
export const dealOrderLevelKey = (order: LevelOrder): string => {
  const priced =
    order.typeOrder !== TypeOrderEnum.dealTP && order.type !== 'MARKET'
  const price = priced ? +(order.origPrice || order.price || 0) : ''
  return `${order.typeOrder ?? ''}|${order.side ?? ''}|${price}`
}

/** The order's role, in the dashboard's words. */
export const dealOrderTypeLabel = (typeOrder?: string): string => {
  switch (typeOrder) {
    case TypeOrderEnum.dealRegular:
      return 'DCA'
    case TypeOrderEnum.dealGrid:
      return 'grid'
    case TypeOrderEnum.dealTP:
      return 'take profit'
    case TypeOrderEnum.dealStart:
      return 'base'
    default:
      return 'order'
  }
}

/** Order roles that can block an open deal. The opening order has `startBlocked`. */
export const blocksOpenDeal = (order: { typeOrder?: string; dealId?: unknown }) =>
  !!order.dealId &&
  (order.typeOrder === TypeOrderEnum.dealRegular ||
    order.typeOrder === TypeOrderEnum.dealGrid ||
    order.typeOrder === TypeOrderEnum.dealTP)

/** The record after `order` was refused with `reason`. */
export const addDealOrderBlock = (
  prev: DealOrderBlock | undefined,
  order: LevelOrder,
  reason: string,
  subType: string | undefined,
  now: number,
): DealOrderBlock => {
  const key = dealOrderLevelKey(order)
  const levels = prev?.levels ?? []
  const price = +(order.origPrice || order.price || 0)
  return {
    reason: reason.slice(0, 500),
    ...(subType ? { subType } : {}),
    orderType: dealOrderTypeLabel(order.typeOrder),
    ...(order.side ? { side: order.side } : {}),
    ...(price && order.type !== 'MARKET' ? { price } : {}),
    since: prev?.since ?? now,
    lastAttempt: now,
    attempts: (prev?.attempts ?? 0) + 1,
    levels: levels.includes(key) ? levels : [...levels, key].slice(-50),
  }
}

/**
 * The record after `order`'s level was resolved: `undefined` when no refused
 * level is left, the same object when the level was not refused.
 */
export const clearDealOrderBlock = (
  prev: DealOrderBlock | undefined,
  order: LevelOrder,
): DealOrderBlock | undefined => {
  if (!prev) {
    return undefined
  }
  const key = dealOrderLevelKey(order)
  const levels = prev.levels ?? []
  if (!levels.includes(key)) {
    return prev
  }
  const left = levels.filter((l) => l !== key)
  return left.length ? { ...prev, levels: left } : undefined
}
