/**
 * Spec `504` §4: who may release a lock, and what a clear leaves alone.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { IdMute, IdMutex } from './mutex'

const tick = () => new Promise((r) => setTimeout(r, 5))

/** One guarded method; each call runs until its gate is opened. */
const guarded = (mutex: IdMutex) => {
  const started: string[] = []
  const gates = new Map<string, () => void>()
  class Guarded {
    @IdMute(mutex, (key: string) => key)
    async work(_key: string, name: string) {
      started.push(name)
      await new Promise<void>((r) => gates.set(name, r))
    }
  }
  const g = new Guarded()
  return {
    started,
    run: (key: string, name: string) => g.work(key, name),
    finish: async (name: string) => {
      gates.get(name)?.()
      await tick()
    },
  }
}

describe('spec 504 — IdMutex.clear', () => {
  for (const limit of [undefined, 1]) {
    it(`§4.1 a holder that outlived a clear does not free a newer holder’s lock (concurrently: ${limit})`, async () => {
      const mutex = new IdMutex(limit)
      const g = guarded(mutex)
      g.run('bot-a', 'old')
      await tick()
      mutex.clear('bot-a')
      g.run('bot-a', 'new')
      g.run('bot-a', 'next')
      await tick()
      expect(g.started).to.deep.equal(['old', 'new'])
      await g.finish('old')
      expect(g.started).to.deep.equal(['old', 'new'])
      await g.finish('new')
      expect(g.started).to.deep.equal(['old', 'new', 'next'])
      await g.finish('next')
      expect([...mutex.allKeys]).to.deep.equal([])
    })
  }

  it('§4.2 what waited on the kept id is still served; the rest is dropped', async () => {
    const mutex = new IdMutex()
    const g = guarded(mutex)
    for (const key of ['bot-a-close', 'bot-a-place']) {
      g.run(key, `${key}-1`)
      g.run(key, `${key}-2`)
      g.run(key, `${key}-3`)
    }
    await tick()
    mutex.clear('bot-a', 'bot-a-close')
    // A holder that never returned does not block a call made after the clear.
    g.run('bot-a-close', 'after')
    await tick()
    expect(g.started).to.deep.equal(['bot-a-close-1', 'bot-a-place-1', 'after'])
    g.started.length = 0
    await g.finish('bot-a-place-1')
    expect(g.started).to.deep.equal([])
    await g.finish('bot-a-close-1')
    expect(g.started).to.deep.equal(['bot-a-close-2'])
    await g.finish('bot-a-close-2')
    expect(g.started).to.deep.equal(['bot-a-close-2', 'bot-a-close-3'])
    await g.finish('bot-a-close-3')
    expect([...mutex.allKeys]).to.deep.equal(['bot-a-close'])
    await g.finish('after')
    expect([...mutex.allKeys]).to.deep.equal([])
  })

  it('§4.3 a plain lock and release still hand over', async () => {
    const mutex = new IdMutex()
    await mutex.lock('k')
    let second = false
    const waiting = mutex.lock('k').then(() => (second = true))
    await tick()
    expect(second).to.equal(false)
    mutex.release('k')
    await waiting
    mutex.release('k')
    expect([...mutex.allKeys]).to.deep.equal([])
  })
})
