process.env.NODE_ENV = 'testing'

/**
 * Merging DCA deals keeps the sources' executed reduce-funds.
 *
 * The merge rebuilt the merged deal from its sources' filled orders but never
 * carried `reduceFunds`. The take profit is sized as the entry volume less
 * `reduceFunds`, so on a merged deal whose sources had withdrawn part of their
 * position the take profit closed what the sources had ENTERED: on a futures
 * short, a BUY larger than the short it closes. A merge of a merged deal lost
 * them again, because that source's own list was already empty.
 *
 * Drives the REAL `mergeDealsBody` up to the merged deal's write, and the REAL
 * `getTPOrder` on the deal it writes (DCA, USDⓈ-M futures short). Fixture ids
 * are synthetic — this file is public.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../../utils/math'
import { ExchangeEnum, StatusEnum } from '../../../types'
import { mergedReduceFunds } from './reduceFundsFill'

const A = 'aaaaaaaaaaaaaaaaaaaa00a1'
const B = 'aaaaaaaaaaaaaaaaaaaa00b1'
const MERGED = 'aaaaaaaaaaaaaaaaaaaa00c1'

const settings: any = {
  pair: ['SKYUSDT'],
  strategy: 'SHORT',
  useTp: true,
  useSl: false,
  useMultiTp: false,
  useMultiSl: false,
  trailingTp: false,
  dealCloseCondition: 'tp',
  dealCloseConditionSL: 'tp',
  multiTp: [],
  tpPerc: '1',
  slPerc: '3',
  baseOrderSize: '1000',
  orderSizeType: 'base',
  ordersCount: 1,
  indicators: [],
  futures: true,
  marginType: 'inherit',
  leverage: 1,
}
const info = {
  pair: 'SKYUSDT',
  baseAsset: { name: 'SKY', minAmount: 1, step: 1, asset: 'SKY' },
  quoteAsset: { name: 'USDT', minAmount: 5, step: 0.01, asset: 'USDT' },
  priceAssetPrecision: 5,
}

const order = (
  dealId: string,
  id: string,
  typeOrder: string,
  side: string,
  qty: string,
  price: string,
  extra: any = {},
) => ({
  clientOrderId: id,
  dealId,
  symbol: 'SKYUSDT',
  typeOrder,
  side,
  status: 'FILLED',
  origQty: qty,
  executedQty: qty,
  price,
  updateTime: 1,
  ...extra,
})

// Source A: short 1,000, then withdrew 400 (a reduce-funds BUY). Holds 600.
// Source B: short 600. Merged: entered 1,600, holds 1,200.
const sourceOrders = () => [
  order(A, 'A-BO', 'dealStart', 'SELL', '1000', '0.07'),
  order(A, 'A-TPR', 'dealTP', 'BUY', '400', '0.074', {
    reduceFundsId: 'rf-a',
  }),
  order(B, 'B-BO', 'dealStart', 'SELL', '600', '0.06'),
]
const sourceDeals = () => [
  {
    _id: A,
    botId: 'bot',
    status: 'open',
    strategy: 'SHORT',
    symbol: { symbol: 'SKYUSDT' },
    flags: [],
    tpHistory: [],
    reduceFunds: [{ price: 0.074, qty: 400 }],
    pendingReduceFunds: [],
  },
  {
    _id: B,
    botId: 'bot',
    status: 'open',
    strategy: 'SHORT',
    symbol: { symbol: 'SKYUSDT' },
    flags: [],
    tpHistory: [],
    reduceFunds: [],
    pendingReduceFunds: [],
  },
]

class FakeBase {
  math = new MathHelper()
  botId = 'bot'
  userId = 'user'
  isLong = false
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
  singlePositionActive = false
  data: any = {
    settings,
    exchange: ExchangeEnum.binanceUsdm,
    exchangeUUID: 'uuid',
    flags: [],
    paperContext: true,
  }
  constructor(..._a: any[]) {}
}

let Helper: any

const buildBot = (orders: any[], deals: Map<string, any>) => {
  class TestBot extends Helper {
    getDeal(id: string) {
      const deal = deals.get(id)
      return deal ? { deal, initialOrders: [], currentOrders: [] } : undefined
    }
    getOrdersByStatusAndDealId({
      status,
      dealId,
    }: {
      status?: string | string[]
      dealId?: string
    }) {
      const wanted = status ? [status].flat() : undefined
      return orders.filter(
        (o) =>
          (!dealId || o.dealId === dealId) &&
          (!wanted || wanted.includes(o.status)),
      )
    }
    async getAggregatedSettings() {
      return settings
    }
    async getExchangeInfo() {
      return info
    }
    async getUserFee() {
      return { maker: 0, taker: 0 }
    }
    async baseAssetPrecision() {
      return 0
    }
    async getUsdRate() {
      return 1
    }
    async getLatestPrice() {
      return 0.065
    }
    async profitBase() {
      return false
    }
    getOrderId(prefix: string) {
      return `${prefix}-test`
    }
    shouldProceed() {
      return true
    }
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    async handleErrors(e: string) {
      throw new Error(e)
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  const bot = new TestBot()
  // The DCA class declares `isLong = true` itself, over the base's field.
  bot.isLong = false
  return bot
}

/** Runs the real merge up to the merged deal's write and returns that deal. */
const mergeAndCapture = async (orders: any[], deals: any[]) => {
  const bot: any = buildBot(orders, new Map())
  let written: any
  bot.dealsDb = {
    readData: async () => ({
      status: StatusEnum.ok,
      data: { result: deals },
    }),
    createData: async (d: any) => {
      written = d
      // Stop here: everything after the write is the sources' cancel.
      return { status: StatusEnum.notok, reason: 'captured' }
    },
  }
  bot.db = {
    readData: async () => ({
      status: StatusEnum.ok,
      data: { result: [{ _id: 'bot', settings }] },
    }),
  }
  bot.ordersDb = {
    readData: async () => ({
      status: StatusEnum.ok,
      data: { result: orders },
    }),
  }
  bot.cancelMergeSourceTakeProfits = async () => undefined
  await bot
    .mergeDealsBody(
      deals.map((d) => d._id),
      {},
    )
    .catch((e: Error) => {
      if (!/captured/.test(e.message)) throw e
    })
  return written
}

