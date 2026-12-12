process.env.NODE_ENV = 'testing'

/**
 * An OKX SPOT bot whose stored `settings.futures` is `true` must still send
 * its orders in base units.
 *
 * `sizedInContracts` was `kucoinFutures || (okx && futures)`, and `okx` also
 * matches OKX spot, so a spot bot carrying the flag (saved from an imported
 * settings blob) had `origQty` multiplied by `getOKXDenominator` — 10^8 for a
 * 1e-8 lot step — on the way out. A $10 BTC-USDC take-profit
 * (0.00021125 @ 47907.9) went out as 21125 BTC and the venue refused it as
 * "The maximum value allowed per limit order is 20000000 USD".
 *
 * Drives the REAL `sendOrderToExchange` and the REAL venue getters off the
 * prototype (harness shape from `bitgetMarketBuyAmount.spec.ts`); nothing
 * opens a connection. Also pins the server-side flag derivation that stops
 * the flag from being saved in the first place.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { StatusEnum, ExchangeEnum, BotMarginTypeEnum } from '../../types'
import MainBot from './main'
import { MathHelper } from '../utils/math'
import { withVenueContractFlags } from '../server/v2/helpers'

type Row = Record<string, any>

/** BTC-USDC on OKX spot: 1e-8 lot step. */
const BTC_SPOT = {
  pair: 'BTC-USDC',
  priceAssetPrecision: 1,
  baseAsset: { step: 0.00000001, minAmount: 0.00001, name: 'BTC' },
  quoteAsset: { minAmount: 1, precision: 8, name: 'USDC' },
}

/** BTC-USDT-SWAP on OKX: 0.01 BTC per contract, 0.01 contract lot. */
const BTC_SWAP = {
  pair: 'BTC-USDT-SWAP',
  priceAssetPrecision: 1,
  baseAsset: { step: 0.01, multiplier: 0.01, minAmount: 0.01, name: 'BTC' },
  quoteAsset: { minAmount: 1, precision: 8, name: 'USDT' },
}

const makeOrder = (exchange: ExchangeEnum, over: Row = {}) => ({
  clientOrderId: 'D-TP-okxspotfuturesflagsizing00001',
  symbol: 'BTC-USDC',
  side: 'SELL',
  type: 'LIMIT',
  status: 'NEW',
  orderId: '-1',
  origQty: '0.00021125',
  price: '47907.9',
  origPrice: '47907.9',
  exchange,
  typeOrder: 'tp',
  dealId: '6b1a4fbfa4759c14a557c0d4',
  reduceOnly: false,
  positionSide: undefined,
  ...over,
})

const makeMainBot = (
  exchange: ExchangeEnum,
  settings: Row,
  info: Row,
) => {
  const bot: any = Object.create(MainBot.prototype)
  const venueCalls: any[] = []
  Object.assign(bot, {
    botId: '6b1a4fbfa4759c14a557c0d3',
    userId: '000000000000000000000000',
    orders: new Map(),
    ordersKeys: new Set(),
    canceledMap: new Map(),
    unknownOrderInFlight: new Map(),
    math: new MathHelper(),
    ordersDb: {
      createData: async (doc: Row) => ({
        status: StatusEnum.ok,
        reason: null,
        data: { result: doc },
      }),
      updateData: async () => ({
        status: StatusEnum.ok,
        reason: null,
        data: { result: null },
      }),
      deleteManyData: async () => ({
        status: StatusEnum.ok,
        reason: 'Deleted: 1 records',
        data: null,
      }),
    },
    venueCalls,
    data: {
      exchange,
      exchangeUUID: '',
      paperContext: false,
      settings: {
        leverage: 2,
        marginType: BotMarginTypeEnum.isolated,
        ...settings,
      },
      flags: [],
      notEnoughBalance: undefined,
    },
    exchange: {
      openOrder: async (req: any) => {
        venueCalls.push(req)
        return {
          status: StatusEnum.notok,
          reason: 'stop here',
          data: null,
        }
      },
      getOrder: async () => ({
        status: StatusEnum.notok,
        reason: 'Order not found',
        data: null,
      }),
      returnBad: () => (e: Error) => ({
        status: StatusEnum.notok,
        reason: e.message,
        data: null,
      }),
    },
    sharedStream: { addOrder: () => undefined, removeOrder: () => undefined },
    botEventDb: { createData: async () => ({ status: StatusEnum.ok }) },
    startMethod: () => 'id',
    endMethod: () => undefined,
    handleLog: () => undefined,
    handleWarn: () => undefined,
    handleDebug: () => undefined,
    handleErrors: () => undefined,
    handleOrderErrors: () => undefined,
    emit: () => undefined,
    setOrdersToRedis: () => undefined,
    setOrderByStatus: () => undefined,
    removeOrderByStatus: () => undefined,
    setOrderByDeal: () => undefined,
    removeOrderByDeal: () => undefined,
    markDealStartBlocked: async () => undefined,
    needToSendOrder: () => true,
    isComplianceGateable: () => false,
    isErrorNotEnoughBalance: () => false,
    getErrorSubType: () => null,
    getNotEnoughOrdersIdByOrder: () => `${info.pair}-SELL`,
    convertOrderExecutedQty: async (o: any) => o.executedQty,
    getUserFee: async () => ({ maker: 0.001, taker: 0.001 }),
    getExchangeInfo: async () => info,
  })
  // Only process-state flags are pinned; every venue getter (okx, futures,
  // sizedInContracts, kucoinFutures, …) runs for real off `data`.
  for (const [name, value] of Object.entries({
    isRealBinanceFutures: false,
    serviceRestart: false,
    secondRestart: false,
    ignoreErrors: false,
  })) {
    Object.defineProperty(bot, name, { value, configurable: true })
  }
  return bot
}

