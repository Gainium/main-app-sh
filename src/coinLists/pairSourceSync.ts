/**
 * Spec 406 — keeps the bots that follow a coin list in step with it.
 *
 * A committed list change (or a changed built-in list) re-resolves each
 * following bot's pairs, validates them the way an editor pair change is
 * validated (`changeDCABotPairs`), and saves them through the normal bot save
 * (`changeDCABot` / `changeComboBot`), so open deals on removed pairs keep
 * running exactly as after a manual edit. Each bot is coalesced for 30 s, so a
 * burst of commits makes one update. Coins that cannot be traded are reported
 * on the bot once: `pairSource.skipped` remembers what was already reported.
 */
import { botEventDb, comboBotDb, dcaBotDb } from '../db/dbInit'
import {
  BotType,
  MessageTypeEnum,
  PairsToSetMode,
  StatusEnum,
} from '../../types'
import type { BotPairSource, BotVars } from '../../types'
import { RunWithDelay } from '../utils/delay'
import logger from '../utils/logger'
import { coinKey } from '../bot/coinBlacklist'
import { onCoinListCommitted, readFollowers } from './coinLists'
import {
  BUILTIN_PREFIX,
  readPairSourceList,
  resolveForBot,
  type PairSourceList,
} from './pairSource'

const logPrefix = '[pairSourceSync]'
export const PAIR_SOURCE_SYNC_DELAY_MS = 30 * 1000
const SWEEP_MS = 15 * 60 * 1000
/** Marker in `skipped`: the list resolved to no pair (already reported). */
export const NO_PAIRS_MARK = '*none'

type Res = { status: StatusEnum; reason?: string | null; data?: unknown }
/** The slice of the Bot API the sync drives (the same calls the editor uses). */
export type PairSourceBotApi = {
  changeDCABotPairs: (
    userId: string,
    botId?: string,
    botName?: string,
    pairsToChange?: { remove?: string[]; add?: string[] },
    pairsToSet?: string[],
    pairsToSetMode?: PairsToSetMode,
    returnResult?: boolean,
    botType?: BotType.dca | BotType.combo,
  ) => Promise<Res>
  changeDCABot: (
    input: Record<string, unknown> & { id: string },
    userId: string,
    paperContext: boolean,
    replaceOrders?: boolean,
  ) => Promise<Res | unknown>
  changeComboBot: (
    input: Record<string, unknown> & { id: string },
    userId: string,
    paperContext: boolean,
  ) => Promise<Res | unknown>
}

type FollowingBot = {
  _id: unknown
  userId: string
  exchange: string
  paperContext?: boolean
  status?: string
  settings: { pair: string[]; name?: string } & Record<string, unknown>
  vars?: BotVars | null
  pairSource?: BotPairSource | null
}

/** Spec 406 §5: the bot messages for coins newly skipped (pure). */
export const pairSourceNotices = (input: {
  listName: string
  quote: string | undefined
  previous: string[]
  skipped: string[]
  cut: string[]
  limit?: number
  empty: boolean
}) => {
  const was = new Set(input.previous)
  const fresh = (l: string[]) => l.filter((k) => !was.has(k))
  const at = input.quote ? ` at ${input.quote}` : ''
  const out: string[] = []
  if (input.empty) {
    if (!was.has(NO_PAIRS_MARK)) {
      out.push(
        `List "${input.listName}" has no coin traded on this exchange${at}. The bot keeps its current pairs.`,
      )
    }
    return out
  }
  const skipped = fresh(input.skipped)
  if (skipped.length) {
    out.push(
      `List "${input.listName}": not traded on this exchange${at}, skipped: ${skipped.join(', ')}`,
    )
  }
  const cut = fresh(input.cut)
  if (cut.length) {
    out.push(
      `List "${input.listName}": over the pairs limit of your plan, skipped: ${cut.join(', ')}`,
    )
  }
  return out
}

const sameSet = (a: string[], b: string[]) =>
  a.length === b.length && a.every((x) => b.includes(x))

export class PairSourceSync {
  private static instance: PairSourceSync | null = null
  static getInstance() {
    if (!PairSourceSync.instance) PairSourceSync.instance = new PairSourceSync()
    return PairSourceSync.instance
  }

  private api: PairSourceBotApi | null = null
  private sweepTimer: NodeJS.Timeout | null = null

  /** Called once by the API process with its Bot instance. */
  attach(api: PairSourceBotApi) {
    if (this.api) return
    this.api = api
    onCoinListCommitted((userId, listId) => {
      void this.syncList(userId, listId)
    })
    this.sweepTimer = setInterval(() => void this.sweep(), SWEEP_MS)
    this.sweepTimer.unref?.()
  }

  async syncList(userId: string, listId: string) {
    const followers = (await readFollowers(userId, listId)).get(listId) ?? []
    for (const f of followers) this.syncBot(f.type, f.id)
  }

