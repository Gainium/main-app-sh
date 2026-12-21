process.env.NODE_ENV = 'testing'

/**
 * Spec 434 amendment (2026-12-21): a spot combo grid short of its coin was
 * re-sent hourly for two weeks and never given up.
 *
 * 1. On Bybit / KuCoin / Coinbase a balance refusal is re-asked once in-call.
 *    The cooldown the venue's refusal had just armed answered that retry, so
 *    the venue's refusal was taken for a local one: no refusal row, and the
 *    give-up clock never counted it.
 * 2. The cooldown answers every other held level of the same pair and side
 *    without asking the venue, and those answers were never counted either:
 *    only the one level that probed the venue in a window aged, so the levels
 *    were given up one a day, each with its own notice.
 *
 * Drives the real `sendOrderToExchange` off the prototype, as
 * `strandedLocalRefusal.spec.ts` does.
 */
import { describe, it, afterEach } from 'mocha'
import { expect } from 'chai'
import { StatusEnum, ExchangeEnum, BotMarginTypeEnum } from '../../types'
import MainBot from './main'
import { RetryBackoff } from './retryBackoff'
import { RefusalGiveUp } from './refusalGiveUp'
import { MathHelper } from '../utils/math'

type Row = Record<string, any>
const VENUE_REASON = 'Insufficient balance. ErrCode: 170131'
const NEB_ID = 'BTCUSDC-SELL'

const makeOrdersDb = () => {
  const rows = new Map<string, Row>()
  const matches = (row: Row, filter: Row): boolean =>
    Object.entries(filter).every(([k, v]) =>
      v && typeof v === 'object' && '$ne' in v
        ? row[k] !== (v as Row).$ne
        : k === '$and'
          ? (v as Row[]).every((s) => matches(row, s))
          : row[k] === v,
    )
  return {
    rows,
    createData: async (doc: Row) => {
      rows.set(doc.clientOrderId, { ...doc })
      return { status: StatusEnum.ok, reason: null, data: { result: doc } }
    },
    updateData: async (filter: Row, update: Row) => {
      const { $unset, ...set } = update
      for (const [key, row] of rows) {
        if (!matches(row, filter)) continue
        const next = { ...row, ...set }
        for (const k of Object.keys($unset ?? {})) delete next[k]
        rows.set(key, next)
      }
      return { status: StatusEnum.ok, reason: null, data: { result: null } }
    },
    deleteManyData: async (filter: Row) => {
      for (const [key, row] of [...rows]) {
        if (matches(row, filter)) rows.delete(key)
      }
      return { status: StatusEnum.ok, reason: null, data: null }
    },
  }
}

const makeOrder = (id: string, price: string) => ({
  clientOrderId: id,
  symbol: 'BTCUSDC',
  side: 'SELL',
  type: 'LIMIT',
  status: 'NEW',
  orderId: '-1',
  origQty: '0.000479',
  price,
  origPrice: price,
  exchange: ExchangeEnum.bybit,
  typeOrder: 'dealGrid',
  dealId: '69e8e9b0e7ceef4e317f4f81',
  reduceOnly: false,
  positionSide: undefined,
})

