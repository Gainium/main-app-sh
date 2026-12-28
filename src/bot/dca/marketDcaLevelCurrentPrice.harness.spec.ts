process.env.NODE_ENV = 'testing'

/**
 * Spec 506. A by-market DCA level the market has already run past is worth
 * less than the venue's minimum at the price it is sent at, and a refused
 * level could not be executed by hand.
 *
 * Drives the REAL `checkDCAByMarketLevel`, `sendDcaLevelAtMarket` and
 * `executeNextDcaLevel` over the mixin with a minimal base class. The fake
 * venue refuses a market order worth less than 5 USDT at its average price.
 * Fixture ids are synthetic — this file is public.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../../utils/math'
import {
  DCATypeEnum,
  ExchangeEnum,
  OrderSizeTypeEnum,
  OrderTypeEnum,
  StrategyEnum,
} from '../../../types'

const PAIR = 'SYNUSDT'
const DEAL = '000000000000000000000d06'
const MIN = 5
const REFUSED = 'Filter failure: NOTIONAL'
const ED = {
  pair: PAIR,
  priceAssetPrecision: 3,
  baseAsset: { name: 'SYN', minAmount: 0.01, maxAmount: 0, step: 0.01 },
  quoteAsset: { name: 'USDT', minAmount: MIN, precision: 8 },
  maxOrders: 200,
}

class FakeBase {
  botId = '000000000000000000000b06'
  userId = '000000000000000000000406'
  botType = 'dca'
  loadingComplete = true
  futures = false
  coinm = false
  combo = false
  hedge = false
  kucoinSpot = false
  zeroFee = false
  math = new MathHelper()
  data: any = {}
  shouldProceed() {
    return true
  }
  constructor(..._a: any[]) {}
}

const loadModule = createRequire(__filename)
let Helper: any

type Opts = {
  long?: boolean
  level?: number
  qty?: number
  market: number
  /** The venue's average price; the market price unless given. */
  average?: number
  exchange?: ExchangeEnum
}

const setup = (opts: Opts) => {
  const long = opts.long ?? true
  // The initial price that puts level 1 (1% away) at about `level`.
  const level = opts.level ?? 6.876
  let ids = 0
  const venue = { average: opts.average ?? opts.market, reason: '' }
  const sent: { id: string; qty: number }[] = []
  const reported: string[] = []
  const errors: string[] = []
  const filled: any[] = []
  const writtenOff = new Set<string>()
  const settings: any = {
    type: DCATypeEnum.regular,
    baseOrderSize: '20',
    baseOrderPrice: '0',
    orderSize: '5.5',
    ordersCount: 4,
    step: '1',
    stepScale: '1',
    volumeScale: '1',
    orderSizeType: OrderSizeTypeEnum.quote,
    startOrderType: OrderTypeEnum.market,
    useLimitPrice: false,
    strategy: long ? StrategyEnum.long : StrategyEnum.short,
    futures: false,
    coinm: false,
    useDca: true,
    useTp: true,
    tpPerc: '1',
    dealCloseCondition: 'tp',
    allowRaiseToExchangeMin: true,
    dcaByMarket: true,
  }
  const place = (o: any) => {
    sent.push({ id: o.clientOrderId, qty: +o.origQty })
    const reason =
      venue.reason || (+o.origQty * venue.average < MIN ? REFUSED : '')
    if (reason) {
      writtenOff.add(o.clientOrderId)
      return reason
    }
    return { ...o, status: 'FILLED', orderId: `${sent.length}` }
  }
  class TestBot extends Helper {
    exchange = {} as any
    tpAr = false
    slAr = false
    scaleAr = false
    isBitget = false
    async profitBase() {
      return false
    }
    currentDealFeeIsThirdAssetOnly() {
      return false
    }
    async getUserFee() {
      return { maker: 0.001, taker: 0.001 }
    }
    async getExchangeInfo() {
      return ED
    }
    async baseAssetPrecision() {
      return 2
    }
    async getUsdRate() {
      return 1
    }
    async getLatestPrice() {
      return opts.market
    }
    async getAggregatedSettings() {
      return settings
    }
    getOrderId(prefix: string) {
      return `${prefix}-${`${++ids}`.padStart(28, '0')}`
    }
    findBaseOrderByDeal() {
      return undefined
    }
    getOrdersByStatusAndDealId() {
      return []
    }
    startMethod() {
      return 'm'
    }
    endMethod() {}
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    handleErrors(m: string) {
      errors.push(m)
    }
  }
  const bot = new TestBot() as any
  bot.data = {
    settings: { type: 'regular', pair: [PAIR], futures: false },
    exchange: opts.exchange ?? ExchangeEnum.binance,
    exchangeUUID: '00000000-0000-0000-0000-000000000006',
    paperContext: false,
    flags: [],
  }
  Object.defineProperty(bot, 'isLong', { get: () => long })
  bot.botEventDb = { createData: () => undefined }
  bot.allowedMethods = new Set(['checkDCAByMarketLevel'])
  bot.holdDcaOrderAgainstOpposingPosition = async () => false
  bot.holdForTokenRatioChange = async () => false
  bot.holdForSpotShortfall = async () => false
  bot.holdDcaOrderForGonePosition = async () => false
  bot.getOrderFromMap = () => undefined
  bot.needToSendOrder = () => true
  bot.isWrittenOffClientOrderId = (id: string) => writtenOff.has(id)
  bot.convertGridToOrder = (o: any) => ({
    clientOrderId: o.newClientOrderId,
    origQty: `${o.qty}`,
    price: `${o.price}`,
    side: o.side,
    typeOrder: o.type,
    dealId: DEAL,
  })
  bot.sendOrderToExchange = async (o: any) => place(o)
  bot.sendGridToExchange = async (g: any) => {
    const r = place(bot.convertGridToOrder(g))
    return typeof r === 'string' ? undefined : r
  }
  bot.handleOrderErrors = (r: string) => reported.push(r)
  bot.processFilledOrder = (o: any) => filled.push(o)

  const full: any = {
    deal: {
      _id: DEAL,
      status: 'open',
      initialPrice: +(long ? level / 0.99 : level / 1.01).toFixed(3),
      lastPrice: +(long ? level / 0.99 : level / 1.01).toFixed(3),
      symbol: { symbol: PAIR, baseAsset: 'SYN', quoteAsset: 'USDT' },
      levels: { all: 5, complete: 1 },
      funds: [],
      gridBreakpoints: [],
      settings: {},
    },
    initialOrders: [],
    currentOrders: [],
  }
  bot.getDeal = () => full
  /** Load level 1 as the engine built it, or at a given quantity. */
  const arm = async () => {
    const ladder = await bot.createInitialDealOrders(
      PAIR,
      full.deal.initialPrice,
      DEAL,
      full.deal,
    )
    const order = ladder.find((o: any) => o.levelNumber === 1)
    if (opts.qty) {
      order.qty = opts.qty
    }
    full.currentOrders = [order]
    bot.dealsDCAByMarket.set(DEAL, order.price)
    return order
  }
  const tick = () => bot.checkDCAByMarketLevel(bot.botId, opts.market, PAIR)
  const key = (order: any) => `${order.price}@${DEAL}`
  return {
    bot,
    full,
    arm,
    tick,
    key,
    venue,
    sent,
    reported,
    errors,
    filled,
    settings,
  }
}

