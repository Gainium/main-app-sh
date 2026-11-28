/**
 * Spec 314. A spot hedge SHORT leg's take-profit, sized by the real
 * `getTPOrder`, must cover the net short (sold − reduce-funds cross), not
 * everything sold. Its LONG leg's `getTPOrder` must still return a close for
 * the base it holds (§1.3: the long's missing order on start was a price-band
 * hold, spec 264, not sizing).
 *
 * Run: env NODE_NO_WARNINGS=1 NODE_ENV=testing npx mocha --timeout 200000 \
 *   --exit -r ts-node/register --extension ts src/bot/dca/hedgeCrossTp.harness.spec.ts
 */
process.env.NODE_ENV = 'testing'
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../../utils/math'
import { ExchangeEnum } from '../../../types'

const settings: any = {
  useTp: true,
  useMultiTp: false,
  useMultiSl: false,
  trailingTp: false,
  dealCloseCondition: 'tp',
  dealCloseConditionSL: 'tp',
  multiTp: [],
  tpPerc: '2',
  slPerc: '3',
  baseOrderSize: '5.6',
  orderSizeType: 'quote',
  indicators: [],
}
const exchangeInfo = (asset: string): any => ({
  baseAsset: { minAmount: 1, step: 1, asset },
  quoteAsset: { minAmount: 5, step: 0.00000001, asset: 'USDT' },
  priceAssetPrecision: 5,
})
// The close is grossed up by the worst-case fee (`worstFee`), so allow 0.5%.
const FEE = 0.001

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
    settings,
    exchange: ExchangeEnum.binance,
    flags: [],
    paperContext: false,
  }
  constructor(..._a: any[]) {}
}

let Helper: any

type Row = [qty: number, price: number]
type Fixture = {
  id: string
  symbol: string
  long: boolean
  rows: Row[]
  size: number
  reduceFunds: number
  price: number
  avgPrice: number
  currentBase?: number
}

