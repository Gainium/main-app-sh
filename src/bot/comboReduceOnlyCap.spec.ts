process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec `408.combo-grid-exits-over-venue-reduce-only-cap`.
 *
 * Pure: the cap parser and the nearest-first planner. Harness: the REAL combo
 * `placeOrdersHoldingDealLock` override over a minimal base class (same as
 * spec 312's `comboGridVenueMinimum.spec.ts`); the parent's placement pass is
 * a recorder, so the test sees what the combo override hands it.
 *
 * Fixture: a long futures combo deal with 150 resting closing sells, the
 * venue's reduce-only cap, and a fill whose paired sell sits below all of
 * them. Fixture ids are synthetic — this file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../utils/math'
import RedisClient from '../db/redis'
import { ConditionLatch } from './conditionLatch'
import {
  ReduceOnlyCap,
  planReduceOnlyCap,
  reduceOnlyCapFromReason,
} from './combo/reduceOnlyCap'
import {
  DCADealStatusEnum,
  ExchangeEnum,
  OrderSideEnum,
  TypeOrderEnum,
} from '../../types'

const BOT_ID = '000000000000000000000b08'
const DEAL_ID = '000000000000000000000d08'
const MINIGRID = '000000000000000000000a08'
const PAIR = 'SYN-USDT-SWAP'
const REFUSAL =
  'The number of SYN-USDT-SWAP reduce-only orders reached the upper limit of 150. Cancel some orders to proceed.'

const store = new Map<string, string>()
let previousGetInstance: unknown
const useStore = () => {
  store.clear()
  previousGetInstance = (RedisClient as any).getInstance
  ;(RedisClient as any).getInstance = async () => ({
    get: async (k: string) => store.get(k) ?? null,
    set: async (k: string, v: string) => {
      store.set(k, v)
    },
    del: async (k: string) => {
      store.delete(k)
    },
  })
}
const releaseStore = () => {
  if (previousGetInstance) {
    ;(RedisClient as any).getInstance = previousGetInstance
  }
}

describe('venue reduce-only cap: parser and planner (spec 408)', () => {
  it('§3 reads the cap from the venue refusal, nothing else', () => {
    expect(reduceOnlyCapFromReason(REFUSAL)).to.equal(150)
    expect(reduceOnlyCapFromReason('Insufficient margin')).to.equal(null)
    expect(reduceOnlyCapFromReason(undefined as any)).to.equal(null)
  })

  const lvl = (p: number, cancellable = true) => ({
    id: `r${p}`,
    price: p,
    cancellable,
  })

  it('§4.1 within the cap nothing changes', () => {
    expect(
      planReduceOnlyCap({
        resting: [lvl(11), lvl(12)],
        pending: [{ id: 'p10', price: 10 }],
        room: 3,
        isLong: true,
      }),
    ).to.deep.equal({ hold: [], cancel: [] })
  })

  it('§4.2 a long: the nearer pending sell takes the farthest resting slot', () => {
    expect(
      planReduceOnlyCap({
        resting: [lvl(11), lvl(12), lvl(13)],
        pending: [{ id: 'p10', price: 10 }],
        room: 3,
        isLong: true,
      }),
    ).to.deep.equal({ hold: [], cancel: ['r13'] })
  })

  it('§4.3 a pending level farther than every resting one is held', () => {
    expect(
      planReduceOnlyCap({
        resting: [lvl(11), lvl(12), lvl(13)],
        pending: [{ id: 'p14', price: 14 }],
        room: 3,
        isLong: true,
      }),
    ).to.deep.equal({ hold: ['p14'], cancel: [] })
  })

  it('§4.2 a short mirrors it: the highest buy is nearest', () => {
    expect(
      planReduceOnlyCap({
        resting: [lvl(9), lvl(8), lvl(7)],
        pending: [{ id: 'p10', price: 10 }],
        room: 3,
        isLong: false,
      }),
    ).to.deep.equal({ hold: [], cancel: ['r7'] })
  })

  it('§4.4 a part-filled level is never cancelled', () => {
    expect(
      planReduceOnlyCap({
        resting: [lvl(11), lvl(12, false)],
        pending: [{ id: 'p10', price: 10 }],
        room: 2,
        isLong: true,
      }),
    ).to.deep.equal({ hold: [], cancel: ['r11'] })
  })

  it('§4.5 a book already over the cap is not grown: one swap per nearer level that fits', () => {
    expect(
      planReduceOnlyCap({
        resting: [lvl(11), lvl(12), lvl(13)],
        pending: [
          { id: 'p9', price: 9 },
          { id: 'p10', price: 10 },
        ],
        room: 1,
        isLong: true,
      }),
    ).to.deep.equal({ hold: ['p10'], cancel: ['r13'] })
  })
})

class FakeBase {
  math = new MathHelper()
  botId = BOT_ID
  userId = '000000000000000000000408'
  loadingComplete = true
  futures = true
  coinm = false
  hedge = false
  orders = new Map()
  standingConditionLatch = new ConditionLatch()
  data: any = {
    settings: { type: 'regular', pair: [PAIR] },
    status: 'open',
    exchange: ExchangeEnum.okxLinear,
    exchangeUUID: 'uuid-408',
    flags: [],
    paperContext: false,
  }
  shouldProceed() {
    return true
  }
  /** `MainBot.mapOrderToGrid` with `updateId` false. */
  mapOrderToGrid(o: any) {
    return {
      number: 1,
      price: +o.price,
      side: o.side,
      newClientOrderId: o.clientOrderId,
      type: o.typeOrder,
      qty: +o.origQty,
      dealId: o.dealId,
      minigridId: o.minigridId,
    }
  }
  constructor(..._a: any[]) {}
}

let Combo: any
let placed: { new: any[]; cancel: any[] }[] = []

const restingSell = (price: number, dealId = DEAL_ID) => ({
  clientOrderId: `CMB-GR-rest${price}`,
  symbol: PAIR,
  side: OrderSideEnum.sell,
  price: `${price}`,
  origQty: '1',
  executedQty: '0',
  status: 'NEW',
  typeOrder: TypeOrderEnum.dealGrid,
  dealId,
  minigridId: MINIGRID,
})

const pendingSell = (price: number) =>
  ({
    newClientOrderId: `CMB-GR-new${price}`,
    dealId: DEAL_ID,
    minigridId: MINIGRID,
    number: 0,
    price,
    qty: 1,
    side: OrderSideEnum.sell,
    type: TypeOrderEnum.dealGrid,
  }) as any

/** 150 resting sells 17.037, 17.067, … — the venue's cap. */
const BOOK = () =>
  Array.from({ length: 150 }, (_, i) =>
    restingSell(+(17.037 + i * 0.03).toFixed(3)),
  )

const buildBot = (resting: any[], isLong = true) => {
  const deal: any = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: DCADealStatusEnum.open,
    symbol: { symbol: PAIR, baseAsset: 'SYN', quoteAsset: 'USDT' },
    currentBalances: { base: 1000, quote: 0 },
    levels: { complete: 1, all: 200 },
  }
  const full: any = { deal, initialOrders: [], currentOrders: [] }
  const minigrid: any = {
    initialGrids: [],
    currentOrders: [],
    schema: {
      _id: MINIGRID,
      dealId: DEAL_ID,
      botId: BOT_ID,
      status: 'active',
      symbol: { symbol: PAIR },
      currentBalances: { base: 0, quote: 0 },
    },
  }
  class TestBot extends Combo {
    debug: string[] = []
    isLong = isLong
    getDeal(id: string) {
      return id === DEAL_ID ? full : undefined
    }
    getOrdersByStatusAndDealId() {
      return resting
    }
    getMinigridByDealId() {
      return [minigrid]
    }
    setMinigrid() {}
    async saveMinigrid() {}
    async getExchangeInfo() {
      return {
        pair: PAIR,
        baseAsset: { minAmount: 0.01, step: 0.01, name: 'SYN' },
        quoteAsset: { minAmount: 0, name: 'USDT' },
      }
    }
    async baseAssetPrecision() {
      return 2
    }
    handleErrors() {}
    handleLog() {}
    handleDebug(m: string) {
      this.debug.push(m)
    }
    handleWarn() {}
  }
  const bot = new (TestBot as any)(BOT_ID, ExchangeEnum.okxLinear, false)
  bot.futures = true
  bot.pendingOrdersList = new Map()
  return bot
}

