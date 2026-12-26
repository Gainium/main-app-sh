/**
 * Spec `501` §1, §3, §4: the pure settlement rules.
 *
 *   NODE_ENV=testing npx mocha -r ts-node/register src/bot/dca/contractSettlement.spec.ts
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { ExchangeEnum, StatusEnum, type AccountFill } from '../../../types'
import {
  decideSettlement,
  isSettlementOrderId,
  SETTLEMENT_GRACE_MS,
  SETTLEMENT_UNREADABLE_GRACE_MS,
  settlementEvidence,
  settlementFillsRead,
} from './contractSettlement'

const NOW = Date.UTC(2027, 0, 10)

describe('spec 501 settlement rules', () => {
  it('§1 only the venue settlement ids are settlement orders', () => {
    expect(isSettlementOrderId('settlement_autoclose-123')).to.equal(true)
    expect(isSettlementOrderId('delivery_autoclose-123')).to.equal(true)
    for (const id of [
      'autoclose-123',
      'adl_autoclose',
      'x_settlement_autoclose-1',
      'D-TP-1',
      '',
      undefined,
    ]) {
      expect(isSettlementOrderId(id), `${id}`).to.equal(false)
    }
  })

  const fill = (o: Partial<AccountFill> = {}) =>
    ({
      symbol: 'AAAUSDT',
      side: 'SELL',
      price: '2',
      quantity: '10',
      timestamp: NOW,
      fillId: '1',
      orderId: '1',
      clientOrderId: '',
      fillType: 'settlement',
      ...o,
    }) as unknown as AccountFill
  const deal = { symbol: 'AAAUSDT', long: true, sinceMs: NOW - 1000, qty: 10 }

  it('§3 a settlement fill on the closing side prices the deal', () => {
    const e = settlementEvidence([fill()], deal)
    expect(e?.price).to.equal(2)
    expect(e?.qty).to.equal(10)
  })

  it('§3 a fill of any other kind, side, pair or time does not', () => {
    for (const f of [
      fill({ fillType: 'liquidation' } as any),
      fill({ fillType: undefined } as any),
      fill({ side: 'BUY' } as any),
      fill({ symbol: 'BBBUSDT' }),
      fill({ timestamp: NOW - 5000 } as any),
      fill({ quantity: '5' }),
    ]) {
      expect(settlementEvidence([f], deal), JSON.stringify(f)).to.equal(
        undefined,
      )
    }
  })

  // 100 USD contracts bought at 2 are 50 coins; settled at 2.5 they are 40.
  const coinm = { ...deal, symbol: 'AAAUSD', qty: 50, entry: 2 }
  const coinmFill = (o: Partial<AccountFill> = {}) =>
    fill({ symbol: 'AAAUSD', price: '2.5', quantity: '40', ...o })

  it('§3 a deal in 1-USD contracts is covered whatever the price did', () => {
    expect(settlementEvidence([coinmFill()], coinm)).to.include({
      price: 2.5,
      qty: 50,
    })
    expect(
      settlementEvidence([coinmFill({ price: '1', quantity: '100' })], coinm),
    ).to.include({ price: 1, qty: 50 })
  })

  it('§3 fewer contracts than the deal holds do not cover it', () => {
    // 60 coins at 1 are 60 contracts of the deal's 100.
    expect(
      settlementEvidence([coinmFill({ price: '1', quantity: '60' })], coinm),
    ).to.equal(undefined)
    expect(
      settlementEvidence([coinmFill()], { ...coinm, entry: 0 }),
      'no entry to size it by',
    ).to.equal(undefined)
  })

  it('§3 other deals take their contracts by their own entry', () => {
    // 180 contracts: 100 of this deal, 80 of one that bought 20 coins at 4.
    const other = (qty: number) => ({
      sinceMs: NOW - 1000,
      untilMs: NOW,
      qty,
      entry: 4,
    })
    const all = [coinmFill({ quantity: '72' })]
    expect(settlementEvidence(all, coinm, [other(20)])?.qty).to.equal(50)
    expect(settlementEvidence(all, coinm, [other(25)])).to.equal(undefined)
  })

  it('§4 no settlement listed counts only where the connector lists them', () => {
    const read = (e: ExchangeEnum, o = {}) =>
      settlementFillsRead(e, {
        status: StatusEnum.ok,
        data: [],
        reason: null,
        ...o,
      } as any)
    for (const e of [ExchangeEnum.bybitUsdm, ExchangeEnum.bitgetCoinm]) {
      expect(read(e)).to.equal('unmarked')
      expect(read(e, { settlements: true })).to.equal('ok')
    }
    expect(read(ExchangeEnum.krakenUsdm)).to.equal('ok')
  })

  const base = {
    covered: false,
    contract: { state: 'settled', settledAt: NOW } as const,
    flat: true,
    fillsRead: 'ok' as const,
    firstSeenAt: NOW,
  }

  it('§4 a covering settlement fill is proof by itself', () => {
    expect(
      decideSettlement({
        ...base,
        covered: true,
        contract: { state: 'unknown' },
        flat: undefined,
        now: NOW,
      }),
    ).to.equal('price')
  })

  it('§1 without a fill it needs both a settled contract and a flat read', () => {
    const now = NOW + 100 * SETTLEMENT_UNREADABLE_GRACE_MS
    expect(decideSettlement({ ...base, now })).to.equal('unknown')
    expect(
      decideSettlement({ ...base, contract: { state: 'live' }, now }),
    ).to.equal('wait')
    expect(
      decideSettlement({ ...base, contract: { state: 'unknown' }, now }),
    ).to.equal('wait')
    expect(decideSettlement({ ...base, flat: false, now })).to.equal('wait')
    expect(decideSettlement({ ...base, flat: undefined, now })).to.equal('wait')
  })

  it('§4 the price is waited for, longer when the fills could not be read', () => {
    const at = (ms: number, o = {}) =>
      decideSettlement({ ...base, ...o, now: NOW + ms })
    expect(at(SETTLEMENT_GRACE_MS - 1)).to.equal('wait')
    expect(at(SETTLEMENT_GRACE_MS)).to.equal('unknown')
    const failed = { fillsRead: 'failed' as const }
    expect(at(SETTLEMENT_UNREADABLE_GRACE_MS - 1, failed)).to.equal('wait')
    expect(at(SETTLEMENT_UNREADABLE_GRACE_MS, failed)).to.equal('unknown')
  })

  it('§4 a venue that gives no settlement time counts from the first sight', () => {
    const contract = { state: 'settled' } as const
    expect(decideSettlement({ ...base, contract, now: NOW + 1 })).to.equal(
      'wait',
    )
    expect(
      decideSettlement({ ...base, contract, now: NOW + SETTLEMENT_GRACE_MS }),
    ).to.equal('unknown')
  })
})
