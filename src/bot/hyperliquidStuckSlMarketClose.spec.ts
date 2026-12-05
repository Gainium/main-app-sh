process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec `377.hyperliquid-stop-loss-market-close-left-resting`.
 *
 * Hyperliquid has no market order: a "market" close is a GTC limit padded
 * through the market, and the venue can accept it and leave it resting.
 * Nothing watched an accepted market stop-loss close, so `closeBySl` stayed
 * set and `checkDealsStopLoss` skipped the deal until a worker restart.
 *
 * Drives the REAL `checkDealsStopLoss`, `triggerStopLoss`, `closeDealById`
 * and the new stuck-close check off the dcaHelper mixin. The venue is
 * answered here, Redis is an in-memory map, the clock is faked.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import sinon from 'sinon'
import { createRequire } from 'module'
import { MathHelper } from '../utils/math'
import RedisClient from '../db/redis'
import {
  CloseDCATypeEnum,
  DCADealStatusEnum,
  ExchangeEnum,
  TypeOrderEnum,
} from '../../types'

const BOT_ID = '000000000000000000000b77'
const DEAL_ID = '000000000000000000000d77'
const PAIR = 'xyz:GOLD-USDC'
const SL_LEVEL = 3635.9
const PRICE = 3632.55
const CHECK_MS = 45_000
const MIN = 60 * 1000

const store = new Map<string, { v: string; exp: number }>()
let previousGetInstance: any
const useStore = () => {
  store.clear()
  previousGetInstance = (RedisClient as any).getInstance
  ;(RedisClient as any).getInstance = async () => ({
    get: async (k: string) => {
      const e = store.get(k)
      return e && e.exp > Date.now() ? e.v : null
    },
    set: async (k: string, v: string, ttl?: number) => {
      store.set(k, { v, exp: ttl ? Date.now() + ttl * 1000 : Infinity })
    },
    del: async (k: string) => {
      store.delete(k)
    },
  })
}

class FakeBase {
  math = new MathHelper()
  botId = BOT_ID
  userId = '000000000000000000000477'
  loadingComplete = true
  futures = true
  coinm = false
  hedge = false
  combo = false
  isLong = true
  orders = new Map()
  data: any = {
    settings: { type: 'regular', pair: [PAIR] },
    status: 'open',
    exchange: ExchangeEnum.hyperliquid,
    exchangeUUID: 'uuid-377',
    flags: [],
    paperContext: false,
  }
  shouldProceed() {
    return true
  }
  constructor(..._a: any[]) {}
}

let Dca: any

/** What the venue does with the close: fill it, or accept it and let it rest. */
type SendAnswer = 'rest' | 'fill'
/** What the venue answers to the bot's cancel of a resting close. */
type CancelAnswer = 'canceled' | 'partial' | 'filled' | 'refused'

