process.env.NODE_ENV = 'testing'

/**
 * A DCA order that fills while its burst is still being sent must be covered
 * by the take profit sent at the end of that burst.
 *
 * Drives the real `placeOrdersHoldingDealLock` and the real `getTPOrder` off
 * the DCA helper over a fake base. Fixture ids are synthetic.
 *
 * Enforces specs/466 §1.1 and §1.3. Run: `npm test` (mocha).
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import {
  BotStatusEnum,
  DCADealStatusEnum,
  ExchangeEnum,
  OrderSideEnum,
  TypeOrderEnum,
} from '../../../types'
import { MathHelper } from '../../utils/math'

const DEAL_ID = '000000000000000000000dd6'
const BOT_ID = '000000000000000000000bd6'
const SYMBOL = 'ABCUSDT'
const BO = 'D-BO-resize00000000000000000466'
const RO = 'D-RO-resize00000000000000000466'
const TP = 'D-TP-resize00000000000000000466'

type Opts = {
  /** Futures short unless said otherwise. */
  spotLong?: boolean
  /** When the DCA order fills. */
  fill?: 'burst' | 'queued' | 'partCanceled'
  multiTp?: boolean
  combo?: boolean
  tpQty?: number
}

const loadModule = createRequire(__filename)
let Helper: any

class FakeBase {
  constructor(..._a: any[]) {}
}

