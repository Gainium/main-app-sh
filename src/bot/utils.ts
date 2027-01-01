import { botDb, comboBotDb, dcaBotDb, globalVarsDb, pairDb } from '../db/dbInit'
import { matchErrorRuleSubType } from './errorRulesCache'
import {
  type BotPairSource,
  BotType,
  BotVars,
  type ComboBotSettings,
  DCADealsSettings,
  type ClearComboBotSchema,
  type ClearDCABotSchema,
  type CleanHedgeBotSchema,
  StatusEnum,
  DCAConditionEnum,
  CloseConditionEnum,
  BaseSlOnEnum,
  ComboTpBase,
  CooldownUnits,
  CooldownStopTriggerEnum,
  DCABotSettings,
  OrderSizeTypeEnum,
  StartConditionEnum,
  DynamicPriceFilterDirectionEnum,
  DynamicPriceFilterPriceTypeEnum,
  OrderTypeEnum,
  ExchangeEnum,
  MainBot,
  BotStatusEnum,
} from '../../types'
import utils from '../utils'
import { detailedDiff } from 'deep-object-diff'
import { ProjectionFields } from 'mongoose'
import { singlePositionSettingsError } from './dca/singlePosition'
import { describeValueChange } from './settingsChangeText'
const { mapToArray, mapToObject } = utils

export const convertDCABot = (input: ClearDCABotSchema): ClearDCABotSchema => {
  const data = input
  return {
    ...data,
    currentBalances: {
      base: new Map(Object.entries(data.currentBalances.base)),
      quote: new Map(Object.entries(data.currentBalances.quote)),
    },
    initialBalances: {
      base: new Map(Object.entries(data.initialBalances.base)),
      quote: new Map(Object.entries(data.initialBalances.quote)),
    },
    assets: {
      used: {
        base: new Map(Object.entries(data.assets.used.base)),
        quote: new Map(Object.entries(data.assets.used.quote)),
      },
      required: {
        base: new Map(Object.entries(data.assets.required.base)),
        quote: new Map(Object.entries(data.assets.required.quote)),
      },
    },
    lastPrice: new Map(Object.entries(data.lastPrice)),
    lastUsdRate: new Map(Object.entries(data.lastUsdRate)),
    symbol: new Map(Object.entries(data.symbol)),
  }
}

export const convertComboBot = (input: ClearComboBotSchema) => {
  const data = input
  return {
    ...data,
    currentBalances: {
      base: new Map(Object.entries(data.currentBalances.base)),
      quote: new Map(Object.entries(data.currentBalances.quote)),
    },
    initialBalances: {
      base: new Map(Object.entries(data.initialBalances.base)),
      quote: new Map(Object.entries(data.initialBalances.quote)),
    },
    assets: {
      used: {
        base: new Map(Object.entries(data.assets.used.base)),
        quote: new Map(Object.entries(data.assets.used.quote)),
      },
      required: {
        base: new Map(Object.entries(data.assets.required.base)),
        quote: new Map(Object.entries(data.assets.required.quote)),
      },
    },
    symbol: new Map(Object.entries(data.symbol)),
  }
}

export const convertHedgeComboBot = (input: CleanHedgeBotSchema) => {
  const data = input
  return {
    ...data,
    currentBalances: {
      long: {
        base: new Map(Object.entries(data.currentBalances.long.base)),
        quote: new Map(Object.entries(data.currentBalances.long.quote)),
      },
      short: {
        base: new Map(Object.entries(data.currentBalances.short.base)),
        quote: new Map(Object.entries(data.currentBalances.short.quote)),
      },
    },
    initialBalances: {
      long: {
        base: new Map(Object.entries(data.initialBalances.long.base)),
        quote: new Map(Object.entries(data.initialBalances.long.quote)),
      },
      short: {
        base: new Map(Object.entries(data.initialBalances.short.base)),
        quote: new Map(Object.entries(data.initialBalances.short.quote)),
      },
    },
    assets: {
      long: {
        used: {
          base: new Map(Object.entries(data.assets.long.used.base)),
          quote: new Map(Object.entries(data.assets.long.used.quote)),
        },
        required: {
          base: new Map(Object.entries(data.assets.long.required.base)),
          quote: new Map(Object.entries(data.assets.long.required.quote)),
        },
      },
      short: {
        used: {
          base: new Map(Object.entries(data.assets.short.used.base)),
          quote: new Map(Object.entries(data.assets.short.used.quote)),
        },
        required: {
          base: new Map(Object.entries(data.assets.short.required.base)),
          quote: new Map(Object.entries(data.assets.short.required.quote)),
        },
      },
    },
    symbol: new Map(Object.entries(data.symbol)),
  }
}

export const convertDCABotToArray = (
  input: ClearDCABotSchema,
  skip = false,
) => {
  const data = skip ? input : convertDCABot(input)
  return {
    ...data,
    currentBalances: {
      base: mapToArray(data.currentBalances.base),
      quote: mapToArray(data.currentBalances.quote),
    },
    initialBalances: {
      base: mapToArray(data.initialBalances.base),
      quote: mapToArray(data.initialBalances.quote),
    },
    assets: {
      used: {
        base: mapToArray(data.assets.used.base),
        quote: mapToArray(data.assets.used.quote),
      },
      required: {
        base: mapToArray(data.assets.required.base),
        quote: mapToArray(data.assets.required.quote),
      },
    },
    symbol: mapToArray(data.symbol),
  }
}

export const convertDCABotToObject = (input: ClearDCABotSchema) => {
  const data = input
  return {
    ...data,
    currentBalances: {
      base: mapToObject(data.currentBalances.base),
      quote: mapToObject(data.currentBalances.quote),
    },
    initialBalances: {
      base: mapToObject(data.initialBalances.base),
      quote: mapToObject(data.initialBalances.quote),
    },
    assets: {
      used: {
        base: mapToObject(data.assets.used.base),
        quote: mapToObject(data.assets.used.quote),
      },
      required: {
        base: mapToObject(data.assets.required.base),
        quote: mapToObject(data.assets.required.quote),
      },
    },
    symbol: mapToObject(data.symbol),
  }
}

export const convertComboBotToArray = (
  input: ClearComboBotSchema,
  skip = false,
) => {
  const data = skip ? input : convertComboBot(input)
  return {
    ...data,
    currentBalances: {
      base: mapToArray(data.currentBalances.base),
      quote: mapToArray(data.currentBalances.quote),
    },
    initialBalances: {
      base: mapToArray(data.initialBalances.base),
      quote: mapToArray(data.initialBalances.quote),
    },
    assets: {
      used: {
        base: mapToArray(data.assets.used.base),
        quote: mapToArray(data.assets.used.quote),
      },
      required: {
        base: mapToArray(data.assets.required.base),
        quote: mapToArray(data.assets.required.quote),
      },
    },
    symbol: mapToArray(data.symbol),
  }
}

export const convertHedgeComboBotToArray = (
  input: CleanHedgeBotSchema,
  skip = false,
) => {
  const data = skip ? input : convertHedgeComboBot(input)
  return {
    ...data,
    currentBalances: {
      long: {
        base: mapToArray(data.currentBalances.long.base),
        quote: mapToArray(data.currentBalances.long.quote),
      },
      short: {
        base: mapToArray(data.currentBalances.short.base),
        quote: mapToArray(data.currentBalances.short.quote),
      },
    },
    initialBalances: {
      long: {
        base: mapToArray(data.initialBalances.long.base),
        quote: mapToArray(data.initialBalances.long.quote),
      },
      short: {
        base: mapToArray(data.initialBalances.short.base),
        quote: mapToArray(data.initialBalances.short.quote),
      },
    },
    assets: {
      long: {
        used: {
          base: mapToArray(data.assets.long.used.base),
          quote: mapToArray(data.assets.long.used.quote),
        },
        required: {
          base: mapToArray(data.assets.long.required.base),
          quote: mapToArray(data.assets.long.required.quote),
        },
      },
      short: {
        used: {
          base: mapToArray(data.assets.short.used.base),
          quote: mapToArray(data.assets.short.used.quote),
        },
        required: {
          base: mapToArray(data.assets.short.required.base),
          quote: mapToArray(data.assets.short.required.quote),
        },
      },
    },
    symbol: mapToArray(data.symbol),
  }
}

