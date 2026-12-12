process.env.NODE_ENV = 'testing'

/**
 * Spec 424 — server-side dashboards: version-checked saves, the conflict
 * answer, input refusals and the inactive-account clear. The DAO is replaced
 * by an in-memory table that applies the same filters the service sends.
 *
 * Run: `cd core && npm test`
 */
import { afterEach, beforeEach, describe, it } from 'mocha'
import { expect } from 'chai'
import { userDashboardsDb } from '../db/dbInit'
import { StatusEnum } from '../../types'
import {
  USER_DASHBOARD_MAX_BYTES,
  clearUserDashboards,
  deleteUserDashboards,
  getUserDashboards,
  saveUserDashboard,
} from './userDashboards'

type Row = {
  userId: string
  key: string
  value: string | null
  version: number
  clearedAt: Date | null
  updated?: Date
}

const ok = <T>(data: T) => ({ status: StatusEnum.ok, reason: null, data })
const matches = (r: Row, q: Record<string, unknown>) =>
  Object.entries(q).every(([k, v]) =>
    v && typeof v === 'object' && '$ne' in (v as object)
      ? (r as any)[k] !== (v as any).$ne
      : (r as any)[k] === v,
  )
const apply = (r: Row, u: any) => {
  Object.assign(r, u.$set ?? {})
  for (const [k, v] of Object.entries(u.$inc ?? {})) {
    ;(r as any)[k] += v as number
  }
  r.updated = new Date()
}

