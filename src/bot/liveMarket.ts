/**
 * Live market inputs for pricing open deals at request time: one price table
 * per real exchange (the Redis `getAllPrices` cache the bots read), the latest
 * USDT→USD rate and the connections' stored maker fees — the dashboard's uPnL
 * inputs (`computeDealUnrealizedNet`, spec 019 §5).
 *
 * Used by the bot list's live unrealized P&L sort (spec 330) and, through the
 * parent's re-exports, by the Telegram commands and the reverse preview.
 */
import { feeDb, rateDb } from '../db/dbInit'
import {
  ExchangeEnum,
  StatusEnum,
  type AllPricesResponse,
  type BaseReturn,
} from '../../types'
import logger from '../utils/logger'
import utils, { isCoinm, isFutures } from '../utils'
import ExchangeChooser from '../exchange/exchangeChooser'
import { removePaperFormExchangeName } from '../exchange/helpers'
import type { UnrealizedDealInput } from './dealUnrealizedPnl'

const logPrefix = '[liveMarket]'

/** A price table older than this is not "live" (the cache period is 1 min). */
export const LIVE_PRICE_MAX_AGE_MS = 5 * 60_000

/** Per price read (one per exchange) and for the fee / rate reads. */
export const PRICE_READ_TIMEOUT_MS = 2_500

export type PricedDeal = Partial<UnrealizedDealInput> & {
  exchange?: string
  exchangeUUID?: string
  paperContext?: boolean
  symbol?: { symbol?: string; baseAsset?: string; quoteAsset?: string }
  profit?: UnrealizedDealInput['profit'] & { totalUsd?: number }
  stats?: {
    unrealizedProfitNet?: number
    unrealizedPercentNet?: number
    updatedAt?: Date | string | number
  }
}

/** What a deal needs from the market, resolved for the deals being priced. */
export interface MarketInputs {
  /** last price of `symbol` on the deal's exchange (paper → its real venue) */
  price(exchange: string, symbol: string): number | undefined
  /** USD rate of the quote asset, as the bot's `getUsdRate` computes it */
  usdRate(exchange: string, quoteAsset: string): number | undefined
  /** stored maker fee of the connection on the pair, as the dashboard reads it */
  fee(exchangeUUID: string, symbol: string): number | undefined
}

export type PriceTable = { rows: AllPricesResponse[]; time: number }

const finite = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v)

/**
 * The deal as the dashboard reads it (`resolveDealMarket`, `isLong`):
 * `settings.futures` / `coinm` when set, else the exchange's market type;
 * the strategy case-folded.
 */
export function dashboardPnlInput(deal: PricedDeal): UnrealizedDealInput {
  const set = (v: unknown) => v !== null && v !== undefined
  const ex = (deal.exchange ?? '') as ExchangeEnum
  const st = (deal.settings ?? {}) as UnrealizedDealInput['settings']
  return {
    ...(deal as UnrealizedDealInput),
    strategy: `${deal.strategy ?? ''}`.toUpperCase(),
    settings: {
      ...st,
      futures: set(st.futures) ? !!st.futures : !!ex && isFutures(ex),
      coinm: set(st.coinm) ? !!st.coinm : !!ex && isCoinm(ex),
    },
  }
}

/** Strip the separators venues disagree about and case-fold. */
const normalise = (s: string) => s.replace(/[-/_]/g, '').toUpperCase()

/**
 * Builds {@link MarketInputs} from one price table per real exchange (the
 * Redis `getAllPrices` table the bots read their USD rate from), the latest
 * USDT→USD rate, and the connections' fees. Same rate path as the engine's
 * `_getUsdRate`: the venue's table under exchange `all` plus `USDTZUSD`.
 */
export function buildMarket(p: {
  /** keyed by REAL exchange (paper removed) */
  tables: Map<string, PriceTable>
  realExchange: (exchange: string) => string
  usdtUsd: number
  /** `${exchangeUUID}@${pair}` → maker */
  fees: Map<string, number>
}): MarketInputs {
  const byExact = new Map<string, Map<string, number>>()
  const byNorm = new Map<string, Map<string, number>>()
  const index = (ex: string) => {
    let exact = byExact.get(ex)
    if (exact) return { exact, norm: byNorm.get(ex)! }
    exact = new Map()
    const norm = new Map<string, number>()
    const seen = new Map<string, string>()
    const ambiguous = new Set<string>()
    for (const r of p.tables.get(ex)?.rows ?? []) {
      const n = Number(r?.price)
      if (!r?.pair || !finite(n) || n <= 0) continue
      exact.set(r.pair, n)
      // Two markets that normalise alike: pricing the wrong one is worse
      // than not pricing at all, so the alias is dropped.
      const k = normalise(r.pair)
      if (ambiguous.has(k)) continue
      const prev = seen.get(k)
      if (prev !== undefined && prev !== r.pair) {
        ambiguous.add(k)
        norm.delete(k)
        continue
      }
      seen.set(k, r.pair)
      norm.set(k, n)
    }
    byExact.set(ex, exact)
    byNorm.set(ex, norm)
    return { exact, norm }
  }
  const rates = new Map<string, number | undefined>()
  return {
    price(exchange, symbol) {
      const { exact, norm } = index(p.realExchange(exchange))
      return exact.get(symbol) ?? norm.get(normalise(symbol))
    },
    usdRate(exchange, quoteAsset) {
      if (!quoteAsset) return undefined
      const ex = p.realExchange(exchange)
      const key = `${ex}|${exchange}|${quoteAsset}`
      if (rates.has(key)) return rates.get(key)
      const table = p.tables.get(ex)
      let rate: number | undefined
      if (table?.rows.length) {
        const r = utils.findUSDRate(
          quoteAsset,
          [
            ...table.rows.map((x) => ({ ...x, exchange: 'all' })),
            { pair: 'USDTZUSD', price: p.usdtUsd, exchange: 'all' },
          ],
          exchange,
        )
        rate = finite(r) && r > 0 ? r : undefined
      }
      rates.set(key, rate)
      return rate
    },
    fee(exchangeUUID, symbol) {
      return p.fees.get(`${exchangeUUID}@${symbol}`)
    },
  }
}

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T | undefined> =>
  new Promise((resolve) => {
    const t = setTimeout(() => resolve(undefined), ms)
    p.then(
      (v) => {
        clearTimeout(t)
        resolve(v)
      },
      (e) => {
        clearTimeout(t)
        logger.warn(logPrefix, 'market read failed', `${e}`)
        resolve(undefined)
      },
    )
  })

