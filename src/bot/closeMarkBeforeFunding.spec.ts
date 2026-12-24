process.env.NODE_ENV = 'testing'

/**
 * Spec `476.an-addition-booked-as-the-last-target-closes-the-deal`, §2: a close
 * by a take profit marks the deal as closing before it settles the funding, and
 * takes the mark off again if that fails.
 */

import { expect } from 'chai'
import { createRequire } from 'module'

const DEAL_ID = 'deal-476'
const STOP = 'funding settlement failed'

let Helper: any

const makeBot = () => {
  const marked: boolean[] = []
  class TestBot extends Helper {
    public pendingClose = new Set<string>()
    public orders = new Map()
    public botId = 'bot-476'
    public botType = 'dca'
    public futures = true
    public data: any = { settings: {}, flags: [] }
    getDeal() {
      return {
        deal: {
          _id: DEAL_ID,
          status: 'open',
          symbol: { symbol: 'BTCUSDT' },
          profit: { total: 0 },
        },
        initialOrders: [],
        currentOrders: [],
      }
    }
    getOrdersByStatusAndDealId() {
      return []
    }
    persistExecutionState() {}
    /** Stops the close here: what follows is covered by the whole-deal tests. */
    async finishDealFunding() {
      marked.push(this.pendingClose.has(DEAL_ID))
      throw new Error(STOP)
    }
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    handleErrors() {}
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  return { bot: new (TestBot as any)(), marked }
}

const close = async (bot: any, tpOrder?: any) => {
  try {
    await bot.closeDeal('bot-476', DEAL_ID, tpOrder)
  } catch (e) {
    return (e as Error).message
  }
  return undefined
}

const TP = {
  clientOrderId: 'D-TP-1',
  symbol: 'BTCUSDT',
  side: 'SELL',
  status: 'FILLED',
  typeOrder: 'dealTP',
  price: '1',
  executedQty: '1',
}

describe('the closing mark and the funding settlement (spec 476 §2)', () => {
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('./dcaHelper').default(
      class {
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  it('§2.1 marks the deal before the funding is settled', async () => {
    const { bot, marked } = makeBot()
    await close(bot, TP)
    expect(marked).to.deep.equal([true])
  })

  it('§2.2 takes the mark off when the settlement fails', async () => {
    const { bot } = makeBot()
    expect(await close(bot, TP)).to.equal(STOP)
    expect(bot.pendingClose.has(DEAL_ID)).to.equal(false)
  })

  it('a close without a take-profit order is not marked', async () => {
    const { bot, marked } = makeBot()
    await close(bot)
    expect(marked).to.deep.equal([false])
  })
})
