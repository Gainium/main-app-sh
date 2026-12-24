process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec
 * `472.the-unpaired-fills-entry-reads-the-order-status`.
 *
 * `readUnpairedEntry()` filters the ledger rows on `status`, so the query has
 * to select it. The order store here returns ONLY the fields the caller
 * projects, as the database does; a stub that hands back whole rows cannot see
 * a field that was never asked for. Everything else is the REAL grid helper:
 * fills folded by `calculatePosition`, the refresh by `updateLiveStats`, the
 * close by `profitAfterPositionClosed`. Harness shape copied from
 * `gridCloseEntryWithoutTpSl.spec.ts`.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before, after } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import {
  BotMarginTypeEnum,
  ExchangeEnum,
  FuturesStrategyEnum,
  PositionSide,
  StatusEnum,
  TypeOrderEnum,
} from '../../types'
import { MathHelper } from '../utils/math'
import MainBot from './main'
import { botMonitor } from './botMonitor'

type Row = {
  clientOrderId: string
  side: 'BUY' | 'SELL'
  price: string
  origQty: string
  executedQty: string
  updateTime: number
  status: string
  typeOrder: TypeOrderEnum
  symbol: string
}

const T0 = 1790000000000
const row = (
  clientOrderId: string,
  side: 'BUY' | 'SELL',
  price: number,
  at: number,
  over: Partial<Row> = {},
): Row => ({
  clientOrderId,
  symbol: 'XUSDT',
  side,
  price: `${price}`,
  origQty: '10',
  executedQty: '10',
  updateTime: T0 + at * 1000,
  status: 'FILLED',
  typeOrder: TypeOrderEnum.regular,
  ...over,
})

/** Bought into a fall; both bounces paired the lowest buy. */
const FILLS = [
  row('B-100', 'BUY', 1.0, 1),
  row('B-098', 'BUY', 0.98, 2),
  row('B-096a', 'BUY', 0.96, 3),
  row('S-098a', 'SELL', 0.98, 4),
  row('B-096b', 'BUY', 0.96, 5),
  row('S-098b', 'SELL', 0.98, 6),
]
const PAIRS: [string, string][] = [
  ['B-096a', 'S-098a'],
  ['B-096b', 'S-098b'],
]
const REALIZED = 2 * 10 * (0.98 - 0.96)
/** The unpaired fills: BUY 10 @ 1.00 and BUY 10 @ 0.98. */
const UNPAIRED_ENTRY = 0.99
/** Cancelled by the venue after 4 of its 10 executed. */
const PARTIAL = row('B-094', 'BUY', 0.94, 7, {
  status: 'CANCELED',
  executedQty: '4',
})
const MARK = 0.95

let Helper: any
const realLiveStats = botMonitor.calculateGridLiveStats

/** What a MongoDB inclusion projection returns; `{}` selects every field. */
const project = (r: any, fields: Record<string, number> = {}) => {
  const keys = Object.keys(fields).filter((k) => fields[k])
  return keys.length
    ? Object.fromEntries(keys.filter((k) => k in r).map((k) => [k, r[k]]))
    : { ...r }
}

