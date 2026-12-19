process.env.NODE_ENV = 'testing'

/**
 * Spec 447: a split is recorded on the source deal's change trail, with the
 * deals that took its place and whether they were asked to copy its TP/SL.
 *
 * Drives the REAL `Bot.splitTerminalDeal` off the prototype; collaborators are
 * stubs. Fixture ids are synthetic — this file is public.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import Bot from './index'
import { StatusEnum } from '../../types'

const USER_ID = 'user-1'
const SOURCE_BOT = 'bot-src'
const DEAL_ID = 'deal-src'

const harness = (failAt?: number) => {
  const trail: any[] = []
  const bot: any = Object.create((Bot as any).prototype)
  let n = 0
  bot.prepareDCABot = async () => ({
    status: StatusEnum.ok,
    data: { settings: {}, vars: null },
  })
  bot.botProtectionNumbersRefusal = () => null
  bot.closeDCADeal = async () => ({ status: StatusEnum.ok })
  bot.dcaBotDb = {
    readData: async () => ({
      status: StatusEnum.ok,
      data: { result: { status: 'closed' } },
    }),
  }
  bot.createDCABot = async () => {
    n += 1
    if (failAt === n) {
      return { status: StatusEnum.notok, reason: 'refused', data: null }
    }
    return { status: StatusEnum.ok, data: { _id: `piece-${n}` } }
  }
  bot.handleWarn = () => undefined
  bot.recordChangeTrail = (entry: unknown) => trail.push(entry)
  return { bot, trail }
}

describe('splitTerminalDeal change trail', () => {
  it('records the split, its new deals and the copy choice', async () => {
    const { bot, trail } = harness()
    const res = await bot.splitTerminalDeal(
      USER_ID,
      SOURCE_BOT,
      DEAL_ID,
      [{}, {}],
      false,
      true,
    )
    expect(res.status).to.equal(StatusEnum.ok)
    expect(trail).to.have.length(1)
    expect(trail[0]).to.include({
      userId: USER_ID,
      botId: SOURCE_BOT,
      dealId: DEAL_ID,
      scope: 'deal',
      action: 'split_deal',
      paperContext: false,
    })
    expect(trail[0].changes).to.deep.equal([
      {
        path: 'split',
        before: null,
        after: {
          requested: 2,
          created: ['piece-1', 'piece-2'],
          copyExits: true,
        },
      },
    ])
  })

  it('records "start with none" as copyExits false', async () => {
    const { bot, trail } = harness()
    await bot.splitTerminalDeal(USER_ID, SOURCE_BOT, DEAL_ID, [{}, {}], true)
    expect(trail[0].changes[0].after.copyExits).to.equal(false)
    expect(trail[0].paperContext).to.equal(true)
  })

  it('records a split that stopped part way, with what was created', async () => {
    const { bot, trail } = harness(2)
    const res = await bot.splitTerminalDeal(
      USER_ID,
      SOURCE_BOT,
      DEAL_ID,
      [{}, {}, {}],
      false,
      true,
    )
    expect(res.status).to.equal(StatusEnum.notok)
    expect(trail).to.have.length(1)
    expect(trail[0].changes[0].after).to.deep.equal({
      requested: 3,
      created: ['piece-1'],
      copyExits: true,
    })
  })

  it('records nothing when a piece is refused before the deal is closed', async () => {
    const { bot, trail } = harness()
    bot.prepareDCABot = async () => ({
      status: StatusEnum.notok,
      reason: 'bad',
      data: null,
    })
    await bot.splitTerminalDeal(USER_ID, SOURCE_BOT, DEAL_ID, [{}, {}], false)
    expect(trail).to.have.length(0)
  })
})
