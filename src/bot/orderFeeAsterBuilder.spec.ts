process.env.NODE_ENV = 'testing'

/**
 * Aster's user stream reports each trade's commission without the builder
 * fee; `withStreamBuilderFee` adds it back so a free connection's fills book
 * what the account actually paid. Figures are from real fills: a spot buy whose
 * stream fee was 9e-8 BTC while the venue charged 2.5e-7 BTC, and a futures
 * maker fill reported at 0 while the venue charged 0.045 % of notional.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  accrueStreamFee,
  streamBuilderFee,
  withStreamBuilderFee,
} from './orderFee'
import { asterFeeAssetOf } from '../exchange/asterBuilderFee'
import { ExchangeEnum } from '../../types'

describe('withStreamBuilderFee', () => {
  it('adds the spot builder fee in base when the fee is taken in base', () => {
    const out = withStreamBuilderFee(
      {
        commission: '0.00000009',
        commissionAsset: 'BTC',
        lastTradeQuantity: '0.00023',
        priceLastTrade: '45322.75',
      },
      0.0007,
      'BTC',
      'USDT',
    )
    expect(+out!).to.be.closeTo(0.00000025, 2e-9) // venue rounds to 8 dp
  })

  it('turns a futures maker fill reported at 0 into the builder fee in quote', () => {
    const out = withStreamBuilderFee(
      {
        commission: '0',
        commissionAsset: 'USDT',
        lastTradeQuantity: '0.007',
        priceLastTrade: '1375.19',
      },
      0.00045,
      'ETH',
      'USDT',
    )
    expect(+out!).to.be.closeTo(0.00433184, 1e-8)
    // ...and the accrual now books it instead of ignoring a zero.
    const fee = accrueStreamFee(
      {},
      { commission: out, commissionAsset: 'USDT', tradeId: 7 },
    )
    expect(+fee.feePaid!).to.be.closeTo(0.00433184, 1e-8)
    expect(fee.feeAsset).to.equal('USDT')
  })

  it('leaves the report alone without a builder fee', () => {
    const msg = {
      commission: '0.001',
      commissionAsset: 'USDT',
      lastTradeQuantity: '1',
      priceLastTrade: '10',
    }
    expect(withStreamBuilderFee(msg, 0, 'X', 'USDT')).to.equal('0.001')
  })

  it('leaves a fee in a third asset (ASTER fee burn) as reported', () => {
    const msg = {
      commission: '0.02',
      commissionAsset: 'ASTER',
      lastTradeQuantity: '0.007',
      priceLastTrade: '1375.19',
    }
    expect(withStreamBuilderFee(msg, 0.00045, 'ETH', 'USDT')).to.equal('0.02')
  })

  it('leaves a report without trade quantity or price as reported', () => {
    expect(
      withStreamBuilderFee(
        { commission: '0', commissionAsset: 'USDT' },
        0.00045,
        'ETH',
        'USDT',
      ),
    ).to.equal('0')
  })

  // A maker trade the venue charged nothing for comes with no `N` at all.
  const makerNoAsset = {
    commission: '0',
    lastTradeQuantity: '0.007',
    priceLastTrade: '1387.15',
  }

  it('books the futures builder fee on a maker fill that states no fee asset', () => {
    const out = streamBuilderFee(
      makerNoAsset,
      0.00045,
      'ETH',
      'USDT',
      asterFeeAssetOf(ExchangeEnum.asterUsdm, 'BUY', 'ETH', 'USDT'),
    )
    expect(out.commissionAsset).to.equal('USDT')
    expect(+out.commission!).to.be.closeTo(0.00045 * 0.007 * 1387.15, 1e-12)
    const fee = accrueStreamFee({}, { ...out, tradeId: 9 })
    expect(+fee.feePaid!).to.be.closeTo(0.0043696, 1e-7)
    expect(fee.feeAsset).to.equal('USDT')
  })

  it('treats a missing commission like 0 when no asset is stated', () => {
    const { commission, ...noCommission } = makerNoAsset
    void commission
    const out = streamBuilderFee(noCommission, 0.00045, 'ETH', 'USDT', 'USDT')
    expect(+out.commission!).to.be.closeTo(0.0043696, 1e-7)
  })

  it('books the spot builder fee in what the trade receives', () => {
    const buy = streamBuilderFee(
      { lastTradeQuantity: '0.0002', priceLastTrade: '45000' },
      0.0007,
      'BTC',
      'USDT',
      asterFeeAssetOf(ExchangeEnum.aster, 'BUY', 'BTC', 'USDT'),
    )
    expect(buy.commissionAsset).to.equal('BTC')
    expect(+buy.commission!).to.be.closeTo(0.00000014, 1e-12)
    const sell = streamBuilderFee(
      { lastTradeQuantity: '0.0002', priceLastTrade: '45000' },
      0.0007,
      'BTC',
      'USDT',
      asterFeeAssetOf(ExchangeEnum.aster, 'SELL', 'BTC', 'USDT'),
    )
    expect(sell.commissionAsset).to.equal('USDT')
    expect(+sell.commission!).to.be.closeTo(0.0063, 1e-9)
  })

  it('leaves a stated amount without an asset as reported', () => {
    const out = streamBuilderFee(
      { ...makerNoAsset, commission: '0.002' },
      0.00045,
      'ETH',
      'USDT',
      'USDT',
    )
    expect(out).to.deep.equal({
      commission: '0.002',
      commissionAsset: undefined,
    })
  })

  it('adds nothing on a paid connection, even with no asset stated', () => {
    const out = streamBuilderFee(makerNoAsset, 0, 'ETH', 'USDT', 'USDT')
    expect(out.commission).to.equal('0')
    expect(accrueStreamFee({}, { ...out, tradeId: 9 })).to.deep.equal({})
  })

  it('names no default asset off Aster', () => {
    expect(
      asterFeeAssetOf(ExchangeEnum.binance, 'BUY', 'BTC', 'USDT'),
    ).to.equal(undefined)
  })
})
