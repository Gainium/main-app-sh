process.env.NODE_ENV = 'testing'

/**
 * Spec 298 — a long spot deal's close refused for balance while the account
 * holds some, but less than the deal, of its base.
 *
 * Drives the real dcaHelper methods over the real MainBot with the venue reads
 * (exchange info, balance, account fills), the Redis stores and the settle /
 * reconcile / warning sinks stubbed. No network, DB or Redis.
 */
import { describe, it, before, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import MainBot from './main'
import { FundingLock, MemoryFundingLockStore } from './fundingLock'
import {
  BotStatusEnum,
  CloseDCATypeEnum,
  DCACloseTriggerEnum,
  DCADealFlags,
  DCADealStatusEnum,
  ExchangeEnum,
  StatusEnum,
  TypeOrderEnum,
} from '../../types'

const CREATE = Date.UTC(2026, 10, 20)

/** In-memory stand-in for a RetryBackoff. */
const store = () => {
  const m = new Map<string, { attempt: number; until: number }>()
  return {
    m,
    async record(parts: string[], reason: string) {
      const k = parts.join(':')
      const attempt = (m.get(k)?.attempt ?? 0) + 1
      const s = { attempt, until: Date.now() + 300000 }
      m.set(k, s)
      return { ...s, reason, interval: 300000 }
    },
    async check(parts: string[]) {
      const s = m.get(parts.join(':'))
      return s && s.until > Date.now()
        ? { suppressed: true, attempt: s.attempt }
        : { suppressed: false, attempt: 0 }
    },
    async peek(parts: string[]) {
      return m.get(parts.join(':')) ?? null
    },
    async clear(parts: string[]) {
      m.delete(parts.join(':'))
    },
  }
}

describe('spec 298 — spot close refused, account holds less than the deal', () => {
  let DCA: any

  before(function () {
    this.timeout(240000)
    const req = createRequire(__filename)
    DCA = req('./dcaHelper').default(MainBot)
  })

  beforeEach(() => {
    FundingLock.getInstance().setStore(new MemoryFundingLockStore())
  })
  afterEach(() => {
    FundingLock.getInstance().setStore(null)
  })

  /**
   * A DOT deal with `remaining` base left; the account holds `free`+`locked`;
   * `fills` is what `getAccountFills` answers (or throws when 'throw').
   */
  function bot(o: {
    remaining: number
    free: number
    locked?: number
    fills?: any[] | 'throw'
    /** Shared `dcadeals` rows: the deals fills have closed. */
    rows?: Map<string, any>
    dealId?: string
  }) {
    const dealId = o.dealId ?? 'd1'
    const rows = o.rows ?? new Map<string, any>()
    const rec = {
      fillReads: 0,
      settled: [] as any[],
      reconciled: 0,
      events: [] as any[],
      rearmed: 0,
      rechecks: [] as number[],
      placed: 0,
    }
    const b: any = Object.create(DCA.prototype)
    b.dealsDb = {
      readData: async (f: any) => ({
        status: StatusEnum.ok,
        data: {
          result: [...rows.values()].filter(
            (d) => d._id !== f._id.$ne && d.flags.includes(f.flags),
          ),
        },
      }),
      updateData: async (f: any, u: any) => {
        rows.set(f._id, {
          _id: f._id,
          size: o.remaining,
          createTime: CREATE,
          ...u.$set,
        })
        return { status: StatusEnum.ok }
      },
    }
    b.botId = 'b298'
    b.userId = 'u298'
    b.combo = false
    b.isLong = true
    b.loadingComplete = true
    b.data = {
      _id: b.botId,
      status: BotStatusEnum.open,
      exchange: ExchangeEnum.binance,
      exchangeUUID: 'ex1',
      paperContext: false,
      settings: { pair: ['DOTUSDT'], futures: false },
    }
    b.deals = new Map()
    b.dealStatusMap = new Map()
    b.allowToPlaceOrders = new Map()
    b.tokenRatioHolds = new Map()
    b.orders = new Map()
    const stores = { readings: store(), held: store() }
    b.spotShortfallStores = () => stores
    b.exchange = {
      getAccountFills: async () => {
        rec.fillReads++
        if (o.fills === 'throw') {
          throw new Error('venue down')
        }
        return { status: StatusEnum.ok, data: o.fills ?? [] }
      },
    }
    b.getExchangeInfo = async () => ({
      baseAsset: { name: 'DOT', minAmount: 0.01 },
      quoteAsset: { name: 'USDT' },
    })
    b.getBalancesFromExchange = async () => ({
      status: StatusEnum.ok,
      data: [{ asset: 'DOT', free: o.free, locked: o.locked ?? 0 }],
    })
    b.dealOwnBasePosition = () => o.remaining
    b.restingTakeProfits = () => []
    b.hasHeldTakeProfit = () => false
    b.settleExternallyClosedDeal = async (id: string, ev: any) => {
      rec.settled.push({ id, ev })
    }
    b.reconcileDealPosition = async () => {
      rec.reconciled++
      return false
    }
    b.rearmMissingTp = async () => {
      rec.rearmed++
    }
    b.armSpotShortfallRecheck = (_id: string, ms: number) => {
      rec.rechecks.push(ms)
    }
    b.botEventDb = {
      createData: (e: any) => {
        rec.events.push(e)
      },
    }
    b.handleErrors = async () => undefined
    b.handleLog = () => undefined
    b.handleDebug = () => undefined
    b.handleWarn = () => undefined
    b.shouldProceed = () => true
    b.startMethod = () => 'm'
    b.endMethod = () => undefined
    b.dealReleased = () => {
      rec.placed++
      return true
    }
    b.deals.set(dealId, {
      deal: {
        _id: dealId,
        status: DCADealStatusEnum.open,
        symbol: { symbol: 'DOTUSDT', baseAsset: 'DOT', quoteAsset: 'USDT' },
        avgPrice: 4,
        lastPrice: 4,
        createTime: CREATE,
      },
      currentOrders: [],
      initialOrders: [],
    })
    /** Let the next reading through, as the re-read timer does. */
    const elapse = () => {
      for (const s of stores.readings.m.values()) s.until = 0
    }
    return { b, rec, stores, elapse }
  }

  const outsideSell = (qty: number, price: number, extra: any = {}) => ({
    symbol: 'DOTUSDT',
    side: 'SELL',
    timestamp: CREATE + 60000,
    quantity: `${qty}`,
    price: `${price}`,
    clientOrderId: '',
    ...extra,
  })

  it('§3.2 partial holding + matching outside fills: booked closed at their price', async () => {
    const { b, rec } = bot({
      remaining: 44.35,
      free: 10,
      fills: [
        outsideSell(20, 5),
        outsideSell(14.35, 6),
        // the bot's own sell is not outside evidence
        outsideSell(50, 9, { clientOrderId: 'GA-123' }),
      ],
    })
    expect(await b.checkSpotBaseShortfall('d1', 'refusal')).to.equal('settled')
    expect(rec.settled).to.have.length(1)
    const ev = rec.settled[0].ev
    expect(ev.qty).to.be.closeTo(34.35, 1e-9)
    expect(ev.price).to.be.closeTo((20 * 5 + 14.35 * 6) / 34.35, 1e-9)
    expect(rec.events).to.have.length(0)
    expect(await b.holdForSpotShortfall('d1')).to.equal(false)
  })

  it('§3.3 no outside fills: held on the second agreeing reading, warned once', async () => {
    const { b, rec, elapse } = bot({ remaining: 44.35, free: 10, fills: [] })
    expect(await b.checkSpotBaseShortfall('d1', 'refusal')).to.equal('reading')
    expect(await b.holdForSpotShortfall('d1')).to.equal(false)
    // A burst of refusals inside the window is the same reading.
    expect(await b.checkSpotBaseShortfall('d1', 'refusal')).to.equal('skipped')
    elapse()
    expect(await b.checkSpotBaseShortfall('d1', 'recheck')).to.equal('held')
    expect(rec.events).to.have.length(1)
    expect(rec.events[0].description).to.contain('10 DOT')
    expect(rec.events[0].description).to.contain('44.35 DOT')
    expect(await b.checkSpotBaseShortfall('d1', 'refusal')).to.equal('held')
    expect(await b.checkSpotBaseShortfall('d1', 'recheck')).to.equal('held')
    expect(rec.events).to.have.length(1)
    expect(rec.settled).to.have.length(0)
    b.spotShortfallHolds.clear()
    expect(await b.holdForSpotShortfall('d1')).to.equal(true)
  })

  it('§3.3 fills unreadable: same as none — held after two readings, never settled', async () => {
    const { b, rec, elapse } = bot({
      remaining: 44.35,
      free: 10,
      fills: 'throw',
    })
    expect(await b.checkSpotBaseShortfall('d1', 'refusal')).to.equal('reading')
    elapse()
    expect(await b.checkSpotBaseShortfall('d1', 'recheck')).to.equal('held')
    expect(rec.fillReads).to.equal(2)
    expect(rec.settled).to.have.length(0)
    expect(rec.events).to.have.length(1)
  })

  it("§3.1 coin locked in other orders, TOTAL covers: today's behaviour", async () => {
    // total 46.5, free 4.15, needed 44.35
    const { b, rec } = bot({ remaining: 44.35, free: 4.15, locked: 42.35 })
    expect(await b.checkSpotBaseShortfall('d1', 'refusal')).to.equal('covered')
    expect(rec.fillReads).to.equal(0)
    expect(rec.settled).to.have.length(0)
    expect(rec.events).to.have.length(0)
    expect(rec.reconciled).to.equal(0)
    expect(await b.holdForSpotShortfall('d1')).to.equal(false)
  })

  it('§3.2 zero holding + covering outside fills: booked closed at their price', async () => {
    const { b, rec } = bot({
      remaining: 44.35,
      free: 0,
      fills: [outsideSell(20, 5), outsideSell(24.35, 6)],
    })
    expect(await b.checkSpotBaseShortfall('d1', 'refusal')).to.equal('settled')
    expect(rec.settled).to.have.length(1)
    expect(rec.settled[0].ev.qty).to.be.closeTo(44.35, 1e-9)
    expect(rec.settled[0].ev.price).to.be.closeTo(
      (20 * 5 + 24.35 * 6) / 44.35,
      1e-9,
    )
    expect(rec.reconciled).to.equal(0)
    expect(rec.events).to.have.length(0)
  })

  for (const [name, fills] of [
    ['no outside fills', []],
    ['unreadable fills', 'throw'],
  ] as const) {
    it(`§3.3 zero holding, ${name}: held, warned once, never booked closed`, async () => {
      const { b, rec, elapse } = bot({
        remaining: 44.35,
        free: 0,
        fills: fills as any,
      })
      expect(await b.checkSpotBaseShortfall('d1', 'refusal')).to.equal(
        'reading',
      )
      expect(await b.holdForSpotShortfall('d1')).to.equal(false)
      elapse()
      expect(await b.checkSpotBaseShortfall('d1', 'recheck')).to.equal('held')
      expect(await b.checkSpotBaseShortfall('d1', 'recheck')).to.equal('held')
      expect(await b.holdForSpotShortfall('d1')).to.equal(true)
      expect(rec.events).to.have.length(1)
      expect(rec.events[0].description).to.contain('holds 0 DOT')
      expect(rec.settled).to.have.length(0)
      expect(rec.reconciled).to.equal(0)
    })
  }

  it('§3.2 two deals on one coin: one outside sale closes one of them', async () => {
    const rows = new Map<string, any>()
    const shared = { free: 0, rows, fills: [outsideSell(44.35, 5)] }
    const one = bot({ ...shared, remaining: 44.35, dealId: 'd1' })
    const two = bot({ ...shared, remaining: 44.35, dealId: 'd2' })
    two.b.botId = 'b298-other'
    // Two workers, at the same moment.
    const got = await Promise.all([
      one.b.checkSpotBaseShortfall('d1', 'refusal'),
      two.b.checkSpotBaseShortfall('d2', 'refusal'),
    ])
    expect(got.sort()).to.deep.equal(['reading', 'settled'])
    expect(one.rec.settled.length + two.rec.settled.length).to.equal(1)
    expect(rows.size).to.equal(1)
    expect([...rows.values()][0].flags).to.deep.equal([
      DCADealFlags.closedExternally,
    ])
  })

  it('§3.2 two deals on one coin: a sale that covers both closes both', async () => {
    const rows = new Map<string, any>()
    const shared = { free: 0, rows, fills: [outsideSell(88.7, 5)] }
    const one = bot({ ...shared, remaining: 44.35, dealId: 'd1' })
    const two = bot({ ...shared, remaining: 44.35, dealId: 'd2' })
    expect(await one.b.checkSpotBaseShortfall('d1', 'refusal')).to.equal(
      'settled',
    )
    expect(await two.b.checkSpotBaseShortfall('d2', 'refusal')).to.equal(
      'settled',
    )
  })

  it('§3.2 the other deals unreadable, or the claim not saved: nothing is booked', async () => {
    const o = { remaining: 44.35, free: 0, fills: [outsideSell(44.35, 5)] }
    const unread = bot(o)
    unread.b.dealsDb.readData = async () => ({
      status: StatusEnum.notok,
      reason: 'down',
    })
    expect(await unread.b.checkSpotBaseShortfall('d1', 'refusal')).to.equal(
      'reading',
    )
    const unsaved = bot(o)
    unsaved.b.dealsDb.updateData = async () => ({
      status: StatusEnum.notok,
      reason: 'down',
    })
    expect(await unsaved.b.checkSpotBaseShortfall('d1', 'refusal')).to.equal(
      'reading',
    )
    expect(unread.rec.settled.length + unsaved.rec.settled.length).to.equal(0)
  })

  it('§3.4 a held deal places no new orders; cancels still go through', async () => {
    const { b, rec, elapse } = bot({ remaining: 44.35, free: 10 })
    await b.checkSpotBaseShortfall('d1', 'refusal')
    elapse()
    await b.checkSpotBaseShortfall('d1', 'recheck')
    await b.placeOrdersHoldingDealLock('b298', 'DOTUSDT', 'd1', {
      new: [{}],
      cancel: [],
    })
    expect(rec.placed).to.equal(0)
    await b.placeOrdersHoldingDealLock('b298', 'DOTUSDT', 'd1', {
      new: [],
      cancel: [{}],
    })
    expect(rec.placed).to.equal(1)
  })

  it('§3.5 the balance restored releases the hold and re-arms the take profit', async () => {
    const o = { remaining: 44.35, free: 10 }
    const { b, rec, elapse } = bot(o)
    await b.checkSpotBaseShortfall('d1', 'refusal')
    elapse()
    await b.checkSpotBaseShortfall('d1', 'recheck')
    o.free = 44.35
    expect(await b.checkSpotBaseShortfall('d1', 'recheck')).to.equal('covered')
    expect(rec.rearmed).to.equal(1)
    expect(await b.holdForSpotShortfall('d1')).to.equal(false)
  })

  it('§3.5 a held deal whose holding drops to zero stays held', async () => {
    const o = { remaining: 44.35, free: 10 }
    const { b, rec, elapse } = bot(o)
    await b.checkSpotBaseShortfall('d1', 'refusal')
    elapse()
    await b.checkSpotBaseShortfall('d1', 'recheck')
    o.free = 0
    expect(await b.checkSpotBaseShortfall('d1', 'recheck')).to.equal('held')
    expect(rec.reconciled).to.equal(0)
    expect(rec.events).to.have.length(1)
    expect(await b.holdForSpotShortfall('d1')).to.equal(true)
  })

  it('§3.5 a held deal with nothing left of its own goes to spec 047', async () => {
    const o = { remaining: 44.35, free: 10 }
    const { b, rec, elapse } = bot(o)
    await b.checkSpotBaseShortfall('d1', 'refusal')
    elapse()
    await b.checkSpotBaseShortfall('d1', 'recheck')
    o.free = 0
    o.remaining = 0
    expect(await b.checkSpotBaseShortfall('d1', 'recheck')).to.equal('gone')
    expect(rec.reconciled).to.equal(1)
  })

  describe('§3.7 automatic closes of a held deal', () => {
    /** A held deal, and the real `closeDealById` up to where it would sell. */
    const held = async (o: { remaining: number; free: number }) => {
      const r = bot(o)
      const { b } = r
      const reached: string[] = []
      let reads = 0
      const balances = b.getBalancesFromExchange
      b.getBalancesFromExchange = async () => {
        reads++
        return balances()
      }
      b.dealTimersMap = new Map()
      b.clearDealTimer = async () => undefined
      b.holdForTokenRatioChange = async () => false
      b.clearNotEnoughBalanceForClose = async () => undefined
      b.saveDeal = () => undefined
      b.maybeStartSplitClose = async (...a: any[]) => {
        reached.push(String(a[6]))
        return true
      }
      await b.checkSpotBaseShortfall('d1', 'refusal')
      r.elapse()
      expect(await b.checkSpotBaseShortfall('d1', 'recheck')).to.equal('held')
      reads = 0
      const close = (
        trigger: DCACloseTriggerEnum | undefined,
        { sl = false, type = CloseDCATypeEnum.closeByMarket } = {},
      ) =>
        b.closeDealById(
          'b298',
          'd1',
          type,
          true,
          false,
          false,
          false,
          '',
          undefined,
          sl,
          trigger,
        )
      return { ...r, reached, close, reads: () => reads }
    }

    it('an indicator take profit is skipped while short, on one read a minute', async () => {
      const h = await held({ remaining: 44.35, free: 0 })
      await h.close(DCACloseTriggerEnum.tp)
      await h.close(DCACloseTriggerEnum.tp)
      expect(h.reached).to.deep.equal([])
      expect(h.reads()).to.equal(1)
    })

    it('a partial holding is skipped too', async () => {
      const h = await held({ remaining: 44.35, free: 10 })
      await h.close(DCACloseTriggerEnum.tp)
      expect(h.reached).to.deep.equal([])
    })

    it('coins back: the hold ends and the close runs', async () => {
      const o = { remaining: 44.35, free: 0 }
      const h = await held(o)
      o.free = 44.35
      await h.close(DCACloseTriggerEnum.tp)
      expect(h.reached).to.deep.equal(['tp'])
      expect(await h.b.holdForSpotShortfall('d1')).to.equal(false)
    })

    it('a stop loss, a manual close and an API close go out with no read', async () => {
      const h = await held({ remaining: 44.35, free: 0 })
      await h.close(DCACloseTriggerEnum.sl, { sl: true })
      await h.close(DCACloseTriggerEnum.manual)
      await h.close(DCACloseTriggerEnum.api)
      await h.close(DCACloseTriggerEnum.indicator)
      expect(h.reached).to.deep.equal(['sl', 'manual', 'api', 'indicator'])
      expect(h.reads()).to.equal(0)
    })

    it('a deal that is not held closes as before', async () => {
      const h = await held({ remaining: 44.35, free: 0 })
      await h.b.clearSpotShortfall('d1')
      await h.close(DCACloseTriggerEnum.tp)
      expect(h.reached).to.deep.equal(['tp'])
      expect(h.reads()).to.equal(0)
    })
  })

  it('§2 only a long spot DCA deal-close balance refusal triggers', () => {
    const { b } = bot({ remaining: 44.35, free: 10 })
    const nb =
      'Not enough balance Order id GA-1, order type: deal close, balance total - 10 DOT, free - 10 DOT, required - 44.35 DOT'
    const tp = { dealId: 'd1', typeOrder: TypeOrderEnum.dealTP }
    b.isErrorNotEnoughBalance = (s: string) =>
      s.startsWith('Not enough balance')
    expect(b.spotShortfallTriggered(nb, tp)).to.equal(true)
    expect(b.spotShortfallTriggered('Timeout', tp)).to.equal(false)
    expect(
      b.spotShortfallTriggered(nb, {
        ...tp,
        typeOrder: TypeOrderEnum.dealRegular,
      }),
    ).to.equal(false)
    expect(
      b.spotShortfallTriggered(nb, { ...tp, reduceFundsId: 'r' }),
    ).to.equal(false)
    b.combo = true
    expect(b.spotShortfallTriggered(nb, tp)).to.equal(false)
    b.combo = false
    b.data.settings.futures = true
    expect(b.spotShortfallTriggered(nb, tp)).to.equal(false)
    b.data.settings.futures = false
    b.isLong = false
    expect(b.spotShortfallTriggered(nb, tp)).to.equal(false)
  })

  it('§3 a deal with a resting or band-held take profit is not checked', async () => {
    const { b, rec } = bot({ remaining: 44.35, free: 10 })
    b.hasHeldTakeProfit = () => true
    expect(await b.checkSpotBaseShortfall('d1', 'refusal')).to.equal('skipped')
    b.hasHeldTakeProfit = () => false
    b.restingTakeProfits = () => [{}]
    expect(await b.checkSpotBaseShortfall('d1', 'refusal')).to.equal('skipped')
    expect(rec.fillReads).to.equal(0)
  })
  describe('#1999 — a spot hedge LONG leg whose coins its SHORT leg sold', () => {
    /** The SHORT leg's own DCA sells: bot orders, so never outside evidence. */
    const shortLegSells = [
      outsideSell(20, 5, { clientOrderId: 'x-BKSVA3NTD-RO-a' }),
      outsideSell(14.35, 6, { clientOrderId: 'x-BKSVA3NTD-RO-b' }),
    ]

    /** `o` is passed through, not copied: a test moves `free` under the bot. */
    const hedge = (o: { remaining: number; free: number; locked?: number }) => {
      const r = bot(Object.assign(o, { fills: shortLegSells }))
      r.b.data.parentBotId = 'parent298'
      return r
    }

    it("is held, never settled at the SHORT leg's prices, and told it is short by the difference", async () => {
      const { b, rec, elapse } = hedge({ remaining: 44.35, free: 10 })
      expect(await b.checkSpotBaseShortfall('d1', 'refusal')).to.equal(
        'reading',
      )
      elapse()
      expect(await b.checkSpotBaseShortfall('d1', 'recheck')).to.equal('held')
      expect(rec.settled).to.have.length(0)
      expect(rec.events).to.have.length(1)
      const msg = rec.events[0].description
      // The fills are not read against the SHORT leg, so it is not named.
      expect(msg).to.not.match(/short side|hedge/i)
      expect(msg).to.contain(
        'may have been sold by another bot or order on this account, or moved off the account',
      )
      expect(msg).to.contain('holds 10 DOT')
      expect(msg).to.contain('less than the 44.35 DOT')
      expect(msg).to.contain('short by 34.35 DOT')
      expect(msg).to.contain('resumes on its own')
    })

    it('§3.3 a non-hedge deal is not told that its user moved the coins', async () => {
      const { b, rec, elapse } = bot({ remaining: 44.35, free: 10, fills: [] })
      await b.checkSpotBaseShortfall('d1', 'refusal')
      elapse()
      await b.checkSpotBaseShortfall('d1', 'recheck')
      expect(rec.events[0].description).to.not.contain('hedge')
      expect(rec.events[0].description).to.contain(
        'may have been sold by another bot or order on this account',
      )
      expect(rec.events[0].description).to.not.contain('moved outside the bot')
    })

    it('a given-up take profit is read against the account, held, and re-armed once covered', async () => {
      const o = { remaining: 44.35, free: 10 }
      const { b, rec, elapse } = hedge(o)
      b.checkGivenUpTpShortfall('d1')
      await b.spotShortfallInFlight.get('d1')
      expect(rec.fillReads).to.equal(1)
      elapse()
      expect(await b.checkSpotBaseShortfall('d1', 'recheck')).to.equal('held')
      expect(rec.rearmed).to.equal(0)
      // The SHORT leg's take profit buys the coins back.
      o.free = 44.35
      expect(await b.checkSpotBaseShortfall('d1', 'recheck')).to.equal(
        'covered',
      )
      expect(rec.rearmed).to.equal(1)
      expect(await b.holdForSpotShortfall('d1')).to.equal(false)
    })

    it('a given-up take profit the account covers is left as it is', async () => {
      const { b, rec } = hedge({ remaining: 44.35, free: 4.15, locked: 42.35 })
      b.checkGivenUpTpShortfall('d1')
      await b.spotShortfallInFlight.get('d1')
      expect(rec.rearmed).to.equal(0)
      expect(rec.events).to.have.length(0)
      expect(await b.holdForSpotShortfall('d1')).to.equal(false)
    })

    it('futures, short and combo bots are not read', () => {
      for (const set of [
        (b: any) => (b.data.settings.futures = true),
        (b: any) => (b.isLong = false),
        (b: any) => (b.combo = true),
      ]) {
        const { b, rec } = hedge({ remaining: 44.35, free: 10 })
        set(b)
        b.checkGivenUpTpShortfall('d1')
        expect(b.spotShortfallInFlight?.get('d1')).to.equal(undefined)
        expect(rec.fillReads).to.equal(0)
      }
    })

    /** noteTpCoverageAfterPlacement with its reads stubbed; `given` = a give-up on record. */
    const coverage = (given: boolean, attempt?: number) => {
      const { b } = hedge({ remaining: 44.35, free: 10 })
      const calls: string[] = []
      b.missingTpRearm = new Map()
      if (attempt !== undefined) b.missingTpRearm.set('d1', { attempt })
      b.isDealForTPLevelCheck = async () => false
      b.getTPOrder = async () => [{ qty: 44.35 }]
      b.missingTpGiveUpLedger = () => ({
        peek: async () => (given ? { attempt: 1 } : null),
        record: async () => undefined,
        clear: async () => undefined,
      })
      b.checkGivenUpTpShortfall = (id: string) => calls.push(id)
      return { b, calls }
    }

    it('the give-up, fresh or read back after a restart, asks for the check; a re-send does not', async () => {
      const restart = coverage(true)
      await restart.b.noteTpCoverageAfterPlacement('d1')
      expect(restart.calls).to.deep.equal(['d1'])

      const fresh = coverage(false, 4)
      await fresh.b.noteTpCoverageAfterPlacement('d1')
      expect(fresh.calls).to.deep.equal(['d1'])
      // Already given up in this worker: no second read.
      await fresh.b.noteTpCoverageAfterPlacement('d1')
      expect(fresh.calls).to.deep.equal(['d1'])

      const ladder = coverage(false)
      await ladder.b.noteTpCoverageAfterPlacement('d1')
      expect(ladder.calls).to.deep.equal([])
      clearTimeout(ladder.b.missingTpRearm.get('d1')?.timer)
    })
  })
})
