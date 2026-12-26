process.env.NODE_ENV = 'testing'

/**
 * Spec `495.partial-exits-charge-each-fee-once`.
 *
 * Whole deals through the real engine (`./wholeDeal.harness.ts`). After every
 * partial exit, and after the deal is cancelled or closed, the stored
 * commission must be the sum of the fees of the deal's fills, and the stored
 * profit must be the price result of what was sold less that sum.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { CloseDCATypeEnum } from '../../../types'
import { DealCase, Event, Play } from './wholeDeal.harness'

const FEE = 0.001
const base: DealCase = {
  market: {
    tickDecimals: 2,
    step: 0.001,
    minQty: 0.001,
    minNotional: 5,
    price: 100,
  },
  futures: false,
  long: true,
  fee: FEE,
  value: 1000,
  count: 3,
  step: 2,
  tp: 1,
  targets: [],
  sl: 0,
  events: [],
}

/** What the deal's fills say its fees and its realised profit are. */
const real = (leg: any) => {
  const rows = leg.rows.filter((o: any) => +o.executedQty > 0)
  const isEntry = (o: any) => (o.side === 'BUY') === leg.long
  const value = (o: any) => +o.executedQty * +o.price
  const sum = (of: any[], f: (o: any) => number) =>
    of.reduce((a, o) => a + f(o), 0)
  const entries = rows.filter(isEntry)
  const exits = rows.filter((o: any) => !isEntry(o))
  const avg = sum(entries, value) / sum(entries, (o) => +o.executedQty)
  const gross =
    (leg.long ? 1 : -1) * sum(exits, (o) => +o.executedQty * (+o.price - avg))
  const fees = sum(rows, value) * FEE
  return { fees, profit: gross - fees, exits: exits.length }
}

type Live = { p: any; leg: any; deal: () => any }

const play = async (
  c: Partial<DealCase>,
  fn: (live: Live) => Promise<void>,
) => {
  const p: any = new Play({ ...base, ...c }, false)
  try {
    await p.open()
    const leg = p.legs[0]
    await fn({ p, leg, deal: () => leg.dealRow })
  } finally {
    p.legs.forEach((l: any) => l.sim?.kill())
    p.w.close()
  }
}

const step = async ({ p, leg }: Live, e: Event) => {
  await p.apply(leg, e)
  await p.settled()
}

const run = async ({ p, leg }: Live, what: string, fn: () => Promise<any>) => {
  await p.w.finish(leg.sim.run(fn), what)
  await p.settle(30)
}

const end = (live: Live, how: CloseDCATypeEnum) =>
  run(live, how, () =>
    live.leg.bot.closeDealById(live.leg.id, live.leg.dealId, how),
  )

const expectFeesOnce = (live: Live, exits: number, status = 'open') => {
  const { fees, profit, exits: seen } = real(live.leg)
  const deal = live.deal()
  expect(deal.status).to.equal(status)
  expect(seen).to.equal(exits)
  expect(deal.commission).to.be.closeTo(fees, 1e-6)
  expect(deal.profit.total).to.be.closeTo(profit, 1e-6)
  expect(deal.profit.totalUsd).to.be.closeTo(profit, 1e-6)
}

const botProfit = ({ p }: Live) => p.w.db.of('dcaBots')[0].profit.total
const reduce: Event = { do: 'reduce', share: 0.2 }
const kinds: [string, Partial<DealCase>][] = [
  ['spot long', {}],
  ['futures long', { futures: true }],
  ['futures short', { futures: true, long: false }],
]

