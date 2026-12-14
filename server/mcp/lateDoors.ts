import type { Database } from 'bun:sqlite'

import { PLACE_PARAM, PLACE_TOKEN } from 'kehikot-module-protocol'

import { relayedTool, type LateTool } from './relayedTool.ts'

/**
 * A module's door that reached the agent after its conversation started (Jalez/kehikko#773, "the agent door appears
 * only after a restart").
 *
 * ## Why it did not appear
 *
 * A module's tools reach an agent as an MCP server of their own, written to the agent's configuration with `claude
 * mcp add` (`register.ts`, `agentSync.ts`). A running Claude Code session reads its servers when it starts and never
 * again: a module installed, or first connected, after that is not in it until the conversation restarts. What does
 * reach a running session is a change to the tool list of a server it HAS (`notifications/tools/list_changed`,
 * `toolListChanged.ts`), and every session has this host's own door.
 *
 * ## So this host's door carries them
 *
 * For a session that began before a module's door was connected (`agent_made.at` after `door_sessions.made`), the
 * door lists that module's tools beside its own as `<server>__<tool>` (`try__read_try`), and relays a call to the
 * module's own door unchanged. The list moves when such a door is connected, so the session is told
 * (`list_changed`) and asks again; a session started after it has the module's own server and is given no relay.
 * Every rule stays the module's: the relay forwards the call as the agent would have made it, and answers with
 * what the module answered.
 *
 * ## What it never widens
 *
 *  - **Who calls.** A relayed call goes to the module's door with the calling session's own place token
 *    (`?kehikot-place=`, `PLACE_PARAM`), the one a direct call from that session carries; a session with none is
 *    relayed with none, as its direct call would be. Nothing of the host's own is added.
 *  - **What the module allows.** The call is forwarded unchanged and answered with the module's answer: its grants,
 *    refusals and checks are its own. Only tools the module's own `tools/list` names are relayed, and a conversation
 *    that only reads gets only the ones it marks `readOnlyHint`. A person's press is never a tool, so it is never here.
 *  - **The host's own names.** A relayed tool is `<server>__<tool>`; a name that is one of this door's tools, or that
 *    two doors would both make, or longer than a tool name may be, is left out rather than cut or overridden. The
 *    host's own tools are always answered by the host.
 *  - **Time.** Nothing here runs on a timer or polls: the doors are read again when a session calls or opens its stream.
 *
 * ## Never waited on (Jalez/kehikko#784)
 *
 * `tools/list` and every call answer from what is held, at once: the host's own tools never wait on a module. A
 * session's call or stream only starts a read in the background (`kick`, one at a time); the doors are asked side by
 * side, each for at most `LIST_WAIT_MS`, and one that is slow or down is left out until it answers. A door that
 * answered is not asked again until Kehikot connects it anew; one that did not is asked again no sooner than
 * `RETRY_MS` after, at the next call. When the read moves what a session would be listed, that session is told on
 * its open stream (`onMoved`), and it lists again.
 */

export type { LateTool } from './relayedTool.ts'

interface Door {
  module: string
  /** The server name the agent's configuration gives it (`try`). */
  name: string
  url: string
  title: string
  /** When Kehikot connected it (ms). */
  at: number
  tools: LateTool[]
  /** Whether it answered its list at this url and connection; if not, when it was last asked (ms). */
  answered: boolean
  asked: number
}

/** The separator between a door's name and its tool's: the host's own tools never have it. */
export const LATE_SEP = '__'

/** This host's own module id (`HOST_ID` in projects/kehikot.ts, spelled here: importing it from there makes a cycle). */
const HOST_ID = 'kehikko'

/** How long a relayed call waits for the module, in ms. */
const WAIT_MS = 30_000
/** How long a background read of a door's tools waits for it, in ms: never anyone's wait. */
export const LIST_WAIT_MS = 5_000
/** How soon a door that did not answer its list is asked again, at the next call, in ms. */
export const RETRY_MS = 60_000

type Fetch = (url: string, init: RequestInit) => Promise<Response>

async function rpc(fetcher: Fetch, url: string, method: string, params: Record<string, unknown>, waitMs = WAIT_MS): Promise<unknown> {
  const response = await fetcher(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(waitMs),
  })
  const text = await response.text()
  /* A door may answer as an event stream: its last data line is the answer. */
  const json = text.trimStart().startsWith('{') ? text : (text.split('\n').filter((line) => line.startsWith('data:')).at(-1)?.slice(5) ?? '')
  const body = JSON.parse(json) as { result?: unknown; error?: { message?: string } }
  if (body.error) throw new Error(body.error.message ?? 'the module refused')
  return body.result
}

export class LateDoors {
  #doors = new Map<string, Door>()
  #reading: Promise<boolean> | null = null
  /** Told the connection times (ms) of the doors whose tools moved, after a background read (`kick`). */
  onMoved: ((at: readonly number[]) => void) | null = null

  constructor(
    private readonly db: Database,
    private readonly fetcher: Fetch = (url, init) => fetch(url, init),
    private readonly now: () => number = () => Date.now(),
  ) {}

