process.env.NODE_ENV = 'testing'

/**
 * Spec 347 — one Signal Bot form, mirrored into two DCA legs with the
 * forced settings a Signal Bot must have.
 *
 * Run: `npm test` (mocha) from `core/`.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  CloseConditionEnum,
  DCATypeEnum,
  ExchangeEnum,
  StartConditionEnum,
  StrategyEnum,
} from '../../../types'
import {
  buildSignalLegSettings,
  maxOpenDealsError,
  resolveMaxOpenDeals,
  resolveSignalSettings,
  signalBotInputError,
  type SignalBotInput,
} from './signalLegSettings'

const input = (
  over: Partial<Record<keyof SignalBotInput['settings'], unknown>> = {},
): SignalBotInput => ({
  name: ' My signals ',
  exchange: ExchangeEnum.paperBinance,
  exchangeUUID: 'acct',
  pair: ['BTCUSDT', 'ETHUSDT'],
  settings: { baseOrderSize: '20', ...over } as SignalBotInput['settings'],
})

describe('spec 347 — Signal Bot leg settings', () => {
  it('mirrors one form into a long and a short leg', () => {
    const long = buildSignalLegSettings(input(), StrategyEnum.long)
    const short = buildSignalLegSettings(input(), StrategyEnum.short)
    expect(long.strategy).to.equal(StrategyEnum.long)
    expect(short.strategy).to.equal(StrategyEnum.short)
    const { strategy: _l, ...a } = long
    const { strategy: _s, ...b } = short
    expect(a).to.deep.equal(b)
    expect(long.name).to.equal('My signals')
  })

  it('forces the Signal Bot shape', () => {
    const leg = buildSignalLegSettings(input(), StrategyEnum.long)
    expect(leg.type).to.equal(DCATypeEnum.signal)
    expect(leg.useDca).to.equal(false)
    expect(leg.startCondition).to.equal(StartConditionEnum.tradingviewSignals)
    expect(leg.useMulti).to.equal(true)
    expect(leg.maxDealsPerPair).to.equal('1')
    expect(leg.indicators).to.deep.equal([])
    expect(leg.cooldownAfterDealStart).to.equal(false)
    expect(leg.cooldownAfterDealStop).to.equal(false)
    // Max open deals: absent = 1 (no longer the pair count).
    expect(leg.maxNumberOfOpenDeals).to.equal('1')
    expect(
      buildSignalLegSettings(
        input({ maxNumberOfOpenDeals: '4' }),
        StrategyEnum.long,
      ).maxNumberOfOpenDeals,
    ).to.equal('4')
    // TP off: signals close the deal.
    expect(leg.useTp).to.equal(false)
    expect(leg.dealCloseCondition).to.equal(CloseConditionEnum.webhook)
  })

  it('keeps optional TP / SL (SL stored negative)', () => {
    const leg = buildSignalLegSettings(
      input({ useTp: true, tpPerc: '3', useSl: true, slPerc: '5' }),
      StrategyEnum.short,
    )
    expect(leg).to.deep.include({
      useTp: true,
      tpPerc: '3',
      useSl: true,
      slPerc: '-5',
    })
    expect(leg.dealCloseCondition).to.equal(CloseConditionEnum.tp)
  })

  it('futures fields only on futures', () => {
    expect(
      buildSignalLegSettings(input(), StrategyEnum.long).leverage,
    ).to.equal(undefined)
    const f = buildSignalLegSettings(
      input({ futures: true, leverage: 3 }),
      StrategyEnum.long,
    )
    expect(f).to.deep.include({ futures: true, leverage: 3 })
  })

  it('max open deals is a whole number of 1 or more (empty is an error)', () => {
    for (const bad of ['', ' ', '0', '-1', '1.5', 'abc', '2x']) {
      expect(maxOpenDealsError(bad), bad).to.match(/whole number of 1 or more/)
      expect(
        signalBotInputError(input({ maxNumberOfOpenDeals: bad })),
      ).to.match(/Max open deals/)
    }
    for (const good of [undefined, null, '1', '7', ' 12 ', 3]) {
      expect(maxOpenDealsError(good), `${good}`).to.equal(undefined)
    }
    expect(resolveMaxOpenDeals(undefined)).to.equal('1')
    expect(resolveMaxOpenDeals(' 12 ')).to.equal('12')
  })

  it('filters: cleaned, quote upper-cased, an explicit empty list clears', () => {
    const r = resolveSignalSettings(
      {
        quoteFilter: ['usdt', 'usdt', ' '],
        allowPairs: ['BTCUSDT'],
        blockPairs: [],
      },
      true,
      { blockPairs: ['ETHUSDT'] },
    )
    expect(r).to.deep.include({
      pairsFromSignal: true,
      quoteFilter: ['USDT'],
      allowPairs: ['BTCUSDT'],
      blockPairs: [],
    })
    expect(
      resolveSignalSettings({}, true, { blockPairs: ['ETHUSDT'] }).blockPairs,
    ).to.deep.equal(['ETHUSDT'])
    expect(
      signalBotInputError({
        ...input(),
        signalSettings: { allowPairs: 'BTCUSDT' as unknown as string[] },
      }),
    ).to.match(/allowPairs must be a list/)
  })

  it('validates the form', () => {
    expect(signalBotInputError(input())).to.equal(undefined)
    expect(signalBotInputError({ ...input(), name: ' ' })).to.match(/Name/)
    // Pairs come from the signal: a bot may start with none.
    expect(signalBotInputError({ ...input(), pair: [] })).to.equal(undefined)
    expect(signalBotInputError({ ...input(), pair: undefined })).to.equal(
      undefined,
    )
    expect(signalBotInputError(input({ baseOrderSize: '0' }))).to.match(
      /Order size/,
    )
    expect(signalBotInputError(input({ useTp: true, tpPerc: '' }))).to.match(
      /Take profit/,
    )
  })

  it('fills behaviour defaults: allowShort follows futures', () => {
    expect(resolveSignalSettings(undefined, true)).to.deep.equal({
      allowShort: true,
      openOnReconcile: false,
      reverseOnOpposite: true,
      maxSignalAgeSec: 120,
      sizeFromSignal: false,
      pairsFromSignal: true,
      quoteFilter: [],
      allowPairs: [],
      blockPairs: [],
    })
    expect(resolveSignalSettings({}, false).allowShort).to.equal(false)
    expect(
      resolveSignalSettings({ maxSignalAgeSec: 0 }, false, {
        allowShort: true,
      }),
    ).to.deep.include({ maxSignalAgeSec: 0, allowShort: true })
  })
})
