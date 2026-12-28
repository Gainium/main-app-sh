/**
 * Spec `505`: a futures deal whose position was closed on the exchange loses
 * its DCA orders, on running and stopped bots, and gets them back only when
 * the exchange holds the position again.
 *
 * Drives the real `dcaHelper` over a stub base class, a stub venue and an
 * in-memory Redis.
 */
process.env.NODE_ENV = 'testing'

import { describe, it, before, beforeEach, after, afterEach } from 'mocha'
import { expect } from 'chai'
import * as sinon from 'sinon'
import { createRequire } from 'module'
import RedisClient from '../../db/redis'
import MainBot from '../main'
import { getErrorSubType } from '../utils'
import { takeProfitCanceledPositionGoneMessage } from './positionReconcile'
import {
  BotStatusEnum,
  DCADealStatusEnum,
  ExchangeEnum,
  OrderSideEnum,
  StatusEnum,
  TypeOrderEnum,
} from '../../../types'

const BOT_ID = 'bot-1'
const DEAL_ID = 'deal-1'
const SYMBOL = 'AAAUSDT'

const store = new Map<string, string>()
const holdKeys = () => [...store.keys()].filter((k) => k.includes('pge'))
const loadModule = createRequire(__filename)
let Helper: any

class FakeBase {
  botId = BOT_ID
  userId = 'user-1'
  botType = 'dca'
  hyperliquid = false
  data: any = {
    status: BotStatusEnum.open,
    settings: { type: 'regular', pair: [SYMBOL] },
    exchange: ExchangeEnum.bybitUsdm,
    exchangeUUID: '',
    paperContext: false,
  }
  shouldProceed() {
    return true
  }
  getErrorSubType(e: string) {
    return getErrorSubType(e)
  }
  convertGridToOrder = (MainBot.prototype as any).convertGridToOrder
  needToSendOrder = (MainBot.prototype as any).needToSendOrder
  constructor(..._a: any[]) {}
}

type Over = {
  status?: BotStatusEnum
  isLong?: boolean
  hedge?: boolean
  futures?: boolean
  botType?: string
  opposing?: boolean
  /** Base per contract the venue counts in. */
  contract?: number
  /** Orders that turn out filled when the bot cancels them. */
  fillsOnCancel?: string[]
  /** Orders the venue does not cancel. */
  refusesCancel?: string[]
}

const flat = { status: StatusEnum.ok, data: [] as any[] }
const unreadable = { status: StatusEnum.notok, data: null, reason: 'timeout' }
const position = (amt: number, side = 'BOTH') => ({
  status: StatusEnum.ok,
  data: [{ symbol: SYMBOL, positionAmt: `${amt}`, positionSide: side }],
})

