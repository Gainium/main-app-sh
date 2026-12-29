import RedisClient from '../db/redis'
import logger from '../utils/logger'
import { TypeOrderEnum } from '../../types'

/**
 * One give-up rule for every order the venue keeps refusing.
 *
 * The engine has many retry paths (held levels, auth / compliance / balance
 * cooldowns, take-profit and stop-loss re-sends). Each backs off, but almost
 * none of them ever stops: a refusal only the user can lift was re-sent at the
 * back-off rate for as long as the bot ran. Every one of those paths ends in
 * the same send call, so the rule lives there, keyed by the order's identity
 * rather than by the path that re-sent it:
 *
 * - each real venue refusal of an order identity extends one spell, which
 *   starts at the first refusal and ends when the venue accepts it;
 * - an OPENING order (base, DCA order, grid level, add funds) is given up once
 *   the spell is older than its refusal class's limit: it is not sent again,
 *   a held level is dropped, the user is told once. The same identity is still
 *   probed once a week, and never after 30 days;
 * - a CLOSING order (take profit, stop loss, close, any reduce-only order) is
 *   not given up at the limit: it drops to one re-send every 6 h, and after
 *   30 days it stops; the position stays open and the user is told to close
 *   it by hand. A close refused for balance does not wait the 6 h out once
 *   the account can pay for it: see {@link closeFunded}. Neither does a spot
 *   grid sell given up for balance, on a combo or a grid bot: it sells coins
 *   the bot bought, so it is sent again once they are free
 *   ({@link sellsDealCoins}).
 *
 * Fixing the cause from Gainium (new API key, builder fee re-approved) clears
 * every spell of the account at once through {@link clearAccount}.
 */

/** Refusal classes with their own limit. */
export type RefusalClass =
  | 'auth'
  | 'compliance'
  | 'balance'
  | 'riskTier'
  | 'marketClosed'
  | 'other'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

/** How long a refusal of one class is retried before the give-up applies. */
export const REFUSAL_GIVE_UP_MS: Record<RefusalClass, number> = {
  // Dead key, gone API wallet, revoked builder fee: only the user can lift it.
  auth: DAY,
  compliance: DAY,
  // Same as the existing DCA balance give-up (spec 271).
  balance: DAY,
  riskTier: DAY,
  // Closed and post-only markets come back on their own, and a closure lasts
  // a weekend or a holiday.
  marketClosed: 7 * DAY,
  other: DAY,
}

/** A closing order past its limit is sent at most this often. */
export const CLOSE_PROBE_EVERY_MS = 6 * HOUR
/** An opening order past its limit is probed at most this often. */
export const ENTRY_PROBE_EVERY_MS = 7 * DAY
/** No probe at all once the spell is this old. */
export const REFUSAL_STOP_AFTER_MS = 30 * DAY
/**
 * A spell with no refusal for this long is over: the path stopped asking, so
 * the next refusal starts a new clock. Longer than the slowest probe above.
 */
export const REFUSAL_SPELL_GAP_MS = 8 * DAY
/** How long a granted attempt covers the re-pricing of its own order. */
const PROBE_REPRICE_MS = 5 * 60 * 1000

export type RefusalStage = 'retrying' | 'probing' | 'givenUp'

export type RefusalSpell = {
  firstAt: number
  lastAt: number
  /** Last time the order was let through after the limit. */
  probeAt?: number
  /** The order that attempt was granted to, until its one re-pricing. */
  probeFor?: { id: string; price: string }
  attempts: number
  cls: RefusalClass
  stage: RefusalStage
  reason: string
  close: boolean
  exchangeUUID: string
  /** Free balance of the asset a refused spot close spends, at that refusal. */
  free?: number
}

/** What a held close would spend, and what the account has free for it. */
export type CloseFunds = { free: number; required: number }

export type RefusalOrder = {
  symbol: string
  side: string
  typeOrder?: string
  dealId?: string | null
  reduceOnly?: boolean
  ladderLevel?: number | null
  origPrice?: string | number
  price?: string | number
  clientOrderId?: string
}

/** Notice subType for a spell that changed stage. */
export const refusalGivenUpSubType = 'Order given up'

/** The bot's own trading orders; swaps, fees, funding and hedges are not. */
const TRACKED = new Set<string>([
  TypeOrderEnum.regular,
  TypeOrderEnum.dealStart,
  TypeOrderEnum.dealRegular,
  TypeOrderEnum.dealTP,
  TypeOrderEnum.dealGrid,
  TypeOrderEnum.stop,
])

