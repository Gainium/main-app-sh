process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec
 * `384.chasing-close-second-take-profit-during-remainder-sweep`.
 *
 * Replays the KuCoin sequence recorded in prod (spec §2) on the REAL
 * `dcaHelper.checkTPOrder`: the chasing-limit close timer fired and cancelled
 * the take profit while the stream was reporting it FILLED with a part fill;
 * the remainder sweep started buying the rest at market; the cancel's lookup
 * found the venue's CANCELED and could not settle the order (null); the spec
 * 295 hold re-checked 5 s later, read the row CANCELED and placed a second
 * take profit for the same coins.
 *
 * The second half drives the over-close bound (`closingOrderOverClose`) on
 * the same deal's rows with the race fix bypassed, and the refusal in the
 * real `MainBot._sendOrderToExchange`.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { ExchangeEnum, StatusEnum, StrategyEnum } from '../../types'
import { MathHelper } from '../utils/math'
import MainBot from './main'
import { createRequire } from 'module'

const DEAL_ID = 'aaaaaaaaaaaaaaaaaaaa0384'
const BOT_ID = 'bbbbbbbbbbbbbbbbbbbb0384'
const USER_ID = 'cccccccccccccccccccc0384'
const TP_ID = 'D-TP-H9BF-0384'
const POSITION = 161670.5934
const BOOK_FILL = 72533
const PRICE = 0.1991
const ENTRY_QUOTE = 32032.86

const tpRow = (status = 'NEW', executed = 0): any => ({
  clientOrderId: TP_ID,
  orderId: '5100000000000000000384',
  botId: BOT_ID,
  dealId: DEAL_ID,
  symbol: 'STX-USDT',
  side: 'BUY',
  type: 'LIMIT',
  typeOrder: 'dealTP',
  status,
  price: `${PRICE}`,
  origQty: `${POSITION}`,
  executedQty: `${executed}`,
  updateTime: 1796000000000,
})

const entryRow = (): any => ({
  clientOrderId: 'D-BO-0384',
  botId: BOT_ID,
  dealId: DEAL_ID,
  symbol: 'STX-USDT',
  side: 'SELL',
  type: 'MARKET',
  typeOrder: 'dealStart',
  status: 'FILLED',
  price: '0.1981',
  origQty: `${POSITION}`,
  executedQty: `${POSITION}`,
  cummulativeQuoteQty: `${ENTRY_QUOTE}`,
})

let Helper: any

type Answer = 'busy' | 'unresolved' | 'CANCELED'

const makeBot = (answers: Answer[], dbRows: any[] = []) => {
  const placed: any[] = []
  const cancels: string[] = []
  const warns: string[] = []
  const records: any[] = []
  const stored: { row: any } = { row: tpRow() }
  const hooks: { onCancel?: (bot: any) => void } = {}
  class TestBot extends Helper {
    public math = new MathHelper()
    public orders = new Map<string, any>([[TP_ID, tpRow()]])
    public deals = new Map<string, any>([
      [
        DEAL_ID,
        {
          deal: {
            _id: DEAL_ID,
            status: 'open',
            strategy: StrategyEnum.short,
            settings: {},
          },
        },
      ],
    ])
    public dealTimersMap = new Map()
    public botId = BOT_ID
    public userId = USER_ID
    public botType = 'dca'
    public overCloseGuardDb = {
      createData: async (r: any) => {
        records.push(r)
        return { status: StatusEnum.ok, reason: null, data: r }
      },
    }
    public hyperliquid = false
    public remainderSweepsRunning = new Set<string>()
    public data: any = { exchange: ExchangeEnum.kucoin, settings: {} }
    public ordersDb = {
      readData: async () => ({
        status: StatusEnum.ok,
        reason: null,
        data: { result: [entryRow(), stored.row, ...dbRows] },
      }),
    }
    get futures() {
      return false
    }
    get coinm() {
      return false
    }
    async getAggregatedSettings() {
      return { profitCurrency: 'base' }
    }
    async profitBase() {
      return true
    }
    async baseAssetPrecision() {
      return 4
    }
    getOrderFromMap(id: string) {
      return this.orders.get(id)
    }
    async findOwnOrder(id: string) {
      return this.orders.get(id) ?? (id === TP_ID ? stored.row : undefined)
    }
    getOrdersByStatusAndDealId() {
      return [...this.orders.values()]
    }
    async cancelOrderOnExchange(o: any) {
      cancels.push(o.clientOrderId)
      hooks.onCancel?.(this)
      const a = answers.shift() ?? 'busy'
      if (a === 'busy') return undefined
      if (a === 'unresolved') return null
      this.orders.delete(o.clientOrderId)
      return { ...o, status: a }
    }
    handleUnknownOrder() {}
    closeDealById(...args: any[]) {
      placed.push({ args })
    }
    handleLog() {}
    handleDebug() {}
    handleWarn(m: string) {
      warns.push(m)
    }
  }
  const bot = new (TestBot as any)()
  return { bot, placed, cancels, stored, hooks, warns, records }
}

