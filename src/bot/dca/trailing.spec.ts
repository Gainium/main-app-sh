process.env.NODE_ENV = 'testing'

/**
 * Spec `408` §3 / §8.3 — the trailing state function reproduces every case of
 * `specs/408.trailing-fixtures.json` (shared with the backtester), plus the
 * pure helpers the engine uses around it.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { readFileSync } from 'fs'
import { join } from 'path'
import {
  joinLevels,
  startTrail,
  stepTrail,
  trailExpireMsOf,
  trailFireExecution,
  trailPercOf,
  fundsTrailSide,
  entryTrailSide,
  exitTrailSide,
  levelReached,
  stepComboPnlTrail,
  type ComboPnlTrailState,
  type TrailSide,
} from './trailing'

type FixtureCase = {
  name: string
  kind?: string
  tpPerc?: number
  side: TrailSide
  d: number
  start: number
  path: number[]
  times?: number[]
  expire_ms?: number
  on_expire?: 'cancel' | 'market'
  levels?: number[]
  expected: {
    fireIndex: number | null
    triggerPrice?: number | null
    fireAt?: number
    peak?: number
    best?: number
    levels?: number[]
    expiredAt?: number
    outcome?: 'cancel' | 'market'
  }
}

const fixtures = JSON.parse(
  readFileSync(
    join(__dirname, '..', '..', '..', 'specs', '408.trailing-fixtures.json'),
    'utf8',
  ),
) as { cases: FixtureCase[] }

const close = (a: number, b: number) =>
  Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))

/** Run one fixture the way the engine runs a trail: start, then each update. */
const run = (c: FixtureCase) => {
  const t0 = c.times?.[0] ?? 0
  let state = startTrail({
    side: c.side,
    d: c.d,
    price: c.start,
    now: t0,
    expireMs: c.expire_ms ?? 0,
  })
  let levels: number[] = c.levels
    ? joinLevels(c.side, c.levels, c.start, [])
    : []
  for (let i = 0; i < c.path.length; i++) {
    const price = c.path[i]
    const now = c.times?.[i] ?? t0 + i
    const step = stepTrail(state, { side: c.side, d: c.d, price, now })
    if (step.expired) {
      return {
        fireIndex: c.on_expire === 'market' ? i : null,
        expiredAt: i,
        outcome: c.on_expire ?? 'cancel',
        triggerPrice: null,
        state,
        levels,
      }
    }
    state = step.state
    if (step.fired) {
      return { fireIndex: i, triggerPrice: state.trigger, state, levels }
    }
    if (c.levels) {
      levels = joinLevels(c.side, c.levels, price, levels)
    }
  }
  return { fireIndex: null, triggerPrice: state.trigger, state, levels }
}

describe('spec 408 §3 — trailing fixtures (specs/408.trailing-fixtures.json)', () => {
  it('has cases', () => {
    expect(fixtures.cases.length).to.be.greaterThan(0)
  })
  for (const c of fixtures.cases) {
    if (c.kind === 'combo-pnl') {
      continue
    }
    it(c.name, () => {
      const r = run(c)
      expect(r.fireIndex, 'fireIndex').to.equal(c.expected.fireIndex)
      if (c.expected.triggerPrice === null) {
        expect(r.triggerPrice).to.equal(null)
      } else {
        expect(r.triggerPrice, 'triggerPrice').to.be.a('number')
        expect(
          close(r.triggerPrice as number, c.expected.triggerPrice as number),
          `trigger ${r.triggerPrice} vs ${c.expected.triggerPrice}`,
        ).to.equal(true)
      }
      if (c.expected.best !== undefined) {
        expect(close(r.state.best, c.expected.best), 'best').to.equal(true)
      }
      if (c.expected.levels) {
        expect(r.levels).to.deep.equal(c.expected.levels)
      }
      if (c.expected.expiredAt !== undefined) {
        expect((r as { expiredAt?: number }).expiredAt).to.equal(
          c.expected.expiredAt,
        )
        expect((r as { outcome?: string }).outcome).to.equal(
          c.expected.outcome,
        )
      }
    })
  }
})