export const convertComboBotToObject = (input: ClearComboBotSchema) => {
  const data = input
  return {
    ...data,
    currentBalances: {
      base: mapToObject(data.currentBalances.base),
      quote: mapToObject(data.currentBalances.quote),
    },
    initialBalances: {
      base: mapToObject(data.initialBalances.base),
      quote: mapToObject(data.initialBalances.quote),
    },
    assets: {
      used: {
        base: mapToObject(data.assets.used.base),
        quote: mapToObject(data.assets.used.quote),
      },
      required: {
        base: mapToObject(data.assets.required.base),
        quote: mapToObject(data.assets.required.quote),
      },
    },
    symbol: mapToObject(data.symbol),
  }
}
const botSettingsKeyToPropertyName = (
  key: keyof ClearDCABotSchema['settings'],
) => {
  switch (key) {
    case 'activeOrdersCount':
      return 'Smart orders'
    case 'baseOrderPrice':
      return 'Base order price'
    case 'baseOrderSize':
      return 'Base order size'
    case 'botStart':
      return 'Bot start'
    case 'closeAfterX':
      return 'Close after X close value'
    case 'closeAfterXopen':
      return 'Close after X opened value'
    case 'closeDealType':
      return 'Use close deal type'
    case 'cooldownAfterDealStart':
      return 'Use cooldown after deal start'
    case 'cooldownAfterDealStartInterval':
      return 'Cooldown after deal start interval'
    case 'cooldownAfterDealStartUnits':
      return 'Cooldown after deal start units'
    case 'cooldownAfterDealStop':
      return 'Use cooldown after deal stop'
    case 'cooldownAfterDealStopInterval':
      return 'Cooldown after deal stop interval'
    case 'cooldownAfterDealStopUnits':
      return 'Cooldown after deal stop units'
    case 'cooldownAfterDealStopTrigger':
      return 'Cooldown after deal stop trigger'
    case 'dealCloseCondition':
      return 'Take profit condition'
    case 'dealCloseConditionSL':
      return 'Stop loss condition'
    case 'hodlAt':
      return 'Time trigger at'
    case 'hodlDay':
      return 'Time trigger days'
    case 'hodlNextBuy':
      return 'Time trigger next buy'
    case 'limitTimeout':
      return 'Limit timeout'
    case 'leverage':
      return 'Leverage'
    case 'marginType':
      return 'Margin type'
    case 'maxDealsPerPair':
      return 'Max deals per pair'
    case 'maxNumberOfOpenDeals':
      return 'Max number of open deals'
    case 'maxOpenDeal':
      return 'Max price to open deal'
    case 'minOpenDeal':
      return 'Min price to open deal'
    case 'minTp':
      return 'Min TP'
    case 'moveSL':
      return 'Use move SL'
    case 'moveSLTrigger':
      return 'Move SL trigger'
    case 'moveSLValue':
      return 'Move SL value'
    case 'name':
      return 'Name'
    case 'orderFixedIn':
      return 'Order fixed in'
    case 'orderSize':
      return 'DCA order size'
    case 'orderSizeType':
      return 'Order size type'
    case 'ordersCount':
      return 'DCA orders count'
    case 'profitCurrency':
      return 'Profit currency'
    case 'profitSplitBase':
      return 'Profit kept in base (%)'
    case 'slPerc':
      return 'SL percent'
    case 'startCondition':
      return 'Start condition'
    case 'startOrderType':
      return 'Base order type'
    case 'step':
      return 'DCA orders step'
    case 'stepScale':
      return 'DCA orders step scale'
    case 'stopType':
      return 'Bot stop type'
    case 'strategy':
      return 'Strategy'
    case 'tpPerc':
      return 'TP percent'
    case 'trailingSl':
      return 'Use trailing SL'
    case 'trailingTp':
      return 'Use trailing TP'
    case 'trailingTpPerc':
      return 'Trailing TP percent'
    case 'useBotController':
      return 'Use bot controller'
    case 'useCloseAfterX':
      return 'Use close after X closed'
    case 'useCloseAfterXopen':
      return 'Use close after X opened'
    case 'useDca':
      return 'Use DCA'
    case 'useLimitPrice':
      return 'Use limit price'
    case 'useLimitTimeout':
      return 'Use limit timeout'
    case 'useMinTP':
      return 'Use min TP'
    case 'useMultiSl':
      return 'Use multi SL'
    case 'useMultiTp':
      return 'Use multi TP'
    case 'useSl':
      return 'Use SL'
    case 'useSmartOrders':
      return 'Use smart orders'
    case 'volumeScale':
      return 'Volume scale'
    case 'useTp':
      return 'Use TP'
    case 'singlePosition':
      return 'Single position per pair'
    case 'maxPositionEntries':
      return 'Max entries per position'
    case 'entryExecution':
      return 'Entry execution'
    case 'dcaExecution':
      return 'DCA execution'
    case 'tpExecution':
      return 'Take profit execution'
    case 'slExecution':
      return 'Stop loss execution'
    case 'pair':
      return 'Pairs'
    case 'indicators':
      return 'Indicators'
    case 'indicatorGroups':
      return 'Indicator groups'
    case 'multiTp':
      return 'TP targets'
    case 'multiSl':
      return 'SL targets'
    case 'dcaCustom':
      return 'Custom DCA orders'
    default:
      return key
  }
}

export const getObjectsDiff = (
  oldObject: Record<string, unknown>,
  newObject: Record<string, unknown>,
) => {
  return detailedDiff(oldObject, newObject)
}

export const getSettingsChangeDescription = (
  settings: Record<string, unknown>,
  oldSettings: Record<string, unknown>,
) => {
  const result: string[] = []
  Object.keys(settings).forEach((key: string) => {
    // A key the save leaves undefined keeps its stored value.
    if (settings[key] === undefined) return
    // hodlNextBuy is a timestamp; daily timers only use its (UTC) date,
    // with hodlAt applied in the user's timezone
    const format = (value: unknown) =>
      key === 'hodlNextBuy' && Number(value) > 0
        ? (settings.hodlHourly ?? oldSettings.hodlHourly)
          ? `${new Date(Number(value)).toISOString().slice(0, 16).replace('T', ' ')} UTC`
          : new Date(Number(value)).toISOString().slice(0, 10)
        : value
    const change = describeValueChange(
      key,
      oldSettings[key],
      settings[key],
      format,
    )
    if (change) {
      result.push(
        `${botSettingsKeyToPropertyName(
          key as keyof ClearDCABotSchema['settings'],
        )}: ${change}`,
      )
    }
  })
  return result.join(', ')
}

/** The submitted settings the bot stores, before or after the save. */
export const onlyStoredSettings = (
  submitted: object,
  stored?: object | null,
  saved?: object | null,
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(submitted).filter(
      ([key]) => key in (stored ?? {}) || key in (saved ?? {}),
    ),
  )

/**
 * The submitted settings with the values the save stored. Only submitted keys:
 * the saved document also carries its own `_id` and the schema's defaults.
 */
export const settingsAsSaved = (
  submitted?: object | null,
  saved?: object | null,
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(saved ?? {}).filter(([key]) => key in (submitted ?? {})),
  )

type BotChange = {
  settings?: object
  vars?: BotVars | null
  pairSource?: BotPairSource | null
}

/** Everything a bot save changes, for its event. Empty = nothing changed. */
export const botChangeDescription = (save: BotChange, stored: BotChange) => {
  const bindings = (vars?: BotVars | null) =>
    (vars?.paths ?? [])
      .map((p) => `${p.path}=${p.variable}`)
      .sort()
      .join()
  return [
    getSettingsChangeDescription(
      { ...save.settings } as Record<string, unknown>,
      { ...stored.settings } as Record<string, unknown>,
    ),
    save.vars !== undefined && bindings(save.vars) !== bindings(stored.vars)
      ? 'Global variables changed'
      : '',
    save.pairSource !== undefined &&
    save.pairSource?.listId !== stored.pairSource?.listId
      ? 'Followed coin list changed'
      : '',
  ]
    .filter(Boolean)
    .join(', ')
}

export const futuresPosition = 'Futures position'

/**
 * The subType production's builtin `boterrorrules` give every message holding
 * `reduce-only` / `reduceonly` (Binance's and Bybit's reduce-only refusals
 * among them). Those rules take precedence over `errorDict`, so on a live
 * install a refusal the dict files under {@link futuresPosition} arrives
 * labelled with this one instead. Spec `269`.
 */
export const futuresPositionRestriction = 'Futures position restriction'

export const futuresLiquidation = 'Futures liquidation'

export const exchangeProblems = 'Exchange connection'

export const orderPrice = 'Order price'

/** The venue's market for the pair is closed (Bitget stock tokens off hours). Spec 248. */
export const marketClosed = 'Market closed'

export const exchangeOrdersLimits = 'Exchange orders limits'

export const apiError = 'API keys error'
/** Hyperliquid refuses orders whose builder fee the wallet no longer approves. */
export const builderFeeNotApproved = 'Builder fee'

export const exchangeRules = 'Exchange rules'

export const exchangeRateLimit = 'Exchange rate limit'

const orderParams = 'Order params'

export const indicatorsError = 'Indicators error'

export const orderProcessing = 'Order processing'

/**
 * Permanent jurisdiction / account-eligibility block (e.g. Kraken's
 * `EAccount:Invalid permissions:USDT trading restricted for DE.`). No retry can
 * ever succeed — see `complianceGuard.ts`, which gates the re-send loop.
 */
export const complianceRestriction = 'Compliance restriction'

/**
 * A deal was abandoned with volume still on the exchange — the ordinary result
 * of stopping a bot whose `stopType` is `leave`. Not a failure, but the user
 * now holds an unmanaged position with no TP and no SL, so it must reach them.
 * Its own subType so the admin rules can tune it without touching real errors.
 */
export const positionLeftOpen = 'Position left open'

/**
 * Spec `267`. A spot LONG deal's close ran short: the exchange refused the sale
 * of the rest for insufficient balance. Either the coins are locked by other
 * orders (the deal stays open) or they are gone (the deal closes with
 * `unsoldBase` stamped). Either way the user now holds coins the close did not
 * sell, so it must reach them. A warning, never a bot error.
 */
export const closeLeftUnsold = 'Close left coins unsold'

