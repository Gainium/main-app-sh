import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  minigridHoldings,
  type HoldingMinigrid,
  type HoldingOrder,
} from './minigridHolding'

/** Main-app spec 632 §4.1, §4.2, §4.11. */
const grid = (over: Partial<HoldingMinigrid> = {}): HoldingMinigrid => ({
  id: 'g1',
  openingOrderId: 'open-1',
  opening: 5,
  transactions: { buy: 0, sell: 0 },
  ...over,
})
let n = 0
const fill = (
  side: 'BUY' | 'SELL',
  executedQty: number,
  over: Partial<HoldingOrder> = {},
): HoldingOrder => ({
  clientOrderId: `g-${++n}`,
  minigridId: 'g1',
  typeOrder: 'dealGrid',
  side,
  status: 'FILLED',
  executedQty: `${executedQty}`,
  ...over,
})
const opening = (executedQty = 5, clientOrderId = 'open-1') =>
  fill('BUY', executedQty, {
    clientOrderId,
    minigridId: undefined,
    typeOrder: 'dealRegular',
  })
const held = (
  minigrids: HoldingMinigrid[],
  orders: HoldingOrder[],
  isLong = true,
) => [...minigridHoldings({ minigrids, orders, isLong, step: 0.1 })]

describe('minigridHoldings', () => {
  it('§4.1 a grid with no fill holds what it opened with', () => {
    expect(held([grid()], [opening()])).to.deep.equal([['g1', 5]])
  })
  it('§4.1 all sold and one bought back: one line, not five', () => {
    const sells = [1, 1, 1, 1, 1].map((q) => fill('SELL', q))
    const [[, qty]] = held(
      [grid({ transactions: { buy: 1, sell: 5 } })],
      [opening(), ...sells, fill('BUY', 1)],
    )
    expect(qty).to.be.closeTo(1, 1e-9)
  })
  it('§4.10 a short holds its opening plus its sells less its buy-backs', () => {
    const [[, qty]] = held(
      [grid({ transactions: { buy: 2, sell: 1 } })],
      [opening(), fill('BUY', 1), fill('BUY', 1), fill('SELL', 1)],
      false,
    )
    expect(qty).to.be.closeTo(4, 1e-9)
  })
  it('§4.11 an opening balance net of the base fee is taken as it is', () => {
    expect(held([grid({ opening: 4.9 })], [opening(5)])).to.deep.equal([
      ['g1', 4.9],
    ])
  })
  it('§4.2 the fills of another grid or another order type do not count', () => {
    expect(
      held(
        [grid()],
        [
          opening(),
          fill('SELL', 1, { minigridId: 'g2' }),
          fill('SELL', 1, { typeOrder: 'fee' }),
        ],
      ),
    ).to.deep.equal([['g1', 5]])
  })

  const none: [string, HoldingMinigrid[], HoldingOrder[]][] = [
    [
      '§4.2.1 a fill that is missing',
      [grid({ transactions: { buy: 0, sell: 1 } })],
      [opening()],
    ],
    ['§4.2.1 a fill it did not book', [grid()], [opening(), fill('SELL', 1)]],
    ['§4.2.1 no count', [grid({ transactions: undefined })], [opening()]],
    ['§4.2.2 no opening order', [grid()], []],
    [
      '§4.2.2 no opening order id',
      [grid({ openingOrderId: undefined })],
      [opening()],
    ],
    ['§4.2.2 an opening order that filled less', [grid()], [opening(4)]],
    [
      '§4.2.3 two grids opened by one order with more than it filled',
      [grid(), grid({ id: 'g2' })],
      [opening()],
    ],
    [
      '§4.2.4 a part-filled order',
      [grid()],
      [opening(), fill('SELL', 0.4, { status: 'PARTIALLY_FILLED' })],
    ],
    [
      '§4.2.4 an order cancelled after a part fill',
      [grid()],
      [opening(), fill('SELL', 0.4, { status: 'CANCELED' })],
    ],
    [
      '§4.2.6 nothing left',
      [grid({ transactions: { buy: 0, sell: 1 } })],
      [opening(), fill('SELL', 5)],
    ],
    ['an unreadable quantity', [grid({ opening: NaN })], [opening()]],
  ]
  for (const [name, minigrids, orders] of none) {
    it(`${name}: no holding`, () => {
      expect(held(minigrids, orders)).to.deep.equal([])
    })
  }
  it('one grid that does not reconcile does not stop the others', () => {
    expect(
      held(
        [
          grid({ transactions: undefined }),
          grid({ id: 'g2', openingOrderId: 'open-2' }),
        ],
        [opening(), opening(5, 'open-2')],
      ),
    ).to.deep.equal([['g2', 5]])
  })
})
