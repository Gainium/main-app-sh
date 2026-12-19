process.env.NODE_ENV = 'testing'

/**
 * Regression tests for the Buy & Hold benchmark — spec 006.
 *
 * Replays the recorded state of paper DCA bot 6926c265aeee0f2e5dac9aa4: the
 * benchmark is pinned to `XIONUSDT`, Bybit has delisted it, `getLatestPrice`
 * returns its documented 0-on-failure, and the old code booked that 0 as the
 * benchmark rate — leaving `result = -startBalance.asset` and
 * `perc = -1.00046`, a figure no real buy-and-hold can produce.
 *
 * Run: `npm test` from `core/` (mocha).
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  isBenchmarkRate,
  buyAndHoldOutcome,
  correctBenchmarkSeries,
} from './buyAndHoldBenchmark'

// The bot's stats, as recorded in production on 2026-09-04. `quoteUsdRate` is 1:
// the recorded `result` is exactly `-startBalanceAsset`, which pins it.
const recorded = {
  startBalanceAsset: 114330.73529999999,
  startBalanceUsd: 114278.14316176198,
  startPrice: 0.89, // XIONUSDT, when the reference was pinned
  quoteUsdRate: 1,
  profitBase: false,
}
// What production actually holds for this bot.
const RECORDED_RESULT = -114330.73529999999
const RECORDED_PERC = -1.0004602116973809

describe('buyAndHoldBenchmark', () => {
  describe('isBenchmarkRate — §3.1 only a real positive price is a rate', () => {
    it('a live price is a rate', () => {
      expect(isBenchmarkRate(0.89)).to.equal(true)
    })
    it("getLatestPrice's 0-on-failure is not a rate", () => {
      expect(isBenchmarkRate(0)).to.equal(false)
    })
    it('a negative price is not a rate', () => {
      expect(isBenchmarkRate(-1)).to.equal(false)
    })
    it('NaN is not a rate', () => {
      expect(isBenchmarkRate(NaN)).to.equal(false)
    })
    it('Infinity is not a rate', () => {
      expect(isBenchmarkRate(Infinity)).to.equal(false)
    })
    it('an absent price is not a rate', () => {
      expect(isBenchmarkRate(undefined)).to.equal(false)
    })
  })

  describe('buyAndHoldOutcome — §1.1.1 an unpriceable reference computes nothing', () => {
    it('the delisted XIONUSDT reference yields no outcome, not -100%', () => {
      // §1.2.1: this is the exact input that produced result
      // -114330.73529999999 / perc -1.0004602116973809 in production.
      expect(buyAndHoldOutcome({ ...recorded, rate: 0 })).to.equal(null)
    })

    it('the zero rate is what produced the recorded numbers — diagnosis check', () => {
      // The old, unguarded arithmetic, applied to a 0 rate, reproduces exactly
      // what production holds. This is what pins the root cause to `rate === 0`
      // rather than to a stale `startPrice` or a bad `quoteUsdRate`.
      const asset = (recorded.startBalanceAsset / recorded.startPrice) * 0
      const result =
        (asset - recorded.startBalanceAsset) * recorded.quoteUsdRate
      expect(result).to.equal(RECORDED_RESULT)
      expect(result / recorded.startBalanceUsd).to.equal(RECORDED_PERC)
    })

    it('a real rate, however small, still computes', () => {
      // Guarding on `rate > 0` must not swallow a genuinely collapsed asset —
      // that reading is real and belongs on the bot.
      const out = buyAndHoldOutcome({ ...recorded, rate: 1e-9 })
      expect(out).to.not.equal(null)
      expect(out!.valueUsd).to.be.greaterThan(0)
    })

    it('a live reference still computes the benchmark', () => {
      // Reference halved: holding is worth half, so the benchmark is ~-50%.
      const out = buyAndHoldOutcome({
        startBalanceAsset: 100,
        startBalanceUsd: 100,
        startPrice: 2,
        rate: 1,
        quoteUsdRate: 1,
        profitBase: false,
      })
      expect(out).to.not.equal(null)
      expect(out!.valueUsd).to.equal(50)
      expect(out!.result).to.equal(-50)
      expect(out!.perc).to.equal(-0.5)
    })

    it('applies the usd rate to the result', () => {
      const out = buyAndHoldOutcome({
        startBalanceAsset: 100,
        startBalanceUsd: 200,
        startPrice: 2,
        rate: 1,
        quoteUsdRate: 2,
        profitBase: false,
      })
      expect(out!.result).to.equal(-100)
      expect(out!.perc).to.equal(-0.5)
    })

    it('a reference price of 0 yields no outcome', () => {
      // The `startBalance.asset / 0 = Infinity` hazard already noted in
      // dcaHelper's botUpdateStats comment.
      expect(
        buyAndHoldOutcome({ ...recorded, startPrice: 0, rate: 0.89 }),
      ).to.equal(null)
    })

    it('a zero start balance yields no outcome', () => {
      expect(
        buyAndHoldOutcome({ ...recorded, startBalanceUsd: 0, rate: 0.89 }),
      ).to.equal(null)
    })
  })

  describe('profit in base — the price move is counted once', () => {
    // 0.5 coins taken at 80000, now at 60000: worth 30000, down a quarter.
    const coins = {
      startBalanceAsset: 0.5,
      startBalanceUsd: 40000,
      startPrice: 80000,
      rate: 60000,
      quoteUsdRate: 1,
      profitBase: true,
    }
    it('is worth the coins at the current price', () => {
      const out = buyAndHoldOutcome(coins)!
      expect(out.valueUsd).to.be.closeTo(30000, 1e-6)
      expect(out.result).to.be.closeTo(-10000, 1e-6)
      expect(out.perc).to.be.closeTo(-0.25, 1e-9)
    })
    it('answers the same as a bot taking the same capital in quote', () => {
      const quote = { ...coins, startBalanceAsset: 40000, profitBase: false }
      expect(buyAndHoldOutcome(quote)!.valueUsd).to.be.closeTo(
        buyAndHoldOutcome(coins)!.valueUsd,
        1e-6,
      )
    })
    it('has no answer without a USD rate', () => {
      expect(buyAndHoldOutcome({ ...coins, quoteUsdRate: 0 })).to.equal(null)
    })
  })

  describe('correctBenchmarkSeries — points that counted the price twice', () => {
    const DAY = 24 * 60 * 60 * 1000
    // Prices 80000, 60000, 100000 against a 40000 start at 80000.
    const right = [40000, 30000, 50000]
    const point = (buyAndHold: number, i: number) => ({
      time: i * DAY,
      equity: 1,
      realizedProfit: 2,
      buyAndHold,
    })
    const twice = right.map((v, i) => point((v * v) / 40000, i))
    const base = {
      startBalanceAsset: 0.5,
      startPrice: 80000,
      quoteUsdRate: 1,
      profitBase: true,
      profitBaseBefore: true,
      switchedAt: 0,
    }
    const values = (args: typeof base, chart = twice) =>
      correctBenchmarkSeries(chart, args).map((p) => Math.round(p.buyAndHold))

    it('recovers every point and nothing else', () => {
      expect(values(base)).to.eql(right)
      expect(correctBenchmarkSeries(twice, base)[1]).to.include({
        time: DAY,
        equity: 1,
        realizedProfit: 2,
      })
    })
    it('leaves a bot that takes profit in quote alone', () => {
      const chart = right.map(point)
      expect(
        correctBenchmarkSeries(chart, {
          ...base,
          startBalanceAsset: 40000,
          profitBase: false,
          profitBaseBefore: false,
        }),
      ).to.eql(chart)
    })
    it('after a switch to quote corrects only the points from before it', () => {
      const chart = [twice[0], twice[1], point(50000, 2)]
      expect(
        values(
          {
            ...base,
            startBalanceAsset: 40000,
            profitBase: false,
            switchedAt: 2.5 * DAY,
          },
          chart,
        ),
      ).to.eql(right)
    })
    it('after a switch to base corrects only the points from after it', () => {
      const chart = [point(40000, 0), point(30000, 1), twice[2]]
      expect(
        values(
          { ...base, profitBaseBefore: false, switchedAt: 2.5 * DAY },
          chart,
        ),
      ).to.eql(right)
    })
  })

  describe('carryForwardBenchmark — §1.1.1 the chart keeps its last point', () => {
    it('keeps today’s point when there is one', async () => {
      const { carryForwardBenchmark } = await import('./buyAndHoldBenchmark')
      expect(carryForwardBenchmark(1200, 900, 500)).to.equal(1200)
    })
    it('falls back to the previous point', async () => {
      const { carryForwardBenchmark } = await import('./buyAndHoldBenchmark')
      expect(carryForwardBenchmark(undefined, 900, 500)).to.equal(900)
    })
    it('falls back to the start balance', async () => {
      const { carryForwardBenchmark } = await import('./buyAndHoldBenchmark')
      expect(carryForwardBenchmark(undefined, undefined, 500)).to.equal(500)
    })
    it('steps over a non-finite carry — never writes a flat zero over history', async () => {
      const { carryForwardBenchmark } = await import('./buyAndHoldBenchmark')
      expect(carryForwardBenchmark(NaN, 900, 500)).to.equal(900)
      expect(carryForwardBenchmark(NaN, NaN, NaN)).to.equal(0)
    })
  })
})
