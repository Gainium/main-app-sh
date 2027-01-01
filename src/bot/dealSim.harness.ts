/**
 * A small world to play whole deals in: an in-memory database, an in-memory
 * Redis, a simulated exchange and a fake clock, with the REAL bot engine on
 * top. Used by the whole-deal specs (`*.wholeDeal.harness.spec.ts`).
 *
 * - The database patches `MongoCrud.prototype`, so every engine query and
 *   update runs against plain documents that went through the real mongoose
 *   schema: a field the schema does not know is lost here as it is on disk.
 * - Each bot process runs in its own async context (`spawn`). `kill` ends it:
 *   from then on none of its timers fire and none of its calls reach the
 *   database, Redis or the exchange, exactly as if the process had died.
 * - The exchange keeps its own books, so a test can compare what the engine
 *   believes with what really happened.
 */
import { AsyncLocalStorage } from 'async_hooks'
import Big from 'big.js'
import sinon from 'sinon'
import { Types } from 'mongoose'
import MongoCrud from '../db/crud'
import * as tables from '../db/dbInit'
import RedisClient from '../db/redis'
import { IdMutex } from '../utils/mutex'
import logger from '../utils/logger'
import { encrypt } from '../utils/crypto'
import ExchangeChooser from '../exchange/exchangeChooser'
import { StatusEnum } from '../../types'
import { Market, Random, exchangeInfo } from './orderMathRules.harness'

type Doc = Record<string, any>
type Process = { id: number; alive: boolean }

const running = new AsyncLocalStorage<Process>()
/** Never reused: a dead process may have died holding a lock. */
let processes = 0
/** A promise that never settles: what a dead process gets back. */
const never = () => new Promise<never>(() => undefined)

const copy = <T>(v: T): T => {
  if (Array.isArray(v)) return v.map(copy) as any
  if (v instanceof Types.ObjectId) return `${v}` as any
  if (v instanceof Date) return new Date(v) as any
  if (v instanceof Map)
    return new Map([...v].map(([k, x]) => [k, copy(x)])) as any
  if (v && typeof v === 'object') {
    const plain: any =
      typeof (v as any).toObject === 'function' ? (v as any).toObject() : v
    return Object.fromEntries(
      Object.entries(plain).map(([k, x]) => [k, copy(x)]),
    ) as any
  }
  return v
}

const valuesAt = (doc: any, path: string[]): any[] => {
  if (!path.length) return [doc]
  if (Array.isArray(doc)) {
    return /^\d+$/.test(path[0])
      ? valuesAt(doc[+path[0]], path.slice(1))
      : doc.flatMap((d) => valuesAt(d, path))
  }
  if (doc === null || typeof doc !== 'object') return [undefined]
  return valuesAt(doc[path[0]], path.slice(1))
}

const same = (a: any, b: any) => {
  if (a == null && b == null) return true
  if (a instanceof Types.ObjectId || b instanceof Types.ObjectId) {
    return `${a}` === `${b}`
  }
  if (a instanceof Date || b instanceof Date) return +a === +b
  return (
    a === b ||
    (typeof a === 'object' && JSON.stringify(a) === JSON.stringify(b))
  )
}

/** The one `$expr` the engine uses: a string quantity above zero. */
const exprMatches = (doc: Doc, e: any): boolean => {
  const value = (x: any): any =>
    typeof x === 'string' && x.startsWith('$')
      ? valuesAt(doc, x.slice(1).split('.'))[0]
      : x?.$convert
        ? Number(value(x.$convert.input)) || 0
        : x
  if (e.$gt) return value(e.$gt[0]) > value(e.$gt[1])
  throw new Error(`database simulation: $expr ${JSON.stringify(e)}`)
}

