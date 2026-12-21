process.env.NODE_ENV = 'testing'

/**
 * Spec 463: a deal's stored held orders (`deal.heldOrders`, spec 264) are
 * re-checked against what the bot holds when it starts.
 *
 * The out-of-band hold map lives in memory only, so a worker restart forgets
 * it while the deal keeps its stored copy. Until now only a take profit the
 * venue later took cleared that copy. A deal that closes at market at its
 * take-profit level never sends a take profit again, so a held take profit
 * stored before the restart stayed on the deal (and the chart) for good, with
 * the quantity of a position that has since grown.
 *
 * Drives the real `republishStoredHeldOrders`, `markHeldOutOfBandDirty`,
 * `heldOutOfBandForDeal`, `flushHeldOutOfBandPublish` and the DCA
 * `publishHeldOutOfBand` on a DCA helper built over the real MainBot. Only the
 * debounce and the deal write are stubbed.
 *
 * Run: NODE_ENV=testing npx mocha -r ts-node/register src/bot/heldOrdersRestartReconcile.spec.ts
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import MainBot from './main'
import { DCADealStatusEnum, TypeOrderEnum } from '../../types'

const ghostTp = {
  side: 'SELL',
  price: 0.03454,
  qty: 991,
  typeOrder: TypeOrderEnum.dealTP,
  minigridId: null,
  dcaLevel: null,
  band: 0.2,
  since: 1,
}

function deal(id: string, heldOrders?: Record<string, unknown>[]) {
  return {
    deal: { _id: id, status: DCADealStatusEnum.open, heldOrders },
    currentOrders: [],
    initialOrders: [],
  } as any
}

describe('spec 463: stored held orders are reconciled on start', () => {
  let DCA: any

  before(function () {
    // One ts-node compile of the DCA helper.
    this.timeout(240000)
    DCA = createRequire(__filename)('./dcaHelper').default(MainBot)
  })

  function bot(deals: any[]) {
    const writes: { dealId: string; heldOrders: unknown }[] = []
    const b: any = Object.create(DCA.prototype)
    b.botId = 'b1'
    b.getOpenDeals = () => deals
    b.getDeal = (id: string) => deals.find((d) => d.deal._id === id)
    b.saveDeal = (d: any, update: any) => {
      writes.push({ dealId: d.deal._id, heldOrders: update.heldOrders })
      d.deal = { ...d.deal, ...update }
    }
    b.handleWarn = () => undefined
    // the 2 s debounce, run at once
    b.scheduleHeldOutOfBandPublish = () => b.flushHeldOutOfBandPublish()
    return { b, writes }
  }

  it('clears a held take profit stored before the restart that nothing holds now', () => {
    const ghost = deal('d-ghost', [ghostTp])
    const { b, writes } = bot([ghost])
    expect(b.outOfBandOrders?.size ?? 0).to.equal(0)
    b.republishStoredHeldOrders()
    expect(writes).to.deep.equal([{ dealId: 'd-ghost', heldOrders: [] }])
    expect(ghost.deal.heldOrders).to.deep.equal([])
  })

  it('keeps a stored held order this run holds again, without a write', () => {
    const held = deal('d-held', [{ ...ghostTp, qty: 1320, since: 5 }])
    const { b, writes } = bot([held])
    b.outOfBandOrders = new Map([
      [
        'k',
        {
          order: {
            dealId: 'd-held',
            side: 'SELL',
            price: '0.03454',
            origPrice: '0.03454',
            origQty: '1320',
            typeOrder: TypeOrderEnum.dealTP,
          },
          band: 0.2,
          since: 9,
        },
      ],
    ])
    b.republishStoredHeldOrders()
    expect(writes).to.deep.equal([])
  })

  it('touches no deal without stored held orders', () => {
    const { b, writes } = bot([deal('d-none'), deal('d-empty', [])])
    b.republishStoredHeldOrders()
    expect(writes).to.deep.equal([])
    expect(b.heldOutOfBandDirty?.size ?? 0).to.equal(0)
  })

  it('start() runs the reconcile after restoreWork re-placed the orders', () => {
    const src: string = DCA.prototype.start.toString()
    const restore = src.indexOf('this.restoreWork()')
    const reconcile = src.indexOf('this.republishStoredHeldOrders()')
    expect(restore).to.be.greaterThan(-1)
    expect(reconcile).to.be.greaterThan(restore)
  })
})
