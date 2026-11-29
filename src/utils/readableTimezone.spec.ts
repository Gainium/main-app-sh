process.env.NODE_ENV = 'testing'

/**
 * Time zone the profit / portfolio reads hand to the database (spec 321 §3):
 * the first candidate the server reads, under whichever equivalent spelling
 * it reads, else UTC.
 *
 * The probe below replays what production's server (8.0) answered for these
 * names in read-only probes. Run: `npm test` (mocha) from core/.
 */
import { beforeEach, describe, it } from 'mocha'
import { expect } from 'chai'
import {
  isUnknownZoneError,
  readableTimezone,
  resetReadableTimezoneCache,
  timezoneSpellings,
} from './readableTimezone'

// names production's server rejected (subset of the measured list)
const PROD_REJECTS = new Set([
  'Atlantic/Faeroe',
  'America/Cordoba',
  'America/Jujuy',
  'Europe/Zaporozhye',
  'Europe/Uzhgorod',
  'US/Eastern',
  'UCT',
  'Universal',
  'Zulu',
  'GB',
])
// a 4.4 server's table predates these primaries
const OLD_SERVER_REJECTS = new Set(['Europe/Kyiv', 'Pacific/Kanton'])

let asked: string[] = []
const probeFor =
  (rejects: Set<string>) =>
  async (tz: string): Promise<boolean> => {
    asked.push(tz)
    return !rejects.has(tz)
  }
const prod = probeFor(PROD_REJECTS)
const read = (...zones: (string | undefined | null)[]) =>
  readableTimezone(zones, prod)

describe('readableTimezone (spec 321)', () => {
  beforeEach(() => {
    resetReadableTimezoneCache()
    asked = []
  })

  it('§1.2.1 a value that is not a zone falls back to UTC', async () => {
    for (const z of ['Europe/austria', 'UTC: +08:00', 'United Kingdom', ''])
      expect(await read(z), z).to.equal('UTC')
    expect(await read(undefined, null)).to.equal('UTC')
  })

  it('§1.2.2 a real zone in the wrong case is read correctly cased', async () => {
    expect(await read('europe/vienna')).to.equal('Europe/Vienna')
    expect(await read('utc')).to.equal('UTC')
  })

  it('§1.2.3 an alias the server lacks is read as a zone with the same rules', async () => {
    const cases: [string, string[]][] = [
      ['Atlantic/Faeroe', ['Atlantic/Faroe']],
      ['America/Cordoba', ['America/Argentina/Cordoba']],
      ['America/Jujuy', ['America/Argentina/Jujuy']],
      ['US/Eastern', ['America/New_York']],
      ['Europe/Zaporozhye', ['Europe/Kiev', 'Europe/Kyiv']],
    ]
    for (const [alias, accepted] of cases) {
      const got = await read(alias)
      expect(accepted, `${alias} -> ${got}`).to.include(got)
      expect(PROD_REJECTS.has(got)).to.equal(false)
    }
    // UCT has the rules of UTC; any accepted spelling of it is right
    const uct = await read('UCT')
    expect([...timezoneSpellings('UTC')]).to.include(uct)
    expect(PROD_REJECTS.has(uct)).to.equal(false)
  })

  it('§1.2.3 an older server without a new primary gets an equivalent name', async () => {
    const got = await readableTimezone(
      ['Europe/Kyiv'],
      probeFor(OLD_SERVER_REJECTS),
    )
    expect(got).to.not.equal('UTC')
    expect(OLD_SERVER_REJECTS.has(got)).to.equal(false)
  })

  it('§1.1 a zone the server reads is unchanged, at one probe', async () => {
    for (const z of ['Europe/Vienna', 'America/New_York', 'Asia/Kolkata', 'UTC'])
      expect(await read(z)).to.equal(z)
    expect(asked).to.deep.equal([
      'Europe/Vienna',
      'America/New_York',
      'Asia/Kolkata',
      'UTC',
    ])
  })

  it('§3 answers are cached per spelling', async () => {
    await read('Atlantic/Faeroe')
    const first = asked.length
    await read('Atlantic/Faeroe')
    expect(asked.length).to.equal(first)
  })

  it('§3.3 an unusable client zone falls through to the stored one', async () => {
    expect(await read('Europe/austria', 'Europe/Vienna')).to.equal(
      'Europe/Vienna',
    )
    expect(await read('', 'Asia/Tokyo')).to.equal('Asia/Tokyo')
    expect(await read('Europe/Berlin', 'Asia/Tokyo')).to.equal('Europe/Berlin')
  })

  it('a probe that cannot tell uses the spelling as given and caches nothing', async () => {
    const unsure = async () => null
    expect(await readableTimezone(['Europe/Vienna'], unsure)).to.equal(
      'Europe/Vienna',
    )
    expect(await read('Europe/Vienna')).to.equal('Europe/Vienna')
    expect(asked).to.deep.equal(['Europe/Vienna'])
  })

  it('recognises the server rejection text', () => {
    expect(
      isUnknownZoneError(
        'Failed to optimize pipeline :: caused by :: unrecognized time zone identifier: "Europe/austria"',
      ),
    ).to.equal(true)
    expect(isUnknownZoneError('connection closed')).to.equal(false)
    expect(isUnknownZoneError(null)).to.equal(false)
  })
})
