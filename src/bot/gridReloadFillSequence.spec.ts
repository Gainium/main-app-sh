process.env.NODE_ENV = 'testing'

/**
 * A grid reload (settings edit) rebuilds the ladder in the same process, but
 * `lastOrder` survived it. `isLastOrder` reads a same-side fill that is not
 * beyond the previous one as an older fill arriving late, so a fill of the new
 * ladder at the same price, or one step inside it, placed nothing in answer.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'

let Helper: any
let isLastOrder: any
let LastBase: any

const makeBot = () => {
  const bot = Object.create(LastBase.prototype)
  Object.assign(bot, {
    botId: 'b',
    stopPriceTimer: () => undefined,
    setStatsTimer: () => undefined,
    handleLog: () => undefined,
    setToRedis: () => undefined,
    removeFromRedis: () => undefined,
    isLastOrder,
    lastOrder: { time: 0, price: 0, side: 'BUY' },
  })
  return bot
}

describe('grid reload starts a new fill sequence', () => {
  before(function () {
    this.timeout(180000)
    const req = createRequire(__filename)
    isLastOrder = req('./main').default.prototype.isLastOrder
    Helper = req('./helper').default(class {} as any)
    LastBase = class extends Helper {}
  })

  for (const [side, first, next] of [
    ['SELL', 0.6589, 0.6589],
    ['SELL', 13.6, 13.59],
    ['BUY', 0.6589, 0.6589],
    ['BUY', 13.59, 13.6],
  ] as const) {
    it(`answers a ${side} fill at ${next} after a reload that followed a ${side} fill at ${first}`, () => {
      const bot = makeBot()
      expect(bot.isLastOrder(1, first, side)).to.equal(true)
      bot.clearClassProperties(undefined, true)
      expect(bot.isLastOrder(2, next, side)).to.equal(true)
    })
  }

  it('without a reload a same-side fill inside the last one is still an older fill', () => {
    const bot = makeBot()
    bot.isLastOrder(1, 13.6, 'SELL')
    expect(bot.isLastOrder(2, 13.59, 'SELL')).to.equal(false)
    expect(bot.isLastOrder(3, 13.65, 'SELL')).to.equal(true)
  })
})
