process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec
 * `485.a-close-is-sized-from-the-deal-as-it-is-after-the-wait`.
 *
 * Drives the real `dcaHelper.closeDealById`. The deal changes in memory while
 * the close waits after its cancels, as when an order it cancelled is booked.
 * Nothing is placed: the sizing call and the venue send are recorded. Harness
 * shape from `closeAfterSweptTpFill.spec.ts` (spec 188).
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import {
  CloseDCATypeEnum,
  DCACloseTriggerEnum,
  ExchangeEnum,
} from '../../types'
import { MathHelper } from '../utils/math'
import { createRequire } from 'module'

const DEAL_ID = 'aaaaaaaaaaaaaaaaaaaa0485'
const BOT_ID = 'bbbbbbbbbbbbbbbbbbbb0485'
const REDUCE_ID = 'D-TPR-0485'

let Helper: any

const order = (clientOrderId: string, side: string, typeOrder: string) => ({
  clientOrderId,
  side,
  typeOrder,
  botId: BOT_ID,
  dealId: DEAL_ID,
  symbol: 'HOMEUSDT',
  type: 'LIMIT',
  status: 'NEW',
  price: '1',
  origQty: '10',
  executedQty: '0',
})

/** What happens to the deal in memory 40 ms into the wait. */
type During = 'nothing' | 'booked' | 'closed' | 'gone'

const makeBot = (during: During, fast = false) => {
  const sized: any[] = []
  const sent: any[] = []
  const cancelled: string[] = []
  const ended: string[] = []
  const makeFull = (deal: any) => ({
    deal,
    initialOrders: [],
    currentOrders: [],
  })
  const first = makeFull({
    _id: DEAL_ID,
    botId: BOT_ID,
    status: 'open',
    symbol: { symbol: 'HOMEUSDT', baseAsset: 'HOME', quoteAsset: 'USDT' },
    lastPrice: 1,
    tpHistory: [{ id: REDUCE_ID, qty: 4 }],
    reduceFunds: [],
    levels: { all: 1, complete: 1 },
    profit: { total: 0, totalUsd: 0 },
  })
  class TestBot extends Helper {
    public math = new MathHelper()
    public pendingClose = new Set<string>()
    public orders = new Map()
    public exchange = {}
    public allowToPlaceOrders = new Map()
    public closeDealTimer = new Map()
    public dealTimersMap = new Map()
    public startTimeoutTime = new Map()
    public loadingComplete = true
    public isLong = true
    public futures = fast
    public coinm = false
    public hedge = false
    public combo = fast
    public botId = BOT_ID
    public botType = fast ? 'combo' : 'dca'
    public orderStatuses = ['NEW', 'PARTIALLY_FILLED']
    public data: any = {
      exchange: ExchangeEnum.binance,
      settings: { name: 'bot', pair: ['HOMEUSDT'], type: 'regular' },
      flags: [],
    }
    public deals = new Map<string, any>([[DEAL_ID, first]])
    public book: any[] = [
      order('tp', 'SELL', 'dealTP'),
      order('dca', 'BUY', 'dealRegular'),
    ]
    getOrdersByStatusAndDealId({ status, dealId, defaultStatuses }: any) {
      const wanted = defaultStatuses ? this.orderStatuses : [status].flat()
      return this.book.filter(
        (o: any) =>
          wanted.includes(o.status) && (!dealId || o.dealId === dealId),
      )
    }
    getDeal(id: string) {
      return this.deals.get(id)
    }
    async getAggregatedSettings() {
      return {}
    }
    async clearDealTimer() {}
    async saveDeal() {}
    async chasePrice(_s: string, _side: string, price: number) {
      return price
    }
    async primeCancelBatch() {}
    clearCancelBatch() {}
    async cancelOrderOnExchange(o: any) {
      o.status = 'CANCELED'
      cancelled.push(o.clientOrderId)
      if (cancelled.length === 1 && during !== 'nothing') {
        setTimeout(() => {
          const now = this.deals.get(DEAL_ID)
          if (during === 'gone') {
            this.deals.delete(DEAL_ID)
          } else if (during === 'closed') {
            this.deals.set(DEAL_ID, {
              ...now,
              deal: { ...now.deal, status: 'closed' },
            })
          } else {
            this.deals.set(DEAL_ID, {
              ...now,
              deal: { ...now.deal, tpHistory: [], reduceFunds: [{ qty: 4 }] },
            })
          }
        }, 40)
      }
      return o
    }
    handleUnknownOrder() {}
    async prepareTpOrder(full: any) {
      sized.push(full.deal)
      return {
        side: 'SELL',
        qty: 6,
        price: 1,
        type: 'dealTP',
        newClientOrderId: 'close',
      }
    }
    async getExchangeInfo() {
      return {
        pair: 'HOMEUSDT',
        priceAssetPrecision: 6,
        baseAsset: { minAmount: 1, step: 1, name: 'HOME' },
        quoteAsset: { minAmount: 5, step: 0.00000001, name: 'USDT' },
      }
    }
    currentDealFeeIsThirdAssetOnly() {
      return false
    }
    async sendGridToExchange(grid: any, additional: any) {
      sent.push({ ...grid, orderType: additional.type })
      return { ...grid, clientOrderId: grid.newClientOrderId, status: 'NEW' }
    }
    async announceLeftOpenPosition() {}
    clearNotEnoughBalanceForClose() {}
    emit() {}
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    handleErrors() {}
    startMethod(name: string) {
      return name
    }
    endMethod(id: string) {
      ended.push(id)
    }
  }
  const bot = new (TestBot as any)()
  return { bot, first, sized, sent, cancelled, ended }
}

