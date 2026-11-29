process.env.NODE_ENV = 'testing'

/**
 * Webhook add/reduce funds whose size is below one lot: the order is raised
 * to the lot (unchanged behaviour) and the warning names the size the webhook
 * asked for. That size used to be rounded to the lot step first, so a 20 USDT
 * addition on a 0.001 BTC lot read "increased from 0 BTC".
 *
 * Drives the REAL `addDealFunds` / `reduceDealFunds` on an `Object.create`-d
 * DCA helper; exchange info, price and the venue send are stubbed.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { AddFundsTypeEnum, OrderSizeTypeEnum } from '../../types'
import { MathHelper } from '../utils/math'
import MainBot from './main'
import createDCABotHelper from './dcaHelper'

const Helper: any = createDCABotHelper(MainBot as any)

const PRICE = 84643.4

function makeBot() {
  const bot: any = Object.create(Helper.prototype)
  const errors: string[] = []
  const sent: any[] = []
  bot.botId = '000000000000000000001794'
  bot.userId = 'u'
  bot.math = new MathHelper()
  bot.data = { exchange: 'binanceUsdm', exchangeUUID: 'x', settings: {} }
  bot.startMethod = () => 'm'
  bot.endMethod = () => undefined
  bot.handleDebug = () => undefined
  bot.handleErrors = (msg: string) => {
    errors.push(msg)
  }
  bot.getOrderId = (p: string) => `${p}-1`
  bot.getDeal = () => ({
    deal: {
      _id: 'd',
      status: 'open',
      symbol: {
        symbol: 'BTCUSDT_261225',
        baseAsset: 'BTC',
        quoteAsset: 'USDT',
      },
      currentBalances: { base: 1, quote: 100000 },
      initialBalances: { base: 1, quote: 100000 },
    },
  })
  bot.getLatestPrice = async () => PRICE
  bot.getExchangeInfo = async () => ({
    baseAsset: { step: 0.001, minAmount: 0.001 },
    quoteAsset: { minAmount: 5 },
    priceAssetPrecision: 1,
  })
  // reduce sizes its order off the deal's TP order; the warning is raised
  // before that, so stop there.
  bot.getTPOrder = async () => {
    throw new Error('stop')
  }
  bot.sendOrderToExchange = async (o: any) => {
    sent.push(o)
    return null
  }
  return { bot, errors, sent }
}

const settings = {
  qty: '20',
  useLimitPrice: false,
  asset: OrderSizeTypeEnum.quote,
  type: AddFundsTypeEnum.fixed,
}

const run = (bot: any, method: string) =>
  bot[method](bot.botId, 'd', { ...settings }, true).catch((e: Error) => {
    if (e.message !== 'stop') throw e
  })

for (const method of ['addDealFunds', 'reduceDealFunds']) {
  describe(`${method} from a webhook below one lot`, () => {
    it('names the requested size, not the lot-rounded 0', async () => {
      const { bot, errors } = makeBot()
      await run(bot, method)
      const warn = errors.find((e) => e.includes('was increased from'))
      expect(warn).to.equal(
        'Order qty was increased from 0.00023629 BTC to 0.001 BTC due to exchange minimum requirements',
      )
    })

  })
}

describe('addDealFunds from a webhook below one lot', () => {
  it('still sends one lot', async () => {
    const { bot, sent } = makeBot()
    await run(bot, 'addDealFunds')
    expect(sent.map((o) => o.origQty)).to.deep.equal(['0.001'])
  })
})
