process.env.NODE_ENV = 'testing'

/**
 * Spec `373` — Restart deal (and every other rebuild of a deal's orders:
 * a deal settings save, a merge, a Combo funds change) re-sizes the deal and
 * never closes it.
 *
 * The defect: the rebuild cancelled the deal's resting take profit with the
 * cancel's default "promote a partial fill to FILLED". A take profit that had
 * sold part of the position came back FILLED, `processFilledOrder` closed the
 * deal on that fraction, and the close sweep sold the rest at market.
 *
 * Each case below is one state the rebuild can find an order in. Fixture ids
 * and amounts are synthetic or rounded — this file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { TypeOrderEnum } from '../../types'

const DEAL_ID = '000000000000000000000d73'
const BOT_ID = '000000000000000000000b73'

let Helper: any

type Answer = Record<string, unknown> | undefined

const row = (over: Record<string, unknown>) => ({
  symbol: 'SOL-EUR',
  dealId: DEAL_ID,
  botId: BOT_ID,
  orderId: '1',
  side: 'SELL',
  type: 'LIMIT',
  status: 'NEW',
  price: '56.84',
  executedQty: '0',
  updateTime: 1,
  ...over,
})

const buildBot = (
  opts: {
    tpHistory?: { qty: number; price: number; id: string }[]
    answers?: Record<string, Answer>
    minBase?: number
    minQuote?: number
    status?: string
  } = {},
) => {
  const cancels: { id: string; promote: boolean }[] = []
  const unknown: any[] = []
  const saves: any[] = []
  const closes: any[] = []
  const logs: string[] = []
  const deal = {
    deal: {
      _id: DEAL_ID,
      botId: BOT_ID,
      status: opts.status ?? 'open',
      symbol: { symbol: 'SOL-EUR', baseAsset: 'SOL', quoteAsset: 'EUR' },
      lastPrice: 53.2,
      tpHistory: opts.tpHistory ?? [],
    },
  }
  class TestBot extends (Helper as any) {
    botId = BOT_ID
    exchange = {}
    orders = new Map()
    data = { exchange: 'kraken', settings: {} }
    loadingComplete = true
    getDeal(id?: string) {
      return `${id}` === DEAL_ID ? deal : undefined
    }
    async cancelOrderOnExchange(
      order: any,
      _setErrors = true,
      _remove = true,
      promote = true,
    ) {
      cancels.push({ id: order.clientOrderId, promote })
      const answer = (opts.answers ?? {})[order.clientOrderId]
      return answer ? { ...order, ...answer } : answer
    }
    async primeCancelBatch() {}
    clearCancelBatch() {}
    handleUnknownOrder(o: any) {
      unknown.push(o)
    }
    async saveDeal(_d: any, update: any) {
      saves.push(update)
    }
    setOrder() {}
    async getExchangeInfo() {
      return {
        baseAsset: { minAmount: opts.minBase ?? 0.02 },
        quoteAsset: { minAmount: opts.minQuote ?? 5 },
      }
    }
    shouldProceed() {
      return true
    }
    async bookRemainderSweepReport() {
      return false
    }
    async bookLimitRemainderSweep() {
      return false
    }
    async closeDeal(_b: string, dealId: string, order: any) {
      closes.push({ dealId, order })
    }
    handleLog(m: string) {
      logs.push(m)
    }
    handleDebug() {}
    handleWarn() {}
  }
  const bot = new (TestBot as any)()
  return { bot, deal, cancels, unknown, saves, closes, logs }
}

const TP = 'D-TP-incident'

/** The rebuild's full cancel: `cancelAllOrder` in resize mode. */
const cancel = async (t: ReturnType<typeof buildBot>, orders: any[]) => {
  t.bot.getOrdersByStatusAndDealId = () => orders
  const filled = await t.bot.cancelAllOrder(
    53.2,
    DEAL_ID,
    true,
    false,
    undefined,
    true,
  )
  return t.bot.rebuildFoundTpFilled(DEAL_ID, filled)
}

