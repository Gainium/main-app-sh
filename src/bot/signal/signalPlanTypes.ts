import type { SignalSide } from './signalPayload'

/** What the bot holds on the signal's pair: an open (or opening) deal per leg. */
export type HeldPosition = { long: boolean; short: boolean }

/**
 * One step of a Signal Bot plan (spec 347). Executed in order; `settle` waits
 * for the side's deals on the pair to close before the next step runs.
 */
export type SignalStep =
  | { kind: 'open'; side: SignalSide; size?: number }
  | { kind: 'close'; side: SignalSide }
  | { kind: 'settle'; side: SignalSide }
  /** `perc`: % of the position; `amount`: in the bot's entry size unit; neither: one base order. */
  | { kind: 'add'; side: SignalSide; perc?: number; amount?: number }
  | { kind: 'reduce'; side: SignalSide; perc: number }
  /** Add a pair the bot does not trade yet to both sides (before its first open). */
  | { kind: 'addPair'; symbol: string }

export type SignalPlan =
  | { kind: 'steps'; steps: SignalStep[] }
  | { kind: 'noop'; reason: string }
  | { kind: 'refused'; reason: string }

/** Steps as the signal log shows them. */
export function describeStep(step: SignalStep): string {
  switch (step.kind) {
    case 'open':
      return `open ${step.side}${step.size ? ` size ${step.size}` : ''}`
    case 'close':
      return `close ${step.side}`
    case 'settle':
      return `wait for ${step.side} close`
    case 'add':
      return `add to ${step.side}${
        step.perc !== undefined
          ? ` ${round(step.perc)}% of position`
          : step.amount !== undefined
            ? ` ${step.amount}`
            : ' one base order'
      }`
    case 'reduce':
      return `reduce ${step.side} by ${round(step.perc)}%`
    case 'addPair':
      return `add pair ${step.symbol} to the bot`
  }
}

const round = (n: number) => Math.round(n * 100) / 100

export const opposite = (side: SignalSide): SignalSide =>
  side === 'long' ? 'short' : 'long'

/** close → settle → open: a reversal into `side`. */
export const reversal = (side: SignalSide, size?: number): SignalStep[] => [
  { kind: 'close', side: opposite(side) },
  { kind: 'settle', side: opposite(side) },
  { kind: 'open', side, ...(size ? { size } : {}) },
]
