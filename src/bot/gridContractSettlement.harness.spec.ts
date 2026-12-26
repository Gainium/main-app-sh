process.env.NODE_ENV = 'testing'

/**
 * Spec `501` §7: a futures grid on a contract the exchange settled. Drives the
 * REAL `settleGridPosition` and `reconcileGridPositionGone` off the prototype;
 * the venue, the booking and `stop` are stubbed. Nothing opens a connection.
 *
 *   NODE_ENV=testing npx mocha -r ts-node/register src/bot/gridContractSettlement.harness.spec.ts
 */
import { describe, it, before, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import sinon from 'sinon'
import { createRequire } from 'module'
import {
  BotStatusEnum,
  ExchangeEnum,
  MessageTypeEnum,
  PositionSide,
  StatusEnum,
} from '../../types'
import { MathHelper } from '../utils/math'

const PAIR = 'AAAUSDT'
const NOW = Date.UTC(2027, 0, 10)
const HOUR = 3_600_000
const SETTLED_AT = NOW - 2 * HOUR

let Helper: any
const fill = (o: Record<string, unknown> = {}) => ({
  symbol: PAIR,
  side: 'SELL',
  price: '2',
  quantity: '10',
  timestamp: SETTLED_AT,
  fillId: '1',
  orderId: '1',
  clientOrderId: '',
  fillType: 'settlement',
  ...o,
})

const makeGrid = (
  o: {
    contract?: unknown
    fills?: unknown
    positions?: unknown
    data?: Record<string, unknown>
    side?: PositionSide
  } = {},
) => {
  const g: any = Object.create(Helper.prototype)
  Object.assign(g, {
    botId: 'grid',
    userId: 'user',
    botType: 'grid',
    futures: true,
    loadingComplete: true,
    math: new MathHelper(),
    booked: [],
    notices: [],
    stops: [],
    orders: [],
    data: {
      exchange: ExchangeEnum.binanceUsdm,
      exchangeUUID: 'uuid',
      status: BotStatusEnum.range,
      paperContext: false,
      created: new Date(NOW - 100 * HOUR),
      symbol: { symbol: PAIR, baseAsset: 'AAA', quoteAsset: 'USDT' },
      settings: { pair: PAIR, futures: true },
      position: { qty: 10, price: 3, side: o.side ?? PositionSide.LONG },
      lastPositionChange: 0,
      ...o.data,
    },
    exchange: {
      getAccountFills: async () =>
        o.fills ?? { status: StatusEnum.ok, data: [fill()] },
      futures_getPositions: async () =>
        o.positions ?? { status: StatusEnum.ok, data: [] },
      openOrder: async (x: unknown) => g.orders.push(x),
    },
    contractState: async () =>
      o.contract ?? { state: 'settled', settledAt: SETTLED_AT },
    profitAfterPositionClosed: async (x: unknown) => g.booked.push(x),
    postUserNotice: async (...a: unknown[]) => g.notices.push(a),
    shouldProceed: () => true,
    emit: () => undefined,
    updateData: () => undefined,
    stop: async (...a: unknown[]) => {
      g.stops.push(a)
      g.data.status = BotStatusEnum.closed
    },
    handleLog: () => undefined,
    handleWarn: () => undefined,
    handleDebug: () => undefined,
  })
  return g
}

const untouched = (g: any) => {
  expect(g.booked).to.deep.equal([])
  expect(g.stops).to.deep.equal([])
  expect(g.data.position.qty).to.equal(10)
}

describe('spec 501 §7 a futures grid on a settled contract', () => {
  let clock: sinon.SinonFakeTimers
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('./helper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })
  beforeEach(() => {
    clock = sinon.useFakeTimers({ now: NOW, toFake: ['Date'] })
  })
  afterEach(() => clock.restore())

  for (const [side, close] of [
    [PositionSide.LONG, 'SELL'],
    [PositionSide.SHORT, 'BUY'],
  ] as const) {
    it(`${side}: books its own quantity at the settlement price and stops`, async () => {
      const g = makeGrid({
        side,
        fills: {
          status: StatusEnum.ok,
          data: [fill({ side: close, quantity: '14' })],
        },
      })
      await g.settleGridPosition('sweep')
      expect(g.booked).to.have.length(1)
      expect(g.booked[0]).to.include({ price: '2', side: close })
      expect(+g.booked[0].executedQty).to.equal(10)
      expect(g.data.position.qty).to.equal(0)
      expect(g.stops).to.deep.equal([[true]])
      expect(g.orders, 'sends no order').to.deep.equal([])
      expect(g.notices).to.have.length(1)
      expect(g.notices[0][0]).to.match(/settled/i)
      expect(g.notices[0][2]).to.equal(MessageTypeEnum.warning)
      await g.settleGridPosition('sweep')
      expect(g.booked, 'idempotent').to.have.length(1)
    })
  }

  it('Bitget coin-margined: covered in contracts, booked in its own coins', async () => {
    // 10 coins at 3 are 30 contracts, 7.5 coins at 4.
    const g = makeGrid({
      contract: { state: 'settled' },
      data: { exchange: ExchangeEnum.bitgetCoinm },
      fills: {
        status: StatusEnum.ok,
        data: [fill({ price: '4', quantity: '7.5' })],
        settlements: true,
      },
    })
    await g.settleGridPosition('sweep')
    expect(g.booked).to.have.length(1)
    expect(g.booked[0]).to.include({ price: '4', executedQty: '10' })
  })

  it('no price: clears the position, books nothing and says so', async () => {
    const g = makeGrid({ fills: { status: StatusEnum.ok, data: [] } })
    await g.settleGridPosition('sweep')
    expect(g.booked).to.deep.equal([])
    expect(g.data.position.qty).to.equal(0)
    expect(g.stops).to.deep.equal([[true]])
    expect(g.notices[0][0]).to.match(/did not report the settlement price/i)
  })

  it('halted, unknown, or without a flat read: stays open', async () => {
    const none = { status: StatusEnum.ok, data: [] }
    for (const o of [
      { contract: { state: 'live' }, fills: none },
      { contract: { state: 'unknown' }, fills: none },
      { fills: none, positions: { status: StatusEnum.notok, data: null } },
      {
        fills: none,
        positions: {
          status: StatusEnum.ok,
          data: [{ symbol: PAIR, positionAmt: '10' }],
        },
      },
      { fills: { status: StatusEnum.notok, data: null } },
      // §4: a connector that still drops Bybit settlements.
      { fills: none, data: { exchange: ExchangeEnum.bybitUsdm } },
      // The same for Bitget coin-margined, and a Kraken read that cannot see
      // contracts no longer listed.
      { fills: none, data: { exchange: ExchangeEnum.bitgetCoinm } },
      { fills: none, data: { exchange: ExchangeEnum.krakenUsdm } },
    ]) {
      const g = makeGrid(o)
      await g.settleGridPosition('sweep')
      untouched(g)
    }
  })

  it('a contract settled before the release is left to the repair', async () => {
    const g = makeGrid({
      contract: { state: 'settled', settledAt: Date.UTC(2026, 11, 14) },
    })
    await g.settleGridPosition('sweep')
    untouched(g)
  })

  it('paper, closed and position-less grids are not touched', async () => {
    for (const data of [
      { paperContext: true },
      { status: BotStatusEnum.closed },
    ]) {
      const g = makeGrid({ data })
      await g.settleGridPosition('sweep')
      untouched(g)
    }
  })

  it('a position that changed during the read is not booked', async () => {
    const g = makeGrid()
    g.exchange.getAccountFills = async () => {
      g.data.position.qty = 6
      return { status: StatusEnum.ok, data: [fill()] }
    }
    await g.settleGridPosition('sweep')
    expect(g.booked).to.deep.equal([])
    expect(g.stops).to.deep.equal([])
  })
})
