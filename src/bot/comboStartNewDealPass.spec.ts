process.env.NODE_ENV = 'testing'

/**
 * Spec `371`: a multi-pair ASAP Combo start must not be held by its new-deal
 * pass. Drives the REAL Combo `restoreWork`, the REAL start-time pass and the
 * REAL `openNewDeal` balance-refusal branch on an `Object.create`d instance —
 * no stack, DB, Redis or venue.
 *
 * Fixture ids and pairs are synthetic — this file is public.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before, afterEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { BotStatusEnum, ExchangeEnum, StartConditionEnum } from '../../types'
import { ConditionLatch, STANDING_CONDITION_REARM_MS } from './conditionLatch'

const BOT_ID = '000000000000000000000b71'
const PAIRS = Array.from({ length: 35 }, (_, i) => `SYN${i}USDT`)
/** 200 slots over 35 pairs, in the shape `getSymbolsToOpenAsapDeals` returns. */
const SLOTS = Array.from({ length: 200 }, (_, i) => PAIRS[i % PAIRS.length])

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

let Combo: any

type Run = {
  opened: string[]
  inFlight: number
  maxInFlight: number
  indicatorInit: number
  usage: number
}

/**
 * A bot past its order reconcile with no open deals, so `restoreWork` goes
 * straight to the ASAP branch. `openNewDeal` is a stand-in that behaves like
 * the refusal branch: it takes `refuseMs` and, when `refuses(symbol)`, marks
 * the refusal the way the real branch does (checked against the real branch
 * in §1.1.3 below).
 */
function makeBot(opts: {
  refuseMs: number
  refuses: (symbol: string) => boolean
  slots?: string[]
}) {
  const run: Run = {
    opened: [],
    inFlight: 0,
    maxInFlight: 0,
    indicatorInit: 0,
    usage: 0,
  }
  const bot: any = Object.create(Combo.prototype)
  bot.botId = BOT_ID
  bot.serviceRestart = true
  bot.startTime = 1
  bot.data = { status: BotStatusEnum.open, exchange: ExchangeEnum.paperKucoin }
  bot.startMethod = () => 'x'
  bot.endMethod = () => undefined
  bot.handleLog = () => undefined
  bot.handleDebug = () => undefined
  bot.handleWarn = () => undefined
  bot.handleErrors = () => undefined
  bot.getAggregatedSettings = async () => ({
    startCondition: StartConditionEnum.asap,
    useMulti: true,
    pair: PAIRS,
  })
  bot.getSymbolsToOpenAsapDeals = async () => [...(opts.slots ?? SLOTS)]
  bot.resumeComboFundsChanges = async () => undefined
  bot.resumeCloseSweeps = async () => undefined
  bot.retireFinishedDealUnplacedOrders = async () => undefined
  bot.cancelClosedMinigridOrders = async () => undefined
  bot.checkOrders = async () => undefined
  bot.getOpenDeals = () => []
  bot.checkInRange = async () => true
  bot.startTimeBasedTrigger = () => undefined
  bot.startIndicatorInit = async () => {
    run.indicatorInit++
  }
  bot.calculateUsage = async () => {
    run.usage++
  }
  bot.openNewDeal = async (_botId: string, symbol: string) => {
    run.inFlight++
    run.maxInFlight = Math.max(run.maxInFlight, run.inFlight)
    run.opened.push(symbol)
    await wait(opts.refuseMs)
    if (opts.refuses(symbol)) {
      bot.startPassBalanceRefused?.add(symbol)
    }
    run.inFlight--
  }
  return { bot, run }
}

/** Resolves once `run.opened` has stopped growing for `quietMs`. */
async function settle(run: Run, quietMs = 100) {
  let last = -1
  while (last !== run.opened.length || run.inFlight > 0) {
    last = run.opened.length
    await wait(quietMs)
  }
}

