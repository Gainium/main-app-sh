/**
 * Spec 347 — the per-bot Signal Bot secret.
 *
 * The container uuid says which bot a signal is for; the secret proves the
 * sender may drive it. Generated with the crypto RNG, stored encrypted with
 * the platform's at-rest helper (`utils/crypto`, the same one exchange keys
 * use), compared in constant time, and never written to a log, a bot message,
 * a notice or the signal log's raw payload.
 */
import { createHash, randomBytes, timingSafeEqual } from 'crypto'
import { decrypt, encrypt } from '../../utils/crypto'
import { REDACTED } from './signalPayload'

export { REDACTED }

/** Characters in a new secret (base64url: A-Z a-z 0-9 - _). */
export const SIGNAL_SECRET_CHARS = 40

export const SIGNAL_SECRET_MISSING = 'Signal secret missing'
export const SIGNAL_SECRET_MISMATCH = 'Signal secret does not match'

/** A new secret: 30 random bytes as 40 base64url characters. */
export function newSignalSecret(): string {
  return randomBytes(30).toString('base64url').slice(0, SIGNAL_SECRET_CHARS)
}

export const sealSignalSecret = (secret: string): string => encrypt(secret)

/** The stored secret in clear, or undefined when absent / unreadable. */
export function openSignalSecret(sealed: unknown): string | undefined {
  if (typeof sealed !== 'string' || !sealed) return undefined
  try {
    const clear = decrypt(sealed)
    return clear ? clear : undefined
  } catch {
    return undefined
  }
}

const digest = (s: string) => createHash('sha256').update(s, 'utf8').digest()

/** Constant-time: equal-length digests, whatever the inputs' lengths. */
export function secretsMatch(sent: string, stored: string): boolean {
  return timingSafeEqual(
    new Uint8Array(digest(sent)),
    new Uint8Array(digest(stored)),
  )
}

/**
 * Why a signal's secret is refused, or undefined when it matches. `sent` is
 * the payload's `secret`; `stored` the bot's secret in clear.
 */
export function signalSecretRefusal(
  sent: unknown,
  stored: string | undefined,
): string | undefined {
  if (typeof sent !== 'string' || !sent.trim() || /\{\{.*\}\}/.test(sent)) {
    return SIGNAL_SECRET_MISSING
  }
  if (!stored || !secretsMatch(sent.trim(), stored)) {
    return SIGNAL_SECRET_MISMATCH
  }
  return undefined
}

/** `text` with every occurrence of `secret` replaced by `[redacted]`. */
export function redactSecretIn(text: string, secret?: string): string {
  let out = text.replace(
    /("secret"\s*:\s*)"(?:[^"\\]|\\.)*"/g,
    `$1"${REDACTED}"`,
  )
  if (secret && secret.length >= 8) out = out.split(secret).join(REDACTED)
  return out
}
