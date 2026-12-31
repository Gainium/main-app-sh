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
  misspelledFundsField,
  parseFundsOrderType,
  parseSignalFundsPrice,
  unpricedLimitReason,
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
    // Spec 456 §2.1: `orderType` and `splitCount`, spelled exactly so, are
    // now read by `parseFundsOrderType`; every other spelling is still refused.
    for (const key of [
      'startOrderType',
      'useLimitPrice',
      'baseOrderPrice',
      'limitPrice',
      'order_type',
      'OrderType',
      'LIMIT-PRICE',
      'chasingLimit',
      'split_count',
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

// Spec 456 — `orderType` on the public add / reduce funds endpoints.
describe('parseFundsOrderType', () => {
  const add = (b: Record<string, unknown>) => parseFundsOrderType(b, 'add')
  const reduce = (b: Record<string, unknown>) => parseFundsOrderType(b, 'reduce')

  it('§2.1 the exact keys pass the phase-1 refusal', () => {
    expect(
      unsupportedFundsOrderField({
        qty: '10',
        orderType: 'split',
        splitCount: 3,
        pace: 'twap',
        sliceIntervalSec: 30,
        sliceMode: 'chase',
        repriceSec: 10,
        maxChasePerc: 1,
        timeoutSec: 60,
      }),
    ).to.equal(null)
  })

  it('§2.2 no orderType: no execution, exactly as before (market, or limit at price)', () => {
    expect(add({ qty: '10' })).to.deep.equal({})
    expect(add({ qty: '10', price: '100' })).to.deep.equal({})
    expect(reduce({ qty: '10', price: '100' })).to.deep.equal({})
    expect(parseFundsOrderType(undefined, 'add')).to.deep.equal({})
  })

  it('§2.2 without orderType: splitCount is still refused, the rest still ignored', () => {
    expect(add({ splitCount: 3 }).error).to.match(/"splitCount" needs "orderType": "split"/)
    // Never refused before spec 456, so a call without orderType is unchanged.
    expect(add({ repriceSec: 10, timeoutSec: 5, pace: 'twap' })).to.deep.equal({})
  })

  it('§2.3 market and limit carry no execution; limit needs a price, market refuses one', () => {
    expect(add({ orderType: 'market' })).to.deep.equal({})
    expect(add({ orderType: 'MARKET' })).to.deep.equal({})
    expect(add({ orderType: 'limit', price: '100' })).to.deep.equal({})
    expect(reduce({ orderType: 'limit', price: '100' })).to.deep.equal({})
    expect(add({ orderType: 'limit' }).error).to.match(/needs a "price"/)
    expect(add({ orderType: 'market', price: '100' }).error).to.match(/"price" is only used by "orderType": "limit"/)
  })

  it('§2.4 chasingLimit builds a chase execution, numbers coerced', () => {
    expect(add({ orderType: 'chasingLimit' })).to.deep.equal({
      execution: { mode: 'chase' },
    })
    expect(
      add({ orderType: 'chasinglimit', repriceSec: '15', maxChasePerc: 0.5, timeoutSec: 120 }),
    ).to.deep.equal({
      execution: { mode: 'chase', repriceSec: 15, maxChasePerc: 0.5, timeoutSec: 120 },
    })
  })

  it('§2.5 split maps splitCount to slices and keeps pace / interval / slice mode', () => {
    expect(
      add({
        orderType: 'split',
        splitCount: 4,
        pace: 'twap',
        sliceIntervalSec: 30,
        sliceMode: 'market',
      }),
    ).to.deep.equal({
      execution: {
        mode: 'split',
        slices: 4,
        pace: 'twap',
        sliceIntervalSec: 30,
        sliceMode: 'market',
      },
    })
  })

  it('§2.6 out-of-range and wrong-type values are refused with the API name', () => {
    expect(add({ orderType: 'split', splitCount: 1 }).error).to.equal(
      'Add funds splitCount must be a number between 2 and 50',
    )
    expect(add({ orderType: 'split', splitCount: 2.5 }).error).to.equal(
      'Add funds splitCount must be an integer',
    )
    expect(add({ orderType: 'chasingLimit', repriceSec: 1 }).error).to.match(/repriceSec must be a number between 5 and 600/)
    expect(add({ orderType: 'chasingLimit', repriceSec: 'abc' }).error).to.match(/^Invalid "repriceSec"/)
    expect(add({ orderType: 'split', pace: 'fast' }).error).to.match(/pace must be one of/)
    expect(add({ orderType: 'split', sliceMode: 'limit' }).error).to.match(/"sliceMode" for add funds is "chase" or "market"/)
    expect(add({ orderType: 'teleport' }).error).to.match(/^Invalid "orderType"/)
    expect(add({ orderType: 7 }).error).to.match(/^Invalid "orderType"/)
  })

  it('§2.7 a parameter for another order type, or a price, is refused', () => {
    expect(add({ orderType: 'chasingLimit', splitCount: 3 }).error).to.match(/"splitCount" is not used by "orderType": "chasingLimit"/)
    expect(add({ orderType: 'limit', price: '1', repriceSec: 10 }).error).to.match(/"repriceSec" is not used by "orderType": "limit"/)
    expect(add({ orderType: 'chasingLimit', price: '100' }).error).to.match(/"price" is only used by "orderType": "limit"/)
    expect(add({ orderType: 'split', price: '100' }).error).to.match(/"price" is only used/)
  })

  it('§2.8 reduce funds takes market or limit only, as in the dashboard', () => {
    for (const orderType of ['chasingLimit', 'split']) {
      expect(reduce({ orderType }).error, orderType).to.match(/^Reduce funds is placed at market or as a limit order/)
    }
    expect(reduce({ orderType: 'market' })).to.deep.equal({})
  })
})

describe('limit intent without a price (spec 536)', () => {
  const reason = (key: string, value: unknown = '1') =>
    misspelledFundsField({ [key]: value })

  it('§1.1 refuses a key one edit away, naming what it resembles', () => {
    for (const key of [
      'prcie', // swap
      'pric', // delete
      'pricee', // insert
      'prixe', // replace
      'rpice',
      'Price',
      'PRICE',
      'pr_ice',
    ]) {
      expect(reason(key), key).to.contain(`"${key}", did you mean "price"`)
    }
    for (const key of ['orderTyp', 'order_type', 'ordertype', 'oderType']) {
      expect(reason(key), key).to.contain('did you mean "orderType"')
    }
  })

  it('§2.3 leaves other keys alone', () => {
    for (const key of [
      'price',
      'orderType',
      'note',
      'tpye',
      'symbl',
      'qty',
      'type',
      'asset',
      'symbol',
      'dealId',
      'botId',
      'paperContext',
      'tpPrice',
      'slPrice',
      'repriceSec',
      'pace',
      '',
    ]) {
      expect(reason(key), key).to.equal(null)
    }
    expect(misspelledFundsField(undefined)).to.equal(null)
  })

  it('§1.2 ignores a null value, refuses an empty one', () => {
    expect(reason('prcie', null)).to.equal(null)
    expect(reason('prcie', '')).to.be.a('string')
  })

  it('§1.5 checks every source on its own', () => {
    expect(unpricedLimitReason(undefined, {})).to.equal(null)
    expect(
      unpricedLimitReason({ limitPrice: null }, { limitPrice: '1' }),
    ).to.contain('"limitPrice"')
    expect(unpricedLimitReason({ orderType: ' Market ' })).to.equal(null)
    expect(unpricedLimitReason({ orderType: 'LIMIT' })).to.contain('"price"')
  })
})
