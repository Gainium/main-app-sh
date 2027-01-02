process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec
 * `378.restart-restores-a-take-profit-edit-from-an-old-snapshot`.
 *
 * Part 1 drives the REAL DCA `loadOrders` (cold-restart branch) over a Redis
 * snapshot written before a take-profit edit and a Mongo deal written after it.
 * Harness shape from `coldRestartDealSnapshot.spec.ts` (spec 151).
 *
 * Part 2 drives the REAL `sendTpAtFreeBalance` (adaptive close) over a minimal
 * base class, harness shape from `dca/adaptiveRestingTp.harness.spec.ts`.
 *
 * Fixture ids are synthetic — this file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../utils/math'
import {
  ExchangeEnum,
  OrderSideEnum,
  StatusEnum,
  TypeOrderEnum,
} from '../../types'
import { dcaTpSnapshotStale, dcaTpRestartFilter } from './dca/tpSnapshotStale'

const BOT_ID = '000000000000000000000b78'
/** Its take profit was edited after the snapshot was written. */
const EDITED = '000000000000000000000d78'
/** Untouched since the snapshot. */
const QUIET = '000000000000000000000d79'
const SYMBOL = 'ETH-USDC'

const deal = (
  _id: string,
  tpPerc: string,
  changed: boolean,
  complete: number,
) =>
  ({
    _id,
    botId: BOT_ID,
    status: 'open',
    symbol: { symbol: SYMBOL, baseAsset: 'ETH', quoteAsset: 'USDC' },
    settings: {
      avgPrice: 1895,
      tpPerc,
      useTp: true,
      useMultiTp: false,
      multiTp: [],
      changed,
      changedKeys: changed ? ['tpPerc'] : [],
    },
    initialPrice: 1895,
    lastPrice: 1895,
    avgPrice: 1895,
    currentBalances: { base: 0, quote: 0 },
    profit: { total: 0, totalUsd: 0 },
    // Marks which copy a test ended up with: the snapshot's says 1.
    levels: { all: 10, complete },
  }) as any

const full = (d: any) => ({
  deal: d,
  initialOrders: [],
  currentOrders: [],
  previousOrders: [],
})

const matchesCond = (row: any, cond: any): boolean =>
  Object.entries(cond).every(([k, v]: [string, any]) => {
    if (k === '_id') {
      if (v?.$nin) return !v.$nin.map(String).includes(`${row._id}`)
      if (v?.$in) return v.$in.map(String).includes(`${row._id}`)
      return `${row._id}` === `${v}`
    }
    if (k === 'settings.changed') return row.settings?.changed === v
    if (k === '$or') return v.some((c: any) => matchesCond(row, c))
    if (k === 'botId') return row.botId === v
    if (k === 'status') return !v?.$in || v.$in.includes(row.status)
    return true
  })

let Helper: any

