process.env.NODE_ENV = 'testing'

/**
 * Spec 347 — pairs come from the signal: ticker → exchange market, filters
 * (quote, allow, block), one quote asset per bot, and legacy bots keeping
 * their pairs as their allow list.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  effectivePairFilters,
  filterRefusal,
  pairListed,
  resolveSignalPair,
} from './signalPairs'

const markets = [
  { symbol: 'BTCUSDT', baseAsset: 'BTC', quoteAsset: 'USDT' },
  { symbol: 'ETHUSDT', baseAsset: 'ETH', quoteAsset: 'USDT' },
  { symbol: 'ETHUSDC', baseAsset: 'ETH', quoteAsset: 'USDC' },
  { symbol: 'BTCUSD_PERP', baseAsset: 'BTC', quoteAsset: 'USD' },
  { symbol: 'ETHUSD_PERP', baseAsset: 'ETH', quoteAsset: 'USD' },
]
const opts = { exchange: 'binanceUsdm' }

describe('spec 347 — Signal Bot pairs from the signal', () => {
  it('a ticker the bot holds is used as is', () => {
    const r = resolveSignalPair(
      'BINANCE:BTCUSDT.P',
      [markets[0]],
      markets,
      {},
      opts,
    )
    expect(r).to.deep.equal({ kind: 'held', pair: 'BTCUSDT' })
  })

  it('a new market is resolved for adding; unknown markets are refused', () => {
    expect(
      resolveSignalPair('ETHUSDT.P', [markets[0]], markets, {}, opts),
    ).to.deep.equal({
      kind: 'new',
      market: markets[1],
    })
    const r = resolveSignalPair('DOGEUSDT', [], markets, {}, opts)
    expect(r.kind).to.equal('refused')
    expect((r as { reason: string }).reason).to.match(
      /not a market on binanceUsdm/,
    )
  })

  it('a bot with no pairs yet takes any market that passes the filters', () => {
    expect(resolveSignalPair('ETHUSDC', [], markets, {}, opts).kind).to.equal(
      'new',
    )
  })

  it('unreadable markets / unrendered ticker are refused', () => {
    expect(resolveSignalPair('ETHUSDT', [], undefined, {}, opts).kind).to.equal(
      'refused',
    )
    expect(
      resolveSignalPair('{{ticker}}', [], markets, {}, opts).kind,
    ).to.equal('refused')
    expect(resolveSignalPair('', [], markets, {}, opts).kind).to.equal(
      'refused',
    )
  })

  it('one quote asset per bot (COIN-M: one base)', () => {
    const r = resolveSignalPair('ETHUSDC', [markets[0]], markets, {}, opts)
    expect((r as { reason: string }).reason).to.match(
      /quoted in USDT; ETHUSDC is quoted in USDC/,
    )
    const coinm = resolveSignalPair(
      'ETHUSD_PERP',
      [markets[3]],
      markets,
      {},
      {
        ...opts,
        coinm: true,
      },
    )
    expect((coinm as { reason: string }).reason).to.match(/BTC-margined/)
  })

  it('filters: block beats allow; quote filter is case-insensitive', () => {
    const m = markets[1]
    expect(
      filterRefusal(m, { blockPairs: ['ETH/USDT'], allowPairs: ['ETHUSDT'] }),
    ).to.match(/block list/)
    expect(filterRefusal(m, { allowPairs: ['BTCUSDT'] })).to.match(/allow list/)
    expect(filterRefusal(m, { quoteFilter: ['usdc'] })).to.match(
      /quoted in USDT/,
    )
    expect(filterRefusal(m, { quoteFilter: ['usdt', 'USDC'] })).to.equal(
      undefined,
    )
    expect(filterRefusal(m, {})).to.equal(undefined)
    expect(pairListed(['eth_usdt'], m)).to.equal(true)
  })

  it('a held pair the filters exclude is reported, not refused', () => {
    const r = resolveSignalPair(
      'BTCUSDT',
      [markets[0]],
      markets,
      { blockPairs: ['BTCUSDT'] },
      opts,
    )
    expect(r.kind).to.equal('held')
    expect((r as { filtered?: string }).filtered).to.match(/block list/)
  })

  it('legacy bots keep their pairs as the allow list; new bots use their filters', () => {
    expect(effectivePairFilters({}, ['BTCUSDT'])).to.deep.equal({
      quoteFilter: [],
      allowPairs: ['BTCUSDT'],
      blockPairs: [],
    })
    expect(
      effectivePairFilters({ pairsFromSignal: true, quoteFilter: ['USDT'] }, [
        'BTCUSDT',
      ]),
    ).to.deep.equal({ quoteFilter: ['USDT'], allowPairs: [], blockPairs: [] })
    const legacy = effectivePairFilters(undefined, ['BTCUSDT'])
    const r = resolveSignalPair('ETHUSDT', [markets[0]], markets, legacy, opts)
    expect((r as { reason: string }).reason).to.match(/allow list/)
  })
})
