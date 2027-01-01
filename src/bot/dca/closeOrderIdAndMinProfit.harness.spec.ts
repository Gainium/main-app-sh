process.env.NODE_ENV = 'testing'

/**
 * Spec `542.limit-close-changed-id-and-minimum-profit` — a limit or chasing
 * close whose order id was changed just before sending is re-priced and goes to
 * market at its timeout like any other, and a close that requires a minimum
 * profit is never sent below it, by its timer or by the resume after a restart.
 *
 * Drives the REAL `dcaHelper` from `closeAllDeals` down — `closeDealById`,
 * `runFeeSizingFallback`, the adaptive close, the armed timer's own callback,
 * `checkTPOrder`, `persistExecutionState`, `resumeExecutionState` — over a fake
 * book and a clock the test moves. No stack, DB, Redis or exchange is touched.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import { MathHelper } from '../../utils/math'
import {
  CloseDCATypeEnum,
  DCACloseTriggerEnum,
  ExchangeEnum,
} from '../../../types'
import { createRequire } from 'module'

const DEAL_ID = 'deal-min'
const QTY = 17903
const ENTRY = 0.00124
/** +1.6% gross: above the entry, below 1.5% once two taker fees are paid. */
const TRIGGER = 0.00126
/** +4.8%: clears a 1.5% minimum net of fees. */
const ABOVE = 0.0013
const BELOW = 0.00124
const LOSS = 0.0012
const TIMEOUT = 35
const REPRICE = 10

const baseSettings: any = {
  useTp: true,
  useSl: false,
  useMultiTp: false,
  useMultiSl: false,
  trailingTp: false,
  dealCloseCondition: 'techInd',
  dealCloseConditionSL: 'tp',
  useMinTP: false,
  minTp: '1.5',
  multiTp: [],
  multiSl: [],
  tpPerc: '1',
  slPerc: '3',
  baseOrderSize: '22',
  orderSizeType: 'quote',
  pair: ['AAAUSDT'],
  indicators: [],
  adaptiveClose: false,
}
const MIN = { useMinTP: true }

const EXCHANGE_INFO: any = {
  pair: 'AAAUSDT',
  baseAsset: { minAmount: 1, step: 1, name: 'AAA', asset: 'AAA' },
  quoteAsset: { minAmount: 5, step: 0.00001, name: 'USDT', asset: 'USDT' },
  priceAssetPrecision: 5,
}

class FakeBase {
  math = new MathHelper()
  botId = 'bot'
  userId = 'user'
  isLong = true
  futures = false
  coinm = false
  combo = false
  kucoinSpot = false
  zeroFee = false
  isBitget = false
  tpAr = false
  slAr = false
  scaleAr = false
  hedge = false
  botType = 'dca'
  loadingComplete = true
  orders = new Map()
  exchange: any = {}
  orderStatuses = ['NEW', 'PARTIALLY_FILLED']
  data: any
  constructor(..._a: any[]) {}
}

const loadModule = createRequire(__filename)
let Helper: any
let live: any[] = []
const realNow = Date.now
let offset = 0

const row = (o: any) => ({
  dealId: DEAL_ID,
  symbol: 'AAAUSDT',
  typeOrder: 'dealTP',
  type: 'LIMIT',
  side: 'SELL',
  status: 'NEW',
  executedQty: '0',
  updateTime: Date.now(),
  transactTime: Date.now(),
  ...o,
})

/** What the venue answers to the close: accepted as sent, or after a resend. */
type Marker = 'plain' | 'fe' | 'ef' | 'ac'
const REFUSED = 'Account has insufficient balance for requested action.'

