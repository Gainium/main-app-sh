/**
 * Plays a whole DCA deal in the simulated world (`../dealSim.harness.ts`): the
 * real bot opens a deal, then a list of events happens to it, and after each
 * one the deal's books are compared with the exchange's.
 */
import Big from 'big.js'
import createDCABotHelper from '../dcaHelper'
import MainBot from '../main'
import { dcaBotDb } from '../../db/dbInit'
import { Market, Random, Simpler, drawMarket } from '../orderMathRules.harness'
import {
  EXCHANGE_UUID,
  SYMBOL,
  SimBot,
  USER,
  VenueOrder,
  World,
  idOf,
} from '../dealSim.harness'

const Helper: any = createDCABotHelper(MainBot as any)

export type Event =
  /** the price reaches the next resting entry, which fills this share */
  | { do: 'entry'; share: number }
  /** the price reaches the nearest resting close order */
  | { do: 'profit'; share: number }
  | { do: 'drift'; perc: number }
  | { do: 'wait'; sec: number }
  /**
   * The process dies `after` ms into whatever the price move started, the
   * market moves on without it, and a new process loads the bot.
   */
  | {
      do: 'restart'
      after: number
      move?: 'entry' | 'profit'
      share: number
      down: number
      redis: boolean
      /** The price makes the same move again, this many ms before it dies. */
      again?: number
      /**
       * What the engine of before main-app spec `589` left behind: additions booked
       * without their id, and each of them this many times more.
       */
      repeats?: number
      /** Repeats whose entry was lost since: they are in the counts only. */
      lost?: number
      /**
       * The saved deal, but not its Redis copy, has the balances of before
       * this many of the last additions.
       */
      stale?: number
    }
  /** the user stops the bot, leaving the deal, and starts it again */
  | { do: 'stopStart'; down: number; move?: 'entry' | 'profit' }
  /** the user saves the bot's settings */
  | { do: 'save' }
  /** `entry`: another entry of a single position (spec `139`) */
  /** `perc`: asked for as a percentage of the deal, not as an amount */
  | {
      do: 'add'
      share: number
      limit?: number
      entry?: boolean
      perc?: boolean
    }
  /** `stopAfter`: the process dies this many ms after the user asked */
  | {
      do: 'reduce'
      share: number
      limit?: number
      stopAfter?: number
      perc?: boolean
    }
  | { do: 'edit'; patch: Record<string, unknown> }
  /** the exchange cancels a resting order on its own */
  | { do: 'venueCancel'; which: 'entry' | 'close' }
  /** the user closes the deal at market */
  | { do: 'close' }

export type DealCase = {
  market: Market
  futures: boolean
  long: boolean
  fee: number
  /** order value in quote */
  value: number
  count: number
  step: number
  tp: number
  /** spot: the profit is taken in the coin */
  coinProfit?: boolean
  /** take-profit ladder shares in percent; empty for a single target */
  targets: number[]
  sl: number
  terminal?: 'simple' | 'smart'
  events: Event[]
}

export const BOT = idOf(0xb07)

const botSettings = (c: DealCase, long: boolean) => ({
  name: 'whole deal',
  pair: [SYMBOL],
  strategy: long ? 'LONG' : 'SHORT',
  futures: c.futures,
  coinm: false,
  marginType: 'isolated',
  leverage: 1,
  orderSizeType: 'quote',
  orderSize: `${c.value}`,
  baseOrderSize: `${c.value}`,
  startOrderType: 'MARKET',
  startCondition: c.terminal ? 'ASAP' : 'Manual',
  useDca: c.count > 0,
  dcaCondition: 'percentage',
  ordersCount: c.count,
  activeOrdersCount: c.count,
  useSmartOrders: false,
  step: `${c.step}`,
  stepScale: '1',
  volumeScale: '1',
  minimumDeviation: '0',
  useTp: true,
  tpPerc: `${c.tp}`,
  useMultiTp: c.targets.length > 0,
  multiTp: c.targets.map((share, i) => ({
    uuid: `tp${i}`,
    amount: `${share}`,
    target: `${+(c.tp * (1 + i * 0.5)).toFixed(2)}`,
  })),
  useSl: c.sl > 0,
  slPerc: `${-c.sl}`,
  dealCloseCondition: 'tp',
  dealCloseConditionSL: 'tp',
  closeDealType: 'closeByMarket',
  profitCurrency: c.coinProfit ? 'base' : 'quote',
  maxNumberOfOpenDeals: '1',
  indicators: [],
  indicatorGroups: [],
  type: c.terminal ? 'terminal' : 'regular',
  ...(c.terminal ? { terminalDealType: c.terminal } : {}),
})

