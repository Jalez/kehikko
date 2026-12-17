#!/usr/bin/env bun
/**
 * The storage boundary: no code in this workspace keeps a project's data
 * anywhere but `<project>/.kehikot/<module>/`.
 *
 * ## Why this exists
 *
 * The protocol says where a module's data goes (`KEHIKOT_DIR`, `moduleDir`,
 * `moduleFile` in `kehikko-protocol/src/project.ts`), and for a while every
 * module followed it except the ones that did not: notifications kept a store
 * next to its own source (`join(HERE, 'data')`), tests kept one under whatever
 * directory it was started from (`process.cwd()/data`), and this host read
 * `<project>/data/epics`. None of those were bugs anybody could see — each
 * worked — and each put somebody's work where the next program would not look.
 *
 * So the rule is checked, not asked for. This walks the source of this host,
 * the protocol, and every module in the registry
 * (`Application Support/Kehikot/modules/*.json`; each names its `dir`),
 * READ-ONLY, and reports
 * every line that builds a storage path outside `.kehikot/`.
 *
 * ## What it flags
 *
 * Line-based and deliberately conservative — a false positive teaches people to
 * ignore the check, so each rule names a shape that has actually been wrong:
 *
 * - `data-segment`: a `join(`/`resolve(` with a `'data'` segment — `join(ROOT,
 *   'data', 'epics')`, `join(HERE, 'data')`, `join(process.cwd(), 'data')`,
 *   `join(somewhere, 'data', 'papers')`.
 * - `data-literal`: a string literal that starts `data/…` or `./data/…`, and a
 *   `data/…` path in a shell script.
 * - `home-path`: a path joined onto the home directory (`join(homedir(), …)`,
 *   `${process.env.HOME}/…`, `$HOME/…` written to by a shell script).
 * - `anchored-write`: a write (`writeFileSync`, `mkdirSync`, `Bun.write`,
 *   `new Database`, …) on the same line as a path anchored at the program's own
 *   location (`import.meta.dir`, `__dirname`, `process.cwd()`, `HERE`, `ROOT`).
 * - `database`: `new Database(` that is not `:memory:`, in a file that never
 *   mentions `KEHIKOT_DIR`/`kehikotDir`/`moduleDir`/`moduleFile`/`projectFile`.
 *
 * Comments are skipped (`//`, `/* … *\/`, ` * ` continuation lines, `#` in
 * shell), and so are tests, `dev/` scripts, build output, `node_modules`,
 * `.claude/worktrees`, and the like.
 *
 * ## Machine-level state is allowed, and listed
 *
 * Some state really is the machine's and not a project's. Each is in `ALLOW`
 * below with one line saying why. Anything else that has to be an exception
 * says so where it is, with a reason:
 *
 *     const x = join(homedir(), '.cache', 'tool') // kehikot-storage: allow tool cache, not project data
 *
 * (on the line itself or the line above). A bare `allow` with no reason does
 * not count.
 *
 * Usage: `bun dev/storage-boundary.ts [--warn] [--json]`. Exits 1 when it finds
 * anything, unless `--warn`.
 */

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { modulesDir } from '../server/base/machineDirs.ts'

export interface Violation {
  repo: string
  file: string
  line: number
  rule: Rule
  text: string
}

export type Rule = 'data-segment' | 'data-literal' | 'home-path' | 'anchored-write' | 'database'

export interface Repo {
  /** A short name for output. */
  name: string
  dir: string
  /** Paths relative to `dir` not to scan, on top of the global exclusions. */
  skip?: string[]
}

/**
 * ## The one exception inside a project: `.kehikot/project.json`
 *
 * A project's data lives under `.kehikot/<module>/`, written by that module —
 * with ONE exception: `<project>/.kehikot/project.json` (protocol 2.1.0,
 * `projectFile`), the project's permanent id, written only by the host
 * (`server/base/projectIdentity.ts`) and never committed. Nothing else goes at the
 * top of `.kehikot/`, and no module writes that file; a module reads the id
 * from `context.projectId`.
 *
 * The host's own folder is `.kehikot/host/` (protocol 2.2.0, `hostDir` /
 * `hostFile`; `server/base/hostData.ts`), a folder like a module's but named for its
 * role. It was `.kehikot/kehikko/` before; `server/base/hostFolderMove.ts` renames it.
 *
 * Machine-level state that is allowed outside `.kehikot/`. Matched against the
 * code on the line (comments already stripped). Each entry needs its reason.
 */
