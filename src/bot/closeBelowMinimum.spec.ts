process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec
 * `529.a-spot-close-under-the-minimum-keeps-the-deals-orders`.
 *
 * Drives the REAL `dcaHelper.closeDealById` and the REAL `getTPOrder`. Nothing
 * is placed: cancels, venue sends, rebuilds and user messages are recorded.
 * Fixture ids are synthetic: this file is public.
 */
import { describe, it, before, after } from 'mocha'
import { expect } from 'chai'
import {
  CloseDCATypeEnum,
  DCACloseTriggerEnum,
  ExchangeEnum,
} from '../../types'
import { MathHelper } from '../utils/math'
import RedisClient from '../db/redis'
import { createRequire } from 'module'

const SYMBOL = 'HYPEUSDT'
const HELD = 0.014
const MARKET = 69
const MIN_VALUE = 1
const BYBIT_REFUSAL = 'Order value exceeded lower limit'
const BITGET_REFUSAL = 'less than the minimum amount 1 USDT'

let Helper: any
let seq = 0
let previousGetInstance: any
/** The retry waits live in Redis; an in-memory map stands in for it. */
const store = new Map<string, string>()

const pairInfo = (priceKey = 3) => ({
  pair: SYMBOL,
  priceAssetPrecision: priceKey,
  baseAsset: { minAmount: 0.001, step: 0.001, name: 'HYPE', asset: 'HYPE' },
  quoteAsset: {
    minAmount: MIN_VALUE,
    step: 0.00001,
    name: 'USDT',
    asset: 'USDT',
  },
})

type Options = {
  /** Fresh price read before the close starts. */
  fresh?: number
  freshFails?: boolean
  held?: number
  avgPrice?: number
  /** What `prepareTpOrder` returns: an order, or none. */
  sized?: 'order' | 'none'
  /** Venue refusal of the close order. */
  refusal?: string
  combo?: boolean
  isLong?: boolean
  futures?: boolean
  /** The take profit is not on the book when the close starts. */
  noTakeProfit?: boolean
  settings?: any
}

