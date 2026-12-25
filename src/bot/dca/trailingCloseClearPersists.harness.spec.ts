process.env.NODE_ENV = 'testing'

/**
 * A cleared trailing take-profit retry record must be gone from the DATABASE,
 * not only from memory (spec `050`, spec `375` §1.5).
 *
 * `clearTrailingRetry` and the `checkTrailing` re-arm clear `trailingClose` by
 * saving `{ trailingClose: undefined }`. Mongoose drops `undefined` keys from
 * `$set`, so before this fix the stored `retrying` / `paused` record survived
 * and came back on the next worker restart — a stale `paused` record keeps the
 * trailing take profit disarmed until the price crosses the arming line again.
 *
 * Drives the REAL `saveDeal` through the REAL `dcaDealsDb` (mongoose model with
 * the real deal schema) on an in-memory Mongo, then reloads the document. The
 * spec 050 harness models `saveDeal` itself, which is how this slipped past it.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it, before, after } from 'mocha'
import { expect } from 'chai'
import { createRequire } from 'module'
import mongoose from 'mongoose'
import { DCADealStatusEnum, ExchangeEnum } from '../../../types'

/** Synthetic ids — this file is public. */
const BOT_ID = '000000000000000000002310'

const PAUSED = {
  status: 'paused',
  attempts: 5,
  since: 1,
  lastAttempt: 2,
  reason: 'EGeneral:Temporary lockout',
  rearmReady: false,
}

class FakeBase {
  botId = BOT_ID
  data: any = { settings: { name: 'x' } }
  combo = false
  constructor(..._args: unknown[]) {}
  shouldProceed() {
    return true
  }
  handleErrors() {}
  handleDebug() {}
  handleLog() {}
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let Dca: any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let dcaDealsDb: any

const flush = () => new Promise((r) => setTimeout(r, 300))

describe('a cleared trailing take-profit retry record is cleared in the database', () => {
  before(async function () {
    this.timeout(240000)
    const req = createRequire(__filename)
    Dca = req('../dcaHelper').default(FakeBase)
    dcaDealsDb = req('../../db/dbInit').dcaDealsDb
    // Opens the connection (in-memory Mongo under NODE_ENV=testing).
    await dcaDealsDb.readData({ _id: new mongoose.Types.ObjectId() })
  })

  after(async () => {
    await mongoose.connection.db?.collection('dcadeals').deleteMany({ botId: BOT_ID })
  })

  const seed = async (extra: Record<string, unknown> = {}) => {
    const _id = new mongoose.Types.ObjectId()
    await mongoose.connection.db!.collection('dcadeals').insertOne({
      _id,
      botId: BOT_ID,
      status: DCADealStatusEnum.open,
      trailingClose: PAUSED,
      ...extra,
    })
    const id = `${_id}`
    const full: any = {
      deal: { _id: id, botId: BOT_ID, status: DCADealStatusEnum.open, trailingClose: { ...PAUSED } },
    }
    class SaveBot extends Dca {
      deals = new Map([[id, full]])
      dealsDb = dcaDealsDb
      getDeal(dealId: string) {
        return this.deals.get(dealId)
      }
      setDeal(d: any) {
        this.deals.set(d.deal._id, d)
      }
      emit() {}
    }
    const bot = new (SaveBot as any)(BOT_ID, ExchangeEnum.binance, false)
    return { bot, full, id }
  }

  const reload = async (id: string) =>
    mongoose.connection
      .db!.collection('dcadeals')
      .findOne({ _id: new mongoose.Types.ObjectId(id) })

  it('clearTrailingRetry removes the stored record', async () => {
    const { bot, full, id } = await seed()
    await bot.clearTrailingRetry(full)
    await flush()
    const doc = await reload(id)
    expect(doc).to.not.have.property('trailingClose')
    expect(doc?.status).to.equal(DCADealStatusEnum.open)
  })

  it('the checkTrailing re-arm patch ({ trailingClose: undefined }) removes it too', async () => {
    const { bot, full, id } = await seed()
    full.deal.trailingClose = undefined
    await bot.saveDeal(full, { trailingClose: undefined })
    await flush()
    expect(await reload(id)).to.not.have.property('trailingClose')
  })

  it('a deal that closes drops its record', async () => {
    const { bot, full, id } = await seed()
    await bot.saveDeal(full, { status: DCADealStatusEnum.closed })
    await flush()
    const doc = await reload(id)
    expect(doc?.status).to.equal(DCADealStatusEnum.closed)
    expect(doc).to.not.have.property('trailingClose')
    expect(bot.getDeal(id).deal.trailingClose).to.equal(undefined)
  })

  it('an ordinary save keeps the record', async () => {
    const { bot, full, id } = await seed()
    await bot.saveDeal(full, { lastPrice: 5 })
    await flush()
    expect((await reload(id))?.trailingClose).to.deep.equal(PAUSED)
  })

  it('a pause write still persists the record', async () => {
    const { bot, full, id } = await seed({ trailingClose: undefined })
    const next = { ...PAUSED, rearmReady: true }
    await bot.saveDeal(full, { trailingClose: next })
    await flush()
    expect((await reload(id))?.trailingClose).to.deep.equal(next)
  })

  it('spec 595 §1.5: disarming removes the stored trailingMode', async () => {
    const { bot, full, id } = await seed({
      trailingMode: 'ttp',
      trailingLevel: 5,
      bestPrice: 6,
    })
    // The price extremes need a full deal; not under test here.
    bot.checkDealsPriceExtremum = () => undefined
    await bot.disarmTrailing(full)
    await flush()
    const doc = await reload(id)
    expect(doc).to.not.have.property('trailingMode')
    expect(doc?.trailingLevel).to.equal(0)
    expect(doc?.trailingClose, 'the pause is its own record').to.deep.equal(
      PAUSED,
    )
  })

  it('spec 595 §1.5: a deal that closes keeps its trailingMode', async () => {
    const { bot, full, id } = await seed({ trailingMode: 'ttp' })
    await bot.saveDeal(full, { status: DCADealStatusEnum.closed })
    await flush()
    expect((await reload(id))?.trailingMode).to.equal('ttp')
  })
})
