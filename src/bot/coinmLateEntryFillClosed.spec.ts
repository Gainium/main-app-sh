process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec `448.coinm-late-entry-fill-is-closed`.
 *
 * An entry fill that lands after a coin-margined futures deal closed reached
 * `sellRemainder` as a late fill, which returned "profit in base, skipping"
 * because `profitBase()` is always true on coin-margined futures. The fill's
 * contracts stayed open on the venue and the deal never counted them.
 *
 * The REAL `sellRemainder` and `profitBase` run off the dcaHelper mixin
 * (harness shape from `lateEntryFillAfterClose.spec.ts`); the venue send is
 * recorded and answered FILLED.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { StatusEnum, ExchangeEnum } from '../../types'
import { MathHelper } from '../utils/math'
import { createRequire } from 'module'

type Row = Record<string, any>

const DEAL_ID = 'aaaaaaaaaaaaaaaaaaaa0448'
const BOT_ID = 'bbbbbbbbbbbbbbbbbbbb0448'

/** HYPEUSD on Bybit inverse: 1 USD contracts, base step 1e-8. */
const HYPE_INFO = {
  pair: 'HYPEUSD',
  priceAssetPrecision: 3,
  baseAsset: { minAmount: 0.00000001, maxAmount: 9e20, step: 1e-8, name: 'HYPE' },
  quoteAsset: { minAmount: 1, precision: 8, name: 'USD' },
}
const FEE = { maker: 0.0002, taker: 0.00055 }

const makeClosedDeal = (sold = true): Row => ({
  _id: DEAL_ID,
  status: 'closed',
  sellRemainder: sold,
  symbol: { symbol: 'HYPEUSD', baseAsset: 'HYPE', quoteAsset: 'USD' },
  levels: { complete: 3 },
  currentBalances: { base: 0, quote: 0 },
  initialBalances: { base: 0, quote: 0 },
  assets: { used: { base: 0, quote: 0 }, required: { base: 0, quote: 0 } },
  profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
  commission: 0,
})

let Helper: any

