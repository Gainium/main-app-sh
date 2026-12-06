process.env.NODE_ENV = 'testing'

/**
 * Spec `381` — a take-profit target worth under the venue's value minimum is
 * folded into a neighbour before the ladder is sent, on a futures venue that
 * holds closes to that minimum (Hyperliquid). Venues with no close minimum
 * (spec `162`) keep their slices as configured.
 *
 * Drives the REAL `dcaHelper.getTPOrder` over a minimal base class, the same
 * way as `tpLadderPriceRefusal.harness.spec.ts`. Nothing is placed.
 *
 * The deal is the shape of the production case: a long of 0.0068 at 3642.7
 * (about $24.77) with three targets of 34 / 33 / 33 percent. Fixture ids are
 * synthetic.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { MathHelper } from '../../utils/math'
import { ExchangeEnum } from '../../../types'
import { createRequire } from 'module'

const SYMBOL = 'xyz:GOLD-USDC'
const EXCHANGE_INFO: any = {
  pair: SYMBOL,
  baseAsset: { minAmount: 0.0001, step: 0.0001, name: 'GOLD' },
  quoteAsset: { minAmount: 10, step: 0.000001, name: 'USDC' },
  priceAssetPrecision: 1,
}

const DEAL_ID = '000000000000000000000381'
const AVG = 3642.7
const SIZE = 0.0068

const LADDER = [
  { uuid: 'tp-1', target: '0.34', amount: '34' },
  { uuid: 'tp-2', target: '0.61', amount: '33' },
  { uuid: 'tp-3', target: '0.9', amount: '33' },
]

const settings: any = {
  useTp: true,
  useMultiTp: true,
  useMultiSl: false,
  trailingTp: false,
  dealCloseCondition: 'tp',
  dealCloseConditionSL: 'tp',
  multiTp: LADDER,
  multiSl: [],
  tpPerc: '0.61',
  slPerc: '3',
  baseOrderSize: '24.77',
  orderSizeType: 'quote',
  indicators: [],
}

const ENTRY_ORDER: any = {
  dealId: DEAL_ID,
  typeOrder: 'dealStart',
  type: 'dealStart',
  status: 'FILLED',
  side: 'BUY',
  executedQty: `${SIZE}`,
  origQty: `${SIZE}`,
  price: `${AVG}`,
  cummulativeQuoteQty: `${SIZE * AVG}`,
  orderId: '1',
  newClientOrderId: 'D-BO-fixture',
}

const deal = (size = SIZE): any => ({
  _id: DEAL_ID,
  symbol: { symbol: SYMBOL, baseAsset: 'GOLD', quoteAsset: 'USDC' },
  status: 'open',
  size,
  tpHistory: [],
  tpSlTargetFilled: [],
  reduceFunds: [],
  funds: [],
  lastPrice: AVG,
  avgPrice: AVG,
  initialPrice: AVG,
  currentBalances: { base: size, quote: 0 },
  initialBalances: { base: 0, quote: size * AVG },
})

class FakeBase {
  math = new MathHelper()
  botId = '000000000000000000000001'
  userId = '000000000000000000000002'
  isLong = true
  futures = true
  coinm = false
  hedge = false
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
    exchange: ExchangeEnum.hyperliquidLinear,
    flags: [],
    paperContext: false,
  }
  constructor(..._a: any[]) {}
}

const loadModule = createRequire(__filename)
let Helper: any

const buildLadder = async (
  exchange: ExchangeEnum,
  {
    size = SIZE,
    hedge = false,
    ladder = LADDER,
  }: { size?: number; hedge?: boolean; ladder?: any[] } = {},
) => {
  const s = { ...settings, multiTp: ladder }
  const orders = [
    {
      ...ENTRY_ORDER,
      executedQty: `${size}`,
      origQty: `${size}`,
      cummulativeQuoteQty: `${size * AVG}`,
    },
  ]
  const d = deal(size)
  class TestBot extends Helper {
    errors: string[] = []
    getDeal(id: string) {
      return id === DEAL_ID
        ? { deal: d, initialOrders: [], currentOrders: [] }
        : undefined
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
    findBaseOrderByDeal(id: string) {
      return orders.find((o) => o.dealId === id && +o.executedQty > 0)
    }
    async getAggregatedSettings() {
      return s
    }
    async getExchangeInfo() {
      return EXCHANGE_INFO
    }
    async getUserFee() {
      return { maker: 0, taker: 0 }
    }
    async baseAssetPrecision() {
      return 4
    }
    async getUsdRate() {
      return 1
    }
    async getLatestPrice() {
      return AVG
    }
    async profitBase() {
      return false
    }
    getPendingReduceFunds() {
      return { base: 0, quote: 0 }
    }
    currentDealFeeIsThirdAssetOnly() {
      return false
    }
    updateDealBalances() {}
    getOrderId(prefix: string) {
      return `${prefix}-fixture`
    }
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    handleErrors(m: string) {
      this.errors.push(m)
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  const bot: any = new TestBot()
  bot.data = { ...bot.data, exchange, settings: s }
  bot.hedge = hedge
  const tps = await bot.getTPOrder(
    SYMBOL,
    AVG,
    [],
    AVG,
    AVG,
    DEAL_ID,
    d,
    false,
    false,
  )
  return { tps: (tps ?? []) as any[], errors: bot.errors as string[] }
}

const show = (tps: any[]) =>
  tps.map((o) => `${o.qty}@${o.price}=${(o.qty * o.price).toFixed(2)}`).join(', ')
const total = (tps: any[]) =>
  Math.round(tps.reduce((a, o) => a + o.qty, 0) * 1e8) / 1e8

describe('multi-target take-profit under the venue value minimum (spec 381)', () => {
  before(function () {
    // One ts-node compile of a 43k-line module.
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })

  it('§1.1.1 Hyperliquid: no take-profit slice is sent under $10', async () => {
    const { tps } = await buildLadder(ExchangeEnum.hyperliquidLinear)
    expect(tps.length, 'ladder produced nothing').to.be.greaterThan(0)
    for (const o of tps) {
      expect(o.qty * o.price).to.be.at.least(
        EXCHANGE_INFO.quoteAsset.minAmount,
        `slice ${o.qty}@${o.price} is under the $10 minimum (${show(tps)})`,
      )
    }
  })

  it('§1.1.1 §1.1.2 Hyperliquid: the too-small first target is folded into the next one, whole position kept', async () => {
    const { tps } = await buildLadder(ExchangeEnum.hyperliquidLinear)
    expect(total(tps), show(tps)).to.equal(SIZE)
    // The merged order keeps the NEXT target's price and id.
    expect(tps[0].tpSlTarget, show(tps)).to.not.equal('tp-1')
  })

  it('§1.1.1 a last target too small is folded into the previous one', async () => {
    // 0.03 GOLD (~$109) split 50 / 45 / 5: the last slice is ~$5.5.
    const ladder = [
      { uuid: 'tp-1', target: '0.34', amount: '50' },
      { uuid: 'tp-2', target: '0.61', amount: '45' },
      { uuid: 'tp-3', target: '0.9', amount: '5' },
    ]
    const { tps } = await buildLadder(ExchangeEnum.hyperliquidLinear, {
      size: 0.03,
      ladder,
    })
    for (const o of tps) {
      expect(o.qty * o.price, show(tps)).to.be.at.least(10)
    }
    expect(total(tps), show(tps)).to.equal(0.03)
    expect(tps.map((o) => o.tpSlTarget), show(tps)).to.deep.equal([
      'tp-1',
      'tp-2',
    ])
  })

  it('§1.2.3 a ladder whose slices all clear the minimum is unchanged', async () => {
    const { tps } = await buildLadder(ExchangeEnum.hyperliquidLinear, {
      size: 0.03,
    })
    expect(tps.map((o) => o.tpSlTarget), show(tps)).to.deep.equal([
      'tp-1',
      'tp-2',
      'tp-3',
    ])
  })

  it('§1.2.1 venues with no close minimum keep their under-minimum slices as configured', async () => {
    const hl = await buildLadder(ExchangeEnum.bybitUsdm)
    const cases: [ExchangeEnum, boolean][] = [
      [ExchangeEnum.bybitUsdm, false],
      [ExchangeEnum.binanceUsdm, false],
      [ExchangeEnum.bitgetUsdm, true],
    ]
    for (const [exchange, hedge] of cases) {
      const { tps } = await buildLadder(exchange, { hedge })
      expect(tps[0].tpSlTarget, `${exchange}: ${show(tps)}`).to.equal('tp-1')
      expect(tps[0].qty * tps[0].price, `${exchange}: ${show(tps)}`).to.be.below(
        10,
      )
      expect(show(tps), exchange).to.equal(show(hl.tps))
    }
  })
})
