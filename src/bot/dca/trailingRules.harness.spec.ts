process.env.NODE_ENV = 'testing'

/**
 * Rules for everything that trails, checked over generated price paths:
 * the trailing take profit and stop loss of a deal (the REAL `checkTrailing`),
 * the trailing orders of the execution block, and the combo profit trail with
 * the take-profit equation it stands on.
 *
 * How cases are drawn and searched wider: `../orderMathRules.harness.ts`.
 */
import { describe, it, before } from 'mocha'
import { createRequire } from 'module'
import {
  CloseConditionEnum,
  DCADealStatusEnum,
  ExchangeEnum,
  TrailingModeEnum,
} from '../../../types'
import { MathHelper } from '../../utils/math'
import { Random, checkRules } from '../orderMathRules.harness'
import { startTrail, stepComboPnlTrail, stepTrail } from './trailing'
import {
  ComboTpSolveInput,
  comboPercentAtPrice,
  comboPriceForTarget,
} from '../combo/tpSolve'

const BOT_ID = '000000000000000000000001'
const DEAL_ID = 'trailing-rules-deal'
const near = (a: number, b: number, rel = 1e-9) =>
  Math.abs(a - b) <= rel * Math.max(1e-12, Math.abs(a), Math.abs(b))

/** A walk around 100, with the odd jump. */
const drawPath = (r: Random): number[] => {
  const path = [100]
  const size = r.pick([0.2, 1, 3])
  for (let i = r.int(3, 40); i > 0; i--) {
    const move = r.dec(-size, size, 3) * (r.bool(0.1) ? 5 : 1)
    path.push(+(path[path.length - 1] * (1 + move / 100)).toFixed(4))
  }
  return path
}

type DealTrailCase = {
  long: boolean
  path: number[]
  tp: boolean
  /** arming distance from the average, percent */
  arm: number
  tpTrail: number
  sl: boolean
  slTrail: number
  /** best price left over from before, percent off the average */
  oldBest: number
}

let Helper: any
let TrailBot: any
let current: { c: DealTrailCase; price: number }

const buildTrailBot = () => {
  class Bot extends Helper {
    allowedMethods = new Set(['checkTrailing'])
    full: any
    dealsForTrailing = new Map()
    getDeal() {
      return this.full
    }
    getLastStreamData() {
      return { price: current.price }
    }
    async getAggregatedSettings() {
      const { c } = current
      return {
        useTp: c.tp,
        useSl: c.sl,
        trailingTp: c.tp,
        trailingSl: c.sl,
        trailingTpPerc: `${c.tpTrail}`,
        slPerc: `${-c.slTrail}`,
        dealCloseCondition: CloseConditionEnum.tp,
        dealCloseConditionSL: CloseConditionEnum.tp,
      }
    }
    async trailingGuardMode() {
      return 'shadow'
    }
    /** Copy-on-write, like the real `saveDeal`. */
    async saveDeal(d: any, fields?: Record<string, unknown>) {
      this.full = { ...d, deal: { ...this.full.deal, ...fields } }
    }
    async triggerTrailing() {}
    lags: string[] = []
    handleWarn(m: string) {
      this.lags.push(m)
    }
    handleLog() {}
    handleDebug() {}
    handleErrors() {}
  }
  return Bot as any
}

const dealTrailProblems = async (c: DealTrailCase): Promise<string[]> => {
  current = { c, price: 0 }
  const up = c.long ? 1 : -1
  const line = 100 * (1 + (up * c.arm) / 100)
  const bot: any = new TrailBot()
  bot.isLong = c.long
  bot.full = {
    closeBySl: false,
    notCheckSl: false,
    deal: {
      _id: DEAL_ID,
      symbol: { symbol: 'AAAUSDT' },
      status: DCADealStatusEnum.open,
      trailingLevel: 0,
      bestPrice: c.oldBest ? 100 * (1 + c.oldBest / 100) : 0,
      avgPrice: 100,
      settings: {},
    },
  }
  bot.dealsForTrailing.set(DEAL_ID, {
    trailingTp: c.tp,
    skipTp: !c.tp,
    trailingSl: c.sl,
    skipSl: !c.sl,
    trailingTpPrice: c.tp ? line : undefined,
  })
  const out: string[] = []
  let armed = false
  let best = NaN
  for (const [i, price] of c.path.entries()) {
    const at = `price ${i + 1} (${price})`
    const before = bot.full.deal.trailingMode
    const levelBefore = bot.full.deal.trailingLevel
    current.price = price
    await bot.checkTrailing(BOT_ID, 'AAAUSDT')
    const { trailingMode: mode, trailingLevel: level } = bot.full.deal
    if (c.tp && !armed && up * (price - line) >= 0) {
      armed = true
      best = price
    } else if (armed) {
      best = c.long ? Math.max(best, price) : Math.min(best, price)
    }
    const wantMode = armed
      ? TrailingModeEnum.ttp
      : c.sl
        ? TrailingModeEnum.tsl
        : undefined
    if (mode !== wantMode) {
      out.push(`${at}: mode ${mode}, want ${wantMode}`)
    }
    if (armed && !near(level, best * (1 - (up * c.tpTrail) / 100))) {
      out.push(`${at}: closes at ${level}, the best since arming was ${best}`)
    }
    if (before === mode && mode && up * (level - levelBefore) < -1e-9) {
      out.push(`${at}: level went back from ${levelBefore} to ${level}`)
    }
    if (mode === TrailingModeEnum.tsl) {
      const loosest = price * (1 - (up * c.slTrail) / 100)
      if (up * (level - loosest) < -1e-9) {
        out.push(`${at}: stop at ${level} is over ${c.slTrail}% away`)
      }
    }
    if (out.length) {
      return out
    }
  }
  return out
}

