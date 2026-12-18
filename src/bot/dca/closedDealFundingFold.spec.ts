process.env.NODE_ENV = 'testing'

/**
 * Spec `441` — a closed deal's profit folds the funding committed in Mongo,
 * whatever the in-memory deal holds.
 *
 * `closeDeal` settles funding one last time (`finishDealFunding` →
 * `processDealFunding`, which commits to Mongo and then writes the totals onto
 * the map entry as it is at that moment), and then folded the funding of the
 * wrapper it fetched at the start of the close into `profit.total`. When that
 * wrapper is no longer the map entry — or the map entry never received a
 * commit — the fold took 0 while the stored funding line held the
 * settlements: `profit.total == profit.pureQuote` on a deal with funding.
 *
 * This file does not claim which race replaces the entry in production; it
 * pins that the fold no longer depends on the in-memory copy.
 *
 * Drives the REAL `closeDeal`, `finishDealFunding`, `processDealFunding` and
 * `foldClosedDealFunding` over a minimal base class and a fake collection with
 * Mongo's CAS semantics. No stack, DB, Redis or exchange. Synthetic ids.
 *
 * Run: npx mocha -r ts-node/register src/bot/dca/closedDealFundingFold.spec.ts
 */
import { describe, it, before } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { DCADealFlags, DCADealStatusEnum, ExchangeEnum } from '../../../types'

const BOT_ID = '000000000000000000000b41'
const DEAL_ID = '000000000000000000000d41'
const T0 = 1_790_000_000_000
const H8 = 8 * 3600 * 1000
const ENTRY_FEES = 0.5
const SETTLEMENT = -0.75

class FakeBase {
  botId = BOT_ID
  userId = '000000000000000000000441'
  botType = 'dca'
  combo = false
  loadingComplete = true
  data: any = {
    exchange: ExchangeEnum.binanceUsdm,
    paperContext: false,
    flags: [],
    settings: { name: 'b' },
    profit: { total: 0, totalUsd: 0, freeTotal: 0, freeTotalUsd: 0 },
    funding: { total: 0, totalUsd: 0, offset: 0, lastTime: 0 },
  }
  orders = new Map()
  get futures() {
    return true
  }
  get isLong() {
    return true
  }
  shouldProceed() {
    return true
  }
  constructor(..._a: any[]) {}
}

const loadModule = createRequire(__filename)
let Helper: any

const get = (doc: any, path: string) =>
  path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), doc)
const set = (doc: any, path: string, v: unknown) => {
  const keys = path.split('.')
  let o = doc
  for (const k of keys.slice(0, -1)) {
    o[k] = o[k] ?? {}
    o = o[k]
  }
  o[keys[keys.length - 1]] = v
}

/** One-collection stand-in for `MongoCrud` with updateOne/findOneAndUpdate semantics. */
const fakeCollection = (docs: any[]) => ({
  docs,
  beforeWrite: undefined as undefined | ((doc: any) => void),
  matches(doc: any, filter: any) {
    return Object.entries(filter).every(([k, want]: [string, any]) => {
      const have = get(doc, k)
      if (want && typeof want === 'object' && '$exists' in want) {
        return (have !== undefined) === want.$exists
      }
      return `${have}` === `${want}`
    })
  },
  async updateData(filter: any, update: any, returnDoc = false) {
    const target = this.docs.find((d) => `${d._id}` === `${filter._id}`)
    if (target && this.beforeWrite) {
      const hook = this.beforeWrite
      this.beforeWrite = undefined
      hook(target)
    }
    const doc = this.docs.find((d) => this.matches(d, filter))
    if (doc) {
      for (const [k, v] of Object.entries(update.$inc ?? {})) {
        set(doc, k, (get(doc, k) ?? 0) + (v as number))
      }
      for (const [k, v] of Object.entries(update.$set ?? {})) {
        set(doc, k, structuredClone(v))
      }
      for (const [k, v] of Object.entries(update.$max ?? {})) {
        set(doc, k, Math.max(get(doc, k) ?? -Infinity, v as number))
      }
      for (const [k, v] of Object.entries(update.$push ?? {})) {
        set(doc, k, [...(get(doc, k) ?? []), ...((v as any).$each ?? [])])
      }
    }
    if (returnDoc && doc) {
      return { status: 'OK', reason: null, data: structuredClone(doc) }
    }
    return { status: 'OK', reason: 'Data updated', data: null }
  },
  async readData(filter: any) {
    const doc = this.docs.find((d) => this.matches(d, filter))
    return {
      status: 'OK',
      reason: null,
      data: { result: structuredClone(doc) },
    }
  },
})

