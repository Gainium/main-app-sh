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
    /** A stop loss moveSL has already moved into profit (slPerc = moveSLValue > 0). */
    movedSl?: boolean
    /** The bot's own stop loss %, from before the move (spec 397). */
    botSlPerc?: string
    /** The deal's SL reference price (its average). */
    avg?: number
    /** `dealCloseConditionSL` (default `tp`, a price stop loss). */
    slCondition?: string
    /** A fixed stop-loss price (`useFixedSLPrices` + `fixedSlPrice`). */
    fixedSl?: number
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
    ...(opts.movedSl ? { moveSlActivated: true, moveSlArmed: false } : {}),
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
    async getUserFee() {
      return { taker: 0, maker: 0 }
    }
    async getDealSlRefPrice() {
      return opts.avg ?? PRICE
    }
    async getAggregatedSettings(deal?: any) {
      return {
        useSl: true,
        dealCloseConditionSL: opts.slCondition ?? 'tp',
        ...(opts.fixedSl !== undefined
          ? { useFixedSLPrices: true, fixedSlPrice: `${opts.fixedSl}` }
          : {}),
        useMultiSl: !!opts.multiSl,
        multiSl: opts.multiSl
          ? [
              { uuid: 'a', target: '-1', amount: '50' },
              { uuid: 'b', target: '-2', amount: '50' },
            ]
          : [],
        useMultiTp: false,
        ...(opts.movedSl ? { moveSL: true, slPerc: '1', moveSLValue: '1' } : {}),
        // The bot-level view (no deal) still carries the pre-move stop loss.
        ...(opts.movedSl && !deal ? { slPerc: opts.botSlPerc } : {}),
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

  const markerSaves = (bot: any) =>
    bot.saves.filter((p: any) => 'slRefusedAt' in p)

  it('§4.7 a refused buy-back persists slRefusedAt with the next attempt time', async () => {
    const { bot, full } = buildBot()
    const t0 = Date.now()
    await tick(bot)
    const saves = markerSaves(bot)
    expect(saves).to.have.length(1)
    expect(saves[0].slRefusedAt.attempt).to.equal(1)
    expect(saves[0].slRefusedAt.at).to.be.at.least(t0)
    expect(saves[0].slRefusedAt.next).to.equal(saves[0].slRefusedAt.at + MIN)
    expect(full.deal.slRefusedAt).to.deep.equal(saves[0].slRefusedAt)
  })

  it('§4.7 a refused retry moves slRefusedAt.next forward', async () => {
    const { bot, full } = buildBot()
    await tick(bot)
    await clock.tickAsync(MIN)
    await tick(bot)
    const saves = markerSaves(bot)
    expect(bot.sent).to.have.length(2)
    expect(saves).to.have.length(2)
    expect(saves[1].slRefusedAt.attempt).to.equal(2)
    expect(saves[1].slRefusedAt.next).to.be.greaterThan(
      saves[0].slRefusedAt.next,
    )
    expect(full.deal.slRefusedAt.attempt).to.equal(2)
  })

  it('§4.7 an accepted stop-loss close clears slRefusedAt', async () => {
    const { bot, full } = buildBot()
    await tick(bot)
    await clock.tickAsync(MIN)
    bot.answer = 'accept'
    await tick(bot)
    const saves = markerSaves(bot)
    expect(saves).to.have.length(2)
    expect(saves[1].slRefusedAt).to.equal(undefined)
    expect(full.deal.slRefusedAt).to.equal(undefined)
  })

  it('§4.7 a LONG stop loss never writes slRefusedAt', async () => {
    const { bot } = buildBot({ long: true })
    await tick(bot)
    expect(markerSaves(bot)).to.deep.equal([])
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

/**
 * Spec 397. The moved level is SL_LEVEL (100), +1.5% into profit for a short
 * averaged at AVG; the bot's own stop loss is -10%, so 10% past AVG. These
 * mirror the reported deal: a short whose moved stop was refused, then the
 * price ran to +6.8% past its average.
 */
const AVG = SL_LEVEL / 0.985
const ORIGINAL_SHORT = AVG * 1.1
const AVG_LONG = SL_LEVEL / 1.015
const ORIGINAL_LONG = AVG_LONG * 0.9

describe('a refused stop loss that moveSL moved into profit (spec 397)', () => {
  let clock: sinon.SinonFakeTimers

  before(function () {
    this.timeout(240000)
    Dca = Dca ?? createRequire(__filename)('./dcaHelper').default(FakeBase)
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

  const tick = async (bot: any) => {
    await bot.checkDealsStopLoss(BOT_ID, PAIR)
    for (let i = 0; i < 50; i++) {
      await clock.tickAsync(10)
    }
  }
  const markerSaves = (bot: any) =>
    bot.saves.filter((p: any) => 'slRefusedAt' in p)
  /** Safe side of the level, then a real crossing that the venue refuses. */
  const crossAndRefuse = async (
    botSlPerc: string | null = '-10',
    slCondition?: string,
    fixedSl?: number,
  ) => {
    const built = buildBot({
      movedSl: true,
      botSlPerc: botSlPerc ?? undefined,
      avg: AVG,
      slCondition,
      fixedSl,
    })
    built.bot.price = SL_LEVEL - 1
    await tick(built.bot)
    expect(built.full.deal.moveSlArmed).to.equal(true)
    built.bot.price = PRICE
    await tick(built.bot)
    expect(built.bot.sent).to.have.length(1)
    expect(built.full.deal.slRefusedAt.attempt).to.equal(1)
    expect(built.full.deal.moveSlArmed).to.equal(false)
    return built
  }

  it('§2.1 SHORT: crossing, refusal, price runs to +6.8%: no close; to +10%: closes at the original stop loss', async () => {
    const { bot, full } = await crossAndRefuse()
    bot.price = AVG * 1.068
    for (let i = 0; i < 6; i++) {
      await clock.tickAsync(15 * MIN)
      await tick(bot)
    }
    expect(bot.sent).to.have.length(1)
    expect(full.deal.slRefusedAt).to.not.equal(undefined)
    bot.price = AVG * 1.1001
    bot.answer = 'accept'
    await tick(bot)
    expect(bot.sent).to.have.length(2)
    expect(bot.sent[1].side).to.equal('BUY')
    expect(full.closeBySl).to.equal(true)
    expect(
      bot.logs.some((l: string) =>
        l.includes(`stop loss from before the move ${ORIGINAL_SHORT}`),
      ),
    ).to.equal(true)
  })

  it('§2.1 the original stop loss refused again keeps retrying at that level', async () => {
    const { bot, full } = await crossAndRefuse()
    bot.price = AVG * 1.12
    await clock.tickAsync(MIN)
    await tick(bot)
    expect(bot.sent).to.have.length(2)
    expect(full.deal.slRefusedAt.attempt).to.equal(2)
    await clock.tickAsync(2 * MIN)
    await tick(bot)
    expect(bot.sent).to.have.length(3)
  })

  it('§2.2 a price back on the safe side clears slRefusedAt and re-arms; the next crossing fires', async () => {
    const { bot, full } = await crossAndRefuse()
    bot.price = SL_LEVEL - 1
    await tick(bot)
    expect(full.deal.moveSlArmed).to.equal(true)
    expect(full.deal.slRefusedAt).to.equal(undefined)
    const clear = markerSaves(bot).pop()
    expect(clear).to.deep.equal({ moveSlArmed: true, slRefusedAt: undefined })
    await clock.tickAsync(MIN)
    bot.price = PRICE
    await tick(bot)
    expect(bot.sent).to.have.length(2)
  })

  it('§2.3 a refused moved stop still at its level keeps retrying: a crossing inside the window fires when it opens', async () => {
    const { bot, full } = await crossAndRefuse()
    bot.price = SL_LEVEL - 1
    await tick(bot)
    // Crossing again inside the 1-minute window: held, not used up.
    bot.price = PRICE
    await tick(bot)
    expect(bot.sent).to.have.length(1)
    expect(full.deal.moveSlArmed).to.equal(true)
    await clock.tickAsync(MIN)
    await tick(bot)
    expect(bot.sent).to.have.length(2)
  })

  it('§2.1 a deal already stuck that way (marker set, disarmed, price past) waits for the original stop loss', async () => {
    const { bot, full } = buildBot({ movedSl: true, botSlPerc: '-10', avg: AVG })
    // As the worker reloads it: refused long ago, moveSlArmed false, past.
    full.deal.slRefusedAt = { at: 1, next: 2, attempt: 3 }
    bot.price = AVG * 1.068
    await tick(bot)
    expect(bot.sent).to.deep.equal([])
    bot.price = AVG * 1.1001
    await tick(bot)
    expect(bot.sent).to.have.length(1)
  })

  it('§2.4 no usable original stop loss: the refused moved stop does not fire past its level', async () => {
    const { bot } = await crossAndRefuse(null)
    bot.price = AVG * 1.5
    for (let i = 0; i < 4; i++) {
      await clock.tickAsync(15 * MIN)
      await tick(bot)
    }
    expect(bot.sent).to.have.length(1)
  })

  it('§2.5 LONG mirror: a refused moved stop waits for the original stop loss below', async () => {
    const { bot, full } = buildBot({
      long: true,
      movedSl: true,
      botSlPerc: '-10',
      avg: AVG_LONG,
    })
    // A long's moved stop refused (e.g. a close that did not fill, spec 377).
    full.deal.slRefusedAt = { at: 1, next: 2, attempt: 1 }
    bot.price = AVG_LONG * 0.932
    for (let i = 0; i < 3; i++) {
      await clock.tickAsync(15 * MIN)
      await tick(bot)
    }
    expect(bot.sent).to.deep.equal([])
    bot.price = AVG_LONG * 0.8999
    await tick(bot)
    expect(bot.sent).to.have.length(1)
    expect(bot.sent[0].side).to.equal('SELL')
    expect(
      bot.logs.some((l: string) =>
        l.includes(`stop loss from before the move ${ORIGINAL_LONG}`),
      ),
    ).to.equal(true)
  })

  it('§2.5 LONG mirror: back above the level clears the refusal and re-arms', async () => {
    const { bot, full } = buildBot({
      long: true,
      movedSl: true,
      botSlPerc: '-10',
      avg: AVG_LONG,
    })
    full.deal.slRefusedAt = { at: 1, next: 2, attempt: 1 }
    bot.price = SL_LEVEL + 1
    await tick(bot)
    expect(full.deal.slRefusedAt).to.equal(undefined)
    expect(full.deal.moveSlArmed).to.equal(true)
    bot.price = SL_LEVEL - 1
    await tick(bot)
    expect(bot.sent).to.have.length(1)
  })

  it('§2.7 SHORT webhook stop loss: refusal, then the price runs past slPerc: no close', async () => {
    const { bot, full } = await crossAndRefuse('-10', 'webhook')
    bot.answer = 'accept'
    bot.price = AVG * 1.12
    for (let i = 0; i < 4; i++) {
      await clock.tickAsync(15 * MIN)
      await tick(bot)
    }
    expect(bot.sent).to.have.length(1)
    expect(full.closeBySl).to.equal(false)
  })

  it('§2.7 SHORT webhook stop loss: back on the safe side re-arms; the next crossing fires the moved stop', async () => {
    const { bot, full } = await crossAndRefuse('-10', 'webhook')
    bot.price = SL_LEVEL - 1
    await tick(bot)
    expect(full.deal.slRefusedAt).to.equal(undefined)
    expect(full.deal.moveSlArmed).to.equal(true)
    await clock.tickAsync(MIN)
    bot.price = PRICE
    await tick(bot)
    expect(bot.sent).to.have.length(2)
  })

  it('§2.7 LONG webhook stop loss: refusal, then the price runs past slPerc: no close', async () => {
    const { bot, full } = buildBot({
      long: true,
      movedSl: true,
      botSlPerc: '-10',
      avg: AVG_LONG,
      slCondition: 'webhook',
    })
    bot.answer = 'accept'
    full.deal.slRefusedAt = { at: 1, next: 2, attempt: 1 }
    bot.price = AVG_LONG * 0.88
    for (let i = 0; i < 4; i++) {
      await clock.tickAsync(15 * MIN)
      await tick(bot)
    }
    expect(bot.sent).to.deep.equal([])
    expect(full.closeBySl).to.equal(false)
  })

  it('§2.8 SHORT fixed stop-loss price: the fallback is fixedSlPrice, not slPerc', async () => {
    const fixed = AVG * 1.05
    const { bot, full } = await crossAndRefuse('-10', undefined, fixed)
    bot.price = AVG * 1.04
    for (let i = 0; i < 4; i++) {
      await clock.tickAsync(15 * MIN)
      await tick(bot)
    }
    expect(bot.sent).to.have.length(1)
    bot.price = AVG * 1.0501
    bot.answer = 'accept'
    await tick(bot)
    expect(bot.sent).to.have.length(2)
    expect(full.closeBySl).to.equal(true)
    expect(
      bot.logs.some((l: string) =>
        l.includes(`stop loss from before the move ${fixed}`),
      ),
    ).to.equal(true)
  })

  it('§2.8 LONG fixed stop-loss price: the fallback is fixedSlPrice, not slPerc', async () => {
    const fixed = AVG_LONG * 0.95
    const { bot, full } = buildBot({
      long: true,
      movedSl: true,
      botSlPerc: '-10',
      avg: AVG_LONG,
      fixedSl: fixed,
    })
    full.deal.slRefusedAt = { at: 1, next: 2, attempt: 1 }
    bot.answer = 'accept'
    bot.price = AVG_LONG * 0.96
    await clock.tickAsync(15 * MIN)
    await tick(bot)
    expect(bot.sent).to.deep.equal([])
    bot.price = AVG_LONG * 0.9499
    await tick(bot)
    expect(bot.sent).to.have.length(1)
    expect(bot.sent[0].side).to.equal('SELL')
  })

  it('§2.8 a fixed stop-loss price not further on the loss side than the moved level gives no fallback', async () => {
    const { bot } = await crossAndRefuse('-10', undefined, SL_LEVEL * 0.99)
    bot.answer = 'accept'
    bot.price = AVG * 1.5
    for (let i = 0; i < 4; i++) {
      await clock.tickAsync(15 * MIN)
      await tick(bot)
    }
    expect(bot.sent).to.have.length(1)
  })

  it('#450 kept: a moved stop never seen on its safe side does not fire with the price already past it', async () => {
    const { bot, full } = buildBot({ movedSl: true })
    for (let i = 0; i < 5; i++) {
      await tick(bot)
      await clock.tickAsync(5 * MIN)
    }
    expect(bot.sent).to.deep.equal([])
    expect(full.deal.moveSlArmed).to.equal(false)
  })

  it('#450 kept: once the level moves after a refusal, the new level needs its own crossing', async () => {
    const { bot, full } = await crossAndRefuse()
    // The real level move: it drops the arming and the refusal of the old level.
    bot.setDealForStopLoss = async () => {}
    bot.checkDealsPriceExtremum = () => {}
    await bot.triggerMoveSl(DEAL_ID, 0, PRICE)
    expect(full.deal.moveSlArmed).to.equal(false)
    expect(full.deal.slRefusedAt).to.equal(undefined)
    const moveSave = bot.saves[bot.saves.length - 1]
    expect(moveSave).to.have.property('slRefusedAt', undefined)
    await clock.tickAsync(MIN)
    await tick(bot)
    expect(bot.sent).to.have.length(1)
    bot.price = SL_LEVEL - 1
    await tick(bot)
    bot.price = PRICE
    await tick(bot)
    expect(bot.sent).to.have.length(2)
  })
})

describe('a deal saved as closed carries no pending stop-loss retry (spec 375 §4.7)', () => {
  before(function () {
    this.timeout(240000)
    Dca = Dca ?? createRequire(__filename)('./dcaHelper').default(FakeBase)
  })

  const build = (slRefusedAt?: any) => {
    const full: any = {
      deal: {
        _id: DEAL_ID,
        botId: BOT_ID,
        status: DCADealStatusEnum.open,
        ...(slRefusedAt ? { slRefusedAt } : {}),
      },
    }
    const writes: any[] = []
    class SaveBot extends Dca {
      deals = new Map([[DEAL_ID, full]])
      dealsDb = {
        updateData: async (_q: any, u: any) => {
          writes.push(u)
          return { status: 'OK' }
        },
      }
      getDeal(id: string) {
        return this.deals.get(id)
      }
      setDeal(d: any) {
        this.deals.set(d.deal._id, d)
      }
      emit() {}
    }
    const bot = new (SaveBot as any)(BOT_ID, ExchangeEnum.binance, false)
    return { bot, full, writes }
  }

  it('clears slRefusedAt when the deal closes', async () => {
    const marker = { at: 1, next: 2, attempt: 1 }
    const { bot, full, writes } = build(marker)
    await bot.saveDeal(full, { status: DCADealStatusEnum.closed })
    expect(writes).to.have.length(1)
    // Mongoose drops `undefined` from `$set`: the clear must be an `$unset`.
    expect(writes[0].$set).to.not.have.property('slRefusedAt')
    expect(writes[0].$unset).to.deep.equal({ slRefusedAt: 1 })
    expect(writes[0].$set.status).to.equal(DCADealStatusEnum.closed)
    expect(bot.getDeal(DEAL_ID).deal.slRefusedAt).to.equal(undefined)
  })

  it('an explicit clear is written as $unset', async () => {
    const { bot, full, writes } = build({ at: 1, next: 2, attempt: 1 })
    await bot.saveDeal(full, { slRefusedAt: undefined }, false)
    expect(writes[0].$unset).to.deep.equal({ slRefusedAt: 1 })
    expect(writes[0].$set).to.not.have.property('slRefusedAt')
  })

  it('leaves a deal without the marker untouched', async () => {
    const { bot, full, writes } = build()
    await bot.saveDeal(full, { status: DCADealStatusEnum.closed })
    expect(writes[0].$set).to.not.have.property('slRefusedAt')
    expect(writes[0]).to.not.have.property('$unset')
  })

  it('keeps the marker on a save that does not close the deal', async () => {
    const marker = { at: 1, next: 2, attempt: 1 }
    const { bot, full, writes } = build(marker)
    await bot.saveDeal(full, { lastPrice: 5 })
    expect(writes[0].$set).to.not.have.property('slRefusedAt')
    expect(writes[0]).to.not.have.property('$unset')
    expect(bot.getDeal(DEAL_ID).deal.slRefusedAt).to.deep.equal(marker)
  })
})