const buildBot = (opts: { hyperliquid?: boolean; combo?: boolean } = {}) => {
  const hyperliquid = opts.hyperliquid ?? true
  const deal: any = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: DCADealStatusEnum.open,
    symbol: { symbol: PAIR, baseAsset: 'xyz:GOLD', quoteAsset: 'USDC' },
    lastPrice: PRICE,
    settings: {},
    initialBalances: { base: 0, quote: 10 },
    currentBalances: { base: 0.0023, quote: 1.6 },
  }
  const full: any = {
    deal,
    initialOrders: [],
    currentOrders: [],
    previousOrders: [],
    closeBySl: false,
    notCheckSl: false,
    closeByTp: false,
  }
  class TestBot extends Dca {
    sendAnswer: SendAnswer = 'rest'
    cancelAnswers: CancelAnswer[] = []
    price = PRICE
    hyperliquid = hyperliquid
    combo = !!opts.combo
    sent: any[] = []
    cancels: any[] = []
    partials: any[] = []
    fills: any[] = []
    logs: string[] = []
    saves: any[] = []
    allowedMethods = new Set(['checkDealsStopLoss'])
    dealsForStopLoss = new Map([[DEAL_ID, SL_LEVEL]])
    data: any = {
      ...new FakeBase().data,
      exchange: hyperliquid ? ExchangeEnum.hyperliquid : ExchangeEnum.binanceUsdm,
    }
    getDeal(id: string) {
      return id === DEAL_ID ? full : undefined
    }
    saveDeal(_full: any, patch?: any) {
      if (patch) {
        this.saves.push(patch)
      }
      return Promise.resolve()
    }
    getLastStreamData() {
      return { price: this.price }
    }
    isTrailingCloseInFlight() {
      return false
    }
    async isStoredSlUnarmedDefault() {
      return false
    }
    async getAggregatedSettings() {
      return {
        useSl: true,
        dealCloseConditionSL: 'tp',
        useMultiSl: false,
        multiSl: [],
        useMultiTp: false,
      }
    }
    async stopLossCloseType() {
      return CloseDCATypeEnum.closeByMarket
    }
    isErrorNotEnoughBalance() {
      return false
    }
    async getLatestPrice() {
      return this.price
    }
    async processError() {}
    exchange: any = {}
    async clearNotEnoughBalanceForClose() {}
    async holdForTokenRatioChange() {
      return false
    }
    async maybeStartSplitClose() {
      return false
    }
    async clearDealTimer() {}
    async cancelAllOrder() {
      return []
    }
    async prepareComboCloseAfterSweep() {
      return {
        qty: 0.0023,
        price: this.price,
        side: 'SELL',
        type: TypeOrderEnum.dealTP,
        newClientOrderId: `0xclose377-${this.sent.length}`,
      }
    }
    async getExchangeInfo() {
      return {
        pair: PAIR,
        priceAssetPrecision: 2,
        baseAsset: { minAmount: 0.0001, step: 0.0001, name: 'xyz:GOLD' },
        quoteAsset: { minAmount: 10, name: 'USDC' },
      }
    }
    currentDealFeeIsThirdAssetOnly() {
      return false
    }
    async closeSupersededByFill() {
      return false
    }
    async sendGridToExchange(grid: any, additional: any) {
      this.sent.push({ ...grid, orderType: additional.type })
      const row: any = {
        clientOrderId: grid.newClientOrderId,
        dealId: DEAL_ID,
        symbol: PAIR,
        side: 'SELL',
        typeOrder: TypeOrderEnum.dealTP,
        type: additional.type,
        status: this.sendAnswer === 'fill' ? 'FILLED' : 'NEW',
        price: `${grid.price}`,
        origQty: '0.0023',
        executedQty: this.sendAnswer === 'fill' ? '0.0023' : '0',
        updateTime: Date.now(),
      }
      this.orders.set(row.clientOrderId, row)
      return { ...row }
    }
    processFilledOrder(order: any) {
      this.fills.push(order)
    }
    async handleUnknownOrder(order: any) {
      this.fills.push(order)
    }
    async updatePartiallyFilledTP(order: any) {
      this.partials.push(order)
    }
    getOrderFromMap(id?: string) {
      return id ? this.orders.get(id) : undefined
    }
    getOrdersByStatusAndDealId({ dealId, status }: any) {
      const statuses = status ? [status].flat() : undefined
      return [...this.orders.values()].filter(
        (o: any) =>
          o.dealId === dealId && (!statuses || statuses.includes(o.status)),
      )
    }
    async cancelOrderOnExchange(
      order: any,
      _setErrors = true,
      _removeFromLocal = true,
      promotePartialToFilled = true,
    ) {
      this.cancels.push({ id: order.clientOrderId, promotePartialToFilled })
      const answer = this.cancelAnswers.shift() ?? 'canceled'
      if (answer === 'refused') {
        return undefined
      }
      const executedQty =
        answer === 'filled' ? '0.0023' : answer === 'partial' ? '0.001' : '0'
      const status = answer === 'filled' ? 'FILLED' : 'CANCELED'
      const row = { ...order, status, executedQty }
      this.orders.set(order.clientOrderId, row)
      return { ...row }
    }
    async sharedPositionCloseRefusal() {
      return null
    }
    async handleOrderErrors() {}
    async handleTrailingCloseRefusal() {
      return false
    }
    async restoreOrReportRefusedClose() {}
    async restoreCloseAfterRefusal() {
      return true
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
    handleLog(m: string) {
      this.logs.push(m)
    }
    handleDebug(m: string) {
      this.logs.push(`DBG ${m}`)
    }
    handleWarn() {}
    handleErrors(...a: any[]) {
      this.logs.push(`ERR ${a[0]}`)
    }
    emit() {}
  }
  const bot = new (TestBot as any)(BOT_ID, ExchangeEnum.hyperliquid, false)
  return { bot, full }
}