const operatorMatches = (found: any[], op: string, want: any): boolean => {
  const any = (f: (v: any) => boolean) =>
    found.some((v) => f(v) || (Array.isArray(v) && v.some(f)))
  switch (op) {
    case '$eq':
      return any((v) => same(v, want))
    case '$ne':
      return !any((v) => same(v, want))
    case '$in':
      return any((v) => want.some((w: any) => same(v, w)))
    case '$nin':
      return !any((v) => want.some((w: any) => same(v, w)))
    case '$exists':
      return found.some((v) => v !== undefined) === !!want
    case '$gt':
      return any((v) => v != null && v > want)
    case '$gte':
      return any((v) => v != null && v >= want)
    case '$lt':
      return any((v) => v != null && v < want)
    case '$lte':
      return any((v) => v != null && v <= want)
    case '$not':
      return !conditionMatches(found, want)
    case '$elemMatch':
      return found.some(
        (v) => Array.isArray(v) && v.some((x) => matches(x, want)),
      )
    case '$regex':
      return any((v) => typeof v === 'string' && new RegExp(want).test(v))
    default:
      throw new Error(`database simulation: operator ${op}`)
  }
}

const conditionMatches = (found: any[], want: any): boolean =>
  want &&
  typeof want === 'object' &&
  !(want instanceof Types.ObjectId) &&
  !(want instanceof Date) &&
  Object.keys(want).some((k) => k.startsWith('$'))
    ? Object.entries(want).every(([op, v]) => operatorMatches(found, op, v))
    : operatorMatches(found, '$eq', want)

export const matches = (doc: Doc, query: Doc = {}): boolean =>
  Object.entries(query).every(([key, want]) => {
    if (key === '$and') return want.every((q: Doc) => matches(doc, q))
    if (key === '$or') return want.some((q: Doc) => matches(doc, q))
    if (key === '$expr') return exprMatches(doc, want)
    return conditionMatches(valuesAt(doc, key.split('.')), want)
  })

const setAt = (doc: any, path: string, value: any) => {
  const keys = path.split('.')
  const last = keys.pop() as string
  let at = doc
  for (const k of keys) {
    at = at[k] ??= {}
  }
  if (value === undefined) delete at[last]
  else at[last] = value
}

const applyUpdate = (doc: Doc, update: Doc) => {
  for (const [key, value] of Object.entries(copy(update))) {
    if (!key.startsWith('$')) {
      if (value !== undefined) setAt(doc, key, value)
      continue
    }
    for (const [path, v] of Object.entries(value as Doc)) {
      const now = valuesAt(doc, path.split('.'))[0]
      if (key === '$set') {
        // mongoose drops an undefined value from an update
        if (v !== undefined) setAt(doc, path, v)
      } else if (key === '$unset') setAt(doc, path, undefined)
      else if (key === '$inc') setAt(doc, path, (now ?? 0) + v)
      else if (key === '$max') {
        if (now === undefined || now === null || v > now) setAt(doc, path, v)
      } else if (key === '$push') {
        setAt(doc, path, [...(now ?? []), ...((v as any)?.$each ?? [v])])
      } else if (key !== '$setOnInsert') {
        throw new Error(`database simulation: update ${key}`)
      }
    }
  }
}

/** Collections nothing in a deal reads back; writes to them are dropped. */
const WRITE_ONLY = new Set(['botEvent', 'botMessage', 'changeTrail'])

export class Database {
  rows = new Map<string, Doc[]>()

  of(name: string) {
    let get = this.rows.get(name)
    if (!get) this.rows.set(name, (get = []))
    return get
  }

  /** What mongoose would store for this document. */
  private stored(model: any, doc: Doc, created: boolean): Doc {
    const made = new model(doc)
    const error = made.validateSync()
    // An update only casts; the schema's other rules run on creation.
    const broken: any = Object.values(error?.errors ?? {}).filter(
      (e: any) => created || e.name === 'CastError',
    )[0]
    if (broken) throw broken
    const out = copy(made.toObject({ flattenMaps: true }))
    delete out.__v
    return out
  }

  /** Casts an updated row the way the schema would. */
  private update(model: any, row: Doc, update: Doc) {
    const next = copy(row)
    applyUpdate(next, update)
    const stored = this.stored(model, next, false)
    for (const k of Object.keys(row)) delete row[k]
    Object.assign(row, stored)
  }

  insert(model: any, doc: Doc) {
    const row = this.stored(model, copy(doc), true)
    const rows = this.of(model.modelName)
    if (
      row.clientOrderId &&
      rows.some((r) => r.clientOrderId === row.clientOrderId)
    ) {
      throw new Error(`E11000 duplicate key ${row.clientOrderId}`)
    }
    if (!WRITE_ONLY.has(model.modelName)) rows.push(row)
    return copy(row)
  }

