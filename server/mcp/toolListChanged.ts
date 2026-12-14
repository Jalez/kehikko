import { createHash } from 'node:crypto'
import type { Database } from 'bun:sqlite'

/**
 * A client is told when this door's tool list is no longer the one it holds (#630), the way the MCP
 * specification says (2025-06-18, "Lists", `notifications/tools/list_changed`): the door declares
 * `tools: { listChanged: true }` at `initialize`, and sends the notification when the list changed.
 * The client then asks `tools/list` again; Claude Code does so ("Dynamic tool updates" in its MCP
 * docs), as does every client built on the MCP SDK that handles the notification.
 *
 * ## What "changed" is, for one connection
 *
 * The list an MCP session was last given, by its revision (`revisionOf`), is kept with the session
 * in `frame.sqlite` (`door_sessions.listed`, written only when it moves). A connection holds a stale
 * list when the list this door would give it NOW has another revision: this host was updated and
 * restarted under it (a new build, new descriptions and rules), or what it may call changed (a
 * conversation that only reads, protocol 2.126.0, and then no longer does).
 *
 * ## How it is told — pushed, never polled
 *
 *  - **On the stream the client holds open** (`GET /mcp`, the specification's "Listening for
 *    Messages from the Server"): when it opens — which, after this host restarts, is the client
 *    opening it again against the new process — a stale connection is told at once.
 *  - **Beside the answer to its next request**: a client whose list moved while its stream stayed
 *    open (a conversation that only read and now may act), or whose stream is not open (it stopped
 *    reopening it, or never opened one), is told in the same answer, which is then a
 *    `text/event-stream` holding the notification and then the answer (the specification: "The
 *    server MAY send JSON-RPC requests and notifications before sending the JSON-RPC response").
 *
 * Nothing here judges a call: every call is judged by this host's rules as they are now, whatever
 * list the client holds. This only keeps the descriptions an agent reads in step with those rules.
 */

/** The notification, as the specification spells it. */
export const LIST_CHANGED = { jsonrpc: '2.0', method: 'notifications/tools/list_changed' } as const

/** A tool list's revision: what it says, names, descriptions and schemas, in a short hash. Pure. */
export function revisionOf(tools: readonly unknown[]): string {
  return createHash('sha256').update(JSON.stringify(tools)).digest('base64url').slice(0, 22)
}

/** The revision a session was last given (`tools/list`), or null: none yet, or a session this host does not hold. */
export function listedOf(db: Database, session: string | null | undefined): string | null {
  if (!session) return null
  return db.query<{ listed: string | null }, [string]>('select listed from door_sessions where id = ?').get(session)?.listed ?? null
}

/** A session was given the list at `revision`. No change, no write. */
export function keepListed(db: Database, session: string | null | undefined, revision: string): void {
  if (!session) return
  db.query('update door_sessions set listed = ? where id = ? and listed is not ?').run(revision, session, revision)
}

/** When this process started (ms). */
export const STARTED = Date.now()

/**
 * Whether a session holds a list other than the one at `now`: it was given one, and not this one; or it was made
 * before this process started and no list it was given is on record. The second is a session opened before the
 * revision was kept (`listed` came with #630) or under an earlier process that never recorded one: what it holds is
 * unknown, so it is told once, reads the list again, and is on record from then on. A session made in this process
 * that has not listed yet is not told: it is about to read the list (no spurious notice on every new connection).
 */
export function holdsStale(db: Database, session: string | null | undefined, now: string, started = STARTED): boolean {
  if (!session) return false
  const row = db.query<{ listed: string | null; made: number }, [string]>('select listed, made from door_sessions where id = ?').get(session)
  if (!row) return false
  return row.listed === null ? row.made < started : row.listed !== now
}

/** One `text/event-stream` event carrying a JSON-RPC message. */
export const eventOf = (message: unknown): string => `event: message\ndata: ${JSON.stringify(message)}\n\n`

/**
 * The streams clients hold open at `GET /mcp`, one or more per MCP session, in memory only: a stream
 * is a socket, and a restarted host has none until the clients open them again.
 */
export class ToolStreams {
  readonly #open = new Map<string, Set<ReadableStreamDefaultController<Uint8Array>>>()
  readonly #encoder = new TextEncoder()

  /** A stream for `session`, told at once when its list is stale. */
  open(session: string, stale: boolean): Response {
    let mine: ReadableStreamDefaultController<Uint8Array> | null = null
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        mine = controller
        const held = this.#open.get(session) ?? new Set()
        held.add(controller)
        this.#open.set(session, held)
        /* A comment first, so the answer's headers go now: a client waits for them before it holds the stream as
           open, and one whose first wait is cut short (a restart) never opens it again (the MCP SDK's client). */
        controller.enqueue(this.#encoder.encode(': open\n\n'))
        if (stale) controller.enqueue(this.#encoder.encode(eventOf(LIST_CHANGED)))
      },
      cancel: () => {
        if (mine) this.#drop(session, mine)
      },
    })
    return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' } })
  }

  /** Tell every open stream whose session `which` names that its list changed (a late door's tools moved, #784). */
  tell(which: (session: string) => boolean): void {
    const said = this.#encoder.encode(eventOf(LIST_CHANGED))
    for (const [session, held] of this.#open) {
      if (!which(session)) continue
      for (const controller of held) {
        try {
          controller.enqueue(said)
        } catch {
          this.#drop(session, controller)
        }
      }
    }
  }

  /** How many streams are open. */
  get size(): number {
    let n = 0
    for (const held of this.#open.values()) n += held.size
    return n
  }

  #drop(session: string, controller: ReadableStreamDefaultController<Uint8Array>): void {
    const held = this.#open.get(session)
    if (!held) return
    held.delete(controller)
    if (!held.size) this.#open.delete(session)
  }
}
