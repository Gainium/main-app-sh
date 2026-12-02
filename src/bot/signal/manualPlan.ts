/**
 * Spec 347 — manual actions (`enterLong`, `exitLong`, `enterShort`,
 * `exitShort`) for scripts and indicator alerts.
 *
 * Pure: action + optional size + held position + options → plan.
 */
import { WebhookActionEnum } from '../../../types'
import {
  isUnrendered,
  parseSignalNumber,
  type SignalSide,
} from './signalPayload'
import {
  type HeldPosition,
  type SignalPlan,
  opposite,
  reversal,
} from './signalPlanTypes'

export type ManualPlanOptions = {
  allowShort: boolean
  /** An enter on the opposite side closes, settles, then opens. Off = refuse. */
  reverseOnOpposite: boolean
  /** An enter's `size` sets the new deal's size. Off = the bot's base order. */
  sizeFromSignal: boolean
}

export const manualActions = [
  WebhookActionEnum.enterLong,
  WebhookActionEnum.exitLong,
  WebhookActionEnum.enterShort,
  WebhookActionEnum.exitShort,
] as const

const refused = (reason: string): SignalPlan => ({ kind: 'refused', reason })
const noop = (reason: string): SignalPlan => ({ kind: 'noop', reason })

export function manualPlan(
  action: string,
  rawSize: unknown,
  held: HeldPosition,
  opts: ManualPlanOptions,
): SignalPlan {
  const enter =
    action === WebhookActionEnum.enterLong ||
    action === WebhookActionEnum.enterShort
  const exit =
    action === WebhookActionEnum.exitLong ||
    action === WebhookActionEnum.exitShort
  if (!enter && !exit) {
    return refused(`Unknown Signal Bot action "${action}".`)
  }
  const side: SignalSide =
    action === WebhookActionEnum.enterLong ||
    action === WebhookActionEnum.exitLong
      ? 'long'
      : 'short'

  let size: number | undefined
  if (rawSize !== undefined && rawSize !== null && rawSize !== '') {
    if (typeof rawSize === 'string' && isUnrendered(rawSize)) {
      return refused(
        `Field "size" was not filled ("${rawSize}"). Send a number or leave it out.`,
      )
    }
    size = parseSignalNumber(rawSize)
    if (size === undefined || size <= 0) {
      return refused(
        `Field "size" must be a positive number, got "${String(rawSize)}".`,
      )
    }
  }

  if (exit) {
    if (!held[side]) {
      return noop(`No ${side} deal on this pair to exit.`)
    }
    if (size === undefined || size >= 100) {
      return { kind: 'steps', steps: [{ kind: 'close', side }] }
    }
    return { kind: 'steps', steps: [{ kind: 'reduce', side, perc: size }] }
  }

  if (side === 'short' && !opts.allowShort) {
    return refused(
      'This bot does not trade the short side (Allow short is off), so "enterShort" was not executed.',
    )
  }
  const openSize = opts.sizeFromSignal ? size : undefined
  if (held[side]) {
    return {
      kind: 'steps',
      steps: [
        { kind: 'add', side, ...(size !== undefined ? { amount: size } : {}) },
      ],
    }
  }
  if (held[opposite(side)]) {
    if (!opts.reverseOnOpposite) {
      return refused(
        `The bot holds a ${opposite(side)} deal on this pair and "Reverse on opposite signal" is off, so "${action}" was not executed. Send "exit${opposite(side) === 'long' ? 'Long' : 'Short'}" first.`,
      )
    }
    return { kind: 'steps', steps: reversal(side, openSize) }
  }
  return {
    kind: 'steps',
    steps: [{ kind: 'open', side, ...(openSize ? { size: openSize } : {}) }],
  }
}