type OrderTrailCase = {
  buy: boolean
  d: number
  path: number[]
  expireAfter: number
}

const orderTrailProblems = (c: OrderTrailCase): string[] => {
  const side = c.buy ? 'buy' : 'sell'
  const toward = c.buy ? 1 : -1
  let state = startTrail({
    side,
    d: c.d,
    price: c.path[0],
    now: 0,
    expireMs: c.expireAfter,
  })
  const seen = [c.path[0]]
  for (let now = 1; now < c.path.length; now++) {
    const price = c.path[now]
    const step = stepTrail(state, { side, d: c.d, price, now })
    const late = c.expireAfter > 0 && now >= c.expireAfter
    if (step.expired !== late) {
      return [`step ${now}: expired ${step.expired}, want ${late}`]
    }
    if (late) {
      return step.fired ? [`step ${now}: fires after its time ran out`] : []
    }
    seen.push(price)
    const best = c.buy ? Math.min(...seen) : Math.max(...seen)
    const trigger = best * (1 + (toward * c.d) / 100)
    if (!near(step.state.best, best) || !near(step.state.trigger, trigger)) {
      return [`step ${now}: trigger ${step.state.trigger}, want ${trigger}`]
    }
    const fires = toward * (price - step.state.trigger) >= 0
    if (step.fired !== fires) {
      return [`step ${now}: fired ${step.fired} at ${price}, want ${fires}`]
    }
    if (fires) {
      return []
    }
    state = step.state
  }
  return []
}

type PnlTrailCase = { tp: number; d: number; path: number[] }

const pnlTrailProblems = (c: PnlTrailCase): string[] => {
  let state: ReturnType<typeof stepComboPnlTrail>['state'] = null
  let reached = false
  for (const [i, price] of c.path.entries()) {
    const pnl = price - 100
    const last = state
    const step = stepComboPnlTrail(state, { pnl, tpPerc: c.tp, d: c.d })
    const at = `update ${i + 1} (${pnl}%)`
    if (step.fired) {
      if (!last || !reached) {
        return [`${at}: closes before the take profit was reached`]
      }
      if (pnl > last.peak - c.d + 1e-9 || last.peak <= c.d) {
        return [`${at}: closes ${last.peak - pnl} from the peak`]
      }
      return []
    }
    if (last && last.peak > c.d && pnl <= last.peak - c.d) {
      return [`${at}: did not close, peak ${last.peak}`]
    }
    if (step.armed && pnl < c.tp) {
      return [`${at}: armed under the take profit`]
    }
    reached = step.state !== null
    if (last && step.state && step.state.fireAt < last.fireAt) {
      return [`${at}: level went back`]
    }
    state = step.state
  }
  return []
}

type SolveCase = {
  long: boolean
  profitBase: boolean
  /** open position in base and its average price */
  qty: number
  avg: number
  /** booked grid profit, funding and fees, percent of the position */
  profit: number
  funding: number
  paid: number
  fee: number
  targets: number[]
}

