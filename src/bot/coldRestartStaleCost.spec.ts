process.env.NODE_ENV = 'testing'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'spec-646'

/**
 * Regression tests for spec `646.a-restart-corrects-a-stale-deal-cost`.
 *
 * A cold restart of a deal whose balances hold every coin while its stored
 * cost is that of a smaller position. Drives the real restore, take-profit
 * sizing and coverage check, and the real terminal move and split.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import { StatusEnum } from '../../types'
import { computeDealUnrealizedNet } from './dealUnrealizedPnl'
import {
  BOT_ID,
  DEAL_ID,
  bookUntouched,
  full,
  loadHelper,
  restart,
  round,
  row,
  settings,
  tpRow,
  withLedger,
} from './coldRestartAddFunds.harness'

const OLD = { base: 251.1, cost: 188.974042 }
const HELD = { base: 568.2, cost: 374.033602 }
const FUND = { price: 0.5836, qty: 317.1 }
const PRICE = 0.26

/** Four buys that add up to the position before the funds. */
const BUYS = [15.1, 30.9, 64.4, 140.7].map((qty, i) => {
  const price = OLD.cost / OLD.base
  return row({
    clientOrderId: i ? `D-RO-${i}` : 'D-BO-0',
    orderId: `10${i}`,
    typeOrder: i ? 'dealRegular' : 'dealStart',
    price: `${price}`,
    origPrice: `${price}`,
    origQty: `${qty}`,
    executedQty: `${qty}`,
    cummulativeQuoteQty: `${price * qty}`,
    transactTime: Date.now() - 1e9 + i * 1000,
    updateTime: Date.now() - 1e9 + i * 1000,
  })
})
const usage = (quote: number, max = quote) => ({
  current: { base: 0, quote },
  max: { base: 0, quote: max },
  currentUsd: quote,
  maxUsd: max,
  relative: quote / max,
})
const held = (cost: number, over: any = {}) =>
  withLedger(HELD.base, HELD.cost, {
    funds: [FUND],
    pendingAddFunds: [],
    levels: { all: 5, complete: 5 },
    usage: usage(cost),
    cost,
    value: cost,
    ...over,
  })
/** The coins are right, the cost is not. */
const WRONG = held(OLD.cost)
const RIGHT = held(HELD.cost)
/** Saved before the funds were booked. */
const BEFORE_FUNDS = withLedger(OLD.base, OLD.cost, {
  funds: [],
  pendingAddFunds: [],
  usage: usage(OLD.cost),
})
const rows = [...BUYS, tpRow('Order not found')]

const start = (snapshot: any, stored = snapshot, over?: (p: any) => void) =>
  restart({
    snapshotDeals: [full(snapshot)],
    snapshotOrders: rows,
    dbDeals: [stored],
    dbOrders: rows,
    over,
  })
const costWrites = (seen: any) =>
  seen.saved.filter((s: any) => s.upd && 'usage' in s.upd)
/** What a restart leaves, less what differs from run to run. */
const fields = (d: any) => {
  const { usage: _usage, ...rest } = JSON.parse(JSON.stringify(d))
  return rest
}

const STATES: [string, any, any][] = [
  ['a snapshot without the added funds', BEFORE_FUNDS, WRONG],
  ['a snapshot with the coins and the old cost', WRONG, WRONG],
]

