import { chmodSync, existsSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import type { Readable, Writable } from 'node:stream'
import { dirname, join } from 'node:path'
import { SAMPLER } from './watchdog.ts'
import { HELLO_MAX, HELLO_MS, LINE_MAX, Lines, STOP_GRACE_MS, WATCH_DEFAULTS, line, parseLine, sameToken, type Event } from './wire.ts'
import { type ModuleHostOptions, type ModuleHost, answering, readyFolder, Workers, answer } from './workers.ts'
export { type ModuleHostOptions, type ModuleHost, startProblem } from './workers.ts'

/** The connections to the socket: hello first, then requests; events to all who said hello. */
/** Where lines go: a socket, or the module host's own stdout. */
interface Out {
  write(text: string): unknown
  readonly destroyed?: boolean
  destroy(): void
}

class Connections {
  /* Those that said hello (told every event), and every connection (closed by `close`). */
  readonly clients = new Set<Out>()
  readonly all = new Set<Out>()
  readonly #token: string
  readonly #workers: () => Workers
  readonly #quit: (graceMs: number) => void

  constructor(token: string, workers: () => Workers, quit: (graceMs: number) => void) {
    this.#token = token
    this.#workers = workers
    this.#quit = quit
  }

  tell(event: Event): void {
    const said = line(event)
    for (const client of this.clients) client.write(said)
  }

  /**
   * The host's own channel: the module host's stdin and stdout, which only the process that started it
   * holds. No hello: the pipe is the proof. Its end (the host gone) is a quit.
   */
  trusted(input: Readable, output: Writable): void {
    const out: Out = { write: (text) => output.write(text), destroy: () => {} }
    this.all.add(out)
    this.clients.add(out)
    input.setEncoding('utf8')
    const lines = new Lines(LINE_MAX)
    input.on('data', (chunk: string) => {
      for (const text of lines.push(chunk) ?? []) this.#asked(out, parseLine(text))
    })
    input.once('end', () => this.#quit(STOP_GRACE_MS))
  }

  welcome(client: Socket): void {
    this.all.add(client)
    client.setEncoding('utf8')
    const lines = new Lines(HELLO_MAX)
    let hello = false
    const refuse = (why: string) => {
      client.end(line({ refused: why }))
      setTimeout(() => client.destroy(), 200).unref()
    }
    const late = setTimeout(() => refuse('no hello'), HELLO_MS)
    client.on('data', (chunk: string) => {
      const got = lines.push(chunk)
      if (got === null) return refuse('line too long')
      for (const text of got) {
        const said = parseLine(text)
        if (hello) {
          this.#asked(client, said)
          continue
        }
        clearTimeout(late)
        if (said?.op !== 'hello' || !sameToken(said.token, this.#token)) return refuse('token')
        hello = true
        lines.max = LINE_MAX
        this.clients.add(client)
        client.write(line({ hello: 'ok' }))
      }
    })
    const gone = () => {
      clearTimeout(late)
      this.clients.delete(client)
      this.all.delete(client)
    }
    client.on('close', gone)
    client.on('error', gone)
  }

  #asked(client: Out, said: Record<string, unknown> | null): void {
    if (!said) {
      client.write(line({ answer: -1, ok: false, why: 'not JSON' }))
      return
    }
    void answer(this.#workers(), said, this.#quit).then((answered) => {
      if (!client.destroyed) client.write(line(answered))
    })
  }

  closeAll(): void {
    for (const client of this.all) client.destroy()
    this.clients.clear()
    this.all.clear()
  }
}

export async function openModuleHost(options: ModuleHostOptions): Promise<ModuleHost> {
  const path = options.socket ?? null
  const folder = path ? dirname(path) : options.dir
  if (!folder || (path && !options.token) || (!path && !options.stdio)) throw new Error('A module host needs its stdio, or a socket and a token, and a folder.')
  readyFolder(folder)
  if (path && existsSync(path)) {
    if (await answering(path)) throw new Error(`Another module host already listens at ${path}.`)
    unlinkSync(path)
  }
  let quitting: Promise<void> | null = null
  const quit = (graceMs: number) => {
    quitting ??= (async () => {
      await host.stopAll(graceMs)
      await host.close()
      options.quitted?.()
    })()
  }
  const connections: Connections = new Connections(options.token ?? '', () => workers, quit)
  /* In the folder only this user may enter. */
  const sampler = join(folder, `module-host-sampler-${process.pid}.js`)
  writeFileSync(sampler, SAMPLER, { mode: 0o600 })
  const workers = new Workers(options.now ?? (() => new Date()), (event) => connections.tell(event), sampler, { ...WATCH_DEFAULTS, ...options.watch }, options.cpuMs)
  const server: Server | null = path ? createServer((client) => connections.welcome(client)) : null
  if (server && path) {
    await new Promise<void>((done, fail) => {
      server.once('error', fail)
      server.listen(path, () => {
        server.off('error', fail)
        done()
      })
    })
    chmodSync(path, 0o600)
  }
  if (options.stdio) connections.trusted(options.stdio.input, options.stdio.output)

  const host: ModuleHost = {
    socket: path,
    workers: () => workers.states(),
    async stopAll(graceMs = STOP_GRACE_MS) {
      await Promise.all([...workers.held.keys()].map((id) => workers.stop(id, graceMs)))
    },
    async close() {
      workers.close()
      try {
        unlinkSync(sampler)
      } catch {
        /* Already gone. */
      }
      connections.closeAll()
      if (!server || !path) return
      await new Promise<void>((done) => server.close(() => done()))
      try {
        unlinkSync(path)
      } catch {
        /* Already gone. */
      }
    },
  }
  return host
}
