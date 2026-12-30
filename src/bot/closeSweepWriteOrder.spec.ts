process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec `621.close-write-lands-after-the-sweep-write`.
 *
 * `closeDeal` sends its deal write without waiting for it, and `sellRemainder`
 * then books the leftover sweep on the same fields. The fake collection answers
 * each write after its own delay, so the close write can land last.
 *
 * Drives the REAL `closeDeal`, `saveDeal` and `sellRemainder`; only I/O is
 * stubbed. Harness shape from `closeSweepProfitBooking.spec.ts` (spec 260).
 * Synthetic ids and numbers.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { ExchangeEnum, StatusEnum } from '../../types'
import { MathHelper } from '../utils/math'

const DEAL_ID = 'aaaaaaaaaaaaaaaaaaaa0621'
const BOT_ID = 'bbbbbbbbbbbbbbbbbbbb0621'
const T0 = 1_790_000_000_000
const ENTRY = 100
const TP_PRICE = 99
const SWEEP_PRICE = 98
const ALL = 7
const TP_QTY = 3
const FUNDS = 100_000
const STEP = 0.1

let Helper: any
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

type Opts = {
  futures: boolean
  isLong: boolean
  closeDelay: number
  sweepDelay: number
  closeFails?: boolean
}

const build = (o: Opts) => {
  const dir = o.isLong ? 1 : -1
  const entrySide = o.isLong ? 'BUY' : 'SELL'
  const exitSide = o.isLong ? 'SELL' : 'BUY'
  const initial = { base: o.isLong ? 0 : FUNDS, quote: o.isLong ? FUNDS : 0 }
  const row = (
    id: string,
    side: string,
    qty: number,
    price: number,
    t: number,
  ) => ({
    clientOrderId: id,
    botId: BOT_ID,
    dealId: DEAL_ID,
    symbol: 'AAA-USD',
    baseAsset: 'AAA',
    quoteAsset: 'USD',
    side,
    type: 'MARKET',
    typeOrder: id.startsWith('D-BO') ? 'dealStart' : 'dealTP',
    status: 'FILLED',
    price: `${price}`,
    origQty: `${qty}`,
    executedQty: `${qty}`,
    cummulativeQuoteQty: `${qty * price}`,
    feeAsset: 'USD',
    feePaid: `${qty * price * 0.001}`,
    updateTime: t,
  })
  const entry = row('D-BO-0621', entrySide, ALL, ENTRY, T0)
  const tp = row('D-TP-0621', exitSide, TP_QTY, TP_PRICE, T0 + 1000)
  const deal: any = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: 'open',
    strategy: o.isLong ? 'LONG' : 'SHORT',
    symbol: { symbol: 'AAA-USD', baseAsset: 'AAA', quoteAsset: 'USD' },
    size: ALL,
    avgPrice: ENTRY,
    lastPrice: TP_PRICE,
    tpHistory: [],
    reduceFunds: [],
    funds: [],
    flags: ['newMultiTp', 'feeByAsset'],
    levels: { all: 3, complete: 1 },
    commission: 0,
    profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    funding: { total: 0, totalUsd: 0 },
    currentBalances: {
      base: initial.base + dir * ALL,
      quote: initial.quote - dir * ALL * ENTRY,
    },
    initialBalances: initial,
    assets: { used: { base: 0, quote: 0 }, required: { base: 0, quote: 0 } },
    updateTime: T0,
  }
  const stored: any = structuredClone(deal)
  const rows: any[] = [entry, tp]
  const sent: any[] = []
  const landed: string[] = []
  const tracked: { closeLanded: boolean }[] = []
  class TestBot extends Helper {
    public math = new MathHelper()
    public pendingClose = new Set<string>()
    public orders = new Map()
    public deals = new Map()
    public allowToPlaceOrders = new Map()
    public isLong = o.isLong
    public futures = o.futures
    public coinm = false
    public hedge = false
    public combo = false
    public botId = BOT_ID
    public botType = 'dca'
    public data: any = {
      exchange: o.futures ? ExchangeEnum.bybitUsdm : ExchangeEnum.kraken,
      settings: { name: 'bot', pair: ['AAA-USD'], type: 'regular' },
      flags: [],
      profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    }
    dealsDb = {
      readData: async () => ({
        status: StatusEnum.ok,
        data: { result: structuredClone(stored) },
      }),
      // Serialized when sent, applied when answered, as the driver does.
      updateData: async (_f: any, u: any) => {
        const set = structuredClone(u.$set ?? {})
        const kind =
          set.status === 'closed'
            ? 'close'
            : 'levels.complete' in set
              ? 'sweep'
              : 'other'
        await sleep(
          kind === 'close' ? o.closeDelay : kind === 'sweep' ? o.sweepDelay : 1,
        )
        landed.push(kind)
        if (kind === 'close' && o.closeFails) {
          return { status: StatusEnum.notok, reason: 'refused', data: null }
        }
        for (const [k, v] of Object.entries(set)) {
          if (k === 'levels.complete') {
            stored.levels.complete = v
          } else {
            stored[k] = v
          }
        }
        return { status: StatusEnum.ok, data: null }
      },
    }
    ordersDb = {
      readData: async () => ({
        status: StatusEnum.ok,
        data: { result: [entry] },
      }),
    }
    getDeal(id: string) {
      return id === DEAL_ID
        ? { deal, initialOrders: [], currentOrders: [] }
        : undefined
    }
    setDeal() {}
    async finishDealFunding() {}
    async profitBase() {
      return false
    }
    async getUserFee() {
      return { maker: 0.001, taker: 0.001 }
    }
    async getUsdRate() {
      return 1
    }
    async getExchangeInfo() {
      return {
        pair: 'AAA-USD',
        priceAssetPrecision: 2,
        baseAsset: { minAmount: 0.1, step: STEP, name: 'AAA' },
        quoteAsset: { minAmount: 1, step: 0.01, name: 'USD' },
      }
    }
    async getLatestPrice() {
      return SWEEP_PRICE
    }
    async baseAssetPrecision() {
      return 1
    }
    getOrderId(prefix: string) {
      return `${prefix}-${sent.length}`
    }
    convertGridToOrder(grid: any, additional: any) {
      return { ...grid, ...additional, clientOrderId: grid.newClientOrderId }
    }
    async sendGridToExchange(grid: any) {
      sent.push({ side: grid.side, qty: +grid.qty })
      const filled = row(
        grid.newClientOrderId,
        exitSide,
        +grid.qty,
        SWEEP_PRICE,
        T0 + 3000,
      )
      rows.push(filled)
      return filled
    }
    trackRemainderSweep(...a: any[]) {
      tracked.push({ closeLanded: landed.includes('close') })
      return super.trackRemainderSweep(...a)
    }
    async handleOrderErrors() {}
    getOrdersByStatusAndDealId({ status, dealId }: any) {
      const wanted = [status].flat()
      return rows.filter(
        (r: any) => r.dealId === dealId && wanted.includes(r.status),
      )
    }
    handleUnknownOrder() {}
    getPendingReduceFunds() {
      return { base: 0, quote: 0 }
    }
    async processDealClose() {
      return false
    }
    saveProfitToDb() {}
    shouldProceed() {
      return true
    }
    updateUserProfitStep() {}
    updateData() {}
    emit() {}
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    handleErrors() {}
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  const bot = new (TestBot as any)()
  const close = async () => {
    await bot.closeDeal(BOT_ID, DEAL_ID, { ...tp })
    await sleep(o.closeDelay + o.sweepDelay + 40)
  }
  return { bot, deal, stored, sent, landed, tracked, initial, close, exitSide }
}

