process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec `365.remainder-sweep-in-flight-when-next-deal-opens`.
 *
 * Replays the prod sequence of spec §2 (Coinbase DEXT-USDC): a closed deal's
 * market `D-SR` sweep is sent, the venue's answer to the send arrives late,
 * the stream reports NEW and then CANCELED with nothing filled, and a new deal
 * on the same symbol is being opened meanwhile. Drives the REAL
 * `sellRemainder`, `placeBaseOrder` (up to `createDeal`) and the order-report
 * processors. The venue and Mongo are recorded fakes, so nothing is placed.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before, after } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../utils/math'
import { DealStats } from './worker/statsService'
import { DCADealStatusEnum, ExchangeEnum, StatusEnum } from '../../types'

const BOT_ID = 'bbbbbbbbbbbbbbbbbbbb0365'
const DEAL_ID = 'aaaaaaaaaaaaaaaaaaaa0365'
const SYMBOL = 'DEXT-USDC'
const REMAINDER = 578.7
const AVG = 0.04
const PRICE = 0.03958
const TAKER = 0.006

let Helper: any

/**
 * What the fake venue does with the n-th sweep it is sent (0-based): when it
 * answers the send, and which stream reports follow, in ms after the send.
 */
type Script = {
  answerMs: number
  answerStatus?: string
  answerFilled?: number
  stream: { ms: number; status: string; filled: number }[]
}

