process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec `156.kucoin-cancelled-dca-order-topped-up-at-market`.
 *
 * A KuCoin spot DCA order (LIMIT, 58778.9383 STX) filled 59.9214 and was
 * then cancelled on the exchange. KuCoin's stream reports that cancel as
 * `FILLED` with the partial quantity, and `buyRemainder` sold the other
 * 58719.0169 at market as `GA-BR-…`.
 *
 * Drives the REAL `buyRemainder` off the prototype (harness shape from
 * `unfillableTopUp.spec.ts`). Nothing opens a connection.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { ExchangeEnum, BotType, TypeOrderEnum } from '../../types'
import MainBot from './main'
import { MathHelper } from '../utils/math'

type Row = Record<string, any>

/** KuCoin spot STX-USDT. */
const STX_INFO = {
  pair: 'STX-USDT',
  priceAssetPrecision: 4,
  baseAsset: {
    minAmount: 0.0001,
    maxAmount: 10000000,
    step: 0.0001,
    maxMarketAmount: 10000000,
    name: 'STX',
  },
  quoteAsset: { minAmount: 0.1, name: 'USDT' },
}

/** `D-RO-y9yZ…` as the stream delivered it at 2026-10-13T16:56:03Z. */
const makeDcaOrder = (over: Row = {}) => ({
  clientOrderId: 'D-RO-y9yZedgZghgkgfsmxjgmQHOwi2SNPF',
  symbol: 'STX-USDT',
  side: 'SELL',
  type: 'LIMIT',
  status: 'FILLED',
  orderId: '123',
  origQty: '58778.9383',
  executedQty: '59.9214',
  price: '0.4646',
  origPrice: '0.4646',
  exchange: ExchangeEnum.kucoin,
  typeOrder: TypeOrderEnum.dealRegular,
  dealId: '6abae1e7f8528e59bae2ef86',
  reduceOnly: false,
  positionSide: undefined,
  ...over,
})

const makeBot = () => {
  const bot: any = Object.create(MainBot.prototype)
  const sent: Row[] = []
  const logs: string[] = []
  Object.assign(bot, {
    botId: '6aa9a20703617d48a1920c6c',
    botType: BotType.dca,
    math: new MathHelper(),
    partiallyFilledFilledSet: new Set(),
    data: { exchange: ExchangeEnum.kucoin, settings: {} },
    sent,
    logs,
    getExchangeInfo: async () => STX_INFO,
    getLatestPrice: async () => 0.4267,
    baseAssetPrecision: async () => 4,
    getOrderId: (p: string) => `${p}-test`,
    handleLog: (m: string) => {
      logs.push(m)
    },
    sendGridToExchange: async (grid: Row) => {
      sent.push(grid)
      return {
        clientOrderId: grid.newClientOrderId,
        side: 'SELL',
        status: 'FILLED',
        executedQty: `${grid.qty}`,
        price: '0.4267',
        transactTime: 1,
      }
    },
  })
  Object.defineProperty(bot, 'coinm', { value: false, configurable: true })
  return bot
}

/**
 * §2.5: a KuCoin USDT futures DCA order for 147 1INCH, 6 filled, reported
 * `FILLED` right after the deal's take profit closed the deal.
 */
const makeFuturesDcaOrder = (over: Row = {}) =>
  makeDcaOrder({
    clientOrderId: 'D-RO-futuresPartFilled',
    symbol: '1INCHUSDTM',
    side: 'BUY',
    origQty: '147',
    executedQty: '6',
    price: '0.0501',
    origPrice: '0.0501',
    cummulativeQuoteQty: '0.3006',
    exchange: ExchangeEnum.kucoinLinear,
    ...over,
  })

