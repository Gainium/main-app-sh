process.env.NODE_ENV = 'testing'

/**
 * Spec 509. A Kraken spot fill report that names no pair, and the grid restart
 * that follows it. Driven over the real `convertExecutionReportToOrder`,
 * `mergeCommonOrderWithOrder`, `loadOrders`, `generateCurrentGrids` and
 * `findDiff`. Identifiers are synthetic: this file is public.
 *
 * Run: `npm test` (mocha). No network / DB.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../utils/math'
import {
  ExchangeEnum,
  OrderSideEnum,
  TypeOrderEnum,
  type CommonOrder,
  type ExecutionReport,
  type Grid,
  type Order,
} from '../../types'

const PAIR = 'ABC-USDC'
const ID = 'GRID-RO-0000000509'
const QTY = '500'
const QUOTE = '36.805'
const AT = 1790000000000

const pairInfo = {
  pair: PAIR,
  baseAsset: { name: 'ABC', minAmount: 1, step: 1e-8, maxAmount: 1e9 },
  quoteAsset: { name: 'USDC', minAmount: 0.5 },
  priceAssetPrecision: 5,
}

const row = (over: Partial<Order> = {}) =>
  ({
    symbol: PAIR,
    baseAsset: 'ABC',
    quoteAsset: 'USDC',
    orderId: 'OAAAAA-BBBBB-CCCCCC',
    clientOrderId: ID,
    typeOrder: TypeOrderEnum.regular,
    type: 'LIMIT',
    side: 'BUY',
    price: '0.07361',
    origPrice: '0.07361',
    origQty: QTY,
    executedQty: '0',
    cummulativeQuoteQty: '0',
    status: 'NEW',
    updateTime: AT - 1000,
    exchange: ExchangeEnum.kraken,
    exchangeUUID: '',
    botId: 'b',
    userId: 'u',
    ...over,
  }) as unknown as Order

/** The row as the defect stored it. */
const damaged = (over: Partial<Order> = {}) =>
  row({
    status: 'FILLED',
    price: '0.07',
    executedQty: QTY,
    cummulativeQuoteQty: QUOTE,
    updateTime: AT,
    ...over,
  } as Partial<Order>)

const report = (symbol: string): ExecutionReport =>
  ({
    eventType: 'executionReport',
    eventTime: AT,
    orderTime: AT,
    newClientOrderId: ID,
    originalClientOrderId: ID,
    orderId: 'OAAAAA-BBBBB-CCCCCC',
    orderStatus: 'FILLED',
    orderType: 'LIMIT',
    price: '0.07361',
    quantity: QTY,
    side: 'BUY',
    symbol,
    totalTradeQuantity: QTY,
    totalQuoteTradeQuantity: QUOTE,
  }) as unknown as ExecutionReport

const loadModule = createRequire(__filename)
let Main: any
let Grid_: any

const common = (bot: any, exchange: ExchangeEnum, known: boolean) => {
  bot.botId = 'b'
  bot.userId = 'u'
  bot.math = new MathHelper()
  bot.data = { exchange, exchangeUUID: '', settings: {} }
  bot.getExchangeInfo = async (s: string) =>
    known && s === PAIR ? pairInfo : undefined
  for (const m of ['handleLog', 'handleDebug', 'handleWarn', 'handleErrors']) {
    bot[m] = () => undefined
  }
  return bot
}

const makeConverter = (exchange = ExchangeEnum.kraken, known = true) => {
  const bot = common(Object.create(Main.prototype), exchange, known)
  bot.getOrderFromMap = () => row({ exchange })
  return bot
}

const SETTINGS = {
  pair: PAIR,
  lowPrice: 0.07,
  topPrice: 0.09,
  levels: 10,
  gridType: 'geometric',
  sellDisplacement: 0,
  budget: 500,
  updatedBudget: true,
  newBalance: true,
  profitCurrency: 'quote',
  orderFixedIn: 'quote',
  useOrderInAdvance: false,
  ordersInAdvance: 6,
  futures: false,
  feeOrder: true,
}

/** A grid worker that has just loaded its rows. */
const loadGrid = async ({
  exchange = ExchangeEnum.kraken,
  serviceRestart = true,
  cached = null as Order | null,
  stored = null as Order | null,
}) => {
  const bot = common(Object.create(Grid_.prototype), exchange, true)
  bot.data = {
    exchange,
    exchangeUUID: '',
    settings: SETTINGS,
    created: new Date('2026-12-01'),
    initialPriceStart: 0.08,
  }
  bot.restart = true
  bot.serviceRestart = serviceRestart
  bot.startMethod = () => 'm'
  bot.endMethod = () => undefined
  bot._loadOrders = async () => [cached ?? stored]
  bot.getFromRedis = async () => cached
  bot.redis = {}
  bot.setToRedis = (k: string, v: unknown) => (bot.redis[k] = v)
  bot.removeFromRedis = () => undefined
  bot.setOrder = () => undefined
  bot.ordersDb = { readData: async () => ({ data: { result: stored } }) }
  bot.transactionDb = { readData: async () => ({ data: { result: [] } }) }
  bot.getUserFee = async () => ({ maker: 0.002, taker: 0.004 })
  let n = 0
  bot.getOrderId = () => `NEW-${n++}`
  await bot.loadOrders()
  return bot
}