const buildBot = (o: Opts) => {
  const long = !!o.spotLong
  const entry = long ? 'BUY' : 'SELL'
  const settings: any = {
    type: 'regular',
    pair: [SYMBOL],
    useTp: true,
    useMultiTp: !!o.multiTp,
    useMultiSl: false,
    trailingTp: false,
    dealCloseCondition: 'tp',
    dealCloseConditionSL: 'tp',
    multiTp: [],
    tpPerc: '0.3',
    slPerc: '3',
    baseOrderSize: '1',
    orderSizeType: 'base',
    indicators: [],
  }
  const row = (
    id: string,
    typeOrder: any,
    status: string,
    executed: number,
  ) => ({
    symbol: SYMBOL,
    clientOrderId: id,
    orderId: `venue-${id}`,
    dealId: DEAL_ID,
    typeOrder,
    type: 'LIMIT',
    side: entry,
    price: '100',
    origPrice: '100',
    origQty: '1',
    executedQty: `${executed}`,
    status,
    updateTime: 1,
  })
  const deal: any = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: DCADealStatusEnum.open,
    symbol: { symbol: SYMBOL, baseAsset: 'ABC', quoteAsset: 'USDT' },
    settings: { avgPrice: 0 },
    size: 1,
    tpSlTargetFilled: [],
    tpHistory: [],
    reduceFunds: [],
    funds: [],
    flags: [],
    lastPrice: 100,
    avgPrice: 100,
    initialPrice: 100,
    currentBalances: long ? { base: 1, quote: 100 } : { base: 0, quote: 100 },
    initialBalances: long ? { base: 0, quote: 200 } : { base: 1, quote: 0 },
  }
  const full = {
    deal,
    initialOrders: [],
    currentOrders: [],
    closeBySl: false,
    closeByTp: false,
  }
  class TestBot extends Helper {
    math = new MathHelper()
    botId = BOT_ID
    userId = 'user'
    botType = o.combo ? 'combo' : 'dca'
    hyperliquid = false
    futures = !long
    coinm = false
    hedge = false
    isLong = long
    combo = !!o.combo
    kucoinSpot = false
    zeroFee = false
    isBitget = false
    tpAr = false
    slAr = false
    scaleAr = false
    data: any = {
      status: BotStatusEnum.open,
      settings,
      exchange: long ? ExchangeEnum.bybit : ExchangeEnum.bybitUsdm,
      flags: [],
      paperContext: false,
    }
    sent: { id: string; qty: number; price: number }[] = []
    logs: string[] = []
    sizings = 0
    exchange: any = {}
    orders = new Map<string, any>([
      [BO, row(BO, TypeOrderEnum.dealStart, 'FILLED', 1)],
    ])
    reissuedClientOrderIds = new Map<string, string>()
    stopList = new Set<string>()
    pendingClose = new Set<string>()
    allowToPlaceOrders = new Map()
    ordersInBetweenUpdates = new Set<string>()
    dealUpdateOrders = new Map()
    shouldProceed() {
      return true
    }
    getDeal(id?: string) {
      return id === DEAL_ID ? full : undefined
    }
    getOrdersByStatusAndDealId(q: any) {
      const want = q.defaultStatuses
        ? ['NEW', 'PARTIALLY_FILLED']
        : q.status
          ? [q.status].flat()
          : undefined
      return [...this.orders.values()].filter(
        (r) => !want || want.includes(r.status),
      )
    }
    getOrderFromMap(id: string) {
      return this.orders.get(id)
    }
    getOrderId(prefix: string) {
      return `${prefix}-fresh`
    }
    async getTPOrder(...a: any[]) {
      this.sizings++
      return super.getTPOrder(...a)
    }
    async getExchangeInfo() {
      return {
        pair: SYMBOL,
        baseAsset: {
          name: 'ABC',
          minAmount: long ? 0.001 : 1,
          step: long ? 0.001 : 1,
        },
        quoteAsset: { name: 'USDT', minAmount: 0 },
        priceAssetPrecision: 2,
      }
    }
    async baseAssetPrecision() {
      return long ? 3 : 0
    }
    async getAggregatedSettings() {
      return settings
    }
    async getUserFee() {
      return { maker: 0.001, taker: 0.001 }
    }
    async getUsdRate() {
      return 1
    }
    async getLatestPrice() {
      return 100
    }
    async profitBase() {
      return false
    }
    getPendingReduceFunds() {
      return { base: 0, quote: 0 }
    }
    standingConditionLatch = { clear() {} }
    async findOpposingDealHolder() {
      return undefined
    }
    getLastStreamData() {
      return undefined
    }
    batchablePlacements() {
      return []
    }
    currentDealFeeIsThirdAssetOnly() {
      return false
    }
    async sendGridToExchange(g: any) {
      this.sent.push({ id: g.newClientOrderId, qty: g.qty, price: g.price })
      const isRo = g.type === TypeOrderEnum.dealRegular
      const placed: any = {
        ...row(g.newClientOrderId, g.type, 'NEW', 0),
        side: g.side,
        price: `${g.price}`,
        origQty: `${g.qty}`,
      }
      this.orders.set(g.newClientOrderId, placed)
      // The stream reports the fill while the burst is still being sent.
      if (isRo && o.fill === 'burst') {
        this.orders.set(g.newClientOrderId, {
          ...placed,
          status: 'FILLED',
          executedQty: '1',
        })
      }
      if (isRo && o.fill === 'partCanceled') {
        this.orders.set(g.newClientOrderId, {
          ...placed,
          status: 'CANCELED',
          executedQty: '0.5',
        })
      }
      return placed
    }
    processFilledOrder() {}
    async primeCancelBatch() {}
    clearCancelBatch() {}
    async cancelOrderOnExchange() {}
    handleLog(m: string) {
      this.logs.push(m)
    }
    handleDebug(m: string) {
      this.logs.push(m)
    }
    handleWarn(m: string) {
      this.logs.push(m)
    }
    handleErrors(m: string) {
      this.logs.push(m)
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  const bot = new TestBot() as any
  const ro = {
    number: 1,
    price: long ? 99 : 101,
    qty: 1,
    side: long ? OrderSideEnum.buy : OrderSideEnum.sell,
    newClientOrderId: RO,
    type: TypeOrderEnum.dealRegular,
    dealId: DEAL_ID,
  }
  const tp: any = {
    number: 2,
    price: long ? 100.3 : 99.7,
    qty: o.tpQty ?? (long ? 0.999 : 1),
    side: long ? OrderSideEnum.sell : OrderSideEnum.buy,
    newClientOrderId: TP,
    type: TypeOrderEnum.dealTP,
    dealId: DEAL_ID,
    ...(o.multiTp ? { tpSlTarget: 'target-1' } : {}),
  }
  if (o.fill === 'queued') {
    bot.orders.set(RO, {
      ...row(RO, TypeOrderEnum.dealRegular, 'FILLED', 1),
      price: `${ro.price}`,
    })
    bot.ordersInBetweenUpdates.add(RO)
  }
  return { bot, ro, tp }
}

const run = async (o: Opts) => {
  const t = buildBot(o)
  await t.bot.placeOrdersHoldingDealLock(BOT_ID, SYMBOL, DEAL_ID, {
    new: [t.ro, t.tp],
    cancel: [],
  })
  const sentTp = t.bot.sent.filter((s: any) => s.id === TP)
  return { ...t, sentTp, why: t.bot.logs.join('\n') }
}

describe('a take profit covers the entries filled before it is sent (spec 466)', () => {
  before(function () {
    // One ts-node compile of a very large module.
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })

  it('§1.1 futures short: the DCA order fills during the burst', async () => {
    const { sentTp, tp, why } = await run({ fill: 'burst' })
    expect(sentTp, why).to.deep.equal([{ id: TP, qty: 2, price: 99.7 }])
    expect(tp.qty, 'the planned order carries the sent size').to.equal(2)
  })

  it('§1.1 futures short: the fill was queued before the burst got the lock', async () => {
    const { sentTp, tp, why } = await run({ fill: 'queued' })
    expect(sentTp, why).to.deep.equal([{ id: TP, qty: 2, price: 99.7 }])
    expect(tp.qty).to.equal(2)
  })

  it('§1.1 spot long: the size is net of the entry fee, as planned sizes are', async () => {
    const { sentTp, why } = await run({ fill: 'burst', spotLong: true })
    expect(sentTp, why).to.deep.equal([{ id: TP, qty: 1.998, price: 100.3 }])
  })

  it('§1.1 spot long: a DCA order cancelled part-filled counts its fill', async () => {
    const { sentTp, why } = await run({ fill: 'partCanceled', spotLong: true })
    expect(sentTp, why).to.have.length(1)
    expect(sentTp[0].qty, why).to.be.closeTo(1.4985, 0.0006)
  })

  it('§1.3 no fill since the plan: sent as planned, not sized again', async () => {
    const { sentTp, bot, why } = await run({})
    expect(sentTp, why).to.deep.equal([{ id: TP, qty: 1, price: 99.7 }])
    expect(bot.sizings).to.equal(0)
  })

  it('§1.3 a smaller answer keeps the planned size', async () => {
    const { sentTp, why } = await run({ fill: 'burst', tpQty: 5 })
    expect(sentTp, why).to.deep.equal([{ id: TP, qty: 5, price: 99.7 }])
  })

  it('§1.3 a multi-target take profit is sent as planned', async () => {
    const { sentTp, bot, why } = await run({ fill: 'burst', multiTp: true })
    expect(sentTp, why).to.deep.equal([{ id: TP, qty: 1, price: 99.7 }])
    expect(bot.sizings).to.equal(0)
  })

  it('§1.3 a combo deal is sent as planned', async () => {
    const { sentTp, bot, why } = await run({ fill: 'burst', combo: true })
    expect(sentTp, why).to.deep.equal([{ id: TP, qty: 1, price: 99.7 }])
    expect(bot.sizings).to.equal(0)
  })
})
