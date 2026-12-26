process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec
 * `380.hyperliquid-min-value-close-refusal-leaves-the-deal-unmanaged`.
 *
 * Hyperliquid refuses a reduce-only close under its $10 minimum unless it
 * closes the whole venue position (spec 163). When that refusal ended a stop
 * loss or a trailing close, the bot was put in error and nothing released
 * `closeBySl`, which `checkDealsStopLoss` skips on: the deal stayed open with
 * no stop loss until a worker restart.
 *
 * Drives the REAL `checkDealsStopLoss`, `triggerStopLoss` and `closeDealById`
 * off the dcaHelper mixin. The venue send is answered here, Redis is an
 * in-memory map, the clock is faked. Harness shape from
 * `shortStopLossRefusedRetry.spec.ts` (spec 375).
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
  DCACloseTriggerEnum,
  DCADealStatusEnum,
  ExchangeEnum,
  OrderSideEnum,
  TrailingModeEnum,
  TypeOrderEnum,
} from '../../types'

/** Synthetic ids — this file is public. */
const BOT_ID = '000000000000000000000b80'
const DEAL_ID = '000000000000000000000d80'
const PAIR = 'SOL-USDC'
/** A SHORT's stop loss: fires once the price is at or above it. */
const SL_LEVEL = 55.6
const PRICE = 55.619
const QTY = 0.18
/** The venue's refusal, verbatim. */
const HL_MIN_VALUE = 'order 0: order must have minimum value of $10. asset=5'
/** What spec 163 reports instead of the venue's text. */
const SHARED_MESSAGE = `Deal ${DEAL_ID} close refused by Hyperliquid: the close is under the $10 order minimum and only part of the position`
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
  userId = '000000000000000000000480'
  loadingComplete = true
  futures = true
  coinm = false
  hedge = false
  combo = false
  isLong = false
  orders = new Map()
  data: any = {
    settings: { type: 'regular', pair: [PAIR] },
    status: 'open',
    exchange: ExchangeEnum.hyperliquidLinear,
    exchangeUUID: 'uuid-380',
    flags: [],
    paperContext: false,
  }
  shouldProceed() {
    return true
  }
  constructor(..._a: any[]) {}
}

let Dca: any

type Answer = 'refuse' | 'accept'

