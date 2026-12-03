process.env.NODE_ENV = 'testing'

/**
 * Spec `355.a-fixed-price-deal-edit-is-ignored-on-a-regular-deal`.
 *
 * Drives the REAL `dcaHelper.getAggregatedSettings` and `getTPOrder` over a
 * minimal base class: no stack, DB, Redis or venue. The numbers are a real
 * regular (non-terminal) DCA deal whose take profit a person set to a fixed
 * price in Edit Deal: average entry 58.78783166550744, `tpPerc` 0.607, fixed
 * price 59.20. The venue got 59.32 (the percentage plus the fee displacement).
 * The market traded above 59.20 but never reached 59.32, so the order never
 * filled.
 * Fixture ids are synthetic — this file is public.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { MathHelper } from '../../utils/math'
import { ExchangeEnum } from '../../../types'
import { createRequire } from 'module'

const DEAL_ID = '0000000000000000000d0355'
const AVG = 58.78783166550744

const BOT_SETTINGS: any = {
  type: 'regular',
  useTp: true,
  useSl: true,
  useMultiTp: false,
  useMultiSl: false,
  trailingTp: false,
  trailingSl: false,
  moveSL: false,
  dealCloseCondition: 'tp',
  dealCloseConditionSL: 'tp',
  multiTp: [],
  tpPerc: '0.607',
  slPerc: '-5',
  baseOrderSize: '10',
  orderSizeType: 'quote',
  indicators: [],
}

/** What the Edit Deal save wrote onto the deal (prod log of the call). */
const EDITED = {
  tpPerc: '0.607',
  multiTp: [
    { target: '0.607', amount: '100', uuid: 'single-target', fixed: '59.20000000' },
  ],
  useFixedTPPrices: true,
  fixedTpPrice: '59.20000000',
}

const EXCHANGE_INFO: any = {
  baseAsset: { minAmount: 0.001, step: 0.001, asset: 'SOL' },
  quoteAsset: { minAmount: 1, step: 0.01, asset: 'EUR' },
  priceAssetPrecision: 2,
}

class FakeBase {
  math = new MathHelper()
  botId = 'bot'
  userId = 'user'
  isLong = true
  futures = false
  coinm = false
  combo = false
  kucoinSpot = false
  zeroFee = false
  isBitget = false
  tpAr = false
  slAr = false
  scaleAr = false
  botType = 'dca'
  data: any = {
    settings: BOT_SETTINGS,
    exchange: ExchangeEnum.kraken,
    flags: [],
    paperContext: false,
  }
  constructor(..._a: any[]) {}
}

const loadModule = createRequire(__filename)
let Helper: any

const dealWith = (settings: Record<string, unknown>): any => ({
  _id: DEAL_ID,
  symbol: { symbol: 'SOLEUR', baseAsset: 'SOL', quoteAsset: 'EUR' },
  status: 'open',
  size: 100,
  tpHistory: [],
  reduceFunds: [],
  funds: [],
  lastPrice: 58.9,
  avgPrice: AVG,
  initialPrice: 60,
  settings: { ...BOT_SETTINGS, avgPrice: AVG, ...settings },
  currentBalances: { base: 100, quote: 0 },
  initialBalances: { base: 0, quote: 5879 },
})

const buildBot = (deal: any) => {
  const orders = [
    {
      clientOrderId: 'D-BO-test',
      dealId: DEAL_ID,
      typeOrder: 'dealStart',
      status: 'FILLED',
      origQty: '100',
      executedQty: '100',
      price: `${AVG}`,
      side: 'BUY',
      updateTime: 1,
    },
  ]
  class TestBot extends Helper {
    getDeal(id: string) {
      return id === DEAL_ID
        ? { deal, initialOrders: [], currentOrders: [] }
        : undefined
    }
    getOrdersByStatusAndDealId({ status, dealId }: any) {
      const wanted = status ? [status].flat() : undefined
      return orders.filter(
        (o) =>
          (!dealId || o.dealId === dealId) &&
          (!wanted || wanted.includes(o.status)),
      )
    }
    async replaceBotSettings(s: any) {
      return s
    }
    async getExchangeInfo() {
      return EXCHANGE_INFO
    }
    async getUserFee() {
      return { maker: 0.0015, taker: 0.0015 }
    }
    async baseAssetPrecision() {
      return 3
    }
    async getUsdRate() {
      return 1
    }
    async getLatestPrice() {
      return deal.lastPrice
    }
    async profitBase() {
      return false
    }
    getPendingReduceFunds() {
      return { base: 0, quote: 0 }
    }
    getOrderId(prefix: string) {
      return `${prefix}-test`
    }
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    handleErrors() {}
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  return new TestBot()
}

const tpPrice = async (deal: any) => {
  const bot: any = buildBot(deal)
  const tps = await bot.getTPOrder(
    deal.symbol.symbol,
    deal.lastPrice,
    [],
    deal.avgPrice,
    deal.initialPrice,
    DEAL_ID,
    deal,
  )
  return tps?.[0]?.price
}

describe('fixed-price deal edit on a regular deal (spec 355)', () => {
  before(function () {
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })

  it('§1.1.1 a take profit set as a price in Edit Deal rests at that price', async () => {
    const deal = dealWith({
      ...EDITED,
      changedKeys: ['fixedTpPrice', 'tpPerc', 'useFixedTPPrices'],
    })
    expect(await tpPrice(deal)).to.equal(59.2)
  })

  it('§1.1.2 a fixed price merely copied from the bot is still ignored', async () => {
    // Same flags on the deal, but the bot carries them too, so nothing marks
    // them as the person's choice: the percentage applies, as before.
    const deal = dealWith({ ...EDITED, changedKeys: [] })
    const p = await tpPrice(deal)
    expect(p).to.not.equal(59.2)
    expect(p).to.be.closeTo(AVG * 1.00607, 0.2)
  })

  it('§1.1.3 a stop loss set as a price in Edit Deal is honoured', async () => {
    const bot: any = buildBot(undefined)
    const s = await bot.getAggregatedSettings(
      dealWith({
        useFixedSLPrices: true,
        fixedSlPrice: '55',
        changedKeys: ['fixedSlPrice', 'useFixedSLPrices'],
      }),
    )
    expect(s.useFixedSLPrices).to.equal(true)
  })

  it('§1.1.3 …but not when trailing SL is on', async () => {
    const bot: any = buildBot(undefined)
    const s = await bot.getAggregatedSettings(
      dealWith({
        useFixedSLPrices: true,
        fixedSlPrice: '55',
        trailingSl: true,
        changedKeys: ['fixedSlPrice', 'trailingSl', 'useFixedSLPrices'],
      }),
    )
    expect(s.useFixedSLPrices).to.equal(false)
  })
})