const botRow = (c: DealCase, id: string, long: boolean, parent?: string) => {
  const pair = () => ({ base: {}, quote: {} })
  return {
    _id: id,
    uuid: id,
    userId: USER,
    exchange: exchangeOf(c),
    exchangeUUID: EXCHANGE_UUID,
    status: 'closed',
    paperContext: false,
    deals: { all: 0, active: 0 },
    workingShift: [],
    usage: {
      current: { base: 0, quote: 0 },
      max: { base: 0, quote: 0 },
    },
    currentBalances: pair(),
    initialBalances: pair(),
    assets: { used: pair(), required: pair() },
    profit: { total: 0, totalUsd: 0 },
    lastPrice: {},
    lastUsdRate: {},
    symbol: {},
    settings: botSettings(c, long),
    ...(parent ? { parentBotId: parent } : {}),
  }
}

const exchangeOf = (c: DealCase) => (c.futures ? 'bybitLinear' : 'binance')

/** One bot of the case, across all the processes that ever ran it. */
class Leg {
  sim!: SimBot
  constructor(
    public id: string,
    public long: boolean,
    private play: Play,
  ) {}

  get bot() {
    return this.sim.bot
  }
  get entrySide() {
    return this.long ? 'BUY' : 'SELL'
  }
  get dealRow() {
    return this.play.w.db.of('dcaDeals').find((d) => d.botId === this.id)
  }
  get dealId(): string {
    return this.dealRow?._id
  }
  get ended() {
    return ['closed', 'canceled'].includes(this.dealRow?.status)
  }
  get rows() {
    return this.play.w.db.of('orders').filter((o) => o.botId === this.id)
  }
  /** What the exchange has of this bot's orders. */
  get venueOrders(): VenueOrder[] {
    const ids = new Set(this.rows.map((o) => o.clientOrderId))
    return [...this.play.w.venue.orders.values()].filter((o) =>
      ids.has(o.clientOrderId),
    )
  }
  /** Orders the bot holds that never got an exchange id. */
  get unsent() {
    return this.sim.bot
      .getOrdersByStatusAndDealId({ defaultStatuses: true })
      .filter((o: any) => `${o.orderId}` === '-1')
  }
  resting(side: 'entry' | 'close') {
    const want = (side === 'entry') === this.long ? 'BUY' : 'SELL'
    const price = this.play.w.venue.price
    return this.venueOrders
      .filter(
        (o) =>
          ['NEW', 'PARTIALLY_FILLED'].includes(o.status) && o.side === want,
      )
      .sort((a, b) => Math.abs(a.price - price) - Math.abs(b.price - price))
  }
  /** Asked to close, by an order that can rest. */
  closing = false
  /** The last percentage add or reduce: held before, moved, deal over after. */
  asked?: { held: number; moved: number; ended: boolean }
  /** Not sold yet of the reduces asked for. */
  get reducing() {
    const reduces = new Set(
      this.rows.filter((o) => o.reduceFundsId).map((o) => o.clientOrderId),
    )
    return this.resting('close')
      .filter((o) => reduces.has(o.clientOrderId))
      .reduce((a, o) => a.plus(o.origQty).minus(o.executed), new Big(0))
  }
  /** Position by the exchange's record of this bot's fills. */
  get held() {
    return this.venueOrders.reduce(
      (a, o) =>
        o.side === this.entrySide ? a.plus(o.executed) : a.minus(o.executed),
      new Big(0),
    )
  }

  async boot(serviceRestart: boolean) {
    const { w, c } = this.play
    this.sim = w.spawn(
      () => new Helper(this.id, exchangeOf(c), true, serviceRestart),
    )
    const { bot } = this.sim
    const status = w.db.of('dcaBots').find((b) => b._id === this.id)?.status
    await w.finish(
      this.sim.run(() => bot.start(false, false, status)),
      'start',
    )
  }
}

export class Play {
  w: World
  legs: Leg[]

