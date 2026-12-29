process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec
 * `514.start-cut-off-by-a-restart-leaves-the-bot-locked`.
 *
 * Drives the REAL `Bot.findActiveBots` and `Bot.handleWorkerTerminate` off the
 * prototype, over an in-memory collection. Restarting a bot is recorded, not
 * run. Fixture ids are synthetic — this file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import sinon from 'sinon'
import {
  BotStatusEnum,
  BotType,
  DCATypeEnum,
  ExchangeEnum,
  StatusEnum,
} from '../../types'
import { botEventDb, botMessageDb, comboBotDb, dcaBotDb } from '../db/dbInit'
import RedisClient from '../db/redis'
import logger from '../utils/logger'
import Bot from './index'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const config = require('../config') as { BotServiceType?: string }

const USER_ID = '000000000000000000000514'
const HEDGE_ID = '0000000000000000000005aa'
const id = (n: number) => `0000000000000000000514${`${n}`.padStart(2, '0')}`

const row = (n: number, over: Record<string, any> = {}) => ({
  _id: id(n),
  userId: USER_ID,
  uuid: `uuid-${n}`,
  exchange: ExchangeEnum.binance,
  paperContext: false,
  status: BotStatusEnum.closed as BotStatusEnum,
  locked: true,
  isDeleted: false,
  deals: { active: 0, all: 0 },
  settings: { name: `Bot ${n}`, type: DCATypeEnum.regular },
  updated: new Date() as unknown,
  ...over,
})
type Row = ReturnType<typeof row> & { parentBotId?: string }

/** The few Mongo operators these queries use. An unknown one throws. */
const test1 = (value: any, cond: any): boolean => {
  if (cond === null || typeof cond !== 'object' || cond._bsontype) {
    return `${value}` === `${cond}`
  }
  return Object.entries(cond).every(([op, arg]: [string, any]) => {
    switch (op) {
      case '$ne':
        return value !== arg
      case '$gt':
        return typeof value === 'number' && value > arg
      case '$not':
        return !test1(value, arg)
      case '$exists':
        return (value !== undefined) === arg
      case '$in':
        return arg.some((a: any) => `${a}` === `${value}`)
      case '$nin':
        return !arg.some((a: any) => `${a}` === `${value}`)
      default:
        throw new Error(`Operator ${op} is not supported here`)
    }
  })
}
const matches = (r: any, filter: any): boolean =>
  Object.entries(filter ?? {}).every(([key, cond]: [string, any]) =>
    key === '$and'
      ? cond.every((c: any) => matches(r, c))
      : key === '$or'
        ? cond.some((c: any) => matches(r, c))
        : test1(
            key.split('.').reduce((v, k) => v?.[k], r),
            cond,
          ),
  )

/** Top level only: enough to notice a field the query does not ask for. */
const project = (r: any, fields: any) => {
  const keys = Object.keys(fields ?? {}).map((k) => k.split('.')[0])
  return keys.length
    ? Object.fromEntries(Object.entries(r).filter(([k]) => keys.includes(k)))
    : { ...r }
}

const MINUTE = 60 * 1000
const ago = (ms: number) => new Date(Date.now() - ms)

const flush = () => new Promise((r) => setTimeout(r, 5))

