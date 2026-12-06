process.env.NODE_ENV = 'testing'

/**
 * Spec `336` — a combo minigrid rebuilt after a fill counts as filled only
 * levels whose order was on the book. A level the venue refused (balance) or
 * that was never sent did not fill, whatever price a deeper level traded at.
 *
 * Drives the REAL `updateMinigrid` → `generateGridsOnPrice` →
 * `findDiffCombo` chain; `placeOrders` stands in for the venue. Run: `npm test`.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../../utils/math'
import {
  BotType,
  ComboMinigridStatusEnum,
  ExchangeEnum,
  OrderSideEnum,
  StrategyEnum,
  TypeOrderEnum,
} from '../../../types'

const SYMBOL = 'BTCUSDT'
const BOT_ID = '000000000000000000000b16'
const DEAL_ID = '000000000000000000000d16'
const MINIGRID_ID = '000000000000000000000a16'

/** The minigrid's levels, as the engine builds them (filled in `before`). */
let LEVELS: { number: number; price: { buy: number; sell: number } }[] = []
const buyAt = (n: number) => LEVELS[n].price.buy
const sellAt = (n: number) => LEVELS[n].price.sell

/** Venue time of the burst's first fill (04:41:31.582). */
const T = 1790484091582

let Combo: any
let MainBot: any
/** The deal's direction in the running case. */
let LONG = false
/** Smart Grids count in the running case, 0 = off. */
let SMART = 0

