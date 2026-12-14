import { readFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Whether the agent has been told about a module's MCP door.
 *
 * ## The gap this closes
 *
 * A module may serve an MCP door and say so in its manifest. That says nothing
 * about whether the AGENT knows the door exists — those are two different
 * programs with two different configurations, and nothing has ever connected
 * them. So a person could have five modules on a canvas, every one of them
 * offering tools, and an agent that can reach none of them, with no way to find
 * out short of asking the agent what tools it has.
 *
 * It is a silent failure of exactly the kind this codebase keeps meeting: the
 * module is running, the manifest is right, the door answers, and the tools are
 * simply absent from the conversation. Nothing errors.
 *
 * ## Read here, and never written here
 *
 * This file reads the agent's configuration and does not touch it. A host that
 * QUIETLY edited a person's agent config would be a host that reaches outside
 * itself — the same line `launch.ts` draws around starting a program. Telling
 * somebody their agent has not been told is useful on its own; doing something
 * about it is a press, and a separate decision.
 *
 * That press now exists, and it deliberately lives somewhere else —
 * `server/agents/register.ts` — which is the shape the sentence above asked for. What
 * stays true is the word "quietly": nothing writes on a sweep, on a page load,
 * or because the host noticed something missing. A write happens when somebody
 * presses a button in a window that has already named the server, the address
 * and the scope it will use, and it goes through the `claude` CLI rather than
 * through this file's parser. Keeping the two apart is what makes that
 * checkable: everything in HERE runs on every sweep, and everything in here can
 * only read.
 *
 * ## Why the file and not `claude mcp list`
 *
 * The CLI is authoritative and it health-checks every server, which means
 * network calls to remote MCP endpoints on every sweep. This host sweeps
 * whenever a person asks it to look again, and making that wait on somebody's
 * Google Drive connection would be a host that hangs for reasons it cannot
 * explain. The file says what has been CONFIGURED, which is the question being
 * asked here; whether a configured server is currently healthy is the agent's
 * business and it already reports it.
 */

/** Where Claude Code keeps what it has been told. `CLAUDE_CONFIG` overrides it, for tests. */
export function agentConfigFile(env: Record<string, string | undefined> = process.env): string {
  return env.CLAUDE_CONFIG ?? join(homedir(), '.claude.json')
}

/**
 * What the agent knows, as a map from server name to whatever it was given.
 *
 * Both scopes are read and flattened. A module's door registered globally and
 * one registered under a project are equally "the agent has been told"; which
 * scope it was is a question about how somebody arranged their machine, and not
 * one this host has an opinion on.
 */
export function agentKnows(file = agentConfigFile()): Map<string, unknown> {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return new Map()
  }
  return knownIn(text)
}

/**
 * `agentKnowsRead`'s last reading per file, with the stamp (inode, size, time) it was read at: the person's config is
 * megabytes, and every `POST /host/place` asks it. Read and parsed again only when the stamp moved, or when the file
 * changed so recently that a second write in the same tick of its clock could hide behind the same stamp (`RACY_MS`, as
 * `registrations.ts` keeps registration files).
 */
const knowsKept = new Map<string, { stamp: string; known: Map<string, unknown> }>()
const RACY_MS = 2_000

/**
 * `agentKnows`, read without holding the event loop: for a request path (`POST /host/place`, which an agent module
 * waits on when it starts or resumes a conversation, #691). The person's config can be megabytes: one stat when it has
 * not changed since the last call (`knowsKept`), the whole file only when it has.
 */
export async function agentKnowsRead(file = agentConfigFile()): Promise<Map<string, unknown>> {
  const about = await stat(file).catch(() => null)
  if (!about) {
    knowsKept.delete(file)
    return new Map()
  }
  const stamp = `${about.ino}:${about.size}:${about.mtimeMs}`
  const kept = knowsKept.get(file)
  if (kept && kept.stamp === stamp) return new Map(kept.known)
  const text = await Bun.file(file).text().catch(() => null)
  if (text === null) return new Map()
  const known = knownIn(text)
  if (Date.now() - about.mtimeMs > RACY_MS) knowsKept.set(file, { stamp, known })
  else knowsKept.delete(file)
  return new Map(known)
}

