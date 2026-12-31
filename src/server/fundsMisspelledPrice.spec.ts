process.env.NODE_ENV = 'testing'

/**
 * Spec 536: an add / reduce funds call that misspells `price`, or asks for a
 * limit without one, is refused instead of filling at market. The real v1 and
 * v2 handlers run over a stubbed engine: no Mongo, no workers.
 */
import { describe, it, before, after, beforeEach } from 'mocha'
import { expect } from 'chai'
import { StatusEnum } from '../../types'
import { dcaDealsDb } from '../db/dbInit'
import v1Routes from './api'
import v2Routes from './v2/api'

type Obj = Record<string, unknown>
const PRICE_ARG = 8

let placed: unknown[][] = []
const place = async (...args: unknown[]) => {
  placed.push(args)
  return { status: StatusEnum.ok, reason: null, data: 'scheduled' }
}
const engine: any = {
  addDealFundsFromPublicApi: place,
  addDealFundsWithExecutionFromPublicApi: place,
  reduceDealFundsFromPublicApi: place,
}
const v1: any = (v1Routes as any)(undefined, engine)
const v2: any = (v2Routes as any)(undefined, engine)
const v2Post = (path: string) => v2.post.get(path).handler

const V2: [string, any][] = [
  '/api/v2/deals/dca/add-funds',
  '/api/v2/deals/dca/reduce-funds',
  '/api/v2/deals/terminal/:dealId/add-funds',
  '/api/v2/deals/terminal/:dealId/reduce-funds',
].map((p) => [p, v2Post(p)])
const V1: [string, any][] = ['/api/addFunds', '/api/reduceFunds'].map((p) => [
  p,
  v1.post.get(p),
])

const send = (handler: any, body: Obj, query: Obj = {}) =>
  new Promise<{ code: number; body: any }>((resolve) => {
    let code = 200
    const done = (out: any) => resolve({ code, body: out })
    const res = {
      status(c: number) {
        code = c
        return this
      },
      json: done,
      send: done,
    }
    handler(
      {
        userData: { id: 'u1' },
        headers: {},
        get: () => undefined,
        params: { dealId: 'd1' },
        query: { dealId: 'd1', botId: 'b1', ...query },
        body,
      },
      res,
    )
  })

const base = { qty: '10', asset: 'quote' }
const refused = async (handler: any, body: Obj, query: Obj, text: string) => {
  const res = await send(handler, body, query)
  expect(res.code).to.equal(400)
  expect(res.body.status).to.equal(StatusEnum.notok)
  expect(res.body.reason).to.contain(text)
  expect(placed).to.have.length(0)
}
const places = async (
  handler: any,
  body: Obj,
  query: Obj,
  price: string | undefined,
) => {
  const res = await send(handler, body, query)
  expect(res.code, JSON.stringify(res.body)).to.equal(200)
  expect(placed).to.have.length(1)
  expect(placed[0][PRICE_ARG]).to.equal(price)
}

describe('add / reduce funds with a misspelled price', () => {
  const readData = (dcaDealsDb as any).readData
  before(() => {
    ;(dcaDealsDb as any).readData = async () => ({
      status: StatusEnum.ok,
      data: { result: { botId: 'b1' } },
    })
  })
  after(() => {
    ;(dcaDealsDb as any).readData = readData
  })
  beforeEach(() => {
    placed = []
  })

  for (const [path, handler] of [...V2, ...V1]) {
    describe(path, () => {
      for (const extra of [
        { prcie: '61250' },
        { Price: '61250' },
        { orderTyp: 'limit', prcie: '61250' },
        { orderTyp: 'limit' },
      ]) {
        it(`§1.1 refuses ${JSON.stringify(extra)}`, () =>
          refused(handler, { ...base, ...extra }, {}, 'did you mean'))
      }
      it('§1.4 / §1.3 refuses a misspelled price in the query', () =>
        refused(handler, base, { prcie: '61250' }, '"prcie"'))
      it('§1.5 refuses limitPrice and an unpriced orderType limit', async () => {
        await refused(handler, { ...base, limitPrice: '1' }, {}, '"limitPrice"')
        await refused(handler, { ...base, orderType: 'limit' }, {}, '"price"')
        await refused(handler, base, { orderType: 'limit' }, '"price"')
      })
      it('§2.1 a correct price is a limit, extras or not', async () => {
        await places(handler, { ...base, price: '61250' }, {}, '61250')
        placed = []
        await places(
          handler,
          { ...base, price: '61250', prcie: '1' },
          {},
          '61250',
        )
      })
      it('§2.2 no price is market', () => places(handler, base, {}, undefined))
      it('§2.3 harmless extras stay ignored', () =>
        places(
          handler,
          { ...base, note: 'hi', repriceSec: 10, tpye: 'perc', prcie: null },
          { source: 'x' },
          undefined,
        ))
      it('orderType market is market', () =>
        places(handler, { ...base, orderType: 'market' }, {}, undefined))
    })
  }

  for (const [path, handler] of V2) {
    it(`§1.4 ${path} refuses a price in the query only`, async () => {
      await refused(handler, base, { price: '61250' }, 'request body')
      await places(handler, { ...base, price: '7' }, { price: '61250' }, '7')
    })
    it(`${path} accepts the MCP body`, () =>
      places(
        handler,
        {
          qty: '10',
          type: 'fixed',
          asset: 'quote',
          symbol: 'BTC_USDT',
          price: '5',
        },
        {},
        '5',
      ))
  }

  it('v2 add funds still takes a chasing limit', async () => {
    await places(
      v2Post('/api/v2/deals/dca/add-funds'),
      { ...base, orderType: 'chasingLimit', repriceSec: 10 },
      {},
      undefined,
    )
    expect(placed[0][10]).to.include({ mode: 'chase', repriceSec: 10 })
  })

  for (const [path, handler] of V1) {
    it(`§1.5 ${path} refuses chasingLimit and split`, async () => {
      for (const orderType of ['chasingLimit', 'split'])
        await refused(handler, { ...base, orderType }, {}, orderType)
      await refused(handler, { ...base, splitCount: 3 }, {}, '"splitCount"')
    })
    it(`§2.4 ${path} reads its fields from body or query`, async () => {
      await places(handler, {}, { ...base, price: '61250' }, '61250')
      placed = []
      const n8n = {
        dealId: 'd1',
        botId: 'b1',
        ...base,
        symbol: '',
        type: 'fixed',
        paperContext: false,
      }
      await places(handler, n8n, { ...n8n, paperContext: 'false' }, undefined)
    })
  }
})