describe('a rebuild never closes a deal (spec 373)', () => {
  before(function () {
    this.timeout(240000)
    Helper = createRequire(__filename)('./dcaHelper').default()
  })

  describe('the rebuild cancel (cancelAllOrder in resize mode)', () => {
    it('the incident: a partly sold take profit is kept as a partial take profit, not a close', async () => {
      const t = buildBot({
        answers: {
          [TP]: {
            status: 'CANCELED',
            executedQty: '1915.77950839',
            origQty: '4459.62349236',
          },
        },
      })
      const closed = await cancel(t, [
        row({
          clientOrderId: TP,
          typeOrder: TypeOrderEnum.dealTP,
          origQty: '4459.62349236',
          status: 'PARTIALLY_FILLED',
        }),
      ])
      expect(closed).to.equal(false)
      expect(t.cancels).to.deep.equal([{ id: TP, promote: false }])
      expect(t.unknown).to.have.length(0)
      expect(t.deal.deal.tpHistory).to.deep.equal([
        { qty: 1915.77950839, price: 56.84, id: TP },
      ])
      expect(t.saves).to.have.length(1)
    })

    it('a partial the stream already recorded is not counted twice', async () => {
      const t = buildBot({
        tpHistory: [{ qty: 1915.77950839, price: 56.84, id: TP }],
        answers: {
          [TP]: {
            status: 'CANCELED',
            executedQty: '1915.77950839',
            origQty: '4459.62349236',
          },
        },
      })
      await cancel(t, [
        row({
          clientOrderId: TP,
          typeOrder: TypeOrderEnum.dealTP,
          origQty: '4459.62349236',
        }),
      ])
      expect(t.deal.deal.tpHistory).to.have.length(1)
      expect(t.saves).to.have.length(0)
    })

    it('a partial the stream never reported is taken from the cancel answer', async () => {
      const t = buildBot({
        tpHistory: [{ qty: 100, price: 56.84, id: TP }],
        answers: {
          [TP]: { status: 'CANCELED', executedQty: '300', origQty: '1000' },
        },
      })
      await cancel(t, [
        row({
          clientOrderId: TP,
          typeOrder: TypeOrderEnum.dealTP,
          origQty: '1000',
        }),
      ])
      expect(t.deal.deal.tpHistory).to.deep.equal([
        { qty: 300, price: 56.84, id: TP },
      ])
    })

    it('a take profit the venue filled in full under the cancel closes the deal, and the rebuild stops', async () => {
      const t = buildBot({
        answers: {
          [TP]: { status: 'FILLED', executedQty: '1000', origQty: '1000' },
        },
      })
      const closed = await cancel(t, [
        row({
          clientOrderId: TP,
          typeOrder: TypeOrderEnum.dealTP,
          origQty: '1000',
        }),
      ])
      expect(closed).to.equal(true)
      expect(t.unknown.map((o) => o.clientOrderId)).to.deep.equal([TP])
      expect(t.deal.deal.tpHistory).to.deep.equal([])
    })

    it('a take profit that left only what the venue would not take is booked as filled', async () => {
      const t = buildBot({
        minBase: 0.02,
        answers: {
          [TP]: {
            status: 'CANCELED',
            executedQty: '999.99',
            origQty: '1000',
          },
        },
      })
      const closed = await cancel(t, [
        row({
          clientOrderId: TP,
          typeOrder: TypeOrderEnum.dealTP,
          origQty: '1000',
        }),
      ])
      expect(closed).to.equal(true)
      expect(t.unknown).to.have.length(1)
      expect(t.unknown[0].status).to.equal('FILLED')
    })

    it('without exchange minimums a partial is never treated as dust', async () => {
      const t = buildBot({
        answers: {
          [TP]: { status: 'CANCELED', executedQty: '1', origQty: '1000' },
        },
      })
      t.bot.getExchangeInfo = async () => undefined
      const closed = await cancel(t, [
        row({
          clientOrderId: TP,
          typeOrder: TypeOrderEnum.dealTP,
          origQty: '1000',
        }),
      ])
      expect(closed).to.equal(false)
      expect(t.unknown).to.have.length(0)
    })

    it('a partly sold multi take-profit target (even the last one) is kept as a partial take profit', async () => {
      const t = buildBot({
        answers: {
          'D-TP-t3': {
            status: 'CANCELED',
            executedQty: '40',
            origQty: '100',
            tpSlTarget: 't3',
          },
        },
      })
      const closed = await cancel(t, [
        row({
          clientOrderId: 'D-TP-t3',
          typeOrder: TypeOrderEnum.dealTP,
          origQty: '100',
          tpSlTarget: 't3',
        }),
      ])
      expect(closed).to.equal(false)
      expect(t.cancels[0].promote).to.equal(false)
      expect(t.unknown).to.have.length(0)
      expect(t.deal.deal.tpHistory[0]).to.include({ qty: 40, id: 'D-TP-t3' })
    })

    it('a multi take-profit target filled in full is booked, and the rebuild goes on', async () => {
      const t = buildBot({
        answers: {
          'D-TP-t1': {
            status: 'FILLED',
            executedQty: '100',
            origQty: '100',
            tpSlTarget: 't1',
          },
        },
      })
      const closed = await cancel(t, [
        row({
          clientOrderId: 'D-TP-t1',
          typeOrder: TypeOrderEnum.dealTP,
          origQty: '100',
          tpSlTarget: 't1',
        }),
      ])
      expect(closed).to.equal(false)
      expect(t.unknown).to.have.length(1)
    })

    it('entries and reduce-funds orders keep the promotion: their fills are booked as their own kind', async () => {
      const t = buildBot({
        answers: {
          'D-RO-so': { status: 'FILLED', executedQty: '5', origQty: '10' },
          'D-BO-rest': { status: 'CANCELED', executedQty: '0', origQty: '3' },
          'D-TP-reduce': {
            status: 'FILLED',
            executedQty: '1',
            origQty: '2',
            reduceFundsId: 'r1',
          },
        },
      })
      const closed = await cancel(t, [
        row({
          clientOrderId: 'D-RO-so',
          typeOrder: TypeOrderEnum.dealRegular,
          side: 'BUY',
          origQty: '10',
        }),
        row({
          clientOrderId: 'D-BO-rest',
          typeOrder: TypeOrderEnum.dealRegular,
          side: 'BUY',
          origQty: '3',
          addFundsId: 'a1',
        }),
        row({
          clientOrderId: 'D-TP-reduce',
          typeOrder: TypeOrderEnum.dealTP,
          origQty: '2',
          reduceFundsId: 'r1',
        }),
      ])
      expect(closed).to.equal(false)
      expect(t.cancels.every((c) => c.promote)).to.equal(true)
      // The DCA order's fill is left to the rebuild: it books it before it
      // plans the deal again (`bookRebuildFills`).
      expect(t.unknown.map((o) => o.clientOrderId)).to.deep.equal([
        'D-TP-reduce',
      ])
      expect(t.deal.deal.tpHistory).to.deep.equal([])
    })

    it('take profits are cancelled before the ladder', async () => {
      const t = buildBot({})
      await cancel(t, [
        row({ clientOrderId: 'D-RO-1', typeOrder: TypeOrderEnum.dealRegular }),
        row({ clientOrderId: TP, typeOrder: TypeOrderEnum.dealTP }),
      ])
      expect(t.cancels[0].id).to.equal(TP)
    })

    it('a cancel the venue did not answer leaves nothing booked', async () => {
      const t = buildBot({})
      const closed = await cancel(t, [
        row({ clientOrderId: TP, typeOrder: TypeOrderEnum.dealTP }),
      ])
      expect(closed).to.equal(false)
      expect(t.unknown).to.have.length(0)
      expect(t.saves).to.have.length(0)
    })
  })

  describe('rebuildDealOrders', () => {
    it('stops before placing anything when the take profit filled under the cancel, and clears its mark', async () => {
      const t = buildBot({
        answers: {
          [TP]: { status: 'FILLED', executedQty: '1000', origQty: '1000' },
        },
      })
      let regenerated = false
      t.bot.getOrdersByStatusAndDealId = () => [
        row({
          clientOrderId: TP,
          typeOrder: TypeOrderEnum.dealTP,
          origQty: '1000',
        }),
      ]
      t.bot.createInitialDealOrders = async () => {
        regenerated = true
        return []
      }
      await t.bot.rebuildDealOrders(t.deal, DEAL_ID)
      expect(regenerated).to.equal(false)
      expect(t.bot.rebuildingDeals.has(DEAL_ID)).to.equal(false)
    })

    it('clears its mark when the rebuild throws', async () => {
      const t = buildBot({})
      t.bot.getOrdersByStatusAndDealId = () => {
        throw new Error('boom')
      }
      let threw = false
      try {
        await t.bot.rebuildDealOrders(t.deal, DEAL_ID)
      } catch {
        threw = true
      }
      expect(threw).to.equal(true)
      expect(t.bot.rebuildingDeals.has(DEAL_ID)).to.equal(false)
    })
  })

  describe('processFilledOrder while the deal is being rebuilt', () => {
    const fill = (executedQty: string, origQty: string) =>
      row({
        clientOrderId: `D-TP-${executedQty}`,
        typeOrder: TypeOrderEnum.dealTP,
        status: 'FILLED',
        executedQty,
        origQty,
      })

    it('an underfilled take-profit fill does not close the deal', async () => {
      const t = buildBot({})
      t.bot.rebuildingDeals = new Set([DEAL_ID])
      await t.bot.processFilledOrder(fill('1915.78', '4459.62'))
      expect(t.closes).to.have.length(0)
      expect(t.deal.deal.tpHistory[0]).to.include({ qty: 1915.78 })
    })

    it('a full take-profit fill still closes it', async () => {
      const t = buildBot({})
      t.bot.rebuildingDeals = new Set([DEAL_ID])
      await t.bot.processFilledOrder(fill('100', '100'))
      expect(t.closes).to.have.length(1)
    })

    it('a fill short by venue rounding only still closes it', async () => {
      const t = buildBot({})
      t.bot.rebuildingDeals = new Set([DEAL_ID])
      await t.bot.processFilledOrder(fill('0.9907', '1.0'))
      expect(t.closes).to.have.length(1)
    })

    it('outside a rebuild the fill path is unchanged', async () => {
      const t = buildBot({})
      await t.bot.processFilledOrder(fill('1915.78', '4459.62'))
      expect(t.closes).to.have.length(1)
    })
  })

  describe('restartDeal', () => {
    const restart = async (mutate: (t: ReturnType<typeof buildBot>) => void) => {
      const t = buildBot({})
      const errors: string[] = []
      const rebuilt: string[] = []
      const checked: (string | undefined)[] = []
      t.bot.handleErrors = (m: string) => errors.push(m)
      t.bot.rebuildDealOrders = async (_d: any, id: string) => rebuilt.push(id)
      t.bot.queueUnbookedEntryFills = async (id?: string) => checked.push(id)
      t.bot.clearNotEnoughBalanceForSymbol = async () => undefined
      t.bot.afterDealUpdate = async () => undefined
      mutate(t)
      await t.bot.restartDeal(BOT_ID, DEAL_ID)
      return { errors, rebuilt, checked }
    }

    it('books missed entry fills of this deal before rebuilding', async () => {
      const r = await restart(() => undefined)
      expect(r.checked).to.deep.equal([DEAL_ID])
      expect(r.rebuilt).to.deep.equal([DEAL_ID])
    })

    const closing: [string, (t: ReturnType<typeof buildBot>) => void][] = [
      ['a take-profit close is being booked', (t) => t.bot.pendingClose.add(DEAL_ID)],
      ['a close by take profit was requested', (t) => ((t.deal as any).closeByTp = true)],
      ['a close by stop loss was requested', (t) => ((t.deal as any).closeBySl = true)],
      [
        'a limit or chase close is running',
        (t) => (t.bot.closeExecutionContext = new Map([[DEAL_ID, {}]])),
      ],
    ]
    for (const [name, mutate] of closing) {
      it(`is refused while ${name}`, async () => {
        const r = await restart(mutate)
        expect(r.rebuilt).to.deep.equal([])
        expect(r.errors).to.have.length(1)
      })
    }
  })
})
