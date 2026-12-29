process.env.NODE_ENV = 'testing'
/**
 * Spec `516`. A cancelled deal whose own take profit has filled, or fills
 * during the cancel, is a closed deal. The real engine on the simulated venue
 * of `wholeDeal.harness`: one deal, one resting take profit, a manual cancel.
 *
 *   A  the venue filled it and the fill never streamed (§4.1)
 *   B  the venue answers a stale part fill, the rest arrives later (§4.3)
 *   C  the fill streams while the cancel runs (§4.1)
 *   D  control: nothing filled, the position really stays (§4.5)
 *   E  the fill was reported, the cancel comes N ms later (§4.1)
 *   F  the fill is booked while the cancel is finishing (§4.4)
 *   G  the filled take profit was for half of the position (§4.2)
 *   H  the venue filled half of the take profit (§4.2)
 *   I  as A, and the caller of the cancel holds the close lock (§4.1)
 */
import { expect } from 'chai'
import { DealCase, Play } from './wholeDeal.harness'

const make = (futures: boolean, long: boolean): DealCase => ({
  market: {
    tickDecimals: 2,
    step: 0.001,
    minQty: 0.001,
    minNotional: 5,
    price: 100,
  },
  futures,
  long,
  fee: 0,
  value: 20,
  count: 1,
  step: 2,
  tp: 1.5,
  targets: [],
  sl: 0,
  events: [],
})

type Kind = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I'
const LEFT = 'position left open'

const run = async (
  futures: boolean,
  long: boolean,
  kind: Kind,
  at = 0,
  repeatReport = false,
) => {
  const play: any = new Play(make(futures, long))
  const { w } = play
  const v: any = w.venue
  try {
    await play.open()
    const leg = play.legs[0]
    const { bot } = leg.sim
    const { dealId } = leg
    const events: string[] = []
    const db = bot.botEventDb
    bot.botEventDb = new Proxy(db, {
      get: (t: any, p) =>
        p === 'createData'
          ? async (e: any) => {
              events.push(e.description)
              return t.createData(e)
            }
          : t[p],
    })
    const x = leg.resting('close')[0]
    expect(x, 'a resting take profit').to.not.equal(undefined)
    const markets = () =>
      leg.venueOrders.filter((o: any) => o.type === 'MARKET').length
    const before = markets()
    const silent = (f: () => void) => {
      const l = v.listeners
      v.listeners = new Set()
      f()
      v.listeners = l
    }
    const answer = v.answer.bind(v)
    // The venue filled `x` but keeps answering what it knew before.
    const stale = () => {
      const old = { ...answer(x) }
      silent(() => v.fill(x, 1))
      v.answer = (o: any) => (o === x ? old : answer(o))
    }
    const report = () => {
      v.answer = answer
      v.report(x)
    }
    if (kind === 'A' || kind === 'I') silent(() => v.fill(x, 1))
    const underLock = kind === 'I'
    if (underLock) {
      // Whoever asks for the lock now waits for as long as the caller runs.
      bot.processDealClose = () => new Promise(() => undefined)
    }
    if (kind === 'G') {
      x.origQty = 0.1
      silent(() => v.fill(x, 1))
    }
    if (kind === 'H') silent(() => v.fill(x, 0.5))
    if (kind === 'B') {
      v.fill(x, 0.5)
      await w.pass(50)
      stale()
    }
    if (kind === 'E') {
      v.fill(x, 1)
      if (at) await w.pass(at)
    }
    if (kind === 'F') {
      stale()
      // The cancel is saved, the deal is still in memory.
      const close = bot.processDealClose
      bot.processDealClose = async function (...args: any[]) {
        bot.processDealClose = close
        report()
        await new Promise((r) => bot.sleepForClosingFill(at || 20).then(r))
        return close.apply(this, args)
      }
    }
    const work = leg.sim.run(() =>
      bot.closeDealById(
        leg.id,
        dealId,
        'cancel',
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        'manual',
        0,
        underLock,
      ),
    )
    if (kind === 'C') {
      await w.pass(at)
      if (x.status === 'NEW') v.fill(x, 1)
    }
    await w.finish(work, 'cancel')
    if (kind === 'B') report()
    await w.pass(30000)
    if (repeatReport) {
      v.report(x)
      await w.pass(30000)
    }
    const deal = leg.dealRow
    const botRow = w.db.of('dcaBots').find((b: any) => b._id === leg.id)
    return {
      venue: x.status,
      held: +leg.held,
      status: deal.status,
      profit: +deal.profit.total,
      botProfit: +botRow.profit.total,
      history: (deal.tpHistory ?? []).map((h: any) => +h.qty),
      sold: +answer(x).executedQty,
      sent: markets() - before,
      events: events.filter((e) => /^Deal/.test(e)),
    }
  } finally {
    play.legs.forEach((l: any) => l.sim?.kill())
    w.close()
  }
}

