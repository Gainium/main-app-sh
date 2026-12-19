import {
  BaseSlOnEnum,
  BotMarginTypeEnum,
  BotStartTypeEnum,
  BotStatusEnum,
  LWConditionEnum,
  OTELegEnum,
  ADXModeEnum,
  CloseConditionEnum,
  CloseDCATypeEnum,
  BaseFundingEnum,
  ComboTpBase,
  CooldownOptionsEnum,
  CooldownStopTriggerEnum,
  CooldownUnits,
  DCAConditionEnum,
  DCATypeEnum,
  DcaVolumeRequiredChangeRef,
  DCAVolumeType,
  DynamicPriceFilterDirectionEnum,
  DynamicPriceFilterPriceTypeEnum,
  IndicatorsLogicEnum,
  IndicatorStartConditionEnum,
  OrderSizeTypeEnum,
  OrderTypeEnum,
  PairPrioritizationEnum,
  RiskSlTypeEnum,
  RRSlTypeEnum,
  ScaleDcaTypeEnum,
  StartConditionEnum,
  StrategyEnum,
  TerminalDealTypeEnum,
  VolumeValueEnum,
  SettingsIndicatorGroup,
  MultiTP,
  DCACustom,
  IndicatorAction,
  IndicatorSection,
  IndicatorEnum,
  ExchangeIntervals,
  TradingviewAnalysisSignalEnum,
  TradingviewAnalysisConditionEnum,
  MAEnum,
  SMOOTHING_VALUES,
  SmoothingCompareEnum,
  BBCrossingEnum,
  rsiValueEnum,
  rsiValue2Enum,
  SRCrossingEnum,
  StochRangeEnum,
  ECDTriggerEnum,
  DivTypeEnum,
  STConditionEnum,
  PCConditionEnum,
  ppValueEnum,
  ppValueTypeEnum,
  RangeType,
  DCValueEnum,
  OBFVGValueEnum,
  OBFVGRefEnum,
  TrendFilterOperatorEnum,
  SessionRuleEnum,
  SessionLevelEnum,
} from '../../../../../types'
import { CONDITION_INDICATOR_TYPES } from '../../../../indicators/conditions/catalog'
import {
  SOURCE_EXCHANGES,
  SOURCE_SYMBOL_MAX_LENGTH,
} from '../../../../indicators/conditions/source'
import {
  KDJLineEnum as IndicatorsKDJLineEnum,
  VWAPAnchorEnum as IndicatorsVWAPAnchorEnum,
  VWAPLineEnum as IndicatorsVWAPLineEnum,
  CandleSourceEnum as IndicatorsCandleSourceEnum,
  CandleColorEnum as IndicatorsCandleColorEnum,
  CandleTriggerEnum as IndicatorsCandleTriggerEnum,
  OBSideEnum as IndicatorsOBSideEnum,
  OBLevelEnum as IndicatorsOBLevelEnum,
  SqzSignalEnum as IndicatorsSqzSignalEnum,
  SqzMomentumEnum as IndicatorsSqzMomentumEnum,
  SessionLevelsActiveEnum as IndicatorsSessionLevelsActiveEnum,
  PCCompareEnum as IndicatorsPCCompareEnum,
  OBV_MA_TYPES,
  OBV_MAX_MA_LENGTH,
  CMF_MAX_LENGTH,
  CHOP_MAX_LENGTH,
} from '@gainium/indicators'
import {
  COMBO_FORM_DEFAULTS,
  DCA_FORM_DEFAULTS,
  GRID_FORM_DEFAULTS,
} from '../../botDefaults'

/**
 * MA types for the Bollinger, MACD and Keltner averages. McGinley Dynamic,
 * KAMA, ALMA and LSMA are Moving Average / MA Ratio types only: those
 * indicators' classes would compute them as an EMA.
 */
const MA_ONLY_TYPES: string[] = [
  MAEnum.mcginley,
  MAEnum.kama,
  MAEnum.alma,
  MAEnum.lsma,
]
const BASIS_MA_TYPES = Object.values(MAEnum).filter(
  (t) => !MA_ONLY_TYPES.includes(t),
)

/** Conditions that compare against one value — `bw` needs two. */
const SINGLE_VALUE_CONDITIONS = Object.values(
  IndicatorStartConditionEnum,
).filter((c) => c !== IndicatorStartConditionEnum.bw)

export type ValidationResult<T> = {
  valid: boolean
  errors: [string, string][]
  data: T
}

export enum ValidatorsEnum {
  shouldBeString = 'shouldBeString',
  shouldBeNumber = 'shouldBeNumber',
  shouldBeBoolean = 'shouldBeBoolean',
  shouldBeArray = 'shouldBeArray',
  shouldBeValidEnumValue = 'shouldBeValidEnumValue',
  shouldBePositive = 'shouldBePositive',
  shouldBeNonNegative = 'shouldBeNonNegative',
  shouldBeInteger = 'shouldBeInteger',
  canBeEmptyString = 'canBeEmptyString',
  shouldBeValidNumber = 'shouldBeValidNumber',
  shouldBeNegative = 'shouldBeNegative',
  shouldBeDateString = 'shouldBeDateString',
}

export const maxStringLength = 200
export const maxPrecision = 12

// Field configurations for nested arrays
export type NestedFieldConfig = {
  required?: boolean
  validators: ValidatorsEnum[]
  enum?: readonly string[]
  min?: number
  max?: number
  maxPrecision?: number
  maxLength?: number
}

export const multiTPConfig: Record<keyof MultiTP, NestedFieldConfig> = {
  target: {
    required: true,
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    maxPrecision: 8,
  },
  amount: {
    required: true,
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 0,
    max: 100,
    maxPrecision: 2,
  },
  uuid: {
    required: true,
    validators: [ValidatorsEnum.shouldBeString],
    maxLength: 100,
  },
  fixed: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.canBeEmptyString,
      ValidatorsEnum.shouldBeValidNumber,
    ],
    maxPrecision: 8,
  },
}

export const dcaCustomConfig: Record<keyof DCACustom, NestedFieldConfig> = {
  step: {
    required: true,
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    maxPrecision: 4,
  },
  size: {
    required: true,
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    maxPrecision: 8,
  },
  uuid: {
    required: true,
    validators: [ValidatorsEnum.shouldBeString],
    maxLength: 100,
  },
}

export const indicatorGroupConfig: Record<
  keyof SettingsIndicatorGroup,
  NestedFieldConfig
> = {
  id: {
    required: true,
    validators: [ValidatorsEnum.shouldBeString],
    maxLength: 100,
  },
  logic: {
    required: true,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(IndicatorsLogicEnum),
  },
  action: {
    required: true,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(IndicatorAction),
  },
  section: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(IndicatorSection),
  },
  join: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(IndicatorsLogicEnum),
  },
  dcaLevel: {
    required: false,
    validators: [ValidatorsEnum.shouldBeString],
    maxLength: 100,
  },
}

