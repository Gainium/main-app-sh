process.env.NODE_ENV = 'testing'

/**
 * Spec 410: combo take profit price-move floor (tpPerc / leverage >= 0.3).
 * Checked only when a field the rule reads changes.
 */
import { expect } from 'chai'
import { StatusEnum } from '../../types'
import {
  checkComboTpFloor,
  comboTpEffectiveLeverage,
  comboTpMinPerc,
} from './utils'

const fut = (lev: number, extra: Record<string, unknown> = {}) => ({
  useTp: true,
  futures: true,
  marginType: 'cross',
  leverage: lev,
  ...extra,
})

describe('spec 410 combo TP price-move floor', () => {
  it('min tpPerc follows the §3.1 table', () => {
    expect(comboTpMinPerc(1)).to.equal(0.3)
    expect(comboTpMinPerc(3)).to.equal(0.9)
    expect(comboTpMinPerc(5)).to.equal(1.5)
    expect(comboTpMinPerc(10)).to.equal(3)
  })

  it('effective leverage: spot and inherit count as 1x', () => {
    expect(comboTpEffectiveLeverage({ futures: false, leverage: 10 })).to.equal(1)
    expect(
      comboTpEffectiveLeverage({
        futures: true,
        marginType: 'inherit',
        leverage: 10,
      }),
    ).to.equal(1)
    expect(
      comboTpEffectiveLeverage({ futures: true, marginType: 'cross', leverage: '5' }),
    ).to.equal(5)
  })

  it('create: refuses 1% at 5x, accepts 1.5% at 5x and 0.3% on spot', () => {
    const r = checkComboTpFloor({}, fut(5, { tpPerc: '1' }))
    expect(r.status).to.equal(StatusEnum.notok)
    expect((r as { reason: string }).reason).to.contain('enter at least 1.5%')
    expect(checkComboTpFloor({}, fut(5, { tpPerc: '1.5' })).status).to.equal(
      StatusEnum.ok,
    )
    expect(
      checkComboTpFloor({}, { useTp: true, futures: false, tpPerc: '0.3' })
        .status,
    ).to.equal(StatusEnum.ok)
    expect(
      checkComboTpFloor({}, { useTp: true, futures: false, tpPerc: '0.2' })
        .status,
    ).to.equal(StatusEnum.notok)
  })

  it('a stored bot below the floor stays editable in unrelated fields', () => {
    const stored = fut(10, { tpPerc: '1' })
    expect(checkComboTpFloor(stored, { name: 'x', step: '0.5' }).status).to.equal(
      StatusEnum.ok,
    )
    // Re-sending the same values is not a change, whatever their type.
    expect(
      checkComboTpFloor(stored, { tpPerc: 1, leverage: '10', useTp: true })
        .status,
    ).to.equal(StatusEnum.ok)
    const multi = fut(10, {
      useMultiTp: true,
      multiTp: [{ target: '1', amount: '100', _id: 'a' }],
    })
    expect(
      checkComboTpFloor(multi, {
        multiTp: [{ target: '1', amount: '100', uuid: 'x' }],
      }).status,
    ).to.equal(StatusEnum.ok)
  })

  it('raising leverage on a stored bot re-checks the TP', () => {
    const stored = fut(2, { tpPerc: '1' })
    expect(checkComboTpFloor(stored, { leverage: 5 }).status).to.equal(
      StatusEnum.notok,
    )
  })

  it('multi TP: the lowest target must clear the floor', () => {
    const r = checkComboTpFloor(
      {},
      fut(5, {
        useMultiTp: true,
        multiTp: [{ target: '2' }, { target: '1' }],
      }),
    )
    expect(r.status).to.equal(StatusEnum.notok)
  })

  it('skips TP off, fixed TP prices, non-TP close and bound variables', () => {
    expect(
      checkComboTpFloor({}, fut(10, { tpPerc: '0.5', useTp: false })).status,
    ).to.equal(StatusEnum.ok)
    expect(
      checkComboTpFloor({}, fut(10, { tpPerc: '0.5', useFixedTPPrices: true }))
        .status,
    ).to.equal(StatusEnum.ok)
    expect(
      checkComboTpFloor({}, fut(10, { tpPerc: '0.5', dealCloseCondition: 'techInd' }))
        .status,
    ).to.equal(StatusEnum.ok)
    expect(
      checkComboTpFloor({}, fut(10, { tpPerc: '0.5' }), {
        boundPaths: ['settings.tpPerc'],
      }).status,
    ).to.equal(StatusEnum.ok)
  })
})
