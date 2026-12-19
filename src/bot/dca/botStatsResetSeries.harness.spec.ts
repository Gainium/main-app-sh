process.env.NODE_ENV = 'testing'

/**
 * End-to-end check for spec
 * `013.sizing-edit-wipes-the-equity-chart` §1.1.1 — the preserved series and
 * its baseline.
 *
 * Drives the REAL `dcaHelper.updateEquityStats` — not a reimplementation — over
 * the document `statsAfterReset` writes when an order-sizing edit resets a
 * bot's stats, so what the next tick appends to the preserved series is
 * measured rather than argued. Built by `Object.create`-ing the prototype, as
 * `buyAndHoldEquityStats.harness.ts` does: no stack, DB, Redis or exchange
 * connection.
 *
 * Why this exists. `stats.chart` is not a standalone record. The writer stores
 * `equity` as `startBalance.usd + the bot's profit`, seeds `realizedProfit` at
 * `startBalance.usd`, and prices `buyAndHold` off
 * `ratios.buyAndHold.startPrice`; the dashboard drawer subtracts
 * `startBalance.usd` back out to recover the real realized profit. And
 * `startBalance` is itself sizing-derived — `usage.max` (× maxNumberOfOpenDeals
 * in `botUpdateStats`) — so it is precisely what a sizing edit moves. Carrying
 * the points across such an edit while letting the engine re-seed the baseline
 * therefore steps the equity line by the whole difference between the two
 * balances, which is case B below.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import createDCABotHelper from '../dcaHelper'
import MainBot from '../main'
import {
  capitalAfterCurrencyChange,
  statsAfterProfitCurrencyChange,
  statsAfterReset,
} from './botStatsReset'
import { ExchangeEnum } from '../../../types'
import type { BotStats } from '../../../types'

const DAY = 24 * 60 * 60 * 1000

/** Yesterday-midnight, the timestamp `updateEquityStats` writes its point at. */
const pointTime = () => {
  const t = new Date()
  t.setHours(0, 0, 0, 0)
  t.setDate(t.getDate() - 1)
  return +t
}

/**
 * A bot mid-life under the OLD sizing: base order 50, so `usage.max.quote` is
 * 1000, and a three-day series denominated against it.
 */
const OLD_BALANCE = 1000
/** The same bot after "Base order size: 50 -> 150" — the reporter's edit. */
const NEW_BALANCE = 3000
/** Realized PnL the bot has booked over its life, on the bot doc (not stats). */
const PROFIT = 42

const livedInStats = (): BotStats => {
  const stats: any = {
    numerical: {
      general: { startBalance: { usd: OLD_BALANCE, asset: OLD_BALANCE } },
      ratios: {
        buyAndHold: {
          symbol: 'ETHUSDT',
          startPrice: 2500,
          result: 20,
          perc: 0.02,
        },
      },
      loss: {
        seriesEquity: { value: 0, min: 0, max: 0, perc: 0 },
        maxEquityDrawdown: { usd: 0 },
        maxEquityDrawdownPerc: 0,
      },
    },
    chart: [
      {
        time: pointTime() - 3 * DAY,
        equity: OLD_BALANCE,
        buyAndHold: OLD_BALANCE,
        realizedProfit: OLD_BALANCE,
      },
      {
        time: pointTime() - 2 * DAY,
        equity: OLD_BALANCE + 30,
        buyAndHold: OLD_BALANCE + 10,
        realizedProfit: OLD_BALANCE + 20,
      },
    ],
  }
  return stats as BotStats
}

/**
 * One `updateEquityStats` tick over `stats`, with the bot already carrying the
 * NEW sizing's usage — i.e. the first tick after the settings change.
 */
