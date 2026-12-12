/**
 * Spec 424 — a user's dashboards, kept server-side.
 *
 * The dashboard persists two zustand stores (the dashboards with their widget
 * layouts, and every widget's own settings). Each is stored here as one doc
 * per (user, store) holding the store's JSON text, opaque to the server.
 *
 * Every write names the version it was based on. A write based on an older
 * version is refused and answered with the current doc, so a tab left open
 * for days cannot overwrite what the user changed since on another device.
 */
import { userDashboardsDb } from '../db/dbInit'
import { StatusEnum } from '../../types'
import type { UserDashboardSchema } from '../../types'
import logger from '../utils/logger'

const logPrefix = 'UserDashboards'

/** The dashboard stores the client may persist here. */
export const USER_DASHBOARD_KEYS = [
  'multi-dashboard-store',
  'widget-settings-store',
] as const

/** Per store. A Mongo doc holds 16 MB; a real store is a few hundred KB. */
export const USER_DASHBOARD_MAX_BYTES = 4 * 1024 * 1024

export type UserDashboardView = {
  key: string
  value: string | null
  version: number
  updated: Date | null
  /** Set when the inactive-account cleanup cleared it. */
  clearedAt: Date | null
}

export type SaveUserDashboardResult = {
  saved: boolean
  /** The doc as it is now: the write, or on a conflict the newer one. */
  dashboard: UserDashboardView
}

type Fail = { status: StatusEnum.notok; reason: string; data: null }
const fail = (reason: string): Fail => ({
  status: StatusEnum.notok,
  reason,
  data: null,
})

const toView = (d: Partial<UserDashboardSchema>): UserDashboardView => ({
  key: `${d.key}`,
  value: d.value ?? null,
  version: d.version ?? 0,
  updated: d.updated ?? null,
  clearedAt: d.clearedAt ?? null,
})

const isKey = (key: string) =>
  (USER_DASHBOARD_KEYS as readonly string[]).includes(key)

const readOne = async (userId: string, key: string) => {
  const res = await userDashboardsDb.readData(
    { userId, key },
    {},
    { lean: true },
  )
  if (res.status !== StatusEnum.ok) return res
  return {
    status: StatusEnum.ok as const,
    reason: null,
    data: res.data.result
      ? toView(res.data.result as Partial<UserDashboardSchema>)
      : null,
  }
}

export const getUserDashboards = async (userId: string) => {
  const res = await userDashboardsDb.readData(
    { userId },
    {},
    { lean: true },
    true,
  )
  if (res.status !== StatusEnum.ok) return res
  return {
    status: StatusEnum.ok as const,
    reason: null,
    data: res.data.result.map((d) => toView(d as Partial<UserDashboardSchema>)),
  }
}

export const saveUserDashboard = async (
  userId: string,
  input: { key: string; value: string; baseVersion: number },
) => {
  const { key, value } = input
  const baseVersion = Math.max(0, Math.floor(Number(input.baseVersion) || 0))
  if (!isKey(key)) return fail('Unknown dashboard store')
  if (typeof value !== 'string') return fail('Dashboard data is missing')
  if (Buffer.byteLength(value, 'utf8') > USER_DASHBOARD_MAX_BYTES) {
    return fail('Dashboard data is too large to save')
  }
  try {
    JSON.parse(value)
  } catch {
    return fail('Dashboard data is not valid JSON')
  }

  const conflict = async () => {
    const current = await readOne(userId, key)
    if (current.status !== StatusEnum.ok || !current.data) {
      return fail('Could not save the dashboard, please try again')
    }
    return {
      status: StatusEnum.ok as const,
      reason: null,
      data: {
        saved: false,
        dashboard: current.data,
      } as SaveUserDashboardResult,
    }
  }

  if (baseVersion === 0) {
    const current = await readOne(userId, key)
    if (current.status !== StatusEnum.ok) return current
    if (current.data) return conflict()
    const created = await userDashboardsDb.createData({
      userId,
      key,
      value,
      version: 1,
      clearedAt: null,
    } as Omit<UserDashboardSchema, '_id'>)
    if (created.status !== StatusEnum.ok) {
      // A parallel first save won the unique (userId, key) index.
      return conflict()
    }
    return {
      status: StatusEnum.ok as const,
      reason: null,
      data: {
        saved: true,
        dashboard: toView(created.data as Partial<UserDashboardSchema>),
      } as SaveUserDashboardResult,
    }
  }

  const updated = await userDashboardsDb.updateData(
    { userId, key, version: baseVersion },
    { $set: { value, clearedAt: null }, $inc: { version: 1 } },
    true,
  )
  if (updated.status !== StatusEnum.ok) return updated
  // No doc matched the version: the DAO answers with a message string.
  if (!updated.data || typeof updated.data !== 'object') return conflict()
  return {
    status: StatusEnum.ok as const,
    reason: null,
    data: {
      saved: true,
      dashboard: toView(updated.data as Partial<UserDashboardSchema>),
    } as SaveUserDashboardResult,
  }
}

/**
 * The inactive-account cleanup (same pass that purges paper trading data):
 * drop the stored dashboards but keep a small marker, so the user's browser
 * knows to start from the default dashboards instead of uploading its old
 * local copy again. The version moves on, so a tab still open saves nothing
 * over the clear without first loading it.
 */
export const clearUserDashboards = async (userId: string) => {
  const res = await userDashboardsDb.updateManyData(
    { userId, value: { $ne: null } },
    {
      $set: { value: null, clearedAt: new Date(), updated: new Date() },
      $inc: { version: 1 },
    },
  )
  if (res.status !== StatusEnum.ok) {
    logger.error(`${logPrefix} | clear failed for ${userId}: ${res.reason}`)
  }
  return res
}

/** Account deletion: remove every trace. */
export const deleteUserDashboards = async (userId: string) => {
  const res = await userDashboardsDb.deleteManyData({ userId })
  if (res.status !== StatusEnum.ok) {
    logger.error(`${logPrefix} | delete failed for ${userId}: ${res.reason}`)
  }
  return res
}
