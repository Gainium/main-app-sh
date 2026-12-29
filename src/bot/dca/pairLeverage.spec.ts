/**
 * Spec 521: the decision alone, no I/O.
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { BotMarginTypeEnum, ExchangeEnum } from '../../../types'
import {
  decidePairLeverage,
  leverageIsPerSide,
  LeverageHolder,
  pairLeverageKeptWarning,
  pairLeverageRefusal,
  pairLeverageWarning,
  VenueLeverage,
  venueLeverage,
} from './pairLeverage'

const S = 'BTCUSDT'
const { isolated, cross, inherit } = BotMarginTypeEnum
const other: LeverageHolder = {
  botId: 'b1',
  botName: 'Other',
  kind: 'deal',
  leverage: 8,
}
const flat: VenueLeverage = { readable: true, held: false }
const held = (leverage?: number, iso?: boolean): VenueLeverage => ({
  readable: true,
  held: true,
  leverage,
  isolated: iso,
})
const decide = (p: Partial<Parameters<typeof decidePairLeverage>[0]>) =>
  decidePairLeverage({
    required: 11,
    marginType: isolated,
    venue: flat,
    holders: [],
    kraken: false,
    paper: false,
    ...p,
  })
const row = (
  positionSide: string,
  positionAmt: string,
  leverage: string,
  iso = true,
  symbol = S,
): any => ({ symbol, positionSide, positionAmt, leverage, isolated: iso })

describe('spec 521 — which leverage a new deal opens at', () => {
  it('§4.2 per side only on the venues that keep one per side', () => {
    const p = {
      exchange: ExchangeEnum.bybitUsdm as string,
      hedge: true,
      marginType: isolated,
      paper: false,
    }
    expect(leverageIsPerSide(p)).to.equal(true)
    expect(leverageIsPerSide({ ...p, hedge: false })).to.equal(false)
    expect(leverageIsPerSide({ ...p, marginType: cross })).to.equal(false)
    expect(
      leverageIsPerSide({ ...p, exchange: ExchangeEnum.binanceUsdm }),
    ).to.equal(false)
    expect(
      leverageIsPerSide({
        ...p,
        exchange: ExchangeEnum.paperBinanceUsdm,
        marginType: cross,
        paper: true,
      }),
    ).to.equal(true)
  })

  it('§4.2 the exchange answer is read for the shared scope only', () => {
    const probe = {
      kind: 'positions' as const,
      positions: [
        row('LONG', '1', '8'),
        row('SHORT', '0', '11'),
        row('BOTH', '3', '50', true, 'ETHUSDT'),
      ],
    }
    expect(venueLeverage(probe, S, 'SHORT', true)).to.deep.equal({
      readable: true,
      held: false,
      leverage: 11,
      isolated: true,
    })
    expect(venueLeverage(probe, S, 'SHORT', false)).to.deep.equal({
      readable: true,
      held: true,
      leverage: 8,
      isolated: true,
    })
    expect(
      venueLeverage({ kind: 'unavailable' }, S, 'LONG', false),
    ).to.deep.equal({ readable: false, held: false })
  })

  it('§4.3 a free pair: set, unless it is already there', () => {
    expect(decide({}).kind).to.equal('set')
    expect(decide({ venue: { ...flat, leverage: 5 } }).kind).to.equal('set')
    expect(decide({ venue: { ...flat, leverage: 11 } }).kind).to.equal('open')
  })

  it('§4.3 Kraken: cross never gets a leverage, isolated does', () => {
    expect(decide({ kraken: true, marginType: cross }).kind).to.equal(
      'setCross',
    )
    expect(decide({ kraken: true }).kind).to.equal('set')
  })

  it('§4.4 matching or unknown leverage opens', () => {
    expect(
      decide({ holders: [{ ...other, leverage: 11 }], venue: held(11) }).kind,
    ).to.equal('open')
    expect(
      decide({
        holders: [other],
        venue: held(undefined),
        kraken: true,
        marginType: cross,
      }).kind,
    ).to.equal('open')
  })

  it('§4.4 the exchange figure wins over the other bot’s setting', () => {
    expect(decide({ holders: [other], venue: held(11, true) }).kind).to.equal(
      'open',
    )
    expect(
      decide({ holders: [{ ...other, leverage: 11 }], venue: held(8, true) }),
    ).to.deep.include({ kind: 'refuse', leverage: 8 })
  })

  it('§4.4.2 isolated refuses, also when the exchange cannot be read', () => {
    const refused = { kind: 'refuse', holder: other, leverage: 8 }
    expect(decide({ holders: [other], venue: held(8) })).to.deep.equal(refused)
    expect(
      decide({ holders: [other], venue: { readable: false, held: false } }),
    ).to.deep.equal(refused)
  })

  it('§4.4.2 names the bot whose leverage differs', () => {
    const same = { ...other, botId: 'b0', botName: 'Same', leverage: 11 }
    expect(decide({ holders: [same, other], venue: held(8) })).to.deep.include({
      holder: other,
    })
    expect(decide({ holders: [same, other], venue: flat })).to.deep.include({
      kind: 'refuse',
      holder: other,
    })
  })

  it('§4.4.3 cross warns', () => {
    expect(
      decide({ holders: [other], venue: held(8), marginType: cross }).kind,
    ).to.equal('warnHolder')
  })

  it('§4.4.4 inherit follows the exchange, and never on paper', () => {
    const p = { holders: [other], marginType: inherit }
    expect(decide({ ...p, venue: held(8, true) }).kind).to.equal('refuse')
    expect(decide({ ...p, venue: held(8, false) }).kind).to.equal('warnHolder')
    expect(decide({ ...p, venue: held(8) }).kind).to.equal('warnHolder')
    expect(decide({ ...p, venue: held(8, true), paper: true }).kind).to.equal(
      'warnHolder',
    )
  })

  it('§4.5 a position of nobody else is never changed', () => {
    expect(decide({ venue: held(8) })).to.deep.equal({
      kind: 'warnPosition',
      leverage: 8,
    })
    expect(decide({ venue: held(11) }).kind).to.equal('open')
    expect(decide({ venue: held(undefined) }).kind).to.equal('open')
    expect(decide({ venue: { readable: false, held: false } }).kind).to.equal(
      'warnUnreadable',
    )
  })

  it('messages name the pair, both leverages and the bot', () => {
    const texts = [
      pairLeverageRefusal({
        symbol: S,
        required: 11,
        leverage: 8,
        holder: other,
      }),
      pairLeverageWarning({
        symbol: S,
        required: 11,
        decision: { kind: 'warnHolder', leverage: 8, holder: other },
      }),
      pairLeverageKeptWarning({
        required: 11,
        grid: false,
        kept: [{ symbol: S, leverage: 8, holder: other }],
      }),
    ]
    for (const t of texts) {
      for (const part of [S, '11x', '8x', '"Other"']) {
        expect(t).to.contain(part)
      }
    }
  })

  it('§4.7.1 a start on many busy pairs is one short message', () => {
    const kept = Array.from({ length: 9 }, (_, i) => ({
      symbol: `P${i}`,
      leverage: 8,
      holder: other,
    }))
    const text = pairLeverageKeptWarning({ required: 11, grid: true, kept })
    expect(text).to.contain('P4 8x').and.to.contain('and 4 more')
    expect(text).to.not.contain('P5')
    expect(text).to.contain('started or saved again')
  })
})
