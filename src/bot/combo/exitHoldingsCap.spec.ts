import { describe, it } from 'mocha'
import { expect } from 'chai'
import { planExitsWithinHoldings } from './exitHoldingsCap'

const level = (
  price: number,
  qty: number,
  resting = false,
  cancellable = true,
) => ({ key: `m|SELL|${price}`, price, qty, resting, cancellable })

describe('planExitsWithinHoldings', () => {
  it('changes nothing while the levels fit what the deal holds', () => {
    const plan = planExitsWithinHoldings({
      candidates: [level(53, 0.18), level(54, 0.18, true)],
      capacity: 5.28,
      tolerance: 1,
      isLong: true,
    })
    expect(plan.hold).to.deep.equal([])
    expect(plan.pull).to.deep.equal([])
  })

  it('leaves a small excess alone (rounding, within the tolerance)', () => {
    const plan = planExitsWithinHoldings({
      candidates: [level(53, 2.7), level(54, 2.7)],
      capacity: 5.38,
      tolerance: 0.027,
      isLong: true,
    })
    expect(plan.hold).to.deep.equal([])
  })

  it('whole-lot levels over the holdings: far resting sells make room for near ones', () => {
    // The deal holds 5.28; seven 1-lot sells ask for 7. Two far ones rest,
    // three near ones rest, two near ones wait.
    const plan = planExitsWithinHoldings({
      candidates: [
        level(55.19, 1),
        level(55.87, 1),
        level(53.16, 1, true),
        level(53.83, 1, true),
        level(54.51, 1, true),
        level(58.81, 1, true),
        level(64.69, 1, true),
      ],
      capacity: 5.28,
      tolerance: 1,
      isLong: true,
    })
    expect(plan.hold).to.deep.equal([])
    expect(plan.pull.sort()).to.deep.equal(['m|SELL|58.81', 'm|SELL|64.69'])
    expect(plan.asked).to.equal(7)
  })

  it('holds the farthest levels not yet sent', () => {
    const plan = planExitsWithinHoldings({
      candidates: [1, 2, 3, 4, 5, 6, 7].map((i) => level(50 + i, 1)),
      capacity: 5.28,
      tolerance: 1,
      isLong: true,
    })
    expect(plan.hold).to.deep.equal(['m|SELL|56', 'm|SELL|57'])
    expect(plan.pull).to.deep.equal([])
  })

  it('never pulls a resting level when nothing nearer is waiting for it', () => {
    // The exchange already accepted more than the deal records: leave it.
    const plan = planExitsWithinHoldings({
      candidates: [
        level(53, 1, true),
        level(54, 1, true),
        level(55, 1, true),
        level(60, 1),
      ],
      capacity: 1.5,
      tolerance: 0.5,
      isLong: true,
    })
    expect(plan.pull).to.deep.equal([])
    expect(plan.hold).to.deep.equal(['m|SELL|60'])
  })

  it('a part-filled resting sell takes its share first and is never pulled', () => {
    const plan = planExitsWithinHoldings({
      candidates: [level(53, 1), level(54, 1), level(70, 2, true, false)],
      capacity: 3.2,
      tolerance: 0.5,
      isLong: true,
    })
    expect(plan.pull).to.deep.equal([])
    expect(plan.hold).to.deep.equal(['m|SELL|54'])
  })
})
