process.env.NODE_ENV = 'testing'

/**
 * Spec 334: a combo safety order that part-filled and was then cancelled by
 * the deal's close reaches `updateDeal` after the deal has closed. The base it
 * bought is swept at market, and the sweep is sized by what the order
 * executed, not by its planned size.
 *
 * Fixture: a LONG futures combo deal closed by its take-profit after the base
 * minigrid closed. One resting safety order of 19582 had filled 33 when the
 * close cancelled it. Synthetic ids.
 *
 * Drives the REAL `comboHelper.updateDeal` off the mixin; `sellRemainder`
 * records its arguments.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { TypeOrderEnum } from '../../types'

const DEAL = '000000000000000000000334'
const BOT = 'bot-334'

const safetyOrder = (over: Record<string, unknown> = {}): any => ({
  clientOrderId: 'CMB-RO-late-334',
  botId: BOT,
  dealId: DEAL,
  symbol: 'TKNUSDT',
  side: 'BUY',
  type: 'LIMIT',
  typeOrder: TypeOrderEnum.dealRegular,
  status: 'CANCELED',
  price: '0.01519',
  origQty: '19582',
  executedQty: '33',
  orderId: 'venue-334',
  ...over,
})

let Helper: any

const build = (dealStatus: 'closed' | 'missing' = 'closed') => {
  const swept: { qty: number; price?: number }[] = []
  class TestBot extends (Helper as any) {
    botId = BOT
    orders = []
    getDeal() {
      return dealStatus === 'closed'
        ? { deal: { _id: DEAL, status: 'closed' }, currentOrders: [] }
        : undefined
    }
    startMethod() {
      return 'm'
    }
    endMethod() {}
    handleDebug() {}
    handleLog() {}
    handleWarn() {}
    async sellRemainder(_dealId: string, qty: number, price?: number) {
      swept.push({ qty, price })
    }
  }
  return { bot: new TestBot() as any, swept }
}

describe('late safety-order fill on a closed combo deal (spec 334)', () => {
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('./comboHelper').default()
  })

  it('sweeps what a part-filled, cancelled safety order executed', async () => {
    const { bot, swept } = build()
    await bot.updateDeal(BOT, safetyOrder())
    expect(swept).to.deep.equal([{ qty: 33, price: 0.01519 }])
  })

  it('sweeps the full size of a safety order that filled', async () => {
    const { bot, swept } = build()
    await bot.updateDeal(
      BOT,
      safetyOrder({ status: 'FILLED', executedQty: '19582' }),
    )
    expect(swept).to.deep.equal([{ qty: 19582, price: 0.01519 }])
  })

  it('sweeps nothing for a cancelled safety order that never filled', async () => {
    const { bot, swept } = build('missing')
    await bot.updateDeal(BOT, safetyOrder({ executedQty: '0' }))
    expect(swept.map((s) => s.qty)).to.deep.equal([0])
  })
})
