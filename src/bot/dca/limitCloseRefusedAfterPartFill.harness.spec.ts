process.env.NODE_ENV = 'testing'

/**
 * Spec `468` §1.2: a deal's DCA order is part filled, the deal is closed by
 * limit, and the exchange refuses that close for balance. The sweep's booking
 * no longer places orders for the deal, so the restore of spec `053` is what
 * puts a take profit back, and it puts back one, for all that is held.
 */
import { expect } from 'chai'
import { DealCase, Event, Play } from './wholeDeal.harness'

const REFUSAL = 'Account has insufficient balance for requested action.'

describe('a refused limit close after a part bought DCA order', () => {
  for (const [futures, long] of [
    [true, true],
    [true, false],
    [false, true],
  ]) {
    it(`leaves one take profit for all that is held (${futures ? 'futures' : 'spot'} ${long ? 'long' : 'short'})`, async function () {
      this.timeout(60000)
      const c: DealCase = {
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
        events: [
          { do: 'entry', share: 0.6 },
          { do: 'reduce', share: 1, limit: 2 },
        ],
      }
      const play = new Play(c)
      const inner = play as unknown as {
        apply(leg: Play['legs'][number], e: Event): Promise<void>
      }
      const apply = inner.apply.bind(play)
      let closes: number[] | undefined
      let held = 0
      inner.apply = async (leg, e) => {
        if (e.do === 'reduce') {
          play.w.venue.failNext.push({ call: 'openOrder', reason: REFUSAL })
        }
        // The final close at market, which `run` ends a deal still open with.
        if (e.do === 'close') {
          held = +leg.held
          closes = leg.resting('close').map((o) => +o.origQty)
        }
        return apply(leg, e)
      }
      expect(await play.run()).to.eql([])
      expect(play.w.venue.failNext, 'the refusal was used').to.eql([])
      expect(held).to.be.greaterThan(0)
      expect(closes).to.eql([held])
    })
  }
})
