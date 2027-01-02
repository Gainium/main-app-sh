process.env.NODE_ENV = 'testing'

/**
 * Spec `493`: a spot SHORT closed at a loss, with profit in quote, buys back
 * every coin it sold when the rest would be under the exchange minimum and the
 * account can pay, whether it closes at market or by limit. Figures are
 * illustrative, ids synthetic.
 *
 * Drives the REAL `closeDealById` -> `prepareTpOrder` -> `getTPOrder` over a
 * minimal base class. The venue send and the balance read are stubbed.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import {
  CloseDCATypeEnum,
  ExchangeEnum,
  OrderSizeTypeEnum,
  OrderTypeEnum,
  StrategyEnum,
} from '../../../types'
import { MathHelper } from '../../utils/math'
import { createRequire } from 'module'

const BOT_ID = '000000000000000000000493'
const PAIR = 'BTCUSD'
const FEE = 0.004

/** `sold` coins at `at`, closed at `market`. */
interface Case {
  sold: number
  at: number
  market: number
  minQty: number
  minQuote: number
}

/** A rest of about 0.00005 is left, under the minimum of 0.00006. */
const DEAR: Case = {
  sold: 0.0006,
  at: 50000,
  market: 54000,
  minQty: 0.00006,
  minQuote: 0.5,
}
/** A rest of about 0.3 is left, under the minimum of 4. */
const CHEAP: Case = {
  sold: 4.5,
  at: 0.75,
  market: 0.8,
  minQty: 4,
  minQuote: 0.5,
}

/** Sold in two entries, closed by limit: 2.5% is left, under the minimum of 4. */
const SMALL_LOSS: Case = {
  sold: 45.7,
  at: 0.744,
  market: 0.7571,
  minQty: 4,
  minQuote: 0.5,
}

const raised = (c: Case) => c.sold * c.at * (1 - FEE)
const capped = (c: Case) =>
  Math.floor(((raised(c) * (1 - FEE)) / c.market) * 1e8) / 1e8

const settings: any = {
  useTp: true,
  useMultiTp: false,
  useMultiSl: false,
  trailingTp: false,
  trailingTpPerc: '0.5',
  dealCloseCondition: 'tp',
  dealCloseConditionSL: 'tp',
  multiTp: [],
  tpPerc: '1',
  slPerc: '0',
  baseOrderSize: '0.001',
  baseOrderPrice: '0',
  orderSizeType: OrderSizeTypeEnum.base,
  startOrderType: OrderTypeEnum.limit,
  useLimitPrice: false,
  strategy: StrategyEnum.short,
  profitCurrency: 'quote',
  futures: false,
  coinm: false,
  useDca: true,
  useRiskReward: false,
  indicators: [],
  pair: [PAIR],
  closeDealType: CloseDCATypeEnum.closeByMarket,
}

const DEAL_ID = 'cccccccccccccccccccc0493'

const makeDeal = (c: Case): any => ({
  _id: DEAL_ID,
  botId: BOT_ID,
  status: 'open',
  strategy: 'SHORT',
  symbol: { symbol: PAIR, baseAsset: 'BTC', quoteAsset: 'USD' },
  size: c.sold,
  tpHistory: [],
  reduceFunds: [],
  funds: [],
  lastPrice: c.market,
  avgPrice: c.at,
  initialPrice: c.at,
  levels: { all: 1, complete: 1 },
  profit: { total: 0, totalUsd: 0 },
  initialBalances: { base: c.sold, quote: 0 },
  currentBalances: { base: 0, quote: raised(c) },
  updateTime: Date.now() - 3600000,
})

const entry = (c: Case): any => ({
  dealId: DEAL_ID,
  typeOrder: 'dealStart',
  type: 'MARKET',
  status: 'FILLED',
  side: 'SELL',
  executedQty: `${c.sold}`,
  origQty: `${c.sold}`,
  price: `${c.at}`,
  cummulativeQuoteQty: `${c.sold * c.at}`,
  orderId: 'BO',
  clientOrderId: `${DEAL_ID}-BO`,
  newClientOrderId: `${DEAL_ID}-BO`,
  updateTime: Date.now() - 3600000,
})

let Helper: any

interface Balance {
  free: number
  locked: number
}

/**
 * `free` is the account's free quote; undefined is a balance not read. A list
 * answers one read each, the last one from then on.
 */
