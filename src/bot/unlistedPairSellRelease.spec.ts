process.env.NODE_ENV = 'testing'

/**
 * Spec 473: a deal outlives its pair in the bot's settings, and its coins must
 * still be seen.
 *
 * Replays a worker restart of a spot combo deal on a whole-lot pair that is no
 * longer in the bot's pair list: the near sell was given up for lack of coins,
 * the far one is sent and then taken off to make room, and the near one is
 * offered in the same pass.
 *
 * Drives the REAL `checkAssets`, give-up gate, `sendOrderToExchange`,
 * `onAccountBalanceChanged` and combo `fitExitsToHoldings`; the venue, the
 * stored balance rows and Redis are stubbed. Fixture ids are synthetic.
 */
import { afterEach, before, beforeEach, describe, it } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import {
  BotMarginTypeEnum,
  BotStatusEnum,
  BotType,
  DCADealStatusEnum,
  ExchangeEnum,
  OrderSideEnum,
  StatusEnum,
  StrategyEnum,
  TypeOrderEnum,
} from '../../types'
import RedisClient from '../db/redis'
import { RefusalGiveUp } from './refusalGiveUp'

const H = 60 * 60 * 1000
const D = 24 * H
const REASON = 'Insufficient balance'
const DEAL_PAIR = 'COINUSDT'
const LISTED = 'OTHERUSDT'
const BOT_ID = '000000000000000000000b73'
const DEAL_ID = '000000000000000000000d73'

const store = new Map<string, string>()
let Combo: any

const line = (price: number, minigridId: string) => ({
  newClientOrderId: `L-${price}`,
  minigridId,
  dealId: DEAL_ID,
  side: OrderSideEnum.sell,
  price,
  qty: 1,
  type: TypeOrderEnum.dealGrid,
})

