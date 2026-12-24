process.env.NODE_ENV = 'testing'

/**
 * Spec `373` — the plain rules behind "a rebuild re-sizes, it never closes".
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  isDustRemainder,
  isRebuildCloseOrder,
  isUnderfilledRebuildTp,
  keepRebuildBooking,
  partialTpSold,
} from './rebuildCancel'
import { TypeOrderEnum } from '../../../types'

describe('rebuildCancel (spec 373)', () => {
  describe('isRebuildCloseOrder', () => {
    it('the single take profit is a close order', () => {
      expect(
        isRebuildCloseOrder({
          typeOrder: TypeOrderEnum.dealTP,
          clientOrderId: 'D-TP-abc',
        }),
      ).to.equal(true)
    })
    it('a multi take-profit target is a close order', () => {
      expect(
        isRebuildCloseOrder({
          typeOrder: TypeOrderEnum.dealTP,
          clientOrderId: 'D-TP-target2',
        }),
      ).to.equal(true)
    })
    it('a reduce-funds order is not, by its id or by its client id', () => {
      expect(
        isRebuildCloseOrder({
          typeOrder: TypeOrderEnum.dealTP,
          clientOrderId: 'D-TP-x',
          reduceFundsId: 'r1',
        }),
      ).to.equal(false)
      expect(
        isRebuildCloseOrder({
          typeOrder: TypeOrderEnum.dealTP,
          clientOrderId: 'D-TPR-x',
        }),
      ).to.equal(false)
    })
    it('entries are not', () => {
      for (const typeOrder of [
        TypeOrderEnum.dealStart,
        TypeOrderEnum.dealRegular,
      ]) {
        expect(isRebuildCloseOrder({ typeOrder, clientOrderId: 'D-RO-x' })).to
          .be.false
      }
    })
  })

  describe('isUnderfilledRebuildTp', () => {
    it('the incident: 1915.78 of 4459.62 sold is underfilled', () => {
      expect(
        isUnderfilledRebuildTp({
          executedQty: '1915.77950839',
          origQty: '4459.62349236',
        }),
      ).to.equal(true)
    })
    it('a full fill is not', () => {
      expect(
        isUnderfilledRebuildTp({ executedQty: '10', origQty: '10' }),
      ).to.equal(false)
    })
    it('venue rounding dust (0.93% short) is not, or the deal would wedge', () => {
      expect(
        isUnderfilledRebuildTp({ executedQty: '0.9907', origQty: '1.0' }),
      ).to.equal(false)
    })
    it('nothing sold is not a fill at all', () => {
      expect(
        isUnderfilledRebuildTp({ executedQty: '0', origQty: '1' }),
      ).to.equal(false)
    })
    it('unreadable quantities are not', () => {
      expect(
        isUnderfilledRebuildTp({ executedQty: 'x', origQty: '1' }),
      ).to.equal(false)
    })
  })

  describe('isDustRemainder', () => {
    const base = { price: 50, minBase: 0.01, minQuote: 5 }
    it('a large remainder is not dust', () => {
      expect(
        isDustRemainder({ ...base, origQty: 4459.6, executedQty: 1915.8 }),
      ).to.equal(false)
    })
    it('a remainder at the minimum base amount is dust', () => {
      expect(
        isDustRemainder({ ...base, origQty: 1.01, executedQty: 1 }),
      ).to.equal(true)
    })
    it('a remainder worth less than the minimum close value is dust', () => {
      expect(
        isDustRemainder({ ...base, origQty: 1.05, executedQty: 1 }),
      ).to.equal(true)
    })
    it('nothing left is dust', () => {
      expect(isDustRemainder({ ...base, origQty: 1, executedQty: 1 })).to.equal(
        true,
      )
    })
    it('unknown minimums never call a real remainder dust', () => {
      expect(
        isDustRemainder({
          origQty: 10,
          executedQty: 5,
          price: 50,
          minBase: NaN,
          minQuote: NaN,
        }),
      ).to.equal(false)
    })
  })

  describe('partialTpSold', () => {
    it('sums the recorded partial take profits', () => {
      expect(
        partialTpSold([{ qty: 1 }, { qty: 2.5 }, { qty: NaN }, { qty: -1 }] as {
          qty: number
        }[]),
      ).to.equal(3.5)
    })
    it('no history sold nothing', () => {
      expect(partialTpSold(undefined)).to.equal(0)
    })
  })

  describe('keepRebuildBooking (spec 478)', () => {
    const booked = {
      status: 'FILLED',
      executedQty: '0.072',
      cummulativeQuoteQty: '7.308',
      price: '101.5',
    }
    const report = { ...booked, status: 'CANCELED', fee: '0.01' }
    it('§1.1 a cancel report of the same quantity stays filled', () => {
      expect(keepRebuildBooking(booked, report)).to.deep.equal({
        ...report,
        status: 'FILLED',
      })
    })
    it('§1.1 a report behind the booking does not lower it', () => {
      const late = { ...report, executedQty: '0.05', cummulativeQuoteQty: '5' }
      const kept = keepRebuildBooking(booked, late)
      expect(kept?.executedQty).to.equal('0.072')
      expect(kept?.cummulativeQuoteQty).to.equal('7.308')
    })
    it('§1.2 a report with more executed raises it', () => {
      const more = {
        ...report,
        executedQty: '0.08',
        cummulativeQuoteQty: '8.12',
      }
      const kept = keepRebuildBooking(booked, more)
      expect(kept?.status).to.equal('FILLED')
      expect(kept?.executedQty).to.equal('0.08')
      expect(kept?.cummulativeQuoteQty).to.equal('8.12')
    })
    it('§1.3 an order the rebuild never booked is left alone', () => {
      expect(keepRebuildBooking(undefined, report)).to.equal(null)
    })
    it('§1.3 a report that is not a cancel is left alone', () => {
      expect(
        keepRebuildBooking(booked, { ...report, status: 'FILLED' }),
      ).to.equal(null)
      expect(
        keepRebuildBooking(booked, { ...report, status: 'EXPIRED' }),
      ).to.equal(null)
    })
  })
})
