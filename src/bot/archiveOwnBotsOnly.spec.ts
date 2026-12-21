process.env.NODE_ENV = 'testing'

/**
 * Archiving or restoring only touches bots of the calling user: ids that are
 * not theirs are answered "Bot not found" and nothing is sent to the engine.
 *
 * Drives the REAL `setArchiveStatus` on an `Object.create`-d `Bot`; the DAOs
 * and the call to the bot service are stubbed.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { BotStatusEnum, BotType, StatusEnum } from '../../types'
import Bot from './index'

const OWN = '6a95f8f178c96e75a81d73b6'
const OTHER = '6a95f8f178c96e75a81d73b7'

const make = (status: BotStatusEnum) => {
  const bot: any = Object.create(Bot.prototype)
  const rows = [
    { _id: OWN, userId: 'me', status },
    { _id: OTHER, userId: 'someone', status: BotStatusEnum.open },
  ]
  const rec = { closed: [] as string[], events: [] as string[], updated: 0 }
  const dao = {
    readData: async (q: any) => ({
      status: StatusEnum.ok,
      reason: null,
      data: {
        result: q.coldArchived
          ? []
          : rows.filter(
              (r) => r.userId === q.userId && q._id.$in.includes(r._id),
            ),
      },
    }),
    updateManyData: async () => {
      rec.updated++
      return { status: StatusEnum.ok, reason: null, data: null }
    },
  }
  bot.dcaBotDb = dao
  bot.comboBotDb = dao
  bot.useBots = false
  bot.callExternalBotService = async (
    _t: unknown,
    _m: unknown,
    _r: unknown,
    ids: string[],
  ) => {
    rec.closed.push(...ids)
  }
  bot.botEventDb = {
    createData: async (e: any) => {
      rec.events.push(e.botId)
    },
  }
  return { bot, rec }
}

for (const type of [BotType.dca, BotType.combo]) {
  for (const archive of [true, false]) {
    const own = archive ? BotStatusEnum.closed : BotStatusEnum.archive
    describe(`${type} ${archive ? 'archive' : 'restore'}`, () => {
      it('refuses an id that is not the caller’s, with no side effect', async () => {
        const { bot, rec } = make(own)
        const r = await bot.setArchiveStatus('me', type, [OTHER], archive)
        expect(r.status).to.equal(StatusEnum.notok)
        expect(r.reason).to.equal('Bot not found')
        expect(rec).to.deep.equal({ closed: [], events: [], updated: 0 })
      })

      it('acts on the caller’s own bot only when ids are mixed', async () => {
        const { bot, rec } = make(own)
        const r = await bot.setArchiveStatus('me', type, [OWN, OTHER], archive)
        expect(r.status).to.equal(StatusEnum.ok)
        expect(rec.closed).to.deep.equal([OWN])
        expect(rec.events).to.deep.equal([OWN])
      })
    })
  }
}
