process.env.NODE_ENV = 'testing'

/**
 * Whole DCA deals played out over time through the real engine: partial
 * fills, cancels on the exchange, restarts, a user's stop and start, added and
 * reduced funds and settings edits, on spot and futures, long and short,
 * terminal deals and hedge pairs. After every event the deal must hold what
 * its fills say, rest close orders for no more than it holds and, once a
 * closing order can be placed, for all of it, and a closed deal must leave
 * nothing behind. The rules and the simulated exchange:
 * `./wholeDeal.harness.ts` and `../dealSim.harness.ts`.
 *
 * Replay a nightly run: ORDER_MATH_SEED=<seed> ORDER_MATH_CASES=<n>. Replay
 * one case: DEAL_CASE='<case json>' (DEAL_HEDGE=1 for a hedge pair) with
 * `-g 'one case'`; `DEAL_LOG=1` prints the engine's log.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import Big from 'big.js'
import { checkRules } from '../orderMathRules.harness'
import {
  DealCase,
  Event,
  Play,
  drawDeal,
  playDeal,
  simplerDeal,
  smallerDeals,
} from './wholeDeal.harness'

const market = {
  tickDecimals: 2,
  step: 0.001,
  minQty: 0.001,
  minNotional: 5,
  price: 100,
}
const lowPriced = {
  tickDecimals: 1,
  step: 0.1,
  minQty: 0.5,
  minNotional: 5,
  price: 13.9,
}
const base: DealCase = {
  market,
  futures: false,
  long: true,
  fee: 0.001,
  value: 100,
  count: 3,
  step: 2,
  tp: 1,
  targets: [],
  sl: 0,
  events: [],
}

const expectFine = async (c: DealCase, hedge = false) => {
  const out = await playDeal(c, hedge)
  if (out.length) {
    throw new Error(`${out.join('\n')}\n  case: ${JSON.stringify(c)}`)
  }
}

describe('DCA whole deals: each kind of event', () => {
  const tries: [string, Partial<DealCase>][] = [
    ['plain close', {}],
    ['futures close', { futures: true }],
    ['futures short', { futures: true, long: false }],
    ['spot short', { long: false }],
    ['take profit', { events: [{ do: 'profit', share: 1 }] }],
    [
      'DCA order then take profit',
      {
        events: [
          { do: 'entry', share: 1 },
          { do: 'profit', share: 1 },
        ],
      },
    ],
    [
      'part filled orders',
      {
        events: [
          { do: 'entry', share: 0.4 },
          { do: 'entry', share: 1 },
          { do: 'profit', share: 0.5 },
          { do: 'profit', share: 1 },
        ],
      },
    ],
    [
      'added funds',
      {
        events: [
          { do: 'add', share: 0.5 },
          { do: 'add', share: 0.5, limit: 1 },
          { do: 'entry', share: 1 },
        ],
      },
    ],
    [
      'reduced funds',
      {
        events: [
          { do: 'reduce', share: 0.5 },
          { do: 'entry', share: 1 },
          { do: 'profit', share: 1 },
        ],
      },
    ],
    [
      'reduced funds at a limit',
      {
        events: [
          { do: 'reduce', share: 0.5, limit: 0.5 },
          { do: 'profit', share: 1 },
        ],
      },
    ],
    [
      'settings edits',
      {
        events: [
          { do: 'edit', patch: { tpPerc: '2' } },
          { do: 'edit', patch: { ordersCount: 5, activeOrdersCount: 5 } },
          { do: 'edit', patch: { step: '3' } },
        ],
      },
    ],
    [
      'restarts',
      {
        events: [
          { do: 'restart', after: 0, down: 30, share: 1, redis: true },
          {
            do: 'restart',
            after: 10,
            move: 'entry',
            down: 30,
            share: 1,
            redis: true,
          },
          {
            do: 'restart',
            after: 10,
            move: 'entry',
            down: 30,
            share: 1,
            redis: false,
          },
        ],
      },
    ],
    [
      'take profit fills during a restart',
      {
        events: [
          {
            do: 'restart',
            after: 10,
            move: 'profit',
            down: 30,
            share: 1,
            redis: true,
          },
        ],
      },
    ],
    [
      'stop and start',
      {
        events: [
          { do: 'stopStart', down: 30 },
          { do: 'stopStart', down: 30, move: 'entry' },
        ],
      },
    ],
    [
      'saved without changes',
      { events: [{ do: 'save' }, { do: 'entry', share: 1 }, { do: 'save' }] },
    ],
    [
      'cancelled on the exchange',
      {
        events: [
          { do: 'venueCancel', which: 'entry' },
          { do: 'venueCancel', which: 'close' },
        ],
      },
    ],
    [
      'take-profit targets',
      {
        targets: [30, 70],
        events: [
          { do: 'profit', share: 1 },
          { do: 'entry', share: 1 },
          { do: 'profit', share: 1 },
        ],
      },
    ],
    ['stop loss', { sl: 10, events: [{ do: 'drift', perc: -20 }] }],
    [
      'terminal deal',
      { terminal: 'smart', events: [{ do: 'entry', share: 1 }] },
    ],
  ]
  for (const [name, o] of tries) {
    it(name, async function () {
      this.timeout(0)
      await expectFine({ ...base, ...o })
    })
  }
  it('hedge pair', async function () {
    this.timeout(0)
    await expectFine(
      {
        ...base,
        futures: true,
        events: [
          { do: 'entry', share: 1 },
          { do: 'profit', share: 1 },
        ],
      },
      true,
    )
  })
})

// Each case once broke a rule here; the comment says how.
describe('DCA whole deals: faults found', () => {
  const plain = { ...base, fee: 0, count: 1, tp: 1.5 }
  const wholeUnits = {
    ...plain,
    market: {
      tickDecimals: 6,
      step: 1,
      minQty: 1,
      minNotional: 0,
      price: 0.000886,
    },
    value: 0.35,
    step: 1,
  }
  const pinned: [string, DealCase, boolean?][] = [
    // Spec 477 §1.1: the close booked the part, the restarted bot swept it.
    ...[true, false].map((redis): [string, DealCase] => [
      `a take profit that bought back a part filled DCA order is not repeated after a restart (${redis ? 'Redis' : 'Mongo'})`,
      {
        ...plain,
        long: false,
        events: [
          { do: 'entry', share: 0.3 },
          {
            do: 'restart',
            after: 12,
            move: 'profit',
            share: 1,
            down: 109,
            redis,
          },
        ],
      },
    ]),
    // Spec 477 §1.2: a queued save put the plan from before the reduce back.
    [
      'the take profit placed beside a limit reduce is replaced, not doubled, when the DCA order is cancelled',
      {
        ...plain,
        long: false,
        events: [
          {
            do: 'restart',
            after: 3000,
            move: 'entry',
            share: 0.6,
            down: 66,
            redis: true,
          },
          { do: 'reduce', share: 0.5, limit: 0.4 },
          { do: 'venueCancel', which: 'entry' },
        ],
      },
    ],
    [
      'the same without a restart',
      {
        ...plain,
        long: false,
        events: [
          { do: 'entry', share: 0.6 },
          { do: 'reduce', share: 0.5, limit: 0.4 },
          { do: 'venueCancel', which: 'entry' },
        ],
      },
    ],
    [
      'the targets planned again after a restart are not put back by a waiting save (futures long)',
      {
        market: {
          tickDecimals: 3,
          step: 0.01,
          minQty: 0.01,
          minNotional: 10,
          price: 0.132,
        },
        futures: true,
        long: true,
        fee: 0.001,
        value: 80,
        count: 2,
        step: 0.6,
        tp: 1.5,
        targets: [30, 30, 40],
        sl: 0,
        events: [
          { do: 'wait', sec: 4 },
          { do: 'drift', perc: -1.08 },
          { do: 'edit', patch: { step: '0.78' } },
          { do: 'reduce', share: 0.3, limit: 2 },
          { do: 'venueCancel', which: 'entry' },
          { do: 'drift', perc: 0.41 },
          {
            do: 'restart',
            after: 500,
            move: 'entry',
            share: 1,
            down: 87,
            redis: true,
          },
        ],
      },
    ],
    // Spec 471: the position grows by exactly what the take profit has filled.
    ...[
      { futures: false, long: false },
      { futures: true, long: false },
      { futures: false, long: true },
    ].map((side): [string, DealCase] => [
      `added funds equal to the filled part of the take profit are covered (${side.futures ? 'futures' : 'spot'} ${side.long ? 'long' : 'short'})`,
      {
        ...wholeUnits,
        ...side,
        events: [
          { do: 'profit', share: 0.3 },
          { do: 'drift', perc: side.long ? -1.45 : 1.45 },
          { do: 'add', share: side.long ? 0.426 : 0.424 },
        ],
      },
    ]),
    [
      'funds added after a take profit part filled while the bot was down are covered',
      {
        ...wholeUnits,
        long: false,
        events: [
          {
            do: 'restart',
            after: 0,
            move: 'profit',
            share: 0.3,
            down: 111,
            redis: false,
          },
          { do: 'entry', share: 0.3 },
          { do: 'drift', perc: -0.86 },
          { do: 'add', share: 0.3 },
        ],
      },
    ],
    // Spec 468: a close by limit after a part bought DCA order.
    ...[true, false].map((long): [string, DealCase] => [
      `a limit close after a part bought DCA order is the only close sent (futures ${long ? 'long' : 'short'})`,
      {
        ...plain,
        futures: true,
        long,
        value: 20,
        events: [
          { do: 'entry', share: 0.6 },
          { do: 'reduce', share: 1, limit: 2 },
        ],
      },
    ]),
    [
      'a limit reduce that closes a hedge leg with a part bought DCA order is the only close sent',
      {
        ...plain,
        futures: true,
        value: 20,
        events: [
          { do: 'venueCancel', which: 'close' },
          { do: 'entry', share: 0.6 },
          { do: 'save' },
          { do: 'reduce', share: 0.5, limit: 2 },
          { do: 'stopStart', down: 9, move: 'entry' },
          { do: 'reduce', share: 0.5, limit: 2 },
        ],
      },
      true,
    ],
    [
      'a futures target left below the venue minimum is sent at the minimum',
      {
        ...plain,
        market: {
          tickDecimals: 5,
          step: 0.01,
          minQty: 0.1,
          minNotional: 1,
          price: 0.98081,
        },
        futures: true,
        long: false,
        value: 20,
        count: 5,
        targets: [50, 50],
        sl: 45,
        events: [
          { do: 'venueCancel', which: 'close' },
          { do: 'entry', share: 0.6 },
          { do: 'save' },
          { do: 'reduce', share: 0.5, limit: 2 },
          { do: 'stopStart', down: 9, move: 'entry' },
          { do: 'reduce', share: 0.5, limit: 2 },
          { do: 'edit', patch: { step: '2.6' } },
          { do: 'save' },
        ],
      },
      true,
    ],
    [
      'a take profit filled while the bot was down does not leave a part bought DCA order behind',
      {
        ...plain,
        events: [
          { do: 'entry', share: 0.6 },
          {
            do: 'restart',
            after: 13,
            move: 'profit',
            share: 1,
            down: 111,
            redis: false,
          },
        ],
      },
    ],
    [
      'a reduce after a part bought DCA order sells that part too (short)',
      {
        ...plain,
        long: false,
        events: [
          { do: 'reduce', share: 0.5 },
          { do: 'entry', share: 0.6 },
          { do: 'reduce', share: 0.5 },
        ],
      },
    ],
    [
      'a short spot close is not sized past the quote its sales brought',
      {
        ...plain,
        market: {
          tickDecimals: 0,
          step: 0.0001,
          minQty: 0.0005,
          minNotional: 1,
          price: 1720,
        },
        long: false,
        value: 8,
        targets: [30, 30, 40],
        events: [
          { do: 'profit', share: 0.6 },
          { do: 'profit', share: 0.6 },
          { do: 'reduce', share: 0.3, limit: 2 },
        ],
      },
    ],
    [
      'a target filled while stopped does not close a deal with targets left',
      {
        ...plain,
        count: 0,
        targets: [50, 50],
        events: [
          { do: 'profit', share: 0.3 },
          { do: 'reduce', share: 0.3, limit: 2 },
          { do: 'stopStart', down: 74, move: 'profit' },
        ],
      },
    ],
    [
      'a reduce filled while stopped is booked as a reduce, not as the close',
      {
        ...plain,
        events: [
          { do: 'reduce', share: 0.5, limit: 0.4 },
          { do: 'entry', share: 0.6 },
          { do: 'stopStart', down: 85, move: 'profit' },
        ],
      },
    ],
    [
      'two reduces filled while stopped are both booked at start',
      {
        ...plain,
        count: 0,
        events: [
          { do: 'reduce', share: 0.3, limit: 0.4 },
          { do: 'reduce', share: 0.3, limit: 0.4 },
          {
            do: 'restart',
            after: 500,
            move: 'profit',
            share: 1,
            down: 120,
            redis: true,
          },
        ],
      },
    ],
    [
      'an added-funds fill the process stopped before booking is booked at start',
      {
        ...plain,
        targets: [50, 50],
        events: [
          { do: 'add', share: 0.3, limit: 2 },
          {
            do: 'restart',
            after: 46,
            move: 'entry',
            share: 1,
            down: 18,
            redis: false,
          },
        ],
      },
    ],
    [
      'closing sells a DCA order part bought next to a part sold take profit',
      {
        ...plain,
        value: 40,
        events: [
          { do: 'reduce', share: 0.3, limit: 2 },
          { do: 'profit', share: 0.6 },
          { do: 'entry', share: 0.6 },
          { do: 'profit', share: 0.6 },
        ],
      },
    ],
    [
      'a terminal deal closed while stopped does not open another',
      {
        ...plain,
        count: 0,
        terminal: 'smart',
        events: [{ do: 'stopStart', down: 42, move: 'profit' }],
      },
    ],
    [
      'a take-profit target that filled is never placed again (hedge)',
      {
        ...plain,
        futures: true,
        step: 1,
        tp: 0.8,
        targets: [30, 30, 40],
        events: [
          { do: 'reduce', share: 0.3, limit: 0.4 },
          { do: 'entry', share: 1 },
        ],
      },
      true,
    ],
    // Spec 480 §1.1.
    [
      'the last target covers all that is held when a reduce and a target fill together (spot short)',
      {
        ...plain,
        futures: false,
        long: false,
        terminal: 'smart',
        targets: [30, 30, 40],
        events: [
          { do: 'reduce', share: 0.3, limit: 2 },
          { do: 'drift', perc: -2.77 },
        ],
      },
    ],
    [
      'the last target covers all that is held when a reduce and a target fill together (hedge)',
      {
        ...plain,
        futures: true,
        long: true,
        targets: [30, 30, 40],
        events: [
          { do: 'venueCancel', which: 'entry' },
          { do: 'reduce', share: 0.3, limit: 2 },
          { do: 'drift', perc: -2.37 },
        ],
      },
      true,
    ],
    // Spec 482 §1.1: the restored deal counted the DCA fill, the order copy
    // still held the order open.
    [
      'a DCA fill the restored deal counts is not counted again (hedge)',
      {
        ...plain,
        futures: true,
        long: true,
        events: [
          { do: 'restart', after: 22, share: 0.3, down: 71, redis: false },
          { do: 'venueCancel', which: 'entry' },
          { do: 'profit', share: 0.6 },
          {
            do: 'restart',
            after: 500,
            move: 'entry',
            share: 1,
            down: 31,
            redis: true,
          },
          { do: 'add', share: 0.3, limit: 2 },
          { do: 'edit', patch: { tpPerc: '2.25' } },
        ],
      },
      true,
    ],
    // Spec 484 §1.1: the process stopped while the targets were re-sized, and
    // the only one placed again filled while it was down.
    [
      'the targets left are placed when one filled during a restart (futures)',
      {
        ...base,
        market: lowPriced,
        futures: true,
        value: 695,
        count: 1,
        tp: 1.5,
        targets: [30, 30, 40],
        sl: 45,
        terminal: 'smart',
        events: [
          { do: 'entry', share: 0.3 },
          {
            do: 'restart',
            after: 45,
            move: 'profit',
            share: 1,
            down: 29,
            redis: false,
          },
        ],
      },
    ],
    [
      'the targets left are placed when one filled during a restart (spot, edited and restarted before)',
      {
        ...base,
        market: lowPriced,
        value: 695,
        count: 1,
        tp: 1.5,
        targets: [30, 30, 40],
        sl: 45,
        terminal: 'smart',
        events: [
          { do: 'edit', patch: { step: '2.6' } },
          {
            do: 'restart',
            after: 3000,
            move: 'entry',
            share: 0.3,
            down: 37,
            redis: true,
          },
          { do: 'restart', after: 0, share: 1, down: 98, redis: true },
          { do: 'entry', share: 0.3 },
          {
            do: 'restart',
            after: 45,
            move: 'profit',
            share: 1,
            down: 29,
            redis: false,
          },
        ],
      },
    ],
    // Spec 484 §1.2: the second fill was stored, the process stopped before
    // it was booked.
    [
      'the targets left are placed when one stored as filled was not booked (futures)',
      {
        ...base,
        market: lowPriced,
        futures: true,
        value: 695,
        count: 1,
        tp: 1.5,
        targets: [30, 30, 40],
        sl: 45,
        terminal: 'smart',
        events: [
          { do: 'entry', share: 0.3 },
          {
            do: 'restart',
            after: 25,
            again: 12,
            move: 'profit',
            share: 1,
            down: 29,
            redis: false,
          },
        ],
      },
    ],
    [
      'the targets left are placed when one stored as filled was not booked (spot)',
      {
        ...base,
        market: lowPriced,
        value: 695,
        count: 1,
        tp: 1.5,
        targets: [30, 30, 40],
        sl: 45,
        terminal: 'smart',
        events: [
          { do: 'entry', share: 0.3 },
          {
            do: 'restart',
            after: 25,
            again: 12,
            move: 'profit',
            share: 1,
            down: 29,
            redis: false,
          },
        ],
      },
    ],
    // Spec 484 §1.3: placing them again is refused, the balance is held.
    [
      'targets that rest are left alone when one filled during a restart (spot)',
      {
        ...base,
        market: lowPriced,
        value: 695,
        count: 2,
        tp: 1.5,
        targets: [30, 30, 40],
        sl: 45,
        terminal: 'smart',
        events: [
          {
            do: 'restart',
            after: 0,
            move: 'profit',
            share: 1,
            down: 29,
            redis: true,
          },
        ],
      },
    ],
    // Spec 486. The first target fills, the others are re-sized, and the
    // second fills within `after` + `again` ms of the process stopping.
    ...(
      [
        ['futures, §1.1', true, true, 40, 20],
        ['futures, §1.1, the deal closes', true, true, 55, 5],
        ['spot, §1.1, the deal closes', false, true, 50, 12],
        ['spot, §1.2', false, true, 20, 0],
        ['spot, §1.3, no order copy', false, false, 20, 25],
        ['spot, §1.2, no order copy', false, false, 20, 20],
      ] as const
    ).map(([name, futures, redis, after, again]): [string, DealCase] => [
      `two targets fill around a restart (${name})`,
      {
        ...base,
        market: lowPriced,
        futures,
        value: 695,
        count: 1,
        tp: 1.5,
        targets: [30, 30, 40],
        sl: 45,
        terminal: 'smart',
        events: [
          { do: 'entry', share: 0.3 },
          {
            do: 'restart',
            after,
            again,
            move: 'profit',
            share: 1,
            down: 29,
            redis,
          },
        ],
      },
    ]),
    [
      'two targets fill around a restart (spot short, a slow restart)',
      {
        ...base,
        market: {
          tickDecimals: 2,
          step: 0.001,
          minQty: 0.001,
          minNotional: 5,
          price: 100,
        },
        futures: false,
        long: false,
        fee: 0,
        value: 100,
        count: 1,
        step: 4,
        tp: 1.5,
        targets: [30, 30, 40],
        sl: 0,
        events: [
          { do: 'entry', share: 0.3 },
          {
            do: 'restart',
            after: 500,
            move: 'profit',
            share: 1,
            down: 47,
            redis: true,
          },
        ],
      },
    ],
    // Spec 502 §1.1: added funds and a DCA order filled together, the process
    // stopped once the take profit for both was placed. After the start one of
    // the same size and another price was sent beside it.
    ...[false, true].map((hedge): [string, DealCase, boolean] => [
      `a take profit is replaced by one of the same size at another price after a restart (${hedge ? 'hedge' : 'futures'})`,
      {
        ...plain,
        market: {
          tickDecimals: 2,
          step: 0.001,
          minQty: 0.001,
          minNotional: 0,
          price: 8.87,
        },
        futures: true,
        count: 2,
        events: [
          { do: 'entry', share: 1 },
          { do: 'venueCancel', which: 'close' },
          { do: 'add', share: 1, limit: 2 },
          { do: 'drift', perc: -1.88 },
          {
            do: 'restart',
            after: 28,
            move: 'entry',
            share: 1,
            down: 47,
            redis: true,
          },
        ],
      },
      hedge,
    ]),
    // Spec 482 §1.1: the last DCA fill was counted twice, so the final close
    // left the deal open.
    [
      'a deal closes in full when a DCA order filled just before a restart (hedge)',
      {
        ...plain,
        futures: true,
        events: [
          {
            do: 'restart',
            after: 42,
            move: 'profit',
            share: 0.3,
            down: 105,
            redis: false,
          },
          { do: 'entry', share: 0.3 },
          { do: 'entry', share: 1 },
          {
            do: 'restart',
            after: 500,
            move: 'entry',
            share: 1,
            down: 41,
            redis: true,
          },
        ],
      },
      true,
    ],
  ]
  for (const [name, c, hedge] of pinned) {
    it(name, async function () {
      this.timeout(0)
      await expectFine(c, hedge)
    })
  }
})

// Spec 533: a target sold a part and a DCA order filled while the process was
// down. The DCA fill plans the targets before the restart check has counted
// the part, and places them after it.
describe('DCA whole deals: targets planned before a sale was counted (spec 533)', () => {
  const kinds: [string, Partial<DealCase>][] = [
    ['futures long', { futures: true }],
    ['futures short', { futures: true, long: false }],
    ['spot long', {}],
    ['spot short', { long: false }],
  ]
  /** The part sold, a quiet spell, then the DCA fill `after` ms before a stop. */
  const sold = (
    over: Partial<DealCase>,
    after: number,
    between: Event = { do: 'wait', sec: 117 },
  ): DealCase => ({
    ...base,
    market: { ...base.market, step: 0.001, minQty: 0.001 },
    fee: 0,
    count: 1,
    tp: 1.5,
    targets: [50, 50],
    ...over,
    events: [
      {
        do: 'restart',
        after: 500,
        move: 'profit',
        share: 0.6,
        down: 67,
        redis: true,
      },
      between,
      { do: 'restart', after, move: 'entry', share: 1, down: 116, redis: true },
    ],
  })
  const gaps = [0, 50, 500, 3000]
  for (const [kind, over] of kinds) {
    for (const after of gaps) {
      it(`§2.1 ${kind}: the targets close what is held, DCA fill ${after} ms before the stop`, async function () {
        this.timeout(0)
        await expectFine(sold(over, after), false)
      })
    }
  }
  for (const after of gaps) {
    it(`§2.1 hedge pair, stopped and started in between, DCA fill ${after} ms before the stop`, async function () {
      this.timeout(0)
      await expectFine(
        sold({ futures: true }, after, { do: 'stopStart', down: 105 }),
        true,
      )
    })
  }
  for (const [kind, over] of kinds) {
    it(`§2.1 ${kind}: three targets, two sales`, async function () {
      this.timeout(0)
      const c = sold({ ...over, targets: [30, 30, 40] }, 500)
      await expectFine({ ...c, events: [...c.events, ...c.events] }, false)
    })
  }
  for (const hedge of [false, true]) {
    it(`§2.2 a target sold in full and a part filled DCA order${hedge ? ' (hedge)' : ''}`, async function () {
      this.timeout(0)
      await expectFine(
        {
          ...sold({ long: false }, 500),
          step: 4,
          targets: [30, 30, 40],
          events: [
            { do: 'entry', share: 0.3 },
            {
              do: 'restart',
              after: 500,
              move: 'profit',
              share: 1,
              down: 47,
              redis: true,
            },
          ],
        },
        hedge,
      )
    })
  }
})

