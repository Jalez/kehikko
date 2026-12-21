import { readFileSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { LIMITS, TRACKERS, readTrackerRef, type Tracker } from 'kehikot-module-protocol'
import { z } from 'zod'

import { isDefaultReads, readsKey, readsOf, type Reads } from '../../src/shared/trackerReads.ts'
import { isOwnerWide, ownerWide, TRACKER_MODES } from '../../src/shared/trackerSources.ts'
import type { Runner } from '../git/feedback.ts'
import { hostPath } from '../base/hostData.ts'

/**
 * Which places a project's trackers are read from.
 *
 * ## Defaulting from the remotes, and the file that says otherwise
 *
 * A project with a GitHub `origin` reads that repository, and nobody should
 * have to write that down. So the sources start as the project's git remotes —
 * `origin` first — each on a host this can tell is GitHub or GitLab.
 *
 * What the remotes cannot say is written in `<project>/.kehikot/host/trackers.json`,
 * beside `kehikot.json`, spelled with `hostPath` like everything else this
 * host keeps for a project. It is a person's choice about the project, so it
 * travels with the repository:
 *
 * ```json
 * {
 *   "version": 1,
 *   "sources": [
 *     { "tracker": "gitlab", "host": "gitlab.example.org", "repo": "group/project", "default": true },
 *     { "tracker": "github", "repo": "owner/mcp-server" }
 *   ],
 *   "remotes": true,
 *   "every": 15
 * }
 * ```
 *
 * `sources` add to the remotes (or replace them, with `"remotes": false`), and
 * an entry naming a remote's repository overrides its flags. `default` says
 * which repository a short spelling — `gh#41`, `#12`, `!7` — means; `list`
 * whether its recent issues and changes are listed beyond the refs somebody
 * named (on by default for a remote, off for an extra). `every` is how many
 * minutes apart the host reads on its own while somebody is looking at the
 * project; `0` turns the schedule off.
 *
 * A repository a ref names outright — `gh:owner/repo#12` — is read without
 * being listed here when a space or a module's page names it. That is how a
 * GitLab project's epics can point at the GitHub repositories its MCP servers
 * live in. A ref an agent names never does it (`Asker` in `reading.ts`).
 *
 * ## An owner's every repository
 *
 * `owners` holds the sources that are a whole owner (`owner/*`) or the part of
 * one whose names start the same (`owner/prefix*`), read by search
 * (`githubWide.ts`): one request for all of them instead of one each.
 *
 * ```json
 * "owners": [{ "tracker": "github", "repo": "owner/prefix*", "forks": true }]
 * ```
 *
 * A key of its own and not entries of `sources`, because a host from before it
 * refuses a `sources` entry whose `repo` is no repository name, and with it the
 * whole file; a top-level key it does not know, it leaves out and keeps. An
 * entry this host cannot make sense of is left out the same way. Such a source
 * is never a default, and never reads a repository that is a source itself or is
 * turned off (`wide.except`).
 */

export interface Source {
  tracker: Tracker
  host: string
  repo: string
  /** Short spellings of this tracker resolve here. At most one per tracker. */
  default: boolean
  /** Its recent issues and changes are read, beyond the refs somebody named. */
  listed: boolean
  /**
   * What its listing reads (Jalez/kehikko#318): kinds, states, only what
   * changed. Absent: everything, whole, every time. See `src/shared/trackerReads.ts`.
   */
  reads?: Reads
  /** For an owner's every repository (`repo` is a pattern, `isOwnerWide`): what it leaves out. */
  wide?: { forks: boolean; except: string[] }
}

/** The file, named once. */
const FILE_NAME = 'trackers'

/** Minutes between scheduled reads when the file does not say. */
export const EVERY_DEFAULT = 15

const NAME = /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+$/
const HOST = /^[A-Za-z0-9.-]+(?::\d+)?$/

const entrySchema = z.object({
  tracker: z.enum(TRACKERS),
  host: z.string().regex(HOST).max(LIMITS.TRACKER_HOST).optional(),
  repo: z.string().regex(NAME).max(LIMITS.TRACKER_REPO),
  default: z.boolean().optional(),
  list: z.boolean().optional(),
  /**
   * Do not read this repository, even though a git remote names it. Additive:
   * `z.object` strips what it does not know, so an older host reads the file
   * whole and simply goes on reading the repository.
   */
  off: z.boolean().optional(),
  /**
   * What its listing reads (Jalez/kehikko#318). Additive as `off` is; and one
   * this host cannot make sense of is left out rather than breaking the file.
   */
  reads: z.unknown().optional(),
})

/** An owner-wide entry (`owners`): the same fields, its `repo` a pattern. */
const ownerSchema = z.object({
  tracker: z.literal('github'),
  host: z.string().regex(HOST).max(LIMITS.TRACKER_HOST).optional(),
  repo: z.string().max(LIMITS.TRACKER_REPO).refine(isOwnerWide),
  list: z.boolean().optional(),
  off: z.boolean().optional(),
  reads: z.unknown().optional(),
  forks: z.boolean().optional(),
})

const fileSchema = z.object({
  version: z.literal(1),
  sources: z.array(entrySchema).max(LIMITS.TRACKER_SOURCES).default([]),
  /** Owner-wide sources; an entry this host cannot read is left out, never a broken file. */
  owners: z
    .unknown()
    .transform((all) =>
      (Array.isArray(all) ? all : [])
        .flatMap((one: unknown) => {
          const read = ownerSchema.safeParse(one)
          return read.success ? [read.data] : []
        })
        .slice(0, LIMITS.TRACKER_SOURCES),
    )
    .optional(),
  remotes: z.boolean().default(true),
  every: z.number().int().min(0).max(24 * 60).default(EVERY_DEFAULT),
  /** When the host reads (`trackerModeOf`). Absent: on the schedule. A word this host does not know reads as absent. */
  reading: z.enum(TRACKER_MODES).optional().catch(undefined),
})
export type TrackerConfig = z.infer<typeof fileSchema>

export function configFile(projectPath: string | null | undefined): string | null {
  return hostPath(projectPath, `${FILE_NAME}.json`)
}

export type ConfigRead = { ok: true; config: TrackerConfig } | { ok: false; file: string; why: string }

/** Frozen all the way down: what `readConfig` hands out is shared by every caller, and none may change it. */
function frozen<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const inner of Object.values(value)) frozen(inner)
    Object.freeze(value)
  }
  return value
}

