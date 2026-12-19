process.env.NODE_ENV = 'testing'

/**
 * `handleOrderErrors` takes a 7th argument, `setEvent`. `sendOrderToExchange`
 * passes `false` for a refusal held for retry (closed market, post-only,
 * reduce-only room...), whose user notice is sent once per spell instead of
 * as a bot event per refusal.
 *
 * The DCA and combo helpers override `handleOrderErrors`. An override that
 * stops at six parameters drops the 7th silently (TypeScript allows a
 * narrower override), and `setEvent` falls back to `true` in `MainBot`. This
 * asserts the flag reaches `handleErrors` through both overrides.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { ExchangeEnum, TypeOrderEnum } from '../../types'
import createDCABotHelper from './dcaHelper'
import createComboBotHelper from './comboHelper'

const DCAHelper: any = createDCABotHelper()
const ComboHelper: any = createComboBotHelper()

const CLOSED =
  'Bitget is not accepting orders on XYZUSDT right now: the market is closed'

const order: any = {
  clientOrderId: 'CMB-GR-level-1',
  symbol: 'XYZUSDT',
  dealId: 'deal-a',
  botId: 'bot',
  typeOrder: TypeOrderEnum.dealGrid,
  status: 'NEW',
  type: 'LIMIT',
  side: 'BUY',
  origQty: '1',
  executedQty: '0',
  price: '100',
}

const harness = (Helper: any) => {
  const bot: any = Object.create(Helper.prototype)
  const calls: unknown[][] = []
  bot.botId = 'bot'
  bot.exchange = ExchangeEnum.bitgetUsdm
  bot.handleErrors = async (...args: unknown[]) => {
    calls.push(args)
  }
  bot.isErrorNotEnoughBalance = () => false
  bot.spotShortfallTriggered = () => false
  bot.settleFlatDealAfterGridRefusal = async () => undefined
  bot.handleWarn = () => undefined
  return { bot, calls }
}

// handleErrors(e, method, step, setError, sendError, setEvent, force, symbol)
const SET_EVENT = 5

for (const [name, Helper] of [
  ['DCA', DCAHelper],
  ['combo', ComboHelper],
] as const) {
  describe(`${name} handleOrderErrors forwards setEvent`, () => {
    it('a refusal held for retry writes no bot event', async () => {
      const { bot, calls } = harness(Helper)
      await bot.handleOrderErrors(
        CLOSED,
        order,
        'limitOrders()',
        'Send new order request',
        true,
        true,
        false,
      )
      expect(calls).to.have.length(1)
      expect(calls[0][SET_EVENT]).to.equal(false)
    })
    it('any other refusal still writes one (default true)', async () => {
      const { bot, calls } = harness(Helper)
      await bot.handleOrderErrors(CLOSED, order, 'limitOrders()', 'step')
      expect(calls).to.have.length(1)
      expect(calls[0][SET_EVENT]).to.equal(true)
    })
  })
}
