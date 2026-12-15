process.env.NODE_ENV = 'testing'

/**
 * Spec 437 — a Combo deal's level counter counts levels, not refill rows.
 *
 * A Combo level re-opens when its minigrid closes and fills again, leaving a
 * second FILLED entry row for the same level. A deal-settings edit rebuilds
 * the book (`rebuildDealOrders` without `keepLevels`) and a reload recounts
 * (`restoreWork`); both counted rows, so a deal with 7 levels filled — levels
 * 2, 3 and 5 refilled twice each — reported 13 of 13 and stopped being watched
 * for its next level.
 *
 * Drives the real helper off the DCA helper over a fake base. Fixture ids are
 * synthetic.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import {
  ActionsEnum,
  BotStatusEnum,
  DCADealStatusEnum,
  ExchangeEnum,
  TypeOrderEnum,
} from '../../../types'
import { comboRecountLevels } from './comboDealLevels'

const DEAL_ID = '000000000000000000000d37'
const BOT_ID = '000000000000000000000b37'
const SYMBOL = 'ZECUSDT'

let seq = 0
const row = (typeOrder: TypeOrderEnum, dcaLevel: number, extra = {}) => ({
  clientOrderId: `CMB-RO-${++seq}`,
  typeOrder,
  dcaLevel,
  status: 'FILLED',
  executedQty: '1',
  origQty: '1',
  dealId: DEAL_ID,
  ...extra,
})

/** Base + levels 2..7 filled once, levels 2, 3 and 5 refilled twice: 13 rows. */
const refilledRows = () => [
  row(TypeOrderEnum.dealStart, 1),
  ...[2, 3, 4, 5, 6, 7].map((l) => row(TypeOrderEnum.dealRegular, l)),
  ...[2, 3, 5, 2, 3, 5].map((l) => row(TypeOrderEnum.dealRegular, l)),
]

/** A ladder of 9 DCA levels (2..10): 10 levels with the base. */
const ladder = () =>
  [2, 3, 4, 5, 6, 7, 8, 9, 10].map((l) => ({
    type: TypeOrderEnum.dealRegular,
    dcaLevel: l,
    price: 100 - l,
    qty: 1,
    side: 'BUY',
  }))

class FakeBase {
  botId = BOT_ID
  data: any = {
    status: BotStatusEnum.open,
    settings: { type: 'regular', pair: [SYMBOL] },
    exchange: ExchangeEnum.okxLinear,
    paperContext: false,
  }
  shouldProceed() {
    return true
  }
  constructor(..._a: any[]) {}
}

const buildBot = (rows: any[], dealExtra: any = {}) => {
  const deal: any = {
    deal: {
      _id: DEAL_ID,
      botId: BOT_ID,
      status: DCADealStatusEnum.open,
      symbol: { symbol: SYMBOL },
      settings: {},
      action: ActionsEnum.useOppositeBalance,
      lastFilledLevel: 7,
      levels: { complete: 7, all: 10 },
      initialPrice: 100,
      lastPrice: 95,
      ...dealExtra,
    },
    initialOrders: ladder(),
    currentOrders: [],
  }
  class TestBot extends Helper {
    combo = true
    saved: any[] = []
    getDeal(id?: string) {
      return id === DEAL_ID ? deal : undefined
    }
    getOrdersByStatusAndDealId() {
      return rows
    }
    async cancelAllOrder() {
      return []
    }
    rebuildFoundTpFilled() {
      return false
    }
    async createInitialDealOrders() {
      return ladder()
    }
    async createCurrentDealOrders() {
      return ladder()
    }
    getDealInitialOrders() {
      return ladder()
    }
    async getCommDeal() {
      return 0
    }
    updateDealBalances() {}
    async getOrdersToRestartAfterSettingsUpdate() {
      return []
    }
    async placeOrders() {}
    resendPendingFunds() {}
    saveDeal(_d: any, update: any) {
      this.saved.push(update)
      // The post-save re-arming is not under test.
      return new Promise(() => undefined)
    }
    handleLog() {}
    handleDebug() {}
  }
  return { bot: new TestBot() as any, deal }
}

const loadModule = createRequire(__filename)
let Helper: any

