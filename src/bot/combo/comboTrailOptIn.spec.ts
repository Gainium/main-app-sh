process.env.NODE_ENV = 'testing'

/**
 * Spec 408 §12.1: a combo bot's trailing take profit runs only on a stored
 * opt-in. Combo bots created before spec 408 can carry `trailingTp: true`
 * that no owner ever saw; it must keep closing at the plain take profit.
 *
 * Drives the real marker helper, the real engine predicate and the real
 * `prepareComboBot` / `changeComboBot` with their DB calls stubbed.
 *
 * Fixture ids are synthetic — this file is public.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before, afterEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { StatusEnum, StrategyEnum } from '../../../types'
import {
  TRAILING_NOT_AVAILABLE,
  comboTrailOptIn,
  setTrailingAccessResolver,
} from '../trailingExecutionGate'
import Bot from '../index'

const USER_ID = '000000000000000000000e01'
const BOT_ID = '000000000000000000000e02'

const noAccess = async () => ({ access: false, liveAllowed: false })
const access = async () => ({ access: true, liveAllowed: true })

const trailOn = {
  useTp: true,
  tpPerc: '2',
  trailingTp: true,
  trailingTpPerc: '1',
  useMultiTp: false,
  dealCloseCondition: 'tp',
}

describe('spec 408 §12.1 combo trailing take profit needs an opt-in', function () {
  this.timeout(30_000)
  let Combo: any

  before(function () {
    this.timeout(240000)
    Combo = createRequire(__filename)('../comboHelper').default()
  })
  afterEach(() => setTrailingAccessResolver(null))

  describe('the marker a write stores', () => {
    it('leaves it alone when the write does not carry trailingTp', async () => {
      expect(await comboTrailOptIn(USER_ID, false, {}, { trailingTp: true })).to
        .be.undefined
    })

    it('clears it when the write switches the trail off', async () => {
      const stored = { trailingTp: true, comboTrailOptIn: true }
      expect(
        await comboTrailOptIn(USER_ID, false, { trailingTp: false }, stored),
      ).to.equal(false)
    })

    it('sets it when the owner may switch the trail on', async () => {
      setTrailingAccessResolver(access)
      expect(
        await comboTrailOptIn(USER_ID, false, { trailingTp: true }, null),
      ).to.equal(true)
      // A save of a pre-feature flag the owner can see and may use.
      expect(
        await comboTrailOptIn(
          USER_ID,
          false,
          { trailingTp: true },
          { trailingTp: true },
        ),
      ).to.equal(true)
    })

    it('an echo of a pre-feature flag without access stays off, unrefused', async () => {
      setTrailingAccessResolver(noAccess)
      expect(
        await comboTrailOptIn(
          USER_ID,
          false,
          { trailingTp: true },
          { trailingTp: true },
        ),
      ).to.equal(false)
    })

    it('an opted-in trail survives a later loss of access', async () => {
      setTrailingAccessResolver(noAccess)
      expect(
        await comboTrailOptIn(
          USER_ID,
          false,
          { trailingTp: true },
          { trailingTp: true, comboTrailOptIn: true },
        ),
      ).to.equal(true)
    })
  })

  describe('the engine', () => {
    const on = (settings: Record<string, unknown>, deal?: unknown) => {
      const bot: any = Object.create(Combo.prototype)
      bot.data = { flags: [] }
      return bot.comboTrailingTpOn(settings, deal)
    }

    it('a pre-feature trailingTp without the marker closes at the plain take profit', () => {
      expect(on(trailOn, { settings: {} })).to.equal(false)
    })

    it('trails once the owner opted in', () => {
      expect(on({ ...trailOn, comboTrailOptIn: true }, { settings: {} })).to.equal(
        true,
      )
    })

    it('trails when a person switched it on in Edit Deal', () => {
      expect(
        on(trailOn, { settings: { changedKeys: ['trailingTp'] } }),
      ).to.equal(true)
    })

    it('the marker alone never trails', () => {
      expect(
        on({ ...trailOn, trailingTp: false, comboTrailOptIn: true }),
      ).to.equal(false)
    })
  })

  describe('create and edit stamp the marker', () => {
    const pairRow = {
      pair: 'BTCUSDT',
      baseAsset: { name: 'BTC' },
      quoteAsset: { name: 'USDT' },
    }

    it('prepareComboBot stores the opt-in and ignores a client-sent one', async () => {
      setTrailingAccessResolver(access)
      const api: any = Object.create(Bot.prototype)
      api.userDb = {
        readData: async () => ({
          status: StatusEnum.ok,
          data: { result: { _id: USER_ID } },
        }),
      }
      api.pairsDb = {
        readData: async () => ({
          status: StatusEnum.ok,
          data: { result: [pairRow] },
        }),
      }
      const base = {
        exchange: 'paperBinance',
        pair: ['BTCUSDT'],
        strategy: StrategyEnum.long,
      }
      const withTrail = await api.prepareComboBot(
        USER_ID,
        { ...base, ...trailOn },
        true,
      )
      expect(withTrail.status).to.equal(StatusEnum.ok)
      expect(withTrail.data.settings.comboTrailOptIn).to.equal(true)

      const forged = await api.prepareComboBot(
        USER_ID,
        { ...base, comboTrailOptIn: true },
        true,
      )
      expect(forged.status).to.equal(StatusEnum.ok)
      expect(forged.data.settings).to.not.have.property('comboTrailOptIn')
    })

    const edit = async (
      stored: Record<string, unknown>,
      input: Record<string, unknown>,
    ) => {
      const api: any = Object.create(Bot.prototype)
      api.useBots = true
      const writes: any[] = []
      api.comboBotDb = {
        readData: async () => ({
          status: StatusEnum.ok,
          data: {
            result: {
              _id: BOT_ID,
              userId: USER_ID,
              vars: null,
              settings: {
                useMulti: false,
                pair: ['BTCUSDT'],
                indicators: [],
                ...stored,
              },
            },
          },
        }),
        updateData: async (_q: unknown, set: any) => {
          writes.push(set)
          // Stop here: only the write is under test.
          return { status: StatusEnum.notok, reason: 'stop', data: null }
        },
      }
      const res = await api.changeComboBot(
        { id: BOT_ID, ...input },
        USER_ID,
        false,
      )
      return { res, writes }
    }

    it('an edit that echoes a pre-feature flag without access is saved, trail off', async () => {
      setTrailingAccessResolver(noAccess)
      const { res, writes } = await edit(trailOn, { ...trailOn, tpPerc: '3' })
      expect(res.reason).to.not.equal(TRAILING_NOT_AVAILABLE)
      expect(writes).to.have.length(1)
      expect(writes[0].$set.settings.trailingTp).to.equal(true)
      expect(writes[0].$set.settings.comboTrailOptIn).to.equal(false)
    })

    it('an edit by an owner with access opts in', async () => {
      setTrailingAccessResolver(access)
      const { writes } = await edit(
        { ...trailOn, trailingTp: false },
        { trailingTp: true },
      )
      expect(writes[0].$set.settings.comboTrailOptIn).to.equal(true)
    })

    it('an edit that does not touch the trail keeps the stored marker', async () => {
      const { writes } = await edit(trailOn, { tpPerc: '3' })
      expect(writes[0].$set.settings).to.not.have.property('comboTrailOptIn')
      const kept = await edit(
        { ...trailOn, comboTrailOptIn: true },
        { tpPerc: '3', comboTrailOptIn: false },
      )
      expect(kept.writes[0].$set.settings.comboTrailOptIn).to.equal(true)
    })
  })
})
