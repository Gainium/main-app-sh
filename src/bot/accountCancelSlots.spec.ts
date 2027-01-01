process.env.NODE_ENV = 'testing'

/**
 * Spec: `specs/539.a-stop-loss-close-does-not-queue-behind-dca-cancels.md`
 * §1.1.2, §1.1.3, §1.1.6. Run: `npm test` (mocha) from core/.
 */
import { expect } from 'chai'
import sinon from 'sinon'
import {
  ACCOUNT_CANCEL_SLOTS,
  AccountCancelSlots,
  CANCEL_SLOT_TTL_MS,
  CANCEL_SLOT_WAIT_MS,
} from './accountCancelSlots'
import { MemoryFundingLockStore } from './fundingLock'

describe('the cancel places of an account (spec 539)', () => {
  let clock: sinon.SinonFakeTimers
  beforeEach(() => {
    clock = sinon.useFakeTimers({ now: Date.UTC(2026, 0, 5) })
  })
  afterEach(() => clock.restore())

  /** Runs `n` cancels of `ms` each through the given processes, in turn. */
  const run = (
    processes: AccountCancelSlots[],
    n: number,
    ms: number,
    account = 'a',
  ) => {
    const out = { now: 0, most: 0, starts: [] as number[], done: 0 }
    const from = Date.now()
    for (let i = 0; i < n; i++) {
      void (async () => {
        const release = await processes[i % processes.length].acquire(account)
        out.starts.push(Date.now() - from)
        out.most = Math.max(out.most, ++out.now)
        await new Promise((r) => setTimeout(r, ms))
        out.now--
        out.done++
        release()
        release()
      })()
    }
    return out
  }
  const slots = (store: any) => {
    const s = new AccountCancelSlots()
    s.setStore(store)
    return s
  }

  it('§1.1.2 two processes share the 4 places of an account', async () => {
    const store = new MemoryFundingLockStore()
    const r = run([slots(store), slots(store)], 12, 750)
    await clock.tickAsync(5000)
    expect(r.done).to.equal(12)
    expect(r.most).to.equal(ACCOUNT_CANCEL_SLOTS)
  })

  it('§1.1.2 another account has places of its own', async () => {
    const one = slots(new MemoryFundingLockStore())
    run([one], 4, 5000)
    await clock.tickAsync(10)
    const other = run([one], 4, 100, 'b')
    await clock.tickAsync(200)
    expect(other.done).to.equal(4)
  })

  it('§1.1.3 quick cancels start at most 8 times in a second', async () => {
    const r = run([slots(new MemoryFundingLockStore())], 24, 20)
    await clock.tickAsync(8000)
    expect(r.done).to.equal(24)
    for (const t of r.starts) {
      const second = r.starts.filter((x) => x >= t && x < t + 1000)
      expect(second.length).to.be.at.most(8)
    }
  })

  it('§1.1.3 the caller does not wait for its place to be handed on', async () => {
    const s = slots(new MemoryFundingLockStore())
    const release = await s.acquire('a')
    expect(release()).to.equal(undefined)
  })

  for (const [name, store] of Object.entries({
    'does not answer': {
      setNxPx: () => new Promise(() => undefined),
      delIfValue: () => new Promise(() => undefined),
    },
    'is not ready': {
      setNxPx: async () => undefined,
      delIfValue: async () => undefined,
    },
    'throws at once': {
      setNxPx: () => {
        throw new Error('no connection')
      },
      delIfValue: () => {
        throw new Error('no connection')
      },
    },
  })) {
    it(`§1.1.6 the cap is kept inside the process when Redis ${name}`, async () => {
      const r = run([slots(store)], 8, 750)
      await clock.tickAsync(3000)
      expect(r.done).to.equal(8)
      expect(r.most).to.equal(ACCOUNT_CANCEL_SLOTS)
    })
  }

  it('§1.1.6 a place Redis granted too late is given back', async () => {
    const real = new MemoryFundingLockStore()
    const s = slots({
      setNxPx: async (k: string, v: string, ttl: number) => {
        await new Promise((r) => setTimeout(r, 800))
        return real.setNxPx(k, v, ttl)
      },
      delIfValue: (k: string, v: string) => real.delIfValue(k, v),
    })
    run([s], 1, 100)
    await clock.tickAsync(2000)
    expect(real.held(s.key('a', 0))).to.equal(false)
  })

  it('§1.1.6 a cancel goes without a place after 10 s', async () => {
    const r = run(
      [slots({ setNxPx: async () => false, delIfValue: async () => false })],
      1,
      10,
    )
    await clock.tickAsync(CANCEL_SLOT_WAIT_MS - 100)
    expect(r.starts).to.have.length(0)
    await clock.tickAsync(200)
    expect(r.starts).to.have.length(1)
  })

  it('§1.1.6 the places of a dead process lapse', async () => {
    const store = new MemoryFundingLockStore()
    const dead = slots(store)
    for (let i = 0; i < 4; i++) await dead.acquire('a')
    await clock.tickAsync(CANCEL_SLOT_TTL_MS)
    const r = run([slots(store)], 1, 10)
    await clock.tickAsync(100)
    expect(r.done).to.equal(1)
  })
})
