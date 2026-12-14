process.env.NODE_ENV = 'testing'

/**
 * Spec 434 §2.7 (maker rebates booked signed) — grid bots created before the
 * fee ledger (no `BotFlags.feeByAsset`) book the venue's observed on-pair
 * fee, rebates included, instead of the stored-rate estimate. The ledger
 * (`feePaid`/`feeByAsset`) and the third-asset zero-booking stay gated.
 *
 * Harness copied from `gridFuturesBuyFeeProfit.spec.ts` (spec 275): drives the
 * REAL `createTransaction` / `closeLegFeeQuote` off the mixin with a fake base.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import {
  BotType,
  ExchangeEnum,
  FuturesStrategyEnum,
  OrderSideEnum,
  PositionSide,
  StatusEnum,
  StrategyEnum,
  TypeOrderEnum,
} from '../../types'
import { MathHelper } from '../utils/math'
import { createRequire } from 'module'

const BOT_ID = 'bbbbbbbbbbbbbbbbbbbb0434'
const USER_ID = 'aaaaaaaaaaaaaaaaaaaa0434'
const BUY_PRICE = 0.07498
const SELL_PRICE = 0.07581
const QTY = 15

let Helper: any

const fill = (over: any): any => ({
  clientOrderId: 'GRID-RO-sell-0434',
  orderId: 's0434',
  botId: BOT_ID,
  symbol: 'CCUSDT',
  baseAsset: 'CC',
  quoteAsset: 'USDT',
  exchange: ExchangeEnum.okx,
  side: OrderSideEnum.sell,
  type: 'LIMIT',
  status: 'FILLED',
  typeOrder: TypeOrderEnum.regular,
  price: `${SELL_PRICE}`,
  origPrice: `${SELL_PRICE}`,
  origQty: `${QTY}`,
  executedQty: `${QTY}`,
  updateTime: 1795543296258,
  ...over,
})

const makeBot = (opts: {
  feeByAsset: boolean
  futures?: boolean
  exchange?: ExchangeEnum
}) => {
  const transactions: any[] = []
  const filled: any[] = []
  const futures = opts.futures ?? true
  class TestBot extends Helper {
    public transactions = transactions
    public filled = filled
    public updates: any[] = []
    public botId = BOT_ID
    public userId = USER_ID
    public botType = BotType.grid
    public math = new MathHelper()
    public orderQueue: any[] = []
    public data: any = {
      _id: BOT_ID,
      userId: USER_ID,
      exchange: opts.exchange ?? ExchangeEnum.okx,
      paperContext: false,
      flags: opts.feeByAsset ? ['feeByAsset'] : [],
      symbol: { symbol: 'CCUSDT', baseAsset: 'CC', quoteAsset: 'USDT' },
      settings: {
        name: 'buy fee',
        pair: 'CCUSDT',
        futures,
        coinm: false,
        strategy: StrategyEnum.long,
        futuresStrategy: FuturesStrategyEnum.neutral,
        profitCurrency: 'quote',
        newProfit: true,
        feeOrder: false,
        topPrice: 0.0754,
      },
      transactionsCount: { buy: 0, sell: 0 },
      initialPrice: 0.0754,
      initialPriceStart: 0.0754,
      initialBalances: { base: 0, quote: 100 },
      currentBalances: { base: 0, quote: 100 },
      position: { side: PositionSide.BOTH, qty: 0, price: 0 },
      profit: { total: 0, totalUsd: 0, freeTotal: 0, freeTotalUsd: 0 },
    }
    /** BUY at 0.07498 (level 0) is matched against the SELL at level 1. */
    public initialGrid: any[] = [
      { price: { buy: BUY_PRICE, sell: 0.0754 } },
      { price: { buy: 0.0754, sell: SELL_PRICE } },
    ]
    public exchange: any = {}
    public transactionDb: any = {
      countData: async () => ({ status: StatusEnum.ok, data: { result: 0 } }),
      createData: async (doc: any) => {
        transactions.push(doc)
        return {
          status: StatusEnum.ok,
          data: { ...doc, _id: `t${transactions.length}`, updateTime: 0 },
        }
      },
    }
    get futures() {
      return futures
    }
    get coinm() {
      return false
    }
    get futuresStrategy() {
      return FuturesStrategyEnum.neutral
    }
    get isShort() {
      return false
    }
    async getExchangeInfo() {
      return {
        pair: 'CCUSDT',
        priceAssetPrecision: 5,
        baseAsset: { minAmount: 1, step: 1, name: 'CC' },
        quoteAsset: { minAmount: 1, step: 0.00001, name: 'USDT' },
      }
    }
    async generateCurrentGrids() {
      return []
    }
    /** 15 × 0.0002 = 0.003 base on the buy; 15 × 0.07581 × 0.0002 on the sell. */
    async getUserFee() {
      return { maker: 0.0002, taker: 0.00055 }
    }
    async getUsdRate() {
      return 1
    }
    getOrdersByStatusAndDealId() {
      return filled
    }
    updateUserProfitStep() {}
    saveProfitToDb() {}
    deleteOrder() {}
    updateData(data: any) {
      this.updates.push(data)
    }
    emit() {}
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    handleErrors() {}
  }
  return new (TestBot as any)()
}

