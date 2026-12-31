process.env.NODE_ENV = 'testing'

import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  buildBotWindowPipeline,
  dealsClosedSince,
  foldBotRangeStats,
  foldBotWindowStats,
  type BotWindowDeal,
} from './botWindowStats'
import { buildPairStatsPipeline } from './pairStats'

const H = 60 * 60 * 1000
const deal = (
  start: number,
  end: number | null,
  profitUsd: number,
  capital = 100,
): BotWindowDeal => ({ start, end, capital, profit: profitUsd, profitUsd })

describe('botWindowStats', () => {
  it('folds wins, losses, profit factor and win rate from closed deals', () => {
    const s = foldBotWindowStats([
      deal(0, 1 * H, 10),
      deal(1 * H, 2 * H, -5),
      deal(2 * H, 3 * H, 0),
      deal(3 * H, 4 * H, 20),
    ])
    expect(s.closedDeals).to.equal(4)
    expect(s.wins).to.equal(2)
    expect(s.losses).to.equal(1)
    // Over decided deals: the break-even deal is neither win nor loss.
    expect(s.winRate).to.equal(2 / 3)
    expect(s.realizedProfitUsd).to.equal(25)
    expect(s.grossProfitUsd).to.equal(30)
    expect(s.grossLossUsd).to.equal(-5)
    expect(s.profitFactor).to.equal(6)
    expect(s.avgDealDuration).to.equal(H)
    expect(s.firstCloseTime).to.equal(H)
    expect(s.maxDealProfitUsd).to.equal(20)
    expect(s.maxDealLossUsd).to.equal(-5)
    expect(s.avgDealProfitUsd).to.equal(15)
    expect(s.avgDealLossUsd).to.equal(-5)
  })

  it('streaks and per-outcome durations', () => {
    const s = foldBotWindowStats([
      deal(0, 1 * H, 1),
      deal(1 * H, 3 * H, 1),
      deal(3 * H, 4 * H, 0), // break-even: neither, streak continues
      deal(4 * H, 5 * H, 1),
      deal(5 * H, 6 * H, -1),
      deal(6 * H, 9 * H, -1),
      deal(9 * H, 10 * H, 1),
    ])
    expect(s.maxConsecutiveWins).to.equal(3)
    expect(s.maxConsecutiveLosses).to.equal(2)
    expect(s.maxWinningDealDuration).to.equal(2 * H)
    expect(s.avgWinningDealDuration).to.equal(((1 + 2 + 1 + 1) * H) / 4)
    expect(s.maxLosingDealDuration).to.equal(3 * H)
    expect(s.avgLosingDealDuration).to.equal(2 * H)
    expect(s.maxDealDuration).to.equal(3 * H)
  })

  it('return is over peak concurrent capital, open deals included', () => {
    const now = 10 * H
    const s = foldBotWindowStats(
      [
        deal(0, 2 * H, 30, 100),
        deal(1 * H, 3 * H, 0, 100),
        deal(5 * H, null, 0, 250),
      ],
      null,
      now,
    )
    // Two 100 deals overlap (200); the open 250 deal alone is the peak.
    expect(s.peakCapitalUsd).to.equal(250)
    expect(s.returnOnPeakCapital).to.equal(30 / 250)
    expect(s.closedDeals).to.equal(2)
  })

  it('sequential deals re-using capital count once', () => {
    const s = foldBotWindowStats([deal(0, H, 1), deal(H, 2 * H, 1)])
    expect(s.peakCapitalUsd).to.equal(100)
  })

  it('drawdown is the deepest fall of realized equity from its peak', () => {
    const s = foldBotWindowStats([
      deal(0, 1 * H, 20),
      deal(1 * H, 2 * H, -10),
      deal(2 * H, 3 * H, -15),
      deal(3 * H, 4 * H, 40),
    ])
    // equity 100 → 120 → 110 → 95 → 135: fall 25 from 120.
    expect(s.maxDrawdownUsd).to.equal(25)
    expect(s.maxDrawdownPerc).to.be.closeTo(25 / 120, 1e-12)
  })

  it('orders by close time, not by input order', () => {
    const s = foldBotWindowStats([deal(2 * H, 3 * H, 40), deal(0, 1 * H, -30)])
    expect(s.maxDrawdownUsd).to.equal(30)
  })

  it('an empty window is all zeros, never NaN', () => {
    const s = foldBotWindowStats([], 123)
    expect(s.from).to.equal(123)
    expect(s.closedDeals).to.equal(0)
    expect(s.winRate).to.equal(0)
    expect(s.returnOnPeakCapital).to.equal(0)
    expect(s.profitFactor).to.equal(0)
    expect(s.firstCloseTime).to.equal(null)
  })

  it('non-finite values are read as zero', () => {
    const s = foldBotWindowStats([
      { start: 0, end: H, capital: NaN, profit: NaN, profitUsd: Infinity },
    ])
    expect(s.realizedProfitUsd).to.equal(0)
    expect(s.peakCapitalUsd).to.equal(0)
  })

  it('the since window keeps deals closed at or after it, and open deals', () => {
    const rows = [
      deal(0, 500, 1),
      deal(0, 1000, 2),
      deal(900, 2000, 3),
      deal(1500, null, 0),
    ]
    const since = dealsClosedSince(rows, 1000)
    // A deal opened before the change and closed after it is in the window.
    expect(since.map((d) => d.profitUsd)).to.deep.equal([2, 3, 0])
  })

  it('reads every deal of the bots, closed with a price or open', () => {
    const [match] = buildBotWindowPipeline(['b1']) as any[]
    const or = match.$match.$or
    expect(match.$match.botId).to.deep.equal({ $in: ['b1'] })
    expect(or[0].closeTime).to.equal(undefined)
    expect(or[0].initialPrice).to.deep.equal({ $gt: 0 })
    expect(or[1].status.$in).to.include('open')
  })
})

