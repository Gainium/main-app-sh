process.env.NODE_ENV = 'testing'

/**
 * Spec 347 — a Signal Bot signal from the bot service's intake to the log:
 * routing, dedupe, stale guard, pair normalisation, leg-uuid refusal, the
 * reply-before-reversal-finishes contract and per-pair ordering.
 *
 * No DB, no workers: the bot service is a fake `SignalWebhookHost`.
 *
 * Run: `npm test` (mocha) from `core/`.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { StatusEnum, StrategyEnum } from '../../../types'
import {
  SignalWebhookService,
  signalRoutingRefusal,
  type SignalContainer,
  type SignalLogDoc,
  type SignalWebhookData,
  type SignalWebhookHost,
} from './signalWebhook'
import { recordSignalRefusal, signalLogFilter } from './signalLog'
import { RAW_PAYLOAD_MAX_CHARS, rawPayloadOf } from './signalPayload'

const UUID = '00000000-0000-4000-8000-000000000347'
const LONG = '0000000000000000000a0347'
const SHORT = '0000000000000000000b0347'
const NOW = Date.UTC(2026, 11, 2, 12, 0, 0)

type Call = { legId: string; method: string; args: unknown[] }

const pairs = [
  { symbol: 'BTCUSDT', baseAsset: 'BTC', quoteAsset: 'USDT' },
  { symbol: 'ETHUSDT', baseAsset: 'ETH', quoteAsset: 'USDT' },
]

function fakeHost(opts: {
  container?: Partial<SignalContainer> | null
  held?: Record<string, number>
  /** After a close of this leg, its count drops to 0 after N polls (Infinity = never). */
  settleAfterPolls?: number
  /** The exchange refuses opens: the deal ends in `error`. */
  openFails?: boolean
  /** The exchange's markets (default: BTC/ETH/SOL vs USDT, BTC vs USDC). */
  markets?: { symbol: string; baseAsset: string; quoteAsset: string }[]
  /** addPair throws this. */
  addPairFails?: string
}) {
  const added: string[] = []
  const notes: { containerId: string; last: any; problem: boolean }[] = []
  const deals = new Map<string, { id: string; status: string }>()
  const calls: Call[] = []
  const logs = new Map<string, SignalLogDoc>()
  const notices: unknown[] = []
  const claims = new Set<string>()
  const held = { ...(opts.held ?? {}) }
  const closing = new Map<string, number>()
  let logSeq = 0
  const container: SignalContainer | undefined =
    opts.container === null
      ? undefined
      : {
          id: '0000000000000000000c0347',
          userId: 'user347',
          paperContext: true,
          status: 'open',
          exchange: 'binanceUsdm',
          futures: true,
          signalSettings: {
            allowShort: true,
            openOnReconcile: false,
            reverseOnOpposite: true,
            maxSignalAgeSec: 120,
            sizeFromSignal: false,
          },
          long: {
            id: LONG,
            uuid: 'leg-long',
            strategy: StrategyEnum.long,
            pairs: [...pairs],
            entry: { qty: '20', asset: 'quote' },
          },
          short: {
            id: SHORT,
            uuid: 'leg-short',
            strategy: StrategyEnum.short,
            pairs: [...pairs],
            entry: { qty: '20', asset: 'quote' },
          },
          ...(opts.container ?? {}),
        }
  const host: SignalWebhookHost = {
    findContainer: async (uuid) => (uuid === UUID ? container : undefined),
    legRunning: () => true,
    awaitLegReady: async () => 'ready',
    claim: async (key) => {
      if (claims.has(key)) return false
      claims.add(key)
      return true
    },
    heldDeals: async (legId, symbol) => {
      const key = `${legId}:${symbol}`
      if (closing.has(key)) {
        const left = closing.get(key)! - 1
        closing.set(key, left)
        if (left <= 0) {
          closing.delete(key)
          held[key] = 0
        }
      }
      return held[key] ? [`deal-${key}`] : []
    },
    openDealCount: async (legIds, excludeDealIds = []) =>
      Object.entries(held)
        .filter(
          ([k, n]) =>
            n &&
            legIds.includes(k.split(':')[0]) &&
            !excludeDealIds.includes(`deal-${k}`),
        )
        .reduce((a, [, n]) => a + n, 0),
    findNewDeal: async (legId, symbol) => deals.get(`${legId}:${symbol}`),
    lastLegError: async () =>
      opts.openFails ? 'Account has insufficient balance' : undefined,
    noteSignal: async (containerId, last, problem) => {
      notes.push({ containerId, last, problem })
    },
    callLeg: async (legId, method, args) => {
      calls.push({ legId, method, args })
      if (method === 'closeDealBySignal') {
        closing.set(`${legId}:${args[0]}`, opts.settleAfterPolls ?? 2)
      }
      if (method === 'openDealBySignal') {
        const key = `${legId}:${args[1]}`
        deals.set(key, {
          id: `new-${key}`,
          status: opts.openFails ? 'error' : 'open',
        })
        if (!opts.openFails) held[key] = 1
      }
    },
    markets: async () =>
      opts.markets ?? [
        ...pairs,
        { symbol: 'SOLUSDT', baseAsset: 'SOL', quoteAsset: 'USDT' },
        { symbol: 'XRPUSDT', baseAsset: 'XRP', quoteAsset: 'USDT' },
        { symbol: 'BTCUSDC', baseAsset: 'BTC', quoteAsset: 'USDC' },
      ],
    addPair: async (_containerId, market) => {
      if (opts.addPairFails) throw new Error(opts.addPairFails)
      added.push(market.symbol)
      for (const leg of [container?.long, container?.short]) {
        if (leg && !leg.pairs.some((p) => p.symbol === market.symbol)) {
          leg.pairs.push(market)
        }
      }
    },
    notice: (n) => notices.push(n),
    createLog: async (doc) => {
      const id = `log${++logSeq}`
      logs.set(id, { ...doc })
      return id
    },
    finishLog: async (id, patch) => {
      logs.set(id, { ...logs.get(id)!, ...patch })
    },
    sleep: async () => undefined,
    now: () => NOW,
  }
  return { host, calls, logs, notices, held, notes, claims, added }
}