describe('spec 371 — a multi-pair Combo start is not held by its new-deal pass', function () {
  before(function () {
    this.timeout(240000)
    Combo = createRequire(__filename)('./comboHelper').default()
  })

  const timers: any[] = []
  afterEach(() => {
    for (const t of timers.splice(0)) {
      for (const h of t.values()) clearTimeout(h)
    }
  })

  it('§1.1.1 restoreWork returns within seconds with 200 slots and the balance always short', async function () {
    this.timeout(10000)
    // The production refusal: 5 s per slot.
    const { bot, run } = makeBot({ refuseMs: 5000, refuses: () => true })
    const t0 = Date.now()
    const done = await Promise.race([
      bot.restoreWork().then(() => true),
      wait(3000).then(() => false),
    ])
    expect(done, 'restoreWork returned').to.equal(true)
    expect(Date.now() - t0).to.be.below(3000)
    expect(run.indicatorInit, 'indicator setup ran').to.equal(1)
    expect(run.usage, 'usage computed').to.equal(1)
    // Stop the detached pass so it does not outlive the test.
    bot.startTime = 2
  })

  it('§1.1.2 with balance available every slot is still tried, in order, one at a time', async function () {
    this.timeout(10000)
    const { bot, run } = makeBot({ refuseMs: 1, refuses: () => false })
    await bot.restoreWork()
    await settle(run)
    expect(run.opened).to.deep.equal(SLOTS)
    expect(run.maxInFlight, 'never in parallel').to.equal(1)
  })

  it('§1.1.3 a symbol refused for balance is tried once, not once per slot', async function () {
    this.timeout(10000)
    const { bot, run } = makeBot({ refuseMs: 1, refuses: () => true })
    await bot.restoreWork()
    await settle(run)
    expect(run.opened).to.deep.equal(PAIRS)
    expect(run.maxInFlight).to.equal(1)
  })

  it('§1.1.3 only the refused symbol is skipped', async function () {
    this.timeout(10000)
    const refused = PAIRS[3]
    const { bot, run } = makeBot({
      refuseMs: 1,
      refuses: (s) => s === refused,
    })
    await bot.restoreWork()
    await settle(run)
    expect(run.opened).to.deep.equal(
      SLOTS.filter((s, i) => s !== refused || SLOTS.indexOf(s) === i),
    )
  })

  it('§1.1.4 the pass stops when the bot is closed or started again', async function () {
    this.timeout(10000)
    for (const end of [
      (b: any) => (b.data.status = BotStatusEnum.closed),
      (b: any) => (b.startTime = 2),
    ]) {
      const { bot, run } = makeBot({ refuseMs: 20, refuses: () => false })
      await bot.restoreWork()
      await wait(110)
      end(bot)
      const seen = run.opened.length
      await settle(run)
      expect(run.opened.length).to.be.at.most(seen + 1)
      expect(run.opened.length).to.be.below(SLOTS.length)
    }
  })

  it('§1.1.3 the real openNewDeal balance refusal marks the pass and arms the spec-152 retry', async function () {
    this.timeout(15000)
    const symbol = PAIRS[0]
    const bot: any = Object.create(Combo.prototype)
    bot.botId = BOT_ID
    bot.loadingComplete = true
    bot.runAfterLoadingQueue = []
    bot.openNewDealTimer = new Map()
    timers.push(bot.openNewDealTimer)
    bot.newDealBalanceRetries = new Map()
    bot.pairs = new Set([symbol])
    bot.standingConditionLatch = new ConditionLatch(
      STANDING_CONDITION_REARM_MS,
    )
    bot.data = {
      status: BotStatusEnum.open,
      exchange: ExchangeEnum.paperKucoin,
      settings: { ordersCount: 1, gridLevel: '0' },
    }
    for (const [k, v] of [
      ['futures', false],
      ['coinm', false],
      ['isLong', true],
    ] as const) {
      Object.defineProperty(bot, k, { value: v, configurable: true })
    }
    bot.startMethod = () => 'x'
    bot.endMethod = () => undefined
    bot.handleLog = () => undefined
    bot.handleDebug = () => undefined
    bot.handleErrors = () => undefined
    bot.resetPending = () => undefined
    bot.getAggregatedSettings = async () => ({
      startCondition: StartConditionEnum.asap,
    })
    bot.getExchangeInfo = async () => ({
      pair: symbol,
      maxOrders: 200,
      baseAsset: { name: 'SYN' },
      quoteAsset: { name: 'USDT' },
    })
    bot.refuseNewDealNearDelivery = async () => false
    bot.refuseNewDealAfterRefusedEntries = async () => false
    bot.refuseNewDealAgainstOpposingPosition = async () => false
    bot.checkMaxDeals = async () => true
    bot.getActiveOrders = async () => 0
    bot.checkInRange = async () => true
    bot.refuseDealBelowMinimumBudget = async () => false
    bot.checkBalanceGate = async () => ({
      status: false,
      required: 100,
      available: 1,
    })
    const refused = new Set<string>()
    bot.startPassBalanceRefused = refused
    await bot.openNewDeal(BOT_ID, symbol)
    expect([...refused]).to.deep.equal([symbol])
    expect(bot.openNewDealTimer.has(symbol), 'retry armed').to.equal(true)
  })
})
