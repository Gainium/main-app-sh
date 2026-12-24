process.env.NODE_ENV = 'testing'

/**
 * Spec 478 §1.2 — a take profit a rebuild booked as filled turns out to have
 * executed more than was booked. The extra is added to whatever holds the
 * fill: the partial take profits, or the deal's balances.
 *
 * Run: `npm test` (mocha). No network or DB; the real method runs off the
 * prototype.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../../utils/math'

const DEAL_ID = 'aaaaaaaaaaaaaaaaaaaa0478'
const ID = 'D-TP-1'

let Helper: any

before(function () {
  this.timeout(180000)
  Helper = createRequire(__filename)('../dcaHelper').default(
    class {
      math = new MathHelper()
    } as any,
  )
})

const order = {
  clientOrderId: ID,
  dealId: DEAL_ID,
  botId: 'bot',
  typeOrder: 'dealTP',
  status: 'FILLED',
  price: '101.5',
  origQty: '0.12',
  executedQty: '0.08',
}

const run = async (
  deal: Record<string, unknown>,
  booked: string[],
): Promise<{ deal: any; saved: string[][]; ledger: number }> => {
  const saved: string[][] = []
  let ledger = 0
  const findDeal = { deal: { _id: DEAL_ID, status: 'open', ...deal } }
  const bot = Object.create(Helper.prototype)
  const own: Record<string, unknown> = {
    botId: 'bot',
    dealUpdateOrders: new Map([[DEAL_ID, new Set(booked)]]),
    getDeal: () => findDeal,
    handleLog: () => undefined,
    updateDealBalances: async () => {
      ledger++
    },
    saveDeal: async (_d: unknown, set: object) => {
      saved.push(Object.keys(set))
    },
  }
  for (const [key, value] of Object.entries(own)) {
    Object.defineProperty(bot, key, { value, writable: true })
  }
  await bot.onRebuildBookingGrew(order)
  return { deal: findDeal.deal, saved, ledger }
}

describe('more executed than a rebuild booked (spec 478 §1.2)', () => {
  it('kept as a partial take profit: its quantity is raised', async () => {
    const out = await run(
      { tpHistory: [{ id: ID, qty: 0.072, price: 101.5 }] },
      [],
    )
    expect(out.deal.tpHistory).to.deep.equal([
      { id: ID, qty: 0.08, price: 101.5 },
    ])
    expect(out.saved).to.deep.equal([['tpHistory']])
    expect(out.ledger).to.equal(0)
  })
  it('booked as a target: the balances are rebuilt from the order rows', async () => {
    const out = await run({ tpHistory: [] }, [ID])
    expect(out.ledger).to.equal(1)
    expect(out.saved).to.deep.equal([['currentBalances', 'initialBalances']])
  })
  it('not booked yet: nothing to add, the booking reads the row', async () => {
    const out = await run({ tpHistory: [] }, [])
    expect(out).to.deep.include({ saved: [], ledger: 0 })
  })
  it('a closed deal is not touched', async () => {
    const out = await run({ status: 'closed', tpHistory: [] }, [ID])
    expect(out).to.deep.include({ saved: [], ledger: 0 })
  })
})
