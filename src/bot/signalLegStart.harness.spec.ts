process.env.NODE_ENV = 'testing'

/**
 * Spec 347 — a Signal Bot leg starts on one-way AND hedge-mode accounts.
 *
 * A Signal Bot is a hedge DCA container with two DCA legs, but it never holds
 * both sides: a reversal closes one side before the other opens. So its legs
 * skip the two start guards that make sense only for a real hedge bot:
 *  - "Cannot start hedge bot when hedge mode not enabled" (one-way account);
 *  - the one-way direction-mismatch refusal (the sibling leg's position).
 * A plain hedge DCA leg keeps both — the control cases below.
 *
 * Driven over the REAL `MainBot.loadData` with the same fakes as the spec 091
 * harness (`hedgeMode.harness.spec.ts`). No network, Mongo or Redis.
 *
 * Run: `npm test` (mocha) from `core/`.
 */
import { describe, it, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../utils/math'
import {
  BotStatusEnum,
  DCATypeEnum,
  ExchangeEnum,
  FuturesStrategyEnum,
  PositionSide,
  StatusEnum,
  StrategyEnum,
  type Order,
} from '../../types'
import { resetHedgeModeCacheForTests } from './hedgeModeGuard'
import { withMemoryLock, withOtherBots } from './pairLeverage.harness'
import { OPPOSING_POSITION_SETTLE } from './opposingPositionSettle'

const BOT_ID = '000000000000000000000a47'
const SIBLING_ID = '000000000000000000000b47'
const PARENT_ID = '000000000000000000000c47'
const USER_ID = '000000000000000000000347'
const UUID = '00000000-0000-4000-8000-000000000347'
const SYMBOL = 'SOL-USD_UM_XPERP'

const loadModule = createRequire(__filename)
const MainBot = loadModule('./main').default
const dbInit = loadModule('../db/dbInit')
const AuthFailureGuard = loadModule('./authGuard').default

type VenueLog = {
  hedgeReads: number
  orders: { positionSide?: PositionSide; clientOrderId: string }[]
  setHedgeCalls: number
}
type UserWrite = { search: any; update: any }

const buildBot = (opts: {
  /** What the venue says the account's position mode is. */
  venueHedge: boolean | 'unreadable'
  /** What `user.exchanges[].hedge` holds. */
  storedHedge: boolean
  /** The bot's own direction. */
  strategy?: StrategyEnum
  futuresStrategy?: FuturesStrategyEnum
  /** false = the user pressed start, rather than the service coming back up. */
  serviceRestart?: boolean
  /** DCA type of the leg: `signal` for a Signal Bot leg. */
  dcaType: DCATypeEnum
  /** Net position the venue holds on the pair (one-way: BOTH). */
  position?: { side: 'LONG' | 'SHORT'; amt: string }
  /** false = a stand-alone DCA bot (no container). */
  leg?: boolean
}) => {
  const venue: VenueLog = { hedgeReads: 0, orders: [], setHedgeCalls: 0 }
  const writes: UserWrite[] = []
  const logs: string[] = []
  const bot: any = Object.create(MainBot.prototype)

  bot.botId = BOT_ID
  bot.userId = USER_ID
  bot.botType = 'dca'
  bot.serviceRestart = opts.serviceRestart !== false
  bot.secondRestart = false
  bot.hedge = opts.storedHedge
  bot.math = new MathHelper()
  bot.pairs = new Set<string>()
  bot.precisions = new Map()
  bot.basePrecisions = new Map()
  bot.orders = new Map<string, Order>()
  bot.data = {
    _id: BOT_ID,
    userId: USER_ID,
    exchange: ExchangeEnum.okxLinear,
    exchangeUUID: UUID,
    paperContext: false,
    status: BotStatusEnum.open,
    flags: [],
    parentBotId: opts.leg === false ? undefined : PARENT_ID,
    deals: { active: 0, all: 0 },
    settings: {
      type: opts.dcaType,
      futures: true,
      coinm: false,
      pair: [SYMBOL],
      leverage: 1,
      marginType: 'isolated',
      strategy: opts.strategy,
      futuresStrategy: opts.futuresStrategy,
    },
  }

  // Only read on a user-initiated start, where the restart snapshot is skipped.
  bot.db = {
    readData: async () => ({
      status: StatusEnum.ok,
      data: { result: bot.data },
      reason: null,
    }),
  }

  bot.exchange = {
    getHedge: async () => {
      venue.hedgeReads++
      return opts.venueHedge === 'unreadable'
        ? { status: StatusEnum.notok, data: null, reason: 'socket hang up' }
        : { status: StatusEnum.ok, data: opts.venueHedge, reason: null }
    },
    setHedge: async () => {
      venue.setHedgeCalls++
      return { status: StatusEnum.ok, data: true, reason: null }
    },
    // Only reached on a user-initiated start — the restart arm skips them.
    futures_getPositions: async () => ({
      status: StatusEnum.ok,
      data: opts.position
        ? [
            {
              symbol: SYMBOL,
              positionAmt:
                opts.position.side === 'SHORT'
                  ? `-${opts.position.amt}`
                  : opts.position.amt,
              positionSide: 'BOTH',
              isolated: true,
              leverage: '1',
              entryPrice: '100',
            },
          ]
        : [],
      reason: null,
    }),
    changeLeverage: async () => ({
      status: StatusEnum.ok,
      data: true,
      reason: null,
    }),
    changeMargin: async () => ({
      status: StatusEnum.ok,
      data: true,
      reason: null,
    }),
    // A venue that enforces its OWN mode, which is the whole point: it refuses
    // the posSide that does not match `venueHedge`, exactly as OKX 51000 does
    // in both directions.
    openOrder: async (req: any) => {
      venue.orders.push({
        positionSide: req.positionSide,
        clientOrderId: req.newClientOrderId,
      })
      const wants =
        opts.venueHedge === true
          ? [PositionSide.LONG, PositionSide.SHORT]
          : [PositionSide.BOTH, undefined]
      if (!wants.includes(req.positionSide)) {
        return {
          status: StatusEnum.notok,
          data: null,
          reason: 'Parameter posSide error',
        }
      }
      // Deliberately not a success: the success path is a different method's
      // job and needs the whole fill pipeline. A second, unrelated refusal
      // proves the re-send happened and carried the corrected mode, which is
      // all this spec is about.
      return {
        status: StatusEnum.notok,
        data: null,
        reason: 'Order price is not within the price limit',
      }
    },
  }

  // --- collaborators the two methods under test reach for -------------------
  bot.startMethod = () => ''
  bot.endMethod = () => undefined
  bot.handleLog = (l: string) => logs.push(l)
  bot.handleWarn = (l: string) => logs.push(`WARN ${l}`)
  bot.handleDebug = () => undefined
  bot.handleErrors = (l: string) => logs.push(`ERROR ${l}`)
  bot.handleOrderErrors = (l: string) => logs.push(`ORDERERROR ${l}`)
  bot.emit = () => undefined
  bot.getFromRedis = async () => null
  bot.getUser = async () => ({
    timezone: 'UTC',
    onboardingSteps: { deployLiveBot: true },
    exchanges: [
      {
        uuid: UUID,
        provider: ExchangeEnum.okxLinear,
        key: 'k',
        secret: 's',
        passphrase: 'p',
        hedge: opts.storedHedge,
        zeroFee: false,
      },
    ],
  })
  bot.setExchangeCredentials = async () => undefined
  bot.shouldContinueLoad = () => true
  bot.updatePairs = async () => undefined
  bot.getExchangeInfo = async () => ({
    pair: SYMBOL,
    priceAssetPrecision: 2,
    baseAsset: {
      name: 'SOL',
      step: 0.01,
      minAmount: 0.01,
      maxMarketAmount: 1e9,
    },
    quoteAsset: { name: 'USD', precision: 2, minAmount: 1 },
  })
  bot.getUserFee = async () => ({ maker: 0.0005, taker: 0.0005 })
  bot.getOKXDenominator = async () => 1
  bot.setOrder = () => undefined
  bot.getOrderFromMap = () => undefined
  bot.saveOrderToDb = async () => undefined
  bot.updateOrderOnDb = async () => undefined
  bot.deleteOrder = () => undefined
  bot.deleteOrderFromDb = async () => undefined
  bot.getNotEnoughOrdersIdByOrder = () => `${SYMBOL}|BUY`
  bot.isComplianceGateable = () => false
  bot.needToSendOrder = () => false
  bot.markDealStartBlocked = async () => undefined
  bot.isErrorNotEnoughBalance = () => false
  bot.getErrorSubType = () => ''
  bot.requiredForOrder = () => 0

  // The sibling leg read and the "stop the container" call.
  bot.botService = {
    callBotFunctionFromMeta: async (...args: unknown[]) => {
      parentCalls.push(args)
      return null
    },
  }
  bot.findOpposingDealHolder = async () => null
  const parentCalls: unknown[][] = []
  return { bot, venue, writes, logs, parentCalls }
}

const hedgeRefusal = /Cannot start hedge bot when hedge mode not enabled/

describe('spec 347 — Signal Bot legs start on any account mode', () => {
  const restore: Record<string, any> = {}

  let restoreOtherBots: () => void

  beforeEach(() => {
    restoreOtherBots = withOtherBots([])
    withMemoryLock()
    resetHedgeModeCacheForTests()
    restore.userUpdate = dbInit.userDb.updateData
    dbInit.userDb.updateData = async () => ({
      status: StatusEnum.ok,
      data: { message: 'ok' },
      reason: null,
    })
    restore.broker = dbInit.brokerCodesDb.readData
    dbInit.brokerCodesDb.readData = async () => ({
      status: StatusEnum.ok,
      data: { result: null },
      reason: null,
    })
    // The sibling leg: same account, same pair.
    restore.dcaRead = dbInit.dcaBotDb.readData
    dbInit.dcaBotDb.readData = async () => ({
      status: StatusEnum.ok,
      data: {
        result: {
          _id: SIBLING_ID,
          exchangeUUID: UUID,
          settings: { pair: [SYMBOL] },
        },
      },
      reason: null,
    })
    restore.auth = AuthFailureGuard.check
    AuthFailureGuard.check = async () => ({
      failed: false,
      reason: null,
      until: null,
    })
  })

  afterEach(() => {
    restoreOtherBots()
    dbInit.userDb.updateData = restore.userUpdate
    dbInit.brokerCodesDb.readData = restore.broker
    dbInit.dcaBotDb.readData = restore.dcaRead
    AuthFailureGuard.check = restore.auth
  })

  it('signal long leg starts on a one-way account (no hedge-mode refusal)', async () => {
    const { bot, logs, parentCalls } = buildBot({
      venueHedge: false,
      storedHedge: false,
      strategy: StrategyEnum.long,
      serviceRestart: false,
      dcaType: DCATypeEnum.signal,
    })
    await bot.loadData()
    expect(bot.isSignalLeg).to.equal(true)
    expect(logs.join('\n')).not.to.match(hedgeRefusal)
    expect(parentCalls).to.have.length(0)
  })

  it('signal long leg starts next to the sibling short position on a one-way account', async () => {
    const { bot, logs } = buildBot({
      venueHedge: false,
      storedHedge: false,
      strategy: StrategyEnum.long,
      serviceRestart: false,
      dcaType: DCATypeEnum.signal,
      position: { side: 'SHORT', amt: '1' },
    })
    await bot.loadData()
    const errors = logs.filter((l) => l.startsWith('ERROR'))
    expect(errors.join('\n')).not.to.match(hedgeRefusal)
    expect(
      errors.filter((l) => /opposing|against|direction/i.test(l)),
      errors.join('\n'),
    ).to.have.length(0)
  })

  it('signal leg starts on a hedge-mode account', async () => {
    const { bot, logs, parentCalls } = buildBot({
      venueHedge: true,
      storedHedge: true,
      strategy: StrategyEnum.long,
      serviceRestart: false,
      dcaType: DCATypeEnum.signal,
    })
    await bot.loadData()
    expect(bot.hedge).to.equal(true)
    expect(logs.join('\n')).not.to.match(hedgeRefusal)
    expect(parentCalls).to.have.length(0)
  })

  it('control: a plain hedge DCA leg on a one-way account is still refused', async () => {
    const { bot, logs, parentCalls } = buildBot({
      venueHedge: false,
      storedHedge: false,
      strategy: StrategyEnum.long,
      serviceRestart: false,
      dcaType: DCATypeEnum.regular,
    })
    await bot.loadData()
    expect(bot.isSignalLeg).to.equal(false)
    expect(logs.join('\n')).to.match(hedgeRefusal)
    expect(parentCalls).to.have.length(1)
  })

  it('control: a stand-alone DCA bot is refused against the opposite position', async () => {
    const { bot, logs } = buildBot({
      venueHedge: false,
      storedHedge: false,
      strategy: StrategyEnum.long,
      serviceRestart: false,
      dcaType: DCATypeEnum.regular,
      position: { side: 'SHORT', amt: '1' },
      leg: false,
    })
    // A running holder gets the short settle; shorten it to one poll.
    bot.findOpposingDealHolder = async () => ({
      dealId: 'd',
      botId: 'b',
      botStopped: false,
    })
    const settle = { ...OPPOSING_POSITION_SETTLE }
    OPPOSING_POSITION_SETTLE.attempts = 1
    OPPOSING_POSITION_SETTLE.intervalMs = 1
    try {
      await bot.loadData()
    } finally {
      Object.assign(OPPOSING_POSITION_SETTLE, settle)
    }
    // Same fakes as the signal case above: the guard IS reached there.
    expect(
      logs.filter((l) => l.startsWith('ERROR') && /SHORT/.test(l)),
      logs.join('\n'),
    ).to.have.length(1)
  })
})
