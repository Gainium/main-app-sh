process.env.NODE_ENV = 'testing'

/**
 * Spec 347 — a Signal Bot's signal close (strategy flat, the close half of a
 * reversal, a full exit) runs the bot's close execution, on the REAL DCA
 * helper mixin over a minimal base. Exchange-facing calls are stubbed and
 * recorded.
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
  botId = '000000000000000000000b64'
  data: any = { settings: {} }
  constructor(..._a: any[]) {}
}

let Helper: any
before(() => {
  Helper = createRequire(__filename)('../dcaHelper').default(FakeBase as any)
})

const ED = {
  baseAsset: { step: 0.001, minAmount: 0.001, name: 'BTC' },
  quoteAsset: { minAmount: 5, name: 'USDT' },
  priceAssetPrecision: 2,
}

const make = () => {
  const bot: any = Object.create(Helper.prototype)
  const calls = { close: [] as any[][], warn: [] as string[], split: [] as any[] }
  const deal: any = {
    deal: {
      _id: 'd1',
      status: DCADealStatusEnum.open,
      symbol: { symbol: 'BTCUSDT' },
      settings: {},
      createTime: 1,
    },
  }
  bot.botId = 'b1'
  bot.data = { settings: {} }
  bot.loadingComplete = true
  bot.combo = false
  bot.isLong = true
  bot.allowToPlaceOrders = new Map()
  bot.handleLog = () => undefined
  bot.handleDebug = () => undefined
  bot.handleWarn = (m: string) => {
    calls.warn.push(m)
    return m
  }
  // A Signal Bot leg with its take profit at a percentage (the strategy
  // closes, not the bot's take profit condition).
  bot.getAggregatedSettings = async () => ({
    useTp: true,
    dealCloseCondition: 'tp',
    dealCloseConditionSL: 'tp',
  })
  bot.convertSymbol = async (s: string) => s
  bot.getExchangeInfo = async () => ED
  bot.getDeal = () => deal
  bot.getOpenDeals = () => [deal]
  bot.checkMinTp = async () => true
  bot.allowedMethods = new Set()
  bot.requestDealCloseApproval = () => true
  bot.closeDealById = async (...args: any[]) => {
    calls.close.push(args)
  }
  bot.saveDeal = () => undefined
  bot.startSplitClose = async (...args: any[]) => {
    calls.split.push(args)
    return true
  }
  return { bot, calls }
}

const settle = () => new Promise((r) => setTimeout(r, 10))

describe('spec 347 — signal close with the bot close execution', () => {
  let bots: any[] = []
  afterEach(() => {
    bots = []
  })

  it('no execution closes at market, as before', async () => {
    const { bot, calls } = make()
    bots.push(bot)
    await bot.closeDealBySignal('BTCUSDT', true, false, null, null)
    await settle()
    expect(calls.close).to.have.length(1)
    expect(calls.close[0][2]).to.equal(CloseDCATypeEnum.closeByMarket)
    expect(calls.close[0][10]).to.equal(DCACloseTriggerEnum.webhook)
    expect(bot.requestedCloseExecution?.get('d1')).to.equal(undefined)
  })

  it('a chasing limit closes by limit with its own timing, still a webhook close', async () => {
    const { bot, calls } = make()
    bots.push(bot)
    const execution = {
      mode: 'chase',
      repriceSec: 10,
      maxChasePerc: 1,
      timeoutSec: 35,
    }
    await bot.closeDealBySignal('BTCUSDT', true, false, null, execution)
    await settle()
    expect(calls.close).to.have.length(1)
    expect(calls.close[0][2]).to.equal(CloseDCATypeEnum.closeByLimit)
    expect(calls.close[0][10]).to.equal(DCACloseTriggerEnum.webhook)
    expect(bot.requestedCloseExecution.get('d1')).to.deep.equal(execution)
  })

  it('a market execution closes at market and requests nothing', async () => {
    const { bot, calls } = make()
    bots.push(bot)
    await bot.closeDealBySignal('BTCUSDT', true, false, null, {
      mode: 'market',
    })
    await settle()
    expect(calls.close[0][2]).to.equal(CloseDCATypeEnum.closeByMarket)
    expect(bot.requestedCloseExecution?.has('d1') ?? false).to.equal(false)
  })

  it('an invalid execution is not used: market, with a warning', async () => {
    const { bot, calls } = make()
    bots.push(bot)
    await bot.closeDealBySignal('BTCUSDT', true, false, null, {
      mode: 'chase',
      repriceSec: 1,
    })
    await settle()
    expect(calls.close[0][2]).to.equal(CloseDCATypeEnum.closeByMarket)
    expect(calls.warn.join(' ')).to.match(/Signal close execution ignored/)
  })

  it('a close not asked by the signal (ignoreSettings off) ignores the execution', async () => {
    const { bot } = make()
    bots.push(bot)
    bot.getAggregatedSettings = async () => ({
      useTp: true,
      dealCloseCondition: 'webhook',
      dealCloseConditionSL: 'tp',
    })
    await bot.closeDealBySignal('BTCUSDT', false, false, null, {
      mode: 'chase',
      repriceSec: 10,
      maxChasePerc: 1,
      timeoutSec: 35,
    })
    await settle()
    expect(bot.requestedCloseExecution?.has('d1') ?? false).to.equal(false)
  })

  it('a requested split runs the split close under a webhook trigger', async () => {
    const { bot, calls } = make()
    bots.push(bot)
    const split = {
      mode: 'split',
      slices: 3,
      pace: 'iceberg',
      sliceIntervalSec: 30,
      sliceMode: 'chase',
      repriceSec: 10,
      maxChasePerc: 1,
      floorPerc: 0,
      onFloor: 'pause',
    }
    ;(bot.requestedCloseExecution ??= new Map()).set('d1', split)
    const started = await bot.maybeStartSplitClose(
      'd1',
      bot.getDeal('d1'),
      CloseDCATypeEnum.closeByLimit,
      false,
      '',
      false,
      DCACloseTriggerEnum.webhook,
    )
    expect(started).to.equal(true)
    expect(calls.split).to.have.length(1)
    expect(calls.split[0][2]).to.deep.equal(split)
    expect(calls.split[0][4]).to.equal(DCACloseTriggerEnum.webhook)
    expect(bot.requestedCloseExecution.has('d1')).to.equal(false)
  })

  it('a requested chase is not a split: the limit path handles it', async () => {
    const { bot, calls } = make()
    bots.push(bot)
    ;(bot.requestedCloseExecution ??= new Map()).set('d1', {
      mode: 'chase',
      repriceSec: 10,
      maxChasePerc: 1,
      timeoutSec: 35,
    })
    const started = await bot.maybeStartSplitClose(
      'd1',
      bot.getDeal('d1'),
      CloseDCATypeEnum.closeByLimit,
      false,
      '',
      false,
      DCACloseTriggerEnum.webhook,
    )
    expect(started).to.equal(false)
    expect(calls.split).to.have.length(0)
    expect(bot.requestedCloseExecution.has('d1')).to.equal(true)
  })
})
