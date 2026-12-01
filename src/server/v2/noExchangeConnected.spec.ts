/**
 * A bot or deal refused because the account has nothing to trade on says so,
 * instead of naming a UUID the caller cannot supply.
 *
 * Run: npm test  (mocha, src/**\/*.spec.ts)
 */
import { expect } from 'chai'
import {
  NO_EXCHANGE_CODE,
  noExchangeReason,
  validateBotCreationContext,
} from './helpers'
import { ExchangeEnum, StatusEnum } from '../../../types'

const LIVE = { uuid: 'live', provider: ExchangeEnum.binance }
const PAPER = { uuid: 'paper', provider: ExchangeEnum.paperBinance }

const run = async (exchanges: object[], input: object, paper = false) => {
  const sent: any[] = []
  const res: any = {
    status: (code: number) => ({
      json: (b: object) => sent.push({ code, ...b }),
    }),
  }
  const db: any = {
    readData: async () => ({
      status: StatusEnum.ok,
      data: { result: { exchanges } },
    }),
  }
  const out = await validateBotCreationContext(
    input as any,
    'u',
    db,
    res,
    paper,
  )
  // Exactly one answer, or none when valid.
  expect(sent).to.have.length(out.valid ? 0 : 1)
  return { out, body: sent[0] }
}

describe('creating a bot or deal with no exchange connected', () => {
  for (const input of [{ name: 'x' }, { exchangeUUID: 'made-up' }]) {
    it(`live, ${JSON.stringify(input)}`, async () => {
      const { body } = await run([PAPER], input)
      expect(body.code).to.equal(NO_EXCHANGE_CODE)
      expect(body.reason).to.equal(noExchangeReason(false))
    })
  }
  it('paper', async () => {
    const { body } = await run([LIVE], { exchangeUUID: 'x' }, true)
    expect(body.reason).to.equal(noExchangeReason(true))
  })
  it('a connected account keeps the precise errors', async () => {
    expect((await run([LIVE], { name: 'x' })).body.reason).to.equal(
      'exchangeUUID is required',
    )
    expect((await run([LIVE], { exchangeUUID: 'y' })).body.reason).to.equal(
      'Exchange not found',
    )
    expect(
      (await run([LIVE, PAPER], { exchangeUUID: 'paper' })).body.reason,
    ).to.match(/paper trading exchange/)
  })
  it('a good request passes', async () => {
    expect((await run([LIVE], { exchangeUUID: 'live' })).out.valid).to.equal(
      true,
    )
  })
  it('an empty object is answered once', async () => {
    const { body } = await run([LIVE], {})
    expect(body.reason).to.equal('Input cannot be an empty object')
  })
})
