process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec `376.base-order-resent-against-an-opposite-deal` — a base order re-sent against an
 * opposite deal on a one-way futures account.
 *
 * The replayed sequence, on one account and one symbol:
 *   1. bot A opens a LONG deal; its LIMIT base order rests unfilled (`start`);
 *   2. ~9 s later bot B opens a SHORT deal. The spec 262 refusal looked only
 *      at `open` deals, so A's resting entry did not count;
 *   3. A's reposition tick cancels the resting order and re-sends it. It fills
 *      and only shrinks B's short, so A books a position the venue does not
 *      hold and its reduce-only take-profit is refused.
 *
 * Driven over the REAL `checkBaseOrder` (reposition and enter-market arms) and
 * the REAL `refuseBaseEntryResendAgainstOpposingPosition`; the opposite-deal
 * lookup is the REAL `MainBot.findOpposingDealHolder` with the DAO stubbed.
 * Identifiers are synthetic because this file is public.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../../utils/math'
import MainBot from '../main'
import { comboBotDb, comboDealsDb, dcaBotDb, dcaDealsDb } from '../../db/dbInit'
import { ConditionLatch } from '../conditionLatch'
import {
  BotType,
  CloseDCATypeEnum,
  DCADealStatusEnum,
  ExchangeEnum,
  StatusEnum,
  StrategyEnum,
} from '../../../types'

const DEAL_ID = '000000000000000000000d44'
const OTHER_DEAL_ID = '000000000000000000000d45'
const BOT_ID = '000000000000000000000b44'
const OTHER_BOT_ID = '000000000000000000000b45'
const USER_ID = '000000000000000000000444'
const SYMBOL = 'BTCUSDT'
const CLIENT_ORDER_ID = 'D-BO-0000000000000000000000000444'
const VENUE_ID = '0000000000000000444'

const restingBaseOrder = () =>
  ({
    symbol: SYMBOL,
    orderId: VENUE_ID,
    clientOrderId: CLIENT_ORDER_ID,
    botId: BOT_ID,
    userId: USER_ID,
    dealId: DEAL_ID,
    typeOrder: 'dealStart',
    type: 'LIMIT',
    side: 'BUY',
    price: '51142',
    origPrice: '51142',
    origQty: '0.01',
    executedQty: '0',
    cummulativeQuoteQty: '0',
    status: 'NEW',
    updateTime: Date.now() - 10_000,
    transactTime: Date.now() - 10_000,
  }) as any

const canceledRow = () => ({
  symbol: SYMBOL,
  orderId: VENUE_ID,
  clientOrderId: CLIENT_ORDER_ID,
  transactTime: Date.now() - 10_000,
  updateTime: Date.now(),
  price: '51142',
  origQty: '0.01',
  executedQty: '0',
  cummulativeQuoteQty: '0',
  status: 'CANCELED',
  type: 'LIMIT',
  side: 'BUY',
})

const loadModule = createRequire(__filename)
let Helper: any

type Raised = {
  replaced: number
  cancelledDeals: { dealId: string; type: CloseDCATypeEnum }[]
  events: any[]
  probes: number
  queries: any[]
}

/** What the deal collections hold for the OTHER bot's deal, if anything. */
type Other = { status: DCADealStatusEnum; strategy: StrategyEnum } | null