const place = (bot: any, news: any[]) =>
  bot.placeOrdersHoldingDealLock(BOT_ID, PAIR, DEAL_ID, {
    new: news,
    cancel: [],
  })

const last = () => placed[placed.length - 1]

describe('combo closing levels over a venue reduce-only cap (spec 408)', () => {
  before(function () {
    this.timeout(240000)
    const req = createRequire(__filename)
    const Dca = req('./dcaHelper').default(FakeBase)
    Dca.prototype.placeOrdersHoldingDealLock = async function (
      _b: string,
      _s: string,
      _d: string,
      orders: any,
    ) {
      placed.push({ new: [...orders.new], cancel: [...orders.cancel] })
    }
    Combo = req('./comboHelper').default(Dca)
  })
  beforeEach(() => {
    useStore()
    placed = []
  })
  afterEach(releaseStore)

  it('§1 at the learned cap, the sell nearest the price is sent and the farthest cancelled', async () => {
    await ReduceOnlyCap.record(ExchangeEnum.okxLinear, PAIR, 150)
    const book = BOOK()
    const bot = buildBot(book)
    await place(bot, [pendingSell(17.011)])
    expect(last().new.map((g) => g.price)).to.deep.equal([17.011])
    expect(last().cancel.map((g) => g.newClientOrderId)).to.deep.equal([
      book[149].clientOrderId,
    ])
    expect(last().cancel[0].price).to.equal(+book[149].price)
  })

  it('§1 a far level that does not fit is not sent and nothing rests is cancelled', async () => {
    await ReduceOnlyCap.record(ExchangeEnum.okxLinear, PAIR, 150)
    const bot = buildBot(BOOK())
    bot.pendingOrdersList.set(MINIGRID, [pendingSell(22.06)])
    await place(bot, [pendingSell(22.06)])
    expect(last().new).to.deep.equal([])
    expect(last().cancel).to.deep.equal([])
    expect(bot.pendingOrdersList.get(MINIGRID)).to.deep.equal([])
  })

  it('§2 under the cap nothing changes', async () => {
    await ReduceOnlyCap.record(ExchangeEnum.okxLinear, PAIR, 150)
    const bot = buildBot(BOOK().slice(0, 149))
    await place(bot, [pendingSell(17.011)])
    expect(last().new.map((g) => g.price)).to.deep.equal([17.011])
    expect(last().cancel).to.deep.equal([])
  })

  it('§2 no learned cap: nothing changes', async () => {
    const bot = buildBot(BOOK())
    await place(bot, [pendingSell(17.011)])
    expect(last().new.map((g) => g.price)).to.deep.equal([17.011])
    expect(last().cancel).to.deep.equal([])
  })

  it('§2 another deal on the instrument uses up slots too', async () => {
    await ReduceOnlyCap.record(ExchangeEnum.okxLinear, PAIR, 150)
    const other = Array.from({ length: 149 }, (_, i) =>
      restingSell(30 + i, '000000000000000000000d99'),
    )
    const own = restingSell(17.5)
    const bot = buildBot([...other, own])
    await place(bot, [pendingSell(17.011)])
    expect(last().new.map((g) => g.price)).to.deep.equal([17.011])
    expect(last().cancel.map((g) => g.newClientOrderId)).to.deep.equal([
      own.clientOrderId,
    ])
  })
})

