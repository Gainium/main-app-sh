process.env.NODE_ENV = 'testing'

/**
 * Spec 286 §4.8: a Kraken Futures FILLED report of an order this worker placed
 * is traced when nothing else would show it (no route, or no fee). Everything
 * else logs nothing, and routing is unchanged.
 *
 * Run: `npm test` (mocha). No network or DB.
 */
import { describe, it, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import SharedStream from './sharedStream'
import logger from '../utils/logger'

const ID = 'D-TP-1'
const report = (o: Record<string, unknown> = {}) =>
  JSON.stringify({
    eventType: 'executionReport',
    newClientOrderId: ID,
    orderStatus: 'FILLED',
    uniqueMessageId: 'krakenfills{}',
    feePaid: '0.01',
    feeAsset: 'USD',
    ...o,
  })
const NO_FEE = { feePaid: undefined, feeAsset: undefined }

describe('Kraken fill trace', () => {
  let stream: any
  let lines: string[]
  let got: unknown[]
  const info = logger.info
  beforeEach(async () => {
    lines = []
    got = []
    ;(logger as any).info = (...m: unknown[]) => {
      if (m.join(' ').includes('KRAKEN-FILL-TRACE')) lines.push(m.join(' '))
    }
    const proto = SharedStream.prototype as any
    const init = proto.initRedis
    proto.initRedis = async () => undefined
    stream = new (SharedStream as any)()
    proto.initRedis = init
    stream.listeners.set('b', (m: unknown) => got.push(m))
    await stream.addOrder('b', ID)
  })
  afterEach(() => {
    ;(logger as any).info = info
  })

  it('a delivered report with its fee logs nothing', () => {
    stream.redisCb(report(), 'k')
    expect(got).to.have.length(1)
    expect(lines).to.deep.equal([])
  })

  it('a report that states no fee is traced and still delivered', () => {
    stream.redisCb(report(NO_FEE), 'k')
    expect(got).to.have.length(1)
    expect(lines).to.have.length(1)
    expect(lines[0]).to.contain(`${ID} routed, report states no fee`)
  })

  it('no route is traced, with and without a fee', () => {
    stream.ordersToBotMap.delete(ID)
    stream.redisCb(report(), 'k')
    stream.redisCb(report(NO_FEE), 'k')
    expect(got).to.have.length(0)
    expect(lines[0]).to.contain('no route, report states a fee')
    expect(lines[1]).to.contain('no route, report states no fee')
  })

  it("another worker's order, another venue and a partial fill log nothing", () => {
    stream.redisCb(report({ ...NO_FEE, newClientOrderId: 'other' }), 'k')
    stream.redisCb(report({ ...NO_FEE, uniqueMessageId: 'executionReport1' }), 'k')
    stream.redisCb(report({ ...NO_FEE, orderStatus: 'PARTIALLY_FILLED' }), 'k')
    expect(lines).to.deep.equal([])
  })

  it('forgets placed orders after the TTL', () => {
    const now = Date.now()
    stream.placedHere.clear()
    stream.notePlacedHere('old', now - 6 * 60_000)
    stream.notePlacedHere('new', now)
    expect([...stream.placedHere.keys()]).to.deep.equal(['new'])
  })
})