  constructor(
    public c: DealCase,
    private hedge = false,
  ) {
    this.w = new World({
      symbol: SYMBOL,
      exchange: exchangeOf(c),
      futures: c.futures,
      hedge,
      fee: c.fee,
      market: c.market,
      base: c.futures || c.long ? 0 : 1e12,
      quote: 1e9,
    })
    this.legs = hedge
      ? [new Leg(idOf(0xb1), true, this), new Leg(idOf(0xb2), false, this)]
      : [new Leg(BOT, c.long, this)]
  }

  /** Let the bot work: prices keep coming and its timers run. */
  private async settle(sec = 12) {
    for (let t = 0; t < sec; t += 2) {
      this.tick()
      await this.w.pass(2000)
    }
  }

  /** Works until the books are in order; the problems left after 2 minutes. */
  private async settled() {
    await this.settle()
    for (let i = 0; i < 9 && this.problems().length; i++) await this.settle()
    // An order written down and never sent: the engine waits five minutes
    // before it believes the exchange about a take profit, and asks about a
    // DCA order again on its next start.
    for (const leg of this.legs) {
      if (!leg.sim.proc.alive || !leg.unsent.length) continue
      await this.settle(330)
      if (leg.unsent.length) {
        await this.restart(leg, 0)
        await this.settle()
      }
    }
    return this.problems()
  }

  private tick() {
    const { venue } = this.w
    for (const { sim } of this.legs) {
      if (sim?.proc.alive) {
        sim.run(
          () =>
            void sim.bot.priceUpdateCallback(sim.bot.botId, {
              symbol: SYMBOL,
              price: venue.price,
              time: Date.now(),
              eventTime: Date.now(),
            }),
        )
      }
    }
  }

  private moveTo(leg: Leg, target: 'entry' | 'profit', share: number) {
    const next = leg.resting(target === 'entry' ? 'entry' : 'close')[0]
    if (next) this.w.venue.move(next.price, share)
    return !!next
  }

  private async restart(leg: Leg, down: number, move?: () => void) {
    leg.sim.kill()
    move?.()
    await this.w.pass(down * 1000)
    await leg.boot(true)
  }

  /** Turns the saved deal, and its Redis copy, into one an old engine left. */
  private ageBooks(leg: Leg, repeats: number, lost = 0) {
    const entries = new Set(
      leg.rows.filter((o) => o.positionEntry).map((o) => o.addFundsId),
    )
    const age = (deal: any) => {
      const funds: any[] = deal.funds ?? []
      const extra = funds.length * repeats + lost
      const joined = funds.filter((f) => entries.has(f.id)).length
      const plain = funds.map(({ id: _, ...f }) => f)
      deal.funds = Array.from({ length: repeats + 1 }, () => plain).flat()
      deal.levels.complete += extra
      deal.levels.all += extra
      if (joined) deal.positionEntries += joined * repeats + lost
    }
    age(leg.dealRow)
    const saved = this.w.redis.hashes.get(leg.id)
    const deals = JSON.parse(saved?.get('deals') ?? '[]')
    for (const d of deals) age(d.deal)
    saved?.set('deals', JSON.stringify(deals))
  }

  /** Takes the last additions out of the saved balances. */
  private staleBalances(leg: Leg, additions: number) {
    const deal = leg.dealRow!
    const last = leg.rows
      .filter((o) => o.addFundsId && o.status === 'FILLED')
      .slice(-additions)
    for (const o of last) {
      const qty = +o.executedQty * (o.side === 'BUY' ? 1 : -1)
      const { base, quote } = deal.currentBalances
      deal.currentBalances = { base: base - qty, quote: quote + qty * +o.price }
    }
  }

  /** What a restart that no fill came with must leave as it was. */
  private books(leg: Leg) {
    const { funds, levels, usage, size, positionEntries } = leg.dealRow!
    const { initialBalances: initial, currentBalances: current } = leg.dealRow!
    const near = (n: number) => +(+n).toFixed(6)
    return {
      filled: `${leg.venueOrders.map((o) => o.executed)}`,
      funds: (funds ?? [])
        .map((f: any) => `${near(f.qty)}@${near(f.price)}`)
        .join(' '),
      levels: `${levels.complete}/${levels.all}`,
      maxUsage: `${near(usage.max.base)}/${near(usage.max.quote)}`,
      usage: `${near(usage.current.base)}/${near(usage.current.quote)}`,
      size: `${near(size)}`,
      moved: `${near(current.base - initial.base)}/${near(current.quote - initial.quote)}`,
      positionEntries: `${positionEntries ?? 1}`,
      resting: [...leg.resting('entry'), ...leg.resting('close')]
        .map((o) => `${o.side} ${near(o.origQty)}@${near(o.price)}`)
        .sort()
        .join(' '),
    }
  }

