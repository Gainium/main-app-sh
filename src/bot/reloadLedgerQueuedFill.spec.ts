process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec
 * `402.reload-ledger-rebuild-double-counts-queued-entry-fill`.
 *
 * Drives the REAL `restoreWork`, `updateDealBalances` and `updateDeal` over
 * the entry rows of a binanceUsdm short deal recorded in prod (spec §2). The
 * reload's order check writes the 1051 DCA order FILLED and leaves its
 * booking queued, as `processFilledOrder` does; the booking runs after the
 * rebuild. Every other method is a no-op, so nothing reaches a venue or a DB.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { ExchangeEnum } from '../../types'
import { MathHelper } from '../utils/math'
import { createRequire } from 'module'

const DEAL_ID = 'aaaaaaaaaaaaaaaaaaaa0402'
const BOT_ID = 'bbbbbbbbbbbbbbbbbbbb0402'

const row = (
  clientOrderId: string,
  typeOrder: string,
  price: string,
  qty: string,
) => ({
  clientOrderId,
  botId: BOT_ID,
  dealId: DEAL_ID,
  symbol: 'WOOUSDT',
  side: 'SELL',
  type: 'LIMIT',
  typeOrder,
  status: 'FILLED',
  price,
  origPrice: price,
  origQty: qty,
  executedQty: qty,
  updateTime: 1797000000000,
})

const BO = row('D-BO-K6Lz', 'dealStart', '0.01139', '526')
const JDEM = row('D-RO-JdEM', 'dealRegular', '0.01142', '1051')
const TDWY = row('D-RO-tdwy', 'dealRegular', '0.01145', '2096')
const ENTRIES = 526 + 1051 + 2096

const KEEP = new Set(['restoreWork', 'updateDealBalances', 'updateDeal'])

let Helper: any

const makeBot = (opts: { queueJdem: boolean }) => {
  const initialOrders = [
    { side: 'SELL', type: 'dealRegular', qty: 1051, price: 0.01142 },
    { side: 'SELL', type: 'dealRegular', qty: 2096, price: 0.01145 },
  ]
  const deal: any = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: 'open',
    strategy: 'SHORT',
    settings: {},
    symbol: { symbol: 'WOOUSDT', baseAsset: 'WOO', quoteAsset: 'USDT' },
    lastPrice: 0.01145,
    tpHistory: [],
    funds: [],
    reduceFunds: [],
    pendingAddFunds: [],
    levels: { all: 3, complete: 2 },
    profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    initialBalances: { base: 0, quote: 0 },
    currentBalances: { base: 0, quote: 0 },
  }
  const full = { deal, initialOrders, currentOrders: [], previousOrders: [] }
  // Before the reload JdEM's row is still NEW; tdwy is already booked.
  const rows: any[] = [BO, TDWY, opts.queueJdem ? { ...JDEM, status: 'NEW' } : JDEM]
  let release: () => void = () => undefined
  const gate = new Promise<void>((r) => (release = r))
  let queued: Promise<unknown> = Promise.resolve()

  const bot: any = Object.create(Helper.prototype)
  // Stub every method except the three under test.
  let proto = Helper.prototype
  while (proto && proto !== Object.prototype) {
    for (const k of Object.getOwnPropertyNames(proto)) {
      if (k === 'constructor' || KEEP.has(k) || k in Object.getOwnPropertyDescriptors(bot)) continue
      const d = Object.getOwnPropertyDescriptor(proto, k)
      if (d && typeof d.value === 'function') bot[k] = () => undefined
    }
    proto = Object.getPrototypeOf(proto)
  }
  Object.assign(bot, {
    math: new MathHelper(),
    botId: BOT_ID,
    combo: false,
    futures: true,
    coinm: false,
    hedge: false,
    // Set by `reloadBot` on a keep-orders reload.
    serviceRestart: true,
    secondRestart: true,
    keepOrders: true,
    orders: new Map(),
    pendingClose: new Set(),
    ordersInBetweenUpdates: new Set<string>(),
    dealUpdateOrders: new Map([[DEAL_ID, new Set([BO.clientOrderId, TDWY.clientOrderId])]]),
    processedFilled: new Map(),
    data: { exchange: ExchangeEnum.binanceUsdm, settings: {}, flags: [] },
    startMethod: () => '1',
    endMethod: () => undefined,
    handleLog: () => undefined,
    handleDebug: () => undefined,
    handleWarn: () => undefined,
    handleErrors: () => undefined,
    getAggregatedSettings: async () => ({ type: 'regular' }),
    getAvgPrice: async () => ({ avg: 0.01144, display: 0.01144 }),
    saveDeal: async () => undefined,
    findDiff: () => ({ new: [], cancel: [] }),
    getSymbolsToOpenAsapDeals: async () => [],
    resumeCloseSweeps: async () => undefined,
    retireFinishedDealUnplacedOrders: async () => undefined,
    getOpenDeals: () => [full],
    getDeal: (id: string) => (id === DEAL_ID ? full : undefined),
    findBaseOrderByDeal: () => BO,
    getPendingAddFunds: () => ({ base: 0, quote: 0 }),
    fundsHeldOffset: () => ({ base: 0, quote: 0 }),
    queuedEntryFills: () => ({ orders: [], base: 0, quote: 0 }),
    getOrdersByStatusAndDealId: ({ status }: any) => {
      const wanted = [status ?? []].flat()
      return rows.filter((o) => !wanted.length || wanted.includes(o.status))
    },
    // The reload's order check: the venue reports JdEM FILLED. As in
    // `processFilledOrder`, the row is written, the order is marked between
    // updates, and its booking is queued, not awaited (spec §1.2).
    checkOrders: async () => {
      if (!opts.queueJdem) return
      rows[2] = JDEM
      bot.ordersInBetweenUpdates.add(JDEM.clientOrderId)
      queued = gate.then(() => bot.updateDeal(BOT_ID, JDEM))
    },
  })
  Object.defineProperty(bot, 'isLong', { get: () => false })
  // Pre-reload ledger: built from the booked rows (BO + tdwy).
  const sellInitial = initialOrders.reduce((a, o) => a + o.qty, 0) + 526
  deal.initialBalances = { base: sellInitial, quote: 0 }
  deal.currentBalances = {
    base: sellInitial - 526 - (opts.queueJdem ? 2096 : 2096 + 1051),
    quote: 526 * 0.01139 + 2096 * 0.01145 + (opts.queueJdem ? 0 : 1051 * 0.01142),
  }
  const settle = async () => {
    release()
    await queued
  }
  // `restoreWork` replaces `full.deal` with a copy; read the live one.
  return { bot, full, settle }
}

const held = ({ deal }: any) =>
  Math.round((deal.initialBalances.base - deal.currentBalances.base) * 1e6) / 1e6

describe('reload ledger rebuild vs a queued entry fill (spec 402)', () => {
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('./dcaHelper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  it('§4.1 the deal holds each entry once after the queued booking runs', async () => {
    const { bot, full, settle } = makeBot({ queueJdem: true })
    await bot.restoreWork()
    await settle()
    expect(held(full)).to.equal(ENTRIES)
  })

  it('§4.2 with nothing queued, the rebuild counts every filled row', async () => {
    const { bot, full, settle } = makeBot({ queueJdem: false })
    full.deal.currentBalances = { base: 0, quote: 0 }
    await bot.restoreWork()
    await settle()
    expect(held(full)).to.equal(ENTRIES)
  })
})