async function tick(
  stats: BotStats | null,
  profit = { total: PROFIT, totalUsd: PROFIT },
  { base = false, long = true, resetAt = 0 } = {},
) {
  const Helper: any = createDCABotHelper(MainBot as any)
  const bot: any = Object.create(Helper.prototype)

  bot.botId = 'bot-778'
  bot.userId = 'user-778'
  bot.botType = 'dca'
  bot.equityTimer = null
  bot.data = {
    exchange: ExchangeEnum.binance,
    paperContext: false,
    status: 'open',
    settings: { pair: ['ETHUSDT'], useMulti: false },
    // The edit tripled the ladder, so the balance a re-seed would measure is
    // three times the one the preserved series is drawn against.
    usage: { max: { quote: NEW_BALANCE, base: 0 } },
    profit,
    stats,
    symbolStats: [],
    ignoreStats: false,
    workingShift: [{ start: Date.now() - 30 * DAY }],
  }
  for (const [k, v] of [
    ['futures', false],
    ['coinm', false],
    ['isLong', long],
  ] as const) {
    Object.defineProperty(bot, k, { value: v, configurable: true })
  }

  bot.startMethod = () => 'x'
  bot.endMethod = () => undefined
  bot.handleLog = () => undefined
  bot.handleWarn = () => undefined
  bot.setEquityTimer = () => undefined
  bot.updateData = async () => undefined
  bot.emit = () => undefined
  bot.getAggregatedSettings = async () => bot.data.settings
  bot.getOpenDeals = () => []
  bot.profitBase = async () => base
  bot.getLeverageMultipler = async () => 1
  bot.getUsdRate = async (_: string, asset = 'quote') =>
    asset === 'base' ? 3000 : 1
  bot.db = {
    readData: async () => ({ data: { result: { resetStatsAfter: resetAt } } }),
  }
  bot.getExchangeInfo = async (s: string) => ({
    pair: s,
    priceAssetPrecision: 4,
  })
  bot.getLatestPrice = async () => 3000
  bot.getEmptyStats = () => ({ stats: livedInStats(), symbolStats: [] })

  await bot.updateEquityStats(bot.botId)

  const written = bot.data.stats
  const appended = written.chart.find((c: any) => c.time === pointTime())
  return {
    startBalanceUsd: written.numerical.general.startBalance.usd,
    points: written.chart.length,
    appended,
    chart: written.chart,
    benchmark: written.numerical.ratios.buyAndHold,
    // What the dashboard drawer plots as "Realized Profit": the stored series
    // minus the offset it reads off the SAME stats object.
    realizedProfitShown:
      appended.realizedProfit - written.numerical.general.startBalance.usd,
  }
}

