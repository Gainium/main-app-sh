process.env.NODE_ENV = 'testing'

/**
 * Spec 271: a DCA order refused for insufficient balance is retried on a
 * timer, as a limit at its level's own price, and recorded as skipped after
 * 24 h of refusals.
 *
 * The fixture is a DCA long deal on a USDT-M silver perpetual. Its level-20
 * buy at 47.61 was refused "Not enough balance" and nothing placed it again;
 * the price then fell through level 20 and level 21 (45.36) to 42.73. Ids are
 * synthetic.
 *
 * Covers the classification, the `MainBot` queue shared with the closed-market
 * retry (borrowed off its prototype): back-off, the retry pass while the bot
 * is in its soft `error` status, the 24 h give-up, one notice per pair per
 * spell, and which orders qualify. The REAL `dcaHelper` hooks are built on a
 * stub base: the level is placed back as a limit at its own price, two passed
 * levels are both sent in one pass, and a given-up level goes onto
 * `deal.missedLevels`.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../../utils/math'
import {
  BotStatusEnum,
  ExchangeEnum,
  OrderSideEnum,
  TypeOrderEnum,
} from '../../../types'
import MainBot, { matchesNotEnoughBalance } from '../main'
import {
  BALANCE_REFUSAL_GIVE_UP_MS,
  MARKET_CLOSED_RETRY_MAX_MS,
  MARKET_CLOSED_RETRY_MIN_MS,
  balanceRefusalExpired,
} from '../marketClosedRetry'

/** A pass after every held level's back-off has run out (spec 317 §3.2). */
const afterBackOff = () => Date.now() + MARKET_CLOSED_RETRY_MAX_MS

const DEAL_ID = 'deal-silver-long'
const SYMBOL = 'XAGUSDT'

/** The refused DCA order as `sendOrderToExchange` holds it. */
const refused = (over: Record<string, unknown> = {}): any => ({
  clientOrderId: 'D-RO-level-20',
  orderId: '-1',
  symbol: SYMBOL,
  dealId: DEAL_ID,
  botId: 'bot',
  typeOrder: TypeOrderEnum.dealRegular,
  ladderLevel: 20,
  status: 'NEW',
  type: 'LIMIT',
  side: 'BUY',
  origQty: '21.86',
  executedQty: '0',
  price: '47.61',
  origPrice: '47.61',
  ...over,
})

const level = (n: number, price: number, qty: number) => ({
  number: n - 1,
  levelNumber: n,
  price,
  qty,
  side: OrderSideEnum.buy,
  type: TypeOrderEnum.dealRegular,
  dealId: DEAL_ID,
  newClientOrderId: `D-RO-ladder-${n}`,
})
const level20 = level(20, 47.61, 21.86)
const level21 = level(21, 45.36, 24.94)

/** Notices post after the (stubbed) Redis notice-mark lookup resolves. */
const settle = () => new Promise((r) => setImmediate(r))

