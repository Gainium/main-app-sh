process.env.NODE_ENV = 'testing'

/**
 * A spot combo deal on a pair the venue made whole-lot (quantity step 1).
 * Every grid sell level is raised to 1 lot, so seven levels ask for 7 while
 * the deal holds 5.28. Two far levels already rest; the venue refuses two
 * near ones for insufficient balance on every retry.
 *
 * Drives the REAL combo `fitExitsToHoldings` and `replaceVenueCanceled`; the
 * deal, its orders and the venue are stubbed. Run: `npm test`.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import {
  BotType,
  ComboMinigridStatusEnum,
  ExchangeEnum,
  OrderSideEnum,
  StrategyEnum,
  TypeOrderEnum,
} from '../../../types'

const SYMBOL = 'RPLNTUSDT'
const BOT_ID = '000000000000000000000b78'
const DEAL_ID = '000000000000000000000d78'
const MG = '000000000000000000000a78'

let Combo: any

const line = (price: number, id: string) => ({
  newClientOrderId: id,
  minigridId: MG,
  side: OrderSideEnum.sell,
  price,
  qty: 1,
  type: TypeOrderEnum.dealGrid,
})

const makeBot = (base = 5.28) => {
  const orders = new Map<string, any>()
  const rest = (price: number, id: string) =>
    orders.set(id, {
      symbol: SYMBOL,
      clientOrderId: id,
      botId: BOT_ID,
      dealId: DEAL_ID,
      minigridId: MG,
      typeOrder: TypeOrderEnum.dealGrid,
      side: 'SELL',
      status: 'NEW',
      price: `${price}`,
      origPrice: `${price}`,
      origQty: '1',
      executedQty: '0',
      type: 'LIMIT',
    })
  for (const p of [53.16, 53.83, 54.51, 58.81, 64.69]) {
    rest(p, `R-${p}`)
  }
  const ladder = [53.16, 53.83, 54.51, 55.19, 55.87, 58.81, 64.69].map((p) =>
    line(p, `L-${p}`),
  )
  const minigrid: any = {
    schema: {
      _id: MG,
      dealId: DEAL_ID,
      status: ComboMinigridStatusEnum.active,
      symbol: { symbol: SYMBOL },
    },
    currentOrders: ladder,
  }
  const deal: any = {
    deal: {
      _id: DEAL_ID,
      status: 'open',
      symbol: { symbol: SYMBOL, baseAsset: 'rPLNT', quoteAsset: 'USDT' },
      currentBalances: { base, quote: 150 },
    },
  }
  class TestBot extends Combo {
    botId = BOT_ID
    userId = '000000000000000000000478'
    botType = BotType.combo
    log = false
    notices: string[] = []
    placed: string[] = []
    cancelled: string[] = []
    data: any = {
      _id: BOT_ID,
      exchange: ExchangeEnum.bitget,
      status: 'open',
      flags: [],
      settings: { pair: [SYMBOL], strategy: StrategyEnum.long },
    }
    get isLong() {
      return true
    }
    get futures() {
      return false
    }
    get coinm() {
      return false
    }
    getDeal(id?: string) {
      return id === DEAL_ID ? deal : undefined
    }
    getMinigrid(id: string) {
      return id === MG ? minigrid : undefined
    }
    getOrdersByStatusAndDealId({ status }: { status?: string | string[] }) {
      const s = status ? [status].flat() : undefined
      return [...orders.values()].filter((o) => !s || s.includes(o.status))
    }
    async comboExitLotStep() {
      return 1
    }
    async postUserNotice(reason: string) {
      this.notices.push(reason)
    }
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    getOrderId(prefix: string) {
      return `${prefix}-${Math.random()}`
    }
    /** The pass as the engine would run it: the cap, then the venue. */
    async placeOrders(_b: string, _s: string, d: string, diff: any) {
      const pass = await this.fitExitsToHoldings(SYMBOL, d, diff)
      for (const c of pass.cancel) {
        for (const o of orders.values()) {
          if (o.status === 'NEW' && +o.origPrice === +c.price) {
            o.status = 'CANCELED'
            this.cancelled.push(`${c.price}`)
          }
        }
      }
      for (const g of pass.new) {
        rest(g.price, g.newClientOrderId)
        this.placed.push(`${g.price}`)
      }
    }
  }
  const bot = new TestBot()
  return { bot, orders, ladder }
}