const sentQty = async (
  exchange: ExchangeEnum,
  settings: Row,
  info: Row,
  over: Row = {},
) => {
  const bot = makeMainBot(exchange, settings, info)
  await bot.sendOrderToExchange(makeOrder(exchange, over))
  expect(bot.venueCalls, 'the order must reach the venue').to.have.length(1)
  return +bot.venueCalls[0].quantity
}

describe('OKX contract sizing is keyed on the venue, not on settings.futures', function () {
  // One ts-node compile of a very large module.
  this.timeout(180000)

  it('a spot OKX take-profit is sent in base units when the bot carries futures:true', async () => {
    const qty = await sentQty(
      ExchangeEnum.okx,
      { futures: true, coinm: false },
      BTC_SPOT,
    )
    expect(qty, 'BTC sent for a 0.00021125 BTC take-profit').to.equal(
      0.00021125,
    )
  })

  it('a spot OKX order is unchanged when the flag is false', async () => {
    const qty = await sentQty(
      ExchangeEnum.okx,
      { futures: false, coinm: false },
      BTC_SPOT,
    )
    expect(qty).to.equal(0.00021125)
  })

  it('okxLinear still converts base to contracts', async () => {
    const qty = await sentQty(
      ExchangeEnum.okxLinear,
      { futures: true, coinm: false },
      BTC_SWAP,
      { symbol: 'BTC-USDT-SWAP', origQty: '0.5', reduceOnly: true },
    )
    // 0.5 BTC / 0.01 BTC per contract
    expect(qty).to.equal(50)
  })

  it('okxLinear converts even when its stored flag drifted to false', async () => {
    const qty = await sentQty(
      ExchangeEnum.okxLinear,
      { futures: false, coinm: false },
      BTC_SWAP,
      { symbol: 'BTC-USDT-SWAP', origQty: '0.5', reduceOnly: true },
    )
    expect(qty).to.equal(50)
  })

  it('sizedInContracts: okx spot never, okxLinear/okxInverse/kucoinLinear always', () => {
    const cases: [ExchangeEnum, boolean, boolean][] = [
      [ExchangeEnum.okx, true, false],
      [ExchangeEnum.okx, false, false],
      [ExchangeEnum.okxLinear, true, true],
      [ExchangeEnum.okxInverse, true, true],
      [ExchangeEnum.kucoinLinear, false, true],
      [ExchangeEnum.paperOkx, true, false],
      [ExchangeEnum.binanceUsdm, true, false],
    ]
    for (const [exchange, futures, want] of cases) {
      const bot = makeMainBot(exchange, { futures }, BTC_SPOT)
      expect(bot.sizedInContracts, `${exchange} futures:${futures}`).to.equal(
        want,
      )
    }
  })
})

describe('bot settings take futures/coinm from the exchange, never from the client', () => {
  it('strips futures/coinm from a spot bot', () => {
    for (const ex of [
      ExchangeEnum.okx,
      ExchangeEnum.paperOkx,
      ExchangeEnum.binance,
      ExchangeEnum.bybit,
      ExchangeEnum.bitget,
    ]) {
      expect(
        withVenueContractFlags({ futures: true, coinm: true, pair: 'X' }, ex),
        ex,
      ).to.deep.equal({ futures: false, coinm: false, pair: 'X' })
    }
  })

  it('sets futures (and coinm for inverse) on a futures venue', () => {
    expect(
      withVenueContractFlags({ futures: false }, ExchangeEnum.okxLinear),
    ).to.deep.equal({ futures: true, coinm: false })
    expect(
      withVenueContractFlags({ futures: false }, ExchangeEnum.bybitUsdm),
    ).to.deep.equal({ futures: true, coinm: false })
    expect(
      withVenueContractFlags({}, ExchangeEnum.paperOkxInverse),
    ).to.deep.equal({ futures: true, coinm: true })
    expect(
      withVenueContractFlags({ futures: true }, ExchangeEnum.krakenUsdm),
    ).to.deep.equal({ futures: true, coinm: false })
  })
})