/**
 * A close request was accepted and answered `ok`, but the engine could not act
 * on it and the deal is still live. Not a malfunction of the bot — the request
 * was lost — but the user believes a position is closed when it is not, so it
 * must reach them. Its own subType so the admin rules can tune it without
 * touching real errors.
 *
 * Raised by calling `processError` with this subType directly; deliberately NOT
 * in `errorDict`, which matches on message text and would then also claim any
 * unrelated message that happened to contain the same words.
 */
export const closeNotActioned = 'Close request not actioned'

/**
 * A trailing TAKE PROFIT could not be executed: the exchange refused the
 * closing order, every retry was refused too, and the deal is still open with
 * its trail paused. Not a malfunction of the bot — the venue said no — but the
 * user has an open, profitable-when-it-fired position that nothing will close
 * for them now, so it must reach them. See spec `050`.
 *
 * Raised by calling `processError` with this subType directly; deliberately
 * NOT in `errorDict`, which matches on message text and would then also claim
 * any unrelated message that happened to contain the same words.
 */
export const trailingCloseFailed = 'Trailing take profit not executed'

/**
 * The engine refused, dropped or failed an action the USER asked for (a start,
 * a stop, a close, a manual "+ New deal"). Written through
 * `MainBot.reportUserRefusal`, which writes one row per occurrence, never
 * puts the bot into error and is never rate limited or grouped: a click must
 * always be answered. Raised directly, never through `errorDict`.
 */
export const userActionRefused = 'User action refused'

/**
 * A webhook signal arrived and was deliberately ignored by the bot's settings
 * (e.g. a close signal on a bot whose close condition is not Webhook). Unlike
 * {@link userActionRefused} it keeps the ordinary re-raise backoff and log
 * policy: signals can arrive every bar, so the user is told, not flooded.
 */
export const webhookSignalIgnored = 'Webhook signal ignored'

/**
 * The venue refused a MARKET base order because its book is in limit-only mode,
 * so the entry was re-placed as a LIMIT one instead of being abandoned. Not a
 * malfunction of the bot — the substitution is the right call and it worked —
 * but the user configured a market entry and got a limit one, and only they can
 * change the bot's entry settings, so it must reach them. See spec `052`.
 *
 * Raised by calling `processError` with this subType directly; deliberately
 * NOT in `errorDict`, which matches on message text and would then also claim
 * any unrelated message that happened to contain the same words.
 */
export const limitOnlyEntryReplaced = 'Market entry replaced with limit'

/**
 * A DCA deal was not opened because the exchange minimum would have raised its
 * base or DCA orders past the configured size (`minOrderFloor.ts`). A
 * property of one PAIR — its minimum — so it is reported per pair: keyed per
 * bot, a 265-pair bot's single row kept the pair tag of the FIRST refusal while
 * its text was rewritten by every later one, so the notification named one pair
 * and tagged another.
 *
 * Raised by calling `processError` with this subType directly; deliberately
 * NOT in `errorDict`, which matches on message text and would then also claim
 * any unrelated message that happened to contain the same words.
 */
export const orderBelowExchangeMinSubType = 'Order below exchange minimum'

/**
 * New deals on a pair are paused because the exchange kept cancelling its base
 * orders with nothing filled (spec `228`). Per pair, raised directly through
 * `processError` like {@link orderBelowExchangeMinSubType}, never matched by
 * text.
 */
export const refusedBaseEntrySubType = 'Base order cancelled by exchange'

/**
 * A combo grid order the venue keeps refusing on price after the engine
 * re-priced it to the venue's band edge or the market, so nothing can place
 * it (`priceBandReprice.ts`). Raised directly through `processError`, never
 * matched by text: the venue's own words classify as the non-erroring
 * `Order price`, which is exactly what hid this condition.
 */
export const unplaceableGridOrderSubType = 'Grid order cannot be placed'

/**
 * The venue refused a DCA or grid order because its price is too far from
 * the market, and the engine is holding it to place once the price comes
 * within range (`outOfBandRetry.ts`). A warning, never a bot error, raised once
 * per held level directly through `processError`, never matched by text.
 */
export const orderWaitingForPrice = 'Order waiting for price'

/**
 * The venue refused an order because position + resting orders on the contract
 * have reached the account's risk tier. Same name as the builtin boterrorrules
 * subType, so installs without the DB rule classify it identically. Gated per
 * order level by `riskTierGuard.ts`.
 */
export const riskTierLimit = 'Risk tier limit'

