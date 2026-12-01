/**
 * A spot new-deal shortfall the stored balances already proved, kept so the
 * next attempt on the pair can be refused without rebuilding the order ladder.
 *
 * It may only answer what a full check would answer. `provesShortfall` compares
 * what the account holds NOW with the LEAST the deal could require after a
 * small price move, so a deal that became fundable always reaches the full
 * check. It delays nothing: every attempt still runs.
 */
import { OrderSizeTypeEnum } from '../../../types'

/** A price move up to this keeps the remembered requirement usable. */
export const SHORTFALL_PRICE_TOLERANCE = 0.005
/** Re-checked in full at least this often. */
export const SHORTFALL_MAX_AGE_MS = 5 * 60 * 1000
/** Further discount on the requirement, for roundings outside the steps. */
const SAFETY = 0.99

export type KnownShortfall = {
  at: number
  /** `settingsSignature` of the settings the requirement was computed from. */
  settings: string
  price: number
  required: number
  /** Available balance the full check compared with. */
  available: number
  /** Most the requirement can fall when each order drops one quantity step. */
  rounding: number
}

type SizingSettings = {
  orderSizeType?: string
  useReinvest?: boolean
  useRiskReduction?: boolean
  useRiskReward?: boolean
}

/**
 * Only deals whose requirement is a fixed size, so that nothing but the price
 * and the settings can lower it. Percentage, USD, compounding and risk-reward
 * sizes move with the balance, a rate or the profit.
 */
export const shortfallRememberable = (s: SizingSettings): boolean =>
  (s.orderSizeType === OrderSizeTypeEnum.base ||
    s.orderSizeType === OrderSizeTypeEnum.quote) &&
  !s.useReinvest &&
  !s.useRiskReduction &&
  !s.useRiskReward

export const settingsSignature = (s: unknown): string => JSON.stringify(s)

export const shortfallRounding = (
  orders: number,
  step: number,
  price: number,
  isLong: boolean,
): number => orders * step * (isLong ? price : 1)

export const provesShortfall = (
  known: KnownShortfall,
  now: { at: number; settings: string; price: number; free: number },
): boolean => {
  const age = now.at - known.at
  if (!(age >= 0 && age < SHORTFALL_MAX_AGE_MS)) {
    return false
  }
  if (
    !(
      Math.abs(now.price - known.price) <=
      known.price * SHORTFALL_PRICE_TOLERANCE
    )
  ) {
    return false
  }
  if (now.settings !== known.settings) {
    return false
  }
  const least =
    known.required * (1 - SHORTFALL_PRICE_TOLERANCE) * SAFETY - known.rounding
  return least > now.free
}
