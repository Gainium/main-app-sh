process.env.NODE_ENV = 'testing'

/**
 * Spec `642`: a closed spot LONG deal says what it left unsold.
 *
 * Recorded shape (synthetic ids): 1 base step, 1 USDC minimum, no fee. The deal
 * bought 4,403 + 1,498 and had sold 141 by a take profit that was replaced. A
 * third DCA order had executed 1,469 of 1,591 when the new take profit sold
 * 5,901, which is 141 more than the ledger held. The DCA order's cancel answer
 * then swept all 1,469 with 1,408 on the account; the venue refused it and
 * nothing was recorded or said about the 1,328 left.
 *
 * Drives the REAL `closeDeal`, `updateDeal` and `sellRemainder` over a minimal
 * base class; the venue send is recorded. Harness shape from
 * `partFilledDcaOrderInShortTp.harness.spec.ts` (spec 458).
 *
 * Run: `TS_NODE_TRANSPILE_ONLY=true npx mocha -r ts-node/register <this file>`
 * from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import {
  CloseDCATypeEnum,
  ExchangeEnum,
  OrderSizeTypeEnum,
  OrderTypeEnum,
  StatusEnum,
  StrategyEnum,
} from '../../../types'
import { MathHelper } from '../../utils/math'
import { createRequire } from 'module'

const DEAL_ID = 'aaaaaaaaaaaaaaaaaaaa0642'
const BOT_ID = 'bbbbbbbbbbbbbbbbbbbb0642'
const PAIR = 'XYZUSDC'
const NO_FEE = { maker: 0, taker: 0 }
const SO_PRICE = 0.00528
const TP_PRICE = 0.00544
const REFUSED = 'INSUFFICIENT_FUND: Insufficient balance in source account'

type Row = Record<string, any>

const row = (
  clientOrderId: string,
  side: 'BUY' | 'SELL',
  typeOrder: string,
  status: string,
  price: number,
  qty: number,
  executedQty = qty,
): Row => ({
  clientOrderId,
  botId: BOT_ID,
  dealId: DEAL_ID,
  symbol: PAIR,
  side,
  type: typeOrder === 'dealStart' ? 'MARKET' : 'LIMIT',
  typeOrder,
  status,
  price: `${price}`,
  origPrice: `${price}`,
  origQty: `${qty}`,
  executedQty: `${executedQty}`,
  cummulativeQuoteQty: `${executedQty * price}`,
  updateTime: 1797337996826,
})

const BO = row('D-BO-base', 'BUY', 'dealStart', 'FILLED', 0.0054, 4403)
const SO1 = row('D-RO-so1', 'BUY', 'dealRegular', 'FILLED', 0.00534, 1498)
const TP1 = row('D-TP-old', 'SELL', 'dealTP', 'CANCELED', 0.00545, 5901, 141)
const so2 = (status: string, executed = 1469) =>
  row('D-RO-so2', 'BUY', 'dealRegular', status, SO_PRICE, 1591, executed)
const tp = (executed = 5901) =>
  row('D-TP-close', 'SELL', 'dealTP', 'FILLED', TP_PRICE, executed)

const INFO: any = {
  pair: PAIR,
  baseAsset: { minAmount: 1, step: 1, name: 'XYZ', maxAmount: 0 },
  quoteAsset: { minAmount: 1, step: 0.00000001, name: 'USDC', precision: 8 },
  priceAssetPrecision: 5,
  maxOrders: 200,
}

const settings: any = {
  name: 'bot',
  type: 'regular',
  useTp: true,
  useMultiTp: false,
  useMultiSl: false,
  trailingTp: false,
  dealCloseCondition: 'tp',
  dealCloseConditionSL: 'tp',
  multiTp: [],
  tpPerc: '1',
  slPerc: '0',
  baseOrderSize: '4403',
  baseOrderPrice: '0',
  orderSizeType: OrderSizeTypeEnum.base,
  startOrderType: OrderTypeEnum.market,
  useLimitPrice: false,
  strategy: StrategyEnum.long,
  futures: false,
  coinm: false,
  useDca: true,
  useRiskReward: false,
  indicators: [],
  pair: [PAIR],
  closeDealType: CloseDCATypeEnum.closeByMarket,
}

let Helper: any

type Opts = {
  /** What the venue answers a sweep with; a fill when absent. */
  refusal?: string
  fee?: { maker: number; taker: number }
  short?: boolean
  futures?: boolean
  combo?: boolean
}

