/** Main-app spec `589` §3. Run: `npm test` */
import { expect } from 'chai'
import { matchAddedFunds, type AddedRow } from './addedFunds'

const row = (
  n: number,
  price: number,
  qty: number,
  more: Partial<AddedRow> = {},
): AddedRow => ({
  clientOrderId: `o${n}`,
  addFundsId: `a${n}`,
  status: 'FILLED',
  price: `${price}`,
  executedQty: `${qty}`,
  ...more,
})
const ids = (rows: AddedRow[]) => rows.map((r) => r.clientOrderId)

describe('added funds: entries and orders', () => {
  it('an entry with its id is booked, whatever its values', () => {
    const m = matchAddedFunds([{ price: 5, qty: 1, id: 'a1' }], [row(1, 9, 2)])
    expect(ids(m.unbooked)).to.eql([])
    expect(m.funds).to.eql([{ price: 5, qty: 1, id: 'a1' }])
  })

  it('an entry without an id gets the id of its order', () => {
    const m = matchAddedFunds(
      [{ price: 10.1, qty: 2.98 }],
      [row(1, 20, 3), row(2, 10, 3)],
    )
    expect(m.funds).to.eql([{ price: 10.1, qty: 2.98, id: 'a2' }])
    expect(ids(m.unbooked)).to.eql(['o1'])
    expect(m.repeats).to.eql([])
  })

  it('repeats go, and each order keeps the entry closest to it', () => {
    const m = matchAddedFunds(
      [
        { price: 10.1, qty: 3 },
        { price: 20, qty: 1 },
        { price: 10, qty: 3 },
        { price: 20, qty: 1 },
        { price: 10, qty: 3 },
      ],
      [row(1, 10, 3), row(2, 20, 1)],
    )
    expect(m.funds).to.eql([
      { price: 20, qty: 1, id: 'a2' },
      { price: 10, qty: 3, id: 'a1' },
    ])
    expect(ids(m.repeats).sort()).to.eql(['o1', 'o1', 'o2'])
  })

  it('two equal orders are two additions, with the repeats shared', () => {
    const e = { price: 10, qty: 3 }
    const m = matchAddedFunds(
      [e, e, e, e, e, e].map((x) => ({ ...x })),
      [row(1, 10, 3), row(2, 10, 3)],
    )
    expect(m.funds.map((f) => f.id)).to.eql(['a1', 'a2'])
    expect(ids(m.repeats).sort()).to.eql(['o1', 'o1', 'o2', 'o2'])
  })

  it('orders that share an id need an entry each', () => {
    const rows = [
      row(1, 10, 3, { addFundsId: 'adopted-d' }),
      row(2, 20, 1, { addFundsId: 'adopted-d' }),
    ]
    const one = matchAddedFunds([{ price: 20, qty: 1, id: 'adopted-d' }], rows)
    expect(ids(one.unbooked)).to.eql(['o1'])
    const both = matchAddedFunds([{ price: 10, qty: 3 }, ...one.funds], rows)
    expect(both.unbooked).to.eql([])
    expect(both.funds.map((f) => f.id)).to.eql(['adopted-d', 'adopted-d'])
  })

  it('an entry without an id that repeats one with an id goes', () => {
    const m = matchAddedFunds(
      [
        { price: 10, qty: 3, id: 'a1', baseRemainder: true },
        { price: 10, qty: 3 },
      ],
      [row(1, 10, 3)],
    )
    expect(m.funds).to.eql([
      { price: 10, qty: 3, id: 'a1', baseRemainder: true },
    ])
    expect(ids(m.repeats)).to.eql(['o1'])
  })

  it('an entry no order explains stays, without an id', () => {
    const m = matchAddedFunds([{ price: 7, qty: 7 }], [row(1, 10, 3)])
    expect(m.funds).to.eql([{ price: 7, qty: 7 }])
    expect(m.unknown).to.have.length(1)
    expect(ids(m.unbooked)).to.eql(['o1'])
  })

  it('spec 645: an entry with an id and no order of it is missing', () => {
    const e = { price: 7, qty: 7, id: 'gone' }
    // An ordinary id is never matched by value to another order.
    const m = matchAddedFunds([e, { price: 8, qty: 8 }], [row(1, 7, 7)])
    expect(m.missing).to.eql([e])
    expect(m.unknown).to.eql([{ price: 8, qty: 8 }])
    expect(m.funds).to.eql([e, { price: 8, qty: 8 }])
    expect(ids(m.unbooked)).to.eql(['o1'])
  })

  it('spec 645: nothing is missing when each entry has its order', () => {
    const m = matchAddedFunds(
      [
        { price: 5, qty: 1, id: 'a1' },
        { price: 10, qty: 3 },
      ],
      [row(1, 9, 2), row(2, 10, 3)],
    )
    expect(m.missing).to.eql([])
    expect(m.unknown).to.eql([])
  })

  it('a cancelled order counts for what it filled, an open one does not', () => {
    const m = matchAddedFunds(
      [],
      [
        row(1, 10, 3, { status: 'CANCELED' }),
        row(2, 10, 0, { status: 'CANCELED' }),
        row(3, 10, 1, { status: 'PARTIALLY_FILLED' }),
      ],
    )
    expect(ids(m.unbooked)).to.eql(['o1'])
  })
})