export const ALLOW: ReadonlyArray<{ id: string; match: RegExp; reason: string; file?: RegExp }> = [
  {
    id: 'machine-dir',
    match: /Application Support['"`]?\s*,\s*['"`]Kehikot|Application Support\/Kehikot|['"`]\.local['"`]\s*,\s*['"`]share|XDG_DATA_HOME/,
    reason: '~/Library/Application Support/Kehikot (XDG data dir elsewhere) is this machine\'s Kehikot state: the module registry, the canvases cache, the materialised module versions, the official modules installed from the app, keys/, factory/ and layouts/ (host server/base/machineDirs.ts), and lid-closed.json, the desktop app\'s keep-working-with-the-lid-closed setting and its undo record (kehikko-desktop src-tauri/src/lid.rs)',
  },
  {
    id: 'browser-profile',
    match: /browser-profile/,
    file: /(^|\/)browser\/engine\.ts$/,
    reason: 'Application Support/Kehikot/browser-profile (XDG data dir elsewhere) is the Browser module\'s Chromium profile, so logins survive restarts: machine-level, the person\'s browser rather than a project\'s data, never their own Chrome profile (kehikko-browser browser/engine.ts `profileDir`)',
  },
  {
    id: 'user-cache',
    match: /Caches['"`]?\s*,\s*['"`]Kehikot|Caches\/Kehikot|XDG_CACHE_HOME.*['"`]kehikot['"`]|['"`]\.cache['"`]\s*\)?\s*,\s*['"`]kehikot|LOCALAPPDATA.*['"`]Kehikot['"`]\s*,\s*['"`]Cache/,
    reason: '~/Library/Caches/Kehikot (XDG cache dir, or %LOCALAPPDATA%\\Kehikot\\Cache, elsewhere) holds what a module can make again and nothing else: Paper\'s builds and its engines\' caches, Browser\'s Chromium HTTP cache. The system\'s place for regenerable files, which survives a weekend where $TMPDIR does not, and one folder a work machine\'s IT can leave out of an antivirus scan (kehikko-paper compile/cache.ts `cacheRoot`, kehikko-browser browser/engine.ts `diskCacheDir`)',
  },
  {
    id: 'official-list-cache',
    match: /official-modules\.json/,
    reason: 'official-modules.json (Application Support/Kehikot) is the last official module list the host read from GitHub, kept so an offline start still knows the modules it saw (host server/base/machineDirs.ts `officialListFile`)',
  },
  {
    id: 'update-feed-cache',
    match: /update-feed\.json|KEHIKOT_UPDATE_FEED_CACHE/,
    reason: 'update-feed.json (Application Support/Kehikot) is the last signed update feed the host read, with its ETag, so the next check asks conditionally and an offline start still knows the releases it saw (host server/base/machineDirs.ts `updateFeedFile`)',
  },
  {
    id: 'app-protocols-cache',
    match: /app-protocols\.json|KEHIKOT_APP_PROTOCOLS_CACHE/,
    reason: 'app-protocols.json (Application Support/Kehikot) is the last mapping of Kehikot app versions to the protocol each shipped, read from the host repository\'s app tags, kept so an offline start can still say which Kehikot a module release works with (host server/base/machineDirs.ts `appProtocolsFile`)',
  },
  {
    id: 'github-cache',
    match: /github-cache\.json|KEHIKOT_GITHUB_CACHE/,
    reason: 'github-cache.json (Application Support/Kehikot) is the last answers the host read from GitHub\'s API with their ETags, and the hour\'s anonymous calls, so a restart asks conditionally, stays within the hourly budget and can still show the last good release list (host server/base/machineDirs.ts `githubCacheFile`)',
  },
  {
    id: 'github-account',
    match: /github-account\.json|KEHIKOT_GITHUB_ACCOUNT/,
    reason: 'github-account.json (Application Support/Kehikot) is what Kehikot spent of its own share of the person\'s signed-in GitHub limit this window, and any wait GitHub asked for, so a restart keeps to the share (host server/base/machineDirs.ts `githubAccountFile`)',
  },
  {
    id: 'my-modules',
    match: /my-modules\.json|KEHIKOT_MY_MODULES/,
    reason: 'my-modules.json (Application Support/Kehikot) is the person\'s own list of modules added from a repository: this machine\'s alone, never published (host server/base/machineDirs.ts `myModulesFile`)',
  },
  {
    id: 'ci-shots',
    match: /KEHIKOT_SHOTS_DIR/,
    reason: 'Application Support/Kehikot/ci-shots holds the archives of CI pictures the person opened, per commit and bounded at 200 MB: a copy of what the tracker keeps, never a project\'s data (host server/base/machineDirs.ts `shotsDir`)',
  },
  {
    id: 'try-store',
    match: /KEHIKOT_TRY_DIR/,
    reason: 'Application Support/Kehikot/try is Try it\'s machine-level store: step timings per repository (hashed), the build caches it shares between tries of a repository, and the recipes it keeps for the person; never a project\'s data (host server/base/machineDirs.ts `tryDir`, kehikko-try server/timings.ts)',
  },
  {
    id: 'my-layouts',
    match: /KEHIKOT_LAYOUTS_DIR/,
    reason: 'Application Support/Kehikot/layouts holds the person\'s own suggested layouts, for every project on this machine; a project\'s own layouts are in its .kehikot/host/layouts/ (host server/base/machineDirs.ts `layoutsDir`)',
  },
  {
    id: 'keys',
    match: /KEHIKOT_KEYS_DIR|review-factory\.key/,
    reason: 'Application Support/Kehikot/keys holds per-install secrets one module presents to another — Review\'s Factory key, readable only by the user (host server/base/machineDirs.ts `keysDir`)',
  },
  {
    id: 'launch-secret',
    match: /KEHIKOT_LAUNCH_DIR/,
    reason: 'Application Support/Kehikot/launch/<port> holds each host\'s launch secret, stable per port (deleting it rotates it), readable only by the user, read by whoever started that host (host server/base/machineDirs.ts `launchSecretFile`)',
  },
  {
    id: 'factory-rules',
    match: /KEHIKOT_FACTORY_DIR|author-rules\.json/,
    reason: 'Application Support/Kehikot/factory holds Factory\'s per-author re-review rules, shared across projects (host server/base/machineDirs.ts `factoryDir`)',
  },
  {
    id: 'run-dir',
    match: /KEHIKOT_RUN_DIR/,
    reason: 'Application Support/Kehikot/run holds the control sockets of the host\'s own helper processes (the module host, run/module-host-<port>.sock), 0700, made at a start and removed at a stop; nothing is kept there (host server/base/machineDirs.ts `runDir`)',
  },
  {
    id: 'frame-db',
    match: /frame\.sqlite/,
    reason: 'frame.sqlite is the host\'s canvases cache (Application Support/Kehikot); <project>/.kehikot/kehikot.json is the record',
  },
  {
    id: 'frame-db-open',
    match: /new Database\(file\b/,
    file: /(^|\/)server\/projects\/canvasesSchema\.ts$/,
    reason: 'the host opening the frame.sqlite path above (canvasesSchema.ts `open`)',
  },
  {
    id: 'space-worktrees',
    match: /-worktrees(\.noindex)?[`'"/]/,
    file: /(^|\/)server\/git\/checkoutPlace\.ts$/,
    reason: '<folder above a repository>/<repository>-worktrees.noindex/ (before: -worktrees/) holds the git worktrees this host makes for spaces (host server/git/checkoutPlace.ts `containerOf`): copies of the repository\'s own files on a branch, which is what git keeps and not data of Kehikot\'s; beside the repository because one inside a working tree is found by that tree\'s tools and its git. What Kehikot keeps of them is in frame.sqlite, and a project\'s .kehikot is always its main checkout\'s',
  },
  {
    id: 'claude-config',
    match: /\.claude\b/,
    reason: '~/.claude* is Claude Code\'s own configuration, read (and hooks installed) where Claude looks for it',
  },
  {
    id: 'agent-skills',
    match: /['"`]\.agents['"`]\s*,\s*['"`]skills['"`]|\.agents\/skills/,
    reason: '~/.agents/skills is where Codex reads a person\'s skills user-wide (it has no folder for one session): the Codex module installs Kehikot\'s skills there, each folder carrying its marker, and never writes one it did not mark (kehikko-codex agentSkills.ts)',
  },
  {
    id: 'launchd',
    match: /Library['"`]?\s*,\s*['"`]Logs|Library\/Logs/,
    reason: '~/Library/Logs/Kehikot is where macOS keeps the output of the modules the host starts, the host\'s own host.log and the page\'s page.log (host server/base/machineDirs.ts `logsDir`, `hostLogFile`, `pageLogFile`)',
  },
  {
    id: 'temp',
    match: /tmpdir\(\)|mkdtemp|['"`]\/tmp\b|\$TMPDIR|\bTMPDIR\b/,
    reason: 'temporary directories are scratch, not storage',
  },
  {
    id: 'memory-db',
    match: /:memory:/,
    reason: 'an in-memory database stores nothing',
  },
]

const INLINE = /kehikot-storage:\s*allow\s+\S/

const SOURCE = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.sh'])
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'target',
  'coverage',
  '.git',
  '.claude',
  '.kehikot',
  'test',
  'tests',
  '__tests__',
  'dev',
])
const SKIP_FILE = /\.(test|spec)\.[cm]?[jt]sx?$|\.d\.ts$/

/* `projectFile` (protocol 2.1.0) builds `<project>/.kehikot/project.json`, the
   ONE file outside `.kehikot/<module>/` — see the exception above `ALLOW`.
   `hostDir`/`hostFile` (protocol 2.2.0) and the host's `hostPath` build the
   host's own `<project>/.kehikot/host/` (`.kehikot/kehikko/` before 2.2.0). */
const HELPERS = /\bKEHIKOT_DIR\b|\bkehikotDir\b|\bmoduleDir\b|\bmoduleFile\b|\bprojectFile\b|\bhostDir\b|\bhostFile\b|\bhostPath\b/

const RULES: ReadonlyArray<{ rule: Rule; match: RegExp; shell?: boolean; code?: boolean }> = [
  { rule: 'data-segment', code: true, match: /\b(?:join|resolve|joinPath)\([^;]*?['"`]data['"`]/ },
  { rule: 'data-literal', code: true, match: /['"`](?:\.\/)?data\/[\w.-]/ },
  { rule: 'data-literal', shell: true, match: /(?:^|[\s"'=/}])data\/[\w.-]/ },
  {
    rule: 'home-path',
    code: true,
    match: /\b(?:join|resolve|joinPath)\(\s*(?:os\.)?(?:homedir\(\)|process\.env\.HOME\b)|\$\{\s*(?:(?:os\.)?homedir\(\)|process\.env\.HOME)\s*\}\//,
  },
  { rule: 'home-path', shell: true, match: /\b(?:mkdir|touch|tee|cp|mv|ln)\b[^#]*(?:\$HOME|\$\{HOME\}|~)\/|>>?\s*["']?(?:\$HOME|\$\{HOME\}|~)\// },
  /* `import[.]meta[.]dir`, not the backslash-escaped form: Bun's transpiler
     mangles the escaped spelling (and `dirname?`) inside a regex literal. */
  {
    rule: 'anchored-write',
    code: true,
    match: /(?:writeFileSync|appendFileSync|mkdirSync|createWriteStream|Bun\.write|new Database)\([^;]*(?:import[.]meta[.]dir(?:name)?|__dirname|process\.cwd\(\)|\bHERE\b|\bROOT\b)/,
  },
]

/** Strip comments from one line, given whether a block comment is open. */
function code(line: string, shell: boolean, state: { block: boolean }): string {
  if (shell) {
    const trimmed = line.trimStart()
    if (trimmed.startsWith('#')) return ''
    return line.replace(/\s#\s.*$/, '')
  }
  let out = ''
  let i = 0
  while (i < line.length) {
    if (state.block) {
      const end = line.indexOf('*/', i)
      if (end === -1) return out
      state.block = false
      i = end + 2
      continue
    }
    const start = line.indexOf('/*', i)
    const slashes = line.indexOf('//', i)
    /* `//` inside a string (`http://`) is not a comment; only take it when it
       starts the line or follows whitespace. */
    const lineComment = slashes !== -1 && (slashes === 0 || /\s/.test(line[slashes - 1] ?? '')) ? slashes : -1
    if (start !== -1 && (lineComment === -1 || start < lineComment)) {
      out += line.slice(i, start)
      state.block = true
      i = start + 2
      continue
    }
    if (lineComment !== -1) return out + line.slice(i, lineComment)
    return out + line.slice(i)
  }
  return out
}

/** One file's violations. Exported for the tests. */
export function scanText(text: string, file: string, repo = ''): Violation[] {
  const shell = extname(file) === '.sh'
  const lines = text.split('\n')
  const state = { block: false }
  const usesHelpers = HELPERS.test(text)
  const found: Violation[] = []

  for (let n = 0; n < lines.length; n++) {
    const raw = lines[n] ?? ''
    const was = state.block
    const trimmed = raw.trimStart()
    /* A JSDoc/essay continuation line is a comment even when the `/*` was
       missed (e.g. inside a template literal we do not parse). */
    const stripped = !shell && !was && /^\*(?:\s|\/|$)/.test(trimmed) ? '' : code(raw, shell, state)
    if (!stripped.trim()) continue
    if (INLINE.test(raw) || INLINE.test(lines[n - 1] ?? '')) continue
    if (ALLOW.some((entry) => entry.match.test(stripped) && (!entry.file || entry.file.test(file)))) continue

    let rule: Rule | null = null
    for (const candidate of RULES) {
      if (shell ? !candidate.shell : !candidate.code) continue
      if (candidate.match.test(stripped)) {
        rule = candidate.rule
        break
      }
    }
    if (!rule && !shell && !usesHelpers && /new Database\(/.test(stripped)) rule = 'database'
    if (rule) found.push({ repo, file, line: n + 1, rule, text: raw.trim().slice(0, 160) })
  }
  return found
}

function walk(root: string, rel: string, skip: Set<string>, into: string[]): void {
  let entries: string[]
  try {
    entries = readdirSync(join(root, rel))
  } catch {
    return
  }
  for (const name of entries) {
    const path = rel ? `${rel}/${name}` : name
    if (skip.has(path)) continue
    let stat
    try {
      stat = statSync(join(root, path))
    } catch {
      continue
    }
    if (stat.isDirectory()) {
      if (SKIP_DIRS.has(name) || name.endsWith('-worktrees') || name.endsWith('-worktrees.noindex')) continue
      walk(root, path, skip, into)
    } else if (SOURCE.has(extname(name)) && !SKIP_FILE.test(name)) {
      into.push(path)
    }
  }
}

/**
 * ## The tree (protocol 2.136.0)
 *
 * `.kehikot/` mirrors the tree of spaces: a module keeps a space's data in `moduleDir(p, id, space)` and the whole
 * project's in `moduleDir(p, id, [])`, never a file keyed by epic, part or space, never a path into the tree built by
 * hand, never the host's files. These rules are WARNINGS while modules move (`TREE_FAILS` false); once every official
 * module is on the tree they fail like the rules above. They hold modules only: the host and the protocol are the
 * tree's own writers and readers (the migration reads the flat layout on purpose).
 */
export type TreeRule = 'flat-module-dir' | 'hand-built-tree' | 'id-in-module-folder' | 'host-files-by-hand'

export interface TreeWarning {
  repo: string
  file: string
  line: number
  rule: TreeRule
  text: string
}

/** Whether the tree rules fail the check (H5) instead of warning. */
export const TREE_FAILS = false

/** A line kept on the flat layout on purpose (reading old data, moving it): `// kehikot-storage: legacy-read <reason>`. */
const LEGACY_READ = /kehikot-storage:\s*legacy-read\s+\S/

const TREE_RULES: ReadonlyArray<{ rule: TreeRule; match: RegExp }> = [
  /* Two arguments: the deprecated flat folder. Three (or four for a file) name the space. */
  { rule: 'flat-module-dir', match: /\bmoduleDir\(\s*[^,()]+(?:\([^()]*\))?\s*,\s*[^,()]+(?:\([^()]*\))?\s*\)|\bmoduleFile\(\s*[^,()]+(?:\([^()]*\))?\s*,\s*[^,()]+\s*,\s*[^,()]+\s*\)/ },
  { rule: 'id-in-module-folder', match: /\bjoin\(\s*(?:moduleDir|dir|folder|own)\b[^;]*,\s*`?\$?\{?\s*(?:epic|part|slug|space)\w*|`[^`]*\$\{\s*(?:epic|part|slug)\w*\s*\}\.(?:json|md)`/ },
  { rule: 'hand-built-tree', match: /\b(?:join|resolve)\([^;]*['"`](?:spaces|modules)['"`]|\b(?:join|resolve)\([^;]*\bKEHIKOT_DIR\s*,|\$\{\s*KEHIKOT_DIR\s*\}\/(?:spaces|modules|\$\{)/ },
  { rule: 'host-files-by-hand', match: /\bHOST_FOLDER\b|\bhostFile\(|\bhostDir\(|['"`]\.kehikot\/host\/|['"`]epics['"`]/ },
]

/** The repositories the tree rules do not hold: the tree's own writers and readers. */
const TREE_OWNERS = new Set(['kehikko', 'kehikko-protocol'])

/** One file's tree warnings. Exported for the tests. */
export function scanTreeText(text: string, file: string, repo = ''): TreeWarning[] {
  if (TREE_OWNERS.has(repo) || extname(file) === '.sh') return []
  const lines = text.split('\n')
  /* A built bundle (an installed module's `serve.ts`) carries the protocol inlined: its source repository is what is held. */
  if (lines.slice(0, 3).some((line) => line.trim() === '// @bun')) return []
  const state = { block: false }
  const found: TreeWarning[] = []
  for (let n = 0; n < lines.length; n++) {
    const raw = lines[n] ?? ''
    const was = state.block
    const trimmed = raw.trimStart()
    const stripped = !was && /^\*(?:\s|\/|$)/.test(trimmed) ? '' : code(raw, false, state)
    if (!stripped.trim()) continue
    if (LEGACY_READ.test(raw) || LEGACY_READ.test(lines[n - 1] ?? '') || INLINE.test(raw) || INLINE.test(lines[n - 1] ?? '')) continue
    const hit = TREE_RULES.find((one) => one.match.test(stripped))
    if (hit) found.push({ repo, file, line: n + 1, rule: hit.rule, text: raw.trim().slice(0, 160) })
  }
  return found
}

/** Every tree warning in one repository. */
export function scanRepoTree(repo: Repo): TreeWarning[] {
  const files: string[] = []
  walk(repo.dir, '', new Set(repo.skip ?? []), files)
  return files.flatMap((file) => {
    try {
      return scanTreeText(readFileSync(join(repo.dir, file), 'utf8'), file, repo.name)
    } catch {
      return []
    }
  })
}

/** What may be at the top of a project's `.kehikot/` on the tree, besides `modules/` and `spaces/`. */
const ROOT_ALSO = /^(?:project\.json|\.git.*|\.gitignore|\.tree-(?:staging|abandoned)-.+|\.DS_Store)$/

/**
 * The disk lint (`--project <path>`): a project on the tree has, in every space folder, only `modules/` and `spaces/`
 * (and a sub-space folder only under `spaces/`); Root has those, `project.json`, git's files, and the folders kept from
 * before the move (the old host folder and modules' flat folders, which are allowed and listed). Read-only.
 */
export function lintProject(project: string): { problems: string[]; before: string[] } {
  const base = join(project, '.kehikot')
  const problems: string[] = []
  const before: string[] = []
  let top: string[] = []
  try {
    /* By name, so what it says is the same on every system (Linux lists a folder in no set order). */
    top = readdirSync(base).sort()
  } catch {
    return { problems: [`${base} is not there.`], before }
  }
  if (!existsSync(join(base, 'modules', 'host', 'space.json'))) return { problems: [`${base} does not mirror the tree yet.`], before }
  for (const name of top) {
    if (name === 'modules' || name === 'spaces' || ROOT_ALSO.test(name)) continue
    before.push(name)
  }
  const space = (dir: string, label: string): void => {
    for (const name of readdirSync(dir).sort()) {
      if (name === 'modules' || name === 'spaces' || name === '.DS_Store') continue
      problems.push(`${label}/${name} is beside modules/ and spaces/, where nothing else goes.`)
    }
    let children: string[] = []
    try {
      children = readdirSync(join(dir, 'spaces')).sort()
    } catch {
      return
    }
    for (const child of children) {
      if (child.startsWith('.')) continue
      if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(child)) problems.push(`${label}/spaces/${child} is not named by a space id.`)
      else space(join(dir, 'spaces', child), `${label}/spaces/${child}`)
    }
  }
  try {
    for (const child of readdirSync(join(base, 'spaces')).sort()) if (!child.startsWith('.')) space(join(base, 'spaces', child), `.kehikot/spaces/${child}`)
  } catch {
    /* No spaces yet. */
  }
  return { problems, before }
}

/** Every violation in one repository. */
export function scanRepo(repo: Repo): Violation[] {
  const files: string[] = []
  walk(repo.dir, '', new Set(repo.skip ?? []), files)
  return files.flatMap((file) => {
    let text: string
    try {
      text = readFileSync(join(repo.dir, file), 'utf8')
    } catch {
      return []
    }
    return scanText(text, file, repo.name)
  })
}

/** The protocol's package name: a dependency that names it as a peer is built for modules. */
const PROTOCOL_PACKAGE = 'kehikot-module-protocol'

/**
 * The source of the packages a module depends on that are built for modules (protocol 2.154.0's
 * `builtForModules`, the same rule): installed under its `node_modules`, naming the protocol in
 * `peerDependencies`, with a `src/`. Named `<package>@<version>`; nothing for a module with no
 * `package.json` or nothing installed. Read-only.
 */
export function builtForModules(dir: string): Repo[] {
  let names: string[] = []
  try {
    const own = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> }
    names = [...new Set([...Object.keys(own.dependencies ?? {}), ...Object.keys(own.devDependencies ?? {})])].sort()
  } catch {
    return []
  }
  return names.flatMap((name) => {
    if (name === PROTOCOL_PACKAGE) return []
    const at = join(dir, 'node_modules', name)
    try {
      const pkg = JSON.parse(readFileSync(join(at, 'package.json'), 'utf8')) as { version?: unknown; peerDependencies?: Record<string, unknown> }
      if (pkg.peerDependencies?.[PROTOCOL_PACKAGE] === undefined || !existsSync(join(at, 'src'))) return []
      return [{ name: `${name}@${typeof pkg.version === 'string' ? pkg.version : '?'}`, dir: join(at, 'src') }]
    } catch {
      return []
    }
  })
}

/**
 * The workspace: this host, the protocol, every registered module, and the packages built for modules
 * that those run (`builtForModules`).
 * Read-only. Missing repos are reported in `missing`, not scanned.
 */
export function workspace(env: Record<string, string | undefined> = process.env): { repos: Repo[]; missing: string[] } {
  const home = env.HOME ?? homedir()
  const projects = env.KEHIKOT_SCAN_PROJECTS ?? join(home, 'Projects')
  const host = join(import.meta.dir, '..')
  const candidates: Repo[] = [
    { name: 'kehikko', dir: host },
    { name: 'kehikko-protocol', dir: env.KEHIKOT_SCAN_PROTOCOL ?? join(projects, 'kehikko-protocol') },
  ]
  const registries = [modulesDir({ ...env, HOME: home })]
  const files: Array<{ registry: string; file: string }> = []
  for (const registry of registries) {
    try {
      for (const file of readdirSync(registry).filter((name) => name.endsWith('.json')).sort()) files.push({ registry, file })
    } catch {
      /* No registry here; nothing registered to scan. */
    }
  }
  for (const { registry, file } of files) {
    try {
      const dir = (JSON.parse(readFileSync(join(registry, file), 'utf8')) as { dir?: unknown }).dir
      /* Named by the registration's id rather than the folder: two checkouts
         can share a basename (every `.claude/worktrees/<branch>` does), and the
         report groups by name. */
      if (typeof dir === 'string' && dir) candidates.push({ name: basename(file, '.json'), dir })
    } catch {
      /* An unreadable registration is not this check's business. */
    }
  }
  /* The packages built for modules that a registered module runs (the agent kit): their code is the module's own,
     so it is held to the same rule. Once per package and version, however many modules carry a copy. */
  const followed = new Set<string>()
  for (const repo of candidates.slice(2)) {
    for (const one of builtForModules(repo.dir)) {
      if (followed.has(one.name)) continue
      followed.add(one.name)
      candidates.push(one)
    }
  }

  const seen = new Set<string>()
  const repos: Repo[] = []
  const missing: string[] = []
  for (const repo of candidates) {
    if (!existsSync(repo.dir)) {
      missing.push(repo.dir)
      continue
    }
    const real = realpathSync(repo.dir)
    if (seen.has(real)) continue
    seen.add(real)
    repos.push({ ...repo, dir: real })
  }
  return { repos, missing }
}

export function format(violations: Violation[], repos: Repo[]): string {
  const byRepo = new Map<string, Violation[]>()
  for (const v of violations) byRepo.set(v.repo, [...(byRepo.get(v.repo) ?? []), v])
  const lines: string[] = []
  for (const repo of repos) {
    const list = byRepo.get(repo.name)
    if (!list?.length) continue
    lines.push(`${repo.name} (${repo.dir})`)
    for (const v of list) lines.push(`  ${v.file}:${v.line}  [${v.rule}]  ${v.text}`)
  }
  return lines.join('\n')
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const args = new Set(argv)
  if (args.has('--project')) {
    const at = argv[argv.indexOf('--project') + 1]
    if (!at) {
      console.error('kehikot-storage: --project needs a project folder')
      process.exit(2)
    }
    const { problems, before } = lintProject(at)
    for (const line of problems) console.error(`kehikot-storage: ${line}`)
    if (before.length) console.log(`kehikot-storage: kept from before the move to the tree: ${before.map((one) => `.kehikot/${one}`).join(', ')}`)
    if (!problems.length) console.log('kehikot-storage: the folder mirrors the tree')
    process.exit(problems.length ? 1 : 0)
  }
  const { repos, missing } = workspace()
  const violations = repos.flatMap(scanRepo)
  const tree = repos.flatMap(scanRepoTree)
  if (tree.length && !args.has('--json')) {
    const say = TREE_FAILS ? console.error : console.warn
    say(`kehikot-storage: ${tree.length} place(s) do not keep data in the tree of spaces yet (${TREE_FAILS ? 'failing' : 'a warning while modules move'}):`)
    for (const one of tree) say(`  ${one.repo}: ${one.file}:${one.line}  [${one.rule}]  ${one.text}`)
  }
  if (args.has('--json')) {
    console.log(JSON.stringify({ repos, missing, violations, tree }, null, 2))
  } else if (violations.length) {
    const bar = '!'.repeat(78)
    console.error(bar)
    console.error(`kehikot-storage: ${violations.length} place(s) store data outside <project>/.kehikot/`)
    console.error('Project data belongs under <project>/.kehikot/<module>/ (protocol: KEHIKOT_DIR, moduleDir, moduleFile).')
    console.error(bar)
    console.error(format(violations, repos))
    console.error(bar)
    console.error(`scanned ${repos.length} repo(s)${missing.length ? `; missing: ${missing.join(', ')}` : ''}`)
  } else {
    console.log(`kehikot-storage: clean — ${repos.length} repo(s) scanned${missing.length ? `; missing: ${missing.join(', ')}` : ''}`)
  }
  if ((violations.length || (TREE_FAILS && tree.length)) && !args.has('--warn')) process.exit(1)
}
