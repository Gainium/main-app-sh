process.env.NODE_ENV = 'testing'

import { expect } from 'chai'
import { describe, it, before, beforeEach, afterEach } from 'mocha'
import { createRequire } from 'module'
import { BotStatusEnum, BotType, MessageTypeEnum } from '../../types'
import type { StartContext, StartOutcome } from './startHooks'
import { startFailedMessage } from './userNotice'

/**
 * `start()` calls its hooks exactly once per start, whatever way it ends, and
 * never lets a load error escape.
 *
 * The REAL `start()` of both helpers; the I/O around it is stubbed.
 */

const loadModule = createRequire(__filename)
const PAIR = 'ALT-USDT'

class Base {
  botId = 'bot'
  userId = 'user'
  ignoreErrors = false
  serviceRestart = false
  restart = false
  restartProcess = false
  keepOrders = false
  reload = false
  finishLoad = false
  loadingComplete = false
  pairsNotFound = new Set()
  seen: string[] = []
  notices: string[] = []
  errors: string[] = []
  events: any[] = []
  locks: boolean[] = []
  data: any = {
    status: BotStatusEnum.closed,
    haveStarted: true,
    settings: { pair: [PAIR] },
    workingShift: [],
  }
  botEventDb: any = { createData: (e: any) => this.events.push(e) }
  constructor(..._a: any[]) {}
  startMethod() {
    return '1'
  }
  endMethod() {
    this.seen.push('endMethod')
  }
  shouldProceed() {
    return true
  }
  handleLog() {
    return
  }
  handleWarn() {
    return
  }
  handleErrors(m: string) {
    this.errors.push(m)
  }
  async reportUserRefusal(m: string) {
    this.notices.push(m)
  }
  async loadData(): Promise<any> {
    return false
  }
  async updateData() {
    return
  }
  emit() {
    return
  }
  startPriceTimer() {
    return
  }
  startConsumerHeartbeat() {
    this.seen.push('heartbeat')
  }
  async runAfterLoading() {
    this.seen.push('runAfterLoading')
  }
  async fillExchangeInfo() {
    return
  }
  async getUserFees() {
    return
  }
  trimWorkingShift(w: any) {
    return w
  }
  getWorkingTimeNumber() {
    return 0
  }
  async getExchangeInfo() {
    return { maxOrders: 100 }
  }
  async getUserFee() {
    return { maker: 0.001, taker: 0.001 }
  }
  // Spec 366: start() confirms the pair's rules and fee before the grid.
  async confirmPairMissing() {
    return !(await this.getExchangeInfo())
  }
  async confirmUserFeeMissing() {
    return !(await this.getUserFee())
  }
  async getActiveOrders() {
    return 0
  }
  getOrdersByStatusAndDealId() {
    return []
  }
  async cancelAllOrder() {
    return
  }
}

let createDca: any
let createGrid: any

const wire = (Helper: any, botType: BotType) => {
  const bot: any = new Helper()
  bot.botType = botType
  bot.db = {
    updateData: async (_f: any, u: any) => bot.locks.push(u.locked),
  }
  bot.ends = [] as StartOutcome[]
  bot.ctx = undefined as StartContext | undefined
  bot.clearClassProperties = () => undefined
  bot.setStatsTimer = () => undefined
  bot.setClassProperties = async () => undefined
  bot.loadOrders = async () => undefined
  bot.checkAllowedMethods = async () => undefined
  bot.checkSettingsPairs = async () => undefined
  bot.warnOpposingSpotBots = async () => undefined
  bot.getOpenDeals = () => []
  bot.restoreWork = async () => bot.seen.push('restoreWork')
  bot.resumeExecutionState = async () => undefined
  bot.checkPriceToStart = async () => true
  bot.generateGrids = async () => undefined
  bot.avgPrice = () => undefined
  bot.swapAssets = async () => bot.seen.push('restoreWork')
  bot.refuseStartBelowMinimumBudget = async () => false
  bot.loadRestingOrdersForClose = async () => bot.seen.push('loadResting')
  bot.stop = async (...a: any[]) => bot.seen.push(`stop(${a})`)
  bot.onStartLoaded = () => bot.seen.push('loaded')
  bot.onStartEnd = async (c: StartContext, o: StartOutcome) => {
    bot.ctx = c
    bot.ends.push(o)
  }
  return bot
}

