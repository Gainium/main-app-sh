process.env.NODE_ENV = 'testing'

/**
 * A take profit that replaces one which had already sold a part closes only
 * what the deal still holds.
 *
 * Drives the real `placeOrdersHoldingDealLock` and the real `getTPOrder` off
 * the DCA helper over a fake base, through the branch that cancels the resting
 * take profit right before the new one is sent. Fixture ids are synthetic.
 *
 * Enforces specs/641. Run: `npm test` (mocha).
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

const DEAL_ID = '000000000000000000000641'
const BOT_ID = '000000000000000000000b41'
const SYMBOL = 'ABC-USDC'
const BO = 'D-BO-replace0000000000000000641'
const RO = 'D-RO-replace0000000000000000641'
const RO2 = 'D-RO-replace2000000000000000641'
const OLD_TP = 'D-TP-old00000000000000000000641'
const TP = 'D-TP-new00000000000000000000641'

type Opts = {
  kind?: 'spotLong' | 'futuresLong' | 'futuresShort'
  combo?: boolean
  /** What the old order had sold when the placement started. */
  soldBefore?: number
  /** ... and when its cancel was answered. */
  soldAtCancel?: number
  /** The stream booked the part before the new order was planned/sent. */
  booked?: number
  /** The stream books the part while the cancel is on its way. */
  bookedDuringCancel?: boolean
  /** A DCA order that fills (part) while the cancel is on its way. */
  entryDuringCancel?: number
  oldQty?: number
  newQty?: number
  /** The venue answers the cancel with this status. */
  cancelStatus?: string
  /** The cancel gives no answer. */
  cancelVoid?: boolean
  /** The new order cannot be sized (no fee or exchange info). */
  noSizing?: boolean
  minBase?: number
  minQuote?: number
  sl?: boolean
  adaptive?: { before: number; free: number }
  /** The venue refuses the first send for its size. */
  refuseFirst?: boolean
}

const loadModule = createRequire(__filename)
let Helper: any

class FakeBase {
  constructor(..._a: any[]) {}
}

