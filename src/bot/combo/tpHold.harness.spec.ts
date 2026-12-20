process.env.NODE_ENV = 'testing'

/**
 * Spec 578: closing grid levels past a combo deal's take profit stay off the
 * exchange, and come back when the take profit moves away or is switched off.
 *
 * The pure walk is checked against a brute-force run of the take profit
 * equation; the rest drives the REAL Combo `placeOrdersHoldingDealLock` hold
 * stage and `syncTpHold`, with the venue call stubbed one class below.
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before, after, afterEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { OrderSideEnum, TypeOrderEnum } from '../../../types'
import { comboPercentAtPrice, comboPriceForTarget } from './tpSolve'
import {
  comboTpReach,
  dealJoinsTpHold,
  isPastLimit,
  tpHoldLimits,
} from './tpHold'

const DEAL = '000000000000000000000d78'
const BOT = '000000000000000000000b78'
const MG = '000000000000000000000a78'
const SYMBOL = 'ABCUSDT'

/** 10 units at 100, 1 per level each 1 % away, nothing realized yet. */
const input = (isLong: boolean) => ({
  isLong,
  profitBase: false,
  initialBalances: isLong ? { base: 0, quote: 2000 } : { base: 10, quote: 0 },
  currentBalances: isLong
    ? { base: 10, quote: 1000 }
    : { base: 0, quote: 1000 },
  profit: 0,
  funding: 0,
  fullFee: 0,
  fee: 0,
  denominator: 1000,
})
const prices = (isLong: boolean) =>
  Array.from({ length: 10 }, (_, i) => (isLong ? 101 + i : 99 - i))

describe('combo take profit reach (spec 578 §2.1)', () => {
  for (const isLong of [true, false]) {
    const name = isLong ? 'long' : 'short'
    it(`${name}: every level before the reach fills first, none after it`, () => {
      const levels = prices(isLong).map((price) => ({ price, qty: 1 }))
      const i = input(isLong)
      const reach = comboTpReach(i, 0.03, levels)!
      const mult = isLong ? 1 : -1
      // Fills move it away from the take profit of the deal as it stands.
      expect((reach - comboPriceForTarget(i, 0.03)!) * mult).to.be.greaterThan(
        0,
      )
      // Walk the price out tick by tick, filling levels, until the percentage
      // is hit: the engine's own close condition.
      const s = { ...i, currentBalances: { ...i.currentBalances } }
      let closedAt = 0
      for (let n = 1; n < 2000 && !closedAt; n++) {
        const p = 100 + mult * n * 0.01
        for (const l of levels) {
          if (Math.abs(l.price - p) < 1e-9) {
            s.currentBalances.base -= mult
            s.currentBalances.quote += mult * l.price
          }
        }
        if (comboPercentAtPrice(s, p) >= 0.03) closedAt = p
      }
      expect(closedAt).to.be.closeTo(reach, 0.011)
    })
  }

  it('is unbounded when the levels sell the position before the target', () => {
    const levels = prices(true).map((price) => ({ price, qty: 5 }))
    expect(comboTpReach(input(true), 0.9, levels)).to.equal(null)
  })

  it('is unbounded with no target or no usage', () => {
    expect(comboTpReach(input(true), 0, [])).to.equal(null)
    expect(comboTpReach({ ...input(true), denominator: 0 }, 0.03, [])).to.equal(
      null,
    )
  })

  it('sends one level past the reach and keeps two', () => {
    expect(tpHoldLimits(true, 103.5, prices(true))).to.deep.equal({
      send: 104,
      keep: 105,
    })
    expect(tpHoldLimits(false, 96.5, prices(false))).to.deep.equal({
      send: 96,
      keep: 95,
    })
    expect(tpHoldLimits(true, 109.5, prices(true))).to.equal(null)
    expect(tpHoldLimits(true, null, prices(true))).to.equal(null)
    expect(isPastLimit(false, 95, 96)).to.equal(true)
  })

  it('older deals join a week after the start', () => {
    const day = 864e5
    expect(dealJoinsTpHold(5 * day, 4 * day, 5 * day)).to.equal(true)
    expect(dealJoinsTpHold(3 * day, 4 * day, 5 * day)).to.equal(false)
    expect(dealJoinsTpHold(3 * day, 4 * day, 11 * day)).to.equal(true)
    expect(dealJoinsTpHold(5 * day, null, 5 * day)).to.equal(false)
  })
})

