process.env.NODE_ENV = 'testing'

/**
 * Spec 398: a deal's drawdown / run-up is stored as a FRACTION (0.10 = 10 %)
 * on every path. A deal with a Reduce Funds sale or a partial take-profit
 * (newMultiTp tpFilledHistory) used to store a percent there (×100).
 *
 * Drives the real `DealMonitor.addDealStats` with the deal collection stubbed.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before, after, beforeEach } from 'mocha'
import { expect } from 'chai'
import { BotMarginTypeEnum, DCADealFlags, StrategyEnum } from '../../types'
import { DealMonitor } from './dealMonitor'
import { dcaDealsDb } from '../db/dbInit'

const T0 = Date.UTC(2026, 11, 8, 12, 0, 0)

const makeDeal = (id: string, over: Record<string, unknown> = {}) =>
  ({
    _id: id,
    botId: 'bot-398',
    settings: {
      futures: false,
      coinm: false,
      marginType: BotMarginTypeEnum.inherit,
      leverage: 1,
      profitCurrency: 'quote',
    },
    avgPrice: 100,
    strategy: StrategyEnum.long,
    currentBalances: { base: 1, quote: 0 },
    initialBalances: { base: 0, quote: 100 },
    profit: { total: 0, pureBase: 0, pureQuote: 0 },
    usage: { current: { base: 1, quote: 100 }, max: { base: 1, quote: 100 } },
    feePaid: { base: 0, quote: 0 },
    stats: {
      drawdownPercent: 0,
      runUpPercent: 0,
      timeInLoss: 0,
      timeInProfit: 0,
      trackTime: 0,
      timeCountStart: 0,
      currentCount: null,
      unrealizedProfit: 0,
      usage: 0,
      maxUsage: 0,
      updatedAt: new Date(T0 - 60_000),
    },
    flags: [],
    tpFilledHistory: [],
    reduceFunds: [],
    ...over,
  }) as any

describe('deal drawdown / run-up is a fraction on every path (spec 398)', () => {
  const monitor = DealMonitor.getInstance()
  let original: any

  before(() => {
    original = (dcaDealsDb as any).updateData
    ;(dcaDealsDb as any).updateData = () =>
      Promise.resolve({ status: 'OK', data: {} })
  })
  after(() => {
    ;(dcaDealsDb as any).updateData = original
  })
  let n = 0
  let id = ''
  beforeEach(() => {
    id = `dd-398-${n++}`
  })

  const tick = (deal: any, price: number, time: number) =>
    monitor.addDealStats(
      false,
      { symbol: 'X-USDT', price, time } as any,
      1,
      deal,
      0.001,
    )
  const statsOf = (deal: any) => {
    const s = (monitor as any).stats.get(deal._id)
    return s
  }

  // §2.1 control: a plain deal, −10 % move
  it('plain deal: −10 % stores ≈0.102', async () => {
    const deal = makeDeal(id)
    await tick(deal, 100, T0)
    await tick(deal, 90, T0 + 1_000)
    const s = statsOf(deal)
    expect(s.drawdownPercent).to.be.closeTo(0.102, 1e-9)
    await monitor.removeDealStats(id)
  })

  // §2.2 a Reduce Funds sale: same −10 % move must stay a fraction
  it('reduce-funds deal: drawdown is a fraction, not ×100', async () => {
    const deal = makeDeal(id, {
      // sold 0.5 at 100 earlier, then re-bought: holding 1 unit, usage 100
      reduceFunds: [{ qty: 0.5, price: 100 }],
    })
    await tick(deal, 100, T0)
    await tick(deal, 90, T0 + 1_000)
    const s = statsOf(deal)
    // uPnL −10 − fee 2×0.001×150 = −10.3, usage 100 + 50 = 150 → 0.0687
    expect(s.drawdownPercent).to.be.closeTo(10.3 / 150, 1e-9)
    expect(s.drawdownPercent).to.be.lessThan(1)
    await monitor.removeDealStats(id)
  })

  // §2.3 a partial take-profit (newMultiTp tpFilledHistory): run-up a fraction
  it('partial-TP deal: run-up is a fraction, not ×100', async () => {
    const deal = makeDeal(id, {
      flags: [DCADealFlags.newMultiTp],
      tpFilledHistory: [{ qty: 0.5, price: 100 }],
    })
    await tick(deal, 100, T0)
    await tick(deal, 110, T0 + 1_000)
    const s = statsOf(deal)
    // uPnL +10 − 0.3 = 9.7, usage 150 → 0.06467
    expect(s.runUpPercent).to.be.closeTo(9.7 / 150, 1e-9)
    expect(s.runUpPercent).to.be.lessThan(1)
    await monitor.removeDealStats(id)
  })
})
