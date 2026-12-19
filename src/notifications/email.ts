/** Email through the user's own SMTP server (spec 452 §1.3). */
import { createTransport } from 'nodemailer'
import type { EmailSecurity } from './db'
import type { SendResult } from './telegram'

export type SmtpConfig = {
  host: string
  port: number
  security: EmailSecurity
  user?: string | null
  /** Plain text. */
  password?: string | null
  from: string
  to: string
}

export const smtpOptions = (c: SmtpConfig) => ({
  host: c.host,
  port: c.port,
  secure: c.security === 'tls',
  requireTLS: c.security === 'starttls',
  ignoreTLS: c.security === 'none',
  ...(c.user ? { auth: { user: c.user, pass: c.password ?? '' } } : {}),
  connectionTimeout: 10_000,
  greetingTimeout: 10_000,
  socketTimeout: 20_000,
})

/** A mail server's answer, without anything it may echo of the login. */
export const smtpFailure = (
  e: unknown,
  c: SmtpConfig,
): Extract<SendResult, { ok: false }> => {
  const err = e as { code?: string; responseCode?: number; message?: string }
  if (err?.code === 'EAUTH' || err?.responseCode === 535) {
    return {
      ok: false,
      reason: 'The mail server refused the username or password.',
      retryable: false,
    }
  }
  let message = `${err?.message ?? e}`
  if (c.password) message = message.split(c.password).join('<redacted>')
  return {
    ok: false,
    reason: `Mail server: ${message}`.slice(0, 300),
    retryable: !(err?.responseCode && err.responseCode >= 500),
  }
}

export const sendEmail = async (
  c: SmtpConfig,
  content: { subject: string; text: string; html: string },
): Promise<SendResult> => {
  const transport = createTransport(smtpOptions(c))
  try {
    await transport.sendMail({
      from: { name: 'Gainium', address: c.from },
      to: c.to,
      ...content,
    })
    return { ok: true }
  } catch (e) {
    return smtpFailure(e, c)
  } finally {
    transport.close()
  }
}
