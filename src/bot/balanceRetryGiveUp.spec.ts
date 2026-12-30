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

describe('spec 595: an answer from the give-up gate is not a refusal by the exchange', () => {
  const HELD = `Not sent: the exchange has refused this order since 2026-12-01T11:00:00.000Z. ${VENUE_REASON}`
  const makeClose = (id: string) => ({
    ...makeOrder(id, '0.0257'),
    side: 'BUY',
    typeOrder: 'dealTP',
  })

  afterEach(() => {
    RetryBackoff.prototype.check = originalCheck
    RetryBackoff.prototype.record = originalRecord
    RefusalGiveUp.decide = originalDecide
  })

  it('§1.1 a held close is asked once, not retried, not counted and not recorded', async () => {
    let decided = 0
    let widened = 0
    RefusalGiveUp.decide = (async () => {
      decided++
      return { send: false, spell: {}, reason: HELD }
    }) as any
    const bot = makeBot({ tripped: true })
    // The cooldown is on for the in-call retry, as it is after a refusal.
    RetryBackoff.prototype.check = (async (parts: string[]) => ({
      suppressed: parts[1] === NEB_ID && decided > 0,
      until: Date.now() + 3_600_000,
      attempt: 3,
    })) as any
    RetryBackoff.prototype.record = (async () => {
      widened++
      return {}
    }) as any

    const answer = await bot.sendOrderToExchange(makeClose('D-TP-H'), true)

    expect(bot.venueCalls, 'the exchange was not asked').to.have.length(0)
    expect(decided, 'one gate answer, no in-call retry').to.equal(1)
    expect(bot.counted, 'our own answer is not a refusal').to.deep.equal([])
    expect(widened, 'the balance cooldown is not widened').to.equal(0)
    expect(bot.ordersDb.rows.get('D-TP-H')).to.equal(undefined)
    expect(`${answer}`).to.equal(HELD)
  })

  it("§1.2 a refused try whose retry the gate answered keeps the exchange's reason, counted once", async () => {
    const bot = makeBot({ tripped: false })
    // The first send is the allowed try; the gate holds everything after it.
    RefusalGiveUp.decide = (async () =>
      bot.venueCalls.length
        ? { send: false, spell: {}, reason: HELD }
        : { send: true, spell: {} }) as any
    RetryBackoff.prototype.check = (async () => ({
      suppressed: false,
      until: 0,
      attempt: 0,
    })) as any
    RetryBackoff.prototype.record = (async () => ({})) as any

    const answer = await bot.sendOrderToExchange(makeClose('D-TP-P'), true)

    expect(bot.venueCalls, 'the exchange was asked once').to.have.length(1)
    const row = bot.ordersDb.rows.get('D-TP-P')
    expect(row?.status).to.equal('CANCELED')
    expect(row?.refusal?.reason).to.equal(VENUE_REASON)
    expect(bot.counted).to.deep.equal([{ id: 'D-TP-P', reason: VENUE_REASON }])
    expect(`${answer}`).to.equal(VENUE_REASON)
  })
})

describe('spec 524 §3.2: the one funded re-send of a short buy-back reaches the exchange', () => {
  const DEAL = '69e8e9b0e7ceef4e317f4f81'
  const HELD = `Not sent: the exchange has refused this order since 2026-12-01T11:00:00.000Z. ${VENUE_REASON}`
  const makeBuyBack = (id: string) => ({
    ...makeOrder(id, '82077'),
    side: 'BUY',
    type: 'MARKET',
    typeOrder: 'dealTP',
    reduceOnly: true,
  })
  const originalClear = RefusalGiveUp.clear
  let cleared = 0

  /** The balance cooldown and/or the give-up gate hold every order. */
  const makeHeldBot = (
    accepts: boolean,
    held: { cooldown?: boolean; gate?: boolean } = {
      cooldown: true,
      gate: true,
    },
  ) => {
    const bot = makeBot({ tripped: !!held.cooldown })
    cooldownAfterVenue(bot, true)
    RefusalGiveUp.decide = (async () =>
      held.gate
        ? { send: false, spell: {}, reason: HELD, exists: true }
        : { send: true, spell: null }) as any
    bot.stampReferencePrice = async () => undefined
    bot.stampPlacementTime = () => undefined
    cleared = 0
    RefusalGiveUp.clear = (async () => {
      cleared++
    }) as any
    bot.updateNotEnoughBalanceErrors = () => undefined
    bot.updateData = () => undefined
    if (accepts) {
      bot.exchange.openOrder = async (req: any) => {
        bot.venueCalls.push(req)
        return {
          status: StatusEnum.ok,
          reason: null,
          data: {
            ...makeBuyBack('D-SR-1'),
            status: 'FILLED',
            orderId: 'venue-1',
            executedQty: '0.000479',
            cummulativeQuoteQty: '1',
            fills: [],
          },
        }
      }
    }
    return bot
  }

  afterEach(() => {
    RetryBackoff.prototype.check = originalCheck
    RetryBackoff.prototype.record = originalRecord
    RefusalGiveUp.decide = originalDecide
    RefusalGiveUp.clear = originalClear
  })

  it('without the mark each guard still answers it', async () => {
    const cooled = makeHeldBot(true, { cooldown: true })
    expect(
      await cooled.sendOrderToExchange(makeBuyBack('D-SR-1'), true),
    ).to.equal('Not enough balance')
    expect(cooled.venueCalls).to.have.length(0)

    const gated = makeHeldBot(true, { gate: true })
    expect(
      await gated.sendOrderToExchange(makeBuyBack('D-SR-1'), true),
    ).to.equal(HELD)
    expect(gated.venueCalls).to.have.length(0)
  })

  it('with the mark each guard lets it through', async () => {
    for (const held of [{ cooldown: true }, { gate: true }]) {
      const bot = makeHeldBot(true, held)
      bot.fundedBuyBackRetries = new Set([DEAL])
      await bot.sendOrderToExchange(makeBuyBack('D-SR-1'), true)
      expect(bot.venueCalls, JSON.stringify(held)).to.have.length(1)
    }
  })

  it('with the mark it is sent, and its acceptance ends the refusal spell', async () => {
    const bot = makeHeldBot(true)
    bot.fundedBuyBackRetries = new Set([DEAL])
    const answer = await bot.sendOrderToExchange(makeBuyBack('D-SR-1'), true)
    expect(bot.venueCalls).to.have.length(1)
    expect(answer?.status).to.equal('FILLED')
    expect(cleared).to.equal(1)
  })

  it("refused again, the exchange's own reason comes back and is counted", async () => {
    const bot = makeHeldBot(false)
    bot.fundedBuyBackRetries = new Set([DEAL])
    const answer = await bot.sendOrderToExchange(makeBuyBack('D-SR-1'), true)
    expect(bot.venueCalls.length).to.be.greaterThan(0)
    expect(`${answer}`).to.equal(VENUE_REASON)
    expect(cleared).to.equal(0)
    expect(bot.counted).to.deep.equal([{ id: 'D-SR-1', reason: VENUE_REASON }])
  })

  it('the mark frees nothing else: another order of the deal, or another deal', async () => {
    const bot = makeHeldBot(true)
    bot.fundedBuyBackRetries = new Set([DEAL])
    for (const order of [
      makeBuyBack('D-TP-1'),
      { ...makeBuyBack('D-SR-2'), dealId: '69e8e9b0e7ceef4e317f4f82' },
    ]) {
      const answer = await bot.sendOrderToExchange(order, true)
      expect(answer, order.clientOrderId).to.equal('Not enough balance')
    }
    expect(bot.venueCalls).to.have.length(0)
  })
})
