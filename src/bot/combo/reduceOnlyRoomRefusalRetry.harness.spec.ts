process.env.NODE_ENV = 'testing'

/**
 * Spec 450: a combo grid level refused because the position has no
 * reduce-only room left.
 *
 * Bybit sizes a reduce-only order against the position minus the reduce-only
 * orders already resting on it. Once other orders on the same position use
 * that room, it refuses the next one with `orderQty will be truncated to
 * zero.`. The position is not flat; once room comes back the same level goes
 * through. Ids and pairs are synthetic.
 *
 * Covers the refusal predicate, the `MainBot` retry queue (borrowed off its
 * prototype) and the real `sendOrderToExchange` write-off.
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
import { futuresPosition, getErrorSubType } from '../utils'
import {
  MARKET_CLOSED_RETRY_MAX_MS,
  MARKET_CLOSED_RETRY_MIN_MS,
  isReduceOnlyRoomRefusal,
} from '../marketClosedRetry'

const afterBackOff = () => Date.now() + MARKET_CLOSED_RETRY_MAX_MS

const NO_ROOM = 'orderQty will be truncated to zero.'
const FLAT = 'current position is zero, cannot fix reduce-only order qty'

const gridOrder = (over: Record<string, unknown> = {}): any => ({
  clientOrderId: 'CMB-GR-level-1',
  symbol: 'XYZUSD',
  dealId: 'deal-a',
  botId: 'bot',
  typeOrder: TypeOrderEnum.dealGrid,
  status: 'NEW',
  type: 'LIMIT',
  side: 'BUY',
  origQty: '0.0000237',
  executedQty: '0',
  price: '42199.4',
  origPrice: '42199.4',
  reduceOnly: true,
  ...over,
})

const settle = () => new Promise((r) => setImmediate(r))

describe('combo grid level refused for lack of reduce-only room (spec 450)', () => {
  describe('§4.1 which refusals are a lack of reduce-only room', () => {
    it("Bybit's truncated-to-zero refusal, filed as Futures position", () => {
      expect(isReduceOnlyRoomRefusal(NO_ROOM)).to.equal(true)
      expect(isReduceOnlyRoomRefusal(`bybitInverse: ${NO_ROOM}`)).to.equal(
        true,
      )
      expect(getErrorSubType(NO_ROOM)).to.equal(futuresPosition)
    })
    it('§1.2 not a flat position or anything else', () => {
      expect(isReduceOnlyRoomRefusal(FLAT)).to.equal(false)
      expect(isReduceOnlyRoomRefusal('Leverage cannot exceed 10')).to.equal(
        false,
      )
      expect(isReduceOnlyRoomRefusal(undefined)).to.equal(false)
      expect(isReduceOnlyRoomRefusal('')).to.equal(false)
    })
  })

  describe('§1.1 MainBot retry queue', () => {
    const queueBot = () => {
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
        replacesVenueCancel: (o: any) =>
          o.typeOrder === TypeOrderEnum.dealGrid && !!o.dealId,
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
        'noteReduceOnlyRoomRefusal',
        'flushMarketClosed',
        'replaceVenueCanceledBatch',
        'mayPlaceBack',
      ]) {
        bot[m] = proto[m].bind(bot)
      }
      return { bot, handed, notices, delays }
    }

    it('§1.1.1 keeps the level and places it again on the retry pass', async () => {
      const { bot, handed, delays } = queueBot()
      expect(bot.noteReduceOnlyRoomRefusal(gridOrder())).to.equal(true)
      expect(delays).to.deep.equal([MARKET_CLOSED_RETRY_MIN_MS])
      expect(bot.logs[0]).to.contain('reduce-only room')
      await bot.flushMarketClosed(afterBackOff())
      expect(handed).to.have.length(1)
      expect(handed[0].price).to.equal('42199.4')
    })

    it('§1.1.1 backs off while the room stays taken', () => {
      const { bot, delays } = queueBot()
      bot.noteReduceOnlyRoomRefusal(gridOrder())
      bot.noteReduceOnlyRoomRefusal(gridOrder({ clientOrderId: 'CMB-GR-r1' }))
      bot.noteReduceOnlyRoomRefusal(gridOrder({ clientOrderId: 'CMB-GR-r2' }))
      expect(delays).to.deep.equal([
        MARKET_CLOSED_RETRY_MIN_MS,
        2 * MARKET_CLOSED_RETRY_MIN_MS,
        4 * MARKET_CLOSED_RETRY_MIN_MS,
      ])
    })

    it('§1.1.2 tells the user once per pair per spell, as Futures position', async () => {
      const { bot, notices } = queueBot()
      bot.noteReduceOnlyRoomRefusal(gridOrder())
      bot.noteReduceOnlyRoomRefusal(
        gridOrder({ price: '42100', origPrice: '42100' }),
      )
      await settle()
      expect(notices).to.have.length(1)
      expect(notices[0].message).to.contain('XYZUSD')
      expect(notices[0].message).to.contain('reduce-only')
      expect(notices[0].message).to.contain('automatically')
      expect(notices[0].subType).to.equal(futuresPosition)
    })
  })
})

/**
 * §1.1 at the write-off itself: the REAL `sendOrderToExchange` off the MainBot
 * prototype (harness shape from `postOnlyRefusalRetry.harness.spec.ts`), the
 * venue refusing the reduce-only grid level.
 */
