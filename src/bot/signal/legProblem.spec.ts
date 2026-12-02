import { describe, it } from 'mocha'
import { expect } from 'chai'
import { LEG_START_GRACE_MS, findLegProblem, legProblemOf } from './legProblem'

const now = 1_800_000_000_000
const long = (status: string, statusReason?: string) => ({
  strategy: 'LONG',
  status,
  ...(statusReason ? { statusReason } : {}),
})
const short = (status: string) => ({ strategy: 'SHORT', status })

describe('spec 347 — Signal Bot side that is not running', () => {
  it('is nothing while both sides run, or while the bot is stopped', () => {
    expect(
      findLegProblem(
        { status: 'open', statusAt: 0, legs: [long('open'), short('open')] },
        now,
      ),
    ).to.equal(null)
    expect(
      findLegProblem(
        {
          status: 'closed',
          statusAt: 0,
          legs: [long('closed'), short('closed')],
        },
        now,
      ),
    ).to.equal(null)
  })

  it('does not flag a side still starting (no flicker on a normal start)', () => {
    const statusAt = now - (LEG_START_GRACE_MS - 1)
    expect(
      findLegProblem(
        { status: 'open', statusAt, legs: [long('closed'), short('open')] },
        now,
      ),
    ).to.equal(null)
  })

  it('flags a side that stayed closed past the start grace', () => {
    const statusAt = now - LEG_START_GRACE_MS
    expect(
      findLegProblem(
        { status: 'open', statusAt, legs: [long('open'), short('closed')] },
        now,
      ),
    ).to.deep.equal({ side: 'short', status: 'closed' })
  })

  it('flags both sides, and a bot started before statusAt existed', () => {
    expect(
      findLegProblem(
        { status: 'open', legs: [long('closed'), short('closed')] },
        now,
      ),
    ).to.deep.equal({ side: 'both', status: 'closed' })
  })

  it('flags a side in error at once, error first', () => {
    expect(
      findLegProblem(
        {
          status: 'open',
          statusAt: now,
          legs: [long('error', 'Insufficient balance'), short('open')],
        },
        now,
      ),
    ).to.deep.equal({
      side: 'long',
      status: 'error',
      statusReason: 'Insufficient balance',
    })
  })

  it('reads the reason from the bot message, else says what to do', () => {
    const finding = { side: 'long' as const, status: 'closed' }
    expect(
      legProblemOf(finding, {
        message: 'Leverage in active position is 5, but in settings 3.',
        time: 7,
      }),
    ).to.deep.equal({
      side: 'long',
      status: 'closed',
      reason:
        'The long side is not running: Leverage in active position is 5, but in settings 3.',
      at: 7,
    })
    expect(legProblemOf(finding).reason).to.match(
      /long side of this Signal Bot is not running: it did not start/,
    )
    expect(
      legProblemOf({ side: 'both', status: 'closed' }, { message: 'x' }).reason,
    ).to.equal('Neither side is running: x')
  })
})
