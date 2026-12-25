process.env.NODE_ENV = 'testing'

/**
 * Spec `492.partial-close-stops-the-limit-close-timer` — a limit close keeps
 * being re-priced, and goes to market at its timeout, when part of the deal was
 * already closed by a split slice, a reduce or a take-profit target. Another
 * full take profit still stops it.
 *
 * Drives the REAL `dcaHelper` — `checkTPOrder`, `closeDealById`, its sweep
 * (`cancelAllOrder`, `cancelOrderForRebuild`, `dropSweptReduces`) and
 * `getTPOrder` — over a fake book. The deal opened 100 units.
 * No stack, DB, Redis or exchange connection is touched.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before, afterEach } from 'mocha'
import { expect } from 'chai'
import { MathHelper } from '../../utils/math'
import { CloseDCATypeEnum, ExchangeEnum } from '../../../types'
import { createRequire } from 'module'

const DEAL_ID = 'deal-chase'
const OPENED = 100
const PRICE = 10

const baseSettings: any = {
  useTp: true,
  useSl: true,
  useMultiTp: false,
  useMultiSl: false,
  trailingTp: false,
  dealCloseCondition: 'techInd',
  dealCloseConditionSL: 'techInd',
  multiTp: [],
  multiSl: [],
  tpPerc: '1',
  slPerc: '3',
  baseOrderSize: '1000',
  orderSizeType: 'quote',
  pair: ['AAAUSDT'],
  indicators: [],
}

/** A user's limit reduce; only a limit request rests on the book. */
const RESTING_REDUCE = {
  id: 'user',
  qty: '10',
  asset: 'base',
  type: 'fixed',
  useLimitPrice: true,
  limitPrice: `${PRICE}`,
}

const EXCHANGE_INFO: any = {
  pair: 'AAAUSDT',
  baseAsset: { minAmount: 0.1, step: 0.1, asset: 'AAA' },
  quoteAsset: { minAmount: 1, step: 0.0001, asset: 'USDT' },
  priceAssetPrecision: 4,
}

class FakeBase {
  math = new MathHelper()
  botId = 'bot'
  userId = 'user'
  isLong = true
  futures = true
  coinm = false
  combo = false
  kucoinSpot = false
  zeroFee = true
  isBitget = false
  tpAr = false
  slAr = false
  scaleAr = false
  hedge = false
  botType = 'dca'
  loadingComplete = true
  orders = new Map()
  exchange: any = {}
  orderStatuses = ['NEW', 'PARTIALLY_FILLED']
  data: any = {
    settings: baseSettings,
    status: 'open',
    exchange: ExchangeEnum.binanceUsdm,
    flags: [],
    paperContext: false,
    dealsReduceForBot: [],
  }
  constructor(..._a: any[]) {}
}

const loadModule = createRequire(__filename)
let Helper: any
let live: any[] = []

const row = (o: any) => ({
  dealId: DEAL_ID,
  symbol: 'AAAUSDT',
  typeOrder: 'dealTP',
  type: 'LIMIT',
  side: 'SELL',
  status: 'NEW',
  executedQty: '0',
  price: `${PRICE}`,
  updateTime: 1,
  ...o,
})
const filled = (id: string, qty: number, extra: any = {}) =>
  row({
    clientOrderId: id,
    status: 'FILLED',
    origQty: `${qty}`,
    executedQty: `${qty}`,
    ...extra,
  })

