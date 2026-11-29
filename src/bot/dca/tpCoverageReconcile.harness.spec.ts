process.env.NODE_ENV = 'testing'

/**
 * End-to-end check for spec `013.tp-coverage-drift-after-partial-tp` (#696).
 *
 * Drives the REAL `dcaHelper.checkTpCoverage` — not a reimplementation — over
 * the recorded production state of the three deals measured on 2026-09-06:
 *
 *   6a90e161a76e7fe63ea3118f  B3-USDC   under-covered by 110,493 (§2.2)
 *   6a978104aa99d06351d63e3a  CTSIUSDT  double take-profit, +315 (§2.3)
 *   691de676b60a5e1cf2d420eb  DGBUSDT   double take-profit, +20,646.4 (§2.4)
 *
 * plus a healthy partially-filled deal that must be left alone (§1.6).
 *
 * `createDCABotHelper` is a mixin factory, so the helper is built on a minimal
 * base class: no stack, DB, Redis or exchange connection is needed. Every
 * venue-touching collaborator is recorded rather than performed — this suite
 * must never place or cancel an order anywhere.
 *
 * The module-level arming flag is read at import time, so the helper is
 * re-required per arming state.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before, beforeEach, afterEach } from 'mocha'
import sinon from 'sinon'
import { expect } from 'chai'
import { MathHelper } from '../../utils/math'
import { ExchangeEnum } from '../../../types'
import { ConditionLatch } from '../conditionLatch'
import { createRequire } from 'module'

type Cancelled = { clientOrderId: string; promotePartialToFilled: unknown }

const settings: any = {
  useMultiTp: false,
  useTp: true,
  trailingTp: false,
  dealCloseCondition: 'tp',
  multiTp: [],
}

/** Venue minimums small enough that none of the real drifts are masked. */
const EXCHANGE_INFO: any = {
  baseAsset: { minAmount: 1, step: 0.1, asset: 'BASE' },
  quoteAsset: { minAmount: 1, step: 0.01, asset: 'QUOTE' },
}

class FakeBase {
  math = new MathHelper()
  botId = 'bot'
  userId = 'user'
  // Real `MainBot` field (`main.ts:828`) — a standing drift must not be
  // re-reported on every reconcile pass. 24h re-arm, as in production.
  standingConditionLatch = new ConditionLatch(24 * 60 * 60 * 1000)
  data: any = {
    settings,
    exchange: ExchangeEnum.binance,
    flags: [],
    paperContext: false,
  }
  constructor(..._a: any[]) {}
}

const order = (
  clientOrderId: string,
  status: string,
  origQty: string,
  executedQty: string,
  dealId: string,
) => ({
  clientOrderId,
  status,
  origQty,
  executedQty,
  dealId,
  typeOrder: 'dealTP',
  symbol: 'X',
})

