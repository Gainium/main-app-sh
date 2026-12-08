process.env.NODE_ENV = 'testing'

/**
 * Spec 396: an open deal says which of its orders the exchange refuses.
 *
 * Fixture: a 14-pair combo; its QNTUSDT deal's grid buy at 108.37 was refused
 * for insufficient balance. The bot went to `error`, the deal read as healthy,
 * and the alert did not name the deal. Ids are synthetic.
 *
 * Covers the pure record (`dealOrderBlock.ts`), the REAL `dcaHelper` override
 * on a stub base (persisted, emitted, open deals only, cheap clear), and the
 * `MainBot` wiring: a balance refusal sets it, an accepted level clears it.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../utils/math'
import { ExchangeEnum, TypeOrderEnum } from '../../types'
import MainBot from './main'
import {
  addDealOrderBlock,
  blocksOpenDeal,
  clearDealOrderBlock,
  dealOrderLevelKey,
} from './dealOrderBlock'

const DEAL_ID = 'deal-qnt'
const T0 = 1_796_741_248_956

const gridBuy = (over: Record<string, unknown> = {}): any => ({
  clientOrderId: 'CMB-GR-refused',
  dealId: DEAL_ID,
  symbol: 'QNTUSDT',
  typeOrder: TypeOrderEnum.dealGrid,
  type: 'LIMIT',
  side: 'BUY',
  price: '108.37',
  origPrice: '108.37',
  ...over,
})

describe('spec 396 — the deal says which of its orders is refused', () => {
  describe('record', () => {
    it('keys a level by role, side and level price; a take profit by role and side', () => {
      expect(dealOrderLevelKey(gridBuy())).to.equal('dealGrid|BUY|108.37')
      // A re-sent level has a fresh id and may carry a re-priced price.
      expect(
        dealOrderLevelKey(gridBuy({ clientOrderId: 'x', price: '110' })),
      ).to.equal('dealGrid|BUY|108.37')
      expect(
        dealOrderLevelKey(
          gridBuy({ typeOrder: TypeOrderEnum.dealTP, origPrice: '130' }),
        ),
      ).to.equal(
        dealOrderLevelKey(
          gridBuy({ typeOrder: TypeOrderEnum.dealTP, origPrice: '131' }),
        ),
      )
    })

    it('only DCA, grid and take-profit orders of a deal', () => {
      expect(blocksOpenDeal(gridBuy())).to.equal(true)
      expect(
        blocksOpenDeal(gridBuy({ typeOrder: TypeOrderEnum.dealRegular })),
      ).to.equal(true)
      expect(
        blocksOpenDeal(gridBuy({ typeOrder: TypeOrderEnum.dealStart })),
      ).to.equal(false)
      expect(blocksOpenDeal(gridBuy({ dealId: undefined }))).to.equal(false)
    })

    it('adds levels, counts refusals, keeps the first time and the latest reason', () => {
      const a = addDealOrderBlock(undefined, gridBuy(), 'short 8 USDT', 'Not enough balance', T0)
      expect(a).to.include({
        reason: 'short 8 USDT',
        subType: 'Not enough balance',
        orderType: 'grid',
        side: 'BUY',
        price: 108.37,
        since: T0,
        lastAttempt: T0,
        attempts: 1,
      })
      const b = addDealOrderBlock(a, gridBuy({ clientOrderId: 'again' }), 'short 9 USDT', 'Not enough balance', T0 + 5)
      expect(b.levels).to.deep.equal(['dealGrid|BUY|108.37'])
      expect(b).to.include({ since: T0, lastAttempt: T0 + 5, attempts: 2, reason: 'short 9 USDT' })
      const c = addDealOrderBlock(b, gridBuy({ origPrice: '104.1' }), 'r', undefined, T0 + 9)
      expect(c.levels).to.have.length(2)
    })

    it('clears level by level and goes away with the last one', () => {
      const a = addDealOrderBlock(undefined, gridBuy(), 'r', undefined, T0)
      const b = addDealOrderBlock(a, gridBuy({ origPrice: '104.1' }), 'r', undefined, T0)
      // A level that was never refused leaves the record as it is.
      expect(clearDealOrderBlock(b, gridBuy({ side: 'SELL' }))).to.equal(b)
      const c = clearDealOrderBlock(b, gridBuy({ price: '108.5' }))
      expect(c?.levels).to.deep.equal(['dealGrid|BUY|104.1'])
      expect(clearDealOrderBlock(c, gridBuy({ origPrice: '104.1' }))).to.equal(
        undefined,
      )
      expect(clearDealOrderBlock(undefined, gridBuy())).to.equal(undefined)
    })
  })

  describe('dcaHelper.markDealOrderBlocked', () => {
    let Helper: any
    before(function () {
      this.timeout(180000)
      class FakeBase {
        math = new MathHelper()
        botId = 'bot'
        combo = true
        data: any = { exchange: ExchangeEnum.bitget, settings: {} }
        constructor(..._a: any[]) {}
      }
      Helper = createRequire(__filename)('./dcaHelper').default(
        FakeBase as any,
      )
    })

    it('hasBlockedDealOrder (spec 396 §4.8) reads open deals with refused levels', () => {
      class TestBot extends Helper {
        deals: any[] = []
        getOpenDeals() {
          return this.deals
        }
      }
      const bot: any = new TestBot()
      expect(bot.hasBlockedDealOrder()).to.equal(false)
      bot.deals = [{ deal: { orderBlocked: { levels: [] } } }]
      expect(bot.hasBlockedDealOrder()).to.equal(false)
      bot.deals = [
        { deal: {} },
        { deal: { orderBlocked: { levels: ['dealRegular|BUY|88250'] } } },
      ]
      expect(bot.hasBlockedDealOrder()).to.equal(true)
    })

    const build = (status = 'open') => {
      class TestBot extends Helper {
        writes: any[] = []
        emitted: any[] = []
        full = { deal: { _id: DEAL_ID, status } as any }
        dealsDb = {
          updateData: async (_f: any, u: any) => {
            this.writes.push(u)
            return { status: 'OK' }
          },
        }
        getDeal(id: string) {
          return id === DEAL_ID ? this.full : undefined
        }
        setDeal() {}
        emit(ev: string, d: any) {
          this.emitted.push([ev, { ...d }])
          return true
        }
        getErrorSubType() {
          return 'Not enough balance'
        }
        handleWarn() {}
      }
      return new (TestBot as any)()
    }

    it('persists and emits a refusal on an open deal, then clears it', async () => {
      const bot = build()
      await bot.markDealOrderBlocked(gridBuy(), 'short', 'Not enough balance')
      expect(bot.full.deal.orderBlocked.orderType).to.equal('grid')
      expect(bot.writes[0].$set.orderBlocked.reason).to.equal('short')
      expect(bot.emitted[0][0]).to.equal('bot deal update')
      expect(bot.emitted[0][1].orderBlocked.price).to.equal(108.37)

      await bot.markDealOrderBlocked(gridBuy({ clientOrderId: 'placed' }), null)
      expect(bot.full.deal.orderBlocked).to.equal(undefined)
      expect(bot.writes[1]).to.deep.equal({ $unset: { orderBlocked: 1 } })
      expect(bot.emitted[1][1]).to.not.have.property('orderBlocked')
    })

    it('writes nothing when an accepted order resolves no refused level', async () => {
      const bot = build()
      await bot.markDealOrderBlocked(gridBuy(), null)
      await bot.markDealOrderBlocked(gridBuy(), 'short')
      await bot.markDealOrderBlocked(gridBuy({ side: 'SELL' }), null)
      expect(bot.writes).to.have.length(1)
    })

    it('leaves a deal that is not open alone, and the opening order to startBlocked', async () => {
      const closed = build('closed')
      await closed.markDealOrderBlocked(gridBuy(), 'short')
      expect(closed.writes).to.have.length(0)
      const open = build()
      await open.markDealOrderBlocked(
        gridBuy({ typeOrder: TypeOrderEnum.dealStart }),
        'short',
      )
      expect(open.writes).to.have.length(0)
    })
  })

  describe('MainBot wiring', () => {
    const makeBot = () => {
      const bot: any = Object.create((MainBot as any).prototype)
      bot.botId = 'b'
      bot.userId = 'u'
      bot.data = { settings: {}, notEnoughBalance: {} }
      bot.updateNotEnoughBalanceErrors = () => undefined
      bot.getAssetBalanceAndRequiredByOrder = async () => ({
        asset: 'USDT',
        balance: { free: 1.78929446, locked: 0 },
        required: 9.991714,
      })
      bot.spendableForNotEnoughBalance = async (_a: string, f: number) => f
      bot.botEventDb = { createData: async () => ({ status: 'NOTOK' }) }
      bot.processError = () => undefined
      bot.marks = [] as any[]
      bot.markDealOrderBlocked = async (o: any, r: any, st: any) => {
        bot.marks.push([o.clientOrderId, r, st])
      }
      return bot
    }

    it('a balance refusal marks the deal with the message the user is sent', async () => {
      const bot = makeBot()
      await bot.handleOrderErrors('insufficient balance', gridBuy(), 'limitOrders()')
      expect(bot.marks).to.have.length(1)
      expect(bot.marks[0][1]).to.contain('Not enough balance (QNTUSDT, deal deal-qnt)')
      expect(bot.marks[0][2]).to.equal('Not enough balance')
    })

    it('a refusal that does not error the bot does not mark the deal', async () => {
      const bot = makeBot()
      await bot.handleOrderErrors('insufficient balance', gridBuy(), 'x', undefined, false, false)
      expect(bot.marks).to.have.length(0)
    })

    it('a held level that is not placed back is resolved on the deal', async () => {
      const bot = makeBot()
      bot.replaceVenueCanceled = async (o: any) => o.clientOrderId === 'wanted'
      bot.handleWarn = () => undefined
      const placed = await bot.replaceVenueCanceledBatch('b', [
        gridBuy({ clientOrderId: 'wanted' }),
        gridBuy({ clientOrderId: 'gone', origPrice: '104.1' }),
      ])
      expect(placed).to.equal(1)
      expect(bot.marks).to.deep.equal([['gone', null, undefined]])
    })
  })
})
