process.env.NODE_ENV = 'testing'
import { describe, it } from 'mocha'
import { expect } from 'chai'
import Bot from './index'
import { OrderSizeTypeEnum, AddFundsTypeEnum, StatusEnum } from '../../types'

/**
 * Spec 456 §3 — the public API's chasing limit / split reaches the bot worker
 * as the same `execution` the dashboard's add funds dialog sends; a Combo deal
 * refuses it; a call without one posts exactly the args it posted before.
 */

const ok = <T>(data: T) => ({ status: StatusEnum.ok, reason: 'ok', data })

const harness = (combo = false) => {
  const bot: any = Object.create(Bot.prototype)
  const posted: any[] = []
  const trails: any[] = []
  const external: any[] = []
  bot.useBots = true
  bot.dcaBots = [{ id: 'b1', worker: 1, type: 'dca', paperContext: true }]
  bot.comboBots = [{ id: 'b1', worker: 1, type: 'combo', paperContext: true }]
  bot.dcaDealsDb = { readData: async () => ok({ result: { botId: 'b1' } }) }
  bot.comboDealsDb = bot.dcaDealsDb
  bot.getWorkerById = () => ({ postMessage: (m: any) => posted.push(m) })
  bot.recordChangeTrail = (t: any) => trails.push(t)
  bot.fundsDealIsCombo = async () => combo
  bot.callExternalBotService = async (...a: any[]) => {
    external.push(a)
    return ok('x')
  }
  return { bot, posted, trails, external }
}

const call = (bot: any, execution?: any, price?: string) =>
  bot.addDealFundsFromPublicApi(
    'u1',
    undefined,
    '100',
    OrderSizeTypeEnum.quote,
    undefined,
    AddFundsTypeEnum.fixed,
    'd1',
    undefined,
    price,
    undefined,
    execution,
  )

describe('spec 456 — add funds orderType threading', () => {
  it('§3.1 a chasing limit reaches addFundsForAllDeals as the execution, and the trail records it', async () => {
    const { bot, posted, trails } = harness()
    const execution = { mode: 'chase', repriceSec: 15 }
    const r = await call(bot, execution)
    expect(r.status).to.equal(StatusEnum.ok)
    expect(posted).to.have.length(1)
    expect(posted[0].method).to.equal('addFundsForAllDeals')
    expect(posted[0].args).to.deep.equal([
      '100',
      OrderSizeTypeEnum.quote,
      undefined,
      AddFundsTypeEnum.fixed,
      undefined,
      undefined,
      undefined,
      'd1',
      execution,
    ])
    expect(trails[0].changes[0].after.execution).to.deep.equal(execution)
  })

  it('§3.2 no orderType: the same args as before, plus a trailing undefined', async () => {
    const { bot, posted, trails } = harness()
    await call(bot, undefined, '50')
    expect(posted[0].args.slice(0, 8)).to.deep.equal([
      '100',
      OrderSizeTypeEnum.quote,
      undefined,
      AddFundsTypeEnum.fixed,
      undefined,
      '50',
      undefined,
      'd1',
    ])
    expect(posted[0].args[8]).to.equal(undefined)
    expect(trails[0].changes[0].after).to.not.have.property('execution')
  })

  it('§3.3 a Combo deal refuses a chasing limit / split, and nothing is posted', async () => {
    for (const execution of [{ mode: 'chase' }, { mode: 'split', slices: 3 }]) {
      const { bot, posted } = harness(true)
      const r = await call(bot, execution)
      expect(r.status).to.equal(StatusEnum.notok)
      expect(r.reason).to.match(/not supported for Combo deals/)
      expect(posted).to.have.length(0)
    }
  })

  it('§3.4 an invalid execution is refused before the worker', async () => {
    const { bot, posted } = harness()
    const r = await call(bot, { mode: 'split', slices: 99 })
    expect(r.status).to.equal(StatusEnum.notok)
    expect(r.reason).to.match(/slices must be a number between 2 and 50/)
    expect(posted).to.have.length(0)
  })

  it('§3.5 the API process forwards the execution to the bot service', async () => {
    const { bot, external } = harness()
    bot.useBots = false
    const execution = { mode: 'split', slices: 3 }
    await call(bot, execution)
    expect(external[0][1]).to.equal('addDealFundsWithExecutionFromPublicApi')
    expect(external[0][external[0].length - 1]).to.deep.equal(execution)
    await call(bot)
    expect(external[1][1]).to.equal('addDealFundsFromPublicApi')
  })

  it('§3.6 an older bots service (no such method) places nothing and the caller is told', async () => {
    const { bot, posted } = harness()
    bot.useBots = false
    // processInternalApiCall answers undefined for a method it does not have.
    bot.callExternalBotService = async () => null
    const r = await call(bot, { mode: 'chase' })
    expect(r.status).to.equal(StatusEnum.notok)
    expect(r.reason).to.match(/did not answer/)
    expect(posted).to.have.length(0)
  })

  it('§3.6 the bots service runs the new method as the old one', async () => {
    const { bot, posted } = harness()
    const r = await bot.processInternalApiCall({
      method: 'addDealFundsWithExecutionFromPublicApi',
      params: ['u1', undefined, '100', OrderSizeTypeEnum.quote, undefined, AddFundsTypeEnum.fixed, 'd1', undefined, undefined, false, { mode: 'chase' }],
    })
    expect(r.status).to.equal(StatusEnum.ok)
    expect(posted[0].args[8]).to.deep.equal({ mode: 'chase' })
  })
})