export const isGiveUpTracked = (o: RefusalOrder): boolean =>
  TRACKED.has(`${o.typeOrder ?? ''}`)

/** Orders that take a position off rather than build one. */
export const isClosingOrder = (o: RefusalOrder): boolean =>
  !!o.reduceOnly ||
  o.typeOrder === TypeOrderEnum.dealTP ||
  o.typeOrder === TypeOrderEnum.stop ||
  o.typeOrder === TypeOrderEnum.liquidation

/**
 * A grid sell: it opens nothing, it sells coins already bought, by the deal of
 * a combo bot or by a grid bot, whose levels are `regular` orders of no deal.
 * Short of coins it waits for them like a close does. Futures grid sells spend
 * no wallet balance: the caller has no funds to report for those.
 */
export const sellsDealCoins = (o: RefusalOrder): boolean =>
  o.side === 'SELL' &&
  !o.reduceOnly &&
  (o.typeOrder === TypeOrderEnum.dealGrid
    ? !!o.dealId
    : o.typeOrder === TypeOrderEnum.regular && !o.dealId)

/**
 * The order's identity across re-sends: each re-send gets a new client id, and
 * a close is re-priced, so neither can key the spell.
 */
export const refusalIdentity = (botId: string, o: RefusalOrder): string => {
  const deal = `${o.dealId ?? ''}`
  if (isClosingOrder(o)) {
    return [botId, deal, 'close', o.typeOrder ?? '', o.side, o.symbol].join('|')
  }
  const level =
    typeof o.ladderLevel === 'number'
      ? `L${o.ladderLevel}`
      : `${o.origPrice ?? o.price ?? ''}`
  return [botId, deal, o.typeOrder ?? '', o.side, o.symbol, level].join('|')
}

/**
 * Which limit applies, or `null` for a refusal that is not about this order
 * staying refusable (rate limits, connectivity) and must never count.
 */
export const classifyRefusal = (input: {
  reason: string
  subType: string
  balance: boolean
  hardAuth: boolean
  compliance: boolean
  riskTier: boolean
  marketClosed: boolean
  transient: boolean
}): RefusalClass | null => {
  if (input.transient) {
    return null
  }
  if (input.hardAuth) return 'auth'
  if (input.compliance) return 'compliance'
  if (input.balance) return 'balance'
  if (input.riskTier) return 'riskTier'
  if (input.marketClosed) return 'marketClosed'
  return 'other'
}

/** Pure: the spell after one more real refusal at `now`. */
export const nextSpell = (
  prev: RefusalSpell | null,
  input: {
    now: number
    cls: RefusalClass
    reason: string
    close: boolean
    exchangeUUID: string
    free?: number
  },
): RefusalSpell => {
  const { now } = input
  const fresh = !prev || now - prev.lastAt >= REFUSAL_SPELL_GAP_MS
  const firstAt = fresh || !prev ? now : prev.firstAt
  const age = now - firstAt
  // The class can change within a spell (a closed market, then a balance
  // refusal); the longer limit wins so a spell never ends early.
  const cls =
    !fresh &&
    prev &&
    REFUSAL_GIVE_UP_MS[prev.cls] > REFUSAL_GIVE_UP_MS[input.cls]
      ? prev.cls
      : input.cls
  let stage: RefusalStage = 'retrying'
  if (age >= REFUSAL_STOP_AFTER_MS) {
    stage = 'givenUp'
  } else if (age >= REFUSAL_GIVE_UP_MS[cls]) {
    stage = input.close ? 'probing' : 'givenUp'
  }
  return {
    firstAt,
    lastAt: now,
    probeAt: fresh ? undefined : prev?.probeAt,
    attempts: fresh || !prev ? 1 : prev.attempts + 1,
    cls,
    stage,
    // Our own answer quoted back at us is not a reason of the venue's.
    reason:
      unwrapHeldReason(input.reason).slice(0, 300) ||
      (fresh ? '' : (prev?.reason ?? '')),
    close: input.close,
    exchangeUUID: input.exchangeUUID,
    free: input.free ?? (fresh ? undefined : prev?.free),
  }
}

/**
 * Pure: is this spell a close, or a grid sell of coins already bought, held
 * only because the account was short?
 */
export const waitsForFunds = (
  spell: RefusalSpell | null | undefined,
  now: number,
  order?: RefusalOrder,
): spell is RefusalSpell =>
  !!spell &&
  (spell.close || (!!order && sellsDealCoins(order))) &&
  spell.cls === 'balance' &&
  now - spell.firstAt < REFUSAL_STOP_AFTER_MS

