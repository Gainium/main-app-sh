process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec
 * `266.combo-grid-sells-refused-against-a-smaller-venue-position`.
 *
 * Same harness as spec 175's `comboFlatDealGridRefusal.spec.ts`: the REAL
 * Combo `handleOrderErrors` override and the REAL dcaHelper
 * `reconcileDealPosition`, over a minimal base class. The venue position call
 * and the bot event DAO are recorded instead of run, and the parent's
 * `placeOrdersHoldingDealLock` is replaced by a recorder so the test sees what
 * the combo override hands it.
 *
 * Fixture ids are synthetic — this file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../utils/math'
import RedisClient from '../db/redis'
import {
  DCADealStatusEnum,
  ExchangeEnum,
  OrderSideEnum,
  StatusEnum,
  TypeOrderEnum,
} from '../../types'
import {
  GRID_SHORTFALL_HOLD_MS,
  closingLevelsOverCapacity,
  restingClosingQty,
} from './combo/gridShortfallHold'

const BOT_ID = '000000000000000000000b66'
const DEAL_ID = '000000000000000000000d66'
const MINIGRID = '000000000000000000000a66'
const PAIR = 'AAA-USD'

/** The production refusal, verbatim from the venue. */
const REFUSED = 'wouldNotReducePosition'

const store = new Map<string, string>()
let previousGetInstance: unknown
const useStore = () => {
  store.clear()
  previousGetInstance = (RedisClient as any).getInstance
  ;(RedisClient as any).getInstance = async () => ({
    get: async (k: string) => store.get(k) ?? null,
    set: async (k: string, v: string) => {
      store.set(k, v)
    },
    del: async (k: string) => {
      store.delete(k)
    },
  })
}
const releaseStore = () => {
  if (previousGetInstance) {
    ;(RedisClient as any).getInstance = previousGetInstance
  }
}

class FakeBase {
  math = new MathHelper()
  botId = BOT_ID
  userId = '000000000000000000000466'
  loadingComplete = true
  futures = true
  coinm = false
  hedge = false
  orders = new Map()
  data: any = {
    settings: { type: 'regular', pair: [PAIR] },
    status: 'open',
    exchange: ExchangeEnum.krakenUsdm,
    exchangeUUID: 'uuid-266',
    flags: [],
    paperContext: false,
  }
  shouldProceed() {
    return true
  }
  async handleOrderErrors(e: string) {
    ;(this as any).reported.push(e)
  }
  constructor(..._a: any[]) {}
}

let Combo: any
/** What the parent placement pass received, per call. */
let placed: { new: any[]; cancel: any[] }[] = []

const buildBot = (venueQty: number | null) => {
  const positions: any[] =
    venueQty === null
      ? []
      : [{ symbol: PAIR, positionAmt: `${venueQty}`, positionSide: 'BOTH' }]
  const deal: any = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: DCADealStatusEnum.open,
    symbol: { symbol: PAIR, baseAsset: 'AAA', quoteAsset: 'USD' },
    currentBalances: { base: 259, quote: 14.8 },
    levels: { complete: 14, all: 16 },
    avgPrice: 0.2953,
  }
  const full: any = {
    deal,
    initialOrders: [],
    currentOrders: [],
    previousOrders: [],
    closeBySl: false,
  }
  class TestBot extends Combo {
    reported: string[] = []
    probes = 0
    events: any[] = []
    closes: any[][] = []
    isLong = true
    positions = positions
    exchange: any = {
      futures_getPositions: async () => {
        this.probes++
        await new Promise((r) => setTimeout(r, 5))
        return { status: StatusEnum.ok, data: this.positions, reason: null }
      },
    }
    botEventDb: any = {
      createData: async (d: any) => {
        this.events.push(d)
        return { status: StatusEnum.ok }
      },
    }
    getDeal(id: string) {
      return id === DEAL_ID ? full : undefined
    }
    /** Deal order rows the venue may still fill (spec 333 §1.1.2). */
    resting: any[] = []
    getOrdersByStatusAndDealId() {
      return this.resting
    }
    async closeDealById(...args: any[]) {
      this.closes.push(args)
    }
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
  }
  const bot = new (TestBot as any)(BOT_ID, ExchangeEnum.krakenUsdm, false)
  return { bot, full }
}

const refusedOrder = (price: number, side: 'BUY' | 'SELL' = 'SELL') =>
  ({
    clientOrderId: `CMB-GR-fixture${Math.random().toString(36).slice(2, 8)}`,
    dealId: DEAL_ID,
    minigridId: MINIGRID,
    symbol: PAIR,
    side,
    typeOrder: TypeOrderEnum.dealGrid,
    origQty: '19',
    price: `${price}`,
  }) as any

