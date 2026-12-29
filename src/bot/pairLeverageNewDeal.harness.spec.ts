process.env.NODE_ENV = 'testing'

/**
 * Spec 521 §4.3–§4.6 — the leverage of the pair is settled right before a new
 * deal opens.
 *
 * Drives the REAL `openNewDeal` of the DCA and of the Combo helper. The other
 * gates are stubbed to pass, `placeBaseOrder` is where the run stops; venue,
 * collections and lock store are fakes. No network, no Mongo, no Redis.
 */
import { afterEach, before, describe, it } from 'mocha'
import { expect } from 'chai'
import MainBot from './main'
import createDCABotHelper from './dcaHelper'
import createComboBotHelper from './comboHelper'
import { ConditionLatch, STANDING_CONDITION_REARM_MS } from './conditionLatch'
import { PairLeverageLock } from './pairLeverageLock'
import { MathHelper } from '../utils/math'
import {
  BotMarginTypeEnum,
  BotType,
  ExchangeEnum,
  StrategyEnum,
} from '../../types'
import {
  ACCOUNT,
  OtherBot,
  PERP,
  SELF,
  SYMBOL,
  USER,
  VenueRow,
  fakeVenue,
  notok,
  withMemoryLock,
  withOtherBots,
} from './pairLeverage.harness'

const { isolated, cross, inherit } = BotMarginTypeEnum

type Options = {
  others?: OtherBot[]
  rows?: VenueRow[] | 'unreadable'
  exchange?: ExchangeEnum
  hedge?: boolean
  futures?: boolean
  paper?: boolean
  settings?: Record<string, unknown>
}

const helpers: Record<string, any> = {}

