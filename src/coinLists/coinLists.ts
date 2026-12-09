/**
 * Spec 404 — coin lists and the blacklist.
 *
 * A coin list holds coins (base assets), never pairs: the exchange and quote
 * come from wherever the list is used. One list per user may be the blacklist,
 * which the bot engine reads through `bot/coinBlacklist.ts`.
 */
import { coinListsDb, comboBotDb, dcaBotDb, pairDb } from '../db/dbInit'
import { StatusEnum } from '../../types'
import type {
  CoinListCoin,
  CoinListPending,
  CoinListRole,
  CoinListSchema,
  CoinListSource,
} from '../../types'
import { CoinBlacklist } from '../bot/coinBlacklist'

export const COIN_LIST_NAME_MAX = 60
export const COIN_LISTS_PER_USER_MAX = 50
export const COINS_PER_LIST_MAX = 2000

type Fail = { status: StatusEnum.notok; reason: string; data: null }
const fail = (reason: string): Fail => ({
  status: StatusEnum.notok,
  reason,
  data: null,
})

/**
 * Coins as the user typed or pasted them: split on commas, whitespace and
 * new lines, trimmed, upper-cased, duplicates and empties dropped, order kept.
 */
export const normalizeCoins = (input: (string | null | undefined)[]) => {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of input) {
    for (const part of `${raw ?? ''}`.split(/[\s,;]+/)) {
      const a = part.trim().toUpperCase()
      if (!a || a.length > 30 || seen.has(a)) {
        continue
      }
      seen.add(a)
      out.push(a)
    }
  }
  return out
}

/**
 * The new coin set of a list: a coin already present keeps its `addedAt`
 * (re-adding does not move it), a new one is stamped `now`.
 */
export const mergeCoins = (
  previous: CoinListCoin[] | undefined,
  next: string[],
  now: Date,
): CoinListCoin[] => {
  const was = new Map<string, Date>()
  for (const c of previous ?? []) {
    if (c?.asset) {
      was.set(c.asset, c.addedAt)
    }
  }
  return next.map((asset) => ({ asset, addedAt: was.get(asset) ?? now }))
}

export type BuiltInCoinList = {
  key: string
  name: string
  description: string
  coins: string[]
}

type PairRow = {
  exchange?: string
  baseAsset?: { name?: string }
  assetCategory?: string
}

/** Built-in lists from pair rows (pure; the cache below feeds it). */
export const buildBuiltInLists = (pairs: PairRow[]): BuiltInCoinList[] => {
  // Ticker -> number of exchanges listing it, so the widely listed names
  // (AAPLX, NVDA…) come first rather than whatever sorts first.
  const stocks = new Map<string, Set<string>>()
  for (const p of pairs) {
    const base = p.baseAsset?.name?.toUpperCase()
    if (base && (p.assetCategory === 'stock' || p.assetCategory === 'etf')) {
      const venues = stocks.get(base) ?? new Set<string>()
      venues.add(`${p.exchange ?? ''}`.replace(/^paper/i, '').toLowerCase())
      stocks.set(base, venues)
    }
  }
  return [
    {
      key: 'tokenized-stocks',
      name: 'Tokenized stocks',
      description: 'Stocks and ETFs traded as tokens on supported exchanges',
      coins: [...stocks.entries()]
        .sort((x, y) => y[1].size - x[1].size || (x[0] < y[0] ? -1 : 1))
        .map(([c]) => c),
    },
  ]
}

const BUILT_IN_TTL_MS = 60 * 60 * 1000
let builtInCache: { at: number; lists: BuiltInCoinList[] } | null = null

/**
 * Extra built-in lists a deployment can add (the cloud adds lists built from
 * its market data). Each source is read with the same 1 h cache; a source that
 * throws is left out of that read.
 */
const builtInSources: (() => Promise<BuiltInCoinList[]>)[] = []

export const registerBuiltInCoinListSource = (
  source: () => Promise<BuiltInCoinList[]>,
) => {
  builtInSources.push(source)
  builtInCache = null
}

const readExtraBuiltIns = async (): Promise<BuiltInCoinList[]> => {
  const out: BuiltInCoinList[] = []
  for (const source of builtInSources) {
    try {
      out.push(...(await source()))
    } catch {
      // leave this source out; the others still serve
    }
  }
  return out
}

