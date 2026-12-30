process.env.NODE_ENV = 'testing'

/**
 * An entry that fills just as its deal is cancelled, or its bot stopped, must
 * be closed even when the venue reports the fill late.
 *
 * The cancel is answered "unknown order", because the order is gone. The order
 * lookup right after it still described the order as resting: part-filled for
 * its whole size, or as it was before the fill. The engine took that for a live
 * order, the stop then dropped the order map, and the stream's FILLED found no
 * order to settle. The position stayed open with nothing managing it.
 *
 * Spec: `specs/526.an-entry-that-fills-as-it-is-cancelled-is-closed.md`.
 * Run: `npm test` (mocha) from core/.
 *
 * No network / DB. The real close sweep, `cancelOrderOnExchange`, unknown-order
 * lookup, `processFilledOrder`, `updateDeal` and `sellRemainder` run on a DCA
 * helper built over the real MainBot. Only the venue, the DB and the clock are
 * stubs; what would be sent to the venue is recorded.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import MainBot from './main'
import { ExchangeEnum, StatusEnum } from '../../types'

const DEAL = 'aaaaaaaaaaaaaaaaaaaa0526'
const BOT = 'bbbbbbbbbbbbbbbbbbbb0526'
const SIZE = '0.0023'
const UNKNOWN = 'Unknown order 00000000-0000-4000-8000-000000000526'
const IN_PROGRESS = 'Order cancellation in progress'

const INFO = {
  pair: 'BTC-USD',
  priceAssetPrecision: 0,
  baseAsset: { minAmount: 0.0001, maxAmount: 1e9, step: 0.0001, name: 'BTC' },
  quoteAsset: { minAmount: 1, precision: 2, name: 'USD' },
}

const entry = (over: Record<string, unknown> = {}) =>
  ({
    symbol: 'BTC-USD',
    orderId: '00000000-0000-4000-8000-000000000526',
    clientOrderId: 'D-BO-entryFilledAsCancelled0526',
    botId: BOT,
    dealId: DEAL,
    typeOrder: 'dealStart',
    type: 'LIMIT',
    price: '59934',
    origQty: SIZE,
    executedQty: '0',
    status: 'NEW',
    side: 'SELL',
    updateTime: 1000,
    transactTime: 1000,
    ...over,
  }) as any

const ok = (data: any) => ({ status: StatusEnum.ok, reason: '', data })
const bad = (reason: string) => ({
  status: StatusEnum.notok,
  reason,
  data: null,
})
const flush = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r))
}

describe('an entry that fills as it is cancelled is closed (spec 526)', () => {
  let DCA: any

  before(function () {
    // One ts-node compile of a 40k-line module.
    this.timeout(180000)
    DCA = createRequire(__filename)('./dcaHelper').default(MainBot)
  })

  /**
   * @param answers successive answers of the order lookup; the last repeats.
   * @param refusal what the cancel is answered.
   */
  function dcaBot(answers: any[], refusal = UNKNOWN) {
    const rec = {
      lookups: 0,
      waits: [] as number[],
      scheduled: [] as number[],
      sent: [] as any[],
      errors: [] as string[],
      onWait: undefined as undefined | (() => Promise<void>),
    }
    const rows = new Map<string, any>()
    const b: any = Object.create(DCA.prototype)
    // `futures`, `coinm` and `isLong` are getters over the settings.
    b.data = {
      _id: BOT,
      status: 'closed',
      exchange: ExchangeEnum.krakenUsdm,
      exchangeUUID: '',
      paperContext: false,
      settings: { type: 'regular', strategy: 'SHORT', futures: true },
      profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
      deals: { active: 0, all: 1 },
    }
    b.botId = BOT
    b.math = new (createRequire(__filename)('../utils/math').MathHelper)()
    b.orders = new Map()
    b.orderStatuses = ['NEW', 'PARTIALLY_FILLED']
    b.ordersKeys = new Set()
    b.orderStatusMap = new Map()
    b.orderDealMap = new Map()
    b.canceledMap = new Map()
    b.unknownOrderInFlight = new Map()
    b.partiallyFilledFilledSet = new Set()
    b.ordersInBetweenUpdates = new Set()
    b.processedFilled = new Map()
    b.latestDealFillTime = new Map()
    b.dealUpdateOrders = new Map()
    b.runAfterLoadingQueue = []
    b.loadingComplete = true
    // The deal is already gone: `processDealClose` drops it before the sweep.
    b.deals = new Map()
    b.blockPriceCheck = false
    b.cancelRetryJitter = () => 1
    b.scheduleCancelRetry = (_f: unknown, ms: number) => rec.scheduled.push(ms)
    b.sharedStream = { addOrder: () => undefined, removeOrder: () => undefined }
    b.setOrdersToRedis = () => undefined
    b.exchange = {
      returnBad: () => (e: Error) => bad(e.message),
      returnGood: () => (d: unknown) => ok(d),
      cancelOrder: async () => bad(refusal),
      getOrder: async () => {
        const a = answers[Math.min(rec.lookups, answers.length - 1)]
        rec.lookups++
        return ok({ ...a })
      },
    }
    b.refusedCancelRetryDelay = () => 0
    b.sleepBeforeCancelRetry = async (ms: number) => {
      rec.waits.push(ms)
      await rec.onWait?.()
    }
    b.primeCancelBatch = async () => undefined
    b.clearCancelBatch = () => undefined
    b.awaitPlacementInFlight = async () => undefined
    b.resolveNeverPlacedOrder = async () => null
    b.noteOwnCancel = () => undefined
    b.noteCancelRefused = () => undefined
    b.startMethod = () => 1
    b.endMethod = () => undefined
    b.handleLog = () => undefined
    b.handleDebug = () => undefined
    b.handleWarn = () => undefined
    b.handleErrors = (reason: string) => rec.errors.push(reason)
    b.emit = () => undefined
    b.shouldProceed = () => true
    b.ordersDb = {
      countData: async () => ok({ result: 0 }),
      readData: async (q: any) => ok({ result: rows.get(q.clientOrderId) }),
      updateData: async (_q: any, o: any) => {
        rows.set(o.clientOrderId, { ...o })
        return ok(null)
      },
    }
    b.dealsDb = {
      readData: async () =>
        ok({
          result: {
            _id: DEAL,
            status: 'canceled',
            symbol: { symbol: 'BTC-USD', baseAsset: 'BTC', quoteAsset: 'USD' },
            levels: { complete: 0, all: 1 },
            currentBalances: { base: 0, quote: 0 },
            initialBalances: { base: 0, quote: 0 },
            profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
          },
        }),
      updateData: async () => ok(null),
    }
    b.updateOrderOnDb = (o: any) => rows.set(o.clientOrderId, { ...o })
    b.getExchangeInfo = async () => INFO
    b.getUserFee = async () => ({ maker: 0, taker: 0 })
    b.getLatestPrice = async () => 59934
    b.baseAssetPrecision = async () => 4
    b.convertOrderQuoteQty = async (_s: string, q: any) => q
    b.clearRefusedBaseEntries = () => undefined
    b.bookRemainderSweepReport = async () => false
    b.bookLimitRemainderSweep = async () => false
    b.getOrderId = (p: string) => `${p}-${rec.sent.length}`
    b.sendGridToExchange = async (g: any) => {
      rec.sent.push([g.side, g.qty])
      return null
    }
    return { b, rec, rows }
  }

  /** What a deal cancel does once the deal is dropped. */
  async function sweep(b: any) {
    await b.cancelAllOrder(59934, DEAL, true)
    b.removeOrdersByDeal(DEAL)
  }

  const full = { status: 'PARTIALLY_FILLED', executedQty: SIZE }
  const filled = { status: 'FILLED', executedQty: SIZE }

  it('control: a lookup that says FILLED closes the position', async () => {
    const { b, rec } = dcaBot([entry(filled)])
    b.setOrder(entry())
    await sweep(b)
    await flush()
    expect(rec.sent).to.deep.equal([['BUY', 0.0023]])
    expect(rec.lookups).to.equal(1)
  })

  it('§1.1.1 part-filled for its whole size is a full fill', async () => {
    const { b, rec, rows } = dcaBot([entry(full)])
    b.setOrder(entry())
    await sweep(b)
    await flush()
    expect(rec.sent, 'closing order').to.deep.equal([['BUY', 0.0023]])
    expect(rec.lookups).to.equal(1)
    expect(rows.get(entry().clientOrderId).status).to.equal('FILLED')
  })

  it('§1.1.1 also when the row already says part-filled for its whole size', async () => {
    const { b, rec } = dcaBot([entry(full)])
    b.setOrder(entry(full))
    await sweep(b)
    await flush()
    expect(rec.sent).to.deep.equal([['BUY', 0.0023]])
  })

  it('§1.1.2 a venue size larger than what executed is still part-filled', async () => {
    const { b, rec } = dcaBot([entry({ ...full, origQty: '0.0046' })])
    b.setOrder(entry())
    await sweep(b)
    await flush()
    expect(rec.sent).to.deep.equal([])
    expect(b.getOrderFromMap(entry().clientOrderId).status).to.equal(
      'PARTIALLY_FILLED',
    )
  })

  for (const [name, stale] of [
    ['NEW', { status: 'NEW', executedQty: '0' }],
    ['part-filled', { status: 'PARTIALLY_FILLED', executedQty: '0.001' }],
  ] as [string, any][]) {
    it(`§1.2.1 asks again when the gone order is still described as ${name}`, async () => {
      const { b, rec } = dcaBot([entry(stale), entry(stale), entry(filled)])
      b.setOrder(entry())
      await sweep(b)
      await flush()
      expect(rec.sent).to.deep.equal([['BUY', 0.0023]])
      expect(rec.waits).to.have.length(2)
      expect(rec.scheduled, 'nothing left to retry').to.deep.equal([])
    })
  }

  it('§1.2.1 the closing order is sent even if the stop wipes the bot next', async () => {
    const { b, rec } = dcaBot([entry(), entry(filled)])
    b.setOrder(entry())
    await sweep(b)
    // `stop()` runs `clearClassProperties` as soon as the sweep returns.
    b.orders = new Map()
    b.ordersKeys = new Set()
    b.orderStatusMap = new Map()
    b.orderDealMap = new Map()
    b.loadingComplete = false
    await flush()
    expect(rec.sent).to.deep.equal([['BUY', 0.0023]])
  })

  it('§1.2.2 a fill the stream settles during the wait is closed once', async () => {
    const { b, rec } = dcaBot([entry()])
    b.setOrder(entry())
    rec.onWait = async () => {
      rec.onWait = undefined
      const o = entry(filled)
      b.setOrder(o)
      await b.processFilledOrder(o)
    }
    await sweep(b)
    await flush()
    expect(rec.sent).to.deep.equal([['BUY', 0.0023]])
    expect(rec.lookups, 'no second lookup').to.equal(1)
  })

  it('§1.2.3 an order still resting after the waits goes on the deferred ladder', async () => {
    const { b, rec } = dcaBot([entry()])
    b.setOrder(entry())
    await sweep(b)
    await flush()
    expect(rec.sent).to.deep.equal([])
    expect(rec.waits.length).to.be.greaterThan(0)
    expect(rec.scheduled).to.deep.equal([30_000])
    expect(b.getOrderFromMap(entry().clientOrderId).status).to.equal('NEW')
  })

  it('§1.2.4 an order the venue cancelled is retired after one lookup', async () => {
    const { b, rec } = dcaBot([entry({ status: 'CANCELED' })])
    b.setOrder(entry())
    await sweep(b)
    await flush()
    expect([rec.lookups, rec.waits, rec.sent, rec.scheduled]).to.deep.equal([
      1,
      [],
      [],
      [],
    ])
  })

  it('§1.3.1 an open deal is untouched: one lookup, no wait, no order', async () => {
    const { b, rec } = dcaBot([entry()])
    b.setOrder(entry())
    b.deals.set(DEAL, { deal: { _id: DEAL, status: 'open' } })
    await b.cancelOrderOnExchange(entry())
    await flush()
    expect([rec.lookups, rec.waits, rec.sent, rec.scheduled]).to.deep.equal([
      1,
      [],
      [],
      [],
    ])
  })

  it('§1.2.1 "cancellation in progress" takes the same route', async function () {
    this.timeout(15000)
    const { b, rec } = dcaBot([entry(), entry(filled)], IN_PROGRESS)
    b.setOrder(entry())
    await sweep(b)
    await flush()
    expect(rec.sent).to.deep.equal([['BUY', 0.0023]])
  })
})