// Complete field configuration for indicators
export const indicatorCoreConfig: Record<string, NestedFieldConfig> = {
  // Required fields
  type: {
    required: true,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: CONDITION_INDICATOR_TYPES,
  },
  indicatorLength: {
    required: true,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
    min: 1,
    max: 10000,
  },
  indicatorValue: {
    required: true,
    validators: [ValidatorsEnum.shouldBeString],
  },
  indicatorCondition: {
    required: true,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(IndicatorStartConditionEnum),
  },
  indicatorValue2: {
    required: false,
    validators: [ValidatorsEnum.shouldBeString],
  },
  indicatorInterval: {
    required: true,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(ExchangeIntervals),
  },
  groupId: {
    required: true,
    validators: [ValidatorsEnum.shouldBeString],
  },
  uuid: {
    required: true,
    validators: [ValidatorsEnum.shouldBeString],
    maxLength: 100,
  },
  indicatorAction: {
    required: true,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(IndicatorAction),
  },

  // Optional fields
  dcaLevel: {
    required: false,
    validators: [ValidatorsEnum.shouldBeString],
    maxLength: 100,
  },
  hideOnChart: {
    required: false,
    validators: [ValidatorsEnum.shouldBeBoolean],
  },
  // Spec 419: the series the indicator reads. Cross-field rules (no exchange
  // without a symbol, refused uses, intervals) are in indicatorSourceErrors.
  sourceSymbol: {
    required: false,
    validators: [ValidatorsEnum.shouldBeString],
    maxLength: SOURCE_SYMBOL_MAX_LENGTH,
  },
  sourceExchange: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: SOURCE_EXCHANGES,
  },
  signal: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(TradingviewAnalysisSignalEnum),
  },
  condition: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(TradingviewAnalysisConditionEnum),
  },
  checkLevel: {
    required: false,
    validators: [ValidatorsEnum.shouldBeNumber],
  },
  maType: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(MAEnum),
  },
  maCrossingValue: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(MAEnum),
  },
  maCrossingLength: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  maCrossingInterval: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(ExchangeIntervals),
  },
  maUUID: {
    required: false,
    validators: [ValidatorsEnum.shouldBeString],
    maxLength: 100,
  },
  bbCrossingValue: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(BBCrossingEnum),
  },
  stochSmoothK: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  stochSmoothD: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  stochUpper: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
    ],
  },
  stochLower: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
    ],
  },
  stochRSI: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  rsiValue: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(rsiValueEnum),
  },
  rsiValue2: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(rsiValue2Enum),
  },
  valueInsteadof: {
    required: false,
    validators: [ValidatorsEnum.shouldBeNumber],
  },
  leftBars: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBeNonNegative,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  rightBars: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBeNonNegative,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  srCrossingValue: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(SRCrossingEnum),
  },
  basePeriods: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  pumpPeriods: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  pump: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
    ],
  },
  interval: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  baseCrack: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
    ],
  },
  section: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(IndicatorSection),
  },
  psarStart: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
    ],
  },
  psarInc: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
    ],
  },
  psarMax: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
    ],
  },
  stochRange: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(StochRangeEnum),
  },
  minPercFromLast: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
    ],
  },
  orderSize: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
    ],
  },
  keepConditionBars: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  voShort: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  voLong: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  uoFast: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  uoMiddle: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  uoSlow: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  momSource: {
    required: false,
    validators: [ValidatorsEnum.shouldBeString],
  },
  bbwpLookback: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  ecdTrigger: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(ECDTriggerEnum),
  },
  xOscillator1: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: [
      IndicatorEnum.rsi,
      IndicatorEnum.cci,
      IndicatorEnum.mfi,
      IndicatorEnum.vo,
    ],
  },
  xOscillator2: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: [
      IndicatorEnum.rsi,
      IndicatorEnum.cci,
      IndicatorEnum.mfi,
      IndicatorEnum.vo,
    ],
  },
  xOscillator2length: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  xOscillator2Interval: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(ExchangeIntervals),
  },
  xOscillator2voLong: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  xOscillator2voShort: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  xoUUID: {
    required: false,
    validators: [ValidatorsEnum.shouldBeString],
    maxLength: 100,
  },
  mar1length: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  mar1type: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(MAEnum),
  },
  mar2length: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  mar2type: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(MAEnum),
  },
  bbwMult: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
    ],
  },
  bbwMa: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: BASIS_MA_TYPES,
  },
  bbwMaLength: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  macdFast: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  macdSlow: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  macdMaSource: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: BASIS_MA_TYPES,
  },
  macdMaSignal: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: BASIS_MA_TYPES,
  },
  divOscillators: {
    required: false,
    validators: [ValidatorsEnum.shouldBeArray],
  },
  divType: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(DivTypeEnum),
  },
  divMinCount: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  factor: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
    ],
  },
  atrLength: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  stCondition: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(STConditionEnum),
  },
  // Oscillator smoothing (smoothable indicators only). The values are matched
  // case-insensitively, and `line` + `bw` and smoothing on other indicator
  // types refused, by the cross-field rule in validators/logic.ts; the enum
  // lists here are what the generated definitions and OpenAPI document.
  smoothing: {
    required: false,
    validators: [ValidatorsEnum.shouldBeString],
    enum: [...SMOOTHING_VALUES],
  },
  smoothingLength: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
    min: 1,
    max: 1000,
  },
  smoothingCompare: {
    required: false,
    validators: [ValidatorsEnum.shouldBeString],
    enum: Object.values(SmoothingCompareEnum),
  },
  pcUp: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
    ],
  },
  pcDown: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
    ],
  },
  pcCondition: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(PCConditionEnum),
  },
  pcValue: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
    ],
  },
  // Price Change: gt (missing) / lt / bw against |pcValue| (and |pcValue2|)
  pcCompare: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(IndicatorsPCCompareEnum),
  },
  // Price Change: the second bound for bw (same sign as pcValue)
  pcValue2: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
    ],
  },
  ppHighLeft: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBeNonNegative,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  ppHighRight: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBeNonNegative,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  ppLowLeft: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBeNonNegative,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  ppLowRight: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBeNonNegative,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  ppMult: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
    ],
  },
  ppValue: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(ppValueEnum),
  },
  ppType: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(ppValueTypeEnum),
  },
  riskAtrMult: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
    ],
  },
  dynamicArFactor: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
    ],
  },
  athLookback: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  kcMa: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: BASIS_MA_TYPES,
  },
  kcRange: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(RangeType),
  },
  kcRangeLength: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  unpnlValue: {
    required: false,
    validators: [ValidatorsEnum.shouldBeNumber],
  },
  unpnlCondition: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: SINGLE_VALUE_CONDITIONS,
  },
  dcValue: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(DCValueEnum),
  },
  obfvgValue: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(OBFVGValueEnum),
  },
  obfvgRef: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(OBFVGRefEnum),
  },
  sessionDays: {
    required: false,
    validators: [ValidatorsEnum.shouldBeArray],
  },
  sessionRule: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: [SessionRuleEnum.in, SessionRuleEnum.out, SessionRuleEnum.levels],
  },
  sessionStart: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.canBeEmptyString,
    ],
  },
  sessionEnd: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.canBeEmptyString,
    ],
  },
  sessionTimezone: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.canBeEmptyString,
    ],
  },
  sessionLevelA: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(SessionLevelEnum),
  },
  sessionLevelB: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(SessionLevelEnum),
  },
  lwThreshold: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
    ],
  },
  lwMaxDuration: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  lwValue: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: ['top', 'bottom', 'any'],
  },
  lwCondition: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(LWConditionEnum),
  },
  oteLeftBars: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  oteMinLegSize: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
    ],
  },
  oteLevel: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBeNonNegative,
    ],
  },
  oteLeg: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(OTELegEnum),
  },
  // ADX: 'dmi' = +DI against −DI (indicatorValue is not read)
  adxMode: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(ADXModeEnum),
  },
  // KDJ: allowed lines are the indicators package's own
  kdjLength: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  kdjKSmooth: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  kdjDSmooth: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  kdjLine: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(IndicatorsKDJLineEnum),
  },
  kdjCompareTo: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: [...Object.values(IndicatorsKDJLineEnum), 'custom'],
  },
  // VWAP: allowed anchors and lines are the indicators package's own
  vwapAnchor: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(IndicatorsVWAPAnchorEnum),
  },
  vwapLine: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(IndicatorsVWAPLineEnum),
  },
  vwapBandMultiplier: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
    ],
  },
  // Candle colour: allowed values are the indicators package's own
  candleSource: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(IndicatorsCandleSourceEnum),
  },
  candleColor: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(IndicatorsCandleColorEnum),
  },
  candleCount: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
    min: 1,
    max: 50,
  },
  candleTrigger: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(IndicatorsCandleTriggerEnum),
  },
  // Order Blocks (indicatorCondition cu / cd / gt / lt)
  obSwingLength: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
    min: 2,
    max: 50,
  },
  obSide: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(IndicatorsOBSideEnum),
  },
  obLevel: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(IndicatorsOBLevelEnum),
  },
  // Squeeze Momentum: lengths whole, multipliers may have decimals
  sqzLength: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
    min: 2,
    max: 500,
  },
  sqzBBMult: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 0.1,
    max: 10,
  },
  sqzKCLength: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
    min: 2,
    max: 500,
  },
  sqzKCMult: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 0.1,
    max: 10,
  },
  sqzSignal: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(IndicatorsSqzSignalEnum),
  },
  sqzMomentum: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(IndicatorsSqzMomentumEnum),
  },
  // On-Balance Volume: the average of the OBV line (the indicators package's
  // OBV_MA_TYPES — no vwma, price or mcginley) and its length
  obvMaType: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: [...OBV_MA_TYPES],
  },
  obvMaLength: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
    min: 1,
    max: OBV_MAX_MA_LENGTH,
  },
  // Chaikin Money Flow length; Choppiness Index length (log10(1) = 0: 2+)
  cmfLength: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
    min: 1,
    max: CMF_MAX_LENGTH,
  },
  chopLength: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
    min: 2,
    max: CHOP_MAX_LENGTH,
  },
  // Divergence pivots / range (missing = 3 / 1 / 1 / 60); the lower range
  // must be below the upper one (checked across fields)
  divPivotLeft: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
    min: 1,
    max: 50,
  },
  divPivotRight: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
    min: 1,
    max: 50,
  },
  divRangeLower: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
    min: 1,
    max: 500,
  },
  divRangeUpper: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
    min: 2,
    max: 500,
  },
  // Session Price levels: where the condition is evaluated (missing = session)
  sessionLevelsActive: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(IndicatorsSessionLevelsActiveEnum),
  },
  percentile: {
    required: false,
    validators: [ValidatorsEnum.shouldBeBoolean],
  },
  percentileLookback: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  percentilePercentage: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
    ],
  },
  trendFilter: {
    required: false,
    validators: [ValidatorsEnum.shouldBeBoolean],
  },
  trendFilterLookback: {
    required: false,
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
      ValidatorsEnum.shouldBeInteger,
    ],
  },
  trendFilterType: {
    required: false,
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(TrendFilterOperatorEnum),
  },
  trendFilterValue: {
    required: false,
    validators: [ValidatorsEnum.shouldBeNumber],
  },
}