/** What the merge does to the sources' orders: they become the merged deal's. */
const repoint = (orders: any[]) =>
  orders.map((o) => ({
    ...o,
    dealId: MERGED,
    typeOrder: o.typeOrder === 'dealTP' ? 'dealTP' : 'dealStart',
  }))

const tpQty = async (merged: any, orders: any[]) => {
  const deal = {
    ...merged,
    _id: MERGED,
    // A short's position: base sold less base bought back (prod's parent
    // deal reads 17,860 - 6,793 = 11,067 the same way).
    size: merged.initialBalances.base - merged.currentBalances.base,
    lastPrice: 0.065,
    settings: { ...merged.settings },
  }
  const bot: any = buildBot(orders, new Map([[MERGED, deal]]))
  const tp = await bot.getTPOrder(
    'SKYUSDT',
    deal.lastPrice,
    [],
    deal.avgPrice,
    deal.initialPrice,
    MERGED,
    deal,
  )
  return tp?.[0]?.qty
}

describe('merging DCA deals keeps their executed reduce-funds', () => {
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('../dcaHelper').default(FakeBase as any)
  })

  it('reads executed reduce-funds from filled reduce take profits only', () => {
    expect(
      mergedReduceFunds([
        order(A, 'BO', 'dealStart', 'SELL', '1000', '0.07'),
        order(A, 'TP', 'dealTP', 'BUY', '50', '0.06'),
        order(A, 'R1', 'dealTP', 'BUY', '400', '0.074', { reduceFundsId: 'r1' }),
        order(A, 'R2', 'dealTP', 'BUY', '30', '0.075', {
          reduceFundsId: 'r2',
          status: 'PARTIALLY_FILLED',
        }),
        order(A, 'R3', 'dealTP', 'BUY', '0', '0.075', {
          reduceFundsId: 'r3',
          status: 'PARTIALLY_FILLED',
        }),
      ] as any),
    ).to.deep.equal([
      { price: 0.074, qty: 400 },
      { price: 0.075, qty: 30 },
    ])
  })

  it('two shorts merged, one with a reduce fill: the merged deal books it', async () => {
    const merged = await mergeAndCapture(sourceOrders(), sourceDeals())
    expect(merged, 'merge reached the write').to.not.equal(undefined)
    expect(merged.initialBalances.base).to.equal(1600)
    // On a short this is the base bought back, as prod logs it.
    expect(merged.currentBalances.base).to.equal(400)
    expect(merged.reduceFunds).to.deep.equal([{ price: 0.074, qty: 400 }])
  })

  it('and its take profit closes the net position, not the gross entry', async () => {
    const orders = sourceOrders()
    const merged = await mergeAndCapture(orders, sourceDeals())
    expect(await tpQty(merged, repoint(orders))).to.equal(1200)
  })

  it('a merge of a merged deal still counts the first merge’s withdrawals', async () => {
    // Source A is an earlier merge whose own list is empty: only its orders
    // say 400 was withdrawn.
    const deals = sourceDeals()
    deals[0].reduceFunds = []
    const orders = sourceOrders()
    const merged = await mergeAndCapture(orders, deals)
    expect(merged.reduceFunds).to.deep.equal([{ price: 0.074, qty: 400 }])
    expect(await tpQty(merged, repoint(orders))).to.equal(1200)
  })

  it('a reload of the merged deal keeps the net position and its take profit', async () => {
    // A start rebuilds the books from the orders (updateDealBalances): on a
    // short, initialBalances net of reduceFunds and currentBalances from the
    // rows. The position it rebuilds must be the one the merge wrote.
    const orders = sourceOrders()
    const merged = await mergeAndCapture(orders, sourceDeals())
    const rows = repoint(orders)
    const deal = {
      ...merged,
      _id: MERGED,
      size: merged.initialBalances.base - merged.currentBalances.base,
      lastPrice: 0.065,
      settings: { ...merged.settings },
      funds: [],
      pendingAddFunds: [],
    }
    const bot: any = buildBot(rows, new Map([[MERGED, deal]]))
    await bot.updateDealBalances({ deal, initialOrders: [], currentOrders: [] })
    expect(deal.initialBalances.base - deal.currentBalances.base).to.equal(1200)
    deal.size = deal.initialBalances.base - deal.currentBalances.base
    expect(await tpQty(deal, rows)).to.equal(1200)
  })

  it('carries a pending reduce request over, not one that already filled', async () => {
    const deals = sourceDeals()
    deals[0].pendingReduceFunds = [{ id: 'rf-a', qty: '400' }] as any
    deals[1].pendingReduceFunds = [
      { id: 'rf-b', qty: '100', useLimitPrice: true, limitPrice: '0.05' },
    ] as any
    const merged = await mergeAndCapture(sourceOrders(), deals)
    expect(merged.pendingReduceFunds.map((p: any) => p.id)).to.deep.equal([
      'rf-b',
    ])
  })
})