const grid = (
  price: number,
  side = OrderSideEnum.sell,
  type = TypeOrderEnum.dealGrid,
) =>
  ({
    newClientOrderId: `CMB-GR-new${Math.random().toString(36).slice(2, 8)}`,
    dealId: DEAL_ID,
    minigridId: MINIGRID,
    number: 0,
    price,
    qty: 19,
    side,
    type,
  }) as any

const settle = () => new Promise((r) => setTimeout(r, 40))

const refuse = async (bot: any, order: any) => {
  await bot.handleOrderErrors(
    REFUSED,
    order,
    'limitOrders()',
    `Send new order request ${order.clientOrderId}`,
  )
  await settle()
}

/** A burst like production: the levels go out together and all come back. */
const refuseBurst = async (bot: any, prices: number[]) => {
  await Promise.all(
    prices.map((p) =>
      bot.handleOrderErrors(REFUSED, refusedOrder(p), 'limitOrders()', 'step'),
    ),
  )
  await settle()
}

const place = (bot: any, news: any[], cancel: any[] = []) =>
  bot.placeOrdersHoldingDealLock(BOT_ID, PAIR, DEAL_ID, { new: news, cancel })

const sentPrices = () => placed[placed.length - 1].new.map((g) => g.price)

describe('combo grid levels refused against a smaller venue position (spec 266)', () => {
  before(function () {
    this.timeout(240000)
    const req = createRequire(__filename)
    const Dca = req('./dcaHelper').default(FakeBase)
    Dca.prototype.placeOrdersHoldingDealLock = async function (
      _b: string,
      _s: string,
      _d: string,
      orders: any,
    ) {
      placed.push({ new: [...orders.new], cancel: [...orders.cancel] })
    }
    Combo = req('./comboHelper').default(Dca)
  })
  beforeEach(() => {
    useStore()
    placed = []
  })
  afterEach(releaseStore)

  it('§1.1.2 tells the user once, with both quantities', async () => {
    const { bot } = buildBot(99)
    await refuseBurst(bot, [0.3237, 0.3312, 0.3386])
    expect(bot.probes).to.equal(1)
    expect(bot.events).to.have.length(1)
    const [event] = bot.events
    expect(event.type).to.equal('warning')
    expect(event.deal).to.equal(DEAL_ID)
    expect(event.description).to.contain('99')
    expect(event.description).to.contain('259')
    // A later shortfall reading in the same episode does not repeat it.
    bot.gridShortfallHolds.clear()
    await refuse(bot, refusedOrder(0.3237))
    expect(bot.probes).to.equal(2)
    expect(bot.events).to.have.length(1)
  })

  it('§1.1.3 holds back exactly the refused levels', async () => {
    const { bot } = buildBot(99)
    await refuseBurst(bot, [0.3237, 0.3312])
    const regular = grid(0.2558, OrderSideEnum.buy, TypeOrderEnum.dealRegular)
    const opening = grid(0.2633, OrderSideEnum.buy)
    const other = grid(0.316)
    const tp = grid(0.3202, OrderSideEnum.sell, TypeOrderEnum.dealTP)
    await place(bot, [grid(0.3237), grid(0.3312), regular, opening, other, tp])
    expect(sentPrices()).to.have.members([0.2558, 0.2633, 0.316, 0.3202])
  })

  it('§1.1.4 a level refused while held joins the hold without a probe', async () => {
    const { bot } = buildBot(99)
    await refuse(bot, refusedOrder(0.3237))
    expect(bot.probes).to.equal(1)
    await refuse(bot, refusedOrder(0.3386))
    expect(bot.probes).to.equal(1)
    await place(bot, [grid(0.3237), grid(0.3386)])
    expect(sentPrices()).to.deep.equal([])
  })

  describe('§1.1.5 the hold ends', () => {
    it('when the deal records a different base', async () => {
      const { bot, full } = buildBot(99)
      await refuse(bot, refusedOrder(0.3237))
      full.deal.currentBalances = { base: 280, quote: 9 }
      await place(bot, [grid(0.3237)])
      expect(sentPrices()).to.deep.equal([0.3237])
    })
    it('when the deal completes another level', async () => {
      const { bot, full } = buildBot(99)
      await refuse(bot, refusedOrder(0.3237))
      full.deal.levels = { complete: 15, all: 16 }
      await place(bot, [grid(0.3237)])
      expect(sentPrices()).to.deep.equal([0.3237])
    })
    it('when a pass cancels a closing-side grid order', async () => {
      const { bot } = buildBot(99)
      await refuse(bot, refusedOrder(0.3237))
      await place(bot, [grid(0.3237)], [grid(0.316)])
      expect(sentPrices()).to.deep.equal([0.3237])
      // And it stays ended.
      await place(bot, [grid(0.3237)])
      expect(sentPrices()).to.deep.equal([0.3237])
    })
    it('after GRID_SHORTFALL_HOLD_MS', async () => {
      const { bot } = buildBot(99)
      await refuse(bot, refusedOrder(0.3237))
      const hold = bot.gridShortfallHolds.get(DEAL_ID)
      hold.until = Date.now() - 1
      await place(bot, [grid(0.3237)])
      expect(sentPrices()).to.deep.equal([0.3237])
      expect(GRID_SHORTFALL_HOLD_MS).to.be.greaterThan(0)
    })
  })

  describe('§1.1.6 nothing changes', () => {
    it('when the venue holds at least the deal base', async () => {
      const { bot } = buildBot(259)
      await refuse(bot, refusedOrder(0.3237))
      expect(bot.probes).to.equal(1)
      expect(bot.events).to.have.length(0)
      await place(bot, [grid(0.3237)])
      expect(sentPrices()).to.deep.equal([0.3237])
    })
    it('in the deal books on a shortfall', async () => {
      const { bot, full } = buildBot(99)
      await refuse(bot, refusedOrder(0.3237))
      expect(full.deal.currentBalances).to.deep.equal({
        base: 259,
        quote: 14.8,
      })
      expect(full.deal.avgPrice).to.equal(0.2953)
      expect(bot.closes).to.have.length(0)
    })
    it('and a reading without a shortfall ends the episode', async () => {
      const { bot } = buildBot(99)
      await refuse(bot, refusedOrder(0.3237))
      expect(bot.events).to.have.length(1)
      bot.gridShortfallHolds.clear()
      bot.positions[0].positionAmt = '259'
      await refuse(bot, refusedOrder(0.3237))
      expect(bot.events).to.have.length(1)
      bot.positions[0].positionAmt = '99'
      await refuse(bot, refusedOrder(0.3237))
      expect(bot.events).to.have.length(2)
    })
    it('for an opening-side refusal', async () => {
      const { bot } = buildBot(99)
      await refuse(bot, refusedOrder(0.2633, 'BUY'))
      expect(bot.probes).to.equal(0)
      expect(bot.events).to.have.length(0)
    })
  })

  describe('spec 333: the hold outlives a fill', () => {
    /** The deal fills one more closing-side-covered level: books and venue move together. */
    const fill = (full: any, base = 278) => {
      full.deal.currentBalances = { base, quote: 9 }
      full.deal.levels = { complete: 15, all: 16 }
    }
    const ladder = (prices: number[]) => prices.map((p) => grid(p))
    const row = (
      id: string,
      status = 'NEW',
      executedQty = '0',
      side = 'SELL',
    ) => ({
      clientOrderId: id,
      dealId: DEAL_ID,
      side,
      status,
      origQty: '19',
      executedQty,
      typeOrder: TypeOrderEnum.dealGrid,
    })

    it('§1.1.1/§1.1.2 a fill keeps the gap and withholds the farthest levels over the venue estimate', async () => {
      const { bot, full } = buildBot(99)
      await refuse(bot, refusedOrder(0.3237))
      // venue 99 vs books 259: gap 160. One fill of 19: books 278, venue ~118.
      fill(full)
      const opening = grid(0.2633, OrderSideEnum.buy)
      await place(bot, [
        ...ladder([0.38, 0.32, 0.33, 0.34, 0.35, 0.36, 0.37]),
        opening,
      ])
      // 118 / 19 = 6 levels; the farthest (0.38) is withheld, the buy goes out.
      expect(sentPrices()).to.have.members([
        0.32, 0.33, 0.34, 0.35, 0.36, 0.37, 0.2633,
      ])
      expect(bot.events).to.have.length(1)
    })

    it('§1.1.2 resting closing orders use up the capacity (remaining quantity only)', async () => {
      const { bot } = buildBot(99)
      await refuse(bot, refusedOrder(0.3237))
      bot.resting = [
        row('r1'),
        row('r2'),
        row('r3'),
        row('r4', 'PARTIALLY_FILLED', '10'),
        // Opening side and settled rows do not count.
        row('r5', 'NEW', '0', 'BUY'),
        row('r6', 'FILLED', '19'),
      ]
      // 99 − (19·3 + 9) = 33: one level fits.
      await place(bot, ladder([0.33, 0.32]))
      expect(sentPrices()).to.deep.equal([0.32])
    })

    it('§1.1.2/§1.1.4 orders the pass cancels free their capacity, and the cap stays', async () => {
      const { bot } = buildBot(99)
      await refuse(bot, refusedOrder(0.3237))
      bot.resting = [row('r1'), row('r2'), row('r3'), row('r4')]
      const cancel = ['r1', 'r2'].map((id) => ({
        ...grid(0.34),
        newClientOrderId: id,
      }))
      // 99 − 19·2 = 61: three levels fit, the fourth does not.
      await place(bot, ladder([0.31, 0.32, 0.33, 0.35]), cancel)
      expect(sentPrices()).to.deep.equal([0.31, 0.32, 0.33])
      expect(bot.gridShortfallHolds.has(DEAL_ID)).to.equal(true)
    })

    it('§1.1.2 a closing take-profit in the same pass uses up capacity first', async () => {
      const { bot } = buildBot(99)
      await refuse(bot, refusedOrder(0.3237))
      const tp = {
        ...grid(0.3202, OrderSideEnum.sell, TypeOrderEnum.dealTP),
        qty: 61,
      }
      await place(bot, [tp, ...ladder([0.32, 0.33, 0.34])])
      // 99 − 61 = 38: two levels.
      expect(sentPrices()).to.deep.equal([0.3202, 0.32, 0.33])
    })

    it('§1.1.3 a refusal after a fill probes again with no second warning, and refreshes the gap', async () => {
      const { bot, full } = buildBot(99)
      await refuse(bot, refusedOrder(0.3237))
      expect(bot.probes).to.equal(1)
      fill(full)
      await refuse(bot, refusedOrder(0.33))
      expect(bot.probes).to.equal(2)
      expect(bot.events).to.have.length(1)
      const hold = bot.gridShortfallHolds.get(DEAL_ID)
      expect(hold.gap).to.equal(278 - 99)
      // The fresh reading's exact level hold applies again.
      await place(bot, ladder([0.33]))
      expect(sentPrices()).to.deep.equal([])
    })

    it('§1.1.4 the hold still ends after GRID_SHORTFALL_HOLD_MS', async () => {
      const { bot, full } = buildBot(99)
      await refuse(bot, refusedOrder(0.3237))
      fill(full)
      bot.gridShortfallHolds.get(DEAL_ID).until = Date.now() - 1
      await place(bot, ladder([0.32, 0.33, 0.34, 0.35, 0.36, 0.37, 0.38]))
      expect(sentPrices()).to.have.length(7)
    })

    it('§1.1.5 a COIN-M deal is not capped', async () => {
      const { bot, full } = buildBot(99)
      await refuse(bot, refusedOrder(0.3237))
      bot.coinm = true
      fill(full)
      await place(bot, ladder([0.32, 0.33, 0.34, 0.35, 0.36, 0.37, 0.38]))
      expect(sentPrices()).to.have.length(7)
    })

    it('§1.1.5 an estimate at or below zero does not cap', async () => {
      const { bot, full } = buildBot(99)
      await refuse(bot, refusedOrder(0.3237))
      fill(full, 150)
      await place(bot, ladder([0.32, 0.33]))
      expect(sentPrices()).to.deep.equal([0.32, 0.33])
    })

    it('§1.1.2 pure helpers: nearest level first per side, remaining quantity only', () => {
      const lv = (price: number) => ({ price, qty: 19 })
      const long = closingLevelsOverCapacity([lv(3), lv(1), lv(2)], 40, true)
      expect(long.map((l) => l.price)).to.deep.equal([3])
      const short = closingLevelsOverCapacity([lv(3), lv(1), lv(2)], 40, false)
      expect(short.map((l) => l.price)).to.deep.equal([1])
      expect(closingLevelsOverCapacity([lv(1)], 19, true)).to.deep.equal([])
      expect(
        restingClosingQty(
          [
            { clientOrderId: 'a', origQty: '19', executedQty: '4' },
            { clientOrderId: 'b', origQty: '19', executedQty: '0' },
            { clientOrderId: 'c', origQty: 'x', executedQty: '0' },
          ],
          new Set(['b']),
        ),
      ).to.equal(15)
    })
  })
})