const tableOf = (
  r: BaseReturn<AllPricesResponse[]> | undefined,
): PriceTable | undefined =>
  r && r.status === StatusEnum.ok && r.data?.length
    ? {
        rows: r.data,
        time: Number(
          (r as { timeProfile?: { exchangeRequestEndTime?: number } })
            .timeProfile?.exchangeRequestEndTime ?? 0,
        ),
      }
    : undefined

/**
 * The venue's price table, as the bots read it: the Redis `getAllPrices`
 * cache (`allPriceLast`, refreshed at most every minute). A table older than
 * {@link LIVE_PRICE_MAX_AGE_MS} gets one refresh attempt; still old → none.
 */
export async function readPriceTable(
  exchange: string,
  now: number,
  ec: Pick<typeof ExchangeChooser, 'chooseExchangeFactory'> = ExchangeChooser,
): Promise<PriceTable | undefined> {
  const factory = ec.chooseExchangeFactory(exchange as ExchangeEnum)
  if (!factory) return undefined
  const ex = factory('', '')
  let t = tableOf(
    await withTimeout(ex.getAllPricesStaleOk(), PRICE_READ_TIMEOUT_MS),
  )
  if (!t || now - t.time > LIVE_PRICE_MAX_AGE_MS) {
    const fresh = tableOf(
      await withTimeout(ex.getAllPrices(true), PRICE_READ_TIMEOUT_MS),
    )
    if (fresh) t = fresh
  }
  return t && now - t.time <= LIVE_PRICE_MAX_AGE_MS ? t : undefined
}

export type MarketLoader = (
  userId: string,
  deals: PricedDeal[],
  now: number,
) => Promise<MarketInputs | null>

export const realExchange = (e: string) =>
  removePaperFormExchangeName(e as ExchangeEnum) as string

/**
 * Market inputs for exactly these deals: one price table per exchange, the
 * USDT→USD rate and the connections' stored maker fees — the dashboard's
 * inputs (spec 033 §15.7: the Ignore Fees switch is not applied to uPnL).
 */
export const loadMarket: MarketLoader = async (userId, deals, now) => {
  if (!deals.length) return null
  const exchanges = [
    ...new Set(deals.map((d) => (d.exchange ? realExchange(d.exchange) : ''))),
  ].filter(Boolean)
  const uuids = [
    ...new Set(deals.map((d) => d.exchangeUUID ?? '').filter(Boolean)),
  ]
  const pairs = [
    ...new Set(deals.map((d) => d.symbol?.symbol ?? '').filter(Boolean)),
  ]
  const [tables, rate, fees] = await Promise.all([
    Promise.all(
      exchanges.map(async (e) => [e, await readPriceTable(e, now)] as const),
    ),
    withTimeout(
      rateDb.readData<{ usdRate?: number }>(
        {},
        { usdRate: 1 },
        { limit: 1, sort: { created: -1 } },
      ),
      PRICE_READ_TIMEOUT_MS,
    ),
    withTimeout(
      feeDb.readData<{ exchangeUUID: string; pair: string; maker: number }>(
        { userId, exchangeUUID: { $in: uuids }, pair: { $in: pairs } },
        { exchangeUUID: 1, pair: 1, maker: 1 },
        {},
        true,
      ),
      PRICE_READ_TIMEOUT_MS,
    ),
  ])
  const tableMap = new Map<string, PriceTable>()
  for (const [e, t] of tables) if (t) tableMap.set(e, t)
  const feeMap = new Map<string, number>()
  if (fees?.status === StatusEnum.ok) {
    for (const f of fees.data?.result ?? []) {
      if (typeof f.maker === 'number' && Number.isFinite(f.maker)) {
        feeMap.set(`${f.exchangeUUID}@${f.pair}`, f.maker)
      }
    }
  }
  const usdtUsd =
    rate?.status === StatusEnum.ok && rate.data?.result?.usdRate
      ? rate.data.result.usdRate
      : 1
  return buildMarket({
    tables: tableMap,
    realExchange,
    usdtUsd,
    fees: feeMap,
  })
}
