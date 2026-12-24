process.env.NODE_ENV = 'testing'

/**
 * The hedge deal lists combine the list's own scope with the column filters of
 * the request (spec 467).
 *
 * Drives the REAL list methods on an `Object.create`-d `Bot`; the DAOs are
 * stubbed with a small matcher over in-memory rows.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { DCADealStatusEnum, DCATypeEnum, StatusEnum } from '../../types'
import Bot from './index'

type Row = Record<string, unknown>

const OPS: Record<string, (value: any, arg: any) => boolean> = {
  $eq: (v, a) => v === a,
  $ne: (v, a) => v !== a,
  $in: (v, a) => a.includes(v),
  $nin: (v, a) => !a.includes(v),
  $exists: (v, a) => (v !== undefined) === a,
}

const matches = (row: Row, query: Row): boolean =>
  Object.entries(query).every(([key, cond]: [string, any]) => {
    if (key === '$and') return cond.every((c: Row) => matches(row, c))
    if (key === '$or') return cond.some((c: Row) => matches(row, c))
    if (cond === null || typeof cond !== 'object') return row[key] === cond
    return Object.entries(cond).every(([op, arg]) => {
      if (!OPS[op]) throw new Error(`matcher: unsupported operator ${op}`)
      return OPS[op](row[key], arg)
    })
  })

const row = (_id: string, over: Row = {}): Row => ({
  _id,
  userId: 'u1',
  paperContext: false,
  status: DCADealStatusEnum.open,
  botId: 'leg1',
  exchangeUUID: 'ex1',
  parentBotId: 'hedge1',
  type: DCATypeEnum.regular,
  ...over,
})

const ROWS: Row[] = [
  row('live'),
  row('live-leg2', { botId: 'leg2', exchangeUUID: 'ex2' }),
  row('live-closed', { status: DCADealStatusEnum.closed }),
  row('paper', { paperContext: true }),
  row('terminal', { type: DCATypeEnum.terminal }),
  row('not-hedge', { parentBotId: undefined }),
  row('u2-live', { userId: 'u2' }),
  row('u2-paper', { userId: 'u2', paperContext: true }),
]

const dao = (rows: Row[]) => ({
  readData: async (query: Row) => {
    const result = rows.filter((r) => matches(r, query)).map((r) => ({ ...r }))
    return {
      status: StatusEnum.ok,
      reason: null,
      data: { result, count: result.length },
    }
  },
})

type Item = { field: string; operator: string; value?: string }

const list = async (
  method: string,
  items: Item[],
  o: { paper?: boolean; or?: boolean; botId?: string; exchange?: string } = {},
) => {
  const bot: any = Object.create(Bot.prototype)
  bot.dcaDealsDb = bot.comboDealsDb = dao(ROWS)
  bot.dcaBotDb = bot.comboBotDb = dao([])
  const res = await bot[method](
    { _id: 'u1' },
    !!o.paper,
    {
      filterModel: {
        items: items.map((i) => ({ ...i })),
        ...(o.or ? { linkOperator: 'or' } : {}),
      },
    },
    o.botId,
    o.exchange,
  )
  expect(res.status).to.equal(StatusEnum.ok)
  const ids = res.data.result.map((d: Row) => d._id)
  expect(res.total).to.equal(ids.length)
  return ids
}

const OWN = ['live', 'live-leg2']

for (const method of [
  'getHedgeComboDealListGraphQl',
  'getHedgeDcaDealListGraphQl',
]) {
  describe(`${method}: list scope and column filters (spec 467)`, () => {
    // §1.1
    const scope: [string, Item[], string[], boolean?][] = [
      ['userId isNotEmpty', [{ field: 'userId', operator: 'isNotEmpty' }], OWN],
      [
        'userId equals',
        [{ field: 'userId', operator: 'equals', value: 'u2' }],
        [],
      ],
      [
        'userId isAnyOf',
        [{ field: 'userId', operator: 'isAnyOf', value: 'u1,u2' }],
        OWN,
      ],
      [
        'userId twice',
        [
          { field: 'userId', operator: 'isAnyOf', value: 'u1,u2' },
          { field: 'userId', operator: 'isNotEmpty' },
        ],
        OWN,
      ],
      [
        'paperContext is false on the paper list',
        [{ field: 'paperContext', operator: 'is', value: 'false' }],
        [],
        true,
      ],
      ['type isNotEmpty', [{ field: 'type', operator: 'isNotEmpty' }], OWN],
    ]
    for (const [name, items, expected, paper] of scope) {
      for (const or of [false, true]) {
        it(`keeps the list scope: ${name}${or ? ' (or)' : ''}`, async () => {
          expect(await list(method, items, { paper, or })).to.deep.equal(
            expected,
          )
        })
      }
    }

    // §1.2
    it('lists open deals of the context when no filter is sent', async () => {
      expect(await list(method, [])).to.deep.equal(OWN)
      expect(await list(method, [], { paper: true })).to.deep.equal(['paper'])
    })

    it('a status filter replaces the default statuses', async () => {
      expect(
        await list(method, [
          { field: 'status', operator: 'isAnyOf', value: 'closed,canceled' },
        ]),
      ).to.deep.equal(['live-closed'])
    })

    it('filters by bot and exchange, as items or as arguments', async () => {
      const leg2 = ['live-leg2']
      expect(
        await list(method, [
          { field: 'status', operator: 'isAnyOf', value: 'open,error,start' },
          { field: 'botId', operator: 'isAnyOf', value: 'leg2,leg3' },
        ]),
      ).to.deep.equal(leg2)
      expect(
        await list(method, [
          { field: 'exchangeUUID', operator: 'equals', value: 'ex2' },
        ]),
      ).to.deep.equal(leg2)
      expect(await list(method, [], { botId: 'leg2' })).to.deep.equal(leg2)
      expect(await list(method, [], { exchange: 'ex2' })).to.deep.equal(leg2)
    })
  })
}
