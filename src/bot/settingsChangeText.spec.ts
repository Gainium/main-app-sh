process.env.NODE_ENV = 'testing'

/** Spec: main-app `specs/638.settings-change-event-names-what-changed.md` §1. */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { getSettingsChangeDescription as text } from './utils'

describe('§1 settings-change text', () => {
  it('§1.1 equal blocks are not listed, whatever their key order', () => {
    expect(
      text(
        { entryExecution: { maxChasePerc: 1, mode: 'market', slices: null } },
        { entryExecution: { mode: 'market', maxChasePerc: 1, _id: 'x' } },
      ),
    ).to.equal('')
  })

  it('§1.1 a number equals the same numeric string', () => {
    expect(text({ baseOrderSize: 20 }, { baseOrderSize: '20' })).to.equal('')
    expect(text({ baseOrderSize: 0 }, { baseOrderSize: '' })).to.equal(
      'Base order size: not set -> 0',
    )
  })

  it('§1.1 two different texts are a change even when both are numeric', () => {
    expect(text({ name: '1.0' }, { name: '1' })).to.equal('Name: 1 -> 1.0')
  })

  it('a key the save leaves undefined is not a change', () => {
    expect(text({ name: undefined }, { name: 'a' })).to.equal('')
  })

  it('§1.2 only the changed fields of a block are listed', () => {
    expect(
      text(
        { entryExecution: { mode: 'limit', timeoutSec: 30, slices: 2 } },
        { entryExecution: { mode: 'market', timeoutSec: 20, slices: 2 } },
      ),
    ).to.equal('Entry execution: mode market -> limit, timeout 20 -> 30')
  })

  it('§1.3 a block that is set or cleared', () => {
    const block = { mode: 'limit', timeoutSec: 20 }
    expect(text({ tpExecution: block }, { tpExecution: null })).to.equal(
      'Take profit execution: not set -> mode limit, timeout 20',
    )
    expect(text({ tpExecution: null }, { tpExecution: block })).to.equal(
      'Take profit execution: mode limit, timeout 20 -> not set',
    )
  })

  it('§1.3 a setting stored for the first time', () => {
    expect(text({ minTp: '2' }, {})).to.equal('Min TP: not set -> 2')
    expect(text({ useMinTP: false, indicators: [], minTp: '' }, {})).to.equal(
      '',
    )
  })

  it('§1.3 a missing useDca means on', () => {
    expect(text({ useDca: false }, {})).to.equal('Use DCA: not set -> false')
    expect(text({ useDca: true }, {})).to.equal('')
  })

  it('§1.4 a pair list names what was added and removed', () => {
    expect(text({ pair: ['A', 'C'] }, { pair: ['A', 'B'] })).to.equal(
      'Pairs: added C, removed B',
    )
    expect(text({ pair: ['B', 'A'] }, { pair: ['A', 'B'] })).to.equal(
      'Pairs: order changed',
    )
    expect(text({ pair: ['A'] }, { pair: 'A' })).to.equal('')
  })

  it('§1.4 a long list is cut', () => {
    const pair = Array.from({ length: 13 }, (_, i) => `P${i}`)
    expect(text({ pair }, { pair: [] })).to.match(/P9 and 3 more$/)
  })

  it('§1.4 a list of objects is described by counts', () => {
    expect(
      text(
        {
          indicators: [
            { uuid: 'a', indicatorLength: 20 },
            { uuid: 'c', indicatorLength: 5 },
          ],
        },
        {
          indicators: [
            { uuid: 'a', indicatorLength: 14 },
            { uuid: 'b', indicatorLength: 7 },
          ],
        },
      ),
    ).to.equal('Indicators: 1 added, 1 removed, 1 edited')
  })

  it('§1.5 the next-buy timestamp keeps its format', () => {
    const at = Date.UTC(2026, 0, 2, 3, 4)
    expect(text({ hodlNextBuy: at }, { hodlNextBuy: 0 })).to.equal(
      'Time trigger next buy: 0 -> 2026-01-02',
    )
    expect(
      text({ hodlNextBuy: at, hodlHourly: true }, { hodlHourly: true }),
    ).to.equal('Time trigger next buy: not set -> 2026-01-02 03:04 UTC')
  })
})
