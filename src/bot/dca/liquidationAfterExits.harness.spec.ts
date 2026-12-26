process.env.NODE_ENV = 'testing'

/**
 * Spec `497.liquidation-books-the-whole-deal`.
 *
 * Whole DCA deals through the real engine (`./wholeDeal.harness.ts`), ended by
 * a close on the venue (`closeDeal` with a price and a fee). The deal, its bot
 * and the hourly profit history must all hold the result of every fill, exits
 * made before the close included.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { DealCase, Play } from './wholeDeal.harness'

const FEE = 0.001
const CLOSE_FEE = 0.5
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

/** Result of the fills plus the position closed at `price`, fees once. */
const real = (leg: any, price: number, coin: boolean) => {
  const rows = leg.rows.filter((o: any) => +o.executedQty > 0)
  let held = 0
  let quote = 0
  let fees = 0
  for (const o of rows) {
    const sign = o.side === 'BUY' ? 1 : -1
    const value = +o.executedQty * +o.price
    held += sign * +o.executedQty
    quote -= sign * value
    fees += coin ? +o.executedQty * FEE : value * FEE
  }
  const gross = quote + held * price
  return coin
    ? {
        total: gross / price - fees - CLOSE_FEE / price,
        exits: rows.length - 1,
      }
    : { total: gross - fees - CLOSE_FEE, exits: rows.length - 1 }
}

const liquidate = async (
  c: Partial<DealCase>,
  reduces: number,
  price: number,
  rates: [number, number] = [1, 1],
) => {
  const p: any = new Play({ ...base, ...c }, false)
  try {
    await p.open()
    const leg = p.legs[0]
    const { bot } = leg.sim
    const booked: { usd: number; fiat?: { asset: string; amount: number } }[] =
      []
    bot.saveProfitToDb = (usd: number, _t: number, fiat: any) =>
      booked.push({ usd, fiat })
    let rate = rates[0]
    bot.getUsdRate = async () => rate
    for (let i = 0; i < reduces; i++) {
      await p.apply(leg, { do: 'reduce', share: 0.2 })
      await p.settled()
    }
    const before = { ...leg.dealRow.profit }
    rate = rates[1]
    await p.w.finish(
      leg.sim.run(() =>
        bot.closeDeal(leg.id, leg.dealId, undefined, price, CLOSE_FEE),
      ),
      'closed on the venue',
    )
    await p.settle(30)
    return {
      deal: leg.dealRow,
      bot: p.w.db.of('dcaBots')[0].profit,
      booked,
      before,
      real: real(leg, price, !!c.coinProfit),
    }
  } finally {
    p.legs.forEach((l: any) => l.sim?.kill())
    p.w.close()
  }
}

const kinds: [string, Partial<DealCase>, number][] = [
  ['spot long, quote profit', {}, 90],
  ['spot long, coin profit', { coinProfit: true }, 90],
  ['futures long', { futures: true }, 90],
  ['futures short', { futures: true, long: false }, 110],
]

describe('a close on the venue books the whole deal (spec 497)', function () {
  this.timeout(120_000)

  for (const [name, c, price] of kinds) {
    for (const reduces of [0, 2]) {
      it(`§1.1/§1.2/§1.3 ${name}, ${reduces} exits before`, async () => {
        const r = await liquidate(c, reduces, price)
        expect(r.deal.status).to.equal('closed')
        expect(r.real.exits).to.equal(reduces)
        expect(r.deal.profit.total).to.be.closeTo(r.real.total, 1e-6)
        expect(r.bot.total).to.be.closeTo(r.deal.profit.total, 1e-9)
        expect(r.bot.totalUsd).to.be.closeTo(r.deal.profit.totalUsd, 1e-9)
        expect(r.bot.pureBase).to.be.closeTo(r.deal.profit.pureBase, 1e-9)
        expect(r.bot.pureQuote).to.be.closeTo(r.deal.profit.pureQuote, 1e-9)
        expect(r.booked).to.have.length(1)
        expect(r.booked[0].usd).to.be.closeTo(r.deal.profit.totalUsd, 1e-9)
      })
    }
  }

  for (const coinProfit of [false, true]) {
    it(`§1.4 ${coinProfit ? 'coin' : 'quote'} profit: earlier exits keep the USD rate they were booked at`, async () => {
      const { deal, bot, before, booked } = await liquidate(
        { coinProfit },
        2,
        90,
        [1, 1.5],
      )
      const rest = deal.profit.total - before.total
      expect(before.totalUsd).to.not.equal(0)
      expect(deal.profit.totalUsd).to.be.closeTo(
        before.totalUsd + rest * (coinProfit ? 90 : 1) * 1.5,
        1e-9,
      )
      expect(bot.totalUsd).to.be.closeTo(deal.profit.totalUsd, 1e-9)
      expect(booked[0].usd).to.be.closeTo(deal.profit.totalUsd, 1e-9)
      if (!coinProfit) {
        expect(booked[0].fiat?.amount).to.be.closeTo(deal.profit.total, 1e-9)
      }
    })
  }
})
