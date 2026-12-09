/**
 * Spec 406 — bots that follow a coin list.
 *
 * `resolveListPairs` is the pure rule that turns a list into a bot's pairs on
 * one exchange; `readPairSourceList` reads the list (a user list or a built-in
 * one) and its version; `applyPairSourceToInput` fills a bot create/change
 * input from its `pairSource`.
 */
import { coinListsDb, comboBotDb, dcaBotDb, pairDb } from '../db/dbInit'
import { ExchangeEnum, StatusEnum } from '../../types'
import type { BotPairSource } from '../../types'
import { coinKey, CoinBlacklist } from '../bot/coinBlacklist'
import { getBuiltInCoinLists } from './coinLists'

export const BUILTIN_PREFIX = 'builtin:'

export type ExchangePairRow = { pair: string; base: string; quote: string }

export type ResolvedListPairs = {
  /** Exchange-format symbols, in list order. */
  pairs: string[]
  /** The same pairs as `BASE_QUOTE`, the form `changeDCABotPairs` takes. */
  baseQuote: string[]
  quote: string | undefined
  /** Coins (coinKey) with no pair at `quote` on this exchange. */
  skipped: string[]
  /** Coins (coinKey) dropped by the pairs-per-bot limit. */
  cut: string[]
}

/** A stable number for a built-in list's content (its "version"). */
export const coinsVersion = (coins: string[]) => {
  let h = 0
  for (const ch of coins.join(',')) {
    h = (Math.imul(31, h) + ch.charCodeAt(0)) | 0
  }
  return Math.abs(h)
}

/**
 * Spec 406 §4. Quote: the list's, else the most common quote of the bot's
 * current pairs, else USDT, else the exchange's most common quote. Blacklisted
 * coins are left out silently (the engine refuses them anyway).
 */
export const resolveListPairs = (input: {
  coins: string[]
  listQuote?: string | null
  currentPairs?: string[]
  exchangePairs: ExchangePairRow[]
  blacklisted?: Set<string>
  limit?: number
}): ResolvedListPairs => {
  const rows = input.exchangePairs
  // Forms send `BTC-USDC`, the exchange lists `BTCUSDC`: match loosely.
  const loose = (p: string) => p.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
  const bySymbol = new Map(rows.map((r) => [loose(r.pair), r]))
  const count = (qs: (string | undefined)[]) => {
    const m = new Map<string, number>()
    for (const q of qs) if (q) m.set(q, (m.get(q) ?? 0) + 1)
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }
  const exchangeQuotes = count(rows.map((r) => r.quote.toUpperCase()))
  const quote =
    input.listQuote?.toUpperCase() ||
    count(
      (input.currentPairs ?? []).map((p) =>
        bySymbol.get(loose(p))?.quote.toUpperCase(),
      ),
    )[0]?.[0] ||
    (exchangeQuotes.some(([q]) => q === 'USDT')
      ? 'USDT'
      : exchangeQuotes[0]?.[0])
  const atQuote = new Map<string, ExchangePairRow>()
  for (const r of rows) {
    if (r.quote.toUpperCase() !== quote) continue
    const k = coinKey(r.base)
    // The plain listing wins over a multiplier contract (PEPE over 1000PEPE).
    if (!atQuote.has(k) || r.base.toUpperCase() === k) atQuote.set(k, r)
  }
  const pairs: string[] = []
  const baseQuote: string[] = []
  const skipped: string[] = []
  const cut: string[] = []
  const seen = new Set<string>()
  const limit = input.limit ?? Infinity
  for (const c of input.coins) {
    const k = coinKey(c)
    if (!k || seen.has(k)) continue
    seen.add(k)
    if (input.blacklisted?.has(k)) continue
    const pair = atQuote.get(k)
    if (!pair) {
      skipped.push(k)
    } else if (pairs.length >= limit) {
      cut.push(k)
    } else {
      pairs.push(pair.pair)
      baseQuote.push(`${pair.base}_${pair.quote}`)
    }
  }
  return { pairs, baseQuote, quote, skipped, cut }
}

export type PairSourceList = {
  name: string
  coins: string[]
  quote: string | null
  version: number
  role: string | null
}