  /** The `MongoCrud` methods, over this store. */
  methods(): Record<string, (...args: any[]) => Promise<any>> {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const db = this
    const ok = (data: any) => ({ status: StatusEnum.ok, reason: null, data })
    const done = (reason: string) => ({
      status: StatusEnum.ok,
      reason,
      data: null,
    })
    const call = (run: (model: any, ...args: any[]) => any) =>
      async function (this: any, ...args: any[]) {
        if (running.getStore()?.alive === false) return never()
        const input = args.map(copy)
        await null
        if (running.getStore()?.alive === false) return never()
        try {
          return run(this.model, ...input)
        } catch (e) {
          if (`${e}`.includes('simulation')) throw e
          return {
            status: StatusEnum.notok,
            reason: (e as Error).message,
            data: null,
          }
        }
      }
    return {
      createData: call((model, data) =>
        ok(
          db.insert(model, {
            created: new Date(),
            ...data,
            updated: new Date(),
          }),
        ),
      ),
      readData: call((model, query, _fields, options, isArray, withCount) => {
        let found = db.of(model.modelName).filter((d) => matches(d, query))
        for (const [k, dir] of Object.entries(options?.sort ?? {}).reverse()) {
          found = [...found].sort(
            (a, b) =>
              (valuesAt(a, k.split('.'))[0] > valuesAt(b, k.split('.'))[0]
                ? 1
                : -1) * +(dir as number),
          )
        }
        const count = found.length
        if (options?.limit) found = found.slice(0, options.limit)
        return ok({
          result: isArray
            ? copy(found)
            : found.length
              ? copy(found[0])
              : undefined,
          ...(withCount ? { count } : {}),
        })
      }),
      countData: call((model, query) =>
        ok({
          result: db.of(model.modelName).filter((d) => matches(d, query))
            .length,
        }),
      ),
      aggregate: call((model, stages) => {
        throw new Error(
          `database simulation: aggregate on ${model.modelName} ${JSON.stringify(stages)}`,
        )
      }),
      updateData: call((model, query, update, returnDoc, _t, upsert) => {
        const row = db.of(model.modelName).find((d) => matches(d, query))
        if (row) db.update(model, row, update)
        else if (upsert) {
          const doc: Doc = {}
          for (const [k, v] of Object.entries(query)) {
            if (!k.startsWith('$') && (typeof v !== 'object' || !v)) doc[k] = v
          }
          applyUpdate(doc, update)
          applyUpdate(doc, { $set: update.$setOnInsert ?? {} })
          db.insert(model, doc)
        }
        return returnDoc && row
          ? ok(copy(row))
          : done(`Data updated. Matched: ${row ? 1 : 0}`)
      }),
      updateManyData: call((model, query, update) => {
        const rows = db.of(model.modelName).filter((d) => matches(d, query))
        rows.forEach((r) => db.update(model, r, update))
        return done(`Data updated. Matched: ${rows.length}`)
      }),
      deleteData: call((model, query) => {
        const rows = db.of(model.modelName)
        const at = rows.findIndex((d) => matches(d, query))
        if (at !== -1) rows.splice(at, 1)
        return done('Record deleted')
      }),
      deleteManyData: call((model, query) => {
        const rows = db.of(model.modelName)
        const left = rows.filter((d) => !matches(d, query))
        rows.splice(0, rows.length, ...left)
        return done('Deleted')
      }),
      bulkUpsertById: call(() => ok({ upserted: 0, modified: 0 })),
    }
  }
}

