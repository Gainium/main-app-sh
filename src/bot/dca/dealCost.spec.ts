/** Spec 646 §1.3. Run: `npm test` (mocha) from core/. */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { dealCostFromBalances, isDealCostStale } from './dealCost'

const deal = (over: any = {}) => ({
  initialBalances: { base: 0, quote: 400 },
  currentBalances: { base: 100, quote: 30 },
  profitTotal: 0,
  profitBase: false,
  long: true,
  futures: false,
  coinm: false,
  leverage: 1,
  ...over,
})
const short = {
  long: false,
  initialBalances: { base: 100, quote: 0 },
  currentBalances: { base: 20, quote: 400 },
}

describe('deal cost from its balances (spec 646)', () => {
  const cases: [string, any, { base: number; quote: number }][] = [
    ['spot long', {}, { base: 0, quote: 370 }],
    ['spot long, profit in quote', { profitTotal: 5 }, { base: 0, quote: 375 }],
    [
      'spot long, profit in base',
      { profitTotal: 5, profitBase: true },
      { base: 0, quote: 370 },
    ],
    ['spot short', short, { base: 80, quote: 0 }],
    [
      'spot short, profit in base',
      { ...short, profitTotal: 5, profitBase: true },
      { base: 85, quote: 0 },
    ],
    ['usdm long', { futures: true, leverage: 10 }, { base: 0, quote: 37 }],
    [
      'usdm short',
      { ...short, futures: true, leverage: 10 },
      { base: 0, quote: 40 },
    ],
    [
      'coinm long',
      { futures: true, coinm: true, leverage: 10 },
      { base: 10, quote: 0 },
    ],
    [
      'coinm short',
      { ...short, futures: true, coinm: true, leverage: 10 },
      { base: 8, quote: 0 },
    ],
  ]
  for (const [name, over, want] of cases) {
    it(name, () => expect(dealCostFromBalances(deal(over))).to.deep.equal(want))
  }

  it('stale only when it really differs and can be used', () => {
    expect(isDealCostStale(188.97, 374.03)).to.equal(true)
    expect(isDealCostStale(400, 374.03)).to.equal(true)
    expect(isDealCostStale(NaN, 374.03)).to.equal(true)
    expect(isDealCostStale(374.03, 374.03 * (1 + 1e-9))).to.equal(false)
    for (const bad of [NaN, Infinity, 0, -5]) {
      expect(isDealCostStale(10, bad)).to.equal(false)
    }
  })
})