const makeBot = ({ refusal, fee = NO_FEE, ...kind }: Opts = {}) => {
  const rows: Row[] = [
    { ...BO },
    { ...SO1 },
    { ...TP1 },
    so2('PARTIALLY_FILLED'),
  ]
  const deal: Row = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: 'open',
    strategy: kind.short ? 'SHORT' : 'LONG',
    symbol: { symbol: PAIR, baseAsset: 'XYZ', quoteAsset: 'USDC' },
    size: 5901,
    avgPrice: 0.00538,
    initialPrice: 0.0054,
    lastPrice: 0.00534,
    tpHistory: [{ id: TP1.clientOrderId, qty: 141, price: 0.00545 }],
    reduceFunds: [],
    funds: [],
    pendingAddFunds: [],
    levels: { all: 3, complete: 2 },
    commission: 0,
    settings: { avgPrice: 0.00538 },
    profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    initialBalances: { base: 0, quote: 100 },
    currentBalances: {
      // Sales in `tpHistory` leave the ledger only at the close.
      base: 4403 + 1498,
      quote: 100 - 4403 * 0.0054 - 1498 * 0.00534,
    },
    assets: { used: { base: 0, quote: 0 }, required: { base: 0, quote: 0 } },
    updateTime: 1795058924657,
  }
  const writes: Row[] = []
  const sent: Row[] = []
  const events: Row[] = []
  const errors: any[][] = []
  class TestBot extends Helper {
    public math = new MathHelper()
    public pendingClose = new Set<string>()
    public orders = new Map()
    public deals = new Map()
    public allowToPlaceOrders = new Map()
    public ordersInBetweenUpdates = new Set<string>()
    public dealUpdateOrders = new Map<string, Set<string>>([
      [DEAL_ID, new Set([BO.clientOrderId, SO1.clientOrderId])],
    ])
    public ownCancels = new Map<string, number>()
    isOwnCancel(id: string | undefined) {
      const at = id ? this.ownCancels.get(id) : undefined
      return at !== undefined && Date.now() - at <= 60 * 60_000
    }
    public isLong = !kind.short
    public futures = !!kind.futures
    public coinm = false
    public hedge = false
    public combo = !!kind.combo
    public kucoinSpot = false
    public zeroFee = false
    public isBitget = false
    public hyperliquid = false
    public useCompountReduce = false
    public botId = BOT_ID
    public userId = '000000000000000000000002'
    public botType = 'dca'
    public rows = rows
    public botEventDb: any = { createData: (e: Row) => events.push(e) }
    public data: any = {
      exchange: ExchangeEnum.binance,
      exchangeUUID: '00000000-0000-0000-0000-000000000642',
      settings,
      flags: [],
      paperContext: false,
      profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    }
    dealsDb = {
      readData: async () => ({ status: StatusEnum.ok, data: { result: deal } }),
      updateData: async (_s: Row, data: Row) => {
        writes.push(data)
        // Mongo's own merge, for the one field these tests read back.
        if (data.$set?.unsoldBase !== undefined) {
          deal.unsoldBase = data.$set.unsoldBase
        }
        return { status: StatusEnum.ok, data: null }
      },
    }
    ordersDb = {
      readData: async () => ({ status: StatusEnum.ok, data: { result: rows } }),
    }
    public full: Row = { deal, initialOrders: [], currentOrders: [] }
    getDeal(id: string) {
      return id === DEAL_ID ? this.full : undefined
    }
    setDeal() {}
    saveDeal() {
      return Promise.resolve()
    }
    getOrdersByStatusAndDealId({ status, dealId }: any = {}) {
      const wanted = status ? [status].flat() : ['NEW', 'PARTIALLY_FILLED']
      return rows.filter(
        (o) => (!dealId || o.dealId === dealId) && wanted.includes(o.status),
      )
    }
    findBaseOrderByDeal() {
      return rows.find((o) => o.typeOrder === 'dealStart')
    }
    async getAggregatedSettings() {
      return settings
    }
    settleShortCloseCarry() {}
    async finishDealFunding() {}
    async profitBase() {
      return false
    }
    async getUserFee() {
      return fee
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
      return SO_PRICE
    }
    async getFreshPrice() {
      return SO_PRICE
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
      sent.push({ ...grid, orderType: additional?.type })
      if (refusal) {
        return refusal
      }
      return {
        ...grid,
        clientOrderId: grid.newClientOrderId,
        status: 'FILLED',
        type: additional?.type,
        executedQty: `${grid.qty}`,
        origQty: `${grid.qty}`,
        price: `${SO_PRICE}`,
        updateTime: 1795058934000,
      }
    }
    async getBalancesFromExchange() {
      return { status: 'OK', data: [] }
    }
    async checkAssets() {
      return new Map([
        ['USDC', { free: 1000, locked: 0 }],
        ['XYZ', { free: 1408, locked: 0 }],
      ])
    }
    async handleOrderErrors() {}
    isErrorNotEnoughBalance(reason: string) {
      return reason === REFUSED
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
    currentDealFeeIsThirdAssetOnly() {
      return false
    }
    async processDealClose() {
      return false
    }
    async computeObservedFeeLedger() {
      return null
    }
    async processError(...args: any[]) {
      errors.push(args)
    }
    getErrorSubType() {
      return 'x'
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
  const bot: any = new (TestBot as any)()
  return { bot, deal, rows, sent, events, errors, writes }
}

const sweeps = (sent: Row[]) =>
  sent
    .filter((g) => `${g.newClientOrderId}`.startsWith('D-SR'))
    .map((g) => g.qty)

/** The DCA order's cancel answer, on the closed deal. */
const cancelAnswer = async (t: ReturnType<typeof makeBot>, executed = 1469) => {
  t.rows[3] = so2('CANCELED', executed)
  await t.bot.updateDeal(BOT_ID, { ...t.rows[3] })
}
/** The deal as the close leaves it when it booked none of the part fill. */
const closedUnbooked = (opts: Opts = {}) => {
  const t = makeBot({ refusal: REFUSED, ...opts })
  t.deal.status = 'closed'
  t.deal.currentBalances.base = -141
  t.rows.push(tp())
  return t
}

describe('a closed spot LONG deal says what it left unsold (spec 642)', () => {
  before(function () {
    // One ts-node compile of a 48k-line module.
    this.timeout(180000)
    Helper = createRequire(__filename)('../dcaHelper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  describe('§1.1 the close books what the take profit sold of a part fill', () => {
    it('books 141 of the 1,469 and closes flat', async () => {
      const { bot, deal, sent } = makeBot()
      await bot.closeDeal(BOT_ID, DEAL_ID, tp())
      expect(deal.status).to.equal('closed')
      expect(deal.currentBalances.base).to.equal(0)
      expect(deal.closeBookedParts).to.deep.equal([
        { id: 'D-RO-so2', qty: 141 },
      ])
      expect(sweeps(sent)).to.deep.equal([])
    })

    it('the cancel answer then sells only the other 1,328, once', async () => {
      const t = makeBot()
      await t.bot.closeDeal(BOT_ID, DEAL_ID, tp())
      await cancelAnswer(t)
      await cancelAnswer(t)
      expect(sweeps(t.sent)).to.deep.equal([1328])
      expect(t.events).to.deep.equal([])
    })

    it('so does a bot restarted between the close and the answer', async () => {
      const t = makeBot()
      await t.bot.closeDeal(BOT_ID, DEAL_ID, tp())
      t.bot.closeBookedParts = undefined
      t.bot.dealUpdateOrders = new Map()
      await cancelAnswer(t)
      expect(sweeps(t.sent)).to.deep.equal([1328])
    })

    it('unchanged: a take profit that sold only the ledger books none of it', async () => {
      const t = makeBot()
      await t.bot.closeDeal(BOT_ID, DEAL_ID, tp(5760))
      expect(t.deal.closeBookedParts).to.equal(undefined)
      await cancelAnswer(t)
      expect(sweeps(t.sent)).to.deep.equal([1469])
    })

    it('unchanged: futures keeps the whole-part rule', () => {
      const { bot } = makeBot({ futures: true })
      expect(bot.oversoldPartFills(DEAL_ID, 141, 1).orders).to.deep.equal([])
    })
  })

  describe('§1.2 a sweep refused for balance is recorded and reported', () => {
    const expectTold = (t: ReturnType<typeof makeBot>, qty: string) => {
      expect(t.events.length, 'one bot event').to.equal(1)
      expect(t.events[0].type).to.equal('warning')
      expect(t.events[0].description).to.include(`${qty} XYZ not sold`)
      expect(t.errors.length, 'one message').to.equal(1)
    }

    it('records what the deal has left, not what was asked for', async () => {
      const t = closedUnbooked()
      await cancelAnswer(t)
      expect(sweeps(t.sent)).to.deep.equal([1469])
      expect(t.deal.unsoldBase).to.equal(1328)
      expectTold(t, '1328')
    })

    it('the recorded deal end to end, refused: 1,328', async () => {
      const t = makeBot({ refusal: REFUSED })
      await t.bot.closeDeal(BOT_ID, DEAL_ID, tp())
      await cancelAnswer(t)
      expect(t.deal.unsoldBase).to.equal(1328)
      expectTold(t, '1328')
    })

    it('adds to what the close already recorded', async () => {
      const t = closedUnbooked()
      // The close left 200 of its own, and sold that much less.
      t.rows[4] = tp(5901 - 200)
      t.deal.unsoldBase = 200
      t.bot.closeBookedParts = new Map([[`${DEAL_ID}D-RO-so2`, 141]])
      t.bot.dealUpdateOrders.get(DEAL_ID).add('D-RO-so2')
      await cancelAnswer(t)
      expect(t.deal.unsoldBase).to.equal(1528)
      expectTold(t, '1528')
    })

    it('the same coins refused again are not counted or told twice', async () => {
      const t = closedUnbooked()
      await cancelAnswer(t)
      t.bot.dealUpdateOrders = new Map()
      await cancelAnswer(t)
      expect(sweeps(t.sent)).to.deep.equal([1469, 1469])
      expect(t.deal.unsoldBase).to.equal(1328)
      expectTold(t, '1328')
    })

    it("the close's own remainder, sent after it, is recorded too", async () => {
      const t = closedUnbooked()
      await t.bot.sellRemainder(
        DEAL_ID,
        1328,
        SO_PRICE,
        true,
        t.bot.full,
        undefined,
        true,
      )
      expect(t.deal.unsoldBase).to.equal(1328)
      expectTold(t, '1328')
    })

    it('base taken as a fee is not coins left over', async () => {
      const t = closedUnbooked({ fee: { maker: 0.001, taker: 0.001 } })
      // Everything the account received was sold: only the fee is missing.
      t.rows[4] = tp(Math.floor(7370 * 0.999) - 141)
      await cancelAnswer(t)
      expect(t.deal.unsoldBase).to.equal(undefined)
      expect(t.events).to.deep.equal([])
    })

    it('unchanged: another refusal, a short, futures, a combo and a canceled deal record nothing', async () => {
      const cases: [string, Opts, string?][] = [
        ['other refusal', { refusal: 'Market is closed' }],
        ['short', { short: true }],
        ['futures', { futures: true }],
        ['combo', { combo: true }],
        ['canceled deal', {}, 'canceled'],
      ]
      for (const [name, opts, status] of cases) {
        const t = closedUnbooked(opts)
        t.deal.status = status ?? 'closed'
        await t.bot.sellRemainder(
          DEAL_ID,
          1469,
          SO_PRICE,
          false,
          t.bot.full,
          undefined,
          true,
          true,
        )
        expect(sweeps(t.sent).length, `${name}: sent`).to.equal(1)
        expect(t.deal.unsoldBase, name).to.equal(undefined)
        expect(t.events, name).to.deep.equal([])
      }
    })
  })
})
