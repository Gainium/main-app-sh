process.env.NODE_ENV = 'testing'
// `graphql/handlers/user` refuses to load without one; nothing here signs a token.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'trail-guard-test-secret'

/**
 * Spec 408 §7.1 — trailing on the GraphQL mutations. Bot create / change
 * (DCA, Combo, hedge), deal settings and add / reduce funds refuse what the
 * spec does not offer before the bot service is called, and hand the service
 * an accepted trailing execution unchanged.
 *
 * Driven over the real resolvers with a fake user lookup and a fake bot
 * service that records what it was given. No network, no Mongo, no Redis.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { StatusEnum } from '../../../types'
import { trailExecutionError } from './trailExecution'

const loadModule = createRequire(__filename)
// The config module may already be loaded by an earlier spec in the same
// mocha run, before this file set the secret; `user.ts` refuses to load without it.
{
  const config = loadModule('../../config')
  if (!config.JWT_SECRET) config.JWT_SECRET = process.env.JWT_SECRET
}
const USER_ID = '000000000000000000000a11'

const harness = () => {
  const calls: { method: string; args: unknown[] }[] = []
  const Bot = new Proxy(
    {},
    {
      get:
        (_t, method: string) =>
        async (...args: unknown[]) => {
          calls.push({ method, args })
          return { status: StatusEnum.ok, reason: null, data: { ok: true } }
        },
    },
  )
  const resolvers = loadModule('../resolvers').default(
    async () => ({
      status: StatusEnum.ok,
      data: { _id: USER_ID },
      reason: null,
    }),
    {},
    Bot,
  )
  const call = (mutation: string, input: unknown) =>
    resolvers.Mutation[mutation](
      null,
      { input },
      { token: 't', req: { user: { authorized: true } }, paperContext: false },
    )
  return { calls, call }
}

const bot = (extra: Record<string, unknown>) => ({
  id: 'bot1',
  name: 'bot',
  pair: ['BTCUSDT'],
  exchange: 'binance',
  exchangeUUID: 'u1',
  vars: { list: [], paths: [] },
  ...extra,
})

const funds = (extra: Record<string, unknown>) => ({
  botId: 'bot1',
  dealId: 'deal1',
  qty: '10',
  asset: 'quote',
  useLimitPrice: false,
  ...extra,
})

const trailEntry = {
  mode: 'chase',
  trail: true,
  trailPerc: 1,
  trailExpireMin: 60,
  trailOnExpire: 'cancel',
}

describe('spec 408 — trailing on the GraphQL mutations', () => {
  it('a DCA bot with a trailing base order and DCA orders reaches the service', async () => {
    const h = harness()
    const settings = bot({
      entryExecution: trailEntry,
      dcaExecution: { mode: 'market', trail: true, trailPerc: 0.5 },
    })
    const res = await h.call('createDCABot', settings)
    expect(res.status).to.equal(StatusEnum.ok)
    const sent = h.calls.find((c) => c.method === 'createDCABot')
    expect((sent?.args[1] as any).entryExecution).to.deep.equal(trailEntry)
  })

  const refused: [string, string, Record<string, unknown>, RegExp][] = [
    [
      'changeDCABot',
      'limit on a trailing base order',
      bot({ entryExecution: { mode: 'limit', trail: true } }),
      /^entryExecution: A trailing base order cannot use limit/,
    ],
    [
      'createDCABot',
      'trail on the take profit',
      bot({ tpExecution: { mode: 'market', trail: true } }),
      /^tpExecution: trail is not used on tpExecution: a trailing take profit is set with trailingTp and trailingTpPerc$/,
    ],
    [
      'createComboBot',
      'a Combo trailing base order',
      bot({ entryExecution: { mode: 'market', trail: true } }),
      /Combo bots have no trailing base order: minigrids do the averaging/,
    ],
    [
      'changeComboBot',
      'Combo trailing DCA orders',
      bot({ dcaExecution: { mode: 'market', trail: true } }),
      /Combo bots have no trailing DCA orders/,
    ],
    [
      'changeDCADealSettings',
      'chase-less mode on a deal',
      {
        botId: 'b',
        dealId: 'd',
        settings: { dcaExecution: { mode: 'split', trail: true } },
      },
      /Trailing DCA orders cannot use split order\. Use market or chasing limit/,
    ],
  ]
  for (const [mutation, name, input, message] of refused) {
    it(`${mutation} refuses ${name}`, async () => {
      const h = harness()
      const res = await h.call(mutation, input)
      expect(res.status).to.equal(StatusEnum.notok)
      expect(res.reason).to.match(message)
      expect(h.calls.map((c) => c.method)).to.not.include(mutation)
    })
  }

  it('a hedge bot names the leg', async () => {
    const h = harness()
    const res = await h.call('createHedgeDCABot', {
      long: bot({}),
      short: bot({ dcaExecution: { mode: 'market', trail: true } }),
    })
    expect(res.status).to.equal(StatusEnum.notok)
    expect(res.reason).to.match(
      /^Short bot: dcaExecution: Hedge bots have no trailing DCA orders$/,
    )
  })

  it('a Combo bot keeps its trailing take profit', async () => {
    const h = harness()
    const res = await h.call(
      'createComboBot',
      bot({ trailingTp: true, trailingTpPerc: '0.5' }),
    )
    expect(res.status).to.equal(StatusEnum.ok)
    const sent = h.calls.find((c) => c.method === 'createComboBot')
    expect(sent?.args[1]).to.deep.include({
      trailingTp: true,
      trailingTpPerc: '0.5',
    })
  })

  it('a trailing add funds reaches the service with its execution', async () => {
    const h = harness()
    const execution = { mode: 'split', slices: 3, trail: true, trailPerc: 2 }
    const res = await h.call('addDealFunds', funds({ execution }))
    expect(res.status).to.equal(StatusEnum.ok)
    const sent = h.calls.find((c) => c.method === 'addDealFunds')
    expect((sent?.args[4] as any).execution).to.deep.equal(execution)
  })

  it('a trailing reduce funds sends its execution; an untrailed one does not', async () => {
    const h = harness()
    const execution = { mode: 'chase', trail: true, trailExpireMin: 30 }
    expect(
      (await h.call('reduceDealFunds', funds({ execution }))).status,
    ).to.equal(StatusEnum.ok)
    const sent = h.calls.find((c) => c.method === 'reduceDealFunds')
    expect((sent?.args[4] as any).execution).to.deep.equal(execution)

    const plain = harness()
    await plain.call(
      'reduceDealFunds',
      funds({ execution: { mode: 'market' } }),
    )
    const plainSent = plain.calls.find((c) => c.method === 'reduceDealFunds')
    expect(plainSent?.args[4]).to.not.have.property('execution')
  })

  const fundsRefused: [string, Record<string, unknown>, RegExp][] = [
    [
      'addDealFunds',
      funds({ execution: { mode: 'market', trail: true }, combo: true }),
      /^Trailing add and reduce funds are for DCA deals only/,
    ],
    [
      'addDealFunds',
      funds({ execution: { mode: 'limit', trail: true }, limitPrice: '1' }),
      /^A trailing add funds cannot use limit/,
    ],
    [
      'addDealFunds',
      funds({
        execution: { mode: 'market', trail: true },
        useLimitPrice: true,
      }),
      /^A trailing add funds cannot use a limit price/,
    ],
    [
      'reduceDealFunds',
      funds({ execution: { mode: 'split', trail: true } }),
      /^A trailing reduce funds cannot use split order\. Use market or chasing limit$/,
    ],
    [
      'reduceDealFunds',
      funds({ execution: { mode: 'market', trail: true, trailPerc: 20 } }),
      /^trailPerc must be a number between 0\.1 and 10/,
    ],
  ]
  for (const [mutation, input, message] of fundsRefused) {
    it(`${mutation} refuses ${message.source.slice(1, 48)}`, async () => {
      const h = harness()
      const res = await h.call(mutation, input)
      expect(res.status).to.equal(StatusEnum.notok)
      expect(res.reason).to.match(message)
      expect(h.calls.map((c) => c.method)).to.not.include(mutation)
    })
  }

  it('null trail fields count as absent', () => {
    expect(
      trailExecutionError(
        { mode: 'market', trail: null, trailPerc: null },
        'tp',
      ),
    ).to.equal(null)
  })
})
