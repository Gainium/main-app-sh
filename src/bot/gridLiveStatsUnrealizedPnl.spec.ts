/**
 * Spec 327: grid live stats carry `unrealizedPnl` (Net P&L − realized P&L, USD).
 *
 * Drives the real BotMonitor.calculateGridLiveStats with the price read and the
 * bot write stubbed. Run: npx mocha -r ts-node/register src/bot/gridLiveStatsUnrealizedPnl.spec.ts
 */
import { describe, it, before, after, beforeEach } from 'mocha'
import { expect } from 'chai'
import { botMonitor } from './botMonitor'
import { botDb } from '../db/dbInit'
import { BotMarginTypeEnum, ExchangeEnum, PositionSide } from '../../types'

const monitor = botMonitor as any
const realPrices = monitor.getLatestPrices
const realUpdate = botDb.updateData
let prices: { pair: string; price: number; exchange?: string }[] = []
let writes: any[] = []

const base = (over: any = {}) => ({
  _id: 'g1',
  status: 'open',
  exchange: ExchangeEnum.binance,
  symbol: { symbol: 'XUSDT', baseAsset: 'X', quoteAsset: 'USDT' },
  settings: {
    pair: 'XUSDT',
    futures: false,
    marginType: BotMarginTypeEnum.inherit,
    leverage: 1,
    budget: 200,
    profitCurrency: 'quote',
  },
  initialBalances: { base: 1, quote: 100 },
  initialPrice: 100,
  usdRate: 1,
  currentBalances: { base: 0.5, quote: 160 },
  profit: { total: 3, totalUsd: 3, freeTotal: 3, freeTotalUsd: 3 },
  workingShift: [{ start: Date.now() - 86400000 }],
  ...over,
})

const run = async (bot: any) => {
  writes = []
  await monitor.calculateGridLiveStats({ bot })
  expect(writes, 'one live-stats write').to.have.length(1)
  return writes[0].liveStats
}

