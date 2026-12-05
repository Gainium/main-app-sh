process.env.NODE_ENV = 'testing'

/**
 * Tests for spec `367` §4.2–§4.3 (pure half) and the spec `024` rebuild it
 * shares. A safety-order fill written FILLED but never booked into the deal's
 * ledger is found from the deal's own rows, and only when the gap is exactly
 * a set of such fills on BOTH sides.
 *
 * Fixture ids are synthetic: this file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  findUnbookedEntryFills,
  findUnbookedFills,
  isLedgerRow,
  ledgerFromFills,
  ledgerTolerance,
} from './ledgerReplay'

type Row = {
  clientOrderId: string
  side: string
  price: string
  executedQty: string
  origQty: string
  status: string
  typeOrder: string
  updateTime: number
  addFundsId?: string
}

const row = (
  clientOrderId: string,
  typeOrder: string,
  side: string,
  qty: string,
  price: string,
  updateTime: number,
  over: Partial<Row> = {},
): Row => ({
  clientOrderId,
  side,
  price,
  executedQty: qty,
  origQty: qty,
  status: 'FILLED',
  typeOrder,
  updateTime,
  ...over,
})

/** A spot SHORT: base order and two safety orders sell, nothing bought yet. */
const BO = row('D-BO-367', 'dealStart', 'SELL', '0.00019', '52100.5', 1)
const SO_1 = row('D-RO-367a', 'dealRegular', 'SELL', '0.00028', '53012.14', 2)
const SO_2 = row('D-RO-367b', 'dealRegular', 'SELL', '0.00041', '54000.1', 3)
const INITIAL = { base: 0.00177, quote: 0 }
const sell = (o: Row) => ({
  base: -+o.executedQty,
  quote: +o.executedQty * +o.price,
})
const plus = (...xs: { base: number; quote: number }[]) =>
  xs.reduce((a, x) => ({ base: a.base + x.base, quote: a.quote + x.quote }), {
    base: 0,
    quote: 0,
  })
const booked = (...rows: Row[]) => plus(INITIAL, ...rows.map(sell))

const input = (ledger: { base: number; quote: number }, rows: Row[]) => ({
  initial: INITIAL,
  ledger,
  rows,
  handled: () => false,
  time: (o: Row) => o.updateTime,
})

describe('spec 367: ledgerReplay (pure)', () => {
  it('§4.2 a ledger that agrees with its rows is left alone', () => {
    const r = findUnbookedEntryFills(
      input(booked(BO, SO_1, SO_2), [BO, SO_1, SO_2]),
    )
    expect(r.kind).to.equal('agrees')
  })

  it('§1.1.2 a FILLED safety order missing from the ledger is named', () => {
    const r = findUnbookedEntryFills(input(booked(BO, SO_2), [BO, SO_1, SO_2]))
    expect(r.kind).to.equal('unbooked')
    if (r.kind !== 'unbooked') return
    expect(r.fills.map((o) => o.clientOrderId)).to.deep.equal(['D-RO-367a'])
    expect(r.gap.base).to.be.closeTo(-0.00028, 1e-12)
    expect(r.gap.quote).to.be.closeTo(0.00028 * 53012.14, 1e-9)
  })

  it('§1.1.2 two missing safety orders are both named', () => {
    const r = findUnbookedEntryFills(input(booked(BO), [BO, SO_1, SO_2]))
    expect(r.kind).to.equal('unbooked')
    if (r.kind !== 'unbooked') return
    expect(r.fills.map((o) => o.clientOrderId).sort()).to.deep.equal([
      'D-RO-367a',
      'D-RO-367b',
    ])
  })

  it('§1.1.4 a gap on one side only is unexplained, never guessed at', () => {
    const ledger = booked(BO, SO_2)
    ledger.quote += 0.00028 * 53012.14 // quote moved, base did not
    const r = findUnbookedEntryFills(input(ledger, [BO, SO_1, SO_2]))
    expect(r.kind).to.equal('unexplained')
  })

  it('§4.3 a missing base order is not a candidate', () => {
    const r = findUnbookedEntryFills(
      input(booked(SO_1, SO_2), [BO, SO_1, SO_2]),
    )
    expect(r.kind).to.equal('unexplained')
  })

  it('§4.3 an add-funds row is not a candidate, nor a row already handled', () => {
    const roa = { ...SO_1, addFundsId: 'entry-367' }
    expect(
      findUnbookedEntryFills(input(booked(BO, SO_2), [BO, roa, SO_2])).kind,
    ).to.not.equal('unbooked')
    const handled = findUnbookedEntryFills({
      ...input(booked(BO, SO_2), [BO, SO_1, SO_2]),
      handled: (id: string) => id === SO_1.clientOrderId,
    })
    expect(handled.kind).to.equal('unexplained')
  })

  it('§4.3 a CANCELED part-filled safety order is not booked as a fill', () => {
    const part = { ...SO_1, status: 'CANCELED' }
    const r = findUnbookedEntryFills(input(booked(BO, SO_2), [BO, part, SO_2]))
    expect(r.kind).to.equal('unexplained')
  })

  it('§4.3 a non-finite ledger is spec 024 territory, not this one', () => {
    const r = findUnbookedEntryFills(
      input({ base: NaN, quote: 0 }, [BO, SO_1, SO_2]),
    )
    expect(r.kind).to.equal('agrees')
  })

  it('findUnbookedFills picks the smallest set that fits', () => {
    const twin = { ...SO_1, clientOrderId: 'D-RO-367c' }
    const half = {
      ...SO_1,
      clientOrderId: 'D-RO-367d',
      executedQty: '0.00014',
      origQty: '0.00014',
    }
    const gap = sell(SO_1)
    const got = findUnbookedFills(
      gap,
      [half, { ...half, clientOrderId: 'x' }, twin],
      ledgerTolerance(gap),
    )
    expect(got?.map((o) => o.clientOrderId)).to.deep.equal(['D-RO-367c'])
  })

  it('isLedgerRow keeps spec 024 exclusions', () => {
    expect(isLedgerRow(BO)).to.equal(true)
    expect(isLedgerRow({ ...BO, typeOrder: 'br' })).to.equal(false)
    expect(isLedgerRow({ ...BO, executedQty: '0' })).to.equal(false)
  })

  it('ledgerFromFills keeps spec 024: an ROA id moves only the credited side', () => {
    const roa = row('D-ROA-367', 'dealRegular', 'BUY', '2', '10', 4)
    const buy = row('D-RO-367e', 'dealRegular', 'BUY', '2', '10', 5)
    expect(ledgerFromFills({ base: 0, quote: 100 }, [roa, buy])).to.deep.equal({
      base: 4,
      quote: 80,
    })
  })
})