const makeBot = (opts: {
  pairs: string[]
  base: number
  rows: { asset: string; free: number; locked: number }[]
}) => {
  const venue: string[] = []
  const cancelled: string[] = []
  const logs: string[] = []
  const exchangeReads: string[] = []
  const rows = opts.rows
  const coin = () => rows.find((r) => r.asset === 'COIN')!
  /** What the venue holds; the stored rows can lag it. */
  const wallet = { free: coin()?.free ?? 0 }
  let seq = 0

  class TestBot extends Combo {
    botId = BOT_ID
    userId = '000000000000000000000473'
    botType = BotType.combo
    data: any = {
      _id: BOT_ID,
      exchange: ExchangeEnum.bitget,
      exchangeUUID: 'u',
      status: BotStatusEnum.open,
      paperContext: false,
      flags: [],
      settings: {
        pair: opts.pairs,
        strategy: StrategyEnum.long,
        leverage: 1,
        marginType: BotMarginTypeEnum.cross,
      },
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
    get currentLeverage() {
      return 1
    }
    async comboExitLotStep() {
      return 1
    }
    async isBNFCR() {
      return false
    }
    async getUser() {
      return { exchanges: [{ uuid: 'u' }] }
    }
    async getExchangeInfo(p: string) {
      return {
        pair: p,
        priceAssetPrecision: 2,
        baseAsset: {
          name: p.replace('USDT', ''),
          maxMarketAmount: 1e12,
          step: 1,
        },
        quoteAsset: { name: 'USDT', minAmount: 1 },
      }
    }
    async getUserFee() {
      return { maker: 0.001, taker: 0.001 }
    }
    async postUserNotice() {}
    needToSendOrder() {
      return true
    }
    handleLog(m: string) {
      logs.push(m)
    }
    handleDebug() {}
    handleWarn() {}
    handleErrors() {}
    handleOrderErrors() {}
    emit() {}
    updateData() {}
    setOrdersToRedis() {}
    async replaceVenueCanceled(o: any) {
      await this.sendOrderToExchange(order(+o.origPrice, o.minigridId))
      return true
    }
    scheduleMarketClosedRetry(_b: string, delay: number) {
      if (delay === 0) {
        this.pass = this.flushMarketClosed()
      }
    }
    /** The pass as the engine runs it: the holdings cap, cancels, sends. */
    async runPass(
      lines: any[],
      onCancelled: () => void | Promise<void> = () => undefined,
    ) {
      const pass = await this.fitExitsToHoldings(DEAL_PAIR, DEAL_ID, {
        new: lines,
        cancel: [],
      })
      for (const c of pass.cancel) {
        for (const o of this.getOrdersByStatusAndDealId({
          dealId: DEAL_ID,
          status: 'NEW',
        })) {
          if (+o.origPrice === +c.price) {
            this.deleteOrder(o.clientOrderId)
            cancelled.push(`${c.price}`)
            wallet.free += 1
            await onCancelled()
          }
        }
      }
      for (const g of pass.new) {
        await this.sendOrderToExchange(order(g.price, g.minigridId))
      }
    }
  }
  const order = (price: number, minigridId: string) => ({
    clientOrderId: `CMB-GR-${++seq}`,
    symbol: DEAL_PAIR,
    baseAsset: 'COIN',
    quoteAsset: 'USDT',
    side: 'SELL',
    type: 'LIMIT',
    status: 'NEW',
    orderId: '-1',
    origQty: '1',
    executedQty: '0',
    price: `${price}`,
    origPrice: `${price}`,
    exchange: ExchangeEnum.bitget,
    typeOrder: 'dealGrid',
    dealId: DEAL_ID,
    minigridId,
    botId: BOT_ID,
    reduceOnly: false,
  })
  const ok = async () => ({ status: StatusEnum.ok, data: null })
  const bot: any = new TestBot()
  Object.assign(bot, {
    pairs: new Set(opts.pairs),
    exchange: {
      openOrder: async (req: any) => {
        venue.push(`${req.price}`)
        if (wallet.free < 1) {
          return { status: StatusEnum.notok, reason: REASON, data: null }
        }
        wallet.free -= 1
        return {
          status: StatusEnum.ok,
          reason: null,
          data: {
            ...req,
            clientOrderId: req.newClientOrderId,
            origQty: `${req.quantity}`,
            executedQty: '0',
            price: `${req.price}`,
            status: 'NEW',
          },
        }
      },
      getOrder: async () => ({
        status: StatusEnum.notok,
        reason: 'Order not found',
        data: null,
      }),
      getBalance: async () => {
        exchangeReads.push('read')
        return {
          status: StatusEnum.ok,
          data: [{ asset: 'COIN', free: wallet.free, locked: 0 }],
        }
      },
      returnBad: () => (e: Error) => ({
        status: StatusEnum.notok,
        reason: e.message,
        data: null,
      }),
    },
    balancesDb: {
      readData: async () => ({
        status: StatusEnum.ok,
        data: { result: rows.map((r) => ({ ...r, updated: new Date() })) },
      }),
    },
    ordersDb: { createData: ok, updateData: ok, deleteManyData: ok },
    botEventDb: { createData: ok },
    sharedStream: { addOrder: () => undefined, removeOrder: () => undefined },
  })
  const setDeal = (status = DCADealStatusEnum.open) => {
    bot.deals.set(DEAL_ID, {
      deal: {
        _id: DEAL_ID,
        status,
        symbol: { symbol: DEAL_PAIR, baseAsset: 'COIN', quoteAsset: 'USDT' },
        currentBalances: { base: opts.base, quote: 150 },
        settings: {},
      },
    })
    bot.dealStatusMap = new Map([[status, new Set([DEAL_ID])]])
    bot.dealSymbolMap = new Map([[DEAL_PAIR, new Set([DEAL_ID])]])
  }
  setDeal()
  const rest = (price: number, minigridId: string) => {
    const o = order(price, minigridId)
    bot.setOrder({ ...o, orderId: `${price}` })
    return o
  }
  /** The row is written, then announced, as the account writer does. */
  const balanceArrives = async (free: number) => {
    coin().free = free
    await bot.onAccountBalanceChanged('COIN', free)
    await bot.pass
  }
  return {
    bot,
    venue,
    cancelled,
    logs,
    exchangeReads,
    rows,
    wallet,
    setDeal,
    order,
    rest,
    balanceArrives,
  }
}

/** Refused for balance for two days, with no balance readable then. */
const giveUp = async (o: any, free?: number) => {
  for (const at of [Date.now() - 2 * D, Date.now() - H]) {
    await RefusalGiveUp.record(
      BOT_ID,
      o,
      { cls: 'balance', reason: REASON, exchangeUUID: 'u', free },
      at,
    )
  }
}

const listedRows = () => [
  { asset: 'OTHER', free: 0, locked: 0 },
  { asset: 'USDT', free: 500, locked: 0 },
]

describe("a deal's coins are read after its pair leaves the bot (spec 473)", function () {
  this.timeout(240000)
  let original: any
  before(() => {
    Combo = createRequire(__filename)('./comboHelper').default()
  })
  beforeEach(() => {
    store.clear()
    original = (RedisClient as any).getInstance
    ;(RedisClient as any).getInstance = async () => ({
      get: async (k: string) => store.get(k) ?? null,
      set: async (k: string, v: string) => void store.set(k, v),
      del: async (k: string) => void store.delete(k),
    })
  })
  afterEach(() => {
    ;(RedisClient as any).getInstance = original
  })

  /** 58.81 and 64.69 rest, 2.28 held, 0.28 free: the book after a restart. */
  const restarted = async (pairs: string[]) => {
    const h = makeBot({
      pairs,
      base: 2.28,
      rows: [...listedRows(), { asset: 'COIN', free: 0.28, locked: 2 }],
    })
    h.rest(58.81, 'mg2')
    h.rest(64.69, 'mg3')
    await giveUp(h.order(55.19, 'mg1'))
    return h
  }

  for (const [name, pairs] of [
    ['pair removed from the bot', [LISTED]],
    ['pair still in the bot', [LISTED, DEAL_PAIR]],
  ] as [string, string[]][]) {
    it(`§1.1 ${name}: the near sell goes out in the pass that takes the far one off`, async () => {
      const h = await restarted(pairs)
      await h.bot.runPass([line(55.19, 'mg1')], () => h.balanceArrives(1.28))
      expect(h.cancelled).to.deep.equal(['64.69'])
      expect(h.venue).to.deep.equal(['55.19'])
    })

    it(`§1.2 ${name}: the stored balance lags the cancel, the sell goes out when it arrives`, async () => {
      const h = await restarted(pairs)
      await h.bot.runPass([line(55.19, 'mg1')])
      expect(h.cancelled).to.deep.equal(['64.69'])
      expect(h.venue, 'the stored row still says 0.28').to.deep.equal([])
      await h.balanceArrives(1.28)
      expect(h.venue).to.deep.equal(['55.19'])
    })
  }

  it('§1.3 a sell still short of coins stays held', async () => {
    const h = await restarted([LISTED])
    await h.bot.sendOrderToExchange(h.order(55.19, 'mg1'))
    await h.balanceArrives(0.5)
    expect(h.venue).to.deep.equal([])
  })

  it('§1.4 a held grid sell says so at info level, once, with the figures', async () => {
    const h = await restarted([LISTED])
    await h.bot.sendOrderToExchange(h.order(55.19, 'mg1'))
    await h.bot.sendOrderToExchange(h.order(55.19, 'mg1'))
    const held = h.logs.filter((l) => l.includes('held at 55.19'))
    expect(held).to.have.length(1)
    expect(held[0]).to.contain('needs 1 COIN')
    expect(held[0]).to.contain('0.28 free')
  })

  it('§1.4 an unreadable balance is named, not shown as 0', async () => {
    const h = await restarted([LISTED])
    h.rows.splice(2, 1)
    await h.bot.sendOrderToExchange(h.order(55.19, 'mg1'))
    const held = h.logs.filter((l) => l.includes('held at 55.19'))
    expect(held).to.have.length(1)
    expect(held[0]).to.contain('no stored balance')
  })

  it('§2.1 a deal pair with no stored row adds no exchange read', async () => {
    const h = makeBot({ pairs: [LISTED], base: 1, rows: listedRows() })
    const seen = await h.bot.checkAssets(true)
    expect([...seen.keys()].sort()).to.deep.equal(['OTHER', 'USDT'])
    expect(h.exchangeReads).to.have.length(0)
  })

  it('§2.2 a live read returns the coins of the open deal too', async () => {
    const h = await restarted([LISTED])
    const seen = await h.bot.checkAssets(true, true)
    expect(seen.get('COIN')?.free).to.equal(0.28)
  })

  it('§2.3 a closed deal adds nothing, and the bot pair list is unchanged', async () => {
    const h = await restarted([LISTED])
    h.setDeal(DCADealStatusEnum.closed)
    const seen = await h.bot.checkAssets(true)
    expect(seen.has('COIN')).to.equal(false)
    h.setDeal()
    await h.bot.checkAssets(true)
    expect([...h.bot.pairs]).to.deep.equal([LISTED])
  })
})