const DEFAULTS: ConfigRead = frozen({ ok: true, config: fileSchema.parse({ version: 1 }) })

/**
 * What each project's tracker file last read as, with the stamp (inode, size, time) it was read at. The reading asks it
 * on every tick and every read, per project: read, parsed and held to its schema each time, it was a synchronous read
 * of the disk on the loop for an answer that changes when a person edits sources. Now one stat when it has not changed;
 * read again when the stamp moved, or when it changed so recently (`RACY_MS`) that a second write could share the stamp
 * — as `registrations.ts` keeps registration files. A stat rather than the `.kehikot` watch, because a watch on a Mac
 * misses a write made just after it opens (`kehikotEvents.ts`), and a missed edit here would read sources a person
 * turned off.
 */
const configKept = new Map<string, { stamp: string; read: ConfigRead }>()
const RACY_MS = 2_000

/** The project's tracker file, or the defaults when there is none. A broken file says why. Never change what it answers: it is shared (`configKept`). */
export function readConfig(projectPath: string): ConfigRead {
  const file = configFile(projectPath)
  if (!file) return DEFAULTS
  let stamp: string
  let changed: number
  try {
    const about = statSync(file)
    stamp = `${about.ino}:${about.size}:${about.mtimeMs}`
    changed = about.mtimeMs
  } catch {
    configKept.delete(file)
    return DEFAULTS
  }
  const kept = configKept.get(file)
  if (kept && kept.stamp === stamp) return kept.read
  const read = frozen(readConfigFile(file))
  if (Date.now() - changed > RACY_MS) configKept.set(file, { stamp, read })
  else configKept.delete(file)
  return read
}

