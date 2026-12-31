/**
 * Main-app spec 633: a restart after the venue raised its order minimum never
 * leaves a minigrid resting more than it holds, whatever a cancel comes back
 * with. Drives the real `loadMinigrids` and `checkOrders`.
 *
 * Fixture ids and numbers are synthetic. This file is public.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  cutLadderRestart,
  sumQty,
  type Line,
} from './cutLadderRestart.harness'

const GRID = '000000000000000000000d01'

for (const isLong of [true, false]) {
  const flip = (l: Line[]): Line[] =>
    l
      .map(([p, q]): Line => [isLong ? p : 200 - p, q])
      .sort((a, b) => a[0] - b[0])
  const lines = flip([
    [101, 0.5],
    [102, 0.5],
  ])
  /** It holds 0.70 of 1.00, and two orders of 0.50 rest. Minimum: 0.50. */
  const restart = (
    onCancel?: (line: Line) => 'CANCELED' | 'FILLED' | 'NEW' | 'REPORTED',
  ) =>
    cutLadderRestart({
      isLong,
      futures: !isLong,
      precision: 2,
      minAmount: 0.5,
      position: 5,
      venueMinimum: true,
      onCancel,
      minigrids: [
        {
          id: GRID,
          full: lines,
          snapshot: lines,
          opening: lines,
          entries: flip([[98, 0.5]]),
          fills: [{ side: isLong ? 'SELL' : 'BUY', qty: 0.3 }],
        },
      ],
    })
  const near = isLong ? 101 : 99
  const far = isLong ? 102 : 98

  describe(`a restart after a raised order minimum, ${isLong ? 'spot long' : 'futures short'} (spec 633)`, function () {
    this.timeout(240000)

    it('§4.3 the two orders become one at the holding', async () => {
      const r = await restart()
      await r.reconcile()
      expect(r.bot.cancelled.length).to.equal(2)
      expect(r.bot.placed.map((g: any) => [g.price, g.qty])).to.deep.equal([
        [far, 0.7],
      ])
    })
    it('§4.4 a cancel the venue reported first still gets its replacement', async () => {
      const r = await restart(() => 'REPORTED')
      await r.reconcile()
      expect(r.bot.placed.map((g: any) => [g.price, g.qty])).to.deep.equal([
        [far, 0.7],
      ])
    })
    it('§4.4 a cancel that finds a fill places nothing for the grid', async () => {
      const r = await restart(([p]) => (p === near ? 'FILLED' : 'CANCELED'))
      await r.reconcile()
      expect(r.bot.placed).to.deep.equal([])
    })
    it('§4.4 an order that would not cancel keeps its replacement off the book', async () => {
      for (const stuck of [near, far]) {
        const r = await restart(([p]) => (p === stuck ? 'NEW' : 'CANCELED'))
        await r.reconcile()
        const rests = [...r.bot.orders.values()]
          .filter((o: any) => o.status === 'NEW' && o.side === r.exit)
          .map((o: any): Line => [+o.price, +o.origQty])
        const placed = r.bot.placed.map((g: any): Line => [g.price, g.qty])
        expect(sumQty([...rests, ...placed])).to.be.at.most(0.7)
      }
    })
  })
}
