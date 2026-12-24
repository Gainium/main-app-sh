process.env.NODE_ENV = 'testing'

/**
 * A worker answers every method call that asked for a reply, also when the
 * method throws: the caller holds its own bot's queue until the reply is in.
 *
 * Run: `cd core && npm test`
 */
import { describe, it, before, after } from 'mocha'
import { expect } from 'chai'
import workerThreads from 'worker_threads'
import { BotOperations } from './botService'
import { BotType } from '../../../types'

const ID = '64b000000000000000000001'

describe('§1.5 methodBot replies', () => {
  const posted: any[] = []
  const original = workerThreads.parentPort
  before(() => {
    ;(workerThreads as any).parentPort = {
      postMessage: (m: any) => posted.push(m),
    }
  })
  after(() => {
    ;(workerThreads as any).parentPort = original
  })

  const call = async (b: object, method: string, responseId?: string) => {
    posted.length = 0
    const ops: any = new BotOperations()
    ops.comboBots = [{ id: ID, b }]
    await ops.methodBot({
      do: 'method',
      botType: BotType.combo,
      botId: ID,
      method,
      args: [],
      responseId,
    })
    return posted.filter((m) => m.event === 'response')
  }
  const bot = {
    works: async () => 'done',
    breaks: async () => {
      throw new Error('side failed')
    },
  }

  it('once with the result', async () => {
    expect(await call(bot, 'works', 'r1')).to.deep.equal([
      { event: 'response', responseId: 'r1', botId: ID, response: 'done' },
    ])
  })

  it('once with an empty result when the method throws', async () => {
    expect(await call(bot, 'breaks', 'r2')).to.deep.equal([
      { event: 'response', responseId: 'r2', botId: ID, response: null },
    ])
  })

  it('not at all when no reply was asked for', async () => {
    expect(await call(bot, 'works')).to.deep.equal([])
    expect(await call(bot, 'breaks')).to.deep.equal([])
  })
})
