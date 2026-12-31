process.env.NODE_ENV = 'testing'

/**
 * Spec 626: a bot whose exchange connection was removed can always be stopped,
 * and starting it is refused with the reason.
 *
 * Drives the REAL `changeStatus` on an `Object.create`-d `Bot` with empty
 * in-memory lists, which is what the service holds after a restart: the
 * loaders skip such bots. The DAOs, the worker start and the socket publish are
 * stubbed; the bot row lives in a tiny store that honours the update's filter.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { BotStatusEnum, BotType, StatusEnum } from '../../types'
import Bot from './index'

const ID = '6a95f8f178c96e75a81d73b6'
const GONE = 'removed-connection'
const LIVE = 'current-connection'

type Row = {
  _id: string
  userId: string
  status: BotStatusEnum
  previousStatus?: BotStatusEnum
  exchangeUUID: string
  exchangeUnassigned?: boolean
  exchange: string
  isDeleted?: boolean
  settings: Record<string, unknown>
  paperContext: boolean
}

const matches = (row: any, q: any) =>
  Object.entries(q).every(([k, v]: [string, any]) =>
    v && typeof v === 'object' && '$ne' in v ? row[k] !== v.$ne : row[k] === v,
  )

const make = (
  type: BotType,
  over: Partial<Row>,
  opts: { userReadFails?: boolean; beforeUpdate?: (r: Row) => void } = {},
) => {
  const row: Row = {
    _id: ID,
    userId: 'me',
    status: BotStatusEnum.error,
    exchangeUUID: GONE,
    exchangeUnassigned: true,
    exchange: 'paperBinance',
    settings: {},
    paperContext: true,
    ...over,
  }
  const rec = {
    created: 0,
    posted: [] as any[],
    events: [] as any[],
    published: [] as any[],
  }
  const dao = {
    readData: async (q: any) => ({
      status: StatusEnum.ok,
      reason: null,
      data: { result: matches(row, q) ? { ...row } : null },
    }),
    updateData: async (q: any, u: any, returnDoc?: boolean) => {
      opts.beforeUpdate?.(row)
      const hit = matches(row, q)
      if (hit) Object.assign(row, u.$set)
      return {
        status: StatusEnum.ok,
        reason: null,
        data: hit && returnDoc ? { ...row } : null,
      }
    },
  }
  const never = {
    readData: async () => {
      throw new Error('wrong collection')
    },
  }
  const bot: any = Object.create(Bot.prototype)
  bot.useBots = true
  bot.bots = []
  bot.dcaBots = []
  bot.comboBots = []
  bot.botDb = type === BotType.grid ? dao : never
  bot.dcaBotDb = type === BotType.dca ? dao : never
  bot.comboBotDb = type === BotType.combo ? dao : never
  bot.userDb = {
    readData: async () =>
      opts.userReadFails
        ? { status: StatusEnum.notok, reason: 'down', data: null }
        : {
            status: StatusEnum.ok,
            reason: null,
            data: { result: { exchanges: [{ uuid: LIVE }] } },
          },
  }
  bot.botEventDb = { createData: async (e: any) => rec.events.push(e) }
  bot.publishBotSettings = async (...a: any[]) => rec.published.push(a)
  bot.createNewBot = async () => {
    rec.created++
  }
  bot.getWorkerById = () => ({ postMessage: (m: any) => rec.posted.push(m) })
  bot.getBot = async () => ({
    status: StatusEnum.ok,
    reason: null,
    data: { ...row },
  })
  const set = (status: BotStatusEnum) =>
    bot.changeStatus('me', { id: ID, status, type }, true)
  return { bot, row, rec, set }
}

for (const type of [BotType.dca, BotType.combo, BotType.grid]) {
  describe(`${type} bot whose exchange was removed (spec 626)`, () => {
    it('§1.1 stops from error when the service no longer holds it', async () => {
      const { row, rec, set } = make(type, {})
      const r = await set(BotStatusEnum.closed)
      expect(r.reason).to.equal(null)
      expect(r.status).to.equal(StatusEnum.ok)
      expect(r.data.status).to.equal(BotStatusEnum.closed)
      expect(row.status).to.equal(BotStatusEnum.closed)
      expect(rec.created).to.equal(0)
    })

    it('§1.1 stops when the connection is missing but was never flagged', async () => {
      const { row, set } = make(type, { exchangeUnassigned: undefined })
      expect((await set(BotStatusEnum.closed)).status).to.equal(StatusEnum.ok)
      expect(row.status).to.equal(BotStatusEnum.closed)
    })

    it('§1.2 stops a flagged bot that still reads as running', async () => {
      const { row, set } = make(type, { status: BotStatusEnum.open })
      expect((await set(BotStatusEnum.closed)).status).to.equal(StatusEnum.ok)
      expect(row.status).to.equal(BotStatusEnum.closed)
    })

    it('§1.3 reports the stop once, in the history and to the dashboard', async () => {
      const { rec, set } = make(type, {})
      await set(BotStatusEnum.closed)
      expect(rec.events.map((e) => [e.botType, e.event, e.description])).to.eql(
        [[type, 'Status', 'error -> closed']],
      )
      expect(rec.published).to.have.length(1)
    })

    it('§1.4 leaves every other unloaded bot alone', async () => {
      const others: Partial<Row>[] = [
        // may still be loading, may have live orders
        { exchangeUUID: LIVE, exchangeUnassigned: undefined },
        {
          status: BotStatusEnum.open,
          exchangeUUID: LIVE,
          exchangeUnassigned: undefined,
        },
        { status: BotStatusEnum.open, exchangeUnassigned: undefined },
        { status: BotStatusEnum.archive },
        { status: BotStatusEnum.closed },
        { isDeleted: true },
        { userId: 'someone' },
      ]
      for (const over of others) {
        const { row, rec, set } = make(type, over)
        const before = { ...row }
        const r = await set(BotStatusEnum.closed)
        expect(r.reason).to.equal('Bot not found')
        expect(row).to.eql(before)
        expect(rec.events).to.eql([])
        expect(rec.published).to.eql([])
      }
    })

    it('§1.4 never overwrites a status that changed under the stop', async () => {
      const { row, rec, set } = make(
        type,
        {},
        { beforeUpdate: (r) => (r.status = BotStatusEnum.archive) },
      )
      const r = await set(BotStatusEnum.closed)
      expect(r.status).to.equal(StatusEnum.notok)
      expect(row.status).to.equal(BotStatusEnum.archive)
      expect(rec.events).to.eql([])
    })

    it('§1.5 without the user record, only the flag allows the stop', async () => {
      const flagged = make(type, {}, { userReadFails: true })
      await flagged.set(BotStatusEnum.closed)
      expect(flagged.row.status).to.equal(BotStatusEnum.closed)
      const plain = make(
        type,
        { exchangeUnassigned: undefined },
        { userReadFails: true },
      )
      await plain.set(BotStatusEnum.closed)
      expect(plain.row.status).to.equal(BotStatusEnum.error)
    })

    it('§2.1 refuses a start, with the reason, and stays closed', async () => {
      const { row, rec, set } = make(type, { status: BotStatusEnum.closed })
      const r = await set(BotStatusEnum.open)
      expect(r.status).to.equal(StatusEnum.notok)
      expect(r.reason).to.match(/exchange/i)
      expect(rec.created).to.equal(0)
      expect(row.status).to.equal(BotStatusEnum.closed)
    })

    it('§2.2 starts a bot on a current connection even if the old flag is left', async () => {
      const { rec, set } = make(type, {
        status: BotStatusEnum.closed,
        exchangeUUID: LIVE,
      })
      expect((await set(BotStatusEnum.open)).status).to.equal(StatusEnum.ok)
      expect(rec.created).to.equal(1)
    })

    it('§2.3 does not refuse a start when the user record cannot be read', async () => {
      const { rec, set } = make(
        type,
        { status: BotStatusEnum.closed },
        { userReadFails: true },
      )
      await set(BotStatusEnum.open)
      expect(rec.created).to.equal(1)
    })

    it('§3 a loaded bot still stops through its worker only', async () => {
      const { bot, row, rec, set } = make(type, {})
      const list = {
        [BotType.dca]: 'dcaBots',
        [BotType.combo]: 'comboBots',
        [BotType.grid]: 'bots',
      }[type as string] as string
      bot[list] = [{ id: ID, userId: 'me', worker: 1 }]
      await set(BotStatusEnum.closed)
      expect(rec.posted).to.have.length(1)
      expect(rec.posted[0].method).to.equal('setStatus')
      expect(row.status).to.equal(BotStatusEnum.error)
      expect(rec.events).to.eql([])
    })
  })
}