const baseDeal = (flags: string[] = [DCADealFlags.newMultiTp]) => ({
  _id: DEAL_ID,
  botId: BOT_ID,
  status: DCADealStatusEnum.open,
  flags,
  createTime: T0,
  symbol: { symbol: 'ETHUSDT', baseAsset: 'ETH', quoteAsset: 'USDT' },
  initialBalances: { base: 0, quote: 100 },
  currentBalances: { base: 0, quote: 100 },
  profit: { total: 0, totalUsd: 0, pureBase: 0, pureQuote: 0 },
  funding: { total: 0, totalUsd: 0, offset: T0, lastTime: 0, history: [] },
  lastPrice: 2000,
  avgPrice: 2000,
  size: 0,
})

/**
 * @param swapOnSet when true, `setDeal` stores a COPY — the map entry is
 * replaced, as `saveDeal` does, so a wrapper fetched earlier goes stale.
 */
const buildBot = (opts: { swapOnSet: boolean; flags?: string[] }) => {
  const mem = baseDeal(opts.flags)
  const dbDeal = structuredClone(mem)
  const dbBot = { _id: BOT_ID, funding: { total: 0, totalUsd: 0 } }
  const logs: string[] = []
  class TestBot extends Helper {
    full: any = {
      deal: mem,
      initialOrders: [],
      currentOrders: [],
      previousOrders: [],
    }
    logs = logs
    getDeal(id: string) {
      return id === DEAL_ID ? this.full : undefined
    }
    setDeal(d: any) {
      this.full = opts.swapOnSet ? { ...d, deal: structuredClone(d.deal) } : d
    }
    /** The real one's write path, minus the mutex: merge onto the live entry, $set to Mongo. */
    saveDeal(fullDeal: any, fields?: any) {
      this.setDeal({ ...fullDeal, deal: { ...this.full.deal, ...fields } })
      if (fields) {
        void this.dealsDb.updateData({ _id: DEAL_ID }, { $set: fields })
      }
    }
    async toFundingSymbol(p: string) {
      return p
    }
    async unsubscribeFunding() {}
    getDealsByStatusAndSymbol() {
      return []
    }
    getSignedFillsFromMemory() {
      return [{ time: T0, signedQty: 0.01 }]
    }
    async computeFundingFor(_s: string, _p: string, offset: number) {
      const t = T0 + H8
      if (offset >= t) {
        return {
          applied: 0,
          deltaQuote: 0,
          deltaUsd: 0,
          maxTime: offset,
          lastTime: offset,
          entries: [],
        }
      }
      return {
        applied: 1,
        deltaQuote: SETTLEMENT,
        deltaUsd: SETTLEMENT,
        maxTime: t,
        lastTime: t,
        entries: [{ time: t, feeQuote: SETTLEMENT, feeUsd: SETTLEMENT }],
      }
    }
    async profitBase() {
      return false
    }
    async getUsdRate() {
      return 1
    }
    async getCommDeal() {
      return ENTRY_FEES
    }
    async getFeeNettedIntoProfit() {
      return 0
    }
    saveProfitToDb() {}
    updateData() {}
    emit() {}
    async processDealClose() {
      return false
    }
    updateUserProfitStep() {}
    persistExecutionState() {}
    clearSplitClose() {}
    clearEntrySplit() {}
    startMethod() {
      return '1'
    }
    endMethod() {}
    handleLog(m: string) {
      logs.push(m)
    }
    handleDebug() {}
    handleWarn(m: string) {
      logs.push(m)
    }
    handleErrors() {}
  }
  const bot = new TestBot() as any
  bot.dealsDb = fakeCollection([dbDeal])
  bot.db = fakeCollection([dbBot])
  return { bot, dbDeal, dbBot, mem }
}

