process.env.NODE_ENV = 'testing'

/**
 * Which requests carry our builder code on a builder-fee venue (Hyperliquid),
 * and which broker-code row it is read from. A connection that approved the
 * builder fee (`shouldCheckAffiliate`) sends the code on order placement and
 * fee reads; any other connection of the venue sends none. Every other venue
 * (paper twins included) sends its own broker code, if it has one, whatever
 * the flag.
 *
 * Run: `npm test` (mocha). No network: the real `apiCall` is driven off the
 * prototype against a recording transport, and broker codes are stubbed.
 */
import { describe, it, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import sinon from 'sinon'
import axios from 'axios'
import Exchange from './exchange'
import { brokerCodesDb } from '../db/dbInit'
import { ExchangeEnum, StatusEnum } from '../../types'

const BUILDER = '0x00000000000000000000000000000000000000b1'
const CODES: Record<string, string> = {
  [ExchangeEnum.hyperliquid]: BUILDER,
  [ExchangeEnum.binance]: 'binance-broker',
}

type Read = { exchange: string; zone?: string }

async function codeSent(
  exchange: ExchangeEnum,
  shouldCheckAffiliate: boolean,
  endpoint = 'order',
  method: 'post' | 'get' = 'post',
): Promise<string | undefined> {
  const adapter = axios.defaults.adapter
  let headers: Record<string, string> | undefined
  axios.defaults.adapter = async (config: any) => {
    headers = { ...config.headers }
    return {
      data: { status: 'OK', data: [], reason: null },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    }
  }
  const ex: any = Object.create((Exchange as any).prototype)
  Object.assign(ex, {
    exchange,
    shouldCheckAffiliate,
    bybitHost: null,
    key: 'k',
    secret: 's',
    brokerCodes: new Map(),
    hasPendingCredentials: () => false,
    startProfilerTime: (t: unknown) => t,
    endProfilerTime: (t: unknown) => t,
  })
  Object.defineProperty(ex, 'accountRef', { value: 'acct' })
  try {
    await ex.apiCall(
      { endpoint, method, body: {}, isPrivate: true },
      {} as never,
    )
  } finally {
    axios.defaults.adapter = adapter
  }
  return headers?.code
}

describe('builder code on builder-fee venues', () => {
  let sandbox: sinon.SinonSandbox
  let reads: Read[]
  beforeEach(() => {
    sandbox = sinon.createSandbox()
    reads = []
    sandbox.stub(brokerCodesDb, 'readData').callsFake((async (q: Read) => {
      reads.push({ ...q })
      const code = CODES[q.exchange]
      return {
        status: StatusEnum.ok,
        data: { result: code ? { code } : null },
        reason: null,
      }
    }) as never)
  })
  afterEach(() => sandbox.restore())

  for (const exchange of [
    ExchangeEnum.hyperliquid,
    ExchangeEnum.hyperliquidLinear,
  ]) {
    it(`${exchange}: an approved connection's orders and fee reads carry the venue's builder code`, async () => {
      expect(await codeSent(exchange, true)).to.equal(BUILDER)
      expect(await codeSent(exchange, true, 'orders/openBatch')).to.equal(
        BUILDER,
      )
      expect(await codeSent(exchange, true, 'fees', 'get')).to.equal(BUILDER)
      expect(reads.map((r) => r.exchange)).to.deep.equal([
        ExchangeEnum.hyperliquid,
        ExchangeEnum.hyperliquid,
        ExchangeEnum.hyperliquid,
      ])
    })

    it(`${exchange}: any other connection carries no code and reads none`, async () => {
      expect(await codeSent(exchange, false)).to.equal('')
      expect(await codeSent(exchange, true, 'balance', 'get')).to.equal('')
      expect(reads).to.deep.equal([])
    })
  }

  it('paper twins are not builder venues: own row, none found, empty code', async () => {
    for (const exchange of [
      ExchangeEnum.paperHyperliquid,
      ExchangeEnum.paperHyperliquidLinear,
    ]) {
      expect(await codeSent(exchange, true)).to.equal('')
      expect(await codeSent(exchange, false)).to.equal('')
    }
    expect(reads.map((r) => r.exchange)).to.deep.equal([
      ExchangeEnum.paperHyperliquid,
      ExchangeEnum.paperHyperliquid,
      ExchangeEnum.paperHyperliquidLinear,
      ExchangeEnum.paperHyperliquidLinear,
    ])
  })

  it('other venues send their broker code whatever the flag', async () => {
    expect(await codeSent(ExchangeEnum.binance, false)).to.equal(
      'binance-broker',
    )
    expect(await codeSent(ExchangeEnum.binance, true)).to.equal(
      'binance-broker',
    )
  })
})