describe('user dashboards (spec 424)', () => {
  let rows: Row[]
  const saved: Record<string, any> = {}
  const db = userDashboardsDb as any

  beforeEach(() => {
    rows = []
    for (const m of [
      'readData',
      'createData',
      'updateData',
      'updateManyData',
      'deleteManyData',
    ]) {
      saved[m] = db[m]
    }
    db.readData = async (q: any, _p: any, _o: any, many?: boolean) => {
      const found = rows.filter((r) => matches(r, q)).map((r) => ({ ...r }))
      return ok(
        many
          ? { result: found, count: found.length }
          : { result: found[0] ?? null },
      )
    }
    db.createData = async (d: Row) => {
      if (rows.some((r) => r.userId === d.userId && r.key === d.key)) {
        return {
          status: StatusEnum.notok,
          reason: 'E11000 duplicate key',
          data: null,
        }
      }
      const row = { ...d, updated: new Date() }
      rows.push(row)
      return ok({ ...row })
    }
    db.updateData = async (q: any, u: any) => {
      const r = rows.find((x) => matches(x, q))
      if (!r)
        return { status: StatusEnum.ok, reason: 'Data updated', data: null }
      apply(r, u)
      return ok({ ...r })
    }
    db.updateManyData = async (q: any, u: any) => {
      rows.filter((x) => matches(x, q)).forEach((r) => apply(r, u))
      return ok('Data updated')
    }
    db.deleteManyData = async (q: any) => {
      rows = rows.filter((x) => !matches(x, q))
      return ok('Deleted')
    }
  })
  afterEach(() => {
    for (const [m, f] of Object.entries(saved)) db[m] = f
  })

  const KEY = 'multi-dashboard-store'
  const v1 = JSON.stringify({ state: { dashboards: [{ id: 'a' }] } })
  const v2 = JSON.stringify({ state: { dashboards: [{ id: 'b' }] } })

  it('first save creates version 1; the next save based on it gets version 2', async () => {
    const a: any = await saveUserDashboard('u1', {
      key: KEY,
      value: v1,
      baseVersion: 0,
    })
    expect(a.data.saved).to.equal(true)
    expect(a.data.dashboard.version).to.equal(1)
    const b: any = await saveUserDashboard('u1', {
      key: KEY,
      value: v2,
      baseVersion: 1,
    })
    expect(b.data.saved).to.equal(true)
    expect(b.data.dashboard.version).to.equal(2)
    expect(b.data.dashboard.value).to.equal(v2)
  })

  it('a save based on an older version is refused and answered with the current doc', async () => {
    await saveUserDashboard('u1', { key: KEY, value: v1, baseVersion: 0 })
    await saveUserDashboard('u1', { key: KEY, value: v2, baseVersion: 1 })
    const stale: any = await saveUserDashboard('u1', {
      key: KEY,
      value: JSON.stringify({ old: true }),
      baseVersion: 1,
    })
    expect(stale.status).to.equal(StatusEnum.ok)
    expect(stale.data.saved).to.equal(false)
    expect(stale.data.dashboard.version).to.equal(2)
    expect(stale.data.dashboard.value).to.equal(v2)
  })

  it('a first save (base 0) never overwrites a doc that already exists', async () => {
    await saveUserDashboard('u1', { key: KEY, value: v1, baseVersion: 0 })
    const again: any = await saveUserDashboard('u1', {
      key: KEY,
      value: v2,
      baseVersion: 0,
    })
    expect(again.data.saved).to.equal(false)
    expect(again.data.dashboard.value).to.equal(v1)
  })

  it('refuses unknown stores, non-JSON and oversized values', async () => {
    const bad: any = await saveUserDashboard('u1', {
      key: 'auth-store',
      value: v1,
      baseVersion: 0,
    })
    expect(bad.status).to.equal(StatusEnum.notok)
    const notJson: any = await saveUserDashboard('u1', {
      key: KEY,
      value: '{oops',
      baseVersion: 0,
    })
    expect(notJson.status).to.equal(StatusEnum.notok)
    const big: any = await saveUserDashboard('u1', {
      key: KEY,
      value: JSON.stringify('x'.repeat(USER_DASHBOARD_MAX_BYTES)),
      baseVersion: 0,
    })
    expect(big.status).to.equal(StatusEnum.notok)
    expect(rows).to.have.length(0)
  })

  it('keeps users apart', async () => {
    await saveUserDashboard('u1', { key: KEY, value: v1, baseVersion: 0 })
    await saveUserDashboard('u2', { key: KEY, value: v2, baseVersion: 0 })
    const u1: any = await getUserDashboards('u1')
    expect(u1.data.map((d: any) => d.value)).to.deep.equal([v1])
  })

  it('the inactive-account clear drops the value, keeps a marker and moves the version on', async () => {
    await saveUserDashboard('u1', { key: KEY, value: v1, baseVersion: 0 })
    await saveUserDashboard('u2', { key: KEY, value: v2, baseVersion: 0 })
    await clearUserDashboards('u1')
    const u1: any = await getUserDashboards('u1')
    expect(u1.data[0].value).to.equal(null)
    expect(u1.data[0].clearedAt).to.be.instanceOf(Date)
    expect(u1.data[0].version).to.equal(2)
    // a tab still holding version 1 cannot write over the clear
    const stale: any = await saveUserDashboard('u1', {
      key: KEY,
      value: v1,
      baseVersion: 1,
    })
    expect(stale.data.saved).to.equal(false)
    // a save based on the cleared version starts the user over
    const fresh: any = await saveUserDashboard('u1', {
      key: KEY,
      value: v2,
      baseVersion: 2,
    })
    expect(fresh.data.saved).to.equal(true)
    expect(fresh.data.dashboard.clearedAt).to.equal(null)
    // the other user is untouched
    const u2: any = await getUserDashboards('u2')
    expect(u2.data[0].value).to.equal(v2)
  })

  it('a second clear does not move the version again', async () => {
    await saveUserDashboard('u1', { key: KEY, value: v1, baseVersion: 0 })
    await clearUserDashboards('u1')
    await clearUserDashboards('u1')
    const u1: any = await getUserDashboards('u1')
    expect(u1.data[0].version).to.equal(2)
  })

  it('account deletion removes every doc of the user', async () => {
    await saveUserDashboard('u1', { key: KEY, value: v1, baseVersion: 0 })
    await deleteUserDashboards('u1')
    expect(rows).to.have.length(0)
  })
})
