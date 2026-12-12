process.env.NODE_ENV = 'testing'

/**
 * Spec 419 — an indicator condition can read another pair or exchange.
 *
 * Run: npm test  (mocha, src/**\/*.spec.ts)
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  CloseConditionEnum,
  DCAConditionEnum,
  ExchangeEnum,
  ExchangeIntervals,
  IndicatorAction,
  IndicatorEnum,
  IndicatorSection,
  MAEnum,
  ScaleDcaTypeEnum,
  SessionRuleEnum,
} from '../../../types'
import type { DCABotSettings, SettingsIndicators } from '../../../types'
import {
  distinctSourceSeries,
  indicatorSourceAllowed,
  indicatorSourceErrors,
  indicatorSubscriptionSource,
  normalizeIndicatorSource,
  prepareIndicatorSources,
  readsDynamicLevels,
  SOURCE_EXCHANGES,
} from './source'
import { dynamicArFlags } from '../../utils/dynamicArIndicator'
import { filterIndicatorIntervalsByExchange } from '..'

const ind = (over: Partial<SettingsIndicators> = {}): SettingsIndicators =>
  ({
    type: IndicatorEnum.rsi,
    uuid: 'u1',
    groupId: 'g1',
    indicatorLength: 14,
    indicatorValue: '30',
    indicatorInterval: ExchangeIntervals.oneH,
    indicatorAction: IndicatorAction.startDeal,
    ...over,
  }) as SettingsIndicators

const plain = {} as Partial<DCABotSettings>
const scaleAr = {
  useDca: true,
  dcaCondition: DCAConditionEnum.percentage,
  scaleDcaType: ScaleDcaTypeEnum.atr,
} as Partial<DCABotSettings>
const tpAr = {
  useTp: true,
  dealCloseCondition: CloseConditionEnum.dynamicAr,
} as Partial<DCABotSettings>
const slAr = {
  useSl: true,
  dealCloseConditionSL: CloseConditionEnum.dynamicAr,
} as Partial<DCABotSettings>
const noFlags = { scaleAr: false, tpAr: false, slAr: false }

describe('spec 419 — indicator data source', () => {
  describe('one rule with @gainium/backtester', () => {
    // The backtester (server + browser backtests) carries its own copy of the
    // §4 rule. Once the installed build exports it, the two must agree on
    // every (type, action, section, dynamic flags) combination.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const bt = require('@gainium/backtester') as {
      indicatorSourceAllowed?: (
        i: Pick<SettingsIndicators, 'type' | 'indicatorAction' | 'section'>,
        settings: Partial<DCABotSettings>,
      ) => boolean
    }
    const it_ = bt.indicatorSourceAllowed ? it : it.skip
    it_('agrees with the backtester on every combination', () => {
      const settingsList: Partial<DCABotSettings>[] = [
        plain,
        scaleAr,
        tpAr,
        slAr,
        { ...scaleAr, ...tpAr, ...slAr },
        { ...scaleAr, dcaCondition: DCAConditionEnum.indicators },
      ]
      const sections = [undefined, ...Object.values(IndicatorSection)]
      for (const type of Object.values(IndicatorEnum))
        for (const indicatorAction of Object.values(IndicatorAction))
          for (const section of sections)
            for (const settings of settingsList) {
              const i = ind({ type, indicatorAction, section })
              expect(
                indicatorSourceAllowed(i, settings),
                `${type} ${indicatorAction} ${section} ${JSON.stringify(settings)}`,
              ).to.equal(bt.indicatorSourceAllowed!(i, settings))
            }
    })
  })

  describe('dynamicArFlags mirrors the engine derivation', () => {
    it('scaleAr: percentage (or unset) dcaCondition + atr/adr + useDca', () => {
      expect(dynamicArFlags(scaleAr).scaleAr).to.equal(true)
      expect(
        dynamicArFlags({ ...scaleAr, dcaCondition: undefined }).scaleAr,
      ).to.equal(true)
      expect(
        dynamicArFlags({ ...scaleAr, scaleDcaType: ScaleDcaTypeEnum.adr })
          .scaleAr,
      ).to.equal(true)
      expect(dynamicArFlags({ ...scaleAr, useDca: false }).scaleAr).to.equal(
        false,
      )
      expect(
        dynamicArFlags({
          ...scaleAr,
          dcaCondition: DCAConditionEnum.indicators,
        }).scaleAr,
      ).to.equal(false)
    })
    it('tpAr / slAr need the switch on and dynamicAr', () => {
      expect(dynamicArFlags(tpAr).tpAr).to.equal(true)
      expect(dynamicArFlags({ ...tpAr, useTp: false }).tpAr).to.equal(false)
      expect(dynamicArFlags(slAr).slAr).to.equal(true)
      expect(dynamicArFlags({ ...slAr, useSl: false }).slAr).to.equal(false)
    })
  })

  describe('§4 indicatorSourceAllowed', () => {
    it('allows an ordinary candle indicator on every action', () => {
      for (const a of [
        IndicatorAction.startDeal,
        IndicatorAction.closeDeal,
        IndicatorAction.startDca,
        IndicatorAction.startBot,
        IndicatorAction.stopBot,
      ]) {
        expect(indicatorSourceAllowed(ind({ indicatorAction: a }), plain)).to.be
          .true
      }
    })
    it('refuses riskReward always', () => {
      expect(
        indicatorSourceAllowed(
          ind({ indicatorAction: IndicatorAction.riskReward }),
          plain,
        ),
      ).to.be.false
    })
    it('refuses startDca only when the ladder scales on ATR/ADR', () => {
      const i = ind({
        type: IndicatorEnum.atr,
        indicatorAction: IndicatorAction.startDca,
        section: IndicatorSection.dca,
      })
      expect(indicatorSourceAllowed(i, plain)).to.be.true
      expect(indicatorSourceAllowed(i, scaleAr)).to.be.false
    })
    it('refuses a TP closeDeal when tpAr, an SL closeDeal when slAr', () => {
      const tp = ind({ indicatorAction: IndicatorAction.closeDeal })
      const sl = ind({
        indicatorAction: IndicatorAction.closeDeal,
        section: IndicatorSection.sl,
      })
      expect(indicatorSourceAllowed(tp, tpAr)).to.be.false
      expect(indicatorSourceAllowed(sl, tpAr)).to.be.true
      expect(indicatorSourceAllowed(sl, slAr)).to.be.false
      expect(indicatorSourceAllowed(tp, slAr)).to.be.true
    })
    it('refuses types with no candle room', () => {
      for (const type of [
        IndicatorEnum.unpnl,
        IndicatorEnum.bullBear,
        IndicatorEnum.ic,
      ]) {
        expect(indicatorSourceAllowed(ind({ type }), plain), type).to.be.false
      }
      expect(
        indicatorSourceAllowed(
          ind({ type: IndicatorEnum.session, sessionRule: SessionRuleEnum.in }),
          plain,
        ),
      ).to.be.false
      // every Session, Price levels included (same set as the backtester)
      expect(
        indicatorSourceAllowed(
          ind({
            type: IndicatorEnum.session,
            sessionRule: SessionRuleEnum.levels,
          }),
          plain,
        ),
      ).to.be.false
    })
    it('readsDynamicLevels is the engine rrOrAr predicate', () => {
      const flags = dynamicArFlags({ ...scaleAr, ...tpAr })
      expect(
        readsDynamicLevels(
          ind({ indicatorAction: IndicatorAction.startDca }),
          flags,
        ),
      ).to.be.true
      expect(
        readsDynamicLevels(
          ind({ indicatorAction: IndicatorAction.closeDeal }),
          flags,
        ),
      ).to.be.true
      expect(
        readsDynamicLevels(
          ind({
            indicatorAction: IndicatorAction.closeDeal,
            section: IndicatorSection.sl,
          }),
          flags,
        ),
      ).to.be.false
    })
  })

  describe('§3 indicatorSubscriptionSource', () => {
    it('no source: the bot pair and exchange', () => {
      expect(
        indicatorSubscriptionSource(
          ind(),
          'XRPUSDT',
          ExchangeEnum.binance,
          noFlags,
        ),
      ).to.deep.equal({
        symbol: 'XRPUSDT',
        exchange: ExchangeEnum.binance,
        sourced: false,
      })
    })
    it('another pair on the same exchange', () => {
      expect(
        indicatorSubscriptionSource(
          ind({ sourceSymbol: 'BTCUSDT' }),
          'XRPUSDT',
          ExchangeEnum.paperBinance,
          noFlags,
        ),
      ).to.deep.equal({
        symbol: 'BTCUSDT',
        exchange: ExchangeEnum.paperBinance,
        sourced: true,
      })
    })
    it('the same coin on another exchange', () => {
      expect(
        indicatorSubscriptionSource(
          ind({ sourceSymbol: 'BTCUSD', sourceExchange: ExchangeEnum.bybit }),
          'BTCUSDT',
          ExchangeEnum.bitget,
          noFlags,
        ),
      ).to.deep.equal({
        symbol: 'BTCUSD',
        exchange: ExchangeEnum.bybit,
        sourced: true,
      })
    })
    it("a source equal to a paper bot's own pair on the real exchange is not sourced", () => {
      const s = indicatorSubscriptionSource(
        ind({ sourceSymbol: 'BTCUSDT', sourceExchange: ExchangeEnum.binance }),
        'BTCUSDT',
        ExchangeEnum.paperBinance,
        noFlags,
      )
      expect(s.sourced).to.equal(false)
    })
    it('ignores a stored source on a refused use, with a reason', () => {
      const s = indicatorSubscriptionSource(
        ind({
          sourceSymbol: 'BTCUSDT',
          indicatorAction: IndicatorAction.riskReward,
        }),
        'XRPUSDT',
        ExchangeEnum.binance,
        noFlags,
      )
      expect(s.symbol).to.equal('XRPUSDT')
      expect(s.exchange).to.equal(ExchangeEnum.binance)
      expect(s.sourced).to.equal(false)
      expect(s.ignored).to.be.a('string')
    })
    it('ignores a dynamic-TP ATR source when tpAr', () => {
      const s = indicatorSubscriptionSource(
        ind({
          type: IndicatorEnum.atr,
          sourceSymbol: 'BTCUSDT',
          indicatorAction: IndicatorAction.closeDeal,
        }),
        'XRPUSDT',
        ExchangeEnum.binance,
        { ...noFlags, tpAr: true },
      )
      expect(s.symbol).to.equal('XRPUSDT')
      expect(s.ignored).to.be.a('string')
    })
    it('ignores sourceExchange without sourceSymbol', () => {
      const s = indicatorSubscriptionSource(
        ind({ sourceExchange: ExchangeEnum.bybit }),
        'XRPUSDT',
        ExchangeEnum.binance,
        noFlags,
      )
      expect(s.exchange).to.equal(ExchangeEnum.binance)
      expect(s.ignored).to.be.a('string')
    })
  })

  describe('§2 rule 2 normalizeIndicatorSource', () => {
    it("drops a source equal to a single-pair bot's own pair and exchange", () => {
      const out = normalizeIndicatorSource(
        ind({ sourceSymbol: 'XRPUSDT', sourceExchange: ExchangeEnum.binance }),
        ExchangeEnum.paperBinance,
        ['XRPUSDT'],
      )
      expect(out).to.not.have.property('sourceSymbol')
      expect(out).to.not.have.property('sourceExchange')
    })
    it('keeps a source equal to one pair of a multi-pair bot', () => {
      const out = normalizeIndicatorSource(
        ind({ sourceSymbol: 'XRPUSDT' }),
        ExchangeEnum.binance,
        ['XRPUSDT', 'ADAUSDT'],
      )
      expect(out.sourceSymbol).to.equal('XRPUSDT')
    })
    it('drops a redundant sourceExchange, keeps the pair', () => {
      const out = normalizeIndicatorSource(
        ind({ sourceSymbol: 'BTCUSDT', sourceExchange: ExchangeEnum.binance }),
        ExchangeEnum.binance,
        ['XRPUSDT'],
      )
      expect(out.sourceSymbol).to.equal('BTCUSDT')
      expect(out).to.not.have.property('sourceExchange')
    })
    it('removes blank / null fields', () => {
      const out = normalizeIndicatorSource(
        ind({
          sourceSymbol: '  ',
          sourceExchange: null as unknown as ExchangeEnum,
        }),
        ExchangeEnum.binance,
        ['XRPUSDT'],
      )
      expect(out).to.not.have.property('sourceSymbol')
      expect(out).to.not.have.property('sourceExchange')
    })
    it('returns the same object when there is no source', () => {
      const i = ind()
      expect(normalizeIndicatorSource(i, ExchangeEnum.binance, ['X'])).to.equal(
        i,
      )
    })
  })

  describe('§5 indicatorSourceErrors', () => {
    const errs = (
      i: Partial<SettingsIndicators>,
      settings: Partial<DCABotSettings> = plain,
    ) =>
      indicatorSourceErrors(
        { ...settings, indicators: [ind(i)] },
        filterIndicatorIntervalsByExchange,
      )
    it('accepts a valid source', () => {
      expect(errs({ sourceSymbol: 'BTCUSDT' })).to.deep.equal([])
      expect(
        errs({ sourceSymbol: 'BTCUSD', sourceExchange: ExchangeEnum.bybit }),
      ).to.deep.equal([])
    })
    it('rejects sourceExchange without sourceSymbol', () => {
      expect(errs({ sourceExchange: ExchangeEnum.bybit })).to.have.length(1)
    })
    it('rejects a paper sourceExchange', () => {
      expect(
        errs({
          sourceSymbol: 'BTCUSDT',
          sourceExchange: ExchangeEnum.paperBinance,
        }),
      ).to.have.length(1)
      expect(SOURCE_EXCHANGES).to.not.include(ExchangeEnum.paperBinance)
    })
    it('rejects a source on refused uses', () => {
      expect(
        errs({
          sourceSymbol: 'BTCUSDT',
          indicatorAction: IndicatorAction.riskReward,
        }),
      ).to.have.length(1)
      expect(
        errs(
          {
            type: IndicatorEnum.atr,
            sourceSymbol: 'BTCUSDT',
            indicatorAction: IndicatorAction.startDca,
          },
          scaleAr,
        ),
      ).to.have.length(1)
      expect(
        errs(
          {
            sourceSymbol: 'BTCUSDT',
            indicatorAction: IndicatorAction.closeDeal,
            section: IndicatorSection.sl,
          },
          slAr,
        ),
      ).to.have.length(1)
      expect(
        errs({ type: IndicatorEnum.unpnl, sourceSymbol: 'BTCUSDT' }),
      ).to.have.length(1)
    })
    it('rejects a symbol with spaces', () => {
      expect(errs({ sourceSymbol: 'BTC USDT' })).to.have.length(1)
    })
    it('rejects an interval the source exchange does not support', () => {
      // Kraken USD-M has no 3m candles; Binance does.
      expect(
        errs({
          indicatorInterval: ExchangeIntervals.threeM,
          sourceSymbol: 'PF_XBTUSD',
          sourceExchange: ExchangeEnum.krakenUsdm,
        }),
      ).to.have.length(1)
      expect(
        errs({
          indicatorInterval: ExchangeIntervals.threeM,
          sourceSymbol: 'BTCUSDT',
          sourceExchange: ExchangeEnum.binance,
        }),
      ).to.deep.equal([])
    })
    it('checks the MA-crossing child interval too', () => {
      expect(
        errs({
          type: IndicatorEnum.ma,
          maCrossingValue: MAEnum.ema,
          maCrossingInterval: ExchangeIntervals.threeM,
          sourceSymbol: 'PF_XBTUSD',
          sourceExchange: ExchangeEnum.krakenUsdm,
        }),
      ).to.have.length(1)
    })
    it('ignores indicators without a source', () => {
      expect(
        errs({ indicatorAction: IndicatorAction.riskReward }),
      ).to.deep.equal([])
    })
  })

  describe('prepareIndicatorSources (save path)', () => {
    it('normalises, then refuses with one reason', () => {
      const ok = prepareIndicatorSources(
        {
          pair: ['XRPUSDT'],
          indicators: [ind({ sourceSymbol: 'XRPUSDT' })],
        } as Partial<DCABotSettings>,
        ExchangeEnum.binance,
      )
      expect(ok.reason).to.equal(null)
      expect(ok.settings.indicators?.[0]).to.not.have.property('sourceSymbol')
      const bad = prepareIndicatorSources(
        {
          ...tpAr,
          pair: ['XRPUSDT'],
          indicators: [
            ind({
              sourceSymbol: 'BTCUSDT',
              indicatorAction: IndicatorAction.closeDeal,
            }),
          ],
        } as Partial<DCABotSettings>,
        ExchangeEnum.binance,
      )
      expect(bad.reason).to.match(/^Indicator data source: /)
    })
  })

  describe('§6 distinctSourceSeries (backtest credit)', () => {
    it('lists each (symbol, real exchange, interval) once', () => {
      const series = distinctSourceSeries(
        {
          pair: ['XRPUSDT', 'ADAUSDT'],
          indicators: [
            ind({ uuid: 'a', sourceSymbol: 'BTCUSDT' }),
            ind({ uuid: 'b', sourceSymbol: 'BTCUSDT' }),
            ind({
              uuid: 'c',
              sourceSymbol: 'BTCUSDT',
              indicatorInterval: ExchangeIntervals.fourH,
            }),
            ind({ uuid: 'd' }),
            ind({
              uuid: 'e',
              sourceSymbol: 'ETHUSDT',
              indicatorAction: IndicatorAction.riskReward,
            }),
          ],
        } as Partial<DCABotSettings>,
        ExchangeEnum.paperBinance,
      )
      expect(series).to.deep.equal([
        {
          symbol: 'BTCUSDT',
          exchange: ExchangeEnum.binance,
          interval: ExchangeIntervals.oneH,
        },
        {
          symbol: 'BTCUSDT',
          exchange: ExchangeEnum.binance,
          interval: ExchangeIntervals.fourH,
        },
      ])
    })
    it('an identity source on a single-pair bot costs nothing', () => {
      expect(
        distinctSourceSeries(
          {
            pair: ['XRPUSDT'],
            indicators: [ind({ sourceSymbol: 'XRPUSDT' })],
          } as Partial<DCABotSettings>,
          ExchangeEnum.binance,
        ),
      ).to.deep.equal([])
    })
  })
})
