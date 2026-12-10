process.env.NODE_ENV = 'testing'

/**
 * Spec `242` — the public v2 API and order execution fields.
 *
 * GET returns a bot's stored settings, which now include `entryExecution`,
 * `dcaExecution`, `tpExecution`, `slExecution` for bots saved from the
 * dashboard. Sending those settings back (create, backtest validate, import)
 * must not fail with "Unexpected field"; malformed values must still be
 * rejected. Grid bots have no such fields.
 *
 * Run: `npm test` (mocha).
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  validateCreateComboBotInputSchema,
  validateCreateDCABotInputSchema,
  validateCreateGridBotInputSchema,
} from './validators/schema'
import { splitExecutionUpdate } from './validators/executionUpdate'
import {
  COMBO_FORM_DEFAULTS,
  DCA_FORM_DEFAULTS,
  GRID_FORM_DEFAULTS,
} from './botDefaults'

const dcaInput = (extra: Record<string, unknown>) => {
  const input = {
    ...DCA_FORM_DEFAULTS,
    exchangeUUID: 'uuid-1',
    pair: ['BTC_USDT'],
    ...extra,
  }
  return validateCreateDCABotInputSchema(
    input as never,
    { exchangeUUID: 'uuid-1', pair: ['BTC_USDT'], ...extra } as never,
  )
}

const fieldErrors = (r: { errors: [string, string][] }, field: string) =>
  r.errors.filter(([k]) => k === field)

describe('spec 242 — v2 accepts order execution fields', () => {
  it('a valid execution round-trips without "Unexpected field"', () => {
    const r = dcaInput({
      tpExecution: {
        mode: 'split',
        slices: 5,
        pace: 'iceberg',
        sliceMode: 'limit',
      },
      slExecution: {
        mode: 'chase',
        repriceSec: 10,
        maxChasePerc: 1,
        timeoutSec: 35,
      },
      entryExecution: null,
      dcaExecution: { mode: 'limit', timeoutSec: 0 },
    })
    for (const k of [
      'tpExecution',
      'slExecution',
      'entryExecution',
      'dcaExecution',
    ]) {
      expect(fieldErrors(r, k), k).to.deep.equal([])
    }
  })
  it('a malformed execution is rejected with a field error', () => {
    const r = dcaInput({ tpExecution: { mode: 'chase', repriceSec: 1 } })
    expect(fieldErrors(r, 'tpExecution')).to.have.length(1)
    expect(fieldErrors(r, 'tpExecution')[0][1]).to.match(/repriceSec/)
  })
  it('a grid bot still treats them as unexpected', () => {
    const input = {
      ...GRID_FORM_DEFAULTS,
      exchangeUUID: 'uuid-1',
      tpExecution: { mode: 'market' },
    }
    const r = validateCreateGridBotInputSchema(input as never, input as never)
    expect(fieldErrors(r, 'tpExecution')[0]?.[1]).to.match(/Unexpected field/)
  })
})

describe('spec 408 — v2 trailing fields on the execution objects', () => {
  const comboInput = (extra: Record<string, unknown>) => {
    const input = {
      ...COMBO_FORM_DEFAULTS,
      exchangeUUID: 'uuid-1',
      pair: ['BTC_USDT'],
      ...extra,
    }
    return validateCreateComboBotInputSchema(
      input as never,
      { exchangeUUID: 'uuid-1', pair: ['BTC_USDT'], ...extra } as never,
    )
  }
  const trailingEntry = {
    mode: 'split',
    slices: 4,
    pace: 'iceberg',
    sliceMode: 'market',
    trail: true,
    trailPerc: 1.5,
    trailExpireMin: 120,
    trailOnExpire: 'market',
  }
  const trailingDca = {
    mode: 'chase',
    repriceSec: 10,
    trail: true,
    trailPerc: 0.5,
  }

  it('a GET → POST round trip keeps trailing base order and DCA orders', () => {
    // What GET returns for a saved bot, sent back as is.
    const stored = JSON.parse(
      JSON.stringify({
        entryExecution: trailingEntry,
        dcaExecution: trailingDca,
      }),
    )
    const r = dcaInput(stored)
    expect(fieldErrors(r, 'entryExecution')).to.deep.equal([])
    expect(fieldErrors(r, 'dcaExecution')).to.deep.equal([])
    expect(r.data).to.deep.include(stored)
  })
  it('trail fields with the switch off are kept', () => {
    const r = dcaInput({
      entryExecution: { mode: 'limit', trail: false, trailPerc: 2 },
    })
    expect(fieldErrors(r, 'entryExecution')).to.deep.equal([])
  })
  const rejected: [string, Record<string, unknown>, RegExp][] = [
    [
      'limit while trailing (base order)',
      { entryExecution: { mode: 'limit', trail: true } },
      /entryExecution A trailing base order cannot use limit: .*Use market, chasing limit or split order/,
    ],
    [
      'split on trailing DCA orders',
      { dcaExecution: { mode: 'split', slices: 3, trail: true } },
      /dcaExecution Trailing DCA orders cannot use split order. Use market or chasing limit/,
    ],
    [
      'trailPerc below 0.1',
      { entryExecution: { mode: 'market', trail: true, trailPerc: 0.05 } },
      /trailPerc must be a number between 0.1 and 10/,
    ],
    [
      'trailPerc above 10',
      { dcaExecution: { mode: 'market', trail: true, trailPerc: 11 } },
      /trailPerc must be a number between 0.1 and 10/,
    ],
    [
      'trailExpireMin above 7 days',
      {
        entryExecution: { mode: 'market', trail: true, trailExpireMin: 10081 },
      },
      /trailExpireMin must be a number of minutes between 0 and 10080/,
    ],
    [
      'trailOnExpire unknown',
      {
        entryExecution: { mode: 'market', trail: true, trailOnExpire: 'wait' },
      },
      /trailOnExpire must be one of cancel, market/,
    ],
    [
      'trailExpireMin on DCA orders',
      { dcaExecution: { mode: 'market', trail: true, trailExpireMin: 30 } },
      /trailExpireMin is not used for DCA orders/,
    ],
    [
      'trail on tpExecution',
      { tpExecution: { mode: 'market', trail: true } },
      /tpExecution trail is not used on tpExecution: .*trailingTp/,
    ],
    [
      'trailPerc on slExecution',
      { slExecution: { mode: 'market', trailPerc: 1 } },
      /slExecution trailPerc is not used on slExecution: .*trailingSl/,
    ],
    [
      'trail not a boolean',
      { entryExecution: { mode: 'market', trail: 'yes' } },
      /trail must be true or false/,
    ],
  ]
  for (const [name, extra, message] of rejected) {
    it(`refuses ${name}`, () => {
      const r = dcaInput(extra)
      const key = Object.keys(extra)[0]
      expect(fieldErrors(r, key), JSON.stringify(r.errors)).to.have.length(1)
      expect(fieldErrors(r, key)[0][1]).to.match(message)
    })
  }
  it('a Combo bot refuses a trailing base order / DCA orders', () => {
    const r = comboInput({ entryExecution: { mode: 'market', trail: true } })
    expect(fieldErrors(r, 'entryExecution')[0]?.[1]).to.match(
      /Combo bots have no trailing base order/,
    )
    const d = comboInput({ dcaExecution: { mode: 'market', trail: true } })
    expect(fieldErrors(d, 'dcaExecution')[0]?.[1]).to.match(
      /Combo bots have no trailing DCA orders/,
    )
  })
  it('a Combo bot accepts a trailing take profit (spec 408 §6.3)', () => {
    const r = comboInput({ trailingTp: true, trailingTpPerc: '0.5' })
    expect(fieldErrors(r, 'trailingTp')).to.deep.equal([])
    expect(fieldErrors(r, 'trailingTpPerc')).to.deep.equal([])
    // Combo stop loss still does not trail.
    const sl = comboInput({ trailingSl: true })
    expect(fieldErrors(sl, 'trailingSl')).to.have.length(1)
  })
})

describe('spec 408 — v2 PUT / clone overrides carry execution objects', () => {
  it('takes them out of the shared check and validates them', () => {
    const r = splitExecutionUpdate(
      { tpPerc: '2', entryExecution: { mode: 'market', trail: true } },
      { combo: false },
    )
    expect(r.ok).to.equal(true)
    if (!r.ok) return
    expect(r.checked).to.deep.equal({ tpPerc: '2' })
    expect(r.extra).to.deep.equal({
      entryExecution: { mode: 'market', trail: true },
    })
  })
  it('refuses a bad execution with the create message', () => {
    const r = splitExecutionUpdate(
      { dcaExecution: { mode: 'limit', trail: true } },
      { combo: false },
    )
    expect(r.ok).to.equal(false)
    if (r.ok) return
    expect(r.errors[0][0]).to.equal('dcaExecution')
    expect(r.errors[0][1]).to.match(/Trailing DCA orders cannot use limit/)
  })
  it('a Combo trailingTp stays for the shared settings check', () => {
    const r = splitExecutionUpdate(
      { trailingTp: true, trailingTpPerc: '0.4', tpPerc: '1' },
      { combo: true },
    )
    expect(r.ok).to.equal(true)
    if (!r.ok) return
    expect(r.checked).to.deep.equal({
      trailingTp: true,
      trailingTpPerc: '0.4',
      tpPerc: '1',
    })
  })
  it('a Combo update refuses a trailing base order', () => {
    const r = splitExecutionUpdate(
      { entryExecution: { mode: 'market', trail: true } },
      { combo: true },
    )
    expect(r.ok).to.equal(false)
    if (r.ok) return
    expect(r.errors[0][1]).to.match(/Combo bots have no trailing base order/)
  })
})
