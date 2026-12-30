process.env.NODE_ENV = 'testing'
/**
 * Spec 528 — Hyperliquid answers `unknownOid` for old orders that still rest.
 *
 * Drives the real grid restart check, `getOrderForReconcile`, `getOrder` and the
 * strike / quarantine code off the prototype. Only the venue, the DB and the
 * work around the check are replaced.
 *
 * Fixture ids are synthetic — this file is public.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import sinon from 'sinon'
import { createRequire } from 'module'
import MainBot, {
  isDefinitiveOrderNotFound,
  isReconcileDeferred,
  neverPlacedOrderRetireMinAgeMs,
} from './main'
import utils from '../utils'
import { ExchangeEnum, StatusEnum, TypeOrderEnum } from '../../types'

const SYMBOL = 'TEST-USDC'
const DEX_SYMBOL = 'dex:TEST-USDC'
const CLOID = '0x00000000000000000000000000000528'
const OID = '5280000001'
const DAY = 24 * 60 * 60 * 1000
const LONG_AGO = Date.now() - 6 * DAY

class Base {
  constructor(..._a: any[]) {}
}
Object.setPrototypeOf(Base.prototype, (MainBot as any).prototype)

const loadModule = createRequire(__filename)
let Grid: any

const resting = (over: Record<string, unknown> = {}) =>
  ({
    symbol: SYMBOL,
    orderId: OID,
    clientOrderId: CLOID,
    typeOrder: TypeOrderEnum.regular,
    type: 'LIMIT',
    side: 'SELL',
    price: '0.5',
    origPrice: '0.5',
    origQty: '100',
    executedQty: '0',
    cummulativeQuoteQty: '0',
    status: 'NEW',
    updateTime: LONG_AGO,
    transactTime: LONG_AGO,
    ...over,
  }) as any

const listedRow = (over: Record<string, unknown> = {}) => ({
  symbol: SYMBOL,
  orderId: OID,
  clientOrderId: CLOID,
  type: 'LIMIT',
  side: 'SELL',
  price: '0.5',
  origQty: '100',
  executedQty: '0',
  cummulativeQuoteQty: '0',
  status: 'NEW',
  updateTime: LONG_AGO,
  transactTime: LONG_AGO,
  fills: [],
  ...over,
})

const ok = (data: any, extra = {}) => ({
  status: StatusEnum.ok,
  reason: null,
  data,
  ...extra,
})
const bad = (reason: string) => ({
  status: StatusEnum.notok,
  reason,
  data: null,
})

const buildBot = (
  Cls: any,
  opts: {
    held?: any[]
    list?: () => any
    lookup?: () => any
    exchange?: ExchangeEnum
  } = {},
) => {
  const held = opts.held ?? [resting()]
  const bot: any = Object.create(Cls.prototype)
  Object.assign(bot, {
    botId: 'b528',
    data: {
      _id: 'b528',
      status: 'open',
      exchange: opts.exchange ?? ExchangeEnum.hyperliquidLinear,
      exchangeUUID: 'acc',
      settings: { pair: SYMBOL },
      flags: [],
    },
    blockCheck: false,
    serviceRestart: false,
    reconcileViaSweep: false,
    reconcileBatch: null,
    restartProbeStartedAt: 0,
    restartProbeSkipped: 0,
    orderStatuses: ['NEW', 'PARTIALLY_FILLED'],
    orders: new Map(held.map((o) => [o.clientOrderId, o])),
    newlyQuarantined: [],
    quarantineSkipped: 0,
    orderCheckRunId: '',
    lookups: 0,
    listReads: 0,
    paced: 0,
    persisted: [],
    unset: [],
    warns: [],
    alerts: [],
    ordersDb: {
      updateData: async (q: any, u: any) => bot.unset.push([q, u]),
    },
    exchange: {
      returnBad: () => (e: Error) => bad(e.message),
      getOrder: async () => {
        bot.lookups += 1
        return opts.lookup ? opts.lookup() : bad('unknownOid')
      },
      getAllOpenOrders: async (symbol: any, rows: any) => {
        bot.listReads += 1
        expect([symbol, rows]).to.deep.equal([undefined, true])
        return opts.list ? opts.list() : ok([listedRow()])
      },
    },
    startMethod: () => '1',
    endMethod: () => undefined,
    shouldProceed: () => true,
    handleLog: () => undefined,
    handleDebug: () => undefined,
    handleErrors: () => undefined,
    handleWarn: (m: string) => bot.warns.push(m),
    cbEmit: (...a: any[]) => bot.alerts.push(a),
    emit: () => true,
    spreadReconcileStart: async () => undefined,
    primeReconcileBatch: async () => undefined,
    paceReconcileLookup: async () => {
      bot.paced += 1
      return true
    },
    convertOrderExecutedQty: async (o: any) => o.executedQty,
    convertOrderQuoteQty: async (_s: string, q: string) => q,
    mergeCommonOrderWithOrder: async (c: any, o: any) => ({
      ...o,
      status: c.status,
      executedQty: c.executedQty,
    }),
    getOrderFromMap: (id: string) => bot.orders.get(id),
    setOrder: (o: any) => bot.orders.set(o.clientOrderId, o),
    deleteOrder: (id: string) => bot.orders.delete(id),
    updateOrderOnDb: (o: any) => bot.persisted.push({ ...o }),
    getOrdersByStatusAndDealId: () => [...bot.orders.values()],
  })
  return bot
}

/** One check run over the held orders, with the shape every loop has. */
const checkRun = async (bot: any) => {
  bot.beginOrderCheckRun()
  for (const o of [...bot.orders.values()]) {
    if (bot.isOrderQuarantined(o)) continue
    const res = await bot.getOrderForReconcile(o, { pace: true })
    if (isReconcileDeferred(res)) continue
    if (isDefinitiveOrderNotFound(res, bot.data.exchange)) {
      bot.noteOrderNotFound(o, `${res.reason}`)
    } else if (res?.status === StatusEnum.ok && res.data) {
      bot.clearOrderStrikes(o)
    }
  }
  bot.endOrderCheckRun()
}

