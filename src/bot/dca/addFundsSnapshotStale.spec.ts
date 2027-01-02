/** Spec 644 §1.1, §1.3-§1.5: which copy of a deal a restart keeps. */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  addFundsRestartFilter,
  addFundsSnapshotStale,
  isBookedFundsRow,
} from './addFundsSnapshotStale'

const a = { price: 100, qty: 1 }
const b = { price: 90, qty: 2, id: 'b' }
const stale = (snapshot: any, stored: any) =>
  addFundsSnapshotStale({ funds: snapshot }, { funds: stored })

describe('a snapshot that lacks added funds (spec 644)', () => {
  it('§1.1 the stored deal wins when it lists a fill the snapshot lacks', () => {
    expect(stale([], [a])).to.be.a('string')
    expect(stale(undefined, [a])).to.be.a('string')
    expect(stale([a], [a, b])).to.be.a('string')
    expect(stale([a, a], [a, b])).to.be.a('string')
  })

  it('§1.3 a snapshot with the same fills is kept', () => {
    expect(stale([], [])).to.equal(null)
    expect(stale(undefined, null)).to.equal(null)
    expect(stale([a, b], [a, b])).to.equal(null)
    expect(stale([{ ...a, id: 'a' }], [a])).to.equal(null)
    expect(stale([a], [a, a])).to.equal(null)
  })

  it('§1.4 a snapshot with a fill the database lacks is kept', () => {
    expect(stale([a], [])).to.equal(null)
    expect(stale([a, b], [a])).to.equal(null)
    expect(stale([a], [b])).to.equal(null)
    expect(stale([a], [b, { ...b, id: 'c' }])).to.equal(null)
  })

  it('reads only deals with more fills than the snapshot lists', () => {
    expect(
      addFundsRestartFilter([
        { _id: 'x' },
        { _id: 'y', funds: [a, b] },
        { _id: 'z', funds: [a, a] },
      ]),
    ).to.deep.equal([
      { _id: 'x', 'funds.0': { $exists: true } },
      { _id: 'y', 'funds.2': { $exists: true } },
      { _id: 'z', 'funds.1': { $exists: true } },
    ])
  })

  it('§1.5 keeps only the order of a fill the stored deal lists', () => {
    const row = {
      clientOrderId: 'o',
      addFundsId: 'b',
      status: 'CANCELED',
      price: '90',
      executedQty: '2',
    }
    const keeps = (over: any, funds: any = [a, b]) =>
      isBookedFundsRow({ funds }, { ...row, ...over })
    expect(keeps({})).to.equal(true)
    expect(keeps({ status: 'FILLED' })).to.equal(true)
    expect(keeps({}, [a])).to.equal(false)
    expect(keeps({}, [])).to.equal(false)
    expect(keeps({ addFundsId: undefined })).to.equal(false)
    expect(keeps({ status: 'NEW' })).to.equal(false)
    expect(keeps({ executedQty: '0' })).to.equal(false)
  })
})
