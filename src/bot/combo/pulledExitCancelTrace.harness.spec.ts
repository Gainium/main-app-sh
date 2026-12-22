process.env.NODE_ENV = 'testing'

/**
 * Spec 464. A spot combo deal on a whole-lot pair holds 3 units; three far
 * grid sells rest and two nearer ones are offered, so the two farthest are
 * taken off the book. Drives the REAL `placeOrdersHoldingDealLock`,
 * `fitExitsToHoldings`, `cancelGridOnExchange`, `findOrderForGrid` and
 * `cancelOrderOnExchange`; the venue, the deal and the placements are stubbed.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'

const SYMBOL = 'RPLNTUSDT'
const DEAL = '000000000000000000000d64'
const MG = '000000000000000000000a64'
const NEAR = 'CMB-GR-near'
const FAR = 'CMB-GR-mid'
const FARTHEST = 'CMB-GR-farthest'

let P: any

type Venue = (id: string) => any
const answered = (status: string) => () => ({
  status: 'OK',
  data: { status, executedQty: '0', updateTime: 1 },
})
const refused = (reason: string) => () => ({ status: 'NOTOK', reason })

const run = async (venue: Venue, farStatus = 'NEW') => {
  const self: any = Object.create(P)
  const logs: string[] = []
  const errors: string[] = []
  const sent: string[] = []
  const written: string[] = []
  const placed: number[] = []
  const deal = {
    deal: {
      _id: DEAL,
      status: 'open',
      symbol: { symbol: SYMBOL, baseAsset: 'rPLNT', quoteAsset: 'USDT' },
      currentBalances: { base: 3.28, quote: 247 },
    },
  }
  const minigrid = { schema: { _id: MG, dealId: DEAL, status: 'active' } }
  for (const [k, value] of Object.entries({
    isLong: true,
    futures: false,
    coinm: false,
  })) {
    Object.defineProperty(self, k, { get: () => value })
  }
  Object.assign(self, {
    botId: 'B',
    botType: 'combo',
    log: false,
    orders: new Map(),
    orderStatusMap: new Map(),
    orderDealMap: new Map(),
    ordersKeys: new Set(),
    orderStatuses: ['NEW', 'PARTIALLY_FILLED', 'FILLED', 'CANCELED'],
    stopList: new Set(),
    sharedStream: { addOrder() {}, removeOrder() {} },
    setOrdersToRedis() {},
    getOrderId: (p: string) => `${p}-${Math.random()}`,
    data: {
      _id: 'B',
      exchange: 'bitget',
      status: 'open',
      flags: [],
      settings: { pair: [SYMBOL], strategy: 'LONG' },
    },
    allowToPlaceOrders: new Map(),
    gridHeldOverHoldings: new Map(),
    pendingOrdersList: new Map(),
    standingConditionLatch: { clear() {}, shouldReport: () => false },
    exchange: {
      async cancelOrder(o: any) {
        sent.push(o.newClientOrderId)
        return venue(o.newClientOrderId)
      },
    },
    startMethod: () => 'x',
    endMethod() {},
    emit() {},
    handleLog: (m: string) => logs.push(m),
    handleDebug() {},
    handleWarn: (m: string) => logs.push(`warn ${m}`),
    handleErrors: (reason: string) => errors.push(reason),
    getDeal: (id: string) => (id === DEAL ? deal : undefined),
    getMinigrid: (id: string) => (id === MG ? minigrid : undefined),
    getExchangeInfo: async () => ({
      priceAssetPrecision: 2,
      baseAsset: { step: 1, minAmount: 1 },
    }),
    getAggregatedSettings: async () => ({}),
    holdForTokenRatioChange: async () => false,
    holdForSpotShortfall: async () => false,
    dealReleased: () => false,
    dealClosedByFilledTp: () => false,
    validGridShortfallHold: () => undefined,
    orderPassedGridLevels: async (_s: any, _d: any, o: any) => o,
    holdLevelsPastTp: async (_d: any, o: any) => o,
    fitReduceOnlyCap: async (_s: any, _d: any, o: any) => o,
    fitGridLevelsToVenueMinimum: async (_s: any, _d: any, o: any) => o,
    comboExitLotStep: async () => 1,
    isDealForTPLevelCheck: async () => false,
    updateOrderOnDb: async (o: any) => {
      written.push(`${o.clientOrderId} ${o.status}`)
    },
    _handleUnknownOrder: async () => undefined,
    sendGridToExchange: async (g: any) => {
      placed.push(g.price)
    },
  })
  const rest = (price: number, id: string, status = 'NEW') =>
    P.setOrder.call(
      self,
      {
        _id: id,
        symbol: SYMBOL,
        clientOrderId: id,
        orderId: `9${Math.round(price * 100)}`,
        botId: 'B',
        dealId: DEAL,
        minigridId: MG,
        typeOrder: 'dealGrid',
        side: 'SELL',
        status,
        price: `${price}`,
        origPrice: `${price}`,
        origQty: '1',
        executedQty: '0',
        type: 'LIMIT',
        updateTime: 1,
      },
      false,
    )
  rest(54.51, NEAR)
  rest(58.81, FAR, farStatus)
  rest(64.69, FARTHEST)
  const line = (price: number) => ({
    newClientOrderId: `CMB-GR-new-${price}`,
    minigridId: MG,
    dealId: DEAL,
    side: 'SELL',
    price,
    qty: 1,
    type: 'dealGrid',
  })
  let thrown: unknown
  try {
    await P.placeOrdersHoldingDealLock.call(self, 'B', SYMBOL, DEAL, {
      new: [line(55.19), line(55.87)],
      cancel: [],
    })
  } catch (e) {
    thrown = e
  }
  return {
    self,
    logs,
    // The farthest sell's line first, whatever order the pass cancelled them in.
    trace: logs.filter((l) => l.includes('taken off: ')).sort(),
    errors,
    sent: sent.sort(),
    written: written.sort(),
    placed,
    thrown,
    status: (id: string) => self.orders.get(id)?.status,
  }
}

describe('spec 464: the cancel of a grid sell taken off for holdings is logged', function () {
  this.timeout(240000)
  before(() => {
    P = createRequire(__filename)('../comboHelper').default().prototype
  })

  it('§3.1 an accepted cancel answered CANCELED', async () => {
    const r = await run(answered('CANCELED'))
    expect(r.thrown).to.equal(undefined)
    expect(r.sent).to.deep.equal([FARTHEST, FAR])
    expect(r.trace).to.have.length(2)
    expect(r.trace[0]).to.contain(FARTHEST).and.contain('96469')
    expect(r.trace[0]).to.contain('answered CANCELED')
    expect(r.trace[1]).to.contain(FAR).and.contain('95881')
    expect(r.trace[1]).to.contain('answered CANCELED')
    expect(r.status(NEAR)).to.equal('NEW')
    expect(r.placed).to.deep.equal([55.19, 55.87])
  })

  it('§3.1 an accepted cancel the exchange still answers as NEW', async () => {
    const r = await run(answered('NEW'))
    expect(r.thrown).to.equal(undefined)
    expect(r.trace).to.have.length(2)
    for (const l of r.trace) {
      expect(l).to.contain('answered NEW')
    }
    // Unchanged: the row stays as the exchange answered it.
    expect(r.status(FAR)).to.equal('NEW')
    expect(r.written).to.deep.equal([`${FARTHEST} NEW`, `${FAR} NEW`])
    expect(r.errors).to.deep.equal([])
  })

  it('§3.2 a refused cancel, with its reason, still reported as before', async () => {
    const r = await run(refused('Some venue refusal'))
    expect(r.thrown).to.equal(undefined)
    expect(r.trace).to.have.length(2)
    expect(r.trace[0]).to.contain(FARTHEST)
    expect(r.trace[0]).to.contain('refused: Some venue refusal')
    expect(r.errors).to.deep.equal(['Some venue refusal', 'Some venue refusal'])
    expect(r.status(FAR)).to.equal('NEW')
  })

  it('§3.3 a cancel that ends without an order or a reason', async () => {
    const r = await run(refused('Order not found'))
    expect(r.trace).to.have.length(2)
    expect(r.trace[0]).to.contain('returned no order and no reason')
  })

  it('§3.4 a pulled sell with no matching resting order', async () => {
    // Open and unfilled, so it is pulled, but the lookup reads NEW rows only.
    const r = await run(answered('CANCELED'), 'PARTIALLY_FILLED')
    expect(r.thrown).to.equal(undefined)
    expect(r.sent).to.deep.equal([FARTHEST])
    expect(r.trace).to.have.length(2)
    expect(r.trace[0]).to.contain(FARTHEST).and.contain('answered CANCELED')
    expect(r.trace[1]).to.contain(FAR).and.contain('no matching resting order')
  })

  it('§3.5 a cancel that throws is logged and still throws', async () => {
    const r = await run(() => {
      throw new Error('boom')
    })
    expect((r.thrown as Error)?.message).to.equal('boom')
    expect(r.trace).to.have.length(1)
    expect(r.trace[0]).to.contain('failed: boom')
  })

  it('§3.6 other cancels are not logged', async () => {
    const r = await run(answered('CANCELED'))
    r.logs.length = 0
    await P.cancelGridOnExchange.call(
      r.self,
      P.mapOrderToGrid.call(r.self, r.self.orders.get(NEAR)),
    )
    expect(r.sent).to.contain(NEAR)
    expect(r.logs.filter((l) => l.includes('taken off'))).to.deep.equal([])
  })
})
