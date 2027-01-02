import { expect } from 'chai'
import {
  canceledShortRemainderMessage,
  unaffordableShortRemainderMessage,
} from './closeSweepShortfall'
import {
  closeHeldAgainstMessage,
  dcaOrderHeldMessage,
  opposingNewDealRefusal,
} from './opposingNetPosition'
import { closeFoundLessPositionMessage } from './sharedSymbolPosition'
import { getErrorSubType } from '../utils'

/** Spec 386: alert texts state recorded facts, never an unobserved cause. */
describe('spec 386 bot alerts state recorded facts, not causes', () => {
  const short = {
    dealId: 'd1',
    symbol: 'WIFUSDT',
    baseAsset: 'WIF',
    quoteAsset: 'USDT',
    unbought: 87.39,
    need: 9.81,
    free: 0.0017,
  }
  const holder = { dealId: 'd2', botName: 'B' }

  it('§1.2.1 an unaffordable short remainder claims no buy was sent', () => {
    const t = unaffordableShortRemainderMessage(short)
    expect(t).to.contain('87.39 WIF not bought back')
    expect(t).to.contain('no fill is recorded')
    expect(t).to.not.match(/market buy|did not fill/)
    expect(t).to.contain('0.0017 USDT free')
  })

  it('spec 524 §3.4 a balance that covers the buy-back is not called short', () => {
    const t = unaffordableShortRemainderMessage({ ...short, free: 12.5 })
    expect(t).to.contain(
      'the account has 12.5 USDT free, but the buy-back order was refused.',
    )
    expect(t).to.not.contain('USDT short')
  })

  it('spec 399 §1.1.5 a rest too small to order is not called refused or short', () => {
    const t = unaffordableShortRemainderMessage({
      ...short,
      free: 12.5,
      belowMinimum: true,
    })
    expect(t).to.contain('the account has 12.5 USDT free')
    expect(t).to.contain('below the exchange minimum for an order')
    expect(t).to.not.match(/USDT short|refused/)
  })

  it('§1.1 both short remainder texts say the coins are owed by our records', () => {
    for (const t of [
      unaffordableShortRemainderMessage(short),
      canceledShortRemainderMessage(short),
    ]) {
      expect(t).to.contain("By this deal's records")
      expect(t).to.not.contain('The short is still open on the account')
    }
  })

  it('§1.2.2 less position than booked names no other bot or manual close', () => {
    const t = closeFoundLessPositionMessage({
      dealId: 'd',
      symbol: 'BTCUSDT',
      baseAsset: 'BTC',
      booked: 1,
      sold: 0.5,
      missing: 0.5,
      venue: 0,
    })
    expect(t).to.not.match(/Something else|another bot|manual close/)
    expect(t).to.contain('Check the position on the exchange')
  })

  it('§1.2.3 refusals from an opposite deal say it is in our records', () => {
    const texts = [
      opposingNewDealRefusal({
        symbol: 'BTCUSDT',
        side: 'LONG',
        heldSide: 'SHORT',
        holder,
      }),
      dcaOrderHeldMessage({
        symbol: 'BTCUSDT',
        side: 'LONG',
        hold: { hold: true, why: 'deal', heldSide: 'SHORT' },
        holder,
      }),
    ]
    for (const t of texts) {
      expect(t).to.contain('our records show an open SHORT deal')
      expect(t).to.not.contain('would only net against')
    }
  })

  it('§1.2.4 a close held against the venue quotes the venue, no bots', () => {
    const t = closeHeldAgainstMessage({
      dealId: 'd',
      symbol: 'BTCUSDT',
      side: 'LONG',
      heldSide: 'SHORT',
      reason: 'ReduceOnly Order is rejected',
    })
    expect(t).to.contain('the exchange reports')
    expect(t).to.not.contain('bots share')
    // §1.3: the classification the raise path relies on is unchanged.
    expect(getErrorSubType(t)).to.equal('Futures position')
  })
})
