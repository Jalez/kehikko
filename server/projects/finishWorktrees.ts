import type { TrackerRow } from 'kehikot-module-protocol'

import { plain, type SpaceWorktree } from '../../src/shared/checkouts.ts'
import { mapAtOnce } from '../base/atOnce.ts'
import { CHECKOUT_MS, gitSaid, withNoPrograms, type OwnGit } from '../git/ownGit.ts'
import type { Runner } from '../git/versions.ts'

/**
 * A space is finished only with none of its worktrees left (issue #611: a project with 246 worktrees, each with its
 * `node_modules`, froze the host). `clearWorktrees` is the ONE place this host removes a worktree, used by every path
 * that finishes a space — the person's Finish, an agent's `finish_space`, the Inbox's Finish on quiet work — and by
 * the sweep of spaces finished before this rule (`tidy_worktrees`, and the Inbox offer the person accepts).
 *
 * Which worktrees are a space's is `spaceWorktrees` (`src/shared/checkouts.ts`): the space and every space under it.
 *
 * One is removed only when it is safe, each fact read from git now:
 *  - its folder is there, it is not locked, and no live conversation of another space works in it;
 *  - nothing is uncommitted or untracked (`git status`; what `.gitignore` names, `node_modules` among it, goes with it);
 *  - every commit is on the remote's default branch as this repository last fetched it, or the branch's pull request
 *    is merged at exactly the commit checked out (`gh pr view`, else the trackers' last reading).
 * Then `git worktree remove` (never `--force`), its local branch deleted only if it still points where it was read
 * (`update-ref -d <ref> <sha>`) and no other checkout is on it, and `git worktree prune`. Anything else is kept and
 * said: folder, branch, and why. Nothing is fetched, nothing reset, nothing cleaned.
 *
 * Every git is `runOwnGit` (async, bounded, no program of the repository's), a few at a time.
 */

export const CLEAR_AT_ONCE = 4

export type KeptWhy = 'uncommitted' | 'unmerged' | 'open' | 'locked' | 'busy' | 'unread'

export type Cleared =
  | { folder: string; branch: string | null; outcome: 'removed' }
  | { folder: string; branch: string | null; outcome: 'kept'; why: KeptWhy; said: string }

/** A branch's pull request, as far as it can be told: its state and the commit it was at. */
export interface PullState {
  state: 'open' | 'merged' | 'closed'
  head: string | null
}

export interface ClearDeps {
  git: OwnGit
  /** The pull request whose head is `branch`, asked in its folder; null when none, or it cannot be told. */
  pull(folder: string, branch: string): Promise<PullState | null>
  atOnce?: number
}

type Verdict = { safe: true; head: string | null } | { safe: false; why: KeptWhy; said: string }

const kept = (why: KeptWhy, said: string): Verdict => ({ safe: false, why, said })

/** The remote's default branch, as this repository last heard it: `origin/HEAD`, else `origin/main`, else `origin/master`. */
async function defaultRef(git: OwnGit, main: string): Promise<string | null> {
  const head = await git(main, ['symbolic-ref', '-q', 'refs/remotes/origin/HEAD'])
  if (head.code === 0 && head.out.trim()) return head.out.trim()
  for (const ref of ['refs/remotes/origin/main', 'refs/remotes/origin/master']) {
    const there = await git(main, ['rev-parse', '--verify', '-q', ref])
    if (there.code === 0) return ref
  }
  return null
}

async function judge(one: SpaceWorktree, deps: ClearDeps, defaults: Map<string, Promise<string | null>>): Promise<Verdict> {
  if (one.gone) return { safe: true, head: null }
  if (one.locked !== null) return kept('locked', `it is locked${one.locked ? ` (${plain(one.locked)})` : ''}`)
  if (one.othersInside) return kept('busy', 'a live conversation of another space works in it')
  if (one.main === null) return kept('unread', 'its repository’s main checkout is not known')
  /* A clean filter is a program the repository names: off, as every git of this host's has it. */
  const programs = await withNoPrograms(deps.git, one.folder)
  if (!programs) return kept('unread', 'git could not read its configuration')
  const status = await deps.git(one.folder, ['status', '--porcelain', '-z', '--untracked-files=normal'], { config: programs.config })
  if (status.code !== 0) return kept('unread', `git could not read it: ${gitSaid(status)}`)
  if (status.out.length) {
    const files = status.out.split('\0').filter(Boolean).length
    return kept('uncommitted', `${files} uncommitted or untracked ${files === 1 ? 'change' : 'changes'}`)
  }
  const head = await deps.git(one.folder, ['rev-parse', '--verify', '-q', 'HEAD'])
  const sha = head.code === 0 ? head.out.trim() : null
  if (!sha) return kept('unread', `git could not say what is checked out: ${gitSaid(head)}`)
  const main = one.main
  if (!defaults.has(main)) defaults.set(main, defaultRef(deps.git, main))
  const base = await defaults.get(main)!
  if (base) {
    const ahead = await deps.git(one.folder, ['rev-list', '--count', sha, '--not', base])
    if (ahead.code !== 0) return kept('unread', `git could not compare it with ${base.replace('refs/remotes/', '')}: ${gitSaid(ahead)}`)
    if (Number(ahead.out.trim()) === 0) return { safe: true, head: sha }
  }
  const on = base ? `not on ${base.replace('refs/remotes/', '')}` : 'not on a known default branch'
  if (one.branch === null) return kept('unmerged', `commits ${on}, and no branch to have a pull request`)
  const pull = await deps.pull(one.folder, one.branch).catch(() => null)
  if (pull?.state === 'open') return kept('open', 'its pull request is open')
  if (pull?.state === 'merged' && pull.head === sha) return { safe: true, head: sha }
  if (pull?.state === 'merged') return kept('unmerged', 'commits after its pull request was merged')
  return kept('unmerged', `commits ${on}${pull?.state === 'closed' ? ', and its pull request was closed unmerged' : ''}`)
}

