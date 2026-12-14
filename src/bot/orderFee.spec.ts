process.env.NODE_ENV = 'testing'

/**
 * Checks for the observed-fee resolution that `deal.feePaid` and
 * `deal.commission` are now built from.
 *
 * Run: `npm test` (mocha).
 *
 * Two properties matter more than the rest, and both are about NOT booking a
 * number we do not have:
 *
 *   1. An order the venue did not price, or priced in an asset that is neither
 *      side of the pair, resolves to `null` — "fall back to the estimate" —
 *      and never to `{base: 0, quote: 0}`. A zeroed split books a real cost as
 *      free, which is strictly worse than the estimate it replaced.
 *   2. The stream accrual is idempotent. It sums per-trade commissions, so a
 *      replayed report must not inflate the fee.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  accrueStreamFee,
  hasObservedFee,
  observedFeeOnSide,
  observedFeeSplit,
  streamFeeFields,
} from './orderFee'

const order = (over: Record<string, unknown>) =>
  ({ baseAsset: 'BTC', quoteAsset: 'USDT', ...over }) as any

describe('orderFee', () => {
  describe('observedFeeSplit — a venue that names a SIDE (Kraken, Coinbase, Bybit)', () => {
    it('feeSide quote books against quote', () => {
      expect(
        observedFeeSplit(order({ feePaid: '0.6', feeSide: 'quote' })),
      ).to.deep.equal({ base: 0, quote: 0.6 })
    })
    it('feeSide base books against base', () => {
      expect(
        observedFeeSplit(order({ feePaid: '0.001', feeSide: 'base' })),
      ).to.deep.equal({ base: 0.001, quote: 0 })
    })
  })

  describe('observedFeeSplit — a venue that names a TICKER (OKX, KuCoin, Bitget, Binance)', () => {
    it('feeAsset matching quote books against quote', () => {
      expect(
        observedFeeSplit(order({ feePaid: '0.08', feeAsset: 'USDT' })),
      ).to.deep.equal({ base: 0, quote: 0.08 })
    })
    it('feeAsset matching base books against base', () => {
      expect(
        observedFeeSplit(order({ feePaid: '0.00002', feeAsset: 'BTC' })),
      ).to.deep.equal({ base: 0.00002, quote: 0 })
    })
    it('ticker comparison is case-insensitive', () => {
      expect(
        observedFeeSplit(order({ feePaid: '1', feeAsset: 'usdt' })),
      ).to.deep.equal({ base: 0, quote: 1 })
    })
    it('a side named by the venue wins over the ticker', () => {
      expect(
        observedFeeSplit(
          order({ feePaid: '2', feeSide: 'base', feeAsset: 'USDT' }),
        ),
      ).to.deep.equal({ base: 2, quote: 0 })
    })
  })

  describe('observedFeeSplit — a THIRD asset: real, unbookable here, must not become zero', () => {
    it('a BNB fee falls back rather than booking as free', () => {
      expect(
        observedFeeSplit(order({ feePaid: '0.0007', feeAsset: 'BNB' })),
      ).to.equal(null)
    })
    it('a KCS fee falls back rather than booking as free', () => {
      expect(
        observedFeeSplit(order({ feePaid: '0.004', feeAsset: 'KCS' })),
      ).to.equal(null)
    })
  })

  describe('observedFeeSplit — nothing observed at all → fall back', () => {
    const cases: [string, any][] = [
      ['no fee fields', {}],
      ['zero fee', { feePaid: '0', feeAsset: 'USDT' }],
      ['empty fee', { feePaid: '', feeAsset: 'USDT' }],
      ['fee with no currency', { feePaid: '1' }],
    ]
    for (const [label, over] of cases) {
      it(`${label} falls back`, () => {
        expect(observedFeeSplit(order(over))).to.equal(null)
      })
    }
    it('a null order falls back', () => {
      expect(observedFeeSplit(null as any)).to.equal(null)
    })
  })

  describe('observedFeeSplit — feeBreakdown: both legs on the pair is bookable; a third asset is not', () => {
    it('a breakdown wholly on the pair is booked', () => {
      expect(
        observedFeeSplit(
          order({
            feeBreakdown: [
              { asset: 'USDT', amount: '0.05' },
              { asset: 'BTC', amount: '0.0001' },
            ],
          }),
        ),
      ).to.deep.equal({ base: 0.0001, quote: 0.05 })
    })
    it('a breakdown with one off-pair leg falls back whole', () => {
      expect(
        observedFeeSplit(
          order({
            feeBreakdown: [
              { asset: 'BNB', amount: '0.0003' },
              { asset: 'USDT', amount: '0.05' },
            ],
          }),
        ),
      ).to.equal(null)
    })
  })

  describe('hasObservedFee', () => {
    it('hasObservedFee on a priced order', () => {
      expect(hasObservedFee(order({ feePaid: '1' }))).to.equal(true)
    })
    it('hasObservedFee on a zero fee', () => {
      expect(hasObservedFee(order({ feePaid: '0' }))).to.equal(false)
    })
    it('hasObservedFee on nothing', () => {
      expect(hasObservedFee(order({}))).to.equal(false)
    })
    it('hasObservedFee on a breakdown', () => {
      expect(
        hasObservedFee(
          order({ feeBreakdown: [{ asset: 'BNB', amount: '1' }] }),
        ),
      ).to.equal(true)
    })
  })

  describe('observedFeeOnSide — the grid/combo one-side shape', () => {
    // The combo transaction path assumes exactly one of comBase/comQuote is
    // populated, keyed to the TRADE side, and converts between them afterwards.
    // A venue that charges on the other side (Kraken bills base on a sell) must
    // therefore be converted here, or the next conversion overwrites the real
    // fee with zero.
    it('a quote fee on a buy is converted into base', () => {
      expect(observedFeeOnSide({ base: 0, quote: 50 }, 'base', 100)).to.equal(
        0.5,
      )
    })
    it('a base fee on a sell is converted into quote', () => {
      expect(observedFeeOnSide({ base: 0.5, quote: 0 }, 'quote', 100)).to.equal(
        50,
      )
    })
    it('a fee already on the requested side passes through', () => {
      expect(observedFeeOnSide({ base: 0, quote: 50 }, 'quote', 100)).to.equal(
        50,
      )
    })
    it('a split fee is combined onto one side', () => {
      expect(observedFeeOnSide({ base: 0.1, quote: 5 }, 'quote', 100)).to.equal(
        15,
      )
    })

    const fallbackCases: [string, any, number][] = [
      ['nothing observed', null, 100],
      ['a zero price', { base: 1, quote: 0 }, 0],
    ]
    for (const [label, split, price] of fallbackCases) {
      it(`observedFeeOnSide falls back on ${label}`, () => {
        expect(observedFeeOnSide(split, 'quote', price)).to.equal(null)
      })
    }
  })

  describe('spec 434 — one signed fee per fill (negative = maker rebate)', () => {
    it('§2.1 a negative quote fee is a quote rebate', () => {
      expect(
        observedFeeSplit(order({ feePaid: '-0.004', feeAsset: 'USDT' })),
      ).to.deep.equal({ base: 0, quote: -0.004 })
    })
    it('§2.1 a negative base fee is a base rebate', () => {
      expect(
        observedFeeSplit(order({ feePaid: '-0.00001', feeAsset: 'BTC' })),
      ).to.deep.equal({ base: -0.00001, quote: 0 })
    })
    it('§2.1 a negative sided fee is a rebate on that side', () => {
      expect(
        observedFeeSplit(order({ feePaid: '-0.2', feeSide: 'quote' })),
      ).to.deep.equal({ base: 0, quote: -0.2 })
    })
    it('§2.2 mixed-sign breakdown: charge in quote, rebate in base', () => {
      expect(
        observedFeeSplit(
          order({
            feeBreakdown: [
              { asset: 'USDT', amount: '0.01' },
              { asset: 'BTC', amount: '-0.00001' },
            ],
          }),
        ),
      ).to.deep.equal({ base: -0.00001, quote: 0.01 })
    })
    it('§2.2 a zero breakdown leg is skipped, never booked as free', () => {
      expect(
        observedFeeSplit(
          order({ feeBreakdown: [{ asset: 'USDT', amount: '0' }] }),
        ),
      ).to.equal(null)
      expect(
        observedFeeSplit(
          order({
            feeBreakdown: [
              { asset: 'USDT', amount: '0.01' },
              { asset: 'BTC', amount: '0' },
            ],
          }),
        ),
      ).to.deep.equal({ base: 0, quote: 0.01 })
    })
    for (const exchange of ['okx', 'okxLinear', 'okxInverse']) {
      it(`§2.3 a reported 0 on ${exchange} is a free fill`, () => {
        expect(
          observedFeeSplit(order({ exchange, feePaid: '0', feeAsset: 'USDT' })),
        ).to.deep.equal({ base: 0, quote: 0 })
        expect(
          hasObservedFee(order({ exchange, feePaid: '0', feeAsset: 'USDT' })),
        ).to.equal(true)
      })
    }
    for (const exchange of [
      'bybit',
      'bybitLinear',
      'kraken',
      'bitget',
      'binance',
    ]) {
      it(`§2.3 a 0 on ${exchange} is not a statement and keeps the estimate`, () => {
        expect(
          observedFeeSplit(order({ exchange, feePaid: '0', feeAsset: 'USDT' })),
        ).to.equal(null)
        expect(
          hasObservedFee(order({ exchange, feePaid: '0', feeAsset: 'USDT' })),
        ).to.equal(false)
      })
    }
    it('§2.1 hasObservedFee is true for a rebate', () => {
      expect(hasObservedFee(order({ feePaid: '-0.004' }))).to.equal(true)
    })
    it('§2.4 observedFeeOnSide keeps a rebate negative, converted', () => {
      expect(observedFeeOnSide({ base: 0, quote: -50 }, 'quote', 100)).to.equal(
        -50,
      )
      expect(observedFeeOnSide({ base: 0, quote: -50 }, 'base', 100)).to.equal(
        -0.5,
      )
      expect(
        observedFeeOnSide({ base: -0.00001, quote: 0.01 }, 'quote', 1000),
      ).to.be.closeTo(0, 1e-12)
    })
    it('§2.4 observedFeeOnSide books a free fill as 0', () => {
      expect(observedFeeOnSide({ base: 0, quote: 0 }, 'quote', 100)).to.equal(0)
    })
    it('§2.5 stream accrual sums a rebate slice and a charge slice', () => {
      const t1 = accrueStreamFee(
        {},
        { commission: '-0.01', commissionAsset: 'USDT', tradeId: 1 },
      )
      expect(t1).to.deep.equal({
        feePaid: '-0.01',
        feeAsset: 'USDT',
        feeTradeId: 1,
      })
      const t2 = accrueStreamFee(t1 as any, {
        commission: '0.03',
        commissionAsset: 'USDT',
        tradeId: 2,
      })
      expect(+(t2.feePaid as string)).to.be.closeTo(0.02, 1e-12)
      expect(
        accrueStreamFee(t1 as any, {
          commission: '0.0002',
          commissionAsset: 'BNB',
          tradeId: 3,
        }),
      ).to.deep.equal({})
    })
  })

  describe('accrueStreamFee — per-trade slices, summed, idempotently', () => {
    it('first trade starts the total, a later trade adds to it, a replayed/older/currency-mismatched/id-less report adds nothing', () => {
      const t1 = accrueStreamFee(
        {},
        { commission: '0.05', commissionAsset: 'USDT', tradeId: 100 },
      )
      expect(t1).to.deep.equal({
        feePaid: '0.05',
        feeAsset: 'USDT',
        feeTradeId: 100,
      })

      const t2 = accrueStreamFee(t1 as any, {
        commission: '0.03',
        commissionAsset: 'USDT',
        tradeId: 101,
      })
      expect(t2).to.deep.equal({
        feePaid: '0.08',
        feeAsset: 'USDT',
        feeTradeId: 101,
      })

      expect(
        accrueStreamFee(t2 as any, {
          commission: '0.03',
          commissionAsset: 'USDT',
          tradeId: 101,
        }),
      ).to.deep.equal({})

      expect(
        accrueStreamFee(t2 as any, {
          commission: '0.05',
          commissionAsset: 'USDT',
          tradeId: 100,
        }),
      ).to.deep.equal({})

      expect(
        accrueStreamFee(t2 as any, {
          commission: '0.03',
          commissionAsset: 'USDT',
        }),
      ).to.deep.equal({})

      expect(
        accrueStreamFee(t2 as any, {
          commission: '0.0002',
          commissionAsset: 'BNB',
          tradeId: 102,
        }),
      ).to.deep.equal({})
    })

    const ignoredCases: [string, any][] = [
      [
        'zero commission',
        { commission: '0', commissionAsset: 'USDT', tradeId: 1 },
      ],
      ['no commission', { commissionAsset: 'USDT', tradeId: 1 }],
      ['null asset', { commission: '1', commissionAsset: null, tradeId: 1 }],
    ]
    for (const [label, msg] of ignoredCases) {
      it(`stream accrual ignores ${label}`, () => {
        expect(accrueStreamFee({}, msg)).to.deep.equal({})
      })
    }
  })

  // spec 019 §1.2/§3: `feeSide` is the one field paper-trading ever sets on
  // the live stream (it never sets `feeAsset`) — dropping it here is the
  // whole bug this function was extracted to fix.
  describe('streamFeeFields', () => {
    // `msg` is typed `ExecutionReport` (spot ∪ futures) — cast the fixture
    // rather than fill in every unrelated required field this function
    // never reads.
    const msg = (over: Record<string, unknown>) => over as any

    it('copies every present field, feeSide included', () => {
      expect(
        streamFeeFields(
          msg({
            feePaid: '0.6',
            feeAsset: 'USDT',
            feeBreakdown: [{ asset: 'USDT', amount: '0.6' }],
            feePaidUsd: '0.6',
            feeSide: 'quote',
          }),
        ),
      ).to.deep.equal({
        feePaid: '0.6',
        feeAsset: 'USDT',
        feeBreakdown: [{ asset: 'USDT', amount: '0.6' }],
        feePaidUsd: '0.6',
        feeSide: 'quote',
      })
    })

    it('copies feeSide alone — the paper-trading shape', () => {
      expect(streamFeeFields(msg({ feeSide: 'base' }))).to.deep.equal({
        feeSide: 'base',
      })
    })

    it('omits every field when the message carries none (never a claim of zero)', () => {
      expect(streamFeeFields(msg({}))).to.deep.equal({})
    })

    it('ignores an empty feeBreakdown array', () => {
      expect(streamFeeFields(msg({ feeBreakdown: [] }))).to.deep.equal({})
    })
  })
})
