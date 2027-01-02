import { inUse } from './worktreeUse.ts'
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
 * The sweep after a merge (`clearMerged.ts`), which nobody pressed for, asks for more (`Which`, `merged`): the commit
 * checked out is the merged pull request's own work (`judgeMerged`), never only its branch's name.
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
  /** The branch it merges into, where that is said. */
  base?: string | null
}

/** Which worktrees may go: `safe`, every one no work is lost with; `merged`, of those only one holding its merged pull request's work. */
export type Which = 'safe' | 'merged'

export interface ClearDeps {
  git: OwnGit
  /** The pull request whose head is `branch`, asked in its folder; null when none, or it cannot be told. */
  pull(folder: string, branch: string, live?: boolean): Promise<PullState | null>
  inUse?: typeof inUse
  /** A finished space must still own the folder immediately before automatic removal. */
  stillFinished?(worktree: SpaceWorktree): boolean
  /** Read ownership, tracker and session facts again before automatic removal. */
  refresh?(worktree: SpaceWorktree): Promise<SpaceWorktree | null>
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

/**
 * Whether a commit is one a branch itself stood at: on its line of first parents, where a worktree made from the
 * branch starts. A commit that came in by a merge is not. Null when git could not say.
 */
async function stoodAt(git: OwnGit, folder: string, ref: string, sha: string): Promise<boolean | null> {
  const tip = await git(folder, ['rev-parse', '--verify', '-q', `${ref}^{commit}`])
  if (tip.code !== 0) return null
  if (tip.out.trim() === sha) return true
  const since = await git(folder, ['rev-list', '--first-parent', '--parents', ref, '--not', sha])
  if (since.code !== 0) return null
  /* The oldest commit of the line that `sha` has not: what it was made on is `sha`, or `sha` is beside the line. */
  return since.out.trim().split('\n').at(-1)!.split(' ')[1] === sha
}

/**
 * Whether a clean worktree holds the work of its branch's merged pull request. The branch's name does not say it: a
 * space's branch is called the same each time, so a worktree just made for a space that merged before is on that name
 * too, and has nothing the default branch has not. Nor do its files: just after a squash merge the base's are the pull
 * request's. So the commit checked out is in the pull request (its last commit, or one before it), and is not one the
 * base branch stood at, where a new worktree starts — the pull request's own starting point among them.
 */
async function judgeMerged(one: SpaceWorktree, sha: string, base: string | null, deps: ClearDeps): Promise<Verdict> {
  const fresh = async (ref: string): Promise<Verdict | null> => {
    const name = ref.replace('refs/remotes/', '')
    const stood = await stoodAt(deps.git, one.folder, ref, sha)
    if (stood === null) return kept('unread', `git could not compare it with ${name}`)
    return stood ? kept('unmerged', `it is at a commit of ${name}, with no work of its merged pull request in it`) : null
  }
  if (base === null) return kept('unread', 'the remote’s default branch is not known')
  /* Before the tracker is asked: a new worktree costs no question at each reading. */
  const started = await fresh(base)
  if (started) return started
  const pull = one.branch === null ? null : await deps.pull(one.folder, one.branch, Boolean(deps.refresh)).catch(() => null)
  if (pull?.state === 'open') return kept('open', 'its pull request is open')
  if (pull?.state !== 'merged' || pull.head === null || !/^[0-9a-f]{40,64}$/.test(pull.head)) return kept('unmerged', 'no merged pull request with a known commit was found for it')
  const into = pull.base ? `refs/remotes/origin/${pull.base}` : base
  if (into !== base) {
    const startedThere = await fresh(into)
    if (startedThere) return startedThere
  }
  if (pull.head === sha) return { safe: true, head: sha }
  /* Not 0 where this repository has not got the pull request's last commit: kept. */
  const inside = await deps.git(one.folder, ['merge-base', '--is-ancestor', sha, pull.head])
  return inside.code === 0 ? { safe: true, head: sha } : kept('unmerged', 'commits that are not in its merged pull request')
}

async function judge(one: SpaceWorktree, deps: ClearDeps, which: Which, defaults: Map<string, Promise<string | null>>): Promise<Verdict> {
  if (one.gone) return { safe: true, head: null }
  if (one.locked !== null) return kept('locked', `it is locked${one.locked ? ` (${plain(one.locked)})` : ''}`)
  if (one.othersInside) return kept('busy', deps.stillFinished ? 'a live conversation works in it' : 'a live conversation of another space works in it')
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
  if (which === 'merged') return judgeMerged(one, sha, base, deps)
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

/** Refresh automatic cleanup's evidence after any wait for another removal in the same repository. */
async function recheck(one: SpaceWorktree, head: string | null, deps: ClearDeps, which: Which): Promise<SpaceWorktree | Extract<Cleared, { outcome: 'kept' }>> {
  if (!deps.refresh) return one
  const keep = (why: KeptWhy, said: string) => ({ folder: one.folder, branch: one.branch, outcome: 'kept' as const, why, said })
  const checked = await judge(one, deps, which, new Map()).catch(() => kept('unread', 'git could not read it'))
  if (!checked.safe) return keep(checked.why, checked.said)
  if (checked.head !== head) return keep('unread', 'the checkout changed during cleanup')
  const current = await deps.refresh(one).catch(() => null)
  if (!current) return keep('unread', 'could not verify the checkout still belongs to a finished space with no open pull request')
  if (current.locked !== null) return keep('locked', 'it is locked')
  if (current.othersInside) return keep('busy', 'a live conversation works in it')
  return current
}

/** Remove each of `worktrees` that may go (`which`), keep the rest with why. Never throws. */
export async function clearWorktrees(worktrees: readonly SpaceWorktree[], deps: ClearDeps, which: Which = 'safe'): Promise<Cleared[]> {
  const defaults = new Map<string, Promise<string | null>>()
  const size = deps.atOnce ?? CLEAR_AT_ONCE
  const verdicts = await mapAtOnce(worktrees, size, (one) => judge(one, deps, which, defaults).catch((): Verdict => kept('unread', 'git could not read it')))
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
      const one = worktrees[at]!
      const verdict = verdicts[at]! as { safe: true; head: string | null }
      const { folder, branch } = one
      const current = await recheck(one, verdict.head, deps, which)
      if ('outcome' in current) {
        out[at] = current
        continue
      }
      if (which === 'merged' || deps.stillFinished) {
        const busy = await (deps.inUse ?? inUse)(folder).catch(() => null)
        if (busy !== false) {
          out[at] = { folder, branch, outcome: 'kept', why: busy ? 'busy' : 'unread', said: busy ? 'a program works in it' : 'could not check running programs' }
          continue
        }
      }
      if (deps.stillFinished) {
        const head = await deps.git(folder, ['rev-parse', '--verify', 'HEAD']).catch(() => null)
        const branchNow = await deps.git(folder, ['symbolic-ref', '-q', '--short', 'HEAD']).catch(() => null)
        if (head?.code !== 0 || head.out.trim() !== verdict.head || branchNow?.code !== 0 ||
            branchNow.out.trim() !== branch || !deps.stillFinished(one)) {
          out[at] = { folder, branch, outcome: 'kept', why: 'unread', said: 'the checkout or its finished space changed during cleanup' }
          continue
        }
      }
      out[at] = await remove(current, verdict.head, deps.git).catch(() => ({ folder, branch, outcome: 'kept' as const, why: 'unread' as const, said: 'git could not remove it' }))
    }
    if (!deps.stillFinished && ats.some(at => out[at]!.outcome === 'removed') && worktrees[ats[0]!]!.main !== null) await deps.git(main, ['worktree', 'prune'])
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
  return async (folder, branch, live) => {
    if (live) {
      // Query every state for this head. A successful view of one merged PR cannot rule out another open PR.
      const asked = await run(['gh', 'pr', 'list', '--head', branch, '--state', 'all', '--limit', '100',
        '--json', 'state,headRefOid,baseRefName'], { cwd: folder, timeoutMs: ms })
      if (!asked.ok) return null
      try {
        const rows: unknown = JSON.parse(asked.out)
        if (!Array.isArray(rows) || rows.length >= 100) return null
        if (!rows.every(row => row && ['OPEN', 'MERGED', 'CLOSED'].includes(row.state))) return null
        if (rows.some(row => row.state === 'OPEN')) return { state: 'open', head: null }
        const merged = rows.find(row => row.state === 'MERGED')
        if (!merged || typeof merged.headRefOid !== 'string' || typeof merged.baseRefName !== 'string' || !merged.baseRefName) return null
        return { state: 'merged', head: merged.headRefOid, base: merged.baseRefName }
      } catch {
        return null
      }
    }
    const asked = await run(['gh', 'pr', 'view', branch, '--json', 'state,headRefOid,baseRefName'], { cwd: folder, timeoutMs: ms })
    if (asked.ok) {
      try {
        const said = JSON.parse(asked.out) as { state?: unknown; headRefOid?: unknown; baseRefName?: unknown }
        const state = typeof said.state === 'string' ? said.state.toLowerCase() : ''
        if (state === 'open' || state === 'merged' || state === 'closed') return { state, head: typeof said.headRefOid === 'string' ? said.headRefOid : null, base: typeof said.baseRefName === 'string' ? said.baseRefName : null }
      } catch {
        /* Not an answer: the trackers' reading. */
      }
    }
    const row = changeOn(held(), branch)
    if (!row || (row.state !== 'open' && row.state !== 'merged' && row.state !== 'closed')) return null
    return { state: row.state, head: row.detail?.headSha ?? null, base: row.baseBranch ?? null }
  }
}

/** The worktrees kept, one line each: folder, branch, why. */
export function keptLines(cleared: readonly Cleared[]): string[] {
  return cleared.flatMap((one) => (one.outcome === 'kept' ? [`${plain(one.folder, 400)} (${one.branch === null ? 'no branch' : `branch ${plain(one.branch)}`}): ${one.said}`] : []))
}

export const removedCount = (cleared: readonly Cleared[]): number => cleared.filter((one) => one.outcome === 'removed').length
