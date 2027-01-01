process.env.NODE_ENV = 'testing'

/**
 * Regression tests for spec
 * `635.a-paper-close-refused-because-the-position-is-gone`.
 *
 * Drives the REAL `dcaHelper.closeDealById` over a minimal base class. The
 * simulator refuses a closing order with "Reduce order is rejected" when it has
 * no position to reduce. The deal is then closed at that first refusal, but
 * only when the position read says the position is gone.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before, beforeEach, afterEach } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import { MathHelper } from '../../utils/math'
import RedisClient from '../../db/redis'
import { matchesNotEnoughBalance } from '../main'
import {
  CloseDCATypeEnum,
  DCADealStatusEnum,
  ExchangeEnum,
  OrderSideEnum,
  StatusEnum,
  TypeOrderEnum,
} from '../../../types'

/** `RedisClient.getInstance` is borrowed per case and handed back. */
const cooldownStore = new Map<string, string>()
let previousGetInstance: unknown
const useEmptyCooldownStore = () => {
  cooldownStore.clear()
  previousGetInstance = (RedisClient as any).getInstance
  ;(RedisClient as any).getInstance = async () => ({
    get: async (k: string) => cooldownStore.get(k) ?? null,
    set: async (k: string, v: string) => {
      cooldownStore.set(k, v)
    },
    del: async (k: string) => {
      cooldownStore.delete(k)
    },
  })
}
const releaseCooldownStore = () => {
  if (previousGetInstance) {
    ;(RedisClient as any).getInstance = previousGetInstance
  }
}

/** Synthetic ids — this file is public. */
const BOT_ID = '00000000000000000000b635'
const DEAL_ID = '000000000000000000000635'
const PAIR = 'ETC-USDT'

/** The simulator's wording. */
const PAPER_REFUSAL = 'Reduce order is rejected'
/** Binance's wording for the same condition. */
const LIVE_REFUSAL = 'ReduceOnly Order is rejected.'

const SIZE = 0.8
const TP_QTY = 0.8
const TP_PRICE = 8.521

const EXCHANGE_INFO = {
  pair: PAIR,
  priceAssetPrecision: 3,
  baseAsset: { name: 'ETC', minAmount: 0.01 },
  quoteAsset: { name: 'USDT', minAmount: 0.1 },
}

class FakeBase {
  math = new MathHelper()
  botId = BOT_ID
  userId = '000000000000000000000475'
  botType = 'dca'
  loadingComplete = true
  closeAfterTpFilled = false
  isLong = true
  futures = true
  coinm = false
  combo = false
  hedge = false
  orders = new Map()
  exchange: any = {}
  allowToPlaceOrders = new Map()
  openNewDealTimer = new Map()
  data: any = {
    settings: { type: 'regular', pair: [PAIR], adaptiveClose: false },
    status: 'open',
    exchange: ExchangeEnum.paperBinanceUsdm,
    exchangeUUID: 'uuid-635',
    flags: [],
    paperContext: true,
    workingShift: [{ start: 1 }],
  }
  shouldProceed() {
    return true
  }
  /**
   * The real base's predicate (`main.ts`), delegating to the same exported
   * venue-string list. Spec `074` §4.1 gates the refused-close restore on it;
   * stubbing it would decide the control case by fiat.
   */
  isErrorNotEnoughBalance(errorString: string) {
    return matchesNotEnoughBalance(errorString)
  }
  constructor(..._a: any[]) {}
}

const loadModule = createRequire(__filename)
let Helper: any

const row = (positionSide: string, positionAmt: string, symbol = PAIR) => ({
  symbol,
  positionSide,
  positionAmt,
})
const answers = (...data: any[]) => ({
  status: StatusEnum.ok,
  data,
  reason: null,
})

type BotOptions = {
  refusal?: string
  isLong?: boolean
  hedge?: boolean
  paper?: boolean
  read?: () => unknown
}