/**
 * Pure: money arrived for a close held for balance, so it is sent now instead
 * of at its next 6 h probe. The free balance must pay for the order AND be
 * higher than at the last refusal: a refusal the balance does not explain is
 * therefore never re-sent on the same balance.
 */
export const closeFunded = (
  spell: RefusalSpell,
  funds: CloseFunds | null | undefined,
): boolean =>
  !!funds &&
  funds.required > 0 &&
  funds.free >= funds.required &&
  funds.free > (spell.free ?? 0)

export type RefusalDecision = (
  | { send: true; spell: RefusalSpell | null }
  | { send: false; spell: RefusalSpell; reason: string }
) & {
  /** A spell is stored for this order, whatever its stage. */
  exists?: boolean
}

/** Pure: may this send go to the venue? */
export const decideSend = (
  spell: RefusalSpell | null,
  now: number,
  accountClearedAt?: number,
): RefusalDecision => {
  if (
    !spell ||
    spell.stage === 'retrying' ||
    now - spell.lastAt >= REFUSAL_SPELL_GAP_MS ||
    (accountClearedAt && accountClearedAt > spell.lastAt)
  ) {
    return { send: true, spell: null }
  }
  if (now - spell.firstAt >= REFUSAL_STOP_AFTER_MS) {
    return { send: false, spell, reason: givenUpReason(spell) }
  }
  const every = spell.close ? CLOSE_PROBE_EVERY_MS : ENTRY_PROBE_EVERY_MS
  const last = Math.max(spell.probeAt ?? 0, spell.lastAt)
  if (now - last >= every) {
    return { send: true, spell }
  }
  return { send: false, spell, reason: givenUpReason(spell) }
}

/**
 * Pure: is this the order an attempt was just granted to, moved to a price the
 * venue accepts? The venue refused the first price on its band, so this is the
 * other half of the same attempt, not a second one. Spec 510.
 */
export const isRepriceOfGranted = (
  spell: RefusalSpell,
  order: RefusalOrder,
  now: number,
): boolean =>
  !!spell.probeFor &&
  spell.probeFor.id === order.clientOrderId &&
  spell.probeFor.price !== `${order.price}` &&
  now - (spell.probeAt ?? 0) <= PROBE_REPRICE_MS

/**
 * Pure: when a refused close may be asked for again, or `null` once that is
 * past the 30-day stop. Spec 510.
 */
export const nextProbeAt = (
  spell: RefusalSpell,
  now: number,
): number | null => {
  const at = Math.max(spell.probeAt ?? 0, spell.lastAt) + CLOSE_PROBE_EVERY_MS
  return Math.max(at, now) < spell.firstAt + REFUSAL_STOP_AFTER_MS ? at : null
}

const HELD_PREFIX = 'Not sent: the exchange has refused this order since'

/** Did the give-up gate answer this, instead of the venue? */
export const isHeldByGiveUp = (reason: string) => reason.includes(HELD_PREFIX)

/**
 * Pure: the venue's reason inside our own held answer. Spells stored before
 * spec 595 can hold the prefix several times over, cut off at 300 characters:
 * nothing of the venue's words is left then, and the answer is ''.
 */
export const unwrapHeldReason = (reason: string): string => {
  let rest = reason
  while (rest.startsWith(HELD_PREFIX)) {
    const end = rest.indexOf('. ', HELD_PREFIX.length)
    if (end === -1) {
      return ''
    }
    rest = rest.slice(end + 2)
  }
  return rest !== reason && HELD_PREFIX.startsWith(rest) ? '' : rest
}

const givenUpReason = (spell: RefusalSpell) => {
  // The callers read the refusal class from this text, so a balance spell
  // whose reason was lost must still say so.
  const reason =
    spell.reason ||
    (spell.cls === 'balance' ? 'Insufficient balance.' : 'Reason not recorded.')
  return `${HELD_PREFIX} ${new Date(spell.firstAt).toISOString()}. ${reason}`
}

const logPrefix = '[RefusalGiveUp]'
const spellKey = (identity: string) => `rg:sp:${identity}`
const accountKey = (uuid: string) => `rg:acct:${uuid}`
const ttlSec = Math.ceil((REFUSAL_STOP_AFTER_MS + REFUSAL_SPELL_GAP_MS) / 1000)

const parse = (raw: unknown): RefusalSpell | null => {
  if (typeof raw !== 'string' || !raw) {
    return null
  }
  try {
    const s = JSON.parse(raw) as RefusalSpell
    return Number.isFinite(s.firstAt) && Number.isFinite(s.lastAt)
      ? { ...s, reason: unwrapHeldReason(`${s.reason ?? ''}`) }
      : null
  } catch {
    return null
  }
}