// Generic nested object validator
export const validateNestedObjects = (
  items: any[],
  fieldName: string,
  config: Record<string, NestedFieldConfig>,
): [string, string][] => {
  const errors: [string, string][] = []

  items.forEach((item, index) => {
    const prefix = `${fieldName}[${index}]`

    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      errors.push([fieldName, `${prefix} must be an object`])
      return
    }

    // Check for unexpected fields
    Object.keys(item).forEach((key) => {
      if (!(key in config)) {
        errors.push([fieldName, `${prefix}.${key} is an unexpected field`])
      }
    })

    // Validate each configured field
    Object.entries(config).forEach(([key, fieldConfig]) => {
      const value = item[key]
      const fieldPath = `${prefix}.${key}`

      // Check required fields
      if (fieldConfig.required && (value === undefined || value === null)) {
        errors.push([fieldPath, `${fieldPath} is required`])
        return
      }

      // Skip validation for undefined optional fields
      if (value === undefined || value === null) {
        return
      }

      // Run validators
      fieldConfig.validators.forEach((validatorType) => {
        const validator = validators[validatorType]
        if (!validator) return

        let error: string | null = null

        if (validatorType === ValidatorsEnum.shouldBeValidEnumValue) {
          error = validator(value, fieldPath, fieldConfig.enum)
        } else if (validatorType === ValidatorsEnum.canBeEmptyString) {
          // Skip if empty string is allowed and it's empty
          if (typeof value === 'string' && value === '') return
        } else {
          error = validator(value, fieldPath)
        }

        if (error) {
          errors.push([fieldPath, error])
        }
      })

      // Additional constraints
      const isString = typeof value === 'string'
      const num = isString ? readNumericText(value) : value

      // Numeric min/max validation
      if (
        fieldConfig.min !== undefined &&
        typeof num === 'number' &&
        !isNaN(num)
      ) {
        if (num < fieldConfig.min) {
          errors.push([
            fieldPath,
            `${fieldPath} must be greater than or equal to ${fieldConfig.min}`,
          ])
        }
      }

      if (
        fieldConfig.max !== undefined &&
        typeof num === 'number' &&
        !isNaN(num)
      ) {
        if (num > fieldConfig.max) {
          errors.push([
            fieldPath,
            `${fieldPath} must be less than or equal to ${fieldConfig.max}`,
          ])
        }
      }

      // Precision validation for numeric strings
      if (
        fieldConfig.maxPrecision !== undefined &&
        isString &&
        value !== '' &&
        !isNaN(readNumericText(value))
      ) {
        const maxPrec = fieldConfig.maxPrecision
        const parts = value.split('.')
        if (parts[1] && parts[1].length > maxPrec) {
          errors.push([
            fieldPath,
            `${fieldPath} must have at most ${maxPrec} decimal places`,
          ])
        }
      }

      // String length validation
      if (fieldConfig.maxLength !== undefined && isString) {
        const maxLen = fieldConfig.maxLength
        if (value.length > maxLen) {
          errors.push([
            fieldPath,
            `${fieldPath} must be at most ${maxLen} characters`,
          ])
        }
      }

      // String whitespace validation
      if (isString && value !== '' && value.trim() === '') {
        errors.push([fieldPath, `${fieldPath} cannot be only whitespace`])
      }
    })
  })

  return errors
}

