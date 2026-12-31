process.env.NODE_ENV = 'testing'

/**
 * Spec 530: a merge cancels and places orders for its own deals only.
 *
 * Drives the REAL `mergeDeals`, `cancelAllOrder`, `rebuildDealOrders`,
 * `createCurrentDealOrders`, `getTPOrder` and `resendPendingFunds` over the
 * real order and deal maps. The venue and the database are one in-memory table
 * of order rows (`rows`); the reload stub does to it what a real one does.
 *
 * Fixture ids are synthetic — this file is public.
 */
import { describe, it, before, afterEach } from 'mocha'
import { expect } from 'chai'
import createDCABotHelper from '../dcaHelper'
import MainBot from '../main'
import Bot from '../index'
import { MathHelper } from '../../utils/math'
import {
  BotStatusEnum,
  DCADealStatusEnum,
  ExchangeEnum,
  StartConditionEnum,
  StatusEnum,
  TypeOrderEnum,
} from '../../../types'

const id = (tail: string) => tail.padStart(24, '0')
const BOT = id('b1')
const OTHER_BOT = id('b2')
const USER = id('a1')
const S1 = id('d1')
const S2 = id('d2')
const KEPT = id('d3')
const KEPT_SAME_PAIR = id('d4')
const MERGED = id('d9')
const SYMBOL = 'BTCUSDT'
const ok = <T>(result: T) => ({
  status: StatusEnum.ok,
  reason: null,
  data: { result },
})

let Helper: any
const LIVE = ['NEW', 'PARTIALLY_FILLED']

