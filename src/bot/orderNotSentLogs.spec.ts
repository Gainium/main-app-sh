/**
 * Spec 442 §4.3 / §4.4: the order paths that return nothing before an order
 * is written or sent leave an info line. Logs only, no behaviour change.
 */
process.env.NODE_ENV = 'testing'
import { describe, it, before, afterEach } from 'mocha'
import { expect } from 'chai'
import { ExchangeEnum } from '../../types'
import MainBot from './main'
import QtyStepGuard from './qtyStepGuard'
import { MathHelper } from '../utils/math'

const ED = {
  pair: 'AVAXUSDT',
  priceAssetPrecision: 2,
  baseAsset: { minAmount: 0.01, step: 0.01, name: 'AVAX' },
  quoteAsset: { minAmount: 5, step: 0.00000001, name: 'USDT' },
}

const makeBot = (over: Record<string, unknown> = {}) => {
  const logs: string[] = []
  const bot: any = Object.create((MainBot as any).prototype)
  Object.assign(bot, {
    botId: 'bot',
    userId: 'user',
    botType: 'dca',
    math: new MathHelper(),
    data: {
      exchange: ExchangeEnum.binance,
      exchangeUUID: '',
      settings: {},
      flags: [],
    },
    exchange: {},
    startMethod: () => '1',
    endMethod: () => undefined,
    handleLog: (m: string) => logs.push(m),
    handleDebug: () => undefined,
    handleWarn: () => undefined,
    handleOrderErrors: async () => undefined,
    closingOrderOverClose: async () => 'ok',
    getExchangeInfo: async () => ED,
    getUserFee: async () => null,
    reportBelowVenueStep: () => undefined,
    ...over,
  })
  return { bot, logs }
}

const order = (o: Record<string, unknown> = {}) => ({
  clientOrderId: 'D-SR-1',
  symbol: 'AVAXUSDT',
  side: 'BUY',
  type: 'MARKET',
  typeOrder: 'dealRemainder',
  origQty: '1.47',
  price: '5.54',
  dealId: 'deal',
  ...o,
})

const grid = {
  newClientOrderId: 'D-SR-1',
  price: 5.54,
  qty: 1.47,
  side: 'BUY',
  type: 'dealRemainder',
  number: 0,
}

describe('order paths that send nothing name why (spec 442)', () => {
  before(() => QtyStepGuard.resetForTests())
  afterEach(() => QtyStepGuard.resetForTests())

  it('§4.3 sendGridToExchange with no exchange connection', async () => {
    const { bot, logs } = makeBot({ exchange: undefined })
    const r = await bot.sendGridToExchange(grid, { type: 'MARKET' }, ED)
    expect(r).to.equal(undefined)
    expect(logs).to.deep.equal([
      'Order D-SR-1 AVAXUSDT not sent: no exchange connection',
    ])
  })

  it('§4.3 sendGridToExchange when the grid does not convert to an order', async () => {
    const { bot, logs } = makeBot({ convertGridToOrder: () => null })
    const r = await bot.sendGridToExchange(grid, { type: 'MARKET' }, ED)
    expect(r).to.equal(undefined)
    expect(logs).to.deep.equal([
      'Order D-SR-1 AVAXUSDT not sent: it could not be converted to an order',
    ])
  })

  it('§4.4 _sendOrderToExchange with no user fee returns before writing the order', async () => {
    let wrote = 0
    const { bot, logs } = makeBot({
      setOrder: () => wrote++,
      saveOrderToDb: async () => wrote++,
    })
    const r = await bot._sendOrderToExchange(order(), false, 0, false, false, {})
    expect(r).to.equal(undefined)
    expect(wrote).to.equal(0)
    expect(logs).to.deep.equal(['Order D-SR-1 AVAXUSDT not sent: no user fee'])
  })

  it('§4.4 a limit quantity that rounds to 0 at the learned scale', async () => {
    const { bot, logs } = makeBot({
      data: {
        exchange: ExchangeEnum.binance,
        exchangeUUID: 'uuid-442',
        settings: {},
        flags: [],
      },
    })
    await QtyStepGuard.record('uuid-442', 'AVAXUSDT', 0)
    const r = await bot._sendOrderToExchange(
      order({ type: 'LIMIT', origQty: '0.4' }),
      false,
      0,
      false,
      false,
      {},
    )
    expect(r).to.equal(undefined)
    expect(logs).to.deep.equal([
      'Order D-SR-1 AVAXUSDT not sent: quantity 0.4 rounds to 0 at the learned venue scale 0',
    ])
  })
})