const buildBot = (
  opts: {
    exchange?: ExchangeEnum
    /** Spec 163's verdict: is the close only part of the venue position? */
    shared?: boolean
    trailing?: boolean
  } = {},
) => {
  const deal: any = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: DCADealStatusEnum.open,
    symbol: { symbol: PAIR, baseAsset: 'SOL', quoteAsset: 'USDC' },
    lastPrice: PRICE,
    avgPrice: 54.8,
    initialPrice: 54.8,
    size: QTY,
    settings: {},
    tpHistory: [],
    reduceFunds: [],
    tpSlTargetFilled: [],
    levels: { complete: 1 },
    ...(opts.trailing
      ? { trailingMode: TrailingModeEnum.tsl, trailingLevel: 55.5 }
      : {}),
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
    answer: Answer = 'refuse'
    price = PRICE
    isLong = false
    futures = true
    data: any = {
      ...new FakeBase().data,
      exchange: opts.exchange ?? ExchangeEnum.hyperliquidLinear,
    }
    sent: any[] = []
    logs: string[] = []
    orderErrors: { reason: string; setError: boolean; sendError: boolean }[] =
      []
    allowedMethods = new Set(['checkDealsStopLoss'])
    dealsForStopLoss = new Map([[DEAL_ID, opts.trailing ? 55.5 : SL_LEVEL]])
    botEventDb = { createData: () => undefined }
    getDeal(id: string) {
      return id === DEAL_ID ? full : undefined
    }
    getOpenDeals() {
      return [full]
    }
    saves: any[] = []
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
    async isDealForStopLoss() {
      return true
    }
    async getDealStopLossPrice() {
      // The deal's real stop loss, above the trailing level it had armed.
      return 56
    }
    async getAggregatedSettings() {
      return {
        useSl: true,
        dealCloseConditionSL: 'tp',
        trailingSl: !!opts.trailing,
        useMultiSl: false,
        multiSl: [],
        useMultiTp: false,
      }
    }
    async stopLossCloseType() {
      return CloseDCATypeEnum.closeByMarket
    }
    async processError() {}
    exchange: any = {}
    /** The contract still trades: a refused close asks (spec 501 §6). */
    async contractState() {
      return { state: 'live' }
    }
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
    getOrdersByStatusAndDealId() {
      return []
    }
    async prepareTpOrder() {
      return {
        qty: QTY,
        price: PRICE,
        side: OrderSideEnum.buy,
        type: TypeOrderEnum.dealTP,
        newClientOrderId: `D-TP-380-${this.sent.length}`,
      }
    }
    async getTPOrder() {
      return [{ qty: QTY, price: PRICE }]
    }
    async getExchangeInfo() {
      return {
        pair: PAIR,
        priceAssetPrecision: 3,
        baseAsset: { minAmount: 0.01, step: 0.01, name: 'SOL' },
        quoteAsset: { minAmount: 10, name: 'USDC' },
      }
    }
    currentDealFeeIsThirdAssetOnly() {
      return false
    }
    async closeSupersededByFill() {
      return false
    }
    async checkAssets() {
      return new Map()
    }
    async baseAssetPrecision() {
      return 2
    }
    async getUserFee() {
      return { maker: 0.00015, taker: 0.00045 }
    }
    getPendingReduceFunds() {
      return { base: 0, quote: 0 }
    }
    async sendGridToExchange(grid: any, additional: any) {
      this.sent.push({ ...grid, orderType: additional.type })
      if (this.answer === 'refuse') {
        return HL_MIN_VALUE
      }
      return {
        clientOrderId: grid.newClientOrderId,
        status: 'NEW',
        type: 'MARKET',
      }
    }
    async sharedPositionCloseRefusal() {
      return opts.shared === false ? undefined : SHARED_MESSAGE
    }
    async handleOrderErrors(
      e: string,
      _order: any,
      _method: string,
      _step?: string,
      setError = true,
      sendError = true,
    ) {
      this.orderErrors.push({ reason: `${e}`, setError, sendError })
    }
    async handleTrailingCloseRefusal() {
      return false
    }
    endCloseExecution() {}
    async restoreOrReportRefusedClose() {}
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
  const bot = new (TestBot as any)(
    BOT_ID,
    opts.exchange ?? ExchangeEnum.hyperliquidLinear,
    false,
  )
  return { bot, full }
}

