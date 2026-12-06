process.env.NODE_ENV = 'testing'

/**
 * A combo minigrid that sold out and was left far above a falling market
 * regenerates its ladder on every load and sends its lowest buy. A venue with
 * a limit-price band refuses it, and the band re-price (spec 246) then moved
 * that months-old level to today's market, where it filled roughly 45 % below
 * the level. A level outside its minigrid's range by more than one grid step
 * is not re-priced; a level the market just ran through inside the range
 * still is, and so is an exit, which closes exposure the deal holds (spec 246
 * unchanged there).
 *
 * Enforces main-app specs/388. Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { StatusEnum, ExchangeEnum, BotMarginTypeEnum } from '../../types'
import { MathHelper } from '../utils/math'
import { isMarketBeyondMinigridRange } from './priceBandReprice'

// The prod minigrid: 107233.2 – 111891.98, 5 levels (step 931.756).
const RANGE = { lowPrice: 107233.2, topPrice: 111891.98, levels: 5 }
const STEP = (RANGE.topPrice - RANGE.lowPrice) / RANGE.levels
const MINIGRID = 'mg-sold-out'
const OKX_BAND = 'The highest price limit for the buy leg is 76,412.3.'

describe('spec 388 §4.1 isMarketBeyondMinigridRange', () => {
  const at = (
    side: 'BUY' | 'SELL',
    market: number,
    level = NaN,
    isLong = side === 'BUY',
  ) => isMarketBeyondMinigridRange({ side, isLong, market, level, ...RANGE })

  it('a buy is held when the market is more than a step below the range', () => {
    expect(at('BUY', 59584, 107233.2)).to.equal(true)
    expect(at('BUY', RANGE.lowPrice - STEP - 1, 107233.2)).to.equal(true)
  })
  it('a buy within one step of the range is not held', () => {
    expect(at('BUY', RANGE.lowPrice - STEP + 1, 107233.2)).to.equal(false)
    expect(at('BUY', 108000, 108338.1)).to.equal(false)
  })
  it('a sell is held when the market is more than a step above the range', () => {
    expect(at('SELL', RANGE.topPrice + STEP + 1, 111891.98)).to.equal(true)
    expect(at('SELL', RANGE.topPrice + STEP - 1, 111891.98)).to.equal(false)
  })
  it('an exit is never held: a long sell above the range, a short buy below it', () => {
    expect(at('SELL', RANGE.topPrice + 10 * STEP, 111891.98, true)).to.equal(
      false,
    )
    expect(at('BUY', 59584, 107233.2, false)).to.equal(false)
  })
  it('measures from a level outside the range, not past it', () => {
    // A displaced sell above topPrice: one step from the level, not the top.
    expect(at('SELL', 113000, 112071)).to.equal(false)
  })
  it('unknown or invalid settings never hold', () => {
    for (const bad of [
      { lowPrice: 0 },
      { topPrice: NaN },
      { levels: 0 },
      { lowPrice: 2, topPrice: 1 },
    ]) {
      expect(
        isMarketBeyondMinigridRange({
          side: 'BUY',
          isLong: true,
          market: 1,
          level: 5,
          ...RANGE,
          ...bad,
        }),
      ).to.equal(false)
    }
  })
})

let Helper: any

const makeBot = (market: number, minigrid: any, isLong = true) => {
  const bot: any = Object.create(Helper.prototype)
  const venueCalls: any[] = []
  const reports: any[] = []
  const logs: string[] = []
  Object.assign(bot, {
    botId: 'b1',
    userId: 'u1',
    orders: new Map(),
    ordersKeys: new Set(),
    canceledMap: new Map(),
    unknownOrderInFlight: new Map(),
    minigrids: new Map(minigrid ? [[MINIGRID, minigrid]] : []),
    math: new MathHelper(),
    venueCalls,
    reports,
    logs,
    data: {
      exchange: ExchangeEnum.okx,
      exchangeUUID: '',
      paperContext: false,
      settings: { leverage: 1, marginType: BotMarginTypeEnum.cross },
      flags: [],
      notEnoughBalance: undefined,
    },
    exchange: {
      openOrder: async (req: any) => {
        venueCalls.push({ ...req })
        return +req.price === 107233.2
          ? { status: StatusEnum.notok, reason: OKX_BAND, data: null }
          : +req.price === 109000
            ? {
                status: StatusEnum.notok,
                reason: 'The highest price limit for the buy leg is 108,700.0.',
                data: null,
              }
            : {
                status: StatusEnum.ok,
                reason: null,
                data: {
                  ...gridBuy(),
                  clientOrderId: req.newClientOrderId,
                  price: `${req.price}`,
                  orderId: '900001',
                  status: 'NEW',
                  executedQty: '0',
                  updateTime: Date.now(),
                },
              }
      },
      getOrder: async () => ({
        status: StatusEnum.notok,
        reason: 'Order not found',
        data: null,
      }),
      returnBad: () => (e: Error) => ({
        status: StatusEnum.notok,
        reason: e.message,
        data: null,
      }),
    },
    ordersDb: {
      readData: async () => ({ status: StatusEnum.ok, data: { result: null } }),
      createData: async (d: any) => ({
        status: StatusEnum.ok,
        data: { result: d },
      }),
      updateData: async () => ({ status: StatusEnum.ok, data: null }),
      deleteManyData: async () => ({ status: StatusEnum.ok, data: null }),
    },
    sharedStream: { addOrder: () => undefined, removeOrder: () => undefined },
    botEventDb: { createData: async () => ({ status: StatusEnum.ok }) },
    startMethod: () => 'id',
    endMethod: () => undefined,
    handleLog: (m: string) => logs.push(m),
    handleWarn: () => undefined,
    handleDebug: () => undefined,
    handleErrors: () => undefined,
    handleOrderErrors: () => undefined,
    processError: async (...args: any[]) => {
      reports.push({ subType: args[1], message: args[5] })
    },
    updateData: () => undefined,
    emit: () => undefined,
    setOrdersToRedis: () => undefined,
    setOrderByStatus: () => undefined,
    removeOrderByStatus: () => undefined,
    setOrderByDeal: () => undefined,
    removeOrderByDeal: () => undefined,
    markDealStartBlocked: async () => undefined,
    needToSendOrder: () => true,
    isComplianceGateable: () => false,
    isErrorNotEnoughBalance: () => false,
    getErrorSubType: (r: string) =>
      /price limit for the/i.test(r) ? 'Order price' : 'Uncategorized',
    getLatestPrice: async () => market,
    getNotEnoughOrdersIdByOrder: () => 'BTC-USDT-BUY',
    convertOrderExecutedQty: async (o: any) => o.executedQty,
    getUserFee: async () => ({ maker: 0.001, taker: 0.001 }),
    getExchangeInfo: async () => ({
      priceAssetPrecision: 1,
      baseAsset: { maxMarketAmount: 1e12, precision: 8, step: 0.00000001 },
      quoteAsset: { minAmount: 1, precision: 8 },
    }),
  })
  for (const [name, value] of Object.entries({
    isBitget: false,
    futures: false,
    coinm: false,
    sizedInContracts: false,
    isRealBinanceFutures: false,
    kucoinFutures: false,
    kucoinFullFutures: false,
    currentLeverage: 1,
    serviceRestart: false,
    secondRestart: false,
    ignoreErrors: false,
    isLong,
  })) {
    Object.defineProperty(bot, name, { value, configurable: true })
  }
  return bot
}

const minigrid = (range = RANGE) => ({
  schema: { _id: MINIGRID, status: 'range', settings: { ...range } },
})

const gridBuy = (price = 107233.2): any => ({
  clientOrderId: `CMB-GR-${price}`,
  symbol: 'BTC-USDT',
  side: 'BUY',
  type: 'LIMIT',
  status: 'NEW',
  orderId: '-1',
  origQty: '0.00005',
  price: `${price}`,
  origPrice: `${price}`,
  exchange: ExchangeEnum.okx,
  typeOrder: 'dealGrid',
  dealId: 'deal1',
  minigridId: MINIGRID,
  reduceOnly: false,
  positionSide: undefined,
})

describe('spec 388 a stale minigrid level is not moved to the market', () => {
  before(function () {
    this.timeout(240000)
    Helper = createRequire(__filename)('./comboHelper').default()
  })

  it('§4.2 a sold-out minigrid far above the market is refused once and left idle', async () => {
    const bot = makeBot(59584, minigrid())
    const order = gridBuy()
    await bot.sendOrderToExchange(order)
    expect(bot.venueCalls.map((c: any) => +c.price)).to.deep.equal([107233.2])
    expect(order.price, 'not re-priced').to.equal('107233.2')
    expect(bot.reports, 'stays the non-erroring Order price').to.have.length(0)
    expect(bot.logs.join('\n')).to.contain('outside its minigrid')
  })

  it('§4.3 a level the market just ran through inside the range is re-priced as before (spec 246)', async () => {
    const range = { lowPrice: 108000, topPrice: 112000, levels: 5 }
    const bot = makeBot(108600, minigrid(range))
    await bot.sendOrderToExchange(gridBuy(109000))
    expect(bot.venueCalls.map((c: any) => +c.price)).to.deep.equal([
      109000, 108600,
    ])
  })

  it('§4.3 a short deal buying back below its minigrid is re-priced as before (spec 246)', async () => {
    const bot = makeBot(59584, minigrid(), false)
    await bot.sendOrderToExchange(gridBuy())
    expect(bot.venueCalls.map((c: any) => +c.price)).to.deep.equal([
      107233.2, 59584,
    ])
    expect(bot.logs.join('\n')).not.to.contain('outside its minigrid')
  })

  it('§4.3 a minigrid the engine does not hold is re-priced as before', async () => {
    const bot = makeBot(59584, undefined)
    await bot.sendOrderToExchange(gridBuy())
    expect(bot.venueCalls.map((c: any) => +c.price)).to.deep.equal([
      107233.2, 59584,
    ])
  })
})
