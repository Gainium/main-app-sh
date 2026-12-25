process.env.NODE_ENV = 'testing'

/**
 * The restart check compares the size of the targets that rest with what the
 * deal still holds, once it booked a target or finds one booked before.
 *
 * Drives the real `placeMissingGridTps` off the DCA helper over a fake base.
 * Fixture ids are synthetic.
 *
 * Enforces specs/486 §1.2, §1.3 and §1.4. Run: `npm test` (mocha).
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { OrderSideEnum, TypeOrderEnum } from '../../types'
import { MathHelper } from '../utils/math'

const DEAL_ID = '000000000000000000000486'
const BOT_ID = '000000000000000000000b86'
const SYMBOL = 'ABCUSDT'

const loadModule = createRequire(__filename)
let Helper: any

class FakeBase {
  constructor(..._a: any[]) {}
}

type Target = {
  target?: string
  qty: number
  /** Already sold of it. */
  sold?: number
  reduce?: boolean
}

type Opts = {
  resting: Target[]
  /** What the plan made from the position asks for. */
  wanted: Target[]
  /** The check booked a target right now. */
  afterTarget?: boolean
  serviceRestart?: boolean
  secondRestart?: boolean
  /** Targets booked before the process stopped. */
  booked?: string[]
  botType?: 'dca' | 'combo'
}

const run = async (o: Opts) => {
  const plan = (t: Target, i: number) => ({
    number: i + 1,
    price: 14 + i,
    qty: t.qty,
    side: OrderSideEnum.sell,
    newClientOrderId: `D-TP-plan-${i}`,
    type: TypeOrderEnum.dealTP,
    dealId: DEAL_ID,
    tpSlTarget: t.target,
  })
  const deal: any = {
    deal: {
      _id: DEAL_ID,
      botId: BOT_ID,
      symbol: { symbol: SYMBOL, baseAsset: 'ABC', quoteAsset: 'USDT' },
      tpSlTargetFilled: o.booked ?? ['t1'],
    },
    initialOrders: [],
    // As many targets as rest: none of them is missing.
    currentOrders: o.resting.filter((t) => !t.reduce).map(plan),
    closeBySl: false,
    closeByTp: false,
  }
  const rows = o.resting.map((t, i) => ({
    symbol: SYMBOL,
    clientOrderId: `D-TP-rest-${i}`,
    dealId: DEAL_ID,
    typeOrder: TypeOrderEnum.dealTP,
    side: 'SELL',
    price: `${14 + i}`,
    origPrice: `${14 + i}`,
    origQty: `${t.qty}`,
    executedQty: `${t.sold ?? 0}`,
    status: t.sold ? 'PARTIALLY_FILLED' : 'NEW',
    transactTime: 1,
    updateTime: 1,
    ...(t.target ? { tpSlTarget: t.target } : {}),
    ...(t.reduce ? { reduceFundsId: 'r1' } : {}),
  }))
  const sent: any[] = []
  class TestBot extends Helper {
    math = new MathHelper()
    botId = BOT_ID
    userId = 'user'
    botType = o.botType ?? 'dca'
    combo = o.botType === 'combo'
    futures = false
    isLong = true
    serviceRestart = o.serviceRestart ?? true
    secondRestart = !!o.secondRestart
    orderStatuses = ['NEW', 'PARTIALLY_FILLED']
    get allOrders() {
      return rows
    }
    getDeal() {
      return deal
    }
    getOrdersByStatusAndDealId() {
      return []
    }
    async planTpAgain() {
      return o.wanted.map(plan)
    }
    mapOrderToGrid(o: any) {
      return {
        price: +o.price,
        qty: +o.origQty,
        newClientOrderId: o.clientOrderId,
      }
    }
    async getUserFee() {
      return { maker: 0.001, taker: 0.001 }
    }
    async getExchangeInfo() {
      return {
        pair: SYMBOL,
        baseAsset: { name: 'ABC', minAmount: 0.5, step: 0.1 },
        quoteAsset: { name: 'USDT', minAmount: 5 },
        priceAssetPrecision: 1,
      }
    }
    async placeOrdersHoldingDealLock(
      _b: string,
      _s: string,
      _d: string,
      orders: any,
    ) {
      sent.push(orders)
    }
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
  }
  const bot = new TestBot() as any
  await bot.placeMissingGridTps(
    BOT_ID,
    DEAL_ID,
    new Set<string>(),
    false,
    !!o.afterTarget,
  )
  return sent.map((s) => [
    ...s.new.map((g: any) => [g.tpSlTarget, g.qty]),
    ...s.cancel.map((g: any) => [g.tpSlTarget, 'cancel']),
  ])
}