const buildRestart = (opts: { snapshot: any[]; dbDeals: any[] }) => {
  const raised = {
    loadOrderKeys: [] as string[][],
    fromDb: [] as string[][],
    dealQueries: [] as any[],
    logs: [] as string[],
  }
  class TestBot extends (Helper as any) {
    raised = raised
    botId = BOT_ID
    userId = '000000000000000000000a78'
    combo = false
    loadingComplete = true
    serviceRestart = true
    secondRestart = false
    pairs = new Set([SYMBOL])
    data: any = {
      settings: { name: 'bot', pair: [SYMBOL], tpPerc: '15' },
      status: 'open',
      exchange: 'paperOkx',
      flags: [],
      paperContext: true,
    }
    orders = new Map<string, any>()
    dealsDb = {
      readData: async (q: any) => {
        raised.dealQueries.push(q)
        const result = opts.dbDeals
          .filter((d) => matchesCond(d, q))
          .map((d) => JSON.parse(JSON.stringify(d)))
        return { status: StatusEnum.ok, data: { result } }
      },
      countData: async () => ({
        status: StatusEnum.ok,
        data: { result: opts.dbDeals.length },
      }),
    }
    ordersDb = {
      readData: async (_q: any, _f?: any, _o?: any, isArray?: boolean) => ({
        status: StatusEnum.ok,
        data: { result: isArray ? [] : null },
      }),
    }
    async getFromRedis(key: string) {
      return key === 'deals' ? JSON.parse(JSON.stringify(opts.snapshot)) : null
    }
    async _loadOrders(_q: any, _f: boolean, keys: string[], fromDb: string[]) {
      raised.loadOrderKeys.push([...keys].sort())
      raised.fromDb.push([...(fromDb ?? [])].sort())
      return []
    }
    setOrder(o: any) {
      this.orders.set(o.clientOrderId, o)
    }
    setOrdersToRedis() {}
    setDealToRedis() {}
    scheduleDcaIndicatorSync() {}
    async baseAssetPrecision() {
      return 4
    }
    async createInitialDealOrders() {
      return []
    }
    async createCurrentDealOrders() {
      return []
    }
    async getCommDeal() {
      return 0
    }
    async getExchangeInfo() {
      return { priceAssetPrecision: 2 }
    }
    async getUserFee() {
      return { maker: 0, taker: 0 }
    }
    get futures() {
      return false
    }
    shouldProceed() {
      return true
    }
    emit() {
      return true
    }
    handleLog(m: string) {
      raised.logs.push(m)
    }
    handleWarn(m: string) {
      raised.logs.push(m)
    }
    handleDebug() {}
    handleErrors(m: string) {
      raised.logs.push(m)
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  return new (TestBot as any)()
}

describe('a restart after a take-profit edit (spec 378)', () => {
  before(function () {
    // One ts-node compile of the DCA mixin and everything under it.
    this.timeout(240000)
    Helper = createRequire(__filename)('./dcaHelper').default()
  })

  describe('§1 the stored deal wins over an older snapshot', () => {
    it('§1.1 a deal whose take profit was edited after the snapshot loads from Mongo, orders included', async () => {
      const bot = buildRestart({
        snapshot: [full(deal(EDITED, '15', true, 1))],
        dbDeals: [deal(EDITED, '20', true, 2)],
      })
      await bot.loadOrders()
      expect(bot.getDeal(EDITED).deal.settings.tpPerc).to.equal('20')
      expect(bot.getDeal(EDITED).deal.levels.complete).to.equal(2)
      expect(bot.raised.fromDb).to.deep.equal([[EDITED]])
      expect(bot.raised.logs.join('\n')).to.contain(
        'take profit settings changed after the snapshot (tpPerc)',
      )
    })

    it('§1.2 an edit back to the bot value (changed is false in Mongo) is still found', async () => {
      const bot = buildRestart({
        snapshot: [full(deal(EDITED, '20', true, 1))],
        dbDeals: [deal(EDITED, '15', false, 2)],
      })
      await bot.loadOrders()
      expect(bot.getDeal(EDITED).deal.settings.tpPerc).to.equal('15')
      expect(bot.raised.fromDb).to.deep.equal([[EDITED]])
    })

    it('§1.3 a snapshot that already holds the edit is kept', async () => {
      const bot = buildRestart({
        snapshot: [full(deal(EDITED, '20', true, 1))],
        dbDeals: [deal(EDITED, '20', true, 2)],
      })
      await bot.loadOrders()
      expect(bot.getDeal(EDITED).deal.levels.complete).to.equal(1)
      expect(bot.raised.fromDb).to.deep.equal([[]])
    })

    it('§1.4 a deal on the bot settings is never read again', async () => {
      const bot = buildRestart({
        snapshot: [full(deal(QUIET, '15', false, 1))],
        dbDeals: [deal(QUIET, '15', false, 2)],
      })
      await bot.loadOrders()
      expect(bot.getDeal(QUIET).deal.levels.complete).to.equal(1)
      expect(bot.raised.fromDb).to.deep.equal([[]])
      const q = bot.raised.dealQueries.filter(
        (d: any) => !d.status?.$in?.includes('closed'),
      )
      expect(q).to.have.length(1)
      expect(q[0].$or).to.deep.equal([
        { _id: { $nin: [QUIET] } },
        { 'settings.changed': true },
        // Spec 644: only a deal with more added funds than the snapshot.
        { _id: QUIET, 'funds.0': { $exists: true } },
      ])
    })
  })

  describe('§1.5 the comparison', () => {
    it('ignores the database _id of a multi-TP row and empty vs absent', () => {
      const snap = {
        settings: {
          tpPerc: '2',
          useMultiTp: true,
          multiTp: [{ target: '2', amount: '50', uuid: 'u1' }],
          fixedTpPrice: '',
        },
      }
      const stored = {
        settings: {
          tpPerc: '2',
          useMultiTp: true,
          multiTp: [
            { _id: 'row-1', target: '2', amount: '50', uuid: 'u1' },
          ],
        },
      }
      expect(dcaTpSnapshotStale(snap, stored)).to.equal(null)
    })

    it('names every take-profit setting that differs', () => {
      expect(
        dcaTpSnapshotStale(
          { settings: { tpPerc: '15', fixedTpPrice: '2000' } },
          { settings: { tpPerc: '20' } },
        ),
      ).to.equal(
        'take profit settings changed after the snapshot (tpPerc, fixedTpPrice)',
      )
    })

    it('looks up the restored deals whose snapshot was edited', () => {
      expect(
        dcaTpRestartFilter([
          { _id: EDITED, settings: { changed: true } },
          { _id: QUIET, settings: { changed: false } },
        ]),
      ).to.deep.equal([
        { 'settings.changed': true },
        { _id: { $in: [EDITED] } },
      ])
    })
  })

  describe('§2 adaptive close never adds a second take profit', () => {
    const ED: any = {
      pair: SYMBOL,
      priceAssetPrecision: 2,
      baseAsset: { name: 'ETH', minAmount: 0.0001 },
      quoteAsset: { name: 'USDC', minAmount: 1 },
    }
    class FakeBase {
      math = new MathHelper()
      botId = BOT_ID
      userId = '000000000000000000000a78'
      futures = false
      combo = false
      isLong = true
      orders = new Map()
      data: any = {
        settings: { pair: [SYMBOL], adaptiveClose: true },
        exchange: ExchangeEnum.okx,
        exchangeUUID: 'uuid-78',
      }
      constructor(..._a: any[]) {}
    }
    /** The take profit the user set, holding the deal's base. */
    const RESTING = {
      clientOrderId: 'D-TP-resting000078',
      dealId: EDITED,
      typeOrder: TypeOrderEnum.dealTP,
      status: 'NEW',
      side: 'SELL',
      price: '2273.91',
      origQty: '0.2772',
    }
    const TP = {
      qty: 0.2772,
      price: 2179.16,
      side: OrderSideEnum.sell,
      type: TypeOrderEnum.dealTP,
      newClientOrderId: 'D-TP-stale0000078',
    }
    const opts: any = { dealId: EDITED, type: 'LIMIT' }
    let Adaptive: any

    const build = (o: { resting: any[]; useMultiTp?: boolean }) => {
      class TestBot extends Adaptive {
        sent: any[] = []
        logs: string[] = []
        handleLog(m: string) {
          this.logs.push(m)
        }
        handleDebug() {}
        async checkAssets() {
          return new Map([
            ['ETH', { free: 0.0011, locked: 0.2772 }],
            ['USDC', { free: 0, locked: 0 }],
          ])
        }
        async baseAssetPrecision() {
          return 4
        }
        async getAggregatedSettings() {
          return { useMultiTp: !!o.useMultiTp }
        }
        getOrdersByStatusAndDealId(q: any) {
          return o.resting.filter(
            (r) => r.dealId === q.dealId && q.status.includes(r.status),
          )
        }
        getPendingReduceFunds() {
          return { base: 0, quote: 0 }
        }
        async sendGridToExchange(order: any, options: any) {
          this.sent.push({ order, options })
          return { ...order, status: 'NEW' }
        }
      }
      const bot: any = new TestBot()
      const d: any = {
        deal: {
          _id: EDITED,
          size: 0.2772,
          tpHistory: [],
          settings: { useMultiTp: !!o.useMultiTp },
        },
      }
      return { bot, d }
    }

    before(function () {
      this.timeout(240000)
      Adaptive = createRequire(__filename)('./dcaHelper').default(
        FakeBase as any,
      )
    })

    it('§2.1 a refused take profit is not shrunk next to the take profit already resting', async () => {
      const { bot, d } = build({ resting: [RESTING] })
      const res = await bot.sendTpAtFreeBalance(d, TP, opts, ED)
      expect(res).to.equal(undefined)
      expect(bot.sent).to.deep.equal([])
      expect(bot.logs.join('\n')).to.contain(RESTING.clientOrderId)
    })

    it('§2.2 with no other take profit resting it still places at the free balance', async () => {
      const { bot, d } = build({ resting: [] })
      await bot.sendTpAtFreeBalance(d, TP, opts, ED)
      expect(bot.sent).to.have.length(1)
      expect(bot.sent[0].order.qty).to.equal(0.0011)
    })

    it('§2.3 a multi-TP deal still places a level next to its other levels', async () => {
      const { bot, d } = build({ resting: [RESTING], useMultiTp: true })
      await bot.sendTpAtFreeBalance(d, TP, opts, ED)
      expect(bot.sent).to.have.length(1)
    })

    it('§2.4 the order being placed is not its own sibling', async () => {
      const { bot, d } = build({
        resting: [{ ...RESTING, clientOrderId: TP.newClientOrderId }],
      })
      await bot.sendTpAtFreeBalance(d, TP, opts, ED)
      expect(bot.sent).to.have.length(1)
    })
  })
})
