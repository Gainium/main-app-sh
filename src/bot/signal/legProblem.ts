/**
 * Spec 347: a Signal Bot shows Running while one of its sides is not.
 *
 * A side (leg) can fail its start checks, e.g. an existing position with other
 * leverage, and stay `closed` while the Signal Bot itself is `open`. Signals to
 * that side are refused, but the bot's status said nothing. This derives the
 * problem on read so the bot page and list can show it.
 *
 * A side still starting is not a problem: a `closed` side only counts once the
 * bot has been running for `LEG_START_GRACE_MS` (the same 30 s the webhook
 * waits for a side to come up). A side in `error` counts at once.
 */
import {
  BotStatusEnum,
  StrategyEnum,
  type SignalLegProblem,
} from '../../../types'

export const LEG_START_GRACE_MS = 30 * 1000

const RUNNING: string[] = [
  BotStatusEnum.open,
  BotStatusEnum.range,
  BotStatusEnum.error,
  BotStatusEnum.monitoring,
]

export type LegProblemInput = {
  status?: string
  /** When the Signal Bot's status last changed (ms); absent on older bots. */
  statusAt?: number
  legs: { strategy?: string; status?: string; statusReason?: string }[]
}

export type LegProblemFinding = {
  side: SignalLegProblem['side']
  status: string
  statusReason?: string
}

/** Which side is not running, or null. `now` is injectable for tests. */
export function findLegProblem(
  bot: LegProblemInput,
  now = Date.now(),
): LegProblemFinding | null {
  if (!bot.status || !RUNNING.includes(bot.status)) return null
  const settled =
    typeof bot.statusAt !== 'number' || now - bot.statusAt >= LEG_START_GRACE_MS
  const bad = bot.legs.filter((leg) => {
    if (leg.status === BotStatusEnum.error) return true
    if (leg.status && RUNNING.includes(leg.status)) return false
    return settled
  })
  if (!bad.length) return null
  const side =
    bad.length > 1
      ? 'both'
      : bad[0].strategy === StrategyEnum.short
        ? 'short'
        : 'long'
  const worst = bad.find((leg) => leg.status === BotStatusEnum.error) ?? bad[0]
  return {
    side,
    status: worst.status ?? BotStatusEnum.closed,
    ...(worst.statusReason ? { statusReason: worst.statusReason } : {}),
  }
}

/** The text shown when no bot message explains the problem. */
export function legProblemFallbackReason(finding: LegProblemFinding): string {
  const who =
    finding.side === 'both'
      ? 'Neither side of this Signal Bot is running'
      : `The ${finding.side} side of this Signal Bot is not running`
  return finding.status === BotStatusEnum.error
    ? `${who}: it stopped on an error${
        finding.statusReason ? ` (${finding.statusReason})` : ''
      }. See the bot messages.`
    : `${who}: it did not start. See the bot messages for why, fix it, then stop and start the bot.`
}

/** The finding plus the newest bot message that explains it, if any. */
export function legProblemOf(
  finding: LegProblemFinding,
  message?: { message?: string; time?: number } | null,
): SignalLegProblem {
  const prefix =
    finding.side === 'both'
      ? 'Neither side is running'
      : `The ${finding.side} side is not running`
  return {
    side: finding.side,
    status: finding.status,
    reason: message?.message
      ? `${prefix}: ${message.message}`
      : legProblemFallbackReason(finding),
    ...(message?.time ? { at: message.time } : {}),
  }
}