describe('a restart corrects a stale deal cost (spec 646)', () => {
  before(function () {
    this.timeout(240000)
    loadHelper()
  })

  for (const [name, snapshot, stored] of STATES) {
    describe(name, () => {
      it('§1.1 cost, value and % are those of every coin held', async () => {
        const { deal, seen } = await start(snapshot, stored)
        expect(deal.usage.current.quote).to.be.closeTo(HELD.cost, 1e-6)
        expect(deal.usage.max.quote).to.be.closeTo(HELD.cost, 1e-6)
        expect(deal.usage.currentUsd).to.be.closeTo(HELD.cost, 1e-6)
        expect(deal.usage.relative).to.be.closeTo(1, 1e-9)
        const net = computeDealUnrealizedNet(deal, PRICE, 1, 0, false)
        const loss = HELD.base * PRICE - HELD.cost
        expect(net?.unrealizedUsd).to.be.closeTo(loss, 1e-6)
        expect(net?.valueUsd).to.be.closeTo(HELD.base * PRICE, 1e-6)
        expect(net?.percent).to.be.closeTo((loss / HELD.cost) * 100, 1e-6)
        // Saved once, and nothing but the cost.
        expect(costWrites(seen).map((s: any) => s.upd)).to.deep.equal([
          { usage: deal.usage },
        ])
      })

      it('§1.2 nothing else on the deal or the book changes', async () => {
        const off = (p: any) => {
          p.restoreDealCost = async () => undefined
        }
        const on = await start(snapshot, stored)
        const without = await start(snapshot, stored, off)
        expect(without.deal.usage.current.quote).to.equal(OLD.cost)
        expect(fields(on.deal)).to.deep.equal(fields(without.deal))
        expect(on.deal.size).to.equal(HELD.base)
        bookUntouched(on.seen)
      })

      it('§1.1 a second restart writes nothing', async () => {
        const first = await start(snapshot, stored)
        const second = await restart({
          snapshotDeals: first.seen.dealSnapshot,
          snapshotOrders: first.seen.orderSnapshot,
          dbDeals: [{ ...stored, usage: first.deal.usage }],
          dbOrders: rows,
        })
        expect(costWrites(second.seen)).to.deep.equal([])
        expect(second.deal.usage).to.deep.equal(first.deal.usage)
      })
    })
  }

  it('§1.1 a snapshot and a stored deal are both left right when right', async () => {
    const { seen, deal } = await start(RIGHT)
    expect(costWrites(seen)).to.deep.equal([])
    expect(deal.usage).to.deep.equal(RIGHT.usage)
  })

  it('§1.1 a larger planned maximum is kept', async () => {
    const { deal } = await start(
      held(OLD.cost, { usage: usage(OLD.cost, 500) }),
    )
    expect(deal.usage.max.quote).to.equal(500)
    expect(deal.usage.relative).to.be.closeTo(HELD.cost / 500, 1e-9)
  })

  it('§1.1 with no USD rate the stored rate is used', async () => {
    const at2 = { ...usage(OLD.cost), currentUsd: OLD.cost * 2 }
    const { deal } = await start(
      held(OLD.cost, { usage: at2 }),
      undefined,
      (p) => {
        p.getUsdRate = async () => 0
      },
    )
    expect(deal.usage.current.quote).to.be.closeTo(HELD.cost, 1e-6)
    expect(deal.usage.currentUsd).to.be.closeTo(HELD.cost * 2, 1e-6)
  })

  describe('§1.2 the take profit does not depend on the cost', () => {
    const tpOf = async (bot: any) =>
      bot.getTPOrder(
        'AAA-USDC',
        PRICE,
        [],
        bot.getDeal(DEAL_ID).deal.avgPrice,
        1,
        DEAL_ID,
        bot.getDeal(DEAL_ID).deal,
      )
    const strip = (o: any) =>
      o.map(({ price, qty, side, type }: any) => ({ price, qty, side, type }))

    it('same order from the corrected, the stale and the right cost', async () => {
      const off = (p: any) => {
        p.restoreDealCost = async () => undefined
      }
      const corrected = strip(await tpOf((await start(WRONG)).bot))
      const stale = strip(await tpOf((await start(WRONG, WRONG, off)).bot))
      const right = strip(await tpOf((await start(RIGHT)).bot))
      expect(corrected).to.have.length(1)
      expect(corrected[0].qty).to.be.closeTo(HELD.base, 0.11)
      expect(corrected).to.deep.equal(stale)
      expect(corrected).to.deep.equal(right)
    })

    for (const [what, qty, warns] of [
      ['covers the deal', HELD.base, false],
      ['is too small', 250, true],
    ] as [string, number, boolean][]) {
      it(`same coverage answer when the resting order ${what}`, async () => {
        const check = async (over?: (p: any) => void) => {
          const { bot, seen } = await start(WRONG, WRONG, over)
          const resting = { ...tpRow(), origQty: `${qty}` }
          bot
            .getOrdersByStatusAndDealId({ dealId: DEAL_ID, status: 'NEW' })
            .forEach((o: any) => bot.deleteOrder(o.clientOrderId))
          bot.setOrder(resting)
          // Only a deal that closes on its take profit is checked.
          const own = bot.getAggregatedSettings.bind(bot)
          bot.getAggregatedSettings = async (d: any) => ({
            ...(await own(d)),
            dealCloseCondition: 'tp',
          })
          const from = seen.logs.length
          await bot.checkTpCoverage(new Map([[DEAL_ID, [resting]]]), new Set())
          return { logs: seen.logs.slice(from), placed: seen.placed }
        }
        const on = await check()
        const without = await check((p) => {
          p.restoreDealCost = async () => undefined
        })
        expect(on.logs.some((l: string) => l.startsWith('WARN'))).to.equal(
          warns,
        )
        expect(on.logs).to.deep.equal(without.logs)
        expect(on.placed.length).to.equal(warns ? 1 : 0)
        expect(on.placed.map((d: any) => strip(d.new))).to.deep.equal(
          without.placed.map((d: any) => strip(d.new)),
        )
      })
    }
  })

  describe('§1.4 left alone', () => {
    const cases: [string, any, ((p: any) => void)?][] = [
      [
        'a take-profit target filled',
        held(OLD.cost, { tpSlTargetFilled: ['t1'] }),
      ],
      [
        'part sold, in the history',
        held(OLD.cost, { tpHistory: [{ id: 'x', qty: 10, price: 1 }] }),
      ],
      [
        'funds reduced',
        held(OLD.cost, { reduceFunds: [{ id: 'x', qty: 10, price: 1 }] }),
      ],
      [
        'a buy still queued for booking',
        WRONG,
        (p) => {
          p.queuedEntryFills = () => ({ orders: [BUYS[1]], base: 1, quote: 1 })
        },
      ],
      [
        'futures',
        WRONG,
        (p) => Object.defineProperty(p, 'futures', { get: () => true }),
      ],
      ['a deal that is not open yet', held(OLD.cost, { status: 'start' })],
      ['no usable balances', held(OLD.cost, { initialBalances: { base: 0 } })],
      [
        'nothing spent in the balances',
        held(OLD.cost, { initialBalances: { base: 0, quote: 0 } }),
      ],
    ]
    for (const [name, deal, over] of cases) {
      it(name, async () => {
        // Asked directly: other parts of the restore react to these too.
        const { bot, seen } = await start(RIGHT, RIGHT, over)
        const d = full(JSON.parse(JSON.stringify(deal)))
        bot.setDeal(d)
        seen.saved.length = 0
        await bot.restoreDealCost(d)
        expect(seen.saved).to.deep.equal([])
        expect(bot.getDeal(DEAL_ID).deal.usage).to.deep.equal(deal.usage)
      })
    }

    it('a part-filled take profit', async () => {
      const { bot, seen } = await start(RIGHT)
      const d = full(JSON.parse(JSON.stringify(WRONG)))
      bot.setDeal(d)
      bot.setOrder({
        ...tpRow(),
        status: 'PARTIALLY_FILLED',
        executedQty: '10',
      })
      seen.saved.length = 0
      await bot.restoreDealCost(d)
      expect(seen.saved).to.deep.equal([])
    })

    it('combo', async () => {
      const { bot, seen } = await start(RIGHT)
      const d = full(JSON.parse(JSON.stringify(WRONG)))
      bot.setDeal(d)
      bot.combo = true
      seen.saved.length = 0
      await bot.restoreDealCost(d)
      expect(seen.saved).to.deep.equal([])
    })

    it('control: the same direct call corrects a deal that sold nothing', async () => {
      const { bot, seen } = await start(RIGHT)
      const d = full(JSON.parse(JSON.stringify(WRONG)))
      bot.setDeal(d)
      seen.saved.length = 0
      await bot.restoreDealCost(d)
      expect(costWrites(seen)).to.have.length(1)
    })
  })

  describe('§1.5 moving the deal imports the coins it holds', function () {
    this.timeout(120000)
    let mutation: any
    let Bot: any
    let db: any
    const restore: (() => void)[] = []
    const swap = (o: any, k: string, v: any) => {
      const had = Object.prototype.hasOwnProperty.call(o, k)
      const old = o[k]
      o[k] = v
      restore.push(() => (had ? (o[k] = old) : delete o[k]))
    }
    const got: any = {}

    before(async function () {
      // The stubs below answer the reads; never run against a real database.
      if (process.env.MONGO_DB_URI) this.skip()
      mutation = ((await import('../graphql/resolvers')).default as any)()
        .Mutation
      Bot = (await import('.')).default
      db = await import('../db/dbInit')
    })
    const arrange = (deal: any, type: string) => {
      const ok = (result: any) => async () => ({
        status: StatusEnum.ok,
        data: { result },
      })
      swap(db.userDb, 'readData', ok({ _id: 'u', timezone: 'UTC' }))
      swap(db.dcaDealsDb, 'readData', ok(deal))
      swap(db.pairDb, 'readData', ok(null))
      swap(db.dcaBotDb, 'readData', async (q: any) =>
        'settings.importFrom' in q
          ? { status: StatusEnum.ok, data: null }
          : ok({
              _id: BOT_ID,
              exchange: 'binance',
              exchangeUUID: 'e',
              settings: { ...settings, type, name: 'bot' },
            })(),
      )
      const bot = Bot.getInstance ? Bot.getInstance() : Bot
      swap(bot, 'createDCABot', async (_u: string, d: any) => {
        got.move = d
        return { status: StatusEnum.ok, data: d }
      })
      swap(bot, 'splitTerminalDeal', async (...a: any[]) => {
        got.split = a[3]
        return { status: StatusEnum.ok, data: 'ok' }
      })
    }
    beforeEach(() => {
      delete got.move
      delete got.split
    })
    afterEach(() => {
      while (restore.length) restore.pop()?.()
    })
    const ctx = { token: 't', req: { user: { authorized: true } } }
    const coins = (b: any) => +b.baseOrderSize / +b.baseOrderPrice

    const move = async (deal: any) => {
      arrange(deal, 'regular')
      const res = await mutation.moveDealToTerminal(
        null,
        { input: { botId: BOT_ID, dealId: DEAL_ID, combo: false } },
        ctx,
      )
      expect(res.status, res.reason).to.equal(StatusEnum.ok)
      return coins(got.move)
    }
    const split = async (deal: any) => {
      arrange(deal, 'terminal')
      const avgPrice = deal.avgPrice
      const res = await mutation.splitDCADeal(
        null,
        {
          input: {
            botId: BOT_ID,
            dealId: DEAL_ID,
            pieces: [
              { share: 0.5, avgPrice },
              { share: 0.5, avgPrice },
            ],
            copyExits: false,
          },
        },
        ctx,
      )
      expect(res.status, res.reason).to.equal(StatusEnum.ok)
      return round(got.split.reduce((a: number, b: any) => a + coins(b), 0))
    }

    it('move to terminal', async () => {
      const { deal } = await start(WRONG)
      expect(await move(deal)).to.be.closeTo(HELD.base, 0.01)
      // Control: the stale cost leaves about half of them behind.
      expect(await move(WRONG)).to.be.closeTo(287.07, 0.1)
    })

    it('split', async () => {
      const { deal } = await start(WRONG)
      expect(await split(deal)).to.be.closeTo(HELD.base, 0.01)
      // Control: split from the stale cost, the deals lose the same half.
      expect(await split(WRONG)).to.be.closeTo(287.07, 0.1)
    })
  })
})
