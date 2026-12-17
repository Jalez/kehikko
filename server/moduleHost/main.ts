/**
 * The module host's entry: `bun server/moduleHost/main.ts`, started by the host
 * as a child of its own (`supervisor/shared.ts`), one process in the Nursery
 * under one id.
 *
 * The host talks to it over its stdin and stdout (`KEHIKOT_MODULE_HOST=stdio`):
 * lines of JSON (`wire.ts`), with no hello, since only the host holds the pipe.
 * An idle socket costs a Bun loop ~75 wakes a minute at each end; a pipe costs
 * none (measured, Bun 1.4.4; upstream: https://github.com/oven-sh/bun/issues/50825).
 * So its own lines go to stderr, the log. When its
 * stdin ends — the host is gone — it quits.
 *
 * With `KEHIKOT_MODULE_HOST_SOCKET` and `KEHIKOT_MODULE_HOST_TOKEN` it listens on
 * a socket instead (tests, diagnostics); it takes both out of `process.env` at
 * once, and no Worker inherits either (each is given its own `env`).
 *
 * The host stops it with `quit`: every Worker gracefully — `kehikot.stop`, then
 * `terminate()` after the grace, all at once — and it exits 0; the host SIGKILLs
 * its group after a deadline. SIGTERM or SIGINT does the same, as a fallback
 * only: with two or more Workers holding a PTY, Bun 1.4.4 stops delivering
 * SIGTERM at all.
 */
import { START_TOKEN_ENV } from 'kehikot-module-protocol'
import { LAUNCH_SECRET_ENV } from 'kehikot-module-protocol/serve'

import { runDir } from '../base/machineDirs.ts'
import { openModuleHost } from './supervisor.ts'
import { MODULE_HOST_ENV, watchFrom } from './wire.ts'

const socket = process.env.KEHIKOT_MODULE_HOST_SOCKET
const token = process.env.KEHIKOT_MODULE_HOST_TOKEN
const stdio = process.env[MODULE_HOST_ENV] === 'stdio'
delete process.env.KEHIKOT_MODULE_HOST_SOCKET
delete process.env.KEHIKOT_MODULE_HOST_TOKEN
delete process.env[MODULE_HOST_ENV]
/* Started as a module is (`launch.ts` `moduleEnv`), it is handed the launch secret and a start token too: it needs neither. */
delete process.env[LAUNCH_SECRET_ENV]
delete process.env[START_TOKEN_ENV]
/* Read by the allocator as this process started; a program a module starts must not inherit it (`allocatorEnv.ts`). */
delete process.env.MIMALLOC_SCAVENGER

if (!stdio && (!socket || !token)) {
  console.error(`[module host] needs ${MODULE_HOST_ENV}=stdio, or KEHIKOT_MODULE_HOST_SOCKET and KEHIKOT_MODULE_HOST_TOKEN`)
  process.exit(2)
}

const supervisor = await openModuleHost({
  ...(stdio ? { stdio: { input: process.stdin, output: process.stdout }, dir: runDir() } : { socket, token }),
  watch: watchFrom(process.env),
  quitted: () => {
    console.error('[module host] quit: every module stopped')
    process.exit(0)
  },
})
console.error(`[module host] ${stdio ? 'on its stdio' : `listening at ${socket}`}, pid ${process.pid}`)

let ending = false
async function end(signal: string): Promise<void> {
  if (ending) return
  ending = true
  console.error(`[module host] ${signal}: stopping ${supervisor.workers().filter((one) => one.alive).length} module(s)`)
  await supervisor.stopAll()
  await supervisor.close()
  process.exit(0)
}
/* A fallback only: the host asks with `quit`, and SIGKILLs the group after a deadline. */
process.on('SIGTERM', () => void end('SIGTERM'))
process.on('SIGINT', () => void end('SIGINT'))
