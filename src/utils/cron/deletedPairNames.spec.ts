process.env.NODE_ENV = 'testing'

/**
 * The hourly pairs sync announces the pairs it removed by name as well as by
 * row id: the bots know pairs by name. Drives the real `updateExchangeInfo`
 * with a fake exchange feed and an in-memory `pairs` collection.
 *
 * Enforces specs/498 §1.3.
 */
import { describe, it, before, after } from 'mocha'
import { expect } from 'chai'
import sift from 'sift'
import { ExchangeEnum, StatusEnum } from '../../../types'
import { pairDb } from '../../db/dbInit'
import RedisClient from '../../db/redis'
import { updateExchangeInfo } from './exchange'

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

describe('pairs sync announces removed pairs by name (spec 498 §1.3)', () => {
  let rows: any[]
  const published: { channel: string; msg: any }[] = []
  const saved: Record<string, any> = {}

  before(() => {
    for (const k of ['readData', 'createData', 'updateData', 'deleteManyData'])
      saved[k] = (pairDb as any)[k]
    saved.redis = (RedisClient as any).getInstance
    ;(RedisClient as any).getInstance = async () => ({
      publish: (channel: string, msg: string) =>
        published.push({ channel, msg: JSON.parse(msg) }),
    })
    ;(pairDb as any).readData = async (filter: any) => ({
      status: StatusEnum.ok,
      reason: null,
      data: { result: rows.filter(sift(filter)) },
    })
    ;(pairDb as any).createData = async () => ({ status: StatusEnum.ok })
    ;(pairDb as any).updateData = async () => ({ status: StatusEnum.ok })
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
      deleteManyData: saved.deleteManyData,
    })
    ;(RedisClient as any).getInstance = saved.redis
  })

  it('sends the names beside the row ids', async () => {
    const btc = info('BTCUSDT', 'BTC')
    const eth = info('ETHUSDT', 'ETH')
    rows = [
      { _id: 'row-btc', exchange: ExchangeEnum.binance, ...btc },
      { _id: 'row-eth', exchange: ExchangeEnum.binance, ...eth },
      {
        _id: 'row-halted',
        exchange: ExchangeEnum.binance,
        ...info('HALTUSDT', 'HALT'),
      },
    ]
    const ec: any = {
      chooseExchangeFactory: (provider: ExchangeEnum) =>
        provider === ExchangeEnum.binance
          ? () => ({
              getAllExchangeInfo: async () => ({
                status: 'OK',
                data: [btc, eth],
              }),
            })
          : null,
    }
    await updateExchangeInfo(ec)
    const removal = published.filter((p) => p.msg.deletePairs)
    expect(removal).to.deep.equal([
      {
        channel: 'updateexchangeInfo',
        msg: {
          exchange: ExchangeEnum.binance,
          deletePairs: ['row-halted'],
          deletePairNames: ['HALTUSDT'],
        },
      },
    ])
  })
})
