process.env.NODE_ENV = 'testing'

/**
 * Spec 507. A DCA order sent at market on an indicator signal was checked
 * against the venue's minimum order value at its ladder price only on
 * futures, and raised to exactly the minimum on spot.
 *
 * Drives the REAL `sendIndicatorDcaLevel`, `executeNextDcaLevel` and
 * `sendDcaChaseOrder` over the mixin with a minimal base class.
 * Fixture ids are synthetic — this file is public.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../../utils/math'
import { bitgetSpotMarketBuyQty } from '../bitgetMarketBuyAmount'
import {
  DCAConditionEnum,
  DCATypeEnum,
  ExchangeEnum,
  IndicatorAction,
  OrderSizeTypeEnum,
  OrderTypeEnum,
  StrategyEnum,
} from '../../../types'

const PAIR = 'SYNUSDT'
const DEAL = '000000000000000000000d07'

class FakeBase {
  botId = '000000000000000000000b07'
  userId = '000000000000000000000407'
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
  exchange: ExchangeEnum
  market: number
  initialPrice: number
  orderSize: string
  long?: boolean
  futures?: boolean
  coinm?: boolean
  min?: number
  pricePrecision?: number
  condition?: DCAConditionEnum
}

/** A coin at 440 whose order step is worth almost the whole minimum. */
const FUTURES: Opts = {
  exchange: ExchangeEnum.binanceUsdm,
  futures: true,
  // Level 1 sits 4% below: 548.23.
  initialPrice: 571.07,
  market: 440,
  orderSize: '5.5',
}

/** A cheap coin on a fine step, configured below the minimum. */
const SPOT: Opts = {
  exchange: ExchangeEnum.bitget,
  // Level 1 sits at 0.0013, above the market.
  initialPrice: 0.001354,
  market: 0.001243,
  orderSize: '1.5',
  pricePrecision: 6,
}

const setup = (opts: Opts) => {
  const long = opts.long ?? true
  const ed = {
    pair: PAIR,
    priceAssetPrecision: opts.pricePrecision ?? 2,
    baseAsset: { name: 'SYN', minAmount: 0.01, maxAmount: 0, step: 0.01 },
    quoteAsset: { name: 'USDT', minAmount: opts.min ?? 5, precision: 6 },
    maxOrders: 200,
  }
  let ids = 0
  const sent: { qty: number; price: number; type: string }[] = []
  const errors: string[] = []
  const settings: any = {
    type: DCATypeEnum.regular,
    baseOrderSize: '20',
    baseOrderPrice: '0',
    orderSize: opts.orderSize,
    ordersCount: 1,
    step: '4',
    stepScale: '1',
    volumeScale: '1',
    orderSizeType: OrderSizeTypeEnum.quote,
    startOrderType: OrderTypeEnum.market,
    useLimitPrice: false,
    strategy: long ? StrategyEnum.long : StrategyEnum.short,
    futures: !!opts.futures,
    coinm: !!opts.coinm,
    useDca: true,
    useTp: true,
    tpPerc: '1',
    dealCloseCondition: 'tp',
    allowRaiseToExchangeMin: true,
    dcaByMarket: false,
    dcaCondition: opts.condition ?? DCAConditionEnum.indicators,
    indicators: [
      {
        uuid: 'level-1',
        indicatorAction: IndicatorAction.startDca,
        minPercFromLast: '4',
        orderSize: opts.orderSize,
      },
    ],
  }
  class TestBot extends Helper {
    exchange = {} as any
    futures = !!opts.futures
    coinm = !!opts.coinm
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
      return ed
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
    settings: { type: 'regular', pair: [PAIR], futures: !!opts.futures },
    exchange: opts.exchange,
    exchangeUUID: '00000000-0000-0000-0000-000000000007',
    paperContext: false,
    flags: [],
  }
  Object.defineProperty(bot, 'isLong', { get: () => long })
  bot.botEventDb = { createData: () => undefined }
  bot.holdDcaOrderForGonePosition = async () => false
  bot.getLastStreamData = () => ({ price: opts.market })
  bot.saveDeal = async () => undefined
  bot.finishDcaChaseOrder = () => 0
  bot.convertGridToOrder = (o: any, p: any) => ({
    clientOrderId: o.newClientOrderId,
    origQty: `${o.qty}`,
    price: `${o.price}`,
    type: p.type,
    side: o.side,
    typeOrder: o.type,
    dealId: DEAL,
  })
  bot.sendOrderToExchange = async (o: any) => {
    sent.push({ qty: +o.origQty, price: +o.price, type: o.type })
    return { ...o, status: 'FILLED', orderId: `${sent.length}` }
  }
  bot.sendGridToExchange = async (g: any, p: any) =>
    bot.sendOrderToExchange(bot.convertGridToOrder(g, p))
  bot.processFilledOrder = () => undefined

  const full: any = {
    deal: {
      _id: DEAL,
      status: 'open',
      initialPrice: opts.initialPrice,
      lastPrice: opts.initialPrice,
      symbol: { symbol: PAIR, baseAsset: 'SYN', quoteAsset: 'USDT' },
      levels: { all: 2, complete: 1 },
      funds: [],
      gridBreakpoints: [],
      settings: {},
    },
    initialOrders: [],
    currentOrders: [],
  }
  bot.getDeal = () => full
  /** The level as the ladder plans it, before the send sizes it. */
  const planned = () => bot.indicatorDcaLevelGrid(full, 0, opts.market)
  const signal = () => bot.sendIndicatorDcaLevel(full, 0, opts.market)
  const byHand = () => bot.executeNextDcaLevel(bot.botId, DEAL)
  const chaseRest = async (remaining: number) => {
    const grid = await planned()
    const lv: any = { level: 1, qty: remaining, remaining, grid }
    const chase = { firePrice: opts.market, levels: [lv] }
    await bot.sendDcaChaseOrder(full, chase, lv, 'MARKET')
  }
  return { bot, full, sent, errors, planned, signal, byHand, chaseRest }
}

