process.env.NODE_ENV = 'testing'

/**
 * Spec `436`. A futures grid whose position left the venue without the bot
 * (liquidated, or closed by hand) must stop showing that position and stop
 * re-sending reduce-only levels the venue can never accept, and say so.
 *
 * Shape: a Kraken futures LONG grid (isolated margin): the grid
 * stores LONG 0.005 @ 80000, the venue holds nothing, and every reduce-only
 * SELL level comes back "wouldNotReducePosition", which spec 379 §4.5 holds
 * silently, once per restart.
 *
 * Drives the REAL helper `onGridLevelHeldOnFlatPosition` off the prototype
 * (harness from `heldGridLevelRetry.harness.spec.ts`) with the REAL
 * `RetryBackoff` over a Map-backed fake Redis that honours TTLs. Nothing opens
 * a connection.
 *
 *   NODE_ENV=testing npx mocha -r ts-node/register src/bot/gridPositionGoneAtVenue.spec.ts
 */
import { describe, it, before, beforeEach, after } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import {
  BotStatusEnum,
  ExchangeEnum,
  PositionSide,
  StatusEnum,
  MessageTypeEnum,
} from '../../types'
import RedisClient from '../db/redis'
import { MathHelper } from '../utils/math'

const PAIR = 'PF_XBTUSD'
const MIN = 60 * 1000

type Cell = { v: string; expiresAt: number }
const store = new Map<string, Cell>()
const fakeRedis = {
  get: async (k: string) => {
    const c = store.get(k)
    if (!c) return null
    if (c.expiresAt <= Date.now()) {
      store.delete(k)
      return null
    }
    return c.v
  },
  set: async (k: string, v: string, ttlSec?: number) => {
    store.set(k, {
      v,
      expiresAt: ttlSec ? Date.now() + ttlSec * 1000 : Number.MAX_SAFE_INTEGER,
    })
  },
  del: async (k: string) => {
    store.delete(k)
  },
}
/** Move every stored window (and its first-reading time) `ms` into the past. */
const elapse = (ms: number) => {
  for (const [k, c] of [...store]) {
    const expiresAt = c.expiresAt - ms
    if (expiresAt <= Date.now()) {
      store.delete(k)
      continue
    }
    const state = JSON.parse(c.v)
    store.set(k, {
      v: JSON.stringify({
        ...state,
        until: state.until - ms,
        ...(state.firstAt ? { firstAt: state.firstAt - ms } : {}),
      }),
      expiresAt,
    })
  }
}

type Positions = () => Promise<any>
const flat: Positions = async () => ({ status: StatusEnum.ok, data: [] })
const holds =
  (amt: string): Positions =>
  async () => ({
    status: StatusEnum.ok,
    data: [{ symbol: PAIR, positionAmt: amt, positionSide: 'BOTH' }],
  })
const down: Positions = async () => ({
  status: StatusEnum.notok,
  reason: 'timeout',
  data: null,
})

let Helper: any
let seq = 0

const makeGrid = (
  positions: Positions,
  opts: { qty?: number; holder?: any; hedge?: boolean } = {},
) => {
  const g: any = Object.create(Helper.prototype)
  const reads: string[] = []
  const events: any[] = []
  const stops: any[] = []
  const updates: any[] = []
  let answer = positions
  Object.assign(g, {
    botId: `5f0000000000000000000${String(seq++).padStart(3, "0")}`,
    userId: '6662f6170000000000ec8f00',
    botType: 'grid',
    futures: true,
    hedge: !!opts.hedge,
    math: new MathHelper(),
    reads,
    events,
    stops,
    updates,
    setVenue: (p: Positions) => {
      answer = p
    },
    data: {
      exchange: ExchangeEnum.krakenUsdm,
      status: BotStatusEnum.range,
      paperContext: false,
      settings: { pair: PAIR, futures: true },
      position: { qty: opts.qty ?? 0.005, price: 80000, side: PositionSide.LONG },
      lastPositionChange: 0,
    },
    exchange: {
      futures_getPositions: async (symbol?: string) => {
        reads.push(`${symbol}`)
        return answer()
      },
    },
    findOpposingDealHolder: async () => opts.holder ?? null,
    botEventDb: {
      createData: async (doc: any) => {
        events.push(doc)
        return { status: StatusEnum.ok }
      },
    },
    shouldProceed: () => true,
    emit: () => undefined,
    updateData: async (u: any) => {
      updates.push(u)
    },
    stop: async (...args: any[]) => {
      stops.push(args)
    },
    handleLog: () => undefined,
    handleWarn: () => undefined,
    handleDebug: () => undefined,
  })
  return g
}

