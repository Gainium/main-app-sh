import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  mergedPendingFunds,
  mergedTpHistory,
  mergeTotals,
  newerOrderRow,
  tradedMergeRows,
  withSettledOrders,
} from './mergeTotals'

/** Spec 530: what a merged deal is built from. */
const row = (id: string, over: Record<string, unknown> = {}): any => ({
  clientOrderId: id,
  typeOrder: 'dealStart',
  status: 'FILLED',
  side: 'BUY',
  price: '100',
  executedQty: '1',
  updateTime: 1,
  ...over,
})
const sold = (id: string, qty: string, over: Record<string, unknown> = {}) =>
  row(id, { typeOrder: 'dealTP', side: 'SELL', executedQty: qty, ...over })

describe('spec 530 — merge totals', () => {
  it('long: entries average, exits leave the position and not the average', () => {
    const t = mergeTotals(
      [
        row('a'),
        row('b', { price: '200' }),
        sold('t', '0.5', { price: '300' }),
      ],
      true,
    )
    expect(t).to.deep.equal({
      initialBase: 2,
      initialQuote: 300,
      currentBase: 1.5,
      currentQuote: 150,
      avgPrice: 150,
    })
  })

  it('short: the coins sold are the entry', () => {
    const t = mergeTotals(
      [
        row('a', { side: 'SELL' }),
        row('t', { typeOrder: 'dealTP', price: '90', executedQty: '0.5' }),
      ],
      false,
    )
    expect(t.initialBase).to.equal(1)
    expect(t.currentBase).to.equal(0.5)
    expect(t.currentQuote).to.equal(55)
  })

  it('§4.2 two readings of an order: the one that traded more, then the settled one', () => {
    const part = row('a', { status: 'PARTIALLY_FILLED', executedQty: '0.4' })
    const full = row('a')
    const cancelled = row('a', { status: 'CANCELED', executedQty: '0.4' })
    expect(newerOrderRow(part, full)).to.equal(full)
    expect(newerOrderRow(full, part)).to.equal(full)
    expect(newerOrderRow(part, cancelled)).to.equal(cancelled)
    expect(newerOrderRow(cancelled, part)).to.equal(cancelled)
    expect(newerOrderRow(undefined, part)).to.equal(part)
  })

  it('§4.2 a late fill is added, a grown one replaced, an unchanged set is not a change', () => {
    const first = [row('a'), row('b', { executedQty: '0.4' })]
    const same = withSettledOrders(first, [
      ...first,
      row('c', { executedQty: '0' }),
    ])
    expect(same.changed).to.equal(false)
    expect(same.orders).to.have.length(2)
    const late = withSettledOrders(first, [row('a'), row('b'), row('c')])
    expect(late.changed).to.equal(true)
    expect(
      late.orders.map((o: any) => [o.clientOrderId, o.executedQty]),
    ).to.deep.equal([
      ['a', '1'],
      ['b', '1'],
      ['c', '1'],
    ])
  })

  it('a cancelled order counts only for what it traded', () => {
    const kept = tradedMergeRows([
      row('live', { status: 'PARTIALLY_FILLED', executedQty: '0.1' }),
      row('none', { status: 'CANCELED', executedQty: '0' }),
      row('part', { status: 'CANCELED', executedQty: '0.2' }),
      row('undated', {
        status: 'CANCELED',
        executedQty: '0.2',
        typeOrder: 'dealRegular',
        updateTime: undefined,
      }),
    ])
    expect(kept.map((o) => o.clientOrderId)).to.deep.equal(['live', 'part'])
  })

  it('§4.3 what a take profit sold is counted once, and a reduce is not one', () => {
    const history = mergedTpHistory<any>(
      [
        { tpHistory: [{ id: 't1', qty: 0.1, price: 110 }] },
        { tpHistory: null },
      ],
      [
        sold('t1', '0.3', { price: '110' }),
        sold('t2', '0.2', { price: '120' }),
        sold('r', '0.5', { reduceFundsId: 'r1' }),
        row('entry'),
      ],
    )
    expect(history).to.deep.equal([
      { id: 't1', qty: 0.3, price: 110 },
      { id: 't2', qty: 0.2, price: 120 },
    ])
  })

  it('§4.6 requests still waiting move over, ones that traded do not', () => {
    const pending = mergedPendingFunds(
      [
        { pendingAddFunds: [{ id: 'a1' }], pendingReduceFunds: [{ id: 'r1' }] },
        { pendingAddFunds: [{ id: 'a2' }], pendingReduceFunds: null },
      ],
      [
        row('x', { addFundsId: 'a2', executedQty: '0.1' }),
        sold('y', '0', { reduceFundsId: 'r1' }),
      ],
    )
    expect(pending).to.deep.equal({
      pendingAddFunds: [{ id: 'a1' }],
      pendingReduceFunds: [{ id: 'r1' }],
    })
  })
})