const T2 = { target: 't2', qty: 30 }
const T3 = { target: 't3', qty: 40 }
const SMALL = { target: 't3', qty: 28.8 }
const PLAN = [
  ['t2', 30],
  ['t3', 40],
]

describe('targets are re-sized to the deal on a restart (spec 486)', () => {
  before(function () {
    // One ts-node compile of a very large module.
    this.timeout(180000)
    Helper = loadModule('./dcaHelper').default(FakeBase as any)
  })

  it('§1.2 the check booked a target: targets too small are swapped', async () => {
    const sent = await run({
      resting: [T2, SMALL],
      wanted: [T2, T3],
      afterTarget: true,
      serviceRestart: false,
    })
    expect(sent).to.deep.equal([PLAN])
  })

  it('§1.2 the check booked a target: targets too large are swapped', async () => {
    const sent = await run({
      resting: [T2, { target: 't3', qty: 61.5 }],
      wanted: [T2, T3],
      afterTarget: true,
    })
    expect(sent).to.deep.equal([PLAN])
  })

  it('§1.3 a target booked before the process stopped: swapped on the restart', async () => {
    const sent = await run({ resting: [T2, SMALL], wanted: [T2, T3] })
    expect(sent).to.deep.equal([PLAN])
  })

  it('§1.3 no target was booked: the targets are not compared', async () => {
    const sent = await run({
      resting: [T2, SMALL],
      wanted: [T2, T3],
      booked: [],
    })
    expect(sent).to.deep.equal([])
  })

  for (const [name, flags] of [
    ['a reload', { serviceRestart: true, secondRestart: true }],
    ['a check outside a restart', { serviceRestart: false }],
  ] as const) {
    it(`§1.4 ${name} does not compare them`, async () => {
      const sent = await run({
        resting: [T2, SMALL],
        wanted: [T2, T3],
        ...flags,
      })
      expect(sent).to.deep.equal([])
    })
  }

  // Held 70: 0.14 of fees and 4 steps of 0.1.
  for (const off of [-0.5, -0.1, 0, 0.1, 0.5]) {
    it(`§1.4 a healthy deal ${off} off is not re-sent`, async () => {
      for (const afterTarget of [true, false]) {
        const sent = await run({
          resting: [T2, { target: 't3', qty: 40 + off }],
          wanted: [T2, T3],
          afterTarget,
        })
        expect(sent, `afterTarget ${afterTarget}`).to.deep.equal([])
      }
    })
  }

  it('§1.4 a target that is part sold is not a difference', async () => {
    // Whether the part is on the deal yet or not, the target is as placed.
    for (const qty of [30, 18]) {
      const sent = await run({
        resting: [{ ...T2, sold: 12 }, T3],
        wanted: [{ target: 't2', qty }, T3],
        afterTarget: true,
      })
      expect(sent, `${qty}`).to.deep.equal([])
    }
  })

  it('§1.4 a restart leaves the targets alone while a reduce rests', async () => {
    const sent = await run({
      resting: [T2, T3, { qty: 11.2, reduce: true }],
      wanted: [T2, SMALL],
    })
    expect(sent).to.deep.equal([])
  })

  it('§1.4 one take profit for the whole deal is not compared', async () => {
    const sent = await run({
      resting: [{ qty: 50 }],
      wanted: [{ qty: 70 }],
      afterTarget: true,
    })
    expect(sent).to.deep.equal([])
  })

  it('§1.4 Combo is not compared', async () => {
    const sent = await run({
      resting: [T2, SMALL],
      wanted: [T2, T3],
      afterTarget: true,
      botType: 'combo',
    })
    expect(sent).to.deep.equal([])
  })

  it('§1.2 a target the plan no longer has is cancelled', async () => {
    const sent = await run({
      resting: [T2, T3],
      wanted: [{ target: 't3', qty: 7.3 }],
      afterTarget: true,
    })
    expect(sent).to.deep.equal([
      [
        ['t3', 7.3],
        ['t2', 'cancel'],
      ],
    ])
  })

  it('§1.4 a plan without a take profit changes nothing', async () => {
    const sent = await run({
      resting: [T2, SMALL],
      wanted: [],
      afterTarget: true,
    })
    expect(sent).to.deep.equal([])
  })
})
