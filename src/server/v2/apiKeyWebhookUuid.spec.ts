process.env.NODE_ENV = 'testing'

/**
 * A bot's uuid alone drives it through `/trade_signal` (stop and close at
 * market, add or reduce funds, change pairs). Main-app spec 580: no bot read
 * hands it to any API key; a write key that may drive the bot asks
 * `GET /api/v2/bots/:botType/webhook`, which `apiKeyMayReadWebhookUuid` gates.
 */
import { describe, it, afterEach } from 'mocha'
import { expect } from 'chai'
import sinon from 'sinon'
import v2API from './api'
import allAPI from '../api'
import { dcaBotDb } from '../../db/dbInit'
import { hedgeDbFor } from './hedge'
import {
  apiKeyMayReadWebhookUuid,
  redactWebhookUuidsForApiKey,
} from '../../bot/redactBotCredentials'
import { BotType, StatusEnum } from '../../../types'

const botA = () => ({ _id: 'botA', uuid: 'uuid-A', settings: { name: 'A' } })
const botB = () => ({ _id: 'botB', uuid: 'uuid-B', settings: { name: 'B' } })

const readKey = { id: 'u1', permission: 'read' }
const readKeyOnA = { id: 'u1', permission: 'read', keyBotId: 'botA' }
const writeKey = { id: 'u1', permission: 'write' }
const writeKeyOnA = { id: 'u1', permission: 'write', keyBotId: 'botA' }

const bq = () => ({ base: {}, quote: {} })
const hedgeBalances = () => ({
  long: { base: {}, quote: {} },
  short: { base: {}, quote: {} },
})

const uuidsOf = (bots: { uuid?: string }[]) => bots.map((b) => b.uuid)

const call = async (handler: any, userData: any, extra: any = {}) => {
  let body: any
  const req: any = {
    userData,
    query: {},
    params: {},
    body: {},
    fieldSelection: null,
    paperContext: false,
    get: () => undefined,
    ...extra,
  }
  const res: any = {
    status() {
      return this
    },
    send(b: unknown) {
      body = b
      return this
    },
    json(b: unknown) {
      body = b
      return this
    },
  }
  await handler(req, res)
  // v1 handlers resolve their promise after returning.
  await new Promise((r) => setImmediate(r))
  return body
}

describe('webhook uuid vs API key scope', () => {
  it('a read key may not read any uuid', () => {
    expect(apiKeyMayReadWebhookUuid(readKey, 'botA')).to.be.false
    expect(apiKeyMayReadWebhookUuid(readKeyOnA, 'botA')).to.be.false
  })
  it('an unrestricted write key may read every uuid', () => {
    expect(apiKeyMayReadWebhookUuid(writeKey, 'botB')).to.be.true
  })
  it('a write key restricted to one bot reads only that bot and its legs', () => {
    expect(apiKeyMayReadWebhookUuid(writeKeyOnA, 'botA')).to.be.true
    expect(apiKeyMayReadWebhookUuid(writeKeyOnA, 'leg1', 'botA')).to.be.true
    expect(apiKeyMayReadWebhookUuid(writeKeyOnA, 'botB')).to.be.false
    expect(apiKeyMayReadWebhookUuid(writeKeyOnA, 'leg2', 'botB')).to.be.false
  })
  it('blanks only uuid, leaves the rest, and does not mutate the input', () => {
    const input = [botA(), botB()]
    const out = redactWebhookUuidsForApiKey(input, writeKeyOnA)
    expect(uuidsOf(out)).to.deep.equal(['', ''])
    expect(out[1].settings).to.deep.equal({ name: 'B' })
    expect(input[1].uuid).to.equal('uuid-B')
  })
  it('drops a stored secret from the bot', () => {
    const out = redactWebhookUuidsForApiKey(
      { ...botA(), webhookSecret: 'sealed', signalSecret: 'sealed' },
      writeKey,
    ) as Record<string, unknown>
    expect(out).to.not.have.property('webhookSecret')
    expect(out).to.not.have.property('signalSecret')
  })
  it('hedge legs are blanked too, for every key', () => {
    const hedge = {
      _id: 'botA',
      uuid: 'uuid-H',
      bots: [
        { _id: 'leg1', uuid: 'uuid-L1' },
        { _id: 'leg2', uuid: 'uuid-L2' },
      ],
    }
    const own = redactWebhookUuidsForApiKey(hedge, writeKeyOnA)
    expect(own.uuid).to.equal('')
    expect(uuidsOf(own.bots)).to.deep.equal(['', ''])
    const read = redactWebhookUuidsForApiKey(hedge, readKey)
    expect(read.uuid).to.equal('')
    expect(uuidsOf(read.bots)).to.deep.equal(['', ''])
  })
})

