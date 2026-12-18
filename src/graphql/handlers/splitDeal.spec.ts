process.env.NODE_ENV = 'testing'

/**
 * Spec 447. Splitting a terminal deal keeps the position and its cost whole.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  planDealSplit,
  splitPieceExits,
  SplitSource,
  SPLIT_REFUSAL_COST_TOTAL,
  SPLIT_REFUSAL_COUNT,
  SPLIT_REFUSAL_NUMBERS,
  SPLIT_REFUSAL_QTY_TOTAL,
} from './splitDeal'

const spotLong: SplitSource = {
  heldBase: 1000,
  avgPrice: 1500,
  importSize: 1_500_000,
  ref: 'quote',
  lastPrice: 500,
  minBase: 0.0001,
  stepBase: 0.0001,
  minQuote: 5,
  baseAsset: 'ETH',
  quoteAsset: 'USDT',
}

/** Pieces given as quantities of the 1000 held, sent as shares. */
const shares = (pieces: { qty: number; avgPrice: number }[]) =>
  pieces.map((p) => ({ share: p.qty / 1000, avgPrice: p.avgPrice }))

/** What the engine adopts for an import: size / price, rounded down to step. */
const adopted = (src: SplitSource, size: string, price: number) => {
  const raw = src.ref === 'quote' ? +size / price : +size
  return Math.floor(raw / src.stepBase + 1e-12) * src.stepBase
}