function readConfigFile(file: string): ConfigRead {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return DEFAULTS
  }
  try {
    const parsed = fileSchema.safeParse(JSON.parse(text))
    if (parsed.success) return { ok: true, config: parsed.data }
    const issue = parsed.error.issues[0]
    const where = issue?.path.length ? issue.path.join('.') : 'the file'
    return { ok: false, file, why: `${where}: ${issue?.message ?? 'not the shape this host reads'}` }
  } catch {
    return { ok: false, file, why: 'it is not JSON' }
  }
}

/**
 * A remote URL as a tracker source, or null.
 *
 * GitHub by its host name; GitLab by a host name with `gitlab` in it, which is
 * every GitLab this was written against (gitlab.com, gitlab.<company>). A
 * GitLab on a host called something else is written in `trackers.json`.
 */
export function sourceOfRemote(remote: string): Omit<Source, 'default' | 'listed'> | null {
  const found = splitRemote(remote)
  if (!found) return null
  const { host, repo } = found
  const bare = host.replace(/:\d+$/, '')
  if (bare === 'github.com') return { tracker: 'github', host: 'github.com', repo }
  if (bare.split('.').some((part) => part === 'gitlab' || part.startsWith('gitlab'))) {
    return { tracker: 'gitlab', host: bare, repo }
  }
  return null
}

/**
 * The host and repository path of a remote URL — `git@host:group/proj.git`,
 * `ssh://git@host:2222/group/proj`, `https://host/group/sub/proj.git` — with
 * nothing said about which tracker it is. Null for what is not one.
 *
 * What a person pastes is often a page of the repository rather than its
 * clone address (`…/issues/12`, `…/-/merge_requests/7`), so the path is cut
 * at the first segment no repository name is made of.
 */
