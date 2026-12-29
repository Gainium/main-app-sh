process.env.NODE_ENV = 'testing'

/**
 * A spot shortfall proved by the stored balances is answered on the next
 * attempts without rebuilding the orders — and only while a full check would
 * still refuse. Drives the REAL `checkBalanceGate` / `checkBalance`.
 */
import { describe, it, before, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import sinon from 'sinon'
import RedisClient from '../../db/redis'
import { MathHelper } from '../../utils/math'
import { ExchangeEnum } from '../../../types'
import { provesShortfall, SHORTFALL_MAX_AGE_MS } from './knownShortfall'

const PAIR = 'SUI-USDC'

class FakeBase {
  math = new MathHelper()
  botId = 'b'
  userId = 'u'
  botType = 'dca'
  isLong = true
  isShort = false
  futures = false
  coinm = false
  combo = false
  hedge = false
  exchange: any = {}
  orders = new Map()
  data: any = {}
  constructor(..._a: any[]) {}
}

const loadModule = createRequire(__filename)
let DcaHelper: any

const build = (over: any = {}, o: any = {}) => {
  const st: any = { free: 10, price: 0.5, qty: 200, reads: 0, built: 0, over }
  class TestBot extends DcaHelper {
    isLong = o.isLong ?? true
    futures = !!o.futures
    combo = !!o.combo
    scaleAr = false
    tpAr = false
    slAr = false
    data: any = {
      settings: {},
      status: 'open',
      exchange: ExchangeEnum.binance,
      profit: { total: 0 },
    }
    async checkAssets(_r: boolean, direct: boolean) {
      st.reads++
      st.live = direct
      const asset = this.isLong ? 'USDC' : 'SUI'
      return new Map([[asset, { asset, free: st.free, locked: 0 }]])
    }
    async getAggregatedSettings() {
      return {
        type: 'regular',
        orderSizeType: 'quote',
        ordersCount: 5,
        ...st.over,
      }
    }
    async getExchangeInfo() {
      return {
        baseAsset: { name: 'SUI', step: 0.1 },
        quoteAsset: { name: 'USDC' },
      }
    }
    shortSpotFundingMode() {
      return o.funding ?? null
    }
    async baseFundingAllowed() {
      return false
    }
    async reservedFundingQuote() {
      return 0
    }
    async reservedFundingBase() {
      return 0
    }
    async hedgeShortLegReserveApplies() {
      return false
    }
    async getLeverageMultipler() {
      return 1
    }
    async getLatestPrice() {
      return st.price
    }
    async getBaseOrder() {
      st.built++
      return { origQty: `${st.qty}`, price: `${st.price}` }
    }
    async createInitialDealOrders() {
      return []
    }
    async createCurrentDealOrders() {
      return []
    }
    noteCollateralFunded() {}
    async pooledMarginOrKeep(_a: string, v: number) {
      return v
    }
    handleLog() {}
    handleDebug() {}
  }
  return { bot: new TestBot() as any, st }
}

describe('remembered new-deal shortfall', () => {
  let clock: sinon.SinonFakeTimers
  before(function () {
    this.timeout(180000)
    sinon
      .stub(RedisClient, 'getInstance')
      .resolves({ get: async () => null, set: async () => 'OK' } as any)
    DcaHelper = loadModule('../dcaHelper').default(FakeBase as any)
    sinon.restore()
  })
  beforeEach(() => {
    clock = sinon.useFakeTimers({ now: 1_000_000, toFake: ['Date'] })
  })
  afterEach(() => clock.restore())

  it('builds once, refuses every attempt, still reads the balance each time', async () => {
    const { bot, st } = build()
    for (let i = 0; i < 4; i++) {
      const r = await bot.checkBalanceGate(PAIR)
      expect(r.status).to.equal(false)
      expect(r.unknown).to.equal(undefined)
      expect(r.required).to.equal(100)
      expect(r.available).to.equal(10)
    }
    expect(st.built).to.equal(1)
    expect(st.reads).to.equal(4)
  })

  it('opens on the first attempt after funds arrive', async () => {
    const { bot, st } = build()
    await bot.checkBalanceGate(PAIR)
    st.free = 100
    expect((await bot.checkBalanceGate(PAIR)).status).to.equal(true)
    expect(st.live).to.equal(true)
  })

  it('rechecks in full near the requirement instead of guessing', async () => {
    const { bot, st } = build()
    await bot.checkBalanceGate(PAIR)
    st.free = 99
    expect((await bot.checkBalanceGate(PAIR)).status).to.equal(false)
    expect(st.built).to.equal(2)
  })

  it('a requirement that shrank with its settings is seen at once', async () => {
    const { bot, st } = build()
    await bot.checkBalanceGate(PAIR)
    st.over = { baseOrderSize: '5' }
    st.qty = 10
    expect((await bot.checkBalanceGate(PAIR)).status).to.equal(true)
  })

  it('a price move past the tolerance is checked in full', async () => {
    const { bot, st } = build()
    await bot.checkBalanceGate(PAIR)
    st.price = 0.49
    await bot.checkBalanceGate(PAIR)
    expect(st.built).to.equal(2)
  })

  it('expires', async () => {
    const { bot, st } = build()
    await bot.checkBalanceGate(PAIR)
    clock.tick(SHORTFALL_MAX_AGE_MS)
    await bot.checkBalanceGate(PAIR)
    expect(st.built).to.equal(2)
  })

  it('covers shorts on their base asset', async () => {
    const { bot, st } = build({}, { isLong: false })
    await bot.checkBalanceGate(PAIR)
    await bot.checkBalanceGate(PAIR)
    expect(st.built).to.equal(1)
  })

  const never: [string, any, any][] = [
    ['percentage sizes', { orderSizeType: 'percFree' }, {}],
    ['usd sizes', { orderSizeType: 'usd' }, {}],
    ['reinvest', { useReinvest: true }, {}],
    ['risk reduction', { useRiskReduction: true }, {}],
    ['risk reward', { useRiskReward: true }, {}],
    ['futures', {}, { futures: true }],
    ['combo', {}, { combo: true }],
    ['bot-funded shorts', {}, { funding: 'market' }],
  ]
  for (const [name, over, o] of never) {
    it(`never remembers ${name}`, async () => {
      const { bot, st } = build(over, o)
      await bot.checkBalanceGate(PAIR)
      await bot.checkBalanceGate(PAIR)
      expect(bot.knownShortfalls.size).to.equal(0)
      expect(st.built).to.equal(2)
    })
  }

  it('never refuses what a full check would open', () => {
    // Quantities rounded DOWN to the step at any price within the tolerance.
    let refused = 0
    for (let i = 0; i < 20000; i++) {
      const step = [0.001, 0.1, 1][i % 3]
      const n = 1 + (i % 6)
      const price = 0.2 + ((i * 7919) % 1000) / 100
      const size = 5 + ((i * 104729) % 2000) / 10
      const need = (p: number) => n * Math.floor(size / p / step) * step * p
      const free = need(price) * (0.5 + ((i * 31) % 500) / 1000)
      const known = {
        at: 0,
        settings: 's',
        price,
        required: need(price),
        available: free,
        rounding: n * step * price,
      }
      for (const p of [price * 0.9951, price, price * 1.0049]) {
        if (provesShortfall(known, { at: 1, settings: 's', price: p, free })) {
          refused++
          expect(need(p)).to.be.greaterThan(free)
        }
      }
    }
    expect(refused).to.be.greaterThan(1000)
  })
})