  /**
   * Every following bot whose list moved on since its last sync: built-in
   * lists change on their own, and a sync can be lost to a restart inside the
   * 30 s window.
   */
  async sweep() {
    const lists = new Map<string, Map<string, PairSourceList | null>>()
    for (const [type, db] of [
      ['dca', dcaBotDb],
      ['combo', comboBotDb],
    ] as const) {
      const res = await (db as typeof dcaBotDb)
        .readData(
          {
            'pairSource.listId': { $exists: true },
            isDeleted: { $ne: true },
          },
          { userId: 1, pairSource: 1 },
          { lean: true },
          true,
        )
        .catch(() => null)
      if (!res || res.status !== StatusEnum.ok) continue
      for (const b of [res.data.result].flat() as unknown as FollowingBot[]) {
        const src = b.pairSource
        if (!src?.listId) continue
        const key = src.listId.startsWith(BUILTIN_PREFIX) ? '' : b.userId
        let byUser = lists.get(key)
        if (!byUser) lists.set(key, (byUser = new Map()))
        if (!byUser.has(src.listId)) {
          byUser.set(src.listId, await readPairSourceList(b.userId, src.listId))
        }
        const list = byUser.get(src.listId)
        if (list && list.version !== src.syncedVersion) {
          this.syncBot(type, `${b._id}`)
        }
      }
    }
  }

  @RunWithDelay(
    (_type: string, botId: string) => `pairSourceSync-${botId}`,
    PAIR_SOURCE_SYNC_DELAY_MS,
  )
  syncBot(type: 'dca' | 'combo', botId: string) {
    this.run(type, botId).catch((e) =>
      logger.error(`${logPrefix} ${type} ${botId}: ${e}`),
    )
  }

  /** One bot, now (the coalesced work behind `syncBot`). */
  async run(type: 'dca' | 'combo', botId: string) {
    const api = this.api
    if (!api) return
    const db = (type === 'combo' ? comboBotDb : dcaBotDb) as typeof dcaBotDb
    const read = await db.readData(
      { _id: botId, isDeleted: { $ne: true } },
      {},
      { lean: true },
    )
    const bot =
      read.status === StatusEnum.ok
        ? (read.data.result as unknown as FollowingBot | null)
        : null
    const src = bot?.pairSource
    if (!bot || !src?.listId) return
    const userId = bot.userId
    const list = await readPairSourceList(userId, src.listId)
    if (!list) return
    const current = bot.settings.pair ?? []
    const r = await resolveForBot(userId, bot.exchange, list, current)
    let pairs = r.pairs
    let dropped: string[] = []
    if (pairs.length && !sameSet(pairs, current)) {
      // Same validation as an editor pair change: strategy/quote rules and
      // the minimum order size of each pair.
      const v = await api.changeDCABotPairs(
        userId,
        botId,
        undefined,
        undefined,
        r.baseQuote,
        PairsToSetMode.replace,
        true,
        type === 'combo' ? BotType.combo : BotType.dca,
      )
      const valid =
        v.status === StatusEnum.ok
          ? ((v.data as { current?: string[] })?.current ?? [])
          : []
      dropped = pairs.filter((p) => !valid.includes(p))
      pairs = pairs.filter((p) => valid.includes(p))
    }
    const empty = pairs.length === 0
    const droppedKeys = dropped.map((p) => {
      const i = r.pairs.indexOf(p)
      const bq = r.baseQuote[i] ?? ''
      return coinKey(bq.split('_')[0] ?? p)
    })
    const skipped = [...new Set([...r.skipped, ...droppedKeys])]
    const notices = pairSourceNotices({
      listName: list.name,
      quote: r.quote,
      previous: src.skipped ?? [],
      skipped,
      cut: r.cut,
      empty,
    })
    const next: BotPairSource = {
      listId: src.listId,
      syncedVersion: list.version,
      skipped: [
        ...new Set([...skipped, ...r.cut, ...(empty ? [NO_PAIRS_MARK] : [])]),
      ],
    }
    for (const description of notices) {
      await botEventDb.createData({
        botId,
        botType: type === 'combo' ? BotType.combo : BotType.dca,
        event: 'Warning',
        userId,
        paperContext: !!bot.paperContext,
        description,
        type: MessageTypeEnum.warning,
      })
    }
    if (!empty && !sameSet(pairs, current)) {
      logger.info(
        `${logPrefix} ${type} ${botId}: ${current.length} → ${pairs.length} pairs from list ${src.listId} v${list.version}`,
      )
      const paper = !!bot.paperContext
      const saved =
        type === 'combo'
          ? await api.changeComboBot(
              { id: botId, pair: pairs, pairSource: next },
              userId,
              paper,
            )
          : await api.changeDCABot(
              {
                // Only the pairs: a partial edit, like the editor's.
                pair: pairs,
                id: botId,
                vars: bot.vars,
                pairSource: next,
              },
              userId,
              paper,
              false,
            )
      const s = saved as Res | undefined
      if (s && s.status === StatusEnum.notok) {
        await botEventDb.createData({
          botId,
          botType: type === 'combo' ? BotType.combo : BotType.dca,
          event: 'Warning',
          userId,
          paperContext: paper,
          description: `List "${list.name}": pairs not updated: ${s.reason ?? 'refused'}`,
          type: MessageTypeEnum.warning,
        })
      } else {
        return
      }
    }
    // Pairs unchanged (or refused): record what was seen and reported.
    await db.updateData({ _id: botId }, { $set: { pairSource: next } })
  }
}

/** API boot: start keeping list-following bots in step. */
export const registerPairSourceSync = (api: PairSourceBotApi) =>
  PairSourceSync.getInstance().attach(api)
