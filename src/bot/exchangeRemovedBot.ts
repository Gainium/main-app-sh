import { BotStatusEnum } from '../../types'

/**
 * Spec 626: a bot whose exchange connection was removed from the account.
 *
 * The loaders skip these bots, so after a service restart no worker holds them
 * and a status change has nobody to go to.
 */
export type ExchangeBoundBot = {
  status: BotStatusEnum
  exchangeUUID?: string
  exchangeUnassigned?: boolean
}

/** Statuses a stop can end. `closed` needs none, `archive` is the user's. */
const stoppable: BotStatusEnum[] = [
  BotStatusEnum.error,
  BotStatusEnum.open,
  BotStatusEnum.range,
  BotStatusEnum.monitoring,
]

/**
 * Is the connection the bot trades on gone from the account? The flag alone
 * does not say so: nothing clears it. `exchanges` is undefined when the user
 * record could not be read, which proves nothing.
 */
export function isExchangeRemoved(
  bot: ExchangeBoundBot,
  exchanges?: { uuid: string }[],
): boolean {
  return !!exchanges && !exchanges.some((e) => e.uuid === bot.exchangeUUID)
}

/**
 * May a stop be written straight to the database for a bot no worker holds?
 *
 * Any other unloaded bot may have live orders, or still be loading after a
 * restart, so it must not be marked closed. In `error`, either sign that the
 * connection is gone is enough. A bot that still reads as running needs both:
 * the flag keeps the loaders from ever picking it up.
 */
export function canCloseWithoutWorker(
  bot: ExchangeBoundBot,
  exchanges?: { uuid: string }[],
): boolean {
  if (!stoppable.includes(bot.status)) {
    return false
  }
  const removed = isExchangeRemoved(bot, exchanges)
  return bot.status === BotStatusEnum.error
    ? !!bot.exchangeUnassigned || removed
    : !!bot.exchangeUnassigned && removed
}

export const exchangeRemovedStartMessage =
  'Cannot start the bot: its exchange connection was removed from your account. Create a new bot and choose a connected exchange'