const make = (o: {
  /** The close resting now. */
  chase: any
  others?: any[]
  deal?: any
  settings?: any
  /** Ids whose cancel gets no answer. */
  silent?: string[]
}) => {
  const settings = { ...baseSettings, ...o.settings }
  const chase = row({ clientOrderId: 'CHASE-0', ...o.chase })
  const orders: any[] = [
    filled('BO', OPENED, { typeOrder: 'dealStart', side: 'BUY' }),
    ...(o.others ?? []),
    chase,
  ]
  const deal: any = {
    _id: DEAL_ID,
    botId: 'bot',
    symbol: { symbol: 'AAAUSDT', baseAsset: 'AAA', quoteAsset: 'USDT' },
    status: 'open',
    strategy: 'LONG',
    size: OPENED,
    tpHistory: [],
    reduceFunds: [],
    pendingReduceFunds: [],
    pendingAddFunds: [],
    funds: [],
    flags: [],
    tpSlTargetFilled: [],
    levels: { all: 1, complete: 1 },
    profit: { total: 0, totalUsd: 0 },
    commission: 0,
    lastPrice: PRICE,
    avgPrice: PRICE,
    initialPrice: PRICE,
    settings: { avgPrice: PRICE },
    currentBalances: { base: OPENED, quote: 0 },
    initialBalances: { base: 0, quote: OPENED * PRICE },
    ...o.deal,
  }
  let n = 0
  class TestBot extends Helper {
    /** Where the market is now; a re-price follows it. */
    market = PRICE
    sent: any[] = []
    logs: string[] = []
    errors: any[] = []
    booked: any[] = []
    closed = 0
    full = { deal, initialOrders: [], currentOrders: [], previousOrders: [] }

    getDeal(id: string) {
      return id === DEAL_ID ? this.full : undefined
    }
    getOrdersByStatusAndDealId({ status, dealId }: any) {
      const wanted = status ? [status].flat() : undefined
      return orders.filter(
        (x) =>
          (!dealId || x.dealId === dealId) &&
          (!wanted || wanted.includes(x.status)),
      )
    }
    getOrderFromMap(id: string) {
      return orders.find(
        (x) => x.clientOrderId === id && x.status !== 'CANCELED',
      )
    }
    async cancelOrderOnExchange(x: any) {
      if (o.silent?.includes(x.clientOrderId)) {
        return undefined
      }
      x.status = 'CANCELED'
      return x
    }
    async sendGridToExchange(g: any, options: any) {
      const market = options.type === 'MARKET'
      const sent = row({
        clientOrderId: g.newClientOrderId,
        origQty: `${g.qty}`,
        price: `${g.price}`,
        type: options.type,
        side: g.side,
        ...(market ? { status: 'FILLED', executedQty: `${g.qty}` } : {}),
      })
      this.sent.push(sent)
      orders.push(sent)
      return sent
    }
    async primeCancelBatch() {}
    clearCancelBatch() {}
    processFilledOrder(x: any) {
      this.booked.push(x)
    }
    async handleUnknownOrder(x: any) {
      this.booked.push(x)
    }
    async closeDeal() {
      this.closed++
    }
    async maybeStartSplitClose() {
      return false
    }
    async holdForTokenRatioChange() {
      return false
    }
    async skipCloseForSpotShortfall() {
      return false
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
      return 1
    }
    async getUsdRate() {
      return 1
    }
    async getLatestPrice() {
      return this.market
    }
    async getFreshPrice() {
      return this.market
    }
    getLastStreamData() {
      return { price: this.market }
    }
    async chasePrice() {
      return this.market
    }
    async profitBase() {
      return false
    }
    async getCommDeal() {
      return 0
    }
    async computeObservedFeeLedger() {
      return undefined
    }
    saveDeal() {
      return Promise.resolve()
    }
    persistExecutionState() {}
    isWrittenOffClientOrderId() {
      return false
    }
    getOrderId(prefix: string) {
      return `${prefix}-${++n}`
    }
    handleLog(m: string) {
      this.logs.push(m)
    }
    handleDebug() {}
    handleWarn(m: string) {
      this.logs.push(m)
    }
    handleErrors(...a: any[]) {
      this.errors.push(a)
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  const bot: any = new TestBot()
  bot.allowToPlaceOrders ??= new Map()
  bot.dealTimersMap ??= new Map()
  bot.closeExecutionContext = new Map([
    [
      DEAL_ID,
      {
        execution: { mode: 'chase', timeoutSec: 35, repriceSec: 10 },
        triggerPrice: PRICE,
        startedAt: Date.now() - 10_000,
        book: true,
        orderId: chase.clientOrderId,
      },
    ],
  ])
  live.push(bot)

  /** Fire the close's one-shot timer, then let the un-awaited close finish. */
  const fire = async (id: string, forceMarket = false) => {
    let done: Promise<any> | undefined
    const real = bot.closeDealById
    bot.closeDealById = (...a: any[]) => (done = real.apply(bot, a))
    await bot.checkTPOrder(
      'bot',
      id,
      DEAL_ID,
      CloseDCATypeEnum.closeByLimit,
      true,
      forceMarket,
    )
    await done
    bot.closeDealById = real
  }
  const timerArmed = () => !!bot.dealTimersMap.get(DEAL_ID)?.limitTimer
  /** Everything sold, plus everything that can still sell. */
  const exposure = () =>
    orders
      .filter((x) => x.side === 'SELL')
      .reduce(
        (sum, x) =>
          sum +
          +(x.status === 'NEW' || x.status === 'PARTIALLY_FILLED'
            ? x.origQty
            : x.executedQty),
        0,
      )
  return { bot, deal, orders, chase, fire, timerArmed, exposure }
}

/** Re-price at a new market, then time out: only what is left is sold. */
const expectRunsToMarket = async (h: ReturnType<typeof make>, left: number) => {
  h.bot.market = 9.5
  await h.fire('CHASE-0')
  expect(h.bot.errors).to.deep.equal([])
  expect(h.chase.status).to.equal('CANCELED')
  expect(h.bot.sent).to.have.length(1)
  expect(h.bot.sent[0].type).to.equal('LIMIT')
  expect(+h.bot.sent[0].origQty).to.equal(left)
  expect(+h.bot.sent[0].price).to.equal(9.5)
  expect(h.timerArmed()).to.equal(true)
  expect(h.exposure()).to.equal(OPENED)

  await h.fire(h.bot.sent[0].clientOrderId, true)
  expect(h.bot.sent).to.have.length(2)
  expect(h.bot.sent[1].type).to.equal('MARKET')
  expect(+h.bot.sent[1].origQty).to.equal(left)
  expect(h.bot.booked).to.deep.equal([h.bot.sent[1]])
  expect(h.exposure()).to.equal(OPENED)
}

const slices = (count: number) =>
  Array.from({ length: count }, (_, i) =>
    filled(`SLICE-${i}`, 20, { reduceFundsId: `slice-${i}` }),
  )
const reduced = (...qty: number[]) => ({
  reduceFunds: qty.map((q, i) => ({
    id: `reduce-${i}`,
    qty: q,
    price: PRICE,
  })),
})

describe('limit close beside earlier partial closes (spec 492)', () => {
  before(function () {
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })
  afterEach(() => {
    for (const bot of live) {
      for (const t of bot.dealTimersMap.values()) {
        clearTimeout(t.limitTimer)
        clearTimeout(t.enterMarketTimer)
      }
    }
    live = []
  })

  it('fixture: a close with nothing sold before it runs to market', async () => {
    await expectRunsToMarket(make({ chase: { origQty: '100' } }), 100)
  })

  it('§1.1 the last piece of a split close', async () => {
    const h = make({
      chase: { origQty: '20' },
      others: slices(4),
      deal: reduced(20, 20, 20, 20),
    })
    await expectRunsToMarket(h, 20)
  })

  it('§1.1 a split close after an earlier reduce by the user', async () => {
    const h = make({
      chase: { origQty: '10' },
      others: [filled('USER', 10, { reduceFundsId: 'user' }), ...slices(4)],
      deal: reduced(10, 20, 20, 20, 20),
    })
    await expectRunsToMarket(h, 10)
  })

  it('§1.1 a stop loss after a filled take-profit target', async () => {
    const h = make({
      chase: { origQty: '60' },
      others: [filled('TARGET', 40, { tpSlTarget: 't1' })],
      deal: {
        tpHistory: [{ id: 'TARGET', qty: 40, price: PRICE }],
        tpSlTargetFilled: ['t1'],
      },
      settings: {
        useMultiTp: true,
        multiTp: [
          { uuid: 't1', target: '1', amount: '40' },
          { uuid: 't2', target: '2', amount: '60' },
        ],
      },
    })
    await expectRunsToMarket(h, 60)
  })

  it('§1.2 a last piece part filled before the re-price', async () => {
    const h = make({
      chase: { origQty: '20', executedQty: '5', status: 'PARTIALLY_FILLED' },
      others: slices(4),
      deal: reduced(20, 20, 20, 20),
    })
    await expectRunsToMarket(h, 15)
  })

  it('§1.2 a reduce still resting is taken off before the size is read', async () => {
    const h = make({
      chase: { origQty: '90' },
      others: [
        row({ clientOrderId: 'USER', origQty: '10', reduceFundsId: 'user' }),
      ],
      deal: {
        pendingReduceFunds: [RESTING_REDUCE],
      },
    })
    await expectRunsToMarket(h, 100)
  })

  it('§1.2 a reduce whose cancel gets no answer stays out of the size', async () => {
    const h = make({
      chase: { origQty: '90' },
      others: [
        row({ clientOrderId: 'USER', origQty: '10', reduceFundsId: 'user' }),
      ],
      deal: {
        pendingReduceFunds: [RESTING_REDUCE],
      },
      silent: ['USER'],
    })
    await expectRunsToMarket(h, 90)
  })

  it('§1.2 a target still resting part filled is taken off and counted', async () => {
    const h = make({
      chase: { origQty: '60' },
      others: [
        row({
          clientOrderId: 'TARGET',
          origQty: '40',
          executedQty: '15',
          status: 'PARTIALLY_FILLED',
          tpSlTarget: 't1',
        }),
      ],
      settings: {
        useMultiTp: true,
        multiTp: [
          { uuid: 't1', target: '1', amount: '40' },
          { uuid: 't2', target: '2', amount: '60' },
        ],
      },
    })
    await expectRunsToMarket(h, 85)
  })

  for (const status of ['FILLED', 'NEW', 'PARTIALLY_FILLED']) {
    it(`§1.3 another full take profit, ${status}, still stops it`, async () => {
      const h = make({
        chase: { origQty: '100' },
        others: [
          row({
            clientOrderId: 'FULL',
            origQty: '100',
            executedQty: status === 'FILLED' ? '100' : '0',
            status,
          }),
        ],
      })
      await h.fire('CHASE-0')
      await h.fire('CHASE-0', true)
      expect(h.chase.status).to.equal('NEW')
      expect(h.bot.sent).to.deep.equal([])
      expect(h.bot.logs).to.include(`${DEAL_ID} have processed TP order`)
    })
  }
})
