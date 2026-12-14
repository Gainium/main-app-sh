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
import { accrueStreamFee, withStreamBuilderFee } from './orderFee'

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
})