const world = (
  opts: {
    foreign?: boolean
    settings?: Record<string, unknown>
    status?: BotStatusEnum
    source?: Record<string, unknown>
  } = {},
) => {
  const rows = new Map<string, any>()
  const w = {
    rows,
    placed: [] as any[],
    cancelled: [] as string[],
    refused: [] as string[],
    reloads: [] as unknown[][],
    opened: [] as string[],
    subscribed: [] as string[],
    indicators: [] as string[],
    created: null as any,
    updated: [] as any[],
    warned: [] as string[],
    onCancel: undefined as undefined | ((row: any) => void),
    refuseCancel: undefined as string | undefined,
    active: 0,
  }
  const bot: any = Object.create(Helper.prototype)
  for (const [k, v] of Object.entries({
    combo: false,
    futures: false,
    coinm: false,
    isLong: true,
    hedge: false,
  })) {
    Object.defineProperty(bot, k, { value: v, configurable: true })
  }
  const settings = {
    name: 'm',
    pair: [SYMBOL, 'ETHUSDT'],
    strategy: 'LONG',
    startCondition: StartConditionEnum.manual,
    useMulti: true,
    useTp: true,
    tpPerc: '2',
    dealCloseCondition: 'tp',
    dealCloseConditionSL: 'tp',
    useDca: false,
    ordersCount: 0,
    orderSizeType: 'base',
    baseOrderSize: '1',
    indicators: [],
    multiTp: [],
    multiSl: [],
    type: 'regular',
    ...opts.settings,
  }
  Object.assign(bot, {
    botId: BOT,
    userId: USER,
    botType: 'dca',
    math: new MathHelper(),
    loadingComplete: true,
    exchange: {},
    sharedStream: { addOrder() {}, removeOrder() {} },
    brokerCode: '',
    orders: new Map(),
    ordersKeys: new Set(),
    orderStatusMap: new Map(),
    orderDealMap: new Map(),
    orderStatuses: LIVE,
    deals: new Map(),
    dealStatusMap: new Map(),
    dealSymbolMap: new Map(),
    profitBaseDealMap: new Map(),
    dealUpdateOrders: new Map(),
    allowToPlaceOrders: new Map(),
    leverageMap: new Map(),
    ordersInBetweenUpdates: new Set(),
    openNewDealTimer: new Map(),
    pairs: new Set([SYMBOL, 'ETHUSDT']),
    pairsNotFound: new Set(),
    indicators: new Map(),
    allowedMethods: new Set(),
    redisSubGlobal: { subscribe: (k: string) => w.subscribed.push(k) },
    data: {
      _id: BOT,
      status: opts.status ?? BotStatusEnum.open,
      exchange: ExchangeEnum.binance,
      exchangeUUID: 'u',
      paperContext: true,
      settings,
      flags: [],
      deals: { all: 4, active: 4 },
      profit: { total: 0, totalUsd: 0 },
      lastPricesPerSymbol: [],
    },
  })
  bot.startMethod = () => 'x'
  bot.shouldProceed = () => true
  bot.handleWarn = (m: string) => {
    w.warned.push(m)
  }
  bot.handleErrors = (reason: string) => ({ status: 'NOTOK', reason })
  for (const k of [
    'endMethod',
    'handleLog',
    'handleDebug',
    'emit',
    'setOrdersToRedis',
    'setDealToRedis',
    'clearCancelBatch',
    'getLastStreamData',
    'updateData',
    'removeDealFromStopLossMethods',
    'handleUnknownOrder',
  ]) {
    bot[k] = () => undefined
  }
  for (const k of [
    'primeCancelBatch',
    'updateUsage',
    'updateAssets',
    'checkDealSlMethods',
    'checkAllowedMethods',
    'setClassProperties',
    'setCloseByTimer',
    'checkTPLevel',
    'afterDealUpdate',
    'computeObservedFeeLedger',
    'reconcileBotDeals',
    'getUserFees',
    'fillExchangeInfo',
  ]) {
    bot[k] = async () => undefined
  }
  bot.getAggregatedSettings = async (deal?: any) =>
    deal ? { ...settings, ...deal.settings } : settings
  bot.getExchangeInfo = async (pair: string) => ({
    pair,
    baseAsset: { name: 'BTC', minAmount: 0.001, step: 0.001 },
    quoteAsset: { name: 'USDT', minAmount: 5 },
    priceAssetPrecision: 1,
  })
  bot.getUserFee = async () => ({ maker: 0, taker: 0 })
  bot.baseAssetPrecision = async () => 3
  bot.getUsdRate = async () => 1
  bot.getLatestPrice = async () => 150
  bot.getLeverageMultipler = async () => 1
  bot.getCommDeal = async () => 0
  bot.redisSubKeys = async (s: string[]) => s.map((x) => `trade@${x}`)
  bot.getSymbolsToOpenAsapDeals = async () => new Set(['ETHUSDT'])
  bot.checkInRange = async () => true
  bot.openNewDeal = (_b: string, s: string) => w.opened.push(s)
  bot.connectDealCloseIndicators = async (_b: string, s: string) => {
    w.indicators.push(s)
  }
  bot.updateBotDeals = async (_b: string, up: boolean) => {
    w.active += up ? 1 : -1
  }
  bot.db = { readData: async () => ok([{ settings: { strategy: 'LONG' } }]) }
  bot.botEventDb = { createData: () => undefined }

  // --- the venue and the orders table ---
  bot.cancelOrderOnExchange = async (o: any) => {
    const row = rows.get(o.clientOrderId)
    if (w.refuseCancel === o.clientOrderId) {
      w.refused.push(o.clientOrderId)
      return undefined
    }
    w.onCancel?.(row)
    if (LIVE.includes(row.status)) {
      row.status = 'CANCELED'
      row.updateTime = 2
    }
    w.cancelled.push(o.clientOrderId)
    bot.deleteOrder(o.clientOrderId, false)
    bot.setOrder({ ...row }, false)
    return { ...row }
  }
  bot.cancelOrderForRebuild = (o: any) => bot.cancelOrderOnExchange(o)
  let seq = 0
  bot.placeOrders = async (
    _b: string,
    symbol: string,
    dealId: string,
    o: { new: any[] },
  ) => {
    if (bot.allowToPlaceOrders.get(dealId) === false) {
      return
    }
    for (const g of o.new) {
      const row = order(`n${++seq}`, dealId, {
        symbol,
        side: g.side,
        typeOrder: g.type,
        price: `${g.price}`,
        origQty: `${g.qty}`,
        executedQty: '0',
        status: 'NEW',
      })
      w.placed.push(row)
      bot.setOrder({ ...row }, false)
    }
  }
  function order(clientOrderId: string, dealId: string, over: any = {}) {
    const row = {
      clientOrderId,
      dealId,
      botId: BOT,
      userId: USER,
      symbol: SYMBOL,
      status: 'FILLED',
      side: 'BUY',
      typeOrder: TypeOrderEnum.dealStart,
      price: '100',
      origPrice: `${over.price ?? 100}`,
      origQty: '1',
      executedQty: '1',
      updateTime: 1,
      ...over,
    }
    rows.set(clientOrderId, row)
    return row
  }
  bot.ordersDb = {
    readData: async (q: any) =>
      ok(
        [...rows.values()]
          .filter(
            (r) =>
              q.dealId.$in.includes(r.dealId) &&
              q.status.$in.includes(r.status) &&
              q.typeOrder.$in.includes(r.typeOrder),
          )
          .map((r) => ({ ...r })),
      ),
    countData: async (q: any) =>
      ok(
        [...rows.values()].filter(
          (r) =>
            q.dealId.$in.includes(r.dealId) && q.status.$in.includes(r.status),
        ).length,
      ),
    updateData: async (q: any, u: any) => {
      Object.assign(rows.get(q.clientOrderId), u.$set)
      return ok(null)
    },
  }

  // --- deals ---
  const deal = (_id: string, symbol: string, avg: number, over: any = {}) => ({
    _id,
    botId: BOT,
    userId: USER,
    status: DCADealStatusEnum.open,
    strategy: 'LONG',
    symbol: { symbol, baseAsset: 'BTC', quoteAsset: 'USDT' },
    createTime: 1,
    profit: { total: 0, totalUsd: 0 },
    settings: { ...settings, avgPrice: avg },
    levels: { all: 1, complete: 1 },
    initialBalances: { base: 0, quote: avg },
    currentBalances: { base: 1, quote: 0 },
    usage: { current: { base: 0, quote: avg }, max: { base: 0, quote: avg } },
    funds: [],
    pendingAddFunds: [],
    pendingReduceFunds: [],
    reduceFunds: [],
    tpHistory: [],
    lastPrice: 150,
    avgPrice: avg,
    initialPrice: avg,
    flags: [],
    ...over,
  })
  const sources = [
    deal(S1, SYMBOL, 100, opts.source),
    deal(S2, SYMBOL, 200, opts.foreign ? { botId: OTHER_BOT } : {}),
  ]
  const load = (d: any) =>
    bot.setDeal(
      {
        deal: d,
        initialOrders: [],
        currentOrders: [],
        previousOrders: [],
        closeBySl: false,
        notCheckSl: false,
        closeByTp: false,
      },
      false,
    )
  const own = (r: any) => bot.setOrder({ ...r }, false)
  const tp = (dealId: string, price: string, over: any = {}) =>
    order(`tp-${dealId.slice(-2)}`, dealId, {
      typeOrder: TypeOrderEnum.dealTP,
      side: 'SELL',
      status: 'NEW',
      executedQty: '0',
      price,
      ...over,
    })
  const dca = (dealId: string, price: string, over: any = {}) =>
    order(`dca-${dealId.slice(-2)}`, dealId, {
      typeOrder: TypeOrderEnum.dealRegular,
      status: 'NEW',
      executedQty: '0',
      price,
      ...over,
    })
  const all: [any, string][] = [
    [sources[0], '100'],
    [sources[1], '200'],
    [deal(KEPT, 'ETHUSDT', 100), '100'],
    [deal(KEPT_SAME_PAIR, SYMBOL, 100), '100'],
  ]
  for (const [d, price] of all) {
    const over = { botId: d.botId, symbol: d.symbol.symbol }
    const list = [
      order(`bo-${d._id.slice(-2)}`, d._id, { price, ...over }),
      tp(d._id, `${+price * 1.02}`, over),
      dca(d._id, `${+price * 0.9}`, over),
    ]
    if (d.botId === BOT) {
      load(d)
      list.forEach(own)
    }
  }
  bot.dealsDb = {
    readData: async () => ok(sources),
    createData: async (d: any) => {
      w.created = d
      return { status: StatusEnum.ok, data: { ...d, _id: MERGED } }
    },
    updateManyData: async () => ok(null),
    updateData: async (_q: any, u: any) => {
      w.updated.push(u.$set ?? u)
      return ok(null)
    },
    countData: async () => ok(2),
  }
  const closed: string[] = []
  bot.closeDealById = async (_b: string, dealId: string) => {
    closed.push(dealId)
    await bot.cancelAllOrder(0, dealId, true)
    bot.deleteDeal(dealId)
    await bot.updateBotDeals(BOT, false)
  }
  ;(Bot.prototype as any).closeDCADeal = async (
    _u: string,
    botId: string,
    dealId: string,
  ) => {
    if (botId === BOT) {
      return bot.closeDealById(BOT, dealId)
    }
    // Another bot's worker, still busy after the merge's fixed pause.
    setTimeout(() => {
      for (const r of rows.values()) {
        if (r.dealId === dealId && LIVE.includes(r.status)) {
          w.onCancel?.(r)
          r.status = r.status === 'FILLED' ? r.status : 'CANCELED'
          w.cancelled.push(r.clientOrderId)
        }
      }
    }, 2500)
  }
  bot.reloadBot = async (...args: unknown[]) => {
    w.reloads.push(args)
    if (args[1] === false) {
      return
    }
    const book = [...rows.values()].filter(
      (r) => r.botId === BOT && LIVE.includes(r.status),
    )
    await bot.cancelAllOrder()
    for (const r of book) {
      order(`again-${r.clientOrderId}`, r.dealId, {
        ...r,
        clientOrderId: `again-${r.clientOrderId}`,
        status: 'NEW',
      })
    }
  }
  const resting = (dealId: string) =>
    [...rows.values()]
      .filter((r) => r.dealId === dealId && LIVE.includes(r.status))
      .map((r) => r.clientOrderId)
      .sort()
  const mergedTp = () =>
    [...rows.values()].filter(
      (r) =>
        r.dealId === MERGED &&
        r.typeOrder === TypeOrderEnum.dealTP &&
        LIVE.includes(r.status),
    )
  /** §2.1 / the invariant: nothing outside the merge was touched. */
  const othersUntouched = () => {
    expect(resting(KEPT)).to.deep.equal(['dca-d3', 'tp-d3'])
    expect(resting(KEPT_SAME_PAIR)).to.deep.equal(['dca-d4', 'tp-d4'])
    const mine = [S1, S2, MERGED]
    expect(w.placed.filter((r) => !mine.includes(r.dealId))).to.deep.equal([])
  }
  return {
    bot,
    w,
    rows,
    closed,
    resting,
    mergedTp,
    othersUntouched,
    order,
    own,
  }
}

