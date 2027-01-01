process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec
 * `541.a-close-refused-while-its-remainder-runs-is-not-an-error`.
 *
 * Drives the real `dcaHelper` over the real `MainBot`: the remainder sweep
 * (`fillPartiallyFilledOrder`), the over-close bound, the refusal, both error
 * reports and `closeDeal`. Only the exchange, the database and the final
 * notification are stubs.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { ExchangeEnum, StatusEnum } from '../../types'
import { MathHelper } from '../utils/math'
import { isLimitOnlyReason } from './limitOnlyEntry'
import { isPositionAlreadyClosedReason } from './positionAlreadyClosed'
import { runningRemainderReason } from './dca/overCloseCap'
import MainBot, { matchesNotEnoughBalance } from './main'

const DEAL_ID = 'aaaaaaaaaaaaaaaaaaaa0541'
const BOT_ID = 'bbbbbbbbbbbbbbbbbbbb0541'
const TP_ID = 'D-TP-0541'
const POSITION = 4000
const BOOK_FILL = 1000
const PRICE = 0.01
const PASSED = new Error('passed the over-close bound')
const MARKET_CLOSED = 'Market is closed.'
const NO_BALANCE = 'Account has insufficient balance for requested action.'

type Row = Record<string, any>
type Side = 'BUY' | 'SELL'

const row = (
  clientOrderId: string,
  side: Side,
  typeOrder: string,
  origQty: number,
  executedQty: number,
  status = 'FILLED',
): Row => ({
  clientOrderId,
  botId: BOT_ID,
  dealId: DEAL_ID,
  symbol: 'ALTUSDT',
  exchange: ExchangeEnum.kucoin,
  side,
  type: 'MARKET',
  typeOrder,
  status,
  price: `${PRICE}`,
  origPrice: `${PRICE}`,
  origQty: `${origQty}`,
  executedQty: `${executedQty}`,
  updateTime: 1796378443000,
})

const INFO = {
  pair: 'ALTUSDT',
  priceAssetPrecision: 5,
  baseAsset: { minAmount: 1, step: 1, name: 'ALT' },
  quoteAsset: { minAmount: 1, step: 0.00000001, name: 'USDT' },
}

let Helper: any
let bots = 0

/** What the sweep's own order answers, and its row in the database. */
type Remainder = {
  answer: Row | string | undefined
  /** Successive reads of the order's row after the sweep has ended. */
  reads?: { status: string; executedQty: string }[]
}

