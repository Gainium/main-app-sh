process.env.NODE_ENV = 'testing'

/**
 * Spec 517 §4.1: `stop()` saves a closed grid's final live stats.
 *
 * Drives the real `stop()`, `processFilledStop()` and `updateLiveStats()` off the
 * grid mixin. Only the stats calculation is replaced, by a recorder that can be
 * held open. Run: npx mocha -r ts-node/register src/bot/gridStopFinalLiveStats.spec.ts
 */
import { describe, it, before, beforeEach, after } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import {
  BotMarginTypeEnum,
  BotType,
  ExchangeEnum,
  OrderSideEnum,
  StatusEnum,
  TypeOrderEnum,
} from '../../types'
import { MathHelper } from '../utils/math'
import { botMonitor } from './botMonitor'

const monitor = botMonitor as any
const realCalculate = monitor.calculateGridLiveStats
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms))

let Helper: any
/** What reached the database, in landing order. */
let landed: any[] = []
let calculate: (bot: any) => Promise<void>

const makeBot = (over: any = {}) => {
  class TestBot extends Helper {
    public botId = 'g1'
    public userId = 'u1'
    public botType = BotType.grid
    public pairs = new Set<string>()
    public orders = new Map()
    public timers = 0
    public warnings: string[] = []
    public booked: any[] = []
    public data: any = {
      _id: 'g1',
      userId: 'u1',
      status: 'open',
      exchange: ExchangeEnum.binance,
      symbol: { symbol: 'XUSDT', baseAsset: 'X', quoteAsset: 'USDT' },
      settings: {
        name: 'X',
        pair: 'XUSDT',
        futures: false,
        strategy: 'LONG',
        marginType: BotMarginTypeEnum.inherit,
        leverage: 1,
        budget: 200,
        profitCurrency: 'quote',
      },
      feeBalance: 0,
      initialBalances: { base: 1, quote: 100 },
      currentBalances: { base: 1, quote: 100 },
      initialPrice: 100,
      usdRate: 1,
      position: { side: 'LONG', qty: 0, price: 0 },
      profit: { total: 0, totalUsd: 0, freeTotal: 0, freeTotalUsd: 0 },
      workingShift: [{ start: Date.now() - 86400000 }],
      ...over,
    }
    public transactionDb: any = {
      createData: async (doc: any) => {
        if (this.booked.length) {
          return { status: StatusEnum.notok, reason: 'E11000' }
        }
        this.booked.push(doc)
        return { status: StatusEnum.ok, data: { ...doc, _id: 't1' } }
      },
    }
    get futures() {
      return !!this.data?.settings.futures
    }
    get coinm() {
      return false
    }
    setStatsTimer() {
      this.timers += 1
    }
    shouldProceed() {
      return true
    }
    async getUserFee() {
      return { maker: 0, taker: 0 }
    }
    async getUsdRate() {
      return 1
    }
    async getLatestPrice() {
      return 90
    }
    async afterBotStop() {}
    async cancelAllOrder() {
      return []
    }
    async settleRestingCloses() {}
    async reportCloseCancelRefused() {}
    async unsubscribeFromExchangeInfo() {}
    async unsubscribeFromUserFee() {}
    async unsubscribeFromUser() {}
    async unsubscribeFromLastUsdData() {}
    async unsubscribeFromLastStreamData() {}
    async unsubscribeFromGlobalVars() {}
    async updateData() {}
    trimWorkingShift(s: any) {
      return s
    }
    closeUserStream() {}
    getWorkingTimeNumber() {
      return 0
    }
    stopPriceTimer() {}
    clearRedis() {}
    removeFromRedis() {}
    setToRedis() {}
    sendBotClosed() {}
    saveProfitToDb() {}
    updateProgress() {}
    deleteOrder() {}
    emit() {}
    handleLog() {}
    handleDebug() {}
    handleErrors() {}
    handleWarn(m: string) {
      this.warnings.push(m)
    }
  }
  return new (TestBot as any)()
}

const closingSell = () => ({
  clientOrderId: 'GRID-STOP-1',
  symbol: 'XUSDT',
  baseAsset: 'X',
  quoteAsset: 'USDT',
  side: OrderSideEnum.sell,
  status: 'FILLED',
  typeOrder: TypeOrderEnum.stop,
  price: '90',
  origQty: '1',
  executedQty: '1',
  cummulativeQuoteQty: '90',
  updateTime: Date.now(),
})

