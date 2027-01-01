process.env.NODE_ENV = 'testing'

/**
 * The hourly pairs sync removes a pair only after the exchange has left it out
 * for a day, or reports itself that trading ended, and announces the removed
 * pairs by name as well as by row id: the bots know pairs by name. Drives the
 * real `updateExchangeInfo` with a fake exchange feed, a fake clock and an
 * in-memory `pairs` collection.
 *
 * Enforces specs/498 §1.3 and specs/500 §1.
 */
import { describe, it, before, after, beforeEach } from 'mocha'
import { expect } from 'chai'
import sift from 'sift'
import { ExchangeEnum, StatusEnum } from '../../../types'
import { StoppedPairs } from '../../bot/tradingStopped'
import { pairDb } from '../../db/dbInit'
import RedisClient from '../../db/redis'
import logger from '../logger'
import { updateExchangeInfo } from './exchange'

const HOUR = 3600_000

const info = (pair: string, base: string) => ({
  pair,
  code: pair,
  wsCode: pair,
  baseAsset: {
    name: base,
    minAmount: 1,
    step: 1,
    maxAmount: 1e6,
    maxMarketAmount: 1e6,
  },
  quoteAsset: { name: 'USDT', minAmount: 1, precision: 2 },
  maxOrders: 100,
  priceAssetPrecision: 2,
})

/** Ten pairs, of which a short answer lists the first three. */
const full = Array.from({ length: 10 }, (_, i) => info(`P${i}USDT`, `P${i}`))
const short = full.slice(0, 3)
const lost = full.slice(3).map((p) => p.pair)
const without = (pair: string) => full.filter((p) => p.pair !== pair)

type Answer = { status: string; data?: unknown[]; reason?: string }