describe('spec 327: grid live stats store the unrealized P&L', () => {
  before(() => {
    monitor.getLatestPrices = async () => prices
    ;(botDb as any).updateData = async (_f: any, data: any) => {
      writes.push(data)
      return { status: 'OK' }
    }
  })
  after(() => {
    monitor.getLatestPrices = realPrices
    ;(botDb as any).updateData = realUpdate
  })
  beforeEach(() => {
    prices = [{ pair: 'XUSDT', price: 120, exchange: ExchangeEnum.binance }]
  })

  it('§2.1 spot: valueChange − profit.totalUsd', async () => {
    // value = 0.5*120 + 160 + 3 = 223; initial 200 → Net 23, realized 3 → 20
    const s = await run(base())
    expect(s.valueChange).to.equal(23)
    expect(s.unrealizedPnl).to.equal(20)
  })

  it('§2.1 futures long: the position mark-to-market', async () => {
    const s = await run(
      base({
        exchange: ExchangeEnum.binanceUsdm,
        settings: { ...base().settings, futures: true },
        position: { side: PositionSide.LONG, qty: 2, price: 110 },
        profit: { total: 5, totalUsd: 5, freeTotal: 5, freeTotalUsd: 5 },
      }),
    )
    // Net = 5 + 2*(120−110) = 25; unrealized = 20
    expect(s.valueChange).to.equal(25)
    expect(s.unrealizedPnl).to.equal(20)
  })

  it('§2.1 futures short with a loss is negative', async () => {
    prices = [{ pair: 'XUSDT', price: 120, exchange: ExchangeEnum.binanceUsdm }]
    const s = await run(
      base({
        exchange: ExchangeEnum.binanceUsdm,
        settings: { ...base().settings, futures: true },
        position: { side: PositionSide.SHORT, qty: 3, price: 100 },
        profit: { total: 4, totalUsd: 4, freeTotal: 4, freeTotalUsd: 4 },
      }),
    )
    expect(s.unrealizedPnl).to.equal(-60)
  })

  it('§2.2 no price for the pair: 0, like Net P&L', async () => {
    prices = []
    const s = await run(base())
    expect(s.valueChange).to.equal(0)
    expect(s.unrealizedPnl).to.equal(0)
  })

  it('§2.3 the other live stats are unchanged by the addition', async () => {
    const s = await run(base())
    expect(Object.keys(s).sort()).to.deep.equal(
      [
        'annualizedReturn',
        'avgDaily',
        'avgDailyPerc',
        'budget',
        'freePorfit',
        'freeProfitUsd',
        'totalProfit',
        'totalProfitUsd',
        'tradingTime',
        'tradingTimeString',
        'unrealizedPnl',
        'value',
        'valueChange',
        'valueChangePerc',
      ].sort(),
    )
    expect(s.value).to.equal(223)
    expect(s.valueChangePerc).to.equal(11.5)
  })

  describe('spec 517: a closed grid', () => {
    const closed = (over: any = {}, settings: any = {}) =>
      base({
        status: 'closed',
        lastPrice: 90,
        lastUsdRate: 1,
        settings: { ...base().settings, strategy: 'LONG', ...settings },
        workingShift: [{ start: 0, end: 86400000 }],
        ...over,
      })

    it('§4.2 spot long, sold: Net is the booked profit', async () => {
      // Sold 1 at 90: balances 190, closing result −10, grid profit 3 beside it.
      const s = await run(
        closed({
          currentBalances: { base: 0, quote: 190 },
          profit: { total: -7, totalUsd: -7.2, freeTotal: 3, freeTotalUsd: 3 },
        }),
      )
      expect(s.value).to.equal(192.8)
      expect(s.valueChange).to.equal(-7.2)
      expect(s.unrealizedPnl).to.equal(0)
      expect(s.totalProfitUsd).to.equal(-7.2)
      expect(s.avgDaily).to.equal(-7.2)
    })

    it('§4.2 spot long, sold, no grid profit: the close counts once', async () => {
      const s = await run(
        closed({
          currentBalances: { base: 0, quote: 190 },
          profit: { total: -10, totalUsd: -10, freeTotal: 0, freeTotalUsd: 0 },
        }),
      )
      expect(s.value).to.equal(190)
      expect(s.valueChange).to.equal(-10)
      expect(s.unrealizedPnl).to.equal(0)
    })

    it('§4.2 spot short, bought back', async () => {
      // Started with 2 base at 100, bought back at 90 and holds 2.2 base.
      const s = await run(
        closed(
          {
            initialBalances: { base: 2, quote: 0 },
            currentBalances: { base: 2.2, quote: 0 },
            profit: { total: 1, totalUsd: 1, freeTotal: 3, freeTotalUsd: 3 },
          },
          { strategy: 'SHORT' },
        ),
      )
      expect(s.value).to.equal(201)
      expect(s.valueChange).to.equal(1)
      expect(s.unrealizedPnl).to.equal(0)
    })

    it('§4.2 profit in base', async () => {
      // 180 quote = 2 base at 90; started with 2 base worth. Grid profit 0.01 base.
      const s = await run(
        closed(
          {
            initialBalances: { base: 0, quote: 200 },
            currentBalances: { base: 0, quote: 200 },
            profit: {
              total: 200 / 90 - 2 + 0.01,
              totalUsd: 0.9,
              freeTotal: 0.01,
              freeTotalUsd: 0.9,
            },
          },
          { profitCurrency: 'base' },
        ),
      )
      expect(s.value).to.equal(200.9)
      expect(s.valueChange).to.equal(0.9)
      expect(s.unrealizedPnl).to.equal(0)
    })

    it('§4.2 spot with inventory still held keeps it unrealized', async () => {
      // 1*90 + 100 + 3 = 193, initial 200: Net −7, booked 3, unrealized −10.
      const s = await run(closed({ currentBalances: { base: 1, quote: 100 } }))
      expect(s.value).to.equal(193)
      expect(s.valueChange).to.equal(-7)
      expect(s.unrealizedPnl).to.equal(-10)
    })

    it('§4.2 a sold grid whose USD booking disagrees keeps its real value', async () => {
      const s = await run(
        closed({
          currentBalances: { base: 0, quote: 190 },
          profit: { total: 3, totalUsd: 40, freeTotal: 3, freeTotalUsd: 3 },
        }),
      )
      expect(s.value).to.equal(193)
      expect(s.valueChange).to.equal(-7)
      expect(s.unrealizedPnl).to.equal(-47)
    })

    it('§4.3 futures: Net is the booked profit, nothing unrealized', async () => {
      const s = await run(
        closed(
          {
            exchange: ExchangeEnum.binanceUsdm,
            position: { side: PositionSide.LONG, qty: 0, price: 0 },
            profit: { total: -5, totalUsd: -5, freeTotal: 2, freeTotalUsd: 2 },
          },
          { futures: true },
        ),
      )
      expect(s.valueChange).to.equal(-5)
      expect(s.unrealizedPnl).to.equal(0)
    })

    it('§4.4 closed within seconds: average daily is 0', async () => {
      const s = await run(closed({ workingShift: [{ start: 0, end: 2000 }] }))
      expect(s.avgDaily).to.equal(0)
      expect(s.avgDailyPerc).to.equal(0)
      expect(s.annualizedReturn).to.equal(0)
    })
  })
})