const makeBot = (opts: { strategy?: 'SHORT' | 'LONG'; free?: number } = {}) => {
  const long = opts.strategy === 'LONG'
  const entrySide: Side = long ? 'BUY' : 'SELL'
  const closeSide: Side = long ? 'SELL' : 'BUY'
  const entry = row('D-BO-0541', entrySide, 'dealStart', POSITION, POSITION)
  const tp = row(TP_ID, closeSide, 'dealTP', POSITION, BOOK_FILL)
  // The sweep locks per bot and order: a failed case must not block the next.
  tp.botId = `${BOT_ID}-${++bots}`
  /** The database's rows; the swept row there keeps its book fill. */
  const db: Row[] = [entry, { ...tp }]
  const brReads: { status: string; executedQty: string }[] = []
  const deal: Row = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: 'open',
    strategy: opts.strategy ?? 'SHORT',
    symbol: { symbol: 'ALTUSDT', baseAsset: 'ALT', quoteAsset: 'USDT' },
    size: POSITION,
    avgPrice: PRICE,
    lastPrice: PRICE,
    settings: {},
    tpHistory: [],
    reduceFunds: [],
    funds: [],
    pendingAddFunds: [],
    levels: { all: 2, complete: 1 },
    commission: 0,
    profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    initialBalances: long ? { base: 0, quote: 40 } : { base: 4000, quote: 0 },
    currentBalances: long ? { base: 4000, quote: 0 } : { base: 0, quote: 40 },
    assets: { used: { base: 0, quote: 0 }, required: { base: 0, quote: 0 } },
    updateTime: 1796378443000,
  }
  const full = { deal, initialOrders: [], currentOrders: [] }
  const events: string[] = []
  const alerts: string[] = []
  const warns: string[] = []
  const guards: Row[] = []
  const passed: Row[] = []
  const saved: Row[] = []
  const waits: number[] = []
  const followUps: Promise<void>[] = []
  let answerRemainder: (r: Remainder) => void = () => undefined
  const remainder = new Promise<Remainder>((r) => (answerRemainder = r))

  class TestBot extends Helper {
    get futures() {
      return false
    }
    get coinm() {
      return false
    }
    get hedge() {
      return false
    }
    get combo() {
      return false
    }
    getDeal(id: string) {
      return id === DEAL_ID ? full : undefined
    }
    setDeal() {}
    async saveDeal(_d: unknown, fields: Row) {
      saved.push(fields)
    }
    getOrderFromMap(id: string) {
      return this.orders.get(id)
    }
    getOrdersByStatusAndDealId({ status }: any) {
      const all = [...this.orders.values()]
      const wanted = status && [status].flat()
      return wanted ? all.filter((o: any) => wanted.includes(o.status)) : all
    }
    settleShortCloseCarry() {}
    async finishDealFunding() {}
    async getAggregatedSettings() {
      return {}
    }
    async profitBase() {
      return false
    }
    async getUserFee() {
      return { maker: 0, taker: 0 }
    }
    async getCommDeal() {
      return 0
    }
    async getUsdRate() {
      return 1
    }
    async getExchangeInfo() {
      return INFO
    }
    async getLatestPrice() {
      return PRICE
    }
    async baseAssetPrecision() {
      return 0
    }
    async checkAssets() {
      return new Map([
        ['USDT', { asset: 'USDT', free: `${opts.free ?? 1000}`, locked: '0' }],
        ['ALT', { asset: 'ALT', free: '100000', locked: '0' }],
      ])
    }
    convertGridToOrder(grid: any, additional: any) {
      return {
        ...row(
          grid.newClientOrderId,
          `${grid.side}`.toUpperCase() as Side,
          grid.type,
          grid.qty,
          0,
          'NEW',
        ),
        type: additional.type,
      }
    }
    async sendGridToExchange(grid: any, additional: any, _ed: any, ret: any) {
      const order = this.convertGridToOrder(grid, additional)
      if (grid.newClientOrderId.startsWith('GA-BR')) {
        const r = await remainder
        brReads.push(...(r.reads ?? []))
        if (brReads.length) db.push({ ...order, ...brReads[0] })
        if (typeof r.answer === 'string') {
          await this.handleOrderErrors(r.answer, order, 'sendOrderToExchange()')
          return undefined
        }
        return r.answer && { ...order, ...r.answer }
      }
      return this.send(order, !!ret)
    }
    /** The real send, up to the point where the order would leave. */
    async send(order: Row, ret = true) {
      try {
        return await this._sendOrderToExchange(order, ret, 0, false, false, {})
      } catch (e) {
        if (e !== PASSED) throw e
        passed.push(order)
        return { ...order, status: 'FILLED', executedQty: order.origQty }
      }
    }
    async closingOrderOverClose(order: any) {
      const r = await super.closingOrderOverClose(order)
      if (r !== 'refuse') throw PASSED
      return r
    }
    reportAfterRunningRemainder(...a: any[]) {
      const p = super.reportAfterRunningRemainder(...a)
      followUps.push(p)
      return p
    }
    async sleepForClosingFill(ms: number) {
      if (ms < 10000) return
      waits.push(ms)
      if (brReads.length > 1) brReads.shift()
      const br = db.find((o) => o.typeOrder === 'br')
      if (br) Object.assign(br, brReads[0])
    }
    async cancelOrderOnExchange(o: any) {
      return { ...o, status: 'CANCELED' }
    }
    async restoreOrReportRefusedClose() {}
    getPendingReduceFunds() {
      return { base: 0, quote: 0 }
    }
    async processDealClose() {
      return false
    }
    async computeObservedFeeLedger() {
      return null
    }
    saveProfitToDb() {}
    shouldProceed() {
      return true
    }
    updateUserProfitStep() {}
    updateNotEnoughBalanceErrors() {}
    markGridOrderStuck() {}
    closeDealById() {}
    closeRemainderByLimit() {}
    handleUnknownOrder() {}
    updateData() {}
    emit() {}
    async processError(...a: any[]) {
      if (a[4]) alerts.push(a[7])
    }
    handleLog() {}
    handleDebug() {}
    handleWarn(m: string) {
      warns.push(m)
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  const bot: any = new (TestBot as any)()
  Object.assign(bot, {
    math: new MathHelper(),
    isLong: long,
    botId: BOT_ID,
    userId: 'user',
    botType: 'dca',
    data: {
      exchange: ExchangeEnum.kucoin,
      settings: { name: 'bot', pair: ['ALTUSDT'], type: 'regular' },
      flags: [],
      profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    },
    orders: new Map<string, any>([[TP_ID, { ...tp }]]),
    deals: new Map(),
    pendingClose: new Set(),
    allowToPlaceOrders: new Map(),
    ordersInBetweenUpdates: new Set(),
    partiallyFilledFilledSet: new Set(),
    dealUpdateOrders: new Map([[DEAL_ID, new Set(['D-BO-0541'])]]),
    dealsDb: {
      readData: async () => ({ status: StatusEnum.ok, data: { result: deal } }),
      updateData: async () => ({ status: StatusEnum.ok, data: null }),
    },
    ordersDb: {
      readData: async (q: Row) => ({
        status: StatusEnum.ok,
        reason: null,
        data: {
          result: db
            .filter((o) => !q.typeOrder || o.typeOrder === q.typeOrder)
            .filter((o) => typeof q.side !== 'string' || o.side === q.side)
            .map((o) => ({ ...o })),
        },
      }),
    },
    botEventDb: {
      createData: async (e: Row) => {
        events.push(e.description)
        return { status: StatusEnum.ok }
      },
    },
    overCloseGuardDb: {
      createData: async (g: Row) => {
        guards.push(g)
        return { status: StatusEnum.ok }
      },
    },
  })
  const startSweep = () => {
    const swept = bot.fillPartiallyFilledOrder({ ...tp })
    return { swept }
  }
  return {
    bot,
    deal,
    db,
    tp,
    events,
    alerts,
    warns,
    guards,
    passed,
    saved,
    waits,
    followUps,
    startSweep,
    answerRemainder: (r: Remainder) => answerRemainder(r),
    sweepOrder: (id = 'D-SR-0541', qty = POSITION - BOOK_FILL) =>
      row(id, closeSide, 'dealTP', qty, 0, 'NEW'),
  }
}

const refusedWarns = (w: string[]) => w.filter((m) => m.endsWith(', refused'))

/** Close the deal while the take profit's remainder order is running. */
const closeWhileRunning = async (
  t: ReturnType<typeof makeBot>,
  r: Remainder,
  endsBeforeClose = false,
) => {
  const { swept } = t.startSweep()
  await new Promise((res) => setImmediate(res))
  if (endsBeforeClose) {
    // The sweep ends right after the refusal, before the close is saved.
    const real = t.bot.handleOrderErrors
    t.bot.handleOrderErrors = async function (...a: any[]) {
      // Once: the remainder order reports its own refusal through here too.
      t.bot.handleOrderErrors = real
      await real.apply(this, a)
      t.answerRemainder(r)
      await swept
    }
  }
  await t.bot.closeDeal(t.tp.botId, DEAL_ID, { ...t.tp })
  expect(t.deal.status).to.equal('closed')
  expect(refusedWarns(t.warns), 'the sweep was refused').to.have.length(1)
  t.answerRemainder(r)
  await swept
  await Promise.all(t.followUps)
}

describe('spec 541 a close refused while its remainder order runs', () => {
  before(function (this: Mocha.Context) {
    // One ts-node compile of a 34k-line module.
    this.timeout(180000)
    // The real `MainBot` methods, without its constructor's connections.
    class Base {
      constructor(..._a: any[]) {}
    }
    Object.setPrototypeOf(Base.prototype, (MainBot as any).prototype)
    Helper ??= createRequire(__filename)('./dcaHelper').default(Base as any)
  })

  describe('§2.1 only the running remainder leaves no room', () => {
    for (const strategy of ['SHORT', 'LONG'] as const) {
      it(`${strategy}: refused, logged and recorded, and not reported`, async () => {
        const t = makeBot({ strategy })
        const { swept } = t.startSweep()
        await new Promise((res) => setImmediate(res))
        const order = t.sweepOrder()
        const reason = await t.bot.send(order)
        // The caller's own report of the returned reason.
        await t.bot.handleOrderErrors(
          reason,
          order,
          'limitOrders()',
          'step',
          false,
          false,
        )
        expect(reason).to.match(/^Closing order refused/)
        expect(t.passed).to.deep.equal([])
        expect(refusedWarns(t.warns)).to.have.length(1)
        expect(t.guards.map((g) => [g.action, g.allowedQty])).to.deep.equal([
          ['refuse', 0],
        ])
        expect(t.events).to.deep.equal([])
        expect(t.alerts).to.deep.equal([])
        t.answerRemainder({ answer: { status: 'FILLED', executedQty: '3000' } })
        await swept
      })
    }

    it('the reason is not mistaken for a venue refusal', () => {
      const reason = runningRemainderReason(makeBot().sweepOrder() as any)
      expect(matchesNotEnoughBalance(reason)).to.equal(false)
      expect(isLimitOnlyReason(reason)).to.equal(false)
      expect(isPositionAlreadyClosedReason(reason)).to.equal(false)
    })
  })

  describe('§2.2 every other refusal is reported as before', () => {
    const refusedWithNotice = async (
      t: ReturnType<typeof makeBot>,
      qty?: number,
    ) => {
      const reason = await t.bot.send(t.sweepOrder('D-SR-0541', qty))
      expect(reason).to.contain('nothing left to close')
      expect(t.passed).to.deep.equal([])
      expect(t.events).to.have.length(1)
      expect(t.alerts).to.have.length(1)
      expect(t.alerts[0]).to.contain('nothing left to close')
    }

    it('no remainder running, the first close filled in full', async () => {
      const t = makeBot()
      Object.assign(t.bot.orders.get(TP_ID), { executedQty: `${POSITION}` })
      await refusedWithNotice(t)
    })

    it('no remainder running, two closes filled the position', async () => {
      const t = makeBot({ strategy: 'LONG' })
      t.db.push(row('D-TP-2', 'SELL', 'dealTP', 3000, 3000))
      await refusedWithNotice(t, 2000)
    })

    it('a remainder runs, but the order is too large without it too', async () => {
      const t = makeBot()
      const { swept } = t.startSweep()
      await new Promise((res) => setImmediate(res))
      await refusedWithNotice(t, POSITION)
      t.answerRemainder({ answer: undefined })
      await swept
    })
  })

  describe('§2.3 the user is told what the remainder order left', () => {
    for (const early of [true, false]) {
      const when = early ? 'before' : 'after'
      it(`SHORT, refused for another reason, ending ${when} the close`, async () => {
        const t = makeBot()
        await closeWhileRunning(t, { answer: MARKET_CLOSED }, early)
        const left = t.alerts.filter((a) => a.includes('not bought back'))
        expect(left).to.have.length(1)
        expect(left[0]).to.contain('3000 ALT not bought back')
        expect(left[0]).to.contain('1000 USDT free')
        expect(t.alerts.some((a) => a.includes('nothing left'))).to.equal(false)
        // Reported only: the deal's own data is as before.
        expect(t.deal.unsoldBase).to.equal(undefined)
      })
    }

    it('LONG, refused for another reason', async () => {
      const t = makeBot({ strategy: 'LONG' })
      await closeWhileRunning(t, { answer: MARKET_CLOSED })
      const left = t.alerts.filter((a) => a.includes('not sold'))
      expect(left).to.have.length(1)
      expect(left[0]).to.contain('3000 ALT not sold')
      expect(left[0]).to.not.match(/balance/)
    })

    it('SHORT without the quote: the existing notice, once', async () => {
      const t = makeBot({ free: 0.00002 })
      await closeWhileRunning(t, { answer: NO_BALANCE })
      const left = t.alerts.filter((a) => a.includes('not bought back'))
      expect(left).to.have.length(1)
      expect(left[0]).to.contain('3000 ALT not bought back')
      expect(left[0]).to.contain('USDT short')
      expect(t.deal.unsoldBase).to.equal(3000)
      expect(t.alerts.some((a) => a.includes('nothing left'))).to.equal(false)
    })

    it('a remainder order that fills says nothing', async () => {
      const t = makeBot()
      await closeWhileRunning(t, {
        answer: { status: 'FILLED', executedQty: '3000' },
      })
      expect(t.alerts).to.deep.equal([])
      expect(t.events).to.deep.equal([])
    })

    it('accepted first and filled seconds later says nothing', async () => {
      const t = makeBot()
      await closeWhileRunning(t, {
        answer: { status: 'NEW', executedQty: '0' },
        reads: [
          { status: 'NEW', executedQty: '0' },
          { status: 'FILLED', executedQty: '3000' },
        ],
      })
      expect(t.waits).to.have.length(1)
      expect(t.alerts).to.deep.equal([])
    })

    it('accepted first and cancelled part filled says what is left', async () => {
      const t = makeBot()
      await closeWhileRunning(t, {
        answer: { status: 'NEW', executedQty: '0' },
        reads: [
          { status: 'NEW', executedQty: '0' },
          { status: 'CANCELED', executedQty: '1200' },
        ],
      })
      expect(t.alerts).to.have.length(1)
      expect(t.alerts[0]).to.contain('1800 ALT not bought back')
    })
  })

  it('§2.4 a close sent after the remainder was refused goes through', async () => {
    const t = makeBot()
    const { swept } = t.startSweep()
    await new Promise((res) => setImmediate(res))
    expect(await t.bot.send(t.sweepOrder('D-SR-a'))).to.be.a('string')
    t.answerRemainder({ answer: MARKET_CLOSED })
    await swept
    await t.bot.send(t.sweepOrder('D-SR-b'))
    expect(t.passed.map((o) => [o.clientOrderId, o.origQty])).to.deep.equal([
      ['D-SR-b', '3000'],
    ])
  })
})