// Spec 531: the same figures over any period.
describe('botWindowStats — a period (531)', () => {
  const now = 100 * H

  it('takes the deals closed in the period, both ends included (§2.1)', () => {
    const s = foldBotRangeStats(
      [
        deal(1 * H, 10 * H - 1, 1),
        deal(1 * H, 10 * H, 2), // opened before the period, closed on its start
        deal(12 * H, 20 * H, 4), // closed on its end
        deal(12 * H, 20 * H + 1, 8),
      ],
      { from: 10 * H, to: 20 * H },
      now,
    )
    expect(s?.closedDeals).to.equal(2)
    expect(s?.realizedProfitUsd).to.equal(6)
    expect(s?.from).to.equal(10 * H)
  })

  it('open deals add nothing to the result (§2.4)', () => {
    const s = foldBotRangeStats(
      [deal(11 * H, null, 50), deal(11 * H, 12 * H, -3)],
      { from: 10 * H, to: 20 * H },
      now,
    )
    expect(s?.realizedProfitUsd).to.equal(-3)
    expect(s?.closedDeals).to.equal(1)
  })

  it('streaks and drawdown start again with the period (§3.2, §3.3)', () => {
    const rows = [
      deal(1 * H, 2 * H, 100),
      deal(2 * H, 3 * H, -40),
      deal(3 * H, 4 * H, -10),
      deal(4 * H, 5 * H, 5),
    ]
    expect(foldBotWindowStats(rows, null, now).maxDrawdownUsd).to.equal(50)
    const s = foldBotRangeStats(rows, { from: 4 * H, to: 6 * H }, now)
    expect(s?.maxDrawdownUsd).to.equal(10)
    expect(s?.maxDrawdownPerc).to.equal(10 / 100)
    expect(s?.maxConsecutiveLosses).to.equal(1)
  })

  it('capital is what was committed during the period (§3.4)', () => {
    const s = foldBotRangeStats(
      [
        // Peaked together before the period: only one reaches into it.
        deal(1 * H, 5 * H, 0, 1000),
        deal(2 * H, 12 * H, 30, 100),
        // Open all through the period, closed after it.
        deal(3 * H, 50 * H, 0, 200),
        // Opened after the end, and still open now.
        deal(21 * H, null, 0, 5000),
      ],
      { from: 10 * H, to: 20 * H },
      now,
    )
    expect(s?.peakCapitalUsd).to.equal(300)
    expect(s?.returnOnPeakCapital).to.equal(30 / 300)
  })

  it('capital handed to a merged deal is counted once (§2.3, §3.4)', () => {
    const child: BotWindowDeal = {
      ...deal(11 * H, 13 * H, 7, 100),
      id: 'c',
      parentId: 'p',
    }
    const parent: BotWindowDeal = { ...deal(12 * H, 15 * H, 5, 100), id: 'p' }
    const s = foldBotRangeStats(
      [child, parent],
      { from: 10 * H, to: 20 * H },
      now,
    )
    expect(s?.peakCapitalUsd).to.equal(100)
    expect(s?.closedDeals).to.equal(1)
    expect(s?.realizedProfitUsd).to.equal(12)
  })

  it('a period with no closed deals is zeros, never NaN (§4.1)', () => {
    const s = foldBotRangeStats(
      [deal(1 * H, 2 * H, 5)],
      { from: 10 * H, to: 20 * H },
      now,
    )
    expect(s?.closedDeals).to.equal(0)
    for (const v of Object.values(s ?? {})) {
      expect(Number.isNaN(v)).to.equal(false)
    }
  })

  it('no usable bound gives no period (§3.1, §4.2)', () => {
    expect(foldBotRangeStats([deal(0, H, 1)], {}, now)).to.equal(null)
    expect(foldBotRangeStats([deal(0, H, 1)], { from: NaN }, now)).to.equal(
      null,
    )
  })

  it('consecutive periods add up to Lifetime (Invariants)', () => {
    let seed = 7
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const rows: BotWindowDeal[] = []
    for (let i = 0; i < 400; i++) {
      const start = 1 + Math.floor(rnd() * 90 * H)
      const end = start + Math.floor(rnd() * 9 * H)
      rows.push({
        ...deal(start, i % 17 ? end : null, Math.round(rnd() * 200 - 90)),
        id: `${i}`,
        parentId: i % 23 === 1 ? `${i - 1}` : null,
      })
    }
    const life = foldBotWindowStats(rows, null, now)
    let deals = 0
    let profit = 0
    for (let from = 0; from < now; from += 7 * H) {
      const s = foldBotRangeStats(rows, { from, to: from + 7 * H - 1 }, now)
      deals += s?.closedDeals ?? 0
      profit += s?.realizedProfitUsd ?? 0
      expect(s?.peakCapitalUsd).to.be.at.most(life.peakCapitalUsd)
    }
    expect(deals).to.equal(life.closedDeals)
    expect(profit).to.equal(life.realizedProfitUsd)
  })

  it('the per-pair table reads the same deals as the bot (Invariants)', () => {
    let seed = 11
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const range = { from: 20 * H, to: 60 * H }
    const [{ $match }] = buildPairStatsPipeline(['a'], range, now) as any[]
    const holds = (cond: any, v: any): boolean =>
      cond === null
        ? v === null
        : (!cond.$in || cond.$in.includes(v)) &&
          (cond.$gt === undefined || v > cond.$gt) &&
          (cond.$gte === undefined || (v !== null && v >= cond.$gte)) &&
          (cond.$lte === undefined || (v !== null && v <= cond.$lte))
    const byPair = new Map<string, number>()
    const rows: BotWindowDeal[] = []
    for (let i = 0; i < 400; i++) {
      const start = 1 + Math.floor(rnd() * 80 * H)
      const end = start + Math.floor(rnd() * 9 * H)
      const profit = Math.round(rnd() * 200 - 90)
      // Every seventh deal has no close time and is placed by its last update.
      const row: any = {
        status: 'closed',
        initialPrice: 1,
        closeTime: i % 7 ? end : null,
        updateTime: i % 7 ? now : end,
      }
      if (
        $match.$or.some((clause: any) =>
          Object.entries(clause).every(([k, cond]) => holds(cond, row[k])),
        )
      ) {
        const pair = `P${i % 5}`
        byPair.set(pair, (byPair.get(pair) ?? 0) + profit)
      }
      rows.push(deal(start, row.closeTime ?? row.updateTime, profit))
    }
    const s = foldBotRangeStats(rows, range, now)
    expect(s?.closedDeals).to.be.greaterThan(50)
    expect([...byPair.values()].reduce((a, b) => a + b, 0)).to.equal(
      s?.realizedProfitUsd,
    )
  })
})