/** The few Redis commands the engine uses. Survives a process, like Redis. */
export class FakeRedis {
  isReady = true
  values = new Map<string, string>()
  hashes = new Map<string, Map<string, string>>()
  private lists = new Map<string, string[]>()
  private async alive<T>(run: () => T): Promise<T> {
    if (running.getStore()?.alive === false) return never()
    await null
    return run()
  }
  set = (k: string, v: string) => this.alive(() => void this.values.set(k, v))
  setNX = (k: string, v: string) =>
    this.alive(() => !this.values.has(k) && !!this.values.set(k, v))
  get = (k: string) => this.alive(() => this.values.get(k) ?? null)
  del = (k: string) =>
    this.alive(() => void (this.values.delete(k), this.hashes.delete(k)))
  expire = () => this.alive(() => undefined)
  hSet = (k: string, f: string, v: string) =>
    this.alive(() => {
      const h = this.hashes.get(k) ?? new Map()
      this.hashes.set(k, h.set(f, v))
    })
  hGet = (k: string, f: string) =>
    this.alive(() => this.hashes.get(k)?.get(f) ?? null)
  hGetAll = (k: string) =>
    this.alive(() => Object.fromEntries(this.hashes.get(k) ?? []))
  hDel = (k: string, f: string) =>
    this.alive(() => void this.hashes.get(k)?.delete(f))
  /** No funding settlements happen in these deals. */
  zRangeByScore = () => this.alive((): string[] => [])
  publish = () => this.alive(() => undefined)
  subscribe = async () => undefined
  unsubscribe = async () => undefined
  listPush = (k: string, v: string) =>
    this.alive(() => void this.lists.set(k, [...(this.lists.get(k) ?? []), v]))
  listPop = (k: string) => this.alive(() => this.lists.get(k)?.shift() ?? null)
}

export type VenueOrder = {
  symbol: string
  clientOrderId: string
  orderId: string
  side: 'BUY' | 'SELL'
  type: 'LIMIT' | 'MARKET'
  price: number
  origQty: number
  executed: Big
  quote: Big
  status: 'NEW' | 'PARTIALLY_FILLED' | 'FILLED' | 'CANCELED'
  reduceOnly: boolean
  positionSide: 'BOTH' | 'LONG' | 'SHORT'
  updateTime: number
}

export type VenueOptions = {
  symbol: string
  market: Market
  futures: boolean
  hedge?: boolean
  fee: number
  leverage?: number
  base?: number
  quote?: number
}

/** An exchange with one pair and one account. */
export class Venue {
  price: number
  orders = new Map<string, VenueOrder>()
  base: Big
  quote: Big
  /** futures position by side; one-way accounts use BOTH */
  positions: Record<string, Big> = {
    BOTH: new Big(0),
    LONG: new Big(0),
    SHORT: new Big(0),
  }
  refusals: string[] = []
  /** Answers the next N cancels / placements with this error instead. */
  failNext: { call: 'openOrder' | 'cancelOrder'; reason: string }[] = []
  listeners = new Set<(report: any) => void>()
  private seq = 1000

  constructor(
    public o: VenueOptions,
    private now: () => number,
  ) {
    this.price = o.market.price
    this.base = new Big(o.base ?? 0)
    this.quote = new Big(o.quote ?? 1e9)
  }

  get resting() {
    return [...this.orders.values()].filter(
      (x) => x.status === 'NEW' || x.status === 'PARTIALLY_FILLED',
    )
  }

  private left = (x: VenueOrder) => new Big(x.origQty).minus(x.executed)

  private answer(x: VenueOrder) {
    const executed = x.executed.toFixed()
    return {
      symbol: x.symbol,
      orderId: x.orderId,
      clientOrderId: x.clientOrderId,
      transactTime: x.updateTime,
      updateTime: x.updateTime,
      price: `${x.price}`,
      origQty: `${x.origQty}`,
      executedQty: executed,
      cummulativeQuoteQty: x.quote.toFixed(),
      status: x.status,
      type: x.type,
      side: x.side,
      reduceOnly: x.reduceOnly,
      positionSide: x.positionSide,
      fills: [],
    }
  }

  private report(x: VenueOrder) {
    const event = {
      eventType: 'executionReport',
      eventTime: x.updateTime,
      creationTime: x.updateTime,
      orderTime: x.updateTime,
      newClientOrderId: x.clientOrderId,
      originalClientOrderId: x.clientOrderId,
      orderId: x.orderId,
      orderStatus: x.status,
      orderType: x.type,
      price: `${x.price}`,
      quantity: `${x.origQty}`,
      side: x.side,
      symbol: x.symbol,
      totalTradeQuantity: x.executed.toFixed(),
      totalQuoteTradeQuantity: x.quote.toFixed(),
    }
    for (const l of this.listeners) l({ ...event })
  }

