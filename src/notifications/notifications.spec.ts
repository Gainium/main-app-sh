process.env.NODE_ENV = 'testing'

/** Spec 452 — Telegram and email alerts on self-hosted. */
import { afterEach, beforeEach, describe, it } from 'mocha'
import { expect } from 'chai'
import axios from 'axios'
import { ChannelQueue, MAX_WAITING, RETRY_DELAYS_MS } from './channelQueue'
import { RepeatFilter } from './dispatcher'
import { notificationSettingsDb } from './db'
import { smtpFailure, smtpOptions, type SmtpConfig } from './email'
import {
  DEFAULT_ALERT_KINDS,
  MAX_EVENTS_PER_MESSAGE,
  countForOneMessage,
  emailContent,
  parseAlertEvent,
  telegramHtml,
  type AlertEvent,
} from './events'
import { alertsEnabled, publishAlert, setAlertPublisher } from './publisher'
import {
  connectEmail,
  connectTelegram,
  disconnectChannel,
  getNotificationSettings,
  linkTelegramChat,
  saveAlertEvents,
  sendTest,
  wantsEvent,
} from './settings'
import { chatFromUpdates, type SendResult } from './telegram'
import { StatusEnum } from '../../types'

const ev = (over: Partial<AlertEvent> = {}): AlertEvent => ({
  userId: 'u1',
  kind: 'dealStarted',
  botId: 'b1',
  title: 'Deal started: BTCUSDT',
  lines: ['Bought 1 BTC at 100', 'Bot: My bot'],
  time: Date.now(),
  ...over,
})
const TOKEN = `1234567:${'A'.repeat(35)}`
const settle = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve()
}

