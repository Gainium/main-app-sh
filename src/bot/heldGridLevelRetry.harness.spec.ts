process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec `356.held-grid-levels-dropped-by-the-retry-pass`.
 *
 * Builds a grid bot on the REAL helper mixin over a stub base and drives the
 * engine's own held-refusal path: `MainBot.holdRefusedForRetry` holds the levels
 * a trading pause refused, `MainBot.flushMarketClosed` (or `flushOutOfBand`)
 * hands the due ones to the grid's `replaceVenueCanceledBatch`, and placement is
 * recorded at `sendGridToExchange`. The ladder rebuild (`generateCurrentGrids`)
 * is stubbed to return the full ladder the last fill anchors. The levels the
 * pause refused are missing from `this.grids`, as `limitOrders` leaves them after
 * a refused send.
 *
 * Fixture ids are synthetic: this file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import {
  BotStatusEnum,
  BotType,
  ExchangeEnum,
  OrderSideEnum,
  TypeOrderEnum,
} from '../../types'
import MainBot from './main'
import { MathHelper } from '../utils/math'
import { marketClosedLevelKey } from './marketClosedRetry'

const SYMBOL = 'ABCUSDT'
const QTY = 3
/** Price of the BUY fill that rebuilt the ladder. */
const ANCHOR = 14.7
/** The ladder's SELL levels above the fill; every one of them was refused. */
const SELLS = Array.from({ length: 32 }, (_, i) =>
  Number((15.4 + i * 0.7).toFixed(4)),
)
/** The ladder's BUY levels below the fill, resting. */
const BUYS = [14.0, 13.3, 12.6]

let Helper: any
let botSeq = 0

const level = (price: number, side: OrderSideEnum) =>
  ({
    number: 1,
    price,
    qty: QTY,
    side,
    type: TypeOrderEnum.regular,
    newClientOrderId: `GRID-RO-ladder-${side}-${price}`,
  }) as any

const FULL_LADDER = [
  ...SELLS.map((p) => level(p, OrderSideEnum.sell)),
  ...BUYS.map((p) => level(p, OrderSideEnum.buy)),
]

/** A grid order as `sendOrderToExchange` held it after the refusal. */
const refused = (price: number, side = 'SELL') =>
  ({
    clientOrderId: `GRID-RO-refused-${side}-${price}`,
    orderId: '-1',
    symbol: SYMBOL,
    side,
    status: 'NEW',
    type: 'LIMIT',
    typeOrder: TypeOrderEnum.regular,
    price: `${price}`,
    origPrice: `${price}`,
    origQty: `${QTY}`,
    executedQty: '0',
    exchange: ExchangeEnum.binanceUsdm,
  }) as any

type Opts = {
  send?: (g: any) => any
  noExchangeInfo?: boolean
  rebuildThrows?: boolean
}

