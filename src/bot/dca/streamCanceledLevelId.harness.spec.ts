process.env.NODE_ENV = 'testing'

/**
 * A safety order the venue cancelled with nothing filled must not be sent
 * again under its client order id, and if a venue did take a second order
 * under that id, its row must show it.
 *
 * Production shape (a USD-M futures LONG DCA and a spot SHORT DCA): a safety
 * order is reported CANCELED with 0 filled and leaves the bot's map. The next
 * ladder pass re-sends its level under the same id. The venue accepts it and
 * fills it, and the deal counts the fill, but every write to the row matches
 * nothing because the row is CANCELED. It reads CANCELED / 0 for good.
 *
 * Part 1 runs the REAL `processOrderQueue` and `updateOrderOnDb` off the
 * MainBot prototype (harness shape from `lateStreamFeeOnFilledRow.spec.ts`).
 * Part 2 runs the REAL `placeOrdersHoldingDealLock` off the DCA helper over a
 * fake base (shape from `writtenOffLevelId.harness.spec.ts`), with the record
 * written and read through MainBot's own methods. Part 3 casts the real
 * `updateOrderOnDb` filter through the real `order` model with `strictQuery`
 * on and matches it against rows with sift, as Mongo would.
 *
 * Fixture ids are synthetic. Enforces specs/383 §4. Run: `npm test` from core/.
 */
import { describe, it, before, after } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import mongoose from 'mongoose'
import sift from 'sift'
import { model } from '../../db'
import {
  BotStatusEnum,
  DCADealStatusEnum,
  ExchangeEnum,
  OrderSideEnum,
  StatusEnum,
  TypeOrderEnum,
} from '../../../types'
import MainBot from '../main'
import RedisClient from '../../db/redis'

const BOT_ID = '000000000000000000000b83'
const DEAL_ID = '000000000000000000000d83'
const SYMBOL = 'PF_TKNUSD'
const SPENT_ID = 'D-RO-streamcanceled000000000000383'
const T0 = 1796424676129

type Row = Record<string, any>

const row = (clientOrderId: string, status: string, over: Row = {}): Row => ({
  symbol: SYMBOL,
  baseAsset: 'TKN',
  quoteAsset: 'USD',
  orderId: 'venue-first',
  clientOrderId,
  botId: BOT_ID,
  userId: '000000000000000000000a83',
  dealId: DEAL_ID,
  typeOrder: TypeOrderEnum.dealRegular,
  type: 'LIMIT',
  side: 'BUY',
  price: '0.6555',
  origPrice: '0.6555',
  origQty: '79',
  executedQty: status === 'FILLED' ? '79' : '0',
  cummulativeQuoteQty: status === 'FILLED' ? '51.7845' : '0',
  status,
  exchange: ExchangeEnum.krakenUsdm,
  exchangeUUID: 'acc',
  updateTime: T0,
  transactTime: T0,
  ...over,
})

/** The venue's report, as the user stream delivers it. */
const report = (status: string, over: Row = {}): any => ({
  eventType: 'executionReport',
  eventTime: T0 + 1000,
  orderTime: T0 + 1000,
  symbol: SYMBOL,
  clientOrderId: SPENT_ID,
  newClientOrderId: SPENT_ID,
  originalClientOrderId: SPENT_ID,
  side: 'BUY',
  orderType: 'LIMIT',
  quantity: '79',
  price: '0.6555',
  orderStatus: status,
  orderId: 'venue-first',
  totalTradeQuantity: '0',
  totalQuoteTradeQuantity: '0',
  ...over,
})

// ---------------------------------------------------------------- part 1 ---

