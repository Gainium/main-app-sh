process.env.NODE_ENV = 'testing'

/**
 * Spec: main-app `specs/638.settings-change-event-names-what-changed.md`
 * §2, §3. The real save methods off the prototype, with fake collaborators.
 */
import { describe, it, afterEach } from 'mocha'
import { expect } from 'chai'
import Bot from './index'
import { hedgeDCABotDb } from '../db/dbInit'
import { StatusEnum } from '../../types'

const ok = (result: unknown) => ({
  status: StatusEnum.ok,
  reason: '',
  data: { result },
})

const settings = (strategy = 'LONG') => ({
  name: 'b',
  strategy,
  useMulti: true,
  useDca: false,
  pair: ['ETHUSDT'],
  baseOrderSize: '50',
  orderSizeType: 'quote',
  profitCurrency: 'quote',
  futures: true,
  indicators: [],
  entryExecution: { mode: 'market', repriceSec: 10 },
  slExecution: { mode: 'market' },
})

const LEGS = { long: 'leg-long', short: 'leg-short' }
const realRead = hedgeDCABotDb.readData
const realUpdate = hedgeDCABotDb.updateData

const harness = (kind?: 'signal') => {
  const docs: Record<string, any> = {
    bot: { _id: 'bot', settings: settings() },
    [LEGS.long]: {
      _id: LEGS.long,
      parentBotId: 'h',
      settings: settings('LONG'),
    },
    [LEGS.short]: {
      _id: LEGS.short,
      parentBotId: 'h',
      settings: settings('SHORT'),
    },
  }
  Object.values(docs).forEach((d) =>
    Object.assign(d, { userId: 'u', status: 'open', exchange: 'binanceUsdm' }),
  )
  const events: { botId: string; description: string }[] = []
  const posts: any[] = []
  const trails: any[] = []
  const saved: any[] = []
  const bot: any = Object.create((Bot as any).prototype)
  const db = {
    readData: async (f: any) => ok(docs[f._id]),
    updateData: async (f: any, u: any) => {
      saved.push({ id: f._id, set: u.$set })
      return { ...ok(null), data: docs[f._id] }
    },
  }
  Object.assign(bot, {
    useBots: true,
    dcaBots: Object.keys(docs).map((id) => ({ id, userId: 'u', worker: 1 })),
    comboBots: [{ id: 'bot', userId: 'u', worker: 1 }],
    hedgeDcaBots: [],
    getWorkerById: () => ({ postMessage: (m: any) => posts.push(m) }),
    getBot: async () => ok(docs.bot),
    botEventDb: { createData: async (e: any) => events.push(e) },
    pairsDb: { readData: async () => ok([]) },
    dcaBotDb: db,
    comboBotDb: db,
    recordChangeTrail: (t: any) => trails.push(t),
    // The queue: arguments arrive as JSON.
    callExternalBotService: async (
      _t: unknown,
      method: string,
      _n: unknown,
      ...args: unknown[]
    ) => bot[method](...JSON.parse(JSON.stringify(args))),
  })
  const container = {
    _id: 'h',
    kind,
    signalSettings: { allowShort: true, maxSignalAgeSec: 60 },
    bots: [docs[LEGS.long], docs[LEGS.short]],
  }
  ;(hedgeDCABotDb as any).readData = async () => ok(container)
  ;(hedgeDCABotDb as any).updateData = async () => ok(container)
  return { bot, events, posts, trails, saved, docs }
}

const hedgeSave = (
  h: ReturnType<typeof harness>,
  long: object,
  short: object,
  signal: boolean,
  signalChange?: string,
) =>
  h.bot.changeHedgeDcaBot(
    {
      id: 'h',
      long: { id: LEGS.long, ...long },
      short: { id: LEGS.short, ...short },
      ...(signalChange ? { signalChange } : {}),
    },
    'u',
    false,
    signal,
  )