export const errorDict = {
  'current risk tier': riskTierLimit,
  'Leverage cannot exceed': futuresPosition,
  'was left open on the exchange': positionLeftOpen,
  unknownOid: orderProcessing,
  'Indicators error: ': indicatorsError,
  'Exceeded the maximum allowable position at current leverage':
    futuresPositionRestriction,
  'API key is invalid': apiError,
  'Invalid API-key, IP, or permissions for action': apiError,
  "API key doesn't exist": apiError,
  'KC-API-KEY not exists': apiError,
  'Api key info invalid': apiError,
  'Permission denied, please check your API key permissions.': apiError,
  'Futures Trading Quantitative Rules violated, only reduceOnly order is allowed, please try again later.':
    exchangeRules,
  'Deal cannot start due to max amout of orders on this symbol':
    exchangeOrdersLimits,
  'Reach max open order limit': exchangeOrdersLimits,
  'exceeding the maximum number of orders for total trading pairs':
    exchangeOrdersLimits,
  'Exchange connector | ': exchangeProblems,
  MAX_NUM_ORDERS: exchangeOrdersLimits,
  'Cannot exceed maximum of 500 conditional, TP/SL and active orders':
    exchangeOrdersLimits,
  'Not enough quote to place swap order': 'Grid base order',
  E11000: 'Duplicate key',
  'Duplicated externalId + symbol': 'Duplicate key',
  'Way too much request weight used': 'Binance ban',
  'Not enough balance to start new deal required': 'Cannot start deal',
  'Too Many Requests | 429': 'Kucoin ban',
  'User fee not found': 'User fee error',
  400350: orderPrice,
  400330: orderPrice,
  400360: orderPrice,
  'This bot cannot run, due to max amout of orders on this symbol':
    exchangeOrdersLimits,
  200003: exchangeOrdersLimits,
  'Cannot read balances from db': 'Read balance from db',
  'Order price has too many decimals.': orderParams,
  'Filter failure': orderParams,
  400600: orderParams,
  300000: orderParams,
  400760: orderParams,
  'the order price exceeds the minimum price': orderPrice,
  'Illegal characters found in parameter': orderParams,
  'to 127.0.0.1:27017 closed': 'Db connection error',
  findAndModify: 'Db error',
  'interrupted at shutdown': 'Db error',
  'cursor id': 'Db error',
  'fetch failed': 'Failed to fetch',
  '127.0.0.1:7506': 'Connection to paper trading error',
  'Cannot get prices read ECONNRESET': 'Connection to paper trading error',
  '127.0.0.1:7507': 'Connection to exchange service error',
  '::1:7507': 'Connection to exchange service error',
  'ECONNREFUSED 127.0.0.1:27017': 'Connection to DB refused',
  'Duplicate order sent': 'Duplicate order ID',
  'Duplicate client order ID': 'Duplicate order ID',
  // The wordings OKX and Kraken Futures actually use. Neither contains
  // "duplicate", so both landed Uncategorized despite this class already
  // having an owner.
  'Client order ID already exists': 'Duplicate order ID',
  clientOrderIdAlreadyExist: 'Duplicate order ID',
  'Cannot get prices undefined': 'Unknown error',
  'Service Unavailable': 'Service Unavailable',
  'Cast to': 'Object validation error',
  'would modify the immutable fiel': 'Object validation error',
  'Order already queued for cancellation': 'Order processing',
  'Do not send more than 2 orders per 200ms': 'Order processing',
  'Order cannot be canceled.': 'Order processing',
  'The purchase amount of each order exceeds the estimated maximum':
    'Order processing',
  'The sell quantity per order exceeds the estimated maximum sell quantity.':
    'Order processing',
  'Order has been canceled.': 'Order processing',
  'Order has been filled.': 'Order processing',
  'Invalid API-key, IP,': apiError,
  'API keys and passphrase must be set': apiError,
  400003: apiError,
  'Symbol not whitelisted for API key': apiError,
  400006: apiError,
  'not found in user balances': 'Asset not found in user balances',
  200004: 'Balance insufficient',
  'Account has insufficient balance for requested action.':
    'Balance insufficient',
  'Request failed with status code 408': 'Request timeout',
  'Latest price = 0': 'Wrong data',
  noelem: 'Wrong data',
  '403 Forbidden': 'Exchange refused connection',
  'socket hang up': 'Connection hang up',
  'Cannot find all deals': 'No results in Db',
  'Exchange info not found': 'Cannot find exchange for bot',
  'Amount is lower than min allowed on exchange':
    'Amount of close order too low',
  'Unexpected end of JSON input': 'Wrong response format',
  'set margin': 'Futures Margin',
  'set leverage': 'Futures Leverage',
  'Bot exchange unassigned. Bot will stop': 'Bot exchange unassigned',
  'outside of the recvWindow': 'Exchange failure',
  'cannot run in hedge mode': 'Hedge mode',
  'Cannot start when existing position not met bot settings':
    'Existing position',
  'highest price limit for the buy leg': orderPrice,
  'highest price limit for the sell leg': orderPrice,
  'lowest price limit for the buy leg': orderPrice,
  'lowest price limit for the sell leg': orderPrice,
  'order price exceeds the maximum price limit': orderPrice,
  'order price cannot be lower': orderPrice,
  'order price cannot be higher': orderPrice,
  'cannot be greater than': orderPrice,
  'cannot be lower than': orderPrice,
  "Limit price can't be higher": orderPrice,
  "Limit price can't be lower": orderPrice,
  'Order price is out of permissible range': orderPrice,
  'Order price is not within the price limit': orderPrice,
  'lowest price limit for sell': orderPrice,
  'highest price limit for buy': orderPrice,
  // Bitget spot: `rnvda/usdt trading price cannot exceed 10%` /
  // `the trade price of rmrna/usdt cannot exceed the current price, 20%.`
  'trading price cannot exceed': orderPrice,
  'cannot exceed the current price': orderPrice,
  'market is closed': marketClosed,
  // Kraken Futures: a market switched to cancel-only refuses every new order
  // with the bare status `marketIsCancelOnly` until it reopens. The order is
  // fine; hold it and place it again like a closed market (spec 437).
  marketIsCancelOnly: marketClosed,
  // Kraken Futures: an order priced too far from the market is refused with
  // the bare status `outsidePriceCollar`. A limit-price band like any other
  // venue's: held until the price comes near, never given up (spec 438).
  outsidePriceCollar: orderPrice,
  'Cannot start the bot because of hard limits': 'User limit',
  'Reduce order is rejected': futuresPosition,
  'reduce only order would increase position': futuresPosition,
  'ReduceOnly Order': futuresPosition,
  'current position is zero, cannot fix reduce-only order qty': futuresPosition,
  'Reduce-only rule not satisfied': futuresPosition,
  'The position is being liquidated, unable to place/cancel the order. Please try again later.':
    futuresPosition,
  'orderQty will be truncated to zero.': futuresPosition,
  'No open positions to close.': futuresPosition,
  "You don't have any positions in this contract that can be closed":
    futuresPosition,
  'Bot stopped due to position liquidation': futuresLiquidation,
  'closed due to position liquidation': futuresLiquidation,
  'The order price cannot be': orderPrice,
  'Order qty is not a number': orderParams,
  // Spec `084` §4.3: the submission boundary's own refusal of a size that
  // rounded away to zero. Same class as the non-finite one above.
  'Order qty must be greater than zero': orderParams,
  'The quantity increment is invalid': orderParams,
  'Quantity parameter cannot be empty': orderParams,
  'The order amount must': orderParams,
  'The price increment': orderParams,
  'Failed to get latest price from exchange': exchangeProblems,
  'The price is invalid': orderParams,
  'Price less than min price.': orderPrice,
  'no position to close': futuresPosition,
  'Apikey does not exist': apiError,
  Unauthorized: apiError,
  'cannot be less than': orderPrice,
  'Your api key has expired.': apiError,
  'user or api wallet': apiError,
  // Aster: the agent (API wallet) was removed, replaced or has expired. The
  // connector words it "Invalid API-key: … (No agent found)"; the bare venue
  // text is listed too.
  'No agent found': apiError,
  // Aster: the request's signature did not verify against the agent.
  'Signature check failed': apiError,
  // Aster refuses trading and account calls until the wallet has deposited.
  'This function can only be used after deposit': 'Balance insufficient',
  // Aster: isolated margin refused while the account is in Multi-Assets mode.
  'under the Multi-Assets mode': 'Futures Margin',
  // Its own subType, not apiError: that one's admin userMessage tells the
  // user to check the key and IP whitelist, which is not what is wrong here.
  'Builder fee has not been approved': builderFeeNotApproved,
  'EAPI:Rate limit exceeded': 'Kraken ban',
  // Kraken Futures rate-limit (HTTP 429). Distinct string from spot's EAPI above.
  // The connector now backs off + retries it; if it still bubbles up, treat it as
  // a transient warning (see handleErrors) rather than an uncategorized hard error.
  apiLimitExceeded: exchangeRateLimit,
  'EService:Timeout': exchangeProblems,
  'EService:Unavailable': exchangeProblems,
  'EService:Busy': exchangeProblems,
  'EGeneral:Temporary lockout': 'Kraken ban',
  'EAPI:Invalid key': apiError,
  'EAPI:Invalid signature': apiError,
  'EAPI:Invalid nonce': apiError,
  'EGeneral:Permission denied': apiError,
  'EGeneral:Invalid arguments': orderParams,
  'EOrder:Insufficient funds': 'Balance insufficient',
  'EOrder:Order minimum not met': orderParams,
  'EOrder:Orders limit exceeded': exchangeOrdersLimits,
  'EOrder:Rate limit exceeded': exchangeOrdersLimits,
  'EOrder:Positions limit exceeded': exchangeOrdersLimits,
  'EOrder:Unknown order': 'Order processing',
  'EOrder:Order not found': 'Order processing',
  'EOrder:Cannot cancel order': 'Order processing',
  'EOrder:Order already canceled': 'Order processing',
  'EOrder:Order already closed': 'Order processing',
  'ETrade:Invalid price': orderPrice,
  'ETrade:Invalid volume': orderParams,
  'EFunding:Unknown withdraw key': 'Withdrawal error',
  'EFunding:Invalid amount': orderParams,
  wouldNotReducePosition: futuresPosition,
  // Permanent compliance/jurisdiction blocks. Mirrors the admin-owned
  // `boterrorrules` patterns of the same name so a cold rules cache (and any
  // self-hosted install with no seeded rules) classifies them identically —
  // getErrorSubType consults the DB rules first, so prod behaviour is unchanged.
  'trading restricted for': complianceRestriction,
  'compliance restrictions': complianceRestriction,
  'less than the minimum amount': orderParams,
}

export const getErrorSubType = (string: string): string => {
  // DB-backed rules (boterrorrules, seeded by admin-app; extendable by admins /
  // the Claus reclassifier with no deploy) take precedence over the static
  // dict, so a mislabel can be corrected without shipping code. Falls through
  // to errorDict until the cache first loads. See errorRulesCache.
  const fromRules = matchErrorRuleSubType(string)
  if (fromRules) {
    return fromRules
  }
  for (const [key, value] of Object.entries(errorDict)) {
    if (string.toLowerCase().indexOf(key.toLowerCase()) !== -1) {
      return value
    }
  }
  return 'Uncategorized'
}

export const combineMaps = <T>(
  map1: Map<string, T>,
  map2: Map<string, T>,
): Map<string, T> => {
  const result = new Map()
  map1.forEach((value, key) => {
    result.set(key, value)
  })
  map2.forEach((value, key) => {
    result.set(key, value)
  })
  return result
}

type ReturnBotsByGlobalVars = {
  type: BotType
  total: number
  bots: { _id: string; name: string }[]
}

export type getBotsByGlobalVarOverload = {
  (v: string): Promise<number>
  (v: string, bots: true): Promise<ReturnBotsByGlobalVars[]>
}

type ResponseBot = {
  _id: string
  settings: { name: string }
  vars?: BotVars | null
  status: BotStatusEnum
  paperContext?: boolean
}

const prepareBots = async (bots: ResponseBot[]) => {
  return await Promise.all(
    bots.map(async (b) => {
      let name = b.settings.name ?? ''
      if (b.vars) {
        const findName = b.vars.paths.find((v) => v.path === 'name')
        if (findName) {
          const _var = await globalVarsDb.readData({ _id: findName.variable })
          name = `${_var.data?.result?.value ?? ''}`
        }
      }
      return {
        _id: `${b._id}`,
        name,
        status: b.status,
        paperContext: b.paperContext ?? false,
      }
    }),
  )
}

export const getBotsByGlobalVar: getBotsByGlobalVarOverload = (async (
  v: string,
  bots?: boolean,
) => {
  const filter = {
    isDeleted: { $ne: true },
    'vars.list': v,
  }

  if (bots === true) {
    const fields: ProjectionFields<MainBot> = {
      _id: 1,
      'settings.name': 1,
      vars: 1,
      status: 1,
      paperContext: 1,
    }
    const options = { limit: 500 }
    const findDca = await dcaBotDb.readData<ResponseBot>(
      filter,
      fields,
      options,
      true,
      true,
    )
    const findCombo = await comboBotDb.readData<ResponseBot>(
      filter,
      fields,
      options,
      true,
      true,
    )
    const findGrid = await botDb.readData<ResponseBot>(
      filter,
      fields,
      options,
      true,
      true,
    )
    return [
      {
        type: BotType.dca,
        total: findDca.data?.count ?? 0,
        bots: await prepareBots(findDca.data?.result ?? []),
      },
      {
        type: BotType.combo,
        total: findCombo.data?.count ?? 0,
        bots: await prepareBots(findCombo.data?.result ?? []),
      },
      {
        type: BotType.grid,
        total: findGrid.data?.count ?? 0,
        bots: await prepareBots(findGrid.data?.result ?? []),
      },
    ] as ReturnBotsByGlobalVars[]
  }

  const findDca = await dcaBotDb.countData(filter)
  const findCombo = await comboBotDb.countData(filter)
  const findGrid = await botDb.countData(filter)
  return ((findDca.data?.result ?? 0) +
    (findCombo.data?.result ?? 0) +
    (findGrid.data?.result ?? 0)) as number
}) as getBotsByGlobalVarOverload