describe('spec 516: a cancel against the closing order fill', () => {
  for (const [futures, long, profit] of [
    [true, true, 0.3015],
    [true, false, 0.2985],
    [false, true, 0.3015],
  ] as [boolean, boolean, number][]) {
    const name = `${futures ? 'futures' : 'spot'} ${long ? 'long' : 'short'}`
    const closed = (r: Awaited<ReturnType<typeof run>>) => {
      expect(r.venue).to.equal('FILLED')
      expect(r.held).to.be.closeTo(0, 1e-9)
      expect(r.status, 'deal status').to.equal('closed')
      expect(r.profit, 'deal profit').to.be.closeTo(profit, 1e-6)
      expect(r.botProfit, 'bot profit').to.be.closeTo(profit, 1e-6)
      expect(r.sent, 'new closing orders').to.equal(0)
      expect(r.events[r.events.length - 1]).to.match(/^Deal closed/)
    }
    const once = (r: Awaited<ReturnType<typeof run>>) => {
      closed(r)
      expect(r.events, 'one event').to.have.length(1)
      expect(r.events[0]).to.not.include(LEFT)
    }

    describe(name, () => {
      it('§4.1 A: the lookup answers FILLED', async function () {
        this.timeout(60000)
        once(await run(futures, long, 'A'))
      })
      for (const repeat of [false, true]) {
        it(`§4.3 B: the rest fills after the cancel${repeat ? ', reported twice' : ''}`, async function () {
          this.timeout(60000)
          const r = await run(futures, long, 'B', 0, repeat)
          closed(r)
          expect(r.history).to.have.length(1)
          expect(r.history[0]).to.be.closeTo(r.sold, 1e-9)
          expect(
            r.events.filter((e) => e.startsWith('Deal closed')),
          ).to.have.length(1)
        })
      }
      for (const at of [0, 2]) {
        it(`§4.1 C: the fill streams ${at} ms into the cancel`, async function () {
          this.timeout(60000)
          once(await run(futures, long, 'C', at))
        })
      }
      for (const at of [0, 4, 7, 8, 9, 12, 16, 20, 30, 60]) {
        it(`§4.1 E: the cancel comes ${at} ms after the fill`, async function () {
          this.timeout(60000)
          once(await run(futures, long, 'E', at))
        })
      }
      for (const at of [1, 5, 20, 100]) {
        it(`§4.4 F: the fill is booked beside the cancel, ${at} ms`, async function () {
          this.timeout(60000)
          once(await run(futures, long, 'F', at))
        })
      }
      it('§4.1 I: a filled take profit, cancelled by a caller that holds the close lock', async function () {
        this.timeout(60000)
        once(await run(futures, long, 'I'))
      })
      for (const [kind, what] of [
        ['G', 'a filled take profit for half of the position'],
        ['H', 'half of the take profit filled'],
      ] as [Kind, string][]) {
        it(`§4.2 ${kind}: ${what} is a partial take profit`, async function () {
          this.timeout(60000)
          const r = await run(futures, long, kind)
          expect(r.sold).to.be.closeTo(0.1, 2e-3)
          expect(Math.abs(r.held)).to.be.greaterThan(0.09)
          expect(r.status).to.equal('canceled')
          expect(r.profit).to.be.closeTo(r.sold * 1.5, 1e-6)
          expect(r.botProfit).to.be.closeTo(r.profit, 1e-9)
          expect(r.sent, 'new closing orders').to.equal(0)
          expect(r.events).to.have.length(1)
          expect(r.events[0]).to.include(LEFT)
          expect(r.events[0]).to.include(`${Math.abs(r.held)}`)
        })
      }
      it('§4.5 D control: a position that stays is still reported', async function () {
        this.timeout(60000)
        const r = await run(futures, long, 'D')
        expect(r.venue).to.equal('CANCELED')
        expect(Math.abs(r.held)).to.be.greaterThan(0.19)
        expect(r.status).to.equal('canceled')
        expect(r.profit).to.equal(0)
        expect(r.botProfit).to.equal(0)
        expect(r.sent).to.equal(0)
        expect(r.events).to.have.length(1)
        expect(r.events[0]).to.include(LEFT)
      })
    })
  }
})