// Spec 540: a target sold a part while the process was down. The start plans the
// rest of it again without placing it, and the next reduce leaves just that plan.
describe('DCA whole deals: a reduce after a target sold a part (spec 540)', () => {
  const kinds: [string, Partial<DealCase>][] = [
    ['futures long', { futures: true }],
    ['futures short', { futures: true, long: false }],
    ['spot long', {}],
    ['spot short', { long: false }],
  ]
  /** One target sells in part over a restart, one in full, then the reduce. */
  const reduced = (
    over: Partial<DealCase> = {},
    part = 0.6,
    share = 0.3,
  ): DealCase => ({
    ...base,
    market: { ...base.market, step: 0.001, minQty: 0.001 },
    fee: 0,
    count: 0,
    tp: 1.5,
    targets: [50, 50],
    terminal: 'smart',
    ...over,
    events: [
      {
        do: 'restart',
        after: 3000,
        move: 'profit',
        share: part,
        down: 38,
        redis: true,
      },
      { do: 'profit', share: 1 },
      { do: 'reduce', share },
    ],
  })
  for (const [kind, over] of kinds) {
    it(`§2.1 ${kind}: the last target is back on the exchange`, async function () {
      this.timeout(0)
      await expectFine(reduced(over), false)
    })
    it(`§2.1 ${kind}: 30% of a target sold, 15% reduced`, async function () {
      this.timeout(0)
      await expectFine(reduced(over, 0.3, 0.15), false)
    })
  }
  it('§2.1 with fees', async function () {
    this.timeout(0)
    await expectFine(reduced({ fee: 0.001 }), false)
  })
  it('§2.1 one take profit, sold in part', async function () {
    this.timeout(0)
    const c = reduced({ targets: [] })
    const [sold, , reduce] = c.events
    await expectFine({ ...c, events: [sold, reduce] }, false)
  })
  it('§2.1 a bot deal', async function () {
    this.timeout(0)
    await expectFine(reduced({ terminal: undefined }), false)
  })
  /**
   * Plays `c` and returns its leg's take profits: those that rest, and how many
   * the last event sent. `before` runs just before that event.
   */
  const takeProfits = async (
    c: DealCase,
    before: (leg: any) => void = () => undefined,
  ) => {
    const p: any = new Play(c)
    const leg = p.legs[0]
    const all = () =>
      leg.rows.filter((o: any) => o.typeOrder === 'dealTP' && !o.reduceFundsId)
    try {
      await p.open()
      let sent = 0
      for (const [i, e] of c.events.entries()) {
        if (i === c.events.length - 1) {
          before(leg)
        }
        sent = all().length
        await p.apply(leg, e)
        await p.settled()
      }
      return {
        targets: all()
          .filter((o: any) => o.status === 'NEW')
          .map((o: any) => o.tpSlTarget),
        sent: all().length - sent,
        held: +leg.held,
      }
    } finally {
      leg.sim?.kill()
      p.w.close()
    }
  }
  it('§2.2 every target still resting is replaced once by a reduce', async function () {
    this.timeout(0)
    const c = reduced({ targets: [30, 30, 40] })
    const { targets, sent } = await takeProfits({
      ...c,
      events: [{ do: 'reduce', share: 0.3 }],
    })
    expect(targets).to.have.length(3)
    expect(new Set(targets).size).to.equal(3)
    expect(sent).to.equal(3)
  })
  it('§2.3 a deal with its take profit off gets none', async function () {
    this.timeout(0)
    const off = (leg: any) => {
      const { deal } = leg.sim.bot.getDeal(`${leg.dealRow._id}`)
      for (const d of [deal, leg.dealRow]) {
        d.settings = { ...d.settings, useTp: false }
      }
    }
    const { targets, sent, held } = await takeProfits(reduced(), off)
    expect(held).to.be.greaterThan(0)
    expect(targets).to.deep.equal([])
    expect(sent).to.equal(0)
  })
})

