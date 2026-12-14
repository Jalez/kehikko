import { connect, type Socket } from 'node:net'

import { LINE_MAX, Lines, line, parseLine, type Event, type StartModule, type Stopped, type WorkerState } from './wire.ts'

/**
 * The host's side of the module host's control socket (`wire.ts`). Its caller
 * is `server/supervisor/shared.ts`, behind `KEHIKOT_SHARED_RUNTIME`.
 *
 *     const client = await connectModuleHost(moduleHostSocket(port), moduleHostToken(secret))
 *     client.on((event) => …)                       // listening, leaving, exit
 *     await client.start({ id, entry, dir, port, env, log })
 *     await client.stop(id)                          // kehikot.stop, terminate() after the grace
 *     await client.status()
 *     client.close()
 */

/** The supervisor said no: a wrong request, an id it did not start, or a wrong token. */
export class ModuleHostRefused extends Error {}

export interface ModuleHostClient {
  start(module: StartModule): Promise<WorkerState>
  stop(id: string, graceMs?: number): Promise<Stopped>
  status(): Promise<WorkerState[]>
  /** The module host stops every Worker within `graceMs`, removes its socket and exits. Answered before it starts. */
  quit(graceMs?: number): Promise<void>
  /** Every event, until the returned function is called. */
  on(listener: (event: Event) => void): () => void
  /** Called once when the connection ends, whoever ended it. */
  closed: Promise<void>
  close(): void
}

export async function connectModuleHost(path: string, token: string, timeoutMs = 3000): Promise<ModuleHostClient> {
  const socket: Socket = connect(path)
  socket.setEncoding('utf8')
  const lines = new Lines(LINE_MAX)
  const listeners = new Set<(event: Event) => void>()
  const waiting = new Map<number, { done: (value: Record<string, unknown>) => void; fail: (error: Error) => void }>()
  let asks = 0
  let ended: Error | null = null

  let greeted: (error: Error | null) => void = () => {}
  const greeting = new Promise<void>((done, fail) => (greeted = (error) => (error ? fail(error) : done())))
  const timer = setTimeout(() => greeted(new Error(`The supervisor at ${path} did not answer within ${timeoutMs} ms.`)), timeoutMs)

  socket.on('connect', () => socket.write(line({ op: 'hello', token })))
  socket.on('data', (chunk: string) => {
    const got = lines.push(chunk)
    if (got === null) return socket.destroy(new Error('The supervisor sent a line too long.'))
    for (const text of got) {
      const said = parseLine(text)
      if (!said) continue
      if ('hello' in said) greeted(null)
      else if ('refused' in said) greeted(new ModuleHostRefused(`The supervisor refused this connection: ${String(said.refused)}.`))
      else if (typeof said.answer === 'number') {
        const one = waiting.get(said.answer)
        waiting.delete(said.answer)
        if (!one) continue
        if (said.ok === true) one.done(said)
        else one.fail(new ModuleHostRefused(String(said.why ?? 'refused')))
      } else if (typeof said.event === 'string') {
        for (const listener of listeners) listener(said as unknown as Event)
      }
    }
  })
  const closed = new Promise<void>((done) => {
    socket.on('close', () => {
      ended ??= new Error('The connection to the supervisor ended.')
      greeted(ended)
      for (const one of waiting.values()) one.fail(ended)
      waiting.clear()
      done()
    })
  })
  socket.on('error', (error) => {
    ended = error
  })

  try {
    await greeting
  } finally {
    clearTimeout(timer)
  }

  const ask = (request: Record<string, unknown>) =>
    new Promise<Record<string, unknown>>((done, fail) => {
      if (ended || socket.destroyed) return fail(ended ?? new Error('The connection to the supervisor ended.'))
      asks += 1
      waiting.set(asks, { done, fail })
      socket.write(line({ ...request, ask: asks }))
    })

  return {
    async start(module) {
      return (await ask({ op: 'start', ...module })).worker as WorkerState
    },
    async stop(id, graceMs) {
      const said = await ask({ op: 'stop', id, ...(graceMs === undefined ? {} : { graceMs }) })
      return { stopped: said.stopped === true, terminated: said.terminated === true, exitCode: (said.exitCode as number | null) ?? null }
    },
    async status() {
      return (await ask({ op: 'status' })).workers as WorkerState[]
    },
    async quit(graceMs) {
      await ask({ op: 'quit', ...(graceMs === undefined ? {} : { graceMs }) })
    },
    on(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    closed,
    close() {
      socket.end()
    },
  }
}
