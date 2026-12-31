process.env.NODE_ENV = 'testing'

/**
 * Spec 048 §3.5: a Combo reload never places more exit base than the deal's
 * position.
 *
 * Drives the REAL Combo `getDiffForCheckOrders` → `findDiffCombo` → `findDiff`
 * (the reconcile a user's start / reload and a service restart's
 * `checkOrders` place from). A reload loads the minigrids from the database
 * and `prepareMinigrids` regenerates their lines; a trim the last refill made
 * lived only in memory and is gone. The diff then places the untrimmed lines.
 *
 * Numbers from a futures long: position 0.34, lot step 0.01, the minigrid's
 * regenerated sells 0.18 @ 36.26 + 0.17 @ 41.7 (the refill had trimmed the
 * 36.26 sell to 0.17 before the reload). Fixture ids are synthetic — this
 * file is public.
 *
 * Spec 628 §4: the farthest exit gives up the lots, not the largest. §3.6.1,
 * §3.6.3 and §3.6.7 expected the largest until then.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { OrderSideEnum, TypeOrderEnum } from '../../../types'

const DEAL_ID = '000000000000000000000d48'
const BOT_ID = '000000000000000000000b48'
const MG_ID = '000000000000000000000a48'
const SYMBOL = 'SOXLUSDT'

let Helper: any

const line = (side: OrderSideEnum, price: number, qty: number, n: number) =>
  ({
    number: n,
    price,
    qty,
    side,
    newClientOrderId: `CMB-GR-new-${n}`,
    type: TypeOrderEnum.dealGrid,
    dealId: DEAL_ID,
    minigridId: MG_ID,
  }) as any

const buildBot = (opts: {
  isLong?: boolean
  futures?: boolean
  position: number
  lines: any[]
  resting?: any[]
  restart?: boolean
  minNotional?: number
}) => {
  const isLong = opts.isLong ?? true
  const futures = opts.futures ?? true
  const minigrid = {
    schema: {
      _id: MG_ID,
      dealId: DEAL_ID,
      botId: BOT_ID,
      status: 'active',
      symbol: { symbol: SYMBOL, baseAsset: 'SOXL', quoteAsset: 'USDT' },
    },
    initialGrids: [],
    currentOrders: opts.lines,
  }
  const initialBase = isLong ? 0 : opts.position
  const deal = {
    deal: {
      _id: DEAL_ID,
      botId: BOT_ID,
      status: 'open',
      symbol: { symbol: SYMBOL, baseAsset: 'SOXL', quoteAsset: 'USDT' },
      settings: {},
      lastPrice: 35.74,
      initialBalances: { base: initialBase, quote: 100 },
      currentBalances: {
        base: isLong ? opts.position : 0,
        quote: 100,
      },
      fundsScale: [],
    },
    initialOrders: [],
    currentOrders: [],
    previousOrders: [],
  }
  class TestBot extends (Helper as any) {
    botId = BOT_ID
    botType = 'combo'
    combo = true
    data: any = {
      settings: { name: 'bot', pair: [SYMBOL] },
      status: 'open',
      exchange: 'bitgetUsdm',
      flags: [],
      paperContext: false,
    }
    orders = new Map<string, any>(
      (opts.resting ?? []).map((r) => [r.clientOrderId, r]),
    )
    placed: any[] = []
    cancelled: any[] = []
    /** The venue's answer per order id on a restart probe (default: as held). */
    venue = new Map<string, any>()
    loadingComplete = true
    serviceRestart = !!opts.restart
    secondRestart = true
    blockCheck = false
    ids = 0
    shouldProceed() {
      return true
    }
    async isDealForTPLevelCheck() {
      return false
    }
    isOrderQuarantined() {
      return false
    }
    clearOrderStrikes() {}
    async getOrderForReconcile(o: any) {
      return { status: 'OK', data: { ...o, ...(this.venue.get(o.clientOrderId) ?? {}) } }
    }
    async mergeCommonOrderWithOrder(d: any) {
      return d
    }
    updateOrderOnDb() {}
    processFilledOrder() {}
    getOrderId(prefix: string) {
      return `${prefix}-fresh-${++this.ids}`
    }
    async placeOrders(_b: string, _s: string, _d: string, orders: any) {
      this.placed.push(...orders.new)
      this.cancelled.push(...orders.cancel)
      for (const g of orders.cancel) {
        const o = this.orders.get(g.newClientOrderId)
        if (o) {
          this.orders.set(o.clientOrderId, { ...o, status: 'CANCELED' })
        }
      }
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
    get futures() {
      return futures
    }
    get coinm() {
      return false
    }
    getDeal(id?: string) {
      return id === DEAL_ID ? deal : undefined
    }
    getMinigridByDealId() {
      return [minigrid]
    }
    getOrdersByStatusAndDealId({ status }: { status?: string | string[] }) {
      const statuses = status ? [status].flat() : undefined
      return [...this.orders.values()].filter(
        (o) => !statuses || statuses.includes(o.status),
      )
    }
    async getExchangeInfo() {
      return {
        baseAsset: { step: 0.01, minAmount: 0.01 },
        quoteAsset: { minAmount: opts.minNotional ?? 0 },
      }
    }
    async getAggregatedSettings() {
      return {}
    }
    async postUserNotice() {}
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    handleErrors() {}
  }
  const bot = new (TestBot as any)()
  // `isLong` is an instance field on the DCA base, so a getter cannot shadow it.
  bot.isLong = isLong
  return { bot, deal, minigrid }
}