describe('bot GET routes do not hand webhook uuids to any key', () => {
  afterEach(() => sinon.restore())

  const v2 = v2API()

  const stubDcaList = () =>
    sinon.stub(dcaBotDb, 'readData').resolves({
      status: StatusEnum.ok,
      reason: null,
      data: { result: [botA(), botB()], count: 2 },
    } as any)

  const cases: [string, any, string[]][] = [
    ['read key', readKey, ['', '']],
    ['read key restricted to botA', readKeyOnA, ['', '']],
    ['write key restricted to botA', writeKeyOnA, ['', '']],
    ['unrestricted write key', writeKey, ['', '']],
  ]

  for (const [name, key, expected] of cases) {
    it(`GET /api/v2/bots/dca — ${name}`, async () => {
      stubDcaList()
      const body = await call(v2.get.get('/api/v2/bots/dca')!.handler, key)
      expect(uuidsOf(body.data)).to.deep.equal(expected)
    })

    it(`GET /api/v1 /api/bots/dca — ${name}`, async () => {
      const fakeBot: any = {
        getPublicBotList: async () => ({
          status: StatusEnum.ok,
          reason: null,
          data: {
            page: 1,
            totalPages: 1,
            totalResults: 2,
            result: [botA(), botB()],
          },
        }),
      }
      const v1 = allAPI(undefined, fakeBot)
      const body = await call(v1.get.get('/api/bots/dca')!, key)
      expect(uuidsOf(body.data.result)).to.deep.equal(expected)
    })
  }

  it('GET /api/v2/bots/:botType/details — read key gets no uuid', async () => {
    sinon.stub(dcaBotDb, 'readData').resolves({
      status: StatusEnum.ok,
      reason: null,
      data: { result: botA() },
    } as any)
    const body = await call(
      v2.get.get('/api/v2/bots/:botType/details')!.handler,
      readKey,
      { params: { botType: 'dca' }, query: { botId: 'botA' } },
    )
    expect(body.data.uuid).to.equal('')
  })

  it('GET /api/v2/bots/hedgeCombo — read key gets no wrapper or leg uuid', async () => {
    sinon.stub(hedgeDbFor(BotType.hedgeCombo as any), 'readData').resolves({
      status: StatusEnum.ok,
      reason: null,
      data: {
        result: [
          {
            _id: 'h1',
            uuid: 'uuid-H',
            currentBalances: hedgeBalances(),
            initialBalances: hedgeBalances(),
            symbol: {},
            assets: {
              long: { used: bq(), required: bq() },
              short: { used: bq(), required: bq() },
            },
            // Legs without settings pass through the serializer as stored.
            bots: [
              { _id: 'leg1', uuid: 'uuid-L1' },
              { _id: 'leg2', uuid: 'uuid-L2' },
            ],
          },
        ],
        count: 1,
      },
    } as any)
    const body = await call(
      v2.get.get('/api/v2/bots/hedgeCombo')!.handler,
      readKey,
    )
    expect(body.data[0].uuid).to.equal('')
    expect(uuidsOf(body.data[0].bots)).to.deep.equal(['', ''])
  })
})

describe('GET /api/v2/bots/:botType/webhook (main-app spec 580)', () => {
  const reveal = (key: any, calls: any[], botId = 'botA') => {
    const fakeBot: any = {
      botWebhook: async (...args: any[]) => {
        calls.push(args)
        return {
          status: StatusEnum.ok,
          reason: null,
          data: { uuid: 'uuid-A', secretRequired: true, secret: 's' },
        }
      },
    }
    const v2 = v2API(undefined, fakeBot)
    return call(v2.get.get('/api/v2/bots/:botType/webhook')!.handler, key, {
      params: { botType: 'dca' },
      query: { botId },
      headers: { token: 'key-1', 'user-agent': 'ua' },
      socket: { remoteAddress: '203.0.113.9' },
    })
  }

  it('refuses a read key without asking for the bot', async () => {
    const calls: any[] = []
    const body = await reveal(readKey, calls)
    expect(body.status).to.equal(StatusEnum.notok)
    expect(calls).to.have.length(0)
  })

  it('refuses a write key restricted to another bot', async () => {
    const calls: any[] = []
    const body = await reveal(writeKeyOnA, calls, 'botB')
    expect(body.status).to.equal(StatusEnum.notok)
    expect(calls).to.have.length(0)
  })

  it('answers a write key and audits it as that key', async () => {
    const calls: any[] = []
    const body = await reveal(writeKeyOnA, calls)
    expect(body.data.uuid).to.equal('uuid-A')
    expect(calls).to.have.length(1)
    const [userId, botId, botType, audit] = calls[0]
    expect([userId, botId, botType]).to.deep.equal(['u1', 'botA', 'dca'])
    expect(audit).to.include({ via: 'apiKey', keyId: 'key-1' })
  })
})
