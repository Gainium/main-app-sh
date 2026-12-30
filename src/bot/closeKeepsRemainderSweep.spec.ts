process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec `525.close-cancels-its-own-remainder-sweep`.
 *
 * Drives the REAL `processDealClose`, `cancelAllOrder`,
 * `cancelStoredDealOrders`, `cancelOrderOnExchange` and the remainder-sweep
 * tracking for a spot deal that closes while its market `D-SR` sweep is still
 * working and one DCA order is still resting. The venue, Mongo and Redis are
 * recorded fakes, so nothing is placed or cancelled anywhere.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before, after } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../utils/math'
import { DealStats } from './worker/statsService'
import { DCADealStatusEnum, ExchangeEnum, StatusEnum } from '../../types'

const BOT_ID = 'bbbbbbbbbbbbbbbbbbbb0525'
const DEAL_ID = 'aaaaaaaaaaaaaaaaaaaa0525'
const SYMBOL = 'QQQ-USDC'
const SWEEP_ID = 'D-SR-first'
const DCA_ID = 'D-RO-resting'
const QTY = 31.9
const PRICE = 0.4

let Helper: any

const order = (clientOrderId: string, over: any = {}): any => ({
  clientOrderId,
  orderId: `venue-${clientOrderId}`,
  botId: BOT_ID,
  dealId: DEAL_ID,
  symbol: SYMBOL,
  side: 'SELL',
  type: 'MARKET',
  typeOrder: 'dealTP',
  status: 'NEW',
  price: `${PRICE}`,
  origQty: `${QTY}`,
  executedQty: '0',
  cummulativeQuoteQty: '0',
  updateTime: Date.now(),
  transactTime: Date.now(),
  ...over,
})
const dcaOrder = () =>
  order(DCA_ID, { side: 'BUY', type: 'LIMIT', typeOrder: 'dealRegular' })

const makeBot = (opts: { fromDb?: boolean; tracked?: boolean } = {}) => {
  const rec = {
    cancels: [] as string[],
    sent: [] as { id: string; qty: number }[],
    userEvents: [] as any[],
    redis: [] as any[],
  }
  const deal: any = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: DCADealStatusEnum.closed,
    strategy: 'LONG',
    symbol: { symbol: SYMBOL, baseAsset: 'QQQ', quoteAsset: 'USDC' },
    lastPrice: PRICE,
    avgPrice: PRICE,
  }
  const b: any = Object.create(Helper.prototype)
  let n = 0
  Object.assign(b, {
    math: new MathHelper(),
    botId: BOT_ID,
    botType: 'dca',
    userId: 'u',
    combo: false,
    loadingComplete: true,
    closeAfterTpFilled: true,
    orderStatuses: ['NEW', 'PARTIALLY_FILLED'],
    data: {
      exchange: ExchangeEnum.coinbase,
      exchangeUUID: '',
      status: 'open',
      settings: {
        name: 'bot',
        pair: [SYMBOL],
        type: 'regular',
        strategy: 'LONG',
      },
      profit: { total: 0, totalUsd: 0 },
      flags: [],
    },
    orders: new Map(),
    ordersKeys: new Set(),
    orderStatusMap: new Map(),
    orderDealMap: new Map(),
    canceledMap: new Map(),
    ownCancels: new Map(),
    unknownOrderInFlight: new Map(),
    partiallyFilledFilledSet: new Set(),
    processedFilled: new Map(),
    feeProcessed: new Map(),
    pendingClose: new Map(),
    closeDealTimer: new Map(),
    closeSweeps: new Map(),
    closeSweepsInFlight: new Set(),
    deals: new Map([[DEAL_ID, { deal, initialOrders: [], currentOrders: [] }]]),
    dealStatusMap: new Map(),
    dealSymbolMap: new Map(),
    sharedStream: { addOrder: () => undefined, removeOrder: () => undefined },
    shouldProceed: () => false,
    startMethod: () => '1',
    endMethod: () => undefined,
    handleLog: () => undefined,
    handleDebug: () => undefined,
    handleWarn: () => undefined,
    handleErrors: () => undefined,
    processError: async () => undefined,
    emit: () => undefined,
    updateData: () => undefined,
    updateOrderOnDb: () => undefined,
    setOrdersToRedis: () => undefined,
    getFromRedis: async () => null,
    setToRedis: async (key: string, data: any) => {
      if (key === 'closeSweeps') {
        rec.redis.push(data.map((e: any) => e.dealId))
      }
    },
    cancelRetryJitter: () => 1,
    scheduleCancelRetry: () => undefined,
    refusedCancelRetryDelay: () => 0,
    sleepBeforeCancelRetry: async () => undefined,
    awaitPlacementInFlight: async () => undefined,
    resolveNeverPlacedOrder: async () => null,
    primeCancelBatch: async () => undefined,
    clearCancelBatch: () => undefined,
    noteOwnCancel: (id: string) => b.ownCancels.set(id, Date.now()),
    isOwnCancel: (id: string) => b.ownCancels.has(id),
    removeDealFromStopLossMethods: () => undefined,
    clearTrailingRetryTimer: () => undefined,
    botUpdateStats: () => undefined,
    resetAssets: () => undefined,
    updateBotDeals: async () => undefined,
    updateUsage: () => undefined,
    checkDealsAllowedMethods: async () => undefined,
    updateDealLastTime: () => undefined,
    getAggregatedSettings: async () => ({}),
    saveDeal: () => undefined,
    sendDealClosedAlert: () => undefined,
    updateDealLastPrices: () => undefined,
    checkClosedDeals: async () => undefined,
    afterDealClose: async () => undefined,
    getOrderId: (p: string) => `${p}-again-${++n}`,
    getLatestPrice: async () => PRICE,
    baseAssetPrecision: async () => 1,
    getUserFee: async () => ({ maker: 0, taker: 0 }),
    getUsdRate: async () => 1,
    profitBase: async () => false,
    getExchangeInfo: async () => ({
      pair: SYMBOL,
      priceAssetPrecision: 4,
      baseAsset: { minAmount: 0.1, step: 0.1, name: 'QQQ' },
      quoteAsset: { minAmount: 1, step: 0.01, name: 'USDC' },
    }),
    botEventDb: { createData: (e: any) => rec.userEvents.push(e) },
    dealsDb: {
      readData: async () => ({ status: StatusEnum.notok, data: null }),
      updateData: async () => ({ status: StatusEnum.ok, data: null }),
    },
    ordersDb: {
      readData: async () => ({
        status: StatusEnum.ok,
        data: { result: [order(SWEEP_ID), dcaOrder()], count: 2 },
      }),
      updateData: async () => ({ status: StatusEnum.ok }),
    },
    sendGridToExchange: async (grid: any) => {
      rec.sent.push({ id: grid.newClientOrderId, qty: grid.qty })
      return order(grid.newClientOrderId, { origQty: `${grid.qty}` })
    },
    exchange: {
      cancelOrder: async (q: { newClientOrderId: string }) => {
        // Coinbase cancels by the venue's own order id.
        const id = q.newClientOrderId.replace(/^venue-/, '')
        rec.cancels.push(id)
        const row = id === DCA_ID ? dcaOrder() : order(id)
        return {
          status: StatusEnum.ok,
          reason: null,
          data: { ...row, status: 'CANCELED' },
        }
      },
    },
  })
  if (!opts.fromDb) {
    b.setOrder(order(SWEEP_ID), false)
    b.setOrder(dcaOrder(), false)
  }
  if (opts.tracked !== false) {
    // What `closeDeal` leaves behind: sent, answered NEW, booked.
    b.registerRemainderSweep(SWEEP_ID, DEAL_ID, SYMBOL, QTY, false)
    b.trackRemainderSweep(
      DEAL_ID,
      SYMBOL,
      QTY,
      order(SWEEP_ID),
      Promise.resolve(),
    )
  }
  return { b, rec }
}

