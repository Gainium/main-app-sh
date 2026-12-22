process.env.NODE_ENV = 'testing'

/**
 * A trailing stop keeps following the price after a DCA order fills.
 *
 * The fill resets `bestPrice` to 0, "start again from the next price". The
 * price handler only runs the checks when a price is past the extremes
 * `checkDealsPriceExtremum` keeps, and for a short that 0 was taken as the
 * price to fall below. So nothing ran until price rose to the old stop, and
 * the trail then restarted there: the stop moved away and the deal stayed open.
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
const BOT_ID = '000000000000000000000b62'
const DEAL_ID = '000000000000000000000d62'
const SYMBOL = 'BTCUSDT'
const DISTANCE = 10

const SETTINGS = {
  useTp: false,
  useSl: true,
  trailingTp: false,
  trailingSl: true,
  slPerc: String(-DISTANCE),
  dealCloseCondition: CloseConditionEnum.tp,
  dealCloseConditionSL: CloseConditionEnum.tp,
  useMultiTp: false,
  multiTp: [],
  useMultiSl: false,
  multiSl: [],
  moveSL: false,
}

class FakeBase {
  math = new MathHelper()
  botId = BOT_ID
  userId = '000000000000000000000c62'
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
    settings: {},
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

/** An open deal whose trail followed price to `best` before the fill. */
const openBot = (long: boolean, best: number, level: number) => {
  class TestBot extends Helper {
    isLong = long
    allowedMethods = new Set<string>()
    /** prices at which the stop closed the deal */
    closedAt: number[] = []
    price: any
    full: any = {
      closeBySl: false,
      notCheckSl: false,
      deal: {
        _id: DEAL_ID,
        botId: BOT_ID,
        symbol: { symbol: SYMBOL, baseAsset: 'BTC', quoteAsset: 'USDT' },
        status: DCADealStatusEnum.open,
        trailingMode: TrailingModeEnum.tsl,
        trailingLevel: level,
        bestPrice: best,
        avgPrice: 100,
        initialPrice: 100,
        lastPrice: 100,
        settings: {},
        tpSlTargetFilled: [],
      },
    }
    getDeal(id: string) {
      return id === DEAL_ID ? this.full : undefined
    }
    getOpenDeals() {
      return []
    }
    getLastStreamData() {
      return this.price
    }
    setLastStreamData(_s: string, data: any) {
      this.price = data
    }
    async getAggregatedSettings() {
      return SETTINGS
    }
    /** Copy-on-write, like the real `saveDeal`. */
    async saveDeal(d: any, fields?: Record<string, unknown>) {
      this.full = { ...d, deal: { ...this.full.deal, ...fields } }
    }
    async trailingGuardMode() {
      return 'shadow'
    }
    getOrdersByStatusAndDealId() {
      return []
    }
    async checkDealsStopLoss() {
      const stop = this.dealsForStopLoss.get(DEAL_ID)
      const last = this.price.price
      if (stop > 0 && (long ? last <= stop : last >= stop)) {
        this.closedAt.push(last)
      }
    }
    async checkDynamic() {}
    async sendDealStats() {}
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    handleErrors() {}
  }
  const bot = new TestBot() as any
  let time = 0
  /** One price from the exchange, through the real handler. */
  bot.feed = async (price: number) => {
    bot.lastPriceCheck.clear()
    await bot.priceUpdateCallback(BOT_ID, {
      symbol: SYMBOL,
      price,
      time: ++time,
    })
    return bot.full.deal
  }
  /** What `updateDeal` does to the trail when a DCA order fills. */
  bot.fill = async () => {
    bot.full.deal.bestPrice = 0
    await bot.setDealForTrailing(bot.full)
    await bot.setDealForStopLoss(bot.full)
    bot.checkDealsPriceExtremum()
  }
  return bot
}

for (const long of [true, false]) {
  /** `move` percent to the profitable side of 100 */
  const at = (move: number) => 100 + (long ? move : -move)
  const stopFrom = (price: number) => price * (1 + (long ? -1 : 1) / DISTANCE)

  describe(`trailing stop after a DCA order fill, ${long ? 'long' : 'short'}`, () => {
    before(function () {
      this.timeout(180000)
      Helper = Helper ?? loadModule('../dcaHelper').default(FakeBase as any)
    })

    it('starts again from the next price and follows it', async () => {
      const bot = openBot(long, at(2), stopFrom(at(2)))
      await bot.fill()

      const first = await bot.feed(at(-4))
      expect(first.bestPrice).to.equal(at(-4))
      expect(first.trailingLevel).to.be.closeTo(stopFrom(at(-4)), 1e-9)

      const further = await bot.feed(at(6))
      expect(further.trailingLevel).to.be.closeTo(stopFrom(at(6)), 1e-9)

      const back = await bot.feed(at(3))
      expect(back.trailingLevel).to.be.closeTo(stopFrom(at(6)), 1e-9)
    })

    it('closes at the stop instead of moving it away', async () => {
      const bot = openBot(long, at(2), stopFrom(at(2)))
      await bot.fill()
      await bot.feed(at(0))
      const stop = stopFrom(at(0))
      const past = stop + (long ? -0.1 : 0.1)

      const hit = await bot.feed(past)
      expect(bot.closedAt).to.deep.equal([past])
      expect(hit.trailingLevel).to.be.closeTo(stop, 1e-9)
    })

    it('sets a stop on a deal that was left with none', async () => {
      const bot = openBot(long, 0, 0)
      await bot.fill()
      const deal = await bot.feed(at(0))
      expect(deal.trailingLevel).to.be.closeTo(stopFrom(at(0)), 1e-9)
    })
  })
}
