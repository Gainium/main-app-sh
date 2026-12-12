process.env.NODE_ENV = 'testing'

/**
 * Grid settings changes write a change-trail entry (who changed what, before
 * and after), like DCA and combo changes do, so an automated change can be
 * linked to the record it came from.
 *
 * The real API-layer `changeBot` runs off the prototype with fake collections
 * and a fake worker: no Mongo, no worker threads. Fixture ids are synthetic —
 * this file is public.
 *
 * Run: `cd core && npm test`
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import Bot from './index'
import { BotType, StatusEnum } from '../../types'

const USER_ID = 'user-grid-trail'
const BOT_ID = 'bot-grid-trail'

const flush = () => new Promise((r) => setImmediate(r))

const harness = (trailWrite: 'ok' | 'throw' = 'ok') => {
  const seen = { trail: [] as any[], posted: [] as any[] }
  const doc = {
    _id: BOT_ID,
    userId: USER_ID,
    status: 'open',
    exchange: 'paperBinance',
    symbol: { symbol: 'ETHUSDT' },
    initialPrice: 100,
    initialPriceFrom: 'start',
    initialBalances: { base: 1, quote: 100 },
    currentBalances: { base: 1, quote: 100 },
    profit: { total: 0 },
    settings: {
      lowPrice: 90,
      topPrice: 110,
      levels: 20,
      gridStep: 1,
      tpSl: true,
      tpSlCondition: 'valueChanged',
      tpPerc: 0.05,
      profitCurrency: 'quote',
    },
  }
  const bot: any = Object.create((Bot as any).prototype)
  bot.useBots = true
  bot.botDb = {
    readData: async () => ({
      status: StatusEnum.ok,
      reason: null,
      data: { result: doc },
    }),
    updateData: async () => ({
      status: StatusEnum.ok,
      reason: null,
      data: doc,
    }),
  }
  bot.bots = [{ id: BOT_ID, userId: USER_ID, worker: 'w1' }]
  bot.getWorkerById = () => ({
    postMessage: (m: any) => seen.posted.push(m),
  })
  bot.botEventDb = {
    createData: async (d: any) => ({
      status: StatusEnum.ok,
      reason: null,
      data: d,
    }),
  }
  bot.changeTrailDb = {
    createData: (d: any) => {
      if (trailWrite === 'throw') throw new Error('trail store down')
      seen.trail.push(d)
      return Promise.resolve({ status: StatusEnum.ok, reason: null, data: d })
    },
  }
  bot.seen = seen
  return bot
}

describe('grid change trail', () => {
  it('writes a bot trail entry with before/after and the default user actor', async () => {
    const bot = harness()
    const res = await bot.changeBot(
      { id: BOT_ID, tpPerc: 0.04, vars: null },
      USER_ID,
      true,
    )
    await flush()
    expect(res.status).to.equal(StatusEnum.ok)
    expect(bot.seen.trail).to.have.length(1)
    expect(bot.seen.trail[0]).to.deep.include({
      userId: USER_ID,
      botId: BOT_ID,
      botType: BotType.grid,
      scope: 'bot',
      action: 'update_settings',
      actor: { type: 'user' },
      changes: [{ path: 'tpPerc', before: 0.05, after: 0.04 }],
      paperContext: true,
    })
  })

  it('records the actor and trail options the caller passes', async () => {
    const bot = harness()
    await bot.changeBot(
      { id: BOT_ID, lowPrice: 92, topPrice: 112, vars: null },
      USER_ID,
      true,
      { type: 'ai', decisionId: 'd-1' },
      { action: 'revert', reason: 'Reverts change t-1' },
    )
    await flush()
    expect(bot.seen.trail[0]).to.deep.include({
      action: 'revert',
      actor: { type: 'ai', decisionId: 'd-1' },
      reason: 'Reverts change t-1',
    })
    expect(bot.seen.trail[0].changes).to.deep.equal([
      { path: 'lowPrice', before: 90, after: 92 },
      { path: 'topPrice', before: 110, after: 112 },
    ])
  })

  it('forwards the actor and trail options to the bot service when bots run elsewhere', async () => {
    const bot = harness()
    bot.useBots = false
    let payload: unknown[] = []
    bot.callExternalBotService = async (
      _t: unknown,
      _m: unknown,
      _i: unknown,
      ...p: unknown[]
    ) => {
      payload = p
      return { status: StatusEnum.ok, reason: null, data: '' }
    }
    const actor = { type: 'ai' as const }
    const opts = { action: 'revert' as const }
    await bot.changeBot({ id: BOT_ID, vars: null }, USER_ID, true, actor, opts)
    expect(payload.slice(-2)).to.deep.equal([actor, opts])
  })

  it('a trail write that throws does not block the change', async () => {
    const bot = harness('throw')
    const res = await bot.changeBot(
      { id: BOT_ID, tpPerc: 0.04, vars: null },
      USER_ID,
      true,
    )
    await flush()
    expect(res.status).to.equal(StatusEnum.ok)
    expect(bot.seen.posted.map((p: any) => p.method)).to.include('reloadBot')
  })
})
