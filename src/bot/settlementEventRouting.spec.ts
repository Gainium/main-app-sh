process.env.NODE_ENV = 'testing'

/**
 * Spec `501` §2: the order an exchange settles a contract with carries an id no
 * bot placed. It must still reach the bots of that account, and start their
 * settlement handling instead of being dropped as somebody else's order.
 *
 *   NODE_ENV=testing npx mocha -r ts-node/register src/bot/settlementEventRouting.spec.ts
 */
import { describe, it, beforeEach } from 'mocha'
import { expect } from 'chai'
import SharedStream from './sharedStream'
import MainBot from './main'
import { tradingStoppedMessage } from './userNotice'

const report = (o: Record<string, unknown> = {}) => ({
  eventType: 'executionReport',
  newClientOrderId: 'settlement_autoclose-1',
  orderStatus: 'FILLED',
  symbol: 'AAAUSDT',
  uniqueMessageId: 'binance',
  ...o,
})

describe('spec 501 §2 the settlement order of the exchange', () => {
  describe('shared stream', () => {
    let stream: any
    let got: string[]
    beforeEach(() => {
      const proto = SharedStream.prototype as any
      const init = proto.initRedis
      proto.initRedis = async () => undefined
      stream = new (SharedStream as any)()
      proto.initRedis = init
      got = []
      for (const b of ['a', 'b', 'c']) {
        stream.listeners.set(b, () => got.push(b))
      }
      stream.subscribers.set('userStreamInfoX', new Set(['a', 'b']))
      stream.subscribers.set('userStreamInfoY', new Set(['c']))
    })

    it('reaches every bot of the account and no other', () => {
      stream.redisCb(JSON.stringify(report()), 'userStreamInfoX')
      expect(got.sort()).to.deep.equal(['a', 'b'])
    })

    it("another application's order still reaches nobody", () => {
      stream.redisCb(
        JSON.stringify(report({ newClientOrderId: 'web_1' })),
        'userStreamInfoX',
      )
      expect(got).to.deep.equal([])
    })
  })

  describe('bot', () => {
    const settled = async (msg: unknown) => {
      const seen: string[] = []
      const bot: any = Object.create((MainBot as any).prototype)
      Object.assign(bot, {
        cbFunctions: {},
        ordersKeys: new Set(),
        botId: 'b',
        userId: 'u',
        ordersDb: { readData: async () => ({ status: 'NOTOK' }) },
        onVenueSettlement: (s: string) => seen.push(s),
        handleLog: () => undefined,
        handleDebug: () => undefined,
        handleWarn: () => undefined,
      })
      await bot.accountCallback(msg)
      return seen
    }

    it('starts the settlement handling once filled', async () => {
      expect(await settled(report())).to.deep.equal(['AAAUSDT'])
      expect(
        await settled(
          report({
            eventType: 'ORDER_TRADE_UPDATE',
            clientOrderId: 'settlement_autoclose-1',
          }),
        ),
      ).to.deep.equal(['AAAUSDT'])
    })

    it('not on its earlier states, nor on other unknown orders', async () => {
      expect(await settled(report({ orderStatus: 'NEW' }))).to.deep.equal([])
      expect(
        await settled(report({ newClientOrderId: 'web_1' })),
      ).to.deep.equal([])
    })
  })
})

describe('spec 501 §6 the trading-stopped notice', () => {
  it('never tells a futures user that the bot cannot close the position', () => {
    const text = tradingStoppedMessage('AAAUSDT', true, true)
    expect(text).to.not.match(/cannot close the position/i)
    expect(text).to.match(/settles open positions itself/i)
    expect(tradingStoppedMessage('AAAUSDT', true, false)).to.match(
      /cannot close the position/i,
    )
  })
})