const run = async (f: Fixture) => {
  const side = f.long ? 'BUY' : 'SELL'
  const orders: any[] = f.rows.map(([q, p], i) => ({
    clientOrderId: `${f.id}-${i}`,
    dealId: f.id,
    symbol: f.symbol,
    typeOrder: i === 0 ? 'dealStart' : 'dealRegular',
    status: 'FILLED',
    origQty: `${q}`,
    executedQty: `${q}`,
    price: `${p}`,
    side,
    updateTime: 1795000000000 + i,
  }))
  const deal: any = {
    _id: f.id,
    symbol: { symbol: f.symbol },
    status: 'open',
    size: f.long ? f.size : -f.size,
    tpHistory: [],
    reduceFunds: f.reduceFunds
      ? [{ price: f.price, qty: f.reduceFunds }]
      : [],
    funds: [],
    lastPrice: f.price,
    avgPrice: f.avgPrice,
    initialPrice: f.rows[0][1],
    settings: { avgPrice: f.avgPrice },
    currentBalances: { base: f.currentBase ?? f.size, quote: 10 },
    initialBalances: { base: 0, quote: 60 },
    updateTime: 1795000000000,
  }
  const logs: string[] = []
  class B extends Helper {
    getDeal(id: string) {
      return id === f.id ? { deal, initialOrders: [], currentOrders: [] } : undefined
    }
    getOrdersByStatusAndDealId({ status, dealId }: any) {
      const w = status ? [status].flat() : undefined
      return orders.filter(
        (o) => (!dealId || o.dealId === dealId) && (!w || w.includes(o.status)),
      )
    }
    async getAggregatedSettings() {
      return settings
    }
    async getExchangeInfo() {
      return exchangeInfo(f.symbol.replace('USDT', ''))
    }
    async getUserFee() {
      return { maker: FEE, taker: FEE }
    }
    async baseAssetPrecision() {
      return 0
    }
    async getUsdRate() {
      return 1
    }
    async getLatestPrice() {
      return f.price
    }
    async profitBase() {
      return false
    }
    getPendingReduceFunds() {
      return { base: 0, quote: 0 }
    }
    getOrderId(p: string) {
      return `${p}-t`
    }
    handleLog(m: string) {
      logs.push(m)
    }
    handleDebug(m: string) {
      logs.push(m)
    }
    handleWarn(m: string) {
      logs.push(m)
    }
    handleErrors(m: string) {
      logs.push(m)
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
    async reconcileDealPosition() {
      return false
    }
  }
  const b: any = new B()
  b.isLong = f.long
  const tps = await b.getTPOrder(
    f.symbol,
    f.price,
    [],
    f.avgPrice,
    f.rows[0][1],
    f.id,
    deal,
  )
  const qty = (tps ?? []).reduce((a: number, t: any) => a + +t.qty, 0)
  return { qty, tps, logs }
}

// Fills summing to BO 758 + safety orders 7232 = 7990 sold.
const babyShort: Fixture = {
  id: '6b02575ec7eec042aa1bb3c7',
  symbol: 'BABYUSDT',
  long: false,
  rows: [
    [758, 0.0072],
    [800, 0.0076],
    [900, 0.0081],
    [1000, 0.0086],
    [1200, 0.0092],
    [1500, 0.0099],
    [1832, 0.0107],
  ],
  size: 7990,
  reduceFunds: 5300.516,
  price: 0.01006,
  avgPrice: 0.0093,
}
// EDU: 1048 sold, 1007 crossed, 41 owed.
const eduShort: Fixture = {
  id: 'edu-short',
  symbol: 'EDUUSDT',
  long: false,
  rows: [
    [100, 0.15],
    [200, 0.16],
    [300, 0.17],
    [448, 0.18],
  ],
  size: 1048,
  reduceFunds: 1007,
  price: 0.17,
  avgPrice: 0.17,
}

describe('spec 314: hedge SHORT take-profit nets the reduce-funds cross', () => {
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('../dcaHelper').default(FakeBase as any)
  })

  it('§1.1 BABY: size 7990 = BO 758 + fills 7232, cross 5300.516 → TP ≈ 2689.484', async () => {
    const { qty, logs } = await run(babyShort)
    const owed = 7990 - 5300.516
    expect(qty, logs.join('\n')).to.be.within(owed - 1, owed * 1.005 + 1)
    expect(logs.some((l) => l.includes('holds more than its order rows'))).to.equal(false)
  })

  it('§1.1 EDU: size 1048, cross 1007 → TP ≈ 41', async () => {
    const { qty, logs } = await run(eduShort)
    expect(qty, logs.join('\n')).to.be.within(40, 41 * 1.005 + 1)
  })

  it('§1.3 a short whose size WAS reduced by the cross is unchanged', async () => {
    const { qty, logs } = await run({ ...babyShort, size: 7990 - 5300.516 })
    const owed = 7990 - 5300.516
    expect(qty, logs.join('\n')).to.be.within(owed - 1, owed * 1.005 + 1)
  })

  it('§1.3 spec 017: rows missing, reduced size above them → reduce-funds still added back', async () => {
    // Entered 7990, crossed 5300.516, so 2689.484 held; only the BO row known.
    const { qty, logs } = await run({
      ...babyShort,
      rows: [babyShort.rows[0]],
      size: 7990 - 5300.516,
    })
    const owed = 7990 - 5300.516
    expect(qty, logs.join('\n')).to.be.within(owed - 1, owed * 1.005 + 1)
  })

  it('§1.3 the hedge LONG leg still gets a TP for the 234.484 it holds', async () => {
    const id = '6a22afaeb81df1c73368a8b7'
    const qs: Row[] = [
      [218, 0.02574], [222, 0.02523], [227, 0.02466], [233, 0.02404],
      [240, 0.02335], [248, 0.0226], [257, 0.02177], [268, 0.02086],
      [282, 0.01986], [299, 0.01876], [319, 0.01755], [333, 0.01682],
      [362, 0.01548], [400, 0.01401], [452, 0.01239], [528, 0.01061],
      [647, 0.00866],
    ]
    const { qty, logs } = await run({
      id,
      symbol: 'BABYUSDT',
      long: true,
      rows: qs,
      size: 234.484,
      reduceFunds: 5300.516,
      price: 0.00866,
      avgPrice: 0.017204715447154472,
      currentBase: 234.484,
    })
    expect(qty, logs.join('\n')).to.be.within(233, 234.484)
  })
})
