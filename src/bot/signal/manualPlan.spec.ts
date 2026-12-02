process.env.NODE_ENV = 'testing'

/**
 * Spec 347 — manual actions (enterLong / exitLong / enterShort / exitShort).
 *
 * Run: `npm test` (mocha) from `core/`.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { manualPlan } from './manualPlan'
import type { HeldPosition, SignalPlan } from './signalPlanTypes'

const none: HeldPosition = { long: false, short: false }
const long: HeldPosition = { long: true, short: false }
const short: HeldPosition = { long: false, short: true }
const opts = {
  allowShort: true,
  reverseOnOpposite: true,
  sizeFromSignal: false,
}

const steps = (p: SignalPlan) => (p.kind === 'steps' ? p.steps : p.kind)

describe('spec 347 — manualPlan', () => {
  it('enter on flat opens', () => {
    expect(steps(manualPlan('enterLong', undefined, none, opts))).to.deep.equal(
      [{ kind: 'open', side: 'long' }],
    )
    expect(
      steps(manualPlan('enterShort', undefined, none, opts)),
    ).to.deep.equal([{ kind: 'open', side: 'short' }])
  })

  it('enter size sets the new deal size only with sizeFromSignal', () => {
    expect(steps(manualPlan('enterLong', 25, none, opts))).to.deep.equal([
      { kind: 'open', side: 'long' },
    ])
    expect(
      steps(
        manualPlan('enterLong', '25', none, { ...opts, sizeFromSignal: true }),
      ),
    ).to.deep.equal([{ kind: 'open', side: 'long', size: 25 }])
  })

  it('enter on the same side adds funds (size, else one base order)', () => {
    expect(steps(manualPlan('enterLong', undefined, long, opts))).to.deep.equal(
      [{ kind: 'add', side: 'long' }],
    )
    expect(steps(manualPlan('enterLong', 40, long, opts))).to.deep.equal([
      { kind: 'add', side: 'long', amount: 40 },
    ])
  })

  it('enter on the opposite side closes, settles, opens', () => {
    expect(
      steps(manualPlan('enterLong', undefined, short, opts)),
    ).to.deep.equal([
      { kind: 'close', side: 'short' },
      { kind: 'settle', side: 'short' },
      { kind: 'open', side: 'long' },
    ])
  })

  it('reverseOnOpposite off → refused', () => {
    expect(
      manualPlan('enterShort', undefined, long, {
        ...opts,
        reverseOnOpposite: false,
      }).kind,
    ).to.equal('refused')
  })

  it('exit closes, or reduces by size %', () => {
    expect(steps(manualPlan('exitLong', undefined, long, opts))).to.deep.equal([
      { kind: 'close', side: 'long' },
    ])
    expect(steps(manualPlan('exitLong', 100, long, opts))).to.deep.equal([
      { kind: 'close', side: 'long' },
    ])
    expect(steps(manualPlan('exitShort', '30', short, opts))).to.deep.equal([
      { kind: 'reduce', side: 'short', perc: 30 },
    ])
  })

  it('exit with nothing to exit → no-op', () => {
    expect(manualPlan('exitLong', undefined, none, opts).kind).to.equal('noop')
    expect(manualPlan('exitShort', undefined, long, opts).kind).to.equal('noop')
  })

  it('short side off → enterShort refused, exitShort no-op', () => {
    const spot = { ...opts, allowShort: false }
    expect(manualPlan('enterShort', undefined, none, spot).kind).to.equal(
      'refused',
    )
    expect(manualPlan('exitShort', undefined, none, spot).kind).to.equal('noop')
  })

  it('refuses bad sizes and unrendered placeholders', () => {
    for (const bad of ['{{strategy.order.contracts}}', 'abc', -5, 0, '0']) {
      expect(manualPlan('enterLong', bad, none, opts).kind).to.equal('refused')
    }
  })

  it('refuses an unknown action', () => {
    expect(manualPlan('buyMore', undefined, none, opts).kind).to.equal(
      'refused',
    )
  })
})
