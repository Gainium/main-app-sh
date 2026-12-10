process.env.NODE_ENV = 'testing'

/**
 * Spec 408 §12 beta gate: which writes may switch the new trailing parts on.
 * The resolver is injected; no database.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, afterEach } from 'mocha'
import { expect } from 'chai'
import {
  TRAILING_NOT_AVAILABLE,
  TRAILING_PAPER_ONLY,
  newTrailingParts,
  setTrailingAccessResolver,
  trailingFundsRefusal,
  trailingSettingsRefusal,
} from './trailingExecutionGate'

const trail = { mode: 'market' as const, trail: true, trailPerc: 1 }

describe('spec 408 trailing beta gate', () => {
  afterEach(() => setTrailingAccessResolver(null))

  it('finds only the gated parts a write switches on', () => {
    expect(newTrailingParts({ entryExecution: trail }, null, false)).to.eql([
      'base order',
    ])
    expect(newTrailingParts({ dcaExecution: trail }, {}, false)).to.eql([
      'DCA orders',
    ])
    // Already stored: an echoing edit is not a new use.
    expect(
      newTrailingParts(
        { entryExecution: trail, dcaExecution: trail },
        { entryExecution: trail, dcaExecution: trail },
        false,
      ),
    ).to.eql([])
    // Trailing take profit is gated on combo bots only.
    expect(newTrailingParts({ trailingTp: true }, {}, false)).to.eql([])
    expect(newTrailingParts({ trailingTp: true }, {}, true)).to.eql([
      'take profit',
    ])
    expect(
      newTrailingParts({ trailingTp: true }, { trailingTp: true }, true),
    ).to.eql([])
    // Switching off is never gated.
    expect(
      newTrailingParts(
        { entryExecution: { mode: 'market' } },
        { entryExecution: trail },
        false,
      ),
    ).to.eql([])
  })

  it('allows everyone when no resolver is installed (self-hosted)', async () => {
    expect(
      await trailingSettingsRefusal('u', false, { dcaExecution: trail }, null, false),
    ).to.equal(null)
    expect(await trailingFundsRefusal('u', false, trail)).to.equal(null)
  })

  it('refuses a user without access, and a paper-only tester in live', async () => {
    setTrailingAccessResolver(async (id) =>
      id === 'alpha'
        ? { access: true, liveAllowed: true }
        : id === 'tester'
          ? { access: true, liveAllowed: false }
          : { access: false, liveAllowed: false },
    )
    const next = { entryExecution: trail }
    expect(await trailingSettingsRefusal('none', true, next, null, false)).to.equal(
      TRAILING_NOT_AVAILABLE,
    )
    expect(await trailingSettingsRefusal('tester', true, next, null, false)).to.equal(
      null,
    )
    expect(
      await trailingSettingsRefusal('tester', false, next, null, false),
    ).to.equal(TRAILING_PAPER_ONLY)
    expect(await trailingSettingsRefusal('alpha', false, next, null, false)).to.equal(
      null,
    )
    expect(await trailingFundsRefusal('none', true, trail)).to.equal(
      TRAILING_NOT_AVAILABLE,
    )
    expect(
      await trailingFundsRefusal('none', true, { mode: 'market' }),
    ).to.equal(null)
    // Nothing gated in the write: no resolver call needed, no refusal.
    expect(await trailingSettingsRefusal('none', false, {}, null, true)).to.equal(
      null,
    )
  })

  it('refuses when the resolver fails', async () => {
    setTrailingAccessResolver(async () => {
      throw new Error('db down')
    })
    expect(await trailingFundsRefusal('u', true, trail)).to.equal(
      TRAILING_NOT_AVAILABLE,
    )
  })
})