const makeBot = (o: Options = {}) => {
  const id = `${++seq}`.padStart(4, '0')
  const dealId = `aaaaaaaaaaaaaaaa0529${id}`
  const botId = `bbbbbbbbbbbbbbbb0529${id}`
  const held = o.held ?? HELD
  const sent: any[] = []
  const cancelled: string[] = []
  const rebuilt: string[] = []
  const messages: any[] = []
  const events: any[] = []
  const errors: string[] = []
  const closed: string[] = []
  const row = (clientOrderId: string, side: string, typeOrder: string) => ({
    clientOrderId,
    side,
    typeOrder,
    botId,
    dealId,
    symbol: SYMBOL,
    type: 'LIMIT',
    status: 'NEW',
    price: '71.429',
    origQty: `${held}`,
    executedQty: '0',
  })
  const full = {
    deal: {
      _id: dealId,
      botId,
      status: 'open',
      symbol: { symbol: SYMBOL, baseAsset: 'HYPE', quoteAsset: 'USDT' },
      lastPrice: MARKET,
      avgPrice: o.avgPrice ?? 71,
      size: held,
      currentBalances: { base: held, quote: 0 },
      initialBalances: { base: 0, quote: 1 },
      tpHistory: [],
      reduceFunds: [],
      funds: [],
      levels: { all: 2, complete: 1 },
      profit: { total: 0, totalUsd: 0 },
    },
    initialOrders: [],
    currentOrders: [],
    closeBySl: true,
    notCheckSl: true,
  }
  class TestBot extends Helper {
    public math = new MathHelper()
    public pendingClose = new Set<string>()
    public orders = new Map()
    public exchange = {}
    public allowToPlaceOrders = new Map()
    public closeDealTimer = new Map()
    public dealTimersMap = new Map()
    public startTimeoutTime = new Map()
    public loadingComplete = true
    public isLong = o.isLong ?? true
    public futures = !!o.futures
    public coinm = false
    public hedge = false
    public combo = !!o.combo
    public botId = botId
    public userId = 'user'
    public botType = o.combo ? 'combo' : 'dca'
    public slippageRetry = 5
    public orderStatuses = ['NEW', 'PARTIALLY_FILLED']
    public botEventDb = { createData: (e: any) => events.push(e) }
    public data: any = {
      exchange: ExchangeEnum.bybit,
      settings: { name: 'bot', pair: [SYMBOL], type: 'regular' },
      flags: [],
    }
    public deals = new Map<string, any>([[dealId, full]])
    public book: any[] = [
      ...(o.noTakeProfit ? [] : [row('tp', 'SELL', 'dealTP')]),
      row('dca', 'BUY', 'dealRegular'),
    ]
    getOrdersByStatusAndDealId({ status, dealId: d, defaultStatuses }: any) {
      const wanted = defaultStatuses ? this.orderStatuses : [status].flat()
      return this.book.filter(
        (b: any) => wanted.includes(b.status) && (!d || b.dealId === d),
      )
    }
    getDeal(d: string) {
      return this.deals.get(d)
    }
    async getAggregatedSettings() {
      return { useTp: true, dealCloseCondition: 'tp', ...o.settings }
    }
    async clearDealTimer() {}
    async saveDeal() {}
    async chasePrice(_s: string, _side: string, price: number) {
      return price
    }
    async primeCancelBatch() {}
    clearCancelBatch() {}
    async cancelOrderOnExchange(b: any) {
      b.status = 'CANCELED'
      cancelled.push(b.clientOrderId)
      return b
    }
    handleUnknownOrder() {}
    async prepareTpOrder() {
      return o.sized === 'none'
        ? undefined
        : {
            side: this.isLong ? 'SELL' : 'BUY',
            qty: held,
            price: MARKET,
            type: 'dealTP',
            newClientOrderId: 'close',
          }
    }
    async getFreshPrice() {
      if (o.freshFails) {
        throw new Error('price service down')
      }
      return o.fresh ?? MARKET
    }
    async baseAssetPrecision() {
      return 3
    }
    async getExchangeInfo() {
      return pairInfo()
    }
    currentDealFeeIsThirdAssetOnly() {
      return false
    }
    async sendGridToExchange(grid: any, additional: any) {
      sent.push({ ...grid, orderType: additional.type })
      return (
        o.refusal ?? {
          ...grid,
          clientOrderId: grid.newClientOrderId,
          status: 'NEW',
        }
      )
    }
    async rebuildDealOrders(_f: any, d: string) {
      rebuilt.push(d)
    }
    shouldProceed() {
      return true
    }
    async processError(...a: any[]) {
      messages.push({ subType: a[1], stop: a[3], text: a[5], force: a[8] })
    }
    async closeDeal(_b: string, d: string) {
      closed.push(d)
    }
    isErrorNotEnoughBalance() {
      return false
    }
    async announceLeftOpenPosition() {}
    clearNotEnoughBalanceForClose() {}
    emit() {}
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    handleErrors(m: string) {
      errors.push(m)
    }
    async handleOrderErrors(m: string) {
      errors.push(m)
    }
    startMethod(name: string) {
      return name
    }
    endMethod() {}
  }
  const bot: any = new (TestBot as any)()
  const close = async (
    trigger = DCACloseTriggerEnum.manual,
    type = CloseDCATypeEnum.closeByMarket,
  ) => {
    await bot.closeDealById(
      botId,
      dealId,
      type,
      type === CloseDCATypeEnum.closeByMarket,
      false,
      false,
      false,
      '',
      undefined,
      false,
      trigger,
    )
    // The rebuild is queued behind the close, not awaited by it.
    await new Promise((r) => setTimeout(r, 30))
  }
  return {
    bot,
    full,
    close,
    dealId,
    sent,
    cancelled,
    rebuilt,
    messages,
    events,
    errors,
    closed,
  }
}

type Bot = ReturnType<typeof makeBot>
const expectUntouched = (t: Bot) => {
  expect(t.cancelled, 'cancelled').to.deep.equal([])
  expect(t.sent, 'sent').to.deep.equal([])
  expect(t.closed, 'closed').to.deep.equal([])
  expect(t.full.deal.status).to.equal('open')
  expect(t.bot.pendingClose.has(t.dealId), 'pendingClose').to.equal(false)
}