export function splitRemote(remote: string): { host: string; repo: string } | null {
  const url = remote.trim()
  const forms = [
    /^[A-Za-z0-9_.-]+@([A-Za-z0-9.-]+):(?:\/)?(.+?)(?:\.git)?\/?$/, // git@host:owner/repo.git
    /^ssh:\/\/(?:[^@/]+@)?([A-Za-z0-9.-]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/,
    /^https?:\/\/(?:[^@/]+@)?([A-Za-z0-9.-]+(?::\d+)?)\/(.+?)(?:\.git)?\/?$/,
  ]
  for (const form of forms) {
    const match = form.exec(url)
    if (!match) continue
    const host = match[1]!.toLowerCase()
    let repo = match[2]!
    const page = repo.search(/\/(?:-|issues|pulls?|merge_requests|tree|blob|commits?|wiki|actions)(?:\/|$)/)
    if (page > 0) repo = repo.slice(0, page).replace(/\.git$/, '')
    if (!NAME.test(repo) || repo.length > LIMITS.TRACKER_REPO) return null
    return { host, repo }
  }
  return null
}

/** The fetch URLs of a project's remotes, `origin` first. Nothing when it is not a repository. */
export async function remotesOf(projectPath: string, run: Runner): Promise<string[]> {
  return (await remotesNamed(projectPath, run)).map((r) => r.url)
}

/**
 * The file a repository's remotes are written in: `.git/config`, or for a linked worktree (`.git`
 * a file naming its git directory) the main repository's. Null when there is none to watch.
 */
export function gitConfigOf(projectPath: string): string | null {
  const dotGit = join(projectPath, '.git')
  try {
    if (statSync(dotGit).isDirectory()) return join(dotGit, 'config')
    const named = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'))?.[1]?.trim()
    if (!named) return null
    const gitDir = isAbsolute(named) ? named : resolve(projectPath, named)
    let common = gitDir
    try {
      common = resolve(gitDir, readFileSync(join(gitDir, 'commondir'), 'utf8').trim())
    } catch {
      common = resolve(dirname(dirname(gitDir)))
    }
    return join(common, 'config')
  } catch {
    return null
  }
}

/**
 * What `git remote -v` last said per project, against when its config file was last written: every
 * read used to start a `git` process for an answer that changes only when somebody edits a remote.
 * Per runner, so a test's fake git is never answered from another's.
 */
const remotesSaid = new WeakMap<Runner, Map<string, { stamp: number; remotes: Array<{ name: string; url: string }> }>>()

/** The same, with each remote's name, for saying which one a source came from. */
export async function remotesNamed(projectPath: string, run: Runner): Promise<Array<{ name: string; url: string }>> {
  const config = gitConfigOf(projectPath)
  let stamp: number | null = null
  try {
    stamp = config ? statSync(config).mtimeMs : null
  } catch {
    stamp = null
  }
  const said = remotesSaid.get(run) ?? new Map()
  const was = said.get(projectPath)
  if (stamp !== null && was?.stamp === stamp) return was.remotes
  const remotes = await askRemotes(projectPath, run)
  if (stamp !== null) {
    said.set(projectPath, { stamp, remotes })
    remotesSaid.set(run, said)
  }
  return remotes
}

async function askRemotes(projectPath: string, run: Runner, strict = false): Promise<Array<{ name: string; url: string }>> {
  const ran = await run(['git', '-C', projectPath, 'remote', '-v'], { timeout: 5_000 })
  if (strict && ran.code !== 0) throw new Error('Could not discover tracker remotes.')
  if (ran.code !== 0) return []
  const seen = new Map<string, string>()
  for (const line of ran.out.split('\n')) {
    const [name, url, kind] = line.split(/\s+/)
    if (strict && line.trim() && (!name || !url || !['(fetch)', '(push)'].includes(kind ?? ''))) throw new Error('Invalid git remote listing.')
    if (!name || !url || kind !== '(fetch)' || seen.has(name)) continue
    seen.set(name, url)
  }
  const names = [...seen.keys()].sort((a, b) => (a === 'origin' ? -1 : b === 'origin' ? 1 : a.localeCompare(b)))
  return names.map((name) => ({ name, url: seen.get(name)! }))
}

const hostOf = (entry: { tracker: Tracker; host?: string | undefined }) =>
  entry.host ?? (entry.tracker === 'github' ? 'github.com' : 'gitlab.com')

const same = (a: Pick<Source, 'tracker' | 'host' | 'repo'>, b: Pick<Source, 'tracker' | 'host' | 'repo'>) =>
  a.tracker === b.tracker && a.host.toLowerCase() === b.host.toLowerCase() && a.repo.toLowerCase() === b.repo.toLowerCase()

/**
 * The sources a project reads: its remotes, then the file's entries, then
 * every repository its refs name outright. Pure, given the remotes, so the
 * rules are testable without a repository.
 */
export function sourcesOf(config: TrackerConfig, remotes: readonly string[], namedRefs: readonly string[] = []): Source[] {
  return allSources(config, remotes, namedRefs).slice(0, LIMITS.TRACKER_SOURCES)
}

function allSources(config: TrackerConfig, remotes: readonly string[], namedRefs: readonly string[]): Source[] {
  const out: Source[] = []
  /* An entry that says `off` wins over every other way a repository comes to
     be read: its remote, another entry, a ref that names it outright. */
  const off = config.sources.filter((e) => e.off).map((e) => ({ tracker: e.tracker, host: hostOf(e), repo: e.repo }))
  const isOff = (one: Pick<Source, 'tracker' | 'host' | 'repo'>) => off.some((o) => same(o, one))
  const add = (one: Source) => {
    const at = out.findIndex((s) => same(s, one))
    if (at === -1) out.push(one)
    else out[at] = { ...out[at]!, ...one }
  }
  if (config.remotes) {
    for (const remote of remotes) {
      const found = sourceOfRemote(remote)
      if (found && !isOff(found) && !out.some((s) => same(s, found))) add({ ...found, default: false, listed: true })
    }
  }
  for (const entry of config.sources) {
    const host = hostOf(entry)
    if (isOff({ tracker: entry.tracker, host, repo: entry.repo })) continue
    const before = out.find((s) => same(s, { tracker: entry.tracker, host, repo: entry.repo }))
    const reads = entry.reads === undefined ? null : readsOf(entry.reads)
    add({
      tracker: entry.tracker,
      host,
      repo: entry.repo,
      default: entry.default ?? before?.default ?? false,
      listed: entry.list ?? before?.listed ?? false,
      ...(reads && !isDefaultReads(reads) ? { reads } : {}),
    })
  }
  /* One default per tracker: the file's choice, or else the first source of
     that tracker (which is `origin` when origin is one). */
  for (const tracker of TRACKERS) {
    const mine = out.filter((s) => s.tracker === tracker)
    const chosen = mine.find((s) => s.default) ?? mine[0]
    for (const s of mine) s.default = s === chosen
  }
  /* An owner's every repository, without the ones that are sources themselves or turned off. */
  for (const entry of config.owners ?? []) {
    const one = { tracker: entry.tracker, host: hostOf(entry), repo: entry.repo }
    if (entry.off || out.some((s) => same(s, one))) continue
    const reads = entry.reads === undefined ? null : readsOf(entry.reads)
    const sources = [...out, ...off].filter((s) => s.tracker === one.tracker && s.host.toLowerCase() === one.host.toLowerCase() && !isOwnerWide(s.repo))
    out.push({
      ...one,
      default: false,
      listed: entry.list ?? true,
      ...(reads && !isDefaultReads(reads) ? { reads } : {}),
      wide: { forks: entry.forks === true, except: [...new Set(sources.map((s) => s.repo.toLowerCase()))].sort() },
    })
  }
  /* Repositories refs name outright, read but not listed. A GitLab one is on
     the host of the project's default GitLab, which is the only GitLab host a
     bare `gl:group/project` can sensibly mean. */
  const glHost = out.find((s) => s.tracker === 'gitlab' && s.default)?.host ?? 'gitlab.com'
  for (const ref of namedRefs) {
    const name = readTrackerRef(ref)
    if (!name?.repo) continue
    const host = name.tracker === 'github' ? 'github.com' : glHost
    const one = { tracker: name.tracker, host, repo: name.repo }
    /* One an owner-wide source covers is read by that source, not as one more. */
    if (!isOff(one) && !out.some((s) => holds(s, one))) out.push({ ...one, default: false, listed: false })
  }
  return out
}

/** A repository on a tracker host. */
export type RepoAt = Pick<Source, 'tracker' | 'host' | 'repo'>

/** Whether an owner-wide source is the one that reads a repository. */
export function covers(s: RepoAt & Pick<Source, 'wide'>, at: RepoAt): boolean {
  const wide = ownerWide(s.repo)
  if (!wide || s.tracker !== at.tracker || s.host.toLowerCase() !== at.host.toLowerCase() || isOwnerWide(at.repo)) return false
  const repo = at.repo.toLowerCase()
  return repo.startsWith(`${wide.owner}/${wide.prefix}`.toLowerCase()) && !s.wide?.except.includes(repo)
}

/** Whether a source is the one a repository's items are read by: the repository itself, or an owner-wide one that covers it. */
export const holds = (s: RepoAt & Pick<Source, 'wide'>, at: RepoAt): boolean => same(s, at) || covers(s, at)

/**
 * The key of the source each row is read by, among these: its own repository's when that is a
 * source, else the owner-wide one covering it, else null.
 */
export function rowKeys(sources: readonly (RepoAt & Pick<Source, 'wide'>)[]): (row: RepoAt) => string | null {
  const own = new Set(sources.map(sourceKey))
  const wide = sources.filter((s) => isOwnerWide(s.repo))
  return (row) => {
    const key = sourceKey(row)
    if (own.has(key)) return key
    const by = wide.find((s) => covers(s, row))
    return by ? sourceKey(by) : null
  }
}

/** Where a ref spelling is: the source that reads it, among these, and the repository it is in. Null: none of them. */
export function refAt(sources: readonly Source[], ref: string): { source: Source; at: RepoAt } | null {
  const name = readTrackerRef(ref)
  if (!name) return null
  const repo = name.repo
  if (repo === null) {
    const source = sources.find((s) => s.tracker === name.tracker && s.default)
    return source ? { source, at: source } : null
  }
  const own = sources.find((s) => s.tracker === name.tracker && s.repo.toLowerCase() === repo.toLowerCase())
  if (own) return { source: own, at: own }
  const wide = sources.find((s) => s.tracker === name.tracker && covers(s, { tracker: s.tracker, host: s.host, repo }))
  return wide ? { source: wide, at: { tracker: wide.tracker, host: wide.host, repo } } : null
}

/** What a source's listing reads, in one spelling: a change of it makes the next listing whole (`readsKey`). */
export const listKey = (s: Pick<Source, 'reads' | 'wide'>): string =>
  s.wide ? `${readsKey(s.reads)}|${s.wide.forks ? 'forks' : ''}|${s.wide.except.join(',')}` : readsKey(s.reads)

export const sourceKey = (s: Pick<Source, 'tracker' | 'host' | 'repo'>) => `${s.tracker}|${s.host.toLowerCase()}|${s.repo.toLowerCase()}`

/** One source as a person is shown it: where it came from, and whether it is read at all. */
export interface Listed extends Source {
  /** `remote`: the project's git remote names it (and the file may adjust it). `file`: somebody added it. */
  origin: 'remote' | 'file'
  /** The remote's name, for `remote`. */
  remote: string | null
  /** The file says not to read it. */
  off: boolean
}

/**
 * Every source the project's remotes and file name — the ones read, and the
 * ones turned off — in the order they are read. Refs that name a repository
 * outright are not here: nobody chose those, and they have no switches.
 */
export function listSources(config: TrackerConfig, remotes: ReadonlyArray<{ name: string; url: string }>): Listed[] {
  const read = sourcesOf(config, remotes.map((r) => r.url))
  const out: Listed[] = []
  const origins = new Map<string, string>()
  if (config.remotes) {
    for (const remote of remotes) {
      const found = sourceOfRemote(remote.url)
      if (found && !origins.has(sourceKey(found))) origins.set(sourceKey(found), remote.name)
    }
  }
  for (const source of read) {
    const from = origins.get(sourceKey(source))
    out.push({ ...source, origin: from ? 'remote' : 'file', remote: from ?? null, off: false })
  }
  /* The turned-off ones, where a person can find them to turn back on. */
  for (const entry of config.owners ?? []) {
    const one = { tracker: entry.tracker, host: hostOf(entry), repo: entry.repo }
    if (!entry.off || out.some((s) => same(s, one))) continue
    out.push({ ...one, default: false, listed: entry.list ?? true, wide: { forks: entry.forks === true, except: [] }, origin: 'file', remote: null, off: true })
  }
  for (const entry of config.sources) {
    if (!entry.off) continue
    const one = { tracker: entry.tracker, host: hostOf(entry), repo: entry.repo }
    if (out.some((s) => same(s, one))) continue
    const from = origins.get(sourceKey(one))
    if (!from && !entry.off) continue
    out.push({ ...one, default: false, listed: entry.list ?? false, origin: from ? 'remote' : 'file', remote: from ?? null, off: true })
  }
  /* A remote that names an off repository has no entry in `read` and, with an
     entry that also says off, is already added above. One without any entry
     cannot be off. */
  return out
}

/** A history report cannot quietly lose a source to defaults, a failed command or a limit. */
export async function historySources(root: string, run: Runner): Promise<Source[]> {
  const file = configFile(root)
  if (!file) throw new Error('No tracker configuration path.')
  let raw = '{"version":1}'
  try {
    raw = readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const config = fileSchema.extend({
    owners: z.array(ownerSchema).max(LIMITS.TRACKER_SOURCES).optional(),
    reading: z.enum(TRACKER_MODES).optional(),
  }).parse(JSON.parse(raw))
  if (config.reading === 'off') throw new Error('Tracker reading is off.')
  const remotes = config.remotes ? await askRemotes(root, run, true) : []
  const sources = allSources(config, remotes.map(remote => remote.url), [])
  if (sources.length > LIMITS.TRACKER_SOURCES) throw new Error('Too many tracker sources for one report.')
  return sources
}
