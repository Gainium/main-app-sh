/**
 * Adding an Aster connection: which ids are Aster, and the self-hosted refusal.
 *
 * Run: `npm test` (mocha). Pure.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { ExchangeEnum } from '../../types'
import {
  ASTER_EXCHANGES,
  ASTER_NOT_ON_SELF_HOSTED,
  isAsterExchange,
  selfHostedAsterRefusal,
} from './asterAccess'

describe('asterAccess', () => {
  it('names exactly the four Aster ids', () => {
    expect([...ASTER_EXCHANGES].sort()).to.deep.equal(
      ['aster', 'asterUsdm', 'paperAster', 'paperAsterUsdm'].sort(),
    )
    for (const e of ASTER_EXCHANGES) expect(isAsterExchange(e)).to.equal(true)
  })

  it('does not match other venues or empty input', () => {
    for (const e of [
      ExchangeEnum.binance,
      ExchangeEnum.hyperliquid,
      ExchangeEnum.paperBybit,
      'asterAll',
      '',
      null,
      undefined,
    ])
      expect(isAsterExchange(e as ExchangeEnum)).to.equal(false)
  })

  it('refuses every Aster add on self-hosted, and nothing else', () => {
    for (const e of ASTER_EXCHANGES)
      expect(selfHostedAsterRefusal(e)).to.equal(ASTER_NOT_ON_SELF_HOSTED)
    expect(selfHostedAsterRefusal(ExchangeEnum.bybit)).to.equal(null)
  })
})
