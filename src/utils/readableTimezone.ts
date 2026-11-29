/**
 * The time zone the profit / portfolio reads hand to the database (spec 321).
 *
 * The account zone reaches Mongo's date operators verbatim, and the server
 * rejects any identifier its own zone table lacks with "unrecognized time zone
 * identifier". That failure is the whole read failing. Neither library agrees
 * with the server on what it lacks. The Intl test that guards the write is
 * case-insensitive. Production's server drops most IANA backward aliases
 * (`US/Eastern`, `Atlantic/Faeroe`), including the legacy spellings ICU
 * returns as canonical (`America/Cordoba`). An older server lacks the newest
 * primaries (`Europe/Kyiv`). So the server is asked: every spelling with the
 * same rules is tried in turn, each answer is cached for the life of the
 * process, and UTC is used when none is accepted.
 */
import moment from 'moment-timezone'

type Zone = { name: string; untils: number[]; offsets: number[] }

const sameRules = (a: Zone, b: Zone) =>
  a.untils.length === b.untils.length &&
  a.untils.every((u, i) => u === b.untils[i]) &&
  a.offsets.every((o, i) => o === b.offsets[i])

/**
 * Spellings of `timeZone` that keep the same clock: the correctly cased name
 * first, then ICU's canonical, then every other zone with identical rules.
 * Lazy, so the scan for equivalents only runs when the first two are
 * rejected. Nothing when moment does not know the value at all.
 */
export function* timezoneSpellings(
  timeZone?: string | null,
): Generator<string> {
  const zone = timeZone ? (moment.tz.zone(timeZone) as Zone | null) : null
  if (!zone) return
  const seen = new Set<string>()
  const fresh = (name: string) => !seen.has(name) && !!seen.add(name)
  if (fresh(zone.name)) yield zone.name
  try {
    const icu = Intl.DateTimeFormat(undefined, {
      timeZone: zone.name,
    }).resolvedOptions().timeZone
    if (fresh(icu)) yield icu
  } catch {
    // ICU lacks it; the moment spellings below still apply
  }
  for (const name of moment.tz.names()) {
    const other = moment.tz.zone(name) as Zone | null
    if (other && sameRules(other, zone) && fresh(name)) yield name
  }
}

/** true = the server reads it, false = it rejects it, null = could not tell. */
export type ZoneProbe = (timeZone: string) => Promise<boolean | null>

const answers = new Map<string, boolean>()

/** for tests */
export const resetReadableTimezoneCache = () => answers.clear()

/**
 * The first candidate (client zone, then stored zone) the server reads, under
 * whichever spelling it reads; else `UTC`. A probe that cannot tell is not
 * cached, and the spelling is used as given, which is what the read did
 * before this guard.
 */
export async function readableTimezone(
  candidates: (string | null | undefined)[],
  probe: ZoneProbe,
): Promise<string> {
  for (const candidate of candidates) {
    for (const spelling of timezoneSpellings(candidate)) {
      let ok = answers.get(spelling)
      if (ok === undefined) {
        const answer = await probe(spelling)
        if (answer === null) return spelling
        if (answers.size > 5_000) answers.clear()
        answers.set(spelling, answer)
        ok = answer
      }
      if (ok) return spelling
    }
  }
  return 'UTC'
}

/** The server's rejection of a zone identifier, as Mongo words it. */
export const isUnknownZoneError = (reason?: string | null) =>
  !!reason && /unrecognized time zone identifier/i.test(reason)
