process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec `328.single-tp-market-close-latch`.
 *
 * A single-target take profit closes at MARKET: when the price reaches the
 * level, `checkTPLevel` sets `closeByTp` and calls `closeDealById`. When the
 * venue refuses that close (a spot short whose account is short of the quote
 * asset: "Account has insufficient balance for requested action."), nothing
 * on the way back released `closeByTp`, so every later tick stopped at the
 * `already closing by TP` guard and the close was only tried again after a
 * worker restart, even once the balance was back.
 *
 * Drives the REAL `checkTPLevel` and the REAL `closeDealById` off the
 * dcaHelper mixin. Nothing opens a connection: the venue send is answered
 * here, Redis is an in-memory map, the clock is faked.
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
  TypeOrderEnum,
} from '../../types'

const BOT_ID = '000000000000000000000b28'
const DEAL_ID = '000000000000000000000d28'
const PAIR = 'AAAUSDT'
const TP_LEVEL = 100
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
  userId = '000000000000000000000428'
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
    exchangeUUID: 'uuid-328',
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

const buildBot = () => {
  const deal: any = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: DCADealStatusEnum.open,
    symbol: { symbol: PAIR, baseAsset: 'AAA', quoteAsset: 'USDT' },
    lastPrice: TP_LEVEL,
    settings: {},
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
    // The mixin's own `isLong = true` field wins over FakeBase's; a short.
    isLong = false
    sent: any[] = []
    logs: string[] = []
    allowedMethods = new Set(['checkTPLevel'])
    dealsForTPLevelCheck = new Map([[DEAL_ID, TP_LEVEL]])
    getDeal(id: string) {
      return id === DEAL_ID ? full : undefined
    }
    saveDeal() {
      return Promise.resolve()
    }
    async getAggregatedSettings() {
      return { useMultiTp: false }
    }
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
    getOrdersByStatusAndDealId() {
      return []
    }
    async prepareComboCloseAfterSweep() {
      return {
        qty: 1,
        price: TP_LEVEL,
        side: 'BUY',
        type: TypeOrderEnum.dealTP,
        newClientOrderId: `D-TP-328-${this.sent.length}`,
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
  return { bot, full }
}

describe('a refused single-TP market close is retried without a restart (spec 328)', () => {
  let clock: sinon.SinonFakeTimers

  before(function () {
    this.timeout(240000)
    Dca = createRequire(__filename)('./dcaHelper').default(FakeBase)
  })
  beforeEach(() => {
    useStore()
    clock = sinon.useFakeTimers({
      now: Date.UTC(2026, 11, 1, 14, 27, 0),
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'Date'],
    })
  })
  afterEach(() => {
    clock.restore()
    ;(RedisClient as any).getInstance = previousGetInstance
  })

  /**
   * `closeDealById` sleeps 100 ms before it sends, and registers that timer
   * only after several awaits: step the fake clock until the call settles.
   */
  const settle = async (p: Promise<unknown>) => {
    let done = false
    p.then(
      () => (done = true),
      () => (done = true),
    )
    for (let i = 0; i < 100 && !done; i++) {
      await clock.tickAsync(10)
    }
    expect(done, 'call did not settle').to.equal(true)
    await p
  }

  /** One price tick past the short's TP level. */
  const tick = async (bot: any) => {
    await settle(bot.checkTPLevel(BOT_ID, TP_LEVEL - 1, PAIR))
  }

  it('§3.1 a refused close does not leave closeByTp latched', async () => {
    const { bot, full } = buildBot()
    await tick(bot)
    expect(bot.sent).to.have.length(1)
    expect(bot.sent[0].orderType).to.equal('MARKET')
    expect(full.closeByTp).to.equal(false)
    expect(full.deal.status).to.equal(DCADealStatusEnum.open)
  })

  it('§3.2 the next tick inside the cooldown sends nothing', async () => {
    const { bot } = buildBot()
    await tick(bot)
    for (let i = 0; i < 20; i++) {
      await tick(bot)
    }
    expect(bot.sent).to.have.length(1)
  })

  it('§3.3 after the cooldown a new dealTP attempt goes out, no restart', async () => {
    const { bot, full } = buildBot()
    await tick(bot)
    await clock.tickAsync(MIN)
    // Funds are back: the venue accepts this one.
    bot.answer = 'accept'
    await tick(bot)
    expect(bot.sent).to.have.length(2)
    expect(bot.sent[1].type).to.equal(TypeOrderEnum.dealTP)
    // An accepted close is in flight: the latch stays until its fill.
    expect(full.closeByTp).to.equal(true)
  })

  it('§3.4 refusals that keep coming are retried at a bounded, growing rate', async () => {
    const { bot } = buildBot()
    // Two hours of ticks every 10 s against a venue that refuses every time.
    for (let i = 0; i < 720; i++) {
      await tick(bot)
      await clock.tickAsync(9_800)
    }
    // 1 → 2 → 4 → 8 → 15 → 15 … minutes: 12 sends in 2 h, never one a tick.
    expect(bot.sent.length).to.be.within(10, 13)
  })

  it('spec 353 §2: refusals minutes apart still climb the ladder to the 15 min cap', async () => {
    const { bot } = buildBot()
    // The price reaches the TP level once every 6 min (between visits it sits
    // away from it, so no tick runs): 4 h of visits against a venue that
    // refuses every time. Production saw exactly this shape: gaps of 2–8 min,
    // and every send logged as attempt 1 because the counter had expired.
    const attempts: number[] = []
    for (let i = 0; i < 40; i++) {
      const before = bot.logs.length
      await tick(bot)
      for (const l of bot.logs.slice(before)) {
        const m = /^Deal \S+ TP level .*\(attempt (\d+)\)/.exec(l)
        if (m) attempts.push(Number(m[1]))
      }
      await clock.tickAsync(6 * MIN)
    }
    // Every recorded refusal escalates the one before it.
    expect(attempts.slice(0, 5)).to.deep.equal([1, 2, 3, 4, 5])
    attempts.forEach((a, i) => expect(a).to.equal(i + 1))
    // Once at the cap, 15 min windows let one 6-min visit in three through:
    // 1+2+4+8 min climb, then ~15–18 min apart — not one send per visit.
    expect(bot.sent.length).to.be.within(14, 18)
    expect(bot.sent.length).to.equal(attempts.length)
  })

  it('§3.5 a close not started by the TP level check leaves the backoff alone', async () => {
    const { bot, full } = buildBot()
    await settle(bot.closeDealById(
      BOT_ID,
      DEAL_ID,
      CloseDCATypeEnum.closeByMarket,
      undefined,
      undefined,
      undefined,
      false,
      undefined,
      undefined,
      false,
      DCACloseTriggerEnum.manual,
    ))
    expect(bot.sent).to.have.length(1)
    expect([...store.keys()].filter((k) => k.startsWith('tpc:'))).to.deep.equal(
      [],
    )
    expect(full.closeByTp).to.equal(false)
  })
})