export const updateRelatedBotsInVar = async (vars: string[]) => {
  for (const v of vars) {
    const bots = await getBotsByGlobalVar(v)
    await globalVarsDb.updateData({ _id: v }, { $set: { botAmount: bots } })
  }
}

const checkNumber = (num: unknown, notZero = false) =>
  typeof num === 'undefined' ||
  (typeof num === 'number' && !isNaN(num) && (notZero ? num !== 0 : true))

const checkStringAsNumber = (num: unknown, notZero = false) =>
  typeof num === 'undefined' ||
  (typeof num === 'string' && num !== '' && checkNumber(+num, notZero))

const checkString = (str: unknown) =>
  typeof str === 'undefined' || typeof str === 'string'

const checkStringAsEnum = (str: unknown, enumValues: string[]) =>
  typeof str === 'undefined' ||
  (typeof str === 'string' && str !== '' && enumValues.includes(str))

const checkBoolean = (bool: unknown) =>
  typeof bool === 'undefined' ||
  (typeof bool === 'boolean' && !isNaN(bool as unknown as number))

const checkArray = (arr: unknown) =>
  typeof arr === 'undefined' || (Array.isArray(arr) && arr.length > 0)

const allowedSettingsKeys = [
  'ordersCount',
  'tpPerc',
  'slPerc',
  'profitCurrency',
  'profitSplitBase',
  'avgPrice',
  'orderSize',
  'useTp',
  'useSl',
  'useDca',
  'useSmartOrders',
  'activeOrdersCount',
  'volumeScale',
  'stepScale',
  'dealCloseConditionSL',
  'useMultiSl',
  'multiSl',
  'baseSlOn',
  'comboTpBase',
  'trailingSl',
  'moveSL',
  'moveSLTrigger',
  'moveSLValue',
  'moveSLForAll',
  'dealCloseCondition',
  'closeByTimer',
  'closeByTimerValue',
  'closeByTimerUnits',
  'useMultiTp',
  'multiTp',
  'trailingTp',
  'trailingTpPerc',
  'dcaCondition',
  'dcaCustom',
  'pair',
  'step',
]
const onlyDcaSettingsKeys = [
  'profitSplitBase',
  'orderSize',
  'dealCloseConditionSL',
  'useMultiSl',
  'multiSl',
  'trailingSl',
  'moveSL',
  'moveSLTrigger',
  'moveSLValue',
  'moveSLForAll',
  'dealCloseCondition',
  'useMultiTp',
  'multiTp',
  // Spec 408 §6.3: combo bots trail their take profit too, so `trailingTp` /
  // `trailingTpPerc` are no longer DCA-only.
  'dcaCondition',
  'dcaCustom',
  'pair',
]
/** Spec 204: close by timer is on DCA and Combo, not on a Hedge Combo leg. */
export const closeByTimerSettingsKeys = [
  'closeByTimer',
  'closeByTimerValue',
  'closeByTimerUnits',
]
const onlyComboSettingsKeys = ['comboTpBase']
/**
 * A percentage the engine will turn into a price must parse as a finite number.
 * `parseFloat('abc')` is NaN, and a NaN stop-loss percentage leaves the engine
 * with a level of 0: a long deal's stop can then never trigger and a short
 * deal's triggers on the next tick. Accepts what the deal forms send (numeric
 * strings) and plain numbers.
 */
const isFiniteNumberLike = (v: unknown) =>
  typeof v === 'number'
    ? Number.isFinite(v)
    : typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v)

/**
 * Deal-edit guard shared by every route (GraphQL, REST v1, REST v2) that ends
 * in `updateDCADealSettings` / `updateComboDealSettings`.
 *
 * Unlike {@link checkDCADealSettings} it does not police which keys a caller
 * may send. The dashboard's deal drawer sends many keys that validator does
 * not list, often as null. It looks only at the settings the deal will have
 * after the edit, and refuses when stop loss or take profit is switched on
 * but the number the engine needs for it cannot be parsed.
 */
export const checkDealEditProtectionNumbers = (
  current: Partial<DCADealsSettings>,
  patch: Partial<DCADealsSettings>,
  opts: {
    /** `vars.paths[].path` of the bot: a value bound to a global variable is
     * resolved at run time, so its stored copy is not what the engine reads. */
    boundPaths?: string[]
    /** A hedge leg whose stop loss / take profit the hedge owns (externalSl /
     * externalTp) does not read its own percentage. */
    skipSl?: boolean
    skipTp?: boolean
  } = {},
): { status: StatusEnum.ok } | { status: StatusEnum.notok; reason: string } => {
  const merged = { ...(current ?? {}), ...(patch ?? {}) } as Partial<
    DCADealsSettings
  >
  const bound = (key: string) =>
    (opts.boundPaths ?? []).some(
      (p) => p === `settings.${key}` || p.startsWith(`settings.${key}.`),
    )
  const slByPercent =
    !opts.skipSl &&
    !bound('slPerc') &&
    !bound('multiSl') &&
    !bound('fixedSlPrice') &&
    !!merged.useSl &&
    (merged.dealCloseConditionSL === undefined ||
      merged.dealCloseConditionSL === null ||
      merged.dealCloseConditionSL === CloseConditionEnum.tp)
  if (slByPercent) {
    if (merged.useMultiSl) {
      if (
        !(merged.multiSl ?? []).every((t) => isFiniteNumberLike(t?.target))
      ) {
        return {
          status: StatusEnum.notok,
          reason: 'Stop loss levels must be numbers',
        }
      }
    } else if (
      !(
        merged.useFixedSLPrices && isFiniteNumberLike(merged.fixedSlPrice)
      ) &&
      !isFiniteNumberLike(merged.slPerc)
    ) {
      return {
        status: StatusEnum.notok,
        reason: 'Stop loss % must be a number',
      }
    }
  }
  const tpByPercent =
    !opts.skipTp &&
    !bound('tpPerc') &&
    !bound('multiTp') &&
    !bound('fixedTpPrice') &&
    !!merged.useTp &&
    (merged.dealCloseCondition === undefined ||
      merged.dealCloseCondition === null ||
      merged.dealCloseCondition === CloseConditionEnum.tp)
  if (tpByPercent) {
    if (merged.useMultiTp) {
      if (
        !(merged.multiTp ?? []).every((t) => isFiniteNumberLike(t?.target))
      ) {
        return {
          status: StatusEnum.notok,
          reason: 'Take profit levels must be numbers',
        }
      }
    } else if (
      !(
        merged.useFixedTPPrices && isFiniteNumberLike(merged.fixedTpPrice)
      ) &&
      !isFiniteNumberLike(merged.tpPerc)
    ) {
      return {
        status: StatusEnum.notok,
        reason: 'Take profit % must be a number',
      }
    }
  }
  return { status: StatusEnum.ok }
}

/** Spec 410: minimum price move (%) a combo take profit may need. */
export const COMBO_TP_MIN_PRICE_MOVE = 0.3

/**
 * Spec 410 §2: the leverage the engine applies to a bot's take profit maths.
 * Same rule as the TP check in `dealMonitor.ts`.
 */
export const comboTpEffectiveLeverage = (s: {
  futures?: boolean | null
  marginType?: string | null
  leverage?: number | string | null
}) => {
  if (!s.futures || s.marginType === 'inherit') {
    return 1
  }
  const lev = +(s.leverage ?? 1)
  return Number.isFinite(lev) && lev > 0 ? lev : 1
}

/** Spec 410 §3.1: the smallest `tpPerc` a combo at this leverage may use. */
export const comboTpMinPerc = (leverage: number) =>
  Math.round(COMBO_TP_MIN_PRICE_MOVE * leverage * 1000) / 1000

type ComboTpFloorState = { active: boolean; lev: number; tp: number | null }

const comboTpFloorState = (
  m: Partial<ComboBotSettings>,
  boundPaths: string[],
): ComboTpFloorState => {
  const bound = (key: string) =>
    boundPaths.some(
      (b) => b === `settings.${key}` || b.startsWith(`settings.${key}.`),
    )
  const lev = comboTpEffectiveLeverage(
    m as Parameters<typeof comboTpEffectiveLeverage>[0],
  )
  const active =
    !!m.useTp &&
    !m.useFixedTPPrices &&
    (m.dealCloseCondition === undefined ||
      m.dealCloseCondition === null ||
      m.dealCloseCondition === CloseConditionEnum.tp)
  const values: number[] = []
  if (m.useMultiTp && !bound('multiTp')) {
    for (const t of m.multiTp ?? []) {
      values.push(+(t?.target ?? NaN))
    }
  } else if (!m.useMultiTp && !bound('tpPerc')) {
    values.push(+(m.tpPerc ?? NaN))
  }
  // Unparseable values are checkDealEditProtectionNumbers' job.
  const ok = values.filter((v) => Number.isFinite(v) && v > 0)
  return { active, lev, tp: ok.length ? Math.min(...ok) : null }
}

/**
 * Spec 410 §3: a combo take profit must need at least a
 * {@link COMBO_TP_MIN_PRICE_MOVE}% price move (tpPerc / leverage).
 *
 * Checked only when the edit changes what the rule reads (§3.3): the
 * effective take profit, leverage or whether TP is on. Compared as computed
 * numbers, not raw fields, because the dashboard re-sends every field on save
 * (leverage as string or number, multi TP with or without ids). A bot stored
 * below the floor keeps running and stays editable in every other field. On
 * create pass `current = {}`.
 */
