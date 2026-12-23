process.env.NODE_ENV = 'testing'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'spec-580-test-secret'

/**
 * Main-app spec 580 — bot webhook addresses on request, replaceable, and
 * protected by a secret. Drives the real `Bot` methods off the prototype over
 * in-memory DB fakes: no Mongo, no Redis, no worker threads.
 *
 * Run: `cd core && npm test`
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import Bot from './index'
import { BotType, StatusEnum } from '../../types'
import {
  WEBHOOK_SECRET_MISMATCH,
  WEBHOOK_SECRET_MISSING,
  noticeWindowOpen,
  receivedWebhookDescription,
  secretNoticeDue,
  webhookAuditDescription,
  webhookSecretRefusal,
  type SecretNoticeGate,
} from './webhookAddress'
import { sealSignalSecretLocal } from './signal/signalSecret'

/** Synthetic ids — this file is public. */
const USER_ID = 'user-580'
const BOT_ID = '000000000000000000000580'
const UUID = '00000000-0000-4000-8000-000000000580'
const DAY = 24 * 60 * 60 * 1000

describe('spec 580 — webhookSecretRefusal', () => {
  it('lets everything through when the bot does not require a secret', () => {
    expect(webhookSecretRefusal(false, undefined, undefined)).to.equal(undefined)
    expect(webhookSecretRefusal(false, 'x', 'y')).to.equal(undefined)
  })
  it('refuses a missing or empty secret', () => {
    expect(webhookSecretRefusal(true, undefined, 'abc')).to.equal(
      WEBHOOK_SECRET_MISSING,
    )
    expect(webhookSecretRefusal(true, '', 'abc')).to.equal(
      WEBHOOK_SECRET_MISSING,
    )
    expect(webhookSecretRefusal(true, 42, 'abc')).to.equal(
      WEBHOOK_SECRET_MISSING,
    )
  })
  it('refuses a wrong secret, and refuses all when none is stored', () => {
    expect(webhookSecretRefusal(true, 'abd', 'abc')).to.equal(
      WEBHOOK_SECRET_MISMATCH,
    )
    expect(webhookSecretRefusal(true, 'abc', undefined)).to.equal(
      WEBHOOK_SECRET_MISMATCH,
    )
  })
  it('passes the right secret', () => {
    expect(webhookSecretRefusal(true, 'abc', 'abc')).to.equal(undefined)
  })
})

describe('spec 580 — texts', () => {
  it('names the sender address in the received event', () => {
    expect(receivedWebhookDescription('203.0.113.9')).to.equal(
      'Received webhook action from 203.0.113.9',
    )
    expect(receivedWebhookDescription(undefined)).to.equal(
      'Received webhook action',
    )
  })
  it('names how and where an address was viewed', () => {
    expect(
      webhookAuditDescription('Webhook UUID viewed', {
        via: 'apiKey',
        keyId: 'k1',
        ip: '203.0.113.9',
      }),
    ).to.equal('Webhook UUID viewed through API key (k1) from 203.0.113.9')
    expect(
      webhookAuditDescription('Webhook UUID viewed', { via: 'dashboard' }),
    ).to.equal('Webhook UUID viewed through the dashboard')
  })
})

describe('spec 580 — 7-day opt-in notice', () => {
  const gate = (start: number, claimed = new Set<string>()): SecretNoticeGate => ({
    windowStart: async () => start,
    claimDay: async (kind, id) => {
      const k = `${kind}:${id}`
      if (claimed.has(k)) return false
      claimed.add(k)
      return true
    },
  })
  it('is open for 7 days from the first signal seen', () => {
    expect(noticeWindowOpen(0, 6 * DAY)).to.equal(true)
    expect(noticeWindowOpen(0, 7 * DAY)).to.equal(false)
    expect(noticeWindowOpen(NaN, 0)).to.equal(false)
  })
  it('fires once per bot per day inside the window', async () => {
    const g = gate(0)
    expect(await secretNoticeDue('bot', 'a', DAY, g)).to.equal(true)
    expect(await secretNoticeDue('bot', 'a', DAY, g)).to.equal(false)
    expect(await secretNoticeDue('bot', 'b', DAY, g)).to.equal(true)
  })
  it('never fires after the window', async () => {
    expect(await secretNoticeDue('bot', 'a', 8 * DAY, gate(0))).to.equal(false)
  })
  it('fails closed when the gate errors', async () => {
    const broken: SecretNoticeGate = {
      windowStart: async () => {
        throw new Error('redis down')
      },
      claimDay: async () => true,
    }
    expect(await secretNoticeDue('bot', 'a', 0, broken)).to.equal(false)
  })
})

