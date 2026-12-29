process.env.NODE_ENV = 'testing'

/**
 * Spec `516` — a combo deal can leave its position through a grid order, not
 * only through its take profit. A cancel that meets such a fill must book it.
 *
 * Drives the REAL combo `closeDealById` (the cancel), `updateMinigrid`,
 * `createTransaction`, `bookFillAfterCancel` and the REAL
 * `processDealCloseHoldingLock`, with an in-memory venue and in-memory stores.
 *
 * The deal bought (sold, for a short) QTY at ENTRY and rests one closing grid
 * for the whole of it. Fixture ids are synthetic: this file is public.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../../utils/math'
import { DealStats } from '../worker/statsService'
import {
  BotType,
  CloseDCATypeEnum,
  ComboMinigridStatusEnum,
  ExchangeEnum,
  OrderSideEnum,
  StatusEnum,
  StrategyEnum,
  TypeOrderEnum,
} from '../../../types'

const SYMBOL = 'SYNUSDT'
const BOT_ID = '000000000000000000000b16'
const USER_ID = '000000000000000000000416'
const DEAL_ID = '000000000000000000000d16'
const MINIGRID_ID = '000000000000000000000a16'
const GRID = 'CMB-GR-exit'
const QTY = 4
const ENTRY = 100
const FEE = 0.0005
const T = 1790000000000

let Combo: any
let MainBot: any

type Venue = {
  /** What the venue has executed of the grid when the cancel reaches it. */
  executed: number
  /** Filled as the cancel arrives; the stream reports it this much later. */
  streamAfterMs?: number
  /** The cancel finds no order and the read-back still says NEW, once. */
  stillResting?: boolean
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

