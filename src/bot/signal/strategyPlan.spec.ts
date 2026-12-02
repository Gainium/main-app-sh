process.env.NODE_ENV = 'testing'

/**
 * Spec 347 — TradingView strategy mode: the alert is the target position.
 * Every row of the spec's decision table, plus the refusals and ratio edges.
 *
 * Run: `npm test` (mocha) from `core/`.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { strategyPlan, type StrategyPayload } from './strategyPlan'
import type { HeldPosition, SignalPlan } from './signalPlanTypes'

const none: HeldPosition = { long: false, short: false }
const long: HeldPosition = { long: true, short: false }
const short: HeldPosition = { long: false, short: true }
const futures = { allowShort: true, openOnReconcile: false }
const spot = { allowShort: false, openOnReconcile: false }

const s = (
  prev: string,
  now: string,
  prevSize = '0',
  size = '0',
  contracts = '1',
): StrategyPayload => ({
  order_action: 'buy',
  prev_market_position: prev,
  market_position: now,
  prev_market_position_size: prevSize,
  market_position_size: size,
  order_contracts: contracts,
})

const steps = (p: SignalPlan) => (p.kind === 'steps' ? p.steps : p.kind)

describe('spec 347 — strategyPlan', () => {
  it('flat + holds a deal → close it', () => {
    expect(
      steps(strategyPlan(s('long', 'flat', '1', '0'), long, futures)),
    ).to.deep.equal([{ kind: 'close', side: 'long' }])
    expect(
      steps(strategyPlan(s('short', 'flat'), short, futures)),
    ).to.deep.equal([{ kind: 'close', side: 'short' }])
  })

  it('flat + nothing → no-op', () => {
    expect(strategyPlan(s('long', 'flat'), none, futures).kind).to.equal('noop')
  })

  it('long, prev flat, nothing → open long', () => {
    expect(
      steps(strategyPlan(s('flat', 'long', '0', '1'), none, futures)),
    ).to.deep.equal([{ kind: 'open', side: 'long' }])
  })

  it('long, prev short, holds short → close short, settle, open long', () => {
    expect(
      steps(strategyPlan(s('short', 'long', '1', '1'), short, futures)),
    ).to.deep.equal([
      { kind: 'close', side: 'short' },
      { kind: 'settle', side: 'short' },
      { kind: 'open', side: 'long' },
    ])
  })

  it('long, prev short, nothing → open long (the close already happened)', () => {
    expect(
      steps(strategyPlan(s('short', 'long', '1', '1'), none, futures)),
    ).to.deep.equal([{ kind: 'open', side: 'long' }])
  })

  it('long, prev long, size down → reduce by contracts / prev size', () => {
    const plan = strategyPlan(s('long', 'long', '4', '3', '1'), long, futures)
    expect(steps(plan)).to.deep.equal([
      { kind: 'reduce', side: 'long', perc: 25 },
    ])
  })

  it('long, prev long, reduce ratio ≥ 0.999 → close', () => {
    expect(
      steps(
        strategyPlan(s('long', 'long', '1000', '0.5', '999.5'), long, futures),
      ),
    ).to.deep.equal([{ kind: 'close', side: 'long' }])
  })

  it('long, prev long, size up → add contracts / prev size of the position', () => {
    expect(
      steps(strategyPlan(s('long', 'long', '2', '3', '1'), long, futures)),
    ).to.deep.equal([{ kind: 'add', side: 'long', perc: 50 }])
  })

  it('without order_contracts the size difference is the change', () => {
    const p: StrategyPayload = {
      ...s('long', 'long', '4', '2'),
      order_contracts: undefined,
    }
    expect(steps(strategyPlan(p, long, futures))).to.deep.equal([
      { kind: 'reduce', side: 'long', perc: 50 },
    ])
  })

  it('size 0 change → no-op', () => {
    expect(
      strategyPlan(s('long', 'long', '2', '3', '0'), long, futures).kind,
    ).to.equal('noop')
    expect(
      strategyPlan(s('long', 'long', '2', '2', '0'), long, futures).kind,
    ).to.equal('noop')
  })

  it('prev size 0 with a change → refused', () => {
    expect(
      strategyPlan(s('long', 'long', '0', '2', '2'), long, futures).kind,
    ).to.equal('refused')
  })

  it('long, prev long, nothing held → reconcile no-op by default', () => {
    const plan = strategyPlan(s('long', 'long', '1', '2'), none, futures)
    expect(plan.kind).to.equal('noop')
    if (plan.kind === 'noop') expect(plan.reason).to.match(/Open on reconcile/)
  })

  it('long, prev long, nothing held → open when openOnReconcile', () => {
    expect(
      steps(
        strategyPlan(s('long', 'long', '1', '2'), none, {
          ...futures,
          openOnReconcile: true,
        }),
      ),
    ).to.deep.equal([{ kind: 'open', side: 'long' }])
  })

  it('long + bot holds short (any prev) → reconcile close short then open long', () => {
    for (const prev of ['flat', 'long', 'short']) {
      expect(
        steps(strategyPlan(s(prev, 'long', '1', '2'), short, futures)),
      ).to.deep.equal([
        { kind: 'close', side: 'short' },
        { kind: 'settle', side: 'short' },
        { kind: 'open', side: 'long' },
      ])
    }
  })

  it('short mirrors long', () => {
    expect(
      steps(strategyPlan(s('flat', 'short', '0', '1'), none, futures)),
    ).to.deep.equal([{ kind: 'open', side: 'short' }])
    expect(
      steps(strategyPlan(s('long', 'short', '1', '1'), long, futures)),
    ).to.deep.equal([
      { kind: 'close', side: 'long' },
      { kind: 'settle', side: 'long' },
      { kind: 'open', side: 'short' },
    ])
    expect(
      steps(strategyPlan(s('short', 'short', '2', '1', '1'), short, futures)),
    ).to.deep.equal([{ kind: 'reduce', side: 'short', perc: 50 }])
    expect(
      steps(strategyPlan(s('short', 'short', '2', '4', '2'), short, futures)),
    ).to.deep.equal([{ kind: 'add', side: 'short', perc: 100 }])
  })

  it('spot (no short): short target closes the long and never opens a short', () => {
    expect(
      steps(strategyPlan(s('long', 'short', '1', '1'), long, spot)),
    ).to.deep.equal([{ kind: 'close', side: 'long' }])
    expect(
      strategyPlan(s('flat', 'short', '0', '1'), none, spot).kind,
    ).to.equal('noop')
  })

  it('already holding the entered side on a fresh entry → no-op', () => {
    expect(
      strategyPlan(s('flat', 'long', '0', '1'), long, futures).kind,
    ).to.equal('noop')
  })

  it('refuses unrendered and empty placeholders', () => {
    for (const bad of ['{{strategy.market_position}}', '', '  ']) {
      const plan = strategyPlan(
        { ...s('flat', 'long'), market_position: bad },
        none,
        futures,
      )
      expect(plan.kind).to.equal('refused')
    }
    expect(
      strategyPlan(
        { ...s('flat', 'long'), prev_market_position: '{{x}}' },
        none,
        futures,
      ).kind,
    ).to.equal('refused')
  })

  it('refuses unknown positions and a missing block', () => {
    expect(strategyPlan(s('flat', 'sideways'), none, futures).kind).to.equal(
      'refused',
    )
    expect(strategyPlan(undefined, none, futures).kind).to.equal('refused')
  })

  it('refuses unreadable sizes when the change needs them', () => {
    expect(
      strategyPlan(
        s('long', 'long', '{{strategy.prev_market_position_size}}', '2'),
        long,
        futures,
      ).kind,
    ).to.equal('refused')
  })
})
