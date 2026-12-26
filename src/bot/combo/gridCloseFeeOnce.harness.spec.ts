process.env.NODE_ENV = 'testing'

/**
 * Spec `352.combo-grid-close-books-grid-fees-once`.
 *
 * A combo deal whose grid sells flatten the position closes without a
 * take-profit order. Each grid fill is already booked into `profit.total` net
 * of its own fee (one combo transaction row per booked fill), so the close may
 * only take the fees not netted yet.
 *
 * Drives the REAL `closeDeal` of the combo helper (and of the DCA helper for
 * the control); only I/O is stubbed. Spec `496` adds the same rule for a cancel
 * and drives the real `closeDealById`. Numbers: an okxLinear long combo deal
 * checked against venue fills — gross 7.917, entry fee 0.119082, grid fees
 * 0.068841. Fixture ids are synthetic — this file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import {
  CloseDCATypeEnum,
  DCADealFlags,
  DCADealStatusEnum,
  ExchangeEnum,
  StatusEnum,
} from '../../../types'
import { gridFeeNettedIntoProfit } from './gridFeeNetted'

const DEAL_ID = '000000000000000000000c01'
const BOT_ID = '000000000000000000000c02'
const USER_ID = '000000000000000000000c03'
const GROSS = 7.917
const ENTRY_FEE = 0.119082
const GRID_FEE = 0.068841
const PRICE = 793.88

class FakeBase {
  botId = BOT_ID
  userId = USER_ID
  botType = 'combo'
  loadingComplete = true
  data: any = {
    exchange: ExchangeEnum.okxLinear,
    paperContext: false,
    flags: [],
    profit: { total: 0, totalUsd: 0, freeTotal: 0, freeTotalUsd: 0 },
  }
  orders = new Map()
  get futures() {
    return true
  }
  get isLong() {
    return true
  }
  shouldProceed() {
    return true
  }
  constructor(..._a: any[]) {}
}

let Dca: any
let Combo: any

type Fill = { typeOrder: string; fee: number }

const build = (
  Helper: any,
  opts: {
    combo: boolean
    preTotal: number
    fills: Fill[]
    rows?: Record<string, unknown>[]
    readFails?: boolean
    flags?: string[]
    baseProfit?: boolean
    usdRate?: number
  },
) => {
  const deal: any = {
    deal: {
      _id: DEAL_ID,
      status: DCADealStatusEnum.open,
      flags: [DCADealFlags.newMultiTp, ...(opts.flags ?? [])],
      symbol: { symbol: 'ZECUSD', baseAsset: 'ZEC', quoteAsset: 'USDC' },
      initialBalances: { base: 0, quote: 4108.5267 },
      currentBalances: { base: 0, quote: 4116.4437 },
      profit: {
        total: opts.preTotal,
        totalUsd: opts.preTotal,
        pureBase: 0,
        pureQuote: 0,
      },
      funding: { total: 0, totalUsd: 0 },
      lastPrice: PRICE,
      avgPrice: 0,
      size: 0,
      levels: { complete: 1, all: 5 },
    },
  }
  const reads: unknown[] = []
  const booked: number[] = []
  class TestBot extends Helper {
    getDeal() {
      return deal
    }
    getOrdersByStatusAndDealId() {
      return opts.fills
    }
    async finishDealFunding() {}
    async profitBase() {
      return !!opts.baseProfit
    }
    async getUsdRate() {
      return opts.usdRate ?? 1
    }
    async getCommDeal(_d: any, rows: Fill[] = opts.fills) {
      return rows.reduce((a, o) => a + o.fee, 0)
    }
    saveProfitToDb(usd: number) {
      booked.push(usd)
    }
    async getAggregatedSettings() {
      return {}
    }
    async processDealCloseHoldingLock() {
      return false
    }
    saveDeal() {}
    updateData() {}
    emit() {}
    async processDealClose() {
      return false
    }
    updateUserProfitStep() {}
    persistExecutionState() {}
    clearSplitClose() {}
    clearEntrySplit() {}
    startMethod() {
      return '1'
    }
    endMethod() {}
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
  }
  const bot = new TestBot() as any
  bot.combo = opts.combo
  bot.botId = BOT_ID
  bot.userId = USER_ID
  bot.transactionsDb = {
    readData: async (filter: unknown) => {
      reads.push(filter)
      return opts.readFails
        ? { status: StatusEnum.notok, reason: 'down', data: null }
        : {
            status: StatusEnum.ok,
            reason: null,
            data: { result: opts.rows ?? [] },
          }
    },
  }
  return { bot, deal, reads, booked }
}

describe('combo close without TP books each grid fee once (spec 352)', function () {
  this.timeout(30_000)

  before(function () {
    this.timeout(240_000)
    const req = createRequire(__filename)
    Dca = req('../dcaHelper').default(FakeBase as any)
    Combo = req('../comboHelper').default(Dca)
  })

  it('§1.1/§1.2/§1.3 combo: profit is gross minus every fee once; bot moves the same', async () => {
    const { bot, deal, reads } = build(Combo, {
      combo: true,
      preTotal: GROSS - GRID_FEE,
      fills: [
        { typeOrder: 'dealStart', fee: ENTRY_FEE },
        { typeOrder: 'dealGrid', fee: GRID_FEE },
      ],
      rows: [
        { side: 'SELL', feeQuote: GRID_FEE, feeBase: GRID_FEE / PRICE, priceSell: PRICE },
      ],
    })
    await bot.closeDeal(bot.botId, DEAL_ID)
    const expected = GROSS - ENTRY_FEE - GRID_FEE
    expect(deal.deal.profit.total).to.be.closeTo(7.729077, 1e-9)
    expect(deal.deal.profit.total).to.be.closeTo(expected, 1e-9)
    expect(deal.deal.profit.totalUsd).to.be.closeTo(expected, 1e-9)
    expect(bot.data.profit.total).to.be.closeTo(expected, 1e-9)
    expect(bot.data.profit.totalUsd).to.be.closeTo(expected, 1e-9)
    expect(deal.deal.commission).to.be.closeTo(ENTRY_FEE + GRID_FEE, 1e-9)
    expect(reads[0]).to.deep.include({
      botId: BOT_ID,
      userId: USER_ID,
      dealId: DEAL_ID,
    })
  })

  it('§1.6 a grid fill with no booked transaction still has its fee taken once', async () => {
    const UNBOOKED = 0.01
    const { bot, deal } = build(Combo, {
      combo: true,
      preTotal: GROSS - GRID_FEE,
      fills: [
        { typeOrder: 'dealStart', fee: ENTRY_FEE },
        { typeOrder: 'dealGrid', fee: GRID_FEE },
        { typeOrder: 'dealGrid', fee: UNBOOKED },
      ],
      rows: [{ side: 'SELL', feeQuote: GRID_FEE, priceSell: PRICE }],
    })
    await bot.closeDeal(bot.botId, DEAL_ID)
    expect(deal.deal.profit.total).to.be.closeTo(
      GROSS - GRID_FEE - ENTRY_FEE - UNBOOKED,
      1e-9,
    )
  })

  it('§1.4 a profit-unknown close still books no fee', async () => {
    const { bot, deal } = build(Combo, {
      combo: true,
      preTotal: GROSS - GRID_FEE,
      flags: [DCADealFlags.profitUnknown],
      fills: [
        { typeOrder: 'dealStart', fee: ENTRY_FEE },
        { typeOrder: 'dealGrid', fee: GRID_FEE },
      ],
      rows: [{ side: 'SELL', feeQuote: GRID_FEE, priceSell: PRICE }],
    })
    await bot.closeDeal(bot.botId, DEAL_ID)
    expect(deal.deal.profit.total).to.be.closeTo(GROSS - GRID_FEE, 1e-9)
    expect(deal.deal.commission).to.be.closeTo(ENTRY_FEE + GRID_FEE, 1e-9)
  })

  it('§1.5 DCA deal on this branch: unchanged, the full commission is taken', async () => {
    const { bot, deal, reads } = build(Dca, {
      combo: false,
      preTotal: 1,
      fills: [{ typeOrder: 'dealStart', fee: ENTRY_FEE }],
    })
    await bot.closeDeal(bot.botId, DEAL_ID)
    expect(deal.deal.profit.total).to.be.closeTo(1 - ENTRY_FEE, 1e-9)
    expect(reads).to.have.length(0)
  })

  it('transactions unreadable: falls back to taking every fee (never books more profit than proven)', async () => {
    const { bot, deal } = build(Combo, {
      combo: true,
      preTotal: GROSS - GRID_FEE,
      readFails: true,
      fills: [
        { typeOrder: 'dealStart', fee: ENTRY_FEE },
        { typeOrder: 'dealGrid', fee: GRID_FEE },
      ],
    })
    await bot.closeDeal(bot.botId, DEAL_ID)
    expect(deal.deal.profit.total).to.be.closeTo(
      GROSS - GRID_FEE - ENTRY_FEE - GRID_FEE,
      1e-9,
    )
  })

  describe('§3 netted fee per row = what createTransaction subtracted', () => {
    it('quote profit: a sell nets feeQuote, a buy nets feeBase at its own price', () => {
      expect(
        gridFeeNettedIntoProfit(
          [
            { side: 'SELL', feeQuote: 0.05, feeBase: 0.05 / 800, priceSell: 800 },
            { side: 'BUY', feeQuote: 0, feeBase: 0.0001, priceBuy: 790 },
          ],
          false,
        ),
      ).to.be.closeTo(0.05 + 0.0001 * 790, 1e-12)
    })
    it('base profit: feeBase, or feeQuote at its own price', () => {
      expect(
        gridFeeNettedIntoProfit(
          [
            { side: 'SELL', feeQuote: 0.08, feeBase: 0, priceSell: 800 },
            { side: 'BUY', feeQuote: 0, feeBase: 0.0002, priceBuy: 790 },
          ],
          true,
        ),
      ).to.be.closeTo(0.08 / 800 + 0.0002, 1e-12)
    })
  })
})

describe('combo cancel books each grid fee once (spec 496)', function () {
  this.timeout(30_000)

  before(function () {
    this.timeout(240_000)
    const req = createRequire(__filename)
    Dca ??= req('../dcaHelper').default(FakeBase as any)
    Combo ??= req('../comboHelper').default(Dca)
  })

  const fills = [
    { typeOrder: 'dealStart', fee: ENTRY_FEE },
    { typeOrder: 'dealGrid', fee: GRID_FEE },
  ]
  const rows = [{ side: 'SELL', feeQuote: GRID_FEE, priceSell: PRICE }]
  const cancel = (bot: any) =>
    bot.closeDealById(bot.botId, DEAL_ID, CloseDCATypeEnum.cancel, false)

  it('§1.1/§1.2/§1.3 deal, bot and profit history are gross minus every fee once', async () => {
    const { bot, deal, booked } = build(Combo, {
      combo: true,
      preTotal: GROSS - GRID_FEE,
      fills,
      rows,
    })
    await cancel(bot)
    expect(deal.deal.status).to.equal(DCADealStatusEnum.canceled)
    expect(deal.deal.profit.total).to.be.closeTo(7.729077, 1e-9)
    expect(deal.deal.profit.totalUsd).to.be.closeTo(7.729077, 1e-9)
    // The bot and the history are credited here, with the deal's whole profit.
    expect(bot.data.profit.total).to.be.closeTo(7.729077, 1e-9)
    expect(bot.data.profit.totalUsd).to.be.closeTo(7.729077, 1e-9)
    expect(booked).to.have.length(1)
    expect(booked[0]).to.be.closeTo(7.729077, 1e-9)
    expect(deal.deal.commission).to.be.closeTo(ENTRY_FEE + GRID_FEE, 1e-9)
  })

  it('§1.1 base profit: the fee still owed is priced in USD at the last price', async () => {
    const { bot, deal, booked } = build(Combo, {
      combo: true,
      baseProfit: true,
      usdRate: 2,
      preTotal: 1,
      fills: [
        { typeOrder: 'dealStart', fee: 0.002 },
        { typeOrder: 'dealGrid', fee: 0.001 },
      ],
      rows: [{ side: 'SELL', feeBase: 0.001, feeQuote: 0, priceSell: PRICE }],
    })
    await cancel(bot)
    expect(deal.deal.profit.total).to.be.closeTo(1 - 0.002, 1e-12)
    expect(booked[0]).to.be.closeTo(1 - 0.002 * PRICE * 2, 1e-9)
  })

  it('§1.4 a grid fill with no booked transaction still has its fee taken once', async () => {
    const UNBOOKED = 0.01
    const { bot, deal } = build(Combo, {
      combo: true,
      preTotal: GROSS - GRID_FEE,
      fills: [...fills, { typeOrder: 'dealGrid', fee: UNBOOKED }],
      rows,
    })
    await cancel(bot)
    expect(deal.deal.profit.total).to.be.closeTo(7.729077 - UNBOOKED, 1e-9)
  })

  it('§1.5 transactions unreadable: every fee is taken, never more profit than proven', async () => {
    const { bot, deal } = build(Combo, {
      combo: true,
      preTotal: GROSS - GRID_FEE,
      readFails: true,
      fills,
    })
    await cancel(bot)
    expect(deal.deal.profit.total).to.be.closeTo(7.660236, 1e-9)
  })
})

/** Spec `497`: the same rule for a deal closed on the venue at a price. */
describe('combo closed on the venue books the whole deal once (spec 497)', function () {
  this.timeout(30_000)

  before(function () {
    this.timeout(240_000)
    const req = createRequire(__filename)
    Dca ??= req('../dcaHelper').default(FakeBase as any)
    Combo ??= req('../comboHelper').default(Dca)
  })

  const CLOSE_FEE = 0.4
  const QTY = 0.5
  const QUOTE_LEFT = 3700
  const LIQ = 780

  it('§1.1/§1.2/§1.3 quote profit: grid profit reaches the bot, every fee is taken once', async () => {
    const { bot, deal, booked } = build(Combo, {
      combo: true,
      preTotal: 2 - GRID_FEE,
      fills: [
        { typeOrder: 'dealStart', fee: ENTRY_FEE },
        { typeOrder: 'dealGrid', fee: GRID_FEE },
      ],
      rows: [{ side: 'SELL', feeQuote: GRID_FEE, priceSell: PRICE }],
    })
    deal.deal.currentBalances = { base: QTY, quote: QUOTE_LEFT }
    const gross = QUOTE_LEFT + QTY * LIQ - 4108.5267
    await bot.closeDeal(bot.botId, DEAL_ID, undefined, LIQ, CLOSE_FEE)
    const expected = gross - ENTRY_FEE - GRID_FEE - CLOSE_FEE
    expect(deal.deal.profit.total).to.be.closeTo(expected, 1e-9)
    expect(deal.deal.profit.totalUsd).to.be.closeTo(expected, 1e-9)
    expect(bot.data.profit.total).to.be.closeTo(expected, 1e-9)
    expect(bot.data.profit.totalUsd).to.be.closeTo(expected, 1e-9)
    expect(booked).to.have.length(1)
    expect(booked[0]).to.be.closeTo(expected, 1e-9)
  })

  it('§1.1/§1.2 coin profit: grid profit is counted once', async () => {
    const { bot, deal, booked } = build(Combo, {
      combo: true,
      baseProfit: true,
      preTotal: 0.01,
      fills: [
        { typeOrder: 'dealStart', fee: 0.002 },
        { typeOrder: 'dealGrid', fee: 0.001 },
      ],
      rows: [{ side: 'SELL', feeBase: 0.001, feeQuote: 0, priceSell: PRICE }],
    })
    deal.deal.currentBalances = { base: QTY, quote: QUOTE_LEFT }
    const gross = (QUOTE_LEFT + QTY * LIQ - 4108.5267) / LIQ
    await bot.closeDeal(bot.botId, DEAL_ID, undefined, LIQ, CLOSE_FEE)
    const expected = gross - 0.003 - CLOSE_FEE / LIQ
    expect(deal.deal.profit.total).to.be.closeTo(expected, 1e-9)
    expect(bot.data.profit.total).to.be.closeTo(expected, 1e-9)
    expect(booked[0]).to.be.closeTo(deal.deal.profit.totalUsd, 1e-9)
  })
})