/**
 * Reads numeric text the way the bot engine does (`+value`): the whole text
 * must be a number. `parseFloat` reads only a leading number, so "3,5" or
 * "3abc" passed validation as 3 while the engine read NaN.
 */
export const readNumericText = (value: string): number =>
  value.trim() === '' ? NaN : +value

// Validator functions
export const validators = {
  [ValidatorsEnum.shouldBeString]: (
    value: any,
    fieldName: string,
  ): string | null => {
    if (typeof value !== 'string') {
      return `Field ${fieldName} must be a string`
    }
    return null
  },

  [ValidatorsEnum.shouldBeNumber]: (
    value: any,
    fieldName: string,
  ): string | null => {
    let num: number

    if (typeof value === 'number') {
      num = value
    } else if (typeof value === 'string') {
      num = readNumericText(value)
      if (isNaN(num)) {
        return `Field ${fieldName} must be a valid number`
      }
    } else {
      return `Field ${fieldName} must be a number`
    }

    if (isNaN(num) || !isFinite(num)) {
      return `Field ${fieldName} must be a valid number (not NaN or Infinity)`
    }
    return null
  },

  [ValidatorsEnum.shouldBeBoolean]: (
    value: any,
    fieldName: string,
  ): string | null => {
    if (typeof value !== 'boolean') {
      return `Field ${fieldName} must be a boolean`
    }
    return null
  },

  [ValidatorsEnum.shouldBeArray]: (
    value: any,
    fieldName: string,
  ): string | null => {
    if (!Array.isArray(value)) {
      return `Field ${fieldName} must be an array`
    }
    return null
  },

  [ValidatorsEnum.shouldBeValidEnumValue]: (
    value: any,
    fieldName: string,
    enumValues?: readonly string[],
  ): string | null => {
    if (!enumValues) {
      return `Field ${fieldName} enum values not configured`
    }
    if (!enumValues.includes(value as string)) {
      return `Field ${fieldName} must be one of: ${enumValues.join(', ')}`
    }
    return null
  },

  [ValidatorsEnum.shouldBePositive]: (
    value: any,
    fieldName: string,
  ): string | null => {
    const num = typeof value === 'string' ? readNumericText(value) : value
    if (typeof num !== 'number' || isNaN(num)) {
      return `Field ${fieldName} must be a valid number`
    }
    if (num <= 0) {
      return `Field ${fieldName} must be positive (greater than 0)`
    }
    return null
  },

  [ValidatorsEnum.shouldBeNonNegative]: (
    value: any,
    fieldName: string,
  ): string | null => {
    const num = typeof value === 'string' ? readNumericText(value) : value
    if (typeof num !== 'number' || isNaN(num)) {
      return `Field ${fieldName} must be a valid number`
    }
    if (num < 0) {
      return `Field ${fieldName} must be non-negative (greater than or equal to 0)`
    }
    return null
  },

  [ValidatorsEnum.shouldBeNegative]: (
    value: any,
    fieldName: string,
  ): string | null => {
    const num = typeof value === 'string' ? readNumericText(value) : value
    if (typeof num !== 'number' || isNaN(num)) {
      return `Field ${fieldName} must be a valid number`
    }
    if (num >= 0) {
      return `Field ${fieldName} must be negative (less than 0)`
    }
    return null
  },

  [ValidatorsEnum.shouldBeInteger]: (
    value: any,
    fieldName: string,
  ): string | null => {
    const num = typeof value === 'string' ? readNumericText(value) : value
    if (typeof num !== 'number' || isNaN(num)) {
      return `Field ${fieldName} must be a valid number`
    }
    if (!Number.isInteger(num)) {
      return `Field ${fieldName} must be an integer`
    }
    return null
  },

  [ValidatorsEnum.canBeEmptyString]: (
    value: any,
    fieldName: string,
  ): string | null => {
    // This validator allows empty strings, so if it's empty, return null (valid)
    if (typeof value === 'string' && value === '') {
      return null
    }
    if (typeof value !== 'string') {
      return `Field ${fieldName} must be a string`
    }
    // If not empty, other validators will check it
    return null
  },

  [ValidatorsEnum.shouldBeValidNumber]: (
    value: any,
    fieldName: string,
  ): string | null => {
    // For string numbers, try to parse them
    if (typeof value === 'string') {
      if (value === '') return null // Empty string is handled by canBeEmptyString
      const num = readNumericText(value)
      if (isNaN(num) || !isFinite(num)) {
        return `Field ${fieldName} must be a valid numeric string`
      }
    } else if (typeof value === 'number') {
      if (isNaN(value) || !isFinite(value)) {
        return `Field ${fieldName} must be a valid number (not NaN or Infinity)`
      }
    } else {
      return `Field ${fieldName} must be a number or numeric string`
    }
    return null
  },

  [ValidatorsEnum.shouldBeDateString]: (
    value: any,
    fieldName: string,
  ): string | null => {
    if (typeof value !== 'string') {
      return `Field ${fieldName} must be a string`
    }
    // Try to parse as date
    const date = new Date(value)
    if (isNaN(date.getTime())) {
      return `Field ${fieldName} must be a valid date string`
    }
    return null
  },
}

export type FieldConfig = {
  validators: ValidatorsEnum[]
  enum?: readonly string[]
  min?: number
  max?: number
  maxPrecision?: number
  maxLength?: number
}

