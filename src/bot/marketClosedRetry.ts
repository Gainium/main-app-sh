import { TypeOrderEnum } from '../../types'

/**
 * Orders refused because the venue's market for the pair is closed.
 *
 * Some venues only trade a pair during set hours: Bitget's stock tokens close
 * outside their sessions, at weekends and on US holidays, and refuse every
 * order meanwhile. Such a refusal is not about the order, so writing it off
 * leaves the deal without it until someone restarts the bot, and a restart
 * during the closed spell meets the same refusal. The engine instead keeps the
 * order by level and places it again later, backing off while the market
 * stays closed, and tells the user once per pair per closed spell.
 */

/** First retry after a closed-market refusal. */
export const MARKET_CLOSED_RETRY_MIN_MS = 5 * 60_000

/** Longest wait between retries while the market stays closed. */
export const MARKET_CLOSED_RETRY_MAX_MS = 60 * 60_000

/**
 * A refusal this long after the previous one starts a new closed spell: the
 * retry delay starts over and the user is told again.
 */
export const MARKET_CLOSED_SPELL_GAP_MS = 3 * MARKET_CLOSED_RETRY_MAX_MS

/**
 * After the venue refuses an order because the pair's market is closed, the
 * pair's other orders this soon after are held by the bot without being sent:
 * the venue would refuse each one the same way. The first order sent after
 * this window is the probe for the pair. Shorter than the first retry, so
 * every retry pass opens with one probe per pair.
 */
export const MARKET_CLOSED_PROBE_WINDOW_MS = 60_000

/**
 * The closed-market refusal the pair's next order is held on without being
 * sent, or `null` once the window after the venue's last refusal is over.
 */
export const closedPairReason = (
  refusals: Map<string, { at: number; reason: string }> | undefined,
  symbol: string,
  now: number,
): string | null => {
  const last = refusals?.get(symbol)
  if (!last) {
    return null
  }
  if (now - last.at >= MARKET_CLOSED_PROBE_WINDOW_MS) {
    refusals?.delete(symbol)
    return null
  }
  return last.reason
}

/** Delay before retry number `attempt` (0 = the first refusal). */
export const marketClosedRetryDelay = (attempt: number): number =>
  Math.min(
    MARKET_CLOSED_RETRY_MAX_MS,
    MARKET_CLOSED_RETRY_MIN_MS * 2 ** Math.max(0, Math.floor(attempt)),
  )

/**
 * A level counts as due this much before its due time, so a timer that fires
 * a few ms early still sends it. Spec 317.
 */
export const MARKET_CLOSED_DUE_SLACK_MS = 1_000

/**
 * Which held levels the retry pass sends at `now`, and how long until the
 * earliest one still waiting (`null` when none is). Each level waits for its
 * own back-off: a short refusal of one level never brings another forward. A
 * level with no due time is due. Spec 317.
 */
export const takeDueLevels = (
  dueAt: ReadonlyMap<string, number> | undefined,
  keys: Iterable<string>,
  now: number,
): { due: string[]; nextDelay: number | null } => {
  const due: string[] = []
  let next: number | null = null
  for (const k of keys) {
    const at = dueAt?.get(k)
    if (at === undefined || at <= now + MARKET_CLOSED_DUE_SLACK_MS) {
      due.push(k)
    } else if (next === null || at < next) {
      next = at
    }
  }
  return { due, nextDelay: next === null ? null : Math.max(0, next - now) }
}

type LevelOrder = {
  dealId?: string | null
  typeOrder?: string
  side?: string
  origPrice?: string | number
  price?: string | number
  dcaLevel?: number | null
}

/**
 * The level an order stands for. Each attempt carries a fresh client order id,
 * so retries are tracked by level, not by id.
 */
export const marketClosedLevelKey = (order: LevelOrder): string =>
  [
    order.dealId ?? '',
    order.typeOrder ?? '',
    order.side ?? '',
    Number(order.origPrice) || Number(order.price) || 0,
    order.dcaLevel ?? '',
  ].join('|')

/**
 * A DCA order the venue refused for insufficient balance is kept by level
 * and placed again on the same back-off as a closed market, as a limit at the
 * level's own price. After this long without the venue accepting it the bot
 * stops trying and records the level as skipped. Spec 271.
 */
export const BALANCE_REFUSAL_GIVE_UP_MS = 24 * 60 * 60_000

/**
 * Has a level refused for balance since `firstAt` run out of retries at `now`?
 * Spec 271.
 */
export const balanceRefusalExpired = (firstAt: number, now: number): boolean =>
  now - firstAt >= BALANCE_REFUSAL_GIVE_UP_MS

