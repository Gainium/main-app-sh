/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS on purpose: it hooks Module._load */
/**
 * Loaded by mocha (.mocharc.json). When no Redis is listening, tests get a
 * client that never becomes ready, which `RedisWrapper` treats as "Redis
 * unavailable". Without this the first caller waits on the reconnect ladder
 * (3 s x 1000) and the whole run stalls. CI, where Redis may be provided, and
 * any machine with Redis up are unaffected.
 */
const { spawnSync } = require('child_process')
const Module = require('module')

const host = process.env.REDIS_HOST || 'localhost'
const port = +(process.env.REDIS_PORT || 6379)
const probe = `const s=require('net').connect(${port},${JSON.stringify(host)});s.setTimeout(1000);s.on('connect',()=>process.exit(0));s.on('timeout',()=>process.exit(1));s.on('error',()=>process.exit(1))`

if (!process.env.CI && spawnSync(process.execPath, ['-e', probe]).status !== 0) {
  console.warn(`[tests] no Redis at ${host}:${port}: using an offline client`)
  const offline = () => {
    const client = {
      isReady: false,
      isOpen: false,
      on: () => client,
      once: () => client,
      off: () => client,
      removeListener: () => client,
      connect: async () => client,
      quit: async () => undefined,
      disconnect: async () => undefined,
      duplicate: () => offline(),
    }
    return client
  }
  const load = Module._load
  Module._load = function (request, ...rest) {
    const loaded = load.call(this, request, ...rest)
    return request === 'redis' ? { ...loaded, createClient: offline } : loaded
  }
}