function knownIn(text: string): Map<string, unknown> {
  const known = new Map<string, unknown>()
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    /* No config, unreadable, or not JSON. Reported as "nothing known" rather
       than as an error: an agent that has never been configured is an ordinary
       state, and the sentence a person needs is the same either way. */
    return known
  }
  if (!parsed || typeof parsed !== 'object') return known

  const root = parsed as { mcpServers?: unknown; projects?: unknown }
  for (const [name, value] of Object.entries((root.mcpServers ?? {}) as Record<string, unknown>)) {
    known.set(name, value)
  }
  for (const project of Object.values((root.projects ?? {}) as Record<string, { mcpServers?: unknown }>)) {
    for (const [name, value] of Object.entries((project?.mcpServers ?? {}) as Record<string, unknown>)) {
      if (!known.has(name)) known.set(name, value)
    }
  }
  return known
}

/**
 * What the agent has been told about one module's door.
 *
 * Three answers, and keeping them apart is the whole value of this file:
 *
 * - `told` — a server is configured whose url is this module's door.
 * - `elsewhere` — a server is configured under a name that matches this module,
 *   and it points somewhere else. Almost always a module that has moved port;
 *   the agent will reach the old address and get nothing, which looks like a
 *   broken module rather than a stale line in a config file.
 * - `untold` — nothing is configured for it. The tools simply are not there.
 *
 * A module that declares no MCP door at all gets `none`, which is not a
 * problem and must not be drawn as one.
 *
 * Two more, since a module may say what its door is called (`mcp.as`):
 *
 * - `renamed` — a server points at this door under the name this host USED to
 *   derive for the module (`as`), and the module now asks for another (`to`).
 *   It works today and it is not what the module is called; saying `told`
 *   would be calling a name connected that the next press removes.
 * - `refused` — the name the module asks for is another door's. Nothing is
 *   registered under it and the sentence says whose it is. Never set by
 *   `awarenessOf`: one module's awareness cannot see another module. See
 *   `nameRefusal` in `register.ts`.
 */
export type AgentAwareness =
  | { kind: 'none' }
  | { kind: 'told'; as: string }
  | { kind: 'elsewhere'; as: string; pointsAt: string }
  | { kind: 'untold' }
  | { kind: 'renamed'; as: string; to: string }
  | { kind: 'refused'; why: string }

/**
 * What a module's door is called when the module does not say: the id's last
 * segment. Spelled here, where the reader is, and used by the writer
 * (`serverName` in `register.ts`), so the two cannot come to disagree.
 */
export function tailOf(id: string): string {
  return id.includes('.') ? id.slice(id.lastIndexOf('.') + 1) : id
}

/**
 * Compare one module's door against what the agent knows.
 *
 * Matched on URL first and on name second, deliberately in that order. A name
 * is a label somebody chose and two people will choose differently; the url is
 * the thing that decides whether a request arrives. So a server pointing at
 * this door counts as told whatever it is called, and a server NAMED for this
 * module while pointing elsewhere is the interesting failure rather than a
 * match.
 *
 * ## When the module says what its door is called
 *
 * `declared` is the manifest's `mcp.as`, absent for most modules and for the
 * host. With it, "this module's name" is that name and no longer the id's:
 *
 *   - A server pointing here under the declared name is `told`, and wins over
 *     any other name that also points here.
 *   - A server pointing here under the name this host derived before the
 *     module declared one (the id, or its last segment) is `renamed`: the
 *     entry this host itself wrote, under a name the module has left.
 *   - A server pointing here under any OTHER name is still `told`. Somebody
 *     chose that name by hand, and a name is a label somebody chose.
 *   - Only the declared name pointing somewhere else is `elsewhere`. The old
 *     short name pointing somewhere else is no longer this module's at all —
 *     `claude` may be a server of the person's own — and since `elsewhere` is
 *     what offers to remove an entry, it must not be offered for that one.
 */
