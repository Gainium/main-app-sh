process.env.NODE_ENV = 'testing'

/**
 * Spec 529 — an account read only in part is listed, and says so. Venues are
 * fake exchange factories; the DB reads after the fan-out are stubbed.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before, after } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { ExchangeEnum, StatusEnum } from '../../../types'
import Exchange from '../../exchange/exchange'

const load = createRequire(__filename)
const dbInit = load('../../db/dbInit')
const handler = load('./orders.handler')

const DBS = ['dcaDealsDb', 'comboDealsDb', 'botDb', 'pairDb', 'orderDb']
const saved: Record<string, any> = {}

const position = {
  symbol: 'BTC-USDC',
  positionAmt: '0.5',
  positionSide: 'LONG',
  updateTime: 1,
  isolated: true,
  leverage: '5',
  entryPrice: '60000',
}
const order = {
  symbol: 'BTC-USDC',
  side: 'BUY',
  type: 'LIMIT',
  orderId: 1,
  status: 'NEW',
  price: '60000',
  origQty: '0.1',
  executedQty: '0',
  clientOrderId: 'c1',
  updateTime: 1,
}

type Marks = { incomplete?: boolean; skippedDexes?: string[]; empty?: boolean }

const run = async (kind: 'orders' | 'positions', marks: Marks[]) => {
  const accounts = marks.map((_, i) => ({
    uuid: `a${i + 1}`,
    provider: ExchangeEnum.hyperliquidLinear,
    name: `a${i + 1}`,
    key: 'k',
    secret: 's',
  }))
  const asked: unknown[][] = []
  let i = 0
  const ec = {
    chooseExchangeFactory: () => () => {
      const { empty, ...m } = marks[i++]
      const answer = (row: unknown) => ({
        status: StatusEnum.ok,
        reason: null,
        data: empty ? [] : [row],
        ...m,
      })
      return {
        getAllOpenOrders: async (...a: unknown[]) => {
          asked.push(a)
          return answer(order)
        },
        futures_getPositions: async (...a: unknown[]) => {
          asked.push(a)
          return answer(position)
        },
      }
    },
  }
  const res =
    kind === 'orders'
      ? await handler.getAllOpenOrders(accounts, ec, 100)
      : await handler.getAllOpenPositions(accounts, 'u1', ec, 100)
  return { res, asked }
}

describe('spec 529 — a short account list says so', () => {
  before(() => {
    for (const d of DBS) {
      saved[d] = {
        readData: dbInit[d].readData,
        aggregate: dbInit[d].aggregate,
      }
      const empty = async () => ({
        status: StatusEnum.ok,
        reason: null,
        data: { result: [] },
      })
      dbInit[d].readData = empty
      dbInit[d].aggregate = empty
    }
  })
  after(() => {
    for (const d of DBS) Object.assign(dbInit[d], saved[d])
  })

  for (const kind of ['orders', 'positions'] as const) {
    describe(kind, () => {
      it('§1.1.1 asks for a complete read', async () => {
        const { asked } = await run(kind, [{}])
        expect(asked).to.deep.equal([
          kind === 'orders' ? [undefined, true, true] : [undefined, true],
        ])
      })

      it('§1.1.2 keeps the rows and names the account and its dexes', async () => {
        const { res } = await run(kind, [
          { incomplete: true, skippedDexes: ['xyz', 'flx'] },
          {},
        ])
        expect(res.status).to.equal(StatusEnum.ok)
        expect(res.data).to.have.length(2)
        expect(res.reason).to.contain('a1')
        expect(res.reason).to.contain('xyz, flx')
        expect(res.reason).to.not.contain('a2')
      })

      it('§1.1.2 either mark alone is enough', async () => {
        for (const m of [{ incomplete: true }, { skippedDexes: ['xyz'] }]) {
          const { res } = await run(kind, [m])
          expect(res.reason).to.contain('a1')
        }
      })

      it('§1.1.2 an unknown dex list is described, not shown as *', async () => {
        const { res } = await run(kind, [
          { incomplete: true, skippedDexes: ['*'] },
        ])
        expect(res.reason).to.contain('builder dexes')
        expect(res.reason).to.not.contain('*')
      })

      it('§1.1.3 the only account, read in part and empty, is not a failure', async () => {
        const { res } = await run(kind, [
          { incomplete: true, skippedDexes: ['xyz'], empty: true },
        ])
        expect(res.status).to.equal(StatusEnum.ok)
        expect(res.data).to.deep.equal([])
        expect(res.reason).to.contain('xyz')
      })

      it('§1.1.4 complete reads leave reason null', async () => {
        const { res } = await run(kind, [{}, {}])
        expect(res.reason).to.equal(null)
      })
    })
  }

  describe('§1.1.5 the exchange client', () => {
    const client = () => {
      const c: any = Object.create((Exchange as any).prototype)
      const sent: any[] = []
      const retried: unknown[][] = []
      c.getEmptyTimeProfile = () => ({})
      c.saveTimeProfile = () => undefined
      c.apiCall = async (r: any) => {
        sent.push(r)
        return { data: { status: StatusEnum.ok, data: [] } }
      }
      c.handleError = (_fn: unknown, ...a: unknown[]) => {
        retried.push(a)
        return () => undefined
      }
      return { c, sent, retried }
    }

    it('sends full only when asked, and hands it to the retry', async () => {
      const { c, sent, retried } = client()
      await c.getAllOpenOrders(undefined, true, true)
      await c.getAllOpenOrders('X', true)
      await c.futures_getPositions(undefined, true)
      await c.futures_getPositions('X')
      expect(sent[0].params.full).to.equal(true)
      expect(JSON.stringify(sent[1].params)).to.equal(
        '{"symbol":"X","returnOrders":true}',
      )
      expect(sent[2].body.full).to.equal(true)
      expect(JSON.stringify(sent[3].body)).to.equal('{"symbol":"X"}')
      expect(retried[0].slice(0, 3)).to.deep.equal([undefined, true, true])
      expect(retried[2].slice(0, 2)).to.deep.equal([undefined, true])
    })
  })
})