// Spec 482: the process stops after an order filled and before the order copy
// in Redis learned of it. The deal is restored from a copy of its own, which
// either counts that fill already or does not.
describe('DCA whole deals: a fill the order copy missed before a restart (spec 482)', () => {
  type Kind = {
    first?: Event
    move: 'entry' | 'profit'
    targets?: number[]
  }
  const fills: Record<string, Kind> = {
    'DCA order': { move: 'entry' },
    'part filled DCA order': {
      first: { do: 'entry', share: 0.4 },
      move: 'entry',
    },
    'take profit target': { move: 'profit', targets: [30, 70] },
    'limit reduce': {
      first: { do: 'reduce', share: 0.4, limit: 0.5 },
      move: 'profit',
    },
    'limit add': { first: { do: 'add', share: 0.4, limit: 1 }, move: 'entry' },
  }
  const sides: [string, Partial<DealCase>][] = [
    ['futures long', { futures: true }],
    ['futures short', { futures: true, long: false }],
    ['spot long', {}],
    ['spot short', { long: false }],
  ]
  const copy = (x: unknown) => JSON.parse(JSON.stringify(x))
  /** What a deal's books say, to compare two runs. */
  const books = (d: any) => ({
    size: +(+d.size).toFixed(6),
    base: +(+d.currentBalances.base).toFixed(6),
    quote: +(+d.currentBalances.quote).toFixed(4),
    levels: d.levels.complete,
    funds: d.funds?.length ?? 0,
    reduced: d.reduceFunds?.length ?? 0,
    targets: d.tpFilledHistory?.length ?? 0,
  })
  /**
   * Fills one order, then restarts from an order copy that missed the fill.
   * `deal` is the copy the deal comes back from: with the fill, without it, or
   * null for no restart at all. `gap` puts the deal's ledger off by an
   * unrelated amount first.
   */
  const run = async (
    c: DealCase,
    kind: Kind,
    deal: 'counts it' | 'lacks it' | null,
    gap = 0,
  ) => {
    const p: any = new Play(c)
    const leg = p.legs[0]
    const redis = () => p.w.redis.hashes.get(leg.id)
    const fine = (out: string[]) =>
      gap ? undefined : expect(out).to.deep.equal([])
    try {
      await p.open()
      if (kind.first) {
        await p.apply(leg, kind.first)
        expect(await p.settled()).to.deep.equal([])
      }
      if (gap) {
        const live = leg.sim.bot.getDeal(`${leg.dealRow._id}`).deal
        for (const d of [live, leg.dealRow]) {
          d.currentBalances = {
            ...d.currentBalances,
            base: d.currentBalances.base + gap,
          }
        }
      }
      const before = { row: copy(leg.dealRow), orders: copy(leg.rows) }
      const open = new Set(
        leg.venueOrders
          .filter((o: any) => o.status !== 'FILLED')
          .map((o: any) => o.clientOrderId),
      )
      p.moveTo(leg, kind.move, 1)
      p.tick()
      await p.w.pass(500)
      const filled = leg.rows.filter(
        (r: any) => open.has(r.clientOrderId) && r.status === 'FILLED',
      )
      expect(filled, 'orders filled').to.have.length(1)
      if (deal) {
        leg.sim.kill()
        const id = filled[0].clientOrderId
        const stale = before.orders.find((r: any) => r.clientOrderId === id)
        redis().set(
          'orders',
          JSON.stringify(
            leg.rows.map((r: any) => (r.clientOrderId === id ? stale : r)),
          ),
        )
        redis().delete('deals')
        if (deal === 'lacks it') {
          for (const k of Object.keys(leg.dealRow)) {
            if (k !== '_id' && !(k in before.row)) {
              delete leg.dealRow[k]
            }
          }
          const { _id, ...rest } = before.row
          Object.assign(leg.dealRow, rest)
        }
        await p.w.pass(31000)
        await leg.boot(true)
      }
      fine(await p.settled())
      const after = books(leg.dealRow)
      await p.apply(leg, { do: 'edit', patch: { tpPerc: '2.25' } })
      fine(await p.settled())
      return after
    } finally {
      leg.sim?.kill()
      p.w.close()
    }
  }
  for (const [side, over] of sides) {
    for (const [name, kind] of Object.entries(fills)) {
      const c: DealCase = {
        ...base,
        fee: 0,
        tp: 1.5,
        ...over,
        targets: kind.targets ?? [],
      }
      it(`§1.1 ${side}, ${name}: the restored deal counts it, it is not counted again`, async function () {
        this.timeout(0)
        const straight = await run(c, kind, null)
        expect(await run(c, kind, 'counts it')).to.deep.equal(straight)
      })
      it(`§1.2 ${side}, ${name}: the restored deal lacks it, it is counted once`, async function () {
        this.timeout(0)
        const straight = await run(c, kind, null)
        expect(await run(c, kind, 'lacks it')).to.deep.equal(straight)
      })
    }
  }
  for (const deal of ['counts it', 'lacks it'] as const) {
    it(`§1.3 a ledger already off by another amount: the restored deal ${deal}`, async function () {
      this.timeout(0)
      const c: DealCase = { ...base, fee: 0, tp: 1.5, futures: true }
      const straight = await run(c, fills['DCA order'], null, 0.137)
      expect(await run(c, fills['DCA order'], deal, 0.137)).to.deep.equal(
        straight,
      )
    })
  }
})