describe('self-hosted alerts (spec 452)', () => {
  describe('messages', () => {
    it('escapes what the user and the exchange wrote', () => {
      const e = ev({ title: '<b>x', lines: ['a & <i>b</i>'] })
      expect(telegramHtml([e])).to.equal(
        '<b>&lt;b&gt;x</b>\na &amp; &lt;i&gt;b&lt;/i&gt;',
      )
      expect(emailContent([e]).html).to.contain('&lt;i&gt;b')
    })

    it('a title can never add a mail header', () => {
      const { subject } = emailContent([ev({ title: 'a\r\nBcc: x@y.z' })])
      expect(subject).to.not.match(/[\r\n]/)
    })

    it('names the time only when the message is late', () => {
      const now = Date.now()
      expect(telegramHtml([ev({ time: now })], now)).to.not.contain('GMT')
      expect(telegramHtml([ev({ time: now - 3600e3 })], now)).to.contain('GMT')
    })

    it('a full batch stays under the Telegram limit', () => {
      const long = Array.from({ length: 40 }, () =>
        ev({ lines: ['<'.repeat(900)] }),
      )
      const n = countForOneMessage(long)
      expect(n).to.be.greaterThan(0)
      expect(telegramHtml(long.slice(0, n)).length).to.be.lessThan(4096)
      const short = Array.from({ length: 40 }, () => ev({ lines: [] }))
      expect(countForOneMessage(short)).to.equal(MAX_EVENTS_PER_MESSAGE)
    })

    it('drops what is not an event', () => {
      expect(parseAlertEvent('{oops')).to.equal(null)
      expect(parseAlertEvent('null')).to.equal(null)
      expect(
        parseAlertEvent(JSON.stringify({ ...ev(), kind: 'nope' })),
      ).to.equal(null)
      expect(parseAlertEvent(JSON.stringify(ev()))?.botId).to.equal('b1')
    })
  })

  describe('publisher', () => {
    afterEach(() => setAlertPublisher(null))

    it('does nothing unless the process attached one', () => {
      expect(alertsEnabled()).to.equal(false)
      publishAlert(ev())
    })

    it('a failing publisher never reaches the bot', async () => {
      setAlertPublisher(() => {
        throw new Error('sync')
      })
      publishAlert(ev())
      setAlertPublisher(async () => {
        throw new Error('async')
      })
      publishAlert(ev())
      await settle()
    })
  })

  describe('channel queue', () => {
    const build = (answers: SendResult[], minIntervalMs = 3000) => {
      let now = 1_000_000
      const sent: AlertEvent[][] = []
      const slept: number[] = []
      const results: (string | null)[] = []
      const q = new ChannelQueue({
        minIntervalMs,
        now: () => now,
        sleep: async (ms) => {
          slept.push(ms)
          now += ms
        },
        send: async (e) => {
          sent.push(e)
          return answers.shift() ?? { ok: true }
        },
        onResult: (r) => void results.push(r),
      })
      return { q, sent, slept, results }
    }

    it('a burst goes out as one message after the first', async () => {
      const t = build([])
      const all = [t.q.add(ev({ title: '1' }))]
      for (let i = 2; i <= 6; i++) all.push(t.q.add(ev({ title: `${i}` })))
      await Promise.all(all)
      expect(t.sent.map((s) => s.length)).to.deep.equal([1, 5])
      expect(t.slept).to.deep.equal([3000])
    })

    it('retries what can pass, waiting as long as Telegram asks', async () => {
      const t = build([
        { ok: false, reason: 'x', retryable: true },
        { ok: false, reason: 'y', retryable: true, retryAfterMs: 90_000 },
      ])
      await t.q.add(ev())
      expect(t.sent).to.have.length(3)
      expect(t.slept).to.deep.equal([RETRY_DELAYS_MS[0], 90_000])
      expect(t.results).to.deep.equal(['x', 'y', null])
    })

    it('does not retry a refusal, and the next event still goes', async () => {
      const t = build([{ ok: false, reason: 'blocked', retryable: false }])
      await t.q.add(ev())
      await t.q.add(ev())
      expect(t.sent).to.have.length(2)
      expect(t.results).to.deep.equal(['blocked', null])
    })

    it('gives up after the last retry', async () => {
      const no: SendResult = { ok: false, reason: 'down', retryable: true }
      const t = build([no, no, no, no, no])
      await t.q.add(ev())
      expect(t.sent).to.have.length(1 + RETRY_DELAYS_MS.length)
    })

    it('keeps the newest events while the channel is stuck', async () => {
      let release: (r: SendResult) => void = () => undefined
      const sent: AlertEvent[][] = []
      const q = new ChannelQueue({
        minIntervalMs: 0,
        onResult: () => undefined,
        send: (e) => {
          sent.push(e)
          return sent.length === 1
            ? new Promise((r) => (release = r))
            : Promise.resolve({ ok: true })
        },
      })
      const done = q.add(ev({ title: 'first' }))
      for (let i = 0; i < MAX_WAITING + 10; i++) {
        void q.add(ev({ title: `${i}`, lines: [] }))
      }
      release({ ok: true })
      await done
      const rest = sent.slice(1).flat()
      expect(rest).to.have.length(MAX_WAITING)
      expect(rest[0].title).to.equal('10')
    })
  })

  it('the same error is passed on once per 10 minutes; deals always', () => {
    const f = new RepeatFilter()
    const err = ev({ kind: 'botError', title: 'Bot error' })
    expect(f.isRepeat(err, 0)).to.equal(false)
    expect(f.isRepeat(err, 60_000)).to.equal(true)
    expect(f.isRepeat({ ...err, botId: 'b2' }, 60_000)).to.equal(false)
    expect(f.isRepeat(err, 600_000)).to.equal(false)
    expect(f.isRepeat(ev(), 0)).to.equal(false)
    expect(f.isRepeat(ev(), 1)).to.equal(false)
  })

  it('links only the chat that sent the code', () => {
    const msg = (text: string, id: number) => ({
      message: { text, chat: { id, first_name: 'A' } },
    })
    const updates = [
      msg('/start', 1),
      msg('/start wrong', 2),
      msg('code', 3),
      msg('/start code', 4),
    ]
    expect(chatFromUpdates(updates, 'code')).to.deep.equal({
      id: '4',
      name: 'A',
    })
    expect(chatFromUpdates(updates, '')).to.equal(null)
    expect(chatFromUpdates(updates.slice(0, 3), 'code')).to.equal(null)
  })

  describe('SMTP', () => {
    const c: SmtpConfig = {
      host: 'smtp.x',
      port: 587,
      security: 'starttls',
      user: 'me',
      password: 's3cret',
      from: 'a@b.c',
      to: 'a@b.c',
    }
    it('refuses to fall back to plain text when encryption was chosen', () => {
      expect(smtpOptions(c)).to.include({ secure: false, requireTLS: true })
      expect(smtpOptions({ ...c, security: 'tls' }).secure).to.equal(true)
    })
    it('a login refusal is final, a busy server is not; no password in either', () => {
      const a = smtpFailure({ code: 'EAUTH', message: 'bad s3cret' }, c)
      expect(a.retryable).to.equal(false)
      const b = smtpFailure({ responseCode: 421, message: 'busy s3cret' }, c)
      expect(b.retryable).to.equal(true)
      expect(a.reason + b.reason).to.not.contain('s3cret')
    })
  })

  describe('settings', () => {
    const db = notificationSettingsDb as any
    const saved = { read: db.readData, update: db.updateData }
    const post = axios.post
    let doc: any
    let posts: { url: string; body: any }[]
    let api: Record<string, any>

    beforeEach(() => {
      doc = null
      posts = []
      api = { getMe: { ok: true, result: { username: 'my_bot' } } }
      db.readData = async () => ({
        status: StatusEnum.ok,
        reason: null,
        data: { result: doc ? structuredClone(doc) : null },
      })
      db.updateData = async (q: any, u: any, _r: any, _t: any, up: any) => {
        if (!doc && !up) return { status: StatusEnum.ok }
        doc = doc ?? { userId: q.userId }
        for (const [k, v] of Object.entries(u.$set)) {
          const path = k.split('.')
          const last = path.pop() as string
          const at = path.reduce((o, p) => o[p], doc)
          at[last] = structuredClone(v)
        }
        return { status: StatusEnum.ok }
      }
      ;(axios as any).post = async (url: string, body: any) => {
        posts.push({ url, body })
        const method = url.split('/').pop() as string
        return { status: 200, data: api[method] ?? { ok: true, result: [] } }
      }
    })
    afterEach(() => {
      db.readData = saved.read
      db.updateData = saved.update
      axios.post = post
    })

    const link = async () => {
      await connectTelegram('u1', TOKEN)
      api.getUpdates = {
        ok: true,
        result: [
          {
            message: {
              text: `/start ${doc.telegram.linkCode}`,
              chat: { id: 77, username: 'me' },
            },
          },
        ],
      }
      return linkTelegramChat('u1')
    }

    it('connects Telegram: stored encrypted, never returned', async () => {
      const a = await connectTelegram('u1', TOKEN)
      expect(a.data?.telegram).to.include({
        botUsername: 'my_bot',
        connected: false,
      })
      expect(a.data?.telegram?.linkUrl).to.contain('https://t.me/my_bot?start=')
      expect(JSON.stringify(doc)).to.not.contain(TOKEN)
      const b = await link()
      expect(b.data?.telegram).to.include({ connected: true, chatName: '@me' })
      expect(b.data?.telegram?.linkUrl).to.equal(null)
      expect(b.data?.telegramEvents).to.have.members([...DEFAULT_ALERT_KINDS])
      expect(JSON.stringify(b)).to.not.contain(doc.telegram.token)
    })

    it('reconnecting keeps the events the user chose', async () => {
      await link()
      await saveAlertEvents('u1', ['botError', 'junk'], [])
      await disconnectChannel('u1', 'telegram')
      const b = await link()
      expect(b.data?.telegramEvents).to.deep.equal(['botError'])
    })

    it('a bad token is explained and nothing is stored', async () => {
      api.getMe = { ok: false, error_code: 401, description: 'Unauthorized' }
      expect((await connectTelegram('u1', 'x')).status).to.equal('NOTOK')
      const r = await connectTelegram('u1', TOKEN)
      expect(r.reason).to.contain('token')
      expect(doc).to.equal(null)
    })

    it('a network error never shows the token', async () => {
      ;(axios as any).post = async (url: string) => {
        throw Object.assign(new Error(`connect ${url}`), { code: 'ECONNRESET' })
      }
      const r = await connectTelegram('u1', TOKEN)
      expect(r.reason).to.contain('ECONNRESET')
      expect(r.reason).to.not.contain(TOKEN)
    })

    const mail = {
      host: 'smtp.x',
      port: 587,
      security: 'starttls',
      user: 'me',
      password: 's3cret',
      from: 'a@b.c',
      to: 'd@e.f',
    }

    it('email: password stored encrypted and kept when left empty', async () => {
      const a = await connectEmail('u1', mail)
      expect(a.data?.email).to.include({ hasPassword: true, host: 'smtp.x' })
      expect(JSON.stringify(doc)).to.not.contain('s3cret')
      expect(JSON.stringify(a)).to.not.contain(doc.email.password)
      const before = doc.email.password
      await connectEmail('u1', { ...mail, password: '', to: 'new@e.f' })
      expect(doc.email.password).to.equal(before)
      expect(doc.email.to).to.equal('new@e.f')
    })

    it('a saved password is never sent to another server', async () => {
      await connectEmail('u1', mail)
      const r = await connectEmail('u1', {
        ...mail,
        password: '',
        host: 'evil.example',
      })
      expect(r.status).to.equal(StatusEnum.notok)
      expect(doc.email.host).to.equal('smtp.x')
    })

    it('refuses settings that cannot work', async () => {
      for (const bad of [
        { host: '' },
        { port: 0 },
        { security: 'ssl' },
        { from: 'a@b.c, x@y.z' },
        { to: 'nobody' },
      ]) {
        const r = await connectEmail('u1', { ...mail, ...bad })
        expect(r.status, JSON.stringify(bad)).to.equal(StatusEnum.notok)
      }
    })

    it('test message: needs the channel, and stores why it failed', async () => {
      expect((await sendTest('u1', 'telegram')).status).to.equal('NOTOK')
      await link()
      expect((await sendTest('u1', 'telegram')).status).to.equal('OK')
      expect(posts.at(-1)?.body.chat_id).to.equal('77')
      api.sendMessage = { ok: false, error_code: 403, description: 'blocked' }
      const r = await sendTest('u1', 'telegram')
      expect(r.reason).to.contain('blocked')
      const s = await getNotificationSettings('u1')
      expect(s.data?.telegram?.error).to.equal(r.reason)
    })

    it('an event goes only to a ready channel that has it switched on', () => {
      const d: any = { userId: 'u1', telegramEvents: ['botError'] }
      expect(wantsEvent(d, 'telegram', 'botError')).to.equal(false)
      d.telegram = { chatId: '1' }
      expect(wantsEvent(d, 'telegram', 'botError')).to.equal(true)
      expect(wantsEvent(d, 'telegram', 'dealStarted')).to.equal(false)
      expect(wantsEvent(d, 'email', 'botError')).to.equal(false)
    })
  })
})
