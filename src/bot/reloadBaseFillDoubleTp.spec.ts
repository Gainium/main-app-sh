process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec
 * `427.a-reload-during-a-base-fill-places-a-second-take-profit`.
 *
 * Drives the REAL `checkOrders` and the REAL deal-locked `placeOrders` above
 * `placeOrdersHoldingDealLock`, which is recorded, not run. The exchange
 * lookups are faked.
 *
 * The race, as it ran in production on a futures SHORT: a settings save
 * reloads the bot while its base order fills. `checkOrders` takes its order
 * snapshot before the fill path's take profit exists; the fill path then
 * places that TP (priced from the base order's request price) under the deal
 * lock, while the deal's grid TP is priced from the true fill average. Same
 * size, different price. The check placed the grid TP as well: two
 * reduce-only TPs of the full size for one deal.
 *
 * Fixture ids and prices are synthetic — this file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { OrderSideEnum, StatusEnum, TypeOrderEnum } from '../../types'

const DEAL_ID = '000000000000000000000d27'
const BOT_ID = '000000000000000000000b27'
const SYMBOL = 'ABCUSDT'

const order = (o: Record<string, unknown>) =>
  ({
    symbol: SYMBOL,
    botId: BOT_ID,
    dealId: DEAL_ID,
    executedQty: '0',
    status: 'NEW',
    updateTime: 1790174505362,
    ...o,
  }) as any

/** What the snapshot holds: the filled entry and two resting DCA orders. */
const BOOK = () => [
  order({
    clientOrderId: 'D-BO-1',
    orderId: '1',
    typeOrder: TypeOrderEnum.dealStart,
    side: 'SELL',
    price: '1.0635',
    origQty: '56',
    executedQty: '56',
    status: 'FILLED',
  }),
  order({
    clientOrderId: 'D-RO-1',
    orderId: '2',
    typeOrder: TypeOrderEnum.dealRegular,
    side: 'SELL',
    price: '1.1197',
    origQty: '107',
  }),
  order({
    clientOrderId: 'D-RO-2',
    orderId: '3',
    typeOrder: TypeOrderEnum.dealRegular,
    side: 'SELL',
    price: '1.1759',
    origQty: '204',
  }),
]

/** The fill path's TP: priced from the request price. */
const FILL_PATH_TP = () =>
  order({
    clientOrderId: 'D-TP-fill',
    orderId: '-1',
    typeOrder: TypeOrderEnum.dealTP,
    side: 'BUY',
    price: '1.0571',
    origQty: '56',
    reduceOnly: true,
  })

/** The deal's grid: DCA levels plus the TP priced from the fill average. */
const GRID = (tpQty = 56) => [
  {
    number: 0,
    price: 1.1197,
    qty: 107,
    side: OrderSideEnum.sell,
    newClientOrderId: 'D-RO-g1',
    type: TypeOrderEnum.dealRegular,
    dealId: DEAL_ID,
  },
  {
    number: 1,
    price: 1.1759,
    qty: 204,
    side: OrderSideEnum.sell,
    newClientOrderId: 'D-RO-g2',
    type: TypeOrderEnum.dealRegular,
    dealId: DEAL_ID,
  },
  {
    number: 0,
    price: 1.0585,
    qty: tpQty,
    side: OrderSideEnum.buy,
    newClientOrderId: 'D-TP-grid',
    type: TypeOrderEnum.dealTP,
    dealId: DEAL_ID,
  },
]

let Helper: any

const buildBot = (grid: any[]) => {
  const placed: any[] = []
  const deal = {
    deal: {
      _id: DEAL_ID,
      botId: BOT_ID,
      status: 'open',
      symbol: { symbol: SYMBOL, baseAsset: 'ABC', quoteAsset: 'USDT' },
      settings: {},
      levels: { all: 3, complete: 1 },
    },
    initialOrders: grid,
    currentOrders: grid,
    previousOrders: [],
  }
  class TestBot extends (Helper as any) {
    placed = placed
    botId = BOT_ID
    loadingComplete = true
    serviceRestart = true
    secondRestart = true
    blockCheck = false
    data: any = {
      settings: { name: 'bot', pair: [SYMBOL] },
      status: 'open',
      exchange: 'binanceUsdm',
      flags: [],
      paperContext: false,
    }
    orders = new Map<string, any>(BOOK().map((r) => [r.clientOrderId, r]))
    shouldProceed() {
      return true
    }
    getDeal(id?: string) {
      return id === DEAL_ID ? deal : undefined
    }
    getOrdersByStatusAndDealId({
      status,
      dealId,
      defaultStatuses,
    }: {
      status?: string | string[]
      dealId?: string
      defaultStatuses?: boolean
    }) {
      const statuses = defaultStatuses
        ? ['NEW', 'PARTIALLY_FILLED']
        : status
          ? [status].flat()
          : undefined
      return [...this.orders.values()].filter(
        (o) =>
          (!statuses || statuses.includes(o.status)) &&
          (!dealId || o.dealId === dealId),
      )
    }
    async getAggregatedSettings() {
      return {}
    }
    async isDealForTPLevelCheck() {
      return false
    }
    isOrderQuarantined() {
      return false
    }
    restartProbeExhausted() {
      return false
    }
    clearOrderStrikes() {}
    async getOrderForReconcile(o: any) {
      return { status: StatusEnum.ok, data: { ...o } }
    }
    async mergeCommonOrderWithOrder(_d: any, o: any) {
      return o
    }
    async adoptExchangeOrderId() {}
    async getDiffForCheckOrders() {
      return { new: [], cancel: [] }
    }
    /**
     * The send itself. The fill path's TP enters the order map here, after
     * the awaits `sendOrderToExchange` makes before `setOrder`, and the venue
     * call then takes a while.
     */
    async placeOrdersHoldingDealLock(
      _b: string,
      _s: string,
      _d: string,
      orders: any,
    ) {
      for (const g of orders.new) {
        if (g.newClientOrderId === 'D-TP-fill') {
          // The fee and guard lookups ahead of `setOrder`: the check has
          // already taken its snapshot and decided by the time this lands.
          await new Promise((r) => setTimeout(r, 10))
          const tp = FILL_PATH_TP()
          this.orders.set(tp.clientOrderId, tp)
          await new Promise((r) => setTimeout(r, 30))
          tp.orderId = '9'
        } else {
          placed.push(g)
        }
      }
    }
    async cancelOrderOnExchange() {}
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    handleErrors() {}
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  return new (TestBot as any)()
}

/** The fill path's placement, through the real deal-locked `placeOrders`. */
const fillPathPlacesTp = (bot: any) =>
  bot.placeOrders(BOT_ID, SYMBOL, DEAL_ID, {
    new: [{ ...GRID()[2], price: 1.0571, newClientOrderId: 'D-TP-fill' }],
    cancel: [],
  })

const placedTps = (bot: any) =>
  bot.placed.filter((g: any) => g.type === TypeOrderEnum.dealTP)

describe('a reload while the base order fills (spec 427)', () => {
  before(function () {
    // One ts-node compile of the DCA mixin and everything under it.
    this.timeout(240000)
    Helper = createRequire(__filename)('./dcaHelper').default()
  })

  it('§1.1 places no second TP when the fill path placed one under the deal lock after the snapshot', async () => {
    const bot = buildBot(GRID())
    // The fill path takes the deal lock first; the reload's check runs
    // alongside it, with a snapshot that does not hold that TP yet.
    const fill = fillPathPlacesTp(bot)
    const check = bot.checkOrders(BOT_ID)
    await Promise.all([fill, check])
    expect(placedTps(bot), 'one take profit for one deal').to.deep.equal([])
    expect(
      [...bot.orders.values()].filter(
        (o: any) => o.typeOrder === TypeOrderEnum.dealTP,
      ).length,
    ).to.equal(1)
  })

  it('§1.1 places no second TP when the fill path placed one between the snapshot and the grid check', async () => {
    const bot = buildBot(GRID())
    const original = bot.isDealForTPLevelCheck.bind(bot)
    bot.isDealForTPLevelCheck = async (d: any) => {
      const tp = FILL_PATH_TP()
      bot.orders.set(tp.clientOrderId, tp)
      return original(d)
    }
    await bot.checkOrders(BOT_ID)
    expect(placedTps(bot)).to.deep.equal([])
  })

  it('§1.2 still places the grid TP of a deal that rests none', async () => {
    const bot = buildBot(GRID())
    await bot.checkOrders(BOT_ID)
    expect(placedTps(bot).map((g: any) => g.price)).to.deep.equal([1.0585])
  })

  it('§1.2 a resting TP at the grid price and size is left alone', async () => {
    const bot = buildBot(GRID())
    const tp = { ...FILL_PATH_TP(), price: '1.0585', orderId: '9' }
    bot.orders.set(tp.clientOrderId, tp)
    await bot.checkOrders(BOT_ID)
    expect(placedTps(bot)).to.deep.equal([])
  })
})
