import { lstatSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { plain } from '../../src/shared/checkouts.ts'
import { QUIET_ENV } from '../base/quietEnv.ts'

/**
 * The git this host runs to make and look at a space's worktree (`ownCheckout.ts`): by its arguments alone,
 * never in a folder whose own `.git` is missing, and running no program of the repository's.
 *
 *  - A folder whose `.git` is gone is one where git acts on the repository ABOVE it (measured: a commit made
 *    there landed on the main branch). It is looked for before every run, and `GIT_CEILING_DIRECTORIES` stops
 *    git from going up for it all the same.
 *  - Hooks, the file monitor, checkout filters and configured hooks are off. A filter or a hook is a program
 *    named by the repository's configuration, which anything that may write there can write; a worktree is
 *    made for an agent too, and what an agent wrote must not be run by this host, outside its bounds. What a
 *    filter would have made of the files is `treeFacts`'s to say.
 *  - Nothing is fetched: a blob a partial clone has not got is a failure, not a download.
 *  - Nothing this process was given of another repository (`GIT_DIR` and its like) reaches it.
 */

export interface GitRan {
  code: number | null
  out: string
  bytes: Uint8Array
  err: string
  timedOut?: true
  /** git is not installed. */
  missing?: true
  /** Not run: there is no `.git` in that folder. */
  nowhere?: true
}

export interface GitOptions {
  ms?: number
  input?: string
  /** Configuration for this run, over every file's. */
  config?: readonly (readonly [string, string])[]
}

export type OwnGit = (folder: string, args: readonly string[], options?: GitOptions) => Promise<GitRan>

/** How long a question may take; what puts files on the disk is given `CHECKOUT_MS`. */
export const ASK_MS = 20_000
export const CHECKOUT_MS = 120_000
/** How long a git told to stop is waited for. */
const STOP_MS = 2_000

const CONFIG: readonly (readonly [string, string])[] = [
  ['core.hooksPath', '/dev/null'],
  ['core.fsmonitor', 'false'],
  ['submodule.recurse', 'false'],
  ['gc.auto', '0'],
  ['maintenance.auto', 'false'],
  ['advice.detachedHead', 'false'],
]

/** Of this process's own GIT_ variables, what says where git keeps its configuration and itself; the rest could name another repository. */
const KEPT = new Set(['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM', 'GIT_CONFIG_NOSYSTEM', 'GIT_EXEC_PATH'])

/** What a git in a folder is run with. */
export function environment(quiet: Record<string, string | undefined>, folder: string, config?: GitOptions['config']):Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {}
  for (const [name, value] of Object.entries(quiet)) if (!name.startsWith('GIT_') || KEPT.has(name)) env[name] = value
  const all = [...CONFIG, ...(config ?? [])]
  all.forEach(([key, value], at) => {
    env[`GIT_CONFIG_KEY_${at}`] = key
    env[`GIT_CONFIG_VALUE_${at}`] = value
  })
  return {
    ...env,
    GIT_CONFIG_COUNT: String(all.length),
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_NO_LAZY_FETCH: '1',
    GIT_LFS_SKIP_SMUDGE: '1',
    GIT_CEILING_DIRECTORIES: dirname(folder),
    LC_ALL: 'C',
  }
}

const NONE: GitRan = { code: null, out: '', bytes: new Uint8Array(), err: '' }

const hasGit = (folder: string): boolean => {
  try {
    return lstatSync(join(folder, '.git'), { throwIfNoEntry: false }) !== undefined
  } catch {
    return false
  }
}

export const runOwnGit: OwnGit = async (folder, args, { ms = ASK_MS, input, config } = {}) => {
  if (!hasGit(folder)) return { ...NONE, err: `there is no .git in ${folder}`, nowhere: true }
  let child
  try {
    child = Bun.spawn(['git', '-C', folder, ...args], {
      env: environment(QUIET_ENV, folder, config),
      stdout: 'pipe',
      stderr: 'pipe',
      stdin: input === undefined ? 'ignore' : new TextEncoder().encode(input),
    })
  } catch {
    return { ...NONE, err: 'git could not be run', missing: true }
  }
  let timedOut = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let hard: ReturnType<typeof setTimeout> | undefined
  /* Told to stop, then stopped, then not waited for: a program it left may hold its pipes. */
  const stopped = new Promise<null>((done) => {
    timer = setTimeout(() => {
      timedOut = true
      child.kill()
      hard = setTimeout(() => (child.kill('SIGKILL'), done(null)), STOP_MS)
      void child.exited.then(() => setTimeout(() => done(null), 100))
    }, ms)
  })
  const ran = await Promise.race([Promise.all([new Response(child.stdout).arrayBuffer(), new Response(child.stderr).text(), child.exited]), stopped])
  clearTimeout(timer)
  clearTimeout(hard)
  if (ran === null || timedOut) return { ...NONE, err: 'git took too long', timedOut: true }
  const [buffer, err, code] = ran
  const bytes = new Uint8Array(buffer)
  return { code: child.signalCode ? null : code, bytes, out: new TextDecoder().decode(bytes), err: err.trim() }
}

/** A git with the programs the configuration names turned off, read for the folder it runs in (`includeIf` says another one in another). */
export async function withNoPrograms(git: OwnGit, folder: string): Promise<{ config: (readonly [string, string])[]; filters: string[] } | null> {
  const ran = await git(folder, ['config', '--includes', '-z', '--name-only', '--get-regexp', '^(filter|hook)\\.'])
  /* 1: there are none. */
  if (ran.code !== 0 && ran.code !== 1) return null
  const config: (readonly [string, string])[] = []
  const filters = new Set<string>()
  const hooks = new Set<string>()
  for (const key of ran.out.split('\0')) {
    const [, kind, name] = /^(filter|hook)\.([\s\S]+)\.[^.]+$/.exec(key) ?? []
    if (kind === 'filter') filters.add(name!)
    if (kind === 'hook') hooks.add(name!)
  }
  for (const name of filters) for (const [key, value] of [['smudge', ''], ['clean', ''], ['process', ''], ['required', 'false']] as const) config.push([`filter.${name}.${key}`, value])
  for (const name of hooks) config.push([`hook.${name}.enabled`, 'false'])
  return { config, filters: [...filters] }
}

/** Why a git that failed did, in one line of its own words, plain and short. */
export function gitSaid(ran: GitRan): string {
  if (ran.missing) return 'git is not installed here'
  if (ran.timedOut) return 'git took too long and was stopped'
  if (/No space left on device|Disk quota exceeded/i.test(ran.err)) return 'the disk is full'
  const lines = ran.err.split('\n').filter((line) => /^(fatal|error):/.test(line))
  const line = (lines.at(-1) ?? ran.err.split('\n').at(-1) ?? '').replace(/^(fatal|error):\s*/, '')
  return plain(line.trim(), 300) || 'git did not say why'
}