const dca = () => {
  const bot = wire(createDca(Base), BotType.dca)
  // the shape convertDCABot maps
  Object.assign(bot.data, {
    currentBalances: { base: {}, quote: {} },
    initialBalances: { base: {}, quote: {} },
    assets: {
      used: { base: {}, quote: {} },
      required: { base: {}, quote: {} },
    },
    lastPrice: {},
    lastUsdRate: {},
    symbol: {},
  })
  return bot
}
const grid = () => wire(createGrid(Base), BotType.grid)

describe('start() hooks', function () {
  this.timeout(120000)
  before(() => {
    createDca = loadModule('./dcaHelper').default
    createGrid = loadModule('./helper').default
  })

  for (const [name, make] of [
    ['DCA', () => dca()],
    ['grid', () => grid()],
  ] as [string, () => any][]) {
    describe(name, () => {
      it('a start that runs', async () => {
        const bot = make()
        await bot.start()
        expect(bot.ends).to.deep.equal(['started'])
        expect(bot.seen.indexOf('loaded')).to.be.lessThan(
          bot.seen.indexOf('restoreWork'),
        )
      })

      it('approveStart decides; a refused start places nothing and stops', async () => {
        const bot = make()
        bot.approveStart = async () => false
        await bot.start()
        expect(bot.ends).to.deep.equal(['refused'])
        expect(bot.seen).to.include('stop()')
        expect(bot.seen).to.not.include('restoreWork')
      })

      for (const serviceRestart of [false, true]) {
        it(`a load error never escapes (service restart ${serviceRestart})`, async () => {
          const bot = make()
          bot.serviceRestart = serviceRestart
          bot.loadData = async () => {
            throw new Error('db down')
          }
          await bot.start()
          expect(bot.ends).to.deep.equal(['loadError'])
          expect(bot.ctx.serviceRestart).to.equal(serviceRestart)
          expect(bot.errors.join()).to.include('db down')
          expect(bot.notices).to.deep.equal(
            serviceRestart ? [] : [startFailedMessage('db down')],
          )
          expect(bot.finishLoad).to.equal(false)
          expect(bot.seen).to.not.include('stop()')
        })
      }

      it('a hook that throws at the end does not end the start twice', async () => {
        const bot = make()
        bot.onStartEnd = async (_c: StartContext, o: StartOutcome) => {
          bot.ends.push(o)
          throw new Error('hook')
        }
        await bot.start()
        expect(bot.ends).to.deep.equal(['started'])
      })
    })
  }

  it('DCA: the lock is released on every early exit', async () => {
    const setups: ((b: any) => void)[] = [
      (b) => (b.loadData = async () => true),
      (b) => (b.data.status = BotStatusEnum.archive),
      (b) => (b.data.exchangeUnassigned = true),
      (b) => (b.pairsNotFound = new Set([PAIR])),
      (b) => (b.approveStart = async () => false),
      (b) =>
        (b.loadData = async () => {
          throw new Error('x')
        }),
    ]
    for (const setup of setups) {
      const bot = dca()
      bot.keepOrders = true
      bot.reload = true
      // `start()` itself clears the set only through clearClassProperties
      setup(bot)
      await bot.start()
      expect(bot.locks, setup.toString()).to.deep.equal([true, false])
      expect(bot.keepOrders, setup.toString()).to.equal(false)
      expect(bot.reload, setup.toString()).to.equal(false)
      expect(bot.ends, setup.toString()).to.have.length(1)
    }
  })

  it('DCA: fill recovery is armed before the deferred work runs', async () => {
    const bot = dca()
    await bot.start()
    expect(bot.seen.indexOf('heartbeat')).to.be.lessThan(
      bot.seen.indexOf('runAfterLoading'),
    )
  })

  it('DCA: a refused load is still recorded as a warning event', async () => {
    const bot = dca()
    bot.loadData = async () => true
    await bot.start()
    expect(bot.events.map((e: any) => e.type)).to.deep.equal([
      MessageTypeEnum.warning,
    ])
  })

  it('grid: a reload refused by loadData cancels the resting book', async () => {
    const bot = grid()
    bot.loadData = async () => true
    bot.restartProcess = true
    await bot.start()
    expect(bot.seen).to.include('loadResting')
    expect(bot.seen).to.include('stop(true)')
  })

  it('grid: a fresh start refused by loadData leaves the book to stop()', async () => {
    const bot = grid()
    bot.loadData = async () => true
    await bot.start()
    expect(bot.seen).to.not.include('loadResting')
    expect(bot.seen).to.include('stop()')
  })

  for (const [what, setup] of [
    ['an archived bot', (b: any) => (b.data.status = BotStatusEnum.archive)],
    ['an unassigned exchange', (b: any) => (b.data.exchangeUnassigned = true)],
    [
      'a load error',
      (b: any) =>
        (b.loadData = async () => {
          throw new Error('x')
        }),
    ],
    [
      'an error before the teardown',
      (b: any) =>
        (b.fillExchangeInfo = async () => {
          throw new Error('x')
        }),
    ],
  ] as [string, (b: any) => void][]) {
    it(`grid: a reload that ends on ${what} cancels the resting book`, async () => {
      const bot = grid()
      bot.exchange = {}
      setup(bot)
      await bot.start(true)
      expect(bot.seen).to.include('loadResting')
      expect(bot.seen).to.include('stop(true)')
    })
  }

  it('grid: reloadBot leaves the teardown to start() and frees its guard', async () => {
    const bot = grid()
    let cancels = 0
    bot.cancelAllOrder = async () => {
      cancels += 1
    }
    let during = false
    bot.start = async (restart: boolean) => {
      during = restart && bot.restartProcess
    }
    await bot.reloadBot('bot')
    expect(cancels).to.equal(0)
    expect(during).to.equal(true)
    expect(bot.restartProcess).to.equal(false)
  })
})

