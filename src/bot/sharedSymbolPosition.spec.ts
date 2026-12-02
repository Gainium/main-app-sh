process.env.NODE_ENV = 'testing'

/**
 * Regression tests for two same-direction deals sharing one net position on a
 * one-way futures account (`dca/sharedSymbolPosition.ts`).
 *
 * Prod shape (synthetic ids): a Bitget USDT-M BTCUSDT LONG deal booked
 * 0.0113 BTC. Its MARKET take profit filled 0.0099, because something else
 * had already closed part of the shared position. The sweep of the remaining
 * 0.0014 was refused "no position to close", and the deal closed with no
 * event beyond "Deal closed".
 *
 * §1 drives the REAL `dcaHelper.closeDeal` (harness from
 * `closeSweepShortfall.spec.ts`); §2 drives the REAL
 * `refuseNewDealAgainstOpposingPosition` and its new same-direction warning.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { ExchangeEnum, StatusEnum, StrategyEnum } from '../../types'
import { MathHelper } from '../utils/math'
import { matchesNotEnoughBalance } from './main'
import { createRequire } from 'module'
import { ConditionLatch } from './conditionLatch'
import {
  closeFoundLessPositionMessage,
  netPositionSize,
} from './dca/sharedSymbolPosition'

const DEAL_ID = 'aaaaaaaaaaaaaaaaaaaa0b5d'
const BOT_ID = 'bbbbbbbbbbbbbbbbbbbb0b5d'
const OTHER_BOT_ID = 'cccccccccccccccccccc0b5d'
const OTHER_DEAL_ID = 'dddddddddddddddddddd0b5d'
const TP_ID = 'D-TP-shared-position-0b5d'
const PAIR = 'BTCUSDT'
const REFUSAL = 'No position to close'
const BOOKED = 0.0113
const TP_SOLD = 0.0099
const MISSING = 0.0014

const tpOrder = (executed: number): any => ({
  clientOrderId: TP_ID,
  botId: BOT_ID,
  dealId: DEAL_ID,
  symbol: PAIR,
  baseAsset: 'BTC',
  quoteAsset: 'USDT',
  side: 'SELL',
  type: 'MARKET',
  typeOrder: 'dealTP',
  status: 'FILLED',
  price: '91000',
  origQty: `${BOOKED}`,
  executedQty: `${executed}`,
  updateTime: 1795978803000,
})

const makeDeal = () => ({
  _id: DEAL_ID,
  botId: BOT_ID,
  status: 'open',
  symbol: { symbol: PAIR, baseAsset: 'BTC', quoteAsset: 'USDT' },
  size: BOOKED,
  avgPrice: 90000,
  lastPrice: 91000,
  tpHistory: [],
  reduceFunds: [],
  funds: [],
  levels: { all: 3, complete: 3 },
  commission: 0,
  profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
  currentBalances: { base: BOOKED, quote: -BOOKED * 90000 },
  initialBalances: { base: 0, quote: 0 },
  assets: { used: { base: 0, quote: 0 }, required: { base: 0, quote: 0 } },
  updateTime: 1795978700000,
})

let Helper: any

type Positions = any[] | 'notok' | undefined

const makeBot = (
  answer: any,
  positions: Positions,
  opts: { futures?: boolean; hedge?: boolean } = {},
) => {
  const deal: any = makeDeal()
  const sent: any[] = []
  const closes: any[] = []
  const events: any[] = []
  const userErrors: any[][] = []
  const positionReads: string[] = []
  const saves: any[] = []
  const reclose: any[] = []
  class TestBot extends Helper {
    public math = new MathHelper()
    public pendingClose = new Set<string>()
    public orders = new Map()
    public deals = new Map()
    public allowToPlaceOrders = new Map()
    public isLong = true
    public futures = opts.futures ?? true
    public coinm = false
    public hedge = opts.hedge ?? false
    public combo = false
    public botId = BOT_ID
    public userId = 'user-0b5d'
    public botType = 'dca'
    public data: any = {
      exchange: ExchangeEnum.bitgetUsdm,
      settings: { name: 'bot', pair: [PAIR], type: 'regular' },
      flags: [],
      profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    }
    exchange: any = {
      futures_getPositions: async (symbol: string) => {
        positionReads.push(symbol)
        if (positions === 'notok')
          return { status: StatusEnum.notok, reason: 'timeout', data: null }
        return { status: StatusEnum.ok, data: positions ?? [] }
      },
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
    async checkAssets() {
      return new Map()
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
        pair: PAIR,
        priceAssetPrecision: 1,
        baseAsset: { minAmount: 0.0001, step: 0.0001, name: 'BTC' },
        quoteAsset: { minAmount: 5, step: 0.0001, name: 'USDT' },
      }
    }
    async getLatestPrice() {
      return 91000
    }
    async baseAssetPrecision() {
      return 4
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
    getOrdersByStatusAndDealId() {
      return []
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
    saveProfitToDb() {}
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
    events,
    userErrors,
    positionReads,
    saves,
    reclose,
  }
}

const filled = (grid: any) => ({
  clientOrderId: grid.newClientOrderId,
  side: 'SELL',
  status: 'FILLED',
  price: '91000',
  executedQty: `${grid.qty}`,
  updateTime: 1795978804000,
})

const position = (amt: number) => ({
  symbol: PAIR,
  positionAmt: `${amt}`,
  positionSide: 'BOTH',
})

describe('same-direction deals sharing a one-way futures position', () => {
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('./dcaHelper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  describe('§1 a close that finds less position than the books hold', () => {
    it('§1.1 raises a reconciliation alarm with deal, booked, sold and venue size', async () => {
      const t = makeBot(REFUSAL, [])
      await t.bot.closeDeal(BOT_ID, DEAL_ID, tpOrder(TP_SOLD))
      expect(
        t.sent.map((g) => [g.side, +(+g.qty).toFixed(8), g.orderType]),
      ).to.deep.equal([['SELL', MISSING, 'MARKET']])
      expect(t.positionReads).to.deep.equal([PAIR])
      expect(t.events).to.have.length(1)
      const msg = t.events[0].description
      expect(t.events[0].type).to.equal('warning')
      expect(t.events[0].deal).to.equal(DEAL_ID)
      expect(msg).to.include(DEAL_ID)
      expect(msg).to.include(`held ${BOOKED} BTC`)
      expect(msg).to.include(`closed ${TP_SOLD}`)
      expect(msg).to.include(`remaining ${MISSING} BTC`)
      expect(msg).to.include('position on BTCUSDT after the close was 0 BTC')
      expect(t.userErrors).to.have.length(1)
      expect(t.userErrors[0][5]).to.equal(msg)
    })

    it('§1.2 booking is unchanged: the deal closes, size is what sold, nothing stamped', async () => {
      const t = makeBot(REFUSAL, [])
      await t.bot.closeDeal(BOT_ID, DEAL_ID, tpOrder(TP_SOLD))
      expect(t.deal.status).to.equal('closed')
      expect(t.deal.size).to.equal(TP_SOLD)
      expect(t.deal.unsoldBase).to.equal(undefined)
      expect(t.closes).to.have.length(1)
      expect(t.reclose).to.have.length(0)
    })

    it('§1.3 names the venue position another bot still holds', async () => {
      const t = makeBot(REFUSAL, [position(0.0032)])
      await t.bot.closeDeal(BOT_ID, DEAL_ID, tpOrder(TP_SOLD))
      expect(t.events[0].description).to.include('after the close was 0.0032 BTC')
    })

    it('§1.4 an unreadable venue still raises the alarm, without a venue size', async () => {
      const t = makeBot(REFUSAL, 'notok')
      await t.bot.closeDeal(BOT_ID, DEAL_ID, tpOrder(TP_SOLD))
      expect(t.events).to.have.length(1)
      expect(t.events[0].description).not.to.include('after the close was')
      expect(t.deal.status).to.equal('closed')
    })

    it('§1.5 a hedge account raises the alarm without reading the venue', async () => {
      const t = makeBot(REFUSAL, [], { hedge: true })
      await t.bot.closeDeal(BOT_ID, DEAL_ID, tpOrder(TP_SOLD))
      expect(t.positionReads).to.have.length(0)
      expect(t.events).to.have.length(1)
    })
  })

  describe('§1 unchanged', () => {
    it('§1.6 a take profit that fills in full closes exactly as today: no sweep, no read, no event', async () => {
      const t = makeBot(REFUSAL, [])
      await t.bot.closeDeal(BOT_ID, DEAL_ID, tpOrder(BOOKED))
      expect(t.deal.status).to.equal('closed')
      expect(t.deal.size).to.equal(BOOKED)
      expect(t.sent).to.have.length(0)
      expect(t.positionReads).to.have.length(0)
      expect(t.events).to.have.length(0)
      expect(t.userErrors).to.have.length(0)
    })

    it('§1.7 a sweep the venue fills raises nothing', async () => {
      const t = makeBot(filled, [])
      await t.bot.closeDeal(BOT_ID, DEAL_ID, tpOrder(TP_SOLD))
      expect(t.deal.status).to.equal('closed')
      expect(t.sent).to.have.length(1)
      expect(t.positionReads).to.have.length(0)
      expect(t.events).to.have.length(0)
    })

    it('§1.8 another refusal reads nothing and raises nothing', async () => {
      const t = makeBot('Invalid arguments', [])
      await t.bot.closeDeal(BOT_ID, DEAL_ID, tpOrder(TP_SOLD))
      expect(t.deal.status).to.equal('closed')
      expect(t.positionReads).to.have.length(0)
      expect(t.events).to.have.length(0)
    })

    it('§1.9 spot is untouched by the alarm', async () => {
      const t = makeBot(REFUSAL, [], { futures: false })
      await t.bot.closeDeal(BOT_ID, DEAL_ID, tpOrder(TP_SOLD))
      expect(t.positionReads).to.have.length(0)
      expect(t.events).to.have.length(0)
    })
  })

  describe('§2 a new deal on a pair another bot holds the same direction on', () => {
    const buildOpener = (
      holders: Partial<Record<StrategyEnum, any>>,
      opts: { hedge?: boolean; futures?: boolean } = {},
    ) => {
      const events: any[] = []
      const asked: any[] = []
      class Opener extends Helper {
        public math = new MathHelper()
        public isLong = true
        public futures = opts.futures ?? true
        public hedge = opts.hedge ?? false
        public botType = 'dca'
        public botId = BOT_ID
        public userId = 'user-0b5d'
        public standingConditionLatch = new ConditionLatch(60 * 60 * 1000)
        public openNewDealTimer = new Map()
        public data: any = {
          exchange: ExchangeEnum.bitgetUsdm,
          settings: { pair: [PAIR], startCondition: 'manual' },
          paperContext: false,
        }
        exchange: any = {
          futures_getPositions: async () => ({
            status: StatusEnum.ok,
            data: [position(0.0032)],
          }),
        }
        botEventDb = {
          createData: (e: any) => {
            events.push(e)
          },
        }
        async findOpposingDealHolder(_s: string, strategy?: StrategyEnum) {
          asked.push(strategy)
          return (strategy && holders[strategy]) ?? null
        }
        async hasOpposingBotOnSymbol() {
          return false
        }
        async getAggregatedSettings() {
          return this.data.settings
        }
        handleLog() {}
        handleWarn() {}
      }
      return { bot: new (Opener as any)(), events, asked }
    }
    const OTHER = {
      dealId: OTHER_DEAL_ID,
      botId: OTHER_BOT_ID,
      botName: 'Other BTC long',
      botStopped: false,
    }

    it('§2.1 warns once, never refuses', async () => {
      const t = buildOpener({ [StrategyEnum.long]: OTHER })
      expect(await t.bot.refuseNewDealAgainstOpposingPosition(PAIR)).to.equal(
        false,
      )
      expect(await t.bot.refuseNewDealAgainstOpposingPosition(PAIR)).to.equal(
        false,
      )
      expect(t.events).to.have.length(1)
      expect(t.events[0].event).to.equal('Bot warning')
      expect(t.events[0].type).to.equal('warning')
      expect(t.events[0].description).to.include(OTHER_DEAL_ID)
      expect(t.events[0].description).to.include('"Other BTC long"')
      expect(t.events[0].description).to.include('LONG deal on BTCUSDT')
      expect(t.asked).to.deep.equal([
        StrategyEnum.short,
        StrategyEnum.long,
        StrategyEnum.short,
        StrategyEnum.long,
      ])
    })

    it('§2.2 no same-direction deal: no warning', async () => {
      const t = buildOpener({})
      expect(await t.bot.refuseNewDealAgainstOpposingPosition(PAIR)).to.equal(
        false,
      )
      expect(t.events).to.have.length(0)
    })

    it('§2.3 hedge and spot accounts are not asked', async () => {
      for (const opts of [{ hedge: true }, { futures: false }]) {
        const t = buildOpener({ [StrategyEnum.long]: OTHER }, opts)
        expect(
          await t.bot.refuseNewDealAgainstOpposingPosition(PAIR),
        ).to.equal(false)
        expect(t.asked).to.deep.equal([])
        expect(t.events).to.have.length(0)
      }
    })

    it('§2.4 an opposite-direction holder is still refused (spec 262), with no same-direction read', async () => {
      const t = buildOpener({ [StrategyEnum.short]: OTHER })
      expect(await t.bot.refuseNewDealAgainstOpposingPosition(PAIR)).to.equal(
        true,
      )
      expect(t.asked).to.deep.equal([StrategyEnum.short])
    })
  })

  describe('§3 pure helpers', () => {
    it('netPositionSize', () => {
      expect(netPositionSize([position(-0.0032)], PAIR)).to.equal(0.0032)
      expect(netPositionSize([position(0)], PAIR)).to.equal(0)
      expect(netPositionSize([], PAIR)).to.equal(0)
      expect(netPositionSize(undefined, PAIR)).to.equal(0)
      expect(
        netPositionSize([{ ...position(1), symbol: 'ETHUSDT' }], PAIR),
      ).to.equal(0)
    })
    it('closeFoundLessPositionMessage omits the venue part when unread', () => {
      const p = {
        dealId: 'd',
        symbol: PAIR,
        baseAsset: 'BTC',
        booked: 1,
        sold: 0.5,
        missing: 0.5,
      }
      expect(
        closeFoundLessPositionMessage({ ...p, venue: null }),
      ).not.to.include('after the close was')
      expect(closeFoundLessPositionMessage({ ...p, venue: 0 })).to.include(
        'after the close was 0 BTC',
      )
    })
  })
})