  private bad = (reason: string) => {
    this.refusals.push(reason)
    return { status: StatusEnum.notok, reason, data: null }
  }
  private good = (data: any) => ({ status: StatusEnum.ok, reason: null, data })

  private execute(x: VenueOrder, qty: Big, price: number) {
    const value = qty.times(price)
    const fee = value.times(this.o.fee)
    x.executed = x.executed.plus(qty)
    x.quote = x.quote.plus(value)
    x.status = this.left(x).lte(0) ? 'FILLED' : 'PARTIALLY_FILLED'
    x.updateTime = this.now()
    const sign = x.side === 'BUY' ? 1 : -1
    if (this.o.futures) {
      this.positions[x.positionSide] = this.positions[x.positionSide].plus(
        qty.times(sign),
      )
      this.quote = this.quote.minus(fee)
    } else if (x.side === 'BUY') {
      // spot venues take a buyer's fee in the coin bought
      this.base = this.base.plus(qty.times(1 - this.o.fee))
      this.quote = this.quote.minus(value)
    } else {
      this.base = this.base.minus(qty)
      this.quote = this.quote.plus(value).minus(fee)
    }
  }

  /** Signed position a reduce-only order on `side` may still close. */
  private room(x: Pick<VenueOrder, 'side' | 'positionSide'>) {
    const p = this.positions[x.positionSide]
    const closes = x.side === 'SELL' ? p : p.times(-1)
    return closes.gt(0) ? closes : new Big(0)
  }

  /** Fill part or all of a resting order at its price. */
  fill(x: VenueOrder, share = 1) {
    const step = this.o.market.step
    let qty = this.left(x)
    if (share < 1) {
      const part = qty.times(share).div(step).round(0, 0).times(step)
      if (part.gt(0)) qty = part
    }
    if (x.reduceOnly) {
      const room = this.room(x)
      if (qty.gt(room)) qty = room
    }
    if (qty.lte(0)) {
      x.status = 'CANCELED'
      x.updateTime = this.now()
    } else {
      this.execute(x, qty, x.price)
    }
    this.report(x)
  }

  /** Move the market; orders it crosses fill, all but the last one in full. */
  move(price: number, lastShare = 1) {
    const up = price > this.price
    this.price = price
    const crossed = this.resting
      .filter((x) => (x.side === 'SELL' ? x.price <= price : x.price >= price))
      .sort((a, b) => (up ? a.price - b.price : b.price - a.price))
    crossed.forEach((x, i) =>
      this.fill(x, i === crossed.length - 1 ? lastShare : 1),
    )
    return crossed.length
  }

  /** The exchange or the account owner cancels an order. */
  cancelByVenue(x: VenueOrder) {
    x.status = 'CANCELED'
    x.updateTime = this.now()
    this.report(x)
  }

  private openOrder(req: any) {
    const { market: m } = this.o
    const fail = this.failNext.findIndex((f) => f.call === 'openOrder')
    if (fail !== -1) return this.bad(this.failNext.splice(fail, 1)[0].reason)
    if (this.orders.has(req.newClientOrderId)) {
      return this.bad('Duplicate order sent.')
    }
    const qty = new Big(req.quantity)
    if (qty.lte(0) || !qty.mod(m.step).eq(0)) {
      return this.bad(`Filter failure: LOT_SIZE ${qty}`)
    }
    const market = req.type === 'MARKET'
    const at = market ? this.price : +req.price
    if (qty.lt(m.minQty)) return this.bad(`Filter failure: LOT_SIZE min ${qty}`)
    if (!req.reduceOnly && qty.times(at).lt(m.minNotional)) {
      return this.bad(`Filter failure: NOTIONAL ${qty.times(at)}`)
    }
    const positionSide = this.o.hedge ? (req.positionSide ?? 'BOTH') : 'BOTH'
    const x: VenueOrder = {
      symbol: req.symbol,
      clientOrderId: req.newClientOrderId,
      orderId: `${++this.seq}`,
      side: req.side,
      type: market ? 'MARKET' : 'LIMIT',
      price: at,
      origQty: +qty,
      executed: new Big(0),
      quote: new Big(0),
      status: 'NEW',
      // A hedge-mode order against its own side only ever closes.
      reduceOnly:
        !!req.reduceOnly ||
        (positionSide === 'LONG' && req.side === 'SELL') ||
        (positionSide === 'SHORT' && req.side === 'BUY'),
      positionSide,
      updateTime: this.now(),
    }
    if (this.o.futures) {
      if (x.reduceOnly && this.room(x).lte(0)) {
        return this.bad('ReduceOnly Order is rejected.')
      }
    } else {
      const locked = this.resting
        .filter((r) => r.side === x.side)
        .reduce(
          (a, r) => a.plus(this.left(r).times(x.side === 'SELL' ? 1 : r.price)),
          new Big(0),
        )
      const need = x.side === 'SELL' ? qty : qty.times(at)
      const free = (x.side === 'SELL' ? this.base : this.quote).minus(locked)
      if (free.lt(need)) {
        return this.bad(
          'Account has insufficient balance for requested action.',
        )
      }
    }
    this.orders.set(x.clientOrderId, x)
    const taker =
      market || (x.side === 'BUY' ? at >= this.price : at <= this.price)
    if (taker) {
      const room = x.reduceOnly && this.o.futures ? this.room(x) : undefined
      const size = room && room.lt(qty) ? room : qty
      this.execute(x, size, this.price)
      if (market) x.price = this.price
      if (size.lt(qty)) x.status = 'CANCELED'
      this.report(x)
    }
    return this.good(this.answer(x))
  }