for (const kind of ['dca', 'combo'] as const) {
  describe(`spec 521 — a new ${kind} deal and the leverage of its pair`, () => {
    let undo: () => void = () => undefined
    let store: ReturnType<typeof withMemoryLock>
    const timers = new Set<Map<string, NodeJS.Timeout>>()

    before(() => {
      helpers.dca ??= createDCABotHelper(MainBot as any)
      helpers.combo ??= createComboBotHelper()
    })
    afterEach(() => {
      undo()
      timers.forEach((m) => m.forEach((t) => clearTimeout(t)))
      timers.clear()
    })

    const make = (o: Options) => {
      undo()
      undo = withOtherBots(o.others ?? [])
      store = withMemoryLock()
      const venue = fakeVenue(o.rows ?? [])
      const bot: any = Object.create(helpers[kind].prototype)
      const seen = {
        venue,
        opened: 0,
        /** Was the lock held while the deal was being created? */
        lockedAtOpen: false,
        warnings: [] as any[],
        refusals: [] as string[],
        released: [] as string[],
        notOpened: 0,
        stopped: 0,
        order: [] as string[],
      }
      const settings = {
        name: 'This bot',
        pair: [SYMBOL],
        type: 'simple',
        startCondition: 'manual',
        strategy: StrategyEnum.long,
        marginType: isolated,
        leverage: 11,
        comboActiveMinigrids: '0',
        gridLevel: '0',
        baseGridLevels: '0',
        ordersCount: 1,
        useSmartOrders: false,
        activeOrdersCount: 1,
        ...o.settings,
      }
      Object.assign(bot, {
        botId: SELF,
        userId: USER,
        botType: kind === 'combo' ? BotType.combo : BotType.dca,
        hedge: !!o.hedge,
        loadingComplete: true,
        stopsInFlight: 0,
        runAfterLoadingQueue: [],
        openNewDealTimer: new Map(),
        appliedFuturesSettings: new Map([[SYMBOL, 'stale']]),
        pairs: new Set([SYMBOL]),
        math: new MathHelper(),
        exchange: venue,
        standingConditionLatch: new ConditionLatch(STANDING_CONDITION_REARM_MS),
        data: {
          exchange: o.exchange ?? PERP,
          exchangeUUID: ACCOUNT,
          paperContext: !!o.paper,
          status: 'open',
          previousStatus: 'open',
          settings,
        },
        botEventDb: { createData: async (e: any) => seen.warnings.push(e) },
        newDealMarginClaims: {
          release: () => seen.released.push('margin'),
          placing: () => undefined,
          placed: () => undefined,
        },
        releaseReduceToAvailableClaim: () => seen.released.push('reduce'),
        reportUserRefusal: async (m: string) => seen.refusals.push(m),
        startMethod: () => 'x',
        endMethod: () => undefined,
        handleLog: () => undefined,
        handleWarn: () => undefined,
        handleDebug: () => undefined,
        handleErrors: async () => undefined,
        getAggregatedSettings: async () => settings,
        getExchangeInfo: async (s: string) => ({
          pair: s,
          maxOrders: 200,
          baseAsset: { name: 'BTC' },
          quoteAsset: { name: 'USDT' },
        }),
        refuseNewDealNearDelivery: async () => false,
        refuseNewDealAfterRefusedEntries: async () => false,
        refuseNewDealAgainstOpposingPosition: async () => false,
        checkMaxDeals: async () => true,
        checkInRange: async () => true,
        getActiveOrders: async () => 0,
        unsubscribeFromExchangeInfo: () => undefined,
        unsubscribeFromUserFee: () => undefined,
        checkBalance: async () => ({ status: true }),
        checkBalanceGate: async () => ({ status: true }),
        checkCooldownStart: async () => ({ status: true }),
        checkCooldownStop: async () => ({ status: true }),
        signalOverridesRefusal: async () => null,
        calculateCompoundReduce: async () => undefined,
        refuseDealBelowExchangeMin: async () => false,
        refuseDealBelowMinimumBudget: async () => false,
        checkNewDealApproval: async () => {
          seen.order.push('approval')
          return {}
        },
        entryTrailOn: () => false,
        trailEntryFor: () => undefined,
        requestSignalBaseOrderSize: () => undefined,
        applyNewDealSize: async (_s: string, _a: unknown, sizes: unknown) => ({
          sizes,
          outcome: undefined,
        }),
        reportNewDealSize: async () => undefined,
        updateDealLastTime: () => seen.order.push('dealTime'),
        resetPending: () => seen.released.push('pending'),
        stop: async () => {
          seen.stopped++
        },
        placeBaseOrder: async () => {
          seen.opened++
          seen.order.push('open')
          seen.lockedAtOpen = held(o.exchange)
        },
      })
      for (const [k, v] of [
        ['futures', o.futures ?? true],
        ['coinm', false],
        ['isLong', settings.strategy === StrategyEnum.long],
        ['combo', kind === 'combo'],
        ['useCompountReduce', false],
        ['scaleAr', false],
        ['tpAr', false],
        ['slAr', false],
      ] as const) {
        Object.defineProperty(bot, k, { value: v, configurable: true })
      }
      const change = venue.changeLeverage
      venue.changeLeverage = async (req: any) => {
        seen.order.push('leverage')
        return change(req)
      }
      timers.add(bot.openNewDealTimer)
      return { bot, seen }
    }

    const held = (_?: unknown) =>
      store.held(PairLeverageLock.getInstance().key(ACCOUNT, SYMBOL))

    const open = (
      { bot, seen }: ReturnType<typeof make>,
      trigger?: string,
    ): Promise<unknown> =>
      bot.openNewDeal(
        SELF,
        SYMBOL,
        true,
        false,
        0,
        () => {
          seen.notOpened++
        },
        trigger,
      )

    const run = async (o: Options, trigger?: string) => {
      const m = make(o)
      await open(m, trigger)
      return m.seen
    }
    const texts = (s: { warnings: any[] }) =>
      s.warnings.map((w) => `${w.description}`)

    it('§4.3 free pair: the own leverage is set last, just before the deal', async () => {
      const s = await run({ rows: [{ leverage: '8' }] })
      expect(s.venue.leverages().map((c) => c.req.leverage)).to.deep.equal([11])
      expect(s.order).to.deep.equal([
        'approval',
        'leverage',
        'dealTime',
        'open',
      ])
      expect(s.warnings).to.deep.equal([])
    })

    it('§4.3 a pair whose leverage is not reported gets the call', async () => {
      expect((await run({ rows: [] })).venue.leverages()).to.have.length(1)
    })

    it('§4.3 no call when the exchange already has it', async () => {
      const s = await run({ rows: [{ leverage: '11' }] })
      expect(s.venue.leverages()).to.deep.equal([])
      expect(s.opened).to.equal(1)
    })

    it('§4.3 no call when another check stops the deal', async () => {
      const m = make({ rows: [{ leverage: '8' }] })
      m.bot.checkNewDealApproval = async () => null
      await open(m)
      expect(m.seen.opened).to.equal(0)
      expect(m.seen.venue.leverages()).to.deep.equal([])
    })

    it('§4.3 a cross bot on Kraken restores cross, never a leverage call', async () => {
      const s = await run({
        exchange: ExchangeEnum.krakenUsdm,
        settings: { marginType: cross },
        rows: [{ leverage: '8', isolated: true }],
      })
      expect(s.venue.leverages()).to.deep.equal([])
      expect(s.venue.margins().map((c) => c.req.margin)).to.deep.equal([
        'CROSSED',
      ])
      expect(s.opened).to.equal(1)
    })

    it('§4.4.1 another bot at the same leverage: opens, no call', async () => {
      const s = await run({
        others: [{ kind: 'dca', leverage: 11 }],
        rows: [{ leverage: '11', positionAmt: '1' }],
      })
      expect(s.opened).to.equal(1)
      expect(s.venue.leverages()).to.deep.equal([])
      expect(s.warnings).to.deep.equal([])
    })

    for (const [name, other] of [
      ['a DCA deal', { kind: 'dca' }],
      ['a Combo deal', { kind: 'combo' }],
      ['a first order still resting', { kind: 'dca', status: 'start' }],
      [
        'a grid position',
        { kind: 'grid', position: { side: 'LONG', qty: 1, price: 1 } },
      ],
    ] as [string, OtherBot][]) {
      it(`§4.4.2 isolated, ${name} at 8x: refused, bot and leverage named`, async () => {
        const s = await run({ others: [{ ...other, name: 'Eight' }] })
        expect(s.opened).to.equal(0)
        expect(s.notOpened).to.equal(1)
        expect(s.venue.leverages()).to.deep.equal([])
        expect(texts(s)).to.have.length(1)
        expect(texts(s)[0])
          .to.include('Eight')
          .and.include('8x')
          .and.include('11x')
          .and.include(SYMBOL)
      })
    }

    it('§4.4.3 cross: opens with a warning naming the bot and its leverage', async () => {
      const s = await run({
        settings: { marginType: cross },
        others: [{ kind: 'dca', name: 'Eight', marginType: cross }],
        rows: [{ leverage: '8', positionAmt: '1', isolated: false }],
      })
      expect(s.opened).to.equal(1)
      expect(s.venue.leverages()).to.deep.equal([])
      expect(texts(s)).to.have.length(1)
      expect(texts(s)[0]).to.include('Eight').and.include('8x')
    })

    it('§4.4.4 inherit follows the mode the exchange reports', async () => {
      const at = (reported: boolean) =>
        run({
          settings: { marginType: inherit },
          others: [{ kind: 'dca' }],
          rows: [{ leverage: '8', positionAmt: '1', isolated: reported }],
        })
      expect((await at(true)).opened).to.equal(0)
      expect((await at(false)).opened).to.equal(1)
    })

    it('§4.4.5 a conflict found only at the last step releases what was claimed', async () => {
      const m = make({ rows: [{ leverage: '8' }] })
      const approve = m.bot.checkNewDealApproval
      m.bot.checkNewDealApproval = async () => {
        undo()
        undo = withOtherBots([{ kind: 'dca', name: 'Eight' }])
        return approve()
      }
      await open(m)
      expect(m.seen.opened).to.equal(0)
      expect(m.seen.notOpened).to.equal(1)
      expect(m.seen.released).to.include('pending')
      if (kind === 'dca') {
        expect(m.seen.released).to.include.members(['margin', 'reduce'])
      }
      expect(m.seen.order).to.deep.equal(['approval'])
      expect(held()).to.equal(false)
    })

    it('§4.4.5 a manual open is answered every time, an automatic one once', async () => {
      const m = make({ others: [{ kind: 'dca', name: 'Eight' }] })
      await open(m, 'manual')
      await open(m, 'manual')
      expect(m.seen.refusals).to.have.length(2)
      expect(m.seen.refusals[0]).to.include('Eight').and.include('8x')
      expect(m.seen.warnings).to.deep.equal([])
      await open(m)
      await open(m)
      expect(m.seen.warnings).to.have.length(1)
    })

    it('§4.4.5 an ASAP bot asks again on a timer', async () => {
      const m = make({
        settings: { startCondition: 'ASAP' },
        others: [{ kind: 'dca' }],
      })
      await open(m)
      expect(m.bot.openNewDealTimer.has(SYMBOL)).to.equal(true)
    })

    if (kind === 'dca') {
      it('§4.4.5 a Terminal deal is answered and its bot stops', async () => {
        const s = await run({
          settings: { type: 'terminal' },
          others: [{ kind: 'dca', name: 'Eight' }],
        })
        expect(s.opened).to.equal(0)
        expect(s.refusals).to.have.length(1)
        expect(s.stopped).to.equal(1)
      })

      it('§4.1 a Terminal import places no order: nothing is asked', async () => {
        const s = await run({
          settings: { type: 'terminal', terminalDealType: 'import' },
          others: [{ kind: 'dca' }],
        })
        expect(s.opened).to.equal(1)
        expect(s.venue.calls).to.deep.equal([])
      })
    }

    it('§4.5.1 an own or manual position at another leverage: left alone, warned', async () => {
      const s = await run({ rows: [{ leverage: '8', positionAmt: '1' }] })
      expect(s.opened).to.equal(1)
      expect(s.venue.leverages()).to.deep.equal([])
      expect(texts(s)).to.have.length(1)
      expect(texts(s)[0]).to.include('8x').and.include('11x')
    })

    it('§4.5.2 an unreadable position: nothing sent, opens, warned', async () => {
      const s = await run({ rows: 'unreadable' })
      expect(s.opened).to.equal(1)
      expect(s.venue.leverages()).to.deep.equal([])
      expect(s.warnings).to.have.length(1)
    })

    it('§4.5.3 a failed change: opens, warned with the reason', async () => {
      const m = make({ rows: [{ leverage: '8' }] })
      m.seen.venue.changeLeverage = async () => notok('risk limit')
      await open(m)
      expect(m.seen.opened).to.equal(1)
      expect(texts(m.seen)).to.have.length(1)
      expect(texts(m.seen)[0]).to.include('risk limit')
    })

    it('§4.2 hedge + isolated on Bybit: the other side is not looked at', async () => {
      const at = (strategy: StrategyEnum) =>
        run({
          exchange: ExchangeEnum.bybitUsdm,
          hedge: true,
          others: [{ kind: 'dca', strategy }],
          rows: [
            { leverage: '8', positionAmt: '1', positionSide: strategy },
          ].map((r) => ({
            ...r,
            positionSide: r.positionSide === 'LONG' ? 'LONG' : 'SHORT',
          })),
        })
      const other = await at(StrategyEnum.short)
      expect(other.opened).to.equal(1)
      expect(other.venue.leverages().map((c) => c.req.onlySide)).to.deep.equal([
        'LONG',
      ])
      expect((await at(StrategyEnum.long)).opened).to.equal(0)
    })

    it('§4.2 hedge on a venue with one leverage: the other side counts', async () => {
      const s = await run({
        hedge: true,
        others: [{ kind: 'dca', strategy: StrategyEnum.short }],
      })
      expect(s.opened).to.equal(0)
    })

    it('§4.1 spot and KuCoin futures: nothing is asked or sent', async () => {
      for (const o of [
        { futures: false, exchange: ExchangeEnum.binance },
        { exchange: ExchangeEnum.kucoinLinear },
      ]) {
        const s = await run({ ...o, others: [{ kind: 'dca' }] })
        expect(s.opened).to.equal(1)
        expect(s.venue.calls).to.deep.equal([])
      }
    })

    it('§4.6 the lock is held while the deal is created, then free', async () => {
      const s = await run({ rows: [{ leverage: '8' }] })
      expect(s.lockedAtOpen).to.equal(true)
      expect(held()).to.equal(false)
    })

    it('§4.6 a deal that fails to open frees the lock', async () => {
      const m = make({ rows: [{ leverage: '8' }] })
      m.bot.placeBaseOrder = async () => {
        throw new Error('boom')
      }
      await open(m).catch(() => undefined)
      expect(held()).to.equal(false)
    })

    it('§4.6 the lock is free once the deal is saved, before the order', async () => {
      const m = make({ rows: [{ leverage: '8' }] })
      delete m.bot.placeBaseOrder
      let atCreate = false
      let after: boolean | undefined
      m.bot.createDeal = async () => {
        atCreate = held()
        return undefined
      }
      m.bot.handleErrors = async () => {
        after ??= held()
      }
      await open(m)
      expect(atCreate).to.equal(true)
      expect(after).to.equal(false)
    })

    it('§4.6 two bots at once: the second one sees the first deal', async () => {
      const m = make({ rows: [] })
      const first = await PairLeverageLock.getInstance().acquire(
        ACCOUNT,
        SYMBOL,
      )
      const pending = open(m)
      await new Promise((r) => setTimeout(r, 60))
      expect(m.seen.opened).to.equal(0)
      undo()
      undo = withOtherBots([{ kind: 'dca', name: 'First' }])
      await first?.()
      await pending
      expect(m.seen.opened).to.equal(0)
      expect(texts(m.seen)[0]).to.include('First')
    })
  })
}