const buildBot = ({
  refusal = PAPER_REFUSAL,
  isLong = true,
  hedge = false,
  paper = true,
  read = () => answers(),
}: BotOptions) => {
  const deal: any = {
    _id: DEAL_ID,
    botId: BOT_ID,
    status: DCADealStatusEnum.open,
    symbol: { symbol: PAIR, baseAsset: 'ETC', quoteAsset: 'USDT' },
    size: SIZE,
    avgPrice: 8.4,
    initialPrice: 8.4,
    lastPrice: TP_PRICE,
    tpHistory: [],
    reduceFunds: [],
    settings: {},
    tpSlTargetFilled: [],
    levels: { complete: 1 },
  }

  class TestBot extends Helper {
    public logs: string[] = []
    public warns: string[] = []
    public sent: any[] = []
    public closedDeals: string[] = []
    public orderErrors: string[] = []
    public liveOrders: any[] = []
    /** See the sibling deadlock harness — the cheapest early exit inside the
     * REAL `placeOrders` body, so the restore can run for real and return. */
    public restoring = false

    isLong = isLong
    hedge = hedge
    reads = 0
    data: any = {
      ...new FakeBase().data,
      paperContext: paper,
      exchange: paper
        ? ExchangeEnum.paperBinanceUsdm
        : ExchangeEnum.binanceUsdm,
    }
    exchange: any = {
      futures_getPositions: async () => {
        this.reads++
        return read()
      },
    }

    getDeal(id: string) {
      if (id !== DEAL_ID) return undefined
      return { deal, initialOrders: [], currentOrders: [] }
    }
    getOpenDeals() {
      return [{ deal, initialOrders: [], currentOrders: [] }]
    }
    getOrdersByStatusAndDealId({ status }: any) {
      const wanted = Array.isArray(status) ? status : [status]
      return this.liveOrders.filter((x) => wanted.includes(x.status))
    }
    async cancelAllOrder() {
      this.liveOrders = []
    }
    async prepareTpOrder() {
      return {
        qty: TP_QTY,
        price: TP_PRICE,
        side: isLong ? OrderSideEnum.sell : OrderSideEnum.buy,
        type: TypeOrderEnum.dealTP,
        newClientOrderId: 'D-TP-fixture635',
      }
    }
    async getExchangeInfo() {
      return this.restoring ? undefined : EXCHANGE_INFO
    }
    currentDealFeeIsThirdAssetOnly() {
      return false
    }
    /** Records what was actually asked of the venue, then refuses it. */
    async sendGridToExchange(order: any, sendOptions: any) {
      this.sent.push({ order, sendOptions })
      return refusal
    }
    async checkAssets() {
      return new Map()
    }
    async baseAssetPrecision() {
      return 2
    }
    async getUserFee() {
      return { maker: 0.0005, taker: 0.0005 }
    }
    getPendingReduceFunds() {
      return { base: 0, quote: 0 }
    }
    async getTPOrder() {
      this.restoring = true
      return [{ qty: TP_QTY, price: TP_PRICE }]
    }
    async handleOrderErrors(reason: string) {
      this.orderErrors.push(`${reason}`)
    }
    async processError() {}
    getErrorSubType() {
      return refusal
    }
    async handleTrailingCloseRefusal() {
      return false
    }
    async disarmTrailing() {}
    async closeDeal(_botId: string, dealId: string) {
      this.closedDeals.push(dealId)
    }
    saveDeal() {}
    // Spec 277: the branch now tells the user the position closed outside the
    // bot (the venue fills here are empty, so as "profit unknown").
    events: any[] = []
    botEventDb = { createData: (e: any) => this.events.push(e) }
    async clearDealTimer() {}
    async updateData() {}
    emit() {}
    trimWorkingShift(w: any) {
      return w
    }
    getWorkingTimeNumber() {
      return 0
    }
    startMethod() {
      return '1'
    }
    endMethod() {}
    handleLog(m: string) {
      this.logs.push(m)
      return m
    }
    handleWarn(m: string) {
      this.warns.push(m)
      return m
    }
    handleDebug() {}
    handleErrors(m: string) {
      this.warns.push(m)
    }
  }
  return new TestBot()
}

const closeRefused = (bot: any) =>
  bot.closeDealById(
    BOT_ID,
    DEAL_ID,
    CloseDCATypeEnum.closeByMarket,
    false,
    false,
    false,
    false,
  )

