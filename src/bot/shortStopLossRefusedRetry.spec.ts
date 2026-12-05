process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec `375.spot-short-stop-loss-buyback-refused-latched`.
 *
 * A spot SHORT's stop loss buys its coins back at market: `checkDealsStopLoss`
 * sees the level, `triggerStopLoss` sets `closeBySl` and calls
 * `closeDealById`. When the venue refused that buy-back for balance, nothing on
 * the way back released `closeBySl`, so the deal stayed open with no order and
 * its stop loss skipped on every tick until a worker restart.
 *
 * Drives the REAL `checkDealsStopLoss`, `triggerStopLoss` and `closeDealById`
 * off the dcaHelper mixin. The venue send is answered here, Redis is an
 * in-memory map, the clock is faked.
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

const BOT_ID = '000000000000000000000b75'
const DEAL_ID = '000000000000000000000d75'
const PAIR = 'AAAUSDT'
const SL_LEVEL = 100
const PRICE = 101
const REFUSAL = 'Account has insufficient balance for requested action.'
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
  userId = '000000000000000000000475'
  loadingComplete = true
  futures = false
  coinm = false
  hedge = false
  combo = false
  isLong = false
  orders = new Map()
  data: any = {
    settings: { type: 'regular', pair: [PAIR] },
    status: 'open',
    exchange: ExchangeEnum.binance,
    exchangeUUID: 'uuid-375',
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
    long?: boolean
    futures?: boolean
    free?: number
    multiSl?: boolean
  } = {},
) => {
  const deal: any = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: DCADealStatusEnum.open,
    symbol: { symbol: PAIR, baseAsset: 'AAA', quoteAsset: 'USDT' },
    lastPrice: PRICE,
    settings: {},
    // The short sold 2 AAA; at 101 buying them back needs 202 USDT.
    initialBalances: { base: 10, quote: 0 },
    currentBalances: { base: 8, quote: 190 },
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
  const warnings: string[] = []
  class TestBot extends Dca {
    answer: Answer = 'refuse'
    price = opts.long ? SL_LEVEL - 1 : PRICE
    isLong = !!opts.long
    futures = !!opts.futures
    sent: any[] = []
    logs: string[] = []
    allowedMethods = new Set(['checkDealsStopLoss'])
    dealsForStopLoss = new Map([[DEAL_ID, SL_LEVEL]])
    botEventDb = {
      createData: (e: any) => {
        warnings.push(e.description)
      },
    }
    getDeal(id: string) {
      return id === DEAL_ID ? full : undefined
    }
    saveDeal() {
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
        useMultiSl: !!opts.multiSl,
        multiSl: opts.multiSl
          ? [
              { uuid: 'a', target: '-1', amount: '50' },
              { uuid: 'b', target: '-2', amount: '50' },
            ]
          : [],
        useMultiTp: false,
      }
    }
    async stopLossCloseType() {
      return CloseDCATypeEnum.closeByMarket
    }
    isErrorNotEnoughBalance(reason: string) {
      return reason === REFUSAL
    }
    async checkAssets() {
      return new Map([
        ['USDT', { asset: 'USDT', free: `${opts.free ?? 0.29}`, locked: '0' }],
      ])
    }
    async getLatestPrice() {
      return PRICE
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
        qty: 2,
        price: PRICE,
        side: this.isLong ? 'SELL' : 'BUY',
        type: TypeOrderEnum.dealTP,
        newClientOrderId: `D-TP-375-${this.sent.length}`,
      }
    }
    async getExchangeInfo() {
      return {
        pair: PAIR,
        priceAssetPrecision: 4,
        baseAsset: { minAmount: 0.1, step: 0.1, name: 'AAA' },
        quoteAsset: { minAmount: 5, name: 'USDT' },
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
      if (this.answer === 'refuse') {
        return REFUSAL
      }
      return {
        clientOrderId: grid.newClientOrderId,
        status: 'NEW',
        type: 'MARKET',
      }
    }
    async sharedPositionCloseRefusal() {
      return null
    }
    async handleOrderErrors() {}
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
  const bot = new (TestBot as any)(BOT_ID, ExchangeEnum.binance, false)
  return { bot, full, warnings }
}

