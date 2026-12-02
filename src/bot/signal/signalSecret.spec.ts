process.env.NODE_ENV = 'testing'

/**
 * Spec 347 — the per-bot Signal Bot secret: generated with the crypto RNG,
 * encrypted at rest, compared in constant time, refused with a reason when
 * missing or wrong, and never kept in a log.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  SIGNAL_SECRET_CHARS,
  SIGNAL_SECRET_MISMATCH,
  SIGNAL_SECRET_MISSING,
  newSignalSecret,
  openSignalSecret,
  redactSecretIn,
  sealSignalSecret,
  secretsMatch,
  signalSecretRefusal,
} from './signalSecret'

describe('spec 347 — Signal Bot secret', () => {
  it('generates 40 url-safe random characters, never the same twice', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 200; i++) {
      const s = newSignalSecret()
      expect(s).to.have.length(SIGNAL_SECRET_CHARS)
      expect(s).to.match(/^[A-Za-z0-9_-]+$/)
      seen.add(s)
    }
    expect(seen.size).to.equal(200)
    expect(SIGNAL_SECRET_CHARS).to.be.at.least(32)
  })

  it('is stored encrypted, never in clear, and reads back', () => {
    const s = newSignalSecret()
    const sealed = sealSignalSecret(s)
    expect(sealed).not.to.contain(s)
    expect(openSignalSecret(sealed)).to.equal(s)
    expect(openSignalSecret(undefined)).to.equal(undefined)
    expect(openSignalSecret('')).to.equal(undefined)
  })

  it('compares in constant time (digests), any lengths', () => {
    expect(secretsMatch('abc', 'abc')).to.equal(true)
    expect(secretsMatch('abc', 'abd')).to.equal(false)
    expect(secretsMatch('a', 'a'.repeat(100))).to.equal(false)
  })

  it('missing / unrendered / wrong secret → the reasons; right one passes', () => {
    const s = newSignalSecret()
    expect(signalSecretRefusal(undefined, s)).to.equal(SIGNAL_SECRET_MISSING)
    expect(signalSecretRefusal('', s)).to.equal(SIGNAL_SECRET_MISSING)
    expect(signalSecretRefusal(42, s)).to.equal(SIGNAL_SECRET_MISSING)
    expect(signalSecretRefusal('{{secret}}', s)).to.equal(SIGNAL_SECRET_MISSING)
    expect(signalSecretRefusal('nope', s)).to.equal(SIGNAL_SECRET_MISMATCH)
    expect(signalSecretRefusal(s, undefined)).to.equal(SIGNAL_SECRET_MISMATCH)
    expect(signalSecretRefusal(s, s)).to.equal(undefined)
    expect(signalSecretRefusal(` ${s} `, s)).to.equal(undefined)
    expect(SIGNAL_SECRET_MISSING).to.equal('Signal secret missing')
    expect(SIGNAL_SECRET_MISMATCH).to.equal('Signal secret does not match')
  })

  it('a regenerated secret refuses the old one', () => {
    const old = newSignalSecret()
    const next = newSignalSecret()
    expect(signalSecretRefusal(old, next)).to.equal(SIGNAL_SECRET_MISMATCH)
    expect(signalSecretRefusal(next, next)).to.equal(undefined)
  })

  it('redacts a secret in JSON text and wherever it appears', () => {
    const s = newSignalSecret()
    const text = `{"uuid":"u","secret":"${s}","x":1} also ${s}`
    const out = redactSecretIn(text, s)
    expect(out).not.to.contain(s)
    expect(out).to.contain('"secret":"[redacted]"')
  })
})
