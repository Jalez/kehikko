import { readBundleInfo } from 'kehikot-module-protocol/bundle'
import { LIMITS, SPACE_ID } from 'kehikot-module-protocol'

import { QUIET_ENV } from '../base/quietEnv.ts'
import { idOf } from '../../src/shared/whatsNew.ts'
import type { ScrubContext } from '../../src/shared/feedbackScrub.ts'
import { checkDiagnostics, diagnosticLines, withDiagnostics, type DiagnosticFacts } from './feedbackDiagnostics.ts'

/**
 * Feedback on a module, as GitHub issues in that module's own repository.
 *
 * ## Where the repository comes from
 *
 * In this order, and never from the request: what arrives over the wire is a
 * module id (a `roadmap.<name>` one is read as `kehikot.<name>`), and a page
 * that could name the repository could file issues anywhere the person's `gh`
 * can reach.
 *
 * 1. The module's list entry: the official list's `owner/repo`, then the
 *    person's own list ("My modules"). That is where Install fetched it from,
 *    and it is the only answer for an installed copy — which, installed from a
 *    release bundle, is not a git checkout and has no remote to read.
 * 2. A repository the module's manifest declares — the protocol has no such
 *    field (as of 2.120.0), so there is nothing to read here yet. A module's
 *    `package.json` or its answers at runtime are never read for it.
 * 3. The registration's `dir`, then that checkout's `origin` — only for a
 *    developer's own registered checkout. A copy under the installs directory
 *    that is on no list is never asked for its origin: its folder is the
 *    module's to write, and so would be the remote.
 *
 * Everything else — no `dir`, no remote, a remote or list entry that is not
 * GitHub, an installed copy on no list — gets a sentence that says what the
 * person can do.
 *
 * ## Whose account
 *
 * The person's own, through the `gh` they are already logged in to. The host
 * holds no token. "Your feedback" is `--author @me`, so the list is what this
 * person opened there, not everything filed against the module.
 *
 * ## No shell, ever
 *
 * Every call is an argument array handed to `Bun.spawn`, and the body travels
 * on stdin. A title is something a person typed; it is never parsed by a shell.
 */

export type Status = 'open' | 'completed' | 'not planned' | 'closed'

export interface Item {
  number: number
  title: string
  status: Status
  url: string
  updatedAt: string
}

export interface Listing {
  repo: string
  items: Item[]
}

export interface Ran {
  code: number | null
  out: string
  err: string
  /** The program is not installed (spawn failed). */
  missing?: boolean
  timedOut?: boolean
  /** With `timedOut`: how long it was given, when the caller chose that (`server/trackers/pace.ts`). */
  waitedMs?: number
  /** Not run: held back by Kehikot's budget for the person's GitHub account (`githubAccount.ts`); `err` says why. */
  held?: boolean
}

/** Runs one program by argv. Injectable so tests never reach the real `gh`. */
export type Runner = (argv: string[], options?: { stdin?: string; timeout?: number }) => Promise<Ran>

export const TIMEOUT_MS = 15_000
export const TITLE_MAX = 200
export const BODY_MAX = 20_000
const LIST_LIMIT = 50
const CACHE_MS = 60_000

/** gh must not ask anything either: a server has no terminal to answer from. */
const GH_ENV = { ...QUIET_ENV, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' }

export const spawnRunner: Runner = async (argv, { stdin, timeout = TIMEOUT_MS } = {}) => {
  let child
  try {
    child = Bun.spawn(argv, {
      env: GH_ENV,
      stdout: 'pipe',
      stderr: 'pipe',
      stdin: stdin === undefined ? 'ignore' : new TextEncoder().encode(stdin),
    })
  } catch {
    return { code: null, out: '', err: '', missing: true }
  }
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    child.kill()
  }, timeout)
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  clearTimeout(timer)
  return { code, out: out.trim(), err: err.trim(), timedOut }
}

/** What `spawnBytes` read: stdout as bytes, or that there was more than it would take. */
export interface RanBytes {
  code: number | null
  bytes: Uint8Array
  err: string
  missing?: boolean
  timedOut?: boolean
  /** stdout went past the limit; the program was stopped and `bytes` is empty. */
  tooBig?: boolean
}

