/**
 * Spec 521 — shared fakes for the tests that drive the real start, save and
 * new-deal paths: the other bots of the account, the venue and the lock store.
 * No network, no Mongo, no Redis.
 */
import { createRequire } from 'module'
import {
  BotMarginTypeEnum,
  BotStatusEnum,
  DCADealStatusEnum,
  ExchangeEnum,
  StatusEnum,
  StrategyEnum,
} from '../../types'
import { MemoryFundingLockStore } from './fundingLock'
import { PairLeverageLock } from './pairLeverageLock'

const dbInit = createRequire(__filename)('../db/dbInit')

export const SYMBOL = 'BTCUSDT'
export const ACCOUNT = '00000000-0000-4000-8000-000000000521'
export const USER = '000000000000000000000522'
export const SELF = '000000000000000000000521'
export const OTHER = '00000000000000000000052a'

export const ok = (data: unknown) => ({
  status: StatusEnum.ok,
  data,
  reason: null,
})
export const notok = (reason: string) => ({
  status: StatusEnum.notok,
  data: null,
  reason,
})

export type OtherBot = {
  id?: string
  name?: string
  kind: 'dca' | 'combo' | 'grid'
  leverage?: number
  marginType?: BotMarginTypeEnum
  strategy?: StrategyEnum
  symbol?: string
  exchangeUUID?: string
  /** Status of its deal (dca, combo) or of the bot itself (grid). */
  status?: string
  /** Grid: signed side of the position it holds; none when absent. */
  position?: { side: string; qty: number; price: number }
}

const get = (row: any, path: string) =>
  path.split('.').reduce((v, k) => v?.[k], row)

const same = (a: unknown, b: unknown) =>
  `${a}` === `${b}` || (Array.isArray(a) && a.some((x) => `${x}` === `${b}`))

/** The few Mongo operators the lookups use. An unknown one is an error. */
const matches = (row: any, filter: Record<string, any>): boolean =>
  Object.entries(filter).every(([path, want]) => {
    const value = get(row, path)
    if (
      want === null ||
      typeof want !== 'object' ||
      !Object.keys(want).some((k) => k.startsWith('$'))
    ) {
      return same(value, want)
    }
    return Object.entries(want as Record<string, any>).every(([op, arg]) => {
      switch (op) {
        case '$ne':
          return !same(value ?? null, arg)
        case '$eq':
          return same(value, arg)
        case '$in':
          return arg.some((a: unknown) => same(value, a))
        case '$nin':
          return !arg.some((a: unknown) => same(value, a))
        case '$exists':
          return (value !== undefined) === arg
        default:
          throw new Error(`fake db: operator ${op}`)
      }
    })
  })

/** Replaces the deal and bot collections; returns the undo. */
export const withOtherBots = (others: OtherBot[]) => {
  const bots = (kind: OtherBot['kind']) =>
    others
      .filter((o) => o.kind === kind)
      .map((o) => ({
        _id: o.id ?? OTHER,
        userId: USER,
        exchangeUUID: o.exchangeUUID ?? ACCOUNT,
        status: kind === 'grid' ? (o.status ?? BotStatusEnum.open) : 'open',
        ...(o.position ? { position: o.position } : {}),
        settings: {
          name: o.name ?? 'Other bot',
          pair: kind === 'grid' ? (o.symbol ?? SYMBOL) : [o.symbol ?? SYMBOL],
          leverage: o.leverage ?? 8,
          marginType: o.marginType ?? BotMarginTypeEnum.isolated,
        },
      }))
  const deals = (kind: OtherBot['kind']) =>
    others
      .filter((o) => o.kind === kind)
      .map((o, i) => ({
        _id: `00000000000000000000d${i}${kind === 'dca' ? '01' : '02'}`,
        userId: USER,
        botId: o.id ?? OTHER,
        exchangeUUID: o.exchangeUUID ?? ACCOUNT,
        status: o.status ?? DCADealStatusEnum.open,
        strategy: o.strategy ?? StrategyEnum.long,
        symbol: { symbol: o.symbol ?? SYMBOL },
        settings: {},
      }))
  const tables: [string, any[]][] = [
    ['dcaDealsDb', deals('dca')],
    ['comboDealsDb', deals('combo')],
    ['dcaBotDb', bots('dca')],
    ['comboBotDb', bots('combo')],
    ['botDb', bots('grid')],
  ]
  const saved = tables.map(([name]) => [name, dbInit[name].readData] as const)
  for (const [name, rows] of tables) {
    dbInit[name].readData = async (
      filter: any,
      _fields: unknown,
      _options: unknown,
      many?: boolean,
    ) => {
      const found = rows.filter((r) => matches(r, filter))
      return ok({
        result: many ? found : found[0],
        count: found.length,
      })
    }
  }
  return () => {
    for (const [name, readData] of saved) {
      dbInit[name].readData = readData
    }
  }
}

/** The lock in memory; returns the store, to look at what is held. */
export const withMemoryLock = () => {
  const store = new MemoryFundingLockStore()
  PairLeverageLock.getInstance().setStore(store)
  return store
}

export type VenueRow = {
  symbol?: string
  leverage?: string
  isolated?: boolean
  positionAmt?: string
  positionSide?: string
}

/** A venue that answers positions and records what it is asked to change. */
export const fakeVenue = (rows: VenueRow[] | 'unreadable' = []) => {
  const calls: { call: string; req?: any }[] = []
  const venue = {
    calls,
    leverages: () => calls.filter((c) => c.call === 'leverage'),
    margins: () => calls.filter((c) => c.call === 'margin'),
    getHedge: async () => ok(false),
    futures_getPositions: async () => {
      calls.push({ call: 'read' })
      return rows === 'unreadable'
        ? notok('timeout')
        : ok(
            rows.map((r) => ({
              symbol: SYMBOL,
              leverage: '0',
              isolated: true,
              positionAmt: '0',
              positionSide: 'BOTH',
              ...r,
            })),
          )
    },
    changeLeverage: async (req: any): Promise<any> => {
      calls.push({ call: 'leverage', req })
      return ok(req.leverage)
    },
    changeMargin: async (req: any): Promise<any> => {
      calls.push({ call: 'margin', req })
      return ok(true)
    },
  }
  return venue
}

export const PERP = ExchangeEnum.binanceUsdm
