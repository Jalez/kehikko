import { checkoutRootOf } from 'kehikot-module-protocol/serve'
import { readTrackerRef, type TrackerRow } from 'kehikot-module-protocol'
import type { Database } from 'bun:sqlite'
import { realpath } from 'node:fs/promises'
import { basename, dirname } from 'node:path'

import { joinCheckouts, type CheckoutChange, type CheckoutFacts, type CheckoutOwned, type CheckoutRepository, type Checkouts, type CheckoutSession } from '../../src/shared/checkouts.ts'
import { keyOf } from '../../src/shared/spaces.ts'
import { json, routes, type Desk, type RouteTable } from '../base/routes.ts'
import { projectById, type Project } from '../projects/projects.ts'
import { epicsIn, readEpics } from '../projects/holdings.ts'
import type { Worktrees } from '../git/worktrees.ts'
import type { Runner } from '../git/feedback.ts'
import { refsInEpic } from './spaceRefs.ts'
import { remotesOf, splitRemote } from './sources.ts'

/**
 * The git checkout each space of a project has for its own, and the project's other ones
 * (`src/shared/checkouts.ts`), for the space picker and for `my_place`: `GET /host/checkouts?project=<id>`.
 * Asked each time and kept nowhere.
 *
 * It starts no read of a tracker and writes nothing: whose a checkout is, is what this host made it for
 * (`owned`), the changes are those the last reading holds, the checkouts what git lists
 * (`server/git/worktrees.ts`), and the conversations what their modules say of them. Every one of them may be
 * missing, and then says less; the answer waits for git at most `GIT_MS` and for the modules at most
 * `SESSIONS_MS`.
 */
export const CHECKOUT_ROUTES = {
  checkouts: { method: 'GET', path: '/host/checkouts' },
} as const satisfies RouteTable

/** How long an answer waits for what the modules say of their conversations; they are asked on, for the next one. */
export const SESSIONS_MS = 1_500

export interface CheckoutDeps {
  db: Database
  worktrees: Pick<Worktrees, 'of'>
  /** The worktrees this host made for the spaces a project has now. */
  owned(project: Pick<Project, 'uid' | 'path'>): readonly CheckoutOwned[]
  /** What the trackers' last reading holds, starting none, and one spelling for a ref. */
  trackers: { rowsHeld(root: string): readonly TrackerRow[]; spelled(root: string, ref: string): string }
  /** Runs `git remote -v`, whose answer is kept while the repository's configuration is the same. */
  run: Runner
  /** The live conversations of a project with the folders they work in. */
  sessions(project: number): Promise<readonly CheckoutSession[]>
  sessionsMs?: number
}

type Asked = Pick<Project, 'id' | 'uid' | 'path' | 'missing'>

export interface CheckoutDesk extends Desk {
  /** A project's checkouts now; null for one with no repository, where there is nothing to say. */
  of(project: Asked): Promise<Checkouts | null>
  /** What `of` joins, unjoined: what finishing a space reads its worktrees from. `sessionsMs`: how long the modules are waited for. */
  factsOf(project: Asked, sessionsMs?: number): Promise<CheckoutFacts | null>
}

/** Which spaces hold each ref, by the one spelling: the sub-space that holds it, else the space that names it. */
export function spacesByRef(root: string, spelled: (ref: string) => string): Map<string, string[]> {
  const out = new Map<string, string[]>()
  const dir = epicsIn(root)
  if (!dir) return out
  const add = (ref: string, key: string): void => {
    const known = out.get(ref) ?? []
    if (!known.includes(key)) out.set(ref, [...known, key])
  }
  for (const { summary, epic } of readEpics(dir)) {
    const below = new Set<string>()
    for (const part of summary.parts ?? []) {
      for (const ref of part.refs) {
        const one = spelled(ref)
        below.add(one)
        add(one, keyOf([summary.slug, part.id]))
      }
    }
    for (const ref of refsInEpic(epic)) {
      const one = spelled(ref)
      if (!below.has(one)) add(one, summary.slug)
    }
  }
  return out
}

