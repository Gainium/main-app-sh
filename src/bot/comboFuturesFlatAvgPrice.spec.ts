process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec `453.combo-futures-flat-grid-close-keeps-avg-price`.
 *
 * Drives the REAL futures branch of `comboHelper.avgPrice` (and the REAL
 * `MainBot.calculateAbstractPosition` it folds through) over the fills of a
 * futures combo deal whose base-minigrid grid SELLs took the whole position
 * back to flat: one MARKET BUY 0.18 at 58.85, then two reduce-only grid SELLs
 * of 0.09 each.
 *
 * Before the fix the replay returned price 0 on the flat position, and the
 * grid-fill booking (which only keeps the stored average on NaN) wrote that 0
 * over the deal's entry price just before the deal closed.
 *
 * Fixture ids are synthetic — this file is public. Nothing here opens a
 * connection, places or cancels anything.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { TypeOrderEnum } from '../../types'
import { MathHelper } from '../utils/math'

const DEAL_ID = '000000000000000000000d53'
const BOT_ID = '000000000000000000000b53'
const SYMBOL = 'SOLUSDT'

let Helper: any
let MainBot: any

const filled = (
  id: string,
  typeOrder: TypeOrderEnum,
  side: 'BUY' | 'SELL',
  price: number,
  qty: number,
  updateTime: number,
) =>
  ({
    clientOrderId: id,
    dealId: DEAL_ID,
    botId: BOT_ID,
    symbol: SYMBOL,
    status: 'FILLED',
    typeOrder,
    side,
    price: `${price}`,
    origQty: `${qty}`,
    executedQty: `${qty}`,
    updateTime,
  }) as any

const ENTRY = filled('CMB-BO-1', TypeOrderEnum.dealStart, 'BUY', 58.85, 0.18, 1)
const SELL_1 = filled('CMB-GR-1', TypeOrderEnum.dealGrid, 'SELL', 59.24, 0.09, 2)
const SELL_2 = filled('CMB-GR-2', TypeOrderEnum.dealGrid, 'SELL', 59.54, 0.09, 3)

const buildBot = (orders: any[]) => {
  class TestBot extends (Helper as any) {
    math = new MathHelper()
    get isLong() {
      return true
    }
    get futures() {
      return true
    }
    get coinm() {
      return false
    }
    get isBitget() {
      return false
    }
    calculateAbstractPosition(...a: any[]) {
      return MainBot.prototype.calculateAbstractPosition.apply(this, a)
    }
    baseAssetPrecision(s: string) {
      return MainBot.prototype.baseAssetPrecision.call(this, s)
    }
    async getExchangeInfo() {
      return {
        pair: SYMBOL,
        priceAssetPrecision: 2,
        baseAsset: { minAmount: 0.01, step: 0.01, name: 'SOL' },
        quoteAsset: { minAmount: 5, step: 0.01, name: 'USDT' },
      }
    }
    getOrdersByStatusAndDealId({ dealId }: { dealId?: string }) {
      return dealId === DEAL_ID ? orders : []
    }
    getDeal() {
      return undefined
    }
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    handleErrors() {}
  }
  return new (TestBot as any)()
}

describe('futures combo deal flattened by grid sells keeps its avg price (spec 453)', () => {
  before(function () {
    this.timeout(240000)
    const req = createRequire(__filename)
    Helper = req('./comboHelper').default()
    MainBot = req('./main').default
  })

  it('§2.1 open position: the replay returns the entry price', async () => {
    const bot = buildBot([ENTRY])
    const avgs = await bot.avgPrice(DEAL_ID, DEAL_ID)
    expect(avgs.real).to.equal(58.85)
  })

  it('§2.2 partly reduced: a reduce keeps the entry price', async () => {
    const bot = buildBot([ENTRY, SELL_1])
    const avgs = await bot.avgPrice(DEAL_ID, DEAL_ID)
    expect(avgs.real).to.equal(58.85)
  })

  it('§2.3 flat: the replay reports no average (NaN), never 0', async () => {
    const bot = buildBot([ENTRY, SELL_1, SELL_2])
    const avgs = await bot.avgPrice(DEAL_ID, DEAL_ID)
    expect(avgs.real, 'real').to.be.NaN
    expect(avgs.display, 'display').to.be.NaN
  })

  it('§2.4 the grid-fill booking keeps the stored entry price on a flat replay', async () => {
    const bot = buildBot([ENTRY, SELL_1, SELL_2])
    const stored = 58.85
    // The booking expression in updateMinigrid (comboHelper, grid-fill).
    const avgs = await bot.avgPrice(DEAL_ID, DEAL_ID)
    const booked = isNaN(avgs.real) ? stored : avgs.real
    expect(booked).to.equal(58.85)
  })

  it('§2.5 the liquidation as-of average still treats flat as "none"', async () => {
    const bot = buildBot([ENTRY, SELL_1, SELL_2])
    const avg = await bot.foldedAvgAsOf(DEAL_ID, 10)
    expect(Number.isFinite(avg) && avg > 0).to.equal(false)
  })
})
