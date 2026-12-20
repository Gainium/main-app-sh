process.env.NODE_ENV = 'testing'

/**
 * Spec 454. A live indicator rebuilt after a restart must replay enough history
 * that (a) recursive averages have settled to their continuous value and (b) a
 * trend filter can compare against a settled value `lookback` bars back — the
 * same warm-up the backtester loads.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { getWarmupCandles } from '@gainium/indicators'
import {
  effectiveWarmup,
  getRestartHistoryCandles,
  longestRecursiveLength,
} from './restartHistory'
import { IndicatorEnum, MAEnum, type IndicatorConfig } from '../../types'

// Twenty MAR start conditions of a real 1m bot configuration:
// [mar1type, mar1length, mar2type, mar2length, trendFilterLookback]
const GROUPS: [string, number, string, number, number][] = [
  ['ema', 450, 'price', 1, 624], ['ema', 32, 'price', 1, 1],
  ['ema', 30, 'price', 1, 17], ['sma', 2, 'price', 1, 3],
  ['ema', 46, 'price', 1, 2], ['ema', 5, 'price', 1, 27],
  ['ema', 254, 'ema', 8, 910], ['sma', 10, 'price', 1, 953],
  ['sma', 50, 'price', 1, 334], ['ema', 40, 'price', 1, 603],
  ['ema', 270, 'price', 1, 646], ['ema', 493, 'price', 1, 386],
  ['ema', 6, 'price', 1, 6], ['sma', 363, 'price', 1, 820],
  ['ema', 41, 'price', 1, 456], ['ema', 242, 'sma', 37, 541],
  ['ema', 105, 'price', 1, 250], ['ema', 240, 'price', 1, 193],
  ['ema', 173, 'price', 1, 10], ['sma', 412, 'price', 1, 615],
]
const cfg = (g: (typeof GROUPS)[number]) =>
  ({
    type: IndicatorEnum.mar,
    mar1type: g[0] as MAEnum,
    mar1length: g[1],
    mar2type: g[2] as MAEnum,
    mar2length: g[3],
    percentile: false,
    percentileLookback: 150,
    trendFilter: true,
    trendFilterLookback: g[4],
  }) as unknown as IndicatorConfig

// backtester indicatorLoader.ts, MAR: max(len) + percentile + trend lookback
// (+ its fixed 4-candle margin, left out here)
const backtesterWarmup = (g: (typeof GROUPS)[number]) => Math.max(g[1], g[3]) + g[4]

describe('restart history (spec 454)', () => {
  it('§1.1a warm-up equals the backtester count for every group', () => {
    for (const g of GROUPS) {
      const c = cfg(g)
      expect(effectiveWarmup(c, getWarmupCandles(c)), g.join('/')).to.equal(
        backtesterWarmup(g),
      )
    }
  })

  it('§1.1b replays >= 7x the longest EMA + the trend lookback', () => {
    for (const g of GROUPS) {
      const c = cfg(g)
      const ema = Math.max(g[0] === 'ema' ? g[1] : 0, g[2] === 'ema' ? g[3] : 0)
      const n = getRestartHistoryCandles(c, getWarmupCandles(c))
      expect(n, g.join('/')).to.be.at.least(7 * ema + g[4])
      expect(n, g.join('/')).to.be.at.least(2 * backtesterWarmup(g))
      expect(n).to.be.at.least(500)
    }
    // EMA240 (group 18): 7 x 240 + 193
    const g18 = cfg(GROUPS[17])
    expect(getRestartHistoryCandles(g18, getWarmupCandles(g18))).to.equal(1873)
  })

  it('§1.3 leaves windowed / non-MA indicators as they were', () => {
    const sma = { type: IndicatorEnum.ma, maType: MAEnum.sma, interval: 400 } as IndicatorConfig
    const w = getWarmupCandles(sma)
    expect(longestRecursiveLength(sma)).to.equal(0)
    expect(getRestartHistoryCandles(sma, w)).to.equal(Math.max(Math.ceil(w * 2), 500))
    const rsi = { type: IndicatorEnum.rsi, interval: 14 } as unknown as IndicatorConfig
    expect(getRestartHistoryCandles(rsi, getWarmupCandles(rsi))).to.equal(500)
  })

  it('RMA counts as an EMA of length 2n-1; string lengths are read', () => {
    const rma = { type: IndicatorEnum.ma, maType: MAEnum.rma, interval: '200' } as unknown as IndicatorConfig
    expect(longestRecursiveLength(rma)).to.equal(399)
    expect(getRestartHistoryCandles(rma, 500)).to.equal(7 * 399)
  })
})
