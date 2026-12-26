/**
 * Spec `501` §1: a contract is settled only when the venue's own answer says
 * so. The bodies are trimmed copies of real public answers; axios is stubbed.
 *
 *   NODE_ENV=testing npx mocha -r ts-node/register src/bot/settledContracts.spec.ts
 */
import { describe, it, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import axios from 'axios'
import sinon from 'sinon'
import { ExchangeEnum, StatusEnum } from '../../types'
import { holdsNoPosition, SettledContracts } from './settledContracts'

const NOW = Date.UTC(2027, 0, 10)
const PAST = NOW - 86_400_000
const c = (baseAsset: string, quoteAsset = 'USDT', symbol?: string) => ({
  symbol: symbol ?? `${baseAsset}${quoteAsset}`,
  baseAsset,
  quoteAsset,
})

describe('spec 501 §1 settled contracts', () => {
  let box: sinon.SinonSandbox
  let clock: sinon.SinonFakeTimers
  let get: sinon.SinonStub
  let post: sinon.SinonStub
  const contracts = SettledContracts.getInstance()
  beforeEach(() => {
    box = sinon.createSandbox()
    clock = box.useFakeTimers({ now: NOW, toFake: ['Date'] })
    get = box.stub(axios, 'get')
    post = box.stub(axios, 'post')
    contracts.reset()
  })
  afterEach(() => {
    box.restore()
    contracts.reset()
  })

  const binance = (rows: unknown[]) => get.resolves({ data: { symbols: rows } })

  it('Binance: SETTLING with a delivery time already past', async () => {
    binance([
      { symbol: 'AAAUSDT', status: 'SETTLING', deliveryDate: PAST },
      { symbol: 'BBBUSDT', status: 'SETTLING', deliveryDate: NOW + 60_000 },
      { symbol: 'CCCUSDT', status: 'TRADING', deliveryDate: 4133404800000 },
      { symbol: 'DDDUSDT', status: 'PENDING_TRADING', deliveryDate: PAST },
      { symbol: 'EEEUSDT', status: 'SETTLING' },
    ])
    const ask = (b: string) => contracts.get(ExchangeEnum.binanceUsdm, c(b))
    expect(await ask('AAA')).to.deep.equal({
      state: 'settled',
      settledAt: PAST,
    })
    expect(await ask('BBB'), 'announced, not settled').to.deep.equal({
      state: 'live',
    })
    expect(await ask('CCC')).to.deep.equal({ state: 'live' })
    expect(await ask('DDD')).to.deep.equal({ state: 'live' })
    expect(await ask('EEE')).to.deep.equal({ state: 'live' })
    expect(get.callCount, 'one answer serves every contract').to.equal(1)
  })

  it('a contract missing from the list proves nothing', async () => {
    binance([{ symbol: 'CCCUSDT', status: 'TRADING' }])
    expect(
      await contracts.get(ExchangeEnum.binanceUsdm, c('AAA')),
    ).to.deep.equal({ state: 'unknown' })
  })

  it('an empty, malformed or failed answer proves nothing', async () => {
    for (const data of [{ symbols: [] }, {}, null, 'maintenance', undefined]) {
      contracts.reset()
      get.resolves({ data })
      expect(
        await contracts.get(ExchangeEnum.binanceUsdm, c('AAA')),
      ).to.deep.equal({ state: 'unknown' })
    }
    contracts.reset()
    get.rejects(new Error('ECONNRESET'))
    expect(
      await contracts.get(ExchangeEnum.binanceUsdm, c('AAA')),
    ).to.deep.equal({ state: 'unknown' })
  })

  it('a failed answer is asked again after a minute, a good one after ten', async () => {
    get.rejects(new Error('down'))
    const ask = () => contracts.get(ExchangeEnum.binanceUsdm, c('AAA'))
    await ask()
    clock.tick(30_000)
    await ask()
    expect(get.callCount).to.equal(1)
    clock.tick(31_000)
    binance([{ symbol: 'AAAUSDT', status: 'SETTLING', deliveryDate: PAST }])
    expect((await ask()).state).to.equal('settled')
    expect(get.callCount).to.equal(2)
    clock.tick(300_000)
    await ask()
    expect(get.callCount).to.equal(2)
    clock.tick(301_000)
    await ask()
    expect(get.callCount).to.equal(3)
  })

  it('a caller that does not want an old answer still reuses a failed one for a minute', async () => {
    get.rejects(new Error('down'))
    const ask = () => contracts.get(ExchangeEnum.binanceUsdm, c('AAA'), 60_000)
    await ask()
    clock.tick(59_000)
    await ask()
    expect(get.callCount).to.equal(1)
    clock.tick(2_000)
    await ask()
    expect(get.callCount).to.equal(2)
  })

  it('without waiting: unknown until the answer is here, then the answer', async () => {
    let arrive: (v: unknown) => void = () => undefined
    get.returns(new Promise((r) => (arrive = r)))
    const ask = () =>
      contracts.get(ExchangeEnum.binanceUsdm, c('AAA'), undefined, false)
    expect((await ask()).state).to.equal('unknown')
    expect((await ask()).state).to.equal('unknown')
    expect(get.callCount, 'one request').to.equal(1)
    arrive({
      data: {
        symbols: [
          { symbol: 'AAAUSDT', status: 'SETTLING', deliveryDate: PAST },
        ],
      },
    })
    await new Promise((r) => setImmediate(r))
    expect((await ask()).state).to.equal('settled')
  })

  it('Bybit: Closed, not PreLaunch or an empty list', async () => {
    const ask = async (list: unknown[]) => {
      contracts.reset()
      get.resolves({ data: { result: { list } } })
      return contracts.get(ExchangeEnum.bybitUsdm, c('AAA'))
    }
    const row = { symbol: 'AAAUSDT', deliveryTime: `${PAST}` }
    expect(await ask([{ ...row, status: 'Closed' }])).to.deep.equal({
      state: 'settled',
      settledAt: PAST,
    })
    expect(await ask([{ ...row, status: 'PreLaunch' }])).to.deep.equal({
      state: 'live',
    })
    expect(await ask([])).to.deep.equal({ state: 'unknown' })
  })

  it('KuCoin: Closed; an unknown contract is an error, not a settlement', async () => {
    get.resolves({ data: { data: { symbol: 'XBTUSDTM', status: 'Closed' } } })
    expect(
      await contracts.get(ExchangeEnum.kucoinLinear, c('BTC')),
    ).to.deep.equal({ state: 'settled' })
    contracts.reset()
    get.resolves({ data: { code: '404000', msg: 'not found' } })
    expect(
      await contracts.get(ExchangeEnum.kucoinLinear, c('AAA')),
    ).to.deep.equal({ state: 'unknown' })
  })

  it('Bitget: "removed" is a settlement, "does not exist" is not', async () => {
    const ask = async (data: unknown) => {
      contracts.reset()
      get.resolves({ data })
      return (await contracts.get(ExchangeEnum.bitgetUsdm, c('AAA'))).state
    }
    expect(await ask({ code: '40309', data: null })).to.equal('settled')
    expect(await ask({ code: '40034', data: null })).to.equal('unknown')
    expect(
      await ask({ code: '00000', data: [{ symbol: 'AAAUSDT' }] }),
    ).to.equal('live')
    expect(await ask({ code: '00000', data: [] })).to.equal('unknown')
  })

  it('Hyperliquid: isDelisted, on the dex that lists the contract', async () => {
    post.resolves({
      data: {
        universe: [{ name: 'AAA', isDelisted: true }, { name: 'BBB' }],
      },
    })
    const ask = (b: string) =>
      contracts.get(ExchangeEnum.hyperliquidLinear, c(b, 'USDC'))
    expect((await ask('AAA')).state).to.equal('settled')
    expect((await ask('BBB')).state).to.equal('live')
    expect((await ask('CCC')).state).to.equal('unknown')
    await ask('xyz:CL')
    expect(post.lastCall.args[1]).to.deep.equal({ type: 'meta', dex: 'xyz' })
  })

  it('Kraken: expired in its own list, nothing else', async () => {
    const row = (symbol: string, isExpired: unknown) => ({ symbol, isExpired })
    get.resolves({
      data: {
        result: 'success',
        instruments: [
          row('PF_AAAUSD', true),
          row('PF_XBTUSD', true),
          row('PF_BBBUSD', false),
          row('FF_CCCUSD_261225', true),
        ],
      },
    })
    const ask = (b: string) =>
      contracts.get(ExchangeEnum.krakenUsdm, c(b, 'USD', `${b}-USD`))
    expect(await ask('AAA')).to.deep.equal({ state: 'settled' })
    expect((await ask('BTC')).state).to.equal('settled')
    for (const b of ['BBB', 'CCC', 'DDD']) {
      expect((await ask(b)).state, b).to.equal('unknown')
    }
    expect(get.callCount, 'one list for all').to.equal(1)
    expect(get.firstCall.args[0]).to.contain('expired=true')
  })

  it('Bitget coin-margined: removed, traded and never listed differ', async () => {
    get.callsFake(async (url: string) => ({
      data: url.includes('symbol=AAAUSD_CM')
        ? { code: '40309', msg: 'The symbol has been removed', data: null }
        : url.includes('symbol=BBBUSD_CM')
          ? { code: '00000', data: [{ symbol: 'BBBUSD_CM' }] }
          : url.includes('symbol=CCCUSD_CM')
            ? { code: '25100', msg: 'Trading pair does not exist' }
            : { code: '00000', data: [] },
    }))
    const ask = async (b: string) =>
      (await contracts.get(ExchangeEnum.bitgetCoinm, c(b, 'USD', `${b}USD`)))
        .state
    expect(await ask('AAA')).to.equal('settled')
    expect(await ask('BBB')).to.equal('live')
    expect(await ask('CCC')).to.equal('unknown')
    expect(await ask('DDD')).to.equal('unknown')
    expect(get.firstCall.args[0]).to.contain('/api/v3/')
  })

  it('a venue without a usable status is never asked', async () => {
    for (const e of [
      ExchangeEnum.okxLinear,
      ExchangeEnum.okxInverse,
      ExchangeEnum.binance,
    ]) {
      expect(await contracts.get(e, c('AAA'))).to.deep.equal({
        state: 'unknown',
      })
    }
    expect(get.called || post.called).to.equal(false)
  })

  it('no position only on a successful read', async () => {
    const ok = (data: unknown) => async () =>
      ({ status: StatusEnum.ok, data, reason: null }) as any
    expect(await holdsNoPosition(ok([]), 'AAAUSDT')).to.equal(true)
    expect(
      await holdsNoPosition(
        ok([{ symbol: 'AAAUSDT', positionAmt: '-1' }]),
        'AAAUSDT',
      ),
    ).to.equal(false)
    expect(
      await holdsNoPosition(
        ok([
          { symbol: 'AAAUSDT', positionAmt: '0' },
          { symbol: 'BBBUSDT', positionAmt: '1' },
        ]),
        'AAAUSDT',
      ),
    ).to.equal(true)
    expect(await holdsNoPosition(ok(null), 'AAAUSDT')).to.equal(undefined)
    expect(
      await holdsNoPosition(
        async () => ({ status: StatusEnum.notok, data: [] }) as any,
        'AAAUSDT',
      ),
    ).to.equal(undefined)
    expect(
      await holdsNoPosition(async () => {
        throw new Error('timeout')
      }, 'AAAUSDT'),
    ).to.equal(undefined)
    expect(await holdsNoPosition(undefined, 'AAAUSDT')).to.equal(undefined)
  })

  it('Kraken: only a read that includes removed contracts shows no position', async () => {
    const read =
      (data: unknown[], o = {}) =>
      async () =>
        ({ status: StatusEnum.ok, data, reason: null, ...o }) as any
    const ask = (r: any) =>
      holdsNoPosition(r, 'AAA-USD', ExchangeEnum.krakenUsdm)
    expect(await ask(read([]))).to.equal(undefined)
    expect(await ask(read([], { removedContracts: true }))).to.equal(true)
    expect(
      await ask(
        read([{ symbol: 'AAA-USD', positionAmt: '1' }], {
          removedContracts: true,
        }),
      ),
    ).to.equal(false)
  })

  it('Bitget coin-margined: the positions are read without a name', async () => {
    const asked: unknown[] = []
    const read = async (symbol?: string) => {
      asked.push(symbol)
      return { status: StatusEnum.ok, data: [], reason: null } as any
    }
    await holdsNoPosition(read, 'AAAUSD', ExchangeEnum.bitgetCoinm)
    await holdsNoPosition(read, 'AAAUSDT', ExchangeEnum.bitgetUsdm)
    expect(asked).to.deep.equal([undefined, 'AAAUSDT'])
  })
})
