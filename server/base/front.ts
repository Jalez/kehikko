import type { FrontDeps } from './callers.ts'

/**
 * The desktop shell's front (Jalez/kehikko-desktop, `front.rs`): when the shell holds this host's public port
 * itself and passes each connection on to the port this host listens on, a restart of the host no longer closes
 * the public port. Agent sessions keep their doors through it: a connection that arrives while no host answers is
 * held by the shell until one does.
 *
 * Process plumbing between the shell and this host, so the `KEHIKKO_` names (see CLAUDE.md):
 *
 *  - `KEHIKKO_LISTEN_PORT`: the loopback port this host listens on. `PORT` stays the public port, the one every
 *    address this host gives out, every origin and every Host header names.
 *  - `KEHIKKO_FRONT_RECORDS`: the shell's Unix socket that answers which caller's port is behind one of its
 *    connections to this host (`callers.ts`). Asked `<port>\n`, it answers `<caller port>\n`, or `-\n` for a
 *    connection it holds no record of.
 *
 * What the front changes for a decision: nothing. Every page-only rule reads headers (`guard.ts`, `fromThePage`),
 * which the front passes on byte for byte. Who a caller is by its process (`PeerLookup`) is read THROUGH the
 * shell's record, and a connection from the shell with no record is unknown — never the shell, which is Kehikot.
 */

export const LISTEN_PORT_VAR = 'KEHIKKO_LISTEN_PORT'
export const FRONT_RECORDS_VAR = 'KEHIKKO_FRONT_RECORDS'

/** How long the shell is given to answer for one connection; past it the caller is unknown. */
export const FRONT_ASK_MS = 500

export interface Front {
  /** The port to listen on: the shell's private one behind a front, else the public `PORT`. */
  listen: number
  /** What the caller lookup asks the shell; null with no front. */
  deps: FrontDeps | null
}

const portOf = (raw: string | undefined): number | null => {
  const n = Number(raw)
  return Number.isInteger(n) && n >= 1024 && n <= 65535 ? n : null
}

/** The front this host runs behind, from its environment. Both variables, a port that is not the public one, or no front at all. */
export function frontOf(env: Record<string, string | undefined>, port: number, ask: (path: string, port: number) => Promise<number | null> = askShell): Front {
  const listen = portOf(env[LISTEN_PORT_VAR])
  const records = env[FRONT_RECORDS_VAR]?.trim()
  if (listen === null || listen === port || !records) return { listen: port, deps: null }
  return {
    listen,
    deps: {
      port,
      /* The shell started this host: it is the parent, for as long as this process lives. */
      pid: () => process.ppid,
      client: (peer) => ask(records, peer),
    },
  }
}

/** The shell's answer for one of its connections, read as the shell writes it: a port, or null for none or no answer. */
export function readAnswer(text: string): number | null {
  const line = text.split('\n')[0]?.trim() ?? ''
  const n = Number(line)
  return /^\d+$/.test(line) && Number.isInteger(n) && n > 0 && n <= 65535 ? n : null
}

/** Ask the shell's socket once: `<port>\n` → `<caller port>\n`. Any failure, or no answer in `FRONT_ASK_MS`, is null. */
export function askShell(path: string, port: number): Promise<number | null> {
  return new Promise((resolve) => {
    let said = ''
    let done = false
    const end = (value: number | null) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => end(null), FRONT_ASK_MS)
    Bun.connect({
      unix: path,
      socket: {
        open(socket) {
          socket.write(`${port}\n`)
        },
        data(socket, chunk) {
          said += chunk.toString()
          if (said.includes('\n')) {
            end(readAnswer(said))
            socket.end()
          }
        },
        close() {
          end(said.includes('\n') ? readAnswer(said) : null)
        },
        error() {
          end(null)
        },
      },
    }).catch(() => end(null))
  })
}