export const checkComboTpFloor = (
  current: Partial<ComboBotSettings> | Record<string, unknown>,
  patch: Partial<ComboBotSettings> | Record<string, unknown>,
  opts: { boundPaths?: string[] } = {},
): { status: StatusEnum.ok } | { status: StatusEnum.notok; reason: string } => {
  const cur = (current ?? {}) as Record<string, unknown>
  const p = Object.fromEntries(
    Object.entries((patch ?? {}) as Record<string, unknown>).filter(
      ([, v]) => v !== undefined,
    ),
  )
  const paths = opts.boundPaths ?? []
  const after = comboTpFloorState(
    { ...cur, ...p } as Partial<ComboBotSettings>,
    paths,
  )
  if (!after.active || after.tp === null) {
    return { status: StatusEnum.ok }
  }
  const min = comboTpMinPerc(after.lev)
  if (after.tp + 1e-9 >= min) {
    return { status: StatusEnum.ok }
  }
  const isCreate = Object.keys(cur).length === 0
  if (!isCreate) {
    const before = comboTpFloorState(cur as Partial<ComboBotSettings>, paths)
    if (
      before.active === after.active &&
      before.lev === after.lev &&
      before.tp === after.tp
    ) {
      return { status: StatusEnum.ok }
    }
  }
  const move = Math.round((after.tp / after.lev) * 1000) / 1000
  return {
    status: StatusEnum.notok,
    reason: `Take profit ${after.tp}% at ${after.lev}x is a ${move}% price move; the minimum for combo bots is ${COMBO_TP_MIN_PRICE_MOVE}% (enter at least ${min}%).`,
  }
}

export const checkDCADealSettings = (
  parentSettings: DCABotSettings | DCADealsSettings,
  settings: Partial<DCADealsSettings>,
  combo: boolean,
  allowedKeys = allowedSettingsKeys,
  onlyDcaKeys = onlyDcaSettingsKeys,
  onlyComboKeys = onlyComboSettingsKeys,
  dcaConditions: string[] = [
    DCAConditionEnum.percentage,
    DCAConditionEnum.custom,
  ],
): { status: StatusEnum.ok } | { status: StatusEnum.notok; reason: string } => {
  const keys = Object.keys(settings)
  if (keys.length === 0) {
    return { status: StatusEnum.notok, reason: 'No settings' }
  }

  const multiTpKeys = ['target', 'amount', 'uuid']
  const dcaCustomKeys = ['step', 'size', 'uuid']

  if (!keys.every((k) => allowedKeys.includes(k))) {
    return { status: StatusEnum.notok, reason: 'Unknown settings' }
  }
  if (!combo && keys.some((k) => onlyComboKeys.includes(k))) {
    return {
      status: StatusEnum.notok,
      reason: 'Some settings not supported in DCA deals',
    }
  }
  if (combo && keys.some((k) => onlyDcaKeys.includes(k))) {
    return {
      status: StatusEnum.notok,
      reason: 'Some settings not supported in combo deals',
    }
  }

  const checkTypes =
    checkStringAsNumber(settings.step, true) &&
    checkNumber(settings.ordersCount, true) &&
    checkStringAsNumber(settings.tpPerc, true) &&
    checkStringAsEnum(settings.profitCurrency, ['quote', 'base']) &&
    checkStringAsNumber(settings.profitSplitBase) &&
    checkStringAsNumber(settings.baseOrderSize, true) &&
    checkStringAsNumber(settings.orderSize, true) &&
    checkBoolean(settings.useTp) &&
    checkBoolean(settings.useSmartOrders) &&
    checkNumber(settings.activeOrdersCount, true) &&
    checkBoolean(settings.useSl) &&
    checkBoolean(settings.useDca) &&
    checkStringAsNumber(settings.slPerc, true) &&
    checkStringAsNumber(settings.avgPrice, true) &&
    checkStringAsNumber(settings.volumeScale, true) &&
    checkStringAsNumber(settings.stepScale, true) &&
    checkStringAsEnum(settings.dealCloseConditionSL, [CloseConditionEnum.tp]) &&
    checkBoolean(settings.useMultiSl) &&
    checkArray(settings.multiSl) &&
    checkStringAsEnum(settings.baseSlOn, [
      BaseSlOnEnum.start,
      BaseSlOnEnum.avg,
    ]) &&
    checkStringAsEnum(settings.comboTpBase, [
      ComboTpBase.filled,
      ComboTpBase.full,
    ]) &&
    checkBoolean(settings.trailingSl) &&
    checkBoolean(settings.moveSL) &&
    checkStringAsNumber(settings.moveSLTrigger, true) &&
    checkStringAsNumber(settings.moveSLValue, true) &&
    checkStringAsEnum(settings.dealCloseCondition, [CloseConditionEnum.tp]) &&
    checkBoolean(settings.closeByTimer) &&
    checkNumber(settings.closeByTimerValue, true) &&
    checkStringAsEnum(settings.closeByTimerUnits, [
      CooldownUnits.days,
      CooldownUnits.hours,
      CooldownUnits.minutes,
      CooldownUnits.seconds,
    ]) &&
    checkBoolean(settings.useMultiTp) &&
    checkArray(settings.multiTp) &&
    checkBoolean(settings.trailingTp) &&
    checkStringAsNumber(settings.trailingTpPerc, true) &&
    checkStringAsEnum(settings.dcaCondition, dcaConditions) &&
    checkArray(settings.dcaCustom)
  if (!checkTypes) {
    return { status: StatusEnum.notok, reason: 'Wrong settings' }
  }
  if (settings.useMultiSl) {
    if (
      settings.trailingSl ||
      (typeof settings.trailingSl === 'undefined' && parentSettings.trailingSl)
    ) {
      return {
        status: StatusEnum.notok,
        reason: 'Cannot enable multi SL with trailing SL',
      }
    }
    if (
      settings.moveSL ||
      (typeof settings.moveSL === 'undefined' && parentSettings.moveSL)
    ) {
      return {
        status: StatusEnum.notok,
        reason: 'Cannot enable multi SL with move SL',
      }
    }
    const msl = settings?.multiSl ?? parentSettings?.multiSl
    if (!msl?.length) {
      return { status: StatusEnum.notok, reason: 'No multi sl' }
    }
    const check = msl.every(
      (s) =>
        s.amount &&
        checkStringAsNumber(s.amount, true) &&
        s.target &&
        checkStringAsNumber(s.target, true) &&
        s.uuid,
    )
    if (!check) {
      return { status: StatusEnum.notok, reason: 'Wrong multi sl' }
    }
    const mslKeys = msl.map((s) => s.uuid)
    const mslKeysSet = new Set(mslKeys)
    if (mslKeys.length !== mslKeysSet.size) {
      return { status: StatusEnum.notok, reason: 'Duplicate multi sl uuid' }
    }
    // Validate each item's KEYS are within the allowed set (target/amount/uuid).
    // NB: must check Object.keys(s), not the uuid values — comparing uuid values
    // against the key-name list rejects every real uuid (only the REST API path runs
    // this validator; the GraphQL/UI path does not, which is why the UI was unaffected).
    if (
      !msl.every((s) => Object.keys(s).every((k) => multiTpKeys.includes(k)))
    ) {
      return { status: StatusEnum.notok, reason: 'Unknown multi sl settings' }
    }
  }
  if (settings.trailingSl) {
    if (
      settings.moveSL ||
      (typeof settings.moveSL === 'undefined' && parentSettings.moveSL)
    ) {
      return {
        status: StatusEnum.notok,
        reason: 'Cannot enable trailing sl with move SL',
      }
    }
    if (
      settings.useMultiSl ||
      (typeof settings.useMultiSl === 'undefined' && parentSettings.useMultiSl)
    ) {
      return {
        status: StatusEnum.notok,
        reason: 'Cannot enable trailing sl with multi SL',
      }
    }
  }
  if (settings.moveSL) {
    if (
      settings.trailingSl ||
      (typeof settings.trailingSl === 'undefined' && parentSettings.trailingSl)
    ) {
      return {
        status: StatusEnum.notok,
        reason: 'Cannot enable move SL with trailing SL',
      }
    }
    if (
      settings.useMultiSl ||
      (typeof settings.useMultiSl === 'undefined' && parentSettings.useMultiSl)
    ) {
      return {
        status: StatusEnum.notok,
        reason: 'Cannot enable move SL with multi SL',
      }
    }
  }

  if (settings.closeByTimer) {
    if (!settings.closeByTimerUnits) {
      return { status: StatusEnum.notok, reason: 'No close by timer units' }
    }
    if (!settings.closeByTimerValue) {
      return { status: StatusEnum.notok, reason: 'No close by timer value' }
    }
  }

  if (settings.useMultiTp) {
    if (
      settings.trailingTp ||
      (typeof settings.trailingTp === 'undefined' && parentSettings.trailingTp)
    ) {
      return {
        status: StatusEnum.notok,
        reason: 'Cannot enable multi TP with trailing TP',
      }
    }
    const mtp = settings?.multiTp ?? parentSettings?.multiTp
    if (!mtp?.length) {
      return { status: StatusEnum.notok, reason: 'No multi tp' }
    }
    const check = mtp.every(
      (s) =>
        s.amount &&
        checkStringAsNumber(s.amount, true) &&
        s.target &&
        checkStringAsNumber(s.target, true) &&
        s.uuid,
    )
    if (!check) {
      return { status: StatusEnum.notok, reason: 'Wrong multi tp' }
    }
    const mtpKeys = mtp.map((s) => s.uuid)
    const mtpKeysSet = new Set(mtpKeys)
    if (mtpKeys.length !== mtpKeysSet.size) {
      return { status: StatusEnum.notok, reason: 'Duplicate multi tp uuid' }
    }
    // Validate each item's KEYS are within the allowed set (target/amount/uuid).
    // NB: must check Object.keys(s), not the uuid values — comparing uuid values
    // against the key-name list rejects every real uuid (only the REST API path runs
    // this validator; the GraphQL/UI path does not, which is why the UI was unaffected).
    if (
      !mtp.every((s) => Object.keys(s).every((k) => multiTpKeys.includes(k)))
    ) {
      return { status: StatusEnum.notok, reason: 'Unknown multi tp settings' }
    }
  }
  if (settings.trailingTp) {
    if (
      settings.useMultiTp ||
      (typeof settings.useMultiTp === 'undefined' && parentSettings.useMultiTp)
    ) {
      return {
        status: StatusEnum.notok,
        reason: 'Cannot enable trailing TP with multi TP',
      }
    }
    if (!settings.trailingTpPerc) {
      return { status: StatusEnum.notok, reason: 'No trailing tp percent' }
    }
  }

  if (settings.dcaCondition === DCAConditionEnum.custom) {
    const custom = settings?.dcaCustom ?? parentSettings?.dcaCustom
    if (!custom?.length) {
      return { status: StatusEnum.notok, reason: 'No custom dca' }
    }
    const check = custom.every(
      (s) =>
        s.size &&
        checkStringAsNumber(s.size, true) &&
        s.step &&
        checkStringAsNumber(s.step, true) &&
        s.uuid,
    )
    if (!check) {
      return { status: StatusEnum.notok, reason: 'Wrong custom dca' }
    }
    const customKeys = custom.map((s) => s.uuid)
    const customKeysSet = new Set(customKeys)
    if (customKeys.length !== customKeysSet.size) {
      return { status: StatusEnum.notok, reason: 'Duplicate custom dca uuid' }
    }
    if (!customKeys.every((k) => dcaCustomKeys.includes(k))) {
      return { status: StatusEnum.notok, reason: 'Unknown dca custom settings' }
    }
  }

  return { status: StatusEnum.ok }
}