/**
 * Spec `409`: closing levels kept off the book by the cap come back as slots
 * free up. Grid: 160 closing sells 17.037 + 0.03·n (level n); the sell at
 * level 0 has just filled, its paired buy 17.007 is the pass.
 */
describe('combo closing levels kept off at the cap are sent when slots free (spec 409)', () => {
  const p = (n: number) => +(17.037 + n * 0.03).toFixed(3)
  const sell = (n: number) =>
    ({
      ...pendingSell(p(n)),
      newClientOrderId: `CMB-GR-model${n}`,
      number: n,
    }) as any
  const COUNTER = {
    ...pendingSell(17.007),
    newClientOrderId: 'CMB-GR-counter',
    side: OrderSideEnum.buy,
  } as any
  const build = (opts: { resting: number[]; grid: number[] }) => {
    const bot = buildBot(opts.resting.map((n) => restingSell(p(n))))
    const mg: any = {
      initialGrids: Array.from({ length: 160 }, (_, n) => ({
        number: n,
        price: { buy: +(p(n) - 0.03).toFixed(3), sell: p(n) },
        type: TypeOrderEnum.dealGrid,
        dealId: DEAL_ID,
        minigridId: MINIGRID,
      })),
      currentOrders: [
        { ...COUNTER, number: 0 },
        ...opts.grid.map(sell),
      ],
      schema: {
        _id: MINIGRID,
        dealId: DEAL_ID,
        botId: BOT_ID,
        status: 'active',
        symbol: { symbol: PAIR },
        currentBalances: { base: 0, quote: 0 },
        updateTime: Date.now() - 1000,
      },
    }
    let id = 0
    bot.getMinigridByDealId = () => [mg]
    bot.getOrderId = (prefix: string) => `${prefix}-refill${++id}`
    return bot
  }
  const range = (a: number, b: number) =>
    Array.from({ length: b - a + 1 }, (_, i) => a + i)

  before(function () {
    this.timeout(240000)
    if (!Combo) {
      const req = createRequire(__filename)
      const Dca = req('./dcaHelper').default(FakeBase)
      Dca.prototype.placeOrdersHoldingDealLock = async function (
        _b: string,
        _s: string,
        _d: string,
        orders: any,
      ) {
        placed.push({ new: [...orders.new], cancel: [...orders.cancel] })
      }
      Combo = req('./comboHelper').default(Dca)
    }
  })
  beforeEach(async () => {
    useStore()
    placed = []
    await ReduceOnlyCap.record(ExchangeEnum.okxLinear, PAIR, 150)
  })
  afterEach(releaseStore)

  it('§4.2 an exit fill frees a slot: the nearest level kept off is sent with the counter-order', async () => {
    const bot = build({ resting: range(1, 149), grid: range(1, 159) })
    await place(bot, [COUNTER])
    expect(last().new.map((g) => g.price)).to.deep.equal([17.007, p(150)])
    expect(last().cancel).to.deep.equal([])
    expect(last().new[1].newClientOrderId).to.match(/^CMB-GR-refill/)
    expect(
      bot.pendingOrdersList.get(MINIGRID).map((g: any) => g.price),
    ).to.deep.equal([p(150)])
  })

  it('§4.2 several free slots take the nearest missing levels, up to the room', async () => {
    const bot = build({ resting: range(5, 149), grid: range(1, 159) })
    await place(bot, [COUNTER])
    expect(last().new.map((g) => g.price)).to.deep.equal([
      17.007,
      p(1),
      p(2),
      p(3),
      p(4),
      p(150),
    ])
  })

  it('§4.3 a full book gets nothing added and nothing cancelled', async () => {
    const bot = build({ resting: range(1, 150), grid: range(1, 159) })
    await place(bot, [COUNTER])
    expect(last().new.map((g) => g.price)).to.deep.equal([17.007])
    expect(last().cancel).to.deep.equal([])
  })

  it('§1.3 a level not in the grid (trimmed to the position) is not sent', async () => {
    const bot = build({ resting: range(1, 149), grid: range(1, 149) })
    await place(bot, [COUNTER])
    expect(last().new.map((g) => g.price)).to.deep.equal([17.007])
  })

  it('§4.4 a level in flight takes its slot and is not sent again', async () => {
    const bot = build({ resting: range(1, 149), grid: range(1, 159) })
    bot.pendingOrdersList.set(MINIGRID, [sell(150)])
    await place(bot, [COUNTER])
    expect(last().new.map((g) => g.price)).to.deep.equal([17.007])
  })

  it('§4.4 a level held behind (spec 336) is skipped for the next one', async () => {
    const bot = build({ resting: range(1, 149), grid: range(1, 159) })
    ;(bot as any).gridHeldBehind.set(
      MINIGRID,
      new Set([`${MINIGRID}|${OrderSideEnum.sell}|${p(150)}`]),
    )
    await place(bot, [COUNTER])
    expect(last().new.map((g) => g.price)).to.deep.equal([17.007, p(151)])
  })

  it('§4.1 smart grids: nothing added', async () => {
    const bot = build({ resting: range(1, 149), grid: range(1, 159) })
    bot.data.settings.comboUseSmartGrids = true
    await place(bot, [COUNTER])
    expect(last().new.map((g) => g.price)).to.deep.equal([17.007])
  })

  it('§4.1 a position-shortfall hold: nothing added', async () => {
    const bot = build({ resting: range(1, 149), grid: range(1, 159) })
    ;(bot as any).gridShortfallHolds = new Map([
      [
        DEAL_ID,
        {
          levels: new Set(),
          fingerprint: 'x',
          gap: 0,
          until: Date.now() + 60_000,
        },
      ],
    ])
    await place(bot, [COUNTER])
    expect(last().new.map((g) => g.price)).to.deep.equal([17.007])
  })

  it('§4.1 a deal closing by stop loss: nothing added', async () => {
    const bot = build({ resting: range(1, 149), grid: range(1, 159) })
    bot.getDeal(DEAL_ID).closeBySl = true
    await place(bot, [COUNTER])
    expect(last().new.map((g) => g.price)).to.deep.equal([17.007])
  })

  it('§4.1 another grid fill of the deal still queued: nothing added', async () => {
    const queued = {
      ...restingSell(p(0)),
      clientOrderId: 'CMB-GR-queued',
      status: 'FILLED',
      executedQty: '1',
      updateTime: Date.now(),
    }
    const book = [...range(1, 149).map((n) => restingSell(p(n))), queued]
    const bot = build({ resting: [], grid: range(1, 159) })
    bot.getOrdersByStatusAndDealId = (q: any) =>
      book.filter((o) => [q?.status ?? []].flat().includes(o.status))
    await place(bot, [COUNTER])
    expect(last().new.map((g) => g.price)).to.deep.equal([17.007])
  })

  it('§4.1 no learned cap: nothing added', async () => {
    store.clear()
    const bot = build({ resting: range(1, 149), grid: range(1, 159) })
    await place(bot, [COUNTER])
    expect(last().new.map((g) => g.price)).to.deep.equal([17.007])
  })
})