/** 15 × 0.07581 × 0.0002 — the stored maker rate the estimate uses. */
const SELL_ESTIMATE = QTY * SELL_PRICE * 0.0002

describe('spec 434 §2.7 — grid bots without the fee ledger book observed rebates', () => {
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('./helper').default(
      class {
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  it('a quote rebate on a SELL is booked negative, not the estimate', async () => {
    const bot = makeBot({ feeByAsset: false, futures: false })
    await bot.createTransaction(fill({ feePaid: '-0.0005', feeSide: 'quote' }))
    expect(bot.transactions[0].feeQuote).to.be.closeTo(-0.0005, 1e-12)
  })

  it('an OKX maker SELL with a quote fee and a base rebate nets both legs', async () => {
    const bot = makeBot({ feeByAsset: false, futures: false })
    await bot.createTransaction(
      fill({
        feeBreakdown: [
          { asset: 'USDT', amount: '0.0001' },
          { asset: 'CC', amount: '-0.01' },
        ],
      }),
    )
    expect(bot.transactions[0].feeQuote).to.be.closeTo(
      0.0001 - 0.01 * SELL_PRICE,
      1e-12,
    )
  })

  it('a charged on-pair fee is booked as observed', async () => {
    const bot = makeBot({ feeByAsset: false, futures: false })
    await bot.createTransaction(fill({ feePaid: '0.0003', feeSide: 'quote' }))
    expect(bot.transactions[0].feeQuote).to.be.closeTo(0.0003, 1e-12)
  })

  it('an OKX filled order reporting 0 is a free fill', async () => {
    const bot = makeBot({ feeByAsset: false, futures: false })
    await bot.createTransaction(fill({ feePaid: '0', feeSide: 'quote' }))
    expect(bot.transactions[0].feeQuote).to.equal(0)
  })

  it('an omitted fee keeps the estimate', async () => {
    const bot = makeBot({ feeByAsset: false, futures: false })
    await bot.createTransaction(fill({}))
    expect(bot.transactions[0].feeQuote).to.be.closeTo(SELL_ESTIMATE, 1e-12)
  })

  it('a third-asset fee keeps the estimate and writes no ledger (legacy rule kept)', async () => {
    const bot = makeBot({ feeByAsset: false, futures: false })
    await bot.createTransaction(fill({ feePaid: '0.001', feeAsset: 'OKB' }))
    expect(bot.transactions[0].feeQuote).to.be.closeTo(SELL_ESTIMATE, 1e-12)
    const last = bot.updates.filter((u: any) => u.profit).pop()
    expect(last.feePaid).to.equal(undefined)
    expect(last.feeByAsset).to.equal(undefined)
  })

  it('a futures close leg books its observed rebate', async () => {
    const bot = makeBot({
      feeByAsset: false,
      futures: true,
      exchange: ExchangeEnum.okxLinear,
    })
    const fee = await bot.closeLegFeeQuote(
      fill({
        exchange: ExchangeEnum.okxLinear,
        feePaid: '-0.0004',
        feeSide: 'quote',
      }),
      QTY,
    )
    expect(fee).to.be.closeTo(-0.0004, 1e-12)
  })
})