const buildBot = (opts: {
  other: Other
  /** The venue's net position on the symbol (signed), if read. */
  venueAmt?: number
  futures?: boolean
  hedge?: boolean
  isLong?: boolean
}) => {
  const order = restingBaseOrder()
  const raised: Raised = {
    replaced: 0,
    cancelledDeals: [],
    events: [],
    probes: 0,
    queries: [],
  }
  const deal = {
    deal: {
      _id: DEAL_ID,
      botId: BOT_ID,
      status: DCADealStatusEnum.start,
      symbol: { symbol: SYMBOL, baseAsset: 'BTC', quoteAsset: 'USDT' },
      settings: {},
      profit: {},
      levels: { all: 5, complete: 0 },
    },
    initialOrders: [],
    currentOrders: [],
    previousOrders: [],
  }
  // The deal collections answer the way Mongo would for the captured query.
  const answer = (q: any) => {
    raised.queries.push(q)
    const o = opts.other
    const statusOk =
      o &&
      (typeof q.status === 'string'
        ? q.status === o.status
        : (q.status?.$in ?? []).includes(o.status))
    const strategyOk = o && (!q.strategy || q.strategy === o.strategy)
    return {
      status: StatusEnum.ok,
      data: {
        result:
          statusOk && strategyOk
            ? [{ _id: OTHER_DEAL_ID, botId: OTHER_BOT_ID, exchangeUUID: 'u' }]
            : [],
      },
    }
  }
  ;(dcaDealsDb as any).readData = async (q: any) => answer(q)
  ;(comboDealsDb as any).readData = async () => ({
    status: StatusEnum.ok,
    data: { result: [] },
  })
  ;(dcaBotDb as any).readData = async () => ({
    status: StatusEnum.ok,
    data: { result: { status: 'open', settings: { name: 'Short BTC' } } },
  })

  const bot: any = Object.create(Helper.prototype)
  bot.raised = raised
  bot.botId = BOT_ID
  bot.userId = USER_ID
  bot.botType = BotType.dca
  bot.isLong = opts.isLong ?? true
  bot.hedge = opts.hedge ?? false
  bot.standingConditionLatch = new ConditionLatch(60 * 60 * 1000)
  bot.data = {
    exchange: ExchangeEnum.binanceUsdm,
    exchangeUUID: 'u',
    paperContext: false,
    settings: { futures: opts.futures ?? true, startOrderType: 'LIMIT' },
  }
  bot.orders = new Map<string, any>([[order.clientOrderId, order]])
  bot.canceledMap = new Map()
  bot.unknownOrderInFlight = new Map()
  bot.dealTimersMap = new Map([
    [DEAL_ID, { limitTimer: null, enterMarketTimer: null }],
  ])
  bot.deals = new Map<string, any>([[DEAL_ID, deal]])
  bot.orderLimitRepositionTimeout = 10_000
  bot.enterMarketTimeout = 0
  bot.limitFallbackTimeout = 25_000
  bot.reconcileBatch = null
  bot.math = new MathHelper()
  bot.exchange = {
    returnBad: () => (e: Error) => ({
      status: StatusEnum.notok,
      reason: e.message,
      data: null,
    }),
    returnGood: () => (d: any) => ({ status: StatusEnum.ok, data: d }),
    // The reposition cancel is accepted: the order ended unfilled.
    async cancelOrder() {
      return { status: StatusEnum.ok, reason: '', data: canceledRow() }
    },
    async getOrder() {
      return { status: StatusEnum.ok, reason: '', data: canceledRow() }
    },
  }
  bot.ordersDb = {
    readData: async () => ({
      status: StatusEnum.ok,
      data: { result: { origQty: '0.01', origPrice: '51142' } },
    }),
  }
  bot.botEventDb = {
    createData: async (e: any) => {
      raised.events.push(e)
      return { status: StatusEnum.ok }
    },
  }
  bot.getOrderFromMap = (id: string) => bot.orders.get(id)
  bot.getDeal = (id?: string) => (id === DEAL_ID ? deal : undefined)
  bot.getOrdersByStatusAndDealId = () => [...bot.orders.values()]
  bot.getExchangeInfo = async () => ({
    pair: SYMBOL,
    priceAssetPrecision: 1,
    baseAsset: { minAmount: 0.001, step: 0.001 },
    quoteAsset: { minAmount: 5 },
  })
  bot.baseAssetPrecision = async () => 3
  bot.setOrder = (o: any) => bot.orders.set(o.clientOrderId, o)
  bot.deleteOrder = (id: string) => bot.orders.delete(id)
  bot.updateOrderOnDb = () => undefined
  bot.getAggregatedSettings = async () => ({ startOrderType: 'LIMIT' })
  // The price moved since the order was placed: reposition it.
  bot.keepRestingBaseEntry = async () => false
  bot.fillPartiallyFilledOrder = async (o: any) => o
  bot.placeBaseOrder = () => {
    raised.replaced += 1
  }
  bot.readVenuePositionProbe = async () => {
    raised.probes += 1
    return {
      kind: 'positions',
      positions: opts.venueAmt
        ? [
            {
              symbol: SYMBOL,
              positionAmt: `${opts.venueAmt}`,
              positionSide: 'BOTH',
            },
          ]
        : [],
    }
  }
  bot.closeDealById = async (
    _botId: string,
    dealId: string,
    type: CloseDCATypeEnum,
  ) => {
    raised.cancelledDeals.push({ dealId, type })
  }
  bot.checkUnfilledBaseEntryCancel = () => undefined
  bot.armBaseRepositionTick = () => undefined
  bot.emit = () => true
  bot.handleLog = () => undefined
  bot.handleDebug = () => undefined
  bot.handleErrors = () => undefined
  bot.handleWarn = () => undefined
  bot.startMethod = () => '1'
  bot.endMethod = () => undefined
  return bot
}