/** The four deals, exactly as production held them. */
const DEALS = {
  b3: {
    _id: '6a90e161a76e7fe63ea3118f',
    symbol: { symbol: 'B3-USDC' },
    size: 989458.9999999998,
    tpHistory: [{ id: 'D-TP-TNTUX', qty: 54103 }],
    lastPrice: 0.0004776,
    avgPrice: 0.0004688244815601252,
    initialPrice: 0.0004688244815601252,
    reduceFunds: [],
    tps: [
      order(
        'D-TP-TNTUX',
        'PARTIALLY_FILLED',
        '878966',
        '54103',
        '6a90e161a76e7fe63ea3118f',
      ),
    ],
  },
  ctsi: {
    _id: '6a978104aa99d06351d63e3a',
    symbol: { symbol: 'CTSIUSDT' },
    size: 900,
    tpHistory: [{ id: 'TP-Jjsrx', qty: 367 }],
    lastPrice: 0.02409,
    avgPrice: 0.02484698888888889,
    initialPrice: 0.02484698888888889,
    reduceFunds: [],
    tps: [
      order(
        'TP-Jjsrx',
        'PARTIALLY_FILLED',
        '682',
        '367.00000000',
        '6a978104aa99d06351d63e3a',
      ),
      order('TP-qWLCK', 'NEW', '533', '0.00000000', '6a978104aa99d06351d63e3a'),
    ],
  },
  dgb: {
    _id: '691de676b60a5e1cf2d420eb',
    symbol: { symbol: 'DGBUSDT' },
    size: 43018.899999999994,
    tpHistory: [{ id: 'D-TP-fawIy', qty: 11245.4 }],
    lastPrice: 0.0075,
    avgPrice: 0.0075,
    initialPrice: 0.0075,
    reduceFunds: [],
    tps: [
      order(
        'D-TP-fawIy',
        'PARTIALLY_FILLED',
        '31934.9',
        '11245.4',
        '691de676b60a5e1cf2d420eb',
      ),
      order('D-TP-GzuLl', 'NEW', '31730.4', '0', '691de676b60a5e1cf2d420eb'),
    ],
  },
  /**
   * RUNE-USDC — spec `014` §2.1 (issue #700), read from production on
   * 2026-09-07. One base order, no safety fills, one `NEW` take-profit of
   * `1151.1818 × 0.999` — exactly what `getTPOrder` arms for a spot long. It
   * is healthy, and was reported `under` on every pass for over a day.
   */
  feeShaved: {
    _id: '6a9169e0d044367d73f9c917',
    symbol: { symbol: 'RUNE-USDC' },
    size: 1151.1818,
    tpHistory: [],
    lastPrice: 6.9596,
    avgPrice: 6.9596,
    initialPrice: 6.9596,
    reduceFunds: [],
    tps: [
      order(
        'D-TP-r92xrCEBaVOvlFbM4tiM0AEVNo2dCa',
        'NEW',
        '1150.0306',
        '0',
        '6a9169e0d044367d73f9c917',
      ),
    ],
  },
  /**
   * AIXBTUSDT — spec `017` §2.1 (issue #702), read from production on
   * 2026-09-08. Base order 250, one safety fill 260, `size: 510`, and ONE
   * `NEW` take-profit of 250: the first take-profit was 510 and EXPIRED, the
   * replacement was sized at the base order alone. No partial fill anywhere,
   * so `staleTps` is empty and `live.length` is 1 — the shape the correction
   * could not act on.
   */
  underNewOnly: {
    _id: '6a301c7ca999bdafb2ad8055',
    symbol: { symbol: 'AIXBTUSDT' },
    size: 510,
    tpHistory: [],
    lastPrice: 0.023445,
    avgPrice: 0.0238,
    initialPrice: 0.02417,
    reduceFunds: [],
    tps: [
      order(
        'D-TP-3w5x48B7xtLpQUQMNepJpT1GKajf7j',
        'NEW',
        '250',
        '0',
        '6a301c7ca999bdafb2ad8055',
      ),
    ],
  },
  /** SPELLUSDT — partially filled and perfectly covered. Must not be touched. */
  healthy: {
    _id: '6a5939f5d3d5da3fb6d03677',
    symbol: { symbol: 'SPELLUSDT' },
    size: 158522,
    tpHistory: [{ id: 'TP-ui5yI', qty: 102530 }],
    lastPrice: 0.0004,
    avgPrice: 0.0004,
    initialPrice: 0.0004,
    reduceFunds: [],
    tps: [
      order(
        'TP-ui5yI',
        'PARTIALLY_FILLED',
        '158522',
        '102530.00000000',
        '6a5939f5d3d5da3fb6d03677',
      ),
    ],
  },
} as const

/**
 * One helper class per arming state. The flag is a module-level constant read
 * at import time, so each state needs its own load of `dcaHelper` — and that
 * load compiles 21k lines through ts-node, so it is done once per distinct
 * `BOT_TP_COVERAGE_REPAIR` value for the whole file rather than once per test.
 *
 * `true`/`false` are the two states spec 013 had; spec 016 (#696 follow-up)
 * adds scoped values, so the state is the raw env string. The boolean spelling
 * is kept so every test written against 013 reads unchanged — which is what
 * makes them the regression proof that `1` still means the whole fleet.
 */
type Arming = boolean | string
const rawFor = (armed: Arming) =>
  armed === true ? '1' : armed === false ? undefined : armed

