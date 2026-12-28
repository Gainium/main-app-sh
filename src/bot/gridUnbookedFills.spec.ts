import { describe, it } from 'mocha'
import { expect } from 'chai'
import { TypeOrderEnum } from '../../types'
import { fillsOfCurrentRun, splitUnbookedFills } from './gridUnbookedFills'

const f = (
  clientOrderId: string,
  updateTime: number,
  typeOrder = TypeOrderEnum.regular,
) => ({ clientOrderId, updateTime, typeOrder })
const ids = (rows: { clientOrderId: string }[]) =>
  rows.map((r) => r.clientOrderId)

describe('unbooked grid fills (spec 511)', () => {
  for (const type of [TypeOrderEnum.swap, TypeOrderEnum.stop]) {
    it(`§4.3 leaves out fills from before the last ${type}`, () => {
      const rows = [f('a', 1), f('s', 2, type), f('b', 3)]
      expect(ids(fillsOfCurrentRun(rows))).to.deep.equal(['b'])
    })
  }

  it('§4.4 fills newer than every booked one move the grid, oldest first', () => {
    const r = splitUnbookedFills(
      [f('c', 3), f('b', 2), f('a', 1)],
      new Set(['a']),
    )
    expect(ids(r.anchor)).to.deep.equal(['b', 'c'])
    expect(r.book).to.deep.equal([])
  })

  it('§4.5 fills older than a booked one are only recorded', () => {
    const r = splitUnbookedFills([f('a', 1), f('b', 2)], new Set(['b']))
    expect(r.anchor).to.deep.equal([])
    expect(ids(r.book)).to.deep.equal(['a'])
  })

  it('§4.4 fills from before a settings change are only recorded', () => {
    const r = splitUnbookedFills([f('a', 1), f('b', 5)], new Set(), 3)
    expect(ids(r.anchor)).to.deep.equal(['b'])
    expect(ids(r.book)).to.deep.equal(['a'])
  })
})
