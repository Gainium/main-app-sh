process.env.NODE_ENV = 'testing'

/**
 * Spec `508` — a bot sets the leverage of its own side only.
 *
 * Driven over the REAL `MainBot.loadData` and the REAL connector client; the
 * venue, the broker-code read and the user are fakes. No network, no Mongo, no
 * Redis.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../utils/math'
import {
  BotMarginTypeEnum,
  BotStatusEnum,
  ExchangeEnum,
  FuturesStrategyEnum,
  PositionSide,
  StatusEnum,
  StrategyEnum,
} from '../../types'
import { resetHedgeModeCacheForTests } from './hedgeModeGuard'
import { withMemoryLock, withOtherBots } from './pairLeverage.harness'

const UUID = '00000000-0000-4000-8000-000000000508'

const loadModule = createRequire(__filename)
const MainBot = loadModule('./main').default
const Exchange = loadModule('../exchange/exchange').default
const dbInit = loadModule('../db/dbInit')
const AuthFailureGuard = loadModule('./authGuard').default

const ok = (data: unknown) => ({ status: StatusEnum.ok, data, reason: null })

/** Start a bot and return what it asked `changeLeverage` for. */
const start = async (
  hedge: boolean,
  settings: Record<string, unknown>,
  botType = 'dca',
) => {
  const asked: any[] = []
  const bot: any = Object.create(MainBot.prototype)
  bot.botId = '000000000000000000000508'
  bot.userId = '000000000000000000000509'
  bot.botType = botType
  bot.hedge = hedge
  bot.appliedFuturesSettings = new Map<string, string>()
  bot.math = new MathHelper()
  bot.pairs = new Set<string>()
  bot.precisions = new Map()
  bot.basePrecisions = new Map()
  bot.orders = new Map()
  bot.data = {
    _id: bot.botId,
    userId: bot.userId,
    exchange: ExchangeEnum.bybitUsdm,
    exchangeUUID: UUID,
    paperContext: false,
    status: BotStatusEnum.open,
    flags: [],
    deals: { active: 1 },
    settings: {
      futures: true,
      coinm: false,
      pair: ['BTCUSDT'],
      leverage: 11,
      ...settings,
    },
  }
  bot.db = { readData: async () => ok({ result: bot.data }) }
  bot.exchange = {
    getHedge: async () => ok(hedge),
    futures_getPositions: async () => ok([]),
    changeLeverage: async (req: any) => {
      asked.push(req)
      return ok(req.leverage)
    },
    changeMargin: async () => ok(true),
  }
  bot.startMethod = () => ''
  bot.endMethod = () => undefined
  bot.handleLog = () => undefined
  bot.handleWarn = () => undefined
  bot.handleDebug = () => undefined
  bot.handleErrors = () => undefined
  bot.emit = () => undefined
  bot.getFromRedis = async () => null
  bot.getUser = async () => ({
    timezone: 'UTC',
    onboardingSteps: { deployLiveBot: true },
    exchanges: [
      {
        uuid: UUID,
        provider: ExchangeEnum.bybitUsdm,
        key: 'k',
        secret: 's',
        hedge,
        zeroFee: false,
      },
    ],
  })
  bot.setExchangeCredentials = async () => undefined
  bot.shouldContinueLoad = () => true
  bot.updatePairs = async () => undefined
  bot.serviceRestart = false
  bot.secondRestart = false
  bot.reload = false
  await bot.loadData()
  expect(asked, 'changeLeverage calls').to.have.length(1)
  return asked[0]
}