describe('partial exits charge each fee once (spec 495)', function () {
  this.timeout(120_000)

  for (const [name, c] of kinds) {
    it(`§1.1/§1.2 ${name}: three reduces, then a cancel`, () =>
      play(c, async (live) => {
        for (let i = 1; i <= 3; i++) {
          await step(live, reduce)
          expectFeesOnce(live, i)
        }
        const before = live.deal().profit.total
        await end(live, CloseDCATypeEnum.cancel)
        expectFeesOnce(live, 3, 'canceled')
        expect(live.deal().profit.total).to.be.closeTo(before, 1e-6)
        expect(botProfit(live)).to.be.closeTo(before, 1e-6)
      }))

    it(`§1.3 ${name}: three reduces, then a close by order`, () =>
      play(c, async (live) => {
        for (let i = 1; i <= 3; i++) await step(live, reduce)
        await end(live, CloseDCATypeEnum.closeByMarket)
        expectFeesOnce(live, 4, 'closed')
        expect(botProfit(live)).to.be.closeTo(real(live.leg).profit, 1e-6)
      }))
  }

  it('§1.1 multi take-profit: two targets fill, then a reduce', () =>
    play({ targets: [30, 30, 40] }, async (live) => {
      await step(live, { do: 'profit', share: 1 })
      expectFeesOnce(live, 1)
      await step(live, { do: 'profit', share: 1 })
      expectFeesOnce(live, 2)
      await step(live, reduce)
      expectFeesOnce(live, 3)
    }))

  it('§1.1 an entry filled between two reduces is charged once', () =>
    play({}, async (live) => {
      await step(live, reduce)
      await step(live, { do: 'entry', share: 1 })
      await step(live, reduce)
      expect(live.deal().commission).to.be.closeTo(real(live.leg).fees, 1e-6)
    }))

  it('§1.1 a restart between two reduces neither repeats nor refunds a fee', () =>
    play({}, async (live) => {
      await step(live, reduce)
      await step(live, {
        do: 'restart',
        after: 0,
        share: 0,
        down: 60,
        redis: false,
      })
      await step(live, reduce)
      expectFeesOnce(live, 2)
    }))

  it('§1.2 a part-filled take-profit is charged once when the deal is cancelled', () =>
    play({}, async (live) => {
      await step(live, reduce)
      await step(live, { do: 'profit', share: 0.5 })
      await end(live, CloseDCATypeEnum.cancel)
      expectFeesOnce(live, 2, 'canceled')
    }))

  it('§1.4 a close with no closing order takes only the fees not charged yet', () =>
    play({}, async (live) => {
      for (let i = 1; i <= 3; i++) await step(live, reduce)
      await run(live, 'close without order', () =>
        live.leg.bot.closeDeal(live.leg.id, live.leg.dealId),
      )
      expectFeesOnce(live, 3, 'closed')
    }))

  it('§1.2 a deal whose only exit is a part-filled take-profit pays that exit’s fee', () =>
    play({}, async (live) => {
      await step(live, { do: 'profit', share: 0.5 })
      const [entry, exit] = live.leg.rows.filter((o: any) => +o.executedQty > 0)
      await end(live, CloseDCATypeEnum.cancel)
      const { fees } = real(live.leg)
      const exitFee = +exit.executedQty * +exit.price * FEE
      const sold = +exit.executedQty / +entry.executedQty
      const expected = exitFee + (fees - exitFee) * sold
      const deal = live.deal()
      expect(deal.status).to.equal('canceled')
      expect(deal.commission).to.be.closeTo(expected, 1e-3)
      expect(deal.profit.total).to.be.closeTo(
        +exit.executedQty * (+exit.price - +entry.price) - deal.commission,
        1e-6,
      )
    }))

  describe('§1.5 a deal charged too much before', () => {
    const overcharge = async (live: Live) => {
      await step(live, reduce)
      const { deal } = live.leg.bot.getDeal(live.leg.dealId)
      deal.commission += 0.7
      deal.profit.total -= 0.7
      deal.profit.totalUsd -= 0.7
    }

    it('is corrected by its next partial exit', () =>
      play({}, async (live) => {
        await overcharge(live)
        await step(live, reduce)
        expectFeesOnce(live, 2)
      }))

    it('is corrected when it is cancelled', () =>
      play({}, async (live) => {
        await overcharge(live)
        await end(live, CloseDCATypeEnum.cancel)
        expectFeesOnce(live, 1, 'canceled')
      }))
  })
})
