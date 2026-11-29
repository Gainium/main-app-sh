process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec `320.restart-leaves-a-multi-tp-deal-its-whole-close-exited-open`.
 *
 * Drives the REAL `dcaHelper.restoreWork` (service restart) and the REAL
 * `closeDeal` over the state recorded in prod (spec §2): a Binance EDUUSDT
 * spot LONG deal with one multi take-profit target whose position was closed
 * by an indicator close, a MARKET `dealTP` with no `tpSlTarget`.
 *
 * Harness shape from `closeSweepShortfall.spec.ts` (spec 267/293). Nothing
 * opens a connection.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { ExchangeEnum, StatusEnum } from '../../types'
import { MathHelper } from '../utils/math'
import { matchesNotEnoughBalance } from './main'
import { createRequire } from 'module'
import { multiTargetDealExited } from './dca/multiTpCompletion'
import { filledTpAlreadyInLedger } from './dca/closeSweepShortfall'

const DEAL_ID = 'aaaaaaaaaaaaaaaaaaaa0320'
const BOT_ID = 'bbbbbbbbbbbbbbbbbbbb0320'
const TP_ID = 'x-TP-whole-close-0320'
const BO_ID = 'x-BO-entry-0320'
const UUID = 'fa1fbacb-7eff-4da5-9449-daae2a883e28'

const BO: any = {
  clientOrderId: BO_ID,
  botId: BOT_ID,
  dealId: DEAL_ID,
  symbol: 'EDUUSDT',
  side: 'BUY',
  type: 'MARKET',
  typeOrder: 'dealStart',
  status: 'FILLED',
  price: '0.0894',
  origQty: '68',
  executedQty: '68.00000000',
  updateTime: 1760147944555,
}

/** The indicator close: whole position, no ladder target. */
const TP: any = {
  clientOrderId: TP_ID,
  botId: BOT_ID,
  dealId: DEAL_ID,
  symbol: 'EDUUSDT',
  side: 'SELL',
  type: 'MARKET',
  typeOrder: 'dealTP',
  status: 'FILLED',
  price: '0.0935',
  origQty: '68',
  executedQty: '68.00000000',
  tpSlTarget: null,
  updateTime: 1760148661950,
}

/** The prod deal as read on 2026-11-29 (spec §2). */
const makeDeal = () => ({
  _id: DEAL_ID,
  botId: BOT_ID,
  status: 'open',
  symbol: { symbol: 'EDUUSDT', baseAsset: 'EDU', quoteAsset: 'USDT' },
  size: 0,
  value: 0,
  avgPrice: 0.0894,
  initialPrice: 0.0894,
  lastPrice: 0.0894,
  tpHistory: [],
  tpSlTargetFilled: [] as string[],
  reduceFunds: [],
  funds: [],
  levels: { all: 1, complete: 1 },
  commission: 0,
  profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
  currentBalances: { base: 0, quote: 6.358 },
  initialBalances: { base: 0, quote: 6.0792 },
  assets: { used: { base: 0, quote: 0 }, required: { base: 0, quote: 0 } },
  updateTime: 1760148661950,
})

const MULTI = {
  type: 'regular',
  useTp: true,
  useMultiTp: true,
  multiTp: [{ target: '1', amount: '100', uuid: UUID }],
  useMultiSl: false,
  dealCloseCondition: 'techInd',
}

let Helper: any

type Venue = { free: number; locked: number } | 'throw' | undefined

