process.env.NODE_ENV = 'testing'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'spec-522-test-secret'

/**
 * Spec 522 — one first account, and sign-up never opens an existing one.
 * Drives the real resolvers over an in-memory Mongo. Only outgoing HTTP (the
 * licence check and the IP lookup) is replaced.
 *
 * Run: `npm test` (mocha) from core/.
 */
import http from 'http'
import type { AddressInfo } from 'net'
import { describe, it, before, after, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import axios from 'axios'
import { StatusEnum } from '../../types'
import { userDb } from '../db/dbInit'
import { createOrUpdateUser } from './handlers/user'
import getIPInfo from '../utils/ip'

const CLOSED = 'Registration is closed'
const OWNER = { email: 'owner@example.com', password: 'owner-password' }
const OTHER = { email: 'owner@example.com', password: 'other-password' }
// Read before any test connects: the in-memory server sets it later.
const realMongo = !!process.env.MONGO_DB_URI
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('spec 522 — first account registration', function () {
  this.timeout(60000)
  const originalGet = axios.get
  let mutation: any
  let licenceDelays: number[] = []

  const users = async (): Promise<any[]> => {
    const res: any = await userDb.readData({}, undefined, {}, true)
    expect(res.status).to.equal(StatusEnum.ok)
    return res.data.result
  }
  const register = (
    who: { email: string; password: string },
    ip = '198.51.100.7',
  ) =>
    mutation.registerAccount(
      null,
      { input: { ...who, timezone: 'UTC', licenseKey: 'key' } },
      { userAgent: 'spec', ip },
    )
  const login = (who: { email: string; password: string }) =>
    mutation.token(
      null,
      { input: { username: who.email, password: who.password } },
      { userAgent: 'spec', ip: '198.51.100.7' },
    )
  /** Exactly one success, one account, one session; the winner can sign in. */
  const expectOneWinner = async (
    people: { email: string; password: string }[],
    results: any[],
  ) => {
    const won = results.filter((r) => r.status === StatusEnum.ok)
    expect(won, 'successful registrations').to.have.length(1)
    for (const r of results.filter((r) => r.status !== StatusEnum.ok)) {
      expect(r.reason).to.equal(CLOSED)
      expect(r.data).to.equal(null)
    }
    const rows = await users()
    expect(rows, 'accounts').to.have.length(1)
    expect(rows[0].tokens, 'sessions').to.have.length(1)
    const winner = people[results.indexOf(won[0])]
    expect(rows[0].username).to.equal(winner.email)
    expect((await login(winner)).status).to.equal(StatusEnum.ok)
    for (const p of people.filter((p) => p !== winner)) {
      expect((await login(p)).status).to.equal(StatusEnum.notok)
    }
  }

  before(async function () {
    // This file empties the users collection: never against a real database.
    if (realMongo) this.skip()
    mutation = ((await import('./resolvers')).default as any)().Mutation
    await userDb.countData({})
  })
  beforeEach(async () => {
    licenceDelays = []
    ;(axios as any).get = async (url: string) => {
      if (url.includes('/license')) {
        await wait(licenceDelays.shift() ?? 0)
        return { data: { valid: true, isPremium: false } }
      }
      return { data: { country: 'X', countryCode: 'X', city: 'Y' } }
    }
    await userDb.deleteManyData({})
  })
  afterEach(() => {
    ;(axios as any).get = originalGet
  })
  after(async () => {
    if (!realMongo) await userDb.deleteManyData({})
  })

  for (const offset of [0, 100, 400, 700]) {
    it(`§4.1 same email, second request ${offset} ms later`, async () => {
      licenceDelays = [800, 800]
      const first = register(OWNER)
      await wait(offset)
      const second = register(OTHER, '203.0.113.9')
      await expectOneWinner([OWNER, OTHER], await Promise.all([first, second]))
    })
  }

  it('§4.1 the later request overtakes the earlier one', async () => {
    licenceDelays = [800, 100]
    const first = register(OWNER)
    await wait(100)
    const second = register(OTHER, '203.0.113.9')
    const results = await Promise.all([first, second])
    expect(results[0].reason).to.equal(CLOSED)
    await expectOneWinner([OWNER, OTHER], results)
  })

  it('§4.1 different emails', async () => {
    licenceDelays = [300, 300]
    const people = [OWNER, { email: 'b@example.com', password: 'b-password' }]
    await expectOneWinner(
      people,
      await Promise.all(people.map((p) => register(p))),
    )
  })

  it('§4.1 a refused or failed attempt does not keep registration shut', async () => {
    const createData = userDb.createData
    ;(userDb as any).createData = async () => {
      throw new Error('boom')
    }
    try {
      await register(OWNER).catch(() => undefined)
    } finally {
      ;(userDb as any).createData = createData
    }
    expect((await register(OWNER)).status).to.equal(StatusEnum.ok)
  })

  it('§4.2 sign-up never opens an existing account', async () => {
    expect((await register(OWNER)).status).to.equal(StatusEnum.ok)
    const res: any = await createOrUpdateUser(
      { ...OTHER, timezone: 'UTC' },
      'spec',
      '203.0.113.9',
      true,
    )
    expect(res).to.deep.equal({
      status: StatusEnum.notok,
      reason: CLOSED,
      data: null,
    })
    expect((await users())[0].tokens).to.have.length(1)
  })

  it('§4.4 one owner registers, later sign-up is closed, login works', async () => {
    const res = await register(OWNER)
    expect(res.status).to.equal(StatusEnum.ok)
    expect(res.data.token).to.be.a('string')
    expect((await register(OTHER)).reason).to.equal(CLOSED)
    const signedIn = await login(OWNER)
    expect(signedIn.status).to.equal(StatusEnum.ok)
    expect(signedIn.data.token).to.be.a('string')
    expect((await login(OTHER)).status).to.equal(StatusEnum.notok)
    expect((await users())[0].tokens).to.have.length(2)
  })

  it('§4.3 an IP lookup that never answers is given up after 3 seconds', async () => {
    const silent = http.createServer(() => undefined)
    await new Promise<void>((r) => silent.listen(0, '127.0.0.1', () => r()))
    const { port } = silent.address() as AddressInfo
    ;(axios as any).get = (_url: string, config: any) =>
      originalGet(`http://127.0.0.1:${port}/`, { ...config, proxy: false })
    try {
      const started = Date.now()
      const info = await Promise.race([
        getIPInfo('198.51.100.7'),
        wait(6000).then(() => 'still waiting'),
      ])
      expect(info).to.equal(null)
      expect(Date.now() - started).to.be.within(2500, 4500)
    } finally {
      silent.closeAllConnections()
      silent.close()
    }
  })
})