describe('spec 530 — a merge leaves the other deals alone', function () {
  this.timeout(60_000)
  const originalClose = (Bot.prototype as any).closeDCADeal
  before(function () {
    this.timeout(180_000)
    Helper = createDCABotHelper(MainBot as any)
  })
  afterEach(() => {
    ;(Bot.prototype as any).closeDCADeal = originalClose
  })

  it('§2.1 §2.3 the other deals keep their orders, the merged deal gets one full-size take profit', async () => {
    const t = world()
    await t.bot.mergeDeals([S1, S2], { useTp: true })
    t.othersUntouched()
    expect(t.w.reloads, 'no bot reload').to.deep.equal([])
    expect(t.resting(S1)).to.deep.equal([])
    expect(t.resting(S2)).to.deep.equal([])
    const tps = t.mergedTp()
    expect(tps).to.have.length(1)
    expect(+tps[0].origQty).to.equal(2)
    // (100 + 200) / 2, 2% above.
    expect(+tps[0].price).to.equal(153)
    expect(t.w.cancelled.slice().sort()).to.deep.equal([
      'dca-d1',
      'dca-d2',
      'tp-d1',
      'tp-d2',
    ])
  })

  it('§2.3 a followed DCA ladder is placed for the merged deal only', async () => {
    const t = world({
      settings: {
        useDca: true,
        dcaCondition: 'percentage',
        ordersCount: 2,
        activeOrdersCount: 2,
        orderSize: '1',
        step: '2',
        stepScale: '1',
        volumeScale: '1',
        minimumDeviation: '0',
      },
    })
    await t.bot.mergeDeals([S1, S2], { useTp: true, useDca: true })
    t.othersUntouched()
    expect(t.mergedTp()).to.have.length(1)
    const ladder = t.w.placed.filter(
      (r) => r.typeOrder === TypeOrderEnum.dealRegular,
    )
    expect(ladder.map((r) => r.dealId)).to.deep.equal([MERGED, MERGED])
  })

  it('§3.1 §3.5 the fills and the deal count move to the merged deal', async () => {
    const t = world()
    await t.bot.mergeDeals([S1, S2], { useTp: true })
    const held = t.bot
      .getOrdersByStatusAndDealId({ dealId: MERGED, status: 'FILLED' })
      .map((o: any) => [o.clientOrderId, o.typeOrder])
    expect(held).to.have.deep.members([
      ['bo-d1', 'dealStart'],
      ['bo-d2', 'dealStart'],
    ])
    expect(t.bot.getDeal(S1)).to.equal(undefined)
    expect(t.bot.getDeal(MERGED).notCheckSl).to.equal(false)
    expect(t.bot.allowToPlaceOrders.get(MERGED)).to.not.equal(false)
    expect(t.w.active, '-2 sources, +1 merged').to.equal(-1)
  })

  it('§4.4 a source of another bot: its fills are taken over once its orders are off the book', async () => {
    const t = world({ foreign: true })
    let heldAtPlace: string[] | undefined
    const place = t.bot.placeOrders
    t.bot.placeOrders = async (...a: unknown[]) => {
      heldAtPlace ??= t.resting(S2)
      return place(...a)
    }
    await t.bot.mergeDeals([S1, S2], { useTp: true })
    t.othersUntouched()
    expect(t.closed).to.deep.equal([S1])
    expect(heldAtPlace, 'placed after the other bot let go').to.deep.equal([])
    expect(t.bot.getOrderFromMap('bo-d2').dealId).to.equal(MERGED)
    expect(t.mergedTp().map((r) => +r.origQty)).to.deep.equal([2])
  })

  for (const [name, foreign] of [
    ['this bot', false],
    ['another bot', true],
  ] as const) {
    it(`§4.2 a DCA order of ${name} that fills while it is cancelled is in the merged deal`, async () => {
      const t = world({ foreign })
      t.w.onCancel = (r) => {
        if (r.clientOrderId === 'dca-d2') {
          Object.assign(r, {
            status: 'FILLED',
            executedQty: '1',
            updateTime: 2,
          })
        }
      }
      await t.bot.mergeDeals([S1, S2], { useTp: true })
      t.othersUntouched()
      const tps = t.mergedTp()
      expect(tps.map((r) => +r.origQty)).to.deep.equal([3])
      // (100 + 200 + 180) / 3 = 160, 2% above.
      expect(+tps[0].price).to.equal(163.2)
      expect(t.rows.get('dca-d2').dealId).to.equal(MERGED)
    })
  }

  it('§4.2 a DCA order part-filled when cancelled counts for what it bought', async () => {
    const t = world()
    t.w.onCancel = (r) => {
      if (r.clientOrderId === 'dca-d2') {
        r.executedQty = '0.5'
      }
    }
    await t.bot.mergeDeals([S1, S2], { useTp: true })
    expect(t.mergedTp().map((r) => +r.origQty)).to.deep.equal([2.5])
  })

  it('§4.3 what a source take profit had sold is not sold again', async () => {
    const t = world()
    t.w.onCancel = (r) => {
      if (r.clientOrderId === 'tp-d1') {
        r.executedQty = '0.4'
      }
    }
    await t.bot.mergeDeals([S1, S2], { useTp: true })
    t.othersUntouched()
    expect(t.mergedTp().map((r) => +r.origQty)).to.deep.equal([1.6])
  })

  it('§4.1 a take profit the venue will not cancel stops the merge, nothing changes', async () => {
    const t = world()
    t.w.refuseCancel = 'tp-d1'
    const res = await t.bot.mergeDeals([S1, S2], { useTp: true })
    expect(res?.reason ?? '').to.contain('refused to cancel')
    expect(t.w.created).to.equal(null)
    expect(t.closed).to.deep.equal([])
    expect(t.resting(S1)).to.deep.equal(['dca-d1', 'tp-d1'])
    t.othersUntouched()
  })

  it('§2.4 a stopped bot stays stopped and opens nothing', async () => {
    const t = world({
      status: BotStatusEnum.closed,
      settings: { startCondition: StartConditionEnum.asap },
    })
    await t.bot.mergeDeals([S1, S2], { useTp: true })
    expect(t.bot.data.status).to.equal(BotStatusEnum.closed)
    expect(t.w.opened).to.deep.equal([])
    expect(t.mergedTp()).to.have.length(1)
  })

  it('§3.5 a running ASAP bot is offered the slot the merge freed', async () => {
    const t = world({ settings: { startCondition: StartConditionEnum.asap } })
    await t.bot.mergeDeals([S1, S2], { useTp: true })
    expect(t.w.opened).to.deep.equal(['ETHUSDT'])
  })

  it('§3.2 §3.3 a pair new to the bot gets its prices and close indicators', async () => {
    const t = world()
    t.bot.pairs = new Set(['ETHUSDT'])
    Object.defineProperty(t.bot, 'pairs', {
      value: new Set(['ETHUSDT']),
      configurable: true,
    })
    await t.bot.mergeDeals([S1, S2], { useTp: true })
    expect(t.w.subscribed).to.deep.equal([`trade@${SYMBOL}`])
    expect(t.w.indicators).to.deep.equal([SYMBOL])
  })

  it('§3.4 the stop-loss checks and the close timer are armed for the merged deal', async () => {
    const t = world()
    const armed: unknown[] = []
    t.bot.checkDealSlMethods = async (d: any) => {
      armed.push(['sl', d.deal._id])
    }
    t.bot.setCloseByTimer = async (d: any) => {
      armed.push(['timer', d._id])
    }
    await t.bot.mergeDeals([S1, S2], { useTp: true })
    expect(armed).to.deep.include(['sl', MERGED])
    expect(armed).to.deep.include(['timer', MERGED])
  })

  it('§4.6 a request still waiting on a source moves to the merged deal and is sent again', async () => {
    const add = {
      id: 'f1',
      qty: '1',
      useLimitPrice: true,
      limitPrice: '90',
      asset: 'base',
      type: 'fixed',
    }
    const t = world({ source: { pendingAddFunds: [add] } })
    const resent: any[] = []
    t.bot.resendPendingFunds = async (d: any) => {
      resent.push([d.deal._id, d.deal.pendingAddFunds])
    }
    await t.bot.mergeDeals([S1, S2], { useTp: true })
    expect(resent).to.deep.equal([[MERGED, [add]]])
  })

  it('§4.7 when the scoped work fails the bot reloads with its orders kept', async () => {
    const t = world()
    t.bot.connectDealCloseIndicators = async () => {
      throw new Error('no indicators')
    }
    await t.bot.mergeDeals([S1, S2], { useTp: true })
    t.othersUntouched()
    expect(t.w.reloads).to.deep.equal([[BOT, false]])
    expect(t.bot.allowToPlaceOrders.get(MERGED)).to.not.equal(false)
  })

  it('§4.8 a bot not running here is started by a reload that keeps its orders', async () => {
    const t = world()
    t.bot.loadingComplete = false
    await t.bot.mergeDeals([S1, S2], { useTp: true })
    expect(t.w.reloads).to.deep.equal([[BOT, false]])
    t.othersUntouched()
  })

  it('§4.9 cancelling a filed reduce re-sizes that deal without a reload', async () => {
    const t = world()
    const reduce = { id: 'r1', qty: '0.5' }
    t.bot.getDeal(KEPT).deal.pendingReduceFunds = [reduce]
    t.own(
      t.order('red-d3', KEPT, {
        symbol: 'ETHUSDT',
        typeOrder: TypeOrderEnum.dealTP,
        side: 'SELL',
        status: 'NEW',
        executedQty: '0',
        origQty: '0.5',
        price: '120',
        reduceFundsId: 'r1',
      }),
    )
    await t.bot.cancelPendingAddFundsDealOrder(BOT, KEPT, 'r1')
    expect(t.w.reloads).to.deep.equal([])
    expect(t.resting(KEPT_SAME_PAIR)).to.deep.equal(['dca-d4', 'tp-d4'])
    const tps = [...t.rows.values()].filter(
      (r) =>
        r.dealId === KEPT && r.typeOrder === 'dealTP' && r.status === 'NEW',
    )
    expect(tps.map((r) => +r.origQty)).to.deep.equal([1])
  })
})
