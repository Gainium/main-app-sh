process.env.NODE_ENV = 'testing'

/**
 * Spec `515`: a deal cancelled just as its entry filled, whose position the bot
 * closed itself, must not be reported as left open.
 *
 * Production shape (futures short): the bot is stopped, the deal is cancelled
 * in `start`, the entry fills, and the late-fill path buys it back with a
 * reduce-only market order. The deal object the event describes never booked
 * either order.
 *
 * Drives the real `dealCloseEventDescription` and `announceLeftOpenPosition`
 * off the DCA helper over a fake base. Fixture ids are synthetic.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { DCADealStatusEnum, StatusEnum } from '../../../types'

const DEAL_ID = '000000000000000000000d15'
const BOT_ID = '000000000000000000000b15'

const entry = (over: Record<string, unknown> = {}) => ({
  clientOrderId: 'D-BO-entry',
  typeOrder: 'dealStart',
  orderId: '1001',
  side: 'SELL',
  status: 'FILLED',
  price: '0.05',
  executedQty: '112',
  ...over,
})

const closing = (over: Record<string, unknown> = {}) => ({
  clientOrderId: 'D-SR-closing',
  typeOrder: 'dealTP',
  orderId: '1002',
  side: 'BUY',
  status: 'FILLED',
  price: '0.051',
  executedQty: '112',
  ...over,
})

const long = {
  entry: (over = {}) => entry({ side: 'BUY', ...over }),
  closing: (over = {}) => closing({ side: 'SELL', ...over }),
}

const deal = (over: Record<string, unknown> = {}) =>
  ({
    _id: DEAL_ID,
    status: DCADealStatusEnum.canceled,
    size: 0,
    levels: { complete: 0, all: 3 },
    profit: { totalUsd: 0 },
    symbol: { symbol: 'ABCUSDT', baseAsset: 'ABC', quoteAsset: 'USDT' },
    ...over,
  }) as any

const ok = (result: unknown) => ({
  status: StatusEnum.ok,
  reason: null,
  data: { result },
})

class FakeBase {
  botId = BOT_ID
  userId = 'u'
  botType = 'dca'
  data: any = { settings: { type: 'regular' }, paperContext: false }
  shouldProceed() {
    return true
  }
  constructor(..._a: any[]) {}
}

const loadModule = createRequire(__filename)
let Helper: any

type Opts = {
  rows: any[]
  futures?: boolean
  coinm?: boolean
  /** Changes the stored rows or the bot while the event waits. */
  onWait?: (rows: any[], bot: any, waits: number) => void
}

const build = (opts: Opts) => {
  class TestBot extends Helper {
    futures = opts.futures ?? true
    coinm = !!opts.coinm
    waits = 0
    events: any[] = []
    errors: any[] = []
    closingFillSettleMs = 60
    closingFillPollMs = 1
    botEventDb = { createData: (e: any) => this.events.push(e) }
    dealsDb = { readData: async () => ok({}) }
    ordersDb = {
      // As Mongo answers: only what the filter asks for.
      readData: async (filter: any) => {
        const wanted = filter.typeOrder?.$in ?? [filter.typeOrder]
        return ok(
          opts.rows
            .filter((r) => wanted.includes(r.typeOrder))
            .map((r) => ({ ...r })),
        )
      },
    }
    async sleepForClosingFill(ms: number) {
      this.waits += 1
      opts.onWait?.(opts.rows, this, this.waits)
      await new Promise((r) => setTimeout(r, ms))
    }
    async getUserFee() {
      return { maker: 0.001, taker: 0.001 }
    }
    async baseAssetPrecision() {
      return 2
    }
    async processError(...args: any[]) {
      this.errors.push(args)
    }
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
  }
  return new (TestBot as any)() as any
}

const describeDeal = (opts: Opts, over = {}) =>
  build(opts).dealCloseEventDescription(deal(over))

const expectClosed = (text: string) => {
  expect(text).to.contain(`Deal cancelled, id: ${DEAL_ID}`)
  expect(text).to.contain('the bot closed that position')
  // V2 files a deal line holding "open" as an opening.
  expect(text).to.not.match(/open/i)
  expect(text).to.not.contain('Close it on the exchange')
}

const expectLeft = (text: string, qty: string) => {
  expect(text).to.contain(`position left open on the exchange: ${qty} ABC.`)
  expect(text).to.contain('Close it on the exchange')
}

