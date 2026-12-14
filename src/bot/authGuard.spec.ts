process.env.NODE_ENV = 'testing'

/**
 * Which exchange rejections count as a dead credential. The list drives the
 * bot engine's per-account auth cooldown and the hourly fee cron's key-disable,
 * so a wording that is not always a dead key must stay out of it.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { isHardAuthFailure } from './authGuard'
import { apiError, builderFeeNotApproved, getErrorSubType } from './utils'

describe('authGuard — isHardAuthFailure', () => {
  it('Bitget: a deleted key or a wrong passphrase is a dead credential', () => {
    for (const r of [
      'apikey does not exist',
      'Apikey does not exist',
      'apikey/password is incorrect',
    ]) {
      expect(isHardAuthFailure(r), r).to.be.true
    }
  })

  it('Bitget: refusals that are not always the key stay transient', () => {
    for (const r of [
      // one egress IP of the fleet, not the key
      'invalid ip,current request ip 1.2.3.4',
      'sign signature error',
      'user status is abnormal',
      // per-symbol, however close its wording
      'parameter hypeusd does not exist',
      'the symbol has been removed',
    ]) {
      expect(isHardAuthFailure(r), r).to.be.false
    }
  })

  it('Hyperliquid: a revoked builder-fee approval is account-wide', () => {
    expect(isHardAuthFailure('Builder fee has not been approved.')).to.be.true
  })

  // The connector's Aster refusal texts, verbatim
  // (exchange-connector core/src/exchange/exchanges/aster/errors.ts).
  const ASTER_NO_AGENT =
    'Invalid API-key: the Aster API wallet is not approved for this account, was removed, or has expired. Approve it again from your Aster connection in Gainium (No agent found)'
  const ASTER_BUILDER =
    'Aster builder fee has not been approved for Gainium on this account (approval missing, revoked, or below the fee). Approve it again from your Aster connection in Gainium (Fee rate bigger than builder maxFeeRate config.)'
  const ASTER_DEPOSIT =
    'Deposit to Aster first: Aster refuses trading and account calls until the main wallet has made a deposit (This function can only be used after deposit)'
  const ASTER_MULTI_ASSETS =
    'Isolated margin is not available while Multi-Assets mode is on for this Aster account. Use cross margin for this bot, or turn Multi-Assets mode off on Aster (Unable to adjust to isolated-margin mode under the Multi-Assets mode.)'

  it('Aster: a removed, replaced or expired agent and a missing builder approval are account-wide', () => {
    for (const r of [ASTER_NO_AGENT, 'No agent found', ASTER_BUILDER]) {
      expect(isHardAuthFailure(r), r).to.be.true
    }
  })

  it('Aster: refusals the user clears without a new key stay out', () => {
    for (const r of [
      // a deposit clears it; the fee cron would keep the key disabled
      ASTER_DEPOSIT,
      // per bot, not per key
      ASTER_MULTI_ASSETS,
      // seen only on a mis-signed wallet action, never yet on a bot call
      'Signature check failed',
      'Aster request timeout or server error, outcome unknown',
      'Nonce used',
    ]) {
      expect(isHardAuthFailure(r), r).to.be.false
    }
  })

  it('Aster: each refusal lands in its own error subtype', () => {
    expect(getErrorSubType(ASTER_NO_AGENT)).to.equal(apiError)
    expect(getErrorSubType('Signature check failed')).to.equal(apiError)
    expect(getErrorSubType(ASTER_BUILDER)).to.equal(builderFeeNotApproved)
    expect(getErrorSubType(ASTER_DEPOSIT)).to.equal('Balance insufficient')
    expect(getErrorSubType(ASTER_MULTI_ASSETS)).to.equal('Futures Margin')
  })
})