const solveProblems = (c: SolveCase): string[] => {
  const value = c.qty * c.avg
  const unit = (c.profitBase ? c.qty : value) / 100
  const profit = c.profit * unit
  const held = c.profitBase ? c.qty + (c.long ? profit : -profit) : c.qty
  const i: ComboTpSolveInput = {
    isLong: c.long,
    profitBase: c.profitBase,
    initialBalances: c.long
      ? { base: 0, quote: value * 2 }
      : { base: c.qty * 2, quote: 0 },
    currentBalances: c.long
      ? { base: held, quote: value + (c.profitBase ? 0 : profit) }
      : { base: c.qty * 2 - held, quote: value + (c.profitBase ? 0 : profit) },
    profit,
    funding: c.funding * unit,
    fullFee: c.paid * unit,
    fee: c.fee,
    denominator: unit * 100,
  }
  /** What closing at `price` leaves, worked out from the position alone. */
  const real = (price: number) => {
    const dir = c.long ? 1 : -1
    const open = c.profitBase
      ? dir * (c.qty - value / price)
      : dir * c.qty * (price - c.avg)
    const exit = (c.profitBase ? held : c.qty * price) * c.fee
    return (profit + i.funding - i.fullFee + open - exit) / i.denominator
  }
  const out: string[] = []
  let last: number | undefined
  for (const target of c.targets) {
    const price = comboPriceForTarget(i, target / 100)
    // A target no price can reach gives no level.
    if (price === null || !(price > 0) || !Number.isFinite(price)) {
      continue
    }
    if (Math.abs(comboPercentAtPrice(i, price) - target / 100) > 1e-6) {
      out.push(`${target}%: the level ${price} does not read back as it`)
    }
    if (Math.abs(real(price) - target / 100) > 1e-6) {
      out.push(`${target}%: closing at ${price} makes ${real(price) * 100}%`)
    }
    if (last !== undefined && (c.long ? price <= last : price >= last)) {
      out.push(`${target}%: ${price} is not beyond ${last}`)
    }
    last = price
  }
  return out
}

describe('trailing and combo take profit rules over generated cases', () => {
  before(function () {
    this.timeout(240000)
    Helper = createRequire(__filename)('../dcaHelper').default(
      class {
        math = new MathHelper()
        botId = BOT_ID
        userId = '000000000000000000000002'
        futures = false
        coinm = false
        combo = false
        botType = 'dca'
        data: any = {
          settings: {},
          status: 'open',
          exchange: ExchangeEnum.binance,
          flags: [],
        }
        constructor(..._a: any[]) {}
      } as any,
    )
    TrailBot = buildTrailBot()
  })

  it('a deal trail arms on its line, follows the best price, never goes back', async function () {
    this.timeout(0)
    await checkRules<DealTrailCase>({
      draw: (r) => {
        const tp = r.bool(0.8)
        return {
          long: r.bool(),
          path: drawPath(r),
          tp,
          arm: r.dec(0.2, 5, 2),
          tpTrail: r.dec(0.1, 3, 2),
          sl: !tp || r.bool(0.4),
          slTrail: r.dec(0.2, 8, 2),
          oldBest: r.pick([0, r.dec(-10, 10, 2)]),
        }
      },
      problems: dealTrailProblems,
      cases: 4000,
      simpler: { long: [true], sl: [false], oldBest: [0] },
    })
  })

  it('a trailing order fires once price turns back by its distance', async function () {
    this.timeout(0)
    await checkRules<OrderTrailCase>({
      draw: (r) => ({
        buy: r.bool(),
        d: r.dec(0.1, 5, 2),
        path: drawPath(r),
        expireAfter: r.pick([0, 0, r.int(1, 30)]),
      }),
      problems: async (c) => orderTrailProblems(c),
      cases: 20000,
      simpler: { buy: [true], expireAfter: [0] },
    })
  })

  it('a combo profit trail closes only after its target, its distance off the peak', async function () {
    this.timeout(0)
    await checkRules<PnlTrailCase>({
      draw: (r) => ({
        tp: r.dec(0.2, 4, 2),
        d: r.dec(0.1, 4, 2),
        path: drawPath(r),
      }),
      problems: async (c) => pnlTrailProblems(c),
      cases: 20000,
      simpler: { tp: [1], d: [0.5] },
    })
  })

  it('a combo take profit and stop loss level makes the percent it was set to', async function () {
    this.timeout(0)
    await checkRules<SolveCase>({
      draw: (r) => ({
        long: r.bool(),
        profitBase: r.bool(),
        qty: r.pick([r.dec(0.001, 1, 4), r.dec(1, 5000, 1)]),
        avg: r.pick([r.dec(0.01, 2, 4), r.dec(10, 90000, 1)]),
        profit: r.dec(0, 5, 2),
        funding: r.dec(-3, 3, 2),
        paid: r.dec(0, 2, 2),
        fee: r.pick([0, 0.0002, 0.001, 0.0026]),
        targets: [r.dec(-30, -5, 1), r.dec(-4, -0.1, 1), 0, 1.5, 8, 25],
      }),
      problems: async (c) => solveProblems(c),
      cases: 20000,
      simpler: {
        long: [true],
        profitBase: [false],
        profit: [0],
        funding: [0],
        paid: [0],
        fee: [0],
      },
    })
  })
})