describe('spec 508 — a bot sets the leverage of its own side only', () => {
  let restoreUserUpdate: any
  let restoreBrokerRead: any
  let restoreAuthCheck: any

  let restoreOtherBots: () => void

  beforeEach(() => {
    restoreOtherBots = withOtherBots([])
    withMemoryLock()
    resetHedgeModeCacheForTests()
    restoreUserUpdate = dbInit.userDb.updateData
    dbInit.userDb.updateData = async () => ok({ message: 'ok' })
    restoreBrokerRead = dbInit.brokerCodesDb.readData
    dbInit.brokerCodesDb.readData = async () => ok({ result: null })
    restoreAuthCheck = AuthFailureGuard.check
    AuthFailureGuard.check = async () => ({
      failed: false,
      reason: null,
      until: null,
    })
  })

  afterEach(() => {
    restoreOtherBots()
    dbInit.userDb.updateData = restoreUserUpdate
    dbInit.brokerCodesDb.readData = restoreBrokerRead
    AuthFailureGuard.check = restoreAuthCheck
  })

  const isolated = { marginType: BotMarginTypeEnum.isolated }
  const long = { strategy: StrategyEnum.long }
  const short = { strategy: StrategyEnum.short }

  it('§4.1 hedge + isolated names the side of a long and of a short bot', async () => {
    expect((await start(true, { ...isolated, ...long })).onlySide).to.equal(
      PositionSide.LONG,
    )
    expect((await start(true, { ...isolated, ...short })).onlySide).to.equal(
      PositionSide.SHORT,
    )
  })

  it('§4.1 a directional grid is read from its futures strategy', async () => {
    const asked = await start(
      true,
      { ...isolated, futuresStrategy: FuturesStrategyEnum.short },
      'grid',
    )
    expect(asked.onlySide).to.equal(PositionSide.SHORT)
  })

  for (const [name, hedge, settings, botType] of [
    ['one-way', false, { ...isolated, ...short }, 'dca'],
    [
      'cross margin',
      true,
      { marginType: BotMarginTypeEnum.cross, ...short },
      'dca',
    ],
    [
      'the inherit margin type',
      true,
      { marginType: BotMarginTypeEnum.inherit, ...short },
      'dca',
    ],
    ['no margin type', true, { ...short }, 'dca'],
    [
      'a neutral grid',
      true,
      { ...isolated, futuresStrategy: FuturesStrategyEnum.neutral },
      'grid',
    ],
  ] as [string, boolean, Record<string, unknown>, string][]) {
    it(`§4.2 ${name}: no side`, async () => {
      const asked = await start(hedge, settings, botType)
      expect(asked.onlySide).to.equal(undefined)
    })
  }

  it('§4.4 the side paper trading reads is what it was', async () => {
    const neutral = { futuresStrategy: FuturesStrategyEnum.neutral }
    expect((await start(false, { ...isolated, ...long })).side).to.equal('BOTH')
    expect((await start(true, { ...isolated, ...long })).side).to.equal('LONG')
    expect(
      (await start(true, { ...isolated, ...neutral }, 'grid')).side,
    ).to.equal('SHORT')
  })

  /** The bodies the real connector client sends, with `failures` first. */
  const send = async (onlySide?: PositionSide, failures = 0) => {
    const client: any = Object.create(Exchange.prototype)
    const bodies: unknown[] = []
    client.saveTimeProfile = () => undefined
    client.handleError =
      (cb: any, ...args: any[]) =>
      async () => ({ data: await cb.apply(client, args), timeProfile: {} })
    client.apiCall = async (req: any) => {
      bodies.push(req.body)
      if (bodies.length <= failures) {
        throw new Error('busy')
      }
      return { data: ok(11), timeProfile: {} }
    }
    await client.changeLeverage(
      { symbol: 'BTCUSDT', leverage: 11, side: PositionSide.SHORT, onlySide },
      {},
    )
    return bodies
  }
  const plain = { symbol: 'BTCUSDT', leverage: 11 }

  it('§4.1 the connector request carries the side', async () => {
    expect(await send(PositionSide.SHORT)).to.deep.equal([
      { ...plain, side: 'SHORT' },
    ])
  })

  it('§4.2 without one the request is the one sent before', async () => {
    expect(await send()).to.deep.equal([plain])
  })

  it('§4.3 a retry keeps the side', async () => {
    const body = { ...plain, side: 'SHORT' }
    expect(await send(PositionSide.SHORT, 1)).to.deep.equal([body, body])
  })
})