describe('a Hyperliquid stop-loss market close left resting is released (spec 377)', () => {
  let clock: sinon.SinonFakeTimers

  before(function () {
    this.timeout(240000)
    Dca = createRequire(__filename)('./dcaHelper').default(FakeBase)
  })
  beforeEach(() => {
    useStore()
    clock = sinon.useFakeTimers({
      now: Date.UTC(2026, 11, 4, 7, 3, 48),
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'Date'],
    })
  })
  afterEach(() => {
    clock.restore()
    ;(RedisClient as any).getInstance = previousGetInstance
  })

  /** One price tick past the stop, then let the background close settle. */
  const tick = async (bot: any) => {
    await bot.checkDealsStopLoss(BOT_ID, PAIR)
    for (let i = 0; i < 50; i++) {
      await clock.tickAsync(10)
    }
  }

  it('§1.1.1/§1.1.3 a resting close is cancelled and the stop loss released, then re-fired once', async () => {
    const { bot, full } = buildBot()
    await tick(bot)
    expect(bot.sent).to.have.length(1)
    expect(bot.sent[0].orderType).to.equal('MARKET')
    expect(full.closeBySl).to.equal(true)

    await clock.tickAsync(CHECK_MS)
    expect(bot.cancels).to.deep.equal([
      { id: '0xclose377-0', promotePartialToFilled: false },
    ])
    expect(full.closeBySl).to.equal(false)
    expect(full.notCheckSl).to.equal(false)
    const marker = bot.saves.filter((p: any) => 'slRefusedAt' in p)
    expect(marker).to.have.length(1)
    expect(marker[0].slRefusedAt.attempt).to.equal(1)
    expect(bot.logs.some((l: string) => l.includes('released closeBySl'))).to
      .equal(true)

    // Inside the back-off window: nothing is sent.
    await tick(bot)
    expect(bot.sent).to.have.length(1)

    // After it, still past the level: the stop loss fires again, once.
    await clock.tickAsync(MIN)
    bot.sendAnswer = 'fill'
    await tick(bot)
    await tick(bot)
    expect(bot.sent).to.have.length(2)
    expect(bot.sent[1].orderType).to.equal('MARKET')
    expect(bot.fills).to.have.length(1)
  })

  it('§1.2 a close that fills straight away is never checked again', async () => {
    const { bot, full } = buildBot()
    bot.sendAnswer = 'fill'
    await tick(bot)
    await clock.tickAsync(5 * CHECK_MS)
    expect(bot.cancels).to.deep.equal([])
    expect(bot.fills).to.have.length(1)
    expect(full.closeBySl).to.equal(true)
    expect([...store.keys()].filter((k) => k.startsWith('slc:'))).to.deep.equal(
      [],
    )
  })

  it('§1.2 a resting market close on another exchange is left as today', async () => {
    const { bot, full } = buildBot({ hyperliquid: false })
    await tick(bot)
    await clock.tickAsync(5 * CHECK_MS)
    expect(bot.cancels).to.deep.equal([])
    expect(full.closeBySl).to.equal(true)
  })

  it('§1.2 a combo bot is left as today', async () => {
    const { bot, full } = buildBot({ combo: true })
    await tick(bot)
    await clock.tickAsync(5 * CHECK_MS)
    expect(bot.cancels).to.deep.equal([])
    expect(full.closeBySl).to.equal(true)
  })

  it('§1.1.2 a close that filled in the meantime is not cancelled', async () => {
    const { bot, full } = buildBot()
    await tick(bot)
    bot.orders.get('0xclose377-0').status = 'FILLED'
    await clock.tickAsync(CHECK_MS)
    expect(bot.cancels).to.deep.equal([])
    expect(full.closeBySl).to.equal(true)
  })

  it('§1.1.2 a close the venue fills under the cancel is processed as the fill', async () => {
    const { bot, full } = buildBot()
    bot.cancelAnswers = ['filled']
    await tick(bot)
    await clock.tickAsync(CHECK_MS)
    expect(bot.cancels).to.have.length(1)
    expect(bot.fills).to.have.length(1)
    expect(bot.fills[0].status).to.equal('FILLED')
    expect(full.closeBySl).to.equal(true)
  })

  it('§1.1.2 a part-filled close books the part, then releases', async () => {
    const { bot, full } = buildBot()
    bot.cancelAnswers = ['partial']
    await tick(bot)
    await clock.tickAsync(CHECK_MS)
    expect(bot.partials).to.have.length(1)
    expect(bot.partials[0].executedQty).to.equal('0.001')
    expect(full.closeBySl).to.equal(false)
  })

  it('§1.1.2 a refused cancel holds the release and asks again', async () => {
    const { bot, full } = buildBot()
    bot.cancelAnswers = ['refused', 'canceled']
    await tick(bot)
    await clock.tickAsync(CHECK_MS)
    expect(bot.cancels).to.have.length(1)
    expect(full.closeBySl).to.equal(true)
    await clock.tickAsync(5_000)
    expect(bot.cancels).to.have.length(2)
    expect(full.closeBySl).to.equal(false)
  })

  it('§1.1.4 a restored deal with a resting market close gets the check', async () => {
    const { bot, full } = buildBot()
    bot.orders.set('0xleft', {
      clientOrderId: '0xleft',
      dealId: DEAL_ID,
      typeOrder: TypeOrderEnum.dealTP,
      type: 'MARKET',
      status: 'NEW',
      origQty: '0.0023',
      executedQty: '0',
    })
    // A resting LIMIT take profit is not touched.
    bot.orders.set('0xlimit', {
      clientOrderId: '0xlimit',
      dealId: DEAL_ID,
      typeOrder: TypeOrderEnum.dealTP,
      type: 'LIMIT',
      status: 'NEW',
      origQty: '0.0023',
      executedQty: '0',
    })
    bot.resumeStuckStopLossClose(full)
    await clock.tickAsync(CHECK_MS)
    expect(bot.cancels.map((c: any) => c.id)).to.deep.equal(['0xleft'])
    expect(full.closeBySl).to.equal(false)
  })

  it('§1.2 restore on another exchange arms nothing', async () => {
    const { bot, full } = buildBot({ hyperliquid: false })
    bot.orders.set('0xleft', {
      clientOrderId: '0xleft',
      dealId: DEAL_ID,
      typeOrder: TypeOrderEnum.dealTP,
      type: 'MARKET',
      status: 'NEW',
      origQty: '0.0023',
      executedQty: '0',
    })
    bot.resumeStuckStopLossClose(full)
    await clock.tickAsync(CHECK_MS)
    expect(bot.cancels).to.deep.equal([])
  })
})
