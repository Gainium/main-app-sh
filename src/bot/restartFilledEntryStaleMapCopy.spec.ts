process.env.NODE_ENV = 'testing'

/**
 * Regression test for spec
 * `460.restart-filled-entry-stale-map-copy`.
 *
 * The entry filled and its FILLED row reached Mongo, but the process stopped
 * before the debounced Redis snapshot of the order map caught up. On restart
 * the map is loaded from that snapshot, so it holds the entry unfilled, while
 * `restoreWork` finds the FILLED row in Mongo and opens the deal from it.
 * Every later read of the deal's orders (take-profit sizing, the over-close
 * bound) takes the map over Mongo, so the base order counted for nothing.
 *
 * Drives the REAL DCA `loadOrders` (cold-restart branch) and the REAL
 * `restoreWork`. Harness shape from `restartMidDealStart.spec.ts` (spec 172).
 * Exchange calls and `startDeal` are recorded, not run.
 *
 * Fixture ids are synthetic — this file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { StatusEnum, TypeOrderEnum } from '../../types'

const BOT_ID = '000000000000000000000b60'
const DEAL_ID = '000000000000000000000d60'
const SYMBOL = 'APRUSDT'
const TEN_MIN_AGO = Date.now() - 10 * 60 * 1000

/** The short deal's entry as Mongo holds it: FILLED. */
const BASE_FILLED = {
  _id: 'id-x-BO-000000000460',
  symbol: SYMBOL,
  clientOrderId: 'x-BO-000000000460',
  orderId: '1330000460',
  botId: BOT_ID,
  dealId: DEAL_ID,
  typeOrder: TypeOrderEnum.dealStart,
  side: 'SELL',
  price: '0.01982',
  origQty: '302',
  executedQty: '302',
  status: 'FILLED',
  updateTime: TEN_MIN_AGO,
} as any

/** The same entry as the pre-fill Redis snapshot holds it. */
const BASE_STALE = {
  ...BASE_FILLED,
  executedQty: '0',
  status: 'NEW',
  updateTime: TEN_MIN_AGO - 1000,
} as any

const dealDoc = () =>
  ({
    _id: DEAL_ID,
    botId: BOT_ID,
    status: 'start',
    symbol: { symbol: SYMBOL, baseAsset: 'APR', quoteAsset: 'USDT' },
    settings: { avgPrice: 0 },
    initialPrice: 0,
    lastPrice: 0,
    avgPrice: 0,
    currentBalances: { base: 0, quote: 0 },
    profit: { total: 0, totalUsd: 0 },
    levels: { all: 5, complete: 0 },
  }) as any

let Helper: any