/** The list a bot follows, or null when it is gone / not the user's. */
export const readPairSourceList = async (
  userId: string,
  listId: string,
): Promise<PairSourceList | null> => {
  if (listId.startsWith(BUILTIN_PREFIX)) {
    const key = listId.slice(BUILTIN_PREFIX.length)
    const b = (await getBuiltInCoinLists()).find((l) => l.key === key)
    return b
      ? {
          name: b.name,
          coins: b.coins,
          quote: null,
          version: coinsVersion(b.coins),
          role: null,
        }
      : null
  }
  const res = await coinListsDb
    .readData(
      { _id: listId, userId },
      { name: 1, coins: 1, quote: 1, version: 1, role: 1 },
      { lean: true },
    )
    .catch(() => null)
  const d = res && res.status === StatusEnum.ok ? res.data.result : null
  if (!d) return null
  return {
    name: d.name,
    coins: (d.coins ?? []).map((c) => c.asset),
    quote: d.quote ?? null,
    version: d.version ?? 0,
    role: d.role ?? null,
  }
}

export const readExchangePairs = async (
  exchange: string,
): Promise<ExchangePairRow[]> => {
  const res = await pairDb.readData(
    { exchange: exchange as ExchangeEnum },
    { pair: 1, 'baseAsset.name': 1, 'quoteAsset.name': 1 },
    { lean: true },
    true,
  )
  if (res.status !== StatusEnum.ok) return []
  return [res.data.result]
    .flat()
    .filter((p) => p?.pair && p.baseAsset?.name && p.quoteAsset?.name)
    .map((p) => ({
      pair: p.pair,
      base: p.baseAsset.name,
      quote: p.quoteAsset.name,
    }))
}

/**
 * Pairs-per-bot limit for a user (cloud registers the plan limit; self-hosted
 * has none).
 */
let pairLimitFor: (userId: string) => Promise<number> = async () => Infinity
export const registerPairSourceLimit = (
  fn: (userId: string) => Promise<number>,
) => {
  pairLimitFor = fn
}

/** Resolve a user's list for one exchange (spec 406 §4). */
export const resolveForBot = async (
  userId: string,
  exchange: string,
  list: PairSourceList,
  currentPairs: string[],
) =>
  resolveListPairs({
    coins: list.coins,
    listQuote: list.quote,
    currentPairs,
    exchangePairs: await readExchangePairs(exchange),
    blacklisted: (await CoinBlacklist.getInstance().get(userId)) ?? undefined,
    limit: await pairLimitFor(userId),
  })

type PairSourceInput = {
  pair?: string[]
  exchange?: string
  useMulti?: boolean
  pairSource?: { listId: string } | BotPairSource | null
}

/**
 * Bot create/change (spec 406): a `pairSource` makes the server derive the
 * pairs from the list. Returns a reason when the input must be refused.
 */
export const applyPairSourceToInput = async (
  userId: string,
  input: PairSourceInput & { id?: string },
  botType: 'dca' | 'combo',
): Promise<string | null> => {
  const src = input.pairSource
  if (!src?.listId) return null
  const listId = `${src.listId}`
  let exchange = input.exchange
  let current = input.pair ?? []
  if (input.id) {
    const db = (botType === 'combo' ? comboBotDb : dcaBotDb) as typeof dcaBotDb
    const bot = await db.readData(
      { _id: input.id, userId },
      { exchange: 1, 'settings.pair': 1, 'settings.useMulti': 1 },
      { lean: true },
    )
    const b = bot.status === StatusEnum.ok ? bot.data.result : null
    if (!b) return 'Bot not found'
    // Same rule as any pair edit: a single-pair bot keeps its one pair.
    if (!b.settings?.useMulti && b.settings?.pair?.length) {
      return 'Only a multi-pair bot can follow a coin list'
    }
    exchange = b.exchange
    current = input.pair ?? b.settings?.pair ?? []
  }
  if (!exchange) return 'The bot has no exchange'
  const list = await readPairSourceList(userId, listId)
  if (!list) return 'That coin list no longer exists'
  if (list.role === 'blacklist') {
    return 'A bot cannot follow your blacklist'
  }
  const r = await resolveForBot(userId, exchange, list, current)
  if (!r.pairs.length) {
    return `No coin of "${list.name}" trades on this exchange${
      r.quote ? ` at ${r.quote}` : ''
    }`
  }
  input.pair = r.pairs
  input.useMulti = true
  input.pairSource = {
    listId,
    syncedVersion: list.version,
    // Coins the user sees as skipped when saving are not reported later.
    skipped: [...new Set([...r.skipped, ...r.cut])],
  }
  return null
}

/**
 * Spec 406: a bot that follows a list takes its pairs from the list only; a
 * direct pair edit is refused (it would be overwritten at the next sync).
 */
export const FOLLOWING_LIST_REASON =
  'This bot follows a coin list: edit the list, or unlink the bot first'

export const followsList = (bot: unknown) =>
  !!(bot as { pairSource?: { listId?: string } | null } | null)?.pairSource
    ?.listId
