process.env.NODE_ENV = 'testing'

/**
 * Combo add / reduce funds — the arithmetic (`comboDealFunds.ts`).
 *
 * Fixture used throughout: a long spot Combo deal started at 100 with a
 * 100 USDT base order and three DCA levels of 100 / 200 / 400 USDT at
 * 98 / 96 / 94 (step 2 %, step scale 1, volume scale 2).
 *
 * Run: `npm test` (mocha).
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { AddFundsTypeEnum, OrderSizeTypeEnum } from '../../../types'
import {
  comboFillScale,
  comboFundsMinimumRefusalMessage,
  comboFundsMinimumVerdict,
  comboFundsScale,
  comboMinimumScale,
  comboContractSize,
  comboPositionBase,
  heldOffsetTotals,
  minigridMissingScale,
  scaledDcaOffsets,
  splitScaledOffsets,
  fitExitLines,
  capExitLines,
} from './comboDealFunds'

const round4 = (n: number) => Math.round(n * 1e4) / 1e4

const BO = { qty: 1, price: 100 }
const DCA1 = { qty: round4(100 / 98), price: 98 }
const DCA2 = { qty: round4(200 / 96), price: 96 }
const DCA3 = { qty: round4(400 / 94), price: 94 }
const ALL_FILLED = BO.qty + DCA1.qty + DCA2.qty + DCA3.qty

describe('combo add / reduce funds: arithmetic', () => {
  it('position base: what a long holds, what a short has sold', () => {
    expect(
      comboPositionBase({
        isLong: true,
        initialBalances: { base: 0, quote: 800 },
        currentBalances: { base: 8.359, quote: 0 },
      }),
    ).to.equal(8.359)
    expect(
      comboPositionBase({
        isLong: false,
        initialBalances: { base: 10, quote: 0 },
        currentBalances: { base: 6, quote: 400 },
      }),
    ).to.equal(4)
  })

  it('all levels filled, +50 % at 90: buys 4.1795 base (≈376.16 USDT)', () => {
    const scale = comboFundsScale({
      direction: 'add',
      type: AddFundsTypeEnum.perc,
      asset: OrderSizeTypeEnum.quote,
      qty: 50,
      price: 90,
      positionBase: ALL_FILLED,
      unfilled: [],
    })
    expect(scale).to.deep.equal({ kind: 'scale', k: 1.5 })
    const k = (scale as { k: number }).k
    const buy = round4((k - 1) * ALL_FILLED)
    expect(buy).to.equal(4.1795)
    expect(buy * 90).to.be.closeTo(376.16, 0.01)
    // Average over the deal's buys: 95.70 → 93.80.
    const quote = 100 + DCA1.qty * 98 + DCA2.qty * 96 + DCA3.qty * 94
    expect(+(quote / ALL_FILLED).toFixed(2)).to.equal(95.7)
    expect(+((quote + buy * 90) / (ALL_FILLED + buy)).toFixed(2)).to.equal(93.8)
  })

  it('a fixed quote amount is the TOTAL commitment across position and unfilled levels', () => {
    // BO + DCA1 filled at 97: position 2.0204 base; DCA2 + DCA3 unfilled.
    const position = BO.qty + DCA1.qty
    const unfilled = [DCA2, DCA3]
    const total = position * 97 + DCA2.qty * 96 + DCA3.qty * 94
    const scale = comboFundsScale({
      direction: 'add',
      asset: OrderSizeTypeEnum.quote,
      qty: total / 2,
      price: 97,
      positionBase: position,
      unfilled,
    })
    expect(scale.kind).to.equal('scale')
    expect((scale as { k: number }).k).to.be.closeTo(1.5, 1e-12)
  })

  it('a fixed base amount is the total base across position and unfilled levels', () => {
    const scale = comboFundsScale({
      direction: 'reduce',
      asset: OrderSizeTypeEnum.base,
      qty: ALL_FILLED / 4,
      price: 90,
      positionBase: ALL_FILLED,
      unfilled: [],
    })
    expect((scale as { k: number }).k).to.be.closeTo(0.75, 1e-12)
  })

  it('reduce 25 % at 90 sells 2.0898 base', () => {
    const scale = comboFundsScale({
      direction: 'reduce',
      type: AddFundsTypeEnum.perc,
      asset: OrderSizeTypeEnum.quote,
      qty: 25,
      price: 90,
      positionBase: ALL_FILLED,
      unfilled: [],
    })
    expect(scale).to.deep.equal({ kind: 'scale', k: 0.75 })
    expect(round4(0.25 * ALL_FILLED)).to.equal(2.0898)
  })

  it('a reduce that takes everything closes the deal', () => {
    for (const qty of [100, 150]) {
      expect(
        comboFundsScale({
          direction: 'reduce',
          type: AddFundsTypeEnum.perc,
          asset: OrderSizeTypeEnum.quote,
          qty,
          price: 90,
          positionBase: ALL_FILLED,
          unfilled: [],
        }),
      ).to.deep.equal({ kind: 'close' })
    }
    expect(
      comboFundsScale({
        direction: 'reduce',
        asset: OrderSizeTypeEnum.quote,
        qty: 10_000,
        price: 90,
        positionBase: ALL_FILLED,
        unfilled: [],
      }),
    ).to.deep.equal({ kind: 'close' })
  })

  it('refuses nonsense', () => {
    for (const qty of [0, -5, NaN]) {
      expect(
        comboFundsScale({
          direction: 'add',
          type: AddFundsTypeEnum.perc,
          asset: OrderSizeTypeEnum.quote,
          qty,
          price: 90,
          positionBase: ALL_FILLED,
          unfilled: [],
        }).kind,
      ).to.equal('invalid')
    }
    expect(
      comboFundsScale({
        direction: 'add',
        type: AddFundsTypeEnum.perc,
        asset: OrderSizeTypeEnum.quote,
        qty: 10,
        price: 90,
        positionBase: 0,
        unfilled: [],
      }).kind,
    ).to.equal('invalid')
  })

  it('the fill scales by what executed', () => {
    expect(comboFillScale('add', 4.1795, ALL_FILLED)).to.be.closeTo(1.5, 1e-4)
    expect(comboFillScale('reduce', 2.0898, ALL_FILLED)).to.be.closeTo(
      0.75,
      1e-4,
    )
    expect(comboFillScale('add', 0, ALL_FILLED)).to.equal(1)
  })

  it('a reduce below the exchange minimum is refused with the largest % that passes', () => {
    // Grid lines of 0.25 base at 100; minimum notional 20 USDT → k ≥ 0.8.
    const lines = [
      { qty: 0.25, price: 100 },
      { qty: 0.5, price: 96 },
    ]
    expect(
      comboMinimumScale({ lines, minBase: 0, minQuote: 20 }),
    ).to.be.closeTo(0.8, 1e-12)
    expect(
      comboFundsMinimumVerdict({ k: 0.85, lines, minBase: 0, minQuote: 20 }),
    ).to.deep.equal({ refuse: false })
    const v = comboFundsMinimumVerdict({
      k: 0.5,
      lines,
      minBase: 0,
      minQuote: 20,
    })
    expect(v).to.deep.equal({ refuse: true, maxReducePerc: 20 })
    expect(comboFundsMinimumRefusalMessage(50, 20)).to.contain(
      'The largest reduction possible now is 20%',
    )
    // An add never makes a line smaller.
    expect(
      comboFundsMinimumVerdict({ k: 1.5, lines, minBase: 1, minQuote: 1e6 }),
    ).to.deep.equal({ refuse: false })
  })

  it('unfilled levels: the offset grows by (k − 1) × the level qty', () => {
    // Partial case: DCA2 and DCA3 unfilled, +50 %.
    const out = scaledDcaOffsets(
      undefined,
      [
        { number: 2, qty: DCA2.qty },
        { number: 3, qty: DCA3.qty },
      ],
      1.5,
    )
    expect(out[0]).to.equal(0)
    expect(round4(DCA2.qty + out[1])).to.equal(3.125)
    expect(round4(DCA3.qty + out[2])).to.equal(6.383)
    // Existing offsets are kept and added to.
    expect(scaledDcaOffsets([0.5], [{ number: 1, qty: 1 }], 0.5)).to.deep.equal(
      [0],
    )
  })

  it('filled levels get a held offset, unfilled ones a counted one', () => {
    // BO + DCA1 filled, +50 %.
    const out = splitScaledOffsets(
      {},
      [
        { number: 1, qty: DCA1.qty, filled: true },
        { number: 2, qty: DCA2.qty, filled: false },
        { number: 3, qty: DCA3.qty, filled: false },
      ],
      1.5,
    )
    expect(out.fundsDcaHeld[0]).to.be.closeTo(DCA1.qty / 2, 1e-12)
    expect(out.fundsDca[0]).to.equal(0)
    expect(out.fundsDca[1]).to.be.closeTo(DCA2.qty / 2, 1e-12)
    // Only the held part is left out of the commitment.
    const held = heldOffsetTotals(
      [
        { number: 1, price: 98 },
        { number: 2, price: 96 },
      ],
      out.fundsDcaHeld,
    )
    expect(held.base).to.be.closeTo(DCA1.qty / 2, 1e-12)
    expect(held.quote).to.be.closeTo((DCA1.qty / 2) * 98, 1e-9)
    expect(
      heldOffsetTotals([{ number: 1, price: 98 }], undefined),
    ).to.deep.equal({ base: 0, quote: 0 })
  })

  it('coin-M: whole contracts, a reduce rounds down, under one is zero', () => {
    // 100 USD contracts at 50,000: 0.0025 BTC is 1.25 contracts.
    const add = comboContractSize({
      qty: 0.0025,
      price: 50_000,
      contractValue: 100,
      direction: 'add',
    })
    expect(add.contracts).to.equal(1)
    expect(add.qty).to.be.closeTo(0.002, 1e-12)
    const reduce = comboContractSize({
      qty: 0.0059,
      price: 50_000,
      contractValue: 100,
      direction: 'reduce',
    })
    expect(reduce.contracts).to.equal(2)
    expect(reduce.qty).to.be.closeTo(0.004, 1e-12)
    expect(
      comboContractSize({
        qty: 0.0015,
        price: 50_000,
        contractValue: 100,
        direction: 'reduce',
      }).contracts,
    ).to.equal(0)
  })

  it('a minigrid is missing only the changes booked after it opened that it has not applied', () => {
    const scales = [
      { id: 'a', k: 1.5, time: 100 },
      { id: 'b', k: 0.8, time: 200 },
    ]
    expect(minigridMissingScale(scales, { createTime: 50 })).to.deep.equal({
      k: 1.5 * 0.8,
      ids: ['a', 'b'],
    })
    expect(
      minigridMissingScale(scales, {
        createTime: 50,
        appliedFundsScale: ['a'],
      }),
    ).to.deep.equal({ k: 0.8, ids: ['b'] })
    // Opened after `a`: sized from the scaled level already.
    expect(minigridMissingScale(scales, { createTime: 150 })).to.deep.equal({
      k: 0.8,
      ids: ['b'],
    })
    expect(
      minigridMissingScale(undefined, { createTime: 0 }).ids,
    ).to.deep.equal([])
  })
})

describe('combo funds scale: exit lines fitted to the lot step', () => {
  const total = (a: number[]) => +a.reduce((x, y) => x + y, 0).toFixed(8)
  const onStep = (q: number, step: number) =>
    Math.abs(q / step - Math.round(q / step)) < 1e-9

  it('XRP, lot 0.1: three 57.2 lines × 0.7 regenerate as 40.1 + 40.1 + 40.0 (120.2) and are fitted to 120.1', () => {
    const held = 57.2 * 3 * 0.7 // 120.12
    const fitted = fitExitLines([40.1, 40.1, 40.0], held, 0.1)
    expect(total(fitted)).to.equal(120.1)
    fitted.forEach((q) => expect(onStep(q, 0.1), `${q}`).to.equal(true))
  })

  it('never raises lines above their own sum, and gives a floored remainder to the last line', () => {
    expect(fitExitLines([40, 40, 40], 120.12, 0.1)).to.deep.equal([40, 40, 40])
    // 40.05 floors to 40.0 on each line; the 0.1 lost goes to the last one.
    expect(fitExitLines([40.05, 40.05, 40.05], 120.15, 0.1)).to.deep.equal([
      40, 40, 40.1,
    ])
  })

  it('XRP reduce 30 %: the market reduce rounds down (85.71 → 85.7, position 200.0), the resting sells 200.1 are cut to 200.0', () => {
    const position = 285.7 - 85.7
    const capped = capExitLines(
      [
        [40.1, 40.0, 40.0],
        [40.0, 40.0],
      ],
      position,
      0.1,
    )
    expect(total(capped.flat())).to.equal(200)
    expect(capped).to.deep.equal([
      [40, 40, 40],
      [40, 40],
    ])
  })

  it('add on a level minigrid: 0.031 + 0.031 resting vs 0.0615 held is cut to 0.0615', () => {
    const capped = capExitLines([[0.031, 0.031]], 0.0615, 0.0001)
    expect(total(capped.flat())).to.equal(0.0615)
  })

  it('a book already within the position is left as it is', () => {
    expect(capExitLines([[1, 2], [3]], 6.5, 0.1)).to.deep.equal([[1, 2], [3]])
  })

  it('whole-lot pair: seven 1-lot sells over a 5.28 position lose the two farthest, not the nearest', () => {
    // Base minigrid with the two far levels, a DCA level minigrid with five.
    const capped = capExitLines(
      [
        [1, 1, 1],
        [1, 1, 1, 1],
      ],
      5.28,
      1,
      {
        prices: [
          [53.16, 58.81, 64.69],
          [53.83, 54.51, 55.19, 55.87],
        ],
        isLong: true,
      },
    )
    expect(capped).to.deep.equal([
      [1, 0, 0],
      [1, 1, 1, 1],
    ])
  })

  it('a short gives up its lowest buy-backs first on a tie', () => {
    const capped = capExitLines([[1, 1, 1]], 2, 1, {
      prices: [[90, 95, 99]],
      isLong: false,
    })
    expect(capped).to.deep.equal([[0, 1, 1]])
  })

  it('a minigrid keeps one lot even when its line is the farthest', () => {
    const capped = capExitLines([[1], [1, 1, 1]], 3, 1, {
      prices: [[70], [50, 51, 52]],
      isLong: true,
    })
    expect(capped).to.deep.equal([[1], [1, 1, 0]])
  })
})

describe('combo funds scale: the position cap keeps every minigrid', () => {
  it('a minigrid down to its last line keeps one lot; the excess comes off the others', () => {
    // The largest line goes first; the single-line minigrid is never emptied.
    const out = capExitLines([[0.1], [0.2, 0.2]], 0.3, 0.1)
    expect(out[0]).to.deep.equal([0.1])
    expect(out[1].reduce((a, b) => a + b, 0)).to.be.closeTo(0.2, 1e-9)
  })

  it('a book that cannot fit without emptying a minigrid is left one lot each, never empty', () => {
    expect(capExitLines([[0.1], [0.1], [0.1]], 0.2, 0.1)).to.deep.equal([
      [0.1],
      [0.1],
      [0.1],
    ])
  })
})

describe('combo position cap: the exits nearest the price stay (spec 628)', () => {
  const total = (m: number[][]) =>
    +m
      .flat()
      .reduce((x, y) => x + y, 0)
      .toFixed(8)
  // The minigrid nearest the price has the largest lines: the same budget
  // buys more base there. 12 rest over a position of 9.
  const lines = [[1.5, 1.5], [1.4, 1.4], [1.2, 1.2, 1.2, 1.2], [1.4]]
  const long = {
    prices: [[51, 52], [61, 62], [71, 72, 73, 74], [81]],
    isLong: true,
    floors: [[0.2, 0.2], [0.2, 0.2], [0.2, 0.2, 0.2, 0.2], [0.2]],
  }
  const short = {
    ...long,
    isLong: false,
    prices: long.prices.map((m) => m.map((p) => 200 - p)),
  }

  for (const order of [long, short]) {
    const name = order.isLong ? 'long' : 'short'
    it(`§4.1 a ${name} gives up its farthest exits, not its largest`, () => {
      const out = capExitLines(lines, 9, 0.1, order)
      expect(out).to.deep.equal([
        [1.5, 1.5],
        [1.4, 1.4],
        [1.2, 1.2, 0.6, 0],
        [0.2],
      ])
      expect(total(out)).to.equal(9)
    })
  }

  it('§4.2 a kept line is never under the venue minimum: the next line gives the rest', () => {
    // 1.1 over: the far line cannot give it all and keep 0.2.
    const out = capExitLines([[1.2, 1.2]], 1.3, 0.1, {
      prices: [[71, 72]],
      isLong: true,
      floors: [[0.2, 0.2]],
    })
    expect(out).to.deep.equal([[1.1, 0.2]])
  })

  it('§4.3 with no minimum for every minigrid, lines go down to one lot, none is emptied', () => {
    const out = capExitLines([[0.5], [0.5], [0.5]], 0.7, 0.1, {
      prices: [[51], [61], [71]],
      isLong: true,
      floors: [[0.3], [0.3], [0.3]],
    })
    expect(out).to.deep.equal([[0.3], [0.3], [0.1]])
  })

  it('§4.4 the total is the position for every position the minigrids can cover', () => {
    for (let lots = 4; lots <= 120; lots++) {
      const position = +(lots * 0.1).toFixed(1)
      for (const order of [long, short]) {
        const out = capExitLines(lines, position, 0.1, order)
        expect(total(out), `${position}`).to.equal(Math.min(position, 12))
        expect(out.every((m) => m.some((q) => q > 0))).to.equal(true)
      }
    }
  })

  it('§4.5 without prices the largest line still gives first', () => {
    expect(capExitLines([[1.5], [1.2, 1.2]], 3.7, 0.1)).to.deep.equal([
      [1.3],
      [1.2, 1.2],
    ])
  })
})