describe('spec 507 — indicator DCA orders clear the exchange minimum', () => {
  before(function () {
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })

  it('§4.1 futures: a level worth less than the minimum is raised one step', async () => {
    const h = setup(FUTURES)
    // The ladder's own check passes at 548.23.
    const level = await h.planned()
    expect(level.price).to.equal(548.23)
    expect(level.qty).to.equal(0.01)
    await h.signal()
    expect(h.sent.map((s) => s.qty)).to.deep.equal([0.02])
  })

  it('§4.1 futures, fine step: the raise is the minimum × 1.02', async () => {
    const h = setup({
      ...FUTURES,
      initialPrice: 5.71,
      market: 4.4,
      orderSize: '1.5',
      pricePrecision: 4,
    })
    await h.signal()
    expect(h.sent).to.have.length(1)
    expect(h.sent[0].qty * 4.4).to.be.within(5.1, 5.1 + 0.044)
  })

  it('§4.1 futures short: raised the same way', async () => {
    // A level above the market: worth the minimum there, not here.
    const h = setup({
      ...FUTURES,
      long: false,
      initialPrice: 500,
      market: 440,
    })
    expect((await h.planned()).qty).to.equal(0.01)
    await h.signal()
    expect(h.sent.map((s) => s.qty)).to.deep.equal([0.02])
  })

  it('§4.1 spot: raised with room to spare, not to exactly the minimum', async () => {
    const h = setup(SPOT)
    await h.signal()
    expect(h.sent).to.have.length(1)
    const value = h.sent[0].qty * SPOT.market
    expect(value).to.be.within(5.1, 5.1001)
    // Bitget is sent a quote amount: converted as `sendOrderToExchange` does.
    const amount = new MathHelper().round(
      bitgetSpotMarketBuyQty(h.sent[0].qty, 0.01) * h.sent[0].price,
      6,
    )
    expect(amount).to.be.within(5.1, 5.1001)
  })

  it('§4.2 futures: an order just above the minimum keeps its size', async () => {
    // 0.01 × 505 = 5.05: accepted today, and below minimum × 1.02.
    const h = setup({ ...FUTURES, market: 505 })
    await h.signal()
    expect(h.sent.map((s) => s.qty)).to.deep.equal([0.01])
  })

  it('§4.2 spot: an order above the minimum keeps its size', async () => {
    const h = setup({ ...SPOT, orderSize: '5.05' })
    const level = await h.planned()
    await h.signal()
    expect(h.sent.map((s) => s.qty)).to.deep.equal([level.qty])
    expect(level.qty * SPOT.market).to.be.within(5.04, 5.06)
  })

  const COINM: Opts = {
    ...FUTURES,
    exchange: ExchangeEnum.binanceCoinm,
    coinm: true,
    min: 10,
    orderSize: '1',
  }

  it('§4.3 COIN-M keeps the planned quantity', async () => {
    const h = setup(COINM)
    const level = await h.planned()
    expect(level.qty * COINM.market).to.be.below(10)
    await h.signal()
    expect(h.sent.map((s) => s.qty)).to.deep.equal([level.qty])
  })

  it('§4.3 COIN-M executed by hand keeps the planned quantity', async () => {
    const h = setup(COINM)
    const level = await h.planned()
    await h.byHand()
    expect(h.errors).to.deep.equal([])
    expect(h.sent.map((s) => s.qty)).to.deep.equal([level.qty])
  })

  it('§4.4 the price is set to the current one on spot only', async () => {
    const spot = setup(SPOT)
    await spot.signal()
    expect(spot.sent[0].price).to.equal(SPOT.market)
    const futures = setup(FUTURES)
    await futures.signal()
    expect(futures.sent[0].price).to.equal(548.23)
  })

  it('§4.5 a trail fired at market is sized at the latest price', async () => {
    const h = setup(FUTURES)
    // `fireDcaTrail` passes no price.
    await h.bot.sendIndicatorDcaLevel(h.full, 0)
    expect(h.sent.map((s) => s.qty)).to.deep.equal([0.02])
  })

  it('§4.5 the rest of a chased level below the minimum gets the room', async () => {
    const h = setup(SPOT)
    await h.chaseRest(1000)
    expect(h.sent).to.have.length(1)
    expect(h.sent[0].type).to.equal('MARKET')
    expect(h.sent[0].qty * SPOT.market).to.be.within(5.1, 5.1001)
  })

  it('§4.5 the rest of a chased level above the minimum keeps its size', async () => {
    const h = setup(SPOT)
    await h.chaseRest(4050)
    expect(h.sent.map((s) => s.qty)).to.deep.equal([4050])
  })

  it('§4.6 by hand on futures: raised the same way', async () => {
    const h = setup(FUTURES)
    await h.byHand()
    expect(h.errors).to.deep.equal([])
    expect(h.sent.map((s) => s.qty)).to.deep.equal([0.02])
  })

  it('§4.6 by hand on futures, above the minimum: size kept', async () => {
    const h = setup({ ...FUTURES, market: 505 })
    await h.byHand()
    expect(h.sent.map((s) => s.qty)).to.deep.equal([0.01])
  })

  it('§4.6 by hand, an indicator level on spot gets the room', async () => {
    const h = setup(SPOT)
    await h.byHand()
    expect(h.errors).to.deep.equal([])
    expect(h.sent).to.have.length(1)
    expect(h.sent[0].qty * SPOT.market).to.be.within(5.1, 5.1001)
  })
})
