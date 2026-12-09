/**
 * Spec 406 — a coin list resolved to a bot's pairs, and the once-per-coin
 * notices of the list sync.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { coinsVersion, resolveListPairs } from './pairSource'
import { NO_PAIRS_MARK, pairSourceNotices } from './pairSourceSync'

const row = (base: string, quote: string) => ({
  pair: `${base}${quote}`,
  base,
  quote,
})
const EXCHANGE = [
  row('BTC', 'USDT'),
  row('ETH', 'USDT'),
  row('PEPE', 'USDT'),
  row('1000PEPE', 'USDT'),
  row('1000BONK', 'USDT'),
  row('BTC', 'USDC'),
  row('ETH', 'USDC'),
]

describe('spec 406: resolveListPairs', () => {
  it("uses the list's quote and keeps list order", () => {
    const r = resolveListPairs({
      coins: ['ETH', 'BTC'],
      listQuote: 'usdc',
      exchangePairs: EXCHANGE,
    })
    expect(r.quote).to.equal('USDC')
    expect(r.pairs).to.deep.equal(['ETHUSDC', 'BTCUSDC'])
    expect(r.baseQuote).to.deep.equal(['ETH_USDC', 'BTC_USDC'])
  })

  it("falls back to the bot's quote, then USDT", () => {
    expect(
      resolveListPairs({
        coins: ['BTC'],
        currentPairs: ['ETH-USDC'],
        exchangePairs: EXCHANGE,
      }).pairs,
    ).to.deep.equal(['BTCUSDC'])
    expect(
      resolveListPairs({ coins: ['BTC'], exchangePairs: EXCHANGE }).pairs,
    ).to.deep.equal(['BTCUSDT'])
  })

  it('matches multiplier contracts, preferring the plain listing', () => {
    const r = resolveListPairs({
      coins: ['PEPE', 'BONK'],
      exchangePairs: EXCHANGE,
    })
    expect(r.pairs).to.deep.equal(['PEPEUSDT', '1000BONKUSDT'])
  })

  it('skips untradable coins, leaves out blacklisted ones, applies the limit', () => {
    const r = resolveListPairs({
      coins: ['BTC', 'DOGE', 'PEPE', 'ETH'],
      exchangePairs: EXCHANGE,
      blacklisted: new Set(['PEPE']),
      limit: 1,
    })
    expect(r.pairs).to.deep.equal(['BTCUSDT'])
    expect(r.skipped).to.deep.equal(['DOGE'])
    expect(r.cut).to.deep.equal(['ETH'])
  })

  it('gives a built-in list a version that moves with its content', () => {
    expect(coinsVersion(['A', 'B'])).to.equal(coinsVersion(['A', 'B']))
    expect(coinsVersion(['A', 'B'])).to.not.equal(coinsVersion(['A', 'C']))
  })
})

describe('spec 406: pairSourceNotices (once per coin)', () => {
  const base = {
    listName: 'AI coins',
    quote: 'USDT',
    cut: [] as string[],
    empty: false,
  }

  it('reports newly skipped coins only', () => {
    expect(
      pairSourceNotices({ ...base, previous: [], skipped: ['DOGE', 'XYZ'] }),
    ).to.deep.equal([
      'List "AI coins": not traded on this exchange at USDT, skipped: DOGE, XYZ',
    ])
    expect(
      pairSourceNotices({
        ...base,
        previous: ['DOGE', 'XYZ'],
        skipped: ['DOGE', 'XYZ'],
      }),
    ).to.deep.equal([])
    expect(
      pairSourceNotices({
        ...base,
        previous: ['DOGE'],
        skipped: ['DOGE', 'NEW'],
      }),
    ).to.deep.equal([
      'List "AI coins": not traded on this exchange at USDT, skipped: NEW',
    ])
  })

  it('reports the pairs-limit cut and an empty list once', () => {
    expect(
      pairSourceNotices({ ...base, previous: [], skipped: [], cut: ['ETH'] }),
    ).to.have.length(1)
    expect(
      pairSourceNotices({ ...base, previous: [], skipped: [], empty: true }),
    ).to.have.length(1)
    expect(
      pairSourceNotices({
        ...base,
        previous: [NO_PAIRS_MARK],
        skipped: [],
        empty: true,
      }),
    ).to.deep.equal([])
  })
})
