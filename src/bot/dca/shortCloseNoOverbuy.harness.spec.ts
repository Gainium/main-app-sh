process.env.NODE_ENV = 'testing'

/**
 * Spec `309.a-spot-short-take-profit-buys-back-more-than-it-sold`.
 *
 * A spot SHORT sells base and closes by buying it back. Two sizing sites let
 * the close buy back MORE base than the deal sold, paying for the difference
 * out of the user's own quote:
 *
 * - `getBaseOrder` judged whether the entry's take-profit clears the venue
 *   minimum at the slippage-padded MARKET price, which for a SHORT sits above
 *   the market, so an entry whose real take-profit missed the minimum was not
 *   raised (§4.1);
 * - `getTPOrder` then raised that buy-back onto the minimum with no ceiling
 *   (§4.2).
 *
 * Recorded shape (synthetic ids): binance spot, 0.01 step, 5 USDT floor, 5.6
 * USDT base order, 2% take-profit; the entry sold 0.10 at 50.82 and the close
 * bought back 0.11 at 49.80.
 *
 * Drives the REAL `dcaHelper` over a minimal base class (as
 * `entryFillCloseFloor.harness.spec.ts` and `minSizeBaseEntry.harness.spec.ts`
 * do). Nothing here places or cancels anything.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before, after } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../../utils/math'
import {
  ExchangeEnum,
  OrderSizeTypeEnum,
  OrderTypeEnum,
  StatusEnum,
  StrategyEnum,
} from '../../../types'
import RedisClient from '../../db/redis'

const backoffStore = new Map<string, string>()
/**
 * Installed in each suite's `before` and handed back in its `after`, not at
 * module load: `RedisClient.getInstance` is one static, so a stub put there at
 * load time is undone by any sibling file that restores the value it captured,
 * and one never restored leaks into every file mocha runs after this one.
 */
let previousGetInstance: unknown
const useBackoffStore = () => {
  previousGetInstance = (RedisClient as any).getInstance
  ;(RedisClient as any).getInstance = async () => ({
    get: async (k: string) => backoffStore.get(k) ?? null,
    set: async (k: string, v: string) => {
      backoffStore.set(k, v)
    },
    del: async (k: string) => {
      backoffStore.delete(k)
    },
  })
}
const releaseBackoffStore = () => {
  ;(RedisClient as any).getInstance = previousGetInstance
}

const PAIR_NAME = 'XYZUSDT'
const DEAL_ID = '000000000000000000000309'
const FEE = { maker: 0.001, taker: 0.001 }
const SELL_PRICE = 50.82
const MARKET = 50.79

const pairInfo = (step: number): any => ({
  pair: PAIR_NAME,
  baseAsset: { minAmount: step, step, name: 'XYZ', maxAmount: 0 },
  quoteAsset: { minAmount: 5, step: 0.01, name: 'USDT', precision: 2 },
  priceAssetPrecision: 2,
  maxOrders: 200,
})

const tpSettings: any = {
  useTp: true,
  useMultiTp: false,
  useMultiSl: false,
  trailingTp: false,
  dealCloseCondition: 'tp',
  dealCloseConditionSL: 'tp',
  multiTp: [],
  tpPerc: '2',
  slPerc: '0',
  baseOrderSize: '5.6',
  orderSizeType: 'quote',
  strategy: StrategyEnum.short,
  indicators: [],
}

type Reported = { message: string }

class FakeBase {
  math = new MathHelper()
  // Synthetic — this file is public.
  botId = '000000000000000000000001'
  userId = '000000000000000000000002'
  isLong = false
  futures = false
  coinm = false
  combo = false
  hedge = false
  kucoinSpot = false
  zeroFee = false
  isBitget = false
  hyperliquid = false
  loadingComplete = true
  useCompountReduce = false
  tpAr = false
  slAr = false
  scaleAr = false
  botType = 'dca'
  data: any = {
    settings: tpSettings,
    exchange: ExchangeEnum.binance,
    exchangeUUID: '00000000-0000-0000-0000-000000000309',
    flags: [],
    paperContext: false,
  }
  constructor(..._a: any[]) {}
}

