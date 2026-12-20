process.env.NODE_ENV = 'testing'

/**
 * A deal moved bot → terminal → bot is booked as one synthetic fill at its
 * average price, stamped at the move. Order reads must show the source deal's
 * real fills in its place (relabelled to the viewed deal), follow a chain of
 * moves, and never lose an entry when the source cannot be shown.
 *
 * Run: `npm test` (mocha). No network / DB.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  withImportedFillHistory,
  type ImportedFillHistoryDeps,
} from './importedFillHistory'
import type { Order } from '../../types'

const fill = (id: string, dealId: string, extra: Partial<Order> = {}): Order =>
  ({
    clientOrderId: id,
    dealId,
    botId: `bot-of-${dealId}`,
    status: 'FILLED',
    price: '100',
    executedQty: '1',
    transactTime: 1,
    ...extra,
  }) as Order

const deps = (
  deals: Record<string, { type?: string } | null>,
  orders: Record<string, Order[]>,
): ImportedFillHistoryDeps & { reads: string[] } => {
  const reads: string[] = []
  return {
    reads,
    readDeal: async (id) => deals[id] ?? null,
    readFilledOrders: async (id) => {
      reads.push(id)
      return orders[id] ?? []
    },
  }
}

const view = { dealId: 'merged', botId: 'target-bot' }

describe('importedFillHistory', () => {
  it('replaces the synthetic import fill with the source deal fills, relabelled', async () => {
    const real = [
      fill('a', 'source', { transactTime: 10 }),
      fill('b', 'source', { transactTime: 20 }),
    ]
    const synthetic = fill('synthetic', 'merged', {
      importedFromDealId: 'source',
      orderId: '-1',
    })
    const own = fill('own', 'merged')
    const out = await withImportedFillHistory(
      [own, synthetic],
      deps({ source: { type: 'regular' } }, { source: real }),
      view,
    )
    expect(out.map((o) => o.clientOrderId)).to.deep.equal(['own', 'a', 'b'])
    expect(out.map((o) => o.transactTime)).to.deep.equal([1, 10, 20])
    expect(out.every((o) => o.dealId === 'merged')).to.equal(true)
    expect(out.slice(1).every((o) => o.botId === 'target-bot')).to.equal(true)
    // The source rows themselves are not mutated.
    expect(real.every((o) => o.dealId === 'source')).to.equal(true)
  })

  it('follows a chain of moves to the original fills', async () => {
    const out = await withImportedFillHistory(
      [fill('s2', 'merged', { importedFromDealId: 'mid' })],
      deps(
        { mid: { type: 'regular' }, first: { type: 'regular' } },
        {
          mid: [
            fill('s1', 'mid', { importedFromDealId: 'first' }),
            fill('mid-dca', 'mid'),
          ],
          first: [fill('first-base', 'first')],
        },
      ),
      view,
    )
    expect(out.map((o) => o.clientOrderId)).to.deep.equal([
      'first-base',
      'mid-dca',
    ])
  })

  it('keeps the synthetic fill when the source is gone, empty or a terminal split', async () => {
    const synthetic = (src: string) =>
      fill(`syn-${src}`, 'merged', { importedFromDealId: src })
    const d = deps(
      { empty: { type: 'regular' }, split: { type: 'terminal' } },
      { split: [fill('x', 'split')] },
    )
    const out = await withImportedFillHistory(
      [synthetic('gone'), synthetic('empty'), synthetic('split')],
      d,
      view,
    )
    expect(out.map((o) => o.clientOrderId)).to.deep.equal([
      'syn-gone',
      'syn-empty',
      'syn-split',
    ])
    expect(d.reads).to.deep.equal(['empty'])
  })

  it('keeps the synthetic fill when a read throws', async () => {
    const out = await withImportedFillHistory(
      [fill('syn', 'merged', { importedFromDealId: 'src' })],
      {
        readDeal: async () => {
          throw new Error('db down')
        },
        readFilledOrders: async () => [],
      },
      view,
    )
    expect(out.map((o) => o.clientOrderId)).to.deep.equal(['syn'])
  })

  it('does not loop on a cycle and leaves non-filled orders alone', async () => {
    const d = deps(
      { a: { type: 'regular' } },
      { a: [fill('loop', 'a', { importedFromDealId: 'a' })] },
    )
    const out = await withImportedFillHistory(
      [
        fill('syn', 'merged', { importedFromDealId: 'a' }),
        fill('new', 'merged', { importedFromDealId: 'a', status: 'NEW' }),
      ],
      d,
      view,
    )
    expect(out.map((o) => o.clientOrderId)).to.deep.equal(['loop', 'new'])
    expect(d.reads).to.deep.equal(['a'])
  })
})