const buildBot = (opts: Opts = {}) => {
  const sent: any[] = []
  const logs: string[] = []
  const warns: string[] = []
  const botId = `00000000000000000000c${(++botSeq).toString().padStart(3, '0')}`
  let nextId = 0

  class TestBot extends Helper {
    math = new MathHelper()
    botId = botId
    userId = 'test-user'
    botType = BotType.grid
    log = false
    blockLimit = false
    // `limitOrders` dropped every refused SELL from the ladder state.
    grids = BUYS.map((p) => level(p, OrderSideEnum.buy))
    ordersInProgress = new Set<string>()
    resting = new Set<string>()
    _lastFilled: any = {
      ...refused(ANCHOR, 'BUY'),
      status: 'FILLED',
      orderId: 'venue-fill',
    }
    data: any = {
      _id: botId,
      status: BotStatusEnum.open,
      exchange: ExchangeEnum.binanceUsdm,
      settings: {
        pair: SYMBOL,
        futures: true,
        lowPrice: 10,
        topPrice: 40,
        sellDisplacement: 0,
      },
    }
    get futuresStrategy() {
      return 'SHORT'
    }
    get hedge() {
      return false
    }
    // --- the engine's own, borrowed ---
    mapOrderToGrid(o: any, updateId = true) {
      return (MainBot.prototype as any).mapOrderToGrid.call(this, o, updateId)
    }
    mayPlaceBack(o: any) {
      return (MainBot.prototype as any).mayPlaceBack.call(this, o)
    }
    holdRefusedForRetry(o: any, why: string, hold = true) {
      return (MainBot.prototype as any).holdRefusedForRetry.call(
        this,
        o,
        why,
        hold,
      )
    }
    flushMarketClosed(now?: number) {
      return (MainBot.prototype as any).flushMarketClosed.call(this, now)
    }
    flushOutOfBand(due: any[], symbol: string, price: number) {
      return (MainBot.prototype as any).flushOutOfBand.call(
        this,
        due,
        symbol,
        price,
      )
    }
    noteWrittenOffClientOrderId(id: string) {
      return (MainBot.prototype as any).noteWrittenOffClientOrderId.call(
        this,
        id,
      )
    }
    isWrittenOffClientOrderId(id: string) {
      return (MainBot.prototype as any).isWrittenOffClientOrderId.call(this, id)
    }
    // The retry timer: recorded, never armed.
    scheduleMarketClosedRetry() {}
    // --- I/O and ladder math, stubbed ---
    async generateCurrentGrids(
      price: number,
      side: OrderSideEnum,
      _all?: boolean,
      _noslice?: boolean,
      returnGrid?: boolean,
    ) {
      if (opts.rebuildThrows) {
        throw new Error('ladder rebuild failed')
      }
      expect(returnGrid, 'the rebuild must not replace this.grids').to.equal(
        true,
      )
      expect(price).to.equal(ANCHOR)
      expect(side).to.equal(OrderSideEnum.buy)
      return FULL_LADDER.map((g) => ({ ...g }))
    }
    async getLatestPrice() {
      return ANCHOR
    }
    getOrderId(prefix: string) {
      return `${prefix}-fresh-${++nextId}`
    }
    isOrderExist(g: any) {
      return this.resting.has(`${g.side}@${g.price}`)
    }
    async getExchangeInfo() {
      return opts.noExchangeInfo
        ? null
        : { pair: SYMBOL, priceAssetPrecision: 4 }
    }
    async sendGridToExchange(g: any) {
      sent.push(g)
      if (opts.send) {
        return opts.send(g)
      }
      return { clientOrderId: g.newClientOrderId, status: 'NEW' }
    }
    processFilledOrder() {}
    shouldProceed() {
      return true
    }
    handleLog(m: string) {
      logs.push(m)
    }
    handleDebug() {}
    handleWarn(m: string) {
      warns.push(m)
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  const bot = new (TestBot as any)()
  return { bot, sent, logs, warns }
}

/** Hold every SELL the pause refused, as the give-up does. */
const holdAll = (bot: any, prices = SELLS) => {
  for (const p of prices) {
    bot.holdRefusedForRetry(
      refused(p),
      'Binance Quantitative Rules retry given up (reduce-only)',
    )
  }
}

/** Long after every back-off: the pause is over. */
const later = () => Date.now() + 6 * 3600_000

const heldKeys = (bot: any) => [...(bot.marketClosedOrders?.keys() ?? [])]

describe('held grid levels dropped by the retry pass (spec 356)', () => {
  before(function () {
    // One ts-node compile of the helper over the 13k-line base.
    this.timeout(180000)
    Helper = createRequire(__filename)('./helper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  it('pause refusal -> cooldown ends -> every refused level rests again (§1.1.1, §4.1)', async () => {
    const { bot, sent, logs } = buildBot()
    holdAll(bot)
    await bot.flushMarketClosed(later())
    expect(sent.map((g) => g.price).sort((a, b) => a - b)).to.deep.equal(SELLS)
    for (const g of sent) {
      expect(g.side).to.equal(OrderSideEnum.sell)
      expect(g.qty).to.equal(QTY)
    }
    expect(logs).to.include(
      `Sent ${SELLS.length}/${SELLS.length} order(s) again after a closed-market, post-only or balance refusal`,
    )
    expect(heldKeys(bot), 'nothing left held').to.have.length(0)
  })

  it('puts a placed level back into the ladder state for the next rebuild (§1.1.4, §4.2)', async () => {
    const { bot } = buildBot()
    holdAll(bot)
    await bot.flushMarketClosed(later())
    for (const p of SELLS) {
      expect(
        bot.grids.filter(
          (g: any) => g.side === OrderSideEnum.sell && g.price === p,
        ),
        `level ${p} in this.grids once`,
      ).to.have.length(1)
    }
  })

  it('holds again a level whose send returned nothing (§1.1.2, §4.4)', async () => {
    const refusedOnce = new Set([SELLS[0], SELLS[1]])
    const { bot, logs } = buildBot({
      send: (g) =>
        refusedOnce.has(g.price)
          ? null
          : { clientOrderId: g.newClientOrderId, status: 'NEW' },
    })
    holdAll(bot)
    await bot.flushMarketClosed(later())
    expect(heldKeys(bot).sort()).to.deep.equal(
      [SELLS[0], SELLS[1]].map((p) => marketClosedLevelKey(refused(p))).sort(),
    )
    expect(
      logs.filter((m) => /send returned nothing/.test(m)),
      'one reason line per level',
    ).to.have.length(2)
  })

  it('does not hold a level twice when the refusal path already held it (§4.4)', async () => {
    const { bot } = buildBot({
      send: (g) => {
        // The pre-send gate refuses again and holds the level itself.
        bot.holdRefusedForRetry(refused(g.price), 'still restricted')
        return null
      },
    })
    holdAll(bot, [SELLS[0]])
    await bot.flushMarketClosed(later())
    const key = marketClosedLevelKey(refused(SELLS[0]))
    expect(heldKeys(bot)).to.deep.equal([key])
    // One refusal counted for this spell's second try, not two.
    expect(bot.marketClosedAttempts.get(key).attempts).to.equal(1)
  })

  it('does not put a level that waits for its coins on the timed retry (spec 434 §2)', async () => {
    const { bot } = buildBot({
      send: (g) => {
        const o = refused(g.price)
        ;(bot.fundsWaitingLevels ??= new Map()).set(marketClosedLevelKey(o), o)
        return undefined
      },
    })
    holdAll(bot, SELLS.slice(0, 2))
    await bot.flushMarketClosed(later())
    expect(heldKeys(bot)).to.deep.equal([])
    expect(bot.fundsWaitingLevels.size).to.equal(2)
  })

  it('leaves a level the venue refused outright to that refusal (§4.4)', async () => {
    const { bot, logs } = buildBot({
      send: (g) => {
        // A definitive venue refusal: written off under the id just sent.
        bot.noteWrittenOffClientOrderId(g.newClientOrderId)
        return null
      },
    })
    holdAll(bot, [SELLS[0]])
    await bot.flushMarketClosed(later())
    expect(heldKeys(bot)).to.have.length(0)
    expect(logs.some((m) => /send returned nothing/.test(m))).to.equal(true)
  })

  it('drops, with a logged reason, a level the ladder no longer has (§1.1.3)', async () => {
    const { bot, sent, logs } = buildBot()
    const gone = 99.9
    holdAll(bot, [gone])
    await bot.flushMarketClosed(later())
    expect(sent).to.have.length(0)
    expect(heldKeys(bot)).to.have.length(0)
    expect(
      logs.some((m) => m.includes(`${gone}`) && /not on the ladder/.test(m)),
    ).to.equal(true)
  })

  it('skips, with a logged reason, a level that already rests, and does not hold it (§1.1.3, §4.4)', async () => {
    const { bot, sent, logs } = buildBot()
    bot.resting.add(`${OrderSideEnum.sell}@${SELLS[0]}`)
    holdAll(bot, [SELLS[0]])
    await bot.flushMarketClosed(later())
    expect(sent).to.have.length(0)
    expect(heldKeys(bot)).to.have.length(0)
    expect(
      logs.some((m) => m.includes(`${SELLS[0]}`) && /already resting/.test(m)),
    ).to.equal(true)
  })

  it('holds every level again when exchange info is missing (§4.5)', async () => {
    const { bot, sent } = buildBot({ noExchangeInfo: true })
    holdAll(bot, SELLS.slice(0, 3))
    await bot.flushMarketClosed(later())
    expect(sent).to.have.length(0)
    expect(heldKeys(bot)).to.have.length(3)
  })

  it('falls back to the in-memory ladder when the rebuild fails (§4.1)', async () => {
    const { bot, sent, warns } = buildBot({ rebuildThrows: true })
    holdAll(bot, [SELLS[0]])
    bot.holdRefusedForRetry(refused(BUYS[0], 'BUY'), 'paused')
    await bot.flushMarketClosed(later())
    // The BUY is in this.grids, the forgotten SELL is not.
    expect(sent.map((g) => g.price)).to.deep.equal([BUYS[0]])
    expect(warns.some((m) => /ladder/.test(m))).to.equal(true)
  })

  it('places a level of a credits account refused for balance through the same pass (spec 513 §4.2)', async () => {
    const { bot, sent } = buildBot()
    const own = MainBot.prototype as any
    bot.noticeOncePerSpell = () => undefined
    bot.requiredForOrder = () => 0.33
    bot.deferShortCreditsLevels = own.deferShortCreditsLevels
    let margin = 0.1
    bot.spendableForNotEnoughBalance = async () => margin
    own.noteBalanceRefusal.call(bot, refused(BUYS[0], 'BUY'), true)
    // The refused level left the ladder state, as `limitOrders` leaves it.
    bot.grids = []

    await bot.flushMarketClosed(later())
    expect(sent, 'margin still short').to.have.length(0)
    expect(heldKeys(bot)).to.have.length(1)

    margin = 6.84
    await bot.flushMarketClosed(later() + 24 * 3600_000)
    expect(sent.map((g) => [g.side, g.price, g.qty])).to.deep.equal([
      [OrderSideEnum.buy, BUYS[0], QTY],
    ])
    expect(heldKeys(bot), 'nothing left held').to.have.length(0)
  })

  it('the price-band hold places its level through the same pass (§2, spec 250)', async () => {
    const { bot, sent } = buildBot()
    await bot.flushOutOfBand([refused(SELLS[0])], SYMBOL, 15.3)
    expect(sent.map((g) => g.price)).to.deep.equal([SELLS[0]])
  })
})