const restingOrder = (
  side: 'BUY' | 'SELL',
  price: string,
  qty: string,
  n: number,
  extra: Record<string, any> = {},
) =>
  ({
    symbol: SYMBOL,
    clientOrderId: `CMB-GR-0000000000${n}`,
    orderId: `${n}`,
    botId: BOT_ID,
    dealId: DEAL_ID,
    minigridId: MG_ID,
    typeOrder: TypeOrderEnum.dealGrid,
    side,
    price,
    origPrice: price,
    origQty: qty,
    executedQty: '0',
    status: 'NEW',
    updateTime: 1790171253829,
    ...extra,
  }) as any

/** Exit base resting once the check ran: held, minus cancelled, plus placed. */
const restingExitsAfter = (bot: any, side: 'BUY' | 'SELL') => {
  const cancelledQty = new Map<string, number>()
  for (const c of bot.cancelled) {
    const k = `${c.side}@${c.price}@${c.qty}`
    cancelledQty.set(k, (cancelledQty.get(k) ?? 0) + 1)
  }
  let total = 0
  for (const o of bot.orders.values()) {
    if (
      o.typeOrder !== TypeOrderEnum.dealGrid ||
      o.side !== side ||
      !['NEW', 'PARTIALLY_FILLED'].includes(o.status)
    ) {
      continue
    }
    const k = `${o.side}@${+o.price}@${+o.origQty}`
    if (cancelledQty.get(k)) {
      cancelledQty.set(k, cancelledQty.get(k)! - 1)
      continue
    }
    total += +o.origQty - +o.executedQty
  }
  for (const g of bot.placed) {
    if (g.type === TypeOrderEnum.dealGrid && g.side === side) total += g.qty
  }
  return +total.toFixed(8)
}

const exitSum = (grids: any[], side: OrderSideEnum) =>
  +grids
    .filter((g) => g.side === side && g.type === TypeOrderEnum.dealGrid)
    .reduce((a, g) => a + g.qty, 0)
    .toFixed(8)

