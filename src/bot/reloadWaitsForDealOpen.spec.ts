process.env.NODE_ENV = 'testing'

/**
 * Spec `416.settings-reload-races-a-deal-being-opened`.
 *
 * A settings save reloads the bot. The reload's order check re-placed the
 * take-profit of a deal whose own open flow was still placing that deal's
 * orders, so the deal rested two take-profits for one position.
 *
 * Drives the REAL `reloadBot`, `placeBaseOrder` and `startDeal` (DCA and
 * Combo) off the prototype; every other method is a no-op, so nothing reaches
 * a venue or a DB. `start` is replaced by a recorder.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../utils/math'
import { InFlightWork } from './inFlightWork'

const BOT_ID = 'bbbbbbbbbbbbbbbbbbbb0416'
const DEAL_ID = 'aaaaaaaaaaaaaaaaaaaa0416'

let Dca: any
let Combo: any

const KEEP = new Set([
  'reloadBot',
  'placeBaseOrder',
  'startDeal',
  'clearClassProperties',
])

const makeBot = (Helper: any) => {
  const bot: any = Object.create(Helper.prototype)
  let proto = Helper.prototype
  while (proto && proto !== Object.prototype) {
    for (const k of Object.getOwnPropertyNames(proto)) {
      if (k === 'constructor' || KEEP.has(k) || k in bot) continue
      const d = Object.getOwnPropertyDescriptor(proto, k)
      if (d && typeof d.value === 'function') bot[k] = () => undefined
    }
    proto = Object.getPrototypeOf(proto)
  }
  // The field initializers a constructed bot would have run.
  bot.dealStartWork = new InFlightWork()
  bot.dealStartSettleMs = 60_000
  const rec = {
    starts: [] as number[],
    inFlightAtStart: [] as unknown[],
    errors: [] as string[],
  }
  let release: (v?: unknown) => void = () => undefined
  const gate = new Promise((r) => (release = r))
  Object.assign(bot, {
    math: new MathHelper(),
    botId: BOT_ID,
    data: { settings: {}, flags: [], status: 'open' },
    openNewDealTimer: new Map(),
    indicators: new Map(),
    saveIndicators: true,
    shouldProceed: () => true,
    handleLog: () => undefined,
    handleDebug: () => undefined,
    handleWarn: () => undefined,
    handleErrors: (m: string) => {
      rec.errors.push(m)
    },
    endMethod: () => undefined,
    emit: () => undefined,
    startMethod: () => {
      rec.inFlightAtStart.push(bot.dealStartWork?.size)
      return '1'
    },
    getOpenDeals: () => [],
    getAggregatedSettings: async () => ({ type: 'regular' }),
    start: async () => {
      rec.starts.push(Date.now())
    },
  })
  return { bot, rec, gate, release }
}

const tick = () => new Promise((r) => setTimeout(r, 20))

describe('settings reload vs a deal being opened (spec 416)', () => {
  before(function () {
    this.timeout(180000)
    const base = class {
      math = new MathHelper()
      constructor(..._a: any[]) {}
    } as any
    Dca = createRequire(__filename)('./dcaHelper').default(base)
    Combo = createRequire(__filename)('./comboHelper').default(Dca)
  })

  it('§4.1 a reload does not start while a base order is being placed', async () => {
    const { bot, rec, gate, release } = makeBot(Dca)
    // The open flow: the deal is created, its base order is on its way.
    bot.createDeal = () => gate
    const opening = bot.placeBaseOrder(BOT_ID, 'POWERUSDT')
    await tick()
    const reload = bot.reloadBot(BOT_ID, false, true)
    await tick()
    expect(rec.starts, 'reload started while the deal was opening').to.have.length(0)
    release(undefined)
    await opening
    await reload
    expect(rec.starts).to.have.length(1)
    expect(rec.errors.join(' ')).not.to.contain('reload')
  })

  it('§4.1 a reload does not start while a filled base order starts its deal', async () => {
    const { bot, rec, gate, release } = makeBot(Dca)
    bot.getDeal = () => ({
      deal: { _id: DEAL_ID, status: 'start' },
      initialOrders: [],
    })
    bot.getAggregatedSettings = () => gate
    const starting = bot
      .startDeal({ botId: BOT_ID, dealId: DEAL_ID, clientOrderId: 'BO-0416' })
      .catch(() => undefined)
    await tick()
    const reload = bot.reloadBot(BOT_ID, false, true)
    await tick()
    expect(rec.starts, 'reload started while the deal was starting').to.have.length(0)
    release(Promise.reject(new Error('stop here')))
    await starting
    await reload
    expect(rec.starts).to.have.length(1)
    expect(rec.errors.join(' ')).not.to.contain('reload')
  })

  it('§4.2 a reload with nothing opening starts at once', async () => {
    const { bot, rec } = makeBot(Dca)
    await bot.reloadBot(BOT_ID, false, true)
    expect(rec.starts).to.have.length(1)
  })

  it('§4.3 a deal open that never returns delays the reload only up to the cap', async () => {
    const { bot, rec } = makeBot(Dca)
    bot.dealStartSettleMs = 50
    const warned: string[] = []
    bot.handleWarn = (m: string) => warned.push(m)
    bot.createDeal = () => new Promise(() => undefined)
    void bot.placeBaseOrder(BOT_ID, 'POWERUSDT')
    await tick()
    await bot.reloadBot(BOT_ID, false, true)
    expect(rec.starts).to.have.length(1)
    expect(warned.join(' ')).to.contain('still opening')
  })

  it('§4.4 Combo: placing a base order and starting a deal count as opening', async () => {
    const { bot, rec } = makeBot(Combo)
    bot.createDeal = async () => undefined
    await bot.placeBaseOrder(BOT_ID, 'POWERUSDT')
    bot.getDeal = () => undefined
    await bot
      .startDeal({ botId: BOT_ID, dealId: DEAL_ID, clientOrderId: 'BO-0416c' })
      .catch(() => undefined)
    expect(rec.inFlightAtStart).to.deep.equal([1, 1])
    expect(bot.dealStartWork.size).to.equal(0)
  })
})
