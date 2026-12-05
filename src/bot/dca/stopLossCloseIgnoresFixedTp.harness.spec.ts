process.env.NODE_ENV = 'testing'

/**
 * Spec `362.stop-loss-close-sent-at-the-fixed-take-profit-price`.
 *
 * Drives the REAL `dcaHelper.prepareTpOrder` and `getTPOrder` over a minimal
 * base class: no stack, DB, Redis or venue. The numbers are a real terminal
 * LONG on a perp venue: average entry 3642.7, fixed take profit 59437, stop
 * loss fired with the market at 3632.55. The close went out priced at 59437,
 * which a price-bounded IOC can never fill.
 * Fixture ids are synthetic — this file is public.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { MathHelper } from '../../utils/math'
import { ExchangeEnum } from '../../../types'
import { createRequire } from 'module'

const DEAL_ID = '0000000000000000000d0362'
const AVG = 3642.7
const MARKET = 3632.55
const FIXED_TP = 59437

const TERMINAL: any = {
  type: 'terminal',
  terminalDealType: 'smart',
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
  multiSl: [],
  tpPerc: '1531.67',
  slPerc: '-0.19',
  useFixedTPPrices: true,
  fixedTpPrice: `${FIXED_TP}`,
  useFixedSLPrices: true,
  fixedSlPrice: '3635.9',
  baseOrderSize: '10',
  orderSizeType: 'base',
  indicators: [],
}

const EXCHANGE_INFO: any = {
  pair: 'xyz:GOLD-USDC',
  baseAsset: { minAmount: 0.0001, step: 0.0001, asset: 'xyz:GOLD' },
  quoteAsset: { minAmount: 10, step: 0.01, asset: 'USDC' },
  priceAssetPrecision: 2,
}

const makeBase = (long: boolean, settings: any) =>
  class FakeBase {
    math = new MathHelper()
    botId = 'bot'
    userId = 'user'
    isLong = long
    futures = true
    coinm = false
    combo = false
    kucoinSpot = false
    zeroFee = false
    isBitget = false
    tpAr = false
    slAr = false
    scaleAr = false
    botType = 'dca'
    shortCloseCarryInOrder = new Map()
    shortCloseBelowMinimum = new Map()
    data: any = {
      settings,
      exchange: ExchangeEnum.hyperliquidLinear,
      flags: [],
      paperContext: false,
    }
    constructor(..._a: any[]) {}
  }

const loadModule = createRequire(__filename)
let factory: any

const dealWith = (settings: any, isLong: boolean, avg = AVG): any => ({
  _id: DEAL_ID,
  symbol: { symbol: 'xyz:GOLD-USDC', baseAsset: 'xyz:GOLD', quoteAsset: 'USDC' },
  status: 'open',
  size: 0.0108,
  tpHistory: [],
  reduceFunds: [],
  funds: [],
  lastPrice: MARKET,
  avgPrice: avg,
  initialPrice: avg,
  settings: { ...settings, avgPrice: avg },
  currentBalances: { base: 0.0108, quote: 0 },
  initialBalances: { base: 0, quote: 0.0108 * avg },
  strategy: isLong ? 'LONG' : 'SHORT',
})

const buildBot = (isLong: boolean, botSettings: any, deal: any) => {
  const Helper = factory(makeBase(isLong, botSettings))
  const orders = [
    {
      clientOrderId: 'D-BO-test',
      dealId: DEAL_ID,
      typeOrder: 'dealStart',
      status: 'FILLED',
      origQty: '0.0108',
      executedQty: '0.0108',
      price: `${deal.avgPrice}`,
      side: isLong ? 'BUY' : 'SELL',
      updateTime: 1,
    },
  ]
  class TestBot extends Helper {
    // The helper declares its own `isLong` field, which overrides the base's.
    public isLong = isLong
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
      return { maker: 0.00015, taker: 0.00045 }
    }
    async baseAssetPrecision() {
      return 4
    }
    async getUsdRate() {
      return 1
    }
    async getLatestPrice() {
      return deal.lastPrice
    }
    // spec 374: the close path prices through getFreshPrice
    async getFreshPrice() {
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
  return new TestBot() as any
}

const closeOrder = async (
  isLong: boolean,
  opts: { slSource?: boolean; sl?: boolean; settings?: any; deal?: any } = {},
) => {
  const settings = opts.settings ?? TERMINAL
  const deal = opts.deal ?? dealWith(settings, isLong)
  const bot = buildBot(isLong, settings, deal)
  return bot.prepareTpOrder(
    { deal, initialOrders: [], currentOrders: [] },
    opts.slSource ?? false,
    opts.sl ?? false,
  )
}

describe('stop-loss close on a fixed take-profit deal (spec 362)', () => {
  before(function () {
    this.timeout(180000)
    factory = loadModule('../dcaHelper').default
  })

  it('§1.1.1 LONG: the stop-loss market close is priced at the market', async () => {
    const o = await closeOrder(true, { sl: true })
    expect(o?.sl).to.equal(true)
    expect(o?.price).to.equal(MARKET)
  })

  it('§1.1.2 SHORT: the stop-loss market close is priced at the market', async () => {
    const settings = { ...TERMINAL, fixedTpPrice: '100', tpPerc: '-97' }
    const o = await closeOrder(false, {
      sl: true,
      settings,
      deal: dealWith(settings, false, 3620),
    })
    expect(o?.price).to.equal(MARKET)
  })

  it('§1.1.2 multi-target stop loss (slSource) is priced at the market', async () => {
    const o = await closeOrder(true, { slSource: true, sl: true })
    expect(o?.price).to.equal(MARKET)
  })

  it('§1.1.2 a fixed take profit set in Edit Deal (spec 355) does not price the stop-loss close', async () => {
    const regular = {
      ...TERMINAL,
      type: 'regular',
      useFixedTPPrices: false,
      fixedTpPrice: undefined,
      useFixedSLPrices: false,
      fixedSlPrice: undefined,
      tpPerc: '1',
    }
    const deal = dealWith(
      {
        ...regular,
        useFixedTPPrices: true,
        fixedTpPrice: `${FIXED_TP}`,
        changedKeys: ['fixedTpPrice', 'useFixedTPPrices'],
      },
      true,
    )
    const bot = buildBot(true, regular, deal)
    // Precondition: the edit is honoured for the resting take profit.
    const resting = await bot.getTPOrder(
      deal.symbol.symbol,
      MARKET,
      [],
      deal.avgPrice,
      deal.initialPrice,
      DEAL_ID,
      deal,
    )
    expect(resting?.[0]?.price).to.equal(FIXED_TP)
    const o = await closeOrder(true, { sl: true, settings: regular, deal })
    expect(o?.price).to.equal(MARKET)
  })

  it('§1.1.3 the resting take profit is still at the fixed price', async () => {
    const deal = dealWith(TERMINAL, true)
    const bot = buildBot(true, TERMINAL, deal)
    const tps = await bot.getTPOrder(
      deal.symbol.symbol,
      MARKET,
      [],
      deal.avgPrice,
      deal.initialPrice,
      DEAL_ID,
      deal,
    )
    expect(tps?.[0]?.price).to.equal(FIXED_TP)
  })

  // Spec `363`. `closeDealById` sends every close but a close by limit as a
  // MARKET order and says so through `prepareComboCloseAfterSweep`.
  const closeVia = async (isLong: boolean, marketClose: boolean) => {
    const deal = dealWith(TERMINAL, isLong)
    const bot = buildBot(isLong, TERMINAL, deal)
    return bot.prepareComboCloseAfterSweep(
      { deal, initialOrders: [], currentOrders: [] },
      false,
      false,
      marketClose,
    )
  }

  it('spec 363 §1.1 LONG: a manual / timer / webhook market close is priced at the market', async () => {
    const o = await closeVia(true, true)
    expect(o?.sl).to.equal(false)
    expect(o?.price).to.equal(MARKET)
  })

  it('spec 363 §1.1 SHORT: a market close is priced at the market', async () => {
    const settings = { ...TERMINAL, fixedTpPrice: '100', tpPerc: '-97' }
    const deal = dealWith(settings, false, 3620)
    const bot = buildBot(false, settings, deal)
    const o = await bot.prepareComboCloseAfterSweep(
      { deal, initialOrders: [], currentOrders: [] },
      false,
      false,
      true,
    )
    expect(o?.price).to.equal(MARKET)
  })

  it('spec 363 §1.2 a close by limit keeps the fixed take-profit price', async () => {
    const o = await closeVia(true, false)
    expect(o?.sl).to.equal(false)
    expect(o?.price).to.equal(FIXED_TP)
  })

  it('§1.1.3 a close that is neither a stop loss nor a market close keeps the fixed price', async () => {
    const o = await closeOrder(true)
    expect(o?.sl).to.equal(false)
    expect(o?.price).to.equal(FIXED_TP)
  })
})