  /**
   * Start reading the doors again in the background, unless a read is under way; never waited on by a list or a call
   * (#784). What it moves is told through `onMoved`.
   */
  kick(): void {
    if (this.#reading) return
    this.#reading = this.refresh().catch(() => false).finally(() => (this.#reading = null))
  }

  /**
   * Read again which doors Kehikot connected, and the tools of each that is new, moved, or due to be asked again —
   * side by side, each for at most `LIST_WAIT_MS`. A door that does not answer keeps the tools it last listed, or has
   * none yet. Resolves whether anything moved; each move is told through `onMoved` as the door lands.
   */
  async refresh(): Promise<boolean> {
    const rows = this.db.query<{ module: string; name: string; url: string; title: string; at: number }, []>('select module, name, url, title, at from agent_made').all()
    const movedAt: number[] = []
    const seen = new Set(rows.map((row) => row.module))
    const now = this.now()
    await Promise.all(
      rows.map(async (row) => {
        const had = this.#doors.get(row.module)
        const same = had !== undefined && had.url === row.url && had.at === row.at
        if (same && (had.answered || now - had.asked < RETRY_MS)) return
        let tools = had?.url === row.url ? had.tools : []
        let answered = false
        try {
          const listed = (await rpc(this.fetcher, row.url, 'tools/list', {}, LIST_WAIT_MS)) as { tools?: LateTool[] } | null
          /* Each in the shape the protocol takes, or left out: one odd tool must never fail a session's list (#801). */
          tools = (Array.isArray(listed?.tools) ? listed.tools : []).flatMap((one) => relayedTool(one) ?? []).slice(0, 64)
          answered = true
        } catch {
          /* Not answering now: what it last listed, if anything, and asked again no sooner than `RETRY_MS`. */
        }
        this.#doors.set(row.module, { ...row, tools, answered, asked: now })
        /* Told as each door lands: a quick door's tools are not held back by a slow one's. */
        if (!same || JSON.stringify(had.tools) !== JSON.stringify(tools)) {
          movedAt.push(row.at)
          this.onMoved?.([row.at])
        }
      }),
    )
    const gone: number[] = []
    for (const [module, door] of [...this.#doors]) {
      if (!seen.has(module)) {
        this.#doors.delete(module)
        gone.push(door.at)
      }
    }
    if (gone.length) this.onMoved?.(gone)
    return movedAt.length + gone.length > 0
  }

  /** The sessions holding a stream whose relayed tools a move of doors connected at `at` touches: made before one. */
  touched(at: readonly number[], session: string): boolean {
    const made = this.db.query<{ made: number }, [string]>('select made from door_sessions where id = ?').get(session)?.made
    return made !== undefined && at.some((one) => one > made)
  }

  /** The doors a session does not have of its own: connected after it started. None for a session this host does not hold. */
  #lateFor(session: string | null | undefined): Door[] {
    if (!session) return []
    const made = this.db.query<{ made: number }, [string]>('select made from door_sessions where id = ?').get(session)?.made
    if (made === undefined) return []
    /* This host's own door is never relayed through itself: every session has its tools already (#801). */
    return [...this.#doors.values()].filter((door) => door.at > made && door.module !== HOST_ID).sort((a, b) => a.name.localeCompare(b.name))
  }

  /**
   * Every relayed tool of a session by its name: never one of the host's own (`reserved`), never a name two doors
   * would both make (both left out), never one longer than a tool name may be; the door and tool each stands for.
   */
  #relayed(session: string | null | undefined, readsOnly: boolean, reserved: ReadonlySet<string>): Map<string, { door: Door; tool: LateTool }> {
    const out = new Map<string, { door: Door; tool: LateTool }>()
    const clashed = new Set<string>()
    for (const door of this.#lateFor(session)) {
      if (door.name.includes(LATE_SEP)) continue
      for (const tool of door.tools) {
        if (readsOnly && tool.annotations?.readOnlyHint !== true) continue
        if (tool.name.includes(LATE_SEP)) continue
        const name = `${door.name}${LATE_SEP}${tool.name}`
        if (name.length > 64 || reserved.has(name)) continue
        if (out.has(name)) {
          out.delete(name)
          clashed.add(name)
        } else if (!clashed.has(name)) out.set(name, { door, tool })
      }
    }
    return out
  }

  /** The relayed tools a session is listed. `readsOnly`: only those the module marks as only reading. */
  toolsFor(session: string | null | undefined, readsOnly: boolean, reserved: ReadonlySet<string> = new Set()): LateTool[] {
    return [...this.#relayed(session, readsOnly, reserved).entries()].map(([name, { door, tool }]) => ({
      ...tool,
      name,
      description: `${tool.description ?? ''} (Through Kehikot: ${door.title || door.name}'s own door was connected after this conversation started, so its tools are here until the conversation restarts and has them itself.)`.trim(),
    }))
  }

  /** The module door and tool a relayed name stands for in this session, or null. A host tool's name is never one. */
  find(session: string | null | undefined, name: string, readsOnly: boolean, reserved: ReadonlySet<string> = new Set()): { door: Door; tool: string } | null {
    const found = this.#relayed(session, readsOnly, reserved).get(name)
    return found ? { door: found.door, tool: found.tool.name } : null
  }

  /**
   * A relayed call: forwarded to the module's door as it was made, with the calling session's own place token (the
   * one its direct call carries) and nothing else; answered with what the module answered.
   */
  async call(found: { door: Door; tool: string }, args: Record<string, unknown>, placeToken: string | null = null): Promise<unknown> {
    const at = new URL(found.door.url)
    at.searchParams.delete(PLACE_PARAM)
    if (placeToken && PLACE_TOKEN.test(placeToken)) at.searchParams.set(PLACE_PARAM, placeToken)
    return rpc(this.fetcher, at.href, 'tools/call', { name: found.tool, arguments: args })
  }
}