const KINDS = [
  { name: '§1.1 futures short', futures: true, isLong: false },
  { name: '§1.1 futures long', futures: true, isLong: true },
  { name: '§1.2 spot long', futures: false, isLong: true },
  { name: '§1.2 spot short', futures: false, isLong: false },
]

describe('a late close write does not undo the sweep (spec 621)', () => {
  before(function () {
    // One ts-node compile of a large module.
    this.timeout(240000)
    Helper = createRequire(__filename)('./dcaHelper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  for (const k of KINDS) {
    for (const [when, closeDelay, sweepDelay] of [
      ['last', 60, 1],
      ['first', 1, 20],
    ] as const) {
      it(`${k.name}: the close write is answered ${when}`, async () => {
        const t = build({ ...k, closeDelay, sweepDelay })
        await t.close()
        // §2.1 one market sweep of what the take profit left.
        // A spot short's is one step less, for the fee.
        expect(t.sent.map((g) => g.side)).to.deep.equal([t.exitSide])
        expect(t.sent[0].qty).to.be.closeTo(ALL - TP_QTY, STEP + 1e-9)
        expect(t.stored.status).to.equal('closed')
        expect(t.stored.sellRemainder).to.equal(true)
        expect(t.stored.updateTime, 'stamp').to.equal(T0 + 3000)
        expect(t.stored.lastPrice).to.equal(SWEEP_PRICE)
        expect(t.stored.currentBalances.base, 'base').to.be.closeTo(
          t.initial.base,
          STEP + 1e-9,
        )
        for (const f of ['profit', 'currentBalances', 'commission'] as const) {
          expect(t.stored[f], f).to.deep.equal(t.deal[f])
        }
        // §1.4
        expect(t.stored.profit.total).to.be.closeTo(
          t.bot.data.profit.total,
          1e-9,
        )
      })
    }
  }

  it('§1.3 a close write that fails does not stop the sweep booking', async () => {
    const t = build({
      ...KINDS[0],
      closeDelay: 30,
      sweepDelay: 1,
      closeFails: true,
    })
    await t.close()
    expect(t.landed).to.include('sweep')
    expect(t.stored.updateTime).to.equal(T0 + 3000)
    expect(t.stored.currentBalances.base).to.be.closeTo(t.initial.base, 1e-9)
  })

  it('§2.3 a spot sweep is tracked before the close write is answered', async () => {
    const t = build({ ...KINDS[2], closeDelay: 60, sweepDelay: 1 })
    await t.close()
    expect(t.tracked).to.deep.equal([{ closeLanded: false }])
  })
})
