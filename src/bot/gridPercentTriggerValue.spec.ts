process.env.NODE_ENV = 'testing'

/**
 * Spec 631 — a spot grid's percentage TP/SL acts on the dashboard's figure.
 *
 * Drives the real `tpSl`, `closeBotByTp`, `createTransaction`,
 * `priceUpdateCallback`, `updateLiveStats` and `GridMonitor`; the database is in
 * memory. Run: npx mocha -r ts-node/register src/bot/gridPercentTriggerValue.spec.ts
 */
import { describe, it, before, after, beforeEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import {
  BotMarginTypeEnum,
  BotType,
  ExchangeEnum,
  OrderSideEnum,
  PositionSide,
  StatusEnum,
  StrategyEnum,
  TypeOrderEnum,
} from '../../types'
import { MathHelper } from '../utils/math'
import { botDb } from '../db/dbInit'
import { botMonitor } from './botMonitor'
import { GridMonitor } from './gridMonitor'
import { DealStats } from './worker/statsService'

const BOT_ID = 'spec631'
const PAIR = 'AAAUSDT'
let Helper: any

const position = (index: string, updateTime: number, profitQuote: number) => ({
  index,
  botId: BOT_ID,
  updateTime,
  side: 'SELL',
  idBuy: '',
  idSell: index,
  priceBuy: 0,
  priceSell: 10,
  amountBaseSell: 1,
  amountQuoteSell: 10,
  amountFreeBaseBuy: 0,
  amountFreeQuoteBuy: 0,
  profitBase: 0,
  profitQuote,
  feeBase: 0,
  feeQuote: 0,
  profitCurrency: 'USDT',
  baseAsset: 'AAA',
})

/** Five starting coins bought at 10 and sold at 12: all 10 is position result. */
const startCoins = (index: string, updateTime: number) => ({
  ...position(index, updateTime, 10),
  idBuy: 'initial price',
  priceBuy: 10,
  priceSell: 12,
  amountBaseSell: 5,
  amountQuoteSell: 60,
  amountFreeBaseBuy: 5,
  amountFreeQuoteBuy: 60,
})

/** Ten coins and 100 at a price of 10: a start value of 200. */
const makeBot = (
  over: Record<string, any> = {},
  settings: Record<string, any> = {},
  rows: any[] = [],
) => {
  class TestBot extends Helper {
    public rows: any[] = [...rows]
    public reads = 0
    /** Reads that answer with an error, then the ones that never answer. */
    public failing = 0
    public hanging = 0
    public duringRead?: () => void
    public events: any[] = []
    public stops = 0
    public warned: string[] = []
    public botId = BOT_ID
    public userId = 'user'
    public botType = BotType.grid
    public math = new MathHelper()
    public exchange: any = {}
    public finishLoad = true
    public lastPriceCheck = new Map()
    public lastCheckPerSymbol = new Map()
    public lastStream: any
    public botEventDb: any = { createData: (d: any) => this.events.push(d) }
    public initialGrid: any[] = [9, 10, 11, 12].map((p) => ({
      price: { buy: p, sell: p },
    }))
    public data: any = {
      _id: BOT_ID,
      userId: 'user',
      status: 'open',
      exchange: ExchangeEnum.binance,
      paperContext: true,
      haveStarted: true,
      usdRate: 1,
      symbol: { symbol: PAIR, baseAsset: 'AAA', quoteAsset: 'USDT' },
      workingShift: [{ start: Date.now() - 86400000 }],
      baselineAt: 1000,
      initialPrice: 10,
      initialPriceStart: 10,
      initialBalances: { base: 10, quote: 100 },
      currentBalances: { base: 10, quote: 100 },
      realInitialBalances: { base: 10, quote: 100 },
      transactionsCount: { buy: 0, sell: 0 },
      position: { side: PositionSide.LONG, qty: 0, price: 0 },
      profit: { total: 0, totalUsd: 0, freeTotal: 0, freeTotalUsd: 0 },
      ...over,
      settings: {
        pair: PAIR,
        futures: false,
        coinm: false,
        strategy: StrategyEnum.long,
        marginType: BotMarginTypeEnum.inherit,
        leverage: 1,
        profitCurrency: 'quote',
        newProfit: true,
        topPrice: 1e9,
        lowPrice: 0,
        levels: 4,
        tpSl: false,
        sl: false,
        tpSlCondition: 'valueChanged',
        slCondition: 'valueChanged',
        tpSlAction: 'stop',
        slAction: 'stop',
        ...settings,
      },
    }
    public ordersDb: any = {
      readData: async () => ({ status: StatusEnum.ok, data: { result: [] } }),
    }
    public transactionDb: any = {
      countData: async () => ({ status: StatusEnum.ok, data: { result: 0 } }),
      createData: async (doc: any) => {
        this.rows.push(doc)
        return { status: StatusEnum.ok, data: { ...doc, _id: doc.index } }
      },
      readData: async () => {
        this.reads++
        if (this.failing > 0) {
          this.failing--
          return { status: StatusEnum.notok, reason: 'down' }
        }
        if (this.hanging > 0) {
          this.hanging--
          return new Promise(() => null)
        }
        const result = [...this.rows]
        this.duringRead?.()
        return { status: StatusEnum.ok, data: { result } }
      },
    }
    get futures() {
      return !!this.data?.settings.futures
    }
    get coinm() {
      return false
    }
    get currentLeverage() {
      return 1
    }
    get allOrders() {
      return []
    }
    tpSlEntryPrice(p: { price: number }) {
      return p.price
    }
    async getExchangeInfo() {
      return {
        pair: PAIR,
        priceAssetPrecision: 9,
        baseAsset: { minAmount: 0.1, step: 0.00001, name: 'AAA' },
        quoteAsset: { minAmount: 1, step: 0.000001, name: 'USDT' },
      }
    }
    async generateCurrentGrids() {
      return [{ price: 10, side: OrderSideEnum.buy, qty: 1 }]
    }
    async getLatestPrice() {
      return 11
    }
    async getUserFee() {
      return { maker: 0, taker: 0 }
    }
    async getUsdRate() {
      return 1
    }
    getOrdersByStatusAndDealId() {
      return []
    }
    shouldProceed() {
      return true
    }
    getLastStreamData() {
      return this.lastStream
    }
    setLastStreamData(_s: string, d: any) {
      this.lastStream = d
    }
    async gridTrailingTick() {}
    async stop() {
      this.stops++
    }
    startMethod() {
      return '1'
    }
    handleWarn(m: string) {
      this.warned.push(m)
    }
    handleErrors(m: string) {
      this.warned.push(m)
    }
    onTpSlTriggered() {}
    updateData() {}
    emit() {}
    updateUserProfitStep() {}
    saveProfitToDb() {}
    limitOrders() {}
    updateProgress() {}
    deleteOrder() {}
    async avgPrice() {}
    setStatsTimer() {}
    handleLog() {}
    handleDebug() {}
    endMethod() {}
    stopConsumerHeartbeat() {}
    stopQuantRulesRetries() {}
  }
  return new (TestBot as any)()
}

const tick = (price: number, time = 0) => ({
  symbol: PAIR,
  price,
  time,
  volume: 0,
})

/** The percentage `tpSl` measures, read from the text of a TP that always fires. */
const measured = (bot: any, price: number): number => {
  const s = bot.data.settings
  const kept = { ...s }
  Object.assign(s, { tpSl: true, tpPerc: -1000, tpSlCondition: 'valueChanged' })
  const { text } = bot.tpSl(price)
  bot.data.settings = kept
  const m = /current value: (\S+), diff/.exec(text)
  expect(m, `no percentage evaluated: "${text}"`).to.not.equal(null)
  const { initialBalances: i, initialPrice } = bot.data
  const start = i.base * initialPrice + i.quote
  return ((+(m as any)[1] - start) / start) * 100
}

const sell = (id: string, updateTime: number, price = '11') => ({
  clientOrderId: id,
  orderId: id,
  botId: BOT_ID,
  symbol: PAIR,
  baseAsset: 'AAA',
  quoteAsset: 'USDT',
  side: OrderSideEnum.sell,
  type: 'LIMIT',
  status: 'FILLED',
  typeOrder: TypeOrderEnum.regular,
  price,
  origPrice: price,
  origQty: '1',
  executedQty: '1',
  cummulativeQuoteQty: price,
  updateTime,
  transactTime: updateTime,
})

const profit = (total: number, freeTotal?: number) => ({
  total,
  totalUsd: total,
  ...(freeTotal === undefined ? {} : { freeTotal, freeTotalUsd: freeTotal }),
})

/** Closed an earlier run with 40, restarted at 10. The figure is not known yet. */
const restarted = (settings = {}, over = {}) =>
  makeBot({ profit: profit(45, 5), ...over }, settings, [
    position('GRID-TP-1', 500, 40),
  ])
const SL = { sl: true, slPerc: -0.1 }
const TP = { tpSl: true, tpPerc: 0.1 }

describe('a spot grid percentage trigger acts on the dashboard figure (spec 631)', () => {
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('./helper').default(
      class {
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  describe('§1.3 the value it measures', () => {
    for (const [name, price, start] of [
      ['gain', 12, 10],
      ['loss', 8, 10],
    ] as const) {
      it(`starting coins sold at a ${name} count once`, () => {
        // Two coins sold at the price; eight are left. Only the price moved.
        const booked = 2 * (price - start)
        const bot = makeBot({
          currentBalances: { base: 8, quote: 100 + 2 * price },
          profit: profit(booked + 3, 3),
        })
        bot.bookedSinceChecked = true
        const value = 10 * price + 100 + 3
        expect(measured(bot, price)).to.be.closeTo(
          (value / 200 - 1) * 100,
          1e-9,
        )
      })
    }

    it('the take profit is not early and the stop loss is not late', () => {
      const gain = makeBot(
        {
          currentBalances: { base: 5, quote: 155 },
          profit: profit(5.01, 0.01),
        },
        { tpSl: true, tpPerc: 0.07 },
      )
      gain.bookedSinceChecked = true
      // Up 5%, not 7.5%.
      expect(gain.tpSl(11).value).to.equal('none')
      const late = makeBot(
        {
          currentBalances: { base: 5, quote: 155 },
          profit: profit(5.01, 0.01),
        },
        SL,
      )
      late.bookedSinceChecked = true
      // 5 * 4.9 + 155 is 10.25% down.
      expect(late.tpSl(4.9).value).to.equal('sl')
    })

    it('carried inventory sold after an edit counts once', () => {
      // Baseline kept through the edit; three carried coins sold at a loss of 6.
      const bot = makeBot({
        currentBalances: { base: 7, quote: 124 },
        profit: profit(38, 4),
        bookedSinceBaseline: -6,
        carriedInventory: { qty: 7, price: 10 },
      })
      // 44 is not in the balances: 4 of grid profit, 40 of an earlier run.
      expect(measured(bot, 8)).to.be.closeTo(
        ((7 * 8 + 124 + 44) / 200 - 1) * 100,
        1e-9,
      )
    })

    it('§2.6 a restarted grid that sold nothing since does not move', () => {
      const bot = restarted({}, { bookedSinceBaseline: 0 })
      expect(measured(bot, 10)).to.be.closeTo(22.5, 1e-9)
    })

    it('a grid without a separate grid profit keeps its total', () => {
      const bot = makeBot({ profit: profit(10) })
      expect(measured(bot, 10)).to.be.closeTo(5, 1e-9)
    })

    it('profit in the base coin is priced', () => {
      const bot = makeBot(
        { profit: profit(4, 1), bookedSinceBaseline: 2 },
        { profitCurrency: 'base' },
      )
      expect(measured(bot, 12)).to.be.closeTo((244 / 200 - 1) * 100, 1e-9)
    })

    it('a short grid uses the same rule', () => {
      const bot = makeBot(
        {
          initialBalances: { base: 0, quote: 200 },
          currentBalances: { base: 2, quote: 184 },
          profit: profit(7, 3),
        },
        { strategy: StrategyEnum.short },
      )
      bot.bookedSinceChecked = true
      expect(measured(bot, 8)).to.be.closeTo((203 / 200 - 1) * 100, 1e-9)
    })

    it('§4.6 a futures grid still uses its total profit', () => {
      const bot = makeBot(
        {
          profit: profit(45, 5),
          position: { side: PositionSide.LONG, qty: 1, price: 10 },
        },
        { futures: true, tpSl: true, tpPerc: 0.225 },
      )
      expect(bot.tpSl(10).value).to.equal('tp')
      bot.data.settings.tpPerc = 0.2251
      expect(bot.tpSl(10).value).to.equal('none')
    })
  })

  describe('§2.2 grids measured in production', () => {
    const grids = [
      {
        name: 'KuCoin SKY-USDT',
        initialPrice: 0.0453,
        initialBalances: { base: 4326.9, quote: 153.990556 },
        currentBalances: { base: 4614.6, quote: 141.159136 },
        profit: profit(8.256563, 7.91252),
        fills: 7.91252,
        price: 0.0445,
      },
      {
        name: 'Kraken DAG-USD',
        initialPrice: 0.000626,
        initialBalances: { base: 52130.15128, quote: 217.3665253 },
        currentBalances: { base: 126791.86092, quote: 180.58142102 },
        profit: profit(12.14016, 11.744993),
        // Rebuilt from the fills; 0.007 USD of rounding.
        fills: 11.752089,
        price: 0.0004,
      },
      {
        name: 'paper QNT-USDC',
        initialPrice: 199.93,
        initialBalances: { base: 0.5, quote: 102.39598 },
        currentBalances: { base: 0.297, quote: 143.24974 },
        profit: profit(7.64361947, 7.37564947),
        fills: 7.37564947,
        price: 207.88,
        perc: 4.94,
      },
    ]
    for (const { name, fills, price, perc, ...doc } of grids) {
      it(`${name} matches its fills`, () => {
        const bot = makeBot(doc)
        bot.bookedSinceChecked = true
        const { initialBalances: i, currentBalances: c, initialPrice } = doc
        const start = i.base * initialPrice + i.quote
        const real = ((c.base * price + c.quote + fills) / start - 1) * 100
        expect(measured(bot, price)).to.be.closeTo(real, 0.005)
        if (perc) {
          expect(measured(bot, price)).to.be.closeTo(perc, 0.01)
          Object.assign(bot.data.settings, { tpSl: true, tpPerc: 0.05 })
          expect(bot.tpSl(price).value).to.equal('none')
        }
      })
    }

    it('§2.5 Coinbase BTC-USDC reads a gain, not a loss', () => {
      const bot = makeBot({
        initialPrice: 50603.19,
        initialBalances: { base: 0.00022637512683, quote: 11.77155435 },
        currentBalances: { base: 0.00021962, quote: 11.42028633 },
        profit: profit(0.14691948, 2.68167987),
        bookedSinceBaseline: -2.63962954,
      })
      // Start value 23.2269, coins and quote now 21.1722: with 2.7865 outside
      // the balances up 3.15%, with the total of 0.1469 down 8.21%.
      expect(measured(bot, 44403.41)).to.be.closeTo(3.15, 0.01)
    })
  })

  it('§1.1 it is the percentage the dashboard stores', async () => {
    const monitor = botMonitor as any
    const prices = monitor.getLatestPrices
    const update = botDb.updateData
    let stored: any
    monitor.getLatestPrices = async () => [
      { pair: PAIR, price: 12, exchange: ExchangeEnum.binance },
    ]
    ;(botDb as any).updateData = async (_f: any, d: any) => {
      stored = d.liveStats
      return { status: 'OK' }
    }
    try {
      const bot = makeBot({
        currentBalances: { base: 8, quote: 124 },
        profit: profit(47, 5),
        bookedSinceBaseline: 4,
      })
      await bot.updateLiveStats(BOT_ID, 1)
      expect(measured(bot, 12)).to.be.closeTo(stored.valueChangePerc, 1e-6)
    } finally {
      monitor.getLatestPrices = prices
      ;(botDb as any).updateData = update
    }
  })

  describe('§4.2 the first check after a restart', () => {
    it('nothing is measured before the figure is known', () => {
      expect(restarted({ ...SL, slPerc: 10 }).tpSl(10).value).to.equal('none')
      expect(restarted({ ...TP, tpPerc: -10 }).tpSl(10).value).to.equal('none')
    })

    it('the first tick loads it and is then checked', async () => {
      // Sold five coins at 12 since the restart: 10 booked, on top of 45.
      const bot = makeBot(
        {
          currentBalances: { base: 5, quote: 160 },
          profit: profit(55, 5),
        },
        { tpSl: true, tpPerc: 0.34 },
        [position('GRID-TP-1', 500, 40), startCoins('GRID-RO-1', 2000)],
      )
      // 5 * 12 + 160 + 45 is up 32.5%; with the total it reads 37.5%.
      await bot.closeBotByTp(BOT_ID, tick(12))
      expect(bot.reads).to.equal(1)
      expect(bot.data.bookedSinceBaseline).to.equal(10)
      expect(bot.stops).to.equal(0)
      bot.data.settings.tpPerc = 0.32
      await bot.closeBotByTp(BOT_ID, tick(12))
      expect(bot.stops).to.equal(1)
      expect(bot.reads).to.equal(1)
    })

    it('a stop loss due on that tick closes on that tick', async () => {
      const bot = restarted({ sl: true, slPerc: -0.1 })
      // 10 * 3 + 100 + 45: 12.5% down.
      await bot.closeBotByTp(BOT_ID, tick(3))
      expect(bot.stops).to.equal(1)
      expect(bot.events).to.have.length(1)
    })

    it('a coin sold on a grid without the figure is read before the check', async () => {
      const bot = makeBot(
        { initialPrice: 8, initialPriceStart: 8 },
        { tpSl: true, tpPerc: 10 },
      )
      await bot.createTransaction(sell('GRID-RO-1', 2000))
      bot.data.currentBalances = { base: 9, quote: 111 }
      await bot.closeBotByTp(BOT_ID, tick(12))
      expect(bot.reads).to.equal(1)
      const { freeTotal } = bot.data.profit
      // Bought at 8, sold at 11, one grid step of 1 in it.
      expect(bot.data.profit.total).to.equal(3)
      expect(freeTotal).to.be.closeTo(1, 0.2)
      expect(measured(bot, 12)).to.be.closeTo(
        ((9 * 12 + 111 + freeTotal) / 180 - 1) * 100,
        1e-9,
      )
    })

    it('a close that ended the bot during the load is not repeated', async () => {
      const bot = restarted({ sl: true, slPerc: -0.1 })
      bot.duringRead = () => {
        bot.stopFilled = true
      }
      await bot.closeBotByTp(BOT_ID, tick(3))
      expect(bot.stops).to.equal(0)
    })

    it('a grid without a percentage trigger reads nothing', async () => {
      const bot = restarted({
        sl: true,
        slCondition: 'priceReached',
        slLowPrice: 1,
        slPerc: -0.1,
      })
      await bot.closeBotByTp(BOT_ID, tick(10))
      expect(bot.reads).to.equal(0)
    })
  })

  describe('§4.3 the load fails', () => {
    it('a single failure is tried again on the same tick', async () => {
      const bot = restarted(SL)
      bot.failing = 1
      await bot.closeBotByTp(BOT_ID, tick(3))
      expect(bot.reads).to.equal(2)
      expect(bot.data.bookedSinceBaseline).to.equal(0)
      expect(bot.stops).to.equal(1)
    })

    it('the stop loss still works, the take profit waits', async () => {
      const bot = restarted({ ...SL, ...TP })
      bot.failing = 1e9
      await bot.closeBotByTp(BOT_ID, tick(20))
      expect(bot.stops, 'take profit').to.equal(0)
      await bot.closeBotByTp(BOT_ID, tick(3))
      expect(bot.stops, 'stop loss').to.equal(1)
      // Three tries on the first tick, none on the next one.
      expect(bot.reads).to.equal(3)
      expect(
        bot.warned.filter((w: string) => w.includes('take profit waits')),
      ).to.have.length(1)
    })

    it('it is read again later, and the take profit is back', async () => {
      const bot = restarted(TP)
      bot.failing = 3
      await bot.closeBotByTp(BOT_ID, tick(20))
      expect(bot.stops).to.equal(0)
      const now = Date.now
      Date.now = () => now() + 11000
      try {
        await bot.closeBotByTp(BOT_ID, tick(20))
      } finally {
        Date.now = now
      }
      expect(bot.reads).to.equal(4)
      expect(bot.stops).to.equal(1)
    })

    it('a database that never answers does not hold the stop loss', async function () {
      this.timeout(20000)
      const bot = restarted(SL)
      bot.hanging = 1e9
      const from = Date.now()
      await bot.closeBotByTp(BOT_ID, tick(3))
      expect(Date.now() - from).to.be.lessThan(12000)
      expect(bot.stops).to.equal(1)
    })
  })

  it('§4.4 a target price does not wait for the load', async () => {
    const bot = restarted({
      ...TP,
      sl: true,
      slCondition: 'priceReached',
      slLowPrice: 5,
    })
    bot.hanging = 1e9
    await bot.closeBotByTp(BOT_ID, tick(4))
    expect(bot.stops).to.equal(1)
    expect(bot.reads).to.equal(0)
  })

  describe('§4.1, §4.5 drawdown and run-up', () => {
    const monitor = GridMonitor.getInstance() as any
    const service = DealStats.getInstance() as any
    const update = botDb.updateData
    const { updateStats, removeStats } = service
    let writes: any[] = []
    let samples: any[] = []
    before(() => {
      ;(botDb as any).updateData = async (_f: any, d: any) => {
        writes.push(d)
        return { status: 'OK' }
      }
      service.updateStats = (d: any) => samples.push(d.payload.bot)
      service.removeStats = async (d: any) => samples.push(d.payload.bot)
    })
    after(() => {
      ;(botDb as any).updateData = update
      delete service.updateStats
      delete service.removeStats
      expect(service.updateStats).to.equal(updateStats)
      expect(service.removeStats).to.equal(removeStats)
    })
    beforeEach(() => {
      writes = []
      samples = []
    })

    it('are measured on the same value', async () => {
      const bot = makeBot({
        _id: 'spec631-dd',
        currentBalances: { base: 5, quote: 150 },
        profit: profit(48, 3),
        bookedSinceBaseline: 5,
      })
      const snapshot = {
        ...bot.gridStatsSnapshot(),
        _id: 'spec631-dd',
        stats: { drawdownPercent: 0, runUpPercent: 0, currentCount: null },
      }
      await monitor.addBotStats(tick(10, 1000), snapshot)
      // First sample: 5 * 10 + 150 + 43 is a profit.
      expect(monitor.stats.get('spec631-dd').currentCount).to.equal('profit')
      // 5 * 0.5 + 150 + 43 is 2.25% down; with the total it is a gain.
      await monitor.removeBotStats(tick(0.5, 2000), snapshot)
      expect(writes[0].$max['stats.drawdownPercent']).to.be.closeTo(
        0.0225,
        1e-9,
      )
      const loss = { ...snapshot, _id: 'spec631-new' }
      await monitor.addBotStats(tick(0.5, 1000), loss)
      expect(monitor.stats.get('spec631-new').currentCount).to.equal('loss')
      monitor.stats.delete('spec631-new')
    })

    it('no sample is taken while the figure is unknown', async () => {
      const bot = restarted(SL)
      await bot.priceUpdateCallback(BOT_ID, tick(10, 1))
      expect(samples).to.have.length(0)
      await bot.priceUpdateCallback(BOT_ID, tick(10.1, 2))
      expect(samples).to.have.length(1)
      expect(samples[0].bookedSinceBaseline).to.equal(0)
      expect(samples[0].profit).to.deep.equal({ total: 45, freeTotal: 5 })
    })

    it('a stop reads the figure before its last sample', async () => {
      const bot = restarted()
      bot.lastStream = { price: 10, time: 1 }
      await bot.afterBotStop()
      expect(samples).to.have.length(1)
      expect(samples[0].bookedSinceBaseline).to.equal(0)
      const failed = restarted()
      failed.lastStream = { price: 10, time: 1 }
      failed.failing = 1e9
      await failed.afterBotStop()
      expect(samples).to.have.length(1)
    })
  })
})
