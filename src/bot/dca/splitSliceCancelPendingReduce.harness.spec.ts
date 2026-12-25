process.env.NODE_ENV = 'testing'

/**
 * Spec `491.split-slice-cancel-leaves-its-reduction-pending` — a split close
 * that cancels its own unfilled slice takes the slice's `pendingReduceFunds`
 * entry off with it, so the next slice is measured against what the deal
 * really holds.
 *
 * Drives the REAL `dcaHelper` — `placeSplitSlice`, `repriceSplitSlice`,
 * `advanceSplitOnTimer`, `resumeSplit`, `reduceDealFunds`, `getTPOrder` — over
 * a fake book. The deal holds 100 units and closes in five slices of 20.
 * No stack, DB, Redis or exchange connection is touched.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before, afterEach } from 'mocha'
import { expect } from 'chai'
import { MathHelper } from '../../utils/math'
import { ExchangeEnum } from '../../../types'
import { createRequire } from 'module'

const settings: any = {
  useTp: true,
  useMultiTp: false,
  useMultiSl: false,
  trailingTp: false,
  dealCloseCondition: 'techInd',
  dealCloseConditionSL: 'tp',
  multiTp: [],
  tpPerc: '1',
  slPerc: '3',
  baseOrderSize: '100',
  orderSizeType: 'quote',
  indicators: [],
}

const EXCHANGE_INFO: any = {
  baseAsset: { minAmount: 0.1, step: 0.1, asset: 'AAA' },
  quoteAsset: { minAmount: 1, step: 0.0001, asset: 'USDT' },
  priceAssetPrecision: 4,
}

const DEAL_ID = 'deal-split'
const HELD = 100
const PRICE = 10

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
  orders = []
  orderStatuses = ['NEW', 'PARTIALLY_FILLED']
  data: any = {
    settings,
    exchange: ExchangeEnum.bybit,
    flags: [],
    paperContext: false,
    dealsReduceForBot: [],
  }
  constructor(..._a: any[]) {}
}

const loadModule = createRequire(__filename)
let Helper: any
let live: any[] = []

/** How the fake venue answers a cancel. */
type Cancel = (order: any, bot: any) => any

const canceled: Cancel = (o) => {
  o.status = 'CANCELED'
  return o
}

const freshDeal = (): any => ({
  _id: DEAL_ID,
  botId: 'bot',
  symbol: { symbol: 'AAAUSDT', baseAsset: 'AAA', quoteAsset: 'USDT' },
  status: 'open',
  size: HELD,
  tpHistory: [],
  reduceFunds: [],
  pendingReduceFunds: [],
  pendingAddFunds: [],
  funds: [],
  flags: [],
  levels: { all: 1, complete: 1 },
  profit: { total: 0, totalUsd: 0 },
  commission: 0,
  lastPrice: PRICE,
  avgPrice: PRICE,
  initialPrice: PRICE,
  settings: { avgPrice: PRICE },
  currentBalances: { base: HELD, quote: 0 },
  initialBalances: { base: 0, quote: HELD * PRICE },
})