const makeBot = (
  scripts: Script[],
  opts: { waitMs?: number; ownCancel?: boolean } = {},
) => {
  const t0 = Date.now()
  const at = () => Date.now() - t0
  const rec = {
    incs: [] as any[],
    sent: [] as { id: string; qty: number }[],
    created: [] as number[],
    events: [] as string[],
    warnings: [] as string[],
    userEvents: [] as any[],
    errors: [] as string[],
    tpPath: [] as string[],
  }
  const deal: any = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: DCADealStatusEnum.closed,
    strategy: 'LONG',
    symbol: { symbol: SYMBOL, baseAsset: 'DEXT', quoteAsset: 'USDC' },
    avgPrice: AVG,
    lastPrice: 0.04345,
    closeTime: 1796405493273,
    initialBalances: { base: 0, quote: 230 },
    currentBalances: { base: REMAINDER, quote: 208.97 },
    profit: { total: 1, totalUsd: 1, pureBase: REMAINDER, pureQuote: 1 },
    commission: 0,
    levels: { all: 5, complete: 2 },
    assets: { used: { base: 0, quote: 0 }, required: { base: 0, quote: 0 } },
    stats: { trackTime: 0 },
  }
  const b: any = new Helper()
  Object.assign(b, {
    math: new MathHelper(),
    botId: BOT_ID,
    botType: 'dca',
    userId: 'u',
    combo: false,
    isLong: true,
    futures: false,
    coinm: false,
    hedge: false,
    loadingComplete: true,
    orders: new Map(),
    deals: new Map(),
    processedFilled: new Map(),
    orderStatuses: ['NEW', 'PARTIALLY_FILLED'],
    data: {
      exchange: ExchangeEnum.coinbase,
      status: 'open',
      settings: { name: 'bot', pair: [SYMBOL], type: 'regular' },
      profit: { total: 0, totalUsd: 0, freeTotal: 0, freeTotalUsd: 0 },
      flags: [],
    },
  })
  if (opts.waitMs !== undefined) {
    b.remainderSweepWaitMs = opts.waitMs
  }
  const report = (id: string, qty: number, status: string, filled: number) => ({
    clientOrderId: id,
    botId: BOT_ID,
    dealId: DEAL_ID,
    symbol: SYMBOL,
    side: 'SELL',
    type: 'MARKET',
    typeOrder: 'dealTP',
    status,
    price: `${PRICE}`,
    origQty: `${qty}`,
    executedQty: `${filled}`,
    cummulativeQuoteQty: `${filled * PRICE}`,
    updateTime: 1796405493733,
  })
  const deliver = async (o: any) => {
    rec.events.push(`${at()} stream ${o.status} ${o.clientOrderId}`)
    try {
      if (o.status === 'FILLED') {
        await b.processFilledOrder(o)
      } else if (o.status === 'PARTIALLY_FILLED') {
        await b.processPartiallyFilledOrder(o)
      } else if (o.status === 'CANCELED' || o.status === 'EXPIRED') {
        await b.processCanceledOrder(o, o.updateTime, o.status === 'EXPIRED')
      }
    } catch (e) {
      rec.errors.push(`${(e as Error)?.message ?? e}`)
    }
  }
  let n = 0
  let sends = 0
  Object.assign(b, {
    shouldProceed: () => true,
    startMethod: () => '1',
    endMethod: () => undefined,
    handleLog: (m: string) => rec.events.push(`${at()} log ${m}`),
    handleDebug: () => undefined,
    handleWarn: (m: string) => rec.warnings.push(m),
    handleErrors: (m: string) => rec.events.push(`${at()} error ${m}`),
    processError: async () => undefined,
    emit: () => undefined,
    updateData: () => undefined,
    saveProfitToDb: () => undefined,
    profitBase: async () => false,
    getOrderId: (p: string) => `${p}-${++n}`,
    getExchangeInfo: async () => ({
      pair: SYMBOL,
      priceAssetPrecision: 5,
      baseAsset: { minAmount: 0.1, step: 0.1, name: 'DEXT' },
      quoteAsset: { minAmount: 1, step: 0.000001, name: 'USDC' },
    }),
    getUserFee: async () => ({ maker: 0.004, taker: TAKER }),
    getLatestPrice: async () => PRICE,
    baseAssetPrecision: async () => 1,
    getUsdRate: async () => 1,
    isOwnCancel: () => !!opts.ownCancel,
    getDeal: (id: string) =>
      id === DEAL_ID ? { deal, initialOrders: [], currentOrders: [] } : undefined,
    botEventDb: { createData: (e: any) => rec.userEvents.push(e) },
    ordersDb: {
      readData: async () => ({
        status: StatusEnum.ok,
        data: { result: [], count: 0 },
      }),
      countData: async () => ({ status: StatusEnum.ok, data: { result: 0 } }),
    },
    dealsDb: {
      readData: async () => ({
        status: StatusEnum.ok,
        data: { result: { ...deal } },
      }),
      updateData: async (_q: any, update: any) => {
        if (update.$inc) {
          rec.incs.push(update.$inc)
        }
        return { status: StatusEnum.ok, data: null }
      },
    },
    sendGridToExchange: async (grid: any) => {
      const script = scripts[sends++] ?? scripts[scripts.length - 1]
      const id = grid.newClientOrderId
      rec.sent.push({ id, qty: grid.qty })
      rec.events.push(`${at()} send ${id} ${grid.qty}`)
      for (const s of script.stream) {
        setTimeout(
          () =>
            deliver(
              report(
                id,
                grid.qty,
                s.status,
                // `NaN`: everything sent.
                Number.isNaN(s.filled) ? grid.qty : s.filled,
              ),
            ),
          s.ms,
        )
      }
      await new Promise((r) => setTimeout(r, script.answerMs))
      rec.events.push(`${at()} answer ${id}`)
      return report(
        id,
        grid.qty,
        script.answerStatus ?? 'NEW',
        script.answerFilled ?? 0,
      )
    },
    // The cancelled-take-profit path of an open deal: must never be reached
    // by a sweep report.
    settleCanceledReduceFunds: async () => false,
    armLostClose: (o: any) => {
      rec.tpPath.push(o.clientOrderId)
      return true
    },
    updatePartiallyFilledTP: (o: any) => rec.tpPath.push(o.clientOrderId),
    // `placeBaseOrder` up to the deal it creates.
    resetPending: () => undefined,
    createDeal: async () => {
      rec.created.push(at())
      rec.events.push(`${at()} createDeal`)
      return undefined
    },
  })
  return { b, rec, deal, at }
}

/** The post-close sweep of the closed deal's remainder. */
const sweep = (b: any, deal: any) =>
  b.sellRemainder(
    DEAL_ID,
    REMAINDER,
    AVG,
    true,
    { deal, initialOrders: [], currentOrders: [] },
    undefined,
    true,
  )

const openNext = (b: any) => b.placeBaseOrder(BOT_ID, SYMBOL)

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

const idx = (rec: any, needle: string) =>
  rec.events.findIndex((e: string) => e.includes(needle))

const sum = (incs: any[], key: string) =>
  incs.reduce((acc, i) => acc + (i[key] ?? 0), 0)

/** The prod sweep: answered late, NEW then CANCELED with nothing filled. */
const SELF_TRADED: Script = {
  answerMs: 300,
  stream: [
    { ms: 50, status: 'NEW', filled: 0 },
    { ms: 500, status: 'CANCELED', filled: 0 },
  ],
}
/** A sweep the venue fills shortly after answering. */
const FILLS: Script = {
  answerMs: 0,
  stream: [{ ms: 100, status: 'FILLED', filled: NaN }],
}

