process.env.NODE_ENV = 'testing'

/**
 * A paused trailing take profit sees the crossing it waits for.
 *
 * When the exchange refuses the closing order until the retries run out, the
 * trail is paused. It starts again once price goes back over the take profit
 * line and returns. The price handler only runs the checks when a price is
 * past the extremes `checkDealsPriceExtremum` keeps, and the line of a paused
 * trail was not one of them on the side the crossing starts from. The price
 * going back was never looked at, so the trail stayed off for good.
 *
 * Drives the REAL `priceUpdateCallback`, so the extremes decide what runs.
 * Longs and shorts play the same path, mirrored.
 *
 * Run: `cd core && npm test`
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../../utils/math'
import {
  CloseConditionEnum,
  DCADealStatusEnum,
  ExchangeEnum,
  TrailingModeEnum,
} from '../../../types'

/** Synthetic ids — this file is public. */
const BOT_ID = '000000000000000000000b97'
const DEAL_ID = '000000000000000000000d97'
const OTHER_ID = '000000000000000000000e97'
const SYMBOL = 'BTCUSDT'
/** percent from the average to the take profit line */
const TP = 3
/** percent the trail keeps from the best price */
const DISTANCE = 1

const SETTINGS = {
  useTp: true,
  useSl: false,
  trailingTp: true,
  trailingSl: false,
  tpPerc: String(TP),
  trailingTpPerc: String(DISTANCE),
  slPerc: '-20',
  dealCloseCondition: CloseConditionEnum.tp,
  dealCloseConditionSL: CloseConditionEnum.tp,
  useMultiTp: false,
  multiTp: [],
  useMultiSl: false,
  multiSl: [],
  moveSL: false,
  indicators: [],
  indicatorGroups: [],
}

const pausedState = (rearmReady = false) => ({
  status: 'paused',
  attempts: 6,
  since: 1,
  lastAttempt: 2,
  reason: 'refused',
  rearmReady,
})

class FakeBase {
  math = new MathHelper()
  botId = BOT_ID
  userId = '000000000000000000000c97'
  isLong = true
  futures = true
  coinm = false
  combo = false
  botType = 'dca'
  finishLoad = true
  blockPriceCheck = false
  orders = new Map()
  lastPriceCheck = new Map()
  lastCheckPerSymbol = new Map([[SYMBOL, Date.now()]])
  highestLow = new Map<string, number>()
  lowestHigh = new Map<string, number>()
  data: any = {
    settings: { indicators: [], indicatorGroups: [] },
    status: 'open',
    deals: { active: 1 },
    exchange: ExchangeEnum.binanceUsdm,
    flags: [],
    paperContext: false,
  }
  constructor(..._a: any[]) {}
}

const loadModule = createRequire(__filename)
let Helper: any

const openBot = (long: boolean, useSl = false) => {
  const settings = { ...SETTINGS, useSl }
  class TestBot extends Helper {
    isLong = long
    allowedMethods = new Set<string>()
    price: any
    deals = new Map<string, any>()
    getDeal(id: string) {
      return this.deals.get(id)
    }
    getOpenDeals() {
      return [...this.deals.values()]
    }
    get allDealsData() {
      return [...this.deals.values()]
    }
    getLastStreamData() {
      return this.price
    }
    setLastStreamData(_s: string, data: any) {
      this.price = data
    }
    async getAggregatedSettings() {
      return settings
    }
    async getUserFee() {
      return { maker: 0, taker: 0 }
    }
    /** The map `saveDeal` reads and replaces; `saveDeal` itself is real. */
    setDeal(d: any) {
      this.deals.set(d.deal._id, d)
    }
    dealsDb = { updateData: async () => ({ status: 'OK' }) }
    shouldProceed() {
      return true
    }
    emit() {}
    startMethod() {
      return 'm'
    }
    endMethod() {}
    async trailingGuardMode() {
      return 'shadow'
    }
    getOrdersByStatusAndDealId() {
      return []
    }
    async reportTrailingCloseFailed() {}
    async checkDealsStopLoss() {}
    async checkDynamic() {}
    async sendDealStats() {}
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    handleErrors() {}
  }
  const bot = new TestBot() as any
  bot.add = (id: string, avgPrice: number, extra: any = {}) => {
    bot.deals.set(id, {
      closeBySl: false,
      notCheckSl: false,
      deal: {
        _id: id,
        botId: BOT_ID,
        symbol: { symbol: SYMBOL, baseAsset: 'BTC', quoteAsset: 'USDT' },
        status: DCADealStatusEnum.open,
        bestPrice: avgPrice,
        trailingLevel: 0,
        avgPrice,
        initialPrice: avgPrice,
        lastPrice: avgPrice,
        settings: {},
        tpSlTargetFilled: [],
        currentBalances: { base: 1, quote: 100 },
        initialBalances: { base: 0, quote: 100 },
        levels: { complete: 1, all: 5 },
        funds: [],
        createTime: 1,
        ...extra,
      },
      initialOrders: [],
      currentOrders: [],
      previousOrders: [],
    })
  }
  /** What a worker runs when it starts or its settings change. */
  bot.start = () => bot.checkDealsAllowedMethods()
  let time = 1
  /** One price from the exchange, through the real handler. */
  bot.feed = async (price: number) => {
    bot.lastPriceCheck.clear()
    await bot.priceUpdateCallback(BOT_ID, {
      symbol: SYMBOL,
      price,
      time: ++time,
    })
    return bot.getDeal(DEAL_ID).deal
  }
  /** The retries ran out, through the real pause. */
  bot.pause = () =>
    bot.pauseTrailingAfterFailedClose(bot.getDeal(DEAL_ID), pausedState())
  return bot
}