const buildBot = (o: Opts) => {
  const kind = o.kind ?? 'spotLong'
  const long = kind !== 'futuresShort'
  const spot = kind === 'spotLong'
  const entry = long ? 'BUY' : 'SELL'
  const exit = long ? 'SELL' : 'BUY'
  const settings: any = {
    type: 'regular',
    pair: [SYMBOL],
    useTp: true,
    useMultiTp: false,
    useMultiSl: false,
    trailingTp: false,
    dealCloseCondition: 'tp',
    dealCloseConditionSL: 'tp',
    multiTp: [],
    tpPerc: '1',
    slPerc: '3',
    baseOrderSize: '1',
    orderSizeType: 'base',
    indicators: [],
    adaptiveClose: !!o.adaptive,
  }
  const row = (
    id: string,
    typeOrder: any,
    status: string,
    orig: number,
    executed: number,
    side = entry,
    price = 100,
  ): any => ({
    symbol: SYMBOL,
    clientOrderId: id,
    orderId: `venue-${id}`,
    dealId: DEAL_ID,
    typeOrder,
    type: 'LIMIT',
    side,
    price: `${price}`,
    origPrice: `${price}`,
    origQty: `${orig}`,
    executedQty: `${executed}`,
    status,
    updateTime: 1,
  })
  const held = 5901
  const deal: any = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: DCADealStatusEnum.open,
    symbol: { symbol: SYMBOL, baseAsset: 'ABC', quoteAsset: 'USDC' },
    settings: { avgPrice: 0 },
    size: held,
    tpSlTargetFilled: [],
    tpHistory: o.booked ? [{ id: OLD_TP, qty: o.booked, price: 102 }] : [],
    reduceFunds: [],
    funds: [],
    flags: [],
    lastPrice: 100,
    avgPrice: 100,
    initialPrice: 100,
    currentBalances: long
      ? { base: held, quote: 0 }
      : { base: 0, quote: held * 100 },
    initialBalances: long
      ? { base: 0, quote: held * 100 }
      : { base: held, quote: 0 },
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
    futures = !spot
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
      exchange: spot ? ExchangeEnum.coinbase : ExchangeEnum.bybitUsdm,
      flags: [],
      paperContext: false,
    }
    sent: { id: string; qty: number; price: number }[] = []
    logs: string[] = []
    saved: any[] = []
    unknown: any[] = []
    cancels = 0
    sizings = 0
    exchange: any = {}
    orders = new Map<string, any>([
      [BO, row(BO, TypeOrderEnum.dealStart, 'FILLED', 4403, 4403)],
      [RO, row(RO, TypeOrderEnum.dealRegular, 'FILLED', 1498, 1498)],
      [
        OLD_TP,
        {
          ...row(
            OLD_TP,
            TypeOrderEnum.dealTP,
            o.soldBefore ? 'PARTIALLY_FILLED' : 'NEW',
            o.oldQty ?? 5901,
            o.soldBefore ?? 0,
            exit,
            long ? 102 : 98,
          ),
          ...(o.adaptive ? { acBefore: o.adaptive.before } : {}),
        },
      ],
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
      return o.noSizing ? undefined : super.getTPOrder(...a)
    }
    async getExchangeInfo() {
      return {
        pair: SYMBOL,
        baseAsset: { name: 'ABC', minAmount: o.minBase ?? 1, step: 1 },
        quoteAsset: { name: 'USDC', minAmount: o.minQuote ?? 0 },
        priceAssetPrecision: 2,
      }
    }
    async baseAssetPrecision() {
      return 0
    }
    async getAggregatedSettings() {
      return settings
    }
    async getUserFee() {
      return { maker: 0, taker: 0 }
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
    async adaptiveCloseQty() {
      return o.adaptive ? { toPlace: o.adaptive.free } : undefined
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
    async noteTpCoverageAfterPlacement() {}
    async sendGridToExchange(g: any) {
      this.sent.push({ id: g.newClientOrderId, qty: g.qty, price: g.price })
      if (o.refuseFirst && this.sent.length === 1) {
        return 'Insufficient balance'
      }
      const placed = row(
        g.newClientOrderId,
        g.type,
        'NEW',
        g.qty,
        0,
        g.side,
        g.price,
      )
      this.orders.set(g.newClientOrderId, placed)
      return placed
    }
    processFilledOrder() {}
    async saveDeal(_d: any, patch: any) {
      this.saved.push(patch)
    }
    async handleUnknownOrder(r: any) {
      this.unknown.push(r)
    }
    async primeCancelBatch() {}
    clearCancelBatch() {}
    // As the real one: it writes the venue's answer on the row it was given.
    async cancelOrderOnExchange(r: any) {
      this.cancels++
      if (o.entryDuringCancel) {
        this.orders.set(
          RO2,
          row(
            RO2,
            TypeOrderEnum.dealRegular,
            'CANCELED',
            1498,
            o.entryDuringCancel,
          ),
        )
      }
      if (o.cancelVoid) {
        return
      }
      r.status = o.cancelStatus ?? 'CANCELED'
      r.executedQty = `${o.soldAtCancel ?? o.soldBefore ?? 0}`
      if (o.bookedDuringCancel) {
        deal.tpHistory = [{ id: OLD_TP, qty: +r.executedQty, price: 102 }]
      }
      return r
    }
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
  const tp: any = {
    number: 2,
    price: long ? 101 : 99,
    qty: o.newQty ?? 5901,
    side: long ? OrderSideEnum.sell : OrderSideEnum.buy,
    newClientOrderId: TP,
    type: TypeOrderEnum.dealTP,
    dealId: DEAL_ID,
    ...(o.sl ? { sl: true } : {}),
  }
  return { bot, tp, deal }
}

const run = async (o: Opts) => {
  const t = buildBot(o)
  await t.bot.placeOrdersHoldingDealLock(BOT_ID, SYMBOL, DEAL_ID, {
    new: [t.tp],
    cancel: [],
  })
  return { ...t, sent: t.bot.sent, why: t.bot.logs.join('\n') }
}

describe('a take profit that replaces a part-sold one closes what is left (spec 641)', () => {
  before(function () {
    // One ts-node compile of a very large module.
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })

  for (const kind of ['spotLong', 'futuresLong', 'futuresShort'] as const) {
    it(`§2.1 ${kind}: the part is sold while the cancel is on its way`, async () => {
      const { sent, tp, deal, bot, why } = await run({
        kind,
        soldAtCancel: 141,
      })
      expect(sent, why).to.deep.equal([{ id: TP, qty: 5760, price: tp.price }])
      expect(tp.qty, 'the planned order carries the sent size').to.equal(5760)
      expect(deal.tpHistory.map((h: any) => [h.id, h.qty])).to.deep.equal([
        [OLD_TP, 141],
      ])
      expect(bot.saved).to.have.length(1)
    })

    it(`§2.1 ${kind}: the part was sold and counted before the cancel`, async () => {
      const { sent, deal, tp, why } = await run({
        kind,
        soldBefore: 141,
        booked: 141,
      })
      expect(sent, why).to.deep.equal([{ id: TP, qty: 5760, price: tp.price }])
      expect(deal.tpHistory).to.have.length(1)
    })
  }

  it('§2.1 the stream counts the part while the cancel is on its way: once', async () => {
    const { sent, deal, why } = await run({
      soldAtCancel: 141,
      bookedDuringCancel: true,
    })
    expect(sent, why).to.deep.equal([{ id: TP, qty: 5760, price: 101 }])
    expect(deal.tpHistory).to.have.length(1)
  })

  it('§2.1 more is sold between the first report and the cancel', async () => {
    const { sent, deal, why } = await run({
      soldBefore: 100,
      booked: 100,
      soldAtCancel: 141,
      newQty: 5901,
    })
    expect(sent, why).to.deep.equal([{ id: TP, qty: 5760, price: 101 }])
    expect(deal.tpHistory.map((h: any) => h.qty)).to.deep.equal([141])
  })

  it('§2.1 a size already net of the part is not reduced again', async () => {
    const { sent, why } = await run({
      oldQty: 4403,
      soldBefore: 141,
      booked: 141,
      newQty: 5760,
    })
    expect(sent, why).to.deep.equal([{ id: TP, qty: 5760, price: 101 }])
  })

  it('§2.2 an entry filled while the cancel is on its way is covered too', async () => {
    const { sent, why } = await run({
      soldAtCancel: 141,
      entryDuringCancel: 1469,
    })
    expect(sent, why).to.deep.equal([{ id: TP, qty: 7229, price: 101 }])
  })

  it('§2.2 ... also when nothing was sold', async () => {
    const { sent, why } = await run({ entryDuringCancel: 1469 })
    expect(sent, why).to.deep.equal([{ id: TP, qty: 7370, price: 101 }])
  })

  it('§2.3 a rest below the smallest order is not sent, and closes nothing', async () => {
    const { sent, bot, deal, why } = await run({
      soldAtCancel: 5900,
      minBase: 10,
    })
    expect(sent, why).to.deep.equal([])
    expect(bot.unknown).to.deep.equal([])
    expect(deal.status).to.equal(DCADealStatusEnum.open)
    expect(deal.tpHistory.map((h: any) => h.qty)).to.deep.equal([5900])
  })

  it('§2.4 the new size cannot be worked out: the part is still taken off', async () => {
    const { sent, why } = await run({ soldAtCancel: 141, noSizing: true })
    expect(sent, why).to.deep.equal([{ id: TP, qty: 5760, price: 101 }])
  })

  it('§2.3 a rest worth less than the smallest order: the price every plan uses', async () => {
    // 50 left at 101 is 5,050; the smallest order is 5,500, so 110 a coin.
    const { sent, why } = await run({ soldAtCancel: 5851, minQuote: 5500 })
    expect(sent, why).to.deep.equal([{ id: TP, qty: 50, price: 110 }])
  })

  it('§2.4 the cancel gives no answer: sized on what is already known', async () => {
    const { sent, why } = await run({
      soldBefore: 141,
      booked: 141,
      cancelVoid: true,
    })
    expect(sent, why).to.deep.equal([{ id: TP, qty: 5760, price: 101 }])
  })

  it('§2.5 a refused adaptive-close re-size falls back within what is left', async () => {
    const { sent, why } = await run({
      oldQty: 5000,
      soldAtCancel: 4000,
      adaptive: { before: 5901, free: 5500 },
      refuseFirst: true,
    })
    expect(sent.length, why).to.be.greaterThan(0)
    for (const s of sent) {
      expect(s.qty, why).to.be.at.most(1901)
    }
  })

  it('§2.5 an adaptive-close re-size stays within what is left', async () => {
    const { sent, why } = await run({
      oldQty: 3000,
      soldAtCancel: 1000,
      adaptive: { before: 5901, free: 5500 },
    })
    expect(sent, why).to.have.length(1)
    expect(sent[0].qty, why).to.equal(4901)
  })

  it('§3 nothing sold, nothing bought: sent as planned, not sized again', async () => {
    const { sent, bot, why } = await run({})
    expect(bot.cancels).to.equal(1)
    expect(sent, why).to.deep.equal([{ id: TP, qty: 5901, price: 101 }])
    expect(bot.sizings).to.equal(0)
  })

  it('§3 the venue filled the old one in full: booked, nothing sent', async () => {
    const { sent, bot, why } = await run({
      soldAtCancel: 5901,
      cancelStatus: 'FILLED',
    })
    expect(sent, why).to.deep.equal([])
    expect(bot.unknown).to.have.length(1)
  })

  it('§2.1 a stop order that replaces a part-sold take profit', async () => {
    const { sent, why } = await run({
      oldQty: 4403,
      soldAtCancel: 141,
      sl: true,
    })
    expect(sent, why).to.deep.equal([{ id: TP, qty: 5760, price: 101 }])
  })

  it('§3 a combo deal is sent as planned', async () => {
    const { sent, bot, why } = await run({
      combo: true,
      oldQty: 4403,
      soldAtCancel: 141,
    })
    expect(sent, why).to.deep.equal([{ id: TP, qty: 5901, price: 101 }])
    expect(bot.sizings).to.equal(0)
  })
})