describe('spec 365 — a remainder sweep in flight when the next deal opens', () => {
  let originalRemoveStats: any
  before(function () {
    this.timeout(240000)
    Helper = createRequire(__filename)('./dcaHelper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
    originalRemoveStats = DealStats.getInstance().removeStats
    ;(DealStats.getInstance() as any).removeStats = async () => undefined
  })
  after(() => {
    ;(DealStats.getInstance() as any).removeStats = originalRemoveStats
  })

  it('§1.1.1/§1.1.2/§1.1.3/§1.1.4 prod replay: the next base order waits for the sweep, the cancelled sweep is re-sent once', async () => {
    const { b, rec, deal } = makeBot([SELF_TRADED, FILLS])
    const swept = sweep(b, deal)
    await wait(30)
    await openNext(b)
    await swept
    await wait(400)

    expect(rec.errors).to.deep.equal([])
    // §1.1.3: no sweep report on the take-profit path.
    expect(rec.tpPath).to.deep.equal([])
    // §1.1.4: one re-send, for everything (nothing was filled).
    expect(rec.sent.map((s) => s.qty)).to.deep.equal([REMAINDER, REMAINDER])
    // §1.1.2: the base order waits until the sweep ended and its re-send
    // filled.
    expect(rec.created).to.have.length(1)
    const created = idx(rec, 'createDeal')
    expect(created).to.be.greaterThan(idx(rec, 'stream CANCELED'))
    expect(created).to.be.greaterThan(idx(rec, 'stream FILLED'))
    // §1.1.6: the re-send's fill is booked once onto the closed deal.
    expect(sum(rec.incs, 'currentBalances.base')).to.be.closeTo(-REMAINDER, 1e-9)
  })

  it('§1.1.4 a cancel arriving after the wait gave up is still re-sent once', async () => {
    const late: Script = {
      answerMs: 0,
      stream: [{ ms: 400, status: 'CANCELED', filled: 0 }],
    }
    const { b, rec, deal } = makeBot([late, FILLS], { waitMs: 100 })
    await sweep(b, deal)
    await openNext(b)
    expect(rec.created).to.have.length(1)
    await wait(700)
    expect(rec.errors).to.deep.equal([])
    expect(rec.tpPath).to.deep.equal([])
    expect(rec.sent.map((s) => s.qty)).to.deep.equal([REMAINDER, REMAINDER])
    expect(sum(rec.incs, 'currentBalances.base')).to.be.closeTo(-REMAINDER, 1e-9)
    expect(rec.userEvents).to.have.length(0)
  })

  it('§1.1.4 a sweep the bot itself cancelled is not re-sent', async () => {
    const late: Script = {
      answerMs: 0,
      stream: [{ ms: 200, status: 'CANCELED', filled: 0 }],
    }
    const { b, rec, deal } = makeBot([late], { waitMs: 50, ownCancel: true })
    await sweep(b, deal)
    await openNext(b)
    await wait(400)
    expect(rec.errors).to.deep.equal([])
    expect(rec.sent).to.have.length(1)
    expect(rec.userEvents).to.have.length(0)
  })

  it('§1.1.5 a re-send the venue also cancels unsold is reported to the user, not sent a third time', async () => {
    const { b, rec, deal } = makeBot([SELF_TRADED, SELF_TRADED])
    const swept = sweep(b, deal)
    await wait(30)
    await openNext(b)
    await swept
    await wait(1200)
    expect(rec.errors).to.deep.equal([])
    expect(rec.tpPath).to.deep.equal([])
    expect(rec.sent).to.have.length(2)
    const warned = rec.userEvents.filter((e) => e.type === 'warning')
    expect(warned).to.have.length(1)
    expect(warned[0].description).to.contain(`${REMAINDER} DEXT`)
  })

  it('§1.1.6 a fill reported before the answer is booked once, the rest re-sent', async () => {
    const partial: Script = {
      answerMs: 300,
      stream: [
        { ms: 50, status: 'PARTIALLY_FILLED', filled: 100 },
        { ms: 150, status: 'CANCELED', filled: 100 },
      ],
    }
    const { b, rec, deal } = makeBot([partial, FILLS])
    const swept = sweep(b, deal)
    await wait(30)
    await openNext(b)
    await swept
    await wait(400)
    expect(rec.errors).to.deep.equal([])
    expect(rec.tpPath).to.deep.equal([])
    expect(rec.sent.map((s) => s.qty)).to.deep.equal([REMAINDER, 478.7])
    expect(sum(rec.incs, 'currentBalances.base')).to.be.closeTo(-REMAINDER, 1e-9)
    expect(sum(rec.incs, 'currentBalances.quote')).to.be.closeTo(
      REMAINDER * PRICE,
      1e-9,
    )
  })
})
