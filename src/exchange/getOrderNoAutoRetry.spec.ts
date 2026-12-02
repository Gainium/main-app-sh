process.env.NODE_ENV = 'testing'

/**
 * `getOrder({ noAutoRetry: true })` asks the connector exactly once.
 *
 * Without it, one lookup that the venue answers "too many requests" runs two
 * nested ladders: `apiCall` re-sends up to 5 times, and `handleError` re-drives
 * the whole method up to 5 more times — so one read becomes dozens of calls on
 * an account that is already rate-limited. A read-only caller that has its own
 * pacing opts out of both.
 *
 * Run: `npm test` (mocha). No network: the real method is driven off the
 * prototype against a recording transport.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import Exchange from './exchange'
import { ExchangeEnum, StatusEnum } from '../../types'

type Call = { endpoint: string; method: string; noAutoRetry?: boolean }

function client(handler: (call: Call) => unknown) {
  const calls: Call[] = []
  const ex: any = Object.create((Exchange as any).prototype)
  ex.exchange = ExchangeEnum.krakenUsdm
  ex.getEmptyTimeProfile = () => ({ appAttempts: 0 })
  ex.saveTimeProfile = () => undefined
  ex.apiCall = async (call: Call) => {
    calls.push(call)
    return { data: await handler(call), timeProfile: {} }
  }
  return { ex, calls }
}

describe('getOrder noAutoRetry', () => {
  it('passes noAutoRetry to the transport', async () => {
    const { ex, calls } = client(() => ({
      status: StatusEnum.ok,
      reason: null,
      data: { clientOrderId: 'A', status: 'NEW' },
    }))
    const r = await ex.getOrder({
      symbol: 'PF_ONDOUSD',
      newClientOrderId: 'A',
      noAutoRetry: true,
    })
    expect(r.status).to.equal(StatusEnum.ok)
    expect(calls).to.have.length(1)
    expect(calls[0].noAutoRetry).to.equal(true)
  })

  it('answers a rate-limit refusal with one call and no method-level retry', async () => {
    const { ex, calls } = client(() => {
      throw new Error('Exchange connector | Too Many Requests')
    })
    const started = Date.now()
    const r = await ex.getOrder({
      symbol: 'PF_ONDOUSD',
      newClientOrderId: 'A',
      noAutoRetry: true,
    })
    expect(r.status).to.equal(StatusEnum.notok)
    expect(String(r.reason)).to.match(/too many request/i)
    expect(calls, 'one lookup must be one connector call').to.have.length(1)
    expect(Date.now() - started, 'no backoff sleep').to.be.below(1000)
  })

  it('keeps the default ladder for callers that do not opt out', async () => {
    const { ex, calls } = client(() => ({
      status: StatusEnum.ok,
      reason: null,
      data: { clientOrderId: 'A', status: 'NEW' },
    }))
    await ex.getOrder({ symbol: 'PF_ONDOUSD', newClientOrderId: 'A' })
    expect(calls[0].noAutoRetry).to.equal(undefined)
  })
})