describe('spec 515 — a cancelled deal whose late entry the bot closed itself', () => {
  before(function () {
    // One ts-node compile of a 49k-line module.
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })

  describe('§4.1 closed by the bot', () => {
    it('a short bought back in full', async () => {
      expectClosed(await describeDeal({ rows: [entry(), closing()] }))
    })
    it('a long sold in full', async () => {
      expectClosed(await describeDeal({ rows: [long.entry(), long.closing()] }))
    })
    it('a spot long sold less its fee and the rounding of the lot', async () => {
      expectClosed(
        await describeDeal({
          futures: false,
          rows: [
            long.entry({ executedQty: '20.34' }),
            long.closing({ executedQty: '20.31' }),
          ],
        }),
      )
    })
    it('a coin-margined deal bought back at another price', async () => {
      // 3 contracts of 100 USD on both sides, a different base amount.
      expectClosed(
        await describeDeal({
          coinm: true,
          rows: [
            entry({ price: '50000', executedQty: '0.006' }),
            closing({ price: '51000', executedQty: '0.00588235' }),
          ],
        }),
      )
    })
    it('the leave path says nothing either', async () => {
      const bot = build({ rows: [entry(), closing()] })
      await bot.announceLeftOpenPosition(deal())
      expect(bot.events).to.deep.equal([])
      expect(bot.errors).to.deep.equal([])
    })
  })

  describe('§4.2 still being closed', () => {
    it('waits for a closing order that has not filled yet', async () => {
      const text = await describeDeal({
        rows: [
          entry(),
          closing({ status: 'NEW', orderId: '-1', executedQty: '0' }),
        ],
        onWait: (rows, _bot, n) => {
          if (n === 3) rows[1] = closing()
        },
      })
      expectClosed(text)
    })
    it('waits while the late fill is being handled, before any order', async () => {
      let finish: () => void = () => undefined
      const bot = build({
        rows: [entry()],
        onWait: (rows, _bot, n) => {
          if (n === 3) {
            rows.push(closing())
            finish()
          }
        },
      })
      void bot.dealStartWork.run(() => new Promise<void>((r) => (finish = r)))
      expectClosed(await bot.dealCloseEventDescription(deal()))
    })
    it('reads again when the entry filled during the first read', async () => {
      let finish: () => void = () => undefined
      const bot = build({
        rows: [entry()],
        onWait: (rows, b, n) => {
          if (n === 1) {
            void b.dealStartWork.run(
              () => new Promise<void>((r) => (finish = r)),
            )
          }
          if (n === 3) {
            rows.push(closing())
            finish()
          }
        },
      })
      expectClosed(await bot.dealCloseEventDescription(deal()))
    })
    it('gives up after the limit and warns', async () => {
      expectLeft(
        await describeDeal({
          rows: [entry(), closing({ status: 'NEW', executedQty: '0' })],
        }),
        '112',
      )
    })
    it('does not wait when nothing was bought or sold', async () => {
      const bot = build({ rows: [entry({ executedQty: '0', status: 'NEW' })] })
      expect(await bot.dealCloseEventDescription(deal())).to.equal(
        `Deal cancelled, id: ${DEAL_ID}`,
      )
      expect(bot.waits).to.equal(0)
    })
  })

  describe('§4.3 really left open', () => {
    it('an entry nothing closed', async () => {
      const bot = build({ rows: [entry()] })
      expectLeft(await bot.dealCloseEventDescription(deal()), '112')
      // Read twice, not held for the whole limit.
      expect(bot.waits).to.equal(1)
    })
    it('a close the venue never accepted', async () => {
      expectLeft(
        await describeDeal({
          rows: [entry(), closing({ orderId: '-1', status: 'CANCELED' })],
        }),
        '112',
      )
    })
    it('a close that filled in part names what is left', async () => {
      expectLeft(
        await describeDeal({
          rows: [entry(), closing({ executedQty: '100', status: 'CANCELED' })],
        }),
        '12',
      )
    })
    it('one of two entries closed', async () => {
      expectLeft(
        await describeDeal({
          rows: [
            entry(),
            entry({ orderId: '1003', executedQty: '40' }),
            closing(),
          ],
        }),
        '40',
      )
    })
    it('a tiny entry nothing closed is not taken for rounding', async () => {
      expectLeft(
        await describeDeal({
          futures: false,
          rows: [long.entry({ executedQty: '0.01' })],
        }),
        '0.01',
      )
    })
    it('a booked position keeps its booked size', async () => {
      expectLeft(
        await describeDeal(
          { rows: [entry(), closing()] },
          { size: -378, levels: { complete: 1, all: 3 } },
        ),
        '378',
      )
    })
    it('the leave path still warns', async () => {
      const bot = build({ rows: [entry()] })
      await bot.announceLeftOpenPosition(deal())
      expect(bot.events).to.have.length(1)
      expect(bot.events[0].description).to.contain(
        'was left open on the exchange: 112 ABC',
      )
      expect(bot.errors).to.have.length(1)
    })
  })
})