const settled = (bot: any) => {
  expect(bot.closedDeals, JSON.stringify(bot.logs)).to.deep.equal([DEAL_ID])
  expect(bot.orderErrors).to.deep.equal([])
  expect(bot.sent).to.have.lengthOf(1)
}
const leftOpen = (bot: any) => {
  expect(bot.closedDeals).to.deep.equal([])
  expect(bot.orderErrors).to.have.lengthOf(1)
}

describe('a paper close refused because the position is gone (spec 635)', () => {
  before(function () {
    this.timeout(180000)
    Helper = loadModule('../dcaHelper').default(FakeBase as any)
  })
  beforeEach(() => useEmptyCooldownStore())
  afterEach(() => releaseCooldownStore())

  describe('§1.1 position gone: the deal settles at the first refusal', () => {
    for (const isLong of [true, false]) {
      it(`one-way ${isLong ? 'long' : 'short'}, profit unknown`, async () => {
        const bot: any = buildBot({ isLong })
        await closeRefused(bot)
        settled(bot)
        expect(bot.getDeal(DEAL_ID).deal.flags).to.include.members([
          'closedExternally',
          'profitUnknown',
        ])
      })
    }
    it('hedge, only the other side is open', async () => {
      const bot: any = buildBot({
        hedge: true,
        isLong: false,
        read: () => answers(row('LONG', '0.8')),
      })
      await closeRefused(bot)
      settled(bot)
    })
    it('a position on another pair does not hold the deal', async () => {
      const bot: any = buildBot({
        read: () => answers(row('BOTH', '0.8', 'BTC-USDT')),
      })
      await closeRefused(bot)
      settled(bot)
    })
  })

  describe('§1.2 position still open: the deal is not settled', () => {
    it('one-way, same side', async () => {
      const bot: any = buildBot({ read: () => answers(row('BOTH', '0.8')) })
      await closeRefused(bot)
      leftOpen(bot)
    })
    it('one-way, other side', async () => {
      const bot: any = buildBot({ read: () => answers(row('BOTH', '-0.8')) })
      await closeRefused(bot)
      leftOpen(bot)
    })
    it('hedge, own side', async () => {
      const bot: any = buildBot({
        hedge: true,
        isLong: false,
        read: () => answers(row('SHORT', '-0.8')),
      })
      await closeRefused(bot)
      leftOpen(bot)
    })
  })

  describe('§1.3 position unreadable: the deal is not settled', () => {
    const unreadable: [string, () => unknown][] = [
      ['failed read', () => ({ status: StatusEnum.notok, data: null })],
      ['no data', () => ({ status: StatusEnum.ok, data: null })],
      ['no answer', () => undefined],
      [
        'throwing read',
        () => {
          throw new Error('timeout')
        },
      ],
    ]
    for (const [name, read] of unreadable) {
      it(name, async () => {
        const bot: any = buildBot({ read })
        await closeRefused(bot)
        leftOpen(bot)
        expect(bot.reads).to.equal(1)
      })
    }
  })

  describe('§2 unchanged', () => {
    it('a live refusal settles as before', async () => {
      const bot: any = buildBot({ paper: false, refusal: LIVE_REFUSAL })
      // Binance prices the close from its trades: not this spec's subject.
      const gone: string[] = []
      bot.closeDealWhosePositionIsGone = async (id: string) => gone.push(id)
      await closeRefused(bot)
      expect(gone).to.deep.equal([DEAL_ID])
      // The one-way net-position read of spec 262, and no other.
      expect(bot.reads).to.equal(1)
    })
    it('the simulator wording on a live account settles nothing and reads nothing', async () => {
      const bot: any = buildBot({ paper: false })
      bot.settlesContracts = () => false
      await closeRefused(bot)
      leftOpen(bot)
      expect(bot.reads).to.equal(0)
    })
    it('another paper refusal settles nothing and reads nothing', async () => {
      const bot: any = buildBot({ refusal: 'Not enough balance' })
      await closeRefused(bot)
      leftOpen(bot)
      expect(bot.reads).to.equal(0)
    })
  })
})
