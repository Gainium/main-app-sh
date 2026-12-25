process.env.NODE_ENV = 'testing'

/** Spec 452 §2: which bots and moments hand an alert to the sender. */
import { afterEach, beforeEach, describe, it } from 'mocha'
import { expect } from 'chai'
import { setAlertPublisher } from '../notifications/publisher'
import type { AlertEvent } from '../notifications/events'
import { DCATypeEnum, OrderSideEnum, TerminalDealTypeEnum } from '../../types'
import MainBot from './main'
import createDCABotHelper from './dcaHelper'
import createBotHelper from './helper'

const DCA = createDCABotHelper(MainBot as never) as any
const Grid = createBotHelper(MainBot as never) as any

describe('self-hosted alerts: the bot hooks (spec 452)', () => {
  let sent: AlertEvent[]
  beforeEach(() => {
    sent = []
    setAlertPublisher(async (e) => void sent.push(e))
  })
  afterEach(() => setAlertPublisher(null))

  const make = (proto: any, over: any = {}, settings: any = {}) =>
    Object.assign(Object.create(proto), {
      botId: 'leg',
      userId: 'u1',
      finishLoad: true,
      data: { settings: { name: 'My bot', ...settings }, ...over },
    })
  const deal: any = {
    _id: 'd1',
    symbol: { symbol: 'BTCUSDT' },
    avgPrice: 100,
    lastPrice: 110,
    profit: { total: 10, totalUsd: 10.004 },
    usage: { current: { base: 1, quote: 100 }, max: { base: 1, quote: 100 } },
  }
  const order: any = {
    side: OrderSideEnum.buy,
    executedQty: '1',
    price: '100',
    baseAsset: 'BTC',
  }

  it('an error names the bot; a hedge leg answers for its wrapper', () => {
    make(DCA.prototype, { parentBotId: 'wrapper' }).cbEmit(
      true,
      'No funds',
      'X',
    )
    expect(sent[0]).to.deep.include({
      kind: 'botError',
      botId: 'wrapper',
      title: 'Bot error: X',
      lines: ['No funds', 'Bot: My bot'],
    })
  })

  it('paper, simple terminal and still-loading bots send nothing', async () => {
    const quiet = [
      make(DCA.prototype, { paperContext: true }),
      make(
        DCA.prototype,
        {},
        {
          type: DCATypeEnum.terminal,
          terminalDealType: TerminalDealTypeEnum.simple,
        },
      ),
    ]
    for (const b of quiet) {
      b.cbEmit(true, 'x')
      await b.sendDealOpenedAlert(deal, order)
      await b.sendMaxDealsReachedAlert('bot', 'X', 1, 1)
    }
    const loading = make(DCA.prototype)
    loading.finishLoad = false
    loading.cbEmit(true, 'x')
    expect(sent).to.have.length(0)
  })

  it('deal started and DCA order filled', async () => {
    const b = make(DCA.prototype)
    b.getAggregatedSettings = async () => ({})
    b.dcaLadderSize = () => 5
    await b.sendDealOpenedAlert(deal, order)
    await b.sendDcaOrderFilledAlert(deal, order, 2)
    await b.sendDcaOrderFilledAlert(deal, order, 0)
    expect(sent.map((e) => e.kind)).to.deep.equal([
      'dealStarted',
      'dcaOrderFilled',
    ])
    expect(sent[0].lines[0]).to.equal('Bought 1 BTC at 100')
    expect(sent[1].lines[0]).to.equal('DCA order 2 of 5')
  })

  it('deal closed carries the net profit and its percent', async function () {
    this.timeout(15_000)
    const b = make(DCA.prototype)
    Object.defineProperty(b, 'futures', { value: false })
    Object.defineProperty(b, 'coinm', { value: false })
    Object.defineProperty(b, 'isLong', { value: true })
    b.math = { round: (n: number, p = 2) => +n.toFixed(p) }
    b.comboBasedOn = async () => 'full'
    b.profitBase = async () => false
    b.getExchangeInfo = async () => ({ priceAssetPrecision: 1 })
    await b.sendDealClosedAlert(deal, { ...order, price: '110' })
    // the hook is delayed (it waits for the deal's last write)
    for (let i = 0; i < 80 && !sent.length; i++) {
      await new Promise((r) => setTimeout(r, 100))
    }
    expect(sent[0].kind).to.equal('dealClosedWithPnL')
    expect(sent[0].lines.slice(0, 2)).to.deep.equal([
      'Profit: 10 USD (10%)',
      'Exit price: 110',
    ])
  })

  it('deal closed with fees in another token: the percent is net too', async function () {
    this.timeout(15_000)
    const b = make(DCA.prototype)
    Object.defineProperty(b, 'futures', { value: false })
    Object.defineProperty(b, 'coinm', { value: false })
    Object.defineProperty(b, 'isLong', { value: true })
    b.math = { round: (n: number, p = 2) => +n.toFixed(p) }
    b.comboBasedOn = async () => 'full'
    b.profitBase = async () => false
    b.getExchangeInfo = async () => ({ priceAssetPrecision: 1 })
    const net = {
      ...deal,
      _id: 'dealWithTokenFees',
      status: 'closed',
      flags: ['feeByAsset'],
      feeByAsset: [{ asset: 'BNB', total: 0.01, totalUsd: 4 }],
      profit: { ...deal.profit, totalUsd: deal.profit.total - 4 },
    }
    await b.sendDealClosedAlert(net, { ...order, price: '110' })
    for (let i = 0; i < 80 && !sent.length; i++) {
      await new Promise((r) => setTimeout(r, 100))
    }
    expect(sent[0].lines[0]).to.equal('Profit: 6 USD (6%)')
  })

  it('price out of range once a day, and the day is stored', async () => {
    const b = make(Grid.prototype, {}, { lowPrice: 1, topPrice: 2 })
    const writes: any[] = []
    b.updateData = (d: any) => writes.push(d)
    await b.onPriceOutOfRange({ symbol: 'X', price: 3 })
    await b.onPriceOutOfRange({ symbol: 'X', price: 3 })
    expect(sent).to.have.length(1)
    expect(writes).to.have.length(1)
  })

  it('no publisher (every other edition): nothing is computed', async () => {
    setAlertPublisher(null)
    const b = make(DCA.prototype)
    b.comboBasedOn = () => {
      throw new Error('must not run')
    }
    await b.sendDealOpenedAlert(deal, order)
    b.cbEmit(true, 'x')
    expect(b.alertsOn).to.equal(false)
  })
})
