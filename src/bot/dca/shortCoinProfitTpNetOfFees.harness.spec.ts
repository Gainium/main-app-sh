process.env.NODE_ENV = 'testing'

/**
 * End-to-end check for spec `462.short-coin-profit-tp-sized-net-of-fees`.
 *
 * Drives the REAL `dcaHelper.getTPOrder` non-combo (DCA) path over the shape
 * of a spot SHORT on Kraken with profit kept in the coin
 * (`profitCurrency: 'base'`): two SELL entries whose fees the venue took in
 * the quote asset (USD), so the deal holds the gross proceeds minus those
 * fees. The take profit is a BUY of base; it must be payable out of what the
 * deal holds, including its own fee. Before the fix it was sized to the
 * gross proceeds and the venue refused it for insufficient funds.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { MathHelper } from '../../utils/math'
import { ExchangeEnum } from '../../../types'
import { createRequire } from 'module'

const settings: any = {
  strategy: 'SHORT',
  profitCurrency: 'base',
  useTp: true,
  useMultiTp: false,
  useMultiSl: false,
  trailingTp: false,
  dealCloseCondition: 'tp',
  dealCloseConditionSL: 'tp',
  multiTp: [],
  tpPerc: '60',
  slPerc: '-3',
  baseOrderSize: '150',
  orderSizeType: 'quote',
  indicators: [],
}

const dealId = 'deal-near'
const info = {
  baseAsset: { minAmount: 0.7, step: 0.00000001, asset: 'NEAR' },
  quoteAsset: { minAmount: 0.5, step: 0.00001, asset: 'USD' },
  priceAssetPrecision: 3,
}
const precision = 8

// Filled entry rows (fees in USD, on the sale).
const bo = {
  clientOrderId: 'D-BO-near',
  dealId,
  typeOrder: 'dealStart',
  status: 'FILLED',
  side: 'SELL',
  exchange: 'kraken',
  price: '2.2341',
  origQty: '68.13204882',
  executedQty: '68.13204882',
  cummulativeQuoteQty: '152.21381',
  feePaid: '0.30443',
  feeAsset: 'USD',
  feeBreakdown: [],
  updateTime: 1,
}
const so = {
  clientOrderId: 'D-ROA-near',
  dealId,
  typeOrder: 'dealRegular',
  status: 'FILLED',
  side: 'SELL',
  exchange: 'kraken',
  price: '2.2309',
  origQty: '8584.6554581',
  executedQty: '8584.6554581',
  cummulativeQuoteQty: '19151.36142',
  feePaid: '67.02977',
  feeAsset: 'USD',
  feeBreakdown: [],
  updateTime: 2,
}
const size = 8652.787506920002
const avgPrice = 2.230825984199996
const grossQuote = 152.21381 + 19151.36142
const entryFees = 0.30443 + 67.02977
const heldQuote = grossQuote - entryFees

const deal: any = {
  _id: dealId,
  symbol: { symbol: 'NEARUSD', baseAsset: 'NEAR', quoteAsset: 'USD' },
  status: 'open',
  strategy: 'SHORT',
  size,
  tpHistory: [],
  reduceFunds: [],
  funds: [],
  flags: [],
  lastPrice: 2.23,
  avgPrice,
  initialPrice: 2.2341,
  settings: { avgPrice },
  currentBalances: { base: 0, quote: 19302.86320619824 },
  initialBalances: { base: size, quote: 0 },
}

class FakeBase {
  math = new MathHelper()
  botId = 'bot'
  userId = 'user'
  isLong = false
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
    settings,
    exchange: ExchangeEnum.kraken,
    flags: [],
    paperContext: false,
  }
  constructor(..._a: any[]) {}
}

const loadModule = createRequire(__filename)
let Helper: any

const buildBot = (
  orders: any[],
  opts: {
    fee?: { maker: number; taker: number }
    profitBase?: boolean
    deal?: any
  } = {},
) => {
  const fee = opts.fee ?? { maker: 0.0025, taker: 0.004 }
  const d = opts.deal ?? deal
  class TestBot extends Helper {
    isLong = false
    getDeal(id: string) {
      return id === d._id
        ? { deal: d, initialOrders: [], currentOrders: [] }
        : undefined
    }
    getOrdersByStatusAndDealId({
      status,
      dealId: id,
    }: {
      status?: string | string[]
      dealId?: string
    }) {
      const wanted = status ? [status].flat() : undefined
      return orders.filter(
        (o) =>
          (!id || o.dealId === id) && (!wanted || wanted.includes(o.status)),
      )
    }
    async getAggregatedSettings() {
      return settings
    }
    async getExchangeInfo() {
      return info
    }
    async getUserFee() {
      return fee
    }
    async baseAssetPrecision() {
      return precision
    }
    async getUsdRate() {
      return 1
    }
    async getLatestPrice() {
      return d.lastPrice
    }
    async profitBase() {
      return opts.profitBase ?? true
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

const tp = async (bot: any, d: any = deal) => {
  const tps = await bot.getTPOrder(
    d.symbol.symbol,
    d.lastPrice,
    [],
    d.avgPrice,
    d.initialPrice,
    d._id,
    d,
  )
  return tps?.[0] as { qty: number; price: number }
}

describe('Short coin-profit take profit sized net of fees (spec 462)', () => {
  before(function () {
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })

  it('§2.1 the buy-back, with its own fee, fits the quote the deal holds', async () => {
    const order = await tp(buildBot([bo, so]))
    // Before the fix it asked for the gross proceeds / price and was refused.
    expect(order.qty * order.price * (1 + 0.004)).to.be.at.most(heldQuote)
    // ...and it still keeps the coin profit: more base than the deal sold.
    expect(order.qty).to.be.greaterThan(size)
  })

  it('§2.2 an entry fee above the configured rate is still covered', async () => {
    // The account rate understates what the venue took (0.1% vs ~0.35%).
    const order = await tp(
      buildBot([bo, so], { fee: { maker: 0.001, taker: 0.001 } }),
    )
    // The venue charges the buy-back at the rate it charged the entries.
    expect(
      order.qty * order.price * (1 + entryFees / grossQuote),
    ).to.be.at.most(heldQuote)
  })

  it('§2.2 rows with no reported fee fall back to the account rate', async () => {
    const strip = (o: any) => ({
      ...o,
      feePaid: undefined,
      feeAsset: undefined,
    })
    const order = await tp(buildBot([strip(bo), strip(so)]))
    const heldAtRate = grossQuote * (1 - 0.004)
    expect(order.qty * order.price * (1 + 0.004)).to.be.at.most(heldAtRate)
    expect(order.qty).to.be.greaterThan(size)
  })

  it('§3.1 quote-profit short: unchanged (buys back size grossed up for the fee)', async () => {
    const order = await tp(buildBot([bo, so], { profitBase: false }))
    // Pre-fix value: size / (1 - 0.004) on the venue step (the quote-profit gross-up).
    expect(order.qty).to.equal(8687.53765755)
  })

  it('§3.1 the take-profit price is unchanged', async () => {
    const coin = await tp(buildBot([bo, so]))
    const quote = await tp(buildBot([bo, so], { profitBase: false }))
    expect(coin.price).to.equal(quote.price)
  })

  it('§3.2 all-third-asset deal keeps its old sizing', async () => {
    const third = (o: any) => ({ ...o, feePaid: '0.5', feeAsset: 'KFEE' })
    const d = { ...deal, flags: ['feeByAsset'] }
    const order = await tp(buildBot([third(bo), third(so)], { deal: d }), d)
    // The sell fee did not come out of the proceeds, so the pre-fix
    // `gross / price × (1 - fee)` is what the deal can pay for.
    expect(order.qty).to.equal(
      new MathHelper().round(
        ((size * avgPrice) / order.price) * (1 - 0.004),
        precision,
        true,
      ),
    )
  })
})