const loadModule = createRequire(__filename)
const helperCache = new Map<string, any>()
const helperFor = (armed: Arming) => {
  const raw = rawFor(armed)
  const key = raw ?? '<unset>'
  const hit = helperCache.get(key)
  if (hit) return hit
  if (raw === undefined) {
    delete process.env.BOT_TP_COVERAGE_REPAIR
  } else {
    process.env.BOT_TP_COVERAGE_REPAIR = raw
  }
  // The helper reads BOT_TP_COVERAGE_REPAIR at module load, so each arming
  // state needs a fresh module instance: evict it and re-load through a
  // dedicated CommonJS loader (the ESM-style import is cached for the run).
  delete loadModule.cache[loadModule.resolve('../dcaHelper')]
  const built = loadModule('../dcaHelper').default(FakeBase as any)
  helperCache.set(key, built)
  return built
}

const buildBot = (armed: Arming, deals: readonly any[]) => {
  const Helper: any = helperFor(armed)

  class TestBot extends Helper {
    public cancelled: Cancelled[] = []
    public placed: any[] = []
    public warns: string[] = []
    public logs: string[] = []
    public rearmQty = 935356
    /**
     * What `main.ts:2173` answers for this bot's pair. The fleet's common spot
     * fee; a `zeroFee` API key answers `{maker: 0, taker: 0}` there instead,
     * which is what the last test below sets.
     */
    public userFee: any = { maker: 0.001, taker: 0.001 }

    getDealsByStatusAndSymbol() {
      return deals.map((d) => ({
        deal: d,
        initialOrders: [],
        currentOrders: [],
      }))
    }
    async getAggregatedSettings() {
      return settings
    }
    async getExchangeInfo() {
      return EXCHANGE_INFO
    }
    async getUserFee() {
      return this.userFee
    }
    /**
     * The bot's own order book. By default it holds exactly what the venue
     * confirmed — the normal state of a deal — and a test empties or edits it
     * to model a book that disagrees with the venue (spec 325 §4.3).
     */
    public localBook: any[] = deals.flatMap((d) => [...d.tps])
    getOrdersByStatusAndDealId({
      dealId,
      status,
    }: {
      dealId: string
      status: string[] | string
    }) {
      // No FILLED close orders on any of these deals: no fixture carries one.
      const wanted = Array.isArray(status) ? status : [status]
      return this.localBook.filter(
        (o) => o.dealId === dealId && wanted.includes(o.status),
      )
    }
    getPendingReduceFunds() {
      return { base: 0, quote: 0 }
    }
    async cancelOrderOnExchange(
      o: any,
      _setErrors: boolean,
      _removeFromLocal: boolean,
      promotePartialToFilled: unknown,
    ) {
      this.cancelled.push({
        clientOrderId: o.clientOrderId,
        promotePartialToFilled,
      })
      return undefined
    }
    async getTPOrder() {
      return [{ qty: this.rearmQty, price: 1 }]
    }
    async placeOrders(_b: string, _s: string, dealId: string, orders: any) {
      this.placed.push({ dealId, orders })
    }
    handleWarn(m: string) {
      this.warns.push(m)
    }
    handleLog(m: string) {
      this.logs.push(m)
    }
    handleDebug() {}
  }
  return new TestBot()
}

/** What the reconcile pass hands over: venue-confirmed orders, per deal. */
const confirmedFrom = (deals: readonly any[]) => {
  const map = new Map<string, any[]>()
  for (const d of deals) {
    map.set(d._id, [...d.tps])
  }
  return map
}

const run = async (
  bot: any,
  deals: readonly any[],
  unresolved = new Set<string>(),
) => await bot.checkTpCoverage(confirmedFrom(deals), unresolved)

