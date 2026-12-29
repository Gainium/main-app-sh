process.env.NODE_ENV = 'testing'

/** Spec 521 §4.6 — one leverage decision at a time per account and contract. */
import { afterEach, beforeEach, describe, it } from 'mocha'
import { expect } from 'chai'
import { MemoryFundingLockStore } from './fundingLock'
import { PairLeverageLock } from './pairLeverageLock'

describe('spec 521 §4.6 — the pair leverage lock', () => {
  let store: MemoryFundingLockStore
  let lock: PairLeverageLock

  beforeEach(() => {
    store = new MemoryFundingLockStore()
    lock = new PairLeverageLock()
    lock.setStore(store)
  })
  afterEach(() => lock.setStore(null))

  it('the second bot waits until the first one lets go', async () => {
    const first = await lock.acquire('acc', 'BTCUSDT')
    let got = false
    const second = lock.acquire('acc', 'BTCUSDT').then((r) => {
      got = true
      return r
    })
    await new Promise((r) => setTimeout(r, 60))
    expect(got).to.equal(false)
    await first?.()
    expect(await second).to.be.a('function')
  })

  it('another contract or account does not wait', async () => {
    await lock.acquire('acc', 'BTCUSDT')
    expect(await lock.acquire('acc', 'ETHUSDT')).to.be.a('function')
    expect(await lock.acquire('acc2', 'BTCUSDT')).to.be.a('function')
  })

  it('releasing twice does not free the next bot', async () => {
    const first = await lock.acquire('acc', 'BTCUSDT')
    await first?.()
    await lock.acquire('acc', 'BTCUSDT')
    await first?.()
    lock.waitMs = 0
    expect(await lock.acquire('acc', 'BTCUSDT')).to.equal(null)
  })

  it('a lock never let go, or a store that is down, does not block', async () => {
    lock.waitMs = 40
    await lock.acquire('acc', 'BTCUSDT')
    expect(await lock.acquire('acc', 'BTCUSDT')).to.equal(null)
    lock.setStore({
      setNxPx: async () => undefined,
      delIfValue: async () => undefined,
    } as any)
    expect(await lock.acquire('acc', 'BTCUSDT')).to.equal(null)
  })
})
