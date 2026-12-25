/**
 * Spec 490 — the timeline names a closing order for what it was.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  CSV_HEADER,
  csvLine,
  toTimelineRow,
  type TimelineOrderDoc,
} from './query'

const row = (o: Record<string, unknown>) =>
  toTimelineRow(
    {
      _id: 'o1',
      status: 'FILLED',
      side: 'BUY',
      type: 'MARKET',
      executedQty: '1',
      price: '100',
      ...o,
    } as TimelineOrderDoc,
    undefined,
  )

const csvRole = (o: Record<string, unknown>): string =>
  csvLine(row(o)).slice(1, -1).split('","')[CSV_HEADER.indexOf('Role')]

describe('spec 490: the role of a closing order', () => {
  const cases: [string, Record<string, unknown>, string, unknown, boolean][] = [
    ['a stop loss', { sl: true }, 'Stop loss', true, false],
    ['a take profit', { sl: false }, 'Take profit', false, false],
    ['a close that does not say', {}, 'Closing order', null, false],
    ['a null flag', { sl: null }, 'Closing order', null, false],
    ['a reduction', { reduceFundsId: 'r1' }, 'Reduce', null, true],
    [
      'a reduction that also states sl',
      { reduceFundsId: 'r1', sl: true },
      'Reduce',
      null,
      true,
    ],
  ]
  for (const [name, fields, label, sl, reduceFunds] of cases) {
    it(`§4.1 §4.3 ${name}: ${label}`, () => {
      const o = { typeOrder: 'dealTP', ...fields }
      expect(csvRole(o)).to.equal(label)
      expect(row(o)).to.include({ typeOrder: 'dealTP', sl, reduceFunds })
    })
  }

  it('§4.2 every other role keeps its label, whatever sl says', () => {
    const labels: Record<string, string> = {
      dealStart: 'Base',
      dealRegular: 'DCA',
      stop: 'Stop loss',
      dealGrid: 'Grid',
      regular: 'Grid',
      br: 'Reduce',
      liquidation: 'Liquidation',
      somethingNew: 'somethingNew',
    }
    for (const [typeOrder, label] of Object.entries(labels))
      for (const sl of [undefined, true, false]) {
        expect(csvRole({ typeOrder, sl })).to.equal(label)
        expect(row({ typeOrder, sl }).sl).to.equal(null)
      }
  })
})
