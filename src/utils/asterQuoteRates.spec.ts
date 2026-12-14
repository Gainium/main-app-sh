process.env.NODE_ENV = 'testing'

/**
 * Aster perpetuals are quoted in USDT, USD1, USDC and U. Balances, P&L and
 * snapshots value each quote coin in USD through `findUSDRate` over the
 * venue's own price table, so each needs a route there:
 *  - USD1: its own USD1USDT market;
 *  - USDC and U: no X/USDT market, so through BTC (BTCUSDC, BTCU) × BTCUSDT.
 *
 * Prices are the shape `getAllPrices` returns for asterUsdm (mainnet ticker
 * names). Run: `npm test`.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import type { Prices } from '../../types'
import utils from './index'

const { findUSDRate } = utils

const venue: Prices = [
  { pair: 'BTCUSDT', price: 100_000, exchange: 'asterUsdm' },
  { pair: 'USD1USDT', price: 0.9991, exchange: 'asterUsdm' },
  { pair: 'BTCUSD1', price: 100_090, exchange: 'asterUsdm' },
  { pair: 'BTCUSDC', price: 99_980, exchange: 'asterUsdm' },
  { pair: 'BTCU', price: 100_020, exchange: 'asterUsdm' },
  { pair: 'ASTERUSDT', price: 1.2, exchange: 'asterUsdm' },
]
const usdt: Prices = [{ pair: 'USDTZUSD', price: 1, exchange: 'all' }]
const rates = [...venue, ...usdt]

describe('Aster quote coins have a USD rate', () => {
  it('USDT is 1', () => {
    expect(findUSDRate('USDT', rates, 'asterUsdm')).to.equal(1)
  })

  it('USD1 through its own USDT market', () => {
    expect(findUSDRate('USD1', rates, 'asterUsdm')).to.be.closeTo(0.9991, 1e-9)
  })

  it('USDC and U through BTC', () => {
    expect(findUSDRate('USDC', rates, 'asterUsdm')).to.be.closeTo(
      100_000 / 99_980,
      1e-9,
    )
    expect(findUSDRate('U', rates, 'asterUsdm')).to.be.closeTo(
      100_000 / 100_020,
      1e-9,
    )
  })

  it('the ASTER fee token through its USDT perpetual', () => {
    expect(findUSDRate('ASTER', rates, 'asterUsdm')).to.be.closeTo(1.2, 1e-9)
  })

  it('reads only the venue’s own prices', () => {
    const other: Prices = [
      { pair: 'BTCUSDT', price: 1, exchange: 'binanceUsdm' },
      { pair: 'BTCU', price: 1, exchange: 'binanceUsdm' },
      ...usdt,
    ]
    expect(findUSDRate('U', other, 'asterUsdm')).to.equal(0)
  })
})

describe('Aster spot quote coins have a USD rate', () => {
  // Spot is quoted in USDT (all of testnet's ordinary pairs); a USD1 market
  // routes through USD1USDT as on perps. Only spot's own table is read.
  const spot: Prices = [
    { pair: 'BTCUSDT', price: 100_000, exchange: 'aster' },
    { pair: 'USD1USDT', price: 0.9991, exchange: 'aster' },
    { pair: 'ASTERUSDT', price: 1.2, exchange: 'aster' },
  ]
  const spotRates = [...spot, ...usdt]

  it('USDT is 1, USD1 through its own USDT market', () => {
    expect(findUSDRate('USDT', spotRates, 'aster')).to.equal(1)
    expect(findUSDRate('USD1', spotRates, 'aster')).to.be.closeTo(0.9991, 1e-9)
  })

  it('the ASTER fee token through its spot USDT market', () => {
    expect(findUSDRate('ASTER', spotRates, 'aster')).to.be.closeTo(1.2, 1e-9)
  })

  it('never reads the perps table for spot', () => {
    expect(findUSDRate('ASTER', venue.concat(usdt), 'aster')).to.equal(0)
  })
})
