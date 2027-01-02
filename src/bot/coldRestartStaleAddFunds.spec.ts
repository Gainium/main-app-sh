process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec `644.a-restart-keeps-funds-added-to-a-deal`.
 *
 * A cold restart over a Redis snapshot written before funds were booked on a
 * deal, and a Mongo deal that holds them. The order row of the added funds is
 * in the snapshot (cancelled, part-filled) and missing from Mongo.
 *
 * Drives the REAL DCA `loadOrders`, `_loadOrders`, order builders,
 * `restoreWork` and `checkOrders`. Everything that reaches a venue is recorded.
 * Ids and amounts are synthetic: this file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { computeDealUnrealizedNet } from './dealUnrealizedPnl'
import {
  BOT_ID,
  DEAL_ID,
  ENTRIES,
  F,
  FUND,
  FUND_ROW,
  NEW_BASE,
  NEW_QUOTE,
  STALE,
  STORED,
  bookUntouched,
  full,
  holdsTheFunds,
  loadHelper,
  restart,
  tpRow,
} from './coldRestartAddFunds.harness'

/** Name, row, on Hyperliquid, asked about at start. */
const TP_STATES: [string, any, boolean, boolean][] = [
  ['no longer polled', tpRow('Order not found'), false, false],
  ['polled and open on the venue', tpRow('unknownOid'), true, true],
  ['never quarantined', tpRow(), false, true],
]

describe('a restart keeps funds added to a deal (spec 644)', () => {
  before(function () {
    this.timeout(240000)
    loadHelper()
  })

  for (const [name, tp, hyperliquid, polled] of TP_STATES) {
    const world = () => ({
      snapshotDeals: [full(STALE)],
      snapshotOrders: [...ENTRIES, FUND_ROW, tp],
      dbDeals: [STORED],
      dbOrders: [...ENTRIES, tp],
      hyperliquid,
    })

    describe(`take profit ${name}`, () => {
      it('§1.1 the deal holds the added funds after the restart', async () => {
        const { deal, seen } = await restart(world())
        holdsTheFunds(deal)
        expect(seen.logs.join('\n')).to.contain(
          'funds were added after the snapshot',
        )
      })

      it('§1.2 no order is placed, cancelled or resized, and no funds are sent again', async () => {
        const { seen, bot } = await restart(world())
        bookUntouched(seen)
        // The start-up check did run: it asks about a take profit it still polls.
        expect(seen.asked.includes('D-TP-old')).to.equal(polled)
        const resting = bot.allOrders.filter((r: any) => r.status === 'NEW')
        expect(
          resting.map((r: any) => [r.clientOrderId, r.price, r.origQty]),
        ).to.deep.equal([['D-TP-old', `${F.tp.price}`, `${F.tp.qty}`]])
      })

      it('§1.3 a second restart neither drops nor books them again', async () => {
        const first = await restart(world())
        const second = await restart({
          ...world(),
          snapshotDeals: first.seen.dealSnapshot,
          snapshotOrders: first.seen.orderSnapshot,
        })
        holdsTheFunds(second.deal)
        bookUntouched(second.seen)
        expect(second.seen.logs.join('\n')).not.to.contain('is older than DB')
      })

      it('§1.5 balances rebuilt from the orders later still hold them', async () => {
        const first = await restart(world())
        const second = await restart({
          ...world(),
          snapshotDeals: first.seen.dealSnapshot,
          snapshotOrders: first.seen.orderSnapshot,
        })
        for (const { bot } of [first, second]) {
          const live = bot.getDeal(DEAL_ID)
          await bot.updateDealBalances(live, true)
          holdsTheFunds(live.deal)
        }
      })
    })
  }

  it('§1.5 a row the database has as well is loaded once', async () => {
    const { bot } = await restart({
      snapshotDeals: [full(STALE)],
      snapshotOrders: [...ENTRIES, FUND_ROW, tpRow('Order not found')],
      dbDeals: [STORED],
      dbOrders: [...ENTRIES, FUND_ROW, tpRow('Order not found')],
    })
    const live = bot.getDeal(DEAL_ID)
    await bot.updateDealBalances(live, true)
    holdsTheFunds(live.deal)
  })

  it('§1.2 control: the recorders see a placement and funds sent again', async () => {
    const tp = tpRow()
    const { bot, seen } = await restart({
      snapshotDeals: [full(STALE)],
      snapshotOrders: [...ENTRIES, FUND_ROW, tp],
      // No stored copy with the funds: the old request is still pending.
      dbDeals: [STALE],
      dbOrders: [...ENTRIES, tp],
    })
    bookUntouched(seen)
    await bot.resendPendingFunds(bot.getDeal(DEAL_ID))
    expect(seen.addFunds).to.have.length(1)
    bot.allOrders
      .filter((r: any) => r.clientOrderId === 'D-TP-old')
      .forEach((r: any) => bot.deleteOrder(r.clientOrderId))
    bot.getDeal(DEAL_ID).currentOrders = [
      { type: 'dealTP', side: 'SELL', price: F.tp.price, qty: F.tp.qty },
    ]
    await bot.placeMissingGridTps(BOT_ID, DEAL_ID, new Set())
    expect(seen.placed).to.have.length(1)
  })

  it('§1.1 the unrealized result is that of the whole position', async () => {
    const { deal } = await restart({
      snapshotDeals: [full(STALE)],
      snapshotOrders: [...ENTRIES, FUND_ROW, tpRow('Order not found')],
      dbDeals: [STORED],
      dbOrders: [...ENTRIES, tpRow('Order not found')],
    })
    const price = 0.3
    const net = computeDealUnrealizedNet(deal, price, 1, 0, false)
    expect(net?.unrealizedUsd).to.be.closeTo(NEW_BASE * price - NEW_QUOTE, 1e-6)
    expect(net?.valueUsd).to.be.closeTo(NEW_BASE * price, 1e-6)
  })

  it('§1.4 a snapshot with funds the database has not stored yet is kept', async () => {
    const { deal, seen } = await restart({
      snapshotDeals: [full(STORED)],
      snapshotOrders: [...ENTRIES, FUND_ROW, tpRow('Order not found')],
      dbDeals: [STALE],
      dbOrders: [...ENTRIES, FUND_ROW, tpRow('Order not found')],
    })
    holdsTheFunds(deal)
    bookUntouched(seen)
    expect(seen.logs.join('\n')).not.to.contain('is older than DB')
  })

  it('§1.4 a snapshot one fill ahead of the database is kept', async () => {
    const later = { price: 0.5, qty: 10, id: 'add-2' }
    const ahead = { ...STORED, funds: [FUND, later] }
    const { deal } = await restart({
      snapshotDeals: [full(ahead)],
      snapshotOrders: [...ENTRIES, FUND_ROW, tpRow('Order not found')],
      dbDeals: [STORED],
      dbOrders: [...ENTRIES, tpRow('Order not found')],
    })
    expect(deal.funds.map((f: any) => f.qty)).to.deep.equal([
      FUND.qty,
      later.qty,
    ])
  })
})