describe('a Hyperliquid close refused under its $10 minimum keeps the deal managed (spec 380)', () => {
  let clock: sinon.SinonFakeTimers

  before(function () {
    this.timeout(240000)
    Dca = createRequire(__filename)('./dcaHelper').default(FakeBase)
  })
  beforeEach(() => {
    useStore()
    clock = sinon.useFakeTimers({
      now: Date.UTC(2026, 11, 5, 14, 48, 59),
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'Date'],
    })
  })
  afterEach(() => {
    clock.restore()
    ;(RedisClient as any).getInstance = previousGetInstance
  })

  /**
   * One price tick past the stop. `triggerStopLoss` does not await its close,
   * and `closeDealById` sleeps before it sends: step the fake clock until the
   * background close has had time to settle.
   */
  const tick = async (bot: any) => {
    await bot.checkDealsStopLoss(BOT_ID, PAIR)
    for (let i = 0; i < 50; i++) {
      await clock.tickAsync(10)
    }
  }

  it('§3.1 after the refusal the deal still has its stop loss armed', async () => {
    const { bot, full } = buildBot()
    await tick(bot)
    expect(bot.sent).to.have.length(1)
    expect(full.deal.status).to.equal(DCADealStatusEnum.open)
    expect(full.closeBySl).to.equal(false)
    expect(full.notCheckSl).to.equal(false)
    expect(bot.dealsForStopLoss.get(DEAL_ID)).to.equal(SL_LEVEL)
  })

  it('§3.2 the bot is not put in error; the user is told', async () => {
    const { bot } = buildBot()
    await tick(bot)
    expect(bot.orderErrors).to.have.length(1)
    expect(bot.orderErrors[0].reason).to.equal(SHARED_MESSAGE)
    expect(bot.orderErrors[0].setError).to.equal(false)
    expect(bot.orderErrors[0].sendError).to.equal(true)
  })

  it('§3.3 ticks inside the 60 s window send nothing', async () => {
    const { bot } = buildBot()
    await tick(bot)
    for (let i = 0; i < 20; i++) {
      await tick(bot)
    }
    expect(bot.sent).to.have.length(1)
  })

  it('§3.3 the close is asked again every minute, not on a growing ladder', async () => {
    const { bot } = buildBot()
    // Ten minutes of ticks every 10 s against a venue that refuses every time.
    for (let i = 0; i < 60; i++) {
      await tick(bot)
      await clock.tickAsync(9_500)
    }
    expect(bot.sent.length).to.be.within(9, 11)
  })

  it('§3.2 repeated refusals tell the user once', async () => {
    const { bot } = buildBot()
    for (let i = 0; i < 4; i++) {
      await tick(bot)
      await clock.tickAsync(MIN)
    }
    expect(bot.sent.length).to.equal(4)
    expect(bot.orderErrors).to.have.length(1)
  })

  it('§3.2 a close the user asked for is answered every time, without a bot error', async () => {
    const { bot } = buildBot()
    for (let i = 0; i < 2; i++) {
      // Not awaited: the close sleeps on the fake clock before it sends.
      void bot.closeDealById(
        BOT_ID,
        DEAL_ID,
        CloseDCATypeEnum.closeByMarket,
        undefined,
        undefined,
        false,
        undefined,
        undefined,
        undefined,
        false,
        DCACloseTriggerEnum.manual,
      )
      for (let j = 0; j < 50; j++) {
        await clock.tickAsync(10)
      }
    }
    expect(bot.sent).to.have.length(2)
    expect(bot.orderErrors.map((e: any) => e.setError)).to.deep.equal([
      false,
      false,
    ])
  })

  it('§3.3 once the venue accepts, the close goes through with no restart', async () => {
    const { bot, full } = buildBot()
    await tick(bot)
    await clock.tickAsync(MIN)
    bot.answer = 'accept'
    await tick(bot)
    expect(bot.sent).to.have.length(2)
    // An accepted close is in flight: the latch stays until its fill.
    expect(full.closeBySl).to.equal(true)
  })

  it('§3.4 a refused trailing close drops the stale level for the real stop loss', async () => {
    const { bot, full } = buildBot({ trailing: true })
    await tick(bot)
    expect(bot.sent).to.have.length(1)
    expect(full.closeBySl).to.equal(false)
    expect(full.deal.trailingMode).to.equal(undefined)
    expect(bot.dealsForStopLoss.get(DEAL_ID)).to.equal(56)
    // The stale trailing level is gone: the same price does not fire again.
    await clock.tickAsync(MIN)
    await tick(bot)
    expect(bot.sent).to.have.length(1)
  })

  it('§3.5 another venue refusing for value takes the ordinary stop-loss retry (spec 470)', async () => {
    const { bot, full } = buildBot({
      exchange: ExchangeEnum.binanceUsdm,
      shared: false,
    })
    await tick(bot)
    await clock.tickAsync(20_000)
    expect(full.closeBySl).to.equal(false)
    expect(bot.orderErrors).to.have.length(1)
    expect(bot.orderErrors[0].setError).to.equal(true)
    expect([...store.keys()].filter((k) => k.startsWith('hmv:'))).to.deep.equal(
      [],
    )
  })
})
