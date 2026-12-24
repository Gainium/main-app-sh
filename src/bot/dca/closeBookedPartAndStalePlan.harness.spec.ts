process.env.NODE_ENV = 'testing'

/**
 * Spec `477`: a spot short's part filled DCA order is bought back once.
 *
 * §1.1 the close writes the part it booked on the deal, so a restarted bot
 * sweeps only what the order executed beyond it.
 * §1.2 a save that waited does not put back an order plan that was replaced.
 *
 * Drives the real `updateDeal`, `saveDeal`, `planTpAgain` and
 * `resizeTpForPartFillNow`. The whole cases are in `wholeDeal.harness.spec.ts`.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { model } from 'mongoose'
import { StatusEnum } from '../../../types'
import { MathHelper } from '../../utils/math'
import schema from '../../db/schema'

const DEAL_ID = 'aaaaaaaaaaaaaaaaaaaa0477'
const BOT_ID = 'bbbbbbbbbbbbbbbbbbbb0477'

let Helper: any

const makeBot = (over: Record<string, unknown> = {}) => {
  const bot = Object.create(Helper.prototype)
  const own: Record<string, unknown> = {
    botId: BOT_ID,
    botType: 'dca',
    combo: false,
    futures: false,
    math: new MathHelper(),
    data: { settings: {} },
    orders: new Map(),
    dealUpdateOrders: new Map(),
    ordersInBetweenUpdates: new Set(),
    pendingClose: new Set(),
    startMethod: () => '1',
    endMethod: () => undefined,
    handleLog: () => undefined,
    handleDebug: () => undefined,
    handleWarn: () => undefined,
    handleErrors: () => undefined,
    emit: () => undefined,
    shouldProceed: () => false,
    ...over,
  }
  for (const [key, value] of Object.entries(own)) {
    Object.defineProperty(bot, key, { value, writable: true })
  }
  return bot
}

before(function () {
  this.timeout(180000)
  Helper = createRequire(__filename)('../dcaHelper').default(
    class {
      math = new MathHelper()
    } as any,
  )
})

describe('a part booked at close is not swept after a restart (spec 477 §1.1)', () => {
  const report = (executedQty: string, clientOrderId = 'D-RO-1') => ({
    clientOrderId,
    dealId: DEAL_ID,
    botId: BOT_ID,
    typeOrder: 'dealRegular',
    status: 'CANCELED',
    price: '102',
    executedQty,
  })
  /** A bot started after the close: no deal, nothing booked in memory. */
  const restarted = (
    read: unknown = {
      status: StatusEnum.ok,
      data: { result: { closeBookedParts: [{ id: 'D-RO-1', qty: 0.294 }] } },
    },
    futures = false,
  ) => {
    const swept: number[] = []
    const bot = makeBot({
      futures,
      getDeal: () => undefined,
      dealsDb: { readData: async () => read },
      sellRemainder: async (_id: string, qty: number) => {
        swept.push(qty)
      },
    })
    return { bot, swept }
  }

  for (const futures of [false, true]) {
    it(`sweeps nothing for the booked part (${futures ? 'futures' : 'spot'})`, async () => {
      const { bot, swept } = restarted(undefined, futures)
      await bot.updateDeal(BOT_ID, report('0.294'))
      await bot.updateDeal(BOT_ID, report('0.294'))
      expect(swept).to.deep.equal([])
    })
  }

  it('sweeps only what the order executed beyond it, once', async () => {
    const { bot, swept } = restarted()
    await bot.updateDeal(BOT_ID, report('0.4'))
    await bot.updateDeal(BOT_ID, report('0.4'))
    expect(swept).to.deep.equal([0.106])
  })

  it('sweeps the rest when a second report says more', async () => {
    const { bot, swept } = restarted()
    await bot.updateDeal(BOT_ID, report('0.294'))
    await bot.updateDeal(BOT_ID, report('0.4'))
    expect(swept.map((q) => +q.toFixed(6))).to.deep.equal([0.106])
  })

  it('still sweeps a late fill the close did not book', async () => {
    const { bot, swept } = restarted()
    await bot.updateDeal(BOT_ID, report('0.98', 'D-RO-2'))
    expect(swept).to.deep.equal([0.98])
    const old = restarted({ status: StatusEnum.ok, data: { result: {} } })
    await old.bot.updateDeal(BOT_ID, report('0.98'))
    expect(old.swept).to.deep.equal([0.98])
  })

  it('leaves a deal that cannot be read to the sweep, which reports it', async () => {
    const { bot, swept } = restarted({
      status: StatusEnum.notok,
      reason: 'down',
      data: null,
    })
    await bot.updateDeal(BOT_ID, report('0.294'))
    expect(swept).to.deep.equal([0.294])
  })

  it('the deal schema keeps the booked parts, and adds nothing to other deals', () => {
    const Deal = model('spec477deal', schema.dcaDeal as any)
    const parts = [{ id: 'D-RO-1', qty: 0.294 }]
    const kept: any = new Deal({ closeBookedParts: parts }).toObject()
    expect(kept.closeBookedParts).to.deep.equal(parts)
    expect(new Deal({}).toObject()).to.not.have.property('closeBookedParts')
  })
})

