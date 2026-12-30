import type { ClearBotSchema } from '../../types'
import { StrategyEnum } from '../../types'
import { profitOutsideBalances } from './gridCloseRemainder'

/** Below this share of the final value the held side is only dust. */
const DUST_SHARE = 0.005
/**
 * Booked and held results this close (share of the initial value) differ only by
 * the closing fee and the USD rate each profit was booked at.
 */
const BOOKED_TOLERANCE = 0.01

export type ClosedSpotGrid = Pick<
  ClearBotSchema,
  | 'initialBalances'
  | 'currentBalances'
  | 'initialPrice'
  | 'usdRate'
  | 'profit'
  | 'lastPrice'
  | 'lastUsdRate'
  | 'bookedSinceBaseline'
> & {
  settings: Pick<ClearBotSchema['settings'], 'profitCurrency' | 'strategy'>
}

/**
 * What a finished spot grid ended with, at its last price (spec 517 §4.2).
 *
 * Closing by selling moves the proceeds into `currentBalances` and books the
 * result into `profit.total`. Only grid profit (`freeTotal`) and the results of
 * earlier runs (spec 625) sit outside the balances, so adding `total` would count
 * the closing result twice.
 *
 * The dashboard shows closed grids by the same rule (`closedGridValue`). Keep the
 * two in step, or lists sort by other figures than they show.
 */
export const closedSpotGridValue = (
  bot: ClosedSpotGrid,
): {
  valueUsd: number
  /** The value is initial value plus booked profit, so nothing is unrealized. */
  matchesBooked: boolean
} => {
  const price = bot.lastPrice ?? 0
  const usdRate = bot.lastUsdRate ?? 0
  const held = bot.currentBalances
  const profitInBase = bot.settings.profitCurrency === 'base'
  const heldQuote = held.base * price + held.quote
  const inventoryQuote =
    bot.settings.strategy === StrategyEnum.short
      ? held.quote
      : held.base * price
  const nothingHeld = Math.abs(inventoryQuote) <= heldQuote * DUST_SHARE
  const initialQuote =
    bot.initialBalances && bot.initialPrice
      ? bot.initialBalances.base * bot.initialPrice + bot.initialBalances.quote
      : undefined

  const total = bot.profit?.total ?? 0
  let free = profitOutsideBalances(bot)
  if (
    typeof bot.bookedSinceBaseline !== 'number' &&
    !bot.profit?.freeTotal &&
    nothingHeld &&
    initialQuote !== undefined
  ) {
    // No separate grid profit: `total` is either the closing result, which the
    // balances already hold, or grid profit from before the two were split.
    const closingResult = profitInBase
      ? heldQuote / price - initialQuote / bot.initialPrice
      : heldQuote - initialQuote
    if (Math.abs(total - closingResult) < Math.abs(total) / 2) {
      free = 0
    }
  }

  const valueUsd = (heldQuote + (profitInBase ? free * price : free)) * usdRate
  const bookedUsd = bot.profit?.totalUsd
  if (nothingHeld && initialQuote && bot.usdRate && bookedUsd !== undefined) {
    const initialUsd = initialQuote * bot.usdRate
    const bookedValue = initialUsd + bookedUsd
    if (Math.abs(bookedValue - valueUsd) <= initialUsd * BOOKED_TOLERANCE) {
      return { valueUsd: bookedValue, matchesBooked: true }
    }
  }
  return { valueUsd, matchesBooked: false }
}
