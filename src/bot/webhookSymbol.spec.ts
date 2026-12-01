process.env.NODE_ENV = 'testing'

/**
 * TradingView perpetual tickers (`BTCUSDT.P`) in webhook signals resolve to the
 * futures bot's own perpetual, and never to a dated contract or on spot.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import createDCABotHelper from './dcaHelper'

const SOON = 1796976000000
const row = (pair: string, b: string, q: string, deliveryTime?: number) => ({
  pair,
  baseAsset: { name: b },
  quoteAsset: { name: q },
  deliveryTime,
})
const ROWS = [
  row('BTCUSDT-11DEC26', 'BTC', 'USDT', SOON),
  row('BTCUSDT', 'BTC', 'USDT'),
  row('ZESTUSDT', 'ZEST', 'USDT'),
  row('BTC-USDC', 'BTC', 'USDC'),
  row('ETHPERP', 'ETH', 'USDC'),
  row('BTCUSD_PERP', 'BTC', 'USD'),
  row('OPUSD', 'OP', 'USD', SOON),
]

const convert = async (
  symbol: string,
  pairs: string[],
  {
    futures = true,
    open = [] as string[],
    checkOpen = false,
  }: { futures?: boolean; open?: string[]; checkOpen?: boolean } = {},
) => {
  const errors: string[] = []
  const find = (p: string) => ROWS.find((r) => r.pair === p)
  const bot = {
    futures,
    pairs: new Set(pairs),
    getExchangeInfo: async (p: string) => find(p),
    getOpenDeals: () =>
      open.map((p) => ({
        deal: {
          symbol: {
            symbol: p,
            baseAsset: find(p)!.baseAsset.name,
            quoteAsset: find(p)!.quoteAsset.name,
          },
        },
      })),
    handleErrors: (m: string) => {
      errors.push(m)
    },
  }
  const method = (createDCABotHelper as any)(class {}).prototype.convertSymbol
  return { result: await method.call(bot, symbol, checkOpen), errors }
}

describe('webhook symbol: TradingView perpetual suffix', () => {
  const all = ROWS.map((r) => r.pair)
  for (const [input, pair] of [
    ['ZESTUSDT.P', 'ZESTUSDT'],
    ['zestusdt.p', 'ZESTUSDT'],
    ['ZEST_USDT.P', 'ZESTUSDT'],
    ['BTCUSDC.P', 'BTC-USDC'],
    ['ETHUSDC.P', 'ETHPERP'],
    ['BTCUSD.P', 'BTCUSD_PERP'],
    ['OPUSD.P', 'OPUSD'],
    // the dated row is first in the list on purpose
    ['BTCUSDT.P', 'BTCUSDT'],
    ['BTC_USDT.P', 'BTCUSDT'],
  ]) {
    it(`${input} → ${pair}`, async () => {
      expect((await convert(input, all)).result).to.equal(pair)
    })
  }

  it('never falls through to a dated contract', async () => {
    for (const s of ['BTCUSDT.P', 'BTC_USDT.P']) {
      const a = await convert(s, ['BTCUSDT-11DEC26'])
      expect(a.result).to.equal(undefined)
      expect(a.errors[0]).to.equal(`Symbol ${s} doesn't exist in bot settings`)
      const b = await convert(s, [], {
        open: ['BTCUSDT-11DEC26'],
        checkOpen: true,
      })
      expect(b.result).to.equal(undefined)
    }
  })

  it('closes an open deal whose pair left the settings', async () => {
    for (const [s, p] of [
      ['ZESTUSDT.P', 'ZESTUSDT'],
      ['OPUSD.P', 'OPUSD'],
    ]) {
      const { result } = await convert(s, [], { open: [p], checkOpen: true })
      expect(result).to.equal(p)
    }
  })

  it('stays refused on spot, and for a pair the bot does not trade', async () => {
    expect(
      (await convert('ZESTUSDT.P', ['ZESTUSDT'], { futures: false })).result,
    ).to.equal(undefined)
    expect((await convert('LIGHTUSDT.P', all)).result).to.equal(undefined)
  })

  it('resolves suffix-free symbols as before', async () => {
    expect((await convert('ZEST_USDT', all)).result).to.equal('ZESTUSDT')
    expect((await convert('BTC-USDC', all)).result).to.equal('BTC-USDC')
    expect((await convert('BTCUSDT', ['BTCUSDT-11DEC26'])).result).to.equal(
      'BTCUSDT-11DEC26',
    )
  })
})