describe('spec 408 §6.3 — combo net-profit trailing (combo-pnl fixtures)', () => {
  const cases = fixtures.cases.filter((c) => c.kind === 'combo-pnl')
  it('has combo-pnl cases', () => {
    expect(cases.length).to.be.greaterThan(0)
  })
  for (const c of cases) {
    it(c.name, () => {
      let state: ComboPnlTrailState = null
      let fireIndex: number | null = null
      let fireAt: number | null = null
      for (let i = 0; i < c.path.length; i++) {
        const step = stepComboPnlTrail(state, {
          pnl: c.path[i],
          tpPerc: c.tpPerc as number,
          d: c.d,
        })
        state = step.state
        if (step.fired) {
          fireIndex = i
          fireAt = state?.fireAt ?? null
          break
        }
      }
      expect(fireIndex, 'fireIndex').to.equal(c.expected.fireIndex)
      if (c.expected.fireAt !== undefined) {
        expect(close(fireAt as number, c.expected.fireAt), `fireAt ${fireAt}`).to.equal(true)
      }
      if (c.expected.peak !== undefined) {
        expect(close(state?.peak as number, c.expected.peak), 'peak').to.equal(true)
      }
    })
  }
  it('a gap from above the fire level to below 0 fires, not disarms', () => {
    const s = stepComboPnlTrail({ peak: 4.5, fireAt: 3.5 }, { pnl: -1, tpPerc: 3, d: 1 })
    expect(s.fired).to.equal(true)
    expect(s.disarmed).to.equal(false)
  })
  it('arming never closes; a new peak never fires', () => {
    const a = stepComboPnlTrail(null, { pnl: 3, tpPerc: 3, d: 1 })
    expect(a.armed).to.equal(true)
    expect(a.fired).to.equal(false)
    const b = stepComboPnlTrail(a.state, { pnl: 5, tpPerc: 3, d: 1 })
    expect(b.fired).to.equal(false)
    expect(b.state).to.deep.equal({ peak: 5, fireAt: 4 })
  })
  it('a fire level at or below 0 never fires; the floor disarms', () => {
    const s = stepComboPnlTrail({ peak: 1.5, fireAt: -0.5 }, { pnl: -0.6, tpPerc: 1, d: 2 })
    expect(s.disarmed).to.equal(true)
    expect(s.fired).to.equal(false)
    expect(s.state).to.equal(null)
  })
})

describe('spec 408 §3.1 — step rules', () => {
  it('a single update never both sets a new extreme and fires', () => {
    const s = startTrail({ side: 'buy', d: 1, price: 100, now: 0 })
    const step = stepTrail(s, { side: 'buy', d: 1, price: 99, now: 1 })
    expect(step.fired).to.equal(false)
    expect(step.state.best).to.equal(99)
  })
  it('the trigger never moves back', () => {
    let s = startTrail({ side: 'sell', d: 2, price: 100, now: 0 })
    s = stepTrail(s, { side: 'sell', d: 2, price: 110, now: 1 }).state
    const before = s.trigger
    s = stepTrail(s, { side: 'sell', d: 2, price: 109, now: 2 }).state
    expect(s.trigger).to.equal(before)
  })
  it('an unusable price changes nothing', () => {
    const s = startTrail({ side: 'buy', d: 1, price: 100, now: 0 })
    const step = stepTrail(s, { side: 'buy', d: 1, price: NaN, now: 1 })
    expect(step.state).to.deep.equal(s)
    expect(step.fired).to.equal(false)
  })
  it('expiry is tested before the price', () => {
    const s = startTrail({
      side: 'buy',
      d: 1,
      price: 100,
      now: 0,
      expireMs: 1000,
    })
    const step = stepTrail(s, { side: 'buy', d: 1, price: 200, now: 1000 })
    expect(step.expired).to.equal(true)
    expect(step.fired).to.equal(false)
  })
})

describe('spec 408 — sides, settings and fire execution', () => {
  it('sides (§3.1)', () => {
    expect(entryTrailSide(true)).to.equal('buy')
    expect(entryTrailSide(false)).to.equal('sell')
    expect(exitTrailSide(true)).to.equal('sell')
    expect(fundsTrailSide('add', true)).to.equal('buy')
    expect(fundsTrailSide('reduce', true)).to.equal('sell')
    expect(fundsTrailSide('reduce', false)).to.equal('buy')
    expect(levelReached('buy', 90, 89.9)).to.equal(true)
    expect(levelReached('sell', 90, 89.9)).to.equal(false)
  })
  it('trailPerc defaults to 1 and stays in 0.1–10 (§2.1)', () => {
    expect(trailPercOf(undefined)).to.equal(1)
    expect(trailPercOf({ trailPerc: 0.5 })).to.equal(0.5)
    expect(trailPercOf({ trailPerc: 0 })).to.equal(1)
    expect(trailPercOf({ trailPerc: 11 })).to.equal(1)
  })
  it('expiry in ms; 0 / absent = none', () => {
    expect(trailExpireMsOf(undefined)).to.equal(0)
    expect(trailExpireMsOf({ trailExpireMin: 0 })).to.equal(0)
    expect(trailExpireMsOf({ trailExpireMin: 5 })).to.equal(300_000)
  })
  it('a stored limit with trail runs as market (§2.3)', () => {
    expect(
      trailFireExecution({ mode: 'limit', trail: true, timeoutSec: 5 }, 'entry'),
    ).to.deep.equal({ mode: 'market' })
  })
  it('modes offered while trailing are kept, trail fields dropped', () => {
    expect(
      trailFireExecution(
        { mode: 'chase', trail: true, trailPerc: 2, repriceSec: 15 },
        'dca',
      ),
    ).to.deep.equal({ mode: 'chase', repriceSec: 15 })
    expect(trailFireExecution({ mode: 'split', slices: 3 }, 'dca')).to.deep.equal(
      { mode: 'market' },
    )
    expect(
      trailFireExecution({ mode: 'split', slices: 3 }, 'tp', true),
    ).to.deep.equal({ mode: 'market' })
    expect(trailFireExecution({ mode: 'split', slices: 3 }, 'tp')).to.deep.equal({
      mode: 'split',
      slices: 3,
    })
    expect(trailFireExecution(null, 'sl')).to.deep.equal({ mode: 'market' })
  })
})
