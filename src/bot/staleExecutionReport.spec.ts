process.env.NODE_ENV = 'testing'

/**
 * Spec `090` §4.1 — the pure decision.
 *
 * The production sequence it is written from (Kraken spot, a DCA base entry,
 * 2026-09-20; identifiers dropped, this file is public):
 *
 *   PARTIALLY_FILLED  base 27.66356   updateTime 1789907750866
 *   NEW               base 0          updateTime 1789907750864   ← 2 ms older
 *   NEW               base 0          updateTime 1789907750864
 *
 * Run: `npm test` (mocha). No network / DB.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  acknowledgementPredatesCancel,
  confirmedCancelTime,
  executionReportRewindsOrder,
  executionReportUnfillsOrder,
  heldExecutionAheadOfAnswer,
} from './staleExecutionReport'

const FILLED_AT = 1789907750866
const ACK_AT = 1789907750864

const partFilled = { status: 'PARTIALLY_FILLED', updateTime: FILLED_AT }
const acknowledgement = { status: 'NEW', updateTime: ACK_AT }

describe('§4.1 a stale acknowledgement (spec 090)', () => {
  it('rewinds a part-filled row, so it is refused', () => {
    expect(executionReportRewindsOrder(partFilled, acknowledgement)).to.equal(
      true,
    )
  })

  it('is refused against every status a venue can have moved past', () => {
    for (const status of [
      'PARTIALLY_FILLED',
      'FILLED',
      'CANCELED',
      'EXPIRED',
    ]) {
      expect(
        executionReportRewindsOrder(
          { status, updateTime: FILLED_AT },
          {
            status: 'NEW',
            updateTime: ACK_AT,
          },
        ),
        status,
      ).to.equal(true)
    }
  })

  it('leaves the same acknowledgement alone when it is the newer report', () => {
    // The ordinary case: the ack arrives first, against a row that has only
    // ever been acknowledged, or against nothing dated at all.
    expect(
      executionReportRewindsOrder(
        { status: 'NEW', updateTime: ACK_AT },
        { status: 'NEW', updateTime: FILLED_AT },
      ),
    ).to.equal(false)
  })

  it('does not treat an equally dated report as a rewind', () => {
    // Several venues stamp every report of an order with the same order time.
    expect(
      executionReportRewindsOrder(partFilled, {
        status: 'NEW',
        updateTime: FILLED_AT,
      }),
    ).to.equal(false)
  })

  it('never refuses a report that moves the order forward', () => {
    for (const status of [
      'PARTIALLY_FILLED',
      'FILLED',
      'CANCELED',
      'EXPIRED',
    ]) {
      expect(
        executionReportRewindsOrder(partFilled, {
          status,
          updateTime: ACK_AT,
        }),
        status,
      ).to.equal(false)
    }
  })

  it('is disabled by a row or a report it cannot date', () => {
    // `updateTime: -1` is what a row written from a REST/cancel response
    // carries, and production holds them (specs 048 §4.1, 059).
    for (const updateTime of [-1, 0, null, undefined, NaN]) {
      expect(
        executionReportRewindsOrder(
          { ...partFilled, updateTime },
          acknowledgement,
        ),
        `held ${updateTime}`,
      ).to.equal(false)
      expect(
        executionReportRewindsOrder(partFilled, {
          ...acknowledgement,
          updateTime,
        }),
        `report ${updateTime}`,
      ).to.equal(false)
    }
  })

  it('answers false rather than throwing on a missing side', () => {
    expect(executionReportRewindsOrder(null, acknowledgement)).to.equal(false)
    expect(executionReportRewindsOrder(partFilled, undefined)).to.equal(false)
  })
})

describe('a part-fill report over a filled row (spec 114)', () => {
  // Kraken spot, a combo grid BUY, 2026-09-26: FILLED then PARTIALLY_FILLED
  // for the full quantity, both stamped 1790459402861.
  const AT = 1790459402861
  const filled = { status: 'FILLED', updateTime: AT }

  it('is refused whatever its timestamp says', () => {
    for (const status of ['NEW', 'PARTIALLY_FILLED']) {
      for (const updateTime of [AT - 1, AT, AT + 1, -1, undefined]) {
        expect(
          executionReportUnfillsOrder(filled, { status, updateTime }),
          `${status} @ ${updateTime}`,
        ).to.equal(true)
      }
    }
  })

  it('leaves terminal and repeated reports to their own paths', () => {
    for (const status of ['FILLED', 'CANCELED', 'EXPIRED']) {
      expect(
        executionReportUnfillsOrder(filled, { status, updateTime: AT }),
        status,
      ).to.equal(false)
    }
  })

  it('only guards a row held FILLED', () => {
    for (const status of ['NEW', 'PARTIALLY_FILLED', 'CANCELED', 'EXPIRED']) {
      expect(
        executionReportUnfillsOrder(
          { status, updateTime: AT },
          { status: 'PARTIALLY_FILLED', updateTime: AT },
        ),
        status,
      ).to.equal(false)
    }
  })

  it('answers false rather than throwing on a missing side', () => {
    expect(executionReportUnfillsOrder(null, filled)).to.equal(false)
    expect(executionReportUnfillsOrder(filled, undefined)).to.equal(false)
  })
})

/**
 * Spec `193` §4.1/§4.2 — a placement answer slower than the user stream. The
 * production shape (Binance spot base entry, 2026-10-22): the stream delivered
 * `FILLED` 3085.69 before the answer, which still said `PARTIALLY_FILLED`
 * 2116.29 — the part that traded the moment the order reached the book.
 */