// Spec 481 §1.1: a target part-fills, the process restarts and the take profit
// is edited while the start is still catching up.
describe('DCA whole deals: a take profit edit right after a restart (spec 481)', () => {
  const kinds: [string, Partial<DealCase>][] = [
    ['futures long', { futures: true }],
    ['futures short', { futures: true, long: false }],
    ['spot long', { futures: false }],
  ]
  for (const [kind, over] of kinds) {
    it(`§1.1 ${kind}: the new targets are sized for what is held`, async function () {
      this.timeout(0)
      await expectFine({
        ...base,
        fee: 0,
        count: 0,
        tp: 1.5,
        targets: [30, 30, 40],
        sl: 0,
        ...over,
        events: [
          {
            do: 'restart',
            after: 10,
            move: 'profit',
            share: 0.6,
            down: 73,
            redis: true,
          },
          { do: 'edit', patch: { tpPerc: '2.25' } },
        ],
      })
    })
  }
})

// Spec 474: the process stops while it re-sizes several targets for a reduce.
describe('DCA whole deals: a stop while targets are re-sized (spec 474)', () => {
  const deal: DealCase = { ...base, fee: 0, count: 1, tp: 1.5 }
  const kinds: [string, Partial<DealCase>][] = [
    ['spot long', {}],
    ['spot short', { long: false }],
    ['futures long', { futures: true }],
    ['futures short', { futures: true, long: false }],
  ]
  const check = (name: string, c: DealCase) =>
    it(name, async function () {
      this.timeout(0)
      await expectFine(c)
    })
  for (const [kind, over] of kinds) {
    for (const after of [14, 20, 25]) {
      check(`§1.1 ${kind}: limit reduce, stop ${after} ms after the fill`, {
        ...deal,
        ...over,
        targets: after === 20 ? [30, 30, 40] : [50, 50],
        events: [
          { do: 'entry', share: 1 },
          { do: 'reduce', share: 0.4, limit: 0.4 },
          {
            do: 'restart',
            after,
            move: 'profit',
            share: 1,
            down: 60,
            redis: true,
          },
        ],
      })
    }
    check(`§1.2 ${kind}: market reduce, stop before the snapshot`, {
      ...deal,
      ...over,
      targets: [50, 50],
      events: [
        { do: 'entry', share: 1 },
        { do: 'reduce', share: 0.4, stopAfter: 40 },
      ],
    })
  }
  check('§1.1 the reported deal', {
    market: {
      tickDecimals: 2,
      step: 0.001,
      minQty: 0.001,
      minNotional: 1,
      price: 3860.5,
    },
    futures: false,
    long: true,
    fee: 0,
    value: 123.54,
    count: 2,
    step: 1,
    tp: 0.8,
    targets: [50, 50],
    sl: 45,
    events: [
      { do: 'entry', share: 1 },
      {
        do: 'restart',
        after: 3000,
        move: 'entry',
        share: 0.3,
        down: 6,
        redis: false,
      },
      {
        do: 'restart',
        after: 0,
        move: 'entry',
        share: 0.6,
        down: 111,
        redis: true,
      },
      { do: 'reduce', share: 0.5, limit: 0.4 },
      {
        do: 'restart',
        after: 14,
        move: 'profit',
        share: 1,
        down: 92,
        redis: true,
      },
      { do: 'drift', perc: -0.46 },
      { do: 'edit', patch: { ordersCount: 4, activeOrdersCount: 4 } },
    ],
  })
})

