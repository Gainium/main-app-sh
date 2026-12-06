process.env.NODE_ENV = 'testing'

/**
 * A Bitget spot short closed twice by a market take profit's two remainder
 * paths. Replays the order rows a deal left on 2026-11-21, before the spec
 * `384` over-close bound existed:
 *
 * - entries sold 4.91 + 5 × 4.92 = 29.51 base;
 * - the MARKET take profit for 29.51 was sent as a quote amount and filled
 *   27.23 base;
 * - the stream's sweep (`buyRemainder`) bought 2.11 more with a `br` order and
 *   merged it into the take profit row: 29.34, quote 18.888881;
 * - a close sweep, sized off the pre-merge 27.24, then bought 2.27 more with a
 *   D-SR take profit. Total bought back: 31.61 for a position of 29.51.
 *
 * These tests drive the real `dcaHelper.closingOrderOverClose` on those rows
 * in both orders the second close can arrive in, and show that the bound
 * refuses the D-SR on current code. They also check that the venue's placement
 * answer (27.23) cannot shrink the merged row back to the pre-merge figure the
 * bound would then let through (spec `193`).
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { ExchangeEnum, StatusEnum, StrategyEnum } from '../../types'
import { MathHelper } from '../utils/math'
import { heldExecutionAheadOfAnswer } from './staleExecutionReport'
import { createRequire } from 'module'

const DEAL_ID = 'aaaaaaaaaaaaaaaaaaaa1121'
const BOT_ID = 'bbbbbbbbbbbbbbbbbbbb1121'
const TP_ID = 'D-TP-TU9H-1121'
const BR_ID = 'GA-BR-s03n-1121'

const entries = (): any[] =>
  [
    ['D-BO-1121', 'dealStart', '4.91', '0.5993'],
    ['D-RO-1-1121', 'dealRegular', '4.92', '0.6114'],
    ['D-RO-2-1121', 'dealRegular', '4.92', '0.6245'],
    ['D-RO-3-1121', 'dealRegular', '4.92', '0.639'],
    ['D-RO-4-1121', 'dealRegular', '4.92', '0.6549'],
    ['D-RO-5-1121', 'dealRegular', '4.92', '0.6725'],
  ].map(([id, typeOrder, qty, price]) => ({
    clientOrderId: id,
    botId: BOT_ID,
    dealId: DEAL_ID,
    symbol: 'DEBITUSDT',
    side: 'SELL',
    type: typeOrder === 'dealStart' ? 'MARKET' : 'LIMIT',
    typeOrder,
    status: 'FILLED',
    price,
    origQty: qty,
    executedQty: qty,
    cummulativeQuoteQty: `${+qty * +price}`,
  }))

/** The take profit as the book filled it: 27.23 of 29.51. */
const tpBook = (): any => ({
  clientOrderId: TP_ID,
  botId: BOT_ID,
  dealId: DEAL_ID,
  symbol: 'DEBITUSDT',
  side: 'BUY',
  type: 'MARKET',
  typeOrder: 'dealTP',
  status: 'FILLED',
  price: '0.6438',
  origQty: '29.51',
  executedQty: '27.23',
  cummulativeQuoteQty: '17.530674',
})

/** The take profit after `buyRemainder` merged its 2.11 sweep (prod row). */
const tpMerged = (): any => ({
  ...tpBook(),
  executedQty: '29.34',
  cummulativeQuoteQty: '18.888881',
})

const brRow = (): any => ({
  clientOrderId: BR_ID,
  botId: BOT_ID,
  dealId: DEAL_ID,
  symbol: 'DEBITUSDT',
  side: 'BUY',
  type: 'MARKET',
  typeOrder: 'br',
  status: 'FILLED',
  price: '0.6437',
  origQty: '2.29',
  executedQty: '2.11',
  cummulativeQuoteQty: '1.358207',
})

/** The close sweep's market take profit, sized off the pre-merge row. */
const dsr = (): any => ({
  clientOrderId: 'D-SR-XuF2-1121',
  botId: BOT_ID,
  dealId: DEAL_ID,
  symbol: 'DEBITUSDT',
  side: 'BUY',
  type: 'MARKET',
  typeOrder: 'dealTP',
  status: 'NEW',
  price: '0.6431',
  origQty: '2.27',
  executedQty: '0',
})