describe('write-off of a reduce-only room refusal (spec 450 §1.1)', () => {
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

  const makeMainBot = (reason: string) => {
    const bot: any = Object.create(MainBot.prototype)
    const held: { kind: string; id: string }[] = []
    const dbUpdates: any[] = []
    const reported: { setEvent: boolean }[] = []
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
      reported,
      notEnoughBalanceThreshold: 10,
      notEnoughBalanceLogPrefix: 'NOB |',
      data: {
        exchange: ExchangeEnum.bybitCoinm,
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
      handleOrderErrors: (
        _e: unknown,
        _o: unknown,
        _m: string,
        _s?: string,
        _setError = true,
        _sendError = true,
        setEvent = true,
      ) => {
        reported.push({ setEvent })
      },
      updateData: () => undefined,
      updateNotEnoughBalanceErrors: async () => undefined,
      emit: () => undefined,
      setOrdersToRedis: () => undefined,
      setOrderByStatus: () => undefined,
      removeOrderByStatus: () => undefined,
      setOrderByDeal: () => undefined,
      removeOrderByDeal: () => undefined,
      markDealStartBlocked: async () => undefined,
      closeRefusedOnFlatPosition: async () => false,
      needToSendOrder: () => true,
      isComplianceGateable: () => false,
      getErrorSubType: (r: string) => getErrorSubType(r),
      convertOrderExecutedQty: async (o: any) => o.executedQty,
      getUserFee: async () => ({ maker: 0.0002, taker: 0.00055 }),
      getExchangeInfo: async () => ({
        priceAssetPrecision: 1,
        baseAsset: { maxMarketAmount: 1e12, precision: 8 },
        quoteAsset: { minAmount: 1, precision: 2 },
      }),
      noteReduceOnlyRoomRefusal: (o: any) =>
        held.push({ kind: 'reduceOnlyRoom', id: o.clientOrderId }) > 0,
      notePostOnlyRefusal: (o: any) =>
        held.push({ kind: 'postOnly', id: o.clientOrderId }) > 0,
      noteMarketClosedRefusal: (o: any) =>
        held.push({ kind: 'marketClosed', id: o.clientOrderId }) > 0,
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

  const order = (over: Record<string, unknown> = {}) => ({
    ...gridOrder(over),
    baseAsset: 'XYZ',
    quoteAsset: 'USD',
    orderId: '-1',
    exchange: ExchangeEnum.bybitCoinm,
  })

  it('holds the refused level for retry instead of only writing it off', async () => {
    store.clear()
    const bot = makeMainBot(NO_ROOM)
    await bot.sendOrderToExchange(order())
    expect(
      bot.dbUpdates.some(
        (u: any) =>
          u.filter.clientOrderId === 'CMB-GR-level-1' &&
          u.update.status === 'CANCELED',
      ),
      'the refused id is still written off',
    ).to.equal(true)
    expect(bot.held).to.deep.equal([
      { kind: 'reduceOnlyRoom', id: 'CMB-GR-level-1' },
    ])
  })

  it('§1.1.3 a held level raises no bot event per refusal', async () => {
    store.clear()
    const bot = makeMainBot(NO_ROOM)
    await bot.sendOrderToExchange(order())
    expect(bot.reported.length).to.be.greaterThan(0)
    expect(bot.reported.every((r: any) => r.setEvent === false)).to.equal(
      true,
    )
  })

  it('§1.2 a flat-position refusal is left to its own handling', async () => {
    store.clear()
    const bot = makeMainBot(FLAT)
    await bot.sendOrderToExchange(order())
    expect(bot.held).to.deep.equal([])
  })

  it('§1.2 a non-reduce-only or non-grid order is only written off', async () => {
    store.clear()
    const open = makeMainBot(NO_ROOM)
    await open.sendOrderToExchange(order({ reduceOnly: false }))
    expect(open.held).to.deep.equal([])
    store.clear()
    const tp = makeMainBot(NO_ROOM)
    await tp.sendOrderToExchange(
      order({ typeOrder: TypeOrderEnum.dealTP, clientOrderId: 'CMB-TP-1' }),
    )
    expect(tp.held).to.deep.equal([])
  })
})
