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
  boundVariableId,
  buildSignalLegSettings,
  MAX_SIGNAL_OPEN_DEALS,
  maxOpenDealsError,
  resolveBoundNumber,
  signalQuoteError,
  signalVars,
  resolveMaxOpenDeals,
  resolveSignalSettings,
  signalBotInputError,
  signalExecutionError,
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
  signalSettings: { quoteFilter: ['USDT'] },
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
        signalSettings: {
          quoteFilter: ['USDT'],
          allowPairs: 'BTCUSDT' as unknown as string[],
        },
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
      closeExecution: null,
    })
    expect(resolveSignalSettings({}, false).allowShort).to.equal(false)
    expect(
      resolveSignalSettings({ maxSignalAgeSec: 0 }, false, {
        allowShort: true,
      }),
    ).to.deep.include({ maxSignalAgeSec: 0, allowShort: true })
  })

  it('mirrors the entry / take profit / stop loss executions into both legs with their legacy fields', () => {
    const entryExecution = {
      mode: 'chase',
      repriceSec: 15,
      maxChasePerc: 0.5,
      timeoutSec: 60,
      // GraphQL sends unset fields as null: dropped.
      slices: null,
    }
    const tpExecution = { mode: 'market' }
    const slExecution = { mode: 'chase', repriceSec: 10, maxChasePerc: 1, timeoutSec: 35 }
    for (const strategy of [StrategyEnum.long, StrategyEnum.short]) {
      const leg = buildSignalLegSettings(
        input({ entryExecution, tpExecution, slExecution, useTp: true, tpPerc: '2' }),
        strategy,
      ) as unknown as Record<string, unknown>
      expect(leg.entryExecution).to.deep.equal({
        mode: 'chase',
        repriceSec: 15,
        maxChasePerc: 0.5,
        timeoutSec: 60,
      })
      // What the engine's order-type and timeout reads see.
      expect(leg.startOrderType).to.equal('LIMIT')
      expect(leg.notUseLimitReposition).to.equal(false)
      expect(leg.useLimitTimeout).to.equal(true)
      expect(leg.limitTimeout).to.equal('60')
      expect(leg.tpExecution).to.deep.equal({ mode: 'market' })
      expect(leg.closeOrderType).to.equal('MARKET')
      expect(leg.slExecution).to.deep.equal(slExecution)
    }
    const limit = buildSignalLegSettings(
      input({ entryExecution: { mode: 'limit', timeoutSec: 0 }, tpExecution: { mode: 'limit', timeoutSec: 30 } }),
      StrategyEnum.long,
    ) as unknown as Record<string, unknown>
    expect(limit.startOrderType).to.equal('LIMIT')
    expect(limit.notUseLimitReposition).to.equal(true)
    expect(limit.useLimitTimeout).to.equal(false)
    expect(limit.closeOrderType).to.equal('LIMIT')
    const market = buildSignalLegSettings(
      input({ entryExecution: { mode: 'market' }, startOrderType: 'LIMIT' }),
      StrategyEnum.long,
    ) as unknown as Record<string, unknown>
    // The execution wins over the old order type.
    expect(market.startOrderType).to.equal('MARKET')
    // Not sent: nothing written, the stored ones stay.
    const none = buildSignalLegSettings(input(), StrategyEnum.long) as unknown as Record<string, unknown>
    expect(none).to.not.have.property('entryExecution')
    expect(none).to.not.have.property('tpExecution')
    expect(none).to.not.have.property('slExecution')
    expect(none.startOrderType).to.equal('MARKET')
  })

  it('refuses an execution the stage cannot run', () => {
    expect(
      signalBotInputError(input({ tpExecution: { mode: 'chase' } })),
    ).to.match(/Take profit execution: chase is not available/)
    expect(
      signalBotInputError(input({ slExecution: { mode: 'limit' } })),
    ).to.match(/Stop loss execution: limit is not available/)
    expect(
      signalBotInputError(input({ entryExecution: { mode: 'chase', repriceSec: 1 } })),
    ).to.match(/Entry execution: repriceSec must be a number between 5 and 600/)
    expect(
      signalBotInputError({
        ...input(),
        signalSettings: {
          quoteFilter: ['USDT'],
          closeExecution: { mode: 'teleport' } as never,
        },
      }),
    ).to.match(/Signal close execution: mode must be one of/)
    expect(
      signalBotInputError(
        input({
          entryExecution: { mode: 'split', slices: 4, pace: 'twap', sliceIntervalSec: 30, sliceMode: 'chase', repriceSec: 10, maxChasePerc: 1, floorPerc: 0, onFloor: 'pause' },
          slExecution: { mode: 'market' },
        }),
      ),
    ).to.equal(undefined)
  })

  it('keeps the signal close execution: input, else the stored one, else market (null)', () => {
    const chase = { mode: 'chase' as const, repriceSec: 10, maxChasePerc: 1, timeoutSec: 35 }
    expect(resolveSignalSettings({ closeExecution: chase }, true).closeExecution).to.deep.equal(chase)
    expect(
      resolveSignalSettings({}, true, { closeExecution: chase }).closeExecution,
    ).to.deep.equal(chase)
    expect(resolveSignalSettings({}, true).closeExecution).to.equal(null)
  })

  it('mirrors the global-variable bindings into both legs (bindable paths only)', () => {
    const vars = {
      list: ['v1', 'v2', 'v3'],
      paths: [
        { path: 'maxNumberOfOpenDeals', variable: 'v1' },
        { path: 'tpPerc', variable: 'v2' },
        // Not a Signal Bot setting: dropped.
        { path: 'step', variable: 'v3' },
      ],
    }
    for (const strategy of [StrategyEnum.long, StrategyEnum.short]) {
      const leg = buildSignalLegSettings(
        { ...input(), vars },
        strategy,
      ) as unknown as Record<string, unknown>
      expect(leg.vars).to.deep.equal({
        list: ['v1', 'v2'],
        paths: [
          { path: 'maxNumberOfOpenDeals', variable: 'v1' },
          { path: 'tpPerc', variable: 'v2' },
        ],
      })
    }
    expect(signalVars(null)).to.equal(null)
    expect(signalVars({ list: ['x'], paths: [{ path: 'step', variable: 'x' }] })).to.equal(null)
    expect(boundVariableId(vars, 'tpPerc')).to.equal('v2')
    expect(boundVariableId(vars, 'slPerc')).to.equal(undefined)
  })

  it('a bound max open deals / size acts with the variable value when it is valid', () => {
    const deals = { integer: true, min: 1, max: MAX_SIGNAL_OPEN_DEALS }
    expect(resolveBoundNumber('2', '5', deals)).to.equal('5')
    expect(resolveBoundNumber('2', 7, deals)).to.equal('7')
    // Not a usable value: the stored one.
    for (const bad of ['', 'abc', '1.5', '0', '201', null, undefined]) {
      expect(resolveBoundNumber('2', bad as never, deals)).to.equal('2')
    }
    expect(resolveBoundNumber('20', '35.5', { min: Number.MIN_VALUE })).to.equal('35.5')
  })

  it('max open deals is at most 200, as in the bot form', () => {
    expect(maxOpenDealsError('200')).to.equal(undefined)
    expect(maxOpenDealsError('201')).to.match(/at most 200/)
  })

  it('a Signal Bot trades one quote currency: required, a single asset', () => {
    const withQuote = (q: unknown) => ({
      ...input(),
      signalSettings: { quoteFilter: q as string[] },
    })
    expect(signalBotInputError(withQuote(['USDT']))).to.equal(undefined)
    expect(signalBotInputError(withQuote(['USDT', 'usdc']))).to.match(/one quote currency/)
    expect(signalBotInputError(withQuote(['USDT', 'usdt']))).to.equal(undefined)
    expect(signalBotInputError(withQuote([]))).to.match(/Pick the quote currency/)
    expect(signalBotInputError({ ...input(), signalSettings: {} })).to.match(/Pick the quote/)
    // A bot saved before the quote was asked for may keep none.
    expect(
      signalBotInputError(withQuote([]), { requireQuote: false }),
    ).to.equal(undefined)
    expect(signalQuoteError('USDT', true)).to.match(/must be a list/)
  })
})

describe('spec 408 §11 — Signal Bots do not trail', () => {
  it('a trailing entry (or any trail field) is refused with a plain message', () => {
    expect(
      signalExecutionError('entry', { mode: 'market', trail: true }),
    ).to.equal(
      "Entry execution: Signal Bots follow their strategy's entries; trailing is not available",
    )
    expect(signalExecutionError('entry', { mode: 'market', trailPerc: 1 })).to.match(
      /trailing is not available/,
    )
    expect(signalExecutionError('entry', { mode: 'market', trail: false })).to.equal(
      undefined,
    )
    expect(signalExecutionError('entry', { mode: 'market', trail: null })).to.equal(
      undefined,
    )
  })
})
