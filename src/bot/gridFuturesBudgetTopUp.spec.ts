process.env.NODE_ENV = 'testing'

/**
 * Spec 379. A running LONG/SHORT futures grid whose budget is raised re-sizes
 * its levels. Its reduce-side levels (a long grid's SELLs, a short grid's
 * BUYs) are reduce-only, so they can only fill against the position. The
 * opening swap must buy the part of those levels the position does not cover;
 * before, it ran only when the position was exactly zero, so a budget raise
 * left the larger reduce-side levels without position behind them.
 *
 * Drives the real `swapAssets()` of the helper mixin. `getQtyToSwap()` (the
 * reduce-side ladder, unchanged by this spec) is stubbed to a fixed figure.
 *
 * Run: `npm test` (mocha) from core/, or just this file:
 *   NODE_ENV=testing npx mocha -r ts-node/register src/bot/gridFuturesBudgetTopUp.spec.ts
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import {
  BuyTypeEnum,
  ExchangeEnum,
  OrderSideEnum,
  PositionSide,
  StrategyEnum,
} from '../../types'
import { MathHelper } from '../utils/math'
import { createRequire } from 'module'

let Helper: any

const PRICE = 0.22

const makeBot = (opts: {
  required: number
  position: { side: PositionSide; qty: number }
  futuresStrategy?: 'LONG' | 'SHORT' | 'NEUTRAL'
  futures?: boolean
  swapType?: BuyTypeEnum
  swapOrderQty?: number
  restart?: boolean
  /** the stored USDT row; default: 1000 free, one pool */
  balance?: Record<string, unknown>
}) => {
  class TestBot extends Helper {
    public errors: string[] = []
    public sent: any[] = []
    public limitOrdersCalls = 0
    public botId = 'test-grid-bot'
    public userId = 'test-user'
    public math = new MathHelper()
    public data: any = {
      _id: 'test-grid-bot',
      exchange: ExchangeEnum.bybitUsdm,
      exchangeUUID: 'uuid',
      symbol: { symbol: 'ABCUSDT', baseAsset: 'ABC', quoteAsset: 'USDT' },
      initialPrice: PRICE,
      workingShift: [{ start: 1 }],
      settings: {
        pair: 'ABCUSDT',
        futures: opts.futures ?? true,
        coinm: false,
        leverage: 75,
        strategy: StrategyEnum.long,
        futuresStrategy: opts.futuresStrategy ?? 'LONG',
        levels: 49,
        feeOrder: false,
      },
      position: { ...opts.position, price: PRICE },
    }
    noteCollateralFunded() {}
    get futures() {
      return !!this.data?.settings.futures
    }
    get coinm() {
      return false
    }
    get hedge() {
      return false
    }
    get currentLeverage() {
      return 75
    }
    baseAssetPrecision() {
      return 0
    }
    async getQtyToSwap() {
      return opts.required
    }
    async getExchangeInfo() {
      return {
        pair: 'ABCUSDT',
        priceAssetPrecision: 4,
        baseAsset: { minAmount: 1, step: 1, name: 'ABC' },
        quoteAsset: { minAmount: 5, step: 0.0001, name: 'USDT' },
      }
    }
    async getUserFee() {
      return { maker: 0.0002, taker: 0.00055 }
    }
    async getLatestPrice() {
      return PRICE
    }
    async checkAssets() {
      return new Map([['USDT', opts.balance ?? { free: 1000, locked: 0 }]])
    }
    async sendOrderToExchange(o: any) {
      this.sent.push(o)
      return null
    }
    async limitOrders() {
      this.limitOrdersCalls += 1
    }
    async pooledMarginOrKeep(_a: string, available: number) {
      return available
    }
    async checkOrders() {}
    async clearAllOrderQuarantine() {}
    async runAfterLoading() {}
    generateInitialBalances() {}
    getOrdersByStatusAndDealId() {
      return []
    }
    getOrderId(prefix: string) {
      return prefix
    }
    async handleErrors(e: any) {
      this.errors.push(typeof e === 'string' ? e : e?.message)
    }
    sendEndProcess() {}
    updateProgress() {}
    updateData() {}
    emit() {}
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  const bot = new (TestBot as any)()
  bot.exchange = {}
  bot.restart = opts.restart ?? false
  bot.swapType = opts.swapType ?? BuyTypeEnum.proceed
  bot.swapOrderQty = opts.swapOrderQty ?? 0
  bot.swapAssetsStarted = false
  return bot
}

describe('spec 379: a futures grid budget raise buys the position its reduce-side levels need', () => {
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('./helper').default(
      class {
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  it('§4.1 tops up a LONG grid by the shortfall after a budget raise (dialog sends proceed)', async function () {
    this.timeout(20000)
    const bot = makeBot({
      required: 102,
      position: { side: PositionSide.LONG, qty: 31 },
    })
    await bot.swapAssets()
    expect(bot.sent).to.have.length(1)
    expect(bot.sent[0].side).to.equal(OrderSideEnum.buy)
    expect(+bot.sent[0].origQty).to.equal(71)
    expect(bot.errors).to.deep.equal([])
  })

  it('§4.1 tops up a SHORT grid with a SELL', async function () {
    this.timeout(20000)
    const bot = makeBot({
      required: 50,
      position: { side: PositionSide.SHORT, qty: 20 },
      futuresStrategy: 'SHORT',
    })
    await bot.swapAssets()
    expect(bot.sent).to.have.length(1)
    expect(bot.sent[0].side).to.equal(OrderSideEnum.sell)
    expect(+bot.sent[0].origQty).to.equal(30)
  })

  it('spec 520 §3.3: names the wallet that holds the money when the traded one is empty', async function () {
    this.timeout(20000)
    const balance = (main: number, xyz: number) => ({
      asset: 'USDT',
      free: main + xyz,
      locked: 0,
      wallets: [
        { wallet: '', free: main, locked: 0 },
        { wallet: 'xyz', free: xyz, locked: 0 },
      ],
    })
    const run = async (row: Record<string, unknown>) => {
      const bot = makeBot({
        required: 102,
        position: { side: PositionSide.LONG, qty: 31 },
        balance: row,
      })
      await bot.swapAssets()
      return bot
    }
    const refused = await run(balance(0, 1000))
    expect(refused.errors).to.have.length(1)
    expect(refused.errors[0]).to.include('1000 USDT is in the xyz wallet')
    expect((await run(balance(1000, 0))).errors).to.deep.equal([])
  })

  it('§4.2 places no swap when the position covers the ladder, and runs limitOrders', async () => {
    const bot = makeBot({
      required: 30,
      position: { side: PositionSide.LONG, qty: 31 },
    })
    await bot.swapAssets()
    expect(bot.sent).to.have.length(0)
    expect(bot.limitOrdersCalls).to.equal(1)
  })

  it('§4.2 a held position does not buy a remainder below the venue minimum up to the minimum', async () => {
    const bot = makeBot({
      required: 32,
      position: { side: PositionSide.LONG, qty: 31 },
    })
    await bot.swapAssets()
    expect(bot.sent).to.have.length(0)
    expect(bot.limitOrdersCalls).to.equal(1)
  })

  it('§4.3 a first start on a flat position swaps the whole ladder, as before', async function () {
    this.timeout(20000)
    const bot = makeBot({
      required: 102,
      position: { side: PositionSide.LONG, qty: 0 },
    })
    await bot.swapAssets()
    expect(bot.sent).to.have.length(1)
    expect(+bot.sent[0].origQty).to.equal(102)
  })

  it('§4.4 a service restart and a NEUTRAL grid never swap', async () => {
    const restart = makeBot({
      required: 102,
      position: { side: PositionSide.LONG, qty: 31 },
      restart: true,
    })
    await restart.swapAssets()
    expect(restart.sent).to.have.length(0)

    const neutral = makeBot({
      required: 102,
      position: { side: PositionSide.LONG, qty: 0 },
      futuresStrategy: 'NEUTRAL',
    })
    await neutral.swapAssets()
    expect(neutral.sent).to.have.length(0)
  })

  it('§4.4 spot keeps honouring proceed', async () => {
    const bot = makeBot({
      required: 102,
      position: { side: PositionSide.LONG, qty: 0 },
      futures: false,
    })
    await bot.swapAssets()
    expect(bot.sent).to.have.length(0)
    expect(bot.limitOrdersCalls).to.equal(1)
  })
})
