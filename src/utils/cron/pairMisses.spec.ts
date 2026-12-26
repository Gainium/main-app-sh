process.env.NODE_ENV = 'testing'

/** When an absent pair is due for removal. Enforces specs/500 §1.2. */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { missDue, nextMiss } from './pairMisses'

const H = 3600_000
const now = 1_800_000_000_000

describe('pair miss record (spec 500 §1.2)', () => {
  it('starts at the first absence and then only counts', () => {
    const first = nextMiss(undefined, now)
    expect(first).to.deep.equal({ since: now, syncs: 1 })
    expect(nextMiss(first, now + H)).to.deep.equal({ since: now, syncs: 2 })
  })

  it('is due at 24 hours and 12 syncs, and not before either', () => {
    expect(missDue({ since: now - 24 * H, syncs: 12 }, now)).to.equal(true)
    expect(missDue({ since: now - 24 * H + 1, syncs: 12 }, now)).to.equal(false)
    expect(missDue({ since: now - 24 * H, syncs: 11 }, now)).to.equal(false)
    expect(missDue({ since: now - 90 * 24 * H, syncs: 2 }, now)).to.equal(false)
    expect(missDue({ since: now - H, syncs: 100 }, now)).to.equal(false)
  })
})