/** A real MainBot off the prototype, its stream step and its DB write. */
function streamBot() {
  const writes: { filter: Row; update: Row }[] = []
  const b: any = Object.create((MainBot as any).prototype)
  Object.assign(b, {
    botId: BOT_ID,
    userId: '000000000000000000000a83',
    botType: 'dca',
    data: {
      exchange: ExchangeEnum.krakenUsdm,
      exchangeUUID: 'acc',
      paperContext: false,
      settings: { leverage: 1, pair: [SYMBOL] },
      flags: [],
    },
    orders: new Map(),
    ordersKeys: new Set(),
    orderQueue: [],
    processedOrders: new Map(),
    lockProcessQueueMethod: false,
    partiallyFilledFilledSet: new Set(),
    math: { round: (v: number, p = 8) => +(+v).toFixed(p), remainder: () => 0 },
    handleLog: () => undefined,
    handleDebug: () => undefined,
    handleWarn: () => undefined,
    handleErrors: () => undefined,
    emit: () => undefined,
    setOrdersToRedis: () => undefined,
    setOrderByDeal: () => undefined,
    setOrderByStatus: () => undefined,
    removeOrderByDeal: () => undefined,
    removeOrderByStatus: () => undefined,
    needToSendOrder: () => true,
    fillPartiallyFilledOrder: async (o: Row) => o,
    convertOrderQuoteQty: async (_s: string, q: string) => q,
    getExchangeInfo: async () => ({
      pair: SYMBOL,
      priceAssetPrecision: 4,
      baseAsset: { minAmount: 1, step: 1, name: 'TKN' },
      quoteAsset: { minAmount: 1, name: 'USD', precision: 8 },
    }),
    ordersDb: {
      readData: async () => ({ status: StatusEnum.ok, data: { result: null } }),
      updateData: async (filter: Row, update: Row) => {
        writes.push({ filter, update })
        return { status: StatusEnum.ok }
      },
    },
    botEventDb: { createData: () => undefined },
    sharedStream: { addOrder: () => undefined, removeOrder: () => undefined },
  })
  return { b, writes }
}

/** Feed `msg` through the real stream step and wait for it to settle. */
async function stream(b: any, msg: any) {
  b.orderQueue.push(msg)
  const noop = async () => undefined
  await b.processOrderQueue(BOT_ID, noop, noop, noop, noop, noop)
  for (let i = 0; i < 20 && (b.orderQueue.length || b.lockProcessQueueMethod); i++) {
    await new Promise((r) => setImmediate(r))
  }
}

/** Whether the bot holds `id` as spent, read through MainBot's own method. */
const recordedSpent = (b: any, id: string) =>
  typeof b.isSpentClientOrderId === 'function' && !!b.isSpentClientOrderId(id)

// ---------------------------------------------------------------- part 2 ---

const level = (newClientOrderId = SPENT_ID) => ({
  number: 1,
  price: 0.6555,
  qty: 79,
  side: OrderSideEnum.buy,
  newClientOrderId,
  type: TypeOrderEnum.dealRegular,
  dealId: DEAL_ID,
})

class FakeBase {
  botId = BOT_ID
  botType = 'dca'
  hyperliquid = false
  data: any = {
    status: BotStatusEnum.open,
    settings: { type: 'regular', pair: [SYMBOL] },
    exchange: ExchangeEnum.krakenUsdm,
    paperContext: false,
  }
  shouldProceed() {
    return true
  }
  constructor(..._a: any[]) {}
}

const loadModule = createRequire(__filename)
let Helper: any

