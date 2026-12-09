process.env.NODE_ENV = 'testing'

/**
 * Spec `400` — a futures deal closed by a venue liquidation books its fees.
 *
 * The REAL `processLiquidationOrder` → `closeAllDeals` → `closeDealById` →
 * `closeDeal` chain runs on a short futures deal (7191.2 base sold at an
 * average of 0.036952, 0.05314733 of entry fees) liquidated at 0.039918.
 * Before spec 400 the close reached `closeDeal` without a fee: the deal saved
 * no commission and its profit was the price move alone (-21.33), leaving out
 * every fee the deal paid.
 *
 * Only the venue and persistence are faked. Identifiers are synthetic (this
 * file is public).
 *
 * Run: npx mocha -r ts-node/register src/bot/dca/liquidationCloseBooksFee.spec.ts
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import {
  CloseDCATypeEnum,
  DCACloseTriggerEnum,
  DCADealStatusEnum,
  ExchangeEnum,
  OrderSideEnum,
  StatusEnum,
} from '../../../types'

const DEAL_ID = '000000000000000000000d40'
const SYMBOL = 'PORTALUSDT'
const SIZE = 7191.2
const AVG = 0.036952
const LIQ = 0.039918
const ENTRY_FEES = 0.05314733
const TAKER = 0.00055
const VENUE_FEE = 0.15789 // what the venue charged on the liquidation fills

class FakeBase {
  botId = '000000000000000000000b40'
  userId = '000000000000000000000440'
  botType = 'dca'
  loadingComplete = true
  data: any = {
    exchange: ExchangeEnum.bybitUsdm,
    paperContext: false,
    flags: [],
    settings: { futures: true, pair: [SYMBOL] },
    profit: { total: 0, totalUsd: 0, freeTotal: 0, freeTotalUsd: 0 },
  }
  orders = new Map()
  allowToPlaceOrders = new Map()
  get futures() {
    return true
  }
  get isLong() {
    return false
  }
  get combo() {
    return false
  }
  shouldProceed() {
    return true
  }
  constructor(..._a: any[]) {}
}

const loadModule = createRequire(__filename)
let Helper: any

const buildBot = (venueFills: any[] | undefined) => {
  const deal: any = {
    deal: {
      _id: DEAL_ID,
      status: DCADealStatusEnum.open,
      symbol: { symbol: SYMBOL, baseAsset: 'PORTAL', quoteAsset: 'USDT' },
      createTime: 1795800000000,
      size: SIZE,
      avgPrice: AVG,
      lastPrice: 0.0395,
      initialBalances: { base: SIZE, quote: 0 },
      currentBalances: { base: 0, quote: SIZE * AVG },
      profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
    },
  }
  const saved: any[] = []
  const closeDealArgs: any[] = []
  class TestBot extends Helper {
    // the helper's own field, not the base's getter
    isLong = false
    saved = saved
    closeDealArgs = closeDealArgs
    exchange: any = {
      futures_getPositions: async () => ({ status: StatusEnum.notok }),
      getAccountFills: async () =>
        venueFills
          ? { status: StatusEnum.ok, data: venueFills }
          : { status: StatusEnum.notok },
    }
    getDeal() {
      return deal.deal.status === DCADealStatusEnum.open ? deal : undefined
    }
    getOpenDeals() {
      return deal.deal.status === DCADealStatusEnum.open ? [deal] : []
    }
    async closeDeal(...args: any[]) {
      closeDealArgs.push(args)
      return super.closeDeal(...args)
    }
    async getAggregatedSettings() {
      return {}
    }
    requestDealCloseApproval() {
      return true
    }
    async getUserFee() {
      return { maker: 0.0002, taker: TAKER }
    }
    async finishDealFunding() {}
    async profitBase() {
      return false
    }
    async getUsdRate() {
      return 1
    }
    async getCommDeal() {
      return ENTRY_FEES
    }
    async getLatestPrice() {
      return LIQ
    }
    async clearDealTimer() {}
    async cancelAllOrder() {
      return []
    }
    async clearNotEnoughBalanceForClose() {}
    async holdForTokenRatioChange() {
      return false
    }
    async linkLiquidationOrderToDeals() {}
    recordLiquidationChunk() {}
    saveProfitToDb() {}
    saveDeal(_d: any, u: any) {
      saved.push(u)
    }
    updateData() {}
    emit() {}
    async processDealClose() {
      return false
    }
    updateUserProfitStep() {}
    persistExecutionState() {}
    clearSplitClose() {}
    clearEntrySplit() {}
    endCloseExecution() {}
    startMethod() {
      return '1'
    }
    endMethod() {}
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    handleErrors() {}
  }
  return { bot: new TestBot() as any, deal }
}

const liquidationReport = () =>
  ({
    symbol: SYMBOL,
    clientOrderId: 'bybitLinear_liq_00000000-0000-0000-0000-000000000000',
    orderId: '1',
    side: OrderSideEnum.buy,
    price: `${LIQ}`,
    origQty: `${SIZE}`,
    executedQty: `${SIZE}`,
    status: 'FILLED',
    updateTime: 1795827607268,
  }) as any

const pricedMove = SIZE * AVG - SIZE * LIQ // -21.33, the price move alone

describe('spec 400 — a liquidation close books the deal’s fees', () => {
  before(function () {
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })

  it('venue reports no fills: commission = entry fees + taker estimate, profit net of both', async () => {
    const { bot, deal } = buildBot(undefined)
    await bot.processLiquidationOrder(liquidationReport())
    const closeFee = SIZE * LIQ * TAKER
    expect(bot.closeDealArgs).to.have.length(1)
    expect(bot.closeDealArgs[0][3]).to.equal(LIQ)
    expect(bot.closeDealArgs[0][4]).to.be.closeTo(closeFee, 1e-12)
    expect(deal.deal.status).to.equal(DCADealStatusEnum.closed)
    expect(deal.deal.commission).to.be.closeTo(ENTRY_FEES + closeFee, 1e-12)
    expect(deal.deal.profit.total).to.be.closeTo(
      pricedMove - ENTRY_FEES - closeFee,
      1e-9,
    )
    expect(bot.saved.at(-1).commission).to.be.closeTo(
      ENTRY_FEES + closeFee,
      1e-12,
    )
  })

  it('venue fills carry a fee: that fee is booked, not the estimate', async () => {
    const fills = [
      {
        symbol: SYMBOL,
        side: 'BUY',
        timestamp: 1795827607268,
        price: `${LIQ}`,
        quantity: `${SIZE}`,
        fee: `${VENUE_FEE}`,
        fillType: 'Liquidation',
      },
    ]
    const { bot, deal } = buildBot(fills)
    await bot.processLiquidationOrder(liquidationReport())
    expect(bot.closeDealArgs[0][4]).to.be.closeTo(VENUE_FEE, 1e-12)
    expect(deal.deal.commission).to.be.closeTo(ENTRY_FEES + VENUE_FEE, 1e-12)
    expect(deal.deal.profit.total).to.be.closeTo(
      pricedMove - ENTRY_FEES - VENUE_FEE,
      1e-9,
    )
    // held only for the close
    expect(bot.liquidationFeePerUnit?.has(SYMBOL) ?? false).to.equal(false)
  })

  it('a liquidation close reached without processLiquidationOrder still books the estimate', async () => {
    const { bot, deal } = buildBot(undefined)
    await bot.closeDealById(
      bot.botId,
      DEAL_ID,
      CloseDCATypeEnum.closeByMarket,
      undefined,
      undefined,
      true,
      false,
      undefined,
      LIQ,
      true,
      DCACloseTriggerEnum.liquidation,
    )
    expect(deal.deal.commission).to.be.closeTo(
      ENTRY_FEES + SIZE * LIQ * TAKER,
      1e-12,
    )
  })
})