describe('pairs sync and pairs an exchange leaves out (specs 498, 500)', () => {
  const { binance, paperBinance } = ExchangeEnum
  let rows: any[]
  let published: { channel: string; msg: any }[]
  let logged: string[]
  let ended: Set<string>
  let asked: string[]
  let askMs: number
  let clock: number
  let ids = 0
  const saved: Record<string, any> = {}

  const stored = (exchange: ExchangeEnum) =>
    rows.filter((r) => r.exchange === exchange).map((r) => r.pair)
  const row = (pair: string, exchange = binance) =>
    rows.find((r) => r.exchange === exchange && r.pair === pair)
  const removals = () => published.filter((p) => p.msg.deletePairs)
  const announced = () => removals().flatMap((p) => p.msg.deletePairNames)

  /** One sync, an hour after the one before. */
  const sync = async (
    answers: Partial<Record<ExchangeEnum, Answer | unknown[]>>,
  ) => {
    clock += HOUR
    await updateExchangeInfo({
      chooseExchangeFactory: (provider: ExchangeEnum) => {
        const a = answers[provider]
        return a
          ? () => ({
              getAllExchangeInfo: async () =>
                Array.isArray(a) ? { status: 'OK', data: a } : a,
            })
          : null
      },
    } as any)
  }
  const syncs = async (n: number, list: unknown[]) => {
    for (let i = 0; i < n; i++) await sync({ [binance]: list })
  }

  before(() => {
    for (const k of [
      'readData',
      'createData',
      'updateData',
      'updateManyData',
      'deleteManyData',
    ])
      saved[k] = (pairDb as any)[k]
    saved.redis = (RedisClient as any).getInstance
    saved.has = StoppedPairs.getInstance().has
    saved.now = Date.now
    saved.info = logger.info
    ;(logger as any).info = (m: string) => logged.push(`${m}`)
    StoppedPairs.getInstance().has = async (exchange, pair) => {
      asked.push(`${pair}@${exchange}`)
      clock += askMs
      return ended.has(`${pair}@${exchange}`)
    }
    ;(RedisClient as any).getInstance = async () => ({
      publish: (channel: string, msg: string) =>
        published.push({ channel, msg: JSON.parse(msg) }),
    })
    ;(pairDb as any).readData = async (filter: any) => ({
      status: StatusEnum.ok,
      reason: null,
      data: { result: structuredClone(rows.filter(sift(filter))) },
    })
    ;(pairDb as any).createData = async (d: any) => {
      rows.push({ _id: `row-${ids++}`, ...d })
      return { status: StatusEnum.ok }
    }
    ;(pairDb as any).updateData = async (f: any, u: any) => {
      Object.assign(
        rows.find((r) => r._id === f._id),
        u.$set,
      )
      return { status: StatusEnum.ok }
    }
    ;(pairDb as any).updateManyData = async (f: any, u: any) => {
      for (const r of rows.filter(sift(f)) as any[]) {
        if (u.$unset) delete r.missing
        if (u.$set) Object.assign(r, structuredClone(u.$set))
        if (u.$inc) r.missing.syncs += u.$inc['missing.syncs']
      }
      return { status: StatusEnum.ok }
    }
    ;(pairDb as any).deleteManyData = async (f: any) => {
      rows = rows.filter((r) => !f._id.$in.includes(r._id))
      return { status: StatusEnum.ok }
    }
  })
  after(() => {
    Object.assign(pairDb as any, {
      readData: saved.readData,
      createData: saved.createData,
      updateData: saved.updateData,
      updateManyData: saved.updateManyData,
      deleteManyData: saved.deleteManyData,
    })
    ;(RedisClient as any).getInstance = saved.redis
    StoppedPairs.getInstance().has = saved.has
    Date.now = saved.now
    ;(logger as any).info = saved.info
  })
  beforeEach(async () => {
    rows = []
    published = []
    logged = []
    ended = new Set()
    asked = []
    askMs = 0
    clock = 1_800_000_000_000
    // Per test: another spec's file-level hook restores the clock after each.
    Date.now = () => clock
    await sync({ [binance]: full, [paperBinance]: full })
    expect(rows).to.have.length(20)
  })

  it('§1.1, §1.3 one short answer, then a full one: nothing is removed or announced', async () => {
    await sync({ [binance]: short })
    expect(stored(binance)).to.have.length(10)
    expect(row(lost[0]).missing).to.deep.equal({ since: clock, syncs: 1 })
    await sync({ [binance]: full })
    expect(stored(binance)).to.have.length(10)
    expect(rows.filter((r) => r.missing)).to.deep.equal([])
    expect(removals()).to.deep.equal([])
  })

  it('§1.1 two and three short answers in a row remove nothing', async () => {
    await syncs(2, short)
    expect(stored(binance)).to.have.length(10)
    await syncs(1, short)
    expect(stored(binance)).to.have.length(10)
    expect(row(lost[0]).missing.syncs).to.equal(3)
    expect(removals()).to.deep.equal([])
  })

  it('§1.2 a pair absent past both thresholds is removed and announced once, by name and row id', async () => {
    const { _id } = row('P9USDT')
    await syncs(24, without('P9USDT'))
    expect(stored(binance)).to.include('P9USDT')
    await syncs(1, without('P9USDT'))
    expect(stored(binance)).to.deep.equal(without('P9USDT').map((p) => p.pair))
    await syncs(2, without('P9USDT'))
    expect(removals()).to.deep.equal([
      {
        channel: 'updateexchangeInfo',
        msg: {
          exchange: binance,
          deletePairs: [_id],
          deletePairNames: ['P9USDT'],
        },
      },
    ])
  })

  it('§1.2 a day without syncs does not make a pair due', async () => {
    await syncs(1, short)
    clock += 3 * 24 * HOUR
    await syncs(10, short)
    expect(stored(binance)).to.have.length(10)
    await syncs(1, short)
    expect(stored(binance)).to.have.length(3)
  })

  it('§1.3 a pair that is listed again starts from zero', async () => {
    await syncs(20, without('P9USDT'))
    await syncs(1, full)
    await syncs(24, without('P9USDT'))
    expect(stored(binance)).to.include('P9USDT')
    await syncs(1, without('P9USDT'))
    expect(stored(binance)).to.not.include('P9USDT')
  })

  it('§1.4 a failed or empty answer neither counts nor resets', async () => {
    await syncs(2, short)
    const { missing } = row(lost[0])
    const before = { ...missing }
    await sync({ [binance]: { status: 'NOTOK', reason: 'down', data: [] } })
    await sync({ [binance]: [] })
    expect(row(lost[0]).missing).to.deep.equal(before)
    await syncs(1, short)
    expect(row(lost[0]).missing).to.deep.equal({ ...before, syncs: 3 })
  })

  it('§1.5, §1.6 a pair the exchange reports as ended goes at once, live and paper', async () => {
    ended.add(`P9USDT@${binance}`)
    await sync({ [binance]: short, [paperBinance]: short })
    expect(stored(binance)).to.have.length(9).and.not.include('P9USDT')
    expect(stored(paperBinance)).to.have.length(9).and.not.include('P9USDT')
    expect(announced()).to.deep.equal(['P9USDT'])
    expect(asked.every((a) => a.endsWith(`@${binance}`))).to.equal(true)
  })

  it('§1.5 Bybit spot only forgets a pair: it waits, and nobody is asked', async () => {
    const { bybit, paperBybit } = ExchangeEnum
    const gone = without('P9USDT')
    await sync({ [bybit]: full, [paperBybit]: full })
    ended.add(`P9USDT@${bybit}`)
    for (let i = 0; i < 24; i++)
      await sync({ [bybit]: gone, [paperBybit]: gone })
    expect(stored(bybit)).to.include('P9USDT')
    expect(stored(paperBybit)).to.include('P9USDT')
    expect(asked).to.deep.equal([])
    await sync({ [bybit]: gone, [paperBybit]: gone })
    expect(stored(bybit)).to.not.include('P9USDT')
    expect(stored(paperBybit)).to.not.include('P9USDT')
    expect(announced()).to.deep.equal(['P9USDT'])
  })

  it('§1.6 a paper copy waits like the real exchange', async () => {
    for (let i = 0; i < 24; i++) await sync({ [paperBinance]: short })
    expect(stored(paperBinance)).to.have.length(10)
    await sync({ [paperBinance]: short })
    expect(stored(paperBinance)).to.have.length(3)
    expect(stored(binance)).to.have.length(10)
  })

  it('§1.7 absent pairs are logged in one line with the counts', async () => {
    logged = []
    await syncs(1, full)
    expect(logged.filter((l) => l.includes('missing'))).to.deep.equal([])
    await syncs(1, short)
    const lines = logged.filter((l) => l.includes('missing'))
    expect(lines).to.have.length(1)
    expect(lines[0]).to.contain(
      `${binance} received 3, stored 10, missing 7, removed 0`,
    )
  })

  it('§1.8 asking about ended pairs stops when its time is used up', async () => {
    askMs = 10_000
    lost.forEach((p) => ended.add(`${p}@${binance}`))
    await syncs(1, short)
    expect(asked).to.have.length(3)
    expect(stored(binance)).to.have.length(7)
    // The others were not asked about: they wait, with their record.
    expect(rows.filter((r) => r.missing)).to.have.length(4)
  })

  it('§1.9 new pairs and changed rules are stored while others are absent', async () => {
    const changed = {
      ...short[0],
      baseAsset: { ...short[0].baseAsset, step: 0.5 },
    }
    await syncs(1, [changed, ...short.slice(1), info('NEWUSDT', 'NEW')])
    expect(row('P0USDT').baseAsset.step).to.equal(0.5)
    expect(stored(binance)).to.include('NEWUSDT').and.have.length(11)
  })
})
