process.env.NODE_ENV = 'testing'

/**
 * A bot's uuid alone drives it through the unauthenticated `/trade_signal`
 * (stop and close at market, add or reduce funds, change pairs). So the REST
 * API may hand it only to a key that could make those changes itself: a write
 * key, and when it is restricted to one bot, only for that bot or its legs.
 * A read key, or a key restricted to another bot, gets the bot with `uuid: ''`.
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
    expect(uuidsOf(out)).to.deep.equal(['uuid-A', ''])
    expect(out[1].settings).to.deep.equal({ name: 'B' })
    expect(input[1].uuid).to.equal('uuid-B')
  })
  it('hedge legs follow their wrapper', () => {
    const hedge = {
      _id: 'botA',
      uuid: 'uuid-H',
      bots: [
        { _id: 'leg1', uuid: 'uuid-L1' },
        { _id: 'leg2', uuid: 'uuid-L2' },
      ],
    }
    const own = redactWebhookUuidsForApiKey(hedge, writeKeyOnA)
    expect(own.uuid).to.equal('uuid-H')
    expect(uuidsOf(own.bots)).to.deep.equal(['uuid-L1', 'uuid-L2'])
    const read = redactWebhookUuidsForApiKey(hedge, readKey)
    expect(read.uuid).to.equal('')
    expect(uuidsOf(read.bots)).to.deep.equal(['', ''])
  })
})

describe('bot GET routes do not leak webhook uuids to limited keys', () => {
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
    ['write key restricted to botA', writeKeyOnA, ['uuid-A', '']],
    ['unrestricted write key', writeKey, ['uuid-A', 'uuid-B']],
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
