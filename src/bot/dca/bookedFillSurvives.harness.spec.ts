process.env.NODE_ENV = 'testing'

/**
 * Spec `643`: a spot deal's recorded profit counts every buy that filled.
 *
 * Recorded shape (synthetic ids): six buys, 368.47 base for 42.62823 USDC; the
 * take profit sold all 368.47 at 0.117. The last buy, 54.17 at 0.1122, was
 * booked and then lost from the deal's balances, so the deal closed at -54.17
 * base with 0.1713 profit instead of 0 and 0.4313.
 *
 * Drives the REAL `setDeal`, `getDeal`, `saveDeal`, `updateDeal`,
 * `markDealOrderBlocked`, `markDealStartBlocked` and `closeDeal` over a minimal
 * base class. Harness shape from `refusedLateSweepRecordsUnsold.harness.spec.ts`
 * (spec 642); the deal store is NOT stubbed here.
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

const DEAL_ID = 'aaaaaaaaaaaaaaaaaaaa0643'
const BOT_ID = 'bbbbbbbbbbbbbbbbbbbb0643'
const PAIR = 'XYZUSDC'
/** Maker and taker 0.06%. */
const FEE = { maker: 0.0006, taker: 0.0006 }
const TP_PRICE = 0.117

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

const buy = (
  id: string,
  price: number,
  qty: number,
  typeOrder = 'dealRegular',
) => row(id, 'BUY', typeOrder, 'FILLED', price, qty)
const BO = buy('D-BO-base', 14.954436 / 127.01, 127.01, 'dealStart')
const SO1 = buy('D-RO-so1', 0.1173, 42.77)
const SO2 = buy('D-RO-so2', 0.116, 45.38)
const SO3 = buy('D-RO-so3', 0.1148, 48.1)
const SO4 = buy('D-RO-so4', 0.1135, 51.04)
/** The buy the deal's balances lost. */
const SO5 = buy('D-RO-so5', 0.1122, 54.17)
const BUYS = [BO, SO1, SO2, SO3, SO4, SO5]
const tp = (qty = 368.47) =>
  row('D-TP-close', 'SELL', 'dealTP', 'FILLED', TP_PRICE, qty)

const INFO: any = {
  pair: PAIR,
  baseAsset: { minAmount: 0.01, step: 0.01, name: 'XYZ', maxAmount: 0 },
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
  /** Buys the deal's balances hold; all six by default. */
  booked?: Row[]
  /** Order rows the bot holds; all six by default. */
  rows?: Row[]
  deal?: Row
  short?: boolean
  futures?: boolean
  combo?: boolean
}

const ledgerOf = (initial: Row, booked: Row[]) =>
  booked.reduce(
    (b, o) => {
      const sign = o.side === 'BUY' ? 1 : -1
      return {
        base: b.base + sign * +o.executedQty,
        quote: b.quote - sign * +o.executedQty * +o.price,
      }
    },
    { base: initial.base, quote: initial.quote },
  )

