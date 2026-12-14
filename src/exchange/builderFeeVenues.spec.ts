/**
 * The builder-fee venue registry: one entry per venue, and the lookups every
 * caller uses instead of naming a venue.
 *
 * Run: `npm test` (mocha). Pure.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { ExchangeEnum } from '../../types'
import {
  asterSpotFeeTenthBp,
  brokerCodeExchangeOf,
  builderFeeExchangeList,
  builderFeeNotApprovedReason,
  builderFeeSummary,
  builderFeeVenueOf,
  builderFeeVenues,
  isBuilderFeeExchange,
  tenthBpToPercent,
} from './builderFeeVenues'

describe('builder-fee venue registry', () => {
  it('Hyperliquid is the builder-fee venue for both of its live legs', () => {
    expect(builderFeeExchangeList).to.deep.equal([
      ExchangeEnum.hyperliquid,
      ExchangeEnum.hyperliquidLinear,
      ExchangeEnum.aster,
      ExchangeEnum.asterUsdm,
    ])
    const hl = builderFeeVenueOf(ExchangeEnum.hyperliquidLinear)
    expect(hl?.name).to.equal('Hyperliquid')
    expect(hl?.brokerCodeExchange).to.equal(ExchangeEnum.hyperliquid)
    expect(builderFeeVenueOf(ExchangeEnum.hyperliquid)).to.equal(hl)
  })

  it('carries the fees the connector puts on Hyperliquid orders', () => {
    const hl = builderFeeVenueOf(ExchangeEnum.hyperliquid)!
    expect(hl.legs[ExchangeEnum.hyperliquid]).to.deep.equal({
      market: 'spot',
      feeTenthBp: 70,
    })
    expect(hl.legs[ExchangeEnum.hyperliquidLinear]).to.deep.equal({
      market: 'perps',
      feeTenthBp: 45,
    })
    expect(builderFeeSummary(hl)).to.equal('0.07% spot / 0.045% perps')
  })

  it('paper twins and other venues are not builder-fee venues', () => {
    for (const e of [
      ExchangeEnum.paperHyperliquid,
      ExchangeEnum.paperHyperliquidLinear,
      ExchangeEnum.paperAsterUsdm,
      ExchangeEnum.paperAster,
      ExchangeEnum.binance,
      ExchangeEnum.bybitUsdm,
      undefined,
      null,
      '',
      'toString',
    ]) {
      expect(isBuilderFeeExchange(e), `${e}`).to.equal(false)
      expect(builderFeeVenueOf(e), `${e}`).to.equal(null)
    }
  })

  it('reads a builder leg’s code from its venue row, everything else from its own', () => {
    expect(brokerCodeExchangeOf(ExchangeEnum.hyperliquidLinear)).to.equal(
      ExchangeEnum.hyperliquid,
    )
    expect(brokerCodeExchangeOf(ExchangeEnum.hyperliquid)).to.equal(
      ExchangeEnum.hyperliquid,
    )
    for (const e of [
      ExchangeEnum.paperHyperliquid,
      ExchangeEnum.paperHyperliquidLinear,
      ExchangeEnum.binance,
      ExchangeEnum.bybit,
    ]) {
      expect(brokerCodeExchangeOf(e)).to.equal(e)
    }
  })

  it('every entry is well formed and no exchange belongs to two venues', () => {
    const seen = new Set<string>()
    for (const v of builderFeeVenues) {
      expect(v.name).to.be.a('string').and.not.equal('')
      const legs = Object.entries(v.legs)
      expect(legs).to.not.be.empty
      for (const [e, leg] of legs) {
        expect(Object.values(ExchangeEnum)).to.include(e)
        expect(e.toLowerCase().startsWith('paper'), e).to.equal(false)
        expect(seen.has(e), e).to.equal(false)
        seen.add(e)
        expect(leg!.feeTenthBp).to.be.greaterThan(0)
      }
    }
  })

  it('formats tenths of a basis point as a percent', () => {
    expect(tenthBpToPercent(70)).to.equal('0.07%')
    expect(tenthBpToPercent(45)).to.equal('0.045%')
    expect(tenthBpToPercent(100)).to.equal('0.1%')
  })

  it('keeps the Hyperliquid add-exchange refusal text unchanged', () => {
    expect(
      builderFeeNotApprovedReason(builderFeeVenueOf(ExchangeEnum.hyperliquid)!),
    ).to.equal(
      'Hyperliquid builder fee not approved for this wallet. On the free plan Gainium is paid through Hyperliquid builder fees (0.07% spot / 0.045% perps) instead of credits, so your main wallet has to approve Gainium as a builder before the account can be connected. Reconnect with "Free (approve builder fees)" and confirm BOTH wallet prompts — the agent wallet and the builder fee. If your wallet only prompted once, the builder-fee approval did not go through. On a paid plan you can connect with "Regular" instead.',
    )
  })

  it('Aster is a builder-fee venue: spot at 0.07%, perps at 0.045%, one broker-code row', () => {
    const aster = builderFeeVenueOf(ExchangeEnum.asterUsdm)
    expect(aster?.name).to.equal('Aster')
    expect(aster?.brokerCodeExchange).to.equal(ExchangeEnum.asterUsdm)
    expect(aster?.legs).to.deep.equal({
      [ExchangeEnum.aster]: { market: 'spot', feeTenthBp: 70 },
      [ExchangeEnum.asterUsdm]: { market: 'perps', feeTenthBp: 45 },
    })
    expect(builderFeeVenueOf(ExchangeEnum.aster)).to.equal(aster)
    expect(builderFeeSummary(aster!)).to.equal('0.07% spot / 0.045% perps')
    for (const e of [ExchangeEnum.aster, ExchangeEnum.asterUsdm]) {
      expect(brokerCodeExchangeOf(e), e).to.equal(ExchangeEnum.asterUsdm)
    }
    for (const e of [ExchangeEnum.paperAster, ExchangeEnum.paperAsterUsdm]) {
      expect(brokerCodeExchangeOf(e), e).to.equal(e)
    }
  })

  it('Aster spot charges 0.01% on testnet (ASTERENV=demo), 0.07% on mainnet; perps and HL unchanged', () => {
    const prev = process.env.ASTERENV
    try {
      process.env.ASTERENV = 'demo'
      const aster = builderFeeVenueOf(ExchangeEnum.aster)!
      expect(asterSpotFeeTenthBp()).to.equal(10)
      expect(aster.legs).to.deep.equal({
        [ExchangeEnum.aster]: { market: 'spot', feeTenthBp: 10 },
        [ExchangeEnum.asterUsdm]: { market: 'perps', feeTenthBp: 45 },
      })
      expect(builderFeeSummary(aster)).to.equal('0.01% spot / 0.045% perps')
      expect(
        builderFeeVenueOf(ExchangeEnum.hyperliquid)!.legs[
          ExchangeEnum.hyperliquid
        ],
      ).to.deep.equal({ market: 'spot', feeTenthBp: 70 })
      delete process.env.ASTERENV
      expect(aster.legs[ExchangeEnum.aster]?.feeTenthBp).to.equal(70)
      process.env.ASTERENV = 'mainnet'
      expect(aster.legs[ExchangeEnum.aster]?.feeTenthBp).to.equal(70)
    } finally {
      if (prev === undefined) delete process.env.ASTERENV
      else process.env.ASTERENV = prev
    }
  })

  it('the Aster refusal names only the fees of the legs being added; HL always names both', () => {
    const aster = builderFeeVenueOf(ExchangeEnum.aster)!
    const fees = (adding?: ExchangeEnum[]) =>
      /builder fees \(([^)]*)\)/.exec(
        builderFeeNotApprovedReason(aster, adding),
      )![1]
    expect(fees([ExchangeEnum.asterUsdm])).to.equal('0.045% perps')
    expect(fees([ExchangeEnum.aster])).to.equal('0.07% spot')
    expect(fees([ExchangeEnum.asterUsdm, ExchangeEnum.aster])).to.equal(
      '0.07% spot / 0.045% perps',
    )
    expect(fees()).to.equal('0.07% spot / 0.045% perps')
    const hl = builderFeeVenueOf(ExchangeEnum.hyperliquid)!
    const hlText = builderFeeNotApprovedReason(hl)
    for (const adding of [
      [ExchangeEnum.hyperliquid],
      [ExchangeEnum.hyperliquidLinear],
      [ExchangeEnum.hyperliquid, ExchangeEnum.hyperliquidLinear],
    ]) {
      expect(builderFeeNotApprovedReason(hl, adding), `${adding}`).to.equal(
        hlText,
      )
    }
  })

  it('Hyperliquid legs and fees are unchanged by Aster spot', () => {
    const hl = builderFeeVenueOf(ExchangeEnum.hyperliquid)!
    expect(hl.legs).to.deep.equal({
      [ExchangeEnum.hyperliquid]: { market: 'spot', feeTenthBp: 70 },
      [ExchangeEnum.hyperliquidLinear]: { market: 'perps', feeTenthBp: 45 },
    })
    expect(hl.howToApprove).to.equal(undefined)
  })

  it('the Aster refusal names both fees and asks for every wallet prompt', () => {
    const text = builderFeeNotApprovedReason(
      builderFeeVenueOf(ExchangeEnum.aster)!,
    )
    expect(text).to.match(/^Aster builder fee not approved for this wallet\./)
    expect(text).to.contain('Aster builder fees (0.07% spot / 0.045% perps)')
    expect(text).to.contain('confirm every wallet prompt')
    expect(text).to.contain(
      'the builder fee is approved apart from the API wallet',
    )
    expect(text).to.not.contain('BOTH wallet prompts')
    expect(text).to.match(/connect with "Regular" instead\.$/)
  })
})