const makeBot = (
  answer: any,
  venue: Venue,
  opts: { isLong?: boolean; futures?: boolean } = {},
) => {
  const deal: any = makeDeal()
  void answer
  const reclose: any[][] = []
  const sent: any[] = []
  const closes: any[] = []
  const profitWrites: number[] = []
  const events: any[] = []
  const userErrors: any[][] = []
  const balanceReads: any[][] = []
  const saves: any[] = []
  class TestBot extends Helper {
    public math = new MathHelper()
    public pendingClose = new Set<string>()
    public orders = new Map()
    public deals = new Map()
    public allowToPlaceOrders = new Map()
    public isLong = opts.isLong ?? true
    public futures = opts.futures ?? false
    public coinm = false
    public hedge = false
    public combo = false
    public botId = BOT_ID
    public userId = 'user-0320'
    public botType = 'dca'
    public data: any = {
      exchange: ExchangeEnum.binance,
      settings: { name: 'bot', pair: ['EDUUSDT'], type: 'regular' },
      flags: [],
      profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    }
    botEventDb = {
      createData: (e: any) => {
        events.push(e)
        return Promise.resolve()
      },
    }
    async processError(...args: any[]) {
      userErrors.push(args)
    }
    async checkAssets(...args: any[]) {
      balanceReads.push(args)
      if (venue === 'throw') throw new Error('venue down')
      if (!venue) return undefined
      return new Map([['EDU', { asset: 'EDU', ...venue }]])
    }
    dealsDb = {
      readData: async () => ({ status: StatusEnum.ok, data: { result: deal } }),
      updateData: async () => ({ status: StatusEnum.ok, data: null }),
    }
    ordersDb = {
      readData: async () => ({ status: StatusEnum.ok, data: { result: [] } }),
    }
    getDeal(id: string) {
      return id === DEAL_ID
        ? { deal, initialOrders: [], currentOrders: [] }
        : undefined
    }
    setDeal() {}
    saveDeal(_d: any, fields: any) {
      saves.push(fields)
      return Promise.resolve()
    }
    async finishDealFunding() {}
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
      return {
        pair: 'EDUUSDT',
        priceAssetPrecision: 4,
        baseAsset: { minAmount: 1, step: 1, name: 'EDU' },
        quoteAsset: { minAmount: 5, step: 0.00000001, name: 'USDT' },
      }
    }
    async getLatestPrice() {
      return 0.0935
    }
    async baseAssetPrecision() {
      return 8
    }
    getOrderId(prefix: string) {
      return `${prefix}-${sent.length}`
    }
    convertGridToOrder(grid: any, additional: any) {
      return { ...grid, ...additional, clientOrderId: grid.newClientOrderId }
    }
    async sendGridToExchange(
      grid: any,
      additional: any,
      _ed: any,
      returnError = false,
    ) {
      sent.push({ ...grid, orderType: additional.type })
      const result = typeof answer === 'function' ? answer(grid) : answer
      if (typeof result === 'string' && !returnError) {
        return
      }
      return result
    }
    async handleOrderErrors() {}
    isErrorNotEnoughBalance(reason: string) {
      return matchesNotEnoughBalance(reason)
    }
    closeDealById() {}
    closeRemainderByLimit(...args: any[]) {
      reclose.push(args)
    }
    public resting: any[] = []
    getOrdersByStatusAndDealId({ status }: any) {
      const wanted = [status].flat()
      return this.resting.filter((o: any) => wanted.includes(o.status))
    }
    async cancelOrderOnExchange(...args: any[]) {
      return { ...args[0], status: 'CANCELED' }
    }
    handleUnknownOrder() {}
    async restoreOrReportRefusedClose() {}
    getPendingReduceFunds() {
      return { base: 0, quote: 0 }
    }
    async processDealClose(...args: any[]) {
      closes.push(args)
      return false
    }
    saveProfitToDb(usd: number) {
      profitWrites.push(usd)
    }
    shouldProceed() {
      return false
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
  return {
    bot,
    deal,
    sent,
    closes,
    profitWrites,
    reclose,
    events,
    userErrors,
    balanceReads,
    saves,
  }
}

// The REAL restoreWork on a service restart, stopped at the first step a deal
// it left open reaches (`setCloseByTimer`). `closeDeal` is recorded, or run for
// real with `realClose`.
const restart = async (
  rows: any[],
  settings: any = MULTI,
  opts: { realClose?: boolean; deal?: any } = {},
) => {
  const t = makeBot({}, undefined)
  if (opts.deal) Object.assign(t.deal, opts.deal)
  const recloses: any[] = []
  const realClose = t.bot.closeDeal.bind(t.bot)
  const pending: Promise<any>[] = []
  Object.assign(t.bot, {
    serviceRestart: true,
    secondRestart: false,
    resting: rows,
    getOpenDeals: () => [
      { deal: t.deal, initialOrders: [], currentOrders: [] },
    ],
    getAggregatedSettings: async () => settings,
    getSymbolsToOpenAsapDeals: async () => [],
    resumeCloseSweeps: async () => {},
    retireFinishedDealUnplacedOrders: async () => {},
    checkOrders: async () => {},
    closeDeal: (...a: any[]) => {
      recloses.push(a)
      if (opts.realClose) pending.push(realClose(...a))
    },
    setCloseByTimer: async () => {
      throw new Error('left-open')
    },
  })
  let leftOpen = false
  try {
    await t.bot.restoreWork()
  } catch (e: any) {
    if (e?.message !== 'left-open') throw e
    leftOpen = true
  }
  await Promise.all(pending)
  return { ...t, recloses, leftOpen }
}

describe('restart closes a multi-TP deal its closes already exited (spec 320)', () => {
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('./dcaHelper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  it('§1.1 the prod deal: a whole close with no target closes on restart', async () => {
    const r = await restart([{ ...BO }, { ...TP }])
    expect(r.leftOpen).to.equal(false)
    expect(r.recloses).to.have.length(1)
    expect(r.recloses[0][2].clientOrderId).to.equal(TP_ID)
  })

  it('§1.3 closing it books the real profit, 68 x (0.0935 - 0.0894)', async () => {
    const r = await restart([{ ...BO }, { ...TP }], MULTI, { realClose: true })
    expect(r.deal.status).to.equal('closed')
    expect(+r.deal.profit.total.toFixed(6)).to.equal(0.2788)
    expect(r.closes).to.have.length(1)
    // Nothing was left to sell: no sweep order went to the venue.
    expect(r.sent).to.have.length(0)
    // Spec 324 §1.1: the ledger already held the take profit's fill; the
    // close does not sell those 68 EDU a second time.
    expect(r.deal.currentBalances.base).to.equal(0)
    expect(+r.deal.currentBalances.quote.toFixed(6)).to.equal(6.358)
    expect(+r.deal.profit.pureBase.toFixed(6)).to.equal(0)
    expect(+r.deal.profit.pureQuote.toFixed(6)).to.equal(0.2788)
    // Spec 324 §1.2: the bot aggregate moves by the same figures.
    expect(+r.bot.data.profit.pureBase.toFixed(6)).to.equal(0)
    expect(+r.bot.data.profit.pureQuote.toFixed(6)).to.equal(0.2788)
  })

  it('§1.4 (spec 324) a take profit not yet in the ledger is applied by the close as before', async () => {
    const r = await restart([{ ...BO }, { ...TP }], MULTI, {
      realClose: true,
      deal: { currentBalances: { base: 68, quote: 0 } },
    })
    expect(r.deal.status).to.equal('closed')
    expect(+r.deal.profit.total.toFixed(6)).to.equal(0.2788)
    expect(+r.deal.currentBalances.base.toFixed(6)).to.equal(0)
    expect(+r.deal.currentBalances.quote.toFixed(6)).to.equal(6.358)
    expect(+r.deal.profit.pureBase.toFixed(6)).to.equal(0)
    expect(+r.deal.profit.pureQuote.toFixed(6)).to.equal(0.2788)
    expect(r.sent).to.have.length(0)
  })

  it('§1.2 rungs that sold the whole entry close it with targets unfilled', async () => {
    const multi = {
      ...MULTI,
      multiTp: [
        { target: '1', amount: '50', uuid: 'u1' },
        { target: '2', amount: '50', uuid: 'u2' },
      ],
    }
    const rung = { ...TP, tpSlTarget: 'u1', type: 'LIMIT' }
    const r = await restart([{ ...BO }, rung], multi)
    expect(r.leftOpen).to.equal(false)
    expect(r.recloses).to.have.length(1)
  })

  it('§1.4 a rung that sold part of the position still leaves the deal open', async () => {
    const multi = {
      ...MULTI,
      multiTp: [
        { target: '1', amount: '50', uuid: 'u1' },
        { target: '2', amount: '50', uuid: 'u2' },
      ],
    }
    const rung = { ...TP, tpSlTarget: 'u1', origQty: '34', executedQty: '34' }
    const r = await restart([{ ...BO }, rung], multi, { deal: { size: 68 } })
    expect(r.leftOpen).to.equal(true)
    expect(r.recloses).to.have.length(0)
  })

  it('§1.4 an underfilled whole close still leaves the deal open', async () => {
    const part = { ...TP, origQty: '68', executedQty: '40' }
    const r = await restart([{ ...BO }, part])
    expect(r.leftOpen).to.equal(true)
    expect(r.recloses).to.have.length(0)
  })

  it('§1.5 recorded targets are counted by uuid', async () => {
    const multi = {
      ...MULTI,
      multiTp: [
        { target: '1', amount: '50', uuid: 'u1' },
        { target: '2', amount: '50', uuid: 'u2' },
      ],
    }
    // u1 filled earlier (recorded on the deal, row not loaded); u2 fills now
    // and sold only half the entry, so only the uuid count can close it.
    const rung = { ...TP, tpSlTarget: 'u2', origQty: '34', executedQty: '34' }
    const r = await restart([{ ...BO }, rung], multi, {
      deal: { size: 68, tpSlTargetFilled: ['u1'] },
    })
    expect(r.leftOpen).to.equal(false)
    expect(r.recloses).to.have.length(1)
  })

  it('§4 multiTargetDealExited', () => {
    expect(
      multiTargetDealExited({
        filledCloses: [{ executedQty: '1' }],
        filledEntryQty: 5,
      }),
    ).to.equal(true)
    expect(
      multiTargetDealExited({
        filledCloses: [{ tpSlTarget: 'a', executedQty: '4.999' }],
        filledEntryQty: 5,
      }),
    ).to.equal(false)
    expect(
      multiTargetDealExited({
        filledCloses: [
          { tpSlTarget: 'a', executedQty: '0.1' },
          { tpSlTarget: 'b', executedQty: '0.2' },
        ],
        filledEntryQty: 0.3,
      }),
    ).to.equal(true)
    expect(
      multiTargetDealExited({
        filledCloses: [{ tpSlTarget: 'a', executedQty: '5' }],
        filledEntryQty: 0,
      }),
    ).to.equal(false)
  })
})