let Helper: any

const makeBot = (memory: any[], stored: any[]) => {
  const records: any[] = []
  class TestBot extends Helper {
    public math = new MathHelper()
    public orders = new Map<string, any>(
      memory.map((o) => [o.clientOrderId, o]),
    )
    public deals = new Map<string, any>([
      [
        DEAL_ID,
        {
          deal: {
            _id: DEAL_ID,
            status: 'open',
            strategy: StrategyEnum.short,
            settings: { profitCurrency: 'quote' },
          },
        },
      ],
    ])
    public botId = BOT_ID
    public userId = 'cccccccccccccccccccc1121'
    public botType = 'dca'
    public remainderSweepsRunning = new Set<string>()
    public data: any = { exchange: ExchangeEnum.bitget, settings: {} }
    public overCloseGuardDb = {
      createData: async (r: any) => {
        records.push(r)
        return { status: StatusEnum.ok, reason: null, data: r }
      },
    }
    public ordersDb = {
      readData: async () => ({
        status: StatusEnum.ok,
        reason: null,
        data: { result: stored },
      }),
    }
    get futures() {
      return false
    }
    get coinm() {
      return false
    }
    async getAggregatedSettings() {
      return { profitCurrency: 'quote' }
    }
    async profitBase() {
      return false
    }
    async baseAssetPrecision() {
      return 2
    }
    getOrdersByStatusAndDealId() {
      return [...this.orders.values()]
    }
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
  }
  return { bot: new (TestBot as any)(), records }
}

describe('Bitget spot short: no second close beside a take profit remainder sweep', () => {
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('./dcaHelper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  it('the D-SR sent while the take profit is still being swept is refused', async () => {
    const { bot, records } = makeBot(
      [...entries(), tpBook(), brRow()],
      [...entries(), tpBook()],
    )
    bot.remainderSweepsRunning.add(TP_ID)
    const order = dsr()
    expect(await bot.closingOrderOverClose(order)).to.equal('refuse')
    expect(order.origQty).to.equal('2.27')
    await new Promise((r) => setImmediate(r))
    expect(records).to.have.length(1)
    expect(records[0]).to.include({ action: 'refuse', unit: 'base' })
    expect(records[0].position).to.be.closeTo(29.51, 1e-9)
    // The sweeping row counts at its full size, the br row not at all.
    expect(records[0].closed).to.be.closeTo(29.51, 1e-9)
  })

  it('the D-SR sent after the sweep merged its fill into the take profit is refused (prod order)', async () => {
    const { bot, records } = makeBot(
      [...entries(), tpMerged(), brRow()],
      [...entries(), tpMerged(), brRow()],
    )
    expect(await bot.closingOrderOverClose(dsr())).to.equal('refuse')
    await new Promise((r) => setImmediate(r))
    expect(records[0].closed).to.be.closeTo(29.34, 1e-9)
    expect(records[0].cap).to.be.closeTo(0.17, 1e-9)
  })

  it('a stale Mongo row does not let it through: the merged row in memory wins', async () => {
    const { bot } = makeBot(
      [...entries(), tpMerged(), brRow()],
      [...entries(), tpBook(), brRow()],
    )
    expect(await bot.closingOrderOverClose(dsr())).to.equal('refuse')
  })

  it("the venue's placement answer (27.23) cannot shrink the merged row (spec 193)", () => {
    const kept = heldExecutionAheadOfAnswer(tpMerged(), tpBook())
    expect(kept).to.include({
      executedQty: '29.34',
      cummulativeQuoteQty: '18.888881',
    })
  })

  it("the sweep's own br order is still sent while the take profit is swept", async () => {
    const { bot } = makeBot([...entries(), tpBook()], [...entries(), tpBook()])
    bot.remainderSweepsRunning.add(TP_ID)
    const br = { ...brRow(), status: 'NEW', executedQty: '0' }
    expect(await bot.closingOrderOverClose(br)).to.equal(undefined)
    expect(br.origQty).to.equal('2.29')
  })
})