/** Spec 139: the single-position keys a DCA settings update accepts. */
const singlePositionKeys = [
  'singlePosition',
  'maxPositionEntries',
  'adoptOpenDeals',
]

export const checkDCABotSettings = (
  botSettings: DCABotSettings,
  settings: Partial<DCABotSettings>,
  combo: boolean,
): { status: StatusEnum.ok } | { status: StatusEnum.notok; reason: string } => {
  const allowedKeys = [
    ...allowedSettingsKeys,
    'name',
    'baseOrderSize',
    'baseStep',
    'baseGridLevels',
    'gridLevel',
    'orderSizeType',
    'startOrderType',
    'useRiskReduction',
    'riskReductionValue',
    'useReinvest',
    'reinvestValue',
    'skipBalanceCheck',
    'startCondition',
    'maxNumberOfOpenDeals',
    'useStaticPriceFilter',
    'minOpenDeal',
    'maxOpenDeal',
    'useDynamicPriceFilter',
    'dynamicPriceFilterDirection',
    'dynamicPriceFilterOverValue',
    'dynamicPriceFilterUnderValue',
    'dynamicPriceFilterPriceType',
    'useNoOverlapDeals',
    'useCooldown',
    'cooldownAfterDealStart',
    'cooldownAfterDealStartInterval',
    'cooldownAfterDealStartUnits',
    'cooldownAfterDealStop',
    'cooldownAfterDealStopInterval',
    'cooldownAfterDealStopUnits',
    'cooldownAfterDealStopTrigger',
    'useActiveMinigrids',
    'comboActiveMinigrids',
    'comboUseSmartGrids',
    'comboSmartGridsCount',
    // Full-array replacements, validated by applyIndicatorSettingsUpdate.
    'indicators',
    'indicatorGroups',
    // Spec 139 — single position per pair (DCA only). `adoptOpenDeals` is
    // not a setting: it lets the change adopt the open deals (§5.1.2).
    ...singlePositionKeys,
  ]
  const onlyDcaKeys = [
    ...[...onlyDcaSettingsKeys].filter((v) => v !== 'orderSize'),
    ...singlePositionKeys,
  ]

  const onlyComboKeys = [
    ...onlyComboSettingsKeys,
    'baseStep',
    'baseGridLevels',
    'gridLevel',
    'useActiveMinigrids',
    'comboActiveMinigrids',
    'comboUseSmartGrids',
    'comboSmartGridsCount',
  ]

  const basic = checkDCADealSettings(
    botSettings,
    settings,
    combo,
    allowedKeys,
    onlyDcaKeys,
    onlyComboKeys,
    // A bot (not a running deal) may move onto indicator-driven DCA
    // orders; applyIndicatorSettingsUpdate checks it has a startDca indicator.
    [
      DCAConditionEnum.percentage,
      DCAConditionEnum.custom,
      DCAConditionEnum.indicators,
    ],
  )
  if (basic.status === StatusEnum.notok) {
    return basic
  }

  const checkTypes =
    checkStringAsNumber(settings.step, true) &&
    checkString(settings.name) &&
    checkStringAsNumber(settings.baseOrderSize, true) &&
    checkStringAsNumber(settings.baseStep, true) &&
    checkStringAsNumber(settings.baseGridLevels, true) &&
    checkStringAsNumber(settings.gridLevel, true) &&
    checkStringAsEnum(settings.orderSizeType, [
      OrderSizeTypeEnum.base,
      OrderSizeTypeEnum.percFree,
      OrderSizeTypeEnum.percTotal,
      OrderSizeTypeEnum.quote,
      OrderSizeTypeEnum.usd,
    ]) &&
    checkStringAsEnum(settings.startOrderType, [
      OrderTypeEnum.limit,
      OrderTypeEnum.market,
    ]) &&
    checkBoolean(settings.useRiskReduction) &&
    checkStringAsNumber(settings.riskReductionValue, true) &&
    checkBoolean(settings.useReinvest) &&
    checkStringAsNumber(settings.reinvestValue, true) &&
    checkBoolean(settings.skipBalanceCheck) &&
    checkStringAsEnum(settings.startCondition, [
      StartConditionEnum.asap,
      StartConditionEnum.manual,
      // Needs a startDeal indicator; applyIndicatorSettingsUpdate checks it.
      StartConditionEnum.ti,
    ]) &&
    checkStringAsNumber(settings.maxNumberOfOpenDeals, true) &&
    checkBoolean(settings.useStaticPriceFilter) &&
    checkStringAsNumber(settings.minOpenDeal, true) &&
    checkStringAsNumber(settings.maxOpenDeal, true) &&
    checkBoolean(settings.useDynamicPriceFilter) &&
    checkStringAsEnum(settings.dynamicPriceFilterDirection, [
      DynamicPriceFilterDirectionEnum.over,
      DynamicPriceFilterDirectionEnum.under,
      DynamicPriceFilterDirectionEnum.overAndUnder,
    ]) &&
    checkStringAsNumber(settings.dynamicPriceFilterOverValue, true) &&
    checkStringAsNumber(settings.dynamicPriceFilterUnderValue, true) &&
    checkStringAsEnum(settings.dynamicPriceFilterPriceType, [
      DynamicPriceFilterPriceTypeEnum.avg,
      DynamicPriceFilterPriceTypeEnum.entry,
    ]) &&
    checkBoolean(settings.useNoOverlapDeals) &&
    checkBoolean(settings.useCooldown) &&
    checkStringAsNumber(settings.cooldownAfterDealStart, true) &&
    checkStringAsEnum(settings.cooldownAfterDealStartUnits, [
      CooldownUnits.days,
      CooldownUnits.hours,
      CooldownUnits.minutes,
      CooldownUnits.seconds,
    ]) &&
    checkNumber(settings.cooldownAfterDealStartInterval, true) &&
    checkStringAsNumber(settings.cooldownAfterDealStop, true) &&
    checkStringAsEnum(settings.cooldownAfterDealStopUnits, [
      CooldownUnits.days,
      CooldownUnits.hours,
      CooldownUnits.minutes,
      CooldownUnits.seconds,
    ]) &&
    checkNumber(settings.cooldownAfterDealStopInterval, true) &&
    checkStringAsEnum(settings.cooldownAfterDealStopTrigger, [
      CooldownStopTriggerEnum.any,
      CooldownStopTriggerEnum.sl,
      CooldownStopTriggerEnum.loss,
    ]) &&
    checkBoolean(settings.useActiveMinigrids) &&
    checkBoolean(settings.comboUseSmartGrids) &&
    checkStringAsNumber(settings.comboActiveMinigrids, true) &&
    checkNumber(settings.comboSmartGridsCount, true)
  if (!checkTypes) {
    return { status: StatusEnum.notok, reason: 'Wrong settings' }
  }

  if (settings.pair?.length && !botSettings.useMulti) {
    return {
      status: StatusEnum.notok,
      reason: 'Pair update is not supported in single coin bots',
    }
  }

  if (settings.useReinvest) {
    if (!settings.reinvestValue && !botSettings.useReinvest) {
      return {
        status: StatusEnum.notok,
        reason: 'Reinvest value is required',
      }
    }
  }
  if (settings.useRiskReduction) {
    if (!settings.riskReductionValue && !botSettings.useRiskReduction) {
      return {
        status: StatusEnum.notok,
        reason: 'Risk reduction value is required',
      }
    }
  }
  if (
    settings.useStaticPriceFilter &&
    !settings.minOpenDeal &&
    !botSettings.minOpenDeal &&
    !settings.maxOpenDeal &&
    !botSettings.maxOpenDeal
  ) {
    return {
      status: StatusEnum.notok,
      reason: 'Min or max price to open deal is required',
    }
  }
  if (settings.useDynamicPriceFilter) {
    const dir =
      settings.dynamicPriceFilterDirection ??
      botSettings.dynamicPriceFilterDirection
    const priceType =
      settings.dynamicPriceFilterPriceType ??
      botSettings.dynamicPriceFilterPriceType
    if (!priceType) {
      return {
        status: StatusEnum.notok,
        reason: 'Dynamic price filter type is required',
      }
    }
    if (!dir) {
      return {
        status: StatusEnum.notok,
        reason: 'Dynamic price filter direction is required',
      }
    }
    const over =
      settings.dynamicPriceFilterOverValue ??
      botSettings.dynamicPriceFilterOverValue
    const under =
      settings.dynamicPriceFilterUnderValue ??
      botSettings.dynamicPriceFilterUnderValue

    if (dir === DynamicPriceFilterDirectionEnum.over && !over) {
      return {
        status: StatusEnum.notok,
        reason: 'Dynamic price filter over value is required',
      }
    }
    if (dir === DynamicPriceFilterDirectionEnum.under && !under) {
      return {
        status: StatusEnum.notok,
        reason: 'Dynamic price filter under value is required',
      }
    }
    if (
      dir === DynamicPriceFilterDirectionEnum.overAndUnder &&
      (!over || !under)
    ) {
      return {
        status: StatusEnum.notok,
        reason: 'Dynamic price filter over and under value is required',
      }
    }
  }

  if (settings.cooldownAfterDealStart) {
    const interval =
      settings.cooldownAfterDealStartInterval ??
      botSettings.cooldownAfterDealStartInterval
    const units =
      settings.cooldownAfterDealStartUnits ??
      botSettings.cooldownAfterDealStartUnits
    if (!interval) {
      return {
        status: StatusEnum.notok,
        reason: 'Cooldown after deal start interval is required',
      }
    }
    if (!units) {
      return {
        status: StatusEnum.notok,
        reason: 'Cooldown after deal start units is required',
      }
    }
  }
  if (settings.cooldownAfterDealStop) {
    const interval =
      settings.cooldownAfterDealStopInterval ??
      botSettings.cooldownAfterDealStopInterval
    const units =
      settings.cooldownAfterDealStopUnits ??
      botSettings.cooldownAfterDealStopUnits
    if (!interval) {
      return {
        status: StatusEnum.notok,
        reason: 'Cooldown after deal stop interval is required',
      }
    }
    if (!units) {
      return {
        status: StatusEnum.notok,
        reason: 'Cooldown after deal stop units is required',
      }
    }
  }

  if (combo) {
    if (settings.useActiveMinigrids) {
      if (!settings.comboActiveMinigrids && !botSettings.comboActiveMinigrids) {
        return {
          status: StatusEnum.notok,
          reason: 'Combo active minigrids is required',
        }
      }
    }
    if (settings.comboUseSmartGrids) {
      if (!settings.comboSmartGridsCount && !botSettings.comboSmartGridsCount) {
        return {
          status: StatusEnum.notok,
          reason: 'Combo smart grids count is required',
        }
      }
    }
  }

  if (
    !checkBoolean(settings.singlePosition) ||
    !checkBoolean((settings as { adoptOpenDeals?: unknown }).adoptOpenDeals) ||
    !(
      typeof settings.maxPositionEntries === 'undefined' ||
      settings.maxPositionEntries === '' ||
      (checkStringAsNumber(settings.maxPositionEntries) &&
        Number.isInteger(+settings.maxPositionEntries) &&
        +settings.maxPositionEntries >= 0)
    )
  ) {
    return { status: StatusEnum.notok, reason: 'Wrong settings' }
  }
  // Spec 139 §7 / §2.3.3, on the settings the bot will run with.
  const singlePositionError = singlePositionSettingsError({
    ...botSettings,
    ...settings,
  })
  if (singlePositionError) {
    return { status: StatusEnum.notok, reason: singlePositionError }
  }

  return { status: StatusEnum.ok }
}

