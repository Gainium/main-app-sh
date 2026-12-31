process.env.NODE_ENV = 'testing'

/**
 * Spec `534`: a Binance futures position closed outside the bot long before the
 * bot notices is booked at its real closing price.
 *
 * Drives the REAL `settleExternallyClosedDeal`, claim and window walk over a
 * minimal base class. The venue answers like the connector does: 7 days per
 * read, the last 7 days when no time is named. The database and the close
 * bookkeeping (`closeDeal`, pinned by spec `277`) are stubbed. Ids are made up.
 *
 * Run: npx mocha -r ts-node/register src/bot/dca/binanceLateClose.harness.spec.ts
 */
import { describe, it, before, beforeEach, after, afterEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import sinon from 'sinon'
import {
  DCACloseTriggerEnum,
  DCADealFlags,
  DCADealStatusEnum,
  ExchangeEnum,
  StatusEnum,
  StrategyEnum,
  TypeOrderEnum,
} from '../../../types'
import { MathHelper } from '../../utils/math'
import { comboDealsDb, dcaDealsDb } from '../../db/dbInit'
import { FundingLock, MemoryFundingLockStore } from '../fundingLock'
import { olderFillWindows } from './fillWindows'

const PAIR = 'XYZUSDT'
const BOT_ID = '000000000000000000000534'
const ACCOUNT = '00000000-0000-0000-0000-000000000534'
const DAY = 24 * 3_600_000
const NOW = Date.parse('2026-12-30T09:51:19Z')
const OPENED = NOW - 209 * DAY
/** A hand close in the sixth 7-day window back. */
const CLOSED = Date.parse('2026-11-21T04:08:14Z')

const fill = (o: any = {}) => ({
  fillId: 'f1',
  orderId: '900',
  clientOrderId: '',
  symbol: PAIR,
  side: 'SELL',
  price: '91.69',
  quantity: '0.16',
  timestamp: CLOSED,
  fillType: null,
  ...o,
})

const makeDeal = (id: string, size = 0.16, o: any = {}): any => ({
  _id: id,
  botId: BOT_ID,
  status: DCADealStatusEnum.open,
  strategy: 'LONG',
  exchangeUUID: ACCOUNT,
  symbol: { symbol: PAIR, baseAsset: 'XYZ', quoteAsset: 'USDT' },
  size,
  avgPrice: 131.08,
  initialPrice: 131.08,
  lastPrice: 92,
  tpHistory: [],
  reduceFunds: [],
  funds: [],
  flags: [],
  levels: { all: 1, complete: 1 },
  profit: { total: 0, totalUsd: 0 },
  initialBalances: { base: 0, quote: size * 131.08 },
  currentBalances: { base: size, quote: 0 },
  createTime: OPENED,
  updateTime: OPENED,
  ...o,
})

let Helper: any
/** The account's deals, of any bot, as the database holds them. */
let stored: { dca: any[]; combo: any[]; fail?: boolean }

type Opts = {
  exchange?: ExchangeEnum
  deals?: any[]
  fills?: any[]
  /** Answers instead of the venue for a read; `end` is undefined for the latest. */
  answer?: (end?: number) => any
  /** The account's own orders on record. */
  orders?: any[]
  ordersFail?: boolean
  short?: boolean
  combo?: boolean
  coinm?: boolean
  hedge?: boolean
  paper?: boolean
  noAccount?: boolean
  noInfo?: boolean
}

const makeBot = (opts: Opts = {}) => {
  const deals: any[] = opts.deals ?? [makeDeal('d1')]
  stored[opts.combo ? 'combo' : 'dca'].push(...deals)
  const full = deals.map((deal) => ({
    deal,
    initialOrders: [],
    currentOrders: [],
  }))
  const calls = {
    booked: [] as any[],
    notices: [] as string[],
    logs: [] as string[],
    warns: [] as string[],
    reads: [] as (number | undefined)[],
  }
  class TestBot extends Helper {
    public math = new MathHelper()
    public loadingComplete = true
    public isLong = !opts.short
    public futures = true
    public coinm = !!opts.coinm
    public hedge = !!opts.hedge
    public combo = !!opts.combo
    public botId = BOT_ID
    public userId = '000000000000000000000002'
    public botType = opts.combo ? 'combo' : 'dca'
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
    public ordersDb: any = {
      readData: async (f: any) =>
        opts.ordersFail
          ? { status: StatusEnum.notok, data: null, reason: 'down' }
          : {
              status: StatusEnum.ok,
              reason: null,
              data: {
                result: (opts.orders ?? []).filter((o) =>
                  f.clientOrderId.$in.includes(o.clientOrderId),
                ),
              },
            },
    }
    public exchange: any = {
      getAccountFills: async (end?: number, symbol?: string) => {
        calls.reads.push(end)
        const to = end ? end - 1 : Date.now()
        const from = (end ?? Date.now()) - 7 * DAY
        return (
          opts.answer?.(end) ?? {
            status: StatusEnum.ok,
            reason: null,
            cut: false,
            data: (opts.fills ?? [fill()]).filter(
              (f) =>
                f.symbol === symbol && f.timestamp >= from && f.timestamp <= to,
            ),
          }
        )
      },
    }
    public data: any = {
      exchange: opts.exchange ?? ExchangeEnum.binanceUsdm,
      ...(opts.noAccount ? {} : { exchangeUUID: ACCOUNT }),
      settings: {
        strategy: opts.short ? StrategyEnum.short : StrategyEnum.long,
        futures: true,
        coinm: !!opts.coinm,
        indicators: [],
        pair: [PAIR],
      },
      flags: [],
      paperContext: !!opts.paper,
    }
    async contractState() {
      return { state: 'live' }
    }
    shouldProceed() {
      return true
    }
    getDeal(id: string) {
      return full.find((d) => d.deal._id === id)
    }
    getOrdersByStatusAndDealId() {
      return []
    }
    async getExchangeInfo() {
      return opts.noInfo
        ? undefined
        : { pair: PAIR, quoteAsset: { minAmount: opts.coinm ? 10 : 5 } }
    }
    async getUserFee() {
      return { maker: 0.0002, taker: 0.0005 }
    }
    async saveDeal() {}
    async closeDeal(_b: string, id: string, _o: any, price?: number) {
      const { deal } = this.getDeal(id)!
      calls.booked.push({
        id,
        price,
        trigger: deal.closeTrigger,
        unknown: deal.flags.includes(DCADealFlags.profitUnknown),
      })
      deal.status = DCADealStatusEnum.closed
      deal.closeTime = Date.now()
    }
    handleLog(m: string) {
      calls.logs.push(m)
    }
    handleDebug() {}
    handleWarn(m: string) {
      calls.warns.push(m)
    }
    handleErrors() {}
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  const bot: any = new (TestBot as any)()
  return { bot, deals, calls }
}

describe('spec 534: a Binance futures close found late', () => {
  let clock: sinon.SinonFakeTimers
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
    const matches = (d: any, f: any): boolean =>
      d._id !== f._id.$ne &&
      d.symbol.symbol === f['symbol.symbol'] &&
      d.strategy === f.strategy &&
      d.exchangeUUID === f.exchangeUUID &&
      (f.$or ?? [f]).some((c: any) =>
        c.flags
          ? d.flags.includes(c.flags)
          : !!c.closeTrigger && d.closeTrigger === c.closeTrigger,
      )
    const read = (list: 'dca' | 'combo') => async (f: any, fields: any) =>
      stored.fail
        ? { status: StatusEnum.notok, data: null, reason: 'down' }
        : {
            status: StatusEnum.ok,
            reason: null,
            data: {
              // Only what was asked for, as the database answers.
              result: stored[list]
                .filter((d) => matches(d, f))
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
    olderFillWindows?.clear()
    FundingLock.getInstance().setStore(new MemoryFundingLockStore())
    clock = sinon.useFakeTimers({ now: NOW, shouldAdvanceTime: true })
  })
  afterEach(() => clock.restore())

  const settle = (bot: any, id = 'd1') => bot.settleExternallyClosedDeal(id)
  const priced = (calls: any, price = 91.69) => {
    expect(calls.booked).to.have.length(1)
    expect(calls.booked[0].unknown).to.equal(false)
    expect(calls.booked[0].price).to.be.closeTo(price, 1e-9)
    expect(calls.booked[0].trigger).to.equal(DCACloseTriggerEnum.manual)
  }
  const unknown = (calls: any, why?: RegExp) => {
    expect(calls.booked).to.have.length(1)
    expect(calls.booked[0].unknown).to.equal(true)
    expect(calls.booked[0].price).to.equal(undefined)
    if (why) expect(calls.warns.join('\n')).to.match(why)
  }

  describe('§2.1 looks further back', () => {
    it('a hand close in the sixth week back is booked at its price', async () => {
      const { bot, calls } = makeBot()
      await settle(bot)
      priced(calls)
      expect(calls.reads).to.have.length(6)
      expect(calls.notices[0]).to.contain('91.69')
      // §2.6
      expect(calls.logs.join('\n')).to.match(/found in older trades; searched/)
    })

    it('a short and a combo deal too', async () => {
      const short = makeBot({
        short: true,
        deals: [makeDeal('d1', -0.16, { strategy: 'SHORT' })],
        fills: [fill({ side: 'BUY' })],
      })
      await settle(short.bot)
      priced(short.calls)
      stored = { dca: [], combo: [] }
      olderFillWindows.clear()
      const combo = makeBot({ combo: true })
      await settle(combo.bot)
      priced(combo.calls)
    })

    it('a close in the last 7 days needs one read', async () => {
      const { bot, calls } = makeBot({
        fills: [fill({ timestamp: NOW - DAY })],
      })
      await settle(bot)
      priced(calls)
      expect(calls.reads).to.deep.equal([undefined])
    })

    it('no trade falls between the last 7 days and the older windows', async () => {
      for (const ms of [-1, 0, 1, 3_600_000]) {
        stored = { dca: [], combo: [] }
        olderFillWindows.clear()
        const { bot, calls } = makeBot({
          fills: [fill({ timestamp: NOW - 7 * DAY - ms })],
        })
        await settle(bot)
        priced(calls)
      }
    })

    it('stops at the deal opening', async () => {
      const { bot, calls } = makeBot({
        deals: [makeDeal('d1', 0.16, { createTime: NOW - 20 * DAY })],
      })
      await settle(bot)
      unknown(calls)
      expect(calls.reads).to.have.length(3)
    })

    it('a deal opened within the last 7 days is not searched further', async () => {
      const { bot, calls } = makeBot({
        deals: [makeDeal('d1', 0.16, { createTime: NOW - 3 * DAY })],
      })
      await settle(bot)
      unknown(calls, /since it opened/)
      expect(calls.reads).to.have.length(1)
    })

    it('stops at 120 days', async () => {
      const { bot, calls } = makeBot({
        fills: [fill({ timestamp: NOW - 125 * DAY })],
      })
      await settle(bot)
      unknown(calls, /no trades cover the deal; searched/)
      const last = calls.reads.at(-1)!
      expect(last - 7 * DAY).to.be.at.least(NOW - 120 * DAY)
      expect(last - 14 * DAY).to.be.below(NOW - 120 * DAY)
    })
  })

  describe('§2.2 closed by another tool', () => {
    const tool = (o: any = {}) =>
      fill({
        fillId: 't1',
        orderId: '901',
        clientOrderId: 'tool-1',
        price: '80',
        timestamp: CLOSED + 10 * DAY,
        ...o,
      })

    it('a newer closing trade of another tool leaves it unknown', async () => {
      const { bot, calls } = makeBot({ fills: [fill(), tool()] })
      await settle(bot)
      unknown(calls, /not a close by the bot/)
    })

    it('also when it lies in the last 7 days, without searching further', async () => {
      const { bot, calls } = makeBot({
        fills: [fill(), tool({ timestamp: NOW - DAY })],
      })
      await settle(bot)
      unknown(calls, /not a close by the bot/)
      expect(calls.reads).to.have.length(1)
    })

    it('an API trade without a client id counts as another tool', async () => {
      const { bot, calls } = makeBot({
        fills: [fill(), tool({ clientOrderId: '', source: 'API' })],
      })
      await settle(bot)
      unknown(calls, /not a close by the bot/)
    })

    it('an older trade of another tool does not matter', async () => {
      const { bot, calls } = makeBot({
        fills: [fill(), tool({ timestamp: CLOSED - DAY })],
      })
      await settle(bot)
      priced(calls)
    })

    for (const [name, order] of [
      ['take profit', { typeOrder: TypeOrderEnum.dealTP }],
      ['reduce-only order', { reduceOnly: true }],
    ] as const) {
      it(`a newer ${name} of the bots does not`, async () => {
        const { bot, calls } = makeBot({
          fills: [fill(), tool()],
          orders: [{ clientOrderId: 'tool-1', ...order }],
        })
        await settle(bot)
        priced(calls)
      })
    }

    it('an opposite bot opening on a one-way account does; on hedge it does not', async () => {
      const orders = [
        { clientOrderId: 'tool-1', typeOrder: TypeOrderEnum.dealStart },
      ]
      const oneWay = makeBot({ fills: [fill(), tool()], orders })
      await settle(oneWay.bot)
      unknown(oneWay.calls, /not a close by the bot/)
      stored = { dca: [], combo: [] }
      olderFillWindows.clear()
      const hedge = makeBot({ fills: [fill(), tool()], orders, hedge: true })
      await settle(hedge.bot)
      priced(hedge.calls)
    })

    it('orders that cannot be read leave it unknown', async () => {
      const { bot, calls } = makeBot({
        fills: [fill(), tool()],
        ordersFail: true,
      })
      await settle(bot)
      unknown(calls, /could not be read/)
    })
  })

  describe('§2.3 one trade, several deals', () => {
    const sizes = [4.3, 4.4, 4.4, 4.4, 4.4, 4.4, 4.4, 4.4, 4.4, 4.4]
    const shared = [fill({ quantity: '43.9', price: '0.739' })]
    const ten = () => sizes.map((s, i) => makeDeal(`d${i}`, s))

    it('one sale prices the ten deals it closed, and not an eleventh', async () => {
      const deals = [...ten(), makeDeal('extra', 4.4)]
      const { bot, calls } = makeBot({ deals, fills: shared })
      await Promise.all(deals.map((d) => settle(bot, d._id)))
      expect(calls.booked).to.have.length(11)
      const known = calls.booked.filter((b) => !b.unknown)
      expect(known.map((b) => b.price)).to.deep.equal(Array(10).fill(0.739))
      expect(calls.booked.filter((b) => b.unknown)).to.have.length(1)
    })

    it('a deal of another bot, closed before, has used the trade up', async () => {
      stored.combo.push(
        makeDeal('other', 0.16, {
          status: DCADealStatusEnum.closed,
          closeTime: NOW - DAY,
          flags: [DCADealFlags.closedExternally],
        }),
      )
      const { bot, calls } = makeBot()
      await settle(bot)
      unknown(calls, /no trades cover the deal/)
    })

    it('a deal closed with its profit unknown used nothing', async () => {
      stored.dca.push(
        makeDeal('other', 0.16, {
          status: DCADealStatusEnum.closed,
          closeTime: NOW - DAY,
          flags: [DCADealFlags.closedExternally, DCADealFlags.profitUnknown],
        }),
      )
      const { bot, calls } = makeBot()
      await settle(bot)
      priced(calls)
    })

    it('a trade of the last 7 days is not used twice either', async () => {
      const deals = [makeDeal('d1'), makeDeal('d2')]
      const { bot, calls } = makeBot({
        deals,
        fills: [fill({ timestamp: NOW - DAY })],
      })
      await Promise.all(deals.map((d) => settle(bot, d._id)))
      expect(calls.booked.map((b) => b.unknown).sort()).to.deep.equal([
        false,
        true,
      ])
    })

    it('other deals that cannot be read leave it unknown', async () => {
      stored.fail = true
      const { bot, calls } = makeBot()
      await settle(bot)
      unknown(calls, /other deals on it could not be read/)
    })

    it('without the lock it is unknown', async () => {
      FundingLock.getInstance().setStore({
        setNxPx: async () => undefined,
        delIfValue: async () => undefined,
      })
      const { bot, calls } = makeBot()
      await settle(bot)
      unknown(calls, /lock/)
      expect(calls.reads).to.have.length(0)
    })
  })

  it('§2.4 deals settled together share the older windows', async () => {
    const deals = [makeDeal('d1'), makeDeal('d2'), makeDeal('d3')]
    const { bot, calls } = makeBot({
      deals,
      fills: [fill({ quantity: '0.48' })],
    })
    await Promise.all(deals.map((d) => settle(bot, d._id)))
    expect(calls.booked.filter((b) => !b.unknown)).to.have.length(3)
    const older = calls.reads.filter((r) => r !== undefined)
    expect(older).to.have.length(5)
    expect(new Set(older).size).to.equal(5)
  })

  describe('§2.5 a window that is not whole', () => {
    const third = NOW - 13 * DAY
    const on = (test: (end?: number) => boolean, o: any) => (end?: number) =>
      test(end)
        ? { status: StatusEnum.ok, reason: null, data: [], cut: false, ...o }
        : undefined
    const old = (end?: number) => !!end && end < third

    it('a cut window on the way back stops the search', async () => {
      const { bot, calls } = makeBot({ answer: on(old, { cut: true }) })
      await settle(bot)
      unknown(calls, /cut short.*searched before it: 2026-12-23/)
      expect(calls.reads).to.have.length(3)
    })

    it('a failed window on the way back too, and it is not kept', async () => {
      const failed = { status: StatusEnum.notok, data: null, reason: 'busy' }
      const { bot, calls } = makeBot({
        deals: [makeDeal('d1'), makeDeal('d2')],
        answer: on(old, failed),
      })
      await settle(bot)
      unknown(calls, /read failed: busy/)
      await settle(bot, 'd2')
      // The last 7 days and the failed window are read again, the good one not.
      expect(calls.reads).to.have.length(5)
    })

    it('a cut last week that does not cover the deal is not searched past', async () => {
      const { bot, calls } = makeBot({ answer: on((e) => !e, { cut: true }) })
      await settle(bot)
      unknown(calls, /cut short/)
      expect(calls.reads).to.have.length(1)
    })

    it('nor is one from a connector that does not say', async () => {
      const { bot, calls } = makeBot({
        answer: on((e) => !e, { cut: undefined }),
      })
      await settle(bot)
      unknown(calls, /does not say/)
      expect(calls.reads).to.have.length(1)
    })

    it('a cut last week that covers the deal books it, as before', async () => {
      const { bot, calls } = makeBot({
        answer: on((e) => !e, {
          cut: undefined,
          data: [fill({ timestamp: NOW - DAY })],
        }),
      })
      await settle(bot)
      priced(calls)
    })

    it('a failed last week leaves it unknown', async () => {
      const { bot, calls } = makeBot({
        answer: () => ({ status: StatusEnum.notok, data: null, reason: 'no' }),
      })
      await settle(bot)
      unknown(calls, /read failed: no/)
    })
  })

  describe('§2.7 COIN-M', () => {
    // 100 coins entered at 0.5 are 50 USD: five contracts of 10 USD.
    const deal = () => makeDeal('d1', 100, { avgPrice: 0.5 })
    const coinm = {
      coinm: true,
      exchange: ExchangeEnum.binanceCoinm,
    }

    it('contracts are compared with the deal in USD', async () => {
      const { bot, calls } = makeBot({
        ...coinm,
        deals: [deal()],
        fills: [fill({ quantity: '5', price: '0.4' })],
      })
      await settle(bot)
      priced(calls, 0.4)
      // The deal is told in its own coins, not in contracts.
      expect(calls.logs.join('\n')).to.contain('show 100 closed at 0.4')
    })

    it('too few contracts do not cover it', async () => {
      const { bot, calls } = makeBot({
        ...coinm,
        deals: [deal()],
        fills: [fill({ quantity: '4', price: '0.4' })],
      })
      await settle(bot)
      unknown(calls)
    })

    it('an unknown contract size leaves it unknown', async () => {
      const { bot, calls } = makeBot({
        ...coinm,
        noInfo: true,
        deals: [deal()],
        fills: [fill({ quantity: '5' })],
      })
      await settle(bot)
      unknown(calls, /contract size/)
    })
  })

  it('§2.8 only what the take profits had not sold has to be covered', async () => {
    const { bot, calls } = makeBot({
      deals: [
        makeDeal('d1', 0.16, {
          tpHistory: [{ id: 'tp1', qty: 0.1, price: 140 }],
          currentBalances: { base: 0.06, quote: 14 },
        }),
      ],
      fills: [fill({ quantity: '0.06' })],
    })
    await settle(bot)
    priced(calls)
  })

  it('§2.9 asked twice while it searches, it books once', async () => {
    const { bot, calls } = makeBot()
    await Promise.all([settle(bot), settle(bot)])
    priced(calls)
    expect(calls.reads).to.have.length(6)
  })

  it('§2.9 a deal closed meanwhile is left alone', async () => {
    const { bot, deals, calls } = makeBot({
      answer: () => {
        deals[0].status = DCADealStatusEnum.closed
        return undefined
      },
    })
    await settle(bot)
    expect(calls.booked).to.have.length(0)
    expect(calls.notices).to.have.length(0)
  })

  describe('§5 not changed: one read of the last 7 days', () => {
    it('a liquidation that is happening now', async () => {
      const { bot, calls } = makeBot()
      await bot.settleExternallyClosedDeal('d1', undefined, true)
      unknown(calls)
      expect(calls.reads).to.deep.equal([undefined])
    })
    for (const [name, o] of [
      ['another exchange', { exchange: ExchangeEnum.bybitUsdm }],
      ['paper trading', { paper: true }],
      ['a bot without an account id', { noAccount: true }],
    ] as [string, Opts][]) {
      it(name, async () => {
        const { bot, calls } = makeBot(o)
        await settle(bot)
        unknown(calls)
        expect(calls.reads.length).to.be.at.most(1)
      })
    }
  })
})
