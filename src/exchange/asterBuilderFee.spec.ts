process.env.NODE_ENV = 'testing'

/**
 * Aster's order reads report the venue fee only; the account also pays the
 * builder fee. One fee field must carry both. Figures are real fills.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { ExchangeEnum } from '../../types'
import {
  asterBuilderFeeRate,
  withAsterBuilderFee,
  withAsterBuilderFees,
} from './asterBuilderFee'

const FUT = 0.00045
const SPOT = 0.0007

describe('Aster builder fee on order answers', () => {
  it('perps taker: venue fee + 0.045 % of notional, in USDT', () => {
    const o = withAsterBuilderFee(
      {
        side: 'BUY',
        executedQty: '0.007',
        cummulativeQuoteQty: '9.71383',
        price: '1387.69',
        feePaid: '0.00388553',
        feeAsset: 'USDT',
      },
      ExchangeEnum.asterUsdm,
      FUT,
    )
    expect(+o.feePaid!).to.be.closeTo(0.00388553 + 0.0043712235, 1e-9)
  })

  it('perps maker reported as 0 books the builder fee', () => {
    const o = withAsterBuilderFee(
      {
        side: 'BUY',
        executedQty: '0.007',
        cummulativeQuoteQty: '9.62633',
        feePaid: '0',
        feeAsset: 'USDT',
      },
      ExchangeEnum.asterUsdm,
      FUT,
    )
    expect(+o.feePaid!).to.be.closeTo(0.00433184, 1e-8)
  })

  it('spot buy: builder fee in base', () => {
    const o = withAsterBuilderFee(
      {
        side: 'BUY',
        executedQty: '0.00023',
        cummulativeQuoteQty: '10.4242325',
        feePaid: '9e-8',
        feeAsset: 'BTC',
      },
      ExchangeEnum.aster,
      SPOT,
    )
    expect(+o.feePaid!).to.be.closeTo(0.00000025, 2e-9)
  })

  it('spot sell: builder fee in quote', () => {
    const o = withAsterBuilderFee(
      {
        side: 'SELL',
        executedQty: '0.00022',
        cummulativeQuoteQty: '10.078772',
        feePaid: '0.00050394',
        feeAsset: 'USDT',
      },
      ExchangeEnum.aster,
      SPOT,
    )
    expect(+o.feePaid!).to.be.closeTo(0.00050394 + 0.0070551404, 1e-9)
  })

  it('leaves ASTER fees, split fees, unfilled and feeless answers alone', () => {
    const base = { side: 'BUY', executedQty: '1', cummulativeQuoteQty: '10' }
    for (const o of [
      { ...base, feePaid: '0.1', feeAsset: 'ASTER' },
      { ...base, feePaid: '0.1', feeAsset: 'USDT', feeBreakdown: [{}] },
      { ...base, executedQty: '0', feePaid: '0', feeAsset: 'USDT' },
      { ...base },
    ]) {
      expect(withAsterBuilderFee(o, ExchangeEnum.asterUsdm, FUT)).to.deep.equal(
        o,
      )
    }
  })

  it('walks BaseReturn wrappers and lists', () => {
    const answer = {
      status: 'OK',
      data: [
        {
          status: 'OK',
          data: {
            side: 'SELL',
            executedQty: '1',
            cummulativeQuoteQty: '100',
            feePaid: '0.04',
            feeAsset: 'USDT',
          },
        },
      ],
    }
    const out = withAsterBuilderFees(answer, ExchangeEnum.asterUsdm, FUT)
    expect(+out.data[0].data.feePaid).to.be.closeTo(0.085, 1e-12)
  })

  it('rate only for Aster legs on builder-fee connections', () => {
    expect(asterBuilderFeeRate(ExchangeEnum.asterUsdm, true)).to.equal(FUT)
    expect(asterBuilderFeeRate(ExchangeEnum.aster, true)).to.equal(SPOT)
    expect(asterBuilderFeeRate(ExchangeEnum.aster, false)).to.equal(0)
    expect(asterBuilderFeeRate(ExchangeEnum.hyperliquidLinear, true)).to.equal(
      0,
    )
  })
})
