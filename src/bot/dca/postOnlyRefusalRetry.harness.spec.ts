process.env.NODE_ENV = 'testing'

/**
 * Spec 407: a DCA / combo order refused while the venue accepts post-only
 * orders only.
 *
 * Kraken Futures switches a market to post-only for a while (after
 * maintenance, in fast markets) and then refuses every order that is not
 * post-only with the bare status `marketIsPostOnly`. The connector passes the
 * status on as the refusal reason. The refusal is about the market, not the
 * order: once the market is back to normal the same order goes through. Ids
 * and pairs are synthetic.
 *
 * Covers the refusal predicate and the `MainBot` retry queue (borrowed off its
 * prototype): held by level and retried on the closed-market back-off, one
 * notice per pair per spell, only for order types the engine places back, and
 * the closed-market notice unchanged.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before, after } from 'mocha'
import { expect } from 'chai'
import {
  BotMarginTypeEnum,
  BotStatusEnum,
  ExchangeEnum,
  StatusEnum,
  TypeOrderEnum,
} from '../../../types'
import MainBot from '../main'
import RedisClient from '../../db/redis'
import { MathHelper } from '../../utils/math'
import { getErrorSubType, marketClosed, orderProcessing } from '../utils'
import {
  MARKET_CLOSED_RETRY_MAX_MS,
  MARKET_CLOSED_RETRY_MIN_MS,
  isVenuePostOnlyRefusal,
} from '../marketClosedRetry'

const afterBackOff = () => Date.now() + MARKET_CLOSED_RETRY_MAX_MS

const POST_ONLY = 'marketIsPostOnly'

const dcaOrder = (over: Record<string, unknown> = {}): any => ({
  clientOrderId: 'D-PO-level-3',
  symbol: 'PF_XYZUSD',
  dealId: 'deal-a',
  botId: 'bot',
  typeOrder: TypeOrderEnum.dealRegular,
  dcaLevel: 3,
  status: 'NEW',
  type: 'LIMIT',
  side: 'BUY',
  origQty: '12',
  executedQty: '0',
  price: '0.4123',
  origPrice: '0.4123',
  ...over,
})

const settle = () => new Promise((r) => setImmediate(r))

describe('refused order while the venue is post-only (spec 407)', () => {
  describe('§3.1 which refusals are a post-only spell', () => {
    it("Kraken Futures' marketIsPostOnly status", () => {
      expect(isVenuePostOnlyRefusal(POST_ONLY)).to.equal(true)
      expect(isVenuePostOnlyRefusal(` ${POST_ONLY} `)).to.equal(true)
    })
    it('not an order-specific refusal or nothing', () => {
      // `postWouldExecute` is a post-only order that would cross: about the
      // order, not the market.
      expect(isVenuePostOnlyRefusal('postWouldExecute')).to.equal(false)
      expect(isVenuePostOnlyRefusal('insufficientAvailableFunds')).to.equal(
        false,
      )
      expect(isVenuePostOnlyRefusal(undefined)).to.equal(false)
      expect(isVenuePostOnlyRefusal('')).to.equal(false)
    })
  })

  describe('§3.2 MainBot retry queue', () => {
    const queueBot = (opts: { replaces?: boolean } = {}) => {
      const handed: any[] = []
      const notices: { message: string; subType?: string }[] = []
      const delays: number[] = []
      const bot: any = {
        botId: 'bot',
        data: { status: BotStatusEnum.open },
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
        async postUserNotice(
          message: string,
          _symbol: string,
          _type: string,
          _title: string,
          subType?: string,
        ) {
          notices.push({ message, subType })
        },
        scheduleMarketClosedRetry(_b: string, delay: number) {
          delays.push(delay)
        },
      }
      const proto = MainBot.prototype as any
      for (const m of [
        'holdRefusedForRetry',
        'noticeOncePerSpell',
        'noteMarketClosedRefusal',
        'notePostOnlyRefusal',
        'flushMarketClosed',
        'replaceVenueCanceledBatch',
        'mayPlaceBack',
      ]) {
        bot[m] = proto[m].bind(bot)
      }
      return { bot, handed, notices, delays }
    }

    it('keeps the order and places it again on the retry pass', async () => {
      const { bot, handed, delays } = queueBot()
      bot.notePostOnlyRefusal(dcaOrder())
      expect(delays).to.deep.equal([MARKET_CLOSED_RETRY_MIN_MS])
      expect(bot.logs[0]).to.contain('post-only')
      await bot.flushMarketClosed(afterBackOff())
      expect(handed).to.have.length(1)
      expect(handed[0].clientOrderId).to.equal('D-PO-level-3')
    })

    it('backs off while the market stays post-only', () => {
      const { bot, delays } = queueBot()
      bot.notePostOnlyRefusal(dcaOrder())
      bot.notePostOnlyRefusal(dcaOrder({ clientOrderId: 'D-PO-retry-1' }))
      bot.notePostOnlyRefusal(dcaOrder({ clientOrderId: 'D-PO-retry-2' }))
      expect(delays).to.deep.equal([
        MARKET_CLOSED_RETRY_MIN_MS,
        2 * MARKET_CLOSED_RETRY_MIN_MS,
        4 * MARKET_CLOSED_RETRY_MIN_MS,
      ])
    })

    it('§3.3 tells the user once per pair per spell, as Order processing', async () => {
      const { bot, notices } = queueBot()
      bot.notePostOnlyRefusal(dcaOrder())
      bot.notePostOnlyRefusal(dcaOrder({ dcaLevel: 4, origPrice: '0.40' }))
      bot.notePostOnlyRefusal(
        dcaOrder({ symbol: 'PF_ABCUSD', dealId: 'deal-b' }),
      )
      await settle()
      expect(notices).to.have.length(2)
      expect(notices[0].message).to.contain('PF_XYZUSD')
      expect(notices[0].message).to.contain('post-only')
      expect(notices[0].subType).to.equal(orderProcessing)
      expect(notices[1].message).to.contain('PF_ABCUSD')
    })

    it('§3.3 a closed-market notice on the same pair is still its own', async () => {
      const { bot, notices } = queueBot()
      bot.notePostOnlyRefusal(dcaOrder())
      bot.noteMarketClosedRefusal(dcaOrder({ dcaLevel: 4, origPrice: '0.40' }))
      await settle()
      expect(notices).to.have.length(2)
      expect(notices[1].message).to.contain('closed')
      expect(notices[1].subType).to.equal(marketClosed)
    })

    it('§3.4 skips an order type the engine does not place back', async () => {
      const { bot, handed, notices } = queueBot({ replaces: false })
      bot.notePostOnlyRefusal(dcaOrder({ typeOrder: TypeOrderEnum.dealTP }))
      await bot.flushMarketClosed(afterBackOff())
      await settle()
      expect(handed).to.have.length(0)
      expect(notices).to.have.length(0)
    })
  })
})

/**
 * §3.2 at the write-off itself: the REAL `sendOrderToExchange` off the MainBot
 * prototype (harness shape from `writtenOffLevelId.harness.spec.ts`), the
 * venue answering `marketIsPostOnly`. The prod classifier files the status
 * under Order processing, so the stub does the same.
 */