describe('DCA order refused for balance is retried (spec 271)', () => {
  describe('§2 classification', () => {
    it('venue and local balance refusals are recognised', () => {
      for (const r of [
        'Not enough balance',
        'Insufficient balance',
        'Margin is insufficient.',
        'The order amount exceeds the balance',
        'EOrder:Insufficient funds',
      ]) {
        expect(matchesNotEnoughBalance(r), r).to.equal(true)
      }
      expect(matchesNotEnoughBalance('market is closed')).to.equal(false)
    })
    it('gives up after 24 h, not before', () => {
      expect(balanceRefusalExpired(0, BALANCE_REFUSAL_GIVE_UP_MS - 1)).to.equal(
        false,
      )
      expect(balanceRefusalExpired(0, BALANCE_REFUSAL_GIVE_UP_MS)).to.equal(
        true,
      )
    })
  })

  describe('MainBot queue', () => {
    const queueBot = (opts: { replaces?: boolean; status?: string } = {}) => {
      const handed: any[] = []
      const notices: string[] = []
      const delays: number[] = []
      const gaveUp: any[] = []
      const blocked: { order: any; reason: string | null }[] = []
      const bot: any = {
        botId: 'bot',
        data: { status: opts.status ?? BotStatusEnum.open },
        logs: [] as string[],
        handleLog(m: string) {
          this.logs.push(m)
        },
        handleWarn() {},
        shouldProceed: () => true,
        replacesVenueCancel: () => opts.replaces ?? true,
        async replaceVenueCanceled(o: any) {
          handed.push(o)
          return true
        },
        async postUserNotice(m: string) {
          notices.push(m)
        },
        scheduleMarketClosedRetry(_b: string, delay: number) {
          delays.push(delay)
        },
        async giveUpBalanceRefusedLevel(o: any) {
          gaveUp.push(o)
        },
        async markDealOrderBlocked(order: any, reason: string | null) {
          blocked.push({ order, reason })
        },
        restored: 0,
        async restoreFromErrorUnlessAuthDead() {
          this.restored++
          return true
        },
      }
      const proto = MainBot.prototype as any
      for (const m of [
        'holdRefusedForRetry',
        'noticeOncePerSpell',
        'noteBalanceRefusal',
        'noteMarketClosedRefusal',
        'flushMarketClosed',
        'replaceVenueCanceledBatch',
        'mayPlaceBack',
      ]) {
        bot[m] = proto[m].bind(bot)
      }
      return { bot, handed, notices, delays, gaveUp, blocked }
    }

    it('§3.1 keeps the level and places it again on the retry pass', async () => {
      const { bot, handed, delays } = queueBot()
      bot.noteBalanceRefusal(refused())
      expect(delays).to.deep.equal([MARKET_CLOSED_RETRY_MIN_MS])
      await bot.flushMarketClosed(afterBackOff())
      expect(handed).to.have.length(1)
      expect(handed[0].origPrice).to.equal('47.61')
      await bot.flushMarketClosed(afterBackOff())
      expect(handed).to.have.length(1)
    })

    it('§3.2 retries while the bot sits in its soft error status', async () => {
      const { bot, handed } = queueBot({ status: BotStatusEnum.error })
      bot.noteBalanceRefusal(refused())
      await bot.flushMarketClosed(afterBackOff())
      expect(handed).to.have.length(1)
      // Spec 418: back on the venue, so the soft error is lifted.
      expect(bot.restored).to.equal(1)
    })

    it('§3.2 places nothing for a bot that is stopped', async () => {
      const { bot, handed } = queueBot({ status: BotStatusEnum.closed })
      bot.noteBalanceRefusal(refused())
      await bot.flushMarketClosed(afterBackOff())
      expect(handed).to.have.length(0)
    })

    it('§3.3 backs off 5 min doubling to 60 min', () => {
      const { bot, delays } = queueBot()
      for (let i = 0; i < 6; i++) {
        bot.noteBalanceRefusal(refused({ clientOrderId: `D-RO-try-${i}` }))
      }
      expect(delays).to.deep.equal([
        MARKET_CLOSED_RETRY_MIN_MS,
        2 * MARKET_CLOSED_RETRY_MIN_MS,
        4 * MARKET_CLOSED_RETRY_MIN_MS,
        8 * MARKET_CLOSED_RETRY_MIN_MS,
        MARKET_CLOSED_RETRY_MAX_MS,
        MARKET_CLOSED_RETRY_MAX_MS,
      ])
    })

    it('§3.4 gives up after 24 h of refusals and holds nothing', async () => {
      const { bot, handed, delays, gaveUp, blocked } = queueBot()
      bot.noteBalanceRefusal(refused())
      await bot.flushMarketClosed(afterBackOff())
      for (const v of bot.marketClosedAttempts.values()) {
        v.firstAt = Date.now() - BALANCE_REFUSAL_GIVE_UP_MS
      }
      bot.noteBalanceRefusal(refused({ clientOrderId: 'D-RO-last' }))
      expect(gaveUp).to.have.length(1)
      expect(gaveUp[0].clientOrderId).to.equal('D-RO-last')
      // giving up clears the deal's refused-order block (spec 396)
      expect(blocked).to.have.length(1)
      expect(blocked[0].order.clientOrderId).to.equal('D-RO-last')
      expect(blocked[0].reason).to.equal(null)
      expect(delays).to.have.length(1)
      await bot.flushMarketClosed(afterBackOff())
      expect(handed).to.have.length(1)
      expect(bot.marketClosedAttempts.size).to.equal(0)
    })

    it('§3.5 tells the user once per pair per spell', async () => {
      const { bot, notices } = queueBot()
      bot.noteBalanceRefusal(refused())
      bot.noteBalanceRefusal(refused({ clientOrderId: 'D-RO-again' }))
      bot.noteBalanceRefusal(
        refused({ ladderLevel: 21, origPrice: '45.36', price: '45.36' }),
      )
      await settle()
      expect(notices).to.have.length(1)
      expect(notices[0]).to.contain(SYMBOL)
      expect(notices[0]).to.contain('insufficient balance')
    })

    it('§3.6 only automatic limit DCA and combo grid orders', () => {
      const { bot, delays } = queueBot()
      bot.noteBalanceRefusal(refused({ type: 'MARKET' }))
      bot.noteBalanceRefusal(
        refused({ typeOrder: TypeOrderEnum.dealGrid, type: 'MARKET' }),
      )
      bot.noteBalanceRefusal(refused({ typeOrder: TypeOrderEnum.dealStart }))
      expect(delays).to.have.length(0)
      const other = queueBot({ replaces: false })
      other.bot.noteBalanceRefusal(refused())
      expect(other.delays).to.have.length(0)
    })

    // Spec 396: a combo grid level refused for balance was never placed
    // again, while spec 246 §4.6 held the bot in `error` until it was, so the
    // bot stayed red after the user added funds.
    const gridRefused = (over: Record<string, unknown> = {}) =>
      refused({
        clientOrderId: 'CMB-GR-refused',
        typeOrder: TypeOrderEnum.dealGrid,
        minigridId: 'mg-1',
        ladderLevel: undefined,
        price: '108.37',
        origPrice: '108.37',
        origQty: '0.0922',
        ...over,
      })

    it('spec 396: a combo grid level is held and placed again', async () => {
      const { bot, handed, delays, notices } = queueBot({
        status: BotStatusEnum.error,
      })
      bot.noteBalanceRefusal(gridRefused())
      expect(delays).to.deep.equal([MARKET_CLOSED_RETRY_MIN_MS])
      await settle()
      expect(notices).to.have.length(1)
      expect(notices[0]).to.contain('grid order')
      expect(notices[0]).to.not.contain('24 hours')
      await bot.flushMarketClosed(afterBackOff())
      expect(handed).to.have.length(1)
      expect(handed[0].typeOrder).to.equal(TypeOrderEnum.dealGrid)
      expect(handed[0].origPrice).to.equal('108.37')
    })

    it('spec 396: a combo grid level is never given up', async () => {
      const { bot, handed, gaveUp } = queueBot()
      bot.noteBalanceRefusal(gridRefused())
      for (const v of bot.marketClosedAttempts.values()) {
        v.firstAt = Date.now() - 2 * BALANCE_REFUSAL_GIVE_UP_MS
      }
      bot.noteBalanceRefusal(gridRefused({ clientOrderId: 'CMB-GR-later' }))
      expect(gaveUp).to.have.length(0)
      await bot.flushMarketClosed(afterBackOff())
      expect(handed).to.have.length(1)
      expect(handed[0].clientOrderId).to.equal('CMB-GR-later')
    })

    it('the closed-market retry keeps its own notice', async () => {
      const { bot, notices, delays } = queueBot()
      bot.noteMarketClosedRefusal(refused())
      await settle()
      expect(delays).to.deep.equal([MARKET_CLOSED_RETRY_MIN_MS])
      expect(notices[0]).to.contain('market for XAGUSDT is closed')
    })
  })

  describe('dcaHelper hooks', () => {
    let Helper: any
    before(function () {
      this.timeout(180000)
      class FakeBase {
        math = new MathHelper()
        botId = 'bot'
        combo = false
        data: any = { exchange: ExchangeEnum.bitgetUsdm, settings: {} }
        constructor(..._a: any[]) {}
      }
      Helper = createRequire(__filename)('../dcaHelper').default(
        FakeBase as any,
      )
    })

    const buildBot = (
      opts: { currentOrders?: any[]; combo?: boolean; missed?: any[] } = {},
    ) => {
      class TestBot extends Helper {
        placed: any[] = []
        saved: any[] = []
        notices: string[] = []
        combo = opts.combo ?? false
        full = {
          deal: {
            _id: DEAL_ID,
            status: 'open',
            symbol: { symbol: SYMBOL, baseAsset: 'XAG', quoteAsset: 'USDT' },
            missedLevels: opts.missed ?? [
              { level: 17, price: 53.19, qty: 9.92 },
            ],
          },
          initialOrders: [],
          currentOrders: opts.currentOrders ?? [level20, level21],
          previousOrders: [],
          closeBySl: false,
          closeByTp: false,
          notCheckSl: false,
        }
        getDeal(id: string) {
          return id === DEAL_ID ? this.full : undefined
        }
        getOrdersByStatusAndDealId() {
          return []
        }
        dealBookRebuildInFlight() {
          return false
        }
        getOrderId(prefix: string) {
          return `${prefix}-fresh`
        }
        async placeOrders(...a: any[]) {
          this.placed.push(a)
        }
        saveDeal(_d: any, update: any) {
          this.saved.push(update)
        }
        async postUserNotice(m: string) {
          this.notices.push(m)
        }
        handleLog() {}
        handleDebug() {}
        handleWarn() {}
      }
      return new TestBot() as any
    }

    it('§3.1 places the level back as a limit at its own price', async () => {
      const bot = buildBot()
      expect(await bot.replaceVenueCanceled(refused())).to.equal(true)
      const order = bot.placed[0][3].new[0]
      expect(order).to.include({
        price: 47.61,
        qty: 21.86,
        type: TypeOrderEnum.dealRegular,
        newClientOrderId: 'D-RO-fresh',
      })
    })

    it('§4 two passed levels are both sent in one pass, each at its own price', async () => {
      const bot = buildBot()
      const proto = MainBot.prototype as any
      bot.replaceVenueCanceledBatch = proto.replaceVenueCanceledBatch.bind(bot)
      const placed = await bot.replaceVenueCanceledBatch('bot', [
        refused(),
        refused({
          clientOrderId: 'D-RO-level-21',
          ladderLevel: 21,
          price: '45.36',
          origPrice: '45.36',
          origQty: '24.94',
        }),
      ])
      expect(placed).to.equal(2)
      expect(bot.placed.map((p: any) => p[3].new[0].price)).to.deep.equal([
        47.61, 45.36,
      ])
    })

    it('§3.4 a given-up DCA level is recorded as skipped', async () => {
      const bot = buildBot()
      await bot.giveUpBalanceRefusedLevel(refused())
      expect(bot.saved).to.deep.equal([
        {
          missedLevels: [
            { level: 17, price: 53.19, qty: 9.92 },
            { level: 20, price: 47.61, qty: 21.86 },
          ],
        },
      ])
      expect(bot.full.deal.missedLevels).to.have.length(2)
      expect(bot.notices[0]).to.contain('skipped DCA levels')
    })

    it('§3.4 a Combo deal is told, not recorded', async () => {
      const bot = buildBot({ combo: true })
      await bot.giveUpBalanceRefusedLevel(refused())
      expect(bot.saved).to.have.length(0)
      expect(bot.notices[0]).to.contain('next time')
    })

    it('§3.4 nothing when the ladder no longer wants the level', async () => {
      const bot = buildBot({ currentOrders: [level21] })
      await bot.giveUpBalanceRefusedLevel(refused())
      expect(bot.saved).to.have.length(0)
      expect(bot.notices).to.have.length(0)
    })
  })
})
