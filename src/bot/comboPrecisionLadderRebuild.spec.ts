process.env.NODE_ENV = 'testing'

/**
 * Spec 440 §4.2/§4.3: a combo minigrid whose grid levels the venue refused as
 * below its (newly coarser) quantity step gets its ladder rebuilt at that step
 * and placed, the way a worker restart rebuilds an empty ladder (spec 179).
 *
 * The production case: Bitget moved a stock token to whole units. At its daily
 * cancel-all the bot put back ~20 grid SELLs of 0.17–0.34, every one was
 * refused (`size checkBDScale … checkScale=0`), and the deal had no grid order
 * on the book until a restart 11 hours later rebuilt 5 levels of 1.
 */
import { describe, it, before, afterEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { OrderSideEnum, TypeOrderEnum } from '../../types'
import { MathHelper } from '../utils/math'

const DEAL_ID = '000000000000000000000d39'
const BOT_ID = '000000000000000000000b39'
const MINIGRID_ID = '000000000000000000000f39'
const SYMBOL = 'RPLNTUSDT'

const level = (price: number, qty: number, side = OrderSideEnum.sell) =>
  ({
    number: 0,
    price,
    qty,
    side,
    type: TypeOrderEnum.dealGrid,
    dealId: DEAL_ID,
    minigridId: MINIGRID_ID,
    newClientOrderId: `CMB-GR-${side}-${price}`,
  }) as any

const restingOrder = (status = 'NEW') =>
  ({
    clientOrderId: 'CMB-GR-resting',
    dealId: DEAL_ID,
    minigridId: MINIGRID_ID,
    symbol: SYMBOL,
    side: 'SELL',
    status,
    typeOrder: TypeOrderEnum.dealGrid,
    price: '64.69',
    origQty: '1',
  }) as any

let Helper: any
let mod: any

const buildBot = (
  opts: {
    rebuilt?: any[]
    resting?: any[]
    dealStatus?: string
    closing?: boolean
  } = {},
) => {
  const {
    rebuilt = [
      level(54.51, 1),
      level(55.19, 1),
      level(55.87, 1),
      level(58.81, 1),
      level(64.69, 1),
      level(53.16, 0),
    ],
    resting = [],
    dealStatus = 'open',
    closing = false,
  } = opts
  const placed: any[] = []
  const saved: any[] = []
  const notices: string[] = []
  const minigrid = {
    initialGrids: [],
    currentOrders: [level(53.16, 0.1882), level(64.69, 0.3091)],
    schema: {
      _id: MINIGRID_ID,
      botId: BOT_ID,
      dealId: DEAL_ID,
      status: 'active',
      lastPrice: 58.75,
      symbol: { symbol: SYMBOL, baseAsset: 'rPLNT', quoteAsset: 'USDT' },
      settings: {},
      grids: { buy: 0, sell: 2 },
      currentBalances: { base: 0, quote: 0 },
      assets: { used: { base: 0, quote: 0 }, required: { base: 0, quote: 0 } },
    },
  }
  const deal = {
    deal: {
      _id: DEAL_ID,
      botId: BOT_ID,
      status: dealStatus,
      symbol: { symbol: SYMBOL, baseAsset: 'rPLNT', quoteAsset: 'USDT' },
    },
    closeBySl: false,
    closeByTp: false,
  }

  class TestBot extends (Helper as any) {
    math = new MathHelper()
    isLong = true
    futures = false
    coinm = false
    combo = true
    botType = 'combo'
    botId = BOT_ID
    minigridDealMap = new Map<string, Set<string>>()
    data: any = {
      status: 'open',
      settings: { name: 'bot', pair: [SYMBOL] },
      flags: [],
      paperContext: false,
    }
    constructor() {
      super()
      this.setMinigrid(minigrid)
    }
    shouldProceed() {
      return true
    }
    getDeal(id?: string) {
      return id === DEAL_ID ? deal : undefined
    }
    isDealClosing() {
      return closing
    }
    async prepareMinigrids(list: any[]) {
      return list.map((schema) => ({
        initialGrids: [],
        currentOrders: rebuilt.map((g) => ({ ...g })),
        schema: { ...schema },
      }))
    }
    async saveMinigrid(full: any, changed: any) {
      Object.assign(full.schema, changed)
      saved.push(changed)
    }
    saveMinigridToRedis() {}
    setToRedis() {}
    getOrdersByStatusAndDealId({ dealId }: { dealId?: string }) {
      return dealId === DEAL_ID ? resting : []
    }
    async placeOrders(
      _botId: string,
      symbol: string,
      dealId: string,
      orders: { new: any[]; cancel: any[] },
    ) {
      placed.push({ symbol, dealId, orders })
    }
    async postUserNotice(message: string) {
      notices.push(message)
    }
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    handleErrors() {}
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  const bot: any = new TestBot()
  return { bot, placed, saved, notices }
}

describe('spec 440 — combo ladder rebuilt at a coarser venue quantity step', () => {
  before(function () {
    this.timeout(120_000)
    mod = createRequire(__filename)('./comboHelper')
    Helper = mod.default()
  })

  const bots: any[] = []
  afterEach(() => {
    for (const b of bots.splice(0)) {
      for (const t of b.precisionRebuildTimers.values()) clearTimeout(t)
    }
  })
  const track = <T extends { bot: any }>(x: T) => {
    bots.push(x.bot)
    return x
  }

  describe('§4.2 a minigrid with nothing on the book', () => {
    it('is rebuilt at the new step and its whole-unit levels are placed', async () => {
      const { bot, placed, saved } = track(buildBot())

      expect(await bot.rebuildLadderAtVenueStep(MINIGRID_ID)).to.equal(
        'rebuilt',
      )

      expect(placed).to.have.length(1)
      const sent = placed[0].orders.new
      expect(sent.map((g: any) => g.qty)).to.deep.equal([1, 1, 1, 1, 1])
      expect(placed[0].dealId).to.equal(DEAL_ID)
      expect(placed[0].symbol).to.equal(SYMBOL)
      expect(placed[0].orders.cancel).to.deep.equal([])
      // The ladder the engine keeps is the rebuilt one, zero levels dropped.
      const m = bot.getMinigrid(MINIGRID_ID)
      expect(m.currentOrders.map((g: any) => g.qty)).to.deep.equal([
        1, 1, 1, 1, 1,
      ])
      expect(saved.at(-1).grids).to.deep.equal({ buy: 0, sell: 5 })
    })
  })

  describe('§4.2 a minigrid that still has an order resting', () => {
    it('is not rebuilt, so nothing on the book is duplicated', async () => {
      const { bot, placed } = track(buildBot({ resting: [restingOrder()] }))

      expect(await bot.rebuildLadderAtVenueStep(MINIGRID_ID)).to.equal(
        'resting',
      )
      expect(placed).to.have.length(0)
      expect(bot.precisionRebuildTimers.has(MINIGRID_ID)).to.equal(true)
    })

    it('re-checks a bounded number of times', async () => {
      const { bot } = track(buildBot({ resting: [restingOrder()] }))
      for (let i = 0; i < mod.PRECISION_REBUILD_MAX_CHECKS + 3; i++) {
        for (const t of bot.precisionRebuildTimers.values()) clearTimeout(t)
        bot.precisionRebuildTimers.clear()
        await bot.rebuildLadderAtVenueStep(MINIGRID_ID)
      }
      expect(bot.precisionRebuildChecks.get(MINIGRID_ID)).to.equal(
        mod.PRECISION_REBUILD_MAX_CHECKS + 3,
      )
      expect(bot.precisionRebuildTimers.size).to.equal(0)
    })
  })

  describe('§4.3 every level below one step', () => {
    it('places nothing and tells the user once', async () => {
      const { bot, placed, notices } = track(
        buildBot({ rebuilt: [level(53.16, 0), level(64.69, 0)] }),
      )

      expect(await bot.rebuildLadderAtVenueStep(MINIGRID_ID)).to.equal(
        'nothing-placeable',
      )
      await bot.rebuildLadderAtVenueStep(MINIGRID_ID)

      expect(placed).to.have.length(0)
      expect(notices).to.have.length(1)
      expect(notices[0]).to.contain(SYMBOL)
      expect(notices[0]).to.contain(DEAL_ID)
    })
  })

  describe('a deal that is not trading', () => {
    it('is left alone while it closes', async () => {
      const { bot, placed } = track(buildBot({ closing: true }))
      expect(await bot.rebuildLadderAtVenueStep(MINIGRID_ID)).to.equal(
        'skipped',
      )
      expect(placed).to.have.length(0)
    })

    it('is left alone once closed', async () => {
      const { bot, placed } = track(buildBot({ dealStatus: 'closed' }))
      expect(await bot.rebuildLadderAtVenueStep(MINIGRID_ID)).to.equal(
        'skipped',
      )
      expect(placed).to.have.length(0)
    })
  })

  describe('the trigger', () => {
    it('coalesces a refusal burst into one rebuild per minigrid', () => {
      const { bot } = track(buildBot())
      for (let i = 0; i < 20; i++) {
        bot.onQtyBelowVenueStep({
          typeOrder: TypeOrderEnum.dealGrid,
          minigridId: MINIGRID_ID,
        })
      }
      expect(bot.precisionRebuildTimers.size).to.equal(1)
    })

    it('ignores orders that are not grid levels', () => {
      const { bot } = track(buildBot())
      bot.onQtyBelowVenueStep({
        typeOrder: TypeOrderEnum.dealRegular,
        minigridId: MINIGRID_ID,
      })
      bot.onQtyBelowVenueStep({ typeOrder: TypeOrderEnum.dealGrid })
      expect(bot.precisionRebuildTimers.size).to.equal(0)
    })
  })
})