export class RefusalGiveUp {
  /**
   * Pre-send gate. Fail-open: any Redis error lets the order go. `funds` is
   * asked only for an order this gate would hold for balance and that is sent
   * once the money is there ({@link waitsForFunds}).
   */
  static async decide(
    botId: string,
    order: RefusalOrder,
    exchangeUUID: string,
    now = Date.now(),
    funds?: () => Promise<CloseFunds | null>,
  ): Promise<RefusalDecision> {
    try {
      const redis = await RedisClient.getInstance()
      const identity = refusalIdentity(botId, order)
      const [rawSpell, rawCleared] = await Promise.all([
        redis.get(spellKey(identity)),
        exchangeUUID ? redis.get(accountKey(exchangeUUID)) : undefined,
      ])
      const spell = parse(rawSpell)
      let decision = decideSend(spell, now, Number(rawCleared) || undefined)
      if (!decision.send && spell && isRepriceOfGranted(spell, order, now)) {
        const { probeFor: _used, ...rest } = spell
        await redis.set(spellKey(identity), JSON.stringify(rest), ttlSec)
        return { send: true, spell: rest, exists: true }
      }
      if (!decision.send && funds && waitsForFunds(spell, now, order)) {
        const seen = await funds().catch(() => null)
        if (closeFunded(spell, seen)) {
          decision = { send: true, spell }
        } else if (seen && sellsDealCoins(order)) {
          await RefusalGiveUp.lowerFree(botId, order, seen.free)
        }
      }
      if (decision.send && decision.spell) {
        // Let one probe through and remember it, so sibling workers and the
        // next tick do not each take one.
        await redis.set(
          spellKey(identity),
          JSON.stringify({
            ...decision.spell,
            probeAt: now,
            probeFor: order.clientOrderId
              ? { id: order.clientOrderId, price: `${order.price}` }
              : undefined,
          }),
          ttlSec,
        )
      }
      return { ...decision, exists: !!spell }
    } catch (e) {
      logger.error(`${logPrefix} decide error: ${(e as Error)?.message ?? e}`)
      return { send: true, spell: null }
    }
  }

  /**
   * After a REAL venue refusal. Returns the spell and whether its stage just
   * changed, so the caller tells the user once.
   */
  static async record(
    botId: string,
    order: RefusalOrder,
    input: {
      cls: RefusalClass
      reason: string
      exchangeUUID: string
      free?: number
    },
    now = Date.now(),
  ): Promise<{ spell: RefusalSpell; changed: boolean } | null> {
    try {
      const redis = await RedisClient.getInstance()
      const key = spellKey(refusalIdentity(botId, order))
      const prev = parse(await redis.get(key))
      const spell = nextSpell(prev, {
        now,
        cls: input.cls,
        reason: input.reason,
        close: isClosingOrder(order),
        exchangeUUID: input.exchangeUUID,
        free: input.free,
      })
      await redis.set(key, JSON.stringify(spell), ttlSec)
      const changed =
        spell.stage !== 'retrying' &&
        (!prev ||
          prev.stage !== spell.stage ||
          now - prev.lastAt >= REFUSAL_SPELL_GAP_MS)
      return { spell, changed }
    } catch (e) {
      logger.error(`${logPrefix} record error: ${(e as Error)?.message ?? e}`)
      return null
    }
  }

  /**
   * The balance was seen lower than at the last refusal. A refusal can be
   * stored next to a balance the previous order had already spent; left there,
   * the order would wait for more than it needs.
   */
  static async lowerFree(
    botId: string,
    order: RefusalOrder,
    free: number,
  ): Promise<void> {
    try {
      const redis = await RedisClient.getInstance()
      const key = spellKey(refusalIdentity(botId, order))
      const spell = parse(await redis.get(key))
      if (spell && Number.isFinite(free) && free < (spell.free ?? 0)) {
        await redis.set(key, JSON.stringify({ ...spell, free }), ttlSec)
      }
    } catch (e) {
      logger.error(
        `${logPrefix} lowerFree error: ${(e as Error)?.message ?? e}`,
      )
    }
  }

