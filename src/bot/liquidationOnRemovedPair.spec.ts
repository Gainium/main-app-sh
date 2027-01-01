process.env.NODE_ENV = 'testing'

/**
 * A futures bot drops a pair from its list while a deal on that pair is still
 * open. The venue then liquidates the position. The report reached the bot,
 * but its filter only knew the pairs on the list, so the report was discarded
 * and the deal stayed open on a position that no longer existed.
 *
 * The real `accountCallback` and `processOrderQueue` run off the prototypes of
 * the real DCA, combo and grid classes. No network, no DB. Identifiers are
 * synthetic (this file is public).
 *
 * Spec: main-app `specs/636.a-liquidation-on-a-removed-pair-is-dropped.md`.
 * Run: `npm test` (mocha) from `core`.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import MainBot from './main'
import createBotHelper from './helper'
import createDCABotHelper from './dcaHelper'
import createComboBotHelper from './comboHelper'
import { DCADealStatusEnum, ExchangeEnum } from '../../types'

const DcaHelper: any = createDCABotHelper(MainBot as any)
const ComboHelper: any = createComboBotHelper(DcaHelper)
const GridHelper: any = createBotHelper(MainBot as any)

const LISTED = 'AAAUSDT'
const REMOVED = 'BBBUSDT'
const AT = 1792769471342

const report = (symbol: string, over: Record<string, unknown> = {}) =>
  ({
    eventType: 'executionReport',
    eventTime: AT + 1,
    transactionTime: AT,
    symbol,
    newClientOrderId: 'liquidation_00000000-0000-4000-8000-000000000001',
    side: 'SELL',
    orderType: 'MARKET',
    quantity: '10',
    price: '0.5',
    averagePrice: '0.5',
    orderStatus: 'FILLED',
    executionType: 'TRADE',
    orderId: 'liquidation_00000000-0000-4000-8000-000000000001',
    totalTradeQuantity: '10',
    orderTime: AT,
    feePaid: '0.002',
    feeAsset: 'USDT',
    liquidation: true,
    ...over,
  }) as any

type DealStub = { symbol: string; status: DCADealStatusEnum }

function build(
  Helper: any,
  botType: string,
  {
    deals = [],
    pairs = [LISTED],
    futures = true,
  }: { deals?: DealStub[]; pairs?: string[]; futures?: boolean } = {},
) {
  const rec = {
    liquidations: [] as any[],
    saved: [] as any[],
    info: [] as string[],
    closed: [] as any[],
  }
  const bot: any = Object.create(Helper.prototype)
  Object.assign(bot, {
    botId: 'bot',
    userId: 'user',
    botType,
    isLong: true,
    data: {
      exchange: ExchangeEnum.paperBinanceUsdm,
      exchangeUUID: '',
      paperContext: true,
      settings: { futures, pair: [LISTED], leverage: 1, strategy: 'LONG' },
      flags: [],
    },
    pairs: new Set(pairs),
    orders: new Map(),
    ordersKeys: new Set(),
    orderQueue: [],
    processedOrders: new Map(),
    lockProcessQueueMethod: false,
    math: { round: (v: number, p = 8) => +(+v).toFixed(p) },
    handleLog: (m: string) => rec.info.push(m),
    handleDebug: () => undefined,
    handleWarn: () => undefined,
    handleErrors: () => undefined,
    getExchangeInfo: async (pair: string) => ({
      pair,
      priceAssetPrecision: 5,
      baseAsset: { minAmount: 1, step: 1, name: 'BASE' },
      quoteAsset: { minAmount: 5, name: 'USDT', precision: 8 },
    }),
    saveOrderToDb: async (o: any) => {
      rec.saved.push(o)
    },
    deals: new Map(),
    dealStatusMap: new Map(),
    dealSymbolMap: new Map(),
  })
  deals.forEach(({ symbol, status }, i) => {
    const _id = `deal-${i}`
    bot.deals.set(_id, { deal: { _id, status, symbol: { symbol } } })
    for (const [map, key] of [
      [bot.dealStatusMap, status],
      [bot.dealSymbolMap, symbol],
    ] as const) {
      map.set(key, (map.get(key) ?? new Set()).add(_id))
    }
  })
  bot.cbFunctions = {
    sort: () => 0,
    onFilled: async () => undefined,
    onPartiallyFilled: async () => undefined,
    onCanceled: async () => undefined,
    onNew: async () => undefined,
    onLiquidation: async (o: any) => {
      rec.liquidations.push(o)
    },
  }
  return { bot, rec }
}

const tick = (ms = 1) => new Promise((r) => setTimeout(r, ms))

async function deliver(bot: any, msg: any) {
  void bot.accountCallback(msg)
  await tick(5)
  for (let i = 0; i < 200 && bot.orderQueue.length; i++) {
    await tick(2)
  }
  await tick(5)
  expect(bot.orderQueue.length, 'queue drained').to.equal(0)
}

const said = (rec: { info: string[] }, part: string) =>
  rec.info.filter((m) => m.includes(part))

describe('a liquidation on a pair removed from the bot (spec 636)', () => {
  for (const [name, Helper] of [
    ['dca', DcaHelper],
    ['combo', ComboHelper],
  ] as const) {
    describe(name, () => {
      for (const status of [DCADealStatusEnum.open, DCADealStatusEnum.start]) {
        it(`§1.1 is processed while a deal there is "${status}"`, async () => {
          const { bot, rec } = build(Helper, name, {
            deals: [{ symbol: REMOVED, status }],
          })
          await deliver(bot, report(REMOVED))
          expect(rec.liquidations.map((o) => o.symbol)).to.deep.equal([REMOVED])
        })
      }

      it('§1.1 closes the deal as liquidated, at the liquidation price', async () => {
        const { bot, rec } = build(Helper, name, {
          deals: [{ symbol: REMOVED, status: DCADealStatusEnum.open }],
        })
        bot.recordLiquidationChunk = () => undefined
        bot.venueHoldsPosition = async () => undefined
        bot.venueCloseEvidenceFor = async () => undefined
        bot.linkLiquidationOrderToDeals = async () => undefined
        bot.closeAllDeals = async (...a: any[]) => {
          rec.closed.push(a)
        }
        bot.cbFunctions.onLiquidation = bot.processLiquidationOrder.bind(bot)
        await deliver(bot, report(REMOVED))
        expect(rec.closed.length, 'closes').to.equal(1)
        expect(rec.closed[0][1]).to.equal(REMOVED)
        expect(rec.closed[0][6]).to.equal(0.5)
        expect(rec.closed[0][7]).to.equal('liquidation')
      })

      it('§2.1 is ignored with no open deal there, whatever else is open', async () => {
        const { bot, rec } = build(Helper, name, {
          deals: [
            { symbol: REMOVED, status: DCADealStatusEnum.closed },
            { symbol: LISTED, status: DCADealStatusEnum.open },
          ],
          // the in-memory set can outlive the settings
          pairs: [LISTED, REMOVED],
        })
        await deliver(bot, report(REMOVED))
        expect(rec.liquidations).to.deep.equal([])
        expect(rec.saved, 'order rows').to.deep.equal([])
      })
    })
  }

  for (const [name, Helper] of [
    ['dca', DcaHelper],
    ['combo', ComboHelper],
    ['grid', GridHelper],
  ] as const) {
    it(`§2.2 ${name}: a pair on the list is processed as before`, async () => {
      const { bot, rec } = build(Helper, name)
      await deliver(bot, report(LISTED))
      expect(rec.liquidations.map((o) => o.symbol)).to.deep.equal([LISTED])
      expect(said(rec, 'will be processed in bot').length).to.equal(1)
    })

    it(`§3.1 ${name}: a rejected report is logged with its reason, not as a fee drop`, async () => {
      const { bot, rec } = build(Helper, name, { pairs: [LISTED, REMOVED] })
      await deliver(bot, report(REMOVED))
      expect(rec.liquidations).to.deep.equal([])
      expect(said(rec, 'LATE-FEE-DROP')).to.deep.equal([])
      const lines = said(rec, 'wont be processed in bot')
      expect(lines.length).to.equal(1)
      expect(lines[0]).to.contain(REMOVED).and.to.contain('no open deal')
    })
  }

  it('§3.1 the reason names a report that is not FILLED', async () => {
    const { bot, rec } = build(DcaHelper, 'dca')
    await deliver(bot, report(LISTED, { orderStatus: 'PARTIALLY_FILLED' }))
    expect(rec.liquidations).to.deep.equal([])
    expect(said(rec, 'wont be processed in bot')[0]).to.contain(
      'PARTIALLY_FILLED',
    )
  })

  it('§3.1 the reason names a bot that is not a futures bot', async () => {
    const { bot, rec } = build(DcaHelper, 'dca', { futures: false })
    await deliver(bot, report(LISTED))
    expect(rec.liquidations).to.deep.equal([])
    expect(said(rec, 'wont be processed in bot')[0]).to.contain('not futures')
  })

  it('§3.2 another order whose row is not held still reports its fee drop', async () => {
    const { bot, rec } = build(DcaHelper, 'dca')
    bot.ordersKeys.add('D-TP-1')
    await deliver(
      bot,
      report(LISTED, { newClientOrderId: 'D-TP-1', liquidation: false }),
    )
    expect(said(rec, 'LATE-FEE-DROP D-TP-1').length).to.equal(1)
  })
})