describe('§4.1 a placement answer behind the streamed row (spec 193)', () => {
  const streamed = {
    executedQty: '3085.69000000',
    cummulativeQuoteQty: '1251.11931100',
    price: '0.4055',
  }
  const answer = {
    executedQty: '2116.29000000',
    cummulativeQuoteQty: '858.02761100',
    price: '0.4055',
  }

  it('keeps the held execution figures when the answer states less', () => {
    expect(heldExecutionAheadOfAnswer(streamed, answer)).to.deep.equal(streamed)
  })

  it('keeps the held fee only when the held row states one', () => {
    const fee = { feePaid: '3.0856', feeAsset: 'LDO', feeTradeId: 77 }
    expect(
      heldExecutionAheadOfAnswer({ ...streamed, ...fee }, answer),
    ).to.deep.equal({ ...streamed, ...fee })
    expect(
      heldExecutionAheadOfAnswer(streamed, { ...answer, feePaid: '2.1' }),
      'no held fee: the answer keeps its own',
    ).to.not.have.property('feePaid')
  })

  it('§4.2 leaves an answer stating as much or more alone', () => {
    expect(heldExecutionAheadOfAnswer(streamed, streamed)).to.equal(null)
    expect(heldExecutionAheadOfAnswer(answer, streamed)).to.equal(null)
    expect(
      heldExecutionAheadOfAnswer({ executedQty: '0' }, answer),
      'a fresh write-ahead row',
    ).to.equal(null)
  })

  it('§4.2 leaves unparseable or missing figures alone', () => {
    expect(heldExecutionAheadOfAnswer(null, answer)).to.equal(null)
    expect(heldExecutionAheadOfAnswer(streamed, undefined)).to.equal(null)
    expect(
      heldExecutionAheadOfAnswer(streamed, { executedQty: 'undefined' }),
    ).to.equal(null)
  })
})

describe('§6.2 when a cancel was confirmed (spec 090)', () => {
  const SENT = 1_000_000
  const ANSWERED = 1_001_000
  const at = (answer: Parameters<typeof confirmedCancelTime>[0]) =>
    confirmedCancelTime(answer, SENT, ANSWERED)

  it('is nothing unless the answer says the order ended', () => {
    for (const status of ['NEW', 'PARTIALLY_FILLED', 'FILLED', undefined]) {
      expect(at({ status, updateTime: SENT + 1 }), `${status}`).to.equal(null)
    }
    expect(at(null)).to.equal(null)
    expect(at(undefined)).to.equal(null)
  })

  it("is the venue's own time when that falls inside the request", () => {
    for (const status of ['CANCELED', 'EXPIRED']) {
      expect(at({ status, updateTime: SENT + 400 }), status).to.equal(
        SENT + 400,
      )
    }
    expect(
      at({ status: 'CANCELED', updateTime: -1, transactTime: SENT + 300 }),
    ).to.equal(SENT + 300)
    expect(
      at({ status: 'CANCELED', updateTime: SENT - 9, transactTime: SENT + 5 }),
    ).to.equal(SENT + 5)
  })

  it('is our clock at the answer when the venue states some other time', () => {
    for (const updateTime of [SENT - 1, ANSWERED + 1, -1, NaN, undefined]) {
      expect(
        at({ status: 'CANCELED', updateTime, transactTime: SENT - 500 }),
        `${updateTime}`,
      ).to.equal(ANSWERED)
    }
  })
})

describe('§6 an acknowledgement dated before the cancel (spec 090)', () => {
  const CANCELLED = 1_001_000
  const ack = { status: 'NEW', updateTime: CANCELLED - 900, executedQty: 0 }

  it('is stale at or before the cancel, and not after it', () => {
    expect(acknowledgementPredatesCancel(CANCELLED, ack)).to.equal(true)
    expect(
      acknowledgementPredatesCancel(CANCELLED, {
        ...ack,
        updateTime: CANCELLED,
      }),
    ).to.equal(true)
    expect(
      acknowledgementPredatesCancel(CANCELLED, {
        ...ack,
        updateTime: CANCELLED + 1,
      }),
    ).to.equal(false)
  })

  it('§6.3 is never a report of any other status, or with a fill', () => {
    for (const status of [
      'PARTIALLY_FILLED',
      'FILLED',
      'CANCELED',
      'EXPIRED',
    ]) {
      expect(
        acknowledgementPredatesCancel(CANCELLED, { ...ack, status }),
        status,
      ).to.equal(false)
    }
    expect(
      acknowledgementPredatesCancel(CANCELLED, { ...ack, executedQty: 0.01 }),
    ).to.equal(false)
  })

  it('§6.3 accepts the report when anything cannot be read', () => {
    for (const bad of [undefined, null, NaN, 0, -1]) {
      expect(acknowledgementPredatesCancel(bad, ack), `cancel ${bad}`).to.equal(
        false,
      )
      expect(
        acknowledgementPredatesCancel(CANCELLED, { ...ack, updateTime: bad }),
        `report ${bad}`,
      ).to.equal(false)
    }
    for (const executedQty of [undefined, null, NaN]) {
      expect(
        acknowledgementPredatesCancel(CANCELLED, { ...ack, executedQty }),
        `executed ${executedQty}`,
      ).to.equal(false)
    }
  })
})