  private async apply(leg: Leg, e: Event) {
    const { w } = this
    const { venue } = w
    const { market: m } = this.c
    const { bot, run } = leg.sim
    const call = (what: string, fn: () => Promise<any>) =>
      w.finish(run(fn), what)
    const size = (share: number, of: Big) =>
      of.times(share).div(m.step).round(0, 0).times(m.step).toFixed()
    switch (e.do) {
      case 'entry':
      case 'profit':
        this.moveTo(leg, e.do, e.share)
        break
      case 'drift':
        venue.move(
          Math.max(
            +(venue.price * (1 + e.perc / 100)).toFixed(m.tickDecimals),
            +`1e-${m.tickDecimals}`,
          ),
        )
        break
      case 'wait':
        await this.settle(e.sec)
        break
      case 'restart': {
        if (e.move) {
          this.moveTo(leg, e.move, e.share)
          this.tick()
        }
        await w.pass(e.after)
        if (e.move && e.again !== undefined) {
          this.moveTo(leg, e.move, 1)
          this.tick()
          await w.pass(e.again)
        }
        if (!e.redis) {
          w.redis.hashes.clear()
          w.redis.values.clear()
        }
        await this.restart(leg, e.down, () => {
          if (e.repeats !== undefined) this.ageBooks(leg, e.repeats, e.lost)
          if (e.stale) this.staleBalances(leg, e.stale)
        })
        break
      }
      case 'stopStart':
        await call('stop', () => bot.stop('leave'))
        await w.pass(100)
        leg.sim.kill()
        if (e.move) this.moveTo(leg, e.move, 1)
        await w.pass(e.down * 1000)
        await leg.boot(false)
        break
      case 'save':
        await call('settings save', () => bot.reloadBot(leg.id, false, true))
        break
      case 'add':
      case 'reduce': {
        const adds = e.do === 'add'
        const away = adds === leg.long ? -1 : 1
        const limit = e.limit
          ? +(venue.price * (1 + (away * e.limit) / 100)).toFixed(
              m.tickDecimals,
            )
          : undefined
        // A reduce that takes all that is left closes the deal.
        if (
          !adds &&
          leg.held
            .minus(size(e.share, leg.held))
            .minus(leg.reducing)
            // or leaves less than an order
            .lt(Math.max(m.minQty, m.minNotional / venue.price, m.step) * 1.01)
        ) {
          leg.closing = true
        }
        const ask = () =>
          bot[adds ? 'addDealFunds' : 'reduceDealFunds'](leg.id, leg.dealId, {
            qty: e.perc
              ? `${+(e.share * 100).toFixed(4)}`
              : size(e.share, leg.held),
            asset: 'base',
            type: e.perc ? 'perc' : 'fixed',
            useLimitPrice: !!limit,
            ...(e.do === 'add' && e.entry ? { positionEntry: true } : {}),
            ...(limit ? { limitPrice: `${limit}` } : {}),
          })
        if (e.do === 'reduce' && e.stopAfter !== undefined) {
          // Nobody waits for the answer of a process that dies.
          void run(ask)
          await w.pass(e.stopAfter)
          await this.restart(leg, 60)
        } else {
          await call(`${e.do} funds`, ask)
        }
        break
      }
      case 'edit':
        await call('deal edit', () =>
          bot.updateDealSettings(leg.dealId, { ...e.patch }),
        )
        break
      case 'venueCancel': {
        const o = leg.resting(e.which)[0]
        if (o) venue.cancelByVenue(o)
        break
      }
      case 'close':
        await call('close', () =>
          bot.closeDealById(
            leg.id,
            leg.dealId,
            'closeByMarket',
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            'manual',
          ),
        )
        break
    }
  }

  async open() {
    for (const leg of this.legs) {
      this.w.db.insert(
        (dcaBotDb as any).model,
        botRow(this.c, leg.id, leg.long, this.hedge ? idOf(0xb0) : undefined),
      )
    }
    for (const leg of this.legs) {
      await leg.boot(false)
      if (!this.c.terminal) {
        leg.sim.run(
          () =>
            void leg.bot.openNewDeal(
              leg.id,
              SYMBOL,
              true,
              false,
              0,
              undefined,
              'manual',
            ),
        )
      }
    }
    await this.settle(14)
  }

