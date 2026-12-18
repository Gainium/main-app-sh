process.env.NODE_ENV = 'testing'

/**
 * Spec 200 — the Trades page's closed trades as one server-paged list.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  closedTradeSort,
  mergeClosedTradeKeys,
  splitKindFilter,
  withStatuses,
  type ClosedTradeKey,
} from './closedTradeList'

const key = (
  kind: ClosedTradeKey['kind'],
  id: string,
  k: number | null,
): ClosedTradeKey => ({ kind, id, k })

describe('closedTradeList (spec 200)', () => {
  it('§1.3 a page holds the rows at its position in the merged order', () => {
    const keys = [
      key('dca', 'a', 100),
      key('dca', 'b', 70),
      key('combo', 'c', 90),
      key('grid', 'd', 80),
      key('terminal', 'e', 60),
    ]
    const ids = (skip: number) =>
      mergeClosedTradeKeys(keys, -1, skip, 2).map((r) => r.id)
    expect(ids(0)).to.deep.equal(['a', 'c'])
    expect(ids(2)).to.deep.equal(['d', 'b'])
    expect(ids(4)).to.deep.equal(['e'])
  })

  it('§1.4 rows without a sort key come last in both directions', () => {
    const keys = [
      key('grid', 'x', null),
      key('dca', 'a', 2),
      key('dca', 'b', 1),
    ]
    expect(mergeClosedTradeKeys(keys, -1, 0, 3).map((r) => r.id)).to.deep.equal(
      ['a', 'b', 'x'],
    )
    expect(mergeClosedTradeKeys(keys, 1, 0, 3).map((r) => r.id)).to.deep.equal([
      'b',
      'a',
      'x',
    ])
  })

  it('§1.4 equal keys break by id, so pages never repeat or drop a row', () => {
    const keys = ['d', 'b', 'a', 'c'].map((id) => key('dca', id, 5))
    const seen = [0, 2].flatMap((skip) =>
      mergeClosedTradeKeys(keys, -1, skip, 2).map((r) => r.id),
    )
    expect(seen).to.deep.equal(['d', 'c', 'b', 'a'])
  })

  it('§1.4 sorts by close or open time; anything else falls back to close time desc', () => {
    expect(closedTradeSort(undefined)).to.deep.equal({
      field: 'closeTime',
      dir: -1,
    })
    expect(closedTradeSort({ createTime: 1 })).to.deep.equal({
      field: 'createTime',
      dir: 1,
    })
    expect(closedTradeSort({ 'profit.total': 1 })).to.deep.equal({
      field: 'closeTime',
      dir: -1,
    })
  })

  it('§1.2 the closed statuses replace any status item the caller sent', () => {
    const input = withStatuses(
      {
        page: 1,
        filterModel: {
          items: [
            { field: 'status', operator: 'isAnyOf', value: 'open' },
            { field: 'pair', operator: 'contains', value: 'BTC' },
          ],
        },
      },
      ['closed', 'canceled'],
    )
    expect(input.page).to.equal(1)
    expect(input.filterModel?.items).to.deep.equal([
      { field: 'pair', operator: 'contains', value: 'BTC' },
      { field: 'status', operator: 'isAnyOf', value: 'closed,canceled' },
    ])
  })

  describe('§1.7 kind filter', () => {
    const withItems = (
      items: { field: string; operator: string; value: unknown }[],
    ) => ({ page: 2, filterModel: { items } }) as never

    it('keeps every kind when no kind item is sent, and passes the input through', () => {
      const input = withItems([
        { field: 'pair', operator: 'contains', value: 'BTC' },
      ])
      const out = splitKindFilter(input)
      expect(out.input).to.equal(input)
      expect([...out.kinds].sort()).to.deep.equal([
        'combo',
        'dca',
        'grid',
        'signal',
        'terminal',
      ])
    })

    it('isAnyOf keeps only the named kinds, case-insensitively, and the item never reaches Mongo', () => {
      const out = splitKindFilter(
        withItems([
          { field: 'kind', operator: 'isAnyOf', value: 'DCA,Grid' },
          { field: 'pair', operator: 'contains', value: 'BTC' },
        ]),
      )
      expect([...out.kinds].sort()).to.deep.equal(['dca', 'grid'])
      expect(out.input?.page).to.equal(2)
      expect(out.input?.filterModel?.items).to.deep.equal([
        { field: 'pair', operator: 'contains', value: 'BTC' },
      ])
    })

    it('isNoneOf removes the named kinds', () => {
      const out = splitKindFilter(
        withItems([
          { field: 'kind', operator: 'isNoneOf', value: ['grid', 'Signal'] },
        ]),
      )
      expect([...out.kinds].sort()).to.deep.equal(['combo', 'dca', 'terminal'])
    })

    it('a value naming no kind matches nothing', () => {
      const out = splitKindFilter(
        withItems([{ field: 'kind', operator: 'isAnyOf', value: 'Hedge DCA' }]),
      )
      expect(out.kinds.size).to.equal(0)
    })

    it('several kind items AND together', () => {
      const out = splitKindFilter(
        withItems([
          { field: 'kind', operator: 'isAnyOf', value: 'dca,combo,grid' },
          { field: 'kind', operator: 'isNoneOf', value: 'grid' },
        ]),
      )
      expect([...out.kinds].sort()).to.deep.equal(['combo', 'dca'])
    })

    it('an unknown operator is dropped rather than sent to Mongo', () => {
      const out = splitKindFilter(
        withItems([{ field: 'kind', operator: 'contains', value: 'dc' }]),
      )
      expect(out.kinds.size).to.equal(5)
      expect(out.input?.filterModel?.items).to.deep.equal([])
    })
  })
})
