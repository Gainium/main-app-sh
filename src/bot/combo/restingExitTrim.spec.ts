import { expect } from 'chai'
import { planRestingExitTrim, RestingExit } from './restingExitTrim'

// Main-app spec 048 §3.6 — the pure decision behind the restart trim.
const r = (id: string, price: number, remaining: number, cancellable = true): RestingExit => ({
  id,
  minigridId: 'mg',
  price,
  remaining,
  cancellable,
})
const l = (price: number, qty: number) => ({ minigridId: 'mg', price, qty })
const tol = 1e-8

describe('planRestingExitTrim (spec 048 §3.6)', () => {
  it('within the position: nothing cancelled', () => {
    const p = planRestingExitTrim({
      resting: [r('a', 36.26, 0.18), r('b', 41.7, 0.17)],
      lines: [l(36.26, 0.18), l(41.7, 0.17)],
      pendingQty: 0,
      position: 0.35,
      tolerance: tol,
    })
    expect(p.cancel).to.deep.equal([])
  })
  it('over the position: the oversized order is replaced by its capped line', () => {
    const p = planRestingExitTrim({
      resting: [r('a', 36.26, 0.18), r('b', 41.7, 0.17)],
      lines: [l(36.26, 0.17), l(41.7, 0.17)],
      pendingQty: 0,
      position: 0.34,
      tolerance: tol,
    })
    expect(p.cancel).to.deep.equal([{ id: 'a', line: l(36.26, 0.17) }])
    expect(p.after).to.be.closeTo(0.34, 1e-12)
  })
  it('largest overage first, and stops once the book fits', () => {
    const p = planRestingExitTrim({
      resting: [r('a', 1, 0.2), r('b', 2, 0.5), r('c', 3, 0.3)],
      lines: [l(1, 0.1), l(2, 0.1), l(3, 0.2)],
      pendingQty: 0,
      position: 0.7,
      tolerance: tol,
    })
    expect(p.cancel.map((c) => c.id)).to.deep.equal(['b'])
  })
  it('an order with no line is pulled outright', () => {
    const p = planRestingExitTrim({
      resting: [r('a', 1, 0.2), r('b', 9, 0.2)],
      lines: [l(1, 0.2)],
      pendingQty: 0,
      position: 0.2,
      tolerance: tol,
    })
    expect(p.cancel).to.deep.equal([{ id: 'b', line: undefined }])
  })
  it('pending exits count toward the total', () => {
    const p = planRestingExitTrim({
      resting: [r('a', 1, 0.2)],
      lines: [l(1, 0.1)],
      pendingQty: 0.2,
      position: 0.3,
      tolerance: tol,
    })
    expect(p.cancel.map((c) => c.id)).to.deep.equal(['a'])
  })
  it('a part-filled order is never pulled', () => {
    const p = planRestingExitTrim({
      resting: [r('a', 1, 0.3, false)],
      lines: [l(1, 0.1)],
      pendingQty: 0,
      position: 0.1,
      tolerance: tol,
    })
    expect(p.cancel).to.deep.equal([])
  })
  it('an invalid position cancels nothing', () => {
    const p = planRestingExitTrim({
      resting: [r('a', 1, 0.3)],
      lines: [],
      pendingQty: 0,
      position: NaN,
      tolerance: tol,
    })
    expect(p.cancel).to.deep.equal([])
  })
})
