process.env.NODE_ENV = 'testing'

/**
 * Spec 404 §4 — the blacklist gate.
 *
 * No new deal opens on a coin on the user's blacklist, whatever started the
 * attempt (manual included); an entry into an open deal is never refused; an
 * automatic refusal writes one `Deal` event per pair per hour; a manual one is
 * answered on every click; the per-process cache honours an edit within its
 * TTL and keeps the last value when a read fails.
 *
 * Drives the REAL `dcaHelper.checkNewDealApproval` over a minimal base class:
 * no stack, DB, Redis or venue. Fixture ids are synthetic — this file is public.
 *
 * Run: `cd core && npm test`
 */
import { describe, it, before, beforeEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../utils/math'
import { ConditionLatch, STANDING_CONDITION_REARM_MS } from './conditionLatch'
import {
  CoinBlacklist,
  COIN_BLACKLIST_TTL_MS,
  coinKey,
  BLACKLIST_EVENT_THROTTLE_MS,
} from './coinBlacklist'
import { StartConditionEnum } from '../../types'

const BOT_ID = '0000000000000000000a0404'
const USER_ID = '0000000000000000000b0404'
const PAIR = 'PEPE-USDT'

class FakeBase {
  math = new MathHelper()
  botId = BOT_ID
  userId = USER_ID
  botType = 'dca'
  standingConditionLatch = new ConditionLatch(STANDING_CONDITION_REARM_MS)
  data: any = {
    settings: { type: 'regular', pair: [PAIR] },
    paperContext: true,
  }
  constructor(..._a: any[]) {}
}

const loadModule = createRequire(__filename)
let DcaHelper: any

const buildBot = (type = 'regular', base = 'PEPE') => {
  const seen = {
    events: [] as any[],
    notices: [] as string[],
    asked: 0,
    stopped: 0,
  }
  class TestBot extends DcaHelper {
    seen = seen
    data: any = { ...new FakeBase().data, settings: { type, pair: [PAIR] } }
    openNewDealTimer = new Map()
    botEventDb = {
      createData: async (d: any) => {
        seen.events.push(d)
        return { status: 'OK', data: d }
      },
    }
    async approveNewDeal() {
      seen.asked++
      return true
    }
    async getAggregatedSettings() {
      return { ...this.data.settings }
    }
    async getExchangeInfo() {
      return {
        pair: PAIR,
        baseAsset: { name: base },
        quoteAsset: { name: 'USDT' },
      }
    }
    async getLatestPrice() {
      return 0.00001
    }
    async reportUserRefusal(reason: string) {
      seen.notices.push(reason)
    }
    handleLog(m: string) {
      return m
    }
    handleWarn(m: string) {
      return m
    }
    stop() {
      seen.stopped++
    }
  }
  return new TestBot()
}

const approve = (
  bot: any,
  opts: { skip?: boolean; trigger?: string; entryDealId?: string } = {},
) =>
  bot.checkNewDealApproval(
    PAIR,
    opts.skip ?? false,
    false,
    opts.trigger,
    StartConditionEnum.asap,
    undefined,
    opts.entryDealId,
  )

describe('coin blacklist gate (spec 404 §4)', () => {
  let blacklisted: Set<string> | null
  let reads = 0
  let clock = 1_000_000

  before(function () {
    this.timeout(180000)
    DcaHelper = loadModule('./dcaHelper').default(FakeBase as any)
  })

  beforeEach(() => {
    const bl = CoinBlacklist.getInstance()
    bl.forget(USER_ID)
    reads = 0
    clock += 10 * COIN_BLACKLIST_TTL_MS
    bl.now = () => clock
    bl.reader = async () => {
      reads++
      return blacklisted
    }
    blacklisted = new Set(['PEPE'])
  })

  it('refuses an automatic new deal on a blacklisted coin with one Deal event and no hook call', async () => {
    const bot = buildBot()
    expect(await approve(bot)).to.equal(null)
    expect(bot.seen.asked).to.equal(0)
    expect(bot.seen.events).to.have.length(1)
    expect(bot.seen.events[0].event).to.equal('Deal')
    expect(bot.seen.events[0].description).to.contain(
      'PEPE is on your blacklist',
    )
    expect(bot.openNewDealTimer.size).to.equal(0)
  })

  it('writes the automatic refusal event at most once per pair per hour', async () => {
    const bot = buildBot()
    await approve(bot)
    await approve(bot)
    expect(bot.seen.events).to.have.length(1)
    clock += BLACKLIST_EVENT_THROTTLE_MS
    await approve(bot)
    expect(bot.seen.events).to.have.length(2)
  })

  it('refuses a manual open too, answering on every click', async () => {
    const bot = buildBot()
    expect(await approve(bot, { skip: true })).to.equal(null)
    expect(await approve(bot, { skip: true })).to.equal(null)
    expect(bot.seen.notices).to.have.length(2)
    expect(bot.seen.notices[0]).to.contain('Remove it from the blacklist')
    expect(bot.seen.events).to.have.length(0)
  })

  it('covers a futures contract that carries a size multiplier', async () => {
    const bot = buildBot('regular', '1000PEPE')
    expect(await approve(bot)).to.equal(null)
    expect(bot.seen.events[0].description).to.contain(
      'New deal on PEPE-USDT skipped: PEPE is on your blacklist',
    )
  })

  it('coinKey drops 1000/1M prefixes and a 1000 suffix, nothing else', () => {
    expect(coinKey('1000PEPE')).to.equal('PEPE')
    expect(coinKey('1MBABYDOGE')).to.equal('BABYDOGE')
    expect(coinKey('SHIB1000')).to.equal('SHIB')
    for (const keep of ['1INCH', 'KAVA', 'C98', 'A8', 'BTC']) {
      expect(coinKey(keep)).to.equal(keep)
    }
  })

  it('never refuses an entry into an open deal', async () => {
    const bot = buildBot()
    const ctx = await approve(bot, { entryDealId: 'deal-1' })
    expect(ctx).to.not.equal(null)
    expect(ctx.entry).to.equal(true)
  })

  it('lets a coin that is not blacklisted through to the hook', async () => {
    blacklisted = new Set(['WIF'])
    const bot = buildBot()
    expect(await approve(bot)).to.not.equal(null)
    expect(bot.seen.asked).to.equal(1)
  })

  it('stops a Terminal bot it refuses, so it does not sit open with no deal', async () => {
    const bot = buildBot('terminal')
    await approve(bot, { skip: true })
    expect(bot.seen.stopped).to.equal(1)
  })

  it('reads once per TTL and honours an edit after it', async () => {
    const bot = buildBot()
    await approve(bot)
    await approve(bot)
    expect(reads).to.equal(1)
    blacklisted = new Set()
    clock += COIN_BLACKLIST_TTL_MS
    expect(await approve(bot)).to.not.equal(null)
    expect(reads).to.equal(2)
  })

  it('keeps the last value read when a later read fails', async () => {
    const bot = buildBot()
    await approve(bot)
    blacklisted = null
    clock += COIN_BLACKLIST_TTL_MS
    expect(await approve(bot)).to.equal(null)
  })

  it('lets the deal through when the blacklist was never readable', async () => {
    blacklisted = null
    const bot = buildBot()
    expect(await approve(bot)).to.not.equal(null)
  })
})