describe('checkTpCoverage (spec 013, issue #696)', () => {
  before(function () {
    // Two ts-node compiles of a 21k-line module, done once here so no
    // individual test carries the cost and trips the suite's default timeout.
    this.timeout(180000)
    helperFor(false)
    helperFor(true)
  })

  describe('§4.2 the correction is disarmed unless an operator arms it', () => {
    let bot: any
    const all = [DEALS.b3, DEALS.ctsi, DEALS.dgb, DEALS.healthy]

    beforeEach(async () => {
      bot = buildBot(false, all)
      await run(bot, all)
    })

    it('cancels nothing and places nothing', () => {
      expect(bot.cancelled).to.deep.equal([])
      expect(bot.placed).to.deep.equal([])
    })

    it('still reports every drifted deal', () => {
      const warned = bot.warns.filter((w: string) =>
        w.startsWith('tp-coverage drift'),
      )
      expect(warned).to.have.length(3)
      expect(warned.join('\n')).to.contain('6a90e161a76e7fe63ea3118f')
      expect(warned.join('\n')).to.contain('6a978104aa99d06351d63e3a')
      expect(warned.join('\n')).to.contain('691de676b60a5e1cf2d420eb')
    })

    it('says what arming it would do', () => {
      expect(bot.logs.join('\n')).to.contain('BOT_TP_COVERAGE_REPAIR')
    })

    it('leaves the healthy partially-filled deal unmentioned', () => {
      expect(bot.warns.join('\n')).to.not.contain('SPELLUSDT')
      expect(bot.logs.join('\n')).to.not.contain('SPELLUSDT')
    })
  })

  describe('§2.2 the reported B3-USDC deal', () => {
    it('names the uncovered 110,493 base', async () => {
      const bot = buildBot(false, [DEALS.b3])
      await run(bot, [DEALS.b3])
      const w = bot.warns.join('\n')
      expect(w).to.contain('under')
      expect(w).to.contain('110493')
      expect(w).to.contain('D-TP-TNTUX')
    })

    it('when armed, cancels the stale take-profit and re-arms', async () => {
      const bot = buildBot(true, [DEALS.b3])
      await run(bot, [DEALS.b3])
      expect(
        bot.cancelled.map((c: Cancelled) => c.clientOrderId),
      ).to.deep.equal(['D-TP-TNTUX'])
      expect(bot.placed).to.have.length(1)
      expect(bot.placed[0].dealId).to.equal(DEALS.b3._id)
      expect(bot.placed[0].orders.new[0].qty).to.equal(935356)
    })
  })

  describe('§1.4 the FILLED promotion is never tripped', () => {
    it('cancels every stale take-profit with promotePartialToFilled false', async () => {
      const armedDeals = [DEALS.b3, DEALS.ctsi, DEALS.dgb]
      const bot = buildBot(true, armedDeals)
      await run(bot, armedDeals)
      expect(bot.cancelled).to.have.length(3)
      for (const c of bot.cancelled as Cancelled[]) {
        // The whole reason #694's follow-up exists: the default path would
        // promote these to FILLED and close the deal on the fraction that sold.
        expect(c.promotePartialToFilled).to.equal(false)
      }
    })

    it('never cancels the correctly-sized NEW replacement', async () => {
      const bot = buildBot(true, [DEALS.ctsi, DEALS.dgb])
      await run(bot, [DEALS.ctsi, DEALS.dgb])
      const ids = bot.cancelled.map((c: Cancelled) => c.clientOrderId)
      expect(ids).to.deep.equal(['TP-Jjsrx', 'D-TP-fawIy'])
      expect(ids).to.not.contain('TP-qWLCK')
      expect(ids).to.not.contain('D-TP-GzuLl')
    })
  })

  describe('spec 008 — a standing drift is not re-reported every pass', () => {
    it('reports once across repeated reconcile passes', async () => {
      const bot = buildBot(false, [DEALS.b3])
      for (let i = 0; i < 5; i++) await run(bot, [DEALS.b3])
      expect(
        bot.warns.filter((w: string) => w.startsWith('tp-coverage drift')),
      ).to.have.length(1)
    })

    it('reports again once the drift clears and returns', async () => {
      const bot = buildBot(false, [DEALS.b3])
      await run(bot, [DEALS.b3])
      // Covered: the take-profit now rests the whole tracked position.
      const healed = {
        ...DEALS.b3,
        tps: [
          order(
            'D-TP-TNTUX',
            'PARTIALLY_FILLED',
            '989459',
            '54103',
            DEALS.b3._id,
          ),
        ],
      }
      await run(bot, [healed])
      await run(bot, [DEALS.b3])
      expect(
        bot.warns.filter((w: string) => w.startsWith('tp-coverage drift')),
      ).to.have.length(2)
    })

    it('does not cancel and re-place on every pass when armed', async () => {
      const bot = buildBot(true, [DEALS.b3])
      for (let i = 0; i < 4; i++) await run(bot, [DEALS.b3])
      expect(bot.cancelled).to.have.length(1)
      expect(bot.placed).to.have.length(1)
    })
  })

  describe('§4.4 a deal with no live take-profit is out of scope', () => {
    it('is neither reported nor acted on', async () => {
      const bare = { ...DEALS.b3, tps: [] as any[] }
      const bot = buildBot(true, [bare])
      await run(bot, [bare])
      expect(bot.warns.join('\n')).to.not.contain('tp-coverage drift')
      expect(bot.cancelled).to.deep.equal([])
      expect(bot.placed).to.deep.equal([])
    })
  })

  describe('§1.7 a deal the venue did not fully answer for is skipped', () => {
    it('does not act on an unresolved deal even when armed', async () => {
      const bot = buildBot(true, [DEALS.b3])
      await run(bot, [DEALS.b3], new Set([DEALS.b3._id]))
      expect(bot.cancelled).to.deep.equal([])
      expect(bot.placed).to.deep.equal([])
      expect(bot.warns.join('\n')).to.not.contain('tp-coverage drift')
    })
  })

  describe('§1.6 / §4.3 deals this check must not touch', () => {
    it('leaves a healthy partially-filled deal alone even when armed', async () => {
      const bot = buildBot(true, [DEALS.healthy])
      await run(bot, [DEALS.healthy])
      expect(bot.cancelled).to.deep.equal([])
      expect(bot.placed).to.deep.equal([])
    })

    it('skips a multi-TP deal entirely', async () => {
      const bot = buildBot(true, [DEALS.b3])
      bot.getAggregatedSettings = async () => ({
        ...settings,
        useMultiTp: true,
      })
      await run(bot, [DEALS.b3])
      expect(bot.cancelled).to.deep.equal([])
      expect(bot.warns.join('\n')).to.not.contain('tp-coverage drift')
    })

    it('skips a deal whose take-profit is trailing, and one closed by other means', async () => {
      for (const override of [
        { trailingTp: true },
        { dealCloseCondition: 'perc' },
        { useTp: false },
      ]) {
        const bot = buildBot(true, [DEALS.b3])
        bot.getAggregatedSettings = async () => ({ ...settings, ...override })
        await run(bot, [DEALS.b3])
        expect(bot.cancelled, JSON.stringify(override)).to.deep.equal([])
        expect(bot.warns.join('\n')).to.not.contain('tp-coverage drift')
      }
    })

    it('skips a deal whose take-profit is managed externally', async () => {
      const bot = buildBot(true, [DEALS.b3])
      bot.data = { ...bot.data, flags: ['externalTp'] }
      await run(bot, [DEALS.b3])
      expect(bot.cancelled).to.deep.equal([])
    })
  })

  /**
   * Spec `017.tp-sized-from-base-order-when-fills-are-absent.md` §4.1
   * (issue #702) — the correction was inert for the whole undersized-`NEW`
   * population: 61 open deals across 8 users on 2026-09-08.
   */
  describe('spec 017 §4.1 an undersized resting take-profit is repaired', () => {
    const deal = DEALS.underNewOnly

    it('reports the AIXBTUSDT deal as 260 of 510 uncovered', async () => {
      const bot = buildBot(false, [deal])
      await run(bot, [deal])
      // The exact production line, twice a day since 2026-09-06.
      expect(bot.warns.join('\n')).to.contain('under: 260 of 510')
    })

    it('re-arms it when armed — it used to cancel nothing and place nothing', async () => {
      const bot = buildBot(true, [deal])
      bot.rearmQty = 510
      await run(bot, [deal])
      expect(bot.cancelled).to.deep.equal([])
      expect(bot.placed).to.have.length(1)
      expect(bot.placed[0].dealId).to.equal(deal._id)
      expect(bot.placed[0].orders.new[0].qty).to.equal(510)
    })

    it('does not re-place on every pass', async () => {
      const bot = buildBot(true, [deal])
      for (let i = 0; i < 4; i++) await run(bot, [deal])
      expect(bot.placed).to.have.length(1)
    })

    // Spec 325 §4.1 replaces what this block used to assert here ("stays out
    // of it when the correction is not armed"): one undersized NEW take
    // profit is the upward re-size every safety-order fill already makes, so
    // it no longer waits for BOT_TP_COVERAGE_REPAIR.
    it('spec 325 §4.1 re-arms it with the correction NOT armed', async () => {
      const bot = buildBot(false, [deal])
      bot.rearmQty = 510
      await run(bot, [deal])
      // placeOrders does the cancel of the 250 itself; the pass cancels nothing.
      expect(bot.cancelled).to.deep.equal([])
      expect(bot.placed).to.have.length(1)
      expect(bot.placed[0].dealId).to.equal(deal._id)
      expect(bot.placed[0].orders.new[0].qty).to.equal(510)
      expect(bot.logs.join('\n')).to.contain(
        `deal ${deal._id} re-arming take-profit 510`,
      )
      expect(bot.logs.join('\n')).to.not.contain('left as is')
    })

    it('spec 325 §4.1 re-arms a futures deal the same way, unarmed', async () => {
      const bot = buildBot(false, [deal])
      bot.futures = true
      bot.rearmQty = 510
      await run(bot, [deal])
      expect(bot.cancelled).to.deep.equal([])
      expect(bot.placed).to.have.length(1)
      expect(bot.placed[0].orders.new[0].qty).to.equal(510)
    })

    it('spec 325 §4.1 does not re-place on every pass, unarmed', async () => {
      const bot = buildBot(false, [deal])
      for (let i = 0; i < 4; i++) await run(bot, [deal])
      expect(bot.placed).to.have.length(1)
    })

    it('spec 325 §4.3 leaves it when the bot does not know the venue order', async () => {
      // `placeOrders` re-sizes the order in its OWN book; with none there it
      // would send a second take profit next to the venue's.
      const bot = buildBot(false, [deal])
      bot.localBook = []
      await run(bot, [deal])
      expect(bot.placed).to.deep.equal([])
      expect(bot.logs.join('\n')).to.contain('correction is not armed')
    })

    it('spec 325 §4.3 leaves it when the bot holds a different order', async () => {
      const bot = buildBot(false, [deal])
      bot.localBook = [order('D-TP-other', 'NEW', '250', '0', deal._id)]
      await run(bot, [deal])
      expect(bot.placed).to.deep.equal([])
    })

    it('spec 325 §4.2 still waits for the flag on a partly filled take profit', async () => {
      const bot = buildBot(false, [DEALS.b3])
      await run(bot, [DEALS.b3])
      expect(bot.cancelled).to.deep.equal([])
      expect(bot.placed).to.deep.equal([])
      expect(bot.logs.join('\n')).to.contain(
        'cancel 1 partly filled take-profit(s) and re-arm',
      )
    })

    it('spec 325 §4.2 still waits for the flag on an over-covered deal', async () => {
      const over = {
        ...deal,
        tps: [
          order('D-TP-a', 'NEW', '510', '0', deal._id),
          order('D-TP-b', 'NEW', '510', '0', deal._id),
        ],
      }
      const bot = buildBot(false, [over])
      await run(bot, [over])
      expect(bot.warns.join('\n')).to.contain('over')
      expect(bot.placed).to.deep.equal([])
      expect(bot.cancelled).to.deep.equal([])
    })

    it('spec 325 §4.2 still waits for the flag on two undersized NEW take profits', async () => {
      // Under, nothing stale — but `placeOrders` re-sizes only the first one
      // it finds, so the second would stay resting beside the replacement.
      const two = {
        ...deal,
        tps: [
          order('D-TP-a', 'NEW', '100', '0', deal._id),
          order('D-TP-b', 'NEW', '100', '0', deal._id),
        ],
      }
      const bot = buildBot(false, [two])
      await run(bot, [two])
      expect(bot.warns.join('\n')).to.contain('under')
      expect(bot.placed).to.deep.equal([])
    })

    it('still refuses to stack on an OVER-covered deal', async () => {
      // Two healthy NEW take-profits, no partial: `over`, and re-arming there
      // is how the duplicate take-profit was made in the first place.
      const over = {
        ...deal,
        tps: [
          order('D-TP-a', 'NEW', '510', '0', deal._id),
          order('D-TP-b', 'NEW', '510', '0', deal._id),
        ],
      }
      const bot = buildBot(true, [over])
      await run(bot, [over])
      expect(bot.warns.join('\n')).to.contain('over')
      expect(bot.placed).to.deep.equal([])
      expect(bot.cancelled).to.deep.equal([])
    })
  })

  describe('spec 014 §1.1 the fee the take-profit is sized net of is not drift', () => {
    it('leaves the fee-shaved RUNE-USDC deal alone, armed', async () => {
      const bot = buildBot(true, [DEALS.feeShaved])
      await run(bot, [DEALS.feeShaved])
      expect(bot.warns.join('\n')).to.not.contain('tp-coverage drift')
      expect(bot.cancelled).to.deep.equal([])
      expect(bot.placed).to.deep.equal([])
    })

    it('reported it before the bot fee reached the check', async () => {
      // The pre-#700 behaviour, reproduced by the one input that changed: a
      // fee of 0 is what the check effectively had.
      const bot = buildBot(false, [DEALS.feeShaved])
      bot.userFee = { maker: 0, taker: 0 }
      await run(bot, [DEALS.feeShaved])
      expect(bot.warns.join('\n')).to.contain('tp-coverage drift')
      expect(bot.warns.join('\n')).to.contain('under')
    })

    it('does not blunt the check for a genuinely drifted deal', async () => {
      // One fee on B3-USDC's position is 936 base against a 110,493 gap.
      const bot = buildBot(false, [DEALS.b3])
      await run(bot, [DEALS.b3])
      expect(bot.warns.join('\n')).to.contain('under: 110493')
    })
  })

  /**
   * Spec `016.tp-coverage-repair-per-deal-scope.md` (#696 follow-up).
   *
   * Arming the correction responsibly means running it on ONE deal first. With
   * the flag a boolean, `1` acted on all three of these at once — 184 deals in
   * production (#700) — and the deal id the operator was told to arm matched
   * nothing at all and was rejected in silence.
   */
  describe('spec 016 §4.1 the correction can be armed for one deal', () => {
    const drifted = [DEALS.b3, DEALS.ctsi, DEALS.dgb]

    before(function () {
      // A third arming state = a third ts-node compile of dcaHelper.
      this.timeout(180000)
      helperFor(DEALS.b3._id)
    })

    it('repairs only the named deal', async () => {
      const bot = buildBot(DEALS.b3._id, drifted)
      await run(bot, drifted)
      expect(
        bot.cancelled.map((c: Cancelled) => c.clientOrderId),
      ).to.deep.equal(['D-TP-TNTUX'])
      expect(bot.placed).to.have.length(1)
      expect(bot.placed[0].dealId).to.equal(DEALS.b3._id)
    })

    it('§4.4 logs the other drifted deals as outside the scope', async () => {
      const bot = buildBot(DEALS.b3._id, drifted)
      await run(bot, drifted)
      const outOfScope = bot.logs.filter((l: string) =>
        l.includes('outside the armed scope'),
      )
      expect(outOfScope).to.have.length(2)
      expect(outOfScope.join('\n')).to.contain(DEALS.ctsi._id)
      expect(outOfScope.join('\n')).to.contain(DEALS.dgb._id)
      // Not the flat "not armed" line — the operator armed it, on purpose,
      // for a different deal.
      expect(outOfScope.join('\n')).to.not.contain('correction is not armed')
    })

    it('still detects and reports every drifted deal', async () => {
      const bot = buildBot(DEALS.b3._id, drifted)
      await run(bot, drifted)
      expect(
        bot.warns.filter((w: string) => w.startsWith('tp-coverage drift')),
      ).to.have.length(3)
    })

    it('leaves the fleet-wide value meaning the whole fleet', async () => {
      const bot = buildBot(true, drifted)
      await run(bot, drifted)
      expect(bot.cancelled).to.have.length(3)
      expect(bot.placed).to.have.length(3)
    })

    it('repairs nothing at all while unset', async () => {
      const bot = buildBot(false, drifted)
      await run(bot, drifted)
      expect(bot.cancelled).to.deep.equal([])
      expect(bot.placed).to.deep.equal([])
      expect(bot.logs.join('\n')).to.contain('correction is not armed')
    })
  })

  /**
   * A spot SHORT deal's take profit was cancelled on the venue from outside
   * the bot and the stream never delivered the cancel: the reconcile pass
   * reads the row back as CANCELED, nothing rests, and nothing stale is left
   * to cancel. With the correction unarmed, the deal used to be logged
   * "left as is" and kept its position with no take profit until a reload.
   */
  describe('a take profit cancelled outside the bot is placed again, flag unset', () => {
    const cancelledOutside = {
      _id: '68e9785035217a75e550ae0d',
      symbol: { symbol: 'NMRUSDT' },
      status: 'open',
      size: 2.07,
      tpHistory: [] as any[],
      lastPrice: 15,
      avgPrice: 15,
      initialPrice: 15,
      reduceFunds: [] as any[],
      tps: [
        order('D-TP-853674412', 'CANCELED', '2.07', '0', '68e9785035217a75e550ae0d'),
      ],
    }
    const withRearm = (deals: readonly any[], futures = false) => {
      const bot: any = buildBot(false, deals)
      bot.futures = futures
      bot.data.status = 'open'
      bot.recorded = [] as string[]
      bot.getDeal = (id: string) => {
        const d = deals.find((x) => x._id === id)
        return d && { deal: d, initialOrders: [], currentOrders: [] }
      }
      bot.isDealForTPLevelCheck = async () => false
      bot.shouldProceed = () => true
      bot.holdForTokenRatioChange = async () => false
      bot.holdForSpotShortfall = async () => false
      bot.missingTpGiveUpLedger = () => ({
        peek: async () => false,
        record: async (k: string[]) => void bot.recorded.push(k.join(':')),
        clear: async () => undefined,
      })
      return bot
    }
    let clock: sinon.SinonFakeTimers
    beforeEach(() => {
      clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    })
    afterEach(() => clock.restore())

    it('schedules a re-send and places a take profit sized by getTPOrder', async () => {
      const bot = withRearm([cancelledOutside])
      await run(bot, [cancelledOutside])
      expect(bot.cancelled).to.deep.equal([])
      expect(bot.logs.join('\n')).to.not.contain('left as is')
      expect(bot.logs.join('\n')).to.contain('re-send 1 in 30s')
      await clock.tickAsync(30_000)
      expect(bot.placed).to.have.length(1)
      expect(bot.placed[0].dealId).to.equal(cancelledOutside._id)
      expect(bot.placed[0].orders).to.deep.equal({
        new: [{ qty: bot.rearmQty, price: 1 }],
        cancel: [],
      })
    })

    it('gives up with a warning once the re-sends run out', async () => {
      const bot = withRearm([cancelledOutside])
      // Every re-send is refused: placeOrders comes back through the
      // coverage pass, exactly as the real one does on a spot deal.
      bot.placeOrders = async (_b: string, _s: string, dealId: string, o: any) => {
        bot.placed.push({ dealId, orders: o })
        await bot.noteTpCoverageAfterPlacement(dealId)
      }
      await run(bot, [cancelledOutside])
      await clock.tickAsync(24 * 60 * 60 * 1000)
      const placedOnce = bot.placed.length
      expect(placedOnce).to.be.greaterThan(1)
      expect(bot.warns.join('\n')).to.contain('not re-sending again')
      expect(bot.recorded).to.deep.equal([`bot:${cancelledOutside._id}`])
      await clock.tickAsync(24 * 60 * 60 * 1000)
      expect(bot.placed.length).to.equal(placedOnce)
    })

    it('leaves a futures deal to the armed correction', async () => {
      const bot = withRearm([cancelledOutside], true)
      await run(bot, [cancelledOutside])
      await clock.tickAsync(30_000)
      expect(bot.placed).to.deep.equal([])
      expect(bot.logs.join('\n')).to.contain('correction is not armed')
    })

    it('still cancels nothing on an unarmed drift with a stale order resting', async () => {
      const bot = withRearm([DEALS.b3])
      await run(bot, [DEALS.b3])
      await clock.tickAsync(30_000)
      expect(bot.cancelled).to.deep.equal([])
      expect(bot.placed).to.deep.equal([])
    })
  })
})