export function awarenessOf(
  mcpUrl: string | null,
  id: string,
  known: Map<string, unknown>,
  declared?: string | null,
): AgentAwareness {
  if (!mcpUrl) return { kind: 'none' }

  const tail = tailOf(id)
  const here = pointingAt(mcpUrl, known)
  if (here.length > 0) {
    if (!declared) return { kind: 'told', as: here[0]! }
    if (here.includes(declared)) return { kind: 'told', as: declared }
    const old = here.find((name) => name === tail || name === id)
    if (old) return { kind: 'renamed', as: old, to: declared }
    return { kind: 'told', as: here[0]! }
  }

  /* Nothing points here. Is something wearing this module's name? Checked
     against both the id and its last segment, since `claude mcp add` is usually
     given a short name and `kehikot.checklist` is a mouthful — or against the
     one name the module declared, and nothing else. */
  const names = declared ? [declared] : [id, tail]
  for (const [name, value] of known) {
    if (!names.includes(name)) continue
    const url = urlOf(value)
    if (url) return { kind: 'elsewhere', as: name, pointsAt: url }
  }

  return { kind: 'untold' }
}

/**
 * The configured servers that point AT this address, whatever each is called,
 * in the order the configuration lists them.
 *
 * The url, not the name, for `awarenessOf`'s reason. It is also what is left
 * to go on when a door has no name this host will use (`nameRefusal`): an
 * entry written while the module was called something else still points at
 * the door, and is still this module's to remove.
 */
export function pointingAt(mcpUrl: string, known: Map<string, unknown>): string[] {
  const wanted = normalise(mcpUrl)
  const here: string[] = []
  for (const [name, value] of known) {
    const url = urlOf(value)
    if (url && normalise(url) === wanted) here.push(name)
  }
  return here
}

/** The url out of whatever shape a configured server happens to have. */
function urlOf(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null
  const server = value as { url?: unknown; type?: unknown }
  return typeof server.url === 'string' ? server.url : null
}

/** Trailing slashes are not a difference anybody means. */
function normalise(url: string): string {
  return url.replace(/\/+$/, '').toLowerCase()
}

/**
 * Which scope a configured server actually sits in.
 *
 * `agentKnows` flattens the two on purpose, and for the question it answers —
 * has the agent been told? — flattening is right. The moment a person is about
 * to press a button that CHANGES one of these, the flattening stops being
 * helpful: "a server called checklist points somewhere else" is a different
 * sentence depending on whether it is global or belongs to one directory, and
 * somebody deciding whether to let the host rewrite it is owed the difference.
 *
 * So this is the un-flattening. It is read by the modal and by nothing on the
 * sweep. `null` when no server of that name is configured anywhere.
 */
export type ConfiguredIn = { scope: 'user' } | { scope: 'local'; project: string }

export function scopeOf(name: string, file = agentConfigFile()): ConfiguredIn | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null

  const root = parsed as { mcpServers?: unknown; projects?: unknown }
  const global = (root.mcpServers ?? {}) as Record<string, unknown>
  if (Object.prototype.hasOwnProperty.call(global, name)) return { scope: 'user' }

  /* Global first, then projects, in the same order `agentKnows` reads them, so
     the scope reported is the scope of the entry that reading found. A name in
     both would otherwise be described as living in whichever this happened to
     look at second. */
  for (const [project, value] of Object.entries(
    (root.projects ?? {}) as Record<string, { mcpServers?: unknown }>,
  )) {
    const servers = (value?.mcpServers ?? {}) as Record<string, unknown>
    if (Object.prototype.hasOwnProperty.call(servers, name)) return { scope: 'local', project }
  }
  return null
}
