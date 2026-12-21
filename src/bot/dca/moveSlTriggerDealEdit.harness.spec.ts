process.env.NODE_ENV = 'testing'

/**
 * A deal edit that does not touch the stop loss leaves move stop loss on.
 *
 * `slChangedByUser` switches move stop loss off for a deal, so a stop loss a
 * person set by hand is not overwritten when the trigger is crossed. It was
 * computed as "the patch's `slPerc` differs from the deal's", which is also
 * true when the patch has no `slPerc` at all: changing only the move stop
 * loss trigger (or any other setting) on an open deal switched move stop loss
 * off, and the stop stayed where it was when the price crossed the trigger.
 *
 * Drives the REAL `updateDealSettings` and `isDealForMoveSl`; the exchange
 * boundary is stubbed. Fixture ids are synthetic — this file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { BotType, DCADealStatusEnum } from '../../../types'

const BOT_ID = '000000000000000000000b53'
const DEAL_ID = '000000000000000000000d53'
const SYMBOL = 'BTCUSDT'

let Helper: any

const BOT_SETTINGS = {
  tpPerc: '2',
  useTp: true,
  ordersCount: 0,
  orderSize: '10',
  useDca: false,
  useSl: true,
  slPerc: '-1',
  moveSL: true,
  moveSLTrigger: '0.5',
  moveSLValue: '0.1',
  trailingSl: false,
  useMultiSl: false,
  useFixedSLPrices: false,
  dealCloseConditionSL: 'tp',
}

const buildBot = (dealSettings: Record<string, unknown> = {}) => {
  const deal = {
    deal: {
      _id: DEAL_ID,
      botId: BOT_ID,
      status: DCADealStatusEnum.open,
      symbol: { symbol: SYMBOL },
      settings: { ...BOT_SETTINGS, avgPrice: 47140, ...dealSettings } as any,
      avgPrice: 47140,
      initialPrice: 47140,
      lastPrice: 47000,
      levels: { complete: 1, all: 1 },
    },
    initialOrders: [] as any[],
    currentOrders: [] as any[],
  }
  class TestBot extends (Helper as any) {
    botId = BOT_ID
    botType = BotType.dca
    data: any = { settings: { ...BOT_SETTINGS }, exchange: 'bybitUsdm' }
    getDeal(id?: string) {
      return id === DEAL_ID ? deal : undefined
    }
    async rebuildDealOrders() {}
    async fundAddedDcaOrders() {
      return true
    }
    saveDeal() {
      return Promise.resolve()
    }
    async afterDealUpdate() {}
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
  }
  const bot = new (TestBot as any)()
  return { bot, deal }
}

describe('a deal edit that does not touch the stop loss keeps move stop loss on', () => {
  before(function () {
    this.timeout(240000)
    Helper = createRequire(__filename)('../dcaHelper').default()
  })

  it('the deal is watched for move stop loss before any edit', async () => {
    const { bot, deal } = buildBot()
    expect(await bot.isDealForMoveSl(deal)).to.equal(true)
  })

  // The patch the dashboard sends when only the trigger is changed.
  it('a trigger-only edit does not mark the stop loss as changed by the user', async () => {
    const { bot, deal } = buildBot()
    await bot.updateDealSettings(DEAL_ID, { moveSLTrigger: '0.45' })
    expect(deal.deal.settings.moveSLTrigger).to.equal('0.45')
    expect(!!deal.deal.settings.slChangedByUser).to.equal(false)
    expect(await bot.isDealForMoveSl(deal)).to.equal(true)
  })

  it('an edit of an unrelated setting does not either', async () => {
    const { bot, deal } = buildBot()
    await bot.updateDealSettings(DEAL_ID, { tpPerc: '3' })
    expect(!!deal.deal.settings.slChangedByUser).to.equal(false)
    expect(await bot.isDealForMoveSl(deal)).to.equal(true)
  })

  it('a patch carrying the same stop loss does not either', async () => {
    const { bot, deal } = buildBot()
    await bot.updateDealSettings(DEAL_ID, { slPerc: '-1', tpPerc: '3' })
    expect(!!deal.deal.settings.slChangedByUser).to.equal(false)
  })

  it('a changed stop loss is still marked as changed by the user', async () => {
    const { bot, deal } = buildBot()
    await bot.updateDealSettings(DEAL_ID, { slPerc: '-2' })
    expect(deal.deal.settings.slChangedByUser).to.equal(true)
    expect(await bot.isDealForMoveSl(deal)).to.equal(false)
  })

  // A stop loss set by hand earlier must not be handed back to move stop
  // loss by a later edit that does not mention it.
  it('an earlier hand-set stop loss stays marked after a trigger-only edit', async () => {
    const { bot, deal } = buildBot({ slPerc: '-2', slChangedByUser: true })
    await bot.updateDealSettings(DEAL_ID, { moveSLTrigger: '0.45' })
    expect(deal.deal.settings.slChangedByUser).to.equal(true)
    expect(await bot.isDealForMoveSl(deal)).to.equal(false)
  })

  it('a reset clears it', async () => {
    const { bot, deal } = buildBot({ slPerc: '-2', slChangedByUser: true })
    await bot.updateDealSettings(DEAL_ID, { ...BOT_SETTINGS }, true)
    expect(deal.deal.settings.slChangedByUser).to.equal(false)
  })
})