function makeBot(
  over: {
    futures?: boolean
    coinm?: boolean
    isLong?: boolean
    latest?: number
    profitCurrency?: string
    sold?: boolean
  } = {},
) {
  const sent: Row[] = []
  const logs: string[] = []
  const latest = over.latest ?? 39.9
  class TestBot extends (Helper as any) {
    math = new MathHelper()
    futures = over.futures ?? true
    coinm = over.coinm ?? true
    hedge = false
    isLong = over.isLong ?? true
    isBitget = false
    combo = false
    botId = BOT_ID
    userId = '000000000000000000000000'
    sent = sent
    logs = logs
    deals = new Map()
    orders = new Map()
    profitBaseDealMap = new Map()
    data = {
      exchange: ExchangeEnum.bybitCoinm,
      settings: { type: 'regular' },
      profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    }
    dealsDb = {
      readData: async () => ({
        status: StatusEnum.ok,
        data: { result: makeClosedDeal(over.sold ?? true) },
      }),
      updateData: async () => ({ status: StatusEnum.ok, data: null }),
    }
    ordersDb = {
      readData: async () => ({ status: StatusEnum.ok, data: { result: [] } }),
    }
    async getAggregatedSettings() {
      return { profitCurrency: over.profitCurrency ?? 'quote' }
    }
    async getExchangeInfo() {
      return HYPE_INFO
    }
    async getUserFee() {
      return FEE
    }
    async getLatestPrice() {
      return latest
    }
    async baseAssetPrecision() {
      return 8
    }
    async getUsdRate() {
      return 1
    }
    getOrderId(prefix: string) {
      return `${prefix}-${sent.length}`
    }
    /** The venue fills the close at the latest price, in base units. */
    async sendGridToExchange(grid: Row, additional: Row) {
      sent.push({ ...grid, ...additional })
      const contracts = Math.max(
        1,
        Math.round((grid.qty * grid.price) / HYPE_INFO.quoteAsset.minAmount),
      )
      return {
        clientOrderId: grid.newClientOrderId,
        side: grid.side,
        status: 'FILLED',
        executedQty: `${contracts / latest}`,
        price: `${latest}`,
        updateTime: 1,
      }
    }
    dropUnansweredRemainderSweep() {}
    saveProfitToDb() {}
    updateData() {}
    emit() {}
    shouldProceed() {
      return false
    }
    getDeal() {
      return undefined
    }
    setDeal() {}
    handleLog(m: string) {
      logs.push(m)
    }
    handleDebug(m: string) {
      logs.push(m)
    }
    handleWarn(m: string) {
      logs.push(m)
    }
    handleErrors() {}
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  return new (TestBot as any)()
}

/** Contracts the send places for a coin-margined grid (`main.ts`). */
const contractsOf = (g: Row) =>
  Math.max(1, Math.round((g.qty * g.price) / HYPE_INFO.quoteAsset.minAmount))

describe('coin-margined entry fill after the deal closed (spec 448)', () => {
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('./dcaHelper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  it('§1.1.1 closes a late LONG entry fill with a reduce-only market SELL', async () => {
    const bot = makeBot()
    // 4 contracts bought at 40 after the take profit closed the deal.
    await bot.sellRemainder(DEAL_ID, 4 / 40, 40, false, undefined, undefined, undefined, true)

    expect(bot.logs.join('\n')).to.not.contain('profit in base, skipping')
    expect(bot.sent).to.have.length(1)
    expect(bot.sent[0].side).to.equal('SELL')
    expect(bot.sent[0].reduceOnly).to.equal(true)
    expect(bot.sent[0].type).to.equal('MARKET')
    // §1.1.2: exactly the fill's 4 contracts.
    expect(contractsOf(bot.sent[0])).to.equal(4)
  })

  it('§1.1.1 closes a late SHORT entry fill with a reduce-only market BUY', async () => {
    const bot = makeBot({ isLong: false, latest: 40.1 })
    await bot.sellRemainder(DEAL_ID, 21 / 40, 40, false, undefined, undefined, undefined, true)

    expect(bot.sent).to.have.length(1)
    expect(bot.sent[0].side).to.equal('BUY')
    expect(contractsOf(bot.sent[0])).to.equal(21)
  })

  it('§1.1.2 closes a one-contract fill after the price moved against it', async () => {
    const bot = makeBot({ latest: 39 })
    await bot.sellRemainder(DEAL_ID, 1 / 40, 40, false, undefined, undefined, undefined, true)

    expect(bot.logs.join('\n')).to.not.contain('not sent')
    expect(bot.sent).to.have.length(1)
    expect(contractsOf(bot.sent[0])).to.equal(1)
  })

  it('§1.1.3 books the close in base with the sign of the price move', async () => {
    const bot = makeBot({ latest: 39.9 })
    const qty = 4 / 40
    await bot.sellRemainder(DEAL_ID, qty, 40, false, undefined, undefined, undefined, true)

    const srQty = 4 / 39.9
    const fee = qty * FEE.maker + srQty * FEE.taker
    // Bought 4 contracts at 40, sold them at 39.9: a loss of coins.
    const expected = qty - srQty - fee
    expect(bot.data.profit.total).to.be.lessThan(0)
    expect(bot.data.profit.total).to.be.closeTo(expected, 1e-12)
    expect(bot.data.profit.totalUsd).to.be.closeTo(expected * 39.9, 1e-9)
  })

  it('§1.2 still skips the coin-margined deal\'s own remainder at close', async () => {
    const bot = makeBot({ sold: false })
    await bot.sellRemainder(DEAL_ID, 0.003, 40, true, undefined, undefined, true)

    expect(bot.sent).to.deep.equal([])
    expect(bot.logs.join('\n')).to.contain('profit in base, skipping')
  })

  it('§1.2 still leaves a spot late fill on a deal that keeps profit in base', async () => {
    const bot = makeBot({ futures: false, coinm: false, profitCurrency: 'base' })
    await bot.sellRemainder(DEAL_ID, 5, 40, false, undefined, undefined, undefined, true)

    expect(bot.sent).to.deep.equal([])
    expect(bot.logs.join('\n')).to.contain('profit in base, skipping')
  })
})