/**
 * Order-execution objects (OrderExecution in core/types.ts). They are not in
 * the flat field config: `validateCommonSchema` (validators/schema.ts) checks
 * them with `validateOrderExecution` (spec 242) and `trailExecutionError`
 * (spec 408).
 */
type ExecutionSettingKey =
  | 'entryExecution'
  | 'dcaExecution'
  | 'tpExecution'
  | 'slExecution'

export const dcaBotSchemaConfig: Record<
  Exclude<keyof typeof DCA_FORM_DEFAULTS, ExecutionSettingKey>,
  FieldConfig
> = {
  pair: { validators: [ValidatorsEnum.shouldBeArray], min: 1 },
  name: { validators: [ValidatorsEnum.shouldBeString] },
  strategy: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(StrategyEnum),
  },
  profitCurrency: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: ['base', 'quote'],
  },
  // Percent of the net profit kept in base; 0 = off (main-app spec 575).
  profitSplitBase: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeNonNegative,
    ],
    min: 0,
    max: 99,
  },
  baseOrderSize: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
  },
  startOrderType: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(OrderTypeEnum),
  },
  startCondition: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(StartConditionEnum),
  },
  tpPerc: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    maxPrecision: 2,
  },
  orderFixedIn: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: ['base', 'quote'],
  },
  orderSize: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
  },
  step: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    maxPrecision: 2,
  },
  gridLevel: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeInteger,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 1,
    max: 10,
  },
  comboSmartGridsCount: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeInteger,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 1,
    max: 10,
  },
  ordersCount: {
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBeInteger,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 1,
    max: 200,
  },
  activeOrdersCount: {
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBeInteger,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 1,
    max: 200,
  },
  volumeScale: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    maxPrecision: 2,
    min: 0.5,
    max: 10,
  },
  stepScale: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    maxPrecision: 2,
    min: 0.5,
    max: 10,
  },
  useTp: { validators: [ValidatorsEnum.shouldBeBoolean] },
  useSl: { validators: [ValidatorsEnum.shouldBeBoolean] },
  slPerc: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeNegative,
    ],
    maxPrecision: 2,
    min: -100,
    max: 0,
  },
  baseSlOn: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(BaseSlOnEnum),
  },
  useSmartOrders: { validators: [ValidatorsEnum.shouldBeBoolean] },
  minOpenDeal: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.canBeEmptyString,
      ValidatorsEnum.shouldBeValidNumber,
    ],
  },
  maxOpenDeal: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.canBeEmptyString,
      ValidatorsEnum.shouldBeValidNumber,
    ],
  },
  useDca: { validators: [ValidatorsEnum.shouldBeBoolean] },
  hodlDay: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeInteger,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 1,
    max: 365,
  },
  hodlAt: { validators: [ValidatorsEnum.shouldBeString] },
  hodlNextBuy: {
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
    ],
  },
  maxNumberOfOpenDeals: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeInteger,
    ],
    min: -1,
    max: 200,
  },
  indicators: { validators: [ValidatorsEnum.shouldBeArray] },
  indicatorGroups: { validators: [ValidatorsEnum.shouldBeArray] },
  orderSizeType: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(OrderSizeTypeEnum),
  },
  limitTimeout: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeInteger,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 1,
  },
  useLimitTimeout: { validators: [ValidatorsEnum.shouldBeBoolean] },
  cooldownAfterDealStart: { validators: [ValidatorsEnum.shouldBeBoolean] },
  cooldownAfterDealStartInterval: {
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBeInteger,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 1,
  },
  cooldownAfterDealStartUnits: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(CooldownUnits),
  },
  cooldownAfterDealStartOption: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(CooldownOptionsEnum),
  },
  cooldownAfterDealStop: { validators: [ValidatorsEnum.shouldBeBoolean] },
  cooldownAfterDealStopInterval: {
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBeInteger,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 1,
  },
  cooldownAfterDealStopUnits: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(CooldownUnits),
  },
  cooldownAfterDealStopOption: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(CooldownOptionsEnum),
  },
  cooldownAfterDealStopTrigger: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(CooldownStopTriggerEnum),
  },
  moveSL: { validators: [ValidatorsEnum.shouldBeBoolean] },
  moveSLTrigger: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    maxPrecision: 2,
  },
  moveSLValue: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    maxPrecision: 2,
  },
  moveSLForAll: { validators: [ValidatorsEnum.shouldBeBoolean] },
  trailingSl: { validators: [ValidatorsEnum.shouldBeBoolean] },
  trailingTp: { validators: [ValidatorsEnum.shouldBeBoolean] },
  trailingTpPerc: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    maxPrecision: 2,
  },
  useCloseAfterX: { validators: [ValidatorsEnum.shouldBeBoolean] },
  closeAfterX: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeInteger,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 1,
  },
  useCloseAfterXloss: { validators: [ValidatorsEnum.shouldBeBoolean] },
  closeAfterXloss: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeInteger,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 1,
  },
  useCloseAfterXprofit: { validators: [ValidatorsEnum.shouldBeBoolean] },
  closeAfterXprofitCond: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: SINGLE_VALUE_CONDITIONS,
  },
  closeAfterXprofitValue: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    maxPrecision: 2,
  },
  useCloseAfterXwin: { validators: [ValidatorsEnum.shouldBeBoolean] },
  closeAfterXwin: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeInteger,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 1,
  },
  useCloseAfterXconsecutiveWin: {
    validators: [ValidatorsEnum.shouldBeBoolean],
  },
  closeAfterXconsecutiveWin: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeInteger,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 1,
  },
  useCloseAfterXconsecutiveLoss: {
    validators: [ValidatorsEnum.shouldBeBoolean],
  },
  closeAfterXconsecutiveLoss: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeInteger,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 1,
  },
  useMulti: { validators: [ValidatorsEnum.shouldBeBoolean] },
  maxDealsPerPair: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeInteger,
    ],
    min: -1,
    max: 200,
  },
  useCloseAfterXopen: { validators: [ValidatorsEnum.shouldBeBoolean] },
  closeAfterXopen: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeInteger,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 1,
  },
  botStart: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(BotStartTypeEnum),
  },
  botActualStart: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(BotStartTypeEnum),
  },
  useBotController: { validators: [ValidatorsEnum.shouldBeBoolean] },
  stopType: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(CloseDCATypeEnum),
  },
  dealCloseCondition: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(CloseConditionEnum),
  },
  dealCloseConditionSL: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(CloseConditionEnum),
  },
  useMinTP: { validators: [ValidatorsEnum.shouldBeBoolean] },
  minTp: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    maxPrecision: 2,
  },
  closeDealType: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(CloseDCATypeEnum),
  },
  useMultiTp: { validators: [ValidatorsEnum.shouldBeBoolean] },
  multiTp: { validators: [ValidatorsEnum.shouldBeArray] },
  useMultiSl: { validators: [ValidatorsEnum.shouldBeBoolean] },
  multiSl: { validators: [ValidatorsEnum.shouldBeArray] },
  marginType: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(BotMarginTypeEnum),
  },
  leverage: {
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBeInteger,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 1,
    max: 125,
  },
  futures: { validators: [ValidatorsEnum.shouldBeBoolean] },
  coinm: { validators: [ValidatorsEnum.shouldBeBoolean] },
  useVolumeFilter: { validators: [ValidatorsEnum.shouldBeBoolean] },
  volumeTop: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeInteger,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 1,
    max: 1000,
  },
  volumeValue: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(VolumeValueEnum),
  },
  baseStep: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    maxPrecision: 2,
  },
  baseGridLevels: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeInteger,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 1,
    max: 10,
  },
  useActiveMinigrids: { validators: [ValidatorsEnum.shouldBeBoolean] },
  comboActiveMinigrids: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeInteger,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 1,
    max: 10,
  },
  dcaCondition: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(DCAConditionEnum),
  },
  scaleDcaType: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(ScaleDcaTypeEnum),
  },
  closeByTimer: { validators: [ValidatorsEnum.shouldBeBoolean] },
  closeByTimerValue: {
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBeInteger,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 1,
  },
  closeByTimerUnits: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(CooldownUnits),
  },
  useRelativeVolumeFilter: { validators: [ValidatorsEnum.shouldBeBoolean] },
  relativeVolumeTop: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeInteger,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 1,
    max: 1000,
  },
  relativeVolumeValue: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(VolumeValueEnum),
  },
  feeOrder: { validators: [ValidatorsEnum.shouldBeBoolean] },
  useMaxDealsPerHigherTimeframe: {
    validators: [ValidatorsEnum.shouldBeBoolean],
  },
  maxDealsPerHigherTimeframe: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeInteger,
    ],
    min: -1,
    max: 200,
  },
  ignoreStartDeals: { validators: [ValidatorsEnum.shouldBeBoolean] },
  comboTpBase: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(ComboTpBase),
  },
  dynamicPriceFilterDeviation: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    maxPrecision: 2,
  },
  dynamicPriceFilterPriceType: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(DynamicPriceFilterPriceTypeEnum),
  },
  dynamicPriceFilterDirection: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(DynamicPriceFilterDirectionEnum),
  },
  pairPrioritization: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(PairPrioritizationEnum),
  },
  riskSlType: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(RiskSlTypeEnum),
  },
  riskSlAmountPerc: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    maxPrecision: 2,
  },
  riskSlAmountValue: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
  },
  riskUseTpRatio: { validators: [ValidatorsEnum.shouldBeBoolean] },
  riskTpRatio: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    maxPrecision: 4,
  },
  riskMaxPositionSize: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
    ],
    min: -1,
  },
  riskMinPositionSize: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeNonNegative,
    ],
  },
  dynamicArLockValue: { validators: [ValidatorsEnum.shouldBeBoolean] },
  reinvestValue: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    maxPrecision: 2,
    min: 0,
    max: 100,
  },
  riskReductionValue: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    maxPrecision: 2,
    min: 0,
    max: 100,
  },
  useRiskReduction: { validators: [ValidatorsEnum.shouldBeBoolean] },
  useReinvest: { validators: [ValidatorsEnum.shouldBeBoolean] },
  startBotPriceCondition: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: SINGLE_VALUE_CONDITIONS,
  },
  stopBotPriceCondition: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: SINGLE_VALUE_CONDITIONS,
  },
  type: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    // Spec 347: Signal Bot legs are created only through their Signal Bot.
    enum: Object.values(DCATypeEnum).filter((t) => t !== DCATypeEnum.signal),
  },
  useNoOverlapDeals: { validators: [ValidatorsEnum.shouldBeBoolean] },
  minimumDeviation: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    maxPrecision: 2,
  },
  skipBalanceCheck: { validators: [ValidatorsEnum.shouldBeBoolean] },
  dcaVolumeBaseOn: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(DCAVolumeType),
  },
  dcaVolumeRequiredChange: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    maxPrecision: 2,
  },
  dcaVolumeRequiredChangeRef: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(DcaVolumeRequiredChangeRef),
  },
  dcaVolumeMaxValue: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
    ],
    min: -1,
  },
  dcaCustom: { validators: [ValidatorsEnum.shouldBeArray] },
  baseOrderPrice: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
    ],
  },
  useLimitPrice: { validators: [ValidatorsEnum.shouldBeBoolean] },
  hodlHourly: { validators: [ValidatorsEnum.shouldBeBoolean] },
  hodlWeekdays: { validators: [ValidatorsEnum.shouldBeArray] },
  notUseLimitReposition: { validators: [ValidatorsEnum.shouldBeBoolean] },
  stopStatus: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(BotStatusEnum),
  },
  terminalDealType: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(TerminalDealTypeEnum),
  },
  importFrom: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.canBeEmptyString,
    ],
  },
  useFixedTPPrices: { validators: [ValidatorsEnum.shouldBeBoolean] },
  useFixedSLPrices: { validators: [ValidatorsEnum.shouldBeBoolean] },
  fixedTpPrice: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.canBeEmptyString,
      ValidatorsEnum.shouldBeValidNumber,
    ],
  },
  fixedSlPrice: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.canBeEmptyString,
      ValidatorsEnum.shouldBeValidNumber,
    ],
  },
  comboSlLimit: { validators: [ValidatorsEnum.shouldBeBoolean] },
  comboTpLimit: { validators: [ValidatorsEnum.shouldBeBoolean] },
  remainderFullAmount: { validators: [ValidatorsEnum.shouldBeBoolean] },
  autoRebalancing: { validators: [ValidatorsEnum.shouldBeBoolean] },
  adaptiveClose: { validators: [ValidatorsEnum.shouldBeBoolean] },
  useStaticPriceFilter: { validators: [ValidatorsEnum.shouldBeBoolean] },
  useCooldown: { validators: [ValidatorsEnum.shouldBeBoolean] },
  useDynamicPriceFilter: { validators: [ValidatorsEnum.shouldBeBoolean] },
  useVolumeFilterAll: { validators: [ValidatorsEnum.shouldBeBoolean] },
  dynamicPriceFilterOverValue: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    maxPrecision: 2,
  },
  dynamicPriceFilterUnderValue: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    maxPrecision: 2,
  },
  useRiskReward: { validators: [ValidatorsEnum.shouldBeBoolean] },
  riskMaxSl: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
    ],
    maxPrecision: 2,
    min: -100,
    max: 0,
  },
  riskMinSl: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeNonNegative,
    ],
    maxPrecision: 2,
    min: 0,
    max: 100,
  },
  comboUseSmartGrids: { validators: [ValidatorsEnum.shouldBeBoolean] },
  startDealLogic: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(IndicatorsLogicEnum),
  },
  stopDealLogic: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(IndicatorsLogicEnum),
  },
  stopBotLogic: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(IndicatorsLogicEnum),
  },
  startBotLogic: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(IndicatorsLogicEnum),
  },
  startBotPriceValue: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.canBeEmptyString,
      ValidatorsEnum.shouldBeValidNumber,
    ],
  },
  stopDealSlLogic: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(IndicatorsLogicEnum),
  },
  stopBotPriceValue: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.canBeEmptyString,
      ValidatorsEnum.shouldBeValidNumber,
    ],
  },
  closeOrderType: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(OrderTypeEnum),
  },
  rrSlType: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(RRSlTypeEnum),
  },
  rrSlFixedValue: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
  },
  useSeparateMaxDealsOverAndUnder: {
    validators: [ValidatorsEnum.shouldBeBoolean],
  },
  maxDealsOver: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeInteger,
    ],
    min: -1,
    max: 200,
  },
  maxDealsUnder: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeInteger,
    ],
    min: -1,
    max: 200,
  },
  useSeparateMaxDealsOverAndUnderPerSymbol: {
    validators: [ValidatorsEnum.shouldBeBoolean],
  },
  maxDealsOverPerSymbol: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeInteger,
    ],
    min: -1,
    max: 200,
  },
  maxDealsUnderPerSymbol: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBeInteger,
    ],
    min: -1,
    max: 200,
  },
  allowRaiseToExchangeMin: { validators: [ValidatorsEnum.shouldBeBoolean] },
  reduceToAvailableBalance: { validators: [ValidatorsEnum.shouldBeBoolean] },
  // main-app spec 044 — short spot only; ignored elsewhere.
  baseFunding: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(BaseFundingEnum),
  },
  reduceToAvailableMinSize: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.canBeEmptyString,
      ValidatorsEnum.shouldBeValidNumber,
    ],
    min: 0,
  },
  dcaByMarket: { validators: [ValidatorsEnum.shouldBeBoolean] },
  // Spec 139 — single position per pair. DCA bots only.
  singlePosition: { validators: [ValidatorsEnum.shouldBeBoolean] },
  maxPositionEntries: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.canBeEmptyString,
      ValidatorsEnum.shouldBeValidNumber,
    ],
    min: 0,
    max: 1000,
    maxPrecision: 0,
  },
}