const makeBot = (opts: { tripped: boolean }) => {
  const ordersDb = makeOrdersDb()
  const bot: any = Object.create(MainBot.prototype)
  const venueCalls: any[] = []
  const counted: { id: string; reason: string }[] = []
  Object.assign(bot, {
    botId: '69d516be694fbaced8a94b79',
    userId: 'u1',
    orders: new Map(),
    ordersKeys: new Set(),
    canceledMap: new Map(),
    unknownOrderInFlight: new Map(),
    math: new MathHelper(),
    ordersDb,
    venueCalls,
    counted,
    data: {
      exchange: ExchangeEnum.bybit,
      exchangeUUID: '',
      paperContext: false,
      settings: { leverage: 1, marginType: BotMarginTypeEnum.cross },
      flags: [],
      // The cooldown is armed on this pair and side (a venue refusal earlier).
      notEnoughBalance: opts.tripped
        ? { thresholdPassed: true, orders: { [NEB_ID]: 10 } }
        : undefined,
    },
    exchange: {
      openOrder: async (req: any) => {
        venueCalls.push(req)
        return { status: StatusEnum.notok, reason: VENUE_REASON, data: null }
      },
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
    sharedStream: { addOrder: () => undefined, removeOrder: () => undefined },
    botEventDb: { createData: async () => ({ status: StatusEnum.ok }) },
    startMethod: () => 'id',
    endMethod: () => undefined,
    handleLog: () => undefined,
    handleWarn: () => undefined,
    handleDebug: () => undefined,
    handleErrors: () => undefined,
    handleOrderErrors: () => undefined,
    emit: () => undefined,
    setOrdersToRedis: () => undefined,
    setOrderByStatus: () => undefined,
    removeOrderByStatus: () => undefined,
    setOrderByDeal: () => undefined,
    removeOrderByDeal: () => undefined,
    markDealStartBlocked: async () => undefined,
    markDealOrderBlocked: async () => undefined,
    needToSendOrder: () => true,
    isComplianceGateable: () => false,
    isErrorNotEnoughBalance: (r: string) => /balance/i.test(`${r}`),
    getErrorSubType: () => 'Not enough balance',
    getNotEnoughOrdersIdByOrder: () => NEB_ID,
    notEnoughBalanceThreshold: 10,
    notEnoughBalanceLogPrefix: "[NEB]",
    discardStaleNotEnoughBalanceKeys: () => false,
    noteRefusedRequired: () => undefined,
    requiredForOrder: () => 0.000479,
    getAssetBalanceAndRequiredByOrder: async () => ({
      asset: 'BTC',
      balance: { free: 0.00044, locked: 0.00364 },
      required: 0.000479,
    }),
    spendableForNotEnoughBalance: async (_a: string, free: number) => free,
    clearsRefusedConstraint: () => false,
    // The rest of spec 271's hold is not under test here.
    resumeBalanceRefusalSpell: async () => undefined,
    noteBalanceRefusal: () => undefined,
    persistBalanceRefusalSpell: async () => undefined,
    noteRefusalForGiveUp: async (o: any, reason: string) => {
      counted.push({ id: o.clientOrderId, reason })
      return false
    },
    convertOrderExecutedQty: async (o: any) => o.executedQty,
    getUserFee: async () => ({ maker: 0.001, taker: 0.001 }),
    getExchangeInfo: async () => ({
      priceAssetPrecision: 2,
      baseAsset: { maxMarketAmount: 1e12, precision: 6 },
      quoteAsset: { minAmount: 1, precision: 2 },
    }),
  })
  for (const [name, value] of Object.entries({
    isBitget: false,
    futures: false,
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

const originalCheck = RetryBackoff.prototype.check
const originalRecord = RetryBackoff.prototype.record
const originalDecide = RefusalGiveUp.decide

/** The balance cooldown suppresses once the venue has refused in this test. */
const cooldownAfterVenue = (bot: any, alwaysOn = false) => {
  RetryBackoff.prototype.check = async function (parts: string[]) {
    const on =
      parts[1] === NEB_ID && (alwaysOn || bot.venueCalls.length > 0)
    return {
      suppressed: on,
      until: on ? Date.now() + 3_600_000 : 0,
      attempt: on ? 3 : 0,
    } as any
  }
  RetryBackoff.prototype.record = async function () {
    return {} as any
  }
}

describe('spec 434 amendment: balance refusals answered by the cooldown are counted', () => {
  afterEach(() => {
    RetryBackoff.prototype.check = originalCheck
    RetryBackoff.prototype.record = originalRecord
    RefusalGiveUp.decide = originalDecide
  })

  it("a Bybit retry answered by the cooldown keeps the venue's refusal: written off and counted", async () => {
    RefusalGiveUp.decide = (async () => ({ send: true, spell: null })) as any
    // The counter is tripped; the window opens on the venue's refusal.
    const bot = makeBot({ tripped: true })
    const order = makeOrder('CMB-GR-A', '82077')
    RetryBackoff.prototype.check = (async function (parts: string[]) {
      // Window open only after the venue's refusal: the first send probes.
      const on = parts[1] === NEB_ID && bot.venueCalls.length > 0
      return { suppressed: on, until: Date.now() + 3_600_000, attempt: 1 }
    }) as any

    await bot.sendOrderToExchange(order)

    expect(bot.venueCalls, 'the venue was asked once').to.have.length(1)
    const row = bot.ordersDb.rows.get('CMB-GR-A')
    expect(row, 'a venue-refused order keeps its row').to.not.equal(undefined)
    expect(row.status).to.equal('CANCELED')
    expect(row.refusal?.reason).to.equal(VENUE_REASON)
    expect(bot.counted).to.deep.equal([
      { id: 'CMB-GR-A', reason: VENUE_REASON },
    ])
    expect(bot.venueBalanceRefusals?.size ?? 0).to.equal(0)
  })

  it('a held level the cooldown answers without the venue is counted too', async () => {
    RefusalGiveUp.decide = (async () => ({ send: true, spell: null })) as any
    const bot = makeBot({ tripped: true })
    cooldownAfterVenue(bot, true)

    await bot.sendOrderToExchange(makeOrder('CMB-GR-B', '82873.9'))

    expect(bot.venueCalls, 'the venue was not asked').to.have.length(0)
    expect(
      bot.ordersDb.rows.get('CMB-GR-B'),
      'a locally answered order leaves no row',
    ).to.equal(undefined)
    expect(bot.counted.map((c: any) => c.id)).to.deep.equal(['CMB-GR-B'])
  })

  it('a close the cooldown answers is not counted (one identity per deal, counted on its probes)', async () => {
    RefusalGiveUp.decide = (async () => ({ send: true, spell: null })) as any
    const bot = makeBot({ tripped: true })
    cooldownAfterVenue(bot, true)

    await bot.sendOrderToExchange({
      ...makeOrder('CMB-TP-C', '90000'),
      typeOrder: 'dealTP',
    })

    expect(bot.venueCalls).to.have.length(0)
    expect(bot.counted).to.deep.equal([])
  })
})
