/**
 * Spec 447. Splitting an open terminal deal into several terminal deals.
 *
 * Each piece becomes its own terminal deal that adopts part of the position
 * as an import (no exchange order), at its own average price. The source deal
 * is then cancelled, which leaves its coins where they are. Two totals never
 * change: the quantity held and its cost (quantity x average price), so the
 * pieces together carry exactly the position and the P&L of the source.
 *
 * This file holds the pure part: checking the pieces against the source and
 * sizing each piece's import the same way `moveDealToTerminal` sizes a whole
 * deal.
 */

export const SPLIT_MIN_PIECES = 2
export const SPLIT_MAX_PIECES = 10

export const SPLIT_REFUSAL_COUNT = `A deal can be split into ${SPLIT_MIN_PIECES} to ${SPLIT_MAX_PIECES} deals`
export const SPLIT_REFUSAL_NUMBERS =
  'Every deal needs a quantity and an average price above zero'
export const SPLIT_REFUSAL_QTY_TOTAL =
  'The deals do not add up to the whole position'
export const SPLIT_REFUSAL_COST_TOTAL =
  'The deals together must keep the original cost (quantity x average price)'

/**
 * One new deal: its share of the held position (0..1; the shares add up to 1)
 * and its average price. A share rather than a quantity, so a partial take
 * profit filling while the person edits cannot make the split refuse.
 */
export type SplitPieceInput = { share: number; avgPrice: number }

export type SplitSource = {
  /** Base quantity the deal still holds (after partial take profits). */
  heldBase: number
  /** The deal's average price, as the engine books it. */
  avgPrice: number
  /**
   * The average the dashboard shows (fees included), when it differs. Pieces
   * entered against it are scaled onto `avgPrice`, so the books stay exact.
   */
  displayAvgPrice?: number
  /**
   * The import size `moveDealToTerminal` would give the whole held position,
   * in the unit of `ref`.
   */
  importSize: number
  /** What `importSize` is measured in. Quote sizes depend on the price. */
  ref: 'quote' | 'base'
  /** For the order-value minimum; 0 when unknown. */
  lastPrice: number
  minBase: number
  stepBase: number
  minQuote: number
  baseAsset: string
  quoteAsset: string
}

export type SplitPlan =
  | {
      ok: true
      sizes: string[]
      /** Each piece's average on the engine's books. */
      prices: number[]
    }
  | { ok: false; reason: string }

/**
 * Lifts a computed size by a hair so that the engine's round-down to the lot
 * step lands on the intended quantity and not one step under it. Far smaller
 * than a step for any real position, so it can never add a step.
 */
const ROUNDING_LIFT = 1 + 1e-9

export function planDealSplit(
  source: SplitSource,
  pieces: SplitPieceInput[],
): SplitPlan {
  if (
    !Array.isArray(pieces) ||
    pieces.length < SPLIT_MIN_PIECES ||
    pieces.length > SPLIT_MAX_PIECES
  ) {
    return { ok: false, reason: SPLIT_REFUSAL_COUNT }
  }
  const { heldBase, avgPrice } = source
  if (
    !(heldBase > 0) ||
    !(avgPrice > 0) ||
    !(source.importSize > 0) ||
    !Number.isFinite(source.importSize)
  ) {
    return { ok: false, reason: 'This deal has no position to split' }
  }
  for (const p of pieces) {
    if (
      !Number.isFinite(p?.share) ||
      !Number.isFinite(p?.avgPrice) ||
      !(p.share > 0) ||
      !(p.avgPrice > 0)
    ) {
      return { ok: false, reason: SPLIT_REFUSAL_NUMBERS }
    }
  }
  const totalShare = pieces.reduce((s, p) => s + p.share, 0)
  if (Math.abs(totalShare - 1) > 1e-6) {
    return { ok: false, reason: SPLIT_REFUSAL_QTY_TOTAL }
  }
  const qtys = pieces.map((p) => (heldBase * p.share) / totalShare)
  for (const [i, qty] of qtys.entries()) {
    if (source.minBase > 0 && qty < source.minBase) {
      return {
        ok: false,
        reason: `Deal ${i + 1}: ${qty} ${source.baseAsset} is below the pair's minimum of ${source.minBase} ${source.baseAsset}`,
      }
    }
    if (
      source.minQuote > 0 &&
      source.lastPrice > 0 &&
      qty * source.lastPrice < source.minQuote
    ) {
      return {
        ok: false,
        reason: `Deal ${i + 1}: worth less than the pair's minimum order of ${source.minQuote} ${source.quoteAsset} at the current price, so it could not be closed`,
      }
    }
  }
  // Average of the pieces' prices weighted by quantity: must be the source's,
  // on the engine's books or as the dashboard shows it.
  const pieceAvg =
    pieces.reduce((s, p) => s + p.share * p.avgPrice, 0) / totalShare
  const matches = (target?: number) =>
    !!target && target > 0 && Math.abs(pieceAvg - target) <= target * 1e-6
  let scale = 1
  if (!matches(avgPrice)) {
    if (!matches(source.displayAvgPrice)) {
      return { ok: false, reason: SPLIT_REFUSAL_COST_TOTAL }
    }
    scale = avgPrice / (source.displayAvgPrice as number)
  }
  const prices = pieces.map((p) => p.avgPrice * scale)
  const heldCost = heldBase * avgPrice
  const sizes = pieces.map((p, i) => {
    const qty = (heldBase * p.share) / totalShare
    const share =
      source.ref === 'quote'
        ? (qty * (prices[i] ?? p.avgPrice)) / heldCost
        : qty / heldBase
    return `${source.importSize * share * ROUNDING_LIFT}`
  })
  return { ok: true, sizes, prices }
}

/**
 * The take profit and stop loss settings a piece copies from the source when
 * the person asks for it. DCA is never copied: its order sizes are fixed
 * amounts, so every piece would carry the whole deal's DCA ladder.
 */
export const SPLIT_COPIED_EXIT_KEYS = [
  'useTp',
  'tpPerc',
  'dealCloseCondition',
  'trailingTp',
  'trailingTpPerc',
  'useMinTP',
  'minTp',
  'useMultiTp',
  'multiTp',
  'useFixedTPPrices',
  'fixedTpPrice',
  'tpExecution',
  'useSl',
  'slPerc',
  'dealCloseConditionSL',
  'baseSlOn',
  'trailingSl',
  'moveSL',
  'moveSLTrigger',
  'moveSLValue',
  'moveSLForAll',
  'useMultiSl',
  'multiSl',
  'useFixedSLPrices',
  'fixedSlPrice',
  'slExecution',
] as const

export function splitPieceExits(
  sourceSettings: Record<string, unknown>,
  copy: boolean,
): Record<string, unknown> {
  if (!copy) {
    return {
      useTp: false,
      useSl: false,
      useMultiTp: false,
      multiTp: [],
      useMultiSl: false,
      multiSl: [],
    }
  }
  const out: Record<string, unknown> = {}
  for (const key of SPLIT_COPIED_EXIT_KEYS) {
    const value = sourceSettings[key]
    if (value !== undefined && value !== null) {
      out[key] =
        Array.isArray(value) || typeof value === 'object'
          ? JSON.parse(JSON.stringify(value))
          : value
    }
  }
  return out
}
