process.env.NODE_ENV = 'testing'

/**
 * Spec 520 through the real engine code: the refusal message, the pre-deal
 * balance check (DCA and combo), percent sizing and the retry after a balance
 * change, for the two shapes that broke: money only in a market builder's
 * wallet with a BTC order, and money only in the main wallet with a builder
 * market order.
 *
 * Fixture ids and amounts are synthetic: this file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import MainBot from './main'
import { MathHelper } from '../utils/math'
import { ConditionLatch, STANDING_CONDITION_REARM_MS } from './conditionLatch'
import { NewDealMarginClaims } from './dca/newDealMarginClaims'
import { ExchangeEnum, OrderSizeTypeEnum, StatusEnum } from '../../types'

const BOT_ID = '000000000000000000000508'
const BTC = 'BTC-USDC'
const IREN = 'xyz:IREN-USDC'

const ONLY_XYZ = {
  asset: 'USDC',
  free: 2000,
  locked: 0,
  wallets: [
    { wallet: '', free: 0, locked: 0 },
    { wallet: 'xyz', free: 2000, locked: 0 },
  ],
}
const ONLY_MAIN = {
  asset: 'USDC',
  free: 2000,
  locked: 0,
  wallets: [{ wallet: '', free: 2000, locked: 0 }],
}
const MAIN_UNREAD = {
  asset: 'USDC',
  free: 2000,
  locked: 0,
  wallets: [
    { wallet: '', free: null, locked: null },
    { wallet: 'xyz', free: 2000, locked: 0 },
  ],
}
/** Unified account, or a connector that does not send the split. */
const POOLED = { asset: 'USDC', free: 2000, locked: 0 }

const info = (pair: string) => ({
  pair,
  priceAssetPrecision: 2,
  baseAsset: { name: pair.split('-')[0], minAmount: 0.001, step: 0.001 },
  quoteAsset: { name: 'USDC', minAmount: 10 },
  maxOrders: 200,
})

const order = (symbol: string) => ({
  clientOrderId: 'D-RO-test',
  symbol,
  baseAsset: symbol.split('-')[0],
  quoteAsset: 'USDC',
  side: 'BUY',
  price: '100',
  origPrice: '100',
  origQty: '5',
  typeOrder: 'dealRegular',
  dealId: '0000000000000000000d0508',
  reduceOnly: false,
})

const mainBot = (row: any, extra: Record<string, unknown> = {}) => {
  const bot: any = Object.create(MainBot.prototype)
  const messages: string[] = []
  Object.assign(bot, {
    messages,
    botId: BOT_ID,
    userId: '0000000000000000000a0508',
    math: new MathHelper(),
    data: {
      exchange: ExchangeEnum.hyperliquidLinear,
      exchangeUUID: '',
      settings: { leverage: 1 },
      flags: [],
    },
    pairs: new Set([BTC, IREN]),
    exchange: {
      getBalance: async () => ({ status: StatusEnum.ok, data: [{ ...row }] }),
      getMarginAvailableUsd: async () => ({
        status: StatusEnum.ok,
        data: null,
      }),
    },
    balancesDb: {
      readData: async () => ({
        status: StatusEnum.ok,
        data: { result: [row] },
      }),
    },
    isBNFCR: async () => false,
    getUser: async () => ({ exchanges: [] }),
    getExchangeInfo: async (p: string) => info(p),
    handleLog: () => undefined,
    handleDebug: () => undefined,
    handleWarn: () => undefined,
    handleErrors: () => undefined,
    requiredForOrder: () => 500,
    isErrorNotEnoughBalance: () => true,
    updateNotEnoughBalanceErrors: () => undefined,
    markGridOrderStuck: () => undefined,
    venueSpotBuyLimit: async () => undefined,
    spendableForNotEnoughBalance: async (_a: string, free: number) => free,
    botEventDb: { createData: async () => ({ status: StatusEnum.notok }) },
    markDealOrderBlocked: async () => undefined,
    processError: (...a: any[]) => messages.push(a[5]),
    ...extra,
  })
  for (const [name, value] of Object.entries({
    futures: true,
    coinm: false,
    currentLeverage: 1,
  })) {
    Object.defineProperty(bot, name, { value, configurable: true })
  }
  return bot
}

