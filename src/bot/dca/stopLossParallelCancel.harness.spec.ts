process.env.NODE_ENV = 'testing'

/**
 * A stop-loss close waits for the slowest cancel of its DCA orders, not for the
 * sum of them.
 *
 * Spec: `specs/539.a-stop-loss-close-does-not-queue-behind-dca-cancels.md`.
 * Run: `npm test` (mocha) from core/.
 *
 * The real engine on the simulated exchange. Only the exchange's answer to a
 * cancel is delayed, and changed where a test says so.
 */
import { expect } from 'chai'
import { createRequire } from 'module'
import { DealCase, Play } from './wholeDeal.harness'
import type { VenueOrder } from '../dealSim.harness'

const CANCEL_MS = 750

/** Up over the move stop loss trigger, then back through the moved stop. */
const crossed = (long: boolean): DealCase['events'] =>
  [1, -0.9].map((perc) => ({ do: 'drift', perc: long ? perc : -perc }))

const dealCase = (over: Partial<DealCase> = {}): DealCase => ({
  market: {
    tickDecimals: 2,
    step: 0.001,
    minQty: 0.001,
    minNotional: 5,
    price: 100,
  },
  futures: true,
  long: true,
  fee: 0,
  value: 20,
  count: 4,
  step: 3,
  tp: 1.5,
  targets: [],
  sl: 20,
  events: crossed(true),
  ...over,
})

type Cancel = { order: VenueOrder; from: number; to: number }

/** Plays the case with slow cancels. `meddle` may answer one itself. */
async function play(
  c: DealCase,
  meddle?: (order: VenueOrder, p: Play, nth: number) => any,
) {
  const p = new Play(c)
  // A moved stop closes the deal with its whole DCA ladder still resting.
  const insert = p.w.db.insert.bind(p.w.db)
  p.w.db.insert = (model: any, row: any) => {
    if (row.settings && c.sl) {
      Object.assign(row.settings, {
        moveSL: true,
        moveSLTrigger: '0.8',
        moveSLValue: '0.3',
      })
    }
    return insert(model, row)
  }
  const venue = p.w.venue as any
  const real = venue.cancelOrder.bind(venue)
  const cancels: Cancel[] = []
  let now = 0
  let most = 0
  const dcaSide = c.long ? 'BUY' : 'SELL'
  const seen: Record<string, number> = {}
  venue.cancelOrder = async (req: any) => {
    const order = venue.orders.get(req.newClientOrderId) as VenueOrder
    const rec = { order, from: Date.now(), to: 0 }
    cancels.push(rec)
    most = Math.max(most, ++now)
    const nth = (seen[order.side] = (seen[order.side] ?? 0) + 1)
    await new Promise((r) => setTimeout(r, CANCEL_MS))
    now--
    rec.to = Date.now()
    return meddle?.(order, p, nth) ?? real(req)
  }
  const problems = await p.run()
  const closes = [...venue.orders.values()].filter(
    (o: VenueOrder) => o.type === 'MARKET' && o.side !== dcaSide,
  ) as VenueOrder[]
  return {
    p,
    problems,
    most,
    cancels,
    closes,
    dca: cancels.filter((x) => x.order.side === dcaSide),
    tps: cancels.filter((x) => x.order.side !== dcaSide),
    entered: [...venue.orders.values()]
      .filter((o: any) => o.side === dcaSide)
      .reduce((a: number, o: any) => a + +o.executed, 0),
    deal: p.legs[0].dealRow,
  }
}

