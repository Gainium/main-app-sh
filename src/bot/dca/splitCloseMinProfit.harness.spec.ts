process.env.NODE_ENV = 'testing'

/**
 * Spec 543 — a split take profit keeps the deal's minimum profit for every
 * slice, on the REAL DCA helper mixin over a minimal base. The profit check is
 * the real one; prices, fees and exchange calls are stubbed. Timers are read
 * and run by hand rather than awaited.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before, afterEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import {
  CloseDCATypeEnum,
  DCACloseTriggerEnum,
  DCADealStatusEnum,
} from '../../../types'

class FakeBase {
  botId = 'b1'
  data: any = { settings: {} }
  constructor(..._a: any[]) {}
}

let Helper: any
before(function () {
  // Loading the helper compiles it.
  this.timeout(180000)
  Helper = createRequire(__filename)('../dcaHelper').default(FakeBase as any)
})

const ED = {
  baseAsset: { step: 0.001, minAmount: 0.001, name: 'BTC' },
  quoteAsset: { minAmount: 5, name: 'USDT' },
  priceAssetPrecision: 2,
}

/** Entry 100, 1.5% minimum, 0.1% fee per side: met from 101.7 up. */
const UP = 102
const DOWN = 99

const bots: any[] = []

const make = (
  execution: Record<string, unknown> = {},
  settings: Record<string, unknown> = {},
) => {
  const bot: any = Object.create(Helper.prototype)
  const calls = {
    reduce: [] as any[],
    close: [] as any[],
    cancelled: [] as string[],
    logs: [] as string[],
  }
  const all = {
    useTp: true,
    useSl: true,
    dealCloseCondition: 'techInd',
    useMinTP: true,
    minTp: '1.5',
    tpExecution: {
      mode: 'split',
      slices: 4,
      pace: 'iceberg',
      sliceIntervalSec: 5,
      sliceMode: 'market',
      ...execution,
    },
    ...settings,
  }
  const deal: any = {
    closeBySl: false,
    notCheckSl: false,
    deal: {
      _id: 'd1',
      status: DCADealStatusEnum.open,
      avgPrice: 100,
      symbol: { symbol: 'BTCUSDT' },
      settings: {},
    },
  }
  const market: { price: number; book?: number } = { price: UP }
  const orders = new Map<string, any>()
  bot.botId = 'b1'
  bot.data = { settings: all }
  bot.combo = false
  bot.isLong = true
  bot.useCompountReduce = false
  bot.allowToPlaceOrders = new Map()
  bot.allowedMethods = new Set(['checkMinTp'])
  bot.handleLog = (m: string) => void calls.logs.push(m)
  bot.handleWarn = () => undefined
  bot.handleDebug = () => undefined
  bot.getAggregatedSettings = async () => ({ ...all })
  bot.getExchangeInfo = async () => ED
  bot.getUserFee = async () => ({ maker: 0.001, taker: 0.001 })
  bot.getDeal = () => deal
  bot.getOpenDeals = () => [deal]
  bot.getLastStreamData = () => ({ price: market.price })
  bot.getFreshPrice = async () => market.price
  bot.chasePrice = async (_s: string, _side: string, last: number) =>
    market.book ?? last
  bot.qty = 1
  bot.prepareTpOrder = async () => ({ qty: bot.qty, price: 103, side: 'SELL' })
  bot.getOrdersByStatusAndDealId = () => []
  bot.getOrderFromMap = (id: string) => orders.get(id)
  bot.executed = '0'
  bot.cancelOrderOnExchange = async (o: any) => {
    calls.cancelled.push(o.clientOrderId)
    return { ...o, status: 'CANCELED', executedQty: bot.executed }
  }
  bot.handleUnknownOrder = async () => undefined
  let n = 0
  bot.refuse = false
  bot.reduceDealFunds = async (_b: string, _d: string, s: any) => {
    calls.reduce.push(s)
    if (bot.refuse) return
    const id = `R${++n}`
    orders.set(id, { clientOrderId: id, status: 'NEW' })
    bot.lastReduceOrderId = new Map([['d1', id]])
  }
  bot.closeDealById = async (...args: any[]) => {
    calls.close.push(args)
    bot.markedAtClose = !!bot.closeReplacements?.has('d1')
  }
  bot.saveDeal = (_d: any, patch: any) => Object.assign(deal.deal, patch)
  bots.push(bot)
  return { bot, calls, deal, market }
}

const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r))
}

