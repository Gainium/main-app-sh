process.env.NODE_ENV = 'testing'

/**
 * Add / reduce funds with a trigger price: the request waits in the bot,
 * with nothing on the exchange and no balance reserved, until price reaches
 * the trigger. Then it is sent as if it had been sent at that moment.
 *
 * Drives the REAL `addDealFunds` / `reduceDealFunds` / `checkFundsTriggers` /
 * `cancelPendingAddFundsDealOrder` on an `Object.create`-d DCA helper; price,
 * exchange info, saves and the venue send are stubbed.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { OrderSizeTypeEnum } from '../../types'
import { MathHelper } from '../utils/math'
import MainBot from './main'
import createDCABotHelper from './dcaHelper'
import { fundsTriggerError } from './dca/orderExecution'

const Helper: any = createDCABotHelper(MainBot as any)

const DEAL_ID = 'd'

function makeBot(price = 100) {
  const bot: any = Object.create(Helper.prototype)
  const errors: string[] = []
  const sent: any[] = []
  const saves: any[] = []
  const deal: any = {
    _id: DEAL_ID,
    status: 'open',
    symbol: { symbol: 'BTCUSDT', baseAsset: 'BTC', quoteAsset: 'USDT' },
    currentBalances: { base: 1, quote: 100000 },
    initialBalances: { base: 1, quote: 100000 },
    levels: { all: 1, complete: 1 },
  }
  const full = { deal, initialOrders: [], currentOrders: [] }
  bot.botId = 'b'
  bot.userId = 'u'
  bot.combo = false
  bot.isLong = true
  bot.hedge = false
  bot.math = new MathHelper()
  bot.data = { exchange: 'binance', exchangeUUID: 'x', settings: {} }
  bot.fundsTriggerWatch = new Map()
  bot.fundsTriggerFiring = new Set()
  bot.startMethod = () => 'm'
  bot.endMethod = () => undefined
  bot.handleDebug = () => undefined
  bot.handleLog = () => undefined
  bot.handleErrors = (msg: string) => {
    errors.push(msg)
  }
  bot.getOrderId = (p: string) => `${p}-1`
  bot.getDeal = (id: string) => (id === DEAL_ID ? full : undefined)
  bot.saveDeal = async (_d: any, fields: any) => {
    saves.push(fields)
    Object.assign(deal, fields)
  }
  bot.state = { price }
  bot.getLatestPrice = async () => bot.state.price
  bot.getExchangeInfo = async () => ({
    baseAsset: { step: 0.00001, minAmount: 0.00001 },
    quoteAsset: { minAmount: 5 },
    priceAssetPrecision: 2,
  })
  bot.baseAssetPrecision = async () => 5
  bot.sendOrderToExchange = async (o: any) => {
    sent.push(o)
    return { ...o, status: 'NEW' }
  }
  bot.updateUsage = () => undefined
  bot.updateAssets = () => undefined
  bot.updateDealBalances = () => undefined
  return { bot, deal, errors, sent, saves }
}

const addSettings = (triggerPrice?: string): any => ({
  qty: '50',
  asset: OrderSizeTypeEnum.quote,
  useLimitPrice: false,
  ...(triggerPrice ? { triggerPrice } : {}),
})

describe('add / reduce funds with a trigger price', () => {
  it('a trigger below the price waits for a dip and sends nothing', async () => {
    const { bot, deal, sent } = makeBot(100)
    await bot.addDealFunds('b', DEAL_ID, addSettings('95'))
    expect(sent).to.have.length(0)
    expect(deal.fundsTriggers).to.have.length(1)
    const t = deal.fundsTriggers[0]
    expect(t.kind).to.equal('add')
    expect(t.direction).to.equal('down')
    expect(t.triggerPrice).to.equal(95)
    expect(t.settings.triggerPrice).to.equal(undefined)
    expect(t.settings.qty).to.equal('50')
    expect(bot.fundsTriggerWatch.get(DEAL_ID)).to.have.length(1)
  })

  it('a trigger above the price waits for a breakout', async () => {
    const { bot, deal } = makeBot(100)
    await bot.addDealFunds('b', DEAL_ID, addSettings('105'))
    expect(deal.fundsTriggers[0].direction).to.equal('up')
  })

  it('a trigger at the current price is sent at once', async () => {
    const { bot, deal, sent } = makeBot(100)
    await bot.addDealFunds('b', DEAL_ID, addSettings('100'))
    expect(deal.fundsTriggers ?? []).to.have.length(0)
    expect(sent).to.have.length(1)
    expect(sent[0].type).to.equal('MARKET')
  })

  it('fires once when price reaches it, removing it before sending', async () => {
    const { bot, deal, saves } = makeBot(100)
    await bot.addDealFunds('b', DEAL_ID, addSettings('95'))
    const calls: any[] = []
    bot.addDealFunds = async (_b: string, id: string, s: any) => {
      // The trigger is already gone from the deal when the add is sent.
      calls.push({ id, s, stored: (deal.fundsTriggers ?? []).length })
    }
    await bot.checkFundsTriggers(96, 'BTCUSDT')
    expect(calls).to.have.length(0)
    await bot.checkFundsTriggers(95, 'BTCUSDT')
    await bot.checkFundsTriggers(94, 'BTCUSDT')
    expect(calls).to.have.length(1)
    expect(calls[0].stored).to.equal(0)
    expect(calls[0].s.triggerPrice).to.equal(undefined)
    expect(calls[0].s.qty).to.equal('50')
    expect(saves.at(-1)).to.deep.equal({ fundsTriggers: undefined })
    expect(bot.fundsTriggerWatch.size).to.equal(0)
  })

  it('an up trigger fires at or above its price only', async () => {
    const { bot } = makeBot(100)
    await bot.addDealFunds('b', DEAL_ID, addSettings('105'))
    const calls: any[] = []
    bot.addDealFunds = async () => calls.push(1)
    await bot.checkFundsTriggers(90, 'BTCUSDT')
    expect(calls).to.have.length(0)
    await bot.checkFundsTriggers(105.5, 'BTCUSDT')
    expect(calls).to.have.length(1)
  })

  it('a reduce trigger sends a reduce', async () => {
    const { bot, deal } = makeBot(100)
    bot.getDeal = (id: string) =>
      id === DEAL_ID
        ? { deal, initialOrders: [], currentOrders: [] }
        : undefined
    // Arm through the real reduce entry, stopping it before it sizes off the TP.
    await bot.reduceDealFunds('b', DEAL_ID, addSettings('110'))
    expect(deal.fundsTriggers[0].kind).to.equal('reduce')
    const reduces: any[] = []
    const adds: any[] = []
    bot.reduceDealFunds = async (_b: string, _id: string, s: any) =>
      reduces.push(s)
    bot.addDealFunds = async () => adds.push(1)
    await bot.checkFundsTriggers(111, 'BTCUSDT')
    expect(reduces).to.have.length(1)
    expect(adds).to.have.length(0)
  })

  it('cancelling a trigger drops it and touches no exchange order', async () => {
    const { bot, deal, sent } = makeBot(100)
    await bot.addDealFunds('b', DEAL_ID, addSettings('95'))
    const id = deal.fundsTriggers[0].id
    let cancelled = 0
    bot.cancelOrderOnExchange = async () => {
      cancelled++
    }
    await bot.cancelPendingAddFundsDealOrder('b', DEAL_ID, id)
    expect(deal.fundsTriggers ?? []).to.have.length(0)
    expect(bot.fundsTriggerWatch.size).to.equal(0)
    expect(cancelled).to.equal(0)
    expect(sent).to.have.length(0)
  })

  it('a deal that is no longer open never fires its trigger', async () => {
    const { bot, deal } = makeBot(100)
    await bot.addDealFunds('b', DEAL_ID, addSettings('95'))
    deal.status = 'closed'
    const calls: any[] = []
    bot.addDealFunds = async () => calls.push(1)
    await bot.checkFundsTriggers(90, 'BTCUSDT')
    expect(calls).to.have.length(0)
    expect(bot.fundsTriggerWatch.size).to.equal(0)
  })

  it('another symbol’s tick does not fire it', async () => {
    const { bot } = makeBot(100)
    await bot.addDealFunds('b', DEAL_ID, addSettings('95'))
    const calls: any[] = []
    bot.addDealFunds = async () => calls.push(1)
    await bot.checkFundsTriggers(1, 'ETHUSDT')
    expect(calls).to.have.length(0)
  })

  it('a restart rebuilds the watch from the stored deal', async () => {
    const { bot, deal } = makeBot(100)
    await bot.addDealFunds('b', DEAL_ID, addSettings('95'))
    bot.fundsTriggerWatch = new Map()
    bot.setDealForFundsTriggers({ deal })
    expect(bot.fundsTriggerWatch.get(DEAL_ID)).to.have.length(1)
  })
})

describe('fundsTriggerError', () => {
  it('accepts no trigger, and a trigger with market / chase / split', () => {
    expect(fundsTriggerError({})).to.equal(null)
    expect(fundsTriggerError({ triggerPrice: '95' })).to.equal(null)
    expect(
      fundsTriggerError({ triggerPrice: '95', execution: { mode: 'chase' } }),
    ).to.equal(null)
    expect(
      fundsTriggerError({ triggerPrice: '95', execution: { mode: 'split' } }),
    ).to.equal(null)
  })
  it('refuses a trigger with a limit, on combo, or not a positive number', () => {
    expect(
      fundsTriggerError({ triggerPrice: '95', useLimitPrice: true }),
    ).to.match(/limit/)
    expect(
      fundsTriggerError({ triggerPrice: '95', execution: { mode: 'limit' } }),
    ).to.match(/limit/)
    expect(fundsTriggerError({ triggerPrice: '95', combo: true })).to.match(
      /Combo/,
    )
    expect(fundsTriggerError({ triggerPrice: '0' })).to.match(/greater/)
    expect(fundsTriggerError({ triggerPrice: 'abc' })).to.match(/greater/)
  })
})
