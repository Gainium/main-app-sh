process.env.NODE_ENV = 'testing'

/**
 * Spec: `specs/539.a-stop-loss-close-does-not-queue-behind-dca-cancels.md` §1.1.7.
 * Run: `npm test` (mocha) from core/.
 */
import { expect } from 'chai'
import {
  BotType,
  CloseDCATypeEnum,
  DCACloseTriggerEnum,
  ExchangeEnum,
} from '../../../types'
import { cancelsDcaTogether } from './stopLossSweep'

const stop = {
  botType: BotType.dca,
  exchange: ExchangeEnum.bybitUsdm,
  sl: true,
  trailingTp: false,
  closeType: CloseDCATypeEnum.closeByMarket,
  closeTrigger: DCACloseTriggerEnum.sl,
}

describe('which closes cancel their DCA orders together (spec 539 §1.1.7)', () => {
  it('only Bybit and Bitget futures', () => {
    const venues = Object.values(ExchangeEnum).filter((exchange) =>
      cancelsDcaTogether({ ...stop, exchange }),
    )
    expect(venues).to.have.members([
      ExchangeEnum.bybitUsdm,
      ExchangeEnum.bybitCoinm,
      ExchangeEnum.bitgetUsdm,
      ExchangeEnum.bitgetCoinm,
    ])
    expect(cancelsDcaTogether({ ...stop, exchange: undefined })).to.equal(false)
  })

  it('a trailing stop loss is a stop loss', () => {
    const closeTrigger = DCACloseTriggerEnum.trailing
    expect(cancelsDcaTogether({ ...stop, closeTrigger })).to.equal(true)
  })

  for (const [name, over] of Object.entries({
    'not a stop loss': { sl: false },
    'a trailing take profit': { trailingTp: true },
    'a take profit': { closeTrigger: DCACloseTriggerEnum.tp },
    'a liquidation': { liquidationPrice: 90 },
    'a close by limit': { closeType: CloseDCATypeEnum.closeByLimit },
    'a deal cancel': { closeType: CloseDCATypeEnum.cancel },
    'a combo deal': { botType: BotType.combo },
  })) {
    it(`not for ${name}`, () => {
      expect(cancelsDcaTogether({ ...stop, ...over })).to.equal(false)
    })
  }
})
