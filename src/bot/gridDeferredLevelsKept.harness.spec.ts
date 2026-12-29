process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec `357.grid-ladder-cancelled-by-deferred-levels`.
 *
 * A grid ladder whose SELL levels a Binance Futures Quantitative Rules cooldown
 * deferred was cancelled in full, with no log line, by the bot's own periodic
 * reconcile pass. Three faults chained:
 *
 * 1. `limitOrders` dropped every level whose placement returned nothing from
 *    `this.grids`, including a level the pre-send gate deferred (its
 *    placeholder is held, a retry is armed) and a level an order already rests
 *    on. `this.grids` then no longer described the orders the bot holds, and
 *    the `realOrders` pass cancelled every held order missing from it.
 * 2. The reconnect sweep retired the deferred placeholders as CANCELED while
 *    their retry timers were still armed.
 * 3. The timers fired anyway and placed the retired orders on the venue: live
 *    orders whose stored rows say CANCELED.
 *
 * the first describe drives the REAL `limitOrders` of the grid helper over a stub base; the second
 * drives the REAL `retireNeverPlacedOrder` and `armQuantRulesRetry` of MainBot
 * off its prototype, with `setTimeout` captured so the timer fires on demand.
 *
 * Fixture ids are synthetic: this file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import {
  BotStatusEnum,
  BotType,
  ExchangeEnum,
  OrderSideEnum,
  TypeOrderEnum,
} from '../../types'
import MainBot from './main'
import { MathHelper } from '../utils/math'
import { QuantRulesGuard } from './quantRulesGuard'

const SYMBOL = 'ABCUSDT'
const QTY = 1700
const SELLS = [0.0045, 0.0046, 0.0047, 0.0048]
const BUYS = [0.0043, 0.0042, 0.0041]
/** The level a BUY fill at BUYS[0] opens above it. */
const NEW_SELL = 0.0044

let Helper: any
let botSeq = 0

const level = (price: number, side: OrderSideEnum) =>
  ({
    number: 1,
    price,
    qty: QTY,
    side,
    type: TypeOrderEnum.regular,
    newClientOrderId: `GRID-RO-${side}-${price}`,
  }) as any

const ladder = (sells: number[], buys: number[]) => [
  ...sells.map((p) => level(p, OrderSideEnum.sell)),
  ...buys.map((p) => level(p, OrderSideEnum.buy)),
]

const held = (g: any, orderId: string) =>
  ({
    clientOrderId: g.newClientOrderId,
    orderId,
    symbol: SYMBOL,
    side: g.side,
    status: 'NEW',
    type: 'LIMIT',
    typeOrder: TypeOrderEnum.regular,
    price: `${g.price}`,
    origPrice: `${g.price}`,
    origQty: `${g.qty}`,
    executedQty: '0',
    exchange: ExchangeEnum.binanceUsdm,
  }) as any

type Send = 'place' | 'defer' | 'refuse'

