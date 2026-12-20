process.env.NODE_ENV = 'testing'

/**
 * Rules for coin-margined futures orders, checked over generated cases.
 *
 * Quantities are in coins, but the venue trades whole contracts of a fixed
 * quote value (`quoteAsset.minAmount`). So every order must be worth a whole
 * number of contracts at its own price, and the close orders must add up to the
 * contracts the deal still holds.
 *
 * Drives the REAL `createInitialDealOrders` and `getTPOrder`. Nothing is placed
 * or cancelled. How cases are drawn: `../orderMathRules.harness.ts`.
 */
import { describe, it, before } from 'mocha'
import { createRequire } from 'module'
import MainBot from '../main'
import { MathHelper } from '../../utils/math'
import { ExchangeEnum } from '../../../types'
import { Random, Simpler, checkRules } from '../orderMathRules.harness'

const DEAL_ID = 'order-math-rules-deal'

/** Shapes of listed pairs: price, its decimals, contract value, coin lot. */
const PAIRS = [
  { price: 101234.5, tickDecimals: 1, contract: 100, step: 1e-8 },
  { price: 101234.5, tickDecimals: 1, contract: 1, step: 1e-8 },
  { price: 3456.78, tickDecimals: 2, contract: 10, step: 1e-8 },
  { price: 3456.78, tickDecimals: 2, contract: 10, step: 0.0001 },
  { price: 2.3456, tickDecimals: 4, contract: 10, step: 0.0001 },
  { price: 0.18765, tickDecimals: 5, contract: 10, step: 0.0001 },
  { price: 0.18765, tickDecimals: 5, contract: 1, step: 1e-8 },
] as const

type CoinmCase = {
  pair: (typeof PAIRS)[number]
  long: boolean
  /** entry fills in contracts, the first is the base order */
  fills: number[]
  tp: number
  targets: number[]
  /** targets already closed */
  done: number
  /** contracts withdrawn by an executed reduce-funds order */
  reduced: number
  sl: boolean
}

class FakeBase {
  math = new MathHelper()
  botId = '000000000000000000000001'
  userId = '000000000000000000000002'
  isLong = true
  futures = true
  coinm = true
  combo = false
  hedge = false
  kucoinSpot = false
  zeroFee = false
  isBitget = false
  tpAr = false
  slAr = false
  scaleAr = false
  botType = 'dca'
  data: any = { exchange: ExchangeEnum.bybitCoinm, flags: [] }
  constructor(..._a: any[]) {}
}

let Helper: any
let TestBot: any
let current: { c: CoinmCase; settings: any; deal?: any; rows: any[] }

