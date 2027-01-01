process.env.NODE_ENV = 'testing'

/**
 * Specs 242/249 — a deal must not keep a running execution state with nothing
 * on the book. Real DCA helper mixin over a minimal base; the exchange-facing
 * calls are stubbed and recorded, timers are fired by hand.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import {
  CloseDCATypeEnum,
  DCADealStatusEnum,
  OrderSizeTypeEnum,
  TypeOrderEnum,
} from '../../../types'
import { MathHelper } from '../../utils/math'

let Helper: any
before(function () {
  this.timeout(180000)
  Helper = createRequire(__filename)('../dcaHelper').default(
    class {
      math = new MathHelper()
      constructor(..._a: any[]) {}
    } as any,
  )
})

const HOUR = 60 * 60 * 1000

const tpOrder = (over: any = {}) => ({
  clientOrderId: 'TP1',
  dealId: 'd1',
  botId: 'b1',
  symbol: 'BTCUSDT',
  side: 'SELL',
  type: 'LIMIT',
  typeOrder: TypeOrderEnum.dealTP,
  status: 'PARTIALLY_FILLED',
  price: '100',
  origQty: '517',
  executedQty: '293',
  updateTime: Date.now(),
  transactTime: Date.now(),
  ...over,
})

const chase = (over: any = {}) => ({
  execution: { mode: 'chase', repriceSec: 10, timeoutSec: 35, maxChasePerc: 1 },
  triggerPrice: 100,
  startedAt: Date.now() - 10_000,
  book: true,
  orderId: 'TP1',
  ...over,
})

let bots: any[] = []
const make = (orders: any[] = [], opts: { rows?: any[] } = {}) => {
  const bot: any = Object.create(Helper.prototype)
  const calls = {
    close: [] as any[],
    cancelled: [] as any[][],
    add: [] as any[],
    saved: [] as any[],
    notices: [] as string[],
    unknown: [] as any[],
  }
  const map = new Map<string, any>(orders.map((o) => [o.clientOrderId, o]))
  const deal: any = {
    deal: {
      _id: 'd1',
      status: DCADealStatusEnum.open,
      symbol: { symbol: 'BTCUSDT', baseAsset: 'BTC', quoteAsset: 'USDT' },
      settings: {},
      levels: { all: 4, complete: 3 },
      tpHistory: [],
      pendingAddFunds: [],
    },
  }
  Object.assign(bot, {
    botId: 'b1',
    data: { settings: {} },
    orders: map,
    math: new MathHelper(),
    isLong: true,
    combo: false,
    hyperliquid: false,
    loadingComplete: true,
    allowToPlaceOrders: new Map(),
    dealTimersMap: new Map(),
    startTimeoutTime: new Map(),
    processedFilled: new Map(),
    quantRulesRetryTimers: new Map(),
    closeExecutionContext: new Map(),
    dealUpdateOrders: new Map(),
    ordersInBetweenUpdates: new Set(),
    handleLog: () => undefined,
    handleWarn: () => undefined,
    handleDebug: () => undefined,
    handleErrors: () => undefined,
    startMethod: () => 'm',
    endMethod: () => undefined,
    getDeal: () => deal,
    getOpenDeals: () => [deal],
    getAggregatedSettings: async () => ({}),
    getLastStreamData: () => ({ price: 100 }),
    chasePrice: async () => 100,
    isOwnCancel: () => false,
    bookRemainderSweepReport: async () => false,
    retryCanceledLimitRemainderSweep: async () => false,
    bookCanceledRegularFill: async () => undefined,
    armCanceledTpRestore: () => undefined,
    getExchangeInfo: async () => ({
      baseAsset: { step: 0.01, minAmount: 0.01, name: 'BTC' },
      quoteAsset: { minAmount: 1, name: 'USDT' },
      priceAssetPrecision: 2,
    }),
    getOrderFromMap: (id: string) => map.get(id),
    findOwnOrder: async (id: string) =>
      map.get(id) ?? (opts.rows ?? []).find((o) => o.clientOrderId === id),
    getOrdersByStatusAndDealId: ({ status }: any) =>
      [...map.values()].filter(
        (o) => !status || [status].flat().includes(o.status),
      ),
    cancelOrderOnExchange: async (o: any, ...rest: any[]) => {
      calls.cancelled.push([o.clientOrderId, ...rest])
      map.delete(o.clientOrderId)
      // The engine's default promotes a part-filled cancel to FILLED.
      const promoted = rest[2] !== false && +o.executedQty > 0
      return { ...o, status: promoted ? 'FILLED' : 'CANCELED' }
    },
    handleUnknownOrder: async (o: any) => {
      calls.unknown.push(o)
    },
    closeDealById: async (...a: any[]) => {
      calls.close.push({
        type: a[2],
        market: !!a[4],
        price: a[7],
        replacement: !!bot.closeReplacements?.has('d1'),
      })
    },
    addDealFunds: async (_b: any, _d: any, s: any) => {
      calls.add.push(s)
    },
    saveDeal: async (_d: any, patch: any) => {
      calls.saved.push(patch)
    },
    postUserNotice: async (m: string) => {
      calls.notices.push(m)
    },
  })
  bots.push(bot)
  return { bot, calls, deal, map }
}

const limitTimer = (bot: any) => bot.dealTimersMap.get('d1')?.limitTimer
const fire = async (t: any) => {
  expect(t, 'a timer is armed').to.be.ok
  const run = t._onTimeout
  clearTimeout(t)
  await run()
  await new Promise((r) => setImmediate(r))
}

describe('specs 242/249 — no running execution state with nothing on the book', () => {
  beforeEach(() => {
    bots = []
  })
  afterEach(() => {
    for (const b of bots) {
      for (const t of b.dealTimersMap.values()) {
        if (t.limitTimer) clearTimeout(t.limitTimer)
      }
      for (const m of [b.splitCloses, b.entrySplits]) {
        for (const st of m?.values() ?? []) if (st.timer) clearTimeout(st.timer)
      }
    }
  })
  const check = (bot: any, forceMarket = false) =>
    bot.checkTPOrder(
      'b1',
      'TP1',
      'd1',
      CloseDCATypeEnum.closeByLimit,
      true,
      forceMarket,
      false,
    )

  describe('a part-filled close is still re-priced and timed out', () => {
    it('re-priced: the fill is a partial take profit, the rest is placed again', async () => {
      const { bot, calls, deal } = make([tpOrder()])
      bot.closeExecutionContext.set('d1', chase())
      await check(bot)
      expect(calls.cancelled).to.deep.equal([['TP1', true, true, false]])
      expect(calls.unknown, 'not handed over as a full close').to.have.length(0)
      expect(deal.deal.tpHistory).to.deep.equal([
        { qty: 293, price: 100, id: 'TP1' },
      ])
      expect(calls.close).to.have.length(1)
      expect(calls.close[0]).to.include({
        type: CloseDCATypeEnum.closeByLimit,
        replacement: true,
      })
    })

    it('timed out: the rest goes to market', async () => {
      const { bot, calls } = make([tpOrder()])
      bot.closeExecutionContext.set('d1', chase())
      await check(bot, true)
      expect(calls.close).to.have.length(1)
      expect(calls.close[0].market).to.equal(true)
    })

    it('filled in full under the cancel: that is the close, nothing is placed', async () => {
      const { bot, calls } = make([tpOrder()])
      bot.closeExecutionContext.set('d1', chase())
      bot.cancelOrderOnExchange = async (o: any) => ({
        ...o,
        status: 'CANCELED',
        executedQty: '517',
      })
      await check(bot)
      expect(calls.unknown[0].status).to.equal('FILLED')
      expect(calls.close).to.have.length(0)
    })

    for (const venue of ['combo', 'hyperliquid']) {
      it(`${venue}: keeps resting, and its timeout is armed`, async () => {
        const { bot, calls } = make([tpOrder()])
        bot[venue] = true
        bot.closeExecutionContext.set('d1', chase())
        await check(bot)
        expect(calls.cancelled).to.have.length(0)
        expect(limitTimer(bot)).to.be.ok
      })
    }

    it('a part-filled take profit that is no running close is left alone', async () => {
      const { bot, calls } = make([tpOrder()])
      await check(bot)
      expect(calls.cancelled).to.have.length(0)
      expect(calls.close).to.have.length(0)
    })
  })

  describe('the close order is taken off the book by the venue', () => {
    for (const status of ['CANCELED', 'EXPIRED']) {
      it(`${status} part filled: booked, and the rest is placed again`, async () => {
        const { bot, calls, deal, map } = make([])
        bot.closeExecutionContext.set('d1', chase())
        map.clear()
        await bot.processCanceledOrder(tpOrder({ status }), Date.now(), true)
        expect(deal.deal.tpHistory[0].qty).to.equal(293)
        await fire(limitTimer(bot))
        expect(calls.close).to.have.length(1)
        expect(calls.close[0].replacement).to.equal(true)
      })
    }

    it('a plain limit goes back at its own price, not at the market', async () => {
      const { bot, calls } = make([])
      bot.closeExecutionContext.set(
        'd1',
        chase({
          execution: { mode: 'limit', timeoutSec: 0 },
          triggerPrice: 0.3975,
          startedAt: Date.now() - 72 * HOUR,
        }),
      )
      await bot.processCanceledOrder(
        tpOrder({ status: 'CANCELED', executedQty: '0' }),
        Date.now(),
        false,
      )
      await fire(limitTimer(bot))
      expect(calls.close[0]).to.include({
        type: CloseDCATypeEnum.closeByLimit,
        market: false,
        price: '0.3975',
      })
    })

    it("the bot's own cancel is not a loss", async () => {
      const { bot } = make([])
      bot.isOwnCancel = () => true
      bot.closeExecutionContext.set('d1', chase())
      await bot.processCanceledOrder(
        tpOrder({ status: 'CANCELED' }),
        Date.now(),
        false,
      )
      expect(limitTimer(bot)).to.equal(undefined)
    })

    it('lost again and again: the close ends, its state goes and the user is told', async () => {
      const { bot, calls, deal } = make([])
      deal.deal.closeExecution = { mode: 'chase' }
      bot.closeExecutionContext.set('d1', chase({ lost: 5 }))
      await bot.processCanceledOrder(
        tpOrder({ status: 'EXPIRED' }),
        Date.now(),
        true,
      )
      expect(bot.closeExecutionContext.has('d1')).to.equal(false)
      expect(deal.deal.closeExecution).to.equal(null)
      expect(calls.notices).to.have.length(1)
    })
  })

  describe('a signal below its minimum profit', () => {
    const real = (bot: any) => {
      delete bot.closeDealById
      bot.checkMinTp = async () => false
      bot.minProfitVerdict = async () => 'below'
      bot.holdForTokenRatioChange = async () => false
    }
    const close = (bot: any) =>
      bot.closeDealById(
        'b1',
        'd1',
        CloseDCATypeEnum.closeByLimit,
        true,
        false,
        false,
        true,
      )
    it('leaves the running close and its timer alone', async () => {
      const { bot } = make([tpOrder()])
      real(bot)
      const t = setTimeout(() => undefined, 60_000)
      bot.dealTimersMap.set('d1', { limitTimer: t, enterMarketTimer: null })
      bot.closeExecutionContext.set('d1', chase())
      await close(bot)
      expect(limitTimer(bot)).to.equal(t)
      expect(bot.closeExecutionContext.has('d1')).to.equal(true)
    })
    it('ends the close when it was its own re-placement', async () => {
      const { bot, deal } = make([])
      real(bot)
      deal.deal.closeExecution = { mode: 'chase' }
      bot.closeExecutionContext.set('d1', chase())
      bot.closeReplacements = new Set(['d1'])
      await close(bot)
      expect(bot.closeExecutionContext.has('d1')).to.equal(false)
      expect(deal.deal.closeExecution).to.equal(null)
    })
  })

  describe('add funds runner', () => {
    const start = (bot: any) => {
      bot.startFundsRun(
        'd1',
        { mode: 'chase', repriceSec: 10, maxChasePerc: 1, timeoutSec: 86400 },
        [1.16],
        100,
      )
      const st = bot.entrySplits.get('d1')
      clearTimeout(st.timer)
      return bot.placeEntrySlice('d1')
    }

    it('a refused slice ends the run, clears its state and tells the user', async () => {
      const { bot, calls, deal } = make([])
      bot.addDealFunds = async (_b: any, _d: any, s: any) => {
        calls.add.push(s)
        bot.lastAddOrderId = new Map([['d1', 'A1']])
      }
      await start(bot)
      expect(calls.add).to.have.length(1)
      expect(bot.entrySplits.has('d1')).to.equal(false)
      expect(deal.deal.executionSplit).to.equal(null)
      expect(calls.notices[0]).to.contain('1.16 BTC was not bought')
    })

    it('a slice that never reached an order ends the run too', async () => {
      const { bot, deal } = make([])
      await start(bot)
      expect(bot.entrySplits.has('d1')).to.equal(false)
      expect(deal.deal.executionSplit).to.equal(null)
    })

    it('a resting slice keeps running and records its order', async () => {
      const { bot, deal, map } = make([])
      bot.addDealFunds = async () => {
        map.set('A1', { clientOrderId: 'A1', status: 'NEW' })
        bot.lastAddOrderId = new Map([['d1', 'A1']])
      }
      await start(bot)
      expect(deal.deal.executionSplit).to.include({
        orderId: 'A1',
        remaining: 1.16,
        funds: true,
      })
    })

    it('a slice cancelled on the exchange part filled: only the rest is sent again', async () => {
      const { bot, calls, map } = make([], {
        rows: [{ clientOrderId: 'A1', status: 'CANCELED', executedQty: '0.5' }],
      })
      let n = 0
      bot.addDealFunds = async (_b: any, _d: any, s: any) => {
        calls.add.push(s)
        const id = `A${++n}`
        map.set(id, { clientOrderId: id, status: 'NEW' })
        bot.lastAddOrderId = new Map([['d1', id]])
      }
      await start(bot)
      map.delete('A1')
      await bot.repriceEntrySlice('d1')
      expect(calls.add.map((a) => a.qty)).to.deep.equal(['1.16', '0.66'])
    })

    it('an unconfirmed cancel does not send the slice a second time', async () => {
      const { bot, calls, map } = make([])
      bot.addDealFunds = async (_b: any, _d: any, s: any) => {
        calls.add.push(s)
        map.set('A1', { clientOrderId: 'A1', status: 'NEW', executedQty: '0' })
        bot.lastAddOrderId = new Map([['d1', 'A1']])
      }
      await start(bot)
      bot.cancelOrderOnExchange = async () => undefined
      await bot.repriceEntrySlice('d1')
      expect(calls.add).to.have.length(1)
      expect(bot.entrySplits.get('d1').timer).to.be.ok
    })
  })

  it('a refused split slice: the ordinary close takes the rest', async () => {
    const { bot, calls } = make([])
    bot.reduceDealFunds = async () => undefined
    bot.splitCloses = new Map([
      [
        'd1',
        {
          stage: 'tp',
          execution: { mode: 'split', slices: 2, sliceMode: 'market' },
          side: 'SELL',
          triggerPrice: 100,
          sizes: [1, 1],
          index: 0,
          remaining: 1,
          sliceStartedAt: 0,
        },
      ],
    ])
    await bot.placeSplitSlice('d1')
    expect(bot.splitCloses.has('d1')).to.equal(false)
    expect(calls.close).to.have.length(1)
  })

  describe('an add-funds order cancelled on the exchange', () => {
    const cancelled = (over: any = {}) =>
      tpOrder({
        clientOrderId: 'RO1',
        side: 'BUY',
        typeOrder: TypeOrderEnum.dealRegular,
        addFundsId: 'af1',
        status: 'CANCELED',
        executedQty: '0',
        ...over,
      })
    const entry = (over: any = {}) => ({
      id: 'af1',
      qty: '248',
      useLimitPrice: true,
      asset: OrderSizeTypeEnum.quote,
      ...over,
    })
    it('takes its pending entry with it', async () => {
      const { bot, deal } = make([])
      deal.deal.pendingAddFunds = [entry()]
      await bot.processCanceledOrder(cancelled(), Date.now(), false)
      expect(deal.deal.pendingAddFunds).to.deep.equal([])
    })
    it("not for the bot's own cancel or a base remainder", async () => {
      const a = make([])
      a.bot.isOwnCancel = () => true
      a.deal.deal.pendingAddFunds = [entry()]
      await a.bot.processCanceledOrder(cancelled(), Date.now(), false)
      expect(a.deal.deal.pendingAddFunds).to.have.length(1)
      const b = make([])
      b.deal.deal.pendingAddFunds = [entry({ baseRemainder: true })]
      await b.bot.processCanceledOrder(cancelled(), Date.now(), false)
      expect(b.deal.deal.pendingAddFunds).to.have.length(1)
    })
  })

  describe('resume after a restart', () => {
    const close = (over: any = {}) => ({
      mode: 'limit',
      triggerPrice: 0.3975,
      startedAt: Date.now() - 72 * HOUR,
      timeoutSec: 0,
      repriceSec: 10,
      maxChasePerc: 1,
      book: false,
      ...over,
    })
    const entry = (over: any = {}) => ({
      stage: 'entry',
      execution: { mode: 'chase', repriceSec: 10, timeoutSec: 86400 },
      sizes: [0, 1.16],
      index: 1,
      triggerPrice: 100,
      startedAt: Date.now() - 30_000,
      updatedAt: Date.now() - 30_000,
      ...over,
    })

    for (const orderId of ['TP1', undefined]) {
      it(`a resting limit close is kept where it is (${orderId ? 'by id' : 'state without an id'})`, async () => {
        const { bot, calls, deal } = make([tpOrder()])
        deal.deal.closeExecution = close(orderId ? { orderId } : {})
        await bot.resumeExecutionState()
        expect(calls.cancelled).to.have.length(0)
        expect(calls.close).to.have.length(0)
        expect(bot.closeExecutionContext.get('d1').orderId).to.equal('TP1')
      })
    }

    it('a resting chase gets its timer back', async () => {
      const { bot, deal } = make([tpOrder({ status: 'NEW', executedQty: '0' })])
      deal.deal.closeExecution = close({
        mode: 'chase',
        startedAt: Date.now() - 5_000,
        timeoutSec: 35,
        orderId: 'TP1',
      })
      await bot.resumeExecutionState()
      expect(limitTimer(bot)).to.be.ok
    })

    it('an old close with nothing on the book is ended, never sold', async () => {
      for (const over of [{}, { mode: 'chase', timeoutSec: 35 }]) {
        const { bot, calls, deal } = make([])
        deal.deal.closeExecution = close(over)
        await bot.resumeExecutionState()
        expect(calls.close).to.have.length(0)
        expect(deal.deal.closeExecution).to.equal(null)
        expect(calls.notices).to.have.length(1)
      }
    })

    it('an order the venue ended during the restart is placed again at its price', async () => {
      const { bot, calls, deal } = make([], {
        rows: [tpOrder({ status: 'CANCELED', updateTime: Date.now() - 60_000 })],
      })
      deal.deal.closeExecution = close({ orderId: 'TP1' })
      await bot.resumeExecutionState()
      expect(calls.close[0].price).to.equal('0.3975')
    })

    it('an old add-funds run is ended, never bought', async () => {
      const { bot, calls, deal } = make([])
      deal.deal.executionSplit = entry({ updatedAt: Date.now() - 70 * HOUR })
      await bot.resumeExecutionState()
      expect(bot.entrySplits?.has('d1') ?? false).to.equal(false)
      expect(deal.deal.executionSplit).to.equal(null)
      expect(calls.notices).to.have.length(1)
    })

    it('a slice filled during the restart is not bought again', async () => {
      const { bot, deal } = make([], {
        rows: [{ clientOrderId: 'A1', status: 'FILLED', executedQty: '1.16' }],
      })
      deal.deal.executionSplit = entry({ orderId: 'A1', remaining: 1.16 })
      await bot.resumeExecutionState()
      expect(bot.entrySplits?.has('d1') ?? false).to.equal(false)
      expect(deal.deal.executionSplit).to.equal(null)
    })

    it('a part-filled slice resumes with what is left, and only its own order is cancelled', async () => {
      const own = tpOrder({
        clientOrderId: 'A1',
        typeOrder: TypeOrderEnum.dealRegular,
        addFundsId: 'r',
        executedQty: '0.5',
        origQty: '1.16',
      })
      const { bot, calls, deal } = make([
        own,
        { ...own, clientOrderId: 'USER', addFundsId: 'u', status: 'NEW' },
      ])
      deal.deal.executionSplit = entry({ orderId: 'A1', remaining: 1.16 })
      await bot.resumeExecutionState()
      expect(calls.cancelled.map((c) => c[0])).to.deep.equal(['A1'])
      expect(bot.entrySplits.get('d1').sizes).to.deep.equal([0, 0.66])
    })
  })
})
