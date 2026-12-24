process.env.NODE_ENV = 'testing'

/**
 * Spec `specs/446.stale-rest-polled-balance-not-quoted-as-available.md`.
 *
 * Bitget and Hyperliquid balances are stored by a REST poll, not a user
 * stream. When every poll fails (an IP-whitelist refusal, a revoked key) the
 * stored rows freeze, and the open-new-deal gate kept building "Not enough
 * balance … available: X" from that frozen X — hiding the refusal that was the
 * real reason. A stale stored balance on such a venue is now not a balance:
 * the gate reads the venue, and a refused read is reported as the refusal.
 *
 * Drives the REAL `MainBot.checkAssets` under the REAL
 * `dcaHelper.checkBalanceGate`; only DB/venue/settings are stubbed. Fixture ids
 * are synthetic — this file is public.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import MainBot from '../main'
import { MathHelper } from '../../utils/math'
import { ConditionLatch, STANDING_CONDITION_REARM_MS } from '../conditionLatch'
import { ExchangeEnum, StatusEnum } from '../../../types'
import { isStoredBalanceStale } from '../../utils/restPolledBalance'

const PAIR = 'RENDER-USDC'
const IP_REFUSAL = 'invalid ip,current request ip 203.0.113.7 not in whitelist'
const EXCHANGE_INFO = {
  pair: PAIR,
  priceAssetPrecision: 4,
  baseAsset: { name: 'RENDER', minAmount: 0.01, step: 0.01 },
  quoteAsset: { name: 'USDC', minAmount: 1 },
  maxOrders: 200,
}
const MIN = 60 * 1000

class FakeBase {
  math = new MathHelper()
  botId = '000000000000000000000d01'
  userId = '000000000000000000000d02'
  botType = 'dca'
  loadingComplete = true
  isLong = true
  isShort = false
  futures = false
  coinm = false
  combo = false
  hedge = false
  exchange: any = {}
  orders = new Map()
  standingConditionLatch = new ConditionLatch(STANDING_CONDITION_REARM_MS)
  data: any = {}
  shouldProceed() {
    return true
  }
  constructor(..._a: any[]) {}
}

const loadModule = createRequire(__filename)
let DcaHelper: any

type Opts = {
  exchange: ExchangeEnum
  storedUsdc: number
  storedAgeMs: number
  live: { ok: true; usdc: number } | { ok: false; reason: string }
}

const build = (o: Opts) => {
  const errors: string[] = []
  const venue = { calls: 0 }
  class TestBot extends DcaHelper {
    data: any = {
      settings: { type: 'regular', pair: [PAIR] },
      status: 'open',
      exchange: o.exchange,
      exchangeUUID: 'uuid-d0',
      flags: [],
    }
    pairs = new Set([PAIR])
    exchange: any = {
      getBalance: async () => {
        venue.calls++
        return o.live.ok
          ? {
              status: StatusEnum.ok,
              data: [{ asset: 'USDC', free: o.live.usdc, locked: 0 }],
            }
          : { status: StatusEnum.notok, reason: o.live.reason, data: null }
      },
    }
    balancesDb = {
      readData: async () => ({
        status: StatusEnum.ok,
        data: {
          result: [
            {
              asset: 'USDC',
              free: o.storedUsdc,
              locked: 0,
              updated: new Date(Date.now() - o.storedAgeMs),
            },
          ],
        },
      }),
    }
    async isBNFCR() {
      return false
    }
    async getUser() {
      return { exchanges: [] }
    }
    handleErrors(reason: string) {
      errors.push(`${reason}`)
    }
    async getAggregatedSettings() {
      return {
        type: 'regular',
        pair: [PAIR],
        skipBalanceCheck: false,
        orderSizeType: 'quote',
        baseOrderSize: '100',
        gridLevel: '1',
        ordersCount: 5,
        reduceToAvailableBalance: false,
      }
    }
    async getExchangeInfo() {
      return EXCHANGE_INFO
    }
    async getLeverageMultipler() {
      return 1
    }
    async getLatestPrice() {
      return 2
    }
    async getBaseOrder() {
      return { origQty: '50', price: '2' }
    }
    async createInitialDealOrders() {
      return []
    }
    async createCurrentDealOrders() {
      return []
    }
    async pooledMarginOrKeep(_a: string, available: number) {
      return available
    }
    handleLog(m: string) {
      return m
    }
    handleDebug(m: string) {
      return m
    }
  }
  ;(TestBot.prototype as any).checkAssets = (MainBot.prototype as any).checkAssets
  ;(TestBot.prototype as any).balancePairs = (
    MainBot.prototype as any
  ).balancePairs
  return { bot: new TestBot(), errors, venue }
}

describe('spec 446: a frozen REST-polled balance is not quoted as available', () => {
  before(function () {
    this.timeout(180000)
    DcaHelper = loadModule('../dcaHelper').default(FakeBase as any)
  })

  it('§2.1 stale Bitget balance + refused refresh → the IP refusal, not a shortfall', async () => {
    const { bot, errors, venue } = build({
      exchange: ExchangeEnum.bitget,
      storedUsdc: 0.118,
      storedAgeMs: 30 * 24 * 60 * MIN,
      live: { ok: false, reason: IP_REFUSAL },
    })
    const r = await bot.checkBalanceGate(PAIR)
    expect(venue.calls, 'the venue is asked').to.be.greaterThan(0)
    expect(r.unknown, 'unknown, not a shortfall').to.equal(true)
    expect(r.available).to.equal(0)
    expect(errors.some((e) => e.includes('invalid ip'))).to.equal(true)
  })

  it('§2.2 fresh Bitget balance that is really short → still a shortfall, no venue call', async () => {
    const { bot, venue } = build({
      exchange: ExchangeEnum.bitget,
      storedUsdc: 0.118,
      storedAgeMs: 1 * MIN,
      live: { ok: false, reason: IP_REFUSAL },
    })
    const r = await bot.checkBalanceGate(PAIR)
    expect(r.status).to.equal(false)
    expect(r.unknown).to.not.equal(true)
    expect(r.available).to.be.closeTo(0.118, 1e-9)
    expect(venue.calls).to.equal(0)
  })

  it('§2.3 stale Bitget balance + live read that is really short → shortfall from the fresh figure', async () => {
    const { bot } = build({
      exchange: ExchangeEnum.bitget,
      storedUsdc: 0.118,
      storedAgeMs: 30 * 24 * 60 * MIN,
      live: { ok: true, usdc: 5 },
    })
    const r = await bot.checkBalanceGate(PAIR)
    expect(r.status).to.equal(false)
    expect(r.unknown).to.not.equal(true)
    expect(r.available).to.equal(5)
  })

  it('§2.4 stream-maintained venues keep answering from old stored rows', async () => {
    const { bot, venue } = build({
      exchange: ExchangeEnum.binance,
      storedUsdc: 0.118,
      storedAgeMs: 30 * 24 * 60 * MIN,
      live: { ok: false, reason: 'x' },
    })
    const r = await bot.checkBalanceGate(PAIR)
    expect(r.status).to.equal(false)
    expect(r.available).to.be.closeTo(0.118, 1e-9)
    expect(venue.calls).to.equal(0)
  })

  it('§2.5 staleness threshold is three missed polls', () => {
    const now = 1_000_000_000_000
    const at = (ago: number) => [{ updated: new Date(now - ago) }]
    expect(isStoredBalanceStale(ExchangeEnum.bitget, at(5 * MIN), now)).to.equal(false)
    expect(isStoredBalanceStale(ExchangeEnum.bitgetUsdm, at(7 * MIN), now)).to.equal(true)
    expect(isStoredBalanceStale(ExchangeEnum.hyperliquid, at(25 * MIN), now)).to.equal(false)
    expect(isStoredBalanceStale(ExchangeEnum.hyperliquidLinear, at(31 * MIN), now)).to.equal(true)
    expect(isStoredBalanceStale(ExchangeEnum.bitget, [{}], now)).to.equal(true)
    expect(isStoredBalanceStale(ExchangeEnum.binance, at(99 * MIN), now)).to.equal(false)
    expect(isStoredBalanceStale(ExchangeEnum.bitget, [], now)).to.equal(false)
  })
})
