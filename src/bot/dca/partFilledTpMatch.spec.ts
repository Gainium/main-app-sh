process.env.NODE_ENV = 'testing'

/**
 * Which resting order counts as the wanted take profit once part of it filled.
 * Drives the real `isOrderExistInDeal` off the DCA helper's prototype.
 *
 * Enforces specs/471 §1.1, §1.3 and §1.4. Run: `npm test` (mocha).
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import createDCABotHelper from '../dcaHelper'
import { BotType, OrderSideEnum, TypeOrderEnum } from '../../../types'

const DEAL_ID = '000000000000000000000471'
const TP = 'D-TP-resting'

type Case = {
  /** The size the deal wants now. */
  wanted: number
  orig?: string
  /** What the order row says has filled. */
  executed?: string
  /** What the deal has booked in `tpHistory`. */
  booked?: number
  row?: Record<string, unknown>
  grid?: Record<string, unknown>
  type?: TypeOrderEnum
  botType?: BotType
}

const Helper: any = createDCABotHelper()

const exists = (c: Case): boolean => {
  const type = c.type ?? TypeOrderEnum.dealTP
  const row = {
    clientOrderId: TP,
    dealId: DEAL_ID,
    typeOrder: type,
    side: OrderSideEnum.buy,
    origPrice: '0.000873',
    origQty: c.orig ?? '393',
    executedQty: c.executed ?? '0',
    status: +(c.executed ?? 0) ? 'PARTIALLY_FILLED' : 'NEW',
    ...c.row,
  }
  const bot = {
    botType: c.botType ?? BotType.dca,
    orders: new Map([[TP, row]]),
    ordersInBetweenUpdates: new Set(),
    getDeal: () => ({
      deal: {
        tpHistory: c.booked
          ? [
              { id: 'D-TP-earlier', qty: 50, price: 0.000873 },
              { id: TP, qty: c.booked, price: 0.000873 },
            ]
          : undefined,
      },
    }),
    getOrdersByStatusAndDealId: (q: { defaultStatuses?: boolean }) =>
      q.defaultStatuses ? [row] : [],
    handleDebug: () => undefined,
  }
  return Helper.prototype.isOrderExistInDeal.call(
    bot,
    {
      price: 0.000873,
      qty: c.wanted,
      side: OrderSideEnum.buy,
      type,
      newClientOrderId: 'D-TP-wanted',
      ...c.grid,
    },
    type,
    DEAL_ID,
  )
}

describe('a part-filled take profit is matched by what it still covers', () => {
  const part = { executed: '117', booked: 117 }

  it('is not the wanted order when the position grew by the filled part (§1.1)', () => {
    expect(exists({ ...part, wanted: 393 })).to.equal(false)
  })
  it('is the wanted order while the position is unchanged (§1.3, §1.4)', () => {
    expect(exists({ ...part, wanted: 276 })).to.equal(true)
  })
  it('compares decimal sizes without float noise (§1.3)', () => {
    // 0.3 - 0.1 is 0.19999999999999998
    const c = { orig: '0.3', executed: '0.1', booked: 0.1 }
    expect(exists({ ...c, wanted: 0.2 })).to.equal(true)
    expect(exists({ ...c, wanted: 0.201 })).to.equal(false)
    expect(exists({ ...c, wanted: 0.3 })).to.equal(false)
  })
  it('takes off only the booked part of the fills (§1.3.1)', () => {
    expect(exists({ executed: '117', wanted: 393 })).to.equal(true)
    expect(exists({ executed: '117', booked: 60, wanted: 333 })).to.equal(true)
  })
  it('takes off nothing the order row does not carry (§1.3.2)', () => {
    expect(exists({ booked: 117, wanted: 393 })).to.equal(true)
  })
  it('matches an unfilled order on its size, as before (§1.4)', () => {
    expect(exists({ wanted: 393 })).to.equal(true)
    expect(exists({ wanted: 392 })).to.equal(false)
  })
  it('matches a target on its full size (§1.4)', () => {
    const target = { row: { tpSlTarget: 'a' }, grid: { tpSlTarget: 'a' } }
    expect(exists({ ...part, ...target, wanted: 393 })).to.equal(true)
    expect(exists({ ...part, ...target, wanted: 276 })).to.equal(false)
  })
  it('matches a reduce on its full size (§1.4)', () => {
    const reduce = {
      row: { reduceFundsId: 'r' },
      grid: { newClientOrderId: 'D-TPR-1' },
    }
    expect(exists({ ...part, ...reduce, wanted: 393 })).to.equal(true)
  })
  it('matches a DCA order, and any combo order, on its full size (§1.4)', () => {
    expect(
      exists({ ...part, type: TypeOrderEnum.dealRegular, wanted: 393 }),
    ).to.equal(true)
    expect(exists({ ...part, botType: BotType.combo, wanted: 393 })).to.equal(
      true,
    )
  })
})