/** The changes held that are on a branch something has checked out, each with the spaces that hold it. */
function changesOn(root: string, branches: ReadonlySet<string>, trackers: CheckoutDeps['trackers']): CheckoutChange[] {
  const rows = trackers.rowsHeld(root).filter((row) => row.kind === 'change' && row.headBranch !== undefined && branches.has(row.headBranch))
  /* Nothing checked out is a change's: no file of a space is read. */
  if (!rows.length) return []
  const held = spacesByRef(root, (ref) => trackers.spelled(root, ref))
  return rows.map((row) => ({
    host: row.host,
    repo: row.repo,
    ref: row.ref,
    number: row.number ?? readTrackerRef(row.ref)?.number ?? 0,
    state: row.state,
    branch: row.headBranch!,
    spaces: held.get(trackers.spelled(root, row.ref)) ?? [],
  }))
}

/** The branches the changes of one repository are on, in any state: of the repositories its remotes name. A space's new branch is none of them. */
export async function branchesOfChanges(rows: readonly TrackerRow[], folder: string, run: Runner): Promise<string[]> {
  const named = new Set((await remotesOf(folder, run)).flatMap((url) => splitRemote(url) ?? []).map((one) => `${one.host}/${one.repo.toLowerCase()}`))
  return rows.flatMap((row) => (row.kind === 'change' && row.headBranch !== undefined && named.has(`${row.host}/${row.repo.toLowerCase()}`) ? [row.headBranch] : []))
}

/** A repository as a space's worktree names it (`spaceCheckout.ts`): `.` for the project's own folder, else the name of its folder in it. */
function keyIn(root: string, common: string): string | null {
  const main = dirname(common)
  return main === root ? '.' : dirname(main) === root ? basename(main) : null
}

const realOf = async (path: string): Promise<string> => {
  try {
    return await realpath(path)
  } catch {
    return path
  }
}

export function checkoutDesk(deps: CheckoutDeps): CheckoutDesk {
  const soon = <T>(asked: Promise<T>, otherwise: T, ms?: number): Promise<T> =>
    Promise.race([asked.catch(() => otherwise), new Promise<T>((done) => void setTimeout(() => done(otherwise), ms ?? deps.sessionsMs ?? SESSIONS_MS).unref?.())])

  async function of(project: Asked): Promise<Checkouts | null> {
    const facts = await factsOf(project)
    return facts && joinCheckouts(facts)
  }

  async function factsOf(project: Asked, sessionsMs?: number): Promise<CheckoutFacts | null> {
    if (project.missing) return null
    const root = await realOf(project.path)
    const listed = await deps.worktrees.of(root)
    if (!listed.length) return null
    const checked = listed.flatMap(({ worktrees }) => worktrees ?? [])
    const branches = new Set(checked.flatMap(({ branch }) => (branch === null ? [] : [branch])))
    const [heard, repositories] = await Promise.all([
      /* Nobody is asked where nothing is checked out but the project's own folder. Null: the modules did not say in time. */
      checked.some(({ main }) => !main) ? soon<readonly CheckoutSession[] | null>(deps.sessions(project.id), null, sessionsMs) : [],
      Promise.all(
        listed.map(async ({ repository, worktrees }): Promise<CheckoutRepository> => {
          const remotes = worktrees === null ? [] : await remotesOf(repository.folder, deps.run).catch(() => [])
          return { name: repository.name, key: keyIn(root, repository.common), remotes: distinct(remotes.flatMap((url) => splitRemote(url) ?? [])), worktrees }
        }),
      ),
    ])
    return {
      project: root,
      own: checkoutRootOf(root)?.root ?? null,
      repositories,
      owned: deps.owned(project),
      changes: changesOn(project.path, branches, deps.trackers),
      sessions: heard ?? [],
      ...(heard === null ? { sessionsUnread: true } : {}),
    }
  }

  return {
    of,
    factsOf,
    ...routes(CHECKOUT_ROUTES, {
      checkouts: async (_request, url) => {
        const asked = Number(url.searchParams.get('project') ?? '')
        const project = Number.isInteger(asked) ? projectById(deps.db, asked) : null
        if (!project) return json({ error: 'There is no project with that id.' }, 404)
        return json({ checkouts: await of(project) })
      },
    }),
  }
}

/** One of each: a fork and what it was forked from are two, and one remote named twice is one. */
function distinct(remotes: readonly { host: string; repo: string }[]): { host: string; repo: string }[] {
  return [...new Map(remotes.map((one) => [`${one.host}/${one.repo.toLowerCase()}`, one])).values()]
}