  /** Plays every event; the problems of the first step that broke a rule. */
  async run(): Promise<string[]> {
    const { w } = this
    try {
      await this.open()
      const opened = this.legs.filter((l) => l.dealRow?.status !== 'open')
      if (opened.length) {
        return [`the deal did not open (${opened[0].dealRow?.status})`]
      }
      let out = this.problems()
      if (out.length) return out.map((p) => `after opening: ${p}`)
      for (const [i, e] of this.c.events.entries()) {
        const leg = this.legs[i % this.legs.length]
        if (leg.ended) continue
        w.log.push(`=== ${i + 1} ${JSON.stringify(e)} at ${w.venue.price}`)
        const before = e.do === 'restart' ? this.books(leg) : undefined
        const held = leg.held
        try {
          await this.apply(leg, e)
          out = await this.settled()
          if ((e.do === 'add' || e.do === 'reduce') && e.perc) {
            leg.asked = {
              held: +held,
              moved: +leg.held.minus(held).abs(),
              ended: leg.ended,
            }
          }
        } catch (err) {
          return [`event ${i + 1} ${e.do}: ${(err as Error).message}`]
        }
        const now = before && !leg.ended ? this.books(leg) : undefined
        if (now && before && now.filled === before.filled) {
          for (const k of Object.keys(now) as (keyof typeof now)[]) {
            if (now[k] !== before[k]) {
              out.push(`the restart turned ${k} ${before[k]} into ${now[k]}`)
            }
          }
        }
        if (out.length) return out.map((p) => `event ${i + 1} ${e.do}: ${p}`)
      }
      for (const leg of this.legs) {
        if (leg.ended) continue
        w.log.push('=== final close')
        await this.apply(leg, { do: 'close' })
        await this.settle(30)
        if (!leg.ended) {
          return [`final close: the deal is still ${leg.dealRow?.status}`]
        }
      }
      return this.problems().map((p) => `final close: ${p}`)
    } finally {
      if (process.env.DEAL_LOG) {
        console.log(w.log.join('\n'))
        for (const x of w.venue.orders.values()) {
          console.log(
            `${x.clientOrderId} ${x.type} ${x.side} ${x.origQty}@${x.price} ${x.status} ${x.executed}`,
          )
        }
        console.log(
          JSON.stringify(
            this.legs.map((l) => l.dealRow),
            null,
            1,
          ),
        )
      }
      this.legs.forEach((l) => l.sim?.kill())
      w.close()
    }
  }

  problems(): string[] {
    const { venue } = this.w
    const out: string[] = this.w.lost.map((e) => `uncaught error: ${e}`)
    const known = new Set(this.w.db.of('orders').map((o) => o.clientOrderId))
    for (const o of venue.orders.values()) {
      if (!known.has(o.clientOrderId)) {
        out.push(
          `the exchange has an order with no record: ${o.side} ${o.origQty}`,
        )
      }
    }
    for (const leg of this.legs) out.push(...this.legProblems(leg))
    return out
  }