const makeFuturesBot = () => {
  const bot = makeBot()
  Object.assign(bot, {
    data: { exchange: ExchangeEnum.kucoinLinear, settings: {} },
    getExchangeInfo: async () => ({
      ...STX_INFO,
      pair: '1INCHUSDTM',
      baseAsset: {
        minAmount: 1,
        maxAmount: 10000000,
        step: 1,
        maxMarketAmount: 10000000,
        name: '1INCH',
      },
      quoteAsset: { minAmount: 0.01, name: 'USDT' },
    }),
    getLatestPrice: async () => 0.0516,
    baseAssetPrecision: async () => 0,
  })
  return bot
}

describe('spec 156 — cancelled KuCoin DCA order is not topped up', () => {
  it('§1.1 a cancelled, partly filled LIMIT DCA order sends no remainder order and keeps what filled', async () => {
    const bot = makeBot()
    const result = await bot.buyRemainder(makeDcaOrder())
    expect(bot.sent).to.have.length(0)
    expect(result.executedQty).to.equal('59.9214')
    expect(result.price).to.equal('0.4646')
    expect(
      bot.logs.some((l: string) => l.includes('cancelled on the exchange')),
    ).to.equal(true)
  })

  it('§1.1 the same holds for a long (BUY) DCA order', async () => {
    const bot = makeBot()
    await bot.buyRemainder(makeDcaOrder({ side: 'BUY' }))
    expect(bot.sent).to.have.length(0)
  })

  it('§1.2 a KuCoin MARKET DCA order the venue ended short is still completed', async () => {
    const bot = makeBot()
    const result = await bot.buyRemainder(makeDcaOrder({ type: 'MARKET' }))
    expect(bot.sent).to.have.length(1)
    expect(result.executedQty).to.equal('58778.9383')
  })

  it('§1.3 a KuCoin LIMIT base entry is still completed', async () => {
    const bot = makeBot()
    await bot.buyRemainder(
      makeDcaOrder({ typeOrder: TypeOrderEnum.dealStart }),
    )
    expect(bot.sent).to.have.length(1)
  })

  it('§1.3 a KuCoin LIMIT take-profit is still completed', async () => {
    const bot = makeBot()
    await bot.buyRemainder(makeDcaOrder({ typeOrder: TypeOrderEnum.dealTP }))
    expect(bot.sent).to.have.length(1)
  })

  it('§1.3 another venue’s short FILLED LIMIT DCA order is still completed', async () => {
    const bot = makeBot()
    await bot.buyRemainder(makeDcaOrder({ exchange: ExchangeEnum.binance }))
    expect(bot.sent).to.have.length(1)
  })

  it('§1.4 a cancelled, partly filled KuCoin futures DCA order (6 of 147) sends no remainder order and keeps what filled', async () => {
    const bot = makeFuturesBot()
    const result = await bot.buyRemainder(makeFuturesDcaOrder())
    expect(bot.sent).to.have.length(0)
    expect(result.executedQty).to.equal('6')
    expect(result.price).to.equal('0.0501')
    expect(result.cummulativeQuoteQty).to.equal('0.3006')
    expect(
      bot.logs.some((l: string) => l.includes('cancelled on the exchange')),
    ).to.equal(true)
  })

  it('§1.4 the same holds for a futures short (SELL) DCA order', async () => {
    const bot = makeFuturesBot()
    await bot.buyRemainder(makeFuturesDcaOrder({ side: 'SELL' }))
    expect(bot.sent).to.have.length(0)
  })

  it('§1.4 a KuCoin futures MARKET DCA order, base entry and take-profit are still completed', async () => {
    for (const over of [
      { type: 'MARKET' },
      { typeOrder: TypeOrderEnum.dealStart },
      { typeOrder: TypeOrderEnum.dealTP },
    ]) {
      const bot = makeFuturesBot()
      const result = await bot.buyRemainder(makeFuturesDcaOrder(over))
      expect(bot.sent, JSON.stringify(over)).to.have.length(1)
      expect(bot.sent[0].qty).to.equal(141)
      expect(result.executedQty).to.equal('147')
    }
  })
})
