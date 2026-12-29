process.env.NODE_ENV = 'testing'

/**
 * Spec 521 §4.7 — starting or saving a bot leaves the leverage alone while
 * another bot has the pair open.
 *
 * Driven over the REAL `MainBot.loadData`; venue, collections and lock store
 * are fakes. No network, no Mongo, no Redis.
 */
import { afterEach, beforeEach, describe, it } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../utils/math'
import {
  BotMarginTypeEnum,
  BotStatusEnum,
  ExchangeEnum,
  StrategyEnum,
} from '../../types'
import { resetHedgeModeCacheForTests } from './hedgeModeGuard'
import {
  ACCOUNT,
  OtherBot,
  PERP,
  SELF,
  SYMBOL,
  USER,
  VenueRow,
  fakeVenue,
  ok,
  withMemoryLock,
  withOtherBots,
} from './pairLeverage.harness'

const loadModule = createRequire(__filename)
const MainBot = loadModule('./main').default
const dbInit = loadModule('../db/dbInit')
const AuthFailureGuard = loadModule('./authGuard').default

const { isolated, cross } = BotMarginTypeEnum

type Options = {
  others?: OtherBot[]
  rows?: VenueRow[]
  exchange?: ExchangeEnum
  hedge?: boolean
  botType?: string
  settings?: Record<string, unknown>
  /** A settings save on a running bot; a start when absent. */
  save?: boolean
}

