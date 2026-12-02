/**
 * Spec 347 — executing a Signal Bot plan.
 *
 * `runSignalPlan` walks the steps through a `SignalLegPort` (the bot service
 * implements it with worker messages to the long / short DCA legs). The
 * sender is answered once the FIRST step is dispatched (`onFirstDispatched`);
 * the rest finishes in the background and lands in the signal log.
 *
 * Dispatching is not doing: every step is then CONFIRMED — an open must show
 * up as a deal, a close must leave the pair flat — so a signal the exchange
 * refused after we accepted it ends `failed` / `partial` with the reason,
 * never `executed`. Never throws.
 */
import type { SignalLogOutcome } from '../../../types'
import type { SignalSide } from './signalPayload'
import { type SignalStep, describeStep } from './signalPlanTypes'

export type OpenConfirmation =
  | { ok: true; dealId: string }
  | { ok: false; reason: string }

export interface SignalLegPort {
  open(side: SignalSide, size?: number): Promise<void>
  close(side: SignalSide): Promise<void>
  add(side: SignalSide, opts: { perc?: number; amount?: number }): Promise<void>
  reduce(side: SignalSide, perc: number): Promise<void>
  /** Wait for the side's deals on the pair to close. false = did not settle. */
  settle(side: SignalSide): Promise<boolean>
  /** Wait for the deal an open created. */
  confirmOpen(side: SignalSide): Promise<OpenConfirmation>
  /** Deals the side held on the pair before the plan ran. */
  heldDealIds(side: SignalSide): string[]
  /** Add the signal's pair to both sides and wait until they trade it. Throws with the reason. */
  addPair(symbol: string): Promise<void>
}

export type SignalRunResult = {
  outcome: Extract<SignalLogOutcome, 'executed' | 'partial' | 'failed'>
  done: string[]
  dealIds: string[]
  reason?: string
}

export async function runSignalPlan(
  steps: SignalStep[],
  port: SignalLegPort,
  onFirstDispatched: () => void = () => undefined,
): Promise<SignalRunResult> {
  const done: string[] = []
  const dealIds = new Set<string>()
  const unsettled = new Set<SignalSide>()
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
  const result = (
    reason: string | undefined,
    failedStep?: string,
  ): SignalRunResult => {
    if (failedStep) done.push(`${failedStep}: failed`)
    return {
      outcome: reason
        ? done.filter((d) => !d.endsWith(': failed')).length
          ? 'partial'
          : 'failed'
        : 'executed',
      done,
      dealIds: [...dealIds],
      ...(reason ? { reason } : {}),
    }
  }
  const settleCheck = async (side: SignalSide, label: string) => {
    const settled = await port.settle(side)
    unsettled.delete(side)
    return settled
      ? undefined
      : result(
          `The ${side} close did not finish in time${
            label ? ', so the rest of the plan was not sent' : ''
          }. The next signal reconciles the pair.`,
          label || `close ${side}`,
        )
  }
  try {
    for (const step of steps) {
      const label = describeStep(step)
      switch (step.kind) {
        case 'open': {
          await port.open(step.side, step.size)
          answer()
          const c = await port.confirmOpen(step.side)
          if (!c.ok) return result(c.reason, label)
          dealIds.add(c.dealId)
          break
        }
        case 'close':
          port.heldDealIds(step.side).forEach((id) => dealIds.add(id))
          await port.close(step.side)
          unsettled.add(step.side)
          break
        case 'add':
          port.heldDealIds(step.side).forEach((id) => dealIds.add(id))
          await port.add(step.side, { perc: step.perc, amount: step.amount })
          break
        case 'reduce':
          port.heldDealIds(step.side).forEach((id) => dealIds.add(id))
          await port.reduce(step.side, step.perc)
          break
        case 'addPair':
          // Answer first: adding a pair reloads both sides, which the sender
          // must not wait on.
          answer()
          try {
            await port.addPair(step.symbol)
          } catch (e) {
            return result((e as Error)?.message ?? `${e}`, label)
          }
          break
        case 'settle': {
          // Answer before a wait: the sender must not wait on a settle.
          answer()
          const failed = await settleCheck(step.side, label)
          if (failed) return failed
          break
        }
      }
      done.push(label)
      answer()
    }
    answer()
    // A close the plan did not wait on is still confirmed before `executed`.
    for (const side of [...unsettled]) {
      const failed = await settleCheck(side, '')
      if (failed) {
        // The close itself was dispatched but never completed.
        failed.done = done.filter((d) => d !== `close ${side}`)
        failed.outcome = failed.done.some((d) => !d.endsWith(': failed'))
          ? 'partial'
          : 'failed'
        return failed
      }
    }
    return result(undefined)
  } catch (e) {
    answer()
    return result((e as Error)?.message ?? `${e}`)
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
