/**
 * Main-app spec 632: at a start each minigrid's exits are sized to what its own
 * fills left it, and the deal is then held to its position. Drives the real
 * `loadMinigrids` and `checkOrders` (`cutLadderRestart.harness.ts`).
 *
 * Fixture ids and numbers are synthetic. This file is public.
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  cutLadderRestart,
  sumQty,
  type CutMinigrid,
  type GridFill,
  type Line,
} from './cutLadderRestart.harness'

const SOLD = '000000000000000000000c01'
const CUT = '000000000000000000000c02'
const WHOLE = '000000000000000000000c03'

const base = { precision: 2, minAmount: 0.05, position: 1.7 }

for (const isLong of [true, false]) {
  /** Prices are a long's; a short is the mirror around 100. */
  const flip = (l: Line[]): Line[] =>
    l
      .map(([p, q]): Line => [isLong ? p : 200 - p, q])
      .sort((a, b) => a[0] - b[0])
  const entry = (qty: number, status?: string): GridFill => ({
    side: isLong ? 'BUY' : 'SELL',
    qty,
    status,
  })
  const exit = (qty: number, status?: string): GridFill => ({
    side: isLong ? 'SELL' : 'BUY',
    qty,
    status,
  })
  const near = flip([
    [101, 0.2],
    [102, 0.2],
    [103, 0.2],
  ])
  const five = flip([
    [111, 0.1],
    [112, 0.1],
    [113, 0.1],
    [114, 0.1],
    [115, 0.1],
  ])
  const far = flip([
    [121, 0.2],
    [122, 0.2],
  ])
  /** Everything sold, then one entry at the lowest level: it holds 0.10. */
  const sold = (over: Partial<CutMinigrid> = {}): CutMinigrid => ({
    id: SOLD,
    full: five,
    snapshot: five,
    opening: five,
    entries: flip([[98, 0.1]]),
    fills: [...five.map(([, q]) => exit(q)), entry(0.1)],
    ...over,
  })
  /** Cut in the snapshot, on the book and in its row: it holds 0.60. */
  const cut = (over: Partial<CutMinigrid> = {}): CutMinigrid => ({
    id: CUT,
    full: near,
    snapshot: flip([[101, 0.11]]),
    row: flip([[101, 0.05]]),
    opening: near,
    entries: flip([[97, 0.2]]),
    fills: [exit(0.2), entry(0.2)],
    ...over,
  })
  const whole = (over: Partial<CutMinigrid> = {}): CutMinigrid => ({
    id: WHOLE,
    full: far,
    snapshot: far,
    opening: far,
    fills: [],
    ...over,
  })
  const restart = (
    minigrids: CutMinigrid[],
    opts: Partial<Parameters<typeof cutLadderRestart>[0]> = {},
  ) =>
    cutLadderRestart({
      isLong,
      futures: !isLong,
      ...base,
      minigrids,
      ...opts,
    })

  describe(`a start sizes each minigrid to its fills, ${isLong ? 'spot long' : 'futures short'} (spec 632)`, function () {
    this.timeout(240000)

    for (const fromMongo of [false, true]) {
      const from = fromMongo ? 'the database' : 'the snapshot'
      it(`§4.3 exits over the holding are shortened, farthest first, from ${from}`, async () => {
        const r = await restart([sold(), whole()], { fromMongo })
        expect(r.loaded[0]).to.deep.equal(flip([[111, 0.1]]))
        expect(r.loaded[1]).to.deep.equal(far)
        expect(r.ladder(SOLD, r.entry)).to.deep.equal(flip([[98, 0.1]]))
      })
    }

    it('§4.4 a ladder its row says is short is built again, entries kept', async () => {
      const r = await restart([cut(), whole()])
      expect(r.loaded[0]).to.deep.equal(near)
      expect(r.loaded[1]).to.deep.equal(far)
      expect(r.ladder(CUT, r.entry)).to.deep.equal(flip([[97, 0.2]]))
    })

    it('§4.4 the rebuild is held to the holding', async () => {
      // Its nearest exit filled and is not bought back: 0.40 of 0.60 held.
      const r = await restart([cut({ fills: [exit(0.2)] })])
      expect(sumQty(r.loaded[0])).to.equal(0.4)
    })

    it('§4.6 the deal is then held to its position', async () => {
      const r = await restart([cut(), sold(), whole()], { position: 0.8 })
      expect(sumQty(r.loaded.flat())).to.equal(0.8)
      expect(r.loaded[0]).to.deep.equal(near)
      const { book } = await r.reconcile()
      expect(sumQty(book)).to.be.at.most(0.8)
    })

    it('§4.7.1 the exit resting at a cut size is replaced, the missing ones placed', async () => {
      const r = await restart([cut(), whole()])
      const { cancelled, placed, entriesTouched } = await r.reconcile()
      expect(cancelled.map(([p]) => p)).to.deep.equal(
        flip([[101, 0]]).map(([p]) => p),
      )
      expect(placed).to.deep.equal(near)
      expect(entriesTouched).to.equal(0)
    })

    it('§4.7.2 resting exits over the holding are pulled within the position', async () => {
      const r = await restart([sold(), whole()])
      const { cancelled, placed, book, entriesTouched } = await r.reconcile()
      expect(cancelled.map(([p]) => p)).to.deep.equal(
        five.map(([p]) => p).filter((p) => p !== (isLong ? 111 : 89)),
      )
      expect(placed).to.deep.equal([])
      expect(entriesTouched).to.equal(0)
      expect(sumQty(book)).to.equal(0.5)
    })

    it('§4.8 a fill after the load ends it', async () => {
      const r = await restart([cut(), whole()])
      r.bot.getMinigrid(CUT).schema.transactions.buy += 1
      const { cancelled } = await r.reconcile()
      expect(cancelled).to.deep.equal([])
    })

    it('§4.9 the next restart sends nothing', async () => {
      const first = await restart([cut(), sold(), whole()])
      await first.reconcile()
      const [a, b] = first.loaded
      const next = await restart([
        cut({ snapshot: a }),
        sold({ snapshot: b }),
        whole(),
      ])
      expect(next.loaded).to.deep.equal(first.loaded)
      const { placed, cancelled } = await next.reconcile()
      expect([placed, cancelled]).to.deep.equal([[], []])
    })

    it('§4.5 a difference that rounding explains changes nothing', async () => {
      const more = flip([
        [101, 0.21],
        [102, 0.2],
        [103, 0.2],
      ])
      const r = await restart([
        cut({ full: more, snapshot: more, row: undefined }),
      ])
      expect(r.loaded[0]).to.deep.equal(more)
      const { placed, cancelled } = await r.reconcile()
      expect([placed, cancelled]).to.deep.equal([[], []])
    })

    it('§4.1 a settings change builds the ladders at the holding too', async () => {
      const r = await restart([cut(), sold(), whole()])
      r.bot.findDiffCombo = async () => []
      r.bot.saveMinigridToRedis = () => undefined
      await r.bot.getOrdersToRestartAfterSettingsUpdate(r.dealId)
      expect(r.ladder(SOLD, r.exit)).to.deep.equal(flip([[111, 0.1]]))
      expect(r.ladder(CUT, r.exit)).to.deep.equal(near)
      expect(r.ladder(WHOLE, r.exit)).to.deep.equal(far)
    })

    describe('§4.2 without a holding the minigrid is left as it was', () => {
      const same = async (
        minigrid: CutMinigrid,
        opts: Partial<Parameters<typeof cutLadderRestart>[0]> = {},
      ) => {
        const r = await restart([minigrid, whole()], opts)
        const before = await restart(
          [{ ...minigrid, fills: undefined }, whole({ fills: undefined })],
          opts,
        )
        expect(r.loaded).to.deep.equal(before.loaded)
        const [now, then] = [await r.reconcile(), await before.reconcile()]
        expect(now).to.deep.equal(then)
        return r
      }
      it('1 the orders cannot be read', async () => {
        const r = await same(sold(), { ordersFail: true })
        expect(r.bot.warns.join()).to.contain('no store')
      })
      it('1 it booked another number of fills', async () => {
        await same(sold({ booked: { buy: 2, sell: 2 } }))
        await same(cut({ booked: { buy: 2, sell: 1 } }))
      })
      it('2 its opening order filled less than it opened with', async () => {
        await same(sold({ openingFill: 0.3 }))
        await same(cut({ openingFill: 0.3 }))
      })
      it('4 one of its orders filled in part', async () => {
        const fills = sold().fills!
        await same(
          sold({
            fills: [...fills, exit(0.05, 'PARTIALLY_FILLED')],
            booked: isLong ? { buy: 1, sell: 5 } : { buy: 5, sell: 1 },
          }),
        )
        await same(
          cut({
            fills: [exit(0.2), entry(0.2), entry(0.1, 'CANCELED')],
            booked: { buy: 1, sell: 1 },
          }),
        )
      })
      it('5 the deal or the minigrid had a funds change', async () => {
        await same(sold(), { deal: { fundsScale: [{ id: 'x', k: 2 }] } })
        await same(sold({ schema: { appliedFundsScale: ['x'] } }))
      })
      it('6 it holds less than one lot', async () => {
        await same(sold({ fills: five.map(([, q]) => exit(q)) }))
      })
      it('7 its exits are not held in base', async () => {
        await same(
          sold(),
          isLong ? { coinm: true, futures: true } : { futures: false },
        )
      })
      it('7 the deal has no position to read', async () => {
        await same(sold(), { position: 0 })
      })
      if (!isLong) {
        it('§4.10 its opening ladder cannot be built again', async () => {
          await same(
            sold({ schema: { initialBalances: { base: 0, quote: 12 } } }),
          )
        })
      }
    })
  })
}
