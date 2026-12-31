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

describe('planRestingExitTrim with holdings by the fills (spec 632 §4.7)', () => {
  const own = (held?: number, isLong = true) => ({
    holdings: new Map(held === undefined ? [] : [['mg', held]]),
    step: 0.01,
    isLong,
  })
  const plan = (
    resting: RestingExit[],
    lines: ReturnType<typeof l>[],
    o: Partial<Parameters<typeof planRestingExitTrim>[0]>,
  ) =>
    planRestingExitTrim({
      resting,
      lines,
      pendingQty: 0,
      position: 10,
      tolerance: tol,
      ...o,
    }).cancel

  it('an exit resting short of its line is replaced at the line size', () => {
    expect(
      plan([r('a', 1, 0.1)], [l(1, 0.2)], { own: own(0.2) }),
    ).to.deep.equal([{ id: 'a', line: l(1, 0.2) }])
  })
  it('not without a holding, nor when part-filled, nor for one lot or 1%', () => {
    expect(plan([r('a', 1, 0.1)], [l(1, 0.2)], { own: own() })).to.deep.equal(
      [],
    )
    expect(
      plan([r('a', 1, 0.1, false)], [l(1, 0.2)], { own: own(0.2) }),
    ).to.deep.equal([])
    expect(
      plan([r('a', 1, 0.19)], [l(1, 0.2)], { own: own(0.2) }),
    ).to.deep.equal([])
    expect(
      plan([r('a', 1, 4.96)], [l(1, 5)], { own: own(5) }),
    ).to.deep.equal([])
  })
  it('nearest the price first, as far as the position allows', () => {
    const resting = [r('a', 1, 0.1), r('b', 2, 0.1)]
    const lines = [l(1, 0.2), l(2, 0.2)]
    const ids = (isLong: boolean) =>
      plan(resting, lines, { position: 0.3, own: own(0.4, isLong) }).map(
        (c) => c.id,
      )
    expect(ids(true)).to.deep.equal(['a'])
    expect(ids(false)).to.deep.equal(['b'])
  })
  it('exits over the holding are pulled with the deal within its position', () => {
    const resting = [r('a', 1, 0.2), r('b', 2, 0.2)]
    const lines = [l(1, 0.2)]
    expect(plan(resting, lines, { own: own(0.2) })).to.deep.equal([
      { id: 'b', line: undefined },
    ])
    expect(plan(resting, lines, { own: own() })).to.deep.equal([])
  })
  it('a part-filled exit over the holding is never pulled', () => {
    expect(
      plan([r('a', 1, 0.2, false)], [], { own: own(0.1) }),
    ).to.deep.equal([])
  })
})

describe('planRestingExitTrim with pending exits and a minimum (spec 633)', () => {
  const plan = (
    resting: RestingExit[],
    lines: ReturnType<typeof l>[],
    pending: ReturnType<typeof l>[],
    held: number,
    minimum = 0,
  ) =>
    planRestingExitTrim({
      resting,
      lines,
      pendingQty: pending.reduce((a, g) => a + g.qty, 0),
      position: 100,
      tolerance: tol,
      own: {
        holdings: new Map([['mg', held]]),
        step: 0.01,
        isLong: true,
        pending,
        minimum: () => minimum,
      },
    }).cancel.map((c) => c.id)

  it('§4.4 an order left beside its replacement is pulled', () => {
    expect(plan([r('a', 1, 4.5)], [], [l(1.01, 9)], 9)).to.deep.equal(['a'])
  })
  it('§4.4 pending exits that fit pull nothing', () => {
    expect(plan([r('a', 1, 4.5)], [], [l(2, 4.5)], 9)).to.deep.equal([])
  })
  it('§4.4 a short order is not replaced by a line the venue refuses', () => {
    const args = [[r('a', 1, 4)], [l(1, 5)], [], 9] as const
    expect(plan([...args[0]], [...args[1]], [], 9, 6)).to.deep.equal([])
    expect(plan([...args[0]], [...args[1]], [], 9, 5)).to.deep.equal(['a'])
  })
})
