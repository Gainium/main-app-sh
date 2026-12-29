process.env.NODE_ENV = 'testing'

/**
 * Spec 520, the pure rules: which wallet a pair trades from, what an order can
 * use of a balance row, and what an unread wallet means.
 *
 * Run: `npm test` (mocha) from core/.
 */
import { describe, it } from 'mocha'
import { expect } from 'chai'
import {
  balanceForSymbol,
  balancesForSymbol,
  fillUnreadWallets,
  sameWallets,
  walletAssetKey,
  walletNote,
  walletOfSymbol,
} from './walletBalance'

const w = (wallet: string, free: number | null, locked: number | null = 0) => ({
  wallet,
  free,
  locked: free === null ? null : locked,
})
const row = (
  free: number,
  locked: number,
  wallets?: ReturnType<typeof w>[],
) => ({
  asset: 'USDC',
  free,
  locked,
  ...(wallets ? { wallets } : {}),
})

describe('wallet balance rules (spec 520)', () => {
  it('§3.1 reads the wallet from the pair', () => {
    expect(walletOfSymbol('BTC-USDC')).to.equal('')
    expect(walletOfSymbol('xyz:IREN-USDC')).to.equal('xyz')
  })

  describe('§3.1 balanceForSymbol', () => {
    const split = row(150, 30, [w('', 100, 10), w('xyz', 50, 20)])
    it('gives each pair its own wallet', () => {
      expect(balanceForSymbol(split, 'BTC-USDC')).to.include({
        free: 100,
        locked: 10,
      })
      expect(balanceForSymbol(split, 'xyz:IREN-USDC')).to.include({
        free: 50,
        locked: 20,
      })
    })
    it('an unlisted wallet is empty', () => {
      expect(balanceForSymbol(split, 'flx:GOLD-USDC')).to.include({
        free: 0,
        locked: 0,
      })
    })
    it('§3.4 an unread wallet is unknown, not empty', () => {
      const r = row(50, 0, [w('', null), w('xyz', 50)])
      expect(balanceForSymbol(r, 'BTC-USDC')).to.equal(null)
      expect(balancesForSymbol(new Map([['USDC', r]]), 'BTC-USDC')).to.equal(
        null,
      )
      expect(balanceForSymbol(r, 'xyz:IREN-USDC')?.free).to.equal(50)
    })
    it('§3.5 without the split the same row and map come back', () => {
      const r = row(150, 30)
      const map = new Map([['USDC', r]])
      expect(balanceForSymbol(r, 'xyz:IREN-USDC')).to.equal(r)
      expect(balancesForSymbol(map, 'xyz:IREN-USDC')).to.equal(map)
      expect(walletAssetKey('USDC', 'xyz:IREN-USDC', r)).to.equal('USDC')
      expect(walletNote(r, 'xyz:IREN-USDC')).to.equal('')
    })
  })

  describe('§3.3 walletNote', () => {
    it('names the wallet that holds the money', () => {
      expect(
        walletNote(row(70, 0, [w('', 0), w('xyz', 70)]), 'BTC-USDC'),
      ).to.equal(
        ', this pair trades from the main wallet only and 70 USDC is in the xyz wallet',
      )
      expect(walletNote(row(70, 0, [w('', 70)]), 'xyz:IREN-USDC')).to.equal(
        ', this pair trades from the xyz wallet only and 70 USDC is in the main wallet',
      )
    })
    it('lists several, and says nothing when no other wallet has any', () => {
      expect(
        walletNote(row(9, 0, [w('', 0), w('xyz', 5), w('flx', 4)]), 'BTC-USDC'),
      ).to.match(/5 USDC is in the xyz wallet and 4 USDC is in the flx wallet$/)
      expect(
        walletNote(row(9, 0, [w('', 9), w('xyz', 0)]), 'BTC-USDC'),
      ).to.equal('')
      expect(walletNote(undefined, 'BTC-USDC')).to.equal('')
    })
    it('says when the traded wallet could not be read', () => {
      expect(
        walletNote(row(70, 0, [w('', null), w('xyz', 70)]), 'BTC-USDC'),
      ).to.equal(', the main wallet this pair trades from could not be read')
    })
  })

  describe('§3.4 fillUnreadWallets', () => {
    const partial = row(50, 5, [w('', 50, 5), w('xyz', null)])
    it('keeps the last known figure of the unread wallet', () => {
      const r = fillUnreadWallets(
        partial,
        row(300, 20, [w('', 100, 0), w('xyz', 200, 20)]),
      )
      expect(r).to.deep.equal(row(250, 25, [w('', 50, 5), w('xyz', 200, 20)]))
    })
    it('a stored split without the wallet knew it as empty', () => {
      const r = fillUnreadWallets(partial, row(100, 0, [w('', 100)]))
      expect(r).to.deep.equal(row(50, 5, [w('', 50, 5), w('xyz', 0, 0)]))
    })
    it('with no stored split it stays unread and the larger total is kept', () => {
      const r = fillUnreadWallets(partial, row(300, 20))
      expect(r).to.deep.include({ free: 300, locked: 20 })
      expect(r.wallets?.[1].free).to.equal(null)
      expect(fillUnreadWallets(partial, null)).to.deep.equal(partial)
    })
    it('leaves a complete report alone', () => {
      const full = row(50, 5, [w('', 50, 5)])
      expect(fillUnreadWallets(full, row(9, 9))).to.equal(full)
    })
  })

  it('sameWallets ignores order and sees a move with the same total', () => {
    expect(
      sameWallets([w('', 1), w('xyz', 2)], [w('xyz', 2), w('', 1)]),
    ).to.equal(true)
    expect(
      sameWallets([w('', 1), w('xyz', 2)], [w('', 2), w('xyz', 1)]),
    ).to.equal(false)
    expect(sameWallets(undefined, null)).to.equal(true)
    expect(sameWallets(undefined, [])).to.equal(false)
  })
})