const loadModule = createRequire(__filename)
let Helper: any

const buildBot = (
  info: any,
  deal: any,
  orders: any[],
  settings: any = tpSettings,
) => {
  class TestBot extends Helper {
    public reported: Reported[] = []
    public debugs: string[] = []
    public isLong = false
    public exchange: any = {}
    public botEventDb: any = { createData: () => undefined }
    shouldProceed() {
      return true
    }
    async getBalancesFromExchange() {
      return { status: StatusEnum.ok, data: [] }
    }
    async closeDeal() {}
    getDeal(id?: string) {
      return deal && id === DEAL_ID
        ? { deal, initialOrders: [], currentOrders: [] }
        : undefined
    }
    getOrdersByStatusAndDealId({
      status,
      dealId,
    }: { status?: string | string[]; dealId?: string } = {}) {
      const wanted = status ? [status].flat() : undefined
      return orders.filter(
        (o) =>
          (!dealId || o.dealId === dealId) &&
          (!wanted || wanted.includes(o.status)),
      )
    }
    findBaseOrderByDeal(id: string) {
      return orders.find(
        (o) =>
          o.dealId === id && o.typeOrder === 'dealStart' && +o.executedQty > 0,
      )
    }
    async getAggregatedSettings() {
      return settings
    }
    async getExchangeInfo() {
      return info
    }
    async getUserFee() {
      return FEE
    }
    async baseAssetPrecision() {
      return this.math.countDecimals(info.baseAsset.step)
    }
    async getUsdRate() {
      return 1
    }
    async getLatestPrice() {
      return MARKET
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
      return `${prefix}-shortCloseNoOverbuy`
    }
    handleLog() {}
    handleWarn() {}
    handleDebug(m: string) {
      this.debugs.push(m)
    }
    handleErrors(message: string) {
      this.reported.push({ message })
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  return new TestBot() as any
}

/** A short deal whose entry sold `sold` base at {@link SELL_PRICE}. */
const shortDeal = (sold: number): any => ({
  _id: DEAL_ID,
  symbol: { symbol: PAIR_NAME, baseAsset: 'XYZ', quoteAsset: 'USDT' },
  status: 'open',
  strategy: 'SHORT',
  size: sold,
  tpHistory: [],
  reduceFunds: [],
  funds: [],
  lastPrice: SELL_PRICE,
  avgPrice: SELL_PRICE,
  initialPrice: SELL_PRICE,
  currentBalances: { base: 2.15 - sold, quote: sold * SELL_PRICE * 0.999 },
  initialBalances: { base: 2.15, quote: 0 },
  // Settled: well past the zero-holding transition window.
  updateTime: Date.now() - 3600000,
})

const sellEntry = (sold: number): any => ({
  dealId: DEAL_ID,
  typeOrder: 'dealStart',
  status: 'FILLED',
  side: 'SELL',
  type: 'MARKET',
  executedQty: `${sold}`,
  origQty: `${sold}`,
  price: `${SELL_PRICE}`,
  origPrice: '51.04',
  cummulativeQuoteQty: `${sold * SELL_PRICE}`,
  orderId: '1',
  clientOrderId: 'D-BO-shortCloseNoOverbuy',
  fills: [
    {
      price: `${SELL_PRICE}`,
      qty: `${sold}`,
      commission: `${sold * SELL_PRICE * 0.001}`,
      commissionAsset: 'USDT',
    },
  ],
  updateTime: Date.now() - 3600000,
})

const closeFor = async (step: number, sold: number) => {
  const deal = shortDeal(sold)
  const bot = buildBot(pairInfo(step), deal, [sellEntry(sold)])
  const tps = (await bot.getTPOrder(
    PAIR_NAME,
    MARKET,
    [],
    SELL_PRICE,
    SELL_PRICE,
    DEAL_ID,
    deal,
  )) as { qty: number; price: number; side: string }[]
  return { tps, bot }
}

describe('a spot SHORT close never buys back more than its proceeds (spec 309)', () => {
  before(useBackoffStore)
  after(releaseBackoffStore)
  before(function () {
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })

  it('§4.2 the recorded deal: no 0.11 buy-back of a 0.10 sale, refused and reported', async () => {
    const { tps, bot } = await closeFor(0.01, 0.1)
    for (const t of tps) {
      expect(t.qty, `close ${t.qty} buys back more than the 0.1 sold`).to.be.at.most(0.1)
    }
    expect(tps, 'no close within the proceeds clears the minimum').to.deep.equal([])
    expect(bot.reported.map((r: Reported) => r.message).join('\n')).to.include(
      'Close order is below the exchange minimum',
    )
  })

  it('§4.2 a raise the proceeds can pay for is still made', async () => {
    // 0.001 step: ceil(5 / 49.7) = 0.101, and 0.1 x 50.82 x 0.999 / 49.7
    // floors to 0.102 — the sale funds it.
    const { tps, bot } = await closeFor(0.001, 0.1)
    expect(bot.reported).to.deep.equal([])
    expect(tps.map((t) => ({ qty: t.qty, price: t.price }))).to.deep.equal([
      { qty: 0.101, price: 49.7 },
    ])
    expect(tps[0].qty * tps[0].price).to.be.at.most(0.1 * SELL_PRICE * 0.999)
  })

  it('§4.3 a close that clears the minimum unaided is unchanged', async () => {
    const { tps, bot } = await closeFor(0.01, 0.11)
    expect(bot.reported).to.deep.equal([])
    expect(tps.map((t) => ({ qty: t.qty, price: t.price }))).to.deep.equal([
      { qty: 0.11, price: 49.7 },
    ])
  })
})

describe('a spot SHORT entry is sized so its take-profit clears the minimum (spec 309)', () => {
  before(useBackoffStore)
  after(releaseBackoffStore)
  before(function () {
    this.timeout(180000)
    if (!Helper) Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })

  const entrySettings = (startOrderType: OrderTypeEnum): any => ({
    ...tpSettings,
    baseOrderPrice: '0',
    orderSizeType: OrderSizeTypeEnum.quote,
    startOrderType,
    useLimitPrice: false,
    futures: false,
    coinm: false,
    useDca: true,
    useRiskReward: false,
  })

  it('§4.1 a MARKET entry is judged at the market, not the padded price', async () => {
    const bot = buildBot(
      pairInfo(0.01),
      undefined,
      [],
      entrySettings(OrderTypeEnum.market),
    )
    const order = await bot.getBaseOrder(PAIR_NAME)
    expect(order, 'an entry was built').to.not.equal(undefined)
    const qty = +order.origQty
    // The take-profit this entry gets is priced off the FILL, which a MARKET
    // sell gets near the market — not off the padded request price.
    const tpNotional = qty * MARKET * (1 - 0.02)
    expect(qty, `entry ${qty} leaves a ${tpNotional} take-profit`).to.equal(0.11)
    expect(tpNotional).to.be.at.least(5)
  })

  it('§4.3 a LIMIT entry (no padding) is unchanged', async () => {
    const bot = buildBot(
      pairInfo(0.01),
      undefined,
      [],
      entrySettings(OrderTypeEnum.limit),
    )
    const order = await bot.getBaseOrder(PAIR_NAME)
    expect(order, 'an entry was built').to.not.equal(undefined)
    // 5.6 / 50.79 = 0.1102 -> 0.11, and 0.11 x 50.79 x 0.98 clears 5.
    expect(+order.origQty).to.equal(0.11)
  })
})
