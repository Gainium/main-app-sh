/**
 * Which leg of a Signal Bot writes the settings-change event of a save, and
 * under which title. The user edits one form, so one save is one event unless
 * the legs really change differently. Pure. Spec: main-app `specs/638` §3.
 */
import type { ChangeTrailOptions, SignalBotSettings } from '../../../types'
import { describeValueChange } from '../settingsChangeText'

type LegEvent = NonNullable<ChangeTrailOptions['event']>

const title = (side = '') => `Signal Bot ${side}settings were changed`

export const signalLegEvents = (
  longChange: string,
  shortChange: string,
  /** What changed on the Signal Bot itself, not on its legs. */
  signalChange?: string,
): { long: LegEvent; short: LegEvent } =>
  longChange === shortChange
    ? { long: { title: title(), extra: signalChange }, short: { skip: true } }
    : {
        long: {
          title: title(longChange ? 'long ' : ''),
          extra: signalChange,
        },
        short: { title: title('short ') },
      }

const LABELS: Partial<Record<keyof SignalBotSettings, string>> = {
  allowShort: 'Allow short',
  openOnReconcile: 'Open missed positions',
  reverseOnOpposite: 'Reverse on opposite signal',
  maxSignalAgeSec: 'Max signal age (s)',
  sizeFromSignal: 'Size from signal',
  quoteFilter: 'Quote filter',
  allowPairs: 'Allowed pairs',
  blockPairs: 'Blocked pairs',
  closeExecution: 'Signal close execution',
}

/** Both sides resolved (`resolveSignalSettings`), so defaults are no change. */
export const describeSignalSettingsChange = (
  before: SignalBotSettings,
  after: SignalBotSettings,
): string =>
  (Object.keys(LABELS) as (keyof SignalBotSettings)[])
    .map((key) => [key, describeValueChange(key, before[key], after[key])])
    .filter(([, change]) => change)
    .map(
      ([key, change]) => `${LABELS[key as keyof SignalBotSettings]}: ${change}`,
    )
    .join(', ')