const makeBot = ({
  booked = BUYS,
  rows: held = BUYS,
  deal: extra = {},
  ...kind
}: Opts = {}) => {
  const rows: Row[] = held.map((o) => ({ ...o }))
  const initialBalances = extra.initialBalances ?? {
    base: 0,
    quote: 1061.739687,
  }
  const deal: Row = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: 'open',
    strategy: kind.short ? 'SHORT' : 'LONG',
    symbol: { symbol: PAIR, baseAsset: 'XYZ', quoteAsset: 'USDC' },
    size: 368.47,
    avgPrice: 42.62823 / 368.47,
    initialPrice: 0.11774,
    lastPrice: 0.1122,
    tpHistory: [],
    reduceFunds: [],
    funds: [],
    pendingAddFunds: [],
    levels: { all: 6, complete: 6 },
    commission: 0,
    settings: { avgPrice: 42.62823 / 368.47 },
    profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    initialBalances,
    currentBalances: ledgerOf(initialBalances, booked),
    assets: { used: { base: 0, quote: 0 }, required: { base: 0, quote: 0 } },
    updateTime: 1795058924657,
    ...extra,
  }
  const writes: Row[] = []
  const sent: Row[] = []
  const events: Row[] = []
  const logs: string[] = []
  const warns: string[] = []
  const emitted: any[][] = []
  /** Set by a test to hold the next deal write that matches. */
  const gate: { match?: (d: Row) => boolean; wait?: Promise<void> } = {}
  class TestBot extends Helper {
    public math = new MathHelper()
    public pendingClose = new Set<string>()
    public orders = new Map()
    public deals = new Map()
    public allowToPlaceOrders = new Map()
    public ordersInBetweenUpdates = new Set<string>()
    public dealUpdateOrders = new Map<string, Set<string>>([
      [DEAL_ID, new Set(booked.map((o) => o.clientOrderId))],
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
      exchangeUUID: '00000000-0000-0000-0000-000000000643',
      settings,
      flags: [],
      paperContext: false,
      profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    }
    dealsDb = {
      readData: async () => ({ status: StatusEnum.ok, data: { result: deal } }),
      updateData: async (_s: Row, data: Row) => {
        writes.push(data)
        if (gate.match?.(data)) {
          await gate.wait
        }
        return { status: StatusEnum.ok, data: null }
      },
    }
    ordersDb = {
      readData: async () => ({ status: StatusEnum.ok, data: { result: rows } }),
    }
    scheduleDcaIndicatorSync() {}
    setDealToRedis() {}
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
      return FEE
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
      return TP_PRICE
    }
    async getFreshPrice() {
      return TP_PRICE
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
      return {
        ...grid,
        clientOrderId: grid.newClientOrderId,
        status: 'FILLED',
        type: additional?.type,
        executedQty: `${grid.qty}`,
        origQty: `${grid.qty}`,
        price: `${TP_PRICE}`,
        updateTime: 1795058934000,
      }
    }
    async getBalancesFromExchange() {
      return { status: 'OK', data: [] }
    }
    async checkAssets() {
      return new Map([
        ['USDC', { free: 1000, locked: 0 }],
        ['XYZ', { free: 0, locked: 0 }],
      ])
    }
    async handleOrderErrors() {}
    isErrorNotEnoughBalance() {
      return false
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
    async processError() {}
    getErrorSubType() {
      return 'x'
    }
    saveProfitToDb() {}
    shouldProceed() {
      return true
    }
    updateUserProfitStep() {}
    async checkDealSlMethods() {}
    checkDealsPriceExtremum() {}
    async createCurrentDealOrders() {
      return []
    }
    async placeOrders() {}
    diffWithTp() {
      return {}
    }
    updateUsage() {}
    updateDealLastPrices() {}
    updateAssets() {}
    sendDcaOrderFilledAlert() {}
    updateData() {}
    emit(...a: any[]) {
      emitted.push(a)
    }
    handleLog(m: string) {
      logs.push(m)
    }
    handleDebug() {}
    handleWarn(m: string) {
      warns.push(m)
    }
    handleErrors() {}
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  const bot: any = new (TestBot as any)()
  bot.setDeal({
    deal,
    initialOrders: [],
    currentOrders: [],
    previousOrders: [],
  })
  const now = () => bot.getDeal(DEAL_ID)?.deal as Row
  return {
    bot,
    deal,
    now,
    rows,
    sent,
    events,
    writes,
    logs,
    warns,
    emitted,
    gate,
  }
}

/** Hold the next write that matches; `open()` lets it return. */
const hold = (t: ReturnType<typeof makeBot>, match: (d: Row) => boolean) => {
  let open!: () => void
  t.gate.match = match
  t.gate.wait = new Promise<void>((r) => (open = r))
  return () => open()
}
describe('a spot deal counts every buy that filled (spec 643)', () => {
  before(function () {
    // One ts-node compile of a 52k-line module.
    this.timeout(180000)
    Helper = createRequire(__filename)('../dcaHelper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  describe('§1.1 a refusal record written late keeps what was booked meanwhile', () => {
    const refused = tp(314.3)
    const startBlocked = { reason: 'x', since: 1, lastAttempt: 1, attempts: 1 }
    /** Book the fills while `write` is held, then let it return. */
    const bookDuring = async (
      t: ReturnType<typeof makeBot>,
      match: (d: Row) => boolean,
      write: () => Promise<void>,
      fills: Row[],
    ) => {
      const open = hold(t, match)
      const marked = write()
      for (const f of fills) {
        await t.bot.updateDeal(BOT_ID, { ...f })
      }
      // `updateDeal` starts its last save without waiting for it.
      await new Promise((r) => setTimeout(r, 5))
      const before = t.now()
      open()
      await marked
      return { before, after: t.now() }
    }
    const expectKept = (r: { before: Row; after: Row }, booked: Row[]) => {
      const want = ledgerOf({ base: 0, quote: 1061.739687 }, booked)
      for (const d of [r.before, r.after]) {
        expect(d.currentBalances.base).to.be.closeTo(want.base, 1e-9)
        expect(d.currentBalances.quote).to.be.closeTo(want.quote, 1e-9)
        expect(d.levels.complete).to.equal(booked.length)
        expect(d.avgPrice).to.equal(r.before.avgPrice)
      }
    }
    const blocked = async (n: number) => {
      const t = makeBot({
        booked: BUYS.slice(0, n),
        deal: { levels: { all: 6, complete: n } },
      })
      await t.bot.markDealOrderBlocked(refused, 'Not enough balance', 'x')
      expect(t.now().orderBlocked.levels.length).to.equal(1)
      return t
    }

    it('clearing orderBlocked, two buys booked meanwhile', async () => {
      const t = await blocked(4)
      const r = await bookDuring(
        t,
        (d) => !!d.$unset?.orderBlocked,
        () => t.bot.markDealOrderBlocked(refused, null),
        [SO4, SO5],
      )
      expectKept(r, BUYS)
      expect(r.after.orderBlocked).to.equal(undefined)
      expect(t.emitted.at(-1)).to.deep.equal(['bot deal update', r.after])
    })

    it('clearing orderBlocked, one buy booked meanwhile', async () => {
      const t = await blocked(5)
      const r = await bookDuring(
        t,
        (d) => !!d.$unset?.orderBlocked,
        () => t.bot.markDealOrderBlocked(refused, null),
        [SO5],
      )
      expectKept(r, BUYS)
      expect(r.after.orderBlocked).to.equal(undefined)
    })

    it('recording a refusal, two buys booked meanwhile', async () => {
      const t = makeBot({
        booked: BUYS.slice(0, 4),
        deal: { levels: { all: 6, complete: 4 } },
      })
      const r = await bookDuring(
        t,
        (d) => !!d.$set?.orderBlocked,
        () => t.bot.markDealOrderBlocked(refused, 'Not enough balance', 'x'),
        [SO4, SO5],
      )
      expectKept(r, BUYS)
      expect(r.after.orderBlocked.attempts).to.equal(1)
    })

    it('clearing startBlocked, two buys booked meanwhile', async () => {
      const t = makeBot({
        booked: BUYS.slice(0, 4),
        deal: { levels: { all: 6, complete: 4 }, startBlocked },
      })
      const r = await bookDuring(
        t,
        (d) => !!d.$unset?.startBlocked,
        () => t.bot.markDealStartBlocked(BO, null),
        [SO4, SO5],
      )
      expectKept(r, BUYS)
      expect(r.after.startBlocked).to.equal(undefined)
      expect(t.emitted.at(-1)).to.deep.equal(['bot deal update', r.after])
    })

    it('a deal that left the bot meanwhile is not put back', async () => {
      const t = await blocked(6)
      const open = hold(t, (d) => !!d.$unset?.orderBlocked)
      const marked = t.bot.markDealOrderBlocked(refused, null)
      t.bot.deals.delete(DEAL_ID)
      open()
      await marked
      expect(t.now()).to.equal(undefined)
    })
  })

  describe('§1.2 the close counts a filled buy the balances lack', () => {
    const PROFIT = 368.47 * TP_PRICE - 42.62823
    const marked = (t: ReturnType<typeof makeBot>, o: Row) =>
      t.bot.dealUpdateOrders.get(DEAL_ID).add(o.clientOrderId)
    const corrected = (t: ReturnType<typeof makeBot>) =>
      t.logs.filter((l) => /missing from its balances/.test(l))
    const gapWarn = (t: ReturnType<typeof makeBot>) =>
      t.warns.filter((l) => /balances differ from its filled orders/.test(l))
    const close = async (
      t: ReturnType<typeof makeBot>,
      order: Row = tp(),
      inLedger?: boolean,
    ) => {
      const d = t.now()
      if (!t.rows.some((o) => o.clientOrderId === order.clientOrderId)) {
        t.rows.push(order)
      }
      await t.bot.closeDeal(
        BOT_ID,
        DEAL_ID,
        order,
        undefined,
        undefined,
        inLedger,
      )
      return d
    }
    const expectFlat = (d: Row, profit = PROFIT) => {
      expect(d.status).to.equal('closed')
      expect(d.currentBalances.base).to.be.closeTo(0, 1e-6)
      // The engine rounds each fill's value, so the hand sum is off by 1e-6.
      expect(d.profit.total).to.be.closeTo(profit, 1e-5)
    }

    it('the recorded deal closes at 0 base and 0.431 profit', async () => {
      const t = makeBot({ booked: BUYS.slice(0, 5) })
      marked(t, SO5)
      t.bot.getCommDeal = async () => 0.051443532
      const d = await close(t)
      expectFlat(d, PROFIT - 0.051443532)
      expect(d.profit.total).to.be.closeTo(0.431, 0.0005)
      expect(t.sent).to.have.length(0)
    })

    it('logs the deal, the orders, both balances and the booked mark', async () => {
      const t = makeBot({ booked: BUYS.slice(0, 5) })
      marked(t, SO5)
      await close(t)
      expect(corrected(t)).to.have.length(1)
      const [l] = corrected(t)
      expect(l).to.contain(DEAL_ID)
      expect(l).to.contain(`${SO5.clientOrderId} (marked booked)`)
      expect(l).to.match(
        /base 314\.\d+, quote 1025\.\d+ to base 368\.\d+, quote 1019\.\d+/,
      )
    })

    it('two lost buys, one never marked booked', async () => {
      const t = makeBot({ booked: BUYS.slice(0, 4) })
      marked(t, SO5)
      expectFlat(await close(t))
      expect(corrected(t)[0]).to.contain(
        `${SO4.clientOrderId} (not marked booked)`,
      )
      expect(
        t.bot.dealUpdateOrders.get(DEAL_ID).has(SO4.clientOrderId),
      ).to.equal(true)
    })

    it('unchanged: a deal whose balances agree', async () => {
      const t = makeBot()
      expectFlat(await close(t))
      expect(corrected(t)).to.have.length(0)
      expect(t.warns).to.have.length(0)
      expect(t.sent).to.have.length(0)
    })

    for (const [name, off] of [
      ['a gap no order explains', { base: -10, quote: 3 }],
      ['a gap of a buy and a little more', { base: -54.27, quote: 6.077874 }],
      ['base of a buy, quote 0.5% off', { base: -54.17, quote: 6.108 }],
    ] as [string, Row][]) {
      it(`unchanged, warned: ${name}`, async () => {
        const all = ledgerOf({ base: 0, quote: 1061.739687 }, BUYS)
        const held = { base: all.base + off.base, quote: all.quote + off.quote }
        const t = makeBot({ deal: { currentBalances: held } })
        const d = await close(t)
        expect(d.status).to.equal('closed')
        expect(d.currentBalances.base).to.be.closeTo(off.base, 1e-6)
        expect(d.profit.total).to.be.closeTo(
          PROFIT + off.quote + off.base * TP_PRICE,
          1e-6,
        )
        expect(corrected(t)).to.have.length(0)
        expect(gapWarn(t)).to.have.length(1)
        expect(t.sent).to.have.length(0)
      })
    }

    it('unchanged, warned: coins would still be held, so nothing new is sold', async () => {
      const t = makeBot({ booked: BUYS.slice(0, 5) })
      marked(t, SO5)
      const d = await close(t, tp(314.3))
      expect(d.status).to.equal('closed')
      expect(t.sent).to.have.length(0)
      expect(d.currentBalances.base).to.be.closeTo(0, 1e-6)
      expect(corrected(t)).to.have.length(0)
      expect(
        t.warns.some(
          (w) => w.includes(SO5.clientOrderId) && /still be held/.test(w),
        ),
      ).to.equal(true)
    })

    it('not twice: a fill still queued (spec 238), alone and beside a lost one', async () => {
      for (const n of [5, 4]) {
        const t = makeBot({ booked: BUYS.slice(0, n) })
        t.bot.ordersInBetweenUpdates.add(SO5.clientOrderId)
        if (n === 4) {
          marked(t, SO4)
        }
        expectFlat(await close(t))
        expect(corrected(t)).to.have.length(n === 4 ? 1 : 0)
        expect(gapWarn(t)).to.have.length(0)
      }
    })

    it('not twice: part of a working buy the take profit sold (specs 449, 642)', async () => {
      const part = row(
        'D-RO-part',
        'BUY',
        'dealRegular',
        'PARTIALLY_FILLED',
        0.111,
        100,
        20,
      )
      for (const lost of [false, true]) {
        const t = makeBot({
          booked: lost ? BUYS.slice(0, 5) : BUYS,
          rows: [...BUYS, part],
        })
        marked(t, SO5)
        const d = await close(t, tp(388.47))
        expectFlat(d, PROFIT + 20 * (TP_PRICE - 0.111))
        expect(d.closeBookedParts).to.deep.equal([
          { id: part.clientOrderId, qty: 20 },
        ])
        expect(corrected(t)).to.have.length(lost ? 1 : 0)
        expect(gapWarn(t)).to.have.length(0)
      }
    })

    it('not twice: a part take profit in tpHistory (spec 212)', async () => {
      const first = row('D-TP-first', 'SELL', 'dealTP', 'CANCELED', 0.116, 100)
      for (const n of [6, 5]) {
        const t = makeBot({
          booked: BUYS.slice(0, n),
          rows: [...BUYS, first],
          deal: {
            tpHistory: [{ id: first.clientOrderId, qty: 100, price: 0.116 }],
          },
        })
        marked(t, SO5)
        expectFlat(await close(t, tp(268.47)), PROFIT - 100 * 0.001)
        expect(corrected(t)).to.have.length(6 - n)
        expect(gapWarn(t)).to.have.length(0)
      }
    })

    it('not twice: added funds, booked and not booked yet', async () => {
      const add = { ...buy('D-RO-add', 0.115, 40), addFundsId: 'add1' }
      for (const n of [6, 5]) {
        const t = makeBot({
          booked: [...BUYS.slice(0, n), add],
          rows: [...BUYS, add],
          deal: {
            initialBalances: { base: 0, quote: 1061.739687 + 4.6 },
            funds: [{ id: 'add1', qty: 40, price: 0.115 }],
          },
        })
        marked(t, SO5)
        expectFlat(await close(t, tp(408.47)), PROFIT + 40 * 0.002)
        expect(corrected(t)).to.have.length(6 - n)
        expect(gapWarn(t)).to.have.length(0)
      }
      const t = makeBot({
        rows: [...BUYS, add],
        deal: { pendingAddFunds: [{ id: 'add1', qty: 40 }] },
      })
      expectFlat(await close(t))
      expect(corrected(t)).to.have.length(0)
      expect(gapWarn(t)).to.have.length(0)
    })

    it('not twice: the closing fill is already in the balances (specs 324, 417)', async () => {
      for (const how of ['flag', 'rebuilt']) {
        for (const n of [6, 5]) {
          const t = makeBot({ booked: [...BUYS.slice(0, n), tp()] })
          marked(t, SO5)
          if (how === 'rebuilt') {
            t.bot.ledgerCountedFills = new Map([
              [DEAL_ID, new Set([tp().clientOrderId])],
            ])
          }
          expectFlat(await close(t, tp(), how === 'flag' || undefined))
          expect(corrected(t)).to.have.length(6 - n)
          expect(gapWarn(t)).to.have.length(0)
        }
      }
    })

    it('funds taken out of the deal are neither a gap nor lost', async () => {
      const cut = {
        ...row('D-TP-cut', 'SELL', 'dealTP', 'FILLED', 0.116, 68.47),
        reduceFundsId: 'r1',
      }
      for (const n of [6, 5]) {
        const t = makeBot({ booked: BUYS.slice(0, n), rows: [...BUYS, cut] })
        marked(t, SO5)
        await t.bot.updateDeal(BOT_ID, { ...cut })
        await new Promise((r) => setTimeout(r, 5))
        const d = await close(t, tp(300))
        expect(d.currentBalances.base).to.be.closeTo(0, 1e-6)
        expect(corrected(t)).to.have.length(6 - n)
        expect(gapWarn(t)).to.have.length(0)
      }
    })

    it('a spot SHORT counts a lost sell the same way', async () => {
      const sells = BUYS.map((o) => ({ ...o, side: 'SELL' }))
      const buyBack = { ...tp(), side: 'BUY', price: '0.11' }
      for (const n of [6, 5]) {
        const t = makeBot({
          short: true,
          booked: sells.slice(0, n),
          rows: sells,
          deal: { initialBalances: { base: 368.47, quote: 0 } },
        })
        marked(t, SO5)
        const d = await close(t, buyBack)
        expect(d.currentBalances.base).to.be.closeTo(368.47, 1e-6)
        expect(d.profit.total).to.be.closeTo(42.62823 - 368.47 * 0.11, 1e-5)
        expect(corrected(t)).to.have.length(6 - n)
        expect(t.warns).to.have.length(0)
        expect(t.sent).to.have.length(0)
      }
    })

    it('a deal that takes profit in base', async () => {
      // The take profit sells only what the buys cost; the rest is profit.
      const qty = 42.62823 / TP_PRICE
      for (const n of [6, 5]) {
        const t = makeBot({ booked: BUYS.slice(0, n) })
        marked(t, SO5)
        t.bot.profitBase = async () => true
        const d = await close(t, tp(qty))
        expect(d.profit.total).to.be.closeTo(368.47 - qty, 1e-5)
        expect(d.currentBalances.base).to.be.closeTo(368.47 - qty, 1e-6)
        expect(corrected(t)).to.have.length(6 - n)
        expect(t.sent).to.have.length(0)
      }
    })

    it('unchanged: futures, a combo and a merged deal are not checked', async () => {
      for (const o of [
        { futures: true },
        { combo: true },
        { deal: { parent: true } },
      ]) {
        const t = makeBot({ booked: BUYS.slice(0, 5), ...o })
        marked(t, SO5)
        await close(t).catch(() => undefined)
        expect(corrected(t)).to.have.length(0)
        expect(gapWarn(t)).to.have.length(0)
      }
    })
  })
})
