process.env.NODE_ENV = 'testing'

/**
 * The pooled-collateral widening the funds checks apply once their per-asset
 * figure has come up short (exchange-connector spec 028).
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { BotMarginTypeEnum, ExchangeEnum, StatusEnum } from '../../types'
import MainBot from './main'
import {
  poolCoversQuote,
  poolSizesPercentOrders,
  widenByPool,
} from './pooledMargin'

describe('pooled margin — widenByPool (exchange-connector spec 028)', () => {
  it('linear: a USD pool is used as is', () => {
    expect(widenByPool(0, 50, false)).to.equal(50)
  })

  it('COIN-M: a USDT-funded pool covers an inverse order, counted in the coin', () => {
    // 100 USD of pooled collateral, DOGE at 0.25: 400 DOGE of margin.
    expect(widenByPool(0, 100, true, 0.25)).to.equal(400)
  })

  it('COIN-M: no usable price leaves the per-coin figure alone', () => {
    expect(widenByPool(3, 100, true)).to.equal(3)
    expect(widenByPool(3, 100, true, 0)).to.equal(3)
    expect(widenByPool(3, 100, true, NaN)).to.equal(3)
  })

  it('never shrinks what the per-asset check already found', () => {
    expect(widenByPool(500, 100, true, 0.25)).to.equal(500)
    expect(widenByPool(80, 50, false)).to.equal(80)
  })

  it('an empty or unreadable pool widens nothing', () => {
    expect(widenByPool(2, 0, true, 0.25)).to.equal(2)
    expect(widenByPool(2, NaN, false)).to.equal(2)
  })

  it('the USD pool covers USD and USDC quotes, not USDT by default', () => {
    expect(poolCoversQuote('USD')).to.equal(true)
    expect(poolCoversQuote('USDC')).to.equal(true)
    expect(poolCoversQuote('USDT')).to.equal(false)
    expect(poolCoversQuote('EUR')).to.equal(false)
    expect(poolCoversQuote('BTC')).to.equal(false)
  })

  it('USDT is covered on Binance USDⓈ-M only (Multi-Assets mode)', () => {
    expect(poolCoversQuote('USDT', ExchangeEnum.binanceUsdm)).to.equal(true)
    expect(poolCoversQuote('USDT', ExchangeEnum.bitgetUsdm)).to.equal(false)
    expect(poolCoversQuote('USDT', ExchangeEnum.okxLinear)).to.equal(false)
    expect(poolCoversQuote('USDT', ExchangeEnum.binanceCoinm)).to.equal(false)
    expect(poolCoversQuote('EUR', ExchangeEnum.binanceUsdm)).to.equal(false)
  })
})

describe('Bybit cross margin: other collateral funds USDT contracts (spec 518)', () => {
  const { bybitUsdm, bybitCoinm, bybit, binanceUsdm } = ExchangeEnum
  const { cross, isolated, inherit } = BotMarginTypeEnum

  /** The real methods on a bare instance: BTC-only account, `pool` USD free. */
  const bot = (
    o: { marginType?: BotMarginTypeEnum; pool?: number | null } = {},
  ) => {
    const b = Object.create(MainBot.prototype) as any
    const notices: string[] = []
    let asked = 0
    b.data = {
      exchange: bybitUsdm,
      settings: { futures: true, marginType: o.marginType ?? cross },
    }
    b.exchange = {
      getMarginAvailableUsd: async () => {
        asked++
        return { status: StatusEnum.ok, data: o.pool ?? null }
      },
    }
    b.postUserNotice = async (m: string) => {
      notices.push(m)
    }
    return { b, notices, asked: () => asked }
  }

  it('§3.1 cross and inherit are covered for USDT and USDC', () => {
    for (const m of [cross, inherit, undefined]) {
      expect(poolCoversQuote('USDT', bybitUsdm, m)).to.equal(true)
      expect(poolCoversQuote('USDC', bybitUsdm, m)).to.equal(true)
    }
    expect(poolCoversQuote('USDT', bybitCoinm, cross)).to.equal(false)
    expect(poolCoversQuote('USDT', bybit, cross)).to.equal(false)
  })

  it('§3.1 a 5 USDT margin with 0 USDT held is covered by the pool', async () => {
    const { b } = bot({ pool: 209.5 })
    expect(await b.pooledMarginOrKeep('USDT', 0, 0.16)).to.equal(209.5)
  })

  it('§3.2 an isolated bot keeps the USDT rule and never asks the venue', async () => {
    const { b, asked } = bot({ marginType: isolated, pool: 209.5 })
    expect(await b.pooledMarginOrKeep('USDT', 0, 0.16)).to.equal(0)
    expect(await b.spendableForNotEnoughBalance('USDT', 0)).to.equal(0)
    expect(asked()).to.equal(0)
  })

  it('§3.2 an isolated bot on another venue is unchanged', () => {
    expect(poolCoversQuote('USDT', binanceUsdm, isolated)).to.equal(true)
  })

  it('§3.3 no pool, or an empty one, keeps the USDT figure', async () => {
    expect(await bot({ pool: null }).b.pooledMarginOrKeep('USDT', 2)).to.equal(
      2,
    )
    expect(await bot({ pool: 0 }).b.pooledMarginOrKeep('USDT', 2)).to.equal(2)
  })

  it('§3.4 percent-of-balance orders are still sized from the USDT held', async () => {
    const { b, asked } = bot({ pool: 209.5 })
    const held = { asset: 'USDT', free: 10, locked: 0 }
    expect(await b.withPooledCollateral('USDT', 'USDT', held, 1)).to.equal(held)
    expect(await b.withPooledCollateral('USDT', 'USDT', undefined, 1)).to.equal(
      undefined,
    )
    expect(asked()).to.equal(0)
    expect(poolSizesPercentOrders(binanceUsdm)).to.equal(true)
  })

  it('§3.5 one notice a day, and only when USDT does not cover the order', () => {
    const { b, notices } = bot()
    b.noteCollateralFunded('USDT', 5, 5)
    expect(notices).to.have.length(0)
    b.noteCollateralFunded('USDT', 5, 0)
    b.noteCollateralFunded('USDT', 5, 0)
    expect(notices).to.have.length(1)
    expect(notices[0]).to.contain('borrowed USDT')
  })

  it('§3.5 no notice on another venue', () => {
    const { b, notices } = bot()
    b.data.exchange = binanceUsdm
    b.noteCollateralFunded('USDT', 5, 0)
    expect(notices).to.have.length(0)
  })
})
