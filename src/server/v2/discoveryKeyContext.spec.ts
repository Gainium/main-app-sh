/**
 * Schema discovery is context-free: a key restricted to paper (or real)
 * trading reads /api/v2/discovery/* whatever `paper-context` it sends, while
 * every other route still refuses the wrong context.
 *
 * Run: npm test  (mocha, src/**\/*.spec.ts)
 */
import { expect } from 'chai'
import { apiKeyRestrictionsMiddleware } from './middleware'

const run = async (
  keyPaperContext: boolean,
  path: string,
  header: string | undefined,
  query: Record<string, unknown> = {},
) => {
  let status = 0
  let passed = false
  const req: any = {
    userData: { id: 'u1', keyPaperContext },
    params: {},
    query,
    body: {},
    method: 'GET',
    route: { path },
    get: (h: string) => (h === 'paper-context' ? header : undefined),
  }
  const res: any = {
    status(s: number) {
      status = s
      return this
    },
    json() {
      return this
    },
  }
  await apiKeyRestrictionsMiddleware(req, res, () => {
    passed = true
  })
  return { status, passed }
}

describe('API key paper/real restriction — schema discovery', () => {
  const discovery = [
    '/api/v2/discovery/bots',
    '/api/v2/discovery/bots/:botType',
    '/api/v2/discovery/bots/:botType/sections',
    '/api/v2/discovery/indicators',
    '/api/v2/discovery/indicators/:type',
  ]
  for (const path of discovery) {
    it(`paper-only key reads ${path} with no paper-context header`, async () => {
      expect((await run(true, path, undefined)).passed).to.equal(true)
    })
    it(`real-only key reads ${path} with paper-context: true`, async () => {
      expect((await run(false, path, 'true')).passed).to.equal(true)
    })
  }

  it('a paper-only key is still refused real context on a bot route', async () => {
    const r = await run(true, '/api/v2/bots/:botType', undefined)
    expect(r.passed).to.equal(false)
    expect(r.status).to.equal(403)
  })

  it('a real-only key is still refused paper context on a bot route', async () => {
    const r = await run(false, '/api/v2/bots/:botType', 'true')
    expect(r.passed).to.equal(false)
    expect(r.status).to.equal(403)
  })

  it('a look-alike path outside discovery is not exempt', async () => {
    const r = await run(true, '/api/v2/discoveryx', undefined)
    expect(r.passed).to.equal(false)
  })
})