  /**
   * Read-only: when a refused close is due its next attempt; `null` when none
   * is owed (no refusal on record, or past the 30-day stop). Spec 510.
   */
  static async nextCloseProbeAt(
    botId: string,
    order: RefusalOrder,
    now = Date.now(),
  ): Promise<number | null> {
    try {
      const redis = await RedisClient.getInstance()
      const spell = parse(
        await redis.get(spellKey(refusalIdentity(botId, order))),
      )
      return spell && nextProbeAt(spell, now)
    } catch (e) {
      logger.error(
        `${logPrefix} nextCloseProbeAt error: ${(e as Error)?.message ?? e}`,
      )
      return now + CLOSE_PROBE_EVERY_MS
    }
  }

  /** The venue took the order: its spell is over. */
  static async clear(botId: string, order: RefusalOrder): Promise<void> {
    try {
      const redis = await RedisClient.getInstance()
      await redis.del(spellKey(refusalIdentity(botId, order)))
    } catch (e) {
      logger.error(`${logPrefix} clear error: ${(e as Error)?.message ?? e}`)
    }
  }

  /**
   * The user fixed the account (key re-entered, builder fee re-approved):
   * every spell recorded before now stops holding orders.
   */
  static async clearAccount(exchangeUUID: string, now = Date.now()) {
    if (!exchangeUUID) {
      return
    }
    try {
      const redis = await RedisClient.getInstance()
      await redis.set(accountKey(exchangeUUID), `${now}`, ttlSec)
    } catch (e) {
      logger.error(
        `${logPrefix} clearAccount error: ${(e as Error)?.message ?? e}`,
      )
    }
  }
}

/** What the user is told when a spell changes stage. */
export const refusalGiveUpNotice = (input: {
  symbol: string
  stage: RefusalStage
  close: boolean
  sinceIso: string
  reason: string
  /** Arriving funds send it before the next probe. */
  fundsRelease?: boolean
  /** Grid sells of the deal that wait for its coins, by price. */
  waitingSells?: string[]
}): string => {
  const sells = input.waitingSells ?? []
  const what = input.close
    ? 'a closing order'
    : sells.length
      ? `the grid sell${sells.length === 1 ? '' : 's'} at ${sells.join(', ')}`
      : 'an order'
  const since = `The exchange has refused ${what} on ${input.symbol} since ${input.sinceIso} (${input.reason}).`
  if (input.stage === 'probing') {
    return `${since} The bot now re-sends it once every 6 hours, for up to 30 days from the first refusal${
      input.fundsRelease
        ? ', or sooner once the account has enough free balance for it'
        : ''
    }.`
  }
  if (input.close) {
    return `${since} The bot stopped re-sending it and the position stays open: close it from the deal when the cause is fixed.`
  }
  if (sells.length) {
    return `${since} ${sells.length === 1 ? 'It is' : 'They are'} sent again as soon as the account has enough free balance, for up to 30 days from the first refusal.`
  }
  return `${since} The bot stopped re-sending it.`
}

/**
 * How every RetryBackoff namespace in core ends. The guard test
 * (`refusalGiveUp.spec.ts`) fails on any namespace missing here, so a new retry
 * loop cannot ship without saying how it stops. Loops that re-send orders end
 * through the send gate above, because every re-send passes it.
 */
export const RETRY_LOOP_ENDINGS: Record<string, string> = {
  nb: 'send gate: balance class',
  cr: 'send gate: compliance class',
  rt: 'send gate: risk tier class',
  gro: 'send gate: reduce-only grid level is a closing order',
  af: 'send gate: auth class (dead key, gone API wallet, builder fee)',
  rbe: 'send gate: base orders',
  tpc: 'send gate: closing order, 6 h probe then stop at 30 days',
  slc: 'send gate: closing order, 6 h probe then stop at 30 days',
  hmv: 'send gate: closing order, 6 h probe then stop at 30 days',
  ucr: 'send gate: closing order, 6 h probe then stop at 30 days',
  tpg: 'gives up by firstAt after 1 h: books the deal closed',
  pge: 'not a send: keeps DCA orders back while the position is gone; ends when it is back or the deal closes (spec 505)',
  mtg: 'ledger of a count-based give-up (5 re-sends); then send gate: 6 h probe, stop at 30 days (spec 510)',
  dpp: 'not a send: throttles position probes',
  dpg: 'not a send: counts position-gone readings',
  gpp: 'not a send: throttles grid position probes (spec 436)',
  gpg: 'not a send: counts grid position-gone readings; second reading >= 5 min apart settles it (spec 436)',
  sbr: 'not a send: counts shortfall readings',
  sbh: 'hold with a 7-day window; re-sends go through the send gate',
  lk: 'not a send: venue lockout window',
  er: 'not an order: throttles error notices',
  gsn: 'not an order: throttles a notice',
  td: 'not the engine: API circuit breaker',
}