export const getBuiltInCoinLists = async (): Promise<BuiltInCoinList[]> => {
  if (builtInCache && Date.now() - builtInCache.at < BUILT_IN_TTL_MS) {
    return builtInCache.lists
  }
  const res = await pairDb.readData<PairRow>(
    { assetCategory: { $in: ['stock', 'etf'] } },
    { 'baseAsset.name': 1, assetCategory: 1, exchange: 1 },
    { lean: true },
    true,
  )
  if (res.status !== StatusEnum.ok) {
    return builtInCache?.lists ?? []
  }
  const lists = [
    ...(await readExtraBuiltIns()),
    ...buildBuiltInLists(res.data.result),
  ].filter((l) => l.coins.length > 0)
  builtInCache = { at: Date.now(), lists }
  return lists
}

export type CoinListView = {
  id: string
  name: string
  role: CoinListRole | null
  source: CoinListSource | null
  quote: string | null
  coins: { asset: string; addedAt: string }[]
  updated: string | null
  /** Spec 406. */
  version: number
  pending: { coins: string[]; quote: string | null; at: string } | null
  followers: CoinListFollower[]
}

export type CoinListFollower = {
  id: string
  name: string
  type: 'dca' | 'combo'
}

type CoinListDoc = {
  _id: unknown
  name: string
  role?: CoinListRole | null
  source?: CoinListSource | null
  quote?: string | null
  coins?: CoinListCoin[]
  updated?: Date
  version?: number
  pending?: CoinListPending | null
}

const toView = (
  d: CoinListDoc,
  followers: CoinListFollower[] = [],
): CoinListView => ({
  id: `${d._id}`,
  name: d.name,
  role: d.role ?? null,
  source: d.source ?? null,
  quote: d.quote ?? null,
  coins: (d.coins ?? []).map((c) => ({
    asset: c.asset,
    addedAt: new Date(c.addedAt).toISOString(),
  })),
  updated: d.updated ? new Date(d.updated).toISOString() : null,
  version: d.version ?? 0,
  pending: d.pending
    ? {
        coins: d.pending.coins ?? [],
        quote: d.pending.quote ?? null,
        at: new Date(d.pending.at).toISOString(),
      }
    : null,
  followers,
})

/**
 * Spec 406: the user's bots that follow a list, by list id (`listId` given:
 * that list only). Deleted bots and hedge legs are not followers.
 */
export const readFollowers = async (userId: string, listId?: string) => {
  const by = new Map<string, CoinListFollower[]>()
  for (const [type, db] of [
    ['dca', dcaBotDb],
    ['combo', comboBotDb],
  ] as const) {
    const res = await (db as typeof dcaBotDb).readData(
      {
        userId,
        isDeleted: { $ne: true },
        ...(listId
          ? { 'pairSource.listId': listId }
          : { 'pairSource.listId': { $exists: true } }),
      },
      { 'settings.name': 1, pairSource: 1 },
      { lean: true },
      true,
    )
    if (res.status !== StatusEnum.ok) continue
    for (const b of [res.data.result].flat()) {
      const id = (b as { pairSource?: { listId?: string } }).pairSource?.listId
      if (!id) continue
      const list = by.get(id) ?? []
      list.push({ id: `${b._id}`, name: b.settings?.name ?? '', type })
      by.set(id, list)
    }
  }
  return by
}