describe('write-off of a post-only refusal (spec 407 §3.2)', () => {
  const store = new Map<string, string>()
  const fakeRedis = {
    get: async (k: string) => store.get(k) ?? null,
    set: async (k: string, v: string) => {
      store.set(k, v)
    },
    del: async (k: string) => {
      store.delete(k)
    },
  }
  const originalGetInstance = RedisClient.getInstance
  before(() => {
    ;(RedisClient as any).getInstance = async () => fakeRedis
  })
  after(() => {
    ;(RedisClient as any).getInstance = originalGetInstance
  })

  const makeMainBot = (reason: string, subType: string | null) => {
    const bot: any = Object.create(MainBot.prototype)
    const held: { kind: string; id: string }[] = []
    const dbUpdates: any[] = []
    Object.assign(bot, {
      botId: 'bot',
      userId: 'user',
      orders: new Map(),
      ordersKeys: new Set(),
      canceledMap: new Map(),
      unknownOrderInFlight: new Map(),
      math: new MathHelper(),
      held,
      dbUpdates,
      notEnoughBalanceThreshold: 10,
      notEnoughBalanceLogPrefix: 'NOB |',
      data: {
        exchange: ExchangeEnum.krakenUsdm,
        exchangeUUID: '',
        paperContext: false,
        status: BotStatusEnum.open,
        settings: { leverage: 1, marginType: BotMarginTypeEnum.cross },
        flags: [],
        notEnoughBalance: { orders: {} },
      },
      exchange: {
        openOrder: async () => ({
          status: StatusEnum.notok,
          reason,
          data: null,
        }),
        getOrder: async () => ({
          status: StatusEnum.notok,
          reason: 'Order not found',
          data: null,
        }),
        returnBad: () => (e: Error) => ({
          status: StatusEnum.notok,
          reason: e.message,
          data: null,
        }),
      },
      ordersDb: {
        createData: async () => ({ status: StatusEnum.ok }),
        updateData: async (filter: any, update: any) => {
          dbUpdates.push({ filter, update })
          return { status: StatusEnum.ok }
        },
        deleteManyData: async () => ({ status: StatusEnum.ok }),
      },
      sharedStream: { addOrder: () => undefined, removeOrder: () => undefined },
      botEventDb: { createData: async () => ({ status: StatusEnum.ok }) },
      startMethod: () => 'id',
      endMethod: () => undefined,
      handleLog: () => undefined,
      handleWarn: () => undefined,
      handleDebug: () => undefined,
      handleErrors: () => undefined,
      handleOrderErrors: () => undefined,
      updateData: () => undefined,
      updateNotEnoughBalanceErrors: async () => undefined,
      emit: () => undefined,
      setOrdersToRedis: () => undefined,
      setOrderByStatus: () => undefined,
      removeOrderByStatus: () => undefined,
      setOrderByDeal: () => undefined,
      removeOrderByDeal: () => undefined,
      markDealStartBlocked: async () => undefined,
      needToSendOrder: () => true,
      isComplianceGateable: () => false,
      getErrorSubType: () => subType,
      convertOrderExecutedQty: async (o: any) => o.executedQty,
      getUserFee: async () => ({ maker: 0.0002, taker: 0.0005 }),
      getExchangeInfo: async () => ({
        priceAssetPrecision: 4,
        baseAsset: { maxMarketAmount: 1e12, precision: 0 },
        quoteAsset: { minAmount: 1, precision: 2 },
      }),
      notePostOnlyRefusal: (o: any) =>
        held.push({ kind: 'postOnly', id: o.clientOrderId }),
      noteMarketClosedRefusal: (o: any) =>
        held.push({ kind: 'marketClosed', id: o.clientOrderId }),
      noteOutOfBandRefusal: async (o: any) =>
        held.push({ kind: 'outOfBand', id: o.clientOrderId }),
    })
    for (const [name, value] of Object.entries({
      isBitget: false,
      futures: true,
      coinm: false,
      sizedInContracts: false,
      isRealBinanceFutures: false,
      kucoinFutures: false,
      kucoinFullFutures: false,
      currentLeverage: 1,
      serviceRestart: false,
      secondRestart: false,
      ignoreErrors: false,
    })) {
      Object.defineProperty(bot, name, { value, configurable: true })
    }
    return bot
  }

  const order = () => ({
    ...dcaOrder(),
    baseAsset: 'XYZ',
    quoteAsset: 'USD',
    orderId: '-1',
    exchange: ExchangeEnum.krakenUsdm,
    reduceOnly: false,
  })

  it('holds the refused order for retry instead of only writing it off', async () => {
    store.clear()
    const bot = makeMainBot(POST_ONLY, orderProcessing)
    await bot.sendOrderToExchange(order())
    expect(
      bot.dbUpdates.some(
        (u: any) =>
          u.filter.clientOrderId === 'D-PO-level-3' &&
          u.update.status === 'CANCELED',
      ),
      'the refused id is still written off',
    ).to.equal(true)
    expect(bot.held).to.deep.equal([{ kind: 'postOnly', id: 'D-PO-level-3' }])
  })

  it('an order-specific Order processing refusal is still only written off', async () => {
    store.clear()
    const bot = makeMainBot('postWouldExecute', orderProcessing)
    await bot.sendOrderToExchange(order())
    expect(bot.held).to.deep.equal([])
  })

  // Spec 437: Kraken Futures also switches a market to cancel-only and then
  // refuses every new order with the bare status `marketIsCancelOnly`. Like
  // post-only, it is about the market, not the order.
  describe('a cancel-only refusal (spec 437)', () => {
    const CANCEL_ONLY = 'marketIsCancelOnly'

    it('§3.1 is classified as Market closed, not Uncategorized', () => {
      expect(getErrorSubType(CANCEL_ONLY)).to.equal(marketClosed)
      expect(getErrorSubType(`krakenUsdm: ${CANCEL_ONLY}`)).to.equal(
        marketClosed,
      )
    })

    it('§3.2 holds the refused order for the closed-market retry', async () => {
      store.clear()
      const bot = makeMainBot(CANCEL_ONLY, getErrorSubType(CANCEL_ONLY))
      await bot.sendOrderToExchange(order())
      expect(
        bot.dbUpdates.some(
          (u: any) =>
            u.filter.clientOrderId === 'D-PO-level-3' &&
            u.update.status === 'CANCELED',
        ),
        'the refused id is still written off',
      ).to.equal(true)
      expect(bot.held).to.deep.equal([
        { kind: 'marketClosed', id: 'D-PO-level-3' },
      ])
    })

    it('§3.1 the post-only status keeps its own classification', () => {
      expect(getErrorSubType(POST_ONLY)).to.not.equal(marketClosed)
    })
  })
})
