/**
 * Spec 347 — executing a Signal Bot plan.
 *
 * `runSignalPlan` walks the steps through a `SignalLegPort` (the bot service
 * implements it with worker messages to the long / short DCA legs). The
 * sender is answered once the FIRST step is dispatched (`onFirstDispatched`);
 * the rest of a reversal (settle wait, open) carries on and its outcome lands
 * in the signal log. Never throws.
 */
import type { SignalLogOutcome } from '../../../types'
import type { SignalSide } from './signalPayload'
import { type SignalStep, describeStep } from './signalPlanTypes'

export interface SignalLegPort {
  open(side: SignalSide, size?: number): Promise<void>
  close(side: SignalSide): Promise<void>
  add(side: SignalSide, opts: { perc?: number; amount?: number }): Promise<void>
  reduce(side: SignalSide, perc: number): Promise<void>
  /** Wait for the side's deals on the pair to close. false = did not settle. */
  settle(side: SignalSide): Promise<boolean>
}

export type SignalRunResult = {
  outcome: Extract<SignalLogOutcome, 'executed' | 'partial' | 'failed'>
  done: string[]
  reason?: string
}

export async function runSignalPlan(
  steps: SignalStep[],
  port: SignalLegPort,
  onFirstDispatched: () => void = () => undefined,
): Promise<SignalRunResult> {
  const done: string[] = []
  let answered = false
  const answer = () => {
    if (!answered) {
      answered = true
      try {
        onFirstDispatched()
      } catch {
        // the reply is best-effort; the plan still runs
      }
    }
  }
  try {
    for (const step of steps) {
      switch (step.kind) {
        case 'open':
          await port.open(step.side, step.size)
          break
        case 'close':
          await port.close(step.side)
          break
        case 'add':
          await port.add(step.side, { perc: step.perc, amount: step.amount })
          break
        case 'reduce':
          await port.reduce(step.side, step.perc)
          break
        case 'settle': {
          // Answer before a wait: the sender must not wait on a settle.
          answer()
          const settled = await port.settle(step.side)
          if (!settled) {
            done.push(`${describeStep(step)}: not settled`)
            return {
              outcome: 'partial',
              done,
              reason: `The ${step.side} close did not finish in time, so the rest of the plan was not sent. The next signal reconciles the pair.`,
            }
          }
          break
        }
      }
      done.push(describeStep(step))
      answer()
    }
    answer()
    return { outcome: 'executed', done }
  } catch (e) {
    answer()
    const reason = (e as Error)?.message ?? `${e}`
    return { outcome: done.length ? 'partial' : 'failed', done, reason }
  }
}

/** A promise with its resolver, for answering the sender from inside a run. */
export function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}
