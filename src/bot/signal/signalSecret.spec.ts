process.env.NODE_ENV = 'testing'

/**
 * Spec 347 — the per-bot Signal Bot secret: generated with the crypto RNG,
 * encrypted at rest, compared in constant time, refused with a reason when
 * missing or wrong, and never kept in a log.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { setCredentialSealer } from '../../utils/credentialSealer'
import { setCredentialResolver } from '../../utils/credentialResolver'
import {
  SIGNAL_SECRET_CHARS,
  SIGNAL_SECRET_MISMATCH,
  SIGNAL_SECRET_MISSING,
  newSignalSecret,
  openSignalSecret,
  redactSecretIn,
  sealSignalSecret,
  sealSignalSecretLocal,
  secretsMatch,
  signalSecretNeedsReseal,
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

  it('is stored encrypted, never in clear, and reads back', async () => {
    const s = newSignalSecret()
    const sealed = await sealSignalSecret(s, { userId: 'u', botId: 'b' })
    expect(sealed).not.to.contain(s)
    expect(await openSignalSecret(sealed)).to.equal(s)
    expect(await openSignalSecret(sealSignalSecretLocal(s))).to.equal(s)
    expect(await openSignalSecret(undefined)).to.equal(undefined)
    expect(await openSignalSecret('')).to.equal(undefined)
    // No host sealer: nothing is due an upgrade.
    expect(signalSecretNeedsReseal(sealed)).to.equal(false)
  })

  it('uses the host sealer when it has one, and flags local values for upgrade', async () => {
    const store = new Map<string, string>()
    setCredentialResolver({
      canResolve: (v: string) => store.has(v),
      resolve: async (v: string) => store.get(v)!,
    } as never)
    setCredentialSealer({
      sealConnection: async () => {
        throw new Error('unused')
      },
      sealApiSecret: async () => {
        throw new Error('unused')
      },
      sealSignalSecret: async (id, plain) => {
        const blob = `host:${id.userId}:${id.botId}:${store.size}`
        store.set(blob, plain)
        return blob
      },
    })
    try {
      const s = newSignalSecret()
      const local = sealSignalSecretLocal(s)
      expect(signalSecretNeedsReseal(local)).to.equal(true)
      const host = await sealSignalSecret(s, { userId: 'u1', botId: 'b1' })
      expect(host.startsWith('host:u1:b1:')).to.equal(true)
      expect(signalSecretNeedsReseal(host)).to.equal(false)
      expect(await openSignalSecret(host)).to.equal(s)
      expect(await openSignalSecret(local)).to.equal(s)
    } finally {
      setCredentialSealer(null)
      setCredentialResolver(null)
    }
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