describe('a waiting save does not bring a replaced plan back (spec 477 §1.2)', () => {
  const grid = (id: string) => ({ newClientOrderId: id, type: 'dealTP' })
  const setup = (over: Record<string, unknown> = {}) => {
    const wrapper = {
      deal: {
        _id: DEAL_ID,
        botId: BOT_ID,
        status: 'open',
        lastPrice: 100,
        avgPrice: 100,
        usage: 1,
        symbol: { symbol: 'PAIR' },
        settings: {},
      },
      initialOrders: [],
      currentOrders: [grid('old')],
      previousOrders: [],
    }
    const deals = new Map<string, any>([[DEAL_ID, wrapper]])
    const placed: any[] = []
    const bot = makeBot({
      getDeal: (id: string) => deals.get(id),
      setDeal: (d: any) => deals.set(d.deal._id, d),
      createCurrentDealOrders: async () => [grid('new')],
      livePartFills: () => ({ orders: [], base: 1 }),
      diffWithTp: (d: any) => ({
        new: d.currentOrders,
        cancel: d.previousOrders,
      }),
      placeOrders: async (_b: string, _s: string, _d: string, diff: any) => {
        placed.push(diff)
      },
      ...over,
    })
    return { bot, wrapper, placed, live: () => deals.get(DEAL_ID) }
  }
  const ids = (orders: any[]) => orders.map((o) => o.newClientOrderId)

  it('the new plan stays and the saved fields still land', async () => {
    const { bot, wrapper, live } = setup()
    // Another save puts a copy in memory; `wrapper` is what a queued one holds.
    await bot.saveDeal(wrapper, { usage: 2 })
    await bot.planTpAgain(DEAL_ID, live())
    await bot.saveDeal(wrapper, { usage: 3 })
    expect(ids(live().currentOrders)).to.deep.equal(['new'])
    expect(ids(live().previousOrders)).to.deep.equal(['old'])
    expect(live().deal.usage).to.equal(3)
  })

  it('a caller that brings its own plan replaces the live one', async () => {
    const { bot, wrapper, live } = setup()
    await bot.saveDeal(wrapper, { usage: 2 })
    await bot.planTpAgain(DEAL_ID, live())
    await bot.saveDeal(
      { ...wrapper, currentOrders: [grid('own')] },
      { usage: 3 },
    )
    expect(ids(live().currentOrders)).to.deep.equal(['own'])
  })

  it('a re-size after a part fill compares with the plan that is live by then', async () => {
    const other = setup({
      createCurrentDealOrders: async () => {
        await other.bot.saveDeal(
          { ...other.wrapper, currentOrders: [grid('meanwhile')] },
          { usage: 2 },
        )
        return [grid('new')]
      },
    })
    await other.bot.resizeTpForPartFillNow(BOT_ID, DEAL_ID)
    expect(ids(other.placed[0].cancel)).to.deep.equal(['meanwhile'])
    expect(ids(other.live().currentOrders)).to.deep.equal(['new'])
  })
})