describe('a refused spot SHORT stop-loss buy-back is retried without a restart (spec 375)', () => {
  let clock: sinon.SinonFakeTimers

  before(function () {
    this.timeout(240000)
    Dca = createRequire(__filename)('./dcaHelper').default(FakeBase)
  })
  beforeEach(() => {
    useStore()
    clock = sinon.useFakeTimers({
      now: Date.UTC(2026, 11, 5, 12, 8, 0),
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'Date'],
    })
  })
  afterEach(() => {
    clock.restore()
    ;(RedisClient as any).getInstance = previousGetInstance
  })

  /**
   * One price tick past the stop. `triggerStopLoss` does not await its close,
   * and `closeDealById` sleeps 100 ms before it sends: step the fake clock
   * until the background close has had time to settle.
   */
  const tick = async (bot: any) => {
    await bot.checkDealsStopLoss(BOT_ID, PAIR)
    for (let i = 0; i < 50; i++) {
      await clock.tickAsync(10)
    }
  }

  it('§4.1 a refused buy-back does not leave the deal open with closeBySl latched', async () => {
    const { bot, full } = buildBot()
    await tick(bot)
    expect(bot.sent).to.have.length(1)
    expect(bot.sent[0].orderType).to.equal('MARKET')
    expect(bot.sent[0].side).to.equal('BUY')
    expect(full.deal.status).to.equal(DCADealStatusEnum.open)
    expect(full.closeBySl).to.equal(false)
    expect(full.notCheckSl).to.equal(false)
  })

  it('§4.2 ticks inside the retry window send nothing', async () => {
    const { bot } = buildBot()
    await tick(bot)
    for (let i = 0; i < 20; i++) {
      await tick(bot)
    }
    expect(bot.sent).to.have.length(1)
  })

  it('§4.3 after the window the stop loss fires again, no restart', async () => {
    const { bot, full } = buildBot()
    await tick(bot)
    await clock.tickAsync(MIN)
    // The quote is back: the venue accepts this one.
    bot.answer = 'accept'
    await tick(bot)
    expect(bot.sent).to.have.length(2)
    expect(bot.sent[1].orderType).to.equal('MARKET')
    // An accepted close is in flight: the latch stays until its fill.
    expect(full.closeBySl).to.equal(true)
  })

  it('§4.3 refusals that keep coming are retried at a bounded, growing rate', async () => {
    const { bot } = buildBot()
    // Two hours of ticks every 10 s against a venue that refuses every time.
    for (let i = 0; i < 720; i++) {
      await tick(bot)
      await clock.tickAsync(9_500)
    }
    // 1 → 2 → 4 → 8 → 15 → 15 … minutes: about 12 sends in 2 h.
    expect(bot.sent.length).to.be.within(10, 13)
  })

  it('§4.4 one warning per run when the free quote cannot pay for the buy-back', async () => {
    const { bot, warnings } = buildBot({ free: 0.29 })
    for (let i = 0; i < 4; i++) {
      await tick(bot)
      await clock.tickAsync(20 * MIN)
    }
    expect(bot.sent.length).to.be.greaterThan(1)
    expect(warnings).to.have.length(1)
    expect(warnings[0]).to.contain('refused to buy back 2 AAA')
    expect(warnings[0]).to.contain('202 USDT')
    expect(warnings[0]).to.contain('0.29 USDT free')
  })

  it('§4.4 no warning when the free quote covers the buy-back', async () => {
    const { bot, warnings } = buildBot({ free: 500 })
    await tick(bot)
    expect(bot.sent).to.have.length(1)
    expect(warnings).to.deep.equal([])
  })

  it('§4.1 a partial multi stop loss (notCheckSl) is released as well', async () => {
    const { bot, full } = buildBot({ multiSl: true })
    await tick(bot)
    expect(bot.sent).to.have.length(1)
    expect(full.notCheckSl).to.equal(false)
    await clock.tickAsync(MIN)
    await tick(bot)
    expect(bot.sent).to.have.length(2)
  })

  it('§4.6 a LONG stop loss is unchanged', async () => {
    const { bot, full, warnings } = buildBot({ long: true })
    await tick(bot)
    expect(bot.sent).to.have.length(1)
    expect(full.closeBySl).to.equal(true)
    expect([...store.keys()].filter((k) => k.startsWith('slc:'))).to.deep.equal(
      [],
    )
    expect(warnings).to.deep.equal([])
  })

  it('§4.6 a futures SHORT stop loss is unchanged', async () => {
    const { bot, full } = buildBot({ futures: true })
    await tick(bot)
    expect(bot.sent).to.have.length(1)
    expect(full.closeBySl).to.equal(true)
    expect([...store.keys()].filter((k) => k.startsWith('slc:'))).to.deep.equal(
      [],
    )
  })
})
