process.env.NODE_ENV = 'testing'

/**
 * Spec `483`: the restart check and the DCA orders of a deal that is closed.
 *
 * Whole deals through the real engine on a simulated exchange. The account
 * holds more of the coin than the deal, so an order too many goes through.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import Big from 'big.js'
import { Play } from './wholeDeal.harness'

const sides = [
  ['futures long', true, true],
  ['futures short', true, false],
  ['spot long', false, true],
] as const

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v))

/** A deal with its first DCA order filled and booked, on an account with more. */
const start = async (futures: boolean, long: boolean) => {
  const c: any = {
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
    value: 100,
    count: 3,
    step: 2,
    tp: 1.5,
    targets: [],
    sl: 0,
    events: [],
  }
  const p: any = new Play(c)
  const leg = p.legs[0]
  if (futures) {
    p.w.venue.positions.BOTH = new Big(long ? 50 : -50)
  } else {
    p.w.venue.base = new Big(50)
  }
  await p.open()
  // Some venues want every order id to start with a code of their own.
  const proto: any = Object.getPrototypeOf(leg.sim.bot)
  const orderId = proto.getOrderId
  proto.getOrderId = function (prefix: string) {
    return `x-test${orderId.call(this, prefix)}`
  }
  p.restore = () => (proto.getOrderId = orderId)
  p.moveTo(leg, 'entry', 1)
  p.tick()
  await p.w.pass(500)
  expect(await p.settled()).to.deep.equal([])
  return { p, leg }
}

const sweeps = (leg: any) =>
  leg.venueOrders.filter((o: any) => o.clientOrderId.startsWith('x-testD-SR-'))
const dcaFilled = (leg: any) =>
  leg.rows.filter(
    (r: any) => r.typeOrder === 'dealRegular' && r.status === 'FILLED',
  )
const dcaOpen = (leg: any) =>
  leg.rows.filter(
    (r: any) => r.typeOrder === 'dealRegular' && r.status === 'NEW',
  )

/**
 * Boots the bot and runs `during` once the check has its list of orders and is
 * busy with another one. Returns the ids the check asked the venue to cancel.
 */
const bootWith = async (
  p: any,
  leg: any,
  during: (bot: any, listed: any[]) => Promise<void>,
) => {
  const proto: any = Object.getPrototypeOf(leg.sim.bot)
  const orig = proto.checkOrders
  const cancelled: string[] = []
  const primed: string[] = []
  let ran = false
  proto.checkOrders = async function (...a: any[]) {
    if (ran) {
      return orig.apply(this, a)
    }
    ran = true
    const cancel = this.cancelOrderOnExchange
    const prime = this.primeCancelBatch
    this.primeCancelBatch = function (orders: any[]) {
      primed.push(...orders.map((o) => o.clientOrderId))
      return prime.call(this, orders)
    }
    const listed = this.allOrders
    this.cancelOrderOnExchange = async function (o: any, ...b: any[]) {
      if (o.clientOrderId === 'other') {
        await during(this, listed)
        return
      }
      cancelled.push(o.clientOrderId)
      return cancel.call(this, o, ...b)
    }
    this.orders.set('other', {
      ...listed[0],
      clientOrderId: 'other',
      dealId: undefined,
    })
    return orig.apply(this, a)
  }
  try {
    await leg.boot(true)
    await p.w.pass(60000)
  } finally {
    proto.checkOrders = orig
  }
  p.tick()
  await p.w.pass(60000)
  expect(ran, 'the check ran').to.equal(true)
  return { cancelled, primed }
}

const closeNow = async (p: any, leg: any) => {
  p.moveTo(leg, 'profit', 1)
  for (let i = 0; i < 100 && leg.dealRow.status !== 'closed'; i++) {
    await wait(100)
  }
  expect(leg.dealRow.status).to.equal('closed')
  await wait(5000)
}