const check = (bot: any) =>
  bot.checkTPOrder(BOT_ID, TP_ID, DEAL_ID, 'leave', true, false, false)

const fireRecheck = async (bot: any) => {
  const timer = bot.dealTimersMap.get(DEAL_ID)?.limitTimer
  expect(timer, 're-check armed').to.be.ok
  const run = timer._onTimeout
  clearTimeout(timer)
  await run()
}

const clearTimers = (bot: any) => {
  for (const t of bot.dealTimersMap.values()) {
    if (t.limitTimer) clearTimeout(t.limitTimer)
  }
}

describe('chasing close: no second take profit during a remainder sweep (spec 384)', () => {
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('./dcaHelper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
  })

  describe('§3.2 checkTPOrder does not re-place a take profit being swept', () => {
    it('the stream reports the fill while the cancel is in flight: nothing placed, no re-check', async () => {
      const { bot, placed, hooks } = makeBot(['unresolved'])
      hooks.onCancel = (b) => b.remainderSweepsRunning.add(TP_ID)
      await check(bot)
      expect(placed).to.have.length(0)
      expect(bot.dealTimersMap.get(DEAL_ID)?.limitTimer ?? null).to.equal(null)
    })

    it('prod sequence: the 5 s re-check fires mid-sweep over a CANCELED row: nothing placed', async () => {
      const { bot, placed, stored } = makeBot(['unresolved'])
      await check(bot)
      expect(placed, 'the spec 295 hold, not a placement').to.have.length(0)
      // The stream's FILLED report started the sweep; the cancel's lookup
      // overwrote the row with the venue's CANCELED (spec §2.3).
      bot.remainderSweepsRunning.add(TP_ID)
      bot.orders.delete(TP_ID)
      stored.row = tpRow('CANCELED', BOOK_FILL)
      await fireRecheck(bot)
      expect(
        placed,
        'exactly one take profit: no D-TP replacement',
      ).to.have.length(0)
      expect(bot.tpRecheckAttempts?.has(TP_ID) ?? false).to.equal(false)
      clearTimers(bot)
    })

    it('a re-check after the deal closed places nothing', async () => {
      const { bot, placed, stored } = makeBot(['unresolved'])
      await check(bot)
      bot.deals.get(DEAL_ID).deal.status = 'closed'
      bot.orders.delete(TP_ID)
      stored.row = tpRow('CANCELED')
      await fireRecheck(bot)
      expect(placed).to.have.length(0)
      clearTimers(bot)
    })

    it('§4 spec 295 unchanged: an unconfirmed cancel that executed nothing is replaced once', async () => {
      const { bot, placed, stored } = makeBot(['unresolved'])
      await check(bot)
      bot.orders.delete(TP_ID)
      stored.row = tpRow('CANCELED', 0)
      await fireRecheck(bot)
      expect(placed).to.have.length(1)
    })
  })

  describe('§3.3 the over-close bound, race fix bypassed', () => {
    const second = (): any => ({
      ...tpRow('NEW'),
      clientOrderId: 'D-TP-lgOL-0384',
      origQty: '76656.9363',
      price: '0.2002',
    })

    it('the second take profit while the first is sweeping is refused; total closed <= position', async () => {
      const { bot } = makeBot([])
      bot.remainderSweepsRunning.add(TP_ID)
      bot.orders.delete(TP_ID)
      const order = second()
      expect(await bot.closingOrderOverClose(order)).to.equal('refuse')
      expect(order.origQty, 'quantity untouched').to.equal('76656.9363')
    })

    it('the second take profit after the sweep merged the row is refused', async () => {
      const { bot, stored } = makeBot([])
      bot.orders.delete(TP_ID)
      stored.row = {
        ...tpRow('FILLED', 161670.5935),
        cummulativeQuoteQty: '32187.34',
      }
      expect(await bot.closingOrderOverClose(second())).to.equal('refuse')
    })

    it('the sweep own remainder order is sent', async () => {
      const { bot, stored } = makeBot([])
      bot.remainderSweepsRunning.add(TP_ID)
      bot.orders.delete(TP_ID)
      stored.row = tpRow('CANCELED', BOOK_FILL)
      const br = {
        ...second(),
        clientOrderId: 'GA-BR-0384',
        typeOrder: 'br',
        type: 'MARKET',
        origQty: `${POSITION - BOOK_FILL}`,
        price: `${PRICE}`,
      }
      expect(await bot.closingOrderOverClose(br)).to.equal(undefined)
      expect(br.origQty).to.equal(`${POSITION - BOOK_FILL}`)
    })

    it('a first close and a spec 295 replacement over an unfilled cancel are sent unchanged', async () => {
      const { bot, stored } = makeBot([])
      expect(await bot.closingOrderOverClose(second())).to.equal(undefined)
      bot.orders.delete(TP_ID)
      stored.row = tpRow('CANCELED', 0)
      const replacement = { ...tpRow('NEW'), clientOrderId: 'D-TP-new-0384' }
      expect(await bot.closingOrderOverClose(replacement)).to.equal(undefined)
      expect(replacement.origQty).to.equal(`${POSITION}`)
    })

    it('a close larger than what is left is cut to it', async () => {
      const { bot, stored } = makeBot([])
      bot.orders.delete(TP_ID)
      // A first close moved 60%; the next one asks for the whole position.
      stored.row = {
        ...tpRow('CANCELED', POSITION * 0.6),
        cummulativeQuoteQty: `${POSITION * 0.6 * PRICE}`,
      }
      const order = { ...second(), origQty: `${POSITION}`, price: `${PRICE}` }
      expect(await bot.closingOrderOverClose(order)).to.equal(undefined)
      const left = (ENTRY_QUOTE - POSITION * 0.6 * PRICE) / PRICE
      expect(+order.origQty).to.be.closeTo(left, 0.001)
    })

    it('entry-side orders and deals not in memory are not checked', async () => {
      const { bot } = makeBot([])
      const sell = { ...second(), side: 'SELL' }
      expect(await bot.closingOrderOverClose(sell)).to.equal(undefined)
      const other = { ...second(), dealId: 'not-in-memory' }
      expect(await bot.closingOrderOverClose(other)).to.equal(undefined)
    })
  })

  describe('§6 every cut or refusal leaves a tracked record', () => {
    const second = (): any => ({
      ...tpRow('NEW'),
      clientOrderId: 'D-TP-lgOL-0384',
      origQty: '76656.9363',
      price: '0.2002',
    })
    const settle = () => new Promise((r) => setImmediate(r))

    it('§6.1 a refusal writes one refuse record with the full breakdown', async () => {
      const { bot, records, warns } = makeBot([])
      bot.remainderSweepsRunning.add(TP_ID)
      bot.orders.delete(TP_ID)
      const order = second()
      expect(await bot.closingOrderOverClose(order)).to.equal('refuse')
      await settle()
      expect(records).to.have.length(1)
      const r = records[0]
      expect(r).to.include({
        action: 'refuse',
        userId: USER_ID,
        botId: BOT_ID,
        botType: 'dca',
        dealId: DEAL_ID,
        exchange: ExchangeEnum.kucoin,
        symbol: 'STX-USDT',
        clientOrderId: 'D-TP-lgOL-0384',
        side: 'BUY',
        typeOrder: 'dealTP',
        unit: 'quote',
        requestedQty: 76656.9363,
        allowedQty: 0,
      })
      expect(r.position).to.be.closeTo(ENTRY_QUOTE, 1e-6)
      expect(r.closed).to.be.closeTo(POSITION * PRICE, 1e-6)
      expect(r.cap).to.be.closeTo(ENTRY_QUOTE - POSITION * PRICE, 1e-6)
      expect(r.size).to.be.closeTo(76656.9363 * 0.2002, 1e-6)
      expect(r.entryOrderIds).to.deep.equal(['D-BO-0384'])
      expect(r.closeOrderIds).to.deep.equal([TP_ID])
      // §6.2 one structured line in the log as well.
      const line = warns.filter((w) => w.startsWith('overCloseGuard '))
      expect(line).to.have.length(1)
      expect(JSON.parse(line[0].slice('overCloseGuard '.length))).to.include({
        action: 'refuse',
        dealId: DEAL_ID,
      })
    })

    it('§6.1 a cut writes one trim record carrying the quantity sent', async () => {
      const { bot, stored, records } = makeBot([])
      bot.orders.delete(TP_ID)
      stored.row = {
        ...tpRow('CANCELED', POSITION * 0.6),
        cummulativeQuoteQty: `${POSITION * 0.6 * PRICE}`,
      }
      const order = { ...second(), origQty: `${POSITION}`, price: `${PRICE}` }
      expect(await bot.closingOrderOverClose(order)).to.equal(undefined)
      await settle()
      expect(records).to.have.length(1)
      expect(records[0]).to.include({
        action: 'trim',
        requestedQty: POSITION,
        allowedQty: +order.origQty,
      })
      expect(records[0].closeOrderIds).to.deep.equal([TP_ID])
    })

    it('§6.1 a refusal because the cut rounds to nothing is recorded too', async () => {
      const { bot, stored, records } = makeBot([])
      bot.orders.delete(TP_ID)
      stored.row = {
        ...tpRow('CANCELED', POSITION * 0.6),
        cummulativeQuoteQty: `${POSITION * 0.6 * PRICE}`,
      }
      bot.math = { round: () => 0 }
      const order = { ...second(), origQty: `${POSITION}`, price: `${PRICE}` }
      expect(await bot.closingOrderOverClose(order)).to.equal('refuse')
      await settle()
      expect(records.map((r) => r.action)).to.deep.equal(['refuse'])
      expect(records[0].allowedQty).to.equal(0)
    })

    it('§6.1 an order the bound lets through writes nothing', async () => {
      const { bot, records, warns } = makeBot([])
      expect(await bot.closingOrderOverClose(second())).to.equal(undefined)
      await settle()
      expect(records).to.have.length(0)
      expect(warns.filter((w) => w.startsWith('overCloseGuard '))).to.have.length(0)
    })

    it('§6.3 a failing record write changes neither the decision nor the quantity', async () => {
      const throwing = makeBot([])
      throwing.bot.remainderSweepsRunning.add(TP_ID)
      throwing.bot.orders.delete(TP_ID)
      throwing.bot.overCloseGuardDb = {
        createData: () => {
          throw new Error('db down')
        },
      }
      const a = second()
      expect(await throwing.bot.closingOrderOverClose(a)).to.equal('refuse')
      expect(a.origQty).to.equal('76656.9363')

      const rejecting = makeBot([])
      rejecting.bot.orders.delete(TP_ID)
      rejecting.stored.row = {
        ...tpRow('CANCELED', POSITION * 0.6),
        cummulativeQuoteQty: `${POSITION * 0.6 * PRICE}`,
      }
      rejecting.bot.overCloseGuardDb = {
        createData: async () => {
          throw new Error('db down')
        },
      }
      const b = { ...second(), origQty: `${POSITION}`, price: `${PRICE}` }
      expect(await rejecting.bot.closingOrderOverClose(b)).to.equal(undefined)
      await settle()
      const left = (ENTRY_QUOTE - POSITION * 0.6 * PRICE) / PRICE
      expect(+b.origQty).to.be.closeTo(left, 0.001)
      expect(
        rejecting.warns.some((w) => w.includes('over-close record failed')),
      ).to.equal(true)

      // The DB wrapper reports most failures as a resolved notok.
      const notok = makeBot([])
      notok.bot.remainderSweepsRunning.add(TP_ID)
      notok.bot.orders.delete(TP_ID)
      notok.bot.overCloseGuardDb = {
        createData: async () => ({
          status: StatusEnum.notok,
          reason: 'validation failed',
          data: null,
        }),
      }
      expect(await notok.bot.closingOrderOverClose(second())).to.equal(
        'refuse',
      )
      await settle()
      expect(
        notok.warns.some((w) =>
          w.includes('over-close record failed for D-TP-lgOL-0384: validation failed'),
        ),
      ).to.equal(true)
    })
  })

  describe('§3.3 MainBot._sendOrderToExchange refuses what the bound refuses', () => {
    it('no venue call, the error path raised, the reason returned', async () => {
      const bot: any = Object.create((MainBot as any).prototype)
      const errors: any[] = []
      let venueCalls = 0
      bot.startMethod = () => 'id'
      bot.endMethod = () => undefined
      bot.closingOrderOverClose = async () => 'refuse'
      bot.handleOrderErrors = async (...a: any[]) => {
        errors.push(a)
      }
      bot.getExchangeInfo = async () => {
        venueCalls++
        return undefined
      }
      bot.exchange = new Proxy(
        {},
        {
          get: () => () => {
            venueCalls++
          },
        },
      )
      const order = { ...tpRow('NEW'), clientOrderId: 'D-TP-lgOL-0384' }
      const r = await bot._sendOrderToExchange(order, true, 0, false, false, {})
      expect(venueCalls).to.equal(0)
      expect(errors).to.have.length(1)
      expect(errors[0][5], 'sendError').to.equal(true)
      expect(r).to.match(/^Closing order refused/)
    })
  })
})
