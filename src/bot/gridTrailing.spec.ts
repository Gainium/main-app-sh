process.env.NODE_ENV = 'testing'

/**
 * Spec 430 — grid trailing up / trailing down: the settings rules, the beta
 * gate and the stored state's validity. The planner itself is tested in
 * `@gainium/backtester` (test/spec430-grid-trailing.spec.ts); the engine move
 * is exercised end to end on the local paper stack.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, afterEach } from 'mocha'
import { expect } from 'chai'

import {
  GRID_TRAILING_NOT_AVAILABLE,
  GRID_TRAILING_PAPER_ONLY,
  gridTrailingRefusal,
  gridTrailingSettingsError,
  newGridTrailingParts,
  setGridTrailingAccessResolver,
} from './gridTrailingGate'
import { gridTrailingStateValid, initGridTrailingState } from './gridTrailing'

const grid = {
  topPrice: 110,
  lowPrice: 100,
  levels: 10,
  budget: 1000,
  gridType: 'arithmetic' as const,
  orderFixedIn: 'quote',
  strategy: 'LONG',
  futures: false,
}

describe('spec 430 — settings rules', () => {
  it('lets a bot without trailing through untouched', () => {
    expect(
      gridTrailingSettingsError({ ...grid, orderFixedIn: 'base' }),
    ).to.equal(null)
  })

  it('refuses COIN-M, spot short and base-fixed grids', () => {
    expect(
      gridTrailingSettingsError({
        ...grid,
        trailingUp: true,
        trailingUpLimit: 120,
        futures: true,
        coinm: true,
      }),
    ).to.match(/COIN-M/)
    expect(
      gridTrailingSettingsError({
        ...grid,
        trailingUp: true,
        strategy: 'SHORT',
      }),
    ).to.match(/Long/)
    expect(
      gridTrailingSettingsError({
        ...grid,
        trailingUp: true,
        orderFixedIn: 'base',
      }),
    ).to.match(/quote/)
  })

  it('needs the trailing up limit above the top', () => {
    expect(gridTrailingSettingsError({ ...grid, trailingUp: true })).to.equal(
      null,
    )
    expect(
      gridTrailingSettingsError({
        ...grid,
        trailingUp: true,
        trailingUpLimit: 105,
      }),
    ).to.match(/above the top/)
    expect(
      gridTrailingSettingsError({
        ...grid,
        trailingUp: true,
        trailingUpLimit: 150,
      }),
    ).to.equal(null)
  })

  it('keeps the trailing up limit at or below a price take profit', () => {
    const tp = {
      ...grid,
      trailingUp: true,
      tpSl: true,
      tpSlCondition: 'priceReached',
      tpTopPrice: 140,
    }
    expect(gridTrailingSettingsError(tp)).to.match(/take profit/)
    expect(gridTrailingSettingsError({ ...tp, trailingUpLimit: 150 })).to.match(
      /take profit/,
    )
    expect(gridTrailingSettingsError({ ...tp, trailingUpLimit: 140 })).to.equal(
      null,
    )
    // a take profit by value does not constrain the limit
    expect(
      gridTrailingSettingsError({ ...tp, tpSlCondition: 'valueChanged' }),
    ).to.equal(null)
  })

  it('requires a trailing down floor below the low and above a price stop loss', () => {
    const d = { ...grid, trailingDown: true }
    expect(gridTrailingSettingsError(d)).to.match(/Set a trailing down limit/)
    expect(gridTrailingSettingsError({ ...d, trailingDownLimit: '' })).to.match(
      /Set a trailing down limit/,
    )
    expect(
      gridTrailingSettingsError({ ...d, trailingDownLimit: 100 }),
    ).to.match(/below the low/)
    expect(gridTrailingSettingsError({ ...d, trailingDownLimit: 90 })).to.equal(
      null,
    )
    const sl = {
      ...d,
      trailingDownLimit: 90,
      sl: true,
      slCondition: 'priceReached',
      slLowPrice: 95,
    }
    expect(gridTrailingSettingsError(sl)).to.match(/stop loss/)
    expect(gridTrailingSettingsError({ ...sl, slLowPrice: 90 })).to.equal(null)
  })
})

describe('spec 430 — beta gate', () => {
  afterEach(() => setGridTrailingAccessResolver(null))

  it('gates only turning a direction on', () => {
    expect(newGridTrailingParts({ trailingUp: true }, null)).to.deep.equal([
      'trailing up',
    ])
    expect(
      newGridTrailingParts(
        { trailingUp: true, trailingDown: true },
        { trailingUp: true },
      ),
    ).to.deep.equal(['trailing down'])
    expect(
      newGridTrailingParts({ trailingUp: false }, { trailingUp: true }),
    ).to.deep.equal([])
  })

  it('lets everyone through on self-hosted (no resolver)', async () => {
    expect(
      await gridTrailingRefusal(
        'u',
        false,
        { ...grid, trailingUp: true },
        null,
      ),
    ).to.equal(null)
  })

  it('refuses a user without access, and live for a paper-only tester', async () => {
    setGridTrailingAccessResolver(async () => ({
      access: false,
      liveAllowed: false,
    }))
    expect(
      await gridTrailingRefusal('u', true, { ...grid, trailingUp: true }, null),
    ).to.equal(GRID_TRAILING_NOT_AVAILABLE)
    setGridTrailingAccessResolver(async () => ({
      access: true,
      liveAllowed: false,
    }))
    expect(
      await gridTrailingRefusal('u', true, { ...grid, trailingUp: true }, null),
    ).to.equal(null)
    expect(
      await gridTrailingRefusal(
        'u',
        false,
        { ...grid, trailingUp: true },
        null,
      ),
    ).to.equal(GRID_TRAILING_PAPER_ONLY)
  })

  it('never refuses keeping or turning off trailing a bot already has', async () => {
    setGridTrailingAccessResolver(async () => ({
      access: false,
      liveAllowed: false,
    }))
    const stored = { ...grid, trailingUp: true }
    expect(await gridTrailingRefusal('u', false, stored, stored)).to.equal(null)
    expect(
      await gridTrailingRefusal(
        'u',
        false,
        { ...grid, trailingUp: false },
        stored,
      ),
    ).to.equal(null)
  })

  it('refuses an unreadable answer', async () => {
    setGridTrailingAccessResolver(async () => {
      throw new Error('registry down')
    })
    expect(
      await gridTrailingRefusal('u', true, { ...grid, trailingUp: true }, null),
    ).to.equal(GRID_TRAILING_NOT_AVAILABLE)
  })
})

describe('spec 430 — stored state validity', () => {
  it('is valid for the range it started on and after its own moves', () => {
    const st = initGridTrailingState(grid, 100)
    expect(gridTrailingStateValid(grid, st)).to.equal(true)
    const moved = {
      ...st,
      movesUp: 1,
      history: [{ at: 1, dir: 'up' as const, low: 101, top: 111, levels: 10 }],
    }
    expect(
      gridTrailingStateValid({ ...grid, lowPrice: 101, topPrice: 111 }, moved),
    ).to.equal(true)
  })

  it('goes stale when the user edits the range, levels or budget', () => {
    const st = initGridTrailingState(grid, 100)
    expect(gridTrailingStateValid({ ...grid, topPrice: 120 }, st)).to.equal(
      false,
    )
    expect(gridTrailingStateValid({ ...grid, levels: 20 }, st)).to.equal(false)
    expect(gridTrailingStateValid({ ...grid, budget: 2000 }, st)).to.equal(
      false,
    )
  })

  it('counts trailing down funds as part of the budget', () => {
    const st = {
      ...initGridTrailingState(grid, 100),
      levelsAddedDown: 1,
      extraQuote: 100,
      history: [{ at: 1, dir: 'down' as const, low: 99, top: 110, levels: 11 }],
    }
    expect(
      gridTrailingStateValid(
        { ...grid, lowPrice: 99, levels: 11, budget: 1100 },
        st,
      ),
    ).to.equal(true)
  })
})

describe('spec 433 — futures settings rules', () => {
  const fut = {
    ...grid,
    futures: true,
    futuresStrategy: 'LONG',
    strategy: 'LONG',
  }

  it('allows linear futures grids of every strategy, sized in base', () => {
    for (const futuresStrategy of ['LONG', 'SHORT', 'NEUTRAL']) {
      expect(
        gridTrailingSettingsError({
          ...fut,
          orderFixedIn: 'base',
          futuresStrategy,
          trailingUp: true,
          trailingUpLimit: 120,
          trailingDown: true,
          trailingDownLimit: 90,
        }),
      ).to.equal(null)
    }
  })

  it('requires both limits on the right side of the range', () => {
    expect(
      gridTrailingSettingsError({ ...fut, trailingUp: true }),
    ).to.match(/Set a trailing up limit/)
    expect(
      gridTrailingSettingsError({
        ...fut,
        trailingUp: true,
        trailingUpLimit: 105,
      }),
    ).to.match(/above the top/)
    expect(
      gridTrailingSettingsError({
        ...fut,
        trailingDown: true,
        trailingDownLimit: 101,
      }),
    ).to.match(/below the low/)
  })

  it('keeps LONG limits inside take profit above and stop loss below', () => {
    const stops = {
      tpSl: true,
      tpSlCondition: 'priceReached',
      tpTopPrice: 115,
      sl: true,
      slCondition: 'priceReached',
      slLowPrice: 95,
    }
    expect(
      gridTrailingSettingsError({
        ...fut,
        ...stops,
        trailingUp: true,
        trailingUpLimit: 120,
      }),
    ).to.match(/take profit/)
    expect(
      gridTrailingSettingsError({
        ...fut,
        ...stops,
        trailingDown: true,
        trailingDownLimit: 90,
      }),
    ).to.match(/stop loss/)
    expect(
      gridTrailingSettingsError({
        ...fut,
        ...stops,
        trailingUp: true,
        trailingUpLimit: 115,
        trailingDown: true,
        trailingDownLimit: 95,
      }),
    ).to.equal(null)
  })

  it('reads SHORT stops the other way round', () => {
    const stops = {
      futuresStrategy: 'SHORT',
      tpSl: true,
      tpSlCondition: 'priceReached',
      tpTopPrice: 95,
      sl: true,
      slCondition: 'priceReached',
      slLowPrice: 115,
    }
    expect(
      gridTrailingSettingsError({
        ...fut,
        ...stops,
        trailingUp: true,
        trailingUpLimit: 120,
      }),
    ).to.match(/stop loss/)
    expect(
      gridTrailingSettingsError({
        ...fut,
        ...stops,
        trailingDown: true,
        trailingDownLimit: 90,
      }),
    ).to.match(/take profit/)
  })
})
