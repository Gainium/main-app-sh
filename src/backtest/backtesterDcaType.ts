import { DCATypeEnum as BacktesterDCATypeEnum } from '@gainium/backtester/dist/types'
import { DCATypeEnum } from '../../types'

/**
 * The bot's DCA type as the backtester library types it. The library keeps
 * its own enum, which has no Signal Bot member (spec 347): a Signal Bot leg is
 * never backtested, so anything that is not a terminal bot backtests as a
 * regular one.
 */
export function backtesterDcaType(
  type: DCATypeEnum | undefined,
): BacktesterDCATypeEnum | undefined {
  if (type === undefined) return undefined
  return type === DCATypeEnum.terminal
    ? BacktesterDCATypeEnum.terminal
    : BacktesterDCATypeEnum.regular
}

/** The backtester's DCA type back in the bot's terms (see above). */
export function fromBacktesterDcaType(
  type: BacktesterDCATypeEnum | undefined,
): DCATypeEnum | undefined {
  if (type === undefined) return undefined
  return type === BacktesterDCATypeEnum.terminal
    ? DCATypeEnum.terminal
    : DCATypeEnum.regular
}