// OKX Europe X-Perp pairs (e.g. `AAVE-USD_UM_XPERP`) already use the
// canonical dash-separated `base-quote` pair format with a `_UM_XPERP`
// contract-type suffix appended - the `_` in that suffix is not a
// legacy `base_quote` delimiter and must not be split on below.
export const isXperpPair = (pair: string) => /_UM_XPERP$/i.test(pair)

export type PairLike = {
  pair: string
  baseAsset: { name: string }
  quoteAsset: { name: string }
}

/**
 * Resolve one pair string against an exchange's `pairs` rows.
 *
 * Two formats reach us, and only one of them is a key:
 *
 * - the **exchange-native symbol** (`ARBUSDT`, `BTCUSD_PERP`,
 *   `BTCUSDT_260925`, `AAVE-USD_UM_XPERP`) - what every bot stores in
 *   `settings.pair`, what `Bot.createBot`/`prepareDCABot` look up, and what
 *   every API read hands back;
 * - the documented API input format **`BASE_QUOTE`** (`ARB_USDT`) - which is
 *   *not* unique: a venue lists a perpetual and several dated delivery
 *   contracts on the same base and quote, so a split-only lookup can answer
 *   with a different instrument than the caller meant.
 *
 * Native first is therefore both correct and safe: no pair row is named
 * `${baseAsset}_${quoteAsset}`, so an exact match can never capture a
 * `BASE_QUOTE` input, and a native symbol can never be torn into the wrong
 * instrument. This generalises the X-Perp special case above, which was this
 * same rule hand-applied to one suffix. See spec 067.
 */
export const findPairBySymbol = <T extends PairLike>(
  pairs: T[],
  input: string,
): T | undefined => {
  const symbol = input.trim()
  const native = pairs.find((p) => p.pair === symbol)
  if (native) {
    return native
  }
  const [base, quote] = symbol.split('_')
  if (!base || !quote) {
    return undefined
  }
  return pairs.find(
    (p) =>
      p.baseAsset.name === base.trim() && p.quoteAsset.name === quote.trim(),
  )
}

export const convertPairs = async (pairs: string[], exchange: ExchangeEnum) => {
  if (!pairs.length) {
    return []
  }
  const baseAssets: string[] = []
  const quoteAssets: string[] = []
  const pairsOldFormat = pairs.filter((p) => !p.includes('_') || isXperpPair(p))
  pairs.forEach((pair) => {
    if (isXperpPair(pair)) return
    try {
      const [base, quote] = pair.split('_')
      if (base && quote) {
        baseAssets.push(base)
        quoteAssets.push(quote)
      }
    } catch {}
  })
  const pairsFromExchange = await pairDb.readData(
    {
      exchange,
      'baseAsset.name': { $in: baseAssets },
      'quoteAsset.name': { $in: quoteAssets },
    },
    {},
    {},
    true,
  )
  if (pairsFromExchange.status !== StatusEnum.ok) {
    return []
  }
  const exchangePairs: string[] = []
  pairs.forEach((pair) => {
    if (isXperpPair(pair)) return
    try {
      const [base, quote] = pair.split('_')
      if (base && quote) {
        const pairFromExchange = pairsFromExchange.data?.result.find(
          (p) =>
            p.baseAsset.name === base &&
            p.quoteAsset.name === quote &&
            p.exchange === exchange,
        )
        if (pairFromExchange) {
          exchangePairs.push(pairFromExchange.pair)
        }
      }
    } catch {}
  })
  return [...exchangePairs, ...pairsOldFormat]
}

export const checkPairs = async (
  botId: string,
  userId: string,
  botType: BotType,
  symbol: string,
) => {
  const bot =
    botType === BotType.combo
      ? await comboBotDb.readData({ _id: botId, userId })
      : await dcaBotDb.readData({ _id: botId, userId })
  if (bot.status === StatusEnum.notok) {
    return {
      status: StatusEnum.notok as const,
      reason: bot.reason,
      data: null,
    }
  }
  if (!bot.data.result) {
    return {
      status: StatusEnum.notok as const,
      reason: 'Bot not found',
      data: null,
    }
  }
  const convertedPairs = await convertPairs([symbol], bot.data.result.exchange)
  if (!convertedPairs.length) {
    return {
      status: StatusEnum.notok as const,
      reason: 'Symbol not found',
      data: null,
    }
  }
  return {
    status: StatusEnum.ok as const,
    reason: null,
    data: convertedPairs[0],
  }
}
