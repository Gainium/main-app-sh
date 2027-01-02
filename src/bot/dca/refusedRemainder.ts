import type { Order } from '../../../types'
import { OrderSideEnum, TypeOrderEnum } from '../../../types'
import { executedFillQty } from './executedFill'
import { sweepBaseFeesPaid } from './sweepBaseFee'

/**
 * Spec `642` §1.2. How many coins a closed spot LONG deal has left after the
 * venue refused the sale of `qty` of them: what its own orders bought, less
 * what they sold and the fees taken in base. Never more than what was already
 * recorded as unsold (`prior`) plus the refused quantity, so a deal that keeps
 * coins on purpose is not reported for them. With no orders to read, that
 * limit is the answer.
 */
export const refusedRemainderLeft = (p: {
  prior: number
  qty: number
  orders?: Order[]
  fee?: { maker?: number | null; taker?: number | null } | null
  baseAsset?: string
  quoteAsset?: string
  feeByAsset?: boolean
}): number => {
  const most = p.prior + p.qty
  if (!p.orders) return most
  const own = p.orders.filter(
    (o) =>
      executedFillQty(o) > 0 &&
      ![
        TypeOrderEnum.fee,
        TypeOrderEnum.br,
        TypeOrderEnum.rebalance,
        TypeOrderEnum.funding,
      ].includes(o.typeOrder),
  )
  const open = own.reduce(
    (acc, o) =>
      acc + executedFillQty(o) * (o.side === OrderSideEnum.buy ? 1 : -1),
    0,
  )
  const fees = sweepBaseFeesPaid(
    own,
    p.fee,
    p.baseAsset,
    p.quoteAsset,
    p.feeByAsset,
  )
  return Math.max(0, Math.min(open - fees, most))
}