for (const long of [true, false]) {
  /** `move` percent to the profitable side of `from` */
  const at = (move: number, from = 100) =>
    from * (1 + ((long ? 1 : -1) * move) / 100)
  /** The extreme that lets a price on the losing side of the line through. */
  const farSide = (bot: any): number | undefined =>
    (long ? bot.highestLow : bot.lowestHigh).get(SYMBOL)

  describe(`paused trailing take profit, ${long ? 'long' : 'short'}`, () => {
    before(function () {
      this.timeout(180000)
      Helper = Helper ?? loadModule('../dcaHelper').default(FakeBase as any)
    })

    /** Armed past the line, then every close refused. */
    const pausedBot = async (useSl = false) => {
      const bot = openBot(long, useSl)
      bot.add(DEAL_ID, 100)
      await bot.start()
      const armed = await bot.feed(at(5))
      expect(armed.trailingMode).to.equal(TrailingModeEnum.ttp)
      await bot.pause()
      const after = await bot.feed(at(6))
      expect(after.trailingClose?.status).to.equal('paused')
      expect(after.trailingMode).to.not.equal(TrailingModeEnum.ttp)
      return bot
    }

    it('starts again after price goes back over the line and returns (§1.1)', async () => {
      const bot = await pausedBot()

      const back = await bot.feed(at(2))
      expect(back.trailingClose?.rearmReady).to.equal(true)
      expect(back.trailingMode).to.not.equal(TrailingModeEnum.ttp)

      const again = await bot.feed(at(4))
      expect(again.trailingMode).to.equal(TrailingModeEnum.ttp)
      expect(again.trailingLevel).to.be.closeTo(at(-DISTANCE, at(4)), 1e-9)
      expect(again.trailingClose).to.equal(undefined)
    })

    it('stays paused while price stays past the line (§1.2)', async () => {
      const bot = await pausedBot()
      for (const move of [4, 7, 3.5, 9, 3.1]) {
        const deal = await bot.feed(at(move))
        expect(deal.trailingClose?.status).to.equal('paused')
        expect(deal.trailingClose?.rearmReady).to.equal(false)
        expect(deal.trailingMode).to.not.equal(TrailingModeEnum.ttp)
      }
    })

    it('waits for the crossing after a restart too (§1.3)', async () => {
      const bot = openBot(long)
      bot.add(DEAL_ID, 100, {
        bestPrice: at(6),
        trailingClose: pausedState(),
      })
      await bot.start()
      expect(farSide(bot)).to.be.closeTo(at(TP), 1e-9)

      await bot.feed(at(2))
      const again = await bot.feed(at(4))
      expect(again.trailingMode).to.equal(TrailingModeEnum.ttp)
      expect(again.trailingLevel).to.be.greaterThan(0)
    })

    it('watches the line only until it is crossed (§1.4)', async () => {
      const bot = await pausedBot()
      expect(farSide(bot)).to.be.closeTo(at(TP), 1e-9)
      await bot.feed(at(2))
      expect(farSide(bot)).to.equal(undefined)
    })

    it('keeps the stop loss limit (§1.5)', async () => {
      const bot = await pausedBot(true)
      const stop = bot.dealsForStopLoss.get(DEAL_ID)
      expect(stop).to.be.closeTo(at(-20), 1e-9)
      // The line is met first, so it decides while the trail is paused.
      expect(farSide(bot)).to.be.closeTo(at(TP), 1e-9)
      await bot.feed(at(2))
      expect(farSide(bot)).to.be.closeTo(stop, 1e-9)
    })

    it('starts again with a second deal whose line is farther (§1.6)', async () => {
      const bot = openBot(long)
      bot.add(DEAL_ID, 100, {
        bestPrice: at(8),
        trailingClose: pausedState(),
      })
      bot.add(OTHER_ID, at(12))
      await bot.start()

      const back = await bot.feed(at(2))
      expect(back.trailingClose?.rearmReady).to.equal(true)
      const again = await bot.feed(at(4))
      expect(again.trailingMode).to.equal(TrailingModeEnum.ttp)
      expect(again.trailingLevel).to.be.closeTo(at(-DISTANCE, at(4)), 1e-9)
      expect(bot.getDeal(OTHER_ID).deal.trailingMode).to.not.equal(
        TrailingModeEnum.ttp,
      )
    })
  })
}