const makeBot = () => {
  class TestBot extends (Helper as any) {
    public botId = 'bot'
    public userId = 'user'
    public math = new MathHelper()
    public rows: Row[] = []
    public warnings: string[] = []
    public data: any = {
      _id: 'bot',
      userId: 'user',
      exchange: ExchangeEnum.paperBinanceUsdm,
      paperContext: true,
      symbol: { symbol: 'XUSDT', baseAsset: 'X', quoteAsset: 'USDT' },
      settings: {
        pair: 'XUSDT',
        futures: true,
        coinm: false,
        futuresStrategy: FuturesStrategyEnum.neutral,
        marginType: BotMarginTypeEnum.cross,
        leverage: 1,
        profitCurrency: 'quote',
      },
      initialBalances: { base: 0, quote: 100 },
      initialPrice: 1,
      position: { side: PositionSide.LONG, qty: 0, price: 0 },
      positionHistory: [],
      profit: { total: 0, totalUsd: 0, freeTotal: 0, freeTotalUsd: 0 },
    }
    public ordersDb: any = {
      readData: async (_query: any, fields: any) => ({
        status: StatusEnum.ok,
        data: { result: this.rows.map((r) => project(r, fields)) },
      }),
    }
    public transactionDb: any = {
      readData: async (_query: any, fields: any) => ({
        status: StatusEnum.ok,
        data: {
          result: PAIRS.map(([idBuy, idSell]) =>
            project({ idBuy, idSell }, fields),
          ),
        },
      }),
    }
    get futures() {
      return true
    }
    get coinm() {
      return false
    }
    get isBitget() {
      return false
    }
    get currentLeverage() {
      return 1
    }
    get isShort() {
      return false
    }
    calculateAbstractPosition = MainBot.prototype.calculateAbstractPosition
    async getExchangeInfo() {
      return {
        pair: 'XUSDT',
        priceAssetPrecision: 5,
        baseAsset: { minAmount: 1, step: 1, name: 'X' },
        quoteAsset: { minAmount: 5, step: 0.00001, name: 'USDT' },
      }
    }
    async baseAssetPrecision() {
      return 0
    }
    async getUserFee() {
      return { maker: 0, taker: 0 }
    }
    async getUsdRate() {
      return 1
    }
    shouldProceed() {
      return true
    }
    setStatsTimer() {}
    saveProfitToDb() {}
    updateData() {}
    emit() {}
    handleLog() {}
    handleDebug() {}
    handleWarn(text: string) {
      this.warnings.push(text)
    }
    handleErrors() {}
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  return new (TestBot as any)()
}

/** Every row folded into the position and stored, its round trips booked. */
const loaded = async (rows: Row[] = FILLS) => {
  const bot = makeBot()
  for (const r of rows) {
    await bot.calculatePosition({ ...r, origQty: r.executedQty })
  }
  bot.rows = rows
  bot.data.profit.total = REALIZED
  return bot
}

let statsTime = 1
const sampleLiveStats = async (bot: any) => {
  statsTime += 60000
  await bot.updateLiveStats(bot.botId, statsTime)
}

describe('the unpaired-fills entry reads the order status (spec 472)', () => {
  before(function () {
    this.timeout(180000)
    const mod = createRequire(__filename)('./helper')
    Helper = mod.default(
      class {
        constructor(..._a: any[]) {}
      } as any,
    )
    ;(botMonitor as any).calculateGridLiveStats = async () => {}
  })
  after(() => {
    ;(botMonitor as any).calculateGridLiveStats = realLiveStats
  })

  it('§1.1 stored fills net to the position: the entry is theirs, not the average', async () => {
    const bot = await loaded()
    expect(bot.data.position.qty).to.equal(20)
    expect(bot.data.position.price).to.be.closeTo(0.97333, 1e-9)
    const entry = await bot.closeEntryPrice('')
    expect(bot.warnings).to.deep.equal([])
    expect(entry).to.be.closeTo(UNPAIRED_ENTRY, 1e-9)
  })

  it('§1.2 the open position is published on that entry', async () => {
    const bot = await loaded()
    await sampleLiveStats(bot)
    expect(bot.data.closeEntry.entry).to.be.closeTo(UNPAIRED_ENTRY, 1e-9)
  })

  it('§1.3 a value-changed TP/SL is decided on that entry', async () => {
    const bot = await loaded()
    await bot.refreshTpSlEntry()
    expect(bot.tpSlEntryPrice(bot.data.position)).to.be.closeTo(
      UNPAIRED_ENTRY,
      1e-9,
    )
  })

  it('§1.4 the close books what the fills did', async () => {
    const bot = await loaded()
    await bot.profitAfterPositionClosed(
      row('TP-close', 'SELL', MARK, 8, {
        typeOrder: TypeOrderEnum.stop,
        origQty: '20',
        executedQty: '20',
      }),
    )
    const cash = FILLS.reduce(
      (acc, f) => acc + (f.side === 'SELL' ? 10 : -10) * +f.price,
      20 * MARK,
    )
    expect(bot.data.profit.total).to.be.closeTo(cash, 1e-9)
  })

  it('§2.2 a level cancelled after a partial fill counts for its executed part', async () => {
    const bot = await loaded([...FILLS, PARTIAL])
    expect(bot.data.position.qty).to.equal(24)
    const entry = await bot.closeEntryPrice('')
    expect(bot.warnings).to.deep.equal([])
    expect(entry).to.be.closeTo((10 * 1.0 + 10 * 0.98 + 4 * 0.94) / 24, 1e-9)
  })

  it('§2.3 a ledger that does not net to the position keeps the average', async () => {
    const bot = await loaded()
    bot.rows = FILLS.slice(1)
    expect(await bot.closeEntryPrice('')).to.equal(bot.data.position.price)
    expect(bot.warnings).to.have.length(1)
  })
})