// Main-app spec `589`: an addition is booked once, however often the bot starts.
describe('DCA whole deals: added funds over restarts', () => {
  const add = (share: number, more = {}) =>
    ({ do: 'add', share, ...more }) as const
  const restart = (redis: boolean, more = {}) =>
    ({
      do: 'restart',
      after: 60000,
      share: 1,
      down: 20,
      redis,
      ...more,
    }) as const
  const deals: [string, Partial<DealCase>][] = [
    ['spot long', {}],
    ['spot short', { long: false }],
    ['futures long', { futures: true }],
    ['futures short', { futures: true, long: false }],
    ['spot long without a ladder', { count: 0 }],
    ['futures long without a ladder', { futures: true, count: 0 }],
  ]
  const starts: [string, Event[]][] = [
    [
      'three restarts book nothing again',
      [
        add(0.3),
        add(0.5),
        restart(true),
        restart(false),
        restart(true),
        { do: 'entry', share: 1 },
        restart(false),
      ],
    ],
    [
      'entries without an id are not booked again',
      [add(0.3), add(0.3), restart(true, { repeats: 0 }), restart(false)],
    ],
    [
      'repeats an older engine left are taken out, once',
      [
        add(0.3),
        add(0.5),
        restart(true, { repeats: 13 }),
        restart(false),
        restart(false, { repeats: 1 }),
        { do: 'entry', share: 1 },
      ],
    ],
    [
      'entries of a single position are counted once',
      [
        add(1, { entry: true }),
        add(0.5),
        add(0.5, { entry: true }),
        restart(true),
        restart(true, { repeats: 3, lost: 5 }),
        restart(false),
      ],
    ],
    [
      'additions that filled while the bot was down are each booked once',
      [
        add(0.3, { limit: 0.4 }),
        add(0.5, { limit: 0.4 }),
        {
          do: 'restart',
          after: 60000,
          move: 'entry',
          share: 1,
          down: 20,
          redis: true,
        },
        restart(false),
      ],
    ],
  ]
  for (const [deal, patch] of deals) {
    for (const [name, events] of starts) {
      it(`${deal}: ${name}`, async function () {
        this.timeout(0)
        await expectFine({ ...base, ...patch, events })
      })
    }
  }

  // §4.3: the older engine's bookings overlapped, and the balances it saved
  // last could lack additions. The deal is then closed by hand, which has to
  // close all of it.
  const moved = (long: boolean): Event[] => [
    add(0.5),
    { do: 'drift', perc: long ? -0.8 : 0.8 },
    add(1),
  ]
  const stale = { repeats: 13, stale: 1 }
  const balances: [string, Event[]][] = [
    ['control, balances complete', [restart(false, { repeats: 13 })]],
    ['stale balances, start from Mongo', [restart(false, stale)]],
    ['stale balances, start from Redis', [restart(true, stale)]],
    [
      'stale balances, start from Redis, then from Mongo',
      [restart(true, stale), restart(false)],
    ],
  ]
  for (const futures of [true, false]) {
    for (const long of [true, false]) {
      for (const [name, events] of balances) {
        it(`${futures ? 'futures' : 'spot'} ${long ? 'long' : 'short'}: ${name}`, async function () {
          this.timeout(0)
          await expectFine({
            ...base,
            futures,
            long,
            count: 0,
            events: [...moved(long), ...events],
          })
        })
      }
    }
  }
  for (const long of [true, false]) {
    it(`spot ${long ? 'long' : 'short'} with profit in the coin, part sold: balances rebuilt`, async function () {
      this.timeout(0)
      await expectFine({
        ...base,
        long,
        count: 0,
        targets: [50, 50],
        coinProfit: true,
        events: [
          ...moved(long),
          { do: 'profit', share: 1 },
          // the size on the deal is that of before the sale until the next fill
          add(0.5),
          restart(false, stale),
          restart(false),
        ],
      })
    })
  }
})