describe('spec 483: DCA orders of a closed deal in the restart check', () => {
  for (const [side, futures, long] of sides) {
    const play = (name: string, body: (p: any, leg: any) => Promise<void>) =>
      it(`${name} (${side})`, async function () {
        this.timeout(0)
        const { p, leg } = await start(futures, long)
        try {
          await body(p, leg)
        } finally {
          p.restore()
          leg.sim?.kill()
          p.w.close()
        }
      })

    play('§1.1 a fill the close sold is not closed again', async (p, leg) => {
      const [{ clientOrderId }] = dcaFilled(leg)
      leg.sim.kill()
      await p.w.pass(31000)
      const { cancelled, primed } = await bootWith(
        p,
        leg,
        async (_b, listed) => {
          // The case under test: the list has the order, as FILLED.
          expect(
            listed.find((o) => o.clientOrderId === clientOrderId)?.status,
          ).to.equal('FILLED')
          await closeNow(p, leg)
        },
      )
      expect(sweeps(leg)).to.deep.equal([])
      expect(+leg.held).to.equal(0)
      expect(cancelled).to.not.include(clientOrderId)
      expect(primed).to.not.include(clientOrderId)
    })

    play(
      '§1.2 a listed open order filled after the close is closed once',
      async (p, leg) => {
        leg.sim.kill()
        await p.w.pass(31000)
        const next = dcaOpen(leg)[0].clientOrderId
        await bootWith(p, leg, async (bot, listed) => {
          expect(listed.find((o) => o.clientOrderId === next)?.status).to.equal(
            'NEW',
          )
          // The venue fills it just as the check comes to cancel it.
          const cancel = bot.cancelOrderOnExchange
          bot.cancelOrderOnExchange = async function (o: any, ...b: any[]) {
            if (o.clientOrderId === next) {
              p.moveTo(leg, 'entry', 1)
            }
            return cancel.call(this, o, ...b)
          }
          await closeNow(p, leg)
        })
        const late = leg.venueOrders.find((o: any) => o.clientOrderId === next)
        expect(late.status).to.equal('FILLED')
        expect(sweeps(leg).map((o: any) => +o.executed)).to.deep.equal([
          +late.executed,
        ])
        expect(+leg.held).to.equal(0)
      },
    )

    play(
      '§1.2 a listed open order booked before the close is not closed again',
      async (p, leg) => {
        leg.sim.kill()
        await p.w.pass(31000)
        const next = dcaOpen(leg)[0].clientOrderId
        const { cancelled } = await bootWith(p, leg, async (_bot, listed) => {
          expect(listed.find((o) => o.clientOrderId === next)?.status).to.equal(
            'NEW',
          )
          p.moveTo(leg, 'entry', 1)
          await wait(5000)
          expect(
            leg.rows.find((r: any) => r.clientOrderId === next).status,
          ).to.equal('FILLED')
          await closeNow(p, leg)
        })
        expect(cancelled, 'still asked about').to.include(next)
        expect(sweeps(leg)).to.deep.equal([])
        expect(+leg.held).to.equal(0)
      },
    )

    play(
      '§1.3 saved as filled after the close, its own close never sent',
      async (p, leg) => {
        const open = dcaOpen(leg)[0]
        const next = open.clientOrderId
        const stale = copy(open)
        // It fills as the close cancels it, and the process stops before it
        // sends the order that would close it.
        const bot = leg.sim.bot
        const cancel = bot.cancelOrderOnExchange
        bot.cancelOrderOnExchange = async function (o: any, ...b: any[]) {
          if (o.clientOrderId === next) {
            p.moveTo(leg, 'entry', 1)
          }
          return cancel.call(this, o, ...b)
        }
        let unsent = 0
        bot.sellRemainder = () => {
          unsent++
          return new Promise(() => undefined)
        }
        p.moveTo(leg, 'profit', 1)
        p.tick()
        await p.w.pass(5000)
        leg.sim.kill()
        expect(unsent, 'about to be closed').to.equal(1)
        expect(leg.dealRow.status).to.equal('closed')
        const row = leg.rows.find((r: any) => r.clientOrderId === next)
        expect(row.status).to.equal('FILLED')
        expect(Math.abs(+leg.held)).to.equal(+row.executedQty)
        p.w.redis.hashes.get(leg.id).set('orders', JSON.stringify([stale]))
        await p.w.pass(31000)
        await leg.boot(true)
        await p.w.pass(60000)
        expect(sweeps(leg).map((o: any) => +o.executed)).to.deep.equal([
          +row.executedQty,
        ])
        expect(+leg.held).to.equal(0)
        // And another restart finds it closed.
        leg.sim.kill()
        p.w.redis.hashes.get(leg.id).set('orders', JSON.stringify([stale]))
        await p.w.pass(31000)
        await leg.boot(true)
        await p.w.pass(60000)
        expect(sweeps(leg)).to.have.length(1)
        expect(+leg.held).to.equal(0)
      },
    )

    play(
      '§1.3 two filled after the close, only the first one closed in time',
      async (p, leg) => {
        const open = dcaOpen(leg)
        expect(open).to.have.length(2)
        const stale = copy(open)
        const ids = open.map((o: any) => o.clientOrderId)
        const bot = leg.sim.bot
        const cancel = bot.cancelOrderOnExchange
        let filled = false
        bot.cancelOrderOnExchange = async function (o: any, ...b: any[]) {
          if (ids.includes(o.clientOrderId) && !filled) {
            filled = true
            p.moveTo(leg, 'entry', 1)
            p.moveTo(leg, 'entry', 1)
          }
          return cancel.call(this, o, ...b)
        }
        const sell = bot.sellRemainder
        let asked = 0
        bot.sellRemainder = function (...a: any[]) {
          asked++
          return asked === 1
            ? sell.apply(this, a)
            : new Promise(() => undefined)
        }
        p.moveTo(leg, 'profit', 1)
        p.tick()
        await p.w.pass(5000)
        leg.sim.kill()
        expect(asked).to.equal(2)
        expect(sweeps(leg)).to.have.length(1)
        expect(leg.dealRow.status).to.equal('closed')
        expect(+leg.held).to.not.equal(0)
        p.w.redis.hashes.get(leg.id).set('orders', JSON.stringify(stale))
        await p.w.pass(31000)
        await leg.boot(true)
        await p.w.pass(60000)
        expect(sweeps(leg)).to.have.length(2)
        expect(+leg.held).to.equal(0)
      },
    )
  }
})
