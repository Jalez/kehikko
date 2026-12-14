/**
 * The module host's entry: `bun server/moduleHost/main.ts`, started by the host
 * as an ordinary child (`launch.ts` `start()`), so it is one process in the
 * Nursery under one id.
 *
 * It is told where to listen and the token to ask for in its environment,
 * `KEHIKOT_MODULE_HOST_SOCKET` and `KEHIKOT_MODULE_HOST_TOKEN`, and takes both out
 * of `process.env` at once: the token is derived from the launch secret
 * (`moduleHostToken`), never the secret itself, and no Worker inherits either
 * (each is given its own `env`).
 *
 * The host stops it with `quit` over the socket: every Worker gracefully —
 * `kehikot.stop`, then `terminate()` after the grace, all at once — then the
 * socket is removed and it exits 0; the host SIGKILLs its group after a
 * deadline. SIGTERM or SIGINT does the same, as a fallback only: with two or
 * more Workers holding a PTY, Bun 1.4.4 stops delivering SIGTERM at all.
 */
import { START_TOKEN_ENV } from 'kehikot-module-protocol'
import { LAUNCH_SECRET_ENV } from 'kehikot-module-protocol/serve'

import { openModuleHost } from './supervisor.ts'
import { watchFrom } from './wire.ts'

const socket = process.env.KEHIKOT_MODULE_HOST_SOCKET
const token = process.env.KEHIKOT_MODULE_HOST_TOKEN
delete process.env.KEHIKOT_MODULE_HOST_SOCKET
delete process.env.KEHIKOT_MODULE_HOST_TOKEN
/* Started as a module is (`launch.ts` `moduleEnv`), it is handed the launch secret and a start token too: it needs neither. */
delete process.env[LAUNCH_SECRET_ENV]
delete process.env[START_TOKEN_ENV]

if (!socket || !token) {
  console.error('[module host] needs KEHIKOT_MODULE_HOST_SOCKET and KEHIKOT_MODULE_HOST_TOKEN')
  process.exit(2)
}

/* `quit` over the socket is how the host stops it: with Workers holding a PTY, Bun 1.4.4 may never deliver SIGTERM. */
const supervisor = await openModuleHost({
  socket,
  token,
  watch: watchFrom(process.env),
  quitted: () => {
    console.log('[module host] quit: every module stopped')
    process.exit(0)
  },
})
console.log(`[module host] listening at ${socket}, pid ${process.pid}`)

let ending = false
async function end(signal: string): Promise<void> {
  if (ending) return
  ending = true
  console.log(`[module host] ${signal}: stopping ${supervisor.workers().filter((one) => one.alive).length} module(s)`)
  await supervisor.stopAll()
  await supervisor.close()
  process.exit(0)
}
/* A fallback only: the host asks with `quit`, and SIGKILLs the group after a deadline. */
process.on('SIGTERM', () => void end('SIGTERM'))
process.on('SIGINT', () => void end('SIGINT'))
