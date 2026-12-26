process.env.NODE_ENV = 'testing'

/**
 * Spec `408` — trailing in the order execution block, engine side.
 *
 * Drives the REAL engine methods on an `Object.create`-d DCA helper (and a
 * subclassed combo helper): trailing add / reduce funds (§5), trailing entry
 * hold / fire / expiry / drop (§4.1), trailing DCA wait start / join / fire
 * (§4.2), the trailing TP / SL fire execution (§6.2) and the combo trailing
 * take profit on net profit % (§6.3). Price, saves and venue sends are
 * stubbed. Fixture ids are synthetic.
 *
 * Run: mocha from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import {
  CloseDCATypeEnum,
  DCACloseTriggerEnum,
  OrderSizeTypeEnum,
  StatusEnum,
  TrailingModeEnum,
  TypeOrderEnum,
} from '../../../types'
import { MathHelper } from '../../utils/math'
import { comboPriceForTarget } from '../combo/tpSolve'
import MainBot from '../main'
import createDCABotHelper from '../dcaHelper'

const Helper: any = createDCABotHelper(MainBot as any)
const DEAL_ID = '000000000000000000000d01'
const SYMBOL = 'BTCUSDT'

const makeBot = (opts: { price?: number; settings?: any; deal?: any } = {}) => {
  const bot: any = Object.create(Helper.prototype)
  const events: any[] = []
  const saves: any[] = []
  const botSaves: any[] = []
  const deal: any = {
    _id: DEAL_ID,
    status: 'open',
    symbol: { symbol: SYMBOL, baseAsset: 'BTC', quoteAsset: 'USDT' },
    currentBalances: { base: 1, quote: 100000 },
    initialBalances: { base: 1, quote: 100000 },
    levels: { all: 4, complete: 1 },
    settings: {},
    ...(opts.deal ?? {}),
  }
  const full: any = {
    deal,
    initialOrders: [],
    currentOrders: [95, 90, 85].map((p, i) => ({
      price: p,
      qty: 1,
      side: 'BUY',
      type: TypeOrderEnum.dealRegular,
      newClientOrderId: `D-RO-${i + 1}`,
      levelNumber: i + 1,
      number: i + 1,
      dealId: DEAL_ID,
    })),
    previousOrders: [],
  }
  bot.botId = 'b'
  bot.userId = 'u'
  bot.botType = 'dca'
  bot.combo = false
  bot.isLong = true
  bot.hedge = false
  bot.math = new MathHelper()
  bot.stopsInFlight = 0
  bot.data = {
    exchange: 'binance',
    exchangeUUID: 'x',
    status: 'open',
    settings: { pair: [SYMBOL], ...(opts.settings ?? {}) },
    trailEntries: [],
  }
  bot.fundsTriggerWatch = new Map()
  bot.fundsTriggerFiring = new Set()
  bot.dealsDCAByMarket = new Map()
  bot.dealsByMarketProcessing = new Set()
  bot.state = { price: opts.price ?? 100 }
  bot.startMethod = () => 'm'
  bot.endMethod = () => undefined
  bot.handleDebug = () => undefined
  bot.handleLog = () => undefined
  bot.handleWarn = () => undefined
  bot.handleErrors = () => undefined
  bot.checkDealsPriceExtremum = () => undefined
  bot.getOrderFromMap = () => undefined
  bot.getDeal = (id: string) => (id === DEAL_ID ? full : undefined)
  bot.getOpenDeals = () => [full]
  Object.defineProperty(bot, 'allDealsData', { get: () => [full] })
  bot.saveDeal = async (_d: any, fields: any) => {
    saves.push(fields)
    Object.assign(deal, fields)
  }
  bot.updateData = (fields: any) => botSaves.push(fields)
  bot.botEventDb = {
    createData: (e: any) => {
      events.push(e)
      return Promise.resolve({ status: StatusEnum.ok })
    },
  }
  bot.getLatestPrice = async () => bot.state.price
  bot.getExchangeInfo = async () => ({
    pair: SYMBOL,
    baseAsset: { name: 'BTC', step: 0.00001, minAmount: 0.00001 },
    quoteAsset: { name: 'USDT', minAmount: 5 },
    priceAssetPrecision: 2,
  })
  bot.getAggregatedSettings = async () => ({
    pair: [SYMBOL],
    useDca: true,
    ...bot.data.settings,
  })
  return { bot, deal, full, events, saves, botSaves }
}

const addSettings = (execution: any, triggerPrice?: string): any => ({
  qty: '50',
  asset: OrderSizeTypeEnum.quote,
  useLimitPrice: false,
  execution,
  ...(triggerPrice ? { triggerPrice } : {}),
})

describe('spec 408 §5 — trailing add / reduce funds', () => {
  it('no trigger price: trails at once, nothing sent; fires on the turn with the stage mode', async () => {
    const { bot, deal } = makeBot({ price: 100 })
    const sent: any[] = []
    const real = bot.addDealFunds.bind(bot)
    await real('b', DEAL_ID, addSettings({ mode: 'chase', trail: true, trailPerc: 1 }))
    expect(deal.fundsTriggers).to.have.length(1)
    const t = deal.fundsTriggers[0]
    expect(t.triggerPrice).to.equal(0)
    expect(t.trail.startedAt).to.be.greaterThan(0)
    expect(t.trail.best).to.equal(100)
    bot.addDealFunds = async (_b: string, _id: string, s: any) => {
      sent.push({ s, stored: (deal.fundsTriggers ?? []).length })
    }
    await bot.checkFundsTriggers(98, SYMBOL)
    expect(deal.fundsTriggers[0].trail.best).to.equal(98)
    await bot.checkFundsTriggers(98.97, SYMBOL)
    expect(sent).to.have.length(0)
    await bot.checkFundsTriggers(98.98, SYMBOL)
    await new Promise((r) => setImmediate(r))
    expect(sent).to.have.length(1)
    // Removed before it was sent; the trail is not passed on.
    expect(sent[0].stored).to.equal(0)
    expect(sent[0].s.execution).to.deep.equal({ mode: 'chase' })
  })

  it('with a trigger price: waits for it, then starts trailing (no fire on that update)', async () => {
    const { bot, deal } = makeBot({ price: 100 })
    await bot.addDealFunds(
      'b',
      DEAL_ID,
      addSettings({ mode: 'market', trail: true, trailPerc: 1 }, '95'),
    )
    const t0 = deal.fundsTriggers[0]
    expect(t0.trail.startedAt).to.equal(0)
    expect(t0.direction).to.equal('down')
    const sent: any[] = []
    bot.addDealFunds = async (_b: string, _id: string, s: any) => sent.push(s)
    await bot.checkFundsTriggers(96, SYMBOL)
    expect(deal.fundsTriggers[0].trail.startedAt).to.equal(0)
    await bot.checkFundsTriggers(95, SYMBOL)
    expect(deal.fundsTriggers[0].trail.startedAt).to.be.greaterThan(0)
    expect(deal.fundsTriggers[0].trail.best).to.equal(95)
    expect(sent).to.have.length(0)
    await bot.checkFundsTriggers(96, SYMBOL)
    await new Promise((r) => setImmediate(r))
    expect(sent).to.have.length(1)
    expect(sent[0].execution).to.deep.equal({ mode: 'market' })
  })

  it('reduce funds trails the high (sell side for a long)', async () => {
    const { bot, deal } = makeBot({ price: 100 })
    await bot.reduceDealFunds(
      'b',
      DEAL_ID,
      addSettings({ mode: 'market', trail: true, trailPerc: 2 }),
    )
    const sent: any[] = []
    bot.reduceDealFunds = async (_b: string, _id: string, s: any) => sent.push(s)
    await bot.checkFundsTriggers(103, SYMBOL)
    expect(deal.fundsTriggers[0].trail.best).to.equal(103)
    await bot.checkFundsTriggers(100.95, SYMBOL)
    expect(sent).to.have.length(0)
    await bot.checkFundsTriggers(100.9, SYMBOL)
    await new Promise((r) => setImmediate(r))
    expect(sent).to.have.length(1)
  })

  it('expiry cancel removes the trigger with a bot message; market sends at market', async () => {
    for (const onExpire of ['cancel', 'market'] as const) {
      const { bot, deal, events } = makeBot({ price: 100 })
      await bot.addDealFunds(
        'b',
        DEAL_ID,
        addSettings({
          mode: 'chase',
          trail: true,
          trailExpireMin: 1,
          trailOnExpire: onExpire,
        }),
      )
      deal.fundsTriggers[0].trail.startedAt -= 61_000
      bot.setDealForFundsTriggers(bot.getDeal(DEAL_ID))
      const sent: any[] = []
      bot.addDealFunds = async (_b: string, _id: string, s: any) => sent.push(s)
      await bot.checkFundsTriggers(99, SYMBOL)
      await new Promise((r) => setImmediate(r))
      expect(deal.fundsTriggers ?? []).to.have.length(0)
      if (onExpire === 'cancel') {
        expect(sent).to.have.length(0)
        expect(events.some((e) => /Trailing add funds cancelled/.test(e.description))).to.equal(true)
      } else {
        expect(sent).to.have.length(1)
        expect(sent[0].execution).to.deep.equal({ mode: 'market' })
      }
    }
  })

  it('the existing cancel path cancels a trailing trigger', async () => {
    const { bot, deal } = makeBot({ price: 100 })
    await bot.addDealFunds('b', DEAL_ID, addSettings({ mode: 'market', trail: true }))
    const id = deal.fundsTriggers[0].id
    await bot.cancelPendingAddFundsDealOrder('b', DEAL_ID, id)
    expect(deal.fundsTriggers ?? []).to.have.length(0)
  })
})

describe('spec 408 §4.1 — trailing entry', () => {
  const entrySettings = {
    entryExecution: { mode: 'market', trail: true, trailPerc: 1 },
  }

  it('hold persists one entry per symbol; fire removes it first, then runs the start', async () => {
    const { bot, botSaves, events } = makeBot({ price: 100, settings: entrySettings })
    await bot.holdTrailEntry(SYMBOL, { trigger: 'webhook', skip: false, dynamic: false }, bot.data.settings)
    await bot.holdTrailEntry(SYMBOL, { trigger: 'asap', skip: false, dynamic: false }, bot.data.settings)
    expect(bot.data.trailEntries).to.have.length(1)
    expect(bot.data.trailEntries[0]).to.include({ symbol: SYMBOL, best: 100, startTrigger: 'webhook' })
    expect(botSaves.at(-1).trailEntries).to.have.length(1)
    expect(events[0].description).to.match(/Trailing base order on BTCUSDT started/)
    const starts: any[] = []
    bot.openNewDeal = async (...args: any[]) => {
      starts.push({
        args,
        stored: bot.data.trailEntries.length,
        firing: bot.trailEntryFiring.has(SYMBOL),
        market: bot.trailEntryForceMarket.has(SYMBOL),
      })
    }
    await bot.checkTrails(98, SYMBOL)
    expect(bot.data.trailEntries[0].best).to.equal(98)
    await bot.checkTrails(98.97, SYMBOL)
    expect(starts).to.have.length(0)
    await bot.checkTrails(98.98, SYMBOL)
    await new Promise((r) => setImmediate(r))
    expect(starts).to.have.length(1)
    expect(starts[0]).to.include({ stored: 0, firing: true, market: false })
    expect(starts[0].args[1]).to.equal(SYMBOL)
    expect(starts[0].args[6]).to.equal('webhook')
    expect(bot.trailEntryFiring.has(SYMBOL)).to.equal(false)
  })

  it('expiry: cancel drops with an info message; market starts at market', async () => {
    for (const onExpire of ['cancel', 'market'] as const) {
      const { bot, events } = makeBot({
        price: 100,
        settings: {
          entryExecution: {
            mode: 'chase',
            trail: true,
            trailExpireMin: 1,
            trailOnExpire: onExpire,
          },
        },
      })
      await bot.holdTrailEntry(SYMBOL, { skip: false, dynamic: false }, bot.data.settings)
      bot.data.trailEntries[0].expiresAt = Date.now() - 1
      const starts: any[] = []
      bot.openNewDeal = async () => starts.push(bot.trailEntryForceMarket.has(SYMBOL))
      await bot.checkTrails(99, SYMBOL)
      await new Promise((r) => setImmediate(r))
      expect(bot.data.trailEntries).to.have.length(0)
      if (onExpire === 'cancel') {
        expect(starts).to.have.length(0)
        expect(events.some((e) => /cancelled: price did not turn back/.test(e.description))).to.equal(true)
      } else {
        expect(starts).to.deep.equal([true])
      }
    }
  })

  it('a stopped bot, a removed pair or trailing switched off drops the entry', async () => {
    const cases: ((bot: any) => void)[] = [
      (bot) => (bot.data.status = 'closed'),
      (bot) => (bot.data.settings.pair = ['ETHUSDT']),
      (bot) => (bot.data.settings.entryExecution = { mode: 'market' }),
    ]
    for (const mutate of cases) {
      const { bot } = makeBot({ price: 100, settings: { ...entrySettings } })
      await bot.holdTrailEntry(SYMBOL, { skip: false, dynamic: false }, bot.data.settings)
      mutate(bot)
      bot.openNewDeal = async () => {
        throw new Error('must not start')
      }
      await bot.checkTrails(105, SYMBOL)
      expect(bot.data.trailEntries).to.have.length(0)
    }
  })

  it('not on combo bots, hedge legs or Signal Bots', () => {
    const { bot } = makeBot()
    const s = { entryExecution: { mode: 'market', trail: true } }
    expect(bot.entryTrailOn(s)).to.equal(true)
    bot.combo = true
    expect(bot.entryTrailOn(s)).to.equal(false)
    bot.combo = false
    bot.data.parentBotId = 'p'
    expect(bot.entryTrailOn(s)).to.equal(false)
    bot.data.parentBotId = undefined
    bot.data.settings.type = 'signal'
    expect(bot.entryTrailOn(s)).to.equal(false)
  })
})

describe('spec 408 §4.2 — trailing DCA orders', () => {
  const dcaSettings = { dcaExecution: { mode: 'market', trail: true, trailPerc: 1 } }

  it('a level reached starts the wait; a further level joins; the watch skips waiting levels', async () => {
    const { bot, deal, full } = makeBot({ price: 95, settings: dcaSettings })
    bot.dealsDCAByMarket.set(DEAL_ID, 95)
    await bot.joinDcaTrail(full, full.currentOrders[0], 95, bot.data.settings)
    expect(deal.dcaTrail.best).to.equal(95)
    expect(deal.dcaTrail.levels).to.deep.equal([1])
    expect(bot.dealsDCAByMarket.get(DEAL_ID)).to.equal(90)
    await bot.joinDcaTrail(full, full.currentOrders[1], 90, bot.data.settings)
    expect(deal.dcaTrail.levels).to.deep.equal([1, 2])
    expect(deal.dcaTrail.best).to.equal(95)
    expect(bot.dealsDCAByMarket.get(DEAL_ID)).to.equal(85)
    // Joining twice is a no-op.
    await bot.joinDcaTrail(full, full.currentOrders[1], 90, bot.data.settings)
    expect(deal.dcaTrail.levels).to.deep.equal([1, 2])
  })

  it('fires on the turn: the wait is cleared first, then each level is sent in order', async () => {
    const { bot, deal, full } = makeBot({ price: 95, settings: dcaSettings })
    await bot.joinDcaTrail(full, full.currentOrders[0], 95, bot.data.settings)
    await bot.joinDcaTrail(full, full.currentOrders[1], 90, bot.data.settings)
    const sent: any[] = []
    bot.sendDcaLevelAtMarket = async (_d: any, o: any) =>
      sent.push({ level: o.levelNumber, stored: !!deal.dcaTrail })
    bot.isDealForDCAByMarketCheck = async () => true
    await bot.checkTrails(89, SYMBOL)
    expect(deal.dcaTrail.best).to.equal(89)
    await bot.checkTrails(89.88, SYMBOL)
    expect(sent).to.have.length(0)
    await bot.checkTrails(89.9, SYMBOL)
    expect(sent).to.deep.equal([
      { level: 1, stored: false },
      { level: 2, stored: false },
    ])
    expect(deal.dcaTrail).to.equal(undefined)
    expect(bot.dcaTrailDeals.has(DEAL_ID)).to.equal(false)
  })

  it('trailing switched off drops the wait', async () => {
    const { bot, deal, full } = makeBot({ price: 95, settings: { ...dcaSettings } })
    await bot.joinDcaTrail(full, full.currentOrders[0], 95, bot.data.settings)
    bot.data.settings.dcaExecution = { mode: 'market' }
    bot.isDealForDCAByMarketCheck = async () => false
    await bot.checkTrails(94, SYMBOL)
    expect(deal.dcaTrail).to.equal(undefined)
  })

  it('restore: trailing on cancels the DCA orders resting on the exchange', async () => {
    const { bot } = makeBot({ price: 95, settings: dcaSettings })
    const cancelled: string[] = []
    bot.getOrdersByStatusAndDealId = () => [
      { clientOrderId: 'a', typeOrder: TypeOrderEnum.dealRegular },
      { clientOrderId: 'tp', typeOrder: TypeOrderEnum.dealTP },
    ]
    bot.cancelOrderOnExchange = async (o: any) => cancelled.push(o.clientOrderId)
    await bot.restoreTrailState()
    expect(cancelled).to.deep.equal(['a'])
  })

  it('DCA by market carries the unplaced ladder (no DCA order rests in advance)', async () => {
    const real = Helper.prototype.getAggregatedSettings
    const { bot } = makeBot({ settings: dcaSettings })
    bot.replaceBotSettings = async (s: any) => s
    const s = await real.call(bot)
    expect(s.dcaByMarket).to.equal(true)
    bot.data.settings.dcaExecution = { mode: 'market' }
    expect((await real.call(bot)).dcaByMarket).to.not.equal(true)
  })
})

describe('spec 408 §6.2 — trailing take profit / stop loss fire execution', () => {
  it('take profit uses tpExecution, stop loss slExecution; a stored limit runs as market', async () => {
    const { bot } = makeBot()
    const settings: any = {}
    bot.getAggregatedSettings = async () => settings
    const ttp = { _id: 'x', trailingMode: TrailingModeEnum.ttp }
    const tsl = { _id: 'x', trailingMode: TrailingModeEnum.tsl }
    expect(bot.trailingCloseStage(ttp, DCACloseTriggerEnum.trailing)).to.equal('tp')
    expect(bot.trailingCloseStage(tsl, DCACloseTriggerEnum.trailing)).to.equal('sl')
    expect(bot.trailingCloseStage(ttp, DCACloseTriggerEnum.tp)).to.equal(undefined)
    // Absent: market, as before this spec.
    expect(await bot.trailingCloseType(ttp)).to.equal(CloseDCATypeEnum.closeByMarket)
    settings.tpExecution = { mode: 'chase', repriceSec: 10 }
    settings.slExecution = { mode: 'market' }
    expect(await bot.trailingCloseType(ttp)).to.equal(CloseDCATypeEnum.closeByLimit)
    expect(await bot.trailingCloseType(tsl)).to.equal(CloseDCATypeEnum.closeByMarket)
    settings.tpExecution = { mode: 'limit', timeoutSec: 0 }
    expect(await bot.trailingCloseType(ttp)).to.equal(CloseDCATypeEnum.closeByMarket)
    settings.slExecution = { mode: 'chase' }
    expect(await bot.trailingCloseType(tsl)).to.equal(CloseDCATypeEnum.closeByLimit)
  })
})

describe('spec 408 §6.3 — combo trailing take profit on net profit %', () => {
  let ComboHelper: any
  before(function () {
    this.timeout(240000)
    ComboHelper = createRequire(__filename)('../comboHelper').default()
  })

  const DEAL = '000000000000000000000d02'
  const build = (
    pnlAt: (price: number) => number,
    tpPerc = '3',
    trailingTpPerc = '1',
  ) => {
    const closed: any[] = []
    const saves: any[] = []
    const solve = {
      isLong: true,
      profitBase: false,
      initialBalances: { base: 0, quote: 100 },
      currentBalances: { base: 1, quote: 0 },
      profit: 0,
      funding: 0,
      fullFee: 0,
      fee: 0,
      denominator: 100,
    }
    const deal: any = {
      _id: DEAL,
      status: 'open',
      symbol: { symbol: SYMBOL },
      settings: {},
      profit: {},
    }
    const full = { deal, closeBySl: false, initialOrders: [], currentOrders: [] }
    class TestBot extends (ComboHelper as any) {
      botId = 'b'
      userId = 'u'
      botType = 'combo'
      combo = true
      data: any = { settings: { pair: [SYMBOL] }, status: 'open', flags: [] }
      lastFilledOrderMap = new Map<string, any>()
      botEventDb = { createData: async () => ({ status: StatusEnum.ok }) }
      getDeal(id?: string) {
        return id === DEAL ? full : undefined
      }
      getOpenDeals() {
        return [full]
      }
      async getAggregatedSettings() {
        return {
          useSl: false,
          useTp: true,
          trailingTp: true,
          trailingTpPerc,
          // Spec 408 §12.1: the owner opted in.
          comboTrailOptIn: true,
          tpPerc,
          dealCloseCondition: 'tp',
        }
      }
      async claculateTpSlFromPrice(_d: any, price: number) {
        return pnlAt(price) / 100
      }
      // Net profit % = price − 100 in the combo P&L model: one coin bought
      // for 100, no grid profit / funding / fees, usage 100.
      async tpSolveInput() {
        return { ...solve }
      }
      async saveDeal(_d: any, fields: any) {
        saves.push(fields)
        Object.assign(deal, fields)
      }
      async triggerStopLossCombo(id: string, sl: boolean, tp: boolean, trailing: boolean) {
        closed.push({ id, sl, tp, trailing })
      }
      handleLog() {}
      handleDebug() {}
      handleWarn() {}
      handleErrors() {}
    }
    const bot = new (TestBot as any)()
    bot.isLong = true
    bot.allowedMethods.add('checkDealsStopLoss')
    // The take profit level the plain combo TP would close at.
    bot.dealsForStopLossCombo = new Map([[DEAL, { tp: 103, sl: 0 }]])
    let t = 1
    const tick = async (price: number) => {
      bot.setLastStreamData(SYMBOL, { price, time: t++ })
      await bot.unrealizedProfit()
    }
    return { bot, deal, closed, tick, saves, solve }
  }

  it('stores the fire price from the combo P&L model and refreshes it only when it moves', async () => {
    const { deal, tick, saves, solve, closed } = build((p) => p - 100)
    await tick(103.1)
    expect(saves).to.have.length(1)
    expect(deal.comboTrail.firePrice).to.be.closeTo(
      comboPriceForTarget(solve, deal.comboTrail.fireAt / 100) as number,
      1e-9,
    )
    expect(deal.comboTrail.firePrice).to.be.closeTo(102.1, 1e-9)
    // Nothing moved: no save on the tick.
    await tick(102.8)
    await tick(102.8)
    expect(saves).to.have.length(1)
    // Funding / a grid fill changes the deal: profit at 102.8 is now 3.0 %
    // (below the 3.1 peak, so the peak stays), and the fire price moves.
    solve.funding = 0.2
    await tick(102.8)
    expect(saves).to.have.length(2)
    expect(deal.comboTrail.peak).to.be.closeTo(3.1, 1e-9)
    expect(deal.comboTrail.firePrice).to.be.closeTo(
      comboPriceForTarget(solve, deal.comboTrail.fireAt / 100) as number,
      1e-9,
    )
    expect(deal.comboTrail.firePrice).to.be.closeTo(101.9, 1e-9)
    await tick(102.8)
    expect(saves).to.have.length(2)
    expect(closed).to.deep.equal([])
  })

  it('arms at the take profit without closing, tracks the peak, fires at peak − 1 point', async () => {
    // price = net profit % + 100, so the path reads as profit.
    const { deal, closed, tick } = build((p) => p - 100)
    await tick(103.1)
    expect(closed).to.deep.equal([])
    expect(deal.comboTrail.peak).to.be.closeTo(3.1, 1e-9)
    await tick(104.5)
    expect(deal.comboTrail.peak).to.be.closeTo(4.5, 1e-9)
    expect(deal.comboTrail.fireAt).to.be.closeTo(3.5, 1e-9)
    await tick(103.6)
    expect(closed).to.deep.equal([])
    await tick(103.4)
    expect(closed).to.deep.equal([{ id: DEAL, sl: false, tp: true, trailing: true }])
    // Not stored in the price fields other readers draw.
    expect(deal.trailingLevel).to.equal(undefined)
  })

  it('break-even floor: profit at 0 disarms when the fire level is not above 0', async () => {
    // TP 1 %, trailing 2 points: peak 1.5 → fire level −0.5, never fires.
    const pnl = new Map<number, number>([
      [101.5, 1.5],
      [100, 0],
      [101.2, 1.2],
    ])
    const { deal, closed, tick } = build((p) => pnl.get(p) ?? p - 100, '1', '2')
    await tick(101.5)
    expect(deal.comboTrail.peak).to.be.closeTo(1.5, 1e-9)
    await tick(100)
    expect(deal.comboTrail).to.equal(null)
    expect(closed).to.deep.equal([])
    await tick(101.2)
    expect(deal.comboTrail.peak).to.be.closeTo(1.2, 1e-9)
  })

  it('a gap from above the fire level straight below 0 closes the deal', async () => {
    const pnl = new Map<number, number>([
      [104.5, 4.5],
      [99, -1],
    ])
    const { closed, tick } = build((p) => pnl.get(p) ?? p - 100)
    await tick(104.5)
    await tick(99)
    expect(closed).to.deep.equal([{ id: DEAL, sl: false, tp: true, trailing: true }])
  })
})

describe('spec 408 §4.2 — trailing DCA fire as a chasing limit', () => {
  const chaseSettings = {
    dcaExecution: {
      mode: 'chase',
      trail: true,
      trailPerc: 1,
      repriceSec: 10,
      maxChasePerc: 0,
      timeoutSec: 30,
    },
  }

  const setup = () => {
    const env = makeBot({ price: 95, settings: chaseSettings })
    const { bot } = env
    const orders = new Map<string, any>()
    // Every row ever placed, as the orders collection holds them.
    const stored = new Map<string, any>()
    const sent: any[] = []
    const cancels: string[] = []
    const booked: any[] = []
    let n = 0
    bot.getLastStreamData = () => ({ price: bot.state.price })
    bot.chasePrice = async (_s: string, _side: string, last: number) => last - 0.01
    bot.getOrderId = (p: string) => `${p}-${++n}`
    bot.baseAssetPrecision = async () => 5
    bot.isDealForDCAByMarketCheck = async () => true
    bot.holdDcaOrderAgainstOpposingPosition = async () => false
    bot.holdForTokenRatioChange = async () => false
    bot.holdForSpotShortfall = async () => false
    bot.processedFilled = new Map()
    bot.ordersInBetweenUpdates = new Set()
    bot.findOwnOrder = async (id: string) => stored.get(id)
    bot.getOrderFromMap = (id: string) => orders.get(id)
    bot.convertGridToOrder = (g: any, a: any) => ({
      clientOrderId: g.newClientOrderId,
      origQty: `${g.qty}`,
      executedQty: '0',
      price: `${g.price}`,
      origPrice: `${g.price}`,
      side: 'BUY',
      type: a.type,
      dealId: a.dealId,
      typeOrder: TypeOrderEnum.dealRegular,
      symbol: SYMBOL,
      status: 'NEW',
    })
    bot.sendOrderToExchange = async (o: any) => {
      sent.push({ ...o })
      const row =
        o.type === 'MARKET'
          ? { ...o, status: 'FILLED', executedQty: o.origQty }
          : { ...o, status: 'NEW' }
      if (row.status === 'NEW') orders.set(o.clientOrderId, row)
      stored.set(o.clientOrderId, row)
      return row
    }
    bot.processFilledOrder = (o: any) => booked.push({ filled: o.clientOrderId })
    bot.updateDeal = async (_b: string, o: any) =>
      booked.push({ part: o.clientOrderId, qty: o.executedQty })
    bot.handleUnknownOrder = async () => undefined
    bot.cancelOrderOnExchange = async (o: any) => {
      cancels.push(o.clientOrderId)
      const row = orders.get(o.clientOrderId)
      const out = row?.filledMeanwhile
        ? { ...row, status: 'FILLED', executedQty: row.origQty }
        : { ...row, status: 'CANCELED', executedQty: row?.cancelExecuted ?? '0' }
      orders.delete(o.clientOrderId)
      stored.set(o.clientOrderId, out)
      return out
    }
    const stopTimers = () => {
      for (const t of bot.dcaChaseTimers?.values() ?? []) clearTimeout(t)
      bot.dcaChaseTimers?.clear()
    }
    /** The venue fills a resting chase order in full; the fill path runs. */
    const fillFull = (id: string) => {
      const row = { ...stored.get(id), status: 'FILLED' }
      row.executedQty = row.origQty
      orders.delete(id)
      stored.set(id, row)
      bot.onDcaChaseFilled(DEAL_ID, row)
    }
    /** DCA levels the deal counts from its order rows. */
    const levelsCounted = () =>
      [...stored.values()].filter((o) => bot.countsAsLevelFill(env.deal, o)).length
    return { ...env, orders, stored, sent, cancels, booked, stopTimers, fillFull, levelsCounted }
  }

  const fire = async (env: any, levels = [0]) => {
    const { bot, full } = env
    for (const i of levels) {
      await bot.joinDcaTrail(full, full.currentOrders[i], full.currentOrders[i].price, bot.data.settings)
    }
    bot.state.price = 89
    await bot.checkTrails(89, SYMBOL)
    bot.state.price = 90
    await bot.checkTrails(90, SYMBOL)
    env.stopTimers()
  }

  it('fire → limit at the book → re-price → timeout → the rest at market', async () => {
    const env = setup()
    const { bot, deal, sent, cancels } = env
    await fire(env)
    expect(deal.dcaTrail).to.equal(undefined)
    expect(sent).to.have.length(1)
    expect(sent[0]).to.include({ type: 'LIMIT', price: '89.99', origQty: '1' })
    // The ladder price is kept as the order's own level price.
    expect(sent[0].origPrice).to.equal('95')
    expect(deal.dcaChase.levels[0]).to.include({ level: 1, remaining: 1, orderId: sent[0].clientOrderId })
    // Re-price: cancelled and re-placed with a fresh id at the new book.
    bot.state.price = 90.5
    await bot.tickDcaChase(DEAL_ID)
    env.stopTimers()
    expect(cancels).to.deep.equal([sent[0].clientOrderId])
    expect(sent).to.have.length(2)
    expect(sent[1].type).to.equal('LIMIT')
    expect(sent[1].price).to.equal('90.49')
    expect(sent[1].clientOrderId).to.not.equal(sent[0].clientOrderId)
    // Timeout: the rest goes at market and the chase ends.
    deal.dcaChase.startedAt -= 31_000
    await bot.tickDcaChase(DEAL_ID)
    env.stopTimers()
    expect(cancels).to.have.length(2)
    expect(sent).to.have.length(3)
    expect(sent[2]).to.include({ type: 'MARKET', origQty: '1' })
    expect(deal.dcaChase).to.equal(undefined)
    expect(bot.dcaChaseTimers?.size ?? 0).to.equal(0)
  })

  it('never chases past maxChasePerc from the fire price', async () => {
    const env = setup()
    env.bot.data.settings.dcaExecution = { ...chaseSettings.dcaExecution, maxChasePerc: 0.5 }
    await fire(env)
    env.bot.state.price = 95
    await env.bot.tickDcaChase(DEAL_ID)
    env.stopTimers()
    // 90 × 1.005
    expect(+env.sent[1].price).to.equal(90.45)
  })

  it('a part filled before the re-price is booked once; only the rest is re-placed', async () => {
    const env = setup()
    const { bot, deal, sent, booked, orders } = env
    await fire(env)
    orders.get(sent[0].clientOrderId).cancelExecuted = '0.4'
    await bot.tickDcaChase(DEAL_ID)
    env.stopTimers()
    expect(booked).to.deep.equal([{ part: sent[0].clientOrderId, qty: '0.4' }])
    // The part is not a level of its own.
    expect(deal.dcaChaseParts).to.include(sent[0].clientOrderId)
    expect(sent[1].origQty).to.equal('0.6')
    expect(deal.dcaChase.levels[0].remaining).to.equal(0.6)
    // The re-placed rest fills: the chase ends; the level counts once.
    env.fillFull(sent[1].clientOrderId)
    await new Promise((r) => setImmediate(r))
    expect(deal.dcaChase).to.equal(undefined)
    expect(env.levelsCounted()).to.equal(1)
  })

  it('the deal closing mid-chase cancels the chase order and sends nothing more', async () => {
    const env = setup()
    const { bot, deal, sent, cancels } = env
    await fire(env)
    deal.status = 'closed'
    await bot.tickDcaChase(DEAL_ID)
    env.stopTimers()
    expect(cancels).to.deep.equal([sent[0].clientOrderId])
    expect(sent).to.have.length(1)
    expect(deal.dcaChase).to.equal(undefined)
  })

  it('two levels firing at once: one limit each at its planned size, both chased', async () => {
    const env = setup()
    const { bot, deal, sent, cancels } = env
    env.full.currentOrders[1].qty = 2
    await fire(env, [0, 1])
    expect(sent.map((o: any) => [o.type, o.origQty, o.price])).to.deep.equal([
      ['LIMIT', '1', '89.99'],
      ['LIMIT', '2', '89.99'],
    ])
    expect(deal.dcaChase.levels.map((l: any) => l.level)).to.deep.equal([1, 2])
    // Level 1 fills; only level 2 is re-priced.
    env.fillFull(sent[0].clientOrderId)
    bot.processedFilled.set(DEAL_ID, new Set([sent[0].clientOrderId]))
    await bot.tickDcaChase(DEAL_ID)
    env.stopTimers()
    expect(cancels).to.deep.equal([sent[1].clientOrderId])
    expect(sent).to.have.length(3)
    expect(sent[2].origQty).to.equal('2')
    env.fillFull(sent[2].clientOrderId)
    expect(env.levelsCounted()).to.equal(2)
  })

  it('a chasing level is in flight: the watch skips it and it is never joined again', async () => {
    const env = setup()
    const { bot, deal, full } = env
    await fire(env)
    expect(bot.isDcaChaseLevel(deal, 1)).to.equal(true)
    await bot.joinDcaTrail(full, full.currentOrders[0], 94, bot.data.settings)
    expect(deal.dcaTrail).to.equal(undefined)
    // The next level is watched instead.
    expect(bot.getDealDCAByMarketToCheck(full)).to.equal(90)
    // A venue cancel of a chase order is not placed back at the level.
    expect(
      bot.replacesVenueCancel({
        typeOrder: TypeOrderEnum.dealRegular,
        dealId: DEAL_ID,
        clientOrderId: deal.dcaChase.levels[0].orderId,
      }),
    ).to.equal(false)
  })

  it('restart: the chase is not resumed; its order is cancelled and the rest goes at market', async () => {
    const env = setup()
    const { bot, deal, sent, cancels } = env
    await fire(env)
    bot.getOrdersByStatusAndDealId = () => []
    await bot.restoreTrailState()
    env.stopTimers()
    expect(cancels).to.deep.equal([sent[0].clientOrderId])
    expect(sent.at(-1)).to.include({ type: 'MARKET', origQty: '1' })
    expect(deal.dcaChase).to.equal(undefined)
  })

  describe('a DCA level counts once, on its last piece', () => {
    it('(c) a full fill of the chase order counts the level once', async () => {
      const env = setup()
      await fire(env)
      const id = env.sent[0].clientOrderId
      // Marked a part before it was sent.
      expect(env.deal.dcaChaseParts).to.deep.equal([id])
      expect(env.levelsCounted()).to.equal(0)
      env.fillFull(id)
      expect(env.deal.dcaChaseParts).to.deep.equal([])
      expect(env.levelsCounted()).to.equal(1)
      await new Promise((r) => setImmediate(r))
      expect(env.deal.dcaChase).to.equal(undefined)
    })

    it('(a) reload: a part-filled chase order promoted to FILLED by the book cancel is not a level; the market rest is', async () => {
      const env = setup()
      const { bot, deal, sent, stored, orders } = env
      await fire(env)
      const a = sent[0].clientOrderId
      const before = env.levelsCounted()
      // The reload's cancel of the whole book promotes the part to FILLED and
      // the fill path runs with it.
      const promoted = { ...stored.get(a), status: 'FILLED', executedQty: '0.4' }
      orders.delete(a)
      stored.set(a, promoted)
      bot.onDcaChaseFilled(DEAL_ID, promoted)
      env.stopTimers()
      expect(env.levelsCounted()).to.equal(before)
      expect(deal.dcaChase.levels[0]).to.include({ remaining: 0.6 })
      bot.getOrdersByStatusAndDealId = () => []
      await bot.restoreTrailState()
      env.stopTimers()
      expect(sent.at(-1)).to.include({ type: 'MARKET', origQty: '0.6' })
      expect(env.levelsCounted()).to.equal(before + 1)
      expect(deal.dcaChaseParts).to.deep.equal([a])
      expect(deal.dcaChase).to.equal(undefined)
    })

    it('(b) Bybit: a venue cancel after a part fill is not counted; the rest is re-placed and the level counts once', async () => {
      const env = setup()
      const { bot, deal, sent, stored, orders } = env
      bot.data.exchange = 'bybit'
      await fire(env)
      const a = sent[0].clientOrderId
      orders.delete(a)
      stored.set(a, { ...stored.get(a), status: 'CANCELED', executedQty: '0.4' })
      expect(env.levelsCounted()).to.equal(0)
      await bot.tickDcaChase(DEAL_ID)
      env.stopTimers()
      // Not booked here (the venue-cancel booking does that), rest re-placed.
      expect(env.booked).to.deep.equal([])
      expect(sent).to.have.length(2)
      expect(sent[1]).to.include({ type: 'LIMIT', origQty: '0.6' })
      env.fillFull(sent[1].clientOrderId)
      expect(env.levelsCounted()).to.equal(1)
      expect(deal.dcaChaseParts).to.deep.equal([a])
    })

    it('(d) a chase order filled in full during downtime counts once on load', async () => {
      const env = setup()
      const { bot, deal, sent, stored, orders } = env
      await fire(env)
      const a = sent[0].clientOrderId
      // Stale row on load; the venue answers the cancel: filled.
      orders.get(a).filledMeanwhile = true
      bot.getOrdersByStatusAndDealId = () => []
      await bot.restoreTrailState()
      env.stopTimers()
      expect(stored.get(a).status).to.equal('FILLED')
      expect(sent).to.have.length(1)
      expect(deal.dcaChaseParts).to.deep.equal([])
      expect(env.levelsCounted()).to.equal(1)
      expect(deal.dcaChase).to.equal(undefined)
    })

    it('a stray id in dcaChaseParts that never filled is harmless', async () => {
      const env = setup()
      const { bot, deal, stored } = env
      deal.dcaChaseParts = ['never-filled']
      stored.set('never-filled', {
        clientOrderId: 'never-filled',
        status: 'CANCELED',
        executedQty: '0',
        origQty: '1',
      })
      stored.set('base', { clientOrderId: 'base', status: 'FILLED', executedQty: '1', origQty: '1' })
      expect(env.levelsCounted()).to.equal(1)
      bot.data.exchange = 'bybit'
      expect(env.levelsCounted()).to.equal(1)
      // And it is not taken for a chase order of any level.
      expect(bot.isDcaChaseLevel(deal, 1)).to.equal(false)
    })
  })
})

