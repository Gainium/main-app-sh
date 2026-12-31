process.env.NODE_ENV = 'testing'

/**
 * Spec 536 §1.3: an `addFunds` / `reduceFunds` webhook that misspells `price`,
 * or asks for a limit without one, is refused instead of filling at market.
 * The real dispatch runs off the prototype with fake state: no Mongo, no
 * workers. Fixture ids are synthetic.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import Bot from './index'
import { BotType, StatusEnum } from '../../types'

const UUID = 'uuid-funds-1'
const PRICE_ARG = 5

const setup = () => {
  const bot: any = Object.create((Bot as any).prototype)
  const posted: any[] = []
  const none = { status: StatusEnum.ok, reason: null, data: { result: null } }
  Object.assign(bot, {
    useBots: true,
    dcaBots: [
      { id: 'b1', uuid: UUID, worker: 1, type: BotType.dca, userId: 'u' },
    ],
    comboBots: [],
    hedgeComboBots: [],
    hedgeDcaBots: [],
    restartWindowOpen: false,
    restartBotIdByUuid: new Map(),
    restartFinishedIds: new Set(),
    handleWarn: () => undefined,
    handleLog: () => undefined,
    handleDebug: () => undefined,
    onWebhookSignalNotice: async () => undefined,
    claimWebhookSignal: async () => true,
    webhookBotPairCount: async () => 1,
    getWorkerById: () => ({ postMessage: (m: any) => posted.push(m) }),
    dcaBotDb: { readData: async () => none },
    comboBotDb: { readData: async () => none },
    botEventDb: { createData: async () => undefined },
  })
  const send = (action: string, extra: object) =>
    bot.singleWebhookProcess({
      action,
      uuid: UUID,
      qty: '10',
      asset: 'quote',
      // Stamped by the API on every item.
      receivedAt: Date.now(),
      signalId: 's1',
      sourceIp: '192.0.2.1',
      secret: 'x',
      ...extra,
    })
  return { posted, send }
}

for (const action of ['addFunds', 'reduceFunds']) {
  describe(`${action} webhook with a misspelled price`, () => {
    for (const extra of [
      { prcie: '61250' },
      { Price: '61250' },
      { orderTyp: 'limit' },
      { limitPrice: '61250' },
      { orderType: 'limit' },
      { orderType: 'chasingLimit' },
    ]) {
      it(`refuses ${JSON.stringify(extra)}`, async () => {
        const { posted, send } = setup()
        const res = await send(action, extra)
        expect(posted).to.have.length(0)
        expect(res.status).to.equal(StatusEnum.notok)
        expect(res.reason).to.contain('nothing was placed')
      })
    }
    for (const [extra, price] of [
      [{ price: '61250' }, '61250'],
      [{ price: 61250, prcie: '1' }, '61250'],
      [{}, undefined],
      [{ note: 'hi', ticker: 'BTCUSDT', type: 'fixed' }, undefined],
      [{ orderType: 'market' }, undefined],
    ] as [object, string | undefined][]) {
      it(`places ${JSON.stringify(extra)} at ${price ?? 'market'}`, async () => {
        const { posted, send } = setup()
        await send(action, extra)
        expect(posted).to.have.length(1)
        expect(posted[0].args[PRICE_ARG]).to.equal(price)
      })
    }
  })
}
