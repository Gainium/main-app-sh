process.env.NODE_ENV = 'testing'

/**
 * Spec `501`: a futures deal on a contract the exchange delisted and settled
 * closes at the settlement fill, for its own quantity, labelled `settlement`,
 * and the user is told. Without a readable price it closes "profit unknown".
 *
 * Drives the REAL stream callback, sweep, claim and `closeDealById` over a
 * minimal base class. The venue, the database and the close bookkeeping
 * (`closeDeal`, pinned by spec `277`) are stubbed. Figures are illustrative,
 * ids synthetic.
 *
 * Run: npx mocha -r ts-node/register src/bot/dca/contractSettlement.harness.spec.ts
 */
import { describe, it, before, beforeEach, after, afterEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import sinon from 'sinon'
import {
  CloseDCATypeEnum,
  DCACloseTriggerEnum,
  DCADealFlags,
  DCADealStatusEnum,
  ExchangeEnum,
  StatusEnum,
  StrategyEnum,
} from '../../../types'
import { MathHelper } from '../../utils/math'
import { comboDealsDb, dcaDealsDb } from '../../db/dbInit'
import { FundingLock, MemoryFundingLockStore } from '../fundingLock'

const PAIR = 'XYZUSDT'
const BOT_ID = '000000000000000000000501'
const HOUR = 3_600_000
const NOW = Date.parse('2027-01-10T12:00:00Z')
const SETTLED_AT = NOW - 3 * HOUR
const OPENED = NOW - 30 * 24 * HOUR
/** Settled before the feature shipped: the repair's, not the sweep's. */
const OLD = Date.parse('2026-12-14T09:00:00Z')

const SETTLED = { state: 'settled', settledAt: SETTLED_AT }
const LIVE = { state: 'live' }
const UNKNOWN = { state: 'unknown' }

const fill = (o: any = {}) => ({
  fillId: 'f1',
  orderId: '900',
  clientOrderId: '',
  symbol: PAIR,
  side: 'SELL',
  price: '2.5',
  quantity: '372.29',
  timestamp: SETTLED_AT + 1000,
  source: 'SYS',
  fillType: 'settlement',
  fee: '0',
  ...o,
})
const answer = (data: any[]) => ({ status: StatusEnum.ok, data, reason: null })
const refused = { status: StatusEnum.notok, data: null, reason: 'busy' }
const flat = answer([])

const makeDeal = (id: string, size: number, o: any = {}): any => ({
  _id: id,
  botId: BOT_ID,
  status: DCADealStatusEnum.open,
  strategy: 'LONG',
  symbol: { symbol: PAIR, baseAsset: 'XYZ', quoteAsset: 'USDT' },
  size,
  avgPrice: 3.15,
  initialPrice: 3.15,
  lastPrice: 2.6,
  tpHistory: [],
  reduceFunds: [],
  funds: [],
  flags: [],
  levels: { all: 1, complete: 1 },
  profit: { total: 0, totalUsd: 0 },
  initialBalances: { base: 0, quote: size * 3.15 },
  currentBalances: { base: size, quote: 0 },
  createTime: OPENED,
  updateTime: OPENED,
  ...o,
})

let Helper: any

type Opts = {
  exchange?: ExchangeEnum
  deals?: any[]
  contract?: any
  fills?: any
  positions?: any
  short?: boolean
  combo?: boolean
  paper?: boolean
  /** `closeDealById`: what the exchange answers to the close order. */
  order?: any
  /** `closeDealById`: the pair is gone from our list. */
  noInfo?: boolean
}

/** A futures bot, its account and the venue behind it. */
const makeBot = (opts: Opts = {}) => {
  const deals: any[] = opts.deals ?? [makeDeal('d1', 351.69)]
  const full = deals.map((deal) => ({
    deal,
    initialOrders: [],
    currentOrders: [],
  }))
  const calls = {
    booked: [] as any[],
    sent: [] as any[],
    notices: [] as any[],
    refusals: [] as string[],
    errors: [] as string[],
    fillReads: [] as any[][],
    positionReads: 0,
    asked: [] as { maxAgeMs?: number; wait: boolean }[],
  }
  const venue = {
    contract: opts.contract ?? SETTLED,
    fills: opts.fills ?? answer([fill()]),
    positions: opts.positions ?? flat,
  }
  class TestBot extends Helper {
    public math = new MathHelper()
    public pendingClose = new Set<string>()
    public orders = new Map()
    public ordersKeys = new Set<string>()
    public allowToPlaceOrders = new Map()
    public closeDealTimer = new Map()
    public dealTimersMap = new Map()
    public startTimeoutTime = new Map()
    public loadingComplete = true
    public isLong = !opts.short
    public futures = true
    public coinm = false
    public hedge = false
    public combo = !!opts.combo
    public kucoinSpot = false
    public kucoinFullFutures = false
    public zeroFee = false
    public isBitget = false
    public hyperliquid = false
    public useCompountReduce = false
    public tpAr = false
    public slAr = false
    public scaleAr = false
    public botId = BOT_ID
    public userId = '000000000000000000000002'
    public botType = opts.combo ? 'combo' : 'dca'
    public orderStatuses = ['NEW', 'PARTIALLY_FILLED']
    public botEventDb: any = {
      createData: (e: any) => calls.notices.push(e.description),
    }
    public dealsDb: any = {
      updateData: async ({ _id }: any, { $set }: any) => {
        Object.assign(
          deals.find((d) => d._id === _id),
          $set,
        )
        return { status: StatusEnum.ok }
      },
    }
    public exchange: any = {
      getAccountFills: async (...args: any[]) => {
        calls.fillReads.push(args)
        return venue.fills
      },
      futures_getPositions: async () => {
        calls.positionReads++
        return venue.positions
      },
    }
    public data: any = {
      exchange: opts.exchange ?? ExchangeEnum.binanceUsdm,
      exchangeUUID: '00000000-0000-0000-0000-000000000501',
      settings: {
        useTp: false,
        useSl: false,
        useMultiTp: false,
        useMultiSl: false,
        multiTp: [],
        tpPerc: '1',
        slPerc: '0',
        dealCloseCondition: 'tp',
        dealCloseConditionSL: 'tp',
        strategy: opts.short ? StrategyEnum.short : StrategyEnum.long,
        profitCurrency: 'quote',
        futures: true,
        coinm: false,
        useDca: true,
        indicators: [],
        pair: [PAIR],
        closeDealType: CloseDCATypeEnum.closeByMarket,
      },
      flags: [],
      paperContext: !!opts.paper,
    }
    async contractState(_c: unknown, maxAgeMs?: number, wait = true) {
      calls.asked.push({ maxAgeMs, wait })
      return venue.contract
    }
    shouldProceed() {
      return true
    }
    getDeal(id: string) {
      return full.find((d) => d.deal._id === id)
    }
    getOpenDeals() {
      return full.filter((d) => d.deal.status === DCADealStatusEnum.open)
    }
    getOrdersByStatusAndDealId() {
      return []
    }
    async getAggregatedSettings() {
      return this.data.settings
    }
    async getExchangeInfo() {
      return opts.noInfo
        ? undefined
        : {
            pair: PAIR,
            baseAsset: {
              minAmount: 0.01,
              step: 0.01,
              name: 'XYZ',
              maxAmount: 0,
            },
            quoteAsset: { minAmount: 5, step: 0.001, name: 'USDT' },
            priceAssetPrecision: 3,
            maxOrders: 200,
          }
    }
    async getUserFee() {
      return { maker: 0.0002, taker: 0.0005 }
    }
    async baseAssetPrecision() {
      return 2
    }
    async getLatestPrice() {
      return 2.6
    }
    async getFreshPrice() {
      return 2.6
    }
    async getUsdRate() {
      return 1
    }
    async profitBase() {
      return false
    }
    getPendingReduceFunds() {
      return { base: 0, quote: 0 }
    }
    currentDealFeeIsThirdAssetOnly() {
      return false
    }
    updateDealBalances() {}
    getOrderId(prefix: string) {
      return `${prefix}-501`
    }
    async clearNotEnoughBalanceForClose() {}
    async clearDealTimer() {}
    async saveDeal() {}
    async cancelAllOrder() {
      return []
    }
    async closeSupersededByFill() {
      return false
    }
    async sendGridToExchange(grid: any) {
      calls.sent.push({ ...grid })
      return opts.order
    }
    /** The close bookkeeping: once per deal, then the deal is closed. */
    async closeDeal(
      _b: string,
      id: string,
      _o: any,
      price?: number,
      fee?: number,
    ) {
      const { deal } = this.getDeal(id)!
      calls.booked.push({
        id,
        price,
        fee,
        trigger: deal.closeTrigger,
        flags: deal.flags,
      })
      deal.status = DCADealStatusEnum.closed
      deal.closeTime = Date.now()
    }
    async postUserNotice(message: string) {
      calls.notices.push(message)
    }
    async reportUserRefusal(message: string) {
      calls.refusals.push(message)
    }
    isErrorNotEnoughBalance() {
      return false
    }
    updateData() {}
    emit() {}
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    handleErrors(message: string) {
      calls.errors.push(message)
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  const bot: any = new (TestBot as any)()
  return { bot, deals, calls, venue }
}

/** The settlement order as the venue's user stream reports it. */
const event = (o: any = {}) => ({
  eventType: 'executionReport',
  newClientOrderId: 'settlement_autoclose-1700000000000',
  orderStatus: 'FILLED',
  symbol: PAIR,
  side: 'SELL',
  ...o,
})

describe('spec 501: the exchange settles a delisted futures contract', () => {
  let clock: sinon.SinonFakeTimers
  /** The account's other deals, of any bot, as the database holds them. */
  let stored: { dca: any[]; combo: any[]; fail?: boolean }
  const dcaRead = dcaDealsDb.readData
  const comboRead = comboDealsDb.readData

  before(function () {
    // One ts-node compile of a very large module.
    this.timeout(180000)
    Helper = createRequire(__filename)('../dcaHelper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
        startConsumerHeartbeat() {}
        stopConsumerHeartbeat() {}
      } as any,
    )
    const read = (list: 'dca' | 'combo') => async (filter: any, fields: any) =>
      stored.fail
        ? { status: StatusEnum.notok, data: null, reason: 'down' }
        : {
            status: StatusEnum.ok,
            reason: null,
            data: {
              count: 0,
              result: stored[list]
                .filter(
                  (d) =>
                    d._id !== filter._id.$ne &&
                    d.closeTrigger === filter.closeTrigger,
                )
                // Only what was asked for, as the database answers.
                .map((d) =>
                  Object.fromEntries(
                    Object.entries(d).filter(([k]) => k in fields),
                  ),
                ),
            },
          }
    ;(dcaDealsDb as any).readData = read('dca')
    ;(comboDealsDb as any).readData = read('combo')
  })
  after(() => {
    ;(dcaDealsDb as any).readData = dcaRead
    ;(comboDealsDb as any).readData = comboRead
    FundingLock.getInstance().setStore(null)
  })
  beforeEach(() => {
    stored = { dca: [], combo: [] }
    FundingLock.getInstance().setStore(new MemoryFundingLockStore())
    clock = sinon.useFakeTimers({ now: NOW, shouldAdvanceTime: true })
  })
  afterEach(() => clock.restore())

  const sweep = async (bot: any) => {
    await bot.sweepSettledContracts?.()
  }
  const close = (bot: any, id = 'd1', trigger = DCACloseTriggerEnum.manual) =>
    bot.closeDealById(
      BOT_ID,
      id,
      CloseDCATypeEnum.closeByMarket,
      true,
      false,
      false,
      false,
      '',
      undefined,
      false,
      trigger,
    )

  describe('§3 price and quantity', () => {
    for (const combo of [false, true]) {
      for (const short of [false, true]) {
        it(`a ${combo ? 'combo' : 'DCA'} ${short ? 'short' : 'long'} closes at the settlement fill, without an order`, async () => {
          const { bot, calls } = makeBot({
            combo,
            short,
            fills: answer([fill({ side: short ? 'BUY' : 'SELL' })]),
          })
          await sweep(bot)
          expect(calls.booked).to.have.length(1)
          expect(calls.booked[0].price).to.equal(2.5)
          expect(calls.booked[0].fee).to.equal(0)
          expect(calls.booked[0].trigger).to.equal('settlement')
          expect(calls.booked[0].flags).to.not.include(
            DCADealFlags.profitUnknown,
          )
          expect(calls.sent, 'no order').to.have.length(0)
          expect(calls.notices).to.have.length(1)
          expect(calls.notices[0]).to.contain('settled').and.contain('2.5')
        })
      }
    }

    it('two deals share one settled position; the 16.62 nobody holds stays unassigned', async () => {
      const deals = [makeDeal('d1', 351.69), makeDeal('d2', 3.98)]
      const { bot, calls } = makeBot({ deals })
      stored.dca = deals
      await sweep(bot)
      expect(calls.booked.map((b) => [b.id, b.price])).to.deep.equal([
        ['d1', 2.5],
        ['d2', 2.5],
      ])
      expect(calls.notices[0]).to.contain('351.69').and.not.contain('372.29')
      expect(calls.notices[1]).to.contain('3.98')
    })

    it("another bot's settled deal already took the fill: no price is invented", async () => {
      stored.combo = [
        {
          _id: 'other',
          size: 100,
          createTime: OPENED,
          closeTime: NOW - HOUR,
          closeTrigger: 'settlement',
          flags: [],
        },
      ]
      const { bot, calls } = makeBot()
      await sweep(bot)
      expect(calls.booked).to.have.length(1)
      expect(calls.booked[0].price).to.equal(undefined)
      expect(calls.booked[0].flags).to.include(DCADealFlags.profitUnknown)
    })

    it('who else the fill closed cannot be read: the deal waits', async () => {
      stored.fail = true
      const { bot, calls } = makeBot()
      await sweep(bot)
      expect(calls.booked).to.have.length(0)
      stored.fail = false
      await sweep(bot)
      expect(calls.booked).to.have.length(1)
    })

    it('closed by hand before the settlement: booked at that close, not labelled a settlement', async () => {
      const { bot, calls } = makeBot({
        fills: answer([
          fill({ fillType: undefined, source: 'WEB', price: '2.9' }),
        ]),
      })
      await sweep(bot)
      expect(calls.booked[0].price).to.equal(2.9)
      expect(calls.booked[0].trigger).to.equal(DCACloseTriggerEnum.manual)
    })
  })

  describe('§1, §4 proof', () => {
    it('settled, no position, no fill: closes with the profit unknown, never as 0', async () => {
      const { bot, calls } = makeBot({ fills: answer([]) })
      await sweep(bot)
      expect(calls.booked).to.have.length(1)
      expect(calls.booked[0].price).to.equal(undefined)
      expect(calls.booked[0].flags).to.include(DCADealFlags.profitUnknown)
      expect(calls.booked[0].trigger).to.equal('settlement')
      expect(calls.notices[0]).to.contain('profit is unknown')
    })

    it('within the hour the fill may still come: waits, then takes it', async () => {
      const { bot, calls, venue } = makeBot({
        contract: { state: 'settled', settledAt: NOW - HOUR / 2 },
        fills: answer([]),
      })
      await sweep(bot)
      expect(calls.booked).to.have.length(0)
      venue.fills = answer([fill({ timestamp: NOW - HOUR / 2 })])
      await sweep(bot)
      expect(calls.booked[0].price).to.equal(2.5)
    })

    for (const [name, o] of [
      ['the contract is halted, not settled', { contract: LIVE }],
      ['the contract is missing from the answer', { contract: UNKNOWN }],
      ['the position read fails', { positions: refused, fills: answer([]) }],
      [
        'the position is still there',
        {
          fills: answer([]),
          positions: answer([{ symbol: PAIR, positionAmt: '351.69' }]),
        },
      ],
      ['the fills read fails', { fills: refused }],
    ] as [string, Opts][]) {
      it(`${name}: the deal stays open`, async () => {
        const { bot, calls, deals } = makeBot(o)
        await sweep(bot)
        expect(calls.booked).to.have.length(0)
        expect(deals[0].status).to.equal('open')
        expect(calls.notices).to.have.length(0)
      })
    }

    it('fills that stay unreadable for a day: profit unknown', async () => {
      const { bot, calls } = makeBot({
        contract: { state: 'settled', settledAt: NOW - 25 * HOUR },
        fills: refused,
      })
      await sweep(bot)
      expect(calls.booked[0].flags).to.include(DCADealFlags.profitUnknown)
    })
  })

  describe('§5 the regular check', () => {
    it('leaves a contract settled before the feature shipped to the repair', async () => {
      const { bot, calls } = makeBot({
        contract: { state: 'settled', settledAt: OLD },
        fills: answer([fill({ timestamp: OLD + 1000 })]),
      })
      await sweep(bot)
      expect(calls.booked).to.have.length(0)
      expect(calls.fillReads).to.have.length(0)
    })

    it('runs twice, or twice at once: books once', async () => {
      const { bot, calls } = makeBot()
      await Promise.all([sweep(bot), sweep(bot)])
      await sweep(bot)
      expect(calls.booked).to.have.length(1)
      expect(calls.notices).to.have.length(1)
    })

    it('a user close at the same moment: one booking', async () => {
      const { bot, calls } = makeBot({ order: 'Symbol is closed' })
      await Promise.all([close(bot), sweep(bot)])
      expect(calls.booked).to.have.length(1)
      expect(calls.booked[0].price).to.equal(2.5)
    })

    it('a paper account asks nothing', async () => {
      const { bot, calls } = makeBot({ paper: true })
      await sweep(bot)
      expect(calls.booked).to.have.length(0)
      expect(calls.fillReads).to.have.length(0)
    })

    it('is armed with the heartbeat and stopped with it', async () => {
      const { bot, calls } = makeBot()
      bot.partialLiquidationBookable = () => false
      bot.startConsumerHeartbeat()
      bot.stopConsumerHeartbeat()
      await clock.tickAsync(HOUR)
      expect(calls.booked).to.have.length(0)
      bot.startConsumerHeartbeat()
      await clock.tickAsync(HOUR / 3)
      bot.stopConsumerHeartbeat()
      expect(calls.booked).to.have.length(1)
    })
  })

  describe('§2 the settlement order on the user stream', () => {
    const deliver = async (bot: any, o: any = {}) => {
      bot.onVenueSettlement?.(event(o).symbol)
      await clock.tickAsync(6_000)
    }

    it('closes the deals on that contract, though the status still reads live', async () => {
      const { bot, calls } = makeBot({ contract: LIVE })
      await deliver(bot)
      expect(calls.booked[0]?.price).to.equal(2.5)
    })

    it('another contract closes nothing', async () => {
      const { bot, calls } = makeBot({ contract: LIVE })
      await deliver(bot, { symbol: 'ABCUSDT' })
      expect(calls.booked).to.have.length(0)
    })
  })

  describe('§6 a close on a settled contract', () => {
    for (const [name, o] of [
      ['the pair is gone from our list', { noInfo: true }],
      ['the exchange refuses the order', { order: 'Symbol is closed' }],
      ['the order gets no answer', { order: undefined }],
      [
        'the exchange says the position is gone',
        { order: 'ReduceOnly Order is rejected.' },
      ],
    ] as [string, Opts][]) {
      it(`${name}: books the settlement`, async () => {
        const { bot, calls, deals } = makeBot(o)
        await close(bot)
        expect(deals[0].status, 'the deal is closed').to.equal('closed')
        expect(calls.booked).to.have.length(1)
        expect(calls.booked[0].price).to.equal(2.5)
        expect(calls.booked[0].trigger).to.equal('settlement')
      })
    }

    it('the settlement is not published yet: the user is told, the check finishes it', async () => {
      const { bot, calls, deals } = makeBot({
        noInfo: true,
        contract: { state: 'settled', settledAt: NOW - 60_000 },
        fills: answer([]),
      })
      await close(bot)
      expect(deals[0].status).to.equal('open')
      expect(calls.refusals).to.have.length(1)
      expect(calls.refusals[0]).to.contain('closes by itself')
    })

    it('a live contract: a refused close is handled as before', async () => {
      const { bot, calls, deals } = makeBot({
        contract: LIVE,
        order: 'Symbol is closed',
      })
      await close(bot)
      expect(deals[0].status).to.equal('open')
      expect(calls.booked).to.have.length(0)
      expect(calls.fillReads).to.have.length(0)
    })
  })

  describe('§6 a refused close does not hold up the bot', () => {
    for (const [trigger, wait] of [
      [DCACloseTriggerEnum.tp, false],
      [DCACloseTriggerEnum.bot, false],
      [DCACloseTriggerEnum.manual, true],
    ] as const) {
      it(`${trigger}: ${wait ? 'waits for' : 'does not wait for'} the status, and reads no fills without it`, async () => {
        const { bot, calls, deals } = makeBot({
          contract: { state: 'unknown' },
          order: 'Symbol is closed',
        })
        await close(bot, 'd1', trigger)
        expect(calls.asked.map((a) => a.wait)).to.deep.equal([wait])
        expect(calls.fillReads).to.have.length(0)
        expect(deals[0].status).to.equal('open')
      })
    }
  })

  describe('§4 a connector that still drops Bybit settlements', () => {
    const DAY = 86_400_000
    const old = {
      exchange: ExchangeEnum.bybitUsdm,
      contract: { state: 'settled', settledAt: NOW - 3 * DAY } as any,
      fills: answer([]),
    }

    it('the regular check leaves the deal open, and books it once the connector is updated', async () => {
      const { bot, calls, venue, deals } = makeBot(old)
      await bot.sweepSettledContracts()
      expect(deals[0].status).to.equal('open')
      expect(calls.booked).to.have.length(0)
      venue.fills = { ...answer([fill()]), settlements: true } as any
      await bot.sweepSettledContracts()
      expect(deals[0].status).to.equal('closed')
      expect(calls.booked[0].price).to.equal(2.5)
    })

    it('an updated connector that has no fill: profit unknown, as elsewhere', async () => {
      const { bot, calls, deals } = makeBot({
        ...old,
        fills: { ...answer([]), settlements: true } as any,
      })
      await bot.sweepSettledContracts()
      expect(deals[0].status).to.equal('closed')
      expect(calls.booked[0].price).to.equal(undefined)
    })

    for (const [when, settledAt] of [
      ['after', NOW - 3 * DAY],
      ['before', OLD],
    ] as const) {
      it(`a manual close is held too (settled ${when} the cutoff)`, async () => {
        const { bot, calls, deals } = makeBot({
          ...old,
          noInfo: true,
          contract: { state: 'settled', settledAt },
        })
        await close(bot)
        expect(deals[0].status).to.equal('open')
        expect(calls.booked).to.have.length(0)
        expect(calls.refusals).to.have.length(1)
      })
    }
  })

  describe('§4 Kraken futures: settled without a price to read', () => {
    const removed = (data: any[]) =>
      ({ ...answer(data), removedContracts: true }) as any
    const kraken = {
      exchange: ExchangeEnum.krakenUsdm,
      contract: { state: 'settled' } as any,
      fills: answer([]),
    }

    it('expired and flat: profit unknown after the hour', async () => {
      const { bot, calls, deals } = makeBot({
        ...kraken,
        positions: removed([]),
      })
      await bot.sweepSettledContracts()
      expect(deals[0].status, 'a price may still come').to.equal('open')
      clock.tick(HOUR + 1)
      await bot.sweepSettledContracts()
      expect(deals[0].status).to.equal('closed')
      expect(calls.booked[0].price).to.equal(undefined)
      expect(calls.booked[0].flags).to.include(DCADealFlags.profitUnknown)
      expect(calls.sent).to.have.length(0)
    })

    for (const [name, positions] of [
      ['still held', removed([{ symbol: PAIR, positionAmt: '351.69' }])],
      ['a connector that cannot see removed contracts', flat],
      ['a failed read', refused],
    ] as const) {
      it(`${name}: stays open, a manual close included`, async () => {
        const { bot, calls, deals } = makeBot({
          ...kraken,
          positions,
          noInfo: true,
        })
        await bot.sweepSettledContracts()
        clock.tick(48 * HOUR)
        await bot.sweepSettledContracts()
        await close(bot)
        expect(deals[0].status).to.equal('open')
        expect(calls.booked).to.have.length(0)
      })
    }
  })

  describe('§3 Bitget coin-margined: 1-USD contracts', () => {
    // 351.69 coins at 3.15 and 100 at 5: 1607.82 contracts, 382.82 coins at 4.2.
    const two = () => [
      makeDeal('d1', 351.69),
      makeDeal('d2', 100, { avgPrice: 5 }),
    ]
    const settled = (quantity: number) =>
      ({
        ...answer([
          fill({ price: '4.2', quantity: `${quantity}`, fee: undefined }),
        ]),
        settlements: true,
      }) as any
    const bitget = {
      exchange: ExchangeEnum.bitgetCoinm,
      contract: { state: 'settled' } as any,
    }

    it('deals of different entries share one settlement above both', async () => {
      const { bot, calls, deals } = makeBot({
        ...bitget,
        deals: two(),
        fills: settled((351.69 * 3.15 + 100 * 5) / 4.2),
      })
      stored.dca = deals
      await bot.sweepSettledContracts()
      expect(calls.booked.map((b) => b.price)).to.deep.equal([4.2, 4.2])
      expect(deals.map((d) => d.closeTrigger)).to.deep.equal([
        'settlement',
        'settlement',
      ])
      // No fee reported: the taker rate on the deal's own coins.
      expect(calls.booked[0].fee).to.be.closeTo(351.69 * 4.2 * 0.0005, 1e-6)
    })

    it('a connector that does not list settlements: stays open', async () => {
      const { bot, calls, venue, deals } = makeBot({
        ...bitget,
        fills: answer([]),
      })
      await bot.sweepSettledContracts()
      clock.tick(48 * HOUR)
      await bot.sweepSettledContracts()
      expect(deals[0].status).to.equal('open')
      venue.fills = settled((351.69 * 3.15) / 4.2)
      await bot.sweepSettledContracts()
      expect(calls.booked[0].price).to.equal(4.2)
    })
  })

  describe('§8 a repair books a settlement proven elsewhere', () => {
    const proven = { qty: 351.69, avgPrice: 3.15, price: 2.5, fee: 0 }

    it('books it once, labelled, and tells nobody', async () => {
      const { bot, calls } = makeBot()
      expect(await bot.bookProvenSettlement(BOT_ID, 'd1', proven)).to.equal(
        'booked',
      )
      expect(await bot.bookProvenSettlement(BOT_ID, 'd1', proven)).to.contain(
        'not open',
      )
      expect(calls.booked).to.have.length(1)
      expect(calls.booked[0]).to.include({
        price: 2.5,
        fee: 0,
        trigger: DCACloseTriggerEnum.settlement,
      })
      expect(calls.booked[0].flags).to.not.include(DCADealFlags.profitUnknown)
      expect(calls.notices).to.have.length(0)
      expect(calls.sent).to.have.length(0)
    })

    for (const [name, o] of [
      ['its quantity changed', { qty: 300 }],
      ['its average entry changed', { avgPrice: 3 }],
      ['no price', { price: 0 }],
    ] as [string, any][]) {
      it(`refuses: ${name}`, async () => {
        const { bot, calls, deals } = makeBot()
        expect(
          await bot.bookProvenSettlement(BOT_ID, 'd1', { ...proven, ...o }),
        ).to.match(/^refused: /)
        expect(deals[0].status).to.equal('open')
        expect(calls.booked).to.have.length(0)
      })
    }

    it('refuses before the bot has loaded, and on a paper account', async () => {
      const early = makeBot()
      early.bot.loadingComplete = false
      const paper = makeBot({ paper: true })
      for (const { bot, calls } of [early, paper]) {
        expect(await bot.bookProvenSettlement(BOT_ID, 'd1', proven)).to.match(
          /^refused: /,
        )
        expect(calls.booked).to.have.length(0)
      }
    })

    for (const silent of [true, false]) {
      it(`the close itself ${silent ? 'sends no alert and opens no deal' : 'does both when it is not a repair'}`, async () => {
        const { bot, deals } = makeBot()
        const seen: string[] = []
        const note = (name: string, value?: any) => async () => {
          seen.push(name)
          return value
        }
        Object.assign(bot, {
          botEventDb: { createData: note('event') },
          dealCloseEventDescription: async () => '',
          sendDealClosedAlert: note('alert'),
          checkClosedDeals: note('controller'),
          openNewDeal: note('reopen'),
          afterDealClose: note('after'),
          checkInRange: async () => true,
          filterCoinsByVolume: async (_b: string, c: string[]) => c,
          settleRemainderSweeps: async () => undefined,
          getAggregatedSettings: async () => ({
            ...bot.data.settings,
            startCondition: 'ASAP',
          }),
          // Memory holds no order here, so the close checks the stored ones.
          ordersDb: {
            readData: async () => ({
              status: StatusEnum.ok,
              data: { result: [] },
            }),
          },
          dealsDb: {
            readData: async () => ({
              status: StatusEnum.ok,
              data: { result: null },
            }),
          },
        })
        for (const name of [
          'clearTrailingRetryTimer',
          'recordDealCostFacts',
          'deleteDeal',
          'botUpdateStats',
          'resetAssets',
          'updateBotDeals',
          'updateUsage',
          'checkDealsAllowedMethods',
          'checkNotEnoughBalanceErrors',
          'noteCloseSweep',
          'finishCloseSweep',
          'removeOrdersByDeal',
          'updateDealLastTime',
          'updateDealLastPrices',
        ]) {
          bot[name] = () => undefined
        }
        bot.processedFilled ??= new Set()
        bot.feeProcessed ??= new Set()
        deals[0].status = DCADealStatusEnum.closed
        if (silent) {
          bot.silentCloses = new Set(['d1'])
        }
        await bot.processDealClose(BOT_ID, 'd1', { total: -1, totalUsd: -1 })
        expect(seen).to.deep.equal(
          silent
            ? ['after']
            : ['event', 'alert', 'controller', 'after', 'reopen'],
        )
      })
    }
  })
})
