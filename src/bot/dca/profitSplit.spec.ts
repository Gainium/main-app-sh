import { expect } from 'chai'
import {
  activeProfitSplit,
  parseProfitSplit,
  profitSplitError,
  profitSplitKeep,
  reinvestableProfit,
} from './profitSplit'

const long = {
  long: true,
  share: 50,
  entryQty: 0.0099,
  avgPrice: 50000,
  price: 51000,
  fee: 0.001,
  step: 0.00001,
}

describe('profitSplit (spec 575)', () => {
  it('reads only percentages from 1 to 99', () => {
    expect(parseProfitSplit('50')).to.equal(50)
    for (const v of ['', null, undefined, '0', '100', 'abc', -5, NaN]) {
      expect(parseProfitSplit(v as any), `${v}`).to.equal(undefined)
    }
  })

  it('is active only for a spot deal counted in its own currency', () => {
    const s = {
      profitSplitBase: '40',
      strategy: 'LONG',
      profitCurrency: 'quote',
    }
    expect(activeProfitSplit(s)).to.equal(40)
    expect(activeProfitSplit({ ...s, profitCurrency: 'base' })).to.equal(
      undefined,
    )
    expect(activeProfitSplit({ ...s, futures: true })).to.equal(undefined)
    expect(activeProfitSplit({ ...s, type: 'terminal' })).to.equal(undefined)
    expect(
      activeProfitSplit({ ...s, useMultiTp: true, multiTp: [1, 2] }),
    ).to.equal(undefined)
    expect(
      activeProfitSplit({ ...s, useMultiTp: true, multiTp: [1] }),
    ).to.equal(40)
    expect(
      activeProfitSplit({ ...s, strategy: 'SHORT', profitCurrency: 'base' }),
    ).to.equal(40)
  })

  it('refuses settings it cannot honour and accepts the rest', () => {
    const s = {
      profitSplitBase: '40',
      strategy: 'LONG',
      profitCurrency: 'quote',
    }
    expect(profitSplitError(s)).to.equal(undefined)
    expect(
      profitSplitError({ ...s, profitSplitBase: null, futures: true }),
    ).to.equal(undefined)
    expect(
      profitSplitError({ ...s, profitSplitBase: '0', futures: true }),
    ).to.equal(undefined)
    expect(profitSplitError({ ...s, profitSplitBase: '100' })).to.be.a('string')
    expect(profitSplitError({ ...s, futures: true })).to.be.a('string')
    expect(profitSplitError(s, true)).to.be.a('string')
    expect(profitSplitError({ ...s, strategy: 'SHORT' })).to.be.a('string')
    expect(
      profitSplitError({ ...s, useMultiTp: true, multiTp: [1, 2] }),
    ).to.be.a('string')
  })

  it('keeps nothing on a losing close or a gain below one step', () => {
    expect(profitSplitKeep({ ...long, price: 49000 })).to.equal(0)
    expect(profitSplitKeep({ ...long, step: 0.001 })).to.equal(0)
  })

  it('asks for the same coins when the take profit is part filled', () => {
    const whole = profitSplitKeep(long)
    expect(whole).to.be.greaterThan(0)
    for (const part of [0.001, 0.005, 0.0095]) {
      expect(
        profitSplitKeep({
          ...long,
          closes: [{ qty: part, price: long.price }],
        }),
      ).to.equal(whole)
    }
  })

  it('never touches the capital and lands within a step of the share', () => {
    let seed = 42
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    for (let i = 0; i < 20000; i++) {
      const isLong = rnd() > 0.5
      const step = 10 ** -Math.floor(rnd() * 6)
      const entryQty = step * Math.ceil(rnd() * 5000)
      const avgPrice = 10 ** (rnd() * 6 - 2)
      const move = 1 + rnd() * 0.15
      const price = isLong ? avgPrice * move : avgPrice / move
      const fee = rnd() * 0.002
      const share = 1 + Math.floor(rnd() * 99)
      const keep = profitSplitKeep({
        long: isLong,
        share,
        entryQty,
        avgPrice,
        price,
        fee,
        step,
      })
      const eps = entryQty * avgPrice * 1e-9
      if (isLong) {
        const sold = entryQty * (1 - fee) - keep
        const quote = sold * price * (1 - fee) - entryQty * avgPrice
        if (keep > 0) expect(quote).to.be.greaterThan(-eps)
        const total = keep * price * (1 - fee) + quote
        if (keep > 0) {
          expect(
            Math.abs(keep * price * (1 - fee) - (total * share) / 100),
          ).to.be.lessThan(step * price + eps)
        }
      } else if (keep > 0) {
        const buy = (entryQty + keep) / (1 - fee)
        const quote = entryQty * avgPrice * (1 - fee) - buy * price
        expect(quote).to.be.greaterThan(-eps)
      }
    }
  })

  it('reinvests only the share in the traded currency', () => {
    const p = { total: 10, pureQuote: 6, pureBase: 0.1 }
    expect(reinvestableProfit(p, true, false)).to.equal(10)
    expect(reinvestableProfit(p, true, true)).to.equal(6)
    expect(
      reinvestableProfit({ total: -4, pureQuote: 3 }, true, true),
    ).to.equal(-4)
    expect(
      reinvestableProfit({ total: 2, pureBase: 1.5 }, false, true),
    ).to.equal(1.5)
    expect(reinvestableProfit({ total: 2 }, true, true)).to.equal(0)
  })
})