// Spec 324 §3: is a FILLED take profit already in the deal's ledger?
describe('filledTpAlreadyInLedger (spec 324)', () => {
  const ask = (p: Partial<Parameters<typeof filledTpAlreadyInLedger>[0]>) =>
    filledTpAlreadyInLedger({
      tpQty: 68,
      tpHistory: [],
      isLong: true,
      ledger: { base: 0, quote: 6.358 },
      initialBase: 0,
      queuedBase: 0,
      minAmount: 1,
      ...p,
    })

  it('§1.1 the prod deal: the ledger holds nothing the take profit sold', () => {
    expect(ask({})).to.equal(true)
  })

  it('§1.4 the ledger still holds the position: not in the ledger', () => {
    expect(ask({ ledger: { base: 68, quote: 0 } })).to.equal(false)
    // within the venue minimum of the take profit: still a normal close
    expect(ask({ ledger: { base: 67.5, quote: 0 } })).to.equal(false)
    // earlier partials already sold 20; the last take profit sells the 48 left
    expect(
      ask({
        tpQty: 48,
        ledger: { base: 68, quote: 0 },
        tpHistory: [{ qty: 20 }],
      }),
    ).to.equal(false)
  })

  it('lost or unreadable ledger closes as before', () => {
    expect(ask({ ledger: { base: 0, quote: 0 } })).to.equal(false)
    expect(ask({ ledger: undefined })).to.equal(false)
    expect(ask({ ledger: { base: NaN, quote: 1 } })).to.equal(false)
    expect(ask({ tpQty: NaN })).to.equal(false)
  })

  it('SHORT mirror: the ledger already bought back what it sold', () => {
    // a spot SHORT sells held coins and buys them back: remaining = initial - base
    expect(
      ask({
        isLong: false,
        initialBase: 68,
        ledger: { base: 68, quote: 0.1 },
      }),
    ).to.equal(true)
    expect(
      ask({ isLong: false, initialBase: 68, ledger: { base: 0, quote: 6.4 } }),
    ).to.equal(false)
  })
})