const buildTestBot = () => {
  class CoinmTestBot extends Helper {
    errors: string[] = []
    getDeal(id: string) {
      return current.deal && id === DEAL_ID ? { deal: current.deal } : undefined
    }
    getOrdersByStatusAndDealId({ status }: any) {
      const wanted = status ? [status].flat() : undefined
      return current.rows.filter((r) => !wanted || wanted.includes(r.status))
    }
    findBaseOrderByDeal() {
      return current.rows.find((r) => r.typeOrder === 'dealStart')
    }
    async getAggregatedSettings() {
      return current.settings
    }
    async getExchangeInfo() {
      const { pair: p } = current.c
      return {
        pair: 'AAAUSD',
        baseAsset: { minAmount: 0, maxAmount: 0, step: p.step, name: 'AAA' },
        quoteAsset: { minAmount: p.contract, name: 'USD' },
        priceAssetPrecision: p.tickDecimals,
        maxOrders: 500,
      }
    }
    async getUserFee() {
      return { maker: 0.0002, taker: 0.00055 }
    }
    baseAssetPrecision(s: string) {
      return (MainBot.prototype as any).baseAssetPrecision.call(this, s)
    }
    async getUsdRate() {
      return 1
    }
    async profitBase() {
      return true
    }
    currentDealFeeIsThirdAssetOnly() {
      return false
    }
    getOrderId(prefix: string) {
      return prefix
    }
    handleLog() {}
    handleDebug() {}
    handleWarn() {}
    handleErrors(m: string) {
      this.errors.push(m)
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
  }
  return CoinmTestBot as any
}

const draw = (r: Random): CoinmCase => {
  const targets: number[] = []
  let left = 100
  if (r.bool(0.6)) {
    const n = r.int(2, 4)
    for (let i = 0; i < n - 1; i++) {
      const share = r.int(10, left - 10 * (n - 1 - i))
      targets.push(share)
      left -= share
    }
    targets.push(left)
  }
  const size = r.pick([r.int(1, 5), r.int(5, 60), r.int(50, 5000)])
  const fills = Array.from({ length: r.int(1, 6) }, () =>
    Math.max(1, Math.round(size * r.dec(0.5, 2, 2))),
  )
  const held = fills.reduce((a, b) => a + b, 0)
  return {
    pair: r.pick(PAIRS),
    long: r.bool(),
    fills,
    tp: r.dec(0.2, 8, 2),
    targets,
    done: targets.length ? r.int(0, targets.length - 1) : 0,
    reduced: r.bool(0.2) ? Math.floor(held * r.dec(0.1, 0.5, 2)) : 0,
    sl: targets.length > 0 && r.bool(0.3),
  }
}

/** Coins that buy `contracts` at `price`, as the venue reports a fill. */
const coins = (contracts: number, price: number, contract: number) =>
  +((contracts * contract) / price).toFixed(8)

const makeBot = (c: CoinmCase, settings: any, deal?: any, rows: any[] = []) => {
  current = { c, settings, deal, rows }
  const bot: any = new TestBot()
  bot.isLong = c.long
  bot.data.settings = settings
  return bot
}

const baseSettings = (c: CoinmCase) => {
  const ladder = (sign: number) =>
    c.targets.map((amount, i) => ({
      uuid: `tp-${i}`,
      target: `${sign * +(c.tp * (i + 1)).toFixed(2)}`,
      amount: `${amount}`,
    }))
  return {
    useDca: true,
    useTp: true,
    useSl: c.sl,
    useMultiTp: !c.sl && c.targets.length > 0,
    useMultiSl: c.sl,
    multiTp: ladder(1),
    multiSl: ladder(-1),
    tpPerc: `${c.tp}`,
    trailingTp: false,
    dealCloseCondition: 'tp',
    dealCloseConditionSL: 'tp',
    dcaVolumeBaseOn: 'scale',
    scaleDcaType: 'percentage',
    dcaCondition: 'percentage',
    orderSizeType: 'quote',
    strategy: c.long ? 'LONG' : 'SHORT',
    futures: true,
    coinm: true,
    indicators: [],
    indicatorGroups: [],
  }
}

/** Whole contracts an order is worth, and how far off a whole one it is. */
const contractsOf = (o: { qty: number; price: number }, c: CoinmCase) => {
  const exact = (o.qty * o.price) / c.pair.contract
  // One coin lot is all the rounding may cost.
  const lot = (c.pair.step * o.price) / c.pair.contract
  return {
    whole: Math.round(exact),
    off: Math.abs(exact - Math.round(exact)),
    lot,
  }
}

const closeProblems = async (c: CoinmCase): Promise<string[]> => {
  const { price: entryPrice, contract } = c.pair
  const entry = c.fills.reduce((a, b) => a + b, 0)
  const dir = c.long !== c.sl ? 1 : -1
  // What the earlier targets closed, in contracts, at their own prices.
  const closed = c.targets.slice(0, c.done).map((share, i) => ({
    contracts: Math.round((entry * share) / 100),
    price: entryPrice * (1 + (dir * c.tp * (i + 1)) / 100),
  }))
  const held =
    entry - c.reduced - closed.reduce((acc, o) => acc + o.contracts, 0)
  if (held < 1) {
    return []
  }
  const row = (o: any) => ({ dealId: DEAL_ID, status: 'FILLED', ...o })
  const entrySide = c.long ? 'BUY' : 'SELL'
  const rows = [
    ...c.fills.map((n, i) =>
      row({
        typeOrder: i === 0 ? 'dealStart' : 'dealRegular',
        side: entrySide,
        executedQty: `${coins(n, entryPrice, contract)}`,
        origQty: `${coins(n, entryPrice, contract)}`,
        price: `${entryPrice}`,
        clientOrderId: `entry-${i}`,
      }),
    ),
    ...closed.map((o, i) =>
      row({
        typeOrder: 'dealTP',
        side: c.long ? 'SELL' : 'BUY',
        executedQty: `${coins(o.contracts, o.price, contract)}`,
        origQty: `${coins(o.contracts, o.price, contract)}`,
        price: `${o.price}`,
        clientOrderId: `close-${i}`,
        tpSlTarget: `tp-${i}`,
      }),
    ),
  ]
  const size = coins(entry - c.reduced, entryPrice, contract)
  const deal: any = {
    _id: DEAL_ID,
    symbol: { symbol: 'AAAUSD', baseAsset: 'AAA', quoteAsset: 'USD' },
    status: 'open',
    size: size * (c.long ? 1 : -1),
    tpHistory: closed.map((o, i) => ({
      id: `close-${i}`,
      qty: coins(o.contracts, o.price, contract),
      price: o.price,
    })),
    tpSlTargetFilled: closed.map((_, i) => `tp-${i}`),
    reduceFunds: c.reduced
      ? [
          {
            id: 'reduce-0',
            qty: coins(c.reduced, entryPrice, contract),
            price: entryPrice,
          },
        ]
      : [],
    funds: [],
    avgPrice: entryPrice,
    lastPrice: entryPrice,
    initialPrice: entryPrice,
    currentBalances: { base: 0, quote: 0 },
    initialBalances: { base: 0, quote: 0 },
  }
  const bot = makeBot(c, baseSettings(c), deal, rows)
  const orders: any[] =
    (await bot.getTPOrder(
      'AAAUSD',
      entryPrice,
      [],
      entryPrice,
      entryPrice,
      DEAL_ID,
      deal,
      false,
      c.sl,
    )) ?? []
  if (!orders.length) {
    return [`no close order for ${held} contracts (${bot.errors.join('; ')})`]
  }
  const out: string[] = []
  let sum = 0
  orders.forEach((o, i) => {
    const { whole, off, lot } = contractsOf(o, c)
    if (!(o.qty > 0) || !(o.price > 0) || whole < 1) {
      out.push(`close ${i + 1}: ${o.qty} at ${o.price} is not an order`)
    }
    if (off > lot * 1.5 + 1e-6) {
      out.push(`close ${i + 1}: ${o.qty * o.price} is not whole contracts`)
    }
    sum += whole
  })
  if (sum !== held) {
    out.push(`closes ${sum} contracts of the ${held} held`)
  }
  return out
}

type LadderCase = {
  pair: (typeof PAIRS)[number]
  long: boolean
  contracts: number
  count: number
  step: number
  volumeScale: number
}

const ladderProblems = async (l: LadderCase): Promise<string[]> => {
  const c: CoinmCase = {
    pair: l.pair,
    long: l.long,
    fills: [1],
    tp: 1,
    targets: [],
    done: 0,
    reduced: 0,
    sl: false,
  }
  const bot = makeBot(c, {
    ...baseSettings(c),
    orderSize: `${l.contracts}`,
    baseOrderSize: `${l.contracts}`,
    ordersCount: l.count,
    activeOrdersCount: l.count,
    step: `${l.step}`,
    stepScale: '1',
    volumeScale: `${l.volumeScale}`,
  })
  const all: any[] = await bot.createInitialDealOrders(
    'AAAUSD',
    l.pair.price,
    DEAL_ID,
  )
  const out: string[] = bot.errors.map((e: string) => `error raised: ${e}`)
  all
    .filter((o) => o.type === 'dealRegular')
    .forEach((o, i) => {
      const { whole, off, lot } = contractsOf(o, c)
      const want = l.contracts * l.volumeScale ** i
      if (off > lot * 1.5 + 1e-6) {
        out.push(
          `DCA order ${i + 1}: ${o.qty * o.price} is not whole contracts`,
        )
      }
      if (Math.abs(whole - want) > 1.001 + lot) {
        out.push(`DCA order ${i + 1}: ${whole} contracts, want ${want}`)
      }
    })
  return out
}

describe('coin-margined order math rules over generated cases', () => {
  before(function () {
    this.timeout(240000)
    Helper = createRequire(__filename)('../dcaHelper').default(FakeBase as any)
    TestBot = buildTestBot()
  })

  it('DCA orders are whole contracts of the size asked for', async function () {
    this.timeout(0)
    await checkRules<LadderCase>({
      draw: (r) => ({
        pair: r.pick(PAIRS),
        long: r.bool(),
        contracts: r.pick([r.int(1, 10), r.int(5, 500)]),
        count: r.int(1, 15),
        step: r.dec(0.3, 5, 2),
        volumeScale: r.pick([1, 1, r.dec(1, 1.8, 2)]),
      }),
      problems: ladderProblems,
      cases: 2000,
      simpler: {
        pair: [PAIRS[3]],
        long: [true],
        contracts: [1, 10],
        count: [1, 2, 3],
        step: [1],
        volumeScale: [1],
      },
    })
  })

  it('close orders are whole contracts and close what is held', async function () {
    this.timeout(0)
    await checkRules<CoinmCase>({
      draw,
      problems: closeProblems,
      cases: 4000,
      simpler: {
        pair: [PAIRS[3]],
        long: [true],
        fills: [[10], [100], [10, 10]],
        tp: [1],
        targets: [[], [50, 50]],
        done: [0, 1],
        reduced: [0],
        sl: [false],
      } as Simpler<CoinmCase>,
    })
  })
})