describe('spec 436 a futures grid whose position is gone on the venue', () => {
  const origGetInstance = (RedisClient as any).getInstance
  before(function () {
    this.timeout(180000)
    Helper = createRequire(__filename)('./helper').default(
      class {
        math = new MathHelper()
        constructor(..._a: any[]) {}
      } as any,
    )
    ;(RedisClient as any).getInstance = async () => fakeRedis
  })
  after(() => {
    ;(RedisClient as any).getInstance = origGetInstance
  })
  beforeEach(() => store.clear())

  const settle = async (g: any) => {
    // The re-probe timer is not what these tests drive; drop it.
    if (g.gridPositionReprobeTimer) {
      clearTimeout(g.gridPositionReprobeTimer)
      g.gridPositionReprobeTimer = null
    }
  }

  it('§4.1-4.3 two answered "no position" readings 5 min apart reset the position, warn the user and stop', async () => {
    const g = makeGrid(flat)
    await g.onGridLevelHeldOnFlatPosition()
    expect(g.reads, 'the venue is asked for the pair').to.deep.equal([PAIR])
    expect(g.stops, '§4.2 one reading only records').to.have.length(0)
    expect(g.data.position.qty).to.equal(0.005)
    expect(g.gridPositionReprobeTimer, '§4.2 a re-probe is armed').to.not.equal(
      null,
    )
    await settle(g)

    elapse(5 * MIN + 1000)
    await g.onGridLevelHeldOnFlatPosition()
    expect(g.reads).to.have.length(2)
    expect(g.data.position.qty, '§4.3 position reset').to.equal(0)
    expect(g.data.lastPositionChange, '§4.3 a reload cannot rebuild it').to.be.greaterThan(0)
    expect(g.stops, '§4.3 stops like a liquidation').to.deep.equal([[true]])
    const warn = g.events.find((e: any) => e.type === MessageTypeEnum.warning)
    expect(warn, '§4.3 a user-visible warning').to.not.equal(undefined)
    expect(warn.description).to.include(PAIR)
    expect(warn.description).to.include(ExchangeEnum.krakenUsdm)
    expect(warn.description).to.match(/not included/i)
    await settle(g)
  })

  it('§4.4 a stored position of zero never probes (spec 379 briefly-flat grid)', async () => {
    const g = makeGrid(flat, { qty: 0 })
    await g.onGridLevelHeldOnFlatPosition()
    elapse(10 * MIN)
    await g.onGridLevelHeldOnFlatPosition()
    expect(g.reads).to.have.length(0)
    expect(g.stops).to.have.length(0)
  })

  it('§4.4 an unanswered read never counts; a held position clears the count', async () => {
    const g = makeGrid(down)
    await g.onGridLevelHeldOnFlatPosition()
    elapse(6 * MIN)
    await g.onGridLevelHeldOnFlatPosition()
    expect(g.reads).to.have.length(2)
    expect(g.stops, 'two unanswered reads').to.have.length(0)
    await settle(g)

    const h = makeGrid(flat)
    await h.onGridLevelHeldOnFlatPosition()
    await settle(h)
    elapse(6 * MIN)
    h.setVenue(holds('0.005'))
    await h.onGridLevelHeldOnFlatPosition()
    elapse(6 * MIN)
    h.setVenue(flat)
    await h.onGridLevelHeldOnFlatPosition()
    expect(h.stops, 'the held reading restarted the count').to.have.length(0)
    expect(h.data.position.qty).to.equal(0.005)
    await settle(h)
  })

  it('§4.4 a second reading inside five minutes does not act', async () => {
    const g = makeGrid(flat)
    await g.onGridLevelHeldOnFlatPosition()
    await settle(g)
    // Throttle bypassed (as if Redis lost the probe window), readings kept.
    for (const k of [...store.keys()]) if (k.includes('gpp')) store.delete(k)
    elapse(60 * 1000)
    await g.onGridLevelHeldOnFlatPosition()
    expect(g.stops).to.have.length(0)
    await settle(g)
  })

  it('§4.4 an open deal of another bot on the symbol vetoes on a one-way account', async () => {
    const g = makeGrid(flat, { holder: { dealId: 'd', botId: 'b', botStopped: false } })
    await g.onGridLevelHeldOnFlatPosition()
    elapse(6 * MIN)
    await g.onGridLevelHeldOnFlatPosition()
    expect(g.stops).to.have.length(0)
    expect(g.data.position.qty).to.equal(0.005)
    await settle(g)
  })

  it('§4.5 a round of twelve refusals makes one venue read', async () => {
    const g = makeGrid(flat)
    await Promise.all(
      Array.from({ length: 12 }, () => g.onGridLevelHeldOnFlatPosition()),
    )
    expect(g.reads).to.have.length(1)
    await settle(g)
  })
})