describe('restart after an entry fill the order snapshot missed (spec 460)', () => {
  before(function () {
    this.timeout(240000)
    Helper = createRequire(__filename)('./dcaHelper').default()
  })

  const buildBot = (snapshotOrders: any[]) => {
    const raised = {
      started: [] as any[],
      mapAtStart: [] as any[],
      replaced: [] as string[],
      logs: [] as string[],
    }
    class TestBot extends (Helper as any) {
      raised = raised
      botId = BOT_ID
      userId = '000000000000000000000a60'
      combo = false
      loadingComplete = true
      serviceRestart = true
      secondRestart = false
      pairs = new Set([SYMBOL])
      data: any = {
        settings: { name: 'bot', pair: [SYMBOL] },
        status: 'open',
        exchange: 'binanceUsdm',
        flags: [],
        paperContext: false,
      }
      orders = new Map<string, any>()
      dealsDb = {
        readData: async (q: any) => {
          const d = dealDoc()
          const statusOk =
            q.status === undefined ||
            (typeof q.status === 'string'
              ? q.status === d.status
              : q.status.$in?.includes(d.status))
          const idOk =
            q._id === undefined ||
            (typeof q._id === 'string'
              ? q._id === d._id
              : q._id.$nin
                ? !q._id.$nin.map(String).includes(d._id)
                : q._id.$in
                  ? q._id.$in.map(String).includes(d._id)
                  : true)
          return {
            status: StatusEnum.ok,
            data: { result: statusOk && idOk ? [d] : [] },
          }
        },
        countData: async () => ({
          status: StatusEnum.ok,
          data: { result: 1 },
        }),
      }
      ordersDb = {
        readData: async (q: any, _f?: any, _o?: any, isArray?: boolean) => {
          const rows = [BASE_FILLED]
            .filter(
              (r) =>
                (q.dealId === undefined || q.dealId === r.dealId) &&
                (q.typeOrder === undefined || q.typeOrder === r.typeOrder) &&
                (q.clientOrderId === undefined ||
                  q.clientOrderId === r.clientOrderId),
            )
            .map((r) => ({ ...r }))
          return {
            status: StatusEnum.ok,
            data: { result: isArray ? rows : rows[0] },
          }
        },
      }
      async getFromRedis(key: string) {
        return key === 'deals'
          ? [
              {
                deal: dealDoc(),
                initialOrders: [],
                currentOrders: [],
                previousOrders: [],
              },
            ]
          : null
      }
      async _loadOrders() {
        return snapshotOrders.map((o) => ({ ...o }))
      }
      setOrder(o: any) {
        this.orders.set(o.clientOrderId, o)
      }
      getOrderFromMap(id: string) {
        return this.orders.get(id)
      }
      get allOrders() {
        return [...this.orders.values()]
      }
      setOrdersToRedis() {}
      setDealToRedis() {}
      scheduleDcaIndicatorSync() {}
      async baseAssetPrecision() {
        return 0
      }
      async getCommDeal() {
        return 0
      }
      async getExchangeInfo() {
        return { priceAssetPrecision: 5 }
      }
      async getUserFee() {
        return { maker: 0, taker: 0 }
      }
      get futures() {
        return true
      }
      shouldProceed() {
        return true
      }
      async startDeal(o: any) {
        raised.started.push({ ...o })
        const inMap = this.getOrderFromMap(o.clientOrderId)
        raised.mapAtStart.push(inMap ? { ...inMap } : undefined)
      }
      async placeBaseOrder(_b: string, _s: string, dealId: string) {
        raised.replaced.push(dealId)
      }
      calculateBotDeals() {}
      async getAggregatedSettings() {
        return { type: 'regular', startCondition: 'ASAP' }
      }
      async getSymbolsToOpenAsapDeals() {
        return []
      }
      async resumeCloseSweeps() {}
      async retireFinishedDealUnplacedOrders() {}
      async checkOrders() {}
      async clearAllOrderQuarantine() {}
      getOrdersByStatusAndDealId() {
        return []
      }
      async setCloseByTimer() {}
      async resumeTrailingCloseRetry() {}
      resumeBaseEntryRemainder() {}
      async restoreSettledBaseEntryAverage() {}
      updateDealBalances() {}
      async checkPlaceOrders() {}
      updateDealLastPrices() {}
      async openNewDeal() {}
      startTimeBasedTrigger() {}
      async startIndicatorInit() {}
      calculateBotBalances() {}
      async calculateUsage() {}
      emit() {
        return true
      }
      handleLog(m: string) {
        raised.logs.push(m)
      }
      handleWarn(m: string) {
        raised.logs.push(m)
      }
      handleDebug() {}
      handleErrors(m: string) {
        raised.logs.push(m)
      }
      startMethod() {
        return '1'
      }
      endMethod() {}
    }
    return new (TestBot as any)()
  }

  it('§1.1.1 the deal is opened with the FILLED entry in the order map', async () => {
    const bot = buildBot([BASE_STALE])
    await bot.loadOrders()
    expect(bot.getOrderFromMap(BASE_FILLED.clientOrderId)?.status).to.equal(
      'NEW',
      'fixture: the snapshot copy is the unfilled one',
    )
    await bot.restoreWork()
    expect(bot.raised.replaced, 'no second entry').to.deep.equal([])
    expect(
      bot.raised.started.map((o: any) => o.clientOrderId),
    ).to.deep.equal([BASE_FILLED.clientOrderId])
    const inMap = bot.raised.mapAtStart[0]
    expect(inMap?.status, 'map copy when startDeal runs').to.equal('FILLED')
    expect(inMap?.executedQty).to.equal('302')
  })

  it('§1.1.3 a map copy already FILLED is left as it is', async () => {
    const mapFilled = { ...BASE_FILLED, avgPrice: '0.01981' }
    const bot = buildBot([mapFilled])
    await bot.loadOrders()
    await bot.restoreWork()
    expect(bot.raised.mapAtStart[0]?.avgPrice).to.equal('0.01981')
  })

  it('§1.1.2 no snapshot copy at all: the FILLED row is put in the map', async () => {
    const bot = buildBot([])
    await bot.loadOrders()
    await bot.restoreWork()
    expect(bot.raised.mapAtStart[0]?.status).to.equal('FILLED')
  })
})