async function remove(one: SpaceWorktree, head: string | null, git: OwnGit): Promise<Cleared> {
  if (one.gone) return { folder: one.folder, branch: one.branch, outcome: 'removed' }
  const main = one.main!
  const done = await git(main, ['worktree', 'remove', one.folder], { ms: CHECKOUT_MS })
  if (done.code !== 0) return { folder: one.folder, branch: one.branch, outcome: 'kept', why: 'unread', said: `git would not remove it: ${gitSaid(done)}` }
  /* Only where it still points at what was judged, and no other checkout is on it. */
  if (one.branch !== null && head !== null && !one.branchShared) await git(main, ['update-ref', '-d', `refs/heads/${one.branch}`, head])
  return { folder: one.folder, branch: one.branch, outcome: 'removed' }
}

/** Remove each of `worktrees` that is safe, keep the rest with why. Never throws. */
export async function clearWorktrees(worktrees: readonly SpaceWorktree[], deps: ClearDeps): Promise<Cleared[]> {
  const defaults = new Map<string, Promise<string | null>>()
  const size = deps.atOnce ?? CLEAR_AT_ONCE
  const verdicts = await mapAtOnce(worktrees, size, (one) => judge(one, deps, defaults).catch((): Verdict => kept('unread', 'git could not read it')))
  /* One repository's removals one after another (git locks its list of worktrees); repositories a few at a time. */
  const byMain = new Map<string, number[]>()
  worktrees.forEach((one, at) => {
    if (!verdicts[at]!.safe) return
    const key = one.main ?? one.folder
    byMain.set(key, [...(byMain.get(key) ?? []), at])
  })
  const out: Cleared[] = worktrees.map((one, at) => {
    const verdict = verdicts[at]!
    return verdict.safe ? { folder: one.folder, branch: one.branch, outcome: 'removed' } : { folder: one.folder, branch: one.branch, outcome: 'kept', why: verdict.why, said: verdict.said }
  })
  await mapAtOnce([...byMain], size, async ([main, ats]) => {
    for (const at of ats) {
      const verdict = verdicts[at]! as { safe: true; head: string | null }
      out[at] = await remove(worktrees[at]!, verdict.head, deps.git).catch(() => ({ folder: worktrees[at]!.folder, branch: worktrees[at]!.branch, outcome: 'kept' as const, why: 'unread' as const, said: 'git could not remove it' }))
    }
    if (worktrees[ats[0]!]!.main !== null) await deps.git(main, ['worktree', 'prune'])
  })
  return out
}

/** The change whose head is a branch: an open one first, then the newest merged, then the newest closed. */
export function changeOn(rows: readonly TrackerRow[], branch: string): TrackerRow | null {
  const on = rows.filter((row) => row.kind === 'change' && row.headBranch === branch)
  const by = (state: string) => on.filter((row) => row.state === state).sort((a, b) => (b.number ?? 0) - (a.number ?? 0))[0]
  return by('open') ?? by('merged') ?? by('closed') ?? null
}

/** A branch's pull request: `gh pr view` in its folder, else the trackers' last reading of the change on that branch. */
export function pullOf(run: Runner, held: () => readonly TrackerRow[], ms = 15_000): ClearDeps['pull'] {
  return async (folder, branch) => {
    const asked = await run(['gh', 'pr', 'view', branch, '--json', 'state,headRefOid'], { cwd: folder, timeoutMs: ms })
    if (asked.ok) {
      try {
        const said = JSON.parse(asked.out) as { state?: unknown; headRefOid?: unknown }
        const state = typeof said.state === 'string' ? said.state.toLowerCase() : ''
        if (state === 'open' || state === 'merged' || state === 'closed') return { state, head: typeof said.headRefOid === 'string' ? said.headRefOid : null }
      } catch {
        /* Not an answer: the trackers' reading. */
      }
    }
    const row = changeOn(held(), branch)
    if (!row || (row.state !== 'open' && row.state !== 'merged' && row.state !== 'closed')) return null
    return { state: row.state, head: row.detail?.headSha ?? null }
  }
}

/** The worktrees kept, one line each: folder, branch, why. */
export function keptLines(cleared: readonly Cleared[]): string[] {
  return cleared.flatMap((one) => (one.outcome === 'kept' ? [`${plain(one.folder, 400)} (${one.branch === null ? 'no branch' : `branch ${plain(one.branch)}`}): ${one.said}`] : []))
}

export const removedCount = (cleared: readonly Cleared[]): number => cleared.filter((one) => one.outcome === 'removed').length