describe('a stop loss cancels its DCA orders together (spec 539)', function () {
  this.timeout(180000)

  for (const long of [true, false]) {
    it(`§1.1.2 4 DCA orders at 750 ms each do not add up (${long ? 'long' : 'short'})`, async () => {
      const r = await play(dealCase({ long, events: crossed(long) }))
      expect(r.problems).to.eql([])
      expect(r.deal?.closeTrigger).to.equal('sl')
      expect(r.dca).to.have.length(4)
      expect(r.closes).to.have.length(1)
      // one cancel, the 600 ms pause, and the engine's own round trips
      expect(r.closes[0].updateTime - r.dca[0].from).to.be.lessThan(1600)
      expect(r.most).to.equal(4)
      // §1.1.1 the take profit is gone before the first DCA cancel
      expect(r.tps).to.have.length(1)
      expect(r.tps[0].to).to.be.at.most(r.dca[0].from)
      // §1.1.4 and the close waits for the last one
      expect(r.closes[0].updateTime).to.be.at.least(
        Math.max(...r.dca.map((x) => x.to)),
      )
    })
  }

  it('§1.1.2 6 DCA orders never have more than 4 cancels open', async () => {
    const r = await play(dealCase({ count: 6 }))
    expect(r.problems).to.eql([])
    expect(r.dca).to.have.length(6)
    expect(r.most).to.equal(4)
    expect(r.closes).to.have.length(1)
  })

  for (const share of [1, 0.5]) {
    it(`§1.1.5 a DCA order ${share === 1 ? 'filled' : 'part filled'} mid-cancel is in the close`, async () => {
      const r = await play(dealCase(), (order, p, nth) => {
        if (order.side !== 'BUY' || nth !== 1) return
        const v = p.w.venue as any
        v.fill(order, share)
      })
      expect(r.problems).to.eql([])
      expect(r.closes).to.have.length(1)
      expect(r.entered).to.be.greaterThan(0.25)
      expect(+r.closes[0].executed).to.be.closeTo(r.entered, 0.0011)
    })
  }

  it('§1.1.5 two DCA orders filled mid-cancel are both in the close', async () => {
    const r = await play(dealCase(), (order, p, nth) => {
      if (order.side !== 'BUY' || nth > 2) return
      const v = p.w.venue as any
      v.fill(order, 1)
    })
    expect(r.problems).to.eql([])
    expect(r.closes).to.have.length(1)
    expect(+r.closes[0].executed).to.be.closeTo(r.entered, 0.0011)
  })

  for (const [name, reason] of [
    ['refused', 'Internal error'],
    ['rate-limited', 'Too many visits. Exceeded the API Rate Limit.'],
  ]) {
    it(`§1.1.4 a ${name} cancel holds up neither the others nor the close`, async () => {
      const r = await play(dealCase(), (order, p, nth) =>
        order.side === 'BUY' && nth === 1
          ? (p.w.venue as any).bad(reason)
          : undefined,
      )
      expect(r.closes).to.have.length(1)
      expect(+r.closes[0].executed).to.be.closeTo(r.entered, 0.0011)
      expect(new Set(r.dca.map((x) => x.order.clientOrderId)).size).to.equal(4)
      // the order is cancelled again once the deal has closed
      expect(r.problems).to.eql([])
    })
  }

  it('§1.1.4 a cancel that throws holds up neither the others nor the close', async () => {
    const r = await play(dealCase(), (order, _p, nth) => {
      if (order.side === 'BUY' && nth === 1) throw new Error('socket hang up')
    })
    expect(r.closes).to.have.length(1)
    expect(r.problems).to.eql([])
  })

  for (const how of ['refused', 'thrown']) {
    it(`§1.1.4 an order whose cancel was ${how} and that fills after the close leaves nothing open`, async () => {
      let missed: string | undefined
      let late = false
      const r = await play(dealCase(), (order, p, nth) => {
        const v = p.w.venue as any
        if (order.side !== 'BUY') return
        if (nth === 1) {
          missed = order.clientOrderId
          if (how === 'thrown') throw new Error('socket hang up')
          return v.bad('Internal error')
        }
        if (order.clientOrderId !== missed) return
        late = [...v.orders.values()].some(
          (o: VenueOrder) => o.type === 'MARKET' && o.side === 'SELL',
        )
        v.fill(order, 1)
      })
      expect(late, 'the order filled after the close was sent').to.equal(true)
      expect(r.problems).to.eql([])
      expect(r.p.w.venue.resting).to.have.length(0)
    })
  }

  it('§1.1.1 a take profit that filled meanwhile is the close', async () => {
    const r = await play(dealCase(), (order, p) => {
      if (order.side !== 'SELL') return
      const v = p.w.venue as any
      v.fill(order, 1)
    })
    expect(r.problems).to.eql([])
    expect(r.closes, 'no second close').to.have.length(0)
    expect(r.p.w.venue.resting).to.have.length(0)
  })

  it('§1.1.7 a manual close cancels one by one', async () => {
    const r = await play(dealCase({ sl: 0, events: [{ do: 'close' }] }))
    expect(r.problems).to.eql([])
    expect(r.dca).to.have.length(4)
    expect(r.most).to.equal(1)
  })

  it('§1.1.7 a spot stop loss cancels one by one', async () => {
    const r = await play(dealCase({ futures: false }))
    expect(r.problems).to.eql([])
    expect(r.deal?.closeTrigger).to.equal('sl')
    expect(r.dca).to.have.length(4)
    expect(r.most).to.equal(1)
  })

  it('§1.1.2 several deals on one account share the 4 places', async () => {
    const DCA = createRequire(__filename)('../dcaHelper').default(
      class {
        constructor(..._a: any[]) {}
      },
    )
    let now = 0
    let most = 0
    const done: string[] = []
    const bot = (n: number, account: string) => {
      const b = Object.create(DCA.prototype)
      b.exchange = {}
      b.data = { exchange: 'bybitLinear', exchangeUUID: account }
      b.orders = new Map()
      b.botType = 'dca'
      b.orderStatuses = ['NEW', 'PARTIALLY_FILLED']
      b.getOrdersByStatusAndDealId = () =>
        [1, 2, 3, 4].map((i) => ({
          clientOrderId: `${n}-${i}`,
          dealId: `${n}`,
          typeOrder: 'dealRegular',
        }))
      b.primeCancelBatch = async () => undefined
      b.clearCancelBatch = () => undefined
      b.handleWarn = () => undefined
      b.cancelOrderOnExchange = async (o: any) => {
        if (account === 'one') most = Math.max(most, ++now)
        await new Promise((r) => setTimeout(r, 100))
        if (account === 'one') now--
        done.push(o.clientOrderId)
      }
      return b
    }
    const sweep = (b: any, n: number) =>
      b.cancelAllOrder(
        0,
        `${n}`,
        true,
        false,
        undefined,
        false,
        true,
        false,
        true,
      )
    await Promise.all([
      ...[1, 2, 3].map((n) => sweep(bot(n, 'one'), n)),
      sweep(bot(4, 'two'), 4),
    ])
    expect(done).to.have.length(16)
    expect(most).to.equal(4)
    expect(done.slice(0, 8).filter((x) => x.startsWith('4-'))).to.have.length(4)
  })
})