const makeBot = async (isLong: boolean, venue: Venue) => {
  const exitPrice = isLong ? 101 : 99
  const low = isLong ? ENTRY : 98
  const top = isLong ? 102 : ENTRY
  const symbol = { symbol: SYMBOL, baseAsset: 'SYN', quoteAsset: 'USDT' }
  const row = (extra: any) => ({
    symbol: SYMBOL,
    botId: BOT_ID,
    userId: USER_ID,
    dealId: DEAL_ID,
    exchange: ExchangeEnum.binanceUsdm,
    type: 'LIMIT',
    ...extra,
  })
  const entry = row({
    clientOrderId: 'CMB-BO-entry',
    typeOrder: TypeOrderEnum.dealStart,
    side: isLong ? 'BUY' : 'SELL',
    status: 'FILLED',
    price: `${ENTRY}`,
    origPrice: `${ENTRY}`,
    origQty: `${QTY}`,
    executedQty: `${QTY}`,
    updateTime: T,
    transactTime: T,
  })
  const grid = row({
    clientOrderId: GRID,
    minigridId: MINIGRID_ID,
    typeOrder: TypeOrderEnum.dealGrid,
    side: isLong ? 'SELL' : 'BUY',
    status: 'NEW',
    price: `${exitPrice}`,
    origPrice: `${exitPrice}`,
    origQty: `${QTY}`,
    executedQty: '0',
    updateTime: T + 1000,
    transactTime: T + 1000,
  })
  const deal: any = {
    _id: DEAL_ID,
    botId: BOT_ID,
    userId: USER_ID,
    status: 'open',
    strategy: isLong ? StrategyEnum.long : StrategyEnum.short,
    symbol,
    settings: {},
    avgPrice: ENTRY,
    lastPrice: ENTRY,
    initialPrice: ENTRY,
    size: QTY,
    levels: { all: 1, complete: 1 },
    profit: { total: 0, totalUsd: 0, gridProfit: 0, gridProfitUsd: 0 },
    currentBalances: { base: 0, quote: 0 },
    initialBalances: { base: 0, quote: 0 },
    usage: { current: { base: 0, quote: 0 }, max: { base: 0, quote: 0 } },
    stats: { trackTime: 0 },
    commission: 0,
    tags: [],
    flags: [],
  }
  const stored = { ...deal, profit: { ...deal.profit } }
  const transactions: any[] = []
  const events: string[] = []
  const placed: any[] = []
  const memory = new Map<string, any>()

  class TestBot extends Combo {
    math = new MathHelper()
    botId = BOT_ID
    userId = USER_ID
    botType = BotType.combo
    exchange = {} as any
    combo = true
    isLong = isLong
    hedge = false
    feeOrder = false
    log = false
    loadingComplete = true
    closingFillSettleMs = 400
    closingFillPollMs = 5
    stream: Promise<unknown>[] = []
    data: any = {
      _id: BOT_ID,
      userId: USER_ID,
      exchange: ExchangeEnum.binanceUsdm,
      paperContext: false,
      created: new Date(T),
      flags: [],
      profit: { total: 0, totalUsd: 0 },
      deals: { all: 1, active: 1 },
      settings: {
        name: 'combo',
        pair: [SYMBOL],
        futures: true,
        coinm: false,
        strategy: isLong ? StrategyEnum.long : StrategyEnum.short,
        profitCurrency: 'quote',
      },
    }
    dealsDb = {
      readData: async () => ({
        status: StatusEnum.ok,
        data: { result: { ...stored, profit: { ...stored.profit } } },
      }),
      updateData: async (_f: any, u: any) => {
        for (const [k, v] of Object.entries(u.$inc ?? {})) {
          const [a, b] = k.split('.')
          if (b) {
            ;(stored as any)[a][b] += v as number
          } else {
            ;(stored as any)[a] = ((stored as any)[a] ?? 0) + (v as number)
          }
        }
        Object.assign(stored, u.$set ?? {})
        return { status: StatusEnum.ok }
      },
    } as any
    ordersDb = {
      readData: async () => ({
        status: StatusEnum.ok,
        data: { result: [entry, grid].map((o) => ({ ...o })) },
      }),
      updateData: async () => ({ status: StatusEnum.ok }),
      countData: async () => ({ status: StatusEnum.ok, data: { result: 0 } }),
    } as any
    transactionsDb = {
      countData: async (f: any) => ({
        status: StatusEnum.ok,
        data: {
          result: transactions.filter((t) => t.index === f.index).length,
        },
      }),
      readData: async () => ({
        status: StatusEnum.ok,
        data: { result: transactions },
      }),
      createData: async (t: any) => {
        transactions.push(t)
        return { status: StatusEnum.ok, data: t }
      },
    } as any
    minigridDb = {
      readData: async () => ({
        status: StatusEnum.ok,
        data: { result: { status: ComboMinigridStatusEnum.closed } },
      }),
      updateData: async () => ({ status: StatusEnum.ok }),
    } as any
    botEventDb = {
      createData: (e: any) => events.push(e.description),
    } as any

    get futures() {
      return true
    }
    get coinm() {
      return false
    }
    get isBitget() {
      return false
    }
    shouldProceed() {
      return true
    }
    generateBasicGrids(a: any) {
      return MainBot.prototype.generateBasicGrids.call(this, a)
    }
    generateGridsOnPrice(...a: any[]) {
      return MainBot.prototype.generateGridsOnPrice.apply(this, a)
    }
    getSellBuyCount(...a: any[]) {
      return MainBot.prototype.getSellBuyCount.apply(this, a)
    }
    async baseAssetPrecision() {
      return 3
    }
    async getAggregatedSettings() {
      return { futures: true, coinm: false, profitCurrency: 'quote' }
    }
    async getExchangeInfo() {
      return {
        pair: SYMBOL,
        priceAssetPrecision: 2,
        baseAsset: { minAmount: 0.001, step: 0.001, name: 'SYN' },
        quoteAsset: { minAmount: 0.5, step: 0.01, name: 'USDT' },
      }
    }
    async getUserFee() {
      return { maker: FEE, taker: FEE }
    }
    async getUsdRate() {
      return 1
    }
    async getLatestPrice() {
      return exitPrice
    }
    async profitBase() {
      return false
    }
    getDeal(id?: string) {
      return memory.get(`${id}`)
    }
    getOpenDeals() {
      return [...memory.values()]
    }
    deleteDeal(id: string) {
      memory.delete(id)
    }
    getMinigrid(id: string) {
      return memory.has(DEAL_ID) && id === MINIGRID_ID ? minigrid : undefined
    }
    getMinigridByDealId() {
      return memory.has(DEAL_ID) ? [minigrid] : []
    }
    getOrderFromMap(id: string) {
      return this.orders.get(id)
    }
    getOrdersByStatusAndDealId({ status, dealId }: any) {
      const wanted = status ? [status].flat() : undefined
      return [...this.orders.values()].filter(
        (o: any) =>
          (!wanted || wanted.includes(o.status)) &&
          (!dealId || o.dealId === dealId),
      )
    }
    removeOrdersByDeal() {
      this.orders.clear()
    }
    getOrderId(prefix: string) {
      return `${prefix}-${Math.random()}`
    }
    /** The venue: it cancels what rests and answers with what has executed. */
    async cancelOrderOnExchange(o: any, _e: any, _r: any, promote = true) {
      if (!['NEW', 'PARTIALLY_FILLED'].includes(o.status)) {
        return null
      }
      await wait(1)
      if (venue.stillResting) {
        venue.stillResting = false
        return null
      }
      if (venue.streamAfterMs !== undefined) {
        // Filled first: the read-back answers FILLED, the stream reports it too.
        this.reportFill(venue.streamAfterMs)
        return Object.assign(o, { status: 'FILLED', executedQty: `${QTY}` })
      }
      o.executedQty = `${venue.executed}`
      o.status = venue.executed >= QTY ? 'FILLED' : 'CANCELED'
      if (o.status === 'CANCELED' && promote && venue.executed > 0) {
        o.status = 'FILLED'
      }
      return o
    }
    reportFill(afterMs = 0, qty = QTY) {
      const report = {
        ...grid,
        status: 'FILLED',
        executedQty: `${qty}`,
        updateTime: T + 5000,
      }
      this.stream.push(
        wait(afterMs).then(() => {
          if (this.orders.has(GRID)) {
            this.orders.set(GRID, report)
          }
          return this.processFilledOrder(report)
        }),
      )
    }
    async cancelStoredDealOrders() {
      return true
    }
    async noteCloseSweep() {}
    async finishCloseSweep() {}
    async bookLimitRemainderSweep() {
      return false
    }
    async placeOrders(_b: string, _s: string, _d: string, diff: any) {
      placed.push(...(diff?.new ?? []))
    }
    async sendGridToExchange(g: any) {
      placed.push(g)
      return null
    }
    saveDeal(d: any, set: any = {}) {
      for (const [k, v] of Object.entries(set)) {
        if (!k.includes('.')) {
          ;(stored as any)[k] = k === 'profit' ? { ...(v as any) } : v
        }
      }
      return Promise.resolve(d)
    }
    saveMinigrid() {
      return Promise.resolve()
    }
    saveProfitToDb(usd: number) {
      this.history += usd
    }
    history = 0
    async calculateDealBalances() {}
    async checkDealSlMethods() {}
    checkDealsPriceExtremum() {}
    updateBotDealStats() {}
    calculateBotBalances() {}
    async updateAssets() {}
    autoRebalancing() {}
    recordDealCostFacts() {}
    removeDealFromStopLossMethods() {}
    clearTrailingRetryTimer() {}
    botUpdateStats() {}
    resetAssets() {}
    async updateBotDeals() {}
    updateUsage() {}
    async checkDealsAllowedMethods() {}
    updateDealLastTime() {}
    async afterDealClose() {
      return false
    }
    async settleClosedDealFunding() {}
    async dealLeftOpenSizeWithEntry(d: any) {
      return { left: d.size, closed: false }
    }
    sendDealClosedAlert() {}
    updateData() {}
    emit() {}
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
  bot.orders = new Map([
    [entry.clientOrderId, entry],
    [grid.clientOrderId, { ...grid }],
  ])
  const levels = await bot.generateBasicGrids({
    pair: SYMBOL,
    topPrice: top,
    lowPrice: low,
    sellDisplacement: 0.001,
    gridType: 'arithmetic',
    levels: 2,
  })
  const minigrid: any = {
    schema: {
      _id: MINIGRID_ID,
      dealId: DEAL_ID,
      botId: BOT_ID,
      status: ComboMinigridStatusEnum.active,
      lockClose: false,
      symbol,
      initialPrice: ENTRY,
      realInitialPrice: ENTRY,
      lastPrice: ENTRY,
      lastSide: isLong ? OrderSideEnum.buy : OrderSideEnum.sell,
      settings: { lowPrice: low, topPrice: top, levels: 2, budget: 400 },
      transactions: { buy: 0, sell: 0 },
      profit: { total: 0, totalUsd: 0 },
      currentBalances: { base: 0, quote: 0 },
      assets: {},
    },
    initialGrids: levels,
    currentOrders: [],
  }
  memory.set(DEAL_ID, {
    deal,
    initialOrders: [],
    currentOrders: [],
    previousOrders: [],
    closeBySl: false,
    closeByTp: false,
    notCheckSl: false,
  })
  const cancel = async () => {
    await bot.closeDealById(BOT_ID, DEAL_ID, CloseDCATypeEnum.cancel)
    await Promise.all(bot.stream)
    await wait(30)
  }
  const gross = QTY * Math.abs(exitPrice - ENTRY)
  const fees = QTY * (ENTRY + exitPrice) * FEE
  return { bot, stored, events, placed, cancel, net: gross - fees, fees }
}

/** One close, one event, the real result, on the deal and on the bot. */
const expectClosed = (t: Awaited<ReturnType<typeof makeBot>>) => {
  expect(t.stored.status).to.equal('closed')
  expect(t.stored.profit.total).to.be.closeTo(t.net, 1e-6)
  expect(t.bot.data.profit.total).to.be.closeTo(t.net, 1e-6)
  expect(t.bot.history).to.be.closeTo(t.net, 1e-6)
  expect(t.stored.commission).to.be.closeTo(t.fees, 1e-6)
  expect(t.placed).to.deep.equal([])
  expect(t.events.join()).not.to.contain('left open')
  expect(t.events).to.have.length(1)
}

for (const isLong of [true, false]) {
  describe(`combo cancel vs its own grid exit, ${isLong ? 'long' : 'short'} (spec 516)`, () => {
    before(function () {
      this.timeout(240000)
      Combo = createRequire(__filename)('../comboHelper').default()
      MainBot = createRequire(__filename)('../main').default
      ;(DealStats.getInstance() as any).removeStats = async () => undefined
    })

    it('§4.1 the exit had filled, its report was missed: closed with the real profit', async () => {
      const t = await makeBot(isLong, { executed: QTY })
      await t.cancel()
      expectClosed(t)
    })

    for (const ms of [0, 3, 40]) {
      it(`§4.1 the exit fills during the cancel, reported ${ms} ms later`, async () => {
        const t = await makeBot(isLong, { executed: 0, streamAfterMs: ms })
        await t.cancel()
        expectClosed(t)
      })
    }

    it('§4.3 the exit fills after the deal left memory: booked once on the stored deal', async () => {
      const t = await makeBot(isLong, { executed: 0, stillResting: true })
      t.bot.removeOrdersByDeal = () => undefined
      t.bot.cancelAllOrder = async () => undefined
      await t.cancel()
      expect(t.stored.status).to.equal('canceled')
      t.bot.reportFill()
      t.bot.reportFill(5)
      await Promise.all(t.bot.stream)
      await wait(30)
      expect(t.stored.status).to.equal('closed')
      expect(t.stored.profit.total).to.be.closeTo(t.net, 1e-6)
      expect(t.bot.data.profit.total).to.be.closeTo(t.net, 1e-6)
      expect(t.placed).to.deep.equal([])
      expect(t.events[t.events.length - 1]).not.to.contain('left open')
    })

    it('§4.2 a part-filled exit is a partial take profit: canceled, the part booked once', async () => {
      const t = await makeBot(isLong, { executed: QTY / 4 })
      await t.cancel()
      expect(t.stored.status).to.equal('canceled')
      expect(t.stored.profit.total).to.be.closeTo(t.net / 4, 1e-6)
      expect(t.bot.data.profit.total).to.be.closeTo(t.net / 4, 1e-6)
      expect(t.placed).to.deep.equal([])
      expect(t.events.join()).to.contain('left open')
      expect(t.events.join()).to.contain(`${QTY * 0.75}`)
    })

    it('§4.5 control: nothing filled, the position stays, no order is sent', async () => {
      const t = await makeBot(isLong, { executed: 0 })
      await t.cancel()
      expect(t.stored.status).to.equal('canceled')
      expect(t.stored.profit.total).to.equal(0)
      expect(t.bot.data.profit.total).to.equal(0)
      expect(t.placed).to.deep.equal([])
      expect(t.events).to.have.length(1)
      expect(t.events[0]).to.contain('left open')
      expect(t.events[0]).to.contain(`${QTY}`)
    })
  })
}