describe('combo deal level counter counts levels, not refill rows (spec 437)', () => {
  before(function () {
    // One ts-node compile of the helper module.
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })

  it('§2.1 a book rebuild counts 7 levels, not 13 rows', async () => {
    const rows = refilledRows()
    expect(rows).to.have.length(13)
    const { bot, deal } = buildBot(rows, { levels: { complete: 7, all: 10 } })
    await bot.rebuildDealOrders(deal, DEAL_ID)
    expect(deal.deal.levels).to.deep.equal({ complete: 7, all: 10 })
    expect(bot.saved[0].levels).to.deep.equal({ complete: 7, all: 10 })
  })

  it('§2.2 the reload recount (restoreWork) gives the same 7', () => {
    const { bot, deal } = buildBot(refilledRows())
    expect(bot.recountComboLevels(deal)).to.deep.equal({
      complete: 7,
      all: 10,
    })
  })

  it('§2.3 the deal stays watched for its next DCA level', async () => {
    const { bot, deal } = buildBot(refilledRows())
    await bot.rebuildDealOrders(deal, DEAL_ID)
    expect(bot.isDealForDCALevelCheck(deal)).to.equal(true)
  })

  it('§2.4 never below the deepest level the fill path booked', () => {
    const { bot, deal } = buildBot(
      [row(TypeOrderEnum.dealStart, 1), row(TypeOrderEnum.dealRegular, 2)],
      { lastFilledLevel: 4 },
    )
    expect(bot.recountComboLevels(deal).complete).to.equal(4)
  })

  it('§2.5 an add-funds fill is not a level; its entry widens `all`', () => {
    const { bot, deal } = buildBot(
      [
        ...refilledRows(),
        row(TypeOrderEnum.dealRegular, 0, {
          clientOrderId: 'CMB-ROA-1',
          addFundsId: 'f1',
          dcaLevel: undefined,
        }),
      ],
      { funds: [{ price: 90, qty: 1, id: 'f1' }] },
    )
    expect(bot.recountComboLevels(deal)).to.deep.equal({
      complete: 7,
      all: 11,
    })
  })

  /**
   * §2.7 — the shape of a live Combo deal with 33 active minigrids: the base
   * order covered levels 2..34 at open, so the deal opened 34 of 34. Each
   * hidden level left a CANCELED row (executedQty set to the level's size) and
   * never a FILLED one; `lastFilledLevel` stays 1.
   */
  const hiddenLadder = (levels: number[]) =>
    levels.map((l) => ({
      type: TypeOrderEnum.dealRegular,
      dcaLevel: l,
      price: 100 - l,
      qty: 1,
      side: 'BUY',
      hide: true,
    }))
  const range = (a: number, b: number) =>
    Array.from({ length: b - a + 1 }, (_, i) => a + i)
  const hiddenOpenRows = () => [
    row(TypeOrderEnum.dealStart, 1),
    ...range(2, 34).map((l) =>
      row(TypeOrderEnum.dealRegular, l, {
        status: 'CANCELED',
        executedQty: '0.5',
      }),
    ),
  ]
  const hiddenOpenBot = (exchange: ExchangeEnum) => {
    const { bot, deal } = buildBot(hiddenOpenRows(), {
      lastFilledLevel: 1,
      levels: { complete: 34, all: 34 },
      ignoreLevels: [],
    })
    bot.data = { ...bot.data, exchange }
    deal.initialOrders = hiddenLadder(range(2, 34))
    return { bot, deal }
  }

  it('§2.7 hidden levels the base covered count: 34 of 34, not 1 of 34', () => {
    const { bot, deal } = hiddenOpenBot(ExchangeEnum.kucoin)
    expect(bot.recountComboLevels(deal)).to.deep.equal({
      complete: 34,
      all: 34,
    })
  })

  it('§2.7 a deal-settings save (book rebuild) keeps 34 of 34', async () => {
    const { bot, deal } = hiddenOpenBot(ExchangeEnum.kucoin)
    const ladder34 = hiddenLadder(range(2, 34))
    bot.createInitialDealOrders = async () => ladder34
    bot.getDealInitialOrders = () => ladder34
    await bot.rebuildDealOrders(deal, DEAL_ID)
    expect(deal.deal.levels).to.deep.equal({ complete: 34, all: 34 })
    expect(bot.saved[0].levels).to.deep.equal({ complete: 34, all: 34 })
  })

  it('§2.7 on Bybit (CANCELED rows with a fill count too) still 34 of 34', () => {
    const { bot, deal } = hiddenOpenBot(ExchangeEnum.bybit)
    expect(bot.recountComboLevels(deal)).to.deep.equal({
      complete: 34,
      all: 34,
    })
  })

  it('§2.7 a hidden level whose minigrid closed is no longer hidden: not counted', () => {
    const { bot, deal } = hiddenOpenBot(ExchangeEnum.kucoin)
    // Level 34 re-opened (in ignoreLevels): the ladder rebuild marks it visible.
    deal.initialOrders = [
      ...hiddenLadder(range(2, 33)),
      { ...hiddenLadder([34])[0], hide: false },
    ]
    expect(bot.recountComboLevels(deal)).to.deep.equal({
      complete: 33,
      all: 34,
    })
  })

  it('§2.7 a deal without hidden levels is unchanged: 7 of 9', () => {
    // Base + levels 2..7 filled, 2, 3 and 5 refilled; no active minigrids; a
    // ladder of levels 2..9.
    const { bot, deal } = buildBot(
      [
        ...refilledRows(),
        row(TypeOrderEnum.dealRegular, 8, {
          status: 'CANCELED',
          executedQty: '0',
        }),
      ],
      { ignoreLevels: [3, 2, 5] },
    )
    deal.initialOrders = ladder().filter((o) => o.dcaLevel <= 9)
    expect(bot.recountComboLevels(deal)).to.deep.equal({
      complete: 7,
      all: 9,
    })
  })

  it('§2.6 a child deal counts its inherited base once', () => {
    expect(
      comboRecountLevels({
        rows: [
          row(TypeOrderEnum.dealStart, 1),
          row(TypeOrderEnum.dealRegular, 2),
          row(TypeOrderEnum.dealRegular, 2),
        ] as any,
        hasParent: true,
        ladderLevels: [2, 3],
        addFunds: 0,
      }),
    ).to.deep.equal({ complete: 2, all: 3 })
  })
})
