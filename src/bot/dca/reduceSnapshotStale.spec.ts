/** Spec 474 §1.2, §1.3: which restored deals are older than a booked reduce. */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  isMultiTarget,
  reduceRestartFilter,
  reduceSnapshotStale,
} from './reduceSnapshotStale'

const fill = { price: 100, qty: 1 }

describe('a reduce booked after the snapshot (spec 474)', () => {
  it('§1.2 the stored deal wins when it holds a reduce the snapshot lacks', () => {
    expect(reduceSnapshotStale({}, { reduceFunds: [fill] })).to.be.a('string')
    expect(
      reduceSnapshotStale(
        { reduceFunds: [fill] },
        { reduceFunds: [fill, fill] },
      ),
    ).to.be.a('string')
  })

  it('§1.2 the snapshot is kept when it is current or newer', () => {
    expect(reduceSnapshotStale({}, { reduceFunds: null })).to.equal(null)
    expect(
      reduceSnapshotStale({ reduceFunds: [fill] }, { reduceFunds: [fill] }),
    ).to.equal(null)
    expect(reduceSnapshotStale({ reduceFunds: [fill] }, {})).to.equal(null)
  })

  it('§1.2 only a deal with one entry past the snapshot is read', () => {
    expect(
      reduceRestartFilter([{ _id: 'a' }, { _id: 'b', reduceFunds: [fill] }]),
    ).to.deep.equal([
      { _id: 'a', 'reduceFunds.0': { $exists: true } },
      { _id: 'b', 'reduceFunds.1': { $exists: true } },
    ])
  })

  it('§1.3 one target, or targets switched off, is not a multi-target deal', () => {
    expect(isMultiTarget({ useMultiTp: true, multiTp: [1, 2] })).to.equal(true)
    expect(isMultiTarget({ useMultiTp: true, multiTp: [1] })).to.equal(false)
    expect(isMultiTarget({ useMultiTp: false, multiTp: [1, 2] })).to.equal(
      false,
    )
    expect(isMultiTarget({})).to.equal(false)
  })
})