type CommitListener = (userId: string, listId: string) => void
const commitListeners: CommitListener[] = []
/** Spec 406: called after a list commit that changed coins or quote. */
export const onCoinListCommitted = (fn: CommitListener) => {
  commitListeners.push(fn)
}
const notifyCommitted = (userId: string, listId: string) => {
  for (const fn of commitListeners) {
    try {
      fn(userId, listId)
    } catch {
      // A listener's failure must not fail the user's save.
    }
  }
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const checkName = async (userId: string, name: string, exceptId?: string) => {
  const n = `${name ?? ''}`.trim()
  if (!n) {
    return { error: 'The list needs a name' }
  }
  if (n.length > COIN_LIST_NAME_MAX) {
    return { error: `The name is longer than ${COIN_LIST_NAME_MAX} characters` }
  }
  const same = await coinListsDb.readData(
    {
      userId,
      name: { $regex: `^${escapeRegex(n)}$`, $options: 'i' },
      ...(exceptId ? { _id: { $ne: exceptId } } : {}),
    },
    { _id: 1 },
  )
  if (same.status === StatusEnum.ok && same.data.result) {
    return { error: `You already have a list named "${n}"` }
  }
  return { name: n }
}

const checkCoins = (coins: string[]) =>
  coins.length > COINS_PER_LIST_MAX
    ? `A list holds at most ${COINS_PER_LIST_MAX} coins (this one has ${coins.length})`
    : null

/** Clears `role: blacklist` from every other list of the user. */
const clearOtherBlacklists = (userId: string, keepId: string) =>
  coinListsDb.updateManyData(
    { userId, role: 'blacklist', _id: { $ne: keepId } },
    { $set: { role: null } },
  )

export const listCoinLists = async (userId: string) => {
  const res = await coinListsDb.readData(
    { userId },
    {},
    { sort: { name: 1 }, lean: true },
    true,
  )
  if (res.status !== StatusEnum.ok) {
    return res
  }
  const followers = await readFollowers(userId)
  const lists = res.data.result.map((d) =>
    toView(
      d as unknown as CoinListDoc,
      followers.get(`${(d as { _id: unknown })._id}`) ?? [],
    ),
  )
  lists.sort(
    (a, b) =>
      (a.role === 'blacklist' ? 0 : 1) - (b.role === 'blacklist' ? 0 : 1) ||
      a.name.localeCompare(b.name),
  )
  return { status: StatusEnum.ok, reason: null, data: lists }
}

const BAD_QUOTE = 'The quote must be an asset ticker, like USDT'

/** '' / null → null (the bot decides); a ticker → upper case; else false. */
export const normalizeQuote = (q?: string | null): string | null | false => {
  const v = `${q ?? ''}`.trim().toUpperCase()
  if (!v) {
    return null
  }
  return /^[A-Z0-9]{2,12}$/.test(v) ? v : false
}

export const createCoinList = async (
  userId: string,
  input: {
    name: string
    coins?: string[] | null
    role?: CoinListRole | null
    source?: CoinListSource | null
    quote?: string | null
  },
) => {
  const count = await coinListsDb.countData({ userId })
  if (
    count.status === StatusEnum.ok &&
    count.data.result >= COIN_LISTS_PER_USER_MAX
  ) {
    return fail(`You can keep at most ${COIN_LISTS_PER_USER_MAX} lists`)
  }
  const name = await checkName(userId, input.name)
  if ('error' in name) {
    return fail(name.error as string)
  }
  const coins = normalizeCoins(input.coins ?? [])
  const tooMany = checkCoins(coins)
  if (tooMany) {
    return fail(tooMany)
  }
  const quote = normalizeQuote(input.quote)
  if (quote === false) {
    return fail(BAD_QUOTE)
  }
  const role = input.role === 'blacklist' ? 'blacklist' : null
  const created = await coinListsDb.createData({
    userId,
    name: name.name,
    role,
    source: input.source ?? 'manual',
    quote,
    coins: mergeCoins([], coins, new Date()),
  } as Omit<CoinListSchema, '_id'>)
  if (created.status !== StatusEnum.ok) {
    return fail(created.reason)
  }
  if (role === 'blacklist') {
    await clearOtherBlacklists(userId, `${created.data._id}`)
    CoinBlacklist.getInstance().forget(userId)
  }
  return {
    status: StatusEnum.ok,
    reason: null,
    data: toView(created.data as unknown as CoinListDoc),
  }
}

export const updateCoinList = async (
  userId: string,
  input: {
    id: string
    name?: string | null
    coins?: string[] | null
    role?: CoinListRole | null
    quote?: string | null
  },
) => {
  const found = await coinListsDb.readData({ _id: input.id, userId })
  if (found.status !== StatusEnum.ok || !found.data.result) {
    return fail('List not found')
  }
  const prev = found.data.result as unknown as CoinListDoc
  const $set: Partial<CoinListSchema> = {}
  if (input.name !== undefined && input.name !== null) {
    const name = await checkName(userId, input.name, input.id)
    if ('error' in name) {
      return fail(name.error as string)
    }
    $set.name = name.name
  }
  if (input.coins) {
    const coins = normalizeCoins(input.coins)
    const tooMany = checkCoins(coins)
    if (tooMany) {
      return fail(tooMany)
    }
    $set.coins = mergeCoins(prev.coins, coins, new Date())
  }
  if (input.quote !== undefined) {
    const quote = normalizeQuote(input.quote)
    if (quote === false) {
      return fail(BAD_QUOTE)
    }
    $set.quote = quote
  }
  if (input.role !== undefined) {
    $set.role = input.role === 'blacklist' ? 'blacklist' : null
  }
  // Spec 406: a list that bots follow takes coin/quote edits as a pending
  // change, applied to the bots only by commitCoinLists ("Save changes").
  const followers = (await readFollowers(userId, input.id)).get(input.id) ?? []
  if (followers.length && $set.role === 'blacklist') {
    return fail(
      `${followers.length} bot${followers.length === 1 ? '' : 's'} follow this list, so it cannot be your blacklist`,
    )
  }
  const $inc: Record<string, number> = {}
  const touchesContent = $set.coins !== undefined || $set.quote !== undefined
  if (touchesContent && followers.length) {
    const committedCoins = (prev.coins ?? []).map((c) => c.asset)
    const base = prev.pending ?? {
      coins: committedCoins,
      quote: prev.quote ?? null,
    }
    const next = {
      coins: $set.coins ? $set.coins.map((c) => c.asset) : base.coins,
      quote: $set.quote !== undefined ? ($set.quote ?? null) : base.quote,
    }
    delete $set.coins
    delete $set.quote
    const same =
      next.quote === (prev.quote ?? null) &&
      next.coins.length === committedCoins.length &&
      next.coins.every((c, i) => c === committedCoins[i])
    $set.pending = same ? null : { ...next, at: new Date() }
  } else if (touchesContent) {
    const committedCoins = (prev.coins ?? []).map((c) => c.asset)
    const coinsChanged =
      $set.coins !== undefined &&
      ($set.coins.length !== committedCoins.length ||
        $set.coins.some((c, i) => c.asset !== committedCoins[i]))
    const quoteChanged =
      $set.quote !== undefined && ($set.quote ?? null) !== (prev.quote ?? null)
    if (coinsChanged || quoteChanged) $inc.version = 1
    // A pending edit left from when bots followed the list is superseded.
    if (prev.pending) $set.pending = null
  }
  const res = await coinListsDb.updateData(
    { _id: input.id, userId },
    Object.keys($inc).length ? { $set, $inc } : { $set },
    true,
    true,
  )
  if (res.status !== StatusEnum.ok) {
    return fail(res.reason)
  }
  if ($set.role === 'blacklist') {
    await clearOtherBlacklists(userId, input.id)
  }
  if (prev.role === 'blacklist' || $set.role === 'blacklist') {
    CoinBlacklist.getInstance().forget(userId)
  }
  return {
    status: StatusEnum.ok,
    reason: null,
    data: toView(res.data as unknown as CoinListDoc, followers),
  }
}

/**
 * Spec 406 "Save changes": apply each list's pending edit (coins, quote),
 * bump its version and tell the following bots. Lists without a pending edit
 * are left alone.
 */
export const commitCoinLists = async (userId: string, ids: string[]) => {
  const committed: string[] = []
  for (const id of [...new Set(ids)]) {
    const found = await coinListsDb.readData(
      { _id: id, userId },
      {},
      { lean: true },
    )
    const prev =
      found.status === StatusEnum.ok
        ? (found.data.result as unknown as CoinListDoc | null)
        : null
    if (!prev?.pending) continue
    const res = await coinListsDb.updateData(
      { _id: id, userId },
      {
        $set: {
          coins: mergeCoins(prev.coins, prev.pending.coins ?? [], new Date()),
          quote: prev.pending.quote ?? null,
          pending: null,
        },
        $inc: { version: 1 },
      },
    )
    if (res.status !== StatusEnum.ok) {
      return fail(res.reason)
    }
    committed.push(id)
    notifyCommitted(userId, id)
  }
  return { status: StatusEnum.ok, reason: null, data: committed }
}

/** Spec 406 "Discard": drop the pending edits of these lists. */
export const discardCoinListChanges = async (userId: string, ids: string[]) => {
  const res = await coinListsDb.updateManyData(
    { _id: { $in: [...new Set(ids)] }, userId },
    { $set: { pending: null } },
  )
  if (res.status !== StatusEnum.ok) {
    return fail(res.reason)
  }
  return { status: StatusEnum.ok, reason: null, data: true }
}

export const deleteCoinList = async (userId: string, id: string) => {
  // Spec 406: its bots stop following and keep the pairs they have.
  for (const db of [dcaBotDb, comboBotDb] as (typeof dcaBotDb)[]) {
    await db.updateManyData(
      { userId, 'pairSource.listId': id },
      { $unset: { pairSource: 1 } },
    )
  }
  const res = await coinListsDb.deleteData({ _id: id, userId })
  if (res.status !== StatusEnum.ok) {
    return fail(res.reason)
  }
  CoinBlacklist.getInstance().forget(userId)
  return { status: StatusEnum.ok, reason: null }
}