  private cancelOrder(req: any) {
    const fail = this.failNext.findIndex((f) => f.call === 'cancelOrder')
    if (fail !== -1) return this.bad(this.failNext.splice(fail, 1)[0].reason)
    const x = this.orders.get(req.newClientOrderId)
    if (!x || !this.resting.includes(x)) return this.bad('Unknown order sent.')
    x.status = 'CANCELED'
    x.updateTime = this.now()
    this.report(x)
    return this.good(this.answer(x))
  }

  balances() {
    const row = (asset: string, total: Big, locked: Big) => ({
      asset,
      free: +total.minus(locked),
      locked: +locked,
    })
    const lock = (side: string) =>
      this.o.futures
        ? new Big(0)
        : this.resting
            .filter((r) => r.side === side)
            .reduce(
              (a, r) =>
                a.plus(this.left(r).times(side === 'SELL' ? 1 : r.price)),
              new Big(0),
            )
    return [
      row('AAA', this.base, lock('SELL')),
      row('USDT', this.quote, lock('BUY')),
    ]
  }

  private positionRows() {
    const sides = this.o.hedge ? ['LONG', 'SHORT'] : ['BOTH']
    return sides.map((s) => ({
      symbol: this.o.symbol,
      positionAmt: this.positions[s].toFixed(),
      positionSide: s,
      leverage: `${this.o.leverage ?? 1}`,
      isolated: true,
      entryPrice: `${this.price}`,
      markPrice: `${this.price}`,
    }))
  }

  /** What the engine gets as its exchange connection. */
  client(proc: Process): any {
    const api: Record<string, (...args: any[]) => any> = {
      openOrder: (r) => this.openOrder(r),
      cancelOrder: (r) => this.cancelOrder(r),
      getOrder: (r) => {
        const x = this.orders.get(r.newClientOrderId)
        return x
          ? this.good(this.answer(x))
          : {
              status: StatusEnum.notok,
              reason: 'Order does not exist.',
              data: null,
            }
      },
      getAllOpenOrders: (_s, returnOrders) =>
        this.good(
          returnOrders
            ? this.resting.map((x) => this.answer(x))
            : this.resting.length,
        ),
      latestPrice: () => this.good(this.price),
      latestPriceFresh: () => this.good(this.price),
      getAllPrices: () =>
        this.good([{ pair: this.o.symbol, price: this.price }]),
      getAllPricesFresh: () =>
        this.good([{ pair: this.o.symbol, price: this.price }]),
      getBalance: () => this.good(this.balances()),
      getHedge: () => this.good(!!this.o.hedge),
      futures_getPositions: () => this.good(this.positionRows()),
      changeLeverage: () => this.good(this.o.leverage ?? 1),
      changeMargin: () => this.good('isolated'),
    }
    return new Proxy(
      {},
      {
        get: (_t, name: string) => {
          if (name === 'then') return undefined
          if (name === 'setRequestContext') return () => undefined
          if (name === 'returnBad') {
            return () => (e: Error) => ({
              status: StatusEnum.notok,
              reason: e.message,
              data: null,
            })
          }
          if (name === 'returnGood') {
            return () => (data: any) => this.good(data)
          }
          const call = api[name]
          return async (...args: any[]) => {
            if (!call) throw new Error(`exchange simulation: no ${name}`)
            if (!proc.alive) return never()
            // one network trip there, one back: a process can die on either
            await new Promise((r) => setTimeout(r, 5))
            if (!proc.alive) return never()
            const out = call(...args)
            await new Promise((r) => setTimeout(r, 5))
            return proc.alive ? out : never()
          }
        },
      },
    )
  }
}

