/**
 * Spec `381` §1.1.1 §1.1.2 — the pure fold of under-minimum take-profit
 * ladder orders. Run: `npm test` (mocha).
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { foldUnderMinimumTpOrders } from './multiTpMinValueFold'
import { isUnattributedUnfilledTpCancel } from './canceledTpRestore'

const round = (q: number) => Math.round(q * 1e4) / 1e4
const o = (qty: number, price: number, id: string) => ({ qty, price, id })

describe('foldUnderMinimumTpOrders (spec 381)', () => {
  it('§1.1.1 folds a too-small first order into the next one, which keeps its price', () => {
    const out = foldUnderMinimumTpOrders(
      [o(0.0023, 3655, 'a'), o(0.0045, 3665, 'b')],
      10,
      round,
    )
    expect(out).to.deep.equal([o(0.0068, 3665, 'b')])
  })

  it('§1.1.1 carries through several too-small orders', () => {
    const out = foldUnderMinimumTpOrders(
      [o(1, 3, 'a'), o(1, 4, 'b'), o(1, 5, 'c'), o(4, 5, 'd')],
      10,
      round,
    )
    // a+b = 2 @4 = 8 < 10, +c = 3 @5 = 15
    expect(out).to.deep.equal([o(3, 5, 'c'), o(4, 5, 'd')])
  })

  it('§1.1.1 folds a too-small last order into the previous one', () => {
    const out = foldUnderMinimumTpOrders(
      [o(3, 5, 'a'), o(1, 6, 'b')],
      10,
      round,
    )
    expect(out).to.deep.equal([o(4, 5, 'a')])
  })

  it('§1.1.1 a ladder that folds to one order sends it for the whole quantity', () => {
    const out = foldUnderMinimumTpOrders(
      [o(1, 3, 'a'), o(1, 4, 'b')],
      10,
      round,
    )
    expect(out).to.deep.equal([o(2, 4, 'b')])
  })

  it('§1.1.2 never changes the total quantity', () => {
    const ladder = [o(0.0011, 3600, 'a'), o(0.0027, 3610, 'b'), o(0.0002, 3620, 'c')]
    const out = foldUnderMinimumTpOrders(ladder, 10, round)
    const sum = (l: { qty: number }[]) => round(l.reduce((a, x) => a + x.qty, 0))
    expect(sum(out)).to.equal(sum(ladder))
    out.forEach((x) => expect(x.qty * x.price).to.be.at.least(10))
  })

  it('§1.2.1 §1.2.3 no minimum, one order, or every order clearing it: unchanged', () => {
    const small = [o(0.0023, 3655, 'a'), o(0.0045, 3665, 'b')]
    expect(foldUnderMinimumTpOrders(small, 0, round)).to.equal(small)
    const one = [o(0.001, 3655, 'a')]
    expect(foldUnderMinimumTpOrders(one, 10, round)).to.equal(one)
    const big = [o(1, 20, 'a'), o(1, 30, 'b')]
    expect(foldUnderMinimumTpOrders(big, 10, round)).to.deep.equal(big)
  })
})

describe('isUnattributedUnfilledTpCancel and our own refusals (spec 381 §1.1.3)', () => {
  it('a write-off after a venue refusal is not an external cancel', () => {
    expect(
      isUnattributedUnfilledTpCancel({
        executedQty: '0',
        ownCancel: false,
        refused: true,
        dealId: 'd',
      }),
    ).to.equal(false)
    expect(
      isUnattributedUnfilledTpCancel({
        executedQty: '0',
        ownCancel: false,
        refused: false,
        dealId: 'd',
      }),
    ).to.equal(true)
  })
})
