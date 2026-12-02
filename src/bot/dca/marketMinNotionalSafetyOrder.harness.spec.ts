process.env.NODE_ENV = 'testing'

/**
 * Spec 332. A market safety order (`dcaByMarket`) sized right at a Binance
 * spot minimum is refused, because the venue checks a MARKET order's value
 * against a trailing average price, not the level price it was sized at.
 *
 * Drives the REAL `createInitialDealOrders` and `checkDCAByMarketLevel` over
 * the mixin with a minimal base class: no stack, DB, Redis or venue.
 *
 * Fixture: a short spot DCA with 5 USDT safety orders on a pair with a
 * 5 USDT minimum, near 0.0046 — the shape of the refused sells. Fixture ids
 * are synthetic — this file is public.
 *
 * Run: `npm test` (mocha).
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
  TypeOrderEnum,
} from '../../../types'
import {
  MARKET_MIN_NOTIONAL_BUFFER,
  marketMinNotionalQty,
} from '../marketMinNotional'

const PAIR = 'SYNUSDT'
const PRICE = 0.0046
const MIN_QUOTE = 5
const TARGET = MIN_QUOTE * (1 + MARKET_MIN_NOTIONAL_BUFFER)

const EXCHANGE_INFO = {
  pair: PAIR,
  priceAssetPrecision: 6,
  baseAsset: { name: 'SYN', minAmount: 0.1, maxAmount: 0, step: 0.1 },
  quoteAsset: { name: 'USDT', minAmount: MIN_QUOTE, precision: 8 },
  maxOrders: 200,
}

class FakeBase {
  botId = '000000000000000000000b98'
  userId = '000000000000000000000498'
  botType = 'dca'
  loadingComplete = true
  hyperliquid = false
  futures = false
  coinm = false
  combo = false
  hedge = false
  kucoinSpot = false
  zeroFee = false
  useCompountReduce = false
  math = new MathHelper()
  data: any = {
    settings: { type: 'regular', pair: [PAIR], futures: false },
    exchange: ExchangeEnum.binance,
    exchangeUUID: '00000000-0000-0000-0000-000000000098',
    paperContext: false,
    flags: [],
  }
  get isLong() {
    return false
  }
  shouldProceed() {
    return true
  }
  constructor(..._a: any[]) {}
}

const loadModule = createRequire(__filename)
let Helper: any

const buildBot = (
  overrides: Record<string, unknown> = {},
  exchange: ExchangeEnum = ExchangeEnum.binance,
) => {
  let idSeq = 0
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
      return EXCHANGE_INFO
    }
    async baseAssetPrecision() {
      return 1
    }
    async getLatestPrice() {
      return PRICE
    }
    async getAggregatedSettings() {
      return {
        type: DCATypeEnum.regular,
        baseOrderSize: '20',
        baseOrderPrice: '0',
        orderSize: '5',
        ordersCount: 4,
        step: '1',
        stepScale: '1',
        volumeScale: '1',
        orderSizeType: OrderSizeTypeEnum.quote,
        startOrderType: OrderTypeEnum.market,
        useLimitPrice: false,
        strategy: StrategyEnum.short,
        futures: false,
        coinm: false,
        useDca: true,
        useTp: true,
        tpPerc: '1',
        dealCloseCondition: 'tp',
        allowRaiseToExchangeMin: true,
        dcaByMarket: true,
        ...overrides,
      }
    }
    getOrderId(prefix: string) {
      idSeq++
      return `${prefix}-${`${idSeq}`.padStart(28, '0')}`
    }
    getDeal() {
      return undefined
    }
    findBaseOrderByDeal() {
      return undefined
    }
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    handleErrors() {}
  }
  const bot = new TestBot() as any
  bot.data = { ...bot.data, exchange }
  return bot
}

const dcaLevels = async (bot: any, floors?: any[]) =>
  (
    (await bot.createInitialDealOrders(
      PAIR,
      PRICE,
      '000000000000000000000d98',
      undefined,
      undefined,
      floors,
    )) as any[]
  ).filter((o) => o.type === TypeOrderEnum.dealRegular)

describe('spec 332 — market safety order head-room over the venue minimum', () => {
  before(function () {
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })

  it('§4.1 sizes a dcaByMarket level at the minimum to minimum × 1.02', async () => {
    const levels = await dcaLevels(buildBot())
    expect(levels.length).to.be.greaterThan(0)
    for (const l of levels) {
      expect(l.qty * l.price).to.be.at.least(TARGET - 1e-9)
      // Rounded up to the base step, never further.
      expect((l.qty - 0.1) * l.price).to.be.below(TARGET)
    }
  })

  it('§4.2 keeps a level comfortably above the minimum exactly as it was', async () => {
    const withMarket = await dcaLevels(buildBot({ orderSize: '20' }))
    const asLimit = await dcaLevels(
      buildBot({ orderSize: '20', dcaByMarket: false }),
    )
    expect(withMarket.map((l) => l.qty)).to.deep.equal(
      asLimit.map((l) => l.qty),
    )
  })

  it('§4.2 leaves limit safety orders and other venues untouched', async () => {
    const limit = await dcaLevels(buildBot({ dcaByMarket: false }))
    const kraken = await dcaLevels(buildBot({}, ExchangeEnum.kraken))
    expect(kraken.map((l) => l.qty)).to.deep.equal(limit.map((l) => l.qty))
    expect(limit.some((l) => l.qty * l.price < TARGET)).to.equal(true)
  })

  it('§4.3 records the exchange-minimum floor before the head-room', async () => {
    const withMarket: any[] = []
    const asLimit: any[] = []
    await dcaLevels(buildBot(), withMarket)
    await dcaLevels(buildBot({ dcaByMarket: false }), asLimit)
    expect(withMarket).to.deep.equal(asLimit)
  })

  describe('§4.4/§4.5 a NOTIONAL refusal on the by-market path', () => {
    const DEAL = '000000000000000000000d97'
    // The venue's trailing average sits 0.35% below the level.
    const AVG_BELOW = 0.9965

    const harness = (exchange: ExchangeEnum = ExchangeEnum.binance) => {
      const bot = buildBot({}, exchange)
      const level = 0.004649
      const order = {
        qty: 1075.6, // 5.0005 USDT at the level: right at the minimum
        price: level,
        side: 'SELL',
        newClientOrderId: 'D-RO-0000000000000000000000000a01',
        number: 1,
        type: TypeOrderEnum.dealRegular,
        dealId: DEAL,
        levelNumber: 1,
      }
      const sent: { id: string; qty: number }[] = []
      const reported: string[] = []
      const writtenOff = new Set<string>()
      // A short: the level triggers on a rise. The mixin derives `isLong`
      // from settings, so pin it on the instance.
      Object.defineProperty(bot, 'isLong', { get: () => false })
      bot.allowedMethods = new Set(['checkDCAByMarketLevel'])
      bot.dealsDCAByMarket.set(DEAL, level)
      bot.getDeal = () => ({
        deal: { _id: DEAL, symbol: { symbol: PAIR } },
        currentOrders: [order],
      })
      bot.holdSafetyOrderAgainstOpposingPosition = async () => false
      bot.holdForTokenRatioChange = async () => false
      bot.holdForSpotShortfall = async () => false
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
      bot.sendOrderToExchange = async (o: any) => {
        sent.push({ id: o.clientOrderId, qty: +o.origQty })
        if (+o.origQty * level * AVG_BELOW < MIN_QUOTE) {
          writtenOff.add(o.clientOrderId)
          return 'Filter failure: NOTIONAL'
        }
        return { ...o, status: 'NEW', orderId: '1' }
      }
      bot.handleOrderErrors = (reason: string) => {
        reported.push(reason)
      }
      bot.processFilledOrder = () => undefined
      return { bot, order, sent, reported, level }
    }

    it('raises the refused level once, re-sends it under a fresh id, and it is accepted', async () => {
      const { bot, order, sent, reported, level } = harness()
      await bot.checkDCAByMarketLevel(bot.botId, level * 1.001, PAIR)
      expect(sent).to.have.length(1)
      expect(reported).to.deep.equal([])
      expect(order.qty * level).to.be.at.least(TARGET - 1e-9)
      expect(order.newClientOrderId).to.not.equal(sent[0].id)
      // The next tick re-sends the raised level, which the venue accepts.
      await bot.checkDCAByMarketLevel(bot.botId, level * 1.001, PAIR)
      expect(sent).to.have.length(2)
      expect(sent[1].qty).to.equal(order.qty)
      expect(sent[1].id).to.equal(order.newClientOrderId)
      expect(reported).to.deep.equal([])
      expect(bot.dealsByMarketProcessing.size).to.equal(0)
    })

    it('reports a raised level the venue still refuses, and holds it', async () => {
      const { bot, order, sent, reported, level } = harness()
      // Price ran 3% above the venue's average: even the raised size fails.
      bot.sendOrderToExchange = async (o: any) => {
        sent.push({ id: o.clientOrderId, qty: +o.origQty })
        return 'Filter failure: NOTIONAL'
      }
      for (let i = 0; i < 4; i++) {
        await bot.checkDCAByMarketLevel(bot.botId, level * 1.001, PAIR)
      }
      expect(sent).to.have.length(2)
      expect(reported).to.deep.equal(['Filter failure: NOTIONAL'])
      expect(order.qty * level).to.be.below(TARGET * 1.01)
    })

    it('reports any other refusal as before, without resizing', async () => {
      const { bot, order, sent, reported, level } = harness()
      bot.sendOrderToExchange = async (o: any) => {
        sent.push({ id: o.clientOrderId, qty: +o.origQty })
        return 'Account has insufficient balance for requested action.'
      }
      await bot.checkDCAByMarketLevel(bot.botId, level * 1.001, PAIR)
      await bot.checkDCAByMarketLevel(bot.botId, level * 1.001, PAIR)
      expect(sent).to.have.length(1)
      expect(reported).to.have.length(1)
      expect(order.qty).to.equal(1075.6)
    })

    it('does not resize on a venue that checks the level price', async () => {
      const { bot, order, sent, reported, level } = harness(
        ExchangeEnum.kraken,
      )
      await bot.checkDCAByMarketLevel(bot.botId, level * 1.001, PAIR)
      expect(sent).to.have.length(1)
      expect(reported).to.have.length(1)
      expect(order.qty).to.equal(1075.6)
    })
  })
})

describe('spec 332 — marketMinNotionalQty', () => {
  it('raises the prod refusal shape to minimum × 1.02 on the step', () => {
    const q = marketMinNotionalQty({
      qty: 1075.6,
      price: 0.004649,
      minNotional: 5,
      step: 0.1,
    })
    expect(q).to.equal(1097.1)
    expect(q! * 0.004649).to.be.at.least(TARGET)
  })

  it('returns null at or above the target, and on unsizeable input', () => {
    expect(
      marketMinNotionalQty({ qty: 1100, price: 0.004649, minNotional: 5, step: 0.1 }),
    ).to.equal(null)
    expect(
      marketMinNotionalQty({ qty: 1, price: 0, minNotional: 5, step: 0.1 }),
    ).to.equal(null)
    expect(
      marketMinNotionalQty({ qty: 1, price: 1, minNotional: 0, step: 0.1 }),
    ).to.equal(null)
  })
})
