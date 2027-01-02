process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec
 * `369.spot-short-close-buyback-refused-marked-bought`.
 *
 * A spot SHORT sold 3930 coins. Its take-profit buys 1389 back with the only
 * quote the account had, and the close sweeps the rest with a market BUY that
 * the account cannot pay for. Before the fix the refused sweep was not
 * classified (spec 267 reads a LONG's base balance only), the close booked
 * nothing for it, then wrote `sellRemainder: true` as if it had been bought
 * back: no `unsoldBase`, no warning.
 *
 * Drives the REAL `closeDeal` and `sellRemainder`; the venue send, the deal
 * writes and the user warnings are recorded. Harness shape from
 * `closeSweepMidCloseEntryFill.spec.ts` (spec 361).
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { ExchangeEnum, StatusEnum } from '../../types'
import { MathHelper } from '../utils/math'
import { createRequire } from 'module'

const DEAL_ID = 'aaaaaaaaaaaaaaaaaaaa0369'
const BOT_ID = 'bbbbbbbbbbbbbbbbbbbb0369'
const TAKER = 0.001
const REFUSAL = 'Account has insufficient balance for requested action.'
/** The give-up gate's own answer, quoting the venue's reason. */
const HELD = `Not sent: the exchange has refused this order since 2026-12-01T11:00:00.000Z. ${REFUSAL}`
const OTHER_REFUSAL = 'Market is closed.'

type Row = Record<string, any>

const row = (
  clientOrderId: string,
  side: 'BUY' | 'SELL',
  typeOrder: string,
  status: string,
  price: string,
  qty: string,
): Row => ({
  clientOrderId,
  botId: BOT_ID,
  dealId: DEAL_ID,
  symbol: 'ALTUSDT',
  side,
  type: 'LIMIT',
  typeOrder,
  status,
  price,
  origPrice: price,
  origQty: qty,
  executedQty: qty,
  updateTime: 1796378443000,
})

const INFO = {
  pair: 'ALTUSDT',
  priceAssetPrecision: 5,
  baseAsset: { minAmount: 1, step: 1, name: 'ALT' },
  quoteAsset: { minAmount: 5, step: 0.00000001, name: 'USDT' },
}

/** The short's entries: 3930 ALT sold. */
const ENTRIES = [
  row('D-BO-base', 'SELL', 'dealStart', 'FILLED', '0.0042', '2000'),
  row('D-RO-so1', 'SELL', 'dealRegular', 'FILLED', '0.0043', '1930'),
]
const TP = row('D-TP-close', 'BUY', 'dealTP', 'FILLED', '0.00413', '1389')
/** 9506 − 3930 + 1389 = 6965 held; 2541 left to buy back. */
const PRE_REMAINDER = 2541
/** Net of the entries' base fees (3930 × 0.1 %), floored on the 1 ALT step. */
const SWEPT = 2537

let Helper: any

const loadHelper = function (this: Mocha.Context) {
  // One ts-node compile of a 34k-line module.
  this.timeout(180000)
  Helper ??= createRequire(__filename)('./dcaHelper').default(
    class {
      math = new MathHelper()
      constructor(..._a: any[]) {}
    } as any,
  )
}

type Answer = 'refused' | 'held' | 'other' | 'nothing' | 'filled'

const makeShortBot = (
  opts: {
    answer: Answer
    /** What the second send answers; `answer` again when left out (spec 524). */
    second?: Answer
    /** Class flags of the bot, over the spot DCA short's. */
    flags?: Row
    /** `'unreadable'`: the balance read returns nothing (spec 399). */
    free?: number | 'unreadable'
    /** The latest price; 0 is what a failed price read returns. */
    price?: number
    staleFlag?: boolean
    profitBase?: boolean
    info?: typeof INFO
  } = {
    answer: 'refused',
  },
) => {
  const rows: Row[] = ENTRIES.map((r) => ({ ...r }))
  const deal: Row = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: 'open',
    strategy: 'SHORT',
    symbol: { symbol: 'ALTUSDT', baseAsset: 'ALT', quoteAsset: 'USDT' },
    size: 3930,
    avgPrice: 0.004249,
    lastPrice: 0.0042,
    tpHistory: [],
    reduceFunds: [],
    funds: [],
    pendingAddFunds: [],
    levels: { all: 5, complete: 2 },
    commission: 0,
    profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    initialBalances: { base: 9506, quote: 0 },
    currentBalances: { base: 9506 - 3930, quote: 16.699 },
    assets: { used: { base: 0, quote: 0 }, required: { base: 0, quote: 0 } },
    updateTime: 1796378443000,
    ...(opts.staleFlag ? { sellRemainder: true } : {}),
  }
  const sent: Row[] = []
  const sets: Row[] = []
  const saved: Row[] = []
  const warnings: string[] = []
  const logs: string[] = []
  /** Per send: was it marked as the one funded retry (spec 524 §3.2)? */
  const retryFlagged: boolean[] = []
  class TestBot extends Helper {
    public math = new MathHelper()
    public pendingClose = new Set<string>()
    public orders = new Map()
    public deals = new Map()
    public allowToPlaceOrders = new Map()
    public ordersInBetweenUpdates = new Set<string>()
    public dealUpdateOrders = new Map([
      [DEAL_ID, new Set(ENTRIES.map((r) => r.clientOrderId))],
    ])
    public isLong = false
    public futures = false
    public coinm = false
    public hedge = false
    public combo = false
    public botId = BOT_ID
    public userId = 'user'
    public botType = 'dca'
    public data: any = {
      exchange: ExchangeEnum.binance,
      settings: { name: 'bot', pair: ['ALTUSDT'], type: 'regular' },
      flags: [],
      profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    }
    dealsDb = {
      readData: async () => ({ status: StatusEnum.ok, data: { result: deal } }),
      updateData: async (_q: Row, u: Row) => {
        if (u.$set) sets.push(u.$set)
        return { status: StatusEnum.ok, data: null }
      },
    }
    ordersDb = {
      // The SHORT fee query: the deal's FILLED entry SELLs.
      readData: async () => ({
        status: StatusEnum.ok,
        data: { result: ENTRIES.map((r) => ({ ...r })) },
      }),
    }
    botEventDb = {
      createData: (e: Row) => {
        warnings.push(e.description)
      },
    }
    async processError() {}
    async checkAssets() {
      if (opts.free === 'unreadable') return undefined
      return new Map([
        [
          'USDT',
          { asset: 'USDT', free: `${opts.free ?? 0.0000038}`, locked: '0' },
        ],
        ['ALT', { asset: 'ALT', free: '6968', locked: '0' }],
      ])
    }
    private full = { deal, initialOrders: [], currentOrders: [] }
    getDeal(id: string) {
      return id === DEAL_ID ? this.full : undefined
    }
    setDeal() {}
    saveDeal(_d: unknown, fields: Row) {
      saved.push(fields)
      return Promise.resolve()
    }
    getOrdersByStatusAndDealId({ status }: any) {
      const wanted = status ? [status].flat() : ['NEW', 'PARTIALLY_FILLED']
      return rows.filter((o) => wanted.includes(o.status))
    }
    settleShortCloseCarry() {}
    async finishDealFunding() {}
    async profitBase() {
      return !!opts.profitBase
    }
    async getUserFee() {
      return { maker: 0, taker: TAKER }
    }
    async getCommDeal() {
      return 0
    }
    async getUsdRate() {
      return 1
    }
    async getExchangeInfo() {
      return opts.info ?? INFO
    }
    async getLatestPrice() {
      return opts.price ?? 0.00413
    }
    async baseAssetPrecision() {
      return 0
    }
    getOrderId(prefix: string) {
      return `${prefix}-${sent.length}`
    }
    convertGridToOrder(grid: any, additional: any) {
      return { ...grid, ...additional, clientOrderId: grid.newClientOrderId }
    }
    async sendGridToExchange(grid: any, additional: any) {
      sent.push({ ...grid, orderType: additional.type })
      retryFlagged.push(!!bot.fundedBuyBackRetries?.has(DEAL_ID))
      const answer =
        sent.length > 1 ? (opts.second ?? opts.answer) : opts.answer
      if (answer === 'refused') return REFUSAL
      if (answer === 'held') return HELD
      if (answer === 'other') return OTHER_REFUSAL
      if (answer === 'nothing') return undefined
      return {
        ...grid,
        clientOrderId: grid.newClientOrderId,
        status: 'FILLED',
        type: additional.type,
        executedQty: `${grid.qty}`,
        origQty: `${grid.qty}`,
        price: '0.00413',
        updateTime: 1796378444000,
      }
    }
    async handleOrderErrors() {}
    isErrorNotEnoughBalance(reason: string) {
      return reason.includes(REFUSAL)
    }
    closeDealById() {}
    closeRemainderByLimit() {}
    async cancelOrderOnExchange(o: any) {
      return { ...o, status: 'CANCELED' }
    }
    handleUnknownOrder() {}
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
    updateData() {}
    emit() {}
    handleLog(m: string) {
      logs.push(m)
    }
    handleDebug() {}
    handleWarn() {}
    handleErrors() {}
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  const bot = new (TestBot as any)()
  Object.assign(bot, opts.flags)
  return { bot, deal, sent, sets, saved, warnings, logs, retryFlagged }
}

const flagged = (sets: Row[]) => sets.some((s) => s.sellRemainder === true)
const stamped = (saved: Row[], sets: Row[]) =>
  [...saved, ...sets].map((s) => s.unsoldBase).filter((v) => v !== undefined)

describe('spot SHORT close whose buy-back the account cannot pay for (spec 369)', () => {
  before(loadHelper)

  it('§4.1 a refused sweep stamps unsoldBase, warns, and does not mark it bought', async () => {
    const { bot, deal, sent, sets, saved, warnings } = makeShortBot({
      answer: 'refused',
    })
    await bot.closeDeal(BOT_ID, DEAL_ID, { ...TP })
    expect(deal.status).to.equal('closed')
    // The gate: the sweep WAS sent (a BUY for the rest), and refused.
    expect(sent.map((g) => [g.side, g.qty])).to.deep.equal([['BUY', SWEPT]])
    expect(PRE_REMAINDER - SWEPT).to.equal(4)
    expect(stamped(saved, sets)).to.deep.equal([SWEPT])
    expect(deal.unsoldBase).to.equal(SWEPT)
    expect(warnings).to.have.length(1)
    expect(warnings[0]).to.contain(`${SWEPT} ALT not bought back`)
    expect(warnings[0]).to.contain('USDT free')
    expect(flagged(sets)).to.equal(false)
  })

  it('§4.2 a sweep that answers nothing is treated the same', async () => {
    const { bot, deal, sent, sets, saved, warnings } = makeShortBot({
      answer: 'nothing',
    })
    await bot.closeDeal(BOT_ID, DEAL_ID, { ...TP })
    expect(deal.status).to.equal('closed')
    expect(sent).to.have.length(1)
    expect(stamped(saved, sets)).to.deep.equal([SWEPT])
    expect(warnings).to.have.length(1)
    expect(flagged(sets)).to.equal(false)
  })

  it('§4.3 a stale sellRemainder flag on the open deal does not skip the sweep', async () => {
    const { bot, deal, sent, sets } = makeShortBot({
      answer: 'filled',
      free: 100,
      staleFlag: true,
    })
    await bot.closeDeal(BOT_ID, DEAL_ID, { ...TP })
    expect(deal.status).to.equal('closed')
    expect(sent.map((g) => [g.side, g.qty])).to.deep.equal([['BUY', SWEPT]])
    // And its fill is booked: the ledger holds the bought-back coins.
    expect(deal.currentBalances.base).to.equal(9506 - 3930 + 1389 + SWEPT)
    expect(flagged(sets)).to.equal(true)
  })

  it('§4.4 a sweep that fills books and sets the flag; nothing is stamped', async () => {
    const { bot, deal, sets, saved, warnings } = makeShortBot({
      answer: 'filled',
      free: 100,
    })
    await bot.closeDeal(BOT_ID, DEAL_ID, { ...TP })
    expect(deal.status).to.equal('closed')
    expect(deal.currentBalances.base).to.equal(9506 - 3930 + 1389 + SWEPT)
    expect(stamped(saved, sets)).to.deep.equal([])
    expect(warnings).to.deep.equal([])
    expect(flagged(sets)).to.equal(true)
  })
})

/**
 * Spec `375` §1.2. A profit-in-base spot SHORT is never swept, so the spec 369
 * check above never ran for it. An adaptive close resized to the free quote
 * bought back only 100 of the 3930 sold and the deal closed as if flat.
 */
describe('profit-in-base spot SHORT closed by a partial buy-back (spec 375)', () => {
  before(loadHelper)

  /** An adaptive close: the take-profit bought only 100 of 3930 back. */
  const PARTIAL = row('D-TP-close', 'BUY', 'dealTP', 'FILLED', '0.00413', '100')
  const OWED = 3930 - 100

  it('§4.5 the unbought coins are stamped and reported when the quote cannot pay', async () => {
    const { bot, deal, sent, sets, saved, warnings } = makeShortBot({
      answer: 'refused',
      profitBase: true,
    })
    await bot.closeDeal(BOT_ID, DEAL_ID, { ...PARTIAL })
    expect(deal.status).to.equal('closed')
    // Profit-in-base: no sweep is sent, as before.
    expect(sent).to.deep.equal([])
    expect(stamped(saved, sets)).to.deep.equal([OWED])
    expect(deal.unsoldBase).to.equal(OWED)
    expect(warnings).to.have.length(1)
    expect(warnings[0]).to.contain(`${OWED} ALT not bought back`)
    expect(warnings[0]).to.contain('USDT free')
  })

  it('§4.5 a quote balance that covers the rest stamps nothing', async () => {
    const { bot, deal, sets, saved, warnings } = makeShortBot({
      answer: 'refused',
      free: 100,
      profitBase: true,
    })
    await bot.closeDeal(BOT_ID, DEAL_ID, { ...PARTIAL })
    expect(deal.status).to.equal('closed')
    expect(stamped(saved, sets)).to.deep.equal([])
    expect(warnings).to.deep.equal([])
  })

  it('§4.5 a full buy-back that spent the quote stamps nothing', async () => {
    const { bot, deal, sets, saved, warnings } = makeShortBot({
      answer: 'refused',
      profitBase: true,
    })
    // 16.699 USDT buys 4040 ALT at 0.00413: more than was sold (the profit).
    await bot.closeDeal(BOT_ID, DEAL_ID, {
      ...row('D-TP-close', 'BUY', 'dealTP', 'FILLED', '0.00413', '4040'),
    })
    expect(deal.status).to.equal('closed')
    expect(stamped(saved, sets)).to.deep.equal([])
    expect(warnings).to.deep.equal([])
  })
})

/**
 * Spec `382`. A quote-profit spot SHORT whose take profit adaptive close cut
 * to the free quote (`acBefore` → `acAfter`) and FILLED. What it left owed is
 * under the venue's order-value minimum, so no remainder sweep is sent and
 * the spec 369 check above never ran: the deal closed silently with those
 * coins still short on the account.
 */
describe('quote-profit spot SHORT closed by a take profit cut to the free quote (spec 382)', () => {
  before(loadHelper)

  /** 3930 sold, 2930 bought back: 1000 owed, 1000 × 0.004249 ≈ 4.25 < 5 USDT. */
  const OWED = 1000
  const CUT = {
    ...row('D-TP-close', 'BUY', 'dealTP', 'FILLED', '0.00413', '2930'),
    acBefore: 3930,
    acAfter: 2930,
  }

  it('§4.1 the coins left under the minimum are stamped and reported when the quote cannot pay', async () => {
    const { bot, deal, sent, sets, saved, warnings } = makeShortBot({
      answer: 'refused',
    })
    await bot.closeDeal(BOT_ID, DEAL_ID, { ...CUT })
    expect(deal.status).to.equal('closed')
    // Under the venue minimum: no sweep is sent, as before.
    expect(sent).to.deep.equal([])
    expect(stamped(saved, sets)).to.deep.equal([OWED])
    expect(deal.unsoldBase).to.equal(OWED)
    expect(warnings).to.have.length(1)
    expect(warnings[0]).to.contain(`${OWED} ALT not bought back`)
    expect(warnings[0]).to.contain('USDT free')
    expect(flagged(sets)).to.equal(false)
  })

  it('a quote balance that covers the rest: stamped, no shortfall claimed (spec 399 §1.1.5)', async () => {
    const { bot, deal, sent, sets, saved, warnings } = makeShortBot({
      answer: 'refused',
      free: 100,
    })
    await bot.closeDeal(BOT_ID, DEAL_ID, { ...CUT })
    expect(deal.status).to.equal('closed')
    expect(sent).to.deep.equal([])
    expect(stamped(saved, sets)).to.deep.equal([OWED])
    expect(warnings).to.have.length(1)
    expect(warnings[0]).to.contain(`${OWED} ALT not bought back`)
    expect(warnings[0]).to.contain('the account has 100 USDT free')
    expect(warnings[0]).to.contain('below the exchange minimum')
    expect(warnings[0]).to.not.match(/USDT short|refused/)
  })

  it('a covered rest of 1% of the sale or less is only logged (spec 399 §1.1.5)', async () => {
    const { bot, deal, sets, saved, warnings, logs } = makeShortBot({
      answer: 'refused',
      free: 100,
    })
    const qty = `${3930 - 39}`
    await bot.closeDeal(BOT_ID, DEAL_ID, {
      ...CUT,
      executedQty: qty,
      origQty: qty,
    })
    expect(deal.status).to.equal('closed')
    expect(stamped(saved, sets)).to.deep.equal([])
    expect(warnings).to.deep.equal([])
    expect(logs.join()).to.contain('Short close unstamped')
  })

  it('a rest with an unreadable balance stamps nothing (spec 399 §1.1.4)', async () => {
    const { bot, sets, saved, warnings } = makeShortBot({
      answer: 'refused',
      free: 'unreadable',
    })
    await bot.closeDeal(BOT_ID, DEAL_ID, { ...CUT })
    expect(stamped(saved, sets)).to.deep.equal([])
    expect(warnings).to.deep.equal([])
  })

  it('§4.3 the same remainder after a take profit that was not cut is stamped too (spec 399 §1.1.2)', async () => {
    const { bot, deal, sent, sets, saved, warnings } = makeShortBot({
      answer: 'refused',
    })
    const { acBefore: _b, acAfter: _a, ...uncut } = CUT
    await bot.closeDeal(BOT_ID, DEAL_ID, uncut)
    expect(deal.status).to.equal('closed')
    expect(sent).to.deep.equal([])
    expect(stamped(saved, sets)).to.deep.equal([OWED])
    expect(warnings).to.have.length(1)
    expect(warnings[0]).to.contain(`${OWED} ALT not bought back`)
  })
})

/**
 * Spec `399`. The same silent close from two more directions: a refused
 * buy-back whose balance or price read comes back unusable (a bot reload in
 * the middle of the close), and a stop loss that left the short owing less
 * than the venue's base minimum.
 */
describe('spot SHORT close that leaves coins owed with no usable read (spec 399)', () => {
  before(loadHelper)

  it('§4.1 a buy-back refused for balance is stamped when the balance cannot be read', async () => {
    const { bot, deal, sent, sets, saved, warnings } = makeShortBot({
      answer: 'refused',
      free: 'unreadable',
    })
    await bot.closeDeal(BOT_ID, DEAL_ID, { ...TP })
    expect(deal.status).to.equal('closed')
    expect(sent.map((g) => [g.side, g.qty])).to.deep.equal([['BUY', SWEPT]])
    expect(stamped(saved, sets)).to.deep.equal([SWEPT])
    expect(warnings).to.have.length(1)
    expect(warnings[0]).to.contain(`${SWEPT} ALT not bought back`)
    expect(warnings[0]).to.contain('refused')
    expect(warnings[0]).not.to.contain('NaN')
    expect(flagged(sets)).to.equal(false)
  })

  it('§4.2 a failed price read prices the coins at the deal average', async () => {
    const { bot, deal, sent, sets, saved, warnings } = makeShortBot({
      answer: 'refused',
      price: 0,
    })
    await bot.closeDeal(BOT_ID, DEAL_ID, { ...TP })
    expect(deal.status).to.equal('closed')
    // No price, no sweep is sent (unchanged): all of it is still owed.
    expect(sent).to.deep.equal([])
    expect(stamped(saved, sets)).to.deep.equal([PRE_REMAINDER])
    expect(warnings).to.have.length(1)
    // 2541 × 0.004249 ≈ 10.797 USDT.
    expect(warnings[0]).to.contain('10.7967')
    expect(warnings[0]).not.to.contain('NaN')
  })

  it('§4.3 unchanged: an unanswered buy-back with an unreadable balance stamps nothing', async () => {
    const { bot, deal, sets, saved, warnings } = makeShortBot({
      answer: 'nothing',
      free: 'unreadable',
    })
    await bot.closeDeal(BOT_ID, DEAL_ID, { ...TP })
    expect(deal.status).to.equal('closed')
    expect(stamped(saved, sets)).to.deep.equal([])
    expect(warnings).to.deep.equal([])
  })

  /** Base minimum 100, lot step 0.01: what a stop loss leaves under the minimum. */
  const FINE = {
    ...INFO,
    baseAsset: { minAmount: 100, step: 0.01, name: 'ALT' },
  }

  it('§4.4 coins left under the base minimum are stamped when the quote cannot pay', async () => {
    const { bot, deal, sent, sets, saved, warnings } = makeShortBot({
      answer: 'refused',
      info: FINE,
    })
    // 3930 sold, 3880 bought back: 50 owed, under the base minimum of 100.
    await bot.closeDeal(BOT_ID, DEAL_ID, {
      ...row('D-TP-close', 'BUY', 'dealTP', 'FILLED', '0.00413', '3880'),
    })
    expect(deal.status).to.equal('closed')
    expect(sent).to.deep.equal([])
    expect(stamped(saved, sets)).to.deep.equal([50])
    expect(warnings).to.have.length(1)
    expect(warnings[0]).to.contain('50 ALT not bought back')
  })

  it('§4.5 a fee-sized remainder (within twice the fee) stays unreported', async () => {
    const { bot, deal, sets, saved, warnings } = makeShortBot({
      answer: 'refused',
      info: FINE,
    })
    // 3 of 3930 owed: 0.08 %, under 2 × 0.1 % taker.
    await bot.closeDeal(BOT_ID, DEAL_ID, {
      ...row('D-TP-close', 'BUY', 'dealTP', 'FILLED', '0.00413', '3927'),
    })
    expect(deal.status).to.equal('closed')
    expect(stamped(saved, sets)).to.deep.equal([])
    expect(warnings).to.deep.equal([])
  })

  it('§4.6 less than one lot step left is rounding and stays unreported', async () => {
    const { bot, deal, sets, saved, warnings } = makeShortBot({
      answer: 'refused',
      info: FINE,
    })
    await bot.closeDeal(BOT_ID, DEAL_ID, {
      ...row('D-TP-close', 'BUY', 'dealTP', 'FILLED', '0.00413', '3929.995'),
    })
    expect(deal.status).to.equal('closed')
    expect(stamped(saved, sets)).to.deep.equal([])
    expect(warnings).to.deep.equal([])
  })
})

/**
 * Spec 442: a spot SHORT that closes owing coins with no buy-back filled and
 * no `unsoldBase` stamp writes one info line naming the branch. Logs only:
 * the stamp decisions of specs 369 / 382 / 399 are unchanged.
 */
describe('unstamped spot SHORT close names its branch in the log (spec 442)', () => {
  before(loadHelper)
  const unstamped = (logs: string[]) =>
    logs.filter((l) => l.startsWith('Short close unstamped'))

  it('§4.1 an unanswered buy-back the balance could pay for: one line, no stamp', async () => {
    const { bot, deal, sent, sets, saved, warnings, logs } = makeShortBot({
      answer: 'nothing',
      free: 100,
    })
    await bot.closeDeal(BOT_ID, DEAL_ID, { ...TP })
    expect(deal.status).to.equal('closed')
    expect(sent).to.have.length(1)
    expect(stamped(saved, sets)).to.deep.equal([])
    expect(warnings).to.deep.equal([])
    const lines = unstamped(logs)
    expect(lines).to.have.length(1)
    expect(lines[0]).to.contain(`remainder ${PRE_REMAINDER} ALT`)
    expect(lines[0]).to.contain('buy-back unanswered')
    expect(lines[0]).to.contain('100 USDT free of')
  })

  // Spec 524: a balance refusal with the money there is now sent again and
  // stamped; a refusal for any other reason still only logs.
  it('§4.1 a buy-back refused for another reason names the refusal', async () => {
    const { bot, sent, logs, warnings } = makeShortBot({
      answer: 'other',
      free: 100,
    })
    await bot.closeDeal(BOT_ID, DEAL_ID, { ...TP })
    expect(sent, 'spec 524 §3.3: not sent again').to.have.length(1)
    expect(warnings).to.deep.equal([])
    const lines = unstamped(logs)
    expect(lines).to.have.length(1)
    expect(lines[0]).to.contain(`buy-back refused (${OTHER_REFUSAL})`)
  })

  it('§4.1 an unreadable balance with an unanswered buy-back says so', async () => {
    const { bot, logs } = makeShortBot({ answer: 'nothing', free: 'unreadable' })
    await bot.closeDeal(BOT_ID, DEAL_ID, { ...TP })
    const lines = unstamped(logs)
    expect(lines).to.have.length(1)
    expect(lines[0]).to.contain('unreadable USDT free of')
  })

  it('§4.1 no line when the buy-back filled or the close was stamped', async () => {
    const filled = makeShortBot({ answer: 'filled', free: 100 })
    await filled.bot.closeDeal(BOT_ID, DEAL_ID, { ...TP })
    expect(unstamped(filled.logs)).to.deep.equal([])
    const short = makeShortBot({ answer: 'refused' })
    await short.bot.closeDeal(BOT_ID, DEAL_ID, { ...TP })
    expect(stamped(short.saved, short.sets)).to.deep.equal([SWEPT])
    expect(unstamped(short.logs)).to.deep.equal([])
  })

  it('§4.2 a sweep under the minimums at the latest price logs that it was not sent', async () => {
    const { bot, sent, logs } = makeShortBot({
      answer: 'nothing',
      free: 100,
      price: 0.000001,
    })
    await bot.closeDeal(BOT_ID, DEAL_ID, { ...TP })
    expect(sent).to.deep.equal([])
    expect(
      logs.some((l) =>
        l.startsWith(`Sell remainder | Deal ${DEAL_ID} not sent, qty less than minimals`),
      ),
    ).to.equal(true)
    expect(unstamped(logs)[0]).to.contain('buy-back not sent')
  })
})

/**
 * Spec 524: the buy-back was refused for balance, and the balance read straight
 * after covers it. It is sent once more; still refused, the user is told.
 */
describe('refused short buy-back the balance covers is sent once more (spec 524)', () => {
  before(loadHelper)
  const BOUGHT = 9506 - 3930 + 1389 + SWEPT

  it('§3.1 refused, then filled: booked once, nothing stamped', async () => {
    const t = makeShortBot({ answer: 'refused', second: 'filled', free: 100 })
    await t.bot.closeDeal(BOT_ID, DEAL_ID, { ...TP })
    expect(t.deal.status).to.equal('closed')
    expect(t.sent.map((g) => [g.side, g.qty])).to.deep.equal([
      ['BUY', SWEPT],
      ['BUY', SWEPT],
    ])
    expect(t.deal.currentBalances.base).to.equal(BOUGHT)
    expect(stamped(t.saved, t.sets)).to.deep.equal([])
    expect(t.warnings).to.deep.equal([])
    expect(flagged(t.sets)).to.equal(true)
  })

  it('§3.1 books the retry exactly as a buy-back that filled the first time', async () => {
    const once = makeShortBot({ answer: 'filled', free: 100 })
    await once.bot.closeDeal(BOT_ID, DEAL_ID, { ...TP })
    const twice = makeShortBot({
      answer: 'refused',
      second: 'filled',
      free: 100,
    })
    await twice.bot.closeDeal(BOT_ID, DEAL_ID, { ...TP })
    for (const key of ['profit', 'currentBalances', 'commission', 'levels']) {
      expect(twice.deal[key], key).to.deep.equal(once.deal[key])
    }
  })

  it('§3.4 refused twice: two sends, stamped, and no shortfall is claimed', async () => {
    const t = makeShortBot({ answer: 'refused', free: 100 })
    await t.bot.closeDeal(BOT_ID, DEAL_ID, { ...TP })
    expect(t.deal.status).to.equal('closed')
    expect(t.sent).to.have.length(2)
    expect(stamped(t.saved, t.sets)).to.deep.equal([SWEPT])
    expect(t.warnings).to.have.length(1)
    expect(t.warnings[0]).to.contain(`${SWEPT} ALT not bought back`)
    expect(t.warnings[0]).to.contain(
      'the account has 100 USDT free, but the buy-back order was refused',
    )
    expect(t.warnings[0]).to.not.contain('USDT short')
    expect(flagged(t.sets)).to.equal(false)
  })

  it('§3.2 held by the give-up gate: only the second send is marked to pass it', async () => {
    const t = makeShortBot({ answer: 'held', second: 'filled', free: 100 })
    await t.bot.closeDeal(BOT_ID, DEAL_ID, { ...TP })
    expect(t.retryFlagged).to.deep.equal([false, true])
    expect(t.bot.fundedBuyBackRetries.size, 'the mark is gone').to.equal(0)
    expect(t.deal.currentBalances.base).to.equal(BOUGHT)
    expect(stamped(t.saved, t.sets)).to.deep.equal([])
  })

  it('§3.3 an unanswered buy-back is never sent again', async () => {
    const t = makeShortBot({ answer: 'nothing', second: 'filled', free: 100 })
    await t.bot.closeDeal(BOT_ID, DEAL_ID, { ...TP })
    expect(t.sent).to.have.length(1)
    expect(t.deal.currentBalances.base).to.equal(9506 - 3930 + 1389)
  })

  it('§3.3 an unanswered retry is not sent a third time, and not stamped', async () => {
    const t = makeShortBot({ answer: 'refused', second: 'nothing', free: 100 })
    await t.bot.closeDeal(BOT_ID, DEAL_ID, { ...TP })
    expect(t.deal.status).to.equal('closed')
    expect(t.sent).to.have.length(2)
    expect(stamped(t.saved, t.sets)).to.deep.equal([])
    expect(t.logs.some((l) => l.includes('buy-back unanswered'))).to.equal(true)
  })

  it('§3.3 a balance that does not cover it, or cannot be read: no retry', async () => {
    for (const free of [undefined, 'unreadable'] as const) {
      const t = makeShortBot({ answer: 'refused', second: 'filled', free })
      await t.bot.closeDeal(BOT_ID, DEAL_ID, { ...TP })
      expect(t.sent, `${free}`).to.have.length(1)
      expect(stamped(t.saved, t.sets), `${free}`).to.deep.equal([SWEPT])
    }
  })

  it('§3.5 futures, combo and profit-in-base shorts are never retried', async () => {
    const cases: [string, Row][] = [
      ['futures', { flags: { futures: true } }],
      ['combo', { flags: { combo: true } }],
      ['profit in base', { profitBase: true }],
    ]
    for (const [name, over] of cases) {
      const t = makeShortBot({
        answer: 'refused',
        second: 'filled',
        free: 100,
        ...over,
      })
      await t.bot.closeDeal(BOT_ID, DEAL_ID, { ...TP })
      expect(t.sent.length, name).to.be.lessThan(2)
      expect(t.retryFlagged.includes(true), name).to.equal(false)
    }
  })
})
