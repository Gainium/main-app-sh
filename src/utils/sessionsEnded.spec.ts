import { describe, it, afterEach } from 'mocha'
import { expect } from 'chai'
import sinon from 'sinon'
import http from 'http'
import type { AddressInfo } from 'net'
import { Server } from 'socket.io'
import { io, type Socket } from 'socket.io-client'
import RedisClient from '../db/redis'
import { userDb } from '../db/dbInit'
import { StatusEnum } from '../../types'
import logger from './logger'
import {
  closeLiveConnections,
  publishSessionsEnded,
  sessionsEndedEvent,
} from './sessionsEnded'

/** Spec 519: ending sessions closes the connections that are already open. */

const USER = '507f1f77bcf86cd799439011'
const OTHER = '507f1f77bcf86cd799439012'

const until = async (cond: () => boolean, ms = 5000) => {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 10))
  }
}

describe('sessions ended (spec 519)', () => {
  afterEach(() => sinon.restore())

  describe('publish (§4.1)', () => {
    it('sends the event on the live update channel of the user', async () => {
      const publish = sinon.stub().resolves(1)
      sinon.stub(RedisClient, 'getInstance').resolves({ publish } as never)
      expect(await publishSessionsEnded(USER)).to.equal(true)
      expect(publish.args).to.deep.equal([
        [`liveupdate${USER}`, JSON.stringify({ event: sessionsEndedEvent })],
      ])
    })

    it('answers false when Redis fails, is not ready or hangs, and never throws', async () => {
      sinon.stub(logger, 'warn')
      const get = sinon.stub(RedisClient, 'getInstance')
      get.rejects(new Error('down'))
      expect(await publishSessionsEnded(USER)).to.equal(false)
      get.resolves({ publish: async () => undefined } as never)
      expect(await publishSessionsEnded(USER)).to.equal(false)
      get.returns(new Promise(() => undefined) as never)
      const start = Date.now()
      expect(await publishSessionsEnded(USER, 50)).to.equal(false)
      expect(Date.now() - start).to.be.lessThan(1000)
    })
  })

  describe('stream server (§4.2)', () => {
    let server: Server
    let web: http.Server
    let clients: Socket[] = []
    const ended = new Set<string>()

    afterEach(async () => {
      clients.forEach((c) => c.close())
      clients = []
      ended.clear()
      await new Promise<void>((r) => server.close(() => r()))
    })

    // Same handshake as the stream: a client says who it is after connecting
    // and joins the room named by its user id.
    const start = async () => {
      web = http.createServer()
      server = new Server(web)
      server.on('connection', (s) =>
        s.on('user connect', ({ id, session }) => {
          if (ended.has(session)) s.emit('refused')
          else s.join(id)
        }),
      )
      await new Promise<void>((r) => web.listen(0, '127.0.0.1', r))
    }
    const client = async (id: string, session: string) => {
      const socket = io(
        `http://127.0.0.1:${(web.address() as AddressInfo).port}`,
        { transports: ['websocket'], forceNew: true, reconnectionDelay: 50 },
      )
      clients.push(socket)
      const seen = { got: [] as unknown[], drops: 0, refused: 0 }
      socket.on('connect', () => socket.emit('user connect', { id, session }))
      socket.on('disconnect', () => seen.drops++)
      socket.on('refused', () => seen.refused++)
      socket.onAny((event) => event !== 'refused' && seen.got.push(event))
      const size = () => server.sockets.adapter.rooms.get(id)?.size ?? 0
      const before = size()
      await until(() => size() === before + 1)
      return seen
    }

    it('drops the user, lets a kept session back in and leaves other users alone', async () => {
      await start()
      const kept = await client(USER, 'kept')
      const gone = await client(USER, 'gone')
      const other = await client(OTHER, 'other')
      ended.add('gone')

      closeLiveConnections(server, USER)

      await until(() => kept.drops === 1 && gone.drops === 1)
      await until(() => gone.refused === 1)
      await until(() => server.sockets.adapter.rooms.get(USER)?.size === 1)
      server.to(USER).emit('data update', {})
      server.to(OTHER).emit('data update', {})
      await until(() => kept.got.length === 1 && other.got.length === 1)
      expect(gone.got).to.deep.equal([])
      expect(other.drops).to.equal(0)
    })

    it('does nothing for a user with no open connection', async () => {
      await start()
      expect(() => closeLiveConnections(server, USER)).to.not.throw()
    })
  })

  describe('command line reset (§4.3)', () => {
    it('removes sessions and API keys in one write, and says what it did', async () => {
      const argv = process.argv
      process.argv = [
        'node',
        'resetPassword',
        'Admin@Example.com',
        'NewPass123',
      ]
      try {
        sinon.stub(userDb, 'readData').resolves({
          status: StatusEnum.ok,
          reason: null,
          data: { result: { _id: USER } },
        } as never)
        const update = sinon.stub(userDb, 'updateData').resolves({
          status: StatusEnum.ok,
          reason: null,
          data: null,
        } as never)
        const publish = sinon.stub().resolves(1)
        sinon.stub(RedisClient, 'getInstance').resolves({ publish } as never)
        const info = sinon.stub(logger, 'info')
        const exit = sinon.stub(process, 'exit')
        await import('../cli/resetPassword')
        await until(() => exit.called)

        expect(exit.firstCall.args).to.deep.equal([0])
        expect(update.callCount).to.equal(1)
        const write = update.firstCall.args[1] as {
          $inc: unknown
          $set: Record<string, unknown>
        }
        expect(write.$inc).to.deep.equal({ tokenVersion: 1 })
        expect(write.$set.tokens).to.deep.equal([])
        expect(write.$set.apiKeys).to.deep.equal([])
        expect(publish.callCount).to.equal(1)
        const said = info.args.map((a) => a.join(' ')).join('\n')
        expect(said).to.contain('All API keys of this user have been removed')
        expect(said).to.contain('Webhook addresses were NOT changed')
      } finally {
        process.argv = argv
      }
    })
  })
})
