import axios from 'axios'
import {
  ExchangeEnum,
  StatusEnum,
  type BaseReturn,
  type PositionInfo,
} from '../../types'
import { normalizeDeliveryTime } from './deliveryCutoff'

/** How long one answer is reused. Settlements are rare; the list is big. */
const TTL_MS = 600_000
/** A failed answer is asked again sooner. */
const FAILED_TTL_MS = 60_000
const TIMEOUT_MS = 10_000

/** A contract as our `pairs` rows and deals name it. */
export type ContractRef = {
  symbol: string
  baseAsset: string
  quoteAsset: string
}

/**
 * `settled`: the venue itself says the contract is settled or closed.
 * `live`: the venue answered and says anything else.
 * `unknown`: no answer, no such contract in it, or a venue without a status.
 */
export type ContractState =
  | { state: 'settled'; settledAt?: number }
  | { state: 'live' }
  | { state: 'unknown' }

type Source = {
  /** One request answers for every contract of the venue, unless it names one. */
  url: (c: ContractRef) => string
  body?: (c: ContractRef) => Record<string, unknown>
  read: (answer: any, c: ContractRef, now: number) => ContractState
}

type Answer = {
  at: number
  body: Promise<unknown>
  /** It has arrived. */
  here?: boolean
  failed?: boolean
}

const UNKNOWN: ContractState = { state: 'unknown' }

const settled = (at: unknown): ContractState => {
  const settledAt = normalizeDeliveryTime(at)
  return { state: 'settled', ...(settledAt ? { settledAt } : {}) }
}

/**
 * Binance's futures API and the ones that copy it. A delisted contract stays
 * listed as SETTLING, before and after its delivery time: only a time already
 * past makes it settled.
 */
const futuresInfo = (url: string, status = 'status'): Source => ({
  url: () => url,
  read: (b, c, now) => {
    const row = b.symbols.find((r: any) => r.symbol === c.symbol)
    if (!row) {
      return UNKNOWN
    }
    const at = normalizeDeliveryTime(row.deliveryDate)
    return ['SETTLING', 'DELIVERED', 'CLOSE'].includes(`${row[status]}`) &&
      at !== undefined &&
      at <= now
      ? settled(at)
      : { state: 'live' }
  },
})

const bybitContract = (category: string): Source => ({
  url: (c) =>
    `https://api.bybit.com/v5/market/instruments-info?category=${category}&symbol=${encodeURIComponent(c.symbol)}`,
  read: (b, c) => {
    const row = b.result.list.find((r: any) => r.symbol === c.symbol)
    if (!row) {
      return UNKNOWN
    }
    return row.status === 'Closed'
      ? settled(row.deliveryTime)
      : { state: 'live' }
  },
})

const kucoinCode = (c: ContractRef) =>
  `${c.baseAsset === 'BTC' ? 'XBT' : c.baseAsset}${c.quoteAsset}M`

const kucoinContract: Source = {
  url: (c) =>
    `https://api-futures.kucoin.com/api/v1/contracts/${encodeURIComponent(kucoinCode(c))}`,
  read: (b, c) => {
    if (b.data?.symbol !== kucoinCode(c)) {
      return UNKNOWN
    }
    return b.data.status === 'Closed'
      ? settled(b.data.expireDate)
      : { state: 'live' }
  },
}

/**
 * Bitget answers 40309 "The symbol has been removed" for a contract it had and
 * closed, and 40034 for a name it never had.
 */
const bitgetContract: Source = {
  url: (c) =>
    `https://api.bitget.com/api/v2/mix/market/contracts?productType=${c.quoteAsset}-FUTURES&symbol=${encodeURIComponent(c.symbol)}`,
  read: (b, c) => {
    if (`${b.code}` === '40309') {
      return { state: 'settled' }
    }
    return Array.isArray(b.data) &&
      b.data.some((r: any) => r.symbol === c.symbol)
      ? { state: 'live' }
      : UNKNOWN
  },
}

/**
 * The v2 endpoint calls every coin-margined contract removed, traded ones
 * included. v3 answers 40309 only for a removed one, a row for a traded one
 * and another error for a name it never had.
 */
const bitgetCoinContract: Source = {
  url: (c) =>
    `https://api.bitget.com/api/v3/market/instruments?category=COIN-FUTURES&symbol=${encodeURIComponent(`${c.symbol}_CM`)}`,
  read: (b, c) => {
    if (`${b.code}` === '40309') {
      return { state: 'settled' }
    }
    return Array.isArray(b.data) &&
      b.data.some((r: any) => r.symbol === `${c.symbol}_CM`)
      ? { state: 'live' }
      : UNKNOWN
  },
}

/**
 * Kraken's list of expired contracts, without a time. Traded ones are not in
 * it, so it never says `live`.
 */
const krakenPerps: Source = {
  url: () =>
    'https://futures.kraken.com/derivatives/api/v3/instruments?expired=true&contractType=flexible_futures',
  read: (b, c) => {
    const base = c.baseAsset === 'BTC' ? 'XBT' : c.baseAsset
    const name = `PF_${base}${c.quoteAsset}`.toUpperCase()
    return b.instruments.some(
      (r: any) => r.symbol === name && r.isExpired === true,
    )
      ? { state: 'settled' }
      : UNKNOWN
  },
}