  private legProblems(leg: Leg): string[] {
    const out: string[] = []
    const { market: m } = this.c
    const rows = new Map(leg.rows.map((o) => [o.clientOrderId, o]))
    for (const o of leg.venueOrders) {
      const row = rows.get(o.clientOrderId)
      // More fills of an order already known as part filled are picked up when
      // it completes or is cancelled.
      if (
        o.executed.gt(0) &&
        !o.executed.eq(row?.executedQty || 0) &&
        !(o.status === 'PARTIALLY_FILLED' && row?.status === o.status)
      ) {
        out.push(
          `${row?.typeOrder} order filled ${o.executed} but its record says ${row?.executedQty} (${row?.status})`,
        )
      }
    }
    const resting = [...leg.resting('entry'), ...leg.resting('close')]
    const { bot } = leg
    const live: any[] = bot.getOrdersByStatusAndDealId({
      defaultStatuses: true,
    })
    for (const o of resting) {
      if (!live.some((x) => x.clientOrderId === o.clientOrderId)) {
        out.push(
          `${rows.get(o.clientOrderId)?.typeOrder} order ${o.side} rests on the exchange but the bot does not hold it`,
        )
      }
    }
    for (const x of live) {
      if (!resting.some((o) => o.clientOrderId === x.clientOrderId)) {
        out.push(
          `the bot holds a ${x.typeOrder} order ${x.status} the exchange does not have`,
        )
      }
    }
    const held = leg.held
    const deal = leg.dealRow
    if (!deal) return ['the deal is gone']
    if (leg.ended) {
      if (resting.length)
        out.push(`the closed deal left ${resting.length} resting orders`)
      // what a fee can leave behind, plus less than one order
      const entries = leg.venueOrders
        .filter((o) => o.side === leg.entrySide)
        .reduce((a, o) => a.plus(o.executed), new Big(0))
      const dust = entries
        .times(this.c.fee * 2)
        .plus(m.step * (1 + this.c.targets.length))
        .plus(Math.max(m.minQty, m.minNotional / venue(this).price))
      if (held.gt(dust) || held.lt(+dust * -1)) {
        out.push(`the closed deal left ${held} of ${entries} open`)
      }
      return out
    }
    // every addition that ended filled is booked, and booked once
    const added = leg.rows.filter(
      (o) =>
        o.typeOrder === 'dealRegular' &&
        o.addFundsId &&
        +o.executedQty > 0 &&
        ['FILLED', 'CANCELED'].includes(o.status),
    ).length
    const booked = (deal.funds ?? []).length
    if (booked !== added) {
      out.push(`${added} additions filled, ${booked} booked as added funds`)
    }
    // the ladder
    const entries = leg
      .resting('entry')
      .filter((o) => !rows.get(o.clientOrderId)?.addFundsId)
    const prices = entries.map((o) => o.price)
    if (new Set(prices).size !== prices.length) {
      out.push(`two DCA orders rest at one price: ${prices}`)
    }
    const filledLevels = leg.rows.filter(
      (o) =>
        o.typeOrder === 'dealRegular' &&
        !o.addFundsId &&
        +o.executedQty > 0 &&
        !entries.some((x) => x.clientOrderId === o.clientOrderId),
    ).length
    // levels an edit put on the wrong side of the market are not bought
    const missed = (deal.missedLevels ?? []).length
    const count = deal.settings.useDca ? +deal.settings.ordersCount : 0
    const used = entries.length + filledLevels
    // the first take-profit target that fills ends the ladder
    const targetHit = leg.rows.some((o) => o.tpSlTarget && +o.executedQty > 0)
    if (!targetHit && !leg.closing && (used > count || used + missed < count)) {
      out.push(
        `${entries.length} DCA orders rest and ${filledLevels} filled, ${count} configured`,
      )
    }
    // the close orders
    const closes = leg
      .resting('close')
      .reduce((a, o) => a.plus(o.origQty).minus(o.executed), new Big(0))
    // Fees, and the rounding of each target, scale with all that was bought.
    const bought = leg.venueOrders
      .filter((o) => o.side === leg.entrySide)
      .reduce((a, o) => a.plus(o.executed), new Big(0))
    // Profit taken in the coin stays unsold, or is bought on top.
    const inCoin = this.c.coinProfit ? (this.c.tp * 2) / 100 : 0
    const loose = bought
      .times(this.c.futures ? 0 : this.c.fee * 2 + inCoin)
      .plus(m.step * (2 + this.c.targets.length))
    // a spot buyer pays the fee in the coin, so a short buys back a bit more
    const feeIn = !this.c.futures && !leg.long
    // A futures target below the venue minimum is sent at the minimum: the
    // order is reduce-only, so the venue cuts it to the position.
    const raised =
      this.c.futures &&
      leg
        .resting('close')
        .some(
          (o) =>
            rows.get(o.clientOrderId)?.tpSlTarget && +o.origQty === m.minQty,
        )
    const most = feeIn
      ? held.plus(loose)
      : raised
        ? held.plus(m.minQty).minus(m.step)
        : held
    if (closes.gt(most)) out.push(`close orders for ${closes} on ${held} held`)
    // the take profit takes in a DCA order once that order is complete
    const partial = leg
      .resting('entry')
      .reduce((a, o) => a.plus(o.executed), new Big(0))
    // less than one order can not rest
    const counted = held.minus(partial)
    const small =
      counted.lt(m.minQty) ||
      counted.times(venue(this).price).lt(m.minNotional * 1.1)
    const slack = small ? held : loose.plus(partial)
    // A take profit is enlarged to take in what is left. A reduce keeps the
    // size the user asked for, so beside reduces alone the rest needs an order
    // of its own, and can not have one below the minimum (spec 479).
    const working = leg.resting('close')
    const rest = counted.minus(closes)
    const unplaceable =
      working.length > 0 &&
      working.every((o) => rows.get(o.clientOrderId)?.reduceFundsId) &&
      (rest.lt(m.minQty) || rest.times(venue(this).price).lt(m.minNotional))
    if (held.minus(closes).gt(slack) && !unplaceable) {
      out.push(`close orders cover ${closes} of ${held} held`)
    }
    return out
  }
}

