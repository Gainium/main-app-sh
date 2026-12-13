process.env.NODE_ENV = 'testing'

/**
 * Spec 426 — getVenueRawBalance: the caller's own live Kraken spot connection
 * only, the five balance fields only, nothing from the connection itself.
 * Venues are fake exchange factories.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { ExchangeEnum, StatusEnum } from '../../../types'
import { getVenueRawBalance } from './venueRawBalance.handler'

const KEY = 'conn-key-AAAA'
const SECRET = 'conn-secret-BBBB'

const account = (uuid: string, provider = ExchangeEnum.kraken) =>
  ({ uuid, provider, name: uuid, key: KEY, secret: SECRET }) as any

const fakeEc = (answer: () => Promise<any>) => {
  const calls: any[][] = []
  const ec = {
    chooseExchangeFactory:
      () =>
      (...args: any[]) => {
        calls.push(args)
        return { getRawBalance: answer }
      },
  } as any
  return { ec, calls }
}

const venueRows = [
  {
    asset: 'USD',
    balance: '130',
    credit: '0',
    credit_used: '0',
    hold_trade: '30',
    // anything the venue adds must not pass through
    extra: 'x',
  },
  { asset: 'BTC', balance: '0.5', credit: '', hold_trade: '0.1' },
]

describe('spec 426 getVenueRawBalance', () => {
  it('§2.1 returns the raw rows of the caller’s own Kraken spot connection', async () => {
    const { ec, calls } = fakeEc(() =>
      Promise.resolve({ status: StatusEnum.ok, reason: null, data: venueRows }),
    )
    const res = await getVenueRawBalance(
      [account('other', ExchangeEnum.binance), account('mine')],
      'mine',
      false,
      ec,
    )
    expect(res.status).to.equal(StatusEnum.ok)
    expect(res.data).to.deep.equal([
      {
        asset: 'USD',
        balance: '130',
        credit: '0',
        credit_used: '0',
        hold_trade: '30',
        exchangeUUID: 'mine',
      },
      {
        asset: 'BTC',
        balance: '0.5',
        credit: '0',
        credit_used: '0',
        hold_trade: '0.1',
        exchangeUUID: 'mine',
      },
    ])
    expect(calls).to.have.length(1)
    // §2.4 the connection's credentials never reach the answer
    const out = JSON.stringify(res)
    expect(out).to.not.include(KEY)
    expect(out).to.not.include(SECRET)
  })

  it('§2.2 a uuid that is not one of the caller’s connections is not found, no venue call', async () => {
    const { ec, calls } = fakeEc(() => Promise.reject(new Error('called')))
    const res = await getVenueRawBalance(
      [account('mine')],
      'someone-else',
      false,
      ec,
    )
    expect(res).to.deep.equal({
      status: StatusEnum.notok,
      reason: 'Exchange not found',
      data: null,
    })
    expect(calls).to.have.length(0)
  })

  it('§2.3 non-Kraken-spot connections, paper providers and paper mode are refused', async () => {
    const { ec, calls } = fakeEc(() => Promise.reject(new Error('called')))
    for (const p of [
      ExchangeEnum.krakenUsdm,
      ExchangeEnum.krakenCoinm,
      ExchangeEnum.binance,
      ExchangeEnum.paperBinance,
    ]) {
      const res = await getVenueRawBalance([account('a', p)], 'a', false, ec)
      expect(res.status, p).to.equal(StatusEnum.notok)
      expect(res.data).to.equal(null)
    }
    const paper = await getVenueRawBalance([account('a')], 'a', true, ec)
    expect(paper.status).to.equal(StatusEnum.notok)
    expect(calls).to.have.length(0)
  })

  it('§2.5 a venue NOTOK or throw is a NOTOK with the reason, never an empty list', async () => {
    const notok = fakeEc(() =>
      Promise.resolve({
        status: StatusEnum.notok,
        reason: 'EAPI:Invalid nonce',
        data: [],
      }),
    )
    const a = await getVenueRawBalance([account('m')], 'm', false, notok.ec)
    expect(a.status).to.equal(StatusEnum.notok)
    expect(a.reason).to.include('EAPI:Invalid nonce')
    expect(a.data).to.equal(null)
    const threw = fakeEc(() => Promise.reject(new Error('socket hang up')))
    const b = await getVenueRawBalance([account('m')], 'm', false, threw.ec)
    expect(b.status).to.equal(StatusEnum.notok)
    expect(b.reason).to.include('socket hang up')
  })
})