const makeBot = () => {
  let seq = 0
  const minigrid: any = {
    schema: {
      _id: MINIGRID_ID,
      dealId: DEAL_ID,
      botId: BOT_ID,
      status: ComboMinigridStatusEnum.active,
      // The deal's base minigrid, as in production: it never closes itself.
      lockClose: true,
      symbol: { symbol: SYMBOL, baseAsset: 'BTC', quoteAsset: 'USDT' },
      initialPrice: LONG ? 58649.1 : 61581.6,
      lastPrice: 0,
      settings: {
        lowPrice: 58649.145,
        topPrice: 61581.6,
        levels: 5,
        budget: 2111.7462124923,
      },
      transactions: { buy: 0, sell: 0 },
      profit: { total: 0, totalUsd: 0 },
      currentBalances: { base: 0, quote: 0 },
      assets: {},
    },
    initialGrids: LEVELS.map((l) => ({ ...l, price: { ...l.price } })),
    currentOrders: [] as any[],
  }
  const deal: any = {
    deal: {
      _id: DEAL_ID,
      botId: BOT_ID,
      status: 'open',
      symbol: { symbol: SYMBOL, baseAsset: 'BTC', quoteAsset: 'USDT' },
      settings: {},
      profit: { total: 0, totalUsd: 0, gridProfit: 0, gridProfitUsd: 0 },
      currentBalances: { base: 0, quote: 0 },
      tags: [],
    },
    initialOrders: [],
    currentOrders: [],
    previousOrders: [],
  }

  class TestBot extends Combo {
    math = new MathHelper()
    botId = BOT_ID
    userId = '000000000000000000000416'
    botType = BotType.combo
    exchange = {} as any
    log = false
    hedge = false
    feeOrder = false
    minigrid = minigrid
    /** What each `updateMinigrid` sent: `SIDE price`. */
    placed: string[] = []
    cancelled: string[] = []
    /** The harness clock — the placement time the venue stamps on an order. */
    clock = 0
    /** Grid orders' worth of base the deal holds (one per level's quantity). */
    held = 0
    data: any = {
      _id: BOT_ID,
      exchange: ExchangeEnum.bybit,
      paperContext: false,
      created: new Date('2026-09-23T22:15:51.275Z'),
      flags: [],
      settings: {
        name: 'combo',
        pair: [SYMBOL],
        futures: false,
        coinm: false,
        newBalance: false,
        feeOrder: false,
        strategy: LONG ? StrategyEnum.long : StrategyEnum.short,
        profitCurrency: 'quote',
      },
    }
    /** Every exchange order of the deal, by client order id. */
    orders = new Map<string, any>()
    get isLong() {
      return LONG
    }
    get futures() {
      return false
    }
    get coinm() {
      return false
    }
    get isBitget() {
      return false
    }
    // --- the real grid routines, borrowed from the engine ---
    generateBasicGrids(a: any) {
      return MainBot.prototype.generateBasicGrids.call(this, a)
    }
    generateGridsOnPrice(...a: any[]) {
      return MainBot.prototype.generateGridsOnPrice.apply(this, a)
    }
    getSellBuyCount(...a: any[]) {
      return MainBot.prototype.getSellBuyCount.apply(this, a)
    }
    // --- I/O, stubbed ---
    async baseAssetPrecision() {
      return 6
    }
    async getAggregatedSettings() {
      return {
        futures: false,
        coinm: false,
        profitCurrency: 'quote',
        ...(SMART ? { comboUseSmartGrids: true, comboSmartGridsCount: `${SMART}` } : {}),
      }
    }
    async getExchangeInfo() {
      return {
        pair: SYMBOL,
        priceAssetPrecision: 1,
        baseAsset: { minAmount: 0.000001, step: 0.000001, name: 'BTC' },
        quoteAsset: { minAmount: 0.5, step: 0.00001, name: 'USDT' },
      }
    }
    async getUserFee() {
      return { maker: 0.001, taker: 0.001 }
    }
    getMinigrid(id: string) {
      return id === MINIGRID_ID ? minigrid : undefined
    }
    getMinigridByDealId() {
      return [minigrid]
    }
    getDeal(id?: string) {
      return id === DEAL_ID ? deal : undefined
    }
    getOrdersByStatusAndDealId({ status }: { status?: string | string[] }) {
      const statuses = status ? [status].flat() : undefined
      return [...this.orders.values()].filter(
        (o) => !statuses || statuses.includes(o.status),
      )
    }
    getOrderId(prefix: string) {
      seq++
      return `${prefix}-${seq}`
    }
    async createTransaction() {
      return undefined
    }
    async profitBase() {
      return false
    }
    async avgPrice() {
      return { real: NaN, display: NaN }
    }
    async getCommDeal() {
      return 0
    }
    saveDeal() {
      return Promise.resolve()
    }
    saveMinigrid() {
      return Promise.resolve()
    }
    async calculateDealBalances() {}
    async checkDealSlMethods() {}
    checkDealsPriceExtremum() {}
    updateBotDealStats() {}
    calculateBotBalances() {}
    async updateAssets() {}
    autoRebalancing() {}
    async placeOrders(_b: string, _s: string, _d: string, diff: any) {
      for (const c of diff.cancel) {
        const side = c.side === OrderSideEnum.buy ? 'BUY' : 'SELL'
        for (const o of this.orders.values()) {
          if (
            o.status === 'NEW' &&
            +o.origPrice === c.price &&
            o.side === side
          ) {
            o.status = 'CANCELED'
            this.cancelled.push(`${side} ${c.price}`)
          }
        }
      }
      for (const g of diff.new) {
        const o = this.rest(g, this.clock)
        this.placed.push(`${o.side} ${o.origPrice}`)
      }
    }
    /** An order resting on the book for this grid level, placed at `at`. */
    rest(g: any, at: number) {
      const o = {
        symbol: SYMBOL,
        clientOrderId: g.newClientOrderId,
        botId: BOT_ID,
        dealId: DEAL_ID,
        minigridId: MINIGRID_ID,
        typeOrder: TypeOrderEnum.dealGrid,
        side: g.side === OrderSideEnum.buy ? 'BUY' : 'SELL',
        price: `${g.price}`,
        origPrice: `${g.price}`,
        origQty: `${g.qty}`,
        executedQty: '0',
        status: 'NEW',
        transactTime: at,
        updateTime: at,
      }
      this.orders.set(o.clientOrderId, o)
      return o
    }
    /** The venue fills the resting order at this price and side, at `at`. */
    fill(side: 'BUY' | 'SELL', price: number, at: number) {
      const o = [...this.orders.values()].find(
        (r) => r.status === 'NEW' && r.side === side && +r.origPrice === price,
      )
      if (!o) {
        throw new Error(`no resting ${side} at ${price}`)
      }
      o.status = 'FILLED'
      o.executedQty = o.origQty
      o.updateTime = at
      this.held += side === 'BUY' ? 1 : -1
      return o
    }
    /** Process a fill at harness time `at`, recording only what it sends. */
    async process(o: any, at: number) {
      this.clock = at
      this.placed = []
      this.cancelled = []
      await this.updateMinigrid(o)
    }
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    handleErrors() {}
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  const bot = new (TestBot as any)()
  // The engine's `isLong` is an instance field (set from the bot's strategy),
  // which shadows the getter above: set it as production does.
  bot.isLong = LONG
  return bot
}

/** Resting orders per side, as sorted price lists. */
const book = (bot: any) => {
  const resting = [...bot.orders.values()].filter(
    (o: any) => o.status === 'NEW',
  )
  const prices = (side: string) =>
    resting
      .filter((o: any) => o.side === side)
      .map((o: any) => +o.origPrice)
      .sort((a: number, b: number) => a - b)
  return { buys: prices('BUY'), sells: prices('SELL') }
}

/**
 * A minigrid at rest after its last fill (`side` at `price`): the ladder the
 * engine rebuilt then, every level of it resting since `T - 60s`.
 */
const settle = async (bot: any, side: OrderSideEnum, price: number, refused: number[] = []) => {
  const grids = await bot.generateGridsOnPrice(
    {
      pair: SYMBOL,
      initialGrids: bot.minigrid.initialGrids,
      lowPrice: 58649.145,
      topPrice: 61581.6,
      levels: 5,
      updatedBudget: true,
      _budget: 2111.7462124923,
      _lastPrice: price,
      _initialPriceStart: LONG ? 58649.1 : 61581.6,
      _side: side,
      all: true,
      profitCurrency: 'quote',
      orderFixedIn: 'base',
    },
    !LONG,
    false,
    false,
    false,
  )
  bot.minigrid.currentOrders = grids.map((g: any) => ({
    ...g,
    newClientOrderId: bot.getOrderId('CMB-GR'),
    dealId: DEAL_ID,
    type: TypeOrderEnum.dealGrid,
    minigridId: MINIGRID_ID,
  }))
  for (const g of bot.minigrid.currentOrders.filter((g: any) => !refused.includes(g.number))) {
    bot.rest(g, T - 60_000)
  }
  bot.held = bot.minigrid.currentOrders.filter((g: any) => g.side === OrderSideEnum.sell).length
  bot.minigrid.schema.lastPrice = price
  bot.minigrid.schema.lastSide = side
  bot.minigrid.schema.updateTime = T - 60_000
  bot.lastMinigridOrder.set(MINIGRID_ID, { price, time: T - 60_000, side })
}

/** The ladder after the last rebuild: lots still to sell / to buy back. */
const ladder = (bot: any) => {
  const of = (s: OrderSideEnum) =>
    bot.minigrid.currentOrders.filter((g: any) => g.side === s).length
  return { buys: of(OrderSideEnum.buy), sells: of(OrderSideEnum.sell) }
}

describe('combo minigrid counts only levels that were on the book (spec 336)', () => {
  before(async function () {
    this.timeout(240000)
    Combo = createRequire(__filename)('../comboHelper').default()
    MainBot = createRequire(__filename)('../main').default
    LEVELS = await makeBot().generateBasicGrids({
      pair: SYMBOL,
      topPrice: 61581.6,
      lowPrice: 58649.145,
      sellDisplacement: 0.00135,
      gridType: 'arithmetic',
      levels: 5,
    })
  })

  const filled = (bot: any, side: 'BUY' | 'SELL', n: number, at = T) =>
    bot.fill(side, side === 'BUY' ? buyAt(n) : sellAt(n), at)

  for (const n of [0, 1, 2, 3]) {
    it(`§4.1 short: buy-back ${n} fills, ${4 - n} nearer never sent: one lot bought back`, async () => {
      LONG = false
      const bot = makeBot()
      await settle(bot, OrderSideEnum.sell, sellAt(5), [0, 1, 2, 3, 4].filter((l) => l !== n))
      await bot.process(filled(bot, 'BUY', n), T + 100)
      expect(ladder(bot)).to.deep.equal({ buys: 4, sells: 1 })
      expect(book(bot).sells, 'sells on the book').to.have.length(1)
    })
  }

  it('§4.2 the nearest level filling is unchanged', async () => {
    LONG = false
    const bot = makeBot()
    await settle(bot, OrderSideEnum.sell, sellAt(5), [0, 1, 2, 3])
    await bot.process(filled(bot, 'BUY', 4), T + 100)
    expect(ladder(bot)).to.deep.equal({ buys: 4, sells: 1 })
    expect(book(bot).sells).to.deep.equal([sellAt(5)])
  })

  it('§4.3 nearer levels resting since before the fill still count as filled', async () => {
    LONG = false
    const bot = makeBot()
    await settle(bot, OrderSideEnum.sell, sellAt(5))
    await bot.process(filled(bot, 'BUY', 2), T + 100)
    expect(ladder(bot)).to.deep.equal({ buys: 2, sells: 3 })
  })

  it('§4.4 a nearer level refused, the one before it resting: only the refused one is not counted', async () => {
    LONG = false
    const bot = makeBot()
    await settle(bot, OrderSideEnum.sell, sellAt(5), [3])
    await bot.process(filled(bot, 'BUY', 2), T + 100)
    expect(ladder(bot)).to.deep.equal({ buys: 3, sells: 2 })
  })

  it('§4.5 a nearer fill still queued counts, in either processing order', async () => {
    LONG = false
    for (const deepFirst of [true, false]) {
      const bot = makeBot()
      await settle(bot, OrderSideEnum.sell, sellAt(5), [3])
      const deep = filled(bot, 'BUY', 2)
      const near = filled(bot, 'BUY', 4)
      for (const o of deepFirst ? [deep, near] : [near, deep]) {
        await bot.process(o, T + 100)
      }
      expect(ladder(bot), `deepFirst ${deepFirst}`).to.deep.equal({ buys: 3, sells: 2 })
    }
  })

  it('§4.6 the refused levels already left the ladder: still not counted', async () => {
    LONG = false
    const bot = makeBot()
    await settle(bot, OrderSideEnum.sell, sellAt(5), [0, 2, 3, 4])
    bot.minigrid.currentOrders = bot.minigrid.currentOrders.filter((g: any) => g.number === 1)
    await bot.process(filled(bot, 'BUY', 1), T + 100)
    expect(ladder(bot)).to.deep.equal({ buys: 4, sells: 1 })
  })

  it('§4.7 an old fill of the same level does not stand in for it', async () => {
    LONG = false
    const bot = makeBot()
    await settle(bot, OrderSideEnum.sell, sellAt(5), [0, 1, 3, 4])
    const old = bot.rest({ newClientOrderId: 'old', side: OrderSideEnum.buy, price: buyAt(4), qty: 1 }, T - 9e6)
    old.status = 'FILLED'
    old.updateTime = T - 8e6
    await bot.process(filled(bot, 'BUY', 2), T + 100)
    expect(ladder(bot)).to.deep.equal({ buys: 4, sells: 1 })
  })

  for (const n of [2, 3, 4, 5]) {
    it(`§4.8 long: sell ${n} fills, ${n - 1} nearer never sent: one lot sold`, async () => {
      LONG = true
      const bot = makeBot()
      await settle(bot, OrderSideEnum.buy, buyAt(0), [1, 2, 3, 4, 5].filter((l) => l !== n))
      await bot.process(filled(bot, 'SELL', n), T + 100)
      expect(ladder(bot)).to.deep.equal({ buys: 1, sells: 4 })
    })
  }

  /** The real placement gate in front of the stub venue. */
  const gated = (bot: any, market: number, refuse: () => boolean) => {
    bot.getLatestPrice = async () => market
    const venue = bot.placeOrders.bind(bot)
    bot.sent = [] as number[]
    bot.placeOrders = async (b: string, s: string, d: string, diff: any) => {
      const out = await bot.orderPassedGridLevels(s, d, diff)
      const ok = out.new.filter((g: any) => {
        if (g.side === OrderSideEnum.buy && g.price > market) {
          bot.sent.push(g.number)
          return !refuse()
        }
        return true
      })
      return venue(b, s, d, { ...out, new: ok })
    }
  }

  it('§4.9 all passed: only the nearest is sent', async () => {
    LONG = false
    const bot = makeBot()
    await settle(bot, OrderSideEnum.sell, sellAt(5), [0, 1, 2, 3, 4])
    gated(bot, 50000, () => false)
    await bot.placeOrders(BOT_ID, SYMBOL, DEAL_ID, { new: bot.minigrid.currentOrders.slice(), cancel: [] })
    expect(bot.sent).to.deep.equal([4])
  })

  it('§4.10 the window leaves the nearest out: it is sent instead', async () => {
    LONG = false
    const bot = makeBot()
    await settle(bot, OrderSideEnum.sell, sellAt(5), [0, 1, 2, 3, 4])
    gated(bot, 50000, () => false)
    const deep = bot.minigrid.currentOrders.filter((g: any) => g.number < 2)
    await bot.placeOrders(BOT_ID, SYMBOL, DEAL_ID, { new: deep, cancel: [] })
    expect(bot.sent).to.deep.equal([4])
  })

  it('§4.11 each fill releases the next, nearest first, until funds run out', async () => {
    for (const funds of [1, 3, 5]) {
      LONG = false
      const bot = makeBot()
      await settle(bot, OrderSideEnum.sell, sellAt(5), [0, 1, 2, 3, 4])
      let left = funds
      gated(bot, 50000, () => left-- <= 0)
      await bot.placeOrders(BOT_ID, SYMBOL, DEAL_ID, { new: bot.minigrid.currentOrders.slice(), cancel: [] })
      let done = 0
      for (let i = 1; i < 10; i++) {
        const o = [...bot.orders.values()].find(
          (r: any) => r.status === 'NEW' && r.side === 'BUY' && +r.origPrice > 50000
        ) as any
        if (!o) break
        done++
        await bot.process(bot.fill('BUY', +o.origPrice, T + i * 1000), T + i * 1000 + 50)
      }
      expect(done, `funds ${funds}`).to.equal(funds)
      expect(ladder(bot), `funds ${funds}`).to.deep.equal({ buys: 5 - funds, sells: funds })
      expect(bot.sent).to.deep.equal([4, 3, 2, 1, 0].slice(0, funds + (funds < 5 ? 1 : 0)))
    }
  })

  it('§4.12 levels the market has not passed all rest, as before', async () => {
    LONG = false
    const bot = makeBot()
    await settle(bot, OrderSideEnum.sell, sellAt(5), [0, 1, 2, 3, 4])
    gated(bot, 61500, () => false)
    await bot.placeOrders(BOT_ID, SYMBOL, DEAL_ID, { new: bot.minigrid.currentOrders.slice(), cancel: [] })
    expect(book(bot).buys).to.have.length(5)
  })

  it('§4.13 no market price: nothing is held', async () => {
    LONG = false
    const bot = makeBot()
    await settle(bot, OrderSideEnum.sell, sellAt(5), [0, 1, 2, 3, 4])
    gated(bot, 0, () => false)
    await bot.placeOrders(BOT_ID, SYMBOL, DEAL_ID, { new: bot.minigrid.currentOrders.slice(), cancel: [] })
    expect(book(bot).buys).to.have.length(5)
  })

  it('§4.14 after a restart the last booked fill does not hold its level back', async () => {
    LONG = false
    const bot = makeBot()
    await settle(bot, OrderSideEnum.sell, sellAt(5), [0, 2, 3, 4])
    const at = Date.now()
    await bot.process(filled(bot, 'BUY', 1, at), at)
    expect(ladder(bot)).to.deep.equal({ buys: 4, sells: 1 })
    // A restart: in-memory bookkeeping gone, ladder rebuilt, nothing resting.
    bot.comboGridFillsTaken = new Map()
    bot.lastMinigridOrder = new Map()
    for (const o of bot.orders.values()) if (o.status === 'NEW') o.status = 'CANCELED'
    gated(bot, 50000, () => false)
    await bot.placeOrders(BOT_ID, SYMBOL, DEAL_ID, { new: bot.minigrid.currentOrders.filter((g: any) => g.number !== 1), cancel: [] })
    expect(bot.sent).to.deep.equal([3])
  })

  it('§4.15 the same after the fill record was evicted from memory', async () => {
    LONG = false
    const bot = makeBot()
    await settle(bot, OrderSideEnum.sell, sellAt(5), [0, 2, 3, 4])
    const at = Date.now() - 3600_000
    await bot.process(filled(bot, 'BUY', 1, at), at)
    bot.comboGridFillsTaken = new Map([['another', Date.now()]])
    for (const o of bot.orders.values()) if (o.status === 'NEW') o.status = 'CANCELED'
    gated(bot, 50000, () => false)
    await bot.placeOrders(BOT_ID, SYMBOL, DEAL_ID, { new: bot.minigrid.currentOrders.filter((g: any) => g.number !== 1), cancel: [] })
    expect(bot.sent).to.deep.equal([3])
  })

  for (const smart of [0, 2, 3, 6]) {
    it(`§4.16 chain in both directions, Smart Grids ${smart}`, async () => {
      SMART = smart
      try {
        for (const long of [false, true]) {
          LONG = long
          const side = long ? 'SELL' : 'BUY'
          const bot = makeBot()
          await (long
            ? settle(bot, OrderSideEnum.buy, buyAt(0), [1, 2, 3, 4, 5])
            : settle(bot, OrderSideEnum.sell, sellAt(5), [0, 1, 2, 3, 4]))
          bot.getLatestPrice = async () => (long ? 70000 : 50000)
          const venue = bot.placeOrders.bind(bot)
          bot.placeOrders = async (b: string, s: string, d: string, diff: any) =>
            venue(b, s, d, await bot.orderPassedGridLevels(s, d, diff))
          await bot.placeOrders(BOT_ID, SYMBOL, DEAL_ID, { new: bot.minigrid.currentOrders.slice(), cancel: [] })
          let n = 0
          for (; n < 10; n++) {
            const o = [...bot.orders.values()].filter((r: any) => r.status === 'NEW' && r.side === side) as any[]
            if (!o.length) break
            expect(o, `${side} orders live at once`).to.have.length(1)
            const at = T + n * 1000 + 1000
            await bot.process(bot.fill(side, +o[0].origPrice, at), at + 50)
          }
          expect(n, side).to.equal(5)
          expect(ladder(bot)).to.deep.equal(long ? { buys: 5, sells: 0 } : { buys: 0, sells: 5 })
        }
      } finally {
        SMART = 0
      }
    })
  }

  it('§4.17 random refusals and fills: the ladder always equals what really traded', async function () {
    this.timeout(120000)
    let seed = 322
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
    for (let run = 0; run < 200; run++) {
      LONG = run % 2 === 1
      const bot = makeBot()
      const gone = [0, 1, 2, 3, 4, 5].filter(() => rnd() < 0.5)
      await (LONG
        ? settle(bot, OrderSideEnum.buy, buyAt(0), gone)
        : settle(bot, OrderSideEnum.sell, sellAt(5), gone))
      for (let i = 1; i <= 6; i++) {
        const live = [...bot.orders.values()].filter((o: any) => o.status === 'NEW') as any[]
        // The venue trades the nearest live order of one side.
        const side = rnd() < 0.5 ? 'BUY' : 'SELL'
        const of = live
          .filter((o) => o.side === side)
          .sort((a, b) => (side === 'BUY' ? +b.origPrice - +a.origPrice : +a.origPrice - +b.origPrice))
        if (!of.length) continue
        const at = T + i * 1000
        await bot.process(bot.fill(side, +of[0].origPrice, at), at + 50)
        expect(ladder(bot).sells, `run ${run} step ${i}`).to.equal(bot.held)
      }
    }
  })

  it('§4.18 a nearer level is live: the ones behind it wait', async () => {
    LONG = false
    const bot = makeBot()
    await settle(bot, OrderSideEnum.sell, sellAt(5), [0, 1, 2, 4])
    gated(bot, 50000, () => false)
    const behind = bot.minigrid.currentOrders.filter((g: any) => g.number < 3)
    await bot.placeOrders(BOT_ID, SYMBOL, DEAL_ID, { new: behind, cancel: [] })
    expect(bot.sent).to.deep.equal([])
  })
})

/**
 * Spec `389`. A minigrid the market has left more than one grid step behind
 * sends no entries: on a venue that fills a through-the-book limit on arrival
 * (no price band, so spec 388's refusal path never runs) every passed entry
 * level traded at the market, tens of percent past the level. The entries
 * wait for the price to come back within a step; exits are unchanged.
 */
describe('combo minigrid far outside its range waits to enter (spec 389)', () => {
  before(async function () {
    this.timeout(240000)
    Combo = createRequire(__filename)('../comboHelper').default()
    MainBot = createRequire(__filename)('../main').default
    LEVELS = await makeBot().generateBasicGrids({
      pair: SYMBOL,
      topPrice: 61581.6,
      lowPrice: 58649.145,
      sellDisplacement: 0.00135,
      gridType: 'arithmetic',
      levels: 5,
    })
  })

  const LOW = 58649.145
  const TOP = 61581.6
  const STEP = (TOP - LOW) / 5

  /** The real gate in front of the stub venue; records every line sent. */
  const venue = (bot: any, market: () => number) => {
    bot.getLatestPrice = async () => market()
    const stub = bot.placeOrders.bind(bot)
    bot.sent = [] as string[]
    bot.placeOrders = async (b: string, s: string, d: string, diff: any) => {
      const out = await bot.orderPassedGridLevels(s, d, diff)
      for (const g of out.new) {
        bot.sent.push(`${g.side === OrderSideEnum.buy ? 'BUY' : 'SELL'} ${g.price}`)
      }
      return stub(b, s, d, out)
    }
  }
  const sendLadder = (bot: any) => {
    for (const g of bot.minigrid.currentOrders) {
      bot.pendingOrdersList.set(
        MINIGRID_ID,
        (bot.pendingOrdersList.get(MINIGRID_ID) ?? []).concat(g),
      )
    }
    return bot.placeOrders(BOT_ID, SYMBOL, DEAL_ID, {
      new: bot.minigrid.currentOrders.slice(),
      cancel: [],
    })
  }
  const entry = (long: boolean) => (long ? 'BUY' : 'SELL')

  for (const long of [true, false]) {
    const far = long ? LOW - 3 * STEP : TOP + 3 * STEP
    const near = long ? LOW - STEP + 1 : TOP + STEP - 1

    it(`§4.1 ${long ? 'long' : 'short'}: entries past the range by more than a step are not sent`, async () => {
      LONG = long
      const bot = makeBot()
      await (long
        ? settle(bot, OrderSideEnum.sell, sellAt(5), [0, 1, 2, 3, 4, 5])
        : settle(bot, OrderSideEnum.buy, buyAt(0), [0, 1, 2, 3, 4, 5]))
      venue(bot, () => far)
      await sendLadder(bot)
      expect(bot.sent.filter((s: string) => s.startsWith(entry(long)))).to.deep.equal([])
      const ladderEntries = bot.minigrid.currentOrders.filter(
        (g: any) => g.side === (long ? OrderSideEnum.buy : OrderSideEnum.sell),
      )
      expect(ladderEntries.length).to.be.greaterThan(0)
      expect(bot.gridHeldBehind.get(MINIGRID_ID)?.size).to.equal(ladderEntries.length)
      expect(bot.gridHeldOutOfRange.get(MINIGRID_ID)?.size).to.equal(ladderEntries.length)
      const pending = (bot.pendingOrdersList.get(MINIGRID_ID) ?? []).filter(
        (g: any) => g.side === (long ? OrderSideEnum.buy : OrderSideEnum.sell),
      )
      expect(pending, 'held entries left the pending list').to.deep.equal([])
    })

    it(`§4.2 ${long ? 'long' : 'short'}: within one step of the range the nearest entry is sent, as before (spec 336)`, async () => {
      LONG = long
      const bot = makeBot()
      await (long
        ? settle(bot, OrderSideEnum.sell, sellAt(5), [0, 1, 2, 3, 4, 5])
        : settle(bot, OrderSideEnum.buy, buyAt(0), [0, 1, 2, 3, 4, 5]))
      venue(bot, () => near)
      await sendLadder(bot)
      const sent = bot.sent.filter((s: string) => s.startsWith(entry(long)))
      expect(sent).to.deep.equal([long ? `BUY ${buyAt(4)}` : `SELL ${sellAt(1)}`])
      expect(bot.gridHeldOutOfRange.size).to.equal(0)
    })

    it(`§4.4 ${long ? 'long' : 'short'}: held entries are sent when the price comes back within a step`, async () => {
      LONG = long
      const bot = makeBot()
      await (long
        ? settle(bot, OrderSideEnum.sell, sellAt(5), [0, 1, 2, 3, 4, 5])
        : settle(bot, OrderSideEnum.buy, buyAt(0), [0, 1, 2, 3, 4, 5]))
      let market = far
      venue(bot, () => market)
      await sendLadder(bot)
      expect(bot.sent).to.deep.equal([])
      // Still far: nothing.
      market = far + (long ? STEP / 2 : -STEP / 2)
      await bot.resumeOutOfRangeEntries(SYMBOL, market)
      expect(bot.sent).to.deep.equal([])
      // Back within a step: the nearest entry goes, spec 336 holds the rest.
      market = near
      await bot.resumeOutOfRangeEntries(SYMBOL, market)
      expect(bot.sent).to.deep.equal([long ? `BUY ${buyAt(4)}` : `SELL ${sellAt(1)}`])
      expect(bot.gridHeldOutOfRange.size).to.equal(0)
      // A second tick sends nothing twice.
      await bot.resumeOutOfRangeEntries(SYMBOL, market)
      expect(bot.sent).to.have.length(1)
      // The fill of that entry releases the next one, nearest first (spec 336).
      const first = bot.sent[0].split(' ')
      const at = T + 5000
      await bot.process(bot.fill(first[0], +first[1], at), at + 50)
      expect(
        book(bot)[long ? 'buys' : 'sells'],
        'one entry live after the fill',
      ).to.have.length(1)
    })

    it(`§4.4 ${long ? 'long' : 'short'}: the price tick drives the resume`, async () => {
      LONG = long
      const bot = makeBot()
      await (long
        ? settle(bot, OrderSideEnum.sell, sellAt(5), [0, 1, 2, 3, 4, 5])
        : settle(bot, OrderSideEnum.buy, buyAt(0), [0, 1, 2, 3, 4, 5]))
      let market = far
      venue(bot, () => market)
      await sendLadder(bot)
      expect(bot.sent, 'nothing sent while far').to.deep.equal([])
      bot.finishLoad = true
      bot.data.status = 'open'
      bot.lastCheckPerSymbol.set(SYMBOL, Date.now())
      market = near
      await bot.priceUpdateCallback(BOT_ID, { symbol: SYMBOL, price: near, time: Date.now() })
      for (let i = 0; i < 20 && !bot.sent.length; i++) {
        await new Promise((r) => setTimeout(r, 10))
      }
      expect(bot.sent).to.deep.equal([long ? `BUY ${buyAt(4)}` : `SELL ${sellAt(1)}`])
    })
  }

  it('§4.3 exits past the range are still sent; entries wait', async () => {
    for (const long of [true, false]) {
      LONG = long
      const bot = makeBot()
      // Half the minigrid traded: entries on one side, exits on the other.
      await (long
        ? settle(bot, OrderSideEnum.buy, buyAt(2), [0, 1, 2, 3, 4, 5])
        : settle(bot, OrderSideEnum.sell, sellAt(3), [0, 1, 2, 3, 4, 5]))
      // The market ran far past the range on the EXIT side.
      venue(bot, () => (long ? TOP + 5 * STEP : LOW - 5 * STEP))
      await sendLadder(bot)
      const exits = bot.sent.filter((s: string) => !s.startsWith(entry(long)))
      expect(exits, `${long} exit head sent`).to.have.length(1)
      expect(bot.gridHeldOutOfRange.size, 'no exit is held out of range').to.equal(0)
      // And on the ENTRY side: entries wait, exits rest untouched.
      const bot2 = makeBot()
      await (long
        ? settle(bot2, OrderSideEnum.buy, buyAt(2), [0, 1, 2, 3, 4, 5])
        : settle(bot2, OrderSideEnum.sell, sellAt(3), [0, 1, 2, 3, 4, 5]))
      venue(bot2, () => (long ? LOW - 5 * STEP : TOP + 5 * STEP))
      await sendLadder(bot2)
      const exitLines = bot2.minigrid.currentOrders.filter(
        (g: any) => g.side !== (long ? OrderSideEnum.buy : OrderSideEnum.sell),
      )
      expect(bot2.sent.filter((s: string) => s.startsWith(entry(long))), `${long} entries`).to.deep.equal([])
      expect(bot2.sent, `${long} exits all rest`).to.have.length(exitLines.length)
    }
  })

  it('§4.5 a closed deal or minigrid is not resumed', async () => {
    LONG = true
    const bot = makeBot()
    await settle(bot, OrderSideEnum.sell, sellAt(5), [0, 1, 2, 3, 4, 5])
    venue(bot, () => LOW - 3 * STEP)
    await sendLadder(bot)
    bot.getDeal(DEAL_ID).deal.status = 'closed'
    await bot.resumeOutOfRangeEntries(SYMBOL, LOW)
    expect(bot.sent).to.deep.equal([])
  })
})