const quarantined = (reason: string) => ({
  strikes: 3,
  firstAt: LONG_AGO,
  lastAt: LONG_AGO,
  since: LONG_AGO,
  reason,
  runId: 'old',
})

describe('Hyperliquid unknownOid is checked against the open orders (spec 528)', () => {
  let clock: sinon.SinonFakeTimers
  beforeEach(() => {
    sinon.stub(utils, 'sleep').resolves()
    clock = sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] })
  })
  afterEach(() => {
    clock.restore()
    sinon.restore()
  })

  it('§1.1.1 an order still open is never struck, quarantined or reported', async () => {
    const bot = buildBot(Base)
    for (let i = 0; i < 4; i++) {
      await checkRun(bot)
      clock.tick(DAY)
    }
    expect(bot.orders.get(CLOID).quarantine).to.equal(undefined)
    expect(bot.alerts).to.deep.equal([])
  })

  it('§1.1.1 the answer is the open order, converted like any lookup', async () => {
    const bot = buildBot(Base, {
      list: () => ok([listedRow({ executedQty: '7' })]),
    })
    bot.convertOrderExecutedQty = async (o: any) => `${+o.executedQty * 10}`
    const res = await bot.getOrderForReconcile(bot.orders.get(CLOID))
    expect(res.status).to.equal(StatusEnum.ok)
    expect(res.data.status).to.equal('NEW')
    expect(res.data.executedQty).to.equal('70')
    expect(bot.lookups).to.equal(1)
  })

  it('§1.1.2 matches by exchange id when the listed row has no client id', async () => {
    const bot = buildBot(Base, {
      list: () => ok([listedRow({ clientOrderId: null })]),
    })
    const res = await bot.getOrderForReconcile(bot.orders.get(CLOID))
    expect(res.status).to.equal(StatusEnum.ok)
    expect(res.data.clientOrderId).to.equal(CLOID)
  })

  for (const [why, list] of [
    ['unreadable', () => bad('timeout')],
    ['not a list', () => ok(null)],
    ['a throw', () => Promise.reject(new Error('socket'))],
    ['incomplete', () => ok([], { incomplete: true })],
  ] as const) {
    it(`§1.1.3 open orders ${why}: nothing is concluded`, async () => {
      const bot = buildBot(Base, { list })
      const res = await bot.getOrderForReconcile(bot.orders.get(CLOID))
      expect(res.status).to.equal(StatusEnum.notok)
      expect(isDefinitiveOrderNotFound(res)).to.equal(false)
      expect(isReconcileDeferred(res)).to.equal(false)
      await checkRun(bot)
      expect(bot.orders.get(CLOID).quarantine).to.equal(undefined)
    })
  }

  it('§1.1.4 an order missing from the complete list is quarantined after 3 runs', async () => {
    const bot = buildBot(Base, { list: () => ok([]) })
    for (let i = 0; i < 3; i++) {
      expect(bot.orders.get(CLOID).quarantine?.since).to.equal(undefined)
      await checkRun(bot)
      clock.tick(60_000)
    }
    expect(bot.orders.get(CLOID).quarantine.since).to.be.a('number')
    const { lookups } = bot
    await checkRun(bot)
    expect(bot.lookups, 'now skipped').to.equal(lookups)
  })

  it('§1.1.4 a never-placed order keeps its day before it is retired', async () => {
    const young = Date.now() - 60 * 60 * 1000
    const bot = buildBot(Base, {
      list: () => ok([]),
      held: [
        resting({ orderId: '-1', updateTime: young, transactTime: young }),
      ],
    })
    const res = await bot.getOrderForReconcile(bot.orders.get(CLOID))
    expect(neverPlacedOrderRetireMinAgeMs(res.reason)).to.equal(DAY)
    await checkRun(bot)
    expect(bot.persisted).to.deep.equal([])
    clock.tick(DAY)
    await checkRun(bot)
    expect(bot.persisted.map((p: any) => p.status)).to.deep.equal(['CANCELED'])
  })

  it('§1.1.5 on a builder dex, absence proves nothing for a placed order', async () => {
    const bot = buildBot(Base, {
      list: () => ok([]),
      held: [resting({ symbol: DEX_SYMBOL })],
    })
    await checkRun(bot)
    expect(bot.orders.get(CLOID).quarantine).to.equal(undefined)
  })

  it('§1.1.5 on a builder dex, a never-placed order is still retired', async () => {
    const bot = buildBot(Base, {
      list: () => ok([]),
      held: [resting({ symbol: DEX_SYMBOL, orderId: '-1' })],
    })
    await checkRun(bot)
    expect(bot.persisted.map((p: any) => p.status)).to.deep.equal(['CANCELED'])
  })

  const many = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      resting({ clientOrderId: `${CLOID}${i}`, orderId: `${i + 1}` }),
    )
  const rows = (n: number) =>
    many(n).map((o) =>
      listedRow({ clientOrderId: o.clientOrderId, orderId: o.orderId }),
    )

  it('§1.1.6 a bulk pass reads the open orders once, paced', async () => {
    const bot = buildBot(Base, { held: many(5), list: () => ok(rows(5)) })
    await checkRun(bot)
    expect(bot.listReads).to.equal(1)
    expect(bot.paced, '5 lookups + 1 list').to.equal(6)
    clock.tick(60_000)
    await checkRun(bot)
    expect(bot.listReads, 'read again later').to.equal(2)
  })

  it('§1.1.6 a failed read is not repeated for every order', async () => {
    const bot = buildBot(Base, { held: many(5), list: () => bad('timeout') })
    await checkRun(bot)
    expect(bot.listReads).to.equal(1)
  })

  it('§1.1.6 a single, unpaced question always reads a fresh list', async () => {
    const bot = buildBot(Base)
    await bot.getOrderForReconcile(bot.orders.get(CLOID))
    await bot.getOrderForReconcile(bot.orders.get(CLOID))
    expect(bot.listReads).to.equal(2)
  })

  it('§1.1.6 with the lookup budget spent the order is left for later', async () => {
    const bot = buildBot(Base)
    bot.restartProbeStartedAt = Date.now()
    bot.paceReconcileLookup = async () => ++bot.paced === 1
    const res = await bot.getOrderForReconcile(bot.orders.get(CLOID), {
      pace: true,
    })
    expect(isReconcileDeferred(res)).to.equal(true)
    expect(bot.listReads).to.equal(0)
    expect(bot.restartProbeSkipped).to.equal(1)
  })

  it('§1.1.6 an order that filled or changed after the read is not reopened', async () => {
    for (const change of ['gone', 'updated'] as const) {
      const bot = buildBot(Base, { held: many(2), list: () => ok(rows(2)) })
      const [a, b] = [...bot.orders.values()]
      await bot.getOrderForReconcile(a, { pace: true })
      clock.tick(1000)
      if (change === 'gone') bot.orders.delete(b.clientOrderId)
      else bot.orders.set(b.clientOrderId, { ...b, updateTime: Date.now() })
      const res = await bot.getOrderForReconcile(b, { pace: true })
      expect(res.status, change).to.equal(StatusEnum.notok)
      expect(isDefinitiveOrderNotFound(res), change).to.equal(false)
    }
  })

  it('§1.1.7 an order quarantined on a bare unknownOid is polled and released', async () => {
    const bot = buildBot(Base, {
      held: [resting({ quarantine: quarantined('unknownOid') })],
    })
    await checkRun(bot)
    expect(bot.lookups).to.equal(1)
    expect(bot.orders.get(CLOID).quarantine).to.equal(undefined)
    expect(bot.unset).to.deep.equal([
      [{ clientOrderId: CLOID }, { $unset: { quarantine: '' } }],
    ])
  })

  it('§1.1.7 if it really is gone it starts again from one strike', async () => {
    const bot = buildBot(Base, {
      list: () => ok([]),
      held: [resting({ quarantine: quarantined('unknownOid') })],
    })
    await checkRun(bot)
    expect(bot.orders.get(CLOID).quarantine.strikes).to.equal(1)
    expect(bot.orders.get(CLOID).quarantine.since).to.equal(undefined)
  })

  it('§1.2 other venues and other answers never read the open orders', async () => {
    const other = buildBot(Base, {
      exchange: ExchangeEnum.binance,
      lookup: () => bad('Order does not exist.'),
      held: [resting({ quarantine: quarantined('Order does not exist.') })],
    })
    await checkRun(other)
    expect(other.lookups, 'quarantine kept').to.equal(0)
    await other.getOrderForReconcile(other.orders.get(CLOID))
    expect(other.listReads).to.equal(0)
    const found = buildBot(Base, { lookup: () => ok(listedRow()) })
    await checkRun(found)
    expect(found.listReads).to.equal(0)
  })
})

describe('grid: the real reconnect pass with unknownOid for an open order (spec 528)', () => {
  before(function () {
    this.timeout(300000)
    Grid = loadModule('./helper').default(Base as any)
  })
  afterEach(() => sinon.restore())

  it('§1.1.1 resolves the order instead of reporting it unread', async () => {
    sinon.stub(utils, 'sleep').resolves()
    const bot = buildBot(Grid)
    await bot.checkOrdersAfterReconnect('b528')
    expect(bot.warns).to.deep.equal([])
    expect(bot.orders.has(CLOID)).to.equal(true)
  })

  it('§1.2 a fill the venue describes is booked as before', async () => {
    sinon.stub(utils, 'sleep').resolves()
    const bot = buildBot(Grid, {
      list: () => ok([]),
      lookup: () => ok(listedRow({ status: 'FILLED', executedQty: '100' })),
      held: [resting({ quarantine: quarantined('unknownOid') })],
    })
    const booked: any[] = []
    bot.processFilledOrder = (o: any) => booked.push(o.clientOrderId)
    await bot.checkOrdersAfterReconnect('b528')
    expect(booked).to.deep.equal([CLOID])
  })
})
