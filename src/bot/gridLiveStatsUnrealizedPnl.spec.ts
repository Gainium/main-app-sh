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
})