/** A `Bot` over fakes: one DCA bot row, events captured. */
const harness = (row: Record<string, unknown>) => {
  const events: any[] = []
  const writes: any[] = []
  const bot: any = Object.create((Bot as any).prototype)
  const db = {
    readData: async (filter: any) => {
      const match =
        (filter._id === undefined || `${filter._id}` === `${row._id}`) &&
        (filter.uuid === undefined || filter.uuid === row.uuid) &&
        (filter.userId === undefined || filter.userId === row.userId)
      return {
        status: StatusEnum.ok,
        reason: null,
        data: { result: match ? { ...row } : null },
      }
    },
    updateData: async (filter: any, update: any) => {
      writes.push({ filter, update })
      if (filter.uuid !== undefined && filter.uuid !== row.uuid) {
        return { status: StatusEnum.ok, reason: null, data: null }
      }
      Object.assign(row, update.$set)
      return { status: StatusEnum.ok, reason: null, data: row }
    },
  }
  bot.dcaBotDb = db
  bot.comboBotDb = db
  bot.botEventDb = { createData: async (e: any) => events.push(e) }
  bot.dcaBots = []
  bot.comboBots = []
  bot.hedgeComboBots = []
  bot.hedgeDcaBots = []
  return { bot, events, writes, row }
}

const audit = { via: 'dashboard' as const, ip: '198.51.100.7' }

describe('spec 580 — botWebhook (reveal)', () => {
  it('returns the address and writes an audit event', async () => {
    const { bot, events } = harness({
      _id: BOT_ID,
      userId: USER_ID,
      uuid: UUID,
    })
    const res = await bot.botWebhook(USER_ID, BOT_ID, BotType.dca, audit)
    expect(res.status).to.equal(StatusEnum.ok)
    expect(res.data).to.deep.equal({
      uuid: UUID,
      secretRequired: false,
      secret: null,
    })
    expect(events).to.have.length(1)
    expect(events[0].description).to.equal(
      'Webhook UUID viewed through the dashboard from 198.51.100.7',
    )
  })
  it('returns the secret in clear when the bot requires one', async () => {
    const { bot } = harness({
      _id: BOT_ID,
      userId: USER_ID,
      uuid: UUID,
      webhookSecretRequired: true,
      webhookSecret: sealSignalSecretLocal('s3cret'),
    })
    const res = await bot.botWebhook(USER_ID, BOT_ID, BotType.dca, audit)
    expect(res.data.secretRequired).to.equal(true)
    expect(res.data.secret).to.equal('s3cret')
  })
  it("refuses another user's bot and grid bots, writing nothing", async () => {
    const { bot, events } = harness({
      _id: BOT_ID,
      userId: USER_ID,
      uuid: UUID,
    })
    const other = await bot.botWebhook('someone-else', BOT_ID, BotType.dca, audit)
    expect(other.status).to.equal(StatusEnum.notok)
    const grid = await bot.botWebhook(USER_ID, BOT_ID, BotType.grid, audit)
    expect(grid.status).to.equal(StatusEnum.notok)
    expect(events).to.have.length(0)
  })
})

