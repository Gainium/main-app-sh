process.env.NODE_ENV = 'testing'

/**
 * #2043 — `profitToday` computed at read time (src/bot/profitToday.ts). No
 * database: the aggregate sources are recording fakes.
 */
import { describe, it, beforeEach } from 'mocha'
import { expect } from 'chai'
import { StatusEnum } from '../../types'
import {
  fillProfitToday,
  realisedAfter,
  resetProfitTodayMemo,
  startOfToday,
  sumLegsProfitToday,
  type RealisedSources,
} from './profitToday'

const ok = (rows: object[]) => ({
  status: StatusEnum.ok,
  data: { result: rows },
})
const NOW = Date.UTC(2026, 10, 28, 15, 30)

const fakeSources = (
  rows: { dca?: object[]; combo?: object[]; grid?: object[] },
  calls: { src: string; pipeline: object[] }[] = [],
  fail = false,
): RealisedSources => {
  const mk = (src: 'dca' | 'combo' | 'grid') => async (pipeline: object[]) => {
    calls.push({ src, pipeline })
    return fail
      ? { status: StatusEnum.notok, reason: 'x' }
      : ok(rows[src] ?? [])
  }
  return { dca: mk('dca'), combo: mk('combo'), grid: mk('grid') }
}

describe('#2043 profitToday — computed when read', () => {
  beforeEach(() => resetProfitTodayMemo())

  it('startOfToday: midnight in the user timezone; unknown zone → UTC', () => {
    expect(startOfToday('UTC', NOW)).to.equal(Date.UTC(2026, 10, 28))
    // 15:30 UTC is 00:30 on the 29th in Tokyo
    expect(startOfToday('Asia/Tokyo', NOW)).to.equal(Date.UTC(2026, 10, 28, 15))
    expect(startOfToday('Not/AZone', NOW)).to.equal(Date.UTC(2026, 10, 28))
    expect(startOfToday(undefined, NOW)).to.equal(Date.UTC(2026, 10, 28))
  })

  it('realisedAfter: closed deals since `after` from DCA and Combo, grid from transactions, summed per bot', async () => {
    const calls: { src: string; pipeline: object[] }[] = []
    const r = await realisedAfter(
      'u1',
      ['a', 'b'],
      ['g'],
      1000,
      fakeSources(
        {
          dca: [{ _id: 'a', usd: 5, native: 5 }],
          combo: [
            { _id: 'a', usd: 1.5, native: 1.5 },
            { _id: 'b', usd: -2, native: -0.001 },
          ],
          grid: [{ _id: 'g', usd: 3, native: 0.0001 }],
        },
        calls,
      ),
    )
    expect(r.failed).to.equal(false)
    expect([...r.byBot.entries()]).to.deep.equal([
      ['a', { usd: 6.5, native: 6.5 }],
      ['b', { usd: -2, native: -0.001 }],
      ['g', { usd: 3, native: 0.0001 }],
    ])
    const dealMatch = (calls[0].pipeline[0] as { $match: object }).$match
    expect(dealMatch).to.deep.equal({
      botId: { $in: ['a', 'b'] },
      status: 'closed',
      updateTime: { $gt: 1000 },
      userId: 'u1',
    })
    const gridMatch = (calls[2].pipeline[0] as { $match: object }).$match
    expect(gridMatch).to.deep.equal({
      botId: { $in: ['g'] },
      updateTime: { $gt: 1000 },
      userId: 'u1',
    })
  })

  it('fillProfitToday: sets the computed figure on each bot (a bot with nothing today → 0)', async () => {
    const docs: { _id: string; profitToday?: unknown }[] = [
      {
        _id: 'a',
        profitToday: { totalToday: 0, totalTodayUsd: 0, start: 0, end: 0 },
      },
      { _id: 'b' },
    ]
    await fillProfitToday('u1', docs, 'deal', {
      now: () => NOW,
      timezone: async () => 'UTC',
      src: fakeSources({ dca: [{ _id: 'a', usd: 12.34, native: 12.34 }] }),
    })
    expect(docs[0].profitToday).to.deep.equal({
      start: Date.UTC(2026, 10, 28),
      end: NOW,
      totalToday: 12.34,
      totalTodayUsd: 12.34,
    })
    expect(docs[1].profitToday).to.deep.include({ totalTodayUsd: 0 })
  })

  it('fillProfitToday: one read per bot per minute; a new day or an expired entry reads again', async () => {
    const calls: { src: string; pipeline: object[] }[] = []
    let now = NOW
    const deps = {
      now: () => now,
      timezone: async () => 'UTC',
      src: fakeSources({ grid: [{ _id: 'g', usd: 1, native: 1 }] }, calls),
    }
    await fillProfitToday('u1', [{ _id: 'g' }], 'grid', deps)
    await fillProfitToday('u1', [{ _id: 'g' }], 'grid', deps)
    expect(calls).to.have.length(1)
    now += 61_000
    await fillProfitToday('u1', [{ _id: 'g' }], 'grid', deps)
    expect(calls).to.have.length(2)
  })

  it('fillProfitToday: a failed read keeps the stored values and does not throw', async () => {
    const stored = { totalToday: 0, totalTodayUsd: 0, start: 0, end: 0 }
    const docs = [{ _id: 'a', profitToday: stored }]
    await fillProfitToday('u1', docs, 'deal', {
      now: () => NOW,
      timezone: async () => 'UTC',
      src: fakeSources({}, [], true),
    })
    expect(docs[0].profitToday).to.equal(stored)
  })

  it('sumLegsProfitToday: a hedge wrapper is the sum of its legs', () => {
    expect(
      sumLegsProfitToday([
        { profitToday: { start: 1, end: 5, totalToday: 2, totalTodayUsd: 2 } },
        {
          profitToday: {
            start: 1,
            end: 6,
            totalToday: -0.5,
            totalTodayUsd: -0.5,
          },
        },
      ]),
    ).to.deep.equal({ start: 1, end: 6, totalToday: 1.5, totalTodayUsd: 1.5 })
    expect(sumLegsProfitToday([{}])).to.equal(null)
  })
})