describe('combo levels past the take profit on the book (spec 578)', () => {
  let Helper: any
  let Base: any
  let original: any
  const bots: any[] = []

  before(function () {
    this.timeout(240000)
    Helper = createRequire(__filename)('../comboHelper').default()
    // The class that declares the venue half of the placement.
    Base = Object.getPrototypeOf(Helper.prototype)
    while (
      !Object.prototype.hasOwnProperty.call(Base, 'placeOrdersHoldingDealLock')
    ) {
      Base = Object.getPrototypeOf(Base)
    }
    original = Base.placeOrdersHoldingDealLock
    Base.placeOrdersHoldingDealLock = async function (
      _b: any,
      _s: any,
      _d: any,
      orders: any,
    ) {
      for (const c of orders.cancel) {
        const o = this.orders.get(c.newClientOrderId)
        if (o) o.status = 'CANCELED'
        this.cancelled.push(+c.price)
      }
      for (const g of orders.new) this.rest(g)
    }
  })
  after(() => {
    Base.placeOrdersHoldingDealLock = original
  })
  afterEach(() => {
    for (const b of bots.splice(0)) b.clearTimers()
  })

  const build = (isLong = true, over: any = {}) => {
    const closing = isLong ? OrderSideEnum.sell : OrderSideEnum.buy
    const entry = isLong ? OrderSideEnum.buy : OrderSideEnum.sell
    let seq = 0
    const grid = (side: OrderSideEnum, price: number, n: number) => ({
      number: n,
      price,
      qty: 1,
      side,
      newClientOrderId: `CMB-GR-${++seq}`,
      type: TypeOrderEnum.dealGrid,
      dealId: DEAL,
      minigridId: MG,
    })
    const ladder = [
      grid(entry, isLong ? 99 : 101, 0),
      ...prices(isLong).map((p, i) => grid(closing, p, i + 1)),
    ]
    const i = input(isLong)
    const minigrid: any = {
      schema: {
        _id: MG,
        dealId: DEAL,
        botId: BOT,
        status: 'active',
        updateTime: 1,
        symbol: { symbol: SYMBOL },
        settings: { lowPrice: 90, topPrice: 110, levels: 20 },
      },
      initialGrids: [],
      currentOrders: ladder,
    }
    const deal: any = {
      deal: {
        _id: DEAL,
        botId: BOT,
        status: 'open',
        createTime: Date.now(),
        symbol: { symbol: SYMBOL },
        settings: {},
        initialBalances: i.initialBalances,
        currentBalances: i.currentBalances,
        profit: { total: 0 },
        usage: {
          max: { base: 10, quote: 1000 },
          current: { base: 10, quote: 1000 },
        },
        avgPrice: 100,
      },
      currentOrders: [],
    }
    const settings: any = {
      useTp: true,
      tpPerc: '3',
      dealCloseCondition: 'tp',
      ...over,
    }
    class TestBot extends Helper {
      botId = BOT
      botType = 'combo'
      data: any = {
        settings: {},
        status: 'open',
        flags: [],
        paperContext: false,
      }
      orders = new Map<string, any>()
      cancelled: number[] = []
      events: any[] = []
      botEventDb = { createData: (e: any) => this.events.push(e) }
      loadingComplete = true
      market = 100
      on = true
      tpHoldSyncDelayMs = 1e6
      get futures() {
        return true
      }
      get coinm() {
        return false
      }
      tpHoldOn() {
        return Promise.resolve(this.on)
      }
      rest(g: any) {
        this.orders.set(g.newClientOrderId, {
          clientOrderId: g.newClientOrderId,
          typeOrder: g.type,
          dealId: DEAL,
          minigridId: MG,
          side: g.side === OrderSideEnum.buy ? 'BUY' : 'SELL',
          price: `${g.price}`,
          origPrice: `${g.price}`,
          origQty: `${g.qty}`,
          executedQty: '0',
          status: 'NEW',
          updateTime: 2,
        })
      }
      book() {
        return [...this.orders.values()]
          .filter(
            (o) =>
              ['NEW', 'PARTIALLY_FILLED'].includes(o.status) &&
              o.side === (isLong ? 'SELL' : 'BUY'),
          )
          .map((o) => +o.origPrice)
          .sort((a, b) => (a - b) * (isLong ? 1 : -1))
      }
      mapOrderToGrid(o: any) {
        return grid2(o)
      }
      getDeal(id?: string) {
        return id === DEAL ? deal : undefined
      }
      getOpenDeals() {
        return [deal]
      }
      getMinigrid(id: string) {
        return id === MG ? minigrid : undefined
      }
      getMinigridByDealId() {
        return [minigrid]
      }
      comboLiveMinigrids() {
        return [minigrid]
      }
      getOrdersByStatusAndDealId({ status }: any) {
        const st = status ? [status].flat() : ['NEW', 'PARTIALLY_FILLED']
        return [...this.orders.values()].filter((o) => st.includes(o.status))
      }
      getOrderId(p: string) {
        return `${p}-${++seq}`
      }
      async getLatestPrice() {
        return this.market
      }
      async getAggregatedSettings() {
        return settings
      }
      async profitBase() {
        return false
      }
      async comboBasedOn() {
        return 'full'
      }
      async getUserFee() {
        return { maker: 0 }
      }
      async fitReduceOnlyCap(_s: any, _d: any, o: any) {
        return o
      }
      async fitGridLevelsToVenueMinimum(_s: any, _d: any, o: any) {
        return o
      }
      async saveDeal(d: any, p: any) {
        Object.assign(d.deal, p)
      }
      async placeOrders(b: string, s: string, d: string, o: any) {
        return this.placeOrdersHoldingDealLock(b, s, d, o)
      }
      clearTimers() {
        for (const t of this.tpHoldTimers.values()) clearTimeout(t)
      }
      handleLog() {}
      handleDebug() {}
      handleWarn(m: string) {
        throw new Error(m)
      }
    }
    const grid2 = (o: any) => ({
      ...grid(
        o.side === 'BUY' ? OrderSideEnum.buy : OrderSideEnum.sell,
        +o.origPrice,
        0,
      ),
      newClientOrderId: o.clientOrderId,
    })
    const bot = new (TestBot as any)()
    bot.isLong = isLong
    bots.push(bot)
    const place = (opts?: any) =>
      bot.placeOrdersHoldingDealLock(
        BOT,
        SYMBOL,
        DEAL,
        { new: [...ladder], cancel: [] },
        opts,
      )
    const reach = comboTpReach(
      i,
      0.03,
      prices(isLong).map((price) => ({ price, qty: 1 })),
    )!
    return {
      bot,
      deal,
      settings,
      place,
      ladder,
      limits: tpHoldLimits(isLong, reach, prices(isLong))!,
    }
  }

  for (const isLong of [true, false]) {
    const upTo = (limit: number) =>
      prices(isLong).filter((p) => !isPastLimit(isLong, p, limit))
    it(`${isLong ? 'long' : 'short'}: sends up to the limit, records the rest, tells once`, async () => {
      const { bot, deal, place, limits, ladder } = build(isLong)
      await place()
      expect(bot.book()).to.deep.equal(upTo(limits.send))
      expect(bot.book().length).to.be.lessThan(10)
      // The entry is never held.
      expect(
        [...bot.orders.values()].some(
          (o: any) => +o.origPrice === ladder[0].price,
        ),
      ).to.equal(true)
      await bot.syncTpHold(DEAL)
      await bot.syncTpHold(DEAL)
      expect(deal.deal.gridTpHold).to.equal(limits.keep)
      expect(bot.events).to.have.length(1)
      expect(bot.cancelled).to.deep.equal([])
    })
  }

  it('the first ladder waits for the usage the take profit is measured on', async () => {
    const { bot, deal, place, limits } = build()
    const usage = deal.deal.usage
    deal.deal.usage = {
      max: { base: 0, quote: 0 },
      current: { base: 0, quote: 0 },
    }
    bot.updateUsage = async () => {
      deal.deal.usage = usage
    }
    await place()
    expect(bot.book()).to.deep.equal(
      prices(true).filter((p) => p <= limits.send),
    )
  })

  it('the take profit moving away sends only the levels now needed', async () => {
    const { bot, settings, place, deal } = build()
    await place()
    const before = bot.book().length
    settings.tpPerc = '4'
    await bot.syncTpHold(DEAL)
    const after = bot.book().length
    expect(after).to.be.greaterThan(before)
    expect(after).to.be.lessThan(10)
    expect(deal.deal.gridTpHold).to.equal(101 + after)
    // No level is on the book twice.
    expect(new Set(bot.book()).size).to.equal(after)
  })

  for (const [what, change] of [
    [
      'take profit off',
      (_b: any, s: any) => {
        s.useTp = false
      },
    ],
    [
      'trailing on',
      (_b: any, s: any) => {
        s.trailingTp = true
        s.trailingTpPerc = '1'
        s.comboTrailOptIn = true
      },
    ],
    [
      'smart grids on',
      (_b: any, s: any) => {
        s.comboUseSmartGrids = true
      },
    ],
    [
      'multi take profit',
      (_b: any, s: any) => {
        s.useMultiTp = true
      },
    ],
    [
      'close by signal',
      (_b: any, s: any) => {
        s.dealCloseCondition = 'techInd'
      },
    ],
    [
      'the stop',
      (b: any) => {
        b.on = false
      },
    ],
    [
      'price past the levels sent',
      (b: any) => {
        b.market = 109.5
      },
    ],
  ] as [string, (b: any, s: any) => void][]) {
    it(`${what}: every held level goes back`, async () => {
      const { bot, deal, settings, place } = build()
      await place()
      await bot.syncTpHold(DEAL)
      change(bot, settings)
      await bot.syncTpHold(DEAL)
      expect(bot.book()).to.deep.equal(prices(true))
      expect(deal.deal.gridTpHold).to.equal(0)
    })
  }

  it('pulls resting levels only after a fill, and never the near or part-filled ones', async () => {
    const { bot, place, limits, deal } = build()
    bot.on = false
    await place()
    expect(bot.book()).to.deep.equal(prices(true))
    bot.on = true
    const part = [...bot.orders.values()].find(
      (o: any) => o.origPrice === '110',
    ) as any
    part.status = 'PARTIALLY_FILLED'
    part.executedQty = '0.4'
    await bot.syncTpHold(DEAL)
    expect(bot.cancelled).to.deep.equal([])
    bot.tpHoldFilled.add(DEAL)
    await bot.syncTpHold(DEAL)
    expect(bot.book()).to.deep.equal([
      ...prices(true).filter((p) => p <= limits.keep),
      110,
    ])
    expect(deal.deal.gridTpHold).to.equal(limits.keep + 1)
    // Stable: the next fill changes nothing.
    const n = bot.cancelled.length
    bot.tpHoldFilled.add(DEAL)
    await bot.syncTpHold(DEAL)
    expect(bot.cancelled).to.have.length(n)
  })

  it('a close refused for good puts the whole ladder back', async () => {
    const { bot, place } = build()
    await place({ afterTerminalCloseRefusal: true })
    expect(bot.book()).to.deep.equal(prices(true))
  })

  it('does nothing while the deal is closing', async () => {
    const { bot, deal, settings, place } = build()
    await place()
    const before = bot.book()
    deal.closeByTp = true
    settings.useTp = false
    bot.tpHoldFilled.add(DEAL)
    await bot.syncTpHold(DEAL)
    expect(bot.book()).to.deep.equal(before)
    expect(bot.cancelled).to.deep.equal([])
  })
})