const make = (execution: any = {}, cancel: Cancel = canceled) => {
  const deal = freshDeal()
  const orders: any[] = [
    {
      clientOrderId: 'BO',
      dealId: DEAL_ID,
      typeOrder: 'dealStart',
      status: 'FILLED',
      origQty: `${HELD}`,
      executedQty: `${HELD}`,
      price: `${PRICE}`,
      side: 'BUY',
      updateTime: 1,
    },
  ]
  let n = 0
  class TestBot extends Helper {
    sent: any[] = []
    closes: any[] = []
    errors: string[] = []
    logs: string[] = []
    resting: string[] = []
    cancel = cancel
    full = { deal, initialOrders: [], currentOrders: [], previousOrders: [] }

    getDeal(id: string) {
      return id === DEAL_ID ? this.full : undefined
    }
    getOrdersByStatusAndDealId({ status, dealId }: any) {
      const wanted = status ? [status].flat() : undefined
      return orders.filter(
        (o) =>
          !o.gone &&
          (!dealId || o.dealId === dealId) &&
          (!wanted || wanted.includes(o.status)),
      )
    }
    getOrderFromMap(id: string) {
      return orders.find(
        (o) => o.clientOrderId === id && !o.gone && o.status !== 'CANCELED',
      )
    }
    async findOwnOrder(id: string) {
      return orders.find((o) => o.clientOrderId === id)
    }
    async sendOrderToExchange(o: any) {
      this.sent.push(o)
      orders.push(o)
      if (o.type === 'MARKET') {
        o.status = 'FILLED'
        o.executedQty = o.origQty
      }
      return o
    }
    async cancelOrderOnExchange(o: any) {
      return this.cancel(o, this)
    }
    async cancelOrderForRebuild(o: any) {
      return canceled(o, this)
    }
    async primeCancelBatch() {}
    clearCancelBatch() {}
    rebuildFoundTpFilled() {
      return false
    }
    processFilledOrder() {}
    async closeDealById(...a: any[]) {
      this.closes.push(a)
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
      return PRICE
    }
    getLastStreamData() {
      return { price: PRICE }
    }
    async chasePrice() {
      return PRICE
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
    updateUsage() {}
    updateAssets() {}
    updateDealBalances() {}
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
  live.push(bot)
  bot.allowToPlaceOrders ??= new Map()
  bot.splitCloses = new Map([
    [
      DEAL_ID,
      {
        stage: 'tp',
        execution: {
          mode: 'split',
          pace: 'iceberg',
          sliceMode: 'chase',
          slices: 5,
          repriceSec: 600,
          timeoutSec: 6000,
          sliceIntervalSec: 600,
          ...execution,
        },
        side: 'SELL',
        triggerPrice: PRICE,
        sizes: [20, 20, 20, 20, 20],
        index: 0,
        remaining: 20,
        sliceStartedAt: 0,
        closeTrigger: 'tp',
      },
    ],
  ])
  return { bot, deal, orders }
}

const ids = (deal: any) => deal.pendingReduceFunds.map((p: any) => p.id)
const qtys = (bot: any) => bot.sent.map((o: any) => +o.origQty)
const heldForClose = async (bot: any, deal: any) =>
  (
    await bot.getTPOrder(
      'AAAUSDT',
      PRICE,
      [],
      deal.avgPrice,
      deal.initialPrice,
      DEAL_ID,
      deal,
      true,
      false,
      PRICE,
    )
  )?.[0]?.qty

describe('split close cancelling its own slice (spec 491)', () => {
  before(function () {
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })
  afterEach(() => {
    for (const bot of live) {
      for (const st of bot.splitCloses?.values() ?? []) {
        clearTimeout(st.timer)
      }
    }
    live = []
  })

  it('fixture: the deal closes at everything it holds', async () => {
    const { bot, deal } = make()
    expect(await heldForClose(bot, deal)).to.equal(HELD)
  })

  it('§1.1 re-prices do not end the split in one order', async () => {
    const { bot, deal } = make()
    await bot.placeSplitSlice(DEAL_ID)
    for (let i = 0; i < 8; i++) {
      await bot.repriceSplitSlice(DEAL_ID)
    }
    expect(bot.errors).to.deep.equal([])
    expect(bot.closes).to.deep.equal([])
    expect(qtys(bot)).to.deep.equal(Array(9).fill(20))
    // Only the slice that rests now is held back from the close.
    expect(ids(deal)).to.deep.equal([bot.sent[8].reduceFundsId])
    expect(await heldForClose(bot, deal)).to.equal(HELD - 20)
  })

  it('§1.1 a timed out slice goes to market at its own size', async () => {
    const { bot, deal } = make()
    await bot.placeSplitSlice(DEAL_ID)
    for (let i = 0; i < 3; i++) {
      await bot.repriceSplitSlice(DEAL_ID)
    }
    bot.splitCloses.get(DEAL_ID).sliceStartedAt = 1
    await bot.repriceSplitSlice(DEAL_ID)
    expect(bot.closes).to.deep.equal([])
    expect(bot.sent[4].type).to.equal('MARKET')
    expect(+bot.sent[4].origQty).to.equal(20)
    expect(ids(deal)).to.deep.equal([])
  })

  it('§1.1 a timed split rolls the unfilled rest into the next slice', async () => {
    const { bot, deal } = make({ pace: 'twap' })
    await bot.placeSplitSlice(DEAL_ID)
    await bot.advanceSplitOnTimer(DEAL_ID)
    await bot.advanceSplitOnTimer(DEAL_ID)
    expect(bot.closes).to.deep.equal([])
    expect(qtys(bot)).to.deep.equal([20, 40, 60])
    expect(ids(deal)).to.deep.equal([bot.sent[2].reduceFundsId])
  })

  it('§1.2 a cancel confirmed only later takes the entry too', async () => {
    const { bot, deal } = make()
    await bot.placeSplitSlice(DEAL_ID)
    // No answer to the cancel; the order leaves the book meanwhile.
    bot.cancel = (o: any) => {
      o.status = 'CANCELED'
      return undefined
    }
    await bot.repriceSplitSlice(DEAL_ID)
    expect(ids(deal)).to.deep.equal([bot.sent[0].reduceFundsId])
    bot.cancel = canceled
    await bot.repriceSplitSlice(DEAL_ID)
    expect(ids(deal)).to.deep.equal([bot.sent[1].reduceFundsId])
  })

  it('§1.3 an unconfirmed cancel keeps the entry', async () => {
    const { bot, deal } = make()
    await bot.placeSplitSlice(DEAL_ID)
    bot.cancel = () => undefined
    await bot.repriceSplitSlice(DEAL_ID)
    expect(bot.sent).to.have.length(1)
    expect(ids(deal)).to.deep.equal([bot.sent[0].reduceFundsId])
  })

  it('§1.3 a slice that sold something is left to its booking', async () => {
    const { bot, deal } = make()
    const booked: string[] = []
    bot.processFilledOrder = (o: any) => booked.push(o.clientOrderId)
    await bot.placeSplitSlice(DEAL_ID)
    bot.cancel = (o: any) => {
      o.status = 'FILLED'
      o.executedQty = '5'
      return o
    }
    await bot.repriceSplitSlice(DEAL_ID)
    expect(booked).to.deep.equal([bot.sent[0].clientOrderId])
    expect(ids(deal)).to.deep.equal([bot.sent[0].reduceFundsId])
  })

  describe('§1.4 after a restart', () => {
    const USER = { id: 'user-reduce', qty: '10', asset: 'base', type: 'fixed' }
    const userOrder = () => ({
      clientOrderId: 'USER-TPR',
      dealId: DEAL_ID,
      typeOrder: 'dealTP',
      type: 'LIMIT',
      status: 'NEW',
      origQty: '10',
      executedQty: '0',
      price: '12',
      side: 'SELL',
      updateTime: 5,
      reduceFundsId: USER.id,
    })
    for (const ended of [false, true]) {
      it(`${ended ? 'a slice already cancelled' : 'the resting slice'} is planned again, a user's own reduce stays`, async () => {
        const { bot, deal, orders } = make()
        await bot.placeSplitSlice(DEAL_ID)
        const slice = bot.sent[0]
        const st = bot.splitCloses.get(DEAL_ID)
        clearTimeout(st.timer)
        bot.splitCloses.delete(DEAL_ID)
        deal.pendingReduceFunds.push({
          ...USER,
          useLimitPrice: true,
          limitPrice: '12',
        })
        orders.push(userOrder())
        if (ended) {
          slice.status = 'CANCELED'
        }
        bot.prepareTpOrder = async () => ({
          qty: await heldForClose(bot, deal),
          side: 'SELL',
        })
        await bot.resumeSplit(bot.full, {
          stage: 'tp',
          execution: st.execution,
          triggerPrice: PRICE,
          sizes: st.sizes,
          index: 0,
          remaining: 20,
          orderId: slice.clientOrderId,
          startedAt: Date.now(),
          updatedAt: Date.now(),
        })
        expect(ids(deal)).to.deep.equal([USER.id])
        const sizes = bot.splitCloses.get(DEAL_ID).sizes
        expect(
          +sizes.reduce((a: number, b: number) => a + b, 0).toFixed(6),
        ).to.equal(HELD - 10)
      })
    }
  })
})