describe('§1.1.1 the reset keeps the series AND the baseline it is drawn against', () => {
  it('A. with the baseline carried across, the next tick continues the series', async () => {
    const preserved = statsAfterReset(livedInStats())
    expect(preserved, 'a sizing edit must preserve the series').to.not.be.null

    const after = await tick(preserved)

    // No re-seed: `updateEquityStats` only seeds when `startBalance.asset` is
    // falsy, so the preserved baseline stands.
    expect(after.startBalanceUsd).to.equal(OLD_BALANCE)
    expect(after.points).to.equal(3)
    // equity = startBalance + the bot's profit, i.e. the level the last
    // preserved point sat at plus what has been booked since. No step.
    expect(after.appended.equity).to.equal(OLD_BALANCE + PROFIT)
    // And the realized-profit series still pairs with its offset, so the
    // drawer recovers the real amount rather than an account-sized number.
    expect(after.realizedProfitShown).to.equal(20)
  })

  it('B. carrying the points WITHOUT the baseline steps the equity line', async () => {
    // The trap this spec exists for: the same preserved series, with the
    // baseline left zeroed for the engine to re-measure under the new sizing.
    const chartOnly = statsAfterReset(livedInStats()) as BotStats
    chartOnly.numerical.general.startBalance = { usd: 0, asset: 0 }
    chartOnly.numerical.ratios.buyAndHold.startPrice = 0

    const after = await tick(chartOnly)

    expect(after.startBalanceUsd).to.equal(NEW_BALANCE)
    // A 3x cliff between the last preserved point and the next one, on a series
    // whose whole purpose is to show how the bot's equity moved.
    expect(after.appended.equity).to.equal(NEW_BALANCE + PROFIT)
    expect(
      after.appended.equity - (OLD_BALANCE + 30),
      'the step the baseline pairing exists to avoid',
    ).to.equal(NEW_BALANCE + PROFIT - (OLD_BALANCE + 30))
    // …and the drawer now subtracts the new balance from a series still seeded
    // at the old one (the point carries the previous realized profit forward),
    // so "Realized Profit" reads as a large negative amount for good: +20
    // becomes -1980.
    expect(after.realizedProfitShown).to.equal(OLD_BALANCE + 20 - NEW_BALANCE)
    expect(after.realizedProfitShown).to.be.lessThan(-1000)
  })

  it('C. after a switch from base to quote the equity line has no step', async () => {
    // Earned 0.02 ETH (60 USD) while taking profit in base. The total is still
    // that 0.02, and read as quote it would be worth two cents.
    const previous = livedInStats()
    previous.numerical.general.startBalance = { usd: OLD_BALANCE, asset: 0.4 }
    const after = await tick(
      statsAfterProfitCurrencyChange(previous, {
        to: 'quote',
        long: true,
        futures: false,
      }),
      { total: 0.02, totalUsd: 60 },
    )
    expect(after.startBalanceUsd).to.equal(OLD_BALANCE)
    expect(after.points).to.equal(3)
    expect(after.appended.equity).to.equal(OLD_BALANCE + 60)
    expect(after.realizedProfitShown).to.equal(20)
  })

  it('C2. a short keeps its capital valued in coins, whichever way it switches', async () => {
    // 0.4 ETH of capital taken at 2500, now at 2000: worth 800, not 1000.
    const previous = livedInStats()
    previous.numerical.general.startBalance = { usd: OLD_BALANCE, asset: 0.4 }
    const short = { long: false, futures: false }
    const quote = statsAfterProfitCurrencyChange(previous, {
      to: 'quote',
      ...short,
    })
    const back = statsAfterProfitCurrencyChange(quote, { to: 'base', ...short })
    expect(
      capitalAfterCurrencyChange(quote.numerical, false, false, 2000),
    ).to.be.closeTo(800, 1e-9)
    expect(
      capitalAfterCurrencyChange(back.numerical, false, true, 2000),
    ).to.be.closeTo(800, 1e-9)
  })

  // 0.4 ETH taken at 2500 (1000 USD). At 2700 it was worth 1080, which counting
  // the price twice wrote as 1166.4. Now 3000: 1200, not 1440.
  const tookProfitInBase = () => {
    const stats = livedInStats()
    stats.numerical.general.startBalance = { usd: OLD_BALANCE, asset: 0.4 }
    stats.chart[1].buyAndHold = 1166.4
    return stats
  }

  it('E. buy & hold of a bot taking profit in base counts the price once', async () => {
    const after = await tick(tookProfitInBase(), undefined, { base: true })
    expect(after.appended.buyAndHold).to.be.closeTo(1200, 1e-6)
    expect(after.benchmark.result).to.be.closeTo(200, 1e-6)
    expect(after.benchmark.perc).to.be.closeTo(0.2, 1e-9)
    expect(after.chart[0].buyAndHold).to.be.closeTo(1000, 1e-6)
    expect(after.chart[1].buyAndHold).to.be.closeTo(1080, 1e-6)
  })

  it('F. the points already there are corrected once', async () => {
    const stats = tookProfitInBase()
    await tick(stats, undefined, { base: true })
    const again = await tick(stats, undefined, { base: true })
    expect(again.chart[1].buyAndHold).to.be.closeTo(1080, 1e-6)
    expect(
      statsAfterReset(stats)?.numerical.ratios.buyAndHold.corrected,
      'a later settings edit must not correct them again',
    ).to.equal(true)
  })

  it('G. a series from before a switch to quote is corrected too', async () => {
    for (const long of [true, false]) {
      const switched = statsAfterProfitCurrencyChange(tookProfitInBase(), {
        to: 'quote',
        long,
        futures: false,
      })
      const after = await tick(switched, undefined, {
        long,
        resetAt: Date.now(),
      })
      expect(after.chart[1].buyAndHold).to.be.closeTo(1080, 1e-6)
      expect(after.appended.buyAndHold).to.be.closeTo(1200, 1e-6)
    }
  })

  it('H. a bot taking profit in quote keeps its points', async () => {
    const after = await tick(livedInStats())
    expect(after.chart[1].buyAndHold).to.equal(OLD_BALANCE + 10)
    expect(after.appended.buyAndHold).to.be.closeTo(1200, 1e-6)
  })

  it('D. a deal opened before the reset still reaches the series', async () => {
    const Helper: any = createDCABotHelper(MainBot as any)
    const bot: any = Object.create(Helper.prototype)
    const writes: any[] = []
    bot.botId = 'bot-778'
    bot.data = { settings: {}, stats: statsAfterReset(livedInStats()) }
    bot.shouldProceed = () => true
    bot.startMethod = () => 'x'
    bot.endMethod = () => undefined
    bot.handleLog = () => undefined
    bot.isMergedAway = async () => false
    bot.db = {
      readData: async () => ({ data: { result: { resetStatsAfter: 2000 } } }),
    }
    bot.updateData = (d: any) => writes.push(d)
    bot.emit = () => undefined
    await bot.botUpdateStats('bot-778', {
      deal: {
        createTime: 1000,
        closeTime: pointTime() + DAY + 1,
        profit: { total: 0.002, totalUsd: 5 },
      },
    })
    expect(writes).to.have.length(1)
    const { chart, numerical } = writes[0].stats
    expect(chart).to.have.length(3)
    expect(chart[2].realizedProfit).to.equal(OLD_BALANCE + 25)
    expect(numerical.deals).to.deep.equal({ profit: 0, loss: 0 })
  })
})