describe('spec 521 §4.7 — starting or saving a bot on a busy pair', () => {
  const undo: (() => void)[] = []

  beforeEach(() => {
    resetHedgeModeCacheForTests()
    withMemoryLock()
    const { updateData } = dbInit.userDb
    const { readData } = dbInit.brokerCodesDb
    const { check } = AuthFailureGuard
    undo.push(() => {
      dbInit.userDb.updateData = updateData
      dbInit.brokerCodesDb.readData = readData
      AuthFailureGuard.check = check
    })
    dbInit.userDb.updateData = async () => ok({ message: 'ok' })
    dbInit.brokerCodesDb.readData = async () => ok({ result: null })
    AuthFailureGuard.check = async () => ({
      failed: false,
      reason: null,
      until: null,
    })
  })
  afterEach(() => {
    while (undo.length) {
      undo.pop()?.()
    }
  })

  const load = async (o: Options) => {
    const exchange = o.exchange ?? PERP
    const hedge = !!o.hedge
    undo.push(withOtherBots(o.others ?? []))
    const venue = fakeVenue(o.rows ?? [])
    venue.getHedge = async () => ok(hedge)
    const warnings: any[] = []
    const errors: string[] = []
    const bot: any = Object.create(MainBot.prototype)
    Object.assign(bot, {
      botId: SELF,
      userId: USER,
      botType: o.botType ?? 'dca',
      hedge,
      appliedFuturesSettings: new Map<string, string>(),
      math: new MathHelper(),
      pairs: new Set<string>(),
      precisions: new Map(),
      basePrecisions: new Map(),
      orders: new Map(),
      exchange: venue,
      botEventDb: { createData: async (e: any) => warnings.push(e) },
      startMethod: () => '',
      endMethod: () => undefined,
      handleLog: () => undefined,
      handleWarn: () => undefined,
      handleDebug: () => undefined,
      handleErrors: (m: string) => errors.push(m),
      emit: () => undefined,
      getFromRedis: async () => null,
      getUser: async () => ({
        timezone: 'UTC',
        onboardingSteps: { deployLiveBot: true },
        exchanges: [
          {
            uuid: ACCOUNT,
            provider: exchange,
            key: 'k',
            secret: 's',
            hedge,
            zeroFee: false,
          },
        ],
      }),
      setExchangeCredentials: async () => undefined,
      shouldContinueLoad: () => true,
      updatePairs: async () => undefined,
      serviceRestart: false,
      secondRestart: false,
      reload: !!o.save,
    })
    bot.data = {
      _id: SELF,
      userId: USER,
      exchange,
      exchangeUUID: ACCOUNT,
      paperContext: false,
      status: BotStatusEnum.open,
      flags: [],
      deals: { active: 1 },
      settings: {
        futures: true,
        coinm: false,
        pair: o.botType === 'grid' ? SYMBOL : [SYMBOL],
        strategy: StrategyEnum.long,
        marginType: isolated,
        leverage: 11,
        ...o.settings,
      },
    }
    bot.db = { readData: async () => ok({ result: bot.data }) }
    await bot.loadData()
    return { venue, warnings, errors, bot }
  }

  for (const save of [false, true]) {
    const what = save ? 'save' : 'start'

    it(`§4.7.1 ${what}: no leverage call while another bot has a deal open`, async () => {
      const { venue, warnings, bot } = await load({
        save,
        others: [{ kind: 'dca', name: 'Eight', leverage: 8 }],
      })
      expect(venue.leverages()).to.deep.equal([])
      expect(warnings.map((w) => w.description)).to.have.length(1)
      expect(warnings[0].description)
        .to.include('Eight')
        .and.include('8x')
        .and.include('11x')
      // Not marked as applied: the next save on a free pair sends it.
      expect(bot.appliedFuturesSettings.has(SYMBOL)).to.equal(false)
    })

    it(`§4.7.3 ${what}: nothing open, the leverage is sent as before`, async () => {
      const { venue, warnings } = await load({ save })
      expect(venue.leverages().map((c) => c.req.leverage)).to.deep.equal([11])
      expect(warnings).to.deep.equal([])
    })
  }

  it('§4.7.1 a resting first order and a combo deal count too', async () => {
    for (const other of [
      { kind: 'dca', status: 'start' },
      { kind: 'combo' },
    ] as OtherBot[]) {
      const { venue } = await load({ others: [other] })
      expect(venue.leverages()).to.deep.equal([])
    }
  })

  it('§4.7.1 the same leverage gives no warning', async () => {
    const { venue, warnings } = await load({
      others: [{ kind: 'dca', leverage: 11 }],
    })
    expect(venue.leverages()).to.deep.equal([])
    expect(warnings).to.deep.equal([])
  })

  it('§4.2 another account or pair, or a closed deal, does not count', async () => {
    for (const other of [
      { kind: 'dca', exchangeUUID: 'another' },
      { kind: 'dca', symbol: 'ETHUSDT' },
      { kind: 'dca', status: 'closed' },
      {
        kind: 'grid',
        status: 'closed',
        position: { side: 'LONG', qty: 1, price: 1 },
      },
    ] as OtherBot[]) {
      const { venue } = await load({ others: [other] })
      expect(venue.leverages(), JSON.stringify(other)).to.have.length(1)
    }
  })

  it('§4.2 hedge + isolated on a per-side venue: only the own side blocks', async () => {
    const at = async (exchange: ExchangeEnum, strategy: StrategyEnum) =>
      (
        await load({
          exchange,
          hedge: true,
          others: [{ kind: 'dca', strategy }],
        })
      ).venue.leverages().length
    expect(await at(ExchangeEnum.bybitUsdm, StrategyEnum.short)).to.equal(1)
    expect(await at(ExchangeEnum.bybitUsdm, StrategyEnum.long)).to.equal(0)
    // One leverage per contract there, whatever the side.
    expect(await at(ExchangeEnum.binanceUsdm, StrategyEnum.short)).to.equal(0)
  })

  it('§4.7.2 the margin type is still sent, with the leverage in force', async () => {
    const { venue } = await load({
      settings: { marginType: cross },
      others: [{ kind: 'dca', leverage: 8, marginType: cross }],
    })
    expect(venue.leverages()).to.deep.equal([])
    expect(venue.margins().map((c) => c.req.leverage)).to.deep.equal([8])
  })

  it('§4.7.4 a grid leaves it alone and is told when it gets its own', async () => {
    const { venue, warnings } = await load({
      botType: 'grid',
      settings: { futuresStrategy: 'LONG' },
      others: [{ kind: 'dca', status: 'start', leverage: 8 }],
    })
    expect(venue.leverages()).to.deep.equal([])
    expect(warnings).to.have.length(1)
    expect(warnings[0].description).to.match(/save|start/i)
  })

  it('§4.7.1 a grid that holds a position blocks as well', async () => {
    const { venue } = await load({
      others: [
        { kind: 'grid', position: { side: 'LONG', qty: 0.5, price: 100 } },
      ],
    })
    expect(venue.leverages()).to.deep.equal([])
  })

  it('§4.7.5 the refusal next to a position with another leverage stays', async () => {
    const { venue, errors } = await load({
      rows: [{ positionAmt: '1', leverage: '8' }],
      others: [{ kind: 'dca', leverage: 8 }],
    })
    expect(venue.leverages()).to.deep.equal([])
    expect(errors.join()).to.include('Leverage in active position is 8')
  })
})
