process.env.NODE_ENV = 'testing'

/**
 * Spec `384` §3.3 — the pure bound on how much a deal may still close.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { overCloseCap, CapRow } from './overCloseCap'

const entry = (id: string, qty: number, quote?: number): CapRow => ({
  clientOrderId: id,
  side: 'SELL',
  typeOrder: 'dealStart',
  status: 'FILLED',
  origQty: qty,
  executedQty: qty,
  price: 0.2,
  cummulativeQuoteQty: quote,
})
const tp = (
  id: string,
  orig: number,
  executed: number,
  quote?: number,
): CapRow => ({
  clientOrderId: id,
  side: 'BUY',
  typeOrder: 'dealTP',
  status: executed >= orig ? 'FILLED' : 'CANCELED',
  origQty: orig,
  executedQty: executed,
  price: 0.1991,
  cummulativeQuoteQty: quote,
})
const none = new Set<string>()

describe('overCloseCap (spec 384 §3.3)', () => {
  it('base: entries minus filled closes; resting closes do not count', () => {
    const rows: CapRow[] = [
      { ...entry('E1', 10), side: 'BUY' },
      { ...entry('E2', 5), side: 'BUY' },
      { ...tp('T1', 6, 6), side: 'SELL' },
      { ...tp('T2', 9, 0), side: 'SELL', status: 'NEW' },
    ]
    const r = overCloseCap({
      rows,
      entrySide: 'BUY',
      unit: 'base',
      sweeping: none,
    })
    expect(r.position).to.equal(15)
    expect(r.closed).to.equal(6)
    expect(r.cap).to.equal(9)
  })

  it('a sweeping close counts at its full size, except for its own remainder order', () => {
    const rows = [entry('E1', 100), tp('T1', 100, 40)]
    const sweeping = new Set(['T1'])
    expect(
      overCloseCap({ rows, entrySide: 'SELL', unit: 'base', sweeping }).cap,
    ).to.equal(0)
    expect(
      overCloseCap({
        rows,
        entrySide: 'SELL',
        unit: 'base',
        sweeping,
        guardingRemainder: true,
      }).cap,
    ).to.equal(60)
  })

  it('br rows and the order being checked are not counted', () => {
    const rows: CapRow[] = [
      entry('E1', 100),
      tp('T1', 100, 100),
      { ...tp('BR1', 60, 60), typeOrder: 'br' },
      tp('T2', 50, 0),
    ]
    const r = overCloseCap({
      rows,
      entrySide: 'SELL',
      unit: 'base',
      sweeping: none,
      exclude: 'T1',
    })
    expect(r.closed).to.equal(0)
  })

  it('quote: a spot short kept in base is bounded by the quote its entries received', () => {
    // The prod deal of spec §2: entries received ~32032.86 USDT; the
    // first take profit, merged with its remainder sweep, spent 32187.34.
    const rows = [
      entry('E1', 161670.5934, 32032.86),
      tp('H9BF', 161670.5934, 161670.5935, 32187.34),
    ]
    const r = overCloseCap({
      rows,
      entrySide: 'SELL',
      unit: 'quote',
      sweeping: none,
    })
    expect(r.position).to.be.closeTo(32032.86, 1e-6)
    expect(r.cap).to.be.lessThan(0)
  })

  it('quote: the sweeping row unfilled part is priced at its own price', () => {
    const rows = [
      entry('E1', 161670.5934, 32032.86),
      tp('H9BF', 161670.5934, 72533),
    ]
    const r = overCloseCap({
      rows,
      entrySide: 'SELL',
      unit: 'quote',
      sweeping: new Set(['H9BF']),
    })
    expect(r.closed).to.be.closeTo(161670.5934 * 0.1991, 1e-6)
    expect(r.cap).to.be.lessThan(0)
  })
})
