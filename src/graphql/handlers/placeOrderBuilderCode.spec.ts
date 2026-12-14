process.env.NODE_ENV = 'testing'

/**
 * A manual order (the Positions page "Close" button) on a free builder-fee
 * connection must carry the builder code, exactly like the bot's own orders:
 * the client is built with `shouldCheckAffiliate` (the factory's ninth
 * argument). Paid connections and paper twins never carry it.
 *
 * Run: `npm test` (mocha). No network: the exchange chooser is faked.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { ExchangeEnum } from '../../../types'
import type { ExchangeInUser } from '../../../types'
import { placeOrderOnExchange } from './orders.handler'
import { carriesBuilderCode } from '../../exchange/builderFeeVenues'

const placeWith = async (exchange: Partial<ExchangeInUser>) => {
  let args: unknown[] = []
  const ec = {
    chooseExchangeFactory:
      () =>
      (...a: unknown[]) => {
        args = a
        return { openOrder: async () => ({ status: 'OK', data: {} }) }
      },
  }
  await placeOrderOnExchange(
    { key: 'k', secret: 's', uuid: 'u', ...exchange } as ExchangeInUser,
    { symbol: 'BTCUSDT', side: 'SELL', quantity: 0.001, price: 0 },
    ec as never,
  )
  return args
}

describe('manual orders carry the builder code on free builder-fee connections', () => {
  for (const [live, paper] of [
    [ExchangeEnum.hyperliquidLinear, ExchangeEnum.paperHyperliquidLinear],
    [ExchangeEnum.hyperliquid, ExchangeEnum.paperHyperliquid],
    [ExchangeEnum.asterUsdm, ExchangeEnum.paperAsterUsdm],
    [ExchangeEnum.aster, ExchangeEnum.paperAster],
  ]) {
    it(`${live}: free carries it, paid does not`, async () => {
      expect(
        (await placeWith({ provider: live, affiliate: true }))[8],
      ).to.equal(true)
      expect(
        (await placeWith({ provider: live, affiliate: false }))[8],
      ).to.equal(false)
      expect((await placeWith({ provider: live }))[8]).to.equal(false)
    })

    it(`${paper}: never, whatever the flag`, async () => {
      for (const affiliate of [true, false]) {
        expect(
          (await placeWith({ provider: paper, affiliate }))[8],
          `${affiliate}`,
        ).to.equal(false)
      }
    })
  }

  it('other venues never: their broker code does not depend on the flag', async () => {
    for (const provider of [ExchangeEnum.binanceUsdm, ExchangeEnum.bybitUsdm]) {
      expect(
        carriesBuilderCode({ provider, affiliate: true }),
        provider,
      ).to.equal(false)
      expect((await placeWith({ provider, affiliate: true }))[8]).to.equal(
        false,
      )
    }
  })

  it('keeps the credentials in their slots', async () => {
    const args = await placeWith({
      provider: ExchangeEnum.asterUsdm,
      affiliate: true,
      passphrase: 'p',
    })
    expect(args.slice(0, 3)).to.deep.equal(['k', 's', 'p'])
    expect(args[7]).to.equal(undefined)
  })
})
