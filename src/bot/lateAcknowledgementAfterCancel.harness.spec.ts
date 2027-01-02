process.env.NODE_ENV = 'testing'

/**
 * Spec `090` §6 — a `NEW` acknowledgement delivered after the venue confirmed
 * the order's cancel must not make the order live again.
 *
 * Drives the REAL `processOrderQueue`, `convertExecutionReportToOrder`,
 * `cancelOrderOnExchange`, `placeOrders` and order map off the DCA helper.
 * Only the venue, Mongo and the bookkeeping around them are faked. All ids,
 * prices and sizes are synthetic.
 *
 * Run: `npm test` (mocha). No network / DB.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../utils/math'
import {
  BotStatusEnum,
  BotType,
  DCADealStatusEnum,
  ExchangeEnum,
  OrderSideEnum,
  StatusEnum,
  TypeOrderEnum,
} from '../../types'

const SYMBOL = 'ABC-USDC'
const BOT_ID = '000000000000000000000b96'
const DEAL_ID = '000000000000000000000d96'
const TP1 = 'D-TP-late0000000000000000000001'
const TP2 = 'D-TP-late0000000000000000000002'
const TP3 = 'D-TP-late0000000000000000000003'
const RO = 'D-RO-late0000000000000000000001'
const venueId = (clientId: string) => `venue-${clientId}`

const loadModule = createRequire(__filename)
let Helper: any

type Answer = { status: StatusEnum; data: any; reason: string | null }

const buildBot = () => {
  const settings: any = {
    useTp: true,
    useMultiTp: false,
    useMultiSl: false,
    multiTp: [],
    multiSl: [],
    dcaByMarket: false,
    pair: [SYMBOL],
  }
  const deal: any = {
    deal: {
      _id: DEAL_ID,
      symbol: { symbol: SYMBOL },
      status: DCADealStatusEnum.open,
      lastPrice: 1,
      profit: { total: 0, totalUsd: 0 },
      levels: { complete: 2, all: 5 },
      tpSlTargetFilled: [],
      tpHistory: [],
      pendingAddFunds: [],
      pendingReduceFunds: [],
      funds: [],
    },
    currentOrders: [],
    initialOrders: [],
    previousOrders: [],
  }
  /** The stored rows. Like `updateOrderOnDb`, never un-cancels one. */
  const db = new Map<string, any>()
  const save = (o: any) => {
    const held = db.get(o.clientOrderId)
    if (!(held?.status === 'CANCELED' && o.status === 'NEW')) {
      db.set(o.clientOrderId, { ...o, _id: `row-${o.clientOrderId}` })
    }
  }
  const cancels: string[] = []
  const placed: string[] = []
  const logs: string[] = []
  const log = (l: string) => {
    logs.push(`${l}`)
  }
  const bot: any = Object.create(Helper.prototype)
  const own = (o: Record<string, unknown>) =>
    Object.entries(o).forEach(([k, value]) =>
      Object.defineProperty(bot, k, {
        value,
        writable: true,
        configurable: true,
      }),
    )
  /** What the venue answers a cancel; replaced per case. */
  const venue: { cancel: (id: string) => Answer } = {
    // The row's own creation time, as a venue that states no cancel time does.
    cancel: (id) => ({
      status: StatusEnum.ok,
      reason: null,
      data: {
        orderId: id,
        status: 'CANCELED',
        executedQty: '0',
        updateTime: rowOf(id)?.transactTime,
        transactTime: rowOf(id)?.transactTime,
      },
    }),
  }
  const rowOf = (id: string) => [...db.values()].find((o) => o.orderId === id)
  own({
    botId: BOT_ID,
    userId: '000000000000000000000496',
    botType: BotType.dca,
    futures: false,
    coinm: false,
    hedge: false,
    isLong: true,
    isShort: false,
    keepOrders: false,
    data: {
      exchange: ExchangeEnum.coinbase,
      exchangeUUID: '',
      status: BotStatusEnum.open,
      settings,
    },
    math: new MathHelper(),
    orders: new Map(),
    ordersKeys: new Set(),
    orderStatusMap: new Map(),
    orderDealMap: new Map(),
    orderStatuses: ['NEW', 'PARTIALLY_FILLED'],
    orderQueue: [],
    processedOrders: new Map(),
    lockProcessQueueMethod: false,
    ownCancels: new Map(),
    allowToPlaceOrders: new Map(),
    pendingClose: new Set(),
    stopList: new Set(),
    ordersInBetweenUpdates: new Set(),
    dealUpdateOrders: new Map(),
    pendingOrdersList: new Map(),
    sharedStream: { addOrder: () => undefined, removeOrder: () => undefined },
    setOrdersToRedis: () => undefined,
    ordersDb: {
      readData: async (q: any) => ({
        status: StatusEnum.ok,
        data: { result: db.get(q.clientOrderId) },
      }),
    },
    botEventDb: { createData: async () => undefined },
    exchange: {
      cancelOrder: async ({ newClientOrderId }: any) => {
        cancels.push(newClientOrderId)
        return venue.cancel(newClientOrderId)
      },
      returnBad: () => (e: Error) => ({
        status: StatusEnum.notok,
        data: null,
        reason: e.message,
      }),
    },
    getDeal: (id: string) => (id === DEAL_ID ? deal : undefined),
    getAggregatedSettings: async () => settings,
    currentDealFeeIsThirdAssetOnly: () => false,
    getExchangeInfo: async () => ({
      pair: SYMBOL,
      baseAsset: { name: 'ABC', minAmount: 1, step: 1, maxAmount: 1e12 },
      quoteAsset: { name: 'USDC', minAmount: 1 },
      priceAssetPrecision: 4,
    }),
    spotShortfallStores: () => ({
      held: { peek: async () => null, clear: async () => undefined },
      readings: { clear: async () => undefined },
    }),
    batchablePlacements: () => [],
    convertOrderExecutedQty: async (o: any) => o.executedQty,
    convertOrderQuoteQty: async (_s: string, q: string) => q,
    setFilledInsteadOfCanceled: async () => true,
    allowToProcessBr: () => false,
    needToSendOrder: () => false,
    updateOrderOnDb: async (o: any) => save(o),
    sendGridToExchange: async (g: any) => {
      placed.push(g.newClientOrderId)
      return bot.rest(g.newClientOrderId, `${g.qty}`, g.type)
    },
    // Spec 641 sizes the replacement again from the deal; as planned here.
    coverFillsSincePlan: async () => true,
    recordRebuildTpFill: () => false,
    noteVenueCancel: () => undefined,
    startMethod: () => 'm',
    endMethod: () => undefined,
    emit: () => undefined,
    saveDeal: () => undefined,
    updateAssets: () => undefined,
    updateDealBalances: () => undefined,
    restoreFromRangeOrError: () => undefined,
    isDealForTPLevelCheck: async () => false,
    handleUnknownOrder: async () => undefined,
    processFilledOrder: () => undefined,
    handleOrderErrors: () => undefined,
    handleLog: log,
    handleDebug: log,
    handleWarn: log,
    handleErrors: log,
    /** An order the venue accepted: resting in the map and in the DB. */
    rest: (
      id: string,
      qty: string,
      typeOrder = TypeOrderEnum.dealTP,
      over: any = {},
    ) => {
      const now = Date.now()
      const isTp = typeOrder === TypeOrderEnum.dealTP
      const row = {
        symbol: SYMBOL,
        clientOrderId: id,
        orderId: venueId(id),
        dealId: DEAL_ID,
        botId: BOT_ID,
        typeOrder,
        type: 'LIMIT',
        side: isTp ? OrderSideEnum.sell : OrderSideEnum.buy,
        price: isTp ? '1.1' : '0.9',
        origPrice: isTp ? '1.1' : '0.9',
        origQty: qty,
        executedQty: '0',
        cummulativeQuoteQty: '0',
        status: 'NEW',
        exchange: ExchangeEnum.coinbase,
        updateTime: now,
        transactTime: now,
        ...over,
      }
      bot.setOrder(row)
      save(row)
      return row
    },
  })
  const report = (
    id: string,
    orderStatus: string,
    at: number,
    executed = '0',
    orderId = venueId(id),
  ) => ({
    eventType: 'executionReport',
    eventTime: at,
    orderTime: at,
    newClientOrderId: id,
    originalClientOrderId: id,
    orderId,
    orderStatus,
    orderType: 'LIMIT',
    price: '1.1',
    quantity: '100',
    side: 'SELL',
    symbol: SYMBOL,
    totalTradeQuantity: executed,
    totalQuoteTradeQuantity: `${+executed * 1.1}`,
  })
  const events: string[] = []
  const on = (name: string) => async (o: any) => {
    events.push(`${name} ${o.clientOrderId}`)
  }
  /** Hands the queue the reports and waits until it has drained. */
  const deliver = async (...msgs: any[]) => {
    bot.orderQueue.push(...msgs)
    await bot.processOrderQueue(
      BOT_ID,
      on('filled'),
      on('partial'),
      on('canceled'),
      on('new'),
    )
    for (let i = 0; i < 200 && bot.orderQueue.length; i++) {
      await new Promise((r) => setTimeout(r, 2))
    }
    expect(bot.orderQueue, 'queue drained').to.have.length(0)
  }
  const resize = (id: string, qty: number) =>
    bot.placeOrders(BOT_ID, SYMBOL, DEAL_ID, {
      new: [
        {
          number: 0,
          price: 1.1,
          qty,
          side: OrderSideEnum.sell,
          type: TypeOrderEnum.dealTP,
          newClientOrderId: id,
          dealId: DEAL_ID,
        },
      ],
      cancel: [],
    })
  const live = () =>
    bot
      .getOrdersByStatusAndDealId({ dealId: DEAL_ID, defaultStatuses: true })
      .map((o: any) => o.clientOrderId)
  return {
    bot,
    db,
    venue,
    cancels,
    placed,
    logs,
    events,
    report,
    deliver,
    resize,
    live,
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** TP1 placed, then cancelled by the bot with a confirmed answer. */
const cancelled = async () => {
  const t = buildBot()
  const row = t.bot.rest(TP1, '100')
  await wait(5)
  const ackAt = Date.now()
  await wait(5)
  await t.bot.cancelOrderOnExchange(row, true, true, false)
  expect(t.live(), 'the cancelled order left the map').to.deep.equal([])
  return { ...t, ackAt }
}

describe('an acknowledgement delivered after the cancel (spec 090 §6)', () => {
  before(function () {
    // One ts-node compile of the helper over the real MainBot.
    this.timeout(180000)
    Helper = loadModule('./dcaHelper').default()
  })

  it('§6.1 the next re-size cancels the take profit that rests, not the dead one', async () => {
    const t = buildBot()
    t.bot.rest(TP1, '100')
    t.bot.rest(RO, '50', TypeOrderEnum.dealRegular)
    await wait(5)
    const ackAt = Date.now()
    await wait(5)
    await t.resize(TP2, 150)
    expect(t.cancels).to.deep.equal([venueId(TP1)])
    expect(t.placed).to.deep.equal([TP2])

    await t.deliver(
      t.report(TP1, 'NEW', ackAt),
      t.report(TP2, 'NEW', Date.now()),
    )
    await t.deliver(t.report(RO, 'FILLED', Date.now(), '50'))
    expect(t.events).to.include(`filled ${RO}`)

    await t.resize(TP3, 200)
    expect(
      t.cancels,
      'the order cancelled by the second re-size',
    ).to.deep.equal([venueId(TP1), venueId(TP2)])
    expect(t.live(), 'take profits the bot holds as live').to.deep.equal([TP3])
  })

  it('§6.4 an ignored acknowledgement is logged and reaches no handler', async () => {
    const t = await cancelled()
    await t.deliver(t.report(TP1, 'NEW', t.ackAt))
    expect(t.live()).to.deep.equal([])
    expect(t.events).to.deep.equal([])
    expect(t.logs.join('\n')).to.match(/confirmed cancelled/i)
  })

  it('§6.5 a cancel that failed leaves the order live when its NEW arrives', async () => {
    const t = buildBot()
    const row = t.bot.rest(TP1, '100')
    t.venue.cancel = () => ({
      status: StatusEnum.notok,
      data: null,
      reason: 'Internal venue error',
    })
    await t.bot.cancelOrderOnExchange(row, true, true, false)
    const before = Date.now() - 1
    await t.deliver(t.report(TP1, 'NEW', before))
    expect(t.live()).to.deep.equal([TP1])
    await t.deliver(t.report(TP1, 'NEW', Date.now() + 5))
    expect(t.live()).to.deep.equal([TP1])
    expect(t.events).to.include(`new ${TP1}`)
  })

  it('§6.5 a cancel answered "still open" records nothing, even on a re-size', async () => {
    const t = buildBot()
    const row = t.bot.rest(TP1, '100')
    t.venue.cancel = (id) => ({
      status: StatusEnum.ok,
      reason: null,
      data: { orderId: id, status: 'NEW', executedQty: '0', updateTime: 1 },
    })
    await wait(5)
    const at = Date.now()
    await wait(5)
    await t.bot.cancelOrderOnExchange(row, true, true, false)
    await t.deliver(t.report(TP1, 'NEW', at))
    expect(t.live()).to.deep.equal([TP1])
  })

  for (const [status, executed, event] of [
    ['PARTIALLY_FILLED', '40', 'partial'],
    ['FILLED', '100', 'filled'],
  ]) {
    it(`§6.3 a ${status} report after the cancel is still processed`, async () => {
      const t = await cancelled()
      await t.deliver(t.report(TP1, status, t.ackAt, executed))
      expect(t.events).to.deep.equal([`${event} ${TP1}`])
      expect(t.bot.getOrderFromMap(TP1).executedQty).to.equal(executed)
    })
  }

  it('§6.3 a NEW for another exchange order under the same client id is processed', async () => {
    const t = await cancelled()
    await t.deliver(t.report(TP1, 'NEW', t.ackAt, '0', 'venue-second'))
    expect(t.live()).to.deep.equal([TP1])
    expect(t.bot.getOrderFromMap(TP1).orderId).to.equal('venue-second')
  })

  it('§6.3 the same, while the bot still waits for the exchange id (-1)', async () => {
    const t = await cancelled()
    t.bot.rest(TP1, '100', TypeOrderEnum.dealTP, { orderId: '-1' })
    await t.deliver(t.report(TP1, 'NEW', t.ackAt, '0', 'venue-second'))
    expect(t.events).to.deep.equal([`new ${TP1}`])
    expect(t.bot.getOrderFromMap(TP1).orderId).to.equal('venue-second')
  })

  it('§6.3 a NEW dated after the cancel is processed', async () => {
    const t = await cancelled()
    await t.deliver(t.report(TP1, 'NEW', Date.now() + 1000))
    expect(t.live()).to.deep.equal([TP1])
  })

  for (const status of ['CANCELED', 'EXPIRED']) {
    it(`§6.2 a ${status} report confirms the cancel at the report's own time`, async () => {
      const t = buildBot()
      const row = t.bot.rest(TP1, '100')
      const end = row.updateTime + 1000
      await t.deliver(t.report(TP1, status, end))
      // Same row time as a venue that never restates it: spec 090 §4.1 is out.
      t.db.get(TP1).updateTime = row.updateTime
      await t.deliver(t.report(TP1, 'NEW', end))
      expect(t.live(), 'dated at the cancel').to.deep.equal([])
      await t.deliver(t.report(TP1, 'NEW', end + 1))
      expect(t.live(), 'dated after the cancel').to.deep.equal([TP1])
    })
  }

  it("§6.2 the answer does not replace the stream's own cancel time", async () => {
    const t = buildBot()
    const row = t.bot.rest(TP1, '100')
    const end = row.updateTime - 1000
    t.db.get(TP1).updateTime = end - 1000
    await t.deliver(t.report(TP1, 'CANCELED', end))
    await t.bot.cancelOrderOnExchange(row, true, true, false)
    t.db.get(TP1).updateTime = end - 1000
    await t.deliver(t.report(TP1, 'NEW', end + 1))
    expect(t.live()).to.deep.equal([TP1])
  })

  it('§6.6 the remembered cancels are bounded, oldest dropped first', () => {
    const t = buildBot()
    for (let i = 0; i < 5000; i++) {
      t.bot.noteConfirmedCancel(`v${i}`, 1000 + i)
    }
    expect(t.bot.confirmedCancels.size).to.be.at.most(2048)
    expect(t.bot.confirmedCancels.has('v0')).to.equal(false)
    expect(t.bot.confirmedCancels.get('v4999')).to.equal(5999)
  })

  it('§6.2 an order with no exchange id is never remembered', () => {
    const t = buildBot()
    t.bot.noteConfirmedCancel('-1', 1000)
    t.bot.noteConfirmedCancel(undefined, 1000)
    t.bot.noteConfirmedCancel('', 1000)
    expect(t.bot.confirmedCancels?.size ?? 0).to.equal(0)
  })
})
