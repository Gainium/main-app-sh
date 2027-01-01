import axios from 'axios'
import { BybitHost, ExchangeEnum } from '../../types'
import { getBinanceBase, getExchangeDomain } from '../exchange/helpers'

/** How long one answer is reused, a failed one too. */
const TTL_MS = 60_000
const TIMEOUT_MS = 10_000

type Row = Record<string, unknown>
type StatusSource = {
  /** One request answers for every pair of the venue, unless it names `pair`. */
  url: (pair: string) => string
  /** The pairs this answer itself marks as no longer trading. */
  stopped: (body: any) => string[]
}

const marked = (rows: Row[], id: string, status: string, stopped: string[]) =>
  rows.filter((r) => stopped.includes(`${r[status]}`)).map((r) => `${r[id]}`)

const binanceSpot = (exchange: ExchangeEnum): StatusSource => ({
  url: () =>
    `${getBinanceBase(getExchangeDomain(exchange))}/api/v3/exchangeInfo?symbolStatus=BREAK&showPermissionSets=false`,
  stopped: (b) => marked(b.symbols, 'symbol', 'status', ['BREAK']),
})

/** Binance's futures API and the ones that copy it. */
const futuresInfo = (url: string, status = 'status'): StatusSource => ({
  url: () => url,
  stopped: (b) =>
    marked(b.symbols, 'symbol', status, [
      'SETTLING',
      'DELIVERING',
      'DELIVERED',
      'CLOSE',
    ]),
})

const bybitContract = (category: string): StatusSource => ({
  url: (pair) =>
    `https://api.bybit.com/v5/market/instruments-info?category=${category}&symbol=${encodeURIComponent(pair)}`,
  stopped: (b) =>
    marked(b.result.list, 'symbol', 'status', ['Delivering', 'Closed']),
})

/**
 * Venues that publish a status for a pair they no longer trade. The connectors
 * drop that status, so it is read from the venue's public endpoint. The other
 * venues only stop listing the pair, which proves nothing: they have no entry.
 * Bybit spot is one of them, see `bybitSpotGone`.
 */
const SOURCES: Partial<Record<ExchangeEnum, StatusSource>> = {
  [ExchangeEnum.binance]: binanceSpot(ExchangeEnum.binance),
  [ExchangeEnum.binanceUS]: binanceSpot(ExchangeEnum.binanceUS),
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
  [ExchangeEnum.coinbase]: {
    url: () => 'https://api.exchange.coinbase.com/products',
    // Coinbase merged its USDC books into the USD ones: a USDC pair can be
    // delisted here and still trade on Coinbase Advanced, which the bots use.
    stopped: (b) =>
      marked(b, 'id', 'status', ['delisted']).filter(
        (p) => !p.endsWith('-USDC'),
      ),
  },
}

/** Does `exchange` itself mark a pair it ended? Without it, an end is inferred. */
export const publishesStatus = (exchange: ExchangeEnum) => !!SOURCES[exchange]

const BYBIT_MAIN = 'https://api.bybit.com'
/** They list pairs the main host does not have. */
const BYBIT_REGIONAL = [
  'https://api.bybit.eu',
  'https://api.bybit.kz',
  'https://api.bybitgeorgia.ge',
]
/** Asked for its own accounts only: it does not answer from everywhere. */
const BYBIT_TR = 'https://api.bybit-tr.com'

const getBody = async (url: string) =>
  (await axios.get(url, { timeout: TIMEOUT_MS })).data

/**
 * Has this host forgotten the spot pair? It must say so twice, each time about
 * this very pair: no instrument, and a ticker refused as not supported. Either
 * one alone also happens to pairs that trade.
 */
const bybitHostForgot = async (host: string, pair: string) => {
  const query = `category=spot&symbol=${encodeURIComponent(pair)}`
  const [info, ticker] = await Promise.all([
    getBody(`${host}/v5/market/instruments-info?${query}`),
    getBody(`${host}/v5/market/tickers?${query}`),
  ])
  return (
    info.retCode === 0 &&
    Array.isArray(info.result?.list) &&
    !info.result.list.length &&
    // 10001 is Bybit's code for any bad parameter, so the text counts too.
    ticker.retCode === 10001 &&
    ticker.retMsg === 'Not supported symbols'
  )
}

/**
 * Bybit keeps no status for a spot pair it ended, it forgets the pair on every
 * host. A symbol that never existed gets the same answers: ask only about a
 * pair that a bot holds.
 */
const bybitSpotGone = async (pair: string, accountHost?: BybitHost) => {
  if (!(await bybitHostForgot(BYBIT_MAIN, pair))) {
    return false
  }
  const others = [
    ...BYBIT_REGIONAL,
    ...(accountHost === BybitHost.tr ? [BYBIT_TR] : []),
  ]
  return (await Promise.all(others.map((h) => bybitHostForgot(h, pair)))).every(
    Boolean,
  )
}

/**
 * Which pairs a venue itself says it no longer trades. Only the venue's answer
 * about that very pair counts: its non-trading status, or for Bybit spot the
 * agreeing answers of `bybitSpotGone`. A pair that is missing, from our `pairs`
 * rows or from any list, is not evidence: a list can come back short.
 * Answers are shared by every bot of the process. Spec 498.
 */
export class StoppedPairs {
  private static _instance: StoppedPairs | null = null
  static getInstance(): StoppedPairs {
    if (!StoppedPairs._instance) {
      StoppedPairs._instance = new StoppedPairs()
    }
    return StoppedPairs._instance
  }

  private answers = new Map<
    string,
    { at: number; pairs: Promise<Set<string>> }
  >()

  /**
   * `exchange` is never a paper name. `bybitHost`: the account's own, if it has
   * one. False also when it is not known.
   */
  async has(
    exchange: ExchangeEnum,
    pair: string,
    bybitHost?: BybitHost,
  ): Promise<boolean> {
    if (exchange === ExchangeEnum.bybit) {
      const tr = bybitHost === BybitHost.tr
      return this.answered(`bybit|${tr}|${pair}`, pair, async () =>
        (await bybitSpotGone(pair, bybitHost)) ? [pair] : [],
      )
    }
    const source = SOURCES[exchange]
    if (!source) {
      return false
    }
    const url = source.url(pair)
    return this.answered(url, pair, async () =>
      source.stopped(await getBody(url)),
    )
  }

  reset() {
    this.answers.clear()
  }

  private async answered(
    key: string,
    pair: string,
    ask: () => Promise<string[]>,
  ): Promise<boolean> {
    const now = Date.now()
    let answer = this.answers.get(key)
    if (!answer || now - answer.at >= TTL_MS) {
      for (const [k, a] of this.answers) {
        if (now - a.at >= TTL_MS) {
          this.answers.delete(k)
        }
      }
      answer = { at: now, pairs: this.load(ask) }
      this.answers.set(key, answer)
    }
    return (await answer.pairs).has(pair)
  }

  private async load(ask: () => Promise<string[]>): Promise<Set<string>> {
    try {
      return new Set(await ask())
    } catch {
      return new Set()
    }
  }
}