describe('spec 506 — market DCA levels sized at the price they are sent at', () => {
  before(function () {
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })

  it('§4.1 a long level far above the market is sent at the minimum × 1.02', async () => {
    const h = setup({ market: 4.055, qty: 0.81 })
    await h.arm()
    await h.tick()
    expect(h.sent).to.have.length(1)
    expect(h.sent[0].qty * 4.055).to.be.within(MIN * 1.02, MIN * 1.02 + 0.05)
    expect(h.reported).to.deep.equal([])
    expect(h.filled).to.have.length(1)
  })

  it('§4.1 a level worth the minimum at the market keeps its size', async () => {
    // 0.81 × 6.2 = 5.02: accepted today, so untouched.
    const h = setup({ market: 6.2, qty: 0.81 })
    await h.arm()
    await h.tick()
    expect(h.sent.map((s) => s.qty)).to.deep.equal([0.81])
  })

  it('§4.1 other venues are sent the level as it is', async () => {
    const h = setup({ market: 4.055, qty: 0.81, exchange: ExchangeEnum.kraken })
    await h.arm()
    await h.tick()
    await h.tick()
    expect(h.sent.map((s) => s.qty)).to.deep.equal([0.81])
    expect(h.reported).to.deep.equal([REFUSED])
  })

  it('§4.2 the stored level keeps its quantity', async () => {
    const h = setup({ market: 4.055, qty: 0.81 })
    const order = await h.arm()
    await h.tick()
    expect(h.sent[0].qty).to.be.greaterThan(0.81)
    expect(order.qty).to.equal(0.81)
  })

  it('§4.3 a short already at the 1.02 size is raised once more and accepted', async () => {
    // The venue's average trails the level by 2.2%.
    const h = setup({
      long: false,
      level: 5,
      market: 5,
      qty: 1.02,
      average: 4.89,
    })
    await h.arm()
    await h.tick()
    await h.tick()
    expect(h.sent).to.have.length(2)
    expect(h.sent[0].qty).to.equal(1.02)
    expect(h.sent[1].id).to.not.equal(h.sent[0].id)
    expect(h.sent[1].qty * 5).to.be.within(MIN * 1.05 - 0.06, MIN * 1.05 + 0.06)
    expect(h.reported).to.deep.equal([])
    expect(h.filled).to.have.length(1)
  })

  it('§4.3 a second refusal is reported once and the level is held', async () => {
    const h = setup({ market: 4.055, qty: 0.81, average: 3 })
    const order = await h.arm()
    for (let i = 0; i < 5; i++) {
      await h.tick()
    }
    expect(h.sent).to.have.length(2)
    expect(h.sent[1].qty * 4.055).to.be.below(MIN * 1.05 + 0.05)
    expect(h.reported).to.deep.equal([REFUSED])
    expect(h.bot.dealsByMarketProcessing.has(h.key(order))).to.equal(true)
  })

  it('§4.4 a trailing fire sizes at the current price and retries once', async () => {
    const h = setup({ market: 4.055, qty: 0.81, average: 3.95 })
    const order = await h.arm()
    await h.bot.sendDcaLevelAtMarket(h.full, order, 4.055)
    expect(h.sent).to.have.length(2)
    expect(h.sent[0].qty * 4.055).to.be.at.least(MIN * 1.02)
    expect(h.sent[1].qty).to.be.greaterThan(h.sent[0].qty)
    expect(h.reported).to.deep.equal([])
    expect(h.filled).to.have.length(1)
  })

  describe('executing a refused level by hand', () => {
    const refusedByVenue = async (reason: string) => {
      const h = setup({ market: 4.055 })
      const order = await h.arm()
      h.venue.reason = reason
      await h.tick()
      await h.tick()
      await h.tick()
      expect(h.reported).to.deep.equal([reason])
      h.venue.reason = ''
      h.sent.length = 0
      return { ...h, order }
    }

    it('§4.5 a level the venue refused can be executed', async () => {
      const h = await refusedByVenue(REFUSED)
      await h.bot.executeNextDcaLevel(h.bot.botId, DEAL)
      expect(h.errors).to.deep.equal([])
      expect(h.sent).to.have.length(1)
      expect(h.filled).to.have.length(1)
    })

    it('§4.5 a level being sent right now is still refused', async () => {
      const h = setup({ market: 4.055 })
      const order = await h.arm()
      h.bot.dealsByMarketProcessing.add(h.key(order))
      await h.bot.executeNextDcaLevel(h.bot.botId, DEAL)
      expect(h.sent).to.deep.equal([])
      expect(h.errors.join(' ')).to.match(/already being executed/)
    })

    it('§4.5 a level whose result is unknown is still refused', async () => {
      const h = await refusedByVenue('Request timeout')
      await h.bot.executeNextDcaLevel(h.bot.botId, DEAL)
      expect(h.sent).to.deep.equal([])
      expect(h.errors.join(' ')).to.match(/already being executed/)
    })

    it('§4.6 no tick re-sends the level before the fill is booked', async () => {
      const h = await refusedByVenue(REFUSED)
      await h.bot.executeNextDcaLevel(h.bot.botId, DEAL)
      await h.tick()
      await h.tick()
      expect(h.sent).to.have.length(1)
      // Nor can a second click fill it twice.
      await h.bot.executeNextDcaLevel(h.bot.botId, DEAL)
      expect(h.sent).to.have.length(1)
    })

    it('§4.6 a refused manual order can be tried again, and the bot stays out', async () => {
      const h = await refusedByVenue(REFUSED)
      h.venue.reason = REFUSED
      await h.bot.executeNextDcaLevel(h.bot.botId, DEAL)
      expect(h.errors.join(' ')).to.match(/was not accepted/)
      await h.tick()
      expect(h.sent).to.have.length(1)
      h.venue.reason = ''
      await h.bot.executeNextDcaLevel(h.bot.botId, DEAL)
      expect(h.sent).to.have.length(2)
      expect(h.filled).to.have.length(1)
    })

    // A base-denominated level keeps its coins at any price.
    const baseSized = (exchange?: ExchangeEnum) => {
      const h = setup({ market: 4.055, exchange })
      Object.assign(h.settings, {
        orderSizeType: OrderSizeTypeEnum.base,
        baseOrderSize: '3',
        orderSize: '0.81',
      })
      return h
    }

    it('§4.7 a manual level below the minimum gets the room, not the bare minimum', async () => {
      const h = baseSized()
      await h.bot.executeNextDcaLevel(h.bot.botId, DEAL)
      expect(h.sent).to.have.length(1)
      expect(h.sent[0].qty * 4.055).to.be.within(MIN * 1.02, MIN * 1.02 + 0.05)
    })

    it('§4.7 another venue keeps the exact minimum', async () => {
      const h = baseSized(ExchangeEnum.kraken)
      await h.bot.executeNextDcaLevel(h.bot.botId, DEAL)
      expect(h.sent).to.have.length(1)
      expect(h.sent[0].qty).to.equal(1.24)
    })
  })
})