const make = (
  o: {
    marker?: Marker
    settings?: any
    bot?: any
    deal?: any
    orders?: any[]
  } = {},
) => {
  const marker = o.marker ?? 'plain'
  const settings = {
    ...baseSettings,
    ...o.settings,
    ...(marker === 'ac' ? { adaptiveClose: true } : {}),
  }
  const orders: any[] = [
    row({
      clientOrderId: 'BO',
      typeOrder: 'dealStart',
      side: 'BUY',
      status: 'FILLED',
      price: `${ENTRY}`,
      origQty: `${QTY}`,
      executedQty: `${QTY}`,
    }),
    ...(o.orders ?? []),
  ]
  const deal: any = {
    _id: DEAL_ID,
    botId: 'bot',
    symbol: { symbol: 'AAAUSDT', baseAsset: 'AAA', quoteAsset: 'USDT' },
    status: 'open',
    strategy: 'LONG',
    size: QTY,
    tpHistory: [],
    reduceFunds: [],
    pendingReduceFunds: [],
    pendingAddFunds: [],
    funds: [],
    flags: [],
    tpSlTargetFilled: [],
    levels: { all: 1, complete: 1 },
    profit: { total: 0, totalUsd: 0 },
    commission: 0,
    lastPrice: ENTRY,
    avgPrice: ENTRY,
    initialPrice: ENTRY,
    settings: { avgPrice: ENTRY },
    currentBalances: { base: QTY, quote: 0 },
    initialBalances: { base: 0, quote: QTY * ENTRY },
    ...o.deal,
  }
  let n = 0
  const pending: Promise<any>[] = []
  class TestBot extends Helper {
    market = ABOVE
    /** What the venue refuses next, once. */
    refuse = marker === 'ef' || marker === 'ac' ? 1 : 0
    sent: any[] = []
    logs: string[] = []
    errors: any[] = []
    booked: any[] = []
    notices: string[] = []
    events: any[] = []
    rebuilt = 0
    full = { deal, initialOrders: [], currentOrders: [], previousOrders: [] }

    closeDealById(...a: any[]) {
      const p = super.closeDealById(...a)
      pending.push(p)
      return p
    }
    getDeal(id: string) {
      return id === DEAL_ID ? this.full : undefined
    }
    getOpenDeals() {
      return [this.full]
    }
    getOrdersByStatusAndDealId({ status, dealId }: any) {
      const wanted = status ? [status].flat() : undefined
      return orders.filter(
        (x) =>
          (!dealId || x.dealId === dealId) &&
          (!wanted || wanted.includes(x.status)),
      )
    }
    getOrderFromMap(id: string) {
      return orders.find(
        (x) => x.clientOrderId === id && x.status !== 'CANCELED',
      )
    }
    async findOwnOrder(id: string) {
      return orders.find((x) => x.clientOrderId === id)
    }
    async getOrderForReconcile() {
      return {
        status: 'NOTOK',
        data: null,
        reason: 'Order does not exist.',
      }
    }
    async cancelOrderOnExchange(x: any) {
      x.status = 'CANCELED'
      return x
    }
    async sendGridToExchange(g: any, options: any) {
      if (this.refuse > 0) {
        this.refuse--
        return REFUSED
      }
      const market = options.type === 'MARKET'
      const sent = row({
        clientOrderId: g.newClientOrderId,
        origQty: `${g.qty}`,
        price: `${g.price}`,
        type: options.type,
        side: g.side,
        ...(market ? { status: 'FILLED', executedQty: `${g.qty}` } : {}),
      })
      this.sent.push(sent)
      orders.push(sent)
      return sent
    }
    currentDealFeeIsThirdAssetOnly() {
      return marker === 'fe' || marker === 'ef'
    }
    async checkAssets() {
      return new Map([
        ['AAA', { free: QTY - 3, locked: 0 }],
        ['USDT', { free: 0, locked: 0 }],
      ])
    }
    async primeCancelBatch() {}
    clearCancelBatch() {}
    processFilledOrder(x: any) {
      this.booked.push(x)
    }
    async handleUnknownOrder(x: any) {
      this.booked.push(x)
    }
    async updatePartiallyFilledTP() {}
    async maybeStartSplitClose() {
      return false
    }
    async holdForTokenRatioChange() {
      return false
    }
    async skipCloseForSpotShortfall() {
      return false
    }
    async getAggregatedSettings() {
      return settings
    }
    async getExchangeInfo() {
      return EXCHANGE_INFO
    }
    async getUserFee() {
      return { maker: 0.001, taker: 0.001 }
    }
    async baseAssetPrecision() {
      return 0
    }
    async getUsdRate() {
      return 1
    }
    async getLatestPrice() {
      return this.market
    }
    async getFreshPrice() {
      return this.market
    }
    getLastStreamData() {
      return this.market ? { price: this.market } : undefined
    }
    async chasePrice() {
      return this.market
    }
    async profitBase() {
      return false
    }
    async getCommDeal() {
      return 0
    }
    async computeObservedFeeLedger() {
      return undefined
    }
    saveDeal() {
      return Promise.resolve()
    }
    isWrittenOffClientOrderId() {
      return false
    }
    shouldProceed() {
      return true
    }
    async setDealForStopLoss() {}
    isErrorNotEnoughBalance(reason: string) {
      return /insufficient balance/i.test(reason)
    }
    async clearNotEnoughBalanceForClose() {}
    /** Stands in for the real rebuild, which cancels the deal's orders first. */
    async rebuildDealOrders() {
      for (const x of orders) {
        if (x.status === 'NEW') {
          x.status = 'CANCELED'
        }
      }
      this.rebuilt++
    }
    async postUserNotice(m: string) {
      this.notices.push(m)
    }
    getOrderId(prefix: string) {
      return `${prefix}-${String(++n).padStart(6, '0')}`
    }
    handleLog(m: string) {
      this.logs.push(m)
    }
    handleDebug() {}
    handleWarn(m: string) {
      this.logs.push(m)
    }
    handleErrors(...a: any[]) {
      this.errors.push(a)
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  const bot: any = new TestBot()
  bot.data = {
    settings,
    status: 'open',
    exchange: ExchangeEnum.binance,
    flags: [],
    paperContext: false,
    dealsReduceForBot: [],
  }
  Object.assign(bot, o.bot)
  bot.allowToPlaceOrders ??= new Map()
  bot.dealTimersMap ??= new Map()
  bot.dealsForStopLoss ??= new Map()
  bot.pendingClose ??= new Set()
  bot.allowedMethods = new Set(['checkMinTp'])
  bot.botEventDb = { createData: (e: any) => bot.events.push(e) }
  live.push(bot)

  const settle = async () => {
    for (let i = 0; i < 20; i++) {
      await Promise.all(pending.splice(0))
      await new Promise((r) => setImmediate(r))
    }
  }
  const timer = () => bot.dealTimersMap.get(DEAL_ID)?.limitTimer
  /** Let the clock reach the armed timer, and run its own callback. */
  const fire = async () => {
    const t = timer()
    expect(t, 'a timer is armed').to.be.an('object')
    const fn = t._onTimeout
    offset += t._idleTimeout
    clearTimeout(t)
    bot.dealTimersMap.get(DEAL_ID).limitTimer = null
    await fn()
    await settle()
  }
  const signal = async (
    trigger = DCACloseTriggerEnum.tp,
    checkProfit = true,
    slSource = false,
  ) => {
    await bot.closeAllDeals(
      CloseDCATypeEnum.closeByLimit,
      undefined,
      checkProfit,
      undefined,
      undefined,
      slSource,
      undefined,
      trigger,
    )
    await settle()
  }
  const restart = async () => {
    await bot.resumeExecutionState()
    await settle()
  }
  const markets = () => bot.sent.filter((x: any) => x.type === 'MARKET')
  const resting = () =>
    orders.filter((x) => x.typeOrder === 'dealTP' && x.status === 'NEW')
  return {
    bot,
    deal,
    orders,
    fire,
    signal,
    restart,
    timer,
    markets,
    resting,
    settle,
  }
}

/** A limit close saved on the deal, as a restarting bot finds it. */
const saved = (
  over: {
    close?: any
    deal?: any
    order?: any
    settings?: any
    bot?: any
    ageSec?: number
  } = {},
) => {
  const startedAt = Date.now() - (over.ageSec ?? 55 * 60) * 1000
  return make({
    settings: { ...MIN, ...over.settings },
    bot: over.bot,
    orders: [
      row({
        clientOrderId: 'D-TP-0000fe',
        origQty: `${QTY}`,
        price: `${TRIGGER}`,
        transactTime: startedAt + 20,
        updateTime: startedAt + 20,
        ...over.order,
      }),
    ],
    deal: {
      closeTrigger: 'tp',
      closeExecution: {
        mode: 'chase',
        triggerPrice: TRIGGER,
        startedAt,
        timeoutSec: TIMEOUT,
        repriceSec: REPRICE,
        maxChasePerc: 0,
        book: false,
        orderId: 'D-TP-0000fe',
        ...over.close,
      },
      ...over.deal,
    },
  })
}

describe('limit close with a changed order id, and its minimum profit (spec 542)', () => {
  before(function () {
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })
  beforeEach(() => {
    offset = 0
    Date.now = () => realNow() + offset
  })
  afterEach(() => {
    Date.now = realNow
    for (const bot of live) {
      for (const t of bot.dealTimersMap.values()) {
        clearTimeout(t.limitTimer)
        clearTimeout(t.enterMarketTimer)
      }
    }
    live = []
  })

  describe('§2.1 the timer follows the order the venue accepted', () => {
    for (const marker of ['plain', 'fe', 'ef', 'ac'] as Marker[]) {
      it(`${marker}: re-priced, then sold at market at the timeout`, async () => {
        const h = make({ marker })
        await h.signal()
        expect(h.bot.sent).to.have.length(1)
        const first = h.bot.sent[0]
        if (marker !== 'plain') {
          expect(first.clientOrderId.endsWith(marker)).to.equal(true)
        }
        expect(h.deal.closeExecution.orderId).to.equal(first.clientOrderId)
        expect(h.timer()._idleTimeout).to.equal(REPRICE * 1000)

        h.bot.market = LOSS
        await h.fire()
        expect(first.status, 'first order cancelled').to.equal('CANCELED')
        expect(h.bot.sent).to.have.length(2)
        expect(h.bot.sent[1].type).to.equal('LIMIT')
        expect(+h.bot.sent[1].price).to.equal(LOSS)

        for (let i = 0; i < 6 && !h.markets().length; i++) {
          await h.fire()
        }
        expect(h.markets()).to.have.length(1)
        expect(offset).to.be.within(34_000, 36_000)
        expect(h.resting()).to.deep.equal([])
        expect(h.bot.booked).to.deep.equal(h.markets())
      })

      it(`${marker}: a limit close rests until its timeout, then market`, async () => {
        const h = make({
          marker,
          settings: {
            tpExecution: { mode: 'limit', timeoutSec: TIMEOUT },
          },
        })
        await h.signal()
        h.bot.market = LOSS
        await h.fire()
        expect(offset).to.be.within(34_000, 36_000)
        expect(h.markets()).to.have.length(1)
      })
    }
  })
  describe('§2.2 a minimum profit holds until the close is filled', () => {
    /** Nothing sold, nothing resting, and the deal is running again. */
    const expectGivenUp = (h: ReturnType<typeof make>, rebuilt = 1) => {
      expect(h.markets(), 'market orders').to.deep.equal([])
      expect(h.resting(), 'resting closes').to.deep.equal([])
      expect(h.deal.closeExecution).to.equal(null)
      expect(h.bot.closeExecutionContext.has(DEAL_ID)).to.equal(false)
      expect(!!h.timer(), 'timer').to.equal(false)
      expect(h.bot.rebuilt, 'orders restored').to.equal(rebuilt)
      expect(h.bot.events).to.have.length(rebuilt)
      expect(h.deal.status).to.equal('open')
    }

    for (const marker of ['plain', 'fe', 'ef', 'ac'] as Marker[]) {
      it(`${marker}: not re-priced below it`, async () => {
        const h = make({ marker, settings: MIN })
        await h.signal()
        expect(h.bot.sent).to.have.length(1)
        h.bot.market = TRIGGER
        await h.fire()
        expect(h.bot.sent).to.have.length(1)
        expectGivenUp(h)
      })

      it(`${marker}: not sold at market below it at the timeout`, async () => {
        const h = make({
          marker,
          settings: {
            ...MIN,
            tpExecution: { mode: 'limit', timeoutSec: TIMEOUT },
          },
        })
        await h.signal()
        h.bot.market = TRIGGER
        await h.fire()
        expect(offset).to.be.within(34_000, 36_000)
        expectGivenUp(h)
      })
    }

    it('above it, the close is re-priced and ends at market', async () => {
      const h = make({ marker: 'fe', settings: MIN })
      await h.signal()
      for (let i = 0; i < 6 && !h.markets().length; i++) {
        await h.fire()
      }
      expect(h.markets()).to.have.length(1)
      expect(h.bot.rebuilt).to.equal(0)
    })

    it('a webhook take profit keeps it too', async () => {
      const h = make({
        settings: { ...MIN, dealCloseCondition: 'webhook' },
      })
      await h.signal(DCACloseTriggerEnum.webhook)
      h.bot.market = BELOW
      await h.fire()
      expectGivenUp(h)
    })

    it('the price falls below it while the old order is cancelled', async () => {
      const h = make({ settings: MIN })
      await h.signal()
      const cancel = h.bot.cancelOrderOnExchange
      h.bot.cancelOrderOnExchange = (x: any) => {
        h.bot.market = BELOW
        return cancel.call(h.bot, x)
      }
      await h.fire()
      expect(h.bot.sent).to.have.length(1)
      expectGivenUp(h)
    })

    it('the best bid is below it: no market order on the last trade alone', async () => {
      const h = make({
        settings: {
          ...MIN,
          tpExecution: { mode: 'limit', timeoutSec: TIMEOUT },
        },
      })
      await h.signal()
      h.bot.chasePrice = async (_s: string, side: string) =>
        side === 'BUY' ? BELOW : ABOVE
      await h.fire()
      expectGivenUp(h)
    })

    it('no price: neither sold nor given up, and asked again', async () => {
      const h = make({ settings: MIN })
      await h.signal()
      h.bot.market = 0
      for (let i = 0; i < 6; i++) {
        await h.fire()
      }
      expect(h.bot.sent).to.have.length(1)
      expect(h.resting()).to.have.length(1)
      expect(h.bot.rebuilt).to.equal(0)
      expect(h.deal.closeExecution.orderId).to.equal(
        h.bot.sent[0].clientOrderId,
      )
      h.bot.market = ABOVE
      await h.fire()
      expect(h.markets()).to.have.length(1)
    })

    it('a part-filled combo close rests on, as its fill books the deal', async () => {
      const h = make({
        bot: { combo: true },
        settings: {
          ...MIN,
          tpExecution: { mode: 'limit', timeoutSec: TIMEOUT },
        },
      })
      await h.signal()
      h.bot.sent[0].status = 'PARTIALLY_FILLED'
      h.bot.sent[0].executedQty = '5'
      h.bot.market = BELOW
      await h.fire()
      expect(h.bot.sent).to.have.length(1)
      expect(h.bot.sent[0].status).to.equal('PARTIALLY_FILLED')
      expect(h.bot.rebuilt).to.equal(0)
      h.bot.market = ABOVE
      await h.fire()
      expect(h.markets()).to.have.length(1)
    })

    it('a stop loss by limit is not held by it', async () => {
      for (const checkProfit of [false, true]) {
        const h = make({
          marker: 'fe',
          settings: {
            ...MIN,
            useSl: true,
            dealCloseConditionSL: 'techInd',
            slExecution: { mode: 'chase', timeoutSec: 35, repriceSec: 10 },
          },
        })
        h.bot.market = BELOW
        await h.signal(
          checkProfit ? DCACloseTriggerEnum.webhook : DCACloseTriggerEnum.sl,
          checkProfit,
          true,
        )
        h.bot.market = LOSS
        await h.fire()
        expect(h.bot.sent).to.have.length(2)
        for (let i = 0; i < 6 && !h.markets().length; i++) {
          await h.fire()
        }
        expect(h.markets()).to.have.length(1)
        offset = 0
      }
    })

    it('a close the user asked for is not held by it', async () => {
      const h = make({ settings: MIN })
      h.bot.market = BELOW
      await h.bot.closeDealById(
        'bot',
        DEAL_ID,
        CloseDCATypeEnum.closeByLimit,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        DCACloseTriggerEnum.manual,
      )
      for (let i = 0; i < 6 && !h.markets().length; i++) {
        await h.fire()
      }
      expect(h.markets()).to.have.length(1)
    })

    it('a new close that took over is left alone by the give-up', async () => {
      const h = make({ settings: MIN })
      await h.signal()
      h.bot.full.closeBySl = true
      h.bot.market = BELOW
      await h.fire()
      expect(h.bot.rebuilt).to.equal(0)
      expect(h.markets()).to.deep.equal([])
    })

    describe('§2.3 after a restart', () => {
      it('overdue, saved before the flag, below it: kept and restored', async () => {
        for (const market of [BELOW, LOSS, TRIGGER]) {
          const h = saved()
          h.bot.market = market
          await h.restart()
          expect(h.bot.sent).to.deep.equal([])
          expectGivenUp(h)
        }
      })

      it('overdue, saved before the flag, above it: sold at market', async () => {
        const h = saved()
        await h.restart()
        expect(h.markets()).to.have.length(1)
        expect(h.bot.rebuilt).to.equal(0)
      })

      it('overdue with no minimum profit: sold at market', async () => {
        const h = saved({ settings: { useMinTP: false } })
        h.bot.market = LOSS
        await h.restart()
        expect(h.markets()).to.have.length(1)
      })

      it('the saved flag decides over the settings', async () => {
        const held = saved({
          close: { minProfit: true },
          deal: { closeTrigger: undefined },
        })
        held.bot.market = LOSS
        await held.restart()
        expectGivenUp(held)
        const sold = saved({ close: { minProfit: false } })
        sold.bot.market = LOSS
        await sold.restart()
        expect(sold.markets()).to.have.length(1)
      })

      it('the flag is saved with the close', async () => {
        const h = make({ settings: MIN })
        await h.signal()
        expect(h.deal.closeExecution.minProfit).to.equal(true)
        const none = make()
        await none.signal()
        expect(none.deal.closeExecution.minProfit).to.equal(false)
      })

      it('a stop loss, manual or trailing close saved before the flag is sold', async () => {
        for (const over of [
          { deal: { closeTrigger: 'sl' } },
          { deal: { closeTrigger: 'manual' } },
          { deal: { closeTrigger: 'api' } },
          { deal: { closeTrigger: undefined } },
          { deal: { closeTrigger: 'webhook' }, order: { sl: true } },
        ]) {
          const h = saved(over)
          h.bot.market = LOSS
          await h.restart()
          expect(h.markets(), JSON.stringify(over)).to.have.length(1)
        }
      })

      it('in time and still resting: its timer keeps the minimum', async () => {
        const h = saved({ ageSec: 2 })
        h.bot.market = BELOW
        await h.restart()
        expect(h.resting()).to.have.length(1)
        await h.fire()
        expect(h.bot.sent).to.deep.equal([])
        expectGivenUp(h)
      })

      it('in time, its order gone: a chase below it is not placed again', async () => {
        const h = saved({ ageSec: 2, order: { status: 'CANCELED' } })
        h.bot.market = BELOW
        await h.restart()
        expect(h.bot.sent).to.deep.equal([])
        expectGivenUp(h)
      })

      it('in time, its order gone: a limit goes back at its own price', async () => {
        const h = saved({
          ageSec: 2,
          order: { status: 'CANCELED' },
          close: { mode: 'limit', triggerPrice: ABOVE },
        })
        h.bot.market = BELOW
        await h.restart()
        expect(h.bot.sent).to.have.length(1)
        expect(h.bot.sent[0].type).to.equal('LIMIT')
        expect(+h.bot.sent[0].price).to.equal(ABOVE)
        await h.fire()
        expectGivenUp(h)
      })

      it('overdue with no price: waits for one, then decides', async () => {
        const h = saved()
        h.bot.market = 0
        await h.restart()
        expect(h.bot.sent).to.deep.equal([])
        expect(h.resting()).to.have.length(1)
        h.bot.market = BELOW
        await h.fire()
        expectGivenUp(h)
      })
    })
  })

  it('§2.4 a close whose order cannot be found says so', async () => {
    const h = make()
    await h.signal()
    h.bot.sent[0].clientOrderId = 'gone'
    await h.fire()
    expect(
      h.bot.logs.some((l: string) => l.includes('D-TP') && /not found/.test(l)),
    ).to.equal(true)
  })
})

describe('the last slice of a split close through the real close (spec 543)', () => {
  const last = (execution: any = {}) => {
    const h = make({ settings: MIN })
    h.bot.market = ABOVE
    h.bot.splitCloses = new Map([
      [
        DEAL_ID,
        {
          stage: 'tp',
          side: 'SELL',
          execution: {
            mode: 'split',
            slices: 2,
            sliceIntervalSec: 5,
            sliceMode: 'market',
            ...execution,
          },
          triggerPrice: TRIGGER,
          sizes: [QTY / 2, QTY / 2],
          index: 1,
          remaining: QTY / 2,
          sliceStartedAt: Date.now(),
          closeTrigger: DCACloseTriggerEnum.tp,
          minProfit: true,
        },
      ],
    ])
    const marks = () => [
      h.bot.splitCloses.size,
      h.bot.splitFinalizing?.size ?? 0,
      h.bot.closeReplacements?.size ?? 0,
    ]
    const send = async () => {
      await h.bot.placeSplitSlice(DEAL_ID)
      await h.settle()
    }
    return { ...h, marks, send }
  }

  it('§2.1 above the minimum it closes the deal once', async () => {
    const h = last()
    await h.send()
    expect(h.markets()).to.have.length(1)
    expect(h.bot.rebuilt).to.equal(0)
    expect(h.marks()).to.deep.equal([0, 0, 0])
  })

  it('§2.1 below the minimum it waits, and the close does not give up', async () => {
    const h = last()
    h.bot.market = BELOW
    await h.send()
    expect(h.bot.sent).to.have.length(0)
    expect(h.bot.rebuilt).to.equal(0)
    expect(h.marks()).to.deep.equal([1, 0, 0])
    clearTimeout(h.bot.splitCloses.get(DEAL_ID).timer)
  })

  for (const sliceMode of ['market', 'chase']) {
    it(`§2.1 ${sliceMode}: the price falls after the split let go: given up, orders back`, async () => {
      const h = last({ sliceMode })
      const clear = h.bot.clearSplitClose.bind(h.bot)
      h.bot.clearSplitClose = (...a: any[]) => {
        clear(...a)
        h.bot.market = BELOW
      }
      await h.send()
      expect(h.bot.sent).to.have.length(0)
      expect(h.bot.rebuilt).to.equal(1)
      expect(h.marks()).to.deep.equal([0, 0, 0])
      expect(h.deal.status).to.equal('open')
    })
  }

  it('§2.1 a resting last slice goes to market only with the minimum', async () => {
    const h = last({ sliceMode: 'limit', timeoutSec: 60 })
    await h.send()
    expect(h.resting()).to.have.length(1)
    const expire = async () => {
      const t = h.bot.restingTpTimers.get(DEAL_ID)
      const run = t._onTimeout
      clearTimeout(t)
      await run()
      await h.settle()
    }
    h.bot.market = BELOW
    await expire()
    expect(h.resting()).to.have.length(1)
    expect(h.markets()).to.have.length(0)
    h.bot.market = ABOVE
    await expire()
    expect(h.markets()).to.have.length(1)
    expect(h.marks()).to.deep.equal([0, 0, 0])
  })
})