describe('a Combo reload places no more exit base than the position (spec 048 §3.5)', () => {
  before(function () {
    this.timeout(240000)
    Helper = createRequire(__filename)('../comboHelper').default()
  })

  it('§3.5.1 a futures long: lines 0.18 + 0.17 over a 0.34 position place 0.34', async () => {
    const { bot, deal } = buildBot({
      position: 0.34,
      lines: [
        line(OrderSideEnum.buy, 35.22, 0.17, 1),
        line(OrderSideEnum.sell, 36.26, 0.18, 2),
        line(OrderSideEnum.sell, 41.7, 0.17, 3),
      ],
    })
    const diff = await bot.getDiffForCheckOrders(deal, [])
    expect(exitSum(diff.new, OrderSideEnum.sell)).to.equal(0.34)
    // Prices, the entry line and the line count are unchanged.
    expect(
      diff.new.map((g: any) => [g.side, g.price]).sort(),
    ).to.deep.equal(
      [
        [OrderSideEnum.buy, 35.22],
        [OrderSideEnum.sell, 36.26],
        [OrderSideEnum.sell, 41.7],
      ].sort(),
    )
    expect(
      diff.new.find((g: any) => g.side === OrderSideEnum.buy).qty,
    ).to.equal(0.17)
  })

  it('§3.5.2 a ladder within the position is placed untouched', async () => {
    const { bot, deal } = buildBot({
      position: 0.35,
      lines: [
        line(OrderSideEnum.sell, 36.26, 0.18, 2),
        line(OrderSideEnum.sell, 41.7, 0.17, 3),
      ],
    })
    const diff = await bot.getDiffForCheckOrders(deal, [])
    expect(diff.new.map((g: any) => g.qty)).to.deep.equal([0.18, 0.17])
  })

  it('§3.5.3 a futures short: buy-backs held to the position', async () => {
    const { bot, deal } = buildBot({
      isLong: false,
      position: 0.34,
      lines: [
        line(OrderSideEnum.buy, 34.12, 0.18, 1),
        line(OrderSideEnum.buy, 33.01, 0.17, 2),
      ],
    })
    const diff = await bot.getDiffForCheckOrders(deal, [])
    expect(exitSum(diff.new, OrderSideEnum.buy)).to.equal(0.34)
  })

  it('§3.5.4 a spot short is not capped (its buy-backs are its profit)', async () => {
    const { bot, deal } = buildBot({
      isLong: false,
      futures: false,
      position: 0.34,
      lines: [
        line(OrderSideEnum.buy, 34.12, 0.18, 1),
        line(OrderSideEnum.buy, 33.01, 0.17, 2),
      ],
    })
    const diff = await bot.getDiffForCheckOrders(deal, [])
    expect(exitSum(diff.new, OrderSideEnum.buy)).to.equal(0.35)
  })

  // §3.6: a SERVICE restart does not sweep the book, and the reconcile pairs
  // a line with the order resting at its price whatever that order's size.
  // Drives the real restart branch of `checkOrders` (dcaHelper).
  const overBook = () => [
    restingOrder('SELL', '36.26', '0.18', 2),
    restingOrder('SELL', '41.7', '0.17', 3),
  ]
  const overLines = () => [
    line(OrderSideEnum.sell, 36.26, 0.18, 2),
    line(OrderSideEnum.sell, 41.7, 0.17, 3),
  ]

  it('§3.6.1 a restart re-sizes a resting book over the position: 0.18 + 0.17 against 0.34 ends at 0.34', async () => {
    const { bot } = buildBot({
      position: 0.34,
      lines: overLines(),
      resting: overBook(),
      restart: true,
    })
    await bot.checkOrders(BOT_ID)
    expect(restingExitsAfter(bot, 'SELL')).to.be.at.most(0.34)
    expect(
      bot.cancelled.map((g: any) => [g.price, g.qty, g.newClientOrderId]),
    ).to.deep.equal([[41.7, 0.17, 'CMB-GR-00000000003']])
    expect(
      bot.placed.map((g: any) => [g.side, g.price, g.qty]),
    ).to.deep.equal([[OrderSideEnum.sell, 41.7, 0.16]])
    // The cancelled order's id is spent; the replacement takes a fresh one.
    expect(bot.placed[0].newClientOrderId).to.match(/^CMB-GR-fresh-/)
    // The 36.26 sell, nearest the price, is not touched.
    expect(bot.cancelled.map((g: any) => g.price)).to.not.include(36.26)
  })

  it('§3.6.2 a restart leaves a resting book within the position exactly as it is', async () => {
    const { bot } = buildBot({
      position: 0.35,
      lines: overLines(),
      resting: overBook(),
      restart: true,
    })
    await bot.checkOrders(BOT_ID)
    expect(bot.cancelled).to.deep.equal([])
    expect(bot.placed).to.deep.equal([])
  })

  it('§3.6.3 a futures short: resting buy-backs over the position are re-sized', async () => {
    const { bot } = buildBot({
      isLong: false,
      position: 0.34,
      lines: [
        line(OrderSideEnum.buy, 34.12, 0.18, 1),
        line(OrderSideEnum.buy, 33.01, 0.17, 2),
      ],
      resting: [
        restingOrder('BUY', '34.12', '0.18', 1),
        restingOrder('BUY', '33.01', '0.17', 2),
      ],
      restart: true,
    })
    await bot.checkOrders(BOT_ID)
    expect(restingExitsAfter(bot, 'BUY')).to.be.at.most(0.34)
    expect(bot.cancelled.map((g: any) => g.price)).to.deep.equal([33.01])
  })

  it('§3.6.4 a spot short is not trimmed (its buy-backs are its profit)', async () => {
    const { bot } = buildBot({
      isLong: false,
      futures: false,
      position: 0.34,
      lines: [
        line(OrderSideEnum.buy, 34.12, 0.18, 1),
        line(OrderSideEnum.buy, 33.01, 0.17, 2),
      ],
      resting: [
        restingOrder('BUY', '34.12', '0.18', 1),
        restingOrder('BUY', '33.01', '0.17', 2),
      ],
      restart: true,
    })
    await bot.checkOrders(BOT_ID)
    expect(bot.cancelled).to.deep.equal([])
  })

  it('§3.6.5 a part-filled exit is counted but never pulled', async () => {
    const { bot } = buildBot({
      position: 0.34,
      lines: overLines(),
      resting: [
        restingOrder('SELL', '36.26', '0.18', 2, {
          status: 'PARTIALLY_FILLED',
          executedQty: '0.05',
        }),
        restingOrder('SELL', '41.7', '0.17', 3),
      ],
      restart: true,
    })
    // 0.13 + 0.17 = 0.30 rests: within the position, so nothing to do.
    await bot.checkOrders(BOT_ID)
    expect(bot.cancelled).to.deep.equal([])
  })

  it('§3.6.6 a restart that finds an exit filled leaves the trim to the fill', async () => {
    const { bot } = buildBot({
      position: 0.34,
      lines: overLines(),
      resting: overBook(),
      restart: true,
    })
    bot.venue.set('CMB-GR-00000000003', {
      status: 'FILLED',
      executedQty: '0.17',
    })
    await bot.checkOrders(BOT_ID)
    expect(bot.cancelled).to.deep.equal([])
  })

  // The user start (`restoreWork`, `!serviceRestart`) calls the same check
  // with the lines it is about to place for the deal.
  it('§3.6.7 the start check counts the exits about to be placed', async () => {
    const { bot } = buildBot({
      position: 0.34,
      lines: overLines(),
      resting: [restingOrder('SELL', '36.26', '0.18', 2)],
    })
    const missing = bot.getMinigridByDealId({ dealId: DEAL_ID })[0]
      .currentOrders.filter((g: any) => g.price === 41.7)
    await bot.trimRestingExitsOverPosition(DEAL_ID, missing)
    // The line about to be placed is the farthest: it gives the lot, so the
    // resting order stays.
    expect(missing.map((g: any) => g.qty)).to.deep.equal([0.16])
    expect(bot.cancelled).to.deep.equal([])
  })

  it('§3.6.8 the start check leaves a book within the position alone', async () => {
    const { bot } = buildBot({
      position: 0.35,
      lines: overLines(),
      resting: [restingOrder('SELL', '36.26', '0.18', 2)],
    })
    const missing = bot.getMinigridByDealId({ dealId: DEAL_ID })[0]
      .currentOrders.filter((g: any) => g.price === 41.7)
    await bot.trimRestingExitsOverPosition(DEAL_ID, missing)
    expect(bot.cancelled).to.deep.equal([])
    expect(bot.placed).to.deep.equal([])
  })

  // Spec 628 §4.6: a book the largest-first rule had stripped near the price.
  for (const isLong of [true, false]) {
    it(`628 §4.6 a restart gives a ${isLong ? 'long' : 'futures short'} its nearest exits back and pulls the farthest`, async () => {
      const side = isLong ? OrderSideEnum.sell : OrderSideEnum.buy
      const at = (p: number) => (isLong ? p : 80 - p)
      const { bot } = buildBot({
        isLong,
        position: 0.4,
        lines: [
          line(side, at(36), 0.2, 1),
          line(side, at(37), 0.2, 2),
          line(side, at(41), 0.15, 3),
          line(side, at(42), 0.15, 4),
        ],
        resting: [
          restingOrder(isLong ? 'SELL' : 'BUY', `${at(41)}`, '0.15', 3),
          restingOrder(isLong ? 'SELL' : 'BUY', `${at(42)}`, '0.15', 4),
        ],
        restart: true,
      })
      await bot.checkOrders(BOT_ID)
      expect(
        bot.placed.map((g: any) => [g.price, g.qty]).sort(),
      ).to.deep.equal([[at(36), 0.2], [at(37), 0.2]].sort())
      expect(
        bot.cancelled.map((g: any) => g.price).sort(),
      ).to.deep.equal([at(41), at(42)].sort())
      expect(restingExitsAfter(bot, isLong ? 'SELL' : 'BUY')).to.equal(0.4)
    })
  }

  it('628 §4.2 a trimmed line is not left under the venue minimum', async () => {
    const { bot, deal } = buildBot({
      position: 0.34,
      minNotional: 5,
      lines: [
        line(OrderSideEnum.sell, 36.26, 0.18, 2),
        line(OrderSideEnum.sell, 41.7, 0.18, 3),
        line(OrderSideEnum.sell, 42.5, 0.18, 4),
      ],
    })
    const diff = await bot.getDiffForCheckOrders(deal, [])
    // 5 USDT is 0.12 at 41.7: 42.5 goes, 41.7 gives the other 0.02.
    expect(diff.new.map((g: any) => [g.price, g.qty])).to.deep.equal([
      [36.26, 0.18],
      [41.7, 0.16],
    ])
    const tight = buildBot({
      position: 0.27,
      minNotional: 5,
      lines: [
        line(OrderSideEnum.sell, 36.26, 0.18, 2),
        line(OrderSideEnum.sell, 41.7, 0.18, 3),
      ],
    })
    const d2 = await tight.bot.getDiffForCheckOrders(tight.deal, [])
    // Leaving 0.09 at 41.7 would be refused: it keeps 0.12, 36.26 gives 0.03.
    expect(d2.new.map((g: any) => [g.price, g.qty])).to.deep.equal([
      [36.26, 0.15],
      [41.7, 0.12],
    ])
  })
})