export const USER = '0000000000000000000000a1'
export const SYMBOL = 'AAAUSDT'
const EXCHANGE_UUID = 'sim-exchange'

/** Worlds made in this process so far. */
let worlds = 0

export class World {
  db = new Database()
  redis = new FakeRedis()
  venue: Venue
  clock: sinon.SinonFakeTimers
  /** Warnings and errors the engine logged, for the failure message. */
  log: string[] = []
  /** Errors nothing in the engine caught. */
  lost: string[] = []
  private key = encrypt('simulation')
  private restore: (() => void)[] = []

  constructor(public o: VenueOptions & { exchange: string }) {
    // A day of its own: the engine keeps per-second windows (request
    // pacing) between worlds, and worlds that shared a start time shared them.
    this.clock = sinon.useFakeTimers({
      now: Date.UTC(2026, 0, 5) + worlds++ * 86_400_000,
      toFake: [
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'Date',
      ],
    })
    this.venue = new Venue(o, () => Date.now())
    this.patch(MongoCrud.prototype, this.db.methods())
    // Another spec in the same run may have put its own methods on a shared
    // table; those would come first.
    for (const table of Object.values(tables as Record<string, any>)) {
      if (!(table instanceof MongoCrud)) continue
      for (const k of Object.keys(this.db.methods())) {
        const own = Object.getOwnPropertyDescriptor(table, k)
        if (!own) continue
        delete (table as any)[k]
        this.restore.push(() => Object.defineProperty(table, k, own))
      }
    }
    this.patch(RedisClient, { getInstance: async () => this.redis as any })
    this.patch(ExchangeChooser, {
      chooseExchangeFactory: () => () =>
        this.venue.client({ id: 0, alive: true }),
    })
    // Timers keep the async context of the process that armed them, and die
    // with it.
    for (const name of ['setTimeout', 'setInterval'] as const) {
      const fake: any = globalThis[name]
      this.patch(globalThis, {
        [name]: (fn: any, ms?: number, ...args: any[]) => {
          const proc = running.getStore()
          return fake(() => {
            if (!proc) return fn(...args)
            if (proc.alive) running.run(proc, fn, ...args)
          }, ms)
        },
      })
    }
    // Locks live in process memory: a new process starts with none.
    const { lock, release } = IdMutex.prototype
    const own = (id: string) => `${running.getStore()?.id ?? 0}:${id}`
    this.patch(IdMutex.prototype, {
      lock(this: IdMutex, id: string, limit?: number) {
        return lock.call(this, own(id), limit)
      },
      release(this: IdMutex, id: string) {
        return release.call(this, own(id))
      },
    })
    const note =
      (level: string) =>
      (...msg: any[]) => {
        this.log.push(
          `${new Date().toISOString().slice(11, 23)} ${level} ${msg
            .map((m) => (m instanceof Error ? m.stack : `${m}`))
            .join(' ')}`,
        )
      }
    const lost = (e: any) => {
      note('LOST')(e)
      this.lost.push(`${e?.message ?? e}`)
    }
    process.on('unhandledRejection', lost)
    this.restore.push(() => process.off('unhandledRejection', lost))
    this.patch(logger, {
      info: note('info'),
      debug: process.env.DEAL_LOG === '2' ? note('debug') : () => undefined,
      warn: note('WARN'),
      error: note('ERROR'),
    })
  }