const close = (b: any) =>
  b.processDealClose(BOT_ID, DEAL_ID, { total: 0, totalUsd: 0 }, false)

const venueCancels = async (b: any, id: string) => {
  const o = order(id, { status: 'CANCELED' })
  await b.processCanceledOrder(o, o.updateTime, false)
  await new Promise((r) => setTimeout(r, 30))
}

describe('spec 525 — a close leaves its own remainder sweep working', () => {
  let removeStats: any
  before(function () {
    this.timeout(240000)
    Helper = createRequire(__filename)('./dcaHelper').default()
    removeStats = DealStats.getInstance().removeStats
    ;(DealStats.getInstance() as any).removeStats = async () => undefined
  })
  after(() => {
    ;(DealStats.getInstance() as any).removeStats = removeStats
  })

  it('§1.1 cancels the resting DCA order and not the sweep', async () => {
    const { b, rec } = makeBot()
    await close(b)
    expect(rec.cancels).to.deep.equal([DCA_ID])
    expect(b.getOrderFromMap(SWEEP_ID)?.status).to.equal('NEW')
  })

  it('§1.1 the same when the orders are read from the stored rows', async () => {
    const { b, rec } = makeBot({ fromDb: true })
    await close(b)
    expect(rec.cancels).to.deep.equal([DCA_ID])
  })

  it('§1.2 a working sweep does not keep the close-sweep record', async () => {
    const { b, rec } = makeBot()
    await close(b)
    expect(rec.redis[0]).to.deep.equal([DEAL_ID])
    expect(rec.redis[rec.redis.length - 1]).to.deep.equal([])
  })

  it('§1.3 a sweep the venue then cancels is sent once more, then reported', async () => {
    const { b, rec } = makeBot()
    await close(b)
    await venueCancels(b, SWEEP_ID)
    expect(rec.sent.map((s) => s.qty)).to.deep.equal([QTY])
    await venueCancels(b, rec.sent[0].id)
    expect(rec.sent).to.have.length(1)
    expect(rec.userEvents).to.have.length(1)
  })

  it('§1.4 a cancel ahead of another closing order still takes the sweep', async () => {
    const { b, rec } = makeBot()
    await b.cancelAllOrder(0, DEAL_ID, true)
    expect([...rec.cancels].sort()).to.deep.equal([DCA_ID, SWEEP_ID].sort())
  })

  it('§1.4 an untracked order is cancelled as before', async () => {
    const { b, rec } = makeBot({ tracked: false })
    await close(b)
    expect([...rec.cancels].sort()).to.deep.equal([DCA_ID, SWEEP_ID].sort())
  })
})
