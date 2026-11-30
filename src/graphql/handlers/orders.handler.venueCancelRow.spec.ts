process.env.NODE_ENV = 'testing'

/**
 * Spec 326 — a cancel sent from Open Orders (`closeOrderOnExchange`) writes the
 * venue's answer to our order row, guarded so only an open row moves.
 *
 * The `orders` collection is an in-memory fake whose `updateData` applies the
 * filter the way Mongo would for the fields used here, so the compare-and-swap
 * is exercised, not just the call shape.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before, after, beforeEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { StatusEnum } from '../../../types'

const load = createRequire(__filename)
const dbInit = load('../../db/dbInit')
const handler = load('./orders.handler')

type Row = Record<string, any>

const matches = (row: Row, filter: Row) =>
  Object.entries(filter).every(([k, v]) =>
    v && typeof v === 'object' && Array.isArray(v.$in)
      ? v.$in.includes(row[k])
      : row[k] === v,
  )

let rows: Row[] = []
let writes: { filter: Row; update: Row }[] = []
let fail = false
let saved: any

const fakeOrderDb = {
  async updateData(filter: Row, update: Row) {
    writes.push({ filter, update })
    if (fail) {
      return { status: StatusEnum.notok, reason: 'db down', data: null }
    }
    const row = rows.find((r) => matches(r, filter))
    const set = update.$set ?? update
    if (row) {
      Object.assign(row, set)
    }
    return {
      status: StatusEnum.ok,
      reason: null,
      data: `Data updated. Matched: ${row ? 1 : 0}`,
    }
  },
}

const key = {
  userId: 'u1',
  exchangeUUID: 'acc-1',
  symbol: 'MUBUSDT',
  orderId: '474852858',
}

const row = (over: Row = {}): Row => ({
  userId: 'u1',
  exchangeUUID: 'acc-1',
  symbol: 'MUBUSDT',
  orderId: '474852858',
  clientOrderId: 'D-RO-abc',
  status: 'NEW',
  executedQty: '0',
  updateTime: 1,
  ...over,
})

const venue = (over: Row = {}): any => ({
  symbol: 'MUBUSDT',
  orderId: 474852858,
  clientOrderId: 'D-RO-abc',
  status: 'CANCELED',
  executedQty: '0',
  updateTime: -1,
  ...over,
})

describe('spec 326 — closeOrderOnExchange books the venue cancel on our row', () => {
  before(() => {
    saved = dbInit.orderDb
    dbInit.orderDb = fakeOrderDb
  })
  after(() => {
    dbInit.orderDb = saved
  })
  beforeEach(() => {
    rows = []
    writes = []
    fail = false
  })

  it('§4.1 an open row of a stopped/errored bot ends CANCELED', async () => {
    rows = [row()]
    const before = Date.now()
    await handler.recordVenueCancel(key, venue())
    expect(rows[0].status).to.equal('CANCELED')
    expect(rows[0].updateTime).to.be.at.least(before)
    expect(writes).to.have.length(1)
    expect(writes[0].filter).to.deep.include({
      userId: 'u1',
      exchangeUUID: 'acc-1',
      symbol: 'MUBUSDT',
      orderId: '474852858',
    })
  })

  it('§4.1 a PARTIALLY_FILLED row ends CANCELED with the venue fill', async () => {
    rows = [row({ status: 'PARTIALLY_FILLED', executedQty: '0.2' })]
    await handler.recordVenueCancel(
      key,
      venue({ executedQty: '0.3', updateTime: 1700000000000 }),
    )
    expect(rows[0]).to.deep.include({
      status: 'CANCELED',
      executedQty: '0.3',
      updateTime: 1700000000000,
    })
  })

  it('§4.3 a stub zero executedQty does not erase a partial fill', async () => {
    rows = [row({ status: 'PARTIALLY_FILLED', executedQty: '0.2' })]
    await handler.recordVenueCancel(key, venue({ executedQty: '0' }))
    expect(rows[0]).to.deep.include({ status: 'CANCELED', executedQty: '0.2' })
  })

  it('§4.1 an answer that is not CANCELED writes nothing', async () => {
    rows = [row()]
    for (const status of ['NEW', 'PARTIALLY_FILLED', 'FILLED', 'EXPIRED']) {
      await handler.recordVenueCancel(key, venue({ status }))
    }
    await handler.recordVenueCancel(key, undefined)
    expect(writes).to.have.length(0)
    expect(rows[0].status).to.equal('NEW')
  })

  it('§4.2 a terminal row is never rewritten', async () => {
    rows = [row({ status: 'FILLED', executedQty: '1', updateTime: 5 })]
    await handler.recordVenueCancel(key, venue())
    expect(rows[0]).to.deep.include({
      status: 'FILLED',
      executedQty: '1',
      updateTime: 5,
    })
  })

  it('§4.2 a running bot booking the same cancel later is a no-op', async () => {
    rows = [row()]
    await handler.recordVenueCancel(key, venue())
    const after = { ...rows[0] }
    // The same compare-and-swap issued again (the bot engine, or a second
    // click) matches no open row and changes nothing.
    await handler.recordVenueCancel(
      key,
      venue({ executedQty: '0.5', updateTime: 1800000000000 }),
    )
    expect(rows[0]).to.deep.equal(after)
  })

  it('§4.4 a failed row write does not throw', async () => {
    rows = [row()]
    fail = true
    await handler.recordVenueCancel(key, venue())
    expect(rows[0].status).to.equal('NEW')
  })

  describe('§4.5 closeOrderAndRecordCancel — the venue call is unchanged', () => {
    const account = {
      uuid: 'acc-1',
      provider: 'binance',
      key: 'k',
      secret: 's',
    } as any
    const ec = (answer: any) => {
      const calls: any[] = []
      return {
        calls,
        chooser: {
          chooseExchangeFactory: () => () =>
            new Proxy(
              {},
              {
                get:
                  (_t, name: string) =>
                  (...args: any[]) => {
                    calls.push({ name, args })
                    return Promise.resolve(answer)
                  },
              },
            ),
        },
      }
    }

    it('sends exactly one cancel, returns its answer and closes the row', async () => {
      rows = [row()]
      const answer = { status: StatusEnum.ok, reason: null, data: venue() }
      const { calls, chooser } = ec(answer)
      const res = await handler.closeOrderAndRecordCancel(
        account,
        'u1',
        '474852858',
        'MUBUSDT',
        chooser,
      )
      expect(res).to.equal(answer)
      expect(calls).to.deep.equal([
        {
          name: 'cancelOrderByOrderIdAndSymbol',
          args: [{ orderId: '474852858', symbol: 'MUBUSDT' }],
        },
      ])
      expect(rows[0].status).to.equal('CANCELED')
    })

    it('a refused cancel writes nothing and is returned as is', async () => {
      rows = [row()]
      const answer = {
        status: StatusEnum.notok,
        reason: 'Unknown order',
        data: null,
      }
      const { calls, chooser } = ec(answer)
      const res = await handler.closeOrderAndRecordCancel(
        account,
        'u1',
        '474852858',
        'MUBUSDT',
        chooser,
      )
      expect(res).to.equal(answer)
      expect(calls).to.have.length(1)
      expect(writes).to.have.length(0)
      expect(rows[0].status).to.equal('NEW')
    })
  })
})
