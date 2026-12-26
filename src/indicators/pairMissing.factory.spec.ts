/**
 * Spec 499: which indicator services are told that their pair is gone.
 * The real `InternalIndicatorsFactory`, with an in-memory `pairs` collection
 * and a fake worker that answers like the real one.
 */
process.env.NODE_ENV = 'testing'

import { EventEmitter } from 'events'
import { expect } from 'chai'
import { after, before, beforeEach, describe, it } from 'mocha'
import sift from 'sift'
import InternalIndicatorsFactory from './index'
import { pairDb } from '../db/dbInit'
import {
  ExchangeEnum,
  ExchangeIntervals,
  IndicatorEnum,
  MAEnum,
  StatusEnum,
} from '../../types'

class FakeWorker extends EventEmitter {
  sent: any[] = []
  constructor(public threadId: number) {
    super()
  }
  postMessage(m: any) {
    this.sent.push(m)
    if (m.response) {
      setImmediate(() =>
        this.emit('message', { response: m.response, data: { id: m.id } }),
      )
    }
  }
}

const row = (pair: string, exchange: ExchangeEnum, extra = {}) => ({
  _id: `id-${pair}-${exchange}`,
  pair,
  exchange,
  code: pair,
  ...extra,
})

describe('indicator services of removed pairs (spec 499)', () => {
  const { binance, okx, paperBinance } = ExchangeEnum
  let readData: unknown
  let rows: any[]
  let readFails: boolean
  let worker: FakeWorker
  let f: any

  const subscribe = async (symbol: string, exchange: ExchangeEnum) =>
    f.subscribe(
      { type: IndicatorEnum.ma, maType: MAEnum.sma, interval: 2 } as any,
      exchange,
      symbol,
      ExchangeIntervals.oneM,
    )
  const drop = (pair: string, exchange: ExchangeEnum) => {
    rows = rows.filter((r) => !(r.pair === pair && r.exchange === exchange))
  }
  /** The flag messages sent, as [pair, exchange, missing]. */
  const flags = () =>
    worker.sent
      .filter((m) => m.event === 'setPairMissing')
      .map((m) => {
        const { symbol, exchange } = f.indicators.get(m.id).config
        return [symbol, exchange, m.payload[0] !== null]
      })

  before(() => {
    // Read here, not above: another spec's root hook may have replaced it.
    readData = (pairDb as any).readData
    ;(pairDb as any).readData = async (filter: any) =>
      readFails
        ? { status: StatusEnum.notok, reason: 'down', data: null }
        : {
            status: StatusEnum.ok,
            reason: null,
            data: { result: rows.filter(sift(filter)) },
          }
  })
  after(() => {
    ;(pairDb as any).readData = readData
  })
  beforeEach(async () => {
    readFails = false
    rows = [
      row('AAAUSDT', binance),
      row('BBBUSDT', binance),
      row('AAAUSDT', okx, { source: 'my' }),
      row('CCCUSDT', okx),
    ]
    worker = new FakeWorker(1)
    f = new (InternalIndicatorsFactory as any)({ getInstance: () => null })
    f.getWorkerForNewIndicator = async () => worker
    f.workers = [{ id: 1, worker, indicators: 0 }]
    f.changeWorkerIndicators = async () => undefined
    for (const [p, e] of [
      ['AAAUSDT', binance],
      ['BBBUSDT', binance],
      ['AAAUSDT', okx],
      ['CCCUSDT', okx],
    ] as [string, ExchangeEnum][]) {
      expect((await subscribe(p, e)).message, `${p} ${e}`).to.equal(undefined)
    }
  })

  it('§1.1 §1.5 §1.6 flags only the pair without a row and closes nothing', async () => {
    drop('AAAUSDT', binance)
    expect(await f.flagMissingPairs(binance)).to.equal(1)
    expect(flags()).to.deep.equal([['AAAUSDT', binance, true]])
    expect(f.indicators.size).to.equal(4)
    expect(worker.sent.some((m) => m.event === 'deleteIndicator')).to.equal(
      false,
    )
  })

  it('§1.6 a pair the exchange still has from its regional list is untouched', async () => {
    drop('CCCUSDT', okx)
    await f.flagMissingPairs(okx)
    expect(flags()).to.deep.equal([['CCCUSDT', okx, true]])
  })

  it('§1.6 a failed read or an exchange without rows changes nothing', async () => {
    readFails = true
    expect(await f.flagMissingPairs(binance)).to.equal(0)
    readFails = false
    rows = rows.filter((r) => r.exchange !== binance)
    expect(await f.flagMissingPairs(binance)).to.equal(0)
    expect(flags()).to.deep.equal([])
  })

  it('§1.8 a new subscription is refused at once, also for paper', async () => {
    drop('AAAUSDT', binance)
    await f.flagMissingPairs(binance)
    for (const e of [binance, paperBinance]) {
      expect((await subscribe('AAAUSDT', e)).message).to.contain('not found')
    }
    expect((await subscribe('BBBUSDT', binance)).message).to.equal(undefined)
  })

  it('§1.4 the next removal message clears a pair that has its row again', async () => {
    drop('AAAUSDT', binance)
    await f.flagMissingPairs(binance)
    rows.push(row('AAAUSDT', binance))
    drop('BBBUSDT', binance)
    await f.flagMissingPairs(binance)
    expect(flags().slice(1)).to.have.deep.members([
      ['AAAUSDT', binance, false],
      ['BBBUSDT', binance, true],
    ])
  })

  it('§1.4 reloading the pairs clears a pair that has its row again', async () => {
    drop('AAAUSDT', binance)
    await f.flagMissingPairs(binance)
    rows.push(row('AAAUSDT', binance))
    f.pairs.clear() // what the cache expiry does
    await subscribe('BBBUSDT', binance)
    expect(flags().slice(1)).to.deep.equal([['AAAUSDT', binance, false]])
    expect((await subscribe('AAAUSDT', binance)).message).to.equal(undefined)
  })

  it('an expired pairs cache still reloads after a removal', async () => {
    f.pairs.clear()
    drop('AAAUSDT', binance)
    await f.flagMissingPairs(binance)
    expect((await subscribe('CCCUSDT', okx)).message).to.equal(undefined)
  })

  it('§1.7 a rebuilt worker gets the state back', async () => {
    drop('AAAUSDT', binance)
    await f.flagMissingPairs(binance)
    const old = worker
    f.workers = [{ id: 1, worker: old, indicators: 4 }]
    worker = new FakeWorker(2)
    f.getWorkerForNewIndicator = async () => {
      f.workers = [{ id: 2, worker, indicators: 1 }]
      return worker
    }
    await f.handleWorkerTerminate(1)
    const since = worker.sent
      .filter((m) => m.event === 'createIndicator')
      .map((m) => [
        m.payload.symbol,
        m.payload.exchange,
        !!m.payload.pairMissingSince,
      ])
    expect(since).to.have.deep.members([
      ['AAAUSDT', binance, true],
      ['BBBUSDT', binance, false],
      ['AAAUSDT', okx, false],
      ['CCCUSDT', okx, false],
    ])
  })
})
