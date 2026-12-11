process.env.NODE_ENV = 'testing'

/**
 * Spec 412 on a combo bot: a combo trailing take profit follows net profit,
 * so its close is given up when net profit at the live price is at or under 0,
 * and giving it up clears `comboTrail` (not the DCA trailing fields).
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'

const DEAL_ID = '0000000000000000000d1412'

/** 10 coins bought at 100 with 1000 quote; fee 0.1 %. Break-even ≈ 100.2. */
const SOLVE = {
  isLong: true,
  profitBase: false,
  initialBalances: { base: 0, quote: 1000 },
  currentBalances: { base: 10, quote: 0 },
  profit: 0,
  funding: 0,
  fullFee: 0,
  fee: 0.001,
  denominator: 1000,
}

describe('spec 412 combo trailing take profit that does not close', function () {
  this.timeout(30_000)
  let Combo: any

  before(function () {
    this.timeout(240000)
    Combo = createRequire(__filename)('../comboHelper').default()
  })

  const bot = (price: number | undefined) => {
    const b: any = Object.create(Combo.prototype)
    b.getLastStreamData = () => (price === undefined ? undefined : { price })
    b.tpSolveInput = async () => SOLVE
    return b
  }
  const deal: any = {
    deal: {
      _id: DEAL_ID,
      symbol: { symbol: 'BTCUSDT' },
      comboTrail: { peak: 3, fireAt: 2, armedAt: 1 },
    },
  }

  it('net profit under 0 at the live price is below break-even', async () => {
    expect(await bot(99.5).trailingTpCloseBelowBreakEven(deal)).to.equal(true)
  })

  it('net profit above 0 is not', async () => {
    expect(await bot(101).trailingTpCloseBelowBreakEven(deal)).to.equal(false)
  })

  it('no price is no evidence', async () => {
    expect(await bot(undefined).trailingTpCloseBelowBreakEven(deal)).to.equal(
      false,
    )
  })

  it('giving up clears the combo trail and persists it', async () => {
    const b = bot(99.5)
    const saved: any[] = []
    b.saveDeal = async (_d: any, fields: any) => {
      saved.push(fields)
    }
    const d = { deal: { ...deal.deal } }
    await b.disarmAbandonedTrailingTp(d)
    expect(d.deal.comboTrail).to.equal(null)
    expect(saved).to.deep.equal([{ comboTrail: null }])
  })
})