const start = async (
  bot: any,
  closeTrigger = DCACloseTriggerEnum.tp,
  sl = false,
) => {
  const owned = await bot.maybeStartSplitClose(
    'd1',
    bot.getDeal(),
    CloseDCATypeEnum.closeByMarket,
    false,
    '',
    sl,
    closeTrigger,
  )
  expect(owned).to.equal(true)
  await settle()
}

/** Run the callback the split armed, as if its delay had passed. */
const fire = async (bot: any, ms?: number) => {
  const t = bot.splitCloses?.get('d1')?.timer
  expect(t, 'a timer is armed').to.not.equal(undefined)
  if (ms !== undefined) expect(t._idleTimeout).to.equal(ms)
  const run = t._onTimeout
  clearTimeout(t)
  run()
  await settle()
}

const fillSlice = (bot: any) =>
  bot.onSplitSliceFilled('d1', bot.lastReduceOrderId.get('d1'))

const savedSplit = (deal: any) => deal.deal.executionSplit

describe('spec 543 — a split take profit keeps its minimum profit', () => {
  afterEach(() => {
    for (const bot of bots.splice(0)) {
      for (const st of bot.splitCloses?.values() ?? []) clearTimeout(st.timer)
      for (const t of bot.restingTpTimers?.values() ?? []) clearTimeout(t)
    }
  })

  for (const trigger of [DCACloseTriggerEnum.tp, DCACloseTriggerEnum.webhook]) {
    it(`§2.1 ${trigger}: price falls between slices: pauses, then goes on`, async () => {
      const { bot, calls, market } = make()
      await start(bot, trigger)
      expect(calls.reduce).to.have.length(1)
      market.price = DOWN
      fillSlice(bot)
      await fire(bot)
      await fire(bot, 5_000)
      await fire(bot, 5_000)
      expect(calls.reduce).to.have.length(1)
      expect(calls.close).to.have.length(0)
      const st = bot.splitCloses.get('d1')
      expect([st.index, st.remaining]).to.deep.equal([1, 0.25])
      expect(calls.logs.filter((l) => /paused/.test(l))).to.have.length(1)
      market.price = UP
      await fire(bot, 5_000)
      expect(calls.reduce.map((r) => +r.qty)).to.deep.equal([0.25, 0.25])
    })
  }

  it('§2.1 a short split pauses when the price rises', async () => {
    const { bot, calls, market } = make()
    bot.isLong = false
    bot.prepareTpOrder = async () => ({ qty: 1, price: 97, side: 'BUY' })
    market.price = 98
    await start(bot)
    expect(calls.reduce).to.have.length(1)
    market.price = 101
    fillSlice(bot)
    await fire(bot)
    expect(calls.reduce).to.have.length(1)
    market.price = 98
    await fire(bot, 5_000)
    expect(calls.reduce).to.have.length(2)
  })

  it('§2.1 a market slice counts the book, and no price means wait', async () => {
    const { bot, calls, market } = make()
    await start(bot)
    fillSlice(bot)
    market.book = 101
    await fire(bot)
    expect(calls.reduce).to.have.length(1)
    market.book = undefined
    market.price = 0
    await fire(bot, 5_000)
    bot.getFreshPrice = async () => {
      throw new Error('no price')
    }
    await fire(bot, 5_000)
    expect(calls.reduce).to.have.length(1)
    market.price = UP
    bot.getFreshPrice = async () => market.price
    await fire(bot, 5_000)
    expect(calls.reduce).to.have.length(2)
  })

  for (const sliceMode of ['market', 'chase']) {
    it(`§2.1 last slice, ${sliceMode}: waits, then closes with the minimum`, async () => {
      const { bot, calls, market } = make({ sliceMode })
      await start(bot)
      for (let i = 0; i < 2; i++) {
        fillSlice(bot)
        await fire(bot)
      }
      fillSlice(bot)
      market.price = DOWN
      await fire(bot)
      expect(calls.close).to.have.length(0)
      expect(bot.splitCloses.has('d1')).to.equal(true)
      market.price = UP
      await fire(bot, 5_000)
      expect(calls.close).to.have.length(1)
      // Its own minimum-profit check, as a close already running.
      expect(calls.close[0][6]).to.equal(true)
      expect(bot.markedAtClose).to.equal(true)
      expect(bot.splitCloses.has('d1')).to.equal(false)
      if (sliceMode === 'market') {
        expect(bot.closeReplacements.has('d1')).to.equal(false)
      } else {
        expect(bot.closeExecutionContext.get('d1').minProfit).to.equal(true)
      }
    })
  }

  it('§2.1 chasing slice: re-price and timeout wait, the unfilled part is kept', async () => {
    const { bot, calls, market } = make({ sliceMode: 'chase', timeoutSec: 35 })
    await start(bot)
    market.price = DOWN
    bot.executed = '0.1'
    await fire(bot, 10_000)
    expect(calls.cancelled).to.deep.equal(['R1'])
    expect(calls.reduce).to.have.length(1)
    expect(bot.splitCloses.get('d1').remaining).to.equal(0.15)
    market.price = UP
    await fire(bot, 5_000)
    expect(+calls.reduce[1].qty).to.equal(0.15)
    // Past its timeout: the market order waits too.
    bot.executed = '0'
    bot.splitCloses.get('d1').sliceStartedAt = Date.now() - 60_000
    market.price = DOWN
    await fire(bot, 10_000)
    await fire(bot, 5_000)
    expect(calls.reduce).to.have.length(2)
    expect(bot.splitCloses.get('d1').remaining).to.equal(0.15)
    market.price = UP
    await fire(bot, 5_000)
    expect(calls.reduce[2].useLimitPrice).to.equal(false)
    expect(+calls.reduce[2].qty).to.equal(0.15)
  })

  it('§2.1 twap: the unfilled rest is rolled once and kept over the wait', async () => {
    const { bot, calls, market } = make({ pace: 'twap', sliceMode: 'chase' })
    await start(bot)
    market.price = DOWN
    await fire(bot)
    await fire(bot, 5_000)
    await fire(bot, 5_000)
    const st = bot.splitCloses.get('d1')
    expect([st.index, st.remaining]).to.deep.equal([1, 0.5])
    expect(calls.reduce).to.have.length(1)
    market.price = UP
    await fire(bot, 5_000)
    expect(+calls.reduce[1].qty).to.equal(0.5)
  })

  it('§2.1 a refused slice: closing the rest waits as well', async () => {
    const { bot, calls, market } = make()
    await start(bot)
    fillSlice(bot)
    bot.refuse = true
    const reduce = bot.reduceDealFunds
    bot.reduceDealFunds = async (...a: any[]) => {
      await reduce(...a)
      market.price = DOWN
    }
    await fire(bot)
    expect(calls.reduce).to.have.length(2)
    expect(calls.close).to.have.length(0)
    await fire(bot, 5_000)
    expect(calls.close).to.have.length(0)
    market.price = UP
    await fire(bot, 5_000)
    expect(calls.reduce).to.have.length(2)
    expect(calls.close).to.have.length(1)
    expect(calls.close[0][6]).to.equal(true)
  })

  it('§2.1 the minimum wins over a floor that sells at market', async () => {
    const { bot, calls, market } = make({ floorPerc: 2, onFloor: 'market' })
    await start(bot)
    fillSlice(bot)
    market.price = DOWN
    await fire(bot)
    await fire(bot, 5_000)
    expect(calls.close).to.have.length(0)
    market.price = UP
    await fire(bot, 5_000)
    expect(calls.close).to.have.length(0)
    expect(calls.reduce).to.have.length(2)
  })

  it('§2.1 a resting last slice stays on the book past its timeout', async () => {
    const { bot, calls, market } = make({ sliceMode: 'limit', timeoutSec: 60 })
    market.price = 103
    await start(bot)
    // Set as a split started with a minimum has it: the mode itself is for
    // price-level targets.
    bot.splitCloses.get('d1').minProfit = true
    bot.splitCloses.get('d1').index = 3
    bot.splitCloses.get('d1').orderId = undefined
    await bot.placeSplitSlice('d1')
    expect(calls.close).to.have.length(1)
    const rest = async () => {
      const t = bot.restingTpTimers.get('d1')
      const run = t._onTimeout
      clearTimeout(t)
      run()
      await settle()
    }
    market.price = DOWN
    await rest()
    await rest()
    expect(calls.close).to.have.length(1)
    expect(bot.restingTpTimers.get('d1')._idleTimeout).to.equal(5_000)
    market.price = 103
    await rest()
    expect(calls.close).to.have.length(2)
    expect(calls.close[1][4]).to.equal(true)
    expect(calls.close[1][6]).to.equal(true)
  })

  for (const [name, trigger, sl, force] of [
    ['stop loss', DCACloseTriggerEnum.sl, true, false],
    ['manual close', DCACloseTriggerEnum.manual, false, false],
    ['forced close', DCACloseTriggerEnum.tp, false, true],
  ] as const) {
    it(`§2.2 a ${name} interrupts a paused split`, async () => {
      const { bot, calls, market, deal } = make()
      await start(bot)
      fillSlice(bot)
      market.price = DOWN
      await fire(bot)
      expect(
        await bot.maybeStartSplitClose(
          'd1',
          deal,
          CloseDCATypeEnum.closeByMarket,
          force,
          '',
          sl,
          trigger,
        ),
      ).to.equal(false)
      expect(bot.splitCloses.has('d1')).to.equal(false)
      expect(savedSplit(deal)).to.equal(null)
      expect(calls.reduce).to.have.length(1)
    })
  }

  it('§2.2 a close that lands while the price is read stops the split', async () => {
    const { bot, calls } = make()
    await start(bot)
    fillSlice(bot)
    bot.getFreshPrice = async () => {
      bot.clearSplitClose('d1')
      return UP
    }
    await fire(bot)
    expect(calls.reduce).to.have.length(1)
    expect(calls.close).to.have.length(0)
  })

  const resumed = async (
    saved: Record<string, unknown>,
    extra: Record<string, unknown> = {},
  ) => {
    const t = make()
    Object.assign(t.deal.deal, extra, {
      executionSplit: {
        stage: 'tp',
        execution: (t.bot.data.settings as any).tpExecution,
        sizes: [0.25, 0.25, 0.25, 0.25],
        index: 1,
        triggerPrice: UP,
        startedAt: Date.now() - 60_000,
        updatedAt: Date.now() - 30_000,
        ...saved,
      },
    })
    t.bot.qty = 0.75
    t.market.price = DOWN
    await t.bot.resumeExecutionState()
    await settle()
    await fire(t.bot)
    return t
  }

  it('§2.3 the minimum is saved with the split and holds after a restart', async () => {
    const first = make()
    await start(first.bot)
    expect(savedSplit(first.deal).minProfit).to.equal(true)
    const { bot, calls, deal, market } = await resumed({ minProfit: true })
    expect(calls.reduce).to.have.length(0)
    expect(savedSplit(deal).minProfit).to.equal(true)
    market.price = UP
    await fire(bot, 5_000)
    expect(calls.reduce).to.have.length(1)
  })

  for (const [name, saved, extra] of [
    ['saved without it', {}, {}],
    ['saved as having none', { minProfit: false }, {}],
    ['a trailing split saved without it', {}, { trailingMode: 'ttp' }],
  ] as const) {
    it(`§2.3 after a restart, ${name}: no minimum is made up`, async () => {
      const { bot, calls } = await resumed(saved, extra)
      expect(calls.reduce).to.have.length(1)
      for (let i = 0; i < 2; i++) {
        fillSlice(bot)
        await fire(bot)
      }
      expect(calls.close).to.have.length(1)
      expect(!!calls.close[0][6]).to.equal(false)
    })
  }

  for (const [name, settings, trigger, sl] of [
    ['no minimum', { useMinTP: false }, DCACloseTriggerEnum.tp, false],
    ['a trailing close', {}, DCACloseTriggerEnum.trailing, false],
    [
      'a stop loss',
      {
        dealCloseConditionSL: 'techInd',
        slExecution: {
          mode: 'split',
          slices: 4,
          pace: 'iceberg',
          sliceIntervalSec: 5,
          sliceMode: 'market',
        },
      },
      DCACloseTriggerEnum.sl,
      true,
    ],
  ] as const) {
    it(`§2.2 ${name}: every slice is sold whatever the price`, async () => {
      const { bot, calls, market, deal } = make({}, settings)
      if (trigger === DCACloseTriggerEnum.trailing) {
        deal.deal.trailingMode = 'ttp'
      }
      await start(bot, trigger, sl)
      market.price = DOWN
      for (let i = 0; i < 3; i++) {
        fillSlice(bot)
        await fire(bot)
      }
      expect(calls.reduce).to.have.length(3)
      expect(calls.close).to.have.length(1)
      expect(!!calls.close[0][6]).to.equal(false)
      expect(!!bot.closeReplacements?.has('d1')).to.equal(false)
    })
  }

  it('§2.2 a manual split has no minimum', async () => {
    const { bot, calls, market } = make()
    bot.requestedCloseExecution = new Map([
      ['d1', { ...bot.data.settings.tpExecution }],
    ])
    await start(bot, DCACloseTriggerEnum.manual)
    market.price = DOWN
    fillSlice(bot)
    await fire(bot)
    expect(calls.reduce).to.have.length(2)
  })
})
