process.env.NODE_ENV = 'testing'

/**
 * Take profit in both currencies (main-app spec 575), end to end over the REAL
 * `getTPOrder` and `closeDeal`: the order is sized, filled, and the deal is
 * closed on it. Minimal base class, no stack, nothing is placed.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../../utils/math'
import { ExchangeEnum } from '../../../types'

const DEAL_ID = '000000000000000000000575'
const FEE = 0.001

const INFO: any = {
  pair: 'BTCUSDT',
  baseAsset: { minAmount: 0.00001, step: 0.00001, name: 'BTC' },
  quoteAsset: { minAmount: 5, step: 0.01, name: 'USDT' },
  priceAssetPrecision: 2,
}

class FakeBase {
  math = new MathHelper()
  botId = '000000000000000000000001'
  userId = '000000000000000000000002'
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
  orders = new Map()
  constructor(..._a: any[]) {}
}

const loadModule = createRequire(__filename)
let Helper: any

type Case = {
  long?: boolean
  share?: string | null
  entry?: number
  avg?: number
  botSettings?: any
}

const build = ({
  long = true,
  share = '50',
  entry = 0.01,
  avg = 50000,
  botSettings = {},
}: Case = {}) => {
  const settings: any = {
    type: 'regular',
    strategy: long ? 'LONG' : 'SHORT',
    useTp: true,
    useSl: true,
    useMultiTp: false,
    useMultiSl: false,
    trailingTp: false,
    dealCloseCondition: 'tp',
    dealCloseConditionSL: 'tp',
    multiTp: [],
    tpPerc: '2',
    slPerc: '-5',
    baseOrderSize: '500',
    orderSizeType: 'quote',
    profitCurrency: long ? 'quote' : 'base',
    indicators: [],
    ...botSettings,
  }
  const initialBalances = long
    ? { base: 0, quote: 1000 }
    : { base: 0.05, quote: 0 }
  const deal: any = {
    _id: DEAL_ID,
    botId: '000000000000000000000001',
    strategy: settings.strategy,
    symbol: { symbol: 'BTCUSDT', baseAsset: 'BTC', quoteAsset: 'USDT' },
    status: 'open',
    flags: [],
    settings: { ...settings, profitSplitBase: share },
    size: entry,
    tpHistory: [],
    reduceFunds: [],
    funds: [],
    commission: 0,
    feeBalance: 0,
    lastPrice: avg,
    avgPrice: avg,
    initialPrice: avg,
    initialBalances,
    currentBalances: long
      ? { base: entry, quote: 1000 - entry * avg }
      : { base: 0.05 - entry, quote: entry * avg },
    profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    feePaid: { base: 0, quote: 0 },
    feeByAsset: [],
  }
  const orders: any[] = [
    {
      dealId: DEAL_ID,
      typeOrder: 'dealStart',
      status: 'FILLED',
      side: long ? 'BUY' : 'SELL',
      executedQty: `${entry}`,
      origQty: `${entry}`,
      price: `${avg}`,
      clientOrderId: 'D-BO-1',
      symbol: 'BTCUSDT',
    },
  ]
  class TestBot extends Helper {
    isLong = long
    sweeps: number[] = []
    errors: string[] = []
    data: any = {
      settings,
      exchange: ExchangeEnum.binance,
      flags: [],
      paperContext: false,
      profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
      profitByAssets: [],
    }
    async replaceBotSettings(s: any) {
      return s
    }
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
    findBaseOrderByDeal() {
      return orders[0]
    }
    async getExchangeInfo() {
      return INFO
    }
    async getUserFee() {
      return { maker: FEE, taker: FEE }
    }
    async baseAssetPrecision() {
      return 5
    }
    async getUsdRate() {
      return 1
    }
    async getLatestPrice() {
      return deal.lastPrice
    }
    getPendingReduceFunds() {
      return { base: 0, quote: 0 }
    }
    currentDealFeeIsThirdAssetOnly() {
      return false
    }
    async sellRemainder(_id: string, qty: number) {
      this.sweeps.push(qty)
    }
    async closeSweepBaseBalance() {
      return { free: 1e9, locked: 0 }
    }
    async finishDealFunding() {}
    async processDealClose() {
      return false
    }
    saveProfitToDb() {}
    updateUserProfitStep() {}
    async saveDeal() {}
    updateData() {}
    emit() {}
    updateDealBalances() {}
    getOrderId(prefix: string) {
      return `${prefix}-1`
    }
    handleLog() {}
    handleWarn() {}
    handleDebug() {}
    handleErrors(m: string) {
      this.errors.push(m)
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  return { bot: new TestBot() as any, deal, orders }
}

const size = async (ctx: any, price?: number, market = false) =>
  (
    await ctx.bot.getTPOrder(
      'BTCUSDT',
      price ?? ctx.deal.avgPrice,
      [],
      ctx.deal.avgPrice,
      ctx.deal.avgPrice,
      DEAL_ID,
      ctx.deal,
      false,
      false,
      price,
      false,
      undefined,
      market,
    )
  )[0] as { qty: number; price: number; side: string }

const fill = async (ctx: any, tp: any, fillPrice = tp.price) => {
  const order = {
    dealId: DEAL_ID,
    typeOrder: 'dealTP',
    type: 'LIMIT',
    status: 'FILLED',
    side: tp.side,
    executedQty: `${tp.qty}`,
    origQty: `${tp.qty}`,
    price: `${fillPrice}`,
    clientOrderId: 'D-TP-1',
    symbol: 'BTCUSDT',
    updateTime: 1,
  }
  ctx.orders.push(order)
  await ctx.bot.closeDeal(ctx.bot.botId, DEAL_ID, order)
  return ctx.deal.profit
}

describe('profit in both currencies (spec 575)', () => {
  before(function () {
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })

  it('without a split the close is sized as before', async () => {
    const off = await size(build({ share: null }))
    const zero = await size(build({ share: '0' }))
    expect(off.qty).to.equal(0.00999)
    expect(zero).to.deep.equal(off)
  })

  for (const share of ['1', '25', '50', '75', '99']) {
    it(`long ${share}%: one order, both currencies, nothing swept`, async () => {
      const ctx = build({ share })
      const tp = await size(ctx)
      expect(tp.qty).to.be.at.most(0.00999)
      const p = await fill(ctx, tp)
      expect(ctx.bot.errors).to.deep.equal([])
      expect(ctx.bot.sweeps).to.deep.equal([])
      expect(p.pureQuote).to.be.greaterThan(0)
      const base = p.pureBase * tp.price
      // a base fee is valued at its own fill's price in `total`
      expect(base + p.pureQuote).to.be.closeTo(p.total, 0.02)
      // within one lot step of the share
      expect(Math.abs(base - (p.total * +share) / 100)).to.be.lessThan(
        0.00001 * tp.price + 0.03,
      )
    })

    it(`short ${share}%: buys its share on top, capital back first`, async () => {
      const ctx = build({ share, long: false })
      const tp = await size(ctx)
      expect(tp.side).to.equal('BUY')
      const p = await fill(ctx, tp)
      expect(ctx.bot.sweeps).to.deep.equal([])
      expect(p.pureBase).to.be.greaterThan(-0.00001)
      expect(p.pureQuote).to.be.greaterThan(0)
      expect(p.pureBase + p.pureQuote / tp.price).to.be.closeTo(p.total, 5e-7)
      expect(Math.abs(p.pureBase - (p.total * +share) / 100)).to.be.lessThan(
        0.000012,
      )
    })
  }

  it('a losing close sells everything (long) and only what is owed (short)', async () => {
    const long = await size(build(), 47500, true)
    expect(long.qty).to.equal(0.00999)
    const short = await size(build({ long: false }), 52500, true)
    const owed = await size(
      build({
        long: false,
        share: '0',
        botSettings: { profitCurrency: 'quote' },
      }),
      52500,
      true,
    )
    expect(short.qty).to.equal(owed.qty)
  })

  it('a market close that slips still sweeps nothing', async () => {
    const ctx = build()
    const tp = await size(ctx, 51000, true)
    await fill(ctx, tp, 50900)
    expect(ctx.bot.sweeps).to.deep.equal([])
  })

  it('a take profit cut short by the balance still has its rest sold', async () => {
    const ctx = build()
    const tp = await size(ctx)
    const kept = 0.00999 - tp.qty
    await fill(ctx, { ...tp, qty: 0.006 })
    expect(ctx.bot.sweeps.length).to.be.greaterThan(0)
    // the entry fee in base (0.00001) is netted by the sweep itself
    expect(ctx.bot.sweeps[0]).to.be.closeTo(0.01 - 0.006 - kept, 1e-9)
  })

  it('re-sizing a part filled take profit does not split the rest again', async () => {
    const whole = await size(build())
    const ctx = build()
    ctx.deal.tpHistory = [{ id: 'D-TP-0', qty: 0.004, price: whole.price }]
    const rest = await size(ctx)
    expect(rest.qty).to.be.closeTo(whole.qty - 0.004, 1e-9)
  })

  it('keeps the share when the ledger was lost and is rebuilt at close', async () => {
    const ok = build()
    const tp = await size(ok)
    const good = await fill(ok, tp)
    const lost = build()
    lost.deal.currentBalances = { base: 0, quote: 0 }
    const p = await fill(lost, tp)
    expect(lost.bot.sweeps).to.deep.equal([])
    expect(p.total).to.be.closeTo(good.total, 1e-6)
  })

  it('an open deal keeps closing as it was opened when the bot turns it on', async () => {
    const ctx = build({ share: null })
    ctx.bot.data.settings.profitSplitBase = '50'
    expect((await size(ctx)).qty).to.equal(0.00999)
    expect(await ctx.bot.profitSplit()).to.equal(50)
  })

  it('a single "multi" target is sized at its own price', async () => {
    const one = await size(
      build({
        botSettings: {
          useMultiTp: true,
          multiTp: [{ uuid: 'a', target: '2', amount: '100' }],
          tpPerc: '40',
        },
      }),
    )
    expect(one.qty).to.equal((await size(build())).qty)
  })

  it('a deal too small to split closes in full', async () => {
    const ctx = build({ entry: 0.0003 })
    const tp = await size(ctx)
    const off = await size(build({ entry: 0.0003, share: '0' }))
    expect(tp).to.deep.equal(off)
  })
})
