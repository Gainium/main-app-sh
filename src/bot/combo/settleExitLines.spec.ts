import { expect } from 'chai'
import { pricesOnTheBook, settleExitLines } from './settleExitLines'

// Main-app spec 633: lines settled with the resting orders. Synthetic numbers.
describe('pricesOnTheBook (spec 633 §4.2)', () => {
  it('a level written with a finer precision takes the order price', () => {
    expect(pricesOnTheBook([1.03393, 1.10014], [1.0339, 1.1001])).to.deep.equal(
      [1.0339, 1.1001],
    )
  })
  it('exact pairs stay, and an order is used once', () => {
    expect(pricesOnTheBook([1.1, 1.104], [1.1])).to.deep.equal([1.1, 1.104])
  })
  it('an order at another level is not a match', () => {
    expect(pricesOnTheBook([1.2, 1.3], [1.25])).to.deep.equal([1.2, 1.3])
  })
  it('lines closer together than the coarse precision are not merged', () => {
    // Both round to 1.10; the order is half-way between them.
    expect(pricesOnTheBook([1.099, 1.101], [1.1])).to.deep.equal([1.099, 1.101])
  })
  it('reads exponent notation', () => {
    expect(pricesOnTheBook([1.234e-7], [1.23e-7])).to.deep.equal([1.23e-7])
  })
})

describe('settleExitLines (spec 633 §4.1 §4.3)', () => {
  const run = (over: Partial<Parameters<typeof settleExitLines>[0]>) =>
    settleExitLines({
      lines: [],
      resting: [],
      held: 10,
      step: 0.01,
      minimum: () => 6,
      isLong: true,
      ...over,
    })

  it('§4.1 a book whose gap is under the minimum stays as it rests', () => {
    const r = run({
      lines: [
        { price: 1, qty: 6 },
        { price: 2, qty: 4 },
      ],
      resting: [
        { price: 1, remaining: 4.5 },
        { price: 2, remaining: 4 },
      ],
    })
    expect(r).to.deep.equal({ qty: [4.5, 4], folded: false })
  })
  it('§4.1 a line with no order gets only what is left', () => {
    const r = run({
      lines: [
        { price: 1, qty: 6 },
        { price: 2, qty: 6 },
      ],
      resting: [{ price: 1, remaining: 7 }],
    })
    expect(r.qty).to.deep.equal([7, 3])
  })
  it('§4.3 two sells the holding cannot fill become one, farthest', () => {
    const r = run({
      lines: [
        { price: 1, qty: 6 },
        { price: 2, qty: 4 },
      ],
      resting: [
        { price: 1, remaining: 6 },
        { price: 2, remaining: 6 },
      ],
    })
    expect(r).to.deep.equal({ qty: [0, 10], folded: true })
  })
  it('§4.3 a short joins toward the lowest price', () => {
    const r = run({
      isLong: false,
      lines: [
        { price: 1, qty: 4 },
        { price: 2, qty: 6 },
      ],
    })
    expect(r).to.deep.equal({ qty: [10, 0], folded: true })
  })
  it('§4.3 a near line under the minimum joins the next one', () => {
    const r = run({
      held: 17,
      lines: [
        { price: 1, qty: 3 },
        { price: 2, qty: 7 },
        { price: 3, qty: 7 },
      ],
    })
    expect(r).to.deep.equal({ qty: [0, 10, 7], folded: true })
  })
  it('§4.3 lines that can rest are not touched', () => {
    const r = run({
      held: 13,
      lines: [
        { price: 1, qty: 6 },
        { price: 2, qty: 7 },
      ],
    })
    expect(r).to.deep.equal({ qty: [6, 7], folded: false })
  })
  it('§4.3 a holding under one minimum is left as it was', () => {
    const r = run({
      held: 5,
      lines: [
        { price: 1, qty: 3 },
        { price: 2, qty: 2 },
      ],
    })
    expect(r).to.deep.equal({ qty: [3, 2], folded: false })
  })
  it('never lists more than it was given, whatever the book', () => {
    for (let held = 1; held < 40; held += 0.37) {
      for (const n of [1, 2, 3, 5]) {
        const h = Math.floor(held * 100) / 100
        const each = Math.floor((h / n) * 100) / 100
        const lines = Array.from({ length: n }, (_, i) => ({
          price: i + 1,
          qty: each,
        }))
        for (const rest of [0, 1, n]) {
          const r = run({
            held: h,
            lines,
            resting: lines
              .slice(0, rest)
              .map((l) => ({ price: l.price, remaining: 5 })),
          })
          const listed = r.qty.reduce((a, q) => a + q, 0)
          expect(listed).to.be.at.most(h + 0.01 * n)
          expect(r.qty.every((q) => q >= 0)).to.equal(true)
        }
      }
    }
  })
})
