process.env.NODE_ENV = 'testing'

/**
 * Spec 404 — coin list helpers: input cleanup, `addedAt` kept on re-save, and
 * the built-in lists. Pure functions; no DB.
 *
 * Run: `cd core && npm test`
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  buildBuiltInLists,
  mergeCoins,
  normalizeCoins,
  normalizeQuote,
} from './coinLists'

describe('coin lists (spec 404)', () => {
  describe('normalizeCoins', () => {
    it('splits on commas, spaces, semicolons and new lines, upper-cases and dedupes in order', () => {
      expect(
        normalizeCoins(['pepe, WIF bonk\nPepe;floki', '  ', null]),
      ).to.deep.equal(['PEPE', 'WIF', 'BONK', 'FLOKI'])
    })
    it('drops absurdly long tokens', () => {
      expect(normalizeCoins(['A'.repeat(31), 'BTC'])).to.deep.equal(['BTC'])
    })
  })

  describe('mergeCoins', () => {
    it('keeps addedAt of coins already present and stamps new ones now', () => {
      const old = new Date('2026-01-01T00:00:00Z')
      const now = new Date('2026-12-09T00:00:00Z')
      const out = mergeCoins(
        [
          { asset: 'PEPE', addedAt: old },
          { asset: 'WIF', addedAt: old },
        ],
        ['PEPE', 'BONK'],
        now,
      )
      expect(out).to.deep.equal([
        { asset: 'PEPE', addedAt: old },
        { asset: 'BONK', addedAt: now },
      ])
    })
  })

  describe('buildBuiltInLists', () => {
    it('collects the stock and etf base assets', () => {
      const lists = buildBuiltInLists([
        {
          exchange: 'bybit',
          baseAsset: { name: 'NVDAX' },
          assetCategory: 'stock',
        },
        {
          exchange: 'bybit',
          baseAsset: { name: 'SPYX' },
          assetCategory: 'etf',
        },
        { exchange: 'binance', baseAsset: { name: 'BTC' } },
        { exchange: 'binance', baseAsset: { name: 'BTCUP' } },
        { exchange: 'binance', baseAsset: { name: 'JUP' } },
        { exchange: 'binanceUsdm', baseAsset: { name: 'ETH' } },
        { exchange: 'binanceUsdm', baseAsset: { name: 'ETHUP' } },
      ])
      const byKey = Object.fromEntries(lists.map((l) => [l.key, l.coins]))
      expect(byKey['tokenized-stocks']).to.deep.equal(['NVDAX', 'SPYX'])
      expect(Object.keys(byKey)).to.deep.equal(['tokenized-stocks'])
    })
  })

  describe('normalizeQuote', () => {
    it('upper-cases a ticker, clears on empty, refuses junk', () => {
      expect(normalizeQuote(' usdt ')).to.equal('USDT')
      expect(normalizeQuote('')).to.equal(null)
      expect(normalizeQuote(null)).to.equal(null)
      expect(normalizeQuote('US DT')).to.equal(false)
    })
  })
})