const buildGrid = (decide: (g: any) => Send) => {
  const sent: any[] = []
  const cancelled: any[] = []
  const logs: string[] = []
  const botId = `00000000000000000000e${(++botSeq).toString().padStart(3, '0')}`
  let next: any[] = []

  class TestBot extends Helper {
    math = new MathHelper()
    botId = botId
    userId = 'test-user'
    botType = BotType.grid
    log = false
    blockLimit = false
    stopFilled = false
    firstRun = false
    grids: any[] | null = null
    prevGrids: any[] | null = null
    orders = new Map<string, any>()
    orderStatuses = ['NEW', 'PARTIALLY_FILLED']
    ordersInProgress = new Set<string>()
    exchange = {}
    data: any = {
      _id: botId,
      status: BotStatusEnum.open,
      exchange: ExchangeEnum.binanceUsdm,
      settings: { pair: SYMBOL, futures: true },
    }
    get futuresStrategy() {
      return 'SHORT'
    }
    get hedge() {
      return false
    }
    // --- the engine's own, borrowed ---
    findDiff(a: any, b: any, c?: boolean) {
      return (MainBot.prototype as any).findDiff.call(this, a, b, c)
    }
    isOrderExist(g: any, t: any) {
      return (MainBot.prototype as any).isOrderExist.call(this, g, t)
    }
    mapOrderToGrid(o: any, updateId = true) {
      return (MainBot.prototype as any).mapOrderToGrid.call(this, o, updateId)
    }
    findOrderForGrid(g: any, p = false) {
      return (MainBot.prototype as any).findOrderForGrid.call(this, g, p)
    }
    // --- the order map, minimal ---
    getOrdersByStatusAndDealId({ status }: { status?: any }) {
      const want = [status ?? []].flat()
      return [...this.orders.values()].filter((o) => want.includes(o.status))
    }
    getOrderFromMap(id?: string) {
      return id ? this.orders.get(id) : undefined
    }
    // --- I/O and ladder math, stubbed ---
    /** The ladder the next pass rebuilds, as `generateCurrentGrids` sets it. */
    setNextLadder(g: any[]) {
      next = g
    }
    async generateCurrentGrids() {
      this.prevGrids = this.grids
      this.grids = next.map((g) => ({ ...g }))
    }
    async generateCurrentBalances() {}
    async getLatestPrice() {
      return BUYS[0]
    }
    async getExchangeInfo() {
      return { pair: SYMBOL, priceAssetPrecision: 6 }
    }
    getOrderId(prefix: string) {
      return `${prefix}-x`
    }
    /**
     * `sendOrderToExchange`'s three outcomes for a grid level: placed (held,
     * venue id), deferred by the Quantitative Rules pre-send gate (held as the
     * `'-1'` placeholder, nothing returned) or refused with nothing held.
     */
    async sendGridToExchange(g: any) {
      sent.push(g)
      const how = decide(g)
      if (how === 'refuse') return undefined
      const o = held(g, how === 'place' ? `venue-${g.price}` : '-1')
      this.orders.set(o.clientOrderId, o)
      return how === 'place' ? o : undefined
    }
    async cancelGridOnExchange(g: any) {
      const o = this.findOrderForGrid(g)
      if (!o) return undefined
      cancelled.push(o)
      this.orders.delete(o.clientOrderId)
      return { ...o, status: 'CANCELED' }
    }
    async primeCancelBatch() {}
    clearCancelBatch() {}
    batchablePlacements() {
      return []
    }
    async countBalances() {}
    restoreFromRangeOrError() {}
    sendEndProcess() {}
    avgPrice() {}
    updateLevels() {}
    updateProgress() {}
    handleUnknownOrder() {}
    processFilledOrder() {}
    handleLog(m: string) {
      logs.push(m)
    }
    handleDebug() {}
    handleWarn(m: string) {
      logs.push(m)
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  const bot = new (TestBot as any)()
  return { bot, sent, cancelled, logs }
}

const gridKeys = (bot: any) =>
  (bot.grids ?? []).map((g: any) => `${g.side}@${g.price}`).sort()

describe('grid ladder cancelled by its own deferred levels (spec 357)', () => {
  before(function () {
    // One ts-node compile of the helper over the 13k-line base.
    this.timeout(180000)
    Helper = createRequire(__filename)('./helper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  it('a deferred level stays in the ladder, so the reconcile pass cancels nothing (§1.1.1, §4.1)', async () => {
    const { bot, cancelled, sent } = buildGrid((g) =>
      g.side === OrderSideEnum.sell ? 'defer' : 'place',
    )
    bot.setNextLadder(ladder(SELLS, BUYS))
    await bot.limitOrders(bot.botId, OrderSideEnum.buy)
    expect(sent).to.have.length(SELLS.length + BUYS.length)
    expect(gridKeys(bot)).to.deep.equal(
      ladder(SELLS, BUYS)
        .map((g) => `${g.side}@${g.price}`)
        .sort(),
    )
    await bot.limitOrders(bot.botId, OrderSideEnum.buy, undefined, true)
    expect(cancelled.map((o) => o.price)).to.deep.equal([])
  })

  it('a level an order already rests on stays in the ladder after a fill rebuilds it (§1.1.2, §1.2, §4.1)', async () => {
    // Prod: the SELLs rest; a BUY fill rebuilds the ladder, diff.new holds
    // every SELL again (prevGrids had lost them), placement finds each one
    // already held and returns nothing.
    const { bot, cancelled, sent } = buildGrid(() => 'place')
    // Placed by an earlier pass: their ids are not the rebuilt ladder's.
    for (const g of ladder(SELLS, BUYS.slice(1))) {
      const o = {
        ...held(g, `venue-${g.price}`),
        clientOrderId: `GRID-RO-earlier-${g.side}-${g.price}`,
      }
      bot.orders.set(o.clientOrderId, o)
    }
    bot.grids = ladder([], BUYS)
    bot.setNextLadder(ladder([NEW_SELL, ...SELLS], BUYS.slice(1)))
    await bot.limitOrders(bot.botId, OrderSideEnum.buy)
    expect(sent.map((g) => g.price)).to.deep.equal([NEW_SELL])
    expect(gridKeys(bot)).to.include.members(
      SELLS.map((p) => `${OrderSideEnum.sell}@${p}`),
    )
    await bot.limitOrders(bot.botId, OrderSideEnum.buy, undefined, true)
    expect(cancelled.map((o) => o.price)).to.deep.equal([])
  })

  it('a level refused with nothing held still leaves the ladder (§4.1, spec 356 contract)', async () => {
    const { bot } = buildGrid((g) =>
      g.side === OrderSideEnum.sell ? 'refuse' : 'place',
    )
    bot.setNextLadder(ladder(SELLS, BUYS))
    await bot.limitOrders(bot.botId, OrderSideEnum.buy)
    expect(gridKeys(bot)).to.deep.equal(
      ladder([], BUYS)
        .map((g) => `${g.side}@${g.price}`)
        .sort(),
    )
  })

  it('a sell waiting for coins is forgotten once the ladder no longer has it, and only then (spec 434 §2)', async () => {
    const { bot } = buildGrid((g) =>
      g.side === OrderSideEnum.sell ? 'refuse' : 'place',
    )
    const waiting = [0.0043, ...SELLS].map((p) =>
      held(level(p, OrderSideEnum.sell), '-1'),
    )
    bot.fundsWaitingLevels = new Map(waiting.map((o) => [o.origPrice, o]))
    // The ladder now buys at 0.0043.
    bot.setNextLadder(ladder(SELLS, BUYS))
    await bot.limitOrders(bot.botId, OrderSideEnum.buy)
    expect([...bot.fundsWaitingLevels.keys()].map(Number)).to.deep.equal(SELLS)
  })

  it('a rebuild that yields no ladder forgets no sell waiting for coins (spec 592 §1.1.5)', async () => {
    const { bot } = buildGrid(() => 'place')
    const waiting = held(level(0.0043, OrderSideEnum.sell), '-1')
    bot.fundsWaitingLevels = new Map([[waiting.origPrice, waiting]])
    bot.generateCurrentGrids = async () => undefined
    await bot.limitOrders(bot.botId, OrderSideEnum.buy)
    expect(bot.fundsWaitingLevels.size).to.equal(1)
  })

  it('the reconcile pass still cancels a stray held order, and says so (§1.1.3, §4.2)', async () => {
    const { bot, cancelled, logs } = buildGrid(() => 'place')
    bot.setNextLadder(ladder(SELLS, BUYS))
    await bot.limitOrders(bot.botId, OrderSideEnum.buy)
    const stray = held(level(0.005, OrderSideEnum.sell), 'venue-stray')
    bot.orders.set(stray.clientOrderId, stray)
    await bot.limitOrders(bot.botId, OrderSideEnum.buy, undefined, true)
    expect(cancelled.map((o) => o.clientOrderId)).to.deep.equal([
      stray.clientOrderId,
    ])
    expect(
      logs.some(
        (l) =>
          l.includes('Cancelled grid level SELL') &&
          l.includes('0.005') &&
          l.includes('reconcile'),
      ),
      logs.join('\n'),
    ).to.equal(true)
  })
})

// ---------------------------------------------------------------------------
// the Quantitative Rules retry and the never-placed retire
// ---------------------------------------------------------------------------

const PLACEHOLDER = 'GRID-RO-SELL-0.0045-placeholder'
const LONG_AGO = Date.now() - 2 * 3600_000
const ABSENT = 'Order does not exist.'

const placeholder = (over: Record<string, unknown> = {}) =>
  ({
    clientOrderId: PLACEHOLDER,
    orderId: '-1',
    symbol: SYMBOL,
    side: 'SELL',
    status: 'NEW',
    type: 'LIMIT',
    typeOrder: TypeOrderEnum.regular,
    price: '0.0045',
    origPrice: '0.0045',
    origQty: `${QTY}`,
    executedQty: '0',
    transactTime: LONG_AGO,
    updateTime: LONG_AGO,
    exchange: ExchangeEnum.binanceUsdm,
    ...over,
  }) as any

const makeBase = () => {
  const bot: any = Object.create(MainBot.prototype)
  const resent: any[] = []
  const dbWrites: any[] = []
  const logs: string[] = []
  Object.assign(bot, {
    botId: '00000000000000000000f357',
    orders: new Map(),
    ordersKeys: new Set(),
    quantRulesRetryTimers: new Map(),
    quantRulesRetryAttempts: new Map(),
    data: { exchange: ExchangeEnum.binanceUsdm, exchangeUUID: '' },
    exchange: {},
    sharedStream: { addOrder: () => undefined, removeOrder: () => undefined },
    setOrdersToRedis: () => undefined,
    setOrderByStatus: () => undefined,
    removeOrderByStatus: () => undefined,
    setOrderByDeal: () => undefined,
    removeOrderByDeal: () => undefined,
    updateOrderOnDb: (o: any) => dbWrites.push(o),
    sendOrderToExchange: async (o: any) => {
      resent.push(o)
    },
    handleLog: (m: string) => logs.push(m),
    handleWarn: (m: string) => logs.push(m),
    handleDebug: () => undefined,
  })
  Object.defineProperty(bot, 'ignoreErrors', {
    value: false,
    configurable: true,
  })
  return { bot, resent, dbWrites, logs }
}

describe('Quantitative Rules retry vs the never-placed retire (spec 357)', () => {
  const realSetTimeout = global.setTimeout
  const realCount = QuantRulesGuard.violationCount24h
  let fire: Array<() => void> = []

  beforeEach(() => {
    fire = []
    ;(global as any).setTimeout = (cb: () => void) => {
      fire.push(cb)
      return { unref() {} }
    }
    ;(QuantRulesGuard as any).violationCount24h = async () => 0
  })
  afterEach(() => {
    global.setTimeout = realSetTimeout
    ;(QuantRulesGuard as any).violationCount24h = realCount
  })

  const arm = async (bot: any, order: any) =>
    bot.armQuantRulesRetry(
      order,
      undefined,
      { until: Date.now() + 3600_000, level: 3, scope: 'account' },
      order.clientOrderId,
      false,
    )

  it('the retire leaves alone a placeholder whose retry is armed (§1.3, §3.2, §4.3)', async () => {
    const { bot, dbWrites } = makeBase()
    const o = placeholder()
    bot.orders.set(o.clientOrderId, o)
    await arm(bot, o)
    expect(bot.quantRulesRetryTimers.has(o.clientOrderId)).to.equal(true)
    expect(bot.retireNeverPlacedOrder(o, ABSENT)).to.equal(false)
    expect(bot.orders.has(o.clientOrderId)).to.equal(true)
    expect(dbWrites.filter((w) => w.status === 'CANCELED')).to.deep.equal([])
  })

  it('the retire still retires a placeholder with no retry armed (§4.3 control)', () => {
    const { bot, dbWrites } = makeBase()
    const o = placeholder()
    bot.orders.set(o.clientOrderId, o)
    expect(bot.retireNeverPlacedOrder(o, ABSENT)).to.equal(true)
    expect(bot.orders.has(o.clientOrderId)).to.equal(false)
    expect(dbWrites.map((w) => w.status)).to.deep.equal(['CANCELED'])
  })

  it('defer -> retired/cancelled elsewhere -> timer fires: nothing is re-sent (§1.3, §4.4)', async () => {
    const { bot, resent, logs } = makeBase()
    const o = placeholder()
    bot.orders.set(o.clientOrderId, o)
    await arm(bot, o)
    // Whatever took the placeholder back (a cancel, a write-off): it is gone.
    bot.orders.delete(o.clientOrderId)
    expect(fire).to.have.length(1)
    fire[0]()
    await new Promise((r) => setImmediate(r))
    expect(resent).to.deep.equal([])
    expect(bot.quantRulesRetryAttempts.has(o.clientOrderId)).to.equal(false)
    expect(logs.some((l) => l.includes('retry dropped'))).to.equal(true)
  })

  it('a placeholder still held when the timer fires is re-sent (§4.4 control)', async () => {
    const { bot, resent } = makeBase()
    const o = placeholder()
    bot.orders.set(o.clientOrderId, o)
    await arm(bot, o)
    fire[0]()
    await new Promise((r) => setImmediate(r))
    expect(resent.map((r) => r.clientOrderId)).to.deep.equal([PLACEHOLDER])
  })

  it('a venue-refused order (never held when armed) is still re-sent (§4.4 control)', async () => {
    // The post-send -4400 path deletes the order before arming its retry.
    const { bot, resent } = makeBase()
    const o = placeholder()
    await arm(bot, o)
    fire[0]()
    await new Promise((r) => setImmediate(r))
    expect(resent.map((r) => r.clientOrderId)).to.deep.equal([PLACEHOLDER])
  })
})