describe('spec 441 — the close folds the funding committed in Mongo', () => {
  before(function () {
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })

  it('§4.1 funding committed at close, map entry replaced before the fold: stored profit includes it', async () => {
    const { bot, dbDeal } = buildBot({ swapOnSet: true })
    await bot.closeDeal(BOT_ID, DEAL_ID)
    // The last settlement was committed by the close's own settle.
    expect(dbDeal.funding.total).to.equal(SETTLEMENT)
    // Let the fire-and-forget writes of the close branch land.
    await new Promise((r) => setImmediate(r))
    expect(dbDeal.status).to.equal(DCADealStatusEnum.closed)
    expect(dbDeal.profit.total).to.be.closeTo(-ENTRY_FEES + SETTLEMENT, 1e-12)
    expect(dbDeal.profit.totalUsd).to.be.closeTo(
      -ENTRY_FEES + SETTLEMENT,
      1e-12,
    )
    expect(bot.data.profit.total).to.be.closeTo(-ENTRY_FEES + SETTLEMENT, 1e-12)
    expect(bot.getDeal(DEAL_ID).deal.profit.total).to.be.closeTo(
      -ENTRY_FEES + SETTLEMENT,
      1e-12,
    )
  })

  it('§4.1 funding committed earlier but missing from memory (stale snapshot): it is folded', async () => {
    const { bot, dbDeal } = buildBot({ swapOnSet: false })
    // Mongo already holds the settlement and its cursor; memory never saw it.
    dbDeal.funding = {
      total: SETTLEMENT,
      totalUsd: SETTLEMENT,
      offset: T0 + H8,
      lastTime: T0 + H8,
      history: [],
    }
    bot.full.deal.funding = { total: 0, totalUsd: 0, offset: T0 + H8, lastTime: 0 }
    await bot.closeDeal(BOT_ID, DEAL_ID)
    await new Promise((r) => setImmediate(r))
    expect(dbDeal.funding.total).to.equal(SETTLEMENT)
    expect(dbDeal.profit.total).to.be.closeTo(-ENTRY_FEES + SETTLEMENT, 1e-12)
    expect(bot.data.profit.total).to.be.closeTo(-ENTRY_FEES + SETTLEMENT, 1e-12)
    // §4.2 the divergence is logged with both totals.
    const line = bot.logs.find((m: string) => m.startsWith('Funding fold'))
    expect(line).to.contain('stored funding differs from memory')
    expect(line).to.contain(`stored total ${SETTLEMENT}`)
    expect(line).to.contain('memory total 0')
  })

  it('§4.3 never folds twice: a repeated fold leaves the same profit', async () => {
    const { bot, dbDeal } = buildBot({ swapOnSet: true })
    await bot.closeDeal(BOT_ID, DEAL_ID)
    await new Promise((r) => setImmediate(r))
    const once = dbDeal.profit.total
    // The bot aggregate moves only through a fold that ran; the deal row is
    // an absolute value either way.
    await bot.closeDeal(BOT_ID, DEAL_ID) // status closed: gate refuses
    await new Promise((r) => setImmediate(r))
    expect(dbDeal.profit.total).to.equal(once)
    expect(bot.data.profit.total).to.be.closeTo(-ENTRY_FEES + SETTLEMENT, 1e-12)
  })

  it('§4.1 the funding line moving between read and write is folded as it is now', async () => {
    const { bot, dbDeal } = buildBot({ swapOnSet: true })
    let armed = false
    const orig = bot.dealsDb.updateData.bind(bot.dealsDb)
    bot.dealsDb.updateData = async (f: any, u: any, r?: boolean) => {
      if (!armed && u?.$set?.['profit.total'] !== undefined) {
        armed = true
        dbDeal.funding.total += -0.25
        dbDeal.funding.totalUsd += -0.25
      }
      return orig(f, u, r)
    }
    await bot.closeDeal(BOT_ID, DEAL_ID)
    await new Promise((r) => setImmediate(r))
    expect(dbDeal.profit.total).to.be.closeTo(
      -ENTRY_FEES + SETTLEMENT - 0.25,
      1e-12,
    )
  })

  it('§4.2 a futures deal closing with no funding anywhere logs one line and folds nothing', async () => {
    const { bot, dbDeal } = buildBot({ swapOnSet: false })
    bot.computeFundingFor = async (_s: string, _p: string, offset: number) => ({
      applied: 0,
      deltaQuote: 0,
      deltaUsd: 0,
      maxTime: offset,
      lastTime: offset,
      entries: [],
    })
    await bot.closeDeal(BOT_ID, DEAL_ID)
    await new Promise((r) => setImmediate(r))
    expect(dbDeal.profit.total).to.be.closeTo(-ENTRY_FEES, 1e-12)
    const lines = bot.logs.filter((m: string) => m.startsWith('Funding fold'))
    expect(lines).to.have.length(1)
    expect(lines[0]).to.contain('no funding to fold')
    expect(lines[0]).to.contain(`Status ${DCADealStatusEnum.closed}`)
  })

  it('spec 282 unchanged: a "profit unknown" close keeps funding as the breakdown line only', async () => {
    const { bot, dbDeal } = buildBot({
      swapOnSet: true,
      flags: [
        DCADealFlags.newMultiTp,
        DCADealFlags.closedExternally,
        DCADealFlags.profitUnknown,
      ],
    })
    await bot.closeDeal(BOT_ID, DEAL_ID)
    await new Promise((r) => setImmediate(r))
    expect(dbDeal.funding.total).to.equal(SETTLEMENT)
    expect(dbDeal.profit.total).to.equal(0)
    expect(bot.data.profit.total).to.equal(0)
  })
})
