process.env.NODE_ENV = 'testing'

/**
 * Spec 330 — the bot list's computed live unrealized P&L sort key. No
 * database or market: rows, deals and prices are fakes.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { StatusEnum } from '../../types'
import {
  inIdOrder,
  isLiveUnrealizedSort,
  LIVE_UNREALIZED_SORT_FIELD,
  orderByLiveUnrealized,
  pageByLiveUnrealized,
  sumLiveUnrealizedByBot,
  type LiveUnrealizedDeal,
} from './botListLiveUnrealized'
import { computeDealUnrealizedNet } from './dealUnrealizedPnl'
import { dashboardPnlInput, type MarketInputs } from './liveMarket'

const ok = <T>(rows: T[]) => ({
  status: StatusEnum.ok,
  reason: null,
  data: { result: rows },
})

/** A long spot DCA deal holding `qty` BTC bought at `avg` (USDT quote). */
const deal = (
  botId: string,
  qty: number,
  avg: number,
  extra: Partial<LiveUnrealizedDeal> = {},
): LiveUnrealizedDeal => ({
  botId,
  exchange: 'binance',
  exchangeUUID: 'u1',
  strategy: 'long',
  symbol: { symbol: 'BTCUSDT', baseAsset: 'BTC', quoteAsset: 'USDT' },
  avgPrice: avg,
  settings: {},
  initialBalances: { base: 0, quote: qty * avg },
  currentBalances: { base: qty, quote: 0 },
  usage: {
    current: { base: qty, quote: qty * avg },
    max: { base: qty, quote: qty * avg },
  },
  profit: { total: 0, pureBase: 0, pureQuote: 0 },
  ...extra,
})

const market = (price: number | undefined): MarketInputs => ({
  price: () => price,
  usdRate: () => 1,
  fee: () => 0.001,
})

describe('spec 330 — bot list live unrealized P&L sort', () => {
  it('recognises only the virtual sort field', () => {
    expect(
      isLiveUnrealizedSort({
        sortModel: [{ field: LIVE_UNREALIZED_SORT_FIELD, sort: 'asc' }],
      }),
    ).to.equal(true)
    expect(
      isLiveUnrealizedSort({
        sortModel: [{ field: 'unrealizedProfit', sort: 'asc' }],
      }),
    ).to.equal(false)
    expect(isLiveUnrealizedSort({})).to.equal(false)
  })

  it('sums the canonical per-deal uPnL (the row number) per bot', () => {
    const deals = [deal('a', 1, 100), deal('a', 2, 110), deal('b', 1, 90)]
    const m = market(100)
    const sums = sumLiveUnrealizedByBot(deals, m, false)
    const one = (d: LiveUnrealizedDeal) =>
      computeDealUnrealizedNet(dashboardPnlInput(d), 100, 1, 0.001, false)!
        .unrealizedUsd
    expect(sums.get('a')).to.be.closeTo(one(deals[0]) + one(deals[1]), 1e-9)
    expect(sums.get('b')).to.be.closeTo(one(deals[2]), 1e-9)
    // fee-inclusive: a deal bought at the current price is slightly negative
    expect(one(deals[0])).to.be.lessThan(0)
  })

  it('never falls back to a stored value: an unpriced deal adds nothing', () => {
    const stale = deal('a', 1, 100, {
      stats: { unrealizedProfitNet: -9999, unrealizedPercentNet: -50 },
    })
    expect(sumLiveUnrealizedByBot([stale], market(undefined), false).size).to.equal(0)
    expect(sumLiveUnrealizedByBot([stale], null, false).size).to.equal(0)
  })

  it("orders with the list contract's inverted direction; no deals = 0", () => {
    const sums = new Map([
      ['a', -50],
      ['b', 20],
      ['c', -200],
    ])
    // 'desc' on the wire = ascending = most negative first
    expect(orderByLiveUnrealized(['a', 'b', 'c', 'd'], sums, 'desc')).to.deep.equal(
      ['c', 'a', 'd', 'b'],
    )
    expect(orderByLiveUnrealized(['a', 'b', 'c', 'd'], sums, 'asc')).to.deep.equal(
      ['b', 'd', 'a', 'c'],
    )
  })

  it('a hedge row is the sum of its legs', () => {
    const sums = new Map([
      ['l1', -10],
      ['s1', -15],
      ['l2', -30],
      ['s2', 20],
    ])
    const legs = new Map([
      ['h1', ['l1', 's1']],
      ['h2', ['l2', 's2']],
    ])
    expect(orderByLiveUnrealized(['h1', 'h2'], sums, 'desc', legs)).to.deep.equal([
      'h1',
      'h2',
    ])
  })

  it('pages the ordered ids, returns the server total, reads deals by userId+status', async () => {
    const dealReads: object[] = []
    const res = await pageByLiveUnrealized({
      userId: 'u',
      search: { userId: 'u' },
      rows: {
        readData: async () =>
          ok(['a', 'b', 'c', 'd', 'e'].map((_id) => ({ _id }))),
      },
      deals: {
        readData: async (filter: object) => {
          dealReads.push(filter)
          return ok([
            deal('a', 1, 120), // -20ish
            deal('c', 1, 150), // -50ish
            deal('e', 1, 80), // +20ish
            deal('zz', 1, 500), // not a listed bot: ignored
          ])
        },
      },
      combo: false,
      sort: 'desc',
      skip: 0,
      limit: 2,
      market: async () => market(100),
    })
    expect(res).to.deep.equal({ ok: true, ids: ['c', 'a'], total: 5 })
    expect(dealReads).to.deep.equal([
      { userId: 'u', status: 'open', isDeleted: { $ne: true } },
    ])
    const page2 = await pageByLiveUnrealized({
      userId: 'u',
      search: {},
      rows: {
        readData: async () =>
          ok(['a', 'b', 'c', 'd', 'e'].map((_id) => ({ _id }))),
      },
      deals: {
        readData: async () =>
          ok([deal('a', 1, 120), deal('c', 1, 150), deal('e', 1, 80)]),
      },
      combo: false,
      sort: 'desc',
      skip: 2,
      limit: 2,
      market: async () => market(100),
    })
    // b and d have no open deals (0), tie broken by id
    expect(page2).to.deep.equal({ ok: true, ids: ['b', 'd'], total: 5 })
  })

  it('a failed read is reported, not an empty list', async () => {
    const res = await pageByLiveUnrealized({
      userId: 'u',
      search: {},
      rows: { readData: async () => ok([{ _id: 'a' }]) },
      deals: {
        readData: async () => ({
          status: StatusEnum.notok,
          reason: 'boom',
          data: null,
        }),
      },
      combo: false,
      limit: 10,
      market: async () => market(100),
    })
    expect(res).to.deep.equal({ ok: false, reason: 'boom' })
  })

  it('inIdOrder restores the page order', () => {
    expect(
      inIdOrder([{ _id: 'b' }, { _id: 'a' }, { _id: 'c' }], ['c', 'a', 'b']).map(
        (r) => r._id,
      ),
    ).to.deep.equal(['c', 'a', 'b'])
  })
})