/** Its builder markets carry their dex in the name: `xyz:CL`. */
const hyperliquidPerps: Source = {
  url: () => 'https://api.hyperliquid.xyz/info',
  body: (c) => ({
    type: 'meta',
    ...(c.baseAsset.includes(':') ? { dex: c.baseAsset.split(':')[0] } : {}),
  }),
  read: (b, c) => {
    const row = b.universe.find((r: any) => r.name === c.baseAsset)
    if (!row) {
      return UNKNOWN
    }
    return row.isDelisted === true ? { state: 'settled' } : { state: 'live' }
  },
}

/**
 * Venues whose own answer tells a settled contract from one that is merely
 * missing. OKX gives one error for both, so it has no entry.
 */
const SOURCES: Partial<Record<ExchangeEnum, Source>> = {
  [ExchangeEnum.binanceUsdm]: futuresInfo(
    'https://fapi.binance.com/fapi/v1/exchangeInfo',
  ),
  [ExchangeEnum.binanceCoinm]: futuresInfo(
    'https://dapi.binance.com/dapi/v1/exchangeInfo',
    'contractStatus',
  ),
  [ExchangeEnum.asterUsdm]: futuresInfo(
    'https://fapi.asterdex.com/fapi/v1/exchangeInfo',
  ),
  [ExchangeEnum.bybitUsdm]: bybitContract('linear'),
  [ExchangeEnum.bybitCoinm]: bybitContract('inverse'),
  [ExchangeEnum.kucoinLinear]: kucoinContract,
  [ExchangeEnum.kucoinInverse]: kucoinContract,
  [ExchangeEnum.bitgetUsdm]: bitgetContract,
  [ExchangeEnum.bitgetCoinm]: bitgetCoinContract,
  [ExchangeEnum.krakenUsdm]: krakenPerps,
  [ExchangeEnum.hyperliquidLinear]: hyperliquidPerps,
}

/**
 * `true` only when a successful read shows no position on `symbol`, on either
 * side. `undefined`: the venue did not answer, or the read cannot tell. A Kraken
 * read counts only when it says it includes contracts no longer listed. Bitget
 * coin-margined is read whole, as asking for a removed contract is refused.
 */
export const holdsNoPosition = async (
  read:
    | ((
        symbol?: string,
      ) => Promise<BaseReturn<PositionInfo[]> & { removedContracts?: boolean }>)
    | undefined,
  symbol: string,
  exchange?: ExchangeEnum,
): Promise<boolean | undefined> => {
  const answer = await Promise.resolve()
    .then(() =>
      read?.(exchange === ExchangeEnum.bitgetCoinm ? undefined : symbol),
    )
    .catch(() => undefined)
  if (exchange === ExchangeEnum.krakenUsdm && !answer?.removedContracts) {
    return undefined
  }
  return answer?.status === StatusEnum.ok && Array.isArray(answer.data)
    ? !answer.data.some(
        (p) => p.symbol === symbol && Number(p.positionAmt) !== 0,
      )
    : undefined
}

/**
 * Whether a venue itself says a futures contract is settled. Unlike
 * `StoppedPairs`, a halt is not enough: a halted contract still has open
 * positions. A contract missing from a list, a failed read or an answer that
 * does not name it proves nothing. Answers are shared by every bot of the
 * process. Spec 501.
 */
export class SettledContracts {
  private static _instance: SettledContracts | null = null
  static getInstance(): SettledContracts {
    if (!SettledContracts._instance) {
      SettledContracts._instance = new SettledContracts()
    }
    return SettledContracts._instance
  }

  private answers = new Map<string, Answer>()

  /**
   * `exchange` is never a paper name. `maxAgeMs`: how old an answer may be. With
   * `wait` false an answer that is not here yet counts as unknown; it is asked
   * for all the same, so the next caller finds it.
   */
  async get(
    exchange: ExchangeEnum,
    c: ContractRef,
    maxAgeMs = TTL_MS,
    wait = true,
  ): Promise<ContractState> {
    const source = SOURCES[exchange]
    if (!source) {
      return UNKNOWN
    }
    const url = source.url(c)
    const body = source.body?.(c)
    const key = body ? `${url} ${JSON.stringify(body)}` : url
    const now = Date.now()
    let answer = this.answers.get(key)
    if (
      !answer ||
      now - answer.at >= (answer.failed ? FAILED_TTL_MS : maxAgeMs)
    ) {
      for (const [k, a] of this.answers) {
        if (now - a.at >= TTL_MS) {
          this.answers.delete(k)
        }
      }
      const asked: Answer = { at: now, body: this.load(url, body) }
      void asked.body.then((b) => {
        asked.here = true
        asked.failed = b === undefined
      })
      answer = asked
      this.answers.set(key, answer)
    }
    if (!wait && !answer.here) {
      return UNKNOWN
    }
    try {
      return source.read(await answer.body, c, now)
    } catch {
      return UNKNOWN
    }
  }

  reset() {
    this.answers.clear()
  }

  private async load(url: string, body?: unknown): Promise<unknown> {
    // Bitget sends its "removed" answer as a 400, so the body decides.
    const opts = { timeout: TIMEOUT_MS, validateStatus: (s: number) => s < 500 }
    return (body ? axios.post(url, body, opts) : axios.get(url, opts)).then(
      ({ data }) => data,
      () => undefined,
    )
  }
}
