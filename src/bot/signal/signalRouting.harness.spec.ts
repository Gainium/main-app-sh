process.env.NODE_ENV = 'testing'

/**
 * Spec 347 — every signal that reaches a known Signal Bot is logged, also
 * when the API refuses it before routing: a leg uuid, a non-signal action on
 * the container, a malformed payload. An unknown uuid is not logged.
 *
 * Drives the REAL `Bot.webhookProcess` (API side) with the DB layer stubbed.
 *
 * Run: `npm test` (mocha) from `core/`.
 */
import { describe, it, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { StatusEnum } from '../../../types'

const loadModule = createRequire(__filename)
const Bot = loadModule('../index').default
const dbInit = loadModule('../../db/dbInit')

const CONTAINER = '0000000000000000000c0347'

const harness = (target: unknown) => {
  const bot: any = Object.create(Bot.prototype)
  bot.useBots = false
  bot.handleWarn = () => undefined
  bot.handleDebug = () => undefined
  bot.webhookTarget = async (uuid: string) =>
    uuid === 'unknown' ? undefined : target
  bot.sendWebhookToService = async () => {
    throw new Error('must not be routed')
  }
  return bot
}

describe('spec 347 — signals refused at the API are logged against the Signal Bot', () => {
  const rows: any[] = []
  const notes: any[] = []
  const restore: Record<string, any> = {}

  beforeEach(() => {
    rows.length = 0
    notes.length = 0
    restore.read = dbInit.hedgeDCABotDb.readData
    restore.update = dbInit.hedgeDCABotDb.updateData
    restore.create = dbInit.signalLogDb.createData
    restore.finish = dbInit.signalLogDb.updateData
    dbInit.hedgeDCABotDb.readData = async () => ({
      status: StatusEnum.ok,
      reason: null,
      data: { result: { _id: CONTAINER, userId: 'u1', paperContext: true } },
    })
    dbInit.hedgeDCABotDb.updateData = async (filter: any, update: any) => {
      notes.push({ filter, update })
      return { status: StatusEnum.ok, reason: null, data: {} }
    }
    dbInit.signalLogDb.createData = async (doc: any) => {
      rows.push({ ...doc })
      return {
        status: StatusEnum.ok,
        reason: null,
        data: { _id: `${rows.length}` },
      }
    }
    dbInit.signalLogDb.updateData = async (filter: any, update: any) => {
      Object.assign(rows[+filter._id - 1], update.$set)
      return { status: StatusEnum.ok, reason: null, data: {} }
    }
  })

  afterEach(() => {
    dbInit.hedgeDCABotDb.readData = restore.read
    dbInit.hedgeDCABotDb.updateData = restore.update
    dbInit.signalLogDb.createData = restore.create
    dbInit.signalLogDb.updateData = restore.finish
  })

  it('a leg uuid is refused and logged against its container', async () => {
    const bot = harness({ type: 'dca', signal: 'leg', containerId: CONTAINER })
    const res = await bot.webhookProcess({ uuid: 'leg', action: 'startDeal' })
    expect(res.status).to.equal(StatusEnum.notok)
    expect(rows).to.have.length(1)
    expect(rows[0]).to.deep.include({
      botId: CONTAINER,
      userId: 'u1',
      outcome: 'refused',
      action: 'startDeal',
    })
    expect(rows[0].finishedAt).to.be.a('number')
    // lastSignal + unread problem on the container.
    expect(notes[0].update.$set.lastSignal.outcome).to.equal('refused')
    expect(notes[0].update.$inc).to.deep.equal({ unreadProblems: 1 })
  })

  it('a non-signal action on the container is logged', async () => {
    const bot = harness({
      type: 'dca',
      signal: 'container',
      containerId: CONTAINER,
    })
    const res = await bot.webhookProcess({ uuid: 'c', action: 'stopBot' })
    expect(res.status).to.equal(StatusEnum.notok)
    expect(rows[0]).to.deep.include({ outcome: 'refused', action: 'stopBot' })
  })

  it('a malformed payload with a usable uuid is logged', async () => {
    const bot = harness({
      type: 'dca',
      signal: 'container',
      containerId: CONTAINER,
    })
    const res = await bot.webhookProcess({ uuid: 'c', action: { bad: 1 } })
    expect(res.status).to.equal(StatusEnum.notok)
    expect(rows).to.have.length(1)
    expect(rows[0].outcome).to.equal('refused')
  })

  it('an unknown uuid is not logged', async () => {
    const bot = harness(undefined)
    bot.entityNotFound = () => ({
      status: StatusEnum.notok,
      reason: 'Bot not found',
      data: null,
    })
    await bot.webhookProcess({ uuid: 'unknown', action: 'strategy' })
    expect(rows).to.have.length(0)
  })
})
