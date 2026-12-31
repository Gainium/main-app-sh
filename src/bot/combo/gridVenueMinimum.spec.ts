/**
 * Spec `312` — the pure check of combo grid levels against the venue's
 * current minimum. Run: `npm test` (mocha) from core/.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  ceilToStep,
  dealFreeFunds,
  fitLevelsToVenueMinimum,
  isBelowVenueMinimum,
  venueMinimumQty,
} from './gridVenueMinimum'

const MIN = { minQty: 0.00006, minNotional: 0.5, step: 0.00000001 }

describe('combo grid levels against the venue minimum (spec 312)', () => {
  it('§1.1 the minimum is minQty or minNotional / price, rounded up to the step', () => {
    expect(venueMinimumQty(78001.3, MIN)).to.equal(0.00006)
    expect(venueMinimumQty(5000, MIN)).to.equal(0.0001)
    expect(venueMinimumQty(3, { minQty: 0, minNotional: 1, step: 0.01 })).to.equal(0.34)
    expect(ceilToStep(0.3, 0.1)).to.equal(0.3)
    expect(isBelowVenueMinimum(0.00005, 78001.3, MIN)).to.equal(true)
    expect(isBelowVenueMinimum(0.00006, 78001.3, MIN)).to.equal(false)
  })

  it('§1.1.1 a level at or above the minimum is left alone', () => {
    const fit = fitLevelsToVenueMinimum({
      levels: [{ id: 'a', side: 'BUY', price: 78001.3, qty: 0.0001 }],
      minimum: MIN,
      free: { base: 0, quote: 0 },
      canRaise: true,
    })
    expect(fit).to.deep.equal({ raised: [], refused: [] })
  })

  it('§1.1.2 a stored 0.00005 level is raised to 0.00006 when the deal can pay', () => {
    const fit = fitLevelsToVenueMinimum({
      levels: [{ id: 'a', side: 'BUY', price: 78001.3, qty: 0.00005 }],
      minimum: MIN,
      free: { base: 0, quote: 1 },
      canRaise: true,
    })
    expect(fit.refused).to.deep.equal([])
    expect(fit.raised).to.have.length(1)
    expect(fit.raised[0].to).to.equal(0.00006)
    expect(fit.raised[0].extra).to.be.closeTo(0.78, 0.001)
  })

  it('§1.1.2 a SELL level is paid in base', () => {
    const fit = fitLevelsToVenueMinimum({
      levels: [{ id: 'a', side: 'SELL', price: 78001.3, qty: 0.00005 }],
      minimum: MIN,
      free: { base: 0.00002, quote: 0 },
      canRaise: true,
    })
    expect(fit.raised.map((r) => r.id)).to.deep.equal(['a'])
  })

  it('spec 633 §4.5: an exit is raised only by what its own grid still holds', () => {
    const fit = (room?: number) =>
      fitLevelsToVenueMinimum({
        levels: [
          { id: 'a', side: 'SELL', price: 10, qty: 4, grid: 'g' },
          { id: 'b', side: 'SELL', price: 11, qty: 4, grid: 'g' },
        ],
        minimum: { minQty: 6, minNotional: 0, step: 1 },
        free: { base: 100, quote: 0 },
        canRaise: true,
        rooms: new Map(room === undefined ? [] : [['g', room]]),
      }).raised.map((r) => r.id)
    expect(fit()).to.deep.equal(['a', 'b'])
    expect(fit(2)).to.deep.equal(['a'])
    expect(fit(0)).to.deep.equal([])
  })

  it('§1.1.2/§1.1.3 raises spend the free funds; the rest are refused', () => {
    const fit = fitLevelsToVenueMinimum({
      levels: [
        { id: 'a', side: 'BUY', price: 73367.56, qty: 0.0000507 },
        { id: 'b', side: 'BUY', price: 74912.14, qty: 0.0000507 },
        { id: 'c', side: 'BUY', price: 78001.3, qty: 0.00005 },
      ],
      minimum: MIN,
      free: { base: 0, quote: 0.94 },
      canRaise: true,
    })
    expect(fit.raised.map((r) => r.id)).to.deep.equal(['a'])
    expect(fit.refused.map((r) => r.id)).to.deep.equal(['b', 'c'])
    expect(fit.refused[1]).to.include({ qty: 0.00005, needed: 0.00006 })
  })

  it('§1.1.3 a level is refused, never raised, when raising is not allowed', () => {
    const fit = fitLevelsToVenueMinimum({
      levels: [{ id: 'a', side: 'BUY', price: 78001.3, qty: 0.00005 }],
      minimum: MIN,
      free: { base: 100, quote: 1e6 },
      canRaise: false,
    })
    expect(fit.raised).to.deep.equal([])
    expect(fit.refused.map((r) => r.id)).to.deep.equal(['a'])
  })

  it('§1.1.2 free funds are the balance less what lines and orders commit', () => {
    const over = dealFreeFunds({
      currentBalances: { base: 0.001, quote: 40 },
      committed: [
        { side: 'BUY', price: 100, qty: 0.3 },
        { side: 'SELL', price: 100, qty: 0.0004 },
        { side: 'BUY', price: 100, qty: 0.2 },
      ],
    })
    expect(over.base).to.be.closeTo(0.0006, 1e-12)
    // Over-committed never goes below 0.
    expect(over.quote).to.equal(0)
    const f = dealFreeFunds({
      currentBalances: { base: 0.001, quote: 40 },
      committed: [{ side: 'BUY', price: 100, qty: 0.3 }],
    })
    expect(f.quote).to.be.closeTo(10, 1e-9)
  })
})
