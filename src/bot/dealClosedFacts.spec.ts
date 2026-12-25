import { expect } from 'chai'
import {
  closedDealNetProfitPerc,
  closedDealProfitPerc,
  type ClosedPercInput,
} from './dealClosedFacts'
import { DCADealFlags, DCADealStatusEnum } from '../../types'

const symbol = { baseAsset: 'BTC', quoteAsset: 'USDT' }
const flags = [DCADealFlags.feeByAsset]
const usage = (base: number, quote: number) => ({
  current: { base, quote },
  max: { base: base * 2, quote: quote * 2 },
})
const input = (o: Partial<ClosedPercInput> = {}): ClosedPercInput => ({
  profitTotal: 10,
  futures: false,
  coinm: false,
  combo: false,
  long: true,
  comboFull: false,
  profitBase: false,
  usage: usage(0, 1000),
  reduceFundsBase: 0,
  reduceFundsQuote: 0,
  priceMult: 50000,
  ...o,
})
/** A closed deal: 10 USD booked, 4 USD of it paid as fees in another token. */
const closed = (o: Record<string, unknown> = {}) => ({
  status: DCADealStatusEnum.closed,
  symbol,
  flags,
  feeByAsset: [{ asset: 'BNB', total: 0.01, totalUsd: 4 }],
  profit: { total: 10, totalUsd: 6 },
  usage: { ...usage(0, 1000), currentUsd: 1000, maxUsd: 2000 },
  ...o,
})

describe('closedDealNetProfitPerc', () => {
  const cases: [
    string,
    Partial<ClosedPercInput>,
    Record<string, unknown>,
    number,
  ][] = [
    ['spot long, profit in quote', {}, {}, 0.6],
    [
      'spot long, profit in base',
      { profitTotal: 0.0002, profitBase: true },
      { profit: { total: 0.0002, totalUsd: 6 } },
      0.6,
    ],
    [
      'spot short, profit in base',
      {
        long: false,
        profitBase: true,
        profitTotal: 0.0002,
        usage: usage(0.02, 0),
      },
      { profit: { total: 0.0002, totalUsd: 6 } },
      0.6,
    ],
    [
      'spot short, profit in quote',
      { long: false, usage: usage(0.02, 0) },
      {},
      0.6,
    ],
    ['linear futures', { futures: true }, {}, 0.6],
    [
      'coin-m futures',
      {
        futures: true,
        coinm: true,
        profitBase: true,
        profitTotal: 0.0002,
        usage: usage(0.02, 0),
      },
      { profit: { total: 0.0002, totalUsd: 6 } },
      0.6,
    ],
    ['combo on its full size', { combo: true, comboFull: true }, {}, 0.3],
    ['with reduce funds', { reduceFundsQuote: 1000 }, {}, 0.3],
    [
      'a gain the fees turn into a loss',
      {},
      {
        profit: { total: 10, totalUsd: -2 },
        feeByAsset: [{ asset: 'BNB', total: 1, totalUsd: 12 }],
      },
      -0.2,
    ],
  ]
  for (const [name, i, d, want] of cases) {
    it(`takes the token fees out: ${name}`, () => {
      expect(closedDealNetProfitPerc(input(i), closed(d))).to.be.closeTo(
        want,
        1e-9,
      )
    })
  }

  it('leaves a deal with nothing deducted exactly as it was', () => {
    const gross = closedDealProfitPerc(input())
    for (const d of [
      { flags: [] },
      { flags: undefined },
      { feeByAsset: [] },
      { feeByAsset: undefined },
      { feeByAsset: [{ asset: 'USDT', total: 4, totalUsd: 4 }] },
      { feeByAsset: [{ asset: 'BTC', total: 0.0001, totalUsd: 4 }] },
    ]) {
      expect(closedDealNetProfitPerc(input(), closed(d))).to.equal(gross)
    }
  })

  it('a partial close: only a combo has the fees taken off already', () => {
    const open = closed({ status: DCADealStatusEnum.open })
    expect(closedDealNetProfitPerc(input(), open)).to.equal(1)
    expect(closedDealNetProfitPerc(input({ combo: true }), open)).to.be.closeTo(
      0.6,
      1e-9,
    )
  })

  it('no usable rate: the dollar profit over the USD usage', () => {
    const flat = closed({ profit: { total: 0, totalUsd: -4 } })
    expect(
      closedDealNetProfitPerc(input({ profitTotal: 0 }), flat),
    ).to.be.closeTo(-0.4, 1e-9)
    const opposite = closed({ profit: { total: -1, totalUsd: 1 } })
    expect(
      closedDealNetProfitPerc(input({ profitTotal: -1 }), opposite),
    ).to.be.closeTo(0.1, 1e-9)
    const full = input({ profitTotal: 0, combo: true, comboFull: true })
    expect(closedDealNetProfitPerc(full, flat)).to.be.closeTo(-0.2, 1e-9)
    const noUsd = closed({
      profit: { total: 0, totalUsd: -4 },
      usage: usage(0, 1000),
    })
    expect(closedDealNetProfitPerc(input({ profitTotal: 0 }), noUsd)).to.equal(
      0,
    )
  })
})