describe('spec 580 — regenerateBotWebhook', () => {
  it('gives the bot a new v4 address and audits it', async () => {
    const { bot, row, events } = harness({
      _id: BOT_ID,
      userId: USER_ID,
      uuid: UUID,
    })
    const res = await bot.regenerateBotWebhook(USER_ID, BOT_ID, BotType.dca, audit)
    expect(res.status).to.equal(StatusEnum.ok)
    expect(res.data).to.match(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
    expect(res.data).to.not.equal(UUID)
    expect(row.uuid).to.equal(res.data)
    expect(events[0].description).to.match(/^Webhook UUID replaced/)
  })
})

describe('spec 580 — setBotWebhookSecret', () => {
  it('turns the secret on, stores it sealed and returns it in clear', async () => {
    const { bot, row, events } = harness({
      _id: BOT_ID,
      userId: USER_ID,
      uuid: UUID,
    })
    const res = await bot.setBotWebhookSecret(USER_ID, BOT_ID, BotType.dca, audit)
    expect(res.status).to.equal(StatusEnum.ok)
    expect(res.data).to.have.length(40)
    expect(row.webhookSecretRequired).to.equal(true)
    expect(row.webhookSecret).to.be.a('string').and.not.equal(res.data)
    expect(events[0].description).to.match(/^Webhook secret turned on/)
    const again = await bot.setBotWebhookSecret(USER_ID, BOT_ID, BotType.dca, audit)
    expect(again.data).to.not.equal(res.data)
    expect(events[1].description).to.match(/^Webhook secret replaced/)
  })
})

describe('spec 580 — secret checked at the API', () => {
  const required = () =>
    harness({
      _id: BOT_ID,
      userId: USER_ID,
      uuid: UUID,
      webhookSecretRequired: true,
      webhookSecret: sealSignalSecretLocal('s3cret'),
    })
  it('refuses a missing secret and records it on the bot', async () => {
    const { bot, events } = required()
    const d: any = { uuid: UUID, action: 'stopBot', sourceIp: '203.0.113.9' }
    const bad = await bot.botWebhookSecretRefusal(BotType.dca, d)
    expect(bad).to.equal(WEBHOOK_SECRET_MISSING)
    expect(events[0].description).to.match(/refused from 203\.0\.113\.9/)
  })
  it('refuses a wrong secret and redacts what was sent', async () => {
    const { bot } = required()
    const d: any = { uuid: UUID, action: 'stopBot', secret: 'nope' }
    expect(await bot.botWebhookSecretRefusal(BotType.dca, d)).to.equal(
      WEBHOOK_SECRET_MISMATCH,
    )
    expect(d.secret).to.not.equal('nope')
  })
  it('passes the right secret and redacts it', async () => {
    const { bot } = required()
    const d: any = { uuid: UUID, action: 'stopBot', secret: 's3cret' }
    expect(await bot.botWebhookSecretRefusal(BotType.dca, d)).to.equal(
      undefined,
    )
    expect(d.secret).to.not.equal('s3cret')
  })
})

describe('spec 580 — running bot found after its address was replaced', () => {
  it('falls back to Mongo and refreshes the in-memory entry', async () => {
    const { bot } = harness({ _id: BOT_ID, userId: USER_ID, uuid: UUID })
    bot.dcaBots = [{ id: BOT_ID, uuid: 'old-uuid', userId: USER_ID }]
    const hit = await bot.liveBotForUuid(UUID)
    expect(hit?.id).to.equal(BOT_ID)
    expect(bot.dcaBots[0].uuid).to.equal(UUID)
  })
  it('finds nothing for an address no bot holds', async () => {
    const { bot } = harness({ _id: BOT_ID, userId: USER_ID, uuid: UUID })
    bot.dcaBots = [{ id: BOT_ID, uuid: UUID, userId: USER_ID }]
    expect(await bot.liveBotForUuid('old-uuid')).to.equal(undefined)
  })
})

describe('spec 580 — a new bot requires its secret', () => {
  it('is created with a sealed secret and the flag on', async () => {
    const models = (await import('../db/model')).default
    const doc: any = new models.dcaBot({ userId: USER_ID, uuid: UUID })
    await doc.validate().catch(() => undefined)
    expect(doc.webhookSecretRequired).to.equal(true)
    expect(doc.webhookSecret).to.be.a('string').and.have.length.above(10)
  })
  it('leaves a document that already carries a secret alone', async () => {
    const models = (await import('../db/model')).default
    const doc: any = new models.comboBot({
      userId: USER_ID,
      uuid: UUID,
      webhookSecret: 'sealed-elsewhere',
    })
    await doc.validate().catch(() => undefined)
    expect(doc.webhookSecret).to.equal('sealed-elsewhere')
  })
})

describe('spec 580 — GraphQL bot types never answer the address', () => {
  it('blanks uuid on every bot type', async () => {
    const { typeResolvers } = await import('../graphql/resolvers')
    for (const t of [
      'fullBot',
      'fullDCABot',
      'fullComboBot',
      'fullHedgeComboBot',
    ] as const) {
      expect((typeResolvers as any)[t].uuid({ uuid: UUID })).to.equal('')
    }
  })
})

describe('spec 580 — the API stamps the sender address', () => {
  it('over anything the sender put there', async () => {
    const bot: any = Object.create((Bot as any).prototype)
    bot.useBots = false
    bot.webhookTarget = async () => undefined
    bot.handleWarn = () => undefined
    const d: any = { uuid: UUID, action: 'stopBot', sourceIp: '1.1.1.1' }
    await bot.webhookProcess(d, false, '203.0.113.9')
    expect(d.sourceIp).to.equal('203.0.113.9')
    const e: any = { uuid: UUID, action: 'stopBot', sourceIp: '1.1.1.1' }
    await bot.webhookProcess(e, false, undefined)
    expect(e).to.not.have.property('sourceIp')
  })
})

describe('spec 580 — GraphQL reveal is owner-only', () => {
  const run = async (token: string, authorized: boolean) => {
    const calls: unknown[][] = []
    const fakeBot: any = {
      botWebhook: async (...a: unknown[]) => {
        calls.push(a)
        return { status: StatusEnum.ok, reason: null, data: {} }
      },
    }
    const factory = (await import('../graphql/resolvers')).default as any
    const r = factory(
      async () => ({ status: StatusEnum.ok, reason: null, data: { _id: USER_ID } }),
      undefined,
      fakeBot,
    )
    const res = await r.Query.botWebhook(
      null,
      { input: { botId: BOT_ID, botType: 'dca' } },
      { token, ip: '198.51.100.7', req: { user: { authorized } } },
    )
    return { res, calls }
  }
  it('refuses the demo token', async () => {
    const { res, calls } = await run('demo', true)
    expect(res.status).to.equal(StatusEnum.notok)
    expect(calls).to.have.length(0)
  })
  it('refuses a session that is not authorized', async () => {
    const { res, calls } = await run('t', false)
    expect(res.status).to.equal(StatusEnum.notok)
    expect(calls).to.have.length(0)
  })
  it('answers the owner and audits the dashboard session', async () => {
    const { calls } = await run('t', true)
    expect(calls).to.have.length(1)
    expect(calls[0].slice(0, 3)).to.deep.equal([USER_ID, BOT_ID, 'dca'])
    expect(calls[0][3]).to.include({ via: 'dashboard', ip: '198.51.100.7' })
  })
})
