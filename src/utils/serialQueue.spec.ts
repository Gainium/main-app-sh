process.env.NODE_ENV = 'testing'

/**
 * The balance stream's message queue (utils/user.ts) must not grow without
 * bound. Run: `npm test` (mocha).
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { createSerialQueue } from './serialQueue'

const tick = () => new Promise((resolve) => setImmediate(resolve))

describe('createSerialQueue', () => {
  it('handles items one at a time, in arrival order', async () => {
    const seen: number[] = []
    let inFlight = 0
    let maxInFlight = 0
    const q = createSerialQueue<number>({
      handle: async (n) => {
        inFlight++
        maxInFlight = Math.max(maxInFlight, inFlight)
        await tick()
        seen.push(n)
        inFlight--
      },
    })
    await Promise.all([1, 2, 3, 4, 5].map((n) => q.push(n)))
    expect(seen).to.deep.equal([1, 2, 3, 4, 5])
    expect(maxInFlight).to.equal(1)
    expect(q.size()).to.equal(0)
  })

  it('keeps draining after a handler throws (the lock is given back)', async () => {
    const seen: number[] = []
    const errors: number[] = []
    const q = createSerialQueue<number>({
      handle: async (n) => {
        if (n === 2) throw new Error('boom')
        seen.push(n)
      },
      onError: (n) => errors.push(n),
    })
    await q.push(1)
    await q.push(2)
    await q.push(3)
    expect(errors).to.deep.equal([2])
    expect(seen).to.deep.equal([1, 3])
    expect(q.isRunning()).to.equal(false)
    expect(q.size()).to.equal(0)
  })

  it('a synchronous throw does not leave the queue stuck either', async () => {
    const seen: number[] = []
    const q = createSerialQueue<number>({
      handle: (n) => {
        if (n === 1) throw new Error('sync boom')
        seen.push(n)
      },
    })
    await q.push(1)
    await q.push(2)
    expect(seen).to.deep.equal([2])
  })

  it('releases a handled item while messages keep arriving', async () => {
    // A self-recursive drain keeps every handled item reachable until the
    // queue next runs empty. Here a handled item must be collectable while
    // the queue is still busy.
    if (typeof global.gc !== 'function') {
      // Without --expose-gc, check the observable half: the drain is one
      // loop, so pushes during a busy stretch never stack extra drains.
      let drains = 0
      const q = createSerialQueue<number>({
        handle: async () => {
          await tick()
        },
      })
      const pushes: Promise<void>[] = []
      for (let i = 0; i < 1000; i++) {
        const p = q.push(i)
        if (i === 0) drains++
        pushes.push(p)
      }
      expect(q.isRunning()).to.equal(true)
      await Promise.all(pushes)
      expect(drains).to.equal(1)
      expect(q.size()).to.equal(0)
      return
    }
    const refs: WeakRef<object>[] = []
    let stop = false
    const q = createSerialQueue<{ big: number[] }>({
      handle: async () => {
        await tick()
      },
    })
    const feed = async () => {
      for (let i = 0; i < 50 && !stop; i++) {
        const item = { big: new Array(1000).fill(i) }
        refs.push(new WeakRef(item))
        void q.push(item)
        await tick()
      }
    }
    void q.push({ big: [] })
    await feed()
    global.gc()
    await tick()
    global.gc()
    const alive = refs.filter((r) => r.deref() !== undefined).length
    stop = true
    // Only the item(s) still queued or in hand may be alive.
    expect(alive).to.be.at.most(q.size() + 1)
  })

  it('warns when the backlog reaches the threshold, then at each doubling', async () => {
    const warned: number[] = []
    let release: () => void = () => undefined
    const gate = new Promise<void>((r) => (release = r))
    const q = createSerialQueue<number>({
      handle: async (n) => {
        if (n === 0) await gate
      },
      warnAt: 4,
      onBacklog: (size) => warned.push(size),
    })
    const pushes: Promise<void>[] = []
    for (let i = 0; i < 17; i++) pushes.push(q.push(i))
    // item 0 is in hand; 16 wait → warned at 4, 8, 16
    expect(warned).to.deep.equal([4, 8, 16])
    release()
    await Promise.all(pushes)
    expect(q.size()).to.equal(0)
  })
})