describe('a spot market close under the exchange minimum (spec 529)', () => {
  before(function () {
    // One ts-node compile of the whole module.
    this.timeout(240000)
    previousGetInstance = (RedisClient as any).getInstance
    ;(RedisClient as any).getInstance = async () => ({
      get: async (key: string) => store.get(key) ?? null,
      set: async (key: string, value: string) => {
        store.set(key, value)
        return 'OK'
      },
      del: async (key: string) => (store.delete(key) ? 1 : 0),
    })
    Helper = createRequire(__filename)('./dcaHelper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  after(() => {
    ;(RedisClient as any).getInstance = previousGetInstance
  })

  describe('§1.1.1 nothing is cancelled and nothing is sent', () => {
    for (const trigger of [
      DCACloseTriggerEnum.manual,
      DCACloseTriggerEnum.webhook,
      DCACloseTriggerEnum.api,
      DCACloseTriggerEnum.sl,
      DCACloseTriggerEnum.auto,
    ]) {
      it(`${trigger}: 0.014 at 69 against a minimum of 1`, async () => {
        const t = makeBot()
        await t.close(trigger)
        expectUntouched(t)
        expect(t.rebuilt).to.deep.equal([])
      })
    }

    it('a combo deal, whose take profit is on the book', async () => {
      const t = makeBot({ combo: true })
      await t.close()
      expectUntouched(t)
    })

    it('the close flags are released so the deal is watched again', async () => {
      const t = makeBot()
      await t.close(DCACloseTriggerEnum.sl)
      const live = t.bot.getDeal(t.dealId)
      expect(!!live.closeBySl).to.equal(false)
      expect(!!live.notCheckSl).to.equal(false)
    })
  })

  describe('§1.1.2 the user is told, and the bot keeps running', () => {
    it('names the deal, the value, the minimum and that orders stay', async () => {
      const t = makeBot()
      await t.close()
      expect(t.messages).to.have.length(1)
      const [m] = t.messages
      expect(m.subType).to.equal('Position left open')
      expect(m.stop).to.equal(false)
      expect(m.force).to.equal(true)
      expect(m.text).to.contain(t.dealId)
      expect(m.text).to.contain('0.966 USDT')
      expect(m.text).to.contain('below 1 USDT')
      expect(m.text).to.contain('still in place')
      expect(t.events).to.have.length(1)
    })

    it('answers every close somebody asks for', async () => {
      const t = makeBot()
      await t.close(DCACloseTriggerEnum.webhook)
      await t.close(DCACloseTriggerEnum.manual)
      expect(t.messages).to.have.length(2)
    })

    it('reports an automatic close once, and makes a stop loss wait', async () => {
      const t = makeBot()
      expect(await t.bot.stopLossRetryWaiting(t.dealId)).to.equal(false)
      await t.close(DCACloseTriggerEnum.sl)
      expect(await t.bot.stopLossRetryWaiting(t.dealId)).to.equal(true)
      await t.close(DCACloseTriggerEnum.sl)
      expect(t.messages).to.have.length(1)
      expect(t.messages[0].force).to.equal(false)
      expect(t.events).to.have.length(1)
    })
  })

  describe('§1.1.3 a refusal at the exchange puts the orders back', () => {
    for (const [venue, refusal] of [
      ['Bybit', BYBIT_REFUSAL],
      ['Bitget', BITGET_REFUSAL],
    ]) {
      it(`${venue}: the price fell between the check and the order`, async () => {
        const t = makeBot({ fresh: 72, refusal })
        await t.close()
        expect(t.cancelled).to.deep.equal(['tp', 'dca'])
        expect(t.sent, 'one attempt, no retries').to.have.length(1)
        expect(t.rebuilt).to.deep.equal([t.dealId])
        expect(t.closed).to.deep.equal([])
        expect(t.messages).to.have.length(1)
        expect(t.messages[0].text).to.contain('below 1 USDT')
        expect(t.messages[0].text).to.contain('being placed again')
        expect(t.bot.pendingClose.has(t.dealId)).to.equal(false)
      })
    }

    it('a take profit cancelled before the close is placed again', async () => {
      const t = makeBot({ noTakeProfit: true })
      await t.close(DCACloseTriggerEnum.tp)
      expectUntouched(t)
      expect(t.rebuilt).to.deep.equal([t.dealId])
    })

    it('another refusal keeps the handling it has', async () => {
      const t = makeBot({ fresh: 72, refusal: 'Some other venue refusal' })
      await t.close()
      expect(t.sent).to.have.length(1)
      expect(t.messages.map((m) => m.text).join()).not.to.contain('was not closed at market')
    })
  })

  describe('§1.1.4 no order from the sizing does not close the deal', () => {
    it('keeps the deal open and rebuilds its orders', async () => {
      const t = makeBot({ fresh: 72, sized: 'none' })
      const original = t.bot.prepareTpOrder
      t.bot.prepareTpOrder = async function (...a: any[]) {
        // What the real sizing leaves behind when it declines the order.
        this.longCloseBelowMinimum ??= new Map()
        this.longCloseBelowMinimum.set(t.dealId, { qty: HELD, price: MARKET })
        return original.apply(this, a)
      }
      await t.close()
      expect(t.closed).to.deep.equal([])
      expect(t.rebuilt).to.deep.equal([t.dealId])
      expect(t.messages).to.have.length(1)
    })

    it('a deal that holds nothing still ends without an order', async () => {
      const t = makeBot({ held: 0, sized: 'none' })
      await t.close()
      expect(t.closed).to.deep.equal([t.dealId])
      expect(t.messages).to.deep.equal([])
    })
  })

  describe('§1.2 unchanged', () => {
    const goesAhead = async (
      o: Options,
      type = CloseDCATypeEnum.closeByMarket,
    ) => {
      const t = makeBot(o)
      await t.close(DCACloseTriggerEnum.manual, type)
      expect(t.cancelled).to.deep.equal(['tp', 'dca'])
      expect(t.sent).to.have.length(1)
      expect(t.messages).to.deep.equal([])
      return t
    }
    it('a close worth the minimum is sent at market', async () => {
      const t = await goesAhead({ fresh: 72 })
      expect(t.sent[0].orderType).to.equal('MARKET')
    })
    it('an unknown price does not hold a close', () => goesAhead({ fresh: 0 }))
    it('nor does a price read that fails', () =>
      goesAhead({ freshFails: true }))
    it('a close by limit', () => goesAhead({}, CloseDCATypeEnum.closeByLimit))
    it('a spot short', () => goesAhead({ isLong: false }))
    it('futures', () => goesAhead({ futures: true }))
    it('a residue no order could ever sell', () => goesAhead({ held: 0.001 }))
    it('a combo residue that never was a position', () =>
      goesAhead({ combo: true, avgPrice: 5 }))
  })

  describe('§1.1.5 a market close is priced at the market', () => {
    const size = async (marketClose: boolean, sl = false, held = HELD) => {
      const t = makeBot({
        held,
        settings: {
          useMultiTp: false,
          useMultiSl: false,
          trailingTp: false,
          dealCloseConditionSL: 'tp',
          multiTp: [],
          tpPerc: '1',
          slPerc: '3',
          baseOrderSize: '1',
          orderSizeType: 'quote',
          indicators: [],
        },
      })
      const deal: any = t.full.deal
      deal.flags = ['newMultiTp', 'feeByAsset']
      deal.initialPrice = 68
      deal.avgPrice = 68
      deal.settings = { avgPrice: 68 }
      deal.initialBalances = { base: 0, quote: 1 }
      Object.assign(t.bot, {
        getUserFee: async () => ({ maker: 0, taker: 0 }),
        getUsdRate: async () => 1,
        getLatestPrice: async () => MARKET,
        profitBase: async () => false,
        getPendingReduceFunds: () => ({ base: 0, quote: 0 }),
        getOrderId: (p: string) => `${p}-test`,
      })
      t.bot.book = [
        {
          clientOrderId: 'D-BO',
          dealId: t.dealId,
          typeOrder: 'dealStart',
          status: 'FILLED',
          side: 'BUY',
          type: 'MARKET',
          price: '68',
          origQty: `${held}`,
          executedQty: `${held}`,
          updateTime: 1,
        },
      ]
      const orders = await t.bot.getTPOrder(
        SYMBOL,
        MARKET,
        [],
        68,
        68,
        t.dealId,
        deal,
        false,
        sl,
        MARKET,
        false,
        undefined,
        marketClose,
      )
      return { t, orders }
    }

    it('it is not raised to the minimum; the deal is kept instead', async () => {
      const { t, orders } = await size(true)
      expect(orders).to.deep.equal([])
      expect(t.bot.longCloseBelowMinimum.get(t.dealId)).to.deep.equal({
        qty: HELD,
        price: MARKET,
      })
      expect(t.errors, 'one message per close').to.deep.equal([])
    })

    it('a resting take profit is still raised to the minimum', async () => {
      const { t, orders } = await size(false)
      expect(orders).to.have.length(1)
      expect(orders[0].qty).to.equal(HELD)
      expect(orders[0].price).to.be.closeTo(71.429, 1e-9)
      expect(!!t.bot.longCloseBelowMinimum?.has(t.dealId)).to.equal(false)
    })

    it('a market close worth the minimum keeps the market price', async () => {
      const { orders } = await size(true, false, 0.02)
      expect(orders).to.have.length(1)
      expect(orders[0].price).to.equal(MARKET)
    })
  })
})