/** The DCA placement loop; the venue takes any id it is sent. */
const buildDcaBot = () => {
  const deal: any = {
    deal: {
      _id: DEAL_ID,
      botId: BOT_ID,
      status: DCADealStatusEnum.open,
      symbol: { symbol: SYMBOL },
      settings: {},
      tpSlTargetFilled: [],
    },
    closeBySl: false,
    closeByTp: false,
  }
  let minted = 0
  class TestBot extends Helper {
    placed: string[] = []
    logs: string[] = []
    exchange: any = {}
    orders = new Map<string, any>(
      [
        row('D-BO-base000000000000000000000383', 'FILLED', {
          typeOrder: TypeOrderEnum.dealStart,
        }),
      ].map((o) => [o.clientOrderId, o]),
    )
    reissuedClientOrderIds = new Map<string, string>()
    stopList = new Set<string>()
    allowToPlaceOrders = new Map()
    ordersInBetweenUpdates = new Set<string>()
    futures = false
    hedge = false
    isLong = true
    combo = false
    ordersDb = {
      updateData: async () => ({ status: StatusEnum.ok }),
    }
    getDeal(id?: string) {
      return id === DEAL_ID ? deal : undefined
    }
    getOrdersByStatusAndDealId(q: {
      status?: string | string[]
      defaultStatuses?: boolean
    }) {
      const want = q.defaultStatuses
        ? ['NEW', 'PARTIALLY_FILLED']
        : Array.isArray(q.status)
          ? q.status
          : [q.status]
      return [...this.orders.values()].filter((o) => want.includes(o.status))
    }
    getOrderFromMap(id: string) {
      return this.orders.get(id)
    }
    getOrderId(prefix: string) {
      minted++
      return `${prefix}-minted${String(minted).padStart(24, '0')}`
    }
    async getExchangeInfo() {
      return {
        pair: SYMBOL,
        baseAsset: { name: 'TKN', minAmount: 1, step: 1 },
        quoteAsset: { name: 'USD', minAmount: 1 },
        priceAssetPrecision: 4,
      }
    }
    async getAggregatedSettings() {
      return {}
    }
    batchablePlacements() {
      return []
    }
    currentDealFeeIsThirdAssetOnly() {
      return false
    }
    async sendGridToExchange(order: any) {
      this.placed.push(order.newClientOrderId)
      const placed = row(order.newClientOrderId, 'NEW')
      this.orders.set(order.newClientOrderId, placed)
      return placed
    }
    processFilledOrder() {}
    async primeCancelBatch() {}
    clearCancelBatch() {}
    async cancelOrderOnExchange() {}
    handleLog(m: string) {
      this.logs.push(m)
    }
    handleDebug(m: string) {
      this.logs.push(m)
    }
    handleWarn(m: string) {
      this.logs.push(m)
    }
    handleErrors(m: string) {
      this.logs.push(m)
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  const bot: any = new TestBot()
  // The DB write and the records are MainBot's; run them as MainBot does.
  const proto: any = MainBot.prototype
  for (const name of [
    'updateOrderOnDb',
    'noteWrittenOffClientOrderId',
    'isWrittenOffClientOrderId',
    'noteSpentClientOrderId',
    'isSpentClientOrderId',
  ]) {
    if (proto[name]) {
      bot[name] = proto[name]
    }
  }
  return bot
}

// ---------------------------------------------------------------- part 3 ---

/** The filter `updateOrderOnDb` sends for `order`, as mongoose casts it. */
async function sentFilter(order: Row, force?: boolean) {
  const { b, writes } = streamBot()
  await b.updateOrderOnDb({ ...order }, force)
  const q = model.order.find(writes[0].filter)
  q.cast()
  return q.getFilter()
}

const matches = async (stored: Row, incoming: Row, force?: boolean) =>
  sift((await sentFilter(incoming, force)) as any)(stored) as boolean

/** The row as production left it: CANCELED, nothing filled. */
const canceledZero = (over: Row = {}) =>
  row(SPENT_ID, 'CANCELED', { orderId: 'venue-first', ...over })

/** The second venue order under the same client id, reported FILLED. */
const secondFill = (over: Row = {}) =>
  row(SPENT_ID, 'FILLED', {
    orderId: 'venue-second',
    updateTime: T0 + 18 * 60_000,
    ...over,
  })

const originalGetInstance = RedisClient.getInstance

describe('a safety order cancelled on the venue is not re-sent under its id (spec 383)', () => {
  before(function () {
    this.timeout(180000)
    mongoose.set('strictQuery', true)
    ;(RedisClient as any).getInstance = async () => ({
      get: async () => null,
      set: async () => undefined,
      del: async () => undefined,
    })
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })
  after(() => {
    ;(RedisClient as any).getInstance = originalGetInstance
  })

  it('§4.1 a CANCELED report with nothing filled records the id as spent', async () => {
    const { b } = streamBot()
    b.orders.set(SPENT_ID, row(SPENT_ID, 'NEW'))
    await stream(b, report('CANCELED'))
    expect(b.orders.has(SPENT_ID), 'dropped from the map').to.equal(false)
    expect(recordedSpent(b, SPENT_ID), 'recorded as spent').to.equal(true)
    expect(
      !!b.isWrittenOffClientOrderId?.(SPENT_ID),
      'not recorded as refused by the venue (spec 221)',
    ).to.equal(false)
  })

  it('§4.1 an EXPIRED report with nothing filled records the id as spent', async () => {
    const { b } = streamBot()
    b.orders.set(SPENT_ID, row(SPENT_ID, 'NEW'))
    await stream(b, report('EXPIRED'))
    expect(recordedSpent(b, SPENT_ID)).to.equal(true)
  })

  it('§4.3 a NEW, a partial or a FILLED report records nothing', async () => {
    for (const [status, qty] of [
      ['NEW', '0'],
      ['PARTIALLY_FILLED', '20'],
      ['FILLED', '79'],
    ]) {
      const { b } = streamBot()
      b.orders.set(SPENT_ID, row(SPENT_ID, 'NEW'))
      await stream(b, report(status, { totalTradeQuantity: qty }))
      expect(recordedSpent(b, SPENT_ID), status).to.equal(false)
    }
  })

  it('§4.3 a CANCELED report with a fill records nothing', async () => {
    const { b } = streamBot()
    b.orders.set(SPENT_ID, row(SPENT_ID, 'NEW'))
    await stream(
      b,
      report('CANCELED', {
        totalTradeQuantity: '20',
        totalQuoteTradeQuantity: '13.11',
      }),
    )
    expect(recordedSpent(b, SPENT_ID)).to.equal(false)
  })

  it('§4.2 a level whose order was cancelled is placed once, under a fresh id the level keeps', async () => {
    const bot = buildDcaBot()
    // The order rested, then the venue cancelled it: the stream step stores
    // the CANCELED row and drops it from the map.
    await bot.updateOrderOnDb(row(SPENT_ID, 'CANCELED'))
    const grid = level()
    await bot.placeOrdersHoldingDealLock(BOT_ID, SYMBOL, DEAL_ID, {
      new: [grid],
      cancel: [],
    })
    expect(bot.placed, bot.logs.join('\n')).to.have.length(1)
    expect(bot.placed[0], 'not the spent id').to.not.equal(SPENT_ID)
    expect(grid.newClientOrderId).to.equal(bot.placed[0])
    await bot.placeOrdersHoldingDealLock(BOT_ID, SYMBOL, DEAL_ID, {
      new: [grid],
      cancel: [],
    })
    expect(bot.placed, bot.logs.join('\n')).to.have.length(1)
  })

  it('§4.3 a level never sent keeps its own id', async () => {
    const bot = buildDcaBot()
    await bot.placeOrdersHoldingDealLock(BOT_ID, SYMBOL, DEAL_ID, {
      new: [level()],
      cancel: [],
    })
    expect(bot.placed).to.deep.equal([SPENT_ID])
  })

  it('§4.4 a CANCELED row with nothing filled takes a newer FILLED report of another venue order', async () => {
    expect(await matches(canceledZero(), secondFill())).to.equal(true)
  })

  it('§4.4 … and its NEW and PARTIALLY_FILLED reports', async () => {
    expect(
      await matches(canceledZero(), secondFill({ status: 'NEW', executedQty: '0' })),
    ).to.equal(true)
    expect(
      await matches(
        canceledZero(),
        secondFill({ status: 'PARTIALLY_FILLED', executedQty: '20' }),
      ),
    ).to.equal(true)
  })

  it('§4.4 the zero is matched however the venue spelled it', async () => {
    for (const zero of ['0', '0.00000', '0.0000000000000000', '.0']) {
      expect(
        await matches(canceledZero({ executedQty: zero }), secondFill()),
        zero,
      ).to.equal(true)
    }
  })

  it('§4.4 a row written off before the venue saw it (no venue id) takes the report', async () => {
    expect(await matches(canceledZero({ orderId: '-1' }), secondFill())).to.equal(true)
  })

  it('§4.5 a FILLED row is never overwritten', async () => {
    expect(
      await matches(row(SPENT_ID, 'FILLED', { orderId: 'venue-first' }), secondFill()),
    ).to.equal(false)
  })

  it('§4.5 a CANCELED row with a fill is not overwritten', async () => {
    expect(
      await matches(canceledZero({ executedQty: '20' }), secondFill()),
    ).to.equal(false)
    expect(
      await matches(canceledZero({ executedQty: '0.5' }), secondFill()),
    ).to.equal(false)
  })

  it('§4.5 a late report of the cancelled venue order itself is refused', async () => {
    expect(
      await matches(canceledZero(), secondFill({ orderId: 'venue-first' })),
    ).to.equal(false)
  })

  it('§4.5 a report not newer than the row is refused', async () => {
    expect(
      await matches(canceledZero(), secondFill({ updateTime: T0 })),
    ).to.equal(false)
    expect(
      await matches(canceledZero(), secondFill({ updateTime: undefined })),
    ).to.equal(false)
  })

  it('§4.5 a report with no real venue id, or a CANCELED report, is refused', async () => {
    expect(await matches(canceledZero(), secondFill({ orderId: '-1' }))).to.equal(false)
    expect(await matches(canceledZero(), secondFill({ orderId: '' }))).to.equal(false)
    expect(
      await matches(canceledZero(), secondFill({ status: 'CANCELED', executedQty: '0' })),
    ).to.equal(false)
  })

  it('§4.5 a live row is still updated, and a forced write is unchanged', async () => {
    expect(await matches(row(SPENT_ID, 'NEW'), secondFill())).to.equal(true)
    expect(
      await matches(row(SPENT_ID, 'NEW'), row(SPENT_ID, 'CANCELED')),
    ).to.equal(true)
    expect(
      await matches(row(SPENT_ID, 'FILLED'), row(SPENT_ID, 'CANCELED'), true),
    ).to.equal(true)
  })
})