for (const type of [BotType.dca, BotType.combo] as const) {
  describe(`a start cut off by a restart: ${type} (spec 514)`, () => {
    let sandbox: sinon.SinonSandbox
    let rows: Row[]
    let resumed: string[]
    let messages: any[]
    let events: any[]
    let published: { channel: string; msg: any }[]
    let updates: any[]
    /** Bots still locked when the service began to take commands. */
    let lockedAtWindow: string[]
    const serviceType = config.BotServiceType

    const db = (type === BotType.combo ? comboBotDb : dcaBotDb) as any
    const other = (type === BotType.combo ? dcaBotDb : comboBotDb) as any
    const list = type === BotType.combo ? 'comboBots' : 'dcaBots'

    const get = (n: number) => rows.find((r) => r._id === id(n)) as Row

    const service = () => {
      const bot = Object.create((Bot as any).prototype)
      Object.assign(bot, {
        useBots: true,
        workers: [],
        bots: [],
        dcaBots: [],
        comboBots: [],
        hedgeComboBots: [],
        hedgeDcaBots: [],
        dcaBotDb,
        comboBotDb,
        handleLog: () => undefined,
        handleDebug: () => undefined,
        handleWarn: () => undefined,
        handleError: () => undefined,
        beginRestartWindow: () => {
          lockedAtWindow = rows.filter((r) => r.locked).map((r) => r._id)
        },
        beginRestartSpread: () => undefined,
        closeRestartWindow: () => undefined,
        restartPending: new Map(),
        handleBotRestartFromServiceStart: async (botId: string) => {
          resumed.push(botId)
        },
      })
      return bot
    }

    const startService = async () => {
      config.BotServiceType = type
      // The rest of the start (listeners, the window) is not under test.
      await service()
        .findActiveBots()
        .catch(() => undefined)
      await flush()
    }

    const killWorker = async (
      ids: string[],
      change: (bot: any) => void = () => undefined,
    ) => {
      const bot = service()
      bot.workers = [{ id: 7, bots: ids.length }]
      bot[list] = ids.map((botId) => ({ id: botId, worker: 7 }))
      change(bot)
      await bot.handleWorkerTerminate(7)
      await flush()
    }

    beforeEach(() => {
      sandbox = sinon.createSandbox()
      rows = []
      resumed = []
      messages = []
      events = []
      published = []
      updates = []
      lockedAtWindow = []
      sandbox.stub(db, 'readData').callsFake((async (f: any, fields: any) => {
        const result = rows
          .filter((r) => matches(r, f))
          .map((r) => project(r, fields))
        return {
          status: StatusEnum.ok,
          data: { result, count: result.length },
        }
      }) as any)
      sandbox.stub(db, 'updateData').callsFake(async (f: any, u: any) => {
        updates.push([f, u])
        const found = rows.find((r) => matches(r, f))
        // As `MongoCrud.updateData` does: every such write refreshes `updated`.
        if (found) Object.assign(found, u.$set ?? u, { updated: new Date() })
        return { status: StatusEnum.ok, data: found }
      })
      for (const m of ['readData', 'updateData']) {
        sandbox.stub(other, m).rejects(new Error('wrong collection'))
      }
      sandbox.stub(botMessageDb, 'createData').callsFake((async (m: any) => {
        messages.push(m)
        return { status: StatusEnum.ok, data: { _id: 'row-1' } }
      }) as any)
      sandbox.stub(botEventDb, 'createData').callsFake((async (e: any) => {
        events.push(e)
        return { status: StatusEnum.ok, data: e }
      }) as any)
      sandbox.stub(RedisClient, 'getInstance').resolves({
        publish: async (channel: string, msg: string) =>
          published.push({ channel, msg: JSON.parse(msg) }),
      } as any)
    })

    afterEach(() => {
      sandbox.restore()
      config.BotServiceType = serviceType
    })

    describe('service start (§4.1)', () => {
      it('unlocks the bot before any command is taken, and starts nothing', async () => {
        rows = [row(1)]
        await startService()
        expect(get(1).locked).to.equal(false)
        expect(get(1).status).to.equal(BotStatusEnum.closed)
        expect(lockedAtWindow).to.deep.equal([])
        expect(resumed).to.deep.equal([])
        expect(messages).to.have.length(1)
      })

      it('leaves running bots and bots with a deal to their normal resume', async () => {
        rows = [
          row(1, { status: BotStatusEnum.open }),
          row(2, { status: BotStatusEnum.range }),
          row(3, { status: BotStatusEnum.monitoring }),
          row(4, { status: BotStatusEnum.error }),
          row(5, { deals: { active: 1, all: 3 } }),
        ]
        await startService()
        expect([...resumed].sort()).to.deep.equal([1, 2, 3, 4, 5].map(id))
        expect(updates).to.deep.equal([])
        expect(messages).to.deep.equal([])
      })

      it('ignores deleted bots and bots that are not locked', async () => {
        rows = [row(1, { isDeleted: true }), row(2, { locked: false })]
        await startService()
        expect(updates).to.deep.equal([])
        expect(messages).to.deep.equal([])
      })

      it('reports once: the next service start finds nothing', async () => {
        rows = [row(1)]
        await startService()
        await startService()
        expect(messages).to.have.length(1)
      })
    })

    describe('worker death (§4.2)', () => {
      it('unlocks the bots of that worker only', async () => {
        rows = [row(1), row(2), row(3, { status: BotStatusEnum.open })]
        await killWorker([id(1), id(3)])
        expect(get(1).locked).to.equal(false)
        expect(get(2).locked).to.equal(true)
        expect(resumed).to.deep.equal([id(3)])
        expect(messages.map((m) => m.botId)).to.deep.equal([id(1)])
      })

      it('counts a bot in error with no deal, which that path closes', async () => {
        rows = [row(1, { status: BotStatusEnum.error })]
        await killWorker([id(1)])
        expect(get(1).locked).to.equal(false)
        expect(get(1).status).to.equal(BotStatusEnum.closed)
        expect(messages).to.have.length(1)
      })

      it('leaves a bot that is already loaded again', async () => {
        rows = [row(1)]
        await killWorker([id(1)], (bot) => {
          bot[list].push({ id: id(1), worker: 8 })
        })
        expect(get(1).locked).to.equal(true)
        expect(messages).to.deep.equal([])
      })
    })

    describe('the message (§4.3)', () => {
      it('says the start was interrupted, what to check, and to start again', async () => {
        rows = [row(1, { paperContext: true })]
        await startService()
        expect(messages[0]).to.include({
          userId: USER_ID,
          botId: id(1),
          botType: type,
          showUser: true,
          paperContext: true,
        })
        expect(messages[0].message)
          .to.contain("The bot's start was interrupted")
          .and.contain('Check your open orders and positions')
          .and.contain('start it again')
          .and.not.match(/no order/i)
        expect(published[0].channel).to.equal(`liveupdate${USER_ID}`)
        expect(published[0].msg.event).to.equal('bot sends message')
        expect(events).to.have.length(1)
        expect(events[0]).to.include({ botId: id(1), botType: type })
        expect(events[0].description).to.contain(messages[0].message)
      })

      if (type === BotType.dca) {
        it('speaks of the trade for a terminal trade', async () => {
          rows = [
            row(1, { settings: { name: 't', type: DCATypeEnum.terminal } }),
          ]
          await startService()
          expect(messages[0].message)
            .to.contain("Your trade's start was interrupted")
            .and.contain('Check your open orders and positions')
            .and.not.match(/no order/i)
          expect(messages[0].terminal).to.equal(true)
        })
      }

      it('lists a hedge side under the hedge bot and names the side', async () => {
        rows = [row(1, { parentBotId: HEDGE_ID })]
        await startService()
        expect(get(1).locked).to.equal(false)
        expect(messages[0]).to.include({
          botId: HEDGE_ID,
          botType:
            type === BotType.combo ? BotType.hedgeCombo : BotType.hedgeDca,
        })
        expect(messages[0].message)
          .to.contain('Bot 1')
          .and.contain('Check your open orders and positions')
          .and.not.match(/no order/i)
      })

      it('unlocks an archived bot without a message', async () => {
        rows = [row(1, { status: BotStatusEnum.archive })]
        await startService()
        expect(get(1).locked).to.equal(false)
        expect(messages).to.deep.equal([])
      })
    })

    describe('the age of the start (§4.3.1)', () => {
      const paths: [string, () => Promise<void>][] = [
        ['service start', () => startService()],
        ['worker death', () => killWorker([id(1)])],
      ]
      const silent: [string, unknown][] = [
        ['61 minutes old', ago(61 * MINUTE)],
        ['three weeks old', ago(21 * 24 * 60 * MINUTE)],
        ['of missing age', undefined],
        ['of null age', null],
        ['of unreadable age', 'not a date'],
      ]
      for (const [path, run] of paths) {
        for (const [name, updated] of silent) {
          it(`${path}: a start ${name} is unlocked with one log line only`, async () => {
            const warn = sandbox.stub(logger, 'warn')
            rows = [row(1, { updated })]
            await run()
            expect(get(1).locked).to.equal(false)
            // The unlock itself refreshed `updated`; the age is from before.
            expect(+new Date(get(1).updated as Date)).to.be.greaterThan(
              +ago(MINUTE),
            )
            expect(messages).to.deep.equal([])
            expect(events).to.deep.equal([])
            expect(published).to.deep.equal([])
            const lines = warn.args.filter(([m]) => `${m}`.includes(id(1)))
            expect(lines).to.have.length(1)
          })
        }

        it(`${path}: a start 59 minutes old is reported`, async () => {
          rows = [row(1, { updated: ago(59 * MINUTE) })]
          await run()
          expect(get(1).locked).to.equal(false)
          expect(messages).to.have.length(1)
          expect(events).to.have.length(1)
        })
      }

      it('decides for each bot on its own', async () => {
        rows = [row(1, { updated: ago(61 * MINUTE) }), row(2)]
        await startService()
        expect(rows.map((r) => r.locked)).to.deep.equal([false, false])
        expect(messages.map((m) => m.botId)).to.deep.equal([id(2)])
      })
    })

    describe('failure (§4.4)', () => {
      const open = () => row(9, { status: BotStatusEnum.open })

      it('a failed read does not stop the service start', async () => {
        rows = [row(1), open()]
        db.readData.restore()
        sandbox.stub(db, 'readData').callsFake(async (filter: any) => {
          if (filter.locked) throw new Error('read failed')
          const result = rows.filter((r) => matches(r, filter))
          return {
            status: StatusEnum.ok,
            data: { result, count: result.length },
          }
        })
        await startService()
        expect(resumed).to.deep.equal([id(9)])
        expect(messages).to.deep.equal([])
      })

      it('a failed unlock is not reported as done, and the others go on', async () => {
        rows = [row(1), row(2), open()]
        db.updateData.restore()
        sandbox.stub(db, 'updateData').callsFake(async (f: any, u: any) => {
          if (`${f._id}` === id(1)) {
            return { status: StatusEnum.notok, reason: 'no primary' }
          }
          const found = rows.find((r) => matches(r, f))
          if (found) Object.assign(found, u.$set)
          return { status: StatusEnum.ok, data: found }
        })
        await startService()
        expect(get(2).locked).to.equal(false)
        expect(messages.map((m) => m.botId)).to.deep.equal([id(2)])
        expect(resumed).to.deep.equal([id(9)])
      })

      it('a bot started again in between is left alone', async () => {
        rows = [row(1)]
        db.updateData.restore()
        sandbox.stub(db, 'updateData').callsFake(async (f: any) => {
          get(1).status = BotStatusEnum.open
          return {
            status: StatusEnum.ok,
            data: rows.find((r) => matches(r, f)),
          }
        })
        await startService()
        expect(messages).to.deep.equal([])
      })

      it('a failed message does not stop the service start', async () => {
        rows = [row(1), open()]
        ;(botMessageDb.createData as sinon.SinonStub).rejects(
          new Error('write failed'),
        )
        await startService()
        expect(get(1).locked).to.equal(false)
        expect(resumed).to.deep.equal([id(9)])
      })
    })
  })
}