// Combo Bot extends DCA Bot with some additional/overridden fields
// Some fields in ComboBotSettings type are not used - add dummy check for now
export const comboBotSchemaConfig: Record<
  // `comboTrailOptIn` is set by the server only (spec 408 §12.1).
  Exclude<
    keyof typeof COMBO_FORM_DEFAULTS,
    ExecutionSettingKey | 'comboTrailOptIn'
  >,
  FieldConfig
> = {
  ...dcaBotSchemaConfig,
  // Override specific fields with different defaults/validation for combo
  gridLevel: {
    validators: [
      ValidatorsEnum.shouldBeString,
      ValidatorsEnum.shouldBeValidNumber,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 1,
    max: 100,
    maxPrecision: 0,
  },
  // newBalance and feeOrder are optional boolean fields in ComboBotSettings
  newBalance: { validators: [ValidatorsEnum.shouldBeBoolean] },
  feeOrder: { validators: [ValidatorsEnum.shouldBeBoolean] },
}

export const DCA_EXCLUDED_FIELDS: (keyof typeof DCA_FORM_DEFAULTS)[] = [
  'gridLevel',
  'comboSmartGridsCount',
  'type',
  'baseOrderPrice',
  'useLimitPrice',
  'terminalDealType',
  'comboUseSmartGrids',
  'comboSlLimit',
  'comboTpLimit',
]

export const COMBO_EXCLUDED_FIELDS: (keyof typeof COMBO_FORM_DEFAULTS)[] = [
  'startOrderType',
  'hodlDay',
  'hodlAt',
  'hodlNextBuy',
  'moveSL',
  'moveSLTrigger',
  'moveSLValue',
  'moveSLForAll',
  // Combo stop loss does not trail. trailingTp / trailingTpPerc are accepted:
  // combo bots trail their take profit (spec 408 §6.3).
  'trailingSl',
  'dealCloseCondition',
  'useMinTP',
  'minTp',
  'useMultiTp',
  'multiTp',
  'useMultiSl',
  'multiSl',
  'useVolumeFilter',
  'volumeTop',
  'volumeValue',
  'dcaCondition',
  'scaleDcaType',
  'riskSlType',
  'riskSlAmountPerc',
  'riskSlAmountValue',
  'riskUseTpRatio',
  'riskTpRatio',
  'riskMaxPositionSize',
  'riskMinPositionSize',
  'dynamicArLockValue',
  'dcaVolumeBaseOn',
  'dcaVolumeRequiredChange',
  'dcaVolumeRequiredChangeRef',
  'dcaVolumeMaxValue',
  'dcaCustom',
  'hodlHourly',
  'hodlWeekdays',
  'terminalDealType',
  'useFixedTPPrices',
  'useFixedSLPrices',
  'fixedTpPrice',
  'fixedSlPrice',
  'useRiskReward',
  'riskMaxSl',
  'riskMinSl',
  'allowRaiseToExchangeMin',
  'reduceToAvailableBalance',
  'reduceToAvailableMinSize',
  'dcaByMarket',
  'useLimitPrice',
  'baseSlOn',
  'singlePosition',
  'maxPositionEntries',
  'profitSplitBase',
]

export const TERMINAL_DEAL_EXCLUDED_FIELDS: (keyof typeof DCA_FORM_DEFAULTS)[] =
  [
    'gridLevel',
    'baseFunding',
    'profitSplitBase',
    'comboSmartGridsCount',
    'type',
    'comboUseSmartGrids',
    'comboSlLimit',
    'comboTpLimit',
    'baseSlOn',
    'minOpenDeal',
    'maxOpenDeal',
    'hodlDay',
    'hodlAt',
    'hodlNextBuy',
    'maxNumberOfOpenDeals',
    'cooldownAfterDealStart',
    'cooldownAfterDealStartInterval',
    'cooldownAfterDealStartUnits',
    'cooldownAfterDealStartOption',
    'cooldownAfterDealStop',
    'cooldownAfterDealStopUnits',
    'cooldownAfterDealStopInterval',
    'cooldownAfterDealStopOption',
    'cooldownAfterDealStopTrigger',
    'useCloseAfterX',
    'closeAfterX',
    'useCloseAfterXloss',
    'closeAfterXloss',
    'useCloseAfterXprofit',
    'closeAfterXprofitCond',
    'closeAfterXprofitValue',
    'useCloseAfterXwin',
    'closeAfterXwin',
    'useCloseAfterXconsecutiveWin',
    'closeAfterXconsecutiveWin',
    'useCloseAfterXconsecutiveLoss',
    'closeAfterXconsecutiveLoss',
    'useMulti',
    'maxDealsPerPair',
    'useCloseAfterXopen',
    'closeAfterXopen',
    'botStart',
    'botActualStart',
    'useBotController',
    'stopType',
    'useVolumeFilter',
    'volumeTop',
    'volumeValue',
    'baseGridLevels',
    'baseStep',
    'useActiveMinigrids',
    'comboActiveMinigrids',
    'dcaCondition',
    'scaleDcaType',
    'closeByTimer',
    'closeByTimerValue',
    'closeByTimerUnits',
    'useRelativeVolumeFilter',
    'relativeVolumeTop',
    'relativeVolumeValue',
    'feeOrder',
    'useMaxDealsPerHigherTimeframe',
    'maxDealsPerHigherTimeframe',
    'ignoreStartDeals',
    'comboTpBase',
    'dynamicPriceFilterDeviation',
    'dynamicPriceFilterPriceType',
    'dynamicPriceFilterDirection',
    'pairPrioritization',
    'riskSlType',
    'riskSlAmountPerc',
    'riskSlAmountValue',
    'riskUseTpRatio',
    'riskTpRatio',
    'riskMaxPositionSize',
    'riskMinPositionSize',
    'dynamicArLockValue',
    'reinvestValue',
    'riskReductionValue',
    'useRiskReduction',
    'useReinvest',
    'startBotPriceCondition',
    'stopBotPriceCondition',
    'useNoOverlapDeals',
    'dcaCustom',
    'hodlHourly',
    'hodlWeekdays',
    'stopStatus',
    'comboSlLimit',
    'comboTpLimit',
    'remainderFullAmount',
    'autoRebalancing',
    'adaptiveClose',
    'useStaticPriceFilter',
    'useCooldown',
    'useDynamicPriceFilter',
    'useVolumeFilterAll',
    'dynamicPriceFilterOverValue',
    'dynamicPriceFilterUnderValue',
    'comboUseSmartGrids',
    'startDealLogic',
    'stopDealLogic',
    'stopBotLogic',
    'startBotLogic',
    'startBotPriceValue',
    'stopDealSlLogic',
    'stopBotPriceValue',
    'useSeparateMaxDealsOverAndUnder',
    'maxDealsOver',
    'maxDealsUnder',
    'useSeparateMaxDealsOverAndUnderPerSymbol',
    'maxDealsOverPerSymbol',
    'maxDealsUnderPerSymbol',
    'singlePosition',
    'maxPositionEntries',
  ]
export const gridBotSchemaConfig: Record<
  keyof typeof GRID_FORM_DEFAULTS,
  FieldConfig
> = {
  name: { validators: [ValidatorsEnum.shouldBeString] },
  pair: { validators: [ValidatorsEnum.shouldBeString] },
  topPrice: {
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
    ],
  },
  lowPrice: {
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
    ],
  },
  levels: {
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBeInteger,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 2,
    max: 200,
  },
  gridStep: {
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
    ],
  },
  budget: {
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBePositive,
    ],
  },
  ordersInAdvance: {
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBeInteger,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 1,
    max: 20,
  },
  useOrderInAdvance: { validators: [ValidatorsEnum.shouldBeBoolean] },
  prioritize: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: ['gridStep', 'level'],
  },
  sellDisplacement: {
    validators: [ValidatorsEnum.shouldBeNumber],
  },
  gridType: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: ['geometric', 'arithmetic'],
  },
  tpSl: { validators: [ValidatorsEnum.shouldBeBoolean] },
  tpSlCondition: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: ['valueChanged', 'priceReached'],
  },
  tpSlAction: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: ['stop', 'stopAndSell'],
  },
  sl: { validators: [ValidatorsEnum.shouldBeBoolean] },
  slCondition: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: ['valueChanged', 'priceReached'],
  },
  slAction: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: ['stop', 'stopAndSell'],
  },
  tpPerc: {
    validators: [ValidatorsEnum.shouldBeNumber],
  },
  slPerc: {
    validators: [ValidatorsEnum.shouldBeNumber],
  },
  tpTopPrice: {
    validators: [ValidatorsEnum.shouldBeNumber],
  },
  slLowPrice: {
    validators: [ValidatorsEnum.shouldBeNumber],
  },
  updatedBudget: { validators: [ValidatorsEnum.shouldBeBoolean] },
  useStartPrice: { validators: [ValidatorsEnum.shouldBeBoolean] },
  startPrice: { validators: [ValidatorsEnum.shouldBeString] },
  futures: { validators: [ValidatorsEnum.shouldBeBoolean] },
  newProfit: { validators: [ValidatorsEnum.shouldBeBoolean] },
  newBalance: { validators: [ValidatorsEnum.shouldBeBoolean] },
  coinm: { validators: [ValidatorsEnum.shouldBeBoolean] },
  strategy: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(StrategyEnum),
  },
  futuresStrategy: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: ['LONG', 'SHORT', 'NEUTRAL'],
  },
  slLimit: { validators: [ValidatorsEnum.shouldBeBoolean] },
  tpSlLimit: { validators: [ValidatorsEnum.shouldBeBoolean] },
  feeOrder: { validators: [ValidatorsEnum.shouldBeBoolean] },
  marginType: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: Object.values(BotMarginTypeEnum),
  },
  leverage: {
    validators: [
      ValidatorsEnum.shouldBeNumber,
      ValidatorsEnum.shouldBeInteger,
      ValidatorsEnum.shouldBePositive,
    ],
    min: 1,
    max: 125,
  },
  profitCurrency: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: ['base', 'quote'],
  },
  orderFixedIn: {
    validators: [ValidatorsEnum.shouldBeValidEnumValue],
    enum: ['base', 'quote'],
  },
  skipBalanceCheck: { validators: [ValidatorsEnum.shouldBeBoolean] },
  lastPriceRangeAlert: { validators: [ValidatorsEnum.shouldBeNumber] },
  trailingUp: { validators: [ValidatorsEnum.shouldBeBoolean] },
  trailingUpLimit: { validators: [ValidatorsEnum.shouldBeNumber] },
  trailingDown: { validators: [ValidatorsEnum.shouldBeBoolean] },
  trailingDownLimit: { validators: [ValidatorsEnum.shouldBeNumber] },
}

export const GRID_EXCLUDED_FIELDS: (keyof typeof GRID_FORM_DEFAULTS)[] = [
  'updatedBudget',
  'newProfit',
]
