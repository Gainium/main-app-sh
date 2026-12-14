process.env.NODE_ENV = 'testing'

/**
 * Aster client order ids must fit Aster's `newClientOrderId`: at most 36
 * characters of `[.A-Z:/a-z0-9_-]` (Binance futures' rule, which Aster keeps;
 * a longer id is refused with `-4015 Client order id is not valid.`).
 *
 * `getOrderId` gives Aster the 36-budget default with no broker prefix (Aster
 * carries its builder in a header, not in the id), so every id is 35
 * characters. Pinned here so a longer prefix, or a broker prefix added for
 * Aster, fails the suite instead of every order.
 *
 * Run: `npm test` (mocha). No network / DB: driven off the prototype.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import { readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import MainBot from './main'
import { ExchangeEnum } from '../../types'

const ASTER_CLIENT_ORDER_ID_MAX = 36
const ASTER_CLIENT_ORDER_ID_CHARS = /^[.A-Z:/a-z0-9_-]+$/

/** Every prefix the bot engine passes to `getOrderId`, read from source. */
function prefixesInUse(): string[] {
  const files: string[] = []
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.name.endsWith('.ts') && !e.name.endsWith('.spec.ts'))
        files.push(p)
    }
  }
  walk(__dirname)
  const found = new Set<string>()
  for (const f of files) {
    const src = readFileSync(f, 'utf8')
    for (const m of src.matchAll(/getOrderId\(\s*[`'"]([^`'"$]+)/g)) {
      found.add(m[1])
    }
  }
  return [...found].sort()
}

function botOn(exchange: ExchangeEnum, brokerCode = '') {
  const bot: any = Object.create((MainBot as any).prototype)
  bot.data = { exchange }
  bot.brokerCode = brokerCode
  return bot as { getOrderId(prefix: string): string }
}

describe('getOrderId on Aster', () => {
  const prefixes = prefixesInUse()

  it('finds the prefixes it is meant to bound', () => {
    expect(prefixes.length).to.be.greaterThan(10)
    expect(prefixes).to.include('GRID-STAB')
    expect(prefixes).to.include('GA-BAL')
  })

  for (const exchange of [
    ExchangeEnum.asterUsdm,
    ExchangeEnum.paperAsterUsdm,
    // Aster spot keeps Binance spot's id rule: the same 36 characters.
    ExchangeEnum.aster,
    ExchangeEnum.paperAster,
  ]) {
    it(`${exchange}: every prefix in use fits Aster's 36-character id`, () => {
      // Even with a broker code configured, Aster ids carry none.
      const bot = botOn(exchange, 'x-SOMECODE')
      for (const p of prefixes) {
        const generated = bot.getOrderId(p)
        expect(generated.length, `${p} -> ${generated}`).to.be.at.most(
          ASTER_CLIENT_ORDER_ID_MAX,
        )
        expect(generated, p).to.match(ASTER_CLIENT_ORDER_ID_CHARS)
        expect(generated.startsWith(`${p}-`), generated).to.equal(true)
      }
    })
  }

  it('ids derived from one (MARKET_LOT_SIZE splits) stay inside it', () => {
    // main.ts split: drop `${count}`.length + 1 characters, append the index.
    const base = botOn(ExchangeEnum.asterUsdm).getOrderId('GRID-STAB')
    for (const count of [2, 9, 10, 150]) {
      for (const i of [0, count - 1]) {
        const split = `${base.slice(0, base.length - (`${count}`.length + 1))}${i}`
        expect(split.length).to.be.at.most(ASTER_CLIENT_ORDER_ID_MAX)
      }
    }
  })
})
