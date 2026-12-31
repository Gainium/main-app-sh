/**
 * Spec `534`: reading an account's older trades one 7-day window at a time.
 * The walk itself is also covered by main-app `tests/repriceBinanceFillWindows.ts`.
 *
 * Run: npx mocha -r ts-node/register src/bot/dca/fillWindows.spec.ts
 */
import { describe, it, afterEach } from 'mocha'
import { expect } from 'chai'
import sinon from 'sinon'
import { StatusEnum, type AccountFill } from '../../../types'
import {
  FILL_WINDOW_TTL_MS,
  FillWindowCache,
  olderWindowsEnd,
  readOfWindow,
  walkFillWindows,
  WEEK_MS,
} from './fillWindows'

const NOW = Date.parse('2026-12-30T09:51:19Z')
const HOUR = 3_600_000
const sale = (timestamp: number) =>
  ({
    fillId: `${timestamp}`,
    orderId: '1',
    clientOrderId: '',
    symbol: 'XYZUSDT',
    side: 'SELL',
    price: '2',
    quantity: '1',
    timestamp,
  }) as unknown as AccountFill

describe('spec 534: older fill windows', () => {
  afterEach(() => sinon.restore())

  it('§2.5 only a list said to be whole is usable without a reason', () => {
    const ok = { status: StatusEnum.ok, data: [], reason: null } as any
    expect(readOfWindow({ ...ok, cut: false })).to.deep.equal({ fills: [] })
    expect(readOfWindow({ ...ok, cut: true }).cut).to.match(/cut short/)
    expect(readOfWindow(ok).cut).to.match(/does not say/)
    expect(readOfWindow(undefined)).to.deep.equal({
      reason: 'read failed: no answer',
    })
    expect(
      readOfWindow({ status: StatusEnum.notok, data: null, reason: 'x' } as any)
        .reason,
    ).to.equal('read failed: x')
  })

  it('§2.1/§2.4 the older windows start on the hour and overlap the last 7 days', () => {
    const end = olderWindowsEnd(NOW)
    expect(end % HOUR).to.equal(0)
    expect(end - (NOW - WEEK_MS)).to.be.within(HOUR, 2 * HOUR)
    expect(olderWindowsEnd(NOW + 60_000)).to.equal(end)
  })

  it('§2.4 a whole window is kept for a while, a failed one is not', async () => {
    const clock = sinon.useFakeTimers(NOW)
    const cache = new FillWindowCache()
    let reads = 0
    const good = async () => (reads++, { fills: [] })
    const bad = async () => (reads++, { reason: 'x' })
    await cache.read('bad', bad)
    await cache.read('bad', bad)
    expect(reads).to.equal(2)
    await cache.read('good', good)
    await cache.read('good', good)
    expect(reads).to.equal(3)
    await cache.read('other', good)
    expect(reads).to.equal(4)
    clock.tick(FILL_WINDOW_TTL_MS)
    await cache.read('good', good)
    expect(reads).to.equal(5)
  })

  const base = {
    anchorMs: NOW,
    createTimeMs: 0,
    nowMs: NOW,
    symbol: 'XYZUSDT',
    closeSide: 'SELL' as const,
    dealQty: 2,
    readWindow: async () => ({ fills: [] as AccountFill[] }),
  }

  it('§2.1 looks no further back than told', async () => {
    const r = await walkFillWindows({ ...base, historyMs: 3 * WEEK_MS })
    expect(r.windows).to.have.length(3)
    expect(r.evidence).to.equal(undefined)
  })

  it('§2.1 trades already read count towards the deal', async () => {
    const window = { start: NOW, end: NOW + WEEK_MS }
    const r = await walkFillWindows({
      ...base,
      seed: { fills: [sale(NOW + 1)], window },
      readWindow: async () => ({ fills: [sale(NOW - 1)] }),
    })
    expect(r.evidence?.qty).to.equal(2)
    expect(r.windows[0]).to.equal(window)
    expect(r.windows).to.have.length(2)
  })

  it('§2.2 a reason to stop ends the walk without a price', async () => {
    const r = await walkFillWindows({
      ...base,
      price: async () => ({ stop: 'another tool' }),
    })
    expect(r.reason).to.equal('another tool')
    expect(r.evidence).to.equal(undefined)
    expect(r.windows).to.have.length(1)
  })
})