/**
 * Runs one program by argv and keeps its stdout as BYTES, at most `limit` of them: for a CLI that
 * answers a file (`glab api` on an upload). Same environment and no-shell rule as `spawnRunner`.
 */
export async function spawnBytes(argv: string[], limit: number, timeout = TIMEOUT_MS): Promise<RanBytes> {
  let child
  try {
    child = Bun.spawn(argv, { env: GH_ENV, stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' })
  } catch {
    return { code: null, bytes: new Uint8Array(), err: '', missing: true }
  }
  let timedOut = false
  let tooBig = false
  const timer = setTimeout(() => {
    timedOut = true
    child.kill()
  }, timeout)
  const read = async (): Promise<Uint8Array> => {
    const chunks: Uint8Array[] = []
    let total = 0
    const reader = (child.stdout as ReadableStream<Uint8Array>).getReader()
    for (;;) {
      const { done, value: chunk } = await reader.read()
      if (done) break
      total += chunk.byteLength
      if (total > limit) {
        tooBig = true
        child.kill()
        await reader.cancel().catch(() => {})
        return new Uint8Array()
      }
      chunks.push(chunk)
    }
    const out = new Uint8Array(total)
    let at = 0
    for (const c of chunks) {
      out.set(c, at)
      at += c.byteLength
    }
    return out
  }
  const [bytes, err, code] = await Promise.all([read(), new Response(child.stderr).text(), child.exited])
  clearTimeout(timer)
  return { code, bytes, err: err.trim(), timedOut, tooBig }
}

/** `owner/repo` from a GitHub remote URL, or null for anything else. */
export function githubRepo(remote: string): string | null {
  const url = remote.trim()
  const name = '([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\\.git)?/?'
  const forms = [
    new RegExp(`^git@github\\.com:${name}$`),
    new RegExp(`^ssh://git@github\\.com(?::\\d+)?/${name}$`),
    new RegExp(`^https?://(?:[^@/]+@)?github\\.com/${name}$`),
  ]
  for (const form of forms) {
    const match = form.exec(url)
    if (match) return `${match[1]}/${match[2]}`
  }
  return null
}

/** gh's state and reason, as the one word a person reads. */
export function statusOf(state: string, reason: string | null | undefined): Status {
  if (state.toUpperCase() === 'OPEN') return 'open'
  const why = (reason ?? '').toUpperCase()
  if (why === 'COMPLETED') return 'completed'
  if (why === 'NOT_PLANNED') return 'not planned'
  return 'closed'
}

/** The line appended to every issue, so whoever reads it knows what it was about. */
export function footer(context: {
  module: string
  version: string | null
  commit: string | null
  kehikko: string | null
  space: string | null
}): string {
  const version = context.version ?? 'version unknown'
  const commit = context.commit ? ` (${context.commit})` : ''
  const kehikko = context.kehikko ? `kehikko “${context.kehikko}”` : 'no kehikko'
  return `— Sent from Kehikot · module ${context.module} ${version}${commit} · ${kehikko} · space ${context.space ?? 'Root'}`
}

export function composeBody(text: string, foot: string): string {
  const said = text.trim()
  return said ? `${said}\n\n${foot}` : foot
}

/** Why gh failed, as a sentence somebody can act on. */
export function ghTrouble(ran: Ran): string {
  if (ran.missing) return 'The GitHub CLI (gh) is not installed, so feedback cannot be read or sent from here.'
  if (ran.held) return `${ran.err}.`
  if (ran.timedOut) return `GitHub did not answer within ${TIMEOUT_MS / 1000}s.`
  const said = `${ran.err}\n${ran.out}`
  /* gh exits 4 when it needs a login, and older versions only say so in words. */
  if (ran.code === 4 || /gh auth login|not logged in|authentication/i.test(said)) {
    return 'GitHub CLI is not logged in: run `gh auth login`.'
  }
  return (ran.err || ran.out || 'gh failed and did not say why').split('\n').slice(-2).join(' ')
}

type Found = { ok: true; repo: string; dir: string | null } | { ok: false; why: string; status: number }

export interface Deps {
  run: Runner
  /** The registration under an id, from the server's last sweep. */
  registration(id: string): Filed | null | Promise<Filed | null>
  /** The module's own version, as its manifest says; null when it cannot be read. */
  version(id: string): Promise<string | null>
  /**
   * The module's list entry by (canonical) id — the official list first, then
   * the person's own — or null when it is on neither. `host` absent is GitHub.
   */
  listed?(id: string): { repo: string; host?: string } | null
  /** Whether a directory is a copy this host installed (under the installs directory), not somebody's checkout. */
  installed?(dir: string): boolean
  /** What the diagnostics a person may add say about a (canonical) module id, unscrubbed; null for an unknown id. */
  diagnose?(id: string): Promise<DiagnosticFacts | null>
  /** The home folder and the projects every diagnostic line is scrubbed of (`feedbackScrub.ts`). */
  scrubbing?(): ScrubContext
  /** Whether a request is this host's own page (`fromThePage`): only it is shown the diagnostics. Absent: nobody is. */
  fromPage?(request: Request): boolean
  now?(): number
}

/**
 * Where feedback on an id goes: a directory whose origin remote is read, or —
 * for a host compiled into the desktop app, which has no checkout to read — a
 * repository named outright. Never taken from a request.
 */
export interface Filed {
  id: string
  dir?: string
  /** `owner/repo`, used as-is and with no commit in the stamp. */
  repo?: string
}

export interface Sent {
  module: string
  title: string
  body: string
  kehikko: string | null
  /** The space the project is in, its ids joined by `/`; null for Root. */
  space: string | null
  /** The diagnostic lines the person kept, as posted: checked again in `create` before anything is filed. */
  diagnostics?: unknown
}

export type Outcome<T> = { ok: true; value: T } | { ok: false; why: string; status: number }

const refused = (why: string, status = 409): Found => ({ ok: false, why, status })

/** `gh issue list --json …` read back as items; null when it is not a list. */
function itemsOf(out: string): Item[] | null {
  let rows: unknown
  try {
    rows = JSON.parse(out || '[]')
  } catch {
    return null
  }
  if (!Array.isArray(rows)) return null
  return rows.map((row: Record<string, unknown>) => ({
    number: Number(row.number),
    title: String(row.title ?? ''),
    status: statusOf(String(row.state ?? ''), row.stateReason as string | null),
    url: String(row.url ?? ''),
    updatedAt: String(row.updatedAt ?? row.createdAt ?? ''),
  }))
}

/** Where feedback on an id goes, in the order the head of this file gives. Never from a request. */
export async function repositoryOf(deps: Pick<Deps, 'run' | 'registration' | 'listed' | 'installed'>, asked: string): Promise<Found> {
  const id = idOf(asked)
  const registration = await deps.registration(id)
  if (!registration) return refused('No module is registered under that id.', 404)
  if (!registration.dir && registration.repo) return { ok: true, repo: registration.repo, dir: null }
  const dir = registration.dir ?? null
  /* 1. Its list entry: where it was installed from, whatever the folder now is. */
  const entry = deps.listed?.(id) ?? null
  if (entry) {
    const host = entry.host ?? 'github.com'
    if (host === 'github.com') return { ok: true, repo: entry.repo, dir }
    return refused(`${id}'s repository is ${host}/${entry.repo}, which is not on GitHub, so feedback cannot be filed from here. Open an issue there instead.`)
  }
  /* 2. A repository its manifest declares: the protocol has no such field yet. */
  if (!dir) return refused(`${id}'s registration names no directory, so there is no repository to send feedback to.`)
  /* 3. A developer's own checkout: its origin. Never an installed copy's. */
  if (deps.installed?.(dir)) {
    return refused(
      `${id} is installed on this computer but is on no module list Kehikot keeps, so it is not known which repository its feedback belongs in. Ask its author where to send feedback, or add it under My modules from its repository so Kehikot knows where it lives.`,
    )
  }
  const ran = await deps.run(['git', '-C', dir, 'remote', 'get-url', 'origin'])
  if (ran.code !== 0 || !ran.out) return refused(`${id} has no origin remote, so there is no repository to send feedback to.`)
  const repo = githubRepo(ran.out)
  if (!repo) return refused(`${id}'s origin is not on GitHub (${ran.out}), so feedback cannot be filed as an issue.`)
  return { ok: true, repo, dir }
}

/**
 * The commit a copy runs, for the stamp: an installed bundle's is the one its `bundle.json` was
 * built from (it is no checkout); a checkout's is its HEAD. Null when neither says.
 */
async function commitOf(run: Runner, dir: string | null): Promise<string | null> {
  if (!dir) return null
  const built = readBundleInfo(dir)?.commit
  if (built) return built.slice(0, 7)
  const head = await run(['git', '-C', dir, 'rev-parse', '--short', 'HEAD'])
  return head.code === 0 && head.out ? head.out : null
}

/** One host's feedback desk: the repo lookup, the list cache, and the create. */
export function feedbackDesk(deps: Deps) {
  const now = deps.now ?? Date.now
  const cache = new Map<string, { at: number; items: Item[] }>()
  /* How many issues this desk has filed per repo. A list is read from GitHub
     over a wait, and one read before an issue was filed does not have it: kept
     after the create threw the cache away, it would be the stale list put back
     for a minute. So a list is kept only if nothing was filed while it was out. */
  const filed = new Map<string, number>()
  const repoOf = (id: string) => repositoryOf(deps, id)
  const scrubbing = (): ScrubContext => deps.scrubbing?.() ?? { home: null, projects: [] }

  /** `GET /host/feedback/diagnostics`: the lines a person may add, scrubbed, for them to look at first. */
  async function diagnosticsOf(asked: string): Promise<Outcome<{ lines: string[] }>> {
    const facts = deps.diagnose ? await deps.diagnose(idOf(asked)) : null
    if (!facts) return { ok: false, why: 'No module is registered under that id.', status: 404 }
    return { ok: true, value: { lines: diagnosticLines(facts, scrubbing()) } }
  }

  async function list(id: string): Promise<Outcome<Listing>> {
    const found = await repoOf(id)
    if (!found.ok) return found
    const kept = cache.get(found.repo)
    if (kept && now() - kept.at < CACHE_MS) return { ok: true, value: { repo: found.repo, items: kept.items } }

    const filedBefore = filed.get(found.repo) ?? 0
    const ran = await deps.run([
      'gh', 'issue', 'list',
      '--repo', found.repo,
      '--author', '@me',
      '--state', 'all',
      '--limit', String(LIST_LIMIT),
      '--json', 'number,title,state,stateReason,url,createdAt,updatedAt',
    ])
    if (ran.code !== 0) return { ok: false, why: ghTrouble(ran), status: 502 }
    const items = itemsOf(ran.out)
    if (!items) return { ok: false, why: 'gh answered with something that is not a list of issues.', status: 502 }
    if ((filed.get(found.repo) ?? 0) === filedBefore) cache.set(found.repo, { at: now(), items })
    return { ok: true, value: { repo: found.repo, items } }
  }

  async function create(sent: Sent): Promise<Outcome<{ repo: string; item: Item }>> {
    const module = idOf(sent.module)
    /* Before anything reaches gh: a diagnostic line that still holds a secret stops the send. */
    const diagnostics = checkDiagnostics(sent.diagnostics, scrubbing())
    if (!diagnostics.ok) return { ok: false, why: diagnostics.why, status: 422 }
    const found = await repoOf(module)
    if (!found.ok) return found
    const [version, commit] = await Promise.all([deps.version(module).catch(() => null), commitOf(deps.run, found.dir)])
    const body = composeBody(
      withDiagnostics(sent.body.trim(), diagnostics.lines),
      footer({
        module,
        version,
        commit,
        kehikko: sent.kehikko,
        space: sent.space,
      }),
    )
    /* `--title=` as one argument, so a title that starts with a dash is still a
       title; the body goes on stdin so its size and content never meet argv. */
    const ran = await deps.run(
      ['gh', 'issue', 'create', '--repo', found.repo, `--title=${sent.title}`, '--body-file', '-'],
      { stdin: body },
    )
    if (ran.code !== 0) return { ok: false, why: ghTrouble(ran), status: 502 }
    const url = /https:\/\/github\.com\/\S+\/issues\/(\d+)/.exec(ran.out)
    if (!url) return { ok: false, why: `gh did not say where the issue went: ${ran.out || ran.err}`, status: 502 }
    cache.delete(found.repo)
    filed.set(found.repo, (filed.get(found.repo) ?? 0) + 1)
    return {
      ok: true,
      value: {
        repo: found.repo,
        item: {
          number: Number(url[1]),
          title: sent.title,
          status: 'open',
          url: url[0],
          updatedAt: new Date(now()).toISOString(),
        },
      },
    }
  }

  /** `/host/feedback`, GET and POST; null for any other request. */
  async function route(request: Request, url: URL): Promise<Response | null> {
    if (url.pathname === '/host/feedback/diagnostics' && request.method === 'GET') return diagnosticsRoute(deps, request, url, diagnosticsOf)
    if (url.pathname !== '/host/feedback') return null
    if (request.method === 'GET') {
      const id = moduleId(url.searchParams.get('module'))
      if (!id) return reply({ error: 'Feedback is asked for about one module.' }, 400)
      const listed = await list(id)
      return listed.ok ? reply(listed.value) : reply({ error: listed.why }, listed.status)
    }
    if (request.method === 'POST') {
      if (Number(request.headers.get('content-length') ?? 0) > BODY_MAX * 4) {
        return reply({ error: 'That feedback is too large to read.' }, 413)
      }
      const checked = readSent(await request.json().catch(() => null))
      if (!checked.ok) return reply({ error: checked.why }, 400)
      const made = await create(checked.value)
      return made.ok ? reply(made.value, 201) : reply({ error: made.why }, made.status)
    }
    return null
  }

  return { repoOf, list, create, diagnosticsOf, route }
}

/** `GET /host/feedback/diagnostics`: this host's own page only, about one module. */
async function diagnosticsRoute(
  deps: Pick<Deps, 'fromPage'>,
  request: Request,
  url: URL,
  read: (id: string) => Promise<Outcome<{ lines: string[] }>>,
): Promise<Response> {
  if (!deps.fromPage?.(request)) return reply({ error: 'Only this host’s own page is shown the diagnostics.' }, 403)
  const id = moduleId(url.searchParams.get('module'))
  if (!id) return reply({ error: 'Diagnostics are asked for about one module.' }, 400)
  const got = await read(id)
  return got.ok ? reply(got.value) : reply({ error: got.why }, got.status)
}

function moduleId(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= 64 ? value : null
}

/** What a POST must carry, checked one field at a time. */
export function readSent(raw: unknown): { ok: true; value: Sent } | { ok: false; why: string } {
  if (!raw || typeof raw !== 'object') return { ok: false, why: 'Feedback is an object with a module, a title and a body.' }
  const body = raw as Record<string, unknown>
  const module = moduleId(body.module)
  if (!module) return { ok: false, why: 'Feedback names one module.' }
  if (typeof body.title !== 'string') return { ok: false, why: 'Feedback needs a title.' }
  /* One line: an issue title with a newline in it is not a title gh will keep. */
  const title = body.title.replace(/\s+/g, ' ').trim()
  if (title.length < 1) return { ok: false, why: 'Feedback needs a title.' }
  if (title.length > TITLE_MAX) return { ok: false, why: `A title is at most ${TITLE_MAX} characters.` }
  const text = body.body ?? ''
  if (typeof text !== 'string') return { ok: false, why: 'The description is text.' }
  if (text.length > BODY_MAX) return { ok: false, why: `A description is at most ${BODY_MAX} characters.` }
  const kehikko =
    typeof body.kehikko === 'string' && body.kehikko.trim() ? body.kehikko.replace(/\s+/g, ' ').trim().slice(0, 200) : null
  /* The space as a path of ids joined by `/`; a page from before spaces sends its `epic`, a one-step path. */
  const said = typeof body.space === 'string' ? body.space : body.epic
  const steps = typeof said === 'string' ? said.split('/') : []
  const space = steps.length > 0 && steps.length <= LIMITS.SPACE_DEPTH && steps.every((id) => SPACE_ID.test(id)) ? steps.join('/') : null
  const diagnostics = body.diagnostics === undefined ? {} : { diagnostics: body.diagnostics }
  return { ok: true, value: { module, title, body: text, kehikko, space, ...diagnostics } }
}

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}