// Spec 475: a DCA order is part filled and the user reduces twice at a limit.
describe('DCA whole deals: limit reduces beside a part filled DCA order (spec 475)', () => {
  const reduces = (second: number, long: boolean, futures = false) => ({
    ...base,
    futures,
    long,
    fee: 0,
    count: 1,
    tp: 1.5,
    events: [
      { do: 'entry', share: 0.6 },
      { do: 'reduce', share: 0.6, limit: 2 },
      { do: 'reduce', share: second, limit: 2 },
    ] as Event[],
  })
  const play = async (c: DealCase) => {
    const deal = new Play(c)
    const out = await deal.run()
    expect(out, JSON.stringify(c)).to.deep.equal([])
    return deal.legs[0]
  }

  for (const fee of [0, 0.001]) {
    it(`§1.1 spot short: the second reduce closes the deal for all it holds (fee ${fee})`, async function () {
      this.timeout(0)
      await play({ ...reduces(0.6, false), fee })
    })
  }

  it('§1.1 spot short: the close orders fill, nothing is bought on top and the deal ends', async function () {
    this.timeout(0)
    const c = reduces(0.6, false)
    c.events.push({ do: 'profit', share: 1 }, { do: 'profit', share: 1 })
    const leg = await play(c)
    expect(leg.ended).to.equal(true)
    expect(+leg.held).to.equal(0)
    // the limit filled: no market close was needed to end the deal
    expect(
      leg.venueOrders.filter((o) => o.side === 'BUY' && +o.executed > 0),
    ).to.have.length(1)
  })

  const kinds: [string, boolean, boolean][] = [
    ['spot long', true, false],
    ['futures long', true, true],
    ['futures short', false, true],
  ]
  for (const [kind, long, futures] of kinds) {
    it(`§1.3 ${kind}: a second reduce for less than is held rests as a reduce`, async function () {
      this.timeout(0)
      const leg = await play(reduces(0.3, long, futures))
      expect(leg.rows.filter((o) => o.reduceFundsId)).to.have.length(2)
    })
  }

  it('§1.3 spot short: a second reduce for less than is left rests as a reduce', async function () {
    this.timeout(0)
    const leg = await play(reduces(0.3, false))
    expect(leg.rows.filter((o) => o.reduceFundsId)).to.have.length(2)
  })
})