const close = (bot: any, type = CloseDCATypeEnum.closeByMarket) =>
  bot.closeDealById(
    BOT_ID,
    DEAL_ID,
    type,
    true,
    false,
    false,
    false,
    '',
    undefined,
    false,
    DCACloseTriggerEnum.manual,
  )

describe('the deal changes while a close waits (spec 485)', () => {
  before(function () {
    // One ts-node compile of the whole module.
    this.timeout(180000)
    Helper = createRequire(__filename)('./dcaHelper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  it('§1.1 the close is sized from the deal booked during the wait', async () => {
    const { bot, sized, sent } = makeBot('booked')
    await close(bot)
    expect(sized).to.have.length(1)
    expect(sized[0]).to.equal(bot.getDeal(DEAL_ID).deal)
    expect(sized[0].tpHistory).to.deep.equal([])
    expect(sized[0].reduceFunds).to.deep.equal([{ qty: 4 }])
    expect(sent).to.have.length(1)
  })

  it('§1.3 the close reason stays on that deal', async () => {
    const { bot, sized } = makeBot('booked')
    await close(bot)
    expect(sized[0].closeTrigger).to.equal(DCACloseTriggerEnum.manual)
  })

  it('§1.3 a combo close keeps the copy it was sized from before', async () => {
    const { bot, first, sized, sent } = makeBot('booked', true)
    await close(bot)
    expect(sized).to.have.length(1)
    expect(sized[0]).to.equal(first.deal)
    expect(sent).to.have.length(1)
  })

  for (const during of ['closed', 'gone'] as const) {
    it(`§1.2 the deal is ${during} after the wait: no close is sent`, async () => {
      const { bot, sized, sent, ended } = makeBot(during)
      await close(bot)
      expect(sized).to.have.length(0)
      expect(sent).to.have.length(0)
      expect(ended).to.include('closeDealById')
    })

    it(`§1.2 the deal is ${during} after the wait: a limit close leaves no state`, async () => {
      const { bot, sent } = makeBot(during)
      bot.closeReplacements = new Set([DEAL_ID])
      bot.closeExecutionContext = new Map([
        [
          DEAL_ID,
          {
            execution: { mode: 'limit' },
            triggerPrice: 1,
            startedAt: 1,
            book: false,
          },
        ],
      ])
      await close(bot, CloseDCATypeEnum.closeByLimit)
      expect(sent).to.have.length(0)
      expect(bot.closeReplacements.has(DEAL_ID)).to.equal(false)
      expect(bot.closeExecutionContext.has(DEAL_ID)).to.equal(false)
    })

    it(`§1.2 the deal is ${during} after the wait: a combo futures close still cancels the entries`, async () => {
      const { bot, sent, cancelled } = makeBot(during, true)
      await close(bot)
      expect(sent).to.have.length(0)
      expect(cancelled).to.deep.equal(['tp', 'dca'])
      expect(bot.allowToPlaceOrders.has(DEAL_ID)).to.equal(false)
    })
  }

  it('§1.3 nothing changes during the wait: the same deal is sized and closed', async () => {
    const { bot, first, sized, sent } = makeBot('nothing')
    await close(bot)
    expect(sized).to.deep.equal([first.deal])
    expect(sent.map((g) => [g.side, g.qty, g.orderType])).to.deep.equal([
      ['SELL', 6, 'MARKET'],
    ])
  })
})