const RESTING_SELLS = [
  0.07548, 0.0774, 0.07937, 0.08139, 0.08346, 0.08559, 0.08777, 0.09,
]
const resting = (prices: number[], side: OrderSideEnum) =>
  prices.map((price) => ({ price, side, qty: 1 }) as unknown as Grid)

/** The orders a restart cancels and places, from the loaded anchor. */
const restartDiff = async (bot: any, live: Grid[]) => {
  await bot.generateGrids()
  await bot.generateCurrentGrids(+bot.lastFilled.price, OrderSideEnum.buy)
  return bot.findDiff(bot.grids, live, true) as { new: Grid[]; cancel: Grid[] }
}

describe('a fill report that names no pair (spec 509)', () => {
  before(function () {
    this.timeout(180000)
    Main = loadModule('./main').default
    Grid_ = loadModule('./helper').default()
  })

  it('§4.1 prices the fill with the stored order pair', async () => {
    const o = await makeConverter().convertExecutionReportToOrder(
      report(''),
      true,
    )
    expect(o.price).to.equal('0.07361')
    expect(o.status).to.equal('FILLED')
    expect(o.cummulativeQuoteQty).to.equal(QUOTE)
  })

  it('§4.1 does the same for a pair it does not recognise', async () => {
    const o = await makeConverter().convertExecutionReportToOrder(
      report('XABC/USDC'),
      true,
    )
    expect(o.price).to.equal('0.07361')
  })

  it('§4.2 keeps the average unrounded when no precision is known', async () => {
    const o = await makeConverter(
      ExchangeEnum.kraken,
      false,
    ).convertExecutionReportToOrder(report(''), true)
    expect(+o.price).to.be.closeTo(0.07361, 1e-9)
  })

  it('§4.2 an order read back from the venue follows the same rule', async () => {
    const bot = makeConverter(ExchangeEnum.kraken, false)
    const o = await bot.mergeCommonOrderWithOrder(
      {
        ...row(),
        status: 'FILLED',
        executedQty: QTY,
        cummulativeQuoteQty: QUOTE,
      } as unknown as CommonOrder,
      row(),
    )
    expect(+o.price).to.be.closeTo(0.07361, 1e-9)
  })

  for (const exchange of [ExchangeEnum.kraken, ExchangeEnum.binance]) {
    it(`§4.3 a named pair is priced as before on ${exchange}`, async () => {
      const o = await makeConverter(exchange).convertExecutionReportToOrder(
        report(PAIR),
        true,
      )
      expect(o.price).to.equal('0.07361')
    })
  }

  it('§4.4 a service restart corrects the cached copy, and rewrites it', async () => {
    const bot = await loadGrid({ cached: damaged() })
    expect(bot.lastFilled.price).to.equal('0.07361')
    expect(bot.redis.lastFilled.price).to.equal('0.07361')
  })

  it('§4.4 a service restart with no cached copy corrects the stored row', async () => {
    const bot = await loadGrid({ stored: damaged() })
    expect(bot.lastFilled.price).to.equal('0.07361')
  })

  it('§4.4 a restart by the user corrects the stored row', async () => {
    const bot = await loadGrid({ serviceRestart: false, stored: damaged() })
    expect(bot.lastFilled.price).to.equal('0.07361')
  })

  for (const [name, exchange, over] of [
    ['a right price', ExchangeEnum.kraken, { price: '0.07361' }],
    [
      'a price that is not the rounded average',
      ExchangeEnum.kraken,
      { price: '0.0736' },
    ],
    [
      'a row without a total',
      ExchangeEnum.kraken,
      { cummulativeQuoteQty: '0' },
    ],
    ['another venue', ExchangeEnum.binance, {}],
  ] as [string, ExchangeEnum, Partial<Order>][]) {
    it(`§4.5 leaves the last fill alone: ${name}`, async () => {
      const cached = damaged({ exchange, ...over })
      const bot = await loadGrid({ exchange, cached })
      expect(bot.lastFilled.price).to.equal(cached.price)
    })
  }

  it('§4.6 a restart keeps the live buys below the filled level', async () => {
    const bot = await loadGrid({ cached: damaged() })
    const diff = await restartDiff(bot, [
      ...resting(RESTING_SELLS, OrderSideEnum.sell),
      ...resting([0.07, 0.07178], OrderSideEnum.buy),
    ])
    expect(diff.cancel).to.deep.equal([])
    expect(diff.new).to.deep.equal([])
  })

  it('§4.6 a grid that already lost them places exactly those buys', async () => {
    const bot = await loadGrid({ cached: damaged() })
    const diff = await restartDiff(
      bot,
      resting(RESTING_SELLS, OrderSideEnum.sell),
    )
    expect(diff.cancel).to.deep.equal([])
    expect(diff.new.map((g) => [g.side, g.price])).to.deep.equal([
      ['BUY', 0.07],
      ['BUY', 0.07178],
    ])
  })
})