const venue = (p: Play) => p.w.venue

export const playDeal = (c: DealCase, hedge = false) => new Play(c, hedge).run()

const drawEvent = (r: Random, c: Omit<DealCase, 'events'>): Event => {
  const share = () => r.pick([1, 1, 1, 0.3, 0.6])
  const limit = () => r.pick([undefined, undefined, 0.4, 2])
  const moved = () => r.pick([undefined, 'entry', 'entry', 'profit'] as const)
  return r.pick<() => Event>([
    () => ({ do: 'entry', share: share() }),
    () => ({ do: 'entry', share: share() }),
    () => ({ do: 'entry', share: share() }),
    () => ({ do: 'profit', share: r.pick([1, 0.3, 0.6]) }),
    () => ({ do: 'drift', perc: +((r.next() - 0.5) * 4 * c.step).toFixed(2) }),
    () => ({ do: 'wait', sec: r.int(2, 120) }),
    () => ({
      do: 'restart',
      after: r.int(0, 60),
      move: moved(),
      share: share(),
      down: r.int(5, 120),
      redis: r.bool(0.7),
    }),
    () => ({
      do: 'restart',
      after: r.pick([0, 500, 3000]),
      move: moved(),
      share: share(),
      down: r.int(5, 120),
      redis: r.bool(0.7),
    }),
    () => ({ do: 'stopStart', down: r.int(5, 120), move: moved() }),
    () => ({ do: 'save' }),
    () => ({ do: 'add', share: r.pick([0.3, 1]), limit: limit() }),
    () => ({ do: 'reduce', share: r.pick([0.3, 0.5]), limit: limit() }),
    () => ({
      do: 'edit',
      patch: r.pick<Record<string, unknown>>([
        { tpPerc: `${+(c.tp * 1.5).toFixed(2)}` },
        { step: `${+(c.step * 1.3).toFixed(2)}` },
        {
          ordersCount: c.count + 2,
          activeOrdersCount: c.count + 2,
        },
      ]),
    }),
    () => ({ do: 'venueCancel', which: r.pick(['entry', 'close'] as const) }),
  ])()
}

/** A hedge plays a long and a short leg on one futures account. */
export const drawDeal = (r: Random, hedge = false): DealCase => {
  const futures = r.bool(0.4) || hedge
  const market = drawMarket(r, futures)
  const floor = Math.max(
    market.minNotional,
    market.minQty * market.price,
    market.step * market.price * 4,
  )
  const c = {
    market,
    futures,
    long: r.bool(0.65),
    fee: r.pick([0, 0.0004, 0.001, 0.001]),
    value: +(floor * r.pick([8, 20, 100])).toFixed(2),
    count: r.pick([0, 1, 2, 3, 5]),
    step: r.pick([0.6, 1, 2, 4]),
    tp: r.pick([0.8, 1.5, 3]),
    targets: r.pick([[], [], [], [50, 50], [30, 30, 40]]),
    // further than the ladder can reach: levels past the stop are not placed
    sl: r.pick([0, 0, 45]),
  }
  const events = Array.from({ length: r.int(1, 8) }, () => drawEvent(r, c))
  // A "simple" terminal deal only buys and stops: nothing to play out.
  const terminal = r.bool(0.25) && !hedge
  return { ...c, events, ...(terminal ? { terminal: 'smart' } : {}) }
}

/** A plain market, deal and event list, tried when a case fails. */
export const simplerDeal: Simpler<DealCase> = {
  market: [
    { tickDecimals: 2, step: 0.001, minQty: 0.001, minNotional: 5, price: 100 },
  ],
  value: [100],
  futures: [false],
  long: [true],
  fee: [0, 0.001],
  count: [0, 1, 2, 3],
  step: [2],
  tp: [1.5],
  targets: [[]],
  sl: [0],
}

export const smallerDeals = (c: DealCase): DealCase[] =>
  c.events.map((_, i) => ({
    ...c,
    events: c.events.filter((_e, j) => j !== i),
  }))
