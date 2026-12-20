process.env.NODE_ENV = 'testing'

/**
 * `addFunds` / `reduceFunds` webhook `price`: a resting limit order instead of
 * a market order.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  parseSignalFundsPrice,
  unsupportedFundsOrderField,
} from './signalFundsPrice'

describe('parseSignalFundsPrice', () => {
  it('no price → market order, no symbol needed', () => {
    expect(parseSignalFundsPrice({ action: 'addFunds' })).to.deep.equal({
      needsSymbol: false,
    })
    expect(parseSignalFundsPrice({ price: null })).to.deep.equal({
      needsSymbol: false,
    })
  })

  it('accepts numbers and numeric strings', () => {
    expect(
      parseSignalFundsPrice({ price: 61234.5, symbol: 'BTCUSDT' }),
    ).to.deep.equal({
      price: '61234.5',
      needsSymbol: false,
    })
    expect(
      parseSignalFundsPrice({ price: ' 0.0123 ', symbol: 'X' }).price,
    ).to.equal('0.0123')
  })

  it('flags a missing symbol so multi-pair bots can refuse', () => {
    expect(parseSignalFundsPrice({ price: '10' }).needsSymbol).to.equal(true)
    expect(
      parseSignalFundsPrice({ price: '10', symbol: ' ' }).needsSymbol,
    ).to.equal(true)
  })

  it('rejects a price that rendered empty, NaN, zero or negative', () => {
    for (const price of ['', '{{close}}', 'NaN', 0, '-5', {}, true]) {
      const r = parseSignalFundsPrice({ price })
      expect(r.error, JSON.stringify(price)).to.match(/^Invalid "price"/)
      expect(r.price).to.equal(undefined)
    }
  })
})

// Spec 455 — public API add / reduce funds refuse order-intent fields they
// would otherwise ignore (and fill at market).
describe('unsupportedFundsOrderField', () => {
  it('§2.1 refuses the order-type / limit fields a caller sends meaning a limit', () => {
    for (const key of [
      'orderType',
      'startOrderType',
      'useLimitPrice',
      'baseOrderPrice',
      'limitPrice',
      'order_type',
      'LIMIT-PRICE',
      'chasingLimit',
      'splitCount',
    ]) {
      const r = unsupportedFundsOrderField({ qty: '10', [key]: 'LIMIT' })
      expect(r, key).to.be.a('string')
      expect(r).to.contain(`"${key}"`)
      expect(r).to.contain('nothing was placed')
    }
  })

  it('§2.2 accepts the supported body, with or without price', () => {
    expect(
      unsupportedFundsOrderField({
        qty: '10',
        type: 'fixed',
        asset: 'quote',
        symbol: 'BTC_USDT',
        price: '60000',
      }),
    ).to.equal(null)
    expect(unsupportedFundsOrderField({ qty: '10' })).to.equal(null)
    expect(unsupportedFundsOrderField(undefined)).to.equal(null)
  })

  it('§2.3 keeps ignoring harmless extra keys (no breaking change)', () => {
    expect(
      unsupportedFundsOrderField({ qty: '10', dealId: 'x', note: 'hi' }),
    ).to.equal(null)
  })
})
