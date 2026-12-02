import { describe, it } from 'mocha'
import { expect } from 'chai'
import { exchangeMismatch } from './signalPayload'

describe('spec 347 — exchangeMismatch', () => {
  it('treats the TradingView venue as the same venue as its paper account', () => {
    expect(exchangeMismatch('BINANCE', 'paperBinanceUsdm')).to.equal(false)
    expect(exchangeMismatch('BINANCE', 'paperBinance')).to.equal(false)
    expect(exchangeMismatch('BYBIT', 'paperBybitLinear')).to.equal(false)
    // The dashboard's test signal names the bot's own exchange.
    expect(exchangeMismatch('PAPERBINANCEUSDM', 'paperBinanceUsdm')).to.equal(
      false,
    )
  })
  it('keeps live venues matching and flags a different venue', () => {
    expect(exchangeMismatch('BINANCE', 'binanceUsdm')).to.equal(false)
    expect(exchangeMismatch('BYBIT', 'paperBinanceUsdm')).to.equal(true)
    expect(exchangeMismatch('BYBIT', 'binanceUsdm')).to.equal(true)
  })
})
