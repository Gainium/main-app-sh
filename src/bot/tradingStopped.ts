import axios from 'axios'
import { ExchangeEnum } from '../../types'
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

/**
 * Which pairs a venue itself says it no longer trades. Only the venue's own
 * non-trading status for that pair counts. A pair that is missing, from our
 * `pairs` rows or from any list, is not evidence: a list can come back short.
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

  /** `exchange` is never a paper name. False also when it is not known. */
  async has(exchange: ExchangeEnum, pair: string): Promise<boolean> {
    const source = SOURCES[exchange]
    if (!source) {
      return false
    }
    const url = source.url(pair)
    const now = Date.now()
    let answer = this.answers.get(url)
    if (!answer || now - answer.at >= TTL_MS) {
      for (const [k, a] of this.answers) {
        if (now - a.at >= TTL_MS) {
          this.answers.delete(k)
        }
      }
      answer = { at: now, pairs: this.load(url, source) }
      this.answers.set(url, answer)
    }
    return (await answer.pairs).has(pair)
  }

  reset() {
    this.answers.clear()
  }

  private async load(url: string, source: StatusSource): Promise<Set<string>> {
    try {
      const { data } = await axios.get(url, { timeout: TIMEOUT_MS })
      return new Set(source.stopped(data))
    } catch {
      return new Set()
    }
  }
}
