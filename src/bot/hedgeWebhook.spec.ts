process.env.NODE_ENV = 'testing'

/**
 * Webhook alerts sent to a hedge bot's own address: stop and start reach both
 * sides, the rest is refused with a pointer to the sides' own addresses.
 *
 * Driven off the prototype with fake state: no Mongo, no workers, no rabbit.
 * Fixture ids are synthetic — this file is public.
 *
 * Run: `cd core && npm test`
 */
import { describe, it, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import Bot from './index'
import { hedgeComboBotDb, hedgeDCABotDb } from '../db/dbInit'
import { hedgeWebhookRefusal } from '../server/tradeSignalContract'
import {
  BotStatusEnum,
  BotType,
  CloseDCATypeEnum,
  StatusEnum,
} from '../../types'

const UUID = 'uuid-hedge-1'
const HEDGE_ID = '64b000000000000000000591'
const LEGS = ['64b000000000000000000001', '64b000000000000000000002']
const ok = (result: unknown) => ({
  status: StatusEnum.ok,
  reason: null,
  data: { result },
})

type HedgeType = BotType.hedgeDca | BotType.hedgeCombo
const hedgeTypes: HedgeType[] = [BotType.hedgeDca, BotType.hedgeCombo]
const hedgeDb = (type: BotType) =>
  (type === BotType.hedgeDca ? hedgeDCABotDb : hedgeComboBotDb) as any

/** What the hedge collections hold; the real reads are restored after. */
let stored: { type: HedgeType; row: Record<string, unknown> } | undefined
const original = {
  dca: (hedgeDCABotDb as any).readData,
  combo: (hedgeComboBotDb as any).readData,
}

const setup = () => {
  const bot: any = Object.create((Bot as any).prototype)
  const notices: any[] = []
  const posted: any[] = []
  const worker = { postMessage: (m: any) => posted.push(m) }
  Object.assign(bot, {
    useBots: true,
    dcaBots: [],
    comboBots: [],
    hedgeComboBots: [],
    hedgeDcaBots: [],
    restartWindowOpen: false,
    restartBotIdByUuid: new Map(),
    restartFinishedIds: new Set(),
    handleWarn: () => undefined,
    handleLog: () => undefined,
    handleDebug: () => undefined,
    onWebhookSignalNotice: async (n: any) => void notices.push(n),
    claimWebhookSignal: async () => true,
    getWorkerById: () => worker,
    dcaBotDb: { readData: async () => ok(null) },
    comboBotDb: { readData: async () => ok(null) },
    botEventDb: { createData: async () => undefined },
  })
  const run = (type: BotType, uuid = UUID) => {
    const list = {
      [BotType.dca]: 'dcaBots',
      [BotType.combo]: 'comboBots',
      [BotType.hedgeDca]: 'hedgeDcaBots',
      [BotType.hedgeCombo]: 'hedgeComboBots',
    }[type as string] as string
    bot[list] = [{ id: HEDGE_ID, uuid, worker: 1, type, userId: 'u' }]
  }
  const send = (action: string, extra: object = {}, moreToRun = false) =>
    bot.singleWebhookProcess(
      { action, uuid: UUID, receivedAt: Date.now(), ...extra },
      false,
      moreToRun,
    )
  return { bot, notices, posted, worker, run, send }
}

describe('webhook alerts to a hedge bot', () => {
  beforeEach(() => {
    stored = undefined
    for (const type of hedgeTypes) {
      hedgeDb(type).readData = async () =>
        ok(stored?.type === type ? stored.row : null)
    }
  })
  afterEach(() => {
    ;(hedgeDCABotDb as any).readData = original.dca
    ;(hedgeComboBotDb as any).readData = original.combo
  })

  for (const type of hedgeTypes) {
    describe(type, () => {
      it('finds a running hedge by its address', async () => {
        const { bot, run } = setup()
        run(type)
        expect((await bot.liveBotForUuid(UUID))?.id).to.equal(HEDGE_ID)
      })

      it('finds it after the owner replaced the address', async () => {
        const { bot, run } = setup()
        run(type, 'uuid-old')
        stored = { type, row: { _id: HEDGE_ID } }
        expect((await bot.liveBotForUuid(UUID))?.uuid).to.equal(UUID)
      })

      for (const [closeType, expected] of [
        [undefined, CloseDCATypeEnum.leave],
        ['leave', CloseDCATypeEnum.leave],
        ['cancel', CloseDCATypeEnum.cancel],
        ['limit', CloseDCATypeEnum.closeByLimit],
        ['market', CloseDCATypeEnum.closeByMarket],
      ] as const) {
        it(`stopBot closeType=${closeType} is a hedge stop, not a restart`, async () => {
          const { posted, run, send } = setup()
          run(type)
          await send('stopBot', { closeType })
          expect(posted).to.have.length(1)
          expect(posted[0]).to.include({ botType: type, method: 'setStatus' })
          expect(posted[0].args).to.deep.equal([
            HEDGE_ID,
            BotStatusEnum.closed,
            expected,
          ])
        })
      }

      it('startBot on a loaded hedge is a user start, not a restart', async () => {
        const { posted, run, send } = setup()
        run(type)
        await send('startBot')
        expect(posted.map((p) => p.args)).to.deep.equal([
          [HEDGE_ID, BotStatusEnum.open],
        ])
      })

      it('startBot on a hedge that is not loaded is one too', async () => {
        const { bot, posted, worker, send } = setup()
        stored = {
          type,
          row: {
            _id: HEDGE_ID,
            userId: 'u',
            bots: LEGS.map((_id) => ({ _id })),
          },
        }
        bot.createNewBot = async (...a: any[]) => a[6](worker)
        await send('startBot')
        expect(posted.map((p) => [p.botType, p.args])).to.deep.equal([
          [type, [HEDGE_ID, BotStatusEnum.open]],
        ])
      })

      const refused = [
        'closeDeal',
        'closeDealSl',
        'addFunds',
        'reduceFunds',
        'changePairs',
        ...(type === BotType.hedgeDca ? ['startDeal'] : []),
      ]
      for (const action of refused) {
        for (const running of [true, false]) {
          it(`refuses ${action} on a ${running ? 'running' : 'stopped'} hedge`, async () => {
            const { posted, notices, run, send } = setup()
            if (running) run(type)
            stored = { type, row: { _id: HEDGE_ID, status: 'closed' } }
            const res = await send(action, {
              qty: '1',
              asset: 'base',
              pairsToSet: ['AAA_BBB'],
            })
            expect(res.status).to.equal(StatusEnum.notok)
            expect(res.reason).to.match(/long or short side's own webhook/)
            expect(posted).to.deep.equal([])
            expect(notices).to.have.length(1)
            expect(notices[0]).to.include({
              uuid: UUID,
              action,
              kind: 'refused',
              reason: res.reason,
            })
          })
        }
      }

      it("waits for the sides' deals before the payload's next action", async () => {
        const { bot, run, send } = setup()
        run(type)
        const filters: any[] = []
        const open = [2, 1, 0]
        const right = {
          countData: async (f: any) => {
            filters.push(f)
            return ok(open.shift() ?? 0)
          },
        }
        const wrong = {
          countData: async () => {
            throw new Error('wrong deals collection')
          },
        }
        const combo = type === BotType.hedgeCombo
        bot.comboDealsDb = combo ? right : wrong
        bot.dcaDealsDb = combo ? wrong : right
        const legs = {
          readData: async (f: any) =>
            ok(f.parentBotId === HEDGE_ID ? LEGS.map((_id) => ({ _id })) : []),
        }
        bot[combo ? 'comboBotDb' : 'dcaBotDb'] = legs
        await send('stopBot', { closeType: 'market' }, true)
        expect(filters).to.have.length(3)
        expect(filters[0].botId).to.deep.equal({ $in: LEGS })
      })
    })
  }

  describe('startDeal on a hedge combo bot', () => {
    /** One side as stored, on a venue where pairs are named without a dash. */
    const side = (strategy: string, pair: string[], futures = true) => ({
      _id: LEGS[strategy === 'LONG' ? 0 : 1],
      exchange: futures ? 'binanceUsdm' : 'binance',
      settings: { strategy, pair, futures },
    })
    const venue = (pair: string, extra: object = {}) => {
      const quote = pair.includes('USDT') ? 'USDT' : 'BTC'
      const base = pair.slice(0, pair.indexOf(quote))
      return {
        pair,
        baseAsset: { name: base },
        quoteAsset: { name: quote },
        ...extra,
      }
    }
    const loaded = (
      sides: ReturnType<typeof side>[],
      status: string | undefined = 'open',
      rows: any[] = [venue('AAAUSDT'), venue('BBBUSDT')],
    ) => {
      const t = setup()
      t.run(BotType.hedgeCombo)
      stored = { type: BotType.hedgeCombo, row: { _id: HEDGE_ID, status } }
      t.bot.comboBotDb = {
        readData: async (f: any) =>
          ok(f.parentBotId === HEDGE_ID ? sides : null),
      }
      t.bot.pairsDb = {
        readData: async (f: any) =>
          ok(rows.filter((r) => f.pair.$in.includes(r.pair))),
      }
      return t
    }
    const both = [
      side('LONG', ['AAAUSDT', 'BBBUSDT']),
      side('SHORT', ['AAAUSDT']),
    ]
    const refusedWith = async (
      t: ReturnType<typeof setup>,
      extra: object,
      reason: RegExp,
    ) => {
      const res = await t.send('startDeal', extra)
      expect(t.posted).to.deep.equal([])
      expect(res?.status).to.equal(StatusEnum.notok)
      expect(res.reason).to.match(reason)
      expect(t.notices).to.have.length(1)
      expect(t.notices[0]).to.include({
        uuid: UUID,
        action: 'startDeal',
        kind: 'refused',
        reason: res.reason,
      })
    }

    for (const [status, reason] of [
      ['closed', /^Bot is stopped/],
      ['archive', /^Bot is archived/],
    ] as const) {
      it(`§1.2 is refused while the hedge is ${status}`, async () => {
        await refusedWith(loaded(both, status), {}, reason)
        await refusedWith(loaded(both, status), { symbol: 'AAA_USDT' }, reason)
      })
    }

    it('§1.2 runs after a startBot of the same hedge, whose status is not written yet', async () => {
      const t = loaded(both, 'closed')
      await t.send('startBot', {}, true)
      await t.send('startDeal', { symbol: 'AAA_USDT' })
      expect(t.posted.map((p) => p.method)).to.deep.equal([
        'setStatus',
        'openDealBySignal',
      ])
    })

    it('§1.2 is refused again after a stopBot that followed the start', async () => {
      const t = loaded(both, 'closed')
      await t.send('startBot')
      await t.send('stopBot')
      t.posted.length = 0
      await refusedWith(t, {}, /^Bot is stopped/)
    })

    for (const symbol of ['AAA_USDT', 'AAAUSDT', 'aaa-usdt', 'AAAUSDT.P']) {
      it(`§1.1 passes ${symbol} on when both sides have the pair`, async () => {
        const t = loaded(both)
        await t.send('startDeal', { symbol, tpPerc: '2' })
        expect(t.posted).to.have.length(1)
        expect(t.posted[0].method).to.equal('openDealBySignal')
        expect(t.posted[0].args.slice(0, 2)).to.deep.equal([HEDGE_ID, symbol])
        expect(t.posted[0].args[3]).to.include({ tpPerc: '2' })
      })
    }

    it('§1.3 is refused when one side does not have the pair, naming both', async () => {
      await refusedWith(
        loaded(both),
        { symbol: 'BBB_USDT' },
        /BBB_USDT.*short side/,
      )
    })

    it('§1.3 is refused when neither side has it', async () => {
      await refusedWith(
        loaded(both),
        { symbol: 'CCC_USDT' },
        /CCC_USDT.*long and short side/,
      )
    })

    it('§1.3 a perpetual ticker does not match a dated contract', async () => {
      const dated = venue('AAAUSDT_270326', { deliveryTime: 1806019200000 })
      await refusedWith(
        loaded(
          [side('LONG', ['AAAUSDT']), side('SHORT', ['AAAUSDT_270326'])],
          'open',
          [venue('AAAUSDT'), dated],
        ),
        { symbol: 'AAAUSDT.P' },
        /short side/,
      )
    })

    it('§1.3 is refused when the sides cannot be read', async () => {
      const t = loaded(both)
      t.bot.comboBotDb = {
        readData: async () => ({ status: StatusEnum.notok, reason: 'x' }),
      }
      await refusedWith(t, { symbol: 'AAA_USDT' }, /could not be checked/)
    })

    it('§1.4 with no pair is passed on without looking at the sides', async () => {
      const t = loaded([])
      await t.send('startDeal')
      expect(t.posted[0].args.slice(0, 2)).to.deep.equal([HEDGE_ID, undefined])
    })
  })

  describe('§1.1 a call to a bot on another service', () => {
    it('hands the method the arguments it was called with', async () => {
      const sent: any[] = []
      const api: any = Object.create((Bot as any).prototype)
      Object.assign(api, {
        useBots: false,
        callExternalBotService: async (...a: any[]) => void sent.push(a),
      })
      const overrides = { tpPerc: '2' }
      const args = [HEDGE_ID, 'AAA_USDT', false, overrides]
      await api.callBotFunctionFromMeta(
        LEGS[0],
        BotType.combo,
        'openDealBySignal',
        ...args,
      )
      // [type, method, noResponse, ...params]; the receiver spreads params.
      const received: any[] = []
      const receiver = (_id: string, _t: string, _m: string, ...a: any[]) =>
        void received.push(...a)
      receiver(...(sent[0].slice(3) as [string, string, string]))
      expect(received).to.deep.equal(args)
    })
  })

  describe('unchanged', () => {
    it('startDeal still reaches a hedge combo bot', async () => {
      const { posted, run, send } = setup()
      run(BotType.hedgeCombo)
      await send('startDeal')
      expect(posted[0].method).to.equal('openDealBySignal')
    })

    for (const type of [BotType.dca, BotType.combo]) {
      it(`${type} keeps its own stop and start arguments`, async () => {
        const { posted, run, send } = setup()
        run(type)
        await send('stopBot', { closeType: 'market' })
        await send('startBot')
        expect(posted.map((p) => p.args)).to.deep.equal([
          [
            HEDGE_ID,
            BotStatusEnum.closed,
            undefined,
            true,
            undefined,
            undefined,
            CloseDCATypeEnum.closeByMarket,
          ],
          [HEDGE_ID, BotStatusEnum.open, undefined, true],
        ])
      })

      it(`${type} takes every action`, () => {
        for (const a of ['startDeal', 'closeDeal', 'addFunds', 'changePairs']) {
          expect(hedgeWebhookRefusal(type, a)).to.equal(undefined)
        }
      })
    }
  })
})
