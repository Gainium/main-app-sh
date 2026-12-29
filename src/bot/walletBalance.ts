/**
 * Which wallet an order trades from (spec 520).
 *
 * Hyperliquid perps keep one margin wallet per market builder: `BTC-USDC`
 * trades from the main wallet, `xyz:IREN-USDC` from the `xyz` wallet, and
 * neither can use the other's USDC. The connector reports the account total in
 * `free` / `locked`, plus `wallets`, the same amounts split per wallet.
 *
 * `wallets` is only sent when the venue really keeps the money apart. A row
 * without it is one pool, or comes from a connector that does not split yet,
 * and every function here hands it back untouched.
 *
 * Within `wallets`: `''` is the main wallet, a wallet that is not listed is
 * empty, and a `null` amount means the wallet could not be read. Unread is
 * never the same as empty.
 *
 * Pure: no I/O.
 */
import type { WalletBalance } from '../../types'

type Amounts = { free: number; locked: number }
export type WalletRow = Amounts & { asset?: string; wallets?: WalletBalance[] }

export const MAIN_WALLET = ''

/** `xyz:IREN-USDC` → `xyz`, `BTC-USDC` → the main wallet. */
export const walletOfSymbol = (symbol: string): string => {
  const at = symbol.indexOf(':')
  return at > 0 ? symbol.slice(0, at) : MAIN_WALLET
}

const isRead = (
  w: WalletBalance,
): w is WalletBalance & { free: number; locked: number } =>
  typeof w.free === 'number' && typeof w.locked === 'number'

const walletName = (wallet: string) =>
  wallet === MAIN_WALLET ? 'main wallet' : `${wallet} wallet`

/**
 * The part of a balance row an order on `symbol` can use.
 * `null` when that wallet could not be read.
 */
export const balanceForSymbol = <T extends WalletRow>(
  row: T,
  symbol: string,
): T | null => {
  if (!row.wallets) {
    return row
  }
  const name = walletOfSymbol(symbol)
  const wallet = row.wallets.find((w) => w.wallet === name)
  if (!wallet) {
    return { ...row, free: 0, locked: 0 }
  }
  return isRead(wallet)
    ? { ...row, free: wallet.free, locked: wallet.locked }
    : null
}

/**
 * A whole balance map as an order on `symbol` sees it. `null` when the wallet
 * holding its margin could not be read, so the caller treats the check as
 * unanswered instead of as an empty wallet.
 */
export const balancesForSymbol = <T extends WalletRow>(
  balances: Map<string, T>,
  symbol: string,
): Map<string, T> | null => {
  if (![...balances.values()].some((row) => row.wallets)) {
    return balances
  }
  const result = new Map<string, T>()
  for (const [asset, row] of balances) {
    const own = balanceForSymbol(row, symbol)
    if (!own) {
      return null
    }
    result.set(asset, own)
  }
  return result
}

/** Key for amounts promised out of one wallet; the plain asset when pooled. */
export const walletAssetKey = (
  asset: string,
  symbol: string,
  row?: WalletRow,
): string => (row?.wallets ? `${asset}@${walletOfSymbol(symbol)}` : asset)

/**
 * Plain words for a refusal whose money sits in another wallet. Empty when
 * there is nothing to explain. Starts with a comma: it continues a message.
 */
export const walletNote = (
  row: WalletRow | undefined,
  symbol: string,
): string => {
  if (!row?.wallets) {
    return ''
  }
  const name = walletOfSymbol(symbol)
  const own = row.wallets.find((w) => w.wallet === name)
  if (own && !isRead(own)) {
    return `, the ${walletName(name)} this pair trades from could not be read`
  }
  const others = row.wallets
    .filter((w) => w.wallet !== name && isRead(w) && w.free > 0)
    .map(
      (w) =>
        `${w.free} ${row.asset ?? ''}`.trim() +
        ` is in the ${walletName(w.wallet)}`,
    )
  if (!others.length) {
    return ''
  }
  return `, this pair trades from the ${walletName(name)} only and ${others.join(' and ')}`
}

/**
 * Completes a fresh report whose wallets were not all readable with the last
 * stored figure of each unread wallet, so a failed read does not make the
 * account look poorer.
 *
 * A stored split without the wallet knew it as empty. With no stored split the
 * wallet stays unread, and a stored total larger than the readable part is kept.
 */
export const fillUnreadWallets = <T extends WalletRow>(
  reported: T,
  stored?: WalletRow | null,
): T => {
  if (!reported.wallets || reported.wallets.every(isRead)) {
    return reported
  }
  const known = stored?.wallets
  const wallets = reported.wallets.map((w) => {
    if (isRead(w) || !known) {
      return w
    }
    const last = known.find((k) => k.wallet === w.wallet)
    return last
      ? { wallet: w.wallet, free: last.free, locked: last.locked }
      : { wallet: w.wallet, free: 0, locked: 0 }
  })
  if (wallets.every(isRead)) {
    return {
      ...reported,
      wallets,
      free: wallets.reduce((sum, w) => sum + (w.free ?? 0), 0),
      locked: wallets.reduce((sum, w) => sum + (w.locked ?? 0), 0),
    }
  }
  const keepStored =
    !!stored && stored.free + stored.locked > reported.free + reported.locked
  return {
    ...reported,
    wallets,
    free: keepStored ? stored.free : reported.free,
    locked: keepStored ? stored.locked : reported.locked,
  }
}

/** Whether two splits say the same, in any order. */
export const sameWallets = (
  a?: WalletBalance[] | null,
  b?: WalletBalance[] | null,
): boolean => {
  if (!a || !b) {
    return !a && !b
  }
  return (
    a.length === b.length &&
    a.every((x) => {
      const y = b.find((w) => w.wallet === x.wallet)
      return !!y && y.free === x.free && y.locked === x.locked
    })
  )
}