describe('spec 408 — closing a deal clears trailing state', () => {
  it('dcaTrail, dcaChase and comboTrail are unset when a deal closes', async () => {
    const { bot, full, deal } = makeBot()
    const writes: any[] = []
    deal.dcaTrail = { startedAt: 1, best: 1, trigger: 1, levels: [1] }
    deal.dcaChase = { levels: [] }
    deal.comboTrail = { peak: 4, fireAt: 3, armedAt: 1 }
    bot.saveDeal = Helper.prototype.saveDeal
    bot.setDeal = () => undefined
    bot.emit = () => undefined
    bot.shouldProceed = () => true
    bot.dealsDb = {
      updateData: async (_q: any, u: any) => {
        writes.push(u)
        return { status: StatusEnum.ok }
      },
    }
    await bot.saveDeal(full, { status: 'closed' })
    expect(writes[0].$unset).to.deep.equal({ dcaTrail: 1, comboTrail: 1, dcaChase: 1 })
  })
})

describe('spec 408 §5 — trailing reduce funds as a chasing limit', () => {
  const setup = (isLong = true) => {
    const env = makeBot({ price: 100 })
    const { bot, deal } = env
    const orders = new Map<string, any>()
    const stored = new Map<string, any>()
    const sends: any[] = []
    const cancels: string[] = []
    const booked: any[] = []
    const dropped: string[] = []
    const sides: string[] = []
    let n = 0
    bot.isLong = isLong
    bot.processedFilled = new Map()
    bot.getLastStreamData = () => ({ price: bot.state.price })
    bot.chasePrice = async (_s: string, side: string, last: number) => {
      sides.push(side)
      return side === 'SELL' ? last + 0.01 : last - 0.01
    }
    bot.baseAssetPrecision = async () => 5
    bot.percentFundsBasis = () => 10
    bot.getOrderFromMap = (id: string) => orders.get(id)
    bot.findOwnOrder = async (id: string) => stored.get(id)
    // `updateDeal`: books a reduce fill once per order and takes its
    // pending entry off.
    const bookedIds = new Set<string>()
    const book = (o: any) => {
      if (bookedIds.has(o.clientOrderId)) return
      bookedIds.add(o.clientOrderId)
      booked.push({ id: o.clientOrderId, qty: o.executedQty })
      deal.pendingReduceFunds = (deal.pendingReduceFunds ?? []).filter(
        (r: any) => r.id !== o.reduceFundsId,
      )
    }
    // The fill path (`processFilledOrder`): once per order, books it, then the
    // chase hook.
    const fillPath = (o: any) => {
      const set = bot.processedFilled.get(DEAL_ID) ?? new Set()
      if (set.has(o.clientOrderId)) return
      bot.processedFilled.set(DEAL_ID, set.add(o.clientOrderId))
      book(o)
      bot.onReduceChaseFilled(DEAL_ID, o)
    }
    bot.handleUnknownOrder = async (o: any) => fillPath(o)
    bot.updateDeal = async (_b: string, o: any) => book(o)
    bot.dropCanceledReduceFunds = async (o: any) => {
      dropped.push(o.clientOrderId)
      deal.pendingReduceFunds = (deal.pendingReduceFunds ?? []).filter(
        (r: any) => r.id !== o.reduceFundsId,
      )
    }
    bot.cancelOrderOnExchange = async (o: any) => {
      cancels.push(o.clientOrderId)
      const row = orders.get(o.clientOrderId)
      orders.delete(o.clientOrderId)
      const out = row?.partOnCancel
        ? { ...row, status: 'FILLED', executedQty: row.partOnCancel }
        : { ...row, status: 'CANCELED', executedQty: '0' }
      stored.set(o.clientOrderId, out)
      return out
    }
    // `reduceDealFunds` keeps its real chase branch (the trailing fire);
    // the chase's own orders are recorded here as the real send makes them.
    const real = Helper.prototype.reduceDealFunds
    bot.reduceDealFunds = async (b: string, d: string, s: any) => {
      if (!s.slice) return real.call(bot, b, d, s)
      sends.push({ ...s })
      const id = `D-TPR-${++n}`
      bot.lastReduceOrderId ??= new Map()
      bot.lastReduceOrderId.set(DEAL_ID, id)
      const row = {
        clientOrderId: id,
        reduceFundsId: s.fundsId,
        origQty: s.qty,
        executedQty: '0',
        status: 'NEW',
        type: s.useLimitPrice ? 'LIMIT' : 'MARKET',
      }
      deal.pendingReduceFunds = [...(deal.pendingReduceFunds ?? []), { id: s.fundsId }]
      if (row.type === 'MARKET') {
        const filled = { ...row, status: 'FILLED', executedQty: s.qty }
        stored.set(id, filled)
        fillPath(filled)
        return
      }
      orders.set(id, row)
      stored.set(id, row)
    }
    const stopTimers = () => {
      for (const t of bot.reduceChaseTimers?.values() ?? []) clearTimeout(t)
      bot.reduceChaseTimers?.clear()
    }
    const fire = async () => {
      await bot.reduceDealFunds('b', DEAL_ID, {
        qty: '1',
        asset: OrderSizeTypeEnum.base,
        type: 'fixed',
        useLimitPrice: false,
        execution: { mode: 'chase', repriceSec: 10, maxChasePerc: 0, timeoutSec: 30 },
      })
      stopTimers()
      await bot.tickReduceChase(DEAL_ID)
      stopTimers()
    }
    return { ...env, orders, stored, sends, cancels, booked, dropped, sides, stopTimers, fire }
  }

  for (const [asked, chased] of [
    ['100', 10.01],
    ['50', 5],
  ] as const) {
    it(`spec 494 §1.6: ${asked}% of 10 coins that take 10.01 to close chases ${chased}`, async () => {
      const env = setup(false)
      const { bot, deal } = env
      bot.getTPOrder = async () => [{ qty: 10.01 }]
      bot.getOrdersByStatusAndDealId = () => []
      await bot.startReduceChase(bot.getDeal(DEAL_ID), {
        qty: asked,
        asset: OrderSizeTypeEnum.base,
        type: 'perc',
        useLimitPrice: false,
        execution: { mode: 'chase', repriceSec: 10, maxChasePerc: 0, timeoutSec: 30 },
      })
      env.stopTimers()
      expect(deal.reduceChase.qty).to.equal(chased)
    })
  }

  it('long: fire → sell limit at the book → re-price → timeout → the rest at market', async () => {
    const env = setup(true)
    const { bot, deal, sends, cancels, dropped, sides } = env
    await env.fire()
    expect(sides).to.deep.equal(['SELL'])
    expect(sends[0]).to.include({ qty: '1', useLimitPrice: true, limitPrice: '100.01' })
    expect(deal.reduceChase).to.include({ remaining: 1, orderId: 'D-TPR-1' })
    expect(deal.reduceChase.fundsId).to.equal(sends[0].fundsId)
    bot.state.price = 101
    await bot.tickReduceChase(DEAL_ID)
    env.stopTimers()
    expect(cancels).to.deep.equal(['D-TPR-1'])
    // Nothing filled: its pending entry is dropped (the take profit is re-placed).
    expect(dropped).to.deep.equal(['D-TPR-1'])
    expect(sends[1]).to.include({ qty: '1', limitPrice: '101.01' })
    deal.reduceChase.startedAt -= 31_000
    await bot.tickReduceChase(DEAL_ID)
    env.stopTimers()
    expect(cancels).to.deep.equal(['D-TPR-1', 'D-TPR-2'])
    expect(sends[2]).to.include({ qty: '1', useLimitPrice: false })
    expect(sends).to.have.length(3)
    expect(deal.reduceChase).to.equal(undefined)
  })

  it('short: the chase buys at the book', async () => {
    const env = setup(false)
    await env.fire()
    expect(env.sides).to.deep.equal(['BUY'])
    expect(env.sends[0]).to.include({ limitPrice: '99.99' })
  })

  it('a part filled before the re-price is booked once; only the rest is re-placed', async () => {
    const env = setup()
    const { bot, deal, sends, orders, booked } = env
    await env.fire()
    orders.get('D-TPR-1').partOnCancel = '0.4'
    await bot.tickReduceChase(DEAL_ID)
    env.stopTimers()
    expect(booked).to.deep.equal([{ id: 'D-TPR-1', qty: '0.4' }])
    expect(sends[1].qty).to.equal('0.6')
    expect(deal.reduceChase.remaining).to.equal(0.6)
    // The rest fills: done, never more than asked.
    const row = { ...orders.get('D-TPR-2'), status: 'FILLED', executedQty: '0.6' }
    orders.delete('D-TPR-2')
    await bot.handleUnknownOrder(row)
    await new Promise((r) => setImmediate(r))
    expect(deal.reduceChase).to.equal(undefined)
    const total = booked.reduce((a: number, b: any) => a + +b.qty, 0)
    expect(total).to.be.closeTo(1, 1e-12)
  })

  it('the deal closing mid-chase cancels the reduce order and sends nothing more', async () => {
    const env = setup()
    const { bot, deal, sends, cancels } = env
    await env.fire()
    deal.status = 'closed'
    await bot.tickReduceChase(DEAL_ID)
    env.stopTimers()
    expect(cancels).to.deep.equal(['D-TPR-1'])
    expect(sends).to.have.length(1)
    expect(deal.reduceChase).to.equal(undefined)
  })

  it('restart: not resumed; the resting order is cancelled and the rest goes at market', async () => {
    const env = setup()
    const { bot, deal, sends, cancels } = env
    await env.fire()
    bot.getOrdersByStatusAndDealId = () => []
    await bot.restoreTrailState()
    env.stopTimers()
    expect(cancels).to.deep.equal(['D-TPR-1'])
    expect(sends.at(-1)).to.include({ qty: '1', useLimitPrice: false })
    expect(deal.reduceChase).to.equal(undefined)
  })

  it('restart after a reload cancelled the book with a part filled: the part is booked once, the rest at market', async () => {
    const env = setup()
    const { bot, deal, sends, orders, stored, booked } = env
    await env.fire()
    // The reload's own cancel ended it (promoted), unbooked: its entry stands.
    orders.delete('D-TPR-1')
    stored.set('D-TPR-1', { ...stored.get('D-TPR-1'), status: 'FILLED', executedQty: '0.4' })
    // The reload's re-send of pending funds leaves the chase's entry alone.
    bot.resumeBaseEntryRemainder = () => undefined
    bot.saveDeal = async (_d: any, f: any) => Object.assign(deal, f)
    const resent: any[] = []
    const send = bot.reduceDealFunds
    bot.reduceDealFunds = async (...a: any[]) => {
      if (!a[2].slice) resent.push(a[2])
      return send(...a)
    }
    bot.getOrdersByStatusAndDealId = () => []
    bot.resendPendingFunds(env.full)
    expect(resent).to.deep.equal([])
    expect(deal.pendingReduceFunds.map((r: any) => r.id)).to.include(deal.reduceChase.fundsId)
    await bot.restoreTrailState()
    env.stopTimers()
    // The part once, then the market rest: never more than asked.
    expect(booked).to.deep.equal([
      { id: 'D-TPR-1', qty: '0.4' },
      { id: 'D-TPR-2', qty: '0.6' },
    ])
    expect(sends.at(-1)).to.include({ qty: '0.6', useLimitPrice: false })
    expect(deal.reduceChase).to.equal(undefined)
  })
})