  private patch(target: any, methods: Record<string, any>) {
    for (const [k, v] of Object.entries(methods)) {
      const own = Object.prototype.hasOwnProperty.call(target, k)
      const was = target[k]
      target[k] = v
      this.restore.push(() => {
        if (own) target[k] = was
        else delete target[k]
      })
    }
  }

  close() {
    this.restore.reverse().forEach((f) => f())
    this.clock.restore()
  }

  /** The services every bot of a worker shares. */
  private shared(proc: Process) {
    const info = {
      ...exchangeInfo(this.o.market),
      pair: this.o.symbol,
      exchange: this.o.exchange,
    }
    const user = {
      _id: USER,
      exchanges: [
        {
          uuid: EXCHANGE_UUID,
          provider: this.o.exchange,
          key: this.key,
          secret: this.key,
          hedge: !!this.o.hedge,
        },
      ],
      onboardingSteps: { deployLiveBot: true },
      roles: [],
    }
    const nothing = async () => undefined
    return {
      proc,
      getExchangeInfo: async () => copy(info),
      getUserFee: async () => ({ maker: this.o.fee, taker: this.o.fee }),
      getUserSchema: async () => copy(user),
      getGlobalVars: nothing,
      getPairByCode: async () => this.o.symbol,
      unsubscribeFromExchange: nothing,
      unsubscribeFromUserFee: nothing,
      unsubscribeFromUser: nothing,
      unsubscribeFromGlobalVars: nothing,
      usdCache: {
        getData: async () => ({ price: 1, time: Date.now() }),
        setData: nothing,
        unsubscribeFrom: nothing,
      },
      streamData: { unsubscribeFrom: nothing },
    }
  }

  /** Start a bot process. `make` builds the real bot class. */
  spawn(make: () => any): SimBot {
    const proc: Process = { id: ++processes, alive: true }
    const bot = running.run(proc, () => {
      const b = make()
      b.sharedData = this.shared(proc)
      b.sharedStream = {
        addListener: (_c: string, _id: string, cb: any) => {
          this.venue.listeners.add(deliver(cb))
        },
        removeListener: () => undefined,
        addOrder: () => undefined,
        removeOrder: () => undefined,
        resubscribe: async () => 0,
      }
      b.exchangeChooser = {
        chooseExchangeFactory: () => () => this.venue.client(proc),
      }
      b.rabbitClient = {
        send: async () => undefined,
        sendWithCallback: async () => undefined,
        listenWithCallback: async () => undefined,
        consume: async () => undefined,
      }
      b.botService = { callBotFunctionFromMeta: async () => undefined }
      // Spec 501 §6: a refused close asks. The simulated contract trades.
      b.contractState = async () => ({ state: 'live' })
      return b
    })
    const seen = new Map<any, (r: any) => void>()
    const deliver = (cb: any) => {
      let f = seen.get(cb)
      if (!f) {
        f = (r: any) =>
          setTimeout(() => {
            if (proc.alive) running.run(proc, () => void cb(r))
          }, 8)
        seen.set(cb, f)
      }
      return f
    }
    return {
      bot,
      proc,
      run: (fn) => running.run(proc, fn),
      kill: () => {
        proc.alive = false
        seen.forEach((f) => this.venue.listeners.delete(f))
      },
    }
  }

  /** Let simulated time pass. */
  async pass(ms: number) {
    await this.clock.tickAsync(ms)
  }

  /** Runs an engine call to the end, letting time pass while it works. */
  async finish<T>(work: Promise<T>, what: string, limitMs = 10 * 60e3) {
    let state: 'running' | 'done' = 'running'
    let error: unknown
    let result: T | undefined
    work.then(
      (r) => {
        result = r
        state = 'done'
      },
      (e) => {
        error = e
        state = 'done'
      },
    )
    for (let t = 0; t < limitMs && state === 'running'; t += 50) {
      await this.clock.tickAsync(50)
    }
    if (state === 'running') throw new Error(`${what} never finished`)
    if (error) throw error
    return result as T
  }
}

export type SimBot = {
  bot: any
  proc: Process
  run: <T>(fn: () => T) => T
  kill: () => void
}

/** Document id number `n`, stable between runs. */
export const idOf = (n: number) => n.toString(16).padStart(24, '0')

export { Random, EXCHANGE_UUID }