describe('combo grid sells kept within the deal holdings (whole-lot pair)', function () {
  this.timeout(240000)
  before(() => {
    Combo = createRequire(__filename)('../comboHelper').default()
  })

  it('a refused near level is placed after the far resting ones are taken off', async () => {
    const { bot, orders } = makeBot()
    // The hourly retry re-sends the level the venue refused for balance.
    const refused = {
      clientOrderId: 'X-55.19',
      dealId: DEAL_ID,
      minigridId: MG,
      typeOrder: TypeOrderEnum.dealGrid,
      side: 'SELL',
      origPrice: '55.19',
      price: '55.19',
      origQty: '1',
      executedQty: '0',
    }
    const placedBack = await bot.replaceVenueCanceled(refused)
    expect(placedBack).to.equal(true)
    expect(bot.placed).to.deep.equal(['55.19'])
    // Only the farthest one makes room: 4 near ones + 55.19 = 5 ≤ 5.28.
    expect(bot.cancelled).to.deep.equal(['64.69'])
    const resting = [...orders.values()]
      .filter((o) => o.status === 'NEW')
      .map((o) => +o.origPrice)
      .sort((a, b) => a - b)
    expect(resting).to.deep.equal([53.16, 53.83, 54.51, 55.19, 58.81])
    expect(bot.notices).to.have.length(1)
    // Names the levels off the book, and claims nothing about the others.
    expect(bot.notices[0]).to.contain('(64.69)')
    expect(bot.notices[0]).to.not.contain('are on the exchange')

    // The next refused level: 58.81 is pulled for 55.87, 64.69 stays held.
    const placedBack2 = await bot.replaceVenueCanceled({
      ...refused,
      clientOrderId: 'X-55.87',
      origPrice: '55.87',
      price: '55.87',
    })
    expect(placedBack2).to.equal(true)
    expect(bot.cancelled).to.deep.equal(['64.69', '58.81'])
    const after = [...orders.values()]
      .filter((o) => o.status === 'NEW')
      .map((o) => +o.origPrice)
      .sort((a, b) => a - b)
    expect(after).to.deep.equal([53.16, 53.83, 54.51, 55.19, 55.87])
    // Told once per pair, not on every retry.
    expect(bot.notices).to.have.length(1)
  })

  it('a far level offered again while the near ones rest is held, and the retry treats it as settled', async () => {
    const { bot, orders } = makeBot()
    // Book already fixed: five near ones rest.
    for (const o of orders.values()) {
      if (+o.origPrice > 56) {
        o.status = 'CANCELED'
      }
    }
    for (const p of [55.19, 55.87]) {
      orders.set(`R-${p}`, {
        ...orders.get('R-53.16'),
        clientOrderId: `R-${p}`,
        price: `${p}`,
        origPrice: `${p}`,
      })
    }
    bot.settledIds = new Set()
    const res = await bot.replaceVenueCanceled({
      clientOrderId: 'X-64.69',
      dealId: DEAL_ID,
      minigridId: MG,
      typeOrder: TypeOrderEnum.dealGrid,
      side: 'SELL',
      origPrice: '64.69',
      price: '64.69',
      origQty: '1',
      executedQty: '0',
    })
    expect(res).to.equal(false)
    expect(bot.placed).to.deep.equal([])
    expect(bot.cancelled).to.deep.equal([])
    expect(bot.settledIds.has('X-64.69')).to.equal(true)
  })

  it('levels that fit are sent as before (no whole-lot excess)', async () => {
    const { bot, orders } = makeBot(9)
    const pass = await bot.fitExitsToHoldings(SYMBOL, DEAL_ID, {
      new: [line(55.19, 'N1'), line(55.87, 'N2')],
      cancel: [],
    })
    expect(pass.new.map((g: any) => g.price)).to.deep.equal([55.19, 55.87])
    expect(pass.cancel).to.deep.equal([])
    expect(bot.notices).to.deep.equal([])
    expect([...orders.values()].every((o) => o.status === 'NEW')).to.equal(true)
  })
})
