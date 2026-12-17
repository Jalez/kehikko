import { readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

/**
 * The person's projects, as far as their folders tell: the ones Kehikot knows, and the git
 * repositories in the folders beside them (a person keeps their work in one place, and most of it was
 * never opened here), and the folder a known one is grouped in. Read when asked, for `publicTextRoutes.ts`; never kept, never logged.
 */

export interface LocalProject {
  /** What it is called: its folder, its name here, and its repository's name on its remote. */
  names: string[]
  /** `owner/name` on github.com, in lower case; null for no remote there. */
  repo: string | null
}

/** Folders of home macOS asks the person about before a program may look in: never looked in for this. */
const ASKED_ABOUT = new Set(['Applications', 'Desktop', 'Documents', 'Downloads', 'Library', 'Movies', 'Music', 'Pictures', 'Public'])

/** The url of `origin`, else of the first remote, in a git config. */
export function remoteIn(config: string): string | null {
  const urls = new Map<string, string>()
  let remote: string | null = null
  for (const line of config.split('\n')) {
    const section = /^\s*\[(.*)\]/.exec(line)
    if (section) remote = /^remote "(.+)"$/.exec(section[1]!)?.[1] ?? null
    const url = /^\s*url\s*=\s*(\S+)/.exec(line)
    if (remote !== null && url && !urls.has(remote)) urls.set(remote, url[1]!)
  }
  return urls.get('origin') ?? urls.values().next().value ?? null
}

/** `owner/name` of a github.com remote, through an ssh alias (`github.com-work:`) too; lower case, since GitHub reads it so. */
export function githubSlug(url: string): string | null {
  const found = /(?:^|[/@])github\.com[^:/]*(?::\d+)?[:/]+([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(url)
  return found ? `${found[1]}/${found[2]}`.toLowerCase() : null
}

const text = (file: string) => readFile(file, 'utf8').catch(() => null)

/** The git config of a folder: its own, or the main repository's when the folder is a worktree. */
async function configOf(folder: string): Promise<string | null> {
  const own = await text(join(folder, '.git', 'config'))
  if (own !== null) return own
  const main = /^gitdir:\s*(.+?)[\\/]worktrees[\\/]/m.exec((await text(join(folder, '.git'))) ?? '')
  return main ? text(join(main[1]!, 'config')) : null
}

async function projectIn(folder: string, name?: string): Promise<LocalProject> {
  const url = remoteIn((await configOf(folder)) ?? '')
  const onRemote = url && /([^/:]+?)(?:\.git)?\/?$/.exec(url)?.[1]
  const names = [basename(folder), name ?? '', onRemote ?? ''].map((one) => one.normalize('NFC').trim()).filter((one) => [...one].length > 1)
  return { names: [...new Set(names)], repo: url ? githubSlug(url) : null }
}

/** How far below a known project's parent a repository is looked for: `work/clients/acme/site` is three down. */
const DEPTH = 3
/** The most folders one parent's search opens: a person's work, not a disk. */
const OPENED_MOST = 2_000
/** Folders that hold copies and packages, never a project of the person's. */
const COPIES = /^(?:\.|node_modules$)|\.noindex$|-worktrees$/

/**
 * The repositories under `parent`, through folders that only group them, and not inside one (a worktree's `.git` is a
 * file: another's copy, not a project). Home is looked through one level down: below it is everything else there is.
 */
async function repositoriesIn(parent: string, home: string): Promise<string[]> {
  const found: string[] = []
  let opened = 0
  const look = async (folder: string, down: number): Promise<void> => {
    if (opened++ >= OPENED_MOST) return
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
    await Promise.all(
      entries.map(async (entry) => {
        if (!entry.isDirectory() || COPIES.test(entry.name) || (folder === home && ASKED_ABOUT.has(entry.name))) return
        const at = join(folder, entry.name)
        const git = await stat(join(at, '.git')).catch(() => null)
        if (git?.isDirectory()) found.push(at)
        else if (!git && down > 1) await look(at, down - 1)
      }),
    )
  }
  await look(parent, parent === home || home.startsWith(`${parent}/`) ? 1 : DEPTH)
  return found.sort()
}

/** What a folder of everything is called, not a group of projects: naming it names nobody's work. */
const EVERYTHING = /^(?:projects?|repos(?:itories)?|code|coding|dev(?:elopment|eloper)?|src|source|git(?:hub|lab)?|work(?:space|spaces)?|home|users|volumes|tmp|temp)$/i

/** The folder a known project is in, when it stands for a group (`clients/acme`): its name tells as much as the project's. */
const groupOf = (folder: string, home: string): string[] => {
  const group = dirname(folder)
  return group === home || dirname(group) === home || dirname(group) === group || EVERYTHING.test(basename(group)) || COPIES.test(basename(group)) ? [] : [group]
}

/** Every project here, known ones first, then the folders they are grouped in. A folder that cannot be read adds nothing. */
export async function nearbyProjects(known: readonly { path: string; name: string }[], home = homedir()): Promise<LocalProject[]> {
  const named = new Map(known.map(({ path, name }) => [path, name]))
  const beside = await Promise.all([...new Set(known.map(({ path }) => dirname(path)))].map((parent) => repositoriesIn(parent, home)))
  return Promise.all([...new Set([...named.keys(), ...[...named.keys()].flatMap((folder) => groupOf(folder, home)), ...beside.flat()])].map((folder) => projectIn(folder, named.get(folder))))
}
