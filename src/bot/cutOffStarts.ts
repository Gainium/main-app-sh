import {
  BotStatusEnum,
  BotType,
  DCATypeEnum,
  MessageTypeEnum,
  StatusEnum,
} from '../../types'
import { botEventDb, comboBotDb, dcaBotDb } from '../db/dbInit'
import logger from '../utils/logger'
import { UserNotice, startCutOffMessage } from './userNotice'
import { sendUserNotice } from './worker/botNotLoadedNotice'

/**
 * `start()` locks the bot in the database and saves it as open only once it is
 * loaded. If its process or worker dies in between, the start is gone but the
 * lock stays, and a restart resumes only bots that are open or have a deal.
 * This releases such bots and tells the owners of the recent ones. It never
 * starts anything.
 * Spec 514.
 */
export type CutOffBot = {
  _id: string
  userId: string
  exchange?: string
  paperContext?: boolean
  parentBotId?: string
  status?: BotStatusEnum
  settings?: { name?: string; type?: DCATypeEnum }
  updated?: Date
}

type LockableBotType = BotType.dca | BotType.combo

export type CutOffStartsDeps = {
  findLocked: (
    botType: LockableBotType,
    filter: Record<string, unknown>,
  ) => Promise<CutOffBot[]>
  /** True only when this call did the unlock. */
  unlock: (
    botType: LockableBotType,
    filter: Record<string, unknown>,
  ) => Promise<boolean>
  notify: (notice: UserNotice) => Promise<void>
  addEvent: (row: Record<string, unknown>) => Promise<unknown>
}

const dbOf = (botType: LockableBotType) =>
  (botType === BotType.combo ? comboBotDb : dcaBotDb) as typeof dcaBotDb

export const defaultCutOffStartsDeps: CutOffStartsDeps = {
  findLocked: async (botType, filter) => {
    const read = await dbOf(botType).readData<CutOffBot>(
      filter,
      {
        _id: 1,
        userId: 1,
        exchange: 1,
        paperContext: 1,
        parentBotId: 1,
        status: 1,
        'settings.name': 1,
        'settings.type': 1,
        updated: 1,
      },
      {},
      true,
    )
    if (read.status === StatusEnum.notok) {
      throw new Error(read.reason)
    }
    return read.data.result
  },
  unlock: async (botType, filter) => {
    const res = await dbOf(botType).updateData(
      filter,
      { $set: { locked: false } },
      true,
    )
    if (res.status === StatusEnum.notok) {
      throw new Error(res.reason)
    }
    return !!res.data
  },
  notify: (notice) => sendUserNotice(notice),
  addEvent: (row) => botEventDb.createData(row as any),
}

const cutOffFilter = (alsoError: boolean): Record<string, unknown> => ({
  locked: true,
  isDeleted: { $ne: true },
  'deals.active': { $not: { $gt: 0 } },
  status: {
    $nin: [
      BotStatusEnum.open,
      BotStatusEnum.range,
      BotStatusEnum.monitoring,
      ...(alsoError ? [] : [BotStatusEnum.error]),
    ],
  },
})

/** An older start is unlocked silently: news of it would only confuse. */
const REPORT_MAX_AGE_MS = 60 * 60 * 1000

/**
 * `start()` begins with the lock write, which sets `updated`. Pass the row read
 * BEFORE the unlock: the unlock refreshes `updated` too. An age that cannot be
 * read is not recent.
 */
const isRecentStart = ({ updated }: CutOffBot) =>
  !!updated && Date.now() - +new Date(updated) <= REPORT_MAX_AGE_MS

const notifyCutOffStart = async (
  botType: LockableBotType,
  bot: CutOffBot,
  deps: CutOffStartsDeps,
) => {
  const botId = `${bot._id}`
  const isLeg = !!bot.parentBotId
  const terminal = bot.settings?.type === DCATypeEnum.terminal
  const message = startCutOffMessage({
    terminal,
    legName: isLeg ? (bot.settings?.name ?? botId) : undefined,
  })
  await deps.notify({
    userId: `${bot.userId}`,
    botId: isLeg ? `${bot.parentBotId}` : botId,
    botType: !isLeg
      ? botType
      : botType === BotType.combo
        ? BotType.hedgeCombo
        : BotType.hedgeDca,
    botName: bot.settings?.name,
    message,
    exchange: bot.exchange,
    paperContext: !!bot.paperContext,
    terminal,
  })
  await deps.addEvent({
    userId: `${bot.userId}`,
    botId,
    event: 'Bot warning',
    botType,
    description: `Warning: ${message}`,
    paperContext: !!bot.paperContext,
    type: MessageTypeEnum.warning,
  })
}

/**
 * @param scope no scope: every bot of the type, for a service start, before any
 *   command is taken. `ids`: the bots of a dead worker; there a bot in error
 *   with no deal is closed rather than resumed, so it counts too.
 * @returns the ids released. Never throws.
 */
export const releaseCutOffStarts = async (
  botType: LockableBotType,
  scope: { ids?: string[]; isLoaded?: (id: string) => boolean } = {},
  deps: CutOffStartsDeps = defaultCutOffStartsDeps,
): Promise<string[]> => {
  const released: string[] = []
  const filter = cutOffFilter(!!scope.ids)
  let bots: CutOffBot[] = []
  try {
    bots = await deps.findLocked(
      botType,
      scope.ids ? { ...filter, _id: { $in: scope.ids } } : filter,
    )
  } catch (e) {
    logger.warn(
      `Cannot look for cut off ${botType} starts: ${(e as Error)?.message ?? e}`,
    )
  }
  for (const bot of bots) {
    const id = `${bot._id}`
    try {
      if (
        scope.isLoaded?.(id) ||
        !(await deps.unlock(botType, { ...filter, _id: id }))
      ) {
        continue
      }
    } catch (e) {
      logger.warn(
        `Cannot release cut off start of ${id}: ${(e as Error)?.message ?? e}`,
      )
      continue
    }
    released.push(id)
    logger.warn(`Start of ${botType} bot ${id} was cut off, bot unlocked`)
    if (bot.status === BotStatusEnum.archive || !isRecentStart(bot)) {
      continue
    }
    // Not awaited: a message must not hold up the restart.
    notifyCutOffStart(botType, bot, deps).catch((e) =>
      logger.warn(
        `Cannot report cut off start of ${id}: ${(e as Error)?.message ?? e}`,
      ),
    )
  }
  return released
}
