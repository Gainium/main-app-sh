/**
 * Spec `539` — which closes cancel the deal's DCA orders together.
 *
 * A stop loss sells into a falling market, so each DCA order it waits for costs
 * the deal money. On these venues a cancel takes long enough for that to show.
 */
import {
  BotType,
  CloseDCATypeEnum,
  DCACloseTriggerEnum,
  ExchangeEnum,
} from '../../../types'

const VENUES: (ExchangeEnum | undefined)[] = [
  ExchangeEnum.bybitUsdm,
  ExchangeEnum.bybitCoinm,
  ExchangeEnum.bitgetUsdm,
  ExchangeEnum.bitgetCoinm,
]

export const cancelsDcaTogether = (close: {
  botType: BotType
  exchange?: ExchangeEnum
  /** The stop-loss check asked for this close. */
  sl: boolean
  /** A trailing take profit, which is sent as a stop loss. */
  trailingTp: boolean
  closeType: CloseDCATypeEnum
  closeTrigger?: DCACloseTriggerEnum
  liquidationPrice?: number
}): boolean =>
  close.sl &&
  !close.trailingTp &&
  close.closeTrigger !== DCACloseTriggerEnum.tp &&
  !close.liquidationPrice &&
  close.closeType === CloseDCATypeEnum.closeByMarket &&
  close.botType === BotType.dca &&
  VENUES.includes(close.exchange)