// Spec 476: the first target's booking cancels a part filled added order, and
// the last target closes the deal before that part is booked.
describe('DCA whole deals: a part filled add order under a multi-target close (spec 476)', () => {
  const add: Event = { do: 'add', share: 1, limit: 0.4 }
  const part: Event = { do: 'entry', share: 0.3 }
  const drift = (long: boolean): Event => ({
    do: 'drift',
    perc: long ? 6.73 : -6.73,
  })
  const play = async (long: boolean, targets: number[], events: Event[]) => {
    const c: DealCase = {
      ...base,
      futures: true,
      long,
      fee: 0,
      count: 0,
      tp: 1.5,
      targets,
      events,
    }
    const deal = new Play(c)
    expect(await deal.run(), JSON.stringify(c)).to.deep.equal([])
    const [leg] = deal.legs
    expect(leg.ended, 'the deal ended').to.equal(true)
    expect(+leg.held, 'left on the exchange').to.equal(0)
  }
  for (const long of [true, false]) {
    const side = long ? 'long' : 'short'
    it(`§1.1 futures ${side}: all targets fill in one move, nothing stays open`, async function () {
      this.timeout(0)
      await play(long, [30, 30, 40], [add, part, drift(long)])
    })
    it(`§1.2 futures ${side}: the same with two part filled add orders`, async function () {
      this.timeout(0)
      const two: Event[] = [add, { ...add, limit: 0.6 }, part, part]
      await play(long, [30, 30, 40], [...two, drift(long)])
    })
    it(`§1.3 futures ${side}: a single take profit still leaves nothing open`, async function () {
      this.timeout(0)
      await play(long, [], [add, part, drift(long)])
    })
  }
})

// Spec 478: a rebuild cancels a target that is nearly filled and books it as
// filled; the exchange's own cancel report of that order comes after.
describe('DCA whole deals: a nearly filled target over a rebuild (spec 478)', () => {
  const play = (long: boolean, restart: boolean, last: Event) =>
    expectFine({
      ...base,
      long,
      fee: 0,
      value: 40,
      count: 0,
      step: 2,
      tp: 1.5,
      targets: [30, 30, 40],
      events: [
        restart
          ? {
              do: 'restart',
              after: 56,
              move: 'profit',
              share: 0.6,
              down: 20,
              redis: true,
            }
          : { do: 'profit', share: 0.6 },
        { do: 'reduce', share: 0.5 },
        last,
      ],
    })
  const endings: [string, Event][] = [
    [
      'the exchange cancels a close order',
      { do: 'venueCancel', which: 'close' },
    ],
    ['the take profit is edited', { do: 'edit', patch: { tpPerc: '2.25' } }],
  ]
  for (const long of [true, false]) {
    for (const restart of [true, false]) {
      for (const [name, last] of endings) {
        const how = restart ? 'with a restart' : 'without a restart'
        it(`§1.1 spot ${long ? 'long' : 'short'} ${how}: ${name}, and what the target closed still counts`, async function () {
          this.timeout(0)
          await play(long, restart, last)
        })
      }
    }
  }
})

// Spec 479: what the user's own reduces leave can be too little for an order.
describe('DCA whole deals: the check that close orders cover the position (spec 479)', () => {
  /**
   * Plays the case; once the books are in order with these close orders
   * resting and no entry, says what the check finds with `cut` taken off the
   * furthest one.
   */
  const found = async (c: DealCase, resting: number[], cut: number) => {
    const deal = new Play(c)
    const [leg] = deal.legs
    const check = deal.problems.bind(deal)
    let out: string[] | undefined
    deal.problems = () => {
      const now = check()
      const closes = leg.resting('close')
      const there =
        !leg.resting('entry').length &&
        `${closes.map((o) => +o.origQty)}` === `${resting}`
      if (!now.length && there && !out) {
        const last = closes[closes.length - 1]
        const was = last.origQty
        last.origQty = +new Big(was).minus(cut)
        out = check()
        last.origQty = was
      }
      return now
    }
    expect(await deal.run(), JSON.stringify(c)).to.deep.equal([])
    expect(out, 'the close orders of the case never rested').to.not.equal(
      undefined,
    )
    return out
  }
  const short = { ...base, long: false, fee: 0, value: 40, tp: 1.5 }
  // 0.444 held, 0.421 in two reduces: 0.023 left, about 2.3 of the minimum 5
  const reduces: DealCase = {
    ...short,
    count: 1,
    events: [
      { do: 'reduce', share: 0.5, limit: 2 },
      { do: 'entry', share: 0.6 },
      { do: 'reduce', share: 0.3 },
      { do: 'reduce', share: 0.5, limit: 0.4 },
      { do: 'venueCancel', which: 'entry' },
    ],
  }

  it('§1.1 reduces alone rest and the rest is below the minimum: in order', async function () {
    this.timeout(0)
    expect(await found(reduces, [0.222, 0.199], 0)).to.deep.equal([])
  })

  it('§1.2 the same deal with more than the minimum uncovered is reported', async function () {
    this.timeout(0)
    expect(await found(reduces, [0.222, 0.199], 0.037)).to.deep.equal([
      'close orders cover 0.384 of 0.444 held',
    ])
  })

  it('§1.3 a take profit that leaves less than the minimum is reported', async function () {
    this.timeout(0)
    expect(await found({ ...short, count: 0 }, [0.398], 0.04)).to.deep.equal([
      'close orders cover 0.358 of 0.398 held',
    ])
  })

  it('§1.3 so is a take profit beside a reduce', async function () {
    this.timeout(0)
    const c: DealCase = {
      ...short,
      count: 0,
      events: [{ do: 'reduce', share: 0.5, limit: 2 }],
    }
    expect(await found(c, [0.199, 0.199], 0.04)).to.deep.equal([
      'close orders cover 0.358 of 0.398 held',
    ])
  })
})

