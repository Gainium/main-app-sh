process.env.NODE_ENV = 'testing'

/**
 * Tests for spec `367` §4.2–§4.3 (pure half) and the spec `024` rebuild it
 * shares. A DCA-order fill written FILLED but never booked into the deal's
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

/** A spot SHORT: base order and two DCA orders sell, nothing bought yet. */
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

  it('§1.1.2 a FILLED DCA order missing from the ledger is named', () => {
    const r = findUnbookedEntryFills(input(booked(BO, SO_2), [BO, SO_1, SO_2]))
    expect(r.kind).to.equal('unbooked')
    if (r.kind !== 'unbooked') return
    expect(r.fills.map((o) => o.clientOrderId)).to.deep.equal(['D-RO-367a'])
    expect(r.gap.base).to.be.closeTo(-0.00028, 1e-12)
    expect(r.gap.quote).to.be.closeTo(0.00028 * 53012.14, 1e-9)
  })

  it('§1.1.2 two missing DCA orders are both named', () => {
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

  it('§4.3 a CANCELED part-filled DCA order is not booked as a fill', () => {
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
})

/**
 * Spec `370`: `initialBalances` already holds a deal's added funds, so an
 * add-funds fill moves the ledger on both sides like any other fill, which is
 * what `updateDealBalances` keeps in `currentBalances`. Spec `024` §4.3's
 * credited-side-only reading counted the addition twice.
 */
describe('spec 370: add-funds rows move both sides', () => {
  it('§2.3 a short with added coins rebuilds to the ledger the bot keeps', () => {
    const bo = row('D-BO-370', 'dealStart', 'SELL', '6.49290291', '3.7211', 1)
    const add = row('D-ROA-370', 'dealRegular', 'SELL', '818.10741703', '3.7164', 2, {
      addFundsId: 'add-370',
    })
    const got = ledgerFromFills({ base: 824.60031994, quote: 0 }, [bo, add])
    expect(got.base).to.be.closeTo(0, 1e-9)
    expect(got.quote).to.equal(3064.575145668693)
  })

  it('§1.1.1 a long with an added BUY pays for it in quote', () => {
    const add = row('D-ROA-370b', 'dealRegular', 'BUY', '2', '10', 4, {
      addFundsId: 'add-370b',
    })
    const buy = row('D-RO-370e', 'dealRegular', 'BUY', '2', '10', 5)
    // initial quote 100 already includes the 20 the addition cost
    expect(ledgerFromFills({ base: 0, quote: 100 }, [add, buy])).to.deep.equal({
      base: 4,
      quote: 60,
    })
  })

  it('§1.1.2 the spec 367 check reads a healthy deal with added funds as agreeing', () => {
    const add = { ...SO_1, clientOrderId: 'D-ROA-370c', addFundsId: 'add-370c' }
    const r = findUnbookedEntryFills(
      input(booked(BO, add, SO_2), [BO, add, SO_2]),
    )
    expect(r.kind).to.equal('agrees')
  })
})

/**
 * Spec `372`: base identifies a fill, quote only confirms it. A ledger whose
 * quote carries price rounding (a fill booked at one reading of its price, the
 * row holding another) is not a defect, and must not hide a missing DCA
 * order either.
 */
describe('spec 372: quote tolerance scaled to the deal', () => {
  it('§1.1.2 a missing DCA order is booked on a deal with a 0.01 quote drift', () => {
    const ledger = booked(BO, SO_2)
    ledger.quote += 0.01
    const r = findUnbookedEntryFills(input(ledger, [BO, SO_1, SO_2]))
    expect(r.kind).to.equal('unbooked')
    if (r.kind !== 'unbooked') return
    expect(r.fills.map((o) => o.clientOrderId)).to.deep.equal(['D-RO-367a'])
  })

  it('§1.1.1 a quote-only rounding drift is a drift, not a warning', () => {
    const ledger = booked(BO, SO_1, SO_2)
    ledger.quote -= 0.01
    const r = findUnbookedEntryFills(input(ledger, [BO, SO_1, SO_2]))
    expect(r.kind).to.equal('quoteDrift')
  })

  it('§4.1 a USD stablecoin quote tolerates up to 1 unit of drift', () => {
    const ledger = booked(BO, SO_1, SO_2)
    ledger.quote += 0.5
    expect(findUnbookedEntryFills(input(ledger, [BO, SO_1, SO_2])).kind).to.equal(
      'unexplained',
    )
    expect(
      findUnbookedEntryFills({
        ...input(ledger, [BO, SO_1, SO_2]),
        stableQuote: true,
      }).kind,
    ).to.equal('quoteDrift')
  })

  it('§1.1.3 a base gap is still unexplained', () => {
    const ledger = booked(BO, SO_1, SO_2)
    ledger.base += 0.00001
    const r = findUnbookedEntryFills(input(ledger, [BO, SO_1, SO_2]))
    expect(r.kind).to.equal('unexplained')
  })

  it('§4.3 a subset that matches base but not quote is not booked', () => {
    const ledger = booked(BO, SO_2)
    ledger.quote += 0.00028 * 53012.14 * 0.1 // a tenth of the fill's quote off
    const r = findUnbookedEntryFills(input(ledger, [BO, SO_1, SO_2]))
    expect(r.kind).to.equal('unexplained')
  })

  it('§1.1.4 a ledger that agrees exactly still agrees', () => {
    const r = findUnbookedEntryFills({
      ...input(booked(BO, SO_1, SO_2), [BO, SO_1, SO_2]),
      stableQuote: true,
    })
    expect(r.kind).to.equal('agrees')
  })
})

/** Spec `643` §1.2.2: at close the quote has to match too. */
describe('spec 643: an exact match, without the price-rounding slack', () => {
  const exact = (ledger: Parameters<typeof input>[0], rows: Row[]) =>
    findUnbookedEntryFills({ ...input(ledger, rows), stableQuote: true, exact: true })

  it('a missing DCA order that matches on both sides is named', () => {
    const r = exact(booked(BO, SO_2), [BO, SO_1, SO_2])
    expect(r.kind).to.equal('unbooked')
    if (r.kind !== 'unbooked') return
    expect(r.fills.map((o) => o.clientOrderId)).to.deep.equal(['D-RO-367a'])
  })

  it('the same order 0.01 quote off is unexplained; without exact it is named', () => {
    const ledger = booked(BO, SO_2)
    ledger.quote += 0.01
    expect(exact(ledger, [BO, SO_1, SO_2]).kind).to.equal('unexplained')
    expect(
      findUnbookedEntryFills(input(ledger, [BO, SO_1, SO_2])).kind,
    ).to.equal('unbooked')
  })

  it('a quote-only drift is still a drift, not a warning', () => {
    const ledger = booked(BO, SO_1, SO_2)
    ledger.quote += 0.01
    expect(exact(ledger, [BO, SO_1, SO_2]).kind).to.equal('quoteDrift')
  })
})
