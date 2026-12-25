process.env.NODE_ENV = 'testing'

/**
 * Spec `488.order-events-say-when-a-close-is-a-stop-loss` §4.5: a resting take
 * profit states that it is not a stop loss, so its events can say so.
 *
 * Drives the REAL `dcaHelper.getTPOrder` and `createInitialDealOrders` on a
 * minimal base class (harness shape from `tpSizingFromPosition`).
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { MathHelper } from '../../utils/math'
import { ExchangeEnum } from '../../../types'
import { createRequire } from 'module'

const settings: any = {
  useTp: true,
  useMultiTp: false,
  useMultiSl: false,
  trailingTp: false,
  dealCloseCondition: 'tp',
  dealCloseConditionSL: 'tp',
  multiTp: [],
  tpPerc: '3',
  slPerc: '3',
  baseOrderSize: '6',
  orderSizeType: 'quote',
  indicators: [],
}

/** Whole-coin steps. */
const EXCHANGE_INFO: any = {
  baseAsset: { minAmount: 1, step: 1, asset: 'ABC' },
  quoteAsset: { minAmount: 1, step: 0.0001, asset: 'USDT' },
  priceAssetPrecision: 6,
}

const DEAL_ID = '69f0000000000000000000d1'

const DEAL: any = {
  _id: DEAL_ID,
  symbol: { symbol: 'ABCUSDT' },
  status: 'open',
  size: 510,
  tpHistory: [],
  reduceFunds: [],
  funds: [],
  lastPrice: 0.023445,
  avgPrice: 0.0238,
  initialPrice: 0.02417,
  settings: { avgPrice: 0.0238 },
  currentBalances: { base: 510, quote: 0 },
  initialBalances: { base: 0, quote: 12.13 },
}

const BASE_ORDER = {
  clientOrderId: 'D-BO-1',
  dealId: DEAL_ID,
  typeOrder: 'dealStart',
  status: 'FILLED',
  origQty: '250',
  executedQty: '250',
  price: '0.02417',
  side: 'BUY',
  updateTime: 1,
}

const DCA_ORDER = {
  clientOrderId: 'D-RO-1',
  dealId: DEAL_ID,
  typeOrder: 'dealRegular',
  status: 'FILLED',
  origQty: '260',
  executedQty: '260',
  price: '0.023445',
  side: 'BUY',
  updateTime: 2,
}

class FakeBase {
  math = new MathHelper()
  botId = 'bot'
  userId = 'user'
  // Real `MainBot` getters. FakeBase owns them as plain fields so the mixin
  // reads the values this suite pins rather than deriving them from a config
  // it has no stack to load.
  isLong = true
  futures = false
  coinm = false
  combo = false
  kucoinSpot = false
  zeroFee = true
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

const loadModule = createRequire(__filename)
let Helper: any

const buildBot = (orders: any[]) => {
  class TestBot extends Helper {
    getDeal(id: string) {
      return id === DEAL_ID
        ? { deal: DEAL, initialOrders: [], currentOrders: [] }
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
      return 0
    }
    async getUsdRate() {
      return 1
    }
    async getLatestPrice() {
      return DEAL.lastPrice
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

describe('a take profit states that it is not a stop (spec 488)', () => {
  before(function () {
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })

  it('§4.5 §4.6 getTPOrder: sl is false, the order is otherwise the same', async () => {
    const bot: any = buildBot([BASE_ORDER, DCA_ORDER])
    const tps = await bot.getTPOrder(
      DEAL.symbol.symbol,
      DEAL.lastPrice,
      [],
      DEAL.avgPrice,
      DEAL.initialPrice,
      DEAL_ID,
      DEAL,
    )
    expect(tps).to.have.length(1)
    expect(tps[0]).to.include({
      sl: false,
      type: 'dealTP',
      newClientOrderId: 'D-TP-test',
      qty: 510,
    })
  })

  it('§4.5 createInitialDealOrders: sl is false on the take profit', async () => {
    const bot: any = buildBot([BASE_ORDER])
    const grids: any[] = await bot.createInitialDealOrders(
      DEAL.symbol.symbol,
      DEAL.initialPrice,
      DEAL_ID,
      DEAL,
    )
    const tps = grids.filter((g) => g.type === 'dealTP')
    expect(tps).to.have.length(1)
    expect(tps[0].sl).to.equal(false)
    expect(tps[0].qty).to.equal(250)
  })
})