const refuse = async (row: any, symbol: string) => {
  const bot = mainBot(row)
  await bot.handleOrderErrors(
    'perpMarginRejected',
    order(symbol),
    'limitOrders',
    '',
  )
  expect(bot.messages).to.have.length(1)
  return bot.messages[0] as string
}

describe('orders use the wallet their pair trades from (spec 520)', () => {
  describe('§3.3 the refusal message', () => {
    it('money only in xyz, BTC order: quotes 0 free and says where it is', async () => {
      const m = await refuse(ONLY_XYZ, BTC)
      expect(m).to.include('balance total - 0 USDC, free - 0 USDC')
      expect(m).to.include(
        'required - 500 USDC, this pair trades from the main wallet only and 2000 USDC is in the xyz wallet, exchange reply - perpMarginRejected',
      )
    })
    it('money only in main, xyz order: the same the other way round', async () => {
      const m = await refuse(ONLY_MAIN, IREN)
      expect(m).to.include('free - 0 USDC, required - 500 USDC')
      expect(m).to.include('2000 USDC is in the main wallet')
    })
    it('§3.4 traded wallet unread: today’s figure, and says so', async () => {
      const m = await refuse(MAIN_UNREAD, BTC)
      expect(m).to.include('free - 2000 USDC')
      expect(m).to.include(
        'main wallet this pair trades from could not be read',
      )
    })
    it('§3.5 no split: unchanged', async () => {
      for (const s of [BTC, IREN]) {
        expect(await refuse(POOLED, s)).to.include(
          'balance total - 2000 USDC, free - 2000 USDC, required - 500 USDC, exchange reply -',
        )
      }
    })
  })

  describe('§3.2 the retry after a balance change', () => {
    const cleared = async (row: any, symbol: string) => {
      const asked: number[] = []
      const key = `${symbol}@BUY`
      const bot = mainBot(row, {
        orders: new Map(),
        balanceChangeClearedAt: new Map(),
        balanceChangeUnresolved: new Set(),
        refusedSinceBalanceClear: new Set(),
        updateData: () => undefined,
        spendableForNotEnoughBalance: async (_a: string, free: number) => {
          asked.push(free)
          return free
        },
      })
      bot.data.notEnoughBalance = {
        keyVersion: 2,
        orders: { [key]: 11 },
        refusedRequired: { [key]: 500 },
        refusedRequiredMax: { [key]: 500 },
      }
      await bot.onAccountBalanceChanged('USDC', 2000)
      return asked
    }
    it('judges the order against its own wallet, not the total', async () => {
      expect(await cleared(ONLY_XYZ, BTC)).to.deep.equal([0])
      expect(await cleared(ONLY_MAIN, IREN)).to.deep.equal([0])
      expect(await cleared(ONLY_XYZ, IREN)).to.deep.equal([2000])
    })
    it('§3.5 no split: the announced figure', async () => {
      expect(await cleared(POOLED, BTC)).to.deep.equal([2000])
    })
  })

  for (const engine of ['dcaHelper', 'comboHelper']) {
    describe(`§3.2 ${engine}`, () => {
      let create: any
      let createDca: any
      before(function () {
        this.timeout(240000)
        const load = createRequire(__filename)
        create = load(`./${engine}`).default
        createDca = load('./dcaHelper').default
      })

      const build = (row: any, symbol: string) => {
        const errors: string[] = []
        class FakeBase {
          math = new MathHelper()
          botId = BOT_ID
          userId = '0000000000000000000a0508'
          botType = engine === 'dcaHelper' ? 'dca' : 'combo'
          loadingComplete = true
          isLong = true
          isShort = false
          futures = true
          coinm = false
          combo = engine !== 'dcaHelper'
          hedge = false
          exchange: any = {}
          orders = new Map()
          standingConditionLatch = new ConditionLatch(
            STANDING_CONDITION_REARM_MS,
          )
          shouldProceed() {
            return true
          }
          constructor(..._a: any[]) {}
        }
        const Base = create(
          engine === 'dcaHelper' ? (FakeBase as any) : createDca(FakeBase),
        )
        class TestBot extends Base {
          data: any = {
            settings: { type: 'regular', pair: [symbol] },
            status: 'open',
            exchange: ExchangeEnum.hyperliquidLinear,
            exchangeUUID: 'uuid-508',
            flags: [],
          }
          pairs = new Set([symbol])
          errors = errors
          newDealMarginClaims = new NewDealMarginClaims()
          async checkAssets() {
            return new Map([['USDC', { ...row }]])
          }
          async getBalancesFromExchange() {
            return { status: StatusEnum.ok, data: [{ ...row }] }
          }
          async getAggregatedSettings() {
            return {
              type: 'regular',
              pair: [symbol],
              skipBalanceCheck: false,
              orderSizeType: 'quote',
              baseOrderSize: '500',
              orderSize: '500',
              gridLevel: '1',
              ordersCount: 0,
            }
          }
          async getExchangeInfo(p: string) {
            return info(p)
          }
          async getLeverageMultipler() {
            return 1
          }
          async getLatestPrice() {
            return 100
          }
          async getBaseOrder() {
            return { origQty: '5', price: '100' }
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
          getDeal() {
            return undefined
          }
          noteCollateralFunded() {}
          handleLog() {}
          handleDebug() {}
          handleWarn() {}
          handleErrors(m: string) {
            errors.push(m)
          }
        }
        return new TestBot() as any
      }

      for (const source of ['stored', 'live']) {
        it(`${source}: refuses a deal the traded wallet cannot fund, with the reason`, async () => {
          const btc = await build(ONLY_XYZ, BTC).checkBalance(
            BTC,
            1,
            'whole',
            source,
          )
          expect(btc.status).to.equal(false)
          expect(btc.available).to.equal(0)
          expect(btc.note).to.include('2000 USDC is in the xyz wallet')
          const iren = await build(ONLY_MAIN, IREN).checkBalance(
            IREN,
            1,
            'whole',
            source,
          )
          expect(iren.status).to.equal(false)
          expect(iren.available).to.equal(0)
          expect(iren.note).to.include('2000 USDC is in the main wallet')
        })
        it(`${source}: opens when the traded wallet holds it, or there is one pool`, async () => {
          expect(
            (await build(ONLY_XYZ, IREN).checkBalance(IREN, 1, 'whole', source))
              .status,
          ).to.equal(true)
          expect(
            (await build(ONLY_MAIN, BTC).checkBalance(BTC, 1, 'whole', source))
              .status,
          ).to.equal(true)
          expect(
            (await build(POOLED, IREN).checkBalance(IREN, 1, 'whole', source))
              .status,
          ).to.equal(true)
        })
        it(`${source}: §3.4 an unread wallet is "not known", as a failed read`, async () => {
          const r = await build(MAIN_UNREAD, BTC).checkBalance(
            BTC,
            1,
            'whole',
            source,
          )
          expect(r.unknown).to.equal(true)
        })
      }

      it('percent sizing takes the traded wallet', async () => {
        const size = async (row: any, symbol: string) => {
          const bot = build(row, symbol)
          const qty = await bot.getBalancePercQty(
            OrderSizeTypeEnum.percFree,
            50,
            '',
            symbol,
          )
          return { qty, errors: bot.errors }
        }
        expect((await size(ONLY_XYZ, IREN)).qty).to.equal(1000)
        expect((await size(ONLY_XYZ, BTC)).qty).to.equal(0)
        expect((await size(ONLY_MAIN, IREN)).qty).to.equal(0)
        expect((await size(POOLED, IREN)).qty).to.equal(1000)
        const unread = await size(MAIN_UNREAD, BTC)
        expect(unread.qty).to.equal(0)
        expect(unread.errors[0]).to.include('could not be read')
      })

      if (engine === 'dcaHelper') {
        it('margin promised in one wallet leaves the other alone', async () => {
          const both = {
            asset: 'USDC',
            free: 1200,
            locked: 0,
            wallets: [
              { wallet: '', free: 600, locked: 0 },
              { wallet: 'xyz', free: 600, locked: 0 },
            ],
          }
          const bot = build(both, BTC)
          const open = (s: string) =>
            bot.checkBalance(s, 1, 'whole', 'live', true)
          expect((await open(BTC)).status, 'first BTC').to.equal(true)
          expect((await open(IREN)).status, 'IREN').to.equal(true)
          expect((await open(BTC)).status, 'second BTC').to.equal(false)
        })
      }
    })
  }
})
