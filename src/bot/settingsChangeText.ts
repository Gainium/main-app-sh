/**
 * Describes the difference between two values of one bot setting, for the
 * settings-change events of a bot. Pure. Spec: main-app `specs/638`.
 */

const NOT_SET = 'not set'
const MAX_LISTED = 10

/** Settings for which "never stored" means on. For every other one it is off. */
const ON_WHEN_MISSING = new Set(['useDca'])

/** Bookkeeping fields that are not part of a setting's value. */
const IGNORED_FIELDS = new Set(['_id', '__typename'])

const FIELD_LABELS: Record<string, string> = {
  repriceSec: 'reprice interval',
  maxChasePerc: 'max chase %',
  timeoutSec: 'timeout',
  sliceIntervalSec: 'slice interval',
  sliceMode: 'slice mode',
  floorPerc: 'floor %',
  onFloor: 'on floor',
  trailPerc: 'trail %',
  trailExpireMin: 'trail expiry',
  trailOnExpire: 'on trail expiry',
}

type Fields = Record<string, unknown>

/** The value as stored: no class instances, no undefined fields. */
const plain = (value: unknown): unknown =>
  value === undefined ? undefined : JSON.parse(JSON.stringify(value))

const isUnset = (value: unknown) =>
  value === undefined ||
  value === null ||
  value === '' ||
  (Array.isArray(value) && !value.length)

const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const fieldNames = (...values: Fields[]) =>
  [...new Set(values.flatMap((v) => Object.keys(v)))].filter(
    (k) => !IGNORED_FIELDS.has(k),
  )

const same = (a: unknown, b: unknown, missing = false): boolean => {
  if (isUnset(a) || isUnset(b)) {
    return (isUnset(a) ? missing : a) === (isUnset(b) ? missing : b)
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => same(v, b[i]))
  }
  if (isFields(a) && isFields(b)) {
    return fieldNames(a, b).every((k) => same(a[k], b[k]))
  }
  if (typeof a === 'number' && typeof b === 'string') return a === Number(b)
  if (typeof a === 'string' && typeof b === 'number') return Number(a) === b
  return a === b
}

const print = (value: unknown): string => {
  if (isUnset(value)) return NOT_SET
  if (isFields(value)) {
    return fieldNames(value)
      .filter((k) => !isUnset(value[k]))
      .map((k) => `${FIELD_LABELS[k] ?? k} ${print(value[k])}`)
      .join(', ')
  }
  return Array.isArray(value) ? value.map(print).join(', ') : `${value}`
}

const listed = (values: unknown[]) =>
  values.length > MAX_LISTED
    ? `${values.slice(0, MAX_LISTED).join(', ')} and ${values.length - MAX_LISTED} more`
    : values.join(', ')

const listChange = (before: unknown[], after: unknown[]): string => {
  const parts: string[] = []
  if ([...before, ...after].some(isFields)) {
    const byId = (list: unknown[]) =>
      new Map(
        list.map((v, i) => {
          const item = (v ?? {}) as { uuid?: unknown; id?: unknown }
          return [`${item.uuid ?? item.id ?? i}`, v] as const
        }),
      )
    const was = byId(before)
    const is = byId(after)
    const count = (n: number, what: string) => n && parts.push(`${n} ${what}`)
    count([...is.keys()].filter((k) => !was.has(k)).length, 'added')
    count([...was.keys()].filter((k) => !is.has(k)).length, 'removed')
    count(
      [...is].filter(([k, v]) => was.has(k) && !same(was.get(k), v)).length,
      'edited',
    )
  } else {
    const added = after.filter((v) => !before.some((o) => same(o, v)))
    const removed = before.filter((v) => !after.some((o) => same(o, v)))
    if (added.length) parts.push(`added ${listed(added)}`)
    if (removed.length) parts.push(`removed ${listed(removed)}`)
  }
  return parts.join(', ') || 'order changed'
}

/**
 * `<before> -> <after>` for one setting, or null when both are the same value.
 * `format` prints a plain value that needs its own format.
 */
export const describeValueChange = (
  key: string,
  before: unknown,
  after: unknown,
  format: (value: unknown) => unknown = (value) => value,
): string | null => {
  let was = plain(before)
  let is = plain(after)
  // One pair is stored either as a text or as a list of one.
  if (Array.isArray(is) && !isUnset(was) && !Array.isArray(was)) was = [was]
  if (Array.isArray(was) && !isUnset(is) && !Array.isArray(is)) is = [is]
  if (same(was, is, ON_WHEN_MISSING.has(key))) return null
  if (Array.isArray(was) || Array.isArray(is)) {
    return listChange(
      Array.isArray(was) ? was : [],
      Array.isArray(is) ? is : [],
    )
  }
  if (isFields(was) && isFields(is)) {
    const [a, b] = [was, is]
    return fieldNames(a, b)
      .filter((k) => !same(a[k], b[k]))
      .map((k) => `${FIELD_LABELS[k] ?? k} ${print(a[k])} -> ${print(b[k])}`)
      .join(', ')
  }
  const show = (value: unknown) =>
    print(isUnset(value) || isFields(value) ? value : format(value))
  return `${show(was)} -> ${show(is)}`
}
