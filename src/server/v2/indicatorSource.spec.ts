/**
 * Spec 419 §5 — /api/v2 validation of an indicator data source.
 *
 * Run: npm test  (mocha, src/**\/*.spec.ts)
 */
import { expect } from 'chai'
import { applyIndicatorSettingsUpdate } from './validators/indicatorUpdate'
import { indicatorConsistencyErrors } from './validators/logic'
import {
  indicatorCoreConfig,
  validateNestedObjects,
} from './validators/bots/config'
import { DCA_FORM_DEFAULTS } from './botDefaults'
import {
  CloseConditionEnum,
  DCABotSettings,
  ExchangeEnum,
  ExchangeIntervals,
  IndicatorAction,
  IndicatorEnum,
  IndicatorsLogicEnum,
  SettingsIndicators,
  StartConditionEnum,
  StatusEnum,
} from '../../../types'

const rsi = (over: Partial<SettingsIndicators> = {}) =>
  ({
    type: IndicatorEnum.rsi,
    uuid: 'r1',
    groupId: 'g1',
    indicatorLength: 14,
    indicatorValue: '30',
    indicatorCondition: 'lt',
    indicatorInterval: ExchangeIntervals.oneH,
    indicatorAction: IndicatorAction.startDeal,
    ...over,
  }) as unknown as SettingsIndicators

const tiBot = (): DCABotSettings =>
  ({
    ...DCA_FORM_DEFAULTS,
    startCondition: StartConditionEnum.ti,
    indicators: [rsi()],
    indicatorGroups: [
      {
        id: 'g1',
        logic: IndicatorsLogicEnum.and,
        action: IndicatorAction.startDeal,
      },
    ],
  }) as unknown as DCABotSettings

const messages = (errors: [string, string][]) => errors.map(([, m]) => m)

describe('spec 419 — /api/v2 indicator data source', () => {
  it('indicatorCoreConfig accepts both fields and refuses a paper exchange', () => {
    expect(
      validateNestedObjects(
        [rsi({ sourceSymbol: 'BTCUSD', sourceExchange: ExchangeEnum.bybit })],
        'indicators',
        indicatorCoreConfig,
      ),
    ).to.deep.equal([])
    expect(
      validateNestedObjects(
        [
          rsi({
            sourceSymbol: 'BTCUSDT',
            sourceExchange: ExchangeEnum.paperBinance,
          }),
        ],
        'indicators',
        indicatorCoreConfig,
      ),
    ).to.have.length.greaterThan(0)
  })

  it('indicatorConsistencyErrors: no sourceExchange without sourceSymbol', () => {
    const errs = indicatorConsistencyErrors({
      ...tiBot(),
      indicators: [rsi({ sourceExchange: ExchangeEnum.bybit })],
    })
    expect(messages(errs).join('\n')).to.match(
      /sourceExchange needs sourceSymbol/,
    )
  })

  it('an update that sets a valid source is accepted', () => {
    const r = applyIndicatorSettingsUpdate(tiBot(), {
      indicators: [rsi({ sourceSymbol: 'BTCUSDT' })],
    })
    expect(r.status).to.equal(StatusEnum.ok)
  })

  it('an update that sources a dynamic-TP indicator is refused', () => {
    const current = {
      ...tiBot(),
      useTp: true,
      dealCloseCondition: CloseConditionEnum.dynamicAr,
    } as DCABotSettings
    const r = applyIndicatorSettingsUpdate(current, {
      indicators: [
        rsi(),
        rsi({
          uuid: 'atr',
          type: IndicatorEnum.atr,
          groupId: '',
          indicatorAction: IndicatorAction.closeDeal,
          sourceSymbol: 'BTCUSDT',
        }),
      ],
    })
    expect(r.status).to.equal(StatusEnum.notok)
    if (r.status !== StatusEnum.notok) return
    expect(messages(r.errors).join('\n')).to.match(/cannot read another pair/)
  })

  it('an interval the source exchange lacks is refused', () => {
    const errs = indicatorConsistencyErrors({
      ...tiBot(),
      indicators: [
        rsi({
          indicatorInterval: ExchangeIntervals.threeM,
          sourceSymbol: 'PF_XBTUSD',
          sourceExchange: ExchangeEnum.krakenUsdm,
        }),
      ],
    })
    expect(messages(errs).join('\n')).to.match(/not supported by krakenUsdm/)
  })
})