describe('spec 517 §4.1: stop() saves the final live stats', () => {
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('./helper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
    monitor.calculateGridLiveStats = ({ bot }: any) => calculate(bot)
  })
  after(() => {
    monitor.calculateGridLiveStats = realCalculate
  })
  beforeEach(() => {
    landed = []
    calculate = async (bot) => {
      landed.push(bot)
    }
  })

  it('writes once, closed, and does not arm the timer again', async () => {
    const bot = makeBot()
    await bot.stop(true)
    await tick()
    expect(landed).to.have.length(1)
    expect(landed[0].status).to.equal('closed')
    expect(landed[0].lastPrice).to.equal(90)
    expect(landed[0].lastUsdRate).to.equal(1)
    expect(landed[0].settings.strategy).to.equal('LONG')
    expect(landed[0].workingShift[0].end).to.be.a('number')
    expect(bot.timers).to.equal(0)
  })

  it('starts no open-state update after it', async () => {
    const bot = makeBot()
    await bot.stop(true)
    await bot.updateLiveStats('g1', Date.now() + 60000)
    await tick()
    expect(landed).to.have.length(1)
    expect(bot.timers).to.equal(0)
  })

  it('an open-state update still running lands first', async () => {
    const bot = makeBot()
    let release: () => void = () => undefined
    const held = new Promise<void>((r) => (release = r))
    calculate = async (b) => {
      if (b.status === 'open') {
        await held
      }
      landed.push(b)
    }
    const running = bot.updateLiveStats('g1', Date.now())
    await tick()
    await bot.stop(true)
    await tick()
    expect(landed, 'final write waits').to.have.length(0)
    release()
    await running
    await tick()
    expect(landed.map((b) => b.status)).to.deep.equal(['open', 'closed'])
    expect(bot.timers, 'the running update does not re-arm').to.equal(0)
  })

  it('an update waiting on the position entry does not write after it', async () => {
    const bot = makeBot({
      settings: { ...makeBot().data.settings, futures: true },
      position: { side: 'LONG', qty: 1, price: 100 },
    })
    let release: () => void = () => undefined
    bot.tpSlEntryPrice = () => null
    bot.tpSlEntryQueue = new Promise<void>((r) => (release = r))
    const running = bot.updateLiveStats('g1', Date.now())
    await tick()
    await bot.stop(true)
    release()
    await running
    await tick()
    expect(landed.map((b) => b.status)).to.deep.equal(['closed'])
    expect(bot.timers).to.equal(0)
  })

  it('uses the balances and profit the close was booked with', async () => {
    const bot = makeBot()
    // As the fill handler does: the booking and a stop at the same time.
    bot.processFilledStop(closingSell())
    bot.stop(true)
    await tick(60)
    const last = landed[landed.length - 1]
    expect(last.status).to.equal('closed')
    expect(last.currentBalances).to.deep.equal({ base: 0, quote: 190 })
    expect(last.profit.totalUsd).to.equal(-10)
    expect(bot.timers).to.equal(0)
  })

  it('keeps the balances in memory as the booking left them', async () => {
    const bot = makeBot()
    await bot.processFilledStop(closingSell())
    await tick()
    expect(bot.data.currentBalances).to.deep.equal({ base: 1, quote: 100 })
  })

  it('a failed write does not fail the stop', async () => {
    const bot = makeBot()
    calculate = async () => {
      throw new Error('no connection')
    }
    await bot.stop(true)
    await tick()
    expect(bot.data.status).to.equal('closed')
    expect(bot.warnings.join()).to.contain('no connection')
  })

  it('a write that never answers does not hold the stop', async () => {
    const bot = makeBot()
    calculate = () => new Promise<void>(() => undefined)
    await bot.stop(true)
    expect(bot.data.status).to.equal('closed')
  })

  it('a grid that never started writes nothing', async () => {
    const bot = makeBot({ initialPrice: 0, workingShift: [] })
    await bot.stop(true)
    await tick()
    expect(landed).to.have.length(0)
  })

  it('starting again resumes the open-state updates', async () => {
    const bot = makeBot()
    await bot.stop(true)
    await tick()
    bot.clearClassProperties(false, true)
    expect(bot.timers).to.equal(1)
    // The status can still read closed while the grid restarts.
    await bot.updateLiveStats('g1', Date.now())
    expect(landed).to.have.length(2)
    expect(bot.timers).to.equal(2)
  })
})