/** What the user is told, once per pair per refusal spell. Spec 271. */
export const balanceRefusalNotice = (symbol: string): string =>
  `The exchange refused a DCA order on ${symbol} for insufficient balance. The bot will place it again at its level's price, retrying for up to 24 hours. Free up or add funds to let it through.`

/**
 * The same for a combo grid order. A grid level is never given up: the
 * minigrid needs it to trade, so it is retried for as long as the minigrid
 * still holds it.
 */
export const gridBalanceRefusalNotice = (symbol: string): string =>
  `The exchange refused a grid order on ${symbol} for insufficient balance. The bot will keep placing it again at its level's price until it goes through. Free up or add funds to let it through.`

/**
 * Order types a balance refusal holds for retry (spec 271): DCA orders and
 * combo grid orders, as limits only.
 */
export const isBalanceRetriedOrder = (order: {
  typeOrder?: string
  type?: string
}): boolean =>
  (order.typeOrder === TypeOrderEnum.dealRegular ||
    order.typeOrder === TypeOrderEnum.dealGrid) &&
  order.type !== 'MARKET'

/**
 * Is this a resting DCA level spec 434 counts for balance? Those are listed as
 * skipped once given up. Spec 623.
 */
export const isBalanceGivenUpDcaLevel = (
  order: { typeOrder?: string; type?: string },
  spell: { cls: string; close?: boolean },
): boolean =>
  spell.cls === 'balance' &&
  !spell.close &&
  order.typeOrder === TypeOrderEnum.dealRegular &&
  isBalanceRetriedOrder(order)

/** Why a DCA level was given up, when it is not spec 271's own clock. */
export type LevelGiveUpReason = {
  text: string
  subType: string
  /** Refused for balance: said in spec 271's words, once. Spec 623. */
  balance?: boolean
  /** Given up earlier: list it if it is missing from the skipped levels. */
  heal?: boolean
}

/**
 * What the user is told when the bot stops retrying a level refused for
 * balance. `recorded`: the level is now on the deal's skipped DCA levels and
 * can be executed from the deal. Spec 271.
 */
export const balanceRefusalGaveUpNotice = (input: {
  symbol: string
  price: string | number
  level?: number | null
  recorded: boolean
}): string =>
  `DCA ${input.level ? `level ${input.level}` : 'order'} at ${input.price} on ${input.symbol} was refused by the exchange for insufficient balance for 24 hours, so the bot stopped retrying it. ${
    input.recorded
      ? 'It is listed under the deal\'s skipped DCA levels; you can execute it from the deal.'
      : 'It will be placed again the next time the deal\'s orders are rebuilt.'
  }`

/** What the user is told, once per pair per closed spell. */
export const marketClosedNotice = (symbol: string): string =>
  `The exchange's market for ${symbol} is closed right now, so the bot's orders for it could not be placed. The bot will place them automatically when trading reopens; there is nothing you need to do.`

/**
 * Is `reason` a venue saying the pair's market takes post-only orders only
 * right now? Kraken Futures switches a market to post-only for a while (after
 * maintenance, in fast markets) and refuses every other order with the bare
 * status `marketIsPostOnly`, which the connector passes on as the reason. The
 * refusal is about the market, not the order, so the order is held and placed
 * again on the closed-market back-off. Order-specific statuses such as
 * `postWouldExecute` are not. Spec 407.
 */
export const isVenuePostOnlyRefusal = (reason: unknown): boolean =>
  `${reason ?? ''}`.trim() === 'marketIsPostOnly'

/**
 * The venue refused a reduce-only order because the position has no
 * reduce-only room left: other reduce-only orders resting on the same
 * position already cover it (Bybit truncates the order to the room left, and
 * refuses it when that is zero). The position is not flat. Spec 450.
 */
export const isReduceOnlyRoomRefusal = (reason: unknown): boolean =>
  `${reason ?? ''}`.toLowerCase().includes('orderqty will be truncated to zero')

/** What the user is told, once per pair per spell. Spec 450. */
export const reduceOnlyRoomRefusalNotice = (symbol: string): string =>
  `The exchange refused a grid order on ${symbol} because the position has no room left for another reduce-only order: other orders on the same position already use it. The bot keeps the level and will place it again automatically once there is room; there is nothing you need to do.`

/** What the user is told, once per pair per post-only spell. Spec 407. */
export const postOnlyRefusalNotice = (symbol: string): string =>
  `The exchange is accepting only post-only orders on ${symbol} right now, so the bot's orders for it could not be placed. The bot will place them again automatically once the exchange accepts regular orders; there is nothing you need to do.`