const build = (over: Over = {}) => {
  const isLong = over.isLong ?? false
  const adding = isLong ? OrderSideEnum.buy : OrderSideEnum.sell
  const closing = isLong ? OrderSideEnum.sell : OrderSideEnum.buy
  const level = (n: number, price: number) => ({
    number: n,
    price,
    qty: 12,
    side: adding,
    newClientOrderId: `D-RO-${n}`,
    type: TypeOrderEnum.dealRegular,
    dealId: DEAL_ID,
    dcaLevel: n,
  })
  const tp = {
    number: 0,
    price: 40,
    qty: 60,
    side: closing,
    newClientOrderId: 'D-TP-1',
    type: TypeOrderEnum.dealTP,
    dealId: DEAL_ID,
  }
  const deal: any = {
    deal: {
      _id: DEAL_ID,
      botId: BOT_ID,
      status: DCADealStatusEnum.open,
      symbol: { symbol: SYMBOL },
      settings: {},
      size: 60,
      avgPrice: 50,
      tpHistory: [],
      levels: { complete: 3, all: 6 },
      pendingAddFunds: [],
      tpSlTargetFilled: [],
    },
    closeBySl: false,
    closeByTp: false,
    currentOrders: [level(4, 52), level(5, 53), tp],
  }
  const row = (g: any, extra: any = {}) => ({
    clientOrderId: g.newClientOrderId,
    symbol: SYMBOL,
    typeOrder: g.type,
    side: g.side,
    dealId: DEAL_ID,
    origPrice: `${g.price}`,
    price: `${g.price}`,
    origQty: `${g.qty}`,
    executedQty: '0',
    status: 'NEW',
    dcaLevel: g.dcaLevel,
    ...extra,
  })
  class TestBot extends Helper {
    venue: any = flat
    math = { round: (v: number) => v }
    sent: any[] = []
    canceled: string[] = []
    booked: string[] = []
    events: any[] = []
    settled: string[] = []
    logs: string[] = []
    reads = 0
    rows: any[] = [row(level(4, 52)), row(level(5, 53))]
    stopList = new Set<string>()
    allowToPlaceOrders = new Map()
    standingConditionLatch = {
      clear: () => undefined,
      shouldReport: () => true,
    }
    ordersInBetweenUpdates = new Set<string>()
    futures = over.futures ?? true
    hedge = over.hedge ?? false
    isLong = isLong
    ids = 0
    exchange: any = {
      futures_getPositions: async () => {
        this.reads += 1
        if (this.venue === 'throws') {
          throw new Error('socket hang up')
        }
        return this.venue
      },
    }
    botEventDb = { createData: (e: any) => this.events.push(e) }
    getDeal(id?: string) {
      return id === DEAL_ID ? deal : undefined
    }
    getOrdersByStatusAndDealId({ status }: any) {
      return this.rows.filter((o) => [status].flat().includes(o.status))
    }
    getOrderFromMap(id: string) {
      return this.rows.find((o) => o.clientOrderId === id)
    }
    async cancelOrderOnExchange(o: any) {
      if (over.refusesCancel?.includes(o.clientOrderId)) {
        return undefined
      }
      this.canceled.push(o.clientOrderId)
      const filled = over.fillsOnCancel?.includes(o.clientOrderId)
      o.status = filled ? 'FILLED' : 'CANCELED'
      o.executedQty = filled ? o.origQty : '0'
      return o
    }
    async handleUnknownOrder(o: any) {
      this.booked.push(o.clientOrderId)
      deal.deal.size += +o.executedQty
    }
    async convertOrderExecutedQty(o: any) {
      return `${+o.executedQty * (over.contract ?? 1)}`
    }
    async findOpposingDealHolder() {
      return over.opposing ? { dealId: 'x', botId: 'y' } : null
    }
    async hasOpposingBotOnSymbol() {
      return false
    }
    async planTpAgain() {}
    dealBookRebuildInFlight() {
      return false
    }
    getPendingReduceFunds() {
      return { base: 0, quote: 0 }
    }
    livePartFills() {
      return { base: 0, quote: 0 }
    }
    saveDeal() {}
    getOrderId(prefix: string) {
      this.ids += 1
      return `${prefix}-new${this.ids}`
    }
    async isDealForTPLevelCheck() {
      return false
    }
    async getExchangeInfo() {
      return {
        pair: SYMBOL,
        baseAsset: { name: 'AAA', minAmount: 1, step: 1 },
        quoteAsset: { name: 'USDT', minAmount: 1 },
        priceAssetPrecision: 2,
      }
    }
    async getAggregatedSettings() {
      return { useMultiTp: false }
    }
    async getLatestPrice() {
      return 50
    }
    batchablePlacements() {
      return []
    }
    currentDealFeeIsThirdAssetOnly() {
      return false
    }
    async sendGridToExchange(order: any) {
      this.sent.push(order)
      this.rows.push(row(order))
      return row(order)
    }
    handleOrderErrors() {}
    async closeDeal() {}
    async settleExternallyClosedDeal(id: string) {
      this.settled.push(id)
      deal.deal.status = DCADealStatusEnum.closed
    }
    handleLog(m: string) {
      this.logs.push(m)
    }
    handleDebug() {}
    handleWarn(m: string) {
      this.logs.push(m)
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  const bot: any = new TestBot()
  bot.deal = deal
  bot.row = row
  bot.data = { ...bot.data, status: over.status ?? BotStatusEnum.open }
  bot.botType = over.botType ?? 'dca'
  return bot
}

const restore = (bot: any) => bot.restoreCanceledTp(BOT_ID, DEAL_ID, 0)
const sentTypes = (bot: any) =>
  bot.sent.map((o: any) => o.type ?? o.typeOrder).sort()
const entries = (bot: any) =>
  sentTypes(bot).filter((t: any) => t === TypeOrderEnum.dealRegular).length
const tps = (bot: any) =>
  sentTypes(bot).filter((t: any) => t === TypeOrderEnum.dealTP).length
/** The venue cancelled a DCA order and the bot is asked to put it back. */
const outsideCancel = (bot: any) => {
  bot.rows[0].status = 'CANCELED'
  return bot.replaceVenueCanceled(bot.rows[0])
}

describe('505 DCA orders of a position closed on the exchange', () => {
  let clock: sinon.SinonFakeTimers
  const originalGet = (RedisClient as any).getInstance

  before(function () {
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
    ;(RedisClient as any).getInstance = async () => ({
      get: async (k: string) => store.get(k) ?? null,
      set: async (k: string, v: string) => {
        store.set(k, v)
      },
      del: async (k: string) => {
        store.delete(k)
      },
    })
  })
  after(() => {
    ;(RedisClient as any).getInstance = originalGet
  })
  beforeEach(() => {
    store.clear()
    clock = sinon.useFakeTimers({
      now: 1_800_000_000_000,
      toFake: ['setTimeout', 'clearTimeout', 'Date'],
    })
  })
  afterEach(() => clock.restore())

  for (const status of [BotStatusEnum.closed, BotStatusEnum.open]) {
    it(`§3.1 §3.3 ${status} bot, TP canceled, venue flat: entries canceled, nothing sent`, async () => {
      const bot = build({ status })
      await restore(bot)
      expect(bot.canceled).to.deep.equal(['D-RO-4', 'D-RO-5'])
      expect(bot.sent).to.deep.equal([])
      expect(bot.events.length).to.equal(1)
      expect(bot.events[0].description).to.equal(
        takeProfitCanceledPositionGoneMessage({
          dealId: DEAL_ID,
          symbol: SYMBOL,
          exchange: ExchangeEnum.bybitUsdm,
        }),
      )
    })
  }

  it('§3.6 the deal then settles after an hour of flat readings', async () => {
    const bot = build({ status: BotStatusEnum.closed })
    await restore(bot)
    await clock.tickAsync(59 * 60 * 1000)
    expect(bot.settled).to.deep.equal([])
    await clock.tickAsync(20 * 60 * 1000)
    expect(bot.settled).to.deep.equal([DEAL_ID])
    expect(bot.sent).to.deep.equal([])
  })

  it('§3.2 an entry canceled outside is not sent again while the venue is flat', async () => {
    const bot = build()
    await bot.checkRefusedRestingTpPosition(bot.deal, 'position is zero')
    expect(bot.canceled.length).to.equal(2)
    expect(await outsideCancel(bot)).to.equal(false)
    expect(bot.sent).to.deep.equal([])
  })

  it('§3.2 with only the TP episode open, an entry is still held', async () => {
    const bot = build()
    bot.rows = []
    await bot.checkRefusedRestingTpPosition(bot.deal, 'position is zero')
    expect(holdKeys()).to.deep.equal([])
    bot.rows = [bot.row(bot.deal.currentOrders[0])]
    expect(await outsideCancel(bot)).to.equal(false)
    expect(bot.sent).to.deep.equal([])
    expect(holdKeys().length).to.equal(1)
  })

  it('§3.2 a normal pass sends no DCA order under the hold', async () => {
    const bot = build()
    await restore(bot)
    await bot.placeOrdersHoldingDealLock(BOT_ID, SYMBOL, DEAL_ID, {
      new: bot.deal.currentOrders.map((g: any) => ({ ...g })),
      cancel: [],
    })
    expect(entries(bot)).to.equal(0)
  })

  it('§3.2 an indicator DCA level is held', async () => {
    const bot = build()
    await restore(bot)
    let planned = 0
    bot.indicatorDcaLevelGrid = async () => {
      planned += 1
      return undefined
    }
    await bot.sendIndicatorDcaLevel(bot.deal, 1, 50)
    expect(planned).to.equal(0)
  })

  it('§3.2 a trailing DCA level is held at market and in a new chase', async () => {
    const bot = build()
    await restore(bot)
    const [level] = bot.deal.currentOrders
    await bot.sendDcaLevelAtMarket(bot.deal, level)
    await bot.startDcaChase(bot.deal, [level], 50, { type: 'chase' })
    expect(bot.sent).to.deep.equal([])
    expect(bot.deal.deal.dcaChase).to.equal(undefined)
  })

  it('§3.2 a chase under way ends', async () => {
    const bot = build()
    await restore(bot)
    bot.deal.deal.dcaChase = {
      firePrice: 50,
      startedAt: Date.now(),
      repriceSec: 10,
      timeoutSec: 35,
      maxChasePerc: 0,
      levels: [{ level: 4, qty: 12, remaining: 12, grid: {} }],
    }
    await bot.tickDcaChase(DEAL_ID)
    expect(bot.sent).to.deep.equal([])
    expect(bot.deal.deal.dcaChase).to.equal(undefined)
  })

  for (const status of [BotStatusEnum.closed, BotStatusEnum.open]) {
    it(`§3.3 ${status} bot, position held: TP placed, entries kept`, async () => {
      const bot = build({ status })
      bot.venue = position(-60)
      await restore(bot)
      expect(bot.canceled).to.deep.equal([])
      expect(sentTypes(bot)).to.deep.equal([TypeOrderEnum.dealTP])
      expect(bot.events).to.deep.equal([])
    })
  }

  for (const [name, answer] of [
    ['an error', unreadable],
    ['no answer', undefined],
    ['a throw', 'throws'],
  ] as const) {
    it(`§3.3 ${name} from the position read cancels nothing`, async () => {
      const bot = build({ status: BotStatusEnum.closed })
      bot.venue = answer
      await restore(bot)
      expect(bot.canceled).to.deep.equal([])
      expect(tps(bot)).to.equal(1)
      expect(store.size).to.equal(0)
    })
  }

  it('§3.4 an unanswered re-read keeps the hold and closes nothing', async () => {
    const bot = build()
    await restore(bot)
    bot.venue = unreadable
    await clock.tickAsync(3 * 60 * 60 * 1000)
    expect(bot.settled).to.deep.equal([])
    expect(bot.sent).to.deep.equal([])
    expect(holdKeys().length).to.equal(1)
  })

  it('§3.1 hedge mode: the other side of the symbol does not keep the entries', async () => {
    const bot = build({ hedge: true })
    bot.venue = position(60, 'LONG')
    await restore(bot)
    expect(bot.canceled.length).to.equal(2)
    expect(bot.sent).to.deep.equal([])
  })

  it('§3.1 one-way: a sibling deal still holding cancels nothing', async () => {
    const bot = build()
    bot.venue = position(-200)
    await restore(bot)
    expect(bot.canceled).to.deep.equal([])
  })

  it('§3.1 one-way: an opposite deal may net the position out, nothing is canceled', async () => {
    const bot = build({ opposing: true })
    await restore(bot)
    expect(bot.canceled).to.deep.equal([])
    expect(tps(bot)).to.equal(1)
    expect(store.size).to.equal(0)
  })

  it('§3.5 an entry that fills under its cancel is booked, gets a TP and no ladder', async () => {
    const bot = build({ fillsOnCancel: ['D-RO-4'] })
    await restore(bot)
    expect(bot.booked).to.deep.equal(['D-RO-4'])
    bot.venue = position(-12)
    await clock.tickAsync(61 * 1000)
    expect(tps(bot)).to.equal(1)
    expect(entries(bot)).to.equal(0)
    await clock.tickAsync(2 * 60 * 60 * 1000)
    expect(tps(bot)).to.equal(1)
    expect(entries(bot)).to.equal(0)
    expect(bot.settled).to.deep.equal([])
  })

  for (const contract of [1, 10]) {
    it(`§3.5 position back (contract size ${contract}): TP and ladder return`, async () => {
      const bot = build({ status: BotStatusEnum.closed, contract })
      await restore(bot)
      bot.venue = position(-60 / contract)
      await clock.tickAsync(61 * 1000)
      expect(tps(bot)).to.equal(1)
      expect(entries(bot)).to.equal(2)
      expect(holdKeys()).to.deep.equal([])
    })
  }

  it('§3.5 one-way: a position on the other side is not the deal coming back', async () => {
    const bot = build()
    await restore(bot)
    bot.venue = position(60)
    await clock.tickAsync(61 * 1000)
    expect(entries(bot)).to.equal(0)
  })

  it('§3.4 an entry the venue did not cancel is tried again', async () => {
    const refusesCancel = ['D-RO-5']
    const bot = build({ refusesCancel })
    await restore(bot)
    expect(bot.canceled).to.deep.equal(['D-RO-4'])
    refusesCancel.length = 0
    await clock.tickAsync(61 * 1000)
    expect(bot.canceled).to.deep.equal(['D-RO-4', 'D-RO-5'])
  })

  it('§3.1 a canceled add-funds order leaves the pending list', async () => {
    const bot = build()
    bot.deal.deal.pendingAddFunds = [{ id: 'af-1' }]
    bot.rows[0].addFundsId = 'af-1'
    await restore(bot)
    expect(bot.deal.deal.pendingAddFunds).to.deep.equal([])
    expect(bot.deal.deal.levels.all).to.equal(5)
  })

  it('§3.7 a stop that closes the deals, and an archived bot, place nothing', async () => {
    const stopping = build()
    stopping.blockPriceCheck = true
    await restore(stopping)
    const archived = build({ status: BotStatusEnum.archive })
    await restore(archived)
    for (const bot of [stopping, archived]) {
      expect(bot.reads).to.equal(0)
      expect(bot.sent).to.deep.equal([])
      expect(bot.logs.join()).to.contain('not restored')
    }
  })

  for (const over of [{ futures: false }, { botType: 'combo' }]) {
    it(`§3.8 unchanged for ${JSON.stringify(over)}`, async () => {
      const bot = build(over)
      await restore(bot)
      expect(bot.canceled).to.deep.equal([])
      expect(bot.reads).to.equal(0)
      expect(tps(bot)).to.equal(1)
    })
  }
})