/**
 * Spec `485`: a part-filled limit reduce is booked while a close waits to be
 * sized.
 */
describe('a close while a limit reduce is part-filled (spec 485)', () => {
  const events: Event[] = [
    { do: 'reduce', share: 0.5, limit: 2 },
    { do: 'entry', share: 0.6 },
    { do: 'reduce', share: 0.3 },
    { do: 'reduce', share: 0.5, limit: 0.4 },
    { do: 'venueCancel', which: 'entry' },
  ]
  const close: Event[] = [
    { do: 'stopStart', down: 47, move: 'profit' },
    { do: 'profit', share: 0.3 },
  ]
  const c: DealCase = {
    market: {
      tickDecimals: 2,
      step: 0.00001,
      minQty: 0.00001,
      minNotional: 5,
      price: 1343.93,
    },
    futures: false,
    long: false,
    fee: 0,
    value: 40,
    count: 1,
    step: 2,
    tp: 3,
    targets: [],
    sl: 0,
    events: [...events, ...close],
  }

  it('§1.1 the close covers all that is held', async function () {
    this.timeout(0)
    await expectFine(c)
  })

  it('§1.1 also after a restart', async function () {
    this.timeout(0)
    await expectFine({
      ...c,
      events: [
        ...events,
        { do: 'restart', after: 3000, share: 1, down: 57, redis: true },
        ...close,
      ],
    })
  })
})

/**
 * Spec `494`: a percentage add or reduce is a percentage of the coins the deal
 * holds, also after it sold some of them.
 */
describe('percentage add and reduce funds (spec 494)', () => {
  const kinds: [string, boolean, boolean][] = [
    ['spot long', false, true],
    ['spot short', false, false],
    ['futures long', true, true],
    ['futures short', true, false],
  ]
  /** Plays the deal; what its last percentage request found and moved. */
  const asked = async (c: DealCase) => {
    const deal = new Play(c)
    const out = await deal.run()
    expect(out, JSON.stringify(c)).to.deep.equal([])
    return deal.legs[0].asked!
  }
  const expectShare = async (c: DealCase, last: Event & { share: number }) => {
    const { held, moved } = await asked({ ...c, events: [...c.events, last] })
    expect(held).to.be.greaterThan(0)
    // one lot of rounding, and the fee kept in the coin
    expect(moved).to.be.closeTo(held * last.share, 0.001 + held * c.fee)
  }

  for (const [kind, futures, long] of kinds) {
    const away = long ? -1 : 1
    for (const fee of [0, 0.001]) {
      const c = { ...base, futures, long, fee, count: 0, tp: 30 }
      const name = `${kind}, fee ${fee}`
      // Bought, mostly sold, bought again at another price.
      const traded: Event[] = [
        { do: 'add', share: 1 },
        { do: 'reduce', share: 0.9 },
        { do: 'drift', perc: away * 8 },
        { do: 'add', share: 9 },
      ]

      it(`§1.1 ${name}: 100% closes a deal that sold coins before`, async function () {
        this.timeout(0)
        const { ended } = await asked({
          ...c,
          events: [
            ...traded,
            { do: 'reduce', share: 0.9 },
            { do: 'reduce', share: 1, perc: true },
          ],
        })
        expect(ended).to.equal(true)
      })

      it(`§1.2 ${name}: a part is that part of the coins held`, async function () {
        this.timeout(0)
        await expectShare(
          { ...c, events: traded },
          { do: 'reduce', share: 0.611983, perc: true },
        )
      })

      it(`§1.2 ${name}: an addition is sized the same way`, async function () {
        this.timeout(0)
        await expectShare(
          { ...c, events: traded },
          { do: 'add', share: 0.5, perc: true },
        )
      })

      it(`§1.3 ${name}: a deal that sold nothing is sized as before`, async function () {
        this.timeout(0)
        await expectShare(
          {
            ...c,
            count: 3,
            events: [
              { do: 'entry', share: 1 },
              { do: 'entry', share: 1 },
            ],
          },
          { do: 'reduce', share: 0.25, perc: true },
        )
      })
    }

    it(`§1.4 ${kind}: 100% closes the deal beside a part filled DCA order`, async function () {
      this.timeout(0)
      const { ended } = await asked({
        ...base,
        futures,
        long,
        fee: 0,
        count: 1,
        tp: 30,
        events: [
          { do: 'entry', share: 0.6 },
          { do: 'reduce', share: 1, perc: true },
        ],
      })
      expect(ended).to.equal(true)
    })

    it(`§1.5 ${kind}: coins a take-profit target sold are not counted`, async function () {
      this.timeout(0)
      await expectShare(
        {
          ...base,
          futures,
          long,
          fee: 0,
          count: 0,
          tp: 4,
          targets: [50, 50],
          events: [{ do: 'profit', share: 1 }],
        },
        { do: 'reduce', share: 0.5, perc: true },
      )
    })
  }
})

describe('DCA whole deals: generated', () => {
  it('deals keep their books and their exits', async function () {
    this.timeout(0)
    await checkRules({
      draw: (r) => drawDeal(r),
      problems: (c) => playDeal(c),
      simpler: simplerDeal,
      smaller: smallerDeals,
      cases: 120,
    })
  })
  it('hedge pairs keep their books and their exits', async function () {
    this.timeout(0)
    await checkRules({
      draw: (r) => drawDeal(r, true),
      problems: (c) => playDeal(c, true),
      simpler: { ...simplerDeal, futures: [true] },
      smaller: smallerDeals,
      cases: 40,
    })
  })
})

describe('DCA whole deals: one case', () => {
  it('replays DEAL_CASE', async function () {
    if (!process.env.DEAL_CASE) {
      this.skip()
    }
    this.timeout(0)
    await expectFine(
      JSON.parse(process.env.DEAL_CASE as string),
      !!process.env.DEAL_HEDGE,
    )
  })
})