/**
 * Spec 469: a bot tells the bot service it is back after a restart. The base
 * `onStartEnd`, not the recorder the tests above install.
 */
describe('reports back after a service restart', function () {
  this.timeout(120000)
  const workerThreads = loadModule('worker_threads')
  const realPort = workerThreads.parentPort
  let createCombo: any
  let posted: any[] = []

  before(() => {
    createDca = loadModule('./dcaHelper').default
    createGrid = loadModule('./helper').default
    createCombo = loadModule('./comboHelper').default
  })
  beforeEach(() => {
    posted = []
    workerThreads.parentPort = { postMessage: (m: any) => posted.push(m) }
  })
  afterEach(() => {
    workerThreads.parentPort = realPort
  })

  const report = [{ event: 'restartFinished', botId: 'bot' }]
  const combo = () => {
    const data = dca().data
    const bot = wire(createCombo(createDca(Base)), BotType.combo)
    bot.data = data
    return bot
  }
  const types: [string, () => any, (b: any) => Promise<void>][] = [
    ['DCA', dca, (b) => b.start(true, undefined, BotStatusEnum.open)],
    ['combo', combo, (b) => b.start(true, undefined, BotStatusEnum.open)],
    ['grid', grid, (b) => b.start()],
  ]
  for (const [name, make, startByService] of types) {
    describe(name, () => {
      /** As the bot service builds it for a restart. */
      const restarted = (full = false) => {
        const bot = make()
        delete bot.onStartEnd
        bot.restart = name === 'grid'
        bot.serviceRestart = !full
        return bot
      }

      for (const full of [false, true]) {
        it(`once, after loading (full restart ${full})`, async () => {
          const bot = restarted(full)
          let atRestore: number | undefined
          const mark = async () => {
            atRestore = posted.length
          }
          bot.restoreWork = mark
          bot.swapAssets = mark
          await startByService(bot)
          expect(atRestore).to.equal(0)
          expect(posted).to.deep.equal(report)
        })
      }

      it('when the start was refused or failed after loading', async () => {
        for (const setup of [
          (b: any) => (b.loadData = async () => true),
          (b: any) =>
            (b.runAfterLoading = b.fillExchangeInfo =
              async () => {
                throw new Error('x')
              }),
        ]) {
          posted = []
          const bot = restarted()
          setup(bot)
          await startByService(bot)
          expect(posted, setup.toString()).to.deep.equal(report)
        }
      })

      it('a load error is not reported', async () => {
        const bot = restarted()
        bot.loadData = async () => {
          throw new Error('db down')
        }
        await startByService(bot)
        expect(posted).to.deep.equal([])
      })

      it('does not report a start by the user or a settings reload', async () => {
        const bot = restarted()
        await startByService(bot)
        posted = []
        await bot.start()
        if (name === 'grid') {
          bot.restart = true
          await bot.start(true)
        } else {
          bot.serviceRestart = true
          bot.ignoreRestartStats = true
          await bot.start(false, true)
        }
        expect(posted).to.deep.equal([])
      })

      it('an edition with its own hook sends no second report', async () => {
        const bot = restarted()
        bot.onStartEnd = async () => undefined
        await startByService(bot)
        expect(posted).to.deep.equal([])
      })
    })
  }
})
