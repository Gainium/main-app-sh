process.env.NODE_ENV = 'testing'

/**
 * Spec `413` — a settings edit on a grid that is still waiting for its start
 * price keeps the buy type the user chose when starting it.
 *
 * Driven over the REAL grid `reloadBot`. `start()` is replaced by a probe that
 * records the state the swap gate in `swapAssets()` reads
 * (`!this.restart && this.swapType !== proceed`). No network, no Mongo.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { BuyTypeEnum } from '../../types'

let Helper: any

type Seen = {
  restart: boolean
  swapType: BuyTypeEnum
  swapSellCount: number
  swapOrderQty: number
}

const makeBot = (haveStarted: boolean | undefined) => {
  const writes: Record<string, unknown>[] = []
  const seen: Seen[] = []
  const bot = Object.create(Helper.prototype)
  Object.assign(bot, {
    botId: 'b',
    data: { haveStarted, settings: { useStartPrice: true, startPrice: '60' } },
    restart: false,
    restartProcess: false,
    reloadTimer: null,
    startMethod: () => '',
    endMethod: () => undefined,
    handleLog: () => undefined,
    updateData: async (d: Record<string, unknown>) => {
      writes.push(d)
    },
    start: async () => {
      seen.push({
        restart: bot.restart,
        swapType: bot.swapType,
        swapSellCount: bot.swapSellCount,
        swapOrderQty: bot.swapOrderQty,
      })
    },
  })
  return { bot, writes, seen }
}

describe('grid reload keeps a pending start buy type (spec 413)', () => {
  before(function () {
    this.timeout(180000)
    const req = createRequire(__filename)
    Helper = req('./helper').default(class {} as any)
  })

  for (const [type, count, amount] of [
    [BuyTypeEnum.all, 0, 0],
    [BuyTypeEnum.X, 3, 0],
    [BuyTypeEnum.diff, 0, 1.5],
  ] as const) {
    it(`§2.1 a reload with no buy type, before the start price, keeps "${type}" and is not a restart`, async () => {
      const { bot, seen } = makeBot(false)
      bot.swapType = type
      bot.swapSellCount = count
      bot.swapOrderQty = amount
      await bot.reloadBot('b')
      expect(seen).to.deep.equal([
        {
          restart: false,
          swapType: type,
          swapSellCount: count,
          swapOrderQty: amount,
        },
      ])
    })
  }

  it('§2.1 three reloads in a row (the reported sequence) still keep it', async () => {
    const { bot, seen } = makeBot(false)
    bot.swapType = BuyTypeEnum.all
    bot.swapSellCount = 0
    bot.swapOrderQty = 0
    await bot.reloadBot('b')
    await bot.reloadBot('b')
    await bot.reloadBot('b')
    expect(seen.map((s) => [s.restart, s.swapType])).to.deep.equal([
      [false, BuyTypeEnum.all],
      [false, BuyTypeEnum.all],
      [false, BuyTypeEnum.all],
    ])
  })

  it('§2.2 a buy type sent with the edit still wins', async () => {
    const { bot, seen } = makeBot(false)
    bot.swapType = BuyTypeEnum.all
    await bot.reloadBot('b', BuyTypeEnum.X, '2')
    expect(seen[0]).to.include({
      restart: false,
      swapType: BuyTypeEnum.X,
      swapSellCount: 2,
    })
  })

  it('§2.3 a started grid reloads as a restart with no buy, as before', async () => {
    const { bot, seen, writes } = makeBot(true)
    bot.swapType = BuyTypeEnum.all
    bot.swapSellCount = 0
    bot.swapOrderQty = 0
    await bot.reloadBot('b')
    expect(seen[0]).to.include({
      restart: true,
      swapType: BuyTypeEnum.proceed,
    })
    expect(writes).to.deep.equal([])
  })

  it('§2.3 a waiting grid started with "proceed" reloads as before', async () => {
    const { bot, seen } = makeBot(false)
    bot.swapType = BuyTypeEnum.proceed
    await bot.reloadBot('b')
    expect(seen[0]).to.include({
      restart: true,
      swapType: BuyTypeEnum.proceed,
    })
  })

  it('§2.4 the waiting grid still re-reads its start price after the edit', async () => {
    const { bot, writes } = makeBot(false)
    bot.swapType = BuyTypeEnum.all
    await bot.reloadBot('b')
    expect(writes).to.deep.equal([
      {
        swapType: undefined,
        swapSellCount: undefined,
        initPriceForStartPrice: undefined,
      },
    ])
  })
})