describe('settings-change events', () => {
  afterEach(() => {
    ;(hedgeDCABotDb as any).readData = realRead
    ;(hedgeDCABotDb as any).updateData = realUpdate
  })

  for (const [method, label] of [
    ['changeDCABot', 'DCA bot'],
    ['changeComboBot', 'Combo bot'],
  ]) {
    it(`§2.1 §2.3 ${method}: nothing changed, no event, same reload and save`, async () => {
      const h = harness()
      await h.bot[method]({ id: 'bot', ...settings() }, 'u', false)
      expect(h.events).to.have.length(0)
      expect(h.posts.map((p) => p.method)).to.deep.equal(['reloadBot'])
      expect(h.saved).to.have.length(1)
      expect(h.trails).to.have.length(1)
    })

    it(`§1.2 ${method}: one changed field of one block`, async () => {
      const h = harness()
      await h.bot[method](
        {
          id: 'bot',
          ...settings(),
          entryExecution: { mode: 'limit', repriceSec: 10 },
        },
        'u',
        false,
      )
      expect(h.events.map((e) => e.description)).to.deep.equal([
        `${label} settings were changed Entry execution: mode market -> limit`,
      ])
    })

    it(`§2.2 ${method}: variables only, coin list only`, async () => {
      const h = harness()
      const vars = {
        list: [],
        paths: [{ path: 'baseOrderSize', variable: 'v' }],
      }
      await h.bot[method]({ id: 'bot', vars }, 'u', false)
      await h.bot[method](
        {
          id: 'bot',
          pairSource: { listId: 'l', syncedVersion: 1, skipped: [] },
        },
        'u',
        false,
      )
      await h.bot[method]({ id: 'bot', vars: null }, 'u', false)
      expect(h.events.map((e) => e.description)).to.deep.equal([
        `${label} settings were changed Global variables changed`,
        `${label} settings were changed Followed coin list changed`,
      ])
    })
  }

  it('§3.1 a Signal Bot save with the same change on both legs: one event', async () => {
    const h = harness('signal')
    const change = { baseOrderSize: '60' }
    await hedgeSave(h, change, change, true)
    expect(h.events.map((e) => [e.botId, e.description])).to.deep.equal([
      [LEGS.long, 'Signal Bot settings were changed Base order size: 50 -> 60'],
    ])
    expect(h.saved.map((s) => s.id).sort()).to.deep.equal(
      [LEGS.long, LEGS.short].sort(),
    )
    expect(h.posts).to.have.length(2)
    expect(h.trails).to.have.length(2)
  })

  it('§2.1 a Signal Bot save that changes nothing: no event', async () => {
    const h = harness('signal')
    await hedgeSave(h, settings('LONG'), settings('SHORT'), true)
    expect(h.events).to.have.length(0)
  })

  it('§3.2 legs that change differently are labelled', async () => {
    const h = harness('signal')
    await hedgeSave(h, { baseOrderSize: '60' }, { baseOrderSize: '70' }, true)
    expect(h.events.map((e) => e.description).sort()).to.deep.equal([
      'Signal Bot long settings were changed Base order size: 50 -> 60',
      'Signal Bot short settings were changed Base order size: 50 -> 70',
    ])
  })

  it('§3.2 only the short leg changes: one event, labelled short', async () => {
    const h = harness('signal')
    await hedgeSave(h, {}, { baseOrderSize: '70' }, true)
    expect(h.events.map((e) => [e.botId, e.description])).to.deep.equal([
      [
        LEGS.short,
        'Signal Bot short settings were changed Base order size: 50 -> 70',
      ],
    ])
  })

  it('§2.4 §3.3 changeSignalBot lists a change to the signal settings once', async () => {
    const h = harness('signal')
    // First save brings the legs to what the form writes.
    const input = {
      id: 'h',
      name: 'b',
      // No `futures`: the save takes it from the venue, so it never changes.
      settings: { baseOrderSize: '50', useTp: true, tpPerc: '2' },
      signalSettings: { maxSignalAgeSec: 60 },
    }
    const first = await h.bot.changeSignalBot('u', input, false)
    expect(first.reason).to.equal('')
    for (const s of h.saved) h.docs[s.id].settings = s.set.settings
    h.events.length = 0
    await h.bot.changeSignalBot('u', input, false)
    expect(h.events).to.have.length(0)
    await h.bot.changeSignalBot(
      'u',
      { ...input, signalSettings: { maxSignalAgeSec: 90 } },
      false,
    )
    expect(h.events.map((e) => e.description)).to.deep.equal([
      'Signal Bot settings were changed Max signal age (s): 60 -> 90',
    ])
  })

  it('§3.4 an ordinary hedge save keeps one event per leg', async () => {
    const h = harness()
    const change = { baseOrderSize: '60' }
    await hedgeSave(h, change, change, false)
    expect(h.events.map((e) => e.description)).to.deep.equal([
      'DCA bot settings were changed Base order size: 50 -> 60',
      'DCA bot settings were changed Base order size: 50 -> 60',
    ])
  })
})
