process.env.NODE_ENV = 'testing'

/**
 * Spec 487 — getVenueAccount: the caller's own live Bybit connection only,
 * named venue figures only, nothing from the connection itself.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { ExchangeEnum, StatusEnum } from '../../../types'
import Exchange from '../../exchange/exchange'
import { getVenueAccount } from './venueAccount.handler'

const KEY = 'conn-key-AAAA'
const SECRET = 'conn-secret-BBBB'

const account = (uuid: string, provider = ExchangeEnum.bybit) =>
  ({ uuid, provider, name: uuid, key: KEY, secret: SECRET }) as any

const fakeEc = (answer: (...a: any[]) => Promise<any>) => {
  const asked: any[][] = []
  const ec = {
    chooseExchangeFactory: () => () => ({
      getVenueAccount: (...a: any[]) => {
        asked.push(a)
        return answer(...a)
      },
    }),
  } as any
  return { ec, asked }
}

const venue = {
  time: 1,
  marginMode: 'REGULAR_MARGIN',
  unifiedMarginStatus: 5,
  totalAvailableBalance: '7.5',
  usdt: {
    walletBalance: '554.1',
    equity: '-12.25',
    unrealisedPnl: '-566.35',
    spotBorrow: '0',
    locked: null,
  },
  spotLimit: {
    symbol: 'CAKEUSDT',
    side: 'Buy',
    spotMaxTradeAmount: '3.2',
    maxTradeAmount: '3.3',
  },
  positions: [
    {
      symbol: 'AAAUSDT',
      settleCoin: 'USDT',
      side: 'Buy',
      size: '3',
      positionIdx: 0,
      positionStatus: 'Normal',
      avgPrice: '100',
      positionValue: '300',
      markPrice: '90',
      liqPrice: null,
      leverage: '10',
      unrealisedPnl: '-30',
      createdTime: '1',
      updatedTime: '2',
    },
  ],
}
const ok = (data: unknown) => async () => ({
  status: StatusEnum.ok,
  reason: null,
  data,
})
const input = { exchangeUUID: 'mine', symbol: 'CAKEUSDT', side: 'Buy' }

describe('spec 487 getVenueAccount', () => {
  for (const provider of [
    ExchangeEnum.bybit,
    ExchangeEnum.bybitUsdm,
    ExchangeEnum.bybitCoinm,
  ]) {
    it(`§2.1 returns the venue figures for the caller's own ${provider}`, async () => {
      const { ec, asked } = fakeEc(
        ok({
          ...venue,
          extra: 'x',
          usdt: { ...venue.usdt, extra: 'x' },
          spotLimit: { ...venue.spotLimit, extra: 'x' },
          positions: [{ ...venue.positions[0], extra: 'x' }],
        }),
      )
      const res = await getVenueAccount(
        [account('other', ExchangeEnum.binance), account('mine', provider)],
        input,
        false,
        ec,
      )
      expect(res).to.deep.equal({
        status: StatusEnum.ok,
        reason: null,
        data: { ...venue, exchangeUUID: 'mine' },
      })
      expect(asked).to.deep.equal([['CAKEUSDT', 'Buy']])
      expect(JSON.stringify(res)).to.not.match(/conn-(key|secret)/)
    })
  }

  it('§2.1 a missing figure stays null, never zero', async () => {
    const { ec } = fakeEc(ok({ ...venue, usdt: null, marginMode: undefined }))
    const res = await getVenueAccount([account('mine')], input, false, ec)
    expect(res.data?.usdt).to.equal(null)
    expect(res.data?.marginMode).to.equal(null)
  })

  it('§2.2 another uuid is not found, without a venue call', async () => {
    const { ec, asked } = fakeEc(ok(venue))
    const res = await getVenueAccount([account('other')], input, false, ec)
    expect(res.status).to.equal(StatusEnum.notok)
    expect(res.reason).to.equal('Exchange not found')
    expect(asked).to.have.length(0)
  })

  for (const [provider, paper] of [
    [ExchangeEnum.kraken, false],
    [ExchangeEnum.binance, false],
    [ExchangeEnum.paperBybit, false],
    [ExchangeEnum.bybit, true],
  ] as const) {
    it(`§2.3 refuses ${provider} (paper mode ${paper}) without a venue call`, async () => {
      const { ec, asked } = fakeEc(ok(venue))
      const res = await getVenueAccount(
        [account('mine', provider)],
        input,
        paper,
        ec,
      )
      expect(res.status).to.equal(StatusEnum.notok)
      expect(res.data).to.equal(null)
      expect(asked).to.have.length(0)
    })
  }

  for (const [name, answer, reason] of [
    [
      'a venue NOTOK',
      async () => ({
        status: StatusEnum.notok,
        reason: 'getWalletBalance: Permission denied',
        data: null,
      }),
      /Permission denied/,
    ],
    ['an answer without positions', ok({ time: 1 }), /NOTOK/],
    [
      'a throw',
      async () => {
        throw new Error('socket hang up')
      },
      /socket hang up/,
    ],
  ] as const) {
    it(`§2.5 ${name} answers NOTOK with the reason`, async () => {
      const { ec } = fakeEc(answer as any)
      const res = await getVenueAccount([account('mine')], input, false, ec)
      expect(res.status).to.equal(StatusEnum.notok)
      expect(res.data).to.equal(null)
      expect(res.reason).to.match(reason)
      expect(JSON.stringify(res)).to.not.match(/conn-(key|secret)/)
    })
  }

  it('transport: asks the connector for venueAccount with symbol and side', async () => {
    const ex = Object.create(Exchange.prototype) as any
    let request: any
    ex.getEmptyTimeProfile = () => ({})
    ex.saveTimeProfile = () => undefined
    ex.handleError = () => (e: unknown) => {
      throw e
    }
    ex.apiCall = async (r: any) => {
      request = r
      return { data: { status: StatusEnum.ok, data: venue }, timeProfile: {} }
    }
    const res = await ex.getVenueAccount('CAKEUSDT', 'Buy')
    expect(res.data).to.equal(venue)
    expect(request).to.deep.equal({
      endpoint: 'venueAccount',
      method: 'get',
      isPrivate: true,
      params: { symbol: 'CAKEUSDT', side: 'Buy' },
    })
  })
})