/** The reposition tick (19:32:56 in the replayed sequence). */
const repositionTick = (bot: any) =>
  bot.checkBaseOrder(BOT_ID, SYMBOL, CLIENT_ORDER_ID, DEAL_ID)
/** The enter-market timer firing for the same deal. */
const enterMarket = (bot: any) =>
  bot.checkBaseOrder(BOT_ID, SYMBOL, undefined, DEAL_ID)

const refused = (raised: Raised) => {
  expect(raised.replaced, 'the base order is not re-sent').to.equal(0)
  expect(raised.cancelledDeals).to.deep.equal([
    { dealId: DEAL_ID, type: CloseDCATypeEnum.cancel },
  ])
  expect(raised.events, 'one warning').to.have.length(1)
  expect(raised.events[0].event).to.equal('Bot warning')
  expect(raised.events[0].deal).to.equal(DEAL_ID)
}

const resent = (raised: Raised) => {
  expect(raised.replaced, 'the base order is re-sent').to.equal(1)
  expect(raised.cancelledDeals).to.have.length(0)
  expect(raised.events).to.have.length(0)
}

describe('one-way futures: a base order is not re-sent against an opposite deal', function () {
  this.timeout(30_000)
  const saved: any = {}

  before(function () {
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default()
  })
  beforeEach(() => {
    saved.dca = (dcaDealsDb as any).readData
    saved.combo = (comboDealsDb as any).readData
    saved.dcaBot = (dcaBotDb as any).readData
    saved.comboBot = (comboBotDb as any).readData
  })
  afterEach(() => {
    ;(dcaDealsDb as any).readData = saved.dca
    ;(comboDealsDb as any).readData = saved.combo
    ;(dcaBotDb as any).readData = saved.dcaBot
    ;(comboBotDb as any).readData = saved.comboBot
  })

  describe('§4.1 the opposite-deal lookup counts deals still entering', () => {
    const holderOf = () => {
      const bot: any = Object.create(MainBot.prototype)
      bot.userId = USER_ID
      bot.botId = BOT_ID
      bot.data = { paperContext: false, exchangeUUID: 'u' }
      bot.handleWarn = () => undefined
      return bot
    }
    const capture = () => {
      const queries: any[] = []
      const empty = async (q: any) => {
        queries.push(q)
        return { status: StatusEnum.ok, data: { result: [] } }
      }
      ;(dcaDealsDb as any).readData = empty
      ;(comboDealsDb as any).readData = empty
      return queries
    }

    it('asked to, both collections match `open` and `start` deals', async () => {
      const queries = capture()
      await holderOf().findOpposingDealHolder(SYMBOL, StrategyEnum.short, true)
      expect(queries).to.have.lengthOf(2)
      for (const q of queries) {
        expect(q.status).to.deep.equal({
          $in: [DCADealStatusEnum.open, DCADealStatusEnum.start],
        })
      }
    })

    it('by default (bot start, safety-order hold) only `open` deals, as before', async () => {
      const queries = capture()
      await holderOf().findOpposingDealHolder(SYMBOL, StrategyEnum.short)
      for (const q of queries) expect(q.status).to.equal(DCADealStatusEnum.open)
    })

    it('a new deal is refused while the opposite deal is still in `start`', async () => {
      const bot = buildBot({
        other: { status: DCADealStatusEnum.start, strategy: StrategyEnum.long },
        isLong: false,
      })
      expect(await bot.refuseNewDealAgainstOpposingPosition(SYMBOL)).to.equal(
        true,
      )
      expect(bot.raised.probes, 'no venue read once a deal holds it').to.equal(
        0,
      )
    })
  })

  describe('§4.2 replay: LONG base order resting, a SHORT deal opens, the reposition tick fires', () => {
    it('the opposite deal is still entering: no re-send, the deal is cancelled', async () => {
      const bot = buildBot({
        other: {
          status: DCADealStatusEnum.start,
          strategy: StrategyEnum.short,
        },
      })
      await repositionTick(bot)
      refused(bot.raised)
    })

    it('the opposite deal is open: no re-send, the deal is cancelled', async () => {
      const bot = buildBot({
        other: { status: DCADealStatusEnum.open, strategy: StrategyEnum.short },
      })
      await repositionTick(bot)
      refused(bot.raised)
    })

    it('no deal row, but the venue is net SHORT: no re-send, the deal is cancelled', async () => {
      const bot = buildBot({ other: null, venueAmt: -0.01 })
      await repositionTick(bot)
      refused(bot.raised)
    })

    it('the enter-market timer is refused the same way', async () => {
      const bot = buildBot({
        other: { status: DCADealStatusEnum.open, strategy: StrategyEnum.short },
      })
      bot.orders.clear()
      await enterMarket(bot)
      refused(bot.raised)
    })

    it('the warning is reported once per window', async () => {
      const bot = buildBot({
        other: { status: DCADealStatusEnum.open, strategy: StrategyEnum.short },
      })
      await repositionTick(bot)
      bot.orders.set(CLIENT_ORDER_ID, restingBaseOrder())
      await repositionTick(bot)
      expect(bot.raised.cancelledDeals).to.have.length(2)
      expect(bot.raised.events).to.have.length(1)
    })
  })

  describe('§4.3 unchanged: the base order is re-sent as before', () => {
    it('nothing opposite, venue flat', async () => {
      const bot = buildBot({ other: null })
      await repositionTick(bot)
      resent(bot.raised)
    })

    it('another bot trading the SAME direction', async () => {
      const bot = buildBot({
        other: { status: DCADealStatusEnum.start, strategy: StrategyEnum.long },
        venueAmt: 0.01,
      })
      await repositionTick(bot)
      resent(bot.raised)
    })

    it('hedge-mode account: nothing is read', async () => {
      const bot = buildBot({
        other: { status: DCADealStatusEnum.open, strategy: StrategyEnum.short },
        hedge: true,
      })
      await repositionTick(bot)
      resent(bot.raised)
      expect(bot.raised.queries).to.have.length(0)
    })

    it('spot: nothing is read', async () => {
      const bot = buildBot({
        other: { status: DCADealStatusEnum.open, strategy: StrategyEnum.short },
        futures: false,
      })
      await repositionTick(bot)
      resent(bot.raised)
      expect(bot.raised.queries).to.have.length(0)
    })

    it('the venue cannot be read: not refused', async () => {
      const bot = buildBot({ other: null })
      bot.readVenuePositionProbe = async () => ({ kind: 'unavailable' })
      await repositionTick(bot)
      resent(bot.raised)
    })
  })
})