const strategy = (
  prev: string,
  now: string,
  extra: Partial<SignalWebhookData> = {},
): SignalWebhookData => ({
  uuid: UUID,
  action: 'strategy',
  exchange: 'BINANCE',
  symbol: 'BINANCE:BTCUSDT.P',
  signal_id: `id-${prev}-${now}`,
  timestamp: new Date(NOW - 5_000).toISOString(),
  receivedAt: NOW,
  strategy: {
    order_action: 'buy',
    prev_market_position: prev,
    market_position: now,
    prev_market_position_size: prev === 'flat' ? '0' : '1',
    market_position_size: now === 'flat' ? '0' : '1',
    order_contracts: '1',
  },
  ...extra,
})

/** Let the background part of a run finish. */
const drain = () => new Promise((r) => setTimeout(r, 20))

describe('spec 347 — Signal Bot webhook', () => {
  it('routes a strategy entry to the long leg with ignoreSettings and logs it', async () => {
    const { host, calls, logs } = fakeHost({})
    const reply = await new SignalWebhookService(host).process(
      strategy('flat', 'long'),
    )
    await drain()
    expect(reply.status).to.equal(StatusEnum.ok)
    expect(calls).to.have.length(1)
    expect(calls[0]).to.deep.include({
      legId: LONG,
      method: 'openDealBySignal',
    })
    expect(calls[0].args).to.deep.equal([LONG, 'BTCUSDT', true, undefined])
    const [log] = [...logs.values()]
    expect(log.outcome).to.equal('executed')
    expect(log.finishedAt).to.equal(NOW)
    expect(log.symbol).to.equal('BTCUSDT')
    expect(log.signalId).to.equal('id-flat-long')
  })

  it('answers a duplicate signal_id OK with no trade', async () => {
    const { host, calls, logs } = fakeHost({})
    const svc = new SignalWebhookService(host)
    await svc.process(strategy('flat', 'long'))
    await drain()
    const second = await svc.process(strategy('flat', 'long'))
    await drain()
    expect(second).to.deep.include({
      status: StatusEnum.ok,
      reason: 'duplicate signal',
    })
    expect(calls).to.have.length(1)
    const outcomes = [...logs.values()].map((l) => l.outcome)
    expect(outcomes).to.deep.equal(['executed', 'duplicate'])
    expect([...logs.values()].every((l) => l.finishedAt)).to.equal(true)
  })

  it('max open deals counts both sides together', async () => {
    const { host, calls, logs } = fakeHost({
      container: { maxOpenDeals: 1 },
      held: { [`${LONG}:ETHUSDT`]: 1 },
    })
    const reply = await new SignalWebhookService(host).process(
      strategy('flat', 'short'),
    )
    await drain()
    expect(reply.status).to.equal(StatusEnum.notok)
    expect(reply.reason).to.match(/Max open deals is 1/)
    expect(calls).to.have.length(0)
    expect([...logs.values()][0].outcome).to.equal('refused')
  })

  it('max open deals: a reversal into a full bot still closes, then skips the open', async () => {
    const { host, calls, logs } = fakeHost({
      container: { maxOpenDeals: 1 },
      held: { [`${LONG}:ETHUSDT`]: 1, [`${SHORT}:BTCUSDT`]: 1 },
    })
    await new SignalWebhookService(host).process(strategy('short', 'long'))
    await drain()
    expect(calls.map((c) => c.method)).to.deep.equal(['closeDealBySignal'])
    const log = [...logs.values()][0]
    expect(log.outcome).to.equal('partial')
    expect(log.reason).to.match(/no new deal was opened on BTCUSDT/)
  })

  it('max open deals: a reversal frees its own slot', async () => {
    const { host, calls, logs } = fakeHost({
      container: { maxOpenDeals: 1 },
      held: { [`${SHORT}:BTCUSDT`]: 1 },
    })
    await new SignalWebhookService(host).process(strategy('short', 'long'))
    await drain()
    expect(calls.map((c) => c.method)).to.deep.equal([
      'closeDealBySignal',
      'openDealBySignal',
    ])
    expect([...logs.values()][0].outcome).to.equal('executed')
  })

  it('max open deals: two pairs at once cannot both take the last slot', async () => {
    const { host, calls } = fakeHost({ container: { maxOpenDeals: 1 } })
    const svc = new SignalWebhookService(host)
    const [a, b] = await Promise.all([
      svc.process(strategy('flat', 'long')),
      svc.process(strategy('flat', 'long', { symbol: 'ETHUSDT' })),
    ])
    await drain()
    expect(calls.filter((c) => c.method === 'openDealBySignal')).to.have.length(
      1,
    )
    expect([a.status, b.status].sort()).to.deep.equal(
      [StatusEnum.notok, StatusEnum.ok].sort(),
    )
  })

  it('max open deals: two reversals at once on a full bot both open', async () => {
    const { host, calls, logs } = fakeHost({
      container: { maxOpenDeals: 2 },
      held: { [`${LONG}:BTCUSDT`]: 1, [`${LONG}:ETHUSDT`]: 1 },
      settleAfterPolls: 3,
    })
    const svc = new SignalWebhookService(host)
    const [a, b] = await Promise.all([
      svc.process(strategy('long', 'short')),
      svc.process(strategy('long', 'short', { symbol: 'ETHUSDT' })),
    ])
    await drain()
    expect([a.status, b.status]).to.deep.equal([StatusEnum.ok, StatusEnum.ok])
    expect(calls.filter((c) => c.method === 'openDealBySignal')).to.have.length(
      2,
    )
    expect([...logs.values()].map((l) => l.outcome)).to.deep.equal([
      'executed',
      'executed',
    ])
  })

  it('max open deals: a reversal in flight still holds its slot against a new pair', async () => {
    const { host, calls, logs } = fakeHost({
      container: { maxOpenDeals: 1 },
      held: { [`${LONG}:BTCUSDT`]: 1 },
      settleAfterPolls: 3,
    })
    const svc = new SignalWebhookService(host)
    const [a, b] = await Promise.all([
      svc.process(strategy('long', 'short')),
      svc.process(strategy('flat', 'long', { symbol: 'ETHUSDT' })),
    ])
    await drain()
    expect(a.status).to.equal(StatusEnum.ok)
    expect(b.status).to.equal(StatusEnum.notok)
    expect(
      calls.filter((c) => c.method === 'openDealBySignal').map((c) => c.legId),
    ).to.deep.equal([SHORT])
    expect([...logs.values()].map((l) => l.outcome).sort()).to.deep.equal([
      'executed',
      'refused',
    ])
  })

  it('the same signal_id on another pair is not a duplicate', async () => {
    const { host, calls } = fakeHost({})
    const svc = new SignalWebhookService(host)
    await svc.process(strategy('flat', 'long'))
    await svc.process(strategy('flat', 'long', { symbol: 'ETHUSDT' }))
    await drain()
    expect(calls.map((c) => c.args[1])).to.deep.equal(['BTCUSDT', 'ETHUSDT'])
  })

  it('refuses a stale signal and logs the refusal', async () => {
    const { host, calls, logs, notices } = fakeHost({})
    const reply = await new SignalWebhookService(host).process(
      strategy('flat', 'long', {
        timestamp: new Date(NOW - 600_000).toISOString(),
      }),
    )
    expect(reply.status).to.equal(StatusEnum.notok)
    expect(reply.reason).to.match(/600s after its timestamp/)
    expect(reply.reason).to.match(/limit of 120s/)
    expect(calls).to.have.length(0)
    const [log] = [...logs.values()]
    expect(log).to.deep.include({ outcome: 'refused', finishedAt: NOW })
    expect(notices).to.have.length(1)
  })

  it('maxSignalAgeSec 0 turns the stale guard off', async () => {
    const { host, calls } = fakeHost({
      container: {
        signalSettings: {
          allowShort: true,
          openOnReconcile: false,
          reverseOnOpposite: true,
          maxSignalAgeSec: 0,
          sizeFromSignal: false,
        },
      },
    })
    await new SignalWebhookService(host).process(
      strategy('flat', 'long', {
        timestamp: new Date(NOW - 600_000).toISOString(),
      }),
    )
    await drain()
    expect(calls).to.have.length(1)
  })

  it('normalises TradingView tickers and refuses tickers that are no market', async () => {
    const { host, calls, added } = fakeHost({
      container: { maxOpenDeals: 5 },
    })
    const svc = new SignalWebhookService(host)
    await svc.process(
      strategy('flat', 'long', { symbol: 'BYBIT:ETHUSDT.P', signal_id: 'a' }),
    )
    await svc.process(
      strategy('flat', 'long', { symbol: 'BTCUSDTPERP', signal_id: 'b' }),
    )
    const refused = await svc.process(
      strategy('flat', 'long', { symbol: 'DOGEUSDT', signal_id: 'c' }),
    )
    await drain()
    expect(calls.map((c) => c.args[1])).to.deep.equal(['ETHUSDT', 'BTCUSDT'])
    expect(added).to.deep.equal([])
    expect(refused.status).to.equal(StatusEnum.notok)
    expect(refused.reason).to.match(/not a market on binanceUsdm/)
  })

  it('adds a new pair on its first signal (logged as a plan step), then opens', async () => {
    const { host, calls, logs, added } = fakeHost({
      container: { maxOpenDeals: 5 },
    })
    const svc = new SignalWebhookService(host)
    const reply = await svc.process(
      strategy('flat', 'long', { symbol: 'BINANCE:SOLUSDT.P' }),
    )
    await drain()
    expect(reply.status).to.equal(StatusEnum.ok)
    expect(added).to.deep.equal(['SOLUSDT'])
    expect(calls.map((c) => [c.method, c.args[1]])).to.deep.equal([
      ['openDealBySignal', 'SOLUSDT'],
    ])
    const [log] = [...logs.values()]
    expect(log.outcome).to.equal('executed')
    expect(log.plan).to.deep.equal(['add pair SOLUSDT to the bot', 'open long'])
    // The next signal finds it in the bot: no second add.
    await svc.process(
      strategy('long', 'flat', { symbol: 'SOLUSDT', signal_id: 'x2' }),
    )
    await drain()
    expect(added).to.deep.equal(['SOLUSDT'])
  })

  it('a new pair is not added when the signal does nothing or the bot is full', async () => {
    const { host, added, logs } = fakeHost({
      container: { maxOpenDeals: 1 },
      held: { [`${LONG}:BTCUSDT`]: 1 },
    })
    const svc = new SignalWebhookService(host)
    await svc.process(strategy('long', 'flat', { symbol: 'SOLUSDT' }))
    const full = await svc.process(
      strategy('flat', 'long', { symbol: 'XRPUSDT', signal_id: 'z' }),
    )
    await drain()
    expect(added).to.deep.equal([])
    expect(full.status).to.equal(StatusEnum.notok)
    expect([...logs.values()].map((l) => l.outcome)).to.deep.equal([
      'noop',
      'refused',
    ])
  })

  it('a failed pair add ends the signal failed with the reason', async () => {
    const { host, calls, logs, notices } = fakeHost({
      container: { maxOpenDeals: 5 },
      addPairFails: 'Could not add SOLUSDT to the bot: no',
    })
    const reply = await new SignalWebhookService(host).process(
      strategy('flat', 'long', { symbol: 'SOLUSDT' }),
    )
    await drain()
    // Answered before the add (background part).
    expect(reply.status).to.equal(StatusEnum.ok)
    expect(calls).to.have.length(0)
    const [log] = [...logs.values()]
    expect(log.outcome).to.equal('failed')
    expect(log.reason).to.match(/Could not add SOLUSDT/)
    expect(notices).to.have.length(1)
  })

  it('two new pairs at once are both added and both open', async () => {
    const { host, calls, added } = fakeHost({
      container: { maxOpenDeals: 5 },
    })
    const svc = new SignalWebhookService(host)
    await Promise.all([
      svc.process(
        strategy('flat', 'long', { symbol: 'SOLUSDT', signal_id: 's' }),
      ),
      svc.process(
        strategy('flat', 'long', { symbol: 'XRPUSDT', signal_id: 'x' }),
      ),
    ])
    await drain()
    expect([...added].sort()).to.deep.equal(['SOLUSDT', 'XRPUSDT'])
    expect(calls.map((c) => c.args[1]).sort()).to.deep.equal([
      'SOLUSDT',
      'XRPUSDT',
    ])
  })

  it('quote filter, allow list and block list refuse new pairs with a reason', async () => {
    const run = async (
      pairFilters: SignalContainer['pairFilters'],
      symbol: string,
    ) => {
      const { host, added } = fakeHost({
        container: { maxOpenDeals: 5, pairFilters },
      })
      const r = await new SignalWebhookService(host).process(
        strategy('flat', 'long', { symbol }),
      )
      await drain()
      return { r, added }
    }
    const q = await run({ quoteFilter: ['USDC'] }, 'SOLUSDT')
    expect(q.r.reason).to.match(
      /quoted in USDT; this bot only trades pairs quoted in USDC/,
    )
    const a = await run({ allowPairs: ['XRPUSDT'] }, 'SOLUSDT')
    expect(a.r.reason).to.match(/not on this bot's allow list/)
    const b = await run({ blockPairs: ['SOL/USDT'] }, 'SOLUSDT')
    expect(b.r.reason).to.match(/on this bot's block list/)
    const ok = await run({ allowPairs: ['SOL-USDT'] }, 'SOLUSDT.P')
    expect(ok.r.status).to.equal(StatusEnum.ok)
    expect(ok.added).to.deep.equal(['SOLUSDT'])
    // One quote asset per bot: its size is in that asset.
    const usdc = await run({}, 'BTCUSDC')
    expect(usdc.r.reason).to.match(/quoted in USDT; BTCUSDC is quoted in USDC/)
  })

  it('a held pair the filters now exclude still closes, but never opens', async () => {
    const { host, calls, logs } = fakeHost({
      container: { maxOpenDeals: 5, pairFilters: { blockPairs: ['BTCUSDT'] } },
      held: { [`${SHORT}:BTCUSDT`]: 1 },
    })
    const svc = new SignalWebhookService(host)
    const r = await svc.process(strategy('short', 'long'))
    await drain()
    expect(r.status).to.equal(StatusEnum.ok)
    expect(calls.map((c) => c.method)).to.deep.equal(['closeDealBySignal'])
    const [log] = [...logs.values()]
    expect(log.outcome).to.equal('partial')
    expect(log.reason).to.match(/block list/)
    const r2 = await svc.process(
      strategy('flat', 'long', { signal_id: 'again' }),
    )
    expect(r2.status).to.equal(StatusEnum.notok)
    expect(r2.reason).to.match(/block list/)
  })

  it('refuses unrendered fields', async () => {
    const { host, calls } = fakeHost({})
    const svc = new SignalWebhookService(host)
    const r1 = await svc.process(
      strategy('flat', 'long', { symbol: '{{ticker}}' }),
    )
    const r2 = await svc.process(
      strategy('flat', 'long', { signal_id: '{{strategy.order.id}}' }),
    )
    const r3 = await svc.process(
      strategy('flat', 'long', { signal_id: undefined }),
    )
    const r4 = await svc.process(
      strategy('flat', 'long', { timestamp: '{{timenow}}', signal_id: 'x' }),
    )
    for (const r of [r1, r2, r3, r4])
      expect(r.status).to.equal(StatusEnum.notok)
    expect(calls).to.have.length(0)
  })

  it('refuses, naming the side, when a leg did not start while the bot shows open', async () => {
    const { host, calls, logs } = fakeHost({})
    const c = (await host.findContainer(UUID))!
    c.short = { ...c.short!, status: 'closed' }
    const reply = await new SignalWebhookService(host).process(
      strategy('flat', 'long'),
    )
    await drain()
    expect(reply.status).to.equal(StatusEnum.notok)
    expect(reply.reason).to.match(
      /short side of this Signal Bot is not running/,
    )
    expect(calls).to.have.length(0)
    expect([...logs.values()][0].outcome).to.equal('refused')
  })

  it('refuses when the Signal Bot is stopped or unknown', async () => {
    const stopped = fakeHost({ container: { status: 'closed' } })
    const r1 = await new SignalWebhookService(stopped.host).process(
      strategy('flat', 'long'),
    )
    expect(r1.status).to.equal(StatusEnum.notok)
    expect(r1.reason).to.match(/stopped/)
    const missing = fakeHost({ container: null })
    const r2 = await new SignalWebhookService(missing.host).process(
      strategy('flat', 'long'),
    )
    expect(r2.reason).to.equal('Signal Bot not found')
  })

  it('answers a reversal after the close, then finishes the open in the background', async () => {
    const { host, calls, logs } = fakeHost({
      held: { [`${SHORT}:BTCUSDT`]: 1 },
      settleAfterPolls: 3,
    })
    const reply = await new SignalWebhookService(host).process(
      strategy('short', 'long'),
    )
    expect(reply.status).to.equal(StatusEnum.ok)
    // Answered once the close went out; the open comes after the settle.
    expect(calls.map((c) => c.method)).to.deep.equal(['closeDealBySignal'])
    expect(calls[0].legId).to.equal(SHORT)
    expect(calls[0].args).to.deep.equal(['BTCUSDT', true, false, null, null])
    await drain()
    expect(calls.map((c) => `${c.legId}:${c.method}`)).to.deep.equal([
      `${SHORT}:closeDealBySignal`,
      `${LONG}:openDealBySignal`,
    ])
    const [log] = [...logs.values()]
    expect(log.outcome).to.equal('executed')
    expect(log.finishedAt).to.equal(NOW)
    expect(log.plan).to.deep.equal([
      'close short',
      'wait for short close',
      'open long',
    ])
  })

  it('a close that never settles ends partial, and the open is not sent', async () => {
    const { host, calls, logs } = fakeHost({
      held: { [`${SHORT}:BTCUSDT`]: 1 },
      settleAfterPolls: Infinity,
    })
    await new SignalWebhookService(host).process(strategy('short', 'long'))
    await drain()
    expect(calls.map((c) => c.method)).to.deep.equal(['closeDealBySignal'])
    const [log] = [...logs.values()]
    expect(log.outcome).to.equal('partial')
    expect(log.finishedAt).to.equal(NOW)
  })

  it('a signal close uses the bot\'s close execution (chasing limit), and the reversal open still waits for the settle', async () => {
    const closeExecution = {
      mode: 'chase' as const,
      repriceSec: 10,
      maxChasePerc: 1,
      timeoutSec: 35,
    }
    const { host, calls, logs } = fakeHost({
      held: { [`${SHORT}:BTCUSDT`]: 1 },
      settleAfterPolls: 4,
      container: {
        signalSettings: {
          allowShort: true,
          openOnReconcile: false,
          reverseOnOpposite: true,
          maxSignalAgeSec: 120,
          sizeFromSignal: false,
          closeExecution,
        },
      },
    })
    await new SignalWebhookService(host).process(strategy('short', 'long'))
    // Only the close went out; the long is not sent while the short is open.
    expect(calls).to.have.length(1)
    expect(calls[0].args).to.deep.equal([
      'BTCUSDT',
      true,
      false,
      null,
      closeExecution,
    ])
    await drain()
    expect(calls.map((c) => `${c.legId}:${c.method}`)).to.deep.equal([
      `${SHORT}:closeDealBySignal`,
      `${LONG}:openDealBySignal`,
    ])
    expect([...logs.values()][0].outcome).to.equal('executed')
  })

  it('a limit signal close that does not fill in time never opens the other side', async () => {
    const { host, calls, logs } = fakeHost({
      held: { [`${SHORT}:BTCUSDT`]: 1 },
      settleAfterPolls: Infinity,
      container: {
        signalSettings: {
          allowShort: true,
          openOnReconcile: false,
          reverseOnOpposite: true,
          maxSignalAgeSec: 120,
          sizeFromSignal: false,
          closeExecution: { mode: 'limit', timeoutSec: 0 },
        },
      },
    })
    await new SignalWebhookService(host).process(strategy('short', 'long'))
    await drain()
    expect(calls.map((c) => c.method)).to.deep.equal(['closeDealBySignal'])
    expect(calls[0].args[4]).to.deep.equal({ mode: 'limit', timeoutSec: 0 })
    const [log] = [...logs.values()]
    expect(log.outcome).to.equal('partial')
    expect(log.reason).to.match(/did not finish in time/)
  })

  it('a strategy going flat closes with the close execution', async () => {
    const { host, calls } = fakeHost({
      held: { [`${LONG}:BTCUSDT`]: 1 },
      container: {
        signalSettings: {
          allowShort: true,
          openOnReconcile: false,
          reverseOnOpposite: true,
          maxSignalAgeSec: 120,
          sizeFromSignal: false,
          closeExecution: { mode: 'split', slices: 3, pace: 'iceberg', sliceIntervalSec: 30, sliceMode: 'chase', repriceSec: 10, maxChasePerc: 1, floorPerc: 2, onFloor: 'pause' },
        },
      },
    })
    await new SignalWebhookService(host).process(strategy('long', 'flat'))
    await drain()
    expect(calls.map((c) => `${c.legId}:${c.method}`)).to.deep.equal([
      `${LONG}:closeDealBySignal`,
    ])
    expect((calls[0].args[4] as { mode: string }).mode).to.equal('split')
  })

  it('runs signals for the same pair in arrival order', async () => {
    const { host, calls } = fakeHost({
      held: { [`${SHORT}:BTCUSDT`]: 1 },
      settleAfterPolls: 3,
    })
    const svc = new SignalWebhookService(host)
    const first = svc.process(strategy('short', 'long'))
    // Strategy goes flat right after: must see the long the reversal opened.
    const second = svc.process(strategy('long', 'flat'))
    await Promise.all([first, second])
    await drain()
    expect(calls.map((c) => `${c.legId}:${c.method}`)).to.deep.equal([
      `${SHORT}:closeDealBySignal`,
      `${LONG}:openDealBySignal`,
      `${LONG}:closeDealBySignal`,
    ])
  })

  it('manual mode: enterShort on a long reverses; exitLong on flat is a no-op', async () => {
    const { host, calls } = fakeHost({ held: { [`${LONG}:BTCUSDT`]: 1 } })
    const svc = new SignalWebhookService(host)
    await svc.process({
      uuid: UUID,
      action: 'enterShort',
      symbol: 'BTCUSDT',
      receivedAt: NOW,
    })
    await drain()
    expect(calls.map((c) => `${c.legId}:${c.method}`)).to.deep.equal([
      `${LONG}:closeDealBySignal`,
      `${SHORT}:openDealBySignal`,
    ])
    const noop = await svc.process({
      uuid: UUID,
      action: 'exitLong',
      symbol: 'BTCUSDT',
      receivedAt: NOW,
    })
    expect(noop).to.deep.include({ status: StatusEnum.ok })
    expect(noop.reason).to.match(/No long deal/)
  })

  it('manual add without size uses the leg base order; add / reduce use percent of position', async () => {
    const { host, calls } = fakeHost({ held: { [`${LONG}:BTCUSDT`]: 1 } })
    const svc = new SignalWebhookService(host)
    await svc.process({
      uuid: UUID,
      action: 'enterLong',
      symbol: 'BTCUSDT',
      receivedAt: NOW,
    })
    await svc.process({
      uuid: UUID,
      action: 'exitLong',
      symbol: 'BTCUSDT',
      size: 25,
      receivedAt: NOW,
    })
    await drain()
    expect(calls[0]).to.deep.include({ method: 'addFundsForAllDeals' })
    expect(calls[0].args).to.deep.equal([
      '20',
      'quote',
      'BTCUSDT',
      'fixed',
      true,
    ])
    expect(calls[1].args).to.deep.equal(['25', 'base', 'BTCUSDT', 'perc', true])
  })

  it('logs an exchange mismatch as a warning only', async () => {
    const { host, calls, logs } = fakeHost({})
    await new SignalWebhookService(host).process(
      strategy('flat', 'long', { exchange: 'BYBIT' }),
    )
    await drain()
    expect(calls).to.have.length(1)
    expect([...logs.values()][0].plan[0]).to.match(
      /^warning: alert exchange "BYBIT"/,
    )
  })
})

describe('spec 347 — signal routing at the API', () => {
  it('refuses any action on a Signal Bot leg uuid', () => {
    expect(signalRoutingRefusal('startDeal', { signal: 'leg' })).to.match(
      /one side of a Signal Bot/,
    )
    expect(signalRoutingRefusal('strategy', { signal: 'leg' })).to.match(
      /one side of a Signal Bot/,
    )
  })

  it('refuses the new actions for any other bot', () => {
    for (const a of [
      'strategy',
      'enterLong',
      'exitLong',
      'enterShort',
      'exitShort',
    ]) {
      expect(signalRoutingRefusal(a, {})).to.match(/only for Signal Bots/)
    }
  })

  it('a Signal Bot container takes only the signal actions', () => {
    expect(signalRoutingRefusal('startDeal', { signal: 'container' })).to.match(
      /accepts only/,
    )
    expect(signalRoutingRefusal('strategy', { signal: 'container' })).to.equal(
      undefined,
    )
  })

  it('leaves ordinary signals and unknown uuids alone', () => {
    expect(signalRoutingRefusal('startDeal', {})).to.equal(undefined)
    expect(signalRoutingRefusal('strategy', undefined)).to.equal(undefined)
  })
})

describe('spec 347 — reviewing signals', () => {
  it('stores the raw payload (no API stamps), signalAt and lagMs', async () => {
    const { host, logs } = fakeHost({})
    await new SignalWebhookService(host).process(
      strategy('flat', 'long', { signalId: 'api-stamp' }),
    )
    await drain()
    const [log] = [...logs.values()]
    const raw = JSON.parse(log.rawPayload!)
    expect(raw.symbol).to.equal('BINANCE:BTCUSDT.P')
    expect(raw).not.to.have.property('receivedAt')
    expect(raw).not.to.have.property('signalId')
    expect(log.signalAt).to.equal(NOW - 5_000)
    expect(log.lagMs).to.equal(5_000)
  })

  it('never keeps the secret in the raw payload', () => {
    const raw = rawPayloadOf({
      uuid: UUID,
      secret: 'S3cr3t-value-that-must-not-leak-0123456789',
      strategy: { secret: 'nested-leak-0123456789' },
    })
    expect(raw).not.to.contain('S3cr3t')
    expect(raw).not.to.contain('nested-leak')
    expect(JSON.parse(raw).secret).to.equal('[redacted]')
  })

  it('caps the raw payload at 4 KB with a trailing …', () => {
    const raw = rawPayloadOf({ note: 'x'.repeat(10_000) })
    expect(raw.length).to.equal(RAW_PAYLOAD_MAX_CHARS)
    expect(raw.endsWith('…')).to.equal(true)
  })

  it('test signal: runs guards + planner, records the plan, trades and claims nothing', async () => {
    const { host, calls, logs, notes, claims } = fakeHost({})
    const svc = new SignalWebhookService(host)
    const reply = await svc.process(strategy('flat', 'long', { test: true }))
    await drain()
    expect(reply.status).to.equal(StatusEnum.ok)
    expect(reply.data).to.deep.include({ test: true, plan: ['open long'] })
    expect(calls).to.have.length(0)
    expect(claims.size).to.equal(0)
    expect(notes).to.have.length(0)
    const [log] = [...logs.values()]
    expect(log).to.deep.include({
      outcome: 'test',
      test: true,
      finishedAt: NOW,
    })
    expect(log.plan).to.deep.equal(['open long'])
    // The real signal with the same signal_id still runs.
    await svc.process(strategy('flat', 'long'))
    await drain()
    expect(calls).to.have.length(1)
  })

  it('test signal that would be refused: outcome test, no notice, no badge', async () => {
    const { host, logs, notices, notes } = fakeHost({
      container: { status: 'closed' },
    })
    const reply = await new SignalWebhookService(host).process(
      strategy('flat', 'long', { test: 'true' }),
    )
    expect(reply.status).to.equal(StatusEnum.ok)
    expect(reply.reason).to.match(/would be refused: Bot is stopped/)
    const [log] = [...logs.values()]
    expect(log.outcome).to.equal('test')
    expect(log.reason).to.match(/^Would be refused/)
    expect(notices).to.have.length(0)
    expect(notes).to.have.length(0)
  })

  it('updates lastSignal and counts problems only for refused / failed / partial', async () => {
    const { host, notes } = fakeHost({})
    const svc = new SignalWebhookService(host)
    await svc.process(strategy('flat', 'long'))
    await svc.process(
      strategy('flat', 'long', { symbol: 'DOGEUSDT', signal_id: 'z' }),
    )
    await svc.process(strategy('flat', 'long')) // duplicate
    await drain()
    // Different pairs run in parallel: no order between them.
    expect(notes.map((n) => [n.last.outcome, n.problem]).sort()).to.deep.equal(
      [
        ['executed', false],
        ['refused', true],
        ['duplicate', false],
      ].sort(),
    )
    expect(
      notes.find((n) => n.last.outcome === 'executed')!.last,
    ).to.deep.include({ at: NOW, symbol: 'BTCUSDT' })
  })

  it('accepted then refused by the exchange: failed, with the reason and a notice', async () => {
    const { host, logs, notices, notes } = fakeHost({ openFails: true })
    const reply = await new SignalWebhookService(host).process(
      strategy('flat', 'long'),
    )
    // Answered once the open was dispatched…
    expect(reply.status).to.equal(StatusEnum.ok)
    await drain()
    const [log] = [...logs.values()]
    expect(log.outcome).to.equal('failed')
    expect(log.reason).to.match(/insufficient balance/)
    expect(notices).to.have.length(1)
    expect(notes[0].problem).to.equal(true)
  })

  it('links the deals a signal opened, changed or closed', async () => {
    const { host, logs } = fakeHost({
      held: { [`${SHORT}:BTCUSDT`]: 1 },
      settleAfterPolls: 2,
    })
    await new SignalWebhookService(host).process(strategy('short', 'long'))
    await drain()
    const [log] = [...logs.values()]
    expect(log.dealIds).to.deep.equal([
      `deal-${SHORT}:BTCUSDT`,
      `new-${LONG}:BTCUSDT`,
    ])
  })

  it('a plain close that never completes ends failed', async () => {
    const { host, logs } = fakeHost({
      held: { [`${LONG}:BTCUSDT`]: 1 },
      settleAfterPolls: Infinity,
    })
    await new SignalWebhookService(host).process(strategy('long', 'flat'))
    await drain()
    const [log] = [...logs.values()]
    expect(log.outcome).to.equal('failed')
    expect(log.dealIds).to.deep.equal([`deal-${LONG}:BTCUSDT`])
  })

  it("logs the API's own replay copy as a duplicate", async () => {
    const { host, calls, logs } = fakeHost({})
    const svc = new SignalWebhookService(host)
    await svc.process(strategy('flat', 'long', { signalId: 'api-1' }))
    await svc.process(
      strategy('flat', 'long', { signalId: 'api-1', signal_id: 'other' }),
    )
    await drain()
    expect(calls).to.have.length(1)
    expect([...logs.values()].map((l) => l.outcome)).to.deep.equal([
      'executed',
      'duplicate',
    ])
  })

  it('every refusal before the plan is logged (malformed strategy block)', async () => {
    const { host, logs } = fakeHost({})
    await new SignalWebhookService(host).process(
      strategy('flat', 'long', {
        strategy: { market_position: '{{x}}' } as any,
      }),
    )
    const [log] = [...logs.values()]
    expect(log.outcome).to.equal('refused')
    expect(log.finishedAt).to.equal(NOW)
  })
})

describe('spec 347 — signal log store helpers', () => {
  const store = () => {
    const rows: any[] = []
    const notes: any[] = []
    return {
      rows,
      notes,
      store: {
        createLog: async (doc: any) => {
          rows.push({ ...doc })
          return `${rows.length}`
        },
        finishLog: async (id: string, patch: any) => {
          Object.assign(rows[+id - 1], patch)
        },
        noteSignal: async (
          containerId: string,
          last: any,
          problem: boolean,
        ) => {
          notes.push({ containerId, last, problem })
        },
        now: () => NOW,
      },
    }
  }

  it('recordSignalRefusal logs an API-side refusal against the Signal Bot', async () => {
    const { rows, notes, store: s } = store()
    await recordSignalRefusal(
      s,
      { id: 'c1', userId: 'u1', paperContext: false },
      { uuid: 'leg', action: 'startDeal', symbol: 'BTCUSDT', receivedAt: NOW },
      'This uuid belongs to one side of a Signal Bot.',
    )
    expect(rows[0]).to.deep.include({
      botId: 'c1',
      outcome: 'refused',
      action: 'startDeal',
      finishedAt: NOW,
    })
    expect(JSON.parse(rows[0].rawPayload)).to.deep.equal({
      uuid: 'leg',
      action: 'startDeal',
      symbol: 'BTCUSDT',
    })
    expect(notes[0]).to.deep.include({ containerId: 'c1', problem: true })
  })

  it('signalBotLog filters: outcome, pair, problems only', () => {
    expect(signalLogFilter('b', 'u')).to.deep.equal({ botId: 'b', userId: 'u' })
    expect(
      signalLogFilter('b', 'u', {
        outcome: ['executed', 'noop'],
        symbol: 'BTCUSDT',
      }),
    ).to.deep.equal({
      botId: 'b',
      userId: 'u',
      outcome: { $in: ['executed', 'noop'] },
      symbol: 'BTCUSDT',
    })
    expect(
      signalLogFilter('b', 'u', { problemsOnly: true }).outcome,
    ).to.deep.equal({
      $in: ['refused', 'failed', 'partial'],
    })
    expect(
      signalLogFilter('b', 'u', {
        problemsOnly: true,
        outcome: ['failed', 'noop'],
      }).outcome,
    ).to.deep.equal({ $in: ['failed'] })
  })

  it('signalBotLog filters: received range and text search', () => {
    const f = signalLogFilter('b', 'u', { from: 1000, to: 2000 })
    expect(f.receivedAt).to.deep.equal({ $gte: 1000, $lte: 2000 })
    expect(signalLogFilter('b', 'u', { from: 0 }).receivedAt).to.deep.equal({
      $gte: 0,
    })
    expect(signalLogFilter('b', 'u', { to: null }).receivedAt).to.equal(
      undefined,
    )
    const s = signalLogFilter('b', 'u', { search: ' btc.usdt ' })
    const or = s.$or as { symbol: { $regex: string; $options: string } }[]
    expect(or).to.have.length(4)
    expect(or[0].symbol).to.deep.equal({ $regex: 'btc\\.usdt', $options: 'i' })
    expect(signalLogFilter('b', 'u', { search: '   ' }).$or).to.equal(undefined)
  })
})
