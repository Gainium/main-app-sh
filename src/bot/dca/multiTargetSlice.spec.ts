import { describe, it } from 'mocha'
import { expect } from 'chai'
import { settleTargetSlice, targetsCloseAll } from './multiTargetSlice'

/**
 * A close split over several targets adds up to the close it was cut from:
 * no lot left without an order, none sold that the deal does not hold.
 */
describe('settleTargetSlice', () => {
  const lot1 = { price: 0.0106, minQty: 1, minQuote: 5, step: 1 }

  it('gives the last target the lot that rounding left over', () => {
    // 20273 at 50 % / 50 %: each half rounds down to 10136.
    const first = settleTargetSlice({
      ...lot1,
      qty: 10136,
      restQty: 20273,
      last: false,
    })
    expect(first).to.deep.equal({
      qty: 10136,
      fits: true,
      restQty: 10137,
      end: false,
    })
    const second = settleTargetSlice({
      ...lot1,
      qty: 10136,
      restQty: first.restQty,
      last: true,
    })
    expect(second.qty).to.equal(10137)
    expect(second.end).to.equal(true)
  })

  it('does so when the left over lot is worth more than the minimum', () => {
    const s = settleTargetSlice({
      qty: 0.001,
      restQty: 0.002,
      price: 52000,
      minQty: 0.001,
      minQuote: 5,
      step: 0.001,
      last: true,
    })
    expect(s.qty).to.equal(0.002)
  })

  it('leaves the rest alone when the targets do not close everything', () => {
    const s = settleTargetSlice({
      ...lot1,
      qty: 10000,
      restQty: 20000,
      last: false,
    })
    expect(s.qty).to.equal(10000)
    expect(s.restQty).to.equal(10000)
    expect(targetsCloseAll([{ amount: '25' }, { amount: '25' }])).to.equal(
      false,
    )
    expect(
      targetsCloseAll([
        { amount: '33.33' },
        { amount: '33.33' },
        { amount: '33.33' },
      ]),
    ).to.equal(true)
  })

  it('never closes more than is left when the minimum raised the slice', () => {
    const s = settleTargetSlice({
      qty: 0.05,
      restQty: 0.01,
      price: 102,
      minQty: 0.01,
      minQuote: 5,
      step: 0.01,
      last: true,
    })
    expect(s).to.deep.equal({ qty: 0.01, fits: false, restQty: 0, end: true })
  })
})
