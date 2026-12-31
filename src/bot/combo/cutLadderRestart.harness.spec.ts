/**
 * Main-app spec 629: a restart gives a ladder that an older rule had cut its
 * lines back, and the cap (spec 628) then chooses which ones wait.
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
  type Line,
} from './cutLadderRestart.harness'

const NEAR = '000000000000000000000a01'
const FAR = '000000000000000000000a02'

/** Near minigrid 3 x 0.20, far one 3 x 0.15: 1.05 held, position 0.80. */
const flip = (isLong: boolean, l: Line[]): Line[] =>
  l.map(([p, q]) => [isLong ? p : 200 - p, q])
const cutBook = (isLong = true): CutMinigrid[] => [
  {
    id: NEAR,
    full: flip(isLong, [
      [101, 0.2],
      [102, 0.2],
      [103, 0.2],
    ]),
    // Largest first took the near lines: one lot and a part left.
    snapshot: flip(isLong, [
      [101, 0.01],
      [103, 0.34 - 0.2],
    ]),
    entries: flip(isLong, [
      [98, 0.2],
      [99, 0.2],
    ]),
  },
  {
    id: FAR,
    full: flip(isLong, [
      [111, 0.15],
      [112, 0.15],
      [113, 0.15],
    ]),
    snapshot: flip(isLong, [
      [111, 0.15],
      [112, 0.15],
      [113, 0.15],
    ]),
  },
]
const base = { precision: 2, minAmount: 0.05, position: 0.8 }

describe('a restart from a snapshot with an already-cut ladder (spec 629)', function () {
  this.timeout(240000)

  for (const isLong of [true, false]) {
    const kind = isLong ? 'long' : 'futures short'

    it(`§4.1 §4.3 a ${kind} loads its near exits whole and its far ones cut`, async () => {
      const r = await cutLadderRestart({
        ...base,
        isLong,
        futures: !isLong,
        minigrids: cutBook(isLong),
      })
      const at = (p: number) => (isLong ? p : 200 - p)
      const near = r.loaded[0].map(([p, q]) => [at(p), q])
      expect(near.sort((a, b) => a[0] - b[0])).to.deep.equal([
        [101, 0.2],
        [102, 0.2],
        [103, 0.2],
      ])
      expect(sumQty(r.loaded.flat())).to.equal(0.8)
      expect(r.bot.warns).to.deep.equal([])
    })

    it(`§4.4 the restart places a ${kind}'s near exits and pulls the far ones`, async () => {
      const r = await cutLadderRestart({
        ...base,
        isLong,
        futures: !isLong,
        minigrids: cutBook(isLong),
      })
      const at = (p: number) => (isLong ? p : 200 - p)
      const { book, cancelled, entriesTouched } = await r.reconcile()
      const prices = book.map(([p]) => at(p))
      expect(prices).to.include.members([101, 102, 103])
      expect(cancelled.map(([p]) => at(p))).to.include(113)
      expect(prices).to.not.include(113)
      expect(sumQty(book)).to.be.at.most(0.8)
      expect(entriesTouched).to.equal(0)
    })
  }

  it('§4.2 the entry lines and the stored minigrid are not changed', async () => {
    const r = await cutLadderRestart({ ...base, minigrids: cutBook() })
    expect(r.ladder(NEAR, r.entry)).to.deep.equal([
      [98, 0.2],
      [99, 0.2],
    ])
    expect(r.bot.saved).to.deep.equal([])
    expect(r.bot.getMinigrid(NEAR).schema.currentBalances.base).to.equal(0.6)
  })

  it('§4.5 the next restart, from what this one left, changes nothing', async () => {
    const first = await cutLadderRestart({ ...base, minigrids: cutBook() })
    const { book } = await first.reconcile()
    const again = cutBook().map((m, i) => ({ ...m, snapshot: first.loaded[i] }))
    const second = await cutLadderRestart({
      ...base,
      minigrids: again,
      resting: book.map((line) => ({
        id: line[0] < 110 ? NEAR : FAR,
        line,
      })),
    })
    expect(second.loaded).to.deep.equal(first.loaded)
    const next = await second.reconcile()
    expect(next.placed).to.deep.equal([])
    expect(next.cancelled).to.deep.equal([])
  })

  it('§4.1 a ladder that matches its balances is left as the snapshot has it', async () => {
    const r = await cutLadderRestart({
      ...base,
      position: 1.05,
      minigrids: cutBook().map((m) => ({ ...m, snapshot: m.full })),
    })
    expect(r.bot.generated).to.deep.equal([])
  })

  it('§4.1 a ladder a fill had trimmed, balances with it, is not cut', async () => {
    const lines: Line[] = [
      [101, 0.2],
      [102, 0.2],
      [103, 0.1],
    ]
    const [near, far] = cutBook()
    const r = await cutLadderRestart({
      ...base,
      position: 0.95,
      minigrids: [{ ...near, snapshot: lines, row: lines }, far],
    })
    expect(r.bot.generated).to.deep.equal([])
    expect(r.loaded[0]).to.deep.equal(lines)
  })

  for (const isLong of [true, false]) {
    it(`§4.2 a ${isLong ? 'long' : 'short'} gets back what the minigrid holds, not what its budget makes`, async () => {
      const [near, far] = cutBook(isLong)
      const r = await cutLadderRestart({
        ...base,
        isLong,
        futures: !isLong,
        position: 1.05,
        minigrids: [
          {
            ...near,
            row: flip(isLong, [
              [101, 0.2],
              [102, 0.2],
              [103, 0.1],
            ]),
          },
          far,
        ],
      })
      expect(sumQty(r.loaded[0])).to.be.within(0.49, 0.5)
    })
  }

  it('§4.6 a rebuild that fails leaves the snapshot ladder and says so', async () => {
    const minigrids = cutBook()
    const r = await cutLadderRestart({ ...base, minigrids, rebuildFails: true })
    expect(r.loaded.map((l) => l.length)).to.deep.equal([2, 3])
    expect(sumQty(r.loaded.flat())).to.equal(0.6)
    expect(r.bot.warns.join()).to.include('not rebuilt')
  })

  const untouched: [string, Partial<Parameters<typeof cutLadderRestart>[0]>][] =
    [
      ['a spot short', { isLong: false, minigrids: cutBook(false) }],
      ['a coin-margined deal', { futures: true, coinm: true }],
      ['a deal that reads no position', { position: 0 }],
      ['a deal that is not loaded', { noDeal: true }],
    ]
  for (const [name, over] of untouched) {
    it(`§4.6 ${name} is loaded as the snapshot has it`, async () => {
      const minigrids = over.minigrids ?? cutBook()
      const r = await cutLadderRestart({ ...base, minigrids, ...over })
      expect(r.bot.generated).to.deep.equal([])
      expect(r.loaded).to.deep.equal(
        minigrids.map((m) =>
          [...m.snapshot]
            .sort((a, b) => a[0] - b[0])
            .map(([p, q]) => [p, +q.toFixed(2)]),
        ),
      )
    })
  }
})
