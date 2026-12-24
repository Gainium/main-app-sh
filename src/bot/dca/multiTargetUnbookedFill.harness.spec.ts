process.env.NODE_ENV = 'testing'

/**
 * Spec `480` — a target whose order filled counts as done when the other
 * targets are sized, also before the deal lists it in `tpSlTargetFilled`.
 *
 * Drives the REAL `dcaHelper.getTPOrder` over a minimal base class, the same
 * way as `hyperliquidMultiTpMinValueFold.harness.spec.ts`. Nothing is placed.
 * Fixture ids are synthetic.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { MathHelper } from '../../utils/math'
import { ExchangeEnum } from '../../../types'
import { createRequire } from 'module'

const SYMBOL = 'BTCUSDT'
const DEAL_ID = '000000000000000000000480'
const PRICE = 100
const SIZE = 1
const EXCHANGE_INFO: any = {
  pair: SYMBOL,
  baseAsset: { minAmount: 0.001, step: 0.001, name: 'BTC' },
  quoteAsset: { minAmount: 5, step: 0.01, name: 'USDT' },
  priceAssetPrecision: 2,
}

const TP = [
  { uuid: 'tp-1', target: '1', amount: '30' },
  { uuid: 'tp-2', target: '2', amount: '30' },
  { uuid: 'tp-3', target: '3', amount: '40' },
]
const SL = [
  { uuid: 'sl-1', target: '-1', amount: '30' },
  { uuid: 'sl-2', target: '-2', amount: '30' },
  { uuid: 'sl-3', target: '-3', amount: '40' },
]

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
  data: any
  constructor(..._a: any[]) {}
}

const loadModule = createRequire(__filename)
let Helper: any

/** Target sizes for a deal of 1 with `filled` sold, 0.3 by each. */
const slices = async (sl: boolean, filled: string[], booked: string[]) => {
  const settings: any = {
    useTp: !sl,
    useSl: sl,
    useMultiTp: !sl,
    useMultiSl: sl,
    trailingTp: false,
    dealCloseCondition: 'tp',
    dealCloseConditionSL: 'tp',
    multiTp: sl ? [] : TP,
    multiSl: sl ? SL : [],
    tpPerc: '1',
    slPerc: '-1',
    baseOrderSize: '100',
    orderSizeType: 'quote',
    indicators: [],
  }
  const row = (id: string, typeOrder: string, side: string, qty: number) => ({
    dealId: DEAL_ID,
    clientOrderId: id,
    typeOrder,
    status: 'FILLED',
    side,
    executedQty: `${qty}`,
    origQty: `${qty}`,
    price: `${PRICE}`,
    cummulativeQuoteQty: `${qty * PRICE}`,
  })
  const orders: any[] = [
    row('entry', 'dealStart', 'BUY', SIZE),
    ...filled.map((uuid) => ({
      ...row(`close-${uuid}`, 'dealTP', 'SELL', 0.3),
      tpSlTarget: uuid,
      sl,
    })),
  ]
  const held = SIZE - 0.3 * filled.length
  const deal: any = {
    _id: DEAL_ID,
    symbol: { symbol: SYMBOL, baseAsset: 'BTC', quoteAsset: 'USDT' },
    status: 'open',
    size: held,
    tpHistory: [],
    tpSlTargetFilled: booked,
    reduceFunds: [],
    funds: [],
    lastPrice: PRICE,
    avgPrice: PRICE,
    initialPrice: PRICE,
    currentBalances: { base: held, quote: 0 },
    initialBalances: { base: 0, quote: SIZE * PRICE },
  }
  class TestBot extends Helper {
    getDeal() {
      return { deal, initialOrders: [], currentOrders: [] }
    }
    getOrdersByStatusAndDealId({ status }: { status?: string | string[] }) {
      const wanted = status ? [status].flat() : undefined
      return orders.filter((o) => !wanted || wanted.includes(o.status))
    }
    findBaseOrderByDeal() {
      return orders[0]
    }
    async getAggregatedSettings() {
      return settings
    }
    async getExchangeInfo() {
      return EXCHANGE_INFO
    }
    async getUserFee() {
      return { maker: 0, taker: 0 }
    }
    async baseAssetPrecision() {
      return 3
    }
    async getUsdRate() {
      return 1
    }
    async getLatestPrice() {
      return PRICE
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
      throw new Error(m)
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  const bot: any = new TestBot()
  bot.data = {
    settings,
    exchange: ExchangeEnum.binanceUsdm,
    flags: [],
    paperContext: false,
  }
  const grids = await bot.getTPOrder(
    SYMBOL,
    PRICE,
    [],
    PRICE,
    PRICE,
    DEAL_ID,
    deal,
    false,
    sl,
  )
  return Object.fromEntries(
    ((grids ?? []) as any[]).map((g) => [g.tpSlTarget, g.qty]),
  )
}

describe('a filled target the deal has not booked yet (spec 480)', () => {
  before(function () {
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })

  for (const [name, sl, p] of [
    ['take-profit', false, 'tp'],
    ['stop-loss', true, 'sl'],
  ] as [string, boolean, string][]) {
    it(`§1.1 ${name}: the last target gets all that is left`, async () => {
      expect(await slices(sl, [`${p}-1`, `${p}-2`], [`${p}-1`])).to.deep.equal({
        [`${p}-3`]: 0.4,
      })
    })

    it(`§1.1 ${name}: the filled target is not placed again`, async () => {
      expect(await slices(sl, [`${p}-1`], [])).to.deep.equal({
        [`${p}-2`]: 0.3,
        [`${p}-3`]: 0.4,
      })
    })

    it(`§1.2 ${name}: the split with every fill booked is unchanged`, async () => {
      expect(await slices(sl, [], [])).to.deep.equal({
        [`${p}-1`]: 0.3,
        [`${p}-2`]: 0.3,
        [`${p}-3`]: 0.4,
      })
      expect(await slices(sl, [`${p}-1`], [`${p}-1`])).to.deep.equal({
        [`${p}-2`]: 0.3,
        [`${p}-3`]: 0.4,
      })
    })
  }
})