describe('spec 447: deal split plan', () => {
  it('sizes equal pieces at the source average to the exact quantity', () => {
    const pieces = [
      { qty: 500, avgPrice: 1500 },
      { qty: 500, avgPrice: 1500 },
    ]
    const plan = planDealSplit(spotLong, shares(pieces))
    expect(plan.ok).to.equal(true)
    if (!plan.ok) return
    pieces.forEach((p, i) =>
      expect(adopted(spotLong, plan.sizes[i], p.avgPrice)).to.be.closeTo(
        p.qty,
        1e-9,
      ),
    )
  })

  it('keeps each piece on its own quantity when averages differ', () => {
    // The requester's example: 1 ETH at 500, the rest carries the cost.
    const restAvg = (1_500_000 - 500) / 999
    const pieces = [
      { qty: 999, avgPrice: restAvg },
      { qty: 1, avgPrice: 500 },
    ]
    const plan = planDealSplit(spotLong, shares(pieces))
    expect(plan.ok).to.equal(true)
    if (!plan.ok) return
    expect(adopted(spotLong, plan.sizes[0], restAvg)).to.be.closeTo(999, 1e-9)
    expect(adopted(spotLong, plan.sizes[1], 500)).to.be.closeTo(1, 1e-9)
    const totalQuote = plan.sizes.reduce((s, x) => s + +x, 0)
    expect(totalQuote).to.be.closeTo(1_500_000, 0.01)
  })

  it('never adopts more than the deal holds', () => {
    const qtys = [333.3333, 333.3333, 333.3334]
    const plan = planDealSplit(
      spotLong,
      shares(qtys.map((qty) => ({ qty, avgPrice: 1500 }))),
    )
    expect(plan.ok).to.equal(true)
    if (!plan.ok) return
    const total = plan.sizes.reduce(
      (s, size) => s + adopted(spotLong, size, 1500),
      0,
    )
    expect(total).to.be.at.most(1000 + 1e-9)
    expect(total).to.be.closeTo(1000, 1e-6)
  })

  it('sizes base-measured imports by quantity share only', () => {
    const short: SplitSource = { ...spotLong, ref: 'base', importSize: 1000 }
    const plan = planDealSplit(
      short,
      shares([
        { qty: 250, avgPrice: 1000 },
        { qty: 750, avgPrice: (1_500_000 - 250_000) / 750 },
      ]),
    )
    expect(plan.ok).to.equal(true)
    if (!plan.ok) return
    expect(+plan.sizes[0]).to.be.closeTo(250, 1e-6)
    expect(+plan.sizes[1]).to.be.closeTo(750, 1e-6)
  })

  it('accepts prices entered against the shown average and books them exactly', () => {
    const src = {
      ...spotLong,
      avgPrice: 1528.47,
      displayAvgPrice: 1530,
      importSize: 1_528_470,
    }
    const plan = planDealSplit(src, [
      { share: 0.999, avgPrice: (1530 - 0.001 * 500) / 0.999 },
      { share: 0.001, avgPrice: 500 },
    ])
    expect(plan.ok).to.equal(true)
    if (!plan.ok) return
    const cost = plan.prices.reduce((s, p, i) => s + p * (i === 0 ? 999 : 1), 0)
    expect(cost).to.be.closeTo(1_528_470, 0.01)
    expect(adopted(src, plan.sizes[1], plan.prices[1])).to.be.closeTo(1, 1e-9)
  })

  it('refuses pieces that change the total cost', () => {
    const plan = planDealSplit(
      spotLong,
      shares([
        { qty: 500, avgPrice: 1500 },
        { qty: 500, avgPrice: 1000 },
      ]),
    )
    expect(plan).to.deep.equal({ ok: false, reason: SPLIT_REFUSAL_COST_TOTAL })
  })

  it('refuses shares that do not add up to the whole position', () => {
    const plan = planDealSplit(spotLong, [
      { share: 0.5, avgPrice: 1500 },
      { share: 0.4, avgPrice: 1500 },
    ])
    expect(plan).to.deep.equal({ ok: false, reason: SPLIT_REFUSAL_QTY_TOTAL })
  })

  it('refuses one piece, more than ten, and non-positive numbers', () => {
    expect(
      planDealSplit(spotLong, [{ share: 1, avgPrice: 1500 }]),
    ).to.deep.equal({ ok: false, reason: SPLIT_REFUSAL_COUNT })
    expect(
      planDealSplit(
        spotLong,
        Array.from({ length: 11 }, () => ({ share: 1 / 11, avgPrice: 1500 })),
      ),
    ).to.deep.equal({ ok: false, reason: SPLIT_REFUSAL_COUNT })
    expect(
      planDealSplit(spotLong, [
        { share: 1.001, avgPrice: 1500 },
        { share: -0.001, avgPrice: 1500 },
      ]),
    ).to.deep.equal({ ok: false, reason: SPLIT_REFUSAL_NUMBERS })
  })

  it('refuses a piece under the pair minimum or the minimum order value', () => {
    // A partial take profit since the modal opened scales every piece.
    const scaled = planDealSplit(
      { ...spotLong, heldBase: 800, importSize: 1_200_000 },
      shares([
        { qty: 500, avgPrice: 1500 },
        { qty: 500, avgPrice: 1500 },
      ]),
    )
    expect(scaled.ok).to.equal(true)
    if (scaled.ok)
      expect(adopted(spotLong, scaled.sizes[0], 1500)).to.be.closeTo(400, 1e-9)
    const tooSmall = planDealSplit(
      { ...spotLong, minBase: 0.01 },
      shares([
        { qty: 999.995, avgPrice: 1500 },
        { qty: 0.005, avgPrice: 1500 },
      ]),
    )
    expect(tooSmall.ok).to.equal(false)
    const tooCheap = planDealSplit(
      spotLong,
      shares([
        { qty: 999.995, avgPrice: 1500 },
        { qty: 0.005, avgPrice: 1500 },
      ]),
    )
    expect(tooCheap.ok).to.equal(false)
    if (!tooCheap.ok) expect(tooCheap.reason).to.match(/minimum order/)
  })
})

describe('spec 447: exits on the new deals', () => {
  const source = {
    useTp: true,
    tpPerc: '2',
    useSl: true,
    slPerc: '-10',
    useMultiTp: true,
    multiTp: [{ uuid: 'a', target: '1', amount: '50' }],
    useDca: true,
    ordersCount: 5,
    orderSize: '100',
  }

  it('copies take profit and stop loss, never DCA', () => {
    const exits = splitPieceExits(source, true)
    expect(exits).to.include({ useTp: true, tpPerc: '2', useSl: true })
    expect(exits.multiTp).to.deep.equal(source.multiTp)
    expect(exits.multiTp).to.not.equal(source.multiTp)
    expect(exits).to.not.have.any.keys('useDca', 'ordersCount', 'orderSize')
  })

  it('starts with no take profit or stop loss when asked', () => {
    const exits = splitPieceExits(source, false)
    expect(exits).to.include({ useTp: false, useSl: false, useMultiTp: false })
  })
})
