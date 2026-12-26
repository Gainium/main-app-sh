/**
 * Spec 499: what one indicator service publishes while its pair is missing.
 * The real `InternalIndicator`, with its candle source and Redis stubbed.
 */
process.env.NODE_ENV = 'testing'

import { expect } from 'chai'
import { afterEach, describe, it } from 'mocha'
import InternalIndicator from './service'
import {
  ExchangeEnum,
  ExchangeIntervals,
  IndicatorCreationConfig,
  IndicatorEnum,
  MAEnum,
  StatusEnum,
} from '../../types'

const P = 60_000
// In the future, so the re-armed probe timer never fires within a test.
const T0 = Math.floor(Date.now() / P) * P + 100 * P
type Candle = { open: string; high: string; low: string; close: string }
const flat = (price: number): Candle & { volume: string } => ({
  open: `${price}`,
  high: `${price}`,
  low: `${price}`,
  close: `${price}`,
  volume: '1',
})

const made: any[] = []
const build = (
  exchange: ExchangeEnum,
  extra: Partial<IndicatorCreationConfig> = {},
) => {
  const s = new InternalIndicator({
    indicatorConfig: {
      type: IndicatorEnum.ma,
      maType: MAEnum.sma,
      interval: 1,
    } as any,
    interval: ExchangeIntervals.oneM,
    symbol: 'AAAUSDT',
    exchange,
    ...extra,
  }) as any
  clearTimeout(s.timer)
  made.push(s)
  const published: { time: number; price: number }[] = []
  s.publishToRedis = (_: string, m: any) =>
    published.push({ time: m.data[m.data.length - 1].time, price: m.price })
  s.connectCandle = () => undefined
  /** What the exchange answers; empty = "no candle for that time". */
  const candles = new Map<number, any>()
  s.asked = 0
  s.getCandles = async (from: number) => {
    s.asked++
    const c = candles.get(from)
    return { status: StatusEnum.ok, reason: null, data: c ? [c] : [] }
  }
  return { s, published, candles }
}
/** One candle served live, then `start` stands at the next one. */
const running = async (
  exchange = ExchangeEnum.binance,
  extra: Partial<IndicatorCreationConfig> = {},
) => {
  const b = build(exchange, extra)
  b.s.start = T0
  await b.s.updateCandle(b.s.id, { start: T0, ...flat(100) }, true)
  b.published.length = 0
  return b
}
const settle = () => new Promise((r) => setTimeout(r, 5))
const probe = async (s: any, start: number) => {
  await s.checkCandle(s.id, start)
  await settle()
}

describe('indicator service on a removed pair (spec 499)', () => {
  afterEach(() => {
    for (const s of made.splice(0)) {
      clearTimeout(s.checkCandleTimer)
    }
  })

  it('§1.9 a listed pair without trades is still served its last candle', async () => {
    const { s, published } = await running()
    await probe(s, T0 + P)
    expect(published).to.deep.equal([{ time: T0 + P, price: 100 }])
  })

  it('§1.1 §1.5 a missed candle publishes nothing and probing goes on', async () => {
    const { s, published } = await running()
    s.setPairMissing(T0 + P + 1)
    for (let i = 1; i <= 3; i++) {
      await probe(s, T0 + i * P)
    }
    expect(published).to.deep.equal([])
    expect(s.asked).to.equal(3)
    expect(s.checkCandleTimer).to.not.equal(null)
    expect(s.closed).to.equal(false)
    expect(s.start).to.equal(T0 + 4 * P)
  })

  it('§1.1 an empty stream candle publishes nothing', async () => {
    for (const missing of [false, true]) {
      const { s, published } = build(ExchangeEnum.kucoin)
      s.start = T0
      s.lastCandle = flat(100)
      if (missing) {
        s.setPairMissing(T0 + 10 * P)
      }
      // Zero accumulator: the service asks for the candle and gets nothing.
      await s.updateCandle(s.id, { start: T0 + P, ...flat(101) })
      await settle()
      expect(published.length, `missing=${missing}`).to.equal(missing ? 0 : 1)
    }
  })

  it('§1.1 §1.7 the fill at load publishes nothing', async () => {
    for (const missing of [false, true]) {
      const { s, published } = build(
        ExchangeEnum.binance,
        missing ? { pairMissingSince: Date.now() - 3 * P } : {},
      )
      const last = Math.floor(Date.now() / P) * P - 5 * P
      s.getCandlesFromExchange = async () => ({
        status: StatusEnum.ok,
        reason: null,
        data: [{ time: last, ...flat(100) }],
      })
      await s.loadData()
      expect(published.length > 0, `missing=${missing}`).to.equal(!missing)
      expect(s.start).to.be.greaterThan(last + 2 * P)
    }
  })

  it('§1.2 the candle in progress at the removal is published and does not end it', async () => {
    const { s, published } = await running()
    s.setPairMissing(T0 + P + P / 2)
    await s.updateCandle(s.id, { start: T0 + P, ...flat(90) })
    expect(published).to.deep.equal([{ time: T0 + P, price: 90 }])
    await probe(s, T0 + 2 * P)
    expect(published.length).to.equal(1)
  })

  it('§1.3 a candle opened after the removal resumes, closed-candle stream', async () => {
    const { s, published } = await running()
    s.setPairMissing(T0 + P + 1)
    await probe(s, T0 + P)
    await probe(s, T0 + 2 * P)
    await s.updateCandle(s.id, { start: T0 + 9 * P, ...flat(120) })
    expect(published).to.deep.equal([{ time: T0 + 9 * P, price: 120 }])
    // Back to normal: a quiet candle is served again.
    await probe(s, T0 + 10 * P)
    expect(published.length).to.equal(2)
  })

  it('§1.3 a candle opened after the removal resumes, ticking stream', async () => {
    const { s, published } = await running(ExchangeEnum.kucoin)
    s.setPairMissing(T0 + P + 1)
    await probe(s, T0 + P)
    // Next period, inside the probe's grace window: no gap in `start`.
    await s.updateCandle(s.id, { start: T0 + 3 * P, ...flat(120) })
    expect(published, 'the carried candle').to.deep.equal([])
    await s.updateCandle(s.id, { start: T0 + 3 * P, ...flat(125) })
    await s.updateCandle(s.id, { start: T0 + 4 * P, ...flat(130) })
    expect(published).to.deep.equal([{ time: T0 + 3 * P, price: 125 }])
  })

  it('§1.3 a candle found by the probe resumes', async () => {
    const { s, published, candles } = await running()
    s.setPairMissing(T0 + P + 1)
    await probe(s, T0 + P)
    candles.set(T0 + 2 * P, { time: T0 + 2 * P, ...flat(110) })
    await probe(s, T0 + 2 * P)
    await probe(s, T0 + 3 * P)
    expect(published).to.deep.equal([
      { time: T0 + 2 * P, price: 110 },
      { time: T0 + 3 * P, price: 110 },
    ])
  })

  it('§1.4 the row found again resumes the last candle', async () => {
    const { s, published } = await running()
    s.setPairMissing(T0 + P + 1)
    await probe(s, T0 + P)
    s.setPairMissing(null)
    await probe(s, T0 + 2 * P)
    expect(published).to.deep.equal([{ time: T0 + 2 * P, price: 100 }])
  })
})