const makeBot = (
  c: Case,
  free: number | undefined | Balance[],
  profitBase = false,
) => {
  const deal = makeDeal(c)
  const orders = [entry(c)]
  const reads: string[] = []
  const errors: string[] = []
  const info: any = {
    pair: PAIR,
    baseAsset: {
      minAmount: c.minQty,
      step: 0.00000001,
      name: 'BTC',
      maxAmount: 0,
    },
    quoteAsset: { minAmount: c.minQuote, step: 0.01, name: 'USD' },
    priceAssetPrecision: 5,
    maxOrders: 200,
  }
  const sent: any[] = []
  class TestBot extends Helper {
    public math = new MathHelper()
    public pendingClose = new Set<string>()
    public orders = new Map()
    public exchange = {}
    public allowToPlaceOrders = new Map()
    public closeDealTimer = new Map()
    public dealTimersMap = new Map()
    public startTimeoutTime = new Map()
    public loadingComplete = true
    public isLong = false
    public futures = false
    public coinm = false
    public hedge = false
    public combo = false
    public kucoinSpot = false
    public zeroFee = false
    public isBitget = false
    public hyperliquid = false
    public useCompountReduce = false
    public tpAr = false
    public slAr = false
    public scaleAr = false
    public botId = BOT_ID
    public userId = '000000000000000000000002'
    public botType = 'dca'
    public orderStatuses = ['NEW', 'PARTIALLY_FILLED']
    public botEventDb: any = { createData: () => undefined }
    public data: any = {
      exchange: ExchangeEnum.kraken,
      exchangeUUID: '00000000-0000-0000-0000-000000000493',
      settings: {
        ...settings,
        profitCurrency: profitBase ? 'base' : 'quote',
      },
      flags: [],
      paperContext: false,
    }
    shouldProceed() {
      return true
    }
    async getBalancesFromExchange() {
      return { status: 'OK', data: [] }
    }
    getDeal(id: string) {
      return id === DEAL_ID
        ? { deal, initialOrders: [], currentOrders: [] }
        : undefined
    }
    getOrdersByStatusAndDealId({ status, dealId }: any = {}) {
      const wanted = status ? [status].flat() : undefined
      return orders.filter(
        (o: any) =>
          (!dealId || o.dealId === dealId) &&
          (!wanted || wanted.includes(o.status)),
      )
    }
    findBaseOrderByDeal() {
      return orders[0]
    }
    async getAggregatedSettings() {
      return this.data.settings
    }
    async getExchangeInfo() {
      return info
    }
    async getUserFee() {
      return { maker: FEE, taker: FEE }
    }
    async baseAssetPrecision() {
      return 8
    }
    async getLatestPrice() {
      return c.market
    }
    async getFreshPrice() {
      return c.market
    }
    async getUsdRate() {
      return 1
    }
    async profitBase() {
      return profitBase
    }
    getPendingReduceFunds() {
      return { base: 0, quote: 0 }
    }
    currentDealFeeIsThirdAssetOnly() {
      return false
    }
    updateDealBalances() {}
    async closeSweepBaseBalance(asset: string) {
      reads.push(asset)
      if (Array.isArray(free)) {
        return free[Math.min(reads.length, free.length) - 1]
      }
      return free === undefined ? undefined : { free, locked: 0 }
    }
    getOrderId(prefix: string) {
      return `${prefix}-493`
    }
    async clearDealTimer() {}
    async sleepForClosingFill() {}
    saveDeal() {
      return Promise.resolve()
    }
    async cancelAllOrder() {
      return []
    }
    async closeSupersededByFill() {
      return false
    }
    async reconcileDealPosition() {
      return false
    }
    async sendGridToExchange(grid: any) {
      sent.push({ ...grid })
      return { ...grid, clientOrderId: grid.newClientOrderId, status: 'NEW' }
    }
    async closeDeal() {}
    updateData() {}
    emit() {}
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    handleErrors(message: string) {
      errors.push(message)
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  const bot: any = new (TestBot as any)()
  return { bot, deal, orders, sent, reads, errors }
}

const close = (
  bot: any,
  closeType = CloseDCATypeEnum.closeByMarket,
  price = '',
) =>
  bot.closeDealById(
    BOT_ID,
    DEAL_ID,
    closeType,
    true,
    false,
    false,
    false,
    price,
    undefined,
    false,
  )

/** `prepareTpOrder` as a caller other than `closeDealById` runs it. */
const prepare = (
  bot: any,
  deal: any,
  forceFullFeeSizing: boolean,
  dcaShortCarry: boolean,
  marketClose: boolean,
) =>
  bot.prepareTpOrder(
    { deal, initialOrders: [], currentOrders: [] },
    false,
    false,
    forceFullFeeSizing,
    dcaShortCarry,
    marketClose,
  )

const cost = (c: Case) => c.sold * c.market * (1 + FEE)

describe('a spot SHORT closed at a loss buys back all it sold (spec 493)', () => {
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('../dcaHelper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  for (const [name, c] of [
    ['a dear coin', DEAR],
    ['a cheap coin', CHEAP],
  ] as const) {
    it(`§1.1 ${name}: a rest under the minimum quantity is bought too`, async () => {
      const { bot, sent, reads } = makeBot(c, 300)
      await close(bot)
      expect(sent).to.have.length(1)
      expect(sent[0].side).to.equal('BUY')
      expect(+sent[0].qty).to.equal(c.sold)
      expect(reads).to.deep.equal(['USD'])
    })

    it(`§1.4 ${name}: too little free quote keeps the cap`, async () => {
      const { bot, sent } = makeBot(c, raised(c))
      await close(bot)
      expect(sent).to.have.length(1)
      expect(+sent[0].qty).to.be.closeTo(capped(c), 2e-6 * c.sold)
    })

    it(`§1.4 ${name}: an unreadable balance keeps the cap`, async () => {
      const { bot, sent } = makeBot(c, undefined)
      await close(bot)
      expect(sent).to.have.length(1)
      expect(+sent[0].qty).to.be.closeTo(capped(c), 2e-6 * c.sold)
    })
  }

  it('§1.1 a rest under the minimum value is bought too', async () => {
    const c = { ...DEAR, minQty: 0.00001, minQuote: 5 }
    const { bot, sent } = makeBot(c, 300)
    await close(bot)
    expect(+sent[0].qty).to.equal(c.sold)
  })

  it('§1.4 the free quote has to cover the taker fee', async () => {
    const short = makeBot(DEAR, cost(DEAR) - 0.01)
    await close(short.bot)
    expect(+short.sent[0].qty).to.be.below(DEAR.sold)
    const enough = makeBot(DEAR, cost(DEAR) + 0.01)
    await close(enough.bot)
    expect(+enough.sent[0].qty).to.equal(DEAR.sold)
  })

  it('§1.1 a sale still being booked is bought back too', async () => {
    const { bot, sent, deal, orders } = makeBot(DEAR, 300)
    const half = DEAR.sold / 2
    orders[0].executedQty = orders[0].origQty = `${half}`
    orders.push({
      ...orders[0],
      typeOrder: 'dealRegular',
      orderId: 'RO',
      clientOrderId: `${DEAL_ID}-RO`,
      newClientOrderId: `${DEAL_ID}-RO`,
    })
    deal.currentBalances = { base: half, quote: raised(DEAR) / 2 }
    bot.bookingFills = new Map([[`${DEAL_ID}-RO`, Promise.resolve()]])
    await close(bot)
    expect(sent).to.have.length(1)
    expect(+sent[0].qty).to.be.closeTo(DEAR.sold, 1e-8)
    expect(+sent[0].qty).to.be.at.most(DEAR.sold)
  })

  describe('§1.2 the cap goes below the minimum', () => {
    const c = { ...CHEAP, sold: 4.1 }

    it('is bought back in full when the account can pay', async () => {
      const { bot, sent, errors } = makeBot(c, 300)
      await close(bot)
      expect(sent).to.have.length(1)
      expect(+sent[0].qty).to.equal(c.sold)
      expect(errors).to.deep.equal([])
      expect(bot.shortCloseBelowMinimum.has(DEAL_ID)).to.equal(false)
    })

    it('§1.4 is refused and owed as before when it cannot', async () => {
      const { bot, deal, errors } = makeBot(c, raised(c))
      const order = await prepare(bot, deal, false, true, true)
      expect(order).to.equal(undefined)
      expect(errors.join()).to.contain('lower than exchange minimum')
      expect(bot.shortCloseBelowMinimum.get(DEAL_ID)).to.equal(c.sold)
    })
  })

  describe('§1.3 never above what is owed', () => {
    const withTp = async (qty: number, carry?: number) => {
      const { bot, deal } = makeBot(DEAR, 300)
      bot.getTPOrder = async () => {
        if (carry) bot.shortCloseCarryInOrder.set(DEAL_ID, carry)
        return [{ qty, price: DEAR.market, side: 'BUY', type: 'LIMIT' }]
      }
      const order = await prepare(bot, deal, false, true, true)
      return { order, bot }
    }

    it('a grossed-up take profit is cut to what was sold', async () => {
      expect((await withTp(DEAR.sold * 1.01)).order.qty).to.equal(DEAR.sold)
    })

    it('the carry in the order is bought and stays accounted', async () => {
      const { order, bot } = await withTp(0.00062, 0.00002)
      expect(order.qty).to.equal(0.00062)
      expect(bot.shortCloseCarryInOrder.get(DEAL_ID)).to.be.closeTo(
        0.00002,
        1e-9,
      )
    })
  })

  describe('§1.5 unchanged', () => {
    it('a rest large enough for the second order is left to it', async () => {
      const c = { ...DEAR, sold: 0.001, market: 56000 }
      const { bot, sent, reads } = makeBot(c, 300)
      await close(bot)
      expect(+sent[0].qty).to.be.closeTo(capped(c), 1e-9)
      expect(reads).to.deep.equal([])
    })

    it('a resting take profit stays capped', async () => {
      const { bot, deal, reads } = makeBot(DEAR, 300)
      const order = await prepare(bot, deal, false, true, false)
      expect(order.qty).to.be.closeTo(capped(DEAR), 1e-9)
      expect(reads).to.deep.equal([])
    })

    it('a limit close with a rest large enough for the second order', async () => {
      const c = { ...DEAR, sold: 0.001, market: 56000 }
      const { bot, sent, reads } = makeBot(c, 300)
      await close(bot, CloseDCATypeEnum.closeByLimit, `${c.market}`)
      expect(+sent[0].qty).to.be.closeTo(capped(c), 1e-9)
      expect(reads).to.deep.equal([])
    })

    it('the last slice of a split close by limit, and its re-placement', async () => {
      const { bot, sent, reads } = makeBot(DEAR, 300)
      bot.splitCloses = new Map([
        [
          DEAL_ID,
          {
            execution: { mode: 'split', sliceMode: 'chase', timeoutSec: 0 },
            stage: 'tp',
            triggerPrice: DEAR.market,
          },
        ],
      ])
      await bot.finishSplitClose(DEAL_ID, false)
      expect(sent).to.have.length(1)
      bot.closeReplacements.add(DEAL_ID)
      await close(bot, CloseDCATypeEnum.closeByLimit)
      expect(sent).to.have.length(2)
      for (const o of sent) {
        expect(+o.qty).to.be.closeTo(capped(DEAR), 1e-9)
      }
      expect(reads).to.deep.equal([])
    })

    it('a split close stays capped', async () => {
      const { bot, deal, reads } = makeBot(DEAR, 300)
      const order = await prepare(bot, deal, false, false, false)
      expect(order.qty).to.be.closeTo(capped(DEAR), 1e-9)
      expect(reads).to.deep.equal([])
    })

    it('profit in base stays capped', async () => {
      const { bot, sent, reads } = makeBot(DEAR, 300, true)
      await close(bot)
      expect(sent).to.have.length(1)
      expect(+sent[0].qty).to.be.at.most(capped(DEAR) + 1e-9)
      expect(reads).to.deep.equal([])
    })
  })

  describe('§1.8 a full close by limit', () => {
    const byLimit = CloseDCATypeEnum.closeByLimit

    for (const [name, c] of [
      ['a dear coin', DEAR],
      ['a cheap coin', CHEAP],
      ['a small loss', SMALL_LOSS],
    ] as const) {
      it(`${name}: buys back all it sold`, async () => {
        const { bot, sent, reads } = makeBot(c, 300)
        await close(bot, byLimit)
        expect(sent).to.have.length(1)
        expect(sent[0].side).to.equal('BUY')
        expect(+sent[0].qty).to.equal(c.sold)
        expect(reads).to.deep.equal(['USD'])
      })

      it(`${name}: too little free quote, or none readable, keeps the cap`, async () => {
        for (const free of [raised(c), undefined]) {
          const { bot, sent } = makeBot(c, free)
          await close(bot, byLimit)
          expect(sent).to.have.length(1)
          expect(+sent[0].qty).to.be.closeTo(capped(c), 2e-6 * c.sold)
        }
      })
    }

    it('at a price of its own, buys back all it sold', async () => {
      const { bot, sent } = makeBot(DEAR, 300)
      await close(bot, byLimit, `${DEAR.market}`)
      expect(+sent[0].qty).to.equal(DEAR.sold)
    })

    it('a limit above the market has to be affordable at the limit', async () => {
      const limit = DEAR.market * 1.1
      const short = makeBot(DEAR, cost(DEAR) + 0.01)
      await close(short.bot, byLimit, `${limit}`)
      expect(+short.sent[0].qty).to.be.closeTo(capped(DEAR), 1e-9)
      const enough = makeBot(DEAR, cost({ ...DEAR, market: limit }) + 0.01)
      await close(enough.bot, byLimit, `${limit}`)
      expect(+enough.sent[0].qty).to.equal(DEAR.sold)
    })

    it('a chase re-placement and the market fallback keep the full size', async () => {
      const { bot, sent } = makeBot(SMALL_LOSS, 300)
      await close(bot, byLimit)
      bot.closeReplacements = new Set([DEAL_ID])
      await close(bot, byLimit)
      bot.closeReplacements.add(DEAL_ID)
      await bot.closeDealById(BOT_ID, DEAL_ID, byLimit, true, true)
      expect(sent.map((o: any) => +o.qty)).to.deep.equal([
        SMALL_LOSS.sold,
        SMALL_LOSS.sold,
        SMALL_LOSS.sold,
      ])
    })
  })

  describe('§1.9 quote still locked by an order just cancelled', () => {
    const c = SMALL_LOSS
    const locked = { free: 2.76, locked: 33.72 }
    const released = { free: 36.48, locked: 0 }
    /** The take profit the close cancels. */
    const restingBuy = {
      clientOrderId: 'D-TP-resting',
      dealId: DEAL_ID,
      side: 'BUY',
      status: 'NEW',
      typeOrder: 'dealTP',
      price: '0.7',
      origQty: '45.7',
      executedQty: '0',
    }

    for (const closeType of [
      CloseDCATypeEnum.closeByLimit,
      CloseDCATypeEnum.closeByMarket,
    ]) {
      it(`${closeType}: is read again until it is free`, async () => {
        const { bot, orders, sent, reads } = makeBot(c, [
          locked,
          locked,
          released,
        ])
        orders.push(restingBuy)
        await close(bot, closeType)
        expect(+sent[0].qty).to.equal(c.sold)
        expect(reads).to.have.length(3)
      })

      it(`${closeType}: money locked by other orders is not waited for`, async () => {
        const { bot, sent, reads } = makeBot(c, [locked, released])
        await close(bot, closeType)
        expect(+sent[0].qty).to.be.closeTo(capped(c), 2e-6 * c.sold)
        expect(reads).to.have.length(1)
      })
    }

    it('a re-placement, whose previous order is already cancelled, waits too', async () => {
      const { bot, sent, reads } = makeBot(c, [locked, released])
      bot.closeReplacements = new Set([DEAL_ID])
      await close(bot, CloseDCATypeEnum.closeByLimit)
      expect(+sent[0].qty).to.equal(c.sold)
      expect(reads).to.have.length(2)
    })

    it('stops after a bounded number of reads and keeps the cap', async () => {
      const { bot, orders, sent, reads } = makeBot(c, [locked])
      orders.push(restingBuy)
      await close(bot, CloseDCATypeEnum.closeByLimit)
      expect(+sent[0].qty).to.be.closeTo(capped(c), 2e-6 * c.sold)
      expect(reads).to.have.length(5)
    })

    it('is not read again when free and locked together do not pay', async () => {
      const { bot, orders, reads } = makeBot(c, [{ free: 1, locked: 5 }])
      orders.push(restingBuy)
      await close(bot, CloseDCATypeEnum.closeByLimit)
      expect(reads).to.have.length(1)
    })
  })

  it('§1.6 the resend after a fee-sizing refusal stays capped', async () => {
    const { bot, deal } = makeBot(DEAR, 300)
    const order = await prepare(bot, deal, true, true, true)
    expect(order.qty).to.be.closeTo(capped(DEAR), 1e-9)
  })
})
